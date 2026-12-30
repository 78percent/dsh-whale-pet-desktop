import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStorage } from '../storage.mjs';
import { createReceiver } from '../server.mjs';
import { createActivityStore } from '../state.mjs';
import { createHookManager } from '../integrations/hooks.mjs';
import { inspectHostEnvironment, validateInstalledHandler } from '../integrations/env.mjs';

test('storage: filters prototype pollution keys, sanitizes Windows names, and avoids same-stem ID collision', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'whalepet-storage-'));
  try {
    const storage = await createStorage(dir);
    assert.equal(storage.firstRun, true);
    const malicious = JSON.parse('{"pet":{"hookTempo":"compact","pools":{"__proto__":["evil"],"acts":["coding"]},"behavior":{"__proto__":1,"idleProb":0.4}}}');
    const saved = await storage.save(malicious);
    assert.equal(Object.getPrototypeOf(saved.pet.pools), Object.prototype);
    assert.equal(Object.getPrototypeOf(saved.pet.behavior), Object.prototype);
    assert.equal(saved.pet.hookTempo, 'compact');
    assert.deepEqual(saved.pet.pools.acts, ['coding']);
    assert.equal(saved.pet.behavior.idleProb, 0.4);
    const ignored = await storage.save({ pet: { hookTempo: 'invalid' } });
    assert.equal(ignored.pet.hookTempo, 'compact');

    // Import same-stem .webm and .mp4 -> distinct IDs
    const srcDir = await mkdtemp(path.join(os.tmpdir(), 'whalepet-src-'));
    try {
      const f1 = path.join(srcDir, 'dance.webm');
      const f2 = path.join(srcDir, 'dance.mp4');
      await writeFile(f1, Buffer.from('webm-data'));
      await writeFile(f2, Buffer.from('mp4-data'));
      await storage.importFiles([f1, f2]);
      const list = await storage.actions();
      assert.equal(list.length, 2);
      assert.notEqual(list[0].id, list[1].id);
      assert.equal(new Set(list.map((a) => a.id)).size, 2);
    } finally {
      await rm(srcDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('server: accepts long Claude subagent sessionId up to 512 chars and rejects unauthorized/oversized', async () => {
  const received = [];
  const token = 'test-token-1234567890';
  const receiver = await createReceiver({ token, onEvent: (e) => received.push(e) });
  try {
    const longSessionId = `${'a'.repeat(200)}::agent:${'b'.repeat(200)}`;
    assert.equal(longSessionId.length, 408);

    const unauth = await fetch(receiver.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'claude', sessionId: longSessionId, kind: 'prompt' }),
    });
    assert.equal(unauth.status, 403);

    const ok = await fetch(receiver.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'claude', sessionId: longSessionId, kind: 'prompt', intent: 'WORKING' }),
    });
    assert.equal(ok.status, 204);
    assert.equal(received.length, 1);
    assert.equal(received[0].sessionId, longSessionId);

    const tooLong = await fetch(receiver.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ source: 'claude', sessionId: 'x'.repeat(513), kind: 'prompt' }),
    });
    assert.equal(tooLong.status, 400);
  } finally {
    receiver.close();
  }
});

test('state: prunes old closed turns without losing active or error state', () => {
  const store = createActivityStore();
  try {
    const now = Date.now();
    for (let i = 0; i < 60; i++) {
      const turnId = `turn-${i}`;
      store.ingest({ source: 'claude', sessionId: 's1', turnId, kind: 'prompt', intent: 'WORKING', at: now - 10_000 + i });
      store.ingest({ source: 'claude', sessionId: 's1', turnId, kind: 'done', at: now - 10_000 + i + 1 });
    }
    store.ingest({ source: 'claude', sessionId: 's1', turnId: 'active-turn', kind: 'tool_start', toolId: 't1', intent: 'CODING', at: now });
    const snap = store.snapshot();
    assert.equal(snap.intent, 'CODING');
    assert.equal(snap.source, 'claude');
    assert.deepEqual(snap.sessions[0].activeTurns, ['active-turn']);
  } finally {
    store.close();
  }
});

