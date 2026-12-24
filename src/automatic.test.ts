import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { createController } from './worker'
import { createAutomatic, HistoryPending } from './automatic'
import * as panel from './panel'

const id = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const pair = (text: string) => [{ role: 'user', text }, { role: 'assistant', text: '已完成检查' }]

test('一次启用后不选聊天、不点采用，自动处理 Claude 和 Codex；手动改名后永久停止', async () => {
  const host = mockHost({ settings: { automatic: false, enabled: false } })
  const names = new Map([[id, '你好'], [second, '']])
  const history = new Map([[id, pair('你好')], [second, pair('请帮我修复登录回调')]])
  const writes: string[] = []
  const cli = async (args: string[]) => {
    if (args[0] === 'chat') {
      names.set(args[3], args[5]); writes.push(args[5]); return { applied: true }
    }
    const key = args[2].split(':')[1]
    const row = { orcaSessionId: key, kind: 'chat', agent: key === id ? 'claude' : 'codex', state: 'done',
      workspace: 'fixture', worktreeId: 'git::/tmp/fixture', hostId: 'local', title: names.get(key) }
    if (args[1] === 'show') return { ...row, places: [row] }
    if (args[1] === 'read') return { ...row, entries: history.get(key)!.map(m => ({ ...m, kind: 'message' })), limited: false }
    throw new Error('不应枚举列表')
  }
  const worker = await mountWorker({ default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, cli)
    api.events.on('agent.status.changed', ctrl.onDone)
    api.panels.handle('title.preference', input => ctrl.preference(input))
  } }, { host })
  async function turn(key: string) {
    for (const state of ['working', 'done'] as const) {
      await worker.emit('agent.status.changed', { workspaceId: null, paneKey: `structured-agent-session-${key}:leaf`, state, receivedAt: Date.now() })
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }
  await turn(second)
  assert.deepEqual(writes, [])
  await worker.request('title.preference', { key: 'automatic', value: true })
  await Promise.all([turn(id), turn(second)])
  assert.deepEqual(writes, ['登录回调 · 修复'])
  history.get(id)!.push(...pair('请帮我检查登录页布局'))
  await turn(id)
  await turn(id)
  assert.deepEqual(writes, ['登录回调 · 修复', '登录页布局 · 检查'])
  names.set(id, '手动固定的标题')
  history.get(id)!.push(...pair('分析文档格式问题'))
  await turn(id)
  names.set(id, '登录页布局 · 检查')
  await turn(id)
  await worker.request('title.preference', { key: 'automatic', value: false })
  history.get(second)!.push(...pair('设计跨端页面'))
  await turn(second)
  assert.equal(writes.length, 2)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('升级保留总开关但不继承旧智能授权或手动目标；新偏好和自定义要求重启后仍生效', async () => {
  const host = mockHost({ settings: { automatic: true, smart: true, targetChat: id, enabled: true, short: true } })
  const module = { default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, async () => { throw new Error('配置时不应访问聊天') })
    api.panels.handle('title.status', ctrl.status)
    api.panels.handle('title.preference', input => ctrl.preference(input))
  } }
  const worker = await mountWorker(module, { host })
  const initial = await worker.request('title.status')
  assert.equal(initial.method, 'local')
  assert.equal(initial.targetChat, '')
  assert.equal(initial.template, 'object')
  assert.equal(initial.automatic, true)
  const prefs = { method: 'smart', provider: 'follow', length: 'long', language: 'custom', customLanguage: 'Español', template: 'custom', pattern: '[{category}] {object} · {summary}', guidance: '保留产品名称' }
  for (const [key, value] of Object.entries(prefs)) await worker.request('title.preference', { key: key as keyof typeof prefs, value })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  const secondWorker = await mountWorker(module, { host })
  const current = await secondWorker.request('title.status')
  for (const key of Object.keys(prefs) as (keyof typeof prefs)[]) assert.equal(current[key], prefs[key])
  await secondWorker.deactivate()
})

