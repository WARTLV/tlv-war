// WAR TLV 3 — simulation constants. Units: 1 = 1 cm, time = ticks (60/s).
// Every value is a tuning starting point (GDD §4); change here, not inline.

export const TPS = 60;

export const BTN = { 1: 1, 2: 2, 3: 4, 4: 8 };           // button number -> bit
export const BUFFER_BTN = 12;         // a press stays usable this many ticks (generous: easier on touch)
export const SIMUL_WINDOW = 4;        // presses up to N-1 ticks apart = together (two thumbs on glass land up to ~50 ms apart)
export const MOTION_WINDOW = 14;      // max gap between direction steps of a command
export const DOUBLE_TAP = 16;         // f,f / b,b (touch: a flick, back to centre, flick ~ 250 ms)
export const SIDESTEP_TAP = 10;       // u/d released within N ticks = sidestep, else jump/crouch (T7: 8; touch flicks are slower)
export const WS_WINDOW = 10;          // while-standing window after leaving crouch

export const PUSH_RADIUS = 32;        // body half-width for push collision
export const MAX_SEPARATION = 470;   // must stay inside the fixed camera view (no zoom)
export const Z_LINEAR_MISS = 40;      // |dz| above this: linear moves whiff
export const Z_RETURN = 0.995;         // per-tick decay of the pair's depth midpoint back to the stage line
export const AXIS_REALIGN = 0.8;      // per-tick shrink of the depth gap between the fighters after a step:
                                      // both meet on a new axis (T3's camera re-aligns) — nobody slides back alone

export const DASH = { ticks: 10, dist: 80 };
export const BACKDASH = { ticks: 18, dist: 95 };
export const SIDESTEP = { ticks: 14, depth: 90 };
export const JUMP = { ticks: 38, height: 75, vx: 2.6 };
export const CROUCH_HURT_TOP = 110;
export const STAND_HURT_TOP = 180;
export const DOWN_HURT_TOP = 30;

export const GRAVITY = 0.42;          // juggle gravity (cm/tick²), grows per hit
export const JUGGLE_GRAVITY_STEP = 0.05;
export const JUGGLE_SCALE = [1, 0.8, 0.5];   // T3: 1st hit 100%, 2nd 80%, 3rd+ 50% (TEKKEN3-RESEARCH §combat)
export const DOWN_TICKS = 150;       // T3 lets you stay down; this is only an anti-stall auto get-up
export const TECH_WINDOW = 8;
export const GETUP_TICKS = 22;
export const GETUP_INVULN = 14;
export const DOWN_HIT_SCALE = 0.5;

export const THROW_BREAK_WINDOW = 14;
export const THROW_RANGE = 85;

export const HITSTOP = { light: 4, medium: 6, heavy: 9, rage: 14 };
export const CH_MAJOR = 1.5;          // T3: hit during the opponent's startup
export const CH_MINOR = 1.2;          // T3: hit during the opponent's active/recovery
export const LOW_HP_RAGE = 0.25;      // below this HP fraction: +10% damage
export const LOW_HP_DMG = 1.1;
export const RAGE_FILL = 0.6;         // meter is full after losing this fraction of HP
export const RAGE_CINEMATIC_TICKS = 150;

export const ROUND_TICKS = 40 * TPS;   // T3 default round time (options: 20/30/40/50/60/∞)
export const ROUNDS_TO_WIN = 2;       // best of 3 (options: fight count 1–5)
// T3 HP by mode, relative to VS 140 (our fighters keep their canon HP × this scale)
export const MODE_HP_SCALE = { arcade: 130 / 140, vs: 1, team: 170 / 140, survival: 1, timeattack: 130 / 140 };
export const TEAM_WIN_BONUS = 15 / 170;   // T3 Team Battle: winner gets +15 of 170
export const SURVIVAL_RESTORE = 0.15;     // T3 Survival: ~15% of energy back after each win
export const INTRO_TICKS = 100;
export const ROUND_END_TICKS = 150;
