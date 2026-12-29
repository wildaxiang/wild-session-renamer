import { assert, mockHost, mount, mountWorker, test } from 'orca/testing'
import { createController } from './worker'
import { createAutomatic, HistoryPending } from './automatic'
import * as panel from './panel'
import { localeFor, translate } from './i18n'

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

test('终端和原生聊天事件分流：问候保留标题，具体任务后原生聊天改名', async () => {
  const host = mockHost({ settings: { automatic: true }, storage: { 'title-style': { method: 'local' } } })
  const titles = new Map([[id, '你好'], [second, '你好']])
  const messages = new Map([[id, pair('你好')], [second, pair('你好')]])
  const calls: string[][] = []
  const cli = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'chat') { titles.set(args[3], args.at(-1)!); return { applied: true } }
    const key = args[2].split(':')[1]
    const row = { orcaSessionId: key, kind: 'chat', agent: 'claude', state: 'done', workspace: 'fixture',
      worktreeId: 'fixture::/tmp/git', hostId: 'local', title: titles.get(key) }
    if (args[1] === 'show') return { ...row, places: [row] }
    return { ...row, entries: messages.get(key)!.map(m => ({ ...m, kind: 'message' })), limited: false }
  }
  const worker = await mountWorker({ default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, cli)
    api.events.on('agent.status.changed', ctrl.onDone)
  } }, { host })
  const send = async (key: string, native: boolean, state: 'working' | 'done') => {
    await worker.emit('agent.status.changed', { workspaceId: null,
      paneKey: native ? `structured-agent-session-${key}:leaf` : `terminal:${key}`,
      terminalId: native ? undefined : key, state, receivedAt: Date.now() })
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  await send(id, false, 'working'); await send(id, false, 'done')
  assert.equal(calls.length, 0)
  await send(second, true, 'working'); await send(second, true, 'done')
  assert.equal(titles.get(second), '你好')
  messages.get(second)!.push(...pair('请帮我检查登录页布局'))
  await send(second, true, 'working'); await send(second, true, 'done')
  assert.equal(titles.get(second), '登录页布局 · 检查')
  await worker.deactivate()
})

