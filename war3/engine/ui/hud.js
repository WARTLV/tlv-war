// DOM HUD over the canvas: health, rage, timer, round dots, centre callouts.
import { TPS } from '../sim/constants.js';

export class Hud {
  constructor(el) {
    this.el = el;
    el.innerHTML = `
      <div class="hud-top">
        ${[0, 1].map((p) => `
        <div class="hud-side p${p}">
          <div class="hud-name"></div>
          <div class="hud-bar"><div class="hud-trail"></div><div class="hud-hp"></div></div>
          <div class="hud-under"><div class="hud-rage"><div class="hud-rage-fill"></div></div><div class="hud-wins"></div></div>
          <div class="hud-team"></div>
        </div>`).join('<div class="hud-timer">60</div>')}
      </div>
      <div class="hud-call"></div>
      <div class="hud-ch p0"></div><div class="hud-ch p1"></div>`;
    this.sides = [0, 1].map((p) => {
      const s = el.querySelector(`.hud-side.p${p}`);
      return {
        name: s.querySelector('.hud-name'), hp: s.querySelector('.hud-hp'), trail: s.querySelector('.hud-trail'),
        rage: s.querySelector('.hud-rage-fill'), wins: s.querySelector('.hud-wins'), team: s.querySelector('.hud-team'),
        ch: el.querySelector(`.hud-ch.p${p}`), trailV: 1, lastHp: 1, holdTrail: 0,
      };
    });
    this.timer = el.querySelector('.hud-timer');
    this.call = el.querySelector('.hud-call');
    this.callT = 0;
  }

  setup(battle, tm = null) {
    this.roundsToWin = battle.roundsToWin;
    battle.fighters.forEach((f, i) => {
      const s = this.sides[i];
      // Team Battle: who is still waiting in line (current one highlighted, beaten ones struck out)
      s.team.innerHTML = tm && tm.teams[i].length > 1 ? tm.teams[i].map((d, k) =>
        `<span class="${k < tm.idx[i] ? 'out' : k === tm.idx[i] ? 'cur' : ''}" style="--c:${d.color}">${d.name}</span>`).join('') : '';
      // T3: in Team Battle the line-up replaces the round markers (1 round per bout)
      s.wins.style.display = tm && battle.roundsToWin === 1 ? 'none' : '';
      s.name.textContent = f.def.name;
      s.name.style.setProperty('--c', f.def.color);
      s.hp.style.setProperty('--c', f.def.color);
      s.trailV = s.lastHp = f.hp / f.maxHp;   // Team Battle: bar starts at the carried HP
    });
    this.call.textContent = '';
  }

  say(text, ms = 1200, cls = '') {
    this.call.textContent = text;
    this.call.className = `hud-call show ${cls}`;
    clearTimeout(this.callT);
    if (ms) this.callT = setTimeout(() => { this.call.className = 'hud-call'; }, ms);
  }

  onEvent(e, battle) {
    const name = (i) => battle.fighters[i].def.name;
    switch (e.type) {
      case 'round': this.say(e.final ? 'FINAL ROUND' : `ROUND ${e.round}`, 1300); break;
      case 'fight': this.say('FIGHT!', 700, 'fight'); break;
      case 'ko': this.say(e.winner < 0 ? 'DOUBLE K.O.' : e.perfect ? 'PERFECT' : 'K.O.', 2000, 'ko'); break;
      case 'time': this.say('TIME', 2000, 'ko'); break;
      case 'match': this.say(`${name(e.winner)} מנצח`, 0, 'win'); break;
      case 'rage': this.say('RAGE', 1600, 'rage'); break;
      case 'break': this.say('BREAK', 600); break;
      case 'hit':
        if (e.counter) this.flashCh(e.side, 'COUNTER!');
        break;
      case 'tech': this.flashCh(e.side, 'TECH'); break;
      default: break;
    }
  }

  flashCh(side, text) {
    const c = this.sides[side].ch;
    c.textContent = text;
    c.classList.remove('show');
    void c.offsetWidth;
    c.classList.add('show');
  }

  draw(battle) {
    battle.fighters.forEach((f, i) => {
      const s = this.sides[i];
      const v = f.hp / f.maxHp;
      s.hp.style.transform = `scaleX(${v})`;
      if (v < s.lastHp) s.holdTrail = 30;
      s.lastHp = v;
      if (s.holdTrail > 0) s.holdTrail--;
      else if (s.trailV > v) s.trailV = Math.max(v, s.trailV - 0.012);
      if (s.trailV < v) s.trailV = v;
      s.trail.style.transform = `scaleX(${s.trailV})`;
      s.hp.classList.toggle('low', v < 0.25);
      s.rage.style.transform = `scaleX(${f.rageUsed ? 0 : f.rage})`;
      s.rage.parentNode.classList.toggle('ready', f.rage >= 1 && !f.rageUsed);
      const dots = '●'.repeat(f.wins) + '○'.repeat(Math.max(0, this.roundsToWin - f.wins));
      if (s.wins.textContent !== dots) s.wins.textContent = dots;
    });
    const secs = battle.practice ? '∞' : String(Math.max(0, Math.ceil(battle.timeLeft / TPS)));
    if (this.timer.textContent !== secs) this.timer.textContent = secs;
  }
}
