import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  HISTORY_CAPACITY, HISTORY_MIN_GAP_MS, HISTORY_VERSION,
  appendSample, deriveTrend, readHistory, sampleOf, shouldRecord, writeHistory,
} from '../src/history.js'

const BODY = { snapshot: {
  balanceMicros: 93585866,
  month: { usedMicros: 16414134, limitMicros: 100000000 },
  window5h: { percent: 2.1 },
  window7d: { percent: 32.8 },
} }

describe('sampling', () => {
  it('reduces a response to the numbers worth keeping', () => {
    assert.deepEqual(sampleOf(BODY, 1000), {
      at: 1000, balance: 93585866, monthUsed: 16414134, monthLimit: 100000000,
      h5Percent: 2.1, d7Percent: 32.8,
    })
  })

  it('refuses to sample a response with no balance', () => {
    assert.equal(sampleOf({ snapshot: {} }, 1000), null)
    assert.equal(sampleOf({ snapshot: null }, 1000), null)
    assert.equal(sampleOf(null, 1000), null)
  })

  it('never stores a credential or an address', () => {
    // The snapshot has no e-mail; the sample must not invent one from the body.
    const body = Object.assign({ emailMasked: 's***@example.com', keySource: 'ref' }, BODY)
    const sample = sampleOf(body, 1)
    assert.ok(!JSON.stringify(sample).includes('@'), 'no address in a stored sample')
    assert.ok(!JSON.stringify(sample).includes('ok_live'))
  })
})

describe('recording policy', () => {
  const at = (ms, balance = 100) => ({ at: ms, balance, monthUsed: 0, monthLimit: null, h5Percent: 0, d7Percent: 0 })

  it('records the first sample unconditionally', () => {
    assert.equal(shouldRecord([], at(1000)), true)
  })

  it('skips two samples closer than the floor', () => {
    const list = [at(0)]
    assert.equal(shouldRecord(list, at(HISTORY_MIN_GAP_MS - 1, 50)), false)
    assert.equal(shouldRecord(list, at(HISTORY_MIN_GAP_MS, 50)), true)
  })

  it('skips an unchanged balance, so an idle machine stays one row', () => {
    const list = [at(0, 100)]
    assert.equal(shouldRecord(list, at(HISTORY_MIN_GAP_MS * 4, 100)), false,
      'the same balance is not a new data point')
    assert.equal(shouldRecord(list, at(HISTORY_MIN_GAP_MS * 4, 99)), true,
      'a changed balance is')
  })

  it('rejects a null candidate', () => {
    assert.equal(shouldRecord([], null), false)
  })
})

describe('ring buffer', () => {
  const sample = (i) => ({ at: i, balance: i, monthUsed: 0, monthLimit: null, h5Percent: 0, d7Percent: 0 })

  it('appends without mutating the input', () => {
    const list = [sample(1)]
    const next = appendSample(list, sample(2))
    assert.equal(list.length, 1)
    assert.deepEqual(next.map(s => s.at), [1, 2])
  })

  it('drops the oldest when full, keeping the newest', () => {
    const full = Array.from({ length: 3 }, (_, i) => sample(i))
    assert.deepEqual(appendSample(full, sample(3), 3).map(s => s.at), [1, 2, 3])
  })

  it('has a capacity that cannot grow with time', () => {
    assert.ok(HISTORY_CAPACITY > 0 && HISTORY_CAPACITY < 10000)
  })
})

describe('trend', () => {
  const clock = { startOfDay: (ms) => ms - (ms % 86400000) }
  const s = (at, monthUsed) => ({ at, balance: 1000 - monthUsed, monthUsed, monthLimit: 1000, h5Percent: 0, d7Percent: 0 })

  it('needs two samples to say anything', () => {
    assert.equal(deriveTrend([], 0, clock), null)
    assert.equal(deriveTrend([s(0, 0)], 0, clock), null)
  })

  it('reports what was spent over the whole span and today', () => {
    const samples = [s(0, 100), s(86400000, 300), s(86400000 + 3600000, 500)]
    const trend = deriveTrend(samples, 86400000 + 3600000, clock)
    assert.equal(trend.spentAll, 400, '100 -> 500 over the whole span')
    assert.equal(trend.spentToday, 200, '300 -> 500 within today')
    assert.equal(trend.samples, 3)
  })

  it('treats a counter reset as no spending rather than a negative', () => {
    // The billing period rolled over between samples.
    const trend = deriveTrend([s(0, 900), s(3600000, 10)], 3600000, clock)
    assert.equal(trend.spentAll, null, 'a reset is not a negative spend')
  })

  it('carries a sparkline series capped in size', () => {
    const many = Array.from({ length: 300 }, (_, i) => s(i * 1000, i))
    const trend = deriveTrend(many, 300000, clock)
    assert.equal(trend.series.length, 120)
    assert.equal(trend.series[trend.series.length - 1].balance, 1000 - 299)
  })

  it('reports an unknown spend when a sample lacks the month figure', () => {
    const broken = [{ at: 0, balance: 1, monthUsed: null, monthLimit: null, h5Percent: 0, d7Percent: 0 }, s(9000, 5)]
    assert.equal(deriveTrend(broken, 9000, clock).spentAll, null)
  })
})

