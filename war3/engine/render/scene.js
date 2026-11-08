// Pixi scene: arena, fighters, impact FX, debug boxes.
// RULE (Lior): the camera never shakes, zooms or flashes. It only slides to
// keep the fighters' midpoint centred. All impact feedback lives on sprites.
import { Application, Assets, Container, Graphics, Sprite } from '../vendor/pixi.min.mjs';
import { frameFor } from './animmap.js';
import { STAND_HURT_TOP } from '../sim/constants.js';

// default frame geometry (ANIM-SPEC); a fighter's manifest can override it (frameW/frameH/feetY)
const FRAME_H = 1024;
const FEET_Y = 972;
const FRAME_PX_PER_CM = 900 / 190;    // ANIM-SPEC §4
const CM_PER_SCREEN_H = 330;          // fixed camera: 330 cm of world fit the screen height

function hex(c) { return parseInt(String(c).replace('#', ''), 16); }

export class Scene {
  async init(el) {
    this.app = new Application();
    await this.app.init({
      resizeTo: el, background: 0x120b07, antialias: true,
      resolution: Math.min(2, window.devicePixelRatio || 1), autoDensity: true,
    });
    el.appendChild(this.app.canvas);
    const s = this.app.stage;
    this.bg = new Graphics();
    this.crowd = new Graphics();
    this.lights = new Graphics();
    this.floor = new Graphics();
    this.shadows = new Graphics();
    this.fighterLayer = new Container();
    this.fx = new Graphics();
    this.debug = new Graphics();
    s.addChild(this.bg, this.lights, this.crowd, this.floor, this.shadows, this.fighterLayer, this.fx, this.debug);
    this.camX = 0;
    this.camZ = 0;
    this.camY = 0;
    this.sparks = [];
    this.showBoxes = false;
    this.tex = {};
    this.crowdSeed = [...Array(260)].map((_, i) => {
      const r = Math.sin(i * 91.7) * 43758.5453;
      return r - Math.floor(r);
    });
  }

  // ---- assets ----------------------------------------------------------------
  async loadFighter(def, manifest, base, onProgress) {
    if (this.tex[def.id]) return;
    const urls = [];
    const map = {};
    for (const name of Object.keys(def.anims)) {
      map[name] = [];
      for (let i = 1; i <= def.anims[name].frames; i++) {
        const u = `${base}/${def.id}/${name}/F${String(i).padStart(2, '0')}.webp`;
        urls.push(u);
        map[name].push(u);
      }
    }
    const loaded = await Assets.load(urls, onProgress);
    const t = {};
    for (const [name, list] of Object.entries(map)) t[name] = list.map((u) => loaded[u]);
    const m = manifest || {};
    this.tex[def.id] = { frames: t, scale: m.assetScale || 1, anchorY: (m.feetY || FEET_Y) / (m.frameH || FRAME_H) };
  }

  setupFighters(battle) {
    this.fighterLayer.removeChildren();
    this.views = battle.fighters.map((f) => {
      const c = new Container();
      const glow = new Sprite();
      const ay = this.tex[f.def.id] ? this.tex[f.def.id].anchorY : FEET_Y / FRAME_H;
      glow.anchor.set(0.5, ay);
      glow.tint = hex(f.def.color);
      glow.blendMode = 'add';
      glow.alpha = 0;
      const body = new Sprite();
      body.anchor.set(0.5, ay);
      c.addChild(glow, body);
      this.fighterLayer.addChild(c);
      return { c, glow, body, color: hex(f.def.color) };
    });
    this.camX = (battle.fighters[0].x + battle.fighters[1].x) / 2;
    this.camZ = 0;
    this.camY = 0;
    this.sparks = [];
  }

