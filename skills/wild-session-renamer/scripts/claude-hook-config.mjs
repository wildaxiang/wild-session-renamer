#!/usr/bin/env node
import { readFileSync, writeFileSync, renameSync, lstatSync, existsSync, realpathSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaults, preferences } from './styles.mjs';
import { randomUUID } from 'node:crypto';

const script = realpathSync(new URL('./claude-hook.mjs', import.meta.url));
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
const marker = '# wild-session-renamer:claude-hook:v1';
const command = `node ${quote(script)} ${marker}`;
const own = hook => typeof hook?.command === 'string' &&
  (hook.command === `node ${quote(script)}` || (hook.command.startsWith('node ') && hook.command.endsWith(` ${marker}`)));

const automatic = realpathSync(new URL('./automatic.mjs', import.meta.url));

export function automaticOptions(host, config, flags = '', entry = automatic) {
  if (!['claude', 'codex'].includes(host) || !isAbsolute(config)) throw new Error('请指定正确的宿主和配置路径');
  // 只在原参数前加来源标记，取消共享时可逐字恢复旧命令。
  const shared = typeof flags === 'string' && flags.startsWith('shared:');
  if (shared) flags = flags.slice('shared:'.length);
  const orcaOnly = flags === 'orca';
  if (shared && orcaOnly) throw new Error('仅 Orca 模式不支持独立偏好共享');
  if (orcaOnly) flags = '';
  const encoded = typeof flags === 'string' && flags.startsWith('v3:');
  let values = flags;
  if (encoded) values = JSON.parse(Buffer.from(flags.slice(3), 'base64url').toString());
  else if (typeof flags === 'string' && flags.trim().startsWith('{')) values = JSON.parse(flags);
  else if (typeof flags === 'string') {
    const parts = flags.split(',').filter(Boolean);
    if (parts.some(k => !['smart','short','topic','zh','en'].includes(k)) || parts.includes('zh') && parts.includes('en')) throw new Error('无效选项，请使用 JSON 偏好或 smart,short,topic,zh / en');
    values = {};
    if (parts.includes('smart')) values.method = 'smart';
    if (parts.includes('short')) values.length = 'short';
    if (parts.includes('topic')) values.template = 'topic';
    if (parts.includes('zh') || parts.includes('en')) values.language = parts.includes('zh') ? 'zh' : 'en';
  }
  if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(k => !Object.hasOwn(defaults, k))) throw new Error('偏好字段无效');
  const prefs = preferences(values);
  if (prefs.language === 'custom' && !prefs.customLanguage) throw new Error('请填写自定义语言');
  if (prefs.template === 'free' && (prefs.method !== 'smart' || !prefs.styleText.trim())) throw new Error('自定义样式需要 AI 智能命名和一个参考标题或要求');
  const marker = `# wild-session-renamer:${host}:auto-v2`;
  // 固定字符集避免模板、引号及用户偏好被 Shell 解释，编码不是加密。
  // 旧版已安装命令没有 styleText。保持原参数，避免升级脚本后配置核验失配。
  const arg = encoded && /^v3:[\w-]+$/u.test(flags) ? flags : `v3:${Buffer.from(JSON.stringify(prefs)).toString('base64url')}`;
  return { host, config, marker, orcaOnly, shared, ...prefs,
    command: `node ${quote(entry)} ${host} ${quote(config)} ${quote(orcaOnly ? 'orca' : shared ? `shared:${arg}` : arg)} ${marker}` };
}