test('state: ignores late async tool/model events stamped before turn done', () => {
  const store = createActivityStore();
  try {
    const now = Date.now();
    store.ingest({ source: 'codex', sessionId: 's-late', kind: 'prompt', intent: 'WORKING', at: now - 5000 });
    store.ingest({ source: 'codex', sessionId: 's-late', kind: 'done', at: now - 1000 });
    // Late async events arriving after Stop must not pull session back into working.
    assert.equal(store.ingest({ source: 'codex', sessionId: 's-late', kind: 'model_end', at: now - 1500 }), false);
    assert.equal(store.ingest({ source: 'codex', sessionId: 's-late', kind: 'tool_end', toolId: 't-late', at: now - 1200 }), false);
    const snap = store.snapshot();
    assert.equal(snap.intent, 'IDLE');
    assert.equal(snap.sessions[0].status, 'idle');
  } finally {
    store.close();
  }
});

test('hooks: enables and cleanly disables Claude hooks while preserving user hooks', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'whalepet-hooks-'));
  const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
  try {
    const dataDir = path.join(tempRoot, 'data');
    const claudeDir = path.join(tempRoot, 'claude');
    const resourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../integrations');
    process.env.CLAUDE_CONFIG_DIR = claudeDir;

    const settingsPath = path.join(claudeDir, 'settings.json');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(claudeDir, { recursive: true });
    await writeFile(settingsPath, JSON.stringify({
      hooks: {
        PreToolUse: [{ hooks: [{ type: 'command', command: 'echo', args: ['user'] }] }],
      },
    }, null, 2));

    const hooks = createHookManager({ dataDir, resourceDir });
    const enabled = await hooks.enable('claude');
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.ready, true);

    const installed = JSON.parse(await readFile(settingsPath, 'utf8'));
    assert.ok([2, 5].includes(installed.hooks.SessionStart[0].hooks[0].timeout));
    assert.equal(installed.hooks.SessionStart[0].hooks[0].async, false);
    assert.equal(installed.hooks.UserPromptSubmit[0].hooks[0].async, false);
    assert.equal(installed.hooks.Stop[0].hooks[0].async, false);
    assert.equal(installed.hooks.PreToolUse[1].hooks[0].async, true);

    const disabled = await hooks.disable('claude');
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.hasInstalledHooks, false);

    const after = JSON.parse(await readFile(settingsPath, 'utf8'));
    assert.equal(after.hooks.PreToolUse.length, 1);
    assert.equal(after.hooks.PreToolUse[0].hooks[0].command, 'echo');
    const backups = await readdir(path.join(dataDir, 'hook-backups'));
    assert.ok(backups.length >= 1);
  } finally {
    if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('send-event.ps1: decodes UTF-8 stdin with non-ASCII Windows paths without codepage corruption', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = await import('node:child_process');
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'whalepet-utf8-'));
  const received = [];
  const token = 'utf8-test-token';
  const receiver = await createReceiver({ token, onEvent: (e) => received.push(e) });
  try {
    const connFile = path.join(tempRoot, 'connection.json');
    await writeFile(connFile, JSON.stringify({ endpoint: receiver.endpoint, token }), 'utf8');
    const sender = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../integrations/send-event.ps1');
    const payload = {
      session_id: 'utf8-session-1',
      hook_event_name: 'SessionStart',
      cwd: 'C:\\Users\\Lenovo.刘志轩\\项目\\测试目录',
      transcript_path: 'C:\\Users\\Lenovo.刘志轩\\.claude\\projects\\日本語\\1.jsonl',
    };
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', sender, '-Source', 'claude', '-ConnectionFile', connFile,
      ], { stdio: ['pipe', 'pipe', 'pipe'] });
      child.on('error', reject);
      child.on('close', resolve);
      child.stdin.end(Buffer.from(JSON.stringify(payload), 'utf8'));
    });
    assert.equal(exitCode, 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].source, 'claude');
    assert.equal(received[0].sessionId, 'utf8-session-1');
    assert.equal(received[0].kind, 'session_start');
  } finally {
    receiver.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('hooks & send-event.ps1: enables/disables Antigravity hooks and emits strict protojson', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = await import('node:child_process');
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'whalepet-agy-'));
  const prevAgyDir = process.env.ANTIGRAVITY_CONFIG_DIR;
  const received = [];
  const token = 'agy-test-token';
  const receiver = await createReceiver({ token, onEvent: (e) => received.push(e) });
  try {
    const dataDir = path.join(tempRoot, 'data');
    const agyDir = path.join(tempRoot, 'agy');
    const resourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../integrations');
    process.env.ANTIGRAVITY_CONFIG_DIR = agyDir;
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dataDir, { recursive: true });
    await mkdir(agyDir, { recursive: true });
    await writeFile(path.join(dataDir, 'connection.json'), JSON.stringify({ endpoint: receiver.endpoint, token }), 'utf8');
    const hooksPath = path.join(agyDir, 'hooks.json');
    await writeFile(hooksPath, JSON.stringify({ 'user-lint': { enabled: true, Stop: [] } }, null, 2), 'utf8');

    const mgr = createHookManager({ dataDir, resourceDir });
    const enabled = await mgr.enable('antigravity');
    assert.equal(enabled.enabled, true);
    assert.equal(enabled.ready, true);

    const installed = JSON.parse(await readFile(hooksPath, 'utf8'));
    assert.ok(installed['user-lint']);
    assert.ok(installed['whalepet-observer']);
    assert.equal(installed['whalepet-observer'].PreToolUse[0].matcher, '*');

    // Run PreToolUse and Stop through send-event.ps1 and verify exact single JSON object stdout.
    const sender = path.join(dataDir, 'integrations', 'send-event.ps1');
    const runEvent = (payload) => new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', sender, '-Source', 'antigravity', '-ConnectionFile', path.join(dataDir, 'connection.json'),
      ], { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out }));
      child.stdin.end(Buffer.from(JSON.stringify(payload), 'utf8'));
    });

    const pre = await runEvent({ conversationId: 'conv-1', hookEventName: 'PreToolUse', toolCall: { id: 't1', name: 'run_command' } });
    assert.equal(pre.code, 0);
    assert.deepEqual(JSON.parse(pre.out), { decision: 'allow' });

    const stop = await runEvent({ conversationId: 'conv-1', hookEventName: 'Stop', terminationReason: 'NO_TOOL_CALL' });
    assert.equal(stop.code, 0);
    assert.deepEqual(JSON.parse(stop.out), { decision: 'stop' });

    assert.equal(received.length, 2);
    assert.equal(received[0].source, 'antigravity');
    assert.equal(received[0].kind, 'tool_start');
    assert.equal(received[0].intent, 'CODING');
    assert.equal(received[1].kind, 'done');

    const disabled = await mgr.disable('antigravity');
    assert.equal(disabled.enabled, false);
    const after = JSON.parse(await readFile(hooksPath, 'utf8'));
    assert.ok(after['user-lint']);
    assert.equal(after['whalepet-observer'], undefined);
  } finally {
    if (prevAgyDir === undefined) delete process.env.ANTIGRAVITY_CONFIG_DIR;
    else process.env.ANTIGRAVITY_CONFIG_DIR = prevAgyDir;
    receiver.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('send-event.mjs: delivers UTF-8, subagent turnId isolation, and Antigravity protojson', async () => {
  const { spawn } = await import('node:child_process');
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'whalepet-mjs-'));
  const received = [];
  const token = 'mjs-test-token';
  const receiver = await createReceiver({ token, onEvent: (e) => received.push(e) });
  try {
    const connFile = path.join(tempRoot, 'connection.json');
    await writeFile(connFile, JSON.stringify({ endpoint: receiver.endpoint, token }), 'utf8');
    const sender = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../integrations/send-event.mjs');
    const runEvent = (source, payload) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [sender, '--source', source, '--connection-file', connFile], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out }));
      child.stdin.end(Buffer.from(JSON.stringify(payload), 'utf8'));
    });

    const sub = await runEvent('claude', {
      session_id: 'parent-1',
      agent_id: 'child-1',
      turn_id: 'parent-turn',
      hook_event_name: 'SubagentStart',
      cwd: 'C:\\Users\\测试\\项目',
    });
    assert.equal(sub.code, 0);
    assert.equal(sub.out, '');

    const pre = await runEvent('antigravity', {
      conversationId: 'conv-mjs-1',
      hookEventName: 'PreToolUse',
      toolCall: { id: 'tool-1', name: 'edit_file' },
    });
    assert.equal(pre.code, 0);
    assert.deepEqual(JSON.parse(pre.out), { decision: 'allow' });

    assert.equal(received.length, 3);
    assert.equal(received[0].sessionId, 'parent-1::agent:child-1');
    assert.equal(received[0].turnId, 'child-1');
    assert.equal(received[2].source, 'antigravity');
    assert.equal(received[2].intent, 'CODING');
  } finally {
    receiver.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('state: propagates same-session intent upgrade immediately without MIN_DISPLAY hold', () => {
  const store = createActivityStore();
  try {
    const now = Date.now();
    store.ingest({ source: 'codex', sessionId: 's-fast', turnId: 't1', kind: 'prompt', intent: 'WORKING', at: now });
    assert.equal(store.snapshot().intent, 'WORKING');
    store.ingest({ source: 'codex', sessionId: 's-fast', turnId: 't1', kind: 'tool_start', toolId: 'tool-1', intent: 'CODING', at: now + 50 });
    assert.equal(store.snapshot().intent, 'CODING');
  } finally {
    store.close();
  }
});

test('hooks: Codex commandWindows executes cleanly via PowerShell -Command', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = await import('node:child_process');
  const { mkdir } = await import('node:fs/promises');
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'whalepet-codex-cmd-'));
  const prevCodexHome = process.env.CODEX_HOME;
  const received = [];
  const token = 'codex-ps-cmd-token';
  const receiver = await createReceiver({ token, onEvent: (e) => received.push(e) });
  try {
    const dataDir = path.join(tempRoot, 'data');
    const codexDir = path.join(tempRoot, 'codex');
    const resourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../integrations');
    process.env.CODEX_HOME = codexDir;
    await mkdir(dataDir, { recursive: true });
    await mkdir(codexDir, { recursive: true });
    await writeFile(path.join(dataDir, 'connection.json'), JSON.stringify({ endpoint: receiver.endpoint, token }), 'utf8');

    const mgr = createHookManager({ dataDir, resourceDir });
    await mgr.enable('codex');
    const installed = JSON.parse(await readFile(path.join(codexDir, 'hooks.json'), 'utf8'));
    const cmdWin = installed.hooks.SessionStart[0].hooks[0].commandWindows;
    assert.ok(!cmdWin.startsWith('"'), 'Codex commandWindows must not start with a bare quote for PowerShell -Command');

    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmdWin], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.on('error', reject);
      child.on('close', resolve);
      child.stdin.end(Buffer.from(JSON.stringify({ session_id: 'codex-ps-1', hook_event_name: 'SessionStart' }), 'utf8'));
    });
    assert.equal(exitCode, 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].source, 'codex');
    assert.equal(received[0].sessionId, 'codex-ps-1');
  } finally {
    if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodexHome;
    receiver.close();
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('env: detects host runtime and flags stale/missing installed hook executables', () => {
  const host = inspectHostEnvironment();
  assert.ok(['node', 'powershell'].includes(host.preferredTransport));
  if (host.preferredTransport === 'node') {
    assert.ok(host.node.major >= 18);
    assert.ok(host.node.exe);
  }
  const missingExec = validateInstalledHandler({
    type: 'command',
    command: 'Z:\\NonExistent\\node.exe',
    args: ['Z:\\NonExistent\\send-event.mjs'],
  });
  assert.equal(missingExec.ok, false);
  assert.equal(missingExec.missing, 'Z:\\NonExistent\\node.exe');

  const missingShell = validateInstalledHandler({
    type: 'command',
    commandWindows: 'Z:\\NonExistent\\node.exe "Z:\\NonExistent\\send-event.mjs" --source codex',
  });
  assert.equal(missingShell.ok, false);
  assert.equal(missingShell.missing, 'Z:\\NonExistent\\node.exe');
});
