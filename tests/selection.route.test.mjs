/**
 * 勾选集合到路由的映射。
 *
 * 两个边界是这一轮真正的行为改变，也是最容易写错的地方：
 *   - 传了空数组 = 用户全部取消 = 清空路由，不能退化成"写入全部"；
 *   - 只传一部分 = 精确写入这部分，其余从路由移除。
 *
 * server 侧把 chosen 的 null 与 [] 分开处理，这里断言的是那份契约。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readFileSync } from 'node:fs'

const SERVER = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

describe('selected models → route', () => {
  it('an absent list means every callable model', () => {
    // A first-time sync that just wants the route to exist sends no list.
    assert.ok(
      SERVER.includes('const wanted = chosen === null'),
      'only an absent list may fall back to every model',
    )
  })

  it('an empty list is a real answer, not "all of them"', () => {
    // The bug this guards: reading [] as "no choice made" makes unticking
    // everything write every model straight back.
    assert.ok(
      !/chosen === null \|\| chosen\.length === 0/.test(SERVER),
      'an empty selection must not be treated as "no selection"',
    )
    assert.ok(
      SERVER.includes('chat.filter(model => chosen.includes(model.code))'),
      'a provided list is honoured exactly',
    )
  })

  it('an empty selection removes the route instead of writing a bare row', () => {
    // A provider row with no models would leave an entry in the picker that can
    // offer nothing; removing it is what "use no models" actually means.
    assert.ok(SERVER.includes("outcome: 'removed'"), 'emptying the selection removes the row')
    assert.ok(SERVER.includes('await editor.remove(existing.entry)'), 'and it goes through the editor')
  })

  it('removing when there is no row to remove is a no-op, not an error', () => {
    assert.ok(
      SERVER.includes("if (existing === undefined) return { ok: true, outcome: 'unchanged' }"),
      'nothing to remove is already the requested state',
    )
  })

  it('reads ?profile= on summary and passes derived baseURL when syncing', () => {
    assert.ok(SERVER.includes("searchParams.get('profile')"))
    assert.ok(SERVER.includes('deriveBaseURL(live.endpoint)'))
  })
})
