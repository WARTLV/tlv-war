// Fighter state machine. One fighter, its body, its movement, its own input.
// Interactions between the two fighters (hits, throws, rounds) live in battle.js.

import { InputReader, parseCommand } from './input.js';
import { UNIVERSAL, CMD } from './universal.js';
import {
  DASH, BACKDASH, SIDESTEP, JUMP, SIDESTEP_TAP, TECH_WINDOW, DOWN_TICKS,
  GETUP_TICKS, GETUP_INVULN, SIMUL_WINDOW, STAND_HURT_TOP, CROUCH_HURT_TOP, DOWN_HURT_TOP,
} from './constants.js';

// Every state the engine knows. Anything else is a bug and throws.
export const STATES = new Set([
  'intro', 'stand', 'crouch', 'dash', 'backdash', 'sidestep', 'jump', 'attack',
  'blockstun', 'hitstun', 'air', 'down', 'getup', 'throwing', 'thrown', 'ko', 'win', 'run', 'charge',
]);
const RUN_SPEED = 5.5;          // cm/tick
const RUN_SHOULDER_AFTER = 40;  // ticks of running (≈4 steps) → unblockable shoulder tackle on contact
const RUN_ATTACK_AFTER = 18;    // ≈3 steps before the running chop / slide are available
const PREJUMP_TICKS = 8;        // T3-style pre-jump frames that can still turn into an up-attack
const STRING_BUFFER = 24;       // a string follow-up may be entered early and still come out (T3 buffers strings)
const ROLL_HOLD = 8;            // b/f held this long while down = roll (shorter leaves room for b,b+3+4)
const ROLL_SPEED = 3;
const CHARGE_TICKS = 50;        // T3 Super Charge wind-up
const CHARGED_TICKS = 180;      // stays charged ~3 s
const QUICK_GETUP_TICKS = 12;
const RUN_CMDS = [[parseCommand('1+2'), 'runChop'], [parseCommand('4'), 'runSlide']];
const NEUTRAL = new Set(['stand', 'crouch']);

export class Fighter {
  constructor(def, side, hpScale = 1) {
    this.def = def;
    this.side = side;
    this.maxHp = Math.round(def.stats.hp * hpScale);
    this.walkF = 1.2 + def.stats.walk * 0.022;
    this.walkB = this.walkF * 0.75;
    this.halfW = def.stats.hurtW / 2;
    this.input = new InputReader();
    this.wins = 0;
    this.rage = 0;
    this.rageUsed = false;
    this.lastReject = null;   // debug: why the last command did not start
    this.resetRound(0);
  }

  resetRound(x, hp = null) {
    this.hp = hp == null ? this.maxHp : Math.max(1, Math.min(this.maxHp, hp));
    this.x = x; this.y = 0; this.z = 0;
    this.vx = 0; this.vy = 0;
    this.push = 0; this.pushDir = 0;
    this.facing = this.side === 0 ? 1 : -1;
    this.state = 'intro'; this.st = 0;
    this.move = null; this.hitsDone = 0;
    this.stun = 0; this.hitLevel = 'H'; this.crumple = false;
    this.juggleHits = 0; this.gravity = 0;
    this.ssDir = 0; this.walking = 0; this.tech = false;
    this.landTick = -999;
    this.charged = 0; this.chargedHit = false; this.noTech = false; this.quick = false;
  }

  setState(s) {
    if (!STATES.has(s)) throw new Error(`unknown fighter state "${s}"`);
    this.state = s;
    this.st = 0;
    if (s !== 'ko') this.koLying = false;
  }

  get neutral() { return NEUTRAL.has(this.state); }
  get airborne() { return this.state === 'air' || this.state === 'jump'; }
  get invuln() { return this.state === 'getup' && this.st < GETUP_INVULN; }
  get posture() {
    if (this.state === 'crouch') return 'crouch';
    if (this.state === 'attack' && this.move) return this.move.posture || (this.move.level === 'L' ? 'crouch' : 'stand');
    if (this.state === 'blockstun' && this.blockLow) return 'crouch';
    if (this.state === 'down') return 'down';
    return 'stand';
  }
  hurtTop() {
    const p = this.posture;
    return p === 'crouch' ? CROUCH_HURT_TOP : p === 'down' ? DOWN_HURT_TOP : STAND_HURT_TOP;
  }

