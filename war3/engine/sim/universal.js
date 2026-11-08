// Universal moves every TEKKEN 3 character has, defined once here so the data files
// stay character-specific (docs/TEKKEN3-RESEARCH.md §5, §7, §8). Same shape as compiled moves.
import { parseCommand } from './input.js';

function mk(m) {
  return {
    hits: 1, tracking: 'linear', onHit: 2, onCH: 4, pushback: 30, reaction: 'stagger', hitbox: { x: [20, 95], y: [60, 160] },
    universal: true, ...m, chReaction: m.chReaction || m.reaction || 'stagger',
    total: m.startup + m.active - 1 + m.recovery,
  };
}

export const UNIVERSAL = {
  // wake-up (from the 'down' state)
  risingLow: mk({ id: 'risinglow', name: 'בעיטת קימה נמוכה', anim: 'low', level: 'L', startup: 14, active: 3, recovery: 24,
    damage: 10, hitbox: { x: [20, 100], y: [0, 50] }, reaction: 'knockdown', onBlock: -16 }),
  risingMid: mk({ id: 'risingmid', name: 'בעיטת קימה', anim: 'k4', level: 'M', startup: 16, active: 3, recovery: 26,
    damage: 12, hitbox: { x: [20, 100], y: [70, 140] }, reaction: 'knockdown', onBlock: -18 }),
  springKick: mk({ id: 'springkick', name: 'ספרינג קיק', anim: 'k4', level: 'M', startup: 18, active: 4, recovery: 26,
    damage: 20, hitbox: { x: [20, 110], y: [60, 150] }, reaction: 'knockdown', onBlock: -20, advance: 40 }),
  // running (3+ steps)
  runChop: mk({ id: 'runchop', name: 'צ׳ופ בריצה', anim: 'p2', level: 'M', startup: 12, active: 3, recovery: 22,
    damage: 18, hitbox: { x: [15, 100], y: [80, 160] }, reaction: 'knockdown', onBlock: 4, guardStun: 14 }),
  runSlide: mk({ id: 'runslide', name: 'החלקה', anim: 'low', level: 'L', startup: 12, active: 8, recovery: 28,
    damage: 14, hitbox: { x: [10, 110], y: [0, 40] }, reaction: 'knockdown', hitsDown: true, onBlock: -24, advance: 60 }),
  shoulder: mk({ id: 'shoulder', name: 'הסתערות כתף', anim: 'dash', level: 'U', startup: 1, active: 6, recovery: 30,
    damage: 15, hitbox: { x: [0, 70], y: [40, 170] }, reaction: 'knockdown', hitsDown: true, onBlock: 0 }),
};

export const CMD = {
  charge: parseCommand('1+2+3+4'),
  spring: parseCommand('b,b+3+4'),
};
