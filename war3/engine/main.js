// WAR TLV 3 — boot, menus, sessions (VS / Team Battle / Practice), fixed-step loop.
// All visuals here are TECHNICAL PLACEHOLDERS — final UI art is Codex's (BRIEF 05).
import { BUILD } from './version.js';
import { compileFighter } from './sim/moves.js';
import { Battle } from './sim/battle.js';
import { TeamMatch, ArcadeRun, SurvivalRun } from './sim/team.js';
import { CPU } from './sim/ai.js';
import { expandMacro, toScreen } from './sim/macro.js';
import { TPS, MODE_HP_SCALE } from './sim/constants.js';
import { Scene } from './render/scene.js';
import { Hud } from './ui/hud.js';
import { buildCommandList, fullInput } from './ui/commandlist.js';
import { Controls, mountTouch } from './platform/controls.js';
import { playEvent, unlockAudio } from './platform/audio.js';
import { playMusic, duckMusic, setMusicEnabled } from './platform/music.js';

const $ = (s) => document.querySelector(s);
const v = (u) => `${u}?v=${BUILD}`;
const STEP = 1000 / TPS;
// TEKKEN 3 mode list (docs/TEKKEN3-RESEARCH.md §2)
const MODES = {
  arcade: { label: 'ARCADE', team: false, cpu: true, timer: 20 },
  vs: { label: 'נגד המחשב · VS', team: false, cpu: true },
  '2p': { label: 'שני שחקנים · VS', team: false },
  team: { label: 'TEAM BATTLE', team: true, cpu: true },
  team2p: { label: 'שני שחקנים · TEAM BATTLE', team: true },
  survival: { label: 'SURVIVAL', team: false, cpu: true },
  practice: { label: 'PRACTICE', team: false },
  demo: { label: 'הדגמה', team: false, cpu: true, hidden: true },
};
const DIFF = { 1: ['קל', 2], 2: ['בינוני', 3], 3: ['קשה', 5] };          // T3: Easy / Medium / Hard → CPU level
const TIMES = [20, 30, 40, 50, 60, 0];                                    // 0 = ∞ · T3 default 40
const ARCADE_BOSSES = { subBoss: 'bigcom', boss: 'boxman', alt: 'referee' };  // GDD §5

const game = {
  roster: [], defs: {}, manifests: {}, raw: {},
  mode: 'arcade', opts: loadOpts(),
  sel: null, session: null, battle: null,
  cpus: [null, null], macros: [[], []], paused: false, running: false,
  errors: [], eventLog: [],
};
window.__wt3 = game;

function loadOpts() {
  const d = { diff: 2, rounds: 2, time: 40, hitstop: true, music: true, haptics: true, pad: 'M' };
  try { return { ...d, ...JSON.parse(localStorage.getItem('wt3.opts') || '{}') }; } catch { return d; }
}
function saveOpts() { try { localStorage.setItem('wt3.opts', JSON.stringify(game.opts)); } catch { /* private mode */ } }
const cpuLevel = () => DIFF[game.opts.diff][1];
const roundTicks = () => (game.opts.time ? game.opts.time * TPS : 99 * 60 * TPS);

// Hit-stop (freeze on impact) is a Tekken staple but Lior banned screen motion — setting until he decides
function hitstopOn() { return game.opts.hitstop !== false; }

const playable = () => game.roster.filter((r) => r.playable).map((r) => r.id);
const rosterOf = (id) => game.roster.find((r) => r.id === id);

async function loadData(id) {
  if (game.defs[id]) return game.defs[id];
  const [raw, manifest] = await Promise.all([
    fetch(v(`data/fighters/${id}.json`)).then((r) => r.json()),
    fetch(v(`assets/fighters/${id}/manifest.json`)).then((r) => r.json()),
  ]);
  game.raw[id] = raw;
  game.manifests[id] = manifest;
  game.defs[id] = compileFighter(raw, manifest);
  return game.defs[id];
}

