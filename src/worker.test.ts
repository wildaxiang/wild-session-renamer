import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createController, localSuggestion, recentConversation, safeTitle } from './worker'

const id = '2124d66f-aee1-4268-bfa8-4be8ccd3914e'
const entries = [
  { kind: 'message', role: 'user', text: '讨论标题来源与竞态处理' },
  { kind: 'tool', text: '不应出现在建议里' },
  { kind: 'message', role: 'assistant', text: '应当在写前复核' }
]
const row = (title = '原始话题', agent = 'claude', updatedAt = 1) => ({
  orcaSessionId: id, kind: 'chat', agent, title, workspace: 'fixture', state: 'done', updatedAt,
  hostId: 'local', worktreeId: 'fixture-repo::/tmp/fixture'
})
const show = (places: unknown[]) => ({ orcaSessionId: id, kind: 'chat', places })

function fixture(opts: { rows?: ReturnType<typeof row>[]; reads?: unknown[]; rename?: unknown; settings?: Record<string, unknown> } = {}) {
  const calls: string[][] = []
  let rows = opts.rows || [row()]
  let reads = opts.reads || [{ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', entries, limited: false }]
  const cli = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'show') return show(rows)
    if (args[0] === 'agent' && args[1] === 'list') return { agents: rows }
    if (args[0] === 'agent' && args[1] === 'read') return reads.length > 1 ? reads.shift() : reads[0]
    if (args[0] === 'chat' && args[1] === 'rename') {
      if (!opts.rename) rows = rows.map(item => ({ ...item, title: args.at(-1)! }))
      return opts.rename ?? { applied: true }
    }
    throw new Error('Unexpected CLI command')
  }
  const host = mockHost()
  const module = { default: async (api: Parameters<typeof createController>[0]) => {
    const controller = createController(api, cli)
    if (opts.settings?.enabled !== false) await controller.configure({ enabled: true, targetChat: id })
    api.events.on('agent.status.changed', controller.onDone)
    api.panels.handle('title.status', () => controller.status())
    api.panels.handle('title.chats', () => controller.chats())
    api.panels.handle('title.configure', (input) => controller.configure(input))
    api.panels.handle('title.suggest', () => controller.suggest())
    api.panels.handle('title.adopt', (input) => controller.adopt(input))
    api.panels.handle('title.cancel', () => controller.cancel())
  } }
  return { host, module, calls, changeRows: (next: ReturnType<typeof row>[]) => { rows = next }, changeReads: (next: unknown[]) => { reads = next } }
}

test('只提取问答正文，含敏感信息则不提供建议', () => {
  assert.equal(recentConversation(entries).length, 2)
  assert.deepEqual(recentConversation([...entries, { kind: 'message', role: 'user', text: '未回答' }]), [])
  assert.deepEqual(recentConversation([{ kind: 'message', role: 'user', text: '密码123' }, entries[2]]), [])
  assert.equal(safeTitle('网址 https://example.com'), null)
})

test('问候后转题时去掉客套与补充要求，只保留可检索主题', () => {
  const recent = [
    { role: 'user', text: '你好' },
    { role: 'assistant', text: '你好' },
    { role: 'user', text: '请帮我检查会话标题建议方案，只需一句话确认范围。' },
    { role: 'assistant', text: '已确认' }
  ]
  assert.equal(localSuggestion(recent, '你好'), '检查会话标题建议方案')
  assert.equal(localSuggestion(recent, '检查会话标题建议方案'), null)
})

test('显式调用时仅读取目标聊天；再次请求相同内容保留建议', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  const proposal = await worker.request('title.suggest')
  assert.equal(proposal.suggestion?.title, '讨论标题来源与竞态处理')
  assert.deepEqual(f.calls.map(x => x.slice(0, 2)), [['agent', 'show'], ['agent', 'read']])
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.request('title.suggest')
  assert.equal(f.calls.filter(x => x[1] === 'read').length, 2)
  assert.equal((await worker.request('title.status')).suggestion?.title, '讨论标题来源与竞态处理')
  await worker.deactivate()
})

test('新一轮回答会更新尚未采用的建议，手动刷新仍可复核', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  const first = await worker.request('title.suggest')
  assert.equal(first.suggestion?.title, '讨论标题来源与竞态处理')
  f.changeReads([{ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', entries: [
    ...entries,
    { kind: 'message', role: 'user', text: '检查新一轮标题质量' },
    { kind: 'message', role: 'assistant', text: '已经核对' }
  ] }])
  const next = await worker.request('title.suggest')
  assert.equal(next.suggestion?.title, '检查新一轮标题质量')
  const stale = await worker.request('title.adopt', first.suggestion!)
  assert.equal(stale.suggestion?.revision, next.suggestion?.revision)
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.deactivate()
})

