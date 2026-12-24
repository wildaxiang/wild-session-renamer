#!/usr/bin/env node
import { readFileSync, writeFileSync, renameSync, lstatSync, existsSync, realpathSync, unlinkSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const script = realpathSync(new URL('./claude-hook.mjs', import.meta.url));
const quote = text => `'${text.replaceAll("'", "'\\''")}'`;
const marker = '# wild-session-renamer:claude-hook:v1';
const command = `node ${quote(script)} ${marker}`;

export function updateHooks(settings, action) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('配置格式不是对象');
  const hooks = settings.hooks ?? {};
  if (typeof hooks !== 'object' || Array.isArray(hooks)) throw new Error('已有 hooks 配置无效');
  const groups = hooks.UserPromptSubmit ?? [];
  if (!Array.isArray(groups)) throw new Error('已有 UserPromptSubmit 配置无效');
  const ownCommand = value => typeof value === 'string' &&
    (value === command || (value.startsWith('node ') && value.endsWith(` ${marker}`)) || value === `node ${quote(script)}`);
  const own = group => Array.isArray(group?.hooks) && group.hooks.some(h => ownCommand(h?.command));
  const installed = groups.some(own);
  if (action === 'install') {
    if (installed) return { settings, changed: false };
    return { settings: { ...settings, hooks: { ...hooks, UserPromptSubmit: [
      ...groups, { hooks: [{ type: 'command', command, timeout: 3 }] },
    ] } }, changed: true };
  }
  if (action !== 'uninstall') throw new Error('只接受 install / uninstall');
  const remaining = groups.map(group => {
    if (!own(group)) return group;
    return { ...group, hooks: group.hooks.filter(h => !ownCommand(h?.command)) };
  }).filter(group => !Array.isArray(group?.hooks) || group.hooks.length);
  if (!installed) return { settings, changed: false };
  const nextHooks = { ...hooks };
  if (remaining.length) nextHooks.UserPromptSubmit = remaining;
  else delete nextHooks.UserPromptSubmit;
  const next = { ...settings };
  if (Object.keys(nextHooks).length) next.hooks = nextHooks;
  else delete next.hooks;
  return { settings: next, changed: true };
}

export function updateConfig(path, action) {
  if (!isAbsolute(path) || !existsSync(dirname(path))) throw new Error('需提供已存在目录中的配置绝对路径');
  if (existsSync(path) && !lstatSync(path).isFile()) throw new Error('配置必须为普通文件，不能是符号链接');
  if (!existsSync(path) && action === 'uninstall') return false;
  const existed = existsSync(path);
  const previous = existed ? readFileSync(path, 'utf8') : '{}';
  const previousStat = existed ? statSync(path) : null;
  const digest = value => createHash('sha256').update(value).digest('hex');
  const { settings, changed } = updateHooks(JSON.parse(previous), action);
  if (!changed) return false;
  const staging = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(staging, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx', mode: previousStat ? previousStat.mode : 0o600 });
    if (existsSync(path) !== existed || (existed &&
      (statSync(path).ino !== previousStat.ino || digest(readFileSync(path, 'utf8')) !== digest(previous)))) {
      throw new Error('配置在写入期间已变化，请检查后重试');
    }
    renameSync(staging, path);
  } finally {
    if (existsSync(staging)) unlinkSync(staging);
  }
  return true;
}

async function main() {
  try {
    const [action, flag, path] = process.argv.slice(2);
    if (!['install', 'uninstall'].includes(action) || flag !== '--config' || !path || process.argv.length !== 5) {
      throw new Error('用法：node claude-hook-config.mjs install|uninstall --config /绝对路径/settings.json');
    }
    const changed = updateConfig(path, action);
    console.log(changed ? `已${action === 'install' ? '安装' : '卸载'}独立 Hook；重启会话后生效` : '配置无需修改');
  } catch (error) {
    console.error(`未修改配置：${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
