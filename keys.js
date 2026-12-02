'use strict';
// Key names for the hotkey picker, and the virtual-key codes used to press keys on the PC.
const NICE = {
  3613: 'Right Ctrl', 29: 'Left Ctrl', 3640: 'Right Alt', 56: 'Left Alt', 54: 'Right Shift', 42: 'Left Shift',
  3675: 'Left Win', 3676: 'Right Win', 58: 'Caps Lock', 57: 'Space', 15: 'Tab', 41: '` (backtick)', 3653: 'Pause',
  3639: 'Print Screen', 70: 'Scroll Lock', 3666: 'Insert', 3667: 'Delete', 3655: 'Home', 3663: 'End', 3657: 'Page Up', 3665: 'Page Down',
  59: 'F1', 60: 'F2', 61: 'F3', 62: 'F4', 63: 'F5', 64: 'F6', 65: 'F7', 66: 'F8', 67: 'F9', 68: 'F10', 87: 'F11', 88: 'F12',
  91: 'F13', 92: 'F14', 93: 'F15', 99: 'F16', 100: 'F17', 101: 'F18', 102: 'F19', 103: 'F20', 104: 'F21', 105: 'F22', 106: 'F23', 107: 'F24'
};

function niceName(code) { return NICE[code] || ('Key ' + code); }

// name -> [virtual key, extended flag]
const VK = { ctrl: [0x11, 0], control: [0x11, 0], shift: [0x10, 0], alt: [0x12, 0], win: [0x5B, 1], windows: [0x5B, 1], cmd: [0x5B, 1],
  enter: [0x0D, 0], return: [0x0D, 0], tab: [0x09, 0], esc: [0x1B, 0], escape: [0x1B, 0], space: [0x20, 0], backspace: [0x08, 0],
  delete: [0x2E, 1], del: [0x2E, 1], insert: [0x2D, 1], home: [0x24, 1], end: [0x23, 1], pageup: [0x21, 1], pagedown: [0x22, 1],
  left: [0x25, 1], up: [0x26, 1], right: [0x27, 1], down: [0x28, 1], printscreen: [0x2C, 1],
  ',': [0xBC, 0], '.': [0xBE, 0], '-': [0xBD, 0], '=': [0xBB, 0], '/': [0xBF, 0], ';': [0xBA, 0], "'": [0xDE, 0], '[': [0xDB, 0], ']': [0xDD, 0], '\\': [0xDC, 0], '`': [0xC0, 0] };
for (let i = 1; i <= 12; i++) VK['f' + i] = [0x6F + i, 0];
for (let c = 65; c <= 90; c++) VK[String.fromCharCode(c + 32)] = [c, 0];
for (let d = 0; d <= 9; d++) VK[String(d)] = [0x30 + d, 0];

const MEDIA = { playpause: 0xB3, next: 0xB0, previous: 0xB1, prev: 0xB1, stop: 0xB2, volup: 0xAF, voldown: 0xAE, mute: 0xAD };

// "ctrl+shift+t" -> [[0x11,0],[0x10,0],[0x54,0]] or null when a part is unknown
function parseCombo(s) {
  const parts = String(s || '').toLowerCase().split('+').map(x => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  const out = [];
  for (const p of parts) {
    const v = VK[p];
    if (!v) return null;
    out.push(v);
  }
  return out;
}

module.exports = { niceName, parseCombo, VK, MEDIA };
