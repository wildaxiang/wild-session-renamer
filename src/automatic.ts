import type { OrcaWorkerApi } from 'orca/worker'
import { decide, digest, styleKey } from '../skills/wild-session-renamer/scripts/naming.mjs'

import { defaults } from '../skills/wild-session-renamer/scripts/styles.mjs'

export type AutoKey = 'automatic' | keyof typeof defaults
export const automaticKeys: AutoKey[] = ['automatic', ...Object.keys(defaults) as (keyof typeof defaults)[]]
export type Options = { automatic: boolean } & Partial<typeof defaults>
type Message = { role: string; text: string }
type Evidence = { agent?: string; project?: string; title: string; revision: string; binding: string; limited: boolean; messages: Message[] }
type State = { binding: string; owned: string; last: string; locked: boolean; appliedStyle?: string }
type Start = { at: number; session?: string }
type Dependencies = {
  settings: () => Promise<Options>
  storage: OrcaWorkerApi['storage']
  inspect: (id: string, signal: AbortSignal) => Promise<Evidence>
  write: (id: string, title: string, binding: string, signal: AbortSignal, expectedTitle: string) => Promise<boolean>
  report: (notice: string) => void
  record?: (result: string) => void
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
  const starts = new Map<string, Promise<void>>()
  const startKey = (id: string) => `auto-start-${id}`
  const jobs = new Map<string, AbortController>()
  const queued = new Set<string>()
  let epoch = 0
  function reset() {
    epoch++
    for (const job of jobs.values()) job.abort()
    jobs.clear()
    starts.clear()
    queued.clear()
  }
  async function run(id: string, options: Options, signal: AbortSignal, session?: string) {
    const key = `auto-${id}`
    const saved = await deps.storage.get(key) as State | null
    if (signal.aborted) return
    const marker = saved ? null : await deps.storage.get(startKey(id)) as Start | null
    if (saved?.locked || !saved && !marker?.at) return
    if (marker && (Date.now() - marker.at > 30 * 60_000 || marker.at > Date.now() || marker.session && marker.session !== session)) {
      await deps.storage.delete(startKey(id)); return
    }
    if (!saved) await deps.storage.delete(startKey(id))
    if (signal.aborted) return
    const before = await readTurn(deps.inspect, id, signal)
    if (signal.aborted) return
    const users = before.messages.filter(m => m.role === 'user')
    if (!saved) {
      if (before.limited || users.length !== 1 || (before.title && before.title !== users[0].text)) {
        deps.record?.('protectedChat'); return
      }
    }
    const state: State = saved || { binding: before.binding, owned: digest(before.title), last: '', locked: false }
    if (state.binding !== before.binding || state.owned !== digest(before.title)) {
      await deps.storage.set(key, { ...state, locked: true })
      return
    }
    const last = digest(before.messages)
    if (state.last === last) return
    await deps.storage.set(key, { ...state, last })
    if (signal.aborted) return
    const appliedStyle = state.appliedStyle ?? (saved && before.title ? '' : undefined)
    let fallback = false, unchanged = false
    const title = await decide({ ...before, appliedStyle }, options, signal, deps.model,
      (_message: string, code?: string) => {
        if (code === 'fallback') fallback = true
        if (code === 'unchanged') unchanged = true
      }, false, (issue: string) => { if (!signal.aborted) deps.report(issue) })
    if (signal.aborted) return
    if (!title) {
      if (unchanged && !fallback) await deps.storage.set(key, { ...state, last, appliedStyle: styleKey(options) })
      deps.record?.('kept'); return
    }
    const fresh = await deps.inspect(id, signal)
    if (signal.aborted) return
    if (fresh.title !== before.title || fresh.binding !== before.binding) {
      await deps.storage.set(key, { ...state, last, locked: true })
      return
    }
    if (digest(fresh) !== digest(before) || digest(await deps.settings()) !== digest(options) || signal.aborted) return
    const ok = await deps.write(id, title, before.binding, signal, before.title).catch(() => false)
    if (signal.aborted) return
    await deps.storage.set(key, { ...state, last, owned: digest(title), appliedStyle: fallback ? '' : styleKey(options), locked: !ok })
    if (!ok) deps.report('writeFailed')
    else deps.record?.('updated')
  }
  async function event(id: string, phase: string, session?: string): Promise<void> {
    const version = epoch
    if (phase === 'working') {
      jobs.get(id)?.abort()
      queued.delete(id)
      const start = (async () => {
        if (!(await deps.settings()).automatic || await deps.storage.get(`auto-${id}`) || version !== epoch) return
        await deps.storage.set(startKey(id), { at: Date.now(), ...(session ? { session } : {}) })
      })()
      starts.set(id, start)
      try { await start } finally { if (starts.get(id) === start) starts.delete(id) }
      return
    }
    if (phase !== 'done') return
    await starts.get(id)
    const options = await deps.settings()
    if (version !== epoch || !options.automatic) return
    if (jobs.has(id)) { queued.add(id); return }
    const job = new AbortController()
    jobs.set(id, job)
    try { await run(id, options, job.signal, session) }
    catch (error) {
      if (!job.signal.aborted && !(error instanceof HistoryPending)) {
        if (!(error instanceof InspectionError)) deps.report('storageError')
        else if (error.message === 'readFailed') deps.report('readFailed')
        else if (['protectedChat','otherOwner','bridgeOwner'].includes(error.message)) deps.record?.(error.message)
      }
    } finally {
      if (jobs.get(id) === job) {
        jobs.delete(id)
        if (queued.delete(id)) await event(id, 'done', session)
      }
    }
  }
  return { event, reset }
}
