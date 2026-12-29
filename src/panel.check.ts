import { defineCheck } from 'orca/testing'
import type { Snapshot } from './protocol'

// 仅渲染示例快照，不从模拟宿主向真实终端发布偏好。
function scene(values: Partial<Snapshot>) {
  const status: Snapshot = { automatic: true, enabled: false, targetChat: '', busy: false, suggestion: null,
    notice: '', method: 'smart', uiLanguage: 'zh', ...values }
  return { requests: { 'title.status': status } }
}

export default defineCheck({
  welcome: scene({ automatic: false, firstRun: true, uiLanguage: 'en' }),
  welcomeZh: scene({ automatic: false, firstRun: true }),
  off: scene({ automatic: false, method: 'local', uiLanguage: 'en' }),
  automatic: scene({ method: 'local' }),
  smart: scene({ language: 'zh' }),
  bracket: scene({ template: 'format', format: 'bracket', language: 'zh' }),
  custom: scene({ language: 'custom', customLanguage: 'Español', template: 'free', styleText: '产品名在前，保留具体成果。' }),
  legacy: scene({ template: 'custom', pattern: '[{category}] {topic}' }),
  english: scene({ uiLanguage: 'en' }),
  traditional: scene({ language: 'zh-Hant', uiLanguage: 'zh-Hant' }),
  japanese: scene({ uiLanguage: 'ja' }),
  korean: scene({ uiLanguage: 'ko' })
})
