'use strict';
(async function () {
  const $ = id => document.getElementById(id);
  const msg = (t, bad) => { $('msg').textContent = t; $('msg').style.color = bad ? '#ff8f8f' : '#9fe0b0'; };

  async function load() {
    const s = await window.api.getSettings();
    $('ver').textContent = await window.api.version();
    $('akey').textContent = s.assistantKeyName;
    $('dkey').textContent = s.dictationKeyName;
    $('wake').checked = !!s.wake; $('speak').checked = !!s.speak; $('confirm').checked = !!s.confirm; $('autostart').checked = !!s.autostart;
    $('name').value = s.name || ''; $('lang').value = s.lang || '';
    $('keystate').textContent = s.hasKey ? '(saved)' : '(not set)';
    const l = await window.api.getLog(); $('log').textContent = l || '(nothing yet)';
  }

  $('savekey').onclick = async () => {
    const k = $('key').value.trim();
    if (!k) return msg('Paste your key first.', true);
    await window.api.setSettings({ groqKey: k });
    $('key').value = ''; msg('Saved.'); load();
  };
  $('testkey').onclick = async () => { msg('Testing...'); msg(await window.api.testKey()); };

  async function change(field, btn, label) {
    btn.textContent = 'Press a key...';
    const r = await window.api.captureKey();
    btn.textContent = 'Change';
    if (r) { await window.api.setSettings({ [field]: r.code }); }
    load();
  }
  $('achg').onclick = () => change('assistantKey', $('achg'));
  $('dchg').onclick = () => change('dictationKey', $('dchg'));

  for (const id of ['wake', 'speak', 'confirm', 'autostart']) $(id).onchange = e => window.api.setSettings({ [id]: e.target.checked });
  $('name').onchange = e => window.api.setSettings({ name: e.target.value.trim() });
  $('lang').onchange = e => window.api.setSettings({ lang: e.target.value.trim() });
  $('reload').onclick = load;
  $('openlog').onclick = () => window.api.openLog();
  load();
})();