function show(id) {
  const il = document.getElementById('inlog');
  if (il && (!game.session || game.session.mode !== 'practice' || id)) il.style.display = 'none';
  for (const o of document.querySelectorAll('.overlay')) o.classList.toggle('show', o.id === id);
  $('#hud').style.visibility = [null, 'pause', 'cmdlist'].includes(id) ? 'visible' : 'hidden';
  $('#touch').style.visibility = id ? 'hidden' : 'visible';
}

// ---------------------------------------------------------------- mode menu + options
function buildModeMenu() {
  game.running = false;
  duckMusic(false);
  setMusicEnabled(game.opts.music !== false);
  playMusic('main');
  const o = game.opts;
  const opt = (key, val, label) => `<button data-o="${key}:${val}" class="lv ${o[key] === val ? 'on' : ''}">${label}</button>`;
  $('#menu').innerHTML = `
    <div class="menu-box">
      <h1>WAR TLV <b>3</b></h1>
      <div class="sub">אב-טיפוס · ארט זמני (מהתנוחות הקיימות)</div>
      <div class="col modes">${Object.entries(MODES).filter(([, m]) => !m.hidden)
        .map(([k, m]) => `<button data-mode="${k}" class="big">${m.label}</button>`).join('')}</div>
      <div class="row"><span class="lbl">קושי</span>${Object.entries(DIFF).map(([k, [n]]) => opt('diff', +k, n)).join('')}</div>
      <div class="row"><span class="lbl">סיבובים לניצחון</span>${[1, 2, 3, 4, 5].map((n) => opt('rounds', n, n)).join('')}</div>
      <div class="row"><span class="lbl">זמן סיבוב</span>${TIMES.map((t) => opt('time', t, t || '∞')).join('')}</div>
      <div class="row">${opt('hitstop', !o.hitstop, `עצירה רגעית בפגיעה: ${o.hitstop ? 'פועל' : 'כבוי'}`)}${opt('music', !o.music, `מוזיקה: ${o.music !== false ? 'פועלת' : 'כבויה'}`)}</div>
      ${document.body.classList.contains('touch') ? `<div class="row"><span class="lbl">כפתורים</span>${opt('pad', 'S', 'קטנים')}${opt('pad', 'M', 'רגילים')}${opt('pad', 'L', 'גדולים')}${opt('haptics', !o.haptics, `רטט: ${o.haptics ? 'פועל' : 'כבוי'}`)}</div>` : ''}
      <div class="keys">מקלדת: WASD תנועה · U I J K = 1 2 3 4 · O = RAGE · Esc = עצירה</div>
    </div>`;
  $('#menu').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.o) {
      const [k, val] = b.dataset.o.split(':');
      o[k] = val === 'true' ? true : val === 'false' ? false : isNaN(+val) ? val : +val;
      document.body.dataset.pad = o.pad;
      saveOpts();
      buildModeMenu();
      return;
    }
    if (b.dataset.mode) { game.mode = b.dataset.mode; game.sel = null; buildSelect(); }
  };
  show('menu');
}

// ---------------------------------------------------------------- select
// T3: choose team size first, then pick in order; members all different ("Selected!"); random fills.
function selectPlan() {
  const m = MODES[game.mode];
  const humanBoth = game.mode === '2p' || game.mode === 'team2p';
  const oppPicks = !['arcade', 'survival'].includes(game.mode);     // arcade/survival: opponents come from the run
  return { m, humanBoth, oppPicks };
}

