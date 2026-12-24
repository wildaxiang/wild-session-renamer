import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decide, modelPreference } from '../scripts/naming.mjs';
import { choices, defaults, dateLabel, fieldNames, preferences, preview } from '../scripts/styles.mjs';
import { automaticOptions, updateHooks } from '../scripts/claude-hook-config.mjs';
import { isolatedTitle } from '../scripts/codex.mjs';

const snapshot = { agent: 'codex', title: '', project: 'Demo', messages: [
  { role: 'user', text: '请帮我检查登录页布局' }, { role: 'assistant', text: '已检查登录页布局。' },
] };
const smart = { method: 'smart' };
const fields = { object: 'Orca 会话自动命名插件', summary: '新版安装与旧版移除', topic: '会话命名', action: '迁移',
  natural: '会话插件迁移', task: '迁移会话插件', category: '开发', result: '已完成插件迁移' };
const answer = (_, p) => JSON.stringify(Object.fromEntries(fieldNames(p).map(k => [k, fields[k]])));

test('八种模板在本地拼接，保留旧版中点格式、日期、分类和组合变量', async () => {
  const expected = { object: 'Orca 会话自动命名插件 · 新版安装与旧版移除', natural: '会话插件迁移', action: '迁移会话插件', topic: '会话命名',
    result: '已完成插件迁移', category: '[开发] 会话插件迁移', date: `${dateLabel()} 会话插件迁移`, custom: '[开发] Demo · 会话命名迁移' };
  for (const template of Object.keys(choices.template)) {
    const p = { ...smart, template, pattern: '[{category}] {project} · {topic}{action}' };
    assert.equal(await decide(snapshot, p, undefined, answer), expected[template]);
    assert.ok(await decide(snapshot, { ...p, method: 'local' }, undefined, () => assert.fail()));
  }
  assert.equal(dateLabel(new Date(2026, 0, 2)), '01-02');
});

test('跟随源工具或显式指定；失败只回退本地，不切换服务、不把项目元数据发给模型', async () => {
  for (const agent of ['claude', 'codex']) for (const provider of ['follow', 'claude', 'codex']) {
    const calls = [];
    const result = await decide({ ...snapshot, agent }, { ...smart, provider }, undefined, (ctx, p) => {
      calls.push(p.provider);
      assert.equal(ctx.project, undefined);
      throw new Error('不可用');
    });
    assert.deepEqual(calls, [provider === 'follow' ? agent : provider]);
    assert.equal(result, '登录页布局 · 检查');
  }
});

test('KEEP、无效字段、敏感内容和被取消的请求不触发本地改名', async () => {
  for (const result of ['KEEP', '{}', '标题: 不安全', '{"object":"Orca","summary":"API Key"}',
    '{"object":"Orca","summary":"{date}"}', '{"object":"Orca","summary":"测试","keep":true}']) {
    assert.equal(await decide(snapshot, smart, undefined, () => result), null);
  }
  const job = new AbortController();
  assert.equal(await decide(snapshot, smart, job.signal, () => { job.abort(); throw new Error(); }), null);
  assert.equal(await decide({ ...snapshot, messages: [snapshot.messages[0], {role: 'assistant', text: '还没有做'}] }, { template: 'result' }), null);
});

test('语言、四档长度和额外要求影响预览或生成参数，非法配置拒绝', async () => {
  const guidance = '保留产品名';
  for (const language of Object.keys(choices.language)) {
    const p = preferences({ ...smart, language, customLanguage: 'Español', guidance });
    assert.equal(modelPreference(p).language, language === 'custom' ? 'Español' : choices.language[language]);
    assert.equal(modelPreference(p).guidance, guidance);
    assert.ok(preview(p));
  }
  for (const length of Object.keys(choices.length)) {
    const p = { ...defaults, ...smart, length };
    assert.equal(!!await decide(snapshot, p, undefined, answer), length !== 'short');
    assert.ok(preview(p));
  }
  for (const pattern of ['{bad}', '{topic}{', '{date}', '{project}', '{object}\n{action}', '$(run) {topic}']) assert.throws(() => preferences({ pattern }));
});

test('Codex 未明确确认隔离、空工具和只读权限时不传正文', async () => {
  const good = { isolatedDynamicTools: true, thread: { ephemeral: true, id: 'temporary' }, approvalPolicy: 'never',
    sandbox: { type: 'readOnly', networkAccess: false }, runtimeWorkspaceRoots: [], instructionSources: [] };
  for (const patch of [{ isolatedDynamicTools: undefined }, { thread: { id: 't', ephemeral: false } }, { instructionSources: ['file'] }, { sandbox: { type: 'readOnly', networkAccess: true } }]) {
    const calls = [];
    await assert.rejects(isolatedTitle(async (method, params) => {
      calls.push(method); assert.equal(JSON.stringify(params).includes('正文标识'), false);
      assert.deepEqual(params.dynamicTools, []); assert.deepEqual(params.environments, []);
      assert.equal(params.config['features.hooks'], false); return { ...good, ...patch };
    }, tmpdir(), '系统要求', { text: '正文标识' }));
    assert.deepEqual(calls, ['thread/start']);
  }
});

test('命名配置可往返、不会把自定义内容作为命令，遇到个人 Hook 停止安装', () => {
  const path = join(tmpdir(), 'config.json');
  const value = { ...smart, provider: 'codex', language: 'zh-Hant', template: 'custom', pattern: '{topic} · {action}', guidance: "优先保留 'Orca'" };
  const options = automaticOptions('claude', path, JSON.stringify(value));
  assert.ok(!options.command.includes(value.guidance));
  assert.deepEqual(automaticOptions('claude', path, options.command.match(/'(v3:[\w-]+)'/)[1]), options);
  for (const command of ['python3 session-title/title.py', 'python3 session-naming.py', 'oil-codex-title']) {
    const existing = { hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } };
    assert.throws(() => updateHooks(existing, 'install', options), /其他命名/);
    assert.equal(updateHooks(existing, 'uninstall', options).changed, false);
  }
});
