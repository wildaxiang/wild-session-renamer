#!/usr/bin/env node
import { readFileSync, writeFileSync, renameSync, lstatSync, existsSync, realpathSync, unlinkSync, openSync, closeSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaults, preferences } from './styles.mjs';

const script = realpathSync(new URL('./claude-hook.mjs', import.meta.url));
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
const marker = '# wild-session-renamer:claude-hook:v1';
const command = `node ${quote(script)} ${marker}`;
const own = hook => typeof hook?.command === 'string' &&
  (hook.command === `node ${quote(script)}` || (hook.command.startsWith('node ') && hook.command.endsWith(` ${marker}`)));

const automatic = realpathSync(new URL('./automatic.mjs', import.meta.url));

export function automaticOptions(host, config, flags = '') {
  if (!['claude', 'codex'].includes(host) || !isAbsolute(config)) throw new Error('请指定正确的宿主和配置路径');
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
  const marker = `# wild-session-renamer:${host}:auto-v2`;
  // 固定字符集避免模板、引号及用户偏好被 Shell 解释，编码不是加密。
  const arg = `v3:${Buffer.from(JSON.stringify(prefs)).toString('base64url')}`;
  return { host, config, marker, ...prefs,
    command: `node ${quote(automatic)} ${host} ${quote(config)} ${quote(arg)} ${marker}` };
}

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
      if (action === 'install' && group.hooks.some(h => !matches(h) && (own(h) ||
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