function buildSelect() {
  const { m, humanBoth, oppPicks } = selectPlan();
  if (!game.sel || game.sel.mode !== game.mode) {
    game.sel = { mode: game.mode, size: [m.team ? 3 : 1, m.team ? 3 : oppPicks ? 1 : 0], picks: [[], []], hover: 'bigcom', msg: '' };
    startSelectTimer();
  }
  const s = game.sel;
  const full = (p) => s.picks[p].length >= s.size[p];
  const slots = (p) => [...Array(s.size[p])].map((_, i) => {
    const id = s.picks[p][i];
    const r = id && rosterOf(id);
    return `<div class="slot ${id ? 'on' : ''}" style="--c:${r ? r.color : '#444'}">${id ? `<img src="${v(`assets/portraits/${id}.webp`)}" alt=""><span>${i + 1}. ${r.name}</span>` : `<span>${i + 1}</span>`}</div>`;
  }).join('');
  const sizer = (p) => (m.team ? `<div class="sizer">${[1, 2, 3, 4].map((n) => `<button data-size="${p}:${n}" class="${s.size[p] === n ? 'on' : ''}">${n}</button>`).join('')}</div>` : '');
  const h = rosterOf(s.hover) || game.roster[0];
  const ready = full(0) && full(1);
  const oppLabel = humanBoth ? 'שחקן 2' : (game.mode === 'practice' ? 'יריב אימון' : 'המחשב');
  const side = (p, label) => `<div class="team p${p}"><div class="t-lbl">${label}</div>${sizer(p)}<div class="slots">${slots(p)}</div><button class="rnd" data-rnd="${p}">אקראי</button></div>`;
  const runNote = game.mode === 'arcade' ? 'יריבים אקראיים, ואז תת-בוס ובוס' : 'יריבים אקראיים עד שתפסיד';
  $('#menu').innerHTML = `
    <div class="select">
      <div class="sel-head"><button class="back">→ חזרה</button><b>${m.label}</b>
        <span class="turn">${s.msg || (ready ? 'מוכנים' : !full(0) ? 'שחקן 1 בוחר' : 'שחקן 2 בוחר')}</span>
        ${m.timer ? `<span class="sel-timer">${game.selTimer ?? m.timer}</span>` : ''}</div>
      <div class="sel-body">
        ${side(0, 'שחקן 1')}
        <div class="grid">${game.roster.map((r) => `<button class="cell ${r.playable ? '' : 'locked'} ${s.hover === r.id ? 'hover' : ''} ${s.picks.flat().includes(r.id) ? 'picked' : ''}" data-id="${r.id}" style="--c:${r.color}">
            <img src="${v(`assets/portraits/${r.id}.webp`)}" alt=""><span>${r.name}</span>${r.playable ? '' : '<em>בקרוב</em>'}</button>`).join('')}</div>
        ${s.size[1] ? side(1, oppLabel) : `<div class="team p1"><div class="t-lbl">${runNote}</div></div>`}
      </div>
      <div class="sel-info" style="--c:${h.color}"><b>${h.name}</b> <span>${h.roleEn || ''}</span> ${h.quotes[0] ? `<q>${h.quotes[0]}</q>` : ''}</div>
      <div class="sel-foot"><button class="clear">ניקוי</button><button class="go" ${ready ? '' : 'disabled'}>FIGHT</button></div>
    </div>`;
  $('#menu').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    s.msg = '';
    if (b.classList.contains('back')) { stopSelectTimer(); buildModeMenu(); return; }
    if (b.classList.contains('clear')) { s.picks = [[], []]; buildSelect(); return; }
    if (b.classList.contains('go')) { stopSelectTimer(); goFight(); return; }
    if (b.dataset.rnd) { randomTeam(+b.dataset.rnd); buildSelect(); return; }
    if (b.dataset.size) {
      const [p, n] = b.dataset.size.split(':').map(Number);
      s.size[p] = n;
      s.picks[p] = s.picks[p].slice(0, n);
      buildSelect();
      return;
    }
    if (b.dataset.id) {
      s.hover = b.dataset.id;
      const r = rosterOf(b.dataset.id);
      if (!r.playable) { s.msg = 'בקרוב — עוד אין לו ארט'; buildSelect(); return; }
      const p = !full(0) ? 0 : (!full(1) ? 1 : -1);
      if (p >= 0) {
        if (m.team && s.picks[p].includes(r.id)) s.msg = 'נבחר!';                         // T3: "Selected!"
        else s.picks[p].push(r.id);
      }
      if (full(0) && s.size[1] && !humanBoth && game.mode !== 'practice' && !s.picks[1].length) randomTeam(1);   // CPU team: random
      buildSelect();
    }
  };
  show('menu');
}

function randomTeam(p) {
  const s = game.sel;
  const pool = playable().slice();
  const out = [];
  while (out.length < s.size[p] && pool.length) out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  s.picks[p] = out;
  if (p === 0 && s.size[1] && !s.picks[1].length && !['2p', 'team2p', 'practice'].includes(game.mode)) randomTeam(1);
}

