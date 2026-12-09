/**
 * Cross-end formatting golden (Host protocol.js vs client.js fmt*).
 *
 * client.js is a classic script with no module exports, so — exactly as
 * tests/client.ui.test.mjs, client.models.test.mjs and client.price.test.mjs
 * do — it is loaded in a VM with a fake React and its formatters are observed
 * through the rendered panel tree (badge / hero / stat / model-card cells).
 * No new loading mechanism is invented here.
 *
 * This file pins CURRENT behaviour only. Where the two ends disagree the
 * case is marked KNOWN-DIVERGENCE and asserts each side's actual output;
 * aligning the semantics needs a product decision and is out of scope here.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, it } from 'node:test'

import { compactCount, countText, formatUsd, percentText, toneOf } from '../src/protocol.js'

/** Mount client.js with a fake React, as tests/client.ui.test.mjs does. */
function harness() {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let handoff = null
  const styles = new Map()
  const sandbox = {
    window: {
      __ModuleLoader__: { load: (value) => { handoff = value } },
      addEventListener() {}, removeEventListener() {},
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
    throw new Error('unexpected module ' + id)
  })
  const registered = []
  const dicts = new Map()
  mod.apply({
    effect: (fn) => { fn() },
    locale: {
      register: (ns, d) => { dicts.set(ns, (d && (d.zh || d.en)) || {}); return () => {} },
      bind: (ns) => (key, params) => {
        const dict = dicts.get(ns)
        const tpl = dict && typeof dict[key] === 'string' ? dict[key] : key
        if (!params || typeof params !== 'object') return tpl
        return tpl.replace(/\{(\w+)\}/g, (whole, k) => (k in params ? String(params[k]) : whole))
      },
    },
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
  const panelNodes = (state) => {
    injected = { value: state, index: 0 }
    return nodes(render(registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})))
  }
  const byClass = (all, cls) => all.filter(n => String(n.props.className || '').includes(cls))
  return { panelNodes, byClass, texts }
}

const ui = harness()

const win = (percent, extra = {}) => ({
  usedMicros: 0, limitMicros: 1000000, percent, resetsAt: null, active: true, tone: 'normal', ...extra,
})
const snap = (patch = {}) => ({
  plan: 'Go', balanceMicros: 93590000, includedMicros: 100000000, emailMasked: null,
  window5h: win(0), window7d: win(0),
  month: { ...win(0), remainingMicros: 1000000 },
  requests: { h5: { used: 0, limit: 70000, percent: 0 }, d7: { used: 0, limit: null, percent: 0 } },
  modelWindows: [], usage: null, models: null, perModelLimitsEnforced: null, warnings: [],
  ...patch,
})
const state = (snapshot, models = null) => ({
  phase: 'ready', panelOpen: true, refreshing: false, modelsRefreshing: false,
  error: null, keyError: null, saving: false, placementOverride: null,
  data: {
    configured: true, keySource: 'ref', fetchedAt: 1700000000000, intervalMs: 60000,
    stale: false, failure: null, nextAttemptAt: null, consecutiveFailures: 0,
    settings: { placement: 'dock', keyRef: 'OPENKODO_API_KEY', usedModelsOnly: true },
    snapshot, trend: null, models,
  },
})
/** client fmtPct(percent) + window.tone, via the month badge (readout = fmtPct). */
const clientBadge = (percent) => {
  const all = ui.panelNodes(state(snap({ month: { ...win(percent), remainingMicros: 0, resetsAt: '2099-01-01T00:00:00.000Z' } })))
  const badges = ui.byClass(all, 'oku-pct-badge')
  return ui.texts(badges[badges.length - 1]).join('')
}
/** client fmtUsd(micros), via the hero balance. */
const clientHeroUsd = (micros) => {
  const all = ui.panelNodes(state(snap({ balanceMicros: micros })))
  return ui.texts(ui.byClass(all, 'oku-hero-amount')[0]).join('')
}
/** client fmtUsd for a model-window row's spent cell (badge text 'X / Y'). */
const clientModelUsd = (micros) => {
  const all = ui.panelNodes(state(snap({ models: [{ model: 'm', spentMicros: micros, limitMicros: 1000000, percent: 0, remainingMicros: 0, usableMicros: 0, limitedByPlan: false }] })))
  const badge = ui.byClass(all, 'oku-pct-badge').find(n => textsOf(n).includes(' / '))
  function textsOf(n) { return ui.texts(n).join('') }
  return badge ? textsOf(badge).split(' / ')[0] : null
}
/** client fmtCount(n), via the usage requests stat. */
const clientCount = (n) => {
  const usage = { requests: n, succeeded: 0, failed: 0, totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, costMicros: 0, successPercent: null, cacheHitPercent: null }
  const all = ui.panelNodes(state(snap({ usage })))
  return ui.texts(ui.byClass(all, 'oku-stat-v')[1]).join('')
}
/** client fmtCompactTokens(n), via the high-tier badge text ('>X 高阶档'). */
const clientCompact = (n) => {
  const models = {
    chat: 1, declared: 1, canWrite: true, reason: null, fetchedAt: 1700000000000, stale: false,
    rows: [{ code: 'm', name: 'M', state: 'declared', contextWindow: 1000000, maxOutput: 64000, efforts: ['low'], vision: false,
      price: { input: 150000, cachedInput: 15000, output: 600000, highThresholdTokens: n, highInput: 300000, highOutput: 1200000 } }],
  }
  const all = ui.panelNodes(state(snap({}), models))
  const badge = ui.byClass(all, 'oku-rate-badge-high')[0]
  const text = badge ? ui.texts(badge).join('') : ''
  // The badge renders '>1000M 高阶档'; the compact token is the middle token.
  const m = text.match(/>([0-9][0-9.,KMB]*)(?:\s|$)/u)
  return m ? m[1] : text
}
/** client toneFor(percent, thresholds), via the guard fill class of requests.h5.
 *
 * thresholds travel on settings (client.js: const thresholds = settings.thresholds || {}),
 * NOT on the snapshot — putting them on the snapshot silently tested the defaults.
 *
 * WindowCard bars paint from window.tone (Host-supplied), NOT toneFor, and
 * render earlier — so the tone must be read from the guard row's fill
 * (the total-requests guard at client.js:1583 calls toneFor directly). */