  // ---- per frame -------------------------------------------------------------
  draw(battle) {
    // smoothing per real time, not per rendered frame: a 30 fps phone follows as fast as 60 fps
    const nowT = performance.now();
    const dt = Math.min(100, this.lastDraw ? nowT - this.lastDraw : 16.7);
    this.lastDraw = nowT;
    const ease = (k) => 1 - Math.pow(1 - k, dt / 16.7);
    const W = this.app.screen.width;
    const H = this.app.screen.height;
    const ppc = H / CM_PER_SCREEN_H;
    const [a, b] = battle.fighters;
    const target = (a.x + b.x) / 2;
    this.camX += (target - this.camX) * ease(0.18);
    // depth camera: follows the pair's depth midpoint, so a sidestep reads as the view turning
    // around the two fighters (one goes into the background, the other comes forward a little)
    // and after the step they simply stand on the new axis — nobody slides back down the screen.
    this.camZ += ((a.z + b.z) / 2 - this.camZ) * ease(0.2);
    // vertical follow: a juggled fighter stays in frame (a slide like camX — never a zoom/shake)
    const topCm = Math.max(a.y, b.y) + 195;
    const wantY = Math.max(0, Math.min(35, topCm - 270));   // capped: the grounded fighter's feet stay on screen
    this.camY += (wantY - this.camY) * ease(0.12);
    const groundY = H * 0.86 + this.camY * ppc;
    const sx = (x) => W / 2 + (x - this.camX) * ppc;
    // depth: z < 0 = into the background = higher on screen and a little smaller (perspective, not a zoom)
    const depth = (z) => 1 + (z - this.camZ) * 0.0012;
    const sy = (y, z) => groundY + (z - this.camZ) * 0.55 * ppc - y * ppc * depth(z);
    this.view = { W, H, ppc, groundY, sx, sy, depth };

    this.drawStage(W, H, ppc, groundY, battle.tick);

    // fighters: the one nearer the camera (higher z) on top; attacker on top on ties
    const order = [0, 1].sort((i, j) => (battle.fighters[i].z - battle.fighters[j].z)
      || ((battle.fighters[i].state === 'attack') - (battle.fighters[j].state === 'attack')));
    this.shadows.clear();
    order.forEach((idx, k) => {
      const f = battle.fighters[idx];
      const v = this.views[idx];
      this.fighterLayer.setChildIndex(v.c, k);
      const { anim, i } = frameFor(f, battle);
      const pack = this.tex[f.def.id];
      const tex = pack.frames[anim.name][i];
      v.body.texture = tex;
      v.glow.texture = tex;
      const d = depth(f.z);
      const s = (ppc / (FRAME_PX_PER_CM * pack.scale)) * d;
      // RULE (Lior 20.10): never distort a fighter — one uniform scale, the art decides the pose
      v.body.scale.set(s * f.facing, s);
      v.glow.scale.set(s * f.facing * 1.035, s * 1.02);
      let x = sx(f.x);
      if (battle.hitstop > 0 && battle.shake === idx) x += (battle.tick % 2 ? 4 : -4);
      v.c.position.set(x, sy(f.y, f.z));
      // signature-colour aura: rage ready, or the low-HP rage state
      const low = f.hp / f.maxHp < 0.25 && f.hp > 0;
      const rageReady = f.rage >= 1 && !f.rageUsed;
      const charging = f.state === 'charge' || f.charged > 0;   // T3 Super Charge aura
      v.glow.alpha = charging ? 0.45 + 0.2 * Math.sin(battle.tick / 2) : (low || rageReady) ? 0.28 + 0.14 * Math.sin(battle.tick / 6) : 0;
      // ground shadow (engine-drawn, never in the art)
      const shY = sy(0, f.z);
      const shA = Math.max(0.12, 0.45 - f.y / 300);
      this.shadows.ellipse(x, shY, 48 * ppc * d * 0.9, 9 * ppc * d).fill({ color: 0x000000, alpha: shA });
    });

    this.drawSparks(battle);
    this.drawBoxes(battle);
  }

  // a = one entry of data/arenas.json (placeholder palettes until Codex's stages land)
  setArena(a) {
    const c = (k, d) => hex(a && a[k] ? a[k] : d);
    this.arena = {
      sky0: c('sky', '#0d0805'), sky1: a && a.sky ? hex(a.sky[1]) : 0x3a2418,
      light: c('light', '#f0a24a'), lamp: c('lamp', '#ffe0b0'), crowd: c('crowd', '#1c120b'),
      floor: c('floor', '#4a3424'), seam: c('seam', '#2a1c12'), pool: c('pool', '#f0a24a'),
      flash: a ? a.flash !== false : true, string: !!(a && a.string),
    };
    if (a && a.sky) this.arena.sky0 = hex(a.sky[0]);
  }

