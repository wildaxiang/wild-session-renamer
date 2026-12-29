import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { claudeTitleSource, handle } from '../scripts/automatic.mjs';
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
  const filtered = contextFor(messages, text);
  assert.equal(filtered.turns.length, 1);
  assert.equal(filtered.goal, text);
  assert.equal(JSON.stringify(filtered).includes('/home/example'), false);
  assert.equal(contextFor([...messages, ...pair('请核对密码')], text), null);
  const flagged = [...pair('旧任务不应出现在目标里'), ...pair('检查公众号选题')];
  flagged[1].text = '第一轮很长的回答'.repeat(500) + '隐私';
  assert.deepEqual(contextFor(flagged, ''), { goal: '检查公众号选题', title: '', turns: [{user:'检查公众号选题',assistant:'处理完成'}] });
  flagged[3].text = '本轮有敏感线索：密钥';
  assert.equal(contextFor(flagged, ''), null);
  assert.equal(await decide({ messages: pair('检查一下'), title: '' }, {}), null);
  assert.equal(await decide({ messages: pair('检查登录页布局'), title: '修复登录页布局' }, {}), null);
});

test('问句后接两字追问：两轮回复含本机路径，保留安全提问，不发送任何回答或猜测成果', async () => {
  const messages = [...pair('为什么没有收到月度报表'), ...pair('排查')];
  messages[1].text = '已检查路径 /home/example/weekly notes/a.txt';
  messages[3].text = '前文'.repeat(340) + ' ~/example/report.md';
  const snapshot = { agent: 'claude', title: '', messages };
  const calls = [];
  const title = await decide(snapshot, {method:'smart'}, undefined, data => {
    calls.push(data); return JSON.stringify({object:'月度报表', summary:'缺失原因排查'});
  });
  assert.equal(title, '月度报表 · 缺失原因排查');
  assert.deepEqual(calls, [{goal:messages[0].text, title:'', turns:[{ user:messages[0].text, assistant:'' }, { user:'排查', assistant:'' }]}]);
  assert.equal(await decide(snapshot, {}), title);
  assert.equal(await decide(snapshot, { method:'smart',template:'format',format:'outcome' }, undefined, () => calls.push('unexpected')), null);
  for (const extra of [' 密钥', ' user@example.org', ' 1234567', ' https://example.org，密码']) {
    messages[3].text = '/home/example/notes' + extra;
    assert.equal(await decide(snapshot, {method:'smart'}, undefined, () => calls.push('unexpected')), null);
  }
  assert.equal(calls.length, 1);
});

const link = `https://sample.feishu.cn/docx/NEVER_SEND${'x'.repeat(700)}?token=123456&code=(abc)#fragment`;

test('去链先于截断，保留 Markdown 标签和中文正文，不复用纯链接前的旧任务', async () => {
  const question = `整理[系列专题](${link} "说明")，参考${link}、<HTTP://example.org/a>。请规划后续选题`;
  const messages = [...pair(`设计公众号 ${link}`), ...pair(question)];
  messages[3].text = `请看${link}； 结论见[规划](${link})`;
  const data = contextFor(messages, question);
  assert.equal(data.goal, '设计公众号');
  assert.match(data.title, /整理系列专题.*请规划后续选题/);
  assert.match(data.turns.at(-1).assistant, /结论见规划/);
  assert.doesNotMatch(JSON.stringify(data), /https?|example|feishu|NEVER_SEND|xxx|abc|fragment|说明|token|123456/i);
  for (const text of [link, `${link}，<${link}>。`, `[${link}](${link})`, `密码 ${link}`, `[验证码](${link})`,
    `${link}，${'工作'.repeat(400)} user@example.org`, `检查登录 ${link} /Users/test/docs`]) {
    assert.equal(contextFor([...messages, ...pair(text)], ''), null);
  }
  for (const prompt of [`检查[登录页布局](${link})`, `（${link}）请检查登录页布局`, `${link}， 检查登录页布局；${link}`]) {
    assert.equal(await decide({title:'', messages:pair(prompt)}, {}), '登录页布局 · 检查');
  }
  assert.equal(contextFor(pair(`检查登录页 ${link}，密码=abc`), ''), null);
  assert.equal(contextFor(pair('检查登录页 https://example.org/?q=（草稿）&code=abc'), ''), null);
  assert.equal(await decide({title:'', agent:'claude', messages}, {method:'smart'}, undefined,
    () => JSON.stringify({object:'登录页',summary:'https://bad.org'})), null);
});

