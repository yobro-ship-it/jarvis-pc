'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, session, dialog, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const store = require('./store');
const ps = require('./ps');
const actions = require('./actions');
const brain = require('./brain');
const { niceName } = require('./keys');

if (!app.requestSingleInstanceLock()) { app.quit(); }
// Keep the hidden pill window's microphone running at full speed.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// ---------- logging ----------
const ring = [];
function log(msg) {
  const line = new Date().toISOString().replace('T', ' ').slice(0, 19) + '  ' + msg;
  ring.push(line); if (ring.length > 300) ring.shift();
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'jarvis.log'), line + '\n'); } catch (e) { /* ignore */ }
}
process.on('uncaughtException', e => log('CRASH ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('REJECT ' + (e && e.stack || e)));
ps.hooks.onLog = log;

// ---------- state ----------
let pill = null, settingsWin = null, tray = null;
let state = 'idle'; // idle | recording | processing | speaking
let held = null;    // { mode, code, t0, cancelled }
let hideTimer = null, tentativeTimer = null, ttsWaiter = null;
let capture = null;
const wakeTimes = [];

function setState(s) { state = s; sendWake(); }
function sendWake() { if (pill && !pill.isDestroyed()) pill.webContents.send('wake:enable', { on: !!store.get().wake && state === 'idle' }); }

// ---------- pill window ----------
function createPill() {
  pill = new BrowserWindow({
    width: 680, height: 200, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  pill.setIgnoreMouseEvents(true);
  pill.setAlwaysOnTop(true, 'screen-saver');
  pill.loadFile(path.join(__dirname, 'renderer', 'pill.html'));
}

function placePill() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const wa = d.workArea;
  const w = 680, h = 200;
  pill.setBounds({ x: Math.round(wa.x + (wa.width - w) / 2), y: wa.y + wa.height - h - 6, width: w, height: h });
}

function showPill(st) {
  if (!pill || pill.isDestroyed()) return;
  clearTimeout(hideTimer);
  if (!pill.isVisible()) { placePill(); pill.showInactive(); }
  pill.webContents.send('ui:state', st);
}

function hidePill(delay) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!pill || pill.isDestroyed()) return;
    pill.webContents.send('ui:state', { state: 'hidden' });
    setTimeout(() => { if (state === 'idle' && pill && !pill.isDestroyed()) pill.hide(); }, 260);
  }, delay || 0);
}

function showError(msg, ms) {
  log('error: ' + msg);
  setState('idle');
  showPill({ state: 'error', text: msg });
  hidePill(ms || 3500);
}

// ---------- speech out ----------
function speak(text) {
  return new Promise(resolve => {
    if (!pill || pill.isDestroyed()) return resolve();
    const t = setTimeout(() => { ttsWaiter = null; resolve(); }, 6000 + text.length * 90);
    ttsWaiter = () => { clearTimeout(t); ttsWaiter = null; resolve(); };
    pill.webContents.send('tts', { action: 'speak', text });
  });
}
function stopSpeaking() {
  if (pill && !pill.isDestroyed()) pill.webContents.send('tts', { action: 'stop' });
  if (ttsWaiter) ttsWaiter();
}
ipcMain.on('tts:done', () => { if (ttsWaiter) ttsWaiter(); });

actions.hooks.speak = t => { if (store.get().speak) speak(t); };
actions.hooks.confirm = async text => {
  showPill({ state: 'acting', text: 'Waiting for your answer...' });
  const r = await dialog.showMessageBox({ type: 'question', buttons: ['Yes', 'No'], defaultId: 1, cancelId: 1, title: 'Jarvis', message: text, noLink: true });
  return r.response === 0;
};

// ---------- the assistant and dictation ----------
async function runAssistant(text) {
  setState('processing');
  log('you said: ' + text);
  showPill({ state: 'thinking', text: '“' + text + '”' });
  try {
    const reply = await brain.ask(text, label => showPill({ state: 'acting', text: label }));
    log('jarvis: ' + reply);
    showPill({ state: 'reply', text: reply });
    if (store.get().speak) {
      setState('speaking');
      await speak(reply);
      if (state === 'speaking') { setState('idle'); hidePill(1200); }
    } else {
      setState('idle');
      hidePill(Math.min(9000, 2200 + reply.length * 55));
    }
  } catch (e) {
    showError(e.message || String(e), 5000);
  }
}

