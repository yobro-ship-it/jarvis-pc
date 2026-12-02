'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch, fn) => ipcRenderer.on(ch, (_e, a) => fn(a));
contextBridge.exposeInMainWorld('api', {
  // pill window
  onState: fn => on('ui:state', fn),
  onRec: fn => on('rec', fn),
  onWake: fn => on('wake:enable', fn),
  onSpeak: fn => on('tts', fn),
  audioDone: (d) => ipcRenderer.send('audio:done', d),
  wakeSegment: (d) => ipcRenderer.send('wake:segment', d),
  autoEnd: (d) => ipcRenderer.send('audio:auto', d),
  ttsDone: () => ipcRenderer.send('tts:done'),
  ready: () => ipcRenderer.send('pill:ready'),
  micError: (m) => ipcRenderer.send('mic:error', m),
  // settings window
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  captureKey: () => ipcRenderer.invoke('key:capture'),
  testKey: () => ipcRenderer.invoke('key:test'),
  getLog: () => ipcRenderer.invoke('log:get'),
  openLog: () => ipcRenderer.invoke('log:open'),
  version: () => ipcRenderer.invoke('app:version')
});
