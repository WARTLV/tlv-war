// Input reader + command parser. Pure: no DOM, no clock.
//
// An InputFrame is { dir, btn }: dir is a numpad direction in SCREEN space
// (4 = left, 6 = right, 8 = up, 2 = down, 5 = neutral), btn is a bitmask of
// buttons 1..4 (bits 1,2,4,8). Every source (keyboard, touch, gamepad, CPU)
// produces exactly this, once per tick.
//
// Command grammar (data/fighters/*.json "input"):
//   "1"  "1+2"  "df+2"  "f,f+1+2"  "d,df,f+1"  "b,f+1+2"  "d+3+4"  "ws+2"
//   directions: n f b u d uf ub df db   — relative to facing (f = toward opponent)
//   tokens before the last are directions that must be entered in order.

import {
  BTN, BUFFER_BTN, SIMUL_WINDOW, MOTION_WINDOW, DOUBLE_TAP, SIDESTEP_TAP, WS_WINDOW,
} from './constants.js';

export const DIR = { n: 5, f: 6, b: 4, u: 8, d: 2, uf: 9, ub: 7, df: 3, db: 1 };
const LOOSE = { 2: [1, 2, 3], 6: [6, 9, 3], 4: [4, 7, 1], 8: [7, 8, 9] };
const MIRROR = { 1: 3, 3: 1, 4: 6, 6: 4, 7: 9, 9: 7, 2: 2, 5: 5, 8: 8 };
const NEIGHBOUR = { 1: [4, 2], 2: [1, 3], 3: [2, 6], 6: [3, 9], 9: [6, 8], 8: [9, 7], 7: [8, 4], 4: [7, 1] };
const HIST = 64;

export function parseCommand(str) {
  const parts = str.split(',').map((s) => s.trim());
  const last = parts.pop().split('+');
  const cmd = { src: str, seq: [], dir: 0, buttons: 0, nButtons: 0, ws: false };
  for (const p of parts) {
    if (!(p in DIR)) throw new Error(`bad command "${str}": unknown direction "${p}"`);
    cmd.seq.push(DIR[p]);
  }
  for (const t of last) {
    if (t === 'ws') cmd.ws = true;
    else if (t in DIR) cmd.dir = DIR[t];
    else if (BTN[t]) { cmd.buttons |= BTN[t]; cmd.nButtons++; }
    else throw new Error(`bad command "${str}": unknown token "${t}"`);
  }
  if (!cmd.buttons) throw new Error(`bad command "${str}": no button`);
  return cmd;
}

// More specific commands are tried first.
export function commandWeight(c) {
  return c.nButtons * 100 + c.seq.length * 10 + (c.dir ? 5 : 0) + (c.ws ? 3 : 0);
}

export class InputReader {
  constructor() { this.reset(); }

  reset() {
    this.tick = 0;
    this.dirHist = new Array(HIST).fill(5);  // relative dir per tick (ring)
    this.events = [{ d: 5, t: -999 }];        // relative-dir change events
    this.presses = [];                        // { bit, t, used }
    this.prevBtn = 0;
    this.btn = 0;
    this.dir = 5;
    this.crouchEnd = -999;                    // last tick dir left the down row
  }

  // facing: 1 = facing right (screen), -1 = facing left
  push(frame, facing) {
    const t = ++this.tick;
    const rel = facing === 1 ? frame.dir : MIRROR[frame.dir];
    const wasDown = this.dir === 1 || this.dir === 2 || this.dir === 3;
    if (rel !== this.dir) {
      this.events.push({ d: rel, t });
      if (this.events.length > 24) this.events.shift();
      if (wasDown && !(rel === 1 || rel === 2 || rel === 3)) this.crouchEnd = t;
    }
    this.dir = rel;
    this.dirHist[t % HIST] = rel;
    const fresh = frame.btn & ~this.prevBtn;
    for (let i = 1; i <= 8; i <<= 1) if (fresh & i) this.presses.push({ bit: i, t, used: false });
    while (this.presses.length && t - this.presses[0].t > 30) this.presses.shift();
    this.prevBtn = frame.btn;
    this.btn = frame.btn;
  }

  dirAt(t) { return t > this.tick - HIST ? this.dirHist[((t % HIST) + HIST) % HIST] : 5; }

  holding(d) { return (LOOSE[d] || [d]).includes(this.dir); }
  holdingBack() { return this.dir === 4 || this.dir === 7 || this.dir === 1; }
  holdingDown() { return this.dir === 1 || this.dir === 2 || this.dir === 3; }
  holdingUp() { return this.dir === 7 || this.dir === 8 || this.dir === 9; }
  heldFor() { return this.tick - this.events[this.events.length - 1].t; }

  // a button (bitmask) pressed within the last `win` ticks, unused
  pressedWithin(bits, win) {
    return this.presses.some((p) => (p.bit & bits) && !p.used && this.tick - p.t < win);
  }
  consumePresses(bits, win) {
    for (const p of this.presses) if ((p.bit & bits) && this.tick - p.t < win) p.used = true;
  }

