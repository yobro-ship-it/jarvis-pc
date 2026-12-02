'use strict';
// Talks to Groq: speech to text, and the assistant that decides which tools to use.
const { app } = require('electron');
const actions = require('./actions');
const store = require('./store');

const API = 'https://api.groq.com/openai/v1';
const FALLBACKS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];

class AiError extends Error {}

async function stt(wav, opts) {
  const key = store.groqKey();
  if (!key) throw new AiError('No Groq key yet. Open Jarvis settings and paste one.');
  const s = store.get();
  const fd = new FormData();
  fd.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  fd.append('model', 'whisper-large-v3-turbo');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  if (s.lang) fd.append('language', s.lang);
  fd.append('prompt', (opts && opts.prompt) || 'Jarvis. Voice commands for a Windows PC.');
  const r = await fetch(API + '/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
  if (!r.ok) throw new AiError('Speech recognition failed (' + r.status + '): ' + (await r.text()).slice(0, 160));
  const j = await r.json();
  return String(j.text || '').trim();
}

async function chatOnce(model, messages, tools) {
  const key = store.groqKey();
  const body = { model, messages, temperature: 0.3, max_tokens: 1024 };
  if (tools) { body.tools = tools; body.tool_choice = 'auto'; }
  const r = await fetch(API + '/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) { const e = new AiError('AI error ' + r.status + ': ' + (await r.text()).slice(0, 200)); e.status = r.status; throw e; }
  return (await r.json()).choices[0].message;
}

// Tries the chosen model, then others if it is missing or rate limited.
async function chat(messages, tools) {
  const want = store.get().model || FALLBACKS[0];
  const order = [want].concat(FALLBACKS.filter(m => m !== want));
  let last = null;
  for (const m of order) {
    try { return await chatOnce(m, messages, tools); } catch (e) {
      last = e;
      if (!(e.status === 404 || e.status === 429 || e.status >= 500 || e.status === 400)) break;
    }
  }
  throw last || new AiError('AI is not reachable');
}

let history = [];
let lastAt = 0;

function system() {
  const s = store.get();
  const d = new Date();
  const folders = ['desktop', 'documents', 'downloads'].map(n => n + '=' + app.getPath(n)).join(', ');
  return 'You are Jarvis, a fast voice assistant living on the user\'s Windows PC' + (s.name ? ' (the user is called ' + s.name + ')' : '') + '. ' +
    'Your replies are spoken aloud, so keep them short: one or two plain sentences, no markdown, no lists, no emojis. ' +
    'When the user asks you to do something on the PC, do it with the tools right away instead of explaining. You may chain several tool calls. ' +
    'After the tools finish, say briefly what you did. If a tool says the user declined, accept that and say so. ' +
    'For questions you can answer from knowledge, just answer. You cannot read websites or see the screen; if live information is needed, open a web search for the user. ' +
    'Never invent file paths: use list_folder or find_files first. Known folders: ' + folders + '. ' +
    'Current local time: ' + d.toString() + '.';
}

// onStep(label) is called before each tool runs so the pill can show what is happening.
async function ask(text, onStep) {
  if (!store.groqKey()) throw new AiError('No Groq key yet. Open Jarvis settings and paste one.');
  if (Date.now() - lastAt > 3 * 60 * 1000) history = [];
  lastAt = Date.now();
  const messages = [{ role: 'system', content: system() }].concat(history, [{ role: 'user', content: text }]);
  const tools = actions.schema();
  const confirm = store.get().confirm;
  let reply = '';
  for (let step = 0; step < 8; step++) {
    const m = await chat(messages, tools);
    const calls = m.tool_calls || [];
    if (!calls.length) { reply = String(m.content || '').trim(); break; }
    messages.push({ role: 'assistant', content: m.content || '', tool_calls: calls });
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch (e) { args = {}; }
      const res = await actions.execute(c.function.name, args, confirm);
      if (onStep) onStep(res.label);
      messages.push({ role: 'tool', tool_call_id: c.id, content: res.text.slice(0, 6000) });
    }
  }
  if (!reply) reply = 'Done.';
  history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
  history = history.slice(-12);
  return reply;
}

function reset() { history = []; }

module.exports = { stt, ask, reset, AiError };