test('事件仅对指定的原生聊天生成建议，不触发改名', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'terminal:leaf', terminalId: 't1', state: 'done', receivedAt: 1 })
  assert.equal(f.calls.length, 0)
  await worker.emit('agent.status.changed', { workspaceId: null, paneKey: `structured-agent-session-${id}:leaf`, state: 'done', receivedAt: 2 })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal((await worker.request('title.status')).suggestion?.id, id)
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.deactivate()
})

test('关闭开关后不处理到来的 done 事件', async () => {
  const f = fixture({ settings: { enabled: false } })
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.emit('agent.status.changed', { workspaceId: null, paneKey: `structured-agent-session-${id}:leaf`, state: 'done', receivedAt: 1 })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(f.calls.length, 0)
  await worker.deactivate()
})

test('点击采用写前复核原标题、内容与设置', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.request('title.suggest')
  const result = await worker.request('title.adopt', { id, revision: (await worker.request('title.status')).suggestion!.revision, title: '讨论标题来源与竞态处理' })
  assert.equal(result.notice, '已采用标题并读回确认。')
  assert.equal(f.calls.filter(x => x[0] === 'chat').length, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('采用前可编辑候选标题，非法标题不能写回', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.request('title.suggest')
  await worker.request('title.adopt', { id, revision: (await worker.request('title.status')).suggestion!.revision, title: '账号 user@example.com' })
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.request('title.adopt', { id, revision: (await worker.request('title.status')).suggestion!.revision, title: '会话标题建议优化' })
  assert.equal(f.calls.find(x => x[0] === 'chat')?.at(-1), '会话标题建议优化')
  await worker.deactivate()
})

test('手动改名后旧建议失效，不覆盖', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.request('title.suggest')
  f.changeRows([row('用户手动标题')])
  const result = await worker.request('title.adopt', { id, revision: (await worker.request('title.status')).suggestion!.revision, title: '讨论标题来源与竞态处理' })
  assert.equal(result.suggestion, null)
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.deactivate()
})

test('未命名但已回答的原生聊天可以获得建议', async () => {
  const f = fixture({ rows: [row('')] })
  const worker = await mountWorker(f.module, { host: f.host })
  const suggestion = (await worker.request('title.suggest')).suggestion
  assert.equal(suggestion?.currentTitle, '')
  assert.equal(suggestion?.title, '讨论标题来源与竞态处理')
  await worker.request('title.adopt', { id, revision: (await worker.request('title.status')).suggestion!.revision, title: suggestion!.title })
  assert.equal(f.calls.some(x => x[0] === 'chat'), true)
  await worker.deactivate()
})

test('Bot/Home 文件夹聊天不出现在列表，也不读取正文', async () => {
  const bot = fixture({ rows: [{ ...row(), worktreeId: 'folder:bot-chat' }] })
  const worker = await mountWorker(bot.module, { host: bot.host })
  assert.deepEqual(await worker.request('title.chats'), [])
  assert.equal((await worker.request('title.suggest')).suggestion, null)
  assert.equal(bot.calls.some(x => x[1] === 'read'), false)
  await worker.deactivate()
})

test('Codex 截断历史中含完整问答仍可建议，终端被拒', async () => {
  const f = fixture({ rows: [row('原标题', 'codex')], reads: [{ orcaSessionId: id, kind: 'chat', agent: 'codex', state: 'done', entries, limited: true }] })
  const worker = await mountWorker(f.module, { host: f.host })
  assert.equal((await worker.request('title.suggest')).suggestion?.source, 'codex')
  await worker.deactivate()
  const terminal = fixture({ rows: [{ ...row(), kind: 'terminal' }] })
  const second = await mountWorker(terminal.module, { host: terminal.host })
  assert.equal((await second.request('title.suggest')).suggestion, null)
  await second.deactivate()
})

test('只留主题可保存；动作去掉后过短则保留原短语', async () => {
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  await worker.request('title.configure', { enabled: true, targetChat: id, topicOnly: true })
  assert.equal((await worker.request('title.suggest')).suggestion?.title, '标题来源与竞态处理')
  assert.equal(localSuggestion([{ role: 'user', text: '修复登录' }], '', true), '修复登录')
  assert.equal(localSuggestion([{ role: 'user', text: '继续完善' }], ''), null)
  await worker.deactivate()
})

