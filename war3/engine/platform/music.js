// Theme music: the canon WAR TLV songs (tlv-war/assets/audio/AM*.mp4).
// Menu = main theme; a fight plays player 1's fighter theme. Fighters without a
// song yet fall back to the main theme. Browsers only start audio after a tap,
// so a blocked play() is retried on the next user gesture.
import { BUILD } from '../version.js';

const HAS_THEME = new Set(['main', 'bigcom', 'referee', 'boxman', 'yashar', 'icon', 'frisbee']);
const VOL = 0.5;
const FADE_MS = 600;

let cur = null;
let curId = null;
let enabled = true;
let ducked = false;
let pending = false;

function fade(el, to, ms, done) {
  const from = el.volume;
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.max(0, Math.min(1, (t - t0) / ms));    // rAF time can precede t0
    el.volume = Math.max(0, Math.min(1, from + (to - from) * k));
    if (k < 1) requestAnimationFrame(step);
    else if (done) done();
  };
  requestAnimationFrame(step);
}

function tryPlay() {
  if (!cur) return;
  cur.play().then(() => { pending = false; }).catch(() => { pending = true; });
}

addEventListener('pointerdown', () => { if (pending) tryPlay(); }, true);
addEventListener('keydown', () => { if (pending) tryPlay(); }, true);

export function playMusic(id) {
  const want = HAS_THEME.has(id) ? id : 'main';
  if (!enabled) { curId = want; return; }
  if (want === curId && cur) { if (cur.paused) tryPlay(); return; }
  const old = cur;
  if (old) fade(old, 0, FADE_MS, () => old.pause());
  curId = want;
  cur = new Audio(`assets/audio/music/${want}.mp4?v=${BUILD}`);
  cur.loop = true;
  cur.volume = 0;
  tryPlay();
  fade(cur, ducked ? VOL * 0.3 : VOL, FADE_MS);
}

// lower the music under the pause menu
export function duckMusic(on) {
  ducked = on;
  if (cur) cur.volume = on ? VOL * 0.3 : VOL;
}

export function setMusicEnabled(on) {
  enabled = on;
  if (!on && cur) { cur.pause(); cur = null; }
  else if (on && curId) { const id = curId; curId = null; playMusic(id); }
}
