// Keyboard + gamepad + touch → one screen-space InputFrame per player per tick.
// Mapping: GDD §3. Touch builds the same frame from a floating stick and a
// 4-button diamond laid out like the limbs (1 2 / 3 4).

const KEYS = [
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', b1: 'KeyU', b2: 'KeyI', b3: 'KeyJ', b4: 'KeyK', rage: 'KeyO' },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', b1: 'Numpad4', b2: 'Numpad5', b3: 'Numpad1', b4: 'Numpad2', rage: 'Numpad6' },
];

export function dirFrom(l, r, u, d) {
  const x = (r ? 1 : 0) - (l ? 1 : 0);
  const y = (u ? 1 : 0) - (d ? 1 : 0);
  return 5 + x + y * 3;
}

// INPUT TIMELINE (20.10): every key/touch change is queued with its real timestamp and
// applied when the sim reaches that moment (advanceTo, called per 1/60 s tick by the loop).
// So a 50 ms tap, a double tap or a two-finger chord keeps its true timing even when the
// phone renders at 30 fps or drops frames — input is never "stretched" to the frame rate.
export class Controls {
  constructor(root) {
    this.q = [];                // pending { t, type, ... } in arrival order
    this.down = new Set();      // keys held (as of the sim's current time)
    this.latched = new Set();   // keys pressed during the current tick — a tap shorter than a tick is never lost
    this.touch = { dir: 5, btn: 0, latched: 0, active: false };
    this.onKey = null;   // menu hook (immediate, not timed)
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.push({ type: 'key', code: e.code, down: true }, e.timeStamp);
      if (this.onKey) this.onKey(e.code);
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', (e) => this.push({ type: 'key', code: e.code, down: false }, e.timeStamp));
    addEventListener('blur', () => { for (const c of [...this.down]) this.push({ type: 'key', code: c, down: false }); });
    this.root = root;
  }

  // t = the event's own timestamp (when the finger/key actually moved, even if the page was
  // busy drawing) — never later than now, never earlier than the previous event
  push(ev, stamp) {
    const now = performance.now();
    let t = stamp && stamp > now - 1000 && stamp <= now ? stamp : now;
    const prev = this.q.length ? this.q[this.q.length - 1].t : this.lastT || 0;
    if (t < prev) t = prev;
    ev.t = this.lastT = t;
    this.q.push(ev);
  }

  // apply every queued change that happened up to real time T
  advanceTo(T) {
    while (this.q.length && this.q[0].t <= T) {
      const e = this.q.shift();
      if (e.type === 'key') {
        if (e.down) { this.down.add(e.code); this.latched.add(e.code); } else this.down.delete(e.code);
      } else if (e.type === 'tdir') {
        this.touch.dir = e.dir;
      } else if (e.type === 'tbtn') {
        this.touch.latched |= e.btn & ~this.touch.btn;
        this.touch.btn = e.btn;
      }
    }
  }

  keyboard(p) {
    const k = KEYS[p];
    const has = (c) => this.down.has(c) || this.latched.has(c);
    let btn = (has(k.b1) ? 1 : 0) | (has(k.b2) ? 2 : 0) | (has(k.b3) ? 4 : 0) | (has(k.b4) ? 8 : 0);
    if (has(k.rage)) btn |= 2 | 4;
    return { dir: dirFrom(has(k.left), has(k.right), has(k.up), has(k.down)), btn };
  }

