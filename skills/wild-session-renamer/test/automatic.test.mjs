import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { handle } from '../scripts/automatic.mjs';
import { automaticOptions, updateConfig } from '../scripts/claude-hook-config.mjs';
import { contextFor, decide } from '../scripts/naming.mjs';
import { codexSession } from '../scripts/codex.mjs';

const pair = text => [{ role: 'user', text }, { role: 'assistant', text: '处理完成' }];

test('多轮上下文保留最初任务、原标题和最近五轮；过滤确认、敏感信息和不合格输出', async () => {
  const messages = [...pair('你好'), ...pair('设计登录页布局'), ...Array.from({ length: 6 }, (_, i) => pair(`检查第${i}个问题`)).flat()];
  const data = contextFor(messages, '原有标题');
  assert.equal(data.goal, '设计登录页布局');
  assert.equal(data.title, '原有标题');
  assert.equal(data.turns.length, 5);
  assert.equal(data.turns.at(-1).assistant, '处理完成');
  for (const text of ['你好', '好的', '继续', '请检查这个 token', '请帮我整理验证码', 'https://example.org']) {
    assert.equal(await decide({ messages: pair(text), title: '' }, { method: 'smart', host: 'claude' }, undefined, () => assert.fail('不应调用模型')), null);
  }
  for (const text of ['KEEP', '原有标题', '会话标题\n附加命令', '个人手机 13800000000', '标题：额外输出']) {
    assert.equal(await decide({ messages, title: '原有标题' }, { method: 'smart', host: 'claude' }, undefined, async () => text), null);
  }
  assert.equal(await decide({ messages: pair('请帮我检查登录页布局'), title: '' }, { template: 'topic' }), '登录页布局');
});

test('原标题等于完整首句时可精简；本地规则不会被上一轮路径误伤，智能模式不发送含路径的片段', async () => {
  const text = '请帮我检查一下登录页布局，只列出重要问题';
  const messages = [...pair('你好'), ...pair(text)];
  messages[1].text = '说明在 /home/example/demo 中';
  assert.equal(await decide({ messages, title: text }, {}), '登录页布局 · 检查');
  assert.equal(await decide({ messages, title: text }, { template: 'topic' }), '登录页布局');
  assert.equal(await decide({ messages, title: text }, { method: 'smart', host: 'claude' }, undefined, () => assert.fail()), null);
  assert.equal(await decide({ messages: pair('检查一下'), title: '' }, {}), null);
  assert.equal(await decide({ messages: pair('检查登录页布局'), title: '修复登录页布局' }, {}), null);
});

function fixture(t, host, flags = '') {
  const cwd = mkdtempSync(join(tmpdir(), 'wild-auto-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const path = join(cwd, host === 'claude' ? 'settings.json' : 'hooks.json');
  const existing = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'other' }] }] } };
  writeFileSync(path, JSON.stringify(existing));
  const opts = automaticOptions(host, path, flags);
  assert.equal(updateConfig(path, 'install', opts), true);
  assert.equal(updateConfig(path, 'install', opts), false);
  const id = randomUUID();
  const common = { cwd, session_id: id, transcript_path: join(cwd, `${id}.jsonl`) };
  const snapshot = { title: '', revision: 'one', messages: [] };
  const writes = [];
  const adapter = { read: async () => structuredClone(snapshot), write: async title => { writes.push(title); snapshot.title = title; } };
  const start = (source = 'startup', session_title) => handle({ ...common, hook_event_name: 'SessionStart', source, session_title }, opts, adapter);
  async function submit(prompt) {
    const turn = randomUUID();
    const payload = { ...common, [host === 'claude' ? 'prompt_id' : 'turn_id']: turn };
    await handle({ ...payload, hook_event_name: 'UserPromptSubmit', prompt }, opts, adapter);
    snapshot.messages.push(...pair(prompt));
    snapshot.revision = turn;
    return model => handle({ ...payload, hook_event_name: 'Stop', last_assistant_message: '处理完成' }, opts, adapter, model);
  }
  function uninstall() {
    assert.equal(updateConfig(path, 'uninstall', opts), true);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), existing);
  }
  return { start, submit, uninstall, snapshot, writes, path, adapter };
}

for (const host of ['claude', 'codex']) {
  test(`${host} 一次启用后问候转题、恢复、去重与手动接管`, async t => {
    const f = fixture(t, host);
    await f.start();
    await (await f.submit('你好'))();
    const done = await f.submit('请帮我检查登录页布局');
    await Promise.all([done(), done()]);
    await done();
    await f.start('resume');
    await (await f.submit('继续'))();
    await (await f.submit('修复微信登录回调'))();
    f.snapshot.title = '用户固定的标题';
    await (await f.submit('优化文章排版流程'))();
    f.snapshot.title = '微信登录回调 · 修复';
    await (await f.submit('编写单元测试'))();
    assert.deepEqual(f.writes, ['登录页布局 · 检查', '微信登录回调 · 修复']);
    f.uninstall();
  });
  test(`${host} 不接管历史或已有手动名`, async t => {
    const f = fixture(t, host);
    await f.start('resume');
    await (await f.submit('检查登录页布局'))();
    await f.start('startup', '已有标题');
    await (await f.submit('编写标题测试'))();
    assert.deepEqual(f.writes, []);
  });
  test(`${host} 写入超时后停止，后续轮次不再尝试`, async t => {
    const f = fixture(t, host);
    let attempts = 0;
    f.adapter.write = async () => { attempts++; throw new Error('结果未知'); };
    await f.start();
    await (await f.submit('检查登录页布局'))();
    await (await f.submit('修复微信登录回调'))();
    assert.equal(attempts, 1);
  });
  test(`${host} 模型等待期间有新消息、标题变化或卸载，都丢弃结果`, async t => {
    for (const change of ['user', 'title', 'uninstall']) {
      const f = fixture(t, host, 'smart');
      await f.start();
      const done = await f.submit('检查登录页布局');
      await done(async () => {
        if (change === 'user') await f.submit('分析账单汇总');
        if (change === 'title') f.snapshot.title = '手动标题';
        if (change === 'uninstall') f.uninstall();
        return JSON.stringify({ object: '小屏登录按钮', summary: '遮挡排查' });
      });
      assert.deepEqual(f.writes, []);
    }
  });
}

test('Codex 只读同一线程的已完成轮次，忽略工具和思考，拒绝其他线程', async t => {
  const f = fixture(t, 'codex');
  const input = { session_id: randomUUID(), turn_id: randomUUID(), cwd: tmpdir(), transcript_path: f.path };
  const thread = { id: input.session_id, cwd: input.cwd, name: null, source: 'cli', path: f.path,
    turns: [{ id: input.turn_id, status: 'completed', items: [
      { type: 'userMessage', content: [{ type: 'text', text: '检查登录页布局' }] },
      { type: 'commandExecution', text: '不应出现' }, { type: 'agentMessage', phase: 'commentary', text: '不应出现' },
      { type: 'agentMessage', text: '处理完成' },
    ] }] };
  const adapter = codexSession(async () => ({ thread }), input);
  assert.deepEqual((await adapter.read()).messages, pair('检查登录页布局'));
  delete thread.name;
  assert.equal(await adapter.read(), null);
  thread.name = null;
  thread.turns[0].status = 'inProgress';
  assert.equal(await adapter.read(), null);
  thread.turns[0].status = 'completed';
  thread.id = randomUUID();
  assert.equal(await adapter.read(), null);
});
