#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { automaticOptions, installedOptions, isLegacyUpgrade, updateConfig } from './claude-hook-config.mjs';
import { choices, formats, preview, styleName } from './styles.mjs';
import { tryStyle } from './naming.mjs';
import { bridgeState, standalonePreferences, pluginActive, orcaCli } from './orca.mjs';
import { withCodex } from './codex.mjs';

function describe(options) {
  if (options.orcaOnly) return '仅 Orca 终端，跟随插件设置';
  const { prefs, source } = standalonePreferences(options, options.shared ? bridgeState() : undefined);
  if (!prefs) return 'Orca 正在保存偏好，暂不命名；若持续出现，请重新打开面板';
  const labels = {
    independent: '独立配置', shared: '共享 Orca 偏好', restricted: '共享样式，独立端未授权此模型，仅本地提取',
    missing: '已开启共享，未发现面板偏好，使用独立配置', paused: '已开启共享，面板已关闭，使用独立配置',
    invalid: '共享偏好无效或不兼容，暂用独立样式和本地提取',
  };
  const method = prefs.method === 'smart' ? `AI 智能命名（${choices.provider[prefs.provider]}，${choices.language[prefs.language]}）` : '本地提取';
  const style = prefs.template === 'format' ? formats[prefs.format].label : styleName(prefs.template);
  return `${labels[source]}：${method}，${style}，${choices.length[prefs.length] || '不限偏好'}`;
}

async function readiness(host, saved) {
  if (saved.orcaOnly) {
    const state = bridgeState();
    if (typeof state === 'string') {
      const reason = { saving: '正在保存偏好，请稍后检查', missing: '尚未接入，请打开插件面板并检查自动命名总开关', paused: '自动命名已关闭，请检查总开关', incompatible: '请升级配套插件并打开面板', invalid: '无法读取偏好，请重新保存面板设置' };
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
    const { count, saved } = installedOptions(settings, options);
    let mode = count ? '配置不完整、重复或路径已变化，请核对' : '未配置';
    if (saved) {
      mode = describe(saved);
    }
    console.log(`${config}：已配置 ${count}/3 个自动命名事件，${mode}。此检查不代表宿主已加载或授信。`);
    if (settings.disableAllHooks) console.log('宿主已禁用 Hook，命名不会执行。');
    else if (saved) await readiness(host, saved);
  } else {
    if (action === 'install' && host === 'claude') {
      try { await import('@anthropic-ai/claude-agent-sdk'); }
      catch { throw new Error('请先在独立 Skill 目录执行 npm ci --ignore-scripts 安装 Claude SDK'); }
    }
    const repair = action === 'install' && migrate && existsSync(config) && bridgeState() === 'missing' &&
      isLegacyUpgrade(JSON.parse(readFileSync(config, 'utf8')), options);
    if (action === 'install' && options.orcaOnly && !repair && typeof bridgeState() === 'string') {
      throw new Error('请先打开对应版本的 Orca 面板并启用自动命名。旧配置未改动。');
    }
    if (action === 'install' && options.orcaOnly && !repair && !await orcaCli(['plugin','list']).then(pluginActive).catch(() => false)) {
      throw new Error('Orca 插件未就绪，旧配置未改动。请先安装插件并打开面板。');
    }
    const changed = updateConfig(config, action, { ...options, migrate, backup: file => console.log(`配置备份：${file}`) });
    console.log(`${config}：${!changed ? '配置无需修改' : action === 'install' ? '已配置自动命名' : '已移除自动命名'}。请重新开启会话。`);
    if (action === 'install') {
      console.log(describe(options));
      const provider = options.provider === 'follow' ? host : options.provider;
      if (options.orcaOnly) console.log('仅 Orca 终端跟随插件的总开关和偏好；智能模式可能消耗模型额度。');
      else console.log('独立配置：' + (options.method === 'smart' ? `智能模式会把命名要求、原标题、目标和最近最多五轮问答片段发送给本机 ${provider} CLI 配置的模型，可能产生费用。` : '本地模式，不额外调用模型。'));
      if (host === 'codex') console.log('请在 Codex /hooks 中检查并信任本工具的三个命令。');
    }
  }
} catch (error) {
  console.error(error instanceof SyntaxError ? '配置不是有效的 JSON，未修改。' : error.message);
  process.exitCode = 1;
}