// T3 Arcade: 20-second select timer; on expiry the hovered fighter is chosen
function startSelectTimer() {
  stopSelectTimer();
  const t = MODES[game.mode].timer;
  if (!t) { game.selTimer = null; return; }
  game.selTimer = t;
  game.selTimerId = setInterval(() => {
    game.selTimer--;
    const el = document.querySelector('.sel-timer');
    if (el) el.textContent = game.selTimer;
    if (game.selTimer <= 0) {
      stopSelectTimer();
      const s = game.sel;
      if (!s.picks[0].length) s.picks[0] = [rosterOf(s.hover).playable ? s.hover : playable()[0]];
      startSession();
    }
  }, 1000);
}
function stopSelectTimer() { clearInterval(game.selTimerId); game.selTimerId = null; }

// ---------------------------------------------------------------- arena select
// VS / Team / Practice: pick the arena (or random). Arcade / Survival: the arena changes each stage.
function goFight() {
  if (['arcade', 'survival'].includes(game.mode)) { game.arenaPick = null; startSession(); return; }
  buildArenaSelect();
}

function buildArenaSelect() {
  const cards = game.arenas.map((a) => `<button class="arena" data-arena="${a.id}"
      style="--a0:${a.sky[0]};--a1:${a.sky[1]};--al:${a.light};--af:${a.floor}">
      <i class="sky"></i><i class="fl"></i><b>${a.name}</b><span>${a.sub}</span></button>`).join('');
  $('#arenasel').innerHTML = `<div class="menu-box arena-box">
      <h2>בחירת זירה</h2>
      <div class="arena-grid">${cards}<button class="arena rnd" data-arena="random"><b>אקראי</b><span>?</span></button></div>
      <div class="arena-note">זירות זמניות — הזירות האמיתיות בדרך מקודקס</div>
      <button class="back">→ חזרה לבחירת דמות</button></div>`;
  $('#arenasel').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('back')) { buildSelect(); return; }
    const id = b.dataset.arena;
    game.arenaPick = id === 'random' ? game.arenas[Math.floor(Math.random() * game.arenas.length)].id : id;
    startSession();
  };
  show('arenasel');
}

function arenaForBout() {
  const S = game.session;
  const list = game.arenas || [];
  if (!list.length) return null;
  if (game.arenaPick) return list.find((a) => a.id === game.arenaPick) || list[0];
  const stage = S.run && typeof S.run.stage === 'number' ? S.run.stage : S.run && S.run.wins ? S.run.wins : 0;
  return list[(stage + (S.arenaOffset || 0)) % list.length];
}

// ---------------------------------------------------------------- session
async function startSession(teams = null) {
  unlockAudio();
  const s = game.sel;
  const t = teams || [s.picks[0].slice(), s.picks[1].slice()];
  show('loading');
  const mode = game.mode;
  const needAll = mode === 'arcade' || mode === 'survival';
  const ids = [...new Set(needAll ? [...t[0], ...playable()] : [...t[0], ...t[1]])];
  const defs = {};
  for (const id of ids) defs[id] = await loadData(id);
  // RULE: every frame of every fighter in the session is loaded before the first FIGHT
  let done = 0;
  for (const id of ids) {
    await game.scene.loadFighter(defs[id], game.manifests[id], 'assets/fighters', (p) => {
      $('#loading .bar i').style.transform = `scaleX(${(done + p) / ids.length})`;
    });
    done++;
  }
  const seed = (Date.now() & 0xffff) || 1;
  const common = { hitstop: hitstopOn(), roundTicks: roundTicks() };
  let run = null;
  if (mode === 'arcade') {
    run = new ArcadeRun(defs[t[0][0]], playable().map((id) => defs[id]), {
      subBoss: defs[ARCADE_BOSSES.subBoss], boss: defs[ARCADE_BOSSES.boss], alt: defs[ARCADE_BOSSES.alt],
      seed, roundsToWin: game.opts.rounds, ...common,
    });
  } else if (mode === 'survival') {
    run = new SurvivalRun(defs[t[0][0]], playable().map((id) => defs[id]), { seed, ...common });
  } else if (mode !== 'practice') {
    const team = MODES[mode].team;
    run = new TeamMatch(t[0].map((id) => defs[id]), t[1].map((id) => defs[id]), {
      seed, ...common, roundsPerBout: team ? 1 : game.opts.rounds, hpScale: team ? MODE_HP_SCALE.team : MODE_HP_SCALE.vs,
    });
  }
  game.session = { mode, teams: t, run, defs, arenaOffset: seed % 5 };
  startBout();
}