  gamepad(index) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const g = pads && pads[index];
    if (!g) return null;
    const b = (i) => !!(g.buttons[i] && g.buttons[i].pressed);
    const ax = g.axes[0] || 0;
    const ay = g.axes[1] || 0;
    const l = b(14) || ax < -0.45;
    const r = b(15) || ax > 0.45;
    const u = b(12) || ay < -0.5;
    const d = b(13) || ay > 0.5;
    let btn = (b(2) ? 1 : 0) | (b(3) ? 2 : 0) | (b(0) ? 4 : 0) | (b(1) ? 8 : 0);
    if (b(5)) btn |= 2 | 4;
    return { dir: dirFrom(l, r, u, d), btn, start: b(9) };
  }

  // call once per sim tick, after both players were read
  endTick() { this.latched.clear(); this.touch.latched = 0; }

  // drop everything up to now (menus, pause): nothing old fires when play resumes
  flush(now = performance.now()) { this.advanceTo(now); this.endTick(); }

  // merged frame for a player: keyboard | gamepad | touch (P1 only)
  read(p) {
    const f = this.keyboard(p);
    const g = this.gamepad(p);
    if (g) { if (f.dir === 5) f.dir = g.dir; f.btn |= g.btn; }
    if (p === 0 && this.touch.active) { if (f.dir === 5) f.dir = this.touch.dir; f.btn |= this.touch.btn | (this.touch.latched || 0); }
    return f;
  }
}

