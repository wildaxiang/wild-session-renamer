import type { OrcaWorkerApi } from 'orca/worker'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { Snapshot, Suggestion } from './protocol'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRIVATE = /密码|密钥|验证码|身份证|手机号|隐私|私密|保密|机密|token|secret|password|api[ _-]?key|bearer|https?:\/\/|[\w.+-]+@[\w.-]+|(?:\/Users\/|\/home\/|\/Volumes\/|~\/)[^\s]+|\b\d{6,}\b/i
const EXCLUDED = /[\p{C}<>`=$#{}\[\]|\\]/u
const MAX_OUTPUT = 256 * 1024

type Row = { orcaSessionId: string; kind: string; agent: string; state?: string; title?: string; workspace?: string; updatedAt?: number; hostId?: string; worktreeId?: string }
type Entry = { kind: string; role?: string; text?: string }
type Evidence = { row: Row; messages: { role: string; text: string }[]; fingerprint: string }
type Cli = (args: string[], signal?: AbortSignal) => Promise<unknown>

// 参数数组避免 shell 注入；stdin/stderr 不记录对话。CLI 超时只作为失败，不盲目重试写入。
export const runCli: Cli = (args, signal) => new Promise((resolve, reject) => {
  const executable = process.env.ORCA_CLI_COMMAND || 'orca'
  const child = spawn(executable, [...args, '--json'], { stdio: ['ignore', 'pipe', 'pipe'], signal })
  let stdout = '', stderr = '', done = false
  const finish = (error?: Error, value?: unknown) => {
    if (done) return
    done = true
    clearTimeout(timer)
    if (error) reject(error)
    else resolve(value)
  }
  const timer = setTimeout(() => { child.kill(); finish(new Error('CLI 超时，结果未知')) }, 10000)
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
    if (stdout.length > MAX_OUTPUT) { child.kill(); finish(new Error('CLI 返回内容过长')) }
  })
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString().slice(0, 256) })
  child.on('error', () => finish(new Error('无法运行 Orca CLI')))
  child.on('close', (code) => {
    if (done) return
    if (code !== 0) return finish(new Error('Orca CLI 拒绝或未完成操作'))
    try {
      const response = JSON.parse(stdout)
      if (response.ok !== true) throw new Error('Orca CLI 返回失败')
      finish(undefined, response.result)
    } catch { finish(new Error('Orca CLI 返回格式异常')) }
  })
})

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function eligibleChat(row: Row): boolean {
  // Bot/Home 位于 folder: 工作区；首版只验收本机 Git 工作区的原生聊天。
  return row.kind === 'chat' && (row.agent === 'claude' || row.agent === 'codex') &&
    row.hostId === 'local' && typeof row.worktreeId === 'string' && !row.worktreeId.startsWith('folder:') &&
    ID.test(row.orcaSessionId)
}

export function chatIdFromPane(paneKey: string): string | null {
  return new RegExp(`^structured-agent-session-(${ID.source.slice(1, -1)}):`).exec(paneKey)?.[1] ?? null
}

export function safeTitle(text: string): string | null {
  const title = text.trim().replace(/^[「“"']|[」”"']$/g, '')
  return title.length >= 4 && title.length <= 36 && !PRIVATE.test(title) && !EXCLUDED.test(title) &&
    !/[\n\r/@]/.test(title) ? title : null
}

export function recentConversation(entries: Entry[]): { role: string; text: string }[] {
  // 只取明确标为用户/助手的正文，不把工具输出、思考或元信息发到外部。
  const messages = entries.filter((e) => e.kind === 'message' && (e.role === 'user' || e.role === 'assistant') &&
    typeof e.text === 'string' && e.text.trim()).map((e) => ({ role: e.role!, text: e.text!.trim() }))
  const recent = messages.slice(-10)
  if (recent.length < 2 || recent.at(-1)?.role !== 'assistant' || !recent.some((e) => e.role === 'user')) return []
  if (recent.some((e) => e.text.length > 3000 || PRIVATE.test(e.text))) return []
  return recent
}

export function localSuggestion(messages: { role: string; text: string }[], currentTitle: string): string | null {
  const last = messages.filter((e) => e.role === 'user').at(-1)?.text || ''
  if (/^(你好|您好|hi|hello|好的|继续|谢谢|收到|是的|可以)[!！。.\s]*$/i.test(last)) return null
  // 仅处理能从首句确定主题的短请求；不猜测长句中被删去部分的含义。
  const phrase = last.split(/[。！？!?\n，,；;]/)[0].trim()
    .replace(/^(?:请(?:你)?(?:帮我)?|帮我|能否|可以(?:帮我)?)(?:\s*)/u, '')
    .replace(/^(?:把|将|就)\s*/u, '').trim()
  const title = safeTitle(phrase)
  return title && title !== currentTitle ? title : null
}

export function createController(api: OrcaWorkerApi, cli: Cli = runCli) {
  let serial = 0
  let busy = false
  let pending: (Suggestion & { fingerprint: string; updatedAt?: number; rawTitle?: string }) | null = null
  let notice = '默认关闭；仅按需读取指定会话，建议由用户手动采用。'
  let active: AbortController | null = null
  let lastChecked: { id: string; fingerprint: string; updatedAt?: number; title: string } | null = null
  let configQueue: Promise<unknown> = Promise.resolve()
  let configVersion = 0

  const config = async () => {
    const values = await api.settings.get()
    return { enabled: values.enabled === true, targetChat: typeof values.targetChat === 'string' ? values.targetChat : '' }
  }
  const snapshot = async (): Promise<Snapshot> => {
    const settings = await config()
    return { ...settings, busy, suggestion: settings.enabled && pending ? {
      id: pending.id, title: pending.title, currentTitle: pending.currentTitle, source: pending.source
    } : null, notice }
  }
  const publish = async () => { api.panels.post('title.changed', await snapshot()) }
  const cancel = () => {
    serial++
    active?.abort()
    active = null
    pending = null
    lastChecked = null
    busy = false
  }
  const list = async (signal?: AbortSignal): Promise<Row[]> => {
    const result = object(await cli(['agent', 'list'], signal))
    if (!Array.isArray(result.agents)) throw new Error('无法确认会话列表')
    return result.agents as Row[]
  }
  const inspect = async (id: string, signal?: AbortSignal): Promise<Evidence> => {
    const row = (await list(signal)).find((item) => item.orcaSessionId === id && eligibleChat(item))
    if (!row || (row.title && (PRIVATE.test(row.title) || EXCLUDED.test(row.title))) || !row.workspace || row.state !== 'done') {
      throw new Error('目标并非可确认且已回答的原生 Claude/Codex 聊天')
    }
    const history = object(await cli(['agent', 'read', `orca_session_id:${id}`, '--limit', '100'], signal))
    if (history.kind !== 'chat' || history.agent !== row.agent || history.state !== 'done' ||
      !Array.isArray(history.entries)) throw new Error('聊天历史不可用或尚未结束')
    const messages = recentConversation(history.entries as Entry[])
    if (!messages.length) throw new Error('未取得安全且完整的最近问答')
    const fingerprint = createHash('sha256').update(JSON.stringify(history.entries)).digest('hex')
    return { row, messages, fingerprint }
  }
  const stillAllowed = async (ticket: number, id: string): Promise<boolean> => {
    const settings = await config()
    return ticket === serial && settings.enabled && settings.targetChat === id
  }
  const onDone = (event: { state: string; paneKey: string; terminalId?: string }) => {
    if (event.state !== 'done' || event.terminalId || !event.paneKey) return
    const id = chatIdFromPane(event.paneKey)
    if (!id || busy) return
    void config().then((settings) => {
      if (settings.enabled && settings.targetChat === id && !busy) void controller.suggest()
    }).catch(() => {})
  }
  api.settings.onDidChange(({ key }) => {
    if (key === 'enabled' || key === 'targetChat') {
      cancel()
      notice = '设置已变化，旧建议已清除。'
      void publish()
    }
  })
  const controller = {
    onDone,
    status: snapshot,
    async chats() {
      const rows = await list()
      return rows.filter(eligibleChat)
        .slice(0, 30).map((row) => ({ id: row.orcaSessionId, title: row.title || '未命名会话', source: row.agent as 'claude' | 'codex' }))
    },
    async configure(input: { enabled: boolean; targetChat: string }): Promise<Snapshot> {
      const targetChat = typeof input?.targetChat === 'string' ? input.targetChat.trim() : ''
      if (typeof input?.enabled !== 'boolean' || (input.enabled && !ID.test(targetChat)) ||
        (!input.enabled && targetChat && !ID.test(targetChat))) {
        notice = '请输入完整的 Orca 会话 UUID，或关闭开关后留空。'
        return snapshot()
      }
      cancel()
      const version = ++configVersion
      const write = async () => {
        await api.settings.set('enabled', false)
        if (version !== configVersion) return
        await api.settings.set('targetChat', targetChat)
        if (version !== configVersion) return
        await api.settings.set('enabled', input.enabled)
        notice = input.enabled ? '已启用；仅目标聊天回答结束时读取正文生成本地建议，不自动改名。' : '已关闭；旧建议和未完成请求已取消。'
      }
      const operation = configQueue.then(write)
      configQueue = operation.catch(() => {})
      await operation
      return snapshot()
    },
    async cancel(): Promise<Snapshot> { cancel(); notice = '已取消；旧建议已清除。'; return snapshot() },
    async suggest(): Promise<Snapshot> {
      if (busy) return snapshot()
      const settings = await config()
      if (!settings.enabled || !ID.test(settings.targetChat)) {
        notice = '先启用并指定一条原生聊天。'; return snapshot()
      }
      const ticket = ++serial
      busy = true
      active = new AbortController()
      notice = '正在本地读取并核对指定聊天。'
      void publish()
      try {
        const evidence = await inspect(settings.targetChat, active.signal)
        if (!await stillAllowed(ticket, settings.targetChat)) return snapshot()
        if (pending?.id === settings.targetChat && pending.fingerprint === evidence.fingerprint &&
          pending.rawTitle === evidence.row.title && pending.updatedAt === evidence.row.updatedAt) {
          notice = '聊天没有变化，保留上次建议。'
          return snapshot()
        }
        pending = null
        if (lastChecked?.id === settings.targetChat && lastChecked.fingerprint === evidence.fingerprint &&
          lastChecked.title === (evidence.row.title || '') && lastChecked.updatedAt === evidence.row.updatedAt) {
          notice = '聊天没有变化，保留上次检查结果。'
          return snapshot()
        }
        lastChecked = { id: settings.targetChat, fingerprint: evidence.fingerprint, title: evidence.row.title || '', updatedAt: evidence.row.updatedAt }
        const title = localSuggestion(evidence.messages, evidence.row.title || '')
        if (!title) notice = '没有适合的本地建议；原标题不变。'
        else {
          pending = { id: settings.targetChat, title, currentTitle: evidence.row.title || '', rawTitle: evidence.row.title,
            source: evidence.row.agent as 'claude' | 'codex', fingerprint: evidence.fingerprint,
            updatedAt: evidence.row.updatedAt }
          notice = '本地截取最近用户话题；未调用模型，也未向外部发送对话。'
        }
      } catch {
        if (ticket === serial) notice = '读取或核对失败；没有改名。请确认会话类型、权限与历史状态。'
      } finally {
        if (ticket === serial) { busy = false; active = null; await publish() }
      }
      return snapshot()
    },
    async adopt(input: { id: string; title: string }): Promise<Snapshot> {
      if (busy || !pending || input?.id !== pending.id) return snapshot()
      const title = safeTitle(input.title || '')
      if (!title) { notice = '标题须为 4～36 字，且不能包含路径、链接或敏感线索。'; return snapshot() }
      const expected = pending
      const ticket = ++serial
      busy = true
      active = new AbortController()
      notice = '采用前正在复核设置、标题与聊天内容。'
      void publish()
      try {
        if (!await stillAllowed(ticket, expected.id)) return snapshot()
        const fresh = await inspect(expected.id, active.signal)
        if (fresh.row.title !== expected.rawTitle || fresh.row.agent !== expected.source ||
          fresh.row.updatedAt !== expected.updatedAt || fresh.fingerprint !== expected.fingerprint) {
          pending = null
          notice = '标题或聊天已变化，旧建议作废。'
          return snapshot()
        }
        if (!await stillAllowed(ticket, expected.id)) return snapshot()
        // CLI 没有 compare-and-set；检查与写回间外部改名不能原子消除，明确列为边界。
        const result = object(await cli(['chat', 'rename', '--session', expected.id, '--name', title], active.signal))
        pending = null
        lastChecked = null
        notice = result.applied === true ? '已采用标题。' : '写回未获确认；请在 Orca 核对标题。'
      } catch {
        if (ticket === serial) notice = '写回失败或结果未知；请在 Orca 核对标题，不会自动重试。'
      } finally {
        if (ticket === serial) { busy = false; active = null; await publish() }
      }
      return snapshot()
    }
  }
  return controller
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