function startBout() {
  const S = game.session;
  game.battle = S.run
    ? S.run.nextBattle()
    : new Battle(S.defs[S.teams[0][0]], S.defs[S.teams[1][0]], { seed: 9, practice: true, hitstop: hitstopOn() });
  const cpuSide1 = MODES[S.mode].cpu;
  game.cpus = [S.mode === 'demo' || game.autoP1 ? new CPU(0, 4) : null, cpuSide1 ? new CPU(1, cpuLevel()) : null];
  game.macros = [[], []];
  game.scene.setupFighters(game.battle);
  game.scene.setArena(arenaForBout());
  playMusic(game.battle.fighters[0].def.id);
  game.hud.setup(game.battle, S.run instanceof TeamMatch ? S.run : null);
  if (S.run instanceof ArcadeRun) game.hud.say(S.run.isBoss ? 'BOSS' : S.run.isSubBoss ? 'SUB-BOSS' : `STAGE ${S.run.stage + 1}`, 1100);
  game.paused = false;
  duckMusic(false);
  show(null);
  game.running = true;
}

function interlude(html, then, ms = 1700) {
  $('#result').innerHTML = `<div class="menu-box next">${html}</div>`;
  show('result');
  setTimeout(then, ms);
}

function onBoutEnd() {
  const S = game.session;
  if (!S.run) return;
  const run = S.run;
  setTimeout(() => {
    if (run instanceof TeamMatch) {
      const { winnerSide, matchOver } = run.finishBout(game.battle);
      if (matchOver) { showResult(); return; }
      const [a, b] = run.current();
      const team = MODES[S.mode].team;
      interlude(`<div class="sub">הבא בתור</div><h2><span style="color:${a.color}">${a.name}</span> <i>VS</i> <span style="color:${b.color}">${b.name}</span></h2>
        ${team ? `<div class="sub">${winnerSide === 0 ? 'שחקן 1' : 'היריב'} ממשיך עם החיים שנשארו +15</div>` : ''}`, startBout);
    } else if (run instanceof ArcadeRun) {
      const { won, cleared } = run.finishBout(game.battle);
      if (cleared) { showResult(); return; }
      if (won) { interlude(`<div class="sub">הבא</div><h2 style="color:${run.opponent.color}">${run.opponent.name}</h2>`, startBout); return; }
      // T3: unlimited continues, same stage
      // T3: unlimited continues, same stage; 10-second countdown, then GAME OVER
      $('#result').innerHTML = '<div class="menu-box"><h2 dir="ltr">CONTINUE?</h2><div class="cont-count">10</div><button class="cont">המשך</button><button class="tomenu">תפריט</button></div>';
      show('result');
      game.running = false;
      let left = 10;
      clearInterval(game.contTimer);
      game.contTimer = setInterval(() => {
        left--;
        const el = document.querySelector('#result .cont-count');
        if (el) el.textContent = left;
        if (left <= 0) {
          clearInterval(game.contTimer);
          $('#result').innerHTML = '<div class="menu-box"><h2 dir="ltr">GAME OVER</h2><button class="tomenu">תפריט</button></div>';
          $('#result .tomenu').onclick = buildModeMenu;
        }
      }, 1000);
      $('#result .cont').onclick = () => { clearInterval(game.contTimer); run.continueRun(); startBout(); };
      $('#result .tomenu').onclick = () => { clearInterval(game.contTimer); buildModeMenu(); };
    } else if (run instanceof SurvivalRun) {
      const { over } = run.finishBout(game.battle);
      if (over) { showResult(); return; }
      interlude(`<div class="sub">ניצחונות: ${run.wins}</div><h2 style="color:${run.opponent.color}">${run.opponent.name}</h2>`, startBout, 1300);
    }
  }, 1500);
}

