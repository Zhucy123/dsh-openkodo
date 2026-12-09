import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  asCount,
  asMicros,
  asNumber,
  compactCount,
  countText,
  formatUsd,
  percentText,
  ratioPercent,
  roundPercent,
  toneOf,
} from '../src/protocol.js'

describe('F 数值边界：任何输入都不得泄漏 NaN / Infinity', () => {
  it('ratioPercent 对 null / 0 / NaN / Infinity 都返回 0 且为有限数', () => {
    const cases = [
      [null, null],
      [null, 100],
      [10, null],
      [0, 0],
      [0, 100],
      [10, 0],
      [Number.NaN, 100],
      [10, Number.NaN],
      [Number.POSITIVE_INFINITY, 100],
      [10, Number.POSITIVE_INFINITY],
      [Number.NEGATIVE_INFINITY, 100],
      [-10, 100],
      [10, -100],
    ]
    for (const [used, limit] of cases) {
      const percent = ratioPercent(used, limit)
      assert.equal(percent, 0, `ratioPercent(${String(used)}, ${String(limit)}) 应为 0`)
      assert.ok(Number.isFinite(percent), `ratioPercent(${String(used)}, ${String(limit)}) 必须是有限数`)
    }
  })

  it('ratioPercent 正常值不被夹到 100（超限读 104%）', () => {
    assert.equal(ratioPercent(104, 100), 104)
    assert.equal(ratioPercent(50, 200), 25)
    assert.ok(ratioPercent(1, 3) > 33.33 && ratioPercent(1, 3) < 33.34)
  })

  it('formatUsd 逐字输出 0 / 5000 / 534448 / 93585866 / 100000000', () => {
    assert.equal(formatUsd(0), '$0.00')
    assert.equal(formatUsd(5_000), '$0.005')
    assert.equal(formatUsd(534_448), '$0.5344')
    assert.equal(formatUsd(93_585_866), '$93.59')
    assert.equal(formatUsd(100_000_000), '$100.00')
  })

  it('formatUsd 对缺失 / 非法 / 负值统一回落到 $0.00', () => {
    assert.equal(formatUsd(null), '$0.00')
    assert.equal(formatUsd(undefined), '$0.00')
    assert.equal(formatUsd(Number.NaN), '$0.00')
    assert.equal(formatUsd(Number.POSITIVE_INFINITY), '$0.00')
    assert.equal(formatUsd(-1), '$0.00')
    assert.equal(formatUsd('not-a-number'), '$0.00')
  })

  it('formatUsd 对数值字符串照常解析，并保持 >= $1 与 < $1 的两种精度', () => {
    assert.equal(formatUsd('534448'), '$0.5344')
    assert.equal(formatUsd(1_000_000), '$1.00')
    assert.equal(formatUsd(1_234), '$0.001234')
    assert.equal(formatUsd(0), '$0.00')
    // 大额的千位分隔符见 tests/known-bugs.test.mjs（src 里的正则缺陷）。
  })

  it("percentText(0) === '0%'、percentText(0.05) === '<0.1%'", () => {
    assert.equal(percentText(0), '0%')
    assert.equal(percentText(0.05), '<0.1%')
    assert.equal(percentText(0.0999), '<0.1%')
    assert.equal(percentText(0.1), '0.1%')
    assert.equal(percentText(2.137792), '2.1%')
    assert.equal(percentText(32.804518), '32.8%')
    assert.equal(percentText(16.402259), '16.4%')
    assert.equal(percentText(100), '100%')
    // 截断而非四舍五入：窗口快满时绝不能谎报 100%。
    assert.equal(percentText(99.96), '99.9%')
    assert.equal(percentText(99.999), '99.9%')
    assert.equal(percentText(104.16), '104.1%')
  })

  it('percentText 对负数 / 非有限值也给 0%，不出现 NaN%', () => {
    for (const value of [-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.equal(percentText(value), '0%')
    }
  })

  it('roundPercent 截断到一位小数，非有限值回 0', () => {
    assert.equal(roundPercent(2.137792), 2.1)
    // 截断：2.15 读作 2.1，向上进位就会把「还有余量」说成「已用更多」。
    assert.equal(roundPercent(2.15), 2.1)
    assert.equal(roundPercent(99.96), 99.9)
    assert.equal(roundPercent(Number.NaN), 0)
    assert.equal(roundPercent(Number.POSITIVE_INFINITY), 0)
    assert.equal(roundPercent(-5), 0)
  })

  it('toneOf 在 69 / 70 / 89 / 90 的边界结果', () => {
    assert.equal(toneOf(0), 'normal')
    assert.equal(toneOf(69), 'normal', '69% 仍是 normal')
    assert.equal(toneOf(69.9), 'normal')
    assert.equal(toneOf(70), 'warn', '70% 恰好进入 warn')
    assert.equal(toneOf(89), 'warn', '89% 仍是 warn')
    assert.equal(toneOf(89.9), 'warn')
    assert.equal(toneOf(90), 'danger', '90% 恰好进入 danger')
    assert.equal(toneOf(104), 'danger')
    assert.equal(toneOf(Number.NaN), 'normal', '非有限值按 0 处理')
  })

  it('compactCount 在进位边界升单位（999500 -> 1M 而不是 1000K）', () => {
    assert.equal(compactCount(999_500), '1M')
    assert.equal(compactCount(999_950_000), '1B')
    assert.equal(compactCount(999_499), '999K')
  })

  it('toneOf 倒挂/越界阈值被钳制且排序，三档仍可达', () => {
    assert.equal(toneOf(65, { warnAt: 90, dangerAt: 70 }), 'normal', '倒挂钳制后 warn=69，65 仍 normal')
    assert.equal(toneOf(69, { warnAt: 90, dangerAt: 70 }), 'warn', '倒挂时 warn 压到 danger-1')
    assert.equal(toneOf(70, { warnAt: 90, dangerAt: 70 }), 'danger')
    assert.equal(toneOf(150, { warnAt: -5, dangerAt: 250 }), 'danger', '越界阈值钳到 [0,100]')
  })

  it('toneOf 支持自定义阈值', () => {
    assert.equal(toneOf(50, { warnAt: 40, dangerAt: 60 }), 'warn')
    assert.equal(toneOf(60, { warnAt: 40, dangerAt: 60 }), 'danger')
    assert.equal(toneOf(39, { warnAt: 40, dangerAt: 60 }), 'normal')
    // 非法阈值回落到 70 / 90。
    assert.equal(toneOf(70, { warnAt: Number.NaN, dangerAt: Number.NaN }), 'warn')
  })

  it('asMicros / asCount / asNumber 拒绝非法输入', () => {
    assert.equal(asMicros(1_000), 1_000)
    assert.equal(asMicros('1000'), 1_000)
    assert.equal(asMicros(1000.4), 1_000)
    assert.equal(asMicros(null), null)
    assert.equal(asMicros(undefined), null)
    assert.equal(asMicros(''), null)
    assert.equal(asMicros('   '), null)
    assert.equal(asMicros(-1), null)
    assert.equal(asMicros(Number.NaN), null)
    assert.equal(asMicros(Number.POSITIVE_INFINITY), null)
    assert.equal(asCount(3), 3)
    assert.equal(asCount('3'), 3)
    assert.equal(asCount(-1), null)
    assert.equal(asCount(null), null)
    assert.equal(asNumber(0.5), 0.5)
    assert.equal(asNumber('0.5'), 0.5)
    assert.equal(asNumber(Number.NaN), null)
    assert.equal(asNumber(Number.POSITIVE_INFINITY), null)
  })

  it('countText 对缺失值给破折号，并带千位分隔符', () => {
    assert.equal(countText(null), '—')
    assert.equal(countText(undefined), '—')
    assert.equal(countText(0), '0')
    assert.equal(countText(999), '999')
    assert.equal(countText(1_000), '1,000')
    assert.equal(countText(1_234_567), '1,234,567')
    assert.equal(countText(122_889_939), '122,889,939')
    assert.ok(!countText(122_889_939).includes('NaN'))
  })

  it('compactCount 缺失值给破折号，并按 K/M/B 压缩', () => {
    assert.equal(compactCount(null), '—')
    assert.equal(compactCount(999), '999')
    assert.equal(compactCount(1_000), '1K')
    assert.equal(compactCount(1_234), '1.2K')
    assert.equal(compactCount(22_889_939), '22.9M', '小于 100 的倍数保留一位小数')
    assert.equal(compactCount(122_889_939), '123M', '达到 100 的倍数取整')
    assert.equal(compactCount(2_500_000_000), '2.5B')
    assert.ok(!compactCount(122_889_939).includes('NaN'))
  })
})