'use strict';
// One long-running PowerShell that executes small scripts quickly (starting PowerShell each time would take about half a second).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const BOOT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class W {
  [DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
}
"@
function KeyTap($keys) {
  foreach ($k in $keys) { $f = 0; if ($k[1] -eq 1) { $f = 1 }; [W]::keybd_event([byte]$k[0], 0, [uint32]$f, [UIntPtr]::Zero) }
  [Array]::Reverse($keys)
  foreach ($k in $keys) { $f = 2; if ($k[1] -eq 1) { $f = 3 }; [W]::keybd_event([byte]$k[0], 0, [uint32]$f, [UIntPtr]::Zero) }
}
function Tap1($vk) { [W]::keybd_event([byte]$vk, 0, 0, [UIntPtr]::Zero); [W]::keybd_event([byte]$vk, 0, 2, [UIntPtr]::Zero) }
$global:StartApps = $null
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $id = 0
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    $code = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($req.s))
    $out = [string](Invoke-Expression $code | Out-String)
  } catch {
    $out = 'ERR: ' + $_.Exception.Message
  }
  if ($null -eq $out) { $out = '' }
  $res = @{ id = $id; out = $out.Trim() } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($res)
  [Console]::Out.Flush()
}
`;

const hooks = { onLog: null };
let proc = null;
let seq = 1;
const pending = new Map();
let buf = '';

function start() {
  if (proc) return;
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'boot.ps1');
  fs.writeFileSync(file, '﻿' + BOOT, 'utf8');
  proc = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const r = JSON.parse(line);
        const p = pending.get(r.id);
        if (p) { pending.delete(r.id); clearTimeout(p.t); p.resolve(String(r.out || '')); }
      } catch (e) { /* not a result line (startup noise) */ }
    }
  });
  proc.stderr.on('data', d => { hooks.onLog && hooks.onLog('powershell: ' + String(d).slice(0, 300)); });
  proc.on('exit', () => {
    proc = null;
    for (const [, p] of pending) { clearTimeout(p.t); p.resolve('ERR: PowerShell stopped'); }
    pending.clear();
  });
}

function run(script, timeoutMs) {
  start();
  return new Promise(resolve => {
    const id = seq++;
    const t = setTimeout(() => { pending.delete(id); resolve('ERR: timed out'); }, timeoutMs || 20000);
    pending.set(id, { resolve, t });
    const line = JSON.stringify({ id, s: Buffer.from(script, 'utf8').toString('base64') }) + '\n';
    try { proc.stdin.write(line); } catch (e) { pending.delete(id); clearTimeout(t); resolve('ERR: ' + e.message); }
  });
}

// Safe single-quoted PowerShell string.
const q = s => "'" + String(s).replace(/'/g, "''") + "'";

function stop() { try { proc && proc.kill(); } catch (e) { /* ignore */ } proc = null; }

module.exports = { run, q, stop, start, hooks };