function showResult() {
  const S = game.session;
  const run = S.run;
  let title = '';
  let body = '';
  if (run instanceof TeamMatch) {
    title = run.winner === 0 ? 'שחקן 1 מנצח' : (S.mode.endsWith('2p') ? 'שחקן 2 מנצח' : 'המחשב מנצח');
    body = `<ol class="log">${run.log.map((l) => `<li><b style="color:${rosterOf(l.winner).color}">${rosterOf(l.winner).name}</b> ניצח את ${rosterOf(l.loser).name}</li>`).join('')}</ol>`;
  } else if (run instanceof ArcadeRun) {
    title = `${run.player.name} — אלוף WAR TLV`;
    body = `<div class="sub">המשכים: ${run.continues}</div>`;
  } else if (run instanceof SurvivalRun) {
    title = run.wins >= 10 ? 'You are the greatest survivor' : 'You need more Practice';
    body = `<div class="sub">ניצחונות: ${run.wins}</div><ol class="log">${Object.entries(run.beaten).map(([id, n]) => `<li>${rosterOf(id).name} × ${n}</li>`).join('')}</ol>`;
  }
  $('#result').innerHTML = `<div class="menu-box"><h2>${title}</h2>${body}
    <button class="again">שוב</button><button class="tosel">בחירת לוחמים</button><button class="tomenu">תפריט</button></div>`;
  show('result');
  game.running = false;
  $('#result .again').onclick = () => startSession(S.teams);
  $('#result .tosel').onclick = () => { game.sel = null; buildSelect(); };
  $('#result .tomenu').onclick = buildModeMenu;
}

// ---------------------------------------------------------------- input
function special() {
  // Easy-mode SP button: the direction you hold picks which signature to perform
  const b = game.battle;
  if (!b) return;
  const f = b.fighters[0];
  if (!f.neutral) return;
  const d = f.input.dir;                       // relative: 6 = toward the opponent
  const by = (pred) => f.def.moves.find(pred);
  const sig1 = by((m) => m.anim === 'sig1');
  const sig2 = by((m) => m.anim === 'sig2');
  const cmdThrow = by((m) => m.level === 'T' && (m.cmd.seq.length || m.cmd.dir));
  // SP alone = signature 1 · SP+forward = signature 2 · SP+back = command throw ·
  // SP+down = launcher (starts a juggle) · SP+up = hop kick
  const want = [6, 9, 3].includes(d) ? sig2 : [4, 7, 1].includes(d) ? (cmdThrow || sig2)
    : d === 2 ? by((m) => m.id === 'launcher') : d === 8 ? by((m) => m.id === 'jumpk') : sig1;
  if (want) game.macros[0] = expandMacro((want || sig1).input);
}

// ---- Practice input history: what the game READ from player 1, and which move came out
const ARROW = { 1: '↙', 2: '↓', 3: '↘', 4: '←', 6: '→', 7: '↖', 8: '↑', 9: '↗' };
const inlog = { prevDir: 5, prevBtn: 0, items: [], lastMove: null, el: null };
function logInput(frame, f) {
  const fresh = frame.btn & ~inlog.prevBtn;
  const tokens = [];
  if (frame.dir !== inlog.prevDir && frame.dir !== 5) tokens.push(`<i class="ar">${ARROW[frame.dir]}</i>`);
  if (fresh) tokens.push(`<b>${[1, 2, 3, 4].filter((n) => fresh & (1 << (n - 1))).join('+')}</b>`);
  inlog.prevDir = frame.dir; inlog.prevBtn = frame.btn;
  const mv = f.state === 'attack' && f.move ? f.move : null;
  if (mv && mv !== inlog.lastMove) tokens.push(`<em>${mv.name}</em>`);
  inlog.lastMove = mv;
  if (!tokens.length) return;
  inlog.items.push(...tokens);
  if (inlog.items.length > 14) inlog.items.splice(0, inlog.items.length - 14);
  if (!inlog.el) inlog.el = Object.assign(document.body.appendChild(document.createElement('div')), { id: 'inlog' });
  inlog.el.innerHTML = inlog.items.join('');
  inlog.el.style.display = '';
}

