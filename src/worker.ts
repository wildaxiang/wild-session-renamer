import { createAutomatic, automaticKeys, HistoryPending, InspectionError, type AutoKey } from './automatic'
import { hookOwner, orcaCli, publishOptions, selector, workspace } from '../skills/wild-session-renamer/scripts/orca.mjs'
import { createTerminals } from './terminals'
import { digest, safeTitle, tryStyle, generate } from '../skills/wild-session-renamer/scripts/naming.mjs'
import { defaults, preferences, validPreference, privateText } from '../skills/wild-session-renamer/scripts/styles.mjs'
export { safeTitle }
import type { OrcaWorkerApi } from 'orca/worker'
import { randomUUID } from 'node:crypto'
import type { Adoption, Config, Snapshot, Suggestion, Trial } from './protocol'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVATE = /密码|口令|密钥|验证码|身份证|手机号|隐私|私密|保密|机密|token|secret|password|api[ _-]?key|bearer|sk-[a-z0-9]{8,}|ghp-|https?:\/\/|[\w.+-]+@[\w.-]+|(?:\/Users\/|\/home\/|\/Volumes\/|~\/)[^\s]+|\d{6,}/i
const EXCLUDED = /[\p{C}<>`=$#{}|\\]/u

type Row = { orcaSessionId: string; kind: string; agent: string; state?: string; title?: string; workspace?: string; updatedAt?: number; hostId?: string; worktreeId?: string }
type Entry = { kind: string; role?: string; text?: string }
type Cli = (args: string[], signal?: AbortSignal) => Promise<unknown>

export const runCli: Cli = orcaCli

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function eligibleChat(row: Row): boolean {
  return row?.kind === 'chat' && (row.agent === 'claude' || row.agent === 'codex') &&
    row.hostId === 'local' && !!selector(row.worktreeId) && !!row.workspace && ID.test(row.orcaSessionId)
}

export function chatIdFromPane(paneKey: string): string | null {
  return new RegExp(`^structured-agent-session-(${ID.source.slice(1, -1)}):`).exec(paneKey)?.[1] ?? null
}

function conversation(entries: Entry[]) {
  return entries.filter((e) => e.kind === 'message' && (e.role === 'user' || e.role === 'assistant') &&
    typeof e.text === 'string' && e.text.trim()).map((e) => ({ role: e.role!, text: e.text!.trim() }))
}

export function recentConversation(entries: Entry[]): { role: string; text: string }[] {
  const recent = conversation(entries).slice(-10)
  if (recent.length < 2 || recent.at(-1)?.role !== 'assistant' || !recent.some((e) => e.role === 'user')) return []
  if (recent.some((e) => e.text.length > 3000 || PRIVATE.test(e.text))) return []
  return recent
}

export function localSuggestion(messages: { role: string; text: string }[], currentTitle: string, topicOnly = false): string | null {
  const last = messages.filter((e) => e.role === 'user').at(-1)?.text || ''
  const phrase = last.split(/[。！？!?\n，,；;]/)[0].trim()
    .replace(/^(?:请(?:你)?(?:帮我)?|帮我|能否|可以(?:帮我)?)\s*/u, '')
    .replace(/^(?:把|将|就)\s*/u, '').trim()
  if (/^(你好|您好|hi|hello|好的|继续|谢谢|收到|是的|可以|继续处理|继续完善|没问题|按这个来|就这样吧)$/i.test(phrase)) return null
  const task = safeTitle(phrase)
  if (!task) return null
  const topic = task.replace(/^(?:检查|修复|分析|优化|设计|更新|重构|整理|讨论|编写|实现|创建|评估)\s*/u, '')
  const title = topicOnly ? safeTitle(topic) || task : task
  return title !== currentTitle ? title : null
}

export function createController(api: OrcaWorkerApi, cli: Cli = runCli, model = generate,
  integration = { owner: hookOwner, publish: publishOptions }) {
  let serial = 0
  let active: AbortController | null = null
  let queued: string | null = null
  let pending: (Suggestion & { fingerprint: string; updatedAt?: number; rawTitle?: string; worktreeId?: string; topicOnly: boolean }) | null = null
  let notice = ''
  let issue = ''
  let lastEvent = ''
  const record = (key: string) => {
    lastEvent = key
    void publish().catch(() => {})
  }
  const uiOptions = ['auto', 'zh', 'zh-Hant', 'en', 'ja', 'ko']
  let trial: AbortController | null = null
  let configQueue: Promise<unknown> = Promise.resolve()
  let configVersion = 0

  // 单条手动建议只在本次面板使用期间有效，不继承旧版本保存的目标 ID。
  let single = { enabled: false, targetChat: '', topicOnly: false }
  const config = async () => {
    const values = await api.settings.get()
    // 旧版分散在设置和存储中的偏好继续可读。新版把整组偏好一次保存，避免切换时出现中间状态。
    const saved = object(await api.storage?.get('title-style'))
    const prefs = preferences({ ...values, ...saved })
    // 旧版未改动的默认变量组合与「结构化」等价，不显示多余的旧样式选项。
    if (prefs.template === 'custom' && prefs.pattern === defaults.pattern && saved.template === undefined) prefs.template = 'object'
    const uiLanguage = typeof saved.uiLanguage === 'string' && uiOptions.includes(saved.uiLanguage) ? saved.uiLanguage : 'auto'
    const firstRun = values.automatic !== true && !values.method && !Object.keys(saved).length && !single.enabled
    return { ...prefs, uiLanguage, firstRun, extended: saved.extended === true, ...single, enabled: single.enabled && values.automatic !== true, automatic: values.automatic === true }
  }
  const snapshot = async (): Promise<Snapshot> => {
    const settings = await config()
    const suggestion = settings.enabled && pending?.id === settings.targetChat && pending.topicOnly === settings.topicOnly ? {
      id: pending.id, revision: pending.revision, title: pending.title, currentTitle: pending.currentTitle, source: pending.source
    } : null
    return { ...settings, busy: !!active, suggestion, notice, issue, lastEvent }
  }
  const publish = async () => { api.panels.post('title.changed', await snapshot()) }
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const showSaved = (message = 'saved') => {
    clearTimeout(noticeTimer)
    notice = message
    noticeTimer = setTimeout(() => {
      // 新的操作结果或错误可能已经替换了保存提示。
      if (notice !== message) return
      notice = ''
      void publish().catch(() => {})
    }, 2000)
  }
  const cancel = () => {
    serial++
    queued = null
    active?.abort()
    trial?.abort()
    active = null
    pending = null
  }
  // 仅用户点选列表时枚举聊天；自动事件和采用路径都按 ID 定向读取。
  const show = async (id: string, signal: AbortSignal): Promise<Row> => {
    const result = object(await cli(['agent', 'show', `orca_session_id:${id}`], signal))
    if (result.orcaSessionId !== id || result.kind !== 'chat' || !Array.isArray(result.places) || result.places.length !== 1) throw new InspectionError('无法唯一定位聊天，已跳过。')
    const row = result.places[0] as Row
    if (!eligibleChat(row) || row.orcaSessionId !== id) throw new InspectionError('unsupported')
    if (row.worktreeId?.startsWith('folder:')) {
      if (!(await config()).extended) throw new InspectionError('scopeLimited')
      const scope = await workspace((args: string[]) => cli(args, signal), row.worktreeId, row as any)
      if (!scope) throw new InspectionError('protectedChat')
      if (scope.bot && integration.owner(row.agent) === 'other') throw new InspectionError('otherOwner')
    }
    return row
  }
  const inspect = async (id: string, signal: AbortSignal, automatic = false) => {
    const row = await show(id, signal)
    if (signal.aborted || (row.title && (privateText.test(row.title) || EXCLUDED.test(row.title)))) throw new InspectionError('原标题含敏感或特殊字符，已跳过。')
    if (row.state !== 'done') throw new HistoryPending()
    const history = object(await cli(['agent', 'read', `orca_session_id:${id}`, '--limit', '100'], signal))
    if (history.orcaSessionId !== id || history.kind !== 'chat' || history.agent !== row.agent ||
      !Array.isArray(history.entries)) throw new Error('聊天历史不可用')
    const entries = history.entries as Entry[]
    const messages = automatic ? conversation(entries) : recentConversation(entries)
    if (history.state !== 'done' || messages.at(-1)?.role !== 'assistant' || !messages.some(m => m.role === 'user')) throw new HistoryPending()
    return { row, messages, fingerprint: digest(entries), limited: history.limited !== false }
  }
  const stillAllowed = async (ticket: number, id: string, topicOnly: boolean) => {
    const settings = await config()
    return ticket === serial && settings.enabled && settings.targetChat === id && settings.topicOnly === topicOnly
  }
  const finish = async (ticket: number) => {
    if (ticket !== serial) return
    active = null
    const next = queued
    queued = null
    await publish()
    if (next && ticket === serial) void suggest(next).catch(() => {})
  }
  const binding = (row: Row) => digest([row.agent, row.worktreeId, row.workspace])
  const settingsForAuto = async () => {
    const values = await config()
    return { automatic: values.automatic, extended: values.extended, ...preferences(values) }
  }
  const report = (message: string) => {
    if (message.startsWith('ready:')) {
      if (issue !== 'invalidResponse' && issue !== `${message.slice(6)}Offline`) return
      message = ''
    }
    if (issue === message) return
    issue = message
    void publish().catch(() => {})
  }
  const terminals = createTerminals({ cli, settings: settingsForAuto, storage: api.storage, model, owner: integration.owner, record, report })
  const auto = createAutomatic({
    settings: settingsForAuto, storage: api.storage, model, record, report,
    async inspect(id, signal) {
      const { row, fingerprint, messages, limited } = await inspect(id, signal, true).catch(error => {
        if (error instanceof HistoryPending || error instanceof InspectionError) throw error
        throw new InspectionError('readFailed')
      })
      if (row.title !== null && typeof row.title !== 'string') throw new InspectionError('无法识别标题字段，已跳过。')
      return { agent: row.agent, project: row.workspace, title: row.title || '', revision: digest([fingerprint, row.updatedAt]), binding: binding(row), limited, messages }
    },
    async write(id, title, expected, signal) {
      const result = object(await cli(['chat', 'rename', '--session', id, '--name', title], signal))
      if (result.applied !== true || signal.aborted) return false
      const confirmed = await show(id, signal)
      return confirmed.title === title && binding(confirmed) === expected
    }
  })
  const bridge = async () => {
    const p = await settingsForAuto()
    if (cli === runCli && p.extended) integration.publish(p.automatic, p, p.extended)
  }
  // 升级与休眠重启后重新发布已授权的偏好，未授权时不创建联动文件。
  async function restoreBridge() {
    await configQueue
    await bridge().catch(() => report('storageError'))
  }
  const onDone = (event: { state: string; paneKey: string; workspaceId?: string | null; sessionId?: string; terminalId?: string; mainAgent?: { outcome?: string } }) => {
    if (!event.paneKey || !['working', 'done'].includes(event.state)) return
    if (event.state === 'done' && event.mainAgent?.outcome && event.mainAgent.outcome !== 'success') return
    const id = chatIdFromPane(event.paneKey)
    if (!id) {
      if (event.workspaceId) void terminals.event({ workspaceId: event.workspaceId, paneKey: event.paneKey }, event.state)?.catch(() => report('readFailed'))
      return
    }
    if (event.terminalId) return
    void auto.event(id, event.state).catch(() => report('storageError'))
    if (event.state === 'done') void suggest(id).catch(() => {})
  }
  api.settings.onDidChange(({ key }) => {
    if (automaticKeys.some(k => k === key)) {
      auto.reset()
      if (key === 'automatic') {
        terminals.reset()
        single.enabled = false
        void bridge().catch(() => report('storageError'))
      }
      cancel()
      showSaved()
      void publish()
    }
  })

  async function suggest(eventId?: string): Promise<Snapshot> {
    const before = serial
    const settings = await config()
    const id = settings.targetChat
    if (before !== serial || !settings.enabled || !ID.test(id) || (eventId && eventId !== id)) return snapshot()
    if (active) {
      if (eventId) queued = id
      return snapshot()
    }
    const ticket = ++serial
    active = new AbortController()
    notice = 'loading'
    void publish()
    try {
      const { row, messages, fingerprint } = await inspect(id, active.signal)
      if (await stillAllowed(ticket, id, settings.topicOnly)) {
        if (pending?.id === id && pending.fingerprint === fingerprint && pending.rawTitle === row.title &&
            pending.updatedAt === row.updatedAt && pending.source === row.agent && pending.worktreeId === row.worktreeId && pending.topicOnly === settings.topicOnly) {
          notice = ''
        } else {
          const title = localSuggestion(messages, row.title || '', settings.topicOnly)
          pending = title ? { id, revision: randomUUID(), title, currentTitle: row.title || '', rawTitle: row.title,
            source: row.agent as 'claude' | 'codex', fingerprint, updatedAt: row.updatedAt, worktreeId: row.worktreeId, topicOnly: settings.topicOnly } : null
          notice = title ? '' : 'noSuggestion'
        }
      }
    } catch {
      if (ticket === serial) { pending = null; notice = 'readFailed' }
    } finally { await finish(ticket) }
    return snapshot()
  }

  async function adopt(input: Adoption): Promise<Snapshot> {
    if (active || !pending) return snapshot()
    if (input?.id !== pending.id || input.revision !== pending.revision) {
      notice = 'stale'
      return snapshot()
    }
    const title = safeTitle(input.title)
    if (!title) { notice = 'invalidTitle'; return snapshot() }
    const expected = pending
    const ticket = ++serial
    active = new AbortController()
    const signal = active.signal
    notice = 'loading'
    void publish()
    let submitted = false
    try {
      if (!await stillAllowed(ticket, expected.id, expected.topicOnly)) throw new Error('设置已变化')
      const fresh = await inspect(expected.id, signal)
      if (fresh.row.title !== expected.rawTitle || fresh.row.agent !== expected.source || fresh.row.worktreeId !== expected.worktreeId ||
          fresh.row.updatedAt !== expected.updatedAt || fresh.fingerprint !== expected.fingerprint ||
          !await stillAllowed(ticket, expected.id, expected.topicOnly)) throw new Error('聊天已变化')
      // CLI 不支持原子条件改名；只提交一次，并独立读回同一条聊天。
      submitted = true
      const result = object(await cli(['chat', 'rename', '--session', expected.id, '--name', title], signal))
      if (signal.aborted || result.applied !== true) throw new Error('未确认写回')
      const updated = await show(expected.id, signal)
      if (updated.title !== title || updated.agent !== expected.source || updated.worktreeId !== expected.worktreeId) throw new Error('未确认新标题')
      if (ticket === serial) notice = 'applied'
    } catch {
      if (ticket === serial) notice = submitted ? 'uncertain' : 'stale'
    } finally {
      if (ticket === serial) pending = null
      await finish(ticket)
    }
    return snapshot()
  }

  async function savePreference(key: AutoKey | 'uiLanguage' | 'extended' | 'reset' | 'start', value?: string | boolean) {
    if (key !== 'uiLanguage') { auto.reset(); terminals.reset(); cancel() }
    const write = async () => {
      const current = await config()
      const extended = key === 'extended' ? value === true : key === 'start' || current.extended
      // 撤销授权时先使旧桥接失效，避免迟到的终端任务写回。
      if (cli === runCli && current.extended && key !== 'uiLanguage') integration.publish(false, defaults, false)
      if (key === 'automatic') {
        single.enabled = false
        if (!value) await api.storage.set('title-style', { ...preferences(current), uiLanguage: current.uiLanguage, extended })
        await api.settings.set(key, value === true)
      } else if (key === 'start') {
        if (!current.firstRun || (value !== 'smart' && value !== 'local')) throw new Error('初始化状态已改变')
        await api.storage.set('title-style', { ...defaults, method: value, uiLanguage: 'auto', extended })
        try { await api.settings.set('automatic', true) }
        catch (error) {
          await api.storage.delete('title-style')
          throw error
        }
      } else {
        const reset = key === 'reset'
        // 仅沿用已同意的调用范围。指定单一工具不代表同意发送到另一个服务。
        const next = reset ? { ...defaults, method: current.method, provider: current.method === 'smart' ? current.provider : 'follow' }
          : preferences({ ...current, [key]: value })
        if (next.method === 'local' && next.template === 'free') next.template = 'object'
        if (key === 'template' && next.template === 'free' && !next.styleText) next.styleText = next.guidance
        if (key === 'template') next.guidance = ''
        const uiLanguage = reset ? 'auto' : key === 'uiLanguage' ? String(value) : current.uiLanguage
        await api.storage.set('title-style', { ...next, uiLanguage, extended })
        if (key !== 'uiLanguage') { auto.reset(); terminals.reset() }
      }
      if (key !== 'uiLanguage' && extended) await bridge()
      if (['reset', 'method', 'provider', 'automatic', 'extended'].includes(key)) { issue = ''; lastEvent = '' }
      showSaved(key === 'reset' ? 'restored' : undefined)
    }
    const operation = configQueue.then(write)
    configQueue = operation.catch(() => {})
    await operation
    return snapshot()
  }

  return {
    onDone, status: snapshot, suggest, adopt, restoreBridge,
    reset: () => savePreference('reset'),
    start: (method: 'local' | 'smart') => savePreference('start', method),
    async tryTitle(input: Trial) {
      if (trial) throw new Error('正在试用')
      const job = new AbortController()
      trial = job
      try {
        await configQueue
        const p = await config()
        if (job.signal.aborted || !p.automatic || !input || input.styleText !== p.styleText || input.language !== p.language ||
          input.customLanguage !== p.customLanguage || input.length !== p.length) throw new Error('请等待设置保存后再试')
        return await tryStyle(p, input.provider, job.signal, model)
      } finally { trial = null }
    },
    async preference({ key, value }: { key: AutoKey | 'uiLanguage' | 'extended'; value: boolean | string }): Promise<Snapshot> {
      if (key === 'extended') {
        if (typeof value !== 'boolean') throw new Error('无效的命名范围')
        return savePreference(key, value)
      }
      if (key === 'uiLanguage') {
        if (typeof value !== 'string' || !uiOptions.includes(value)) throw new Error('无效的界面语言')
        return savePreference(key, value)
      }
      if (!automaticKeys.includes(key) || (key === 'automatic' ? typeof value !== 'boolean' : !validPreference(key, value))) {
        throw new Error('无效的命名偏好')
      }
      return savePreference(key, value)
    },
    async chats() {
      const result = object(await cli(['agent', 'list']))
      if (!Array.isArray(result.agents)) throw new Error('无法确认会话列表')
      const rows = (result.agents as Row[]).filter(eligibleChat).slice(0, 30)
      const checked = []
      for (const row of rows) {
        if (row.worktreeId?.startsWith('folder:')) {
          try { await show(row.orcaSessionId, new AbortController().signal) } catch { continue }
        }
        checked.push({ id: row.orcaSessionId, title: row.title || '未命名会话', source: row.agent as 'claude' | 'codex' })
      }
      return checked
    },
    async configure(input: Config): Promise<Snapshot> {
      const targetChat = typeof input?.targetChat === 'string' ? input.targetChat.trim() : ''
      if (typeof input?.enabled !== 'boolean' || (input.enabled && !ID.test(targetChat))) {
        notice = 'chooseChat'
        return snapshot()
      }
      cancel()
      const version = ++configVersion
      const write = async () => {
        if ((await config()).automatic || version !== configVersion) return
        single = { enabled: input.enabled, targetChat: ID.test(targetChat) ? targetChat : '',
          topicOnly: typeof input.topicOnly === 'boolean' ? input.topicOnly : single.topicOnly }
        notice = ''
      }
      const operation = configQueue.then(write)
      configQueue = operation.catch(() => {})
      await operation
      return snapshot()
    },
    async cancel(): Promise<Snapshot> {
      const wasBusy = !!active
      cancel()
      notice = wasBusy ? 'uncertain' : ''
      await publish()
      return snapshot()
    }
  }
}

export default function activate(api: OrcaWorkerApi): void {
  const controller = createController(api)
  void controller.restoreBridge()
  api.events.on('agent.status.changed', controller.onDone)
  api.panels.handle('title.preference', input => controller.preference(input))
  api.panels.handle('title.status', () => controller.status())
  api.panels.handle('title.reset', () => controller.reset())
  api.panels.handle('title.start', input => controller.start(input.method))
  api.panels.handle('title.try', input => controller.tryTitle(input))
  api.panels.handle('title.chats', () => controller.chats())
  api.panels.handle('title.configure', (input) => controller.configure(input))
  api.panels.handle('title.suggest', () => controller.suggest())
  api.panels.handle('title.adopt', (input) => controller.adopt(input))
  api.panels.handle('title.cancel', () => controller.cancel())
}
