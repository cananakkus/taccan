import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DUCK, duckLevel, createDuckGain, listenForVoice, voiceDuckLevel } from '../src/voice-duck.js';

function fakeContext() {
  const calls = [];
  const context = {
    state: 'running', currentTime: 5,
    createGain: () => ({ context, gain: { value: 1, setTargetAtTime: (value, at, constant) => calls.push({ value, at, constant }) } })
  };
  return { context, calls };
}

function fakeWindow(origin) {
  const target = new EventTarget();
  target.location = { origin };
  target.post = (data, from = origin) => target.dispatchEvent(new MessageEvent('message', { data, origin: from }));
  return target;
}

test('voice state maps to the duck level', () => {
  assert.equal(duckLevel(), DUCK.idle);
  assert.equal(duckLevel({ active: false, talking: false }), 1);
  assert.equal(duckLevel({ active: true, talking: false }), 0.6);
  assert.equal(duckLevel({ active: true, talking: true }), 0.22);
});

test('play:voice messages duck fast, recover slowly and ignore other origins', () => {
  const { context, calls } = fakeContext(), win = fakeWindow('https://play.test');
  const node = createDuckGain(context), stop = listenForVoice(win);
  assert.equal(node.gain.value, 1);
  win.post({ type: 'play:voice', active: true, talking: true }, 'https://evil.test');
  win.post({ type: 'other', active: true, talking: true });
  assert.equal(calls.length, 0);
  win.post({ type: 'play:voice', active: true, talking: true });
  assert.equal(voiceDuckLevel(), 0.22);
  assert.deepEqual(calls.at(-1), { value: 0.22, at: 5, constant: 0.04 });
  win.post({ type: 'play:voice', active: true, talking: false });
  assert.equal(calls.at(-1).value, 0.6);
  assert.ok(Math.abs(calls.at(-1).constant - 0.7 / 3) < 1e-9);
  win.post({ type: 'play:voice', active: false, talking: false });
  assert.equal(calls.at(-1).value, 1);
  assert.equal(createDuckGain(context).gain.value, 1);
  stop();
  win.post({ type: 'play:voice', active: true, talking: true });
  assert.equal(voiceDuckLevel(), 1);
});

test('a finite level from the hub sets the duck, clamped to 0..1; anything else falls back', () => {
  assert.equal(duckLevel({ active: true, talking: false, level: 0.4 }), 0.4);
  assert.equal(duckLevel({ active: true, talking: true, level: 0.15 }), 0.15);
  assert.equal(duckLevel({ active: true, talking: true, level: 7 }), 1);
  assert.equal(duckLevel({ active: true, talking: true, level: -2 }), 0);
  for (const level of [NaN, Infinity, '0.3', null, {}]) {
    assert.equal(duckLevel({ active: true, talking: true, level }), 0.22);
    assert.equal(duckLevel({ active: true, talking: false, level }), 0.6);
  }
  const { context, calls } = fakeContext(), win = fakeWindow('https://play.test');
  createDuckGain(context); const stop = listenForVoice(win);
  win.post({ type: 'play:voice', active: true, talking: true, level: 0.15 });
  assert.equal(voiceDuckLevel(), 0.15); assert.equal(calls.at(-1).value, 0.15);
  win.post({ type: 'play:voice', active: true, talking: false, level: 0.4 });
  assert.equal(voiceDuckLevel(), 0.4);
  win.post({ type: 'play:voice', active: false, talking: false, level: 1 });
  assert.equal(voiceDuckLevel(), 1);
  stop();
});
