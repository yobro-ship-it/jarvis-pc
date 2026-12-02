'use strict';
// Small settings file in the user's app-data folder. The Groq key is encrypted with Windows (DPAPI) when possible.
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const DEFAULTS = {
  groqKey: '',
  assistantKey: 3613, // Right Ctrl
  dictationKey: 54,   // Right Shift
  wake: false,
  speak: true,
  confirm: true,
  autostart: false,
  lang: '',
  name: '',
  model: 'openai/gpt-oss-120b'
};

let data = null;
const file = () => path.join(app.getPath('userData'), 'settings.json');

function load() {
  data = Object.assign({}, DEFAULTS);
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    Object.assign(data, j);
  } catch (e) { /* first run */ }
  return data;
}

function decodeKey() {
  const k = data.groqKey || '';
  if (k.startsWith('enc:')) {
    try { return safeStorage.decryptString(Buffer.from(k.slice(4), 'base64')); } catch (e) { return ''; }
  }
  return k.startsWith('raw:') ? k.slice(4) : k;
}

function get() { if (!data) load(); return data; }
function groqKey() { if (!data) load(); return decodeKey(); }

function set(patch) {
  if (!data) load();
  const p = Object.assign({}, patch);
  if (typeof p.groqKey === 'string') {
    const k = p.groqKey.trim();
    if (k === '') p.groqKey = '';
    else if (safeStorage.isEncryptionAvailable()) p.groqKey = 'enc:' + safeStorage.encryptString(k).toString('base64');
    else p.groqKey = 'raw:' + k;
  }
  Object.assign(data, p);
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(data, null, 2));
  return data;
}

module.exports = { get, set, groqKey, DEFAULTS };
