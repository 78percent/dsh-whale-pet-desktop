import { readFile, writeFile, mkdir, copyFile, rename, unlink, realpath, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { configureCodex, readCodexSetup } from './codex.mjs';

const ANTIGRAVITY_HOOK_KEY = 'whalepet-observer';
const EVENTS = {
  codex: ['SessionStart', 'UserPromptSubmit', 'PreModelRequest', 'PostModelRequest', 'PreToolUse',
    'PostToolUse', 'PermissionRequest', 'SubagentStart', 'SubagentStop', 'Stop', 'Interrupt', 'SessionEnd'],
  claude: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
    'PermissionRequest', 'Notification', 'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd'],
  antigravity: ['SessionStart', 'PreInvocation', 'PostInvocation', 'PreToolUse', 'PostToolUse', 'Stop'],
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const psLiteral = value => `'${value.replaceAll("'", "''")}'`;
function resolveNode() {
  if (process.env.WHALEPET_DISABLE_NODE_HOOK === '1') return null;
  const exeName = process.platform === 'win32' ? 'node.exe' : 'node';
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, exeName);
    if (existsSync(candidate)) return { exe: candidate, onPath: true };
  }
  const extra = [];
  if (process.platform === 'win32') {
    if (process.env.ProgramFiles) extra.push(path.join(process.env.ProgramFiles, 'nodejs', 'node.exe'));
    if (process.env['ProgramFiles(x86)']) extra.push(path.join(process.env['ProgramFiles(x86)'], 'nodejs', 'node.exe'));
    if (process.env.LOCALAPPDATA) extra.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe'));
  }
  for (const candidate of extra) {
    if (existsSync(candidate)) return { exe: candidate, onPath: false };
  }
  return null;
}
function resolvePowerShell() {
  if (process.platform === 'win32') {
    const sysRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    const full = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (existsSync(full)) return full;
  }
  return 'powershell.exe';
}
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function parseConfig(raw, file) {
  let config;
  try { config = raw === null ? {} : JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error(`配置不是有效 JSON，未修改：${file}`); }
  if (!isObject(config) || (config.hooks !== undefined && !isObject(config.hooks))) {
    throw new Error(`Hooks 配置结构无法合并，未修改：${file}`);
  }
  for (const groups of Object.values(config.hooks || {})) {
    if (!Array.isArray(groups) || groups.some(group => !isObject(group) || !Array.isArray(group.hooks))) {
      throw new Error(`Hooks 条目结构无法合并，未修改：${file}`);
    }
  }
  return config;
}

