import { defineCheck } from 'orca/testing'

export default defineCheck({
  off: { settings: { automatic: false } },
  automatic: { settings: { automatic: true } },
  smart: { settings: { automatic: true, method: 'smart', language: 'zh' } },
  custom: { settings: { automatic: true, method: 'smart', language: 'custom', template: 'custom' } }
})
