import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { resolveSettings } from '../index.js'
import { DEFAULT_ENDPOINT } from '../src/fetcher.js'
import { DEFAULT_KEY_REF } from '../src/credentials.js'

describe('H resolveSettings：默认值与非法值归一化', () => {
  it('空配置给出全套默认值', () => {
    const settings = resolveSettings(undefined)
    assert.equal(settings.endpoint, DEFAULT_ENDPOINT)
    assert.equal(settings.endpoint, 'https://api.openkodo.dev/api/plugin/usage')
    assert.equal(settings.pollSeconds, 60)
    assert.equal(settings.placement, 'dock')
    assert.equal(settings.showSidebarButton, false)
    assert.equal(settings.timeoutMs, 8000)
    assert.equal(settings.warnAt, 70)
    assert.equal(settings.dangerAt, 90)
    assert.equal(settings.apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(settings.apiKeyEnv, 'OPENKODO_API_KEY')
    assert.equal(settings.apiKey, '')
    assert.equal(settings.apiKeyRecord, '')
    assert.equal(settings.usedModelsOnly, true)
  })

  it('null 与空对象与省略参数等价', () => {
    assert.deepEqual(resolveSettings(null), resolveSettings(undefined))
    assert.deepEqual(resolveSettings({}), resolveSettings(undefined))
    assert.deepEqual(resolveSettings('nonsense'), resolveSettings(undefined))
  })

  it('warnAt 超过 dangerAt 时被压到 dangerAt - 1', () => {
    assert.equal(resolveSettings({ warnAt: 95, dangerAt: 90 }).warnAt, 89)
    assert.equal(resolveSettings({ warnAt: 99, dangerAt: 50 }).warnAt, 49)
    assert.equal(resolveSettings({ warnAt: 90, dangerAt: 90 }).warnAt, 89, '相等也要让出一档')
  })

  it('warnAt 低于 dangerAt 时原样保留', () => {
    const settings = resolveSettings({ warnAt: 40, dangerAt: 80 })
    assert.equal(settings.warnAt, 40)
    assert.equal(settings.dangerAt, 80)
  })

  it('warnAt / dangerAt 被夹进合法区间', () => {
    assert.equal(resolveSettings({ warnAt: 0 }).warnAt, 1)
    assert.equal(resolveSettings({ warnAt: -5 }).warnAt, 1)
    assert.equal(resolveSettings({ dangerAt: 500 }).dangerAt, 100)
    assert.equal(resolveSettings({ dangerAt: 1 }).dangerAt, 2)
    assert.equal(resolveSettings({ dangerAt: 1 }).warnAt, 1, '压到 dangerAt-1 后仍需不小于 1')
  })

  it('pollSeconds 夹在 15~3600，非法值回落到 60', () => {
    assert.equal(resolveSettings({ pollSeconds: 1 }).pollSeconds, 15)
    assert.equal(resolveSettings({ pollSeconds: 0 }).pollSeconds, 15)
    assert.equal(resolveSettings({ pollSeconds: 99999 }).pollSeconds, 3600)
    assert.equal(resolveSettings({ pollSeconds: 30 }).pollSeconds, 30)
    assert.equal(resolveSettings({ pollSeconds: 'abc' }).pollSeconds, 60)
    assert.equal(resolveSettings({ pollSeconds: Number.NaN }).pollSeconds, 60)
    assert.equal(resolveSettings({ pollSeconds: null }).pollSeconds, 60)
    assert.equal(resolveSettings({ pollSeconds: '120' }).pollSeconds, 120, '数值字符串仍可用')
  })

  it('timeoutMs 夹在 1000~60000，非法值回落到 8000', () => {
    assert.equal(resolveSettings({ timeoutMs: 0 }).timeoutMs, 1000)
    assert.equal(resolveSettings({ timeoutMs: 5 }).timeoutMs, 1000)
    assert.equal(resolveSettings({ timeoutMs: 999999 }).timeoutMs, 60000)
    assert.equal(resolveSettings({ timeoutMs: 'abc' }).timeoutMs, 8000)
    assert.equal(resolveSettings({ timeoutMs: 15000 }).timeoutMs, 15000)
  })

  it('placement 只接受 dock / sidebar / both，其它回落到 dock', () => {
    assert.equal(resolveSettings({ placement: 'dock' }).placement, 'dock')
    assert.equal(resolveSettings({ placement: 'sidebar' }).placement, 'sidebar')
    assert.equal(resolveSettings({ placement: 'both' }).placement, 'both')
    assert.equal(resolveSettings({ placement: 'weird' }).placement, 'dock')
    assert.equal(resolveSettings({ placement: '' }).placement, 'dock')
    assert.equal(resolveSettings({ placement: 42 }).placement, 'dock')
  })

  it('showSidebarButton 随 placement 变化', () => {
    // sidebar / both 强制为 true，即使显式关掉。
    assert.equal(resolveSettings({ placement: 'sidebar' }).showSidebarButton, true)
    assert.equal(resolveSettings({ placement: 'both' }).showSidebarButton, true)
    assert.equal(resolveSettings({ placement: 'sidebar', showSidebarButton: false }).showSidebarButton, true)
    // dock 默认 false，可显式打开。
    assert.equal(resolveSettings({ placement: 'dock' }).showSidebarButton, false)
    assert.equal(resolveSettings({ placement: 'dock', showSidebarButton: true }).showSidebarButton, true)
    assert.equal(resolveSettings({ placement: 'dock', showSidebarButton: 'yes' }).showSidebarButton, false, '只有布尔 true 才算打开')
  })

  it('endpoint 与 apiKeyEnv 的空白值回落到默认，非空值被 trim', () => {
    assert.equal(resolveSettings({ endpoint: '   ' }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ endpoint: ' https://x.test/u ' }).endpoint, 'https://x.test/u')
    assert.equal(resolveSettings({ endpoint: 42 }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ apiKeyEnv: '  ' }).apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(resolveSettings({ apiKeyEnv: ' MY_KEY_REF ' }).apiKeyEnv, 'MY_KEY_REF')
  })

  it('apiKey 与 apiKeyRecord 只收字符串，usedModelsOnly 只有 false 才关', () => {
    assert.equal(resolveSettings({ apiKey: 'ok_live_x' }).apiKey, 'ok_live_x')
    assert.equal(resolveSettings({ apiKey: 42 }).apiKey, '')
    assert.equal(resolveSettings({ apiKeyRecord: 'owner/id' }).apiKeyRecord, 'owner/id')
    assert.equal(resolveSettings({ apiKeyRecord: 42 }).apiKeyRecord, '')
    assert.equal(resolveSettings({ usedModelsOnly: false }).usedModelsOnly, false)
    assert.equal(resolveSettings({ usedModelsOnly: true }).usedModelsOnly, true)
    assert.equal(resolveSettings({ usedModelsOnly: 0 }).usedModelsOnly, true)
  })

  it('endpoint 只接受 https: 与本机 http 回环，其余回落默认', () => {
    assert.equal(resolveSettings({ endpoint: 'https://api.example.com/u' }).endpoint, 'https://api.example.com/u')
    assert.equal(resolveSettings({ endpoint: 'http://127.0.0.1:8911/u' }).endpoint, 'http://127.0.0.1:8911/u')
    assert.equal(resolveSettings({ endpoint: 'http://localhost:8911/u' }).endpoint, 'http://localhost:8911/u')
    assert.equal(resolveSettings({ endpoint: 'http://example.com/u' }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ endpoint: 'http://0.0.0.0:8911/u' }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ endpoint: 'ftp://example.com/u' }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ endpoint: 'not a url' }).endpoint, DEFAULT_ENDPOINT)
    assert.equal(resolveSettings({ endpoint: 'ws://127.0.0.1/u' }).endpoint, DEFAULT_ENDPOINT)
  })

  it('apiKeyEnv 只接受合法环境变量名格式', () => {
    assert.equal(resolveSettings({ apiKeyEnv: 'MY_KEY_1' }).apiKeyEnv, 'MY_KEY_1')
    assert.equal(resolveSettings({ apiKeyEnv: '_PRIVATE' }).apiKeyEnv, '_PRIVATE')
    assert.equal(resolveSettings({ apiKeyEnv: '1BAD' }).apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(resolveSettings({ apiKeyEnv: 'BAD-NAME' }).apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(resolveSettings({ apiKeyEnv: 'BAD NAME' }).apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(resolveSettings({ apiKeyEnv: 'BAD.NAME' }).apiKeyEnv, DEFAULT_KEY_REF)
    assert.equal(resolveSettings({ apiKeyEnv: 'ok_live_secret' }).apiKeyEnv, 'ok_live_secret', '下划线小写名仍合法')
  })

  it('归一化结果总是 warnAt < dangerAt，tone 分档不会塌陷', () => {
    const configs = [undefined, {}, { warnAt: 99, dangerAt: 50 }, { warnAt: 90, dangerAt: 90 }, { dangerAt: 2 }]
    for (const config of configs) {
      const settings = resolveSettings(config)
      assert.ok(settings.warnAt < settings.dangerAt, `warnAt(${settings.warnAt}) 必须小于 dangerAt(${settings.dangerAt})`)
    }
  })
})
