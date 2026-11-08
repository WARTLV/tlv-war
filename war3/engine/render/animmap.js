// Which animation frame a fighter shows this tick. Pure function of sim state,
// so a paused game or a replay always draws the same thing.
import { DASH, BACKDASH, SIDESTEP, JUMP, GETUP_TICKS } from '../sim/constants.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const once = (anim, progress) => ({ anim, i: clamp(Math.floor(progress * anim.frames), 0, anim.frames - 1) });
const loop = (anim, tick) => ({ anim, i: Math.floor((tick * anim.fps) / 60) % anim.frames });

// Attack frames are stretched over the move's real timing, with the art's
// impact frame landing exactly on the first active tick.
function attackFrame(anim, m, st) {
  const n = anim.frames;
  const imp = clamp(anim.impact, 0, n - 1);
  const activeEnd = m.startup + m.active - 1;
  let i;
  if (st < m.startup) i = Math.floor((st / m.startup) * imp);
  else if (st <= activeEnd) i = imp;
  else {
    const rest = n - 1 - imp;
    i = rest > 0 ? imp + 1 + Math.floor(((st - activeEnd - 1) / Math.max(1, m.recovery)) * rest) : imp;
  }
  return { anim, i: clamp(i, 0, n - 1) };
}

export function frameFor(f, battle) {
  const A = f.def.anims;
  const t = battle.tick;
  switch (f.state) {
    case 'intro': return loop(A.intro, t);
    case 'win': return A.win.loop ? loop(A.win, f.st) : once(A.win, f.st / 60);
    case 'stand':
      if (f.walking === 1) return loop(A['walk-f'], t);
      if (f.walking === -1) return loop(A['walk-b'], t);
      return loop(A.idle, t);
    case 'crouch': return once(A.crouch, f.st / 6);
    case 'dash': return once(A.dash, f.st / DASH.ticks);
    case 'run': return loop(A['walk-f'], t * 2);
    case 'charge': return loop(A.idle, t * 3);
    case 'backdash': return once(A.backdash, f.st / BACKDASH.ticks);
    case 'sidestep': return once(A.sidestep, f.st / SIDESTEP.ticks);
    case 'jump': return once(A.jump, f.st / JUMP.ticks);
    case 'attack': return attackFrame(A[f.move.anim], f.move, f.st);
    case 'throwing': {
      const m = battle.grab ? battle.grab.m : null;
      const anim = A[m ? m.anim : 'throw'] || A.throw;
      return once(anim, f.st / ((m && m.throwTicks) || 40));
    }
    case 'thrown': return once(A.thrown, f.st / 20);
    case 'blockstun': return once(f.blockLow ? A['block-low'] : A.block, f.st / 6);
    case 'hitstun': {
      const anim = f.hitLevel === 'H' ? A['hit-high'] : A['hit-mid'];
      return once(anim, f.st / 10);
    }
    case 'air': {
      // rising half of the art while going up, falling half on the way down
      const n = A.launch.frames;
      const half = Math.max(1, Math.floor(n / 2));
      const i = f.vy > 0 ? Math.min(half - 1, Math.floor(f.st / 6)) : half + Math.min(n - half - 2, Math.floor(-f.vy * 1.2));
      return { anim: A.launch, i: clamp(i, 0, n - 1) };
    }
    case 'down': return { anim: A.ko, i: A.ko.frames - 1 };      // lying on the floor (not the mid-air tumble)
    case 'getup': return once(A.getup, f.st / GETUP_TICKS);
    case 'ko': return f.st < 40 && !f.koLying ? once(A.ko, f.st / 40) : { anim: A.ko, i: A.ko.frames - 1 };   // landed from the air: already lying
    default: return loop(A.idle, t);
  }
}
