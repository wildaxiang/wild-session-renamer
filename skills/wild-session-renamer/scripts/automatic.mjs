import { readFileSync, writeFileSync, lstatSync, mkdirSync, realpathSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { basename, dirname, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { contextFor, decide, digest, safeTitle, skipPrompt, styleKey, uuid } from './naming.mjs';
import { codexSession, withCodex } from './codex.mjs';
import { bridgeOptions, bridgeState, standalonePreferences, orcaCli, pluginActive, terminalOf, terminalScope, renameTab } from './orca.mjs';

// SDK 0.3.358 把 ai-title 也作为 customTitle 返回。只读核实同一会话的标题事件；
// 无法证明来源时不写。即使手动标题与自动标题同名，仍以手动记录为准。
export function claudeTitleSource(input, config, title, lastUuid) {
  try {
    const path = input.transcript_path, id = input.session_id;
    if (!uuid.test(id) || !isAbsolute(path) || basename(path) !== `${id}.jsonl` ||
        !lstatSync(path).isFile() || dirname(dirname(realpathSync(path))) !== realpathSync(join(dirname(config), 'projects'))) return 'unknown';
    const stat = lstatSync(path);
    if (stat.size > 64 * 1024 * 1024) return 'unknown';
    let ai, manual, matched = false;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.type === 'custom-title' || row.type === 'ai-title') {
        if (row.sessionId !== id) return 'unknown';
        if (row.type === 'custom-title') {
          if (!row.customTitle || typeof row.customTitle !== 'string') return 'unknown';
          manual = row.customTitle;
        } else ai = row.aiTitle;
      }
      if (row.sessionId === id && (row.type === 'user' || row.type === 'assistant') && (!lastUuid || row.uuid === lastUuid)) matched = true;
    }
    const after = lstatSync(path);
    if (!matched || after.ino !== stat.ino || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) return 'unknown';
    if (manual) return manual === title ? 'custom' : 'unknown';
    if (ai) return ai === title ? 'auto' : 'unknown';
    return title ? 'unknown' : 'empty';
  } catch { return 'unknown'; }
}

function claudeSession(sdk, input, config) {
  const id = input.session_id, dir = realpathSync(input.cwd);
  return {
    async read() {
      const info = await sdk.getSessionInfo(id, { dir });
      if (info?.sessionId !== id || !info.cwd || realpathSync(info.cwd) !== dir || info.archived || info.tag) return null;
      const rows = await sdk.getSessionMessages(id, { dir });
      const messages = [];
      for (const row of rows) {
        if (row.session_id !== id || row.parent_tool_use_id || row.agent_id || row.type === 'system') continue;
        const content = row.message?.content;
        const text = typeof content === 'string' ? content : Array.isArray(content) ?
          content.filter(part => part.type === 'text').map(part => part.text).join('\n') : '';
        if (text.trim()) messages.push({ role: row.type, text });
      }
      const revision = rows.at(-1)?.uuid;
      if (!revision) return null;
      const source = claudeTitleSource(input, config, info.customTitle ?? '', revision);
      if (source === 'unknown') return null;
      // ai-title 不是本工具写入的 custom-title，单独保留以便复核变化和仅同步标签。
      return { title: source === 'custom' ? info.customTitle : '', autoTitle: source === 'auto' ? info.customTitle : '',
        summary: info.summary, source, revision, messages };
    },
    write: title => sdk.renameSession(id, title, { dir }),
  };
}

