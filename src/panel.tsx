import { atom, Badge, Button, env, Heading, plugin, read, Row, set, Select, Stack, Switch, Text, Input, type PanelContext } from 'orca'
import type { Adoption, Config, Snapshot } from './protocol'
import { automaticPanel, preference, initPreferences, welcome } from './preferences'
import { localeFor, translate, type Key, type Translate } from './i18n'

const current = atom<Snapshot | null>(null)
const draft = atom('target-draft', '')
const error = atom<Key | ''>('')
const chats = atom<{ id: string; title: string; source: 'claude' | 'codex' }[]>([])
const titleDraft = atom('')
const manual = atom(false)
const single = atom(false)
const dismissed = atom('')

function sync(status: Snapshot) {
  const previous = read(current)
  if (previous?.issue !== status.issue) set(dismissed, '')
  if (!previous || previous.suggestion?.revision !== status.suggestion?.revision) set(titleDraft, status.suggestion?.title || '')
  if (!previous || read(draft) === previous.targetChat) set(draft, status.targetChat)
  set(current, status)
}

async function request(name: 'title.status' | 'title.configure' | 'title.suggest' | 'title.adopt' | 'title.cancel', input?: Config | Adoption) {
  try {
    sync(await plugin.request(name, input as never))
    set(error, '')
  } catch { set(error, name === 'title.adopt' ? 'uncertain' : 'storageError') }
}

export function setup(ctx: PanelContext): void {
  initPreferences(sync, message => set(error, message))
  ctx.subscriptions.push(plugin.on('title.changed', sync))
  void request('title.status')
}

async function loadChats() {
  try {
    const rows = await plugin.request('title.chats')
    set(chats, rows)
    set(error, rows.length ? '' : 'empty')
  } catch { set(error, 'readFailed') }
}

function manualPanel(status: Snapshot, t: Translate) {
  const target = read(draft)
  const proposedTitle = read(titleDraft)
  const options = read(chats).map(chat => ({ value: chat.id, label: `${chat.title === '未命名会话' ? t('untitled') : chat.title} · ${chat.source} · ${chat.id.slice(0, 8)}` }))
  const targetChanged = target !== status.targetChat
  const suggestion = status.suggestion
  return <Stack gap="xs">
    <Button variant="ghost" onPress={() => set(single, !read(single))}>{t(read(single) ? 'hide' : 'single')}</Button>
    {read(single) || status.enabled ? <Stack gap="xs">
      <Text muted size="sm">{t('singleHelp')}</Text>
      <Button variant="outline" onPress={() => { void loadChats() }}>{t('list')}</Button>
      {options.length ? <Select label={t('target')} value={target} placeholder={t('choose')} options={options} onChange={value => set(draft, value)} /> : null}
      {target && !options.some(option => option.value === target) ? <Text size="sm">ID: {target.slice(0, 8)}</Text> : null}
      <Button variant="ghost" onPress={() => set(manual, !read(manual))}>{t(read(manual) ? 'hideId' : 'enterId')}</Button>
      {read(manual) ? <Input label={t('id')} value={target} onChange={value => set(draft, value.trim())} /> : null}
      <Switch label={t('enable')} checked={status.enabled} onChange={enabled => { void request('title.configure', { enabled, targetChat: enabled ? target : status.targetChat }) }} />
      {status.enabled && targetChanged ? <Button variant="outline" onPress={() => { void request('title.configure', { enabled: true, targetChat: target }) }}>{t('switch')}</Button> : null}
      {status.enabled && !targetChanged ? <Switch label={t('topicOnly')} checked={!!status.topicOnly} onChange={topicOnly => { void request('title.configure', { enabled: true, targetChat: target, topicOnly }) }} /> : null}
      <Button disabled={!status.enabled || status.busy || targetChanged} onPress={() => { void request('title.suggest') }}>{t('suggest')}</Button>
      {suggestion ? <Stack gap="xs">
        <Text>{t('current') + (suggestion.currentTitle || t('untitled'))}</Text>
        <Text weight="semibold">{t('suggestion') + suggestion.title}</Text>
        <Input label={t('edit')} value={proposedTitle} maxLength={36} onChange={value => set(titleDraft, value)} />
        <Text muted size="xs">{t('replace')}</Text>
        <Button disabled={status.busy || targetChanged || !proposedTitle.trim()} onPress={() => { void request('title.adopt', { id: suggestion.id, revision: suggestion.revision, title: proposedTitle }) }}>{t('apply')}</Button>
      </Stack> : null}
      {suggestion || status.busy ? <Button variant="ghost" onPress={() => { void request('title.cancel') }}>{t('cancel')}</Button> : null}
    </Stack> : null}
  </Stack>
}

export default function Panel() {
  const status = read(current)
  const locale = localeFor(status?.uiLanguage, env.locale)
  const t = translate(locale)
  const failure = read(error)
  const issue = status?.automatic && status.issue && status.issue !== read(dismissed) ? status.issue : ''
  const warning = issue?.endsWith('Offline') ? t('offline').replace('{tool}', issue === 'claudeOffline' ? 'Claude' : 'Codex') : issue ? t(issue as Key) : ''
  const label = failure || issue ? 'attention' : status?.automatic ? (status.extended ? 'running' : 'partial') : status?.enabled ? 'manual' : 'off'
  return <Stack gap="md">
    <Row justify="between" align="center" wrap>
      <Heading level={2}>{t('title')}</Heading>
      {status && !status.firstRun ? <Badge tone={label === 'attention' ? 'warning' : label === 'running' ? 'success' : 'neutral'}>{t(label)}</Badge> : null}
    </Row>
    {!status ? <Text muted>{t('loading')}</Text> : status.firstRun ? welcome(t, locale) : <Stack gap="sm">
      <Stack gap="xs"><Switch label={t('toggle')} checked={status.automatic === true} onChange={value => { void preference('automatic', value) }} />
        <Text muted size="xs">{t('scope')}</Text>
        {status.extended ? <Text muted size="xs">{t('coverage')}</Text> : null}
        {status.automatic && !status.extended ? <Stack gap="xs">
          <Text size="xs">{t('scopeLimited')}</Text>
          {status.method === 'smart' ? <Text muted size="xs">{t('consent')}</Text> : null}
          <Button variant="outline" size="sm" onPress={() => preference('extended', true)}>{t('extend')}</Button>
        </Stack> : null}</Stack>
      {status.automatic ? automaticPanel(status, t, locale) : <Stack gap="xs">
        {status.method === 'smart' ? <Text size="xs">{t('consent')}</Text> : null}
        {manualPanel(status, t)}
      </Stack>}
    </Stack>}
    {status?.notice && !failure && !issue ? <Text muted size="xs">{t(status.notice as Key)}</Text> : null}
    {failure || warning ? <Stack gap="xs">
      <Text tone={failure ? 'danger' : 'warning'} size="sm">{failure ? t(failure) : warning}</Text>
      <Button variant="ghost" size="sm" onPress={() => { if (failure) set(error, ''); else set(dismissed, issue || '') }}>{t('close')}</Button>
    </Stack> : null}
  </Stack>
}
