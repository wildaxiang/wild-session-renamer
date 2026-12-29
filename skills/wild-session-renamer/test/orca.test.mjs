import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { automaticOptions, updateConfig, updateHooks } from '../scripts/claude-hook-config.mjs';
import { handle } from '../scripts/automatic.mjs';
import { codexSession } from '../scripts/codex.mjs';
import { version, terminalOf, workspace } from '../scripts/orca.mjs';
import { dateLabel, fieldNames, formats, preferences } from '../scripts/styles.mjs';

function fixture(t, host) {
  const cwd = mkdtempSync(join(tmpdir(), 'wsr-orca-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const opt = automaticOptions(host, join(cwd,'hooks.json'), 'orca');
  updateConfig(opt.config, 'install', opt);
  const id = randomUUID(), orcaSessionId = randomUUID(), worktreeId = `folder:${randomUUID()}`;
  const env = { ORCA_WORKTREE_ID: worktreeId, ORCA_TERMINAL_HANDLE: 'term_fixture', ORCA_TAB_ID: 'tab' };
  const row = { kind: 'terminal', agent: host, orcaSessionId, worktreeId, hostId: 'local', state: 'done', workspace: 'demo',
    title: '你好', terminalHandle: env.ORCA_TERMINAL_HANDLE, paneKey: 'tab:leaf' };
  const term = { handle: row.terminalHandle, worktreeId, connected: true, incarnationId: 'first', executionHostId: 'local',
    agentIdentity: host, tabId: 'tab', leafId: 'leaf', title: 'shell' };
  const prefs = { method: 'smart', template: 'format', format: 'bracket' };
  const state = { title: '', revision: 1, messages: [] };
  const effects = [];
  const runtime = { env, options: () => prefs, cli: async args => {
    const op = args.slice(0, 2).join(' ');
    if (op === 'plugin list') return { plugins: [{ pluginKey: 'local.wild-session-renamer', version, status: 'idle' }] };
    if (op === 'agent list') return { agents: [row], truncated: false };
    if (op === 'agent show') return { kind: 'terminal', orcaSessionId, places: [row] };
    if (op === 'worktree show') return { worktree: { id: worktreeId, hostId: 'local', path: cwd } };
    if (op === 'terminal list') return { terminals: [term], truncated: false, visualLayouts: [{ worktreeId, root: { type: 'group',
      tabs: [{ tabId: 'tab', title: row.title, panes: { type: 'terminal', ...term } }] } }] };
    if (op === 'agent read') return { orcaSessionId, agent: host, kind: 'terminal', state: 'done', limited: true,
      entries: state.messages.map(m => ({ ...m, kind: 'message' })) };
    if (op === 'terminal rename') {
      assert.equal(args[3], row.terminalHandle); row.title = args.at(-1); effects.push('tab');
      return { rename: { handle: term.handle, tabId: term.tabId, title: row.title } };
    }
    throw new Error('unexpected operation');
  } };
  const adapter = { read: async () => structuredClone(state), write: async title => { state.title = title; effects.push('history'); } };
  const input = { session_id: id, cwd, transcript_path: join(cwd, id + '.jsonl') };
  const invoke = (hook_event_name, values, model) => {
    const payload = { ...input, hook_event_name, ...values };
    const session = runtime.rpc ? codexSession(runtime.rpc, payload) : adapter;
    return handle(payload, opt, session, model, runtime);
  };
  const start = (source = 'startup') => invoke('SessionStart', { source });
  async function turn(prompt, change = () => {}, fields = { object: '登录页', summary: '布局检查' }) {
    const round = { [host === 'claude' ? 'prompt_id' : 'turn_id']: randomUUID() };
    if (runtime.thread) runtime.thread.turns[0].id = round.turn_id;
    await invoke('UserPromptSubmit', { ...round, prompt });
    const reply = '已检查登录页布局。';
    state.messages.push({ role: 'user', text: prompt }, { role: 'assistant', text: reply });
    const stop = () => invoke('Stop', { ...round, last_assistant_message: reply }, (ctx, options) => {
      effects.push(options.provider); change(ctx, options); return typeof fields === 'string' ? fields : JSON.stringify(fields);
    });
    await Promise.all([stop(),stop()]);
  }
  return { state, effects, env, row, term, start, turn, runtime, prefs, input,
    status: () => JSON.parse(readFileSync(join(cwd, 'wild-session-renamer', `${host}-${id}.json`))).status };
}

for (const host of ['claude','codex']) {
  test(`${host} 普通文件夹：一次生成分别核验原生历史和 Orca 标签，独立终端及手动改名跳过`, async t => {
    const f = fixture(t, host);
    await f.start(); await f.turn('你好'); await f.turn('请检查登录页布局');
    assert.deepEqual(f.effects, [host,'history','tab']);
    assert.equal(f.row.title, '登录页（布局检查）'); assert.equal(f.state.title, f.row.title);
    assert.equal(f.status(), 'renamed');
    f.row.title = '手动标签'; await f.turn('检查注册页布局');
    assert.equal(f.status(), 'manual'); assert.equal(f.effects.length, 3);
    const outside = fixture(t, host); outside.runtime.env = {}; await outside.start(); await outside.turn('检查项目');
    assert.deepEqual(outside.effects, []);
  });
  test(`${host} 在新终端恢复受管历史，重新核实标签后才续管；手改或不匹配均跳过`, async t => {
    for (const manual of [false, true]) {
      const f = fixture(t, host);
      await f.start(); await f.turn('你好'); await f.turn('请检查登录页布局');
      f.row.terminalHandle = f.env.ORCA_TERMINAL_HANDLE = f.term.handle = 'term_reopened';
      f.term.incarnationId = 'second';
      if (manual) f.row.title = '我的固定标题';
      await f.start('resume');
      await f.turn('分析支付回调', undefined, {object:'支付',summary:'回调分析'});
      assert.equal(f.row.title, manual ? '我的固定标题' : '支付（回调分析）');
      assert.equal(f.effects.length, manual ? 3 : 6);
    }
  });
  test(`${host} 在核对标签期间手动改原生标题，不回写`, async t => {
    const f = fixture(t, host); await f.start(); await f.turn('你好');
    const original = f.runtime.cli;
    let generated = false;
    f.runtime.cli = async args => {
      if (generated && args[0] === 'terminal' && args[1] === 'list') f.state.title = '个人标题';
      return original(args);
    };
    await f.turn('检查登录页布局', () => { generated = true; });
    assert.deepEqual(f.effects,[host]);assert.equal(f.status(), 'manual');
  });
  test(`${host} 新消息、改名、切换偏好、换窗格、关闭插件均不提交过期标题`, async t => {
    for (const action of ['manual','config','pane','off','history']) {
      const f = fixture(t, host); await f.start(); await f.turn('你好');
      await f.turn('检查登录页布局', () => {
        if (action === 'manual') f.row.title = '手动接管';
        if (action === 'config') f.runtime.options = () => ({ ...f.prefs, format: 'dash' });
        if (action === 'pane') f.term.incarnationId = 'other';
        if (action === 'off') f.runtime.options = () => null;
        if (action === 'history') f.state.revision++;
      });
      assert.deepEqual(f.effects, [host], action);
    }
  });
}

test('Codex 线程读写与 Orca 标签分别读回；链接不进入模型或写入请求', async t => {
  const f = fixture(t, 'codex');
  const prompt = '检查登录页布局 https://example.org/?token=123456';
  f.row.title = prompt;
  const thread = f.runtime.thread = { id:f.input.session_id, name:null, source:'cli', cwd:f.input.cwd,
    path:f.input.transcript_path, turns:[{ status:'completed', items:[
      {type:'userMessage',content:[{type:'text',text:prompt}]}, {type:'agentMessage',text:'已检查登录页布局。'}
    ] }] };
  writeFileSync(thread.path, '');
  f.runtime.rpc = async (method, args) => {
    assert.equal(args.threadId, thread.id);
    if (method === 'thread/read') return { thread };
    assert.equal(method, 'thread/name/set'); thread.name = args.name; f.effects.push('history');
  };
  let context;
  await f.start(); await f.turn(prompt, ctx => { context = ctx; });
  assert.deepEqual(f.effects, ['codex','history','tab']);
  assert.doesNotMatch(JSON.stringify(context), /https|example|token|123456/);
  assert.equal(thread.name, '登录页（布局检查）'); assert.equal(f.row.title, thread.name);
});

test('Claude 原生 ai-title：KEEP 时只同步标签，不重写历史，后续手动改标签停止管理', async t => {
  const f = fixture(t, 'claude');
  const title = '公众号内容内核与系列专题规划';
  const prompt = '关于[系列选题](https://example.org/doc?token=123456)，有什么建议？';
  await f.start();
  f.row.title = prompt;
  Object.assign(f.state, { source: 'auto', autoTitle: title });
  let context;
  await f.turn(prompt, ctx => { context = ctx; }, 'KEEP');
  assert.equal(context.title, title);
  assert.doesNotMatch(JSON.stringify(context), /https|example|token|123456/);
  assert.deepEqual(f.effects, ['claude','tab']);
  assert.equal(f.status(), 'synced'); assert.equal(f.row.title, title);
  f.row.title = '手动固定';
  await f.turn('讨论其他方向');
  assert.equal(f.status(), 'manual'); assert.equal(f.effects.length, 2);
});

test('Claude 仅同步也要核对来源、原文、绑定和时效；不能覆盖未知标题', async t => {
  for (const action of ['unsafe','unknown','manual','tab','prompt','answer','native','history','pane','stale']) {
    const f = fixture(t, 'claude');
    await f.start(); await f.turn('你好');
    Object.assign(f.state, { source: 'auto', autoTitle: '公众号专题规划' });
    if (action === 'unsafe') f.state.autoTitle = '参考 https://example.org';
    if (action === 'unknown') f.state.source = 'unknown';
    if (action === 'manual') f.state.title = f.state.autoTitle;
    if (action === 'tab') f.row.title = '固定标题';
    const cli = f.runtime.cli;
    let reads = 0;
    f.runtime.cli = async args => {
      const data = await cli(args);
      if (args[0] === 'agent' && args[1] === 'read') {
        if (action === 'prompt') data.entries.at(-2).text = '讨论策划 https://example.org/other';
        if (action === 'answer' || action === 'history' && ++reads > 1) data.entries.at(-1).text = '另一条回答';
      }
      return data;
    };
    await f.turn('讨论策划 https://example.org/doc', () => {
      if (action === 'native') f.state.autoTitle = '新的原生自动标题';
      if (action === 'pane') f.term.incarnationId = 'new';
      if (action === 'stale') f.state.revision++;
    }, 'KEEP');
    assert.ok(!f.effects.includes('tab') && !f.effects.includes('history'), action);
  }
});

test('显示名相同不能授权，异地、分屏、连接中断或其他代理均拒绝', async t => {
  const f = fixture(t, 'claude');
  const ref = { paneKey: f.row.paneKey, workspaceId: f.row.worktreeId };
  for (const [key, value] of [['connected',false],['agentIdentity','codex'],['executionHostId','remote'],['orphaned',true]]) {
    const old = f.term[key]; f.term[key] = value; assert.equal(await terminalOf(f.runtime.cli, ref), null); f.term[key] = old;
  }
  assert.equal(await terminalOf(async args => {
    const data = await f.runtime.cli(args);
    if (args[0] === 'terminal') data.visualLayouts[0].root.tabs[0].panes = { type: 'split' };
    return data;
  }, ref), null);
});

test('工作区必须与本机绑定，机器人普通聊天需 ID 与非 Home 双重证明', async () => {
  const id = `folder:${randomUUID()}`, chat = { kind: 'chat', orcaSessionId: randomUUID(), workspace: 'sample', title: '你好' };
  const data = { worktree: { id, path: '/tmp/fixture', hostId: 'local', displayName: 'sample' }, botOwned: true };
  const row = { id: chat.orcaSessionId, home: true, closed: false, title: chat.title };
  const cli = async args => args[0] === 'worktree' ? data : { bot: 'sample', chats: [row] };
  assert.equal(await workspace(cli, id, chat), null);
  row.home = false; assert.ok((await workspace(cli, id, chat)).bot);
  row.closed = true; assert.equal(await workspace(cli, id, chat), null);
  row.closed = false; row.id = randomUUID(); assert.equal(await workspace(cli, id, chat), null);
  data.worktree.hostId = 'ssh:other'; assert.equal(await workspace(cli, id, chat), null);
});

test('旧个人 Hook 默认拒绝并存，显式分流只改精确匹配项，卸载完整还原', () => {
  const old = { type: 'command', command: '/usr/bin/python3 -I "$HOME/.claude/hooks/session-title/title.py"', async: true, timeout: 65 };
  const original = { hooks: { Stop: [{ hooks: [old,{ command:'other' }] }] } };
  const options = automaticOptions('claude', join(tmpdir(),'settings.json'), 'orca');
  assert.throws(() => updateHooks(original, 'install', options));
  const configured = updateHooks(original, 'install', { ...options, migrate: true }).settings;
  assert.match(configured.hooks.Stop[0].hooks[0].command, /ORCA_TERMINAL_HANDLE/);
  assert.equal(configured.hooks.Stop[0].hooks[0].async, true);
  assert.deepEqual(updateHooks(configured, 'uninstall', options).settings, original);
});

const allStyles = ['object','natural','topic','category','date', ...Object.keys(formats).map(key => `format:${key}`)];
const expected = ['登录页 · 布局检查','检查登录页布局','登录页布局','[开发] 检查登录页布局',`${dateLabel()} 检查登录页布局`,
  '登录页 · 布局检查','登录页（布局检查）','布局检查 — 登录页','登录页布局','开发 · 登录页 · 布局检查',`${dateLabel()} · 登录页布局`,'登录页 · 已检查'];
for (const host of ['claude','codex']) {
  test(`${host} 同一受管会话连续切换十二种样式和三档长度，逐轮核对模型入参、两端写回和去重`, async t => {
    const f = fixture(t, host); await f.start(); await f.turn('你好');
    const values = {object:'登录页', summary:'布局检查', natural:'检查登录页布局', topic:'登录页布局', category:'[开发]', result:'已检查'};
    let n = 0;
    for (const length of ['short','medium','long']) for (const [i, style] of allStyles.entries()) {
      const [template, format] = style.split(':');
      const provider = ['follow','claude','codex'][n % 3];
      const prefs = preferences({method:'smart', template, format, length, provider});
      f.runtime.options = () => prefs;
      const fields = Object.fromEntries(fieldNames(prefs).map(k => [k, values[k]]));
      const inputs = [];
      await f.turn('请检查登录页布局', (ctx, options) => inputs.push([!!ctx.restyle,options.provider,options.length]), fields);
      assert.deepEqual(inputs, [[n > 0, provider === 'follow' ? host : provider, length]], style);
      assert.equal(f.state.title, expected[i], style); assert.equal(f.row.title, expected[i], style);
      assert.equal(f.effects.length, ++n * 3); assert.equal(f.status(), 'renamed');
    }
    f.runtime.options = () => null; await f.turn('检查登录页布局'); assert.equal(f.effects.length, n * 3);
  });
  test(`${host} 本地模式切换格式不因主题相同跳过，不调用模型，未知标签不能抢写或误锁`, async t => {
    const f = fixture(t, host); await f.start(); f.prefs.method = 'local'; f.row.title = '未知标签';
    await f.turn('请检查登录页布局'); assert.equal(f.status(), 'unverified-tab'); assert.deepEqual(f.effects, []);
    f.row.title = '请检查登录页布局';
    for (const style of allStyles) {
      const [template,format] = style.split(':');
      f.runtime.options = () => preferences({method:'local', template, format, length:'short'});
      const old = f.state.title;
      await f.turn('请检查登录页布局');
      assert.notEqual(f.state.title, old, style); assert.equal(f.state.title, f.row.title); assert.equal(f.status(),'renamed');
    }
    assert.equal(f.effects.length, 24); assert.ok(f.effects.every(x => x === 'history' || x === 'tab'));
  });
  test(`${host} 分类标签超长与不安全返回分开报告；模型保留、取消和手动标题都不能强制重排`, async t => {
    const f = fixture(t, host); await f.start();await f.turn('你好'); await f.turn('检查登录页布局');
    f.prefs.template = 'category';
    for (const [fields, status] of [[{category:'开发',natural:'超长内容'.repeat(8)},'too-long'],
      [{category:'开发',natural:'密钥不应展示'},'unsafe-title'],['KEEP','keep']]) {
      await f.turn('检查登录页布局', undefined, fields); assert.equal(f.status(),status); assert.equal(f.row.title,'登录页（布局检查）');
    }
    f.row.title = '自定义名称';await f.turn('检查登录页布局');assert.equal(f.status(),'manual');
    assert.equal(f.effects.filter(x => x === 'history').length,1);
  });
}


test('新长度下标题仍合适则更新样式记录，不要求下一轮重复更改，也不重写两端',async t => {
  const f = fixture(t,'claude');await f.start();await f.turn('你好');await f.turn('请检查登录页布局');
  f.prefs.length = 'short';const changes = [];
  for (let i=0;i<2;i++) await f.turn('检查登录页布局', ctx => changes.push(!!ctx.restyle));
  assert.deepEqual(changes,[true,false]);assert.equal(f.status(),'unchanged');assert.equal(f.effects.filter(x=>x==='tab').length,1);
});
