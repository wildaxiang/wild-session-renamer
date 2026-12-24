import { atom, Badge, Button, Heading, plugin, read, Row, set, Select, Stack, Switch, Text, Input, type PanelContext } from 'orca'
import type { Adoption, Config, Snapshot } from './protocol'

const current = atom<Snapshot | null>(null)
const draft = atom('target-draft', '')
const error = atom('')
const chats = atom<{ id: string; title: string; source: 'claude' | 'codex' }[]>([])
const titleDraft = atom('')
const manual = atom(false)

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
        <Heading level={2}>会话标题建议</Heading>
        <Badge tone={status?.enabled ? 'success' : 'neutral'}>{status?.enabled ? '已启用' : '已关闭'}</Badge>
      </Row>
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
      <Text muted size="sm">{status?.notice || '正在读取设置…'}</Text>
      {failure ? <Text tone="danger">{failure}</Text> : null}
    </Stack>
  )
}