  faceToward(opp) {
    if (this.neutral || this.state === 'sidestep' || this.state === 'intro') {
      this.facing = opp.x >= this.x ? 1 : -1;
    }
  }

  // --- moves -------------------------------------------------------------
  canUse(m) {
    if (m.rage && (this.rage < 1 || this.rageUsed)) return false;
    return true;
  }

  tryMoves(only = null, buffer = undefined) {
    if (!only) {
      // T3 Super Charge 1+2+3+4: cannot guard, next attack is a counter hit
      const p = this.input.match(CMD.charge);
      if (p) { this.input.consume(p); this.setState('charge'); return true; }
    }
    const list = only ? this.def.moves.filter((m) => only.includes(m.id)) : this.def.moves.filter((m) => !m.comboOnly);
    for (const loose of [false, true]) {
      for (const m of list) {
        const presses = this.input.match(m.cmd, loose, buffer);
        if (!presses) continue;
        if (!this.canUse(m)) { this.lastReject = `${m.id}: rage not ready`; continue; }
        this.input.consume(presses);
        this.startMove(m, presses.lag);
        return true;
      }
    }
    return false;
  }

  // lag = ticks since the press. Only the chord-ripening wait is given back, so
  // startup counts from the press (a buffered press never skips startup).
  // moves whose command starts with a repeated direction (b,b+… d,d+… f,f+…)
  hasMotion(dir) {
    // "b,b+1+2" parses as seq [b] + dir b; "b,b,f+1" as seq [b,b]
    return this.def.moves.some((m) => m.cmd.seq[0] === dir && (m.cmd.seq[1] === dir || (m.cmd.seq.length === 1 && m.cmd.dir === dir)));
  }
  motionMoves() {
    if (!this._motion) this._motion = this.def.moves.filter((m) => m.cmd.seq.length >= 1).map((m) => m.id);
    return this._motion;
  }

  startMove(m, lag = 0) {
    this.setState('attack');
    this.st = Math.max(0, Math.min(lag, SIMUL_WINDOW));
    this.move = m;
    this.hitsDone = 0;
    this.vx = 0;
    this.chargedHit = this.charged > 0;      // the attack that spends a Super Charge
    this.charged = 0;
    if (m.rage) { this.rageUsed = true; this.rage = 0; }
  }

