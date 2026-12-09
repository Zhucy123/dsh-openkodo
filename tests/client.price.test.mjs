/**
 * 价格显示的三条边界。
 *
 * 从实测里抓到的一个真 bug 出发：OpenKodo 的 `offpeak_*_price_micros_per_mtok`
 * 在"不区分峰谷价"的模型上是 0，而不是缺失。直接取 offpeak 就会把 Claude Haiku
 * 显示成"输入 $0/M"——把收费模型说成免费，是这类面板里最不能错的一格。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readFileSync } from 'node:fs'
import vm from 'node:vm'

function harness() {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let handoff = null
  const styles = new Map()
  const sandbox = {
    window: { __ModuleLoader__: { load: (v) => { handoff = v } }, addEventListener() {}, removeEventListener() {},
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} } },
    document: { getElementById: (id) => styles.get(id) ?? null,
      createElement: () => ({ id: '', textContent: '', remove() { styles.delete(this.id) } }),
      head: { appendChild: (el) => styles.set(el.id, el) } },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    setTimeout, clearTimeout, setInterval, clearInterval, console, Error, JSON, Date, Math, Number, String, Object, Array,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox)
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
    useState(f) { const first = injected.index === 0; injected.index += 1; return [first && injected.value !== null ? injected.value : (typeof f === 'function' ? f() : f), () => {}] },
    useEffect() {}, useRef: (v) => ({ current: v }),
  }
  const mod = handoff.factory((id) => { if (id === 'react') return React; throw new Error('unexpected ' + id) })
  const registered = []
  // Mirrors the real locale service: the key on a miss, and {name} interpolation
  // on a hit. A mock that only echoes the key would let a card render "models.priceIn"
  // and still pass a test that greps for the key name.
  const dictionariesOf = new Map()
  const translate = (ns) => (key, params) => {
    const dict = dictionariesOf.get(ns)
    const template = dict && typeof dict[key] === 'string' ? dict[key] : key
    if (!params || typeof params !== 'object') return template
    return template.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole))
  }
  const locale = {
    register: (ns, dicts) => { dictionariesOf.set(ns, (dicts && (dicts.zh || dicts.en)) || {}); return () => {} },
    bind: translate,
  }
  mod.apply({ effect: (fn) => { fn() }, locale,
    slots: { inject: (_s, fn) => fn(), register: (o, c) => registered.push({ opts: o, comp: c }) } })
  const render = (node, depth = 0) => {
    if (depth > 60) throw new Error('deep')
    if (node === null || node === undefined || node === false) return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(c => render(c, depth + 1)).filter(c => c !== null)
    if (!node[ELEMENT]) return String(node)
    if (typeof node.type === 'function') {
      const outer = injected.index; injected.index = 0
      try { return render(node.type(node.props), depth + 1) } finally { injected.index = outer }
    }
    return { tag: node.type, props: node.props, kids: node.children.map(k => render(k, depth + 1)).filter(k => k !== null) }
  }
  const nodes = (tree, out = []) => {
    if (tree === null || typeof tree === 'string') return out
    if (Array.isArray(tree)) { for (const c of tree) nodes(c, out); return out }
    out.push(tree); for (const k of tree.kids) nodes(k, out); return out
  }
  const texts = (tree) => {
    if (tree === null) return []
    if (typeof tree === 'string') return [tree]
    if (Array.isArray(tree)) return tree.flatMap(texts)
    return tree.kids.flatMap(texts)
  }
  return { nodes, texts,
    panelOf: (state) => { injected = { value: state, index: 0 }; return render(registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})) } }
}

const BASE = {
  configured: true, keySource: 'ref', fetchedAt: Date.now(), intervalMs: 60000, stale: false, failure: null,
  nextAttemptAt: null, consecutiveFailures: 0,
  settings: { placement: 'dock', keyRef: 'OPENKODO_API_KEY', usedModelsOnly: true },
  snapshot: {
    plan: 'Go', balanceMicros: 1000000, includedMicros: 1000000, emailMasked: null,
    window5h: { usedMicros: 0, limitMicros: 25000000, percent: 0, resetsAt: null, active: false, tone: 'normal' },
    window7d: { usedMicros: 0, limitMicros: 50000000, percent: 0, resetsAt: null, active: false, tone: 'normal' },
    month: { usedMicros: 0, limitMicros: 1000000, remainingMicros: 1000000, percent: 0, resetsAt: null, usedFallback: false, tone: 'normal' },
    requests: { h5: { used: 0, limit: 0, percent: 0 }, d7: { used: 0, limit: null, percent: 0 } },
    modelWindows: [], usage: null, models: null, perModelLimitsEnforced: null, warnings: [],
  },
  trend: null,
}

/** Build panel state whose single model carries the given price block. */
const withPrice = (price) => ({
  phase: 'ready', panelOpen: true, error: null, refreshing: false, modelsRefreshing: false,
  data: { ...BASE, models: { chat: 1, declared: 1, canWrite: true, reason: null, fetchedAt: 1_700_000_000_000, stale: false,
    rows: [{ code: 'm', name: 'M', state: 'declared', contextWindow: 1000000, maxOutput: 64000,
      efforts: ['low'], vision: false, price }] } },
})

