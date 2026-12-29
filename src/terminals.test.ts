import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createController } from './worker'
import type { OrcaWorkerApi } from 'orca/worker'

const id = '11111111-2222-4333-8444-555555555555'
const worktreeId = `folder:${id}`
const messages = (text: string) => [{ kind: 'message', role: 'user', text }, { kind: 'message', role: 'assistant', text: '完成检查' }]

async function fixture(kind: 'chat' | 'terminal', owner = 'plugin', automatic = true, home = false, legacy = false) {
  const host = mockHost({ settings: { automatic }, storage: { 'title-style': { ...(legacy ? { extended: false } : {}), method: 'local', template: 'format', format: 'bracket' } } })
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
    api.panels.handle('title.preference', input => ctrl.preference(input))
    api.panels.handle('title.reset', ctrl.reset)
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
  test(`${kind} 首句与初始标题都含链接时按原文核对，只用安全正文命名`, async () => {
    const f = await fixture(kind)
    f.row.title = '检查[登录页布局](https://example.org/a?token=123456)'
    f.entries[0].text = f.row.title
    await f.turn()
    assert.equal(f.row.title, '登录页布局（检查）')
    await f.worker.deactivate()
  })
  test(`${kind} 面板设置保存后在同一受管任务依次切换分类、倒序、关停、重开与恢复默认`, async () => {
    const f = await fixture(kind)
    await f.turn()
    const run = async (title: string) => {
      f.entries.push(...messages('请检查登录页布局')); await f.turn()
      assert.equal(f.row.title, title)
    }
    await run('登录页布局（检查）')
    await f.worker.request('title.preference', {key:'template', value:'category'})
    await run('[开发] 检查登录页布局')
    await f.worker.request('title.preference', {key:'template', value:'format'})
    await f.worker.request('title.preference', {key:'format', value:'dash'})
    await run('检查 — 登录页布局')
    await f.worker.request('title.preference', {key:'automatic', value:false})
    await f.worker.request('title.preference', {key:'template', value:'topic'})
    await run('检查 — 登录页布局')
    await f.worker.request('title.preference', {key:'automatic', value:true})
    await run('登录页布局')
    await f.worker.request('title.reset')
    await run('登录页布局 · 检查')
    assert.equal(f.calls.filter(c => c === `${kind} rename`).length,5)
    assert.deepEqual(f.worker.refusals,[]);await f.worker.deactivate()
  })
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
  test(`${kind} 升级后不受旧范围标记阻挡，保留括号样式`, async () => {
    const f = await fixture(kind, 'plugin', true, false, true)
    await f.turn()
    f.entries.push(...messages('请帮我检查登录页布局')); await f.turn()
    assert.equal(f.row.title, '登录页布局（检查）')
    await f.worker.deactivate()
  })
  test(`${kind} 总开关关闭时不取正文，机器人 Home 不处理`, async () => {
    for (const [automatic, home] of [[false,false],[true,true]]) {
      const f = await fixture(kind, 'plugin', automatic, home)
      await f.turn(); assert.equal(f.calls.includes('agent read'), false); await f.worker.deactivate()
    }
  })
}

test('旧版升级、关停、重新开启、休眠重启均跟随总开关；待首次选择时不发偏好', async () => {
  const data = new Map<string, unknown>()
  let automatic = false
  const api = {
    settings: { get: async () => ({ automatic }), set: async (_key: string, v: boolean) => { automatic = v }, onDidChange() {} },
    storage: { get: async (key: string) => data.get(key), set: async (key: string, value: unknown) => { data.set(key, value) } },
    panels: { post() {} }
  } as unknown as OrcaWorkerApi
  const sent: [boolean, string, string][] = []
  const boot = () => createController(api, async () => { throw new Error('不应访问聊天') }, undefined,
    { owner: () => 'bridge', publish: (active, prefs) => { sent.push([active, prefs.method, prefs.template]) } })
  const ctrl = boot()
  await ctrl.restoreBridge(); assert.equal(sent.length, 0)
  data.set('title-style', { extended: false, method: 'smart', template: 'topic' })
  await ctrl.restoreBridge(); assert.deepEqual(sent.at(-1), [false, 'smart', 'topic'])
  await ctrl.preference({ key: 'automatic', value: true }); assert.deepEqual(sent.at(-1), [true, 'smart', 'topic'])
  await boot().restoreBridge(); assert.deepEqual(sent.at(-1), [true, 'smart', 'topic'])
  await ctrl.preference({ key: 'automatic', value: false }); assert.equal(sent.at(-1)?.[0], false)
  await boot().restoreBridge(); assert.deepEqual(sent.at(-1), [false, 'smart', 'topic'])
  assert.equal('extended' in (await ctrl.status()), false)
})

test('检测到终端 Hook，插件不二次取历史、请求模型或写标题', async () => {
  for (const owner of ['bridge','other']) {
    const f = await fixture('terminal', owner)
    await f.turn(); assert.equal(f.calls.includes('agent read'), false)
    assert.equal((await f.worker.request('title.status')).lastEvent, owner === 'bridge' ? 'bridgeOwner' : 'otherOwner')
    await f.worker.deactivate()
  }
})
