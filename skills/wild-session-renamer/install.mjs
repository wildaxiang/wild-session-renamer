#!/usr/bin/env node
// 从干净源码或解压后的 Skill 目录运行。先预检，再准备独立副本，最后才改用户配置。
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, relative, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { executable } from './scripts/cli.mjs';
import { bridgeState, orcaCli, pluginActive } from './scripts/orca.mjs';
import { automaticOptions, installedOptions, isLegacyUpgrade, updateHooks } from './scripts/claude-hook-config.mjs';

const source = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.length === 1 && ['claude','codex'].includes(args[0])) args.unshift('install');
const toggle = ['share','unshare'].includes(args[0]) ? args[0] : null;
if (toggle && args.length === 2) args[0] = 'install';
const [action, host, flags = '', extra] = args;
const configDir = host === 'claude' ? process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : process.env.CODEX_HOME || join(homedir(), '.codex');
const config = join(configDir, host === 'claude' ? 'settings.json' : 'hooks.json');
const parent = host === 'claude' ? join(configDir, 'skills') : join(homedir(), '.agents', 'skills');
const target = join(parent, 'wild-session-renamer');
const marker = '.wsr-installed';
const stat = p => lstatSync(p, { throwIfNoEntry: false });
const oldRelease = '03b4618ab65e954aa7a4c7fbe644504fc43d0cf02e22310bb655c6e78e0695ff';
function files(root, sub = '') {
  const paths = [];
  for (const name of readdirSync(join(root, sub))) {
    if (name === '.DS_Store' || !sub && [marker, 'node_modules'].includes(name)) continue;
    const path = join(sub, name), info = stat(join(root, path));
    if (info.isDirectory()) paths.push(...files(root, path));
    else if (info.isFile()) paths.push(path);
    else throw new Error('目录含符号链接或非常规文件，请使用干净副本。');
  }
  return paths.sort();
}
function fingerprint(root) {
  const hash = createHash('sha256');
  for (const path of files(root)) hash.update(path + '\0').update(readFileSync(join(root, path))).update('\0');
  return hash.digest('hex');
}
function setup(folder) {
  const result = spawnSync(process.execPath, [join(folder,'scripts/setup.mjs'), ...args], { stdio: 'inherit', timeout: 60000 });
  if (result.status !== 0) throw new Error('请按以上提示处理，未确认安装完成。');
}
function recognized() {
  if (!stat(target)?.isDirectory()) throw new Error('目标不是独立目录，未改动。');
  const digest = fingerprint(target);
  const receipt = join(target, marker);
  if (digest !== oldRelease && (!stat(receipt)?.isFile() || readFileSync(receipt,'utf8') !== digest)) {
    throw new Error('同名 Skill 来源不明或有手动修改，已保留。请先检查并移走旧副本。');
  }
  return digest;
}
async function main() {
  const migrate = action === 'install' && host === 'claude' && flags === 'orca' && extra === '--route-legacy';
  if (!['install','status','uninstall'].includes(action) || !['claude','codex'].includes(host) || args.length > (migrate ? 4 : 3) ||
      (action !== 'install' && args.length !== 2)) throw new Error('用法：node install.mjs install|status|share|unshare|uninstall claude|codex [smart 或 orca]');
  if (process.platform === 'win32' || Number(process.versions.node.split('.')[0]) < 22) throw new Error('请使用 macOS 和 Node.js 22 或更高版本。');
  if (!isAbsolute(configDir)) throw new Error('请使用绝对配置目录。');
  const exists = !!stat(target);
  if (action === 'status') {
    if (!exists) { console.log('未发现默认位置的 Skill，检查是否使用了自定义位置。'); return setup(source); }
    const digest = recognized();
    if (digest === oldRelease) console.log('检测到 0.6.0 旧版，建议使用本安装包升级。');
    return setup(target);
  }
  if (action === 'uninstall') {
    if (!exists) { console.log('默认位置没有 Skill，未修改其他安装。'); return; }
    recognized(); setup(target); console.log('自动命名已停用。保留 Skill、已有标题和保护记录。'); return;
  }
  const current = stat(config);
  if (current && !current.isFile()) throw new Error('配置不是普通文件，未修改。');
  const settings = current ? JSON.parse(readFileSync(config,'utf8')) : {};
  if (settings.disableAllHooks) throw new Error('宿主已禁用 Hook，未改动。');
  const prior = exists ? recognized() : null;
  const entry = join(exists ? realpathSync(target) : target,'scripts/automatic.mjs');
  // 无参数升级只复用三个事件完全一致、且指向本安装位置的命令。
  let options = automaticOptions(host, config, flags, entry);
  let disabled = false;
  if (args.length === 2) {
    const { count, saved, flags: savedFlags } = installedOptions(settings, options, entry);
    if (count) {
      if (!saved) throw new Error('已有命名 Hook 不完整、重复或路径不一致，请先核对，未修改。');
      if (toggle && saved.orcaOnly) throw new Error('当前仅限 Orca，未扩大运行范围。请先确认是否启用独立命名。');
      const base = savedFlags.replace(/^shared:/u, '');
      const next = toggle === 'share' ? `shared:${base}` : toggle === 'unshare' ? base : savedFlags;
      args.push(next);
      options = automaticOptions(host, config, next, entry);
    } else if (toggle) {
      throw new Error('请先安装并开启独立自动命名，未改变停用状态。');
    } else if (exists) {
      disabled = true;
      console.log(`保留停用状态。若要重新开启本地命名，请运行 node install.mjs install ${host} '{}'。`);
    }
  }
  if (!disabled) updateHooks(settings, 'install', { ...options, migrate });
  const repair = migrate && exists && bridgeState() === 'missing' && isLegacyUpgrade(settings, options);
  if (options.orcaOnly && !repair && (typeof bridgeState() === 'string' || !await orcaCli(['plugin','list']).then(pluginActive).catch(() => false))) {
    throw new Error('请先打开 Orca 插件面板，确认自动命名已开启，再安装历史同步。现有配置未改动。');
  }
  executable(host);
  const sdkReady = host !== 'claude' || existsSync(join(target, 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'));
  if (exists && sdkReady && (realpathSync(target) === realpathSync(source) || prior === fingerprint(source))) return disabled ? undefined : setup(target);
  if (exists && !relative(target, source).startsWith('..')) throw new Error('请从独立解压目录升级。');
  mkdirSync(configDir, { mode: 0o700, recursive: true });
  mkdirSync(parent, { mode: 0o700, recursive: true });
  const stage = mkdtempSync(join(parent,'.wsr-'));
  let backup;
  try {
    for (const name of ['SKILL.md','package.json','package-lock.json','install.mjs','scripts','test','LICENSE']) {
      if (name === 'LICENSE' && !existsSync(join(source,name))) continue;
      cpSync(join(source,name),join(stage,name),{ recursive: true, filter: path => !path.endsWith('/.DS_Store') });
    }
    writeFileSync(join(stage,marker),fingerprint(stage),{ mode: 0o600, flag: 'wx' });
    if (host === 'claude') {
      console.log('正在安装锁定版本的 Claude SDK…');
      execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{ cwd: stage, stdio: 'inherit', timeout: 120000 });
    }
    if (prior) {
      if (recognized() !== prior) throw new Error('安装期间原目录已改变，未覆盖。');
      const dir = join(dirname(parent),'wild-session-renamer','backups');
      mkdirSync(dir,{ recursive:true, mode:0o700 });
      backup = join(mkdtempSync(join(dir,'skill-')), 'previous');
      renameSync(target,backup);
    }
    try {
      if (stat(target)) throw new Error('目标目录已存在，未覆盖。');
      renameSync(stage,target);
      try { if (!disabled) setup(target); } catch (error) { renameSync(target,stage); throw error; }
    } catch (error) {
      if (backup && !stat(target)) renameSync(backup,target);
      throw error;
    }
    console.log(`已安装：${target}`);
    if (backup) console.log(`旧副本：${backup}`);
  } finally { if (existsSync(stage)) rmSync(stage, { recursive:true }); }
}
main().catch(error => {
  console.error(error instanceof SyntaxError ? '配置不是有效的 JSON，未修改。' : error.message);
  process.exitCode = 1;
});
