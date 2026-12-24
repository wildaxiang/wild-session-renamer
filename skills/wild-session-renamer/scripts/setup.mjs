#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { automaticOptions, updateConfig } from './claude-hook-config.mjs';
import { choices, preview } from './styles.mjs';

try {
  const [action, host, flags = ''] = process.argv.slice(2);
  if (!['install', 'uninstall', 'status', 'preview'].includes(action) || !['claude', 'codex'].includes(host) || process.argv.length > 5 ||
      (!['install','preview'].includes(action) && flags)) throw new Error('用法：node setup.mjs install|uninstall|status|preview claude|codex [JSON 偏好或 smart,topic,short,zh]');
  const dir = host === 'claude' ? process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude') : process.env.CODEX_HOME || join(homedir(), '.codex');
  const config = join(dir, host === 'claude' ? 'settings.json' : 'hooks.json');
  const options = automaticOptions(host, config, flags);
  if (action === 'preview') {
    console.log('本地示例（不访问会话或模型）：', preview(options));
  } else if (action === 'status') {
    const settings = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')) : {};
    const commands = ['SessionStart', 'UserPromptSubmit', 'Stop'].map(event => settings.hooks?.[event]
      ?.flatMap(group => group.hooks ?? []).find(h => h.command?.endsWith(options.marker))?.command).filter(Boolean);
    const savedFlags = commands[0]?.match(/ '(v3:[\w-]+)' # wild-session-renamer:/)?.[1];
    const saved = savedFlags === undefined ? null : automaticOptions(host, config, savedFlags);
    let mode = commands.length ? '配置不完整或路径已变化，请重新安装' : '未配置';
    if (saved && commands.length === 3 && commands.every(command => command === saved.command)) {
      mode = saved.method === 'smart' ? `智能概括（${choices.provider[saved.provider]}，${choices.language[saved.language]}）` : '本地规则';
      mode += `，${choices.template[saved.template]}，${choices.length[saved.length]}`;
    }
    console.log(`${config}：已配置 ${commands.length}/3 个自动命名事件，${mode}。此检查不代表宿主已加载或授信。`);
  } else {
    if (action === 'install' && host === 'claude') {
      try { await import('@anthropic-ai/claude-agent-sdk'); }
      catch { throw new Error('请先在独立 Skill 目录执行 npm ci --ignore-scripts 安装 Claude SDK'); }
    }
    const changed = updateConfig(config, action, options);
    console.log(`${config}：${!changed ? '配置无需修改' : action === 'install' ? '已配置自动命名' : '已移除自动命名'}。请重新开启会话。`);
    if (action === 'install') {
      const provider = options.provider === 'follow' ? host : options.provider;
      console.log(options.method === 'smart' ? `智能模式会把命名要求、原标题、目标和最近最多五轮问答片段发送给本机 ${provider} CLI 配置的模型，可能产生费用。` : '本地模式，不额外调用模型。');
      if (host === 'codex') console.log('请在 Codex /hooks 中检查并信任本工具的三个命令。');
    }
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? '配置不是有效的 JSON，未修改。' : error.message);
  process.exitCode = 1;
}
