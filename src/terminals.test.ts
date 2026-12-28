import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createController } from './worker'

const id = '11111111-2222-4333-8444-555555555555'
const worktreeId = `folder:${id}`
const messages = (text: string) => [{ kind: 'message', role: 'user', text }, { kind: 'message', role: 'assistant', text: '完成检查' }]

async function fixture(kind: 'chat' | 'terminal', owner = 'plugin', extended = true, home = false) {
  const host = mockHost({ settings: { automatic: true }, storage: { 'title-style': { extended, method: 'local', template: 'format', format: 'bracket' } } })
  const paneKey = kind === 'terminal' ? 'tab:leaf' : `structured-agent-session-${id}:leaf`
  const row = { kind, worktreeId, agent: 'claude', hostId: 'local', workspace: 'Demo', orcaSessionId: id, paneKey, state: 'done', terminalHandle: 'term_demo', title: '你好' }
  const entries = messages('你好')
  const calls: string[] = []
  const cli = async (args: string[]) => {
    const op = args.slice(0,2).join(' '); calls.push(op)
    if (op === 'worktree show') return { worktree: { id: worktreeId, path: '/tmp/demo', displayName: 'Demo', hostId: 'local' }, botOwned: home }
    if (op === 'bot chats') return { bot: 'Demo', chats: [{ id, home: true, closed: false, title: row.title }] }
    if (op === 'agent list') return { agents: [row], truncated: false }
    if (op === 'agent show') return { orcaSessionId: id, kind, places: [row] }
    if (op === 'agent read') return { orcaSessionId: id, kind, agent: row.agent, state: 'done', entries, limited: false }
    if (op === 'terminal list') {
      const pane = { handle: row.terminalHandle, tabId: 'tab', leafId: 'leaf', type: 'terminal', title: 'shell' }
      return { truncated: false, terminals: [{ ...pane, connected: true, incarnationId: 'abc', agentIdentity: 'claude', executionHostId: 'local', worktreeId }],
        visualLayouts: [{ worktreeId, root: { type: 'group', tabs: [{ tabId: 'tab', title: row.title, panes: pane }] } }] }
    }
    if (op === 'terminal rename' || op === 'chat rename') {
      row.title = args.at(-1)!
      return { applied: true, rename: { handle: row.terminalHandle, tabId: 'tab', title: row.title } }
    }
    throw new Error('意外调用')
  }
  const worker = await mountWorker({ default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, cli, undefined, { owner: () => owner as 'plugin', publish() {} })
    api.events.on('agent.status.changed', ctrl.onDone)
    api.panels.handle('title.status', ctrl.status)
  } }, { host })
  const turn = async () => {
    for (const state of ['working','done','done'] as const) await worker.emit('agent.status.changed', {
      state, paneKey, workspaceId: worktreeId, terminalId: kind === 'terminal' ? 'terminal-1' : undefined, receivedAt: Date.now()
    })
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  return { row, calls, entries, turn, worker }
}

for (const kind of ['chat','terminal'] as const) {
  test(`非 Git 文件夹 ${kind}：你好→任务、重复事件和手改保护`, async () => {
    const f = await fixture(kind)
    await f.turn(); assert.equal(f.row.title, '你好')
    f.entries.push(...messages('请检查登录页布局')); await f.turn()
    assert.equal(f.row.title, '登录页布局（检查）')
    assert.equal(f.calls.filter(c => c === `${kind} rename`).length, 1)
    f.row.title = '用户固定标题'; f.entries.push(...messages('修复微信登录回调')); await f.turn()
    assert.equal(f.row.title, '用户固定标题'); assert.deepEqual(f.worker.refusals, [])
    await f.worker.deactivate()
  })
  test(`${kind} 未授予扩展范围时不取正文，机器人 Home 不处理`, async () => {
    for (const [extended, home] of [[false,false],[true,true]]) {
      const f = await fixture(kind, 'plugin', extended, home)
      await f.turn(); assert.equal(f.calls.includes('agent read'), false); await f.worker.deactivate()
    }
  })
}

test('检测到终端 Hook，插件不二次取历史、请求模型或写标题', async () => {
  for (const owner of ['bridge','other']) {
    const f = await fixture('terminal', owner)
    await f.turn(); assert.equal(f.calls.includes('agent read'), false)
    assert.equal((await f.worker.request('title.status')).lastEvent, owner === 'bridge' ? 'bridgeOwner' : 'otherOwner')
    await f.worker.deactivate()
  }
})