function inputsFor(b) {
  const out = [];
  for (let p = 0; p < 2; p++) {
    const f = b.fighters[p];
    let frame;
    const cpu = game.cpus[p];
    if (cpu) {
      if (!game.macros[p].length) {
        const t = cpu.think(b);
        if (t.macro) game.macros[p] = expandMacro(t.macro, t.hold);
        frame = { dir: t.hold, btn: 0 };
      }
      if (game.macros[p].length) frame = game.macros[p].shift();
      frame = toScreen(frame, f.facing);
    } else if (p === 1 && game.session.mode === 'practice') {
      frame = toScreen({ dir: game.dummy || 5, btn: 0 }, f.facing);   // dummy settings are RELATIVE (4 = guard)
    } else {
      frame = game.controls.read(p);
      if (game.macros[p].length) {
        const m = toScreen(game.macros[p].shift(), f.facing);
        frame = { dir: m.dir, btn: frame.btn | m.btn };   // the SP move's own direction wins over the held stick
      }
    }
    out.push(frame);
  }
  game.controls.endTick();
  if (game.session && game.session.mode === 'practice') logInput(out[0], b.fighters[0]);
  return out;
}

function stepOnce() {
  const b = game.battle;
  b.step(inputsFor(b));
  for (const e of b.drainEvents()) {
    game.eventLog.push(`${e.type}${e.move ? ':' + e.move : ''}${e.dmg ? ' ' + e.dmg : ''}`);
    if (game.eventLog.length > 80) game.eventLog.shift();
    game.scene.onEvent(e, b);
    game.hud.onEvent(e, b);
    playEvent(e);
    if (game.opts.haptics && navigator.vibrate && (e.side === 0 || e.by === 0)) {
      // phone buzz on contact involving player 1: harder when it lands, a tick on block
      const ms = e.type === 'hit' ? (e.heavy ? 28 : 12) : e.type === 'block' ? 6 : e.type === 'ko' ? 60 : 0;
      if (ms) navigator.vibrate(ms);
    }
    if (e.type === 'rage') playCine(b.fighters[e.side].move);
    if (e.type === 'match') onBoutEnd();
  }
}

function playCine(move) {
  const el = $('#cine');
  if (!move || !move.cine) return;
  el.src = v(`assets/video/${move.cine}.mp4`);
  el.currentTime = 0;
  el.classList.add('show');
  el.play().catch(() => {});
  setTimeout(() => { el.pause(); el.classList.remove('show'); }, 2500);
}

// ---------------------------------------------------------------- pause + command list
function togglePause(force) {
  if (!game.running) return;
  game.paused = force ?? !game.paused;
  show(game.paused ? 'pause' : null);
  duckMusic(game.paused);
  const practice = game.session && game.session.mode === 'practice';
  for (const el of document.querySelectorAll('#pause .practice-only')) el.style.display = practice ? '' : 'none';
}

function openCommandList(side = 0) {
  const def = game.battle.fighters[side].def;
  $('#cmdlist .cl-body').innerHTML = buildCommandList(def, fullInput);
  show('cmdlist');
}

function showError(err) {
  game.errors.push(String((err && err.stack) || err));
  console.error(err);
  $('#error pre').textContent = String((err && err.message) || err);
  $('#error').classList.add('show');
}

// ---------------------------------------------------------------- loop
let acc = 0;
let last = 0;
const NODRAW = new URLSearchParams(location.search).has('nodraw');
// ?fps: frames-per-second readout for phone tests (also kept in window.__wt3.fps)
const FPS_EL = new URLSearchParams(location.search).has('fps')
  ? Object.assign(document.body.appendChild(document.createElement('div')), { id: 'fps' }) : null;
