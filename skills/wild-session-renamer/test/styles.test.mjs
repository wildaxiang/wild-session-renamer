import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decide, modelPreference, tryStyle, fitTitle } from '../scripts/naming.mjs';
import { choices, defaults, dateLabel, fieldNames, formats, patternFor, preferences, preview, titleLanguage, lengthRange } from '../scripts/styles.mjs';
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
  for (const template of Object.keys(expected)) {
    const p = { ...smart, template, pattern: '[{category}] {project} · {topic}{action}' };
    assert.equal(await decide(snapshot, p, undefined, answer), expected[template]);
    assert.ok(await decide(snapshot, { ...p, method: 'local' }, undefined, () => assert.fail()));
  }
  assert.equal(dateLabel(new Date(2026, 0, 2)), '01-02');
});

test('自定义格式涵盖预设字段，括号和分类/日期由代码拼接，缺少成果不编造', async () => {
  const configs = {
    middle: 'Orca 会话自动命名插件 · 新版安装与旧版移除',
    bracket: 'Orca 会话自动命名插件（新版安装与旧版移除）',
    dash: '新版安装与旧版移除 — Orca 会话自动命名插件',
    simple: '会话命名',
    category: '开发 · Orca 会话自动命名插件 · 新版安装与旧版移除',
    dated: `${dateLabel()} · 会话命名`,
    outcome: 'Orca 会话自动命名插件 · 已完成插件迁移',
  };
  for (const [format, title] of Object.entries(configs)) {
    const p = { ...smart, template: 'format', format, length: 'long' };
    assert.equal(await decide(snapshot, p, undefined, answer), title);
  }
  assert.equal(await decide({ ...snapshot, messages: [{ role: 'user', text: '请帮我检查登录页布局' }, { role: 'assistant', text: '还未检查。' }] },
    { template: 'format', format: 'outcome' }), null);
  assert.equal(await decide(snapshot, { ...smart, template: 'format', format: 'bracket' }, undefined,
    () => JSON.stringify({ object: 'Orca 插件', summary: '新版安装', title: '注入的错误格式' })), null);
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

test('五种预设共用一条示例，按界面语言、标题语言和标题长度联动', () => {
  assert.deepEqual(Object.keys(choices.template), ['object','natural','topic','category','date','format']);
  for (const language in choices.language) for (const length in choices.length) for (const template in choices.template) {
    const p = { ...defaults, ...smart, template, length, language };
    const title = preview(p, 'en');
    assert.equal(!!title, true);
    assert.ok(!title.includes('{'), title);
  }
  assert.equal(preview({ ...defaults, method: 'smart' }, 'zh'), 'Orca 插件 · 新版安装与旧版移除');
  assert.equal(preview({ ...defaults, method: 'smart' }, 'en'), 'Orca · Plugin migration');
  assert.equal(preview({ ...defaults, method: 'smart', language: 'zh-Hant', template: 'topic' }, 'en'), 'Orca 自動命名外掛');
});

test('自定义要求只影响自定义模式，试用只传虚构内容且不伪造回退预览', async () => {
  const styleText = '保留产品名，以中点分隔。\n例：Orca 插件 · 版本迁移';
  const p = preferences({ ...smart, template: 'free', styleText });
  assert.equal(modelPreference(p).guidance, styleText);
  assert.equal(modelPreference({ ...p, template: 'object' }).guidance, '');
  assert.throws(() => preferences({ ...p, styleText: '账号 person@example.org' }));
  let input;
  const testResult = await tryStyle(p, 'codex', undefined, (context, options) => {
    input = { context, options };
    return JSON.stringify({ title: '周末骑行 · 路线规划与安全清单' });
  });
  assert.equal(input.options.provider, 'codex');
  assert.match(input.context.goal, /骑行/);
  assert.equal(testResult.title, '周末骑行 · 路线规划与安全清单');
  assert.equal((await tryStyle(p, 'claude', undefined, () => { throw new Error(); })).title, null);
  await assert.rejects(tryStyle({ ...p, provider: 'claude' }, 'codex'));
  await assert.rejects(tryStyle({ ...p, method: 'local' }, 'claude'));
  assert.equal(await decide(snapshot, { ...p, styleText: '' }, undefined, () => assert.fail()), null);
});

test('只对超长标题去冗余，不丢否定、不截词、不追加模型调用', async () => {
  assert.equal(fitTitle('关于登录页面 · 进行优化', 'short'), '登录页面 · 优化');
  assert.equal(fitTitle('关于登录页 · 未完成修复', 'short'), '登录页 · 未完成修复');
  assert.equal(fitTitle('关于非常长的唯一专用产品名称与功能问题', 'short'), null);
  assert.equal(fitTitle('关于产品命名', 'medium'), '关于产品命名');
  assert.equal(fitTitle('Update Orca title plugin', 'short'), 'Update Orca title plugin');
  assert.equal(fitTitle('Update the Orca automatic title plugin settings', 'short'), null);
  assert.equal(modelPreference({ ...defaults, language: 'auto' }, 'Fix login button').length, '建议 4～8 个单词，保留完整产品名称');
  assert.equal(modelPreference({ ...defaults, language: 'auto' }, '检查登录按钮').length, '建议 10～25 字，保留完整产品名称');
  assert.deepEqual(lengthRange(titleLanguage('auto', 'ブログを修正'), 'short'), [6, 14]);
  let calls = 0;
  const title = await decide(snapshot, { ...smart, length: 'short' }, undefined, () => { calls++; return '{"object":"关于登录页面","summary":"进行优化"}'; });
  assert.equal(title, '登录页面 · 优化'); assert.equal(calls, 1);
});

test('语言、长度和额外要求影响预览或生成参数，非法配置拒绝', async () => {
  const guidance = '保留产品名';
  for (const language of Object.keys(choices.language)) {
    const p = preferences({ ...smart, language, customLanguage: 'Español', guidance });
    assert.equal(modelPreference(p).language, language === 'custom' ? 'Español' : choices.language[language]);
    assert.equal(modelPreference(p).guidance, guidance);
    assert.ok(preview(p, 'en'));
  }
  for (const length of Object.keys(choices.length)) {
    const p = { ...defaults, ...smart, length };
    assert.equal(!!await decide(snapshot, p, undefined, answer), length !== 'short');
    assert.ok(preview(p, 'en'));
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

test('全部样式、语言及长度的预览通过与写回一致的校验；极简主题和分类前缀边界', async () => {
  const styles = ['object','natural','topic','category','date', ...Object.keys(formats).map(k => 'format:' + k)];
  for (const length in choices.length) for (const language in choices.language) for (const style of styles) {
    const [template,format] = style.split(':');
    const p = preferences({method:'smart',language, length, template, format,customLanguage:'Español'});
    const text = preview(p);
    assert.ok(fitTitle(text,length,language,patternFor(p)),`${style} ${length} ${language}: ${text}`);
    assert.equal(modelPreference(p).pattern,patternFor(p));
  }
  const natural = '规划微信公众号账号定位及首月内容和选题方案';
  assert.equal(await decide(snapshot, {...smart,template:'category'}, undefined, () => JSON.stringify({category:'创作',natural})), `[创作] ${natural}`);
  for (const topic of ['选题','登录页','你好','密钥']) {
    const title = await decide(snapshot, {...smart,template:'topic'}, undefined, () => JSON.stringify({topic}));
    assert.equal(title, ['你好','密钥'].includes(topic) ? null : topic);
  }
});

test('标题语言与模板组合：按指定字段实际产出，日期和分类按正文预算，不能只检查预览',async () => {
  const terms = {auto:'登录页面',zh:'登录页面','zh-Hant':'登入頁面',ja:'ログイン',ko:'로그인화면',en:'Login',custom:'Acceso'};
  for(const [language,term] of Object.entries(terms)) for(const length in choices.length) {
    const word = language === 'custom' ? 'Revisar' : language === 'en' ? 'Review' : language === 'ja' ? '確認' : language === 'ko' ? '검토' : '检查';
    for(const style of ['object','natural','topic','category','date',...Object.keys(formats).map(k=>'format:'+k)]) {
      const [template,format] = style.split(':');const p = preferences({method:'smart',template,format,length,language,customLanguage:'Español'});
      const values = { object:term, summary:word, natural:`${word} ${term}`,category:word, topic:term, result:word };
      const input = Object.fromEntries(fieldNames(p).map(k => [k,values[k]]));
      const title = await decide(snapshot,p,undefined,()=>JSON.stringify(input));
      assert.ok(title?.includes(term), `${language} ${length} ${style}`);
    }
  }
});