// 状态检查和升级使用同一标准：每个事件恰有一条命令，且参数和安装路径均匹配。
export function installedOptions(settings, { host, config, marker }, entry = automatic) {
  const commands = ['SessionStart','UserPromptSubmit','Stop'].map(event =>
    (settings.hooks?.[event] ?? []).flatMap(group => group.hooks ?? [])
      .map(h => h.command).filter(c => typeof c === 'string' && c.endsWith(` ${marker}`)));
  const count = commands.filter(group => group.length).length;
  const flags = commands[0][0]?.match(/ '(orca|(?:shared:)?v3:[\w-]+)' # wild-session-renamer:/)?.[1];
  const saved = flags && automaticOptions(host, config, flags, entry);
  if (!saved || !commands.every(group => group.length === 1 && group[0] === saved.command)) return { count };
  return { count, saved, flags };
}

// 仅在明确要求迁移时，为识别出的旧脚本加环境分流。保留独立终端的原命令及异步设置。
const previousTitle = '/usr/bin/python3 -I "$HOME/.claude/hooks/session-title/title.py"';
const oldRoute = `if [ -z "\${ORCA_TERMINAL_HANDLE:-}\${ORCA_STRUCTURED_SESSION:-}" ] && [ "\${CLAUDE_CODE_ENTRYPOINT:-}" != orca ]; then ${previousTitle}; fi`;
export function isLegacyUpgrade(settings, options) {
  if (options.host !== 'claude' || !options.orcaOnly) return false;
  return ['SessionStart','UserPromptSubmit','Stop'].every(event => {
    const commands = (settings.hooks?.[event] || []).flatMap(group => group.hooks || []).map(h => h.command);
    return commands.includes(options.command) && commands.includes(oldRoute);
  });
}
// 首次接入之前不撤掉旧方案。明确停用后文件仍存在，不能借停用恢复旧的模型调用。
const routedTitle = `if [ ! -f "$HOME/.config/wild-session-renamer/orca.json" ] || { [ -z "\${ORCA_TERMINAL_HANDLE:-}\${ORCA_STRUCTURED_SESSION:-}" ] && [ "\${CLAUDE_CODE_ENTRYPOINT:-}" != orca ]; }; then ${previousTitle}; fi`;
export function updateHooks(settings, action, options) {
  if (!['install', 'uninstall'].includes(action)) throw new Error('只接受 install / uninstall');
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('配置格式不是对象');
  if (settings.hooks !== undefined && (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks))) throw new Error('已有 hooks 配置无效');
  const hooks = { ...settings.hooks };
  let changed = false;
  const events = options ? ['SessionStart', 'UserPromptSubmit', 'Stop'] : ['SessionStart', 'UserPromptSubmit'];
  const matches = hook => options ? typeof hook?.command === 'string' && hook.command.startsWith('node ') && hook.command.endsWith(` ${options.marker}`) : own(hook);
  for (const event of events) {
    const groups = hooks[event] === undefined ? [] : hooks[event];
    if (!Array.isArray(groups)) throw new Error(`已有 ${event} 配置无效`);
    const remaining = groups.flatMap(group => {
      if (!Array.isArray(group?.hooks)) return [group];
      const route = options?.host === 'claude' && (options.orcaOnly || action === 'uninstall');
      if (route) {
        group = { ...group, hooks: group.hooks.map(h => {
          if (action === 'install' && (h.command === oldRoute || options.migrate && h.command === previousTitle)) return { ...h, command: routedTitle };
          if (action === 'uninstall' && [routedTitle, oldRoute].includes(h.command)) return { ...h, command: previousTitle };
          return h;
        }) };
      }
      if (action === 'install' && group.hooks.some(h => !matches(h) && !(route && h?.command === routedTitle) && (own(h) ||
        /# wild-session-renamer:claude:auto-v2|session-title\/title\.py|session-naming\.py|oil[-_]codex[-_]title|claude-rename\b/iu.test(h?.command || '')))) {
        throw new Error('检测到其他命名 Hook，未改配置。请先核对、备份并停用旧模式');
      }
      if (!group.hooks.some(matches)) return [group];
      const other = group.hooks.filter(hook => !matches(hook));
      return other.length ? [{ ...group, hooks: other }] : [];
    });
    if (action === 'install') remaining.push({ hooks: [{ type: 'command', command: options?.command ?? command, timeout: 3 }] });
    if (JSON.stringify(remaining) === JSON.stringify(groups)) continue;
    changed = true;
    if (remaining.length) hooks[event] = remaining;
    else delete hooks[event];
  }
  if (!changed) return { settings, changed };
  const next = { ...settings, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  return { settings: next, changed };
}

export function updateConfig(path, action, options) {
  if (!isAbsolute(path) || !existsSync(dirname(path))) throw new Error('需提供已存在目录中的配置绝对路径');
  const previousStat = lstatSync(path, { throwIfNoEntry: false });
  if (previousStat && !previousStat.isFile()) throw new Error('配置必须为普通文件，不能是符号链接');
  if (!previousStat && action === 'uninstall') return false;
  const previous = previousStat ? readFileSync(path, 'utf8') : '{}';
  const { settings, changed } = updateHooks(JSON.parse(previous), action, options);
  if (!changed) return false;
  const staging = `${path}.${process.pid}.tmp`;
  const fd = openSync(staging, 'wx', previousStat?.mode ?? 0o600);
  try {
    try { writeFileSync(fd, `${JSON.stringify(settings, null, 2)}\n`); }
    finally { closeSync(fd); }
    const current = lstatSync(path, { throwIfNoEntry: false });
    if (current?.ino !== previousStat?.ino || (current && (!current.isFile() || current.mode !== previousStat.mode || readFileSync(path, 'utf8') !== previous))) {
      throw new Error('配置在写入期间已变化，请检查后重试');
    }
    if (options?.backup && previousStat) {
      const backup = `${path}.wsr-${randomUUID()}.bak`;
      writeFileSync(backup, previous, { flag: 'wx', mode: 0o600 });
      options.backup(backup);
      if (readFileSync(path, 'utf8') !== previous) throw new Error('备份期间配置发生变化，未覆盖');
    }
    renameSync(staging, path);
  } catch (error) {
    unlinkSync(staging);
    throw error;
  }
  return true;
}

function main() {
  try {
    const [action, flag, path] = process.argv.slice(2);
    if (!['install', 'uninstall'].includes(action) || flag !== '--config' || !path || process.argv.length !== 5) {
      throw new Error('用法：node claude-hook-config.mjs install|uninstall --config /绝对路径/settings.json');
    }
    const changed = updateConfig(path, action);
    console.log(changed ? `已${action === 'install' ? '安装' : '卸载'}独立 Hook；重启会话后生效` : '配置无需修改');
  } catch (error) {
    console.error(`未修改配置：${error instanceof SyntaxError ? '配置不是有效的 JSON' : error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