  drawStage(W, H, ppc, groundY, tick) {
    // Placeholder arena until the real stages land (BRIEF 02).
    if (!this.arena) this.setArena(null);
    const A = this.arena;
    const horizon = H * 0.58 + (groundY - H * 0.86);   // the whole stage slides with the vertical follow
    const bg = this.bg.clear();
    const bands = 14;
    for (let i = 0; i < bands; i++) {
      const t = i / (bands - 1);
      const c = lerpColor(A.sky0, A.sky1, t);
      bg.rect(0, (horizon * i) / bands, W, horizon / bands + 1).fill(c);
    }
    // tungsten work-lights + their shafts (parallax 0.15)
    const L = this.lights.clear();
    // T3: after a sidestep the view turns around the pair — the arena swings sideways (layers by distance)
    const turn = this.camZ * 2.2;        // cm of sideways swing at the floor line per cm of axis depth
    const off = -(this.camX + turn * 0.4) * ppc * 0.15;
    for (let k = -3; k <= 3; k++) {
      const lx = W / 2 + k * W * 0.28 + off;
      const ly = H * 0.06;
      L.poly([lx - 6, ly, lx + 6, ly, lx + 110, horizon + 40, lx - 110, horizon + 40]).fill({ color: A.light, alpha: 0.05 });
      L.circle(lx, ly, 26).fill({ color: A.light, alpha: 0.12 });
      L.circle(lx, ly, 9).fill({ color: A.lamp, alpha: 0.9 });
    }
    if (A.string) {
      // festoon string lights across the yard (parallax 0.2)
      const so = -(this.camX + turn * 0.5) * ppc * 0.2;
      for (let row = 0; row < 2; row++) {
        const y0 = H * (0.16 + row * 0.1);
        for (let i = -40; i <= 40; i++) {
          const x = W / 2 + i * 26 + so * (1 + row * 0.3);
          if (x < -10 || x > W + 10) continue;
          const sag = Math.abs(Math.sin((i * Math.PI) / 9)) * 18;
          L.circle(x, y0 + sag, 2.6).fill({ color: A.lamp, alpha: 0.85 });
        }
      }
    }
    // crowd silhouettes (parallax 0.3) with the odd camera flash
    const C = this.crowd.clear();
    const coff = -(this.camX + turn * 0.7) * ppc * 0.3;
    const span = W * 2.2;
    for (let n = 0; n < this.crowdSeed.length; n++) {
      const r = this.crowdSeed[n];
      const row = n % 4;
      let cx = ((n * 37.3 + r * 50) % span) - span / 2 + W / 2 + coff * (1 + row * 0.08);
      cx = ((cx % span) + span) % span - (span - W) / 2;
      const cy = horizon - 14 - row * H * 0.045 - r * 6;
      C.ellipse(cx, cy, 7 + r * 3, 9 + r * 3).fill({ color: A.crowd, alpha: 0.95 });
      if (A.flash && (tick + n * 13) % 211 === 0) C.circle(cx, cy - 4, 5).fill({ color: 0xffffff, alpha: 0.9 });
    }
    // floor: worn canvas with perspective seams that scroll 1:1 with the camera
    const F = this.floor.clear();
    F.rect(0, horizon, W, H - horizon).fill(A.floor);
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const y = horizon + (H - horizon) * t * t;
      F.rect(0, y, W, 1.5).fill({ color: A.seam, alpha: 0.6 });
    }
    const spacing = 120 * ppc;
    const vx = W / 2;
    const fx = this.camX + turn;
    const start = Math.floor((fx * ppc - W) / spacing) - 2;
    for (let k = start; k < start + Math.ceil((2 * W) / spacing) + 6; k++) {
      const xb = W / 2 + k * spacing - fx * ppc;
      const xt = vx + (xb - vx) * 0.25;
      F.moveTo(xt, horizon).lineTo(xb, H).stroke({ width: 1.5, color: A.seam, alpha: 0.55 });
    }
    // warm amber pool where the fighters stand
    F.ellipse(W / 2, groundY, W * 0.42, (H - horizon) * 0.38).fill({ color: A.pool, alpha: 0.07 });
  }

  // ---- impact FX ------------------------------------------------------------
  onEvent(e, battle) {
    if (e.type === 'hit' || e.type === 'block') {
      const by = battle.fighters[e.by ?? 1 - e.side];
      this.sparks.push({
        x: e.x, y: e.y, z: e.z || 0, t: 0, kind: e.type,
        life: e.type === 'block' ? 10 : e.heavy || e.counter ? 18 : 12,
        size: e.type === 'block' ? 0.7 : e.heavy || e.counter ? 1.6 : 1,
        color: e.counter ? 0xfff1a8 : e.type === 'block' ? 0xbfe3ff : hex(by.def.color),
        seed: battle.tick,
      });
    } else if (e.type === 'land') {
      this.sparks.push({ x: e.x, y: 0, z: 0, t: 0, kind: 'dust', life: 16, size: 1, color: 0xc9a27a, seed: battle.tick });
    }
  }

  drawSparks(battle) {
    const g = this.fx.clear();
    const { sx, sy, ppc } = this.view;
    const frozen = battle.hitstop > 0 || battle.cinematic;
    for (const p of this.sparks) {
      if (!frozen || p.t < 3) p.t++;
      const k = p.t / p.life;
      const x = sx(p.x);
      const y = sy(p.y, p.z);
      const R = (p.kind === 'dust' ? 40 : 26) * ppc * p.size;
      if (p.kind === 'dust') {
        for (let i = 0; i < 6; i++) {
          const dx = (i - 2.5) * R * 0.4 * (0.6 + k);
          g.circle(x + dx, y - R * 0.2 * k, R * 0.25 * (1 - k * 0.5)).fill({ color: p.color, alpha: 0.35 * (1 - k) });
        }
        continue;
      }
      const rays = p.kind === 'block' ? 6 : 10;
      for (let i = 0; i < rays; i++) {
        const ang = (i / rays) * Math.PI * 2 + (p.seed % 7) * 0.3;
        const r0 = R * (0.2 + k * 0.6);
        const r1 = R * (0.6 + k * 1.1) * (i % 2 ? 0.65 : 1);
        g.moveTo(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0)
          .lineTo(x + Math.cos(ang) * r1, y + Math.sin(ang) * r1)
          .stroke({ width: (p.kind === 'block' ? 2 : 4) * (1 - k) + 1, color: p.color, alpha: 1 - k });
      }
      g.circle(x, y, R * 0.35 * (1 - k)).fill({ color: 0xffffff, alpha: 0.9 * (1 - k) });
      if (p.kind === 'block') g.circle(x, y, R * (0.5 + k)).stroke({ width: 2, color: p.color, alpha: 0.8 * (1 - k) });
    }
    this.sparks = this.sparks.filter((p) => p.t < p.life);
  }

  drawBoxes(battle) {
    const g = this.debug.clear();
    if (!this.showBoxes) return;
    const { sx, sy } = this.view;
    for (const f of battle.fighters) {
      const top = f.hurtTop();
      g.rect(sx(f.x - f.halfW), sy(f.y + top, f.z), sx(f.x + f.halfW) - sx(f.x - f.halfW), sy(f.y, f.z) - sy(f.y + top, f.z))
        .stroke({ width: 2, color: 0x30ff60, alpha: 0.8 });
      const m = f.move;
      if (f.state === 'attack' && m && f.st >= m.startup && f.st < m.startup + m.active && m.level !== 'T') {
        const x0 = f.x + f.facing * m.hitbox.x[0];
        const x1 = f.x + f.facing * m.hitbox.x[1];
        g.rect(Math.min(sx(x0), sx(x1)), sy(f.y + m.hitbox.y[1], f.z), Math.abs(sx(x1) - sx(x0)), sy(f.y + m.hitbox.y[0], f.z) - sy(f.y + m.hitbox.y[1], f.z))
          .fill({ color: 0xff2040, alpha: 0.35 });
      }
    }
    g.rect(0, sy(STAND_HURT_TOP, 0), 6, 2).fill(0xffffff);
  }
}

function lerpColor(a, b, t) {
  const ar = a >> 16; const ag = (a >> 8) & 255; const ab = a & 255;
  const br = b >> 16; const bg = (b >> 8) & 255; const bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
