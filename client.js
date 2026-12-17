/**
 * Browser half of `dsh-openkodo`.
 *
 * Plain classic script: the DSH shell loads it through `__ModuleLoader__`, the
 * factory receives only `react` from the browser module table, and the plugin
 * registers into official slots. No build step, no bundled React.
 *
 * Surfaces:
 *   - `conversation.composer.dock`: the compact chip (plan · balance · three window
 *     bars) above the composer;
 *   - `sidebar.footer.action`: the alternative placement at the sidebar foot;
 *   - `shell.overlay`: the detail dialog, mounted frame-wide so the docked
 *     composer's overflow cannot clip it.
 *
 * Everything the chip and the dialog show comes from one Host route
 * (`GET api/openkodo-usage/summary`), which itself is behind DSH's admission
 * chain. The API key never reaches this file.
 */
window.__ModuleLoader__.load({
  id: 'dsh-openkodo',
  factory: (require) => {
    const module = { exports: {} }
    const exports = module.exports

    let React = null
    try { React = require('react') } catch (_unavailable) { React = null }
    if (React === null) {
      // A throwing factory blanks the slot; degrade to a logged no-op instead.
      exports.name = 'dsh-openkodo'
      exports.apply = () => console.error('[dsh-openkodo] React is unavailable')
      return module.exports
    }
    const h = React.createElement
  const NS = 'openkodo-usage'
const SUMMARY_URL = 'api/openkodo-usage/summary'
const CREDENTIAL_URL = 'api/openkodo-usage/credential'
const SYNC_URL = 'api/openkodo-usage/sync'
const ACCOUNTS_URL = 'api/openkodo-usage/accounts'
  const DOCK_SLOT = 'conversation.composer.dock'
  const FOOTER_SLOT = 'sidebar.footer.action'
  // The Host config sets the default placement; this browser may override it, so a
  // user can move the chip without editing `cordis.patch.yml`.
  const PLACEMENT_KEY = 'dsh-openkodo.placement'
  // The package was renamed from its old folder name; honour a placement this
  // browser already stored under that older key.
  const LEGACY_PLACEMENT_KEY = 'dsh-openkodo-usage.placement'
  const ESTIMATE_MODEL_KEY = 'dsh-openkodo.estimateModel'
  const ESTIMATE_PROFILE_KEY = 'dsh-openkodo.estimateProfile'
  const ESTIMATE_PROFILES = ['chat', 'coding', 'agent']
  const TURN_PROFILES = {
    chat: { input: 800, cachedInput: 4000, output: 350 },
    coding: { input: 1000, cachedInput: 44000, output: 450 },
    agent: { input: 2000, cachedInput: 120000, output: 900 },
  }

  function readPlacement() {
    try {
      const stored = window.localStorage.getItem(PLACEMENT_KEY)
        ?? window.localStorage.getItem(LEGACY_PLACEMENT_KEY)
      return stored === 'dock' || stored === 'sidebar' || stored === 'both' ? stored : null
    } catch { return null }
  }

  function writePlacement(value) {
    try {
      window.localStorage.removeItem(LEGACY_PLACEMENT_KEY)
      if (value === null) window.localStorage.removeItem(PLACEMENT_KEY)
      else window.localStorage.setItem(PLACEMENT_KEY, value)
    } catch { /* a blocked storage only costs the override, not the panel */ }
  }

  function readEstimateModel() {
    try {
      const stored = window.localStorage.getItem(ESTIMATE_MODEL_KEY)
      return typeof stored === 'string' && stored !== '' ? stored : null
    } catch { return null }
  }

  function writeEstimateModel(value) {
    try {
      if (typeof value !== 'string' || value === '') window.localStorage.removeItem(ESTIMATE_MODEL_KEY)
      else window.localStorage.setItem(ESTIMATE_MODEL_KEY, value)
    } catch { /* ignore storage errors */ }
  }

  function readEstimateProfile() {
    try {
      const stored = window.localStorage.getItem(ESTIMATE_PROFILE_KEY)
      return ESTIMATE_PROFILES.indexOf(stored) >= 0 ? stored : 'coding'
    } catch { return 'coding' }
  }

  function writeEstimateProfile(value) {
    try {
      if (ESTIMATE_PROFILES.indexOf(value) < 0 || value === 'coding') window.localStorage.removeItem(ESTIMATE_PROFILE_KEY)
      else window.localStorage.setItem(ESTIMATE_PROFILE_KEY, value)
    } catch { /* ignore storage errors */ }
  }

  // ---------------------------------------------------------------- copy
  // Ordered as the host expects (`zh` and `en` are the baseline dictionaries).
  // Every user-visible string lives here, never inline in a component.
  const zh = {
    'chip.win5h': '5 小时',
    'chip.short5h': '5h',
    'chip.short7d': '周',
    'chip.shortMonth': '月',
    'chip.win7d': '本周',
    'chip.month': '本月',
    'chip.stale': '缓存',
    'chip.loading': '加载中…',
    'chip.open': '点击查看 OpenKodo 额度与模型详情',
    'chip.label': 'OpenKodo 额度',
    'panel.title': 'OpenKodo 额度总览',
    'panel.close': '关闭',
    'panel.refresh': '刷新',
    'panel.readFailed': '读取面板失败（{message}），请点击刷新重试。',
    'panel.refreshing': '刷新中…',
    'panel.updated': '更新于',
    'panel.stale': '缓存快照',
    'panel.staleHint': '最新一次拉取失败，当前展示为上次成功获取的缓存数据。',
    'panel.retryAt': '下次重试',
    'panel.balance': '可用余额',
    'panel.included': '套餐总额',
    'panel.plan': '套餐',
    'panel.account': '账号',
    'tabs.label': '面板分区',
    'tab.overview': '概览',
    'tab.models': '模型',
    'tab.account': '账号',
    'tab.appearance': '外观',
    'tab.about': '关于',
    'appearance.themeNote': '配色跟随 DSH 主题，自动适配明暗模式。',
    'about.description': 'OpenKodo 额度与模型面板：查看余额、额度窗口和用量，并管理 openkodo 模型路由。',
    'about.privacy': 'API Key 只留在 Host 侧；浏览器只接收换算后的数值与脱敏账号信息，用量历史仅保存在本机。',
    'panel.placement': '入口显示位置',
    'panel.placementDock': '输入框上方',
    'panel.placementSidebar': '侧边栏底部',
    'panel.placementBoth': '同时显示',
    'windows.title': '套餐周期额度',
    'window.5h': '5 小时窗口',
    'window.7d': '7 天窗口',
    'window.month': '本月账期',
    'window.used': '已用',
    'window.limit': '限额',
    'window.remaining': '剩余',
    'window.reset': '重置于',
    'window.resetsIn': '剩余时间',
    'window.dayUnit': '天 ',
    'window.inactive': '暂未激活',
    'window.inactiveHint': '当前周期内暂无消费，首次调用后开始计时。',
    'window.monthFallback': '注：本月已用额由「套餐总额 − 可用余额」推算，仅供参考。',
    'usage.title': '近 30 天用量统计',
    'usage.cost': '累计消费',
    'usage.requests': '总请求数',
    'usage.requestsSplit': '成功 {ok} · 失败 {failed}',
    'usage.successRate': '成功率 {pct}',
    'usage.tokens': '总 Token 数',
    'usage.tokensSplit': '输入 {input} · 输出 {output}',
    'usage.cache': '缓存命中率',
    'usage.cacheSplit': '命中 {cached} · 写入 {write}',
    'guard.title': '5 小时请求频率护栏',
    'guard.total': '总请求数',
    'guard.none': '当前暂无活跃的模型请求窗口。',
    'models.title': '本月单模型明细',
    'models.limitedByPlan': '受套餐总额限制',
    'models.usable': '实际可用',
    'models.onlyUsed': '仅显示本月有消耗的模型',
    'models.none': '本月暂无模型消耗记录。',
    'models.unsupported': 'OpenKodo 的 API Key 接口暂未开放单模型月度消耗与限额数据（目前仅网页控制台可见）。上游支持后此处将自动展示。',
    'state.unconfigured': '尚未配置 OpenKodo API Key',
    'state.replaceKey': '更换 OpenKodo API Key',
    'state.unconfiguredHint': '请在下方粘贴 API Key，或通过环境变量 {ref} / ~/.dsh/.credentials.yaml（refs 段）配置。',
    'state.keySource.config': '凭据来源：插件配置',
    'state.keySource.record': '凭据来源：凭据记录',
    'state.keySource.ref': '凭据来源：本机凭据库',
    'state.keySource.file': '凭据来源：.credentials.yaml',
    'state.keySource.env': '凭据来源：环境变量',
    'key.placeholder': '粘贴 ok_live_…（仅安全存于本机凭据库）',
    'key.save': '保存',
    'key.saving': '保存中…',
    'key.clear': '清除',
    'key.clearExternalHint': '此密钥来自插件配置或外部来源，无法在此清除；请修改配置（或环境变量/.credentials.yaml）后刷新。',
    'key.invalid': 'API Key 格式无效，请检查是否包含空白或非法字符。',
    'key.noStore': '当前环境未挂载本机凭据库，请改用环境变量或 .credentials.yaml 配置。',
    'key.section': 'API 凭据',
    'key.manage': '管理 API Key',
    'key.hideManage': '收起',
    'key.show': '显示',
    'key.hide': '隐藏',
    'key.inputLabel': 'OpenKodo API Key',
    'accounts.title': '账号管理',
    'accounts.defaultName': '默认账号',
    'accounts.current': '当前',
    'accounts.keyOk': '已配置 Key',
    'accounts.keyMissing': '未配置 Key',
    'accounts.use': '设为当前',
    'accounts.rename': '重命名',
    'accounts.moveUp': '上移',
    'accounts.moveDown': '下移',
    'accounts.remove': '删除',
    'accounts.renameLabel': '账号名称',
    'accounts.nameLabel': '账号名称',
    'accounts.namePlaceholder': '账号名称',
    'accounts.keyLabel': 'OpenKodo API Key',
    'accounts.saveName': '保存名称',
    'accounts.removePrompt': '确认删除账号「{name}」？此操作不可撤销。',
    'accounts.confirmRemove': '确认删除',
    'accounts.add': '添加账号',
    'accounts.addSubmit': '添加',
    'accounts.limit': '最多管理 20 个账号。',
    'accounts.empty': '还没有账号，点击下方「添加账号」。',
    'accounts.activeNote': '账号顺序即优先级，首位为当前账号。切换账号会同步更新由本插件管理的 openkodo 路由，使模型调用也使用所选账号的 Key；未由本插件管理的路由需手动调整。',
    'accounts.routeFailed': '账号已切换，但 openkodo 路由的凭据引用更新失败；模型调用可能仍在使用旧账号，请重试或在「模型」页重新保存。',
    'accounts.reloadFailed': '账号已更新，但面板刷新失败，请点击「刷新」重试。',
    'accounts.errInvalidName': '请输入 1–80 个字符的账号名称。',
    'accounts.errInvalidKey': 'API Key 为空或格式无效。',
    'accounts.errLimit': '最多管理 20 个账号。',
    'accounts.errNotFound': '账号不存在，可能已被其他窗口修改，请刷新后重试。',
    'accounts.errLast': '至少保留一个账号；如需停用可清除其 API Key。',
    'accounts.errNoStore': '当前环境未提供凭据库，无法保存 Key。',
    'accounts.errCredWrite': '写入凭据库失败：{message}',
    'accounts.errCredDelete': '删除凭据失败：{message}',
    'accounts.errWrite': '保存账号列表失败，请检查磁盘权限后重试。',
    'accounts.errUnreadable': '账号数据文件无法读取，请检查 $DSH_HOME/openkodo-usage/accounts.json。',
    'accounts.errInvalidPosition': '账号位置无效。',
    'accounts.errInvalidAction': '不支持的操作。',
    'accounts.errGeneric': '操作失败：{message}',
    'error.unauthorized': 'API Key 无效或已失效（HTTP {status}），请在 OpenKodo 控制台核对后重新填写。',
    'error.rate-limited': '触发 OpenKodo 频控或 5 小时限制（HTTP 429），系统将自动退避重试，您也可稍后手动刷新。',
    'error.payment': '额度或账户余额不足，或服务暂时不可用（HTTP 402），请稍后重试或检查 OpenKodo 账户。',
    'error.network': '暂时无法连接 OpenKodo（{message}），当前显示为上次缓存数据。',
    'error.timeout': '请求 OpenKodo 超时，当前显示为上次缓存数据。',
    'error.server': 'OpenKodo 服务暂不可用（HTTP {status}）。',
    'error.bad-payload': 'OpenKodo 返回了无法识别的数据格式。',
    'error.missing-key': '尚未配置 OpenKodo API Key。',
    'error.internal': '插件运行异常：{message}',
    'misc.na': '—',
    'estimate.title': '预估剩余调用次数',
    'estimate.calls': '约 {n} 次',
    'estimate.perCallProfile': '按{profile}场景单次 {cost} 估算',
    'estimate.profileLabel': '估算场景',
    'estimate.profile.chat': '对话',
    'estimate.profile.coding': '编程',
    'estimate.profile.agent': 'Agent',
    'estimate.profileTip.chat': '轻对话：每轮约 5.1K tokens（输入 800 · 缓存 4,000 · 输出 350）',
    'estimate.profileTip.coding': '标准编程：每轮约 45.5K tokens（输入 1,000 · 缓存 44,000 · 输出 450）',
    'estimate.profileTip.agent': '长程 Agent：每轮约 123K tokens（输入 2,000 · 缓存 120,000 · 输出 900）',
    'estimate.selectModel': '参考模型',
    'estimate.autoModel': '自动（最省模型）',
    'estimate.autoModelNamed': '自动（最省 · {model}）',
    'estimate.bottleneck.h5': '受限于 5 小时额度',
    'estimate.bottleneck.d7': '受限于每周额度',
    'estimate.bottleneck.month': '受限于本月额度',
    'estimate.model': '参考模型：{model}',
    'estimate.reason.no-usage': '暂未获取到用量数据，无法估算。',
    'estimate.reason.catalog-pending': '正在同步模型目录…',
    'estimate.reason.catalog-failed': '模型目录拉取失败，暂不估算。',
    'estimate.reason.no-account': '尚未配置可用 API Key，无法确认套餐可用模型。',
    'estimate.reason.no-model': '未找到同时可用且已公布价格的模型。',
    'estimate.reason.no-price': '当前模型未公布价格，无法估算。',
    'estimate.reason.no-allowance': '当前暂无可用剩余额度。',
    'estimate.reason.internal': '内部异常，暂不估算。',
    'estimate.reasons': '目录共 {models} 个模型 · 当前可用 {callable} 个',
    'side.callsLeft': '约可再调用 {n} 次',
    'trend.title': '消费趋势',
    'trend.spentToday': '今日已用',
    'trend.spentAll': '记录期内累计',
    'trend.samples': '共 {n} 个采样点 · 始于 {from}',
    'trend.empty': '暂无足够历史样本：余额发生变化时会自动采样，累计满 2 个点后即展示趋势曲线。',
    'trend.firstSample': '已记录第 1 个采样点（{when} · 余额 {balance}），余额再次变化后将绘制曲线。',
    'trend.rate': '平均消耗速率',
    'trend.ratePerHour': '约 {cost}/小时',
    'trend.ratePerDay': '约 {cost}/天',
    'trend.pointReadout': '{when} · 余额 {balance}',
    'trend.range': '{start} → {end}',
    'trend.keyboardHint': '悬停曲线或按方向键查看节点',
    'models.parityTitle': '模型选择器配置',
    'models.refreshModels': '刷新官网目录',
    'models.refreshingModels': '同步中…',
    'models.parity': '已启用 {declared} / {chat} 个对话模型',
    'models.parityNoDeclared': '当前 Key 可调用 {chat} 个对话模型',
    'models.parityPending': '正在拉取官网模型目录…',
    'models.keyRequired': '配置 API Key 后可查看可用模型。',
    'models.parityFailed': '模型目录拉取失败，暂时无法核对。',
    'models.parityStale': '当前列表来自 {when} 的缓存目录（最近一次同步失败），请点击「刷新官网目录」重试。',
    'models.hint': '批量操作只影响当前结果。保存时会写入所有已选模型，包括筛选隐藏的模型。',
    'models.priceIn': '输入 ${v}/M',
    'models.priceCached': '缓存 ${v}/M',
    'models.priceOut': '输出 ${v}/M',
    'models.rateInLabel': '输入',
    'models.rateCachedLabel': '缓存',
    'models.rateOutLabel': '输出',
    'models.priceUnpublished': '上游未公布价格',
    'models.ctxLabel': '上下文',
    'models.out': '最大输出 {out}',
    'models.outLabel': '最大输出',
    'models.efforts': '思考档位：{list}',
    'models.effortsNone': '不支持思考档位',
    'models.refreshedSummary': '同步于 {when} · 共 {count} 个',
    'models.generatorsOmitted': '注：图像 / 视频生成类模型已自动隐藏（DSH 仅支持对话模型）。',
    'models.syncing': '保存中…',
    'models.syncCreated': '已创建 openkodo 路由，所选模型已加入选择器。',
    'models.syncUpdated': '已更新 openkodo 路由配置。',
    'models.syncUnchanged': '配置已是最新，无需重复写入。',
    'models.syncNoKey': '请先在上方配置 OpenKodo API Key，再保存模型选择。',
    'models.syncNoEditor': '当前配置环境未挂载配置编辑器，无法写入路由。',
    'models.syncFailed': '保存失败：{message}',
    'models.syncCatalog': '模型目录暂不可用，请稍后重试。',
    'models.syncNoModels': '所选模型已不可用，或当前没有可同步的对话模型。请刷新模型列表后重试。',
    'models.state.declared': '已启用',
    'models.state.missing': '未启用',
    'models.state.extra': '不可用',
    'models.state.unknown': '状态未知',
    'models.noChat': '当前 Key 没有可用的对话模型。',
    'models.state.add': '待启用',
    'models.state.remove': '待停用',
    'models.billingSubscription': '订阅内',
    'models.billingWallet': '走余额',
    'models.availabilityTip': '模型来自 OpenKodo API 返回的当前列表，具体是否可用未知，请以实际调用为准。「订阅内 / 走余额」为根据套餐规则、公开目录或实测经验做出的预测 / 实测归类，仅供参考，实际扣费以账单为准。',
    'models.visionYes': '支持图片',
    'models.visionNo': '仅文本',
    'models.selectAll': '全选',
    'models.selectNone': '全不选',
    'models.selectVisible': '选中当前结果',
    'models.clearVisible': '取消选中当前结果',
    'models.selection': '已选 {n} · 显示 {visible}/{total}',
    'models.syncSelected': '保存选择（{n} 个）',
    'models.syncNone': '移除路由…',
    'models.removePrompt': '将移除 openkodo 路由和它的全部模型，保留 API Key。',
    'models.confirmRemove': '确认移除',
    'models.cancel': '取消',
    'models.syncRemoved': '已移除 openkodo 路由，当前未启用任何模型。',
    'models.dirtyHint': '启用 {add} 个 · 停用 {remove} 个',
    'models.savedWithoutRefresh': '已保存，但列表刷新失败，编辑已暂停。请点击「刷新」重新载入后继续。',
    'models.searchPlaceholder': '搜索模型名称或 ID…',
    'models.filterAll': '全部',
    'models.filterDeclared': '已启用',
    'models.filterMissing': '未启用',
    'models.filterVision': '支持图片',
    'models.sortLabel': '排序方式',
    'models.sortName': '按名称',
    'models.sortPriceAsc': '价格从低到高',
    'models.sortPriceDesc': '价格从高到低',
    'models.sortCtxDesc': '上下文从大到小',
    'models.noMatch': '没有符合当前筛选条件的模型。',
    'models.clearFilters': '清空筛选',
    'models.resetChanges': '撤销修改',
    'models.extraHint': '保存时移除 {n} 个不可用模型',
    'models.cleanExtra': '清理失效模型（{n} 个）',
    'models.offpeakTag': '闲时价',
    'models.standardTip': '标准价：输入 ${in}/M · 输出 ${out}/M',
    'models.tierHighTag': '>{threshold} 高阶档',
    'models.tierHighTip': '超长上下文高阶档（>{threshold}）：输入 ${in}/M · 输出 ${out}/M',
    'misc.boundary': '提示：当前接口仅提供账户总览与周期额度，单模型月度消耗需在 OpenKodo 网页控制台查看。',
  }
  const en = {
    'chip.win5h': '5h',
    'chip.short5h': '5h',
    'chip.short7d': 'Wk',
    'chip.shortMonth': 'Mo',
    'chip.win7d': 'Week',
    'chip.month': 'Month',
    'chip.stale': 'Cached',
    'chip.loading': 'Loading…',
    'chip.open': 'Open OpenKodo usage & model details',
    'chip.label': 'OpenKodo usage',
    'panel.title': 'OpenKodo usage overview',
    'panel.close': 'Close',
    'panel.refresh': 'Refresh',
    'panel.readFailed': 'Panel unavailable ({message}). Click Refresh to retry.',
    'panel.refreshing': 'Refreshing…',
    'panel.updated': 'Updated',
    'panel.stale': 'Cached snapshot',
    'panel.staleHint': 'The latest read failed; showing the last successful snapshot.',
    'panel.retryAt': 'Next retry',
    'panel.balance': 'Available balance',
    'panel.included': 'Plan quota',
    'panel.plan': 'Plan',
    'panel.account': 'Account',
    'tabs.label': 'Panel sections',
    'tab.overview': 'Overview',
    'tab.models': 'Models',
    'tab.account': 'Account',
    'tab.appearance': 'Appearance',
    'tab.about': 'About',
    'appearance.themeNote': 'Colors follow the DSH theme and adapt to light and dark mode automatically.',
    'about.description': 'OpenKodo usage and model panel: balances, quota windows, usage, and the openkodo model route.',
    'about.privacy': 'The API key stays on the Host; the browser only receives derived numbers and masked account info. Usage history is stored locally.',
    'panel.placement': 'Entry placement',
    'panel.placementDock': 'Above composer',
    'panel.placementSidebar': 'Sidebar foot',
    'panel.placementBoth': 'Both',
    'windows.title': 'Package windows',
    'window.5h': '5-hour window',
    'window.7d': '7-day window',
    'window.month': 'Monthly period',
    'window.used': 'Used',
    'window.limit': 'Limit',
    'window.remaining': 'Left',
    'window.reset': 'Resets',
    'window.resetsIn': 'Time left',
    'window.dayUnit': 'd ',
    'window.inactive': 'Not active yet',
    'window.inactiveHint': 'No spend in this window yet; countdown starts on the first request.',
    'window.monthFallback': 'Note: Monthly spend is estimated from `quota − balance` for reference only.',
    'usage.title': 'Last 30 days',
    'usage.cost': 'Total spend',
    'usage.requests': 'Requests',
    'usage.requestsSplit': '{ok} ok · {failed} failed',
    'usage.successRate': '{pct} success',
    'usage.tokens': 'Total tokens',
    'usage.tokensSplit': '{input} in · {output} out',
    'usage.cache': 'Cache hit rate',
    'usage.cacheSplit': '{cached} hit · {write} written',
    'guard.title': '5-hour request guardrail',
    'guard.total': 'Total requests',
    'guard.none': 'No active model request window.',
    'models.title': 'Per-model monthly usage',
    'models.limitedByPlan': 'plan-capped',
    'models.usable': 'Usable',
    'models.onlyUsed': 'Only models used this month',
    'models.none': 'No model spend recorded this month.',
    'models.unsupported': 'The OpenKodo API-key endpoint does not yet expose per-model monthly spend or caps (available on the web console only). This section will populate automatically once supported.',
    'state.unconfigured': 'No OpenKodo API key configured',
    'state.replaceKey': 'Replace OpenKodo API key',
    'state.unconfiguredHint': 'Paste an API key below, or configure {ref} via environment variable or ~/.dsh/.credentials.yaml (`refs:`).',
    'state.keySource.config': 'Source: plugin config',
    'state.keySource.record': 'Source: credential record',
    'state.keySource.ref': 'Source: credential store',
    'state.keySource.file': 'Source: .credentials.yaml',
    'state.keySource.env': 'Source: environment',
    'key.placeholder': 'Paste ok_live_… (stored safely in local credential store)',
    'key.save': 'Save',
    'key.saving': 'Saving…',
    'key.clear': 'Clear',
    'key.clearExternalHint': 'This key comes from plugin config or an external source and cannot be cleared here; edit the config (or env var/.credentials.yaml), then refresh.',
    'key.invalid': 'Invalid API key format; check for whitespace or control characters.',
    'key.noStore': 'No local credential store is mounted; use an environment variable or .credentials.yaml.',
    'key.section': 'API credential',
    'key.manage': 'Manage API key',
    'key.hideManage': 'Hide',
    'key.show': 'Show',
    'key.hide': 'Hide',
    'key.inputLabel': 'OpenKodo API key',
    'accounts.title': 'Accounts',
    'accounts.defaultName': 'Default account',
    'accounts.current': 'Current',
    'accounts.keyOk': 'Key configured',
    'accounts.keyMissing': 'Key missing',
    'accounts.use': 'Use this account',
    'accounts.rename': 'Rename',
    'accounts.moveUp': 'Move up',
    'accounts.moveDown': 'Move down',
    'accounts.remove': 'Remove',
    'accounts.renameLabel': 'Account name',
    'accounts.nameLabel': 'Account name',
    'accounts.namePlaceholder': 'Account name',
    'accounts.keyLabel': 'OpenKodo API key',
    'accounts.saveName': 'Save name',
    'accounts.removePrompt': 'Remove account "{name}"? This cannot be undone.',
    'accounts.confirmRemove': 'Remove account',
    'accounts.add': 'Add account',
    'accounts.addSubmit': 'Add',
    'accounts.limit': 'At most 20 accounts are supported.',
    'accounts.empty': 'No accounts yet. Use Add account below.',
    'accounts.activeNote': 'Order is priority and the first account is current. Switching accounts also retargets the openkodo route managed by this plugin so model calls use the selected key; routes not managed here need manual edits.',
    'accounts.routeFailed': 'Account switched, but the openkodo route credential reference could not be updated; model calls may still use the old account. Retry or re-save from Models.',
    'accounts.reloadFailed': 'Account updated, but the panel could not reload. Click Refresh to retry.',
    'accounts.errInvalidName': 'Enter an account name of 1–80 characters.',
    'accounts.errInvalidKey': 'The API key is empty or invalid.',
    'accounts.errLimit': 'At most 20 accounts are supported.',
    'accounts.errNotFound': 'Account not found; it may have been changed in another window. Refresh and retry.',
    'accounts.errLast': 'Keep at least one account; clear its API key to disable it instead.',
    'accounts.errNoStore': 'No credential store is available, so the key cannot be saved.',
    'accounts.errCredWrite': 'Could not store the credential: {message}',
    'accounts.errCredDelete': 'Could not delete the credential: {message}',
    'accounts.errWrite': 'Could not save the account list. Check disk permissions and retry.',
    'accounts.errUnreadable': 'The account data file could not be read. Check $DSH_HOME/openkodo-usage/accounts.json.',
    'accounts.errInvalidPosition': 'Invalid account position.',
    'accounts.errInvalidAction': 'Unsupported action.',
    'accounts.errGeneric': 'Action failed: {message}',
    'error.unauthorized': 'Invalid or expired API key (HTTP {status}). Verify it in the OpenKodo console and re-enter.',
    'error.rate-limited': 'OpenKodo rate or 5-hour limit reached (HTTP 429). Retrying automatically; you may also refresh later.',
    'error.payment': 'Insufficient quota or account balance, or OpenKodo is temporarily unavailable (HTTP 402). Try again later or check your OpenKodo account.',
    'error.network': 'Unable to reach OpenKodo ({message}); showing cached data.',
    'error.timeout': 'OpenKodo request timed out; showing cached data.',
    'error.server': 'OpenKodo service error (HTTP {status}).',
    'error.bad-payload': 'OpenKodo returned an unrecognized response format.',
    'error.missing-key': 'No OpenKodo API key configured.',
    'error.internal': 'Plugin error: {message}',
    'misc.na': '—',
    'estimate.title': 'Estimated calls remaining',
    'estimate.calls': '~{n} calls',
    'estimate.perCallProfile': 'Based on {cost} per {profile} turn',
    'estimate.profileLabel': 'Turn profile',
    'estimate.profile.chat': 'Chat',
    'estimate.profile.coding': 'Coding',
    'estimate.profile.agent': 'Agent',
    'estimate.profileTip.chat': 'Light chat: ~5.1K tokens/turn (800 in · 4,000 cached · 350 out)',
    'estimate.profileTip.coding': 'Coding: ~45.5K tokens/turn (1,000 in · 44,000 cached · 450 out)',
    'estimate.profileTip.agent': 'Agent: ~123K tokens/turn (2,000 in · 120,000 cached · 900 out)',
    'estimate.selectModel': 'Reference model',
    'estimate.autoModel': 'Auto (cheapest)',
    'estimate.autoModelNamed': 'Auto (cheapest · {model})',
    'estimate.bottleneck.h5': 'Capped by 5h window',
    'estimate.bottleneck.d7': 'Capped by weekly window',
    'estimate.bottleneck.month': 'Capped by monthly quota',
    'estimate.model': 'Ref: {model}',
    'estimate.reason.no-usage': 'No usage data yet; unable to estimate.',
    'estimate.reason.catalog-pending': 'Syncing model catalogue…',
    'estimate.reason.catalog-failed': 'Catalogue unavailable; unable to estimate.',
    'estimate.reason.no-account': 'No API key yet; cannot confirm plan models.',
    'estimate.reason.no-model': 'No model is both callable and priced.',
    'estimate.reason.no-price': 'This model publishes no price; unable to estimate.',
    'estimate.reason.no-allowance': 'No remaining quota available right now.',
    'estimate.reason.internal': 'Internal error; unable to estimate.',
    'estimate.reasons': '{models} models in catalogue · {callable} callable',
    'side.callsLeft': '~{n} calls left',
    'trend.title': 'Spend trend',
    'trend.spentToday': 'Spent today',
    'trend.spentAll': 'Total in period',
    'trend.samples': '{n} samples · since {from}',
    'trend.empty': 'Not enough history yet: samples are recorded when balance changes, and a trend line appears after 2 points.',
    'trend.firstSample': '1st sample recorded ({when} · balance {balance}); the chart appears after the next balance change.',
    'trend.rate': 'Avg burn rate',
    'trend.ratePerHour': '~{cost}/hr',
    'trend.ratePerDay': '~{cost}/day',
    'trend.pointReadout': '{when} · Balance {balance}',
    'trend.range': '{start} → {end}',
    'trend.keyboardHint': 'Hover or use arrow keys to inspect',
    'models.parityTitle': 'Model picker configuration',
    'models.refreshModels': 'Refresh catalogue',
    'models.refreshingModels': 'Syncing…',
    'models.parity': '{declared} / {chat} chat models enabled',
    'models.parityNoDeclared': '{chat} callable chat models',
    'models.parityPending': 'Syncing official model catalogue…',
    'models.keyRequired': 'Configure an API key to see available models.',
    'models.parityFailed': 'Unable to fetch catalogue for comparison.',
    'models.parityStale': 'Showing cached catalogue from {when} (last sync failed). Click Refresh catalogue to retry.',
    'models.hint': 'Bulk actions affect only visible results. Saving includes every selected model, even when hidden by a filter.',
    'models.priceIn': 'in ${v}/M',
    'models.priceCached': 'cached ${v}/M',
    'models.priceOut': 'out ${v}/M',
    'models.rateInLabel': 'in',
    'models.rateCachedLabel': 'cache',
    'models.rateOutLabel': 'out',
    'models.priceUnpublished': 'no published price',
    'models.ctxLabel': 'Context',
    'models.out': 'max out {out}',
    'models.outLabel': 'max out',
    'models.efforts': 'Efforts: {list}',
    'models.effortsNone': 'No reasoning efforts',
    'models.refreshedSummary': 'Synced {when} · {count} total',
    'models.generatorsOmitted': 'Note: Image and video generation models are hidden (DSH supports chat models only).',
    'models.syncing': 'Saving…',
    'models.syncCreated': 'Created openkodo route; selected models are now in the picker.',
    'models.syncUpdated': 'Updated openkodo route configuration.',
    'models.syncUnchanged': 'Configuration is already up to date.',
    'models.syncNoKey': 'Configure an OpenKodo API key above before saving models.',
    'models.syncNoEditor': 'No config editor mounted in this profile; cannot write route.',
    'models.syncFailed': 'Save failed: {message}',
    'models.syncCatalog': 'Model catalogue unavailable; try again later.',
    'models.syncNoModels': 'Some selected models are unavailable, or there are no chat models to sync. Refresh the model list and try again.',
    'models.state.declared': 'Enabled',
    'models.state.missing': 'Disabled',
    'models.state.extra': 'Unavailable',
    'models.state.unknown': 'Unknown',
    'models.noChat': 'No chat models are available for this key.',
    'models.state.add': 'To enable',
    'models.state.remove': 'To disable',
    'models.billingSubscription': 'In subscription',
    'models.billingWallet': 'Wallet balance',
    'models.availabilityTip': 'Models come from the list returned by the OpenKodo API; whether each one is actually usable is unknown — real calls are authoritative. In subscription / Wallet balance labels are predictions from plan rules, published catalogues or measured experience, not a guarantee; actual charges on your bill prevail.',
    'models.visionYes': 'images',
    'models.visionNo': 'text only',
    'models.selectAll': 'Select all',
    'models.selectNone': 'Select none',
    'models.selectVisible': 'Select results',
    'models.clearVisible': 'Deselect results',
    'models.selection': 'Selected: {n} · Showing {visible}/{total}',
    'models.syncSelected': 'Save selection ({n})',
    'models.syncNone': 'Remove route…',
    'models.removePrompt': 'Remove the entire openkodo route and all of its models from the picker?',
    'models.confirmRemove': 'Confirm removal',
    'models.cancel': 'Cancel',
    'models.syncRemoved': 'Removed openkodo route; no models enabled.',
    'models.dirtyHint': 'Enable: {add} · Disable: {remove}',
    'models.savedWithoutRefresh': 'Saved, but the list could not reload. Editing is paused; click Refresh to reload before continuing.',
    'models.searchPlaceholder': 'Search name or ID',
    'models.filterAll': 'All',
    'models.filterDeclared': 'Enabled',
    'models.filterMissing': 'Disabled',
    'models.filterVision': 'Vision',
    'models.sortLabel': 'Sort by',
    'models.sortName': 'Name',
    'models.sortPriceAsc': 'Price: low to high',
    'models.sortPriceDesc': 'Price: high to low',
    'models.sortCtxDesc': 'Context: largest',
    'models.noMatch': 'No models match the current filter.',
    'models.clearFilters': 'Reset filters',
    'models.resetChanges': 'Discard',
    'models.extraHint': 'Saving removes {n} unavailable model(s)',
    'models.cleanExtra': 'Remove unavailable ({n})',
    'models.offpeakTag': 'Off-peak',
    'models.standardTip': 'Standard: in ${in}/M · out ${out}/M',
    'models.tierHighTag': '>{threshold} high tier',
    'models.tierHighTip': 'Long-context tier (>{threshold}): in ${in}/M · out ${out}/M',
    'misc.boundary': 'Note: This endpoint provides account & period quotas only; per-model spend is available in the OpenKodo web console.',
  }
  const dictionaries = { zh, en }

  // ------------------------------------------------------------- formatting
  const MICROS = 1e6

  function fmtUsd(micros) {
    if (typeof micros !== 'number' || !Number.isFinite(micros) || micros < 0) return '$0.00'
    const v = micros / MICROS
    if (v === 0) return '$0.00'
    if (v >= 1) return '$' + v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    const mag = Math.floor(Math.log10(v))
    const dec = Math.min(8, Math.max(2, 3 - mag))
    let s = v.toFixed(dec)
    if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '')
    const parts = s.split('.')
    if ((parts[1] || '').length < 2) s = parts[0] + '.' + ((parts[1] || '') + '00').slice(0, 2)
    return '$' + s
  }

  function fmtCount(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '—'
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  }

  function fmtCompactTokens(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '—'
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1).replace(/\.0$/, '') + 'M'
    if (n >= 1000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace(/\.0$/, '') + 'K'
    return String(Math.round(n))
  }

  /**
   * A per-million-token price as money.
   *
   * The catalogue quotes micro-dollars per million tokens, so the plain dollar
   * formatter is right for most models and useless for the cheapest: $0.0694/M
   * must not flatten to "$0.07". Two significant digits keep the cheap end
   * readable without turning an expensive model into noise.
   */
  function fmtRate(micros) {
    if (typeof micros !== 'number' || !Number.isFinite(micros) || micros < 0) return '—'
    const v = micros / MICROS
    if (v === 0) return '0'
    if (v >= 100) return v.toFixed(0)
    let text
    if (v >= 10) text = v.toFixed(1).replace(/\.0$/, '')
    else if (v >= 1) text = v.toFixed(2).replace(/\.?0+$/, '')
    else if (v >= 0.001) text = v.toFixed(3).replace(/\.?0+$/, '')
    // A positive rate must never render as a bare 0: "$0/M" says the model is
    // free, and a rate this small is still a rate. Four decimals is the smallest
    // figure the catalogue itself publishes.
    else text = v.toFixed(4).replace(/\.?0+$/, '')
    return text === '' ? '0' : text
  }

  /**
   * A percent for display.
   *
   * Two rules keep the reading honest: a window that has been used never prints
   * `0%` (rounding a 0.04% use to zero would say "nothing spent"), and a window
   * that has not been exhausted never prints `100%` (only a real refusal, i.e.
   * >= 100%, does). Everything between rounds to one decimal, capped at 99.9.
   */
  function fmtPct(p) {
    if (typeof p !== 'number' || !Number.isFinite(p)) return '0%'
    if (p <= 0) return '0%'
    if (p >= 100) return '100%'
    if (p < 0.1) return '<0.1%'
    // Truncation, matching the Host's own formatter: 99.96% reads 99.9%, never
    // 100%, so a window with headroom left is never shown as exhausted.
    const r = Math.floor(p * 10 + 1e-9) / 10
    return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)) + '%'
  }

  function barWidth(p) {
    if (typeof p !== 'number' || !Number.isFinite(p) || p <= 0) return 0
    return Math.max(1.5, Math.min(100, p))
  }

  /**
   * A per-call cost small enough to be unreadable in dollars.
   *
   * `$0.000328` is eight characters of noise; the same amount reads instantly as
   * `328µ$`. Above one cent the ordinary dollar format is clearer, so the scale
   * only changes where it genuinely helps.
   */
  function fmtCost(micros) {
    if (typeof micros !== 'number' || !Number.isFinite(micros) || micros <= 0) return '$0'
    // At a cent or more the ordinary dollar format is clearer than any scale suffix.
    if (micros >= 10_000) return fmtUsd(Math.round(micros))
    if (micros >= 1) return Math.round(micros) + 'µ$'
    // Below one micro-dollar rounding would print a misleading "1µ$": say it is a
    // fraction instead of overstating a cost.
    return '<1µ$'
  }

  function fmtStamp(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—'
    const d = new Date(ms)
    const p = (n) => String(n).padStart(2, '0')
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
  }

  /** A countdown as `2天 03:41:09`, or null when the instant is absent. */
  function fmtCountdown(targetMs, nowMs, dayUnit) {
    if (typeof targetMs !== 'number' || !Number.isFinite(targetMs)) return null
    const base = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
    let rest = Math.max(0, targetMs - base)
    const day = 86400000
    const days = Math.floor(rest / day)
    rest -= days * day
    const h = Math.floor(rest / 3600000)
    const m = Math.floor((rest % 3600000) / 60000)
    const s = Math.floor((rest % 60000) / 1000)
    const p = (n) => String(n).padStart(2, '0')
    const clock = p(h) + ':' + p(m) + ':' + p(s)
    const unit = typeof dayUnit === 'string' && dayUnit !== '' ? dayUnit : 'd '
    return days > 0 ? days + unit + clock : clock
  }

  function fmtInstant(iso) {
    if (typeof iso !== 'string') return '—'
    const t = Date.parse(iso)
    if (!Number.isFinite(t)) return '—'
    const d = new Date(t)
    const p = (n) => String(n).padStart(2, '0')
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  }

  /**
   * Recompute call estimate locally so profile/model switches update in 0ms
   * even before a Host round-trip (or when Host runs an older build).
   */
  function computeClientEstimate(snapshot, parityRows, selectedModel, profileKey, hostEstimate) {
    const profile = ESTIMATE_PROFILES.indexOf(profileKey) >= 0 ? profileKey : 'coding'
    const tokens = TURN_PROFILES[profile]
    const priced = (Array.isArray(parityRows) ? parityRows : []).filter(row => (
      row && row.state !== 'extra' && row.price
      && typeof row.price.input === 'number' && Number.isFinite(row.price.input)
      && typeof row.price.output === 'number' && Number.isFinite(row.price.output)
    ))
    if (!snapshot || priced.length === 0) return hostEstimate || null

    const costFor = (row, turnTokens) => {
      const p = row.price
      const cachedRate = typeof p.cachedInput === 'number' && Number.isFinite(p.cachedInput) ? p.cachedInput : p.input
      const total = (turnTokens.input * p.input + turnTokens.cachedInput * cachedRate + turnTokens.output * p.output) / MICROS
      return Number.isFinite(total) && total > 0 ? total : null
    }

    let autoBest = null
    let autoBestCost = Infinity
    for (const row of priced) {
      const c = costFor(row, TURN_PROFILES.coding)
      if (c !== null && c < autoBestCost) { autoBest = row; autoBestCost = c }
    }
    let target = null
    if (typeof selectedModel === 'string' && selectedModel !== '') {
      target = priced.find(row => row.code === selectedModel) || null
    }
    if (target === null) target = autoBest
    if (target === null) return hostEstimate || null

    const costMicros = costFor(target, tokens)
    if (costMicros === null) return hostEstimate || null

    const windows = []
    if (snapshot.month && typeof snapshot.month.remainingMicros === 'number' && Number.isFinite(snapshot.month.remainingMicros)) {
      windows.push({ window: 'month', micros: Math.max(0, snapshot.month.remainingMicros) })
    }
    if (snapshot.window5h && typeof snapshot.window5h.limitMicros === 'number' && snapshot.window5h.limitMicros > 0) {
      const used = typeof snapshot.window5h.usedMicros === 'number' ? snapshot.window5h.usedMicros : 0
      windows.push({ window: 'h5', micros: Math.max(0, snapshot.window5h.limitMicros - used) })
    }
    if (snapshot.window7d && typeof snapshot.window7d.limitMicros === 'number' && snapshot.window7d.limitMicros > 0) {
      const used = typeof snapshot.window7d.usedMicros === 'number' ? snapshot.window7d.usedMicros : 0
      windows.push({ window: 'd7', micros: Math.max(0, snapshot.window7d.limitMicros - used) })
    }
    if (windows.length === 0) return hostEstimate || null

    const tightest = windows.reduce((min, w) => (w.micros < min.micros ? w : min), windows[0])
    const calls = Math.floor(tightest.micros / costMicros)
    return {
      calls: Number.isFinite(calls) && calls >= 0 ? calls : null,
      bottleneck: tightest.window,
      reason: null,
      costMicros,
      profile,
      model: { code: target.code, name: target.name },
      autoModel: autoBest ? { code: autoBest.code, name: autoBest.name } : null,
    }
  }
  // --------------------------------------------------------------- styling
  // Theme tokens only (`--dsw-alias-*`): a renamed token degrades the look but
  // can never break rendering, and light/dark follow the host automatically.
  const STYLE_ID = 'dsh-openkodo-style'
  const CSS = [
    // Dock chip
    '.oku-chip{display:flex;align-items:center;gap:12px;width:100%;min-width:0;box-sizing:border-box;padding:5px 12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;line-height:1.3;text-align:left;cursor:pointer;font-family:inherit;transition:background .14s ease,border-color .14s ease,box-shadow .14s ease}',
    '.oku-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.36));box-shadow:0 1px 4px rgba(0,0,0,.05)}',
    '.oku-chip:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
    '.oku-chip-head{display:flex;align-items:center;gap:7px;flex:none}',
    '.oku-chip:has(.oku-bars) .oku-chip-head{padding-inline-end:10px;border-inline-end:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2))}',
    // A brand pill needs text that survives BOTH themes: `state-business-primary`
    // tinted with `color-mix` gives crisp contrast in both light and dark modes.
    '.oku-plan{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 11%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);border:1px solid color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 24%,transparent);font-weight:600;font-size:11px;line-height:1.2;letter-spacing:.2px;flex:none}',
    '.oku-balance{font-variant-numeric:tabular-nums;font-weight:650;color:var(--dsw-alias-label-primary,#1f2328)}',
    '.oku-bars{display:flex;align-items:flex-end;gap:12px;flex:1;min-width:0}',
    '.oku-bar{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}',
    '.oku-bar-top{display:flex;justify-content:space-between;align-items:baseline;gap:4px;font-size:10px;line-height:1.2;color:var(--dsw-alias-label-tertiary,#8b949e);white-space:nowrap;overflow:hidden}',
    '.oku-bar-pct{font-variant-numeric:tabular-nums;font-weight:500}',
    '.oku-track{display:block;width:100%;height:5px;border-radius:999px;background:var(--dsw-alias-button-ghost-active-fill,rgba(38,49,72,.14));box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,rgba(0,0,0,.08));overflow:hidden}',
    '.oku-track-lg{height:8px}',
    '.oku-track-thin{height:4px}',
    '.oku-fill{display:block;height:100%;border-radius:999px;transition:width .3s ease}',
    '.oku-fill.normal{background:var(--dsw-alias-state-business-primary,#4176e6)}',
    '.oku-fill.warn{background:var(--dsw-alias-state-warn-primary,#d29922)}',
    '.oku-fill.danger{background:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-tag{flex:none;padding:2px 6px;border-radius:6px;font-size:10px;font-weight:500;background:var(--dsw-alias-state-warn-tertiary,rgba(210,153,34,.16));color:var(--dsw-alias-state-warn-label,#9a6700)}',
    '.oku-muted{color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}',

    // Sidebar footer & collapsed rail
    '.oku-foot{display:flex;align-items:center;gap:6px;padding:7px 9px;border-radius:11px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;cursor:pointer;font-family:inherit;width:100%;box-sizing:border-box;transition:background .14s ease,border-color .14s ease}',
    '.oku-foot:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.36))}',
    '.oku-foot-rail{flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:7px 4px}',
    '.oku-foot-block{display:flex;flex-direction:column;gap:7px;width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:11px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-family:inherit;text-align:left;cursor:pointer;transition:background .14s ease,border-color .14s ease}',
    '.oku-foot-block:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.36))}',
    '.oku-foot-block:focus-visible,.oku-foot:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
    '.oku-foot-head{display:flex;align-items:center;gap:6px;width:100%;min-width:0}',
    '.oku-foot-name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}',
    '.oku-foot-balance{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:650;white-space:nowrap}',
    '.oku-foot-rows{display:flex;flex-direction:column;gap:5px;width:100%;min-width:0}',
    '.oku-foot-row{display:flex;flex-direction:column;gap:2px;width:100%;min-width:0}',
    '.oku-foot-row-top{display:flex;justify-content:space-between;align-items:baseline;gap:6px;width:100%;font-size:10px;line-height:1.35;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-foot-row-label{white-space:nowrap}',
    '.oku-foot-row-pct{font-variant-numeric:tabular-nums;font-weight:500}',
    '.oku-foot-estimate{padding-top:5px;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16));font-size:10px;line-height:1.35;color:var(--dsw-alias-label-tertiary,#8b949e);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%}',
    '.oku-rail-bar{width:22px;height:4px;border-radius:999px;background:var(--dsw-alias-button-ghost-active-fill,rgba(38,49,72,.16));box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,rgba(0,0,0,.08));overflow:hidden;display:block}',
    '.oku-rail-fill{display:block;height:100%;border-radius:999px}',
    '.oku-logo{flex:none;display:block;border-radius:25%}',

    // Modal dialog shell
    '.oku-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--dsw-alias-bg-mask-3,rgba(0,0,0,.44));backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);pointer-events:auto}',
    '.oku-panel{container:oku-panel / inline-size;width:min(820px,100%);max-height:min(86dvh,860px);display:flex;flex-direction:column;box-sizing:border-box;border-radius:16px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 20px 56px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.06);font-size:13px;overflow:hidden}',
    '.oku-head{display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));background:var(--dsw-alias-bg-layer-1,#fff);flex:none}',
    '.oku-title{margin:0;font-size:15px;font-weight:650;letter-spacing:-.1px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-status-pill{font-size:11px;line-height:1.3;padding:3px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.2));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums;white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}',
    '.oku-head-actions{display:flex;align-items:center;gap:6px;flex:none}',
    '.oku-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-block-size:28px;padding:5px 11px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-weight:500;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease,opacity .12s ease}',
    '.oku-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.38))}',
    '.oku-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
    '.oku-btn:disabled{opacity:.55;cursor:default}',
    '.oku-btn-sm{min-block-size:24px;padding:3px 9px;font-size:11px;border-radius:7px}',
    '.oku-btn-primary{background:var(--dsw-alias-state-business-primary,#4176e6);border-color:transparent;color:#fff}',
    '.oku-btn-primary:hover:not(:disabled){background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 88%,#000);border-color:transparent}',
    // Tabs keep the growing panel scannable: overview numbers stay first, model
    // management and account controls get their own pages instead of one long scroll.
    '.oku-tabs{display:flex;align-items:center;gap:2px;flex:none;padding:4px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18));background:var(--dsw-alias-bg-layer-1,#fff);overflow-x:auto;scrollbar-width:none}',
    '.oku-tabs::-webkit-scrollbar{display:none}',
    '.oku-tab{position:relative;flex:none;border:0;border-radius:7px 7px 0 0;background:transparent;padding:7px 12px 8px;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;font-weight:550;font-family:inherit;cursor:pointer;white-space:nowrap;transition:background .12s ease,color .12s ease}',
    '.oku-tab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,#1f2328)}',
    '.oku-tab:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:-2px}',
    '.oku-tab.is-active{color:var(--dsw-alias-state-business-primary,#4176e6);font-weight:650}',
    '.oku-tab.is-active::after{content:"";position:absolute;left:10px;right:10px;bottom:0;height:2px;border-radius:2px 2px 0 0;background:var(--dsw-alias-state-business-primary,#4176e6)}',
    '.oku-tabpanel{display:flex;flex-direction:column;gap:20px;min-width:0}',
    '.oku-tabpanel[hidden]{display:none}',
    '.oku-body{padding:18px 20px 22px;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;scrollbar-width:thin;display:flex;flex-direction:column;gap:20px}',

    // Overview Bento Grid (Hero Balance + Calls Estimate)
    '.oku-overview{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:12px}',
    '.oku-overview:not(:has(.oku-estimate-card)){grid-template-columns:minmax(0,1fr)}',
    '.oku-hero-card{display:flex;flex-direction:column;justify-content:space-between;gap:10px;padding:14px 16px;border-radius:12px;border:1px solid color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 24%,var(--dsw-alias-border-l2,rgba(128,128,128,.22)));background:linear-gradient(135deg,color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 7%,var(--dsw-alias-bg-layer-1,#fff)) 0%,var(--dsw-alias-bg-layer-1,#fff) 78%)}',
    '.oku-hero-top{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.oku-hero-label{font-size:11px;font-weight:600;letter-spacing:.3px;color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-hero-amount{font-size:30px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.5px;color:var(--dsw-alias-label-primary,#1f2328)}',
    '.oku-hero-pills{display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.oku-meta-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:6px;font-size:11px;line-height:1.35;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}',
    '.oku-estimate-card{display:flex;flex-direction:column;justify-content:space-between;gap:8px;padding:14px 16px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-layer-1,#fff)}',
    '.oku-estimate-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.oku-estimate-main{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.oku-estimate-calls{font-size:20px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.2px}',
    '.oku-estimate-tag{font-size:11px;font-weight:500;padding:2px 8px;border-radius:999px;background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6)}',
    '.oku-estimate-foot{display:flex;flex-direction:column;gap:6px}',
    '.oku-estimate-model-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.oku-seg-xs{padding:2px;border-radius:8px}',
    '.oku-seg-btn-xs{min-block-size:24px;min-inline-size:24px;padding:2px 8px;font-size:11px;border-radius:6px}',
    '.oku-select{min-block-size:26px;max-width:100%;padding:2px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.26));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,#1f2328);font-size:11px;font-family:inherit;cursor:pointer}',
    '.oku-select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',

    // Sections & generic cards
    '.oku-section{display:flex;flex-direction:column;gap:10px}',
    '.oku-section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
    '.oku-section-title{margin:0;font-size:11px;font-weight:650;letter-spacing:.5px;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-card{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:9px;background:var(--dsw-alias-bg-layer-1,transparent)}',
    '.oku-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.oku-card-name{font-weight:600;font-size:13px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-pct-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:650;font-variant-numeric:tabular-nums;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.18));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08));color:var(--dsw-alias-label-primary,#1f2328);flex:none}',
    '.oku-pct-badge.warn{border-color:transparent;background:var(--dsw-alias-state-warn-tertiary,rgba(210,153,34,.16));color:var(--dsw-alias-state-warn-label,#9a6700)}',
    '.oku-pct-badge.danger{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#cf222e) 12%,transparent);color:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-card-pct{font-variant-numeric:tabular-nums;font-weight:600}',
    '.oku-card-pct.warn{color:var(--dsw-alias-state-warn-label,#9a6700)}',
    '.oku-card-pct.danger{color:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#8b949e)}',

    // 3-Column Package Windows Grid
    '.oku-windows-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}',
    '.oku-win-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding-top:2px}',
    '.oku-win-metric{display:flex;flex-direction:column;gap:1px;min-width:0}',
    '.oku-win-k{font-size:10px;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-win-v{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-win-foot{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:4px 10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.16));font-size:11px}',
    '.oku-win-reset{color:var(--dsw-alias-label-tertiary,#8b949e);font-variant-numeric:tabular-nums}',
    '.oku-win-countdown{font-weight:600;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums}',
    '.oku-rows{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:4px 12px;font-size:12px}',
    '.oku-row{display:flex;justify-content:space-between;gap:8px}',
    '.oku-row-k{color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-row-v{font-variant-numeric:tabular-nums;text-align:right;font-weight:500}',

    // 30-day Stats & Usage Trend
    '.oku-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}',
    '.oku-stat{border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:11px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;background:var(--dsw-alias-bg-layer-1,transparent);min-width:0}',
    '.oku-stat-k{font-size:11px;color:var(--dsw-alias-label-tertiary,#8b949e);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.oku-stat-v{font-size:18px;line-height:1.2;font-weight:700;font-variant-numeric:tabular-nums}',
    '.oku-stat-s{font-size:11px;line-height:1.35;color:var(--dsw-alias-label-tertiary,#8b949e);font-variant-numeric:tabular-nums}',
    '.oku-trend{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));border-radius:12px;background:var(--dsw-alias-bg-layer-1,transparent)}',
    '.oku-trend-main{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;align-items:center}',
    '.oku-spark-box{display:flex;flex-direction:column;gap:4px;min-width:0}',
    '.oku-spark{display:block;width:100%;height:34px;color:var(--dsw-alias-state-business-primary,#4176e6);opacity:.92;border-radius:6px;cursor:crosshair}',
    '.oku-spark:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}',
    '.oku-spark-meta{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary,#8b949e);font-variant-numeric:tabular-nums}',
    '.oku-trend-stats{display:flex;gap:18px;flex-wrap:wrap}',
    '.oku-trend-stat{display:flex;flex-direction:column;gap:2px}',
    '.oku-trend-k{font-size:10px;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-trend-v{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums}',

    // 5-hour Guardrails Card
    '.oku-guard-card{gap:8px}',
    '.oku-mini{display:grid;grid-template-columns:minmax(90px,150px) minmax(0,1fr) auto;align-items:center;gap:10px;font-size:12px}',
    '.oku-mini-label{color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-mini-track{height:6px;border-radius:999px;background:var(--dsw-alias-button-ghost-active-fill,rgba(38,49,72,.14));box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,rgba(0,0,0,.08));overflow:hidden}',
    '.oku-mini-val{font-variant-numeric:tabular-nums;text-align:right;font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);min-width:72px}',

    // Model Picker Coverage & Choice Cards
    '.oku-parity{display:flex;flex-direction:column;gap:10px}',
    '.oku-parity-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
    '.oku-parity-summary{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}',
    '.oku-parity-title{font-size:13px;font-weight:650;font-variant-numeric:tabular-nums;min-width:0}',
    '.oku-parity-status{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8b949e);font-variant-numeric:tabular-nums}',
    '.oku-selection{flex-basis:100%;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-parity-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.oku-parity-refresh{flex:none}',
    // Sticky inside the panel's scroll area: with a long model list the search
    // and filters would scroll away, forcing the reader to scroll back to change
    // one. Keep the search input and its keyboard focus ring fully visible.
    '.oku-model-toolbar{position:sticky;top:0;z-index:4;display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:-6px 0 0;padding:12px 0 10px;background:var(--dsw-alias-bg-layer-1,#fff)}',
    // A hairline that reads as "controls above, list below" whether or not the
    // toolbar is currently stuck; no scroll listener needed for the divider.
    '.oku-model-toolbar::after{content:"";position:absolute;inset-inline:0;bottom:0;height:1px;background:var(--dsw-alias-border-l1,rgba(128,128,128,.16))}',
    '.oku-search-input{flex:1;min-width:160px;min-block-size:28px;padding:4px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.26));background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-family:inherit}',
    '.oku-search-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-filter-group{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}',
    '.oku-filter-btn{min-block-size:24px;min-inline-size:24px;padding:2px 8px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;font-family:inherit;cursor:pointer;transition:background .12s ease,border-color .12s ease,color .12s ease}',
    '.oku-filter-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
    '.oku-filter-btn[aria-pressed="true"]{border-color:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 35%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 11%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6);font-weight:600}',
    '.oku-filter-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-model-toolbar .oku-select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-parity-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.oku-model-card{display:flex;flex-direction:column;gap:7px;padding:11px 12px;border-radius:11px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-layer-1,#fff);cursor:pointer;transition:background .12s ease,border-color .12s ease,box-shadow .12s ease,opacity .12s ease;min-width:0}',
    '.oku-model-card:not(:has(.oku-parity-check:checked)):not(.oku-model-card-extra):not(.oku-model-card-changed){opacity:.86}',
    '.oku-model-card:hover{opacity:1;border-color:var(--dsw-alias-border-l3,rgba(128,128,128,.38));background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.05))}',
    '.oku-model-card:has(.oku-parity-check:checked){opacity:1;border-color:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 30%,var(--dsw-alias-border-l2,rgba(128,128,128,.22)));background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 3%,var(--dsw-alias-bg-layer-1,#fff));box-shadow:0 1px 2px rgba(0,0,0,.04)}',
    '.oku-model-card.oku-model-card-changed{opacity:1;border-color:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 65%,var(--dsw-alias-border-l2,rgba(128,128,128,.26)));background:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 6%,var(--dsw-alias-bg-layer-1,#fff))}',
    '.oku-model-card:has(.oku-parity-check:focus-visible){outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-model-card-extra{opacity:.85}',
    '.oku-model-card:not(label),.oku-model-card:has(.oku-parity-check:disabled),.oku-parity-check:disabled{cursor:default}',
    '.oku-model-card-extra:hover{background:var(--dsw-alias-bg-layer-1,#fff);border-color:var(--dsw-alias-border-l2,rgba(128,128,128,.22))}',
    // The name owns the first row; the badges wrap to the next line when they
    // cannot fit beside it, so a long model name is never squeezed to nothing
    // and the badges never stack into a ragged column.
    '.oku-model-head{display:flex;align-items:center;gap:6px 8px;font-size:13px;min-width:0;flex-wrap:wrap}',
    '.oku-model-check-label{display:flex;align-items:center;flex:none}',
    '.oku-parity-check{flex:none;width:14px;height:14px;margin:0;cursor:pointer;accent-color:var(--dsw-alias-state-business-primary,#4176e6)}',
    '.oku-parity-tick{flex:none;width:14px;text-align:center;font-size:12px;line-height:1;color:var(--dsw-alias-state-success-primary,#2da44e)}',
    '.oku-parity-tick-off{color:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-model-name{font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1 1 140px}',
    '.oku-model-tail{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0;margin-inline-start:auto}',
    '.oku-state-pill{font-size:10px;padding:1px 6px;border-radius:999px;font-weight:500;white-space:nowrap;background:transparent;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28));color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-state-pill.is-pending{font-weight:650;border-color:transparent;background:var(--dsw-alias-state-warn-tertiary,rgba(210,153,34,.16));color:var(--dsw-alias-state-warn-label,#9a6700)}',
    '.oku-state-pill.is-declared{border-color:transparent;background:var(--dsw-alias-state-success-tertiary,rgba(45,164,78,.13));color:var(--dsw-alias-state-success-primary,#2da44e)}',
    '.oku-state-pill.is-extra{border-color:transparent;background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#cf222e) 12%,transparent);color:var(--dsw-alias-state-error-primary,#cf222e)}',
    // Capability badge (images): a positive fact about the model, so it stays
    // quiet — a filled blue pill here competed with the state pill for attention.
    '.oku-cap{flex:none;font-size:10px;padding:1px 6px;border-radius:999px;font-weight:500;white-space:nowrap;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28))}',
    // Text-only is the absence of a capability: the lowest possible weight.
    '.oku-cap-off{color:var(--dsw-alias-label-tertiary,#8b949e);border-color:transparent}',
    // Billing badge: which pocket the money comes from. The default case
    // (inside the subscription) is neutral; wallet-billing is the one that
    // changes what the reader is spending, so it carries the caution tone.
    '.oku-billing{flex:none;font-size:10px;padding:1px 6px;border-radius:999px;font-weight:500;white-space:nowrap;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.28))}',
    '.oku-billing-wallet{border-color:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 40%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 12%,transparent);color:var(--dsw-alias-state-warn-label,#9a6700);font-weight:600}',
    // The small “?” after the badges carries the caveat that availability and
    // billing are readings of API/catalogue/usage data, not guarantees. The
    // popover is CSS-only: hover or keyboard focus opens it, and only the card
    // under the pointer is lifted above its neighbours so the bubble is not
    // clipped behind the next row of the grid.
    '.oku-model-card:has(.oku-tip:hover),.oku-model-card:has(.oku-tip:focus){z-index:20}',
    '.oku-tip{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;box-sizing:border-box;border-radius:50%;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.32));color:var(--dsw-alias-label-tertiary,#8b949e);font-size:10px;font-weight:650;line-height:1;cursor:help;user-select:none}',
    '.oku-tip:hover,.oku-tip:focus{color:var(--dsw-alias-state-business-primary,#4176e6);border-color:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 55%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent)}',
    '.oku-tip:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-tip-pop{display:none;position:absolute;top:calc(100% + 7px);right:0;z-index:30;width:max-content;max-width:min(260px,calc(100vw - 72px));box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:11px;font-weight:400;line-height:1.55;text-align:left;white-space:normal;box-shadow:0 8px 24px rgba(0,0,0,.18),0 1px 3px rgba(0,0,0,.08);pointer-events:none}',
    '.oku-tip:hover .oku-tip-pop,.oku-tip:focus .oku-tip-pop{display:block}',
    '.oku-model-rates{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;padding:5px 8px;border-radius:7px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.07));font-size:11px;line-height:1.35;font-variant-numeric:tabular-nums}',
    // Three legs, three cells: the faint label names the leg, the figure carries
    // the weight, so a column of cards reads as comparable numbers rather than
    // as three run-on sentences.
    '.oku-model-price{display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap;min-width:0;color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-rate{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap}',
    '.oku-rate-k{font-size:10px;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-rate-v{font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}',
    '.oku-model-price-none{font-style:italic;color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-rate-badges{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap}',
    '.oku-rate-badge{font-size:10px;padding:1px 5px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}',
    '.oku-rate-badge-offpeak{border-color:color-mix(in oklab,var(--dsw-alias-state-success-primary,#2da44e) 32%,transparent);color:var(--dsw-alias-state-success-primary,#2da44e)}',
    '.oku-rate-badge-high{border-color:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 28%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6)}',
    // Pushed to the bottom so the price row above it sits at the same height on
    // every card in a row: comparing prices across cards is the whole point of
    // the grid, and ragged baselines made the eye hunt for them.
    '.oku-model-specs{display:flex;flex-direction:column;gap:3px;margin-top:auto;padding-top:2px;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#8b949e);font-variant-numeric:tabular-nums}',
    '.oku-model-caps{display:flex;align-items:baseline;gap:4px 6px;flex-wrap:wrap}',
    // The label recedes, the figure carries the weight — the same split the
    // price row uses, so the two rows read as one system.
    '.oku-model-ctx,.oku-model-out{color:var(--dsw-alias-label-tertiary,#8b949e)}',
    '.oku-spec-v{font-weight:600;color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-model-efforts{color:var(--dsw-alias-label-tertiary,#8b949e);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-meta-dot{opacity:.45}',
    '.oku-sync-dock{position:sticky;bottom:0;z-index:5;display:grid;gap:6px;min-width:0;border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);overflow-wrap:anywhere}',
    '.oku-sync-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:10px 12px;border-radius:10px;border:1px solid color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 55%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 8%,var(--dsw-alias-bg-layer-1,#fff));box-shadow:0 4px 16px rgba(0,0,0,.08)}',
    '.oku-sync-summary{display:flex;flex-direction:column;gap:2px;flex:1 1 170px;font-size:12px;line-height:1.45;font-weight:550;font-variant-numeric:tabular-nums}',
    '.oku-sync-row{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-inline-start:auto}',
    '.oku-btn-remove{color:var(--dsw-alias-state-error-primary,#cf222e);border-color:currentColor}',
    '.oku-model-card,.oku-parity-check{scroll-margin-block:110px 90px}',
    '.oku-parity .oku-note,.oku-parity-status{color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-callout-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
    '.oku-link{border:0;background:none;padding:0;color:var(--dsw-alias-state-business-primary,#4176e6);font-size:11px;font-family:inherit;cursor:pointer;text-decoration:underline}',

    // Per-model Monthly Usage
    '.oku-models-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
    '.oku-callout{padding:10px 12px;border-radius:10px;border:1px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.05));font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#57606a)}',

    // Alerts & Key form
    '.oku-alert{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border-radius:10px;border:1px solid color-mix(in oklab,var(--dsw-alias-state-warn-primary,#d29922) 35%,transparent);font-size:12px;line-height:1.5;background:var(--dsw-alias-state-warn-tertiary,rgba(210,153,34,.14));color:var(--dsw-alias-state-warn-label,#9a6700)}',
    '.oku-alert.error{border-color:color-mix(in oklab,var(--dsw-alias-state-error-primary,#cf222e) 35%,transparent);background:color-mix(in oklab,var(--dsw-alias-state-error-primary,#cf222e) 12%,transparent);color:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-alert.info{border-color:var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.07));color:var(--dsw-alias-label-secondary,#57606a)}',
    '.oku-keycard{padding:12px 14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.06));display:flex;flex-direction:column;gap:9px}',
    '.oku-keyrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.oku-input{flex:1;min-width:180px;padding:6px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.3));background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-family:inherit}',
    '.oku-input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    // Multi-account list in the Account tab
    '.oku-account-list{display:flex;flex-direction:column;gap:8px}',
    '.oku-account-row{display:flex;flex-direction:column;gap:7px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.22));background:var(--dsw-alias-bg-layer-1,#fff);min-width:0}',
    '.oku-account-row.is-current{border-color:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 38%,var(--dsw-alias-border-l2,rgba(128,128,128,.22)));background:color-mix(in oklab,var(--dsw-alias-state-business-primary,#4176e6) 4%,var(--dsw-alias-bg-layer-1,#fff))}',
    '.oku-account-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
    '.oku-account-name{font-size:13px;font-weight:650;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.oku-account-meta{font-size:11px;line-height:1.45;color:var(--dsw-alias-label-tertiary,#8b949e);overflow-wrap:anywhere}',
    '.oku-account-actions,.oku-account-edit,.oku-account-add,.oku-account-confirm,.oku-account-addrow{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.oku-account-edit .oku-input,.oku-account-add .oku-input{flex:1 1 160px;min-width:140px}',
    '.oku-account-add{padding:10px 12px;border-radius:10px;border:1px dashed var(--dsw-alias-border-l2,rgba(128,128,128,.24))}',
    '.oku-account-confirm{font-size:11px;line-height:1.5;color:var(--dsw-alias-state-error-primary,#cf222e)}',
    '.oku-toggle{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}',

    // Footer Placement Settings & Boundary
    '.oku-footer-bar{display:flex;flex-direction:column;gap:10px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.18))}',
    '.oku-placement-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}',
    '.oku-cred-meta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
    '.oku-seg{display:inline-flex;padding:2px;gap:2px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.24));background:var(--dsw-alias-markdown-code-segment-unselected,rgba(127,127,127,.12));width:fit-content}',
    '.oku-seg-btn{min-block-size:24px;min-inline-size:24px;padding:4px 12px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;font-family:inherit;cursor:pointer;transition:background .12s ease,color .12s ease}',
    '.oku-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:1px}',
    '.oku-seg-btn.is-on{background:var(--dsw-alias-markdown-code-segment-selected,#fff);color:var(--dsw-alias-state-business-primary,#4176e6);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12),0 0 0 1px var(--dsw-alias-border-l2,rgba(0,0,0,.08))}',

    // Responsive container queries & viewport fallbacks
    '@container oku-panel (max-width:640px){.oku-overview{grid-template-columns:minmax(0,1fr)}.oku-windows-grid{grid-template-columns:minmax(0,1fr)}.oku-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.oku-trend-main{grid-template-columns:minmax(0,1fr)}.oku-models-grid{grid-template-columns:minmax(0,1fr)}.oku-parity-list{grid-template-columns:minmax(0,1fr)}}',
    '@container oku-panel (max-width:640px){.oku-model-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto}.oku-search-input{min-width:0;width:100%;box-sizing:border-box}.oku-filter-group,.oku-selection{grid-column:1/-1}.oku-filter-btn{flex:1 0 auto}.oku-model-card,.oku-parity-check{scroll-margin-block:165px 130px}}',
    '@container oku-panel (max-width:420px){.oku-head{gap:6px;padding-inline:12px}.oku-tabs{padding-inline:12px}.oku-head-actions .oku-btn{padding-inline:8px}.oku-title{font-size:14px;line-height:1.25;white-space:normal}.oku-body{padding-inline:12px}.oku-sync-row .oku-btn{white-space:normal;padding-inline:7px}.oku-parity-actions{gap:4px}.oku-parity-actions .oku-btn{padding-inline:7px}.oku-stats{grid-template-columns:minmax(0,1fr)}.oku-status-pill{display:none}.oku-mini{grid-template-columns:minmax(72px,110px) minmax(0,1fr) auto}}',
    '@media (max-height:540px){.oku-model-toolbar,.oku-sync-dock{position:static}}',
    '@media (max-width:520px){.oku-bars{display:none}.oku-backdrop{padding:10px}.oku-panel{max-height:92dvh}}',
    '@media (prefers-reduced-motion:reduce){.oku-chip,.oku-foot,.oku-foot-block,.oku-btn,.oku-fill,.oku-model-card,.oku-seg-btn,.oku-filter-btn{transition:none}}',
    '@media (forced-colors:active){.oku-track,.oku-mini-track,.oku-rail-bar{border:1px solid CanvasText}.oku-fill,.oku-rail-fill{background:Highlight}.oku-seg-btn.is-on,.oku-filter-btn[aria-pressed="true"],.oku-model-card:has(.oku-parity-check:checked){outline:2px solid Highlight}}',
  ].join('')

  function ensureStyle() {
    if (typeof document === 'undefined') return
    if (document.getElementById(STYLE_ID) !== null) return
    const el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = CSS
    document.head.appendChild(el)
  }

  function removeStyle() {
    if (typeof document === 'undefined') return
    const el = document.getElementById(STYLE_ID)
    if (el !== null) el.remove()
  }

  // ---------------------------------------------------------------- store
  // One polling controller shared by every mounted surface. Subscription is
  // reference-counted so the timer runs exactly while something is visible and
  // several open surfaces never multiply the upstream call rate.
  function createController() {
    let state = {
      phase: 'idle',
      data: null,
      error: null,
      refreshing: false,
      panelOpen: false,
      keyError: null,
      saving: false,
      syncing: false,
      syncResult: null,
      keyRevision: 0,
      accountBusy: false,
      accountError: null,
      accountWarning: null,
      // A separate flag from `refreshing`: the model list can be re-read on
      // demand, so the two spinners never share a state.
      modelsRefreshing: false,
      placementOverride: readPlacement(),
      estimateModel: readEstimateModel(),
      estimateProfile: readEstimateProfile(),
    }
    const listeners = new Set()
    let timer = null
    let inFlight = null
    let inFlightKind = null
    let disposed = false

    const emit = (patch) => {
      state = Object.assign({}, state, patch)
      for (const listener of [...listeners]) {
        try { listener() } catch { /* a broken surface must not stop the rest */ }
      }
    }

    /** Whether this page is currently visible; a hidden tab must not keep polling. */
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

    /** 15s budget for every Host request; a hung fetch must not wedge load/save. */
    const fetchSignal = () => {
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(15000)
      if (typeof AbortController !== 'undefined') {
        const aborter = new AbortController()
        setTimeout(() => { try { aborter.abort() } catch { /* already settled */ } }, 15000)
        return aborter.signal
      }
      return undefined
    }

    const schedule = () => {
      if (timer !== null) { clearTimeout(timer); timer = null }
      if (disposed || listeners.size === 0) return
      // Backgrounded tabs skip the tick entirely and resume on the next scheduling
      // pass, which the visibility listener below triggers when the page returns.
      if (hidden()) return
      const data = state.data
      const wait = data && typeof data.intervalMs === 'number' && data.intervalMs >= 15000
        ? data.intervalMs
        : 60000
      timer = setTimeout(() => { timer = null; void load(false) }, wait)
    }

    // Returning to a hidden tab refreshes once, then resumes the ladder.
    const onVisibility = () => {
      if (disposed || listeners.size === 0) return
      if (document.visibilityState === 'visible') void load(false)
      else if (timer !== null) { clearTimeout(timer); timer = null }
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibility)
    }

    // `force` refreshes the usage snapshot; `models` refreshes the catalogue.
    // Usage and catalogue have separate cache lifetimes on the host.
    const load = async (force, models, paramsChanged) => {
      if (disposed) return null
      const kind = force === true ? 'force' : (models === true ? 'models' : (paramsChanged === true ? 'params' : 'poll'))
      while (inFlight !== null) {
        if (kind === 'poll' || kind === inFlightKind) return inFlight
        await inFlight.catch(() => {})
        if (disposed) return null
      }
      emit(models === true ? { modelsRefreshing: true } : { refreshing: true })
      inFlightKind = kind
      inFlight = (async () => {
        try {
          const baseQuery = force === true ? '?force=1' : (models === true ? '?models=1' : '')
          const extra = []
          if (state.estimateModel) extra.push('model=' + encodeURIComponent(state.estimateModel))
          if (state.estimateProfile && state.estimateProfile !== 'coding') extra.push('profile=' + encodeURIComponent(state.estimateProfile))
          const query = baseQuery
            ? (extra.length ? baseQuery + '&' + extra.join('&') : baseQuery)
            : (extra.length ? '?' + extra.join('&') : '')
          const url = SUMMARY_URL + query
          const res = await fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' }, signal: fetchSignal() })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const body = await res.json()
          if (disposed) return null
          emit({
            phase: 'ready', data: body, error: null, refreshing: false, modelsRefreshing: false, keyError: null,
            // A fresh summary replaces the stale rows a saved-but-unreloaded write left behind.
            ...(state.syncResult && state.syncResult.reloadFailed === true ? { syncResult: null } : {}),
          })
          return body
        } catch (error) {
          if (disposed) return null
          emit({ phase: state.data === null ? 'error' : 'ready', error: String(error && error.message || error), refreshing: false, modelsRefreshing: false })
          return null
        } finally {
          inFlight = null
          inFlightKind = null
          schedule()
        }
      })()
      return inFlight
    }

    // A GET already running at write time may still describe the old profile.
    // Never satisfy the post-write refresh with that old request.
    const reloadAfterWrite = async (refreshUsage) => {
      if (inFlight !== null) await inFlight
      return load(refreshUsage)
    }

    return {
      subscribe(listener) {
        listeners.add(listener)
        if (listeners.size === 1) {
          void load(state.data === null)
        }
        return () => {
          listeners.delete(listener)
          if (listeners.size === 0 && timer !== null) { clearTimeout(timer); timer = null }
        }
      },
      getSnapshot: () => state,
      refresh: () => load(true),
      // Re-read the model catalogue from the upstream now. Nothing else about the
      // panel changes: the usage numbers keep their own schedule.
      refreshModels: () => load(false, true),
      setPlacement(value) {
        writePlacement(value)
        emit({ placementOverride: value })
      },
      setEstimate(modelCode, profileKey) {
        const nextModel = typeof modelCode === 'string' && modelCode !== '' ? modelCode : null
        const nextProfile = ESTIMATE_PROFILES.indexOf(profileKey) >= 0 ? profileKey : 'coding'
        writeEstimateModel(nextModel)
        writeEstimateProfile(nextProfile)
        emit({ estimateModel: nextModel, estimateProfile: nextProfile })
        void load(false, false, true)
      },
      openPanel() { emit({ panelOpen: true, keyError: null }); void load(true) },
      closePanel: () => emit({ panelOpen: false }),
      togglePanel() { state.panelOpen ? this.closePanel() : this.openPanel() },
      clearSyncResult() { if (state.syncResult) emit({ syncResult: null }) },
      /** Send one serialized account command to the Host, then reload the summary for the active account. */
      async accountAction(command) {
        if (state.accountBusy || state.syncing || state.saving) return null
        if (!command || typeof command !== 'object' || Array.isArray(command)) return null
        emit({ accountBusy: true, accountError: null, accountWarning: null })
        try {
          const res = await fetch(ACCOUNTS_URL, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            signal: fetchSignal(),
            body: JSON.stringify(command),
          })
          const body = await res.json().catch(() => null)
          if (!res.ok || body?.ok !== true) {
            emit({
              accountBusy: false,
              accountError: { reason: body?.reason || 'http-failed', status: res.status, message: body?.message || '' },
            })
            return null
          }
          const before = state.data && Array.isArray(state.data.accounts) ? state.data.accounts : []
          const beforeActive = before.find(account => account.current) || before[0] || null
          const beforeRef = beforeActive ? beforeActive.ref : null
          const refreshed = await reloadAfterWrite(true)
          const afterAccounts = refreshed && Array.isArray(refreshed.accounts) ? refreshed.accounts : []
          const afterActive = afterAccounts.find(account => account.current) || afterAccounts[0] || null
          const activeChanged = (afterActive ? afterActive.ref : null) !== beforeRef
          const routeWarning = body.route && body.route.ok === false ? (body.route.reason || 'route-failed') : null
          emit({
            accountBusy: false, accountError: null,
            accountWarning: refreshed === null ? 'reload-failed' : routeWarning,
            ...(activeChanged ? { keyRevision: state.keyRevision + 1, syncResult: null } : {}),
          })
          return body
        } catch (error) {
          emit({
            accountBusy: false,
            accountError: { reason: 'network-failed', status: 0, message: String(error && error.message || error) },
          })
          return null
        }
      },
      /** Write the ticked chat models into the managed route. `models` is a code list. */
      async syncModels(models) {
        if (state.syncing || state.saving || !Array.isArray(models)) return null
        emit({ syncing: true, syncResult: null })
        try {
          const res = await fetch(SYNC_URL, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            signal: fetchSignal(),
            body: JSON.stringify({ models }),
          })
          const body = await res.json().catch(() => null)
          if (!res.ok || body?.ok !== true) {
            emit({ syncing: false, syncResult: { ok: false, reason: body?.reason, message: body?.message || 'HTTP ' + res.status } })
            return null
          }
          // Sync has already validated the catalogue; only re-read the local route.
          const refreshed = await reloadAfterWrite(false)
          const reloadFailed = refreshed === null
          emit({ syncing: false, syncResult: { ...body, reloadFailed } })
          return { ...body, reloadFailed }
        } catch (error) {
          emit({ syncing: false, syncResult: { ok: false, reason: 'write-failed', message: String(error && error.message || error) } })
          return null
        }
      },

      async saveKey(key) {
        emit({ saving: true, keyError: null })
        try {
          const res = await fetch(CREDENTIAL_URL, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            signal: fetchSignal(),
            body: JSON.stringify({ key }),
          })
          const body = await res.json().catch(() => ({}))
          if (!res.ok || body.ok !== true) {
            emit({ saving: false, keyError: body.reason || 'HTTP ' + res.status })
            return false
          }
          const data = await reloadAfterWrite(true)
          // A failed follow-up read is reported through error. Keep the last
          // summary, marked stale, instead of blanking the panel and its key form.
          emit({
            ...(data === null ? (state.data === null ? {} : { data: { ...state.data, stale: true } }) : { data }),
            saving: false, keyError: null, keyRevision: state.keyRevision + 1, syncResult: null,
          })
          return true
        } catch (error) {
          emit({ saving: false, keyError: String(error && error.message || error) })
          return false
        }
      },
      async clearKey() {
        emit({ saving: true, keyError: null })
        try {
          const res = await fetch(CREDENTIAL_URL, { method: 'DELETE', credentials: 'same-origin', headers: { accept: 'application/json' }, signal: fetchSignal() })
          const body = await res.json().catch(() => ({}))
          if (!res.ok || body.ok !== true) {
            emit({ saving: false, keyError: body.reason || 'HTTP ' + res.status })
            return false
          }
          const data = await reloadAfterWrite(true)
          // Same as saveKey: the credential change succeeded, so a failed read
          // must leave the last summary on screen (marked stale) for a retry.
          emit({
            ...(data === null ? (state.data === null ? {} : { data: { ...state.data, stale: true } }) : { data }),
            saving: false, keyError: null, keyRevision: state.keyRevision + 1, syncResult: null,
          })
          return true
        } catch (error) {
          emit({ saving: false, keyError: String(error && error.message || error) })
          return false
        }
      },
      dispose() {
        disposed = true
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibility)
        }
        if (timer !== null) { clearTimeout(timer); timer = null }
        listeners.clear()
      },
    }
  }
  // ----------------------------------------------------------- components
  function useController(controller) {
    const [snapshot, setSnapshot] = React.useState(controller.getSnapshot)
    React.useEffect(() => controller.subscribe(() => setSnapshot(controller.getSnapshot())), [controller])
    return snapshot
  }

  /** A live ticker so countdowns move without re-fetching. */
  function useNow(active) {
    const [now, setNow] = React.useState(() => Date.now())
    React.useEffect(() => {
      if (!active) return undefined
      const id = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(id)
    }, [active])
    return now
  }

  function Bar(props) {
    const { label, percent, tone, text } = props
    return h('div', { className: 'oku-bar' },
      h('div', { className: 'oku-bar-top' },
        h('span', null, label),
        h('span', { className: 'oku-bar-pct' }, text || fmtPct(percent))),
      h('div', {
        className: 'oku-track',
        role: 'progressbar',
        'aria-label': label,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.round(Math.min(100, Math.max(0, percent || 0))),
      }, h('div', { className: 'oku-fill ' + tone, style: { width: barWidth(percent) + '%' } })))
  }

  /** The compact always-on surface: plan, balance, three window bars. */
  function Chip(props) {
    const { controller, t, compact } = props
    const state = useController(controller)
    const data = state.data
    const snapshot = data && data.snapshot
    const stale = Boolean(data && data.stale)
    const ready = Boolean(snapshot)
    // A key that is missing or rejected is a state the user must fix, not a spinner:
    // `configured: false` and an `unauthorized` failure both read as "set a key".
    const needsKey = !ready && (state.phase === 'error'
      || (data !== null && data !== undefined && data.configured === false)
      || (data !== null && data !== undefined && data.failure !== null && data.failure !== undefined
        && (data.failure.kind === 'missing-key' || data.failure.kind === 'unauthorized')))

    const tone5 = snapshot ? snapshot.window5h.tone : 'normal'
    const tone7 = snapshot ? snapshot.window7d.tone : 'normal'
    const toneMonth = snapshot ? snapshot.month.tone : 'normal'

    const summary = ready
      ? [snapshot.plan || t('misc.na'), fmtUsd(snapshot.balanceMicros),
        t('chip.win5h') + ' ' + fmtPct(snapshot.window5h.percent),
        t('chip.win7d') + ' ' + fmtPct(snapshot.window7d.percent),
        t('chip.month') + ' ' + fmtPct(snapshot.month.percent)].join(' · ')
      : (needsKey ? t('error.missing-key') : t('chip.loading'))

    return h('button', {
      type: 'button',
      className: 'oku-chip',
      onClick: () => controller.openPanel(),
      title: t('chip.open'),
      'aria-label': t('chip.open'),
    },
      h('span', { className: 'oku-chip-head' },
        h(Logo, { size: 14 }),
        ready && snapshot.plan ? h('span', { className: 'oku-plan' }, snapshot.plan) : null,
        ready
          ? h('span', { className: 'oku-balance' }, fmtUsd(snapshot.balanceMicros))
          : h('span', { className: 'oku-muted' }, needsKey ? t('state.unconfigured') : t('chip.loading'))),
      ready
        ? h('span', { className: 'oku-bars' },
            h(Bar, { label: t('chip.short5h'), percent: snapshot.window5h.percent, tone: tone5 }),
            h(Bar, { label: t('chip.short7d'), percent: snapshot.window7d.percent, tone: tone7 }),
            h(Bar, { label: t('chip.shortMonth'), percent: snapshot.month.percent, tone: toneMonth }))
        : null,
      stale ? h('span', { className: 'oku-tag' }, t('chip.stale')) : null,
      h('span', { className: 'oku-sr' }, summary),
    )
  }

  /**
   * The OpenKodo brand mark, inlined.
   *
   * Same geometry and colours as the package `icon.svg` (the site's favicon).
   * Rendering it as React elements rather than an <img> keeps the sidebar tile
   * free of an extra request and of the `/plugins/<pkg>/assets/` export, which
   * a no-build bundle cannot publish.
   */
  function Logo(props) {
    const size = props && Number.isFinite(props.size) ? props.size : 16
    return h('svg', {
      viewBox: '0 0 64 64', width: size, height: size,
      className: 'oku-logo', 'aria-hidden': 'true', focusable: 'false',
    },
      h('rect', { width: 64, height: 64, rx: 16, fill: '#08090A' }),
      h('path', {
        d: 'M18 16v32M18 33l18-17M18 33l20 15',
        stroke: '#F4F1EA', strokeWidth: 5, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none',
      }),
      h('circle', { cx: 47, cy: 17, r: 5, fill: '#FF6A3D' }))
  }

  /** The sidebar-foot surface: the brand mark, a plan tag and the balance. */
  function FooterAction(props) {
    const { controller, t, wide } = props
    const state = useController(controller)
    const snapshot = state.data && state.data.snapshot
    const stale = Boolean(state.data && state.data.stale)
    const tones = snapshot ? [snapshot.window5h.tone, snapshot.window7d.tone, snapshot.month.tone] : []
    const worst = tones.indexOf('danger') >= 0 ? 'danger' : tones.indexOf('warn') >= 0 ? 'warn' : 'normal'
    const staleTag = stale ? h('span', { className: 'oku-tag' }, t('chip.stale')) : null
    // Collapsed rail: the mark alone, with the tightest tone as a bar under it.
    if (wide === false) {
      return h('button', {
        type: 'button', className: 'oku-foot oku-foot-rail', onClick: () => controller.openPanel(),
        title: t('chip.open'), 'aria-label': t('chip.open'),
      },
        h(Logo, { size: 20 }),
        h('span', { className: 'oku-rail-bar' },
          h('i', {
            className: 'oku-rail-fill oku-fill ' + worst,
            style: { width: Math.max(8, Math.min(100, 100 - tightestPercent(snapshot))) + '%' },
          })))
    }

    // Wide sidebar: a resident block. Every window is readable without opening
    // the panel, which is what makes a sidebar seat worth occupying at all.
    return h('button', {
      type: 'button', className: 'oku-foot oku-foot-block', onClick: () => controller.openPanel(),
      title: t('chip.open'), 'aria-label': t('chip.open'),
    },
      h('span', { className: 'oku-foot-head' },
        h(Logo, { size: 16 }),
        h('span', { className: 'oku-foot-name' }, t('chip.label')),
        snapshot ? h('span', { className: 'oku-plan' }, snapshot.plan || t('misc.na')) : null,
        h('span', { className: 'oku-foot-balance' },
          snapshot ? fmtUsd(snapshot.balanceMicros) : (state.phase === 'error' ? '—' : t('chip.loading')))),
      snapshot
        ? h('span', { className: 'oku-foot-rows' },
            sideRow(h, '5h', t('chip.win5h'), snapshot.window5h.percent, snapshot.window5h.tone),
            sideRow(h, '7d', t('chip.win7d'), snapshot.window7d.percent, snapshot.window7d.tone),
            sideRow(h, 'mo', t('chip.month'), snapshot.month.percent, snapshot.month.tone))
        : null,
      // The estimate is the one line worth carrying into the sidebar; the panel
      // keeps the rest. Absent when the catalogue cannot answer.
      estimateLine(state, t),
      staleTag)
  }

  /**
   * A balance sparkline.
   *
   * Drawn as an SVG path rather than a chart library: the series is a few hundred
   * points, the shape is one polyline, and a dependency would outweigh the feature.
   * The y-axis is the series' own range with a floor, so a flat line still reads as
   * flat instead of being amplified into noise.
   */
  function Sparkline(props) {
    const { series, t } = props
    const [activeIndex, setActiveIndex] = React.useState(null)
    const width = 100
    const height = 26
    const values = series.map(p => (typeof p.balance === 'number' ? p.balance : 0))
    const min = Math.min.apply(null, values)
    const max = Math.max.apply(null, values)
    // A perfectly flat series has no range; give it one so the line lands mid-box.
    const span = max - min > 0 ? max - min : 1
    const step = series.length > 1 ? width / (series.length - 1) : width
    const coords = values.map((v, i) => ({
      x: i * step,
      y: height - ((v - min) / span) * (height - 2) - 1,
    }))
    const points = coords.map(c => c.x.toFixed(2) + ',' + c.y.toFixed(2))
    const areaPoints = '0,' + height + ' ' + points.join(' ') + ' ' + width + ',' + height
    const idx = typeof activeIndex === 'number' && activeIndex >= 0 && activeIndex < series.length ? activeIndex : null
    const activePoint = idx !== null ? series[idx] : null
    const activeCoord = idx !== null ? coords[idx] : null
    const startVal = values.length > 0 ? values[0] : 0
    const endVal = values.length > 0 ? values[values.length - 1] : 0
    const onMove = (event) => {
      if (series.length === 0 || !event || !event.currentTarget || typeof event.currentTarget.getBoundingClientRect !== 'function') return
      const rect = event.currentTarget.getBoundingClientRect()
      if (!rect || rect.width <= 0) return
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
      const next = Math.min(series.length - 1, Math.max(0, Math.round(ratio * (series.length - 1))))
      setActiveIndex(next)
    }
    const onKeyDown = (event) => {
      if (series.length === 0) return
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        setActiveIndex(prev => (typeof prev === 'number' ? Math.min(series.length - 1, prev + 1) : series.length - 1))
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setActiveIndex(prev => (typeof prev === 'number' ? Math.max(0, prev - 1) : Math.max(0, series.length - 2)))
      } else if (event.key === 'Escape') {
        setActiveIndex(null)
      }
    }
    return h('div', { className: 'oku-spark-box' },
      h('svg', {
        className: 'oku-spark', viewBox: '0 0 ' + width + ' ' + height,
        preserveAspectRatio: 'none', role: 'img', tabIndex: 0,
        'aria-label': t('trend.title'),
        onMouseMove: onMove,
        onMouseLeave: () => setActiveIndex(null),
        onKeyDown,
      },
        h('polygon', {
          points: areaPoints,
          fill: 'currentColor',
          fillOpacity: 0.1,
        }),
        h('polyline', {
          points: points.join(' '),
          fill: 'none', stroke: 'currentColor',
          strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
          vectorEffect: 'non-scaling-stroke',
        }),
        activeCoord !== null ? h('line', {
          x1: activeCoord.x.toFixed(2), y1: 0,
          x2: activeCoord.x.toFixed(2), y2: height,
          stroke: 'currentColor', strokeOpacity: 0.35, strokeWidth: 1,
          vectorEffect: 'non-scaling-stroke',
        }) : null,
        activeCoord !== null ? h('circle', {
          cx: activeCoord.x.toFixed(2), cy: activeCoord.y.toFixed(2), r: 2.2,
          fill: 'currentColor',
        }) : null),
      h('div', { className: 'oku-spark-meta' },
        activePoint !== null
          ? h('span', null, t('trend.pointReadout', { when: fmtInstant(new Date(activePoint.at).toISOString()), balance: fmtUsd(activePoint.balance) }))
          : h('span', null, t('trend.range', { start: fmtUsd(startVal), end: fmtUsd(endVal) })),
        h('span', null, t('trend.keyboardHint'))))
  }

  /** One window row of the sidebar block: label, percent, thin bar. */
  function sideRow(h, key, label, percent, tone) {
    return h('span', { className: 'oku-foot-row', key },
      h('span', { className: 'oku-foot-row-top' },
        h('span', { className: 'oku-foot-row-label' }, label),
        h('span', { className: 'oku-foot-row-pct' }, fmtPct(percent))),
      h('span', { className: 'oku-track oku-track-thin', role: 'progressbar', 'aria-label': label,
          'aria-valuemin': 0, 'aria-valuemax': 100,
          'aria-valuenow': Math.round(Math.min(100, Math.max(0, percent || 0))),
        },
        h('i', { className: 'oku-fill ' + tone, style: { width: barWidth(percent) + '%' } })))
  }

  /** The remaining-share of the tightest window, for the collapsed rail bar. */
  function tightestPercent(snapshot) {
    if (!snapshot) return 0
    const used = [snapshot.window5h.percent, snapshot.window7d.percent, snapshot.month.percent]
    return Math.min(100, Math.max(0, Math.max.apply(null, used)))
  }

  /** One line of estimate in the sidebar, or nothing when there is no answer. */
  function estimateLine(state, t) {
    const data = state.data
    const snapshot = data && data.snapshot
    const rows = data && data.models && Array.isArray(data.models.rows) ? data.models.rows : []
    const estimate = computeClientEstimate(snapshot, rows, state.estimateModel, state.estimateProfile, data && data.estimate)
    if (!estimate || estimate.calls === null) return null
    return h('span', { className: 'oku-foot-estimate' },
      t('side.callsLeft', { n: fmtCount(estimate.calls) }),
      estimate.bottleneck ? ' · ' + t('estimate.bottleneck.' + estimate.bottleneck) : null)
  }

  function Row(props) {
    return h('div', { className: 'oku-row' },
      h('span', { className: 'oku-row-k' }, props.k),
      h('span', { className: 'oku-row-v' }, props.children))
  }

  function Stat(props) {
    return h('div', { className: 'oku-stat' },
      h('span', { className: 'oku-stat-k' }, props.k),
      h('span', { className: 'oku-stat-v' }, props.v),
      props.s ? h('span', { className: 'oku-stat-s' }, props.s) : null)
  }

  function toneFor(percent, thresholds) {
    const warnAt = thresholds && Number.isFinite(thresholds.warnAt) ? thresholds.warnAt : 70
    const dangerAt = thresholds && Number.isFinite(thresholds.dangerAt) ? thresholds.dangerAt : 90
    const value = Number.isFinite(percent) ? percent : 0
    if (value >= dangerAt) return 'danger'
    if (value >= warnAt) return 'warn'
    return 'normal'
  }

  // The countdown tick lives inside the card that shows it: subscribing at the
  // Panel level re-rendered the whole panel (model list included) every second
  // for three numbers. Each card now ticks itself, only when its window is
  // active and has a reset instant to count down to.
  function WindowCard(props) {
    const { title, window, kind, t } = props
    const activeNow = kind === 'month' ? window.resetsAt !== null : window.active === true
    const now = useNow(Boolean(activeNow && window.resetsAt))
    const used = window.usedMicros
    const limit = window.limitMicros
    // A rolling window reports `active` from its `oldest` instant; the monthly
    // period has no such field and is active whenever its period end is known.
    const active = kind === 'month' ? window.resetsAt !== null : window.active === true
    const remaining = typeof used === 'number' && typeof limit === 'number' ? Math.max(0, limit - used) : null
    const countdown = window.resetsAt ? fmtCountdown(Date.parse(window.resetsAt), now, t('window.dayUnit')) : null
    // A progress bar without role and aria-valuenow is a div with a width.
    const bar = function (percent, tone) {
      return h('div', {
        className: 'oku-track oku-track-lg',
        role: 'progressbar',
        'aria-label': title,
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.round(Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0))),
      }, h('div', { className: 'oku-fill ' + tone, style: { width: barWidth(percent) + '%' } }))
    }
    return h('div', { className: 'oku-card oku-window-card' },
      h('div', { className: 'oku-card-head' },
        h('span', { className: 'oku-card-name' }, title),
        h('span', { className: 'oku-pct-badge ' + window.tone }, fmtPct(window.percent))),
      bar(window.percent, window.tone),
      h('div', { className: 'oku-win-metrics' },
        h('div', { className: 'oku-win-metric' },
          h('span', { className: 'oku-win-k' }, t('window.used')),
          h('span', { className: 'oku-win-v' }, fmtUsd(used))),
        h('div', { className: 'oku-win-metric' },
          h('span', { className: 'oku-win-k' }, t('window.limit')),
          h('span', { className: 'oku-win-v' }, fmtUsd(limit))),
        h('div', { className: 'oku-win-metric' },
          h('span', { className: 'oku-win-k' }, t('window.remaining')),
          h('span', { className: 'oku-win-v' }, fmtUsd(remaining)))),
      active
        ? h('div', { className: 'oku-win-foot' },
            h('span', { className: 'oku-win-reset' }, t('window.reset') + ' ' + fmtInstant(window.resetsAt)),
            countdown === null ? null : h('span', { className: 'oku-win-countdown' }, t('window.resetsIn') + ' ' + countdown))
        : h('div', { className: 'oku-win-foot oku-note' }, t('window.inactive') + ' · ' + t('window.inactiveHint')),
      kind === 'month' && window.usedFallback ? h('div', { className: 'oku-note' }, t('window.monthFallback')) : null)
  }

  function errorText(t, failure) {
    if (!failure) return null
    switch (failure.kind) {
      case 'unauthorized': return t('error.unauthorized', { status: failure.status || 401 })
      case 'payment-required': return t('error.payment')
      case 'rate-limited': return t('error.rate-limited', { status: 429 })
      case 'timeout': return t('error.timeout')
      case 'server': return t('error.server', { status: failure.status || 500 })
      case 'bad-payload': return t('error.bad-payload')
      case 'missing-key': return t('error.missing-key')
      case 'network': return t('error.network', { message: failure.message || '' })
      default: return t('error.internal', { message: failure.message || '' })
    }
  }
  // Parity section extracted from Panel (P2): owns its tick overrides;
  // filter/sort state stays in Panel (it also feeds the estimate picker).
  function ParitySection(props) {
    const { parity, parityRows, state, t, controller, modelQuery, modelFilter, modelSort, setModelQuery, setModelFilter, setModelSort } = props
    const [overrides, setOverrides] = React.useState({})
    const [confirmRemoval, setConfirmRemoval] = React.useState(false)

    // ---- model parity -------------------------------------------------------

    // Only chat models appear here. DSH's LLM seam declares no output modalities
    // and its adapters emit text only, so an image or video generator could never
    // be routed; counting it would make the account look richer than the picker
    // can ever be.
    const syncResult = state.syncResult
    const syncNote = syncResult === null || syncResult === undefined ? null : (() => {
      if (syncResult.ok === true) {
        if (syncResult.reloadFailed === true) return h('div', { className: 'oku-alert', role: 'alert' }, t('models.savedWithoutRefresh'))
        const key = syncResult.outcome === 'created' ? 'models.syncCreated'
          : syncResult.outcome === 'updated' ? 'models.syncUpdated'
            : syncResult.outcome === 'removed' ? 'models.syncRemoved'
              : 'models.syncUnchanged'
        return h('div', { className: 'oku-alert info', role: 'status' },
          h('span', { 'aria-hidden': 'true' }, '✓'),
          h('span', null, t(key)))
      }
      const key = syncResult.reason === 'no-key' ? 'models.syncNoKey'
        : syncResult.reason === 'no-editor' ? 'models.syncNoEditor'
          : syncResult.reason === 'catalog-unavailable' ? 'models.syncCatalog'
            : syncResult.reason === 'no-models' ? 'models.syncNoModels'
              : 'models.syncFailed'
      return h('div', { className: 'oku-alert error', role: 'alert' },
        h('span', { 'aria-hidden': 'true' }, '✕'),
        h('span', null, t(key, { message: syncResult.message || '' })))
    })()

    // A filter scopes edits, not the saved route. Untouched rows keep following
    // the live host, even when they are hidden by a search or status filter.
    const canWrite = parity?.canWrite === true
    const busy = Boolean(state.syncing || state.saving || state.modelsRefreshing)
    // A successful write whose follow-up read failed leaves rows describing the
    // previous route. Editing from them could drop what was just saved, so stay
    // read-only until a fresh summary replaces them.
    const staleAfterSave = syncResult !== null && syncResult !== undefined && syncResult.reloadFailed === true
    const locked = busy || staleAfterSave
    const selectable = row => row.state === 'declared' || row.state === 'missing'
    const selectableRows = parityRows.filter(selectable)
    const extraRows = parityRows.filter(row => row.state === 'extra')
    const isTicked = row => Object.hasOwn(overrides, row.code) ? overrides[row.code] : row.state === 'declared'
    const tickedCodes = selectableRows.filter(isTicked).map(row => row.code)
    const added = selectableRows.filter(row => row.state === 'missing' && isTicked(row)).length
    const removed = selectableRows.filter(row => row.state === 'declared' && !isTicked(row)).length
    const selectionDirty = added + removed > 0
    const needsSync = canWrite && (selectionDirty || extraRows.length > 0)
    const removing = tickedCodes.length === 0
    const confirming = removing && confirmRemoval
    const changeSelection = (rows, on) => {
      controller.clearSyncResult()
      setConfirmRemoval(false)
      setOverrides(prev => {
        const next = { ...prev }
        for (const row of rows) {
          if (on === (row.state === 'declared')) delete next[row.code]
          else next[row.code] = on
        }
        return next
      })
    }
    const save = async () => {
      if (removing && !confirming) {
        setConfirmRemoval(true)
        return
      }
      const result = await controller.syncModels(tickedCodes)
      if (result?.ok === true && result.reloadFailed !== true) setOverrides({})
      setConfirmRemoval(false)
    }

    const effectiveInputRate = (row) => {
      const p = row && row.price
      if (!p) return null
      const pick = (offpeak, normal) => (typeof offpeak === 'number' && offpeak > 0 ? offpeak : normal)
      const val = pick(p.offpeakInput, p.input)
      return typeof val === 'number' && Number.isFinite(val) ? val : null
    }
    const q = modelQuery.trim().toLowerCase()
    const visibleParityRows = parityRows
      .filter(row => {
        // Filter on the saved state so a tick does not move a row out from under the pointer.
        if ((modelFilter === 'declared' || modelFilter === 'missing') && row.state !== modelFilter) return false
        if (modelFilter === 'vision' && !row.vision) return false
        if (q !== '') {
          const nameHit = String(row.name || '').toLowerCase().indexOf(q) >= 0
          const codeHit = String(row.code || '').toLowerCase().indexOf(q) >= 0
          if (!nameHit && !codeHit) return false
        }
        return true
      })
      .slice()
      .sort((a, b) => {
        if (modelSort === 'price-asc' || modelSort === 'price-desc') {
          const pa = effectiveInputRate(a)
          const pb = effectiveInputRate(b)
          if (pa === null && pb === null) return String(a.name).localeCompare(String(b.name))
          if (pa === null) return 1
          if (pb === null) return -1
          return modelSort === 'price-asc' ? (pa - pb) : (pb - pa)
        }
        if (modelSort === 'ctx-desc') {
          const ca = typeof a.contextWindow === 'number' ? a.contextWindow : -1
          const cb = typeof b.contextWindow === 'number' ? b.contextWindow : -1
          if (ca !== cb) return cb - ca
        }
        return String(a.name).localeCompare(String(b.name))
      })

    const visibleSelectable = visibleParityRows.filter(selectable)
    const filtered = q !== '' || modelFilter !== 'all'
    const refreshButton = h('button', {
      type: 'button', className: 'oku-btn oku-btn-sm oku-parity-refresh',
      disabled: busy,
      onClick: () => { void controller.refreshModels() },
    }, state.modelsRefreshing ? t('models.refreshingModels') : t('models.refreshModels'))

    return parity === null ? null : h('div', { className: 'oku-parity' },
      parity.reason === 'catalog-pending' || parity.reason === 'catalog-failed'
        ? h('div', { className: 'oku-callout oku-callout-row' },
            h('span', { role: 'status' }, t(!state.data.configured ? 'models.keyRequired'
              : parity.reason === 'catalog-pending' ? 'models.parityPending' : 'models.parityFailed')),
            state.data.configured ? refreshButton : null)
        : [
            h('div', { key: 'head', className: 'oku-parity-head' },
              h('div', { className: 'oku-parity-summary' },
                h('span', { className: 'oku-parity-title' },
                  parity.chat === null
                    ? null
                    : parity.declared === null || parity.declared === undefined
                      ? t('models.parityNoDeclared', { chat: fmtCount(parity.chat) })
                      : t('models.parity', { declared: fmtCount(parity.declared), chat: fmtCount(parity.chat) })),
                parity.stale !== true && parity.fetchedAt !== null && parity.fetchedAt !== undefined
                  ? h('span', { className: 'oku-parity-status' },
                      t('models.refreshedSummary', {
                        when: fmtInstant(new Date(parity.fetchedAt).toISOString()),
                        count: fmtCount(parity.chat),
                      }))
                  : null),
              refreshButton),
            // The rows below describe live models, so a catalogue read that failed
            // and left the previous answer in place must say so: otherwise an old
            // context window or effort ladder reads as today's official one.
            parity.stale === true && parity.fetchedAt !== null && parity.fetchedAt !== undefined
              ? h('div', { key: 'status', className: 'oku-alert' },
                  h('span', { 'aria-hidden': 'true' }, '⚠'),
                  h('span', null, t('models.parityStale', { when: fmtInstant(new Date(parity.fetchedAt).toISOString()) })))
              : null,
            parityRows.length === 0
              ? h('div', { key: 'list', className: 'oku-callout' }, t('models.noChat'))
              : [
                  selectableRows.length === 0 ? null
                    : h('div', { key: 'hint', className: 'oku-note' }, t(canWrite ? 'models.hint' : 'models.syncNoEditor')),
                  h('search', { key: 'toolbar', className: 'oku-model-toolbar' },
                    h('input', {
                      type: 'search',
                      className: 'oku-search-input',
                      'aria-label': t('models.searchPlaceholder'),
                      placeholder: t('models.searchPlaceholder'),
                      value: modelQuery,
                      onChange: (event) => setModelQuery(event.target.value),
                    }),
                    h('select', {
                      className: 'oku-select',
                      'aria-label': t('models.sortLabel'),
                      value: modelSort,
                      onChange: (event) => setModelSort(event.target.value),
                    },
                      h('option', { value: 'name' }, t('models.sortName')),
                      h('option', { value: 'price-asc' }, t('models.sortPriceAsc')),
                      h('option', { value: 'price-desc' }, t('models.sortPriceDesc')),
                      h('option', { value: 'ctx-desc' }, t('models.sortCtxDesc'))),
                    h('div', { className: 'oku-filter-group', role: 'group', 'aria-label': t('models.parityTitle') },
                      [['all', t('models.filterAll')], ['declared', t('models.filterDeclared')], ['missing', t('models.filterMissing')], ['vision', t('models.filterVision')]].map(([val, lbl]) =>
                        h('button', {
                          key: val, type: 'button', className: 'oku-filter-btn',
                          'aria-pressed': modelFilter === val,
                          onClick: () => setModelFilter(val),
                        }, lbl))),
                    h('div', { className: 'oku-selection' },
                      h('span', { role: 'status' }, t('models.selection', {
                        n: fmtCount(tickedCodes.length), visible: fmtCount(visibleParityRows.length), total: fmtCount(parityRows.length),
                      })),
                      !canWrite || selectableRows.length === 0 ? null : h('div', { className: 'oku-parity-actions' },
                        h('button', {
                          type: 'button', className: 'oku-btn oku-btn-sm',
                          disabled: locked || visibleSelectable.every(isTicked),
                          onClick: () => changeSelection(visibleSelectable, true),
                        }, t(filtered ? 'models.selectVisible' : 'models.selectAll')),
                        h('button', {
                          type: 'button', className: 'oku-btn oku-btn-sm',
                          disabled: locked || !visibleSelectable.some(isTicked),
                          onClick: () => changeSelection(visibleSelectable, false),
                        }, t(filtered ? 'models.clearVisible' : 'models.selectNone'))))),
                  visibleParityRows.length === 0
                    ? h('div', { key: 'empty-filter', className: 'oku-callout oku-callout-row' },
                        h('span', null, t('models.noMatch')),
                        h('button', {
                          type: 'button', className: 'oku-btn oku-btn-sm',
                          onClick: () => { setModelQuery(''); setModelFilter('all'); setModelSort('name') },
                        }, t('models.clearFilters')))
                    : h('div', { key: 'list', className: 'oku-parity-list' },
                        visibleParityRows.map(row => {
                          const wired = row.state === 'declared'
                          const ticked = selectable(row) && isTicked(row)
                          const changed = selectable(row) && ticked !== wired
                          const label = changed ? t(ticked ? 'models.state.add' : 'models.state.remove') : t('models.state.' + row.state)
                          const stateClass = changed ? 'is-pending' : wired ? 'is-declared' : row.state === 'extra' ? 'is-extra' : ''
                          const price = row.price
                          const hasPrice = price !== null && price !== undefined
                          // The off-peak rate is preferred because that is what most of the
                          // day bills at — but 0 there means "this model publishes no
                          // off-peak rate", not "free", so a zero must fall through to the
                          // standard price instead of printing $0.
                          const pick = (offpeak, normal) => (typeof offpeak === 'number' && offpeak > 0 ? offpeak : normal)
                          const rateInput = hasPrice ? pick(price.offpeakInput, price.input) : null
                          const rateOut = hasPrice ? pick(price.offpeakOutput, price.output) : null
                          const rateCached = hasPrice ? pick(price.offpeakCachedInput, price.cachedInput) : null
                          const usingOffpeak = hasPrice && typeof price.offpeakInput === 'number' && price.offpeakInput > 0
                            && typeof price.input === 'number' && price.offpeakInput !== price.input
                          const hasHighTier = hasPrice && typeof price.highThresholdTokens === 'number' && price.highThresholdTokens > 0
                            && (price.highInput !== null || price.highOutput !== null)
                          const cardTag = (row.state === 'extra' || row.state === 'unknown') ? 'div' : 'label'
                          return h(cardTag, {
                            className: 'oku-model-card'
                              + (wired ? ' oku-model-card-wired' : '')
                              + (changed ? ' oku-model-card-changed' : '')
                              + (row.state === 'extra' ? ' oku-model-card-extra' : ''),
                            key: row.code,
                          },
                            h('div', { className: 'oku-model-head' },
                              // Every reachable model is a real checkbox now, including the ones
                              // already in the route: unticking a wired model is how it is taken
                              // out. 'extra' is the one exception — its key cannot call it, so
                              // ticking it would write a model that fails; it stays a fixed mark.
                              (row.state === 'extra' || row.state === 'unknown')
                                ? h('span', { className: 'oku-parity-tick oku-parity-tick-off oku-model-check-label', 'aria-label': label, role: 'img', title: label }, row.state === 'unknown' ? '?' : '\u2715')
                                : h('span', { className: 'oku-model-check-label', title: label },
                                    h('input', {
                                      type: 'checkbox', className: 'oku-parity-check',
                                      checked: ticked, disabled: locked || !canWrite,
                                      'aria-label': row.name + ' · ' + label,
                                      onChange: () => changeSelection([row], !ticked),
                                    })),
                              h('span', { className: 'oku-model-name', title: row.code }, row.name),
                              h('span', { className: 'oku-model-tail' },
                                h('span', { className: 'oku-state-pill ' + stateClass }, label),
                                // Only a verdict the catalogue proves gets a badge: an empty
                                // plan list declares nothing (GPT/DeepSeek/GLM all publish one
                                // while differing in practice), so those stay unbadged.
                                // Billing first: it decides which pocket pays, so it is
                                // the badge the reader should notice. Wallet-billing
                                // wears the caution tone; the subscription case is
                                // neutral because it is the expected one.
                                row.billing === 'wallet'
                                  ? h('span', { className: 'oku-billing oku-billing-wallet' }, t('models.billingWallet'))
                                  : row.billing === 'subscription'
                                    ? h('span', { className: 'oku-billing' }, t('models.billingSubscription'))
                                    : null,
                                row.vision
                                  ? h('span', { className: 'oku-cap' }, t('models.visionYes'))
                                  : h('span', { className: 'oku-cap oku-cap-off' }, t('models.visionNo')),
                                // Availability and billing are best-effort readings of
                                // the API/catalogue, not a guarantee; the ? carries the
                                // caveat without crowding every card with body text.
                                h('span', {
                                  className: 'oku-tip', role: 'img', tabIndex: 0,
                                  'aria-label': t('models.availabilityTip'),
                                  // This trigger sits inside the card's <label>: keep a
                                  // click on it from toggling the model's checkbox.
                                  onClick: (event) => { event.preventDefault(); event.stopPropagation() },
                                }, '?', h('span', { className: 'oku-tip-pop', 'aria-hidden': 'true' }, t('models.availabilityTip'))))),
                            h('div', { className: 'oku-model-rates' },
                              // Three legs as three cells: the reader compares the same
                              // leg across models down a column, which a single run-on
                              // sentence made slow. The label is faint and the figure
                              // carries the weight, so the row scans as numbers.
                              hasPrice
                                ? h('span', { className: 'oku-model-price' },
                                    h('span', { className: 'oku-rate' },
                                      h('span', { className: 'oku-rate-k' }, t('models.rateInLabel')),
                                      h('span', { className: 'oku-rate-v' }, fmtRate(rateInput))),
                                    rateCached === null ? null : h('span', { className: 'oku-rate' },
                                      h('span', { className: 'oku-rate-k' }, t('models.rateCachedLabel')),
                                      h('span', { className: 'oku-rate-v' }, fmtRate(rateCached))),
                                    h('span', { className: 'oku-rate' },
                                      h('span', { className: 'oku-rate-k' }, t('models.rateOutLabel')),
                                      h('span', { className: 'oku-rate-v' }, fmtRate(rateOut))))
                                : h('span', { className: 'oku-model-price oku-model-price-none' }, t('models.priceUnpublished')),
                              usingOffpeak || hasHighTier
                                ? h('span', { className: 'oku-rate-badges' },
                                    usingOffpeak
                                      ? h('span', {
                                          className: 'oku-rate-badge oku-rate-badge-offpeak',
                                          title: t('models.standardTip', { in: fmtRate(price.input), out: fmtRate(price.output) }),
                                        }, t('models.offpeakTag'))
                                      : null,
                                    hasHighTier
                                      ? h('span', {
                                          className: 'oku-rate-badge oku-rate-badge-high',
                                          title: t('models.tierHighTip', {
                                            threshold: fmtCompactTokens(price.highThresholdTokens),
                                            in: fmtRate(price.highInput),
                                            out: fmtRate(price.highOutput),
                                          }),
                                        }, t('models.tierHighTag', { threshold: fmtCompactTokens(price.highThresholdTokens) }))
                                      : null)
                                : null),
                            h('div', { className: 'oku-model-specs' },
                              h('div', { className: 'oku-model-caps' },
                                h('span', { className: 'oku-model-ctx' }, t('models.ctxLabel'), h('span', { className: 'oku-spec-v' }, ' ' + fmtCount(row.contextWindow))),
                                h('span', { className: 'oku-meta-dot', 'aria-hidden': 'true' }, '·'),
                                h('span', { className: 'oku-model-out' }, t('models.outLabel'), h('span', { className: 'oku-spec-v' }, ' ' + fmtCount(row.maxOutput)))),
                              h('div', { className: 'oku-model-efforts', title: (row.efforts || []).join(' / ') },
                                (row.efforts || []).length === 0
                                  ? t('models.effortsNone')
                                  : t('models.efforts', { list: (row.efforts || []).join(' / ') }))))
                        })),
                ],
            needsSync || syncNote
              ? h('div', { key: 'sync', className: 'oku-sync-dock' },
                  syncNote,
                  !needsSync || staleAfterSave ? null : h('div', { className: 'oku-sync-bar' },
                    h('div', { className: 'oku-sync-summary', role: 'status' },
                      confirming ? t('models.removePrompt') : [
                        selectionDirty ? h('span', { key: 'changes' }, t('models.dirtyHint', { add: fmtCount(added), remove: fmtCount(removed) })) : null,
                        extraRows.length ? h('span', { key: 'extra' }, t('models.extraHint', { n: fmtCount(extraRows.length) })) : null,
                      ]),
                    h('div', { className: 'oku-sync-row' },
                      confirming || selectionDirty ? h('button', {
                        type: 'button', className: 'oku-btn', disabled: busy,
                        onClick: () => {
                          controller.clearSyncResult()
                          if (!confirming) setOverrides({})
                          setConfirmRemoval(false)
                        },
                      }, t(confirming ? 'models.cancel' : 'models.resetChanges')) : null,
                      h('button', {
                        type: 'button', className: 'oku-btn ' + (removing ? 'oku-btn-remove' : 'oku-btn-primary'),
                        disabled: busy, onClick: save,
                      }, state.syncing ? t('models.syncing')
                        : removing ? t(confirming ? 'models.confirmRemove' : 'models.syncNone')
                          : selectionDirty ? t('models.syncSelected', { n: fmtCount(tickedCodes.length) })
                            : t('models.cleanExtra', { n: fmtCount(extraRows.length) })))))
              : null,
            h('div', { key: 'omit', className: 'oku-note' }, t('models.generatorsOmitted'))])
  }

  function Panel(props) {
    const { controller, t } = props
    const state = useController(controller)
    const data = state.data
    const snapshot = data && data.snapshot
    const settings = (data && data.settings) || {}
    const [draftKey, setDraftKey] = React.useState('')
    const [revealKey, setRevealKey] = React.useState(false)
    const [showKeyForm, setShowKeyForm] = React.useState(false)
    const [usedOnly, setUsedOnly] = React.useState(settings.usedModelsOnly !== false)
    const [modelQuery, setModelQuery] = React.useState('')
    const [modelFilter, setModelFilter] = React.useState('all')
    const [modelSort, setModelSort] = React.useState('name')
    const PANEL_TABS = ['overview', 'models', 'account', 'appearance', 'about']
    const [tab, setTab] = React.useState('overview')
    const [addingAccount, setAddingAccount] = React.useState(false)
    const [newAccountName, setNewAccountName] = React.useState('')
    const [newAccountKey, setNewAccountKey] = React.useState('')
    const [renamingRef, setRenamingRef] = React.useState(null)
    const [renameDraft, setRenameDraft] = React.useState('')
    const [confirmRemoveRef, setConfirmRemoveRef] = React.useState(null)
    const panelRef = React.useRef(null)
    const closeRef = React.useRef(null)
    const accounts = data && Array.isArray(data.accounts) ? data.accounts : []
    const activeAccount = accounts.find(account => account.current === true) || accounts[0] || null
    const activeRef = activeAccount && typeof activeAccount.ref === 'string' ? activeAccount.ref : (settings.keyRef || 'OPENKODO_API_KEY')

    React.useEffect(() => {
      if (data && typeof data.settings === 'object' && data.settings !== null && typeof data.settings.usedModelsOnly === 'boolean') {
        setUsedOnly(data.settings.usedModelsOnly)
      }
    }, [data && data.settings ? data.settings.usedModelsOnly : null])

    React.useEffect(() => {
      const prevActive = typeof document !== 'undefined' ? document.activeElement : null
      if (closeRef.current !== null) closeRef.current.focus()
      const focusableOf = (root) => {
        if (!root || typeof root.querySelectorAll !== 'function') return []
        return Array.from(root.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])'))
          .filter(el => el && el.offsetParent !== null)
      }
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          controller.closePanel()
          return
        }
        if (event.key === 'Tab' && panelRef.current !== null) {
          const items = focusableOf(panelRef.current)
          if (items.length === 0) return
          const first = items[0]
          const last = items[items.length - 1]
          const current = typeof document !== 'undefined' ? document.activeElement : null
          if (event.shiftKey) {
            if (current === first || !panelRef.current.contains(current)) {
              event.preventDefault()
              last.focus()
            }
          } else if (current === last || !panelRef.current.contains(current)) {
            event.preventDefault()
            first.focus()
          }
        }
      }
      window.addEventListener('keydown', onKey)
      return () => {
        window.removeEventListener('keydown', onKey)
        if (prevActive && typeof prevActive.focus === 'function') {
          try { prevActive.focus() } catch { /* ignore detached focus target */ }
        }
      }
    }, [controller])

    const failure = data && data.failure
    const stale = Boolean(data && data.stale)
    const configured = Boolean(data && data.configured)
    const thresholds = settings.thresholds || {}
    const windowNodes = snapshot === null ? [] : [
      h(WindowCard, { key: 'h5', title: t('window.5h'), window: snapshot.window5h, kind: 'h5', t }),
      h(WindowCard, { key: 'd7', title: t('window.7d'), window: snapshot.window7d, kind: 'd7', t }),
      h(WindowCard, { key: 'mo', title: t('window.month'), window: snapshot.month, kind: 'month', t }),
    ]

    const usage = snapshot ? snapshot.usage : null
    const stats = usage === null ? null : h('div', { className: 'oku-stats' },
      h(Stat, { k: t('usage.cost'), v: fmtUsd(usage.costMicros) }),
      h(Stat, {
        k: t('usage.requests'),
        v: fmtCount(usage.requests),
        s: t('usage.requestsSplit', { ok: fmtCount(usage.succeeded), failed: fmtCount(usage.failed) })
          + (usage.successPercent === null ? '' : ' · ' + t('usage.successRate', { pct: fmtPct(usage.successPercent) })),
      }),
      h(Stat, {
        k: t('usage.tokens'),
        v: fmtCount(usage.totalTokens),
        s: t('usage.tokensSplit', { input: fmtCount(usage.inputTokens), output: fmtCount(usage.outputTokens) }),
      }),
      h(Stat, {
        k: t('usage.cache'),
        v: usage.cacheHitPercent === null ? '—' : fmtPct(usage.cacheHitPercent),
        s: t('usage.cacheSplit', { cached: fmtCount(usage.cachedTokens), write: fmtCount(usage.cacheWriteTokens) }),
      }))

    const guardRows = []
    if (snapshot) {
      const totalTone = toneFor(snapshot.requests.h5.percent, thresholds)
      guardRows.push(h('div', { key: 'total', className: 'oku-mini' },
        h('span', { className: 'oku-mini-label' }, t('guard.total')),
        h('span', {
          className: 'oku-mini-track',
          role: 'progressbar',
          'aria-label': t('guard.total'),
          'aria-valuemin': 0, 'aria-valuemax': 100,
          'aria-valuenow': Math.round(Math.min(100, Math.max(0, snapshot.requests.h5.percent || 0))),
        }, h('div', { className: 'oku-fill ' + totalTone, style: { width: barWidth(snapshot.requests.h5.percent) + '%' } })),
        h('span', { className: 'oku-mini-val' },
          fmtCount(snapshot.requests.h5.used) + ' / ' + fmtCount(snapshot.requests.h5.limit))))
      for (const row of snapshot.modelWindows) {
        const rowTone = toneFor(row.percent, thresholds)
        guardRows.push(h('div', { key: 'm:' + row.model, className: 'oku-mini' },
          h('span', { className: 'oku-mini-label', title: row.model }, row.model),
          h('span', {
            className: 'oku-mini-track',
            role: 'progressbar',
            'aria-label': row.model,
            'aria-valuemin': 0, 'aria-valuemax': 100,
            'aria-valuenow': Math.round(Math.min(100, Math.max(0, row.percent || 0))),
          }, h('div', { className: 'oku-fill ' + rowTone, style: { width: barWidth(row.percent) + '%' } })),
          h('span', { className: 'oku-mini-val' }, fmtCount(row.used) + ' / ' + fmtCount(row.limit))))
      }
    }

    const parity = data && data.models ? data.models : null
    const parityRows = parity && Array.isArray(parity.rows) ? parity.rows : []
    const pricedCallableRows = parityRows.filter(row => row.state !== 'extra' && row.price && typeof row.price.input === 'number' && typeof row.price.output === 'number')

    // ---- "how many calls are left" ----------------------------------------

    // The Host answers this from the catalogue (price + which models the key may
    // call) bounded by the remaining allowance; the client also recomputes it
    // immediately so switching profile/model takes effect without waiting.
    const hostEstimate = data && data.estimate ? data.estimate : null
    const catalogInfo = data && data.catalog ? data.catalog : null
    const activeProfile = state.estimateProfile || (hostEstimate && hostEstimate.profile) || 'coding'
    const selectedEstimateModel = state.estimateModel || ''
    const estimate = computeClientEstimate(snapshot, parityRows, selectedEstimateModel, activeProfile, hostEstimate)
    const bottleneckLabel = estimate && estimate.bottleneck
      ? t('estimate.bottleneck.' + estimate.bottleneck)
      : null
    const profileSwitch = h('div', { className: 'oku-seg oku-seg-xs', role: 'group', 'aria-label': t('estimate.profileLabel') },
      ESTIMATE_PROFILES.map(key => h('button', {
        key, type: 'button',
        className: 'oku-seg-btn oku-seg-btn-xs' + (activeProfile === key ? ' is-on' : ''),
        'aria-pressed': activeProfile === key,
        title: t('estimate.profileTip.' + key),
        onClick: () => controller.setEstimate(selectedEstimateModel || null, key),
      }, t('estimate.profile.' + key))))
    const autoLabel = estimate && estimate.autoModel && estimate.autoModel.name
      ? t('estimate.autoModelNamed', { model: estimate.autoModel.name })
      : estimate && estimate.model && selectedEstimateModel === '' && estimate.model.name
        ? t('estimate.autoModelNamed', { model: estimate.model.name })
        : t('estimate.autoModel')
    const estimateSelectId = 'oku-estimate-model'
    const modelPicker = pricedCallableRows.length > 0
      ? h('select', {
          id: estimateSelectId,
          className: 'oku-select',
          'aria-label': t('estimate.selectModel'),
          value: selectedEstimateModel,
          onChange: (event) => controller.setEstimate(event.target.value || null, activeProfile),
        },
          h('option', { value: '' }, autoLabel),
          pricedCallableRows.map(row => h('option', { key: row.code, value: row.code }, row.name)))
      : null
    const estimateBlock = estimate === null ? null : h('div', { className: 'oku-estimate-card' },
      h('div', { className: 'oku-estimate-head' },
        h('span', { className: 'oku-hero-label' }, t('estimate.title')),
        profileSwitch),
      estimate.calls === null
        ? h('div', { className: 'oku-note' },
            t('estimate.reason.' + (estimate.reason || 'no-model')),
            catalogInfo === null ? null : ' · ' + t('estimate.reasons', {
              models: fmtCount(catalogInfo.models),
              callable: catalogInfo.callable === null ? '—' : fmtCount(catalogInfo.callable),
            }))
        : [
            h('div', { key: 'main', className: 'oku-estimate-main' },
              h('span', { className: 'oku-estimate-calls' }, t('estimate.calls', { n: fmtCount(estimate.calls) })),
              bottleneckLabel === null ? null : h('span', { className: 'oku-estimate-tag' }, bottleneckLabel)),
            h('div', { key: 'meta', className: 'oku-estimate-foot' },
              h('div', { className: 'oku-note' },
                t('estimate.perCallProfile', { profile: t('estimate.profile.' + activeProfile), cost: fmtCost(estimate.costMicros) }),
                pricedCallableRows.length === 0 && estimate.model !== null ? ' · ' + t('estimate.model', { model: estimate.model.name }) : null),
              pricedCallableRows.length > 0
                ? h('div', { className: 'oku-estimate-model-row' },
                    h('label', { className: 'oku-note', htmlFor: estimateSelectId }, t('estimate.selectModel')),
                    modelPicker)
                : null),
          ])

    // ---- local history ------------------------------------------------------

    // No comparable plugin keeps history, so this is the one block that answers
    // "how fast is this going" rather than "where am I now". Absent until two
    // samples exist, and it says so instead of drawing an empty chart.
    const trend = data && data.trend ? data.trend : null
    const historySeed = (data && data.historySeed)
      || (trend && trend.samples === 1 && Array.isArray(trend.series) && trend.series.length === 1 ? trend.series[0] : null)
    const burnRateText = (() => {
      if (!trend || typeof trend.spentAll !== 'number' || trend.spentAll <= 0) return null
      const spanMs = (typeof trend.to === 'number' && typeof trend.from === 'number') ? (trend.to - trend.from) : 0
      if (spanMs < 15 * 60 * 1000) return null
      const dayMs = 86400000
      if (spanMs >= dayMs) {
        return t('trend.ratePerDay', { cost: fmtUsd(Math.round((trend.spentAll * dayMs) / spanMs)) })
      }
      return t('trend.ratePerHour', { cost: fmtUsd(Math.round((trend.spentAll * 3600000) / spanMs)) })
    })()
    const trendBlock = h('div', { className: 'oku-section' },
      h('h3', { className: 'oku-section-title' }, t('trend.title')),
      trend === null || !Array.isArray(trend.series) || trend.series.length < 2
        ? h('div', { className: 'oku-callout' },
            h('div', null, t('trend.empty')),
            historySeed
              ? h('div', { className: 'oku-note', style: { marginTop: '4px' } },
                  t('trend.firstSample', {
                    when: fmtInstant(new Date(historySeed.at).toISOString()),
                    balance: fmtUsd(historySeed.balance),
                  }))
              : null)
        : h('div', { className: 'oku-trend' },
            h('div', { className: 'oku-trend-main' },
              h(Sparkline, { series: trend.series, t }),
              h('div', { className: 'oku-trend-stats' },
                h('div', { className: 'oku-trend-stat' },
                  h('span', { className: 'oku-trend-k' }, t('trend.spentToday')),
                  h('span', { className: 'oku-trend-v' }, fmtUsd(trend.spentToday))),
                h('div', { className: 'oku-trend-stat' },
                  h('span', { className: 'oku-trend-k' }, t('trend.spentAll')),
                  h('span', { className: 'oku-trend-v' }, fmtUsd(trend.spentAll))),
                burnRateText === null ? null : h('div', { className: 'oku-trend-stat' },
                  h('span', { className: 'oku-trend-k' }, t('trend.rate')),
                  h('span', { className: 'oku-trend-v' }, burnRateText)))),
            h('div', { className: 'oku-note' },
              t('trend.samples', { n: fmtCount(trend.samples), from: fmtInstant(new Date(trend.from).toISOString()) }))))

    // A replacement key starts with a new account-specific selection.
    const parityBlock = h(ParitySection, { key: state.keyRevision, parity, parityRows, state, t, controller, modelQuery, modelFilter, modelSort, setModelQuery, setModelFilter, setModelSort })


    const models = snapshot ? snapshot.models : null
    const modelsVisible = models === null ? [] : (usedOnly ? models.filter(m => (m.spentMicros || 0) > 0) : models)
    const modelsSection = models === null
      ? h('div', { className: 'oku-callout' }, t('models.unsupported'))
      : h('div', { className: 'oku-section' },
          h('label', { className: 'oku-toggle' },
            h('input', {
              type: 'checkbox', checked: usedOnly,
              onChange: (event) => setUsedOnly(event.target.checked),
            }),
            t('models.onlyUsed')),
          modelsVisible.length === 0
            ? h('div', { className: 'oku-callout' }, t('models.none'))
            : h('div', { className: 'oku-models-grid' },
                modelsVisible.map(row => {
                  const rowTone = toneFor(row.percent, thresholds)
                  return h('div', { key: row.model, className: 'oku-card' },
                    h('div', { className: 'oku-card-head' },
                      h('span', { className: 'oku-card-name' }, row.model),
                      h('span', { className: 'oku-pct-badge ' + (rowTone === 'normal' ? '' : rowTone) },
                        fmtUsd(row.spentMicros) + ' / ' + fmtUsd(row.limitMicros))),
                    row.limitMicros === null ? null : h('div', { className: 'oku-track', role: 'progressbar', 'aria-label': row.model, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(Math.min(100, Math.max(0, Number.isFinite(row.percent) ? row.percent : 0))) },
                      h('div', { className: 'oku-fill ' + rowTone, style: { width: barWidth(row.percent) + '%' } })),
                    h('div', { className: 'oku-rows' },
                      h(Row, { k: t('window.remaining') }, fmtUsd(row.remainingMicros)),
                      h(Row, { k: t('models.usable') }, fmtUsd(row.usableMicros) + (row.limitedByPlan ? ' · ' + t('models.limitedByPlan') : ''))))
                })))

    const keySourceLabel = data && data.keySource ? t('state.keySource.' + data.keySource) : null
    // The Host sends the address already masked (`s***@example.com`); this file
    // never sees a full address and never prints one.
    const accountLabel = snapshot && snapshot.emailMasked
      ? t('panel.account') + ' ' + snapshot.emailMasked
      : null

    const heroCard = h('div', { className: 'oku-hero-card' },
      h('div', { className: 'oku-hero-top' },
        h('span', { className: 'oku-hero-label' }, t('panel.balance')),
        snapshot && snapshot.plan ? h('span', { className: 'oku-plan' }, t('panel.plan') + ' ' + snapshot.plan) : null),
      h('div', { className: 'oku-hero-amount' }, snapshot ? fmtUsd(snapshot.balanceMicros) : '—'),
      h('div', { className: 'oku-hero-pills' },
        snapshot && snapshot.includedMicros !== null
          ? h('span', { className: 'oku-meta-pill' }, t('panel.included') + ' ' + fmtUsd(snapshot.includedMicros))
          : null,
        accountLabel === null ? null : h('span', { className: 'oku-meta-pill' }, accountLabel),
        keySourceLabel === null ? null : h('span', { className: 'oku-meta-pill' }, keySourceLabel)))

    const overviewBlock = snapshot === null ? null : h('div', { className: 'oku-overview' },
      heroCard,
      estimateBlock)

    const placementValue = state.placementOverride !== null
      ? state.placementOverride
      : (typeof settings.placement === 'string' ? settings.placement : 'dock')
    const placementBlock = h('div', { className: 'oku-placement-row' },
      h('h3', { className: 'oku-section-title' }, t('panel.placement')),
      h('div', { className: 'oku-seg', role: 'group', 'aria-label': t('panel.placement') },
        [['dock', t('panel.placementDock')], ['sidebar', t('panel.placementSidebar')], ['both', t('panel.placementBoth')]].map(([value, label]) =>
          h('button', {
            key: value,
            type: 'button',
            className: 'oku-seg-btn' + (placementValue === value ? ' is-on' : ''),
            'aria-pressed': placementValue === value,
            onClick: () => controller.setPlacement(value),
          }, label))))

    const statusLine = [
      data && data.fetchedAt ? t('panel.updated') + ' ' + fmtStamp(data.fetchedAt) : null,
      stale ? t('panel.stale') : null,
      data && data.nextAttemptAt ? t('panel.retryAt') + ' ' + fmtStamp(data.nextAttemptAt) : null,
    ].filter(Boolean).join(' · ')

    const alerts = []
    if (state.error) alerts.push(h('div', { key: 'load', className: 'oku-alert error', role: 'alert' }, t('panel.readFailed', { message: state.error })))
    if (failure) {
      alerts.push(h('div', { key: 'f', className: 'oku-alert' + (failure.kind === 'internal' ? ' error' : ''), role: 'alert' },
        h('span', { 'aria-hidden': 'true' }, failure.kind === 'internal' ? '✕' : '⚠'),
        h('span', null, errorText(t, failure))))
    }
    if (stale && data && data.fetchedAt) {
      alerts.push(h('div', { key: 's', className: 'oku-alert info', role: 'status' },
        h('span', { 'aria-hidden': 'true' }, 'ℹ'),
        h('span', null, t('panel.staleHint'))))
    }

    const keyNeeded = data !== null && (failure?.kind === 'unauthorized' || (!configured && failure?.kind !== 'internal'))
    const keyErrorMessage = !state.keyError ? null
      : state.keyError === 'no-store' ? t('key.noStore')
        : state.keyError === 'invalid-key' ? t('key.invalid')
          : t('error.internal', { message: state.keyError })
    const keyFormId = 'oku-api-key-input'
    const keyHintId = 'oku-api-key-hint'
    const keyBlock = (keyNeeded === false && showKeyForm === false) ? null : h('div', { className: 'oku-keycard' },
      h('h3', { className: 'oku-section-title' }, configured ? t('state.replaceKey') : t('state.unconfigured')),
      h('div', { id: keyHintId, className: 'oku-note' }, t('state.unconfiguredHint', { ref: activeRef })),
      h('div', { className: 'oku-keyrow' },
        h('label', { className: 'oku-sr', htmlFor: keyFormId }, t('key.inputLabel')),
        h('input', {
          id: keyFormId,
          className: 'oku-input',
          type: revealKey ? 'text' : 'password',
          autoComplete: 'new-password',
          spellCheck: false,
          'aria-describedby': keyHintId,
          placeholder: t('key.placeholder'),
          value: draftKey,
          onChange: (event) => setDraftKey(event.target.value),
        }),
        h('button', {
          type: 'button',
          className: 'oku-btn',
          'aria-pressed': revealKey,
          onClick: () => setRevealKey(v => !v),
        }, revealKey ? t('key.hide') : t('key.show')),
        h('button', {
          type: 'button', className: 'oku-btn oku-btn-primary', disabled: state.saving || state.syncing || draftKey.trim() === '',
          onClick: async () => {
            const ok = await controller.saveKey(draftKey.trim())
            if (ok) { setDraftKey(''); setRevealKey(false); setShowKeyForm(false) }
          },
        }, state.saving ? t('key.saving') : t('key.save')),
        configured && (data && (data.keySource === 'ref' || data.keySource === 'record')) ? h('button', {
          type: 'button', className: 'oku-btn', disabled: state.saving || state.syncing,
          onClick: async () => {
            const ok = await controller.clearKey()
            if (ok) { setDraftKey(''); setRevealKey(false); setShowKeyForm(false) }
          },
        }, t('key.clear')) : null,
        configured && !(data && (data.keySource === 'ref' || data.keySource === 'record'))
          ? h('span', { className: 'oku-note' }, t('key.clearExternalHint')) : null),
      keyErrorMessage
        ? h('div', { className: 'oku-alert error', role: 'alert' },
            h('span', { 'aria-hidden': 'true' }, '✕'),
            h('span', null, keyErrorMessage))
        : null)

    const credManageRow = !configured || keyNeeded ? null : h('div', { className: 'oku-placement-row' },
      h('h3', { className: 'oku-section-title' }, t('key.section')),
      h('div', { className: 'oku-cred-meta' },
        accountLabel === null ? null : h('span', { className: 'oku-meta-pill' }, accountLabel),
        keySourceLabel === null ? null : h('span', { className: 'oku-meta-pill' }, keySourceLabel),
        h('button', {
          type: 'button',
          className: 'oku-btn oku-btn-sm',
          'aria-expanded': showKeyForm,
          onClick: () => setShowKeyForm(v => { const next = !v; if (!next) setDraftKey(''); return next }),
        }, showKeyForm ? t('key.hideManage') : t('key.manage'))))

    const onTabKeyDown = (event, index) => {
      const lastIndex = PANEL_TABS.length - 1
      let next = null
      if (event.key === 'ArrowRight') next = index === lastIndex ? 0 : index + 1
      else if (event.key === 'ArrowLeft') next = index === 0 ? lastIndex : index - 1
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = lastIndex
      if (next === null) return
      event.preventDefault()
      const key = PANEL_TABS[next]
      setTab(key)
      if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
        const node = document.getElementById('oku-tab-' + key)
        if (node && typeof node.focus === 'function') node.focus()
      }
    }
    const tabPanelProps = (key) => ({
      key, id: 'oku-tabpanel-' + key, role: 'tabpanel', 'aria-labelledby': 'oku-tab-' + key,
      className: 'oku-tabpanel', hidden: tab !== key,
    })

    const accountsBusy = state.accountBusy === true || state.saving === true || state.syncing === true
    const accountsLimit = data && Number.isFinite(data.accountsLimit) ? data.accountsLimit : 20
    const accountErrorText = (() => {
      const error = state.accountError
      if (!error) return null
      const fixed = {
        'invalid-name': 'accounts.errInvalidName', 'invalid-key': 'accounts.errInvalidKey', 'limit': 'accounts.errLimit',
        'not-found': 'accounts.errNotFound', 'last-account': 'accounts.errLast', 'no-store': 'accounts.errNoStore',
        'invalid-position': 'accounts.errInvalidPosition', 'invalid-action': 'accounts.errInvalidAction', 'invalid-body': 'accounts.errInvalidAction',
        'write-failed': 'accounts.errWrite', 'accounts-unreadable': 'accounts.errUnreadable',
      }[error.reason]
      if (fixed) return t(fixed)
      if (error.reason === 'credential-write-failed') return t('accounts.errCredWrite', { message: error.message || '' })
      if (error.reason === 'credential-delete-failed') return t('accounts.errCredDelete', { message: error.message || '' })
      return t('accounts.errGeneric', { message: error.message || error.reason || ('HTTP ' + error.status) })
    })()
    const accountWarningText = !state.accountWarning ? null
      : state.accountWarning === 'reload-failed' ? t('accounts.reloadFailed') : t('accounts.routeFailed')

    const submitRename = async (account) => {
      const name = renameDraft.trim()
      if (name === '') return
      const result = await controller.accountAction({ action: 'rename', ref: account.ref, name })
      if (result) { setRenamingRef(null); setRenameDraft('') }
    }
    const submitAddAccount = async () => {
      const name = newAccountName.trim()
      const key = newAccountKey.trim()
      if (name === '' || key === '') return
      const result = await controller.accountAction({ action: 'add', name, key })
      if (result) { setAddingAccount(false); setNewAccountName(''); setNewAccountKey('') }
    }
    const accountNodes = accounts.map((account, index) => {
      const current = account.current === true
      const displayName = typeof account.name === 'string' && account.name !== '' ? account.name : t('accounts.defaultName')
      const sourceLabel = account.source ? t('state.keySource.' + account.source) : null
      const keyLabel = account.configured === true ? (sourceLabel || t('accounts.keyOk')) : t('accounts.keyMissing')
      const editingOrActions = renamingRef === account.ref
        ? h('div', { className: 'oku-account-edit' },
            h('input', {
              className: 'oku-input', type: 'text', value: renameDraft, maxLength: 80,
              placeholder: t('accounts.namePlaceholder'), 'aria-label': t('accounts.renameLabel'),
              onChange: (event) => setRenameDraft(event.target.value),
            }),
            h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm oku-btn-primary',
              disabled: accountsBusy || renameDraft.trim() === '',
              onClick: () => submitRename(account),
            }, t('accounts.saveName')),
            h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
              onClick: () => { setRenamingRef(null); setRenameDraft('') },
            }, t('models.cancel')))
        : h('div', { className: 'oku-account-actions' },
            current ? null : h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
              onClick: () => controller.accountAction({ action: 'select', ref: account.ref }),
            }, t('accounts.use')),
            h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
              onClick: () => { setRenamingRef(account.ref); setRenameDraft(typeof account.name === 'string' ? account.name : '') },
            }, t('accounts.rename')),
            index > 0 ? h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
              onClick: () => controller.accountAction({ action: 'move', ref: account.ref, toIndex: index - 1 }),
            }, t('accounts.moveUp')) : null,
            index < accounts.length - 1 ? h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
              onClick: () => controller.accountAction({ action: 'move', ref: account.ref, toIndex: index + 1 }),
            }, t('accounts.moveDown')) : null,
            accounts.length > 1 ? h('button', {
              type: 'button', className: 'oku-btn oku-btn-sm oku-btn-remove', disabled: accountsBusy,
              onClick: () => setConfirmRemoveRef(account.ref),
            }, t('accounts.remove')) : null)
      return h('div', { key: account.id || account.ref, className: 'oku-account-row' + (current ? ' is-current' : '') },
        h('div', { className: 'oku-account-head' },
          h('span', { className: 'oku-account-name', title: displayName }, displayName),
          current ? h('span', { className: 'oku-state-pill is-declared' }, t('accounts.current')) : null,
          h('span', { className: 'oku-state-pill ' + (account.configured === true ? 'is-declared' : 'is-extra') }, keyLabel)),
        current && snapshot && snapshot.emailMasked
          ? h('div', { className: 'oku-account-meta' }, t('panel.account') + ' ' + snapshot.emailMasked)
          : null,
        editingOrActions,
        confirmRemoveRef === account.ref
          ? h('div', { className: 'oku-account-confirm' },
              h('span', null, t('accounts.removePrompt', { name: displayName })),
              h('button', {
                type: 'button', className: 'oku-btn oku-btn-sm oku-btn-remove', disabled: accountsBusy,
                onClick: () => controller.accountAction({ action: 'remove', ref: account.ref }).then(result => {
                  if (result) setConfirmRemoveRef(null)
                  return result
                }),
              }, t('accounts.confirmRemove')),
              h('button', {
                type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
                onClick: () => setConfirmRemoveRef(null),
              }, t('models.cancel')))
          : null)
    })
    const addAccountForm = addingAccount
      ? h('div', { className: 'oku-account-add' },
          h('input', {
            className: 'oku-input', type: 'text', value: newAccountName, maxLength: 80,
            placeholder: t('accounts.namePlaceholder'), 'aria-label': t('accounts.nameLabel'),
            onChange: (event) => setNewAccountName(event.target.value),
          }),
          h('input', {
            className: 'oku-input', type: 'password', value: newAccountKey,
            placeholder: 'ok_live_…', 'aria-label': t('accounts.keyLabel'), autoComplete: 'new-password', spellCheck: false,
            onChange: (event) => setNewAccountKey(event.target.value),
          }),
          h('button', {
            type: 'button', className: 'oku-btn oku-btn-sm oku-btn-primary',
            disabled: accountsBusy || newAccountName.trim() === '' || newAccountKey.trim() === '',
            onClick: () => submitAddAccount(),
          }, t('accounts.addSubmit')),
          h('button', {
            type: 'button', className: 'oku-btn oku-btn-sm', disabled: accountsBusy,
            onClick: () => { setAddingAccount(false); setNewAccountName(''); setNewAccountKey('') },
          }, t('models.cancel')))
      : h('div', { className: 'oku-account-addrow' },
          h('button', {
            type: 'button', className: 'oku-btn oku-btn-sm',
            disabled: accountsBusy || accounts.length >= accountsLimit,
            onClick: () => setAddingAccount(true),
          }, t('accounts.add')),
          accounts.length >= accountsLimit ? h('span', { className: 'oku-note' }, t('accounts.limit')) : null)
    const accountsSection = h('div', { className: 'oku-section' },
      h('h3', { className: 'oku-section-title' }, t('accounts.title')),
      accountErrorText
        ? h('div', { className: 'oku-alert error', role: 'alert' },
            h('span', { 'aria-hidden': 'true' }, '✕'),
            h('span', null, accountErrorText))
        : null,
      accountWarningText
        ? h('div', { className: 'oku-alert', role: 'status' },
            h('span', { 'aria-hidden': 'true' }, '⚠'),
            h('span', null, accountWarningText))
        : null,
      accounts.length === 0 ? h('div', { className: 'oku-callout' }, t('accounts.empty')) : h('div', { className: 'oku-account-list' }, accountNodes),
      addAccountForm,
      h('div', { className: 'oku-note' }, t('accounts.activeNote')))

    return h('div', {
      className: 'oku-backdrop',
      onMouseDown: (event) => { if (event.target === event.currentTarget) controller.closePanel() },
    },
      h('div', { ref: panelRef, className: 'oku-panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'oku-panel-title' },
        h('div', { className: 'oku-head' },
          h(Logo, { size: 20 }),
          h('h2', { id: 'oku-panel-title', className: 'oku-title' }, t('panel.title')),
          statusLine ? h('span', { className: 'oku-status-pill', title: statusLine }, statusLine) : null,
          h('div', { className: 'oku-head-actions' },
            h('button', {
              type: 'button', className: 'oku-btn', disabled: state.refreshing,
              onClick: () => { void controller.refresh() },
            }, state.refreshing ? t('panel.refreshing') : t('panel.refresh')),
            h('button', { type: 'button', className: 'oku-btn', ref: closeRef, onClick: () => controller.closePanel() }, t('panel.close')))),
        h('div', { className: 'oku-tabs', role: 'tablist', 'aria-label': t('tabs.label') },
          PANEL_TABS.map((key, index) => h('button', {
            key, id: 'oku-tab-' + key, type: 'button', role: 'tab',
            className: 'oku-tab' + (tab === key ? ' is-active' : ''),
            'aria-selected': tab === key,
            'aria-controls': 'oku-tabpanel-' + key,
            tabIndex: tab === key ? 0 : -1,
            onClick: () => setTab(key),
            onKeyDown: (event) => onTabKeyDown(event, index),
          }, t('tab.' + key)))),
        h('div', { className: 'oku-body' },
          keyNeeded ? keyBlock : null,
          alerts,
          h('div', tabPanelProps('overview'),
            overviewBlock,
            snapshot === null ? null : h('div', { className: 'oku-section' },
              h('h3', { className: 'oku-section-title' }, t('windows.title')),
              h('div', { className: 'oku-windows-grid' }, windowNodes)),
            stats === null ? null : h('div', { className: 'oku-section' },
              h('h3', { className: 'oku-section-title' }, t('usage.title')),
              stats),
            trendBlock,
            snapshot === null ? null : h('div', { className: 'oku-section' },
              h('h3', { className: 'oku-section-title' }, t('guard.title')),
              guardRows.length === 0
                ? h('div', { className: 'oku-callout' }, t('guard.none'))
                : h('div', { className: 'oku-card oku-guard-card' }, guardRows))),
          h('div', tabPanelProps('models'),
            h('div', { className: 'oku-section' },
              h('h3', { className: 'oku-section-title' }, t('models.parityTitle')),
              parityBlock),
            h('div', { className: 'oku-section' },
              h('h3', { className: 'oku-section-title' }, t('models.title')),
              modelsSection)),
          h('div', tabPanelProps('account'),
            keyNeeded ? null : h('div', { className: 'oku-section' },
              credManageRow,
              showKeyForm ? keyBlock : null),
            accountsSection),
          h('div', tabPanelProps('appearance'),
            h('div', { className: 'oku-card' }, placementBlock),
            h('div', { className: 'oku-note' }, t('appearance.themeNote'))),
          h('div', tabPanelProps('about'),
            h('div', { className: 'oku-card' },
              h('div', { className: 'oku-hero-label' }, t('panel.title')),
              h('div', { className: 'oku-note' }, t('about.description')),
              h('div', { className: 'oku-note' }, t('about.privacy')),
              h('div', { className: 'oku-callout' }, t('misc.boundary')))))))
  }

  /**
   * Renders one surface only while the effective placement includes it.
   *
   * The gate subscribes itself: a registration that returned `null` up front
   * could never come back when the placement changed, because the slot owner
   * only re-renders entries that stayed mounted.
   */
  function PlacementGate(props) {
    const { controller, surface, t } = props
    const state = useController(controller)
    const configured = state.data && state.data.settings ? state.data.settings.placement : 'dock'
    const mode = state.placementOverride !== null ? state.placementOverride : (typeof configured === 'string' ? configured : 'dock')
    if (mode === 'both') return props.children
    if (mode !== surface) return null
    return props.children
  }

  /** Mounts the panel overlay globally, once, whenever it is open. */
  function PanelHost(props) {
    const { controller, t } = props
    const state = useController(controller)
    if (!state.panelOpen) return null
    return h(Panel, { controller, t })
  }

  // ---------------------------------------------------------------- plugin
  function apply(ctx) {
    const controller = createController()
    ensureStyle()
    ctx.effect(() => () => { controller.dispose(); removeStyle() }, 'openkodo-usage: polling')
    ctx.effect(() => ctx.locale.register(NS, dictionaries), 'openkodo-usage: dictionaries')
    const t = ctx.locale.bind(NS)

    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'openkodo-usage.panel', order: 20,
    }, () => h(PanelHost, { controller, t })))

    ctx.slots.inject(DOCK_SLOT, () => ctx.slots.register({
      name: DOCK_SLOT, id: 'openkodo-usage.chip', order: 40,
    }, () => h(PlacementGate, { controller, surface: 'dock', t },
      h('div', { style: { padding: '2px 0 0' } }, h(Chip, { controller, t })))))

    ctx.slots.inject(FOOTER_SLOT, () => ctx.slots.register({
      name: FOOTER_SLOT, id: 'openkodo-usage.footer', order: 90,
      label: () => t('chip.label'),
    }, (ownerProps) => h(PlacementGate, { controller, surface: 'sidebar', t },
      h(FooterAction, { controller, t, wide: ownerProps && ownerProps.wide !== false }))))
  }

  exports.name = 'dsh-openkodo'
  exports.inject = ['slots', 'locale']
  exports.apply = apply
  return module.exports
  }
})
