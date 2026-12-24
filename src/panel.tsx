import { atom, Badge, Button, Heading, plugin, read, Row, set, Select, Stack, Switch, Text, Input, type PanelContext } from 'orca'
import type { Adoption, Config, Snapshot } from './protocol'
import type { AutoKey } from './automatic'
import { choices, defaults, variables, preview, validPreference } from '../skills/wild-session-renamer/scripts/styles.mjs'

const current = atom<Snapshot | null>(null)
const draft = atom('target-draft', '')
const error = atom('')
const chats = atom<{ id: string; title: string; source: 'claude' | 'codex' }[]>([])
const titleDraft = atom('')
const manual = atom(false)
const single = atom(false)

const advanced = atom(false)
type CustomKey = 'pattern' | 'customLanguage' | 'guidance'
const edits = atom<Partial<Record<CustomKey, string>>>({})
let queue = Promise.resolve()
function preference(key: AutoKey, value: string | boolean) {
  queue = queue.then(async () => {
    const updated = await plugin.request('title.preference', { key, value })
    sync(updated)
    const draft = { ...read(edits) }
    if (draft[key as CustomKey] === value) { delete draft[key as CustomKey]; set(edits, draft) }
    set(error, '')
  }).catch(() => { set(error, '设置未保存，请检查输入后重试。') })
  return queue
}

function pick(key: keyof typeof choices, label: string, value: string) {
  const options = Object.entries(choices[key]).map(([value, label]) => ({ value, label }))
  return <Select label={label} options={options} value={value} onChange={v => { void preference(key, v) }} />
}

function customInput(key: CustomKey, label: string, value: string, placeholder: string, maxLength: number) {
  const valid = validPreference(key, value) && (key !== 'customLanguage' || !!value.trim())
  const dirty = read(edits)[key] !== undefined
  return <Stack gap="xs">
    <Input label={label} value={value} placeholder={placeholder} maxLength={maxLength} invalid={!valid}
      onChange={v => set(edits, { ...read(edits), [key]: v })}
      onSubmit={v => { if (validPreference(key, v) && (key !== 'customLanguage' || v.trim())) void preference(key, v) }} />
    {!valid ? <Text size="xs" tone="danger">{key === 'pattern' ? '请保留对象、核心事项、主题或成果，检查变量名与分隔符。' : '请填写有效内容，避免敏感信息。'}</Text> : null}
    {dirty ? <Row gap="sm"><Button size="sm" disabled={!valid} onPress={() => { void preference(key, value) }}>{`保存${label}`}</Button>
      <Button variant="ghost" size="sm" onPress={() => { const next = { ...read(edits) }; delete next[key]; set(edits, next) }}>放弃编辑</Button></Row> : null}
  </Stack>
}

function automaticPanel(status: Snapshot) {
  const p = { ...defaults, ...status, ...read(edits) }
  const smart = p.method === 'smart'
  const routed = p.provider === 'follow' ? 'Claude 聊天使用 Claude，Codex 聊天使用 Codex' : `所有聊天统一交给 ${p.provider === 'claude' ? 'Claude' : 'Codex'}`
  const example = p.template === 'custom' && !validPreference('pattern', p.pattern) ? '请检查模板' : preview(p)
  return <Stack gap="sm">
    {pick('method', '命名方式', p.method)}
    <Text muted size="xs">{smart ? `${routed}。模型不可用时只回退到本地规则。` : '当前不调用模型。选择智能概括会将标题、目标、命名要求和最近最多 5 轮问答片段发送给所选模型，可能产生费用。'}</Text>
    {smart ? <Stack gap="sm">
      {pick('provider', '模型来源', p.provider)}
      <Text muted size="xs">使用相应 CLI 的配置，可能消耗额度。固定来源会跨工具发送问答片段。</Text>
      {pick('language', '标题语言', p.language)}
      {p.language === 'custom' ? customInput('customLanguage', '自定义语言', p.customLanguage, '例如：Español', 32) : null}
    </Stack> : null}
    {pick('template', '标题模板', p.template)}
    {p.template === 'custom' ? <Stack gap="xs">
      {customInput('pattern', '自定义模板', p.pattern, defaults.pattern, 100)}
      <Row wrap gap="xs">{Object.entries(variables).map(([key, label]) => <Button key={key} size="sm" variant="outline"
        onPress={() => set(edits, { ...read(edits), pattern: p.pattern + `{${key}}` })}>{label}</Button>)}</Row>
      <Text muted size="xs">点击变量追加到末尾。项目会显示工作区名称，日期为本地月日。</Text>
    </Stack> : null}
    {pick('length', '标题长度', p.length)}
    <Stack gap="xs"><Text muted size="xs">效果预览 · 示例数据，不调用模型</Text><Text weight="semibold">{example || '未取得可用字段'}</Text></Stack>
    {smart ? <Stack gap="xs"><Button variant="ghost" onPress={() => set(advanced, !read(advanced))}>{read(advanced) ? '收起高级设置' : '高级设置'}</Button>
      {read(advanced) ? customInput('guidance', '命名要求', p.guidance, '例如：保留产品名，突出实际解决的问题', 240) : null}</Stack> : null}
    {Object.keys(read(edits)).length ? <Text muted size="xs">有未保存的编辑，自动命名仍使用已保存的设置。</Text> : null}
  </Stack>
}

