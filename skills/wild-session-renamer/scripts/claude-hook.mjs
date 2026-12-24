#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { realpathSync, readFileSync, existsSync } from 'node:fs';

export function titleFromPrompt(prompt) {
  if (typeof prompt !== 'string') return null;
  const lines = prompt.trim().split(/\r?\n/u);
  if (lines.length !== 1) return null;
  const text = lines[0].trim();
  // 仅对明确、短小、无敏感线索的首条任务请求给出候选，不调用网络或模型。
  if (text.length < 8 || text.length > 36 ||
      /[\x00-\x1f\x7f@:/\\]|\d{4,}|https?|密码|密钥|token|api.?key|身份证|电话|地址|账号/iu.test(text)) return null;
  if (!/^(?:请|帮我|修复|实现|编写|优化|整理|设计|分析|检查|创建|添加|更新|重构)/u.test(text)) return null;
  return text.replace(/^(?:请(?:帮我)?|帮我)/u, '').replace(/[。！!？?]+$/u, '').trim() || null;
}

export function isFirstPrompt(input) {
  if (!input?.transcript_path || !existsSync(input.transcript_path)) return false;
  try {
    const lines = readFileSync(input.transcript_path, 'utf8').trim().split('\n');
    if (lines.length > 20) return false;
    let userCount = 0;
    for (const line of lines) {
      const item = JSON.parse(line);
      if (item.type === 'assistant' || item.type === 'custom-title' || item.type === 'summary') return false;
      if (item.type === 'user' && ++userCount > 1) return false;
    }
    return userCount === 1;
  } catch { return false; }
}

export function evaluateHook(input, firstPrompt = isFirstPrompt(input)) {
  if (!input || input.hook_event_name !== 'UserPromptSubmit' || !input.session_id ||
      !input.transcript_path || input.session_title || input.agent_type || !firstPrompt) return null;
  const title = titleFromPrompt(input.prompt);
  if (!title) return null;
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: title } };
}

async function main() {
  let text = '';
  try {
    for await (const chunk of process.stdin) {
      text += chunk;
      if (text.length > 262144) return;
    }
    const output = evaluateHook(JSON.parse(text));
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    // Hook 出错静默放行，避免中断原会话；不记录用户输入。
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
