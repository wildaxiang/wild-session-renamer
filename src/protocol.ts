import type { AutoKey, Options } from './automatic'
export type Suggestion = { id: string; revision: string; title: string; currentTitle: string; source: 'claude' | 'codex' }
export type Config = { enabled: boolean; targetChat: string; topicOnly?: boolean }
export type Adoption = { id: string; revision: string; title: string }
export type Snapshot = Config & Partial<Options> & { busy: boolean; suggestion: Suggestion | null; notice: string }

declare module 'orca' {
  interface PluginRequests {
    'title.preference': { input: { key: AutoKey; value: boolean | string }; output: Snapshot }
    'title.status': { output: Snapshot }
    'title.chats': { output: { id: string; title: string; source: 'claude' | 'codex' }[] }
    'title.configure': { input: Config; output: Snapshot }
    'title.suggest': { output: Snapshot }
    'title.adopt': { input: Adoption; output: Snapshot }
    'title.cancel': { output: Snapshot }
  }
  interface PluginPanelEvents {
    'title.changed': Snapshot
  }
}
