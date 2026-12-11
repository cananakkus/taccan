// Play's party page runs voice chat around this game's iframe and posts
// { type: 'play:voice', active, talking } on every change. Game audio ducks
// under the voices: one shared level drives a duck gain on the game's audio
// output, after its own mute and volume, so it multiplies with them and
// never replaces them.
export const DUCK = { idle: 1, active: 0.6, talking: 0.22 };
const ATTACK = 0.12, RELEASE = 0.7; // seconds to settle, down and up

// The hub also sends `level`, its suggested game volume (0.4 in a call, 0.15 while
// someone talks); a finite level wins, clamped to 0..1, else the fixed levels apply.
export function duckLevel(voice) {
  if (Number.isFinite(voice?.level)) return Math.min(1, Math.max(0, voice.level));
  return voice?.talking ? DUCK.talking : voice?.active ? DUCK.active : DUCK.idle;
}

let level = DUCK.idle;
const gains = new Set();

export function voiceDuckLevel() { return level; }

// A gain node starting at the current level; route the master through it.
export function createDuckGain(context) {
  const node = context.createGain();
  node.gain.value = level;
  gains.add(node);
  return node;
}

export function setVoiceDuck(next) {
  if (next === level) return;
  // setTargetAtTime glides from wherever the gain is now: no clicks.
  const timeConstant = (next < level ? ATTACK : RELEASE) / 3;
  level = next;
  for (const node of gains) {
    if (node.context?.state === 'closed') { gains.delete(node); continue; }
    try { node.gain.setTargetAtTime(next, node.context.currentTime, timeConstant); } catch { node.gain.value = next; }
  }
}

export function listenForVoice(target = window) {
  const onMessage = event => {
    if (event.origin !== target.location.origin || event.data?.type !== 'play:voice') return;
    setVoiceDuck(duckLevel(event.data));
  };
  target.addEventListener('message', onMessage);
  return () => target.removeEventListener('message', onMessage);
}

// Listen from the first import so the message sent on iframe load is not missed.
if (typeof window !== 'undefined') listenForVoice(window);
