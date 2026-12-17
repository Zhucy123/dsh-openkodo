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
function harness(fetch = async () => Response.json({})) {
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
    fetch,
    setTimeout, clearTimeout, setInterval, clearInterval, console, Error, JSON, Date, Math, Number, String, Object, Array,
  }
  sandbox.globalThis = sandbox
  vm.createContext(sandbox)
  vm.runInContext(src, sandbox)
  if (handoff === null) throw new Error('client.js registered no module')

  // The panel and model section each mount once. Keep their local hooks
  // between renders, but inject the controller snapshot as before.
  const hooks = new Map()
  let injected, current, index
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
      if (fallback === controller.getSnapshot) return [injected, () => {}]
      const local = current
      const slot = index++
      if (!(slot in local)) local[slot] = typeof fallback === 'function' ? fallback() : fallback
      return [local[slot], value => { local[slot] = typeof value === 'function' ? value(local[slot]) : value }]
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

  const overlay = registered.find(r => r.opts.id === 'openkodo-usage.panel').comp({})
  const { controller } = overlay.props
  const render = (node, depth = 0) => {
    if (depth > 60) throw new Error('render recursion is too deep')
    if (node === null || node === undefined || node === false) return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(child => render(child, depth + 1)).filter(child => child !== null)
    if (!node[ELEMENT]) return String(node)
    if (typeof node.type === 'function') {
      if (!hooks.has(node.type)) hooks.set(node.type, [])
      current = hooks.get(node.type)
      index = 0
      return render(node.type(node.props), depth + 1)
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
    controller, texts, nodes,
    panelOf: (state) => { injected = state; return render(overlay) },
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

  it('模型标签后有 ? 悬浮提示：说明可用性未知，订阅/余额归类为预测或实测、以实际为准', () => {
    const ui = harness()
    const all = ui.nodes(ui.panelOf(state))
    const cards = all.filter(n => String(n.props.className || '').includes('oku-model-card'))
    assert.equal(cards.length, 2)
    for (const card of cards) {
      const tips = ui.nodes(card).filter(n => n.props.className === 'oku-tip')
      assert.equal(tips.length, 1, 'each model card has one question-mark trigger')
      const tip = tips[0]
      assert.equal(tip.kids[0], '?')
      assert.equal(tip.props.tabIndex, 0, 'the tip is keyboard focusable')
      assert.equal(tip.props['aria-label'], 'models.availabilityTip')
      const pop = tip.kids.find(kid => kid && kid.props && kid.props.className === 'oku-tip-pop')
      assert.ok(pop, 'the hover panel is rendered inside the trigger')
      assert.equal(pop.props.children, 'models.availabilityTip')
      let prevented = false
      tip.props.onClick({ preventDefault() { prevented = true }, stopPropagation() {} })
      assert.equal(prevented, true, 'clicking ? inside the label must not toggle the checkbox')
    }
    const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    const copies = src.match(/'models\.availabilityTip': '[^']*'/g) || []
    assert.equal(copies.length, 2, 'both zh and en dictionaries carry the caveat')
    assert.ok(copies.some(line => /API/.test(line) && /实际调用/.test(line) && /订阅内/.test(line) && /账单/.test(line)))
    assert.ok(copies.some(line => /API/.test(line) && /real calls/.test(line) && /In subscription/.test(line)))
  })
})

