import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, it } from 'node:test'

/** Load client.js in a VM with a fake React that renders one state tree. */
function harness(options = {}) {
  const interpolate = options.interpolate === true
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let handoff = null
  const styles = new Map()
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (value) => { handoff = value } },
      addEventListener() {},
      removeEventListener() {},
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    },
    document: {
      getElementById: (id) => styles.get(id) ?? null,
      createElement: () => ({ id: '', textContent: '', remove() { styles.delete(this.id) } }),
      head: { appendChild: (el) => { styles.set(el.id, el) } },
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout, clearTimeout, setInterval, clearInterval, console, Error, JSON, Date, Math, Number, String, Object, Array,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox)
  if (handoff === null) throw new Error('client.js registered no module')

  // `useState` values are injected positionally, so a component's own state (a draft
  // key, a checkbox) keeps its initial value while the controller snapshot is supplied.
  let injected = { value: null, index: 0 }
  const ELEMENT = Symbol('element')
  const React = {
    createElement(type, props, ...kids) {
      const kept = kids.filter(k => k !== null && k !== undefined && k !== false && k !== true)
      const merged = Object.assign({}, props || {})
      if (kept.length === 1) merged.children = kept[0]
      else if (kept.length > 1) merged.children = kept
      return { [ELEMENT]: true, type, props: merged, children: kept }
    },
    useState(init) {
      const fallback = typeof init === 'function' ? init() : init
      const isFirst = injected.index === 0
      injected.index += 1
      return [isFirst && injected.value !== null ? injected.value : fallback, () => {}]
    },
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
  }

  const mod = handoff.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected module ${id}`)
  })
  const registered = []
  const dicts = new Map()
  const bindLocale = (ns) => (key, params) => {
    if (!interpolate) return key
    const dict = dicts.get(ns)
    const tpl = dict && typeof dict[key] === 'string' ? dict[key] : key
    if (!params || typeof params !== 'object') return tpl
    return tpl.replace(/\{(\w+)\}/g, (whole, k) => (k in params ? String(params[k]) : whole))
  }
  mod.apply({
    effect: (fn) => { fn() },
    locale: { register: (ns, d) => { dicts.set(ns, (d && (d.zh || d.en)) || {}); return () => {} }, bind: bindLocale },
    slots: { inject: (_slot, fn) => fn(), register: (opts, comp) => { registered.push({ opts, comp }) } },
  })

  const render = (node, depth = 0) => {
    if (depth > 60) throw new Error('render recursion is too deep')
    if (node === null || node === undefined || node === false) return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(child => render(child, depth + 1)).filter(child => child !== null)
    if (!node[ELEMENT]) return String(node)
    if (typeof node.type === 'function') {
      const outer = injected.index
      injected.index = 0
      try { return render(node.type(node.props), depth + 1) } finally { injected.index = outer }
    }
    return { tag: node.type, props: node.props, kids: node.children.map(kid => render(kid, depth + 1)).filter(kid => kid !== null) }
  }
  const texts = (tree) => {
    if (tree === null) return []
    if (typeof tree === 'string') return [tree]
    if (Array.isArray(tree)) return tree.flatMap(texts)
    return tree.kids.flatMap(texts)
  }
  const nodes = (tree, out = []) => {
    if (tree === null || typeof tree === 'string') return out
    if (Array.isArray(tree)) { for (const child of tree) nodes(child, out); return out }
    out.push(tree)
    for (const kid of tree.kids) nodes(kid, out)
    return out
  }
  // Every render starts a fresh hook position, as a remount would.
  const withState = (state, fn) => { injected = { value: state, index: 0 }; return fn() }
  const draw = (state) => withState(state, () => render(registered.find(r => r.opts.id === 'openkodo-usage.chip').comp({ wide: true })))
  const css = styles.get('dsh-openkodo-style')?.textContent ?? ''
  return { registered, draw, texts, nodes, render, withState, css }
}

const BASE = { phase: 'idle', data: null, error: null, refreshing: false, panelOpen: false, keyError: null, saving: false, placementOverride: null }
const chipState = (patch) => Object.assign({}, BASE, patch)

describe('client chip states', () => {
  it('shows a loading label before the first answer', () => {
    const ui = harness()
    assert.deepEqual(ui.texts(ui.draw(chipState({ phase: 'idle' }))), ['chip.loading', 'chip.loading'])
  })

  it('asks for a key instead of spinning forever when none is configured', () => {
    const ui = harness()
    const tree = ui.draw(chipState({
      phase: 'ready',
      data: {
        configured: false, keySource: null, snapshot: null, fetchedAt: null, intervalMs: 60000, stale: false,
        failure: { kind: 'missing-key', status: null, message: 'no key', retryable: false }, nextAttemptAt: null, consecutiveFailures: 0,
        settings: { placement: 'dock', keyRef: 'OPENKODO_API_KEY' },
      },
    }))
    const text = ui.texts(tree)
    assert.ok(text.includes('state.unconfigured'), `expected a key prompt, got ${JSON.stringify(text)}`)
    assert.ok(!text.includes('chip.loading'), 'a missing key must not read as loading')
  })

  it('renders plan, balance and the three window bars when ready', () => {
    const ui = harness()
    const tree = ui.draw(chipState({ phase: 'ready', data: snapshotData() }))
    const text = ui.texts(tree)
    assert.ok(text.includes('Go'))
    assert.ok(text.includes('$93.59'))
    const bars = ui.nodes(tree).filter(n => n.props.role === 'progressbar')
    assert.equal(bars.length, 3)
    assert.deepEqual(bars.map(b => b.props['aria-valuenow']), [0, 83, 16])
  })

  it('marks the chip stale while keeping the last numbers', () => {
    const ui = harness()
    const data = snapshotData()
    data.stale = true
    data.failure = { kind: 'rate-limited', status: 429, message: 'slow down', retryable: true }
    const text = ui.texts(ui.draw(chipState({ phase: 'ready', data })))
    assert.ok(text.includes('chip.stale'))
    assert.ok(text.includes('$93.59'), 'stale data must stay visible')
  })
})

describe('client placement gate', () => {
  const footOf = (ui, state) => ui.withState(state, () => {
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    return ui.texts(ui.render(reg.comp({ wide: true })))
  })
  const chipOf = (ui, state) => ui.withState(state, () => {
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.chip')
    return ui.texts(ui.render(reg.comp({ wide: true })))
  })

  it('registers the panel, the chip and the sidebar action', () => {
    const ui = harness()
    assert.deepEqual(ui.registered.map(r => r.opts.id).sort(), ['openkodo-usage.chip', 'openkodo-usage.footer', 'openkodo-usage.panel'])
  })

  it('honours the host placement', () => {
    const ui = harness()
    const sidebarState = { data: { settings: { placement: 'sidebar' } }, placementOverride: null }
    assert.deepEqual(chipOf(ui, sidebarState), [], 'the dock chip must disappear')
    assert.ok(footOf(ui, sidebarState).length > 0, 'the sidebar action must appear')
  })

  it('lets a browser-local override win over the host placement', () => {
    const ui = harness()
    const overridden = { data: { settings: { placement: 'dock' } }, placementOverride: 'sidebar' }
    assert.deepEqual(chipOf(ui, overridden), [])
    assert.ok(footOf(ui, overridden).length > 0)
  })

  it('shows both surfaces for the `both` placement', () => {
    const ui = harness()
    const both = { data: { settings: { placement: 'both' } }, placementOverride: null }
    assert.ok(chipOf(ui, both).length > 0)
    assert.ok(footOf(ui, both).length > 0)
  })

  it('defaults to the dock when nothing is configured', () => {
    const ui = harness()
    assert.ok(chipOf(ui, { data: null, placementOverride: null }).length > 0)
  })
})

describe('brand mark in every surface', () => {
  it('draws the OpenKodo mark in the dock chip', () => {
    const ui = harness()
    const tree = ui.draw(chipState({ phase: 'ready', data: snapshotData() }))
    const logos = ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-logo')
    assert.equal(logos.length, 1, 'the chip must show exactly one brand mark')
    assert.equal(logos[0].props.viewBox, '0 0 64 64')
    // The mark is the site's favicon geometry: plate, K stroke, orange dot.
    assert.deepEqual(logos[0].kids.map(k => k.tag), ['rect', 'path', 'circle'])
  })

  it('draws the same mark in the sidebar action', () => {
    const ui = harness()
    const state = { data: Object.assign(snapshotData(), { settings: { placement: 'sidebar' } }), placementOverride: null }
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const tree = ui.withState(state, () => ui.render(reg.comp({ wide: true })))
    const logos = ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-logo')
    assert.equal(logos.length, 1)
    assert.deepEqual(logos[0].kids.map(k => k.tag), ['rect', 'path', 'circle'])
  })

  it('keeps the mark in the collapsed rail, where no text fits', () => {
    const ui = harness()
    const state = { data: { settings: { placement: 'sidebar' } }, placementOverride: null }
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const tree = ui.withState(state, () => ui.render(reg.comp({ wide: false })))
    const logos = ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-logo')
    assert.equal(logos.length, 1, 'the rail keeps the brand mark even without a label')
    assert.deepEqual(ui.texts(tree), [], 'the rail shows no text')
  })

  it('shows every window inline, without opening the panel', () => {
    const ui = harness()
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const state = { data: Object.assign(snapshotData(), { settings: { placement: 'sidebar' } }), placementOverride: null }
    const tree = ui.withState(state, () => ui.render(reg.comp({ wide: true })))
    const text = ui.texts(tree).join(' ')
    // The point of a sidebar seat is that the numbers are resident.
    assert.ok(text.includes('$93.59'), 'the balance is visible without opening anything')
    assert.ok(text.includes('83%'), 'the weekly window reads inline')
    const bars = ui.nodes(tree).filter(n => n.props.role === 'progressbar')
    assert.equal(bars.length, 3, 'one bar per window')
    assert.deepEqual(bars.map(b => b.props['aria-valuenow']), [0, 83, 16])
  })

  it('tones each sidebar bar by its own window', () => {
    const ui = harness()
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const data = snapshotData()
    data.snapshot.window5h.tone = 'normal'
    data.snapshot.window7d.tone = 'warn'
    data.snapshot.month.tone = 'danger'
    const state = { data: Object.assign(data, { settings: { placement: 'sidebar' } }), placementOverride: null }
    const tree = ui.withState(state, () => ui.render(reg.comp({ wide: true })))
    const fills = ui.nodes(tree).map(n => String(n.props.className || '')).filter(c => c.startsWith('oku-fill'))
    assert.ok(fills.some(c => c.includes('warn')), 'the weekly bar carries the warning tone')
    assert.ok(fills.some(c => c.includes('danger')), 'the monthly bar carries the danger tone')
  })

  it('carries the estimate into the sidebar when the catalogue answered', () => {
    const ui = harness()
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const withEstimate = Object.assign(snapshotData(), {
      estimate: { calls: 69949, bottleneck: 'h5', reason: null, costMicros: 328, model: { code: 'm', name: 'M' } },
    })
    const state = { data: Object.assign(withEstimate, { settings: { placement: 'sidebar' } }), placementOverride: null }
    const text = ui.texts(ui.withState(state, () => ui.render(reg.comp({ wide: true })))).join(' ')
    assert.ok(text.includes('side.callsLeft'), 'the estimate line appears')
    assert.ok(text.includes('estimate.bottleneck.h5'), 'and names the bottleneck')
  })

  it('omits the estimate line when there is no number', () => {
    const ui = harness()
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const state = { data: { settings: { placement: 'sidebar' } }, placementOverride: null }
    const text = ui.texts(ui.withState(state, () => ui.render(reg.comp({ wide: true })))).join(' ')
    assert.ok(!text.includes('side.callsLeft'))
  })

  it('keeps the brand mark in the collapsed rail with a quota bar under it', () => {
    const ui = harness()
    const reg = ui.registered.find(r => r.opts.id === 'openkodo-usage.footer')
    const state = { data: Object.assign(snapshotData(), { settings: { placement: 'sidebar' } }), placementOverride: null }
    const tree = ui.withState(state, () => ui.render(reg.comp({ wide: false })))
    assert.equal(ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-logo').length, 1)
    assert.equal(ui.nodes(tree).filter(n => String(n.props.className || '').includes('oku-rail-fill')).length, 1,
      'the rail shows the tightest window as a bar')
  })
})

describe('client detail panel', () => {
  const panelOf = (ui, state) => ui.withState(state, () =>
    ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))

  it('renders nothing while closed', () => {
    const ui = harness()
    assert.equal(panelOf(ui, chipState({})), null)
  })

  it('shows every promised section when open', () => {
    const ui = harness()
    const data = snapshotData()
    data.stale = true
    data.failure = { kind: 'rate-limited', status: 429, message: 'x', retryable: true }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const titles = ui.nodes(tree).map(n => n.props.className).filter(c => c === 'oku-section-title')
    const text = ui.texts(tree)
    for (const key of ['windows.title', 'usage.title', 'guard.title', 'models.title', 'panel.placement']) {
      assert.ok(text.includes(key), `missing section ${key}`)
    }
    assert.ok(ui.nodes(tree).some(n => n.props['aria-modal'] === 'true'), 'the dialog must be modal')
  })

  it('never prints NaN in a countdown, even with an unusable clock', () => {
    const ui = harness()
    const data = snapshotData()
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const text = ui.texts(tree).join(' ')
    assert.ok(!/NaN/.test(text), 'a countdown must never contain NaN')
  })

  it('exposes progress semantics on every bar', () => {
    const ui = harness()
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data: snapshotData() }))
    const bars = ui.nodes(tree).filter(n => n.props.role === 'progressbar')
    assert.ok(bars.length >= 5, `expected the window and guard bars, got ${bars.length}`)
    for (const bar of bars) {
      assert.equal(typeof bar.props['aria-label'], 'string')
      assert.equal(bar.props['aria-valuemin'], 0)
      assert.equal(bar.props['aria-valuemax'], 100)
      assert.ok(Number.isFinite(bar.props['aria-valuenow']))
    }
  })

  it('offers the key field when the configured key is rejected', () => {
    const ui = harness()
    const data = snapshotData()
    data.stale = true
    data.failure = { kind: 'unauthorized', status: 401, message: 'nope', retryable: false }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    assert.ok(ui.texts(tree).includes('state.replaceKey'), 'a rejected key must be replaceable')
  })

  it('explains the per-model boundary when the fields are absent', () => {
    const ui = harness()
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data: snapshotData() }))
    assert.ok(ui.texts(tree).includes('models.unsupported'))
  })
})

function snapshotData() {
  return {
    configured: true, keySource: 'ref', fetchedAt: Date.now(), intervalMs: 60000, stale: false, failure: null,
    nextAttemptAt: null, consecutiveFailures: 0,
    settings: { placement: 'dock', keyRef: 'OPENKODO_API_KEY', usedModelsOnly: true },
    snapshot: {
      plan: 'Go', balanceMicros: 93585866, includedMicros: 100000000, emailMasked: 's***@example.com',
      window5h: { usedMicros: 0, limitMicros: 25000000, percent: 0, resetsAt: null, active: false, tone: 'normal' },
      window7d: { usedMicros: 41500000, limitMicros: 50000000, percent: 83, resetsAt: new Date(Date.now() + 3600000).toISOString(), active: true, tone: 'warn' },
      month: { usedMicros: 16414134, limitMicros: 100000000, remainingMicros: 83585866, percent: 16, resetsAt: '2026-12-29T00:00:00.000Z', usedFallback: false, tone: 'normal' },
      requests: { h5: { used: 24, limit: 70000, percent: 0.03 }, d7: { used: 717, limit: null, percent: 0 } },
      modelWindows: [{ model: 'claude-haiku-5-5', used: 24, limit: 9302, percent: 0.26 }],
      usage: {
        costMicros: 16414134, requests: 737, succeeded: 714, failed: 23, successPercent: 96.9,
        inputTokens: 122889939, outputTokens: 324654, totalTokens: 123214593,
        cachedTokens: 112239210, cacheWriteTokens: 272030, cacheHitPercent: 91.33,
      },
      models: null, perModelLimitsEnforced: null, warnings: [],
    },
  }
}
describe('percent reading honesty', () => {
  it('never prints 100% for a window that is not exhausted', () => {
    const ui = harness()
    const data = snapshotData()
    // 99.94 and 99.99 must both round below 100: only a real refusal reads 100%.
    data.snapshot.window5h.percent = 99.94
    data.snapshot.window7d.percent = 99.99
    const text = ui.texts(ui.draw(chipState({ phase: 'ready', data }))).join(' ')
    assert.ok(!text.includes('100%'), `an unexhausted window must not read 100%: ${text}`)
  })

  it('truncates instead of rounding: 99.96% reads 99.9%', () => {
    const ui = harness()
    const data = snapshotData()
    data.snapshot.window5h.percent = 99.96
    const text = ui.texts(ui.draw(chipState({ phase: 'ready', data }))).join(' ')
    assert.ok(text.includes('99.9%'), `99.96% must read 99.9%, got: ${text}`)
  })

  it('prints 100% once the window really is exhausted', () => {
    const ui = harness()
    const data = snapshotData()
    data.snapshot.window5h.percent = 100
    const text = ui.texts(ui.draw(chipState({ phase: 'ready', data }))).join(' ')
    assert.ok(text.includes('100%'), 'an exhausted window must read 100%')
  })

  it('never rounds a real use down to 0%', () => {
    const ui = harness()
    const data = snapshotData()
    data.snapshot.window5h.percent = 0.04
    const text = ui.texts(ui.draw(chipState({ phase: 'ready', data }))).join(' ')
    assert.ok(!text.includes('0%'), `0.04% used must not read 0%: ${text}`)
    assert.ok(text.includes('<0.1%'), 'a tiny use reads as <0.1%')
  })
})

describe('error copy points at the next step', () => {
  const panelText = (failure) => {
    const ui = harness()
    const data = snapshotData()
    data.stale = true
    data.failure = failure
    const tree = ui.withState(chipState({ phase: 'ready', panelOpen: true, data }), () =>
      ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))
    return ui.texts(tree).join(' ').toLowerCase()
  }

  it('tells the reader to replace a rejected key', () => {
    const text = panelText({ kind: 'unauthorized', status: 401, message: 'nope', retryable: false })
    // The dictionary key is what this harness sees; assert the guidance key exists.
    assert.ok(text.includes('error.unauthorized'))
  })

  it('explains that a rate limit retries by itself', () => {
    const text = panelText({ kind: 'rate-limited', status: 429, message: 'slow', retryable: true })
    assert.ok(text.includes('error.rate-limited'))
  })

  it('tells the reader a 402 is quota/balance, not a key problem', () => {
    const text = panelText({ kind: 'payment-required', status: 402, message: 'pay up', retryable: true })
    assert.ok(text.includes('error.payment'), `expected error.payment, got: ${text}`)
    assert.ok(!text.includes('error.unauthorized'), '402 must not read as a rejected key')
  })
})
describe('trend block', () => {
  const panelOf = (ui, state) => ui.withState(state, () =>
    ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))

  const withTrend = (trend) => {
    const data = snapshotData()
    data.trend = trend
    return chipState({ phase: 'ready', panelOpen: true, data })
  }

  it('explains itself when there is not enough history', () => {
    const ui = harness()
    const text = ui.texts(panelOf(ui, withTrend(null))).join(' ')
    assert.ok(text.includes('trend.title'), 'the section is present')
    assert.ok(text.includes('trend.empty'), 'and says why it is empty')
    assert.equal(ui.nodes(panelOf(ui, withTrend(null))).filter(n => n.tag === 'svg' && n.props.className === 'oku-spark').length, 0)
  })

  it('needs at least two points before drawing anything', () => {
    const ui = harness()
    const single = { samples: 1, from: Date.now(), to: Date.now(), spentAll: null, spentToday: null, balance: 5, series: [{ at: 1, balance: 5 }] }
    const text = ui.texts(panelOf(ui, withTrend(single))).join(' ')
    assert.ok(text.includes('trend.empty'), 'one point is not a trend')
  })

  it('draws a sparkline once there are two points', () => {
    const ui = harness()
    const now = Date.now()
    const trend = {
      samples: 3, from: now - 7200000, to: now, spentAll: 4000000, spentToday: 2000000, balance: 90000000,
      series: [{ at: now - 7200000, balance: 94000000 }, { at: now - 3600000, balance: 92000000 }, { at: now, balance: 90000000 }],
    }
    const tree = panelOf(ui, withTrend(trend))
    const spark = ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-spark')
    assert.equal(spark.length, 1)
    const line = spark[0].kids.find(k => k.tag === 'polyline')
    assert.ok(line, 'the line is a polyline, not a per-point node')
    assert.equal(line.props.points.split(' ').length, 3, 'one vertex per sample')
    const text = ui.texts(tree).join(' ')
    assert.ok(text.includes('trend.spentToday'), 'today\'s spending is shown')
    assert.ok(text.includes('trend.spentAll'), 'and the whole recorded span')
  })

  it('keeps a flat series inside the box instead of amplifying it', () => {
    const ui = harness()
    const now = Date.now()
    const flat = { samples: 2, from: now - 60000, to: now, spentAll: 0, spentToday: 0, balance: 5,
      series: [{ at: now - 60000, balance: 5000000 }, { at: now, balance: 5000000 }] }
    const tree = panelOf(ui, withTrend(flat))
    const line = ui.nodes(tree).filter(n => n.tag === 'svg' && n.props.className === 'oku-spark')[0]
      .kids.find(k => k.tag === 'polyline')
    const ys = line.props.points.split(' ').map(p => Number(p.split(',')[1]))
    assert.equal(ys[0], ys[1], 'a flat balance draws a flat line')
    assert.ok(ys[0] > 0 && ys[0] < 26, 'and it stays inside the view box')
  })

  it('shows an unknown spend as zero rather than blank', () => {
    const ui = harness()
    const now = Date.now()
    const trend = { samples: 2, from: now - 60000, to: now, spentAll: null, spentToday: null, balance: 5,
      series: [{ at: now - 60000, balance: 9 }, { at: now, balance: 5 }] }
    const text = ui.texts(panelOf(ui, withTrend(trend))).join(' ')
    assert.ok(text.includes('$0.00'), 'a missing delta reads as zero, not as a gap')
  })
})
describe('model selection list', () => {
  const panelOf = (ui, state) => ui.withState(state, () =>
    ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))

  const withRows = (rows) => {
    const data = snapshotData()
    data.models = { chat: rows.length, declared: rows.filter(r => r.state === 'declared').length, rows, canWrite: true, reason: null }
    return chipState({ phase: 'ready', panelOpen: true, data })
  }

  const ROWS = [
    { code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: ['low'], vision: true },
    { code: 'b', name: 'Beta', state: 'missing', contextWindow: 131072, maxOutput: 8192, efforts: ['high'], vision: false },
  ]

  it('offers a manual catalogue refresh, not an automatic one', () => {
    // The model list is re-read only when this button is pressed; the block below
    // is the single control that reaches the upstream catalogs.
    const ui = harness()
    const text = ui.texts(panelOf(ui, withRows(ROWS))).join(' ')
    assert.ok(text.includes('models.refreshModels'), `expected a refresh-models action, got: ${text}`)
  })

  it('shows the refresh action as busy while it runs', () => {
    const ui = harness()
    const text = ui.texts(panelOf(ui, chipState({ phase: 'ready', panelOpen: true, modelsRefreshing: true, data: withRows(ROWS).data }))).join(' ')
    assert.ok(text.includes('models.refreshingModels'), 'a running refresh says so')
    assert.ok(!text.includes('models.refreshModels'), 'and does not offer itself again while running')
  })

  it('makes every reachable model a checkbox, including the wired ones', () => {
    // A wired model is a choice that is currently on: it reads as a ticked
    // checkbox so the reader can turn it off, which is how a model is removed.
    const ui = harness()
    const tree = panelOf(ui, withRows(ROWS))
    const boxes = ui.nodes(tree).filter(n => n.tag === 'input' && n.props.type === 'checkbox')
    assert.equal(boxes.length, 2, `both models should be checkable, got ${boxes.length}`)
    const checked = boxes.filter(b => b.props.checked === true)
    assert.equal(checked.length, 1, 'the wired model starts ticked')
  })

  it('marks image-capable models and distinguishes text-only ones', () => {
    const ui = harness()
    const text = ui.texts(panelOf(ui, withRows(ROWS))).join(' ')
    assert.ok(text.includes('models.visionYes'), 'a vision model carries the image badge')
    assert.ok(text.includes('models.visionNo'), 'a text-only model is marked as such')
  })

  it('offers select-all and select-none', () => {
    const ui = harness()
    const text = ui.texts(panelOf(ui, withRows(ROWS))).join(' ')
    assert.ok(text.includes('models.selectAll'))
    assert.ok(text.includes('models.selectNone'))
  })

  it('leaves models that are not wired in unticked', () => {
    // The ticks describe the route as it is: nothing wired in means nothing ticked,
    // and with no edit there is nothing to save.
    const ui = harness()
    const tree = panelOf(ui, withRows(ROWS.map(r => ({ ...r, state: 'missing' }))))
    const boxes = ui.nodes(tree).filter(n => n.tag === 'input' && n.props.type === 'checkbox')
    assert.equal(boxes.filter(b => b.props.checked === true).length, 0, 'an unwired model starts unticked')
    assert.ok(!ui.texts(tree).join(' ').includes('models.syncSelected'), 'nothing changed, so no save button')
  })

  it('shows no write button while the ticks match the route', () => {
    // Nothing changed, so there is nothing to write: the button would be a control
    // that cannot do anything. Bulk selection stays, because every row can be
    // unticked now.
    const ui = harness()
    const rows = ROWS.map(r => ({ ...r, state: 'declared' }))
    const text = ui.texts(panelOf(ui, withRows(rows))).join(' ')
    assert.ok(!text.includes('models.syncSelected'), `no write button expected, got: ${text}`)
    assert.ok(text.includes('models.selectNone'), 'bulk untick is still available')
  })

  it('gives an unreachable declared model a fixed cross, not a checkbox', () => {
    // 'extra' means the route lists it but this key cannot call it. Writing it
    // again fixes nothing, so it is reported rather than offered.
    const ui = harness()
    const rows = [...ROWS, { code: 'c', name: 'Gamma', state: 'extra', contextWindow: null, maxOutput: null, efforts: [], vision: false }]
    const tree = panelOf(ui, withRows(rows))
    // Both reachable rows are checkboxes; only the unreachable one is excluded.
    const boxes = ui.nodes(tree).filter(n => n.tag === 'input' && n.props.type === 'checkbox')
    assert.equal(boxes.length, 2, 'the two callable rows stay checkable')
    const offline = ui.nodes(tree).filter(n => n.props && typeof n.props.className === 'string' && n.props.className.includes('oku-parity-tick-off'))
    assert.equal(offline.length, 1, 'the unreachable row shows one fixed cross')
  })

  it('shows no write button when the profile cannot be edited', () => {
    const ui = harness()
    const data = snapshotData()
    data.models = { chat: 1, declared: 1, rows: [ROWS[0]], canWrite: false, reason: null }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const buttons = ui.nodes(tree).filter(n => n.tag === 'button' && String(n.props.className || '').includes('oku-btn-primary'))
    assert.ok(!buttons.some(b => String(b.props.children || '').includes('models.sync')), 'no write affordance without an editor')
  })

  it('uses <label> choice cards for selectable models and <div> for unreachable ones', () => {
    const ui = harness()
    const rows = [...ROWS, { code: 'c', name: 'Gamma', state: 'extra', contextWindow: null, maxOutput: null, efforts: [], vision: false }]
    const tree = panelOf(ui, withRows(rows))
    const cards = ui.nodes(tree).filter(n => String(n.props.className || '').includes('oku-model-card'))
    assert.equal(cards.filter(c => c.tag === 'label').length, 2)
    assert.equal(cards.filter(c => c.tag === 'div').length, 1)
  })
})

describe('layout and threshold regressions', () => {
  it('stacks the collapsed sidebar rail vertically so the bar sits below the logo', () => {
    const ui = harness()
    assert.ok(ui.css.includes('.oku-foot-rail{flex-direction:column;'), 'collapsed rail must stack vertically')
  })

  it('respects configured thresholds on guardrail bars instead of hardcoded 70/90', () => {
    const ui = harness()
    const data = snapshotData()
    data.settings.thresholds = { warnAt: 40, dangerAt: 60 }
    data.snapshot.requests.h5 = { used: 50, limit: 100, percent: 50 }
    data.snapshot.modelWindows = [{ model: 'm-danger', used: 65, limit: 100, percent: 65 }]
    const tree = ui.withState(chipState({ phase: 'ready', panelOpen: true, data }), () =>
      ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))
    const guardFills = ui.nodes(tree)
      .filter(n => String(n.props.className || '').includes('oku-mini-track'))
      .map(t => t.kids[0]?.props?.className || '')
    assert.ok(guardFills[0].includes('warn'), `50% should warn when warnAt=40, got ${guardFills[0]}`)
    assert.ok(guardFills[1].includes('danger'), `65% should danger when dangerAt=60, got ${guardFills[1]}`)
  })
})

describe('enhancements and accessibility', () => {
  const panelOf = (ui, state) => ui.withState(state, () =>
    ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))

  it('offers dock, sidebar, and both in the placement switcher', () => {
    const ui = harness()
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data: snapshotData() }))
    const text = ui.texts(tree)
    assert.ok(text.includes('panel.placementDock'))
    assert.ok(text.includes('panel.placementSidebar'))
    assert.ok(text.includes('panel.placementBoth'))
  })

  it('offers one-click cleanup when extra unreachable models remain in the route', () => {
    const ui = harness()
    const data = snapshotData()
    data.models = {
      chat: 1, declared: 1, canWrite: true, reason: null,
      rows: [
        { code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: ['low'], vision: true },
        { code: 'old', name: 'Old Model', state: 'extra', contextWindow: null, maxOutput: null, efforts: [], vision: false },
      ],
    }
    const text = ui.texts(panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))).join(' ')
    assert.ok(text.includes('models.cleanExtra'))
  })

  it('renders search toolbar, filter pills, and sort selector for the model picker', () => {
    const ui = harness()
    const data = snapshotData()
    data.models = {
      chat: 1, declared: 1, canWrite: true, reason: null,
      rows: [{ code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: ['low'], vision: true }],
    }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    assert.equal(ui.nodes(tree).filter(n => n.tag === 'search').length, 1)
    assert.ok(ui.nodes(tree).some(n => n.tag === 'input' && n.props.type === 'search'))
    assert.ok(ui.nodes(tree).some(n => String(n.props.className || '').includes('oku-filter-btn')))
    assert.ok(ui.nodes(tree).some(n => n.tag === 'select'))
  })

  it('renders estimate profile switchers and reference model selector', () => {
    const ui = harness()
    const data = snapshotData()
    data.estimate = { calls: 120, bottleneck: 'h5', reason: null, costMicros: 300, profile: 'coding', model: { code: 'a', name: 'Alpha' } }
    data.models = {
      chat: 1, declared: 1, canWrite: true, reason: null,
      rows: [{ code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: [], vision: false, price: { input: 100000, output: 500000 } }],
    }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const text = ui.texts(tree)
    assert.ok(text.includes('estimate.profile.chat'))
    assert.ok(text.includes('estimate.profile.coding'))
    assert.ok(text.includes('estimate.profile.agent'))
    assert.ok(ui.nodes(tree).some(n => n.tag === 'select' && n.props['aria-label'] === 'estimate.selectModel'))
  })

  it('exposes manage API key disclosure when already configured and labels dialog properly', () => {
    const ui = harness()
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data: snapshotData() }))
    assert.ok(ui.texts(tree).includes('key.manage'))
    const dialog = ui.nodes(tree).find(n => n.props.role === 'dialog')
    assert.equal(dialog.props['aria-labelledby'], 'oku-panel-title')
    assert.ok(ui.nodes(tree).some(n => n.props.id === 'oku-panel-title'))
  })

  it('shows the first-sample note when historySeed is present and renders off-peak / high-tier rate badges', () => {
    const ui = harness()
    const data = snapshotData()
    data.historySeed = { at: Date.now(), balance: 93585866 }
    data.models = {
      chat: 1, declared: 1, canWrite: true, reason: null,
      rows: [{
        code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: [], vision: false,
        price: { input: 8000000, cachedInput: 200000, output: 40000000, offpeakInput: 6000000, offpeakOutput: 30000000, offpeakCachedInput: 150000, highInput: 12000000, highOutput: 60000000, highThresholdTokens: 200000 },
      }],
    }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const text = ui.texts(tree)
    assert.ok(text.includes('trend.firstSample'))
    assert.ok(text.includes('models.offpeakTag'))
    assert.ok(text.includes('models.tierHighTag'))
  })

  it('recomputes remaining calls client-side for chat/coding/agent and model switches even with stale host estimate', () => {
    const ui = harness({ interpolate: true })
    const data = snapshotData()
    data.estimate = { calls: 999999, bottleneck: 'h5', reason: null, costMicros: 316, profile: 'coding', model: { code: 'cheap', name: 'Cheap' } }
    data.models = {
      chat: 2, declared: 2, canWrite: true, reason: null,
      rows: [
        { code: 'cheap', name: 'Cheap', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: [], vision: false,
          price: { input: 100000, cachedInput: 10000, output: 500000 } },
        { code: 'pricey', name: 'Pricey', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: [], vision: false,
          price: { input: 2000000, cachedInput: 200000, output: 10000000 } },
      ],
    }
    const callsFor = (profile, model = null) => {
      const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data, estimateProfile: profile, estimateModel: model }))
      const node = ui.nodes(tree).find(n => String(n.props.className || '').includes('oku-estimate-calls'))
      const raw = ui.texts(node).join('').replace(/[^\d]/g, '')
      return Number(raw)
    }
    const chatCalls = callsFor('chat')
    const codingCalls = callsFor('coding')
    const agentCalls = callsFor('agent')
    assert.ok(chatCalls > codingCalls && codingCalls > agentCalls,
      `expected chat(${chatCalls}) > coding(${codingCalls}) > agent(${agentCalls})`)
    const priceyCodingCalls = callsFor('coding', 'pricey')
    assert.ok(priceyCodingCalls < codingCalls,
      `expected pricier model calls(${priceyCodingCalls}) < cheapest model calls(${codingCalls})`)
  })


describe('p1 client fixes', () => {
  const panelOf = (ui, state) => ui.withState(state, () =>
    ui.render(ui.registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))
  const clientSrc = () => readFileSync(new URL('../client.js', import.meta.url), 'utf8')

  it('shows the clear button only for panel-saved (ref/record) keys and hints otherwise', () => {
    for (const [source, canClear] of [['ref', true], ['record', true], ['config', false], ['env', false], ['file', false]]) {
      const ui = harness()
      const data = snapshotData()
      data.keySource = source
      data.failure = { kind: 'unauthorized', status: 401, message: 'nope', retryable: false }
      const text = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data })).toString(); void text
      const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
      const texts = ui.texts(tree)
      assert.equal(texts.includes('key.clear'), canClear, source + ' clear visibility')
      assert.equal(texts.includes('key.clearExternalHint'), !canClear, source + ' external hint')
    }
  })

  it('labels unknown models and offers no checkbox for them', () => {
    const ui = harness()
    const data = snapshotData()
    data.models = { chat: 2, declared: 1, canWrite: true, reason: null, rows: [
      { code: 'a', name: 'Alpha', state: 'declared', contextWindow: 1000, maxOutput: 100, efforts: [], vision: false },
      { code: 'u', name: 'Mystery', state: 'unknown', contextWindow: 1000, maxOutput: 100, efforts: [], vision: false },
    ] }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    assert.ok(ui.texts(tree).includes('models.state.unknown'), 'unknown label')
    const boxes = ui.nodes(tree).filter(n => n.tag === 'input' && n.props.type === 'checkbox' && n.props.className === 'oku-parity-check')
    assert.equal(boxes.length, 1, `only the declared row is checkable, got ${boxes.length}`)
  })

  it('announces the main failure with role=alert and staleness with role=status', () => {
    const ui = harness()
    const data = snapshotData()
    data.stale = true
    data.failure = { kind: 'rate-limited', status: 429, message: 'x', retryable: true }
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const nodes = ui.nodes(tree)
    assert.ok(nodes.some(n => n.props.role === 'alert' && String(n.props.className || '').includes('oku-alert')), 'failure alert')
    assert.ok(nodes.some(n => n.props.role === 'status' && String(n.props.className || '').includes('oku-alert')), 'stale status')
  })

  it('gives per-model usage bars progressbar semantics', () => {
    const ui = harness()
    const data = snapshotData()
    data.snapshot.models = [{ model: 'm1', spentMicros: 25000000, limitMicros: 100000000, percent: 25, remainingMicros: 75000000, usableMicros: 75000000, limitedByPlan: false }]
    const tree = panelOf(ui, chipState({ phase: 'ready', panelOpen: true, data }))
    const bar = ui.nodes(tree).find(n => n.props.role === 'progressbar' && n.props['aria-label'] === 'm1')
    assert.ok(bar, 'per-model bar carries progressbar role')
    assert.equal(bar.props['aria-valuenow'], 25)
    assert.equal(bar.props['aria-valuemin'], 0)
    assert.equal(bar.props['aria-valuemax'], 100)
  })

  it('bounds every fetch with a 15s signal and guards visibility reload on listeners', () => {
    const src = clientSrc()
    assert.ok(src.includes('AbortSignal.timeout(15000)'), 'AbortSignal.timeout fallback chain')
    assert.ok((src.match(/fetchSignal\(\)/g) || []).length >= 4, 'all four fetches pass signal: fetchSignal()')
    assert.ok(/onVisibility = \(\) => \{[^}]*listeners\.size === 0/.test(src), 'visibility guard')
  })

  it('clears the draft key when the key form collapses', () => {
    const src = clientSrc()
    assert.ok(/setShowKeyForm\(v => \{[^}]*setDraftKey\(''\)/.test(src), 'collapse clears draftKey')
  })

  it('drops the eight dead locale keys in both dictionaries', () => {
    const src = clientSrc()
    for (const key of ['estimate.perCall', 'trend.since', 'models.refreshedAt', 'models.missing', 'models.missingMeta', 'models.ctx', 'models.tierHigh', 'models.sync']) {
      assert.ok(!src.includes("'" + key + "':"), key + ' should be gone')
    }
    assert.ok(src.includes("'estimate.perCallProfile':"), 'dynamic sibling kept')
    assert.ok(src.includes("'models.state.unknown':"), 'unknown state key present')
  })

  it('documents the five-layer key resolution order in locale descriptions', () => {
    const zh = JSON.parse(readFileSync(new URL('../locale/zh.json', import.meta.url), 'utf8')).meta.description
    const en = JSON.parse(readFileSync(new URL('../locale/en.json', import.meta.url), 'utf8')).meta.description
    const order = (s, words) => words.map(w => s.indexOf(w))
    const zhIdx = order(zh, ['插件配置', '凭据记录', '本机凭据库', '.credentials.yaml', '环境变量'])
    assert.ok(zhIdx.every(i => i >= 0) && zhIdx.every((v, i) => i === 0 || v > zhIdx[i - 1]), 'zh order ' + zhIdx)
    const enIdx = order(en, ['plugin config', 'credential record', 'credential store', '.credentials.yaml', 'environment'])
    assert.ok(enIdx.every(i => i >= 0) && enIdx.every((v, i) => i === 0 || v > enIdx[i - 1]), 'en order ' + enIdx)
  })
})
  it('uses visible track and segment surface tokens instead of white-on-white layer-2', () => {
    const ui = harness()
    assert.ok(ui.css.includes('.oku-track{display:block;width:100%;height:5px;border-radius:999px;background:var(--dsw-alias-button-ghost-active-fill'))
    assert.ok(ui.css.includes('.oku-mini-track{height:6px;border-radius:999px;background:var(--dsw-alias-button-ghost-active-fill'))
    assert.ok(ui.css.includes('.oku-seg{display:inline-flex;padding:2px;gap:2px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-markdown-code-segment-unselected'))
    assert.ok(!ui.css.includes('--dsw-alias-bg-layer-2'), 'surface/track styles must not use invisible DSH light-mode layer-2')
  })
})