const clientGuardTone = (percent, thresholds) => {
  const snapshot = snap({
    requests: { h5: { used: 0, limit: 70000, percent }, d7: { used: 0, limit: null, percent: 0 } },
  })
  const s = state(snapshot)
  if (thresholds !== undefined) s.data.settings.thresholds = thresholds
  const all = ui.panelNodes(s)
  const track = ui.byClass(all, 'oku-mini-track')[0]
  const fill = track && track.kids[0]
  const m = String((fill && fill.props.className) || '').match(/oku-fill\s+(\S+)/u)
  return m ? m[1] : null
}

describe('golden: percent (fmtPct vs percentText)', () => {
  it('aligns on ordinary percents, the <0.1% floor and 99.9 truncation', () => {
    for (const [input, expected] of [[0, '0%'], [0.04, '<0.1%'], [0.1, '0.1%'], [12.34, '12.3%'], [83, '83%'], [99.96, '99.9%'], [100, '100%']]) {
      assert.equal(percentText(input), expected, 'Host percentText(' + input + ')')
      assert.equal(clientBadge(input), expected, 'client fmtPct(' + input + ')')
    }
    for (const bad of [NaN, Infinity, -1]) {
      assert.equal(percentText(bad), '0%')
      assert.equal(clientBadge(bad), '0%')
    }
  })

  it('KNOWN-DIVERGENCE: client caps at 100% (>=100) while Host allows >100', () => {
    // fmtPct: if (p >= 100) return '100%'. percentText has no cap.
    assert.equal(clientBadge(104), '100%')
    assert.equal(percentText(104), '104%')
    assert.equal(clientBadge(150), '100%')
    assert.equal(percentText(150), '150%')
    assert.equal(clientBadge(100.04), '100%', 'both read 100% here, for different reasons')
    assert.equal(percentText(100.04), '100%')
  })
})

describe('golden: usd (fmtUsd vs formatUsd)', () => {
  it('aligns on $0, sub-dollar significant digits, >=$1 and grouped larges', () => {
    for (const [micros, expected] of [[0, '$0.00'], [1, '$0.000001'], [328, '$0.000328'], [534400, '$0.5344'], [1000000, '$1.00'], [93590000, '$93.59'], [1234567890123, '$1,234,567.89']]) {
      assert.equal(formatUsd(micros), expected, 'Host formatUsd(' + micros + ')')
      assert.equal(clientHeroUsd(micros), expected, 'client fmtUsd(' + micros + ')')
    }
  })

  it('KNOWN-DIVERGENCE: numeric strings — Host parses them, client reads $0.00', () => {
    // formatUsd goes through asMicros (string-coercing); fmtUsd requires a number.
    assert.equal(formatUsd('534448'), '$0.5344')
    assert.equal(formatUsd('93590000'), '$93.59')
    assert.equal(clientModelUsd('534448'), '$0.00')
  })
})

