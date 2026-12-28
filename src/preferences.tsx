import { atom, Button, Collapsible, Input, plugin, read, Row, Select, set, Stack, Text, Textarea } from 'orca'
import type { AutoKey } from './automatic'
import type { Snapshot, Trial } from './protocol'
import { languages, type Locale, type Translate, type Key } from './i18n'
import { choices, defaults, formats, legacy, preview, lengthRange, validPreference } from '../skills/wild-session-renamer/scripts/styles.mjs'

type Style = typeof defaults
type Tool = Trial['provider']
type Setting = AutoKey | 'uiLanguage' | 'extended'
const more = atom(false)
const resetPrompt = atom(false)
const confirmAI = atom(false)
const selectTool = atom(false)
const testing = atom(false)
const result = atom<string | null>(null)
const edits = atom<Partial<Style>>({})
const saving = atom(0)
let sync: (status: Snapshot) => void
let showError: (message: Key | '') => void
let queue = Promise.resolve()
let revision = 0

export function initPreferences(update: typeof sync, error: typeof showError) {
  sync = update
  showError = error
}

function enqueue(write: () => Promise<Snapshot | undefined>) {
  set(saving, read(saving) + 1)
  queue = queue.then(async () => {
    const status = await write()
    if (status) { sync(status); showError('') }
  }).catch(() => showError('saveError')).finally(() => set(saving, read(saving) - 1))
  return queue
}

function clearTrial() {
  revision++
  set(result, null); set(selectTool, false); set(resetPrompt, false); set(confirmAI, false)
}

export function preference(key: Setting, value: string | boolean) {
  clearTrial()
  if (key === 'automatic') set(more, false)
  const text = key === 'styleText' || key === 'customLanguage' ? key : null
  if (text) {
    set(edits, { ...read(edits), [text]: value })
    if (!validPreference(text, value)) return
  }
  return enqueue(async () => {
    if (text && read(edits)[text] !== value) return
    const status = await plugin.request('title.preference', { key, value })
    if (text && read(edits)[text] === value) {
      const next = { ...read(edits) }; delete next[text]; set(edits, next)
    }
    return status
  })
}

export function welcome(t: Translate, locale: Locale) {
  const start = (method: 'smart' | 'local') => enqueue(() => plugin.request('title.start', { method }))
  return <Stack gap="md">
    <Text weight="semibold">{t('intro')}</Text>
    <Text size="sm">{t('scope')}</Text>
    <Text muted size="xs">{t('coverage')}</Text>
    <Text muted size="xs">{t('bridgeHelp')}</Text>
    <Text muted size="sm">{t('example') + preview({ ...defaults, method: 'smart' }, locale)}</Text>
    <Text muted size="sm">{t('consent')}</Text>
    <Button variant="solid" disabled={!!read(saving)} onPress={() => start('smart')}>{t('start')}</Button>
    <Button variant="ghost" disabled={!!read(saving)} onPress={() => start('local')}>{t('localStart')}</Button>
  </Stack>
}

function picker(t: Translate, key: 'method' | 'language' | 'template' | 'length' | 'provider' | 'uiLanguage', value: string, smart: boolean) {
  const keys = key === 'uiLanguage' ? ['host', ...languages] : Object.keys(choices[key])
  if (key === 'template' && Object.hasOwn(legacy, value)) keys.push(value)
  if (key === 'length' && value === 'auto') keys.push(value)
  const options = keys.filter(k => k !== 'free' || value === 'free').map(k => {
    const name = k === 'custom' ? (key === 'template' ? 'fixed' : 'other') : k === 'auto' && key === 'length' ? 'flexible' : k
    const label = k === 'claude' || k === 'codex' ? choices.provider[k] : languages.includes(k as Locale) ? choices.language[k as Locale] : t(name as Key)
    return { value: k === 'host' ? 'auto' : k, label }
  })
  return <Select label={t(key)} value={value} options={options} onChange={v => {
    if (key === 'method' && !smart && v === 'smart') { set(confirmAI, true); return }
    void preference(key, v)
  }} />
}

async function tryExample(p: Style, provider: Tool) {
  if (read(testing) || read(saving)) return
  const token = revision
  set(selectTool, false); set(testing, true); set(result, null)
  try {
    const { styleText, language, customLanguage, length } = p
    const response = await plugin.request('title.try', { provider, styleText, language, customLanguage, length }, { timeoutMs: 55000 })
    if (token === revision) set(result, response.title || '')
  } catch { if (token === revision) set(result, '') }
  finally { set(testing, false) }
}

