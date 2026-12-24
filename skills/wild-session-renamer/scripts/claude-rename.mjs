#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';

export function validateTitle(value) {
  if (typeof value !== 'string') throw new Error('标题必须是文本');
  const title = value.trim();
  if (!title || title.length > 80 || /[\r\n\x00-\x1f\x7f]/u.test(title)) {
    throw new Error('标题须为 1～80 字，且不能含换行或控制字符');
  }
  return title;
}

export function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    if (!['--session-id', '--directory', '--title', '--replace-title'].includes(key) ||
        index + 1 >= args.length || key in options) {
      throw new Error('用法：--session-id UUID --directory 项目绝对路径 --title 新标题 [--replace-title 当前标题]');
    }
    options[key] = args[index + 1];
  }
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu.test(options['--session-id'] || '') ||
      !options['--directory']?.startsWith('/') || !options['--title']) {
    throw new Error('必须提供当前会话 UUID、项目绝对路径和标题');
  }
  options['--title'] = validateTitle(options['--title']);
  options['--directory'] = realpathSync(options['--directory']);
  return options;
}

export async function rename(options, sdk) {
  const id = options['--session-id'];
  // SDK 的 customTitle 可能是 AI 自动标题，不据此判断是否为人工设置。
  const sessions = await sdk.listSessions({ dir: options['--directory'], includeWorktrees: false });
  const session = sessions.find(item => item.sessionId === id && item.cwd &&
    realpathSync(item.cwd) === options['--directory']);
  if (!session) throw new Error('当前项目中未找到该会话；未进行修改');
  const current = session.customTitle;
  if (current && current !== options['--title'] && options['--replace-title'] !== current) {
    throw new Error(`已存在自定义或自动标题「${current}」；若确需覆盖，明确授权后传入 --replace-title 当前完整标题`);
  }
  if (options['--replace-title'] && current !== options['--replace-title']) {
    throw new Error('标题已变化，请重新确认；未进行修改');
  }
  if (current === options['--title']) return '标题已是目标名称，无需修改';
  await sdk.renameSession(id, options['--title'], { dir: options['--directory'] });
  const updated = (await sdk.listSessions({ dir: options['--directory'], includeWorktrees: false }))
    .find(item => item.sessionId === id);
  if (updated?.customTitle !== options['--title']) throw new Error('写入后未能核实标题，请在会话列表检查');
  return `已将当前 Claude Code 会话命名为「${options['--title']}」`;
}

async function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    const sdk = await import('@anthropic-ai/claude-agent-sdk');
    console.log(await rename(options, sdk));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