test('问候后的新聊天跨 worker 休眠延续接管；既有聊天不能仅凭标题相同获得管理权', async () => {
  const host = mockHost({ settings: { automatic: true, method: 'local' } })
  const name = '你好'
  let title = name
  let messages = pair(name)
  const writes: string[] = []
  const cli = async (args: string[]) => {
    if (args[0] === 'chat') { title = args.at(-1)!; writes.push(title); return { applied: true } }
    const row = { orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'done', workspace: 'fixture',
      worktreeId: 'fixture::/tmp/git', hostId: 'local', title }
    if (args[1] === 'show') return { ...row, places: [row] }
    return { ...row, entries: messages.map(m => ({ ...m, kind: 'message' })), limited: false }
  }
  const module = { default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, cli)
    api.events.on('agent.status.changed', ctrl.onDone)
  } }
  const event = (state: 'working' | 'done') => ({ workspaceId: null, paneKey: `structured-agent-session-${id}:leaf`, state, receivedAt: Date.now() })
  let worker = await mountWorker(module, { host })
  await worker.emit('agent.status.changed', event('working'))
  await new Promise(resolve => setTimeout(resolve, 0))
  await worker.emit('agent.status.changed', event('done'))
  await new Promise(resolve => setTimeout(resolve, 0))
  await worker.deactivate()
  worker = await mountWorker(module, { host })
  messages = [...messages, ...pair('请帮我检查登录页布局')]
  await worker.emit('agent.status.changed', event('working'))
  await worker.emit('agent.status.changed', event('done'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(writes, ['登录页布局 · 检查'])
  await worker.deactivate()
  const other = mockHost({ settings: { automatic: true, method: 'local' } })
  const old = await mountWorker(module, { host: other })
  await old.emit('agent.status.changed', event('done'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(writes.length, 1)
  await old.deactivate()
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
  const prefs = { method: 'smart', provider: 'follow', length: 'long', language: 'custom', customLanguage: 'Español', pattern: '[{category}] {object} · {summary}', template: 'custom', guidance: '保留产品名称' }
  for (const [key, value] of Object.entries(prefs)) await worker.request('title.preference', { key: key as keyof typeof prefs, value })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  const secondWorker = await mountWorker(module, { host })
  const current = await secondWorker.request('title.status')
  for (const key of Object.keys(prefs) as (keyof typeof prefs)[]) assert.equal(current[key], prefs[key])
  await secondWorker.deactivate()
})

test('首次安装只选择一次，智能与本地分别生效；重开不再出现引导，关闭后不重置授权', async () => {
  for (const method of ['local', 'smart'] as const) {
    const host = mockHost()
    const module = { default(api: Parameters<typeof createController>[0]) {
      const ctrl = createController(api, async () => { throw new Error('不能枚举历史') })
      api.panels.handle('title.start', input => ctrl.start(input.method))
      api.panels.handle('title.status', ctrl.status)
      api.panels.handle('title.preference', input => ctrl.preference(input))
    } }
    const worker = await mountWorker(module, { host })
    assert.equal((await worker.request('title.status')).firstRun, true)
    const ready = await worker.request('title.start', { method })
    assert.equal(ready.automatic, true); assert.equal(ready.method, method)
    assert.equal(ready.firstRun, false); assert.equal(ready.template, 'object')
    await worker.deactivate()
    const resumed = await mountWorker(module, { host })
    assert.equal((await resumed.request('title.status')).firstRun, false)
    await resumed.request('title.preference', { key: 'automatic', value: false })
    assert.equal((await resumed.request('title.status')).method, method)
    assert.equal((await resumed.request('title.status')).firstRun, false)
    await resumed.deactivate()
  }
})

test('首次启用写设置失败时回滚推荐偏好，重新打开仍可选择', async () => {
  const storage = new Map<string, unknown>()
  const api = {
    settings: { get: async () => ({ automatic: false }), set: async () => { throw new Error('拒绝保存') }, onDidChange() {} },
    storage: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => { storage.set(k, v) }, delete: async (k: string) => { storage.delete(k) } },
    panels: { post() {} }
  }
  const ctrl = createController(api as any)
  assert.equal((await ctrl.status()).firstRun, true)
  await assert.rejects(ctrl.start('smart'))
  assert.equal(storage.size, 0)
  assert.equal((await ctrl.status()).firstRun, true)
})

test('界面语言独立保存，不取消智能命名任务；切换后不改变标题语言', async () => {
  const host = mockHost({ settings: { automatic: true }, storage: { 'title-style': { method: 'smart', language: 'zh' } } })
  const module = { default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, async () => { throw new Error('不能访问聊天') })
    api.panels.handle('title.status', ctrl.status)
    api.panels.handle('title.preference', input => ctrl.preference(input))
  } }
  const worker = await mountWorker(module, { host })
  const result = await worker.request('title.preference', { key: 'uiLanguage', value: 'ja' })
  assert.equal(result.uiLanguage, 'ja'); assert.equal(result.language, 'zh'); assert.equal(result.method, 'smart')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  const resumed = await mountWorker(module, { host })
  assert.equal((await resumed.request('title.status')).uiLanguage, 'ja')
  await resumed.deactivate()
  assert.equal(localeFor('auto', 'zh-TW'), 'zh-Hant')
  assert.equal(localeFor('auto', 'ja-JP'), 'ja')
  assert.equal(localeFor('auto', 'de-DE'), 'en')
  assert.equal(translate('ja')('title'), 'チャットの自動命名')
})

test('自动保存后试用只读偏好，不访问 Orca 聊天；旧输入不能触发试用，重置保留手动锁', async () => {
  const storage = new Map<string, any>([['auto-fixture', { locked: true }]])
  let reads = 0, calls = 0
  const api = {
    settings: { get: async () => ({ automatic: true, method: 'smart', template: 'custom', length: 'medium' }), onDidChange() {} },
    storage: { get: async (k: string) => storage.get(k), set: async (k: string, v: unknown) => storage.set(k, v) },
    panels: { post() {} }
  }
  const ctrl = createController(api as any, async () => { reads++; return {} }, async (data, options) => {
    calls++; assert.ok(data.goal.includes('骑行')); assert.equal(options.provider, 'claude')
    return JSON.stringify({ title: '周末骑行 · 规划' })
  })
  assert.equal((await ctrl.status()).template, 'object')
  const input = { provider: 'claude' as const, language: 'auto', customLanguage: '', length: 'medium', styleText: '中点分隔' }
  await ctrl.preference({ key: 'template', value: 'free' })
  await ctrl.preference({ key: 'styleText', value: input.styleText })
  const stale = await ctrl.tryTitle({ ...input, styleText: '旧稿' }).then(() => true, () => false)
  assert.equal(stale, false)
  assert.equal((await ctrl.tryTitle(input)).title, '周末骑行 · 规划')
  assert.equal(calls, 1); assert.equal(reads, 0)
  const restored = await ctrl.reset()
  assert.equal(restored.automatic, true); assert.equal(restored.method, 'smart')
  assert.equal(restored.styleText, ''); assert.equal(storage.get('auto-fixture').locked, true)
})

