'use strict';
// =============================================================================
// render.js — BSU.render: camera, the 8×8-tile chunk cache, the live water pass, the depth-sorted
// entity pass, the frame pipeline (passes 5–10 are a plain registry that render_fx.js fills), screen
// shake / hit-stop, screen↔world. Owner of `state.ui.camera` (saved) and `state.ui.perfMode`.
// Implements GDD §12.1 (projection, chunks, water), §12.3 (terrain variants, trees), §12.7 (juice),
// §11.7 (camera), §15.3 (perf); ARCHITECTURE §6.2 (camera API), §6.3 (pass order), §6.5 (guardrail).
// Decisions recorded in docs/INTEGRATION_NOTES.md '## render.js'. No DOM at definition time.
// Entry.draw signature is draw(entry, ctx, view, alpha) (the entry is passed first so no per-frame
// closures are allocated); render_fx's lights pass reads `ax, ay, elev, ref, kind` from drawList.
// Built-in fallbacks for the 'tint', 'overlays' and 'hud' passes, `minimap` and `postcard` exist so the
// game is playable before render_fx.js; render_fx replaces them by registering the same pass names.
// H5 effects pass: `fillDiamond` is an anti-aliased path, the placement ghost / drag run / connector tie are `ghostTiles` (one union path fill + a rounded inset outline), the cursor
// ring and the radius outline carry a soft halo and round joins, world particles are drawn by kind (`drawParticle`: cached blobs for the soft ones, AA shapes for the hard ones),
// swimmer ripples are `ring` blobs, the lights composite is 1 px (render_fx blits blobs straight onto the frame), and `perf().passMs` reports the smoothed cost of every stage / pass
// (`passFn(name)` returns a registered pass for tests and perf tools).
// =============================================================================
(function () {
  const BSU = window.BSU;
  const M = (BSU.render = BSU.render || {});
  const PR = BSU.params.render, PAL = BSU.params.palette;
  const T = BSU.T, SPR = BSU.SPR, SKY = BSU.SKY, FLAG = BSU.FLAG, SURF = BSU.SURF, OV = BSU.OV;
  const TW = 64, TH = 32, PXFT = 6;
  let W = 64, HGT = 64, N = 4096, CXN = 8, CYN = 8, NCH = 64;   // L1: the live map size and its chunk grid (CXN × CYN chunks of CS tiles); refreshed in the BSU.onMap below
  const CW = PR.chunkW || 512, CHH = PR.chunkH || 416, CS = 8;
  const CHH_E = CHH + 80;   // H7b: a chunk on the map's south-east / south-west edge (nothing below it to cover the overflow) is 80 px taller: the sunken edge row and its skirt run to ~470 px, and the 416-px canvas cut them off in straight rectangles
  const ZOOMS = [0.5, 1, 2];   // the three MASTER zooms: the atlas bakes sprites at 1× / 2× (0.5× reads the 1× entry) and the chunks are baked once at 1×
  // hud + zoom pass: the player's zoom steps (params.ui.zoomSteps). Nothing is baked per step: a step draws the nearest master ≥ it
  // (2 for 1.25–2.5, 1 for 0.65–1, 0.5 at 0.5) scaled by step/master with image smoothing on whenever that scale is not 1.
  const STEPS = (function () { const src = (BSU.params.ui && Array.isArray(BSU.params.ui.zoomSteps)) ? BSU.params.ui.zoomSteps : [0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5]; const a = src.filter(function (z) { return Number.isFinite(z) && z > 0; }).slice().sort(function (p, q) { return p - q; }); return a.length ? a : ZOOMS.slice(); })();
  const WATER_FLAGS = FLAG.BAYOU | FLAG.OPEN_WATER;
  let WORLD_X = [-2016, 2016], WORLD_Y = [-84, 2040];   // clamp extents at zoom 1 — computed from the live map size in the BSU.onMap below (params.render.worldX / worldY are the 64 × 64 values)
  const MARGIN = PR.cameraMargin || 200, LERP = PR.cameraLerp || 0.15;
  const BG = '#0E1230';
  const GOLD = PAL.gold || '#FDD023', GOLD_HI = PAL.goldHi || '#FFE680';
  const WATER_SHALLOW = PR.waterShallow || PAL.shallows || '#6FA895', WATER_DEEP = PR.waterDeep || PAL.waterNight || '#1B3A3A';
  const MOSS_LIVE = (BSU.sprites && typeof BSU.sprites.ramp === 'function') ? BSU.sprites.ramp('moss')[3] : (PAL.moss || '#9BAA8A');   // art pass B2: the live moss strokes share the moss ramp
  const C = {                                   // local constants the GDD states but params does not carry
    chunkMB: 0.85, chunkIdleFrames: 600, firstBakeMs: 150, spriteGcEvery: 300, cliffMin: 6, cliffMax: 96,
    reedPct: 25, waterCap: 300, waterCapZoom: 420, waterCapSurge: 700, sparkleEvery: 8, agentAnimDiv: 6, gatorAnimDiv: 8,
    titleDriftX: 0.25, titleDriftY: 0.12, squashScale: 1.15, sinkTiltDeg: 2, bubbleLift: 4,
    mossMin: 6, mossMax: 10, mossSway: 3, overlayAlpha: 0.45, ghostAlpha: 0.45, ghostSpriteAlpha: 0.6,
    shadowAlpha: 0.22, shadowColor: '#0A0718',         // design pass: ground shadows under buildings and trees
    tuftPct: 34, patchPct: 5,                           // art pass B1: grass tufts / clover-dirt-limestone patches per 100 open grass tiles
    shrubPct: 38,                                       // art pass B2: moss-draped understory shrubs per 100 open marsh-edge tiles
    hdWaterLiveA: 0.2                                   // H1: the live water pass's fill alpha over an HD-baked water tile (the surface look is in the chunk)
  };
  const hash = (BSU.rng && BSU.rng.hash) ? BSU.rng.hash : function (a, b) { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; };
  const fin = (v, d) => (Number.isFinite(v) ? v : d);
  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  function nowMs() { try { return performance.now(); } catch (e) { return Date.now(); } }
  function rerr(where, e) { try { BSU.error('render', where, e); } catch (err) { /* under SELFTEST BSU.error throws: let it propagate to the harness */ if (BSU.SELFTEST) throw err; } }
  const S = () => BSU.sprites;                      // the atlas (always loaded before render by manifest order)
  const mod = (name) => BSU[name] || null;

  // ---------------------------------------------------------------------------
  // Private state (closure; rebuilt in reset). D46: nothing on M mirrors sim state.
  // ---------------------------------------------------------------------------
  let root = null, camera = null;
  let followVehicle = null;   // predicate(vehicle, state) → the camera tracks the first matching state.vehicles entry (progress: the lead pirogue)
  let app = null, canvas = null, ctx = null, inited = false;
  let vw = 1280, vh = 720, dpr = 1, lastRectW = -1, lastRectH = -1;
  const comp = { tint: null, lights: null, fog: null };
  // H7b: the terrain composite cache. Drawing the ~35 visible chunk canvases is the biggest raster cost of a frame (each blit reads a 0.85–3.4 MB canvas; ~60 % of it is the
  // transparent corner of a diamond, so a viewport is covered ~3× over). While the camera, the zoom, the window and every visible chunk canvas stay put, that layer is
  // identical frame after frame, so it is drawn ONCE into a frame-sized opaque canvas (BG + the chunks, exactly the operations the direct path runs) and each following frame
  // blits that one canvas 1:1. A moving camera (or a shake) never touches it; the canvas is freed after 4 s of continuous motion.
  const TC = { c: null, g: null, w: 0, h: 0, ok: false, epoch: -1, x: NaN, y: NaN, z: NaN, vw: 0, vh: 0, dpr: 0, sm: false, still: 0, moving: 0, hits: 0, builds: 0 };
  let chunkEpoch = 0;   // bumps whenever a VISIBLE chunk canvas is (re)baked or dropped: the cache's content stamp
  // chunk cap settle (H7c): a visible chunk whose master-2 upgrade cannot fit under the HD byte cap even after every off-screen chunk is evicted is marked `noFit = capEpoch`
  // and is not retried until capEpoch moves: it bumps when bytes are freed (a chunk dropped), the visible set changes, the HD target / zoom / dpr changes or the cap changes.
  // Without it a still camera at the cap upgraded one chunk, evicted another visible one, re-baked that at master 1 and upgraded it again, every frame (every bake bumped chunkEpoch)
  // visEpoch moves only with the view (visible set, zoom, dpr, HD target, cap): a ring chunk evicted for bytes or idleness (`ringOff = visEpoch`) is not pre-baked again until it does
  let capEpoch = 0, visEpoch = 0, lastCapB = 0, lastVisSig = 0, hrWant = -1, hrMaster = -1, hrZoom = NaN, hrDpr = NaN;
  const HD_FILL = 0.95;   // upgrades and the ring pre-bake stop at this share of the cap: the rest stays free for the master-1 bakes of newly visible chunks (no latch from a marginal overflow)
  let bgSkipped = false;   // the frame's BG fill was left to the chunk pass (a cache hit covers every pixel)
  let chunks = new Array(NCH);   // one table, NCH = CXN × CYN slots (allocChunks fills it; the BSU.onMap below resizes it per game)
  let dirtyBits = new Uint8Array(NCH);
  let candI = new Int32Array(NCH), candD = new Float64Array(NCH);   // chunkPass candidates
  let frameNo = 0, alphaNow = 0, zoomNow = 1, atlasZoom = 1, frameSmooth = false, firstFrame = true, bakesThisFrame = 0;   // hud + zoom pass: zoomNow is the EXACT live zoom (every screen↔world transform uses it); atlasZoom is the master the sprites / tees / sheets are fetched at; frameSmooth = zoomNow !== atlasZoom
  let frameDt = 1 / 60, simSpeed = 1, poseX = 0, poseY = 0;
  // H0 pipeline pass: hdOn = at least one HD family is registered (sprites.registerHD); hdMaster = the master HD families are
  // fetched at (2 when zoom × dpr ≥ params.art.hd.masterAt or the sprite master is already 2, else 1); hdChunkWant = the master the
  // chunk bake targets (2 only while hdOn && hdMaster === 2 && no cap tripped — so the shipped game bakes 1× chunks exactly as before)
  let hdOn = false, hdMaster = 1, hdMasterHalf = 1, hdChunkWant = 1, hdFallbackChunks = false, hdBakesThisFrame = 0, bakeM = 1, debugHDOn = false, debugTile = -1, lastUpgrade = -1;
  // H1 terrain + water pass: hdTerrain = the `tile` family is HD (sprites_terrain.js registered its painters), which switches the bake to the HD
  // tile variants (block position bits for every type, a deep bit for water, 1–5 px terrace steps as cliff sprites), the brush strokes for the
  // paths / roads / decks, the toned curve colours, deck canvases at the chunk's master and the lighter live water tint over the baked surface
  let hdTerrain = false, hdEnv1 = null, hdEnv2 = null;
  function hdEnvOf(g) { const B = BSU.brush; if (!B) return null; if ((g._bs || 1) === 2) return hdEnv2 || (hdEnv2 = B.env(2)); return hdEnv1 || (hdEnv1 = B.env(1)); }
  const FRAME_MS = 1000 / 60;   // movement pass: last frame's real seconds, the game speed (≥ 1) and the drawn position poseAgent leaves for pushMover
  const view = { vw: 1280, vh: 720, dpr: 1, x0: 0, y0: 0, x1: 63, y1: 63 };
  let shakeUntil = 0, shakePx = 0, hitStopUntilMs = 0;
  const flashes = [];
  let siteSpec = null;   // movement and scale pass: M.siteOutline
  let ghostSpec = null, overlayFadeStart = 0;
  const passes = [];                                 // {name, fn, order, builtin}
  const passMs = Object.create(null);
  /** H5: fold the time since `t0` into passMs[name] (EMA .1) and return now, so the next stage reads one clock call */
  function passTick(name, t0) { const t = nowMs(); const v = passMs[name]; passMs[name] = v === undefined ? t - t0 : v + (t - t0 - v) * 0.1; return t; }
  const gates = new Map();                           // tile → {closed, t0 (frameNo)}
  const perfRing = new Float32Array(PR.perfFrames || 60); let perfI = 0, perfFilled = false, perfTripped = false;
  let frameMs = 0, drawCalls = 0, agentsDrawn = 0, particlesDrawn = 0, waterDrawn = 0, decksDrawn = 0;
  let movedFlag = 0;                                 // 0 none, 1 programmatic, 2 by user (camera:moved once per frame)
  const camEvent = { x: 0, y: 0, zoom: 1, byUser: false };
  let cypStamp = new Uint16Array(N); let cypGen = 0;   // cypress adjacency marks for the knees decoration
  const colorCache = new Map();
  let birdTiles = null, birdTilesFrame = -1000;
  // art pass B4: gators lunge while an agent flees from them; critters get a heading from their last distinct step
  const fleeStamp = new Int32Array(64).fill(-1), crX = new Float32Array(64), crY = new Float32Array(64), crDX = new Float32Array(64), crDY = new Float32Array(64);
  function critFrame(sp, c, k) {
    const j = k & 63; if (c.tx !== crX[j] || c.ty !== crY[j]) { crDX[j] = c.tx - crX[j]; crDY[j] = c.ty - crY[j]; crX[j] = c.tx; crY[j] = c.ty; }
    const d8 = typeof sp.fbDir === 'function' ? sp.fbDir(crDX[j], crDY[j]) : 1;
    if (c.kind === 'nutria' && typeof sp.critterFrame === 'function') return sp.critterFrame('nutria', fin(c.frame, 0), d8);
    if (c.kind === 'spoonbill' && typeof sp.birdFrame === 'function') return sp.birdFrame('spoonbill', k, frameNo, d8, true);
    return fin(c.frame, 0) & 1;
  }
  let minimapEl = null;
  const MM = { base: null, tex: null, img: null, lut: null, sig: '', ovKey: '', renders: 0, draws: 0, skips: 0, rgb: null, wat: null, geo: null };   // the minimap's cache
  BSU.onMap(function (m) {   // L1: the live map size; the chunk table, the world clamp extents and every N-sized scratch follow it (inside BSU.setMap, before any allocation)
    W = m.W; HGT = m.H; N = m.N; CXN = m.CX; CYN = m.CY; NCH = m.NCH;
    WORLD_X = [-(W - 1) * 32, (W - 1) * 32]; WORLD_Y = [-84, (W + HGT - 2) * 16 + 24];
    for (let k = 0; k < chunks.length; k++) if (chunks[k]) dropChunk(chunks[k]);
    chunks.length = NCH; dirtyBits = new Uint8Array(NCH); candI = new Int32Array(NCH); candD = new Float64Array(NCH);
    cypStamp = new Uint16Array(N); cypGen = 0;
    view.x0 = 0; view.y0 = 0; view.x1 = W - 1; view.y1 = HGT - 1;
    MM.base = null; MM.tex = null; MM.img = null; MM.rgb = null; MM.wat = null; MM.sig = ''; MM.ovKey = '';
    allocChunks();
  });
  let nanReported = false;
  const info = { phase: 1, day: 0, month: 1, dom: 1, wind: 0, barrierClosed: false, toppleIds: null, bloom: false, autumn: false, perfMode: false };

  // Draw-list pool (ARCHITECTURE §6.3; preallocated, insertion-sorted)
  const pool = []; let count = 0;
  let keys = new Float64Array(2048), order = new Int32Array(2048);
  const list = [];
  M.drawList = list;
  M.alpha = 0; M.frameNo = 0; M.hoverTile = -1; M.squash = {}; M.titleDrift = false; M.autoCamera = !!(BSU.params && BSU.params.render && BSU.params.render.autoCamera); M._tests = M._tests || []; M.teesEnabled = true;   // tee pass switch (perf A/B)
  M.particleColors = [GOLD, '#FFFFFF', WATER_SHALLOW, '#C9B47C', PAL.danger || '#E0443E', PAL.azalea || '#E75480', PAL.moss || '#9BAA8A', '#9A8A7A', PAL.purpleHi || '#7F5BC5', '#FFB347', '#7FD4FF', PAL.good || '#3FBF7F', '#444444', PAL.cypressAutumn || '#C7692B', GOLD_HI, PAL.waterBlue || '#4FA3D6'];
  if (!M.particles) M.particles = { emit() {}, count() { return 0; }, clear() {}, forEachWorld() {} };   // replaced by render_fx.js
  Object.defineProperty(M, 'hitStopUntil', { get: function () { return hitStopUntilMs; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'camera', { get: function () { return camera; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'ctx', { get: function () { return ctx; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'canvas', { get: function () { return canvas; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'view', { get: function () { return view; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'ghostSpec', { get: function () { return ghostSpec; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'flashes', { get: function () { return flashes; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'composites', { get: function () { return comp; }, enumerable: true, configurable: true });
  Object.defineProperty(M, 'overlayFadeStart', { get: function () { return overlayFadeStart; }, enumerable: true, configurable: true });

  // ---------------------------------------------------------------------------
  // Pure camera math (shared by the live API and selfTest; `cam` is any {x, y, zoom, …} object)
  // ---------------------------------------------------------------------------
  /** snap a zoom to the nearest allowed step (params.ui.zoomSteps) */
  function snapZoom(z) { z = fin(z, 1); let best = 1, bd = Infinity; for (let k = 0; k < STEPS.length; k++) { const d = Math.abs(STEPS[k] - z); if (d < bd) { bd = d; best = STEPS[k]; } } return best; }
  /** the master zoom (0.5 / 1 / 2) whose baked sprites and chunks a live zoom draws from: the nearest master ≥ the zoom (2 for 1.25–2.5, 1 for 0.65–1, 0.5 at 0.5) */
  function masterOf(z) { z = fin(z, 1); return z <= 0.5 ? 0.5 : z <= 1 ? 1 : 2; }
  /** the ONE place the live zoom changes: keeps the atlas master and the smoothing flag in step */
  function setZoomNow(z) { zoomNow = fin(z, 1); atlasZoom = masterOf(zoomNow); frameSmooth = zoomNow !== atlasZoom; hdRefresh(); }
  /** H0: recompute the HD masters from the live zoom, the dpr and the registered HD families (cheap; every zoom change and resize) */
  function hdRefresh() {
    const sp = S(); const n = sp && typeof sp.hdCount === 'function' ? sp.hdCount() : 0;
    hdOn = n > 0;
    hdTerrain = n > 0 && typeof sp.isHD === 'function' && sp.isHD('tile:4') === true;
    const caps = hdOn && typeof sp.hdCaps === 'function' ? sp.hdCaps() : null;
    const at = caps ? caps.masterAt : 1.5;
    hdMaster = !hdOn ? (atlasZoom >= 2 ? 2 : 1) : ((atlasZoom >= 2 || zoomNow * dpr >= at) ? 2 : 1);
    hdChunkWant = (hdOn && hdMaster === 2 && !hdFallbackChunks && !sp.hdFallback) ? 2 : 1;
    if (hdChunkWant !== hrWant || hdMaster !== hrMaster || zoomNow !== hrZoom || dpr !== hrDpr) { hrWant = hdChunkWant; hrMaster = hdMaster; hrZoom = zoomNow; hrDpr = dpr; capEpoch++; visEpoch++; }   // H7c: the HD target, the zoom or the dpr moved (this runs every frame: only a change counts): a chunk that did not fit may now
    hdMasterHalf = hdOn ? M.hdMasterOf(zoomNow * FB_SCALE, dpr) : 1;   // H4: the football layer's HD families are fetched at the master that lands 1:1 at ITS scale (FB_SCALE; 1 since the movement and scale pass, so this is the camera's own master)
  }
  M.hdMasterOf = function (z, d) { const az = masterOf(z); return (az >= 2 || fin(z, 1) * fin(d, 1) >= ((S() && S().hdCaps) ? S().hdCaps().masterAt : 1.5)) ? 2 : 1; };
  /** clamp x,y into the world extents ± cameraMargin/zoom; repairs non-finite numbers */
  /** camera pass: are the scripted camera moves on? (params.render.autoCamera, false since Josh's playtest: "kill all auto camera movement"); M.autoCamera is the live switch */
  function autoCam() { return M.autoCamera === true; }
  function clampCam(cam) {
    const z = STEPS.indexOf(cam.zoom) >= 0 ? cam.zoom : snapZoom(cam.zoom);
    cam.zoom = z;
    const m = MARGIN / z;
    cam.x = clamp(fin(cam.x, 0), WORLD_X[0] - m, WORLD_X[1] + m);
    cam.y = clamp(fin(cam.y, 0), WORLD_Y[0] - m, WORLD_Y[1] + m);
    if (!Number.isFinite(cam.tx)) cam.tx = cam.x;
    if (!Number.isFinite(cam.ty)) cam.ty = cam.y;
    if (typeof cam.hasTarget !== 'boolean') cam.hasTarget = false;
    if (!Number.isFinite(cam.follow)) cam.follow = -1;
    return cam;
  }
  function panByCam(cam, dx, dy) { cam.x += fin(dx, 0) / cam.zoom; cam.y += fin(dy, 0) / cam.zoom; cam.hasTarget = false; clampCam(cam); }
  function setZoomCam(cam, z, ax, ay, w, h) {
    const zNew = snapZoom(z), zOld = cam.zoom || 1;
    ax = fin(ax, w / 2); ay = fin(ay, h / 2);
    const wx = (ax - w / 2) / zOld + cam.x, wy = (ay - h / 2) / zOld + cam.y;
    cam.zoom = zNew;
    cam.x = wx - (ax - w / 2) / zNew; cam.y = wy - (ay - h / 2) / zNew;
    cam.hasTarget = false;
    clampCam(cam);
  }
  /** world px (zoom-1) of a tile center at elevation */
  function tileWorld(tx, ty, elev) { return { x: (tx - ty) * 32, y: (tx + ty) * 16 - fin(elev, 0) * PXFT }; }
  /** conservative visible tile rect for cam on a w×h view (elevation extremes −4 and 14, pad 1) */
  function visibleRect(cam, w, h, out) {
    const z = cam.zoom || 1;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let c = 0; c < 4; c++) {
      const px = (c & 1) ? w : 0, py = (c & 2) ? h : 0;
      const wx = (px - w / 2) / z + cam.x, wy0 = (py - h / 2) / z + cam.y;
      for (let e = 0; e < 2; e++) {
        const wy = wy0 + (e ? 14 : -4) * PXFT;
        const tx = (wx / 32 + wy / 16) / 2, ty = (wy / 16 - wx / 32) / 2;
        if (tx < minX) minX = tx; if (tx > maxX) maxX = tx; if (ty < minY) minY = ty; if (ty > maxY) maxY = ty;
      }
    }
    out.x0 = clamp(Math.floor(minX) - 1, 0, W - 1); out.x1 = clamp(Math.ceil(maxX) + 1, 0, W - 1);
    out.y0 = clamp(Math.floor(minY) - 1, 0, HGT - 1); out.y1 = clamp(Math.ceil(maxY) + 1, 0, HGT - 1);
    return out;
  }
  /** chunk origin in world px (ARCHITECTURE D19) */
  function chunkOrigin(cx, cy) { return { ox: ((cx * CS) - (cy * CS + 7)) * 32 - 32, oy: (cx * CS + cy * CS) * 16 - 16 - 84 }; }
  /** the §6.3 depth-sort key */
  function sortKey(ax, ay, elev, rank) { return 100 * (ax + ay) + 2 * (elev + 4) + 0.25 * rank; }
  M.sortKey = sortKey;
  M.chunkOrigin = chunkOrigin;

  // ---------------------------------------------------------------------------
  // Building variant rule (pass 4; pure, tested) — info = {phase, day, effective, blackout?}
  // ---------------------------------------------------------------------------
  /** BSU.SPR variant bits of a building struct for the given context (ARCHITECTURE D17) */
  M.variantOf = function (b, ci) {
    if (!b) return 0;
    ci = ci || {};
    const built = fin(b.built, 1), hp = fin(b.hp, 1);
    let v = 0;
    if (built < 1) v |= SPR.SCAFFOLD;
    else if (b.ruin) v |= SPR.RUIN;
    else if (hp < 1 && b.tarp) v |= SPR.DAMAGED;
    if (b.pilings) v |= SPR.PILINGS;
    if (b.flooded && built >= 1 && !b.ruin && SPR.FLOODED) v |= SPR.FLOODED;   // art pass B3: waterline + sandbags
    const phase = fin(ci.phase, SKY.DAY);
    const eff = fin(ci.effective, 1);
    if ((phase === SKY.DUSK || phase === SKY.NIGHT) && eff > 0 && !b.blackout && !ci.blackout && built >= 1 && !b.ruin) v |= SPR.NIGHT;
    // movement and scale pass: a tier with its own, larger footprint is drawn at that tier from the day the work starts (b.data.growTier, in scaffolding);
    // a building standing on less ground than its row or tier has now (an older save) is drawn at the size it has (SPR.COMPACT)
    const gt = (b.data && b.data.growTier > fin(b.tier, 0)) ? b.data.growTier | 0 : 0;
    if (gt && !(v & SPR.RUIN)) v |= SPR.SCAFFOLD;
    v |= (clamp(Math.max(fin(b.tier, 0) | 0, gt), 0, 3) << SPR.TIER_SHIFT);
    { const row = (BSU.data && BSU.data.catalog) ? BSU.data.catalog[b.type] : null;
      if (row && (row.compact || (row.tiers && row.tiers.length)) && Number.isFinite(b.w) && Number.isFinite(b.h)) {
        let fw = row.w, fh = row.h; const tn = Math.max(fin(b.tier, 0) | 0, gt);
        for (let k = 0; k < Math.min(row.tiers.length, tn); k++) { const tk = row.tiers[k]; if (tk && tk.w > 0 && tk.h > 0) { fw = tk.w; fh = tk.h; } }
        if (b.w * b.h < fw * fh) v |= SPR.COMPACT;
      } }
    const bu = (b.data && Number.isFinite(b.data.boardedUntil)) ? b.data.boardedUntil : fin(b.boardedUntil, -1);
    if (bu >= 0 && bu >= fin(ci.day, 0)) v |= SPR.BOARDED;
    if (ci.frontLeft === true && SPR.FRONT_L) v |= SPR.FRONT_L;   // the door, walk and lamps face the SW edge (a path lies only there)
    return v;
  };
  /** the animation frame that goes with variantOf (scaffold stage, night window pattern, sway/topple, barrier, parking) */
  M.frameOf = function (b, v, ci) {
    ci = ci || {};
    if (v & SPR.SCAFFOLD) {
      if (b.data && b.data.growTier > fin(b.tier, 0) && fin(b.upgradeDoneDay, -1) >= 0 && fin(b.built, 0) >= 1) {   // a tier's larger site under construction: the stage follows the days of the upgrade
        const row = (BSU.data && BSU.data.catalog) ? BSU.data.catalog[b.type] : null, t = row && row.tiers ? row.tiers[(b.data.growTier | 0) - 1] : null, n = Math.max(1, fin(t && t.buildDays, 6));
        return clamp(Math.floor((1 - (b.upgradeDoneDay - fin(ci.day, 0)) / n) * 3), 0, 2);
      }
      return clamp(Math.floor(fin(b.built, 0) * 3), 0, 2);
    }
    if (b.type === 'water_tower') {
      if (ci.toppleIds && ci.toppleIds.indexOf(b.id) >= 0 && fin(b.hp, 1) < 1) return 3;
      if (fin(ci.wind, 0) >= 0.6) return 1 + ((frameNo >> 3) & 1);
      return 0;
    }
    if (b.type === 'surge_barrier') return ci.barrierClosed ? 3 : 0;
    if (b.type === 'parking') return b.flooded ? 1 : 0;
    if (v & SPR.NIGHT) return (b.data && Number.isFinite(b.data.seed)) ? ((b.data.seed | 0) & 3) : (b.id & 3);
    return 0;
  };

  // ---------------------------------------------------------------------------
  // Canvas, viewport, composites
  // ---------------------------------------------------------------------------
  function makeCanvas(w, h) {
    let c = null;
    try { c = document.createElement('canvas'); } catch (e) { c = null; }
    if (!c) c = { width: w, height: h, style: {}, getContext() { return null; } };
    c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0);
    return c;
  }
  function ctx2d(c, opts) {
    let g = null;
    try { g = c.getContext('2d', opts); } catch (e) { g = null; }
    if (!g) { try { g = c.getContext('2d'); } catch (e) { g = null; } }
    if (!g) g = new Proxy({}, { get: (_, k) => (k === 'canvas' ? c : function () {}), set: () => true });
    try { g.imageSmoothingEnabled = false; } catch (e) { /* stub */ }
    return g;
  }
  /** reads #app's rect; canvas = rect × dpr (≤ 2); never a 0×0 canvas (hidden tab keeps the last size) */
  M.resize = function () {
    if (!canvas) return;
    let w = 0, h = 0;
    try { const r = app ? app.getBoundingClientRect() : null; if (r) { w = r.width; h = r.height; } } catch (e) { w = 0; h = 0; }
    if (!(w > 0 && h > 0)) { try { w = window.innerWidth; h = window.innerHeight; } catch (e) { w = 0; h = 0; } }
    if (!(w > 0 && h > 0)) { w = vw; h = vh; }
    lastRectW = w; lastRectH = h;
    let d = 1; try { d = Math.min(2, fin(window.devicePixelRatio, 1) || 1); } catch (e) { d = 1; }
    dpr = d; vw = Math.max(1, Math.round(w)); vh = Math.max(1, Math.round(h));
    const pw = Math.max(1, Math.round(vw * dpr)), ph = Math.max(1, Math.round(vh * dpr));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    if (TC.c && (TC.w !== pw || TC.h !== ph)) tcFree();   // H7b: the terrain composite is frame-sized
    try { canvas.style.width = vw + 'px'; canvas.style.height = vh + 'px'; } catch (e) { /* stub */ }
    try { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false; } catch (e) { /* stub */ }
    const lightsDiv = 1e9;   // H5: the lights pass draws its cached blobs straight onto the frame; the `lights` composite stays registered at 1 × 1 (was a full-frame canvas, ÷ 2 / ÷ 4 in perf mode)
    for (const k in comp) {
      const c = comp[k]; if (!c) continue;
      const div = k === 'lights' ? lightsDiv : 1;
      const cw = Math.max(1, Math.round(pw / div)), ch = Math.max(1, Math.round(ph / div));
      if (c.width !== cw) c.width = cw;
      if (c.height !== ch) c.height = ch;
    }
    view.vw = vw; view.vh = vh; view.dpr = dpr;
    hdRefresh();   // H0: the HD master follows zoom × dpr
  };
  function checkResize() {
    if (!app) return;
    let w = 0, h = 0;
    try { const r = app.getBoundingClientRect(); w = r.width; h = r.height; } catch (e) { return; }
    if (w > 0 && h > 0 && (w !== lastRectW || h !== lastRectH)) M.resize();
  }

  // ---------------------------------------------------------------------------
  // Chunk cache
  // ---------------------------------------------------------------------------
  function allocChunks() {
    for (let k = 0; k < NCH; k++) {
      const cx = k % CXN, cy = (k / CXN) | 0, o = chunkOrigin(cx, cy);
      chunks[k] = { cx: cx, cy: cy, ox: o.ox, oy: o.oy, hh: (cx === CXN - 1 || cy === CYN - 1) ? CHH_E : CHH, canvas: null, ctx: null, dirty: 1, lastSeen: -1, vis: 0, master: 0, bytes: 0, noFit: -1, ringOff: -1 };
      dirtyBits[k] = 1;
    }
    chunkEpoch++; TC.ok = false; capEpoch++; visEpoch++;
  }
  function tcFree() { if (TC.c) { try { TC.c.width = 1; TC.c.height = 1; } catch (e) { /* stub */ } } TC.c = null; TC.g = null; TC.w = 0; TC.h = 0; TC.ok = false; }
  /** true when the terrain composite will be blitted this frame as it stands (nothing moved, no chunk changed): the frame may skip its BG fill */
  function tcWillHit(smooth) { return !!(TC.ok && TC.c && TC.epoch === chunkEpoch && TC.x === camera.x && TC.y === camera.y && TC.z === zoomNow && TC.vw === vw && TC.vh === vh && TC.dpr === dpr && TC.sm === smooth && TC.w === canvas.width && TC.h === canvas.height && !(nowMs() < shakeUntil && shakePx > 0)); }
  M.terrainCacheInfo = function () { return { on: !!TC.c, ok: TC.ok, still: TC.still, hits: TC.hits, builds: TC.builds, mb: TC.c ? Math.round(TC.w * TC.h * 4 / 10485.76) / 100 : 0 }; };
  function dropChunk(ch) { if (ch.vis) chunkEpoch++; capEpoch++; ch.noFit = -1; if (ch.canvas) { try { ch.canvas.width = 1; ch.canvas.height = 1; } catch (e) { /* stub */ } } ch.canvas = null; ch.ctx = null; ch.dirty = 1; ch.master = 0; ch.bytes = 0; dirtyBits[ch.cx + ch.cy * CXN] = 1; dropDeck(ch); }
  function liveChunks() { let n = 0; for (let k = 0; k < NCH; k++) if (chunks[k] && chunks[k].canvas) n++; return n; }
  /** mark chunk i (0–63) dirty */
  M.dirtyChunk = function (i) { i = i | 0; if (i >= 0 && i < NCH) { dirtyBits[i] = 1; if (chunks[i]) chunks[i].dirty = 1; } };
  /** mark every chunk dirty */
  M.dirtyAll = function () { for (let k = 0; k < NCH; k++) M.dirtyChunk(k); };
  /** true while chunk i (0–63) waits for a re-bake (tests / debug) */
  M.chunkDirty = function (i) { i = i | 0; return i >= 0 && i < NCH ? dirtyBits[i] === 1 || !chunks[i] || !chunks[i].canvas : false; };
  /** the baked 1× chunk canvas (minimap/postcard) or null */
  M.chunkCanvas = function (cx, cy) { const ch = chunks[(cx | 0) + (cy | 0) * CXN]; return ch && ch.canvas ? ch.canvas : null; };
  function onTileChanged(p) {
    if (!p) return;
    const i = Number.isFinite(p.i) ? p.i | 0 : (Number.isFinite(p.tx) ? BSU.idx(p.tx, p.ty) : -1);
    if (i < 0 || i >= N) { if (Number.isFinite(p.chunk)) M.dirtyChunk(p.chunk); return; }
    const tx = (i % W), ty = ((i / W) | 0), cx = tx >> 3, cy = ty >> 3;
    M.dirtyChunk(cx + cy * CXN);
    teeInvalidateNear(i);
    curvesDirty = true;
    if (p.what === 'crest' || p.what === undefined) wallsDirty = true;   // campus life pass: the entity pass asks whether the map has any wall
    // neighbours' cliff faces / auto-tile masks live in the adjacent chunk when the tile sits on a chunk edge, and a
    // smoothed centreline bends up to ~1.5 tiles from a changed tile (smoothing pass), so one tile in also re-bakes it
    if ((tx & 7) <= 1 && cx > 0) M.dirtyChunk(cx - 1 + cy * CXN);
    if ((ty & 7) <= 1 && cy > 0) M.dirtyChunk(cx + (cy - 1) * CXN);
    if ((tx & 7) >= 6 && cx < CXN - 1) M.dirtyChunk(cx + 1 + cy * CXN);
    if ((ty & 7) >= 6 && cy < CYN - 1) M.dirtyChunk(cx + (cy + 1) * CXN);
  }
  function blit1(g, ref, x, y) { const k = ref.zoom === 2 ? 0.5 : 1; g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh, x + ref.ox * k, y + ref.oy * k, ref.sw * k, ref.sh * k); drawCalls++; }   // H0: a master-2 ref lands at half its device size in 1× units (1 art px = 1 device px under the master-scaled chunk transform)
  /** H0: the chunk / deck contexts carry their bake scale in g._bs (1 today, 2 for an HD chunk); every transform reset in the bake path goes through these */
  function tfIdent(g) { const s = g._bs || 1; g.setTransform(s, 0, 0, s, 0, 0); }
  function tfIso(g, tx, ty) { const s = g._bs || 1; g.setTransform(32 * s, 16 * s, -32 * s, 16 * s, tx * s, ty * s); }
  /** H0: a tile-layer sprite for the chunk bake — HD families at the chunk's master, pen families at 1× (pixel-doubled by the transform) */
  function tref(id, variant, frame) { const sp = S(); return sp.get(id, variant, frame, (bakeM === 2 && sp.isHD(id)) ? 2 : 1); }
  /** water pass: a levee / floodwall tile's sprite variant — the same-kind neighbour mask (N 1, E 2, S 4, W 8), | 16 a weak crest (integrity < 50),
   *  | the other-kind wall neighbours << 5 (a levee and a floodwall join each other: sprites.WALL_OTHER_SHIFT) */
  function wallVariant(crest, integ, i, tx, ty) {
    const cr = crest[i]; let same = 0, other = 0;
    if (ty > 0) { const c = crest[i - W]; if (c === cr) same |= 1; else if (c > 0) other |= 1; }
    if (tx < W - 1) { const c = crest[i + 1]; if (c === cr) same |= 2; else if (c > 0) other |= 2; }
    if (ty < HGT - 1) { const c = crest[i + W]; if (c === cr) same |= 4; else if (c > 0) other |= 4; }
    if (tx > 0) { const c = crest[i - 1]; if (c === cr) same |= 8; else if (c > 0) other |= 8; }
    return same | (integ[i] < 50 ? 16 : 0) | (other << 5);
  }

  function sameMask(arr, i, tx, ty, val) {
    let m = 0;
    if (ty > 0 && arr[i - W] === val) m |= 1;
    if (tx < W - 1 && arr[i + 1] === val) m |= 2;
    if (ty < HGT - 1 && arr[i + W] === val) m |= 4;
    if (tx > 0 && arr[i - 1] === val) m |= 8;
    return m;
  }
  function flagMask(fl, i, tx, ty, bit, invert) {
    let m = 0;
    const t = (j) => (((fl[j] & bit) !== 0) !== !!invert);
    if (ty > 0 && t(i - W)) m |= 1;
    if (tx < W - 1 && t(i + 1)) m |= 2;
    if (ty < HGT - 1 && t(i + W)) m |= 4;
    if (tx > 0 && t(i - 1)) m |= 8;
    return m;
  }
  function markCypress(state) {
    cypGen = (cypGen + 1) & 0xFFFF; if (cypGen === 0) { cypStamp.fill(0); cypGen = 1; }
    const veg = state.veg; if (!Array.isArray(veg)) return;
    for (let k = 0; k < veg.length; k++) { const v = veg[k]; if (v && v.type === 'cypress' && Number.isFinite(v.tx) && Number.isFinite(v.ty) && BSU.inBounds(v.tx, v.ty)) cypStamp[BSU.idx(v.tx | 0, v.ty | 0)] = cypGen; }
  }
  /** art pass B2: a marsh tile with dry / wet ground on one of its 4 sides (where the understory shrubs grow) */
  function marshEdge(t, i, tx, ty) {
    const ty8 = t.type;
    if (ty > 0 && ty8[i - W] >= T.WET) return true;
    if (tx < W - 1 && ty8[i + 1] >= T.WET) return true;
    if (ty < HGT - 1 && ty8[i + W] >= T.WET) return true;
    if (tx > 0 && ty8[i - 1] >= T.WET) return true;
    return false;
  }
  function nearCypress(i, tx, ty) {
    if (ty > 0 && cypStamp[i - W] === cypGen) return true;
    if (tx < W - 1 && cypStamp[i + 1] === cypGen) return true;
    if (ty < HGT - 1 && cypStamp[i + W] === cypGen) return true;
    if (tx > 0 && cypStamp[i - 1] === cypGen) return true;
    return false;
  }
  let STEP_COLORS = null;
  // art pass B1: terrace bands come from the material ramps (docs/ART_STYLE.md) — the south face takes the shadow tone,
  // the east face the deep-shadow tone (key light from the upper-left), and a 1-px light lip marks the upper tile's edge
  function stepColors() {
    if (STEP_COLORS) return STEP_COLORS;
    const sp = S(), sh = sp.shade, ramp = typeof sp.ramp === 'function' ? sp.ramp : null;
    const names = ['waterDeep', 'waterDeep', 'marshMud', 'wet', 'grass', 'highGrass', 'dirt', 'waterDeep'];
    const fall = [sh(PAL.waterNight || WATER_DEEP, 0.7), sh(PAL.waterDay || WATER_SHALLOW, 0.6), sh(PAL.mud || '#4A3B2A', 0.85), sh(PAL.wetGround || '#5A6B3A', 0.6), sh(PAL.dryGrass || '#6E8F3C', 0.55), sh(PAL.highGround || '#7FA347', 0.55), sh(PAL.mud || '#4A3B2A', 0.75), sh(PAL.waterDay || '#2E6B5E', 0.6)];
    STEP_COLORS = { s: [], e: [], lip: [] };
    for (let k = 0; k < 8; k++) { const r = ramp ? ramp(names[k]) : null; STEP_COLORS.s[k] = r ? r[1] : fall[k]; STEP_COLORS.e[k] = r ? r[0] : sh(fall[k], 0.8); STEP_COLORS.lip[k] = r ? r[3] : sh(fall[k], 1.6); }
    return STEP_COLORS;
  }
  /** a d-px (1–5) dark band under the tile's lower-left (S) or lower-right (E) edge — the sub-foot terrace step */
  function stepFace(g, cx, cy, d, east, ty8) {
    const half = S().diamondHalf, top = cy - 16, sc = stepColors(), k = (ty8 >= 0 && ty8 < 8) ? ty8 : 4;
    g.fillStyle = east ? sc.e[k] : sc.s[k];
    for (let r = 16; r < 32; r++) { const hf = half(TW, TH, r); if (hf <= 0) continue; g.fillRect(east ? cx + hf - 2 : cx - hf, top + r + 1, 2, d); }
    if (ty8 >= T.WET && ty8 !== T.POND && !east) { g.fillStyle = sc.lip[k]; g.globalAlpha = 0.55; for (let r = 16; r < 32; r++) { const hf = half(TW, TH, r); if (hf <= 0) continue; g.fillRect(cx - hf, top + r, 2, 1); } g.globalAlpha = 1; }   // a lit lip along the south (sunward) edge only
    drawCalls += 32;
  }
  // art pass B1: per-tile ground tint baked over the tile sprite — slow world noise (no visible grid), height (high = warm
  // and light, low = cool and dark) and slope (ground falling toward the west / south faces the upper-left key light)
  const TONE_K = { noise: 0.10, elev: 0.013, slope: 0.05, max: 0.28 };
  function groundTone(t, i, tx, ty, e) {
    const sp = S(), n = typeof sp.vnoise === 'function' ? sp.vnoise(0x7a11, tx, ty, 5) : 0.5, el = t.elev;
    const eN = ty > 0 ? fin(el[i - W], e) : e, eW = tx > 0 ? fin(el[i - 1], e) : e, eS = ty < HGT - 1 ? fin(el[i + W], e) : e, eE = tx < W - 1 ? fin(el[i + 1], e) : e;
    const slope = clamp(((eE + eN) - (eW + eS)) / 2, -2, 2);
    return (n - 0.5) * 2 * TONE_K.noise + (e - 4) * TONE_K.elev + slope * TONE_K.slope;
  }
  const WATER_TYPES = [1, 1, 0, 0, 0, 0, 0, 1];   // by tiles.type: OPEN_WATER, BAYOU, POND
  function waterTypeAt(t, j) { return WATER_TYPES[t.type[j]] === 1 || (t.flags[j] & WATER_FLAGS) !== 0; }
  /** N1 E2 S4 W8 mask of the 4-neighbours for which pred(j) holds */
  function nbrMask(t, i, tx, ty, pred) {
    let m = 0;
    if (ty > 0 && pred(t, i - W)) m |= 1;
    if (tx < W - 1 && pred(t, i + 1)) m |= 2;
    if (ty < HGT - 1 && pred(t, i + W)) m |= 4;
    if (tx > 0 && pred(t, i - 1)) m |= 8;
    return m;
  }
  const landAt = (t, j) => !waterTypeAt(t, j);
  const surfAt = (t, j) => t.surface[j] > 0 && t.surface[j] !== SURF.FENCE;
  let coveMask = null, coveState = null;
  /** 1 on the cove's tiles (state.plot.cove): the only shore that gets a sand / shell beach; everything else is a mud bank */
  function coveOf(state) {
    if (coveState === state && coveMask) return coveMask;
    coveMask = new Uint8Array(N); coveState = state;
    try { const c = state.plot && state.plot.cove; if (Array.isArray(c)) for (let k = 0; k < c.length; k++) { const j = c[k] | 0; if (j >= 0 && j < N) coveMask[j] = 1; } } catch (e) { /* no plot */ }
    return coveMask;
  }
  // ---------------------------------------------------------------------------
  // Smoothing pass — paths, roads and boardwalks as continuous centrelines
  // ---------------------------------------------------------------------------
  // Per surface kind the 4-connected tiles form networks: traceNets cuts them into polylines between nodes (dead ends,
  // junctions, isolated tiles) plus closed loops; smoothPoly rounds them (Chaikin ×3: right angles become arcs, diagonal
  // staircases gentle waves; endpoints — the junction centres — never move). The bake strokes the pieces near each tile
  // under the affine iso transform (ground units → chunk px at THAT tile's elevation, so round joins/caps squash right),
  // clipped to the tile's diamond so a raised neighbour drawn later still occludes it. Elevation steps along a polyline
  // get stairs (paths, boardwalks) or a ramp (roads) on the lower tile's side of the shared edge. Walkability, A*, costs
  // and placement are untouched: agents walk tile centres, which a Chaikin corner passes within 0.18 tile of (< w/2).
  const CURVE_W = [0, 0.42, 0.72, 0.5, 0, 0.6];     // stroke width in tiles by surface kind (PATH, ROAD, BOARDWALK, —, BRIDGE)
  const CURVE_KINDS = [SURF.PATH, SURF.ROAD, SURF.BOARDWALK, SURF.BRIDGE];
  const isCurveKind = (s) => (s >= 1 && s <= 3) || s === SURF.BRIDGE;
  // bridge pass: a boardwalk / road / Pedestrian Bridge on a water tile is a DECK at max(bed, normal stage) + its clearance
  const DECK_FT = PR.deckFt || { boardwalk: 1.5, road: 4, bridge: 6 };
  const DECK_KIND_FT = [0, 0, fin(DECK_FT.road, 4), fin(DECK_FT.boardwalk, 1.5), 0, fin(DECK_FT.bridge, 6)];
  const DECK_UP = 20;                               // px above the deck the clip allows for rails and lamps
  const STUB_W = 0.25, STUB_LEN = 0.58;             // tee / entrance-walk connector: 7 px like the sprite strip, to 0.08 past the footprint edge
  const CLIP_EPS = 0.06, CHAIKIN_ITERS = 3, SEG_PAD = 0.12;
  const EMPTY_DASH = [], DASH_SPECK = [0.03, 0.13], DASH_ROAD = [0.14, 0.14], DASH_PLANK = [0.03, 0.09], DASH_WEATHER = [0.06, 0.27], DASH_JOINT = [0.02, 0.22];
  let curves = null, curvesDirty = true, CC = null, CCH = null;
  /** H1: the curve / stair / deck colours as brush tones (one base per material, a t per role) while the terrain is HD */
  function curveColorsHD() {
    if (CCH) return CCH;
    const B = BSU.brush, sp = S(), X = sp.extra || {}, tn = (c, t, a) => B.tone(c, t, a);
    const stone = PAL.creamStone || '#F5ECD7', WOOD = X.deckWood || '#9B6A48', CONC = X.concrete || '#B8B8BC', STEEL = X.steelDark || '#6A6A70';
    CCH = {
      pathEdge: tn(PAL.gravel, -0.6, 0.5), path: tn(PAL.gravel, 0), pathHi: tn(PAL.gravel, 0.3, 0.5), pathDk: tn(PAL.gravel, -0.45, 0.5), pathLo: tn(PAL.gravel, -0.25), deckLo: tn(WOOD, -0.3),
      curb: tn(PAL.asphalt, 0.6), road: tn(PAL.asphalt, 0), dash: tn(PAL.gold, 0.2), ramp: tn(PAL.asphalt, -0.3), hatch: tn(PAL.gold, 0.4),
      rail: tn(WOOD, -0.85), deck: tn(WOOD, 0), deckHi: tn(WOOD, 0.45), gap: tn(WOOD, -0.7), post: tn(PAL.bark, -0.1), postShadow: tn(PAL.waterNight || '#1B3A3A', -0.4),
      stoneTread: tn(stone, -0.25), stoneRiser: tn(stone, -0.8), stoneNose: tn(stone, 0.5),
      woodTread: tn(WOOD, 0), woodRiser: tn(WOOD, -0.75), woodNose: tn(WOOD, 0.45),
      concrete: tn(CONC, 0), steelDark: tn(STEEL, 0), steelDk2: tn(STEEL, -0.5), black: X.black || '#1B1B1B',
      kerb: tn(CONC, -0.45), bridgeDeck: tn(CONC, 0.1), bridgeJoint: tn(CONC, -0.3), bridgeLine: tn(CONC, 0.5), bridgeRamp: tn(CONC, -0.15),
      pier: tn(CONC, -0.1), pierDark: tn(CONC, -0.65), waterline: tn(PAL.waterDay || '#2E6B5E', 0.8), shadow: 'rgba(8, 10, 24, 0.32)',
      lampPost: tn(STEEL, 0), lampHead: '#F5D77A', lampCap: '#3A2A1E', gold: PAL.gold,
      purple: PAL.purple, purple2: PAL.purple2, purpleShadow: PAL.purpleShadow,
    };
    return CCH;
  }
  function curveColors() {
    if (hdTerrain && BSU.brush) return curveColorsHD();
    if (CC) return CC;
    const sp = S(), sh = sp.shade, X = sp.extra || {};
    const stone = PAL.creamStone || '#F5ECD7';
    const WOOD = X.deckWood || '#9B6A48';            // bridge pass: weathered rust-brown cypress planks (reads against water and marsh)
    const CONC = X.concrete || '#B8B8BC';
    CC = {
      pathEdge: sh(PAL.gravel, 0.72), path: PAL.gravel, pathHi: sh(PAL.gravel, 1.08), pathDk: sh(PAL.gravel, 0.8), pathLo: sh(PAL.gravel, 0.9), deckLo: sh(WOOD, 0.85),
      curb: sh(PAL.asphalt, 1.3), road: PAL.asphalt, dash: PAL.gold, ramp: sh(PAL.asphalt, 0.85), hatch: sh(PAL.gold, 1.1),
      rail: sh(WOOD, 0.4), deck: WOOD, deckHi: sh(WOOD, 1.18), gap: sh(WOOD, 0.58), post: PAL.bark, postShadow: sh(PAL.waterNight || '#1E3A4A', 0.8),
      stoneTread: sh(stone, 0.82), stoneRiser: sh(stone, 0.52), stoneNose: stone,
      woodTread: WOOD, woodRiser: sh(WOOD, 0.55), woodNose: sh(WOOD, 1.15),
      concrete: CONC, steelDark: X.steelDark || '#6A6A70', steelDk2: sh(X.steelDark || '#6A6A70', 0.7), black: X.black || '#1B1B1B',
      kerb: sh(CONC, 0.7), bridgeDeck: CONC, bridgeJoint: sh(CONC, 0.86), bridgeLine: sh(CONC, 1.1), bridgeRamp: sh(CONC, 0.92),
      pier: sh(CONC, 0.95), pierDark: sh(CONC, 0.6), waterline: sh(PAL.waterDay || '#4F86A8', 1.35), shadow: 'rgba(8, 10, 24, 0.32)',
      lampPost: X.steelDark || '#6A6A70', lampHead: '#F5D77A', lampCap: '#3A2A1E', gold: PAL.gold,
      purple: PAL.purple, purple2: PAL.purple2, purpleShadow: PAL.purpleShadow,
    };
    return CC;
  }
  const bitCount4 = (m) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
  /** 4-connected networks of surface kinds 1–3 on a w×h grid → [{kind, tiles: [i…], closed}] (polylines between nodes, then loops) */
  function traceNets(surf, w, h) {
    const out = [], n = w * h, deg = new Uint8Array(n), used = new Uint8Array(n), STEP = [-w, 1, w, -1];
    for (let i = 0; i < n; i++) {
      const v = surf[i]; if (!isCurveKind(v)) continue;
      const x = i % w, y = (i / w) | 0; let m = 0;
      if (y > 0 && surf[i - w] === v) m |= 1;
      if (x < w - 1 && surf[i + 1] === v) m |= 2;
      if (y < h - 1 && surf[i + w] === v) m |= 4;
      if (x > 0 && surf[i - 1] === v) m |= 8;
      deg[i] = m;
    }
    function walk(start, dir) {
      const tiles = [start]; let i = start, d = dir;
      for (let guard = 0; guard <= n; guard++) {
        used[i] |= 1 << d;
        const j = i + STEP[d], back = (d + 2) & 3;
        used[j] |= 1 << back;
        if (j === start) return { tiles: tiles, closed: true };
        tiles.push(j);
        const m = deg[j];
        if (bitCount4(m) !== 2) return { tiles: tiles, closed: false };
        let nd = -1; for (let k = 0; k < 4; k++) if (k !== back && (m & (1 << k))) { nd = k; break; }
        if (nd < 0 || (used[j] & (1 << nd))) return { tiles: tiles, closed: false };
        i = j; d = nd;
      }
      return { tiles: tiles, closed: false };
    }
    for (let i = 0; i < n; i++) {
      const v = surf[i]; if (!isCurveKind(v)) continue;
      const m = deg[i], c = bitCount4(m);
      if (c === 2) continue;
      if (c === 0) { out.push({ kind: v, tiles: [i], closed: false, deg: [0, 0] }); continue; }
      for (let d = 0; d < 4; d++) if ((m & (1 << d)) && !(used[i] & (1 << d))) { const r = walk(i, d); out.push({ kind: v, tiles: r.tiles, closed: false, deg: [c, bitCount4(deg[r.tiles[r.tiles.length - 1]])] }); }   // roads pass: deg = the same-kind degree at each end (≥ 3 = a junction node)
    }
    for (let i = 0; i < n; i++) {   // what is left are pure loops (every tile degree 2)
      const v = surf[i]; if (!isCurveKind(v)) continue;
      const m = deg[i]; if (bitCount4(m) !== 2) continue;
      for (let d = 0; d < 4; d++) if ((m & (1 << d)) && !(used[i] & (1 << d))) { const r = walk(i, d); out.push({ kind: v, tiles: r.tiles, closed: r.closed, deg: r.closed ? null : [2, 2] }); break; }
    }
    return out;
  }
  // roads pass — a 1-step staircase (x, y, x, y… unit moves with constant signs, ≥ STAIR_MIN moves: old saves, free-form runs) reads as a wobble
  // after Chaikin (a wave of ±0.18 about the diagonal). straightenStairs replaces its interior centres by the MOVE MIDPOINTS, which all lie on
  // the staircase's midline (the 45° line), so the smoothed curve is a straight diagonal with a half-tile lead-in along each end's axis. Every
  // skipped centre sits 0.354 tile off that line (and, measured, off the smoothed curve), so it is only done for a surface whose half width
  // covers that (road 0.36): a path's 0.21 cannot, and its wave (which passes 0.18 from every centre) stays. One point more per staircase: the
  // returned array replaces `raw` (the same array back when nothing changed) and carries `.rawMap` (raw point → new index), which keeps the
  // tile → curve index windows of the step / lamp records right. `free` = [start, end]: a polyline end that is a plain dead end (no junction,
  // no other kind beyond it) may move too, so the whole run is one straight diagonal with round ends instead of a half-tile hook at each end
  // (the end centre stays 0.354 off the line, under the road).
  const STAIR_DEV = Math.SQRT1_2 * 0.5, STAIR_MIN = 3;
  function straightenStairs(raw, maxDev, free) {
    const n = raw.length >> 1; if (n < STAIR_MIN + 1) return raw;
    const axisOf = (m) => { const dx = raw[2 * m + 2] - raw[2 * m], dy = raw[2 * m + 3] - raw[2 * m + 1]; if (Math.abs(dy) < 1e-9 && Math.abs(Math.abs(dx) - 1) < 1e-9) return dx > 0 ? 1 : 2; if (Math.abs(dx) < 1e-9 && Math.abs(Math.abs(dy) - 1) < 1e-9) return dy > 0 ? 3 : 4; return 0; };
    const runs = []; let k = 0;
    while (k < n - 1) {
      const a0 = axisOf(k); if (!a0) { k++; continue; }
      let m = k + 1, sx = a0 <= 2 ? a0 : 0, sy = a0 >= 3 ? a0 : 0, prev = a0;
      for (; m < n - 1; m++) {   // extend while the axis alternates and each axis keeps its sign
        const a = axisOf(m); if (!a || (a <= 2) === (prev <= 2)) break;
        if (a <= 2) { if (sx && a !== sx) break; sx = a; } else { if (sy && a !== sy) break; sy = a; }
        prev = a;
      }
      if (m - k >= STAIR_MIN) {   // moves k … m-1 are the staircase; points k … m; the midline runs through the first and last move midpoints
        const x0 = (raw[2 * k] + raw[2 * k + 2]) * 0.5, y0 = (raw[2 * k + 1] + raw[2 * k + 3]) * 0.5, x1 = (raw[2 * m - 2] + raw[2 * m]) * 0.5, y1 = (raw[2 * m - 1] + raw[2 * m + 1]) * 0.5;
        let ux = x1 - x0, uy = y1 - y0; const L = Math.hypot(ux, uy) || 1; ux /= L; uy /= L;
        let fits = true;
        for (let q = k + 1; q < m && fits; q++) { const dx = raw[2 * q] - x0, dy = raw[2 * q + 1] - y0; if (Math.abs(dx * uy - dy * ux) > maxDev + 1e-6) fits = false; }
        if (fits) runs.push({ a: k, b: m, x0: x0, y0: y0, ux: ux, uy: uy });
      }
      k = Math.max(k + 1, m);
    }
    if (!runs.length) return raw;
    const out = [], map = new Int32Array(n); let q = 0;
    const foot = (R, p) => { const t = (raw[2 * p] - R.x0) * R.ux + (raw[2 * p + 1] - R.y0) * R.uy; out.push(R.x0 + R.ux * t, R.y0 + R.uy * t); };
    for (let r = 0; r < runs.length; r++) {
      const R = runs[r], a = R.a, b = R.b;
      for (; q < a; q++) { map[q] = out.length >> 1; out.push(raw[2 * q], raw[2 * q + 1]); }
      map[a] = out.length >> 1;
      if (a === 0 && free && free[0]) foot(R, 0); else out.push(raw[2 * a], raw[2 * a + 1]);
      q = a + 1;
      const base = out.length >> 1;
      for (let mv = a; mv < b; mv++) out.push((raw[2 * mv] + raw[2 * mv + 2]) * 0.5, (raw[2 * mv + 1] + raw[2 * mv + 3]) * 0.5);
      for (let p = a + 1; p < b; p++) map[p] = base + (p - a);   // a skipped centre → the midpoint just past it
      if (b === n - 1 && free && free[1]) { map[b] = out.length >> 1; foot(R, b); q = n; }
      else q = b;   // the run's last point is copied by the next loop
    }
    for (; q < n; q++) { map[q] = out.length >> 1; out.push(raw[2 * q], raw[2 * q + 1]); }
    out.rawMap = map;
    return out;
  }
  /** Chaikin corner cutting on a flat [x0,y0,x1,y1,…] polyline; open polylines keep both endpoints, closed ones wrap */
  function smoothPoly(pts, closed, iters) {
    let p = pts;
    for (let it = 0; it < iters; it++) {
      const n = p.length >> 1;
      if (n < (closed ? 3 : 3)) return p.slice();
      const q = [], segs = closed ? n : n - 1;
      if (!closed) q.push(p[0], p[1]);
      for (let k = 0; k < segs; k++) {
        const j = (k + 1) % n, ax = p[2 * k], ay = p[2 * k + 1], bx = p[2 * j], by = p[2 * j + 1];
        q.push(ax + (bx - ax) * 0.25, ay + (by - ay) * 0.25, ax + (bx - ax) * 0.75, ay + (by - ay) * 0.75);
      }
      if (!closed) q.push(p[2 * n - 2], p[2 * n - 1]);
      p = q;
    }
    return p;
  }
  /** split a polyline's tile list into runs of equal elevation (px): [{a, b, ep}] index ranges */
  function elevRuns(tiles, epOf) {
    const runs = []; if (!tiles.length) return runs;
    let a = 0, cur = epOf(tiles[0]);
    for (let k = 1; k <= tiles.length; k++) {
      const e = k < tiles.length ? epOf(tiles[k]) : NaN;
      if (e !== cur) { runs.push({ a: a, b: k - 1, ep: cur }); a = k; cur = e; }
    }
    return runs;
  }
  /** the point of the smoothed polyline nearest (x, y), searched over segments from…to: {j, t} = segment index and parameter */
  function nearestOnCurve(pts, closed, x, y, from, to) {
    const n = pts.length >> 1; let bj = 0, bt = 0, bd = Infinity;
    for (let k = from; k <= to; k++) {
      const j = closed ? ((k % n) + n) % n : k; if (j < 0 || j >= (closed ? n : n - 1)) continue;
      const j1 = (j + 1) % n, ax = pts[2 * j], ay = pts[2 * j + 1], dx = pts[2 * j1] - ax, dy = pts[2 * j1 + 1] - ay, L2 = dx * dx + dy * dy;
      const t = L2 > 1e-12 ? clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1) : 0;
      const ex = ax + dx * t - x, ey = ay + dy * t - y, d = ex * ex + ey * ey;
      if (d < bd) { bd = d; bj = j; bt = t; }
    }
    return { j: bj, t: bt };
  }
  /** points (x, y, nx, ny) at ascending arc lengths from the point at parameter t of segment j, walking ±index; past an open end it extends along the last tangent */
  function sampleCurve(pts, closed, j, t, sign, dists, out) {
    const n = pts.length >> 1, j1 = closed ? (j + 1) % n : Math.min(n - 1, j + 1);
    let x0 = pts[2 * j] + (pts[2 * j1] - pts[2 * j]) * t, y0 = pts[2 * j + 1] + (pts[2 * j1 + 1] - pts[2 * j + 1]) * t;
    let i = sign > 0 ? j1 : j, acc = 0, q = 0, tx = (pts[2 * j1] - pts[2 * j]) * sign, ty = (pts[2 * j1 + 1] - pts[2 * j + 1]) * sign;
    { const L0 = Math.hypot(tx, ty); if (L0 > 1e-9) { tx /= L0; ty /= L0; } else { tx = 0; ty = 0; } }
    for (let guard = 0; guard <= n && q < dists.length; guard++) {
      if (i < 0 || i >= n) break;
      const x1 = pts[2 * i], y1 = pts[2 * i + 1], dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
      if (L > 1e-9) {
        tx = dx / L; ty = dy / L;
        while (q < dists.length && dists[q] <= acc + L) { const s = dists[q] - acc; out.push(x0 + tx * s, y0 + ty * s, -ty, tx); q++; }
        acc += L; x0 = x1; y0 = y1;
      }
      i += sign; if (closed) i = (i + n) % n;
    }
    if (tx === 0 && ty === 0) { tx = 1; }
    while (q < dists.length) { const s = dists[q] - acc; out.push(x0 + tx * s, y0 + ty * s, -ty, tx); q++; }
    return out;
  }
  /** tee / entrance-walk connectors: a 7-px stub from the neighbour tile's centre into a finished building's visible edge */
  function addStubs(state, polys) {
    const B = state.buildings, t = state.tiles; if (!Array.isArray(B) || M.teesEnabled === false) return;
    const sp = S(), cat = BSU.data && BSU.data.catalog; if (!cat || typeof sp.teeable !== 'function') return;
    const surf = t.surface;
    for (let k = 0; k < B.length; k++) {
      const b = B[k]; if (!b || fin(b.built, 1) < 1 || b.ruin) continue;
      const row = cat[b.type]; if (!row || !row.pathAdjacency || !sp.teeable(row, b.rot ? 1 : 0)) continue;
      const w = b.w | 0, h = b.h | 0, tx = b.tx | 0, ty = b.ty | 0, fl = frontLeftOf(t, b);
      const add = (side, kk, kind) => {
        const x = side === 0 ? tx + w : tx + w - 1 - kk, y = side === 0 ? ty + h - 1 - kk : ty + h;
        if (x < 0 || y < 0 || x >= W || y >= HGT) return;
        polys.push({ kind: kind, stub: true, tiles: [y * W + x], closed: false, pts: [x, y, side === 0 ? x - STUB_LEN : x, side === 0 ? y : y - STUB_LEN] });
      };
      const tees = M.teesOf(state, b, fl);
      if (tees) for (let q = 0; q < tees.length; q++) add((tees[q] >> 4) & 1, tees[q] & 15, tees[q] >> 6);
      const side = fl ? 1 : 0, n = fl ? w : h;   // the entrance walk's tile(s): the middle of the front face (both tiles of an even face)
      for (let kk = 0; kk < n; kk++) {
        if (Math.abs(32 * kk + 16 - n * 16) >= 24) continue;
        const x = side === 0 ? tx + w : tx + w - 1 - kk, y = side === 0 ? ty + h - 1 - kk : ty + h;
        if (x < 0 || y < 0 || x >= W || y >= HGT) continue;
        const s = surf[y * W + x]; if (isCurveKind(s)) add(side, kk, s);
      }
    }
  }
  const DX4 = [0, 1, 0, -1], DY4 = [-1, 0, 1, 0];
  function wetOf(t, i) { const ty8 = t.type[i]; return (t.flags[i] & WATER_FLAGS) !== 0 || ty8 === T.OPEN_WATER || ty8 === T.BAYOU || ty8 === T.POND; }
  /** bridge pass — the deck elevation (ft) of every water tile carrying a boardwalk / road / Pedestrian Bridge: max(bed, normal
   *  stage) + the surface's clearance (the live wave and the surge are NOT in it, so the deck holds still), plus a gentle arch on a
   *  simple Pedestrian Bridge span of ≤ deckArchMaxSpan tiles; NaN elsewhere. water[] is the surface the stilts stand in. */
  function computeDecks(state, polys) {
    const t = state.tiles, surf = t.surface, elev = t.elev, dep = t.depth, fl = t.flags;
    const deck = new Float32Array(N).fill(NaN), water = new Float32Array(N).fill(NaN); let count = 0;
    const hy = mod('hydro'), stageFn = hy ? (typeof hy.normalStageAt === 'function' ? hy.normalStageAt : (typeof hy.stageAt === 'function' ? hy.stageAt : null)) : null;
    for (let i = 0; i < N; i++) {
      const cl = DECK_KIND_FT[surf[i]] || 0; if (!cl || !wetOf(t, i)) continue;
      const bed = fin(elev[i], 0);
      let stage = stageFn ? fin(stageFn(state, i), NaN) : NaN;
      if (!Number.isFinite(stage)) stage = bed + Math.max(0.5, fin(dep[i], 0));
      if (!(fl[i] & WATER_FLAGS)) stage = Math.max(stage, bed + fin(dep[i], 0));   // a pond: its own level
      water[i] = Math.max(bed, stage); deck[i] = water[i] + cl; count++;
    }
    // roads pass: a road's bridge span may run over the marsh bank (buildings.bridgeSpanOk); along each road polyline a marsh tile contiguous
    // with a deck tile carries the deck on at that elevation, standing in the marsh (water[] = its ground), so the ramp lands on the dry ground beyond
    for (let p = 0; p < polys.length; p++) {
      const P = polys[p]; if (P.stub || P.kind !== SURF.ROAD || P.tiles.length < 2) continue;
      const m = P.tiles.length, bank = (i) => t.type[i] === T.MARSH && !(fl[i] & FLAG.DRAINED) && !wetOf(t, i);
      for (let pass = 0; pass < 2; pass++) for (let q = 1; q < m; q++) {
        const k = pass ? m - 1 - q : q, j = P.tiles[pass ? k + 1 : k - 1], i = P.tiles[k];
        if (deck[i] === deck[i] || deck[j] !== deck[j] || !bank(i)) continue;
        water[i] = fin(elev[i], 0); deck[i] = deck[j]; count++;
      }
    }
    // movement and scale pass (S2): a road on a marsh tile stands on pilings. It is a deck like the bridge's bank tiles above (which it now includes:
    // pile[i] = 1 for every one of them, so they are drawn as pilings too): level, at the road bridge's height over the normal stage, so a causeway
    // meets a bridge flush and has no step of its own across the marsh's lumps; drawDeckAt gives it slim piles and a guard rail in place of piers and a truss
    const pile = new Uint8Array(N); let ref = NaN;
    for (let i = 0; i < N; i++) {
      if (surf[i] !== SURF.ROAD || t.type[i] !== T.MARSH || (fl[i] & FLAG.DRAINED) || wetOf(t, i)) continue;
      pile[i] = 1;
      if (deck[i] === deck[i]) continue;
      if (ref !== ref) ref = stageRefOf(state);
      water[i] = fin(elev[i], 0); deck[i] = Math.max(ref + DECK_KIND_FT[SURF.ROAD], water[i] + 1.5); count++;
    }
    const archFt = fin(PR.deckArchFt, 1), archMax = fin(PR.deckArchMaxSpan, 6) | 0;
    for (let p = 0; p < polys.length; p++) {
      const P = polys[p]; if (P.stub || P.closed || P.kind !== SURF.BRIDGE || P.tiles.length < 2 || P.tiles.length > archMax) continue;
      const m = P.tiles.length;
      for (let k = 0; k < m; k++) { const i = P.tiles[k]; if (deck[i] === deck[i]) deck[i] += archFt * Math.sin(Math.PI * (k + 0.5) / m); }
    }
    return { deck: deck, water: water, count: count, pile: pile };
  }
  /** a dead end beside a different walkable kind (path ↔ boardwalk ↔ bridge) runs on to the shared edge, so the two meet with no gap;
   *  P.ext[end] = {i: our tile, j: the neighbour} for the kind-change step records */
  function extendEnds(P, raw, surf) {
    const m = P.tiles.length, ext = [null, null];
    for (let e = 0; e < 2; e++) {
      const k = e === 0 ? 0 : m - 1, i = P.tiles[k], x = (i % W), y = ((i / W) | 0);
      let same = 0, best = -1, bestScore = 0;
      for (let d = 0; d < 4; d++) { const nx = x + DX4[d], ny = y + DY4[d]; if (nx >= 0 && ny >= 0 && nx < W && ny < HGT && surf[ny * W + nx] === P.kind) same++; }
      if (same > 1) continue;   // a junction, not a dead end
      const prev = m > 1 ? P.tiles[e === 0 ? 1 : m - 2] : -1;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX4[d], ny = y + DY4[d]; if (nx < 0 || ny < 0 || nx >= W || ny >= HGT) continue;
        const j = ny * W + nx, s = surf[j]; if (!isCurveKind(s) || s === P.kind) continue;
        if (ext[0] && ext[0].j === j) continue;
        const score = (prev >= 0 && j === 2 * i - prev) ? 2 : 1;   // straight through scores best
        if (score > bestScore) { best = j; bestScore = score; }
      }
      if (best < 0) continue;
      const mx = (x + ((best % W))) * 0.5, my = (y + (((best / W) | 0))) * 0.5;
      if (e === 0) raw.unshift(mx, my); else raw.push(mx, my);
      ext[e] = { i: i, j: best };
    }
    if (ext[0] || ext[1]) P.ext = ext;
  }
  /** the whole map's curves: smoothed polylines, per-tile segment ranges (bbox-bucketed), per-lower-tile elevation steps, the decks */
  function buildCurves(state) {
    const t = state.tiles, surf = t.surface, elev = t.elev;
    const polys = traceNets(surf, W, HGT);
    addStubs(state, polys);
    const dk = computeDecks(state, polys), deck = dk.deck;
    const buckets = new Map(), steps = new Map(), lamps = [], lampAt = new Map();
    const lampEvery = Math.max(2, (PR.deckLampEvery | 0) || 4), lampSpan = 1 << CHAIKIN_ITERS;
    const epOf = (i) => Math.round((deck[i] === deck[i] ? deck[i] : fin(elev[i], 0)) * PXFT);
    const addStep = (lo, st) => { let list = steps.get(lo); if (!list) { list = []; steps.set(lo, list); } list.push(st); };
    for (let p = 0; p < polys.length; p++) {
      const P = polys[p], w = P.w = P.stub ? STUB_W : CURVE_W[P.kind];
      if (!P.pts) {
        let raw = []; for (let k = 0; k < P.tiles.length; k++) raw.push((P.tiles[k] % W), ((P.tiles[k] / W) | 0));
        if (!P.closed) extendEnds(P, raw, surf);
        if (!P.closed && w * 0.5 >= STAIR_DEV) {   // roads pass: a surviving 1-step staircase reads as a straight diagonal (roads); a plain dead end moves onto it
          const r2 = straightenStairs(raw, w * 0.5, [!!P.deg && P.deg[0] <= 1 && !(P.ext && P.ext[0]), !!P.deg && P.deg[1] <= 1 && !(P.ext && P.ext[1])]);
          if (r2 !== raw) { raw = r2; P.rawOf = r2.rawMap; }
        }
        P.pts = raw.length === 2 ? [raw[0] - 0.12, raw[1], raw[0] + 0.12, raw[1]] : smoothPoly(raw, P.closed, CHAIKIN_ITERS);
        if (P.kind === SURF.ROAD && !P.closed && P.deg) dashTrim(P);   // roads pass: no centre dash into a junction node
      }
      const pts = P.pts, n = pts.length >> 1, segs = P.closed ? n : n - 1, pad = w * 0.5 + SEG_PAD;
      const off0 = P.ext && P.ext[0] ? 1 : 0, rawIdx = (k) => (P.rawOf ? P.rawOf[k + off0] : k + off0);   // tile k → its raw point index (the ext point, straightened staircases)
      if (P.ext) for (let e = 0; e < 2; e++) {   // the step where this run meets another kind: drawn by the higher side, on the lower tile
        const ex = P.ext[e]; if (!ex) continue;
        const ea = epOf(ex.i), eb = epOf(ex.j); if (ea <= eb) continue;
        addStep(ex.j, { p: p, j: e === 0 ? 0 : Math.max(0, n - 2), t: e === 0 ? 0 : 1, sign: e === 0 ? -1 : 1, d: ea - eb, hiEp: ea, loEp: eb, lo: ex.j, hi: ex.i, kind: P.kind, w: w, ux: ((ex.j % W)) - ((ex.i % W)), uy: (((ex.j / W) | 0)) - (((ex.i / W) | 0)), deck: deck[ex.i] === deck[ex.i] });
      }
      if (!P.stub && DECK_KIND_FT[P.kind]) {   // lamps: every lampEvery-th deck tile along the run, on the viewer-side edge
        for (let k = 0, q = 0; k < P.tiles.length; k++) {
          const i = P.tiles[k]; if (deck[i] !== deck[i]) { q = 0; continue; }
          if ((q++ % lampEvery) !== 1 || lampAt.has(i)) continue;
          const kk = rawIdx(k), at = nearestOnCurve(pts, P.closed, (i % W), ((i / W) | 0), kk * lampSpan - lampSpan, kk * lampSpan + 2 * lampSpan);
          const j = at.j, j1 = P.closed ? (j + 1) % n : Math.min(n - 1, j + 1), x = pts[2 * j] + (pts[2 * j1] - pts[2 * j]) * at.t, y = pts[2 * j + 1] + (pts[2 * j1 + 1] - pts[2 * j + 1]) * at.t;
          const nrm = normalAt(pts, n, P.closed, j); let nx = nrm[0], ny = nrm[1]; if (nx + ny < 0) { nx = -nx; ny = -ny; }
          const L = { i: i, x: x + nx * (w * 0.5 + 0.1), y: y + ny * (w * 0.5 + 0.1), ft: deck[i] + 2 };
          lamps.push(L); lampAt.set(i, L);
        }
      }
      for (let k = 0; k < segs; k++) {
        const j = (k + 1) % n, x0 = pts[2 * k], y0 = pts[2 * k + 1], x1 = pts[2 * j], y1 = pts[2 * j + 1];
        const ax = Math.max(0, Math.floor(Math.min(x0, x1) - pad + 0.5)), bx = Math.min(W - 1, Math.floor(Math.max(x0, x1) + pad + 0.5));
        const ay = Math.max(0, Math.floor(Math.min(y0, y1) - pad + 0.5)), by = Math.min(HGT - 1, Math.floor(Math.max(y0, y1) + pad + 0.5));
        for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
          const i = y * W + x; let list = buckets.get(i); if (!list) { list = []; buckets.set(i, list); }
          const last = list[list.length - 1];
          if (last && last.p === p && last.b === k - 1) last.b = k; else list.push({ p: p, a: k, b: k });
        }
      }
      if (P.stub || P.tiles.length < 2) continue;
      const m = P.tiles.length, runs = elevRuns(P.tiles, epOf), nr = runs.length;
      const span = 1 << CHAIKIN_ITERS;
      for (let r = 0; r < (P.closed ? nr : nr - 1); r++) {
        const r2 = (r + 1) % nr; if (runs[r].ep === runs[r2].ep) continue;
        const ka = runs[r].b, kb = runs[r2].a, a = P.tiles[ka], b = P.tiles[kb], ea = runs[r].ep, eb = runs[r2].ep;
        const hi = ea > eb ? a : b, lo = ea > eb ? b : a;
        const xm = (((a % W)) + ((b % W))) * 0.5, ym = ((((a / W) | 0)) + (((b / W) | 0))) * 0.5, ra = rawIdx(ka);
        const at = nearestOnCurve(pts, P.closed, xm, ym, ra * span - span, ra * span + 2 * span);
        const st = { p: p, j: at.j, t: at.t, sign: hi === a ? 1 : -1, d: Math.abs(ea - eb), hiEp: Math.max(ea, eb), loEp: Math.min(ea, eb), lo: lo, hi: hi, kind: P.kind, w: w, ux: ((lo % W)) - ((hi % W)), uy: (((lo / W) | 0)) - (((hi / W) | 0)), deck: deck[hi] === deck[hi] };
        addStep(lo, st);
      }
      void m;
    }
    return { polys: polys, buckets: buckets, steps: steps, state: state, deck: deck, water: dk.water, pile: dk.pile, deckCount: dk.count, lamps: lamps, lampAt: lampAt, stageRef: stageRefOf(state) };
  }
  /** the normal stage at the bayou's middle: when the season moves it, the decks (and their steps) follow on the next bake */
  function stageRefOf(state) {
    try { const hy = mod('hydro'), b = state.plot && state.plot.bayou; if (!hy || typeof hy.normalStageAt !== 'function' || !b || !b.length) return 0; return Math.round(fin(hy.normalStageAt(state, b[b.length >> 1]), 0) * 20) / 20; } catch (e) { return 0; }
  }
  function ensureCurves(state) {
    if (curves && !curvesDirty && curves.state === state) return curves;
    try { curves = buildCurves(state); } catch (e) { rerr('curves', e); curves = null; }
    curvesDirty = false;
    return curves;
  }
  /** clip to the tile's ground diamond at ep, grown CLIP_EPS toward the S/E neighbours (drawn later: their ground overdraws the
   *  overlap, so the shared edge never shows an anti-aliased conflation seam) and stretched up/down for rails/posts */
  function clipTile(g, ch, tx, ty, ep, up, down) {
    const e = CLIP_EPS, px = (x, y) => (x - y) * 32 - ch.ox, py = (x, y) => (x + y) * 16 - ep - ch.oy;
    const Tx = px(tx - 0.5, ty - 0.5), Ty = py(tx - 0.5, ty - 0.5), Rx = px(tx + 0.5 + e, ty - 0.5), Ry = py(tx + 0.5 + e, ty - 0.5);
    const Bx = px(tx + 0.5 + e, ty + 0.5 + e), By = py(tx + 0.5 + e, ty + 0.5 + e), Lx = px(tx - 0.5, ty + 0.5 + e), Ly = py(tx - 0.5, ty + 0.5 + e);
    tfIdent(g); g.beginPath();
    g.moveTo(Tx, Ty - up); g.lineTo(Rx, Ry - up); g.lineTo(Rx, Ry + down); g.lineTo(Bx, By + down); g.lineTo(Lx, Ly + down); g.lineTo(Lx, Ly - up); g.closePath(); g.clip();
  }
  /** ground units → chunk px at elevation ep (the brief's affine: round joins and caps squash with the iso view) */
  function groundTransform(g, ch, ep) { tfIso(g, -ch.ox, -ep - ch.oy); }
  // roads pass: a road's centre dash stops DASH_TRIM tile short of a junction node (same-kind degree ≥ 3) at either end, so three or four
  // arms never pile their dashes on the node centre; a dead end keeps its dash to the end. P.trimA / P.trimB = {k, x, y}: the first / last
  // full curve point the dash keeps and the exact cut point before / after it; a run with less than DASH_MIN tile left carries no dash (P.noDash).
  const DASH_TRIM = 0.45, DASH_MIN = 0.2;
  function dashTrim(P) {
    const pts = P.pts, n = pts.length >> 1; if (n < 2 || !P.deg) return;
    const jA = P.deg[0] >= 3, jB = P.deg[1] >= 3; if (!jA && !jB) return;
    const cum = new Float64Array(n); for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]);
    const total = cum[n - 1];
    if (total - DASH_TRIM * ((jA ? 1 : 0) + (jB ? 1 : 0)) < DASH_MIN) { P.noDash = true; return; }
    const cut = (d) => { let k = 1; while (k < n - 1 && cum[k] < d) k++; const L = cum[k] - cum[k - 1] || 1, t = clamp((d - cum[k - 1]) / L, 0, 1); return { k: k, x: pts[2 * k - 2] + (pts[2 * k] - pts[2 * k - 2]) * t, y: pts[2 * k - 1] + (pts[2 * k + 1] - pts[2 * k - 1]) * t }; };
    if (jA) P.trimA = cut(DASH_TRIM);
    if (jB) { const c = cut(total - DASH_TRIM); P.trimB = { k: c.k - 1, x: c.x, y: c.y }; }
  }
  /** build one path from the tile's ranges that match (stub?, kind); returns the number of subpaths. `dash` builds the road's dash path instead:
   *  the same ranges cut back to the polyline's trim points (dashTrim), nothing for a noDash run */
  function buildPath(g, cv, list, stub, kind, offset, dash) {
    let n = 0;
    for (let r = 0; r < list.length; r++) {
      const rg = list[r], P = cv.polys[rg.p]; if (!!P.stub !== stub || P.kind !== kind) continue;
      if (dash && P.noDash) continue;
      const pts = P.pts, np = pts.length >> 1;
      let lo = rg.a, hi = rg.b + 1, pre = null, post = null;
      if (dash && !P.closed) {
        const A = P.trimA, B = P.trimB;
        if (A) { if (hi < A.k) continue; if (lo < A.k) { lo = A.k; pre = A; } }
        if (B) { if (lo > B.k) continue; if (hi > B.k) { hi = B.k; post = B; } }
        if (lo > hi) continue;
      }
      if (n === 0) g.beginPath();
      if (pre) g.moveTo(pre.x, pre.y);
      for (let k = lo; k <= hi; k++) {
        const j = P.closed ? k % np : k; let x = pts[2 * j], y = pts[2 * j + 1];
        if (offset) { const nrm = normalAt(pts, np, P.closed, j); x += nrm[0] * offset; y += nrm[1] * offset; }
        if (k === lo && !pre) g.moveTo(x, y); else g.lineTo(x, y);
      }
      if (post) g.lineTo(post.x, post.y);
      n++;
    }
    return n;
  }
  /** one surface kind of a tile: the body layers on the full path, then (roads) the dash layer on the trimmed dash path */
  function strokeKind(g, C, cv, list, kind, stub, seed) {
    if (!stub && kind === SURF.ROAD) {
      if (buildPath(g, cv, list, false, kind, 0, false)) strokeLayers(g, C, kind, false, seed, 'base');
      if (buildPath(g, cv, list, false, kind, 0, true)) strokeLayers(g, C, kind, false, seed, 'marks');
      return;
    }
    if (buildPath(g, cv, list, stub, kind, 0, false)) strokeLayers(g, C, kind, stub, seed, 'all');
  }
  const NRM = [0, 0];
  function normalAt(pts, np, closed, j) {
    const a = closed ? (j - 1 + np) % np : Math.max(0, j - 1), b = closed ? (j + 1) % np : Math.min(np - 1, j + 1);
    const dx = pts[2 * b] - pts[2 * a], dy = pts[2 * b + 1] - pts[2 * a + 1], L = Math.hypot(dx, dy) || 1;
    NRM[0] = -dy / L; NRM[1] = dx / L; return NRM;
  }
  const HD_MATERIAL = [null, 'gravel', 'asphalt', 'boardwalk', null, 'concrete'];   // by surface kind (PATH, ROAD, BOARDWALK, —, BRIDGE)
  /** stroke the CURRENT path as surface `kind`; layers (roads pass) = 'all' | 'base' (curb + body, no marks) | 'marks' (the centre dash only) */
  function strokeLayers(g, C, kind, stub, seed, layers) {
    const w = stub ? STUB_W : CURVE_W[kind], base = layers !== 'marks', marks = layers !== 'base';
    if (hdTerrain && BSU.brush) {   // H1: the brush's layered stroke (edge AO, body, lit crown, highlight thread, material marks) in ground units under the iso transform
      BSU.brush.strokePath(g, w, hdEnvOf(g), { material: HD_MATERIAL[kind] || 'gravel', stub: stub, seed: seed, unit: 32, layers: layers || 'all' }); drawCalls += stub ? 2 : (base && marks ? 6 : base ? 5 : 1); return;
    }
    g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(EMPTY_DASH); g.lineDashOffset = 0;
    if (kind === SURF.PATH) {
      g.lineWidth = w + 0.07; g.strokeStyle = C.pathEdge; g.stroke();
      g.lineWidth = w; g.strokeStyle = C.path; g.stroke(); drawCalls += 2;
      if (!stub) {
        g.lineWidth = w * 0.45; g.strokeStyle = C.pathHi; g.stroke();
        g.lineCap = 'butt'; g.lineWidth = 0.05; g.setLineDash(DASH_SPECK); g.lineDashOffset = (seed % 7) * 0.023; g.strokeStyle = C.pathDk; g.stroke();
        g.lineDashOffset = (seed % 5) * 0.031 + 0.07; g.strokeStyle = C.pathEdge; g.stroke(); drawCalls += 3;
      }
    } else if (kind === SURF.ROAD) {
      if (base) { g.lineWidth = w + 0.1; g.strokeStyle = C.curb; g.stroke(); g.lineWidth = w; g.strokeStyle = C.road; g.stroke(); drawCalls += 2; }
      if (!stub && marks) { g.lineCap = 'butt'; g.lineWidth = 0.045; g.setLineDash(DASH_ROAD); g.strokeStyle = C.dash; g.stroke(); drawCalls++; }
    } else if (kind === SURF.BRIDGE) {   // bridge pass: a pale concrete deck with a dark kerb, expansion joints and a centre line
      g.lineWidth = w + 0.1; g.strokeStyle = C.kerb; g.stroke();
      g.lineWidth = w; g.strokeStyle = C.bridgeDeck; g.stroke(); drawCalls += 2;
      if (!stub) {
        g.lineCap = 'butt'; g.lineWidth = w - 0.04; g.setLineDash(DASH_JOINT); g.lineDashOffset = (seed % 5) * 0.04; g.strokeStyle = C.bridgeJoint; g.stroke();
        g.lineWidth = 0.04; g.setLineDash(EMPTY_DASH); g.strokeStyle = C.bridgeLine; g.stroke(); drawCalls += 2;
      }
    } else {   // boardwalk: dark cypress edge, weathered planks with gaps, a lighter plank now and then
      g.lineWidth = w + 0.1; g.strokeStyle = C.rail; g.stroke();
      g.lineWidth = w; g.strokeStyle = C.deck; g.stroke(); drawCalls += 2;
      if (!stub) {
        g.lineCap = 'butt'; g.lineWidth = w - 0.02; g.setLineDash(DASH_PLANK); g.lineDashOffset = 0; g.strokeStyle = C.gap; g.stroke();
        g.setLineDash(DASH_WEATHER); g.lineDashOffset = (seed % 9) * 0.05 + 0.04; g.strokeStyle = C.deckHi; g.stroke(); drawCalls += 2;
      }
    }
  }
  /** posts under a boardwalk's viewer-side edge (every other smoothed point ≈ 0.25 tile) */
  function boardwalkPosts(g, C, ch, cv, list, ep) {
    tfIdent(g);
    for (let r = 0; r < list.length; r++) {
      const rg = list[r], P = cv.polys[rg.p]; if (P.stub || P.kind !== SURF.BOARDWALK) continue;
      const pts = P.pts, np = pts.length >> 1, off = P.w * 0.5 + 0.03;
      for (let k = rg.a; k <= rg.b + 1; k++) {
        const j = P.closed ? k % np : k; if (j & 1) continue;
        const nrm = normalAt(pts, np, P.closed, j); let nx = nrm[0], ny = nrm[1]; if (nx + ny < 0) { nx = -nx; ny = -ny; }
        const x = pts[2 * j] + nx * off, y = pts[2 * j + 1] + ny * off;
        const sx = Math.round((x - y) * 32 - ch.ox), sy = Math.round((x + y) * 16 - ep - ch.oy);
        g.fillStyle = C.post; g.fillRect(sx - 1, sy, 2, 3); g.fillStyle = C.postShadow; g.fillRect(sx - 2, sy + 3, 4, 1); drawCalls += 2;
      }
    }
  }
  // ---- bridge pass: decks over water -----------------------------------------------------------------------------
  /** clip: the diamond's upper edges at topEp (raised `up` px) and its lower edges at botEp (+down), grown CLIP_EPS to the S/E like clipTile */
  function clipHex(g, ch, tx, ty, topEp, botEp, up, down) {
    const e = CLIP_EPS, px = (x, y) => (x - y) * 32 - ch.ox, py = (x, y, ep) => (x + y) * 16 - ep - ch.oy;
    const Tx = px(tx - 0.5, ty - 0.5), Rx = px(tx + 0.5 + e, ty - 0.5), Bx = px(tx + 0.5 + e, ty + 0.5 + e), Lx = px(tx - 0.5, ty + 0.5 + e);
    tfIdent(g); g.beginPath();
    g.moveTo(Tx, py(tx - 0.5, ty - 0.5, topEp) - up); g.lineTo(Rx, py(tx + 0.5 + e, ty - 0.5, topEp) - up);
    g.lineTo(Rx, py(tx + 0.5 + e, ty - 0.5, botEp)); g.lineTo(Bx, py(tx + 0.5 + e, ty + 0.5 + e, botEp) + down); g.lineTo(Lx, py(tx - 0.5, ty + 0.5 + e, botEp));
    g.lineTo(Lx, py(tx - 0.5, ty + 0.5 + e, topEp) - up); g.closePath(); g.clip();
  }
  /** stilts (boardwalk: 2-px cypress posts every ≈ 0.25 tile on the viewer-side edge) or piers (road / bridge: 4-px concrete columns
   *  every ≈ 2 tiles under both edges) from the deck down to botEp, with a waterline mark where they enter the water */
  function deckStilts(g, C, ch, cv, list, kind, deckEp, waterEp, botEp, wetAt, piled) {
    tfIdent(g);
    const pier = kind !== SURF.BOARDWALK && !piled, off = CURVE_W[kind] * 0.5 + (pier ? -0.03 : piled ? -0.05 : 0.03);
    for (let r = 0; r < list.length; r++) {
      const rg = list[r], P = cv.polys[rg.p]; if (P.stub || P.kind !== kind) continue;
      const pts = P.pts, np = pts.length >> 1;
      for (let k = rg.a; k <= rg.b + 1; k++) {
        const j = P.closed ? k % np : k;
        if (pier ? (j % 16 !== 4) : piled ? (j % 4 !== 2) : (j & 1)) continue;   // S2: a pile bent every half tile under a road on pilings
        const nrm = normalAt(pts, np, P.closed, j);
        for (let s = -1; s <= 1; s += 2) {
          if (!pier && !piled && (nrm[0] + nrm[1]) * s < 0) continue;
          const x = pts[2 * j] + nrm[0] * off * s, y = pts[2 * j + 1] + nrm[1] * off * s;
          if (!wetAt(x, y)) continue;
          const sx = Math.round((x - y) * 32 - ch.ox), top = Math.round((x + y) * 16 - deckEp - ch.oy), wl = Math.round((x + y) * 16 - waterEp - ch.oy), bot = Math.round((x + y) * 16 - botEp - ch.oy);
          if (pier) { g.fillStyle = C.pier; g.fillRect(sx - 2, top, 4, bot - top + 1); g.fillStyle = C.pierDark; g.fillRect(sx + 1, top, 1, bot - top + 1); g.fillStyle = C.waterline; g.fillRect(sx - 3, wl, 6, 1); drawCalls += 3; }
          else if (piled) { g.fillStyle = C.pier; g.fillRect(sx - 1, top, 2, bot - top + 1); g.fillStyle = C.pierDark; g.fillRect(sx, top, 1, bot - top + 1); g.fillStyle = C.postShadow; g.fillRect(sx - 2, wl, 4, 1); drawCalls += 3; }   // a slim concrete pile, its foot in the marsh
          else { g.fillStyle = C.post; g.fillRect(sx - 1, top, 2, bot - top + 1); g.fillStyle = C.postShadow; g.fillRect(sx - 2, wl, 4, 1); drawCalls += 2; }
        }
      }
    }
  }
  /** rails along both deck edges: a low cypress rail on a boardwalk; purple truss rails with gold caps on a road bridge / Pedestrian Bridge */
  function deckRails(g, C, ch, cv, list, kind, deckEp, piled) {
    const wood = kind === SURF.BOARDWALK, h = wood ? 5 : piled ? 4 : 8, off = CURVE_W[kind] * 0.5 - 0.04;
    if (piled) {   // S2: a road on pilings carries a low steel guard rail (posts and one rail), not the bridge's purple truss
      tfIdent(g);
      for (let r = 0; r < list.length; r++) {
        const rg = list[r], P = cv.polys[rg.p]; if (P.stub || P.kind !== kind) continue;
        const pts = P.pts, np = pts.length >> 1;
        for (let k = rg.a; k <= rg.b + 1; k++) {
          const j = P.closed ? k % np : k; if (j & 3) continue;
          const nrm = normalAt(pts, np, P.closed, j);
          for (let s = -1; s <= 1; s += 2) { const x = pts[2 * j] + nrm[0] * off * s, y = pts[2 * j + 1] + nrm[1] * off * s; g.fillStyle = C.steelDark; g.fillRect(Math.round((x - y) * 32 - ch.ox), Math.round((x + y) * 16 - deckEp - ch.oy) - h, 1, h); drawCalls++; }
        }
      }
      groundTransform(g, ch, deckEp + h); g.lineJoin = 'round'; g.lineCap = 'butt'; g.setLineDash(EMPTY_DASH); g.lineWidth = 0.05;
      for (let s = -1; s <= 1; s += 2) { if (!buildPath(g, cv, list, false, kind, s * off)) continue; g.strokeStyle = s < 0 ? C.concrete : C.kerb; g.stroke(); drawCalls++; }
      return;
    }
    tfIdent(g);
    for (let r = 0; r < list.length; r++) {
      const rg = list[r], P = cv.polys[rg.p]; if (P.stub || P.kind !== kind) continue;
      const pts = P.pts, np = pts.length >> 1, prev = [null, null];
      for (let k = rg.a; k <= rg.b + 1; k++) {
        const j = P.closed ? k % np : k; if (j & 1) continue;
        const nrm = normalAt(pts, np, P.closed, j);
        for (let s = -1; s <= 1; s += 2) {
          const q = (s + 1) >> 1, x = pts[2 * j] + nrm[0] * off * s, y = pts[2 * j + 1] + nrm[1] * off * s;
          const sx = Math.round((x - y) * 32 - ch.ox), sy = Math.round((x + y) * 16 - deckEp - ch.oy);
          g.fillStyle = wood ? C.rail : C.purpleShadow; g.fillRect(sx, sy - h, 1, h); drawCalls++;
          if (!wood) {
            if ((j & 7) === 0) { g.fillStyle = C.gold; g.fillRect(sx - 1, sy - h - 1, 3, 1); drawCalls++; }
            if (prev[q]) { g.strokeStyle = C.purpleShadow; g.lineWidth = 1; g.beginPath(); g.moveTo(prev[q][0] + 0.5, prev[q][1] - h + 0.5); g.lineTo(sx + 0.5, sy - 1.5); g.stroke(); drawCalls++; }   // truss diagonal
          }
          prev[q] = [sx, sy];
        }
      }
    }
    groundTransform(g, ch, deckEp + h); g.lineJoin = 'round'; g.lineCap = 'butt'; g.setLineDash(EMPTY_DASH); g.lineWidth = wood ? 0.05 : 0.07;
    for (let s = -1; s <= 1; s += 2) { if (!buildPath(g, cv, list, false, kind, s * off)) continue; g.strokeStyle = wood ? C.rail : (s < 0 ? C.purple : C.purple2); g.stroke(); drawCalls++; }
    if (!wood) { groundTransform(g, ch, deckEp + 2); g.lineWidth = 0.04; for (let s = -1; s <= 1; s += 2) { if (!buildPath(g, cv, list, false, kind, s * off)) continue; g.strokeStyle = C.purpleShadow; g.stroke(); drawCalls++; } }
  }
  /** a lamp post on the deck's viewer-side edge (lit at night by render_fx through curves.lamps) */
  function deckLamp(g, C, ch, L, kind, deckEp) {
    tfIdent(g);
    const sx = Math.round((L.x - L.y) * 32 - ch.ox), sy = Math.round((L.x + L.y) * 16 - deckEp - ch.oy), wood = kind === SURF.BOARDWALK, H = wood ? 11 : 14;
    g.fillStyle = wood ? C.post : C.lampPost; g.fillRect(sx, sy - H, 1, H); g.fillRect(sx - 1, sy - 1, 3, 1);
    g.fillStyle = C.lampCap; g.fillRect(sx - 1, sy - H - 3, 3, 1);
    g.fillStyle = C.lampHead; g.fillRect(sx - 1, sy - H - 2, 3, 2); drawCalls += 4;
  }
  /** one deck tile: the shadow on the water, stilts / piers, the deck at deckEp, rails, its lamp and any steps keyed to it.
   *  `full` (the ground canvas copy, under the live water: what shows when a surge overtops the deck) runs the stilts to the
   *  bed so they show through shallow water; the deck-layer copy (drawn after the water) stops them at the water surface */
  function drawDeckAt(g, ch, cv, i, tx, ty, sf, deckEp, waterEp, bedEp, full, wetAt) {
    const list = cv.buckets.get(i), steps = cv.steps.get(i);
    if (!list && !steps) return;
    const C = curveColors(), w = CURVE_W[sf];
    if (list) {
      g.save(); clipTile(g, ch, tx, ty, waterEp, 0, 0);   // the shadow stays on the water
      tfIso(g, -ch.ox + 6, -waterEp - ch.oy + 4); g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(EMPTY_DASH);
      for (let pass = 0; pass < 2; pass++) if (buildPath(g, cv, list, pass === 0, sf, 0)) { g.lineWidth = (pass ? w : STUB_W) + 0.08; g.strokeStyle = C.shadow; g.stroke(); drawCalls++; }
      g.restore();
      g.save(); clipHex(g, ch, tx, ty, deckEp, full ? bedEp : waterEp, DECK_UP, 2);
      const piled = sf === SURF.ROAD && !!(cv.pile && cv.pile[i]);   // movement and scale pass (S2): a road on pilings over the marsh
      deckStilts(g, C, ch, cv, list, sf, deckEp, waterEp, full ? Math.min(bedEp, waterEp) : waterEp, wetAt, piled);
      if (piled) {   // the slab's edge: a dark band 3 px under the deck, so the road reads as a deck on piles and not as paint on the marsh
        groundTransform(g, ch, deckEp - 3); g.lineJoin = 'round'; g.lineCap = 'butt'; g.setLineDash(EMPTY_DASH);
        if (buildPath(g, cv, list, false, sf, 0)) { g.lineWidth = w + 0.1; g.strokeStyle = C.pierDark; g.stroke(); drawCalls++; }
      }
      groundTransform(g, ch, deckEp);
      for (let pass = 0; pass < 2; pass++) strokeKind(g, C, cv, list, sf, pass === 0, hash(tx, ty));
      deckRails(g, C, ch, cv, list, sf, deckEp, piled);
      const L = cv.lampAt.get(i); if (L) deckLamp(g, C, ch, L, sf, deckEp);
      g.restore();
    }
    if (steps) for (let k = 0; k < steps.length; k++) drawStep(g, C, ch, cv, steps[k]);
  }
  function dropDeck(ch) { if (ch.deck) { try { ch.deck.width = 1; ch.deck.height = 1; } catch (e) { /* stub */ } } ch.deck = null; ch.deckCtx = null; ch.deckTiles = null; ch.deckMaster = 0; }
  function deckChunks() { let n = 0; for (let k = 0; k < NCH; k++) if (chunks[k] && chunks[k].deck) n++; return n; }
  /** bake one deck tile into the ground canvas (full stilts) and the chunk's deck layer; records the tile's window for deckPass */
  function bakeDeckTile(ch, g, cv, i, tx, ty, sf, bedEp, state) {
    const deckEp = Math.round(cv.deck[i] * PXFT), waterEp = Math.round(fin(cv.water[i], cv.deck[i]) * PXFT), t = state.tiles;
    const wetAt = (x, y) => { const xi = Math.round(x), yi = Math.round(y); if (xi < 0 || yi < 0 || xi >= W || yi >= HGT) return false; const j = yi * W + xi; return wetOf(t, j) || cv.deck[j] === cv.deck[j]; };   // roads pass: piers stand in the marsh under a bank deck too
    drawDeckAt(g, ch, cv, i, tx, ty, sf, deckEp, waterEp, bedEp, true, wetAt);
    const m = g._bs || 1;   // H1: the deck layer bakes at the chunk's master (H0 left it at 1×)
    if (!ch.deck) { ch.deck = makeCanvas(CW * m, ch.hh * m); ch.deckCtx = ctx2d(ch.deck); }
    else if (ch.deck.width !== CW * m || ch.deck.height !== ch.hh * m) { ch.deck.width = CW * m; ch.deck.height = ch.hh * m; }
    ch.deckMaster = m; ch.deckCtx._bs = m;
    const dg = ch.deckCtx; dg.globalAlpha = 1; dg.globalCompositeOperation = 'source-over'; dg.imageSmoothingEnabled = false;
    drawDeckAt(dg, ch, cv, i, tx, ty, sf, deckEp, waterEp, bedEp, false, wetAt);
    const wx = (tx - ty) * 32 - ch.ox, y0 = (tx + ty) * 16 - deckEp - ch.oy - 16 - DECK_UP, y1 = (tx + ty) * 16 - waterEp - ch.oy + 16 + 4;
    const x0 = Math.max(0, wx - 34), x1 = Math.min(CW, wx + 34), ya = Math.max(0, y0), yb = Math.min(ch.hh, y1);
    if (x1 > x0 && yb > ya) ch.deckTiles.push({ i: i, sf: sf, x: x0, y: ya, w: x1 - x0, h: yb - ya });
  }
  function culvertPipes(g, C, wx, wy) {   // (the old bed-level piers / bridgeRails are gone: decks over water are drawDeckAt's)
    tfIdent(g);
    for (let s = -1; s <= 1; s += 2) { const x = wx + s * 14 - 2, y = wy + 6; g.fillStyle = C.steelDark; g.fillRect(x, y, 4, 4); g.fillStyle = C.black; g.fillRect(x + 1, y + 1, 2, 2); g.fillStyle = C.steelDk2; g.fillRect(x, y + 4, 4, 1); drawCalls += 3; }
  }
  /** the surface pieces that touch tile i, drawn at its elevation (called for every non-fence tile; cheap when none);
   *  a deck tile (bridge pass) passes skipKind = its own surface: that kind, and its steps, are drawDeckAt's at deck elevation */
  /** crossings pass: a surface of another kind that spills into tile i (its dead end run on to the shared edge, and the round cap past it) is drawn
   *  there only when it lies at this tile's level. Hidden on a deck tile (the piece would sit on the bed, under the water: the gravel blob below a
   *  bridge's end), and where every tile of that kind around i is a deck (a bridge's or a boardwalk's cap would lie on the bank, feet under its own
   *  deck: the "floating round cap"; the steps drawStep draws are what meets the ground there). Ground-level joins (a path into a road) are untouched. */
  function spillHidden(cv, tx, ty, kind, onDeck) {
    if (onDeck) return true;
    const deck = cv.deck, surf = cv.state && cv.state.tiles ? cv.state.tiles.surface : null; if (!deck || !surf) return false;
    let any = false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const x = tx + dx, y = ty + dy; if (x < 0 || y < 0 || x >= W || y >= HGT) continue;
      const j = y * W + x; if (surf[j] !== kind) continue;
      if (deck[j] !== deck[j]) return false;   // a ground-level tile of that kind beside us: a flush join
      any = true;
    }
    return any;
  }
  function drawCurvesAt(g, ch, cv, i, tx, ty, ep, wx, wy, sf, wet, canal, skipKind) {
    const list = cv.buckets.get(i), steps = skipKind ? null : cv.steps.get(i);
    if (!list && !steps) return;
    const C = curveColors();
    if (list) {
      const down = sf === SURF.BOARDWALK && !wet ? 5 : 0;
      g.save();
      clipTile(g, ch, tx, ty, ep, 0, down);
      if (sf === SURF.BOARDWALK && !wet) boardwalkPosts(g, C, ch, cv, list, ep);
      groundTransform(g, ch, ep);
      let hide = 0; for (let q = 0; q < CURVE_KINDS.length; q++) { const kind = CURVE_KINDS[q]; if (kind !== sf && kind !== skipKind && spillHidden(cv, tx, ty, kind, !!skipKind)) hide |= 1 << q; }
      for (let pass = 0; pass < 2; pass++) for (let q = 0; q < CURVE_KINDS.length; q++) { const kind = CURVE_KINDS[q]; if (kind === skipKind || (hide & (1 << q))) continue; strokeKind(g, C, cv, list, kind, pass === 0, hash(tx, ty)); }
      if (canal) culvertPipes(g, C, wx, wy);
      g.restore();
    }
    if (steps) for (let k = 0; k < steps.length; k++) drawStep(g, C, ch, cv, steps[k]);
  }
  /** stairs (paths, boardwalks) or a ramp (roads) from the shared edge at the higher level down into the lower tile, along the curve */
  function drawStep(g, C, ch, cv, st) {
    const P = cv.polys[st.p], pts = P.pts, hw = st.w * 0.5, d = st.d;
    const px = (x, y) => (x - y) * 32 - ch.ox, py = (x, y, e) => (x + y) * 16 - e - ch.oy;
    tfIdent(g); g.setLineDash(EMPTY_DASH); g.lineWidth = 1; g.lineJoin = 'miter'; g.lineCap = 'butt';
    const S = [];
    const quad = (k0, e0, k1, e1, fill, grow) => {   // the curve strip between samples k0 and k1 (indices into S), corners at levels e0/e1
      const hg = hw + (grow || 0);
      const x0 = S[k0 * 4], y0 = S[k0 * 4 + 1], nx0 = S[k0 * 4 + 2] * hg, ny0 = S[k0 * 4 + 3] * hg, x1 = S[k1 * 4], y1 = S[k1 * 4 + 1], nx1 = S[k1 * 4 + 2] * hg, ny1 = S[k1 * 4 + 3] * hg;
      g.fillStyle = fill; g.beginPath();
      g.moveTo(px(x0 - nx0, y0 - ny0), py(x0 - nx0, y0 - ny0, e0)); g.lineTo(px(x0 + nx0, y0 + ny0), py(x0 + nx0, y0 + ny0, e0));
      g.lineTo(px(x1 + nx1, y1 + ny1), py(x1 + nx1, y1 + ny1, e1)); g.lineTo(px(x1 - nx1, y1 - ny1), py(x1 - nx1, y1 - ny1, e1));
      g.closePath(); g.fill(); drawCalls++;
    };
    const riser = (k, eTop, eBot, fill) => {     // vertical face across the strip at sample k
      const x = S[k * 4], y = S[k * 4 + 1], nx = S[k * 4 + 2] * hw, ny = S[k * 4 + 3] * hw;
      g.fillStyle = fill; g.beginPath();
      g.moveTo(px(x - nx, y - ny), py(x - nx, y - ny, eTop)); g.lineTo(px(x + nx, y + ny), py(x + nx, y + ny, eTop));
      g.lineTo(px(x + nx, y + ny), py(x + nx, y + ny, eBot)); g.lineTo(px(x - nx, y - ny), py(x - nx, y - ny, eBot));
      g.closePath(); g.fill(); drawCalls++;
    };
    const line = (k, e, color, grow) => {        // 1-px line across the strip at sample k and level e
      const x = S[k * 4], y = S[k * 4 + 1], nx = S[k * 4 + 2] * (hw + (grow || 0)), ny = S[k * 4 + 3] * (hw + (grow || 0));
      g.strokeStyle = color; g.beginPath(); g.moveTo(px(x - nx, y - ny), py(x - nx, y - ny, e)); g.lineTo(px(x + nx, y + ny), py(x + nx, y + ny, e)); g.stroke(); drawCalls++;
    };
    const landing = (k0, L0, fill, edge, grow) => {   // bridge pass: a wider pad at the foot of a deck's stairs / ramp, on the land
      sampleCurve(pts, P.closed, st.j, st.t, st.sign, [L0, L0 + 0.2], S);
      quad(k0, st.loEp, k0 + 1, st.loEp, fill, grow); g.strokeStyle = edge; line(k0 + 1, st.loEp, edge, grow);
    };
    if (d < 3) {   // under half a foot: a short ramp wedge blends the two levels
      sampleCurve(pts, P.closed, st.j, st.t, st.sign, [0, 0.1], S);
      quad(0, st.hiEp, 1, st.loEp, st.kind === SURF.ROAD ? C.ramp : st.kind === SURF.BRIDGE ? C.bridgeRamp : st.kind === SURF.BOARDWALK ? C.deckLo : C.pathLo);
      return;
    }
    if (st.kind === SURF.ROAD || st.kind === SURF.BRIDGE) {   // cars take a ramp, not stairs: asphalt slope with its curbs and hatched edge marks; the Pedestrian Bridge a longer concrete ramp with handrails
      const bridge = st.kind === SURF.BRIDGE, L = bridge ? Math.min(0.9, 0.2 + d * 0.02) : Math.min(0.5, 0.12 + d * 0.012);
      sampleCurve(pts, P.closed, st.j, st.t, st.sign, [0, L * 0.25, L * 0.5, L * 0.75, L], S);
      quad(0, st.hiEp, 4, st.loEp, bridge ? C.bridgeRamp : C.ramp);
      g.strokeStyle = bridge ? C.kerb : C.curb; g.beginPath();
      for (let s = -1; s <= 1; s += 2) for (let k = 0; k <= 4; k++) { const e = st.hiEp - (st.hiEp - st.loEp) * k / 4, x = S[k * 4] + S[k * 4 + 2] * hw * s, y = S[k * 4 + 1] + S[k * 4 + 3] * hw * s; if (k === 0) g.moveTo(px(x, y), py(x, y, e)); else g.lineTo(px(x, y), py(x, y, e)); }
      g.stroke(); drawCalls++;
      if (bridge) {   // handrail posts down the ramp on both sides, a purple rail over them
        for (let s = -1; s <= 1; s += 2) { g.beginPath(); for (let k = 0; k <= 4; k++) { const e = st.hiEp - (st.hiEp - st.loEp) * k / 4, x = S[k * 4] + S[k * 4 + 2] * hw * s, y = S[k * 4 + 1] + S[k * 4 + 3] * hw * s, sx = Math.round(px(x, y)), sy = Math.round(py(x, y, e)); g.fillStyle = C.purpleShadow; g.fillRect(sx, sy - 7, 1, 7); if (k === 0) g.moveTo(sx + 0.5, sy - 7.5); else g.lineTo(sx + 0.5, sy - 7.5); } g.strokeStyle = s < 0 ? C.purple : C.purple2; g.stroke(); drawCalls += 6; }
      } else for (let k = 1; k <= 3; k++) line(k, st.hiEp - (st.hiEp - st.loEp) * k / 4, C.hatch, -0.06);
      return;
    }
    const wood = st.kind === SURF.BOARDWALK, tread = wood ? C.woodTread : C.stoneTread, rise = wood ? C.woodRiser : C.stoneRiser, nose = wood ? C.woodNose : C.stoneNose;
    const nT = d < 5 ? 2 : clamp(Math.round(d / 3), 3, 6), run = Math.min(0.15, 0.6 / nT);   // half-foot shoulders: two shallow steps
    const dists = []; for (let k = 0; k <= nT; k++) dists.push(k * run);
    sampleCurve(pts, P.closed, st.j, st.t, st.sign, dists, S);
    const level = (k) => Math.round(st.hiEp - d * k / nT);
    const toward = (st.ux + st.uy) > 0;   // the lower tile lies toward the viewer: the face is visible, paint top → bottom
    for (let q = 0; q < nT; q++) {
      const k = toward ? q + 1 : nT - q;   // riser k sits at sample k-1 between levels k-1 and k; tread k spans samples k-1..k at level k
      if (toward) { riser(k - 1, level(k - 1), level(k), rise); if (k < nT) { quad(k - 1, level(k), k, level(k), tread); line(k, level(k), nose); } }
      else { if (k < nT) { quad(k - 1, level(k), k, level(k), tread); line(k, level(k), nose); } riser(k - 1, level(k - 1), level(k), rise); }
    }
    if (st.deck && wood) landing(nT + 1, nT * run, C.deck, C.rail, 0.1);   // the boardwalk's landing where it meets the land
    // handrail posts at both ends
    g.fillStyle = C.post;
    for (let s = -1; s <= 1; s += 2) for (let k = 0; k <= nT; k += nT) {
      const x = S[k * 4] + S[k * 4 + 2] * (hw + 0.03) * s, y = S[k * 4 + 1] + S[k * 4 + 3] * (hw + 0.03) * s, e = k ? st.loEp : st.hiEp;
      const sx = Math.round(px(x, y)), sy = Math.round(py(x, y, e)); g.fillStyle = C.post; g.fillRect(sx, sy - 6, 1, 6); g.fillRect(sx - 1, sy - 7, 3, 1); drawCalls += 2;
    }
  }
  M.curves = { trace: traceNets, smooth: smoothPoly, runs: elevRuns, build: buildCurves, current: () => curves, invalidate: () => { curvesDirty = true; }, spillHidden: spillHidden,
    straighten: straightenStairs, trim: dashTrim, path: buildPath, widths: CURVE_W, stairDev: STAIR_DEV, dashTrim: DASH_TRIM,   // roads pass (tests)
    deckOf: (i) => (curves && curves.deck && i >= 0 && i < N) ? curves.deck[i] : NaN, decksDrawn: () => decksDrawn, deckChunks: deckChunks, clearance: DECK_KIND_FT, overtopped: (i) => overtoppedNow.has(i),
    deckStats: () => Object.assign({ chunks: chunks.filter((c) => c && c.deck).map((c) => [c.cx, c.cy, c.deckTiles ? c.deckTiles.length : -1, c.dirty]) }, deckStats) };
  /** bake chunk (cx, cy) at 1× into its canvas (ARCHITECTURE §6.3 step 2) */
  /** bake chunk ch at `master` (1 = today's 512×416; 2 = the HD 1024×832 canvas, H0: the same layers through a 2× transform, HD families at master 2) */
  function bakeChunk(ch, state, master) {
    const sp = S();
    const m = master === 2 ? 2 : 1, pw = CW * m, ph = ch.hh * m;
    if (!ch.canvas) { ch.canvas = makeCanvas(pw, ph); ch.ctx = ctx2d(ch.canvas); }
    else if (ch.canvas.width !== pw || ch.canvas.height !== ph) { ch.canvas.width = pw; ch.canvas.height = ph; }
    const g = ch.ctx, tb = nowMs();
    g._bs = m; bakeM = m; ch.master = m; ch.bytes = pw * ph * 4;
    hdTerrain = typeof sp.isHD === 'function' && sp.isHD('tile:4') === true;   // H1: re-read per bake (a test may register / unregister the terrain families between frames)
    tfIdent(g);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.imageSmoothingEnabled = false;   // pen sprites pixel-double crisply under the 2× transform; brush calls set smoothing themselves
    g.clearRect(0, 0, CW, ch.hh);
    const t = state.tiles, elev = t.elev, type = t.type, fl = t.flags, surf = t.surface, crest = t.crest, integ = t.integrity, depth = t.depth;
    markCypress(state);
    const cv = ensureCurves(state), deck = cv ? cv.deck : null;
    const fillM = (BSU.buildings && typeof BSU.buildings.fillMask === 'function') ? BSU.buildings.fillMask(state) : null;   // L3: stage + 1 per tile of a Dredge & fill run in progress (null = none)
    const lawn = lawnLookOf(state);   // campus life pass (N26): the Quad Lawns' ground layer (buildings.lawnLayout's look word per tile; null = none on the map)
    if (ch.deck) { try { ch.deckCtx.setTransform(1, 0, 0, 1, 0, 0); ch.deckCtx.clearRect(0, 0, ch.deck.width, ch.deck.height); } catch (e) { /* stub */ } }
    ch.deckTiles = [];
    const bx = ch.cx * CS, by = ch.cy * CS;
    for (let s = 0; s <= CXN + CYN - 2; s++) {              // tiles by tx+ty ascending (draw order inside the chunk)
      for (let dx = Math.max(0, s - (CYN - 1)); dx <= Math.min(CXN - 1, s); dx++) {
        const dy = s - dx, tx = bx + dx, ty = by + dy, i = ty * W + tx;
        const e = fin(elev[i], 0), ty8 = type[i], f = fl[i];
        const ep = Math.round(e * PXFT);                       // whole-pixel elevation: no sub-pixel seams between tiles
        const wx = (tx - ty) * 32 - ch.ox, wy = (tx + ty) * 16 - ep - ch.oy;
        // (a) ground (art pass B1: 8 noise variants; water beds carry bit 8 when shallow, so the cove bed reads sandy)
        const isWaterTy = waterTypeAt(t, i);
        const pos = ((tx & 7) | ((ty & 7) << 3)) << 4, dpt = isWaterTy ? fin(depth[i], 0) : 0;   // block position bits: the marsh pools (pen) / every HD tile's world-anchored noise cross tile edges
        let ref = tref('tile:' + ty8, hdTerrain ? ((dpt < 1.5 ? 8 : 0) | (dpt >= 3 ? 1024 : 0) | pos) : (sp.tileVariant(tx, ty) | (isWaterTy && dpt < 1.5 ? 8 : 0) | (ty8 === T.MARSH ? pos : 0)), 0, 1);
        if (ref) blit1(g, ref, wx, wy);
        if (!isWaterTy) {   // (a2) ground tint: world noise + height + slope, a warm or cool diamond at a small alpha
          const k = groundTone(t, i, tx, ty, e), ka = Math.min(TONE_K.max, Math.abs(k)) * (hdTerrain ? 0.5 : 1);   // H1: half strength over the smooth HD ground (a flat tint diamond stands out more than it did over dithered pixels)
          if (ka > 0.015) { ref = tref(k > 0 ? 'tone:warm' : 'tone:cool', 0, 0, 1); if (ref) { g.globalAlpha = ka; blit1(g, ref, wx, wy); g.globalAlpha = 1; } }
        }
        if (debugHDOn && i === debugTile) { ref = tref('debug:hdtest', 0, 0); if (ref) blit1(g, ref, wx, wy); }   // H0 proof: the chunk path draws the HD cube at the debug tile (BSU.render.debugHD)
        // (b) faces toward the S (lower-left edge) and E (lower-right edge) neighbours: ≥ 1 ft → the cliff sprite,
        //     smaller steps → a thin dark terrace band exactly as tall as the pixel step (no background shows through)
        //     (H1: with the HD cliff family every step ≥ 1 px is a cliff sprite — the 1–5 px variants are the toned terrace bands)
        if (ty < HGT - 1) { const d = ep - Math.round(fin(elev[i + W], 0) * PXFT); if (d >= 1) { if (hdTerrain || d >= C.cliffMin) { ref = tref('cliff', clamp(d, hdTerrain ? 1 : C.cliffMin, C.cliffMax), 0, 1); if (ref) blit1(g, ref, wx, wy); } else stepFace(g, wx, wy, d, false, ty8); } }
        if (tx < W - 1) { const d = ep - Math.round(fin(elev[i + 1], 0) * PXFT); if (d >= 1) { if (hdTerrain || d >= C.cliffMin) { ref = tref('cliff', clamp(d, hdTerrain ? 1 : C.cliffMin, C.cliffMax), 1, 1); if (ref) blit1(g, ref, wx, wy); } else stepFace(g, wx, wy, d, true, ty8); } }
        // (j) static faint water highlight on water tiles (always baked; pass 3 animates on top at 1×/2×)
        if ((f & WATER_FLAGS) || ty8 === T.OPEN_WATER || ty8 === T.BAYOU) { ref = tref('water', 0, 0, 1); if (ref) { g.globalAlpha = 0.35; blit1(g, ref, wx, wy); g.globalAlpha = 1; } }
        // (c) art pass B1 shorelines: a land tile beside water gets a bank along the shared edges (sand / shell on the cove,
        //     mud elsewhere); a water tile beside land gets static ripples under the live water
        if (isWaterTy) { const lm = nbrMask(t, i, tx, ty, landAt); if (lm) { ref = tref('shore:ripple', lm, 0, 1); if (ref) { g.globalAlpha = 0.7; blit1(g, ref, wx, wy); g.globalAlpha = 1; } } }
        else if (ty8 !== T.MARSH) {
          const cv8 = coveOf(state);
          if (cv8[i]) { ref = tref('shore:beach', 0, 0, 1); if (ref) { g.globalAlpha = 0.9; blit1(g, ref, wx, wy); g.globalAlpha = 1; } }   // the cove floor is a shell-sand beach
          const wm = nbrMask(t, i, tx, ty, waterTypeAt);
          if (wm) { const sandy = cv8[i] || (wm & 1 && cv8[i - W]) || (wm & 2 && cv8[i + 1]) || (wm & 4 && cv8[i + W]) || (wm & 8 && cv8[i - 1]); ref = tref(sandy ? 'shore:sand' : 'shore:mud', wm, 0, 1); if (ref) blit1(g, ref, wx, wy); }
        }
        // (d) decorations
        if (ty8 === T.MARSH && surf[i] !== SURF.PATH && surf[i] !== SURF.ROAD && (hash(tx, ty) % 100) < C.reedPct) { ref = tref('reeds', 0, hash(ty, tx) & 1, 1); if (ref) blit1(g, ref, wx + (hash(tx, ty + 9) % 24) - 12, wy + (hash(tx + 3, ty) % 8) - 4); }
        if (ty8 === T.MARSH && surf[i] === 0 && t.owner[i] < 0 && (hash(tx + 5, ty + 2) % 100) < C.shrubPct && marshEdge(t, i, tx, ty)) { const hs = hash(tx + 11, ty + 7); ref = tref('shrub', hs & 3, 0, 1); if (ref) blit1(g, ref, wx + ((hs >> 2) % 28) - 14, wy + ((hs >> 7) % 10) - 2); }   // art pass B2: understory shrubs on the marsh edge
        if ((ty8 === T.DRY || ty8 === T.HIGH) && surf[i] === 0 && t.owner[i] < 0) {   // art pass B1: tufts, patches, wear beside paths
          const hv = hash(tx * 3 + 1, ty * 5 + 2);
          if ((hv % 100) < C.tuftPct) { const dx = ((hv >> 4) % 33) - 16, dy = ((hv >> 10) % 11) - 6; if (Math.abs(dx) / 32 + Math.abs(dy) / 16 <= 0.62) { ref = tref(ty8 === T.HIGH ? 'tuft:high' : 'tuft', hv & 3, 0, 1); if (ref) blit1(g, ref, wx + dx, wy + dy); } }
          if ((hv % 100) >= 100 - C.patchPct) { const dx = ((hv >> 6) % 21) - 10, dy = ((hv >> 12) % 7) - 3; ref = tref(ty8 === T.HIGH ? (((hv >> 3) & 1) ? 'patch:lime' : 'patch:dirt') : (((hv >> 3) & 1) ? 'patch:clover' : 'patch:dirt'), (hv >> 5) & 3, 0, 1); if (ref) blit1(g, ref, wx + dx, wy + dy); }
          if (nbrMask(t, i, tx, ty, surfAt)) { ref = tref('worn', 4 | (hv & 3), 0, 1); if (ref) { g.globalAlpha = 0.35; blit1(g, ref, wx, wy); g.globalAlpha = 1; } }
        }
        if (ty8 >= T.MARSH && ty8 !== T.POND && surf[i] !== SURF.PATH && surf[i] !== SURF.ROAD && (nearCypress(i, tx, ty) || cypStamp[i] === cypGen) && (fin(depth[i], 0) > 0.05 || ty8 === T.MARSH)) { ref = tref('knees', (tx & 7) | ((ty & 7) << 3), 0, 1); if (ref) blit1(g, ref, wx, wy); }   // art pass B2: a tile overlay keyed by position, knees on the pool rims
        if (f & FLAG.DESIRE_WORN) { ref = tref('worn', 0, 0, 1); if (ref) blit1(g, ref, wx, wy); }
        // (d2) campus life pass (N26): a finished Quad Lawn's tile, drawn as part of its group (no kerb between lawns; the group's walks, benches and beds)
        if (lawn !== null && lawn[i] !== 0) { ref = tref('lawn', lawn[i], 0, 1); if (ref) blit1(g, ref, wx, wy); }
        // (f) canal cut (open gate variant baked; pass 3 overlays the live gate frame); water pass: the cut runs on to the open water it drains into
        if (f & FLAG.CANAL) { let v = flagMask(fl, i, tx, ty, FLAG.CANAL, false) | nbrMask(t, i, tx, ty, waterTypeAt); if (surf[i] > 0) v |= 16; ref = tref('canal', v, 0, 1); if (ref) blit1(g, ref, wx, wy); }
        // (e) surfaces: fences stay auto-tiled stamps; paths / roads / boardwalks are stroked centrelines (smoothing pass),
        //     drawn for every non-fence tile the curves touch (a curve may spill into a neighbour at a corner)
        const sf = surf[i], wet = (f & WATER_FLAGS) !== 0 || ty8 === T.OPEN_WATER || ty8 === T.BAYOU || ty8 === T.POND;
        const isDeck = deck !== null && deck[i] === deck[i];   // bridge pass: a boardwalk / road / Pedestrian Bridge over water
        if (cv && sf !== SURF.FENCE) drawCurvesAt(g, ch, cv, i, tx, ty, ep, wx, wy, sf, wet, (f & FLAG.CANAL) !== 0 && sf > 0, isDeck ? sf : 0);
        else if (sf > 0 && sf <= 5) {
          let v = sameMask(surf, i, tx, ty, sf);
          if (wet) v |= 16;
          if (sf === SURF.FENCE && (hash(tx, ty) % 6) === 0) v |= 32;
          if (f & FLAG.CANAL) v |= 64;
          ref = tref('surf:' + sf, v, 0, 1); if (ref) blit1(g, ref, wx, wy);
        }
        // (g) levee berms / floodwall panels
        const cr = crest[i];
        if (cr > 0) {
          const v = wallVariant(crest, integ, i, tx, ty);
          ref = tref(cr >= 12 ? 'floodwall' : 'levee', v, 0, 1); if (ref) blit1(g, ref, wx, wy);
          if (t.sandbag && t.sandbag[i] > 0) { ref = tref('decal:sandbags', 0, 0, 1); if (ref) blit1(g, ref, wx, wy - Math.round(cr * PXFT) + 2); }   // on the crown (water pass: walls are drawn at their true height)
        }
        // (h) preserve posts, (i) mounds
        if (f & FLAG.PRESERVE) { const v = flagMask(fl, i, tx, ty, FLAG.PRESERVE, true); if (v) { ref = tref('preservePost', v, 0, 1); if (ref) blit1(g, ref, wx, wy); } }
        if (f & FLAG.MOUND) { ref = tref('mound', 0, 0, 1); if (ref) blit1(g, ref, wx, wy); }
        if (fillM !== null && fillM[i] > 0) { ref = tref('mound', fillM[i], 0, 1); if (ref) blit1(g, ref, wx, wy); }   // L3: the spoil heap and its dredge pipe (mound variants 1–3 = stage 0–2)
        if (f & FLAG.DEBRIS) { ref = tref('decal:debris', 0, hash(tx, ty) & 3, 1); if (ref) blit1(g, ref, wx, wy); }
        if (isDeck && cv) { try { bakeDeckTile(ch, g, cv, i, tx, ty, sf, ep, state); } catch (err) { rerr('deck:bake', err); } }
      }
    }
    if (ch.deck && !ch.deckTiles.length) dropDeck(ch);
    ch.dirty = 0; dirtyBits[ch.cx + ch.cy * CXN] = 0; ch.lastSeen = frameNo; bakeM = 1; if (ch.vis) chunkEpoch++;
    const bs = bakeStat[m]; bs.n++; bs.ms += nowMs() - tb;
    if (m === 2) hdCapCheck();
  }
  // campus life pass (N26): the lawns' look words as last baked. lawnSync (once a frame) re-bakes the chunks of every tile whose word changed: a lawn
  // finished or removed re-shapes its whole group (kerbs, walks, the oaks' tiles), which may lie in other chunks than the lawn itself
  let lawnPrev = null, lawnVerSeen = -1, lawnAny = false, lawnRoot = null;
  function lawnLayoutOf(state) { const bl = mod('buildings'); try { return bl && typeof bl.lawnLayout === 'function' ? bl.lawnLayout(state) : null; } catch (e) { return null; } }
  function lawnLookOf(state) { const L = lawnLayoutOf(state); return L && L.groups.length ? L.look : null; }
  function lawnSync(state) {
    const L = lawnLayoutOf(state); if (!L) { lawnAny = false; return null; }
    if (lawnRoot !== state || !lawnPrev || lawnPrev.length !== L.look.length) { lawnRoot = state; lawnPrev = new Uint16Array(L.look.length); lawnVerSeen = -1; }
    if (L.ver !== lawnVerSeen) {
      lawnVerSeen = L.ver;
      const look = L.look;
      for (let i = 0; i < look.length; i++) if (look[i] !== lawnPrev[i]) { lawnPrev[i] = look[i]; M.dirtyChunk(((i % W) >> 3) + (((i / W) | 0) >> 3) * CXN); }
    }
    lawnAny = L.groups.length > 0;
    return L;
  }
  /** campus life pass (tests / QA): {groups, oaks, tiles} of the lawn ground layer as the last frame saw it */
  M.lawnInfo = function () { const L = root ? lawnLayoutOf(root) : null; let n = 0; if (L) for (let i = 0; i < L.look.length; i++) if (L.look[i]) n++; return { groups: L ? L.groups.length : 0, oaks: L ? L.oaks.length : 0, tiles: n }; };
  const bakeStat = { 1: { n: 0, ms: 0 }, 2: { n: 0, ms: 0 } };   // H0: chunk bake counts / ms per master since load (hdInfo().bake; tests and the H0/H7 gates)
  M.bakeStatReset = function () { bakeStat[1].n = 0; bakeStat[1].ms = 0; bakeStat[2].n = 0; bakeStat[2].ms = 0; };
  function evictChunks() {
    let mem = 0;
    try { const sp = S(); mem = typeof sp.totalMemoryMB === 'function' ? sp.totalMemoryMB() : sp.memoryMB(); } catch (e) { mem = 0; }
    const compMB = canvas ? (canvas.width * canvas.height * 4 * 3) / 1048576 : 0;
    mem += (liveChunks() + deckChunks()) * C.chunkMB + compMB;
    const budget = PR.canvasBudgetMB || 64;
    while (mem > budget) {
      let victim = null;
      for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas && frameNo - ch.lastSeen > C.chunkIdleFrames && (!victim || ch.lastSeen < victim.lastSeen)) victim = ch; }
      if (!victim) break;
      dropChunk(victim); victim.ringOff = visEpoch; mem -= C.chunkMB;
    }
    if (hdChunkCount() > 0 || hdFallbackChunks) hdCapCheck();   // H0: the HD chunk cap (and the fallback latch, which clears once the bytes drop under 60 % of the cap)
  }
  // H0: actual chunk canvas bytes and the master-2 count (perf / hdInfo)
  function chunkBytes() { let b = 0; for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch && ch.canvas) b += ch.bytes | 0; } return b; }
  function hdChunkCount() { let n = 0; for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch && ch.canvas && ch.master === 2) n++; } return n; }
  /** H7c: visible chunks left at master 1 because their upgrade does not fit under the cap (hdInfo().settled) */
  function settledCount() { let n = 0; for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.vis && ch.canvas && ch.master !== 2 && ch.noFit === capEpoch) n++; } return n; }
  /** H7c: live chunks outside the viewport (the pre-baked ring and whatever a pan left behind) */
  function ringCount() { let n = 0; for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas && !ch.vis) n++; } return n; }
  /** H7c: the HD chunk byte cap in bytes (Chrome / Safari pair via sprites.hdCaps) */
  function hdCapBytes() { const sp = S(); const caps = typeof sp.hdCaps === 'function' ? sp.hdCaps() : { chunkMB: 120 }; return caps.chunkMB * 1048576; }
  /** H7c: do `bytesNeeded` more fit under HD_FILL × cap? With evict, off-screen chunks are dropped (LRU) to make room, but only when that is enough: nothing is evicted for an upgrade that still would not fit. */
  function hdRoomFor(bytesNeeded, capB, evict) {
    const lim = capB * HD_FILL; let b = 0, free = 0;
    for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas) { b += ch.bytes | 0; if (!ch.vis) free += ch.bytes | 0; } }
    if (b + bytesNeeded <= lim) return true;
    if (!evict || b - free + bytesNeeded > lim) return false;
    while (b + bytesNeeded > lim) {
      let victim = null;
      for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas && !ch.vis && (!victim || ch.lastSeen < victim.lastSeen)) victim = ch; }
      if (!victim) return false;
      b -= victim.bytes | 0; dropChunk(victim); victim.ringOff = visEpoch;
    }
    return true;
  }
  /** H0: the HD chunk byte cap (params.art.hd, Safari pair when detected): evict the least-recently-seen OFF-SCREEN chunk
   *  (LRU, no idle wait — a 3.4 MB canvas is worth more than a pan back); if only this frame's chunks remain and the cap is still
   *  exceeded, latch the fallback: the chunk bake targets master 1 and the master-2 canvases are re-baked at 1 as they come up */
  function hdCapCheck() {
    const sp = S(); const caps = typeof sp.hdCaps === 'function' ? sp.hdCaps() : { chunkMB: 120 };
    const cap = caps.chunkMB * 1048576;
    let b = chunkBytes();
    while (b > cap) {
      let victim = null;
      for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas && !ch.vis && (!victim || ch.lastSeen < victim.lastSeen)) victim = ch; }   // H7c: off-screen chunks only (a visible one not yet drawn this frame used to be a victim: it was re-baked at master 1 and upgraded again, forever)
      if (!victim) break;
      b -= victim.bytes | 0; dropChunk(victim); victim.ringOff = visEpoch;
    }
    if (b > cap && !hdFallbackChunks) {
      // H7: only a working set the bake TARGETS at master 2 latches the fallback. A zoom-out step already targets master 1 (dpr 2 on a 96 map: ~110 visible chunks), so the stale
      // master-2 canvases are re-baked at master 1 in place and nothing latches: the next zoom-in is HD at once (the latch held master 1 for ~10 s until idle eviction)
      if (hdChunkWant === 2) hdFallbackChunks = true;
      for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.canvas && ch.master === 2) ch.dirty = 1; }
      if (hdFallbackChunks) hdRefresh();
    }
    else if (hdFallbackChunks && b < cap * 0.6) { hdFallbackChunks = false; hdRefresh(); }
  }

  // ---------------------------------------------------------------------------
  // Projection helpers on the live camera
  // ---------------------------------------------------------------------------
  function elevAt(tx, ty) { return (root && root.tiles) ? fin(root.tiles.elev[ty * W + tx], 0) : 0; }
  /** canvas px of a world point (zoom-1 world px → CSS px) */
  function worldPx(wx, wy) { return { x: (wx - camera.x) * zoomNow + vw / 2, y: (wy - camera.y) * zoomNow + vh / 2 }; }
  /** the tile under a CSS-px point (BSU.screenToWorld with the live camera and terrain elevation) or null */
  M.screenToTile = function (px, py) { if (!camera) return null; return BSU.screenToWorld(fin(px, 0), fin(py, 0), camera, vw, vh, elevAt); };
  /** canvas px of a tile center at its (or the given) elevation */
  M.tileToScreen = function (tx, ty, elevOverride) { const e = Number.isFinite(elevOverride) ? elevOverride : elevAt(clamp(tx | 0, 0, W - 1), clamp(ty | 0, 0, HGT - 1)); return BSU.worldToScreen(tx, ty, e, camera || { x: 0, y: 0, zoom: 1 }, vw, vh); };
  /** diamond center in canvas px at the tile's elevation */
  M.tilePx = function (i) { i = i | 0; return M.tileToScreen((i % W), ((i / W) | 0)); };
  /** interpolated foot point of a mover in canvas px */
  M.entityScreen = function (e) {
    if (!e) return { x: 0, y: 0 };
    const a = alphaNow;
    let ax = fin(e.px, e.tx) + (fin(e.tx, 0) - fin(e.px, fin(e.tx, 0))) * a, ay = fin(e.py, e.ty) + (fin(e.ty, 0) - fin(e.py, fin(e.ty, 0))) * a;
    const i = clamp(Math.floor(ax), 0, W - 1) + clamp(Math.floor(ay), 0, HGT - 1) * W;
    if (e.rhSet === true && Number.isFinite(e.rdx) && Number.isFinite(e.rdy)) { ax = e.rdx; ay = e.rdy; }   // a student: where it was last drawn (curve + lateral offset)
    return worldPx((ax - ay) * 32, (ax + ay - 1) * 16 - elevAt((i % W), ((i / W) | 0)) * PXFT);
  };
  /** world px of a building's south-corner anchor at ground elevation */
  M.anchorOf = function (b) { if (!b) return { x: 0, y: 0 }; const ax = fin(b.tx, 0) + fin(b.w, 1) - 1, ay = fin(b.ty, 0) + fin(b.h, 1) - 1; return tileWorld(ax, ay, elevAt(clamp(ax, 0, W - 1), clamp(ay, 0, HGT - 1))); };
  /** the conservative tile rect covering the viewport (recomputed each frame; agents read it with +4) */
  M.visibleTiles = function () { return { x0: view.x0, y0: view.y0, x1: view.x1, y1: view.y1 }; };

  // ---------------------------------------------------------------------------
  // Camera API (ARCHITECTURE §6.2)
  // ---------------------------------------------------------------------------
  function markMoved(byUser) { movedFlag = Math.max(movedFlag, byUser ? 2 : 1); }
  /** pan by screen px; user pans clear the easing target and the follow and count as a set-piece camera touch */
  M.panBy = function (dx, dy, byUser) {
    if (!camera) return;
    byUser = byUser !== false;
    panByCam(camera, dx, dy);
    if (byUser) { camera.follow = -1; followVehicle = null; if (root && root.setPiece) M.captureCameraTouch(root); if (M.titleDrift) M.titleDrift = false; }
    markMoved(byUser);
  };
  /** pan to world px (zoom-1), eased or snapped */
  M.panTo = function (wx, wy, ease, byUser) {
    if (!camera) return;
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) { rerr('panTo', new Error('non-finite target')); return; }
    const m = MARGIN / camera.zoom;
    wx = clamp(wx, WORLD_X[0] - m, WORLD_X[1] + m); wy = clamp(wy, WORLD_Y[0] - m, WORLD_Y[1] + m);
    if (ease === false) { camera.x = wx; camera.y = wy; camera.hasTarget = false; clampCam(camera); markMoved(!!byUser); }
    else { camera.tx = wx; camera.ty = wy; camera.hasTarget = true; }
  };
  /** pan to a tile center (at its elevation) */
  M.panToTile = function (tx, ty, ease) { const e = (BSU.inBounds(tx | 0, ty | 0)) ? elevAt(tx | 0, ty | 0) : 0; const w = tileWorld(fin(tx, 32), fin(ty, 32), e); M.panTo(w.x, w.y, ease); };
  /** zoom to the nearest step (params.ui.zoomSteps) about a CSS-px anchor (default: the viewport center): the world point under the anchor stays under it */
  M.setZoom = function (z, anchorPx) { if (!camera) return; const ax = anchorPx && Number.isFinite(anchorPx.x) ? anchorPx.x : vw / 2, ay = anchorPx && Number.isFinite(anchorPx.y) ? anchorPx.y : vh / 2; setZoomCam(camera, z, ax, ay, vw, vh); setZoomNow(camera.zoom); markMoved(true); if (root && root.setPiece) M.captureCameraTouch(root); };
  /** next / previous zoom step (hud + zoom pass: 0.5 … 2.5, nine steps) */
  M.zoomStep = function (dir, anchorPx) { if (!camera) return; const k = STEPS.indexOf(snapZoom(camera.zoom)); const nk = clamp(k + (dir < 0 ? -1 : 1), 0, STEPS.length - 1); M.setZoom(STEPS[nk], anchorPx); };
  /** the zoom step table (a copy) */
  M.zoomSteps = function () { return STEPS.slice(); };
  /** how a zoom (default: the live one) is drawn: {zoom, master, scale, smooth, index} — the master's baked art scaled by `scale`, smoothing on when scale ≠ 1 */
  M.zoomInfo = function (z) { const zz = snapZoom(z === undefined || z === null ? (camera ? camera.zoom : zoomNow) : z); const m = masterOf(zz); return { zoom: zz, master: m, scale: zz / m, smooth: zz !== m, index: STEPS.indexOf(zz) }; };
  /** follow an agent id each frame (−1 releases; a user pan releases too) */
  M.follow = function (agentId) { if (camera) camera.follow = Number.isFinite(agentId) ? agentId | 0 : -1; };
  /** follow the first state.vehicles entry matching pred(v, state) each frame (null releases; a user pan releases too; releases itself when nothing matches) */
  M.followVehicle = function (pred) { followVehicle = typeof pred === 'function' ? pred : null; };
  /** screen shake for ms (camera pass: only when settings.screenShake is on; it is off unless the player switches it on) */
  M.shake = function (ms, px) { if (!Number.isFinite(ms)) { rerr('shake', new Error('non-finite ms')); return; } if (!(root && root.ui && root.ui.settings && root.ui.settings.screenShake === true)) return; shakeUntil = nowMs() + Math.max(0, ms); shakePx = fin(px, PR.shakePx || 6); };
  /** pause ticks for ms (presentation juice; never in headless) */
  M.hitStop = function (ms) { if (!Number.isFinite(ms)) { rerr('hitStop', new Error('non-finite ms')); return; } if (BSU.headlessMode) return; hitStopUntilMs = nowMs() + Math.max(0, ms); };
  /** gold pulse on tiles for ms (any large finite ms; 1e9 = until cleared) */
  M.flashTiles = function (tiles, ms) { if (!Number.isFinite(ms)) { rerr('flashTiles', new Error('non-finite ms')); return; } if (!Array.isArray(tiles)) return; flashes.push({ tiles: tiles.slice(), until: nowMs() + Math.max(0, ms) }); };
  /** clear every Show-me flash */
  M.clearFlashes = function () { flashes.length = 0; };
  /** movement and scale pass (S13, S16): the site a building would grow onto, shown on the map while its card offers the upgrade or the rebuild: `tiles` in
   *  gold, `blocked` (what is in the way) in red, for `ms` (the card renews it at its own refresh rate; null clears it). Draws only: the camera never moves. */
  M.siteOutline = function (tiles, blocked, ms) {
    if (!Array.isArray(tiles) || !tiles.length) { siteSpec = null; return; }
    const bad = Array.isArray(blocked) ? blocked.slice(0, 256) : [], isBad = new Set(bad);
    siteSpec = { tiles: tiles.filter(function (i) { return !isBad.has(i); }).slice(0, 1024), bad: bad, until: nowMs() + Math.max(0, fin(ms, 900)) };
  };
  Object.defineProperty(M, 'siteSpec', { get: function () { return siteSpec && siteSpec.until > nowMs() ? siteSpec : null; }, enumerable: true, configurable: true });
  /** store the placement ghost spec (drawn in the overlays pass); null clears */
  M.ghost = function (spec) { ghostSpec = spec || null; };
  /** switch the overlay (writes state.ui.overlay; the fade is the overlays pass's) */
  M.setOverlay = function (ov) { if (!root || !root.ui) return; ov = fin(ov, OV.NONE) | 0; if (ov < OV.NONE || ov > OV.ECOLOGY) ov = OV.NONE; if (root.ui.overlay !== ov) { root.ui.overlay = ov; overlayFadeStart = nowMs(); } };
  /** a user touched the camera during a set piece */
  M.captureCameraTouch = function (state) { state = state || root; if (state && state.setPiece) state.setPiece.cameraTouched = true; };
  /** perf counters of the last frame (finite before any frame) */
  M.perf = function () {
    let hydroActive = 0, mem = 0;
    try { const h = mod('hydro'); if (h && typeof h.activeCount === 'function') hydroActive = fin(h.activeCount(), 0); } catch (e) { hydroActive = 0; }
    try { const sp = S(); mem = typeof sp.totalMemoryMB === 'function' ? sp.totalMemoryMB() : sp.memoryMB(); } catch (e) { mem = 0; }
    mem += liveChunks() * C.chunkMB + (canvas ? (canvas.width * canvas.height * 12) / 1048576 : 0) + teeBytes / 1048576;
    let blobMB = 0, vignetteMB = 0;   // H7: the effect passes' caches count too — the brush blob cache (≤ 20 MB) and the night vignette canvas (one frame-sized canvas: 5 MB at 1440 × 900, 20 MB at dpr 2)
    try { const bs = BSU.brush && typeof BSU.brush.blobStats === 'function' ? BSU.brush.blobStats() : null; blobMB = bs ? fin(bs.mb, 0) : 0; } catch (e) { blobMB = 0; }
    try { vignetteMB = typeof M.vignetteMB === 'function' ? fin(M.vignetteMB(), 0) : 0; } catch (e) { vignetteMB = 0; }
    let crowdMB = 0; try { crowdMB = (typeof M.crowdStats === 'function' ? fin(M.crowdStats().mb, 0) : 0) + (MM.base ? MM.base.width * MM.base.height * 4 / 1048576 : 0); } catch (e) { crowdMB = 0; }   // the crowd sheets and the minimap base count too
    mem += blobMB + vignetteMB + crowdMB;
    let parts = 0; try { parts = M.particles && typeof M.particles.count === 'function' ? fin(M.particles.count(), 0) : 0; } catch (e) { parts = 0; }
    let atlasMB = 0, hdAtlasMB = 0; try { const sp = S(); atlasMB = fin(sp.memoryMB(), 0); hdAtlasMB = typeof sp.hdMemoryMB === 'function' ? fin(sp.hdMemoryMB(), 0) : 0; } catch (e) { atlasMB = 0; }
    return { frameMs: fin(frameMs, 0), drawCalls: drawCalls | 0, particles: parts, agentsDrawn: agentsDrawn | 0, hydroActive: hydroActive, chunks: liveChunks(), memMB: Math.round(mem * 100) / 100, blobMB: Math.round(blobMB * 100) / 100, crowdMB: Math.round(crowdMB * 100) / 100, vignetteMB: Math.round(vignetteMB * 100) / 100, tcacheMB: TC.c ? Math.round(TC.w * TC.h * 4 / 10485.76) / 100 : 0, tees: teeCache.size, water: waterDrawn | 0, frameNo: frameNo, zoom: zoomNow, atlasZoom: atlasZoom, smooth: frameSmooth, perfMode: !!(root && root.ui && root.ui.perfMode),
      // H0 pipeline pass: HD state and real byte counts (chunkMB = every live chunk canvas at its own master; the legacy memMB keeps its 0.85 MB-per-chunk estimate)
      hd: hdOn, hdMaster: hdMaster, chunkMaster: hdChunkWant, hdChunks: hdChunkCount(), chunkMB: Math.round(chunkBytes() / 10485.76) / 100, atlasMB: Math.round(atlasMB * 100) / 100, hdAtlasMB: Math.round(hdAtlasMB * 100) / 100, hdFallback: hdFallbackChunks || !!(S() && S().hdFallback), hdBakes: hdBakesThisFrame, dpr: dpr,
      passMs: Object.assign({}, passMs) };   // H5: smoothed ms per stage / pass (chunks, water, deck, entities, weather, tint, lights, fog, …)
  };
  /** render_fx / ui register or replace a named pass: order 5 weather, 6 tint, 7 lights, 8 fog, 9 overlays, 10 hud */
  M.registerPass = function (name, fn, order_, builtin) {
    if (typeof fn !== 'function') return;
    for (let k = 0; k < passes.length; k++) if (passes[k].name === name) { passes.splice(k, 1); break; }
    passes.push({ name: String(name), fn: fn, order: fin(order_, 9), builtin: !!builtin });
    passes.sort((a, b) => a.order - b.order);
  };
  /** the registered passes (read-only view) */
  M.passes = function () { return passes.map((p) => ({ name: p.name, order: p.order, builtin: p.builtin })); };
  /** H5: the function registered under a pass name (tests and perf tools call a pass on a context of their own, or swap it for a no-op and back); null when there is none */
  M.passFn = function (name) { for (let k = 0; k < passes.length; k++) if (passes[k].name === name) return passes[k].fn; return null; };
  /** ui hands render the #minimap canvas */
  M.attachMinimap = function (el) { minimapEl = el || null; };

  // ---------------------------------------------------------------------------
  // Draw primitives
  // ---------------------------------------------------------------------------
  function colorFor(a, b, t, q) { const key = a + b + q; let c = colorCache.get(key); if (!c) { c = S().mix(a, b, t); colorCache.set(key, c); } return c; }
  /** H5: a translucent 2:1 diamond as an anti-aliased path (B-era: fillRect runs with hard, stair-stepped edges). `grow` pushes every edge out by that many
   *  px, so two neighbours of a high-alpha fill overlap a hair instead of leaving an AA dip at the shared edge (a = .86 surge water: grow .3; the faint
   *  overlays and the live water: 0 – .12). Ghost footprints do not come through here: `ghostTiles` fills ONE union path (no seam at all). */
  function fillDiamond(g, cx, cy, w, h, grow) {
    const gx = grow || 0, hw = w / 2 + gx * 2, hh = h / 2 + gx;
    g.beginPath(); g.moveTo(cx, cy - hh); g.lineTo(cx + hw, cy); g.lineTo(cx, cy + hh); g.lineTo(cx - hw, cy); g.closePath(); g.fill(); drawCalls++;
  }
  /** H5: a tile set as soft-edged footprint tiles: ONE union path fill (no seams, no double alpha where tiles meet), then a rounded 1.6-px outline inset
   *  0.8 px inside every tile (round joins), same colour — the placement ghost, the drag run, the connector tie. Returns the tiles drawn. */
  function ghostTiles(g, list, color, alpha, w, h) {
    if (!Array.isArray(list) || !list.length) return 0;
    let n = 0; g.beginPath();
    for (let k = 0; k < list.length; k++) { const i = list[k] | 0; if (i < 0 || i >= N) continue; tileDiamondScreen(i, tmpPt); gdX[n] = tmpPt.x; gdY[n] = tmpPt.y; n++; if (n >= gdX.length) break; g.moveTo(tmpPt.x, tmpPt.y - h / 2); g.lineTo(tmpPt.x + w / 2, tmpPt.y); g.lineTo(tmpPt.x, tmpPt.y + h / 2); g.lineTo(tmpPt.x - w / 2, tmpPt.y); g.closePath(); }
    if (!n) return 0;
    g.globalAlpha = alpha; g.fillStyle = color; g.fill();
    const ix = 0.8 * 2, iy = 0.8; g.beginPath();
    for (let k = 0; k < n; k++) { const x = gdX[k], y = gdY[k]; g.moveTo(x, y - h / 2 + iy); g.lineTo(x + w / 2 - ix, y); g.lineTo(x, y + h / 2 - iy); g.lineTo(x - w / 2 + ix, y); g.closePath(); }
    g.lineJoin = 'round'; g.lineWidth = 1.6; g.strokeStyle = color; g.globalAlpha = Math.min(1, alpha * 1.15); g.stroke(); g.lineJoin = 'miter'; drawCalls += 2;
    return n;
  }
  const gdX = new Float32Array(4096), gdY = new Float32Array(4096);
  /** roads pass: a drag run's tiles as the smoothed centreline the surface will get (tile centres on screen, Chaikin ×3 as the bake does — an affine
   *  map, so smoothing in screen space is the same curve): a soft wide under-stroke about the surface's width and a crisp line over the diamonds */
  const glBuf = [];
  function ghostLine(g, tiles, kind, color, z) {
    const raw = glBuf; raw.length = 0;
    for (let k = 0; k < tiles.length; k++) { const i = tiles[k] | 0; if (i < 0 || i >= N) continue; tileDiamondScreen(i, tmpPt); raw.push(tmpPt.x, tmpPt.y); }
    if (raw.length < 4) return;
    const pts = smoothPoly(raw, false, CHAIKIN_ITERS), wpx = (CURVE_W[kind] || CURVE_W[SURF.PATH]) * 30 * z;
    g.beginPath(); g.moveTo(pts[0], pts[1]); for (let k = 2; k < pts.length; k += 2) g.lineTo(pts[k], pts[k + 1]);
    g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash(EMPTY_DASH); g.strokeStyle = color;
    g.globalAlpha = 0.2; g.lineWidth = Math.max(3, wpx); g.stroke();
    g.globalAlpha = 0.9; g.lineWidth = Math.max(1, 1.4 * Math.min(2, z)); g.stroke(); drawCalls += 2;
    g.lineJoin = 'miter'; g.lineCap = 'butt'; g.globalAlpha = 1;
  }
  function diamondPath(g, cx, cy, w, h) { g.moveTo(cx, cy - h / 2); g.lineTo(cx + w / 2, cy); g.lineTo(cx, cy + h / 2); g.lineTo(cx - w / 2, cy); g.closePath(); }
  /** drawImage a SpriteRef at anchor (sx, sy) in CSS px, scaled from the ref's zoom to the live zoom */
  function blit(g, ref, sx, sy, zs) {
    g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh, Math.round(sx + ref.ox * zs), Math.round(sy + ref.oy * zs), ref.sw * zs, ref.sh * zs);
    drawCalls++;
  }
  function getRef(id, variant, frame) { const sp = S(); const r = sp.get(id, variant, frame, (hdOn && sp.isHD(id)) ? hdMaster : atlasZoom); return r || null; }   // hud + zoom pass: the atlas is asked at the MASTER zoom (no bake per step); zsOf scales it to the exact live zoom. H2a: an HD family (buildings) is asked at hdMaster, so at zoom 1 on a Retina its master-2 entry lands 1 art px = 1 device px (zsOf = 0.5 under the dpr-2 transform)
  /** art pass B4: the character / wildlife / vehicle sheets are pure pixel-doubles at 2× (every art pixel is a 2×2 block), so the entity pass asks for the 1× entry at 2× and lets blit() scale it (nearest-neighbour, integer): the 2× sheets are never baked in play (saves ~6 MB of canvases in a crowd) */
  function getRefE(id, variant, frame) { const sp = S(); const r = sp.get(id, variant, frame, (hdOn && sp.isHD(id)) ? hdMaster : (atlasZoom > 1 ? 1 : atlasZoom)); return r || null; }   // H4: an HD character family (sprites_entities_hd) is asked at hdMaster like getRef (its master-2 sheet cells land 1 art px = 1 device px at zoom 1 on a Retina); the pen families keep the B4 rule
  function getRefF(id, variant, frame) { const sp = S(); const r = sp.get(id, variant, frame, (hdOn && sp.isHD(id)) ? hdMasterHalf : 1); return r || null; }   // H4: the football layer (players, officials, fans at FB_SCALE) at the half-scale master
  function zsOf(ref) { return zoomNow / (ref.zoom || 1); }

  // ---------------------------------------------------------------------------
  // Pass 3 — live water
  // ---------------------------------------------------------------------------
  // art pass B1 — live water: depth tint, two wave bands (long swells drifting right, short ripples drifting left), sun glints
  // coloured by the sky clock (white by day, gold at golden hour, silver under the moon), foam dashes along every edge that
  // meets land, flecks around deck stilts, a current streak on the bayou and the river, a darker choppier surge.
  // Nothing here allocates per frame: FOAM / GLINT tables are built once, colours come from waterColors().
  const FOAM = (() => {
    const a = new Float32Array(32), E = [[0, -16, 32, 0, -1, 2], [32, 0, 0, 16, -1, -2], [0, 16, -32, 0, 1, -2], [-32, 0, 0, -16, 1, 2]];   // edge N, E, S, W: x0 y0 x1 y1 inward-normal
    for (let e = 0; e < 4; e++) for (let k = 0; k < 4; k++) { const tq = (k + 0.5) / 4, q = E[e], o = (e * 4 + k) * 2; a[o] = q[0] + (q[2] - q[0]) * tq + q[4] * 1.6; a[o + 1] = q[1] + (q[3] - q[1]) * tq + q[5] * 1.6; }
    return a;
  })();
  const GLINT_COL = ['#FFD9C0', '#FFFFFF', '#FFE38A', '#FFB488', '#C9D8FF'], GLINT_A = [0.45, 0.55, 0.9, 0.4, 0.6];   // by SKY phase: dawn, day, golden, dusk, night
  let WC = null;
  function waterColors() {
    if (WC) return WC;
    const sp = S(), sh = sp.shade, mx = sp.mix, deep = PAL.waterNight || WATER_DEEP, day = PAL.waterDay || WATER_SHALLOW;
    WC = { surge: sh(deep, 0.72), chopD: sh(deep, 0.45), chopL: mx(deep, '#B8C4BC', 0.4), current: sh(day, 1.25), band1: WATER_SHALLOW, band2: mx(WATER_SHALLOW, '#FFFFFF', 0.35), foam: '#E6F3EC', debris: '#5A4A3A' };
    return WC;
  }
  // H7: the water pass's bars (wave bands, glints, foam, flecks, streaks, the surge's debris + chop) were ~6,000 pen-era fillRects a frame; each layer is now one flat (x, y, len)
  // list filled ONCE through BSU.brush.bars (device-pixel-snapped rects in one path): about a dozen fills a frame
  const WLAY = ['bandA', 'bandB', 'glint', 'foam0', 'foam1', 'foam2', 'fleck', 'bayou', 'river', 'debris', 'chopL', 'chopD', 'canal'];
  const WLAY_PER = { bandA: 8, bandB: 6, glint: 1, foam0: 16, foam1: 16, foam2: 16, fleck: 3, bayou: 1, river: 1, debris: 2, chopL: 2, chopD: 1, canal: 3 };
  const CANAL_DX = [2, 2, -2, -2], CANAL_DY = [-1, 1, 1, -1];   // water pass: screen direction of a canal tile's flow (hydro.canalDirs: 0 N, 1 E, 2 S, 3 W)
  const WL = {}; let wlCap = 0;
  function waterLayers(cap) {
    if (cap <= wlCap && WL.bandA) return;
    wlCap = Math.max(cap, wlCap);
    for (let k = 0; k < WLAY.length; k++) { const n = WLAY[k]; WL[n] = { a: new Float32Array(wlCap * WLAY_PER[n] * 3), n: 0 }; }
  }
  const WFOAM_A = [0.05, 0.16, 0.28];
  function waterBars(g, L, w, color, alpha) { if (L.n > 0) { const BR = BSU.brush; if (BR && typeof BR.bars === 'function') { BR.bars(g, L.a, L.n, w, color, alpha, dpr); drawCalls++; } L.n = 0; } }
  const waterGates = [];
  let wallsRedrawn = 0;
  function waterPass(state, g) {
    const t = state.tiles, elev = t.elev, depth = t.depth, type = t.type, fl = t.flags;
    const z = zoomNow, w = TW * z, h = TH * z;
    const surgeOn = !!(state.hydro && state.hydro.surge);
    const hyd = mod('hydro'), te = mod('terrain');
    const cap = surgeOn ? C.waterCapSurge : (z >= 1 ? C.waterCapZoom : C.waterCap);   // art pass B1: the detail zooms cover more of the river
    const phase = clamp(info.phase | 0, 0, 4);
    const glintCol = GLINT_COL[phase], glintA = GLINT_A[phase], glintW = phase === SKY.GOLDEN ? 2 : 1, glintEvery = phase === SKY.GOLDEN ? 2 : (phase === SKY.NIGHT ? 4 : 3);
    const lines = z >= 1;
    const wc = waterColors();
    const deckArr = (curves && !curvesDirty) ? curves.deck : null;
    const camx = camera.x, camy = camera.y, hw = vw / 2, hh = vh / 2;
    const phA = frameNo * 0.11, phB = frameNo * 0.07, fr3 = frameNo >> 3;
    const hasBank = te && typeof te.bank === 'function';
    let bankRow = -1, bankX = 99;
    const crest = t.crest, cdir = (hyd && typeof hyd.canalDirs === 'function') ? hyd.canalDirs(state) : null;   // water pass: walls re-drawn in painter's order beside flood water; the way each canal tile runs
    waterDrawn = 0; waterGates.length = 0; wallsRedrawn = 0;
    waterLayers(C.waterCapSurge); for (let k = 0; k < WLAY.length; k++) WL[WLAY[k]].n = 0;
    const Wa = WL.bandA, Wb = WL.bandB, Wg = WL.glint, Wf0 = WL.foam0, Wf1 = WL.foam1, Wf2 = WL.foam2, Wfl = WL.fleck, Wby = WL.bayou, Wr = WL.river, Wd = WL.debris, Wcl = WL.chopL, Wcd = WL.chopD, Wcn = WL.canal;
    const bar = (L, x, y, len) => { const o = L.n * 3; L.a[o] = x; L.a[o + 1] = y; L.a[o + 2] = len; L.n++; };
    g.globalCompositeOperation = 'source-over';
    for (let ty = view.y0; ty <= view.y1 && waterDrawn < cap; ty++) {
      for (let tx = view.x0; tx <= view.x1; tx++) {
        const i = ty * W + tx, ty8 = type[i], f = fl[i];
        let d = fin(depth[i], 0);
        const isWater = (f & WATER_FLAGS) !== 0 || ty8 === T.OPEN_WATER || ty8 === T.BAYOU;
        if (crest[i] > 0) {   // water pass: a wall with water standing higher than its foot on the far side (N / W) is drawn again HERE, in painter's order: over the water behind it, under the water in front of it
          const e0 = fin(elev[i], 0) + 0.3;
          if ((ty > 0 && depth[i - W] >= 0.05 && elev[i - W] + depth[i - W] > e0) || (tx > 0 && depth[i - 1] >= 0.05 && elev[i - 1] + depth[i - 1] > e0)) {
            const ref = getRef(crest[i] >= 12 ? 'floodwall' : 'levee', wallVariant(crest, t.integrity, i, tx, ty), 0);
            if (ref) { g.globalAlpha = 1; blit(g, ref, ((tx - ty) * 32 - camx) * z + hw, ((tx + ty) * 16 - fin(elev[i], 0) * PXFT - camy) * z + hh, zsOf(ref)); wallsRedrawn++; }
          }
        }
        const show = isWater || ty8 === T.POND || (ty8 === T.MARSH ? d >= (PR.marshLiveDepth || 0.5) : d >= ((f & FLAG.CANAL) ? 0.03 : 0.05));
        if (!show) continue;
        if (isWater && d < 0.25) d = 1;
        const surfE = fin(elev[i], 0) + d;
        const sx = ((tx - ty) * 32 - camx) * z + hw, sy = ((tx + ty) * 16 - surfE * PXFT - camy) * z + hh;
        if (sx < -w || sx > vw + w || sy < -h || sy > vh + h) continue;
        waterDrawn++;
        const dn = clamp(d / 4, 0, 1), q = Math.round(dn * 15);
        let col = colorFor(WATER_SHALLOW, WATER_DEEP, q / 15, q);
        let a = 0.55 + 0.3 * clamp(d / 2, 0, 1);
        if (hdTerrain && (isWater || ty8 === T.POND)) a = C.hdWaterLiveA;   // H1: the surface is baked (HD water tiles); the live fill is only a breathing depth tint — flood water over land keeps the full depth tint
        const reached = surgeOn && hyd && typeof hyd.surgeReached === 'function' && hyd.surgeReached(state, i) === true;
        if (reached) { col = wc.surge; a = 0.86; }
        g.globalAlpha = a; g.fillStyle = col;
        fillDiamond(g, sx, sy, w, h, a > 0.5 ? 0.3 : 0);
        const hv = hash(tx, ty);
        if (reached) {   // surge: debris flecks and short chop strokes that jitter every 4 frames (collected into the debris / chop layers, stroked once each)
          const j = (frameNo >> 2) + tx;
          bar(Wd, sx - 10 * z + (hv % 16) * z, sy - 3 * z + (hash(ty, tx) % 6) * z, 3 * z); bar(Wd, sx + (hash(tx + 1, ty) % 12) * z, sy + (hash(ty, tx + 1) % 5) * z, 2 * z);
          bar(Wcl, sx - 18 * z + ((hv >> 3) % 24) * z, sy - 6 * z + ((j * 5 + hv) % 12) * z, 5 * z); bar(Wcl, sx - 4 * z + ((hv >> 7) % 20) * z, sy - 2 * z + ((j * 3 + (hv >> 5)) % 9) * z, 4 * z);
          bar(Wcd, sx - 14 * z + ((hv >> 9) % 28) * z, sy - 5 * z + 1 * z + ((j * 7 + (hv >> 2)) % 10) * z, 6 * z);
        }
        if (lines && !reached) {
          // band A: long swells drifting right; band B: shorter ripples drifting left, lower, fainter
          const oA = (hv & 7) * 3, oB = ((hv >> 3) & 7) * 2;
          for (let k = 0; k < 8; k++) {
            const lx = -28 + k * 8, ly = -6 + 2.4 * Math.sin((lx + phA * 4 + oA) * 0.349);
            if (Math.abs(lx) / 32 + Math.abs(ly) / 16 <= 0.9) bar(Wa, sx + (lx - 3) * z, sy + ly * z, 6 * z);
          }
          for (let k = 0; k < 6; k++) {
            const lx = -20 + k * 8, ly = 5 + 1.6 * Math.sin((lx - phB * 4 + oB) * 0.523);
            if (Math.abs(lx) / 32 + Math.abs(ly) / 16 <= 0.9) bar(Wb, sx + (lx - 2) * z, sy + ly * z, 4 * z);
          }
          // sun / moon glints: colour and rate follow the sky clock
          if (((tx * 7 + ty * 13) & (C.sparkleEvery - 1)) === 0 && ((fr3 + tx + ty) % glintEvery) === 0) bar(Wg, sx - 14 * z + (hv % 28) * z, sy - 5 * z + ((hv >> 5) % 10) * z, glintW * z);
          // foam dashes along the edges that meet land (marsh counts as land), blinking so they drift (three alpha steps: the dash's own breathing)
          let em = 0;
          if (ty > 0 && !wetOf(t, i - W)) em |= 1;
          if (tx < W - 1 && !wetOf(t, i + 1)) em |= 2;
          if (ty < HGT - 1 && !wetOf(t, i + W)) em |= 4;
          if (tx > 0 && !wetOf(t, i - 1)) em |= 8;
          if (em) {
            for (let e = 0; e < 4; e++) {
              if (!(em & (1 << e))) continue;
              for (let k = 0; k < 4; k++) {
                if (((fr3 + k + e + (hv >> 2)) % 3) === 0) continue;
                const o = (e * 4 + k) * 2, st = 0.5 + 0.5 * Math.sin(frameNo * 0.09 + k * 1.7 + e + (hv & 15));
                bar(st < 0.34 ? Wf0 : (st < 0.67 ? Wf1 : Wf2), sx + (FOAM[o] - 1) * z, sy + FOAM[o + 1] * z, 3 * z);
              }
            }
          }
          if (deckArr && deckArr[i] === deckArr[i]) {   // flecks around the stilts of a deck over this tile
            for (let k = 0; k < 3; k++) { if (((fr3 + k + (hv >> 4)) & 3) === 0) continue; bar(Wfl, sx - 12 * z + ((hv >> (k * 3)) % 24) * z, sy + 2 * z + ((hv >> (k * 2 + 1)) % 7) * z, 3 * z); }
          }
          if ((f & FLAG.CANAL) && cdir !== null && cdir[i] >= 0) {   // water pass: a canal that is carrying water — two streaks running toward its outlet (a canal with none shows still water)
            const dv = cdir[i], ph = ((frameNo >> 1) + tx * 5 + ty * 3) % 16;
            for (let k = 0; k < 3; k++) { const off = ((ph + k * 5.33) % 16) - 8; bar(Wcn, sx + CANAL_DX[dv] * off * z - 3 * z, sy + CANAL_DY[dv] * off * z, 6 * z); }
          }
          if (f & FLAG.BAYOU) {   // the bayou current line along the direction of the next bayou tile
            const dirE = (tx < W - 1 && (fl[i + 1] & FLAG.BAYOU)) ? 1 : 0, dirS = (ty < HGT - 1 && (fl[i + W] & FLAG.BAYOU)) ? 1 : 0;
            const off = ((frameNo >> 1) + tx * 3) % 24 - 12;
            const cxp = sx + (dirE - dirS) * off * z * 1.0, cyp = sy + (dirE + dirS) * off * z * 0.5;
            bar(Wby, cxp - 6 * z, cyp, 12 * z);
          } else if (ty8 === T.OPEN_WATER && hasBank) {   // the river (east of the bank) runs south: a slower streak down-left
            if (bankRow !== ty) { bankRow = ty; try { bankX = fin(te.bank(ty), 99); } catch (e) { bankX = 99; } }
            if (tx > bankX) { const off = ((frameNo >> 2) + ty * 5 + (hv & 3)) % 24 - 12; bar(Wr, sx - off * z - 5 * z, sy + off * z * 0.5, 10 * z); }
          }
        }
        if (f & FLAG.FLOODGATE) waterGates.push(i, sx, sy);   // drawn after the bars (they used to be drawn per tile, right after that tile's own bars)
      }
    }
    // the bars, one fill per layer (bottom to top: swells, ripples, glints, foam, flecks, streaks, then the surge's debris and chop)
    waterBars(g, Wa, z, wc.band1, 0.42); waterBars(g, Wb, z, wc.band2, 0.3); waterBars(g, Wg, z, glintCol, glintA);
    waterBars(g, Wf0, z, wc.foam, WFOAM_A[0]); waterBars(g, Wf1, z, wc.foam, WFOAM_A[1]); waterBars(g, Wf2, z, wc.foam, WFOAM_A[2]);
    waterBars(g, Wfl, z, wc.foam, 0.35); waterBars(g, Wby, z, wc.current, 0.35); waterBars(g, Wr, z, wc.current, 0.28); waterBars(g, Wcn, z, wc.foam, 0.7);
    waterBars(g, Wd, z, wc.debris, 0.8); waterBars(g, Wcl, z, wc.chopL, 0.55); waterBars(g, Wcd, z, wc.chopD, 0.6);
    for (let k = 0; k < waterGates.length; k += 3) {   // live floodgate frames (0 open → 3 closed; animated over 12 frames from the gate:* event)
      const gs = gates.get(waterGates[k]); let fr = 0;
      if (gs) { const prog = clamp((frameNo - gs.t0) / 12, 0, 1); fr = gs.closed ? Math.round(prog * 3) : Math.round((1 - prog) * 3); }
      const ref = getRef('gate', 0, fr);
      if (ref) { g.globalAlpha = 1; blit(g, ref, waterGates[k + 1], waterGates[k + 2], zsOf(ref)); }
    }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------------------
  // Pass 3b — decks over water (bridge pass): each chunk's deck layer, drawn after the live water so boardwalks, road
  // bridges and the Pedestrian Bridge sit ON the water. A deck the hydro overtopping rule calls impassable (live surface
  // more than its threshold above normal stage) is left out, so its ground-canvas copy shows under the surge.
  // ---------------------------------------------------------------------------
  function deckOvertopped(state, hy, th, d) {
    const head = hy.surfaceAt(state, d.i) - hy.normalStageAt(state, d.i);
    return head > (d.sf === SURF.BRIDGE ? fin(th.pedBridgeSurge, 6) : d.sf === SURF.ROAD ? Math.max(fin(th.bridgeSurge, 2), DECK_KIND_FT[SURF.ROAD]) : fin(th.bridgeSurge, 2));
  }
  const overtoppedNow = new Set(), overtoppedScratch = new Set();   // deck tiles left under the water this frame (render_fx keeps their lamps dark); the scratch set serves renderInto (minimap / postcard) so it never clobbers the frame's
  const deckStats = { seen: 0, culled: 0, under: 0, live: false, calls: 0 };
  function deckPass(state, g, track) {
    const over = track ? overtoppedNow : overtoppedScratch; over.clear();
    if (track) { decksDrawn = 0; deckStats.seen = 0; deckStats.culled = 0; deckStats.under = 0; deckStats.calls++; }
    const z = zoomNow, cw = CW * z, hw = vw / 2, hh = vh / 2, camx = camera.x, camy = camera.y;
    const hy = mod('hydro'), th = (BSU.params.hydro && BSU.params.hydro.thresholds) || {};
    const live = !!(hy && typeof hy.surfaceAt === 'function' && typeof hy.normalStageAt === 'function');
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    for (let s = 0; s <= CXN + CYN - 2; s++) {
      for (let cx = Math.max(0, s - (CYN - 1)); cx <= Math.min(CXN - 1, s); cx++) {
        const cy = s - cx, ch = chunks[cx + cy * CXN];
        if (!ch || !ch.deck || !ch.deckTiles || !ch.deckTiles.length) continue;
        if (track) deckStats.seen++;
        const dx = (ch.ox - camx) * z + hw, dy = (ch.oy - camy) * z + hh;
        const chh = ch.hh * z;
        if (dx > vw || dy > vh || dx + cw < 0 || dy + chh < 0) { if (track) deckStats.culled++; continue; }
        let under = 0;
        if (live) for (let q = 0; q < ch.deckTiles.length; q++) if (deckOvertopped(state, hy, th, ch.deckTiles[q])) { under++; over.add(ch.deckTiles[q].i); }
        if (track) { deckStats.under += under; deckStats.live = live; }
        const m = ch.deckMaster === 2 ? 2 : 1;   // H1: the deck layer is at the chunk's master; a master-2 deck follows the chunk pass's draw rule
        if (!under) {
          if (m === 2) { const exact = Math.abs(z * dpr / 2 - 1) < 1e-6; g.imageSmoothingEnabled = !exact; if (exact) g.drawImage(ch.deck, 0, 0, CW * 2, ch.hh * 2, Math.round(dx * dpr) / dpr, Math.round(dy * dpr) / dpr, cw, chh); else g.drawImage(ch.deck, 0, 0, CW * 2, ch.hh * 2, dx, dy, cw, chh); g.imageSmoothingEnabled = frameSmooth; }
          else if (frameSmooth) g.drawImage(ch.deck, 0, 0, CW, ch.hh, dx, dy, cw, chh); else g.drawImage(ch.deck, 0, 0, CW, ch.hh, Math.round(dx), Math.round(dy), Math.round(cw), Math.round(chh));
          drawCalls++; if (track) decksDrawn += ch.deckTiles.length; continue;
        }
        if (m === 2) g.imageSmoothingEnabled = true;
        for (let q = 0; q < ch.deckTiles.length; q++) {   // a surge: tile by tile, the overtopped ones left under the water
          const d = ch.deckTiles[q]; if (over.has(d.i)) continue;
          g.drawImage(ch.deck, d.x * m, d.y * m, d.w * m, d.h * m, Math.round(dx + d.x * z), Math.round(dy + d.y * z), Math.round(d.w * z), Math.round(d.h * z)); drawCalls++; if (track) decksDrawn++;
        }
        if (m === 2) g.imageSmoothingEnabled = frameSmooth;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Pass 4 — depth-sorted entities
  // ---------------------------------------------------------------------------
  function grow() { const nk = new Float64Array(keys.length * 2); nk.set(keys); keys = nk; const no = new Int32Array(order.length * 2); no.set(order); order = no; }
  function push(kind, ax, ay, elev, rank, draw) {
    let e = pool[count];
    if (!e) e = pool[count] = { kind: '', ax: 0, ay: 0, elev: 0, rank: 0, key: 0, draw: null, ref: null, sx: 0, sy: 0, id: '', variant: 0, frame: 0, a: 0, b: 0, c: 0, d: 0 };
    e.kind = kind; e.ax = ax; e.ay = ay; e.elev = elev; e.rank = rank; e.draw = draw; e.ref = null; e.id = ''; e.variant = 0; e.frame = 0; e.a = 0; e.b = 0; e.c = 0; e.d = 0;
    e.key = sortKey(ax, ay, elev, rank);
    if (count >= keys.length) grow();
    keys[count] = e.key; order[count] = count; count++;
    return e;
  }
  function sortList() {
    for (let k = 1; k < count; k++) {   // insertion sort of `order` by key (mostly sorted frame to frame)
      const o = order[k], kv = keys[o]; let j = k - 1;
      while (j >= 0 && keys[order[j]] > kv) { order[j + 1] = order[j]; j--; }
      order[j + 1] = o;
    }
    list.length = count;
    for (let k = 0; k < count; k++) list[k] = pool[order[k]];
  }
  function moverScreen(e) { const wx = (e.ax - e.ay) * 32, wy = (e.ax + e.ay - 1) * 16 - e.elev * PXFT; e.sx = (wx - camera.x) * zoomNow + vw / 2; e.sy = (wy - camera.y) * zoomNow + vh / 2; }
  function tileScreen(e) { const wx = (e.ax - e.ay) * 32, wy = (e.ax + e.ay) * 16 - e.elev * PXFT; e.sx = (wx - camera.x) * zoomNow + vw / 2; e.sy = (wy - camera.y) * zoomNow + vh / 2; }
  function surfaceAtTile(t, i) { const ty8 = t.type[i]; const e = fin(t.elev[i], 0); if (ty8 === T.OPEN_WATER || ty8 === T.BAYOU || ty8 === T.POND || (t.flags[i] & WATER_FLAGS)) return e + Math.max(0.5, fin(t.depth[i], 0)); return e + (fin(t.depth[i], 0) >= 0.3 ? fin(t.depth[i], 0) : 0); }
  function inView(tx, ty, pad) { return tx >= view.x0 - pad && tx <= view.x1 + pad && ty >= view.y0 - pad && ty <= view.y1 + pad; }
  function reportNaN(what) { if (!nanReported) { nanReported = true; rerr('entities', new Error('non-finite position on ' + what)); } }

  // -- draw functions (shared per kind; signature draw(e, g, view, alpha)) --
  function drawSprite(e, g) { if (!e.ref) return; blit(g, e.ref, e.sx, e.sy, zsOf(e.ref)); }
  function drawBuilding(e, g) {
    const ref = e.ref, b = e.b; if (!ref) return;
    const zs = zsOf(ref);
    const sq = M.squash && M.squash[b.id];
    const tilt = fin(b.sunk, 0) >= 1.5;
    let scaleY = 1;
    if (Number.isFinite(sq)) { const tt = (nowMs() - sq) / (PR.squashMs || 200); if (tt >= 1) delete M.squash[b.id]; else scaleY = 1 + (C.squashScale - 1) * (1 - tt); }
    if (scaleY !== 1 || tilt) {
      g.save(); g.translate(e.sx, e.sy);
      if (tilt) g.rotate(C.sinkTiltDeg * Math.PI / 180);
      if (scaleY !== 1) g.scale(1, scaleY);
      blit(g, ref, 0, 0, zs); g.restore();
    } else blit(g, ref, e.sx, e.sy, zs);
    // icons above the roof: Sinking!, no access / power / water
    const top = e.sy + ref.oy * zs;
    const nIcons = (e.c & 1) + ((e.c >> 1) & 1) + ((e.c >> 2) & 1);
    let ix = e.sx - (nIcons - 1) * 7 * zoomNow;
    if (fin(b.sunk, 0) >= 1) { const r = getRef('decal:sinking', 0, (frameNo >> 4) & 1); if (r) blit(g, r, e.sx, top - C.bubbleLift * zoomNow, zsOf(r)); }
    if (e.c & 1) { const r = getRef('decal:power', 0, 0); if (r) { g.globalAlpha = 0.75 + 0.25 * Math.sin(frameNo / 8); blit(g, r, ix, top - 2 * zoomNow, zsOf(r)); g.globalAlpha = 1; } ix += 14 * zoomNow; }
    if (e.c & 2) { const r = getRef('decal:water', 0, 0); if (r) { g.globalAlpha = 0.75 + 0.25 * Math.sin(frameNo / 8 + 1); blit(g, r, ix, top - 2 * zoomNow, zsOf(r)); g.globalAlpha = 1; } ix += 14 * zoomNow; }
    if (e.c & 4) { const r = getRef('decal:noAccess', 0, 0); if (r) { g.globalAlpha = 0.75 + 0.25 * Math.sin(frameNo / 8 + 2); blit(g, r, ix, top - 2 * zoomNow, zsOf(r)); g.globalAlpha = 1; } }
    if (e.d) stormMark(g, e.sx, top - (nIcons ? 18 : 6) * zoomNow, e.d);
  }
  // hurricane pass: the marker over a building the storm on the map can damage (buildings.stormRisk): 1 in the wind field with bare walls (red "!"),
  // 2 prepared (green check; its windows are boarded too: SPR.BOARDED), 3 a crew is queued (amber dots), 4 below the surge only (blue wave).
  const STORM_MARK = ['', '#B3261E', '#1F6B3F', '#8A5300', '#1F5E8C'];
  let stormMarks = null, stormMarksAt = -1e9, stormMarksKey = '';
  function stormMarksOf(state) {
    const st = state.storms && state.storms.current, STO = BSU.STORM || {};
    if (!st || st.nearMiss || !st.wind || !(st.phase >= STO.NAMED && st.phase < STO.LANDFALL)) { stormMarks = null; stormMarksKey = ''; return null; }
    const key = st.name + '|' + st.landfallDay;
    if (stormMarks && stormMarksKey === key && frameNo - stormMarksAt < 20 && frameNo >= stormMarksAt) return stormMarks;
    stormMarksAt = frameNo; stormMarksKey = key; stormMarks = new Map();
    try { const bl = mod('buildings'), r = bl && typeof bl.stormRisk === 'function' ? bl.stormRisk(state) : null; if (r) for (const x of r.rows) stormMarks.set(x.id, x.wind ? (x.wind.prepared ? 2 : (x.wind.queued ? 3 : 1)) : 4); } catch (err) { rerr('stormMarks', err); }
    return stormMarks;
  }
  function stormMark(g, x, y, kind) {
    const z = Math.max(0.75, Math.min(2, zoomNow)), r = 7 * z;
    g.globalAlpha = 1; g.beginPath(); g.arc(x, y - r, r + 1.5 * z, 0, Math.PI * 2); g.fillStyle = '#FFFFFF'; g.fill();
    g.beginPath(); g.arc(x, y - r, r, 0, Math.PI * 2); g.fillStyle = STORM_MARK[kind] || STORM_MARK[1]; g.fill();
    g.strokeStyle = '#FFFFFF'; g.fillStyle = '#FFFFFF'; g.lineWidth = 1.8 * z; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath();
    if (kind === 2) { g.moveTo(x - 3.2 * z, y - r); g.lineTo(x - 0.8 * z, y - r + 2.6 * z); g.lineTo(x + 3.4 * z, y - r - 2.6 * z); g.stroke(); }
    else if (kind === 3) { for (let k = -1; k <= 1; k++) { g.moveTo(x + k * 3 * z, y - r); g.lineTo(x + k * 3 * z + 0.01, y - r); } g.stroke(); }
    else if (kind === 4) { g.moveTo(x - 4 * z, y - r); g.quadraticCurveTo(x - 2 * z, y - r - 3 * z, x, y - r); g.quadraticCurveTo(x + 2 * z, y - r + 3 * z, x + 4 * z, y - r); g.stroke(); }
    else { g.moveTo(x, y - r - 3.4 * z); g.lineTo(x, y - r + 0.6 * z); g.moveTo(x, y - r + 3.4 * z); g.lineTo(x + 0.01, y - r + 3.4 * z); g.stroke(); }
    g.lineCap = 'butt'; g.lineJoin = 'miter'; g.lineWidth = 1;
  }
  function drawTree(e, g) {
    const ref = e.ref; if (!ref) return;
    const zs = zsOf(ref);
    blit(g, ref, e.sx, e.sy, zs);
    if (e.id === 'oak' && e.variant >= 1 && zoomNow >= 1) {   // Spanish moss: one path per oak, hashed canopy points, wind sway
      const seed = e.a | 0, n = C.mossMin + (hash(seed, 11) % (C.mossMax - C.mossMin + 1));
      const left = e.sx + ref.ox * zs, top = e.sy + ref.oy * zs, sw = ref.sw * zs, sh = ref.sh * zs;
      g.strokeStyle = MOSS_LIVE; g.lineWidth = zoomNow; g.globalAlpha = 0.85;
      g.beginPath();
      for (let k = 0; k < n; k++) {
        const hx = hash(seed, 100 + k), hy = hash(seed, 200 + k);
        const x0 = left + sw * 0.12 + (hx % 1000) / 1000 * sw * 0.76, y0 = top + sh * 0.3 + (hy % 1000) / 1000 * sh * 0.3;
        const len = (4 + (k % 3) * 4 + (hash(seed, 300 + k) % 4)) * zoomNow;   // art pass B2: three length classes (short / mid / long)
        const sway = Math.sin(frameNo / 20 + (hx & 15)) * info.wind * C.mossSway * zoomNow;
        g.moveTo(Math.round(x0) + 0.5, Math.round(y0)); g.lineTo(Math.round(x0 + sway) + 0.5, Math.round(y0 + len));
      }
      g.stroke(); g.globalAlpha = 1; drawCalls++;
    }
  }
  function drawAgent(e, g) {
    const ref = e.ref; if (!ref) return;
    blit(g, ref, e.sx, e.sy, zsOf(ref));
    if (e.c) { const r = getRef('bubble', 0, (frameNo >> 3) % 3); if (r) blit(g, r, e.sx, e.sy + ref.oy * zsOf(ref) - C.bubbleLift * zoomNow, zsOf(r)); }
  }
  /** qa pass 4: fans on the ring of tiles around a live venue are drawn at the field's scale (FB_SCALE), so they no longer tower over the half-size players */
  function drawAgentHalf(e, g) { const ref = e.ref; if (!ref) return; blit(g, ref, e.sx, e.sy, zsOf(ref) * FB_SCALE); }
  function fbRing(v, x, y) { return !!v && x >= v.tx - 2 && x < v.tx + v.w + 2 && y >= v.ty - 2 && y < v.ty + v.h + 2; }
  // H5: world particles are drawn by kind, not as square pixels: the soft kinds (dust, smoke, steam, foam, fog wisps, lightning bloom, sparks) are cached
  // brush blobs scaled to the particle (a puff swells and fades as it ages); the hard kinds (rain / water drops, beads, coins, leaves, petals, confetti,
  // debris) are anti-aliased discs, ellipses and tumbling chips placed at sub-pixel positions. `e.b` carries the life left (1 → 0).
  const TAU = Math.PI * 2;
  const PK = { dust: 1, smoke: 1, steam: 1, fogWisp: 1, foam: 2, mosqDot: 3, firefly: 3, sparks: 4, splash: 5, rain: 5, sheet: 5, gush: 5, bead: 6, coin: 7, confetti: 8, leaf: 9, petal: 9, debris: 10, lightningBloom: 11 };
  function drawParticle(e, g) { drawParticleKind(e, g); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }   // the sorted entity loop assumes alpha 1: a particle never leaves its fade behind
  function drawParticleKind(e, g) {
    const col = typeof e.id === 'string' && e.id ? e.id : (M.particleColors[(e.variant | 0) & 15] || GOLD), z = zoomNow, k = e.b, x = e.sx, y = e.sy, sz = Math.max(1, e.a) * z, BR = BSU.brush, kind = PK[e.d] | 0, ph = x * 0.37 + y * 0.21;
    particlesDrawn++; drawCalls++;
    switch (kind) {
      case 1: { const r = sz * (2.6 + 2.4 * (1 - k)), a = (e.d === 'steam' ? 0.5 : e.d === 'fogWisp' ? 0.22 : 0.6) * Math.min(1, k * 2.2); if (BR && BR.drawBlob(g, 'puff', col, x, y, r, r * 0.85, a, dpr)) return; break; }   // dust / smoke / steam: a swelling, fading puff
      case 2: { const r = sz * 2.4; if (BR && BR.drawBlob(g, 'halo', col, x, y, r, r * 0.6, 0.8 * Math.min(1, k * 2), dpr)) return; break; }   // foam: a soft white smear
      case 3: g.fillStyle = col; g.globalAlpha = e.d === 'firefly' ? 0.9 : 0.6; g.beginPath(); g.arc(x, y, Math.max(0.7, 0.8 * z), 0, TAU); g.fill(); return;   // a mosquito / a firefly seed: one anti-aliased dot (the lights pass adds the glow)
      case 4: { const r = sz * 3.2; g.globalCompositeOperation = 'lighter'; const ok = BR && BR.drawBlob(g, 'dot', col, x, y, r, r, Math.min(1, k * 2.4), dpr); g.globalCompositeOperation = 'source-over'; if (ok) return; break; }   // sparks: a hot dot
      case 5: g.fillStyle = col; g.globalAlpha = Math.min(1, 0.4 + k); g.beginPath(); g.arc(x, y, Math.max(0.7, sz * 0.62), 0, TAU); g.fill(); return;   // water drops
      case 6: g.fillStyle = col; g.globalAlpha = 1; g.beginPath(); g.arc(x, y, sz * 0.95, 0, TAU); g.fill(); g.fillStyle = '#FFFFFF'; g.globalAlpha = 0.5; g.beginPath(); g.arc(x - sz * 0.3, y - sz * 0.3, sz * 0.3, 0, TAU); g.fill(); g.globalAlpha = 1; return;   // a bead: a lit orb
      case 7: g.fillStyle = col; g.globalAlpha = 1; g.beginPath(); g.ellipse(x, y, sz * 1.1 * (0.45 + 0.55 * Math.abs(Math.sin(k * 14 + ph))), sz * 1.1, 0, 0, TAU); g.fill(); g.fillStyle = '#FFF6C0'; g.globalAlpha = 0.6; g.beginPath(); g.arc(x - sz * 0.25, y - sz * 0.35, sz * 0.3, 0, TAU); g.fill(); g.globalAlpha = 1; return;   // a coin turning over
      case 8: { const a = k * 9 + ph; g.fillStyle = col; g.globalAlpha = Math.min(1, k * 4); g.save(); g.translate(x, y); g.rotate(a); g.fillRect(-sz * 0.8, -sz * 0.45 * (0.4 + 0.6 * Math.abs(Math.sin(a * 1.3))), sz * 1.6, sz * 0.9 * (0.4 + 0.6 * Math.abs(Math.sin(a * 1.3)))); g.restore(); g.globalAlpha = 1; return; }   // confetti: a chip that tumbles and flips
      case 9: g.fillStyle = col; g.globalAlpha = Math.min(1, k * 3); g.beginPath(); g.ellipse(x, y, sz * 1.7, sz * 0.85, Math.sin(k * 6 + ph) * 1.1, 0, TAU); g.fill(); g.globalAlpha = 1; return;   // a leaf / a petal: a tilted ellipse
      case 10: { const a = k * 7 + ph; g.fillStyle = col; g.globalAlpha = Math.min(1, k * 3); g.save(); g.translate(x, y); g.rotate(a); g.fillRect(-sz * 0.65, -sz * 0.4, sz * 1.3, sz * 0.8); g.restore(); g.globalAlpha = 1; return; }   // storm debris: a dark chip, tumbling
      case 11: { const r = 14 * z; g.globalCompositeOperation = 'lighter'; const ok = BR && BR.drawBlob(g, 'halo', col, x, y, r, r, k, dpr); g.globalCompositeOperation = 'source-over'; if (ok) return; break; }
      default: break;
    }
    g.fillStyle = col; g.globalAlpha = 1; g.beginPath(); g.arc(x, y, Math.max(0.7, sz * 0.6), 0, TAU); g.fill();   // anything else (and a missing brush): a dot
  }
  function particleCb(x, y, z, size, colorIdx, type, life) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const ax = (x / 32 + y / 16) / 2, ay = (y / 16 - x / 32) / 2, zz = fin(z, 0);
    const e = push('particle', ax, ay, zz / PXFT, 3, drawParticle);
    e.a = fin(size, 1); e.variant = typeof colorIdx === 'number' ? colorIdx : 0; e.id = typeof colorIdx === 'string' ? colorIdx : ''; e.d = type; e.b = clamp(fin(life, 1), 0, 1);
    e.sx = (x - camera.x) * zoomNow + vw / 2; e.sy = (y - zz - camera.y) * zoomNow + vh / 2;
  }
  /**
   * habitat pass: Roux in his exhibit (presentation only; nothing here is saved or read by the sim). One small deterministic state machine per Tiger Habitat
   * (`hbRoux`): he walks between stations on the lawn, naps in the oak's shade (LIE, then a yawn), swims the pool (the lower body hidden under the waterline and
   * ripple rings around him) and comes to the glass when students gather on the plaza (they are read from `agents.habitatViewers`). All positions are LOCAL exhibit
   * coordinates (`sprites.HABITAT`: X depth, Y along the front) mapped to world tiles through `sprites.habitatWorld`, so both entrances share the code and he never
   * leaves the enclosure. He is drawn right after the building, and `habfront` (the foreground wall, railing and glass) right after him, so he walks behind the glass.
   * The loose Roux of the "Roux Is Loose" event and a flooded exhibit (the pool has spilled) mean the enclosure is empty. The sideline mascot is untouched.
   */
  const hbRoux = new Map(), hbDraw = [];
  const HB_ST = [[1.35, 1.12], [1.3, 2.2], [0.9, 0.38], [1.52, 0.62], [0.74, 2.4]];    // lawn stations: the glass side, the front lawn, by the oak, the far corner, the den mouth
  const HB_GLASS_X = 1.5, HB_SPEED = 0.6, HB_SWIM_SPEED = 0.36;
  /** walk round the pool (down the lawn beside the glass) unless the goal is a swim: when the straight line would cross the water, the target becomes a waypoint and the real goal waits in st.via */
  function hbVia(st) {
    st.via = null;
    if (st.goal === 'SWIM') return;
    const P = BSU.sprites.habitatPool; if (typeof P !== 'function') return;
    for (let k = 1; k < 10; k++) { const t = k / 10; if (P(st.x + (st.tx - st.x) * t, st.y + (st.ty - st.y) * t) > -0.04) { st.via = [st.tx, st.ty]; st.tx = 1.36; st.ty = clamp((st.y + st.via[1]) / 2, 0.9, 2.25); return; } }
  }
  function hbPick(st, b, nv, ymean) {
    hbPick0(st, b, nv, ymean); hbVia(st);
  }
  function hbPick0(st, b, nv, ymean) {
    const h = hash((b.id | 0) * 131 + 7, st.n++) % 100, H = BSU.sprites.HABITAT;
    st.swimTo = null;
    if (nv > 0 && st.glassHold <= 0 && h < 72) { st.mode = 'WALK'; st.goal = 'GLASS'; st.tx = HB_GLASS_X; st.ty = clamp(ymean, 0.85, 1.75); st.glassHold = 26; return; }
    if (h < 28) { const q = HB_ST[hash(st.n, 17) % HB_ST.length]; st.mode = 'WALK'; st.goal = 'REST'; st.tx = q[0]; st.ty = q[1]; return; }
    if (h < 55) { st.mode = 'WALK'; st.goal = 'NAP'; st.tx = H.NAP[0]; st.ty = H.NAP[1]; return; }
    if (h < 70) { st.mode = 'WALK'; st.goal = 'SWIM'; st.tx = H.SWIM[0][0]; st.ty = H.SWIM[0][1]; st.swimTo = H.SWIM[1]; if (st.y > 1.6) { st.tx = H.SWIM[1][0]; st.ty = H.SWIM[1][1]; st.swimTo = H.SWIM[0]; } return; }
    st.mode = 'REST'; st.t = 3 + (hash(st.n, 29) % 40) / 10; st.goal = '';
  }
  /** advance one habitat's Roux by dt seconds; `nv` students at the glass, `ymean` their mean local Y; returns the state object */
  function hbStep(st, b, nv, ymean, dt) {
    const H = BSU.sprites.HABITAT, R = H.ROUX;
    if (typeof BSU.sprites.habitatScale === 'function') dt /= BSU.sprites.habitatScale(b.w, b.h);   // movement and scale pass: local units are larger on the Grand Habitat's site, his stride is not
    if (st.glassHold > 0) st.glassHold -= dt;
    if (st.mode === 'WALK') {
      const dx = st.tx - st.x, dy = st.ty - st.y, d = Math.sqrt(dx * dx + dy * dy), inWater = BSU.sprites.habitatPool(st.x, st.y) > 0.04, sp = (inWater ? HB_SWIM_SPEED : HB_SPEED) * dt;
      if (d <= sp + 1e-4) {
        st.x = st.tx; st.y = st.ty;
        if (st.via) { st.tx = st.via[0]; st.ty = st.via[1]; st.via = null; return; }   // round the pool, then on to the real goal
        if (st.goal === 'NAP') { st.mode = 'LIE'; st.t = 14 + (hash(st.n, 5) % 130) / 10; st.fx = 1; st.fy = 0.3; }
        else if (st.goal === 'GLASS') { st.mode = 'REST'; st.t = 7 + (hash(st.n, 9) % 80) / 10; st.fx = 1; st.fy = 0; st.glass = true; }
        else if (st.goal === 'SWIM' && st.swimTo) { st.goal = 'REST'; st.tx = st.swimTo[0]; st.ty = st.swimTo[1]; st.swimTo = null; }
        else { st.mode = 'REST'; st.t = 2.5 + (hash(st.n, 11) % 45) / 10; }
        return;
      }
      st.x += dx / d * sp; st.y += dy / d * sp; st.fx = dx / d; st.fy = dy / d;
      st.x = clamp(st.x, R.x0 - 0.1, R.x1 + 0.05); st.y = clamp(st.y, R.y0 - 0.1, R.y1 + 0.05);
    } else {
      st.t -= dt;
      if (st.mode === 'REST' && st.glass) { if (nv <= 0 || st.t <= 0) { st.glass = false; if (st.t > 0) st.t = Math.min(st.t, 1.2); } else if (st.t < 2 && nv > 0) st.t = 2; }
      if (st.t <= 0) {
        if (st.mode === 'LIE') { st.mode = 'YAWN'; st.t = 2.2; }
        else { st.glass = false; hbPick(st, b, nv, ymean); }
      }
    }
  }
  function drawRouxSwim(e, g) {                    // the swimmer: the lowest 8 art px of the sprite are under the waterline
    const ref = e.ref; if (!ref) return;
    const zs = zsOf(ref), cut = Math.round(8 * (ref.zoom || 1));
    g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh - cut, Math.round(e.sx + ref.ox * zs), Math.round(e.sy + ref.oy * zs), ref.sw * zs, (ref.sh - cut) * zs); drawCalls++;
  }
  function drawRipple(e, g) {                      // H5: three expanding 2:1 rings (cached 'ring' blobs, faded as they grow) around a swimmer — were pixel-stepped fillRect outlines
    const z = zoomNow, ph = ((frameNo >> 1) + (e.d | 0)) % 30 / 30, fy = e.sy + 16 * z, BR = BSU.brush;   // the mover origin is 16 art px above its foot point
    for (let r = 0; r < 3; r++) {
      const t = (ph + r / 3) % 1, rx = (6 + t * 13) * z;
      if (BR && BR.drawBlob(g, 'ring', '#E9F7F0', e.sx, fy, rx, rx * 0.5, (1 - t) * 0.85, dpr)) { drawCalls++; continue; }
      g.strokeStyle = '#E9F7F0'; g.globalAlpha = (1 - t) * 0.85; g.lineWidth = Math.max(1, z); g.beginPath(); g.ellipse(e.sx, fy, rx, rx * 0.5, 0, 0, TAU); g.stroke(); drawCalls++;
    }
    g.globalAlpha = 1;
  }
  const hbVis = { n: 0, x: 0, y: 0 };
  function habitatRoux(state, sp) {
    if (!hbDraw.length) return;
    const AG = BSU.agents, wl = mod('wildlife');
    let loose = false; try { const lr = wl && typeof wl.roux === 'function' ? wl.roux(state) : null; loose = !!(lr && Number.isFinite(lr.tx)); } catch (err) { loose = false; }
    const H = sp.HABITAT, dt = clamp(frameDt, 0.001, 0.1);
    for (let q = 0; q < hbDraw.length; q += 3) {
      const b = hbDraw[q], v = hbDraw[q + 1] | 0, fl = (v & SPR.FRONT_L) !== 0;
      const ax = clamp((b.tx | 0) + (b.w | 0) - 1, 0, W - 1), ay = clamp((b.ty | 0) + (b.h | 0) - 1, 0, HGT - 1), el = fin(state.tiles.elev[ay * W + ax], 0);
      const K = typeof sp.habitatScale === 'function' ? sp.habitatScale(b.w, b.h) : 1;   // movement and scale pass (S13): local exhibit units × K = tiles (5 / 3 on the Grand Habitat's site)
      const growing = !!(b.data && b.data.growTier > fin(b.tier, 0));   // the larger exhibit is a building site: Roux is boarded elsewhere, and there is no glass yet
      if (H && typeof sp.rouxFrame === 'function' && typeof sp.habitatWorld === 'function' && !loose && !b.flooded && !growing) {
        let st = hbRoux.get(b.id);
        if (!st) { st = { x: H.NAP[0], y: H.NAP[1], tx: H.NAP[0], ty: H.NAP[1], mode: 'LIE', goal: '', t: 6 + (hash((b.id | 0) + 1, 3) % 100) / 10, n: hash((b.id | 0) + 1, 71) % 1000, fx: 1, fy: 0.3, glass: false, glassHold: 0, swimTo: null, via: null }; hbRoux.set(b.id, st); }
        // students standing at the glass (world → local: the same transpose the painter uses)
        let nv = 0, ym = 0;
        if (AG && typeof AG.habitatViewers === 'function') { const vw = AG.habitatViewers(state, b.id); if (vw && vw.n > 0) for (let k = 0; k < vw.n; k++) { const lx = (fl ? vw.y[k] - b.ty : vw.x[k] - b.tx) / K, ly = (fl ? vw.x[k] - b.tx : vw.y[k] - b.ty) / K; if (lx < 3.0 && lx >= 2.0) { nv++; ym += ly; } } }
        hbStep(st, b, nv, nv ? ym / nv : 1.5, dt);
        const w = sp.habitatWorld(b.tx, b.ty, fl, st.x * K, st.y * K), fw = fl ? [st.fy, st.fx] : [st.fx, st.fy];
        const pf = (st.mode === 'WALK') ? 'PACE' : (st.mode === 'LIE' ? 'LIE' : ((st.mode === 'YAWN' || (st.glass && ((frameNo + (hash(b.id | 0, 13) % 400)) % 420) < 90)) ? 'YAWN' : 'IDLE'));   // at the glass he greets the crowd with a yawn every seven seconds
        const r = { tx: w[0], ty: w[1], px: w[0] - fw[0] * 0.06, py: w[1] - fw[1] * 0.06, dir: 1, state: pf };
        const swimming = typeof sp.habitatPool === 'function' && sp.habitatPool(st.x, st.y) > 0.04;
        if (swimming) { const rp = push('ripple', ax, ay, el - 0.5 * K, 2.5, drawRipple); rp.d = hash(b.id | 0, 5) & 31; const sx0 = rp.ax, sy0 = rp.ay; rp.ax = w[0] - 0.5; rp.ay = w[1] - 0.5; moverScreen(rp); rp.ax = sx0; rp.ay = sy0; }
        const e = push('roux', ax, ay, el, 3, swimming ? drawRouxSwim : drawSprite);   // the floor lies 3 px (half a foot) below the plaza
        e.ref = getRefE('roux', 0, sp.rouxFrame(r, frameNo)); e.id = 'roux'; e.variant = 0;
        const sax = e.ax, say = e.ay, sel = e.elev; e.ax = w[0] - 0.5; e.ay = w[1] - 0.5; e.elev = el - 0.5 * K; moverScreen(e); e.ax = sax; e.ay = say; e.elev = sel;
      }
      if (growing) continue;
      const o = push('habfront', ax, ay, el, 4, drawSprite);   // the foreground (near wall, viewing wall, glass) over Roux
      o.ref = getRef('habfront', v, 0); o.id = 'habfront'; o.variant = v; tileScreen(o);
    }
  }
  /** habitat pass: a habitat's Roux state ({x, y} local, mode, goal …) or null — for tests and the tour scripts */
  M.habitatRoux = function (id) { return hbRoux.get(id) || null; };
  /** the depth-sort key of a Tiger Habitat's foreground layer; students standing on its plaza tiles sort after it (they stand in front of the glass), 0 when `owner` is not a habitat in view */
  function habitatKeyOf(owner) { for (let q = 0; q < hbDraw.length; q += 3) if (hbDraw[q].id === owner) return sortKey(clamp((hbDraw[q].tx | 0) + (hbDraw[q].w | 0) - 1, 0, W - 1), clamp((hbDraw[q].ty | 0) + (hbDraw[q].h | 0) - 1, 0, HGT - 1), fin(hbDraw[q + 2], 0), 5); return 0; }
  // -- movement pass: where a student is DRAWN. The sim keeps tile-centre progress (a.px/py → a.tx/ty); this lays it on the smoothed path curve
  //    from the smoothing pass (nearest point on the curve segments bucketed for the tile), adds the agent's stable lateral offset to the right of
  //    its heading, eases the heading (turns take params.agents.move.turnSecs, through the diagonal facings) and interpolates the distance walked
  //    (the walk cycle advances with it, so feet never slide). Standing agents are drawn exactly where they stand. Presentation state only: a.rh,
  //    a.ox/oy, a.pw, a.rt, a.rs on the agent object are never saved and never read by the sim. --
  let qx = 0, qy = 0, qtx = 1, qty = 0;
  /** nearest point of the tile's curve segments to (cx, cy) in curve space (tile centre = integer); leaves it in qx, qy and the segment direction in qtx, qty; false when none within half a tile */
  function nearestOnTileCurve(i, cx, cy) {
    const list = curves.buckets.get(i); if (!list) return false;
    let best = 0.25;
    for (let q = 0; q < list.length; q++) {
      const L = list[q], P = curves.polys[L.p], pts = P && P.pts; if (!pts) continue;
      const n = pts.length >> 1;
      for (let k = L.a; k <= L.b; k++) {
        const j = (k + 1) % n, x0 = pts[2 * k], y0 = pts[2 * k + 1], vx = pts[2 * j] - x0, vy = pts[2 * j + 1] - y0, l2 = vx * vx + vy * vy;
        let t = l2 > 1e-9 ? ((cx - x0) * vx + (cy - y0) * vy) / l2 : 0; t = t < 0 ? 0 : (t > 1 ? 1 : t);
        const ex = x0 + vx * t - cx, ey = y0 + vy * t - cy, d = ex * ex + ey * ey;
        if (d < best) { best = d; qx = x0 + vx * t; qy = y0 + vy * t; qtx = vx; qty = vy; }
      }
    }
    return best < 0.25;
  }
  function poseAgent(a, state) {
    const al = alphaNow, px = fin(a.px, a.tx), py = fin(a.py, a.ty), tx = fin(a.tx, 0), ty = fin(a.ty, 0);
    let ax = px + (tx - px) * al, ay = py + (ty - py) * al;
    const mvx = tx - px, mvy = ty - py, moving = mvx * mvx + mvy * mvy > 1e-6;
    const dt = frameDt * simSpeed;                             // the eased quantities run on game time, so 4× / 8× agents do not trail their own pose
    const kk = 1 - Math.exp(-dt * 12);                         // ≈ 0.08 s time constant
    // distance walked → walk-cycle phase (interpolated like the position)
    const sd = fin(a.sd, 0), psd = fin(a.psd, sd); a.rs = psd + (sd - psd) * al;
    // heading target: the motion, or (on a path tile) the curve's tangent oriented along it; standing agents keep their last facing
    let hx, hy, onCurve = false;
    const i0 = clamp(Math.floor(ax), 0, W - 1) + clamp(Math.floor(ay), 0, HGT - 1) * W;
    const sf = state.tiles.surface[i0];
    if (moving && curves && !curvesDirty && curves.state === state && sf >= 1 && sf <= 3 && nearestOnTileCurve(i0, ax - 0.5, ay - 0.5)) {
      onCurve = true;
      const tl = Math.hypot(qtx, qty) || 1; hx = qtx / tl; hy = qty / tl;
      if (hx * mvx + hy * mvy < 0) { hx = -hx; hy = -hy; }
    } else if (moving) { const ml = Math.sqrt(mvx * mvx + mvy * mvy); hx = mvx / ml; hy = mvy / ml; }
    else { const h = a.rhSet ? a.rh : fin(a.hd, 0); hx = Math.cos(h); hy = Math.sin(h); }
    const target = Math.atan2(hy, hx);
    const AG = BSU.agents, turn = (Math.PI / 2) / Math.max(0.05, fin(BSU.params.agents && BSU.params.agents.move && BSU.params.agents.move.turnSecs, 0.3)) * simSpeed * (a.state === 'FLEE' ? 2 : 1);
    if (!a.rhSet) { a.rh = target; a.rhSet = true; a.ox = 0; a.oy = 0; a.pw = 0; }
    else if (moving) a.rh = AG && typeof AG.turnStep === 'function' ? AG.turnStep(a.rh, target, turn * frameDt) : target;
    // lateral offset: to the right of the (eased) heading while walking, nothing while standing; eased so corners and stops do not pop
    const lat = fin(a.lat, 0) * (AG && typeof AG.latScale === 'function' ? AG.latScale(sf) : 1), want = moving ? 1 : 0;
    const wx = -Math.sin(a.rh) * lat * want, wy = Math.cos(a.rh) * lat * want;
    a.ox += (wx - a.ox) * kk; a.oy += (wy - a.oy) * kk;
    // lay the position on the curve: weight eased in while walking a path tile, out when standing or off the path
    a.pw = fin(a.pw, 0); const pwWant = onCurve ? 1 : 0; a.pw += (pwWant - a.pw) * kk;
    if (onCurve && a.pw > 0.001) { ax += (qx + 0.5 - ax) * a.pw; ay += (qy + 0.5 - ay) * a.pw; }
    poseX = ax + a.ox; poseY = ay + a.oy;
    a.rdx = poseX; a.rdy = poseY;                              // the drawn world position (entityScreen reads it)
  }
  /** movement pass: pose a student as the entity pass would and return where it is drawn ({x, y} in tile units, tile centre = n + .5) with its eased heading and stride (tests, UI rings) */
  M.agentPose = function (a, state) { if (!a) return null; poseAgent(a, state || root); return { x: poseX, y: poseY, rh: a.rh, rs: a.rs }; };
  function pushMover(kind, m, id, variant, frame, elevFn, state, posed) {
    const ax = posed ? poseX : fin(m.px, m.tx) + (fin(m.tx, 0) - fin(m.px, fin(m.tx, 0))) * alphaNow, ay = posed ? poseY : fin(m.py, m.ty) + (fin(m.ty, 0) - fin(m.py, fin(m.ty, 0))) * alphaNow;
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) { reportNaN(kind); return null; }
    const tx = clamp(Math.floor(ax), 0, W - 1), ty = clamp(Math.floor(ay), 0, HGT - 1);
    if (!inView(tx, ty, 2)) return null;
    const i = ty * W + tx;
    const el = elevFn(state.tiles, i);
    const onWall = wallsAny && state.tiles.crest[i] > 0;
    if (wallsAny && !onWall) wallsInFront(state.tiles, tx, ty, el);   // (pushed BEFORE the mover: callers re-key the entry they get back as the last one pushed)
    const e = push(kind, ax - 0.5, ay - 0.5, el, 2, kind === 'agent' ? drawAgent : drawSprite);
    if (onWall) { const k = wallKey(tx, ty) + 0.5; if (e.key < k) { e.key = k; keys[count - 1] = k; } }   // on the crown: after its own wall tile, wherever on the tile it stands
    e.ref = getRefE(id, variant, frame); e.id = id; e.variant = variant; e.frame = frame;
    moverScreen(e);
    return e;
  }
  // ---------------------------------------------------------------------------
  // campus life pass — draw order at walls. Levees and floodwalls are baked into the ground layer (36 and 72 px tall), and every entity is drawn
  // after the ground: a student, a tree or a building standing right BEHIND a wall was drawn over it. Now an entity that stands behind a wall tile
  // whose top rises over its feet on screen pushes that wall tile into the depth-sorted list as well (the tile's own sprite, once a frame): it is
  // drawn after everything on the diagonals behind it (it hides them as far as it is tall) and before everything in front. Nothing is pushed for a
  // wall with nobody behind it, and nothing at all on a map without walls (wallsAny, re-read when a crest changes).
  // ---------------------------------------------------------------------------
  let wallsAny = false, wallsDirty = true, wallsPushed = 0, wallSeen = null;
  const WALL_OFF = [1, 0, 0, 1, 1, 1, 2, 1, 1, 2, 2, 2];   // the tiles in front of (tx, ty) whose wall can cover a foot there: a 6-ft levee one diagonal out, a 12-ft floodwall two
  function wallKey(x, y) { return 100 * (x + y) + 99; }     // the end of the tile's own diagonal: after everything behind and beside it, before the next diagonal
  function wallsScan(state) { const c = state.tiles.crest; wallsAny = false; for (let i = 0; i < c.length; i++) if (c[i] > 0) { wallsAny = true; break; } wallsDirty = false; if (!wallSeen || wallSeen.length !== c.length) wallSeen = new Uint32Array(c.length); }
  function pushWall(t, i, x, y, minKey) {
    if (wallSeen[i] === frameNo) return; wallSeen[i] = frameNo;
    const cr = t.crest[i], el = fin(t.elev[i], 0);
    const e = push('wall', x, y, el, 0, drawSprite);
    e.key = Math.max(wallKey(x, y), fin(minKey, 0)); keys[count - 1] = e.key;
    e.ref = getRef(cr >= 12 ? 'floodwall' : 'levee', wallVariant(t.crest, t.integrity, i, x, y), 0); tileScreen(e); wallsPushed++;
    if (t.sandbag && t.sandbag[i] > 0) { const d = push('decal', x, y, el + cr - 2 / PXFT, 0, drawSprite); d.key = e.key + 0.2; keys[count - 1] = d.key; d.ref = getRef('decal:sandbags', 0, 0); d.id = 'decal:sandbags'; tileScreen(d); }
  }
  /** the wall tiles in front of tile (tx, ty) that rise over a foot standing there at `feet` ft */
  function wallsInFront(t, tx, ty, feet) {
    const crest = t.crest, elev = t.elev;
    for (let k = 0; k < 12; k += 2) {
      const x = tx + WALL_OFF[k], y = ty + WALL_OFF[k + 1]; if (x >= W || y >= HGT) continue;
      const i = y * W + x, cr = crest[i]; if (cr === 0) continue;
      if ((fin(elev[i], 0) + cr - feet) * PXFT - (WALL_OFF[k] + WALL_OFF[k + 1]) * 16 <= 2) continue;   // its top is not above the foot on screen
      pushWall(t, i, x, y, 0);
    }
  }
  /** the wall tiles in front of a building's two near faces (within two tiles): each is drawn after the building */
  function wallsInFrontOf(t, b, bKey) {
    const crest = t.crest, elev = t.elev, x0 = b.tx | 0, y0 = b.ty | 0, x1 = x0 + (b.w | 0) - 1, y1 = y0 + (b.h | 0) - 1, feet = fin(elev[y1 * W + x1], 0);
    for (let y = y0; y <= Math.min(HGT - 1, y1 + 2); y++) for (let x = x0; x <= Math.min(W - 1, x1 + 2); x++) {
      if (x <= x1 && y <= y1) continue;
      const i = y * W + x, cr = crest[i]; if (cr === 0) continue;
      const d = Math.max(0, x - x1) + Math.max(0, y - y1);
      if ((fin(elev[i], 0) + cr - feet) * PXFT - d * 16 <= 2) continue;
      pushWall(t, i, x, y, bKey + 0.3);
    }
  }
  /** campus life pass (tests / QA): the wall tiles the last frame drew again in the entity pass, and whether the map has any wall */
  M.wallOrder = function () { return { any: wallsAny, pushed: wallsPushed }; };
  /** ground elevation — or, on a deck over water (bridge pass), the deck's: students and buses walk the deck, not the bed */
  const groundElev = (t, i) => { const d = curves && curves.deck; return (d && d[i] === d[i]) ? d[i] : fin(t.elev[i], 0) + (t.crest[i] > 0 && t.owner[i] < 0 ? t.crest[i] : 0); };   // water pass: on a levee they walk its crown (the berm is drawn at its true height)
  const VEH_ID = { pirogue: 'pirogue', bus: 'bus', fogger: 'fogger', cajunNavy: 'navy', navy: 'navy', crew: 'officer', float: 'float' };
  const WATER_VEH = { pirogue: 1, cajunNavy: 1, navy: 1 };

  function gatherInfo(state) {
    const wx = mod('weather');
    let sky = null; try { sky = wx && typeof wx.sky === 'function' ? wx.sky(state) : null; } catch (e) { sky = null; }
    info.phase = fin(sky ? sky.phase : (state.sky ? state.sky.phase : SKY.DAY), SKY.DAY);
    info.day = fin(state.calendar ? state.calendar.day : 0, 0);
    info.month = fin(state.calendar ? state.calendar.month : 1, 1); info.dom = fin(state.calendar ? state.calendar.dom : 1, 1);
    let wind = 0; try { wind = wx && typeof wx.wind === 'function' ? fin(wx.wind(state).speed, 0) : fin(state.weather && state.weather.wind, 0); } catch (e) { wind = 0; }
    info.wind = clamp(wind, 0, 2);
    info.barrierClosed = !!(state.hydro && state.hydro.barrierClosed);
    const st = state.storms && state.storms.current;
    info.toppleIds = st && st.rolls && Array.isArray(st.rolls.toppleIds) ? st.rolls.toppleIds : null;
    info.autumn = info.month === 11;
    info.bloom = info.month === 3 || (info.month === 4 && info.dom <= 10);
    info.perfMode = !!(state.ui && state.ui.perfMode);
    // design pass: ground shadows follow the sky clock — long and low at dawn/dusk, short at midday, faint moonlight at night;
    // they fall down-RIGHT (art pass B1: the key light is at the upper-left, docs/ART_STYLE.md), sliding further out when the sun is low
    const t = clamp(fin(sky ? sky.t : (state.sky ? state.sky.t : 0.5), 0.5), 0, 1);
    let sx = 0.9, sy = 0.42, len = 0.6, al = C.shadowAlpha;
    if (info.phase === SKY.DAWN) { sx = 1; sy = 0.3; len = 1.1 - 0.3 * t; al = 0.14 + 0.08 * t; }
    else if (info.phase === SKY.DAY) { const c = Math.abs(Math.cos(Math.PI * t)); sx = (0.55 + 0.45 * c); sy = 0.45 - 0.1 * c; len = 0.4 + 0.5 * c; al = C.shadowAlpha; }
    else if (info.phase === SKY.GOLDEN) { sx = 1; sy = 0.35; len = 0.9 + 0.3 * t; al = 0.24; }
    else if (info.phase === SKY.DUSK) { sx = 1; sy = 0.3; len = 1.2; al = 0.16 * (1 - t) + 0.06 * t; }
    else { sx = 0.6; sy = 0.45; len = 0.5; al = 0.07; }
    info.shX = sx * len; info.shY = sy * len; info.shAlpha = al;
  }
  /** entrance side for the sprite: SE (default) unless a path/road/boardwalk touches only the SW edge */
  function frontLeftOf(t, b) {
    const w = b.w | 0, h = b.h | 0, tx = b.tx | 0, ty = b.ty | 0, surf = t.surface;
    const ex = tx + w; if (ex < W) for (let y = ty; y < ty + h; y++) { const s = surf[y * W + ex]; if (s >= 1 && s <= 3) return false; }
    const ey = ty + h; if (ey < HGT) for (let x = tx; x < tx + w; x++) { const s = surf[ey * W + x]; if (s >= 1 && s <= 3) return true; }
    return false;
  }
  // -- tee pass: a path / road / boardwalk running flush along a finished building's visible footprint edges (SE = east
  //    neighbours, SW = south neighbours; the NW/NE aprons sit behind the structure) gets a connector into the wall. Per
  //    building we keep the tee list (recomputed when a tile touching the footprint changes, or the building completes /
  //    is removed) and ONE uncached sprite bake per (variant, frame, zoom, tees) through sprites.bakeWith, so the shared
  //    atlas never multiplies. Codes: (surface << 6) | (side << 4) | k, k counted from the footprint's bottom corner. --
  const teeCache = new Map();   // b.id → { tees: int[] | null, sig, fl, key, ref, used }
  const teeScratch = new Int8Array(16);
  const TEE_MAX = 64, TEE_IDLE = 300, TEE_BAKES_PER_FRAME = 4;
  let teeBakes = 0, teeBytes = 0;
  function teeEdge(surf, side, n, base, step, front, out) {
    if (n <= 0) return;
    const s = teeScratch; let any = 0;
    for (let k = 0; k < n && k < 16; k++) {
      let v = surf[base + k * step]; v = (v >= 1 && v <= 3) ? v : 0;
      if (v && front && Math.abs(32 * k + 16 - n * 16) < 24) v = 0;   // the entrance walk already ties this tile in (both tiles of an even face)
      s[k] = v; any |= v;
    }
    if (!any) return;
    n = Math.min(n, 16);
    for (let a = 0; a < n;) {
      if (!s[a]) { a++; continue; }
      let b = a; while (b + 1 < n && s[b + 1]) b++;
      const L = b - a + 1;
      if (L <= 2) for (let k = a; k <= b; k++) out.push((s[k] << 6) | (side << 4) | k);
      else { out.push((s[a] << 6) | (side << 4) | a); if (L >= 5) { const m = (a + b) >> 1; out.push((s[m] << 6) | (side << 4) | m); } out.push((s[b] << 6) | (side << 4) | b); }   // a long run: the ends (and the middle), not a tee per tile
      a = b + 1;
    }
  }
  /** the tee codes for building b given the live surfaces (frontLeft = the entrance faces SW); null when nothing touches */
  M.teesOf = function (state, b, frontLeft) {
    if (!state || !state.tiles || !b) return null;
    const surf = state.tiles.surface, w = b.w | 0, h = b.h | 0, tx = b.tx | 0, ty = b.ty | 0, out = [];
    if (tx + w < W) teeEdge(surf, 0, h, (ty + h - 1) * W + tx + w, -W, !frontLeft, out);     // SE edge: east neighbours, k up the edge
    if (ty + h < HGT) teeEdge(surf, 1, w, (ty + h) * W + tx + w - 1, -1, !!frontLeft, out);   // SW edge: south neighbours, k along the edge
    return out.length ? out : null;
  };
  function teeRef(state, b, row, id, v, fr) {
    let c = teeCache.get(b.id);
    const fl = !!(v & SPR.FRONT_L);
    if (c === undefined) {
      const sp = S();
      if (typeof sp.teeable !== 'function' || typeof sp.bakeWith !== 'function' || !sp.teeable(row, b.rot ? 1 : 0)) c = null;
      else { const tees = M.teesOf(state, b, fl); c = { tees: tees, sig: tees ? tees.join(',') : '', fl: fl, key: '', ref: null, used: frameNo }; }
      teeCache.set(b.id, c);
    }
    if (!c) return null;
    c.used = frameNo;
    if (c.fl !== fl) { c.fl = fl; c.tees = M.teesOf(state, b, fl); c.sig = c.tees ? c.tees.join(',') : ''; c.key = ''; }
    if (!c.tees) return null;
    const z = (hdOn && S().isHD(id)) ? hdMaster : (atlasZoom >= 2 ? 2 : 1);   // hud + zoom pass: tees bake at the master zoom only (H2a: HD building rows at hdMaster, as getRef)
    const key = v + '|' + fr + '|' + z + '|' + c.sig;
    if (c.key !== key) {
      if (teeBakes >= TEE_BAKES_PER_FRAME) return c.ref;   // over budget this frame: keep the previous bake (or the plain sprite) one more frame
      teeBakes++;
      let ref = null; try { ref = S().bakeWith(id, v, fr, z, { tees: c.tees }); } catch (e) { rerr('tee:bake', e); ref = null; }
      if (c.ref) teeBytes -= c.ref.bytes | 0;
      c.ref = ref; c.key = key; if (ref) teeBytes += ref.bytes | 0;
    }
    return c.ref;
  }
  function teeDrop(id) { const c = teeCache.get(id); if (c === undefined) return; if (c && c.ref) teeBytes -= c.ref.bytes | 0; teeCache.delete(id); }
  /** a tile changed: every building whose footprint touches it (4- or 8-adjacent) recomputes its tees */
  function teeInvalidateNear(i) {
    if (!root || !root.tiles || !teeCache.size) return;
    const own = root.tiles.owner, tx = (i % W), ty = ((i / W) | 0);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = tx + dx, y = ty + dy; if (x < 0 || y < 0 || x >= W || y >= HGT) continue;
      const o = own[y * W + x]; if (o >= 0 && teeCache.has(o)) teeDrop(o);
    }
  }
  function teeClear() { teeCache.clear(); teeBytes = 0; }
  /** a building finished or went away: its tee / walk stubs (smoothing pass) live in the chunks around the footprint */
  function dirtyAroundBuilding(p) {
    curvesDirty = true;
    let b = p;
    if (!(Number.isFinite(p.tx) && Number.isFinite(p.w)) && root && Array.isArray(root.buildings)) { b = null; for (let k = 0; k < root.buildings.length; k++) { const q = root.buildings[k]; if (q && q.id === p.id) { b = q; break; } } }
    if (!b) return;
    const x0 = Math.max(0, (b.tx | 0) - 1), y0 = Math.max(0, (b.ty | 0) - 1), x1 = Math.min(W - 1, (b.tx | 0) + (b.w | 0)), y1 = Math.min(HGT - 1, (b.ty | 0) + (b.h | 0));
    for (let cy = y0 >> 3; cy <= y1 >> 3; cy++) for (let cx = x0 >> 3; cx <= x1 >> 3; cx++) M.dirtyChunk(cx + cy * CXN);
  }
  function teeSweep() { if (teeCache.size <= TEE_MAX) return; for (const [id, c] of teeCache) if (!c || c.used < frameNo - TEE_IDLE) teeDrop(id); }
  M.teeStats = function () { let n = 0; for (const c of teeCache.values()) if (c && c.tees) n++; return { cached: teeCache.size, withTees: n, mb: Math.round(teeBytes / 10485.76) / 100, bakesThisFrame: teeBakes }; };

  // -- design pass: soft ground shadows (one alpha-blended path for buildings, one for trees), drawn under the sorted entities --
  const shadowGeo = new Map();   // type|rot|pilings → the inset base quad (1× px relative to the anchor tile centre) and the structure height
  function shadowBox(b, v) {
    const key = b.type + (b.rot ? 'r' : '') + ((v & SPR.PILINGS) ? 'p' : '');
    let s = shadowGeo.get(key);
    if (s === undefined) {
      s = null;
      try {
        const sp = S(), row = BSU.data && BSU.data.catalog ? BSU.data.catalog[b.type] : null;
        if (row && row.kind === 'footprint' && typeof sp.buildingBox === 'function') {
          const g = sp.buildingBox(row, v & SPR.PILINGS, 1, b.rot ? 1 : 0);
          const tall = g && (g.wallH + g.roofH * 0.6 + (g.special === 'stadium' ? 22 : g.special === 'water_tower' ? 30 : 0));
          if (g && Number.isFinite(g.bl) && g.bl > 0 && g.br > 0 && tall >= 6) s = { dx: g.ipy - g.ipx, dy: 16 - ((g.ipx + g.ipy) >> 1) - g.lift, bl: g.bl, br: g.br, h: tall + g.lift };
        }
      } catch (e) { s = null; }
      shadowGeo.set(key, s);
    }
    return s;
  }
  function hull(pts) {   // Andrew's monotone chain (8 points at most)
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = []; for (let i = 0; i < pts.length; i++) { const p = pts[i]; while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    const up = []; for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    up.pop(); lo.pop(); return lo.concat(up);
  }
  function shadowPass(g) {
    if (!(info.shAlpha > 0.1)) return;   // night: a 7 % moon shadow is invisible under the lights pass, so it costs nothing
    const z = zoomNow, ox = fin(info.shX, -0.6), oy = fin(info.shY, 0.3);
    g.fillStyle = C.shadowColor; g.globalAlpha = info.shAlpha; g.beginPath();
    let any = false;
    for (let k = 0; k < count; k++) {
      const e = pool[k]; if (e.kind !== 'building' || !e.b || !e.ref) continue;
      const b = e.b, v = e.variant | 0; if (v & SPR.RUIN) continue;
      const s = shadowBox(b, v); if (!s) continue;
      let H = s.h; if (v & SPR.SCAFFOLD) H *= clamp(fin(b.built, 0), 0.15, 1); if (H < 6) continue;
      const Sx = e.sx + s.dx * z, Sy = e.sy + s.dy * z, bl = s.bl * z, br = s.br * z;
      const dx = ox * H * z, dy = oy * H * z;
      const pts = hull([[Sx - bl, Sy - bl / 2], [Sx, Sy], [Sx + br, Sy - br / 2], [Sx - bl + br, Sy - (bl + br) / 2],
        [Sx - bl + dx, Sy - bl / 2 + dy], [Sx + dx, Sy + dy], [Sx + br + dx, Sy - br / 2 + dy], [Sx - bl + br + dx, Sy - (bl + br) / 2 + dy]]);
      if (pts.length < 3) continue;
      g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); any = true;
    }
    if (any) { g.fill(); drawCalls++; }
    if (!info.perfMode && z >= 1) {   // trees (1×/2× only: at 0.5× the whole map is in view): an ellipse under the canopy, slid toward the shadow side by the tree's height
      g.globalAlpha = info.shAlpha * 0.8; g.beginPath(); any = false;
      for (let k = 0; k < count; k++) {
        const e = pool[k]; if (e.kind !== 'tree' || !e.ref) continue;
        const ref = e.ref, zs = zsOf(ref), sw = ref.sw * zs, sh = ref.sh * zs; if (sw < 8) continue;
        const rx = sw * 0.3, ry = Math.max(1.5, rx * 0.42), H = sh * 0.5;
        const cx = e.sx + ox * H * 0.6, cy = e.sy + oy * H * 0.25 + z;
        g.moveTo(cx + rx, cy); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); any = true;
      }
      if (any) { g.fill(); drawCalls++; }
    }
    g.globalAlpha = 1;
  }
  // ---------------------------------------------------------------------------
  // Football pass F — the field quad, the 22 players, ball, officials, sideline, stands and the
  // game camera (PLAN_FOOTBALL §2.2). Reads BSU.sports.live(state) / drill(state) and the fb*
  // sprites (pass E). Every on-field entity is pushed at the VENUE'S anchor with rank 0.4–60
  // (depth inside the footprint) so it sorts right after the bowl and never under the turf.
  // Nothing is drawn or allocated without a live game or an idle drill.
  // ---------------------------------------------------------------------------
  // Every venue is framed at 2x (the whole Stadium bowl fits 1280x800 at 2x). M.fbEnabled = false hides the layer and freezes its camera (perf A/B).
  // movement and scale pass (S16): FB_SCALE is 1. A player, an official, a cheerleader, a band member and a fan in the stands are drawn at the size of a
  // walking student at every zoom (they were half that). The field is still only a few tiles long, so the FORMATION is spread for the eye instead (fbSpread):
  // positions fan out across the width and step back from the line of scrimmage, in a smooth map that keeps every player's order and every sideline.
  const FB_YD_U = 120, FB_YD_V = 53.3, FB_ZOOM = { practice_field: 2, stadium: 2 }, FB_SCALE = 1;
  const FB_SPREAD = { half: 25, kv: 3.2, back: 5, soft: 1.2 };   // across: ±half yd reach, ×kv at the middle; along: `back` yd more off the line, eased over `soft` yd
  const FB_TANH_KV = Math.tanh(FB_SPREAD.kv);
  /** field yards (u along, y across from the middle) → where the figure is drawn, into fbSp; `los` = the line the teams face each other over */
  const fbSp = { u: 0, y: 0 };
  function fbSpread(u, y, los) {
    const d = u - los;
    fbSp.u = clamp(los + d + FB_SPREAD.back * Math.tanh(d / FB_SPREAD.soft), -9.5, 109.5);
    fbSp.y = FB_SPREAD.half * Math.tanh(FB_SPREAD.kv * y / FB_SPREAD.half) / FB_TANH_KV;
    return fbSp;
  }
  M.fbSpread = function (u, y, los) { const r = fbSpread(fin(u, 0), fin(y, 0), fin(los, 50)); return { u: r.u, y: r.y }; };
  M.fbEnabled = true;
  const FB = {                                   // render-local football state (never saved)
    live: null, drill: null, venue: null, game: null, tickSeen: -1, n: 0, playT0: -2, huddleAt: -1,
    px: new Float32Array(22), py: new Float32Array(22), cx: new Float32Array(22), cy: new Float32Array(22), team: new Int8Array(22), face: new Int8Array(22),
    bpx: 50, bpy: 0, bcx: 50, bcy: 0, crewU: 50, gainU: 60, refU: 50, refV: 18,
    warm: 0, warmZoom: 0, crowdUp: 0, waveAt: -1e9, scoreAt: -1e9, keyAt: -1e9, hitAt: -1e9, sigAt: -1e9, bellsAt: -1e9,
    cam: { active: false, zoomBefore: 1, touched: false, cutN: -1, wide: false, montage: null },
    drawn: 0, players: 0, fans: 0, minX: 0, maxX: 0, minY: 0, maxY: 0, crowdFrame: -1, glintA: 0,
    mtN: -1, mtHit: -1, lb: false, cut: false, camU: NaN, camV: NaN, hudTop: 56, hudBot: 28, hudAt: -1e9   // montage pass: the reel's crowd cues, the letterbox, the camera target of the last frame (tests)
  };
  /** the painted field's footprint rect {x0, y0, x1, y1, fw, fh} (tiles; X along +tx, Y along +ty) exactly as the stadium / practice-field painters draw it */
  M.fieldQuad = function (b) {
    if (!b) return null;
    // campus life pass (N8): the quad is in FIELD space (X along the field's length). A rotated venue (its footprint longer in Y: T) is the same field
    // transposed: fieldToTile and fbScreen swap X and Y, as the painters mirror the sprite. The yard lines, the players and the crowd follow the rotation
    const T = fin(b.h, 1) > fin(b.w, 1), fw = Math.max(1, fin(T ? b.h : b.w, 1)), fh = Math.max(1, fin(T ? b.w : b.h, 1));
    if (b.type === 'practice_field') {   // movement and scale pass: the painters' own layout (sprites.practiceGeom: the 4 × 3 field of an older save keeps its rect)
      const sp = mod('sprites'), PG = sp && typeof sp.practiceGeom === 'function' ? sp.practiceGeom(fw, fh) : { x0: 0.6, y0: 0.3, x1: fw - 0.6, y1: fh - 0.3, rows: null };
      return { x0: PG.x0, y0: PG.y0, x1: PG.x1, y1: PG.y1, fw: fw, fh: fh, T: T, rows: PG.rows, big: !!PG.big };
    }
    if (b.type === 'stadium') return { x0: 1, y0: 1, x1: fw - 1, y1: fh - 1, fw: fw, fh: fh, T: T };
    return null;
  };
  /** field yards → continuous tile coords: u −10…110 along the field (end zones included; BSU's goal line u = 0, the engine's `spot`), v 0…53.3 across (0 = the far sideline = the home bench) */
  M.fieldToTile = function (b, u, v, q) {
    q = q || M.fieldQuad(b); if (!q) return null;
    const X = q.x0 + (fin(u, 0) + 10) / FB_YD_U * (q.x1 - q.x0), Y = q.y0 + fin(v, 0) / FB_YD_V * (q.y1 - q.y0);
    return q.T ? { tx: fin(b.tx, 0) + Y, ty: fin(b.ty, 0) + X } : { tx: fin(b.tx, 0) + X, ty: fin(b.ty, 0) + Y };
  };
  /** → world px (zoom 1) of that field point on the venue's ground plane, `up` px above it (the venue's anchor elevation, like the building sprite) */
  M.fieldToWorld = function (b, u, v, up, q) {
    const t = M.fieldToTile(b, u, v, q); if (!t) return null;
    const ax = clamp((fin(b.tx, 0) | 0) + (fin(b.w, 1) | 0) - 1, 0, W - 1), ay = clamp((fin(b.ty, 0) | 0) + (fin(b.h, 1) | 0) - 1, 0, HGT - 1);
    return { x: (t.tx - t.ty) * 32, y: (t.tx + t.ty - 1) * 16 - elevAt(ax, ay) * PXFT - fin(up, 0) };
  };
  /** the building a game is played at: sports.venue (else the game's own venue) → the highest complete stadium tier, or the Practice Field with bleachers; forDrill = any complete practice field */
  M.fieldVenue = function (state, forDrill) {
    state = state || root; if (!state || !Array.isArray(state.buildings)) return null;
    const sp = state.sports, g = sp && sp.game;
    const spring = !forDrill && !!(g && g.kind === 'spring');   // qa pass 3: the Spring Game is played on the Practice Field, bleachers or not (sports.venue is 'none' at 200 students)
    const venue = forDrill ? 'bayou_field' : String((sp && sp.venue) || (g && g.venue) || '');
    const want = (!spring && venue.indexOf('stadium') === 0) ? 'stadium' : 'practice_field';
    let pick = null;
    for (let k = 0; k < state.buildings.length; k++) {
      const b = state.buildings[k]; if (!b || b.type !== want || !(fin(b.built, 0) >= 1) || b.ruin) continue;
      if ((want === 'stadium' || !(forDrill || spring)) && !(fin(b.tier, 0) >= 1)) continue;
      if (!pick || fin(b.tier, 0) > fin(pick.tier, 0)) pick = b;
    }
    return pick;
  };
  /** test/debug view of the football layer: what the last frame drew */
  M.fbInfo = function () { return { drawn: FB.drawn, players: FB.players, fans: FB.fans, active: !!FB.live, drill: !!FB.drill, venue: FB.venue ? FB.venue.id : -1, minX: FB.minX, maxX: FB.maxX, minY: FB.minY, maxY: FB.maxY, camera: FB.cam.active, crowdUp: FB.crowdUp, letterbox: FB.lb, cut: FB.cut, camU: FB.camU, camV: FB.camV, wide: FB.cam.wide, zoom: zoomNow, scale: FB_SCALE }; };   // (scale: what the people of the football layer are drawn at against a walking student: 1 since the movement and scale pass)
  /** game events forwarded by render_fx (score / play / kickoff / halftime / final) → crowd reactions */
  M.fbNotify = function (kind, p) {
    p = p || {};
    if (kind === 'score') { if (p.side === 'home') { FB.scoreAt = frameNo; FB.waveAt = frameNo; FB.crowdUp = 200; FB.sigAt = frameNo; } else FB.crowdUp = 0; }
    else if (kind === 'play') {
      if (p.key) { FB.crowdUp = Math.max(FB.crowdUp, 90); FB.keyAt = frameNo; }
      if (p.type === 'sack' || p.res === 'fumble') FB.hitAt = frameNo;
      if (p.fourth && p.res === 'downs' && p.poss === 1) { FB.waveAt = frameNo; FB.crowdUp = 150; }
      if (p.res === 'good' && p.poss === 0) FB.sigAt = frameNo;
    }
    else if (kind === 'kickoff') { FB.crowdUp = 120; }
    else if (kind === 'final') { if (p.won) { FB.scoreAt = frameNo; FB.waveAt = frameNo; FB.crowdUp = 400; } }
  };
  function fbGather(state) {
    FB.live = null; FB.drill = null; FB.venue = null;
    if (M.fbEnabled === false) return;
    const sp = mod('sports'); if (!sp || !state.sports || typeof sp.live !== 'function') return;
    let lv = null; try { lv = sp.live(state); } catch (e) { rerr('fb:live', e); lv = null; }
    if (lv && lv.active && Array.isArray(lv.players)) { FB.live = lv; FB.venue = M.fieldVenue(state, false); }
    else {
      let d = lv && lv.drill ? lv.drill : null;
      if (!d && typeof sp.drill === 'function') { try { d = sp.drill(state); } catch (e) { d = null; } }
      if (d && Array.isArray(d.players) && info.phase !== SKY.NIGHT) { FB.drill = d; FB.venue = M.fieldVenue(state, true); }
    }
    if (!FB.venue) { FB.live = null; FB.drill = null; }
    if (!FB.live) { FB.crowdUp = 0; FB.game = null; FB.warm = 0; }
  }
  /** the game camera: frame the venue when a game set piece starts, follow the ball during plays, hand control back on skip / final (never fights a player who touched the camera) */
  function fbCamera(state, cam) {
    if (M.fbEnabled === false) return;   // frozen, not released (perf A/B keeps the same view)
    const spc = state.setPiece, kind = spc ? spc.kind : '';
    const on = !!(spc && (kind === 'game' || kind === 'spring' || kind === 'montage') && FB.live && FB.venue);
    const C = FB.cam;
    FB.camU = NaN; FB.camV = NaN; FB.cut = false;
    if (!autoCam()) return;   // camera pass: the game plays where it is; the player frames it (the score bug, the montage bands and the crowd are unchanged)
    if (!on) {
      if (C.active) { C.active = false; C.cutN = -1; C.wide = false; if (!C.touched && cam.zoom !== C.zoomBefore) setZoomCam(cam, C.zoomBefore, vw / 2, vh / 2, vw, vh); cam.hasTarget = false; markMoved(false); }
      if (kind === 'montage' && C.montage !== spc && !spc.cameraTouched) {   // qa pass 3: a montage without a live view (no venue) still eases the camera onto the field once (no zoom change; a user pan wins)
        C.montage = spc;
        const vb = M.fieldVenue(state, false), q = vb ? M.fieldQuad(vb) : null, wc = q ? M.fieldToWorld(vb, 50, FB_YD_V / 2, 0, q) : null;
        if (wc) { cam.tx = wc.x; cam.ty = wc.y; cam.hasTarget = true; }
      }
      return;
    }
    const b = FB.venue, q = M.fieldQuad(b); if (!q) return;
    if (!C.active) {
      C.active = true; C.zoomBefore = cam.zoom; C.touched = !!spc.cameraTouched; C.cutN = -1; C.wide = false; C.montage = spc;
      if (!spc.cameraTouched) { const z = FB_ZOOM[b.type] || 1; if (cam.zoom !== z) setZoomCam(cam, z, vw / 2, vh / 2, vw, vh); markMoved(false); }
    }
    if (spc.cameraTouched) { C.touched = true; return; }
    const lv = FB.live, ph = lv.phase, mt = kind === 'montage' && lv.mode === 'montage';
    const SG = b.type === 'stadium' ? fbStadiumGeom(b) : null;
    let u = 50, v = FB_YD_V / 2, snap = false, lift = 0;
    if (mt && ph === 'final') {   // montage pass: the final beat frames the bowl — the wide 1× shot on the field centre, lifted toward the far decks
      if (!C.wide) { C.wide = true; if (cam.zoom !== 1) setZoomCam(cam, 1, vw / 2, vh / 2, vw, vh); markMoved(false); snap = true; }
      if (SG) lift = SG.farRim * 0.3;
    } else {
      if (mt && lv.cut) {   // montage pass: the cut lands on the highlight's line of scrimmage (a hard cut, not an ease), then the play is followed like a watched game
        u = clamp(fin(lv.anim ? lv.anim.los : lv.spot, 50), 0, 100);
        const n = lv.anim ? fin(lv.anim.n, -1) : -1;
        if (n !== C.cutN) { C.cutN = n; snap = true; }
        FB.cut = true;
      }
      else if (ph === 'live' || ph === 'snap') { u = clamp(fin(lv.ball && lv.ball.x, 50), -10, 110); v = FB_YD_V / 2 + clamp(fin(lv.ball && lv.ball.y, 0), -26.6, 26.6) * 0.4; }
      else if (ph === 'huddle' || ph === 'decision' || ph === 'pregame') u = clamp(fin(lv.anim ? lv.anim.end : lv.spot, 50), 0, 100);
      if (SG) lift = SG.farRim * (cam.zoom >= 2 ? 0.45 : 0.3);   // stadium scale pass: the far decks and masts tower over the field, so the frame slides toward them (world px; the near sideline and its low stand keep the lower half of the view)
    }
    const w = M.fieldToWorld(b, u, v, 0, q); if (!w) return;
    FB.camU = u; FB.camV = v;
    cam.tx = w.x; cam.ty = w.y - lift; cam.hasTarget = true;     // eased by the camera LERP below
    if (snap) { cam.x = cam.tx; cam.y = cam.ty; clampCam(cam); markMoved(false); }
  }
  // -- entity helpers -----------------------------------------------------------------------
  const fbScr = { x: 0, y: 0 };
  function fbScreen(G, X, Y, up) {   // field-space (X, Y) tiles lifted `up` px → canvas px (into fbScr); a rotated venue (G.T) is transposed
    const tx = G.tx0 + (G.T ? Y : X), ty = G.ty0 + (G.T ? X : Y);
    const wx = (tx - ty) * 32, wy = (tx + ty - 1) * 16 - G.el * PXFT - (up || 0);
    fbScr.x = (wx - camera.x) * zoomNow + vw / 2; fbScr.y = (wy - camera.y) * zoomNow + vh / 2;
    return fbScr;
  }
  function drawFbSprite(e, g) { if (!e.ref) return; blit(g, e.ref, e.sx, e.sy, zoomNow * FB_SCALE / (e.ref.zoom || 1)); }
  /** H7: a player plus, in a night game, the helmet glint under the mast lights: one cached additive 'dot' blob, twinkling per player (FB.glintA = the night amount, 0 by day / in perf mode) */
  function drawFbPlayer(e, g) {
    if (!e.ref) return;
    const zs = zoomNow * FB_SCALE / (e.ref.zoom || 1); blit(g, e.ref, e.sx, e.sy, zs);
    if (!(FB.glintA > 0.04)) return;
    const BR = BSU.brush; if (!BR || typeof BR.drawBlob !== 'function') return;
    const i = e.a | 0, tw = 0.5 + 0.5 * Math.sin(frameNo * 0.13 + i * 1.9), hx = e.sx + (e.ref.ox + e.ref.sw * 0.42) * zs, hy = e.sy + (e.ref.oy + e.ref.sh * 0.2) * zs, r = Math.max(1.4, 1.5 * zoomNow);
    g.globalCompositeOperation = 'lighter';
    BR.drawBlob(g, 'dot', '#FFF3C4', hx, hy, r, r, FB.glintA * (0.35 + 0.5 * tw), dpr);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  function fbPush(G, kind, id, variant, frame, u, v, up, draw) {   // field yards → one sorted entry at the venue anchor (1x atlas, half the zoom)
    const X = G.q.x0 + (u + 10) * G.kx, Y = G.q.y0 + v * G.ky;
    const e = push(kind, G.ax, G.ay, G.el, 1 + clamp((X + Y) / (G.q.fw + G.q.fh), 0, 1) * 58, draw || drawFbSprite);
    fbScreen(G, X, Y, up); e.sx = fbScr.x; e.sy = fbScr.y;
    e.id = id; e.variant = variant; e.frame = frame; e.ref = id ? getRefF(id, variant, frame) : null;
    FB.drawn++;
    return e;
  }
  function fbGeom(state, b, q) {
    const ax = clamp((b.tx | 0) + (b.w | 0) - 1, 0, W - 1), ay = clamp((b.ty | 0) + (b.h | 0) - 1, 0, HGT - 1);
    return { b: b, q: q, T: !!q.T, ax: ax, ay: ay, el: fin(state.tiles.elev[ay * W + ax], 0), kx: (q.x1 - q.x0) / FB_YD_U, ky: (q.y1 - q.y0) / FB_YD_V, tx0: fin(b.tx, 0), ty0: fin(b.ty, 0), sp: S() };
  }
  function drawFbLines(e, g) {   // line of scrimmage (blue) and the line to gain (yellow) across the turf, TV style
    const G = e.b; if (!G) return;
    g.save(); g.lineWidth = Math.max(1, Math.round(zoomNow * 1.5));
    for (let k = 0; k < 2; k++) {
      const u = k === 0 ? e.a : e.c; if (!Number.isFinite(u) || u < 0 || u > 100) continue;
      if (k === 1 && e.d === 0) continue;
      const X = G.q.x0 + (u + 10) * G.kx;
      fbScreen(G, X, G.q.y0, 0); const x0 = fbScr.x, y0 = fbScr.y; fbScreen(G, X, G.q.y1, 0);
      g.strokeStyle = k === 0 ? 'rgba(60,120,255,0.8)' : 'rgba(255,230,40,0.85)';
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(fbScr.x, fbScr.y); g.stroke(); drawCalls++;
    }
    g.restore();
  }
  function drawFbBall(e, g) { if (!e.ref) return; blit(g, e.ref, e.sx, e.sy, zoomNow / (e.ref.zoom || 1)); }
  // -- the crowd: the shader backdrop (render_fx's R.crowd) under fan sprites on the visible stand treads --
  const FB_ROWS1 = [[0, 0.8875, 3], [2, 0.4375, 8.5]];                                  // tier I far bleachers: [tread, Y, lift]
  /** stadium scale pass: the painted structure of a stadium (sprites_buildings.stadiumGeom): stands, fan rows, shader clip, rims, masts; null before the painter loads */
  function fbStadiumGeom(b) {
    const sp = mod('sprites'); if (!sp || typeof sp.stadiumGeom !== 'function') return null;
    try { const T = fin(b.h, 5) > fin(b.w, 6); return sp.stadiumGeom(clamp(fin(b.tier, 0) | 0, 1, 3), Math.max(1, fin(T ? b.h : b.w, 6)), Math.max(1, fin(T ? b.w : b.h, 5))); } catch (e) { return null; }   // field space (N8)
  }
  M.stadiumGeom = function (b) { return b ? fbStadiumGeom(b) : null; };
  function fbStandRows(tier) {
    if (tier <= 1) return { far: FB_ROWS1, farX: [1, 0], end: null, upper: null };
    const dh = tier === 3 ? 3 : 3.8, rows = [[0, 0.91, 3], [2, 0.55, 3 + 2 * dh], [4, 0.19, 3 + 4 * dh]];
    return { far: rows, farX: [0.1, 0.1], end: rows, upper: tier === 3 ? [[1, 0.3, 25.3]] : null };
  }
  function drawFbCrowd(e, g) {
    const G = e.b, state = root; if (!G || !state) return;
    const b = G.b, sp = G.sp, fill = e.a, rain = e.c === 1;
    const z = zoomNow;
    // 1. the shader (render_fx) on the bowl rect (stadium) or the bleachers decal (Bayou Field)
    if (typeof M.crowd === 'function') {
      let rect = null, pgClip = false;
      if (b.type === 'stadium') {
        const cat = (BSU.data && BSU.data.catalog) || {}; let box = null;
        try { box = typeof sp.buildingBox === 'function' ? sp.buildingBox(cat[b.type], (clamp(b.tier | 0, 0, 3) << SPR.TIER_SHIFT) >>> 0, z, b.rot) : null; } catch (err) { box = null; }
        const br = box && box.bowlRect; if (br) { const bs = z / (box.zoom || 1); rect = { x: e.sx + br.x * bs, y: e.sy + br.y * bs, w: br.w * bs, h: br.h * bs }; }
      } else if (G.q.big) { fbScreen(G, G.q.fw / 2, 0.45, 8); rect = { x: fbScr.x - 54 * z, y: fbScr.y - 30 * z, w: 108 * z, h: 60 * z }; pgClip = true; }
      else { fbScreen(G, G.q.fw / 2, 0.45, 0); rect = { x: fbScr.x - 24 * z, y: fbScr.y - 10 * z, w: 48 * z, h: 9 * z }; }
      if (rect) {
        g.save(); let full = false;
        const SG = b.type === 'stadium' ? fbStadiumGeom(b) : null;
        if (SG && SG.clip && SG.clip.length) {   // stadium scale pass: every tier clips the shader to the painted stands' lifted tread quads (the decks rise far above the old bowl ellipse)   // qa pass 3: tier I is two long stands with open ends — clip the shader to the stands' lifted treads (the bowl ellipse leaked onto the lawn past the stand ends)
          g.beginPath(); let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
          for (let s = 0; s < SG.clip.length; s++) { const pts = SG.clip[s]; for (let k = 0; k < 4; k++) { fbScreen(G, pts[k][0], pts[k][1], pts[k][2]); if (k === 0) g.moveTo(fbScr.x, fbScr.y); else g.lineTo(fbScr.x, fbScr.y); if (fbScr.x < bx0) bx0 = fbScr.x; if (fbScr.x > bx1) bx1 = fbScr.x; if (fbScr.y < by0) by0 = fbScr.y; if (fbScr.y > by1) by1 = fbScr.y; } g.closePath(); }
          g.clip(); if (bx1 > bx0 && by1 > by0) { rect = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 }; full = true; }   // the sheet covers the box round every painted stand
        } else if (pgClip && G.q.rows) {   // the full-size Bayou Field: the shader only on the stand's treads (the lifted quad from its front row to its back row)
          const R = G.q.rows, f0 = R[R.length - 1], b0 = R[0], pts = [[b0[0], b0[2] - 0.1, b0[3] + 3], [b0[1], b0[2] - 0.1, b0[3] + 3], [f0[1], f0[2] + 0.1, f0[3]], [f0[0], f0[2] + 0.1, f0[3]]];
          g.beginPath(); for (let k = 0; k < 4; k++) { fbScreen(G, pts[k][0], pts[k][1], pts[k][2]); if (k === 0) g.moveTo(fbScr.x, fbScr.y); else g.lineTo(fbScr.x, fbScr.y); } g.closePath(); g.clip();
        } else if (b.type === 'stadium') {   // the bowl ellipse covers the turf: keep the shader off the field quad
          g.beginPath(); g.rect(0, 0, vw, vh);
          const Q = G.q, pts = [[Q.x0, Q.y0], [Q.x1, Q.y0], [Q.x1, Q.y1], [Q.x0, Q.y1]];
          for (let k = 0; k < 4; k++) { fbScreen(G, pts[k][0], pts[k][1], 0); if (k === 0) g.moveTo(fbScr.x, fbScr.y); else g.lineTo(fbScr.x, fbScr.y); }
          g.closePath(); g.clip('evenodd');
        }
        try { M.crowd(g, rect, fill, frameNo, rain, { tier: b.type === 'stadium' ? clamp(b.tier | 0, 1, 3) : 0, night: typeof M.nightAmount === 'function' ? M.nightAmount(state) : 0, full: full }); } catch (err) { rerr('fb:crowd', err); }
        g.restore(); g.globalAlpha = 1;
      }
    }
    FB.crowdFrame = frameNo; M.fbCrowdFrame = frameNo;
    // 2. fans on the treads (1× cells: half size at 1×, full at 2×; none at 0.5×)
    if (z < 1 || typeof sp.fbFrame !== 'function') return;
    const zs = z * FB_SCALE, step = 0.4;   // S16: full-size fans, 0.4 tiles of bench each (they were half-size at 0.22)
    const sweep = frameNo - FB.waveAt < 150 ? (frameNo - FB.waveAt) / 150 : -1;
    const cheer = frameNo - FB.scoreAt < 90, up = FB.crowdUp > 0, opp = e.d | 0;
    let seat = 0;
    const row = function (rowIdx, X0, Y0, X1, Y1, lift, dir, t0, t1) {
      const len = Math.max(0.01, Math.abs(X1 - X0) + Math.abs(Y1 - Y0)), cnt = Math.max(1, Math.floor(len / step));
      for (let k = 0; k < cnt; k++) {
        seat++;
        const h = hash(seat, rowIdx + 11);
        if ((h % 100) >= fill * 100) continue;
        const f = (k + 0.5) / cnt, t = t0 + (t1 - t0) * f;
        const look = ((seat >> 3) % 7 === 3) ? opp : 0;
        let pose = 'seated', fr = 0;
        if (sweep >= 0 && Math.abs(t - sweep) < 0.1) { pose = 'wave'; fr = ((frameNo >> 2) + k) & 1; }
        else if (cheer) { pose = 'wave'; fr = ((frameNo >> 3) + k) & 1; }
        else if (up && ((h >> 7) & 3) !== 0) { pose = 'standing'; fr = ((frameNo >> 3) + k) & 1; }
        const id = 'fbfan:' + pose, v = (look & 63) | (((h >> 2) % 6) << 6) | (((h >> 5) & 7) << 9) | (((h >> 9) & 1) << 12);
        const ref = getRefF(id, v, sp.fbFrame(id, G.T ? (dir ^ 1) : dir, fr)); if (!ref || !ref.canvas) continue;   // (a transposed stand faces the other screen diagonal)
        fbScreen(G, X0 + (X1 - X0) * f, Y0 + (Y1 - Y0) * f, lift);
        const ks = zs / (ref.zoom || 1);   // H4: a master-2 fan cell draws at half its device size
        g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh, Math.round(fbScr.x + ref.ox * ks), Math.round(fbScr.y + ref.oy * ks), ref.sw * ks, ref.sh * ks); drawCalls++; FB.fans++;
      }
    };
    const fw = G.q.fw, fh = G.q.fh;
    if (b.type === 'stadium') {
      const SG = fbStadiumGeom(b);
      if (SG && SG.fanRows) { for (let r = 0; r < SG.fanRows.length; r++) { const w = SG.fanRows[r]; row(w.idx, w.X0, w.Y0, w.X1, w.Y1, w.lift, w.dir, w.t0, w.t1); } }   // stadium scale pass: the painted treads of every deck, back to front
      else {
        const SR = fbStandRows(clamp(b.tier | 0, 1, 3));
        if (SR.upper) for (let r = SR.upper.length - 1; r >= 0; r--) { const w = SR.upper[r]; row(30 + r, 0.1, w[1], fw - 0.1, w[1], w[2], 1, 0, 0.6); row(40 + r, w[1], fh - 0.5, w[1], 0.5, w[2], 0, 0.75, 1); }
        for (let r = SR.far.length - 1; r >= 0; r--) { const w = SR.far[r]; row(r, SR.farX[0], w[1], fw - SR.farX[0], w[1], w[2], 1, 0, 0.6); }
        if (SR.end) for (let r = SR.end.length - 1; r >= 0; r--) { const w = SR.end[r]; row(10 + r, w[1], fh - 1, w[1], 1, w[2], 0, 0.75, 1); }
      }
    } else if (G.q.rows) { for (let r = 0; r < G.q.rows.length; r++) { const w = G.q.rows[r]; row(r, w[0], w[2], w[1], w[2], w[3], 1, 0, 1); } }   // sprites.practiceGeom: back to front
    else row(0, fw / 2 - 0.72, 0.45, fw / 2 + 0.72, 0.45, 6, 1, 0, 1);
  }
  // -- players, ball, officials, sideline ------------------------------------------------------
  const FB_RUNNING = { carry: 1, block: 1, route: 1, cover: 1, rush: 1, pursue: 1, return: 1, dropback: 1 };
  function fbPlayers(G, state, lv, dr) {
    const sp = G.sp, P = lv ? lv.players : dr.players, n = Math.min(P.length, 22);
    const tick = fin(state.tick, 0);
    const a = lv ? lv.anim : null, t = fin(lv ? lv.frac : dr.frac, 0), ph = lv ? lv.phase : 'drill';
    const type = a ? String(a.type) : '', res = a ? String(a.res) : '', poss = lv ? (a ? a.poss : lv.possession) : 0, dir = poss === 0 ? 1 : -1;
    const liveNow = ph === 'live' || ph === 'snap' || ph === 'drill';
    const t0 = a ? a.t0 : -1, newPlay = t0 !== FB.playT0;
    if (newPlay) { FB.playT0 = t0; for (let i = 0; i < 22; i++) FB.face[i] = -1; }
    if (tick !== FB.tickSeen) {
      FB.tickSeen = tick; FB.px.set(FB.cx); FB.py.set(FB.cy); FB.bpx = FB.bcx; FB.bpy = FB.bcy;
      for (let i = 0; i < n; i++) { const p = P[i]; FB.cx[i] = fin(p.x, 50); FB.cy[i] = fin(p.y, 0); if (FB.team[i] !== (p.team | 0) || FB.n !== n) { FB.px[i] = FB.cx[i]; FB.py[i] = FB.cy[i]; } FB.team[i] = p.team | 0; }
      FB.n = n;
      const bl = lv ? lv.ball : dr.ball; FB.bcx = fin(bl && bl.x, 50); FB.bcy = fin(bl && bl.y, 0);
      if (!liveNow || Math.abs(FB.bcx - FB.bpx) > 15) { FB.bpx = FB.bcx; FB.bpy = FB.bcy; }
      if (newPlay && lv && (lv.mode === 'montage' || lv.cut)) { FB.px.set(FB.cx); FB.py.set(FB.cy); FB.bpx = FB.bcx; FB.bpy = FB.bcy; }   // montage pass: a cut jumps the whole formation across the field — no smear
    }
    if (ph === 'huddle' || ph === 'decision') { if (FB.huddleAt < 0) FB.huddleAt = frameNo; } else FB.huddleAt = -1;
    const huddleAge = FB.huddleAt >= 0 ? frameNo - FB.huddleAt : 0;
    const homeLook = sp.fbLook('home'), awayLook = lv ? sp.fbLook(lv.opp) : homeLook;
    // who has the ball / who is the target / returner / the nearest defender to the carrier
    let carrier = -1, target = -1, qb = -1, returner = -1;
    for (let i = 0; i < n; i++) { const p = P[i]; if (p.state === 'carry' && carrier < 0) carrier = i; if ((p.team | 0) === poss) { if (p.role === 'QB' && qb < 0) qb = i; if (target < 0 && p.role === 'WR') target = i; } else if (p.state === 'return' && returner < 0) returner = i; }
    const isPass = type === 'pass' || type === 'int', isRun = type === 'run' || type === 'two' || type === 'kneel', isKick = type === 'punt' || type === 'fg' || type === 'xp';
    let holder = -1, flight = -1, loose = false;
    if (liveNow && a) {
      if (isRun) holder = t < 0.15 ? qb : (carrier >= 0 ? carrier : qb);
      else if (type === 'sack') holder = qb;
      else if (isPass) {
        if (t < 0.45) holder = qb; else if (t < 0.75) flight = (t - 0.45) / 0.3;
        else if (res === 'inc') loose = true;
        else if (type === 'int') { let best = -1, bd = 1e9; for (let i = 0; i < n; i++) { const p = P[i]; if ((p.team | 0) === poss) continue; const dx = FB.cx[i] - FB.bcx, dy = FB.cy[i] - FB.bcy, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } } holder = best; }
        else holder = carrier >= 0 ? carrier : target;
      }
      else if (isKick) { if (t >= 0.2 && t < 0.8) flight = (t - 0.2) / 0.6; else if (t >= 0.8) { if (type === 'punt') holder = returner; else loose = true; } }
      else if (type === 'kickoff') { if (t >= 0.1 && t < 0.7) flight = (t - 0.1) / 0.6; else if (t >= 0.7) holder = returner; }
    } else if (ph === 'drill') holder = -1;
    const endNow = lv && a && (liveNow ? t >= 0.9 : ((ph === 'huddle' || ph === 'decision') && huddleAge <= 30));
    const downed = !!endNow && (type === 'punt' ? res !== 'touchback' : (!isKick && !(res === 'td' || res === 'touchback' || res === 'inc' || res === 'safety')));
    const victim = endNow ? (type === 'sack' ? qb : holder) : -1;
    let tackler = -1;
    if (downed && victim >= 0) { let bd = 1e9; for (let i = 0; i < n; i++) { const p = P[i]; if ((p.team | 0) === (P[victim].team | 0)) continue; const dx = FB.cx[i] - FB.cx[victim], dy = FB.cy[i] - FB.cy[victim], d = dx * dx + dy * dy; if (d < bd) { bd = d; tackler = i; } } }
    const fdir = G.T ? function (a, c) { return sp.fbDir(c, a); } : function (a, c) { return sp.fbDir(a, c); };   // campus life pass (N8): a field-space heading → the sprite's facing (transposed on a rotated field)
    const faceLos = function (own) { return fdir((own ? dir : -dir) * G.kx, 0); };
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    const spreadLos = a ? fin(a.los, fin(lv.spot, 50)) : (lv ? fin(lv.spot, 50) : fin(dr.los, 50));
    for (let i = 0; i < n; i++) {
      const p = P[i];
      if (ph === 'halftime') break;
      const x = FB.px[i] + (FB.cx[i] - FB.px[i]) * alphaNow, y = FB.py[i] + (FB.cy[i] - FB.py[i]) * alphaNow;
      const dx = FB.cx[i] - FB.px[i], dy = FB.cy[i] - FB.py[i], moving = dx * dx + dy * dy > 0.0025;
      if (moving) FB.face[i] = fdir(dx * G.kx, dy * G.ky);
      const own = (p.team | 0) === poss, st = String(p.state);
      let face = FB.face[i] >= 0 ? FB.face[i] : faceLos(own);
      let pose = 'stance', f = 0, carry = holder === i;
      if (ph === 'final') { const won = lv.score && lv.score[0] > lv.score[1]; pose = won === ((p.team | 0) === 0) ? 'celebrate' : 'huddle'; f = (frameNo >> 3) & 1; }
      else if (ph === 'pregame') pose = 'stance';
      else if (!liveNow && !endNow) { pose = 'huddle'; face = fdir((fin(lv.spot, 50) - x) * G.kx, (0 - y) * G.ky); }
      else {
        if (FB_RUNNING[st]) pose = (moving || liveNow && t < 0.9) ? 'run' : 'stance';
        if (st === 'handoff') { pose = t < 0.3 ? 'run' : 'stance'; if (t >= 0.3 && carrier >= 0) face = fdir((FB.cx[carrier] - x) * G.kx, (FB.cy[carrier] - y) * G.ky); }
        else if (st === 'dropback') { if (t >= 0.35) { pose = 'throw'; f = 0; face = faceLos(true); } }
        else if (st === 'throw') { if (t < 0.6) { pose = 'throw'; f = 1; } else pose = 'stance'; face = faceLos(true); }
        else if (st === 'sacked') { pose = t < 0.7 ? 'run' : 'tackled'; }
        else if (st === 'kick') { pose = 'throw'; f = t < 0.1 ? 0 : 1; face = faceLos(true); }
        else if (st === 'watch' || st === 'set') pose = 'stance';
        if (isPass && i === target && t >= 0.6 && t < 0.8) { pose = 'catch'; f = (t >= 0.72 && res !== 'inc' && type !== 'int') ? 1 : 0; face = faceLos(false); carry = false; }
        if (type === 'int' && i === holder && t < 0.85) { pose = 'catch'; f = 1; carry = false; }
        if (endNow) {
          if (res === 'td' || (type === 'fg' || type === 'xp') && res === 'good') { if (own) { pose = 'celebrate'; f = ((frameNo >> 3) + i) & 1; carry = false; } else pose = 'stance'; }
          else if (downed && i === victim) { pose = 'tackled'; f = 0; carry = false; }
          else if (downed && i === tackler) { pose = 'tackle'; f = liveNow && t < 0.95 ? 0 : 1; face = fdir((FB.cx[victim] - x) * G.kx, (FB.cy[victim] - y) * G.ky); }
          else if (!liveNow) { pose = 'huddle'; }
          else if (pose === 'run') pose = 'stance';
        }
      }
      if (pose === 'run') f = ((frameNo + i * 5) >> 2) % 6;
      const look = (p.team | 0) === 0 ? homeLook : awayLook;
      const variant = sp.fbVariant(look, p.pos, 0, carry ? 1 : 0);
      const id = 'fbplayer:' + pose;
      const sx = fbSpread(x, y, spreadLos);   // S16: full-size figures, the formation spread for the eye
      const e = fbPush(G, 'fbplayer', id, variant, sp.fbFrame(id, face, f), sx.u, FB_YD_V / 2 + sx.y, 0, drawFbPlayer);
      e.a = i; FB.players++;
      const X = G.q.x0 + (sx.u + 10) * G.kx, Y = G.q.y0 + (FB_YD_V / 2 + sx.y) * G.ky;
      if (X < minX) minX = X; if (X > maxX) maxX = X; if (Y < minY) minY = Y; if (Y > maxY) maxY = Y;
    }
    if (FB.players) { FB.minX = minX; FB.maxX = maxX; FB.minY = minY; FB.maxY = maxY; }
    // the ball: on the ground at the spot, in the carrier's arm (baked), or in flight on a parabola
    if (holder < 0 && ph !== 'halftime' && ph !== 'final' && typeof sp.fbFrame === 'function') {
      let bx, by, bz = 0, spin = 1, axis = 0;
      if (liveNow || ph === 'drill') { bx = FB.bpx + (FB.bcx - FB.bpx) * alphaNow; by = FB.bpy + (FB.bcy - FB.bpy) * alphaNow; }
      else { bx = fin(lv.spot, 50); by = 0; }
      if (flight >= 0) {
        const H = type === 'kickoff' ? 60 : type === 'punt' ? 52 : isKick ? 34 : clamp(10 + Math.abs(fin(a.yds, 0)) * 0.9, 10, 40);
        bz = 4 * H * flight * (1 - flight) + (isKick && type !== 'punt' ? 14 * flight : 0);
        spin = (frameNo >> 1) & 3; axis = dir > 0 ? 7 : 1;
      } else if (loose) spin = 2;
      const sb = fbSpread(bx, by, spreadLos);
      const e = fbPush(G, 'fbball', 'fbball', axis, spin, sb.u, FB_YD_V / 2 + sb.y, bz, drawFbBall); e.a = bz;
    }
    if (!lv) return;
    // the referee trails the ball; signals a score
    const losU = a ? fin(a.los, lv.spot) : fin(lv.spot, 50);
    const refTarget = clamp((liveNow ? FB.bcx : losU) - dir * 7, -8, 108);
    FB.refU += (refTarget - FB.refU) * 0.12; FB.refV = FB_YD_V / 2 - 10;
    if (ph !== 'halftime') {
      const sig = frameNo - FB.sigAt < 60;
      const rf = fdir((FB.bcx - FB.refU) * G.kx, (FB.bcy + FB_YD_V / 2 - FB.refV) * G.ky);
      fbPush(G, 'fbref', 'fbref', 2, sp.fbFrame('fbref', rf, sig ? 1 : 0), FB.refU, FB.refV, 0, drawFbSprite);
    }
    // the chain crew and the down marker on the home sideline (slide to the spot and the line to gain)
    const scrim = ph !== 'halftime' && ph !== 'final' && (a ? (type !== 'kickoff' && type !== 'xp' && type !== 'two') : true);
    if (scrim) {
      const gain = losU + dir * clamp(fin(lv.distance, 10), 0, 99);
      FB.crewU += (losU - FB.crewU) * 0.1; FB.gainU += (gain - FB.gainU) * 0.1;
      if (Math.abs(losU - FB.crewU) > 40) FB.crewU = losU; if (Math.abs(gain - FB.gainU) > 40) FB.gainU = gain;
      fbPush(G, 'fbcrew', 'fbdown', clamp(fin(lv.down, 1) | 0, 1, 4), 0, FB.crewU, 0.7, 0, drawFbSprite);
      fbPush(G, 'fbcrew', 'fbcrew', 3, sp.fbFrame('fbcrew', 1, 0), FB.crewU - 3, 0.9, 0, drawFbSprite);
      if (FB.gainU >= 0 && FB.gainU <= 100) {
        fbPush(G, 'fbcrew', 'fbstick', 0, 0, FB.gainU, 0.7, 0, drawFbSprite);
        fbPush(G, 'fbcrew', 'fbcrew', 12, sp.fbFrame('fbcrew', 1, 0), FB.gainU + 3, 0.9, 0, drawFbSprite);
      }
      const le = fbPush(G, 'fbline', null, 0, 0, losU, 0, 0, drawFbLines); le.b = G; le.a = losU; le.c = gain; le.d = (gain >= 0 && gain <= 100 && fin(lv.distance, 10) < 99) ? 1 : 0;
      le.key = sortKey(G.ax, G.ay, G.el, 0.5); keys[count - 1] = le.key;   // on the turf, under everyone
    }
    // cheerleaders (routine; jump on a home score), staff with headsets, Roux at the bench, the band at halftime
    const scored = frameNo - FB.scoreAt < 90, keyed = frameNo - FB.keyAt < 40;
    for (let k = 0; k < 6; k++) {
      const f = scored ? (((frameNo >> 3) + k) & 1 ? 3 : 0) : (ph === 'halftime' ? (((frameNo >> 3) + k) & 3) : (((frameNo >> 5) + k) & 3));
      fbPush(G, 'fbcheer', 'fbcheer', (k % 6) | (((k + 1) & 7) << 3), sp.fbFrame('fbcheer', 1, f), 6 + 8 * k, 1.4, 0, drawFbSprite);   // (full-size figures: 8 yd apart along the home sideline, then the staff, then Roux)
    }
    for (let k = 0; k < 3; k++) fbPush(G, 'fbstaff', 'fbstaff', k | ((k + 2) % 6) << 2 | ((k * 3) & 7) << 5, sp.fbFrame('fbstaff', 2, keyed || scored ? ((frameNo >> 3) + k) & 1 : 0), 58 + 8 * k, 1.6, 0, drawFbSprite);
    const rouxF = scored ? 2 : ((frameNo % 240) < 50 ? 1 : 0);
    fbPush(G, 'fbroux', 'fbroux', 0, sp.fbFrame('fbroux', 2, rouxF), 86, 1.7, 0, drawFbSprite);
    if (ph === 'halftime') {
      for (let k = 0; k < 24; k++) {
        const th = Math.PI * 2 * k / 24 + frameNo * 0.012;
        const u = 50 + 40 * Math.sin(th), v = FB_YD_V / 2 + 19 * Math.sin(3 * th);
        const bd = fdir(40 * Math.cos(th) * G.kx, 57 * Math.cos(3 * th) * G.ky);
        fbPush(G, 'fbband', 'fbband', (k % 3) | (((k * 5) % 6) << 2) | ((k & 7) << 5), sp.fbFrame('fbband', bd, ((frameNo >> 3) + k) & 1), u, v, 0, drawFbSprite);
      }
    }
  }
  /** one (look, role) sheet pair per frame after kickoff so the first plays do not hitch */
  function fbWarmStep(G, lv) {
    const sp = G.sp; if (typeof sp.fbWarm !== 'function') return;
    const z = 1;   // field entities use the 1x atlas at every zoom
    if (FB.warmZoom !== z) { FB.warmZoom = z; FB.warm = 0; }
    if (FB.warm >= 10) return;
    const k = FB.warm++, look = k < 5 ? 'home' : lv.opp, role = k % 5;
    try { sp.fbWarm(look, z, role); } catch (e) { FB.warm = 10; }
  }
  function footballPass(state) {
    FB.drawn = 0; FB.players = 0; FB.fans = 0;
    FB.glintA = 0; try { const gm = state.sports && state.sports.game; if (gm && gm.night && !(state.ui && state.ui.perfMode) && typeof M.nightAmount === 'function') FB.glintA = M.nightAmount(state); } catch (e) { FB.glintA = 0; }   // H7: the helmet glint
    if (FB.crowdUp > 0) FB.crowdUp--;
    const lv = FB.live, dr = FB.drill, b = FB.venue;
    if ((!lv && !dr) || !b) return;
    const q = M.fieldQuad(b); if (!q) return;
    const G = fbGeom(state, b, q);
    if (!inView(G.ax, G.ay, 8) || !G.sp || typeof G.sp.fbVariant !== 'function') return;
    if (lv) {
      if (FB.game !== state.sports.game) { FB.game = state.sports.game; FB.warm = 0; FB.crewU = fin(lv.spot, 50); FB.gainU = FB.crewU + 10; FB.refU = FB.crewU; FB.mtN = -1; FB.mtHit = -1; }
      fbWarmStep(G, lv);
      if (lv.mode === 'montage') {   // montage pass: no game:play events reach the crowd during a montage — the reel's cues come from the live state (a score's wave rides game:score through fbNotify)
        const a = lv.anim, n = a ? fin(a.n, -1) : -1;
        if (lv.phase === 'final') { if (FB.mtN !== -2) { FB.mtN = -2; FB.crowdUp = Math.max(FB.crowdUp, 200); } }
        else if (n !== FB.mtN) { FB.mtN = n; FB.mtHit = -1; if (n >= 0) FB.crowdUp = Math.max(FB.crowdUp, 90); }
        if (a && n >= 0 && fin(lv.frac, 0) >= 0.8 && FB.mtHit !== n && (String(a.type) === 'sack' || String(a.res) === 'fumble' || String(a.res) === 'int')) { FB.mtHit = n; FB.hitAt = frameNo; }
      }
      if (lv.home && (b.type === 'stadium' || fin(b.tier, 0) >= 1)) {   // a bare Practice Field (the first Spring Game) has no stands to fill
        const seats = Math.max(1, fin(mod('sports') && mod('sports').venueSeats ? mod('sports').venueSeats(state) : 0, 0) || 15000);
        const e = push('fbcrowd', G.ax, G.ay, G.el, 0.4, drawFbCrowd); tileScreen(e);
        e.b = G; e.a = clamp(fin(state.sports.game && state.sports.game.attendance, 0) / seats, 0, 1); e.c = fin(state.weather && state.weather.rainRate, 0) > 0.05 ? 1 : 0; e.d = G.sp.fbLook(lv.opp) | 0;
        FB.drawn++;
      }
    }
    fbPlayers(G, state, lv, dr);
  }
  let lawnLay = null;
  function entityPass(state, g) {
    count = 0; agentsDrawn = 0; particlesDrawn = 0; teeBakes = 0; hbDraw.length = 0;
    lawnLay = lawnAny ? lawnLayoutOf(state) : null;
    if (wallsDirty || !wallSeen) wallsScan(state);
    wallsPushed = 0;
    const sp = S(), t = state.tiles, elev = t.elev;
    const bl = mod('buildings'), wl = mod('wildlife'), cat = (BSU.data && BSU.data.catalog) || {};
    const marks = stormMarksOf(state);   // hurricane pass: at-risk markers while a storm is inbound
    // buildings
    const B = state.buildings;
    if (Array.isArray(B)) {
      for (let k = 0; k < B.length; k++) {
        const b = B[k]; if (!b) continue;
        if (lawnAny && b.type === 'quad' && fin(b.built, 1) >= 1 && !b.ruin) continue;   // campus life pass (N26): a finished Quad Lawn is ground (the chunk layer), its oak a tree (below)
        const ax = (b.tx | 0) + (b.w | 0) - 1, ay = (b.ty | 0) + (b.h | 0) - 1;
        if (ax < 0 || ay < 0 || ax >= W || ay >= HGT) continue;
        if (!inView(ax, ay, b.type === 'stadium' ? 18 : 6)) continue;   // stadium scale pass: the bowl's decks and masts reach ~300 px above the anchor (18 tile rows), so it stays drawn when only its top is on screen
        let eff = 1; try { if (bl && typeof bl.effective === 'function') eff = fin(bl.effective(state, b.id), 1); } catch (err) { eff = 1; }
        const row = cat[b.type];
        const ci = { phase: info.phase, day: info.day, effective: eff, wind: info.wind, barrierClosed: info.barrierClosed, toppleIds: info.toppleIds, frontLeft: !!(row && row.pathAdjacency) && frontLeftOf(t, b) };
        const v = M.variantOf(b, ci), fr = M.frameOf(b, v, ci);
        const e = push('building', ax, ay, fin(elev[ay * W + ax], 0), 0, drawBuilding);
        e.b = b; e.id = b.rot ? b.type + ':r' : b.type; e.variant = v; e.frame = fr;
        if (wallsAny) wallsInFrontOf(t, b, e.key);   // (e stays valid: the pool hands out one object per entry)
        if (b.type === 'tiger_habitat' && !(v & (SPR.SCAFFOLD | SPR.RUIN))) { hbDraw.push(b, v, fin(elev[ay * W + ax], 0)); }   // habitat pass: Roux, the foreground layer and the plaza's sort key
        let tr = null;
        if (M.teesEnabled !== false && row && row.pathAdjacency && !(v & (SPR.SCAFFOLD | SPR.RUIN))) { try { tr = teeRef(state, b, row, e.id, v, fr); } catch (err) { rerr('tee:ref', err); tr = null; } }
        e.ref = tr || getRef(e.id, v, fr);
        let icons = 0;
        if (fin(b.built, 1) >= 1 && !b.ruin && row) { if (row.needsPower && b.powered === false) icons |= 1; if (row.needsWater && b.watered === false) icons |= 2; if (b.noAccess === true) icons |= 4; }
        e.c = icons; e.d = marks ? (marks.get(b.id) | 0) : 0;
        tileScreen(e);
        if (b.data && Number.isFinite(b.data.dumpsterTile) && b.data.dumpsterTile >= 0 && b.data.dumpsterTile < N) {
          const di = b.data.dumpsterTile | 0, dx = (di % W), dy = ((di / W) | 0);
          if (inView(dx, dy, 1)) { const d = push('decal', dx, dy, fin(elev[di], 0), 2, drawSprite); d.ref = getRef('decal:dumpster', 0, 0); d.id = 'decal:dumpster'; tileScreen(d); }
        }
      }
    }
    // trees
    const veg = state.veg;
    if (Array.isArray(veg)) {
      for (let k = 0; k < veg.length; k++) {
        const v = veg[k]; if (!v || !v.type) continue;
        const tx = v.tx | 0, ty = v.ty | 0;
        if (!BSU.inBounds(tx, ty) || !inView(tx, ty, 4)) continue;
        const stage = clamp(fin(v.stage, 0) | 0, 0, 2), hv = hash(tx, ty), ti = ty * W + tx;
        const wet = v.type === 'cypress' && (t.type[ti] <= T.MARSH || fin(t.depth[ti], 0) > 0.05);   // art pass B2: a waterline base on marsh / water
        const variant = sp.treeVariant(stage, info.autumn && v.type === 'cypress', info.bloom && v.type === 'azalea', hv & 3, wet, (hv >> 2) & 3);   // bits 4–5: one of four silhouettes per tile; H3: bits 7–8 a layout jitter (hv >> 2), so a stand of one silhouette is not a stamp
        if (wallsAny && t.crest[ti] === 0) wallsInFront(t, tx, ty, fin(elev[ti], 0));
        const e = push('tree', tx, ty, fin(elev[ti], 0), 1, drawTree);
        e.id = v.type; e.variant = stage; e.a = hv; e.ref = getRef(v.type, variant, 0);
        tileScreen(e);
      }
    }
    // campus life pass (N26): every Quad Lawn's Live Oak, a tree like any other (students on the lawn sort in front of it or behind it)
    if (lawnAny && lawnLay) {
      const oaks = lawnLay.oaks, dayNow = fin(info.day, 0);
      for (let k = 0; k < oaks.length; k++) {
        const o = oaks[k], tx = o.tx, ty = o.ty; if (!inView(tx, ty, 4)) continue;
        const qb = B[o.id], stage = qb && dayNow - fin(qb.builtDay, dayNow) >= 120 ? 2 : 1, hv = hash(tx, ty), ti = ty * W + tx;
        const e = push('tree', tx, ty, fin(elev[ti], 0), 1, drawTree);
        e.id = 'oak'; e.variant = stage; e.a = hv; e.ref = getRef('oak', sp.treeVariant(stage, false, false, hv & 3, false, (hv >> 2) & 3), 0);
        tileScreen(e);
      }
    }
    // agents (interpolated; GONE / inside / aboard skipped)
    const A = state.agents;
    if (Array.isArray(A)) {
      const f = Math.floor(frameNo / C.agentAnimDiv);
      for (let k = 0; k < A.length; k++) {
        const a = A[k]; if (!a || a.state === 'GONE' || a.inside || a.aboard) continue;
        if (!inView(clamp(Math.floor(fin(a.tx, 0)), 0, W - 1), clamp(Math.floor(fin(a.ty, 0)), 0, HGT - 1), 2)) continue;   // off screen: nothing to pose or draw
        poseAgent(a, state);
        const anim = typeof a.anim === 'string' ? a.anim : 'idle';
        const id = typeof sp.agentId === 'function' ? sp.agentId(anim, a, atlasZoom) : 'agent';   // hud + zoom pass: the sheet family follows the master zoom (0.65 / 0.8 draw the 1× sheets scaled, not the far two-pose ones)
        // art pass B4: 8 facings, per-agent phase, cycle rate by speed, idle fidgets and the 0.5× two-pose rule live in sprites_entities.agentFrame (agent, zoom and frame counter passed)
        const fr = typeof sp.agentFrame === 'function' ? sp.agentFrame(anim, a.dir | 0, f, a, atlasZoom, frameNo) : ((a.dir | 0) * 4 + ((atlasZoom < 1 ? f & 2 : f) & 3));
        const e = pushMover('agent', a, id, fin(a.look, 0) | 0, fr, groundElev, state, true);
        if (e) {
          e.c = a.state === 'FLEE' ? 1 : 0; e.b = a; agentsDrawn++;
          if (FB.live && fbRing(FB.venue, poseX, poseY)) e.draw = drawAgentHalf;   // qa pass 4: the tailgate ring at the field's scale during a game
          if (hbDraw.length) { const ow = t.owner[clamp(Math.floor(poseY), 0, HGT - 1) * W + clamp(Math.floor(poseX), 0, W - 1)]; if (ow >= 0) { const hk = habitatKeyOf(ow); if (hk > 0) { e.key = hk; keys[count - 1] = hk; } } }   // habitat pass: a student on the plaza stands in front of the glass
        }
        if (a.state === 'FLEE' && a.fleeGator >= 0) fleeStamp[a.fleeGator & 63] = frameNo;
      }
    }
    // gators (+ Le Grand)
    const G = state.gators;
    if (Array.isArray(G)) {
      for (let k = 0; k < G.length; k++) {
        const ga = G[k]; if (!ga) continue;
        const variant = ga.size === 'legend' || ga.legend ? 2 : (ga.size === 'big' ? 1 : 0);
        const fr = typeof sp.gatorFrame === 'function' ? sp.gatorFrame(ga.state, frameNo >> 3, ga, fleeStamp[fin(ga.id, 0) & 63] === frameNo) : 0;
        const e = pushMover('gator', ga, 'gator', variant, fr, surfaceAtTile, state); if (e) e.b = ga;
      }
    }
    const lg = state.wildlife && state.wildlife.leGrand;
    if (lg && Number.isFinite(lg.tx) && Number.isFinite(lg.ty) && !(Array.isArray(G) && G.indexOf(lg) >= 0)) { const e = pushMover('gator', lg, 'gator', 2, typeof sp.gatorFrame === 'function' ? sp.gatorFrame(lg.state || 'SUN', frameNo >> 3, lg, fleeStamp[fin(lg.id, 0) & 63] === frameNo) : 0, surfaceAtTile, state); if (e) e.b = lg; }
    // officers
    const O = state.wildlife && state.wildlife.officers;
    if (Array.isArray(O)) {
      for (let k = 0; k < O.length; k++) {
        const o = O[k]; if (!o) continue;
        const wr = o.state === 'WRANGLE';
        pushMover('officer', o, wr ? 'officer:wrangle' : 'officer', 0, typeof sp.officerFrame === 'function' ? sp.officerFrame(o, frameNo, wr) : (wr ? ((frameNo >> 3) & 1) : ((o.dir | 0) * 4 + ((frameNo >> 3) & 3))), groundElev, state);
      }
    }
    // vehicles
    const V = state.vehicles;
    if (Array.isArray(V)) {
      for (let k = 0; k < V.length; k++) {
        const v = V[k]; if (!v) continue;
        const id = VEH_ID[v.kind] || 'pirogue';
        const fr = typeof sp.vehicleFrame === 'function' ? sp.vehicleFrame(id, v, frameNo) : (id === 'officer' ? ((v.dir | 0) * 4 + ((frameNo >> 3) & 3)) : ((frameNo >> 3) & 1));
        pushMover('vehicle', v, id, 0, fr, WATER_VEH[v.kind] ? surfaceAtTile : groundElev, state);
      }
    }
    // Roux, critters, egrets
    try {
      if (wl && typeof wl.roux === 'function') { const r = wl.roux(state); if (r && Number.isFinite(r.tx)) pushMover('roux', r, 'roux', 0, typeof sp.rouxFrame === 'function' ? sp.rouxFrame(r, frameNo) : (r.state === 'YAWN' ? 2 : ((frameNo >> 3) & 1)), groundElev, state); }
      habitatRoux(state, sp);
      if (wl && typeof wl.critters === 'function') {
        const cr = wl.critters(state);
        for (let k = 0; k < cr.length; k++) { const c = cr[k]; if (!c || !c.kind) continue; const e = pushMover('critter', c, c.kind, 0, critFrame(sp, c, k), c.kind === 'pelican' ? surfaceAtTile : groundElev, state); if (e && c.kind === 'spoonbill') { e.elev += 4; e.key = sortKey(e.ax, e.ay, e.elev, 2); keys[count - 1] = e.key; moverScreen(e); } }
      }
      if (wl && typeof wl.birds === 'function') {
        const bd = wl.birds(state), n = Math.min(24, bd ? (bd.egrets | 0) : 0);
        if (n > 0) {
          if (!birdTiles || frameNo - birdTilesFrame > 120) {
            birdTiles = []; birdTilesFrame = frameNo;
            for (let i = 0; i < N; i++) if (t.type[i] === T.POND || (t.flags[i] & FLAG.PRESERVE)) birdTiles.push(i);
          }
          for (let k = 0; k < n && birdTiles.length; k++) {
            const i = birdTiles[hash(k, 977) % birdTiles.length], tx = (i % W), ty = ((i / W) | 0);
            if (!inView(tx, ty, 1)) continue;
            const e = push('bird', tx + (hash(k, 5) % 60) / 100 - 0.3, ty + (hash(k, 9) % 60) / 100 - 0.3, fin(elev[i], 0), 2, drawSprite);
            e.ref = getRefE('egret', 0, typeof sp.birdFrame === 'function' ? sp.birdFrame('egret', k, frameNo) : (((frameNo >> 5) + k) & 1)); e.id = 'egret'; tileScreen(e);
          }
        }
      }
    } catch (err) { rerr('entities:wildlife', err); }
    // progress-driven set dressing (parade, bonfires) and game-day tailgate
    try {
      const pg = mod('progress');
      if (pg && typeof pg.parade === 'function') {
        const pd = pg.parade(state);
        if (pd) {
          const groups = [['floats', 'float'], ['band', 'band'], ['krewe', 'krewe']];
          for (let gi = 0; gi < groups.length; gi++) {
            const arr = pd[groups[gi][0]]; if (!Array.isArray(arr)) continue;
            for (let k = 0; k < arr.length; k++) { const p = arr[k]; if (!p || !Number.isFinite(p.tx)) continue; pushMover('parade', p, groups[gi][1], gi ? (k * 37) & 255 : k & 3, typeof sp.paradeFrame === 'function' ? sp.paradeFrame(groups[gi][1], frameNo) : ((frameNo >> 3) & 3), groundElev, state); }
          }
        }
      }
      if (pg && typeof pg.bonfires === 'function') {
        const bf = pg.bonfires(state);
        if (Array.isArray(bf)) for (let k = 0; k < bf.length; k++) { const i = bf[k] | 0; if (i < 0 || i >= N) continue; const tx = (i % W), ty = ((i / W) | 0); if (!inView(tx, ty, 1)) continue; const e = push('bonfire', tx, ty, fin(elev[i], 0), 2, drawSprite); e.ref = getRef('bonfire', 0, (frameNo >> 2) % 3); e.id = 'bonfire'; tileScreen(e); }
      }
      const game = state.sports && state.sports.game;
      if (game && bl && typeof bl.list === 'function') {
        const venue = bl.list(state, state.sports.venue || 'stadium')[0] || bl.list(state, 'practice_field')[0];
        if (venue) {
          const edge = BSU.edgeTiles(venue.tx, venue.ty, venue.w, venue.h);
          const kinds = ['tent', 'tent', 'smoker', 'tent', 'cornhole', 'tent', 'tent', 'smoker', 'tent'];
          for (let k = 0; k < kinds.length && edge.length; k++) {
            const i = edge[hash(k, venue.id + 1) % edge.length], tx = (i % W), ty = ((i / W) | 0);
            if (!inView(tx, ty, 1)) continue;
            const e = push('tailgate', tx, ty, fin(elev[i], 0), 2, FB.live ? drawFbSprite : drawSprite); e.ref = getRef(kinds[k], k & 3, (frameNo >> 3) & 1); e.id = kinds[k]; tileScreen(e);   // qa pass 4: tents and smokers at the field's scale during a game
          }
        }
      }
      const wx = mod('weather');
      if (wx && typeof wx.heat === 'function' && bl && typeof bl.list === 'function') {
        const h = wx.heat(state);
        if (h && h.wave) { const u = bl.list(state, 'union')[0]; if (u) { const tx = u.tx + u.w, ty = u.ty + u.h - 1; if (BSU.inBounds(tx, ty) && inView(tx, ty, 1)) { const e = push('snoball', tx, ty, fin(elev[ty * W + tx], 0), 2, drawSprite); e.ref = getRef('snoball', 0, (frameNo >> 4) & 1); e.id = 'snoball'; tileScreen(e); } } }
      }
    } catch (err) { rerr('entities:dressing', err); }
    // football pass F: players, ball, officials, sideline, stands (sorted right after the venue sprite)
    try { footballPass(state); } catch (err) { rerr('entities:football', err); }
    // in-world particles (D50): the only hook through which render_fx's pool reaches the sorted pass
    try { if (M.particles && typeof M.particles.forEachWorld === 'function') M.particles.forEachWorld(particleCb); } catch (err) { rerr('entities:particles', err); }
    // design pass: ground shadows under everything, then sort + draw
    // art pass B5: render_fx's ground layer (puddles, tree contact AO, ground splashes) goes under the shadows and every entity
    try { if (typeof M.groundFx === 'function') M.groundFx(state, g, pool, count, info); } catch (err) { rerr('entities:groundfx', err); g.globalAlpha = 1; }
    try { shadowPass(g); } catch (err) { rerr('entities:shadows', err); g.globalAlpha = 1; }
    sortList();
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    const fxAfter = typeof M.entityFx === 'function' ? M.entityFx : null;   // art pass B5: contact AO and apron splashes drawn right after a building's own sprite (the apron is part of the sprite)
    for (let k = 0; k < count; k++) { const e = list[k]; try { e.draw(e, g, view, alphaNow); if (fxAfter !== null && e.kind === 'building') fxAfter(e, g); } catch (err) { rerr('entities:draw:' + e.kind, err); } }
  }

  // ---------------------------------------------------------------------------
  // Built-in passes (replaced by render_fx.js registering the same names)
  // ---------------------------------------------------------------------------
  const TINT_BY_PHASE = ['dawn', null, 'golden', 'dusk', 'night'];
  function builtinTint(state, g) {
    const ph = info.phase, t = clamp(fin(state.sky && state.sky.t, 0), 0, 1);
    const cur = PR.tint[TINT_BY_PHASE[ph] || 'x'], nxt = PR.tint[TINT_BY_PHASE[(ph + 1) % 5] || 'x'];
    const storm = state.storms && state.storms.current && state.storms.current.phase >= 3;
    const fogA = clamp(fin(state.weather && state.weather.fog, 0), 0, 1);
    g.globalCompositeOperation = 'multiply';
    const blend = (tint, a) => { if (!tint || a <= 0.005) return; g.globalAlpha = a; g.fillStyle = tint.color; g.fillRect(0, 0, vw, vh); drawCalls++; };
    const k = t < 0.8 ? 0 : (t - 0.8) / 0.2;                 // cross-fade toward the next phase's tint in the last 20 %
    blend(cur, cur ? cur.alpha * (1 - k) : 0);
    blend(nxt, nxt ? nxt.alpha * k : 0);
    if (storm) blend(PR.tint.storm, PR.tint.storm.alpha * 0.6);
    g.globalCompositeOperation = 'source-over';
    if (fogA > 0) blend(PR.tint.fog, PR.tint.fog.alpha * fogA);
    g.globalAlpha = 1;
  }
  const OV_COLORS = { flood: PAL.danger || '#E0443E', water: PAL.waterBlue || '#4FA3D6', mosq: '#9BD44A', power: GOLD, bad: PAL.danger || '#E0443E', good: PAL.good || '#3FBF7F', eco: PAL.highGround || '#7FA347', subs: '#B5533C' };
  function tileDiamondScreen(i, out) { const tx = (i % W), ty = ((i / W) | 0); const w = BSU.worldToScreen(tx, ty, elevAt(tx, ty), camera, vw, vh); out.x = w.x; out.y = w.y; return out; }
  const tmpPt = { x: 0, y: 0 };
  function builtinOverlays(state, g) {
    const ov = state.ui ? state.ui.overlay | 0 : 0, t = state.tiles;
    const z = zoomNow, w = TW * z, h = TH * z;
    const fade = clamp((nowMs() - overlayFadeStart) / (PR.overlayFadeMs || 150), 0, 1) || (BSU.headlessMode ? 1 : 0);
    if (ov !== OV.NONE) {
      let risk = null, auras = null;
      try { if (ov === OV.FLOOD) { const hy = mod('hydro'); risk = hy && typeof hy.predictRisk === 'function' ? hy.predictRisk(state) : null; } } catch (e) { risk = null; }
      try { if (ov === OV.COVERAGE) { const bl = mod('buildings'); auras = bl && typeof bl.auras === 'function' ? bl.auras(state) : null; } } catch (e) { auras = null; }
      for (let ty = view.y0; ty <= view.y1; ty++) for (let tx = view.x0; tx <= view.x1; tx++) {
        const i = ty * W + tx; let col = null, a = 0;
        if (ov === OV.FLOOD) { const r = risk ? fin(risk[i], 0) : 0; if (r >= 0.05) { col = OV_COLORS.flood; a = 0.15 + 0.35 * clamp(r / 3, 0, 1); } }
        else if (ov === OV.WATER) { const d = fin(t.depth[i], 0); if (d >= 0.05 && t.type[i] > T.BAYOU) { col = OV_COLORS.water; a = 0.15 + 0.4 * clamp(d / 2, 0, 1); } }
        else if (ov === OV.MOSQUITO) { const m = fin(t.mosq[i], 0); if (m >= 0.1) { col = OV_COLORS.mosq; a = m < 0.3 ? 0.15 : m < 0.5 ? 0.25 : m < 0.7 ? 0.35 : 0.5; } }
        else if (ov === OV.POWER) { const o = t.owner[i]; const b = o >= 0 && state.buildings ? state.buildings[o] : null; if (b) { const ok = b.powered !== false && b.watered !== false; col = ok ? OV_COLORS.good : OV_COLORS.bad; a = 0.4; } }
        else if (ov === OV.COVERAGE) { const d = auras && auras.dining ? fin(auras.dining[i], 0) : 0; if (d > 0) { col = OV_COLORS.power; a = 0.3; } }
        else if (ov === OV.ECOLOGY) { if (t.flags[i] & FLAG.WETLAND_ORIGINAL) { col = OV_COLORS.eco; a = 0.2; } const s = fin(t.subs[i], 0); if (s > 0.2) { col = OV_COLORS.subs; a = 0.2 + 0.3 * clamp(s / 2, 0, 1); } }
        if (!col) continue;
        tileDiamondScreen(i, tmpPt);
        g.globalAlpha = a * fade; g.fillStyle = col; fillDiamond(g, tmpPt.x, tmpPt.y, w, h, 0.12);
      }
    }
    // ghost preview
    const gs = ghostSpec;
    if (gs) {
      ghostTiles(g, gs.skipTiles, OV_COLORS.bad, C.ghostAlpha * 0.55, w, h);   // L3: the tiles of a drag the tool will skip, in red
      ghostTiles(g, gs.tiles, gs.color || GOLD, C.ghostAlpha, w, h);
      ghostTiles(g, gs.connectorTiles, gs.color || GOLD, C.ghostAlpha, w, h);   // connector pass: the gravel tie a footprint placement would lay, in the path drag's own ghost style
      if (Array.isArray(gs.line) && gs.line.length > 1) ghostLine(g, gs.line, gs.lineKind | 0, gs.color || GOLD, z);   // roads pass: the run as the centreline it will get
      const ring = gs.ringTiles;
      if (ring) {
        const reached = Array.isArray(ring) ? ring : (ring.reached || []), unreached = Array.isArray(ring) ? [] : (ring.unreached || []);
        ghostTiles(g, reached, OV_COLORS.bad, 0.25, w, h);
        ghostTiles(g, unreached, OV_COLORS.good, 0.15, w, h);
      }
      if (Number.isFinite(gs.radius) && gs.radius > 0 && Number.isFinite(gs.radiusCenter)) {
        const c = gs.radiusCenter | 0, cx = (c % W), cy = ((c / W) | 0), r = gs.radius | 0;
        const x0 = clamp(cx - r, 0, W - 1), y0 = clamp(cy - r, 0, HGT - 1), x1 = clamp(cx + r, 0, W - 1), y1 = clamp(cy + r, 0, HGT - 1);
        const p0 = M.tileToScreen(x0, y0), p1 = M.tileToScreen(x1, y0), p2 = M.tileToScreen(x1, y1), p3 = M.tileToScreen(x0, y1);
        g.strokeStyle = gs.color || GOLD; g.lineJoin = 'round'; g.beginPath();   // H5: a soft wide under-stroke and a round-joined 1.4-px line
        g.moveTo(p0.x, p0.y - h / 2); g.lineTo(p1.x + w / 2, p1.y); g.lineTo(p2.x, p2.y + h / 2); g.lineTo(p3.x - w / 2, p3.y); g.closePath();
        g.lineWidth = 4.5; g.globalAlpha = 0.14; g.stroke(); g.lineWidth = 1.4; g.globalAlpha = 0.8; g.stroke(); g.lineJoin = 'miter'; drawCalls += 2;
      }
      if (gs.sprite && gs.sprite.id && Number.isFinite(gs.sprite.tx)) {
        const grow = (BSU.data && BSU.data.catalog) ? BSU.data.catalog[gs.sprite.id] : null;
        const grot = !!gs.sprite.rot && !!(grow && grow.rotatable);
        const ref = getRef(grot ? gs.sprite.id + ':r' : gs.sprite.id, fin(gs.sprite.variant, 0), 0);
        if (ref) {
          // building sprites are anchored on their SE tile (anchorOf); the ghost spec carries the NW tile
          let aw = 1, ah = 1; if (grow && grow.kind === 'footprint') { aw = Math.max(1, grow.w | 0); ah = Math.max(1, grow.h | 0); if (grot) { const tmp = aw; aw = ah; ah = tmp; } }
          const p = M.tileToScreen((gs.sprite.tx | 0) + aw - 1, (gs.sprite.ty | 0) + ah - 1); g.globalAlpha = C.ghostSpriteAlpha; blit(g, ref, p.x, p.y, zsOf(ref));
        }
      }
    }
    // the site a building's card offers to grow onto (M.siteOutline)
    if (siteSpec) {
      if (siteSpec.until <= nowMs()) siteSpec = null;
      else { ghostTiles(g, siteSpec.tiles, GOLD, C.ghostAlpha * 0.85, w, h); ghostTiles(g, siteSpec.bad, OV_COLORS.bad, Math.min(1, C.ghostAlpha * 1.2), w, h); }
    }
    // Show-me flashes
    if (flashes.length) {
      const now = nowMs();
      for (let f = flashes.length - 1; f >= 0; f--) if (flashes[f].until <= now) flashes.splice(f, 1);
      g.globalAlpha = 0.5 + 0.3 * Math.sin(frameNo / 6); g.fillStyle = GOLD;
      for (let f = 0; f < flashes.length; f++) ghostTiles(g, flashes[f].tiles, GOLD, 0.5 + 0.3 * Math.sin(frameNo / 6), w, h);
    }
    // cursor tile pulse
    const hv = M.hoverTile | 0;
    if (hv >= 0 && hv < N) {   // H5: the cursor ring — a faint tint, a soft 4-px halo and a crisp round-joined 1.4-px line, all anti-aliased
      tileDiamondScreen(hv, tmpPt); const pulse = 0.6 + 0.3 * Math.sin(frameNo / 5);
      g.beginPath(); diamondPath(g, tmpPt.x, tmpPt.y, w - 2, h - 1); g.fillStyle = GOLD_HI; g.globalAlpha = 0.07 * pulse; g.fill();
      g.strokeStyle = GOLD_HI; g.lineJoin = 'round'; g.lineWidth = 4; g.globalAlpha = 0.16 * pulse; g.stroke(); g.lineWidth = 1.4; g.globalAlpha = pulse; g.stroke(); g.lineJoin = 'miter'; drawCalls += 3;
    }
    g.globalAlpha = 1;
  }
  function builtinHud(state) { if (minimapEl && (frameNo % 6) === 0) M.minimap(state); }
  /** montage pass: the DOM top bar / ticker heights so the letterbox bands sit inside the visible canvas (re-read every 2 s; headless keeps the fallbacks) */
  function fbHudLayout() {
    if (frameNo - FB.hudAt < 120) return;
    FB.hudAt = frameNo;
    try {
      const tb = document.getElementById('topbar'), pal = document.getElementById('palette');   // UI refresh U2: the ticker is gone; the Build sheet (palette) is the only bottom chrome, and it hides during a set piece
      if (tb && Number.isFinite(tb.offsetHeight) && tb.offsetHeight > 0) FB.hudTop = tb.offsetHeight;
      FB.hudBot = (pal && pal.classList && !pal.classList.contains('hidden') && Number.isFinite(pal.offsetHeight)) ? pal.offsetHeight : 0;
    } catch (e) { /* headless */ }
  }
  function fbEllipsis(g, text, maxW) {
    text = String(text || '');
    if (g.measureText(text).width <= maxW) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (g.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1; }
    return text.slice(0, lo).replace(/\s+$/, '') + '…';
  }
  /** montage pass: the HIGHLIGHTS letterbox — two black bands (top: the label, pick n / N, the quarter and clock; bottom: the play's one line), a dip to black on each cut, the final's score and MVP on the final beat; only while a montage set piece runs with a live view */
  function fbMontageHud(state, g) {
    FB.lb = false;
    const lv = FB.live, spc = state.setPiece;
    if (!lv || lv.mode !== 'montage' || !spc || spc.kind !== 'montage' || !FB.venue) return;
    fbHudLayout();
    const bh = clamp(Math.round(vh * 0.07), 30, 56), y0 = FB.hudTop, y1 = vh - FB.hudBot - bh;
    if (y1 <= y0 + bh) return;
    const final = lv.phase === 'final', mt = lv.montage || { index: 0, total: 0 };
    g.globalAlpha = 1; g.fillStyle = '#000';
    g.fillRect(0, y0, vw, bh); g.fillRect(0, y1, vw, bh);
    if (lv.cut && lv.anim) {   // the cut: the field dips toward black and lifts into the snap
      const left = clamp(fin(lv.anim.t0, 0) - fin(spc.tick, 0), 0, 4);
      g.globalAlpha = clamp(0.2 * left, 0, 0.55); g.fillRect(0, y0 + bh, vw, y1 - y0 - bh); g.globalAlpha = 1;
    }
    g.fillStyle = GOLD; g.fillRect(0, y0 + bh - 1, vw, 1); g.fillRect(0, y1, vw, 1);
    // the bottom band carries the words (the DOM score bug and cards sit on the top band): label · the play's line …… n / N · Qn · clock
    const px = clamp(Math.round(bh * 0.4), 12, 20), cy1 = y1 + bh / 2;
    const opps = (BSU.data && BSU.data.opponents) || {}, oi = opps[lv.opp], oppN = String((oi && oi.name) || lv.oppAbbr || lv.opp || '').toUpperCase();
    const bsu = lv.home ? fin(lv.homePts, 0) : fin(lv.awayPts, 0), opp = lv.home ? fin(lv.awayPts, 0) : fin(lv.homePts, 0);
    g.textBaseline = 'middle'; g.textAlign = 'right';
    g.font = Math.max(11, px - 2) + 'px system-ui, sans-serif'; g.fillStyle = GOLD;
    const meta = final ? ('BSU ' + bsu + ' – ' + opp + ' ' + oppN + (lv.ot ? ' · OT' : '')) : ((mt.total > 0 ? Math.min(mt.index + 1, mt.total) + ' / ' + mt.total + ' · ' : '') + 'Q' + clamp(lv.quarter | 0, 1, 5) + ' · ' + String(lv.clockText || ''));
    g.fillText(meta, vw - 16, cy1);
    const mw = g.measureText(meta).width;
    g.textAlign = 'left';
    g.font = 'bold ' + px + 'px Georgia, serif'; g.fillStyle = GOLD;
    const label = final ? 'FINAL' : 'HIGHLIGHTS';
    g.fillText(label, 16, cy1);
    const lw = g.measureText(label).width;
    let line = '';
    if (final) {
      let sum = null; try { const sp = mod('sports'); sum = sp && typeof sp.summary === 'function' ? sp.summary(state) : null; } catch (e) { sum = null; }
      const mvp = sum && sum.mvp;
      line = (bsu > opp ? 'Bayou State wins' : (bsu < opp ? oppN.charAt(0) + oppN.slice(1).toLowerCase() + ' wins' : 'Tied')) + (mvp && mvp.name ? ' · MVP ' + mvp.name + (mvp.pos ? ' (' + mvp.pos + ')' : '') + (mvp.line ? ' · ' + mvp.line : '') : '');
    } else line = lv.lastPlay ? String(lv.lastPlay.text || '') : '';
    g.font = px + 'px system-ui, sans-serif'; g.fillStyle = PAL.text || '#F4EEE2';
    const x0 = 16 + lw + 14, maxW = vw - 16 - mw - 24 - x0;
    if (line && maxW > 40) g.fillText(fbEllipsis(g, line, maxW), x0, cy1);
    FB.lb = true;
  }
  M.registerPass('tint', builtinTint, 6, true);
  M.registerPass('overlays', builtinOverlays, 9, true);
  M.registerPass('hud', builtinHud, 10, true);
  M.registerPass('fbhud', function (s, g) { try { fbMontageHud(s, g); } catch (e) { rerr('fbhud', e); } finally { g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; } }, 10.2, true);   // montage pass: the HIGHLIGHTS letterbox (after the hud fallback, before render_fx's fxhud)

  // ---------------------------------------------------------------------------
  // Minimap: a base layer drawn through BSU.brush at device resolution, re-rendered only when mmSig changes, blitted 1:1 under a cheap overlay (viewport, pips, storm mark)
  // ---------------------------------------------------------------------------
  const MM_CAT = { utilities: '#7FB0D9', academic: '#A58BEA', housing: '#E58C6B', dining: '#F2AE45', sports: '#F1D24A', life: '#58C4B0', swamp: '#7EC76B', grounds: '#C7DB72' }, MM_AO = '#0A0718';
  const MM_T0 = [0, 0.1, 0.18, 0.1, -0.04, 0.08, 0.08, 0.13, 0.16];   // deep, mid, shallow, pond, marsh, wet, dry, high, drained: the HD tile knots
  function mmLut() {
    if (MM.lut) return MM.lut;
    const B = BSU.brush, P = B.P, out = new Uint8ClampedArray(9 * 33 * 3);
    const bases = [P.waterDeep, B.mix(P.waterDeep, P.waterDay, 0.55), B.mix(P.waterDay, P.shallows, 0.22), B.mix(P.waterDeep, P.reed, 0.12), P.wet, P.wet, P.grass, P.highGrass, B.mix(P.dirt, P.sand, 0.22)];
    for (let k = 0; k < 9; k++) for (let q = 0; q <= 32; q++) { const c = B.toneArr(B.sat(bases[k], 1.12), clamp(MM_T0[k] + (q - 16) / 32, -1, 1)), o = (k * 33 + q) * 3; out[o] = c[0]; out[o + 1] = c[1]; out[o + 2] = c[2]; }
    return (MM.lut = out);
  }
  function mmSig(state, D, hd) {
    const t = state.tiles, type = t.type, depth = t.depth, own = t.owner, surf = t.surface, crest = t.crest;
    let h = 2166136261;
    for (let i = 0; i < N; i++) {
      const d = depth[i], dc = waterTypeAt(t, i) ? (d < 1.5 ? 0 : d >= 3 ? 2 : 1) : (d < 0.3 ? 0 : d < 1 ? 1 : d < 2 ? 2 : 3);
      h = Math.imul(h ^ (type[i] | (dc << 3) | ((surf[i] & 7) << 5) | (crest[i] > 0 ? 256 : 0) | ((own[i] + 1) << 9)), 16777619);
    }
    const bs = state.buildings;
    if (bs) for (let k = 0; k < bs.length; k++) { const b = bs[k]; if (b) h = Math.imul(h ^ (b.id * 31 + b.tx * 7 + b.ty * 13 + b.w * 3 + b.h + (b.built >= 1 ? 5 : 0) + (b.ruin ? 11 : 0)), 16777619); }
    const LD = mod('land'), ow = LD && typeof LD.owned === 'function' ? LD.owned(state) : null;
    if (ow) for (let k = 0; k < ow.length; k++) h = Math.imul(h ^ (ow[k] + 1), 16777619);
    return D + '|' + W + 'x' + HGT + '|' + (hd ? 1 : 0) + '|' + (h >>> 0);
  }
  function mmRR(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function mmBase(state, D, hd) {
    const B = BSU.brush, P = B.P, sp = S(), t = state.tiles, type = t.type, depth = t.depth, elev = t.elev, crest = t.crest;
    const u = D / 200, pad = 5 * u, s = (D - 2 * pad) / (W + HGT), cx0 = pad + HGT * s, oy = D / 2 - (W + HGT) * s / 4, X = (a, b) => cx0 + (a - b) * s, Y = (a, b) => oy + (a + b) * s / 2;
    if (!MM.base || MM.base.width !== D) MM.base = makeCanvas(D, D);
    const g = ctx2d(MM.base); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, D, D);
    const gr = g.createLinearGradient(0, 0, 0, D); gr.addColorStop(0, B.css('#1F1640', 1)); gr.addColorStop(1, B.css('#110B26', 1));
    g.fillStyle = gr; mmRR(g, 0, 0, D, D, 8 * u); g.fill(); B.softEllipse(g, D / 2, D / 2, D * 0.48, D * 0.3, '#4B3A8C', 0.3, 0.15);
    g.lineWidth = u; g.strokeStyle = 'rgba(255,255,255,.08)'; mmRR(g, 0.5 * u, 0.5 * u, D - u, D - u, 7.5 * u); g.stroke();
    const lut = mmLut(), rgb = MM.rgb && MM.rgb.length === N * 3 ? MM.rgb : (MM.rgb = new Uint8ClampedArray(N * 3)), wat = MM.wat && MM.wat.length === N ? MM.wat : (MM.wat = new Uint8Array(N)), lime = sp.hex(P.limestone), shal = lut.subarray(246, 249);
    for (let ty = 0; ty < HGT; ty++) for (let tx = 0; tx < W; tx++) {
      const i = ty * W + tx, ty8 = type[i], d = fin(depth[i], 0), wt = waterTypeAt(t, i); let k, sh = 0;
      wat[i] = wt ? 1 : 0;
      if (wt) k = ty8 === T.POND ? 3 : d < 1.5 ? 2 : (d >= 3 && ty8 !== T.BAYOU) ? 0 : 1;
      else { k = ty8 === T.MARSH ? 4 : ty8 === T.WET ? 5 : ty8 === T.HIGH ? 7 : ty8 === T.DRAINED ? 8 : 6; if (hd) sh = clamp((fin(elev[tx < W - 1 ? i + 1 : i], 0) - fin(elev[tx > 0 ? i - 1 : i], 0)) * 0.1 + (fin(elev[ty < HGT - 1 ? i + W : i], 0) - fin(elev[ty > 0 ? i - W : i], 0)) * 0.05, -0.2, 0.2); }
      const q = hd ? clamp(16 + Math.round(32 * ((sp.vnoise(11, tx, ty, 6) - 0.5) * 0.22 + (sp.vnoise(23, tx, ty, 2.4) - 0.5) * 0.08 + sh)), 0, 32) : 16, o = (k * 33 + q) * 3;
      let r = lut[o], gg = lut[o + 1], b = lut[o + 2];
      if (!wt && d >= 0.3) { const f = clamp(d / 2, 0, 1); r += (shal[0] - r) * f; gg += (shal[1] - gg) * f; b += (shal[2] - b) * f; }
      if (!wt && crest[i] > 0) { r += (lime[0] - r) * 0.55; gg += (lime[1] - gg) * 0.55; b += (lime[2] - b) * 0.55; }
      rgb[i * 3] = r; rgb[i * 3 + 1] = gg; rgb[i * 3 + 2] = b;
    }
    const TW2 = W + 2, TH2 = HGT + 2;
    if (!MM.tex || MM.tex.width !== TW2 || MM.tex.height !== TH2) { MM.tex = makeCanvas(TW2, TH2); MM.img = null; }
    const tg = ctx2d(MM.tex);
    if (!MM.img) { try { MM.img = tg.createImageData(TW2, TH2); } catch (e) { MM.img = null; } }
    if (MM.img && MM.img.data) { // an edge apron keeps the smoothed rim solid
      const px = MM.img.data;
      for (let yy = 0; yy < TH2; yy++) for (let xx = 0; xx < TW2; xx++) { const i = clamp(yy - 1, 0, HGT - 1) * W + clamp(xx - 1, 0, W - 1), o = (yy * TW2 + xx) * 4; px[o] = rgb[i * 3]; px[o + 1] = rgb[i * 3 + 1]; px[o + 2] = rgb[i * 3 + 2]; px[o + 3] = 255; }
      tg.putImageData(MM.img, 0, 0);
    }
    const dia = [[X(0, 0), Y(0, 0)], [X(W, 0), Y(W, 0)], [X(W, HGT), Y(W, HGT)], [X(0, HGT), Y(0, HGT)]];
    g.save(); g.translate(0, u); g.lineJoin = 'round'; for (let k = 0; k < 3; k++) { g.lineWidth = (6 - k * 2) * u; g.strokeStyle = B.css(MM_AO, 0.07 + 0.07 * k); B.poly(g, dia); g.stroke(); } g.restore();
    g.save(); B.poly(g, dia); g.clip(); g.setTransform(s, s / 2, -s, s / 2, cx0, oy); g.imageSmoothingEnabled = true; try { g.imageSmoothingQuality = 'high'; } catch (e) { /* stub */ }
    g.drawImage(MM.tex, -1, -1, TW2, TH2); g.restore(); g.setTransform(1, 0, 0, 1, 0, 0);
    g.lineWidth = 0.9 * u; g.strokeStyle = B.css('#B8C8FF', 0.28); B.poly(g, dia); g.stroke();
    g.beginPath();   // the shoreline: marching squares over the tile centres
    const seg = (a, b, c, d2) => { g.moveTo(X(a, b), Y(a, b)); g.lineTo(X(c, d2), Y(c, d2)); }, MP = { T: [1, 0.5], R: [1.5, 1], B: [1, 1.5], L: [0.5, 1] }, MS = ['', 'LT', 'TR', 'LR', 'RB', 'LT RB', 'TB', 'BL', 'BL', 'TB', 'TR BL', 'RB', 'LR', 'TR', 'LT', ''];
    for (let cy = 0; cy < HGT - 1; cy++) for (let cx = 0; cx < W - 1; cx++) {
      const i = cy * W + cx, m = wat[i] | (wat[i + 1] << 1) | (wat[i + W + 1] << 2) | (wat[i + W] << 3);   // TL, TR, BR, BL (1 = water)
      if (m && m < 15) for (const p of MS[m].split(' ')) seg(cx + MP[p[0]][0], cy + MP[p[0]][1], cx + MP[p[1]][0], cy + MP[p[1]][1]);
    }
    g.lineCap = 'round'; g.lineWidth = 2.6 * u; g.strokeStyle = B.css(P.shallows, 0.2); g.stroke(); g.lineWidth = 0.9 * u; g.strokeStyle = B.tone(P.shallows, 0.55, 0.62); g.stroke();
    try {   // the charter: State land shaded navy (L2), a gold line at its edge
      const LD = mod('land'), secs = LD && typeof LD.sections === 'function' ? LD.sections(state) : null;
      if (secs && secs.length) {
        g.beginPath();
        for (let k = 0; k < secs.length; k++) { const sc = secs[k]; if (sc.owned) continue; const x0 = sc.x0, y0 = sc.y0, x1 = sc.x1 + 1, y1 = sc.y1 + 1; g.moveTo(X(x0, y0), Y(x0, y0)); g.lineTo(X(x1, y0), Y(x1, y0)); g.lineTo(X(x1, y1), Y(x1, y1)); g.lineTo(X(x0, y1), Y(x0, y1)); g.closePath(); }
        g.fillStyle = 'rgba(20,16,58,0.5)'; g.fill();
        const mk = typeof LD.mask === 'function' ? LD.mask(state) : null;
        if (mk) {
          g.beginPath();
          for (let ty = 0; ty < HGT; ty++) for (let tx = 0; tx < W; tx++) {
            const i = ty * W + tx; if (!mk[i]) continue;
            if (ty > 0 && !mk[i - W]) seg(tx, ty, tx + 1, ty);
            if (tx < W - 1 && !mk[i + 1]) seg(tx + 1, ty, tx + 1, ty + 1);
            if (ty < HGT - 1 && !mk[i + W]) seg(tx, ty + 1, tx + 1, ty + 1);
            if (tx > 0 && !mk[i - 1]) seg(tx, ty, tx, ty + 1);
          }
          g.lineWidth = 0.9 * u; g.strokeStyle = B.css(P.gold || GOLD, 0.5); g.stroke();
        }
      }
    } catch (e) { rerr('minimap:land', e); }
    try {   // the world's smoothed path centrelines
      const cv = ensureCurves(state), X2 = sp.extra || {}, KC = [null, P.gravel, PAL.asphalt || '#3A3A40', X2.deckWood || '#9B6A48', null, X2.concrete || '#B8B8BC'], KW = [0, 0.85, 1.3, 1, 0, 1.1];
      if (cv) for (let p = 0; p < cv.polys.length; p++) {
        const Pl = cv.polys[p], kc = KC[Pl.kind]; if (!kc || Pl.stub || !Pl.pts) continue;
        const pts = []; for (let k = 0; k + 1 < Pl.pts.length; k += 2) pts.push([X(Pl.pts[k] + 0.5, Pl.pts[k + 1] + 0.5), Y(Pl.pts[k] + 0.5, Pl.pts[k + 1] + 0.5)]);
        const w = KW[Pl.kind] * u, o = { close: !!Pl.closed };
        B.stroke(g, pts, w + 1.5 * u, MM_AO, 0, 0.3, o); B.stroke(g, pts, w, kc, Pl.kind === 2 ? 0.1 : 0.15, 1, o);
      }
    } catch (e) { rerr('minimap:paths', e); }
    const bs = state.buildings, cat = (BSU.data && BSU.data.catalog) || {};   // buildings: rounded marks in their category colour
    if (bs) {
      const order = []; for (let k = 0; k < bs.length; k++) if (bs[k]) order.push(bs[k]); order.sort((a, b) => (a.tx + a.ty) - (b.tx + b.ty));
      for (let k = 0; k < order.length; k++) {
        const b = order[k], row = cat[b.type]; if (!row || !(b.w > 0 && b.h > 0)) continue;
        const x0 = b.tx, y0 = b.ty, x1 = b.tx + b.w, y1 = b.ty + b.h, cx = X((x0 + x1) / 2, (y0 + y1) / 2), cy = Y((x0 + x1) / 2, (y0 + y1) / 2);
        const f = Math.max(0.86, (1.7 * u) / Math.max(0.01, (b.w + b.h) * s / 2)), q = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((c) => [cx + (X(c[0], c[1]) - cx) * f, cy + (Y(c[0], c[1]) - cy) * f]);
        const done = fin(b.built, 1) >= 1, col = b.ruin ? '#8A5A5A' : (MM_CAT[row.tab] || '#D9C9A1');
        g.globalAlpha = done ? 1 : 0.55; g.lineWidth = 1.1 * u; g.lineCap = g.lineJoin = 'round'; // the round-joined stroke rounds the corners
        g.save(); g.translate(0.5 * u, 0.9 * u); B.poly(g, q); g.fillStyle = g.strokeStyle = B.css(MM_AO, 0.5); g.fill(); g.stroke(); g.restore();
        B.poly(g, q); g.fillStyle = g.strokeStyle = B.tone(col, 0.08); g.fill(); g.stroke();
        if (done) { g.lineWidth = 0.8 * u; g.strokeStyle = B.tone(col, 0.65, 0.85); g.beginPath(); g.moveTo(q[3][0], q[3][1]); g.lineTo(q[0][0], q[0][1]); g.lineTo(q[1][0], q[1][1]); g.stroke(); }
        g.globalAlpha = 1;
      }
    }
    MM.geo = { u: u, s: s, cx0: cx0, oy: oy };
  }
  /** the attached #minimap canvas: the cached base blitted 1:1 + the viewport, the issue pips and the storm mark; nothing at all while the overlay is unchanged */
  M.minimap = function (state) {
    const el = minimapEl; if (!el || !state || !state.tiles) return;
    try {
      if (el.offsetParent === null && !(el.clientWidth > 0)) { MM.skips++; return; } // collapsed to its pill
      const D = Math.max(8, el.width | 0 || 160), hd = hdTerrain && !!BSU.brush, sig = mmSig(state, D, hd);
      let fresh = false;
      if (sig !== MM.sig || !MM.base || MM.base.width !== D) { mmBase(state, D, hd); MM.sig = sig; MM.renders++; fresh = true; }
      const IS = mod('issues'); let li = null, selId = null;
      try { li = IS && typeof IS.list === 'function' ? IS.list(state) : null; selId = IS && typeof IS.selectedId === 'function' ? IS.selectedId() : null; } catch (e) { rerr('minimap:issues', e); }
      const sc = state.storms && state.storms.current, storm = !!(sc && sc.phase >= 1 && sc.phase < 4), np = li ? Math.min(li.length, 40) : 0;
      let ik = 0; for (let k = 0; k < np; k++) { const a = li[k].anchor || {}; ik = (ik * 31 + (li[k].id | 0) * 7 + fin(a.tx, 32) * 3 + fin(a.ty, 32)) | 0; }
      const ovKey = [camera ? (camera.x / 4) | 0 : 0, camera ? (camera.y / 4) | 0 : 0, Math.round(zoomNow * 1000), vw, vh, np, ik, selId, np ? (frameNo / 12 | 0) & 1 : 0, storm ? (frameNo / 4) | 0 : -1].join(',');
      if (!fresh && ovKey === MM.ovKey) { MM.skips++; return; }
      MM.ovKey = ovKey; MM.draws++;
      const g = ctx2d(el), gm = MM.geo, u = gm.u, s = gm.s, B = BSU.brush, mX = (tx, ty) => gm.cx0 + (tx - ty) * s, mY = (tx, ty) => gm.oy + (tx + ty + 1) * s / 2;
      const dot = (x, y, r, c, a) => { g.globalAlpha = a; g.fillStyle = c; g.beginPath(); g.arc(x, y, r * u, 0, 6.2832); g.fill(); g.globalAlpha = 1; };
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.drawImage(MM.base, 0, 0);
      if (camera) {   // the viewport
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
        for (let c = 0; c < 4; c++) {
          const wx = ((c === 1 || c === 2 ? vw : 0) - vw / 2) / zoomNow + camera.x, wy = ((c >= 2 ? vh : 0) - vh / 2) / zoomNow + camera.y;
          const tx = (wx / 32 + wy / 16) / 2, ty = (wy / 16 - wx / 32) / 2, mx = mX(tx, ty), my = mY(tx, ty);
          if (mx < x0) x0 = mx; if (mx > x1) x1 = mx; if (my < y0) y0 = my; if (my > y1) y1 = my;
        }
        x0 = clamp(x0, 1.5 * u, D - 4 * u); y0 = clamp(y0, 1.5 * u, D - 4 * u); x1 = clamp(x1, x0 + 3 * u, D - 1.5 * u); y1 = clamp(y1, y0 + 3 * u, D - 1.5 * u);
        g.lineJoin = 'round'; mmRR(g, x0, y0, x1 - x0, y1 - y0, clamp(Math.min(x1 - x0, y1 - y0) * 0.14, 1.5 * u, 5 * u));
        g.fillStyle = B.css(GOLD_HI, 0.07); g.fill(); g.lineWidth = 3.6 * u; g.strokeStyle = B.css(GOLD_HI, 0.16); g.stroke(); g.lineWidth = 1.25 * u; g.strokeStyle = B.css(GOLD_HI, 0.95); g.stroke();
      }
      if (np) {   // issue pips (<= 40; selected: a ring)
        const blink = (frameNo / 12 | 0) & 1;
        for (let k = 0; k < np; k++) {
          const it = li[k], a = it.anchor || { tx: 32, ty: 32 }, mx = mX(fin(a.tx, 32), fin(a.ty, 32)), my = mY(fin(a.tx, 32), fin(a.ty, 32));
          dot(mx, my, 3.2, '#0C081C', 0.9); dot(mx, my, 2.1, it.color || GOLD, blink ? 1 : 0.45);
          if (selId !== null && it.id === selId) { g.globalAlpha = 1; g.strokeStyle = '#FFFFFF'; g.lineWidth = 0.9 * u; g.beginPath(); g.arc(mx, my, 4.5 * u, 0, 6.2832); g.stroke(); }
        }
      }
      if (storm) {   // storm mark
        const pu = 0.6 + 0.3 * Math.sin(frameNo / 8), dg = PAL.danger || '#E0443E'; dot(D / 2, D - 5 * u, 4.4, dg, pu * 0.35); dot(D / 2, D - 5 * u, 2.2, dg, pu);
      }
    } catch (e) { rerr('minimap', e); }
  };
  /** tests / tools: the minimap cache (base renders, overlay draws, skipped calls, the last base render's ms) and a way to force the next base render */
  M.minimapInfo = function () { return { renders: MM.renders, draws: MM.draws, skips: MM.skips, size: MM.base ? MM.base.width : 0, sig: MM.sig, geo: MM.geo }; };
  /** the tile under a point of the drawn minimap (fx, fy = the point as a share of the canvas): the inverse of mmBase's iso layout, clamped to the map */
  M.minimapToTile = function (fx, fy) {
    const s = 0.95 / (W + HGT), d = (fx - 0.025 - HGT * s) / s, e = 2 * (fy - 0.5 + (W + HGT) * s / 4) / s;
    return { tx: clamp((d + e) / 2 - 0.5, 0, W - 1), ty: clamp((e - d) / 2 - 0.5, 0, HGT - 1) };
  };
  M.minimapInvalidate = function () { MM.sig = ''; MM.ovKey = ''; };

  // ---------------------------------------------------------------------------
  // Postcard (fallback; render_fx may replace) and renderInto
  // ---------------------------------------------------------------------------
  /** passes 2–9 into another context of w×h CSS px with the live camera at zoom 1 (postcard) */
  M.renderInto = function (g, w, h, state, camOverride) {
    state = state || root; if (!state || !g) return;
    const saveCtx = ctx, saveVw = vw, saveVh = vh, saveCam = camera, saveZoom = zoomNow;
    const sv = { x0: view.x0, y0: view.y0, x1: view.x1, y1: view.y1, vw: view.vw, vh: view.vh };
    try {
      ctx = g; vw = w; vh = h; view.vw = w; view.vh = h;
      camera = camOverride || saveCam; setZoomNow(camera.zoom);
      visibleRect(camera, vw, vh, view);
      g.fillStyle = BG; g.fillRect(0, 0, w, h);
      runWorld(state, g, alphaNow, 16.67, false);
    } finally {
      ctx = saveCtx; vw = saveVw; vh = saveVh; camera = saveCam; setZoomNow(saveZoom);
      view.x0 = sv.x0; view.y0 = sv.y0; view.x1 = sv.x1; view.y1 = sv.y1; view.vw = sv.vw; view.vh = sv.vh;
    }
  };
  /** data: URL PNG 1600×1000 of the current view with the wordmark, caption and date */
  M.postcard = function (state, caption) {
    state = state || root; if (!state) return 'data:image/png;base64,';
    const pw = (PR.postcard && PR.postcard[0]) || 1600, ph = (PR.postcard && PR.postcard[1]) || 1000;
    const c = makeCanvas(pw, ph), g = ctx2d(c);
    let url = 'data:image/png;base64,';
    try {
      const cam = { x: camera ? camera.x : 0, y: camera ? camera.y : 0, zoom: 1, tx: 0, ty: 0, hasTarget: false, follow: -1 };
      M.renderInto(g, pw, ph, state, cam);
      g.globalAlpha = 0.55; g.fillStyle = BG; g.fillRect(0, ph - 110, pw, 110); g.globalAlpha = 1;
      g.fillStyle = GOLD; g.font = 'bold 44px Georgia, serif'; g.textBaseline = 'middle'; g.fillText('BAYOU STATE', 48, ph - 62);
      g.fillStyle = PAL.text || '#F4EEE2'; g.font = '24px Georgia, serif';
      const date = BSU.formatDate(fin(state.calendar && state.calendar.day, 0));
      g.fillText((caption ? String(caption) + '  ·  ' : '') + date, 380, ph - 62);
      url = c.toDataURL('image/png');
    } catch (e) { rerr('postcard', e); }
    try { c.width = 1; c.height = 1; } catch (e) { /* stub */ }
    return url;
  };
  /** 48×48 portrait / palette icon helpers for ui (draw the atlas entry centred in the canvas) */
  M.drawPortrait = function (el, frame) { drawCentered(el, 'thibodeaux', 0, frame | 0); };
  /** catalog icon (art pass B6): the 2× master of `icon:<id>` (variant 1 = locked) smoothed to the element's device pixels (CSS size × dpr), so the 48-px
   *  cards / quick-bar and the 64-px detail heads are both 1:1 crisp under `image-rendering: pixelated`. An element that is not laid out yet (a card is built
   *  before it is attached) gets 96 px now and is re-drawn by one ResizeObserver once it has a size and a `.locked` ancestor (or by `locked` when given). */
  let iconRO = null;
  function paintIconEl(el) {
    const dpr = Math.min(3, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1)), css = el.clientWidth | 0;
    const px = css > 0 ? Math.max(24, Math.min(192, Math.round(css * dpr))) : 96;
    const lk = el._icLock !== undefined ? el._icLock : !!(el.closest && el.closest('.locked'));
    if (el._icDone && el._icPx === px && el._icK === lk && el._icId === el._icShown) return;
    if (el.width !== px || el.height !== px) { el.width = px; el.height = px; }
    const g = ctx2d(el); tfIdent(g); g.clearRect(0, 0, px, px);
    const ref = S().get('icon:' + el._icId, lk ? 1 : 0, 0, 2); if (!ref) return;
    try { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; } catch (e) { /* stub */ }
    g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh, 0, 0, px, px);
    el._icDone = 1; el._icPx = px; el._icK = lk; el._icShown = el._icId;
  }
  M.drawIcon = function (el, id, locked) {
    if (!el) return;
    try {
      el._icId = id; el._icLock = locked === undefined ? undefined : !!locked;
      paintIconEl(el);
      if (!iconRO && typeof ResizeObserver === 'function') iconRO = new ResizeObserver(function (list) { for (const en of list) { const t = en.target; if (!t.isConnected) { iconRO.unobserve(t); t._icObs = 0; } else { try { paintIconEl(t); } catch (e) { rerr('drawIcon', e); } } } });
      if (iconRO && !el._icObs) { el._icObs = 1; iconRO.observe(el); }
    } catch (e) { rerr('drawIcon', e); }
  };
  function drawCentered(el, id, variant, frame) {
    if (!el) return;
    try {
      const g = ctx2d(el), w = el.width || 48, h = el.height || 48;
      tfIdent(g); g.clearRect(0, 0, w, h);
      const ref = S().get(id, variant, frame, 1); if (!ref) return;
      const sc = Math.max(1, Math.floor(Math.min(w / ref.sw, h / ref.sh)));
      g.drawImage(ref.canvas, ref.sx, ref.sy, ref.sw, ref.sh, Math.round((w - ref.sw * sc) / 2), Math.round((h - ref.sh * sc) / 2), ref.sw * sc, ref.sh * sc);
    } catch (e) { rerr('drawCentered', e); }
  }

  // ---------------------------------------------------------------------------
  // Frame pipeline
  // ---------------------------------------------------------------------------
  // H0 pipeline pass: the bake is time-sliced and progressive. Legacy (hdChunkWant 1): exactly today's rule — dirty visible chunks in
  // diagonal order, chunkRebakesPerFrame per frame (the first frame gets firstBakeMs). HD (hdChunkWant 2): visible dirty chunks are
  // baked at master 1 first (cheap, nearest the view centre first), then ONE master-2 bake per frame when the previous frame left
  // ≥ params.art.hd.bakeSliceMs of headroom: a dirty chunk that already had an HD canvas, else the nearest visible master-1 chunk
  // (the upgrade), else a master-1 pre-bake of the ring of chunks just outside the view. Every chunk draws at its own master.
  let hdStarve = 0; const HD_STARVE_EVERY = 30;
  /** the visible chunks, back to front, each at its own master (the body of chunk-pass step 4; the cache build runs the very same draws on its own canvas) */
  function drawVisibleChunks(g, z, smooth, camx, camy) {
    const cw = CW * z, hw = vw / 2, hh = vh / 2;
    g.imageSmoothingEnabled = smooth; let smoothOn = smooth;
    for (let s = 0; s <= CXN + CYN - 2; s++) {
      for (let cx = Math.max(0, s - (CYN - 1)); cx <= Math.min(CXN - 1, s); cx++) {
        const cy = s - cx, ch = chunks[cx + cy * CXN];
        if (!ch.vis || !ch.canvas) continue;
        const dx = (ch.ox - camx) * z + hw, dy = (ch.oy - camy) * z + hh, chh = ch.hh * z;
        ch.lastSeen = frameNo;
        const m = ch.master === 2 ? 2 : 1;
        if (m === 1) {
          if (smoothOn !== smooth) { g.imageSmoothingEnabled = smooth; smoothOn = smooth; }
          if (frameSmooth) g.drawImage(ch.canvas, 0, 0, CW, ch.hh, dx, dy, cw, chh); else g.drawImage(ch.canvas, 0, 0, CW, ch.hh, Math.round(dx), Math.round(dy), Math.round(cw), Math.round(chh));   // hud + zoom pass: sub-pixel placement while smoothing (rounding each chunk separately left hairline seams at 0.65 / 1.25)
        } else {
          const exact = Math.abs(z * dpr / 2 - 1) < 1e-6;   // the master lands 1 art px = 1 device px (zoom 2 at dpr 1, zoom 1 at dpr 2): snap to device px, no resample
          const sm = !exact;
          if (smoothOn !== sm) { g.imageSmoothingEnabled = sm; smoothOn = sm; }
          if (exact) g.drawImage(ch.canvas, 0, 0, CW * 2, ch.hh * 2, Math.round(dx * dpr) / dpr, Math.round(dy * dpr) / dpr, cw, chh); else g.drawImage(ch.canvas, 0, 0, CW * 2, ch.hh * 2, dx, dy, cw, chh);
        }
        drawCalls++;
      }
    }
  }
  function chunkPass(state, g) {
    const z = zoomNow, cw = CW * z, hw = vw / 2, hh = vh / 2, camx = camera.x, camy = camera.y;
    const t0 = nowMs(); const timeBudget = firstFrame ? C.firstBakeMs : 0;
    const maxBakes = PR.chunkRebakesPerFrame || 2;
    bakesThisFrame = 0; hdBakesThisFrame = 0;
    const want = hdChunkWant, hd = want === 2;
    hdStarve = hd && frameMs > FRAME_MS - hdSliceMs() ? hdStarve + 1 : 0;
    const headroom = hd && (frameMs <= FRAME_MS - hdSliceMs() || (hdStarve % HD_STARVE_EVERY) === HD_STARVE_EVERY - 1);   // H0: a frame with ≥ bakeSliceMs headroom, or (a machine that never has it) one upgrade every HD_STARVE_EVERY frames so HD still arrives
    const smooth = (z < 1 && !info.perfMode) || frameSmooth;   // art pass B1: a filtered 2:1 downsample at 0.5× (nearest sparkled the noisy ground); off in perf mode. hud + zoom pass: on at every non-master step (the 1× chunks scale by a non-integer)
    if (curves && !curvesDirty && (frameNo % 30) === 7 && curves.deckCount > 0 && stageRefOf(state) !== curves.stageRef) { curvesDirty = true; M.dirtyAll(); }
    // 1. bakes: collect the visible dirty chunks (diagonal order = today's order), nearest-first only in HD mode
    let nCand = 0, visSig = 0;
    for (let s = 0; s <= CXN + CYN - 2; s++) {
      for (let cx = Math.max(0, s - (CYN - 1)); cx <= Math.min(CXN - 1, s); cx++) {
        const cy = s - cx, k = cx + cy * CXN, ch = chunks[k];
        const dx = (ch.ox - camx) * z + hw, dy = (ch.oy - camy) * z + hh, chh = ch.hh * z;
        if (dx > vw || dy > vh || dx + cw < 0 || dy + chh < 0) { ch.vis = 0; continue; }
        ch.vis = 1; visSig = (Math.imul(visSig, 31) + k + 1) | 0;
        if (!ch.canvas || ch.dirty || dirtyBits[k]) { candI[nCand] = k; const ex = dx + cw / 2 - hw, ey = dy + chh / 2 - hh; candD[nCand] = ex * ex + ey * ey; nCand++; }
      }
    }
    if (visSig !== lastVisSig) { lastVisSig = visSig; capEpoch++; visEpoch++; }   // H7c: a different visible set (a pan across a chunk edge, a zoom, a resize): chunks that did not fit may now, the old ones are evictable
    const capB = hd ? hdCapBytes() : 0;
    if (capB !== lastCapB) { lastCapB = capB; capEpoch++; visEpoch++; }
    for (let n = 0; n < nCand; n++) {
      let pick = n;
      if (hd) { for (let q = n + 1; q < nCand; q++) if (candD[q] < candD[pick]) pick = q; if (pick !== n) { const ti = candI[n], td = candD[n]; candI[n] = candI[pick]; candD[n] = candD[pick]; candI[pick] = ti; candD[pick] = td; } }
      const ch = chunks[candI[n]];
      const allowed = firstFrame ? (nowMs() - t0 < timeBudget || bakesThisFrame < maxBakes) : bakesThisFrame < maxBakes;
      if (!allowed) continue;
      let m = 1;
      if (hd && ch.canvas && ch.master === 2 && headroom && hdBakesThisFrame < 1) m = 2;   // keep an HD chunk HD when the frame can afford it
      try { bakeChunk(ch, state, m); bakesThisFrame++; if (m === 2) hdBakesThisFrame++; } catch (e) { rerr('bake', e); ch.dirty = 0; }
    }
    // 2. HD upgrade (one per frame with headroom): the visible master-1 chunk nearest the view centre that FITS under the cap. H7c: one that does not fit even with every
    //    off-screen chunk evicted is marked noFit and left at master 1 until capEpoch moves; with nothing left to try the camera at rest bakes nothing and rebuilds no composite
    if (hd && headroom && hdBakesThisFrame < 1) {
      let best = null;
      for (;;) {
        let cand = null, bd = Infinity;
        for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (!ch.vis || !ch.canvas || ch.master === 2 || ch.dirty || ch.noFit === capEpoch) continue; const ex = (ch.ox - camx) * z + hw + cw / 2 - hw, ey = (ch.oy - camy) * z + hh + ch.hh * z / 2 - hh; const d = ex * ex + ey * ey; if (d < bd) { bd = d; cand = ch; } }
        if (!cand) break;
        if (hdRoomFor(CW * 2 * cand.hh * 2 * 4 - (cand.bytes | 0), capB, true)) { best = cand; break; }
        cand.noFit = capEpoch;
      }
      if (best) { try { bakeChunk(best, state, 2); bakesThisFrame++; hdBakesThisFrame++; lastUpgrade = best.cx + best.cy * CXN; } catch (e) { rerr('bake:hd', e); best.dirty = 0; } }
      else if (bakesThisFrame === 0) {   // 3. nothing visible pending: pre-bake (master 1) one chunk of the ring just outside the view, so a pan shows ground at once (only while it fits under the cap)
        for (let k = 0; k < NCH && bakesThisFrame === 0; k++) {
          const ch = chunks[k]; if (ch.vis || ch.canvas || ch.ringOff === visEpoch) continue;
          const dx = (ch.ox - camx) * z + hw, dy = (ch.oy - camy) * z + hh, chh = ch.hh * z;
          if (dx > vw + cw || dy > vh + chh || dx + cw < -cw || dy + chh < -chh) continue;
          if (!hdRoomFor(CW * ch.hh * 4, capB, false)) break;   // the cap is full of chunks that cannot go: the ring stays as it is (it used to be baked, evicted at the next cap check and baked again)
          try { bakeChunk(ch, state, 1); bakesThisFrame++; } catch (e) { rerr('bake:ring', e); ch.dirty = 0; }
        }
      }
    }
    // 4. draw every visible chunk at its own master (H7b: while nothing moves and no chunk changes, one cached composite instead)
    let hit = false;
    if (g === ctx && canvas && !(nowMs() < shakeUntil && shakePx > 0)) {
      const same = TC.x === camx && TC.y === camy && TC.z === z && TC.vw === vw && TC.vh === vh && TC.dpr === dpr && TC.sm === smooth;
      if (same) { TC.still++; TC.moving = 0; }
      else { TC.x = camx; TC.y = camy; TC.z = z; TC.vw = vw; TC.vh = vh; TC.dpr = dpr; TC.sm = smooth; TC.still = 0; TC.ok = false; if (++TC.moving > 240 && TC.c) tcFree(); }
      if (TC.ok && TC.epoch === chunkEpoch && TC.c && TC.w === canvas.width && TC.h === canvas.height) hit = true;
      else if (TC.still >= 2) {   // two frames at rest: build it (BG + the chunks into an opaque frame-sized canvas), then use it from the next frame on
        try {
          if (!TC.c || TC.w !== canvas.width || TC.h !== canvas.height) { tcFree(); TC.c = makeCanvas(canvas.width, canvas.height); TC.g = ctx2d(TC.c, { alpha: false }); TC.w = canvas.width; TC.h = canvas.height; }
          const cg = TC.g; cg.setTransform(dpr, 0, 0, dpr, 0, 0); cg.globalAlpha = 1; cg.globalCompositeOperation = 'source-over'; cg.fillStyle = BG; cg.fillRect(0, 0, vw, vh);
          drawVisibleChunks(cg, z, smooth, camx, camy);
          TC.ok = true; TC.epoch = chunkEpoch; TC.builds++; hit = true;
        } catch (e) { rerr('chunks:cache', e); tcFree(); hit = false; }
      }
    }
    if (hit) {
      g.imageSmoothingEnabled = false; g.drawImage(TC.c, 0, 0, TC.w, TC.h, 0, 0, TC.w / dpr, TC.h / dpr); drawCalls++; TC.hits++;   // source-over: the composite is opaque, so it IS a copy, and 'copy' costs 3-4 ms more in software raster
      for (let k = 0; k < NCH; k++) { const ch = chunks[k]; if (ch.vis && ch.canvas) ch.lastSeen = frameNo; }
    } else { if (bgSkipped && g === ctx) { g.fillStyle = BG; g.fillRect(0, 0, vw, vh); } bgSkipped = false; drawVisibleChunks(g, z, smooth, camx, camy); }
    bgSkipped = false;
    g.imageSmoothingEnabled = frameSmooth;   // the passes after the chunks draw sprites scaled from their master: smooth only at a non-master step
    if ((frameNo % 60) === 0) evictChunks();
  }
  function hdSliceMs() { const sp = S(); return sp && typeof sp.hdCaps === 'function' ? sp.hdCaps().sliceMs : 4; }
  /** passes 2–9 on context g (shared by frame and renderInto) */
  function runWorld(state, g, alpha, dtMs, withRegistered) {
    let pt = nowMs();   // H5: per-stage cost (an EMA, ms) for perf().passMs: chunks / water / deck / entities and every registered pass up to 9
    try { chunkPass(state, g); } catch (e) { rerr('chunks', e); }
    if (bgSkipped && g === ctx) { g.fillStyle = BG; g.fillRect(0, 0, vw, vh); }
    bgSkipped = false;
    pt = passTick('chunks', pt);
    try { waterPass(state, g); } catch (e) { rerr('water', e); }
    pt = passTick('water', pt);
    try { deckPass(state, g, withRegistered !== false); } catch (e) { rerr('deck', e); }
    pt = passTick('deck', pt);
    try { entityPass(state, g); } catch (e) { rerr('entities', e); }
    pt = passTick('entities', pt);
    if (withRegistered === false) return;
    for (let k = 0; k < passes.length; k++) {
      const p = passes[k]; if (p.order > 9) continue;
      try { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; p.fn(state, g, view, alpha, dtMs); } catch (e) { rerr('pass:' + p.name, e); }
      pt = passTick(p.name, pt);
    }
    try { g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; } catch (e) { /* stub */ }
  }
  function setupPass(state, dtMs) {
    checkResize();
    const cam = camera;
    clampCam(cam);
    // follow
    if (followVehicle && Array.isArray(state.vehicles)) {
      let v = null;
      try { for (let k = 0; k < state.vehicles.length; k++) { const q = state.vehicles[k]; if (q && followVehicle(q, state)) { v = q; break; } } } catch (e) { followVehicle = null; rerr('followVehicle', e); }
      if (v) { const vx = fin(v.tx, 0), vy = fin(v.ty, 0); M.panTo((vx - vy) * 32, (vx + vy - 1) * 16 - elevAt(clamp(Math.floor(vx), 0, W - 1), clamp(Math.floor(vy), 0, HGT - 1)) * PXFT, true); }
      else followVehicle = null;
    }
    if (cam.follow >= 0 && Array.isArray(state.agents)) {
      const a = state.agents[cam.follow];
      if (a && a.state !== 'GONE') { const wx = (fin(a.tx, 0) - fin(a.ty, 0)) * 32, wy = (fin(a.tx, 0) + fin(a.ty, 0) - 1) * 16 - elevAt(clamp(Math.floor(a.tx), 0, W - 1), clamp(Math.floor(a.ty), 0, HGT - 1)) * PXFT; M.panTo(wx, wy, true); }
      else cam.follow = -1;
    }
    // football pass F: the game camera (frames the venue, follows the ball, yields to the player)
    try { fbGather(state); fbCamera(state, cam); } catch (e) { rerr('football:camera', e); }
    // easing toward the target
    if (cam.hasTarget) {
      cam.x += (cam.tx - cam.x) * LERP; cam.y += (cam.ty - cam.y) * LERP;
      if (Math.abs(cam.tx - cam.x) < 0.5 && Math.abs(cam.ty - cam.y) < 0.5) { cam.x = cam.tx; cam.y = cam.ty; cam.hasTarget = false; markMoved(false); }
      clampCam(cam);
    } else if (M.titleDrift && autoCam()) {
      cam.x += Math.sin(frameNo / 300) * C.titleDriftX; cam.y += Math.cos(frameNo / 420) * C.titleDriftY; clampCam(cam);
    }
    setZoomNow(cam.zoom);
    visibleRect(cam, vw, vh, view);
    if (movedFlag) {
      camEvent.x = cam.x; camEvent.y = cam.y; camEvent.zoom = cam.zoom; camEvent.byUser = movedFlag === 2; movedFlag = 0;
      try { BSU.events.emit('camera:moved', camEvent); } catch (e) { rerr('camera:moved', e); }
    }
    gatherInfo(state);
    void dtMs;
  }
  /** one full frame (ARCHITECTURE §6.3); every pass in its own try/catch; alpha = interpolation toward the next tick */
  M.frame = function (state, alpha, dtMs) {
    if (!inited) return;
    state = state || root; if (!state || !state.ui) return;
    if (state !== root) bind(state);
    const t0 = nowMs();
    frameNo++; M.frameNo = frameNo;
    alphaNow = clamp(fin(alpha, 0), 0, 1); M.alpha = alphaNow;
    dtMs = fin(dtMs, 16.67);
    frameDt = clamp(dtMs / 1000, 0.001, 0.1); simSpeed = Math.max(1, fin(state.ui.speed, 1));
    drawCalls = 0;
    try { setupPass(state, dtMs); } catch (e) { rerr('setup', e); }
    try { lawnSync(state); } catch (e) { rerr('lawn', e); }
    const g = ctx;
    let sx = 0, sy = 0;
    try {
      const now = nowMs();
      if (now < shakeUntil && shakePx > 0 && (state.ui.settings && state.ui.settings.screenShake === true)) { sx = Math.round((BSU.rng.fx.float() * 2 - 1) * shakePx); sy = Math.round((BSU.rng.fx.float() * 2 - 1) * shakePx); }
      else if (now >= shakeUntil) shakePx = 0;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.imageSmoothingEnabled = frameSmooth;
      bgSkipped = tcWillHit((zoomNow < 1 && !info.perfMode) || frameSmooth);
      if (!bgSkipped) { g.fillStyle = BG; g.fillRect(0, 0, vw, vh); }
      g.save(); g.translate(sx, sy);
    } catch (e) { rerr('clear', e); }
    runWorld(state, g, alphaNow, dtMs, true);
    try { g.restore(); } catch (e) { /* stub */ }
    let pt2 = nowMs();
    for (let k = 0; k < passes.length; k++) {   // 10: hud-canvas bits
      const p = passes[k]; if (p.order <= 9) continue;
      try { p.fn(state, g, view, alphaNow, dtMs); } catch (e) { rerr('pass:' + p.name, e); }
      pt2 = passTick(p.name, pt2);
    }
    firstFrame = false;
    if ((frameNo % C.spriteGcEvery) === 0) { try { const sp = S(); if (typeof sp.gc === 'function') sp.gc(frameNo); if (typeof sp.gcSheets === 'function') sp.gcSheets(frameNo); teeSweep(); } catch (e) { rerr('gc', e); } }
    frameMs = nowMs() - t0;
    guardrail(state);
  };
  function guardrail(state) {
    perfRing[perfI] = frameMs; perfI = (perfI + 1) % perfRing.length; if (perfI === 0) perfFilled = true;
    if (perfTripped || !perfFilled || BSU.headlessMode) return;
    const lim = PR.perfFrameMs || 25;
    for (let k = 0; k < perfRing.length; k++) if (perfRing[k] <= lim) return;
    perfTripped = true;
    if (state.ui) state.ui.perfMode = true;
    try { if (typeof M.onPerfMode === 'function') M.onPerfMode(state); } catch (e) { rerr('onPerfMode', e); }
    try { const ui = mod('ui'); if (ui && typeof ui.hint === 'function') ui.hint(state, 'perfMode', 'Performance mode'); } catch (e) { rerr('perfHint', e); }
    M.resize();
  }

  // ---------------------------------------------------------------------------
  // H0 pipeline pass — the throwaway proof painter: `debug:hdtest`, a brush cube registered as an HD family only while
  // BSU.render.debugHD(true) is on (console / headless). Registering it is what switches the HD chunk mode on (hdOn), so it is
  // also the switch the H0 gates measure with. Drawn twice: live through the entity path at the camera-centre tile (every frame,
  // getRef at hdMaster) and baked into the chunk at the tile two steps east of where it was switched on. No shipped family changes.
  // ---------------------------------------------------------------------------
  function debugPainter(ctx, spec) {
    const B = BSU.brush; if (!B) return null;
    const g = S().beginHD(ctx, 64, 72, spec);
    B.cube(ctx, 32, 58, 22, PAL.purple, g.env);
    return { w: 64, h: 72, ox: -32, oy: -58 };
  }
  /** the nearest open land tile (no owner, no surface, not water) to tile i within 6 steps, scanning east first so it sits beside the live cube; i itself when none */
  function freeTileNear(i) {
    if (i < 0 || !root || !root.tiles) return i;
    const t = root.tiles, tx0 = i % W, ty0 = (i / W) | 0;
    for (let r = 1; r <= 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = r; dx >= -r; dx--) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const tx = tx0 + dx, ty = ty0 + dy; if (tx < 0 || ty < 0 || tx >= W || ty >= HGT) continue;
      const j = ty * W + tx; if (t.owner[j] >= 0 || t.surface[j] > 0 || t.type[j] <= T.MARSH || (t.flags[j] & WATER_FLAGS)) continue;
      return j;
    }
    return i;
  }
  function centreTile() { const t = M.screenToTile(vw / 2, vh / 2); return t ? clamp(t.tx | 0, 0, W - 1) + clamp(t.ty | 0, 0, HGT - 1) * W : -1; }
  M.debugHD = function (on) {
    const sp = S(); on = on === undefined ? !debugHDOn : !!on;
    if (on && !debugHDOn) { if (typeof sp.registerHD === 'function') sp.registerHD('debug', debugPainter); debugTile = freeTileNear(centreTile()); }
    else if (!on && debugHDOn) { if (typeof sp.unregisterPainter === 'function') sp.unregisterPainter('debug'); debugTile = -1; }
    debugHDOn = on; hdRefresh(); M.dirtyAll();
    return debugHDOn;
  };
  /** H0 state for tests / the console: masters, chunk counts and bytes, caps, the last upgraded chunk */
  M.hdInfo = function () {
    const sp = S(); const caps = sp && typeof sp.hdCaps === 'function' ? sp.hdCaps() : null;
    return { on: hdOn, terrain: hdTerrain, debug: debugHDOn, debugTile: debugTile, master: hdMaster, masterHalf: hdMasterHalf, chunkMaster: hdChunkWant, atlasZoom: atlasZoom, zoom: zoomNow, dpr: dpr, chunks: liveChunks(), hdChunks: hdChunkCount(), deckMasters: chunks.filter((c) => c && c.deck).map((c) => c.deckMaster | 0), chunkMB: Math.round(chunkBytes() / 10485.76) / 100, hdAtlasMB: sp && typeof sp.hdMemoryMB === 'function' ? Math.round(sp.hdMemoryMB() * 100) / 100 : 0, fallback: hdFallbackChunks, atlasFallback: !!(sp && sp.hdFallback), caps: caps, lastUpgrade: lastUpgrade, settled: settledCount(), ring: ringCount(), capEpoch: capEpoch, bake: { n1: bakeStat[1].n, ms1: Math.round(bakeStat[1].ms * 100) / 100, n2: bakeStat[2].n, ms2: Math.round(bakeStat[2].ms * 100) / 100 }, families: sp && typeof sp.hdFamilies === 'function' ? sp.hdFamilies() : [] };
  };
  /** H0: every chunk's master (0 = no canvas) — tests */
  M.chunkMasters = function () { const a = []; for (let k = 0; k < NCH; k++) a.push(chunks[k] && chunks[k].canvas ? (chunks[k].master | 0) : 0); return a; };
  M.registerPass('hddebug', function (state, g) {
    if (!debugHDOn) return;
    const i = centreTile(); if (i < 0) return;
    const r = getRef('debug:hdtest', 0, 0); if (!r) return;
    const p = M.tileToScreen(i % W, (i / W) | 0);
    g.globalAlpha = 1; blit(g, r, p.x, p.y, zsOf(r));
  }, 4.5, true);

  // ---------------------------------------------------------------------------
  // init / reset
  // ---------------------------------------------------------------------------
  function bind(state) {
    root = state; wallsDirty = true;
    const ui = state.ui || (state.ui = {});
    if (!ui.camera || typeof ui.camera !== 'object') ui.camera = { x: 0, y: 1024, zoom: 1, tx: 0, ty: 0, follow: -1 };
    camera = ui.camera; followVehicle = null;
    camera.hasTarget = false; if (!Number.isFinite(camera.follow)) camera.follow = -1;
    clampCam(camera);
    setZoomNow(camera.zoom);
    nanReported = false;
  }
  /** once per page load: the #world canvas, composites, chunk records, subscriptions, resize listener */
  M.init = function (state) {
    if (inited) return;
    inited = true;
    try { app = document.getElementById('app'); } catch (e) { app = null; }
    let existing = null;
    try { if (app && app.children) for (let k = 0; k < app.children.length; k++) { const c = app.children[k]; if (c && c.id === 'world') { existing = c; break; } } } catch (e) { existing = null; }
    canvas = existing || makeCanvas(1280, 720);
    if (!existing) {
      canvas.id = 'world'; try { canvas.className = 'world'; } catch (e) { /* stub */ }
      try { canvas.setAttribute('tabindex', '0'); canvas.tabIndex = 0; } catch (e) { /* stub */ }
      try { const st = canvas.style; st.position = 'absolute'; st.left = '0'; st.top = '0'; st.width = '100%'; st.height = '100%'; st.display = 'block'; st.touchAction = 'none'; st.outline = 'none'; st.imageRendering = 'pixelated'; st.background = BG; } catch (e) { /* stub */ }
      try { if (app) { if (app.firstChild && typeof app.insertBefore === 'function') app.insertBefore(canvas, app.firstChild); else app.appendChild(canvas); } else if (document.body) document.body.appendChild(canvas); } catch (e) { rerr('init:append', e); }
    }
    ctx = ctx2d(canvas, { alpha: false });
    comp.tint = makeCanvas(1, 1); comp.lights = makeCanvas(1, 1); comp.fog = makeCanvas(1, 1);
    allocChunks();
    bind(state || BSU.state || BSU.newState(0));
    M.resize();
    try {
      const ev = BSU.events;
      ev.on('tile:changed', onTileChanged, 'render');
      ev.on('save:loaded', function () { M.dirtyAll(); firstFrame = true; teeClear(); curvesDirty = true; }, 'render');
      ev.on('ui:overlay', function (p) { if (p && Number.isFinite(p.ov)) M.setOverlay(p.ov); else if (p && Number.isFinite(p.overlay)) M.setOverlay(p.overlay); }, 'render');
      ev.on('gate:closed', function (p) { if (p && Number.isFinite(p.i)) gates.set(p.i | 0, { closed: true, t0: frameNo }); }, 'render');
      ev.on('gate:opened', function (p) { if (p && Number.isFinite(p.i)) gates.set(p.i | 0, { closed: false, t0: frameNo }); }, 'render');
      ev.on('building:complete', function (p) { if (p && Number.isFinite(p.id)) { M.squash[p.id] = nowMs(); teeDrop(p.id); dirtyAroundBuilding(p); } }, 'render');
      ev.on('building:removed', function (p) { if (p && Number.isFinite(p.id)) { teeDrop(p.id); dirtyAroundBuilding(p); } }, 'render');
    } catch (e) { rerr('init:events', e); }
    try { if (!BSU.headlessMode && typeof window.addEventListener === 'function') window.addEventListener('resize', function () { try { M.resize(); } catch (e) { rerr('resize', e); } }); } catch (e) { /* stub */ }
    try { if (typeof M._fxInit === 'function') M._fxInit(root); } catch (e) { rerr('_fxInit', e); }
  };
  /** every newGame (fresh) and load: drop the chunk cache, rebind the camera, _fxReset, resize */
  M.reset = function (state, fresh) {
    if (!state) return;
    bind(state);
    tcFree(); for (let k = 0; k < NCH; k++) if (chunks[k]) dropChunk(chunks[k]); else { const o = chunkOrigin(k % CXN, (k / CXN) | 0); chunks[k] = { cx: k % CXN, cy: (k / CXN) | 0, ox: o.ox, oy: o.oy, canvas: null, ctx: null, dirty: 1, lastSeen: -1, vis: 0, master: 0, bytes: 0 }; }
    dirtyBits.fill(1); curvesDirty = true; curves = null;
    flashes.length = 0; siteSpec = null; ghostSpec = null; gates.clear(); shakeUntil = 0; shakePx = 0; hitStopUntilMs = 0;
    for (const k in M.squash) delete M.squash[k];
    perfRing.fill(0); perfI = 0; perfFilled = false; perfTripped = false;
    birdTiles = null; firstFrame = true; count = 0; list.length = 0; teeClear(); hbRoux.clear(); hbDraw.length = 0;
    hdFallbackChunks = false; lastUpgrade = -1; if (debugHDOn) debugTile = -1; hdRefresh();
    if (fresh === true && state.plot && state.plot.founders && Number.isFinite(state.plot.founders.tx)) {
      camera.zoom = 1; M.panToTile(state.plot.founders.tx + 1, state.plot.founders.ty + 1, false);
    }
    camera.follow = -1;
    try { if (typeof M._fxReset === 'function') M._fxReset(state); } catch (e) { rerr('_fxReset', e); }
    if (inited) M.resize();
  };

  // ---------------------------------------------------------------------------
  // selfTest (pure math; private camera/state objects; render_fx's _tests run too)
  // ---------------------------------------------------------------------------
  M.selfTest = function () {
    const A = BSU.assert, notes = [], t0 = Date.now();
    const ok = (c, m) => A(c, 'render: ' + m);
    // 1. sort key
    ok(sortKey(11, 10, 0, 0) > sortKey(10, 10, 0, 0) && sortKey(10, 11, 0, 0) > sortKey(10, 10, 0, 0), 'sort key monotonic along the diagonal');
    ok(sortKey(10, 10, 0, 3) > sortKey(10, 10, 0, 0) && sortKey(10, 10, 0, 3) - sortKey(10, 10, 0, 0) === 0.75, 'particle sorts after a building on the same tile');
    ok(Math.abs((sortKey(10, 10, 1, 0) - sortKey(10, 10, 0, 0)) - 2) < 1e-9, '+1 ft adds 2');
    // 2. camera clamp / zoom anchor
    const cam = { x: 0, y: 0, zoom: 1, tx: 0, ty: 0, hasTarget: false, follow: -1 };
    panByCam(cam, 1e7, 1e7); ok(cam.x === WORLD_X[1] + 200 && cam.y === WORLD_Y[1] + 200, 'panBy clamps to max + 200 at zoom 1 (' + cam.x + ',' + cam.y + ')');
    cam.zoom = 0.5; panByCam(cam, 1e7, 0); ok(cam.x === WORLD_X[1] + 400, 'clamp margin 200/zoom at 0.5× (' + cam.x + ')');
    cam.zoom = 1; cam.x = 100; cam.y = 900;
    const ax = 900, ay = 200, before = BSU.screenToWorld(ax, ay, cam, 1280, 720);
    const wxB = (ax - 640) / cam.zoom + cam.x, wyB = (ay - 360) / cam.zoom + cam.y;
    setZoomCam(cam, 2, ax, ay, 1280, 720);
    const wxA = (ax - 640) / cam.zoom + cam.x, wyA = (ay - 360) / cam.zoom + cam.y;
    ok(cam.zoom === 2 && Math.abs(wxA - wxB) < 1 && Math.abs(wyA - wyB) < 1, 'setZoom(2) keeps the world point under the anchor (' + (wxA - wxB).toFixed(3) + ')');
    void before;
    ok(snapZoom(1.3) === 1.25 && snapZoom(1.6) === 1.5 && snapZoom(0.1) === 0.5 && snapZoom(NaN) === 1 && snapZoom(9) === STEPS[STEPS.length - 1], 'zoom snaps to the nearest step (' + STEPS.join('/') + ')');
    ok(masterOf(0.5) === 0.5 && masterOf(0.65) === 1 && masterOf(0.8) === 1 && masterOf(1) === 1 && masterOf(1.25) === 2 && masterOf(1.75) === 2 && masterOf(2) === 2 && masterOf(2.5) === 2, 'master zoom: 0.5 → 0.5, 0.65–1 → 1, 1.25–2.5 → 2');
    ok(M.hdMasterOf(1, 1) === 1 && M.hdMasterOf(1, 2) === 2 && M.hdMasterOf(0.8, 2) === 2 && M.hdMasterOf(0.65, 2) === 1 && M.hdMasterOf(2, 1) === 2 && M.hdMasterOf(1.25, 1) === 2 && M.hdMasterOf(0.5, 2) === 1, 'H0 hd master: 2 when zoom × dpr ≥ 1.5 or the sprite master is 2');
    for (const zs of STEPS) { cam.zoom = 1; cam.x = 100; cam.y = 900; const bx = (ax - 640) / cam.zoom + cam.x, by = (ay - 360) / cam.zoom + cam.y; setZoomCam(cam, zs, ax, ay, 1280, 720); const sxA = (bx - cam.x) * cam.zoom + 640, syA = (by - cam.y) * cam.zoom + 360; ok(cam.zoom === zs && Math.abs(sxA - ax) < 0.5 && Math.abs(syA - ay) < 0.5, 'setZoom(' + zs + ') keeps the world point under the anchor within 0.5 px'); }
    // 3. screenToTile inverse on 20 random tiles at random elevations (private elev array)
    const pe = new Float32Array(N); const r = BSU.rng.derive ? BSU.rng.derive('render-selftest', 1) : BSU.rng.fx;
    for (let k = 0; k < N; k++) pe[k] = -4 + (hash(k, 3) % 1800) / 100;
    const pcam = { x: 0, y: 1024, zoom: 1 }; const eAt = (tx, ty) => pe[ty * W + tx];
    let inv = 0;
    for (let k = 0; k < 20; k++) {
      const tx = r.int(W), ty = r.int(HGT); pcam.zoom = ZOOMS[r.int(3)]; pcam.x = (tx - ty) * 32 + r.int(100) - 50; pcam.y = (tx + ty) * 16 + r.int(100) - 50;
      // the tile center must be hit by its own tile unless a higher tile in front covers it (the contract's rule) — test with the highest-in-front check
      const s = BSU.worldToScreen(tx, ty, eAt(tx, ty), pcam, 1280, 720);
      const h = BSU.screenToWorld(s.x, s.y, pcam, 1280, 720, eAt);
      if (h && (h.tx === tx && h.ty === ty || (h.tx + h.ty > tx + ty))) inv++;
    }
    ok(inv === 20, 'screenToTile inverse on 20 tiles (' + inv + '/20)');
    // 4. chunk origin formula and containment
    const o00 = chunkOrigin(0, 0), o77 = chunkOrigin(7, 7);
    ok(o00.ox === -256 && o00.oy === -100 && o77.ox === -256 && o77.oy === 1692, 'chunk origins (0,0) → (−256, −100), (7,7) → (−256, 1692)');
    let contained = true;
    for (let cy = 0; cy < CYN && contained; cy++) for (let cx = 0; cx < CXN && contained; cx++) {
      const o = chunkOrigin(cx, cy);
      const corners = [[cx * CS, cy * CS], [cx * CS + 7, cy * CS], [cx * CS, cy * CS + 7], [cx * CS + 7, cy * CS + 7]];
      for (let c = 0; c < 4; c++) for (let e = 0; e < 2; e++) {
        const d = BSU.tileDiamond(corners[c][0], corners[c][1], e ? 14 : -4);
        if (d.x3 < o.ox || d.x1 > o.ox + CW || d.y0 < o.oy || d.y2 > o.oy + CHH) contained = false;   // (the 416-px canvas; an edge chunk's extra 80 px is only skirt)
      }
    }
    ok(contained, 'every corner tile of every chunk projects inside its 512×416 canvas at elev −4 and 14');
    // 5. visibleTiles spans
    const vr = { x0: 0, y0: 0, x1: 0, y1: 0 }; const c32 = { x: 0, y: 1024, zoom: 1 };
    visibleRect(c32, 1280, 720, vr);
    ok(vr.x0 <= 32 && vr.x1 >= 32 && vr.y0 <= 32 && vr.y1 >= 32, 'visibleTiles contains (32,32) at 1×');
    ok((vr.x1 - vr.x0) <= 50 && (vr.y1 - vr.y0) <= 50, 'visibleTiles at 1× spans ≤ 50 tiles (' + (vr.x1 - vr.x0) + '×' + (vr.y1 - vr.y0) + '; the iso bounding rect of a 1280×720 view is ~44, not 30 — see INTEGRATION_NOTES)');
    c32.zoom = 0.5; visibleRect(c32, 1280, 720, vr);
    ok((vr.x1 - vr.x0) >= 40 && (vr.y1 - vr.y0) >= 40, 'visibleTiles at 0.5× spans ≥ 40 tiles');
    // 6. building variant table
    const V = M.variantOf;
    ok(V({ built: 0.5 }) === SPR.SCAFFOLD && M.frameOf({ built: 0.5 }, SPR.SCAFFOLD) === 1, 'built .5 → SCAFFOLD frame 1');
    ok(V({ ruin: true }) === SPR.RUIN, 'ruin → RUIN');
    ok(V({ hp: 0.8, tarp: true }) === SPR.DAMAGED, 'hp .8 + tarp → DAMAGED');
    ok(V({ pilings: true }, { phase: SKY.DUSK, effective: 1 }) === (SPR.PILINGS | SPR.NIGHT), 'pilings at Dusk, effective → PILINGS|NIGHT');
    ok(V({ pilings: true, blackout: true }, { phase: SKY.NIGHT, effective: 1 }) === SPR.PILINGS, 'blackout suppresses NIGHT');
    ok(V({ tier: 2 }) === (2 << SPR.TIER_SHIFT), 'tier 2 → 2 << 5');
    ok(V({ data: { boardedUntil: 10 } }, { day: 5 }) === SPR.BOARDED && V({ data: { boardedUntil: 4 } }, { day: 5 }) === 0, 'BOARDED while boardedUntil ≥ day');
    // 7. perf finite before any frame
    const p = M.perf();
    ok(Number.isFinite(p.frameMs) && Number.isFinite(p.drawCalls) && Number.isFinite(p.memMB) && Number.isFinite(p.chunks) && Number.isFinite(p.hydroActive) && Number.isFinite(p.particles), 'perf() finite');
    // pass registry sanity
    ok(passes.length >= 3 && passes.every((q, i, arr) => i === 0 || arr[i - 1].order <= q.order), 'pass registry ordered');
    // render_fx's tests
    for (let k = 0; k < M._tests.length; k++) { const fn = M._tests[k]; if (typeof fn === 'function') { const res = fn(); if (res && res.notes) notes.push(res.notes); if (res && res.ok === false) A(false, 'render_fx test ' + k + ' failed: ' + (res.notes || '')); } }
    notes.push((Date.now() - t0) + ' ms, ' + passes.length + ' passes');
    return { ok: true, notes: notes.join('; ') };
  };
})();