test('首次未知标题、历史聊天、截断首轮和没有工作事件均不接管', async () => {
  for (const kind of ['named', 'old', 'limited', 'no-start']) {
    const storage = new Map()
    let writes = 0
    const auto = createAutomatic({
      storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) } } as Parameters<typeof createAutomatic>[0]['storage'],
      settings: async () => ({ automatic: true, method: 'local' }),
      inspect: async () => ({ revision: '1', binding: 'fixture', title: kind === 'named' ? '手动标题' : '', limited: kind === 'limited',
        messages: [...(kind === 'old' ? pair('你好') : []), ...pair('检查登录流程')] }),
      write: async () => { writes++; return true }, report() {}
    })
    if (kind !== 'no-start') await auto.event(id, 'working')
    await auto.event(id, 'done')
    assert.equal(writes, 0)
    assert.equal(storage.size, 0)
  }
})

test('模型返回前关闭、聊天变化或切换风格均不能提交，读回失败不重试', async () => {
  for (const change of ['off', 'history', 'style', 'failed']) {
    const opts = { automatic: true, method: 'smart', length: 'medium' }
    let writes = 0, calls = 0, revision = '1'
    const storage = new Map()
    const auto = createAutomatic({
      storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) } } as Parameters<typeof createAutomatic>[0]['storage'],
      settings: async () => ({ ...opts }),
      inspect: async () => ({ agent: 'codex', revision, binding: 'fixture', title: '', limited: false, messages: pair('检查登录布局') }),
      model: async () => {
        calls++
        if (change === 'off') { opts.automatic = false; auto.reset() }
        if (change === 'history') revision = '2'
        if (change === 'style') opts.length = 'short'
        return JSON.stringify({ object: '登录页面', summary: '布局排查' })
      },
      write: async () => { writes++; return false }, report() {}
    })
    await auto.event(id, 'working')
    await auto.event(id, 'done')
    await auto.event(id, 'done')
    assert.equal(calls, 1)
    assert.equal(writes, change === 'failed' ? 1 : 0)
  }
})

test('首轮历史晚于完成事件时只重读，写入超时后不再接管', async () => {
  const storage = new Map()
  let reads = 0, writes = 0
  const auto = createAutomatic({
    storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) } } as Parameters<typeof createAutomatic>[0]['storage'],
    settings: async () => ({ automatic: true, method: 'local' }),
    inspect: async () => {
      if (++reads === 1) throw new HistoryPending()
      const title = '请帮我检查登录页布局'
      return { revision: '1', binding: 'fixture', title, limited: false, messages: pair(title) }
    },
    write: async () => { writes++; throw new Error('超时') }, report() {}
  })
  for (const phase of ['working', 'done', 'working', 'done']) await auto.event(id, phase)
  assert.equal(writes, 1)
  assert.equal(reads, 3)
  assert.equal(storage.get(`auto-${id}`).locked, true)
})

test('自动面板不展示选聊天或采用按钮，智能模式必须单独启用', async () => {
  const status = { automatic: false, method: 'local', pattern: '', targetChat: '', enabled: false, busy: false, suggestion: null, notice: '' }
  const view = await mount(panel, { host: mockHost({ requests: {
    'title.status': () => status,
    'title.preference': ({ key, value }) => Object.assign(status, { [key]: value })
  } }) })
  await view.toggle({ label: '自动命名新聊天' })
  assert.equal(status.automatic, true)
  assert.equal(status.method, 'local')
  assert.equal(view.find({ label: '模型来源' }), null)
  assert.equal(view.find({ text: '选择本机聊天' }), null)
  assert.equal(view.find({ text: '采用标题' }), null)
  await view.select({ label: '命名方式' }, 'smart')
  assert.equal(status.method, 'smart')
  await view.select({ label: '模型来源' }, 'codex')
  await view.select({ label: '标题语言' }, 'en')
  assert.ok(view.find({ text: /Orca · Plugin migration/ }))
  await view.select({ label: '标题模板' }, 'custom')
  await view.press({ text: '对象' })
  await view.type({ label: '自定义模板' }, '{object} - ', { replace: true })
  await view.press({ text: '核心事项' })
  await view.press({ text: '保存自定义模板' })
  assert.equal(status.pattern, '{object} - {summary}')
  await view.select({ label: '标题长度' }, 'short')
  assert.ok(view.find({ text: 'Orca - Setup' }))
  await view.press({ text: '高级设置' })
  assert.ok(view.find({ label: '命名要求' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