let fpsN = 0;
let fpsT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!last) last = now;
  acc += Math.min(250, now - last);
  last = now;
  fpsN++;
  if (now - fpsT >= 1000) {
    game.fps = Math.round((fpsN * 1000) / (now - fpsT));
    fpsN = 0; fpsT = now;
    if (FPS_EL) FPS_EL.textContent = `${game.fps} fps`;
  }
  if (!game.running || !game.battle) { if (game.controls) game.controls.flush(now); return; }
  try {
    if (!game.paused) {
      // tick k covers real time (t0 + k*STEP, t0 + (k+1)*STEP]: its input is the input of that moment
      const t0 = now - acc;
      let n = 0;
      while (acc >= STEP && n < 5) { game.controls.advanceTo(t0 + (n + 1) * STEP); stepOnce(); acc -= STEP; n++; }
      if (n === 5) { acc = 0; game.controls.advanceTo(now); }   // never spiral: drop time, but KEEP the presses (they fire next tick)
    } else { acc = 0; game.controls.flush(now); }
    if (!NODRAW) {   // ?nodraw: the test harness measures input logic without the GPU cost
      game.scene.draw(game.battle);
      game.hud.draw(game.battle);
    }
    if (game.touchUi) game.touchUi.setRage(game.battle.fighters[0].rage >= 1 && !game.battle.fighters[0].rageUsed);
    document.body.classList.toggle('offfight', game.battle.phase !== 'fight');   // dim the pad during calls / KO / win
  } catch (err) {
    game.paused = true;
    showError(err);
  }
}

async function boot() {
  try {
    game.controls = new Controls();
    game.scene = new Scene();
    await game.scene.init($('#stage'));
    if (NODRAW) game.scene.app.ticker.stop();   // test harness: no GPU frames at all
    game.hud = new Hud($('#hud'));
    game.roster = (await fetch(v('data/roster.json')).then((r) => r.json())).fighters;
    game.arenas = (await fetch(v('data/arenas.json')).then((r) => r.json())).arenas;
    const touch = matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');
    if (touch) {
      document.body.classList.add('touch');
      document.body.dataset.pad = game.opts.pad || 'M';
      game.touchUi = mountTouch($('#touch'), game.controls, special, () => togglePause());
    }
    game.controls.onKey = (code) => {
      if (code === 'Escape' || code === 'KeyP') {
        if ($('#cmdlist').classList.contains('show')) togglePause(true);
        else togglePause();
      }
      if (code === 'KeyH' && game.scene) game.scene.showBoxes = !game.scene.showBoxes;
    };
    $('#pause').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'resume') togglePause(false);
      if (a === 'cmd') openCommandList(0);
      if (a === 'boxes') { game.scene.showBoxes = !game.scene.showBoxes; b.classList.toggle('on', game.scene.showBoxes); }
      if (a === 'dummy') {
        const order = [5, 2, 1, 4, 8];
        const names = { 5: 'עומד', 2: 'כורע', 1: 'חוסם נמוך', 4: 'חוסם', 8: 'קופץ' };
        game.dummy = order[(order.indexOf(game.dummy || 5) + 1) % order.length];
        b.textContent = `דמה: ${names[game.dummy]}`;
      }
      if (a === 'menu') { game.paused = false; buildModeMenu(); }
    };
    $('#cmdlist').onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tab) {
        for (const t of document.querySelectorAll('#cmdlist .cl-tabs button')) t.classList.toggle('on', t === b);
        for (const p of document.querySelectorAll('#cmdlist .cl-pane')) p.classList.toggle('hide', p.dataset.pane !== b.dataset.tab);
      }
      if (b.classList.contains('cl-back')) togglePause(true);
    };
    $('#error button').onclick = () => { $('#error').classList.remove('show'); game.paused = false; };
    buildModeMenu();
    requestAnimationFrame(frame);
    const q = new URLSearchParams(location.search);
    if (q.has('autostart')) {           // automated screenshots: ?autostart&mode=team&p1=a,b&p2=c,d
      game.mode = q.get('mode') || 'vs';
      game.autoP1 = q.has('cpu0');
      buildSelect();
      const p1 = (q.get('p1') || 'bigcom').split(',');
      const p2 = (q.get('p2') || 'referee').split(',');
      game.arenaPick = q.get('arena') || null;
      startSession([p1, p2]);
    }
  } catch (err) {
    showError(err);
  }
}

window.addEventListener('error', (e) => showError(e.error || e.message));
boot();