test('保存提示从最后一次保存计时，两秒后通知面板清除，不清除后续错误', async () => {
  const posts: string[] = []
  const api = {
    settings: { get: async () => ({}), onDidChange() {} },
    storage: { get: async () => null, set: async () => {} },
    panels: { post: (_: string, data: { notice: string }) => posts.push(data.notice) }
  }
  const ctrl = createController(api as any)
  const other = createController(api as any)
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  assert.equal((await ctrl.preference({ key: 'length', value: 'short' })).notice, 'saved')
  await wait(600)
  await ctrl.preference({ key: 'length', value: 'medium' })
  await other.reset()
  const error = await other.configure({ enabled: true, targetChat: '' })
  assert.ok(error.notice === 'chooseChat')
  await wait(1550)
  assert.equal((await ctrl.status()).notice, 'saved')
  await wait(600)
  assert.equal((await ctrl.status()).notice, '')
  assert.deepEqual(posts, [''])
  assert.equal((await other.status()).notice, error.notice)
})

test('首次未知标题、历史聊天、截断首轮和没有工作事件均不接管', async () => {
  for (const kind of ['named', 'old', 'limited', 'no-start']) {
    const storage = new Map()
    let writes = 0
    const auto = createAutomatic({
      storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) }, delete: async key => { storage.delete(key) } } as Parameters<typeof createAutomatic>[0]['storage'],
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
      storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) }, delete: async key => { storage.delete(key) } } as Parameters<typeof createAutomatic>[0]['storage'],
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
    storage: { get: async key => storage.get(key) ?? null, set: async (key, value) => { storage.set(key, value) }, delete: async key => { storage.delete(key) } } as Parameters<typeof createAutomatic>[0]['storage'],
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

test('首次引导在点击前不发送模型，选择 AI 或本地后直接进入设置', async () => {
  for (const method of ['smart', 'local'] as const) {
    const status = { automatic: false, firstRun: true, method: 'local', targetChat: '', enabled: false, busy: false, suggestion: null, notice: '' }
    let started = 0
    const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: {
      'title.status': () => status,
      'title.start': input => { started++; Object.assign(status, { automatic: true, firstRun: false, method: input.method }); return status }
    } }) })
    assert.equal(started, 0)
    assert.equal(view.find({ label: '命名方式' }), null)
    await view.press({ text: method === 'smart' ? '启用 AI 智能命名' : '使用本地提取，不调用 AI' })
    assert.equal(started, 1)
    assert.equal(status.method, method)
    assert.ok(view.find({ label: '命名方式' }))
    await view.unmount()
  }
})

test('多语言标题、提示和独立界面语言设置不改变标题语言', async () => {
  const status = { automatic: true, firstRun: false, method: 'smart', uiLanguage: 'auto', language: 'zh', template: 'object', targetChat: '', enabled: false, busy: false, suggestion: null, notice: 'saved' }
  const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: {
    'title.status': () => status,
    'title.preference': ({ key, value }) => Object.assign(status, { [key]: value })
  } }) })
  assert.ok(view.find({ text: '会话自动命名' }))
  await view.toggle({ label: '更多设置' })
  await view.select({ label: '界面语言 / Language' }, 'ja')
  assert.ok(view.find({ text: 'チャットの自動命名' }))
  assert.equal(status.language, 'zh')
  assert.ok(view.find({ text: /保存しました/ }))
  await view.unmount()
})