test('远端、未知工作区、多处打开或历史 ID 不符都不能采用', async () => {
  for (const rows of [[{ ...row(), hostId: 'remote' }], [{ ...row(), worktreeId: 'unknown' }], [row(), row()]]) {
    const f = fixture({ rows })
    const worker = await mountWorker(f.module, { host: f.host })
    assert.equal((await worker.request('title.suggest')).suggestion, null)
    assert.equal(f.calls.some(x => x[1] === 'read'), false)
    await worker.deactivate()
  }
  const f = fixture()
  const worker = await mountWorker(f.module, { host: f.host })
  const first = await worker.request('title.suggest')
  f.changeReads([{ orcaSessionId: 'other', kind: 'chat', agent: 'claude', state: 'done', entries }])
  const result = await worker.request('title.adopt', first.suggestion!)
  assert.equal(result.suggestion, null)
  assert.equal(result.busy, false)
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.deactivate()
})

test('CLI 声称成功但读回不符时，不报成功、不重复提交', async () => {
  const f = fixture({ rename: { applied: true } })
  const worker = await mountWorker(f.module, { host: f.host })
  const first = await worker.request('title.suggest')
  const result = await worker.request('title.adopt', first.suggestion!)
  assert.ok(result.notice.includes('结果未知'))
  assert.equal(result.suggestion, null)
  await worker.request('title.adopt', first.suggestion!)
  assert.equal(f.calls.filter(x => x[0] === 'chat').length, 1)
  await worker.deactivate()
})

test('读取期间到达的新一轮完成事件不丢失；采用前取消阻止写回', async () => {
  let release!: (result: unknown) => void
  const gate = new Promise(resolve => { release = resolve })
  const history = { orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', entries }
  const f = fixture({ reads: [gate, { ...history, entries: [{ ...entries[0], text: '检查登录页布局' }, entries[2]] }] })
  const worker = await mountWorker(f.module, { host: f.host })
  const event = { workspaceId: null, paneKey: `structured-agent-session-${id}:leaf`, state: 'done' as const, receivedAt: 1 }
  await worker.emit('agent.status.changed', event)
  await new Promise(resolve => setTimeout(resolve, 0))
  await worker.emit('agent.status.changed', { ...event, receivedAt: 2 })
  await new Promise(resolve => setTimeout(resolve, 0))
  release(history)
  await new Promise(resolve => setTimeout(resolve, 0))
  const current = await worker.request('title.status')
  assert.equal(current.suggestion?.title, '检查登录页布局')
  const beforeWrite = new Promise(resolve => { release = resolve })
  f.changeReads([beforeWrite])
  const adopting = worker.request('title.adopt', current.suggestion!)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(f.calls.filter(x => x[1] === 'read').length, 3)
  await worker.request('title.cancel')
  release({ ...history, entries: [{ ...entries[0], text: '检查登录页布局' }, entries[2]] })
  await adopting
  assert.equal(f.calls.some(x => x[0] === 'chat'), false)
  await worker.deactivate()
})

test('快速关闭不能被较早的启用请求重新打开', async () => {
  const f = fixture({ settings: { enabled: false, targetChat: '' } })
  const worker = await mountWorker(f.module, { host: f.host })
  const opening = worker.request('title.configure', { enabled: true, targetChat: id })
  const closing = worker.request('title.configure', { enabled: false, targetChat: id })
  await Promise.all([opening, closing])
  assert.equal((await worker.request('title.status')).enabled, false)
  await worker.deactivate()
})

test('取消与关闭设置挡住等待中的建议和晚到写回', async () => {
  let release!: (value: unknown) => void
  const gate = new Promise<unknown>(resolve => { release = resolve })
  const calls: string[][] = []
  const cli = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'show') return show([row()])
    if (args[1] === 'read') return gate
    return { applied: true }
  }
  const settings = { enabled: true, targetChat: id }
  const controller = createController({
    settings: { get: async () => settings, set: async (key: string, value: unknown) => { (settings as any)[key] = value }, onDidChange: () => ({ dispose() {} }) },
    panels: { post() {} }
  } as any, cli)
  await controller.configure({ enabled: true, targetChat: id })
  const waiting = controller.suggest()
  await new Promise(resolve => setTimeout(resolve, 0))
  await controller.cancel()
  await controller.configure({ enabled: false, targetChat: id })
  release({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', entries })
  await waiting
  assert.equal((await controller.status()).suggestion, null)
  assert.equal(calls.some(x => x[0] === 'chat'), false)
})