const NOISE = /^(thanks?( you)?( for watching)?|you|bye|okay|\.+)[.! ]*$/i;

async function handleAudio(d) {
  if (!d || !d.wav) { setState('idle'); hidePill(0); return; }
  if (d.cancel) { setState('idle'); hidePill(0); return; }
  if (d.secs < 0.4) { setState('idle'); hidePill(0); return; }
  setState('processing');
  showPill({ state: 'thinking', text: 'Transcribing...' });
  let text = '';
  try { text = await brain.stt(Buffer.from(d.wav)); } catch (e) { return showError(e.message); }
  if (!text || (d.secs < 1.5 && NOISE.test(text))) { setState('idle'); showPill({ state: 'error', text: "Didn't catch that" }); hidePill(1200); return; }
  if (d.mode === 'dictation') {
    log('dictated: ' + text);
    try { await actions.pasteText(text); } catch (e) { return showError('Could not type: ' + e.message); }
    setState('idle');
    showPill({ state: 'done', text: text });
    hidePill(900);
    return;
  }
  await runAssistant(text);
}

ipcMain.on('audio:done', (_e, d) => { handleAudio(d).catch(e => showError(e.message)); });
ipcMain.on('audio:auto', (_e, d) => { handleAudio(d).catch(e => showError(e.message)); });
ipcMain.on('mic:error', (_e, m) => showError('Microphone problem: ' + m, 6000));
ipcMain.on('pill:ready', () => { sendWake(); log('pill ready'); });

const WAKE = /\b(?:hey |ok |okay )?(?:jarvis|jarvas|jervis|jarvus|garvis)\b[,.!?:\s]*(.*)$/i;
ipcMain.on('wake:segment', async (_e, d) => {
  if (state !== 'idle' || !store.get().wake || !d || !d.wav) return;
  const now = Date.now();
  while (wakeTimes.length && now - wakeTimes[0] > 60000) wakeTimes.shift();
  if (wakeTimes.length >= 12) return;
  wakeTimes.push(now);
  let text = '';
  try { text = await brain.stt(Buffer.from(d.wav), { prompt: 'Jarvis' }); } catch (e) { log('wake stt: ' + e.message); return; }
  const m = text.match(WAKE);
  if (!m || state !== 'idle') return;
  log('wake word heard: ' + text);
  const rest = (m[1] || '').trim();
  if (rest.split(/\s+/).filter(Boolean).length >= 2) { runAssistant(rest); return; }
  setState('recording');
  showPill({ state: 'listening', mode: 'assistant', text: 'Yes?' });
  pill.webContents.send('rec', { action: 'start', mode: 'assistant', auto: true });
});

// ---------- hold-to-talk hotkeys ----------
function beginHold(mode, code) {
  if (!store.groqKey()) { openSettings(); showError('Add your Groq key in the Jarvis settings first.', 4000); return; }
  if (state === 'speaking') { stopSpeaking(); setState('idle'); }
  if (state !== 'idle') return;
  clearTimeout(hideTimer);
  held = { mode, code, t0: Date.now(), cancelled: false };
  setState('recording');
  pill.webContents.send('rec', { action: 'start', mode, auto: false });
  tentativeTimer = setTimeout(() => {
    if (held && !held.cancelled) showPill({ state: 'listening', mode, text: mode === 'assistant' ? 'Listening...' : 'Dictating...' });
  }, 200);
}

function cancelHold() {
  if (!held) return;
  held.cancelled = true;
  clearTimeout(tentativeTimer);
  pill.webContents.send('rec', { action: 'cancel' });
  setState('idle');
  hidePill(0);
}

