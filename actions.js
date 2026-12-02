'use strict';
// Everything Jarvis can do on the PC. Each tool returns a short text result for the AI to read.
const fs = require('fs');
const path = require('path');
const { app, shell, clipboard, Notification, screen } = require('electron');
const ps = require('./ps');
const { parseCombo, MEDIA } = require('./keys');

const hooks = { speak: null, confirm: null, log: () => {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function resolvePath(p) {
  let s = String(p || '').trim().replace(/^["']|["']$/g, '');
  const named = { desktop: 'desktop', documents: 'documents', downloads: 'downloads', pictures: 'pictures', music: 'music', videos: 'videos', home: 'home' };
  const m = s.match(/^(desktop|documents|downloads|pictures|music|videos|home)(?:[\\/](.*))?$/i);
  if (m) return path.join(app.getPath(named[m[1].toLowerCase()]), m[2] || '');
  s = s.replace(/^%([^%]+)%/, (_, v) => process.env[v] || '');
  if (s.startsWith('~')) s = path.join(app.getPath('home'), s.slice(1));
  return path.resolve(s);
}

// PowerShell array of [vk, extended] pairs. The (,@()) form keeps a single key from being flattened.
const keyArr = keys => '(' + keys.map(k => '(,@(' + k[0] + ',' + k[1] + '))').join('+') + ')';

async function pasteText(text) {
  const prev = clipboard.readText();
  clipboard.writeText(text);
  await ps.run('KeyTap ' + keyArr([[0x11, 0], [0x56, 0]]));
  setTimeout(() => { try { clipboard.writeText(prev); } catch (e) { /* ignore */ } }, 700);
}

async function pressKeys(combo) {
  const keys = parseCombo(combo);
  if (!keys) return 'Unknown key combination: ' + combo;
  const r = await ps.run('KeyTap ' + keyArr(keys));
  return r.startsWith('ERR') ? r : 'Pressed ' + combo;
}

async function volume(action, level) {
  if (action === 'mute') { await ps.run('Tap1 ' + MEDIA.mute); return 'Toggled mute'; }
  if (action === 'up') { await ps.run('1..5 | % { Tap1 ' + MEDIA.volup + ' }'); return 'Volume up'; }
  if (action === 'down') { await ps.run('1..5 | % { Tap1 ' + MEDIA.voldown + ' }'); return 'Volume down'; }
  if (action === 'set') {
    const n = Math.max(0, Math.min(100, Math.round(Number(level))));
    if (!isFinite(n)) return 'Give a level from 0 to 100';
    await ps.run('1..50 | % { Tap1 ' + MEDIA.voldown + ' }; 1..' + Math.round(n / 2) + ' | % { Tap1 ' + MEDIA.volup + ' }');
    return 'Volume set to about ' + n + '%';
  }
  return 'Unknown volume action';
}

async function media(action) {
  const k = { play_pause: MEDIA.playpause, next: MEDIA.next, previous: MEDIA.previous, stop: MEDIA.stop }[action];
  if (!k) return 'Unknown media action';
  await ps.run('Tap1 ' + k);
  return 'Media: ' + action;
}

async function openApp(name) {
  const n = ps.q(name);
  const script = '$n=' + n + '; if(-not $global:StartApps){$global:StartApps=Get-StartApps}; $a=$global:StartApps; ' +
    '$m=$a|?{$_.Name -eq $n}|select -f 1; if(-not $m){$m=$a|?{$_.Name -like ($n+"*")}|select -f 1}; if(-not $m){$m=$a|?{$_.Name -like ("*"+$n+"*")}|select -f 1}; ' +
    'if($m){Start-Process ("shell:AppsFolder\\"+$m.AppID); "Opened "+$m.Name}else{ try{Start-Process $n; "Started "+$n}catch{"No app found called "+$n} }';
  return ps.run(script, 30000);
}

async function windowOp(action, target) {
  if (action === 'minimize') { await ps.run('[W]::ShowWindow([W]::GetForegroundWindow(),6)'); return 'Minimized'; }
  if (action === 'maximize') { await ps.run('[W]::ShowWindow([W]::GetForegroundWindow(),3)'); return 'Maximized'; }
  if (action === 'restore') { await ps.run('[W]::ShowWindow([W]::GetForegroundWindow(),9)'); return 'Restored'; }
  if (action === 'show_desktop') return pressKeys('win+d');
  if (action === 'switch_next') return pressKeys('alt+tab');
  if (action === 'close') return pressKeys('alt+f4');
  if (action === 'focus') {
    const t = ps.q(target || '');
    const r = await ps.run('$t=' + t + '; $p=Get-Process | ?{$_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -like ("*"+$t+"*") -or $_.ProcessName -like ("*"+$t+"*"))} | select -f 1; ' +
      'if($p){ if([W]::IsIconic($p.MainWindowHandle)){[W]::ShowWindow($p.MainWindowHandle,9)|Out-Null}; Tap1 0x12; [W]::SetForegroundWindow($p.MainWindowHandle)|Out-Null; "Focused "+$p.MainWindowTitle }else{ "No window matches "+$t }');
    return r;
  }
  if (action === 'list') {
    return ps.run('Get-Process | ?{$_.MainWindowTitle} | %{ $_.ProcessName + " - " + $_.MainWindowTitle } | select -f 25');
  }
  return 'Unknown window action';
}

async function click(x, y, button, double) {
  // The PowerShell helper is not DPI aware, so it works in the same scaled units Electron reports.
  const sz = screen.getPrimaryDisplay().size;
  const px = Math.round(Math.max(0, Math.min(sz.width - 1, x)));
  const py = Math.round(Math.max(0, Math.min(sz.height - 1, y)));
  const right = String(button).toLowerCase() === 'right';
  const down = right ? 8 : 2, up = right ? 16 : 4;
  const one = '[W]::mouse_event(' + down + ',0,0,0,[UIntPtr]::Zero); [W]::mouse_event(' + up + ',0,0,0,[UIntPtr]::Zero); ';
  await ps.run('[W]::SetCursorPos(' + px + ',' + py + '); ' + one + (double ? 'Start-Sleep -Milliseconds 80; ' + one : ''));
  return (double ? 'Double-clicked' : 'Clicked') + ' at ' + px + ',' + py;
}

async function scroll(amount) {
  const n = Math.round(Number(amount) || 0) * 120;
  await ps.run('[W]::mouse_event(0x0800,0,0,' + n + ',[UIntPtr]::Zero)');
  return 'Scrolled';
}

function listDir(p) {
  const d = resolvePath(p);
  const items = fs.readdirSync(d, { withFileTypes: true }).slice(0, 80).map(e => (e.isDirectory() ? '[folder] ' : '') + e.name);
  return d + ' has ' + items.length + ' shown:\n' + items.join('\n');
}

function readFile(p, max) {
  const f = resolvePath(p);
  const st = fs.statSync(f);
  if (st.size > 5 * 1024 * 1024) return 'That file is too big to read (' + Math.round(st.size / 1024) + ' KB)';
  const t = fs.readFileSync(f, 'utf8');
  const lim = Math.min(Number(max) || 4000, 12000);
  return t.length > lim ? t.slice(0, lim) + '\n...(cut, file has ' + t.length + ' characters)' : t;
}

async function findFiles(name, dir) {
  const d = resolvePath(dir || 'home');
  const r = await ps.run('Get-ChildItem -LiteralPath ' + ps.q(d) + ' -Recurse -ErrorAction SilentlyContinue -Filter ' + ps.q('*' + name + '*') + ' | select -First 15 -ExpandProperty FullName', 40000);
  return r || 'Nothing found';
}

function setTimer(minutes, label) {
  const ms = Math.max(0.05, Number(minutes)) * 60000;
  setTimeout(() => {
    try { new Notification({ title: 'Timer', body: label || 'Time is up' }).show(); } catch (e) { /* ignore */ }
    if (hooks.speak) hooks.speak((label ? label + '. ' : '') + 'Your timer is done.');
  }, ms);
  return 'Timer set for ' + minutes + ' minutes';
}

// name, description, JSON schema of the arguments, risky (needs a yes) and the function.
const TOOLS = [
  { name: 'open_app', description: 'Open an installed Windows app by name, like Chrome, Spotify, Notepad, Calculator, Settings.', params: { name: 'string' }, run: a => openApp(a.name), label: a => 'Opening ' + a.name },
  { name: 'open_url', description: 'Open a website in the default browser.', params: { url: 'string' },
    run: async a => { const u = String(a.url); if (!/^https?:\/\//i.test(u)) return 'Only http and https links are allowed'; await shell.openExternal(u); return 'Opened ' + u; }, label: () => 'Opening website' },
  { name: 'web_search', description: 'Search Google in the browser. You cannot read results yourself; this only opens them for the user.', params: { query: 'string' },
    run: async a => { await shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(a.query)); return 'Opened a search for ' + a.query; }, label: a => 'Searching ' + a.query },
  { name: 'type_text', description: 'Type text into the app that is focused right now (it is pasted).', params: { text: 'string' }, run: async a => { await pasteText(String(a.text)); return 'Typed'; }, label: () => 'Typing' },
  { name: 'press_keys', description: 'Press a keyboard shortcut or key, like "ctrl+c", "alt+tab", "win+d", "enter", "f5".', params: { keys: 'string' }, run: a => pressKeys(a.keys), label: a => 'Pressing ' + a.keys },
  { name: 'volume', description: 'Change the PC volume. action is up, down, mute or set (set needs level 0-100).', params: { action: 'string', level: 'number?' }, run: a => volume(a.action, a.level), label: () => 'Volume' },
  { name: 'media', description: 'Control media playback: play_pause, next, previous, stop.', params: { action: 'string' }, run: a => media(a.action), label: () => 'Media' },
  { name: 'window', description: 'Control windows. action: minimize, maximize, restore, close (the current window), show_desktop, switch_next, focus (needs target = part of a window or app name), list (shows open windows).', params: { action: 'string', target: 'string?' },
    risky: a => a.action === 'close', riskText: () => 'Close the current window?', run: a => windowOp(a.action, a.target), label: a => 'Window: ' + a.action },
  { name: 'click', description: 'Click the mouse at screen pixel coordinates x,y. button left or right. Use only when the user gives a position.', params: { x: 'number', y: 'number', button: 'string?', double: 'boolean?' }, run: a => click(a.x, a.y, a.button, a.double), label: () => 'Clicking' },
  { name: 'scroll', description: 'Scroll the mouse wheel. Positive scrolls up, negative scrolls down (about 3 lines per unit).', params: { amount: 'number' }, run: a => scroll(a.amount), label: () => 'Scrolling' },
  { name: 'list_folder', description: 'List files in a folder. Paths can start with desktop, documents, downloads, pictures, music, videos or home.', params: { path: 'string' }, run: async a => listDir(a.path), label: () => 'Looking in folder' },
  { name: 'read_file', description: 'Read a text file.', params: { path: 'string', max_chars: 'number?' }, run: async a => readFile(a.path, a.max_chars), label: () => 'Reading file' },
  { name: 'find_files', description: 'Find files by part of the name inside a folder (searches subfolders).', params: { name: 'string', folder: 'string?' }, run: a => findFiles(a.name, a.folder), label: () => 'Searching files' },
  { name: 'open_path', description: 'Open a file or folder with its default app.', params: { path: 'string' }, run: async a => { const r = await shell.openPath(resolvePath(a.path)); return r ? 'Could not open: ' + r : 'Opened'; }, label: () => 'Opening' },
  { name: 'write_file', description: 'Create or overwrite a text file.', params: { path: 'string', content: 'string' },
    risky: a => fs.existsSync(resolvePath(a.path)), riskText: a => 'Overwrite ' + resolvePath(a.path) + '?',
    run: async a => { const f = resolvePath(a.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(a.content)); return 'Saved ' + f; }, label: () => 'Writing file' },
  { name: 'make_folder', description: 'Create a folder.', params: { path: 'string' }, run: async a => { const f = resolvePath(a.path); fs.mkdirSync(f, { recursive: true }); return 'Created ' + f; }, label: () => 'Creating folder' },
  { name: 'delete_path', description: 'Move a file or folder to the Recycle Bin.', params: { path: 'string' }, risky: () => true, riskText: a => 'Move ' + resolvePath(a.path) + ' to the Recycle Bin?',
    run: async a => { await shell.trashItem(resolvePath(a.path)); return 'Moved to the Recycle Bin'; }, label: () => 'Deleting' },
  { name: 'clipboard', description: 'Read the clipboard text (action get) or put text in it (action set, with text).', params: { action: 'string', text: 'string?' },
    run: async a => { if (a.action === 'set') { clipboard.writeText(String(a.text || '')); return 'Copied'; } return clipboard.readText() || '(clipboard is empty)'; }, label: () => 'Clipboard' },
  { name: 'set_timer', description: 'Set a timer that notifies and speaks when done.', params: { minutes: 'number', label: 'string?' }, run: async a => setTimer(a.minutes, a.label), label: () => 'Setting timer' },
  { name: 'screen_size', description: 'Get the screen size in pixels.', params: {}, run: async () => { const d = screen.getPrimaryDisplay(); return d.size.width + 'x' + d.size.height; }, label: () => 'Checking screen' }
];

function schema() {
  return TOOLS.map(t => {
    const props = {}; const req = [];
    for (const [k, v] of Object.entries(t.params)) {
      const opt = v.endsWith('?'); const ty = v.replace('?', '');
      props[k] = { type: ty };
      if (!opt) req.push(k);
    }
    return { type: 'function', function: { name: t.name, description: t.description, parameters: { type: 'object', properties: props, required: req } } };
  });
}

async function execute(name, args, confirmEnabled) {
  const t = TOOLS.find(x => x.name === name);
  if (!t) return { text: 'Unknown tool ' + name, label: 'Working' };
  const label = t.label ? t.label(args) : name;
  try {
    if (confirmEnabled && t.risky && t.risky(args)) {
      const ok = hooks.confirm ? await hooks.confirm(t.riskText ? t.riskText(args) : 'Allow this?') : false;
      if (!ok) return { text: 'The user said no. Do not do it.', label };
    }
    const text = await t.run(args || {});
    return { text: String(text), label };
  } catch (e) {
    return { text: 'Error: ' + (e && e.message ? e.message : e), label };
  }
}

module.exports = { TOOLS, schema, execute, pasteText, hooks, resolvePath, label: n => { const t = TOOLS.find(x => x.name === n); return t ? t.label : null; } };