function sync(status: Snapshot) {
  const previous = read(current)
  if (!previous || previous.suggestion?.revision !== status.suggestion?.revision) {
    set(titleDraft, status.suggestion?.title || '')
  }
  if (!previous || read(draft) === previous.targetChat) set(draft, status.targetChat)
  set(current, status)
}

async function request(name: 'title.status' | 'title.configure' | 'title.suggest' | 'title.adopt' | 'title.cancel', input?: Config | Adoption) {
  try {
    const result = await plugin.request(name, input as never)
    sync(result)
    set(error, '')
  } catch {
    set(error, '操作未完成；若刚刚采用过，请先在 Orca 核对标题。')
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('title.changed', sync))
  void request('title.status')
}

async function loadChats() {
  try {
    const rows = await plugin.request('title.chats')
    set(chats, rows)
    set(error, rows.length ? '' : '没有找到本机 Git 项目中的原生聊天。请先打开一条 Claude 或 Codex 聊天。')
  } catch { set(error, '无法列出聊天，请检查 Orca CLI 是否可用。') }
}

export default function Panel() {
  const status = read(current)
  const target = read(draft)
  const proposedTitle = read(titleDraft)
  const failure = read(error)
  const options = read(chats).map(chat => ({ value: chat.id, label: `${chat.title} · ${chat.source} · ${chat.id.slice(0, 8)}` }))
  const targetChanged = target !== (status?.targetChat ?? '')
  const suggestion = status?.suggestion
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>会话自动命名</Heading>
        <Badge tone={status?.automatic ? 'success' : 'neutral'}>{status?.automatic ? '自动' : status?.enabled ? '手动' : '已关闭'}</Badge>
      </Row>
      <Switch label="自动命名新聊天" checked={!!status?.automatic} onChange={value => { void preference('automatic', value) }} />
      <Text muted size="sm">本机 Git 项目中的 Claude / Codex 原生聊天。回答后按需更新，检测到手动改名后停止。</Text>
      {status?.automatic ? automaticPanel(status) : <Stack gap="xs">
        <Button variant="ghost" onPress={() => set(single, !read(single))}>{read(single) ? '收起单条建议' : '只想手动处理一条聊天？'}</Button>
        {read(single) || status?.enabled ? <Stack gap="xs">
          <Text muted size="sm">选择本机 Git 项目中的一条原生 Claude / Codex 聊天。回答结束后自动拟题，只有点击采用才改名。</Text>
          <Button variant="outline" onPress={() => { void loadChats() }}>选择本机聊天</Button>
          {options.length ? <Select label="目标聊天" value={target} placeholder="选择一条原生聊天" options={options} onChange={(value) => set(draft, value)} /> : null}
          {target && !options.some(option => option.value === target) ? <Text size="sm">目标 ID：{target.slice(0, 8)}</Text> : null}
          <Button variant="ghost" onPress={() => set(manual, !read(manual))}>{read(manual) ? '收起手动输入' : '手动输入 ID'}</Button>
          {read(manual) ? <Input label="Orca 会话 UUID" value={target} onChange={(value) => set(draft, value.trim())} /> : null}
          <Switch label="启用标题建议" checked={status?.enabled ?? false} onChange={(enabled) => { void request('title.configure', { enabled, targetChat: enabled ? target : status?.targetChat || '' }) }} />
          {status?.enabled && targetChanged ? <Button variant="outline" onPress={() => { void request('title.configure', { enabled: true, targetChat: target }) }}>切换到所选聊天</Button> : null}
          {status?.enabled && !targetChanged ? <Stack gap="xs">
            <Switch label="只保留主题" checked={!!status.topicOnly} onChange={(topicOnly) => { void request('title.configure', { enabled: true, targetChat: target, topicOnly }) }} />
            <Text muted size="xs">示例：{status.topicOnly ? '登录页布局' : '检查登录页布局'}。切换风格会清除旧建议，请重新生成。</Text>
          </Stack> : null}
          <Button disabled={!status?.enabled || status.busy || targetChanged} onPress={() => { void request('title.suggest') }}>生成本地建议</Button>
          {suggestion ? <Stack gap="xs">
            <Text>当前标题：{suggestion.currentTitle || '未命名会话'}</Text>
            <Text weight="semibold">建议标题：{suggestion.title}</Text>
            <Input label="采用前可调整标题" value={proposedTitle} maxLength={36} onChange={(value) => set(titleDraft, value)} />
            <Text muted size="xs">将替换上方原标题，包括手动标题。请先检查是否包含私人信息。</Text>
            <Button disabled={status.busy || targetChanged || !proposedTitle.trim()} onPress={() => { void request('title.adopt', { id: suggestion.id, revision: suggestion.revision, title: proposedTitle }) }}>采用标题</Button>
          </Stack> : null}
          {suggestion || status?.busy ? <Button variant="ghost" onPress={() => { void request('title.cancel') }}>取消</Button> : null}
        </Stack> : null}
      </Stack>}
      <Text muted size="sm">{status?.notice || '正在读取设置…'}</Text>
      {failure ? <Text tone="danger">{failure}</Text> : null}
    </Stack>
  )
}