test('裸链里的中文标点不结束路径、查询或片段：直接核对智能入参和本地标题', async () => {
  async function check(text, expected) {
    const messages = [{role:'user', text}, {role:'assistant', text:'收到方案'}];
    const snapshot = {agent:'claude', title:'', messages};
    const calls = [];
    const smart = await decide(snapshot, {method:'smart'}, undefined, ctx => {
      calls.push(ctx);
      return '{"object":"展览","summary":"规划"}';
    });
    assert.deepEqual(calls, expected ? [{goal:expected, title:'', turns:[{user:expected, assistant:'收到方案'}]}] : []);
    assert.equal(smart, expected ? '展览 · 规划' : null);
    assert.equal(await decide(snapshot, {}), expected ? '展览 · 规划' : null);
  }
  await check('https://example.invalid/a?ref=春季，检查模拟展板', '');
  await check('规划展览 https://example.invalid/a?ref=春季，CANARYPRIVATE', '规划展览');
  await check('https://example.invalid/a?ref=春季（https://example.invalid/b）检查模拟展板', '');
  await check(`${link}，检查登录页布局；${link}`, '');
  await check('规划展览 https://example.invalid/a?ref=春季，密码', '');
  for (const suffix of ['#春季；', '?ref=a#春季。', '/春季、', '?ref=春季：', '?redirect=https://example.invalid/春季！']) {
    const url = `https://example.invalid/a${suffix}CANARYPRIVATE`;
    await check(url, '');
    await check(`规划展览 ${url}`, '规划展览');
    await check(`${url} 规划展览`, '规划展览');
    await check(`<${url}>，规划展览`, '规划展览');
  }
});

test('Claude SDK 的 customTitle 与 ai-title 相同时可接管；同名手改、错会话和坏记录受保护', t => {
  const dir = mkdtempSync(join(tmpdir(), 'wsr-source-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const id = randomUUID(), uuid = randomUUID(), title = '登录页检查';
  const config = join(dir, 'settings.json'), root = join(dir, 'projects', 'example');
  mkdirSync(root, { recursive: true });
  const input = { session_id: id, transcript_path: join(root, `${id}.jsonl`) };
  const source = () => claudeTitleSource(input, config, title, uuid);
  const message = { type: 'assistant', sessionId: id, uuid };
  const ai = { type: 'ai-title', sessionId: id, aiTitle: title };
  const manual = { type: 'custom-title', sessionId: id, customTitle: title };
  const seed = (...rows) => writeFileSync(input.transcript_path, [message, ...rows].map(r => JSON.stringify(r)).join('\n'));
  seed(ai, ai); assert.equal(source(), 'auto');
  assert.equal(claudeTitleSource(input, config, title, randomUUID()), 'unknown');
  seed(ai, manual, ai); assert.equal(source(), 'custom');
  seed(ai, { ...manual, customTitle: '手工名称' }); assert.equal(source(), 'unknown');
  seed({ ...ai, sessionId: randomUUID() }); assert.equal(source(), 'unknown');
  seed(); assert.equal(source(), 'unknown');
  writeFileSync(input.transcript_path, '{'); assert.equal(source(), 'unknown');
});

function fixture(t, host, flags = '', runtime = { env: {} }) {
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
  const start = (source = 'startup', session_title) => handle({ ...common, hook_event_name: 'SessionStart', source, session_title }, opts, adapter, undefined, runtime);
  async function submit(prompt, reply = '处理完成') {
    const turn = randomUUID();
    const payload = { ...common, [host === 'claude' ? 'prompt_id' : 'turn_id']: turn };
    await handle({ ...payload, hook_event_name: 'UserPromptSubmit', prompt }, opts, adapter, undefined, runtime);
    snapshot.messages.push(...pair(prompt));
    snapshot.messages.at(-1).text = reply;
    snapshot.revision = turn;
    return model => handle({ ...payload, hook_event_name: 'Stop', last_assistant_message: reply }, opts, adapter, model, runtime);
  }
  function uninstall() {
    assert.equal(updateConfig(path, 'uninstall', opts), true);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), existing);
  }
  return { start, submit, uninstall, snapshot, writes, path, adapter,
    status: () => JSON.parse(readFileSync(join(cwd, 'wild-session-renamer', `${host}-${id}.json`))).status };
}