describe('persistence', () => {
  it('treats a missing file as empty history', async () => {
    const missing = { readFile: async () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e } }
    assert.deepEqual(await readHistory('/nope.json', missing), [])
  })

  it('discards a corrupt file instead of repairing it', async () => {
    assert.deepEqual(await readHistory('/x.json', { readFile: async () => '{not json' }), [])
    assert.deepEqual(await readHistory('/x.json', { readFile: async () => 'null' }), [])
    assert.deepEqual(await readHistory('/x.json', { readFile: async () => JSON.stringify({ version: 99, samples: [] }) }), [])
  })

  it('drops records without a timestamp', async () => {
    const body = JSON.stringify({ version: HISTORY_VERSION, samples: [{ at: 1, balance: 1 }, { balance: 2 }, null] })
    assert.equal((await readHistory('/x.json', { readFile: async () => body })).length, 1)
  })

  it('round-trips through an atomic write', async () => {
    const written = []
    const fs = {
      mkdir: async () => {},
      writeFile: async (path, text) => { written.push({ path, text }) },
      rename: async (from, to) => { written.push({ path: to, text: written[written.length - 1].text, from }) },
    }
    const samples = [{ at: 1, balance: 9 }]
    assert.equal(await writeHistory('/dir/h.json', samples, fs), true)
    // The temp write and the rename both happened, so a crash cannot truncate.
    assert.ok(written.some(w => String(w.path).endsWith('.tmp')))
    assert.ok(written.some(w => String(w.path).endsWith('h.json')))
    const saved = JSON.parse(written[written.length - 1].text)
    assert.equal(saved.version, HISTORY_VERSION)
    assert.deepEqual(saved.samples, samples)
  })

  it('readHistory truncates to capacity and sanitises non-numeric fields', async () => {
    const samples = Array.from({ length: HISTORY_CAPACITY + 5 }, (_, i) => ({ at: i, balance: i, monthUsed: i }))
    samples[0].balance = 'x'
    const body = JSON.stringify({ version: HISTORY_VERSION, samples })
    const got = await readHistory('/x.json', { readFile: async () => body })
    assert.equal(got.length, HISTORY_CAPACITY)
    assert.equal(got[0].at, 5, 'oldest excess dropped')
    const dirty = JSON.stringify({ version: HISTORY_VERSION, samples: [{ at: 1, balance: 'nope', monthUsed: {} }, { at: 'bad', balance: 2 }, { at: 2, balance: 3, monthUsed: null }] })
    const got2 = await readHistory('/x.json', { readFile: async () => dirty })
    assert.equal(got2.length, 2, 'non-finite at dropped')
    assert.equal(got2[0].balance, null)
    assert.equal(got2[0].monthUsed, null)
    assert.equal(got2[1].balance, 3)
  })

  it('writeHistory returns false on circular samples instead of throwing', async () => {
    const circular = { at: 1 }
    circular.self = circular
    const fs = { mkdir: async () => {}, writeFile: async () => { throw new Error('should not reach') }, rename: async () => {}, unlink: async () => {} }
    assert.equal(await writeHistory('/x.json', [circular], fs), false)
  })

  it('writeHistory cleans up the temp file on failure', async () => {
    let unlinked = null
    const fs = {
      mkdir: async () => {},
      writeFile: async () => { throw new Error('EIO') },
      rename: async () => {},
      unlink: async (p) => { unlinked = p },
    }
    assert.equal(await writeHistory('/dir/h.json', [{ at: 1 }], fs), false)
    assert.ok(unlinked && String(unlinked).endsWith('.tmp'), 'temp attempted cleanup')
    // A failing unlink must be swallowed, still false.
    const fs2 = { mkdir: async () => {}, writeFile: async () => { throw new Error('EIO') }, rename: async () => {}, unlink: async () => { throw new Error('ENOENT') } }
    assert.equal(await writeHistory('/dir/h.json', [{ at: 1 }], fs2), false)
  })

  it('reports a failed write instead of throwing', async () => {
    const fs = { mkdir: async () => {}, writeFile: async () => { throw new Error('EROFS') }, rename: async () => {} }
    assert.equal(await writeHistory('/x.json', [], fs), false)
  })
})