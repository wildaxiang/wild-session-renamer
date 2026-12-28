import { createAutomatic, HistoryPending, InspectionError, type Options } from './automatic'
import type { OrcaWorkerApi } from 'orca/worker'
import { terminalOf, terminalScope, renameTab, selector } from '../skills/wild-session-renamer/scripts/orca.mjs'
import { digest, generate } from '../skills/wild-session-renamer/scripts/naming.mjs'

type Binding = { workspaceId: string; paneKey: string }
type Terminal = NonNullable<Awaited<ReturnType<typeof terminalOf>>>
type Entry = { kind: string; role?: string; text?: string }
type Args = {
  cli: (args: string[], signal?: AbortSignal) => Promise<unknown>
  settings: () => Promise<Options & { extended: boolean }>
  storage: OrcaWorkerApi['storage']
  model: typeof generate
  owner: (agent: string) => string
  report: (message: string) => void
  record: (message: string) => void
}

// 无 Hook 时仅管理 Orca 窗口标签。存在原生 Hook 时不做第二次生成、也不把外部改名抢回来。
export function createTerminals(deps: Args) {
  const refs = new Map<string, Binding>()
  // 只保留有限的窗格定位信息。重复 done 不得提前删掉正在写前复核的绑定。
  const resolve = async (id: string, signal: AbortSignal): Promise<Terminal> => {
    const ref = refs.get(id)
    if (!ref || signal.aborted) throw new InspectionError('protectedChat')
    const run = (args: string[]) => deps.cli(args, signal)
    const term = await terminalOf(run, ref)
    if (!term) throw new InspectionError('protectedChat')
    if (term.state !== 'done') throw new HistoryPending()
    const owner = deps.owner(term.agent)
    if (owner !== 'plugin') throw new InspectionError(owner === 'bridge' ? 'bridgeOwner' : 'otherOwner')
    if (!await terminalScope(run, term)) throw new InspectionError('protectedChat')
    return term
  }
  const auto = createAutomatic({
    ...deps,
    settings: async () => { const value = await deps.settings(); return { ...value, automatic: value.automatic && value.extended } },
    async inspect(id, signal) {
      const t = await resolve(id, signal)
      const h = await deps.cli(['agent','read',`orca_session_id:${t.id}`,'--limit','100'], signal) as {
        orcaSessionId: string; kind: string; agent: string; state: string; limited: boolean; entries: Entry[]
      }
      if (h.orcaSessionId !== t.id || h.kind !== 'terminal' || h.agent !== t.agent || !Array.isArray(h.entries)) throw new InspectionError('protectedChat')
      const messages = h.entries.filter(e => e.kind === 'message' && ['user','assistant'].includes(e.role || '') && typeof e.text === 'string' && e.text.trim() &&
        !/^\s*<(?:command-|local-command-|system-reminder|task-notification)/u.test(e.text)).map(e => ({ role: e.role!, text: e.text!.trim() }))
      if (h.state !== 'done' || messages.at(-1)?.role !== 'assistant' || !messages.some(m => m.role === 'user')) throw new HistoryPending()
      return { agent: t.agent, project: t.project, binding: t.binding, title: t.title, messages, limited: h.limited !== false,
        revision: digest([t.id, h.entries]) }
    },
    async write(id, title, binding, signal, expectedTitle) {
      const term = await resolve(id, signal)
      if (term.binding !== binding || term.title !== expectedTitle) return false
      return renameTab((args: string[]) => deps.cli(args, signal), term, title, () => !signal.aborted && deps.owner(term.agent) === 'plugin')
    }
  })
  function event(ref: Binding, phase: string) {
    if (!selector(ref.workspaceId) || !/^[\w-]+:[\w-]+$/u.test(ref.paneKey)) return
    const key = `term-${digest([ref.workspaceId, ref.paneKey])}`
    refs.delete(key)
    if (refs.size >= 256) refs.delete(refs.keys().next().value!)
    refs.set(key, ref)
    return auto.event(key, phase)
  }
  return { event, reset() { auto.reset(); refs.clear() } }
}
