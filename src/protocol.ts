export type Suggestion = { id: string; title: string; currentTitle: string; source: 'claude' | 'codex' }
export type Snapshot = { enabled: boolean; targetChat: string; busy: boolean; suggestion: Suggestion | null; notice: string }
export {}
declare module 'orca' {
  interface PluginRequests {
    'title.status': { output: Snapshot }
    'title.chats': { output: { id: string; title: string; source: 'claude' | 'codex' }[] }
    'title.configure': { input: { enabled: boolean; targetChat: string }; output: Snapshot }
    'title.suggest': { output: Snapshot }
    'title.adopt': { input: { id: string; title: string }; output: Snapshot }
    'title.cancel': { output: Snapshot }
  }
  interface PluginPanelEvents {
    'title.changed': Snapshot
  }
}