describe('model selection through the panel slot', () => {
  function mount(fetch, models = DATA.models) {
    const ui = harness(fetch)
    const tree = () => ui.panelOf({ ...ui.controller.getSnapshot(), panelOpen: true, data: { ...DATA, models } })
    const controls = () => ui.nodes(tree())
    const button = label => controls().find(n => n.tag === 'button' && n.props.children === 'models.' + label)?.props
    const boxes = () => controls().filter(n => n.props.type === 'checkbox').map(n => n.props)
    const search = value => controls().find(n => n.props.type === 'search').props.onChange({ target: { value } })
    const text = () => ui.texts(tree()).join(' ')
    return { button, boxes, search, text, controller: ui.controller }
  }

  it('changes only matching rows, preserving both hidden edits and hidden saved ticks', async () => {
    const posts = []
    const ui = mount(async (_url, init) => {
      if (init.method === 'POST') posts.push(JSON.parse(init.body).models)
      return Response.json(init.method === 'POST' ? { ok: true, outcome: 'updated' } : DATA)
    }, { ...DATA.models, rows: [...DATA.models.rows, { code: 'keep', name: 'Keep', state: 'declared' }] })
    ui.button('filterMissing').onClick()
    ui.button('selectVisible').onClick()
    assert.equal(ui.boxes().length, 1, 'newly ticked row stays visible until saved')
    assert.match(ui.text(), /models.state.add/)
    ui.button('filterAll').onClick()
    ui.search('cheap')
    ui.button('clearVisible').onClick()
    assert.match(ui.text(), /models.state.remove/)
    ui.search('no-match')
    assert.equal(ui.button('selectVisible').disabled, true)
    assert.equal(ui.button('clearVisible').disabled, true)
    ui.button('clearFilters').onClick()
    await ui.button('syncSelected').onClick()
    assert.deepEqual(posts, [['noprice', 'keep']])
  })

  it('only sends an empty list after confirming removal; cancel and undo do not write', async () => {
    const posts = []
    const ui = mount(async (_url, init) => {
      if (init.method === 'POST') posts.push(JSON.parse(init.body).models)
      return Response.json({ ok: true, outcome: 'removed' })
    })
    ui.button('selectNone').onClick()
    await ui.button('syncNone').onClick()
    ui.button('cancel').onClick()
    ui.button('resetChanges').onClick()
    assert.equal(ui.button('syncNone'), undefined)
    assert.equal(ui.boxes()[0].checked, true)
    ui.button('selectNone').onClick()
    await ui.button('syncNone').onClick()
    assert.deepEqual(posts, [])
    await ui.button('confirmRemove').onClick()
    assert.deepEqual(posts, [[]])
  })

  it('shows automatic cleanup alongside edits; extra-only removal still needs confirmation', async () => {
    const extra = { code: 'retired', name: 'Retired', state: 'extra' }
    const ui = mount(undefined, { ...DATA.models, rows: [...DATA.models.rows, extra] })
    ui.button('selectAll').onClick()
    assert.match(ui.text(), /models.dirtyHint/)
    assert.match(ui.text(), /models.extraHint/)
    const only = mount(undefined, { ...DATA.models, rows: [extra] })
    await only.button('syncNone').onClick()
    assert.ok(only.button('confirmRemove'))
  })

  it('locks edits during a write, keeps ticks on HTTP failure and clears the error on undo', async () => {
    const ui = mount(async () => new Response('Unavailable', { status: 503 }))
    ui.button('selectAll').onClick()
    const write = ui.button('syncSelected').onClick()
    assert.ok(ui.boxes().every(box => box.disabled))
    assert.ok(ui.button('selectNone').disabled)
    assert.ok(ui.button('refreshModels').disabled)
    await write
    assert.ok(ui.boxes().every(box => box.checked && !box.disabled))
    assert.match(ui.text(), /models.syncFailed/)
    ui.button('resetChanges').onClick()
    assert.doesNotMatch(ui.text(), /models.syncFailed/)
  })

  it('retries failed catalogues and does not offer edits on a read-only profile', () => {
    const failed = mount(undefined, { reason: 'catalog-failed' })
    assert.ok(failed.button('refreshModels'))
    const readonly = mount(undefined, { ...DATA.models, canWrite: false })
    assert.ok(readonly.boxes().every(box => box.disabled))
    assert.equal(readonly.button('selectAll'), undefined)
    assert.match(readonly.text(), /models.syncNoEditor/)
  })

  it('distinguishes a successful write followed by a failed read from a failed write', async () => {
    const ui = mount(async (_url, init) => init.method === 'POST'
      ? Response.json({ ok: true, outcome: 'updated' })
      : new Response(null, { status: 503 }))
    ui.button('selectAll').onClick()
    await ui.button('syncSelected').onClick()
    assert.match(ui.text(), /models.savedWithoutRefresh/)
    assert.doesNotMatch(ui.text(), /models.syncFailed/)
    assert.equal(ui.button('syncSelected'), undefined)
  })

  it('does not suggest replacing the key when the panel itself is unreachable', () => {
    const ui = harness()
    const tree = ui.panelOf({ ...ui.controller.getSnapshot(), error: 'HTTP 503', panelOpen: true })
    assert.ok(ui.texts(tree).includes('panel.readFailed'))
    assert.equal(ui.nodes(tree).some(n => n.props.type === 'password'), false)
  })

  it('reads a new summary after a write even if another forced read is still pending', async () => {
    let release
    const first = new Promise(resolve => { release = resolve })
    let reads = 0
    let writes = 0
    const { controller } = mount(async (_url, init) => {
      if (init.method === 'POST') { writes++; return Response.json({ ok: true, outcome: 'updated' }) }
      return ++reads === 1 ? first : Response.json({ version: 'after' })
    })
    const before = controller.refresh()
    const save = controller.syncModels(['cheap'])
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(controller.getSnapshot().syncing, true)
    assert.equal(await controller.syncModels(['cheap']), null)
    release(Response.json({ version: 'before' }))
    await Promise.all([before, save])
    assert.equal(controller.getSnapshot().data.version, 'after')
    assert.equal(controller.getSnapshot().syncing, false)
    assert.equal(await controller.syncModels(undefined), null)
    assert.equal(writes, 1)
  })

  it('keeps saved ticks and locks model edits after a failed post-save reload until a refresh succeeds', async () => {
    let failGets = true
    const UPDATED = {
      ...DATA,
      models: {
        ...DATA.models,
        declared: 2,
        rows: DATA.models.rows.map(row => row.code === 'noprice' ? { ...row, state: 'declared' } : row),
      },
    }
    const ui = harness(async (_url, init) => {
      if (init.method === 'POST') return Response.json({ ok: true, outcome: 'updated' })
      return failGets ? new Response(null, { status: 503 }) : Response.json(UPDATED)
    })
    const view = data => ({ ...ui.controller.getSnapshot(), panelOpen: true, data })
    const controls = data => ui.nodes(ui.panelOf(view(data)))
    const text = data => ui.texts(ui.panelOf(view(data))).join(' ')
    const boxes = data => controls(data).filter(n => n.props.type === 'checkbox')
    const box = (data, name) => boxes(data).find(n => String(n.props['aria-label']).startsWith(name))
    const saveButton = data => controls(data).find(n => n.tag === 'button' && n.props.children === 'models.syncSelected')

    box(DATA, 'New Model').props.onChange()
    assert.ok(saveButton(DATA), 'ticking a model offers the save button before the write')
    await saveButton(DATA).props.onClick()

    assert.equal(ui.controller.getSnapshot().syncResult.reloadFailed, true)
    assert.match(text(DATA), /models.savedWithoutRefresh/)
    assert.equal(box(DATA, 'New Model').props.checked, true, 'the saved tick is not reverted while the rows are old')
    assert.ok(boxes(DATA).every(n => n.props.disabled), 'editing from stale rows is blocked')
    assert.equal(saveButton(DATA), undefined, 'nothing can be re-saved from the stale rows')

    failGets = false
    await ui.controller.refresh()
    const fresh = ui.controller.getSnapshot()
    assert.equal(fresh.error, null)
    assert.equal(fresh.syncResult, null, 'a successful read clears the reload-failed warning')
    assert.equal(fresh.data.models.declared, 2)
    assert.ok(boxes(fresh.data).every(n => !n.props.disabled), 'editing resumes once fresh rows arrive')
    assert.equal(box(fresh.data, 'New Model').props.checked, true)
    assert.equal(saveButton(fresh.data), undefined, 'the saved selection matches the reloaded route')
  })

  it('keeps the last summary stale, not blank, when saving a key succeeds but its reload fails', async () => {
    const NOKEY = {
      ...DATA,
      configured: false, keySource: null, snapshot: null, trend: null, estimate: null, catalog: null, stale: false,
      failure: { kind: 'missing-key', status: null, message: 'No OpenKodo API key is configured.', retryable: false },
      models: { chat: null, declared: null, rows: [], missing: [], canWrite: true, reason: 'catalog-pending', fetchedAt: null, stale: false },
    }
    let phase = 'nokey'
    let posts = 0
    const ui = harness(async (_url, init) => {
      if (init.method === 'POST') { posts += 1; return Response.json({ ok: true, configured: true }) }
      if (phase === 'fail') return new Response(null, { status: 503 })
      return Response.json(phase === 'nokey' ? NOKEY : DATA)
    })
    await ui.controller.refresh()
    const beforeTree = ui.panelOf({ ...ui.controller.getSnapshot(), panelOpen: true })
    assert.ok(ui.nodes(beforeTree).some(n => n.props.type === 'password'), 'the no-key summary shows the key form')

    phase = 'fail'
    assert.equal(await ui.controller.saveKey('ok_live_new'), true)
    const after = ui.controller.getSnapshot()
    assert.equal(posts, 1)
    assert.equal(after.saving, false)
    assert.equal(after.error, 'HTTP 503')
    assert.equal(after.data.configured, false, 'the previous summary is kept instead of being blanked to null')
    assert.equal(after.data.stale, true, 'the kept summary is marked stale')
    assert.equal(after.keyRevision, 1)
    const afterTree = ui.panelOf({ ...after, panelOpen: true })
    const afterTexts = ui.texts(afterTree).join(' ')
    assert.match(afterTexts, /panel.readFailed/)
    assert.match(afterTexts, /panel.staleHint/)
    assert.ok(ui.nodes(afterTree).some(n => n.props.type === 'password'), 'the key form stays reachable')

    phase = 'ok'
    await ui.controller.refresh()
    const recovered = ui.controller.getSnapshot()
    assert.equal(recovered.error, null)
    assert.equal(recovered.data.configured, true)
    assert.equal(recovered.data.stale, false)
  })

  it('keeps the previous summary stale, not blank, when clearing a key succeeds but its reload fails', async () => {
    let cleared = false
    let deletes = 0
    const ui = harness(async (_url, init) => {
      if (init.method === 'DELETE') { deletes += 1; cleared = true; return Response.json({ ok: true, configured: false }) }
      if (cleared) return new Response(null, { status: 503 })
      return Response.json(DATA)
    })
    await ui.controller.refresh()
    assert.equal(await ui.controller.clearKey(), true)
    const after = ui.controller.getSnapshot()
    assert.equal(deletes, 1)
    assert.equal(after.error, 'HTTP 503')
    assert.equal(after.saving, false)
    assert.ok(after.data, 'the previous summary is not dropped')
    assert.equal(after.data.stale, true)
    assert.equal(after.keyRevision, 1)
  })
})

