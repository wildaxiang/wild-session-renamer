import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const id = '2124d66f-aee1-4268-bfa8-4be8ccd3914e'
const base = { enabled: false, targetChat: '', busy: false, suggestion: null, notice: '默认关闭' }

test('关闭时不允许建议；启用后才能手动请求，取消清除旧建议', async () => {
  let status = { ...base, suggestion: null as any }
  let calls = 0
  const host = mockHost({ requests: {
    'title.status': () => status,
    'title.chats': () => [{ id, title: '旧标题', source: 'codex' }],
    'title.configure': ({ enabled, targetChat }) => (status = { ...status, enabled, targetChat }),
    'title.suggest': () => { calls++; return status = { ...status, suggestion: { id, title: '会话标题建议方案', currentTitle: '旧标题', source: 'codex' as const } } },
    'title.cancel': () => (status = { ...status, suggestion: null }),
    'title.adopt': () => status
  } })
  const view = await mount(panel, { host })
  assert.equal(view.find({ text: '生成本地建议' })?.disabled, true)
  await view.press({ text: '选择本机聊天' })
  await view.select({ label: '目标聊天' }, id)
  assert.equal(view.find({ text: '生成本地建议' })?.disabled, true)
  await view.toggle({ label: '启用按需建议' })
  await view.press({ text: '生成本地建议' })
  assert.equal(calls, 1)
  assert.ok(view.find({ text: /建议标题/ }))
  await view.type({ label: 'Orca 会话 UUID（可手动填入）' }, '123e4567-e89b-42d3-a456-426614174000', { replace: true })
  assert.equal(view.find({ text: '采用标题' })?.disabled, true)
  await view.press({ text: '取消' })
  assert.equal(view.find({ text: '采用标题' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
