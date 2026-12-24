import type { OrcaWorkerApi } from 'orca/worker'
import { decide, digest } from '../skills/wild-session-renamer/scripts/naming.mjs'

import { defaults } from '../skills/wild-session-renamer/scripts/styles.mjs'

export type AutoKey = 'automatic' | keyof typeof defaults
export const automaticKeys: AutoKey[] = ['automatic', ...Object.keys(defaults) as (keyof typeof defaults)[]]
export type Options = { automatic: boolean } & Partial<typeof defaults>
type Message = { role: string; text: string }
type Evidence = { agent?: string; project?: string; title: string; revision: string; binding: string; limited: boolean; messages: Message[] }
type State = { binding: string; owned: string; last: string; locked: boolean }
type Dependencies = {
  settings: () => Promise<Options>
  storage: OrcaWorkerApi['storage']
  inspect: (id: string, signal: AbortSignal) => Promise<Evidence>
  write: (id: string, title: string, binding: string, signal: AbortSignal) => Promise<boolean>
  report: (notice: string) => void
  model?: typeof import('../skills/wild-session-renamer/scripts/naming.mjs').generate
}

export class HistoryPending extends Error {}
export class InspectionError extends Error {}

// 只在宿主尚未落盘时短暂等待读取，不重试模型或改名。
async function readTurn(inspect: Dependencies['inspect'], id: string, signal: AbortSignal): Promise<Evidence> {
  for (const delay of [0, 150, 450, 900]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (signal.aborted) break
    try { return await inspect(id, signal) }
    catch (error) { if (!(error instanceof HistoryPending)) throw error }
  }
  throw new HistoryPending()
}

// 不枚举历史。新聊天必须观察到工作事件和完整首轮；管理权绑定到助手、工作区与标题指纹。
export function createAutomatic(deps: Dependencies) {
  const started = new Set<string>()
  const jobs = new Map<string, AbortController>()
  const queued = new Set<string>()
  let epoch = 0
  function reset() {
    epoch++
    for (const job of jobs.values()) job.abort()
    jobs.clear()
    started.clear()
    queued.clear()
  }
  async function run(id: string, options: Options, signal: AbortSignal) {
    const key = `auto-${id}`
    const saved = await deps.storage.get(key) as State | null
    if (signal.aborted) return
    const first = started.delete(id)
    if (saved?.locked || (!saved && !first)) return
    const before = await readTurn(deps.inspect, id, signal)
    if (signal.aborted) return
    const users = before.messages.filter(m => m.role === 'user')
    if (!saved && (before.limited || users.length !== 1 || (before.title && before.title !== users[0].text))) {
      deps.report(before.limited || users.length !== 1 ? '未取得完整首轮，不接管已有聊天。' : '已有非首句标题，为保护手动命名已跳过。')
      return
    }
    const state: State = saved || { binding: before.binding, owned: digest(before.title), last: '', locked: false }
    if (state.binding !== before.binding || state.owned !== digest(before.title)) {
      await deps.storage.set(key, { ...state, locked: true })
      deps.report('检测到其他来源的改名，已停止管理这条聊天。')
      return
    }
    const last = digest(before.messages)
    if (state.last === last) return
    await deps.storage.set(key, { ...state, last })
    if (signal.aborted) return
    let fallback = ''
    const title = await decide(before, options, signal, deps.model, (message: string) => { fallback += message })
    if (signal.aborted) return
    if (!title) { deps.report(fallback + '本轮保留原标题。'); return }
    const fresh = await deps.inspect(id, signal)
    if (signal.aborted) return
    if (fresh.title !== before.title || fresh.binding !== before.binding) {
      await deps.storage.set(key, { ...state, last, locked: true })
      deps.report('标题或聊天归属已变化，已停止管理这条聊天。')
      return
    }
    if (digest(fresh) !== digest(before) || digest(await deps.settings()) !== digest(options) || signal.aborted) return
    const ok = await deps.write(id, title, before.binding, signal).catch(() => false)
    if (signal.aborted) return
    await deps.storage.set(key, { ...state, last, owned: digest(title), locked: !ok })
    deps.report(ok ? fallback + '已自动更新会话标题并读回确认。' : '写回未确认，已暂停这条聊天，请核对。')
  }
  async function event(id: string, phase: string): Promise<void> {
    const version = epoch
    const options = await deps.settings()
    if (version !== epoch || !options.automatic) return
    if (phase === 'working') {
      jobs.get(id)?.abort()
      queued.delete(id)
      started.delete(id)
      if (started.size >= 500) started.delete(started.values().next().value!)
      started.add(id)
      return
    }
    if (phase !== 'done') return
    if (jobs.has(id)) { queued.add(id); return }
    const job = new AbortController()
    jobs.set(id, job)
    try { await run(id, options, job.signal) }
    catch (error) {
      if (!job.signal.aborted) {
        if (error instanceof HistoryPending) deps.report('首轮或本轮回答尚未完整写入，已跳过。')
        else if (error instanceof InspectionError) deps.report(error.message)
        else deps.report('命名状态不可用，请检查插件设置和存储。')
      }
    } finally {
      if (jobs.get(id) === job) {
        jobs.delete(id)
        if (queued.delete(id)) await event(id, 'done')
      }
    }
  }
  return { event, reset }
}