describe('detail panel tabs', () => {
  const open = (ui) => ({ ...ui.controller.getSnapshot(), panelOpen: true, data: DATA })

  it('groups the panel into accessible tabs with overview selected first', () => {
    const ui = harness()
    const tree = ui.panelOf(open(ui))
    const nodes = ui.nodes(tree)
    const tabs = nodes.filter(n => n.props.role === 'tab')
    assert.deepEqual(tabs.map(t => t.props.children), ['tab.overview', 'tab.models', 'tab.account', 'tab.appearance', 'tab.about'])
    assert.deepEqual(tabs.map(t => t.props['aria-selected']), [true, false, false, false, false])
    assert.ok(tabs.every(t => t.props.type === 'button'))
    assert.equal(tabs[0].props.tabIndex, 0)
    assert.ok(tabs.slice(1).every(t => t.props.tabIndex === -1), 'roving tabindex keeps one tab in the tab order')
    const tablist = nodes.find(n => n.props.role === 'tablist')
    assert.equal(tablist.props['aria-label'], 'tabs.label')
    const panels = nodes.filter(n => n.props.role === 'tabpanel')
    assert.equal(panels.length, 5)
    for (const panel of panels) {
      assert.equal(panel.props.hidden, panel.props.id !== 'oku-tabpanel-overview')
      assert.equal(panel.props['aria-labelledby'], panel.props.id.replace('oku-tabpanel-', 'oku-tab-'))
    }
    const textOf = (id) => ui.texts(panels.find(p => p.props.id === 'oku-tabpanel-' + id)).join(' ')
    assert.match(textOf('overview'), /windows\.title/)
    assert.match(textOf('overview'), /trend\.title/)
    assert.match(textOf('overview'), /guard\.title/)
    assert.doesNotMatch(textOf('overview'), /models\.parityTitle/)
    assert.match(textOf('models'), /models\.parityTitle/)
    assert.match(textOf('models'), /models\.title/)
    assert.match(textOf('account'), /key\.section/)
    assert.match(textOf('appearance'), /panel\.placement/)
    assert.match(textOf('about'), /misc\.boundary/)
    const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert.ok(src.includes('.oku-tabpanel[hidden]{display:none}'), 'hidden tab panels are really hidden by CSS')
  })

  it('switches tabs on click and exposes only the selected panel', () => {
    const ui = harness()
    const draw = () => ui.nodes(ui.panelOf(open(ui)))
    const click = (name) => {
      draw().find(n => n.props.role === 'tab' && n.props.id === 'oku-tab-' + name).props.onClick()
      return draw()
    }
    let nodes = click('models')
    assert.equal(nodes.find(n => n.props.id === 'oku-tab-models').props['aria-selected'], true)
    assert.equal(nodes.find(n => n.props.id === 'oku-tab-overview').props['aria-selected'], false)
    assert.equal(nodes.find(n => n.props.id === 'oku-tabpanel-models').props.hidden, false)
    assert.equal(nodes.find(n => n.props.id === 'oku-tabpanel-overview').props.hidden, true)
    nodes = click('account')
    assert.equal(nodes.find(n => n.props.id === 'oku-tabpanel-account').props.hidden, false)
    assert.equal(nodes.find(n => n.props.id === 'oku-tabpanel-models').props.hidden, true)
    nodes = click('overview')
    assert.equal(nodes.find(n => n.props.id === 'oku-tabpanel-overview').props.hidden, false)
  })

  it('moves between tabs with ArrowLeft/ArrowRight/Home/End and wraps focus', () => {
    const ui = harness()
    const draw = () => ui.panelOf(open(ui))
    const active = () => ui.nodes(draw()).find(n => n.props.role === 'tab' && n.props['aria-selected']).props.id
    let prevented = 0
    const press = (key) => {
      const tab = ui.nodes(draw()).find(n => n.props.role === 'tab' && n.props['aria-selected'])
      tab.props.onKeyDown({ key, preventDefault() { prevented += 1 } })
    }
    press('ArrowRight')
    assert.equal(active(), 'oku-tab-models')
    press('ArrowRight')
    assert.equal(active(), 'oku-tab-account')
    press('ArrowLeft')
    assert.equal(active(), 'oku-tab-models')
    press('End')
    assert.equal(active(), 'oku-tab-about')
    press('ArrowRight')
    assert.equal(active(), 'oku-tab-overview', 'ArrowRight wraps from the last tab to the first')
    press('ArrowLeft')
    assert.equal(active(), 'oku-tab-about', 'ArrowLeft wraps from the first tab to the last')
    press('Home')
    assert.equal(active(), 'oku-tab-overview')
    assert.equal(prevented, 7)
    press('a')
    assert.equal(active(), 'oku-tab-overview', 'unrelated keys leave the active tab alone')
    assert.equal(prevented, 7)
  })
})

