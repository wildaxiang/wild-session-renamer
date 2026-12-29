import { homedir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { executable } from './cli.mjs';
import { preferences } from './styles.mjs';
import { digest, uuid } from './naming.mjs';

export const version = '0.7.5';
// 仅同协议版本互通，补丁更新不要求重新安装 Hook。
const protocol = 1;
export const selector = id => typeof id !== 'string' ? null : id.startsWith('folder:') && uuid.test(id.slice(7)) ? id :
  /^[^:\s]+::\/[^\r\n]+$/u.test(id) ? `id:${id}` : null;

// 不通过显示名推断工作区。机器人必须额外证明这条聊天不是 Home。
export async function workspace(cli, id, chat = null) {
  const address = selector(id);
  if (!address) return null;
  const { worktree: w, botOwned } = await cli(['worktree', 'show', '--worktree', address]);
  if (w?.id !== id || w.hostId !== 'local' || !isAbsolute(w.path || '') || w.isArchived || w.environment?.kind === 'ssh') return null;
  const bot = botOwned === true || w.path.includes('/.orca/bots/');
  if (!bot) return { path: w.path, bot: false };
  if (botOwned !== true || !chat || !chat.workspace || chat.workspace !== w.displayName) return null;
  const result = await cli(['bot', 'chats', '--bot', chat.workspace]);
  if (result.bot !== chat.workspace || !Array.isArray(result.chats)) return null;
  const match = result.chats.filter(c => c.id === chat.orcaSessionId);
  // 独立终端不是机器人原生聊天。仍须确认 Home 已列出且目标不在聊天清单中。
  if (chat.kind === 'terminal') return match.length === 0 && result.chats.some(c => c.home === true && c.closed === false)
    ? { path: w.path, bot: true } : null;
  return chat.kind === 'chat' && match.length === 1 && match[0].home === false && match[0].closed === false && match[0].title === chat.title
    ? { path: w.path, bot: true } : null;
}

function tabs(node) {
  if (node?.type === 'group') return node.tabs ?? [];
  if (node?.type !== 'split') return [];
  return (node.children ?? [node.first, node.second]).flatMap(tabs);
}

// 标签属于整个 tab。分屏时不修改共享标签；不读终端屏幕、不向终端发送输入。
export async function terminalOf(cli, ref) {
  const address = selector(ref.workspaceId);
  if (!address || !ref.paneKey && !ref.handle) return null;
  const list = await cli(['agent', 'list', '--worktree', address]);
  if (list.truncated !== false || !Array.isArray(list.agents)) return null;
  const matches = list.agents.filter(a => a.kind === 'terminal' && a.worktreeId === ref.workspaceId &&
    (!ref.paneKey || a.paneKey === ref.paneKey) && (!ref.handle || a.terminalHandle === ref.handle));
  if (matches.length !== 1) return null;
  const row = matches[0];
  if (!['claude','codex'].includes(row.agent) || row.hostId !== 'local' || !uuid.test(row.orcaSessionId) ||
      !/^term_[\w-]+$/u.test(row.terminalHandle) || ref.agent && ref.agent !== row.agent || ref.id && ref.id !== row.orcaSessionId) return null;
  const show = await cli(['agent','show',`orca_session_id:${row.orcaSessionId}`]);
  const place = show.places?.[0];
  if (show.kind !== 'terminal' || show.orcaSessionId !== row.orcaSessionId || show.places?.length !== 1 ||
      ['kind','agent','hostId','worktreeId','orcaSessionId','paneKey','terminalHandle','title','state'].some(k => place[k] !== row[k])) return null;
  const layout = await cli(['terminal','list','--worktree',address,'--include-visual-layouts']);
  if (layout.truncated !== false) return null;
  const term = layout.terminals.filter(t => t.handle === row.terminalHandle);
  if (term.length !== 1) return null;
  const t = term[0];
  if (t.orphaned || !t.connected || !t.incarnationId || t.executionHostId !== 'local' || t.agentIdentity !== row.agent ||
      t.worktreeId !== row.worktreeId || `${t.tabId}:${t.leafId}` !== row.paneKey || ref.tabId && ref.tabId !== t.tabId) return null;
  const found = layout.visualLayouts.filter(l => l.worktreeId === row.worktreeId).flatMap(l => tabs(l.root)).filter(tab => tab.tabId === t.tabId);
  const tab = found[0];
  if (found.length !== 1 || tab.panes?.type !== 'terminal' || tab.panes.handle !== t.handle || tab.panes.leafId !== t.leafId ||
      typeof tab.title !== 'string' || tab.panes.title !== t.title || row.title !== tab.title) return null;
  const binding = digest([row.orcaSessionId, row.agent, t.worktreeId, t.handle, t.tabId, t.leafId, t.incarnationId]);
  return { id: row.orcaSessionId, handle: t.handle, title: tab.title, tabId: t.tabId, agent: row.agent, binding,
    state: row.state, project: row.workspace, workspaceId: row.worktreeId, paneKey: row.paneKey };
}

export async function terminalScope(cli, term) {
  return workspace(cli, term.workspaceId, { kind: 'terminal', workspace: term.project, orcaSessionId: term.id });
}

export async function renameTab(cli, before, title, allowed = () => true) {
  const live = await terminalOf(cli, before);
  if (live?.binding !== before.binding || live.title !== before.title || live.state !== 'done' || !allowed()) return false;
  const { rename } = await cli(['terminal','rename','--terminal',before.handle,'--title',title]);
  if (rename?.handle !== before.handle || rename.tabId !== before.tabId || rename.title !== title) return false;
  const updated = await terminalOf(cli, before);
  return updated?.binding === before.binding && updated.title === title;
}

// 独立 Hook 只读取面板发布的偏好，不允许面板传入脚本、可执行路径或会话 ID。
export const bridgeDir = () => join(homedir(), '.config', 'wild-session-renamer');
const bridgeFile = () => join(bridgeDir(), 'orca.json');
export function publishOptions(active, options, saving = false) {
  const dir = bridgeDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new Error('配置目录无效');
  const file = bridgeFile();
  const tmp = `${file}.${randomUUID()}.tmp`;
  // 0.7.0 Hook 仍检查 extended；仅保留为兼容字段，不再有第二个开关。
  const data = { version, protocol, saving, active: !!active, extended: !!active, prefs: active ? preferences(options) : null };
  writeFileSync(tmp, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
  try { renameSync(tmp, file); } catch (error) { unlinkSync(tmp); throw error; }
}
export function bridgeState() {
  try {
    const file = bridgeFile(), stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return 'missing';
    if (!stat.isFile() || stat.size > 16384 || stat.mode & 0o077 || stat.uid !== process.getuid()) return 'invalid';
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value.protocol !== protocol || !/^0\.7\.\d+$/u.test(value.version)) return 'incompatible';
    if (value.saving === true) return 'saving';
    if (typeof value.active !== 'boolean') return 'invalid';
    if (value.active !== true || value.version === '0.7.0' && value.extended !== true) return 'paused';
    if (!value.prefs || typeof value.prefs !== 'object' || Array.isArray(value.prefs)) return 'invalid';
    return preferences(value.prefs);
  } catch { return 'invalid'; }
}
export function bridgeOptions() {
  const state = bridgeState();
  return typeof state === 'object' ? state : null;
}
// 独立终端只消费样式和已授权的命名方式，不接管面板开关或扩大模型授权。
export function standalonePreferences(options, state) {
  const local = preferences(options);
  if (!options.shared) return { prefs: local, source: 'independent' };
  if (typeof state === 'string') {
    if (state === 'saving') return { prefs: null, source: state };
    if (state === 'missing' || state === 'paused') return { prefs: local, source: state };
    return { prefs: { ...local, method: 'local' }, source: 'invalid' };
  }
  const prefs = preferences(state);
  const provider = p => p.provider === 'follow' ? options.host : p.provider;
  if (prefs.method === 'smart' && (local.method !== 'smart' || provider(prefs) !== provider(local))) {
    return { prefs: { ...prefs, method: 'local' }, source: 'restricted' };
  }
  return { prefs, source: 'shared' };
}

export function pluginActive(data) {
  const matches = data.plugins?.filter(p => ['local.wild-session-renamer','wildaxiang.wild-session-renamer'].includes(p.pluginKey) &&
    /^0\.7\.\d+$/u.test(p.version) && !p.needsReconsent && ['running','idle'].includes(p.status));
  return matches?.length === 1;
}
export function hookOwner(agent) {
  try {
    const config = agent === 'claude' ? join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json') :
      join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json');
    if (!lstatSync(config, { throwIfNoEntry: false })) return 'plugin';
    const settings = JSON.parse(readFileSync(config, 'utf8'));
    if (settings.disableAllHooks === true) return 'plugin';
    const commands = (settings.hooks?.Stop ?? []).flatMap(g => g.hooks || []).map(h => h.command || '');
    if (commands.some(c => c.includes(`# wild-session-renamer:${agent}:auto-v2`))) return 'bridge';
    if (commands.some(c => /session-title\/title\.py|session-naming\.py|oil[-_]codex[-_]title|claude-rename\b/u.test(c))) return 'other';
    return 'plugin';
  } catch { return 'other'; }
}

export function orcaCli(args, signal) {
  return new Promise((resolve, reject) => {
    const bin = process.env.ORCA_CLI_COMMAND || executable(process.platform === 'linux' ? 'orca-ide' : 'orca');
    const child = spawn(bin, [...args, '--json'], { stdio: ['ignore','pipe','ignore'], signal, timeout: 9000 });
    let output = '';
    const fail = () => reject(new Error('Orca CLI 不可用'));
    child.on('error', fail);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (output.length + chunk.length > 2 ** 20) { child.kill(); fail(); } else output += chunk;
    });
    child.on('close', code => {
      try { const x = JSON.parse(output); if (code || !x.ok) return fail(); resolve(x.result); } catch { fail(); }
    });
  });
}
