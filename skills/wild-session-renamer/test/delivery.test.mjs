import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { automaticOptions, updateHooks } from '../scripts/claude-hook-config.mjs';
import { pluginActive, standalonePreferences } from '../scripts/orca.mjs';
import { decide } from '../scripts/naming.mjs';

function box(t) {
  const home = mkdtempSync(join(tmpdir(), "wsr user's test-"));
  t.after(() => rmSync(home, { recursive:true, force:true }));
  mkdirSync(join(home,'.codex'));
  const env = { HOME:home, PATH:home, CODEX_HOME:join(home,'.codex') };
  writeFileSync(join(home,'codex'), '#!/bin/sh\nexit 1\n', { mode:0o700 });
  const config = join(home,'.codex','hooks.json');
  const setup = (...args) => spawnSync(process.execPath,[fileURLToPath(new URL('../install.mjs',import.meta.url)), ...args],{ env, encoding:'utf8', timeout:15000 });
  return { home, config, setup, env };
}

test('单入口：含空格和引号的全新目录安装、备份、重复安装、停用不动其他命令', t => {
  const {home,config,setup}=box(t);
  const original = { hooks:{ Stop:[{ hooks:[{type:'command',command:'other'}] }] } };
  writeFileSync(config,JSON.stringify(original));
  const first=setup('install','codex');assert.equal(first.status,0,first.stderr);
  assert.ok(existsSync(join(home,'.agents','skills','wild-session-renamer','SKILL.md')));
  const backup=first.stdout.split('\n').find(line=>line.startsWith('配置备份：')).slice('配置备份：'.length);
  assert.deepEqual(JSON.parse(readFileSync(backup)),original);
  const second=setup('install','codex'); assert.equal(second.status,0); assert.match(second.stdout,/无需修改/);
  assert.match(setup('status','codex').stdout,/3\/3/);
  assert.equal(setup('uninstall','codex').status,0);assert.deepEqual(JSON.parse(readFileSync(config)),original);
});

test('单参数安装默认开启本地结构化命名，升级保留偏好及停用状态', t => {
  const {config,setup}=box(t);
  const result=setup('codex');
  assert.equal(result.status,0,result.stderr);
  assert.match(setup('status','codex').stdout,/3\/3.*本地提取.*结构化/);
  assert.equal(setup('install','codex','smart,zh,short').status,0);
  const before=readFileSync(config,'utf8');
  assert.equal(setup('codex').status,0);
  assert.equal(readFileSync(config,'utf8'),before);
  assert.equal(setup('uninstall','codex').status,0);
  assert.match(setup('install','codex').stdout,/保留停用/);
  assert.match(setup('status','codex').stdout,/0\/3/);
  assert.equal(setup('install','codex','{}').status,0);
  assert.match(setup('status','codex').stdout,/3\/3.*本地提取/);
});

test('升级时不覆盖缺失或重复的事件', t => {
  const {config,setup}=box(t);
  assert.equal(setup('codex').status,0);
  const settings=JSON.parse(readFileSync(config));
  const stop=settings.hooks.Stop[0];
  for (const groups of [[],[stop,stop]]) {
    settings.hooks.Stop=groups;
    const before=JSON.stringify(settings);
    writeFileSync(config,before);
    assert.notEqual(setup('codex').status,0);
    assert.equal(readFileSync(config,'utf8'),before);
  }
});

test('共享可逆、重复操作幂等，升级不重置；拒绝接管停用状态', t => {
  const {home,config,setup}=box(t);
  assert.notEqual(setup('share','codex').status,0);
  assert.equal(existsSync(config),false);
  assert.equal(setup('install','codex','smart,short,zh').status,0);
  const original=readFileSync(config,'utf8');
  const share=setup('share','codex');
  assert.equal(share.status,0,share.stderr);
  assert.match(share.stdout,/未发现面板偏好.*AI 智能命名.*简短/);
  const shared=readFileSync(config,'utf8');
  assert.notEqual(shared,original);
  const dir=join(home,'.config','wild-session-renamer');mkdirSync(dir,{recursive:true});
  const file=join(dir,'orca.json');
  writeFileSync(file,JSON.stringify({version:'0.7.4',protocol:1,active:true,prefs:{template:'format',format:'bracket'}}),{mode:0o600});
  assert.match(setup('status','codex').stdout,/共享 Orca 偏好.*本地提取.*对象（核心事项）/);
  assert.equal(setup('share','codex').status,0);
  assert.equal(setup('codex').status,0);
  assert.equal(readFileSync(config,'utf8'),shared);
  writeFileSync(file,JSON.stringify({version:'0.7.5',protocol:1,active:false,saving:true}));
  assert.match(setup('status','codex').stdout,/正在保存偏好/);
  writeFileSync(file,'{');
  assert.match(setup('status','codex').stdout,/偏好无效.*本地提取/);
  assert.equal(setup('unshare','codex').status,0);
  assert.equal(readFileSync(config,'utf8'),original);
  assert.equal(setup('uninstall','codex').status,0);
  assert.notEqual(setup('share','codex').status,0);
  assert.match(setup('status','codex').stdout,/0\/3/);
});

