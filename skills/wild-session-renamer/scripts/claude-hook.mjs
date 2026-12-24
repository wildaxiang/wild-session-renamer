#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { realpathSync, mkdirSync, readFileSync, writeFileSync, lstatSync, unlinkSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { homedir } from 'node:os';

export function titleFromPrompt(prompt) {
  if (typeof prompt !== 'string') return null;
  const text = prompt.trim();
  // 自动标题直接显示在历史列表，比手动确认的建议更保守。
  if (text.length < 8 || text.length > 36 ||
      /[^\p{Script=Han}a-zA-Z0-9 。！!？?，,、.-]|\d{4,}|https?|密码|密钥|口令|验证码|token|secret|password|bearer|api.?key|身份证|电话|手机|地址|账号|邮箱|隐私|保密|机密|私密|sk-|ghp-/iu.test(text)) return null;
  if (!/^(?:请(?:你)?(?:帮我)?|帮我|修复|实现|编写|优化|整理|设计|分析|检查|创建|添加|更新|重构)/u.test(text)) return null;
  const title = text.replace(/^(?:请(?:你)?(?:帮我)?|帮我) */u, '').replace(/[。！!？?]+$/u, '').trim();
  return title.length >= 4 ? title : null;
}

// 首次提交时历史可能还不存在。只接受本次新建会话的一次性空标记，不读对话历史。
export function evaluateHook(input, configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (!isAbsolute(configDir) || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu.test(input?.session_id ?? '') ||
      input.agent_id || !['SessionStart', 'UserPromptSubmit'].includes(input.hook_event_name)) return null;
  const dir = join(configDir, 'wild-session-renamer');
  const marker = join(dir, `${input.session_id}.first`);
  try {
    if (input.hook_event_name === 'SessionStart' && input.source === 'startup' && !input.session_title && !input.agent_type) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isDirectory()) writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
      return null;
    }
    // 恢复、压缩、清空及任何首次提交（包括问候）都会消耗标记。
    if (!lstatSync(dir).isDirectory() || !lstatSync(marker).isFile()) return null;
    unlinkSync(marker);
  } catch { return null; }
  if (input.hook_event_name !== 'UserPromptSubmit' || input.session_title || input.agent_type || input.attachments?.length) return null;
  const title = titleFromPrompt(input.prompt);
  if (!title) return null;
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: title } };
}

function main() {
  try {
    // 即使首条输入很长，也要先消费该会话的标记，以免下一轮被当作首轮。
    const output = evaluateHook(JSON.parse(readFileSync(0, 'utf8')));
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Hook 出错静默放行，避免中断原会话；不记录用户输入。
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main();
