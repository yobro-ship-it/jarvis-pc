'use strict';
// Microphone, voice level, wake-word detection and the bottom pill. Audio stays here until it is sent to the main process as a WAV.
(function () {
  const pill = document.getElementById('pill');
  const titleEl = document.getElementById('title');
  const bodyEl = document.getElementById('body');
  const cv = document.getElementById('wave');
  const g = cv.getContext('2d');

  let ctx = null, rate = 16000;
  const PRE_SECS = 0.5;
  let pre = [], preLen = 0;
  let rec = null;       // { mode, chunks, auto, speech, silent, secs, t0 }
  let wakeOn = false;
  let seg = null;       // wake-word segment in progress
  let floor = 0.004, hits = 0, level = 0;
  const hist = new Array(32).fill(0);

  function wavOf(chunks) {
    let n = 0; for (const c of chunks) n += c.length;
    const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    let o = 44;
    for (const c of chunks) for (let i = 0; i < c.length; i++) { const s = Math.max(-1, Math.min(1, c[i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
    return { wav: buf, secs: n / rate };
  }

  function finishRec(cancel) {
    const r = rec; rec = null;
    if (!r) return;
    if (cancel) { if (r.auto) window.api.autoEnd({ cancel: true }); return; }
    const out = wavOf(r.chunks);
    const msg = { mode: r.mode, wav: out.wav, secs: out.secs };
    if (r.auto) window.api.autoEnd(msg); else window.api.audioDone(msg);
  }

  function onChunk(input) {
    const data = new Float32Array(input);
    const dur = data.length / rate;
    let s = 0; for (let i = 0; i < data.length; i++) s += data[i] * data[i];
    const rms = Math.sqrt(s / data.length);
    level = level * 0.6 + Math.min(1, rms * 9) * 0.4;
    if (rms < floor) floor = Math.max(0.002, rms); else floor += (rms - floor) * 0.0015;
    const thr = Math.max(0.014, floor * 3.5);

    pre.push(data); preLen += data.length;
    while (preLen > PRE_SECS * rate && pre.length > 1) preLen -= pre.shift().length;

    if (rec) {
      rec.chunks.push(data);
      rec.secs += dur;
      if (rec.auto) {
        if (rms > thr) { rec.speech = true; rec.silent = 0; } else if (rec.speech) rec.silent += dur;
        if (rec.speech && rec.silent >= 1.0) finishRec(false);
        else if (!rec.speech && rec.secs > 7.5) finishRec(true);
        else if (rec.secs > 40) finishRec(false);
      }
      return;
    }
    if (!wakeOn) { seg = null; hits = 0; return; }
    if (rms > thr) hits++; else hits = 0;
    if (!seg && hits >= 2) seg = { chunks: pre.slice(), silent: 0, secs: 0, speechSecs: 0 };
    else if (seg) {
      seg.chunks.push(data); seg.secs += dur;
      if (rms > thr) { seg.silent = 0; seg.speechSecs += dur; } else seg.silent += dur;
      if (seg.silent >= 0.7 || seg.secs > 10) {
        const s2 = seg; seg = null; hits = 0;
        if (s2.speechSecs >= 0.35 && s2.secs < 9) { const out = wavOf(s2.chunks); window.api.wakeSegment({ wav: out.wav, secs: out.secs }); }
      }
    }
  }

  async function initMic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      ctx = new AudioContext({ sampleRate: 16000 });
      rate = ctx.sampleRate;
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);
      proc.onaudioprocess = e => onChunk(e.inputBuffer.getChannelData(0));
      src.connect(proc); proc.connect(ctx.destination);
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {
      window.api.micError(e && e.message ? e.message : String(e));
    }
  }

  // ----- pill drawing -----
  function draw() {
    requestAnimationFrame(draw);
    if (!pill.classList.contains('show')) return;
    pill.style.setProperty('--lv', level.toFixed(3));
    if (!pill.classList.contains('listening')) return;
    hist.push(level); hist.shift();
    g.clearRect(0, 0, cv.width, cv.height);
    const n = hist.length, bw = cv.width / n;
    const col = pill.classList.contains('dictation') ? '190,150,255' : '120,190,255';
    for (let i = 0; i < n; i++) {
      const h = Math.max(4, hist[i] * cv.height * 0.95);
      g.fillStyle = 'rgba(' + col + ',' + (0.35 + 0.65 * (i / n)) + ')';
      const x = i * bw + 2, y = (cv.height - h) / 2;
      g.beginPath(); g.roundRect(x, y, bw - 4, h, 3); g.fill();
    }
  }
  draw();

  window.api.onState(st => {
    if (st.state === 'hidden') { pill.classList.remove('show'); return; }
    pill.className = 'show ' + st.state + (st.mode === 'dictation' ? ' dictation' : '');
    titleEl.textContent = { listening: st.mode === 'dictation' ? 'Dictation' : 'Jarvis', thinking: 'Jarvis', acting: 'Working', reply: 'Jarvis', error: 'Problem', done: 'Typed' }[st.state] || '';
    bodyEl.textContent = st.text || '';
  });

  window.api.onRec(m => {
    if (m.action === 'start') {
      rec = { mode: m.mode, chunks: pre.slice(), auto: !!m.auto, speech: false, silent: 0, secs: 0 };
      seg = null; hits = 0;
      if (ctx && ctx.state === 'suspended') ctx.resume();
    } else if (m.action === 'stop') finishRec(false);
    else if (m.action === 'cancel') { rec = null; }
  });
  window.api.onWake(m => { wakeOn = !!m.on; if (!wakeOn) { seg = null; hits = 0; } });

  // ----- speaking -----
  let voice = null;
  function pickVoice() {
    const vs = speechSynthesis.getVoices();
    voice = vs.find(v => /en/i.test(v.lang) && /natural|online/i.test(v.name)) || vs.find(v => /en-(US|GB)/i.test(v.lang) && /microsoft/i.test(v.name)) || vs.find(v => /^en/i.test(v.lang)) || null;
  }
  speechSynthesis.onvoiceschanged = pickVoice; pickVoice();
  window.api.onSpeak(m => {
    if (m.action === 'stop') { speechSynthesis.cancel(); return; }
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(m.text);
      if (voice) u.voice = voice;
      u.rate = 1.05;
      u.onend = () => window.api.ttsDone();
      u.onerror = () => window.api.ttsDone();
      speechSynthesis.speak(u);
    } catch (e) { window.api.ttsDone(); }
  });

  initMic().then(() => window.api.ready());
})();