  // Try a parsed command. Presses ripen after SIMUL_WINDOW ticks so a 1+2
  // pressed a frame apart is never read as "1" first. Returns press list or null.
  match(cmd, loose = false, buffer = BUFFER_BTN) {
    const now = this.tick;
    const chosen = [];
    for (let i = 1; i <= 8; i <<= 1) {
      if (!(cmd.buttons & i)) continue;
      let best = null;
      for (const p of this.presses) {
        if (p.bit !== i || p.used || now - p.t > buffer) continue;
        if (!best || p.t > best.t) best = p;
      }
      if (!best) return null;
      chosen.push(best);
    }
    const tFirst = Math.min(...chosen.map((p) => p.t));
    const tLast = Math.max(...chosen.map((p) => p.t));
    if (tLast - tFirst > SIMUL_WINDOW - 1) return null;
    if (now - tLast < SIMUL_WINDOW) return null;                // not ripe yet (also gives the stick time to arrive)
    // a newer press of a button outside this command means a different command
    if (this.presses.some((p) => !p.used && !(p.bit & cmd.buttons) && Math.abs(p.t - tLast) < SIMUL_WINDOW)) return null;

    // Two thumbs never land on the same frame: the stick may reach the direction a little AFTER
    // the button. A direction that arrives while the press is still ripening counts with it
    // (plain moves wait for the same window, so "4 then d" a tick later is d+4, not 4).
    // Only when the stick was still in the centre at the press (or rolls to a neighbouring
    // direction, d -> df), and never for sequence commands — otherwise a press that already
    // had its direction would be stolen by the next one (playtest pass 2, C2).
    let tDir = tLast;
    let pressDir = this.dirAt(tLast);
    if (cmd.dir) {
      const accept = loose ? (LOOSE[cmd.dir] || [cmd.dir]) : [cmd.dir];
      if (!accept.includes(pressDir)) {
        if (cmd.seq.length) return null;
        let found = -1;
        for (let t = tLast + 1; t <= Math.min(now, tLast + SIMUL_WINDOW); t++) {
          const d = this.dirAt(t);
          if (accept.includes(d) && (pressDir === 5 || NEIGHBOUR[pressDir].includes(d))) { found = t; break; }
        }
        if (found < 0) return null;
        tDir = found;
        pressDir = this.dirAt(found);
      }
    }
    if (cmd.ws && !(tLast - this.crouchEnd <= WS_WINDOW && !this.holdingDown())) return null;
    if (cmd.seq.length) {
      // the event that set the dir at press time, then walk back through the sequence
      const want = [...cmd.seq, cmd.dir || pressDir];
      let ei = this.events.length - 1;
      while (ei > 0 && this.events[ei].t > tDir) ei--;
      let tPrev = tDir;
      for (let k = want.length - 1; k >= 0; k--) {
        const accept = loose ? (LOOSE[want[k]] || [want[k]]) : [want[k]];
        let found = -1;
        for (let j = ei; j >= 0; j--) {
          if (tPrev - this.events[j].t > MOTION_WINDOW) break;
          if (accept.includes(this.events[j].d)) { found = j; break; }
        }
        if (found < 0) return null;
        tPrev = this.events[found].t;
        ei = found - 1;
      }
    }
    chosen.lag = now - tLast;
    return chosen;
  }

  consume(presses) { for (const p of presses) p.used = true; }

  // f,f or b,b this very tick (d = 6 or 4)
  doubleTap(d) {
    const ev = this.events;
    const n = ev.length;
    const okD = LOOSE[d];                 // f,f also counts when a tap lands on uf/df (thumbs wobble)
    if (n < 3 || !okD.includes(ev[n - 1].d) || ev[n - 1].t !== this.tick) return false;
    // f, (back through the centre), f — but a rolling thumb that passes the OPPOSITE side
    // (f, b, f) is not a dash (playtest pass 2); a wobble through a diagonal is fine
    const away = d === 6 ? [4, 7, 1] : [6, 9, 3];
    let sawCentre = false;
    for (let j = n - 2; j >= 0; j--) {
      if (this.tick - ev[j].t > DOUBLE_TAP) return false;
      if (okD.includes(ev[j].d)) { if (sawCentre) return true; continue; }
      if (away.includes(ev[j].d)) return false;
      if (ev[j].d === 5) sawCentre = true;
    }
    return false;
  }

  // up or down tapped and released this tick → 'in' (8) / 'out' (2)
  sidestepTap() {
    const ev = this.events;
    const n = ev.length;
    if (n < 2 || ev[n - 1].t !== this.tick) return null;
    const prev = ev[n - 2];
    if (prev.d !== 8 && prev.d !== 2) return null;
    if (this.tick - prev.t > SIDESTEP_TAP) return null;
    if (this.presses.some((p) => p.t >= prev.t)) return null;
    if (ev[n - 1].d !== 5) return null;
    return prev.d === 8 ? 'in' : 'out';
  }
}
