/**
 * 模型卡片：一行一个模型，带价格 / 上下文 / 输出 / 档位 / 图片。
 *
 * 参考 dsh-connect-workbuddy 的模型页：勾选框在左，名字在右，下面一行是决定
 * "这个模型值不值得接入"的事实。这里断言的是这些事实真的从行数据流到了屏幕上，
 * 而不是只有名字。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readFileSync } from 'node:fs'
import vm from 'node:vm'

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
    useState(fallback) {
      const isFirst = injected.index === 0
      injected.index += 1
      return [isFirst && injected.value !== null ? injected.value : (typeof fallback === 'function' ? fallback() : fallback), () => {}]
    },
    useEffect() {}, useRef: (value) => ({ current: value }),
  }
  const mod = handoff.factory((id) => {
    if (id === 'react') return React
    throw new Error('unexpected module ' + id)
  })
  const registered = []
  mod.apply({
    effect: (fn) => { fn() },
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: { inject: (_s, fn) => fn(), register: (opts, comp) => { registered.push({ opts, comp }) } },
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
  return {
    registered, texts, nodes, render,
    panelOf: (state) => {
      injected = { value: state, index: 0 }
      return render(registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({}))
    },
  }
}

const DATA = {
  configured: true, keySource: 'ref', fetchedAt: Date.now(), intervalMs: 60000, stale: false, failure: null,
  nextAttemptAt: null, consecutiveFailures: 0,
  settings: { placement: 'dock', keyRef: 'OPENKODO_API_KEY', usedModelsOnly: true },
  snapshot: {
    plan: 'Go', balanceMicros: 93585866, includedMicros: 100000000, emailMasked: 's***@example.com',
    window5h: { usedMicros: 0, limitMicros: 25000000, percent: 0, resetsAt: null, active: false, tone: 'normal' },
    window7d: { usedMicros: 0, limitMicros: 50000000, percent: 0, resetsAt: null, active: false, tone: 'normal' },
    month: { usedMicros: 0, limitMicros: 100000000, remainingMicros: 100000000, percent: 0, resetsAt: null, usedFallback: false, tone: 'normal' },
    requests: { h5: { used: 0, limit: 70000, percent: 0 }, d7: { used: 0, limit: null, percent: 0 } },
    modelWindows: [], usage: null, models: null, perModelLimitsEnforced: null, warnings: [],
  },
  trend: null,
  models: {
    chat: 2, declared: 1, canWrite: true, reason: null, fetchedAt: 1_700_000_000_000, stale: false,
    rows: [
      { code: 'cheap', name: 'Cheap Model', state: 'declared', contextWindow: 1000000, maxOutput: 64000,
        efforts: ['low', 'high'], vision: true,
        price: { input: 150000, cachedInput: 15000, output: 600000, offpeakInput: 120000, offpeakOutput: 480000, offpeakCachedInput: 12000 } },
      { code: 'noprice', name: 'New Model', state: 'missing', contextWindow: 131072, maxOutput: 8192,
        efforts: [], vision: false, price: null },
    ],
  },
}

describe('模型卡片', () => {
  const state = { phase: 'ready', panelOpen: true, data: DATA, error: null, refreshing: false, modelsRefreshing: false }

  it('每个模型一张卡片，而不是一行纯文字', () => {
    const ui = harness()
    const cards = ui.nodes(ui.panelOf(state)).filter(n => String(n.props.className || '').includes('oku-model-card'))
    assert.equal(cards.length, 2, '两个模型应当渲染成两张卡片')
  })

  it('卡片上显示价格、上下文、最大输出与思考档位', () => {
    const ui = harness()
    const text = ui.texts(ui.panelOf(state)).join(' ')
    assert.ok(text.includes('models.rateInLabel'), 'the input-rate leg reaches the card')
    assert.ok(text.includes('models.rateOutLabel'), 'the output-rate leg reaches the card')
    assert.ok(text.includes('0.12'), 'the off-peak input figure is rendered')
    assert.ok(text.includes('models.efforts'), 'the effort ladder is shown')
    assert.ok(text.includes('models.out'), 'the output cap is shown')
    assert.ok(text.includes('1,000,000'), 'the context window is shown')
  })

  it('没有公布价格的模型明说，而不是显示 $0', () => {
    const ui = harness()
    const text = ui.texts(ui.panelOf(state)).join(' ')
    assert.ok(text.includes('models.priceUnpublished'), 'an unpriced model must not look free')
  })

  it('没有思考档位的模型明说，而不是留空', () => {
    const ui = harness()
    const text = ui.texts(ui.panelOf(state)).join(' ')
    assert.ok(text.includes('models.effortsNone'), 'a model with no ladder says so')
  })

  it('显示上次刷新时间，读的是目录的 fetchedAt', () => {
    const ui = harness()
    const text = ui.texts(ui.panelOf(state)).join(' ')
    assert.ok(text.includes('models.refreshedSummary'), 'the last-refresh line is rendered')
  })
})
