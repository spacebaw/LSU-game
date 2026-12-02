'use strict';
// =============================================================================
// BAYOU STATE — agents.js → BSU.agents
// Owner of: state.agents[] (not saved), state.vehicles[] (not saved), tiles.wear
// (+1 per off-path crossing; terrain decays), the route cache, the A* request
// queue, the day-sample accumulators and the class-attendance counters.
// Implements GDD §7 (student life: counts, sky-phase schedule, A* + route cache,
// reactions, sampling, class attendance, desire lines, arrivals), §6.3 (flee),
// §6.4 (slap), §6.6 (heat walk mult, shade), §6.1.6/§6.1.10 (wade, tube),
// §6.2 (shelter, evacuation, Cajun Navy), §8 (game-day buses, foam fingers,
// cheering), §9.2 (festival props), §10.1 (the founding arrival), §14.1 (names).
// Contract: ARCHITECTURE.md §5.8, §2.11, §5.1 step 6, D15, D27, D41, D42, D46, D54.
//
// Direction convention (shared with sprites_entities): dir 0 = moving +tx,
// 1 = +ty, 2 = −tx, 3 = −ty.  Walk classes: 0 blocked, 1 path, 2 dry, 3 wet,
// 4 wading; a DEBRIS-flagged tile keeps its class and doubles the A* step cost.
// Every random draw of the sim goes through BSU.rng.sim (or a stream from
// BSU.rng.derive for regeneration); the module holds no state of its own beyond
// per-game caches that are rebuilt in reset (D46).
// =============================================================================
(function () {
  const BSU = window.BSU;
  const M = (BSU.agents = BSU.agents || {});
  const P = BSU.params.agents;
  const PH = BSU.params.heat;
  const PS = BSU.params.storm;
  let W = 64, H = 64, N = 4096;
  // A* scratch (4-connected, Manhattan heuristic, binary heap, generation counters) — sized to the live map
  let gScore, fScore, parent, seenGen, closedGen, heap;
  let heapN = 0, gen = 0;
  BSU.onMap(function (m) { W = m.W; H = m.H; N = m.N; gScore = new Float32Array(N); fScore = new Float32Array(N); parent = new Int32Array(N); seenGen = new Uint32Array(N); closedGen = new Uint32Array(N); heap = new Int32Array(N + 1); heapN = 0; gen = 0; });   // L1: the live map size (refreshed inside BSU.setMap, before any allocation)
  const T = BSU.T, SKY = BSU.SKY, FLAG = BSU.FLAG, EV = BSU.EV, STORM = BSU.STORM;

  // Constants the GDD states in prose but BSU.params does not carry (noted in
  // docs/INTEGRATION_NOTES.md under '## agents.js').
  const C = {
    dayPhaseTicks: BSU.SKY_TICKS[SKY.DAY],   // energy drains fully across one Day phase (params.agents.energyDrain = 1)
    energyRestoreHome: 0.01,   // per tick while inside the home
    energyPoboy: 0.5,          // restored on passing a Po'boy Shack
    diningReach: 14,           // P6: a student turned away over throughput tries another kitchen within this many tiles (Manhattan), else skips lunch
    skipPenalty: (BSU.params.econ.menu && BSU.params.econ.menu.skipPenalty) || 1,   // P6: the life-sample penalty of a skipped lunch (params.econ.menu.skipPenalty)
    wetGainWade: 0.01,         // per tick in ≥ .3 ft
    wetGainRain: 0.002,        // per tick outside in rain
    wetDecay: 0.005,           // per tick when dry
    bittenPerMosq: 0.01,       // bitten += mosq × this per tick
    slapTicks: 10, slapCooldown: 100,
    cheerTicks: 20,
    splashEvery: 5,
    fleeDistance: 3,
    waveTicks: 20,
    pirogueTicks: 40,          // 4 s glide (§10.1)
    pirogueCapacity: 50,       // pirogues = clamp(ceil(count/50), 1, 3)
    watchSpeedMult: 1.2,       // "students walk faster" on watch days
    debrisSpeedMult: 0.5,
    queueCap: 600,
    routeCacheCap: 2000,
    missTicks: 50,             // an unreachable (from,to,grid) is remembered this long
    evacuateTicks: 100,        // agents despawn over 1 day during an evacuation
    crewN: 3,
    capTossTick: 100,          // graduation set-piece tick of the cap toss
    foggerTicks: 60, foggerRadius: 8,
    cajunNavyTicks: 300,       // 3 days
    busLoopSpeed: 5,           // tiles/s
    mood: { flee: -0.3, wet: -0.2, bitten: -0.2, tube: 0.1, cheer: 0.2, base: 0.6 },
    invalidateBurst: 200,      // more tile changes than this in one tick → drop the whole route cache
    maxRouteFails: 3,          // an arrival whose goal is unreachable lands where it is (no teleport)
    idleWanderP: 0.02          // per-tick chance an idle agent picks a new idle spot
  };
  const ACADEMIC = ['lecture_hall', 'founders_hall', 'library', 'engineering', 'coastal_institute',
    'univ_college', 'business_college', 'education_college', 'masscomm_school', 'humanities_college', 'art_college', 'music_college', 'ag_college', 'science_college', 'honors_college', 'grad_school', 'law_center', 'vet_school', 'computer_lab'];   // colleges pass: the new halls with seats are class halls too
  const HOUSING = ['dorm', 'res_tower', 'greek_house', 'bunkhouse', 'suites'];   // P7: the economy and premium tiers house students too
  const DINING = ['dining_hall', 'union', 'poboy'];
  const SPEED_BY_CLASS = [0, P.speed.path / 10, P.speed.dry / 10, P.speed.wet / 10, P.speed.wading / 10];
  const PM = P.move;                                  // movement pass (params.agents.move)
  const DIRV = [[1, 0], [0, 1], [-1, 0], [0, -1]];    // dir 0..3 → unit step in (tx, ty)
  const TWO_PI = Math.PI * 2;
  /** per-ring offsets (in cells) of the standing-spot search around a target tile centre: ring k is the square annulus [−k−1, k]² (the centre sits on a cell corner, so ring 0 is the 4 nearest cells) */
  const SPOT_RINGS = (function () {
    const out = [];
    for (let k = 0; k <= PM.spotRings; k++) {
      const ring = [];
      for (let oy = -k - 1; oy <= k; oy++) for (let ox = -k - 1; ox <= k; ox++) if (ox === -k - 1 || ox === k || oy === -k - 1 || oy === k) ring.push(ox, oy);
      out.push(ring);
    }
    return out;
  })();
  const GOAL_TEXT = { class: 'Walking to class', dining: 'Heading to lunch', idle: 'Hanging out', home: 'Heading home', shelter: 'Heading to shelter', event: 'Going to the game', poboy: "Po'boy run", library: 'Studying late', parade: 'Watching the parade', graduation: 'Graduating', visit: 'Out and about' };
  const PL = P.life;                                  // campus life pass (params.agents.life)
  const PHASE_START = (function () { const out = [0]; for (let k = 0; k < 4; k++) out.push(out[k] + BSU.SKY_TICKS[k]); return out; })();   // cycle tick at which each sky phase starts
  const MEAL = { breakfast: 1, lunch: 2, dinner: 4 };
  const VISIT_TEXT = { union: 'At the Union', library: 'In the Library', rec_center: 'At the Rec Center', greek_house: 'On Greek Row' };

  // ---------------------------------------------------------------------------
  // Injectable dependencies (§10.6): selfTest swaps these for stubs and a recorder
  // ---------------------------------------------------------------------------
  M._deps = { emit: function (name, payload) { return BSU.events.emit(name, payload); } };
  function dep(name) { const d = M._deps[name]; return d !== undefined && d !== null ? d : BSU[name]; }
  function emit(name, payload) { try { M._deps.emit(name, payload); } catch (e) { if (BSU.SELFTEST) throw e; BSU.error('agents', 'emit:' + name, e); } }
  function guard(where, fn) { try { return fn(); } catch (e) { if (BSU.SELFTEST) throw e; BSU.error('agents', where, e); return undefined; } }

  // ---------------------------------------------------------------------------
  // Per-game closure context (rebuilt in reset; swapped by selfTest; self-heals
  // when called with a root it has not seen — §1)
  // ---------------------------------------------------------------------------
  function newCtx() {
    return {
      root: null,
      // A* / routes
      routeCache: new Map(),      // key → {route, x0, y0, x1, y1}
      missCache: new Map(),       // key → tick it was found unreachable
      queue: [],                  // FIFO of keys
      queued: new Map(),          // key → {from, to, grid, gator}
      searches: 0, budgetTick: -1,
      invalidations: 0, invalidateTick: -1,
      queueDropLogged: false,
      // sampling
      acc: { life: 0, green: 0, mosq: 0, heat: 0, n: 0 },
      lastSample: { life: 0, green: 0, mosq: 0, heat: 0, n: 0 },
      // class attendance
      assigned: 0, reached: 0, lastAttendance: 1,
      // P6 dining throughput: agents served per kitchen today (building id → count) and the day's skips; reset at Dawn
      served: new Map(), skips: 0, turnedAway: 0, poboyRuns: new Map(),
      // desire lines
      wornToday: new Uint8Array(N), wornList: [], reportedYesterday: new Uint8Array(N), desireLineDay: -1,
      // schedule
      lastPhase: -1, lastGame: false, lastSetPiece: null, homesDirty: true, pathsDirty: true, pathTiles: null,
      sheltering: false, evacuating: false, beads: false, cheerUntil: -1, capToss: false,
      pendingArrivals: [], pendingBuses: null, releaseShelter: false,
      // building-derived caches (rebuilt when homesDirty)
      doorCache: new Map(), homes: null, idleSpots: null, shadeSpots: null,
      arrivals: new Map(), nextArrival: 1,
      visible: { x0: 0, y0: 0, x1: W - 1, y1: H - 1 },
      // movement pass: per-tick spatial hash (tile → linked list of agent indices + 1) for local avoidance, and the standing-spot occupancy
      // map (a 0.5-tile cell grid; a cell is taken when occ[cell] === occGen, so "clearing" it is one increment)
      jit: new Float32Array(Math.ceil(W / PM.spotPitch) * Math.ceil(H / PM.spotPitch) * 2).fill(9),
      gX: new Float64Array(64), gY: new Float64Array(64), gI: new Int32Array(64),   // gator positions for the flee test
      cellHead: new Int32Array(N), cellNext: new Int32Array(512),
      occW: Math.ceil(W / PM.spotPitch), occ: new Uint32Array(Math.ceil(W / PM.spotPitch) * Math.ceil(H / PM.spotPitch)), occGen: 1,
      places: [], plantTiles: [], placeTick: -1, placeIdx: null, placeSeen: new Map(), placeSent: new Map(), placeSlow: new Map(),   // movement and scale pass (S6): the buildings students visit (rebuilt with the caches), a tick's head count, building id → the tick somebody last arrived
      hv: new Map(), hdoor: new Map()   // habitat pass: Tiger Habitat id → {n, x, y, total} the students standing at its glass this tick and everyone committed to it (rebuilt by buildGrids; render reads it for Roux); door tile → habitat id
    };
  }
  let X = newCtx();
  function ensure(state) {
    if (X.root !== state) { X = newCtx(); X.root = state; }
    return X;
  }

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------
  function isInt(v) { return typeof v === 'number' && Number.isFinite(v) && Math.floor(v) === v; }
  function validTile(i) { return isInt(i) && i >= 0 && i < N; }
  function fin(v, d) { return (typeof v === 'number' && Number.isFinite(v)) ? v : d; }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function cheb(ax, ay, bx, by) { return Math.max(Math.abs(ax - bx), Math.abs(ay - by)); }
  function hashFrac(id, salt) { return BSU.rng.hash(id | 0, salt | 0) / 4294967296; }
  /** the stable lateral offset of an agent id, uniform in ±latMax (a hash of the id: no rng draw, nothing to save) */
  function latOf(id) { return (hashFrac(id, 0x4c41) * 2 - 1) * PM.latMax; }
  const LAT_SCALE = [1, PM.latPathScale, 1, PM.latBoardScale];   // by surface kind: none, path, road, boardwalk
  /** the factor on the lateral offset on a surface kind (a path is narrower than ±latMax) */
  M.latScale = function (surface) { return surface >= 1 && surface <= 3 ? LAT_SCALE[surface] : 1; };
  function effLat(state, a) { return a.lat * M.latScale(state.tiles.surface[agentTile(a)]); }
  function catalogRow(type) { const D = dep('data'); return D && D.catalog ? D.catalog[type] : null; }
  function effectOf(type, key) { const r = catalogRow(type); return (r && r.effects && typeof r.effects[key] === 'number') ? r.effects[key] : 0; }
  /** more buildings pass: the same read for a PLACED building: its row's effects with its current tier laid over them (buildings.effectsOf) */
  function effectsOfB(b) { const B = dep('buildings'); const e = (B && typeof B.effectsOf === 'function') ? B.effectsOf(null, b) : null; if (e) return e; const r = b && catalogRow(b.type); return (r && r.effects) || {}; }
  function effectOfB(b, key) { const e = effectsOfB(b)[key]; return typeof e === 'number' ? e : 0; }
  function isComplete(b) { return b && !b.ruin && fin(b.built, 0) >= 1; }
  function effective(state, b) {
    const B = dep('buildings');
    if (!isComplete(b)) return 0;
    if (B && typeof B.effective === 'function') { const e = B.effective(state, b.id); return typeof e === 'number' && Number.isFinite(e) ? e : 0; }
    return b.flooded ? 0 : 1;
  }
  function listBuildings(state, type) {
    const B = dep('buildings');
    let arr = null;
    if (B && typeof B.list === 'function') arr = B.list(state, type);
    else arr = (state.buildings || []).filter(function (b) { return b && (!type || b.type === type); });
    return Array.isArray(arr) ? arr : [];
  }
  function getBuilding(state, id) {
    const B = dep('buildings');
    if (B && typeof B.get === 'function') return B.get(state, id) || null;
    return (isInt(id) && id >= 0 && state.buildings && state.buildings[id]) || null;
  }
  function footprint(b) { return BSU.footprintTiles(b.tx, b.ty, b.w, b.h) || []; }
  /** first edge tile with walk > 0 (north row, south row, west, east); the south-corner tile as a last resort */
  function doorTile(state, b) {
    if (!b) return -1;
    const cached = X.doorCache.get(b.id);
    if (cached !== undefined && cached >= 0) return cached;
    const walk = state.tiles.walk;
    const edges = BSU.edgeTiles(b.tx, b.ty, b.w, b.h);
    let door = -1;
    // prefer the south row (the front door) then any walkable edge tile
    for (let k = 0; k < edges.length; k++) { const e = edges[k]; if (walk[e] > 0 && BSU.ty(e) === b.ty + b.h) { door = e; break; } }
    if (door < 0) for (let k = 0; k < edges.length; k++) { if (walk[edges[k]] > 0) { door = edges[k]; break; } }
    if (door < 0 && edges.length) door = edges[0];
    if (door < 0) door = BSU.idx(BSU.clamp(b.tx, 0, W - 1), BSU.clamp(b.ty, 0, H - 1));
    X.doorCache.set(b.id, door);
    return door;
  }
  function foundersFront(state) {
    const f = state.plot && state.plot.founders ? state.plot.founders : { tx: 51, ty: 7 };
    const tx = BSU.clamp(fin(f.tx, 51) + 1, 0, W - 1), ty = BSU.clamp(fin(f.ty, 7) + 3, 0, H - 1);
    return BSU.idx(tx, ty);
  }
  function nearestBuildingTile(b, tx, ty) {
    const cx = BSU.clamp(tx, b.tx, b.tx + b.w - 1), cy = BSU.clamp(ty, b.ty, b.ty + b.h - 1);
    return cheb(tx, ty, cx, cy);
  }
  function skyPhase(state) {
    const Wd = dep('weather');
    if (Wd && typeof Wd.sky === 'function') { const s = Wd.sky(state); if (s && isInt(s.phase)) return s.phase; }
    return isInt(state.sky.phase) ? state.sky.phase : SKY.DAWN;
  }
  function heatInfo(state) {
    const Wd = dep('weather');
    if (Wd && typeof Wd.heat === 'function') { const h = Wd.heat(state); if (h) return { index: fin(h.index, 80), advisory: !!h.advisory }; }
    const idx = fin(state.weather.heat, 80);
    return { index: idx, advisory: idx >= PH.advisory };
  }
  function raining(state) {
    const Wd = dep('weather');
    if (Wd && typeof Wd.raining === 'function') return !!Wd.raining(state);
    return !!(state.weather && state.weather.event);
  }
  function stormPhase(state) {
    const Wd = dep('weather');
    let s = null;
    if (Wd && typeof Wd.storm === 'function') s = Wd.storm(state); else s = state.storms ? state.storms.current : null;
    return s ? fin(s.phase, STORM.NONE) : STORM.NONE;
  }
  function timerActive(state, id) {
    const Pr = dep('progress');
    if (Pr && typeof Pr.timer === 'function') return !!Pr.timer(state, id);
    const ts = state.progress && state.progress.timers;
    if (!Array.isArray(ts)) return false;
    for (let k = 0; k < ts.length; k++) if (ts[k] && ts[k].id === id) return true;
    return false;
  }
  function semester(state) {
    const Wd = dep('weather');
    if (Wd && typeof Wd.date === 'function') { const d = Wd.date(state); if (d && d.semester) return d.semester; }
    return BSU.dayParts(fin(state.calendar.day, 0)).semester;
  }
  function calDay(state) { return fin(state.calendar.day, 0); }
  function summerAbsent(state, id) {
    return semester(state) === 'summer' && !timerActive(state, 'summerSession') && (id % 100) >= Math.round(P.summerShare * 100);
  }
  function tileInfo(state, tx, ty) { return { i: BSU.idx(tx, ty), tx: tx, ty: ty }; }
  function gators(state) {
    const Wl = dep('wildlife');
    let g = null;
    if (Wl && typeof Wl.gators === 'function') g = Wl.gators(state); else g = state.gators;
    return Array.isArray(g) ? g : [];
  }
  function mosqAt(state, i) { const v = state.tiles.mosq[i]; return Number.isFinite(v) ? v : 0; }
  function depthAt(state, i) { const v = state.tiles.depth[i]; return Number.isFinite(v) ? v : 0; }
  /** water pass (N15, "NPCs don't know how to use bridges"): the water a WALKER is in. On a deck — a Boardwalk or a Pedestrian Bridge anywhere, a road
   *  over water or over the marsh bank of its span — it is 0: the bed's depth used to count, so everyone crossing a bridge was put in the WADE state
   *  (wading pace, the splash animation and its particles, wet clothes, an inner tube) for as long as they were on it. A deck the surge has overtopped
   *  is walk class 0 and is not routed over at all. */
  function wadeDepth(state, i) {
    const d = depthAt(state, i); if (d < WADE_FT) return d;
    const sf = state.tiles.surface[i];
    if (sf === BSU.SURF.BOARDWALK || sf === BSU.SURF.BRIDGE) return 0;
    if (sf === BSU.SURF.ROAD || sf === BSU.SURF.PATH) { const t = state.tiles.type[i]; if (t === T.OPEN_WATER || t === T.BAYOU || t === T.MARSH || (state.tiles.flags[i] & (FLAG.OPEN_WATER | FLAG.BAYOU))) return 0; }
    return d;
  }
  const WADE_FT = BSU.params.hydro.thresholds.wading;

  /** walk-class speed in tiles per tick at 1× (§5.8): class 1 → .4, 2 → .24, 3 → .16, 4 → .12; mods {advisory, watch, debris} */
  M.stepSpeed = function (cls, mods) {
    const c = isInt(cls) && cls >= 0 && cls <= 4 ? cls : 0;
    let v = SPEED_BY_CLASS[c];
    if (mods) {
      if (mods.advisory) v *= PH.walkMult;
      if (mods.watch) v *= C.watchSpeedMult;
      if (mods.debris) v *= C.debrisSpeedMult;
    }
    return v;
  };
  /** the shared direction mapping: +tx → 0, +ty → 1, −tx → 2, −ty → 3 */
  M.dirOf = function (dx, dy) {
    if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 0 : 2;
    return dy > 0 ? 1 : 3;
  };

  // ---------------------------------------------------------------------------
  // A* (4-connected, Manhattan heuristic, binary heap, generation counters)
  // ---------------------------------------------------------------------------
  function heapPush(i) {
    let k = ++heapN; heap[k] = i;
    while (k > 1) { const p = k >> 1; if (fScore[heap[p]] <= fScore[heap[k]]) break; const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; }
  }
  function heapPop() {
    const top = heap[1]; heap[1] = heap[heapN--];
    let k = 1;
    for (;;) {
      const l = k << 1, r = l + 1; let m = k;
      if (l <= heapN && fScore[heap[l]] < fScore[heap[m]]) m = l;
      if (r <= heapN && fScore[heap[r]] < fScore[heap[m]]) m = r;
      if (m === k) break;
      const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
    }
    return top;
  }
  /** step cost onto tile i for a grid; 0 = impassable */
  function stepCost(state, i, grid, gator) {
    if (grid === 'walk') {
      const c = state.tiles.walk[i];
      if (!c) return 0;
      return (state.tiles.flags[i] & FLAG.DEBRIS) ? c * P.debrisCostMult : c;
    }
    if (grid === 'road') return state.tiles.surface[i] === BSU.SURF.ROAD ? 1 : 0;
    if (grid === 'gator') {
      const Wl = dep('wildlife');
      let ok = true;
      if (Wl && typeof Wl.gatorGridPassable === 'function') ok = !!Wl.gatorGridPassable(state, i, gator);
      else ok = state.tiles.owner[i] < 0 && state.tiles.surface[i] !== BSU.SURF.FENCE;
      if (!ok) return 0;
      const t = state.tiles.type[i], fl = state.tiles.flags[i];
      return (t === T.OPEN_WATER || t === T.BAYOU || t === T.MARSH || (fl & (FLAG.OPEN_WATER | FLAG.BAYOU))) ? 1 : 2;
    }
    if (grid === 'water') {   // internal: Cajun Navy boats
      const t = state.tiles.type[i], fl = state.tiles.flags[i];
      return (t === T.OPEN_WATER || t === T.BAYOU || t === T.POND || (fl & (FLAG.OPEN_WATER | FLAG.BAYOU)) || depthAt(state, i) >= BSU.params.hydro.thresholds.wading) ? 1 : 0;
    }
    return 0;
  }
  /** synchronous A*; returns the tile list from → to inclusive, or null when unreachable */
  function astar(state, from, to, grid, gator) {
    if (!validTile(from) || !validTile(to)) return null;
    if (from === to) return [from];
    if (!stepCost(state, to, grid, gator)) return null;
    gen = (gen + 1) >>> 0; if (gen === 0) { seenGen.fill(0); closedGen.fill(0); gen = 1; }
    heapN = 0;
    const tx1 = (to % W), ty1 = ((to / W) | 0);
    gScore[from] = 0; fScore[from] = Math.abs(((from % W)) - tx1) + Math.abs((((from / W) | 0)) - ty1); parent[from] = -1; seenGen[from] = gen;
    heapPush(from);
    let expansions = 0;
    while (heapN > 0) {
      const cur = heapPop();
      if (closedGen[cur] === gen) continue;
      closedGen[cur] = gen;
      if (cur === to) {
        const out = []; let k = to;
        while (k !== -1) { out.push(k); k = parent[k]; }
        out.reverse();
        return out;
      }
      if (++expansions > N) break;
      const cx = (cur % W), cy = ((cur / W) | 0), g0 = gScore[cur];
      for (let d = 0; d < 4; d++) {
        let nx = cx, ny = cy;
        if (d === 0) ny--; else if (d === 1) nx++; else if (d === 2) ny++; else nx--;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (closedGen[n] === gen) continue;
        const c = stepCost(state, n, grid, gator);
        if (!c) continue;
        const g = g0 + c;
        if (seenGen[n] === gen && g >= gScore[n]) continue;
        seenGen[n] = gen; gScore[n] = g; parent[n] = cur;
        fScore[n] = g + Math.abs(nx - tx1) + Math.abs(ny - ty1);
        heapPush(n);
      }
    }
    return null;
  }
  function routeKey(from, to, grid) { return from + ':' + to + ':' + grid; }
  function storeRoute(key, route) {
    let x0 = 63, y0 = 63, x1 = 0, y1 = 0;
    for (let k = 0; k < route.length; k++) { const t = route[k], tx = (t % W), ty = ((t / W) | 0); if (tx < x0) x0 = tx; if (tx > x1) x1 = tx; if (ty < y0) y0 = ty; if (ty > y1) y1 = ty; }
    if (X.routeCache.size >= C.routeCacheCap) { const oldest = X.routeCache.keys().next().value; X.routeCache.delete(oldest); }
    X.routeCache.set(key, { route: route, x0: x0, y0: y0, x1: x1, y1: y1 });
  }
  function resetBudget(state) {
    const t = fin(state.tick, 0);
    if (X.budgetTick !== t) { X.budgetTick = t; X.searches = 0; }
  }
  /** run one search now and record the result (cache or miss) */
  function compute(state, from, to, grid, gator, key) {
    X.searches++;
    const r = astar(state, from, to, grid, gator);
    if (r) { X.missCache.delete(key); storeRoute(key, r); }
    else X.missCache.set(key, fin(state.tick, 0));
    return r;
  }
  function drainQueue(state) {
    resetBudget(state);
    while (X.queue.length && X.searches < P.maxAstarPerTick) {
      const key = X.queue.shift();
      const req = X.queued.get(key);
      X.queued.delete(key);
      if (!req || X.routeCache.has(key)) continue;
      compute(state, req.from, req.to, req.grid, req.gator, key);
    }
  }

  /** A* with the per-tick budget and the keyed queue (D54). null = queued/unreachable; the caller retries next tick. */
  M.route = function (state, fromI, toI, grid, gator) {
    return guard('route', function () {
      if (!state || !state.tiles) return null;
      ensure(state);
      grid = (grid === 'gator' || grid === 'road' || grid === 'water') ? grid : 'walk';
      if (!validTile(fromI) || !validTile(toI)) return null;
      const key = routeKey(fromI, toI, grid);
      const hit = X.routeCache.get(key);
      if (hit) { X.routeCache.delete(key); X.routeCache.set(key, hit); return hit.route; }   // LRU touch
      const tick = fin(state.tick, 0);
      const miss = X.missCache.get(key);
      if (miss !== undefined) { if (tick - miss < C.missTicks) return null; X.missCache.delete(key); }
      resetBudget(state);
      if (X.searches < P.maxAstarPerTick) return compute(state, fromI, toI, grid, gator, key);
      if (!X.queued.has(key)) {
        if (X.queue.length >= C.queueCap) {
          const dropped = X.queue.shift(); X.queued.delete(dropped);
          if (!X.queueDropLogged) { X.queueDropLogged = true; BSU.error('agents', 'route:queueFull', new Error('A* queue exceeded ' + C.queueCap + ' keys; oldest dropped')); }
        }
        X.queue.push(key); X.queued.set(key, { from: fromI, to: toI, grid: grid, gator: gator });
      }
      return null;
    }) || null;
  };
  /** an A* that runs NOW (bypasses the queue); selfTest and this module only — never the tutorial path layer (D57) */
  M.routeSync = function (state, fromI, toI, grid, gator) {
    return guard('routeSync', function () {
      if (!state || !state.tiles) return null;
      ensure(state);
      grid = (grid === 'gator' || grid === 'road' || grid === 'water') ? grid : 'walk';
      if (!validTile(fromI) || !validTile(toI)) return null;
      const key = routeKey(fromI, toI, grid);
      const hit = X.routeCache.get(key);
      if (hit) return hit.route;
      const r = astar(state, fromI, toI, grid, gator);
      if (r) { X.missCache.delete(key); storeRoute(key, r); }
      return r;
    }) || null;
  };
  /** drop every cached route whose bounding box contains tile i (tile:changed) */
  M.invalidateRoutes = function (state, i) {
    guard('invalidateRoutes', function () {
      if (state) ensure(state);
      if (!validTile(i)) return;
      const tick = state ? fin(state.tick, 0) : 0;
      if (X.invalidateTick !== tick) { X.invalidateTick = tick; X.invalidations = 0; }
      X.doorCache.clear();
      X.missCache.clear();
      if (++X.invalidations > C.invalidateBurst) { X.routeCache.clear(); return; }
      const tx = (i % W), ty = ((i / W) | 0);
      const dead = [];
      X.routeCache.forEach(function (e, key) { if (tx >= e.x0 && tx <= e.x1 && ty >= e.y0 && ty <= e.y1) dead.push(key); });
      for (let k = 0; k < dead.length; k++) X.routeCache.delete(dead[k]);
    });
  };

  // ---------------------------------------------------------------------------
  // Population: count, the generator, homes/classes, regenerate, reconcile
  // ---------------------------------------------------------------------------
  /** D15: students > 0 ? min(300, 40 + floor(students/25)) : 0 — pure over economy.students */
  M.count = function (state) {
    const s = state && state.economy ? fin(state.economy.students, 0) : 0;
    if (s <= 0) return 0;
    return Math.min(P.cap, P.base + Math.floor(s / P.perStudents));
  };
  function liveCount(state) { let n = 0; const A = state.agents; for (let k = 0; k < A.length; k++) if (A[k] && A[k].state !== 'GONE') n++; return n; }
  function present(a) { return a && a.state !== 'GONE' && !a.arrival; }

  /** housing rows complete (built ≥ 1, not ruin) with beds; academic rows with seats — rebuilt when homesDirty */
  function refreshBuildingCaches(state) {
    if (!X.homesDirty && X.homes) return;
    X.homesDirty = false;
    X.doorCache.clear();
    const homes = [], classes = [], dining = [], poboys = [], idle = [], shade = [], greek = [], union = [], library = [], rec = [], venues = [];
    const all = listBuildings(state);
    let totalBeds = 0;
    for (let k = 0; k < all.length; k++) {
      const b = all[k];
      if (!b || !isComplete(b)) continue;
      if (HOUSING.indexOf(b.type) >= 0) { const beds = Math.max(1, effectOfB(b, 'beds')); homes.push({ b: b, beds: beds }); totalBeds += beds; if (b.type === 'greek_house') greek.push(b); }
      if (ACADEMIC.indexOf(b.type) >= 0 && effectOfB(b, 'seats') > 0) classes.push(b);
      if (DINING.indexOf(b.type) >= 0) dining.push(b);
      if (b.type === 'poboy') poboys.push(b);
      if (b.type === 'quad' || b.type === 'union' || b.type === 'rec_center' || b.type === 'tiger_habitat' || b.type === 'bell_tower') idle.push(b);   // selfies at the Habitat / Bell Tower are idle-target flavor
      if (b.type === 'union') union.push(b);
      if (b.type === 'library') library.push(b);
      if (b.type === 'rec_center') { rec.push(b); shade.push(b); }
      if (b.type === 'stadium' || (b.type === 'practice_field' && fin(b.tier, 0) >= 1)) venues.push(b);
    }
    // oak neighbours (veg oaks stage ≥ 1) are idle spots and shade spots
    const oakTiles = [];
    const veg = Array.isArray(state.veg) ? state.veg : [];
    for (let k = 0; k < veg.length; k++) {
      const v = veg[k];
      if (!v || v.type !== 'oak' || fin(v.stage, 0) < 1 || !BSU.inBounds(v.tx, v.ty)) continue;
      const nb = BSU.nbr8(BSU.idx(v.tx, v.ty));
      for (let q = 0; q < nb.length; q++) if (state.tiles.walk[nb[q]] > 0) oakTiles.push(nb[q]);
    }
    // campus life pass: lawn tiles (every Quad Lawn tile a student may stand on), building fronts (the door tile of every place people gather at, and
    // the two tiles beside it), the path network's tiles (strolls)
    const lawnTiles = [], fronts = [], pathTiles = [], walk = state.tiles.walk, surf = state.tiles.surface;
    for (let k = 0; k < all.length; k++) {
      const b = all[k];
      if (!b || !isComplete(b)) continue;
      if (b.type === 'quad') { const fpq = footprint(b); for (let q = 0; q < fpq.length; q++) if (walk[fpq[q]] > 0) lawnTiles.push(fpq[q]); }
      if (FRONTS[b.type]) { const d = doorTile(state, b); if (d >= 0 && walk[d] > 0) { fronts.push(d); const nb = BSU.nbr4(d); for (let q = 0; q < nb.length; q++) if (walk[nb[q]] > 0 && state.tiles.owner[nb[q]] < 0) fronts.push(nb[q]); } }
    }
    if (X.pathsDirty || !X.pathTiles) { X.pathsDirty = false; for (let i = 0; i < N; i++) { const s8 = surf[i]; if ((s8 === BSU.SURF.PATH || s8 === BSU.SURF.BOARDWALK) && walk[i] > 0) pathTiles.push(i); } X.pathTiles = pathTiles; }
    if (!fronts.length) { const ff = foundersFront(state); if (walk[ff] > 0) fronts.push(ff); }
    // movement and scale pass (S6): every complete building whose row has a `visit` and whose edge a path touches is a place students go to (the
    // habitat keeps its own kind and cells); a planted tree or shrub with a path beside it is one too
    const places = [], plantTiles = [];
    for (let k = 0; k < all.length; k++) {
      const b = all[k]; if (!b || !isComplete(b) || b.type === 'tiger_habitat') continue;
      const row = catalogRow(b.type), v = row && row.visit; if (!v) continue;
      const acc = accessEdges(state, b); if (!acc.length) continue;
      places.push({ b: b, v: v, edges: acc, out: v.how !== 'enter' && v.how !== 'shift', n: 0 });
    }
    // a tree or shrub the player planted beside a path is a place too (at most PL.plantPlaces of them, spread over the list): a stand-in "building" of one tile
    let nPlant = 0; for (let k = 0; k < veg.length; k++) { const v = veg[k]; if (v && v.planted && PLANT_ROW[v.type]) nPlant++; }
    const stride = Math.max(1, Math.ceil(nPlant / Math.max(1, PL.plantPlaces)));
    for (let k = 0, seenP = 0; k < veg.length; k++) {
      const v = veg[k];
      if (!v || !v.planted || !PLANT_ROW[v.type] || !BSU.inBounds(v.tx, v.ty)) continue;
      if ((seenP++ % stride) !== 0) continue;
      const row = catalogRow(PLANT_ROW[v.type]), vis = row && row.visit; if (!vis) continue;
      const ti = BSU.idx(v.tx, v.ty), nb = BSU.nbr8(ti);
      for (let q = 0; q < nb.length; q++) { const s8 = surf[nb[q]]; if (s8 >= 1 && s8 <= 3 && walk[nb[q]] > 0) { plantTiles.push(nb[q]); places.push({ b: { id: PLANT_ID0 + ti, type: PLANT_ROW[v.type], tx: v.tx, ty: v.ty, w: 1, h: 1, plant: true, closedUntil: -1 }, v: vis, edges: [nb[q]], out: true, n: 0 }); break; } }
    }
    X.places = places; X.plantTiles = plantTiles; X.placeTick = -1;
    X.homes = { list: homes, totalBeds: totalBeds, classes: classes, dining: dining, poboys: poboys, idle: idle, greek: greek, union: union, library: library, rec: rec, venues: venues, oakTiles: oakTiles, lawnTiles: lawnTiles, fronts: fronts, pathTiles: X.pathTiles };
  }
  const PLANT_ROW = { oak: 'live_oak', cypress: 'cypress', azalea: 'azalea' }, PLANT_ID0 = 1000000;   // a planted tree's place id: PLANT_ID0 + its tile (never a building id)
  /** the tiles on a building's edge that a path, road or boardwalk lies on (walkable now): where its visitors arrive. None = no path touches it, and nobody comes */
  function accessEdges(state, b) {
    const out = [], edges = BSU.edgeTiles(b.tx, b.ty, b.w, b.h) || [], surf = state.tiles.surface, walk = state.tiles.walk;
    const f = state.plot && state.plot.founders, fx = f ? fin(f.tx, -9) : -9, fy = f ? fin(f.ty, -9) : -9;   // Founders' own ring is the root of the network (buildings.js): a neighbour across one tile of its lawn is linked without a path
    for (let k = 0; k < edges.length; k++) {
      const e = edges[k], s8 = surf[e]; if (!(walk[e] > 0)) continue;
      if ((s8 >= 1 && s8 <= 3) || s8 === BSU.SURF.BRIDGE) { out.push(e); continue; }
      const x = e % W, y = (e / W) | 0;
      if (b.type !== 'founders_hall' && x >= fx - 1 && x <= fx + 3 && y >= fy - 1 && y <= fy + 3 && !(x >= fx && x <= fx + 2 && y >= fy && y <= fy + 2) && ((x >= fx && x <= fx + 2) || (y >= fy && y <= fy + 2))) out.push(e);
    }
    return out;
  }
  const FRONTS = { founders_hall: 1, lecture_hall: 1, library: 1, engineering: 1, coastal_institute: 1, dorm: 1, res_tower: 1, greek_house: 1, bunkhouse: 1, suites: 1, dining_hall: 1, poboy: 1, union: 1, rec_center: 1, bell_tower: 1, health_center: 1 };
  /**
   * agent i's home (−1 when there is no housing): a stable point of the id in the campus's beds, so every housing building holds its share of the
   * agents. (campus life pass, N9: this was `i % totalBeds` walked down the list — with at most 300 agents against 300 beds in the first dorm,
   * EVERY agent lived in the first housing building and went to the one hall nearest it.)
   */
  function homeFor(state, i) {
    refreshBuildingCaches(state);
    const hs = X.homes.list;
    if (!hs.length) return -1;
    let t = hashFrac(i, 0x686f) * X.homes.totalBeds;
    for (let k = 0; k < hs.length; k++) { t -= hs[k].beds; if (t < 0) return hs[k].b.id; }
    return hs[hs.length - 1].b.id;
  }
  function anchorTile(state, homeId) {
    const b = getBuilding(state, homeId);
    return b ? doorTile(state, b) : foundersFront(state);
  }
  /**
   * the hall of an agent's first class (−1 if none): among the complete academic buildings with seats and effective > 0 that are no more than
   * classSpan tiles farther from the home than the nearest one (Chebyshev from the home's door), a stable draw of the agent's id weighted by
   * seats × nearness. (campus life pass, N9: it was the nearest hall alone, so every student of a dorm, and of every dorm near it, stood at one door.)
   * Without an id (`agentId` undefined) the nearest hall, as before.
   */
  function classFor(state, homeId, agentId) {
    refreshBuildingCaches(state);
    const from = anchorTile(state, homeId), tx = (from % W), ty = ((from / W) | 0);
    let best = -1, bd = 1e9;
    const cs = X.homes.classes;
    for (let k = 0; k < cs.length; k++) {
      const b = cs[k];
      if (effective(state, b) <= 0) { pickW[k] = -1; continue; }
      const d = nearestBuildingTile(b, tx, ty); pickW[k] = d;
      if (d < bd || (d === bd && b.id < best)) { bd = d; best = b.id; }
    }
    if (best < 0 || agentId === undefined) return best;
    let sum = 0;
    for (let k = 0; k < cs.length; k++) { const d = pickW[k]; if (d < 0 || d > bd + PL.classSpan) { pickW[k] = 0; continue; } const w = Math.max(1, effectOfB(cs[k], 'seats')) * nearW(d); pickW[k] = w; sum += w; }
    let r = hashFrac(agentId, 0x636c73) * sum;
    for (let k = 0; k < cs.length; k++) { if (pickW[k] <= 0) continue; r -= pickW[k]; if (r < 0) return cs[k].id; }
    return best;
  }
  /** P6: a kitchen's throughput today in AGENTS (students / day × effectiveness × agents per student; ≥ 1 when it serves anyone). buildings.menuOf → the menu's throughput; missing → the row's feeds */
  function diningCapAgents(state, b) {
    const B = dep('buildings');
    let perDay = -1;
    if (B && typeof B.menuOf === 'function') { const ms = B.menuOf(state, b.id); if (ms && Number.isFinite(ms.throughput)) perDay = ms.throughput; }
    if (perDay < 0) { const D = dep('data'); const row = D && D.catalog ? D.catalog[b.type] : null; perDay = row && row.effects ? fin(effectsOfB(b).feeds, 0) : 0; }
    const eff = effective(state, b); if (eff <= 0 || perDay <= 0) return 0;
    const students = fin(state.economy && state.economy.students, 0), n = liveCount(state);
    const ratio = students > 0 && n > 0 ? n / students : 1;
    return Math.max(1, Math.round(perDay * eff * ratio));
  }
  function diningHasRoom(state, b) { return (X.served.get(b.id) || 0) < diningCapAgents(state, b); }
  /** nearest kitchen with room today (else the nearest at all, which will turn the student away at the door); `avoid` = the id just tried, `reach` = max Manhattan tiles (−1 = any) */
  function nearestDining(state, tx, ty, avoid, reach) {
    let best = null, bd = 1e9, any = null, ad = 1e9;
    const list = X.homes.dining;
    for (let k = 0; k < list.length; k++) {
      const b = list[k];
      if (b.id === avoid || effective(state, b) <= 0) continue;
      const d = nearestBuildingTile(b, tx, ty);
      if (reach >= 0 && d > reach) continue;
      if (d < ad || (d === ad && b.id < any.id)) { ad = d; any = b; }
      if (!diningHasRoom(state, b)) continue;
      if (d < bd || (d === bd && b.id < best.id)) { bd = d; best = b; }
    }
    return best || any;
  }
  function nearestOf(state, list, tx, ty, needEffective) {
    let best = null, bd = 1e9;
    for (let k = 0; k < list.length; k++) {
      const b = list[k];
      if (needEffective && effective(state, b) <= 0) continue;
      const d = nearestBuildingTile(b, tx, ty);
      if (d < bd || (d === bd && b.id < best.id)) { bd = d; best = b; }
    }
    return best;
  }
  function walkableSpawn(state, i) {
    if (validTile(i) && state.tiles.walk[i] > 0) return i;
    if (!validTile(i)) return foundersFront(state);
    const nb = BSU.nbr8(i);
    for (let k = 0; k < nb.length; k++) if (state.tiles.walk[nb[k]] > 0) return nb[k];
    return i;
  }
  /** one Agent struct (ARCHITECTURE §2.11 + private fields); draws from stream r in a fixed order */
  function makeAgent(state, r, id, atTile) {
    const D = dep('data');
    const S = (D && D.students) || {};
    const fc = S.firstCajun || ['Beau'], fm = S.firstModern || ['Tyler'], ln = S.last || ['Boudreaux'], nk = S.nicknames || ['Tee'], mj = S.majors || ['Wetland Ecology'];
    const modern = r.chance(fin(S.modernShare, 0.25));
    const first = modern ? r.pick(fm) : r.pick(fc);
    const last = r.pick(ln);
    const nick = r.chance(fin(S.nicknameShare, 0.12)) ? r.pick(nk) : null;
    const major = r.pick(mj);
    const year = 1 + r.int(4);
    const Sp = dep('sprites');
    const look = (Sp && typeof Sp.agentLook === 'function') ? (fin(Sp.agentLook(r.next()), 0) | 0) : r.int(1 << 9);
    const home = homeFor(state, id);
    const cls = classFor(state, home, id);
    const tile = walkableSpawn(state, isInt(atTile) ? atTile : anchorTile(state, home));
    const tx = ((tile % W)) + 0.5, ty = (((tile / W) | 0)) + 0.5;
    return {
      id: id, tx: tx, ty: ty, px: tx, py: ty, dir: 1, anim: 'idle', frame: 0,
      state: 'IDLE', goal: 'idle', target: -1, route: [], routeIdx: 0, waitTicks: 0,
      home: home, cls: cls, mood: C.mood.base, energy: 1, wet: 0, bitten: 0, hungry: false,
      name: nick ? (first + ' "' + nick + '" ' + last) : (first + ' ' + last), major: major, year: year, look: look,
      prop: 'none', sample: { life: 0, green: 0, mosq: 0, heat: 0, n: 0 }, reachedClass: false,
      // private (never saved): arrival id, inside a building, timers, bookkeeping
      arrival: 0, aboard: false, inside: false, lastTile: tile, fleeUntil: -1, fleeCooldown: -1, fleeGator: -1, slapUntil: -1, slapCooldown: -1,
      cheerUntil: -1, splashTick: -1, waveUntil: -1, sitUntil: -1, tube: false, wading: false, next: null, assignedCycle: false,
      routeFails: 0, evacUntil: -1, skipClass: false, braveUntil: -1,
      // campus life pass (the day plan; rebuilt at Dawn, never saved)
      ate: 0, classDue: 1e9, classes: 0, late: false, lunchAt: PL.lunch[0] + (PL.lunch[1] - PL.lunch[0]) * hashFrac(id, 0x6c75), clique: 0,
      // movement pass (derived from the id or rebuilt each tick: agents are never saved)
      pace: 1 - PM.paceVar + 2 * PM.paceVar * hashFrac(id, 0x7a63),   // a stable walking pace, 1 ± paceVar of the table speed: a group that sets off together drifts apart
      lat: latOf(id),                      // stable lateral offset across the path width, ± params.agents.move.latMax tiles (relative to the walking direction)
      spd: 0, step: 0,                     // eased speed fraction 0..1 and the distance moved last tick (the "slower than me" test of local avoidance)
      hd: 0, sd: 0, psd: 0,                // heading of the last move (radians, tx → ty), distance walked and its value one tick ago (render drives the walk cycle with it)
      early: false, react: 0, reactPhase: 0, leaveAt: 0, leavePb: -1, spotX: -1, spotY: -1, approach: false, enter: false, linger: false, sitPlan: false, hold: 0, holdIn: false,
      view: -1,                            // habitat pass: the id of the Tiger Habitat whose glass this student stands at (−1 = none); transient, never saved
      rh: 0, rhSet: false, ox: 0, oy: 0, pw: 0, rdx: 0, rdy: 0, rs: 0   // render-only (poseAgent): eased heading, eased lateral offset, curve weight, last drawn position, interpolated stride
    };
  }
  /** re-home / re-class an agent whose buildings changed; the agent keeps its position */
  function rehome(state, a) {
    a.home = homeFor(state, a.id);   // campus life pass: the stable point in the beds, so a new dorm gets its share of residents (it used to stay empty)
    a.cls = classFor(state, a.home, a.id);
  }

  /** deterministic from rng.derive('agents', tick): exactly count(state) agents at their homes (or Founders'); vehicles cleared */
  M.regenerate = function (state) {
    guard('regenerate', function () {
      if (!state || !state.tiles) return;
      ensure(state);
      X.homesDirty = true; refreshBuildingCaches(state);
      X.arrivals.clear(); X.pendingArrivals.length = 0;
      const r = BSU.rng.derive('agents', fin(state.tick, 0));
      const n = M.count(state);
      const arr = [];
      for (let i = 0; i < n; i++) {
        const a = makeAgent(state, r, i, undefined);
        if (summerAbsent(state, i)) a.state = 'GONE';
        else { a.inside = a.home >= 0; }
        arr.push(a);
      }
      state.agents = arr;
      state.vehicles = [];
      X.lastPhase = -1;
    });
  };
  /** the daily reconcile (D42): in-flight arrivals are ignored, missing agents spawn at home, extras become GONE; never spliced */
  function reconcile(state) {
    if (state.setPiece || X.evacuating) return;
    const A = state.agents;
    const target = M.count(state);
    const r = BSU.rng.sim;
    const n = Math.max(A.length, target);
    for (let i = 0; i < n; i++) {
      const desired = i < target && !summerAbsent(state, i);
      let a = A[i];
      if (!a) {
        if (desired) { a = makeAgent(state, r, i, undefined); a.inside = a.home >= 0; A[i] = a; }
        else { A[i] = makeAgent(state, r, i, undefined); A[i].state = 'GONE'; }
        continue;
      }
      if (a.arrival) continue;
      if (desired && a.state === 'GONE') {
        rehome(state, a);
        const t = walkableSpawn(state, anchorTile(state, a.home));
        a.tx = ((t % W)) + 0.5; a.ty = (((t / W) | 0)) + 0.5; a.px = a.tx; a.py = a.ty; a.lastTile = t;
        a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; a.route = []; a.routeIdx = 0; a.inside = a.home >= 0; a.prop = 'none'; a.evacUntil = -1;
      } else if (!desired && a.state !== 'GONE') {
        a.state = 'GONE'; a.route = []; a.routeIdx = 0; a.inside = false;
      }
    }
    X.lastPhase = -1;   // re-run the phase schedule for the new roster
  }

  // ---------------------------------------------------------------------------
  // Goals and the sky-phase schedule (GDD §7 Schedule)
  // ---------------------------------------------------------------------------
  function agentTile(a) {   // hot (every agent, several times a tick): plain arithmetic, no helper calls (positions are ≥ 0.5, so |0 is floor)
    let x = a.tx | 0, y = a.ty | 0;
    if (x < 0) x = 0; else if (x > W - 1) x = W - 1;
    if (y < 0) y = 0; else if (y > H - 1) y = H - 1;
    return y * W + x;
  }
  /** send an agent toward a building (by id) or a tile; the route is requested lazily in tick */
  function setGoal(state, a, goal, target, next) {
    a.goal = goal; a.target = isInt(target) ? target : -1; a.next = next || null;
    a.route = []; a.routeIdx = 0; a.waitTicks = 0; a.routeFails = 0;
    if (a.state !== 'FLEE' && a.state !== 'SHELTER' && a.state !== 'BUS') a.state = 'WALK';
    a.inside = false;
    if (a.vb >= 0 && a.vt0 >= 0) placeLearn(a, false);   // a visit given up on the way (class, the walk home, a gator): the walk there is longer than it looked
    a.vb = -1; a.vhow = ''; a.vt0 = -1;   // movement and scale pass: the building this trip visits (set by leisure after setGoal), how, and the tick it set off (−1 once there)
    clearStand(a);
  }
  /** drop everything about standing around (spot, approach, linger, held start): a new goal, a flee or an evacuation */
  function clearStand(a) { a.spotX = -1; a.spotY = -1; a.approach = false; a.enter = false; a.linger = false; a.sitPlan = false; a.hold = 0; a.holdIn = false; a.view = -1; }
  function goalTile(state, a) {
    if (a.target < 0) return -1;
    if (a.goal === 'idle' || a.goal === 'parade' || a.goal === 'graduation' || a.goal === 'flee' || a.goal === 'tile') return validTile(a.target) ? a.target : -1;
    if (a.goal === 'event' && a.target >= N) return -1;
    const b = getBuilding(state, a.target);
    if (b) return doorTile(state, b);
    return validTile(a.target) ? a.target : -1;   // a plain tile target
  }
  function goalIsBuilding(state, a) { return a.target >= 0 && a.goal !== 'idle' && a.goal !== 'parade' && a.goal !== 'graduation' && a.goal !== 'tile' && !!getBuilding(state, a.target); }
  function pickTile(r, list, fallback) { return list && list.length ? list[r.int(list.length)] : fallback; }

  // ---------------------------------------------------------------------------
  // Tiger Habitat visitors (habitat pass). The habitat is an idle destination like the quad, weighted by its happiness effect (value × radius / 225 = a one-in-three
  // share of the idle strolls). Students walk to the habitat's door tile (the path tile just outside the middle of the plaza edge), then
  // stand on the plaza: the front tile row of the 3×3 footprint, which the sprite paints as brick paving along the viewing wall. Those are building tiles
  // (walk class 0), so they are NOT standable in general: the cells below are claimed explicitly and never overlap the enclosure (local depth < 2). Twelve cells
  // (two rows of four on the plaza, four more on the path tiles outside it) are the cap on visitors: a full habitat sends the late ones to the ordinary spot
  // search around the door. The layout mirrors `sprites.HABITAT` (local X depth, Y along the front; a test keeps them equal); `fl` is `render.frontLeftOf`'s rule.
  // ---------------------------------------------------------------------------
  const HB_SPOT_X = [2.25, 2.75], HB_SPOT_Y = [0.75, 1.25, 1.75, 2.25], HB_OUT_X = 3.25;
  const HB_MAX = 12;   // the cap on visitors: the 12 standing cells
  const HB_DWELL = [50, 150];   // 10–30 s at 1× (ticks)
  /** which edge of a Tiger Habitat faces the path: true = the SW (south) edge — the same rule as render.frontLeftOf, so sprite and spots agree */
  function habFrontLeft(state, b) {
    const surf = state.tiles.surface, w = b.w | 0, h = b.h | 0, tx = b.tx | 0, ty = b.ty | 0;
    if (tx + w < W) for (let y = ty; y < ty + h; y++) { const q = surf[y * W + tx + w]; if (q >= 1 && q <= 3) return false; }
    if (ty + h < H) for (let x = tx; x < tx + w; x++) { const q = surf[(ty + h) * W + x]; if (q >= 1 && q <= 3) return true; }
    return false;
  }
  /** local exhibit coordinates → world tile coordinates (sprites.habitatWorld) */
  function habWorld(b, fl, lx, ly) { return fl ? [b.tx + ly, b.ty + lx] : [b.tx + lx, b.ty + ly]; }
  function habOpen(state, b) { return !!b && !b.flooded && !b.ruin && fin(b.built, 1) >= 1 && fin(b.hp, 1) > 0.3 && !(fin(b.upgradeDoneDay, -1) >= 0); }   // (movement and scale pass: not while it is rebuilt as the Grand Habitat: the site is under scaffolding, Roux is away)
  /** twelve students at the glass or on their way: nobody else is sent there this tick */
  function habFull(b) { const h = X.hv.get(b.id); return !!h && h.total >= habCells(b).max; }
  /**
   * movement and scale pass (S13): the standing cells of a habitat by its site. On the 3 × 3 site: two rows of four on the plaza, four on the path outside
   * (12). On the Grand Habitat's larger site (w tiles a side) the plaza is deeper and longer: three rows along the glass (the timber deck, then the brick)
   * and one on the path outside, w + 1 cells each (24 cells on 5 × 5; 20 visitors at once). Depths and offsets are tiles from the building's origin.
   */
  function habCells(b) {
    const w = Math.min(b.w | 0, b.h | 0);
    if (!(w > 3)) return { xs: HB_SPOT_X, out: HB_OUT_X, ys: HB_SPOT_Y, max: HB_MAX };
    let c = HB_GRAND.get(w);
    if (!c) { const ys = []; for (let y = 1.25; y <= w - 1.25 + 1e-6; y += 0.5) ys.push(y); c = { xs: [w - 1.25, w - 0.75, w - 0.25], out: w + 0.25, ys: ys, max: 20 }; HB_GRAND.set(w, c); }
    return c;
  }
  const HB_GRAND = new Map();
  /** the path tile just outside the middle of the plaza edge (any walkable tile along it, else the generic door) */
  function habDoor(state, b) {
    const fl = habFrontLeft(state, b), walk = state.tiles.walk, n = fl ? b.w | 0 : b.h | 0, order = [];
    for (let q = 0, c = n >> 1; q < n; q++) { const k = c + ((q & 1) ? -((q + 1) >> 1) : (q >> 1)); order.push(k < 0 || k >= n ? q : k); }   // the middle of the plaza edge first, then outward (3 wide: 1, 0, 2)
    for (let q = 0; q < order.length; q++) { const k = order[q], x = fl ? b.tx + k : b.tx + b.w, y = fl ? b.ty + b.h : b.ty + k; if (x >= 0 && y >= 0 && x < W && y < H && walk[y * W + x] > 0) return y * W + x; }
    return doorTile(state, b);
  }
  /** the share of idle strolls a habitat draws: its happiness value × radius / 225 (5 × 15 → one in three), clamped to 5–40 % — it scales with the effect, so a bigger catalog radius draws more */
  function habShare(hb) {
    const row = BSU.data && BSU.data.catalog && BSU.data.catalog.tiger_habitat, hp = hb ? effectsOfB(hb).happiness : (row && row.effects && row.effects.happiness);
    return hp ? BSU.clamp(fin(hp.value, 0) * fin(hp.radius, 0) / 225, 0.05, 0.4) : 0.1;
  }
  /** append a habitat's door to `choices` as many times as gives it its share of the final list (the others are already in `choices`; `nHab` habitats split the share) */
  function addHabitat(choices, door, base, nHab, hb) { const sh = habShare(hb), n = Math.max(1, Math.round(sh / (1 - sh) * base / Math.max(1, nHab))); for (let q = 0; q < n; q++) choices.push(door); }
  /** the standing cells [x, y, row, …] of a habitat, nearest the glass first (row 0 beside the wall, row 1 behind it, row 2 on the path tiles outside); plaza cells need a walkable tile just outside the plaza edge for the way out */
  function habSpots(state, b, fl) {
    const out = [], C = habCells(b), rows = C.xs.concat([C.out]), last = rows.length - 1;
    for (let r = 0; r <= last; r++) for (let k = 0; k < C.ys.length; k++) {
      const p = habWorld(b, fl, rows[r], C.ys[k]), tx = Math.floor(p[0]), ty = Math.floor(p[1]);
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
      if (r < last) { const ox = fl ? tx : b.tx + b.w, oy = fl ? b.ty + b.h : ty; if (ox < 0 || oy < 0 || ox >= W || oy >= H || !(state.tiles.walk[oy * W + ox] > 0)) continue; }
      else if (!standable(state, ty * W + tx)) continue;
      out.push(p[0], p[1], r);
    }
    return out;
  }
  /** claim a viewing cell for `a`, who has just arrived at tile `door`; false when no open habitat has this door or every cell is taken */
  function claimHabitatSpot(state, a, door) {
    refreshBuildingCaches(state);
    const L = X.homes.idle, inv = 1 / PM.spotPitch;
    for (let q = 0; q < L.length; q++) {
      const b = L[q];
      if (b.type !== 'tiger_habitat' || !habOpen(state, b) || habDoor(state, b) !== door) continue;
      const sp = habSpots(state, b, habFrontLeft(state, b)), n = sp.length / 3;
      for (let r = 0; r < 4; r++) {
        let cnt = 0; for (let j = 0; j < n; j++) if (sp[j * 3 + 2] === r) cnt++;
        if (!cnt) continue;
        const s0 = (Math.imul(a.id + 1 + r * 977, 0x9E3779B1) >>> 12) % cnt;
        for (let m = 0; m < cnt; m++) {
          let want = (s0 + m) % cnt, j = 0; for (; j < n; j++) if (sp[j * 3 + 2] === r && want-- === 0) break;
          const x = sp[j * 3], y = sp[j * 3 + 1], cell = Math.floor(y * inv) * X.occW + Math.floor(x * inv);
          if (X.occ[cell] === X.occGen) continue;
          X.occ[cell] = X.occGen; a.spotX = x; a.spotY = y; a.view = b.id;
          a.approach = Math.abs(x - a.tx) + Math.abs(y - a.ty) > 0.02;
          return true;
        }
      }
    }
    return false;
  }
  /** a stable 10–30 s dwell at the glass (hash of the id, ±20 % per visit) */
  function habDwell(a) { const base = HB_DWELL[0] + (HB_DWELL[1] - HB_DWELL[0]) * hashFrac(a.id, 0x6478); return Math.round(BSU.clamp(base * (0.8 + 0.4 * BSU.rng.sim.float()), HB_DWELL[0], HB_DWELL[1])); }
  /** the pose of a student at the glass: ~4.4 s segments of idle / selfie / binoculars / a wave at Roux; a selfie pops a tiny camera flash once per segment */
  function habitatPose(state, a, ctx) {
    const seg = Math.floor((ctx.tick + a.id * 13) / 22), r = hashFrac(a.id * 31 + seg, 0x7b01);
    const anim = r < 0.34 ? 'idle' : (r < 0.64 ? 'selfie' : (r < 0.88 ? 'binoculars' : 'wave'));
    if (anim === 'selfie' && (ctx.tick + a.id * 13) % 22 === 9) {
      const R = dep('render');
      if (R && R.particles && typeof R.particles.emit === 'function') {
        const e = state.tiles.elev[agentTile(a)] || 0;
        guard('flash', function () { R.particles.emit('foam', (a.tx - a.ty) * 32, (a.tx + a.ty - 2) * 16 - e * 6, 1, { z: 20, life: 140, size: 2, jitter: 0 }); });
      }
    }
    return anim;
  }
  /** the students standing at a habitat's glass this tick: {n, x[], y[]} (world tile coordinates) or null (render moves Roux toward them; tests count them) */
  M.habitatViewers = function (state, id) { return X.hv.get(id) || null; };

  function idleSpot(state, a, r, advisory) {
    refreshBuildingCaches(state);
    const Hc = X.homes;
    const choices = [];
    if (advisory) {
      // shade: oak neighbours and the Rec pool first
      for (let k = 0; k < Hc.oakTiles.length; k++) choices.push(Hc.oakTiles[k]);
      for (let k = 0; k < Hc.rec.length; k++) choices.push(doorTile(state, Hc.rec[k]));
      if (!choices.length) {
        const B = dep('buildings');
        const au = (B && typeof B.auras === 'function') ? B.auras(state) : null;
        if (au && au.shade) { const home = anchorTile(state, a.home); const hx = (home % W), hy = ((home / W) | 0); for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) { const x = hx + dx, y = hy + dy; if (!BSU.inBounds(x, y)) continue; const i = BSU.idx(x, y); if (au.shade[i] > 0 && state.tiles.walk[i] > 0) choices.push(i); } }
      }
    }
    if (!choices.length) {
      let nh = 0;
      for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat') { if (habOpen(state, ib) && !habFull(ib)) nh++; } else choices.push(doorTile(state, ib)); }
      for (let k = 0; k < Hc.oakTiles.length; k++) choices.push(Hc.oakTiles[k]);
      if (nh) { const base = choices.length; for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat' && habOpen(state, ib) && !habFull(ib)) addHabitat(choices, habDoor(state, ib), base, nh, ib); } }   // habitat pass: weighted by its happiness effect
    }
    if (!choices.length) choices.push(foundersFront(state));
    return pickTile(r, choices, foundersFront(state));
  }
  function duskSpot(state, a, r, watch) {
    refreshBuildingCaches(state);
    const Hc = X.homes;
    // storm-watch huddle, and Zydeco Friday (every 5th calendar day when a Union exists): everyone at the Union plaza
    const zydeco = Hc.union.length > 0 && (calDay(state) % P.zydecoEvery) === 0;
    if ((watch || zydeco) && Hc.union.length) return { goal: 'idle', target: doorTile(state, nearestOf(state, Hc.union, Math.floor(a.tx), Math.floor(a.ty), false)) };
    const choices = [];
    for (let k = 0; k < Hc.greek.length; k++) choices.push(doorTile(state, Hc.greek[k]));
    for (let k = 0; k < Hc.union.length; k++) choices.push(doorTile(state, Hc.union[k]));
    { const base = choices.length; let nh = 0; for (let k = 0; k < Hc.idle.length; k++) if (Hc.idle[k].type === 'tiger_habitat' && habOpen(state, Hc.idle[k]) && !habFull(Hc.idle[k])) nh++;
      if (base) for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat' && habOpen(state, ib) && !habFull(ib)) addHabitat(choices, habDoor(state, ib), base, nh, ib); }   // habitat pass: the lit plaza at Dusk
      else for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat' && habOpen(state, ib) && !habFull(ib)) choices.push(habDoor(state, ib)); } }
    if (!choices.length) return { goal: 'idle', target: idleSpot(state, a, r, false) };
    return { goal: 'idle', target: pickTile(r, choices, foundersFront(state)) };
  }
  // ---------------------------------------------------------------------------
  // campus life pass (N9): the day plan. After its first class a student used to shuttle class → dining → class until Golden, and Golden (20 ticks) and
  // Dusk (25) were over before anyone had walked to the quad: the whole roster moved as one column between two doors. Now every decision
  // (planNext, taken when a dwell or a visit ends) picks the next thing for THIS student at THIS hour: the first class when it is due, a meal when its
  // hour has come, otherwise free time spent at a place chosen by weight (params.agents.life.weights, per time of day) and by nearness.
  // ---------------------------------------------------------------------------
  /** the sky cycle tick 0–299 (Dawn 0, Day 25, Golden 155, Dusk 175, Night 200); a scripted sky reports its phase's own clock */
  function cycleTick(state) {
    const Wd = dep('weather');
    let ph = SKY.DAWN, pt = 0;
    if (Wd && typeof Wd.sky === 'function') { const s = Wd.sky(state); if (s && isInt(s.phase)) { ph = s.phase; pt = fin(s.phaseTick, 0); } }
    else if (state.sky) { ph = isInt(state.sky.phase) ? state.sky.phase : SKY.DAWN; pt = fin(state.sky.phaseTick, 0); }
    return PHASE_START[BSU.clamp(ph, 0, 4)] + Math.max(0, Math.min(pt, BSU.SKY_TICKS[BSU.clamp(ph, 0, 4)] - 1));
  }
  function dayPart(cyc) { const q = PL.parts; return cyc < q[0] ? 0 : (cyc < q[1] ? 1 : (cyc < q[2] ? 2 : (cyc < q[3] ? 3 : 4))); }
  /** estimated ticks of walking between two tiles (walkNeed's rule) */
  function needBetween(from, to) { return (Math.abs((from % W) - (to % W)) + Math.abs(((from / W) | 0) - ((to / W) | 0))) * 1.35 / ((SPEED_BY_CLASS[1] + SPEED_BY_CLASS[2]) * 0.5); }
  function nearW(d) { const q = d / PL.reach; return 1 / (1 + q * q); }
  /** a building of `list` by weight × nearness to (tx, ty), drawn with u in [0, 1); needEff = only buildings that work */
  function pickNear(state, list, tx, ty, u, seatWeighted, needEff) {
    let sum = 0; const n = list.length;
    for (let k = 0; k < n; k++) { const b = list[k]; if (needEff && effective(state, b) <= 0) { pickW[k] = 0; continue; } const w = (seatWeighted ? Math.max(1, effectOfB(b, 'seats')) : 1) * nearW(nearestBuildingTile(b, tx, ty)); pickW[k] = w; sum += w; }
    if (!(sum > 0)) return null;
    let r = u * sum;
    for (let k = 0; k < n; k++) { r -= pickW[k]; if (r < 0) return list[k]; }
    return list[n - 1];
  }
  const pickW = new Float64Array(512);
  /** a tile of `tiles` by nearness to (tx, ty), drawn with u in [0, 1): at most 48 of them are weighed (a stride through a long list) */
  function pickTileNear(tiles, tx, ty, u) {
    const n = tiles.length; if (!n) return -1;
    const m = Math.min(n, 48), stride = n / m, off = Math.floor(u * 7919) % Math.max(1, Math.floor(stride));
    let sum = 0;
    for (let k = 0; k < m; k++) { const i = tiles[Math.min(n - 1, Math.floor(k * stride) + off)]; const w = nearW(Math.abs((i % W) - tx) + Math.abs(((i / W) | 0) - ty)); pickW[k] = w; sum += w; }
    let r = u * sum;
    for (let k = 0; k < m; k++) { r -= pickW[k]; if (r < 0) return tiles[Math.min(n - 1, Math.floor(k * stride) + off)]; }
    return tiles[n - 1];
  }
  /** where this student's friends are this hour: a stable draw per (clique, hour, kind), weighed from the door of their hall so every member gets the same answer */
  function cliqueTile(state, a, tiles, cyc, salt) {
    const cb = getBuilding(state, a.cls), at = cb ? doorTile(state, cb) : anchorTile(state, a.home), slot = Math.floor(cyc / PL.slotTicks) + calDay(state) * 7;
    return pickTileNear(tiles, at % W, (at / W) | 0, hashFrac((a.clique * 977 + slot) | 0, salt));
  }
  const KIND = { class2: 0, library: 1, union: 2, rec: 3, greek: 4, dorm: 5, lawn: 6, oak: 7, front: 8, stroll: 9, habitat: 10, place: 11, plant: 12 };
  // ---------------------------------------------------------------------------
  // movement and scale pass (S6): every building is somewhere to go. A row's `visit` (data.js) says what students do there (enter | shift: in through
  // the door · gather: stand in front · look | watch | rest: stand at its edge, facing it), the most at once and the hours. One of the kinds of free
  // time ("place") is a visit to one of them: picked by the row's pull × the hour × nearness × how long nobody has been (a building nobody has been to
  // in a day pulls six times as hard as one in constant use), never past its cap. No agent is added: the visits come out of the same free time.
  // ---------------------------------------------------------------------------
  /** count who is on the way to or at each place (a.vb), once a tick */
  function placeCounts(state) {
    const tick = fin(state.tick, 0); if (X.placeTick === tick) return; X.placeTick = tick;
    const L = X.places, A = state.agents; if (!X.placeIdx) X.placeIdx = new Map();
    const idx = X.placeIdx; idx.clear();
    for (let k = 0; k < L.length; k++) { L[k].n = 0; idx.set(L[k].b.id, k); }
    for (let k = 0; k < A.length; k++) { const a = A[k]; if (a && a.vb >= 0 && a.state !== 'GONE') { const q = idx.get(a.vb); if (q !== undefined) L[q].n++; } }
  }
  /** a visit arrived: keep, per place, how much longer the walk is than needTo's straight-line estimate (1–6: wet ground, a long way round); placeWeight only offers the place to a student with that much time. A visit given up on the way (ok false: a storm, a gator) teaches nothing */
  function placeLearn(a, ok) {
    if (ok && a.vt0 >= 0) { const cur = X.placeSlow.get(a.vb) || 1, tick = fin(BSU.state && BSU.state.tick, a.vt0); X.placeSlow.set(a.vb, BSU.clamp(cur * 0.7 + 0.3 * (tick - a.vt0) / Math.max(8, fin(a.vest0, 8)), 1, 6)); }
    a.vt0 = -1;
  }
  function placeOpen(state, b) { return !b.flooded && !b.ruin && !(fin(b.closedUntil, -1) > calDay(state)); }
  /** ticks of walking from (tx, ty) to the nearest tile of building b (needBetween's estimate: 35 % detour at the mean of path and grass pace) */
  function needTo(b, tx, ty) { const dx = Math.max(b.tx - tx, 0, tx - (b.tx + b.w - 1)), dy = Math.max(b.ty - ty, 0, ty - (b.ty + b.h - 1)); return (dx + dy) * 1.35 / ((SPEED_BY_CLASS[1] + SPEED_BY_CLASS[2]) * 0.5); }
  /**
   * how hard a place pulls right now for an agent at (tx, ty): 0 when it is full, closed, (outdoors) it rains, or the walk there plus a short stay does not
   * fit before `until` (cycle ticks: the student's class, or the hour it turns for home) — a visit that would be cut short on the way is not started.
   * `cb` = the hall of a class still to come (the walk on from the place to it comes off the time too).
   */
  function placeWeight(state, pl, part, tx, ty, out, tick, cyc, until, cb) {
    if (pl.n >= pl.v.max || !placeOpen(state, pl.b)) return 0;
    const b = pl.b, need = PL.needMult * needTo(b, tx, ty) * (X.placeSlow.get(b.id) || 1);   // (× what the walks there have really taken: wet ground, a long way round)
    let due = until;
    if (cb) due = Math.min(due, PL.classBy - PL.needMult * needTo(cb, b.tx + (b.w >> 1), b.ty + (b.h >> 1)));
    if (cyc + need + PL.placeStay > due) return 0;
    const seen = X.placeSeen.get(b.id), days = (seen === undefined ? 1e9 : Math.max(0, tick - seen)) / PL.placeFairTicks;
    return pl.v.w * fin(pl.v.when[part], 1) / (1 + need / PL.placeReach) * (PL.placeFair[0] + Math.min(PL.placeFair[1], days * days * PL.placeFair[2])) * (pl.out ? out : 1);
  }
  /** the hour (cycle ticks) a student's free time ends: its class when that is still to come, else the walk home (schedule's own early-bird rule at Dusk) */
  function freeUntil(state, a) {
    if (a.assignedCycle && !a.reachedClass && !a.skipClass) return Math.min(a.classDue, PL.classBy);
    return hashFrac(a.id, 0x6865 + calDay(state)) < PL.homeEarlyShare ? PHASE_START[SKY.DUSK] : PL.parts[3];
  }
  function sendPlace(state, a, pick, toTile, ticks) {
    const b = pick.b, how = pick.v.how, tick = fin(state.tick, 0), tx = a.tx | 0, ty = a.ty | 0;
    if (how === 'enter' || how === 'shift') setGoal(state, a, 'visit', b.id, 'plan');
    else { setGoal(state, a, 'idle', validTile(toTile) ? toTile : pick.edges[BSU.rng.sim.int(pick.edges.length)], null); a.hang = how !== 'look'; }
    a.vb = b.id; a.vhow = how; a.vt0 = tick; a.vest0 = Math.max(8, PL.needMult * needTo(b, tx, ty)); a.vest = ticks > 0 ? ticks : a.vest0; pick.n++;
    X.placeSeen.set(b.id, tick); X.placeSent.set(b.id, (X.placeSent.get(b.id) || 0) + 1);
  }
  /** send `a` to a place: true when one was free and in reach. enter / shift go in through the door; the others walk to a path tile on its edge and stand there */
  function goPlace(state, a, part, out, cyc) {
    const L = X.places, n = Math.min(L.length, pickW.length), tx = a.tx | 0, ty = a.ty | 0, tick = fin(state.tick, 0), r = BSU.rng.sim;
    placeCounts(state);
    const toClass = a.assignedCycle && !a.reachedClass && !a.skipClass, cb = toClass ? getBuilding(state, a.cls) : null, until = freeUntil(state, a);
    let sum = 0; for (let k = 0; k < n; k++) { const w = placeWeight(state, L[k], part, tx, ty, out, tick, cyc, until, cb); pickW[k] = w; sum += w; }
    if (!(sum > 0)) return false;
    let q = r.float() * sum, pick = L[n - 1];
    for (let k = 0; k < n; k++) { q -= pickW[k]; if (q < 0) { pick = L[k]; break; } }
    // the real walk (the route the student will use: searched now, cached for it): a place that turns out to be too far round (wet ground, a bayou with
    // one bridge) is not set off for, and the next student allows that much longer for it (placeSlow)
    const b = pick.b, door = pick.v.how === 'enter' || pick.v.how === 'shift', to = door ? doorTile(state, b) : pick.edges[r.int(pick.edges.length)];
    const route = validTile(to) ? M.routeSync(state, agentTile(a), to, 'walk') : null, ticks = route ? routeTicks(state, route) : 1e9;
    let due = until; if (cb) due = Math.min(due, PL.classBy - PL.needMult * needTo(cb, b.tx + (b.w >> 1), b.ty + (b.h >> 1)));
    if (cyc + ticks + PL.placeStay > due) { X.placeSlow.set(b.id, BSU.clamp(Math.max(X.placeSlow.get(b.id) || 1, ticks / Math.max(8, PL.needMult * needTo(b, tx, ty))), 1, 6)); return false; }
    sendPlace(state, a, pick, to, ticks);
    return true;
  }
  /** ticks to walk a route at each tile's own pace (path, grass, wet ground, wading) */
  function routeTicks(state, route) { let t = 0; const walk = state.tiles.walk; for (let k = 1; k < route.length; k++) t += 1 / (SPEED_BY_CLASS[walk[route[k]]] || SPEED_BY_CLASS[2]); return t; }
  /**
   * Dawn: the places nobody has been to for a day each get one student for the day (an errand: the shift at the pump station, the class trip to the
   * treatment plant, the walk out to the statue), the longest-neglected first, at most PL.errandShare of the students. The student is the one nearest
   * (it wakes there: its dorm); the errand is its first period today (it is not assigned to its ordinary class and is not in the attendance count),
   * so it sets off at Dawn and has the whole day for the walk. The route is searched here (the agent then uses the same cached route): a place more
   * than PL.errandMax ticks of real walking from every bed gets nobody that day, and one no route reaches gets nobody at all.
   * This is what makes "every building has visitors" true on a campus too wide for a free-hour stroll; on a compact campus the free-time visits
   * (goPlace) leave few errands to give out.
   */
  function assignErrands(state) {
    refreshBuildingCaches(state);
    const L = X.places, A = state.agents, tick = fin(state.tick, 0), cand = [];
    let live = 0; for (let k = 0; k < A.length; k++) { const a = A[k]; if (!a) continue; a.errand = -1; a.errandTo = -1; if (present(a)) live++; }
    placeCounts(state);
    for (let k = 0; k < L.length; k++) {
      const pl = L[k]; if (!placeOpen(state, pl.b) || pl.n >= pl.v.max) continue;
      const seen = X.placeSeen.get(pl.b.id), idle = seen === undefined ? 1e9 : tick - seen;
      if (idle >= PL.placeFairTicks) cand.push({ k: k, key: (pl.b.plant ? 0 : 1e10) + Math.min(idle, 1e9) + hashFrac(pl.b.id | 0, calDay(state)) });   // buildings before plants, the longest wait first, ties shuffled by the day
    }
    cand.sort(function (p, q) { return q.key - p.key; });
    const cap = Math.min(cand.length, Math.ceil(live * PL.errandShare));
    for (let c = 0; c < cap; c++) {
      const pl = L[cand[c].k], b = pl.b, door = pl.v.how === 'enter' || pl.v.how === 'shift', to = door ? doorTile(state, b) : pl.edges[BSU.rng.sim.int(pl.edges.length)];
      if (!validTile(to)) continue;
      // the nearest student in a straight line; when its real walk is too long (a bayou in between), the nearest from another dorm, PL.errandTries times
      let h0 = -9, h1 = -9;
      for (let t = 0; t < PL.errandTries; t++) {
        let best = null, bn = 1e9;
        for (let k = 0; k < A.length; k++) {
          const a = A[k]; if (!present(a) || a.errand >= 0 || a.home === h0 || a.home === h1 || a.arrival || a.aboard || a.state === 'SHELTER' || a.state === 'BUS' || a.state === 'FLEE') continue;
          const need = needTo(b, a.tx | 0, a.ty | 0);
          if (need < bn) { bn = need; best = a; }
        }
        if (!best || bn * 0.55 > PL.errandMax) break;   // (0.55: a straight line all on paths; farther than that no route is short enough)
        const route = M.routeSync(state, agentTile(best), to, 'walk'), ticks = route ? routeTicks(state, route) : 1e9;
        if (ticks <= PL.errandMax) { best.errand = b.id; best.errandTo = to; best.errandTicks = ticks; break; }
        if (t === 0) h0 = best.home; else h1 = best.home;
      }
    }
  }
  /** Dawn, for the student holding an errand: off to it now (schedule). False when the place has closed or filled since */
  function startErrand(state, a) {
    const id = a.errand, to = a.errandTo; a.errand = -1; a.errandTo = -1;
    placeCounts(state);
    const q = X.placeIdx.get(id), pl = q === undefined ? null : X.places[q];
    if (!pl || !placeOpen(state, pl.b) || pl.n >= pl.v.max) return false;
    const wasIn = a.inside;
    sendPlace(state, a, pl, to, a.errandTicks);
    a.classes = 1; a.errandDay = calDay(state);
    if (wasIn && a.state === 'WALK') { a.inside = true; a.hold = 1 + Math.floor(hashFrac(a.id, 0x6572) * PL.errandWake); a.holdIn = true; }   // they leave the dorm over a few ticks, not as one column
    return true;
  }
  /** who is at building `id` now and who is on the way: {here, coming} (the card's live line; a scan of the agents, so call it at card rate) */
  M.visitorsAt = function (state, id) {
    const out = { here: 0, coming: 0 };
    try {
      const A = state.agents, b = getBuilding(state, id); if (!b) return out;
      for (let k = 0; k < A.length; k++) {
        const a = A[k]; if (!a || a.state === 'GONE' || a.arrival || a.aboard) continue;
        if (a.inside) { const at = (a.target >= 0 && a.goal !== 'idle' && a.goal !== 'tile') ? a.target : a.home; if (at === id) out.here++; continue; }
        const moving = a.state === 'WALK' || a.state === 'FLEE' || a.state === 'WADE';
        if (a.vb === id || a.view === id) { if (moving && !a.approach) out.coming++; else out.here++; continue; }
        if (moving) { if (a.target === id && (a.goal === 'class' || a.goal === 'dining' || a.goal === 'visit' || a.goal === 'library' || a.goal === 'home' || a.goal === 'poboy')) out.coming++; continue; }
        if (state.tiles.owner[agentTile(a)] === id) out.here++;   // on its own ground (a lawn)
      }
    } catch (e) { BSU.error('agents', 'visitorsAt', e); }
    return out;
  };
  /**
   * what students do at building `id`, for its card: {how, to, text ("Students come here to …"), max, reachable, here, coming, tracked}.
   * reachable = a path, road or boardwalk touches its edge; without one nobody comes and `text` says so.
   */
  M.visitInfo = function (state, id) {
    try {
      const b = getBuilding(state, id), row = b && catalogRow(b.type), v = row && row.visit;
      if (!b || !v) return null;
      const reach = accessEdges(state, b).length > 0, vis = M.visitorsAt(state, id), done = isComplete(b);
      const text = !done ? (b.ruin ? 'A ruin: nobody comes.' : 'Once it is built, students will come here to ' + v.to + '.')
        : (reach ? 'Students come here to ' + v.to + '.' : 'No path touches it, so no students come by. Lay a path to its edge and they will come to ' + v.to + '.');
      return { how: v.how, to: v.to, text: text, max: b.type === 'tiger_habitat' ? habCells(b).max : v.max, reachable: reach, here: vis.here, coming: vis.coming, tracked: done && reach };
    } catch (e) { BSU.error('agents', 'visitInfo', e); return null; }
  };
  const KIND_NAMES = Object.keys(KIND), optK = new Int8Array(16), optW = new Float64Array(16);
  /** free time: pick a kind of place by the hour's weights among what this campus has, then the place itself; false when the campus offers nothing yet */
  function leisure(state, a, ctx, part) {
    const Hc = X.homes, r = BSU.rng.sim, Wt = PL.weights, tx = a.tx | 0, ty = a.ty | 0, out = ctx.rain ? PL.rainOutdoor : 1;
    let n = 0, sum = 0;
    const add = function (k, w) { if (w > 0) { optK[n] = k; optW[n] = w; sum += w; n++; } };
    const before = a.assignedCycle && !a.reachedClass;   // the late period's morning, before its first class: places near where it is (its friends meet after class)
    if (Hc.classes.length && a.classes < PL.classesMax && a.cls >= 0 && !before) add(KIND.class2, Wt.class2[part]);
    if (Hc.library.length) add(KIND.library, Wt.library[part]);
    if (Hc.union.length) add(KIND.union, Wt.union[part]);
    if (Hc.rec.length) add(KIND.rec, Wt.rec[part]);
    if (Hc.greek.length) add(KIND.greek, Wt.greek[part]);
    if (a.home >= 0) add(KIND.dorm, Wt.dorm[part]);
    if (Hc.lawnTiles.length) add(KIND.lawn, Wt.lawn[part] * out);
    if (Hc.oakTiles.length) add(KIND.oak, Wt.oak[part] * out);
    if (Hc.fronts.length) add(KIND.front, Wt.front[part] * out);
    if (Hc.pathTiles.length) add(KIND.stroll, Wt.stroll[part] * out);
    let nh = 0; for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat' && habOpen(state, ib) && !habFull(ib)) nh++; }
    if (nh && sum > 0) { const sh = habShare(); add(KIND.habitat, sum * sh / (1 - sh) * out); }   // habitat pass: its share of the strolls, by its happiness effect
    if (X.places.length) add(KIND.place, Wt.place[part] * Math.min(1, X.places.length / PL.placeFull));   // S6: a visit to one of the campus's buildings
    if (!n) return false;
    let q = r.float() * sum, kind = optK[n - 1];
    for (let k = 0; k < n; k++) { q -= optW[k]; if (q < 0) { kind = optK[k]; break; } }
    let b = null, tile = -1;
    switch (kind) {
      case KIND.class2: b = pickNear(state, Hc.classes, tx, ty, r.float(), true, true); if (b) { a.classes++; setGoal(state, a, 'class', b.id, 'plan'); return true; } break;
      case KIND.library: b = pickNear(state, Hc.library, tx, ty, r.float(), false, false); break;
      case KIND.union: b = pickNear(state, Hc.union, tx, ty, r.float(), false, false); break;
      case KIND.rec: b = pickNear(state, Hc.rec, tx, ty, r.float(), false, false); break;
      case KIND.greek: b = pickNear(state, Hc.greek, tx, ty, r.float(), false, false); break;
      case KIND.dorm: b = getBuilding(state, a.home); break;
      case KIND.lawn: tile = before ? pickTileNear(Hc.lawnTiles, tx, ty, r.float()) : cliqueTile(state, a, Hc.lawnTiles, ctx.cyc, 0x6c61); break;
      case KIND.oak: tile = before ? pickTileNear(Hc.oakTiles, tx, ty, r.float()) : cliqueTile(state, a, Hc.oakTiles, ctx.cyc, 0x6f61); break;
      case KIND.front: tile = before ? pickTileNear(Hc.fronts, tx, ty, r.float()) : cliqueTile(state, a, Hc.fronts, ctx.cyc, 0x6672); break;
      case KIND.stroll: tile = pickTileNear(Hc.pathTiles, tx, ty, r.float()); break;
      case KIND.place: if (goPlace(state, a, part, out, ctx.cyc)) return true; tile = Hc.pathTiles.length ? pickTileNear(Hc.pathTiles, tx, ty, r.float()) : -1; break;   // every place full or shut: a stroll
      case KIND.habitat: { let pick = r.int(nh); for (let k = 0; k < Hc.idle.length; k++) { const ib = Hc.idle[k]; if (ib.type === 'tiger_habitat' && habOpen(state, ib) && !habFull(ib) && pick-- === 0) { tile = habDoor(state, ib); break; } } break; }
      default: break;
    }
    if (b) { setGoal(state, a, 'visit', b.id, 'plan'); return true; }
    if (tile >= 0) { setGoal(state, a, 'idle', tile, null); a.strolling = kind === KIND.stroll || kind === KIND.place; a.hang = kind === KIND.lawn || kind === KIND.oak || kind === KIND.front; return true; }
    return false;
  }
  /** Night: home, or the Library / Union for the night owls (three times as many in finals week) */
  function nightGoal(state, a) {
    const r = BSU.rng.sim, Hc = X.homes;
    const finals = BSU.dayParts(calDay(state)).month === 12;   // Dec 1–10: agents at the Library (§9.2)
    if (r.chance(finals ? Math.min(1, P.nightOwlShare * 3) : P.nightOwlShare)) {
      const spots = Hc.library.concat(Hc.union);
      if (spots.length) { const b = nearestOf(state, spots, Math.floor(a.tx), Math.floor(a.ty), true); if (b) { setGoal(state, a, 'library', b.id, null); return; } }
    }
    homeGoal(state, a);
  }
  /** campus life pass: a Po'boy Shack takes no more morning detours than it serves in a day (the whole 30 % used to queue at one shack) */
  function poboyRoom(state, pb) { const n = X.poboyRuns.get(pb.id) || 0; if (n >= diningCapAgents(state, pb)) return false; X.poboyRuns.set(pb.id, n + 1); return true; }
  /** the first class of the day is due once the late period's hour has come, or when the walk from here leaves no more room before Golden */
  function classDueAt(state, a, fromTile) {
    const cb = getBuilding(state, a.cls); if (!cb) return 0;
    const lateAt = PL.lateAt[0] + (PL.lateAt[1] - PL.lateAt[0]) * hashFrac(a.id, 0x6c74);
    return Math.max(0, Math.min(lateAt, PL.classBy - PL.needMult * needBetween(fromTile, doorTile(state, cb))));
  }
  /**
   * The next thing this student does (called when a dwell, a visit, a class or a meal ends, and at Dawn for the late period). Order: Night → home;
   * a storm watch → the Union huddle; the first class when due; a meal whose hour has come; heat → shade; otherwise free time.
   */
  function planNext(state, a, ctx) {
    if (!ctx || a.state === 'SHELTER' || a.state === 'BUS' || a.goal === 'shelter' || X.sheltering || X.evacuating || state.setPiece || (state.sports && state.sports.game)) return;
    const r = BSU.rng.sim, cyc = ctx.cyc, part = dayPart(cyc), Hc = X.homes;
    a.strolling = false; a.hang = false;
    if (part === 4) { nightGoal(state, a); return; }
    if (ctx.watch) { const d = duskSpot(state, a, r, true); setGoal(state, a, d.goal, d.target, null); return; }
    if (a.assignedCycle && !a.reachedClass && !a.skipClass && part < 3) {
      if (cyc >= a.classDue || !a.late) { a.classDue = 1e9; goClass(state, a); return; }   // (the early period has class first, whatever interrupted the walk)
    }
    // meals: breakfast for the late period, lunch at this student's hour, dinner in the evening for some
    let meal = 0;
    if (part === 0 && a.late && !(a.ate & MEAL.breakfast) && hashFrac(a.id, 0x6272 + calDay(state)) < PL.breakfastShare) meal = MEAL.breakfast;
    else if (part <= 2 && !(a.ate & MEAL.lunch) && cyc >= a.lunchAt) meal = MEAL.lunch;
    else if (part === 3 && !(a.ate & MEAL.dinner) && hashFrac(a.id, 0x6469 + calDay(state)) < PL.dinnerShare) meal = MEAL.dinner;
    if (meal && Hc.dining.length) {
      a.ate |= meal;
      const d = nearestDining(state, Math.floor(a.tx), Math.floor(a.ty), -1, meal === MEAL.lunch ? -1 : C.diningReach);
      if (d) { setGoal(state, a, 'dining', d.id, 'plan'); lateGuard(state, a, doorTile(state, d)); return; }
    }
    if (ctx.advisory) { setGoal(state, a, 'idle', idleSpot(state, a, r, true), null); a.sitUntil = 1e9; lateGuard(state, a, a.target); return; }   // heat: the shade, sitting (as Golden did)
    a.sitUntil = -1;
    if (!leisure(state, a, ctx, part)) setGoal(state, a, 'idle', idleSpot(state, a, r, false), null);
    lateGuard(state, a, goalTile(state, a));
  }
  /** a late-period student who has not been to class yet: wherever it is going now, class is due early enough to walk there from that place */
  function lateGuard(state, a, toTile) {
    if (!a.assignedCycle || a.reachedClass || a.skipClass || !(a.classDue < 1e9) || toTile < 0) return;
    a.classDue = Math.min(a.classDue, classDueAt(state, a, toTile));
  }
  function goClass(state, a) {
    const cb = getBuilding(state, a.cls);
    if (!cb || effective(state, cb) <= 0) a.cls = classFor(state, a.home, a.id);
    if (a.cls < 0) { setGoal(state, a, 'idle', idleSpot(state, a, BSU.rng.sim, false), null); return; }
    a.classes = Math.max(1, a.classes);
    setGoal(state, a, 'class', a.cls, 'plan');
  }
  function assignClass(state, a) {
    const cb = getBuilding(state, a.cls);
    if (!cb || effective(state, cb) <= 0) a.cls = classFor(state, a.home, a.id);
    if (a.cls < 0) { setGoal(state, a, 'idle', idleSpot(state, a, BSU.rng.sim, false), null); return; }
    a.classes = Math.max(1, a.classes); a.classDue = 1e9;
    setGoal(state, a, 'class', a.cls, 'plan');
    if (!a.assignedCycle) { a.assignedCycle = true; X.assigned++; }
  }
  /** does this student have the later period today? A stable draw per (id, day), and only when the walk from home is short (the long walks keep the whole morning) */
  function isLate(state, a) {
    if (a.cls < 0 || a.home < 0) return false;
    const cb = getBuilding(state, a.cls); if (!cb || effective(state, cb) <= 0) return false;
    if (hashFrac(a.id, 0x51a7 + calDay(state)) >= PL.lateShare) return false;
    return needBetween(anchorTile(state, a.home), doorTile(state, cb)) <= PL.lateMaxNeed;
  }
  function homeGoal(state, a) {
    if (a.home >= 0 && getBuilding(state, a.home)) setGoal(state, a, 'home', a.home, null);
    else setGoal(state, a, 'idle', foundersFront(state), null);
  }
  /** nothing to do and nothing queued: standing idle with no target (or, `home` = true, sitting in the dorm with no visit running) */
  function unplanned(a, home) {
    if (a.goal === 'event' || a.goal === 'parade' || a.goal === 'graduation') return a.state !== 'FLEE';   // the game or the set piece is over (schedule sends the crowd while one runs)
    return a.state === 'IDLE' && !a.next && a.waitTicks <= 0 && a.hold <= 0 && !a.approach && ((a.goal === 'idle' && a.target < 0) || (home && a.goal === 'home'));
  }
  /** the schedule bucket for one agent at a phase transition */
  function schedule(state, a, phase, ctx) {
    const r = BSU.rng.sim;
    if (a.state === 'SHELTER' || a.state === 'BUS' || a.goal === 'shelter' || X.evacuating) return;
    if (state.sports && state.sports.game) { eventGoal(state, a); return; }
    if (state.setPiece && state.setPiece.kind === 'parade') { paradeGoal(state, a, r); return; }
    if (state.setPiece && state.setPiece.kind === 'graduation') { graduationGoal(state, a); return; }
    refreshBuildingCaches(state);
    const Hc = X.homes;
    if (ctx.graduationDay) a.prop = 'cap';   // May 5: caps all day (§9.2)
    switch (phase) {
      case SKY.DAWN: {
        a.assignedCycle = false; a.reachedClass = false; a.leaveAt = 0; a.ate = 0; a.classes = 0; a.classDue = 1e9; a.strolling = false;
        a.clique = (Math.max(0, a.cls) * 31 + Math.floor(hashFrac(a.id, 0x636c) * PL.cliquesPerClass)) | 0;
        a.skipClass = ctx.sickShare > 0 && ((a.id * 37) % 100) < ctx.sickShare * 100;
        if (a.skipClass) { a.early = false; a.lateSet = false; homeGoal(state, a); a.state = 'IDLE'; return; }
        if (a.errand >= 0 && startErrand(state, a)) { a.early = false; a.lateSet = false; a.late = false; return; }   // S6: today's first period is at the building nobody has been to (assignErrands)
        if (a.early && (a.goal === 'class' || a.goal === 'poboy') && a.state === 'WALK') { a.early = false; a.lateSet = false; a.classes = 1; if (a.goal === 'class') { a.assignedCycle = true; X.assigned++; } return; }   // set off before Dawn (leave-earlier): counted now, route kept
        a.early = false;
        if (!a.lateSet) a.late = isLate(state, a);
        a.lateSet = false;
        if (a.late) {
          // the later period (campus life pass): assigned to class today like everyone, but the morning is its own. It leaves the dorm over wakeSpread ticks
          // for breakfast, a lawn, the Rec… and sets off for class when its hour comes (classDue: early enough to walk there from wherever it is)
          a.assignedCycle = true; X.assigned++;
          a.classDue = classDueAt(state, a, agentTile(a));
          const wasIn = a.inside;
          planNext(state, a, ctx);
          if (wasIn && a.state === 'WALK') { a.inside = true; a.hold = 1 + Math.floor(hashFrac(a.id, 0x776b) * PL.wakeSpread); a.holdIn = true; }
          return;
        }
        if (Hc.poboys.length && r.chance(P.poboyShare)) {
          const pb = nearestOf(state, Hc.poboys, Math.floor(a.tx), Math.floor(a.ty), true);
          if (pb && poboyRoom(state, pb)) { setGoal(state, a, 'poboy', pb.id, 'class'); return; }
        }
        assignClass(state, a);
        return;
      }
      case SKY.DAY:
        // a re-run of Day (the daily reconcile, a game or a storm ending) leaves everyone who is doing something alone; only a student with nothing to do gets a plan
        if (a.skipClass) return;
        if (unplanned(a, true)) { if (!a.assignedCycle && a.cls >= 0) assignClass(state, a); else planNext(state, a, ctx); }   // (a game loaded in mid-morning: everyone is still in the dorm)
        return;
      case SKY.GOLDEN: {
        // classes are out: whoever is in one or walking to one turns to the evening (the staggered react spreads it); everyone else finishes what they are doing
        a.skipClass = false;
        if (a.goal === 'class' || a.goal === 'poboy' || unplanned(a, true)) planNext(state, a, ctx);
        else if (ctx.advisory && a.goal === 'idle' && !a.inside) { setGoal(state, a, 'idle', idleSpot(state, a, r, true), null); a.sitUntil = 1e9; }
        return;
      }
      case SKY.DUSK: {
        // Zydeco Friday and a storm watch still bring everyone to the Union plaza (a festival draws a crowd: that is the point of it); an ordinary Dusk moves nobody at once
        refreshBuildingCaches(state);
        if (ctx.watch || (Hc.union.length > 0 && (calDay(state) % P.zydecoEvery) === 0)) { const d = duskSpot(state, a, r, ctx.watch); setGoal(state, a, d.goal, d.target, null); return; }
        if (a.goal === 'home' || a.goal === 'library') return;
        if (hashFrac(a.id, 0x6865 + calDay(state)) < PL.homeEarlyShare && !(a.goal === 'dining' && !a.inside) && !(a.vb >= 0 && a.vt0 >= 0)) { homeGoal(state, a); return; }   // the early birds turn for home (not one still on its way to a visit); the rest stay out until Night
        if (a.goal === 'class' || unplanned(a, false)) planNext(state, a, ctx);
        return;
      }
      case SKY.NIGHT: {
        if (a.inside && (a.goal === 'home' || a.goal === 'library')) return;   // already in for the night (a re-run of the phase)
        nightGoal(state, a);
        return;
      }
      default: return;
    }
  }
  function eventGoal(state, a) {
    refreshBuildingCaches(state);
    const v = X.homes.venues.length ? nearestOf(state, X.homes.venues, Math.floor(a.tx), Math.floor(a.ty), false) : null;
    a.prop = 'foam';
    if (v) {
      const edges = BSU.edgeTiles(v.tx, v.ty, v.w, v.h).filter(function (e) { return state.tiles.walk[e] > 0; });
      const t = edges.length ? edges[a.id % edges.length] : doorTile(state, v);
      setGoal(state, a, 'event', t, 'inside');
    } else setGoal(state, a, 'idle', foundersFront(state), null);
  }
  function paradeGoal(state, a, r) {
    const Tr = dep('terrain');
    let route = null;
    if (Tr && typeof Tr.paradeRoute === 'function') route = Tr.paradeRoute(state);
    if (!Array.isArray(route) || !route.length) route = Array.isArray(state.plot.highway) ? state.plot.highway : [];
    const spots = [];
    for (let k = 0; k < route.length; k++) { const nb = BSU.nbr4(route[k]); for (let q = 0; q < nb.length; q++) if (state.tiles.walk[nb[q]] > 0 && state.tiles.surface[nb[q]] !== BSU.SURF.ROAD) spots.push(nb[q]); }
    if (X.beads) a.prop = 'beads';
    setGoal(state, a, 'parade', spots.length ? spots[a.id % spots.length] : foundersFront(state), null);
  }
  function graduationGoal(state, a) {
    a.prop = 'cap';
    const f = state.plot.founders || { tx: 51, ty: 7 };
    const spots = [];
    for (let dy = 3; dy <= 6; dy++) for (let dx = -1; dx <= 4; dx++) { const x = fin(f.tx, 51) + dx, y = fin(f.ty, 7) + dy; if (BSU.inBounds(x, y) && state.tiles.walk[BSU.idx(x, y)] > 0) spots.push(BSU.idx(x, y)); }
    setGoal(state, a, 'graduation', spots.length ? spots[a.id % spots.length] : foundersFront(state), null);
  }

  /** an agent reached its goal: chain the next leg, go inside, or idle */
  function arrive(state, a, ctx) {
    const wasArrival = a.arrival;
    if (a.arrival) {
      const g = X.arrivals.get(a.arrival);
      a.arrival = 0;
      if (g && !g.announced) { g.announced = true; emit(EV.AGENT_ARRIVE, { count: g.count, kind: g.kind }); }
    }
    a.waveUntil = -1;
    if (a.vb >= 0 && a.vt0 >= 0) placeLearn(a, true);
    if (a.target >= 0 && a.goal !== 'idle' && a.goal !== 'tile' && a.target < state.buildings.length) X.placeSeen.set(a.target, fin(state.tick, 0));   // S6: somebody has just been to this building (class, a meal, home): the place kind's fairness reads it
    switch (a.goal) {
      case 'class':
        if (!a.reachedClass && a.target === a.cls) { a.reachedClass = true; a.classDue = 1e9; if (a.assignedCycle) X.reached++; }   // counted on arrival at the door of the day's FIRST class, before any dwell outside
        a.next = 'plan';
        if (!startLinger(state, a, ctx)) { a.inside = true; a.state = 'IDLE'; a.waitTicks = insideTicks(a, PL.classTicks); }
        break;
      case 'poboy':
        a.energy = Math.min(1, a.energy + C.energyPoboy);
        a.waitTicks = 5;
        a.next = a.next || 'class';
        a.state = 'IDLE';
        settle(state, a, ctx, false);
        break;
      case 'dining': {
        const hall = getBuilding(state, a.target);
        if (hall && !diningHasRoom(state, hall)) {   // P6: the kitchen is over its menu's throughput today: wait outside in the line, then try another kitchen within reach or skip lunch
          X.turnedAway++;
          a.next = 'diningRetry'; a.inside = false; a.state = 'IDLE'; a.linger = false; a.waitTicks = Math.round(dwellTicks(a) * 0.6);
          settle(state, a, ctx, false);
          break;
        }
        if (hall) X.served.set(hall.id, (X.served.get(hall.id) || 0) + 1);
        a.hungry = false;
        a.energy = Math.min(1, a.energy + 0.2);
        a.next = 'plan';
        if (!startLinger(state, a, ctx)) { a.inside = true; a.state = 'IDLE'; a.waitTicks = insideTicks(a, PL.classTicks); }
        break;
      }
      case 'visit':   // campus life pass: the Union, the Library, the Rec Center, Greek Row, the dorm room: a while inside (some stand on the steps first), then the plan again
        a.next = 'plan';
        if (a.vhow === 'shift') { a.inside = true; a.state = 'IDLE'; a.waitTicks = insideTicks(a, PL.shift); }   // S6: a work shift at a utility: straight in, and longer
        else if (!startLinger(state, a, ctx)) { a.inside = true; a.state = 'IDLE'; a.waitTicks = insideTicks(a, PL.inside); }
        break;
      case 'home': case 'library': case 'shelter':
        a.inside = true; a.state = a.goal === 'shelter' ? 'SHELTER' : 'IDLE'; a.next = null;
        break;
      case 'event':
        if (a.next === 'inside') { a.next = null; a.waitTicks = 30; a.state = 'IDLE'; settle(state, a, ctx, false); }   // the tailgate: spread over the lot
        else { a.inside = true; a.state = 'IDLE'; }
        break;
      case 'idle':
        a.state = (ctx && ctx.advisory && a.sitUntil > 0) ? 'SIT' : 'IDLE';
        a.next = null;
        settle(state, a, ctx, a.state === 'IDLE');
        if (a.state === 'IDLE') { a.waitTicks = a.view >= 0 ? habDwell(a) : (a.strolling ? Math.round(PM.dwellTicks[0] * 0.25) : (a.hang ? hangTicks(a) : dwellTicks(a))); a.next = 'mingle'; }   // stand a while (8–25 s; 10–30 s at the habitat's glass; a stroll only pauses), then shuffle over or move on with the plan
        break;
      default:
        a.state = 'IDLE'; a.next = null;
        settle(state, a, ctx, false);   // parade, graduation, anything else that stops outdoors
    }
    if (wasArrival && a.goal === 'home' && a.home < 0) { a.inside = false; a.state = 'IDLE'; settle(state, a, ctx, false); }
  }
  /** a dwell at a hang-out (a lawn, an oak, a building's steps): a stable point of the id in params.agents.life.hangTicks, ±20 % a visit */
  function hangTicks(a) { const lo = PL.hangTicks[0], hi = PL.hangTicks[1]; return Math.round(BSU.clamp((lo + (hi - lo) * hashFrac(a.id, 0x6867)) * (0.8 + 0.4 * BSU.rng.sim.float()), lo, hi)); }
  /** ticks inside for a range [lo, hi]: a stable point of the id, ±15 % a visit */
  function insideTicks(a, range) { return Math.round((range[0] + (range[1] - range[0]) * hashFrac(a.id, 0x696e)) * (0.85 + 0.3 * BSU.rng.sim.float())); }
  /** at a class / dining door: some students stand (or sit) outside for a dwell before going in, rather than vanishing at once. Not in rain, heat, a storm watch or an evacuation */
  function startLinger(state, a, ctx) {
    if (!ctx || ctx.rain || ctx.advisory || ctx.watch || X.evacuating || X.sheltering) return false;
    if (!BSU.rng.sim.chance(PM.lingerShare)) return false;
    a.linger = true; a.inside = false; a.state = 'IDLE'; a.waitTicks = dwellTicks(a);
    settle(state, a, ctx, true);
    return true;
  }
  /** the chained leg after a wait (class → dining → class) */
  function nextLeg(state, a, ctx) {
    const n = a.next; a.next = null;
    if (!n) return;
    if (n === 'mingle') {   // an idle dweller whose dwell is up: some shuffle to a free spot nearby and stay, the rest move on with the day's plan; nothing in heat, a storm, a game or a set piece
      if (a.state !== 'IDLE' || a.inside || !ctx || ctx.advisory || ctx.watch || state.setPiece || (state.sports && state.sports.game) || X.sheltering || X.evacuating) return;
      if (ctx.phase === SKY.NIGHT) { nightGoal(state, a); return; }
      const due = a.assignedCycle && !a.reachedClass && ctx.cyc >= a.classDue;
      if (a.view < 0 && !a.strolling && !due && BSU.rng.sim.chance(PL.stayShare)) { const vb = a.vb, vh = a.vhow; setGoal(state, a, 'idle', agentTile(a), null); a.vb = fin(vb, -1); a.vhow = vh || ''; return; }   // (off the habitat's plaza always: it is not walkable ground; a visitor who stays is still that building's visitor)
      planNext(state, a, ctx);
      return;
    }
    if (n === 'plan') { planNext(state, a, ctx); return; }
    if (n === 'dining') {
      refreshBuildingCaches(state);
      const d = nearestDining(state, Math.floor(a.tx), Math.floor(a.ty), -1, -1);
      if (d) { setGoal(state, a, 'dining', d.id, 'class'); return; }
      setGoal(state, a, 'class', a.cls, 'dining'); return;
    }
    if (n === 'diningRetry') {   // P6: turned away at the door; another kitchen with room within reach, else skip lunch (−1 on this student's life sample until Dawn)
      refreshBuildingCaches(state);
      const tried = a.target, d = nearestDining(state, Math.floor(a.tx), Math.floor(a.ty), tried, C.diningReach);
      if (d && diningHasRoom(state, d)) { setGoal(state, a, 'dining', d.id, 'plan'); return; }
      a.hungry = true; X.skips++;
      planNext(state, a, ctx); return;
    }
    if (n === 'class') { assignClass(state, a); return; }
    if (n === 'inside') { const v = getBuilding(state, a.target); if (v) setGoal(state, a, 'event', v.id, null); return; }
  }

  // ---------------------------------------------------------------------------
  // Movement feel (movement pass): spacing, standing spots, eased speed, dwell
  // ---------------------------------------------------------------------------
  /** rebuild the per-tick spatial hash (agents outside a building, by tile) and the standing-spot occupancy (standers and agents heading for a spot) */
  function buildGrids(state) {
    const A = state.agents;
    if (X.cellNext.length < A.length + 1) X.cellNext = new Int32Array(A.length * 2 + 16);
    X.cellHead.fill(0);
    X.occGen = (X.occGen + 1) >>> 0; if (X.occGen === 0) { X.occ.fill(0); X.occGen = 1; }
    const inv = 1 / PM.spotPitch;
    for (const h of X.hv.values()) { h.n = 0; h.total = 0; }
    X.hdoor.clear();
    if (X.homes) for (let q = 0; q < X.homes.idle.length; q++) { const ib = X.homes.idle[q]; if (ib.type === 'tiger_habitat') X.hdoor.set(habDoor(state, ib), ib.id); }
    for (let k = 0; k < A.length; k++) {
      const a = A[k];
      if (!a || a.state === 'GONE' || a.aboard || a.inside) continue;
      const t = agentTile(a);
      X.cellNext[k] = X.cellHead[t]; X.cellHead[t] = k + 1;
      const hid = a.view >= 0 ? a.view : ((a.goal === 'idle' && a.state === 'WALK' && a.target >= 0) ? X.hdoor.get(a.target) : undefined);   // viewing, or on the way
      if (hid !== undefined) {
        let h = X.hv.get(hid); if (!h) { h = { n: 0, x: new Float32Array(32), y: new Float32Array(32), total: 0 }; X.hv.set(hid, h); }
        h.total++;
        if (a.view >= 0 && !a.approach && a.state === 'IDLE' && h.n < 32) { h.x[h.n] = a.tx; h.y[h.n] = a.ty; h.n++; }
      }
      if (a.approach && a.spotX >= 0) X.occ[Math.floor(a.spotY * inv) * X.occW + Math.floor(a.spotX * inv)] = X.occGen;
      else if (a.state === 'IDLE' || a.state === 'SIT' || a.state === 'CHEER') X.occ[Math.floor(a.ty * inv) * X.occW + Math.floor(a.tx * inv)] = X.occGen;
    }
  }
  /** a tile a person may stand on: path or dry ground (not wet, not wading) */
  const WADING_FT = BSU.params.hydro.thresholds.wading;
  const NO_STAND = { practice_field: 1, stadium: 1 };   // qa pass 3: crossable turf, but nobody settles on the pitch (the tailgate crowd stood on the field during a game)
  function standable(state, i) {
    if (i < 0 || i >= N) return false;
    const w = state.tiles.walk[i];
    if (!(w >= 1 && w <= 2) || state.tiles.depth[i] >= WADING_FT) return false;
    const o = state.tiles.owner[i];
    if (o >= 0) { const b = getBuilding(state, o); if (b && NO_STAND[b.type]) return false; }
    return true;
  }
  /**
   * Claim a standing spot near tile `ti`: the cells of a 0.5-tile grid in rings around the tile centre (4 nearest cells first, then outward), each ring
   * entered at an offset that depends on the agent id so a crowd spreads around the target instead of filling one corner; the first standable, free cell
   * wins. The straight walk to it must stay on standable ground (a corner of a building is never cut). Writes a.spotX/spotY and marks the cell taken;
   * false when nothing is free within spotRings cells (the agent then stands where it is). No rng: determined by the occupancy and the id.
   */
  function claimSpot(state, a, ti) {
    const pitch = PM.spotPitch, inv = 1 / pitch, occW = X.occW, occH = Math.ceil(H / pitch);
    const cx = ((ti % W)) + 0.5, cy = (((ti / W) | 0)) + 0.5, c0x = Math.floor(cx * inv), c0y = Math.floor(cy * inv);
    const fromX = fin(a.tx, cx), fromY = fin(a.ty, cy);
    for (let k = 0; k <= PM.spotRings; k++) {
      const ring = SPOT_RINGS[k], n = ring.length >> 1, s0 = (Math.imul(a.id + 1 + k * 977, 0x9E3779B1) >>> 12) % n;
      for (let j = 0; j < n; j++) {
        const q = ((s0 + j) % n) * 2, gx = c0x + ring[q], gy = c0y + ring[q + 1];
        if (gx < 0 || gy < 0 || gx >= occW || gy >= occH) continue;
        const cell = gy * occW + gx;
        if (X.occ[cell] === X.occGen) continue;
        let jit = X.jit[cell * 2];
        if (jit > 1) { X.jit[cell * 2] = jit = (hashFrac(cell, 0x6a17) - 0.5) * 0.08; X.jit[cell * 2 + 1] = (hashFrac(cell, 0x6a18) - 0.5) * 0.08; }   // a per-cell jitter, hashed once
        const x = (gx + 0.5) * pitch + jit, y = (gy + 0.5) * pitch + X.jit[cell * 2 + 1];
        const t = Math.floor(y) * W + Math.floor(x);
        if (!standable(state, t)) continue;
        if (k > 0) {   // the walk there: its midpoint and a third of the way must be standable too
          if (!standable(state, Math.floor((fromY + y) / 2) * W + Math.floor((fromX + x) / 2))) continue;
          if (k > 2 && !standable(state, Math.floor(fromY + (y - fromY) * 0.8) * W + Math.floor(fromX + (x - fromX) * 0.8))) continue;
        }
        X.occ[cell] = X.occGen;
        a.spotX = x; a.spotY = y;
        return true;
      }
    }
    return false;
  }
  /** a stable per-agent dwell in the params range (hash of the id) with ±20 % per visit from rng.sim; ticks */
  function dwellTicks(a) {
    const lo = PM.dwellTicks[0], hi = PM.dwellTicks[1];
    const base = lo + (hi - lo) * hashFrac(a.id, 0x6477);
    return Math.round(BSU.clamp(base * (0.8 + 0.4 * BSU.rng.sim.float()), lo, hi));
  }
  /** the agent stops here for a while: claim a spot (and walk to it), maybe sit on bare ground; the dwell counts from the moment it gets there */
  function settle(state, a, ctx, canSit) {
    if (a.inside) return;
    const i = agentTile(a);
    a.approach = false; a.spotX = -1; a.spotY = -1; a.view = -1;
    if (a.goal === 'idle' && a.target === i && claimHabitatSpot(state, a, i)) { a.sitPlan = false; return; }   // habitat pass: a place at the glass
    if (claimSpot(state, a, i)) a.approach = Math.abs(a.spotX - a.tx) + Math.abs(a.spotY - a.ty) > 0.02;
    if (!a.approach && a.vb >= 0) facePlace(state, a);
    a.sitPlan = false;
    if (canSit && a.state === 'IDLE' && !(ctx && (ctx.rain || ctx.advisory)) && state.tiles.surface[i] === BSU.SURF.NONE && depthAt(state, i) < 0.05 && BSU.rng.sim.chance(PM.sitShare)) a.sitPlan = true;
  }
  /** walk the last stretch to the claimed spot (a straight line, eased in and out); true while moving */
  function approachStep(state, a, ctx, mult) {
    const dx = a.spotX - a.tx, dy = a.spotY - a.ty, len = Math.sqrt(dx * dx + dy * dy);
    if (!(len > 0.012)) { finishApproach(state, a, ctx); return false; }
    const i = agentTile(a);
    const cls = state.tiles.walk[i] || 2;
    const base = M.stepSpeed(cls, { advisory: ctx.advisory, watch: ctx.watch, debris: (state.tiles.flags[i] & FLAG.DEBRIS) !== 0 }) * mult;
    let want = len < PM.brakeTiles ? Math.max(PM.brakeFloor, len / PM.brakeTiles) : 1;
    if (a.state !== 'FLEE') easeSpeed(a, want, mult); else a.spd = 1;
    let dist = base * a.spd * a.pace;
    if (dist >= len) { dist = len; }
    a.hd = Math.atan2(dy, dx); a.dir = M.dirOf(dx, dy);
    a.tx += dx / len * dist; a.ty += dy / len * dist; a.sd += dist;
    const here = agentTile(a);
    if (here !== a.lastTile) enterTile(state, a, here);
    if (dist >= len) { a.tx = a.spotX; a.ty = a.spotY; finishApproach(state, a, ctx); }
    return true;
  }
  /** S6: a visitor who stands at a building's edge turns to face it */
  function facePlace(state, a) {
    if (!(a.vb >= 0) || a.inside) return;
    let b = getBuilding(state, a.vb);
    if (!b && a.vb >= PLANT_ID0 && X.placeIdx) { const q = X.placeIdx.get(a.vb); b = q === undefined || !X.places[q] ? null : X.places[q].b; }   // a planted tree
    if (!b) return;
    const dx = b.tx + b.w / 2 - a.tx, dy = b.ty + b.h / 2 - a.ty; if (dx * dx + dy * dy < 0.01) return;
    a.hd = Math.atan2(dy, dx); a.dir = M.dirOf(dx, dy);
  }
  function finishApproach(state, a, ctx) {
    a.approach = false;
    if (a.vb >= 0 && !a.enter) facePlace(state, a);
    if (a.enter) { a.enter = false; a.inside = true; a.waitTicks = insideTicks(a, a.goal === 'visit' ? PL.inside : PL.classTicks); a.spotX = -1; a.spotY = -1; return; }
    if (a.sitPlan) { a.sitPlan = false; if (a.state === 'IDLE') a.state = 'SIT'; }
  }
  /** ease the speed fraction toward `want`: up over accelTicks, down 1.5× faster */
  function easeSpeed(a, want, mult) {
    const up = mult / PM.accelTicks;
    if (a.spd < want) a.spd = Math.min(want, a.spd + up); else a.spd = Math.max(want, a.spd - up * 1.5);
  }
  /** distance still to walk on the route when it is near its end (9 when further); standing goals brake on the approach instead */
  function remainingOnRoute(a) {
    const n = a.route.length - a.routeIdx;
    if (n > 3 || n <= 0) return 9;
    let x = a.tx, y = a.ty, r = 0;
    for (let k = a.routeIdx; k < a.route.length; k++) { const nx = ((a.route[k] % W)) + 0.5, ny = (((a.route[k] / W) | 0)) + 0.5; const ex = nx - x, ey = ny - y; r += Math.sqrt(ex * ex + ey * ey); x = nx; y = ny; }
    return r;
  }
  function standsOutdoors(a) { return a.goal === 'idle' || a.goal === 'parade' || a.goal === 'graduation' || a.goal === 'tile' || (a.goal === 'event' && a.next === 'inside') || a.goal === 'poboy'; }
  /** local avoidance: is a slower agent straight ahead (own tile or the next one along the heading), within yieldDist and the agent's width? lateral offsets count */
  function blockedAhead(state, a) {
    const A = state.agents, d = a.dir & 3, hx = DIRV[d][0], hy = DIRV[d][1], surf = state.tiles.surface;
    const ti = agentTile(a), tx0 = (ti % W), ty0 = ((ti / W) | 0);
    const la = a.lat * M.latScale(surf[ti]), ax = a.tx - hy * la, ay = a.ty + hx * la;
    for (let s = 0; s < 2; s++) {
      const x = tx0 + s * hx, y = ty0 + s * hy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const tl = y * W + x, ls = M.latScale(surf[tl]);   // the scanned tile's surface sets the others' offset scale
      let left = 8;                                       // a packed tile is not scanned in full: eight neighbours is plenty to find the one in the way
      for (let q = X.cellHead[tl]; q && left-- > 0; q = X.cellNext[q - 1]) {
        const o = A[q - 1];
        if (o === a || !o) continue;
        let ox = o.tx, oy = o.ty;
        if (o.step > 0.001) { const od = o.dir & 3, lo = o.lat * ls; ox -= DIRV[od][1] * lo; oy += DIRV[od][0] * lo; }
        const rx = ox - ax, ry = oy - ay, along = rx * hx + ry * hy, across = -rx * hy + ry * hx;
        if (along > 0.02 && along < PM.yieldDist && across < PM.yieldWidth && across > -PM.yieldWidth && o.step < a.step - PM.yieldSlower) return true;   // standing or slower
      }
    }
    return false;
  }
  /** estimated ticks of walking from the agent to a door tile (mixed path / grass pace plus a detour allowance) */
  function walkNeed(state, a, door) {
    const manh = Math.abs(((door % W)) + 0.5 - a.tx) + Math.abs((((door / W) | 0)) + 0.5 - a.ty);
    return manh * 1.35 / ((SPEED_BY_CLASS[1] + SPEED_BY_CLASS[2]) * 0.5);
  }
  /**
   * Leave-earlier. Slower walking (and the stand-and-chat dwell) would make a long walk to class miss the Dawn + Day window, so the morning
   * exodus starts before Dawn: in the last leadMax ticks of the Night each agent still inside its home picks a departure lead once (a stable
   * hash of its id spread over departSpread ticks, plus the excess of its estimated walk over leadAllow ticks, capped at leadMax) and sets
   * off when the Night has that long left. The Po'boy roll that Dawn used to make is made here, so the detour is part of the estimate. The
   * departures are staggered over seconds rather than all at the Dawn tick, which is also what stops a dorm emptying onto one tile.
   */
  function earlyDeparture(state, a, ctx) {
    if (a.leaveAt === 0) {
      a.leaveAt = -1;   // decided: no early start this cycle (until the roll below says otherwise)
      const cb = getBuilding(state, a.cls);
      if (!cb || effective(state, cb) <= 0 || a.skipClass) return;
      a.late = isLate(state, a); a.lateSet = true;   // campus life pass: the later period sleeps in (its morning starts at Dawn)
      if (a.late) return;
      refreshBuildingCaches(state);
      let need = walkNeed(state, a, doorTile(state, cb)), pb = null;
      if (X.homes.poboys.length && BSU.rng.sim.chance(P.poboyShare)) {
        pb = nearestOf(state, X.homes.poboys, Math.floor(a.tx), Math.floor(a.ty), true);
        if (pb && !poboyRoom(state, pb)) pb = null;
        if (pb) { const pd = doorTile(state, pb); need = walkNeed(state, a, pd) + (Math.abs(((pd % W)) - (doorTile(state, cb) % W)) + Math.abs((((pd / W) | 0)) - ((doorTile(state, cb) / W) | 0))) * 1.35 / ((SPEED_BY_CLASS[1] + SPEED_BY_CLASS[2]) * 0.5); }
      }
      a.leavePb = pb ? pb.id : -1;
      a.leaveAt = Math.max(1, Math.min(PM.leadMax, Math.round(hashFrac(a.id, 0x4f31) * PM.departSpread + Math.max(0, need - PM.leadAllow))));
    }
    if (a.leaveAt > 0 && ctx.nightLeft <= a.leaveAt) {
      if (a.leavePb >= 0) setGoal(state, a, 'poboy', a.leavePb, 'class'); else setGoal(state, a, 'class', a.cls, 'plan');
      a.early = true; a.leaveAt = -1;
    }
  }
  /** pure helper, the heading smoother: move angle `cur` toward `target` along the shorter arc by at most `maxStep` radians (render passes turnRate × frame time) */
  M.turnStep = function (cur, target, maxStep) {
    if (!Number.isFinite(cur)) return Number.isFinite(target) ? target : 0;
    if (!Number.isFinite(target)) return cur;
    let d = (target - cur) % TWO_PI;
    if (d > Math.PI) d -= TWO_PI; else if (d < -Math.PI) d += TWO_PI;
    const m = Math.abs(fin(maxStep, 0));
    return Math.abs(d) <= m ? target : cur + (d > 0 ? m : -m);
  };
  /** the lateral offset (tiles, in tx / ty) of a moving agent from its centre line, to the right of its heading; zero while standing. The sim spacing (blockedAhead) and render use the same rule */
  M.lateral = function (a, state) {
    if (!a || !(a.step > 0.001)) return { ox: 0, oy: 0 };
    const st = state || BSU.state, d = a.dir & 3, l = fin(a.lat, 0) * (st && st.tiles ? M.latScale(st.tiles.surface[agentTile(a)]) : 1);
    return { ox: -DIRV[d][1] * l, oy: DIRV[d][0] * l };
  };

  // ---------------------------------------------------------------------------
  // Movement (ARCHITECTURE §5.8; GDD §7 Pathfinding), reactions, stats, sampling
  // ---------------------------------------------------------------------------
  function requestRoute(state, a, sync) {
    const to = goalTile(state, a);
    if (to < 0) { a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; return false; }
    const from = agentTile(a);
    if (from === to) { a.route = [from]; a.routeIdx = 1; return true; }
    const r = sync ? M.routeSync(state, from, to, 'walk') : M.route(state, from, to, 'walk');
    if (r) { a.route = r; a.routeIdx = 1; a.routeFails = 0; return true; }
    // queued (null within the miss window means unreachable): wait and retry
    const key = routeKey(from, to, 'walk');
    if (X.missCache.has(key)) {
      a.routeFails++;
      a.waitTicks = P.legTicks;
      if (a.arrival && a.routeFails >= C.maxRouteFails) { a.route = []; arrive(state, a, null); }   // an unreachable landing goal: the cohort has arrived where it stands
      else if (!a.arrival && a.routeFails >= C.maxRouteFails) { a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; a.route = []; }
    }
    return false;
  }
  function enterTile(state, a, i) {
    a.lastTile = i;
    // desire lines: bare grass only
    if (state.tiles.surface[i] === BSU.SURF.NONE && state.tiles.owner[i] < 0) {
      const t = state.tiles.type[i];
      if (t === T.DRY || t === T.HIGH || t === T.WET) {
        const w = state.tiles.wear[i];
        if (w < 255) state.tiles.wear[i] = w + 1;
        if (state.tiles.wear[i] >= P.wearThreshold && !X.wornToday[i]) { X.wornToday[i] = 1; X.wornList.push(i); }
      }
    }
    // wading entry: the inner tube
    const d = wadeDepth(state, i);
    if (d >= BSU.params.hydro.thresholds.wading) {
      if (!a.wading) { a.wading = true; if (BSU.rng.sim.chance(P.tubeP)) a.tube = true; }
    } else { a.wading = false; a.tube = false; }
  }
  /** move an agent along its route by `dist` tiles; returns true when the goal tile is reached */
  function advance(state, a, dist, ctx) {
    const route = a.route;
    let guardN = 0;
    while (dist > 0 && a.routeIdx < route.length && guardN++ < 16) {
      const node = route[a.routeIdx];
      if (!validTile(node) || state.tiles.walk[node] === 0) { a.route = []; a.routeIdx = 0; return false; }   // re-plan next tick
      let nx = ((node % W)) + 0.5, ny = (((node / W) | 0)) + 0.5;
      if (a.routeIdx === route.length - 1 && !standsOutdoors(a) && a.state !== 'FLEE' && a.state !== 'BUS') {
        // the last step into a door: aim to the agent's own side of it (its lateral offset), so a crowd arriving together enters side by side, not through one point
        let sx = 0, sy = 0;
        if (a.routeIdx > 0) { const pn = route[a.routeIdx - 1]; sx = Math.sign(nx - (((pn % W)) + 0.5)); sy = Math.sign(ny - ((((pn / W) | 0)) + 0.5)); }
        if (sx === 0 && sy === 0) { sx = DIRV[a.dir & 3][0]; sy = DIRV[a.dir & 3][1]; }
        nx -= sy * a.lat; ny += sx * a.lat;
      }
      const dx = nx - a.tx, dy = ny - a.ty;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len > 1e-6) { a.dir = M.dirOf(dx, dy); a.hd = Math.atan2(dy, dx); }
      if (len <= dist) {
        a.tx = nx; a.ty = ny; dist -= len; a.sd += len; a.routeIdx++;
        if (a.lastTile !== node) enterTile(state, a, node);
      } else {
        a.tx += dx / len * dist; a.ty += dy / len * dist; a.sd += dist; dist = 0;
        const here = agentTile(a);
        if (here !== a.lastTile) enterTile(state, a, here);
      }
    }
    if (!Number.isFinite(a.tx) || !Number.isFinite(a.ty)) { a.tx = ((a.lastTile % W)) + 0.5; a.ty = (((a.lastTile / W) | 0)) + 0.5; }
    a.tx = BSU.clamp(a.tx, 0.5, W - 0.5); a.ty = BSU.clamp(a.ty, 0.5, H - 0.5);
    return a.routeIdx >= route.length;
  }
  function fleeCheck(state, a, ctx) {
    if (a.state === 'FLEE' || a.inside || a.state === 'SHELTER' || a.state === 'BUS') return;
    const gs = ctx.gators, gn = ctx.gn, R = P.fleeRadius + 0.5;
    for (let q = 0; q < gn; q++) {   // ctx.gX / gY / gI: the live gators' positions, gathered once a tick (this loop, agents × gators, was the hottest in the module)
      const ddx = a.tx - ctx.gX[q];
      if (ddx > R || ddx < -R) continue;
      const ddy = a.ty - ctx.gY[q];
      if (ddy > R || ddy < -R) continue;
      const g = gs[ctx.gI[q]];
      if (a.braveUntil > ctx.tick && fin(g.id, -1) === a.fleeGator) continue;   // N27: it has just run from this one: it walks past now (no flee loop on a path a gator lies beside)
      {
        // run 3 tiles away, opposite the gator
        const ax = Math.floor(a.tx), ay = Math.floor(a.ty);
        const dx = Math.sign(ax - Math.floor(fin(g.tx, ax))), dy = Math.sign(ay - Math.floor(fin(g.ty, ay)));
        let best = -1, bd = -1;
        for (let oy = -C.fleeDistance; oy <= C.fleeDistance; oy++) for (let ox = -C.fleeDistance; ox <= C.fleeDistance; ox++) {
          const x = ax + ox, y = ay + oy;
          if (!BSU.inBounds(x, y)) continue;
          const i = BSU.idx(x, y);
          if (state.tiles.walk[i] === 0) continue;
          const d = cheb(x, y, Math.floor(fin(g.tx, ax)), Math.floor(fin(g.ty, ay))) + (ox * dx + oy * dy) * 0.1;
          if (d > bd) { bd = d; best = i; }
        }
        a.prevGoal = { goal: a.goal, target: a.target, next: a.next };
        a.state = 'FLEE'; a.fleeUntil = ctx.tick + P.gatorFleeTicks; a.fleeGator = fin(g.id, -1);
        a.goal = 'flee'; a.target = best >= 0 ? best : agentTile(a); a.route = []; a.routeIdx = 0; a.inside = false; a.waitTicks = 0; clearStand(a);
        if (ctx.tick >= a.fleeCooldown) { a.fleeCooldown = ctx.tick + P.gatorFleeTicks; emit(EV.AGENT_FLEE, { id: a.id, gatorId: a.fleeGator }); }
        return;
      }
    }
  }
  function endFlee(state, a) {
    const pg = a.prevGoal || { goal: 'idle', target: -1, next: null };
    a.prevGoal = null; a.state = 'IDLE'; a.braveUntil = fin(state.tick, 0) + P.fleeAgainTicks;
    if (pg.goal === 'flee' || pg.goal === 'idle' && pg.target < 0) { a.goal = 'idle'; a.target = -1; a.route = []; return; }
    setGoal(state, a, pg.goal, pg.target, pg.next);
  }
  function splash(state, a, ctx) {
    if (ctx.tick - a.splashTick < C.splashEvery) return;
    a.splashTick = ctx.tick;
    const R = dep('render');
    if (R && R.particles && typeof R.particles.emit === 'function') {
      const e = state.tiles.elev[agentTile(a)] || 0;
      guard('splash', function () { R.particles.emit('splash', (a.tx - a.ty) * 32, (a.tx + a.ty) * 16 - e * 6, 2, {}); });
    }
  }
  function updateStats(state, a, ctx, moving) {
    const i = agentTile(a);
    const inWater = !a.inside && wadeDepth(state, i) >= BSU.params.hydro.thresholds.wading;
    if (inWater) a.wet = Math.min(1, a.wet + C.wetGainWade);
    else if (!a.inside && ctx.rain) a.wet = Math.min(1, a.wet + C.wetGainRain);
    else a.wet = Math.max(0, a.wet - C.wetDecay);
    if (!a.inside) a.bitten = Math.min(1, a.bitten + mosqAt(state, i) * C.bittenPerMosq);
    if (ctx.phase === SKY.DAY && !a.inside) a.energy = Math.max(0, a.energy - P.energyDrain / C.dayPhaseTicks);
    else if (a.inside && a.goal === 'home') a.energy = Math.min(1, a.energy + C.energyRestoreHome);
    let personal = C.mood.base;
    if (a.wet > 0.5) personal += C.mood.wet;
    if (a.bitten >= P.slapAt) personal += C.mood.bitten;
    if (a.tube) personal += C.mood.tube;
    if (a.state === 'FLEE') personal += C.mood.flee;
    if (a.state === 'CHEER' || a.cheerUntil > ctx.tick) personal += C.mood.cheer;
    a.mood = clamp01(0.5 * fin(state.economy.happiness, 60) / 100 + 0.5 * clamp01(personal));
    // props: cap > foam > beads > tube > umbrella
    if (a.prop === 'cap' && !(state.setPiece && state.setPiece.kind === 'graduation') && !ctx.graduationDay) a.prop = 'none';
    if (a.prop === 'foam' && !(state.sports && state.sports.game)) a.prop = 'none';
    if (a.prop === 'beads' && !X.beads) a.prop = 'none';
    if (a.prop === 'none' || a.prop === 'tube' || a.prop === 'umbrella') {
      if (a.tube && inWater) a.prop = 'tube';
      else if (ctx.rain && !a.inside) a.prop = 'umbrella';
      else a.prop = 'none';
    }
    // slap
    if (a.bitten >= P.slapAt && ctx.tick >= a.slapCooldown && !a.inside) { a.slapUntil = ctx.tick + C.slapTicks; a.slapCooldown = ctx.tick + C.slapCooldown; }
    // anim
    if (a.state === 'FLEE') a.anim = 'flee';
    else if (a.slapUntil > ctx.tick) a.anim = 'slap';
    else if (a.cheerUntil > ctx.tick || a.state === 'CHEER') a.anim = 'cheer';
    else if (a.waveUntil > ctx.tick) a.anim = 'wave';
    else if (a.state === 'SIT' && !moving) a.anim = 'sit';
    else if (a.state === 'WADE' || (moving && inWater)) a.anim = 'splash';
    else if (moving) a.anim = a.prop === 'umbrella' ? 'umbrella' : (a.prop === 'foam' ? 'foam' : (a.prop === 'beads' ? 'beads' : (a.prop === 'tube' ? 'tube' : 'walk')));
    else a.anim = ((a.view >= 0 || (a.vb >= 0 && (a.vhow === 'look' || a.vhow === 'watch'))) && !a.approach && !a.inside && a.state === 'IDLE') ? habitatPose(state, a, ctx) : 'idle';   // (S6: a picture of the statue, binoculars at the rookery, a wave at practice)
    a.frame = moving ? (a.frame + 1) & 1023 : (ctx.tick >> 3) & 1023;
  }
  function samplePresent(state, a, ctx) {
    const i = agentTile(a);
    const au = ctx.auras;
    const b = a.inside ? getBuilding(state, a.target) : null;
    const type = b ? b.type : '';
    const life = (au && au.life ? fin(au.life[i], 0) : 0) - (a.hungry ? C.skipPenalty : 0);   // P6: a skipped lunch samples −1 until Dawn
    const green = au && au.green ? fin(au.green[i], 0) : 0;
    const mosq = (a.inside && (type === 'rec_center' || type === 'union')) ? 0 : mosqAt(state, i);
    let heat = 0;
    if (ctx.advisory) {
      const shade = au && au.shade ? fin(au.shade[i], 0) : 0;
      const hm = au && au.heat ? fin(au.heat[i], 1) : 1;
      heat = BSU.clamp((ctx.heatIndex - PH.penaltyBase) / PH.penaltyDiv, 0, PH.penaltyCap) * (1 - Math.min(1, shade)) * hm;
      if (a.inside && (type === 'union' || type === 'library')) heat = 0;
      if (ctx.summerSession) heat *= BSU.params.econ.boardCards.summerSession.heatMult;
    }
    a.sample.life += life; a.sample.green += green; a.sample.mosq += mosq; a.sample.heat += heat; a.sample.n++;
    X.acc.life += life; X.acc.green += green; X.acc.mosq += mosq; X.acc.heat += heat; X.acc.n++;
  }

  /** one agent's tick; `mult` is 4 for an off-screen agent updated every 4th tick */
  function tickAgent(state, a, ctx, mult) {
    const tick = ctx.tick;
    if (a.state === 'GONE') return;
    if (a.aboard) return;   // inside a vehicle
    // evacuation: walk to the road, then vanish
    if (a.state === 'BUS' && a.evacUntil >= 0 && (tick >= a.evacUntil || a.routeIdx >= a.route.length && a.route.length)) { a.state = 'GONE'; a.route = []; return; }
    if (a.state === 'FLEE' && tick >= a.fleeUntil) endFlee(state, a);
    else fleeCheck(state, a, ctx);
    if (a.cheerUntil > tick && a.state === 'IDLE') a.state = 'CHEER';
    if (a.state === 'CHEER' && a.cheerUntil <= tick) a.state = 'IDLE';
    if (a.react > 0) { a.react -= mult; if (a.react <= 0) { a.react = 0; schedule(state, a, a.reactPhase, ctx); } }
    if (ctx.cyc >= a.classDue) {   // campus life pass: the late period's hour has come (or the walk from here needs the time): off to class from whatever it was doing
      a.classDue = 1e9;
      if (a.assignedCycle && !a.reachedClass && !a.skipClass && a.goal !== 'class' && a.state !== 'FLEE' && a.state !== 'SHELTER' && a.state !== 'BUS' && ctx.phase <= SKY.DAY && !X.sheltering && !X.evacuating && !state.setPiece && !(state.sports && state.sports.game)) { if (a.state === 'SIT') a.state = 'IDLE'; goClass(state, a); }
    }
    if (ctx.nightLeft > 0 && ctx.nightLeft <= PM.leadMax && a.inside && a.goal === 'home' && a.state === 'IDLE' && a.leaveAt >= 0) earlyDeparture(state, a, ctx);
    let moving = false;
    const bx = a.tx, by = a.ty;
    if (a.hold > 0) {   // a held start (leave-earlier stagger): stand where it is (still inside a building for a scheduled departure)
      a.hold -= mult;
      if (a.hold <= 0) { a.hold = 0; if (a.holdIn) { a.holdIn = false; a.inside = false; } }
    } else if (a.approach) {   // the last stretch to a claimed standing spot, or back to the door when a linger ends
      moving = approachStep(state, a, ctx, mult);
    } else if (a.waitTicks > 0) {
      a.waitTicks -= mult;
      if (a.waitTicks <= 0) {
        a.waitTicks = 0;
        if (a.linger) {   // the dwell outside is up: stand up, walk back to the door, go in for the usual short while
          a.linger = false; a.sitPlan = false; if (a.state === 'SIT') a.state = 'IDLE';
          const door = goalTile(state, a);
          if (door >= 0) { a.spotX = ((door % W)) + 0.5; a.spotY = (((door / W) | 0)) + 0.5; a.approach = true; a.enter = true; }
          else { a.inside = true; a.waitTicks = insideTicks(a, a.goal === 'visit' ? PL.inside : PL.classTicks); }
        } else if (a.next && a.state !== 'FLEE') nextLeg(state, a, ctx);
        else if (a.goal !== 'idle' && a.target >= 0 && a.state === 'WALK') { /* retry the route */ }
      }
    } else if (a.state === 'WALK' || a.state === 'WADE' || a.state === 'FLEE' || a.state === 'BUS') {
      if (!a.route.length || a.routeIdx >= a.route.length) {
        if (a.route.length && a.routeIdx >= a.route.length) {
          if (a.state === 'FLEE') { a.route = []; a.routeIdx = 0; }
          else if (a.state === 'BUS') { a.state = 'GONE'; return; }
          else arrive(state, a, ctx);
        } else if (a.state === 'FLEE') { requestRoute(state, a, true); }
        else requestRoute(state, a, false);
      }
      if (a.route.length && a.routeIdx < a.route.length && a.state !== 'IDLE') {
        const i = agentTile(a);
        const d = wadeDepth(state, i);
        let cls = state.tiles.walk[i];
        if (d >= BSU.params.hydro.thresholds.wading) { cls = 4; if (a.state === 'WALK') a.state = 'WADE'; }
        else if (a.state === 'WADE') a.state = 'WALK';
        if (!cls) cls = 2;
        const mods = { advisory: ctx.advisory, watch: ctx.watch, debris: (state.tiles.flags[i] & FLAG.DEBRIS) !== 0 };
        const base = M.stepSpeed(cls, mods) * mult;
        let speed;
        if (a.state === 'FLEE') { speed = Math.max(base, SPEED_BY_CLASS[1] * mult); a.spd = 1; }   // urgency: a flee runs at path pace on any ground, no easing, no yielding
        else if (a.state === 'BUS') { speed = Math.max(base, SPEED_BY_CLASS[1] * mult); a.spd = 1; }
        else {
          let want = 1;
          if (a.goal === 'shelter') a.spd = 1;   // a storm shelter run is not eased either
          else {
            if (mult === 1 && a.step > 0 && blockedAhead(state, a)) want = PM.yieldMult;   // ease down 30 % rather than overlap a slower agent straight ahead
            if (!standsOutdoors(a)) { const rem = remainingOnRoute(a); if (rem < PM.brakeTiles) want = Math.min(want, Math.max(0.55, rem / PM.brakeTiles)); }   // ease into a door
            easeSpeed(a, want, mult);
          }
          speed = base * a.spd * a.pace;
        }
        moving = true;
        const done = advance(state, a, speed, ctx);
        if (a.state === 'WADE') splash(state, a, ctx);
        if (done) {
          if (a.state === 'FLEE') { a.route = []; a.routeIdx = 0; }
          else if (a.state === 'BUS') { a.state = 'GONE'; return; }
          else arrive(state, a, ctx);
        }
      }
    } else if (a.state === 'IDLE' && a.goal === 'idle' && !a.inside && a.target < 0 && !a.next && ctx.phase !== SKY.NIGHT && !state.setPiece && BSU.rng.sim.chance(C.idleWanderP)) {
      planNext(state, a, ctx);   // campus life pass: a student left with nothing to do (a flee that ended, a route that failed) picks the day up again, at any hour (it was Golden only)
    }
    if (a.tx === bx && a.ty === by) { a.step = 0; if (!moving) a.spd = 0; } else { const sx = a.tx - bx, sy = a.ty - by; a.step = Math.sqrt(sx * sx + sy * sy) / mult; }
    updateStats(state, a, ctx, moving);
  }

  // ---------------------------------------------------------------------------
  // Storm: shelter (D41), evacuation, release
  // ---------------------------------------------------------------------------
  /** greedy, rng-free: agent index order, nearest shelter (Chebyshev to its footprint, ties by lower id) with remaining capacity */
  M.shelter = function (state, capacities) {
    guard('shelter', function () {
      if (!state || !state.agents) return;
      ensure(state);
      const caps = [];
      if (capacities && typeof capacities === 'object') {
        for (const k in capacities) {
          const id = Number(k), cap = Math.floor(fin(capacities[k], 0));
          const b = getBuilding(state, id);
          if (b && cap > 0) caps.push({ b: b, id: id, left: cap });
        }
      }
      caps.sort(function (p, q) { return p.id - q.id; });
      X.sheltering = true;
      const A = state.agents;
      for (let k = 0; k < A.length; k++) {
        const a = A[k];
        if (!present(a) || a.state === 'BUS') continue;
        const tx = Math.floor(a.tx), ty = Math.floor(a.ty);
        let best = null, bd = 1e9;
        for (let q = 0; q < caps.length; q++) {
          const c = caps[q];
          if (c.left <= 0) continue;
          const d = nearestBuildingTile(c.b, tx, ty);
          if (d < bd) { bd = d; best = c; }
        }
        if (!best) { a.unsheltered = true; continue; }
        best.left--;
        a.unsheltered = false;
        if (a.state === 'FLEE') endFlee(state, a);
        setGoal(state, a, 'shelter', best.id, null);
      }
    });
  };
  /** every agent boards a bus: walk to the nearest road tile and despawn over one day; buses run on the roads */
  M.evacuate = function (state) {
    guard('evacuate', function () {
      if (!state || !state.agents) return;
      ensure(state);
      X.evacuating = true;
      const roads = [];
      for (let i = 0; i < N; i++) if (state.tiles.surface[i] === BSU.SURF.ROAD && state.tiles.walk[i] > 0) roads.push(i);
      const A = state.agents;
      for (let k = 0; k < A.length; k++) {
        const a = A[k];
        if (!present(a)) continue;
        const tx = Math.floor(a.tx), ty = Math.floor(a.ty);
        let best = -1, bd = 1e9;
        for (let q = 0; q < roads.length; q++) { const d = cheb(tx, ty, (roads[q] % W), ((roads[q] / W) | 0)); if (d < bd) { bd = d; best = roads[q]; } }
        if (a.state === 'FLEE') endFlee(state, a);
        a.state = 'BUS'; a.goal = 'tile'; a.target = best >= 0 ? best : agentTile(a); a.route = []; a.routeIdx = 0; a.inside = false; a.waitTicks = 0; a.next = null; clearStand(a);
        a.evacUntil = fin(state.tick, 0) + C.evacuateTicks + (a.id % 20);
        if (best < 0) a.evacUntil = fin(state.tick, 0) + 1;
      }
      spawnBuses(state, true, 'evac');
    });
  };
  function releaseStorm(state) {
    X.sheltering = false; X.evacuating = false;
    const A = state.agents;
    for (let k = 0; k < A.length; k++) {
      const a = A[k];
      if (!a || a.state === 'GONE') continue;
      if (a.state === 'SHELTER' || a.goal === 'shelter') { a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; a.route = []; a.routeIdx = 0; a.inside = false; }
      if (a.state === 'BUS') { a.state = 'GONE'; a.route = []; }
      a.unsheltered = false;
    }
    removeVehicles(state, function (v) { return v.kind === 'bus' && v.tag === 'evac'; });
    X.lastPhase = -1;
  }

  // ---------------------------------------------------------------------------
  // Arrivals (D42, GDD §10.1) and vehicles (§7)
  // ---------------------------------------------------------------------------
  function makeVehicle(kind, route, speed, extra) {
    const t0 = route.length ? route[0] : 0;
    const v = { kind: kind, tx: ((t0 % W)) + 0.5, ty: (((t0 / W) | 0)) + 0.5, px: 0, py: 0, route: route, routeIdx: 0, state: 'GO', payload: 0, ttl: 0, dir: 1, frame: 0, tag: '' };
    v.px = v.tx; v.py = v.ty;
    v.speed = speed;
    if (extra) for (const k in extra) v[k] = extra[k];
    return v;
  }
  function removeVehicles(state, pred) {
    const V = state.vehicles;
    for (let k = V.length - 1; k >= 0; k--) if (V[k] && pred(V[k])) V.splice(k, 1);
  }
  function bayouRoute(state) {
    const b = Array.isArray(state.plot.bayou) ? state.plot.bayou.filter(validTile) : [];
    if (!b.length) return [];
    const li = b.indexOf(state.plot.landing);
    return li >= 0 ? b.slice(0, li + 1) : b.slice();
  }
  function landingTile(state) {
    const s = state.plot.landingShoulder;
    if (validTile(s) && state.tiles.walk[s] > 0) return s;
    if (validTile(s)) return walkableSpawn(state, s);
    const l = state.plot.landing;
    if (validTile(l)) return walkableSpawn(state, l);
    return foundersFront(state);
  }
  function roadEntry(state) {
    const hw = Array.isArray(state.plot.highway) ? state.plot.highway.filter(validTile) : [];
    const start = hw.length ? hw[0] : -1;
    const f = foundersFront(state), fx = (f % W), fy = ((f / W) | 0);
    let best = -1, bd = 1e9;
    for (let i = 0; i < N; i++) if (state.tiles.surface[i] === BSU.SURF.ROAD) { const d = cheb(fx, fy, (i % W), ((i / W) | 0)); if (d < bd) { bd = d; best = i; } }
    return { start: start, end: best >= 0 ? best : (hw.length ? hw[hw.length - 1] : -1) };
  }
  /** CREATES the arriving agents (parked inside the vehicles) and the vehicles that bring them */
  M.spawnArrival = function (state, count, kind) {
    guard('spawnArrival', function () {
      if (!state || !state.agents) return;
      ensure(state);
      count = Math.max(0, Math.floor(fin(count, 0)));
      kind = (kind === 'bus' || kind === 'founding') ? kind : 'pirogue';
      const pending = kind === 'founding' ? count : 0;
      const students = fin(state.economy.students, 0) + pending;
      const newTarget = students > 0 ? Math.min(P.cap, P.base + Math.floor(students / P.perStudents)) : 0;
      const n = Math.max(0, newTarget - liveCount(state));
      const k = X.nextArrival++;
      X.homesDirty = true; refreshBuildingCaches(state);
      const r = BSU.rng.sim;
      const ids = [];
      const A = state.agents;
      for (let q = 0; q < n; q++) {
        const id = A.length;
        const a = makeAgent(state, r, id, undefined);
        a.arrival = k; a.aboard = true; a.inside = true; a.state = 'IDLE';
        A.push(a); ids.push(id);
      }
      X.arrivals.set(k, { kind: kind, count: count, announced: false, ids: ids });
      // vehicles
      const vehicles = [];
      if (kind === 'bus') {
        const re = roadEntry(state);
        let route = null;
        if (validTile(re.start) && validTile(re.end)) route = M.routeSync(state, re.start, re.end, 'road');
        if (!route) route = validTile(re.end) ? [re.end] : (validTile(re.start) ? [re.start] : [landingTile(state)]);
        const nb = fleetSize(state);
        for (let q = 0; q < nb; q++) vehicles.push(makeVehicle('bus', route, P.vehicleSpeed.bus / 10, { arrival: k, delay: q * 8, unloadAt: route[route.length - 1] }));
      } else {
        const nv = BSU.clamp(Math.ceil(count / C.pirogueCapacity), 1, P.piroguesMax);
        const route = bayouRoute(state);
        const spd = route.length > 1 ? (route.length - 1) / C.pirogueTicks : 0;
        for (let q = 0; q < (kind === 'founding' ? P.piroguesMax : nv); q++) vehicles.push(makeVehicle('pirogue', route.length ? route : [landingTile(state)], spd, { arrival: k, delay: q * 6, unloadAt: landingTile(state), ttl: route.length > 1 ? 0 : C.pirogueTicks }));
      }
      for (let q = 0; q < vehicles.length; q++) { vehicles[q].ids = ids.filter(function (id, idx) { return idx % vehicles.length === q; }); vehicles[q].payload = vehicles[q].ids.length; state.vehicles.push(vehicles[q]); }
      // park the agents on the vehicle's first tile
      for (let q = 0; q < vehicles.length; q++) { const v = vehicles[q]; for (let z = 0; z < v.ids.length; z++) { const a = A[v.ids[z]]; a.tx = v.tx; a.ty = v.ty; a.px = v.tx; a.py = v.ty; } }
      if (n === 0 && !vehicles.length) { const g = X.arrivals.get(k); g.announced = true; emit(EV.AGENT_ARRIVE, { count: count, kind: kind }); }
    });
  };
  /** the students step off: walk to Founders'/their dorm, waving */
  function unload(state, v) {
    const g = X.arrivals.get(v.arrival);
    const at = walkableSpawn(state, validTile(v.unloadAt) ? v.unloadAt : landingTile(state));
    for (let z = 0; z < v.ids.length; z++) {
      const a = state.agents[v.ids[z]];
      if (!a) continue;
      a.tx = ((at % W)) + 0.5; a.ty = (((at / W) | 0)) + 0.5; a.px = a.tx; a.py = a.ty; a.lastTile = at;
      a.inside = false; a.aboard = false;
      if (claimSpot(state, a, at)) { a.tx = a.spotX; a.ty = a.spotY; a.px = a.tx; a.py = a.ty; a.lastTile = agentTile(a); a.spotX = -1; a.spotY = -1; }   // step ashore over the landing, not onto one tile
      a.waveUntil = fin(state.tick, 0) + C.waveTicks;
      rehome(state, a);
      homeGoal(state, a);
      if (a.goal === 'home') { a.hold = z % PM.unloadSpread; a.holdIn = false; }   // and set off a few ticks apart
    }
    if (!v.ids.length && g && !g.announced) { g.announced = true; emit(EV.AGENT_ARRIVE, { count: g.count, kind: g.kind }); }
    v.ids = []; v.payload = 0;
  }
  /** more buildings pass: the buses of every fleet (game-day loop, arrivals, evacuation): the base fleet plus two for each finished Bus Depot, at most four more */
  function fleetSize(state) {
    const l = listBuildings(state, 'bus_depot'); let n = 0;
    for (let k = 0; k < l.length; k++) if (isComplete(l[k]) && effective(state, l[k]) > 0) n++;
    return BSU.params.sports.buses + 2 * Math.min(2, n);
  }
  M.fleetSize = function (state) { return fleetSize(state); };
  function spawnBuses(state, on, tag) {
    removeVehicles(state, function (v) { return v.kind === 'bus' && v.tag === tag; });
    if (!on) return;
    const Tr = dep('terrain');
    let loop = null;
    if (Tr && typeof Tr.paradeRoute === 'function') loop = Tr.paradeRoute(state);
    if (!Array.isArray(loop) || loop.length < 2) { const re = roadEntry(state); loop = (validTile(re.start) && validTile(re.end)) ? M.routeSync(state, re.start, re.end, 'road') : null; }
    if (!Array.isArray(loop) || loop.length < 2) loop = Array.isArray(state.plot.highway) && state.plot.highway.length > 1 ? state.plot.highway.filter(validTile) : null;
    if (!loop || loop.length < 2) return;
    const nb = fleetSize(state);
    for (let q = 0; q < nb; q++) {
      const v = makeVehicle('bus', loop, C.busLoopSpeed / 10, { tag: tag, delay: q * Math.floor(loop.length / nb) });
      v.state = 'LOOP';
      state.vehicles.push(v);
    }
  }
  /** 3 buses looping the parade route / roads at 5 tiles/s (game day) */
  M.gameDayBuses = function (state, on) { guard('gameDayBuses', function () { if (!state || !state.vehicles) return; ensure(state); spawnBuses(state, !!on, 'game'); }); };
  /** the fogger truck loops the paths within 8 tiles of an active abatement station (Dusk) */
  M.startFogger = function (state, postId) {
    guard('startFogger', function () {
      if (!state || !state.vehicles) return;
      ensure(state);
      const b = getBuilding(state, postId);
      if (!b) return;
      const door = doorTile(state, b), dx0 = (door % W), dy0 = ((door / W) | 0);
      // BFS over path/road/boardwalk tiles within the radius
      const seen = new Uint8Array(N), order = [], q = [door]; seen[door] = 1;
      while (q.length) {
        const cur = q.shift(); order.push(cur);
        const nb = BSU.nbr4(cur);
        for (let k = 0; k < nb.length; k++) { const n = nb[k]; if (seen[n]) continue; const s = state.tiles.surface[n]; if (s < 1 || s > 3) continue; if (cheb(dx0, dy0, (n % W), ((n / W) | 0)) > C.foggerRadius) continue; seen[n] = 1; q.push(n); }
      }
      let route = order.length > 1 ? order : [door];
      // out and back so the truck returns to the station
      route = route.concat(route.slice(0, -1).reverse());
      removeVehicles(state, function (v) { return v.kind === 'fogger' && v.post === b.id; });
      const v = makeVehicle('fogger', route, P.vehicleSpeed.fogger / 10, { post: b.id, ttl: C.foggerTicks });
      v.state = 'LOOP';
      state.vehicles.push(v);
    });
  };
  /** 4–8 'navy' pirogues shuttling from the bayou to the flooded dorms' nearest water tile for 3 days */
  M.launchCajunNavy = function (state, dormIds) {
    guard('launchCajunNavy', function () {
      if (!state || !state.vehicles) return;
      ensure(state);
      const ids = Array.isArray(dormIds) ? dormIds : [];
      const boats = BSU.clamp(PS.cajunNavyBoats[0] + ids.length, PS.cajunNavyBoats[0], PS.cajunNavyBoats[1]);
      const bayou = bayouRoute(state);
      const start = bayou.length ? bayou[0] : (validTile(state.plot.landing) ? state.plot.landing : foundersFront(state));
      const targets = [];
      for (let k = 0; k < ids.length; k++) {
        const b = getBuilding(state, ids[k]);
        if (!b) continue;
        let best = -1, bd = 1e9;
        for (let i = 0; i < N; i++) if (stepCost(state, i, 'water')) { const d = nearestBuildingTile(b, (i % W), ((i / W) | 0)); if (d < bd) { bd = d; best = i; } }
        if (best >= 0) targets.push(best);
      }
      if (!targets.length) targets.push(validTile(state.plot.landing) ? state.plot.landing : start);
      for (let q = 0; q < boats; q++) {
        const to = targets[q % targets.length];
        const route = M.routeSync(state, start, to, 'water') || [start, to];
        const v = makeVehicle('cajunNavy', route, P.vehicleSpeed.pirogue / 10, { ttl: C.cajunNavyTicks, delay: q * 10 });
        v.state = 'SHUTTLE';
        state.vehicles.push(v);
      }
    });
  };
  /** n officer-style crew sprites walk from the nearest Wildlife Post (or Founders') to a target tile and back */
  M.crewSprites = function (state, target, n) {
    guard('crewSprites', function () {
      if (!state || !state.vehicles || !validTile(target)) return;
      ensure(state);
      n = BSU.clamp(Math.floor(fin(n, C.crewN)), 1, 12);
      const posts = listBuildings(state, 'wildlife_post').filter(isComplete);
      const post = posts.length ? nearestOf(state, posts, (target % W), ((target / W) | 0), false) : null;
      const from = post ? doorTile(state, post) : foundersFront(state);
      const to = walkableSpawn(state, target);
      const route = M.routeSync(state, from, to, 'walk') || [from];
      for (let q = 0; q < n; q++) {
        const v = makeVehicle('crew', route, P.vehicleSpeed.officer / 10, { delay: q * 4, ttl: 60 });
        v.state = 'GO';
        state.vehicles.push(v);
      }
    });
  };
  /** move a vehicle along its route; returns true when the end of the route is reached */
  function advanceVehicle(v, dist) {
    const route = v.route;
    let g = 0;
    while (dist > 0 && v.routeIdx < route.length && g++ < 32) {
      const node = route[v.routeIdx];
      const nx = ((node % W)) + 0.5, ny = (((node / W) | 0)) + 0.5;
      const dx = nx - v.tx, dy = ny - v.ty, len = Math.abs(dx) + Math.abs(dy);
      if (len > 0.0001) v.dir = M.dirOf(dx, dy);
      if (len <= dist) { v.tx = nx; v.ty = ny; dist -= len; v.routeIdx++; }
      else { v.tx += dx / len * dist; v.ty += dy / len * dist; dist = 0; }
    }
    if (!Number.isFinite(v.tx) || !Number.isFinite(v.ty)) { v.tx = W / 2; v.ty = H / 2; }
    v.tx = BSU.clamp(v.tx, 0.5, W - 0.5); v.ty = BSU.clamp(v.ty, 0.5, H - 0.5);
    return v.routeIdx >= route.length;
  }
  function tickVehicles(state, ctx) {
    const V = state.vehicles;
    for (let k = V.length - 1; k >= 0; k--) {
      const v = V[k];
      if (!v) { V.splice(k, 1); continue; }
      v.px = v.tx; v.py = v.ty;
      v.frame = (v.frame + 1) & 1023;
      if (v.delay > 0) { v.delay--; continue; }
      const spd = fin(v.speed, 0.3);
      let done = false;
      if (v.state === 'GO') {
        if (v.route.length <= 1) { done = --v.ttl <= 0 || v.ttl < 0; if (!isInt(v.ttl) || v.ttl <= 0) done = true; }
        else done = advanceVehicle(v, spd);
        if (done) {
          if (v.arrival) { unload(state, v); v.state = 'BACK'; v.route = v.route.slice().reverse(); v.routeIdx = 0; }
          else if (v.kind === 'crew') { v.state = 'WAIT'; v.ttl = 30; }
          else { v.state = 'BACK'; v.route = v.route.slice().reverse(); v.routeIdx = 0; }
        }
      } else if (v.state === 'WAIT') {
        if (--v.ttl <= 0) { v.state = 'BACK'; v.route = v.route.slice().reverse(); v.routeIdx = 0; }
      } else if (v.state === 'BACK') {
        if (v.route.length <= 1 || advanceVehicle(v, spd)) V.splice(k, 1);
      } else if (v.state === 'LOOP') {
        if (v.route.length <= 1 || advanceVehicle(v, spd)) { v.routeIdx = 0; v.route = v.route.slice().reverse(); }
        if (v.kind === 'fogger' && --v.ttl <= 0) V.splice(k, 1);
      } else if (v.state === 'SHUTTLE') {
        if (v.route.length <= 1 || advanceVehicle(v, spd)) { v.routeIdx = 0; v.route = v.route.slice().reverse(); }
        if (--v.ttl <= 0) V.splice(k, 1);
      } else V.splice(k, 1);
    }
  }

  // ---------------------------------------------------------------------------
  // Lifecycle: init (listeners set flags only), reset, tick (§5.1 step 6)
  // ---------------------------------------------------------------------------
  function on(name, fn) {
    BSU.events.on(name, function (payload) { try { fn(payload || {}); } catch (e) { if (BSU.SELFTEST) throw e; BSU.error('agents', 'on:' + name, e); } }, 'agents');
  }
  M.init = function (state) {
    guard('init', function () {
      BSU.events.clear('agents');
      on(EV.TILE_CHANGED, function (p) { M.invalidateRoutes(BSU.state || state, p.i); X.homesDirty = true; if (p.what !== 'water' && p.what !== 'decor') X.pathsDirty = true; });
      on(EV.ENROLL_ROUND, function (p) { X.pendingArrivals.push({ count: fin(p.admitted, 0), kind: 'pirogue' }); });
      on(EV.ENROLL_LOCK, function (p) {
        const n = Math.max(0, Math.floor(fin(p.admitted, 0)));
        if (p.kind === 'fall') { const bus = Math.floor(n * 0.5); if (bus > 0) X.pendingArrivals.push({ count: bus, kind: 'bus' }); if (n - bus > 0) X.pendingArrivals.push({ count: n - bus, kind: 'pirogue' }); }
        else if (n > 0) X.pendingArrivals.push({ count: n, kind: 'pirogue' });
      });
      on(EV.ENROLL_ATTRITION, function () { /* the daily reconcile despawns the excess */ });
      on(EV.ENROLL_GRADUATION, function () { /* idem */ });
      on(EV.BUILDING_PLACED, function () { X.homesDirty = true; X.pathsDirty = true; });
      on(EV.BUILDING_REMOVED, function () { X.homesDirty = true; X.rehomeAll = true; });
      on(EV.BUILDING_COMPLETE, function () { X.homesDirty = true; X.rehomeAll = true; });
      on(EV.STORM_PASSED, function () { X.releaseShelter = true; });
      on(EV.GAME_KICKOFF, function () { X.lastPhase = -1; });
      on(EV.GAME_FINAL, function () { X.lastPhase = -1; X.pendingBuses = false; });
      on(EV.GAME_SCORE, function (p) { if (p.side === 'home') X.cheerUntil = -2; });
      on(EV.FESTIVAL_START, function (p) { if (p.id === 'mardiGras') X.beads = true; });
      on(EV.FESTIVAL_END, function (p) { if (p.id === 'mardiGras') X.beads = false; });
      on(EV.SKY_PHASE, function () { /* transitions are detected in tick from weather.sky() */ });
      on(EV.GATOR_CAMPUS, function () { /* flee is proximity-checked each tick */ });
    });
  };
  /** both cases regenerate from (seed, tick) with a derived stream; rng.sim is drawn in neither */
  M.reset = function (state, fresh) {
    guard('reset', function () {
      X = newCtx(); X.root = state;
      if (!state || !state.tiles) return;
      if (!Array.isArray(state.agents)) state.agents = [];
      if (!Array.isArray(state.vehicles)) state.vehicles = [];
      M.regenerate(state);
    });
  };
  /** called internally at flags.newDay; exposed for tests */
  M.resetDaySamples = function (state) {
    guard('resetDaySamples', function () {
      ensure(state);
      const n = X.acc.n;
      X.lastSample = { life: n ? X.acc.life / n : 0, green: n ? X.acc.green / n : 0, mosq: n ? X.acc.mosq / n : 0, heat: n ? X.acc.heat / n : 0, n: n };
      X.acc.life = 0; X.acc.green = 0; X.acc.mosq = 0; X.acc.heat = 0; X.acc.n = 0;
      const A = state.agents || [];
      for (let k = 0; k < A.length; k++) { const a = A[k]; if (!a) continue; a.sample.life = 0; a.sample.green = 0; a.sample.mosq = 0; a.sample.heat = 0; a.sample.n = 0; a.bitten = 0; }
    });
  };
  function dayRoll(state) {
    M.resetDaySamples(state);
    // desire lines: tiles that crossed the threshold today and were not reported yesterday
    const fresh = [];
    for (let k = 0; k < X.wornList.length; k++) { const i = X.wornList[k]; if (!X.reportedYesterday[i] && state.tiles.wear[i] >= P.wearThreshold - P.wearDecay) fresh.push(i); }
    X.reportedYesterday.fill(0);
    for (let k = 0; k < X.wornList.length; k++) X.reportedYesterday[X.wornList[k]] = 1;
    X.wornToday.fill(0); X.wornList.length = 0;
    if (fresh.length && X.desireLineDay !== calDay(state)) { X.desireLineDay = calDay(state); emit(EV.AGENT_DESIRE_LINE, { tiles: fresh }); }
    reconcile(state);
  }
  function visibleRect() {
    const R = dep('render');
    if (R && typeof R.visibleTiles === 'function') {
      const v = R.visibleTiles();
      if (v && isInt(v.x0) && isInt(v.x1) && isInt(v.y0) && isInt(v.y1)) return { x0: v.x0 - P.offscreenMargin, y0: v.y0 - P.offscreenMargin, x1: v.x1 + P.offscreenMargin, y1: v.y1 + P.offscreenMargin };
    }
    return { x0: -1, y0: -1, x1: W, y1: H };
  }
  M.tick = function (state, flags) {
    guard('tick', function () {
      if (!state || !state.tiles || !Array.isArray(state.agents)) return;
      ensure(state);
      if (!Array.isArray(state.vehicles)) state.vehicles = [];
      const tick = fin(state.tick, 0);
      drainQueue(state);
      // queued arrivals from the enroll listeners
      while (X.pendingArrivals.length) { const p = X.pendingArrivals.shift(); M.spawnArrival(state, p.count, p.kind); }
      if (X.releaseShelter) { X.releaseShelter = false; releaseStorm(state); }
      if (X.rehomeAll) { X.rehomeAll = false; X.homesDirty = true; refreshBuildingCaches(state); const A = state.agents; for (let k = 0; k < A.length; k++) if (A[k] && A[k].state !== 'GONE') rehome(state, A[k]); }
      if (flags && flags.newDay) dayRoll(state);
      refreshBuildingCaches(state);
      // per-tick context
      const heat = heatInfo(state);
      const B = dep('buildings');
      let auras = null;
      if (B && typeof B.auras === 'function') auras = B.auras(state);
      const dp = BSU.dayParts(calDay(state));
      const ctx = {
        tick: tick, phase: skyPhase(state), advisory: heat.advisory, heatIndex: heat.index, rain: raining(state),
        watch: stormPhase(state) === STORM.WATCH, gators: gators(state), auras: auras,
        summerSession: timerActive(state, 'summerSession'),
        sickShare: fin(state.economy.students, 0) > 0 ? BSU.clamp(fin(state.wildlife && state.wildlife.sick, 0) / Math.max(1, fin(state.economy.students, 0)), 0, 1) : 0,
        graduationDay: dp.date === BSU.params.econ.graduationDate, nightLeft: 0, gn: 0, gX: X.gX, gY: X.gY, gI: X.gI,
        cyc: cycleTick(state)
      };
      // campus life pass (N27): students run from a gator that is ASHORE; one swimming under a boardwalk or lying in the water at its den scares nobody
      for (let k = 0; k < ctx.gators.length && ctx.gn < 64; k++) { const g = ctx.gators[k]; if (!g || g.state === 'WRANGLED' || g.state === 'SWIM') continue; const gx = fin(g.tx, -99), gy = fin(g.ty, -99); if (gx >= 0 && gy >= 0 && gx < W && gy < H) { const gt = state.tiles.type[(gy | 0) * W + (gx | 0)]; if (gt === T.OPEN_WATER || gt === T.BAYOU || gt === T.POND) continue; } X.gX[ctx.gn] = gx + 0.5; X.gY[ctx.gn] = gy + 0.5; X.gI[ctx.gn] = k; ctx.gn++; }
      if (ctx.phase === SKY.NIGHT && state.sky && !state.sky.scripted) ctx.nightLeft = Math.max(0, BSU.SKY_TICKS[SKY.NIGHT] - fin(state.sky.phaseTick, 0));
      X.visible = visibleRect();
      const vis = X.visible;
      const A = state.agents;
      buildGrids(state);
      // phase transitions and the game / set-piece overrides
      const game = !!(state.sports && state.sports.game);
      const sp = state.setPiece ? state.setPiece.kind : null;
      const phaseChanged = ctx.phase !== X.lastPhase || game !== X.lastGame || sp !== X.lastSetPiece;
      if (phaseChanged) {
        if (ctx.phase === SKY.DAWN && X.lastPhase !== SKY.DAWN && !game && !sp) guard('errands', function () { assignErrands(state); });   // S6: before the day's plans are made
        if (ctx.phase === SKY.DAWN && X.lastPhase !== SKY.DAWN) { X.assigned = 0; X.reached = 0; X.served.clear(); X.skips = 0; X.turnedAway = 0; for (let k = 0; k < A.length; k++) if (A[k]) A[k].hungry = false; }   // P6: every kitchen's count and every skipped lunch start over at Dawn
        if (ctx.phase === SKY.DUSK && X.lastPhase !== SKY.DUSK && X.lastPhase !== -1) X.lastAttendance = X.assigned ? X.reached / X.assigned : 1;
        if (ctx.phase === SKY.DUSK && X.lastPhase !== SKY.DUSK) X.poboyRuns.clear();   // the morning's Po'boy runs are counted from the leave-earlier window before Dawn
        if (game && !X.lastGame) spawnBuses(state, true, 'game');
        if (!game && X.lastGame) spawnBuses(state, false, 'game');
        X.lastPhase = ctx.phase; X.lastGame = game; X.lastSetPiece = sp;
        // a phase change used to move the whole campus at once; Golden, Dusk and Night now reach each agent over reactTicks (a stable hash of the id), so the crowd does not set off (or stop) as one block. Day is already under way from Dawn, Dawn has the early departures, and games / set pieces / storms stay immediate
        const stagger = (ctx.phase === SKY.GOLDEN || ctx.phase === SKY.DUSK || ctx.phase === SKY.NIGHT) && !game && !sp && !X.evacuating && !X.sheltering && PM.reactTicks > 0;
        for (let k = 0; k < A.length; k++) {
          const a = A[k];
          if (!present(a)) continue;
          if (stagger) { a.react = 1 + Math.floor(hashFrac(a.id, 0x7e11 + ctx.phase) * (ctx.phase === SKY.NIGHT ? PL.nightSpread : PM.reactTicks)); a.reactPhase = ctx.phase; }
          else { a.react = 0; schedule(state, a, ctx.phase, ctx); }
        }
      }
      // cheer on a home score
      if (X.cheerUntil === -2) { X.cheerUntil = tick + C.cheerTicks; for (let k = 0; k < A.length; k++) { const a = A[k]; if (present(a) && (a.goal === 'event' || game)) a.cheerUntil = X.cheerUntil; } }
      // graduation cap toss at set-piece tick 100
      if (sp === 'graduation' && state.setPiece.tick === C.capTossTick && !X.capToss) { X.capToss = true; for (let k = 0; k < A.length; k++) { const a = A[k]; if (present(a)) { a.prop = 'cap'; a.cheerUntil = tick + C.cheerTicks; } } }
      if (sp !== 'graduation') X.capToss = false;
      // agents
      for (let k = 0; k < A.length; k++) {
        const a = A[k];
        if (!a || a.state === 'GONE' || a.aboard) continue;
        a.px = a.tx; a.py = a.ty; a.psd = a.sd;
        const tx = a.tx | 0, ty = a.ty | 0;
        const onScreen = tx >= vis.x0 && tx <= vis.x1 && ty >= vis.y0 && ty <= vis.y1;
        if (onScreen) tickAgent(state, a, ctx, 1);
        else if ((a.id % P.offscreenRate) === (tick % P.offscreenRate)) tickAgent(state, a, ctx, P.offscreenRate);
        samplePresent(state, a, ctx);
      }
      tickVehicles(state, ctx);
      state.agents = A;
    });
  };

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------
  /** state.agents (read-only for others) */
  M.list = function (state) { return (state && Array.isArray(state.agents)) ? state.agents : []; };
  /** state.vehicles */
  M.vehicles = function (state) { return (state && Array.isArray(state.vehicles)) ? state.vehicles : []; };
  /** the completed calendar day's mean over agents ({n: 0} before the first) */
  M.sample = function (state) { if (state) ensure(state); const s = X.lastSample; return { life: s.life, green: s.green, mosq: s.mosq, heat: s.heat, n: s.n }; };
  /** the last completed sky cycle's reached/assigned ratio (1 before the first) */
  M.classAttendance = function (state) { if (state) ensure(state); const v = X.lastAttendance; return Number.isFinite(v) ? BSU.clamp(v, 0, 1) : 1; };
  /** '.' key: a random present agent (presentation randomness: rng.fx) */
  M.follow = function (state) {
    return guard('follow', function () {
      const A = M.list(state).filter(present);
      if (!A.length) return null;
      return A[BSU.rng.fx.int(A.length)] || null;
    }) || null;
  };
  /** the present agent nearest (tx, ty) within radius tiles, or null */
  M.nearest = function (state, tx, ty, radius) {
    return guard('nearest', function () {
      const A = M.list(state);
      let best = null, bd = fin(radius, 1) + 0.5;
      for (let k = 0; k < A.length; k++) { const a = A[k]; if (!present(a) || a.inside) continue; const d = Math.max(Math.abs(a.tx - fin(tx, -99)), Math.abs(a.ty - fin(ty, -99))); if (d <= bd) { bd = d; best = a; } }
      return best;
    }) || null;
  };
  /** inspect panel rows */
  M.inspect = function (state, id) {
    return guard('inspect', function () {
      const A = M.list(state);
      const a = isInt(id) ? A[id] : null;
      if (!a) return { name: '', major: '', year: 0, mood: 0, activity: '', quote: '' };
      let activity;
      if (a.state === 'GONE') activity = 'Away';
      else if (a.arrival) activity = 'Arriving';
      else if (a.state === 'FLEE') { const g = gators(state).find(function (x) { return x && x.id === a.fleeGator; }); activity = 'Fleeing: ' + (g && g.name ? g.name : 'a gator'); }
      else if (a.state === 'WADE') activity = 'Wading';
      else if (a.state === 'SHELTER') activity = 'Sheltering';
      else if (a.state === 'BUS') activity = 'Evacuating';
      else if (a.state === 'CHEER') activity = 'Cheering';
      else if (a.state === 'SIT') activity = 'Wilting in the shade';
      else if (a.inside) { const vb = a.goal === 'visit' ? getBuilding(state, a.target) : null; activity = a.goal === 'class' ? 'In class' : (a.goal === 'home' ? 'In the dorm' : (a.goal === 'dining' ? 'At lunch' : (vb ? (vb.id === a.home ? 'In the dorm' : (VISIT_TEXT[vb.type] || 'Inside')) : 'Inside'))); }
      else if (a.goal === 'idle' && a.strolling) activity = 'Out for a walk';
      else activity = GOAL_TEXT[a.goal] || 'Idle';
      const D = dep('data');
      const quotes = (D && D.students && Array.isArray(D.students.quotes) && D.students.quotes.length) ? D.students.quotes : ['Geaux.'];
      return { name: a.name, major: a.major, year: a.year, mood: a.mood, activity: activity, quote: quotes[a.id % quotes.length] };
    }) || { name: '', major: '', year: 0, mood: 0, activity: '', quote: '' };
  };

  /** test hooks (functions only, D46): route-cache / queue inspection */
  M._debug = {
    placeWeights: function (state, agentId, cyc, part) { refreshBuildingCaches(state); placeCounts(state); const a = state.agents[agentId], toClass = a.assignedCycle && !a.reachedClass && !a.skipClass, cb = toClass ? getBuilding(state, a.cls) : null, until = toClass ? Math.min(a.classDue, PL.classBy) : (hashFrac(a.id, 0x6865 + calDay(state)) < PL.homeEarlyShare ? PHASE_START[SKY.DUSK] : PL.parts[3]); return { until: until, toClass: toClass, list: X.places.map(function (pl) { return { type: pl.b.type, w: placeWeight(state, pl, part, a.tx | 0, a.ty | 0, 1, fin(state.tick, 0), cyc, until, cb), need: needTo(pl.b, a.tx | 0, a.ty | 0) }; }) }; },
    places: function (state) { refreshBuildingCaches(state); placeCounts(state); return { places: X.places.map(function (p) { return { id: p.b.id, type: p.b.type, how: p.v.how, max: p.v.max, n: p.n, edges: p.edges.length, sent: X.placeSent.get(p.b.id) || 0 }; }), plantTiles: X.plantTiles.slice() }; },   // S6: the buildings students visit now, and the path tiles beside planted trees
    cacheSize: function () { return X.routeCache.size; },
    cacheHas: function (from, to, grid) { return X.routeCache.has(routeKey(from, to, grid || 'walk')); },
    queueSize: function () { return X.queue.length; },
    counters: function () { return { assigned: X.assigned, reached: X.reached }; },
    // P6 (tests): today's served count per kitchen, students turned away at a door and lunches skipped, and a kitchen's throughput in agents
    dining: function (state) { const served = {}; X.served.forEach(function (v, k) { served[k] = v; }); return { served: served, turnedAway: X.turnedAway, skips: X.skips, hungry: (state && state.agents ? state.agents.filter(function (a) { return a && a.hungry; }).length : 0) }; },
    diningCap: function (state, id) { const b = getBuilding(state, id); return b ? diningCapAgents(state, b) : 0; },
    // habitat pass (tests): the share of idle strolls a habitat draws, n idle picks, and a habitat's front / door / standing cells ([x, y, row, …])
    habShare: function () { return habShare(); },
    idleTargets: function (state, n) { const out = [], a = state.agents[0]; for (let k = 0; k < n; k++) out.push(idleSpot(state, a, BSU.rng.sim, false)); return out; },
    habitat: function (state, id) { const b = getBuilding(state, id); if (!b) return null; const fl = habFrontLeft(state, b); const C = habCells(b); return { fl: fl, door: habDoor(state, b), spots: habSpots(state, b, fl), max: C.max, spotX: Array.from(C.xs), spotY: Array.from(C.ys), outX: C.out }; }
  };

  // ---------------------------------------------------------------------------
  // selfTest (§10.6): private state, stubbed deps, recorded emits; never the live bus
  // ---------------------------------------------------------------------------
  M.selfTest = function () {
    const notes = [];
    const savedCtx = X, savedDeps = M._deps, savedSim = BSU.rng.sim.state;
    const rec = [];
    const A = function (c, m) { BSU.assert(c, 'agents: ' + m); };
    try {
      // --- stubs -------------------------------------------------------------
      const life = new Float32Array(N), green = new Float32Array(N), shade = new Float32Array(N), heatMap = new Float32Array(N).fill(1);
      const dorm = { id: 0, type: 'dorm', tx: 20, ty: 20, w: 3, h: 2, built: 1, ruin: false, flooded: false, tier: 0 };
      const hall = { id: 1, type: 'lecture_hall', tx: 30, ty: 20, w: 3, h: 2, built: 1, ruin: false, flooded: false, tier: 0 };
      const blds = [dorm, hall];
      let gatorList = [];
      let advisory = false, fixedPhase = -1;
      const phaseOf = function (t) { const c = ((t % 300) + 300) % 300; let acc = 0; for (let p = 0; p < 5; p++) { acc += BSU.SKY_TICKS[p]; if (c < acc) return p; } return 4; };
      M._deps = {
        emit: function (name, payload) { rec.push({ name: name, payload: payload }); },
        buildings: {
          list: function (s, t) { return blds.filter(function (b) { return !t || b.type === t; }); },
          get: function (s, id) { return blds[id] || null; },
          footprint: function (s, id) { const b = blds[id]; return b ? BSU.footprintTiles(b.tx, b.ty, b.w, b.h) : []; },
          effective: function () { return 1; },
          auras: function () { return { life: life, green: green, shade: shade, heat: heatMap, dining: new Uint8Array(N), mosq: new Float32Array(N), noise: new Float32Array(N) }; },
          shelterAssignments: function () { return {}; }, at: function () { return null; }
        },
        wildlife: { gators: function () { return gatorList; }, onCampus: function () { return []; }, mosqAt: function () { return 0; }, gatorGridPassable: function () { return true; } },
        weather: {
          sky: function (s) { const ph = fixedPhase >= 0 ? fixedPhase : phaseOf(s.tick); return { phase: ph, t: 0, phaseTick: fixedPhase >= 0 ? 0 : ((((s.tick % 300) + 300) % 300) - PHASE_START[ph]), scripted: false }; },   // campus life pass: the phase's own clock runs (the day plan reads the cycle tick)
          raining: function () { return false; }, rainAt: function () { return 0; },
          heat: function () { return { index: advisory ? 100 : 80, advisory: advisory, wave: false }; },
          date: function (s) { const d = BSU.dayParts(s.calendar.day); return { day: d.day, year: d.year, month: d.month, dom: d.dom, str: '', season: d.season, semester: d.semester }; },
          storm: function () { return null; }
        },
        hydro: { depthAt: function () { return 0; } },
        sports: { season: function (s) { return s.sports; } },
        progress: { timer: function () { return null; }, timers: function () { return []; } },
        render: null, terrain: null, sprites: { agentLook: function (n) { return n & 511; } }, data: BSU.data
      };
      const mkState = function (seed) {
        const s = BSU.newState(seed);
        s.tiles.walk.fill(2); s.tiles.type.fill(T.DRY);
        for (let b = 0; b < blds.length; b++) { const fp = BSU.footprintTiles(blds[b].tx, blds[b].ty, blds[b].w, blds[b].h); for (let k = 0; k < fp.length; k++) { s.tiles.owner[fp[k]] = b; s.tiles.walk[fp[k]] = 0; } }
        for (let x = 20; x <= 33; x++) { s.tiles.walk[22 * W + x] = 1; s.tiles.surface[22 * W + x] = BSU.SURF.PATH; }
        s.plot.founders = { tx: 40, ty: 7 };
        s.calendar.day = 10;
        return s;
      };
      const flagsDay = { newDay: true, newMonth: false, newYear: false, newSemester: false, day: 0 };
      const flagsNone = { newDay: false, newMonth: false, newYear: false, newSemester: false, day: 0 };
      const run = function (s, n, day) { for (let k = 0; k < n; k++) { M.tick(s, day ? flagsDay : flagsNone); s.tick++; } };

      // 1. A* on a 20×20 open grid; a wall with a gap; a blocked target; cost classes
      {
        const s = BSU.newState(11); s.tiles.walk.fill(0);
        for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) s.tiles.walk[BSU.idx(x, y)] = 2;
        M.reset(s, true);
        const r = M.routeSync(s, BSU.idx(0, 0), BSU.idx(19, 19), 'walk');
        A(r && r.length === 39, 'open-grid A* length 39, got ' + (r && r.length));
        let steps4 = true; for (let k = 1; k < r.length; k++) { const d = Math.abs(((r[k] % W)) - ((r[k - 1] % W))) + Math.abs((((r[k] / W) | 0)) - (((r[k - 1] / W) | 0))); if (d !== 1) steps4 = false; }
        A(steps4, 'A* steps are 4-connected');
        for (let y = 0; y < 20; y++) if (y !== 5) s.tiles.walk[BSU.idx(10, y)] = 0;
        M.invalidateRoutes(s, BSU.idx(10, 0));
        const r2 = M.routeSync(s, BSU.idx(0, 0), BSU.idx(19, 19), 'walk');
        A(r2 && r2.indexOf(BSU.idx(10, 5)) >= 0, 'A* routes through the one gap');
        s.tiles.walk[BSU.idx(19, 19)] = 0; M.invalidateRoutes(s, BSU.idx(19, 19));
        A(M.routeSync(s, BSU.idx(0, 0), BSU.idx(19, 19), 'walk') === null, 'blocked target → null');
        for (let y = 0; y < 20; y++) s.tiles.walk[BSU.idx(10, y)] = 2;
        for (let x = 0; x < 20; x++) s.tiles.walk[BSU.idx(x, 1)] = 1;
        M.reset(s, true);
        const r3 = M.routeSync(s, BSU.idx(0, 0), BSU.idx(19, 0), 'walk');
        let onPath = 0; for (let k = 0; k < r3.length; k++) if ((((r3[k] / W) | 0)) === 1) onPath++;
        A(onPath >= 17, 'the class-1 corridor is preferred (' + onPath + ' of ' + r3.length + ' on it)');
        A(M.route(s, -1, 5, 'walk') === null && M.route(s, 5, 99999, 'walk') === null && M.route(s, NaN, 5) === null, 'bad tiles → null');
      }
      // 2. speed table
      A(Math.abs(M.stepSpeed(1) - P.speed.path / 10) < 1e-9 && Math.abs(M.stepSpeed(2) - P.speed.dry / 10) < 1e-9 && Math.abs(M.stepSpeed(3) - P.speed.wet / 10) < 1e-9 && Math.abs(M.stepSpeed(4) - P.speed.wading / 10) < 1e-9, 'walk-class speed table follows params.agents.speed');
      A(Math.abs(M.stepSpeed(1) * BSU.params.time.baseTps - 1.1) < 0.11, 'a student on a path covers about 1.1 tiles per real second at 1× (movement pass)');
      A(Math.abs(M.stepSpeed(1, { advisory: true }) - 0.8 * P.speed.path / 10) < 1e-9 && M.stepSpeed(0) === 0 && M.stepSpeed(NaN) === 0, 'heat advisory ×.8');
      // 3. count
      {
        const s = BSU.newState(1);
        const cnt = function (n) { s.economy.students = n; return M.count(s); };
        A(cnt(0) === 0 && cnt(120) === 44 && cnt(5000) === 240 && cnt(20000) === 300 && cnt(-5) === 0, 'count formula');
        A(M.count(null) === 0 && M.count({}) === 0, 'count on bad input');
      }
      // 4. regenerate determinism
      {
        const s = mkState(4); s.economy.students = 500; s.tick = 700;
        M.reset(s, true);
        const sig = function () { return s.agents.map(function (a) { return a.name + '|' + a.home + '|' + a.cls + '|' + a.tx + ',' + a.ty; }).join(';'); };
        A(s.agents.length === 60, 'regenerate builds count(state) agents (60), got ' + s.agents.length);
        const s1 = sig(); M.reset(s, false); const s2 = sig();
        A(s1 === s2, 'regenerate is deterministic for (seed, tick)');
        s.tick = 701; M.reset(s, false);
        A(sig() !== s1, 'a different tick regenerates different agents');
        A(s.agents.every(function (a) { return a.home === 0 && a.cls === 1 && Number.isFinite(a.tx) && Number.isFinite(a.ty) && a.tx > 0 && a.tx < W && a.ty > 0 && a.ty < H; }), 'homes, classes and positions valid');
        A(s.agents[0].name.indexOf(' ') > 0 && s.agents[0].year >= 1 && s.agents[0].year <= 4, 'name and year');
      }
      // 5. reconcile
      {
        const s = mkState(5); s.economy.students = 1000; M.reset(s, true);
        run(s, 1, true);
        const live = function () { return s.agents.filter(function (a) { return a.state !== 'GONE'; }).length; };
        A(live() === 80 && s.agents.length === 80, 'reconcile → 80 live at 1000 students');
        s.economy.students = 500; run(s, 1, true);
        A(live() === 60 && s.agents.length === 80, 'reconcile → 60 live, 80 kept (never spliced), got ' + live() + '/' + s.agents.length);
        s.economy.students = 1500; run(s, 1, true);
        A(live() === 100 && s.agents.length === 100, 'reconcile spawns the missing ones at home');
      }
      // 6. route cache invalidation
      {
        const s = mkState(6); M.reset(s, true);
        const from = BSU.idx(2, 2), to = BSU.idx(12, 2);
        A(M.routeSync(s, from, to, 'walk') !== null && M._debug.cacheHas(from, to, 'walk'), 'route cached');
        M.invalidateRoutes(s, BSU.idx(30, 30));
        A(M._debug.cacheHas(from, to, 'walk'), 'kept for a tile outside its bbox');
        M.invalidateRoutes(s, BSU.idx(6, 2));
        A(!M._debug.cacheHas(from, to, 'walk'), 'dropped for a tile inside its bbox');
      }
      // 6b. habitat pass: the viewing layout mirrors sprites.HABITAT (when the sprite modules are loaded) and fits the 0.5-tile grid and the cap
      {
        const H = BSU.sprites && BSU.sprites.HABITAT, same = function (a, b) { return Array.isArray(b) && a.length === b.length && a.every(function (v, i) { return v === b[i]; }); };
        A(HB_MAX === 12 && HB_SPOT_X.length * HB_SPOT_Y.length + HB_SPOT_Y.length >= HB_MAX && HB_SPOT_X.every(function (v) { return v > 2 && v < 3 && (v * 2) % 1 === 0.5; }) && HB_SPOT_Y.every(function (v) { return (v * 2) % 1 === 0.5; }), 'habitat cells sit on the centres of the 0.5-tile grid, on the plaza (depth 2–3)');
        if (H) A(same(HB_SPOT_X, Array.from(H.SPOT_X)) && same(HB_SPOT_Y, Array.from(H.SPOT_Y)), 'agents.js habitat cells equal sprites.HABITAT.SPOT_X / SPOT_Y');
      }
      // 7. sampling means
      {
        const s = mkState(7); s.economy.students = 120; M.reset(s, true);
        s.tiles.walk.fill(0);
        const t1 = BSU.idx(5, 40), t2 = BSU.idx(9, 40);
        s.tiles.walk[t1] = 2; s.tiles.walk[t2] = 2;
        life[t1] = 4; life[t2] = 8; s.tiles.mosq[t1] = 0.2; s.tiles.mosq[t2] = 0.4;
        s.agents.length = 2;
        const place = function (a, t) { a.tx = ((t % W)) + 0.5; a.ty = (((t / W) | 0)) + 0.5; a.px = a.tx; a.py = a.ty; a.lastTile = t; a.inside = false; a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; a.route = []; };
        place(s.agents[0], t1); place(s.agents[1], t2);
        s.tick = 30;   // Day phase
        run(s, 100, false);
        A(M.sample(s).n === 0, 'sample() is zeros before the first day roll');
        s.economy.students = 0;
        run(s, 1, true);
        const sm = M.sample(s);
        A(sm.n === 200 && Math.abs(sm.life - 6) < 1e-6 && Math.abs(sm.mosq - 0.3) < 1e-6 && sm.heat === 0, 'sample means life 6, mosq .3, heat 0, n 200; got ' + JSON.stringify(sm));
        A(s.agents.every(function (a) { return a.tx > 0 && a.tx < W && a.ty > 0 && a.ty < H && Number.isFinite(a.mood); }), 'agents in bounds, finite');
        life[t1] = 0; life[t2] = 0; s.tiles.mosq[t1] = 0; s.tiles.mosq[t2] = 0;
      }
      // 8. class attendance 7/10
      {
        const s = mkState(8); s.economy.students = 120; M.reset(s, true);
        s.agents.length = 10;
        for (let k = 0; k < 10; k++) { const a = s.agents[k]; a.cls = 1; a.home = 0; }
        // three agents stranded on an island
        for (let k = 7; k < 10; k++) { const t = BSU.idx(3 + k, 50); const a = s.agents[k]; a.tx = ((t % W)) + 0.5; a.ty = (((t / W) | 0)) + 0.5; a.lastTile = t; for (let y = 48; y <= 52; y++) for (let x = 5; x <= 15; x++) s.tiles.walk[BSU.idx(x, y)] = 0; s.tiles.walk[t] = 2; }
        s.tick = 0;
        refreshBuildingCaches(s); for (let k = 0; k < X.places.length; k++) X.placeSeen.set(X.places[k].b.id, 0);   // (no errand today: one of ten would have its first period at a building nobody has been to, and this block counts the hall's ten)
        run(s, 180, false);   // Dawn → Day → Golden → Dusk (175)
        const ca = M.classAttendance(s);
        A(Math.abs(ca - 0.7) < 1e-9, 'classAttendance 7/10 = ' + ca + ' counters ' + JSON.stringify(M._debug.counters()));
      }
      // 9. flee
      {
        const s = mkState(9); s.economy.students = 120; M.reset(s, true);
        s.agents.length = 1;
        const a = s.agents[0];
        s.tick = 30; run(s, 1, false);
        gatorList = [{ id: 3, name: 'Professor Snaps', tx: Math.floor(a.tx) + 1, ty: Math.floor(a.ty), state: 'WANDER' }];
        rec.length = 0;
        run(s, 30, false);
        const flees = rec.filter(function (e) { return e.name === EV.AGENT_FLEE; });
        A(flees.length === 1 && flees[0].payload.id === 0 && flees[0].payload.gatorId === 3, 'agent:flee fired once, got ' + flees.length);
        A(M.inspect(s, 0).activity.indexOf('Snaps') > 0 || a.state !== 'FLEE', 'inspect names the gator while fleeing');
        gatorList = [];
        run(s, 40, false);
        A(a.state !== 'FLEE', 'flee ends after gatorFleeTicks');
      }
      // 10. desire line
      {
        const s = mkState(10); s.economy.students = 120; M.reset(s, true);
        s.agents.length = 1;
        const a = s.agents[0];
        const g = BSU.idx(10, 45), o = BSU.idx(11, 45);
        a.tx = 10.5; a.ty = 45.5; a.lastTile = g; a.inside = false;
        fixedPhase = SKY.DAY; s.tick = 30; run(s, 1, false);       // schedule once (Day, held)
        a.state = 'WALK'; a.goal = 'tile'; a.target = g; a.route = []; a.routeIdx = 0; a.next = null; a.waitTicks = 0;
        for (let k = 0; k < 40; k++) { a.route.push(o); a.route.push(g); }
        run(s, 800, false);   // 360 before the movement pass halved the walking speed
        A(s.tiles.wear[g] >= P.wearThreshold, 'wear reached ' + s.tiles.wear[g]);
        rec.length = 0;
        run(s, 1, true);
        const dl = rec.filter(function (e) { return e.name === EV.AGENT_DESIRE_LINE; });
        A(dl.length === 1 && dl[0].payload.tiles.indexOf(g) >= 0, 'one agent:desireLine with the tile');
        run(s, 1, true);
        A(rec.filter(function (e) { return e.name === EV.AGENT_DESIRE_LINE; }).length === 1, 'not re-reported the next day');
        fixedPhase = -1;
      }
      // 11. direction mapping
      A(M.dirOf(1, 0) === 0 && M.dirOf(0, 1) === 1 && M.dirOf(-1, 0) === 2 && M.dirOf(0, -1) === 3, 'direction mapping');
      // 12. founding arrival
      {
        const s = mkState(12); s.economy.students = 0; M.reset(s, true);
        A(s.agents.length === 0, 'no agents at 0 students (D15)');
        rec.length = 0;
        M.spawnArrival(s, 120, 'founding');
        A(s.agents.length === 44 && s.agents.every(function (a) { return a.arrival > 0 && a.state !== 'GONE'; }), 'founding creates 44 in-flight agents');
        A(s.vehicles.filter(function (v) { return v.kind === 'pirogue'; }).length === 3, '3 pirogues');
        run(s, 1, true);
        A(s.agents.length === 44 && s.agents.every(function (a) { return a.arrival > 0 && a.state !== 'GONE'; }), 'the daily reconcile ignores in-flight agents');
        run(s, 300, false);
        const arr = rec.filter(function (e) { return e.name === EV.AGENT_ARRIVE; });
        A(arr.length === 1 && arr[0].payload.count === 120 && arr[0].payload.kind === 'founding', 'one agent:arrive{120, founding}, got ' + arr.length);
        A(s.agents.some(function (a) { return !a.arrival; }), 'arrivals clear on reaching the goal');
        s.economy.students = 120; run(s, 1, true);
        A(s.agents.filter(function (a) { return a.state !== 'GONE'; }).length === 44, '44 live after the cohort is counted');
        A(s.agents.every(function (a) { return a.tx > 0 && a.tx < W && a.ty > 0 && a.ty < H; }), 'nobody left the map');
      }
      // 13. queue dedup and budget
      {
        const s = mkState(13); M.reset(s, true); s.tick = 1000;
        const a0 = BSU.idx(1, 1), b0 = BSU.idx(60, 60);
        for (let k = 0; k < 8; k++) A(M.route(s, a0, BSU.idx(40, 40 + k), 'walk') !== null, 'search ' + k + ' runs within the budget');
        for (let k = 0; k < 30; k++) A(M.route(s, a0, b0, 'walk') === null, 'the 9th key is queued');
        A(M._debug.queueSize() === 1, 'queue holds one entry for 30 identical requests, got ' + M._debug.queueSize());
        s.tick++; M.tick(s, flagsNone);
        A(M.route(s, a0, b0, 'walk') !== null && M._debug.queueSize() === 0, 'answered next tick from the cache');
      }
      // 14. shelter assignment
      {
        const s = mkState(14); s.economy.students = 120; M.reset(s, true);
        s.agents.length = 4;
        const put = function (k, x, y) { const a = s.agents[k]; a.tx = x + 0.5; a.ty = y + 0.5; a.inside = false; a.state = 'IDLE'; a.goal = 'idle'; a.target = -1; a.route = []; };
        put(0, 21, 24); put(1, 31, 24); put(2, 32, 25); put(3, 22, 25);
        M.shelter(s, { 0: 1, 1: 5 });
        A(s.agents[0].goal === 'shelter' && s.agents[0].target === 0, 'nearest agent takes building 0');
        A(s.agents[1].target === 1 && s.agents[2].target === 1, 'next two take building 1');
        A(s.agents[3].target === 1, 'the full building is never assigned again');
        s.tick = 30; run(s, 60, false);
        A(s.agents.filter(function (a) { return a.state === 'SHELTER'; }).length >= 3, 'agents reach their shelters');
        M.evacuate(s);
        A(s.agents.every(function (a) { return a.state === 'BUS' || a.state === 'GONE'; }), 'evacuate → BUS');
        run(s, 130, false);
        A(s.agents.every(function (a) { return a.state === 'GONE'; }), 'evacuated agents despawn within a day');
      }
      // robustness: bad inputs never throw
      M.tick(null, null); M.tick({}, null); M.shelter(null, null); M.evacuate(null); M.spawnArrival(null, 3, 'bus'); M.inspect(null, 0); M.nearest(null, 0, 0, 1); M.follow(null); M.sample(null); M.classAttendance(null);
      M.startFogger(null, 0); M.launchCajunNavy(null, []); M.gameDayBuses(null, true); M.crewSprites(null, 5, 3); M.invalidateRoutes(null, 5);
      for (let k = 0; k < rec.length; k++) A(BSU.events.known(rec[k].name), 'recorded event is registered: ' + rec[k].name);
      notes.push('A*/queue/cache, count, regenerate, reconcile, sampling, attendance, flee, desire line, arrival, shelter/evacuate ok');
      return { ok: true, notes: notes.join('; ') };
    } catch (e) {
      return { ok: false, notes: (e && e.message) || String(e) };
    } finally {
      X = savedCtx; M._deps = savedDeps; BSU.rng.sim.state = savedSim;
    }
  };
})();
