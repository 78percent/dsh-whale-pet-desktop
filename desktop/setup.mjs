import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectHostEnvironment } from './integrations/env.mjs';

const desktopRoot = path.dirname(fileURLToPath(import.meta.url));
const args = new Set(process.argv.slice(2));
const doctorOnly = args.has('--doctor');
const forceRebuild = args.has('--rebuild');

function run(cmd, cmdArgs, label) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(cmd, cmdArgs, {
    cwd: desktopRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

function checkNpm() {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['-v'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    shell: process.platform === 'win32',
  });
  return res.status === 0 ? res.stdout.trim() : null;
}

function hasElectronBinary() {
  const distDir = path.join(desktopRoot, 'node_modules', 'electron', 'dist');
  const exe = process.platform === 'win32' ? 'electron.exe' : 'electron';
  return existsSync(path.join(distDir, exe));
}

function hasEsbuildBinary() {
  const res = spawnSync(process.execPath, ['-e', "import('esbuild').then(m => m.version).then(v => console.log(v))"], {
    cwd: desktopRoot,
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
  });
  return res.status === 0 && Boolean(res.stdout.trim());
}

function hasBuiltDist() {
  return (
    existsSync(path.join(desktopRoot, 'dist', 'pet.js')) &&
    existsSync(path.join(desktopRoot, 'dist', 'settings.js')) &&
    existsSync(path.join(desktopRoot, 'dsh-bridge', 'lib', 'client.js'))
  );
}

const currentNodeMajor = Number(process.versions.node.split('.')[0]);
const hostEnv = inspectHostEnvironment();
const npmVersion = checkNpm();
const nodeModulesOk = existsSync(path.join(desktopRoot, 'node_modules', 'electron', 'package.json'));
const electronOk = nodeModulesOk && hasElectronBinary();
const esbuildOk = nodeModulesOk && hasEsbuildBinary();
const distOk = hasBuiltDist();

console.log('WhalePet Desktop — Host Environment Check');
console.log('-----------------------------------------');
console.log(`Platform:        ${hostEnv.platform} (${hostEnv.arch})`);
console.log(`Current Node:    v${process.versions.node}${currentNodeMajor < 24 ? ' (WARN: Node 24+ recommended for dev/build)' : ' (OK)'}`);
console.log(`npm:             ${npmVersion ? `v${npmVersion} (OK)` : 'NOT FOUND (ERROR)'}`);
console.log(`Hook Transport:  ${hostEnv.preferredTransport === 'node' ? `Node.js ${hostEnv.node.version} [${hostEnv.node.source}] (${hostEnv.node.exe})` : `PowerShell fallback (${hostEnv.powershell.exe})`}`);
console.log(`node_modules:    ${nodeModulesOk ? 'installed' : 'missing'}`);
console.log(`Electron binary: ${electronOk ? 'ready' : 'missing'}`);
console.log(`esbuild binary:  ${esbuildOk ? 'ready' : 'missing'}`);
console.log(`Renderer dist:   ${distOk ? 'built' : 'not built'}`);

if (currentNodeMajor < 18) {
  console.error('\nERROR: Node.js >= 18 is required (Node 24+ recommended).');
  process.exit(1);
}
if (!npmVersion) {
  console.error('\nERROR: npm was not found on PATH.');
  process.exit(1);
}

if (doctorOnly) {
  const ready = nodeModulesOk && electronOk && esbuildOk && distOk;
  console.log(`\nDoctor summary: ${ready ? 'READY (run "npm start")' : 'NEEDS SETUP (run "npm run setup")'}`);
  process.exit(ready ? 0 : 1);
}

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
if (!nodeModulesOk) {
  run(npmCmd, ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], 'Installing desktop dependencies (npm ci --ignore-scripts)');
}
if (!hasElectronBinary()) {
  run(process.execPath, ['node_modules/electron/install.js'], 'Installing Electron binary');
}
if (!hasEsbuildBinary()) {
  run(process.execPath, ['node_modules/esbuild/install.js'], 'Installing esbuild binary');
}
if (forceRebuild || !hasBuiltDist()) {
  run(npmCmd, ['run', 'build'], 'Building desktop renderer and DSH bridge');
}

console.log('\nSetup complete! Run "npm start" to launch WhalePet Desktop.');
