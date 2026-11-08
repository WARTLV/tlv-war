// Fighter data: compile + validate data/fighters/<id>.json.
// This is the ONLY place a move is defined — the engine never keeps a second
// list of move kinds. Anything malformed throws here, never silently no-ops.

import { parseCommand, commandWeight } from './input.js';

const LEVELS = ['H', 'M', 'L', 'T', 'U'];
const REACTIONS = ['none', 'stagger', 'knockdown', 'launch', 'crumple'];
const LEVEL_Y = { H: [130, 172], M: [75, 135], L: [0, 50], T: [60, 160], U: [60, 160] };

// Animations the engine itself plays outside of moves (ANIM-SPEC §2).
export const ENGINE_ANIMS = [
  'idle', 'walk-f', 'walk-b', 'crouch', 'sidestep', 'dash', 'backdash', 'jump',
  'thrown', 'block', 'block-low', 'hit-high', 'hit-mid', 'launch', 'getup', 'ko', 'win', 'intro',
];

// Frame counts from docs/ANIM-SPEC.md §2 — used when no art manifest is given (tests, new fighters).
export const SPEC_FRAMES = {
  idle: 8, 'walk-f': 8, 'walk-b': 8, crouch: 4, sidestep: 6, dash: 6, backdash: 6, jump: 8,
  p1: 6, p2: 6, k3: 7, k4: 8, low: 6, launcher: 8, sig1: 10, sig2: 10, throw: 12, thrown: 10,
  block: 3, 'block-low': 3, 'hit-high': 4, 'hit-mid': 4, launch: 10, getup: 8, ko: 8, win: 10,
  intro: 10, rage: 12,
};

export function compileFighter(raw, manifest = null) {
  const errors = [];
  const err = (m) => errors.push(`${raw.id}: ${m}`);
  if (!raw.id) throw new Error('fighter without id');
  const stats = { hp: 100, walk: 80, dmg: 1, hurtW: 50, ...raw.stats };

  const anims = {};
  for (const [name, a] of Object.entries(raw.anims || {})) {
    const frames = manifest ? manifest.anims[name] : a.frames || SPEC_FRAMES[name];
    if (!frames) { err(`anim "${name}" has no frames${manifest ? ' in manifest' : ''}`); continue; }
    anims[name] = { name, frames, fps: a.fps || 12, loop: !!a.loop, impact: a.impact ?? Math.round((frames - 1) * 0.35) };
  }
  for (const name of ENGINE_ANIMS) if (!anims[name]) err(`missing engine anim "${name}"`);

  const ids = new Set();
  const moves = [];
  for (const m of raw.moves || []) {
    if (!m.id) { err('move without id'); continue; }
    if (ids.has(m.id)) err(`duplicate move id "${m.id}"`);
    ids.add(m.id);
    let cmd = null;
    try { cmd = parseCommand(m.input); } catch (e) { err(e.message); continue; }
    if (!anims[m.anim]) err(`move "${m.id}" uses missing anim "${m.anim}"`);
    if (!LEVELS.includes(m.level)) err(`move "${m.id}" bad level "${m.level}"`);
    const reaction = m.reaction || 'stagger';
    if (!REACTIONS.includes(reaction)) err(`move "${m.id}" bad reaction "${reaction}"`);
    for (const k of ['startup', 'active', 'recovery', 'damage']) {
      if (!(m[k] >= 0)) err(`move "${m.id}" missing ${k}`);
    }
    const hb = m.hitbox || {};
    moves.push({
      ...m,
      cmd,
      weight: commandWeight(cmd),
      reaction,
      chReaction: m.chReaction || reaction,
      tracking: m.tracking || 'linear',
      onHit: m.onHit ?? 2,
      onBlock: m.onBlock ?? -2,
      onCH: m.onCH ?? m.onHit ?? 4,
      pushback: m.pushback ?? 25,
      hitbox: { x: hb.x || [10, 70], y: hb.y || LEVEL_Y[m.level] || [60, 160] },
      total: m.startup + m.active - 1 + m.recovery,
      hits: m.hits || 1,
      cancel: m.cancel || null,
    });
  }
  for (const m of moves) {
    if (m.cancel) for (const into of m.cancel.into) if (!ids.has(into)) err(`move "${m.id}" cancels into unknown "${into}"`);
  }
  if (errors.length) {
    const e = new Error(`fighter data invalid:\n  ${errors.join('\n  ')}`);
    e.errors = errors;
    throw e;
  }
  moves.sort((a, b) => b.weight - a.weight);
  return { id: raw.id, name: raw.name, nameEn: raw.nameEn, color: raw.color, stats, anims, moves, byId: Object.fromEntries(moves.map((m) => [m.id, m])) };
}
