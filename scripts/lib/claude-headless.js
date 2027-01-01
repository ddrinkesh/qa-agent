// Runs Claude Code headless (`claude -p`) from the QA agent root, so .claude/CLAUDE.md,
// the agents and the PreToolUse hooks (guard-bash, guard-files) apply to every call.
// The prompt goes in on stdin (no argv length limit, not visible in process lists).
import { spawnGroup, killTree } from './procs.js';
import { ROOT } from './config.js';
import { redact } from './redact.js';
import { toPosix } from './platform.js';

/** Claude's plan limit or credit is used up: the next call would fail the same way. */
export const isUsageLimit = (msg) => /usage limit reached|hit your [\w -]*limit|limit (will )?resets? |credit balance is too low/i.test(String(msg || ''));

const short = (s, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function describeTool(name, input = {}) {
  // The browser for special requests: say it in words (the dashboard shows this line).
  const store = name.match(/^mcp__store__(\w+)$/)?.[1];
  if (store) return short({ open: `opening ${input.page || '/'}${input.screen ? ` on ${input.screen}` : ''}`, type: `typing "${input.text || ''}"`, find: `looking for "${input.text || ''}"`, screenshot: 'taking a screenshot', restart: 'starting again as a new visitor', page_facts: 'reading the page facts', cart: 'reading the cart', look: 'looking at the page' }[store] || `${store} ${input.option || input.key || input.to || ''}`.trim());
  const p = input.file_path || input.path || input.pattern || input.command || input.nodeId || '';
  const rel = toPosix(String(p)).replace(toPosix(ROOT) + '/', '');
  const figma = name.match(/^mcp__.*figma.*__(\w+)$/);
  const verb = figma ? `Figma ${figma[1].replace(/_/g, ' ')}` : { Read: 'Reading', Edit: 'Editing', Write: 'Writing', Grep: 'Searching', Glob: 'Listing', MultiEdit: 'Editing' }[name] || name;
  return short(`${verb} ${rel}`.trim());
}

/** Extract the first JSON object from model text (it may wrap JSON in a code fence). */
export function extractJson(text) {
  const s = String(text || '');
  // Try ```json fences first, then other fences, then the whole text: a reply may show a
  // ```liquid snippet before its JSON answer.
  const fences = [...s.matchAll(/```(\w*)\s*([\s\S]*?)```/g)];
  const bodies = [...fences.filter((f) => f[1] === 'json'), ...fences.filter((f) => f[1] !== 'json')].map((f) => f[2]);
  bodies.push(s);
  let lastErr = null;
  for (const body of bodies) {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(body.slice(start, end + 1));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('No JSON object in Claude output');
}

/**
 * @param {object} o
 * @param {string} o.prompt
 * @param {string[]} o.allowedTools   e.g. ['Read','Grep','Glob'] or with 'Edit'
 * @param {string} [o.tools]  built-in tools Claude has at all ('' = none); default: all except the blocked ones
 * @param {object} [o.mcp]    MCP servers for this call only, by name; no other server is loaded then
 * @param {'default'|'acceptEdits'} [o.permissionMode]
 * @param {(e:{kind:'tool'|'text', text:string})=>void} [o.onEvent]
 * @param {(servers:{name:string,status:string}[])=>string|void} [o.onServers]  MCP servers as Claude found them; a returned text ends the call with that error
 * @param {AbortSignal} [o.signal]
 */
export function runClaude({ prompt, allowedTools, tools, mcp, permissionMode = 'default', onEvent = () => {}, onServers, timeoutMs = 20 * 60_000, signal, env = {} } = {}) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', permissionMode, '--allowedTools', allowedTools.join(','), '--disallowedTools', 'Bash,PowerShell,WebFetch,WebSearch,Agent,Task,NotebookEdit'];
  if (tools !== undefined) args.push('--tools', tools);
  if (mcp) {
    args.push('--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers: mcp }));
    env = { ENABLE_TOOL_SEARCH: 'false', ...env }; // the few tools are there from the start
  }
  return new Promise((resolve, reject) => {
    // A Stop pressed before this call: the signal is already aborted and its 'abort' event
    // will not fire again, so do not start Claude at all.
    if (signal?.aborted) return reject(new Error('stopped'));
    const child = spawnGroup('claude', args, { cwd: ROOT, env: { ...process.env, ...env, CLAUDE_PROJECT_DIR: ROOT }, stdio: ['pipe', 'pipe', 'pipe'] }, 'claude');
    let buf = '';
    let stderr = '';
    let result = null;
    let refused = '';
    const timer = setTimeout(() => killTree(child), timeoutMs);
    const abort = () => killTree(child);
    signal?.addEventListener('abort', abort, { once: true });

    child.stdout.on('data', (d) => {
      buf += d;
      const parts = buf.split('\n');
      buf = parts.pop();
      for (const line of parts) {
        if (!line.trim()) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type === 'system' && ev.subtype === 'init' && onServers) {
          refused = onServers(ev.mcp_servers || []) || '';
          if (refused) killTree(child);
        } else if (ev.type === 'assistant') {
          for (const c of ev.message?.content || []) {
            if (c.type === 'tool_use') onEvent({ kind: 'tool', text: describeTool(c.name, c.input) });
            else if (c.type === 'text' && c.text?.trim()) onEvent({ kind: 'text', text: short(redact(c.text.trim().split('\n')[0]), 140) });
          }
        } else if (ev.type === 'result') {
          result = ev;
        }
      }
    });
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
    child.stdin.end(prompt);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? 'Claude Code CLI (`claude`) not found on PATH' : e.message));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(new Error('stopped'));
      if (refused) return reject(new Error(refused));
      if (!result) return reject(new Error(`claude exited ${code} without a result. ${redact(stderr).split('\n').slice(-3).join(' ')}`));
      if (result.is_error) return reject(new Error(`claude error: ${redact(String(result.result || result.subtype)).slice(0, 300)}`));
      resolve({ text: result.result || '', cost: result.total_cost_usd ?? null, turns: result.num_turns ?? null });
    });
  });
}