test('自动面板不展示选聊天或采用按钮，智能模式必须单独启用', async () => {
  const status = { automatic: false, method: 'local', styleText: '', targetChat: '', enabled: false, busy: false, suggestion: null, notice: '' }
  let calls = 0
  const view = await mount(panel, { locale: 'zh-CN', host: mockHost({ requests: {
    'title.status': () => status,
    'title.preference': ({ key, value }) => Object.assign(status, { [key]: value }),
    'title.try': () => { calls++; return { title: '骑行路线 · 安全检查', notice: '' } },
    'title.reset': () => Object.assign(status, { method: 'smart', template: 'object', styleText: '' })
  } }) })
  await view.toggle({ label: '自动命名新聊天' })
  assert.equal(status.automatic, true)
  assert.equal(status.method, 'local')
  assert.equal(view.find({ label: '模型来源' }), null)
  assert.equal(view.find({ text: '选择本机聊天' }), null)
  assert.equal(view.find({ text: '采用标题' }), null)
  assert.equal(view.find({ label: '标题语言' }), null)
  await view.select({ label: '命名方式' }, 'smart')
  assert.equal(status.method, 'local')
  await view.press({ text: '同意并启用' })
  assert.equal(status.method, 'smart')
  assert.equal(view.find({ label: '模型来源' }), null)
  assert.ok(view.find({ text: '示例：Orca 插件 · 新版安装与旧版移除' }))
  assert.equal(view.find({ text: '启用文件夹和终端' }), null)
  await view.toggle({ label: '更多设置' })
  assert.equal(view.find({ text: '仅保留原范围' }), null)
  await view.select({ label: '模型来源' }, 'follow')
  await view.select({ label: '标题语言' }, 'en')
  assert.ok(view.find({ text: '示例：Orca · Plugin migration' }))
  await view.select({ label: '标题长度' }, 'short')
  assert.ok(view.find({ text: '示例：Orca · Upgrade' }))
  await view.select({ label: '标题样式' }, 'format')
  await view.select({ label: '自定义格式' }, 'bracket')
  assert.ok(view.find({ text: '示例：Orca（Upgrade）' }))
  assert.equal(view.find({ label: '命名偏好' }), null)
  // 旧版自定义仍能读取，但不再向普通用户展示自由提示词编辑器。
  assert.equal(calls, 0)
  await view.press({ text: '恢复默认设置' })
  await view.press({ text: '确认恢复' })
  assert.equal(status.method, 'smart')
  assert.equal(status.automatic, true)
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})


test('已保存的语言、长度、样式和来源重启后下发到模型；界面语言不会要求重新拟题', async () => {
  const host = mockHost({ settings: {automatic:true}, storage: {'title-style': {method:'smart'}} })
  let current = '', sent: any = null
  const history = pair('检查登录页布局')
  const events: any[] = []
  const cli = async (args: string[]) => {
    if (args[0] === 'chat') { current = args.at(-1)!; return {applied:true} }
    const row = {orcaSessionId:id, kind:'chat', agent:'claude', state:'done', workspace:'demo', worktreeId:'demo::/tmp/demo', hostId:'local', title:current}
    if (args[1] === 'show') return { ...row, places:[row] }
    return { ...row, entries:history.map(m=>({...m,kind:'message'})), limited:false }
  }
  const boot = () => mountWorker({default(api: Parameters<typeof createController>[0]) {
    const ctrl = createController(api, cli, async (ctx,p) => {
      events.push([p.provider,p.language,p.customLanguage,p.length,!!ctx.restyle])
      if (p.template === 'object') return JSON.stringify({object:'登录页',summary:'布局检查'})
      return JSON.stringify({category:'Dev',natural:'Revisar acceso'})
    },{owner:()=> 'plugin',publish(active,p){ sent = active ? p : null }})
    api.panels.handle('title.preference',input=>ctrl.preference(input))
    api.panels.handle('title.status',ctrl.status)
    api.events.on('agent.status.changed',ctrl.onDone)
    void ctrl.restoreBridge()
  }},{host})
  let app = await boot()
  async function run() {
    for(const state of ['working','done'] as const) await app.emit('agent.status.changed',{workspaceId:null,paneKey:`structured-agent-session-${id}:leaf`,state,receivedAt:Date.now()})
    await new Promise(resolve=>setTimeout(resolve,15))
  }
  await run(); assert.equal(current,'登录页 · 布局检查')
  const patch = {language:'custom',customLanguage:'Español',template:'category',length:'short',provider:'codex'}
  for (const [key,value] of Object.entries(patch)) await app.request('title.preference',{key:key as keyof typeof patch,value})
  await app.deactivate(); app = await boot()
  history.push(...pair('检查登录页布局')); await run()
  for(const [key,value] of Object.entries(patch)) assert.equal(sent[key],value)
  assert.equal(current,'[Dev] Revisar acceso')
  await app.request('title.preference',{key:'uiLanguage',value:'ja'})
  history.push(...pair('再次检查登录页布局'));await run()
  assert.deepEqual(events,[['claude','auto','','medium',false],['codex','custom','Español','short',true],['codex','custom','Español','short',false]])
  assert.deepEqual(app.refusals,[]);await app.deactivate()
})
