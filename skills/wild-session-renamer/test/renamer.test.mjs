import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateHook, titleFromPrompt } from '../scripts/claude-hook.mjs';
import { parseArgs, rename } from '../scripts/claude-rename.mjs';
import { updateHooks, updateConfig } from '../scripts/claude-hook-config.mjs';

const id = '123e4567-e89b-42d3-a456-426614174000';

test('短首条任务可命名，寒暄、长文和敏感信息放弃命名', () => {
  assert.equal(titleFromPrompt('请帮我修复会话命名工具'), '修复会话命名工具');
  for (const prompt of ['你好', '请帮我看一下 https://example.com', '请联系 somebody@example.com', '请帮我处理密码1234', '请帮我\n更新内容']) {
    assert.equal(titleFromPrompt(prompt), null);
  }
  for (const prompt of ['请整理 password abcdef', '请帮我处理验证码是三二一', '请分析项目\u202e标题问题', '请帮我调整' + '按钮'.repeat(30)]) assert.equal(titleFromPrompt(prompt), null);
});

test('历史尚未落盘时首轮生效，不跨会话、不重复、尊重手动标题和恢复', () => {
  const folder = mkdtempSync(join(tmpdir(), 'wild-session-hook-'));
  try {
    const start = { hook_event_name: 'SessionStart', session_id: id, source: 'startup' };
    const input = { hook_event_name: 'UserPromptSubmit', session_id: id, prompt: '请帮我修复会话命名工具' };
    const run = event => evaluateHook(event, folder);
    assert.equal(run(input), null);
    run(start);
    assert.equal(run({ ...input, session_id: '00000000-0000-4000-8000-000000000001' }), null);
    assert.equal(run(input).hookSpecificOutput.sessionTitle, '修复会话命名工具');
    assert.equal(run(input), null);
    for (const change of [{ prompt: '你好' }, { session_title: '人工标题' }, { attachments: [{}] }]) {
      run(start);
      assert.equal(run({ ...input, ...change }), null);
      assert.equal(run(input), null);
    }
    for (const source of ['resume', 'clear', 'fork', 'compact']) {
      run(start);
      run({ ...start, source });
      assert.equal(run(input), null);
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('临时文件冲突、损坏配置与悬空链接均不覆盖', () => {
  const folder = mkdtempSync(join(tmpdir(), 'wild-config-'));
  try {
    const path = join(folder, 'settings.json');
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, '保留');
    assert.throws(() => updateConfig(path, 'install'), /EEXIST/);
    assert.equal(readFileSync(temp, 'utf8'), '保留');
    writeFileSync(path, '{');
    assert.throws(() => updateConfig(path, 'install'), SyntaxError);
    assert.equal(readFileSync(path, 'utf8'), '{');
    const link = join(folder, 'link');
    symlinkSync(join(folder, 'missing'), link);
    assert.throws(() => updateConfig(link, 'install'), /符号链接/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('安装与卸载只修改自身 Hook，重复执行幂等', () => {
  const original = { model: 'test', hooks: { UserPromptSubmit: [{ hooks: [{ command: 'existing' }] }], Stop: [{ hooks: [{ command: 'other' }] }] } };
  const installed = updateHooks(original, 'install');
  assert.equal(installed.settings.hooks.UserPromptSubmit.length, 2);
  assert.equal(updateHooks(installed.settings, 'install').changed, false);
  const removed = updateHooks(installed.settings, 'uninstall').settings;
  assert.deepEqual(removed, original);
  assert.deepEqual(original.hooks.UserPromptSubmit.length, 1);
  const moved = JSON.parse(JSON.stringify(installed.settings));
  moved.hooks.UserPromptSubmit[1].hooks[0].command = "node '/old/location/claude-hook.mjs' # wild-session-renamer:claude-hook:v1";
  assert.deepEqual(updateHooks(moved, 'uninstall').settings, original);
});

test('只写指定的临时配置，不触碰其他文件', () => {
  const folder = mkdtempSync(join(tmpdir(), 'wild-session-renamer-'));
  try {
    const path = join(folder, 'settings.json');
    writeFileSync(path, '{"theme":"dark"}\n');
    assert.equal(updateConfig(path, 'install'), true);
    assert.equal(updateConfig(path, 'install'), false);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).theme, 'dark');
    assert.equal(updateConfig(path, 'uninstall'), true);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { theme: 'dark' });
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('UUID、标题校验；已有名称未授权拒绝覆盖', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wild-session-renamer-'));
  try {
    const options = parseArgs(['--session-id', id, '--directory', dir, '--title', '新标题']);
    const session = { sessionId: id, cwd: dir, customTitle: '手动旧标题' };
    let count = 0;
    const sdk = { listSessions: async () => [session], renameSession: async () => { count++; session.customTitle = '新标题'; } };
    await assert.rejects(rename(options, sdk), /已存在/);
    assert.equal(count, 0);
    await assert.rejects(rename({ ...options, '--replace-title': '过期标题' }, sdk), /已存在|标题已变化/);
    assert.match(await rename({ ...options, '--replace-title': '手动旧标题' }, sdk), /已将/);
    assert.equal(count, 1);
    assert.throws(() => parseArgs(['--session-id', 'oops', '--directory', dir, '--title', '标题']), /UUID/);
    assert.throws(() => parseArgs(['--session-id', id, '--directory', dir, '--title', '标题\n恶意']), /控制字符/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
