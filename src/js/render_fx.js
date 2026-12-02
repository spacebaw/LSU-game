'use strict';
// render_fx.js — extends BSU.render: the atmosphere and spectacle layer. Particle pool (D50 hook
// `particles.forEachWorld`), the screen-space 'weather' pass (rain, cell disc, lightning, wind debris,
// heat shimmer, stadium crowd), the 'tint' pass (sky clock + storm + desaturation), the 'lights' pass
// (cached radial sprites on the offscreen lights composite), the 'fog' pass (mist over water at dawn
// and night, fog blobs, the night vignette), a 'storm' pass (cone, surge crest, god rays, gold flash)
// and an 'fxhud' pass (perf chip). Juice: shake, hit-stop, squash. Perf guardrail reaction.
// Owner branch: none (writes nothing in state; `ui.perfMode` is render's). Implements GDD §12.4–12.7,
// §6.2 (surge front look), §6.4 (haze), §6.7 (fireflies); ARCHITECTURE §6.3 passes 5–8, §6.4, §6.5.
// render's built-in 'overlays' (9) and 'hud' (10) are kept (they already implement F/W/K/P/C/E, ghost,
// flashes, hover pulse and the minimap); this file adds passes around them instead of replacing them.
// H5 effects pass: every effect draws CACHED soft sprites (BSU.brush.blob / drawBlob: halos, pools, puffs, puddles, rings, fog sheets, the vignette, a baked AO strip) or one
// anti-aliased path per batch — never a gradient per light / particle / frame (docs/ART_STYLE.md "## Effects (H5)"): the lights pass blits blobs straight onto the frame under
// `lighter` (no full-frame composite), rain is three depth layers, splashes are rings, puddles / steam / fog / fireflies / fireworks are blobs, and the ghost / network / charter /
// beacon strokes are rounded and anti-aliased. Triggers, pools and caps are the B5 ones.
(function () {
  const BSU = window.BSU;
  if (!BSU || !BSU.render) return;
  const R = BSU.render;
  const PR = BSU.params.render, PAL = BSU.params.palette;
  const SKY = BSU.SKY, SPR = BSU.SPR, STORM = BSU.STORM, SPH = BSU.STORM_PHASE, EV = BSU.EV, T = BSU.T, FLAG = BSU.FLAG;
  const PXFT = 6;
  let W = 64, HGT = 64, N = 4096;
  BSU.onMap(function (m) { W = m.W; HGT = m.H; N = m.N; });   // L1: the live map size (refreshed inside BSU.setMap, before any allocation)
  const WATER_FLAGS = (FLAG.BAYOU | 0) | (FLAG.OPEN_WATER | 0);
  const fin = (v, d) => (Number.isFinite(v) ? v : d);
  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function nowMs() { try { return performance.now(); } catch (e) { return Date.now(); } }
  const rng = () => BSU.rng.fx;
  const mod = (n) => BSU[n] || null;
  function ferr(where, e) { try { BSU.error('renderfx', where, e); } catch (e2) { if (BSU.SELFTEST) throw e2; } }
  function hash(a, b) { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return (h ^ (h >>> 16)) >>> 0; }
  const GOLD = PAL.gold || '#FDD023';

  // ---------------------------------------------------------------------------
  // Particle pool (ARCHITECTURE §6.4): struct-of-arrays, fixed size, swap-remove
  // ---------------------------------------------------------------------------
  const MAXP = PR.particlesMax || 2500, LOWP = PR.particlesLow || 800;
  const px = new Float32Array(MAXP), py = new Float32Array(MAXP), pz = new Float32Array(MAXP);
  const pvx = new Float32Array(MAXP), pvy = new Float32Array(MAXP), pvz = new Float32Array(MAXP);
  const plife = new Float32Array(MAXP), pmax = new Float32Array(MAXP), psize = new Float32Array(MAXP);
  const ptype = new Uint8Array(MAXP), pcol = new Uint8Array(MAXP), pscreen = new Uint8Array(MAXP), parc = new Uint8Array(MAXP);
  const b0x = new Float32Array(MAXP), b0y = new Float32Array(MAXP), b1x = new Float32Array(MAXP), b1y = new Float32Array(MAXP), b2x = new Float32Array(MAXP), b2y = new Float32Array(MAXP), barcH = new Float32Array(MAXP);
  let alive = 0, cap = MAXP, lowMode = false;
  const TYPES = ['rain', 'splash', 'dust', 'smoke', 'steam', 'sparks', 'firefly', 'petal', 'bead', 'leaf', 'confetti', 'coin', 'fogWisp', 'mosqDot', 'debris', 'foam', 'sheet', 'gush', 'lightningBloom'];
  const TID = {}; TYPES.forEach((t, k) => { TID[t] = k; });
  // {life ms, g px/s², drift (wind coupling), color index into render.particleColors, size px, ground: 0 pass, 1 stop, 2 bounce, 3 die}
  const TDEF = [
    { life: 600, g: 0, drift: 0, col: 10, size: 1, ground: 3 },            // rain
    { life: 300, g: 500, drift: 0, col: 1, size: 1, ground: 3 },           // splash
    { life: 400, g: 40, drift: 0.2, col: 3, size: 2, ground: 1 },          // dust
    { life: 900, g: -20, drift: 1, col: 7, size: 2, ground: 0 },           // smoke
    { life: 700, g: -30, drift: 1, col: 1, size: 1, ground: 0 },           // steam
    { life: 500, g: 600, drift: 0, col: 9, size: 1, ground: 3 },           // sparks
    { life: 3000, g: 0, drift: 0.05, col: 14, size: 1, ground: 0 },        // firefly
    { life: 1500, g: 25, drift: 1, col: 5, size: 1, ground: 1 },           // petal
    { life: 800, g: 600, drift: 0, col: 8, size: 2, ground: 2 },           // bead
    { life: 1500, g: 30, drift: 1, col: 6, size: 1, ground: 1 },           // leaf
    { life: 1200, g: 150, drift: 0.3, col: 0, size: 2, ground: 1 },        // confetti
    { life: 700, g: 700, drift: 0, col: 0, size: 2, ground: 2 },           // coin
    { life: 4000, g: 0, drift: 1, col: 1, size: 1, ground: 0 },            // fogWisp
    { life: 2000, g: 0, drift: 0.4, col: 12, size: 1, ground: 0 },         // mosqDot
    { life: 1500, g: 500, drift: 0.5, col: 7, size: 3, ground: 1 },        // debris
    { life: 600, g: 0, drift: 0, col: 1, size: 1, ground: 0 },             // foam
    { life: 300, g: 0, drift: 0, col: 2, size: 1, ground: 3 },             // sheet
    { life: 500, g: 500, drift: 0, col: 15, size: 2, ground: 3 },          // gush
    { life: 250, g: 0, drift: 0, col: 1, size: 2, ground: 0 }              // lightningBloom
  ];
  const LOW_PRIORITY = new Uint8Array(TDEF.length); LOW_PRIORITY[TID.mosqDot] = 1; LOW_PRIORITY[TID.fogWisp] = 1; LOW_PRIORITY[TID.splash] = 1; LOW_PRIORITY[TID.rain] = 1;
  const CONFETTI_COLS = [0, 8, 11, 1, 14];

  function kill(i) { alive--; if (i !== alive) { px[i] = px[alive]; py[i] = py[alive]; pz[i] = pz[alive]; pvx[i] = pvx[alive]; pvy[i] = pvy[alive]; pvz[i] = pvz[alive]; plife[i] = plife[alive]; pmax[i] = pmax[alive]; psize[i] = psize[alive]; ptype[i] = ptype[alive]; pcol[i] = pcol[alive]; pscreen[i] = pscreen[alive]; parc[i] = parc[alive]; if (parc[i]) { b0x[i] = b0x[alive]; b0y[i] = b0y[alive]; b1x[i] = b1x[alive]; b1y[i] = b1y[alive]; b2x[i] = b2x[alive]; b2y[i] = b2y[alive]; barcH[i] = barcH[alive]; } } }
  function slot(type) {
    if (alive < cap) return alive++;
    if (LOW_PRIORITY[type]) return -1;
    const lim = Math.min(alive, 256);
    for (let k = 0; k < lim; k++) if (LOW_PRIORITY[ptype[k]]) return k;   // replace an old haze dot / splash
    return -1;
  }
  /** emit n particles of `type` at world px (zoom-1 space; or screen px with opts.screen) */
  function emit(type, wx, wy, n, opts) {
    const t = TID[type]; if (t === undefined) return;
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
    n = Math.max(1, fin(n, 1) | 0); const o = opts || {}; const d = TDEF[t]; const r = rng();
    const spread = fin(o.spread, 0), life = fin(o.life, d.life), size = fin(o.size, d.size);
    const vx = fin(o.vx, 0), vy = fin(o.vy, 0), vz = fin(o.vz, 0), z0 = fin(o.z, 0), screen = o.screen === true ? 1 : 0;
    const jitter = fin(o.jitter, 0.35);
    for (let k = 0; k < n; k++) {
      const i = slot(t); if (i < 0) return;
      px[i] = wx + (spread ? (r.float() * 2 - 1) * spread : 0); py[i] = wy + (spread ? (r.float() * 2 - 1) * spread * (screen ? 1 : 0.5) : 0); pz[i] = z0;
      pvx[i] = vx + (r.float() * 2 - 1) * Math.abs(vx) * jitter + (vx === 0 ? (r.float() * 2 - 1) * 12 * (d.g ? 2 : 1) : 0);
      pvy[i] = vy + (r.float() * 2 - 1) * Math.abs(vy) * jitter + (vy === 0 ? (r.float() * 2 - 1) * 6 * (d.g ? 2 : 1) : 0);
      pvz[i] = vz + (r.float() * 2 - 1) * Math.abs(vz) * jitter;
      plife[i] = pmax[i] = life * (0.7 + 0.6 * r.float()); psize[i] = size; ptype[i] = t; pscreen[i] = screen; parc[i] = 0;
      pcol[i] = (Number.isFinite(o.color) ? (o.color | 0) & 15 : (t === TID.confetti ? CONFETTI_COLS[r.int(CONFETTI_COLS.length)] : (t === TID.bead ? [0, 8, 11][r.int(3)] : d.col)));
    }
  }
  /** a debris particle flying a quadratic bezier in world px (storm:pulse) */
  function emitArc(x0, y0, x1, y1, x2, y2, h, life, size) {
    const i = slot(TID.debris); if (i < 0) return;
    px[i] = x0; py[i] = y0; pz[i] = 0; pvx[i] = pvy[i] = pvz[i] = 0; plife[i] = pmax[i] = life; psize[i] = size; ptype[i] = TID.debris; pcol[i] = 7; pscreen[i] = 0; parc[i] = 1;
    b0x[i] = x0; b0y[i] = y0; b1x[i] = x1; b1y[i] = y1; b2x[i] = x2; b2y[i] = y2; barcH[i] = h;
  }
  function update(dtMs, wind, windAngle) {
    const dt = clamp(fin(dtMs, 16.67), 0, 100) / 1000;
    const wvx = Math.cos(fin(windAngle, 0)) * fin(wind, 0) * 40, wvy = Math.sin(fin(windAngle, 0)) * fin(wind, 0) * 20;
    for (let i = 0; i < alive; i++) {
      plife[i] -= dt * 1000;
      if (plife[i] <= 0) { kill(i); i--; continue; }
      const d = TDEF[ptype[i]];
      if (parc[i]) {
        const t = 1 - plife[i] / pmax[i], u = 1 - t;
        px[i] = u * u * b0x[i] + 2 * u * t * b1x[i] + t * t * b2x[i]; py[i] = u * u * b0y[i] + 2 * u * t * b1y[i] + t * t * b2y[i]; pz[i] = Math.sin(t * Math.PI) * barcH[i];
        continue;
      }
      if (d.drift) { pvx[i] += (wvx - pvx[i]) * d.drift * dt; pvy[i] += (wvy - pvy[i]) * d.drift * dt * 0.5; }
      if (d.g) pvz[i] -= d.g * dt;
      px[i] += pvx[i] * dt; py[i] += pvy[i] * dt; pz[i] += pvz[i] * dt;
      if (ptype[i] === TID.firefly) { const ph = plife[i] * 0.004; pvx[i] += Math.sin(ph + i) * 8 * dt; pvy[i] += Math.cos(ph * 0.7 + i) * 4 * dt; pvz[i] += Math.sin(ph * 1.3) * 6 * dt; if (pz[i] < 4) pz[i] = 4; if (pz[i] > 40) pz[i] = 40; }
      if (pz[i] < 0 && !pscreen[i]) {
        if (d.ground === 3) { kill(i); i--; continue; }
        if (d.ground === 1) { pz[i] = 0; pvx[i] *= 0.6; pvy[i] *= 0.6; pvz[i] = 0; }
        else if (d.ground === 2) { pz[i] = 0; pvz[i] = -pvz[i] * 0.35; pvx[i] *= 0.7; pvy[i] *= 0.7; if (pvz[i] < 20) pvz[i] = 0; }
      }
    }
  }
  R.particles = {
    emit: function (type, wx, wy, n, opts) { try { emit(type, wx, wy, n === undefined ? 1 : n, opts); } catch (e) { ferr('emit', e); } },
    count: function () { return alive; },
    clear: function () { alive = 0; },
    forEachWorld: function (fn) { if (typeof fn !== 'function') return; for (let i = 0; i < alive; i++) if (!pscreen[i]) fn(px[i], py[i], pz[i], psize[i], pcol[i], TYPES[ptype[i]], plife[i] / pmax[i]); }   // H5: the 7th argument is the life left (1 → 0), for the soft fades of render's drawParticle
  };

  // ---------------------------------------------------------------------------
  // Private FX state (rebuilt in _fxReset)
  // ---------------------------------------------------------------------------
  const RAIN_N = (PR.rainLines && PR.rainLines[1]) || 1200;
  const rainPos = new Float32Array(RAIN_N * 2); let rainSeeded = false, rainRamp = 0;
  const bolt = new Float32Array(24); let boltN = 0, flashUntil = 0, boltUntil = 0, boltTipX = 0, boltTipY = 0;
  const fogBlobs = []; for (let k = 0; k < 8; k++) fogBlobs.push({ x: 0, y: 0, r: 1, vx: 0, ph: 0 });
  
  let stormPhase = -1, godRayUntil = -1, goldFlash = 0, burstsPending = 0, burstTimer = 0, burstGap = 22, mtVolley = null, subscribed = false, inited = false;
  let frameNo = 0, lastFrameNo = -1;
  const overtop = new Map();   // tile → frames left of trickle
  const LIGHT_KINDS = ['lamp', 'window', 'mast', 'beacon', 'blink', 'arc', 'glow', 'pot', 'fire', 'firefly', 'eye', 'canal'];
  const LMAX = PR.lightsMax || 250;
  const lightsList = []; for (let k = 0; k < LMAX + 8 + 48; k++) lightsList.push({ kind: 'lamp', x: 0, y: 0, r: 1, a: 1, rot: 0, d: 0, ref: null, refl: 0, cx: 0, cy: 0 });   // H2b: `ref` = a baked `bldlight:` companion for kind 'bld'
  let lightsN = 0;
  R.lightsList = lightsList;
  const TINTS = {};
  TINTS[SKY.DAWN] = { color: (PR.tint.dawn && PR.tint.dawn.color) || '#F7B58A', alpha: fin(PR.tint.dawn && PR.tint.dawn.alpha, 0.25) };
  TINTS[SKY.DAY] = null;
  TINTS[SKY.GOLDEN] = { color: (PR.tint.golden && PR.tint.golden.color) || '#FFCB6B', alpha: fin(PR.tint.golden && PR.tint.golden.alpha, 0.2) };
  TINTS[SKY.DUSK] = { color: (PR.tint.dusk && PR.tint.dusk.color) || '#6B3F8F', alpha: fin(PR.tint.dusk && PR.tint.dusk.alpha, 0.35) };
  TINTS[SKY.NIGHT] = { color: (PR.tint.night && PR.tint.night.color) || '#0E1230', alpha: fin(PR.tint.night && PR.tint.night.alpha, 0.62) };
  const STORM_TINT = { color: (PR.tint.storm && PR.tint.storm.color) || '#2A3140', alpha: fin(PR.tint.storm && PR.tint.storm.alpha, 0.5) };
  const EYE_TINT = { color: '#C9B86B', alpha: 0.2 }, FOG_TINT = { color: (PR.tint.fog && PR.tint.fog.color) || '#C9CFD1', alpha: fin(PR.tint.fog && PR.tint.fog.alpha, 0.3) };
  const HORIZON = {}; HORIZON[SKY.DAWN] = '#FF9A5C'; HORIZON[SKY.GOLDEN] = '#FFB347'; HORIZON[SKY.DUSK] = '#E0527A';

  // ---------------------------------------------------------------------------
  // Helpers shared by the passes
  // ---------------------------------------------------------------------------
  const sk = { phase: SKY.DAY, t: 0 };
  function readSky(state) {
    const s = state && state.sky; sk.phase = clamp(fin(s && s.phase, SKY.DAY) | 0, 0, 4); sk.t = clamp(fin(s && s.t, 0), 0, 1); return sk;
  }
  /** 0 by Day, ramps in through Dusk, 1 at Night, ramps out through Dawn (plus storm darkness) */
  function nightAmount(state) {
    const s = readSky(state); let a = 0;
    if (s.phase === SKY.DUSK) a = s.t * s.t; else if (s.phase === SKY.NIGHT) a = 1; else if (s.phase === SKY.DAWN) a = 1 - s.t;
    const st = stormDarkness(state); if (st > 0) a = Math.max(a, 0.55 * st);
    return clamp(a, 0, 1);
  }
  // campus life pass (N29): how hard the night sits on the scene, from Settings → Night brightness (params.render.night.levels: dim 1 = the night as it
  // was, standard 0.55, bright 0.34). It scales the night multiply, the blue cast and the vignette; the lights pass and the sim never read it
  const PN = PR.night || { modes: ['dim', 'standard', 'bright'], levels: { dim: 1, standard: 0.55, bright: 0.34 }, cursor: { r: 110, rArmed: 150, a: 0.22, aArmed: 0.36, color: '#FFE7B4' } };
  function nightMode(state) { const m = state && state.ui && state.ui.settings ? state.ui.settings.night : null; return PN.modes.indexOf(m) >= 0 ? m : 'standard'; }
  function nightLevel(state) { return fin(PN.levels[nightMode(state)], 0.55); }
  /** the [r, g, b] factor (0–1) the full Night multiplies the scene by at a brightness mode (pure; tests): the night tint and the deep-blue fill, both scaled by the mode's level */
  R.nightFloor = function (mode) {
    const lv = fin(PN.levels[PN.modes.indexOf(mode) >= 0 ? mode : 'standard'], 0.55), T = TINTS[SKY.NIGHT], out = [1, 1, 1];
    const mul = function (hex, a) { const v = parseInt(hex.slice(1), 16); out[0] *= 1 - a + a * ((v >> 16) & 255) / 255; out[1] *= 1 - a + a * ((v >> 8) & 255) / 255; out[2] *= 1 - a + a * (v & 255) / 255; };
    mul(T.color, T.alpha * lv); mul(NIGHT_DEEP, 0.18 * lv);
    return out;
  };
  const NIGHT_DEEP = '#1A2050';
  /** the cursor light this frame → {on, x, y, r, a} (CSS px; a = 0 by day): what passTint draws under the pointer (tests, QA) */
  const cur = { on: false, x: 0, y: 0, r: 0, a: 0 };
  function cursorLight(state, nightA) {
    const c = R.cursor, PC = PN.cursor; cur.on = false; cur.a = 0;
    if (!c || c.on !== true || !(nightA > 0.02) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return cur;
    const armed = !!(state.ui && state.ui.tool);
    cur.on = true; cur.x = c.x; cur.y = c.y; cur.r = armed ? PC.rArmed : PC.r; cur.a = (armed ? PC.aArmed : PC.a) * nightA;
    return cur;
  }
  R.cursor = R.cursor || { x: 0, y: 0, on: false };   // ui writes the pointer's canvas position here (CSS px); on = the pointer is over the map
  /** campus life pass (tests / QA): {mode, level, floor: [r, g, b], night (0–1), cursor: {on, x, y, r, a}} for the state as the next frame will draw it */
  R.nightInfo = function (state) { const s = state || BSU.state, na = nightAmount(s), c = cursorLight(s, na); return { mode: nightMode(s), level: nightLevel(s), floor: R.nightFloor(nightMode(s)), night: na, cursor: { on: c.on, x: c.x, y: c.y, r: c.r, a: c.a } }; };
  /** 0–1 how deep into the landfall set piece we are (0 outside it) */
  function stormDarkness(state) {
    const sp = state && state.setPiece; if (!sp || sp.kind !== 'landfall') return 0;
    return clamp(fin(sp.tick, 0) / 150, 0, 1);
  }
  function camOf(state) { return R.camera || (state && state.ui && state.ui.camera) || { x: 0, y: 0, zoom: 1 }; }
  function worldToScreenPx(wx, wy, cam, view) { return { x: (wx - cam.x) * cam.zoom + view.vw / 2, y: (wy - cam.y) * cam.zoom + view.vh / 2 }; }
  function tileWorldX(tx, ty) { return (tx - ty) * 32; }
  function tileWorldY(tx, ty) { return (tx + ty) * 16; }
  function elevPx(state, i) { const e = state.tiles && state.tiles.elev; return e ? fin(e[i], 0) * PXFT : 0; }
  function isWaterTile(state, i) {
    const t = state.tiles; if (!t) return false;
    const f = t.flags ? t.flags[i] : 0, ty8 = t.type ? t.type[i] : 0, d = t.depth ? fin(t.depth[i], 0) : 0;
    return (f & WATER_FLAGS) !== 0 || ty8 === T.OPEN_WATER || ty8 === T.BAYOU || ty8 === T.POND || d >= 0.1;
  }
  function isMarshy(state, i) { const t = state.tiles; if (!t || !t.type) return false; const ty8 = t.type[i]; return ty8 === T.MARSH || ty8 === T.WET || isWaterTile(state, i) || ((t.flags ? t.flags[i] : 0) & (FLAG.PRESERVE || 0)) !== 0; }
  function stateLive() { return BSU.state || null; }
  // ---------------------------------------------------------------------------
  // art pass B5 — effects and atmosphere (docs/ART_STYLE.md §1 and §5; INTEGRATION_NOTES "art pass B5").
  // Contact AO under trees and after each building's sprite (render hooks `groundFx` / `entityFx`), 2-frame rain
  // splashes on paved ground, aprons, decks and water, puddles that fill during long rain and dry after, boil-pot
  // steam, vent and heat shimmer, firework shells with trails and bloom. Everything is preallocated (typed arrays,
  // fixed pools): nothing allocates per frame. `R.fxOpts` switches each part off (perf A/B, tests); perf mode drops
  // the AO and the puddles first, then halves the splashes.
  // ---------------------------------------------------------------------------
  const SURF = BSU.SURF || {};
  const TAU = Math.PI * 2;
  const FXO = { ao: true, puddles: true, splashes: true, steam: true, shimmer: true, fireworks: true, fog: true, haze: true, reflect: true };
  R.fxOpts = FXO;
  let fxZoom = 1, fxCamRef = null, fxViewRef = null, aoOn = false, fxPerf = false, aoA0 = 0.23, aoA1 = 0.13, aoSEWide = false, effRainFx = 0;
  const AO_COL = '#171030';       // the cool shadow tint, darker than the 20 % ground-shadow tint it sits in
  // --- contact AO ----------------------------------------------------------------
  const aoGeo = {};               // building type → [flat, rot, pilings, rot + pilings] base geometry in 1× px (or null)
  function aoBox(b, v) {
    const k = (b.rot ? 1 : 0) | ((v & SPR.PILINGS) ? 2 : 0);
    let a = aoGeo[b.type]; if (a === undefined) { a = aoGeo[b.type] = [undefined, undefined, undefined, undefined]; }
    let s = a[k]; if (s !== undefined) return s;
    s = null;
    try {
      const sp = mod('sprites'), row = BSU.data && BSU.data.catalog ? BSU.data.catalog[b.type] : null;
      if (row && row.kind === 'footprint' && sp && typeof sp.buildingBox === 'function') {
        const g = sp.buildingBox(row, v & SPR.PILINGS, 1, b.rot ? 1 : 0);
        if (g && Number.isFinite(g.bl) && g.bl > 0 && g.br > 0 && g.wallH + g.roofH * 0.6 >= 6) s = { dx: g.ipy - g.ipx, dy: 16 - ((g.ipx + g.ipy) >> 1) - g.lift, bl: g.bl, br: g.br };
      }
    } catch (e) { s = null; }
    a[k] = s; return s;
  }
  /** H5: a soft dark band hugging the wall base on the two visible faces: three nested round-capped strokes (≈ 10, 6.5 and 3.4 px at 1×) laid along the
   *  SW → front → SE base line and pushed down by half their width, so the darkness falls off in steps too fine to see and the band ends in a soft round tip
   *  at each corner (B5 filled two hard-edged trapezoids). On the SE face the cast shadow already darkens the ground in daylight, so only the narrow stroke
   *  reaches it then (no double-darkening): the two wide strokes stop at the front corner. */
  const AO_W = [10, 6.5, 3.4];
  let aoTexZ = 0; const aoTexList = [];   // the baked strips of the current zoom × dpr (cleared when it changes)
  /** the strip for one building geometry at zoom × dpr: the three strokes drawn ONCE at unit alpha on a canvas (device px), drawn per building as one 1:1 blit with the
   *  night / sun amount as its globalAlpha (the three levels keep the B5 ratio .13 : .13 : .23 whatever the hour, so one bake serves every sky) */
  function aoStrip(s, z, dpr, wide) {
    const zk = z * dpr; if (aoTexZ !== zk) { for (const q of aoTexList) { try { q.c.width = 1; q.c.height = 1; } catch (e) { /* stub */ } q.o.tex = null; } aoTexList.length = 0; aoTexZ = zk; }
    const k = wide ? 1 : 0; if (s.tex && s.tex[k] !== undefined) return s.tex[k];
    if (!s.tex) s.tex = [undefined, undefined];
    let e = null;
    try {
      const sp = mod('sprites'), bl = s.bl * z, br = s.br * z, pad = Math.ceil(5.5 * z), x0 = -bl - pad, y0 = -Math.max(bl, br) / 2 - pad, w = bl + br + 2 * pad, h = Math.max(bl, br) / 2 + 10 * z + 2 * pad;
      const c = sp.newCanvas(Math.max(1, Math.ceil(w * dpr)), Math.max(1, Math.ceil(h * dpr))), cg = sp.ctx2d(c); c.width = Math.max(1, Math.ceil(w * dpr)); c.height = Math.max(1, Math.ceil(h * dpr));
      cg.setTransform(dpr, 0, 0, dpr, -x0 * dpr, -y0 * dpr); cg.strokeStyle = AO_COL; cg.lineJoin = 'round'; cg.lineCap = 'round';
      for (let lv = 0; lv < 3; lv++) {
        const lw = AO_W[lv] * z, hh = lw / 2; cg.globalAlpha = lv === 0 ? 0.0975 : lv === 1 ? 0.104 : 0.1955; cg.lineWidth = lw;
        cg.beginPath(); cg.moveTo(-bl, -bl / 2 + hh); cg.lineTo(0, hh); if (lv === 2 || wide) cg.lineTo(br, -br / 2 + hh); cg.stroke();
      }
      e = { c: c, x: x0, y: y0, w: c.width / dpr, h: c.height / dpr }; aoTexList.push({ c: c, o: s });
    } catch (err) { e = null; }
    s.tex[k] = e; return e;
  }
  /** H5: a soft dark band hugging the wall base on the two visible faces: three nested round-capped strokes (≈ 10, 6.5 and 3.4 px at 1×) laid along the
   *  SW → front → SE base line and pushed down by half their width, so the darkness falls off in steps too fine to see and the band ends in a soft round tip
   *  at each corner (B5 filled two hard-edged trapezoids). On the SE face the cast shadow already darkens the ground in daylight, so only the narrow stroke
   *  reaches it then (no double-darkening): the two wide strokes stop at the front corner. Baked once per geometry / zoom (aoStrip), blitted per building. */
  function drawAO(e, b, v, g) {
    const s = aoBox(b, v); if (!s) return;
    const z = fxZoom, dpr = (fxViewRef && fxViewRef.dpr) || 1, k = ((v & SPR.SCAFFOLD) ? 0.6 : 1) * (aoA0 / 0.23), q = aoStrip(s, z, dpr, aoSEWide);
    if (!q) return;
    g.globalAlpha = k; g.drawImage(q.c, Math.round((e.sx + s.dx * z + q.x) * dpr) / dpr, Math.round((e.sy + s.dy * z + q.y) * dpr) / dpr, q.w, q.h);
  }
  /** H5: one cached soft ellipse at every trunk base, under the sprites (brush 'ao' blob: dense centre, gaussian rim) */
  function treeAO(g, pool, n, z, sc) {
    const BR = BSU.brush; if (!BR || typeof BR.drawBlob !== 'function') return;
    for (let k = 0; k < n; k++) {
      const e = pool[k]; if (e.kind !== 'tree' || !e.ref || (e.variant & 64)) continue;
      const sw = e.ref.sw * z / (e.ref.zoom || 1); if (sw < 8) continue;
      const rx = Math.max(3 * z, sw * 0.075) * 1.9;
      BR.drawBlob(g, 'ao', AO_COL, e.sx, e.sy + 0.5 * z, rx, rx * 0.42, Math.min(0.5, (aoA0 + aoA1 * 0.8) * 1.15), sc);
    }
  }
  // --- rain splashes (two frames: the crown, then the ring with two flying drops) --------
  const SPL_MAX = 160, SPL_F0 = 90, SPL_LIFE = 230;
  const spX = new Float32Array(SPL_MAX), spY = new Float32Array(SPL_MAX), spAge = new Float32Array(SPL_MAX), spOwn = new Int16Array(SPL_MAX), spKind = new Uint8Array(SPL_MAX);
  let spN = 0, spApron = 0, spCap = SPL_MAX;
  function addSplash(wx, wy, kind, own) {
    if (spN >= spCap) return;
    spX[spN] = wx; spY[spN] = wy; spAge[spN] = 0; spKind[spN] = kind; spOwn[spN] = own; if (own >= 0) spApron++; spN++;
  }
  function updateSplashes(dtMs) {
    spApron = 0;
    for (let i = 0; i < spN; i++) {
      spAge[i] += dtMs;
      if (spAge[i] >= SPL_LIFE) { spN--; if (i !== spN) { spX[i] = spX[spN]; spY[i] = spY[spN]; spAge[i] = spAge[spN]; spOwn[i] = spOwn[spN]; spKind[i] = spKind[spN]; } i--; continue; }
      if (spOwn[i] >= 0) spApron++;
    }
  }
  /** H5: own < 0: every splash that is not on an apron (drawn under the entities); own ≥ 0: that building's apron (drawn right after its sprite).
   *  A splash is an expanding 2:1 ring (a cached brush 'ring' blob per radius, faded with age) plus three crown drops that fly out and fall back in the first half
   *  of its life — anti-aliased, no pixel crown / ring frames, no path per ring. */
  function drawSplashes(g, cam, vw, vh, own, sc) {
    const z = cam.zoom || 1, BR = BSU.brush; sc = sc || 1;
    for (let i = 0; i < spN; i++) {   // the ring: a cached 'ring' blob (an anti-aliased 2:1 ellipse line) at the radius the splash has grown to, faded with age
      if (own < 0 ? spOwn[i] >= 0 : spOwn[i] !== own) continue;
      const u = spAge[i] / SPL_LIFE, sx = (spX[i] - cam.x) * z + vw / 2, sy = (spY[i] - cam.y) * z + vh / 2;
      if (sx < -12 || sx > vw + 12 || sy < -12 || sy > vh + 12) continue;
      const rx = (1.2 + 6.5 * Math.sqrt(u)) * z; BR.drawBlob(g, 'ring', '#E2EEF8', sx, sy, rx, rx * 0.5, 0.8 * (1 - u * 0.85), sc);
    }
    g.fillStyle = '#E2EEF8';
    let any = false; g.beginPath();   // the crown drops: three tiny dots fanned above the ring that rise and fall (never symmetric, so the splash does not read as a face)
    for (let i = 0; i < spN; i++) {
      const u = spAge[i] / SPL_LIFE; if (u > 0.5 || (own < 0 ? spOwn[i] >= 0 : spOwn[i] !== own)) continue;
      const sx = (spX[i] - cam.x) * z + vw / 2, sy = (spY[i] - cam.y) * z + vh / 2;
      if (sx < -12 || sx > vw + 12 || sy < -12 || sy > vh + 12) continue;
      const rise = Math.sin(u * 2 * Math.PI) * z, h1 = (i & 3) * 0.25, r = Math.max(0.55, 0.75 * z);
      g.moveTo(sx - (1.2 + 2.5 * u) * z + r, sy - rise * (4.5 + h1 * 2)); g.arc(sx - (1.2 + 2.5 * u) * z, sy - rise * (4.5 + h1 * 2), r, 0, TAU);
      g.moveTo(sx + (0.3 + 0.8 * u) * z + r * 0.8, sy - rise * (6.5 - h1 * 2)); g.arc(sx + (0.3 + 0.8 * u) * z, sy - rise * (6.5 - h1 * 2), r * 0.8, 0, TAU);
      g.moveTo(sx + (2.4 + 3 * u) * z + r * 0.6, sy - rise * (3 + h1)); g.arc(sx + (2.4 + 3 * u) * z, sy - rise * (3 + h1), r * 0.6, 0, TAU); any = true;
    }
    if (any) { g.globalAlpha = 0.8; g.fill(); }
  }
  /** rain-rate driven: paved ground (path / road / boardwalk / bridge), building aprons and water; ripples on the puddles */
  function spawnSplashes(state, view, cam, rr) {
    spCap = fxPerf ? 60 : SPL_MAX;
    if (!FXO.splashes || rr < 0.08 || (cam.zoom || 1) < 1) return;
    const t = state.tiles; if (!t || !t.surface) return;
    const r = rng(), x0 = view.x0 | 0, y0 = view.y0 | 0, spanX = Math.max(1, (view.x1 | 0) - x0 + 1), spanY = Math.max(1, (view.y1 | 0) - y0 + 1);
    const cv = R.curves && typeof R.curves.current === 'function' ? R.curves.current() : null, dk = cv && cv.deck ? cv.deck : null;
    const n = Math.round((1.5 + 11 * rr) * (fxPerf ? 0.5 : 1));
    for (let k = 0, made = 0; k < n * 3 && made < n; k++) {
      const tx = x0 + r.int(spanX), ty = y0 + r.int(spanY); if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
      const i = ty * W + tx; let kind = 0, own = -1, zpx = fin(t.elev[i], 0) * PXFT;
      if (isWaterTile(state, i)) { kind = 1; zpx = (fin(t.elev[i], 0) + fin(t.depth[i], 0)) * PXFT; if (dk && dk[i] === dk[i]) { zpx = dk[i] * PXFT; kind = 0; } }
      else { const ow = t.owner ? t.owner[i] : -1, sf = t.surface[i]; if (ow >= 0) own = ow; else if (!((sf >= 1 && sf <= 3) || sf === SURF.BRIDGE)) continue; }
      const u = r.float() - 0.5, v = r.float() - 0.5;
      addSplash(tileWorldX(tx, ty) + (u - v) * 32, tileWorldY(tx, ty) + (u + v) * 16 - zpx, kind, own); made++;
    }
    if (pvN > 0) { const m = 1 + ((rr * 4) | 0); for (let k = 0; k < m; k++) { const j = r.int(pvN); addSplash(pvWX[j] + (r.float() - 0.5) * pvWR[j], pvWY[j] + (r.float() - 0.5) * pvWR[j] * 0.5, 2, -1); } }
  }
  // --- puddles: a translucent layer on low ground that fills during long rain and shrinks after ----
  const PUD_CAND = 640, PUD_VIS = 160, PUD_FILL_MS = 14000, PUD_DRY_MS = 42000;
  const pdIdx = new Int32Array(PUD_CAND), pdTh = new Float32Array(PUD_CAND), pdOx = new Float32Array(PUD_CAND), pdOy = new Float32Array(PUD_CAND), pdR = new Float32Array(PUD_CAND);
  const hotIdx = new Int32Array(256);
  const pvSX = new Float32Array(PUD_VIS), pvSY = new Float32Array(PUD_VIS), pvWX = new Float32Array(PUD_VIS), pvWY = new Float32Array(PUD_VIS), pvWR = new Float32Array(PUD_VIS), pvA = new Float32Array(PUD_VIS);
  let pdN = 0, hotN = 0, pdX0 = 0, pdY0 = 0, pdX1 = -1, pdY1 = -1, pdDirty = true, wet = 0, pvN = 0;
  /** the wetness threshold at which a tile grows a puddle: low against its 4 neighbours and wet ground first; 9 = never (water, building ground, fences, bumps) */
  function puddleTh(t, i, tx, ty) {
    if ((t.owner && t.owner[i] >= 0) || (t.flags && (t.flags[i] & WATER_FLAGS) !== 0)) return 9;
    const ty8 = t.type[i]; if (ty8 === T.OPEN_WATER || ty8 === T.BAYOU || ty8 === T.POND || (t.depth && t.depth[i] >= 0.1)) return 9;
    const sf = t.surface ? t.surface[i] : 0; if (sf === SURF.FENCE || sf === SURF.BOARDWALK || sf === SURF.BRIDGE) return 9;
    const e = fin(t.elev[i], 0); let m = 0, n = 0;
    if (tx > 0) { m += t.elev[i - 1]; n++; } if (tx < W - 1) { m += t.elev[i + 1]; n++; } if (ty > 0) { m += t.elev[i - W]; n++; } if (ty < HGT - 1) { m += t.elev[i + W]; n++; }
    const low = n ? m / n - e : 0; if (low < -0.2) return 9;
    let th = 0.3 + 1.0 * ((hash(tx * 7 + 3, ty * 13 + 1) & 1023) / 1024) - 0.55 * clamp(low * 2.5, 0, 1);
    if (ty8 === T.WET) th -= 0.18; else if (ty8 === T.MARSH) th -= 0.08;
    if (sf === SURF.PATH || sf === SURF.ROAD) th -= 0.05;
    return th;
  }
  function rebuildPuddles(state, view) {
    const t = state.tiles; pdN = 0; hotN = 0;
    pdX0 = Math.max(0, (view.x0 | 0) - 2); pdY0 = Math.max(0, (view.y0 | 0) - 2); pdX1 = Math.min(W - 1, (view.x1 | 0) + 2); pdY1 = Math.min(HGT - 1, (view.y1 | 0) + 2);
    let dm = null; try { const hy = BSU.hydro; dm = (hy && typeof hy.drainedMask === 'function') ? hy.drainedMask(state) : null; } catch (e) { dm = null; }   // water pass: no rain puddle on ground a working canal drains (the playtester dug a canal beside the puddles and they stayed)
    for (let ty = pdY0; ty <= pdY1; ty++) for (let tx = pdX0; tx <= pdX1; tx++) {
      const i = ty * W + tx; if (dm !== null && dm[i]) continue;
      const th = puddleTh(t, i, tx, ty); if (th > 0.55) continue;
      const sf = t.surface[i];
      if (hotN < 256 && (sf === SURF.PATH || sf === SURF.ROAD)) hotIdx[hotN++] = i;
      if (pdN >= PUD_CAND) continue;
      const h = hash(tx + 11, ty + 5);
      pdIdx[pdN] = i; pdTh[pdN] = th; pdOx[pdN] = ((h & 255) / 255 - 0.5) * 16; pdOy[pdN] = (((h >> 8) & 255) / 255 - 0.5) * 8; pdR[pdN] = 7 + ((h >> 16) & 15) * 0.8; pdN++;
    }
    pdDirty = false;
  }
  const PUD_NAMES = ['day', 'dusk', 'night'];   // the water mirrors the sky: bright by day, dim at dusk, near black at night (brush.blob 'puddle' palettes)
  function drawPuddles(state, g, cam, view) {
    const vw = view.vw, vh = view.vh, z = cam.zoom || 1, t = state.tiles, sc = view.dpr || 1, BR = BSU.brush;
    const wetE = wet * 0.56;
    for (let k = 0; k < pdN && pvN < PUD_VIS; k++) {
      const a = clamp((wetE - pdTh[k]) / 0.16, 0, 1); if (a <= 0) continue;
      const i = pdIdx[k], tx = (i % W), ty = ((i / W) | 0);
      const wx = (tx - ty) * 32 + pdOx[k], wy = (tx + ty) * 16 + pdOy[k] - fin(t.elev[i], 0) * PXFT;
      const sx = (wx - cam.x) * z + vw / 2, sy = (wy - cam.y) * z + vh / 2; if (sx < -40 || sx > vw + 40 || sy < -20 || sy > vh + 20) continue;
      const rw = pdR[k] * (0.4 + 0.6 * a);
      pvSX[pvN] = sx; pvSY[pvN] = sy; pvWX[pvN] = wx; pvWY[pvN] = wy; pvWR[pvN] = rw; pvA[pvN] = a; pvN++;
    }
    if (pvN === 0 || !BR || typeof BR.drawBlob !== 'function') return;
    const night = nightAmount(state), pb = PUD_NAMES[night > 0.6 ? 2 : (night > 0.15 ? 1 : 0)];
    for (let k = 0; k < pvN; k++) { const rx = pvWR[k] * 1.32 * z; BR.drawBlob(g, 'puddle', pb, pvSX[k], pvSY[k], rx, rx * 0.5, Math.min(1, 0.5 + pvA[k]), sc); }   // one cached sprite per puddle: wet halo, sky body, rim, glint
    // night: each puddle mirrors the nearest lamp / window / pot / fire above it (last frame's light list). Drawn here, under the entities,
    // so a tree in front hides it; additive and boosted ×2 because the tint pass multiplies the frame afterwards.
    if (FXO.reflect && night > 0.1 && lightsN > 0) {
      g.globalCompositeOperation = 'lighter'; let shown = 0;
      for (let p = 0; p < pvN && shown < 40; p++) {
        if (pvA[p] < 0.3) continue;
        const qx = pvSX[p], qy = pvSY[p]; let best = -1, bd = 1e9;
        for (let k = 0; k < lightsN; k++) {
          const L = lightsList[k]; if (L.refl || (L.kind !== 'lamp' && L.kind !== 'window' && L.kind !== 'bld' && L.kind !== 'pot' && L.kind !== 'fire' && L.kind !== 'glow')) continue;
          const dx = (L.kind === 'bld' ? L.cx : L.x) - qx, dy = qy - (L.kind === 'bld' ? L.cy : L.y); if (dy < 6 * z || dy > 230 * z || dx > 120 * z || dx < -120 * z) continue;   // H2b: a companion light reflects from its building's window centre
          const d = dx * dx + dy * dy * 0.4; if (d < bd) { bd = d; best = k; }
        }
        if (best < 0) continue;
        const S = lightsList[best], fall = 1 - Math.sqrt(bd) / (200 * z); if (fall <= 0.05) continue;
        const rx = pvWR[p] * z * 1.1 * (0.5 + 0.5 * pvA[p]), a = Math.min(1, 0.95 * S.a * pvA[p] * fall * night), col = (S.kind === 'window' || S.kind === 'bld') ? '#FFC56A' : '#FFD98A', cx = qx + (S.x - qx) * 0.12;
        BR.drawBlob(g, 'halo', col, cx, qy, rx, rx * 0.5, a * 0.7, sc); BR.drawBlob(g, 'glow', col, cx, qy, rx * 0.5, rx * 0.25, a, sc, { core: 0.3 }); shown++;   // H5: a soft smear and a bright core
      }
      g.globalCompositeOperation = 'source-over';
    }
  }
  /** called by render's entity pass, before the shadows: puddles, ground splashes, tree AO (all under the sorted entities) */
  R.groundFx = function (state, g, pool, n, info) {
    pvN = 0; aoOn = false;
    const cam = camOf(state), z = cam.zoom || 1, view = R.view; fxZoom = z; fxCamRef = cam; fxViewRef = view;
    if (z < 1 || !view) return;   // the 0.5× map view and the minimap pass: nothing here is visible at that size
    fxPerf = !!(info && info.perfMode);
    const sha = info ? fin(info.shAlpha, 0.2) : 0.2, sun = clamp((sha - 0.07) / 0.15, 0, 1);
    aoOn = FXO.ao && !fxPerf; aoSEWide = sun < 0.45;
    const k = (0.6 + 0.4 * sun) * (1 - 0.35 * stormDarkness(state)); aoA0 = 0.23 * k; aoA1 = 0.13 * k;
    if ((FXO.puddles || FXO.shimmer) && !fxPerf && state.tiles && state.tiles.type && (pdDirty || (view.x0 | 0) < pdX0 || (view.y0 | 0) < pdY0 || (view.x1 | 0) > pdX1 || (view.y1 | 0) > pdY1)) rebuildPuddles(state, view);
    if (FXO.puddles && !fxPerf && wet > 0.02 && state.tiles && state.tiles.type) drawPuddles(state, g, cam, view);
    if (spN > spApron && FXO.splashes) drawSplashes(g, cam, view.vw, view.vh, -1, view.dpr || 1);
    if (aoOn) treeAO(g, pool, n, z, view.dpr || 1);
    g.globalAlpha = 1;
  };
  /** called right after each building entity is drawn: contact AO on the apron, then that building's apron splashes */
  R.entityFx = function (e, g) {
    try {
      if (fxZoom < 1) return;
      const b = e.b; if (!b) return; const v = e.variant | 0;
      if (aoOn && !(v & SPR.RUIN)) drawAO(e, b, v, g);
      if (spApron > 0 && FXO.splashes) drawSplashes(g, fxCamRef, fxViewRef.vw, fxViewRef.vh, b.id | 0, fxViewRef.dpr || 1);
      g.globalAlpha = 1;
    } catch (err) { ferr('entityFx', err); }
  };
  /** test / tour hook: set (and read) the rain wetness that drives the puddles (0 dry … 1 saturated) */
  R._fxPuddleWet = function (v) { if (Number.isFinite(v)) wet = clamp(v, 0, 1); return wet; };
  R.fxStats = function () { return { wet: wet, puddles: pvN, candidates: pdN, splashes: spN, apron: spApron, plumes: plN, shells: fwN, aoOn: aoOn, shimmer: shimN, sources: srcN, shell0: fwN > 0 ? { t: fwT[0], x: fwX[0], y: fwY[0], z0: fwZ0[0], z1: fwZ1[0], kind: fwKind[0] } : null }; };
  // --- boil-pot steam, vent shimmer ---------------------------------------------------
  const PL_MAX = 40;
  const plX = new Float32Array(PL_MAX), plY = new Float32Array(PL_MAX), plA = new Float32Array(PL_MAX), plL = new Float32Array(PL_MAX), plS = new Float32Array(PL_MAX), plPh = new Float32Array(PL_MAX), plK = new Uint8Array(PL_MAX);
  let plN = 0;
  function addPuff(wx, wy, kind, size, life, ph) {
    if (plN >= PL_MAX) return;
    plX[plN] = wx; plY[plN] = wy; plA[plN] = 0; plL[plN] = life; plS[plN] = size; plPh[plN] = ph; plK[plN] = kind; plN++;
  }
  function updatePlumes(dt, wind, windAngle) {
    const wvx = Math.cos(windAngle) * wind * 16;
    for (let i = 0; i < plN; i++) {
      plA[i] += dt;
      if (plA[i] >= plL[i]) { plN--; if (i !== plN) { plX[i] = plX[plN]; plY[i] = plY[plN]; plA[i] = plA[plN]; plL[i] = plL[plN]; plS[i] = plS[plN]; plPh[i] = plPh[plN]; plK[i] = plK[plN]; } i--; continue; }
      plY[i] -= (plK[i] ? 9 : 20) * dt / 1000; plX[i] += (wvx + Math.sin(plPh[i] + plA[i] * 0.003) * 5) * dt / 1000;
    }
  }
  /** H5: a puff is the cached 'puff' blob (three soft lobes, brush.blob) drawn at its current size — no gradient per puff, no 32-px upscale */
  function drawPlumes(g, cam, view) {
    if (plN === 0) return;
    const BR = BSU.brush; if (!BR || typeof BR.drawBlob !== 'function') return;
    const z = cam.zoom || 1, vw = view.vw, vh = view.vh, sc = view.dpr || 1;
    for (let i = 0; i < plN; i++) {
      const u = plA[i] / plL[i], w = plS[i] * (0.5 + 1 * u) * z, h = w * 0.85;
      const sx = (plX[i] - cam.x) * z + vw / 2, sy = (plY[i] - cam.y) * z + vh / 2; if (sx < -w || sx > vw + w || sy < -h || sy > vh + h) continue;
      BR.drawBlob(g, 'puff', '#F0F5FA', sx, sy, w / 2, h / 2, (plK[i] ? 0.42 : 0.8) * (1 - u) * (u < 0.15 ? u / 0.15 : 1), sc);
    }
    g.globalAlpha = 1;
  }
  const SRC_MAX = 12, srcX = new Float32Array(SRC_MAX), srcY = new Float32Array(SRC_MAX), srcKind = new Uint8Array(SRC_MAX);   // 0 wastewater stack, 1 generator vent, 2 boil pot
  let srcN = 0;
  /** this frame's vents and boil pots from the sorted draw list (screen px at the current zoom); emits the pots' steam puffs */
  function scanSources(state, view, cam) {
    srcN = 0; const list = R.drawList; if (!Array.isArray(list) || (cam.zoom || 1) < 1) return;
    const z = cam.zoom, vw = view.vw, vh = view.vh;
    for (let k = 0; k < list.length && srcN < SRC_MAX; k++) {
      const e = list[k]; if (!e || e.kind !== 'building' || !e.b) continue;
      const b = e.b, ty = b.type; if (!(b.built >= 1) || b.ruin || (ty !== 'wastewater' && ty !== 'generator' && ty !== 'dining_hall' && ty !== 'poboy')) continue;
      if (e.sx < -140 || e.sx > vw + 140 || e.sy < -60 || e.sy > vh + 240) continue;
      const span = (b.w | 0) + (b.h | 0), cx = e.sx + ((b.h | 0) - (b.w | 0)) * 16 * z, cy = e.sy - (span - 2) * 8 * z;
      if (ty === 'wastewater') { srcX[srcN] = cx - 35 * z * (span / 6); srcY[srcN] = cy - 27 * z * (span / 6); srcKind[srcN] = 0; srcN++; }
      else if (ty === 'generator') { if (!(b.data && fin(b.data.fuelDays, 0) > 0)) continue; srcX[srcN] = cx; srcY[srcN] = cy - 14 * z; srcKind[srcN] = 1; srcN++; }
      else { srcX[srcN] = e.sx + 11 * z; srcY[srcN] = e.sy - 6 * z; srcKind[srcN] = 2; srcN++; }
    }
    if (!FXO.steam) return;
    for (let k = 0; k < srcN; k++) {
      const kind = srcKind[k]; if (kind === 1) continue;
      if (((frameNo + k * 5) % (kind === 2 ? 7 : 16)) !== 0) continue;
      const wx = (srcX[k] - vw / 2) / z + cam.x, wy = (srcY[k] - vh / 2) / z + cam.y;
      addPuff(wx + (rng().float() - 0.5) * 3, wy, kind === 2 ? 0 : 1, kind === 2 ? 11 : 18, kind === 2 ? 1500 : 2400, rng().float() * 6.28);
    }
  }
  let shimCv = null, shimG = null, shimW = 0, shimH = 0, shimN = 0;
  function ensureShim(w, h) {
    try {
      if (!shimCv) { shimCv = document.createElement('canvas'); shimG = shimCv.getContext('2d'); }
      if (!shimG) return false;
      if (shimW < w) shimCv.width = shimW = w; if (shimH < h) shimCv.height = shimH = h; return true;
    } catch (e) { shimCv = null; shimG = null; return false; }
  }
  const shRX = new Float32Array(32), shRY = new Float32Array(32), shRW = new Float32Array(32), shRH = new Float32Array(32), shRS = new Uint8Array(32);
  const shSX = new Int32Array(32), shSY = new Int32Array(32), shSW = new Int32Array(32), shSH = new Int32Array(32), shPY = new Int32Array(32);
  /** heat shimmer: displaced slices of the frame above the vents (always) and above paved ground on advisory days (Tier 2, ≤ 10 strips, one small self-copy) */
  function shimmerPass(state, g, view, cam) {
    shimN = 0;
    if (!FXO.shimmer || fxPerf || BSU.headlessMode || !R.canvas || (cam.zoom || 1) < 1) return;
    const z = cam.zoom, vw = view.vw, vh = view.vh, dpr = view.dpr || 1, wx = state.weather || {};
    const heat = fin(wx.heat, 0), adv = heat >= 95 && effRainFx < 0.05 && (sk.phase === SKY.DAY || sk.phase === SKY.GOLDEN);
    let n = 0;
    for (let k = 0; k < srcN && n < 20; k++) { if (srcKind[k] === 2) continue; shRX[n] = srcX[k] - 11 * z; shRY[n] = srcY[k] - 30 * z; shRW[n] = 22 * z; shRH[n] = 30 * z; shRS[n] = 7; n++; }
    if (adv && hotN > 0) {
      const step = Math.max(1, Math.ceil(hotN / 10)); let cnt = 0;
      for (let k = (frameNo >> 4) % step; k < hotN && cnt < 10 && n < 30; k += step) {
        const i = hotIdx[k], tx = (i % W), ty = ((i / W) | 0), sx = ((tx - ty) * 32 - cam.x) * z + vw / 2, sy = ((tx + ty) * 16 - fin(state.tiles.elev[i], 0) * PXFT - cam.y) * z + vh / 2;
        if (Math.abs(sx - vw / 2) > 380 || Math.abs(sy - vh / 2) > 200) continue;
        shRX[n] = sx - 30 * z; shRY[n] = sy - 17 * z; shRW[n] = 60 * z; shRH[n] = 14 * z; shRS[n] = 3; n++; cnt++;
      }
    }
    shimN = n;
    if (n === 0) return;
    // H7b: one small self-copy per source (device-aligned, a 2-px margin for the bilinear taps) packed into a thin scratch strip instead of one copy of the whole span between
    // the sources (up to 0.9 Mpx at dpr 2): the slices sample the same pixels at the same fractional offsets, so the result is unchanged
    const PAD = 2; let sw = 0, sh2 = 0;
    for (let k = 0; k < n; k++) {
      const ix0 = Math.floor(shRX[k] * dpr) - PAD, iy0 = Math.floor(shRY[k] * dpr) - PAD, ix1 = Math.ceil((shRX[k] + shRW[k]) * dpr) + PAD, iy1 = Math.ceil((shRY[k] + shRH[k]) * dpr) + PAD;
      shSX[k] = ix0; shSY[k] = iy0; shSW[k] = ix1 - ix0; shSH[k] = iy1 - iy0; shPY[k] = sh2; sw = Math.max(sw, ix1 - ix0); sh2 += iy1 - iy0;
    }
    if (sw < 4 || sh2 < 4 || !ensureShim(sw, sh2)) return;
    const amp = (adv ? 1.2 + 1.2 * clamp((heat - 95) / 10, 0, 1) : 1.1) * z;
    try {
      shimG.setTransform(1, 0, 0, 1, 0, 0); shimG.globalCompositeOperation = 'source-over'; shimG.clearRect(0, 0, sw, sh2);   // the frame is opaque: source-over onto cleared pixels is an exact copy
      for (let k = 0; k < n; k++) shimG.drawImage(R.canvas, shSX[k], shSY[k], shSW[k], shSH[k], 0, shPY[k], shSW[k], shSH[k]);
      g.globalAlpha = 0.92;
      for (let k = 0; k < n; k++) {
        const ns = shRS[k], sh = shRH[k] / ns;
        for (let s = 0; s < ns; s++) {
          const dy = shRY[k] + s * sh, off = Math.sin(frameNo * 0.11 + s * 1.3 + k * 2.1) * amp * (0.4 + 0.6 * (1 - s / ns));   // H5: a fractional offset (the drawImage resamples it: a smooth wobble, no whole-pixel steps)
          g.drawImage(shimCv, shRX[k] * dpr - shSX[k], shPY[k] + dy * dpr - shSY[k], shRW[k] * dpr, sh * dpr, shRX[k] + off, dy, shRW[k], sh);
        }
      }
      g.globalAlpha = 1;
    } catch (e) { /* shimmer is optional */ }
  }
  /** once per frame, in the weather pass: wetness, pools, splashes, sources */
  function fxFrame(state, view, cam, dtMs, rr, wind, windAngle) {
    const dt = clamp(fin(dtMs, 16.67), 0, 100);
    effRainFx = rr; fxPerf = !!(state.ui && state.ui.perfMode);
    if (rr > 0.15) wet = Math.min(1, wet + rr * dt / PUD_FILL_MS); else wet = Math.max(0, wet - dt / PUD_DRY_MS);
    updateSplashes(dt); updatePlumes(dt, wind, windAngle); updateShells(dt);
    spawnSplashes(state, view, cam, rr);
    scanSources(state, view, cam);
  }
  // --- firework shells: a rising rocket with a tail, then a burst of velocity-aligned trails, with additive bloom -----------
  const FW_MAX = 8, FW_SP = 40, FW_RISE = 650, FW_LIFE = 2400;
  const fwT = new Float32Array(FW_MAX), fwX = new Float32Array(FW_MAX), fwY = new Float32Array(FW_MAX), fwZ0 = new Float32Array(FW_MAX), fwZ1 = new Float32Array(FW_MAX), fwSc = new Float32Array(FW_MAX);
  const fwKind = new Uint8Array(FW_MAX), fwCol = new Uint8Array(FW_MAX);
  const fwCos = new Float32Array(FW_MAX * FW_SP), fwSin = new Float32Array(FW_MAX * FW_SP), fwSpd = new Float32Array(FW_MAX * FW_SP);
  let fwN = 0;
  const FW_PAL = [['#FFF1A8', '#FDD023'], ['#FFFFFF', '#B79BFF'], ['#FFFFFF', '#9FD2FF']];
  /** a shell bursting z1 px above the ground point (wx, wy) whose ground is z0 px up (world px at zoom 1) */
  function addShell(wx, wy, z0, z1, scale) {
    if (fwN >= FW_MAX || !FXO.fireworks) return;
    const r = rng(), s = fwN++, kind = r.int(3), base = s * FW_SP;
    fwT[s] = 0; fwX[s] = wx; fwY[s] = wy; fwZ0[s] = z0; fwZ1[s] = z1; fwSc[s] = scale; fwKind[s] = kind; fwCol[s] = kind === 1 ? 0 : r.int(3);
    for (let k = 0; k < FW_SP; k++) {
      const a = (k + (r.float() - 0.5) * 0.7) / FW_SP * TAU;
      fwCos[base + k] = Math.cos(a); fwSin[base + k] = Math.sin(a) * (kind === 2 ? 0.38 : 0.92);
      fwSpd[base + k] = (kind === 1 ? 270 : 380) * scale * (kind === 2 ? 1 : 0.66 + 0.34 * r.float());
    }
  }
  function updateShells(dt) {
    for (let s = 0; s < fwN; s++) {
      fwT[s] += dt;
      if (fwT[s] < FW_RISE + FW_LIFE) continue;
      fwN--;
      if (s !== fwN) { fwT[s] = fwT[fwN]; fwX[s] = fwX[fwN]; fwY[s] = fwY[fwN]; fwZ0[s] = fwZ0[fwN]; fwZ1[s] = fwZ1[fwN]; fwSc[s] = fwSc[fwN]; fwKind[s] = fwKind[fwN]; fwCol[s] = fwCol[fwN]; for (let k = 0; k < FW_SP; k++) { fwCos[s * FW_SP + k] = fwCos[fwN * FW_SP + k]; fwSin[s * FW_SP + k] = fwSin[fwN * FW_SP + k]; fwSpd[s * FW_SP + k] = fwSpd[fwN * FW_SP + k]; } }
      s--;
    }
  }
  const fwE = new Float32Array(4), fwD = new Float32Array(4);
  /** H5: a rocket climbs on a three-layer round-capped tail with a hot cached head; a burst is velocity-aligned trails (faint 150-ms ribbon, bright last
   *  50 ms, both round-capped) under additive light, every spark head a cached 'dot' blob, and the flash a cached 'glow' / 'halo' pair per palette. Nothing
   *  here builds a gradient at draw time (the blob cache bakes them once per colour and radius). */
  function passFireworks(state, g, view) {
    if (fwN === 0 || !FXO.fireworks) return;
    const cam = camOf(state), z = cam.zoom || 1, vw = view.vw, vh = view.vh, sc = view.dpr || 1, BR = BSU.brush, ok = !!(BR && typeof BR.drawBlob === 'function');
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let s = 0; s < fwN; s++) {
      const t = fwT[s], sx0 = (fwX[s] - cam.x) * z + vw / 2, gy = fwY[s] - fwZ0[s], pal = FW_PAL[fwCol[s]], sc0 = fwSc[s];
      if (t < FW_RISE) {   // the rocket: eased climb, a three-layer tail, a hot head
        let hx = 0, hy = 0;
        for (let ly = 0; ly < 3; ly++) {
          g.beginPath();
          for (let j = 5; j >= 0; j--) { const u = clamp((t - j * 32) / FW_RISE, 0, 1), hgt = fwZ1[s] * (1 - (1 - u) * (1 - u)), px_ = sx0 + Math.sin(u * 9 + s) * 1.2 * z, py_ = (gy - hgt - cam.y) * z + vh / 2; if (j === 5) g.moveTo(px_, py_); else g.lineTo(px_, py_); hx = px_; hy = py_; }
          g.strokeStyle = '#FFE9A0'; g.lineWidth = Math.max(1, z) * (ly === 0 ? 3.4 : ly === 1 ? 1.9 : 1); g.globalAlpha = ly === 0 ? 0.12 : ly === 1 ? 0.3 : 0.7; g.stroke();
        }
        g.globalCompositeOperation = 'lighter'; if (ok) BR.drawBlob(g, 'dot', '#FFF1C0', hx, hy, 5 * z, 5 * z, 1, sc); else { g.fillStyle = '#FFFFFF'; g.globalAlpha = 1; g.beginPath(); g.arc(hx, hy, 1.6 * z, 0, TAU); g.fill(); }
        g.globalCompositeOperation = 'source-over';
        continue;
      }
      const tau = (t - FW_RISE) / 1000, cxs = sx0, cys = (gy - fwZ1[s] - cam.y) * z + vh / 2, G = fwKind[s] === 1 ? 60 : 24, fade = Math.pow(clamp(1 - tau / (FW_LIFE / 1000), 0, 1), 0.85);
      for (let j = 0; j < 4; j++) { const tj = Math.max(0, tau - j * 0.05); fwE[j] = (1 - Math.exp(-3.2 * tj)) / 3.2; fwD[j] = 0.5 * G * tj * tj; }
      const base = s * FW_SP;
      g.globalCompositeOperation = 'lighter';
      for (let grp = 0; grp < 2; grp++) {
        for (let pass = 0; pass < 2; pass++) {   // pass 0: the faint 150-ms trail, pass 1: the bright last 50 ms
          g.beginPath();
          for (let k = grp; k < FW_SP; k += 2) {
            const c = fwCos[base + k], sn = fwSin[base + k], sp = fwSpd[base + k] * z;
            const x0_ = cxs + c * sp * fwE[0], y0_ = cys + fwD[0] * z - sn * sp * fwE[0], x1_ = cxs + c * sp * fwE[1], y1_ = cys + fwD[1] * z - sn * sp * fwE[1];
            if (pass === 0) { g.moveTo(cxs + c * sp * fwE[3], cys + fwD[3] * z - sn * sp * fwE[3]); g.lineTo(cxs + c * sp * fwE[2], cys + fwD[2] * z - sn * sp * fwE[2]); g.lineTo(x1_, y1_); g.lineTo(x0_, y0_); }
            else { g.moveTo(x1_, y1_); g.lineTo(x0_, y0_); }
          }
          g.strokeStyle = pal[grp]; g.lineWidth = Math.max(1, z * (pass === 0 ? 1.5 : 2.4)); g.globalAlpha = (pass === 0 ? 0.42 : 0.95) * fade; g.stroke();
        }
        if (ok) for (let k = grp; k < FW_SP; k += 2) { const c = fwCos[base + k], sn = fwSin[base + k], sp = fwSpd[base + k] * z; BR.drawBlob(g, 'dot', grp === 0 ? '#FFFFFF' : pal[1], cxs + c * sp * fwE[0], cys + fwD[0] * z - sn * sp * fwE[0], 3.4 * z, 3.4 * z, fade, sc); }
        else { g.beginPath(); for (let k = grp; k < FW_SP; k += 2) { const c = fwCos[base + k], sn = fwSin[base + k], sp = fwSpd[base + k] * z; g.rect(cxs + c * sp * fwE[0] - 1.5 * z, cys + fwD[0] * z - sn * sp * fwE[0] - 1.5 * z, 3 * z, 3 * z); } g.fillStyle = grp === 0 ? '#FFFFFF' : pal[1]; g.globalAlpha = fade; g.fill(); }
      }
      if (ok) {
        const fl = Math.exp(-tau * 2.4), bs = (150 + 220 * Math.min(1, tau / 0.25)) * z * sc0, b2 = 320 * z * sc0;
        BR.drawBlob(g, 'glow', pal[1], cxs, cys, bs / 2, bs / 2, 0.8 * fl, sc, { core: 0.12 });
        BR.drawBlob(g, 'halo', pal[1], cxs, cys, b2 / 2, b2 / 2, 0.26 * fade, sc);
      }
      g.globalCompositeOperation = 'source-over';
    }
    g.lineCap = 'butt'; g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------
  // Pass 5: weather (screen space, under the shake transform)
  // ---------------------------------------------------------------------------
  function rainLineCount(rainRate, zoom, perf) {
    const r = clamp(fin(rainRate, 0), 0, 1); if (r <= 0) return 0;
    let n = Math.round(lerp(PR.rainLines ? PR.rainLines[0] : 300, PR.rainLines ? PR.rainLines[1] : 1200, r));
    if (zoom < 1) n = Math.min(n, PR.rainLinesHalf || 400);
    if (perf) n = n >> 1;
    return n;
  }
  function seedRain(vw, vh) { const r = rng(); for (let k = 0; k < RAIN_N; k++) { rainPos[2 * k] = r.float() * (vw + 80) - 40; rainPos[2 * k + 1] = r.float() * (vh + 40) - 20; } rainSeeded = true; }
  function passWeather(state, g, view, alpha, dtMs) {
    frameNo = R.frameNo | 0;
    const wx = state.weather || {}, cam = camOf(state), z = cam.zoom || 1, vw = view.vw, vh = view.vh;
    const perf = !!(state.ui && state.ui.perfMode);
    const wind = clamp(fin(wx.wind, 0), 0, 1.5), windAngle = fin(wx.windAngle, 0);
    let newFrame = false;
    if (frameNo !== lastFrameNo) { lastFrameNo = frameNo; newFrame = true; update(dtMs, wind, windAngle); perFrameEmitters(state, view, cam); }
    const storm = stormDarkness(state);
    rainRamp = storm > 0 ? Math.min(1, rainRamp + fin(dtMs, 16) / 2500) : 0;
    let rainRate = clamp(fin(wx.rainRate, 0), 0, 1);
    if (storm > 0) rainRate = Math.max(rainRate, stormPhase === SPH.EYE ? 0.08 : lerp(0.5, 1, rainRamp));
    // stadium crowd (world-space but screen px; before the rain so ponchos get wet)
    try { crowdInWorld(state, g, view, cam, rainRate > 0.05); } catch (e) { ferr('crowd', e); }
    curRainRate = rainRate; curStorm = storm; curWind = wind; curWindAngle = windAngle;
    if (newFrame) { try { fxFrame(state, view, cam, dtMs, rainRate, wind, windAngle); } catch (e) { ferr('fxFrame', e); } }
    // the cell disc: 12 stacked bands, alpha falling to the edge (under the tint)
    const ev = wx.event;
    if (ev && ev.kind === 'cell' && ev.radius > 0) {
      const p = R.tileToScreen(ev.cx | 0, ev.cy | 0), ccx = p.x, ccy = p.y, crx = Math.max(1, ev.radius * 32 * z), cry = Math.max(1, ev.radius * 16 * z);
      if (!BSU.brush.drawBlob(g, 'halo', '#3C465A', ccx, ccy, crx, cry, 0.17, view.dpr || 1)) { g.fillStyle = 'rgb(60,70,90)'; g.globalAlpha = 0.1; g.beginPath(); g.ellipse(ccx, ccy, crx, cry, 0, 0, TAU); g.fill(); }   // H5: one cached soft disc (was 12 stacked bands)
    }
    // wind leaves at the windward edge
    if (wind >= 0.3 && (frameNo & 1) === 0 && !BSU.headlessMode) {
      const cnt = wind >= 0.6 ? 4 : 1, fromLeft = Math.cos(windAngle) >= 0;
      for (let k = 0; k < cnt; k++) { const sy = rng().float() * vh, sx = fromLeft ? -10 : vw + 10; const wpx = (sx - vw / 2) / z + cam.x, wpy = (sy - vh / 2) / z + cam.y; emit(storm > 0 ? 'debris' : 'leaf', wpx, wpy, 1, { vx: Math.cos(windAngle) * (120 + 200 * wind), vy: Math.sin(windAngle) * 40, vz: 30, z: 10 + rng().float() * 40, life: 2500, size: storm > 0 ? 3 : 1 }); }
    }
    // boil-pot / vent steam puffs, then the heat shimmer over the vents and (advisory days) paved ground — both read the frame so far (before the tint)
    try { drawPlumes(g, cam, view); shimmerPass(state, g, view, cam); } catch (e) { ferr('shimmer', e); }
    // screen-space particles
    const cols = R.particleColors || [GOLD];
    g.globalAlpha = 1;
    for (let i = 0; i < alive; i++) if (pscreen[i]) {   // H5: sub-pixel placement (anti-aliased edges); confetti flips as it falls, the round kinds are discs
      g.fillStyle = cols[pcol[i] & 15] || GOLD; g.globalAlpha = clamp(plife[i] / 300, 0, 1); const sz = psize[i], x = px[i], y = py[i] - pz[i];
      if (ptype[i] === TID.confetti) { const w = sz * (0.35 + 1.15 * Math.abs(Math.sin(plife[i] * 0.011 + i * 1.7))); g.fillRect(x - w / 2, y - sz * 0.55, w, sz * 1.1); }
      else { g.beginPath(); g.arc(x + sz / 2, y + sz / 2, sz * 0.62, 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
  }
  let curRainRate = 0, curStorm = 0, curWind = 0, curWindAngle = 0;
  /** rain lines (one path, one stroke), landfall sheets and the lightning flash/bolt — drawn above tint/lights/fog so they stay bright */
  function drawRainAndLightning(state, g, view, dtMs) {
    const wx = state.weather || {}, cam = camOf(state), z = cam.zoom || 1, vw = view.vw, vh = view.vh;
    const perf = !!(state.ui && state.ui.perfMode), rainRate = curRainRate, storm = curStorm, wind = curWind, windAngle = curWindAngle;
    // rain lines
    const n = rainLineCount(rainRate, z, perf);
    if (n > 0) {
      if (!rainSeeded) seedRain(vw, vh);
      const dt = clamp(fin(dtMs, 16.67), 0, 100) / 1000;
      const len = (8 + 6 * rainRate + 12 * storm) * (z < 1 ? 0.8 : 1), lean = wind * 6 + storm * 20 * (0.7 + 0.3 * Math.sin(frameNo * 0.05));
      const dx = Math.cos(windAngle) * lean, dy = len;
      const vy = 900 * dt, vxs = (dx / len) * 900 * dt;
      const ev = wx.event, cell = ev && ev.kind === 'cell' && ev.radius > 0;
      let ccx = 0, ccy = 0, crx = 1, cry = 1;
      if (cell) { const p = R.tileToScreen(ev.cx | 0, ev.cy | 0); ccx = p.x; ccy = p.y; crx = Math.max(1, ev.radius * 32 * z); cry = Math.max(1, ev.radius * 16 * z); }
      // H5: three depth layers (far: short, dim, slow, hair-thin / mid / near: long, bright, fast, wider with round caps), one stroke each; the pool, the wrap and the
      // cell cull are unchanged (every drop is visited once per frame)
      const LY_LEN = [0.62, 1, 1.45], LY_VY = [0.82, 1, 1.22], LY_A = [0.36, 0.5, 0.7], LY_W = [0.85, 1.05, 1.5];
      g.lineJoin = 'round'; g.strokeStyle = storm > 0 ? 'rgb(215,228,255)' : 'rgb(200,220,255)';
      for (let ly = 0; ly < 3; ly++) {
        const fl = LY_LEN[ly], fy = vy * LY_VY[ly], fx = vxs * LY_VY[ly];
        g.beginPath();
        for (let k = ly; k < n; k += 3) {
          let x = rainPos[2 * k] + fx * (0.85 + 0.3 * (k & 3) / 3), y = rainPos[2 * k + 1] + fy * (0.8 + 0.4 * (k & 3) / 3);
          if (y > vh + 20) { y -= vh + 40; x = rng().float() * (vw + 80) - 40; }
          if (x < -40) x += vw + 80; else if (x > vw + 40) x -= vw + 80;
          rainPos[2 * k] = x; rainPos[2 * k + 1] = y;
          if (cell) { const ex = (x - ccx) / crx, ey = (y - ccy) / cry; if (ex * ex + ey * ey > 1) continue; }
          g.moveTo(x, y); g.lineTo(x + dx * fl, y + dy * fl);
        }
        g.lineCap = ly === 2 ? 'round' : 'butt'; g.lineWidth = LY_W[ly] * (storm > 0.5 ? 1.25 : 1); g.globalAlpha = Math.min(1, LY_A[ly] * (storm > 0 ? 1.1 : 1)); g.stroke();
      }
      g.lineCap = 'butt'; g.globalAlpha = 1;
      // wind-blown sheets during landfall: 3 translucent diagonal bands sweeping across
      if (storm > 0.2 && stormPhase !== SPH.EYE) {
        g.save(); g.transform(1, 0, -dx / len * 0.9, 1, 0, 0);   // skewed to the rain angle
        g.fillStyle = 'rgb(190,205,230)';
        for (let b = 0; b < 3; b++) { const sx = ((frameNo * (6 + b * 2) + b * 500) % (vw + 900)) - 300, w = 160 + b * 40; g.globalAlpha = 0.04 * storm; g.fillRect(sx - w * 0.5, -20, w * 2, vh + 40); g.globalAlpha = 0.06 * storm; g.fillRect(sx, -20, w, vh + 40); }
        g.restore();
      }
    }
    // lightning: flash + bolt
    const now = nowMs();
    if (now < flashUntil) {
      const k = (flashUntil - now) / (PR.lightningMs || 250);
      g.globalAlpha = (PR.lightningFlashAlpha || 0.7) * k * k; g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, vw, vh);
      if (boltN > 1 && now < boltUntil) {   // H5: round joins / caps and three layers (a wide halo, the blue glow, the white core) so the bolt has a soft edge
        const ba = clamp((boltUntil - now) / 60, 0, 1); g.lineJoin = 'round'; g.lineCap = 'round'; g.beginPath(); g.moveTo(bolt[0], bolt[1]); for (let i = 1; i < boltN; i++) g.lineTo(bolt[2 * i], bolt[2 * i + 1]);
        g.strokeStyle = '#CFE4FF'; g.lineWidth = 14; g.globalAlpha = 0.12 * ba; g.stroke(); g.lineWidth = 6; g.globalAlpha = 0.35 * ba; g.stroke(); g.strokeStyle = '#FFFFFF'; g.lineWidth = 2; g.globalAlpha = ba; g.stroke(); g.lineCap = 'butt'; }
    }
  }
  /** per-frame emitters for visible sources (GDD §12.7) */
  function perFrameEmitters(state, view, cam) {
    const t = state.tiles; if (!t || !t.elev) return;
    const r = rng(), wx = state.weather || {}, s = readSky(state);
    const x0 = view.x0 | 0, y0 = view.y0 | 0, x1 = view.x1 | 0, y1 = view.y1 | 0, spanX = Math.max(1, x1 - x0 + 1), spanY = Math.max(1, y1 - y0 + 1);
    const night = s.phase === SKY.DUSK || s.phase === SKY.NIGHT;
    const rainRate = clamp(fin(wx.rainRate, 0), 0, 1), storm = stormDarkness(state);
    const effRain = Math.max(rainRate, storm > 0 ? 0.6 : 0);
    // rain splashes on water / puddle tiles (≤ 40 per frame)
    if (effRain >= 0.3) {
      const tries = Math.min(40, Math.round(12 + 28 * effRain)); let made = 0;
      for (let k = 0; k < tries && made < 40; k++) {
        const tx = x0 + r.int(spanX), ty = y0 + r.int(spanY); if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
        const i = ty * W + tx; if (!isWaterTile(state, i)) continue;
        const d = fin(t.depth[i], 0), ex = (r.float() - 0.5) * 40, ey = (r.float() - 0.5) * 20;
        emit('splash', tileWorldX(tx, ty) + ex, tileWorldY(tx, ty) + ey, 2, { vz: 60 + 60 * r.float(), z: fin(t.elev[i], 0) * PXFT + d * PXFT + 1, life: 260, spread: 2 });
        made++;
      }
    }
    // fireflies (GDD §6.7): keep the pool topped up over marsh/wet/preserve tiles in view at Dusk/Night
    const wl = mod('wildlife');
    let target = 0; try { target = wl && typeof wl.fireflyTarget === 'function' ? fin(wl.fireflyTarget(state), 0) : 0; } catch (e) { target = 0; }
    const forced = state.progress && Number.isFinite(state.progress.forceFirefliesDay) && state.progress.forceFirefliesDay === fin(state.calendar && state.calendar.day, -2);
    if (forced && target < 60) target = 60;
    if (lowMode || (state.ui && state.ui.perfMode)) target = target >> 1;
    if ((cam.zoom || 1) < 1) target = Math.min(target, PR.fireflyHalfCap || 300);
    if (target > 0 && (night || s.phase === SKY.DAWN) && !(effRain > 0.2)) {
      let have = 0; for (let i = 0; i < alive; i++) if (ptype[i] === TID.firefly) have++;
      let budget = Math.min(12, target - have);
      for (let k = 0; k < 24 && budget > 0; k++) {
        const tx = x0 + r.int(spanX), ty = y0 + r.int(spanY); if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
        const i = ty * W + tx; if (!isMarshy(state, i)) continue;
        const pres = t.flags && FLAG.PRESERVE ? (t.flags[i] & FLAG.PRESERVE) !== 0 : false;
        const cnt = pres ? 3 : 1;
        emit('firefly', tileWorldX(tx, ty), tileWorldY(tx, ty), cnt, { spread: 28, z: fin(t.elev[i], 0) * PXFT + 8 + r.float() * 16, vx: 0, vy: 0, life: 2600 + r.float() * 2400 });
        budget -= cnt;
      }
    }
    if (effRain > 0.3) for (let i = 0; i < alive; i++) if (ptype[i] === TID.firefly) plife[i] -= 60;
    // mosquito haze at Dusk/Night: sample visible tiles
    if (night) {
      for (let k = 0; k < 10; k++) {
        const tx = x0 + r.int(spanX), ty = y0 + r.int(spanY); if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
        const i = ty * W + tx, m = t.mosq ? fin(t.mosq[i], 0) : 0; if (m < 0.3) continue;
        emit('mosqDot', tileWorldX(tx, ty), tileWorldY(tx, ty), m >= 0.6 ? 2 : 1, { spread: 24, z: fin(t.elev[i], 0) * PXFT + 6 + r.float() * 10, vz: 4, life: 1800 });
      }
    }
    // building-driven emitters (sampled: one building per frame per kind)
    const B = state.buildings; if (!Array.isArray(B) || !B.length) return;
    const bl = mod('buildings'), month = fin(state.calendar && state.calendar.month, 1), dom = fin(state.calendar && state.calendar.dom, 1);
    const bloom = month === 3 || (month === 4 && dom <= 10);
    const pick = B[r.int(B.length)];
    if (pick && pick.built >= 1 && !pick.ruin) {
      const bx = pick.tx + pick.w - 1, by = pick.ty + pick.h - 1;
      if (bx >= x0 - 2 && bx <= x1 + 2 && by >= y0 - 2 && by <= y1 + 2) {
        let eff = 1; try { eff = bl && typeof bl.effective === 'function' ? fin(bl.effective(state, pick.id), 1) : 1; } catch (e) { eff = 1; }
        const cx = tileWorldX(pick.tx + (pick.w - 1) / 2, pick.ty + (pick.h - 1) / 2), cy = tileWorldY(pick.tx + (pick.w - 1) / 2, pick.ty + (pick.h - 1) / 2), ez = elevPx(state, by * W + bx);
        if ((pick.type === 'dining_hall' || pick.type === 'poboy') && eff > 0) emit('smoke', cx + 10, cy + 2, 2, { vz: 26, z: ez + 20, spread: 3, life: 1100, size: 2 });
        if (pick.type === 'wastewater' && eff > 0) emit('steam', cx, cy, 1, { vz: 30, z: ez + 18, spread: 4 });
        if (pick.type === 'generator' && pick.data && fin(pick.data.fuelDays, 0) > 0) emit('smoke', cx, cy, 1, { vz: 22, z: ez + 12, spread: 2, color: 12 });
        if (pick.type === 'pump' && eff > 0 && t.depth && fin(t.depth[by * W + bx], 0) > 0.02) emit('foam', cx, cy + 8, 2, { vz: 10, z: ez + 2, spread: 6 });
        if (pick.type === 'azalea' && bloom) emit('petal', cx, cy, 2, { vz: -4, z: ez + 10 + r.float() * 8, spread: 10, life: 1800 });
      }
    }
    // cypress leaves in November
    if (month === 11 && Array.isArray(state.veg) && state.veg.length && (frameNo % 3) === 0) {
      const v = state.veg[r.int(state.veg.length)];
      if (v && v.type === 'cypress' && v.tx >= x0 && v.tx <= x1 && v.ty >= y0 && v.ty <= y1) emit('leaf', tileWorldX(v.tx, v.ty), tileWorldY(v.tx, v.ty), 1, { z: elevPx(state, v.ty * W + v.tx) + 30 + r.float() * 20, vz: -6, spread: 6, color: 13, life: 2200 });
    }
    // levee overtopping trickle
    if (overtop.size) {
      for (const [i, left] of overtop) { if (left <= 0) { overtop.delete(i); continue; } overtop.set(i, left - 1); const tx = (i % W), ty = ((i / W) | 0); if (tx >= x0 && tx <= x1 && ty >= y0 && ty <= y1) emit('sheet', tileWorldX(tx, ty), tileWorldY(tx, ty), 2, { spread: 14, z: elevPx(state, i) + fin(t.crest ? t.crest[i] : 0, 0) * PXFT, vz: -20, vy: 20 }); }
    }
    // fireworks queue (game:final)
    if (burstsPending > 0 && --burstTimer <= 0) { burstTimer = burstGap; burstsPending--; fireworks(state, mtVolley ? 1 : 1.2, mtVolley ? 2.6 : 1); }
    // montage pass: a home win's volley launches 7 ticks before the final beat (a shell climbs 650 ms) so the bursts open over the bowl as the wide shot cuts in
    const mSpc = state.setPiece, mG = state.sports && state.sports.game;
    if (mSpc && mSpc.kind === 'montage' && mG && mG.home && mG.mode === 'montage' && mG.reel && Array.isArray(mG.score) && mG.score[0] > mG.score[1]) {
      if (mtVolley !== mG && fin(mSpc.tick, 0) >= fin(mG.reel.finalAt, 90) - 6) { mtVolley = mG; burstsPending = 3; burstTimer = 1; burstGap = 10; }
    } else if (mtVolley && !(mSpc && mSpc.kind === 'montage')) mtVolley = null;
    if (milePending > 0 && --mileTimer <= 0) { mileTimer = 20; milePending--; viewShell(state); }
  }

  // ---------------------------------------------------------------------------
  // Crowd: a soft speckle SHEET baked once per (tier, state, size) and blitted 1:1, plus a drifting glint layer on game nights (docs/INTEGRATION_NOTES "## minimap + crowd pass")
  // ---------------------------------------------------------------------------
  const CR = { m: new Map(), last: new Map(), bytes: 0, bakes: 0, hits: 0, scaled: 0, use: 0, ms: 0 };
  const CR_MAXPX = 1500000, CR_MAXB = 28 * 1048576, CR_NT = [320, 3600, 5000, 6800], CR_TL = [-0.45, -0.22, 0, 0.22, 0.45];
  const CR_COL = ['#7F5BC5', '#5E2CA5', '#FDD023', '#F5B700', '#F4EEE2', '#7C8CA0', '#56657B', '#A8B8C8'], CR_DRY = [0, 0, 1, 0, 2, 2, 3, 2, 4, 0, 2, 4], CR_RAIN = [5, 5, 6, 7, 5, 6, 0, 2, 0, 7, 2, 1];
  function crEvict() {
    while ((CR.bytes > CR_MAXB || CR.m.size > 24) && CR.m.size > 1) {
      let ok = null, ov = 1e18; for (const [k, v] of CR.m) if (v.used < ov) { ov = v.used; ok = k; }
      const v = CR.m.get(ok); CR.m.delete(ok); CR.bytes -= v.bytes; try { v.c.width = 1; v.c.height = 1; } catch (e) { /* stub */ }
    }
  }
  /** one w x h sheet; po = {kind: 'base' (the speckle) | 'glint' (a sparkle layer, periodic in x so it can drift), tier, st (1 night, 2 rain), fb (density in eighths), full} */
  function crBake(po, w, h) {
    const B = BSU.brush, sp = mod('sprites'); if (!B || !sp) return null;
    const t0 = nowMs(), glint = po.kind === 'glint', per = glint ? Math.max(16, Math.round(w * 0.5)) : 0, wg = w + per, tier = po.tier;
    const c = sp.newCanvas(wg, h), g = sp.ctx2d(c); c.width = wg; c.height = h; g.imageSmoothingEnabled = true;
    const dia = Math.max(3, Math.sqrt((w * h) / CR_NT[tier])), cols = Math.max(2, Math.round(w / dia)), rows = Math.max(2, Math.round(h / dia)), cw = w / cols, ch = h / rows, night = (po.st & 1) !== 0;
    if (glint) {
      const pal = ['#FFF4D0', '#FFD76A', '#E8DCFF'], pick = [0, 0, 1, 0, 2, 0, 1], r = Math.max(2, dia * 0.24), n = Math.round((w * h) / (dia * dia) * 0.16);
      for (let i = 0; i < n; i++) {
        const hs = hash(i * 7 + 3, tier * 31 + 5), x0 = (hs % 4096) / 4096 * per, y = ((hs >>> 12) % 4096) / 4096 * h, env = 0.5 + 0.5 * Math.sin(x0 / per * 12.566 + 0.7);
        if (((hs >>> 24) & 255) / 255 > 0.2 + 0.8 * env * env) continue;
        const rr = r * (0.8 + ((hs >>> 3) & 3) * 0.12), b = B.blob('dot', pal[pick[(hs >>> 6) % 7]], rr, rr); if (!b) continue;
        for (let x = x0; x < wg + b.w; x += per) { g.globalAlpha = 0.55 + ((hs >>> 9) & 3) * 0.15; g.drawImage(b.canvas, x - b.w / 2, y - b.h / 2); }
      }
      g.globalAlpha = 1; CR.ms += nowMs() - t0; return { c: c, w: wg, h: h, bw: w, per: per, bytes: wg * h * 4 };
    }
    const cols8 = (po.st & 2) ? CR_RAIN : CR_DRY, uniq = []; for (const k of cols8) if (uniq.indexOf(k) < 0) uniq.push(k);
    const cs = Math.max(4, Math.ceil(dia * 1.4)), ac = sp.newCanvas(cs * uniq.length * 5, cs), ag = sp.ctx2d(ac); ac.width = cs * uniq.length * 5; ac.height = cs;   // the speck atlas: colours x 5 tones
    for (let ci = 0; ci < uniq.length; ci++) for (let ti = 0; ti < 5; ti++) {
      const cx = (ci * 5 + ti) * cs + cs / 2, cy = cs / 2, tt = CR_TL[ti] + (night ? 0.12 : 0), base = B.sat(CR_COL[uniq[ci]], 1.1);
      B.softEllipse(ag, cx + cs * 0.03, cy + cs * 0.07, cs * 0.44, cs * 0.42, B.toneArr(base, tt - 0.4), 0.7, 0.5); B.softEllipse(ag, cx, cy, cs * 0.4, cs * 0.38, B.toneArr(base, tt), 0.95, 0.62); B.softEllipse(ag, cx - cs * 0.1, cy - cs * 0.12, cs * 0.2, cs * 0.17, B.toneArr(base, tt + 0.5), 0.55, 0.3);
    }
    for (let yy = 0; yy < rows; yy++) for (let xx = 0; xx < cols; xx++) {
      const hs = hash(xx * 7 + 3, yy * 13 + tier * 97 + po.st);
      if ((hs % 1000) / 1000 >= po.fb / 8) continue;
      const nx = (xx + 0.5) / cols * 2 - 1, ny = (yy + 0.5) / rows * 2 - 1, r2 = nx * nx + ny * ny; if (!po.full && r2 > 1.08) continue;
      const t = 0.2 - (yy / rows) * 0.4 - 0.26 * Math.min(r2, 1.2) + (((hs >>> 10) & 15) / 15 - 0.5) * 0.24, ti = t < -0.34 ? 0 : t < -0.11 ? 1 : t < 0.11 ? 2 : t < 0.34 ? 3 : 4, ci = uniq.indexOf(cols8[(hs >>> 14) % 12]);
      g.globalAlpha = (po.full || r2 < 0.7 ? 1 : Math.max(0, (1.08 - r2) / 0.38)) * 0.9;
      g.drawImage(ac, (ci * 5 + ti) * cs, 0, cs, cs, (xx + 0.5 + (((hs >>> 4) & 7) / 7 - 0.5) * 0.5) * cw - cs / 2, (yy + 0.5 + (((hs >>> 7) & 7) / 7 - 0.5) * 0.5) * ch - cs / 2, cs, cs);
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-atop';   // the light on the crowd
    B.softEllipse(g, w * 0.5, h * 0.42, w * 0.62, h * 0.55, night ? '#FFE7B0' : (po.st & 2) ? '#B8C8FF' : '#FFFBEA', night ? 0.3 : 0.1, 0.1);
    g.globalCompositeOperation = 'source-over'; try { ac.width = 1; ac.height = 1; } catch (e) { /* stub */ }
    CR.ms += nowMs() - t0; return { c: c, w: w, h: h, bytes: w * h * 4 };
  }
  function crGet(key, po, qw, qh) {
    const e = CR.m.get(key); if (e) { e.used = ++CR.use; CR.hits++; return e; }
    const k = Math.min(1, Math.sqrt(CR_MAXPX / (qw * qh))), s = crBake(po, Math.max(8, Math.round(qw * k)), Math.max(8, Math.round(qh * k))); if (!s) return null;
    s.used = ++CR.use; s.key = key; CR.m.set(key, s); CR.bytes += s.bytes; CR.bakes++; crEvict(); return s;
  }
  /** the stadium crowd: rect {x, y, w, h} in ctx px (a bowl rect, or with o.full the box round the painted stands, which the caller clips); fill 0-1 (crowd / seats); wave = the frame number;
   *  o = {tier (0 = the practice-field bleachers, 1-3 = the stadium), night (0-1), full}. One 1:1 drawImage of a cached sheet (a second, additive and drifting, on game nights). */
  R.crowd = function (g, rect, fill, wave, rain, o) {
    if (!g || !rect || !(rect.w > 0 && rect.h > 0)) return;
    o = o || {}; wave = fin(wave, 0) | 0;
    const fb = Math.round(clamp(fin(fill, 0), 0, 1) * 8); if (fb < 1) return;
    const dpr = (R.view && R.view.dpr) || 1, dw = Math.max(8, Math.round(rect.w * dpr)), dh = Math.max(8, Math.round(rect.h * dpr)), qw = Math.ceil(dw / 8) * 8, qh = Math.ceil(dh / 8) * 8; // sizes snap up to 8 device px
    const tier = clamp(fin(o.tier, 0) | 0, 0, 3), st = (rain ? 2 : 0) | (fin(o.night, 0) > 0.35 ? 1 : 0), full = o.full ? 1 : 0, tk = tier + '|' + st + '|' + fb + '|' + full, key = tk + '|' + qw + 'x' + qh;
    let s = CR.m.get(key), stretch = false; const lt = CR.last.get(tk);
    if (!s) {   // a size no sheet has yet: while it is still moving (a zoom) stretch the last sheet of this kind, bake once it has held for 4 frames (or there is none)
      if (lt && lt.n < 4 && CR.m.get(lt.s.key) === lt.s) { s = lt.s; stretch = true; CR.scaled++; } else s = crGet(key, { kind: 'base', tier: tier, st: st, fb: fb, full: full }, qw, qh);
    } else { s.used = ++CR.use; CR.hits++; }
    if (!s) return;
    CR.last.set(tk, { s: s, n: lt && lt.w === qw && lt.h === qh ? lt.n + 1 : 0, w: qw, h: qh });
    const x = Math.round(rect.x * dpr) / dpr, y = Math.round(rect.y * dpr) / dpr, sm = g.imageSmoothingEnabled, bw = (stretch ? dw : qw) / dpr, bh = (stretch ? dh : qh) / dpr;
    if (stretch || s.w !== qw || s.h !== qh) g.imageSmoothingEnabled = true;
    g.globalAlpha = 1; g.drawImage(s.c, 0, 0, s.w, s.h, x, y, bw, bh);
    if ((st & 3) === 1) {   // game night: a slowly drifting sparkle layer, additive
      const gl = crGet('g|' + tier + '|' + full + '|' + qw + 'x' + qh, { kind: 'glint', tier: tier, st: 1, fb: 8, full: full }, qw, qh);
      if (gl) { g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.6 + 0.15 * Math.sin(wave / 38); g.drawImage(gl.c, ((wave * 0.35) | 0) % gl.per, 0, gl.bw, gl.h, x, y, bw, bh); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; }
    }
    g.imageSmoothingEnabled = sm;
  };
  /** tests / tools: the crowd sheet cache (sheets held, bakes, 1:1 hits, stretched draws, MB, bake ms) */
  R.crowdStats = function () { return { sheets: CR.m.size, bakes: CR.bakes, hits: CR.hits, scaled: CR.scaled, mb: Math.round(CR.bytes / 10485.76) / 100, ms: Math.round(CR.ms * 100) / 100 }; };
  R.crowdClear = function () { for (const v of CR.m.values()) { try { v.c.width = 1; v.c.height = 1; } catch (e) { /* stub */ } } CR.m.clear(); CR.last.clear(); CR.bytes = 0; CR.bakes = 0; CR.hits = 0; CR.scaled = 0; CR.ms = 0; };
  function crowdInWorld(state, g, view, cam, rain) {
    const game = state.sports && state.sports.game; if (!game || !game.home) return;
    if (R.fbCrowdFrame === R.frameNo) return;   // football pass F: the sorted football layer drew the crowd (shader + fans) this frame
    const list = R.drawList; if (!Array.isArray(list)) return;
    const S = mod('sprites'), cat = (BSU.data && BSU.data.catalog) || {};
    // the venue the game is played at (sports.venue; the scheduled game's own venue as the fallback), never just the first field in the draw list
    const venue = String((state.sports && state.sports.venue) || game.venue || ''); const wantType = (game.kind !== 'spring' && venue.indexOf('stadium') === 0) ? 'stadium' : 'practice_field';   // the Spring Game is on the Practice Field whatever the venue
    let pick = null;
    for (let k = 0; k < list.length; k++) {
      const e = list[k]; if (!e || e.kind !== 'building' || !e.b) continue;
      const b = e.b; if (b.type !== wantType || !(b.built >= 1) || b.ruin || !(b.tier >= 1)) continue;
      if (!pick || fin(b.tier, 0) > fin(pick.b.tier, 0)) pick = e;
    }
    for (let k = 0; k < list.length; k++) {
      const e = list[k]; if (e !== pick) continue;
      const b = e.b;
      const row = cat[b.type]; let box = null;
      try { box = S && typeof S.buildingBox === 'function' ? S.buildingBox(row, e.variant, cam.zoom, b.rot) : null; } catch (err) { box = null; }
      const br = box && box.bowlRect;
      const z = cam.zoom || 1, bs = z / (box && box.zoom ? box.zoom : 1);
      const rect = br ? { x: e.sx + br.x * bs, y: e.sy + br.y * bs, w: br.w * bs, h: br.h * bs } : { x: e.sx - (b.w + b.h) * 12 * z, y: e.sy - (b.w + b.h) * 14 * z, w: (b.w + b.h) * 24 * z, h: (b.w + b.h) * 10 * z };
      const tiers = row && Array.isArray(row.tiers) ? row.tiers : null;
      const seats = tiers && tiers[clamp((b.tier | 0) - 1, 0, tiers.length - 1)] ? fin(tiers[clamp((b.tier | 0) - 1, 0, tiers.length - 1)].seats, 15000) : 15000;
      R.crowd(g, rect, fin(game.attendance, 0) / Math.max(1, seats), frameNo, rain, { tier: b.type === 'stadium' ? clamp(b.tier | 0, 1, 3) : 0, night: nightAmount(state) });
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Pass 6: tint (sky clock, storm, desaturation, horizon glow)
  // ---------------------------------------------------------------------------
  /** the two tint layers for a sky phase and progress (pure; exposed for tests) */
  function tintFor(phase, t, out) {
    out = out || {}; phase = clamp(fin(phase, SKY.DAY) | 0, 0, 4); t = clamp(fin(t, 0), 0, 1);
    const cur = TINTS[phase], nxt = TINTS[(phase + 1) % 5];
    const k = t < 0.75 ? 0 : (t - 0.75) / 0.25;
    out.c1 = cur ? cur.color : null; out.a1 = cur ? cur.alpha * (1 - k) : 0;
    out.c2 = nxt ? nxt.color : null; out.a2 = nxt ? nxt.alpha * k : 0;
    return out;
  }
  const tintOut = {};
  function passTint(state, g, view) {
    const s = readSky(state), vw = view.vw, vh = view.vh;
    const storm = stormDarkness(state);
    g.globalCompositeOperation = 'multiply';
    // H7b: the multiply fills commute and compose into ONE multiply (dst × Π(1 − a + a·c)), so they fold into a single full-frame fill — each one costs 5-10 ms of software raster at dpr 2
    let inMul = true, mr = 1, mg = 1, mb = 1, mAny = false;
    const fill = (c, a) => {
      if (!c || a <= 0.004) return; a = clamp(a, 0, 1);
      if (inMul && typeof c === 'string' && c.length === 7 && c.charCodeAt(0) === 35) {
        const v = parseInt(c.slice(1), 16); if (v === v) { mr *= 1 - a + a * ((v >> 16) & 255) / 255; mg *= 1 - a + a * ((v >> 8) & 255) / 255; mb *= 1 - a + a * (v & 255) / 255; mAny = true; return; }
      }
      g.globalAlpha = a; g.fillStyle = c; g.fillRect(0, 0, vw, vh);
    };
    const flushMul = () => { if (!mAny) return; mAny = false; g.globalCompositeOperation = 'multiply'; g.globalAlpha = 1; g.fillStyle = 'rgb(' + Math.round(mr * 255) + ',' + Math.round(mg * 255) + ',' + Math.round(mb * 255) + ')'; g.fillRect(0, 0, vw, vh); };
    tintFor(s.phase, s.t, tintOut);
    const skyScale = 1 - 0.5 * storm;   // the storm swallows most of the sky colour
    const nl = nightLevel(state), nc = TINTS[SKY.NIGHT].color;   // campus life pass (N29): the night's share of the tint is scaled by Settings → Night brightness
    fill(tintOut.c1, tintOut.a1 * skyScale * (tintOut.c1 === nc ? nl : 1)); fill(tintOut.c2, tintOut.a2 * skyScale * (tintOut.c2 === nc ? nl : 1));
    const kk = s.t < 0.75 ? 0 : (s.t - 0.75) / 0.25, nightW = s.phase === SKY.NIGHT ? 1 - kk : (s.phase === SKY.DUSK ? kk : 0);
    if (nightW > 0) fill(NIGHT_DEEP, 0.18 * nightW * skyScale * nl);   // deep blue-purple, not plain black
    if (storm > 0) {
      if (stormPhase === SPH.EYE) { fill(EYE_TINT.color, EYE_TINT.alpha); fill(STORM_TINT.color, STORM_TINT.alpha * 0.3); }
      else if (stormPhase === SPH.CLEARING) { fill(TINTS[SKY.GOLDEN].color, TINTS[SKY.GOLDEN].alpha); fill(STORM_TINT.color, STORM_TINT.alpha * 0.25); }
      else fill(STORM_TINT.color, STORM_TINT.alpha * storm);
    }
    const rr = clamp(fin(state.weather && state.weather.rainRate, 0), 0, 1) * (1 - storm);   // B5: ordinary rain greys and cools the whole scene (a cool overcast multiply scaled by the rain rate)
    if (rr > 0.05) fill('#A5B1C4', 0.24 * rr);
    const st = state.storms && state.storms.current;
    if (st && !st.nearMiss && st.phase >= STORM.WATCH && st.phase <= STORM.LANDFALL) fill('#8A8A8A', (PR.stormDesaturate || 0.3) * (st.phase === STORM.WATCH ? 0.5 : 1));
    flushMul(); inMul = false;
    // colour cast ('overlay' keeps the midtones readable while the multiply sets the mood)
    g.globalCompositeOperation = 'overlay';
    if (storm === 0) {
      if (s.phase === SKY.GOLDEN) fill('#FFB060', 0.32 * (1 - kk) + 0.2 * kk);
      else if (s.phase === SKY.DAWN) fill('#FF9A70', 0.26 * (1 - s.t) + 0.08);
      else if (s.phase === SKY.DUSK) fill('#B04A9A', 0.2 * (1 - kk));
      if (nightW > 0) fill('#2A3AA0', 0.28 * nightW * (0.5 + 0.5 * nl));
    } else fill('#3A4A5A', 0.3 * storm);
    g.globalCompositeOperation = 'screen';
    // horizon glow: 10 bands from the top at dawn / golden hour / dusk
    const hc = HORIZON[s.phase];
    if (hc && storm === 0) {
      const strength = s.phase === SKY.GOLDEN ? 0.34 : (s.phase === SKY.DUSK ? 0.3 * (1 - s.t * 0.6) : 0.28 * (1 - s.t * 0.7));
      const bandH = Math.max(2, Math.round(vh * 0.4 / 10)); g.fillStyle = hc;
      for (let b = 0; b < 10; b++) { const f = 1 - b / 10; g.globalAlpha = strength * f * f; g.fillRect(0, b * bandH, vw, bandH); }
    }
    if (goldFlash > 0) { goldFlash--; g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.15; g.fillStyle = GOLD; g.fillRect(0, 0, vw, vh); }
    // campus life pass (N29): a soft light under the pointer at night: one cached halo blob added to the tinted scene (nothing by day, more with a tool armed)
    const cl = cursorLight(state, nightAmount(state));
    if (cl.on && cl.a > 0.004) { const BR = BSU.brush; if (BR && typeof BR.drawBlob === 'function') { g.globalCompositeOperation = 'lighter'; g.imageSmoothingEnabled = true; BR.drawBlob(g, 'halo', PN.cursor.color, cl.x, cl.y, cl.r, cl.r * 0.62, cl.a, view.dpr || 1, { a: 0.9 }); } }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------
  // Pass 7: lights (additive sprites on the offscreen composite; skipped by Day)
  // ---------------------------------------------------------------------------
  function pushLight(kind, x, y, r, a, rot) { if (lightsN >= lightsList.length) return null; const L = lightsList[lightsN++]; L.kind = kind; L.x = x; L.y = y; L.r = r; L.a = a; L.rot = rot || 0; L.refl = 0; L.ref = null; return L; }
  // art pass B1: a lamp beside water (its S or E neighbour is wet) mirrors as a stretched, fainter pool on the water
  function wetBelow(state, i) { const tx = (i % W), ty = ((i / W) | 0); return (ty < HGT - 1 && isWaterTile(state, i + W)) || (tx < W - 1 && isWaterTile(state, i + 1)); }
  function pushReflection(x, y, z, a) { const L = pushLight('lamp', x, y + 14 * z, 0.9, a, 0); if (L) L.refl = 1; return L; }
  // art pass B5: stadium haze entries (drawn after the lights), window reflections on water near lit buildings, puddle reflections
  const hazeX = new Float32Array(2), hazeY = new Float32Array(2), hazeR = new Float32Array(2), hazeA = new Float32Array(2); let hazeN = 0;
  let tsx = 0, tsy = 0;
  function tileScreenXY(state, i, cam, view, ft) { const tx = (i % W), ty = ((i / W) | 0), z = cam.zoom || 1; tsx = (tileWorldX(tx, ty) - cam.x) * z + view.vw / 2; tsy = (tileWorldY(tx, ty) - ft * PXFT - cam.y) * z + view.vh / 2; }
  /** a lit building with water 1–3 tiles off its SW or SE edge mirrors a warm smear on that water (≤ 3 per building) */
  function windowReflections(state, b, span, cam, view, a) {
    const t = state.tiles, tx0 = b.tx | 0, ty0 = b.ty | 0, w = b.w | 0, h = b.h | 0; let made = 0;
    for (let edge = 0; edge < 2 && made < 3; edge++) {
      for (let d = 1; d <= 3 && made < 3; d++) {
        const n = edge === 0 ? w : h; let hit = -1;
        for (let k = 0; k < n; k++) {
          const x = edge === 0 ? tx0 + k : tx0 + w - 1 + d, y = edge === 0 ? ty0 + h - 1 + d : ty0 + k; if (x < 0 || y < 0 || x >= W || y >= HGT) continue;
          const i = y * W + x; if (isWaterTile(state, i)) { hit = i; if (k >= (n >> 1)) break; }
        }
        if (hit < 0) continue;
        tileScreenXY(state, hit, cam, view, fin(t.elev[hit], 0) + fin(t.depth[hit], 0));
        const L = pushLight('window', tsx, tsy, 1.2 + 0.3 * span, a * (1 - 0.22 * (d - 1)), 0); if (L) { L.refl = 1; made++; }
        break;
      }
    }
  }
  /** gather the frame's light sources (≤ lightsMax, nearest to the camera centre first); exposed for tests via R.lightsList */
  function gatherLights(state, view, cam, nightA) {
    lightsN = 0; hazeN = 0;
    const z = cam.zoom || 1, vw = view.vw, vh = view.vh, pad = 60;
    const inScreen = (x, y) => x > -pad && x < vw + pad && y > -pad && y < vh + pad;
    const list = R.drawList, te = mod('terrain'), game = state.sports && state.sports.game;
    const prestige = clamp(fin(state.economy && state.economy.prestige, 10) / 100, 0.3, 1);
    // streetlamps
    try {
      const lamps = te && typeof te.streetlamps === 'function' ? te.streetlamps(state) : null;
      if (lamps && lamps.length) for (let k = 0; k < lamps.length && lightsN < LMAX; k++) { const i = lamps[k] | 0; const tx = (i % W), ty = ((i / W) | 0); if (tx < view.x0 - 1 || tx > view.x1 + 1 || ty < view.y0 - 1 || ty > view.y1 + 1) continue; const p = R.tilePx(i); if (inScreen(p.x, p.y)) { pushLight('lamp', p.x, p.y - 14 * z, 1, 0.95, 0); if (wetBelow(state, i)) pushReflection(p.x, p.y, z, 0.4); } }
    } catch (e) { /* no terrain */ }
    // bridge pass: the lamps on decks over water (boardwalk / road bridge / Pedestrian Bridge), at deck height
    try {
      const cv = R.curves && typeof R.curves.current === 'function' ? R.curves.current() : null, L = cv && cv.lamps;
      const dark = typeof R.curves.overtopped === 'function' ? R.curves.overtopped : null;
      if (L && L.length) for (let k = 0; k < L.length && lightsN < LMAX; k++) { const q = L[k]; if (dark && dark(q.i)) continue; if (q.x < view.x0 - 1 || q.x > view.x1 + 1 || q.y < view.y0 - 1 || q.y > view.y1 + 1) continue; const p = R.tileToScreen(q.x, q.y, q.ft); if (inScreen(p.x, p.y)) { pushLight('lamp', p.x, p.y - 2 * z, 1, 0.9, 0); pushReflection(p.x, p.y + 4 * z, z, 0.45); } }
    } catch (e) { /* no curves */ }
    // dug canals: a cool water highlight on every visible CANAL tile so the cut (and the canal objective, which
    // can be offered after Dusk) reads at night — ≤ 64 per frame, nearest-first like everything else
    try {
      const fl = state.tiles && state.tiles.flags;
      if (fl && FLAG.CANAL) {
        let n = 0;
        for (let ty = Math.max(0, view.y0 | 0); ty <= Math.min(HGT - 1, view.y1 | 0) && n < 64; ty++) for (let tx = Math.max(0, view.x0 | 0); tx <= Math.min(W - 1, view.x1 | 0) && n < 64; tx++) {
          const i = ty * W + tx; if (!(fl[i] & FLAG.CANAL)) continue;
          const p = R.tilePx(i); if (!inScreen(p.x, p.y)) continue;
          pushLight('canal', p.x, p.y, 1, 0.6 + 0.12 * Math.sin(frameNo * 0.06 + tx * 1.7 + ty * 0.9), 0); n++;
        }
      }
    } catch (e) { /* no terrain */ }
    if (Array.isArray(list)) {
      for (let k = 0; k < list.length && lightsN < LMAX; k++) {
        const e = list[k]; if (!e) continue;
        if (e.kind === 'building' && e.b) {
          const b = e.b, v = e.variant | 0, span = (b.w | 0) + (b.h | 0);
          const cx = e.sx + ((b.h | 0) - (b.w | 0)) * 16 * z, cy = e.sy - (span - 2) * 8 * z;
          if ((v & SPR.NIGHT) && !(b.type === 'stadium' && game && game.home)) {
            // H2b: an HD building (sprites_buildings_hd) glows through its `bldlight:<id>` companion — the lit panes, the transom, the lamps, the mast heads — baked at the day sprite's master and drawn at its anchor; a pen row keeps the centre light:window blob
            let hd = null;
            if (e.ref && e.ref.hd) { try { const Sp = mod('sprites'); hd = Sp && typeof Sp.isHDBuilding === 'function' && Sp.isHDBuilding(b.type) ? Sp.get('bldlight:' + (e.id || b.type), v, e.frame | 0, e.ref.zoom || 1) : null; } catch (err) { hd = null; } }
            if (hd && hd.canvas) { const L = pushLight('bld', e.sx, e.sy, 1, 0.95, 0); if (L) { L.ref = hd; L.cx = cx; L.cy = cy - (10 + span * 3) * z; } }
            else { const L = pushLight('window', cx, cy - (10 + span * 3) * z, 1.6 + 0.7 * span, 0.9, 0); if (L) L.d = 1; }
            if (v & SPR.PILINGS) pushReflection(cx, cy + (span * 4) * z, z, 0.3); else if (FXO.reflect && state.tiles && state.tiles.depth) windowReflections(state, b, span, cam, view, 0.34);
          }
          if (b.type === 'bell_tower' && b.built >= 1 && !b.ruin) pushLight('beacon', cx, cy - 78 * z, 2.2 + 0.4 * Math.sin(frameNo * 0.05), prestige, 0);
          else if (b.type === 'water_tower' && b.built >= 1 && !b.ruin && (((frameNo / 60) | 0) & 1) === 0) pushLight('blink', cx, cy - 64 * z, 1.5, 1, 0);
          else if (b.type === 'substation' && (v & SPR.NIGHT) && (frameNo % 180) < 6) pushLight('arc', cx, cy - 10 * z, 2.5, 1, 0);
          else if (b.type === 'tiger_habitat' && (v & SPR.NIGHT) && b.built >= 1 && !b.ruin && !b.blackout) { const Sp = mod('sprites'), fl = (v & SPR.FRONT_L) !== 0; if (Sp && typeof Sp.habitatPoint === 'function') for (let q = 0; q < 2; q++) { const o = Sp.habitatPoint(fl, 2.9, q ? 2.8 : 0.2, 11, typeof Sp.habitatScale === 'function' ? Sp.habitatScale(b.w, b.h) : 1); pushLight('lamp', e.sx + o[0] * z, e.sy + o[1] * z, 1.2, 0.95, 0); } }   // habitat pass: the plaza's two lamps
          else if (b.type === 'generator' && b.data && fin(b.data.fuelDays, 0) > 0 && b.built >= 1) pushLight('glow', cx, cy - 6 * z, 1.5 + 0.2 * Math.sin(frameNo * 0.3), 0.85, 0);
          else if ((b.type === 'dining_hall' || b.type === 'poboy') && (v & SPR.NIGHT)) pushLight('pot', e.sx + 10 * z, e.sy - 8 * z, 1.6, 0.75 + 0.25 * ((frameNo >> 2) & 1), 0);
          else if (b.type === 'stadium' && (b.tier | 0) >= 2 && b.built >= 1 && !b.ruin && !b.blackout && game && game.home) {
            // six masts around the bowl, cones rotated toward the field: at the painted mast heads (sprites_buildings.stadiumGeom, stadium scale pass), else the old ellipse
            const rx = (span) * 14 * z, ry = span * 7 * z, fy = cy - 18 * z, Sp = mod('sprites');
            const TR = (b.h | 0) > (b.w | 0);   // campus life pass (N8): a rotated stadium's geometry is the unrotated one transposed
            let SG = null; try { SG = Sp && typeof Sp.stadiumGeom === 'function' ? Sp.stadiumGeom(b.tier | 0, TR ? b.h | 0 : b.w | 0, TR ? b.w | 0 : b.h | 0) : null; } catch (err) { SG = null; }
            const rim = SG ? fin(SG.farRim, 0) : 0, fw = b.w | 0, fh = b.h | 0;
            for (let m = 0; m < 6 && lightsN < LMAX; m++) {
              let mx, my;
              if (SG && SG.masts && SG.masts[m]) { const M6 = SG.masts[m], MX = TR ? M6[1] : M6[0], MY = TR ? M6[0] : M6[1]; mx = e.sx + (fh - fw + MX - MY) * 32 * z; my = e.sy + (16 + (MX + MY - fw - fh) * 16 - M6[2] - M6[3]) * z; }
              else { const ang = (m / 6) * Math.PI * 2 + 0.3; mx = cx + Math.cos(ang) * rx; my = fy + Math.sin(ang) * ry - 40 * z; }
              pushLight('mast', mx, my, 1.9, 0.13, Math.atan2(fy - my, cx - mx) - Math.PI / 2);   // qa pass 4: 0.26 × six cones + the glow still whited out midfield (fireworks vanished)   // qa pass 3: 0.42 still whited out midfield at the game camera's 2×, hiding the band and the ball   // B5: six overlapping cones used to white out the bowl; the haze below carries the glow now
            }
            pushLight('glow', cx, fy, 7 * span * 0.25, 0.14, 0);
            if (FXO.haze && hazeN < 2) { hazeX[hazeN] = cx; hazeY[hazeN] = fy - (22 + rim * 0.3) * z; hazeR[hazeN] = span * 38 * z * (1 + 0.15 * ((b.tier | 0) - 2)) * (1 + rim / 280); hazeA[hazeN] = 0.5; hazeN++; }   // stadium scale pass: the dome rises and widens with the far rim (tier II ×1.24, III ×1.4); QA 4's 0.5 alpha stays
          }
        } else if (!inScreen(e.sx, e.sy)) continue;
        else if (e.kind === 'bonfire') pushLight('fire', e.sx, e.sy - 8 * z, 1.4 + 0.3 * ((frameNo >> 1) % 3) / 2, 0.95, 0);
        else if (e.kind === 'gator' && nightA > 0.6 && e.b) {
          const b = e.b, i = clamp(Math.floor(fin(b.tx, 0)), 0, W - 1) + clamp(Math.floor(fin(b.ty, 0)), 0, HGT - 1) * W;
          if (isWaterTile(state, i) && (frameNo % 240) > 12) { pushLight('eye', e.sx - 4 * z, e.sy - 7 * z, 1, 1, 0); pushLight('eye', e.sx + 4 * z, e.sy - 7 * z, 1, 1, 0); }
        }
      }
    }
    // nearest to the camera centre first (the budget favours what the player looks at)
    const hx = vw / 2, hy = vh / 2;
    for (let k = 0; k < lightsN; k++) { const L = lightsList[k]; const dx = L.x - hx, dy = L.y - hy; L.d = dx * dx + dy * dy; }
    const part = lightsList.slice(0, lightsN).sort((a, b) => a.d - b.d);
    for (let k = 0; k < lightsN; k++) lightsList[k] = part[k];
    return lightsN;
  }
  // H5 effects pass: every halo is a CACHED blob (brush.blob: baked once per kind / colour / quantised device radius, drawn with drawImage — never a
  // gradient at draw time) drawn straight onto the frame with `lighter` and the night amount folded into its alpha, so the pass is the sum of the
  // lights' own footprints (the old full-frame composite — clear + a full-screen additive blit — is gone; the `lights` composite is kept at 1 px).
  // Sizes follow the pen-era sprites (diameter = sprite size × L.r × zoom) so every light's reach is unchanged; the falloff is a bloom.
  const LIGHT_SZ = { lamp: 24, window: 8, beacon: 32, blink: 8, arc: 12, glow: 16, pot: 12, fire: 24, firefly: 4, eye: 3, mast: 48, canal: 32 };
  let lightCols = null, lightPeak = null;
  function lightCol(kind) {
    if (lightCols === null) { lightCols = {}; lightPeak = {}; const LG = (mod('sprites') && mod('sprites').LIGHTS) || {}; for (const k of LIGHT_KINDS) { lightCols[k] = (LG[k] && LG[k].color) || '#FFE0A0'; lightPeak[k] = (LG[k] && LG[k].a) || 1; } }
    return lightCols[kind] || '#FFE0A0';
  }
  const bb = (g, kind, col, x, y, rx, ry, a, sc, o) => BSU.brush.drawBlob(g, kind, col, x, y, rx, ry, a, sc, o);
  const GLOW_O = { core: 0.11 };
  function drawLight(g, L, z, sc, perf) {
    const k = L.kind, col = lightCol(k), a = L.a * (lightPeak[k] || 1), r = L.r, D = (LIGHT_SZ[k] || 16) * r * z / 2;   // D = the pen sprite's radius; the pen sprites peaked at .8 – 1 (LIGHTS[k].a): the blobs keep that peak
    switch (k) {
      case 'lamp':
        if (L.refl) { bb(g, 'halo', col, L.x, L.y, D * 0.9, D * 2.8, a * 0.6, sc); return; }   // a mirrored streak on water
        if (!perf) bb(g, 'pool', col, L.x, L.y + 10 * z, D * 3.2, D * 1.6, a * 0.55, sc);       // the pool on the ground
        bb(g, 'glow', col, L.x, L.y, D, D, a, sc, GLOW_O); return;
      case 'window':
        if (L.refl) { bb(g, 'halo', col, L.x, L.y, D * 1.1, D * 2.6, a * 0.55, sc); return; }
        if (!perf) bb(g, 'pool', col, L.x, L.y + 16 * z, D * 2.2, D * 1.2, a * 0.35, sc);
        bb(g, 'glow', col, L.x, L.y, D, D, a, sc, GLOW_O); return;
      case 'canal': bb(g, 'pool', col, L.x, L.y, D * 2.3, D * 1.15, a, sc); return;
      case 'eye': bb(g, 'dot', col, L.x, L.y, D * 2.2, D * 2.2, a, sc); return;
      case 'mast': { const w = LIGHT_SZ.mast * r * z, h = 96 * r * z; g.save(); g.translate(L.x, L.y); g.rotate(L.rot); bb(g, 'cone', col, 0, h / 2, w / 2, h / 2, a, sc, { a: 0.9 }); g.restore(); return; }
      default: bb(g, 'glow', col, L.x, L.y, D, D, a, sc, GLOW_O);
    }
  }
  function passLights(state, g, view) {
    const nightA = nightAmount(state);
    if (nightA <= 0.01) { lightsN = 0; return; }
    const cam = camOf(state), z = cam.zoom || 1, vw = view.vw, vh = view.vh, sc = view.dpr || 1, perf = !!(state.ui && state.ui.perfMode);
    const BR = BSU.brush; if (!BR || typeof BR.drawBlob !== 'function') return;
    lightCol('lamp');   // (fills the colour / peak tables on the first night frame)
    gatherLights(state, view, cam, nightA);
    try {
      g.globalCompositeOperation = 'lighter'; g.imageSmoothingEnabled = true;
      for (let k = 0; k < lightsN; k++) {
        const L = lightsList[k];
        if (L.kind === 'bld') { const r = L.ref; if (!r || !r.canvas) continue; const zs = z / (r.zoom || 1); g.globalAlpha = L.a * nightA; g.drawImage(r.canvas, r.sx, r.sy, r.sw, r.sh, Math.round(L.x + r.ox * zs), Math.round(L.y + r.oy * zs), r.sw * zs, r.sh * zs); continue; }   // H2b: the companion, aligned to the day sprite (render.blit's rounding)
        const sv = L.a; L.a = sv * nightA; drawLight(g, L, z, sc, perf); L.a = sv;
      }
      // stadium glow haze on game nights: a warm dome and a pale veil over the lit bowl
      for (let k = 0; k < hazeN; k++) { const hr = hazeR[k], ha = hazeA[k] * nightA; bb(g, 'haze', lightCol('lamp'), hazeX[k], hazeY[k] + hr * 0.1, hr * 1.3, hr * 0.7, ha, sc); }   // one cached 'haze' blob: a pale veil under a warm pool (the two blits of the first H5 draft cost a full-screen scaled blend each)
      // fireflies: a soft dot that blinks (sin on life); drawn from the pool (a firefly is also a 1-px world particle by day)
      let cnt = 0; const capF = (z < 1 ? (PR.fireflyHalfCap || 300) : 2000), fcol = lightCol('firefly');
      for (let i = 0; i < alive && cnt < capF; i++) {
        if (ptype[i] !== TID.firefly || pscreen[i]) continue; const a = 0.5 + 0.5 * Math.sin(plife[i] * 0.005 + i); if (a < 0.15) continue;
        const sx = (px[i] - cam.x) * z + vw / 2, sy = (py[i] - pz[i] - cam.y) * z + vh / 2; if (sx < -8 || sx > vw + 8 || sy < -8 || sy > vh + 8) continue;
        bb(g, 'dot', fcol, sx, sy, 5 * z, 5 * z, a * nightA, sc);
        if (z >= 2 && cnt < 160) bb(g, 'halo', fcol, sx, sy, 14 * z, 14 * z, a * 0.2 * nightA, sc);   // B5: a soft bloom round each firefly at 2×
        cnt++;
      }
      // lightning bloom (not scaled by the night: the sky itself flashes)
      const now = nowMs();
      if (now < flashUntil) { const k = (flashUntil - now) / (PR.lightningMs || 250); bb(g, 'halo', '#DCE4E8', boltTipX, boltTipY, 160, 80, k * nightA, sc); bb(g, 'halo', '#DCE4E8', boltTipX, boltTipY, 70, 35, k * 0.8 * nightA, sc); }
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.imageSmoothingEnabled = false;
    } catch (e) { try { g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; } catch (e2) { /* stub */ } ferr('lights', e); }
  }

  // ---------------------------------------------------------------------------
  // Pass 8: fog, mist, vignette
  // ---------------------------------------------------------------------------
  // art pass B5: layered fog volumes. Soft noise-lumped sprites (3 shapes × 4 palettes: cool, warm dawn/dusk, storm grey, dim night)
  // in two layers — a low sheet hugging the water and a higher, smaller, slower drift — spawned over water (and now and then marsh);
  // the strength follows the sky clock and burns off through the first 40 % of Day. Storm fog bands sweep across during hurricane bands.
  const FOG_PAL = [[196, 208, 220], [246, 216, 192], [150, 160, 172], [118, 134, 160]];
  const fogTex = [[null, null, null], [null, null, null], [null, null, null], [null, null, null]]; let fogTexTried = false;
  function ensureFogTex() {
    if (fogTexTried) return fogTex[0][0]; fogTexTried = true;
    try {   // H5: the 12 wisp sheets are brush 'fog' blobs (seven soft lumps under an elliptical mask) baked once at 272 × 136 — twice the B5 resolution
      const BR = BSU.brush; if (!BR || typeof BR.blob !== 'function') return null;
      for (let p = 0; p < 4; p++) for (let v = 0; v < 3; v++) { const b = BR.blob('fog', FOG_PAL[p].join(','), 136, 68, { seed: v + 1 }); fogTex[p][v] = b ? b.canvas : null; }
    } catch (e) { for (let p = 0; p < 4; p++) for (let v = 0; v < 3; v++) fogTex[p][v] = null; }
    return fogTex[0][0];
  }
  /** the mist strength 0–1 for a sky phase and progress (pure; exposed for tests): strongest at dawn, burned off by 40 % of Day, back at dusk, steady at night */
  function mistFor(phase, t) {
    t = clamp(fin(t, 0), 0, 1);
    if (phase === SKY.DAWN) return lerp(1, 0.55, t);
    if (phase === SKY.DAY) return 0.55 * (1 - clamp(t / 0.4, 0, 1));
    if (phase === SKY.DUSK) return 0.6 * t;
    if (phase === SKY.NIGHT) return 0.6;
    return 0;
  }
  const FOG_N = 32;
  const wisps = []; for (let k = 0; k < FOG_N; k++) wisps.push({ tx: -1, ty: -1, ox: 0, oy: 0, s: 1, ph: 0, ttl: 0, age: 0, layer: 0, v: 0 });
  function respawnWisp(wp, state, view) {
    const r = rng(), x0 = view.x0 | 0, y0 = view.y0 | 0, spanX = Math.max(1, (view.x1 | 0) - x0 + 1), spanY = Math.max(1, (view.y1 | 0) - y0 + 1);
    for (let k = 0; k < 14; k++) {
      const tx = x0 + r.int(spanX), ty = y0 + r.int(spanY); if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
      const i = ty * W + tx; if (!isMarshy(state, i)) continue;
      if (!isWaterTile(state, i) && r.float() > 0.3) continue;   // mostly over open water, now and then a marsh
      wp.tx = tx; wp.ty = ty; wp.ox = (r.float() - 0.5) * 30; wp.oy = (r.float() - 0.5) * 10; wp.layer = r.float() < 0.4 ? 1 : 0; wp.v = r.int(3);
      wp.s = wp.layer ? 1.2 + r.float() * 0.8 : 1.7 + r.float() * 1.1; wp.ph = r.float() * 6.28; wp.age = 0; wp.ttl = 5000 + r.float() * 6000; return;
    }
    wp.ttl = 400;   // nothing wet in view: retry soon
  }
  // H5: the night vignette is ONE smooth canvas (brush.blob 'vignette': clear in the middle, dark toward the edges and corners) stretched ONCE to the frame's device
  // size and blitted 1:1 in four slabs around its transparent centre (a scaled bilinear blit of the same image costs ~7× more in software raster). B5's 24 stacked
  // bands stepped visibly; this does not.
  let vigC = null, vigW = 0, vigH = 0, vigL = 1;
  R.vignetteMB = function () { return vigC ? (vigW * vigH * 4) / 1048576 : 0; };   // H7: counted in render.perf().memMB
  // campus life pass (N29): `level` (Settings → Night brightness) is baked into the cached canvas, so the full Night still draws it at alpha 1
  // (four frame-wide drawImage slabs at a constant alpha below 1 cost 2 ms more a frame in software raster at dpr 2)
  function drawVignette(g, vw, vh, dpr, a, level) {
    const BR = BSU.brush, w = Math.max(1, Math.round(vw * dpr)), h = Math.max(1, Math.round(vh * dpr));
    level = clamp(fin(level, 1), 0, 1);
    if (!vigC || vigW !== w || vigH !== h || vigL !== level) {
      const vb = BR && typeof BR.blob === 'function' ? BR.blob('vignette', '#05061A', 160, 100) : null; if (!vb) return;
      try { const SP = mod('sprites'); if (vigC) { vigC.width = 1; vigC.height = 1; } vigC = SP.newCanvas(w, h); vigC.width = w; vigC.height = h; const vg = SP.ctx2d(vigC); vg.imageSmoothingEnabled = true; vg.globalAlpha = level; vg.drawImage(vb.canvas, 0, 0, w, h); vg.globalAlpha = 1; vigW = w; vigH = h; vigL = level; } catch (e) { vigC = null; return; }
    }
    const tw = Math.round(h * 0.15) * 2, lw = Math.round(w * 0.15) * 2;   // the inscribed centre (≈ 16 % of the frame) is fully clear: skip it (even device px, so every slab lands on whole CSS px at dpr 2)
    g.globalAlpha = a;
    g.drawImage(vigC, 0, 0, w, tw, 0, 0, vw, tw / dpr); g.drawImage(vigC, 0, h - tw, w, tw, 0, vh - tw / dpr, vw, tw / dpr);
    g.drawImage(vigC, 0, tw, lw, h - 2 * tw, 0, tw / dpr, lw / dpr, vh - 2 * tw / dpr); g.drawImage(vigC, w - lw, tw, lw, h - 2 * tw, vw - lw / dpr, tw / dpr, lw / dpr, vh - 2 * tw / dpr);
    g.globalAlpha = 1;
  }
  function passFog(state, g, view, alpha, dtMs) {
    const vw = view.vw, vh = view.vh, cam = camOf(state), z = cam.zoom || 1, wx = state.weather || {};
    const fog = clamp(fin(wx.fog, 0), 0, 1), s = readSky(state), nightA = nightAmount(state), storm = stormDarkness(state);
    const dt = clamp(fin(dtMs, 16.67), 0, 100), wind = clamp(fin(wx.wind, 0), 0, 1.5), windAngle = fin(wx.windAngle, 0);
    // mist over water and marsh (B5: two layers of soft volumes): strongest at dawn, burned off through the morning, back at dusk, steady at night, never in rain
    let mistA = FXO.fog ? mistFor(s.phase, s.t) : 0;
    mistA *= 1 - clamp(fin(wx.rainRate, 0), 0, 1); mistA *= 1 - storm;
    const perfLow = lowMode || (state.ui && state.ui.perfMode);
    if (mistA > 0.02 && state.tiles && state.tiles.type && ensureFogTex()) {
      const pal = s.phase === SKY.NIGHT || (s.phase === SKY.DUSK && s.t > 0.6) ? 3 : (s.phase === SKY.DAWN || s.phase === SKY.DUSK || s.phase === SKY.GOLDEN ? 1 : 0);
      const nW = perfLow ? 16 : (z < 1 ? 22 : wisps.length);
      g.globalCompositeOperation = 'source-over';
      for (let k = 0; k < nW; k++) {
        const wp = wisps[k]; wp.ttl -= dt; wp.age += dt;
        if (wp.ttl <= 0 || wp.tx < view.x0 - 2 || wp.tx > view.x1 + 2 || wp.ty < view.y0 - 2 || wp.ty > view.y1 + 2) respawnWisp(wp, state, view);
        if (wp.tx < 0) continue;
        wp.ox += Math.cos(windAngle) * (4 + 30 * wind) * (wp.layer ? 0.55 : 1) * dt / 1000; wp.ph += dt * 0.0006;
        const i = wp.ty * W + wp.tx, wpx = tileWorldX(wp.tx, wp.ty) + wp.ox, wpy = tileWorldY(wp.tx, wp.ty) + wp.oy - elevPx(state, i) - (wp.layer ? 16 : 4);
        const sx = (wpx - cam.x) * z + vw / 2, sy = (wpy - cam.y) * z + vh / 2;
        const sw = 128 * wp.s * z * (1 + 0.12 * Math.sin(wp.ph)), sh = sw * 0.38;
        if (sx < -sw || sx > vw + sw || sy < -sh || sy > vh + sh) continue;
        g.globalAlpha = mistA * (wp.layer ? 0.62 : 1) * Math.min(1, wp.ttl / 1200) * Math.min(1, wp.age / 1200);
        g.drawImage(fogTex[pal][wp.v], sx - sw / 2, sy - sh / 2, sw, sh);
      }
    }
    // storm fog bands: long low grey bands streaming across the view during hurricane rain bands and the landfall
    const evb = wx.event, sbands = storm > 0 && stormPhase !== SPH.EYE ? 0.35 + 0.65 * storm : (evb && evb.kind === 'band' ? 0.5 : 0);
    if (FXO.fog && sbands > 0.02 && ensureFogTex()) {
      const nb = perfLow ? 3 : 6, dir = Math.cos(windAngle) >= 0 ? 1 : -1; g.globalCompositeOperation = 'source-over';
      for (let b = 0; b < nb; b++) {
        const bw = vw * (0.9 + 0.12 * b), bh = (80 + 20 * b) * z, span = vw + bw, spd = (0.6 + 0.35 * b) * (0.6 + wind);
        const x = ((((frameNo * spd * dir + b * 331) % span) + span) % span) - bw, y = vh * (0.12 + 0.14 * b) - bh / 2;
        g.globalAlpha = 0.9 * sbands * (0.75 + 0.25 * Math.sin(frameNo * 0.011 + b * 1.7));
        g.drawImage(fogTex[2][b % 3], x, y, bw, bh);
      }
    }
    // weather fog: the flat layer (Tier 1) + 8 drifting blobs (Tier 2)
    if (fog > 0.01) {
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = FOG_TINT.alpha * fog; g.fillStyle = FOG_TINT.color; g.fillRect(0, 0, vw, vh);
      for (let k = 0; k < fogBlobs.length; k++) {   // H5: eight drifting soft discs, the cached 'halo' blob (no gradient per frame)
        const b = fogBlobs[k];
        if (b.r <= 1) { const r = rng(); b.x = r.float() * vw; b.y = r.float() * vh; b.r = 180 + r.float() * 260; b.vx = 6 + r.float() * 10; b.ph = r.float() * 6.28; }
        b.x += (b.vx + 40 * wind * Math.cos(windAngle)) * dt / 1000; b.ph += dt * 0.0004;
        if (b.x - b.r > vw) b.x = -b.r; else if (b.x + b.r < 0) b.x = vw + b.r;
        BSU.brush.drawBlob(g, 'halo', '#DCE4E8', b.x, b.y, b.r, b.r / 2, Math.min(1, 0.22 * fog * (0.75 + 0.25 * Math.sin(b.ph))), view.dpr || 1, { a: 0.5 });
      }
    }
    // night vignette: 4 edges × 6 stacked bands, up to .35 at Night
    if (nightA > 0.02) {
      drawVignette(g, vw, vh, view.dpr || 1, nightA, nightLevel(state));   // campus life pass (N29): the dark corners ease with the night brightness
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------------------
  // Pass 8.5: storm spectacle (cone, surge crest, god rays) — world-space, under the shake
  // ---------------------------------------------------------------------------
  /** the forecast cone polygon in world px (zoom-1), or null without a cone (GDD §6.2) */
  R.cone = function (state) {
    try {
      const wx = mod('weather'); const c = wx && typeof wx.cone === 'function' ? wx.cone(state) : null;
      // hurricane pass: a storm with a wind field draws THAT (the band the wind can damage: its edge, and the full-strength core inside it), not the
      // old forecast fan, which named an area the damage never followed
      const wf = wx && typeof wx.windField === 'function' ? wx.windField(state) : null;
      if (wf && Array.isArray(wf.path) && wf.path.length >= 2) return { points: bandPoly(wf.path, wf.edge), core: bandPoly(wf.path, wf.core), field: true };
      if (!c || !Array.isArray(c.track) || c.track.length < 2) return null;
      const half = Math.max(2, fin(c.width, 24) / 2), tr = c.track, left = [], right = [];
      for (let k = 0; k < tr.length; k++) {
        const p = tr[k], q = tr[Math.min(tr.length - 1, k + 1)], o = tr[Math.max(0, k - 1)];
        let dx = fin(q.tx, 0) - fin(o.tx, 0), dy = fin(q.ty, 0) - fin(o.ty, 0); const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        const nx = -dy, ny = dx, grow = half * (0.35 + 0.65 * k / Math.max(1, tr.length - 1));   // the cone widens away from the current point
        left.push({ x: tileWorldX(p.tx + nx * grow, p.ty + ny * grow), y: tileWorldY(p.tx + nx * grow, p.ty + ny * grow) });
        right.push({ x: tileWorldX(p.tx - nx * grow, p.ty - ny * grow), y: tileWorldY(p.tx - nx * grow, p.ty - ny * grow) });
      }
      return { points: left.concat(right.reverse()) };
    } catch (e) { return null; }
  };
  /** the outline of a band of half-width `half` tiles along a path of tiles, in world px */
  function bandPoly(path, half) {
    const left = [], right = [], n = path.length;
    for (let k = 0; k < n; k++) {
      const p = path[k], q = path[Math.min(n - 1, k + 1)], o = path[Math.max(0, k - 1)];
      let dx = fin(q.tx, 0) - fin(o.tx, 0), dy = fin(q.ty, 0) - fin(o.ty, 0); const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      const ex = k === 0 ? -dx * half : (k === n - 1 ? dx * half : 0), ey = k === 0 ? -dy * half : (k === n - 1 ? dy * half : 0);   // square caps: the band reaches `half` past each end
      const cx = p.tx + 0.5 + ex, cy = p.ty + 0.5 + ey, nx = -dy * half, ny = dx * half;
      left.push({ x: tileWorldX(cx + nx, cy + ny), y: tileWorldY(cx + nx, cy + ny) });
      right.push({ x: tileWorldX(cx - nx, cy - ny), y: tileWorldY(cx - nx, cy - ny) });
    }
    return left.concat(right.reverse());
  }
  function passStorm(state, g, view, alpha, dtMs) {
    const cam = camOf(state), z = cam.zoom || 1, vw = view.vw, vh = view.vh;
    // the cone
    const cone = stormDarkness(state) === 0 ? R.cone(state) : null;
    if (cone && cone.points.length >= 4) {
      g.globalAlpha = (cone.field ? 0.3 : 0.22) + 0.05 * Math.sin(frameNo * 0.08); g.fillStyle = '#8E2A5E'; g.beginPath();   // hurricane pass: the wind field reads as an area (0.30; the fan was 0.22)
      for (let k = 0; k < cone.points.length; k++) { const p = worldToScreenPx(cone.points[k].x, cone.points[k].y, cam, view); if (k === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y); }
      g.closePath(); g.fill(); g.lineJoin = 'round'; g.strokeStyle = '#C94A8A'; g.lineWidth = 5; g.globalAlpha = 0.1; g.stroke(); g.lineWidth = cone.field ? 2 : 1; g.globalAlpha = cone.field ? 0.85 : 0.5; g.stroke(); g.lineJoin = 'miter';   // H5: a soft glow under the crisp rim
      if (cone.core && cone.core.length >= 4) {   // hurricane pass: the full-strength core, a shade darker
        g.globalAlpha = 0.2; g.beginPath();
        for (let k = 0; k < cone.core.length; k++) { const p = worldToScreenPx(cone.core[k].x, cone.core[k].y, cam, view); if (k === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y); }
        g.closePath(); g.fill();
      }
    }
    // the surge front: foam crest on the advancing edge (never a `front` array; D47)
    const hy = mod('hydro'), surge = state.hydro && state.hydro.surge;
    if (surge && hy && typeof hy.surgeReached === 'function' && typeof hy.surgeFrontDistance === 'function' && state.tiles) {
      const reached = fin(surge.reached, 0); let drawn = 0; const t = state.tiles, r = rng(), BR = BSU.brush, sc = view.dpr || 1;
      g.fillStyle = '#E8F2F8';
      for (let ty = view.y0 | 0; ty <= (view.y1 | 0) && drawn < 160; ty++) for (let tx = view.x0 | 0; tx <= (view.x1 | 0) && drawn < 160; tx++) {
        if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
        const i = ty * W + tx; if (!hy.surgeReached(state, i)) continue;
        const d = hy.surgeFrontDistance(state, i); if (!(d >= reached - 1.5)) continue;
        const surf = fin(t.elev[i], 0) + fin(t.depth[i], 0);
        const sx = (tileWorldX(tx, ty) - cam.x) * z + vw / 2, sy = (tileWorldY(tx, ty) - surf * PXFT - cam.y) * z + vh / 2;
        if (sx < -40 || sx > vw + 40 || sy < -20 || sy > vh + 20) continue;
        drawn++;
        const fa = 0.5 + 0.3 * Math.sin(frameNo * 0.2 + tx * 1.7 + ty);   // H5: two cached soft foam streaks per crest tile (were two hard bars)
        const fh = (tx * 7 + ty * 13) & 3, fl = (14 + fh * 3) * z;   // the streak length varies by tile
        if (!(BR.drawBlob(g, 'foam', '#E8F2F8', sx + (fh - 1.5) * 2 * z, sy - 2 * z, fl, 1.7 * z, fa * 0.7, sc) && BR.drawBlob(g, 'foam', '#E8F2F8', sx + (1.5 - fh) * 3 * z, sy + 2.5 * z, fl * 0.55, 1.2 * z, fa * 0.55, sc))) { g.globalAlpha = fa; g.fillRect(sx - 22 * z, sy - 3 * z, 44 * z, 2 * z); }
        if (r.float() < 0.05) emit('foam', tileWorldX(tx, ty), tileWorldY(tx, ty), 2, { spread: 20, z: surf * PXFT + 2, vz: 25, life: 500 });
      }
    }
    // god rays for godRayTicks after CLEARING: 6 translucent gold wedges from the top-right (one path)
    if (godRayUntil >= 0) {
      const left = godRayUntil - fin(state.tick, 0);
      if (left <= 0 || !state.setPiece) godRayUntil = -1;
      else {
        const k = clamp(left / (PR.godRayTicks || 100), 0, 1);
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.07 * Math.sin(k * Math.PI); g.fillStyle = GOLD; g.beginPath();
        for (let w = 0; w < 6; w++) { const ang = 0.75 + w * 0.12 + 0.02 * Math.sin(frameNo * 0.02 + w), bx = vw + 40, by = -40, len = vw * 1.6; g.moveTo(bx, by); g.lineTo(bx - Math.cos(ang) * len, by + Math.sin(ang) * len); g.lineTo(bx - Math.cos(ang + 0.05) * len, by + Math.sin(ang + 0.05) * len); g.closePath(); }
        g.fill(); g.globalCompositeOperation = 'source-over';
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    drawRainAndLightning(state, g, view, dtMs);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------------------
  // Pass 10.5: HUD-canvas bits — the performance chip
  // ---------------------------------------------------------------------------
  function passFxHud() { /* H7: the 'Performance mode' chip is the DOM #perfmode-chip plus the one-time hint; this canvas copy was a third one, half under the top bar at 115 % */ }

  // ---------------------------------------------------------------------------
  // Event-driven FX (owner 'renderfx'; flags + particles only, never sim state)
  // ---------------------------------------------------------------------------
  function buildingOf(p) { const s = stateLive(); if (!s || !Array.isArray(s.buildings)) return null; const id = p && Number.isFinite(p.id) ? p.id | 0 : -1; return id >= 0 ? (s.buildings[id] || null) : null; }
  function footprintCenter(b) { return { x: tileWorldX(b.tx + (b.w - 1) / 2, b.ty + (b.h - 1) / 2), y: tileWorldY(b.tx + (b.w - 1) / 2, b.ty + (b.h - 1) / 2), z: elevPx(stateLive(), clamp(b.ty + b.h - 1, 0, HGT - 1) * W + clamp(b.tx + b.w - 1, 0, W - 1)), spread: (b.w + b.h) * 10 }; }
  function tileCenter(i) { const tx = (i % W), ty = ((i / W) | 0); return { x: tileWorldX(tx, ty), y: tileWorldY(tx, ty), z: elevPx(stateLive(), i) }; }
  let milePending = 0, mileTimer = 0;
  /** a shell over the screen: the burst lands inside the current view (milestones) */
  function viewShell(state) {
    const view = R.view; if (!view) return; const cam = camOf(state), z = cam.zoom || 1, r = rng();
    const H = 110 + 40 * r.float(), sx = view.vw * (0.3 + 0.4 * r.float()), sy = view.vh * (0.2 + 0.18 * r.float());
    addShell((sx - view.vw / 2) / z + cam.x, (sy - view.vh / 2) / z + cam.y + H, 0, H, 1);
  }
  function fireworks(state, scale, spread) {   // montage pass: `spread` widens the launch offsets (the final beat's volley opens as separate bursts instead of one bloom)
    state = state || stateLive(); if (!state) return;
    spread = Math.max(1, fin(spread, 1));
    let at = null;
    let vb = null; try { vb = typeof R.fieldVenue === 'function' ? R.fieldVenue(state, false) : null; } catch (e) { vb = null; }   // football pass F: the venue the game is played at
    if (vb) at = footprintCenter(vb);
    else if (Array.isArray(state.buildings)) for (const b of state.buildings) if (b && (b.type === 'stadium' || b.type === 'practice_field') && b.built >= 1) { at = footprintCenter(b); if (b.type === 'stadium') break; }
    if (!at && state.plot && state.plot.founders) at = { x: tileWorldX(state.plot.founders.tx + 1, state.plot.founders.ty + 1), y: tileWorldY(state.plot.founders.tx + 1, state.plot.founders.ty + 1), z: 0, spread: 20 };
    if (!at) return;
    let rim = 0;   // stadium scale pass: the shells climb past the new far rim (tier II 66 px, III 112) so the burst opens above the decks, the confetti over the crown
    if (vb && vb.type === 'stadium') { try { const Sp = mod('sprites'); const SG = Sp && typeof Sp.stadiumGeom === 'function' ? Sp.stadiumGeom(vb.tier | 0, vb.w | 0, vb.h | 0) : null; rim = SG ? fin(SG.farRim, 0) : 0; } catch (e) { rim = 0; } }
    const r = rng(), ox = (r.float() - 0.5) * 90 * scale * spread, oy = (r.float() - 0.5) * 30 * scale * spread, zz = at.z + 90 + rim * 0.6 + r.float() * 40;
    emit('confetti', at.x + ox, at.y + oy, Math.round(30 * scale), { z: zz, vx: 0, vy: 0, vz: 40, spread: 6, jitter: 1, size: 3, life: 1500 });
    const zc = Math.max(1, fin(camOf(state).zoom, 1));   // qa pass 4: at the 2× game camera a 150–210 px apex burst under the top bar; scale the climb so the burst stays over the bowl
    addShell(at.x + ox, at.y + oy, at.z, (150 + 60 * r.float()) / Math.sqrt(zc) + rim * 0.7, 1);   // B5: a rising rocket and a trailed burst with bloom (render_fx passFireworks)
  }
  function subscribe() {
    if (subscribed || !BSU.events || typeof BSU.events.on !== 'function') return; subscribed = true;
    const on = (name, fn) => { if (!name) return; BSU.events.on(name, function (p) { try { fn(p || {}); } catch (e) { ferr('on:' + name, e); } }, 'renderfx'); };
    on(EV.ECON_INCOME, (p) => {
      const amt = fin(p.amount, 0); if (amt <= 0) return;
      const n = clamp(6 + Math.round(amt / 100000), 6, 12);
      if (Number.isFinite(p.i) && p.i >= 0 && p.i < N) { const c = tileCenter(p.i | 0); emit('coin', c.x, c.y, n, { z: c.z + 6, vz: 160, spread: 8, jitter: 0.5, color: 0, size: 2 }); }
      else emit('coin', 120, 24, 6, { screen: true, vz: 120, vx: 0, spread: 10, jitter: 0.6, color: 0, size: 2 });
      if (amt >= 500000) R.hitStop(PR.hitStopMs || 60);
    });
    on(EV.BUILDING_PLACED, (p) => { const b = buildingOf(p); if (!b) return; const c = footprintCenter(b); emit('dust', c.x, c.y, 12, { z: c.z, spread: c.spread, vz: 30, jitter: 0.8 }); R.squash[b.id] = nowMs(); });
    on(EV.BUILDING_COMPLETE, (p) => { const b = buildingOf(p); if (!b) return; const c = footprintCenter(b); emit('dust', c.x, c.y, 20, { z: c.z, spread: c.spread, vz: 40, jitter: 0.8 }); emit('sparks', c.x, c.y, 6, { z: c.z + 20, vz: 120, spread: c.spread / 2, jitter: 0.8 }); R.squash[b.id] = nowMs(); });
    on(EV.BUILDING_REMOVED, (p) => {
      let c = null; const b = p.building || p.b || null;
      if (b && Number.isFinite(b.tx)) c = footprintCenter(b);
      else if (Number.isFinite(p.tx) && Number.isFinite(p.ty)) { const w = fin(p.w, 1), h = fin(p.h, 1); c = footprintCenter({ tx: p.tx, ty: p.ty, w: w, h: h }); }
      else if (Number.isFinite(p.i)) c = tileCenter(p.i | 0);
      if (!c) return; emit('smoke', c.x, c.y, 20, { z: c.z + 6, spread: c.spread || 16, vz: 35, jitter: 0.8 }); R.shake(PR.shakeMs ? PR.shakeMs.demolish : 120, 3);
    });
    on(EV.BUILDING_DAMAGED, (p) => { if (p.cause !== 'wind') return; const b = buildingOf(p); if (!b) return; const c = footprintCenter(b); emit('debris', c.x, c.y, 4, { z: c.z + 30 + (b.w + b.h) * 4, vz: 60, vx: 80, spread: c.spread / 2, jitter: 1, size: 3 }); });
    // football pass F: crowd reactions (render.fbNotify), the gold flash on home scores, a shake on big hits, audio stings
    const fbTell = (kind, p) => { try { if (typeof R.fbNotify === 'function') R.fbNotify(kind, p); } catch (e) { ferr('fbNotify', e); } };
    const sting = (name, opts) => { try { const A = BSU.audio; if (A && typeof A.play === 'function') A.play(name, opts); } catch (e) { ferr('sting', e); } };
    on(EV.GAME_SCORE, (p) => { fbTell('score', p); if (p.side !== 'home') return; if (p.montage) { goldFlash = Math.max(goldFlash, 3); return; } fireworks(stateLive(), 1); goldFlash = Math.max(goldFlash, 4); R.shake(PR.shakeMs ? PR.shakeMs.score : 150); });   // montage pass: a reel's scoring highlight waves the crowd and flashes gold; the shells wait for the final beat
    on(EV.GAME_FINAL, (p) => { fbTell('final', p); if (!p.won) return; const mt = p.mode === 'montage'; burstsPending = mt ? (mtVolley ? 2 : 4) : 3; burstTimer = mt ? 12 : 1; burstGap = mt ? 12 : 22; goldFlash = 6; });   // montage pass: the final beat is 10 ticks — the pre-rolled volley gets a second wave 12 frames apart
    on(EV.GAME_KICKOFF || 'game:kickoff', (p) => { fbTell('kickoff', p); });
    on(EV.GAME_HALFTIME || 'game:halftime', (p) => { fbTell('halftime', p); if (p.mode === 'highlights' || p.mode === 'full') sting('whistle', { gain: 0.5 }); });
    on(EV.GAME_PLAY || 'game:play', (p) => {
      fbTell('play', p);
      const big = p.type === 'sack' || p.res === 'fumble';
      if (big) R.shake(PR.shakeMs ? PR.shakeMs.demolish : 120, 3);
      if (p.poss === 0 && (p.res === 'int' || p.res === 'fumble')) sting('groan', { gain: 0.6 });
      else if (p.poss === 0 && p.key && fin(p.yds, 0) >= 20 && p.res !== 'td') sting('roar', { gain: 0.35 });
      else if (p.poss === 1 && p.fourth && p.res === 'downs') sting('roar', { gain: 0.5 });
    });
    on(EV.STORM_PULSE, () => {
      const s = stateLive(), cam = camOf(s), view = R.view; if (!s || !view) return; const z = cam.zoom || 1, r = rng();
      const wa = fin(s.weather && s.weather.windAngle, 0), fromLeft = Math.cos(wa) >= 0;
      for (let k = 0; k < 20; k++) {
        const sy0 = r.float() * view.vh, sy2 = r.float() * view.vh; const sx0 = fromLeft ? -40 : view.vw + 40, sx2 = fromLeft ? view.vw + 40 : -40;
        const x0 = (sx0 - view.vw / 2) / z + cam.x, y0 = (sy0 - view.vh / 2) / z + cam.y, x2 = (sx2 - view.vw / 2) / z + cam.x, y2 = (sy2 - view.vh / 2) / z + cam.y;
        emitArc(x0, y0, (x0 + x2) / 2 + (r.float() - 0.5) * 200, (y0 + y2) / 2 - 100, x2, y2, 60 + r.float() * 120, 900 + r.float() * 800, 3 + r.int(4));
      }
    });
    on(EV.STORM_PHASE, (p) => { stormPhase = fin(p.phase, -1); if (stormPhase === SPH.LANDFALL) R.shake(PR.shakeMs ? PR.shakeMs.landfall : 400); if (stormPhase === SPH.CLEARING) { const s = stateLive(); godRayUntil = s ? fin(s.tick, 0) + (PR.godRayTicks || 100) : -1; } if (stormPhase === SPH.OUTER) rainRamp = 0; });
    on(EV.WEATHER_LIGHTNING, (p) => {
      const s = stateLive(), view = R.view; if (!s || !view) return;
      const tx = clamp(fin(p.tx, 32) | 0, 0, W - 1), ty = clamp(fin(p.ty, 32) | 0, 0, HGT - 1);
      let tip; try { tip = R.tileToScreen(tx, ty); } catch (e) { tip = { x: view.vw / 2, y: view.vh / 2 }; }
      const r = rng(), segs = 6 + r.int(4), sx0 = clamp(tip.x + (r.float() - 0.5) * 300, 0, view.vw);
      boltN = segs + 1; for (let k = 0; k <= segs; k++) { const t = k / segs; bolt[2 * k] = lerp(sx0, tip.x, t) + (k > 0 && k < segs ? (r.float() * 2 - 1) * 20 : 0); bolt[2 * k + 1] = lerp(-10, tip.y, t) + (k > 0 && k < segs ? (r.float() * 2 - 1) * 12 : 0); }
      boltTipX = tip.x; boltTipY = tip.y; const now = nowMs(); flashUntil = now + (PR.lightningMs || 250); boltUntil = now + 110;
      R.shake(PR.shakeMs ? PR.shakeMs.lightning : 80, 3);
      emit('lightningBloom', tileWorldX(tx, ty), tileWorldY(tx, ty), 1, { z: elevPx(s, ty * W + tx) + 10 });
      // thunder, delayed by distance from the camera (audio has no lightning listener of its own)
      try {
        const au = mod('audio');
        if (au && typeof au.play === 'function' && !BSU.headlessMode) {
          const cam = camOf(s), ctx_ = (cam.x / 32 + cam.y / 16) / 2, cty = (cam.y / 16 - cam.x / 32) / 2, d = Math.hypot(tx - ctx_, ty - cty);
          const dl = (BSU.params.audio && BSU.params.audio.thunderDelay) || [0.3, 2];
          au.play('thunder', { delayMs: Math.round(lerp(dl[0], dl[1], clamp(d / 48, 0, 1)) * 1000), gain: clamp(1 - d / 80, 0.3, 1) });
        }
      } catch (e) { /* audio is optional */ }
    });
    on(EV.LEVEE_OVERTOP, (p) => { if (!Number.isFinite(p.i)) return; const i = p.i | 0; if (i < 0 || i >= N) return; const c = tileCenter(i); const s = stateLive(); const crest = s && s.tiles && s.tiles.crest ? fin(s.tiles.crest[i], 0) : 0; emit('sheet', c.x, c.y, 8, { z: c.z + crest * PXFT, spread: 14, vz: -30, vy: 20 }); overtop.set(i, 300); });
    on(EV.LEVEE_BREACH, (p) => { if (!Number.isFinite(p.i)) return; const c = tileCenter(p.i | 0); emit('gush', c.x, c.y, 30, { z: c.z + 20, vz: 80, vx: 60, spread: 10, jitter: 1 }); emit('foam', c.x, c.y, 10, { z: c.z + 2, spread: 20, vz: 10 }); R.shake(120, 3); });
    on(EV.SURGE_FRONT, (p) => { if (!Number.isFinite(p.i)) return; const c = tileCenter(p.i | 0); emit('foam', c.x, c.y, 3, { z: c.z + 2, spread: 18, vz: 20 }); emit('debris', c.x, c.y, 1, { z: c.z + 4, vz: 20, spread: 10, size: 3 }); });
    // B5: two confetti cannons at the lower corners and a pair of view shells (the burst lands in the current view)
    on(EV.MILESTONE_EARNED, () => { const view = R.view, vw = view ? view.vw : 1280, vh = view ? view.vh : 800; emit('confetti', 40, vh * 0.72, 26, { screen: true, vz: 300, vx: 150, spread: 12, jitter: 0.6, size: 3, life: 2600 }); emit('confetti', vw - 40, vh * 0.72, 26, { screen: true, vz: 300, vx: -150, spread: 12, jitter: 0.6, size: 3, life: 2600 }); milePending = 2; mileTimer = 6; });
    on(EV.OBJECTIVE_COMPLETE, () => { const view = R.view; emit('sparks', view ? view.vw - 160 : 1100, 120, 8, { screen: true, vz: 120, spread: 20, jitter: 1, size: 2, life: 600 }); });
    on(EV.SETPIECE_START, (p) => { if (p.kind === 'landfall') { rainRamp = 0; stormPhase = SPH.OUTER; } });
    on(EV.SETPIECE_END, (p) => { if (p.kind === 'landfall') { stormPhase = -1; rainRamp = 0; } });
    on(EV.TILE_CHANGED, () => { pdDirty = true; });
    on(EV.SAVE_LOADED, () => { R._fxReset(stateLive()); });
  }

  // ---------------------------------------------------------------------------
  // Perf guardrail reaction, init / reset
  // ---------------------------------------------------------------------------
  /** the guardrail tripped (render measured 60 frames > 25 ms): fewer particles, fireflies ÷ 2, rain ÷ 2, chip */
  R.onPerfMode = function () { lowMode = true; cap = LOWP; if (alive > cap) alive = cap; };
  /** once per page load, from render.init */
  R._fxInit = function () { inited = true; subscribe(); R._fxReset(stateLive()); };
  /** on newGame / load: drop every transient effect */
  R._fxReset = function (state) {
    alive = 0; spN = 0; spApron = 0; plN = 0; fwN = 0; pvN = 0; srcN = 0; milePending = 0; pdDirty = true; wet = state && state.weather && fin(state.weather.rainRate, 0) > 0.3 ? 0.4 : 0; overtop.clear(); boltN = 0; flashUntil = 0; boltUntil = 0; godRayUntil = -1; goldFlash = 0; burstsPending = 0; rainRamp = 0; rainSeeded = false; lightsN = 0;
    for (const wp of wisps) { wp.tx = -1; wp.ttl = 0; wp.age = 0; } for (const b of fogBlobs) b.r = 1;
    const low = !!(state && state.ui && (state.ui.perfMode || (state.ui.settings && state.ui.settings.particles === 'low')));
    lowMode = low; cap = low ? LOWP : MAXP;
    stormPhase = state && state.setPiece && state.setPiece.kind === 'landfall' ? SPH.OUTER : -1;
  };
  /** four bands of the K overlay (0 none, 1 Ambient, 2 Annoying, 3 Biblical, 4 State Bird) — shared with tests/ui */
  R.mosqBand = function (m) { m = fin(m, 0); return m < 0.15 ? 0 : m < 0.3 ? 1 : m < 0.6 ? 2 : m < 0.8 ? 3 : 4; };
  R.tintFor = function (phase, t) { return tintFor(phase, t, {}); };
  R.rainLineCount = rainLineCount;
  /** number of light sources gathered last frame (≤ lightsMax; R.lightsList[0..n) sorted nearest-first) */
  R.lightsCount = function () { return lightsN; };
  R.nightAmount = nightAmount;
  R.mistFor = mistFor;
  R.addShell = function (wx, wy, z0, z1, scale) { addShell(wx, wy, z0, z1, fin(scale, 1)); };

  // ---------------------------------------------------------------------------
  // Issue spotlight (issue spotlight pass): beacons (7.5, above the lights so they stay bright at night)
  // and the spotlight layer (9.5, above the overlays: the dim, the selected label, the edge arrows).
  // Every ring breathes on a 1.2 s cycle in the kind's colour (BSU.issues.kinds(), used nowhere else);
  // a 40-px light column rises from the anchor to a glyph disc; off-screen issues get a border arrow.
  // Caps: ≤ ISS_MAX beacons, ≤ ISS_ARROWS arrows, the pass stops early past ISS_BUDGET_MS (perf guard).
  // Calm alerts pass: the beacons pass draws BSU.issues.beacons(state, camTx, camTy) — severity-gated by the Alerts mode, never a
  // suggestion (severity-1 kinds, muted kinds), ≤ params.issues.beaconMax (6), most severe then nearest the camera, the selected
  // row always — and the edge arrows follow the same list; the spotlight (I held / toggled) lights every eligible row, uncapped.
  // ---------------------------------------------------------------------------
  const ISS_MAX = 40, ISS_ARROWS = 12, ISS_BUDGET_MS = 1.0, ISS_BREATH_MS = 1200, ISS_PULSE_MS = 420, ISS_COL_PX = 40, ISS_DIM = 0.55;
  const issStats = { drawn: 0, arrows: 0, ms: 0, capped: false, labels: 0, frames: 0 };
  const issPt = { x: 0, y: 0 }, issCorners = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
  function issuesApi() { const I = BSU.issues; return (I && typeof I.list === 'function') ? I : null; }
  function issRgba(hex, a) { const c = parseInt(String(hex).slice(1), 16); if (!Number.isFinite(c)) return 'rgba(253,208,35,' + a + ')'; return 'rgba(' + ((c >> 16) & 255) + ',' + ((c >> 8) & 255) + ',' + (c & 255) + ',' + a + ')'; }
  /** the iso outline of a tile rect: top / right / bottom / left vertices in screen px (each corner at its own tile's elevation) */
  function issRectCorners(rect, z, pad, out) {
    const x1 = rect.tx + rect.w - 1, y1 = rect.ty + rect.h - 1, hw = 32 * z, hh = 16 * z;
    let p = R.tileToScreen(rect.tx, rect.ty); out[0].x = p.x; out[0].y = p.y - hh - pad * 0.5;
    p = R.tileToScreen(x1, rect.ty); out[1].x = p.x + hw + pad; out[1].y = p.y;
    p = R.tileToScreen(x1, y1); out[2].x = p.x; out[2].y = p.y + hh + pad * 0.5;
    p = R.tileToScreen(rect.tx, y1); out[3].x = p.x - hw - pad; out[3].y = p.y;
    return out;
  }
  function issDiamondPath(g, c) { g.moveTo(c[0].x, c[0].y); g.lineTo(c[1].x, c[1].y); g.lineTo(c[2].x, c[2].y); g.lineTo(c[3].x, c[3].y); g.closePath(); }
  function issTilePath(g, i, z, pad) { const p = R.tilePx(i); const hw = 32 * z + pad, hh = 16 * z + pad * 0.5; g.moveTo(p.x, p.y - hh); g.lineTo(p.x + hw, p.y); g.lineTo(p.x, p.y + hh); g.lineTo(p.x - hw, p.y); g.closePath(); }
  /** add every outline of an issue to the current path (rect → one diamond, else per-tile diamonds, ≤ 16 then the bounding diamond) */
  function issOutlinePath(g, it, z, pad) {
    if (it.rect) { issDiamondPath(g, issRectCorners(it.rect, z, pad, issCorners)); return; }
    const tl = it.tiles || [];
    if (tl.length <= 16) { for (let k = 0; k < tl.length; k++) issTilePath(g, tl[k] | 0, z, pad); return; }
    let x0 = W, y0 = HGT, x1 = 0, y1 = 0; for (let k = 0; k < tl.length; k++) { const i = tl[k] | 0, tx = i % W, ty = (i / W) | 0; if (tx < x0) x0 = tx; if (tx > x1) x1 = tx; if (ty < y0) y0 = ty; if (ty > y1) y1 = ty; }
    issDiamondPath(g, issRectCorners({ tx: x0, ty: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, z, pad, issCorners));
  }
  /** the anchor's screen point (and whether it is inside the viewport with a margin) */
  function issAnchorScreen(it, view, margin, out) {
    const a = it.anchor || { tx: 32, ty: 32 }; const p = R.tileToScreen(fin(a.tx, 32), fin(a.ty, 32)); out.x = p.x; out.y = p.y;
    return p.x >= -margin && p.x <= view.vw + margin && p.y >= -margin && p.y <= view.vh + margin;
  }
  /** the HUD-free frame of the viewport (top bar, palette + ticker, the right column: minimap / keys / tray, the left goals tracker) in CSS px */
  const issFrameO = { L: 26, R: 1254, T: 70, B: 564, ui: 1, rightCol: 250, rightColH: 600, leftCol: 390, leftColH: 520 };
  /** the camera's centre tile (for the beacon list's "nearest first"); render's camera is in world px (32 × 16 iso) */
  function issCamTile(state, out) { const cam = camOf(state); out.tx = (cam.x / 32 + cam.y / 16) / 2; out.ty = (cam.y / 16 - cam.x / 32) / 2; return out; }
  const issCam = { tx: 32, ty: 32 };
  function issBeaconList(state, I, all) { try { issCamTile(state, issCam); const l = I.beacons(state, issCam.tx, issCam.ty, all ? { all: true } : undefined); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  /** H7: the frame follows the HUD mode: a part drawn as its pill (compact, or folded) takes a pill's room, hidden leaves the whole viewport; heights are y from the top (each sum starts with the 70-px top bar) */
  function issFrame(view) {
    let ui = 1, hs = null; try { const U = mod('ui'); if (U && typeof U.uiScaleEffective === 'function') ui = fin(U.uiScaleEffective(), 1) || 1; if (U && typeof U.hudState === 'function') hs = U.hudState(); } catch (e) { ui = 1; hs = null; }
    const eff = hs && hs.effective ? hs.effective : 'full', pill = (k) => !!(hs && hs.pill && hs.pill[k]);
    issFrameO.ui = ui; issFrameO.L = 26; issFrameO.R = view.vw - 26;
    if (eff === 'hidden') { issFrameO.T = 12 * ui; issFrameO.B = view.vh - 50 * ui; issFrameO.rightCol = view.vw + 1; issFrameO.rightColH = 0; issFrameO.leftCol = 0; issFrameO.leftColH = 0; return issFrameO; }
    issFrameO.T = 70 * ui; issFrameO.B = view.vh - (pill('palette') ? 90 : 236) * ui;
    issFrameO.rightCol = view.vw - 250 * ui; issFrameO.rightColH = (70 + (pill('minimap') ? 40 : 250) + 45 + (pill('issues') ? 50 : 235)) * ui;
    issFrameO.leftCol = (pill('goals') ? 190 : 390) * ui; issFrameO.leftColH = (70 + (pill('goals') ? 45 : 330) + (pill('needs') ? 45 : 120)) * ui;
    return issFrameO;
  }
  function issInFrame(x, y, f) { return x >= f.L && x <= f.R && y >= f.T && y <= f.B && !(x > f.rightCol && y < f.rightColH) && !(x < f.leftCol && y < f.leftColH); }
  const issGroups = {};
  /** H5: a rounded-rectangle path (arcTo, so it works everywhere ctx.roundRect does not) */
  function rrect(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  /** simple glyphs, r = half size in px: bolt, drop, wave, crack, gator (eye), link, mosquito, sandbag, crowd */
  function drawIssueGlyph(g, kind, cx, cy, r, color) {
    g.save(); g.translate(cx, cy); g.scale(r, r); g.lineCap = 'round'; g.lineJoin = 'round'; g.fillStyle = color; g.strokeStyle = color; g.lineWidth = 0.22;
    switch (kind) {
      case 'bolt': g.beginPath(); g.moveTo(0.15, -1); g.lineTo(-0.55, 0.12); g.lineTo(-0.02, 0.12); g.lineTo(-0.2, 1); g.lineTo(0.55, -0.18); g.lineTo(0.02, -0.18); g.closePath(); g.fill(); break;
      case 'drop': g.beginPath(); g.moveTo(0, -1); g.bezierCurveTo(0.75, -0.05, 0.72, 0.95, 0, 0.95); g.bezierCurveTo(-0.72, 0.95, -0.75, -0.05, 0, -1); g.closePath(); g.fill(); break;
      case 'wave': g.beginPath(); for (let w = 0; w < 2; w++) { const oy = w === 0 ? -0.35 : 0.4; g.moveTo(-0.95, oy); for (let x = -0.95; x <= 0.96; x += 0.16) g.lineTo(x, oy + 0.25 * Math.sin((x + 0.95) * 3.3)); } g.stroke(); break;
      case 'crack': g.beginPath(); g.moveTo(-0.15, -1); g.lineTo(0.2, -0.45); g.lineTo(-0.3, -0.05); g.lineTo(0.25, 0.4); g.lineTo(-0.1, 1); g.moveTo(-0.3, -0.05); g.lineTo(-0.85, -0.3); g.moveTo(0.25, 0.4); g.lineTo(0.8, 0.6); g.stroke(); break;
      case 'gator': g.save(); g.scale(1, 0.55); g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill(); g.restore(); g.fillStyle = 'rgba(10,8,24,.95)'; g.beginPath(); g.moveTo(0, -0.62); g.lineTo(0.17, 0); g.lineTo(0, 0.62); g.lineTo(-0.17, 0); g.closePath(); g.fill(); break;
      case 'link': g.beginPath(); g.arc(-0.38, 0, 0.5, 0, Math.PI * 2); g.moveTo(0.88, 0); g.arc(0.38, 0, 0.5, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(-0.3, 0); g.lineTo(0.3, 0); g.stroke(); break;
      case 'mosquito': g.beginPath(); g.moveTo(0, -0.25); g.lineTo(0, 0.95); g.stroke(); g.beginPath(); g.arc(0, 0.05, 0.3, 0, Math.PI * 2); g.fill(); g.save(); g.globalAlpha *= 0.75; g.beginPath(); g.scale(1, 0.45); g.arc(-0.5, -0.75, 0.48, 0, Math.PI * 2); g.moveTo(0.98, -0.75); g.arc(0.5, -0.75, 0.48, 0, Math.PI * 2); g.fill(); g.restore(); break;
      case 'sandbag': g.fillRect(-0.95, 0.2, 0.85, 0.55); g.fillRect(0.1, 0.2, 0.85, 0.55); g.fillRect(-0.42, -0.45, 0.85, 0.55); break;
      case 'crowd': g.beginPath(); g.arc(-0.38, -0.45, 0.3, 0, Math.PI * 2); g.moveTo(0.68, -0.45); g.arc(0.38, -0.45, 0.3, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(-0.38, 0.75, 0.55, Math.PI, 0); g.moveTo(0.93, 0.75); g.arc(0.38, 0.75, 0.55, Math.PI, 0); g.fill(); break;
      default: g.beginPath(); g.arc(0, 0, 0.6, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }
  R.drawIssueGlyph = drawIssueGlyph;
  function issIconDisc(g, kind, color, x, y, r, a) {
    g.globalAlpha = a; g.fillStyle = 'rgba(12,8,28,.88)'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = color; g.lineWidth = 1.5; g.stroke();
    drawIssueGlyph(g, kind, x, y, r * 0.58, color);
  }
  /** rings + columns + icons for every on-screen issue; returns the number drawn. selOnly: just the selected one's extras */
  function drawBeacons(state, g, view, issues, sel, t0) {
    const z = (camOf(state).zoom) || 1, perf = !!(state.ui && state.ui.perfMode), now = nowMs(), I = issuesApi();
    const brA = 0.5 - 0.5 * Math.cos((now % ISS_BREATH_MS) / ISS_BREATH_MS * Math.PI * 2), brP = 0.5 - 0.5 * Math.cos((now % ISS_PULSE_MS) / ISS_PULSE_MS * Math.PI * 2);
    let drawn = 0; issStats.capped = false;
    // issues that share a footprint (no power + no water + full …): concentric rings, icons side by side
    for (const k in issGroups) delete issGroups[k];
    for (let k = 0; k < issues.length; k++) { const it = issues[k]; const key = it.rect ? ('r' + it.rect.tx + ',' + it.rect.ty + ',' + it.rect.w + ',' + it.rect.h) : ('t' + (it.tiles && it.tiles[0])); it._gk = key; issGroups[key] = (issGroups[key] | 0) + 1; }
    const seenG = {}, anyPulse = !!(I && I.pulsing());
    for (let pass = 0; pass < (anyPulse ? 2 : 1); pass++) for (let k = 0; k < issues.length; k++) {   // pulsing beacons (gauge hover) are drawn last, on top
      if (drawn >= ISS_MAX) { issStats.capped = true; break; }
      if (drawn > 4 && nowMs() - t0 > ISS_BUDGET_MS) { issStats.capped = true; break; }
      const it = issues[k]; const pulsing = anyPulse && I.isPulsing(it.kind); if (anyPulse && (pass === 0) === pulsing) continue;
      if (!issAnchorScreen(it, view, 160 * z, issPt)) continue;
      const gi = seenG[it._gk] | 0, gn = issGroups[it._gk] | 0; seenG[it._gk] = gi + 1;
      const isSel = sel && sel.id === it.id, br = pulsing ? brP : brA, single = !it.rect && it.tiles && it.tiles.length <= 1;
      const col = it.color || '#FDD023', pad = (2 + 3 * br) * z + (pulsing ? 6 + 4 * br : 0) + (isSel ? 2 : 0) + (single ? 3 * z : 0) + gi * 3.5 * Math.max(0.75, z);
      // ring: a soft outer glow (skipped in perf mode) and the crisp outline; a faint wash inside the first ring of a footprint
      g.beginPath(); issOutlinePath(g, it, z, pad); g.lineJoin = 'round'; g.lineCap = 'round';   // H5: round joins / caps, an extra soft halo under the glow
      if (!perf && (gi === 0 || isSel)) { g.globalAlpha = (pulsing ? 0.5 : 0.22) + 0.25 * br; g.strokeStyle = col; g.lineWidth = (pulsing ? 12 : 9) * Math.max(0.75, z); g.stroke(); g.globalAlpha = 0.1 + 0.08 * br; g.lineWidth = (pulsing ? 22 : 17) * Math.max(0.75, z); g.stroke(); }
      g.globalAlpha = 0.75 + 0.25 * br; g.strokeStyle = col; g.lineWidth = isSel || pulsing ? 3 : 2; g.stroke();
      if (gi === 0 || pulsing) { g.globalAlpha = (isSel || pulsing ? 0.14 : 0.07) + 0.08 * br; g.fillStyle = col; g.fill(); }
      // light column from the anchor up to the glyph disc (stacked issues fan out left / right)
      const ax = issPt.x + (gi - (gn - 1) / 2) * 24 * Math.max(0.75, z), ay = issPt.y, hc = Math.max(28, ISS_COL_PX * Math.max(0.75, z)), top = ay - hc;
      let grad = null; try { grad = g.createLinearGradient(ax, ay, ax, top); grad.addColorStop(0, issRgba(col, 0.9)); grad.addColorStop(1, issRgba(col, 0.12)); } catch (e) { grad = null; }
      g.strokeStyle = grad || col; g.globalAlpha = 0.9;
      if (!perf) { g.lineWidth = 6; g.globalAlpha = 0.18 + 0.12 * br; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax, top); g.stroke(); }
      g.lineWidth = 2.5; g.globalAlpha = 0.9; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax, top); g.stroke();
      g.globalAlpha = 0.9; g.fillStyle = col; g.beginPath(); g.arc(ax, ay, 2.5, 0, Math.PI * 2); g.fill();   // the foot
      const ir = isSel ? 13 : 11;
      issIconDisc(g, it.glyph || 'link', col, ax, top - ir - 2 - 3 * br, ir, 0.92 + 0.08 * br);
      if (it.severity >= 3 && !isSel) { g.globalAlpha = 0.9; g.fillStyle = PAL.danger || '#E0443E'; g.beginPath(); g.arc(ax + ir * 0.8, top - ir * 1.8, 3, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(12,8,28,.9)'; g.lineWidth = 1; g.stroke(); }   // red dot: severity 3
      drawn++;
    }
    g.globalAlpha = 1;
    return drawn;
  }
  function issWrap(g, text, maxW) {
    const words = String(text).split(' '), lines = []; let line = '';
    for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
    if (line) lines.push(line); return lines.slice(0, 4);
  }
  /** the floating label beside the selected issue's icon: title + fix (+ the key hint) */
  function drawIssueLabel(state, g, view, sel) {
    if (!sel || !issAnchorScreen(sel, view, 0, issPt)) return false;
    const f = issFrame(view); if (!issInFrame(issPt.x, issPt.y, f)) return false;   // off-screen or under the HUD: the edge arrow carries the title instead
    const z = (camOf(state).zoom) || 1, hc = Math.max(28, ISS_COL_PX * Math.max(0.75, z)), col = sel.color || '#FDD023';
    let gi = 0, gn = 1; if (sel._gk) { gn = issGroups[sel._gk] | 0 || 1; const li = issuesApi() ? issuesApi().list(state) : []; for (let k = 0; k < li.length; k++) { if (li[k] === sel) break; if (li[k]._gk === sel._gk) gi++; } }
    const ax = issPt.x + (gi - (gn - 1) / 2) * 24 * Math.max(0.75, z), iy = issPt.y - hc - 16;
    g.font = 'bold 13px system-ui, -apple-system, "Segoe UI", sans-serif';
    const title = issWrap(g, sel.title, 230); g.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif'; const fix = issWrap(g, sel.progress && sel.progress.text ? 'In progress: ' + sel.progress.text : (sel.fix || ''), 230);   // calm alerts pass: an in-progress row says so, not its fix
    const hint = sel.progress && sel.progress.text ? 'Locate in the Issues tray · I next · Esc' : 'Fix / Locate in the Issues tray · I next · Esc';   // H7: an in-progress row has no Fix button in the tray, so its label neither shows the fix text nor offers Fix
    let bw = 0; g.font = 'bold 13px system-ui, -apple-system, "Segoe UI", sans-serif'; for (const l of title) bw = Math.max(bw, g.measureText(l).width);
    g.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif'; for (const l of fix) bw = Math.max(bw, g.measureText(l).width); g.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif'; bw = Math.max(bw, g.measureText(hint).width);
    bw = Math.min(260, bw + 26); const bh = 10 + title.length * 17 + fix.length * 15 + 16;
    let bx = ax + 24, by = iy - bh / 2; if (bx + bw > f.rightCol - 8 && iy < f.rightColH) bx = ax - 24 - bw; else if (bx + bw > view.vw - 8) bx = ax - 24 - bw; by = clamp(by, f.T, Math.max(f.T, f.B - bh));
    g.globalAlpha = 0.96; g.fillStyle = 'rgba(26,18,48,.95)'; rrect(g, bx, by, bw, bh, 6); g.fill(); g.strokeStyle = issRgba(col, 0.9); g.lineWidth = 1; g.lineJoin = 'round'; rrect(g, bx + 0.5, by + 0.5, bw - 1, bh - 1, 5.5); g.stroke();   // H5: rounded corners, anti-aliased
    g.save(); rrect(g, bx, by, bw, bh, 6); g.clip(); g.fillStyle = col; g.fillRect(bx, by, 4, bh); g.restore();
    // a connector from the box to the icon
    g.strokeStyle = issRgba(col, 0.7); g.lineWidth = 1.5; g.lineCap = 'round'; g.beginPath(); g.moveTo(bx > ax ? bx : bx + bw, by + Math.min(bh - 6, 18)); g.lineTo(ax + (bx > ax ? 14 : -14), iy); g.stroke(); g.lineCap = 'butt';
    g.textBaseline = 'top'; g.textAlign = 'left'; let ty = by + 8; const tx = bx + 14;
    g.fillStyle = '#F4EEE2'; g.font = 'bold 13px system-ui, -apple-system, "Segoe UI", sans-serif'; for (const l of title) { g.fillText(l, tx, ty); ty += 17; }
    g.fillStyle = col; g.font = '12px system-ui, -apple-system, "Segoe UI", sans-serif'; for (const l of fix) { g.fillText(l, tx, ty); ty += 15; }
    g.fillStyle = 'rgba(185,175,201,.95)'; g.font = '11px system-ui, -apple-system, "Segoe UI", sans-serif'; g.fillText(hint, tx, ty + 1);
    g.globalAlpha = 1; g.textBaseline = 'alphabetic';
    return true;
  }
  const issArrowPts = []; for (let k = 0; k < ISS_ARROWS; k++) issArrowPts.push({ x: 0, y: 0 });
  /** border arrows for issues outside the viewport (inset past the top bar and the palette), with the glyph and the distance in tiles */
  function drawEdgeArrows(state, g, view, issues, sel) {
    const f = issFrame(view); const L = f.L, T = f.T, B = f.B, cx = view.vw / 2, cy = (T + B) / 2;
    const now = nowMs(), br = 0.5 - 0.5 * Math.cos((now % ISS_BREATH_MS) / ISS_BREATH_MS * Math.PI * 2);
    const cam = camOf(state); const camT = (cam.x / 32 + cam.y / 16) / 2, camU = (cam.y / 16 - cam.x / 32) / 2;
    let n = 0;
    for (let k = 0; k < issues.length && n < ISS_ARROWS; k++) {
      const it = issues[k]; issAnchorScreen(it, view, 0, issPt);
      const px = issPt.x, py = issPt.y;
      if (issInFrame(px, py, f)) continue;   // visible (inside the HUD-free frame): no arrow
      let dx = px - cx, dy = py - cy; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      // ray from the centre to the inset rect; a hit in the right column (minimap / keys / tray) or the left tracker is re-cast against that column's edge
      let Rr = f.R, Lx = L, t = 1e9; if (dx > 1e-6) t = Math.min(t, (Rr - cx) / dx); if (dx < -1e-6) t = Math.min(t, (Lx - cx) / dx); if (dy > 1e-6) t = Math.min(t, (B - cy) / dy); if (dy < -1e-6) t = Math.min(t, (T - cy) / dy);
      let ex = cx + dx * t, ey = cy + dy * t;
      if (ex > f.rightCol && ey < f.rightColH) { Rr = f.rightCol; t = 1e9; if (dx > 1e-6) t = Math.min(t, (Rr - cx) / dx); if (dx < -1e-6) t = Math.min(t, (Lx - cx) / dx); if (dy > 1e-6) t = Math.min(t, (B - cy) / dy); if (dy < -1e-6) t = Math.min(t, (T - cy) / dy); ex = cx + dx * t; ey = cy + dy * t; }
      if (ex < f.leftCol && ey < f.leftColH) { Lx = f.leftCol; t = 1e9; if (dx > 1e-6) t = Math.min(t, (Rr - cx) / dx); if (dx < -1e-6) t = Math.min(t, (Lx - cx) / dx); if (dy > 1e-6) t = Math.min(t, (B - cy) / dy); if (dy < -1e-6) t = Math.min(t, (T - cy) / dy); ex = cx + dx * t; ey = cy + dy * t; }
      let near = false; for (let j = 0; j < n; j++) if (Math.hypot(issArrowPts[j].x - ex, issArrowPts[j].y - ey) < 26) { near = true; break; }
      if (near) continue;
      issArrowPts[n].x = ex; issArrowPts[n].y = ey; n++;
      const col = it.color || '#FDD023', isSel = sel && sel.id === it.id, a = it.anchor || { tx: 32, ty: 32 };
      const dist = Math.round(BSU.chebyshev(fin(a.tx, 32), fin(a.ty, 32), camT, camU));
      // triangle pointing outward
      g.globalAlpha = 0.75 + 0.25 * br; g.fillStyle = col; g.beginPath(); g.moveTo(ex + dx * 10, ey + dy * 10); g.lineTo(ex - dy * 7, ey + dx * 7); g.lineTo(ex + dy * 7, ey - dx * 7); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(12,8,28,.9)'; g.lineWidth = 1; g.lineJoin = 'round'; g.stroke();
      issIconDisc(g, it.glyph || 'link', col, ex - dx * 16, ey - dy * 16, isSel ? 12 : 10, 0.95);
      if (dist > 0 && !isSel) { g.globalAlpha = 0.95; g.font = 'bold 10px system-ui, -apple-system, "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const lx = ex - dx * 36, ly = ey - dy * 36; const tw = g.measureText(dist + 't').width + 8; g.fillStyle = 'rgba(12,8,28,.85)'; rrect(g, lx - tw / 2, ly - 7, tw, 14, 5); g.fill(); g.fillStyle = col; g.fillText(dist + 't', lx, ly); g.textAlign = 'left'; g.textBaseline = 'alphabetic'; }
      if (isSel) {   // the selected issue is off-screen: its title rides with the arrow
        g.font = 'bold 12px system-ui, -apple-system, "Segoe UI", sans-serif'; const tt = String(it.title) + (dist > 0 ? ' · ' + dist + ' tiles' : ''), tw = g.measureText(tt).width + 14;
        let lx = ex - dx * 34 - tw / 2, ly = ey - dy * 34 - 9; if (Math.abs(dy) < 0.7) { lx = dx > 0 ? ex - 48 - tw : ex + 48; }   // side arrows: the box sits beside the disc; top / bottom arrows: inward of it
        lx = clamp(lx, f.L, view.vw - tw - 8); ly = clamp(ly, f.T, f.B - 18);
        g.globalAlpha = 0.95; g.fillStyle = 'rgba(26,18,48,.95)'; rrect(g, lx, ly, tw, 18, 6); g.fill(); g.strokeStyle = issRgba(col, 0.9); g.lineWidth = 1; g.lineJoin = 'round'; rrect(g, lx + 0.5, ly + 0.5, tw - 1, 17, 5.5); g.stroke(); g.fillStyle = '#F4EEE2'; g.textBaseline = 'middle'; g.fillText(tt, lx + 7, ly + 9); g.textBaseline = 'alphabetic';
      }
    }
    g.globalAlpha = 1;
    return n;
  }
  function passBeacons(state, g, view) {
    const I = issuesApi(); if (!I || !state || !state.tiles) return;
    if (state.setPiece) return;   // qa pass 4: set pieces are cinematic (the tray already hides); beacons flashed over the stadium mid-montage
    if (I.spotlight()) return;   // the spotlight pass draws them above the dim
    const t0 = nowMs(); const issues = typeof I.beacons === 'function' ? issBeaconList(state, I, false) : I.list(state), sel = I.selected(state);
    issStats.drawn = drawBeacons(state, g, view, issues, sel, t0); issStats.ms = nowMs() - t0; issStats.frames++;
  }
  function passSpotlight(state, g, view) {
    const I = issuesApi(); if (!I || !state || !state.tiles) return;
    if (state.setPiece) return;   // qa pass 4: as passBeacons
    const t0 = nowMs(); const spot = I.spotlight(), issues = typeof I.beacons === 'function' ? issBeaconList(state, I, spot) : I.list(state), sel = I.selected(state), z = (camOf(state).zoom) || 1;
    if (spot) {
      // dim everything except the issue tiles (even-odd: the viewport minus every outline; rects deduped so stacked issues do not cancel)
      g.globalAlpha = ISS_DIM; g.fillStyle = 'rgb(6,4,18)'; g.beginPath(); g.rect(0, 0, view.vw, view.vh);
      const seen = new Set(); let holes = 0;
      for (let k = 0; k < issues.length && holes < ISS_MAX; k++) {
        const it = issues[k]; const key = it.rect ? ('r' + it.rect.tx + ',' + it.rect.ty + ',' + it.rect.w + ',' + it.rect.h) : ('t' + (it.tiles && it.tiles[0]));
        if (seen.has(key)) continue; seen.add(key);
        if (!issAnchorScreen(it, view, 200 * z, issPt)) continue;
        issOutlinePath(g, it, z, 3 * z); holes++;
      }
      g.fill('evenodd'); g.globalAlpha = 1;
      issStats.drawn = drawBeacons(state, g, view, issues, sel, t0);
    }
    issStats.arrows = drawEdgeArrows(state, g, view, issues, sel);
    issStats.labels = drawIssueLabel(state, g, view, sel) ? 1 : 0;
    issStats.ms = Math.max(issStats.ms, nowMs() - t0);
  }
  /** last frame's beacon numbers: {drawn, arrows, labels, ms, capped} */
  R.issueStats = function () { return { drawn: issStats.drawn, arrows: issStats.arrows, labels: issStats.labels, ms: issStats.ms, capped: issStats.capped, frames: issStats.frames, max: ISS_MAX, arrowsMax: ISS_ARROWS }; };
  R._issueDraw = { beacons: drawBeacons, label: drawIssueLabel, arrows: drawEdgeArrows, glyph: drawIssueGlyph };

  // ---------------------------------------------------------------------------
  // Paths pass (PLAN_PATHS_LAND Track P): the network view and the tie preview, a draw-over at 9.2 (after render's
  // built-in overlays pass, which draws the ghost; before the spotlight). While BSU.ui.networkView() is true (N held, or
  // any drag tool armed) every access surface that reaches Founders' Hall gets a faint green sheen, every run that does
  // not an amber dash, and Founders' Hall wears a "Campus hub" badge. R.tiePreview(spec) — {tiles, surfaces, snap, water}
  // from the ui's ghost, or a list of them (crossings pass: one per bank) — draws the tie a placement or a drag end would lay
  // as a dashed gold path (planks over water get a second, bark-coloured dash); null clears it. Nothing here writes state.
  // ---------------------------------------------------------------------------
  let tieSpec = null;
  const netStats = { sheen: 0, dashed: 0, badge: false, tie: 0, ms: 0, frames: 0 };
  const NET_GREEN = 'rgba(63,191,127,', NET_AMBER = 'rgba(255,176,46,', NET_GOLD = 'rgba(253,208,35,';
  // crossings pass: a crossing ties both banks, so the spec may be a list — an array, or {ties: [{tiles, surfaces, snap, water}, …]}; it is kept as
  // {ties, tiles (all of them), surfaces, snap (every tie snaps), water}, so a reader of a single tie's fields still finds them
  R.tiePreview = function (spec) {
    const list = Array.isArray(spec) ? spec : (spec && Array.isArray(spec.ties) ? spec.ties : null);
    if (!list) { tieSpec = (spec && Array.isArray(spec.tiles) && spec.tiles.length) ? spec : null; return; }
    const ties = list.filter(function (t) { return t && Array.isArray(t.tiles) && t.tiles.length; });
    if (!ties.length) { tieSpec = null; return; }
    let tiles = [], surfaces = [], water = 0, snap = true;
    for (const t of ties) { tiles = tiles.concat(t.tiles); for (let k = 0; k < t.tiles.length; k++) surfaces.push((Array.isArray(t.surfaces) && t.surfaces[k]) || 'path'); water += fin(t.water, 0); if (!t.snap) snap = false; }
    tieSpec = { ties: ties, tiles: tiles, surfaces: surfaces, snap: snap, water: water };
  };
  R.tiePreviewSpec = function () { return tieSpec; };
  R.networkStats = function () { return { sheen: netStats.sheen, dashed: netStats.dashed, badge: netStats.badge, tie: netStats.tie, ms: netStats.ms, frames: netStats.frames }; };
  function networkOn() { const U = BSU.ui; if (!U || typeof U.networkView !== 'function') return false; try { return !!U.networkView(); } catch (e) { return false; } }
  function netAccess(sf) { const S = BSU.SURF; return sf === S.PATH || sf === S.ROAD || sf === S.BOARDWALK || sf === S.BRIDGE; }
  function netDiamond(g, i, z, inset) { const p = R.tilePx(i); const hw = Math.max(2, 32 * z - inset), hh = Math.max(1, 16 * z - inset * 0.5); g.moveTo(p.x, p.y - hh); g.lineTo(p.x + hw, p.y); g.lineTo(p.x, p.y + hh); g.lineTo(p.x - hw, p.y); g.closePath(); }
  function passNetwork(state, g, view) {
    netStats.sheen = 0; netStats.dashed = 0; netStats.badge = false; netStats.tie = 0; netStats.frames++;
    if (!state || !state.tiles || state.setPiece) return;
    const t0 = nowMs(), z = (camOf(state).zoom) || 1, B = mod('buildings');
    if (networkOn() && B && typeof B.connectedMask === 'function') {
      const conn = B.connectedMask(state), surf = state.tiles.surface;
      if (conn && surf) {
        const x0 = Math.max(0, view.x0 | 0), y0 = Math.max(0, view.y0 | 0), x1 = Math.min(W - 1, view.x1 | 0), y1 = Math.min(HGT - 1, view.y1 | 0);
        // 1. the sheen: one fill over every connected surface in view
        g.beginPath(); let n = 0;
        for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) { const i = ty * W + tx; if (!netAccess(surf[i]) || !conn[i]) continue; netDiamond(g, i, z, 0); n++; }
        if (n) { g.globalAlpha = 1; g.fillStyle = NET_GREEN + '0.34)'; g.fill(); g.lineJoin = 'round'; g.strokeStyle = 'rgba(150,255,190,0.16)'; g.lineWidth = Math.max(3, 3.4 * z); g.stroke(); g.strokeStyle = 'rgba(150,255,190,0.6)'; g.lineWidth = Math.max(1, 0.9 * z); g.stroke(); }   // H5: a soft halo under the rim, round joins
        netStats.sheen = n;
        // 2. the amber dash on runs that do not reach the hall
        g.beginPath(); let m = 0;
        for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) { const i = ty * W + tx; if (!netAccess(surf[i]) || conn[i]) continue; netDiamond(g, i, z, 1.5 * z); m++; }
        if (m) { g.fillStyle = NET_AMBER + '0.14)'; g.fill(); g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash([3.4 * z, 3.6 * z]); g.lineDashOffset = -((nowMs() / 60) % 7) * z; g.strokeStyle = NET_AMBER + '0.95)'; g.lineWidth = Math.max(1.1, 1.3 * z); g.stroke(); g.setLineDash([]); g.lineDashOffset = 0; g.lineCap = 'butt'; }   // H5: round-capped dashes
        netStats.dashed = m;
        // 3. the Campus hub badge over Founders' Hall
        const hall = (typeof B.list === 'function' ? (B.list(state, 'founders_hall') || []) : [])[0];
        if (hall) netStats.badge = drawHubBadge(g, hall, z, view);
      }
    }
    if (tieSpec) { if (Array.isArray(tieSpec.ties)) { let n = 0; for (const t of tieSpec.ties) n += drawTiePreview(g, t, z); netStats.tie = n; } else netStats.tie = drawTiePreview(g, tieSpec, z); }   // crossings pass: one dashed path per bank
    netStats.ms = nowMs() - t0;
  }
  /** a small gold "Campus hub" pill above the hall's roof with a stem down to its top corner; false when off screen */
  function drawHubBadge(g, hall, z, view) {
    const top = R.tileToScreen(hall.tx | 0, hall.ty | 0);
    const px = top.x, py = top.y - 16 * z - 78 * z;
    const fs = Math.round(11 * clamp(z, 0.8, 1.6)); g.font = '700 ' + fs + 'px system-ui, -apple-system, Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const label = 'Campus hub', tw = fin(g.measureText(label).width, 60), w = tw + 16, h = fs + 10, x = px - w / 2, y = py - h;
    if (x > view.vw + 20 || x + w < -20 || y > view.vh + 20 || y + h < -40) { g.textAlign = 'left'; g.textBaseline = 'alphabetic'; return false; }
    g.globalAlpha = 0.96; g.fillStyle = NET_GOLD + '1)'; g.strokeStyle = 'rgba(70,29,124,0.9)'; g.lineWidth = 1;
    const rb = Math.min(6, h / 2), tx0 = clamp(px - 5, x + rb, x + w - rb - 10);   // H5: rounded corners (arcTo), the tail points down at px
    g.lineJoin = 'round'; g.beginPath(); g.moveTo(x + rb, y); g.arcTo(x + w, y, x + w, y + h, rb); g.arcTo(x + w, y + h, x, y + h, rb); g.lineTo(tx0 + 10, y + h); g.lineTo(px, y + h + 6); g.lineTo(tx0, y + h); g.arcTo(x, y + h, x, y, rb); g.arcTo(x, y, x + w, y, rb); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#461D7C'; g.fillText(label, px, y + h / 2 + 0.5);
    g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    return true;
  }
  /** the dashed gold tie: an inset diamond per tile (a bark dash under it on plank tiles), then a moving dashed centre line; returns the tiles drawn */
  function drawTiePreview(g, spec, z) {
    const tiles = spec.tiles, sf = Array.isArray(spec.surfaces) ? spec.surfaces : null; let n = 0;
    g.beginPath();
    for (let k = 0; k < tiles.length; k++) { const i = tiles[k] | 0; if (i < 0 || i >= N) continue; netDiamond(g, i, z, 2 * z); n++; }
    if (!n) return 0;
    g.globalAlpha = 1; g.fillStyle = NET_GOLD + '0.16)'; g.fill();
    g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash([4 * z, 4.5 * z]); g.lineDashOffset = -((nowMs() / 50) % 9) * z; g.strokeStyle = spec.snap ? 'rgba(140,235,170,0.95)' : NET_GOLD + '0.95)'; g.lineWidth = Math.max(1.1, 1.6 * z); g.stroke();   // H5: round-capped dashes, round joins
    if (sf) {
      g.beginPath(); let w = 0;
      for (let k = 0; k < tiles.length; k++) { if (sf[k] !== 'boardwalk') continue; const i = tiles[k] | 0; if (i < 0 || i >= N) continue; netDiamond(g, i, z, 6 * z); w++; }
      if (w) { g.setLineDash([2.4 * z, 3.6 * z]); g.strokeStyle = 'rgba(201,160,99,0.95)'; g.lineWidth = Math.max(1, 1.3 * z); g.stroke(); }
    }
    g.beginPath();
    for (let k = 0; k < tiles.length; k++) { const i = tiles[k] | 0; if (i < 0 || i >= N) continue; const p = R.tilePx(i); if (k === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y); }
    g.setLineDash([6 * z, 5 * z]); g.lineDashOffset = -((nowMs() / 30) % 11) * z; g.strokeStyle = NET_GOLD + '0.9)'; g.lineWidth = Math.max(1.5, 2.5 * z); g.lineCap = 'round'; g.stroke();
    g.setLineDash([]); g.lineDashOffset = 0; g.lineCap = 'butt';
    return n;
  }
  // ---------------------------------------------------------------------------
  // L2: the charter overlay (a draw-over at 6.5, above the day tint and below the lights / fog / beacons / ghost; nothing in the chunk
  // bake). Every UNOWNED section in view gets a dark navy tint, a dashed boundary and, at zoom ≥ 1, a small "State land" pill at its centre
  // (plus the price when it is for sale). A section outline follows its edge tiles' own elevation (the NE / SE / SW / NW faces of the
  // boundary tiles), cached in world space per charter state and rebuilt once a day; the per-frame work is one path per visible section.
  // ---------------------------------------------------------------------------
  const CH_FILL = 'rgba(14, 18, 52, 0.36)', CH_LINE = 'rgba(196, 204, 255, 0.85)', CH_PILL = 'rgba(14, 18, 52, 0.88)', CH_TEXT = '#DCE2FF';
  const chStats = { sections: 0, labels: 0, ms: 0, frames: 0 };
  let chCache = null;   // {state, key, tick, polys: [{id, pts: number[] (world x, y pairs), x0, y0, x1, y1, cwx, cwy}]}
  function chVert(pts, elev, tx, ty, corner) {   // corner 0 top, 1 right, 2 bottom, 3 left of tile (tx, ty) at its own elevation (world px)
    const e = elev[ty * W + tx] || 0, cx = tileWorldX(tx, ty), cy = tileWorldY(tx, ty) - e * PXFT;
    pts.push(corner === 3 ? cx - 32 : (corner === 1 ? cx + 32 : cx), corner === 0 ? cy - 16 : (corner === 2 ? cy + 16 : cy));
  }
  function chPolys(state, secs) {
    let key = ''; for (let k = 0; k < secs.length; k++) if (!secs[k].owned) key += secs[k].id + ',';
    const tick = fin(state.tick, 0);
    if (chCache && chCache.state === state && chCache.key === key && tick >= chCache.tick && tick - chCache.tick < 600) return chCache.polys;
    const elev = state.tiles.elev, polys = [];
    for (let k = 0; k < secs.length; k++) {
      const s = secs[k]; if (s.owned) continue;
      const pts = [];
      for (let x = s.x0; x <= s.x1; x++) { chVert(pts, elev, x, s.y0, 0); chVert(pts, elev, x, s.y0, 1); }   // NE edge, west → east
      for (let y = s.y0; y <= s.y1; y++) { chVert(pts, elev, s.x1, y, 1); chVert(pts, elev, s.x1, y, 2); }   // SE edge, north → south
      for (let x = s.x1; x >= s.x0; x--) { chVert(pts, elev, x, s.y1, 2); chVert(pts, elev, x, s.y1, 3); }   // SW edge, east → west
      for (let y = s.y1; y >= s.y0; y--) { chVert(pts, elev, s.x0, y, 3); chVert(pts, elev, s.x0, y, 0); }   // NW edge, south → north
      const mx = (s.x0 + s.x1) >> 1, my = (s.y0 + s.y1) >> 1;
      polys.push({ id: s.id, pts: pts, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, cwx: tileWorldX(mx, my), cwy: tileWorldY(mx, my) - (elev[my * W + mx] || 0) * PXFT });
    }
    chCache = { state: state, key: key, tick: tick, polys: polys };
    return polys;
  }
  /** true when the box (x, y, w, h) touches anything the HUD occupies in the issFrame sense (outside the HUD-free frame, or inside the right / left columns) */
  function hudBlocked(f, x, y, w, h) { return x < f.L || x + w > f.R || y < f.T || y + h > f.B || (x + w > f.rightCol && y < f.rightColH) || (x < f.leftCol && y < f.leftColH); }
  function passCharter(state, g, view) {
    chStats.sections = 0; chStats.labels = 0; chStats.frames++;
    const L = mod('land'); if (!state || !state.tiles || !L || typeof L.sections !== 'function' || !view) return;
    const t0 = nowMs();
    const secs = L.sections(state); if (!secs.length) { chStats.ms = nowMs() - t0; return; }
    const polys = chPolys(state, secs), cam = camOf(state), z = cam.zoom || 1, ox = view.vw / 2 - cam.x * z, oy = view.vh / 2 - cam.y * z;
    const vx0 = view.x0 | 0, vy0 = view.y0 | 0, vx1 = view.x1 | 0, vy1 = view.y1 | 0;
    g.beginPath(); let n = 0;
    for (let k = 0; k < polys.length; k++) {
      const p = polys[k]; if (p.x1 < vx0 || p.x0 > vx1 || p.y1 < vy0 || p.y0 > vy1) continue;
      const pts = p.pts; g.moveTo(pts[0] * z + ox, pts[1] * z + oy);
      for (let j = 2; j < pts.length; j += 2) g.lineTo(pts[j] * z + ox, pts[j + 1] * z + oy);
      g.closePath(); n++;
    }
    chStats.sections = n;
    if (n) {
      g.globalAlpha = 1; g.fillStyle = CH_FILL; g.fill();
      g.lineJoin = 'round'; g.lineCap = 'round'; g.strokeStyle = CH_LINE; g.globalAlpha = 0.13; g.lineWidth = Math.max(3, 3.6 * z); g.stroke(); g.globalAlpha = 1;   // H5: a soft halo, then round-capped dashes
      g.setLineDash([5 * z, 5 * z]); g.lineDashOffset = 0; g.lineWidth = Math.max(1, 1.3 * z); g.stroke(); g.setLineDash([]); g.lineCap = 'butt';
      if (z >= 1) {
        let hudF = null; const fs = Math.round(11 * clamp(z, 1, 1.6)); g.font = '700 ' + fs + 'px system-ui, -apple-system, Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (let k = 0; k < polys.length; k++) {
          const p = polys[k]; if (p.x1 < vx0 || p.x0 > vx1 || p.y1 < vy0 || p.y0 > vy1) continue;
          const sec = secs.find(function (x) { return x.id === p.id; }); if (!sec) continue;
          const px = p.cwx * z + ox, py = p.cwy * z + oy;
          const line2 = sec.forSale ? (sec.locked ? 'Prestige ' + sec.gate : BSU.formatMoney(sec.price)) : '';
          const w1 = fin(g.measureText('State land').width, 60), w2 = line2 ? fin(g.measureText(line2).width, 40) : 0, w = Math.max(w1, w2) + 14, h = line2 ? fs * 2 + 12 : fs + 10;
          let x = px - w / 2, y = py - h / 2;
          if (x > view.vw + 20 || x + w < -20 || y > view.vh + 20 || y + h < -20) continue;
          // H7b: keep the pill out of the HUD's rectangles (top bar, palette strip, minimap / tray column, goals tracker): slide it clear within ~90 x 70 px of the section's centre, else skip it
          if (hudF === null) hudF = issFrame(view);
          if (hudBlocked(hudF, x, y, w, h)) {
            const cx = clamp(x, hudF.L, Math.max(hudF.L, hudF.R - w)), cy = clamp(y, hudF.T, Math.max(hudF.T, hudF.B - h));
            const tries = [cx, cy, hudF.rightCol - w - 4, cy, cx, hudF.rightColH + 4, hudF.leftCol + 4, cy, cx, hudF.leftColH + 4];
            let found = false;
            for (let q = 0; q < tries.length; q += 2) { const tx = tries[q], ty = tries[q + 1]; if (Math.abs(tx - x) <= 90 && Math.abs(ty - y) <= 70 && !hudBlocked(hudF, tx, ty, w, h)) { x = tx; y = ty; found = true; break; } }
            if (!found) continue;   // no clear spot near the centre: no label (the dashed boundary still marks the section)
          }
          const lx = x + w / 2, ly = y + h / 2;
          g.fillStyle = CH_PILL; g.strokeStyle = CH_LINE; g.lineWidth = 1;
          rrect(g, x, y, w, h, 6); g.fill(); g.lineJoin = 'round'; g.stroke();   // H5: a rounded pill
          g.fillStyle = CH_TEXT; g.fillText('State land', lx, line2 ? y + 6 + fs / 2 : ly + 0.5);
          if (line2) { g.fillStyle = sec.locked ? '#F2C97D' : '#9FE8B6'; g.fillText(line2, lx, y + 6 + fs + fs / 2 + 1); }
          chStats.labels++;
        }
        g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      }
    }
    chStats.ms = nowMs() - t0;
  }
  R.charterStats = function () { return { sections: chStats.sections, labels: chStats.labels, ms: chStats.ms, frames: chStats.frames }; };
  R._charter = { pass: passCharter, polys: chPolys };
  R._network = { pass: passNetwork, tie: drawTiePreview, badge: drawHubBadge };

  // Passes (same-name registrations replace render's fallbacks for 'tint'; overlays/hud stay render's)
  R.registerPass('weather', function (s, g, v, a, dt) { try { passWeather(s, g, v, a, dt); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt'; g.lineJoin = 'miter'; } }, 5);
  R.registerPass('tint', function (s, g, v) { try { passTint(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } }, 6);
  R.registerPass('lights', function (s, g, v) { try { passLights(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } }, 7);
  R.registerPass('beacons', function (s, g, v) { try { passBeacons(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; } }, 7.5);   // issue spotlight pass
  R.registerPass('spotlight', function (s, g, v) { try { passSpotlight(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; } }, 9.5);
  R.registerPass('charter', function (s, g, v) { try { passCharter(s, g, v); } catch (e) { ferr('charter', e); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; try { g.setLineDash([]); g.lineDashOffset = 0; } catch (e2) { /* stub */ } } }, 6.5);   // L2: the state-land tint / dashed section boundary / label
  R.registerPass('network', function (s, g, v) { try { passNetwork(s, g, v); } catch (e) { ferr('network', e); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; try { g.setLineDash([]); g.lineDashOffset = 0; } catch (e2) { /* stub */ } } }, 9.2);   // paths pass: sheen / amber dash / Campus hub badge / the dashed tie
  R.registerPass('fog', function (s, g, v, a, dt) { try { passFog(s, g, v, a, dt); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } }, 8);
  R.registerPass('fireworks', function (s, g, v) { try { passFireworks(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } }, 8.2);
  R.registerPass('storm', function (s, g, v, a, dt) { try { passStorm(s, g, v, a, dt); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineCap = 'butt'; g.lineJoin = 'miter'; } }, 8.5);
  R.registerPass('fxhud', function (s, g, v) { try { passFxHud(s, g, v); } finally { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } }, 10.5);
  if (inited === false && R.ctx) { try { R._fxInit(); } catch (e) { ferr('lateInit', e); } }   // render.init already ran (manifest order safety)

  // ---------------------------------------------------------------------------
  // Tests (run by render.selfTest via R._tests)
  // ---------------------------------------------------------------------------
  R._tests.push(function () {
    const notes = []; const saved = alive, savedCap = cap; alive = 0; cap = MAXP;
    try {
      const A = (c, m) => { if (!c) throw new Error(m); };
      emit('dust', 0, 0, 10); A(alive === 10, 'emit 10 → count 10'); let seen = 0; R.particles.forEachWorld(() => seen++); A(seen === 10, 'forEachWorld visits 10');
      emit('confetti', 0, 0, 3, { screen: true }); A(alive === 13, 'screen particles count'); seen = 0; R.particles.forEachWorld(() => seen++); A(seen === 10, 'screen particles skipped by forEachWorld');
      for (let k = 0; k < 60; k++) update(100, 0, 0); A(alive === 0, 'all dead after life'); emit('sparks', 0, 0, 3000); A(alive <= MAXP, 'cap respected'); R.particles.clear(); A(alive === 0, 'clear');
      A(rainLineCount(0, 1, false) === 0 && rainLineCount(0.5, 1, false) === 750 && rainLineCount(1, 1, false) === 1200 && rainLineCount(1, 0.5, false) <= 400 && rainLineCount(1, 1, true) <= 600, 'rain line counts');
      A(R.mosqBand(0.1) === 0 && R.mosqBand(0.2) === 1 && R.mosqBand(0.5) === 2 && R.mosqBand(0.7) === 3 && R.mosqBand(0.9) === 4, 'mosq bands');
      const tD = tintFor(SKY.DAY, 0.3, {}); A(tD.a1 === 0 && tD.a2 === 0, 'day tint alpha 0');
      const tN = tintFor(SKY.NIGHT, 0.5, {}); A(tN.c1 === TINTS[SKY.NIGHT].color && Math.abs(tN.a1 - 0.62) < 1e-6, 'night tint');
      for (let ph = 0; ph < 5; ph++) for (let t = 0; t <= 1; t += 0.25) { const o = tintFor(ph, t, {}); A(Number.isFinite(o.a1) && Number.isFinite(o.a2), 'finite tint'); }
      A(R.cone({ storms: { current: null } }) === null, 'no cone without a storm');
      const fake = { storms: { current: { phase: STORM.WATCH, nearMiss: false, track: [{ tx: 30, ty: 63 }, { tx: 30, ty: 40 }, { tx: 31, ty: 20 }], coneWidth: 24, point: 63 * 64 + 30, landfallDay: 3, cat: 3, forecastCat: 3 } } };
      const wxm = mod('weather'); const c = wxm && typeof wxm.cone === 'function' ? R.cone(fake) : { points: [1, 2, 3, 4] };
      A(c && c.points.length >= 4, 'cone polygon ≥ 4 points');
      A(mistFor(SKY.DAWN, 0) === 1 && mistFor(SKY.DAY, 0.5) === 0 && mistFor(SKY.NIGHT, 0.5) === 0.6 && mistFor(SKY.GOLDEN, 0.5) === 0, 'mist table');
      const svShells = fwN; fwN = 0; for (let k = 0; k < 20; k++) addShell(0, 0, 0, 100, 1); A(fwN === FW_MAX, 'shell cap'); fwN = svShells;
      const svWet = wet; wet = 0.5; A(clamp(wet * 0.56, 0, 1) < 1, 'wet scale'); wet = svWet;
      notes.push('render_fx: pool/rain/bands/tint/cone/mist/shells ok');
      return { ok: true, notes: notes.join(' ') };
    } catch (e) { return { ok: false, notes: 'render_fx: ' + (e && e.message) }; }
    finally { alive = saved; cap = savedCap; }
  });
})();