/** The price cell of the one rendered card. */
const priceCell = (ui, state) => {
  const cells = ui.nodes(ui.panelOf(state)).filter(n => String(n.props.className || '').includes('oku-model-price'))
  return cells.length ? ui.texts(cells[0]).join('') : null
}

describe('价格显示', () => {
  it('offpeak 为 0 时回落到标准价，不显示成 $0/M', () => {
    // This is the real shape of a model without peak/off-peak pricing.
    const ui = harness()
    const cell = priceCell(ui, withPrice({
      input: 8000000, cachedInput: 200000, output: 40000000,
      offpeakInput: 0, offpeakOutput: 0, offpeakCachedInput: 0,
    }))
    assert.ok(!cell.includes('$0/M'), `a priced model must not read as free: ${cell}`)
    assert.ok(cell.includes('8'), `the standard input rate should appear: ${cell}`)
  })

  it('真给了 offpeak 价时优先用它', () => {
    const ui = harness()
    // Real shape: $8.00 standard input, $6.00 off-peak (in micro-dollars per Mtok).
    const cell = priceCell(ui, withPrice({
      input: 8000000, cachedInput: 200000, output: 40000000,
      offpeakInput: 6000000, offpeakOutput: 30000000, offpeakCachedInput: 150000,
    }))
    assert.ok(cell.includes('6'), `the off-peak input rate should win: ${cell}`)
    assert.ok(!cell.includes('8/M'), `the standard rate must not win: ${cell}`)
  })

  it('完全没有价格数据时明说，而不是显示 $0', () => {
    const ui = harness()
    const cell = priceCell(ui, withPrice(null))
    // The test harness interpolates through the real zh dictionary, so the
    // assertion is on the sentence the reader sees, not on the key.
    assert.ok(cell.includes('上游未公布价格'), `an unpriced model says so: ${cell}`)
  })

  it('便宜与昂贵两端都保留有效数字', () => {
    const ui = harness()
    const cheap = priceCell(ui, withPrice({ input: 150000, cachedInput: 15000, output: 600000 }))
    // 0.15 / 0.015 / 0.6 — none of these may collapse to 0.
    assert.ok(cheap.includes('0.15'), `cheap rate keeps its digits: ${cheap}`)
    const dear = priceCell(ui, withPrice({ input: 8000000, cachedInput: 200000, output: 40000000 }))
    assert.ok(dear.includes('8'), `expensive rate is readable: ${dear}`)
    assert.ok(dear.includes('40'), `output rate is readable: ${dear}`)
  })
})
