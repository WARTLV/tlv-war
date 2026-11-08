// Multi-bout modes, TEKKEN 3 rules (docs/TEKKEN3-RESEARCH.md §2). Pure + deterministic.
//   TeamMatch    — 1–4 per side (T3 allows 8; Lior: 4), all members different, 1 round per bout,
//                  loser replaced by the next teammate, winner keeps his HP +15/170, team HP 170.
//   ArcadeRun    — random opponents, then sub-boss, then boss; unlimited continues.
//   SurvivalRun  — 1 round per bout vs endless CPU opponents, ~15% energy back after each win.
import { Battle, mulberry32 } from './battle.js';
import { MODE_HP_SCALE, TEAM_WIN_BONUS, SURVIVAL_RESTORE, ROUNDS_TO_WIN } from './constants.js';

export const TEAM_DEFAULTS = {
  maxSize: 4,
  roundsPerBout: 1,
  bonus: TEAM_WIN_BONUS,            // fraction of max HP added to the winner between bouts
  hpScale: MODE_HP_SCALE.team,
};

export class TeamMatch {
  constructor(teamA, teamB, opts = {}) {
    if (!teamA.length || !teamB.length) throw new Error('each team needs at least one fighter');
    this.opts = { ...TEAM_DEFAULTS, ...opts };
    for (const t of [teamA, teamB]) {
      if (t.length > this.opts.maxSize) throw new Error(`team size is limited to ${this.opts.maxSize}`);
      if (new Set(t.map((d) => d.id)).size !== t.length) throw new Error('team members must all be different (T3: "Selected!")');
    }
    this.teams = [teamA, teamB];
    this.idx = [0, 0];
    this.carry = [null, null];
    this.bout = 0;
    this.log = [];
    this.winner = -1;
    this.seed = opts.seed ?? 1;
  }

  get done() { return this.winner >= 0; }
  current() { return [this.teams[0][this.idx[0]], this.teams[1][this.idx[1]]]; }
  remaining(side) { return this.teams[side].length - this.idx[side]; }

  nextBattle(extra = {}) {
    if (this.done) throw new Error('team match is over');
    this.bout++;
    const [a, b] = this.current();
    return new Battle(a, b, {
      ...extra,
      seed: this.seed + this.bout * 7919,
      roundsToWin: this.opts.roundsPerBout,
      startHp: [...this.carry],
      hitstop: this.opts.hitstop,
      hpScale: this.opts.hpScale,
      roundTicks: this.opts.roundTicks,
    });
  }

  finishBout(battle) {
    if (battle.phase !== 'matchEnd') throw new Error('bout is not finished');
    const w = battle.winner;
    const l = 1 - w;
    const wf = battle.fighters[w];
    this.log.push({ bout: this.bout, winnerSide: w, winner: wf.def.id, loser: battle.fighters[l].def.id, hpLeft: wf.hp });
    this.idx[l]++;
    this.carry[l] = null;
    this.carry[w] = Math.min(wf.maxHp, wf.hp + wf.maxHp * this.opts.bonus);
    if (this.idx[l] >= this.teams[l].length) this.winner = w;
    return { winnerSide: w, matchOver: this.done };
  }
}

// --- Arcade -------------------------------------------------------------------
export class ArcadeRun {
  // player: def · pool: defs of possible opponents · subBoss/boss: defs (swapped if the player is one of them)
  constructor(player, pool, { subBoss, boss, alt, seed = 1, roundsToWin = ROUNDS_TO_WIN, stages = 8, ...battleOpts } = {}) {
    const rng = mulberry32(seed);
    let sb = subBoss;
    let bs = boss;
    if (player.id === sb.id) sb = alt;            // T3: Heihachi meets Jin instead
    if (player.id === bs.id) bs = alt.id === sb.id ? subBoss : alt;
    // nobody appears twice: the bosses (and the alt, when it stands in) are not random stages
    const taken = new Set([player.id, subBoss.id, boss.id, sb && sb.id, bs && bs.id]);
    const others = pool.filter((d) => !taken.has(d.id));
    for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
    this.ladder = [...others.slice(0, stages), sb, bs].filter(Boolean);
    this.player = player;
    this.stage = 0;
    this.continues = 0;
    this.seed = seed;
    this.opts = { roundsToWin, hpScale: MODE_HP_SCALE.arcade, ...battleOpts };
    this.cleared = false;
  }

  get opponent() { return this.ladder[this.stage]; }
  get isSubBoss() { return this.stage === this.ladder.length - 2; }
  get isBoss() { return this.stage === this.ladder.length - 1; }

  nextBattle(extra = {}) {
    return new Battle(this.player, this.opponent, { ...this.opts, ...extra, seed: this.seed + this.stage * 131 + this.continues * 17 });
  }

  // returns { won, cleared }
  finishBout(battle) {
    const won = battle.winner === 0;
    if (won) {
      this.stage++;
      if (this.stage >= this.ladder.length) this.cleared = true;
    }
    return { won, cleared: this.cleared };
  }

  continueRun() { this.continues++; }   // T3: unlimited, same stage
}

// --- Survival -----------------------------------------------------------------
export class SurvivalRun {
  constructor(player, pool, { seed = 1, ...battleOpts } = {}) {
    this.player = player;
    this.pool = pool.filter((d) => d.id !== player.id);
    this.rng = mulberry32(seed);
    this.seed = seed;
    this.wins = 0;
    this.beaten = {};               // id -> times beaten (results screen)
    this.hp = null;
    this.over = false;
    this.opts = { roundsToWin: 1, hpScale: MODE_HP_SCALE.survival, ...battleOpts };
    this.opponent = this.pick();
  }

  pick() { return this.pool[Math.floor(this.rng() * this.pool.length)]; }

  nextBattle(extra = {}) {
    return new Battle(this.player, this.opponent, { ...this.opts, ...extra, startHp: [this.hp, null], seed: this.seed + this.wins * 97 });
  }

  finishBout(battle) {
    const me = battle.fighters[0];
    if (battle.winner !== 0) { this.over = true; return { won: false, over: true }; }
    this.wins++;
    this.beaten[this.opponent.id] = (this.beaten[this.opponent.id] || 0) + 1;
    this.hp = Math.min(me.maxHp, me.hp + me.maxHp * SURVIVAL_RESTORE);
    this.opponent = this.pick();
    return { won: true, over: false };
  }
}
