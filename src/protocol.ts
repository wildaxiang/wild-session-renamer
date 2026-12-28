import type { AutoKey, Options } from './automatic'
export type Suggestion = { id: string; revision: string; title: string; currentTitle: string; source: 'claude' | 'codex' }
export type Config = { enabled: boolean; targetChat: string; topicOnly?: boolean }
export type Adoption = { id: string; revision: string; title: string }
export type Snapshot = Config & Partial<Options> & { firstRun?: boolean; extended?: boolean; uiLanguage?: string; issue?: string; lastEvent?: string; busy: boolean; suggestion: Suggestion | null; notice: string }
export type Trial = { provider: 'claude' | 'codex'; styleText: string; language: string; customLanguage: string; length: string }

declare module 'orca' {
  interface PluginRequests {
    'title.preference': { input: { key: AutoKey | 'uiLanguage' | 'extended'; value: boolean | string }; output: Snapshot }
    'title.start': { input: { method: 'local' | 'smart' }; output: Snapshot }
    'title.status': { output: Snapshot }
    'title.reset': { output: Snapshot }
    'title.try': { input: Trial; output: { title: string | null; notice: string } }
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
