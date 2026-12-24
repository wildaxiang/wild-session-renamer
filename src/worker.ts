import type { OrcaWorkerApi } from 'orca/worker'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import type { Adoption, Config, Snapshot, Suggestion } from './protocol'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVATE = /密码|口令|密钥|验证码|身份证|手机号|隐私|私密|保密|机密|token|secret|password|api[ _-]?key|bearer|sk-[a-z0-9]{8,}|ghp-|https?:\/\/|[\w.+-]+@[\w.-]+|(?:\/Users\/|\/home\/|\/Volumes\/|~\/)[^\s]+|\d{6,}/i
const EXCLUDED = /[\p{C}<>`=$#{}\[\]|\\]/u
const MAX_OUTPUT = 1024 * 1024

type Row = { orcaSessionId: string; kind: string; agent: string; state?: string; title?: string; workspace?: string; updatedAt?: number; hostId?: string; worktreeId?: string }
type Entry = { kind: string; role?: string; text?: string }
type Cli = (args: string[], signal?: AbortSignal) => Promise<unknown>

// 不拼接 shell，不记录对话。按字节限流，最后统一解码，避免截断跨块的中文字符。
export const runCli: Cli = (args, signal) => new Promise((resolve, reject) => {
  const executable = process.env.ORCA_CLI_COMMAND || (process.platform === 'linux' ? 'orca-ide' : 'orca')
  const child = spawn(executable, [...args, '--json'], { stdio: ['ignore', 'pipe', 'ignore'], signal })
  const chunks: Buffer[] = []
  let bytes = 0, done = false
  const finish = (error?: Error, value?: unknown) => {
    if (done) return
    done = true
    clearTimeout(timer)
    if (error) reject(error)
    else resolve(value)
  }
  const timer = setTimeout(() => { child.kill(); finish(new Error('CLI 超时，结果未知')) }, 10000)
  child.stdout.on('data', (chunk: Buffer) => {
    if (done) return
    bytes += chunk.length
    if (bytes > MAX_OUTPUT) { child.kill(); finish(new Error('CLI 返回内容过长')); return }
    chunks.push(chunk)
  })
  child.on('error', () => finish(new Error('无法运行 Orca CLI')))
  child.on('close', (code) => {
    if (done) return
    if (code !== 0) return finish(new Error('Orca CLI 拒绝或未完成操作'))
    try {
      const response = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (response.ok !== true) throw new Error('Orca CLI 返回失败')
      finish(undefined, response.result)
    } catch { finish(new Error('Orca CLI 返回格式异常')) }
  })
})

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function eligibleChat(row: Row): boolean {
  return row?.kind === 'chat' && (row.agent === 'claude' || row.agent === 'codex') &&
    row.hostId === 'local' && typeof row.worktreeId === 'string' && !row.worktreeId.startsWith('folder:') &&
    row.worktreeId.includes('::/') && !!row.workspace && ID.test(row.orcaSessionId)
}

export function chatIdFromPane(paneKey: string): string | null {
  return new RegExp(`^structured-agent-session-(${ID.source.slice(1, -1)}):`).exec(paneKey)?.[1] ?? null
}

export function safeTitle(text: string): string | null {
  if (typeof text !== 'string') return null
  const title = text.trim().replace(/^[「“"']|[」”"']$/g, '').trim()
  return title.length >= 4 && title.length <= 36 && !PRIVATE.test(title) && !EXCLUDED.test(title) &&
    !/[\n\r/@\u2028\u2029]/.test(title) && !title.startsWith('-') ? title : null
}

export function recentConversation(entries: Entry[]): { role: string; text: string }[] {
  const messages = entries.filter((e) => e.kind === 'message' && (e.role === 'user' || e.role === 'assistant') &&
    typeof e.text === 'string' && e.text.trim()).map((e) => ({ role: e.role!, text: e.text!.trim() }))
  const recent = messages.slice(-10)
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

export function createController(api: OrcaWorkerApi, cli: Cli = runCli) {
  let serial = 0
  let active: AbortController | null = null
  let queued: string | null = null
  let pending: (Suggestion & { fingerprint: string; updatedAt?: number; rawTitle?: string; worktreeId?: string; topicOnly: boolean }) | null = null
  let notice = '选择目标并启用后，可以立即生成建议，也可以等待下一次回答。'
  let configQueue: Promise<unknown> = Promise.resolve()
  let configVersion = 0

  const config = async () => {
    const values = await api.settings.get()
    return { enabled: values.enabled === true, targetChat: typeof values.targetChat === 'string' ? values.targetChat : '', topicOnly: values.topicOnly === true }
  }
  const snapshot = async (): Promise<Snapshot> => {
    const settings = await config()
    const suggestion = settings.enabled && pending?.id === settings.targetChat && pending.topicOnly === settings.topicOnly ? {
      id: pending.id, revision: pending.revision, title: pending.title, currentTitle: pending.currentTitle, source: pending.source
    } : null
    return { ...settings, busy: !!active, suggestion, notice }
  }
  const publish = async () => { api.panels.post('title.changed', await snapshot()) }
  const cancel = () => {
    serial++
    queued = null
    active?.abort()
    active = null
    pending = null
  }
  // 仅用户点选列表时枚举聊天；自动事件和采用路径都按 ID 定向读取。
  const show = async (id: string, signal: AbortSignal): Promise<Row> => {
    const result = object(await cli(['agent', 'show', `orca_session_id:${id}`], signal))
    if (result.orcaSessionId !== id || result.kind !== 'chat' || !Array.isArray(result.places) || result.places.length !== 1) throw new Error('无法唯一定位聊天')
    const row = result.places[0] as Row
    if (!eligibleChat(row) || row.orcaSessionId !== id) throw new Error('无法确认本机聊天身份')
    return row
  }
  const inspect = async (id: string, signal: AbortSignal) => {
    const row = await show(id, signal)
    if (signal.aborted || row.state !== 'done' || (row.title && (PRIVATE.test(row.title) || EXCLUDED.test(row.title)))) throw new Error('无法核实目标标题或状态')
    const history = object(await cli(['agent', 'read', `orca_session_id:${id}`, '--limit', '100'], signal))
    if (history.orcaSessionId !== id || history.kind !== 'chat' || history.agent !== row.agent || history.state !== 'done' ||
      !Array.isArray(history.entries)) throw new Error('聊天历史不可用或尚未结束')
    const messages = recentConversation(history.entries as Entry[])
    if (!messages.length) throw new Error('未取得安全且完整的最近问答')
    const fingerprint = createHash('sha256').update(JSON.stringify(history.entries)).digest('hex')
    return { row, messages, fingerprint }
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
  const onDone = (event: { state: string; paneKey: string; terminalId?: string }) => {
    if (event.state !== 'done' || event.terminalId || !event.paneKey) return
    const id = chatIdFromPane(event.paneKey)
    if (id) void suggest(id).catch(() => {})
  }
  api.settings.onDidChange(({ key }) => {
    if (key === 'enabled' || key === 'targetChat' || key === 'topicOnly') {
      cancel()
      notice = '设置已变化，旧建议已清除。'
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
    notice = '正在本地核对指定聊天。'
    void publish()
    try {
      const { row, messages, fingerprint } = await inspect(id, active.signal)
      if (await stillAllowed(ticket, id, settings.topicOnly)) {
        if (pending?.id === id && pending.fingerprint === fingerprint && pending.rawTitle === row.title &&
            pending.updatedAt === row.updatedAt && pending.source === row.agent && pending.worktreeId === row.worktreeId && pending.topicOnly === settings.topicOnly) {
          notice = '聊天没有变化，保留上次建议。'
        } else {
          const title = localSuggestion(messages, row.title || '', settings.topicOnly)
          pending = title ? { id, revision: randomUUID(), title, currentTitle: row.title || '', rawTitle: row.title,
            source: row.agent as 'claude' | 'codex', fingerprint, updatedAt: row.updatedAt, worktreeId: row.worktreeId, topicOnly: settings.topicOnly } : null
          notice = title ? '请核对原标题和建议，确认后再采用。' : '没有适合的新建议，原标题不变。'
        }
      }
    } catch {
      if (ticket === serial) { pending = null; notice = '未取得完整、安全的问答。请检查聊天是否已回答、是否含敏感信息，或检查 CLI 权限。' }
    } finally { await finish(ticket) }
    return snapshot()
  }

  async function adopt(input: Adoption): Promise<Snapshot> {
    if (active || !pending) return snapshot()
    if (input?.id !== pending.id || input.revision !== pending.revision) {
      notice = '建议已更新，请重新核对后采用。'
      return snapshot()
    }
    const title = safeTitle(input.title)
    if (!title) { notice = '标题须为 4～36 字，且不能包含路径、链接或敏感线索。'; return snapshot() }
    const expected = pending
    const ticket = ++serial
    active = new AbortController()
    const signal = active.signal
    notice = '采用前正在复核设置、标题与聊天内容。'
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
      if (ticket === serial) notice = '已采用标题并读回确认。'
    } catch {
      if (ticket === serial) notice = submitted ? '写回结果未知，请在 Orca 核对标题。不会自动重试。' : '标题、设置或聊天已变化，或无法核实。旧建议作废，未改名。'
    } finally {
      if (ticket === serial) pending = null
      await finish(ticket)
    }
    return snapshot()
  }

  return {
    onDone, status: snapshot, suggest, adopt,
    async chats() {
      const result = object(await cli(['agent', 'list']))
      if (!Array.isArray(result.agents)) throw new Error('无法确认会话列表')
      return (result.agents as Row[]).filter(eligibleChat).slice(0, 30)
        .map(row => ({ id: row.orcaSessionId, title: row.title || '未命名会话', source: row.agent as 'claude' | 'codex' }))
    },
    async configure(input: Config): Promise<Snapshot> {
      const targetChat = typeof input?.targetChat === 'string' ? input.targetChat.trim() : ''
      if (typeof input?.enabled !== 'boolean' || (input.enabled && !ID.test(targetChat))) {
        notice = '请先选择聊天，或输入完整的 Orca 会话 UUID。'
        return snapshot()
      }
      cancel()
      const version = ++configVersion
      const write = async () => {
        await api.settings.set('enabled', false)
        if (version !== configVersion) return
        await api.settings.set('targetChat', ID.test(targetChat) ? targetChat : '')
        if (version !== configVersion) return
        if (typeof input.topicOnly === 'boolean') await api.settings.set('topicOnly', input.topicOnly)
        if (version !== configVersion) return
        if (input.enabled) await api.settings.set('enabled', true)
        notice = input.enabled ? '已启用；可立即生成建议，或等待下一次回答。' : '已关闭。已提交的改名无法撤回，请在 Orca 核对。'
      }
      const operation = configQueue.then(write)
      configQueue = operation.catch(() => {})
      await operation
      return snapshot()
    },
    async cancel(): Promise<Snapshot> {
      const wasBusy = !!active
      cancel()
      notice = wasBusy ? '已停止等待。已提交的改名无法撤回，请在 Orca 核对。' : '已取消，旧建议已清除。'
      await publish()
      return snapshot()
    }
  }
}

export default function activate(api: OrcaWorkerApi): void {
  const controller = createController(api)
  api.events.on('agent.status.changed', controller.onDone)
  api.panels.handle('title.status', () => controller.status())
  api.panels.handle('title.chats', () => controller.chats())
  api.panels.handle('title.configure', (input) => controller.configure(input))
  api.panels.handle('title.suggest', () => controller.suggest())
  api.panels.handle('title.adopt', (input) => controller.adopt(input))
  api.panels.handle('title.cancel', () => controller.cancel())
}