/** Only explicit setup actions write settings or grant scoped hook trust. No model sessions are started. */
export function createHookManager({ dataDir, resourceDir }) {
  if (!path.isAbsolute(dataDir) || !path.isAbsolute(resourceDir)) throw new Error('Hooks 需要绝对资源路径');
  const senderPs1 = path.join(dataDir, 'integrations', 'send-event.ps1');
  const senderMjs = path.join(dataDir, 'integrations', 'send-event.mjs');
  const connectionFile = path.join(dataDir, 'connection.json');
  const ownershipFile = path.join(dataDir, 'hook-ownership.json');
  const configPaths = {
    codex: path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json'),
    claude: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'),
    antigravity: path.join(process.env.ANTIGRAVITY_CONFIG_DIR || path.join(os.homedir(), '.gemini', 'config'), 'hooks.json'),
  };
  let mutation = Promise.resolve();
  const nodeInfo = resolveNode();
  const nodeExe = nodeInfo?.exe || null;

  async function installSenders() {
    await mkdir(path.dirname(senderPs1), { recursive: true });
    await copyFile(path.join(resourceDir, 'send-event.ps1'), senderPs1);
    const mjsSource = path.join(resourceDir, 'send-event.mjs');
    if (existsSync(mjsSource)) await copyFile(mjsSource, senderMjs);
  }

  function buildAntigravityHook() {
    const quote = value => `"${value.replaceAll('"', '\\"')}"`;
    const command = nodeExe
      ? `${quote(nodeExe)} ${quote(senderMjs)} --source antigravity --connection-file ${quote(connectionFile)}`
      : `${quote(resolvePowerShell())} -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ${quote(senderPs1)} -Source antigravity -ConnectionFile ${quote(connectionFile)}`;
    const handler = { type: 'command', command, timeout: nodeExe ? 3 : 5 };
    return {
      enabled: true,
      SessionStart: [{ ...handler }],
      PreInvocation: [{ ...handler }],
      PostInvocation: [{ ...handler }],
      PreToolUse: [{ matcher: '*', hooks: [{ ...handler }] }],
      PostToolUse: [{ matcher: '*', hooks: [{ ...handler }] }],
      Stop: [{ ...handler }],
    };
  }

  function parseAntigravityConfig(raw, file) {
    let config;
    try { config = raw === null ? {} : JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch { throw new Error(`配置不是有效 JSON，未修改：${file}`); }
    if (!isObject(config)) throw new Error(`Hooks 配置结构无法合并，未修改：${file}`);
    return config;
  }

  function definition(source, event) {
    // Lifecycle boundaries arrive in order (sync); per-tool/model hooks stay async
    // and rely on tool IDs to tolerate begin/end delivery races (matches upstream).
    const async = !['SessionStart', 'UserPromptSubmit', 'SubagentStart', 'SubagentStop',
      'Stop', 'Interrupt', 'SessionEnd'].includes(event);
    const canUseShellNode = nodeExe && (!/\s/.test(nodeExe) || nodeInfo.onPath);
    const useNode = source === 'claude' ? Boolean(nodeExe) : canUseShellNode;
    const timeout = useNode ? 2 : 5;
    if (useNode) {
      const nodeArgs = [senderMjs, '--source', source, '--connection-file', connectionFile];
      if (source === 'claude') {
        return { type: 'command', command: nodeExe, args: nodeArgs, timeout, async, onFailure: 'continue' };
      }
      // Codex executes commandWindows via PowerShell (-Command). Leading double quotes
      // without `&` are parsed as a string literal in PowerShell, so use an unquoted
      // executable path (or bare `node` when PATH contains a spaced install dir).
      const nodeCmd = /\s/.test(nodeExe) ? 'node' : nodeExe;
      const quote = value => `"${value.replaceAll('"', '\\"')}"`;
      const command = `${nodeCmd} ${quote(senderMjs)} --source ${source} --connection-file ${quote(connectionFile)}`;
      return { type: 'command', command, commandWindows: command, timeout, async };
    }
    const psExe = resolvePowerShell();
    const commonArgs = ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden',
      '-ExecutionPolicy', 'Bypass', '-File', senderPs1, '-Source', source, '-ConnectionFile', connectionFile];
    if (source === 'claude') {
      return { type: 'command', command: psExe, args: commonArgs, timeout, async, onFailure: 'continue' };
    }
    // EncodedCommand quotes a literal script path independently of the parent shell.
    // Its payload contains only local paths and a source name, never an endpoint token.
    const invocation = `& ${psLiteral(senderPs1)} -Source ${psLiteral(source)} -ConnectionFile ${psLiteral(connectionFile)}`;
    const encoded = Buffer.from(invocation, 'utf16le').toString('base64');
    const psCmd = /\s/.test(psExe) ? `"${psExe}"` : psExe;
    const command = `${psCmd} -NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -EncodedCommand ${encoded}`;
    return { type: 'command', command, commandWindows: command, timeout, async };
  }

  async function ownership() {
    const raw = await readOptional(ownershipFile);
    if (raw === null) return {};
    try {
      const value = JSON.parse(raw);
      if (!isObject(value)) throw new Error();
      return value;
    } catch { throw new Error('桌宠 Hooks 所有权记录损坏，请保留现有配置后重新接入'); }
  }

  const canonicalDefaults = Object.fromEntries(
    Object.keys(EVENTS).map(source => [source, new Set(EVENTS[source].map(event => canonical(definition(source, event))))])
  );

  function owned(source, handler, registry) {
    const key = canonical(handler);
    if (canonicalDefaults[source]?.has(key)) return true;
    return Array.isArray(registry[source]) && registry[source].some(item => canonical(item) === key);
  }

  async function sourceStatus(source, registry) {
    const configPath = configPaths[source];
    try {
      if (source === 'antigravity') {
        const config = parseAntigravityConfig(await readOptional(configPath), configPath);
        const entry = config[ANTIGRAVITY_HOOK_KEY];
        const hasInstalledHooks = isObject(entry);
        const expected = canonical(buildAntigravityHook());
        const enabled = hasInstalledHooks && canonical(entry) === expected;
        const message = enabled ? '已配置，新开 Antigravity 会话后生效。'
          : hasInstalledHooks ? '接入项需要更新，可重新配置' : '未接入';
        return { enabled, hasInstalledHooks, ready: enabled, configPath, message };
      }
      const config = parseConfig(await readOptional(configPath), configPath);
      const installed = EVENTS[source].filter(event => (config.hooks?.[event] || [])
        .some(group => group.hooks.some(handler => owned(source, handler, registry))));
      const enabled = installed.length === EVENTS[source].length;
      const disabled = config.disableAllHooks === true;
      const setup = source === 'codex' && enabled ? await readCodexSetup(dataDir, configPath) : { ready: enabled };
      const message = disabled ? '工具设置已禁用 Hooks' : enabled
        ? source === 'codex' ? setup.message : '已配置，新开 Claude Code 会话后生效。'
        : installed.length ? '接入项不完整，可重新连接' : '未接入';
      return { enabled, hasInstalledHooks: installed.length > 0, ready: enabled && !disabled && setup.ready, configPath,
        ...(source === 'codex' ? { needsTrust: enabled && !setup.ready,
          canChooseExecutable: setup.canChooseExecutable, supportedEvents: setup.supportedEvents } : {}), message };
    } catch (error) { return { enabled: false, configPath, message: error.message }; }
  }

  async function status() {
    let registry;
    try { registry = await ownership(); }
    catch (error) {
      return Object.fromEntries(Object.keys(EVENTS).map(source => [source,
        { enabled: false, configPath: configPaths[source], message: error.message }]));
    }
    const rows = await Promise.all(Object.keys(EVENTS).map(async source => [source, await sourceStatus(source, registry)]));
    return Object.fromEntries(rows);
  }

  async function atomicWrite(file, raw, expected) {
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.whalepet-${randomUUID()}.tmp`;
    try {
      await writeFile(temp, raw, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      if (expected !== undefined && await readOptional(file) !== expected) {
        throw new Error('配置在接入时发生变化，已停止写入；请重新连接');
      }
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(temp, file);
          break;
        } catch (error) {
          if ((error.code === 'EPERM' || error.code === 'EBUSY') && attempt < 3) {
            await new Promise(resolve => setTimeout(resolve, 40 * (attempt + 1)));
            continue;
          }
          throw error;
        }
      }
    } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }

  async function change(source, enable, options = {}) {
    if (!Object.hasOwn(EVENTS, source)) throw new Error('不支持的 Hooks 来源');
    let configPath = configPaths[source];
    try { configPath = await realpath(configPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const before = await readOptional(configPath);
    if (source === 'antigravity') {
      const config = parseAntigravityConfig(before, configPath);
      const registry = await ownership();
      if (enable) {
        await installSenders();
        config[ANTIGRAVITY_HOOK_KEY] = buildAntigravityHook();
      } else {
        if (!Object.hasOwn(config, ANTIGRAVITY_HOOK_KEY)) return sourceStatus(source, registry);
        delete config[ANTIGRAVITY_HOOK_KEY];
      }
      const indent = before?.match(/\n([\t ]+)"/)?.[1] || '  ';
      const newline = before?.includes('\r\n') ? '\r\n' : '\n';
      const after = `${JSON.stringify(config, null, indent)}\n`.replaceAll('\n', newline);
      if (before !== null) {
        const backupDir = path.join(dataDir, 'hook-backups');
        await mkdir(backupDir, { recursive: true });
        await writeFile(path.join(backupDir, `${source}-${Date.now()}-${randomUUID()}.json`), before,
          { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        const backups = (await readdir(backupDir))
          .filter(name => name.startsWith(`${source}-`) && name.endsWith('.json'))
          .sort();
        for (const stale of backups.slice(0, Math.max(0, backups.length - 20))) {
          await unlink(path.join(backupDir, stale)).catch(() => {});
        }
      }
      await atomicWrite(configPath, after, before);
      return sourceStatus(source, registry);
    }
    const config = parseConfig(before, configPath);
    const registry = await ownership();
    let changed = false;
    const hooks = config.hooks || {};
    const finishSetup = async () => {
      if (enable && source === 'codex' && config.disableAllHooks !== true) {
        await configureCodex({ dataDir, hooksPath: configPaths.codex, executable: options.executable,
          commands: new Set(EVENTS.codex.map(event => definition('codex', event).commandWindows)) });
      }
      return sourceStatus(source, registry);
    };
    if (enable && EVENTS[source].every(event => (hooks[event] || []).some(group =>
      group.hooks.some(handler => canonical(handler) === canonical(definition(source, event)))))) {
      // Reconfiguring must not reorder hook groups: Codex trust keys include their indexes.
      await installSenders();
      return finishSetup();
    }
    if (!enable) for (const [event, groups] of Object.entries(hooks)) {
      hooks[event] = groups.map(group => {
        const ours = group.hooks.map(handler => owned(source, handler, registry));
        if (!ours.some(Boolean)) return group;
        // Our installer uses separate groups. If a user manually mixed handlers,
        // removing a non-trailing one would invalidate somebody else's trust key.
        const lastOther = ours.lastIndexOf(false);
        if (source === 'codex' && ours.some((isOurs, index) => isOurs && index < lastOther)) {
          throw new Error('桌宠与其他 Codex 钩子被混排在同一组，请先在 hooks.json 中分组后移除；现有配置未改动。');
        }
        changed = true;
        return { ...group, hooks: group.hooks.filter((_, index) => !ours[index]) };
      });
      // Empty groups in the middle are valid and preserve later groups' indexes.
      while (hooks[event].length && !hooks[event].at(-1).hooks.length) hooks[event].pop();
      if (!hooks[event].length && groups.length) delete hooks[event];
    }
    if (enable) {
      await installSenders();
      const installedHandlers = [];
      for (const event of EVENTS[source]) {
        const handler = definition(source, event);
        installedHandlers.push(handler);
        let replaced = false;
        for (const group of hooks[event] || []) {
          group.hooks = group.hooks.map(existing => {
            if (!owned(source, existing, registry)) return existing;
            replaced = true;
            return { ...handler };
          });
        }
        if (!replaced) {
          const group = { hooks: [{ ...handler }] };
          if (source === 'claude' && event === 'Notification') {
            group.matcher = 'permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input|quota_auto_resume_stale';
          }
          (hooks[event] ||= []).push(group);
        }
      }
      registry[source] = [...(Array.isArray(registry[source]) ? registry[source] : []), ...installedHandlers]
        .filter((item, index, list) => list.findIndex(candidate => canonical(candidate) === canonical(item)) === index);
      // Record exact owned handlers first, so an interrupted install is still removable.
      await atomicWrite(ownershipFile, `${JSON.stringify(registry, null, 2)}\n`);
      changed = true;
    }
    if (!changed) return sourceStatus(source, registry);
    if (Object.keys(hooks).length || config.hooks !== undefined) config.hooks = hooks;
    const indent = before?.match(/\n([\t ]+)"/)?.[1] || '  ';
    const newline = before?.includes('\r\n') ? '\r\n' : '\n';
    const after = `${JSON.stringify(config, null, indent)}\n`.replaceAll('\n', newline);
    if (before !== null) {
      const backupDir = path.join(dataDir, 'hook-backups');
      await mkdir(backupDir, { recursive: true });
      await writeFile(path.join(backupDir, `${source}-${Date.now()}-${randomUUID()}.json`), before,
        { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      const backups = (await readdir(backupDir))
        .filter(name => name.startsWith(`${source}-`) && name.endsWith('.json'))
        .sort();
      for (const stale of backups.slice(0, Math.max(0, backups.length - 20))) {
        await unlink(path.join(backupDir, stale)).catch(() => {});
      }
    }
    await atomicWrite(configPath, after, before);
    return finishSetup();
  }

  function enqueue(source, enable, options) {
    const next = mutation.then(() => change(source, enable, options));
    mutation = next.catch(() => {});
    return next;
  }
  return { status, enable: (source, options) => enqueue(source, true, options), disable: source => enqueue(source, false) };
}
