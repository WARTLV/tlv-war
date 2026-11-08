// Turns a command string ("df+2", "f,f+1", "ss") into per-tick RELATIVE input
// frames. Used by the CPU and by the touch "Easy" special button, so both go
// through exactly the same input pipeline as a human.
import { DIR } from './input.js';
import { BTN, SIMUL_WINDOW } from './constants.js';

const MIRROR = { 1: 3, 3: 1, 4: 6, 6: 4, 7: 9, 9: 7, 2: 2, 5: 5, 8: 8 };

export function expandMacro(cmd, hold = 5) {
  if (cmd === 'ss') return [{ dir: 8, btn: 0 }, { dir: 8, btn: 0 }, { dir: 5, btn: 0 }];
  if (cmd === 'ssout') return [{ dir: 2, btn: 0 }, { dir: 2, btn: 0 }, { dir: 5, btn: 0 }];
  const parts = cmd.split(',');
  const last = parts.pop().split('+');
  const out = [];
  let prev = 5;
  for (const p of parts) {
    const d = DIR[p];
    if (d === prev) out.push({ dir: 5, btn: 0 });
    out.push({ dir: d, btn: 0 }, { dir: d, btn: 0 });
    prev = d;
  }
  let dir = hold;
  let btn = 0;
  for (const t of last) {
    if (t in DIR) dir = DIR[t];
    else if (BTN[t]) btn |= BTN[t];
  }
  if (!btn) { // direction-only macro (dash): repeat the dir as a tap
    if (dir === prev) out.push({ dir: 5, btn: 0 });
    out.push({ dir, btn: 0 }, { dir, btn: 0 }, { dir: 5, btn: 0 });
    return out;
  }
  // "f,f+1": the final f must be a fresh direction event after the sequence f
  if (dir === prev && parts.length && dir !== 5) out.push({ dir: 5, btn: 0 });
  for (let i = 0; i < 3; i++) out.push({ dir, btn });
  // keep the move's direction until the press has ripened, so the held stick can't replace it
  for (let i = 0; i < SIMUL_WINDOW; i++) out.push({ dir, btn: 0 });
  out.push({ dir: hold, btn: 0 });
  return out;
}

export function toScreen(frame, facing) {
  return facing === 1 ? frame : { dir: MIRROR[frame.dir], btn: frame.btn };
}
