import { atom, Badge, Button, Heading, plugin, read, Row, set, Select, Stack, Switch, Text, Input, type PanelContext } from 'orca'
import type { Snapshot } from './protocol'

const current = atom<Snapshot | null>(null)
const draft = atom('target-draft', '')
const error = atom('')
const chats = atom<{ id: string; title: string; source: 'claude' | 'codex' }[]>([])
const titleDraft = atom('')

async function request(name: 'title.status' | 'title.configure' | 'title.suggest' | 'title.adopt' | 'title.cancel', input?: { enabled: boolean; targetChat: string } | { id: string; title: string }) {
  try {
    const result = await plugin.request(name, input as never)
    set(current, result)
    set(error, '')
  } catch {
    set(error, '操作未完成，请重试；若刚刚采用过，请先在 Orca 核对标题。')
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('title.changed', (status) => {
    set(current, status)
    if (status.suggestion) set(titleDraft, status.suggestion.title)
    else set(titleDraft, '')
  }))
  void plugin.request('title.status').then((status) => {
    set(current, status); set(draft, status.targetChat); set(titleDraft, status.suggestion?.title || '')
  })
    .catch(() => set(error, '无法读取插件状态。'))
}

export default function Panel() {
  const status = read(current)
  const target = read(draft)
  const proposedTitle = read(titleDraft)
  const failure = read(error)
  const options = read(chats).map((chat) => ({ value: chat.id, label: `${chat.title} · ${chat.source}` }))
  const targetChanged = target !== (status?.targetChat ?? '')
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>会话标题建议</Heading>
        <Badge tone={status?.enabled ? 'success' : 'neutral'}>{status?.enabled ? '按需启用' : '已关闭'}</Badge>
      </Row>
      <Text muted size="sm">只处理本机 Git 项目中指定的 Orca 原生 Claude / Codex 聊天，不处理 Bot/Home。默认关闭；启用后回答结束时本地生成建议，仍须点击采用才改名。</Text>
      <Button variant="outline" onPress={() => { void plugin.request('title.chats').then((rows) => { set(chats, rows); set(error, '') }).catch(() => set(error, '无法列出本机聊天，可手动填入 UUID。')) }}>选择本机聊天</Button>
      {options.length ? <Select label="目标聊天" value={target} placeholder="选择一条原生聊天" options={options} onChange={(value) => set(draft, value)} /> : null}
      <Input label="Orca 会话 UUID（可手动填入）" value={target} placeholder="选择列表或输入 UUID" onChange={(value) => set(draft, value)} />
      <Switch label="启用按需建议" checked={status?.enabled ?? false} onChange={(enabled) => { void request('title.configure', { enabled, targetChat: target }) }} />
      <Row gap="xs">
        <Button variant="outline" disabled={status?.busy} onPress={() => { void request('title.configure', { enabled: status?.enabled ?? false, targetChat: target }) }}>保存目标</Button>
        <Button disabled={!status?.enabled || status.busy || targetChanged} onPress={() => { void request('title.suggest') }}>生成本地建议</Button>
      </Row>
      {targetChanged ? <Text tone="warning" size="xs">目标尚未保存；先保存后再生成建议。</Text> : null}
      <Text muted size="xs">建议仅截取最新用户话题，不调用模型；不发送对话给外部服务。不适合保密内容或含个人信息的聊天。</Text>
      {status?.suggestion ? <Stack gap="xs">
        <Text>当前标题：{status.suggestion.currentTitle}</Text>
        <Text weight="semibold">建议标题：{status.suggestion.title}</Text>
        <Input label="采用前可调整标题" value={proposedTitle} maxLength={36} onChange={(value) => set(titleDraft, value)} />
        <Text muted size="xs">来源：{status.suggestion.source} 原生聊天。点击采用前请核对；未知来源的手动标题不会自动覆盖。</Text>
        <Row gap="xs">
          <Button disabled={status.busy || targetChanged || !proposedTitle.trim()} onPress={() => { void request('title.adopt', { id: status.suggestion!.id, title: proposedTitle }) }}>采用标题</Button>
          <Button variant="ghost" onPress={() => { void request('title.cancel') }}>取消</Button>
        </Row>
      </Stack> : null}
      <Text muted size="sm">{status?.notice || '正在读取设置…'}</Text>
      {failure ? <Text tone="danger">{failure}</Text> : null}
    </Stack>
  )
}