function customStyle(t: Translate, p: Style) {
  const invalid = !validPreference('styleText', p.styleText)
  const blocked = invalid || !p.styleText.trim() || !!read(saving) || read(testing) ||
    (p.language === 'custom' && (!p.customLanguage.trim() || !validPreference('customLanguage', p.customLanguage)))
  const generated = read(result)
  return <Stack gap="xs">
    <Textarea label={t('styleText')} rows={3} maxLength={400} value={p.styleText} invalid={invalid}
      placeholder={t('hint')} onChange={v => { void preference('styleText', v) }} />
    <Text tone={invalid ? 'danger' : 'neutral'} muted={!invalid} size="xs">{t(invalid ? 'invalid' : 'styleHelp')}</Text>
    <Text muted size="xs">{t('trialContext')}</Text>
    <Text muted size="xs">{t('trialInfo')}</Text>
    {read(selectTool) ? <Stack gap="xs">
      <Select label={t('trialSource')} value="" placeholder={t('choose')} options={[{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]}
        disabled={blocked} onChange={v => { if (v === 'claude' || v === 'codex') void tryExample(p, v) }} />
      <Button size="sm" variant="ghost" onPress={() => set(selectTool, false)}>{t('cancel')}</Button>
    </Stack> : <Button size="sm" variant="outline" disabled={blocked} onPress={() => {
      if (p.provider === 'follow') set(selectTool, true)
      else void tryExample(p, p.provider as Tool)
    }}>{t(read(testing) ? 'testing' : 'try')}</Button>}
    {generated !== null ? <Text size="sm">{generated ? t('generated') + generated : t('trialFailed')}</Text> : null}
  </Stack>
}

function restore() {
  clearTrial()
  void enqueue(async () => {
    const updated = await plugin.request('title.reset')
    set(edits, {}); set(more, false)
    return updated
  })
}

function moreSettings(t: Translate, p: Style, status: Snapshot) {
  const smart = p.method === 'smart'
  const length = !smart || ['auto', 'custom'].includes(p.language) ? t('adaptive') :
    t(p.language === 'en' ? 'words' : 'chars').replace('{n}', lengthRange(p.language, p.length).join('–'))
  return <Collapsible title={t('more')} open={read(more)} onChange={open => { set(more, open); set(resetPrompt, false) }}>
    <Stack gap="sm">
      <Stack gap="xs">{picker(t, 'length', p.length, smart)}<Text muted size="xs">{length}</Text></Stack>
      {smart ? <Stack gap="xs">{picker(t, 'provider', p.provider, smart)}
        <Text muted size="xs">{p.provider === 'follow' ? t('routing') : t('cross').replace('{tool}', p.provider === 'claude' ? 'Claude' : 'Codex')}</Text></Stack> : null}
      {picker(t, 'uiLanguage', status.uiLanguage || 'auto', smart)}
      <Text muted size="xs">{t('greeting')}</Text>
      {status.extended ? <Stack gap="xs">
        <Text muted size="xs">{t('bridgeHelp')}</Text>
        {status.lastEvent ? <Text size="sm">{t(status.lastEvent as Key)}</Text> : null}
        <Button size="sm" variant="ghost" onPress={() => preference('extended', false)}>{t('limit')}</Button>
      </Stack> : null}
      {read(resetPrompt) ? <Stack gap="xs">
        <Text size="xs">{t('resetHelp')}</Text>
        <Row gap="xs" wrap><Button size="sm" onPress={restore}>{t('confirm')}</Button><Button variant="ghost" size="sm" onPress={() => set(resetPrompt, false)}>{t('cancel')}</Button></Row>
      </Stack> : <Button size="sm" variant="ghost" onPress={() => set(resetPrompt, true)}>{t('reset')}</Button>}
    </Stack>
  </Collapsible>
}

export function automaticPanel(status: Snapshot, t: Translate, locale: Locale) {
  const p = { ...defaults, ...status, ...read(edits) }
  const smart = p.method === 'smart'
  const languageMissing = !p.customLanguage.trim() || !validPreference('customLanguage', p.customLanguage)
  return <Stack gap="sm">
    <Stack gap="xs">
      {picker(t, 'method', read(confirmAI) ? 'smart' : p.method, smart)}
      {read(confirmAI) ? <Stack gap="xs">
        <Text size="xs">{t('consent')}</Text>
        {p.provider !== 'follow' ? <Text size="xs">{t('cross').replace('{tool}', p.provider === 'claude' ? 'Claude' : 'Codex')}</Text> : null}
        <Row gap="xs" wrap><Button size="sm" onPress={() => preference('method', 'smart')}>{t('confirmAI')}</Button>
          <Button size="sm" variant="ghost" onPress={() => set(confirmAI, false)}>{t('cancel')}</Button></Row>
      </Stack> : <Text muted size="xs">{t(smart ? 'smartHelp' : 'localHelp')}</Text>}
    </Stack>
    <Stack gap="xs">
      {picker(t, 'template', p.template, smart)}
      {p.template === 'format' ? <Stack gap="xs"><Select label={t('format')} value={p.format}
        options={Object.keys(formats).map(value => ({ value, label: t((`format${value[0].toUpperCase()}${value.slice(1)}`) as Key) }))}
        onChange={value => { void preference('format', value) }} /><Text muted size="xs">{t('formatHelp')}</Text></Stack> : null}
      {p.template === 'free' ? customStyle(t, p) : <Text muted size="xs">{t(!smart ? 'localExample' : p.language === 'custom' ? 'formatExample' : 'example') + preview(p, locale)}</Text>}
    </Stack>
    {smart ? picker(t, 'language', p.language, smart) : null}
    {smart && p.language === 'custom' ? <Stack gap="xs">
      <Input label={t('customLanguage')} placeholder="Español" maxLength={32} value={p.customLanguage} invalid={languageMissing} onChange={v => { void preference('customLanguage', v) }} />
      {languageMissing ? <Text size="xs" tone="danger">{t('langError')}</Text> : null}
    </Stack> : null}
    {moreSettings(t, p, status)}
    {read(saving) ? <Text size="xs" muted>{t('saving')}</Text> : null}
  </Stack>
}
