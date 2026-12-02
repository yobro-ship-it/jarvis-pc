'use strict';
const assert = require('assert');
const { parseCombo, niceName, MEDIA } = require('../keys');

assert.deepStrictEqual(parseCombo('ctrl+v'), [[0x11, 0], [0x56, 0]]);
assert.deepStrictEqual(parseCombo('Alt+F4'), [[0x12, 0], [0x73, 0]]);
assert.deepStrictEqual(parseCombo('win+d'), [[0x5B, 1], [0x44, 0]]);
assert.strictEqual(parseCombo('ctrl+bogus'), null);
assert.strictEqual(parseCombo(''), null);
assert.strictEqual(niceName(3613), 'Right Ctrl');
assert.strictEqual(niceName(54), 'Right Shift');
assert.strictEqual(MEDIA.playpause, 0xB3);

// wake word pattern (same as main.js)
const WAKE = /\b(?:hey |ok |okay )?(?:jarvis|jarvas|jervis|jarvus|garvis)\b[,.!?:\s]*(.*)$/i;
assert.strictEqual('Hey Jarvis, open Chrome.'.match(WAKE)[1], 'open Chrome.');
assert.strictEqual('Jarvis'.match(WAKE)[1], '');
assert.strictEqual('hello there'.match(WAKE), null);
console.log('all tests passed');
