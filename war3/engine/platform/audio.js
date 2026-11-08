// Synthesised impact sounds (WebAudio) until the real SFX pass in M4.
// Hits are a short filtered noise burst + a low thump; heavier hits go lower and longer.
let ctx = null;
let noise = null;

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.4, ctx.sampleRate);
  const d = noise.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) { seed = (seed * 16807) % 2147483647; d[i] = (seed / 2147483647) * 2 - 1; }
  return ctx;
}

// Real impact samples from the original WAR TLV (tlv-war/assets/audio): punch, kick, heavy,
// block, whoosh, special, finisher, red card. The synth burst stays as the fallback.
const SAMPLES = { AP: null, AK: null, AH: null, AB: null, AW: null, AS: null, AF: null, ARC: null };
let samplesLoading = false;
function loadSamples(c) {
  if (samplesLoading) return;
  samplesLoading = true;
  for (const id of Object.keys(SAMPLES)) {
    fetch(`assets/audio/sfx/${id}.wav`).then((r) => r.arrayBuffer()).then((b) => c.decodeAudioData(b))
      .then((buf) => { SAMPLES[id] = buf; }).catch(() => {});
  }
}
function sample(id, gain = 0.7) {
  const c = ensure();
  if (!c || !SAMPLES[id]) return false;
  const src = c.createBufferSource();
  src.buffer = SAMPLES[id];
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(g).connect(c.destination);
  src.start();
  return true;
}

export function unlockAudio() {
  const c = ensure();
  if (!c) return;
  if (c.state === 'suspended') c.resume();
  loadSamples(c);
}

function burst({ freq = 1800, q = 0.8, dur = 0.08, gain = 0.5, thump = 90, thumpGain = 0.6 }) {
  const c = ensure();
  if (!c) return;
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t); src.stop(t + dur + 0.02);
  if (thump) {
    const o = c.createOscillator();
    const og = c.createGain();
    o.frequency.setValueAtTime(thump * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(thump * 0.6, t + dur * 1.6);
    og.gain.setValueAtTime(thumpGain, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + dur * 1.8);
    o.connect(og).connect(c.destination);
    o.start(t); o.stop(t + dur * 2);
  }
}

export function playEvent(e) {
  switch (e.type) {
    case 'hit': {
      const kick = ['k3', 'k4', 'low', 'jump'].includes(e.anim);
      const special = ['sig1', 'sig2', 'rage'].includes(e.anim);
      const id = e.move === 'redcard' ? 'ARC' : special ? 'AS' : (e.heavy || e.counter) ? 'AH' : kick ? 'AK' : 'AP';
      if (sample(id, e.heavy ? 0.9 : 0.7)) break;
      if (e.heavy || e.counter) burst({ freq: 900, dur: 0.16, gain: 0.7, thump: 70, thumpGain: 0.9 });
      else if (e.dmg >= 9) burst({ freq: 1400, dur: 0.1, gain: 0.55, thump: 95, thumpGain: 0.6 });
      else burst({ freq: 2400, dur: 0.06, gain: 0.4, thump: 140, thumpGain: 0.35 });
      break;
    }
    case 'block': if (sample('AB', 0.55)) break; burst({ freq: 3200, q: 2, dur: 0.05, gain: 0.35, thump: 0 }); break;
    case 'land': burst({ freq: 400, dur: 0.18, gain: 0.5, thump: 55, thumpGain: 0.8 }); break; // mat slap
    case 'break': burst({ freq: 2800, q: 3, dur: 0.12, gain: 0.45, thump: 200, thumpGain: 0.3 }); break;
    case 'ko': sample('AF', 0.9); break;
    case 'rage': sample('AS', 0.9); break;
    case 'grab': sample('AW', 0.4); burst({ freq: 700, dur: 0.07, gain: 0.3, thump: 0 }); break;
    default: break;
  }
}