  // --- per tick ------------------------------------------------------------
  update(battle) {
    this.st++;
    const inp = this.input;

    if (this.push > 0) {
      const s = Math.min(this.push, 6);
      this.x += this.pushDir * s;
      this.push -= s;
    }
    if (this.charged > 0) this.charged--;

    switch (this.state) {
      case 'intro':
      case 'win':
        break;

      case 'stand':
      case 'crouch': {
        if (battle.fighting && this.tryMoves()) break;
        if (!battle.fighting) { this.walking = 0; break; }
        if (inp.doubleTap(6)) { this.setState('dash'); break; }
        if (inp.doubleTap(4)) {
          // a fighter with a b,b+… move: wait a few ticks for the buttons before committing to a
          // backdash, so b,b+1+2 comes out clean instead of "backdash, then the move"
          // b,b+… moves come out of the backdash from its first tick (tryMoves in 'backdash')
          this.setState('backdash'); break;
        }
        const ss = inp.sidestepTap();
        if (ss) {
          this.ssDir = ss === 'in' ? -1 : 1;
          this.z0 = this.z;                                    // steps are relative to where you stand
          // a fighter with a d,d+… / u,u+… move holds the line a moment: the tap may be its first input
          this.ssHold = this.hasMotion(ss === 'in' ? 8 : 2) ? 6 : 0;
          this.setState('sidestep'); break;
        }
        if (inp.holdingUp() && inp.heldFor() >= (inp.dir === 8 ? SIDESTEP_TAP : SIMUL_WINDOW)) {
          this.vx = inp.dir === 9 ? JUMP.vx * this.facing : inp.dir === 7 ? -JUMP.vx * this.facing : 0;
          this.setState('jump');
          break;
        }
        if (inp.holdingDown()) {
          if (this.state !== 'crouch') this.setState('crouch');
          this.walking = 0;
          break;
        }
        if (this.state !== 'stand') this.setState('stand');
        this.walking = inp.dir === 6 ? 1 : inp.dir === 4 ? -1 : 0;
        this.x += this.walking === 1 ? this.walkF * this.facing : this.walking === -1 ? -this.walkB * this.facing : 0;
        break;
      }

      case 'dash':
        this.x += this.facing * (DASH.dist / DASH.ticks);
        if (this.st > 3 && this.tryMoves()) break;
        if (this.st >= DASH.ticks) this.setState(inp.dir === 6 ? 'run' : 'stand');   // T3: f,F = run
        break;

      case 'run': {
        this.x += this.facing * RUN_SPEED;
        if (this.st >= RUN_ATTACK_AFTER) {
          for (const [cmd, key] of RUN_CMDS) {
            const p = inp.match(cmd);
            if (p) { inp.consume(p); this.startMove(UNIVERSAL[key], p.lag); break; }
          }
        }
        if (this.state !== 'run') break;
        const opp = battle.fighters[1 - this.side];
        if (Math.abs(opp.x - this.x) < 72) {
          // T3: 4+ steps before contact = shoulder tackle; a short run just stops
          if (this.st >= RUN_SHOULDER_AFTER) this.startMove(UNIVERSAL.shoulder);
          else this.setState('stand');
          break;
        }
        if (inp.dir !== 6 && inp.dir !== 9 && inp.dir !== 3) this.setState('stand');
        break;
      }

      case 'charge':
        if (this.st >= CHARGE_TICKS) { this.charged = CHARGED_TICKS; this.setState('stand'); }
        break;

      case 'backdash':
        // fighters with a b,b+… move: 3 ticks of start-up before travelling, so the move comes out on the spot
        if (!(this.st <= 3 && this.hasMotion(4))) this.x -= this.facing * (BACKDASH.dist / BACKDASH.ticks);
        if (this.tryMoves()) break;
        // T3 backdash cancel: b,b again from the second half chains another backdash
        if (this.st >= BACKDASH.ticks / 2 && inp.doubleTap(4)) { this.setState('backdash'); break; }
        if (this.st >= BACKDASH.ticks) this.setState('stand');
        break;

      case 'sidestep': {
        // the same direction tapped again during the hold = d,d+… is coming: keep holding the line
        if (this.ssHold && this.st <= this.ssHold && (this.ssDir > 0 ? inp.holdingDown() : inp.holdingUp())) {
          this.ssHold = Math.min(16, Math.max(this.ssHold, this.st + SIMUL_WINDOW + 3));
        }
        const t = Math.max(0, this.st - (this.ssHold || 0));
        const k = Math.sin((Math.PI / 2) * Math.min(1, t / (SIDESTEP.ticks * 0.6)));
        this.z = (this.z0 || 0) + this.ssDir * SIDESTEP.depth * k;
        // motion commands (d,d+1+2 …) come out from the first tick: the step was only their first input
        if (this.st >= 1 && this.st <= 10 && this.motionMoves().length && this.tryMoves(this.motionMoves())) break;
        if (this.st > 6 && this.tryMoves()) break;
        if (this.st >= SIDESTEP.ticks + (this.ssHold || 0)) this.setState('stand');
        break;
      }

      case 'jump':
        // T3 pre-jump: the first frames can still become an up-attack (uf+4 hop kick, uf+3+4 …),
        // so a thumb that reaches uf a hair before the button still gets the move, not a jump
        if (this.st <= PREJUMP_TICKS) {
          if (!this.upMoves) this.upMoves = this.def.moves.filter((m) => [7, 8, 9].includes(m.cmd.dir) && !m.cmd.seq.length).map((m) => m.id);
          if (this.upMoves.length && this.tryMoves(this.upMoves)) { this.y = 0; this.vx = 0; break; }
        }
        this.y = JUMP.height * Math.sin((Math.PI * this.st) / JUMP.ticks);
        this.x += this.vx;
        if (this.st >= JUMP.ticks) { this.y = 0; this.vx = 0; this.setState('stand'); }
        break;

      case 'attack': {
        const m = this.move;
        if (m.advance && this.st <= m.startup) this.x += this.facing * (m.advance / m.startup);
        const struck = this.hitsDone >= m.hits || this.st > m.startup + m.active - 1;
        if (m.cancel && struck && this.st >= m.cancel.window[0] && this.st <= m.cancel.window[1]) {
          if (this.tryMoves(m.cancel.into, STRING_BUFFER)) break;
        }
        if (this.st > m.total) {
          this.move = null;
          this.setState(inp.holdingDown() ? 'crouch' : 'stand');
        }
        break;
      }

      case 'blockstun':
      case 'hitstun':
        if (--this.stun <= 0) {
          if (this.crumple) { this.crumple = false; this.landTick = battle.tick; this.setState('down'); break; }
          if (this.hp <= 0) { this.setState('ko'); break; }
          this.setState(inp.holdingDown() ? 'crouch' : 'stand');
        }
        break;

      case 'air':
        this.x += this.vx;
        this.y += this.vy;
        this.vy -= this.gravity;
        if (this.y <= 0) {
          this.y = 0; this.vx = 0; this.vy = 0; this.juggleHits = 0;
          this.landTick = battle.tick;
          if (this.hp <= 0) { this.setState('ko'); this.koLying = true; break; }
          const noTech = this.noTech;
          this.noTech = false;
          if (!noTech && inp.pressedWithin(1, TECH_WINDOW)) {
            // T3 ukemi: 1 as you land → roll (d+1 = foreground)
            this.techZ = inp.holdingDown() ? 1 : -1;
            this.tech = true;
            this.setState('getup');
            battle.emit({ type: 'tech', side: this.side });
          } else if (!noTech && inp.pressedWithin(2 | 4 | 8, TECH_WINDOW)) {
            // T3 quick recovery: tap 2/3/4 on landing
            this.quick = true;
            this.setState('getup');
            battle.emit({ type: 'tech', side: this.side, quick: true });
          } else {
            this.setState('down');
            battle.emit({ type: 'land', side: this.side, x: this.x });
          }
        }
        break;

      case 'down':
        if (this.st > 8) {
          // T3 wake-up attacks: b,b+3+4 spring kick · 3 rising low · 4 rising mid
          const sp = inp.match(CMD.spring);
          if (sp) { inp.consume(sp); this.startMove(UNIVERSAL.springKick, sp.lag); break; }
          if (inp.pressedWithin(4, 3)) { inp.consumePresses(4, 3); this.startMove(UNIVERSAL.risingLow); break; }
          if (inp.pressedWithin(8, 3)) { inp.consumePresses(8, 3); this.startMove(UNIVERSAL.risingMid); break; }
        }
        if (this.st > 10) {
          const roll = (inp.dir === 4 || inp.dir === 6) && inp.heldFor() >= ROLL_HOLD;
          if (roll || inp.holdingUp() || inp.pressedWithin(1 | 2, 2) || this.st >= DOWN_TICKS) {
            this.tech = false;
            this.rollX = roll ? (inp.dir === 6 ? 1 : -1) * this.facing : 0;
            this.setState('getup');
          }
        }
        break;

      case 'getup':
        if (this.tech && this.st < 12) this.z += this.techZ * 5;
        if (this.rollX && this.st < 14) this.x += this.rollX * ROLL_SPEED;
        if (this.st >= (this.quick ? QUICK_GETUP_TICKS : GETUP_TICKS)) { this.tech = false; this.quick = false; this.rollX = 0; this.setState('stand'); }
        break;

      case 'throwing':
      case 'thrown':
        break; // driven by battle.js

      case 'ko':
        if (this.y > 0) { this.y = Math.max(0, this.y + this.vy); this.vy -= 0.5; }
        break;

      default:
        throw new Error(`unhandled fighter state "${this.state}"`);
    }
  }
}
