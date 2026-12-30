import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';

const MIN_HOOK_NODE_MAJOR = 18;
const versionCache = new Map();

function probeNodeVersion(exe) {
  if (versionCache.has(exe)) return versionCache.get(exe);
  try {
    const out = execFileSync(exe, ['-v'], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = /^v(\d+)\.(\d+)\.(\d+)/.exec(out);
    if (!match) {
      versionCache.set(exe, null);
      return null;
    }
    const info = { version: out, major: Number(match[1]) };
    versionCache.set(exe, info);
    return info;
  } catch {
    versionCache.set(exe, null);
    return null;
  }
}

export function clearEnvironmentCache() {
  versionCache.clear();
}

/**
 * Discovers a usable Node.js executable (>= v18) across PATH and common Windows
 * installers / version managers (nvm-windows, Volta, Scoop, Chocolatey, Program Files).
 */
export function detectNodeRuntime(env = process.env, platform = process.platform) {
  if (env.WHALEPET_DISABLE_NODE_HOOK === '1') return null;
  const exeName = platform === 'win32' ? 'node.exe' : 'node';
  const seen = new Set();
  const candidates = [];

  const pushCandidate = (exe, onPath, source) => {
    if (!exe) return;
    const norm = platform === 'win32' ? path.resolve(exe).toLowerCase() : path.resolve(exe);
    if (seen.has(norm)) return;
    seen.add(norm);
    candidates.push({ exe, onPath, source });
  };

  for (const dir of (env.PATH || '').split(path.delimiter).filter(Boolean)) {
    pushCandidate(path.join(dir, exeName), true, 'PATH');
  }

  if (platform === 'win32') {
    const home = env.USERPROFILE || os.homedir();
    if (env.NVM_SYMLINK) pushCandidate(path.join(env.NVM_SYMLINK, 'node.exe'), false, 'nvm-windows');
    if (env.VOLTA_HOME) pushCandidate(path.join(env.VOLTA_HOME, 'bin', 'node.exe'), false, 'Volta');
    if (home) {
      pushCandidate(path.join(home, '.volta', 'bin', 'node.exe'), false, 'Volta');
      pushCandidate(path.join(home, 'scoop', 'shims', 'node.exe'), false, 'Scoop');
      pushCandidate(path.join(home, 'scoop', 'apps', 'nodejs', 'current', 'node.exe'), false, 'Scoop');
      pushCandidate(path.join(home, 'scoop', 'apps', 'nodejs-lts', 'current', 'node.exe'), false, 'Scoop');
    }
    if (env.ProgramData) pushCandidate(path.join(env.ProgramData, 'chocolatey', 'bin', 'node.exe'), false, 'Chocolatey');
    if (env.ProgramFiles) pushCandidate(path.join(env.ProgramFiles, 'nodejs', 'node.exe'), false, 'ProgramFiles');
    if (env['ProgramFiles(x86)']) pushCandidate(path.join(env['ProgramFiles(x86)'], 'nodejs', 'node.exe'), false, 'ProgramFiles(x86)');
    if (env.LOCALAPPDATA) {
      pushCandidate(path.join(env.LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe'), false, 'LocalAppData');
      pushCandidate(path.join(env.LOCALAPPDATA, 'fnm_multishells', 'default', 'node.exe'), false, 'fnm');
    }
  } else {
    for (const dir of ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin']) {
      pushCandidate(path.join(dir, exeName), false, 'system');
    }
  }

  for (const candidate of candidates) {
    if (!existsSync(candidate.exe)) continue;
    const ver = probeNodeVersion(candidate.exe);
    if (ver && ver.major >= MIN_HOOK_NODE_MAJOR) {
      return {
        exe: candidate.exe,
        version: ver.version,
        major: ver.major,
        onPath: candidate.onPath,
        source: candidate.source,
      };
    }
  }
  return null;
}

export function detectPowerShell(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const sysRoot = env.SystemRoot || env.WINDIR || 'C:\\Windows';
    const full = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (existsSync(full)) return { exe: full, exists: true };
  }
  return { exe: 'powershell.exe', exists: platform === 'win32' };
}

export function inspectHostEnvironment(env = process.env, platform = process.platform) {
  const node = detectNodeRuntime(env, platform);
  const powershell = detectPowerShell(env, platform);
  return {
    platform,
    arch: process.arch,
    node,
    powershell,
    preferredTransport: node ? 'node' : 'powershell',
  };
}

function isAbsoluteExe(value) {
  return typeof value === 'string' && (path.isAbsolute(value) || /^[a-zA-Z]:[\\/]/.test(value));
}

/**
 * Verifies that any absolute executable or sender script path referenced by an
 * installed hook handler still exists on disk (catches moved/uninstalled Node
 * or migrated configs across machines).
 */
export function validateInstalledHandler(handler) {
  if (!handler || typeof handler !== 'object') return { ok: true };
  // Claude exec-form: { command: exe, args: [...] }
  if (Array.isArray(handler.args)) {
    if (isAbsoluteExe(handler.command) && !existsSync(handler.command)) {
      return { ok: false, missing: handler.command };
    }
    const scriptArg = handler.args.find((a) => typeof a === 'string' && /send-event\.(mjs|ps1)$/i.test(a));
    if (scriptArg && isAbsoluteExe(scriptArg) && !existsSync(scriptArg)) {
      return { ok: false, missing: scriptArg };
    }
    return { ok: true };
  }
  // Shell-form (Codex / Antigravity): command or commandWindows
  const cmd = typeof handler.commandWindows === 'string' ? handler.commandWindows : handler.command;
  if (typeof cmd !== 'string' || !cmd.trim()) return { ok: true };
  const trimmed = cmd.trim();
  let exeToken = '';
  if (trimmed.startsWith('"')) {
    const end = trimmed.indexOf('"', 1);
    if (end > 1) exeToken = trimmed.slice(1, end);
  } else {
    exeToken = trimmed.split(/\s+/)[0];
  }
  if (isAbsoluteExe(exeToken) && !existsSync(exeToken)) {
    return { ok: false, missing: exeToken };
  }
  const scriptMatch = /"([^"]*send-event\.(?:mjs|ps1))"/i.exec(trimmed);
  if (scriptMatch && isAbsoluteExe(scriptMatch[1]) && !existsSync(scriptMatch[1])) {
    return { ok: false, missing: scriptMatch[1] };
  }
  return { ok: true };
}