test('仅 Orca 安装不能因共享扩大范围', t => {
  const {config,setup}=box(t);
  assert.equal(setup('codex').status,0);
  const existing=JSON.parse(readFileSync(config));
  const cmd=existing.hooks.Stop[0].hooks[0].command;
  const before=JSON.stringify(existing).replaceAll(cmd.match(/v3:[\w-]+/)[0],'orca');
  writeFileSync(config,before);
  for(const action of ['share','unshare']) assert.match(setup(action,'codex').stderr,/仅限 Orca/);
  assert.equal(readFileSync(config,'utf8'),before);
});

test('独立授权按实际模型来源匹配；损坏和不兼容的面板不能触发 AI', () => {
  const opts=automaticOptions('claude','/tmp/settings.json','shared:{"method":"smart","provider":"codex","length":"short"}');
  for (const state of ['missing','paused']) assert.equal(standalonePreferences(opts,state).prefs.length,'short');
  for (const state of ['incompatible','invalid']) assert.equal(standalonePreferences(opts,state).prefs.method,'local');
  for (const provider of ['follow','claude','codex']) {
    const {prefs}=standalonePreferences(opts,{method:'smart',provider});
    assert.equal(prefs.method,provider==='codex'?'smart':'local');
  }
  assert.equal(standalonePreferences({...opts,shared:false},{method:'local'}).prefs.method,'smart');
});

test('没有面板授权时不改旧配置；拒绝覆盖未知同名目录', t => {
  const {home,config,setup}=box(t);writeFileSync(config,'{}');
  assert.notEqual(setup('install','codex','orca').status,0);
  assert.equal(readFileSync(config,'utf8'),'{}');
  const dir=join(home,'.agents','skills','wild-session-renamer');mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'SKILL.md'),'existing');assert.notEqual(setup('install','codex').status,0);
  assert.equal(readFileSync(join(dir,'SKILL.md'),'utf8'),'existing');
});

test('旧方案仅在初次联动前或 Orca 外执行；明确暂停不能重新激活旧方案', t => {
  const {home,config,env}=box(t);
  const previous='/usr/bin/python3 -I "$HOME/.claude/hooks/session-title/title.py"';
  const old={hooks:{ Stop:[{hooks:[{type:'command',command:previous}]}] }};
  const opts={...automaticOptions('claude',config,'orca'),migrate:true};
  const route=updateHooks(old,'install',opts).settings.hooks.Stop[0].hooks[0].command.replace(previous,'printf old');
  const run=extra=>spawnSync('/bin/sh',['-c',route],{env:{...env,...extra},encoding:'utf8'}).stdout;
  assert.equal(run({ORCA_TERMINAL_HANDLE:'term_demo'}),'old');
  const dir=join(home,'.config','wild-session-renamer');mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'orca.json'),'{"active":false}');
  assert.equal(run({ORCA_TERMINAL_HANDLE:'term_demo'}),'');assert.equal(run({ORCA_STRUCTURED_SESSION:'1'}),'');assert.equal(run({}),'old');
});

test('本地安装和发布者安装都能识别；拒绝版本不兼容、禁用和多实例', () => {
  const plugin={pluginKey:'wildaxiang.wild-session-renamer',status:'running',version:'0.7.0'};
  assert.ok(pluginActive({plugins:[plugin]}));
  assert.ok(!pluginActive({plugins:[plugin,plugin]}));
  assert.ok(!pluginActive({plugins:[{...plugin,status:'disabled'}]}));
  assert.ok(!pluginActive({plugins:[{...plugin,version:'0.6.0'}]}));
});

test('先交代公众号背景再提任务，默认本地模式也提取到对象和任务',async()=>{
  const messages=[{role:'user',text:'我准备做一个微信公众号，分享工具经验，请帮我规划一下账号定位和选题。'},{role:'assistant',text:'已整理选题。'}];
  assert.equal(await decide({title:'你好',messages},{}),'微信公众号 · 规划账号定位和选题');
});