for (const host of ['claude', 'codex']) {
  test(`${host} 提交与 Stop 仍用完整原文配对，模型和历史只收到去链内容`, async t => {
    const f = fixture(t, host, 'smart');
    await f.start();
    const calls = [];
    const model = ctx => { calls.push(ctx); return '{"object":"公众号","summary":"选题规划"}'; };
    await (await f.submit(link))(model);
    await (await f.submit(`[公众号](${link})，规划选题`, `已完成 ${link}`))(model);
    assert.deepEqual(calls, [{goal:'公众号，规划选题', title:'', turns:[{user:'公众号，规划选题', assistant:'已完成'}]}]);
    assert.deepEqual(f.writes, ['公众号 · 选题规划']);
  });
  test(`${host} 共享样式下一轮生效，未授权 AI 只做本地提取，不读取 Orca 会话`, async t => {
    let state = { method:'smart', template:'format', format:'bracket' };
    const runtime = { env:{}, bridgeState:()=>state, cli:()=>assert.fail('不能操作 Orca') };
    const f = fixture(t, host, 'shared:', runtime);
    await f.start();
    const before = readFileSync(f.path,'utf8');
    for (const next of [state, { template:'topic' }, 'paused']) {
      state = next;
      await (await f.submit('请帮我检查登录页布局'))(() => assert.fail('不能外发'));
    }
    assert.deepEqual(f.writes, ['登录页布局（检查）','登录页布局','登录页布局 · 检查']);
    assert.equal(readFileSync(f.path,'utf8'),before);
  });
  test(`${host} 面板保存时不回退到独立 AI，保存后继续跟随`, async t => {
    let state='saving';
    const f=fixture(t,host,'shared:smart',{env:{},bridgeState:()=>state});
    await f.start();
    const calls=[];
    await (await f.submit('检查登录页布局'))(()=>calls.push('意外调用'));
    assert.equal(f.status(),'paused');
    state={method:'local',template:'topic'};
    await (await f.submit('检查登录页布局'))(()=>calls.push('意外调用'));
    assert.deepEqual(calls,[]);
    assert.deepEqual(f.writes,['登录页布局']);
  });
  test(`${host} 跟随授权的模型、语言和长度；偏好改变时丢弃迟到结果`, async t => {
    let state = { method:'smart', language:'zh', length:'long', provider:host };
    const f = fixture(t,host,'shared:smart',{env:{},bridgeState:()=>state});
    await f.start();
    const calls=[];
    await (await f.submit('检查登录页布局'))((_,p)=>{
      calls.push([p.provider,p.language,p.length]);
      state = { ...state, length:'short' };
      return JSON.stringify({object:'登录页布局',summary:'登录表单与交互细节检查'});
    });
    assert.deepEqual(calls,[[host,'zh','long']]);
    assert.deepEqual(f.writes,[]);
    assert.equal(f.status(),'stale');
    state = {method:'smart',provider:host==='claude'?'codex':'claude',template:'topic'};
    await (await f.submit('修复微信登录回调'))(()=>calls.push('越权'));
    assert.equal(calls.length,1);
    assert.deepEqual(f.writes,['微信登录回调']);
  });
  test(`${host} 区分隐私过滤、模型保留与无效返回，并允许后续有效问答命名`, async t => {
    const f = fixture(t, host, 'smart');
    await f.start();
    await (await f.submit('检查报表', '已找到密钥'))(() => 'KEEP');
    assert.equal(f.status(), 'filtered');
    await (await f.submit('检查周报', '文件：/home/demo/report.txt'))(() => 'KEEP');
    assert.equal(f.status(), 'keep');
    await (await f.submit('检查日报'))(() => '格式不合格');
    assert.equal(f.status(), 'invalid-response');
    await (await f.submit('检查月报', '文件：/home/demo/report.txt'))(() => JSON.stringify({object:'月报',summary:'生成检查'}));
    assert.equal(f.status(), 'renamed'); assert.deepEqual(f.writes, ['月报 · 生成检查']);
  });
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
  const prior = { id: randomUUID(), status: 'completed', items: [
    { type: 'userMessage', content: [{ type: 'image' }] }, { type: 'agentMessage', text: '旧附件不可见' }
  ] };
  thread.turns.unshift(prior);
  assert.deepEqual((await adapter.read()).messages, pair('检查登录页布局'));
  thread.turns.shift();
  thread.turns[0].items[0].content.push({ type: 'image' });
  assert.equal(await adapter.read(), null);
  thread.turns[0].items[0].content.pop();
  delete thread.name;
  assert.equal(await adapter.read(), null);
  thread.name = null;
  thread.turns[0].status = 'inProgress';
  assert.equal(await adapter.read(), null);
  thread.turns[0].status = 'completed';
  thread.id = randomUUID();
  assert.equal(await adapter.read(), null);
});
