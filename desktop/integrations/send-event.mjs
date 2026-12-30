import { readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

// Observer only: stdout/stderr stay empty for codex/claude, and strict minimal
// protojson is written for antigravity. Every path exits successfully.
// stdin must be decoded to obtain metadata; prompts, arguments, transcripts,
// credentials and response text are never inspected, logged, or transmitted.

const args = process.argv.slice(2);
let source = '';
let connectionFile = '';
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--source' && i + 1 < args.length) source = args[++i];
  else if (args[i] === '--connection-file' && i + 1 < args.length) connectionFile = args[++i];
}

let antigravityEvent = null;
let antigravityWritten = false;

function writeAntigravityResponse() {
  if (source !== 'antigravity' || antigravityWritten) return;
  antigravityWritten = true;
  if (antigravityEvent === 'PreToolUse') process.stdout.write('{"decision":"allow"}');
  else if (antigravityEvent === 'Stop') process.stdout.write('{"decision":"stop"}');
  else process.stdout.write('{}');
}

function getId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null;
}

const CODING_RE = /(^|[._])(?:apply_patch|write|write_file|edit|edit_file|multiedit|notebookedit|bash|powershell|pwsh|exec_command|run_command|write_stdin|str_replace_editor)$/;
const READING_RE = /(^|[._])(?:read|read_file|view_file|read_image|view_image|glob|grep|list_directory|list_resources|read_mcp_resource)$/;
const RESEARCHING_RE = /(^|[._])(?:web_search|search_web|web_fetch|websearch|webfetch|search_query|browse)$/;

function getToolIntent(toolName) {
  if (typeof toolName !== 'string' || !toolName) return 'WORKING';
  const name = toolName.toLowerCase();
  if (CODING_RE.test(name)) return 'CODING';
  if (READING_RE.test(name)) return 'READING';
  if (RESEARCHING_RE.test(name)) return 'RESEARCHING';
  return 'WORKING';
}

function postEvent(url, token, body) {
  return new Promise((resolve) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Authorization: `Bearer ${token}`,
          'Content-Length': payload.length,
          Connection: 'close',
        },
        timeout: 450,
      },
      (res) => {
        res.resume();
        res.on('end', () => resolve(true));
      },
    );
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end(payload);
  });
}

async function main() {
  if (!['codex', 'claude', 'antigravity'].includes(source) || !connectionFile || !existsSync(connectionFile)) {
    return;
  }
  const connection = JSON.parse(readFileSync(connectionFile, 'utf8').replace(/^\uFEFF/, ''));
  const url = new URL(connection.endpoint);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/events' ||
    url.username ||
    url.password ||
    url.search ||
    typeof connection.token !== 'string' ||
    !connection.token
  ) {
    return;
  }

  const rawPayload = readFileSync(0, 'utf8');
  if (!rawPayload) return;
  const payload = JSON.parse(rawPayload.replace(/^\uFEFF/, ''));

  let sessionId = null;
  let turnId = null;
  let toolId = null;
  let toolName = null;
  let eventName = null;
  let agentId = null;

  if (source === 'antigravity') {
    antigravityEvent = payload.hookEventName || null;
    sessionId = getId(payload.conversationId);
    if (!sessionId) return;
    toolId = payload.toolCall ? getId(payload.toolCall.id) : null;
    toolName = payload.toolCall ? payload.toolCall.name : null;
    eventName = payload.hookEventName;
  } else {
    sessionId = getId(payload.session_id);
    if (!sessionId) return;
    turnId = getId(payload.turn_id) || getId(payload.prompt_id);
    agentId = getId(payload.agent_id);
    if (agentId) {
      sessionId = source === 'codex' ? agentId : `${sessionId}::agent:${agentId}`;
      // Subagent hooks share agentId as their turn key so parent turn_id never collides.
      turnId = agentId;
    }
    toolId = getId(payload.tool_use_id);
    toolName = payload.tool_name;
    eventName = payload.hook_event_name;
  }

  const at = Date.now();
  const baseEvent = { source, sessionId, at, client: source === 'claude' ? 'cli' : 'unknown' };
  if (turnId) baseEvent.turnId = turnId;
  if (toolId) baseEvent.toolId = toolId;

  const events = [];
  function addEvent(kind, intent) {
    const ev = { ...baseEvent, kind };
    if (intent) ev.intent = intent;
    if (
      (toolId && (kind === 'tool_start' || kind === 'tool_end' || kind === 'error')) ||
      (turnId && (kind === 'done' || kind === 'interrupt'))
    ) {
      ev.eventId = `${eventName}:${turnId || ''}:${toolId || ''}:${kind}`;
    } else {
      ev.eventId = randomUUID().replaceAll('-', '');
    }
    events.push(ev);
  }

  switch (eventName) {
    case 'SessionStart': addEvent('session_start', null); break;
    case 'UserPromptSubmit': addEvent('prompt', 'WORKING'); break;
    case 'PreInvocation':
      if (payload.invocationNum === 0) addEvent('prompt', 'WORKING');
      addEvent('model_start', 'THINKING');
      break;
    case 'PostInvocation': addEvent('model_end', null); break;
    case 'PreModelRequest': addEvent('model_start', 'WORKING'); break;
    case 'PostModelRequest':
      addEvent('model_end', null);
      if (payload.status === 'failed') addEvent('error', 'ERROR');
      break;
    case 'PreToolUse': addEvent('tool_start', getToolIntent(toolName)); break;
    case 'PostToolUse':
      addEvent('tool_end', null);
      if (source === 'antigravity') {
        if (payload.error) addEvent('error', 'ERROR');
      } else if (
        payload.tool_response &&
        typeof payload.tool_response === 'object' &&
        (payload.tool_response.isError === true || payload.tool_response.is_error === true)
      ) {
        addEvent('error', 'ERROR');
      }
      break;
    case 'PostToolUseFailure':
      addEvent('tool_end', null);
      if (payload.is_interrupt !== true) addEvent('error', 'ERROR');
      break;
    case 'PermissionRequest': addEvent('waiting', 'WAITING_USER'); break;
    case 'Notification':
      if (
        ['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale']
          .includes(payload.notification_type)
      ) {
        addEvent('waiting', 'WAITING_USER');
      }
      break;
    case 'SubagentStart':
      if (agentId) {
        addEvent('session_start', null);
        addEvent('prompt', 'WORKING');
      }
      break;
    case 'SubagentStop':
      if (agentId) addEvent('session_end', null);
      break;
    case 'Stop':
      if (source === 'antigravity' && payload.terminationReason === 'ERROR') {
        addEvent('error', 'ERROR');
      }
      addEvent('done', null);
      break;
    case 'StopFailure':
      addEvent('error', 'ERROR');
      addEvent('done', null);
      break;
    case 'Interrupt': addEvent('interrupt', null); break;
    case 'SessionEnd': addEvent('session_end', null); break;
  }

  for (const ev of events) {
    const ok = await postEvent(url, connection.token, ev);
    if (!ok) break;
  }
}

try {
  await main();
} catch {
  // Never print hook decisions, model context, payloads, or connection secrets.
} finally {
  writeAntigravityResponse();
}
process.exit(0);
