#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { automaticOptions, isLegacyUpgrade, updateConfig } from './claude-hook-config.mjs';
import { choices, preview, styleName } from './styles.mjs';
import { tryStyle } from './naming.mjs';
import { bridgeState, pluginActive, orcaCli } from './orca.mjs';
import { withCodex } from './codex.mjs';

async function readiness(host, saved) {
  if (saved.orcaOnly) {
    const state = bridgeState();
    if (typeof state === 'string') {
      const reason = { missing: '尚未接入，请打开插件并启用文件夹和终端', paused: '面板已暂停终端联动', incompatible: '请升级配套插件并打开面板', invalid: '无法读取偏好，请重新保存面板设置' };
      console.log(`Orca：${reason[state]}。`);
    } else {
      const active = await orcaCli(['plugin','list']).then(pluginActive).catch(() => false);
      console.log(active ? `Orca：已连接，${choices.method[state.method]}，${styleName(state.template)}。` : 'Orca：未找到可用的匹配插件，请检查安装和启用状态。');
    }
  }
  if (host === 'codex') {
    try {
      const list = await withCodex(rpc => rpc('hooks/list', { cwds: [process.cwd()] }));
      const rows = list.data[0].hooks.filter(h => h.command === saved.command);
      const count = new Set(rows.filter(h => h.enabled && ['trusted','managed'].includes(h.trustStatus) &&
        ['sessionStart','userPromptSubmit','stop'].includes(h.eventName)).map(h => h.eventName)).size;
      console.log(`Codex：已启用且信任 ${count}/3。${count < 3 ? '请在 /hooks 核对命令并信任后新建会话。' : '请在新会话验证实际触发。'}`);
    } catch { console.log('Codex：无法核实信任，请在 /hooks 检查。'); }
  }
}

try {
  const [action, host, flags = '', migration] = process.argv.slice(2);
  const migrate = action === 'install' && host === 'claude' && flags === 'orca' && migration === '--route-legacy';
  if (!['install', 'uninstall', 'status', 'preview', 'try-ai'].includes(action) || !['claude', 'codex'].includes(host) || process.argv.length > (migrate ? 6 : 5) ||
      (!['install','preview','try-ai'].includes(action) && flags && !(action === 'uninstall' && flags === 'orca'))) throw new Error('用法：node setup.mjs install|uninstall|status|preview|try-ai claude|codex [orca 或 JSON 偏好]');
  const dir = host === 'claude' ? process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : process.env.CODEX_HOME || join(homedir(), '.codex');
  const config = join(dir, host === 'claude' ? 'settings.json' : 'hooks.json');
  const options = automaticOptions(host, config, flags);
  if (action === 'preview') {
    const example = preview(options);
    console.log(example ? `示例：${example}` : '自定义样式需要 AI 试用，本次未调用模型。');
  } else if (action === 'try-ai') {
    const result = await tryStyle(options, options.provider === 'follow' ? host : options.provider);
    console.log(result.title || result.notice);
    if (!result.title) process.exitCode = 1;
  } else if (action === 'status') {
    const settings = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')) : {};
    const commands = ['SessionStart', 'UserPromptSubmit', 'Stop'].map(event => settings.hooks?.[event]
      ?.flatMap(group => group.hooks ?? []).find(h => h.command?.endsWith(options.marker))?.command).filter(Boolean);
    const savedFlags = commands[0]?.match(/ '(orca|v3:[\w-]+)' # wild-session-renamer:/)?.[1];
    const saved = savedFlags === undefined ? null : automaticOptions(host, config, savedFlags);
    let mode = commands.length ? '配置不完整或路径已变化，请重新安装' : '未配置';
    if (saved && commands.length === 3 && commands.every(command => command === saved.command)) {
      mode = saved.method === 'smart' ? `AI 智能命名（${choices.provider[saved.provider]}，${choices.language[saved.language]}）` : '本地提取';
      mode += `，${styleName(saved.template)}，${choices.length[saved.length] || '不限偏好'}`;
      if (saved.orcaOnly) mode = '仅 Orca 终端，跟随插件设置';
    }
    console.log(`${config}：已配置 ${commands.length}/3 个自动命名事件，${mode}。此检查不代表宿主已加载或授信。`);
    if (settings.disableAllHooks) console.log('宿主已禁用 Hook，命名不会执行。');
    else if (saved && commands.length === 3 && commands.every(c => c === saved.command)) await readiness(host, saved);
  } else {
    if (action === 'install' && host === 'claude') {
      try { await import('@anthropic-ai/claude-agent-sdk'); }
      catch { throw new Error('请先在独立 Skill 目录执行 npm ci --ignore-scripts 安装 Claude SDK'); }
    }
    const repair = action === 'install' && migrate && existsSync(config) && bridgeState() === 'missing' &&
      isLegacyUpgrade(JSON.parse(readFileSync(config, 'utf8')), options);
    if (action === 'install' && options.orcaOnly && !repair && typeof bridgeState() === 'string') {
      throw new Error('请先在对应版本的 Orca 面板启用文件夹和终端。旧配置未改动。');
    }
    if (action === 'install' && options.orcaOnly && !repair && !await orcaCli(['plugin','list']).then(pluginActive).catch(() => false)) {
      throw new Error('Orca 插件未就绪，旧配置未改动。请先安装插件并打开面板。');
    }
    const changed = updateConfig(config, action, { ...options, migrate, backup: file => console.log(`配置备份：${file}`) });
    console.log(`${config}：${!changed ? '配置无需修改' : action === 'install' ? '已配置自动命名' : '已移除自动命名'}。请重新开启会话。`);
    if (action === 'install') {
      const provider = options.provider === 'follow' ? host : options.provider;
      if (options.orcaOnly) console.log('仅 Orca 终端使用插件偏好，请在插件面板开启扩展范围；智能模式可能消耗模型额度。');
      else console.log(options.method === 'smart' ? `智能模式会把命名要求、原标题、目标和最近最多五轮问答片段发送给本机 ${provider} CLI 配置的模型，可能产生费用。` : '本地模式，不额外调用模型。');
      if (host === 'codex') console.log('请在 Codex /hooks 中检查并信任本工具的三个命令。');
    }
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? '配置不是有效的 JSON，未修改。' : error.message);
  process.exitCode = 1;
}