// ---------------------------------------------------------------- touch layer
export function mountTouch(el, controls, onSpecial, onPause) {
  el.innerHTML = `
    <div class="tz-stick"><div class="tz-base"><div class="tz-knob"></div></div></div>
    <div class="tz-pad">
      <button class="tz-b" data-b="1">1</button><button class="tz-b" data-b="2">2</button>
      <button class="tz-b" data-b="4">3</button><button class="tz-b" data-b="8">4</button>
      <button class="tz-sp" data-sp="1">SP<small>+כיוון</small></button><button class="tz-rage" data-b="6">RAGE</button>
      <button class="tz-x tz-throw" data-b="5">זריקה<small>1+3</small></button><button class="tz-x tz-12" data-b="3">1+2</button>
    </div>
    <button class="tz-pause" aria-label="pause">II</button>`;
  const t = controls.touch;
  t.active = true;
  let lastDir = 5;
  let lastBtn = 0;
  let stamp = 0;   // timestamp of the pointer event being handled
  const setDir = (d) => { if (d !== lastDir) { lastDir = d; controls.push({ type: 'tdir', dir: d }, stamp); } };
  const zone = el.querySelector('.tz-stick');
  const base = el.querySelector('.tz-base');
  const knob = el.querySelector('.tz-knob');
  let stickId = null; let ox = 0; let oy = 0;
  let lastTap = 0;
  const DEAD = 20; const MAX = 60;    // 20 px: a resting thumb trembles and drifts ~10 px

  // A thumb that lands INSIDE the drawn ring uses the ring as a fixed stick (touching its top
  // is already "up"); landing outside it, the stick floats to the thumb (20.10, playtest #4).
  const RING = 72;
  let peak = 0;       // furthest push since the stick was last neutral
  let rest = 0;       // where the thumb was when it became neutral
  let neutral = true;
  const CORE = 28;     // landing this close to the centre = neutral wherever it lands (playtest pass 2, C1)
  const aim = (x, y) => {
    let dx = x - ox; let dy = y - oy;
    const len = Math.hypot(dx, dy);
    if (len > MAX) { dx *= MAX / len; dy *= MAX / len; }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    // neutral = inside the dead zone, OR pulled back to under half of the push since the last
    // neutral: a returning thumb lands ~10 px off the centre, so "back to centre" is relative
    if (len < DEAD) { neutral = true; rest = len; peak = len; setDir(5); return; }
    if (neutral && len < rest + 14) { setDir(5); return; }             // hysteresis: a resting thumb stays neutral
    if (!neutral && peak > DEAD * 1.6 && len < peak * 0.5) { neutral = true; rest = len; peak = len; setDir(5); return; }
    if (neutral) { neutral = false; peak = len; }
    peak = Math.max(peak, len);
    // 8 directions; cardinals get ±25°, diagonals ±20° (a wobbling thumb reads f as f, not uf)
    const deg = (Math.atan2(-dy, dx) * 180) / Math.PI;           // 0 = right, CCW, -180..180
    const near = (c) => Math.abs(((deg - c + 540) % 360) - 180);
    const CARD = [[0, 6], [90, 8], [180, 4], [-90, 2]];
    const DIAG = [[45, 9], [135, 7], [-135, 1], [-45, 3]];
    const card = CARD.find(([c]) => near(c) <= 25);
    setDir(card ? card[1] : DIAG.reduce((b, d) => (near(d[0]) < near(b[0]) ? d : b))[1]);
  };
  zone.addEventListener('pointerdown', (e) => { stamp = e.timeStamp;
    stickId = e.pointerId;
    try { zone.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    const br = base.getBoundingClientRect();
    const cx = br.left + br.width / 2; const cy = br.top + br.height / 2;
    const r0 = Math.hypot(e.clientX - cx, e.clientY - cy);
    if (r0 > CORE && r0 <= RING) {
      ox = cx; oy = cy;                                   // a deliberate push on the ring: direction right away
    } else if (r0 <= CORE) {
      ox = e.clientX; oy = e.clientY;                     // resting on the middle: always neutral (thumbs land ~10 px off)
    } else {
      ox = e.clientX; oy = e.clientY;                     // floating stick
      const r = zone.getBoundingClientRect();
      base.style.left = `${ox - r.left}px`; base.style.top = `${oy - r.top}px`;
    }
    base.classList.add('on');
    lastTap = performance.now();
    aim(e.clientX, e.clientY);
  });
  zone.addEventListener('pointermove', (e) => { stamp = e.timeStamp;
    if (e.pointerId !== stickId) return;
    aim(e.clientX, e.clientY);
  });
  const endStick = (e) => {
    stamp = e.timeStamp;
    if (e.pointerId !== stickId) return;
    stickId = null; setDir(5); peak = 0; rest = 0; neutral = true;
    knob.style.transform = '';
    base.classList.remove('on');
    base.style.left = ''; base.style.top = '';            // the ring returns home
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);

  // buttons: a pointer sliding onto a second button presses both
  const held = new Map(); // pointerId -> Set(bits)
  const recompute = () => {
    let b = 0;
    for (const s of held.values()) for (const x of s) b |= x;
    if (b !== lastBtn) { lastBtn = b; controls.push({ type: 'tbtn', btn: b }, stamp); }
    for (const btn of el.querySelectorAll('.tz-b, .tz-rage, .tz-x')) {
      btn.classList.toggle('on', [...held.values()].some((s) => s.has(+btn.dataset.b)));
    }
  };
  const pad = el.querySelector('.tz-pad');
  const nearestButton = (x, y) => {
    let best = null; let bd = 56;
    for (const b of pad.querySelectorAll('button')) {
      if (getComputedStyle(b).display === 'none') continue;
      const r = b.getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) - Math.min(r.width, r.height) / 2;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  };
  const hitTest = (x, y) => {
    const n = document.elementFromPoint(x, y);
    const b = n && n.closest && n.closest('[data-b]');
    return b ? +b.dataset.b : 0;
  };
  pad.addEventListener('pointerdown', (e) => { stamp = e.timeStamp;
    let tgt = e.target.closest('button') || e.target;
    // a thumb that lands between buttons goes to the nearest one (invisible hit area, ≤ 56 px)
    if (!tgt.dataset.b && !tgt.dataset.sp) tgt = nearestButton(e.clientX, e.clientY) || tgt;
    if (tgt.dataset.sp) { onSpecial(); e.preventDefault(); return; }
    const bit = +tgt.dataset.b || 0;
    if (!bit) return;
    try { pad.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    held.set(e.pointerId, new Set([bit]));
    recompute();
    e.preventDefault();
  });
  pad.addEventListener('pointermove', (e) => { stamp = e.timeStamp;
    const s = held.get(e.pointerId);
    if (!s) return;
    const bit = hitTest(e.clientX, e.clientY);
    if (bit && !s.has(bit)) { s.add(bit); recompute(); }
  });
  const endBtn = (e) => { stamp = e.timeStamp; if (held.delete(e.pointerId)) recompute(); };
  pad.addEventListener('pointerup', endBtn);
  pad.addEventListener('pointercancel', endBtn);
  el.querySelector('.tz-pause').addEventListener('pointerdown', (e) => { e.preventDefault(); onPause(); });
  return { setRage(ready) { el.querySelector('.tz-rage').classList.toggle('ready', ready); }, lastTap };
}
