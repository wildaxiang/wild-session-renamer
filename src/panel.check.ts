import { defineCheck } from 'orca/testing'

export default defineCheck({
  off: { settings: { enabled: false, targetChat: '' } },
  enabled: { settings: { enabled: true, targetChat: '2124d66f-aee1-4268-bfa8-4be8ccd3914e' } }
})
