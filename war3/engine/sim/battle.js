// Battle: two fighters, hits, blocks, throws, juggles, rage, rounds.
// Deterministic — the only randomness is the seeded PRNG below (used by the CPU).

import { Fighter } from './fighter.js';
import {
  PUSH_RADIUS, MAX_SEPARATION, Z_LINEAR_MISS, Z_RETURN, AXIS_REALIGN, GRAVITY, JUGGLE_GRAVITY_STEP, JUGGLE_SCALE,
  DOWN_HIT_SCALE, THROW_BREAK_WINDOW, THROW_RANGE, HITSTOP, CH_MAJOR, CH_MINOR, LOW_HP_RAGE, LOW_HP_DMG,
  RAGE_FILL, RAGE_CINEMATIC_TICKS, ROUND_TICKS, ROUNDS_TO_WIN, INTRO_TICKS, ROUND_END_TICKS,
} from './constants.js';

export const NEUTRAL_INPUT = Object.freeze({ dir: 5, btn: 0 });
const BREAK_BITS = { 1: 1, 2: 2, '1+2': 3 };

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Battle {
  constructor(defA, defB, opts = {}) {
    this.fighters = [new Fighter(defA, 0, opts.hpScale ?? 1), new Fighter(defB, 1, opts.hpScale ?? 1)];
    this.rng = mulberry32(opts.seed ?? 1);
    this.roundTicks = opts.roundTicks ?? ROUND_TICKS;
    this.practice = !!opts.practice;
    this.roundsToWin = opts.roundsToWin ?? ROUNDS_TO_WIN;
    this.startHp = opts.startHp || [null, null];
    this.useHitstop = opts.hitstop ?? true;          // pending Lior's decision (no-screen-motion rule)   // Team Battle: HP carried from the previous bout
    this.tick = 0;
    this.round = 0;
    this.events = [];
    this.hitstop = 0;
    this.shake = -1;            // side whose sprite shakes during hitstop
    this.cinematic = null;
    this.grab = null;
    this.winner = -1;
    this.startRound();
  }

  get fighting() { return this.phase === 'fight'; }
  emit(e) { e.tick = this.tick; this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  startRound() {
    this.round++;
    const [a, b] = this.fighters;
    const first = this.round === 1;
    a.resetRound(-120, first ? this.startHp[0] : null);
    b.resetRound(120, first ? this.startHp[1] : null);
    this.phase = 'intro';
    this.phaseT = 0;
    this.timeLeft = this.roundTicks;
    this.hitstop = 0;
    this.cinematic = null;
    this.grab = null;
    this.roundWinner = -1;
    this.emit({ type: 'round', round: this.round, final: a.wins === this.roundsToWin - 1 && b.wins === this.roundsToWin - 1 });
  }

  step(inputs) {
    this.tick++;
    const [a, b] = this.fighters;
    const live = this.phase === 'fight';
    a.input.push(live ? inputs[0] || NEUTRAL_INPUT : NEUTRAL_INPUT, a.facing);
    b.input.push(live ? inputs[1] || NEUTRAL_INPUT : NEUTRAL_INPUT, b.facing);

    if (this.phase === 'intro') {
      this.phaseT++;
      if (this.phaseT === INTRO_TICKS - 30) this.emit({ type: 'fight' });
      if (this.phaseT >= INTRO_TICKS) {
        this.phase = 'fight';
        for (const f of this.fighters) f.setState('stand');
      }
      return;
    }
    if (this.phase === 'matchEnd') { for (const f of this.fighters) if (f.state === 'win') f.st++; return; }

    if (this.cinematic) {
      if (--this.cinematic.t <= 0) this.finishCinematic();
      return;
    }
    if (!this.useHitstop) this.hitstop = 0;
    if (this.hitstop > 0) { this.hitstop--; return; }
    this.shake = -1;

    a.faceToward(b);
    b.faceToward(a);
    a.update(this);
    b.update(this);
    this.realignAxis();
    this.updateGrab();
    this.resolveHits();
    this.separate();

    if (this.phase === 'fight') {
      if (!this.practice) this.timeLeft--;
      this.checkRoundOver();
    } else if (this.phase === 'roundEnd') {
      this.phaseT++;
      const w = this.fighters[this.roundWinner];
      if (w && this.phaseT === 70 && w.neutral) w.setState('win');
      if (this.phaseT >= ROUND_END_TICKS) {
        const champ = this.fighters.findIndex((f) => f.wins >= this.roundsToWin);
        const both = this.fighters.every((f) => f.wins >= this.roundsToWin);
        if (both && this.roundsToWin === 1) {          // single-round bout ended in a draw: replay it
          for (const f of this.fighters) f.wins = 0;
          this.startRound();
        } else if (champ >= 0) {
          this.phase = 'matchEnd';
          this.winner = champ;
          if (this.fighters[champ].state !== 'win') this.fighters[champ].setState('win');
          this.emit({ type: 'match', winner: champ });
        } else {
          this.startRound();
        }
      }
    }
    if (this.practice) for (const f of this.fighters) if (f.neutral && f.hp < f.maxHp) f.hp = Math.min(f.maxHp, f.hp + 0.5);
  }

  checkRoundOver() {
    const [a, b] = this.fighters;
    if (this.practice) { for (const f of this.fighters) if (f.hp <= 0) f.hp = 1; return; }
    const koA = a.hp <= 0;
    const koB = b.hp <= 0;
    if (koA || koB) {
      this.endRound(koA && koB ? -1 : koA ? 1 : 0, 'ko');
    } else if (this.timeLeft <= 0) {
      const fa = a.hp / a.maxHp;
      const fb = b.hp / b.maxHp;
      this.endRound(fa === fb ? -1 : fa > fb ? 0 : 1, 'time');
    }
  }

  endRound(winner, how) {
    this.phase = 'roundEnd';
    this.phaseT = 0;
    this.roundWinner = winner;
    if (winner >= 0) this.fighters[winner].wins++;
    else for (const f of this.fighters) f.wins++;   // draw: both score (classic rule)
    const w = this.fighters[winner];
    this.emit({ type: how, winner, perfect: !!w && w.hp === w.maxHp });
  }

  // --- geometry ------------------------------------------------------------
  separate() {
    const [a, b] = this.fighters;
    if (a.state === 'throwing' || a.state === 'thrown' || b.state === 'throwing' || b.state === 'thrown') return;
    if (a.y > 60 || b.y > 60) return;
    const d = b.x - a.x;
    if (a.state === 'down' || b.state === 'down') { this.clampSeparation(a, b, d); return; }   // step over a downed body, never shove it

    const min = PUSH_RADIUS * 2;
    if (Math.abs(d) < min) {
      const fix = (min - Math.abs(d)) / 2;
      const s = d === 0 ? (a.side === 0 ? -1 : 1) : Math.sign(d);
      a.x -= s * fix;
      b.x += s * fix;
    }
    this.clampSeparation(a, b, d);
  }

  clampSeparation(a, b, d) {
    if (Math.abs(d) > MAX_SEPARATION) {
      const fix = (Math.abs(d) - MAX_SEPARATION) / 2;
      a.x += Math.sign(d) * fix;
      b.x -= Math.sign(d) * fix;
    }
  }

  // T3: after a sidestep the fight axis turns so both fighters face each other again. In
  // 2.5D that is: the depth gap closes from BOTH sides (each moves half), then the pair
  // drifts back to the stage line together. Never while someone is still stepping/rolling.
  realignAxis() {
    const [a, b] = this.fighters;
    const busy = (f) => f.state === 'sidestep' || (f.state === 'getup' && f.tech);
    if (busy(a) || busy(b)) return;
    const mid = ((a.z + b.z) / 2) * Z_RETURN;
    const half = ((a.z - b.z) / 2) * AXIS_REALIGN;
    a.z = mid + half;
    b.z = mid - half;
  }

  canGuard(d, level) {
    if (level === 'U' || level === 'T') return false;
    if (d.state === 'charge' || d.charged > 0) return false;   // T3 Super Charge: cannot guard
    const dir = d.input.dir;
    if (d.state === 'blockstun') return d.blockLow ? level === 'L' : level !== 'L';
    if (d.state === 'getup') return !d.invuln && level !== 'L';     // end of get-up guards high/mid
    if (d.state === 'stand') return level !== 'L' && dir !== 6 && dir !== 9 && dir !== 3;
    if (d.state === 'crouch') return level === 'L' && (dir === 1 || dir === 2);
    return false;
  }

  canBeThrown(d) {
    if (d.y > 0 || d.posture !== 'stand') return false;
    return ['stand', 'attack', 'dash', 'backdash', 'sidestep', 'hitstun'].includes(d.state);
  }

  // --- hits ------------------------------------------------------------------
  resolveHits() {
    const results = [];
    for (const a of this.fighters) {
      const d = this.fighters[1 - a.side];
      const m = a.move;
      if (a.state !== 'attack' || !m) continue;
      if (a.st < m.startup || a.st > m.startup + m.active - 1) continue;
      if (a.hitsDone >= m.hits) continue;
      if (a.st < m.startup + a.hitsDone * Math.max(1, Math.floor(m.active / m.hits))) continue; // multi-hit spacing
      if (d.invuln || d.state === 'thrown' || d.state === 'ko') continue;
      if (m.tracking === 'linear' && Math.abs(a.z - d.z) > Z_LINEAR_MISS) continue;
      const dx = (d.x - a.x) * a.facing;

      if (m.level === 'T') {
        if (this.canBeThrown(d) && dx > 0 && dx <= (m.range || THROW_RANGE)) results.push(() => this.startGrab(a, d, m));
        continue;
      }
      if (d.state === 'down' && !m.hitsDown) continue;
      if (m.hitsDown && d.state !== 'down') { /* down attacks still hit standing targets normally */ }
      if (dx + d.halfW < m.hitbox.x[0] || dx - d.halfW > m.hitbox.x[1]) continue;
      const hy0 = m.hitbox.y[0] + a.y;
      const hy1 = m.hitbox.y[1] + a.y;
      const dy0 = d.y;
      const dy1 = d.y + d.hurtTop();
      if (hy1 < dy0 || hy0 > dy1) continue;
      const contactY = (Math.max(hy0, dy0) + Math.min(hy1, dy1)) / 2;
      a.hitsDone++;
      // resolve after both fighters are checked, so trades are simultaneous
      const blocked = this.canGuard(d, m.level);
      // frames the attacker still has to recover, captured now: a trade can null a.move before this runs
      const rem = m.total - a.st + 1;
      results.push(() => (blocked ? this.applyBlock(a, d, m, contactY, rem) : this.applyHit(a, d, m, contactY, rem)));
    }
    for (const r of results) r();
  }

  applyBlock(a, d, m, y, rem) {
    if (a.chargedHit) { this.damage(d, Math.max(1, Math.round(m.damage * a.def.stats.dmg * 0.2))); a.chargedHit = false; }  // T3: guard damage
    d.setState('blockstun');
    d.blockLow = m.level === 'L';
    d.stun = Math.max(1, rem + m.onBlock);
    d.pushDir = Math.sign(d.x - a.x) || a.facing;
    d.push = m.pushback;
    this.hitstop = HITSTOP.light;
    this.shake = d.side;
    this.emit({ type: 'block', side: d.side, x: d.x - d.pushDir * d.halfW, y, z: d.z, low: d.blockLow });
  }

  applyHit(a, d, m, y, rem) {
    // T3 counter hits: major during the opponent's startup, minor during its active/recovery
    const major = (d.state === 'attack' && d.move && d.st < d.move.startup)
      || d.state === 'charge' || d.charged > 0      // hits on a charging/charged fighter are counter hits
      || a.chargedHit;                              // the charged attack itself counts as a counter hit
    d.charged = 0;
    const minor = !major && d.state === 'attack' && d.move;
    const counter = major || minor;
    const air = d.state === 'air';
    const down = d.state === 'down';
    let scale = 1;
    if (air) scale *= JUGGLE_SCALE[Math.min(d.juggleHits, JUGGLE_SCALE.length - 1)];
    if (down) scale *= DOWN_HIT_SCALE;
    if (major) scale *= CH_MAJOR;
    else if (minor) scale *= CH_MINOR;
    if (a.hp / a.maxHp < LOW_HP_RAGE) scale *= LOW_HP_DMG;
    const dmg = Math.max(1, Math.round(m.damage * a.def.stats.dmg * scale));
    a.chargedHit = false;
    const dir = Math.sign(d.x - a.x) || a.facing;

    if (m.rage) {
      this.cinematic = { t: RAGE_CINEMATIC_TICKS, a, d, dmg, dir };
      d.setState('hitstun');
      d.stun = 999;
      this.emit({ type: 'rage', side: a.side, fighter: a.def.id });
      return;
    }

    this.damage(d, dmg);
    const reaction = major ? m.chReaction : m.reaction;
    if (air) {
      // each extra juggle hit lifts less (T3 juggles stay low; the 3rd hit barely pops)
      d.vy = Math.max(d.vy, (m.juggleVy ?? 6) * Math.max(0.35, 1 - 0.3 * (d.juggleHits - 1)));
      d.vx = dir * 0.8;
      d.juggleHits++;
      d.gravity += JUGGLE_GRAVITY_STEP;
    } else if (down) {
      d.st = Math.min(d.st, 10);
    } else if (reaction === 'launch') {
      this.toAir(d, m.launchVy ?? 9.5, dir * 0.5);
      d.juggleHits = 1;
    } else if (reaction === 'knockdown' || d.hp <= 0) {
      this.toAir(d, 4.5, dir * 3);
      d.juggleHits = 3;
    } else if (reaction === 'crumple') {
      d.setState('hitstun');
      d.stun = 45;
      d.crumple = true;
      d.hitLevel = m.level;
    } else {
      d.setState('hitstun');
      d.stun = Math.max(4, rem + (major ? m.onCH : m.onHit));
      d.hitLevel = m.level;
      d.pushDir = dir;
      d.push = m.pushback;
    }
    const heavy = major || dmg >= 15 || reaction === 'launch' || reaction === 'knockdown';
    this.hitstop = heavy ? HITSTOP.heavy : dmg >= 9 ? HITSTOP.medium : HITSTOP.light;
    this.shake = d.side;
    this.emit({ type: 'hit', side: d.side, by: a.side, x: d.x - dir * d.halfW * 0.6, y, z: d.z, dmg, counter: major, minor, level: m.level, move: m.id, anim: m.anim, heavy });
  }

  toAir(d, vy, vx) {
    d.setState('air');
    d.y = Math.max(d.y, 1);
    d.vy = vy;
    d.vx = vx;
    d.gravity = GRAVITY;
    d.move = null;
  }

  damage(d, dmg) {
    d.hp = Math.max(0, d.hp - dmg);
    if (!d.rageUsed) d.rage = Math.min(1, d.rage + dmg / (d.maxHp * RAGE_FILL));
  }

  finishCinematic() {
    const { a, d, dmg, dir } = this.cinematic;
    this.cinematic = null;
    this.damage(d, dmg);
    this.toAir(d, 6, dir * 4);
    d.juggleHits = 4;
    if (a.state === 'attack') { a.move = null; a.setState('stand'); }
    this.emit({ type: 'rageEnd', side: a.side, dmg });
  }

  // --- throws ----------------------------------------------------------------
  startGrab(a, d, m) {
    a.setState('throwing');
    d.setState('thrown');
    d.move = null;
    d.facing = -a.facing;
    d.x = a.x + a.facing * 55;
    d.z = a.z;
    this.grab = { a, d, m, done: false, breakBits: BREAK_BITS[m.breakBtn ?? 1] };
    this.emit({ type: 'grab', side: a.side, move: m.id });
  }

  updateGrab() {
    const g = this.grab;
    if (!g) return;
    const { a, d, m } = g;
    if (!g.done && d.st <= THROW_BREAK_WINDOW) {
      const bits = g.breakBits;
      const ok = bits === 3
        ? d.input.pressedWithin(1, d.st + 1) && d.input.pressedWithin(2, d.st + 1)
        : d.input.pressedWithin(bits, d.st + 1);
      if (ok) {
        d.input.consumePresses(bits, d.st + 1);
        this.grab = null;
        a.setState('stand'); a.move = null;
        d.setState('stand');
        a.pushDir = -a.facing; a.push = 40;
        d.pushDir = a.facing; d.push = 40;
        this.hitstop = HITSTOP.medium;
        this.emit({ type: 'break', side: d.side, x: (a.x + d.x) / 2 });
        return;
      }
    }
    if (!g.done && d.st > THROW_BREAK_WINDOW) {
      g.done = true;
      const dmg = Math.round(m.damage * a.def.stats.dmg);
      this.damage(d, dmg);
      const dir = m.swap ? -a.facing : a.facing;
      if (m.swap) d.x = a.x - a.facing * 60;
      this.toAir(d, 5, dir * 2.5);
      d.juggleHits = 9; // no juggle after throws
      d.noTech = true;  // T3: no ukemi / quick recovery after throws
      this.hitstop = HITSTOP.heavy;
      this.shake = d.side;
      this.emit({ type: 'hit', side: d.side, by: a.side, x: d.x, y: 90, z: d.z, dmg, throw: true, move: m.id, heavy: true });
    }
    if (g.done && a.st >= (m.throwTicks || 40)) {
      this.grab = null;
      a.move = null;
      a.setState('stand');
    }
  }
}