describe('multi-account management', () => {
  const BACKUP_ID = 'a'.repeat(32)
  const BACKUP_REF = 'DSH_OPENKODO_ACCOUNT_' + BACKUP_ID.toUpperCase()
  const ACCOUNTS_DATA = {
    ...DATA,
    accountsLimit: 20,
    accounts: [
      { id: 'legacy:OPENKODO_API_KEY', name: '', ref: 'OPENKODO_API_KEY', legacy: true, current: true, configured: true, source: 'ref' },
      { id: BACKUP_ID, name: 'Backup', ref: BACKUP_REF, legacy: false, current: false, configured: true, source: 'ref' },
    ],
  }
  const staticView = (ui, data = ACCOUNTS_DATA) => ({ ...ui.controller.getSnapshot(), panelOpen: true, data })
  const openAccountTab = (ui, data = ACCOUNTS_DATA) => {
    ui.nodes(ui.panelOf(staticView(ui, data))).find(n => n.props.role === 'tab' && n.props.id === 'oku-tab-account').props.onClick()
    return ui.nodes(ui.panelOf(staticView(ui, data)))
  }
  const accountRows = nodes => nodes.filter(n => String(n.props.className || '').split(' ').includes('oku-account-row'))
  const buttonWith = (nodes, label) => nodes.find(n => n.tag === 'button' && n.props.children === label)

  it('lists ordered accounts with current/key status and management actions in the Account tab', () => {
    const ui = harness()
    const nodes = openAccountTab(ui)
    const rows = accountRows(nodes)
    assert.equal(rows.length, 2)
    const first = ui.texts(rows[0]).join(' ')
    const second = ui.texts(rows[1]).join(' ')
    assert.match(first, /accounts\.defaultName/)
    assert.match(first, /accounts\.current/)
    assert.match(first, /state\.keySource\.ref/)
    assert.doesNotMatch(first, /accounts\.use/)
    assert.match(second, /Backup/)
    assert.match(second, /accounts\.use/)
    assert.match(second, /accounts\.rename/)
    assert.match(second, /accounts\.remove/)
    assert.match(ui.texts(nodes).join(' '), /accounts\.activeNote/)
    assert.ok(buttonWith(nodes, 'accounts.add'), 'add account entry point is present')

    const missing = {
      ...ACCOUNTS_DATA,
      accounts: ACCOUNTS_DATA.accounts.map((a, i) => i === 1 ? { ...a, configured: false, source: null } : a),
    }
    const ui2 = harness()
    const rows2 = accountRows(openAccountTab(ui2, missing))
    assert.match(ui2.texts(rows2[1]).join(' '), /accounts\.keyMissing/)
  })

  it('adds an account through the account action, refreshes, and clears the form', async () => {
    const NEW_ID = 'b'.repeat(32)
    const NEW_REF = 'DSH_OPENKODO_ACCOUNT_' + NEW_ID.toUpperCase()
    let data = ACCOUNTS_DATA
    const posts = []
    const ui = harness(async (_url, init) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        posts.push(body)
        if (body.action === 'add') {
          data = { ...ACCOUNTS_DATA, accounts: [...ACCOUNTS_DATA.accounts, { id: NEW_ID, name: body.name, ref: NEW_REF, legacy: false, current: false, configured: true, source: 'ref' }] }
        }
        return Response.json({ ok: true, activeRef: 'OPENKODO_API_KEY', activeChanged: false, route: { ok: true, updated: false, reason: 'unchanged' } })
      }
      return Response.json(data)
    })
    await ui.controller.refresh()
    const draw = () => ui.nodes(ui.panelOf({ ...ui.controller.getSnapshot(), panelOpen: true }))
    draw().find(n => n.props.role === 'tab' && n.props.id === 'oku-tab-account').props.onClick()
    buttonWith(draw(), 'accounts.add').props.onClick()
    let nodes = draw()
    nodes.find(n => n.tag === 'input' && n.props['aria-label'] === 'accounts.nameLabel').props.onChange({ target: { value: 'New One' } })
    nodes.find(n => n.tag === 'input' && n.props['aria-label'] === 'accounts.keyLabel').props.onChange({ target: { value: 'ok_live_new' } })
    const submit = buttonWith(draw(), 'accounts.addSubmit')
    assert.equal(submit.props.disabled, false)
    await submit.props.onClick()
    assert.deepEqual(posts, [{ action: 'add', name: 'New One', key: 'ok_live_new' }])
    nodes = draw()
    assert.equal(nodes.some(n => n.tag === 'input' && n.props['aria-label'] === 'accounts.nameLabel'), false, 'form closes after success')
    assert.equal(accountRows(nodes).length, 3)
    assert.match(ui.texts(accountRows(nodes)[2]).join(' '), /New One/)
  })

  it('accountAction surfaces failure codes and warns when the route update fails after an active switch', async () => {
    let mode = 'fail'
    let active = 'OPENKODO_API_KEY'
    const dataFor = () => ({
      ...ACCOUNTS_DATA,
      accounts: ACCOUNTS_DATA.accounts.map(a => ({ ...a, current: a.ref === active })),
    })
    const ui = harness(async (_url, init) => {
      if (init.method === 'POST') {
        const body = JSON.parse(init.body)
        if (mode === 'fail') return Response.json({ ok: false, reason: 'last-account' }, { status: 409 })
        if (body.action === 'select') {
          active = body.ref
          return Response.json({ ok: true, activeRef: active, activeChanged: true, route: { ok: false, reason: 'write-failed' } })
        }
        return Response.json({ ok: true, activeRef: active, activeChanged: false })
      }
      return Response.json(dataFor())
    })
    await ui.controller.refresh()
    assert.equal(ui.controller.getSnapshot().keyRevision, 0)
    assert.equal(await ui.controller.accountAction({ action: 'remove', ref: BACKUP_REF }), null)
    let snap = ui.controller.getSnapshot()
    assert.equal(snap.accountError.reason, 'last-account')
    assert.equal(snap.accountBusy, false)

    mode = 'ok'
    const result = await ui.controller.accountAction({ action: 'select', ref: BACKUP_REF })
    assert.equal(result.ok, true)
    snap = ui.controller.getSnapshot()
    assert.equal(snap.accountError, null)
    assert.equal(snap.accountBusy, false)
    assert.ok(snap.accountWarning, 'a failed route retarget is reported as a warning')
    assert.equal(snap.keyRevision, 1, 'switching the active account resets model selection context')
    assert.equal(snap.data.accounts.find(a => a.current).ref, BACKUP_REF)

    const text = ui.texts(ui.panelOf({ ...snap, panelOpen: true })).join(' ')
    assert.match(text, /accounts\.routeFailed/)
  })

  it('shows a friendly account error and asks for confirmation before removing an account', async () => {
    const posts = []
    const ui = harness(async (_url, init) => {
      if (init.method === 'POST') {
        posts.push(JSON.parse(init.body))
        return Response.json({ ok: true, activeRef: 'OPENKODO_API_KEY', activeChanged: false })
      }
      return Response.json(ACCOUNTS_DATA)
    })
    await ui.controller.refresh()
    const draw = () => ui.nodes(ui.panelOf({ ...ui.controller.getSnapshot(), panelOpen: true }))
    draw().find(n => n.props.role === 'tab' && n.props.id === 'oku-tab-account').props.onClick()
    let nodes = draw()
    const backupRow = () => accountRows(draw()).find(row => ui.texts(row).join(' ').includes('Backup'))
    buttonWith(ui.nodes(backupRow()), 'accounts.remove').props.onClick()
    nodes = draw()
    assert.match(ui.texts(nodes).join(' '), /accounts\.removePrompt/)
    assert.ok(buttonWith(nodes, 'accounts.confirmRemove'))
    buttonWith(nodes, 'models.cancel').props.onClick()
    assert.equal(buttonWith(draw(), 'accounts.confirmRemove'), undefined, 'cancel closes the confirmation')
    buttonWith(ui.nodes(backupRow()), 'accounts.remove').props.onClick()
    await buttonWith(draw(), 'accounts.confirmRemove').props.onClick()
    assert.deepEqual(posts, [{ action: 'remove', ref: BACKUP_REF }])
    assert.equal(buttonWith(draw(), 'accounts.confirmRemove'), undefined, 'the confirmation closes after a successful removal')

    const errorState = { ...ui.controller.getSnapshot(), panelOpen: true, data: ACCOUNTS_DATA, accountError: { reason: 'accounts-unreadable', message: 'x' } }
    assert.match(ui.texts(ui.panelOf(errorState)).join(' '), /accounts\.errUnreadable/)
  })
})