function endHold() {
  const h = held; held = null;
  clearTimeout(tentativeTimer);
  if (!h || h.cancelled) return;
  if (Date.now() - h.t0 < 300) { pill.webContents.send('rec', { action: 'cancel' }); setState('idle'); hidePill(0); return; }
  setState('processing');
  showPill({ state: 'thinking', text: 'Transcribing...' });
  pill.webContents.send('rec', { action: 'stop' });
}

function startHooks() {
  let hook;
  try { hook = require('uiohook-napi').uIOhook; } catch (e) {
    log('uiohook failed to load: ' + e.message);
    dialog.showErrorBox('Jarvis', 'Hotkeys could not start: ' + e.message);
    return;
  }
  hook.on('keydown', e => {
    if (capture) { const c = capture; capture = null; c(e.keycode === 1 ? null : e.keycode); return; }
    const s = store.get();
    if (held) {
      if (e.keycode !== held.code && Date.now() - held.t0 < 700) cancelHold(); // another key right away: it was a shortcut
      return;
    }
    if (e.keycode === s.assistantKey) beginHold('assistant', e.keycode);
    else if (e.keycode === s.dictationKey) beginHold('dictation', e.keycode);
  });
  hook.on('keyup', e => { if (held && e.keycode === held.code) endHold(); });
  hook.start();
  log('hotkeys started');
}

// ---------- settings ----------
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 540, height: 760, title: 'Jarvis settings', autoHideMenuBar: true, backgroundColor: '#14141a',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

ipcMain.handle('settings:get', () => {
  const s = Object.assign({}, store.get());
  s.hasKey = !!store.groqKey();
  delete s.groqKey;
  s.assistantKeyName = niceName(s.assistantKey);
  s.dictationKeyName = niceName(s.dictationKey);
  return s;
});
ipcMain.handle('settings:set', (_e, patch) => {
  const p = Object.assign({}, patch);
  if (p.groqKey === '' || p.groqKey == null) delete p.groqKey;
  store.set(p);
  const s = store.get();
  app.setLoginItemSettings({ openAtLogin: !!s.autostart });
  sendWake();
  updateTray();
  return true;
});
ipcMain.handle('key:capture', () => new Promise(resolve => {
  capture = code => resolve(code == null ? null : { code, name: niceName(code) });
  setTimeout(() => { if (capture) { capture = null; resolve(null); } }, 10000);
}));
ipcMain.handle('key:test', async () => {
  try {
    const r = await brain.stt(Buffer.alloc(0)).catch(e => e);
    // Empty audio is rejected with a 400 when the key is fine, and 401 when it is not.
    const m = String(r && r.message || '');
    if (m.includes('401')) return 'The key was rejected (401). Check that you copied the whole key.';
    if (m.includes('No Groq key')) return 'No key saved yet.';
    return 'The key works.';
  } catch (e) { return 'Could not test: ' + e.message; }
});
ipcMain.handle('log:get', () => ring.slice(-120).join('\n'));
ipcMain.handle('log:open', () => shell.openPath(path.join(app.getPath('userData'), 'jarvis.log')));
ipcMain.handle('app:version', () => app.getVersion());

// ---------- tray ----------
function updateTray() {
  if (!tray) return;
  const s = store.get();
  tray.setToolTip('Jarvis: hold ' + niceName(s.assistantKey) + ' to talk, ' + niceName(s.dictationKey) + ' to dictate');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Settings', click: openSettings },
    { label: 'Always listen for "Jarvis"', type: 'checkbox', checked: !!s.wake, click: i => { store.set({ wake: i.checked }); sendWake(); } },
    { type: 'separator' },
    { label: 'Quit Jarvis', click: () => app.quit() }
  ]));
}

app.on('second-instance', () => openSettings());
app.on('window-all-closed', () => { /* stay in the tray */ });
app.on('before-quit', () => { try { require('uiohook-napi').uIOhook.stop(); } catch (e) { /* ignore */ } ps.stop(); });

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');
  store.get();
  app.setLoginItemSettings({ openAtLogin: !!store.get().autostart });
  createPill();
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.on('click', openSettings);
  updateTray();
  startHooks();
  ps.start();
  log('Jarvis ' + app.getVersion() + ' started');
  if (!store.groqKey()) openSettings();
});
