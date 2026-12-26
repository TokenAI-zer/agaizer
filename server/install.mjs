// Install or remove AGAIZER: copy to ~/.agaizer/app, launchd service, Claude Code and Codex hooks.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EVENTS = ['PermissionRequest', 'UserPromptSubmit', 'Stop', 'SessionStart', 'SessionEnd'];
const LABEL = 'local.agaizer.daemon';
// Copy outside the Desktop: launchd may not have permission to read it.
const FILES = ['main.mjs', 'core.mjs', 'metrics.mjs', 'agents.mjs', 'hook.sh'];

export function withoutHooks(config, script) {
  const result = structuredClone(config);
  for (const [event, groups] of Object.entries(result.hooks ?? {})) {
    const kept = groups
      .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((hook) => !hook.command?.includes(script)) }))
      .filter((group, index) => group.hooks.length || !groups[index].hooks?.length);
    if (kept.length) result.hooks[event] = kept;
    else if (groups.length) delete result.hooks[event];
  }
  return result;
}

export function withHooks(config, script, agent) {
  const result = withoutHooks(config, script);
  result.hooks ??= {};
  for (const event of EVENTS) {
    if (agent === 'codex' && event === 'SessionEnd') continue;
    (result.hooks[event] ??= []).push({ hooks: [{ type: 'command', command: `'${script}' ${agent}`, timeout: 620 }] });
  }
  return result;
}

function updateJson(path, change) {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '{}';
  const next = `${JSON.stringify(change(JSON.parse(text)), null, 2)}\n`;
  if (!existsSync(path)) { writeFileSync(path, next, { mode: 0o600 }); return; }
  writeFileSync(`${path}.agaizer-tmp`, next, { mode: statSync(path).mode & 0o777 });
  renameSync(`${path}.agaizer-tmp`, path);
}

function main(command) {
  if (!['install', 'uninstall'].includes(command)) throw new Error('Usage: install.mjs install|uninstall');
  const home = homedir(), data = join(home, '.agaizer'), app = join(data, 'app'), script = join(app, 'hook.sh');
  const piAgent = join(home, '.pi', 'agent'), piExtension = join(piAgent, 'extensions', 'agaizer.js');
  const plist = join(home, 'Library/LaunchAgents', `${LABEL}.plist`), domain = `gui/${process.getuid()}`;
  const targets = [['claude', join(home, '.claude/settings.json')], ['codex', join(home, '.codex/hooks.json')]]
    .filter(([, path]) => existsSync(dirname(path)));
  const stop = () => { try { execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' }); } catch { /* not active */ } };

  if (command === 'uninstall') {
    for (const [, path] of targets) if (existsSync(path)) updateJson(path, (config) => withoutHooks(config, script));
    stop();
    rmSync(plist, { force: true });
    rmSync(data, { recursive: true, force: true });
    rmSync(piExtension, { force: true });
    console.log('Removed hooks, service, and ~/.agaizer. Remove the app on the phone manually.');
    return;
  }
  mkdirSync(app, { recursive: true, mode: 0o700 });
  for (const file of FILES) copyFileSync(join(dirname(fileURLToPath(import.meta.url)), file), join(app, file));
  if (existsSync(piAgent)) {
    mkdirSync(dirname(piExtension), { recursive: true });
    copyFileSync(join(dirname(fileURLToPath(import.meta.url)), 'pi-extension.js'), piExtension);
  }
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${process.execPath}</string><string>${join(app, 'main.mjs')}</string><string>serve</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>LANG</key><string>it_IT.UTF-8</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardErrorPath</key><string>${join(data, 'errori.log')}</string>
</dict></plist>
`);
  stop();
  for (let attempt = 0; ; attempt++) {
    try { execFileSync('launchctl', ['bootstrap', domain, plist], { stdio: 'pipe' }); break; }
    catch (error) { if (attempt === 9) throw error; execFileSync('sleep', ['0.5']); }
  }
  for (const [agent, path] of targets) updateJson(path, (config) => withHooks(config, script, agent));
  console.log(`Installed. Pairing: '${process.execPath}' '${join(app, 'main.mjs')}' pair <mac-ip>`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2]);
