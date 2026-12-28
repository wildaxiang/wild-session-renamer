import { defineCheck } from 'orca/testing'

export default defineCheck({
  welcome: { settings: { automatic: false }, locale: 'zh-CN' },
  welcomeZh: { settings: { automatic: false }, storage: { 'title-style': { uiLanguage: 'zh' } }, locale: 'zh-CN' },
  off: { settings: { automatic: false }, storage: { 'title-style': { method: 'local' } }, locale: 'en-US' },
  automatic: { settings: { automatic: true }, storage: { 'title-style': { uiLanguage: 'zh' } }, locale: 'zh-CN' },
  smart: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart', language: 'zh', uiLanguage: 'zh' } }, locale: 'zh-CN' },
  bracket: { requests: { 'title.status': { automatic: true, extended: true, method: 'smart', template: 'format', format: 'bracket', language: 'zh', uiLanguage: 'zh', targetChat: '', notice: '', enabled: false, busy: false, suggestion: null } } },
  custom: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart', language: 'custom', customLanguage: 'Español', template: 'free', styleText: '产品名在前，保留具体成果。', uiLanguage: 'zh' } }, locale: 'zh-CN' },
  legacy: { settings: { automatic: true, method: 'smart', template: 'custom' }, storage: { 'title-style': { pattern: '[{category}] {topic}', uiLanguage: 'zh' } }, locale: 'zh-CN' },
  english: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart' } }, locale: 'en-US' },
  traditional: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart', language: 'zh-Hant', uiLanguage: 'zh-Hant' } }, locale: 'zh-TW' },
  japanese: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart', uiLanguage: 'ja' } }, locale: 'ja-JP' },
  korean: { settings: { automatic: true }, storage: { 'title-style': { method: 'smart', uiLanguage: 'ko' } }, locale: 'ko-KR' }
})