function load(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > 65536) throw new Error('无效的命名状态');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function save(path, state) {
  const staging = `${path}.${randomUUID()}.tmp`;
  writeFileSync(staging, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
  try { renameSync(staging, path); } catch (error) { unlinkSync(staging); throw error; }
}

// 仅来自本次安装后的新会话可获得管理权。恢复时只能延续已有记录，不能补领旧会话。
export async function handle(input, options, adapter, model, runtime = {}) {
  const { host, config } = options;
  const env = runtime.env || process.env;
  const cli = runtime.cli || orcaCli;
  const panel = () => (runtime.options || bridgeOptions)();
  const orcaTerminal = !!env.ORCA_TERMINAL_HANDLE;
  // 明确关闭、损坏或不兼容的面板不能回落到另一套可能外发的模型设置。
  const linked = orcaTerminal && (options.orcaOnly || (runtime.options ? !!panel() : bridgeState() !== 'missing'));
  const ref = linked ? { handle: env.ORCA_TERMINAL_HANDLE, workspaceId: env.ORCA_WORKTREE_ID || env.ORCA_WORKSPACE_ID,
    tabId: env.ORCA_TAB_ID, agent: host } : null;
  if (options.orcaOnly && !ref || ref && !panel()) return;
  if (ref && (!ref.tabId || !ref.workspaceId || !/^term_[\w-]+$/u.test(ref.handle))) return;
  const id = input?.session_id, event = input?.hook_event_name;
  if (!['claude', 'codex'].includes(host) || !uuid.test(id) || !isAbsolute(config) || !isAbsolute(input.cwd || '') ||
      input.agent_id || input.agent_type || input.subagent || input.stop_hook_active || env.WILD_RENAMER_CHILD ||
      env.ORCA_STRUCTURED_SESSION === '1' || !ref && env.CLAUDE_CODE_ENTRYPOINT === 'orca') return;
  const dir = join(dirname(config), 'wild-session-renamer');
  const path = join(dir, `${host}-${id}.json`);
  const installed = () => {
    const { hooks, disableAllHooks } = JSON.parse(readFileSync(config, 'utf8'));
    return !disableAllHooks && ['SessionStart', 'UserPromptSubmit', 'Stop'].every(name =>
      hooks?.[name]?.some(group => group.hooks?.some(h => h.command === options.command)));
  };
  if (!installed()) return;
  mkdirSync(dir, { mode: 0o700, recursive: true });
  if (!lstatSync(dir).isDirectory()) return;
  let state = load(path);
  const cwd = digest(realpathSync(input.cwd));
  const live = input.session_title;
  if (!state) {
    if (event === 'SessionStart' && input.source === 'startup' && !live) save(path, { cwd, owned: '', status: 'new', terminal: ref ? digest(ref) : null });
    return;
  }
  if (state.cwd !== cwd || state.locked) return;
  // 仅接受用户明确批准修复的单条误锁。恢复到新窗格时也必须重新验证原标题来源。
  const resume = event === 'SessionStart' && input.source === 'resume';
  const inPlace = event === 'UserPromptSubmit' && ref && state.terminal === digest(ref);
  if (state.repairAuto && host === 'claude' && ref && (resume || inPlace)) {
    const info = await (await import('@anthropic-ai/claude-agent-sdk')).getSessionInfo(id, { dir: input.cwd });
    if (info?.sessionId !== id || !info.cwd || realpathSync(info.cwd) !== realpathSync(input.cwd) || info.tag || info.archived ||
        !info.customTitle || state.repairAuto !== digest(info.customTitle) || live && live !== info.customTitle ||
        claudeTitleSource(input, config, info.customTitle) !== 'auto' || load(path)?.repairAuto !== state.repairAuto || !installed()) return;
    state = { cwd, owned: '', status: 'new', terminal: digest(ref), nonce: randomUUID() };
    if (resume) { save(path, state); return; }
    // 原窗口直接续聊时继续处理这次提交，不要求重开窗口或再发一条。
  }
  if (state.repairAuto) return;
  if ((state.terminal ?? null) !== (ref ? digest(ref) : null)) {
    // 从新标签恢复同一条受管会话：只登记新绑定，等 Stop 再核对两端标题和当前轮次。
    if (!resume || !ref || !state.terminal || !state.owned || !state.tabBinding || state.tabTitle !== state.owned ||
        live && live !== state.owned || host === 'claude' && basename(input.transcript_path || '') !== `${id}.jsonl`) return;
    state = { ...state, terminal: digest(ref), tabBinding: null, displayed: '', status: 'resumed' };
  }
  if (event === 'SessionStart' || event === 'UserPromptSubmit') {
    let displayed = live || '';
    if (live && live !== state.owned && live !== state.displayed) {
      const source = host === 'claude' && !state.owned ? claudeTitleSource(input, config, live) : 'custom';
      if (source === 'custom') {
        save(path, { cwd, locked: true, status: 'manual' });
        return;
      }
      if (source !== 'auto') {
        save(path, { ...state, nonce: randomUUID(), turn: null, prompt: null, status: 'unverified' });
        return;
      }
      displayed = '';
    }
    const next = { ...state, nonce: randomUUID(), turn: null, prompt: null, displayed };
    if (event === 'UserPromptSubmit' && !input.attachments?.length && !skipPrompt(input.prompt)) {
      next.turn = host === 'claude' ? input.prompt_id : input.turn_id;
      next.prompt = digest(input.prompt.trim());
    }
    save(path, next);
    if (host === 'claude' && state.owned && state.owned !== live && basename(input.transcript_path || '') === `${id}.jsonl`) {
      const current = adapter ? (await adapter.read())?.title :
        (await (await import('@anthropic-ai/claude-agent-sdk')).getSessionInfo(id, { dir: input.cwd }))?.customTitle;
      if (current === state.owned && load(path)?.nonce === next.nonce && installed()) {
        return { hookSpecificOutput: { hookEventName: event, sessionTitle: state.owned } };
      }
    }
    return;
  }
  if (event !== 'Stop' || !state.turn || state.turn !== (host === 'claude' ? input.prompt_id : input.turn_id) ||
      !input.last_assistant_message?.trim() || !state.prompt || state.last === state.turn ||
      (host === 'claude' && basename(input.transcript_path || '') !== `${id}.jsonl`)) return;
  const current = () => load(path)?.nonce === state.nonce && installed();
  const update = changes => { if (current()) save(path, { ...state, last: state.turn, ...changes }); };
  // 同一轮只允许一个后台进程开始评估；新一轮使用独立标记，不必等待模型。
  const lock = `${path}.${state.nonce}.lock`;
  try { writeFileSync(lock, '', { flag: 'wx', mode: 0o600 }); } catch { return; }
  async function processTurn(session) {
    const resolvePrefs = () => {
      if (ref) return panel();
      if (!options.shared) return options;
      return standalonePreferences(options, (runtime.bridgeState || bridgeState)()).prefs;
    };
    const prefs = resolvePrefs();
    const allowed = () => current() && ((!ref && !options.shared) || digest(resolvePrefs()) === digest(prefs));
    if (!prefs || ref && !pluginActive(await cli(['plugin','list']))) return update({ status: 'paused' });
    let before;
    // 宿主的历史可能稍晚于 Stop 持久化。
    for (const delay of [0, 150, 400, 900, 1500]) {
      if (delay) await wait(delay);
      if (!current()) return;
      before = await session.read();
      const user = before?.messages.findLast(m => m.role === 'user');
      const answer = before?.messages.at(-1);
      if (user && digest(user.text.trim()) === state.prompt && answer?.role === 'assistant' &&
          answer.text.trim() === input.last_assistant_message.trim()) break;
      before = null;
    }
    if (!before || !current()) return update({ status: 'unverified' });
    if (before.title !== state.owned) return update({ locked: true, status: 'manual' });
    const autoTitle = host === 'claude' && before.source === 'auto' && !state.owned &&
      safeTitle(before.autoTitle) === before.autoTitle ? before.autoTitle : '';
    if (ref && live && live !== state.owned && live !== state.displayed && live !== autoTitle) return update({ status: 'unverified' });
    let tab, history;
    const readHistory = async () => {
      const { orcaSessionId, agent, kind, state, entries } = await cli(['agent','read',`orca_session_id:${tab.id}`,'--limit','100']);
      return { orcaSessionId, agent, kind, state, entries };
    };
    if (ref) {
      // 终端事件可能晚于 Stop。只重读状态，不重试改名。
      for (const ms of [0, 300, 800, 1600]) {
        if (ms) await wait(ms);
        if (!allowed()) return;
        tab = await terminalOf(cli, ref);
        if (tab?.state === 'done') break;
      }
      if (!tab || tab.state !== 'done' || !await terminalScope(cli, tab)) return update({ status: 'unverified' });
      if (state.tabBinding && state.tabBinding !== tab.binding) return update({ status: 'stale' });
      // 未被接管的终端须能从同一原生会话核实原标题。不要覆盖外部固定标签。
      const prompts = before.messages.filter(m => m.role === 'user' && !/^\s*[<!/]/u.test(m.text));
      const initial = ['', before.summary, autoTitle, prompts[0]?.text, prompts.at(-1)?.text];
      if (state.tabTitle && tab.title !== state.tabTitle) return update({ locked: true, status: 'manual' });
      // 初始标签可能仍在同步。未知来源不写，也不能据此永久锁为手动改名。
      if (!state.tabTitle && !initial.includes(tab.title)) return update({ status: 'unverified-tab' });
      history = await readHistory();
      const user = history.entries?.findLast(m => m.kind === 'message' && m.role === 'user');
      if (history.orcaSessionId !== tab.id || history.agent !== host || history.kind !== 'terminal' || history.state !== 'done' ||
          !user?.text || digest(user.text.trim()) !== state.prompt) return update({ status: 'unverified' });
    }
    if (!allowed()) return update({ status: 'stale' });
    update({ status: 'evaluating' });
    let fallback = false, reason = 'keep';
    const appliedStyle = state.owned ? state.appliedStyle ?? '' : undefined;
    const snapshot = { ...before, title: autoTitle || before.title, appliedStyle, agent: host, project: basename(realpathSync(input.cwd)) };
    const title = await decide(snapshot, prefs, undefined, model, (_message, code) => {
      if (code === 'fallback') fallback = true;
      reason = code || 'incomplete-config';
    });
    // 没生成新标题不代表标签已同步。只镜像同一轮已核实的原生自动标题，不把它写成手动标题。
    const answer = history?.entries.findLast(m => m.kind === 'message');
    const mirror = !title && tab && autoTitle && !fallback && ['keep','unchanged'].includes(reason) &&
      contextFor(before.messages, autoTitle) && answer?.role === 'assistant' &&
      answer.text?.trim() === input.last_assistant_message.trim();
    if (!title && !mirror) return update({ status: reason, fallback,
      ...(reason === 'unchanged' && state.owned && !fallback && allowed() ? { appliedStyle: styleKey(prefs) } : {}) });
    if (!allowed()) return update({ status: 'stale' });
    const fresh = await session.read();
    if (fresh && fresh.title !== state.owned) return update({ locked: true, status: 'manual' });
    if (!fresh || digest(fresh) !== digest(before) || !allowed()) return update({ status: 'stale' });
    if (tab) {
      if (!pluginActive(await cli(['plugin','list'])) || !await terminalScope(cli, tab)) return update({ status: 'paused' });
      const check = await terminalOf(cli, tab);
      if (check?.binding !== tab.binding || check.state !== 'done' || !allowed()) return update({ status: 'stale' });
      if (check.title !== tab.title) return update({ locked: true, status: 'manual' });
      if (mirror && digest(await readHistory()) !== digest(history)) return update({ status: 'stale' });
      // Orca 复核涉及多次 CLI 调用，此时原生历史可能已变化。
      const final = await session.read();
      if (final && final.title !== state.owned) return update({ locked: true, status: 'manual' });
      if (!final || digest(final) !== digest(before) || !allowed()) return update({ status: 'stale' });
    }
    if (mirror) {
      if (tab.title !== autoTitle && !await renameTab(cli, tab, autoTitle, allowed)) {
        return update({ locked: true, status: 'tab-unconfirmed' });
      }
      return update({ tabBinding: tab.binding, tabTitle: autoTitle, status: 'synced' });
    }
    try {
      await session.write(title);
      const after = await session.read();
      if (after?.title !== title) return update({ locked: true, status: 'unconfirmed' });
    } catch { return update({ locked: true, status: 'unconfirmed' }); }
    if (tab) {
      try {
        const live = await terminalOf(cli, tab);
        if (live?.binding !== tab.binding || !allowed() || live.title !== title && !await renameTab(cli, tab, title, allowed)) throw new Error();
      } catch { return update({ owned: title, locked: true, status: 'tab-unconfirmed' }); }
    }
    update({ owned: title, appliedStyle: fallback ? '' : styleKey(prefs), status: 'renamed', fallback, ...(tab ? { tabBinding: tab.binding, tabTitle: title } : {}) });
  }
  try {
    if (!current() || load(path).last === state.turn) return;
    if (adapter) await processTurn(adapter);
    else if (host === 'codex') await withCodex(rpc => processTurn(codexSession(rpc, input)));
    else await processTurn(claudeSession(await import('@anthropic-ai/claude-agent-sdk'), input, config));
  } catch { update({ status: 'failed' }); }
  finally { unlinkSync(lock); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const [host, config, flags] = process.argv.slice(2);
    const { automaticOptions } = await import('./claude-hook-config.mjs');
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (input.hook_event_name === 'Stop' && !process.argv[5] && !process.env.WILD_RENAMER_CHILD) {
      // 某些非交互宿主会在退出时终止异步 Hook。只等待投递，不等待模型或 SDK。
      const job = spawn(process.execPath, [...process.argv.slice(1), 'worker'], {
        detached: true, stdio: ['pipe', 'ignore', 'ignore'],
      });
      job.on('error', () => {});
      job.stdin.on('error', () => {});
      job.stdin.end(JSON.stringify(input));
      job.unref();
    } else {
      const result = await handle(input, automaticOptions(host, config, flags));
      if (result) console.log(JSON.stringify(result));
    }
  } catch { /* 命名失败不打断主会话，不打印用户输入或配置。 */ }
}