describe('golden: count (fmtCount vs countText)', () => {
  it('aligns on grouped counts and the em-dash fallback', () => {
    for (const [n, expected] of [[0, '0'], [999, '999'], [122889939, '122,889,939']]) {
      assert.equal(countText(n), expected, 'Host countText(' + n + ')')
      assert.equal(clientCount(n), expected, 'client fmtCount(' + n + ')')
    }
    for (const bad of [NaN, Infinity, -1]) {
      assert.equal(countText(bad), '—')
      assert.equal(clientCount(bad), '—')
    }
    // null is Host-only input here (the client stat is never fed null in this probe).
    assert.equal(countText(null), '—')
  })
})

describe('golden: compact (fmtCompactTokens vs compactCount)', () => {
  it('aligns below the B tier (and both fall back to an em dash)', () => {
    for (const [n, expected] of [[999, '999'], [1000, '1K'], [1500, '1.5K'], [1000000, '1M']]) {
      assert.equal(compactCount(n), expected, 'Host compactCount(' + n + ')')
      assert.equal(clientCompact(n), expected, 'client fmtCompactTokens(' + n + ')')
    }
    assert.equal(compactCount(null), '—')
    // Zero is NOT aligned (see KNOWN-DIVERGENCE below): removed from this list.
  })

  it('KNOWN-DIVERGENCE: >=100M precision — Host rounds to integer, client keeps one decimal', () => {
    // compactCount: scaled >= 100 -> toFixed(0) ('123M').
    // fmtCompactTokens: always toFixed(1) unless exact ('122.9M').
    assert.equal(compactCount(122900000), '123M')
    assert.equal(clientCompact(122900000), '122.9M')
  })

  it('KNOWN-DIVERGENCE: zero — Host prints 0, client guards it away entirely', () => {
    // compactCount(0) is '0'. On the client, highThresholdTokens: 0 fails the
    // hasHighTier guard (> 0) so the badge never renders at all — the client
    // fmtCompactTokens(0) === '—' branch is unreachable through this surface.
    assert.equal(compactCount(0), '0')
    assert.equal(clientCompact(0), '', 'no high-tier badge is rendered for a zero threshold')
  })

  it('KNOWN-DIVERGENCE: Host has a B tier, client fmtCompactTokens does not', () => {
    // fmtCompactTokens tops out at M (2300M); compactCount promotes to B.
    assert.equal(compactCount(1000000000), '1B')
    assert.equal(clientCompact(1000000000), '1000M')
    assert.equal(compactCount(1500000000), '1.5B')
    assert.equal(clientCompact(1500000000), '1500M')
    assert.equal(compactCount(2300000000), '2.3B')
    assert.equal(clientCompact(2300000000), '2300M')
  })

  it('KNOWN-DIVERGENCE: 999,500 promotion — Host promotes 1000K to 1M, client prints 999.5K', () => {
    assert.equal(compactCount(999500), '1M')
    assert.equal(clientCompact(999500), '999.5K')
  })
})

describe('golden: tone (toneFor vs toneOf)', () => {
  it('aligns on the default 70/90 boundaries', () => {
    for (const [p, expected] of [[0, 'normal'], [69.9, 'normal'], [70, 'warn'], [89.9, 'warn'], [90, 'danger'], [104, 'danger']]) {
      assert.equal(toneOf(p), expected, 'Host toneOf(' + p + ')')
      assert.equal(clientGuardTone(p, undefined), expected, 'client toneFor(' + p + ')')
    }
    assert.equal(toneOf(NaN), 'normal')
    assert.equal(clientGuardTone(NaN, undefined), 'normal')
  })

  it('KNOWN-DIVERGENCE: Host clamps/orders thresholds, client toneFor does not', () => {
    // toneOf clamps warn/danger into [0,100] and keeps warn < danger.
    assert.equal(toneOf(85, { warnAt: 90, dangerAt: 70 }), 'danger')
    assert.equal(toneOf(95, { warnAt: 200, dangerAt: 300 }), 'normal')
    // toneFor uses the raw pair: danger is still checked first, so an inverted
    // pair happens to agree here (both danger) — pinned so a change is noticed.
    assert.equal(clientGuardTone(85, { warnAt: 90, dangerAt: 70 }), 'danger')
    // A pair that genuinely separates them: dangerAt above 100.
    // Host clamps danger to 100, so 120 is danger; the client's raw 150 cutoff
    // is never reached and 120 >= warnAt 70 reads only warn.
    assert.equal(toneOf(120, { warnAt: 70, dangerAt: 150 }), 'danger')
    assert.equal(clientGuardTone(120, { warnAt: 70, dangerAt: 150 }), 'warn')
  })
})
