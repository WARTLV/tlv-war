// CPU opponent. Reads the battle state (never the human's raw input) after a
// reaction delay, and answers with commands in the same notation as the data
// files. Deterministic: all randomness comes from battle.rng.

const LEVELS = {
  1: { react: 30, guard: 0.25, punish: 0.0, breakP: 0.05, aggro: 0.35, ss: 0.02 },
  2: { react: 24, guard: 0.40, punish: 0.25, breakP: 0.20, aggro: 0.45, ss: 0.05 },
  3: { react: 18, guard: 0.55, punish: 0.55, breakP: 0.35, aggro: 0.55, ss: 0.08 },
  4: { react: 14, guard: 0.70, punish: 0.80, breakP: 0.55, aggro: 0.60, ss: 0.12 },
  5: { react: 10, guard: 0.82, punish: 0.95, breakP: 0.75, aggro: 0.65, ss: 0.16 },
};

export class CPU {
  constructor(side, level = 3) {
    this.side = side;
    this.p = LEVELS[level] || LEVELS[3];
    this.wait = 0;
    this.hold = 5;          // relative direction held between decisions
    this.seen = [];         // last moves the opponent used (anti-mash memory)
    this.lastOpMove = null;
    this.guardPlan = null;
  }

  // returns { hold: relDir, macro: command string | null }
  think(battle) {
    const me = battle.fighters[this.side];
    const op = battle.fighters[1 - this.side];
    const r = battle.rng;
    const P = this.p;
    if (!battle.fighting) return { hold: 5, macro: null };

    if (op.state === 'attack' && op.move && op.move !== this.lastOpMove) {
      this.lastOpMove = op.move;
      this.seen.push(op.move.id);
      if (this.seen.length > 4) this.seen.shift();
      // decide now how we will guard this attack, applied after our reaction time
      const repeated = this.seen.filter((id) => id === op.move.id).length >= 3;
      const ok = r() < Math.min(0.95, P.guard + (repeated ? 0.3 : 0));
      this.guardPlan = { at: battle.tick + P.react, move: op.move, ok };
    }
    if (op.state !== 'attack') this.lastOpMove = null;

    // wake-up (T3 lets you stay down, so the CPU must choose): stand, roll back, rising low/mid
    if (me.state === 'down') {
      if (me.st < 12 + Math.round(P.react)) return { hold: 5, macro: null };
      if (this.wakeFor !== me.landTick) {
        this.wakeFor = me.landTick;
        const x = r();
        this.wake = x < 0.45 ? { hold: 8, macro: null } : x < 0.65 ? { hold: 4, macro: null }
          : x < 0.85 ? { hold: 5, macro: '3' } : { hold: 5, macro: '4' };
        return this.wake;
      }
      return { hold: this.wake.hold, macro: null };
    }

    // throw escape
    if (me.state === 'thrown' && battle.grab && me.st === 3 && r() < P.breakP) {
      const b = battle.grab.m.breakBtn ?? 1;
      return { hold: 5, macro: String(b) };
    }

    // guard reaction to a seen attack
    const g = this.guardPlan;
    if (g && op.state === 'attack' && op.move === g.move && battle.tick >= g.at) {
      if (!g.ok) return { hold: this.hold, macro: null };
      if (g.move.level === 'L') return { hold: 1, macro: null };
      if (g.move.level === 'T') return { hold: 5, macro: null };
      if (g.move.level === 'H' && r() < 0.3) return { hold: 2, macro: null };
      if (g.move.tracking === 'linear' && r() < P.ss) return { hold: 5, macro: 'ss' };
      return { hold: 4, macro: null };
    }

    if (this.wait > 0) { this.wait--; return { hold: this.hold, macro: null }; }
    this.wait = Math.max(2, Math.round(P.react * (0.5 + r())));
    if (!me.neutral && me.state !== 'dash') return { hold: this.hold, macro: null };

    const dist = Math.abs(op.x - me.x);

    // punish: opponent stuck in recovery close by
    if (op.state === 'attack' && op.move && op.st > op.move.startup + op.move.active && dist < 100 && r() < P.punish) {
      const left = op.move.total - op.st;
      return { hold: 5, macro: left >= 16 ? 'df+2' : '1' };
    }
    // juggle follow-up
    if (op.state === 'air' && op.y > 20 && dist < 110) return { hold: 5, macro: r() < 0.5 ? '1' : '2' };
    // opponent on the ground
    if (op.state === 'down') {
      if (dist < 95 && r() < 0.4) return { hold: 5, macro: 'd+3+4' };
      this.hold = 6;
      return { hold: 6, macro: null };
    }
    if (me.rage >= 1 && !me.rageUsed && dist < 100 && r() < 0.25) return { hold: 5, macro: '2+3' };

    if (dist > 125) {
      this.hold = 6;
      return { hold: 6, macro: r() < 0.25 ? 'f,f' : null };
    }
    if (r() > P.aggro) {
      // stay patient: block, back off, or sidestep
      const x = r();
      this.hold = x < 0.5 ? 5 : x < 0.8 ? 4 : 2;
      return { hold: this.hold, macro: x > 0.92 ? 'ss' : null };
    }
    this.hold = 5;
    const pool = dist < 85
      ? ['1', '1', '2', '3', 'd+4', 'df+1', 'df+2', '1+3', '2+4', 'b+2', 'f,f+1']
      : ['4', '3', 'd+4', 'df+1', 'uf+4', 'f,f+1', 'b+2'];
    return { hold: 5, macro: pool[Math.floor(r() * pool.length)] };
  }
}
