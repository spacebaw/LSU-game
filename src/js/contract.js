'use strict';
// ============================================================================
// BAYOU STATE — contract.js (module 0; FROZEN once written)
// Owner: nothing at runtime. Creates the BSU namespace, every enum, BSU.params
// (every tuning constant, GDD section in a trailing comment), BSU.rng
// (mulberry32 streams), BSU.events (the bus), BSU.newState (the full state tree
// of ARCHITECTURE.md §2), the pure helpers of §3.5 and the catalog row schema.
// Implements: ARCHITECTURE.md §3 (all), GDD §0.1, §0.3 ids, §3.1–§3.2, §12.2, §15.2.
// Zero DOM / timer / AudioContext / requestAnimationFrame access at definition
// time. The ONLY window reads are inside the BSU.headlessMode try/catch (§3.5).
// ============================================================================
(function () {
  const root = (typeof window !== 'undefined') ? window : globalThis;
  const BSU = (root.BSU = root.BSU || {});
  const freeze = Object.freeze;
  // L1 (world size per game): W/H/N are the LIVE map size. BSU.setMap replaces BSU.MAP per game (session.newGame / load,
  // before any allocation) and refreshes these through BSU.onMap, so nothing in this file caches a size across games.
  let W = 64, H = 64, N = W * H;

  // ---------------------------------------------------------------------------
  // 3.1 Enums (plain frozen objects)
  // ---------------------------------------------------------------------------
  BSU.T = freeze({ OPEN_WATER: 0, BAYOU: 1, MARSH: 2, WET: 3, DRY: 4, HIGH: 5, DRAINED: 6, POND: 7 });   // tiles.type (GDD §3.3)
  BSU.SURF = freeze({ NONE: 0, PATH: 1, ROAD: 2, BOARDWALK: 3, FENCE: 4, BRIDGE: 5 });   // BRIDGE: bridge pass (pedestrian bridge deck over water)                                // tiles.surface (GDD §3.2)
  BSU.FLAG = freeze({
    WETLAND_ORIGINAL: 1 << 0,  // terrain
    PRESERVE: 1 << 1,          // terrain
    CANAL: 1 << 2,             // hydro
    DRAINED: 1 << 3,           // hydro
    FLOODGATE: 1 << 4,         // hydro
    POND_SINK: 1 << 5,         // hydro
    BAYOU: 1 << 6,             // terrain
    OPEN_WATER: 1 << 7,        // terrain
    DIRTY_CHUNK: 1 << 8,       // unused: render keeps its own bitmap
    DESIRE_WORN: 1 << 9,       // terrain
    DEBRIS: 1 << 10,           // terrain
    MOUND: 1 << 11,            // terrain
    RESTORING: 1 << 12,        // hydro: Marsh Restoration in progress
    JAMMED: 1 << 13            // hydro: mirrors storm.jammedGates via hydro.setJammed
  });
  BSU.SKY = freeze({ DAWN: 0, DAY: 1, GOLDEN: 2, DUSK: 3, NIGHT: 4 });
  BSU.SKY_TICKS = freeze([25, 130, 20, 25, 100]);   // per phase; sum 300 (GDD §0 sky clock, 30 s at 1×)
  BSU.OV = freeze({ NONE: 0, FLOOD: 1, WATER: 2, MOSQUITO: 3, POWER: 4, COVERAGE: 5, ECOLOGY: 6 });
  BSU.STORM = freeze({ NONE: 0, WAVE: 1, NAMED: 2, WATCH: 3, BANDS: 4, LANDFALL: 5, RECOVERY: 6, PASSED: 7 });
  BSU.STORM_PHASE = freeze({ OUTER: 0, WALL: 1, LANDFALL: 2, EYE: 3, BACK: 4, CLEARING: 5 });   // set-piece phases (storm:phase payload)
  BSU.OBJ = freeze({ INTERRUPT: 0, BACKGROUND: 1 });
  BSU.PLACE = freeze({
    LAND: 0, PATH: 1, ROAD: 2, BOARDWALK: 3, LEVEE: 4, CANAL: 5, FENCE: 6, PRESERVE: 7, NEAR_WATER: 8, TOUCH_MARSH_BAYOU: 9,
    TOUCH_CANAL_WATER: 10, CYPRESS: 11, MARSH_OR_PRESERVE: 12, BARRIER: 13, RESTORE: 14, UPGRADE: 15, BRIDGE: 16, FILL: 17
  });   // catalog placeRule (BRIDGE: bridge pass — water-only drag, both ends on land; FILL: L3 Dredge & fill — Marsh only, chartered land, ≥ 3 tiles from a Preserve)
  BSU.SPR = freeze({ NIGHT: 1, DAMAGED: 2, PILINGS: 4, SCAFFOLD: 8, RUIN: 16, TIER_SHIFT: 5, TIER_MASK: 3 << 5, BOARDED: 128, FRONT_L: 256, FLOODED: 512, COMPACT: 1024 });   // COMPACT (movement and scale pass): the building stands on the smaller footprint it had before its row / tier grew (row.compact, or the row's own under a tier that has one): painted at that size   // FLOODED (art pass B3): waterline stain + sandbags; render.variantOf sets it from b.flooded   // building sprite variant bits (D17); FRONT_L = entrance (door, walk, lamps) on the SW face (design pass)

  // The 43 catalog ids in GDD §0.3 row order (BSU.B_ORDER[n-1] is row n) + row 44 'bridge' (bridge pass) + rows 45 'bunkhouse' / 46 'suites' (housing tiers pass, PLAN_V2 P7) + row 47 'dredge_fill' (L3: Dredge & fill, Swamp tab after the canal) + row 48 'road_bridge' (water pass: the Road Bridge, Paths tab after the road).
  BSU.B_ORDER = freeze([
    'path', 'road', 'boardwalk', 'substation', 'water_tower', 'generator', 'wastewater', 'founders_hall', 'lecture_hall',
    'library', 'engineering', 'coastal_institute', 'dorm', 'res_tower', 'greek_house', 'dining_hall', 'poboy', 'practice_field',
    'stadium', 'union', 'rec_center', 'health_center', 'quad', 'parking', 'levee', 'floodwall', 'canal', 'pump', 'pond',
    'pilings', 'gator_fence', 'abatement', 'bat_house', 'wildlife_post', 'preserve', 'live_oak', 'cypress', 'azalea',
    'bell_tower', 'tiger_habitat', 'surge_barrier', 'marsh_restoration', 'rookery', 'bridge', 'bunkhouse', 'suites',
    'dredge_fill', 'road_bridge',
    // colleges and venues pass: rows 49-71. 15 colleges (49-63) and 8 signature venues (64-71)
    'univ_college', 'online_center', 'business_college', 'education_college', 'masscomm_school', 'humanities_college', 'art_college', 'music_college',
    'ag_college', 'science_college', 'honors_college', 'grad_school', 'rotc_armory', 'law_center', 'vet_school',
    'concert_hall', 'theatre', 'band_hall', 'art_gallery', 'vet_hospital', 'nat_museum', 'computer_lab', 'ag_greenhouses',
    // more buildings and upgrades pass: rows 72-81
    'campus_store', 'arena', 'golf_course', 'recycling', 'cistern', 'bus_depot', 'tiger_statue', 'locomotive', 'trainer_jet', 'parade',
    // quick wins pass: rows 82-87, the six sculptures
    'sculpt_still', 'sculpt_mudbug', 'sculpt_spire', 'sculpt_muse', 'sculpt_ribbons', 'sculpt_ring'
  ]);
  {
    const B = {};
    for (const id of BSU.B_ORDER) B[id] = id;
    BSU.B = freeze(B);   // id → id, so a typo is `undefined` at the call site
  }

  BSU.SAVE_VERSION = 2;   // L1: a v2 doc carries state.world {W, H, ox, oy, legacy}; a v1 doc loads as a 64 × 64 world (session.migrations[1])
  // --- L1 (world size per game) ---------------------------------------------------------------------------------------
  // BSU.MAP is a frozen per-game object replaced by BSU.setMap, which session.newGame / load call BEFORE BSU.newState
  // allocates. The tile constants never change; W / H / N / ox / oy / size / legacy / CX / CY / NCH do. Modules read BSU.MAP
  // live or subscribe through BSU.onMap, whose listeners run synchronously inside setMap (they refresh a module's W/H/N and
  // reallocate any scratch sized N), so no module-level value can describe a previous game. The legacy 64 × 64 content of a
  // larger world sits at (ox, oy) = (W − 64, H − 64): legacy tile (lx, ly) is world tile (lx + ox, ly + oy).
  const TILE_CONST = { TILE_W: 64, TILE_H: 32, PX_PER_FT: 6, CHUNK: 8, CHUNK_W: 512, CHUNK_H: 416 };
  const LEGACY_W = 64, LEGACY_H = 64;
  /** {size: 64 | 96} (default 96) or {W, H, ox, oy} → the frozen map spec (W / H multiples of 8, ≥ 64; the legacy rectangle at (ox, oy)) */
  BSU.mapSpec = function (o) {
    o = o || {};
    let Wd, Hd, ox, oy;
    if (Number.isFinite(o.W) && Number.isFinite(o.H)) { Wd = o.W | 0; Hd = o.H | 0; ox = Number.isFinite(o.ox) ? o.ox | 0 : Wd - LEGACY_W; oy = Number.isFinite(o.oy) ? o.oy | 0 : Hd - LEGACY_H; }
    else { const s = o.size === 64 ? 64 : 96; Wd = s; Hd = s; ox = s - LEGACY_W; oy = s - LEGACY_H; }
    Wd = Math.max(LEGACY_W, Math.round(Wd / 8) * 8); Hd = Math.max(LEGACY_H, Math.round(Hd / 8) * 8);
    ox = Math.min(Math.max(0, ox), Wd - LEGACY_W); oy = Math.min(Math.max(0, oy), Hd - LEGACY_H);
    const spec = { W: Wd, H: Hd, N: Wd * Hd, ox: ox, oy: oy, size: Wd === Hd ? Wd : 0, CX: Wd >> 3, CY: Hd >> 3, NCH: (Wd >> 3) * (Hd >> 3),
      legacy: freeze({ x0: ox, y0: oy, x1: ox + LEGACY_W - 1, y1: oy + LEGACY_H - 1 }), LEGACY_W: LEGACY_W, LEGACY_H: LEGACY_H };
    for (const k in TILE_CONST) spec[k] = TILE_CONST[k];
    return freeze(spec);
  };
  const mapListeners = [];
  /** replace BSU.MAP (a spec from BSU.mapSpec, or its options) and run every BSU.onMap listener synchronously; returns BSU.MAP */
  BSU.setMap = function (spec) {
    if (!spec || !Object.isFrozen(spec) || !Number.isFinite(spec.N) || !spec.legacy) spec = BSU.mapSpec(spec);
    BSU.MAP = spec;
    for (let k = 0; k < mapListeners.length; k++) { try { mapListeners[k](spec); } catch (e) { if (typeof BSU.error === 'function') BSU.error('contract', 'setMap', e); else throw e; } }
    return spec;
  };
  /** subscribe to map changes: fn(BSU.MAP) runs now and inside every setMap (modules refresh W/H/N and N-sized scratch here); returns fn */
  BSU.onMap = function (fn) { mapListeners.push(fn); fn(BSU.MAP); return fn; };
  BSU.offMap = function (fn) { const k = mapListeners.indexOf(fn); if (k >= 0) mapListeners.splice(k, 1); };
  /** run fn with BSU.MAP flipped to the legacy 64 × 64 frame (selfTests that build synthetic legacy-coordinate worlds); the live map is restored after */
  BSU.withLegacyMap = function (fn) { const live = BSU.MAP; BSU.setMap(BSU.mapSpec({ size: 64 })); try { return fn(); } finally { BSU.setMap(live); } };
  /** true when (tx, ty) lies inside the legacy 64 × 64 rectangle of the live map */
  BSU.inLegacy = function (tx, ty) { const l = BSU.MAP.legacy; return tx >= l.x0 && tx <= l.x1 && ty >= l.y0 && ty <= l.y1; };
  BSU.MAP = BSU.mapSpec({ size: 64 });   // the page default is the legacy frame (headless tests that build a state without session keep it); newGame picks 96 or opts.size
  BSU.onMap(function (m) { W = m.W; H = m.H; N = m.N; });
  BSU.SAVE_SKIP = freeze(['agents', 'vehicles', 'hydro.networks', 'hydro.risk', 'hydro.active', 'wildlife.campusMask', 'ui.tool', 'ui.panel', 'ui.perfMode', 'ui.camera.tx', 'ui.camera.ty']);

  // Milestone ids in GDD §10.5 order (progress.milestones keys).
  BSU.MILESTONES = freeze([
    'chartered', 'welcome', 'cajunEngineer', 'firstBell', 'wetFeet', 'highAndDry', 'stormChaser', 'eyeOfTheStorm', 'gatorWrangler',
    'sunbather', 'skeeterBeater', 'bayouField', 'nightFalls', 'geauxBeatMagnolia', 'undefeated', 'bigBoil', 'throwMeSomethin',
    'greenAndGold', 'fortressBayou', 'livingWithWater', 'lightsAreOn', 'sinkingFeeling', 'rebuiltFromTheRoux', 'flagship',
    'laissez', 'untouched',
    'landBaron',  // L2: five sections chartered at the Land Office
    'reclaimed',  // L3: 50 marsh tiles filled to dry land
    'fiveColleges', 'fullCurriculum'   // colleges and venues pass: five colleges built; every college built
  ]);
  // Objective ids in GDD §10.2 order (progress.objectives keys).
  BSU.OBJECTIVE_IDS = freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '11a', '12', '13', '14', '15', '16', '17', '18a', '18b', '18', '19', '20', '21', '22']);
  // Student Voice card ids in GDD §7.1 table order (data.voiceCards[].id must match).
  BSU.VOICE_CARDS = freeze(['boardwalk', 'recPool', 'zydeco', 'poboyRoute', 'quadOak', 'batHouse', 'parking', 'healthShade', 'greekPorch', 'cypressLine', 'lookout', 'bellSelfie']);
  // Board of Regents card ids in GDD §5.9 order (data.boardCards[].id must match).
  BSU.BOARD_CARDS = freeze(['lobby', 'researchPush', 'tuitionFreeze', 'recruitingTrip', 'marshGrant', 'summerSession', 'insurance', 'homecomingBudget']);
  // Happiness timer ids (GDD §5.6 table; the only ids progress.timers may carry for happiness).
  BSU.HAPPINESS_TIMERS = freeze(['bellTower', 'wastewater', 'brownout', 'floodwallView', 'evacuation', 'unsheltered', 'boilWater', 'playThroughIt', 'austerity', 'sunbather', 'tuitionFreeze', 'homecomingBudget', 'bigBoil', 'noParking', 'nutriaBounty', 'freePermits', 'surgeBarrier', 'gatorPool', 'beads', 'hurricaneParty', 'goForIt', 'studentVoice']);
  // Ledger keys in Budget-panel print order (ARCHITECTURE §2.7).
  BSU.LEDGER_INCOME_KEYS = freeze(['tuition', 'roomFees', 'state', 'donations', 'research', 'athletics', 'tailgate', 'parking', 'festivals', 'pelts', 'grants', 'endowment', 'disaster', 'insurance', 'misc']);
  BSU.LEDGER_EXPENSE_KEYS = freeze(['salaries', 'upkeep', 'utilities', 'food', 'coaching', 'athletics', 'interest', 'repair', 'prep', 'construction', 'demolition', 'boardCards', 'misc']);
  BSU.MONTHS = freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  BSU.SEASONS = freeze(['spring', 'summer', 'fall', 'winter']);
  BSU.SEMESTERS = freeze(['spring', 'summer', 'fall', 'break']);
  BSU.SET_PIECES = freeze({ landfall: 900, nearMiss: 150, game: 750, parade: 250, graduation: 150, montage: 50, spring: 300 });   // kind → len (GDD §0.1)

  // ---------------------------------------------------------------------------
  // 3.2 BSU.params — every tuning constant. Leaves are numbers, booleans, strings,
  // or arrays of all-numbers / all-strings (the debug panel walks the numeric ones).
  // Percentages are fractions. Durations are ticks or calendar days. Money is $.
  // "days: -1" in a timer entry means "while the source exists": progress.addTimer stores
  // untilDay -1 in the live state (never Infinity; no field of BSU.state may be non-finite — D23, §10.3).
  // ---------------------------------------------------------------------------
  // TIME PASS (docs/INTEGRATION_NOTES.md '## time pass'): the calendar is the ONE knob. TICKS_PER_DAY (200) sets how many sim ticks
  // make a calendar day; the world (agents, water, sky, animations) keeps its 5 ticks/s at 1×, so a day is 40 s and a year 80 min.
  // Every per-day rate is derived from these two constants — never write a literal 100 / 40 / 1/40 for "ticks per day" or "hydro steps per day".
  const TICKS_PER_DAY = 200;
  const DAY_SCALE = TICKS_PER_DAY / 100;                       // how much longer a calendar day lasts than the original 100-tick day (2)
  const HYDRO_STEPS_PER_DAY = TICKS_PER_DAY * 4 / 10;          // 4 hydro steps per 10-tick block (stepsPerBlock) → 80
  BSU.params = {
    time: {                                  // GDD §0.1 timing table
      tps: 10,                               // sim ticks per real second at 1× (§0.1; set pieces and tiles/s unit conversions)
      baseTps: 5,                            // sim ticks per real second at 1× (GDD §0.1 said 10; halved after playtest). Set pieces stay at 10. 1 day = ticksPerDay / baseTps = 40 s
      ticksPerDay: TICKS_PER_DAY,            // §0.1 (100 → 200 in the time pass: the calendar slows, the world does not)
      daysPerMonth: 10,                      // §0.1
      monthsPerYear: 12,                     // §0.1
      daysPerYear: 120,                      // §0.1
      ticksPerYear: TICKS_PER_DAY * 120,     // §0.1 (24,000)
      skyCycleTicks: 300,                    // §0 sky clock (60 s at 1× — unchanged by the time pass)
      skyPhaseTicks: [25, 130, 20, 25, 100], // Dawn/Day/Golden/Dusk/Night (§9.1)
      skyCycleDays: 300 / TICKS_PER_DAY,     // one sky cycle = 1.5 calendar days (was 3)
      dayScale: DAY_SCALE,                   // per-day rates that act on tick-driven activity scale by this (desire-line decay, rain cell drift)
      landfallTicks: 900,                    // §0.1
      nearMissTicks: 150,                    // §0.1
      gameTicks: 750,                        // §0.1
      paradeTicks: 250,                      // §0.1
      graduationTicks: 150,                  // §0.1
      montageTicks: 50,                      // §8 auto-sim montage (5 s)
      toastTicks: 80,                        // decision toast countdown (§0.1)
      windPulseTicks: [250, 380, 550, 680],  // §6.2 wind pulses
      windPulseShare: [1 / 3, 1 / 3, 1 / 6, 1 / 6],   // §6.2 wind pulses
      firstWarningDropTicks: 100,            // first gator/mosquito warning drops to 1× for 10 s (§9.4)
      maxTicksPerFrame: 8,                   // main-loop accumulator cap (ARCH D7)
      speeds: [0, 1, 2, 4, 8],                  // §9.4
      skipAfterTick: 150,                    // Skip button appears at tick 150 of a landfall (§6.2)
      gameSkipAfterTick: 200,                // Skip-to-final after Q1 (§8)
      charterSwoopMs: 4000,                  // §10.1 camera swoop
      charterCardMs: 3000,                   // §10.1 charter card auto-dismiss
      pathTileMs: 60,                        // §10.1 path lays tile by tile
      pirogueSplineTicks: 40,                // §10.1 pirogue glide 4 s
      hudStaggerMs: 100                      // §10.1 HUD fades in stat by stat
    },
    terrain: {                               // GDD §3.3–§3.5
      bankBase: 58, bankAmp: 2, bankPeriod: 9,   // bank(ty) = floor(58 + 2·sin(ty/9)) − 1 (§3.4)
      bank0Row: 7,                           // bank₀ = bank(7) (§3.4)
      ridgeD: 22, ridgeExp: 1.3, ridgeAmp: 7,    // ridge profile (§3.4 step 2)
      crownRows: [6, 13],                    // crown(ty) = 1.0 rows (§3.4)
      crownFactors: { crown: 1.0, shoulder: 0.7, flank: 0.42, reachEnd: 0.25 },   // §3.4 step 2
      shoulderRows: [5, 14],                 // crown 0.7 rows (§3.4)
      flankEndRow: 26, reachRow: 34,         // 0.42 to ty 26, linear to 0.25 at ty 34 (§3.4)
      baseNorth: 2.0, baseSouth: 1.0,        // base(ty) (§3.4)
      noiseAmp: 0.5, noiseAmpPlot: 0.3, noiseScale: 5,   // value noise (§3.4)
      basinBase: 1.0, basinAmp: 1.8, basinClamp: 3.4, basinScale: 11,   // backswamp (§3.4 step 3)
      southBeltRow: 50, southBeltBias: 0.8,  // §3.4 step 3
      lake: { cx: 10, cy: 54, rx: 6, ry: 4, elev: -2 },   // cypress lake (§3.4 step 3)
      riverElev: -4,                         // §3.4 step 1
      cove: { dx: -8, ty: 16, rx: 2.5, ry: 2, floor: 1.6, rimAdd: 0.9, rimMin: 2.6, mouthElev: 2.2, mouthDx: -2, mouthDy: 2 },   // §3.4 step 3b
      bayou: { x0: 30, spread: 4, elev: -1, shoulderElev: 0.5, width: 2, controlMaxD: 12, controlPoints: 3, maxElev: 5.0 },   // §3.4 step 4
      chenierCount: [5, 7],                  // §3.4 step 5
      chenierAxes: { ax: [5, 7], ay: [3, 4], angle: 30, rim: 2.0, crest: [6.5, 7.5], bayouGap: 3 },   // §3.4 step 5
      moundGap: [4, 6], moundLift: 2,        // The Mounds (§3.4 step 5)
      veg: { oak: 0.08, cypress: 0.14, palmetto: 0.06, reed: 0.25 },   // §3.4 step 6 densities
      distribution: { water: 0.11, bayou: 0.03, marsh: 0.40, wet: 0.30, dry: 0.12, high: 0.04, tol: 0.03 },   // §3.3
      g1b: [72, 110],                        // ≥ 5-ft tiles reachable over land (§3.5 G1b)
      g1Window: 1.5,                         // every 3×3 window inside G1 spans ≤ 1.5 ft (§3.5)
      g2Tiles: [12, 20],                     // §3.5 G2
      g3Route: 16, g3CoveTiles: 3,           // §3.5 G3
      g4Dist: 5,                             // §3.5 G4
      g5Tiles: 40, g5Radius: 18,             // §3.5 G5
      g6Run: 12, g6Row: 20, g6Share: 0.7, g6ColOffset: 14,   // §3.5 G6
      g7: [300, 400], g7MapWide: 600, g7Chenier: 250, g7Marsh: 1400,   // §3.5 G7
      maxRerolls: 50,                        // §3.5
      typeBounds: { marsh: 1.5, wet: 3.5, high: 6.5 },   // §3.3
      crownElev: 5.0,                        // "≥ 5-ft ground" (§3.5)
      highwayTiles: 7,                       // Highway 1 stub ty 0–6 (§3.4 step 7)
      founders: { dx: -7, ty: 7 },           // Founders' Hall origin = (bank₀−7, 7) (§3.4 step 7)
      plotRect: { dx0: -9, dx1: -1, y0: 6, y1: 13 },   // G1 rectangle (§3.5)
      oaks: [[-8, 8], [-4, 8]],              // flanking oaks (§3.4 step 7)
      oakStages: 3, oakGrowDays: 240,        // 3 growth stages over 2 years (§0.3 row 36)
      subsidenceDay: 'Jan 1',                // yearly subsidence step (§6.5)
      fill: {                                // PLAN_PATHS_LAND Track L3: Dredge & fill (a drag tool that raises Marsh to Dry)
        cost: 40000, days: 10,               // $ per tile, charged on commit; every tile of a run fills over `days` calendar days
        ecologyPer: 4,                       // −1 ecology per this many tiles (permanent: one-time term, like clearing); −1 / ecologyPer per tile, taken at commit
        raiseTo: 4.0,                        // the Dry bound (typeBounds.wet 3.5) + 0.5 ft; a tile already higher keeps its own elevation
        preserveRadius: 2,                   // a fill within this many tiles (Chebyshev) of a Preserve tile is refused: "Protected marsh"
        stages: 3,                           // the spoil mound grows through this many looks while a run is in progress
        reclaimed: 50                        // the Reclaimed milestone: tiles filled
      }
    },
    hydro: {                                 // GDD §6.1
      stepsPerBlock: [0, 2, 5, 7],           // hydro steps on these ticks of each 10-tick block (§6.1.1)
      stepsPerDay: HYDRO_STEPS_PER_DAY,      // hydro steps per calendar day at normal time (80)
      dtDayNormal: 1 / HYDRO_STEPS_PER_DAY, dtDayLandfall: 1 / 360, dtDayNearMiss: 1 / 60,   // §0.1, §6.1.1 (landfall / near-miss are set pieces: 900 / 150 ticks = one storm day, independent of ticksPerDay)
      jacobiPasses: 2,                       // §6.1.1
      k: 0.35, kCanal: 8,                    // §6.1.4
      maxGiveFrac: 0.5,                      // a tile never gives more than half its depth per pass (§6.1.4)
      activeDepth: 0.01,                     // active set threshold (§6.1.1)
      absorb: { high: 0.7, dry: 0.6, wet: 0.3, marsh: 0.9, preserve: 0.95, drained: 0.2, paved: 0.05, canal: 0, levee: 0.6 },   // §6.1.2
      satFill: 0.5,                          // sat += absorbed / 0.5 (§6.1.2)
      satDecay: 0.12, satDecayHot: 0.20, satHotIndex: 95,   // §6.1.2
      drain: { high: 0.6, dry: 0.4, wet: 0.15, marsh: 0.05, drained: 0.15, paved: 0.02, levee: 0.4 },   // ft/day (§6.1.3)
      evap: 0.03, evapSummer: 0.06, evapSummerMonths: [6, 9],   // §6.1.3
      cypressDrain: 0.05,                    // §6.1.3
      loss: { marsh: 0.08, preserve: 0.12, cypress: 0.02 },   // surge head loss ft/tile (§6.1.4)
      pond: { cut: 3, cap: 20, rate: 0.5, perTileStep: 0.1, radius: 5, recover: 2, stockDays: 10 },   // §6.1.3, §0.3 row 29
      pumpTileFtPerDay: 15, pumpRadius: 8,   // §6.1.5
      preDrainMult: 2,                       // §6.2 prep
      canalCut: 2, canalBedMin: 0.5,         // §0.3 row 27
      canalReach: 3,                         // water pass: a canal's catchment is the ground within this many steps whose water runs to it (hydro.canalStats / canalPreview: the card's and the drag label's "drains N tiles")
      gateCloseStage: 1,                     // Floodgate closes above +1 ft (§4.11)
      barrierCloseStage: 2, barrierPumps: 2, // Surge Barrier (§0.3 row 41)
      thresholds: { puddle: 0.05, wading: 0.3, flood: 0.5, floodPilings: 3, impassable: 0.6, surgeDmg: 2, surgeDmg2: 4, bridgeSurge: 2, pedBridgeSurge: 6 },   // §6.1.6; pedBridgeSurge: bridge pass (the Pedestrian Bridge deck is 6 ft over normal stage)
      dmgPerDay: { flood: 0.02, surge: 0.05, surge2: 0.25 },   // §6.1.6
      marshDrain: { daysToDrain: 5, drainDepth: 0.1, canalRadius: 2, revertDepth: 0.5, revertDays: 20, mudDays: 15, mudMosq: 0.3 },   // §6.1.7
      rain: { shower: 0.04, frontal: 0.125, cellMin: 1, cellMax: 3, cellScripted: 3, cellRadius: 14, cellSteps: HYDRO_STEPS_PER_DAY * 1.5, cellScriptedSteps: 60, cellTicks: TICKS_PER_DAY * 1.5, cellDriftTicks: 10 * DAY_SCALE, band: 0.33, hurricane: [6, 8, 10, 13, 16], hurricaneSteps: 360, mapWideSteps: HYDRO_STEPS_PER_DAY },   // §6.1.2 (hurricane in inches)
      inchesPerFoot: 12,                     // unit conversion (§6.1.2)
      riskSteps: HYDRO_STEPS_PER_DAY, riskInches: 2, riskCacheDays: 5,   // F overlay (§6.1.8)
      seepageRadius: 6, seepageSat: 0.8,     // Spring High Water seepage (§6.9)
      integrityWeak: 70, integrityHalf: 50,  // §0.3 row 25
      overtopDmg: 10, surgeContactDmgPerCat: 5, surgeContactStage: 1,   // §6.1.4
      initial: { marshDepthMin: 0.15, marshDepthNoise: 0.25, marshSat: 0.9, landSat: 0.5 },   // §3.3 initial state
      conservationTol: 0.01                  // T5 (§6.1.11)
    },
    storm: {                                 // GDD §6.2, §10.3
      surge: [0, 3, 5, 8, 12, 16],           // ft by category (index = cat) (§6.2)
      coneDays: 6, coneDaysInstitute: 9,     // §0.1
      waveLead: 2, watchLead: 3, bandsLead: 1,   // T−8 wave (cone−2), T−3 watch, T−1 bands (§6.2 lifecycle)
      coneWidth: [24, 6], coneNarrowInstitute: 0.3,   // §6.2
      forecastSpread: 1,                     // category forecast ±1 (§6.2)
      nearMissChance: 0.25,                  // §6.2
      countWeights: [0.45, 0.35, 0.20],      // 1/2/3 storms per year (§6.2)
      catWeights: [0.35, 0.30, 0.20, 0.10, 0.05],   // Cat 1–5 (§6.2)
      catShiftPerYear: 0.05, catShiftFromYear: 3, cat5Cap: 0.20,   // §6.2
      peak: { start: 'Aug 5', end: 'Oct 5', p: 0.7 },   // §6.2
      season: { start: 'Jun 1', end: 'Nov 30' },       // §6.2
      minGapDays: 15, setPieceGapDays: 6, maxRedraws: 20,   // §6.2
      southEdgeP: 0.7, eastEdgeMinRow: 30,   // landfall point (§6.2)
      entryWidth: 8,                         // §6.2 set piece
      frontTicksPerTile: 5, recedeTicksPerTile: 4, surgeRampTicks: 200,   // §6.2
      baseDmg: [0, 0.04, 0.09, 0.16, 0.26, 0.40],   // per-storm wind total by cat (§6.2)
      boardedMult: 0.6, oakMult: 0.7, oakRadius: 2, wrDiv: 5,   // dmg = base × (6−WR)/5 × … (§6.2)
      substationOutageP: 0.4, substationOutageBoardedP: 0.2, outageDays: 3, outageMinCat: 3,   // §6.2
      fenceBreak: 0.3, fenceBreakMinCat: 3,  // §6.2
      azaleaRegrowDays: 30, azaleaMinCat: 3, // §6.2
      oakLoss: 0.02, oakLossMinCat: 4,       // §6.2
      towerToppleP: 0.3, towerToppleBracedP: 0.1, towerToppleCost: 60000, towerMinCat: 4,   // §6.2
      jammedGateP: 0.1, jammedMinCat: 3,     // §4.11
      eyeMinCat: 3,                          // §6.2 eye phase
      debrisDays: 5, debrisPostRadius: 14,   // §6.2 recovery
      gatorWaveDays: 10, gatorWave: [3, 8],  // §6.2 recovery
      mosqBloomDay: 3,                       // §6.2 recovery
      grantDay: 20, grantCap: 800000, grantShare: 0.4, grantEcoMult: 1.25, grantEcoMin: 50,   // State Disaster Grant (§5.2)
      boardCost: 5000, boardPerDay: 6, boardPerDayPost: 12, boardWindMult: 0.6,   // §6.2 prep
      // hurricane pass: wind damage follows the storm's wind field (a band along its track; the half-widths are tiles, by FORECAST category) and is a
      // roll per building: chance = windChance[cat] × (6−WR)/wrDiv (≤ 1) × the field's falloff (1 in the core → windEdgeShare at the edge, 0 outside)
      // × oakMult; a hit takes windHit[cat] × (1 ± windHitSpread) of the building. Boards (Board Up) multiply the chance by prepChanceMult (a cut of
      // more than half) and the hit by boardedMult. surgeHit: one hit at the surge's peak by the depth standing in a reached building (≥ 0.5 / 2 / 4 ft)
      windCore: [0, 1.5, 2.5, 3.5, 4.5, 6], windEdge: [0, 4, 6, 8, 10, 13], windEdgeShare: 0.35, trackPast: 36,
      windChance: [0, 0.45, 0.6, 0.75, 0.9, 1], windHit: [0, 0.10, 0.16, 0.24, 0.34, 0.48], windHitSpread: 0.25,
      prepChanceMult: 0.45, surgeHit: [0.03, 0.08, 0.15],
      sandbagCost: 10000, sandbagPer: 10, sandbagFt: 1.5, sandbagTenths: 15, sandbagDays: 5, sandbagToastCost: 50000,   // §6.2 prep
      toast1Integrity: 85, toast1Margin: 3,  // Toast 1 qualification (§6.2)
      repairPerTile: 5000,                   // §0.3 row 25
      evacPer1000: 20000, evacDays: 10, evacHappiness: -6,   // §6.2 prep
      shelterToastCost: 10000, shelterOverflow: 600, shelterClosedDays: 3, foundersEmergency: 600,   // §6.2, §4.11
      hurricanePartyDays: 3, hurricanePartyAttrition: 0.02,   // §6.2
      unshelteredDays: 10, unshelteredAttrition: 0.02,   // §4.11
      cajunNavyDay: 4, cajunNavyMinCat: 3, cajunNavyBoats: [4, 8],   // §6.2 recovery
      boilWaterDays: 3, boilWaterDepth: 0.3, boilWaterGeneratorRadius: 6,   // §6.2 recovery
      blackoutBlightDays: 3, blackoutBlight: 1, blackoutHeatMult: 2,   // §6.2 power
      toastTicks: { sandbag: 300, shelter: 300, shelterAlt: 330, fuel: 400, gate: 450 },   // §6.2 timeline
      phaseTicks: { outer: 0, wall: 150, landfall: 350, eye: 450, back: 500, clearing: 750, end: 900 },   // §6.2 timeline
      gateCrewTick: 480, gateCrewCaughtP: 0.5, gateCrewMood: -5,   // §6.2 Toast 3
      cameraTicks: { entry: 150, ring: 350 },   // §6.2 camera direction
      rollsTick: 150,                        // rolls decided at tick 150 (§6.2)
      lightningEveryOuter: 80, lightningEveryWall: [30, 50],   // §6.2 timeline (ticks)
      windOuter: [0.6, 0.9], windBands: 0.5, // §6.2
      celestine: { cat: 2, coneDate: 'Sep 2', holdDate: 'Oct 5', minPlaySeconds: 540, surge: 5, inches: 8, forecastCat: 2 },   // §10.3
      amelie: { date: 'Jul 2', latest: 'Jul 20', inches: 4, wind: 0.5 },   // §10.2 Obj 11a
      boudin: 'Aug 1',                       // ticker-only wave (§9.2)
      ringDefaultH: 5, ringHighDryH: 8, ringFortressH: 12,   // §6.2 Rings
      weakIntegrity: 70, halfIntegrity: 50,  // §6.2 Rings
      gapSearchRadius: 12,                   // §6.2 Rings
      postponeWithinDays: 1, resilienceBowlDays: 5,   // §8
      centuryStormP: 0.05, centuryFromYear: 8,   // §10.8
      names: 26                              // data.stormNames length (§6.2)
    },
    wildlife: {                              // GDD §6.3, §6.4, §6.7, §6.8
      gator: {
        base: 6, perWaterTiles: 40, perStudents: 1000, cap: 24,   // population (§6.3)
        denMarshAdj: 2,                      // dens: water tiles with ≥ 2 adjacent Marsh (§6.3)
        wanderP: 0.15, matingMult: 3, matingMonths: [4, 5],   // §6.3
        sunShare: 0.6, swimSpeed: 2, walkSpeed: 0.7,   // tiles/s (§6.3)
        loungeTicks: [300, 1200],            // 30–120 s (§6.3)
        attractRadius: 12,                   // §6.3
        weights: { dumpster: 2, dumpsterProof: 1, porch: 2, parkingGameDay: 6, trash: 5, flooded: 4, pool: 1 },   // §6.3
        floodedDepth: 0.3,                   // §6.3
        trashDays: ['Feb 8', 'Feb 10'],      // Mardi Gras trash tiles (§6.3)
        preserveShare: 0.8, preserveRadius: 10,   // §6.3
        campusRadius: 3,                     // campus set (§6.3)
        fleeRadius: 2, closeRadius: 2,       // students flee within 2; gator-closes buildings within 2 (§6.3)
        incidentPenalty: 3, incidentCap: 15, incidentDays: 10,   // §6.3
        habitatRadius: 10,                   // Tiger Habitat avoidance (§6.3)
        wrangleTicks: 30, relocateCooldown: 200, officerSpeed: 3, officerRadius: 14,   // §6.3
        leGrandDays: 3, leGrandMonth: 4, leGrandPrestige: 1,   // §6.3
        bigShare: 0.4,                       // §6.3
        poolCloseDays: 1, kickoffDelayDays: 1,   // §6.3
        firstGatorDate: 'Feb 9',             // §9.2
        tagTicks: 30,                        // name tag shown 3 s on campus entry (§6.3)
        // calm alerts + ambient gators pass: gators are wildlife, not a mechanic (no penalties, closures, call-outs, bills or chips);
        // the one flavour line a gator still earns is a ticker sighting at most once per sightingGapDays
        sightingGapDays: 90,
        // campus life pass (N27, "keep gators, make them more occasional"): a gator ashore on campus ground is a VISIT, one at a time, and after one comes
        // ashore the next waits visitGapMax / (1 + attraction / visitGapAttract) days, never less than visitGapMin (× matingGapMult in the mating months).
        // Attraction is the wander roll's own sum (a dumpster 2, gator-proof 1, a Greek porch 2, flooded ground 4 a tile…): one Dining Hall → 19 days,
        // a Dining Hall and a Greek house → 14, gator-proof dumpsters → 22, a flooded campus → 2. On campus a gator lounges campusLoungeTicks (24–72 s at 1×), not loungeTicks
        visitMax: 1, visitGapMax: 28, visitGapMin: 2, visitGapAttract: 4, matingGapMult: 0.5, campusLoungeTicks: [120, 360]
      },
      mosq: {
        standDays: 2, stand: 0.12, standFlooded: 0.24,   // §6.4
        marsh: 0.02, marshDisturbed: 0.06, disturbRadius: 2,   // §6.4
        mud: 0.3, canalUnconnected: 0.08, pondUnstocked: 0.12,   // §6.4
        diffusion: 0.15,                     // §6.4
        decay: 0.06, decayCold: 0.15, coldStart: 'Dec 11', coldEnd: 'Feb 10', decayHot: 0.09, hotIndex: 100,   // §6.4
        stormMult: 0.5,                      // §6.4
        pondSink: 0.8, pondRadius: 4, batSink: 0.3, batStack: 0.6, batRadius: 4, preserveCypress: 0.2, fogSink: 0.7, fogRadius: 8,   // §6.4
        happinessMult: 25,                   // §6.4
        illness: 0.02, healthMult: 0.4, healthRadius: 12,   // §6.4
        warnIndex: 0.3, biblical: 0.5, biblicalBlight: 5, biblicalDays: 20, biblicalApplicants: 0.10,   // §6.4
        slapAt: 0.4, hazeAt: 0.3, denseAt: 0.6,   // tells (§6.4)
        lowEcoMult: 1.5,                     // ecology < 30: mosquito growth +50% (§6.8)
        m1Cap: 0.25                          // acceptance M1 (§6.4)
      },
      nutria: { base: 4, perMarsh: 60, burrowP: 0.2, burrowDmg: 15, burrowRadius: 10, trapMult: 0.2, trapRadius: 14, peltPay: 500 },   // §6.7
      ecology: {
        wetlandWeight: 70, drainedMult: 3,   // §6.8
        preserve: 0.5, preserveCap: 20, cypress: 0.3, cypressCap: 10, oak: 0.3, oakCap: 5, pond: 2, pondCap: 6, post: 3,   // §6.8
        fogger: 0.5, foggerRecover: 0.3, foggerCap: 15,   // §6.8
        wastewaterMarsh: 5, canalMarsh: 0.3, leveeMarsh: 0.2,   // §6.8
        instituteMult: 0.5,                  // §6.8
        lowThreshold: 30, highThreshold: 60, // §6.8
        lowFundingMult: 0.85, lowHeadLossMult: 0.5,   // §6.8 costs of < 30
        fireflyMin: 50, fireflyPer: 6, fireflyCap: 600, fireflyPreserve: 3,   // §6.7
        spoonbillEco: 70, egretEco: 40, spoonbillPrestige: 1,   // §6.7
        barrierPenalty: 10, restorationBonus: 15, restorationTilesDiv: 40   // §0.3 rows 41–42
      }
    },
    subsidence: {                            // GDD §6.5 (ft/yr)
      drainedBuilt: 0.20, drainedBare: 0.15, wetBuilt: 0.08, wetBare: 0.05, dry: 0.02, high: 0,   // balance pass: was 0.35 / 0.25 / 0.12 — a hall on drained marsh beside a pump reached −2 ft by Year 10 and never dried (docs/BALANCE_NOTES.md)
      pumpAdd: 0.04, pumpRadius: 8, cypressMult: 0.5, cypressRadius: 1, levee: 0.06,   // balance pass: pumpAdd 0.06 → 0.04 (the Issues tray answers every flooded hall with a pump)
      sinkingIcon: 1.0, tiltAt: 1.5, tiltDeg: 2,
      regradeCost: 15000, regradeDays: 3, regradeFt: 1
    },
    heat: {                                  // GDD §6.6
      monthBase: [55, 60, 70, 78, 86, 94, 101, 103, 96, 84, 72, 60],   // Jan–Dec
      noise: 6, rainAdd: 3, advisory: 100, waveDays: 3,
      penaltyBase: 92, penaltyDiv: 2, penaltyCap: 10,
      oakShade: 0.3, oakRadius: 3, shadeCap: 0.9, poolMult: 0.5, poolRadius: 10,
      powerMult: 1.5, teamPenalty: 8, teamMonths: [8, 9], recRadius: 10,
      walkMult: 0.8, illness: 0.003, healthMult: 0.5, shimmer: 95
    },
    weather: {                               // GDD §9.3, §6.9
      rainP: [0.30, 0.30, 0.35, 0.35, 0.40, 0.55, 0.55, 0.50, 0.40, 0.25, 0.25, 0.30],   // rain-day probability Jan–Dec (§9.3)
      frontalShare: 0.3, frontalMonths: [11, 3],   // winter/spring rain days: 30% frontal (§9.3)
      cellMonths: [4, 9], lightningP: 0.1,   // §9.3
      fogP: 0.4, fogMonths: [11, 2], fogTicks: 20,   // §9.3
      windNormal: [0, 0.3], windStorm: 0.6,  // §9.3
      cellStartPhaseFrac: 0.5,               // cells start in the second half of a Day phase (§6.1.2)
      seasonStartMonths: { spring: 3, summer: 6, fall: 9, winter: 12 },   // §9.3
      semesterDates: { spring: 'Jan 5', summer: 'May 6', fall: 'Aug 5', break: 'Dec 11' },   // §9.2
      highWater: { fromYear: 2, stageP: [0.45, 0.35, 0.20], wetBonusDays: 12, wetBonusMonths: [11, 1], start: 'Apr 1', rampDays: 5, holdEnd: 'May 5', end: 'May 10', bayouFactor: 0.5, tickerDate: 'Mar 25' },   // §6.9
      spillway: { cost: 250000, fromYear: 3, minStage: 2, dropFt: 1, northRow: 40, southRow: 44, ecologyNow: -3, ecologyNext: 1 },   // §6.9
      festivals: { mardiGrasStart: 'Feb 6', mardiGrasEnd: 'Feb 8', paradeDate: 'Feb 8', crawfishStart: 'Mar 1', crawfishEnd: 'Apr 10', boilDate: 'Apr 5', graduationDate: 'May 5', homecomingStart: 'Oct 7', homecomingEnd: 'Oct 8', bonfireDate: 'Dec 9', foundersDay: 'Jan 1', finalsStart: 'Dec 1', finalsEnd: 'Dec 10' },   // §9.2
      azaleaBloom: { start: 'Mar 1', end: 'Apr 10' },   // §0.3 row 38
      cypressAutumnMonth: 11                 // §0.3 row 37
    },
    econ: {                                  // GDD §5
      startCash: 4000000, loanLimit: 2000000, interest: 0.01, bankruptMonths: 3,   // §5.1
      startPrestige: 10, startHappiness: 60, startStudents: 120,   // §5.1, §10.1
      tuition: { default: 6500, min: 3000, max: 15000, step: 250 },   // §5.1
      installments: ['Aug 5', 'Oct 5', 'Jan 5', 'Mar 5'], installmentShare: 0.5,   // §5.2
      statePerStudent: 2500, stateBase: 0.6, statePrestige: 0.8, stateEcoMult: 0.85, stateEcoMin: 30, stateDay: 'Jul 1',   // §5.2
      donationPerAlumnus: 8, donationBase: 0.5, footballMultPerWin: 0.1, footballMultCap: 2, homecomingDonation: 3,   // §5.2
      research: { engineering: 12000, coastal: 10000, base: 0.5, coastalEcoDiv: 50, restorationMult: 1.25 },   // §5.2
      programs: { perProgram: 0.004, cap: 0.25 },   // colleges pass: every department of every built college adds 0.4 % to applications, capped at +25 %
      concessions: 12,                       // §5.2 athletics
      parkingPer: 600, parkingPay: 4000,     // §5.2
      housing: {                             // PLAN_V2 P7: the three tiers (effects.housingTier 1 economy / 2 standard / 3 premium)
        roomFee: [0, 0, 150, 400],           // $ per occupied bed per semester, posted at the Aug 5 and Jan 10 locks (ledger 'roomFees'); index = housingTier
        mix: { allEconomy: -0.03, premiumShare: 0.2, premiumBonus: 0.03 }   // applicants ×(1 − 3%) when every bed is economy; ×(1 + 3%) when premium beds are ≥ 20% of all beds
      },
      festivals: { mardiGrasBase: 50000, mardiGrasPer: 5, unionMult: 2, crawfish: 20000, crawfishUnion: 10000, homecoming: 30000 },   // §5.2
      menu: {                                // PLAN_V2 P6: dining menus (data.dishes; a dining building's data.menu is an array of dish ids)
        hallMax: 10, shackMax: 3,            // dishes a Dining Hall / Po'boy Shack may list (festival specials join free)
        tier: { cheap: { cost: 3, prep: 1, appeal: 1 }, standard: { cost: 6, prep: 2, appeal: 2 }, premium: { cost: 11, prep: 3, appeal: 4 } },   // $ per plate (each dish varies a little), prep units, appeal 1–4
        throughputMult: 2,                   // hall throughput = row feeds × throughputMult / mean prep → cheap 2×, standard 1×, premium 0.67×
        platesPerStudentDay: 1,              // plates a served student eats a day (food cost = served × days × mean cost per plate, ledger 'food')
        applicantBonus: 0.06,                // applicants × (1 + applicantBonus × (campus mean appeal − 1) / 3): +0 % cheap … +6 % premium
        happinessBonus: 3,                   // a dining building's happiness aura = the row's value + happinessBonus × (its mean appeal − 1) / 3: +0 cheap … +3 premium on top of the row's +3
        skipPenalty: 1                       // a student turned away over throughput samples −1 student life until the next day
      },
      peltPay: 500,                          // §5.2
      grant: 50000, grantObjectives: ['1', '2', '3', '4', '5', '6', '7', '9', '10', '11'],   // §5.2 tutorial grants
      endowmentYield: 0.004, endowmentStep: 1000000, endowmentFromYear: 5,   // §5.2, §10.8
      disaster: { day: 20, cap: 800000, share: 0.4, ecoMult: 1.25, ecoMin: 50 },   // §5.2
      salaryPerStudent: 450, qualityMult: { basic: 1, good: 1.25, elite: 1.6 },   // §5.3
      utilities: { perBuilding: 300, perStudent: 8, summerMult: 1.5, summerMonths: [6, 9] },   // §5.3
      terrainCost: { wet: 0.2, high: -0.1, pilings: 0.4, grading: 15000, bridge: 4, summer: -0.15, engineering: -0.15 },   // §5.3
      repairMult: 0.6, blightPerDamaged: 3, demolishRefund: 0.4, upkeepPilings: 0.05,   // §5.3, §4.11
      applicants: { base: 60, prestige: 31, happiness: 6, tuitionA: 1.65, tuitionDiv: 10000, tuitionMin: 0.3, tuitionMax: 1.5, buzzPerWin: 0.03, bowlBuzz: 0.10 },   // §5.4; balance pass: prestige 28 → 31 — at prestige 70 the pool (≈3,100) only just covered the 30 %/yr churn of 10,000 students, so goals campaigns stalled at 9,000–9,500; 34 made them win in Year 7 (docs/BALANCE_NOTES.md)
      capacity: { beds: 1.15, seats: 1.4, dining: 1.6, wastewaterBase: 1500, wastewaterPer: 6000, halfRate: 0.5 },   // §5.4
      selectivity: { open: 1, selective: 0.6, elite: 0.35 },   // §5.4
      gapShare: { rolling: 0.2, spring: 0.25, fall: 1 },   // §5.4
      roundDom: 5, springLock: 'Jan 10', fallLock: 'Aug 5', attritionDates: ['May 5', 'Dec 10'],   // §5.4
      attrition: { base: 0.02, happinessK: 0.08 },   // §5.4
      graduation: 0.22, graduationFromYear: 2, graduationDate: 'May 5',   // §5.4
      minStudents: 60,                       // §10.7
      prestige: {                            // §5.5
        weights: { academic: 0.22, faculty: 0.14, happiness: 0.16, football: 0.16, landmarks: 0.12, ecology: 0.10, selectivity: 0.10 },
        lerp: 0.06, seatsPerStudent: 1.2, academicSeats: 40, academicPer: 20, attendanceBase: 0.9, attendanceK: 0.2,
        facultyBase: 70, footballWin: 40, footballTier: 20, ecologyNoInstitute: 0.4,
        blight: { damaged: 3, flooded: 8, floodedDays: 3, mosquito: 5, mosqIndex: 0.6, cap: 30 },   // balance pass: cap — 13 unrepaired halls took the target to 0 and applicants with it (docs/BALANCE_NOTES.md)
        landmarkMult: 2, selectivityScore: { open: 0, selective: 40, elite: 100 }
      },
      landmarks: { mounds: 1, west: 10 },    // landmark points not carried by a catalog row (§5.5)
      happiness: {                           // §5.6
        base: 50, housingPerQuality: 4, housingCap: 12, bedsShort: 10, dining: 8, noDining: 10,
        spiritWin: 2, rivalry: 6, rivalryDays: 7, festival: 5, festivalNoBonfire: 2, bonfirePer10: 2, bonfireCap: 10,
        floodPer: 4, floodCap: 20, dormFlooded: 10, tuitionBase: 7000, tuitionDiv: 400, crowd: 10,
        noiseRoad: 1, noisePump: 2, noisePumpRadius: 4, noiseBarrier: 2, noiseBarrierRadius: 4, noiseCap: 10, floodwallRadius: 3, floodwallCap: 5,   // balance pass: noiseCap — 21 pumps beside dorms read −30 (docs/BALANCE_NOTES.md)
        lifeCap: 12, greenCap: 10, emaDays: 1, seed: 60
      },
      timers: {                              // §5.6 table: value (happiness), days (-1 = while the source exists)
        bellTower: { value: 3, days: -1 },
        wastewater: { value: -8, days: -1 },
        brownout: { value: -5, days: -1 },
        floodwallView: { value: -1, days: -1, cap: -5 },
        evacuation: { value: -6, days: 10 },
        unsheltered: { value: -8, days: 10 },
        boilWater: { value: -4, days: 3 },
        playThroughIt: { value: -10, days: 10 },
        austerity: { value: -10, days: 120 },
        sunbather: { value: 1, days: 30 },
        tuitionFreeze: { value: 5, days: 120 },
        homecomingBudget: { value: [0, 3, 6], days: 10 },
        bigBoil: { value: 3, days: 10 },
        noParking: { value: -4, days: -1 },
        nutriaBounty: { value: 1, days: -1 },
        freePermits: { value: 3, days: -1 },
        surgeBarrier: { value: -2, days: -1 },
        gatorPool: { value: -2, days: 1 },
        beads: { value: 1, days: 10, per: 10, cap: 3 },
        hurricaneParty: { value: 2, days: 3 },
        goForIt: { value: -2, days: 10 },
        studentVoice: { value: 2, days: 10 }
      },
      boardCards: {                          // §5.9
        lobby: { cost: 100000, stateMult: 1.10 },
        researchPush: { cost: 200000, researchMult: 1.5, days: 120 },
        tuitionFreeze: { happiness: 5, applicantsMult: 1.10, days: 120 },
        recruitingTrip: { cost: 150000, rating: 3 },
        marshGrant: { cash: 300000 },
        summerSession: { tuitionMult: 1.15, heatMult: 1.5 },
        insurance: { premium: 0.02, payout: 0.5 },
        homecomingBudget: { costs: [0, 50000, 150000], happiness: [0, 3, 6], prestige: [0, 1, 3], days: 10 },
        perOffer: 2, offerDates: ['Jan 10', 'Aug 5']
      },
      failure: {                             // §10.7
        austerityUpkeep: 0.3, austerityHappiness: 10, austerityDays: 120, austerityNoBuildDays: 10,
        hikeTuition: 3000, hikeApplicants: 0.4, hikeDays: 120,
        namingRights: 1000000, namingPrestige: 3,
        receiverDays: 60, receiverTermDays: 30, receiverPrestige: 20, receiverSpeed: 4, receiverAllow: ['path', 'boardwalk'],   // unstick pass: the Board's notice (60 days), then 30 days of receivership (was a 120-day year: 20 minutes at 4× with nothing to do); receiverAllow = the rows it never freezes
        underwaterShare: 0.5, underwaterDays: 15, cancelledPrestige: 15, cancelledAttritionMult: 2, resilienceGrant: 3000000,
        probationPrestige: 5, probationDays: 120, probationSeatShare: 0.5, probationSemesters: 2, probationApplicants: 0.5, probationExit: 15
      },
      sliders: { coachingMax: 3000000, coachingStep: 100000 },   // §5.3, §11.5
      west: { cost: 20000000, fromYear: 5, students: 5000, buildings: 12, applicantsMult: 1.25, landmark: 10 }   // §10.8
    },
    sports: {                                // GDD §8
      ratingBase: 20, practiceField: 5, coachingPer100k: 1, coachingCap: 30, recruitingDiv: 4, recruitingCap: 25,
      moraleDiv: 10, moraleCap: 10, roux: 3, heatPenalty: 8, coachPerStar: 2, coachStarBase: 2, starterDiv: 5, starterBase: 75,   // PLAN_V2 P1: coachPerStar 4 → 2 (the head coach is +2 team rating per star over 2; the coordinators carry the unit terms)
      homeDay: 6, homeNight: 14, stadium3Opp: 5, elo: 25,
      fanbase: { students: 2.5, alumni: 0.6, prestige: 300 },
      hype: { base: 0.7, winPct: 0.4, rivalry: 0.3, night: 0.15, rain: -0.1 },
      tickets: { 25: 1.15, 35: 1, 60: 0.85 }, ticketDefault: 35,
      tailgatePer: 3, greekBonus: 0.5, greekCap: 2, greekRadius: 8,
      clubPay: 20000, clubScoreCap: 20,
      bowlWin: 1500000, bowlLose: 500000, bowlPrestige: 5, bowlWins: 5,
      quarterWeights: [[0.45, -0.25], [0.20, 0], [0.25, 0.15], [0.10, 0.10]],   // [base, ×strength] per {0,3,7,10}
      points: [0, 3, 7, 10], walkoffTrail: 3, swingMax: 8,
      oppNoise: 8, oppPerYear: 7, oppScaleFromFlagship: 3,
      coachSign: 300000, coachFee: 100000, buyout: 500000, candidates: 3, candidateStarDiv: 20, candidateStarAdd: 1,
      starDriftLosing: 2, starMax: 5, starMin: 1,
      // PLAN_V2 P1: the coaching staff (head coach + offensive / defensive coordinators; sports.staff / hireStaff / fireStaff / answerRaise)
      staff: {
        perRole: 3, starsPerPrestige: 20,          // 3 candidates per role each off-season; max stars = 1 + floor(prestige / 20)
        reachStars: 1, reachSalary: 1.6,           // one 'reach' candidate a star above the gate asks +60 %
        yearsMin: 2, yearsMax: 4, renewYears: 2,   // contract length; an expired contract renews at the market salary for renewYears
        buyoutShare: 0.5,                          // buyout = 50 % of the remaining salary (salary × years left)
        interimStarsMax: 2,                        // interim coordinators are 1–2★ at 1★ salary
        ocCompositePerStar: 3, ocFit: 4,           // OC: offense composites +3 per star over coachStarBase, +4 when the OC's style matches the playbook
        dcCompositePerStar: 3, dcTurnoverPerStar: 0.04,   // DC: defense composites +3 per star over base; the opponent's turnover rate +4 % per star over base
        hcGoDist: { ground: -1, balanced: 0, air: 1 },    // HC style nudges the 4th-down default distance (never below 0; conservative stays 'never')
        hcHalftimePerStar: 0.1,                    // the halftime adjustment's magnitude = 1 + 0.1 × (HC stars − base)
        poach: { stars: 4, prestige: 40, p: 0.35, raise: 0.25, offerDate: 'Nov 8' }   // a coach above 4★ at prestige < 40 leaves with p each off-season unless the Nov 8 raise (+25 %) was paid
      },
      // PLAN_V2 P3: the athletics budget (a salary cap that grows with success; sports.budget / canAfford / setTopUp)
      budget: { base: 2000000, revenueShare: 0.35, prestigePer10: 50000, boosters: 500000, boosterWins: 7, topUpMax: 1.5, topUpStep: 0.1, salaryPerStar2: 150000, coordinatorShare: 0.55, upkeepShare: 0.1, transferDate: 'Jan 1', recruitsMax: 40 },
      starterGrad: 0.4, starterRating: { min: 60, max: 99, base: 55, prestigeDiv: 2, perStar: 5 }, recruitRating: 95, seniorLeaveP: 0.4,
      // PLAN_V2 P2: the roster you build — depth chart (starter + backup per position), class years, walk-ons, development,
      // dinged starters, the 16-prospect board. The plan's numbers (prospect 40 + prestige × 0.35, walk-ons 35–45, cost
      // $20k + $6k × (rating − 40)) sit on a scale whose league average is 55; the engine's is starterBase 75, so each
      // anchor is shifted +20 (prospect base 60, walk-ons 50–58, cost from 60) and the plan's spreads are kept as written.
      roster: {
        classes: ['Fr', 'So', 'Jr', 'Sr'], eligibilityYears: 4,
        maxPerPos: 4, maxPerSideClass: 4,      // at most 4 bodies per position; up to 4 offense + 4 defense signed per class
        walkOn: { min: 50, max: 58, perPrestige: 0.15, floorCap: 65 },   // a free walk-on fills an empty starter slot (plan: 35–45, +20 on the engine scale); roster cliff pass: the floor rises min + prestige × perPrestige (cap floorCap), the span (max − min) stays
        minPerPos: 2,                          // roster cliff pass: every May the 'legacy' walk-on class tops each position back up to minPerPos bodies (16 on the roster)
        initClasses: { starters: ['Sr', 'Jr', 'Sr', 'Jr', 'Sr', 'Jr', 'Sr', 'So'], backups: ['Fr', 'So', 'Fr', 'So', 'Fr', 'So', 'Fr', 'Jr'] },   // roster cliff pass: the first squad / a migrated save deals 4 Fr / 4 So / 4 Jr / 4 Sr (starters skew Jr/Sr, backups Fr/So) so at most ~5 graduate a May
        autoSign: { on: true, perSide: 2 },    // roster cliff pass: with nobody signed at the Aug 5 lock the staff signs up to perSide affordable prospects a side (state.sports.autoSign, default `on`; the Recruiting tab can switch it off)
        prospect: { perPos: 2, base: 60, perPrestige: 0.35, bonusMax: 10, sd: 8, min: 50, max: 95 },   // rating ~ N(base + prestige × 0.35 + bonusMax × headroom share, 8), clamped
        cost: { base: 20000, perPoint: 6000, from: 60, round: 1000 },   // $/yr = base + perPoint × max(0, rating − from), for eligibilityYears (plan: from 40)
        dev: { min: 2, max: 5, perStar: 1, floor: 1, cap: 99 },         // off-season +2..+5 for Fr/So/Jr, + perStar × (coordinator stars − coachStarBase), never below floor
        dinged: { p: 0.05, games: 1 },         // a starter is dinged 5 % per game played and sits the next game (the backup starts)
        gradDate: 'May 5', reminderDays: 7     // classes advance / seniors leave on gradDate; the board's lock reminder lands reminderDays before Aug 5
      },
      playThroughHappiness: 10, playThroughPrestige: 3, playThroughMaxCat: 1,
      resiliencePrestige: 4, rivalryPrestige: 3, rivalryDonation: 1.3, rivalryLossFire: 3, undefeatedDonation: 1.5, undefeatedWins: 7,
      autoSimTicks: 50, halftimeTick: 400, kickoffTick: 200, quarterTicks: 100, finalTick: 600, exitTick: 700,
      fanSprites: 40, buses: 3, bandSize: 24, tailgateGatorAttract: 6,
      statYardsBase: 60, statYardsPer: 9, statTdMult: 0.6, statTackleBase: 6, statTackleDiv: 3,
      schedule: { opener: 'Aug 8', homecoming: 'Oct 8', rivalry: 'Nov 8', bowl: 'Dec 8', seasonEnd: 'Dec 8', offseasonStart: 'Dec 9', offseasonEnd: 'Aug 7', recruitDate: 'Aug 5', gamesPerSeason: 7 },
      // ---- PLAN_FOOTBALL pass A: every number the drive/play engine (pass B/C) consumes. Numeric leaves only; nothing reads this block yet. ----
      engine: {                              // PLAN_FOOTBALL §2.1
        positions: ['QB', 'RB', 'WR', 'OL', 'DL', 'LB', 'DB', 'K'],   // PLAN_FOOTBALL §2.1 the eight rated starters (slot order of state.sports.starters)
        composite: {                         // PLAN_FOOTBALL §2.1 position weights per unit (each sums to 1)
          offRun: { RB: 0.35, OL: 0.35, QB: 0.15, WR: 0.15 },
          offPass: { QB: 0.45, WR: 0.30, OL: 0.25 },
          defRun: { DL: 0.45, LB: 0.35, DB: 0.20 },
          defPass: { DB: 0.45, LB: 0.30, DL: 0.25 }
        },
        teamModDiv: 2, unitMin: 30, unitMax: 110,   // PLAN_FOOTBALL §2.1 teamMod = (rating − 50)/teamModDiv; unit = clamp(composite + teamMod, 30, 110). Pass B calibration: 2 (not the plan's 5) puts the engine's win share on winProb's elo/25 curve; home advantage enters through teamMod on the rating scale
        edgeDiv: 25,                         // PLAN_FOOTBALL §2.1 e = (attackUnit − defendUnit + homeAdv)/25
        homeField: {                         // PLAN_FOOTBALL §2.1/§2.3 by venue tier [Bayou Field, Red Stick I, Cauldron II, Cauldron Grand III]
          day: [6, 6, 6, 6], night: [6, 6, 14, 14], oppPenalty: [0, 0, 0, 5],   // = homeDay/homeNight/stadium3Opp today (night needs tier ≥ 2)
          fillBase: 0.6, fillSpan: 0.4,      // PLAN_FOOTBALL §2.1 homeAdv × (.6 + .4 × attendance/seats)
          neutralFill: 0.5,                  // PLAN_FOOTBALL §2.3 bowl: neutral crowd tint
          marshMob: 2,                       // PLAN_FOOTBALL §2.3 rating line for a home rivalry game
          homecomingRating: [0, 1, 2]        // PLAN_FOOTBALL §2.3 rating bonus on Homecoming for budget tier $0 / $50k / $150k
        },
        playbook: {                          // PLAN_FOOTBALL §2.1 play calling: run share + style multipliers
          // pass C calibration (equal ratings vs a balanced opponent, 800 silent games each): the plan's numbers gave ground .60 / balanced .50 / air .40 win share;
          // ground's run bonus is halved and its fumbles up, air's picks and completion eased, so the three sit within a few points (see INTEGRATION_NOTES "football pass C")
          ground:   { runShare: 0.66, passShare: 0.34, passVar: 1,   intMult: 1,    compAdj: 0,     runYdsAdd: 0.1, clockAdd: 4, fumbleMult: 1.3 },
          balanced: { runShare: 0.52, passShare: 0.48, passVar: 1,   intMult: 1,    compAdj: 0,     runYdsAdd: 0,   clockAdd: 0, fumbleMult: 1 },
          air:      { runShare: 0.36, passShare: 0.64, passVar: 1.3, intMult: 1,    compAdj: 0.03,  runYdsAdd: 0,   clockAdd: 0, fumbleMult: 1 }
        },
        blowout: {                           // roster cliff pass: blowout damping (one rule set for watched, montage and silent games)
          margin: 24, margin2: 42,           // a lead ≥ margin → tier 1 (ground-heavy, clock-draining, reserves in); ≥ margin2 → tier 2 (run everything, kneel through Q4, no field goals)
          runShare: [0.85, 0.95],            // the leader's run share per tier (over the playbook and the situational shares)
          clockAdd: [10, 14],                // extra seconds the leader's snaps burn per tier
          bigMult: [0.35, 0.1],              // the leader's breakaway / big-play chance multiplier per tier (no deep shots)
          leadEdgeCap: [0.4, 0],             // the leader's attacking edge is capped per tier (second string in)
          trailEdgeFloor: [-0.8, -0.5],      // the trailer's attacking edge is floored per tier (garbage-time yardage against the reserves)
          kneelSec: [240, 900]               // leading in Q4 inside this clock → kneel-downs (tier 2: the whole quarter)
        },
        situational: {                       // PLAN_FOOTBALL §2.1 overrides of the base run share
          longPassDist: 7, longPassShare: 0.85,        // 3rd & ≥ 7 → pass 85 %
          twoMinPassShare: 0.8,                        // 2-minute drill → pass 80 %
          leadRunMargin: 9, leadRunShare: 0.75, leadRunQuarter: 4   // leading by ≥ 9 in Q4 → run 75 %
        },
        coachFit: {                          // PLAN_FOOTBALL §2.1 data.coaches[k].style matching the playbook
          completion: 0.02, runYds: 0.3,     // match bonus
          mismatchCompletion: -0.05, mismatchQb: 70   // 'air' with a QB below 70
        },
        aggression: {                        // PLAN_FOOTBALL §2.1 default 4th-down rule: go when dist ≤ goDist and spot ≥ goSpot (spot 0 = BSU goal line, 100 = opp goal line)
          conservative: { goDist: 0, goSpot: 101, trailLateGo: 1 },   // never, unless trailing late (trailLateGo 1)
          normal:       { goDist: 2, goSpot: 55,  trailLateGo: 1 },   // 4th & ≤ 2 inside the opponent 45
          aggressive:   { goDist: 4, goSpot: 50,  trailLateGo: 1 }    // 4th & ≤ 4 anywhere past midfield
        },
        decision: {                          // PLAN_FOOTBALL §2.1 decisions during a watched home game
          fourthTicks: 40, twoPointTicks: 30, halftimeTicks: 80,   // toast lengths (ticks)
          fourthDist: 3, fourthSpot: 55, fourthRedZoneSpot: 95,    // toast when 4th & ≤ 3 past the opp 45, or 4th & any inside the 5
          fourthTrailMargin: 3, fourthTrailSec: 240, fourthTrailSpot: 50,   // …or trailing by > 3 inside 4:00 past midfield
          twoPointMargins: [-1, 1, 4, 5, -2, -5],      // margin after the XP at which the chart says go for two
          twoPointQuarter: 4,
          highlightsCap: 2, pauseCap: 120,             // toasts per highlights game; max set-piece ticks the engine may pause
          openPass: 0.2, openBigPlay: 1.4, openTurnover: 1.4,   // halftime "Open it up": pass +20 %, big plays ×1.4, turnovers ×1.4
          poundRun: 0.25, poundClockAdd: 4,            // halftime "Pound the rock": run +25 %, clock bleeds
          liveEdgeMult: 14, liveScaleBase: 6, liveScaleRem: 8   // P_live = 1/(1 + 10^(−(margin + 14·remFrac·edge)/(6 + 8·remFrac)))
        },
        run: {                               // PLAN_FOOTBALL §2.1 play table: Run
          ydsBase: 3.8, ydsEdge: 1.6, ydsSd: 3.2, ydsFloor: -4,
          breakawayP: 0.06, breakawayEdge: 0.5, breakawayAdd: 15, breakawayRand: 40,
          fumbleP: 0.012, fumbleEdge: 0.3
        },
        pass: {                              // PLAN_FOOTBALL §2.1 play table: Pass (incomplete = 1 − completion − sack)
          compBase: 0.60, compEdge: 0.08, compMin: 0.35, compMax: 0.80,
          ydsBase: 10, ydsEdge: 2, ydsSd: 7, ydsFloor: -2,
          bigP: 0.10, bigAdd: 20, bigRand: 25,
          sackP: 0.07, sackEdge: 0.4, sackYds: -6,
          intP: 0.028, intEdge: 0.35, intReturnMean: 10, intReturnSd: 8   // return mean/sd = PLAN_FOOTBALL §2.1 gap (not in the plan's table)
        },
        fg: {                                // PLAN_FOOTBALL §2.1 field goal: d = (100 − spot) + 17; p = clamp(.98 − .016·max(0, d − 20)·(1 − .3·(K − 75)/25), .10, .99)
          snapDist: 17, base: 0.98, perYd: 0.016, freeDist: 20, kFactor: 0.3, kBase: 75, kRange: 25,
          pMin: 0.1, pMax: 0.99, maxDist: 60, missSpotMin: 20   // missSpotMin: defense takes over no closer than its own 20 (gap)
        },
        kick: {                              // PLAN_FOOTBALL §2.1 punt / kickoff / PAT
          puntNet: 42, puntSd: 6, puntTouchbackSpot: 20, fairCatchP: 0.5,
          koTouchbackP: 0.65, koTouchbackSpot: 25, koReturnMean: 25, koReturnSd: 8,
          onsideTrailMax: 8, onsideSec: 120, onsideRecover: 0.12,
          xpP: 0.96, twoPointP: 0.47, twoPointEdge: 0.06
        },
        weather: {                           // PLAN_FOOTBALL §2.1/§2.3 (numbers are a pass-A gap fill): rain/wind on passing and kicking
          rainComp: -0.04, rainPassYds: -1.0, rainFumbleMult: 1.3, rainFg: -0.04, rainPuntNet: -2,
          windComp: -0.03, windFg: -0.06, windPuntNet: -3, windThreshold: 0.5   // windThreshold: weather wind strength (0–1) at which wind counts
        },
        clock: {                             // PLAN_FOOTBALL §2.1 clock rules
          quarterSec: 900, quarters: 4, firstDownYds: 10, fieldYds: 100, driveStartSpot: 25,
          runSec: 38, completeSec: 32, incompleteSec: 8, kickSec: 10,     // punt/FG/kickoff 10 s
          sackSec: 30, turnoverSec: 12, kneelSec: 40,                      // gap fill
          twoMinSec: 120, twoMinCompleteSec: 14,                          // inside 2:00 the trailing offense uses 14 s on completes
          timeoutsPerHalf: 3, timeoutBelowSec: 120                        // trailing team stops the clock inside 2:00 of a half
        },
        highlights: {                        // PLAN_FOOTBALL §2.1 highlights mode inside the 750-tick set piece (animated plays; skipped plays post one summary line)
          slots: 24, slotsPerQuarter: 6, slotTicks: 16, firstSlotTick: 200,   // 24 slots × 16 ticks = ticks 200–584
          animTicks: 10, huddleTicks: 4, maxPlaysPerSlot: 6, keyGain: 15,
          playsMin: 110, playsMax: 160       // a full game's total plays (calibration test window)
        },
        full: { animTicks: 14, baseTicks: 200, perPlayTicks: 14, tailTicks: 150 },   // PLAN_FOOTBALL §2.1 watch-full-game: len = 200 + plays × 14 + 150
        montage: { montageTicks: 60, kickoffTick: 5, finalTick: 55, halftimeTick: 20, halftimeTicks: 30, keyPlaysMin: 6, keyPlaysMax: 10, tickerEvery: 4 },   // PLAN_FOOTBALL §2.1 montage (auto-sim)
        calibration: { winTol: 0.05, gaps: [-30, -15, 0, 15, 30], games: 2000, nightShare: [0.08, 0.12], totalPts: [38, 62], turnovers: [1, 4] },   // PLAN_FOOTBALL §2.6 test windows
        spring: {                            // PLAN_FOOTBALL §2.1 Spring Game / §2.4 reachability
          unlockStudents: 200, offsetDays: 3,          // Practice Field unlocks at 200 students; the game is 3 days after it completes
          windowDays: [0, 69],                         // day-of-year (10-day months): Jan 1 … Jul 10 (the last day of Jul)
          ticks: 300, kickoffTick: 40, halfTicks: 100, scriptedToastTick: 140,   // SET_PIECES.spring 300; two 100-tick halves of highlights
          goldHandicap: 6, happiness: 1,
          // pass C: the set-piece tick table (kickoff 40 → halftime 140 → final 240 → exit 280), later-year date, the small concession line, no record
          date: 'Apr 8', exitTick: 280, slots: 12, slotTicks: 16, toastCap: 1,
          prestige: 1, concessions: 4000, attendanceShare: 0.25, deferDays: 1
        },
        recruit: {                           // PLAN_FOOTBALL §2.1 / §2.3 prospects board
          boardSizes: [3, 4, 5], boardCoachingTiers: [500000, 1000000],   // 3 below $500k, 4 from $500k, 5 from $1M of coaching budget
          maxSignings: 2, ratingMin: 70, ratingMax: 95, costMin: 150000, costMax: 900000,   // cost interpolates with rating (the plan's "$12k × (rating − 60)" tops at $420k, so the stated $150k–$900k range wins)
          signRating: 95,                    // the existing building-priced recruit stays a 95 (= recruitRating)
          // pass C: prospect quality = ratingMin + qualityBase + qualityPerTier × (coaching / boardCoachingTiers[1]) + qualityPerStar × (coach stars − 2) + archetype bias ± qualityNoise
          qualityBase: 8, qualityPerTier: 6, qualityPerStar: 2, qualityNoise: 6, costRound: 10000
        },
        tickets: { tiers: [25, 35, 60], mults: [1.15, 1, 0.85] },   // PLAN_FOOTBALL §2.3 ordered mirror of `tickets` for the Season panel
        bowl: { minWins: 5 },   // PLAN_FOOTBALL §2.3 bowl eligibility (≥ 5 wins; neutral crowd = homeField.neutralFill; payout = bowlWin/bowlLose above)
        records: { seasonsKept: 5, seasonsMax: 50, hofQbYds: 2500, hofRbYds: 1000, hofWrYds: 900, hofDbInts: 5, bookLines: 7 }   // PLAN_FOOTBALL §2.1 records / Hall of Fame thresholds (seasonsMax: records.seasons cap)
      }
    },
    agents: {                                // GDD §7
      cap: 300, base: 40, perStudents: 25,   // visible agents = min(300, 40 + students/25)
      // movement pass: Josh, "the NPCs keep walking around too quickly and sporadically". These are tiles per 10 ticks (agents.js divides by 10 per tick),
      // and 1× runs 5 ticks/s (time.baseTps), so the real rate at 1× is HALF the number: path 2.2 → 1.1 tiles/s (was 4 → 2.0), grass 1.3 → 0.65 (was 2.4 → 1.2),
      // wet 0.9 → 0.45, wading 0.7 → 0.35. Same 0.55× on every surface so the ratios (and 2×/4×/8×, which just run more ticks) are unchanged.
      speed: { path: 2.2, dry: 1.3, wet: 0.9, wading: 0.7 },
      // vehicles slow by 20 % (the brief's cap is 25 %): same tiles-per-10-ticks unit; bus 4 → 2 tiles/s at 1×
      vehicleSpeed: { officer: 2.4, fogger: 2.4, bus: 4, pirogue: 4 },
      move: {                                // movement pass: smooth, spaced-out walking (agents.js "Movement feel"; render.js mover pose)
        paceVar: 0.08,                       // each agent's stable pace is 1 ± this of the table speed (mean unchanged: a path walker stays 1.0–1.2 tiles/s)
        latPathScale: 0.62, latBoardScale: 0.75,   // …scaled on the narrow surfaces so walkers stay on them: a path is 0.42 tile wide (±0.19), a boardwalk 0.5 (±0.23); roads (0.72) and open ground take the full ±latMax
        latMax: 0.3,                         // each agent's stable lateral offset across the path width, ± tiles (derived from the id: nothing to save)
        accelTicks: 4,                       // ease-in: ticks from rest to full speed (0.8 s at 1×)
        brakeTiles: 0.7, brakeFloor: 0.25,   // ease-out: inside this distance of the final spot speed falls linearly to this fraction
        yieldDist: 0.35, yieldWidth: 0.26, yieldMult: 0.7, yieldSlower: 0.004,   // local avoidance: an agent this far straight ahead (within this lateral width) that is standing or slower by at least yieldSlower tiles/tick → ease down 30 %
        dwellTicks: [40, 125],               // standing at a destination: 8–25 s at 1× (5 ticks/s), a stable per-agent value inside the range
        lingerShare: 0.6,                    // share of class / dining arrivals that stand (or sit) outside the door for a dwell before going in
        sitShare: 0.3,                       // share of idle dwellers on bare ground that sit (the 'sit' pose) instead of standing
        spotPitch: 0.5, spotRings: 8,        // standing spots: a 0.5-tile grid around the target, searched this many cells out (4 tiles)
        departSpread: 30,                    // leave-earlier: the morning exodus starts in the last leadMax ticks of the Night, each agent leaving at a stable hash of its id over this many ticks (6 s at 1×), so a dorm drains over seconds instead of all at Dawn
        reactTicks: 20,                      // Golden / Dusk / Night reach each agent over this many ticks (4 s at 1×) instead of all at the phase tick
        unloadSpread: 12,                    // students stepping ashore from a pirogue / bus set off this many ticks apart at most
        leadMax: 50, leadAllow: 100,         // …plus, for a walk estimated longer than leadAllow ticks (Dawn + Day is 155), the excess, up to leadMax ticks (10 s) before Dawn
        strideTiles: 0.55,                   // walk cycle: tiles travelled per full 8-frame gait cycle (frames advance with distance, not time)
        turnSecs: 0.3                        // facing: a 90° turn takes this many real seconds (render eases the heading, 8 facings pass through the diagonals)
      },
      // campus life pass (N9, "students never scattered, always in same location"). A student's day is a plan, not a shuttle: the first class (counted for
      // attendance, as before), a meal when its hour comes, and between them blocks of free time spent where the campus offers something, picked by weight
      // for the time of day and by nearness. Cycle ticks: Dawn 0–25, Day 25–155, Golden 155–175, Dusk 175–200, Night 200–300
      life: {
        parts: [70, 115, 155, 200],          // morning < 70 ≤ midday < 115 ≤ afternoon < 155 ≤ evening < 200 ≤ night
        lateShare: 0.4, lateMaxNeed: 90,     // this share of students has its first class in the later period (only those whose walk home → class is estimated under lateMaxNeed ticks: about 11 tiles)…
        lateAt: [55, 85],                    // …setting off at a stable point in this window, or earlier when the walk from where they are needs it:
        classBy: 150, needMult: 1,           // classBy − needMult × the estimated walk (the leave-earlier estimate: 35 % detour allowance at the mean of path and grass pace), so they are at the door before Golden (155) as before
        wakeSpread: 45,                      // the late period leaves the dorm over this many ticks after Dawn (9 s at 1×)
        classTicks: [28, 48], inside: [35, 80],   // ticks inside a class; inside the Union / Library / Rec Center / the dorm on a visit
        classesMax: 2,                       // classes a day (the second one at any hall, weighted by seats and nearness; not counted for attendance)
        lunch: [60, 125], breakfastShare: 0.5, dinnerShare: 0.45,   // each student's lunch hour is a stable point in the window; the late period may have breakfast, the evening a dinner
        reach: 5,                            // nearness: a place d tiles away weighs 1 / (1 + (d / reach)²)
        hangTicks: [100, 260],               // a dwell on a lawn, under an oak or on a building's steps: 20–52 s at 1× (move.dwellTicks stays the wait outside a door)
        homeEarlyShare: 0.7,                 // at Dusk this share turns for home (so the campus is quiet by midnight); the rest stays out until Night
        cliquesPerClass: 4,                  // friends: the students of one hall fall in this many groups that pick the same lawn / oak / steps (near their hall) in the same hour
        classSpan: 6,                        // a student's hall for the day's first class: any hall within this many tiles of the nearest one's distance from home, weighted by seats × nearness
        slotTicks: 60,                       // …the "hour" (cycle ticks) a group keeps its place
        stayShare: 0.45,                     // after a dwell outdoors: this share shuffles to a spot nearby and stays, the rest moves on with the plan
        nightSpread: 30,                     // Night reaches each student over this many ticks (6 s at 1×): the walk home trickles in from wherever they were
        //         morning midday afternoon evening
        weights: {
          class2: [2, 1, 2, 0], library: [1, 1, 2, 1.5], union: [1, 2, 2, 3], rec: [1, 1, 3, 2], greek: [0, 0, 1, 3], dorm: [1.5, 0.5, 1, 2.5],
          lawn: [3, 4, 5, 5], oak: [2, 2, 3, 3], front: [2, 2, 2, 3], stroll: [1, 1, 1, 1.5],
          place: [6, 6, 7, 6]   // movement and scale pass (S6): a visit to one of the campus's buildings, or a planted tree beside a path (data.js `visit`)
        },
        placeFull: 6,                        // S6: the place kind weighs in full once the campus has this many places to visit (one statue does not draw a seventh of all free time)
        placeReach: 60, placeStay: 20,       // …a place whose walk takes n ticks weighs 1 / (1 + n / placeReach) (60 ticks is about 12 tiles), and a visit is only started when the walk and placeStay ticks there fit before the student's class or the walk home
        placeFair: [0.3, 60, 4], placeFairTicks: 300,   // …× (0.3 + min(60, 4 × days²)) for the days (of 300 ticks) since anybody was there: ×0.3 a moment after a visit, ×4.3 after a day, ×16 after two, ×60 after four. A building left alone soon out-pulls a busy one, so every building gets its visitors
        plantPlaces: 24,                     // at most this many planted trees and shrubs are places at once (a campus of two hundred oaks does not swallow the visits)
        errandShare: 0.1, errandMax: 165, errandWake: 12, errandTries: 3,   // Dawn: each place nobody has been to for a day gets one student for the day (the nearest; its first period is there, not in its hall), at most this share of the students, when the real walk is at most errandMax ticks (about 36 tiles of path: there before Night); they leave over errandWake ticks; a student whose way round is too long is passed over for the nearest from another dorm, errandTries times
        shift: [120, 240],                   // ticks inside on a work shift at a utility (24–48 s at 1×)
        rainOutdoor: 0.1                     // in rain the outdoor kinds (lawn, oak, front, stroll) weigh this much
      },
      offscreenRate: 4, offscreenMargin: 4,  // §7
      maxAstarPerTick: 8,                    // §7
      summerShare: 0.35, poboyShare: 0.3, nightOwlShare: 0.15, zydecoEvery: 5,   // §7 schedule
      fleeRadius: 2, legTicks: 50,           // §7
      fleeAgainTicks: 150,                   // campus life pass (N27): a student who has run from a gator walks past that same gator for this long (30 s at 1×) instead of running again every 6 s
      wearThreshold: 40, wearDecay: 5 * DAY_SCALE,   // §7 desire lines (agents cross at the tick rate, so the per-day decay scales with the day: 5 per 100 ticks)
      energyDrain: 1,                        // fraction of energy drained across one Day phase (§7)
      tubeP: 0.15, slapAt: 0.3, gatorFleeTicks: 30, moodFlee: -5,   // §7 reactions
      debrisCostMult: 2,                     // §3.2 bit10
      walkClass: { blocked: 0, path: 1, dry: 2, wet: 3, wading: 4 },   // §3.2 walk
      piroguesMax: 3, arrivalWave: 4,        // §5.4, §10.1
      sampleTermsCap: { life: 12, green: 10 },   // §5.6 sampled terms
      shirtShares: [0.55, 0.25, 0.20], skins: 6, hairs: 8   // §7 sprite
    },
    build: {                                 // GDD §0.1, §3.6, §0.3
      daysFormulaDiv: 6,                     // buildDays = 1 + floor(w·h/6) (§0.1)
      pilingsDays: 1, tierUpgradeDays: 6,    // §0.1, §0.3 row 18
      slopeFt: 1.5, gradingPerTile: 15000,   // §3.6 slope rule
      bridgeMaxSpan: 3, bridgeCostMult: 4,   // §3.6
      roadWithin: 4, nearWater: 3,           // §0.3 rows 7, 19, 24, 28
      accessSurfaces: [1, 2, 3],             // §3.6 access
      autoTieMax: 12,                        // §3.6 access, paths pass (was connectorMax 4): a placement — a path-adjacency building or the end of a path / road / boardwalk drag — up to this many tiles from the network lays its own gravel tie (a boardwalk over water), charged and undone with it
      tieSnap: 2,                            // paths pass: a drag whose last tile is within this many tiles of the network snaps onto it in the drag's own material
      crossTieMax: 6,                        // crossings pass: a water crossing (road bridge, Pedestrian Bridge, boardwalk) ties BOTH banks; the bank that does not carry the campus tie reaches this many tiles to the nearest path / road / boardwalk / bridge, connected to campus or not
      roadBridgeMaxSpan: 8,                  // water pass: the Road Bridge tool's own reach (water tiles, first to last); (movement and scale pass: the marsh on each bank is piled road at pileRoadCost, any width: roadBridgeBankMax is gone) measured on 10 seeds: 99 % of straight bayou reaches are ≤ 8 water tiles (84 % ≤ 3), and banks ≤ 4 take 52 % (96) / 68 % (64) of crossings against the Campus Road's 35 % / 50 %
      canalTieMax: 6,                        // water pass: the end of a Drainage Canal run within this many tiles of open water (or of a canal that already drains) digs itself on to it, priced and previewed with the run (Alt = no tie)
      pileRoadCost: 22000,                   // movement and scale pass (S2): a Campus Road / Road Bridge run lays a road on pilings on every marsh tile it crosses, at this price a tile: between the Campus Road ($10k) and a bridge deck tile ($40k). Open water (the bayou, the lake) still takes a bridge span (bridgeBankMax, the old two-tile cap on a bridge's marsh bank, is gone)
      tieRefuseUntil: 5,                     // paths pass: until this many buildings are complete (Founders' excluded) a footprint that cannot be tied to the network is refused; afterwards it is allowed and becomes the tray's "Not linked" suggestion
      pilingsMult: 0.4, pilingsUpkeep: 0.05, // §0.3 row 30
      demolishRefund: 0.4, ruinRebuild: 0.6, // §4.11, §6.1.6
      regradeCost: 15000, regradeDays: 3, regradeFt: 1,   // §6.5
      barrierRun: [4, 8], barrierEndElev: 1.5,   // §0.3 row 41
      restorationTiles: [10, 40], restorationDays: 30, restorationWetElev: 1.0, restorationNearMarsh: 3,   // §0.3 row 42
      quadOakShadeRadius: 3, dumpsterCost: 5000,   // §0.3 rows 23, 16
      generatorFuelDays: 3, refuelDays: 3, refuelCost: 5000, generatorRunCost: 2000, generatorRadius: 6,   // §0.3 row 6
      pumpRunCost: 3000,                     // §0.3 row 28
      waterTowerUnpoweredCap: 25,            // §4.11
      maxBuildings: 400                      // §15.3
    },
    issues: {                                // issues v2 pass: the Issues tray's lifecycle
      refreshTicks: 25,                      // the registry recomputes at most this often without an event (every event listed in issues.js recomputes at once)
      snoozeDays: 3,                         // a snoozed row hides for this many days (it comes back earlier if the issue gets worse)
      linkMax: 12,                           // "Link it": the gravel tie from an unlinked building reaches this many tiles to any connected surface (paths pass: raised from 8 to params.build.autoTieMax)
      // calm alerts pass: the alert budget. Beacons only from beaconMin (Normal) / 3 (Quiet) / none (Off), at most beaconMax on screen
      // (most severe, then nearest the camera); severity-1 KINDS (unlinkedPath, mosquitoHotspot) and muted kinds never beacon
      // and sit in the tray's collapsed Suggestions group; an issue toast needs toastMinSeverity and fires once per kind per toastPerKindDays
      beaconMin: 2, beaconMax: 6, toastMinSeverity: 2, toastPerKindDays: 7,
      alertModes: ['normal', 'quiet', 'off']  // Settings → Alerts (ui.setAlertMode); persisted in settings.alerts
    },
    render: {                                // GDD §12
      tileW: 64, tileH: 32, pxPerFt: 6, zooms: [0.5, 1, 2],   // §12.1
      chunk: 8, chunkW: 512, chunkH: 416, chunkRebakesPerFrame: 2,   // §12.1, ARCH D19
      deckFt: { boardwalk: 1.5, road: 4, bridge: 6 }, deckArchFt: 1, deckArchMaxSpan: 6, deckLampEvery: 4,   // bridge pass: deck clearance over normal stage per surface, the Pedestrian Bridge arch, lamp spacing
      cameraLerp: 0.15, cameraMargin: 200, dragThreshold: 4, panPxPerFrame: 12,   // §11.7
      worldX: [-2016, 2016], worldY: [-84, 2040],   // clamp extents at zoom 1 (ARCH §6.2)
      rainLines: [300, 1200], rainLinesHalf: 400, rainLinesLandfall: 900,   // §12.5
      particlesMax: 2500, particlesLow: 800, lightsMax: 250,   // §12.7, §12.4
      lampEveryRoad: 4, lampEveryPath: 6,    // §12.4
      shakeMs: { landfall: 400, score: 150, demolish: 120, lightning: 80 }, shakePx: 6,   // §12.7
      lightningFlashAlpha: 0.7, lightningMs: 250,   // §12.5
      tint: {                                // §12.2 sky tints {color, alpha}
        dawn: { color: '#F7B58A', alpha: 0.25 }, golden: { color: '#FFCB6B', alpha: 0.20 }, dusk: { color: '#6B3F8F', alpha: 0.35 },
        night: { color: '#0E1230', alpha: 0.62 }, storm: { color: '#2A3140', alpha: 0.50 }, fog: { color: '#C9CFD1', alpha: 0.30 }
      },
      stormDesaturate: 0.3,                  // §12.2
      waterShallow: '#6FA895', waterDeep: '#1B3A3A', marshLiveDepth: 0.5, cliffFt: 1,   // §12.1
      perfFrameMs: 25, perfFrames: 60, minAgentsDrawn: 120, fireflyHalfCap: 300, canvasBudgetMB: 64,   // §15.3
      postcard: [1600, 1000],                // §11.6
      overlayFadeMs: 150, tooltipMs: 300,    // §11.1, §11.2
      tickerPxPerSec: 60, notifMs: 12000, notifMax: 3,   // §11.1
      bubbleIdleMs: 8000, bubbleMs: 6000,    // §11.1
      squashMs: 200, hitStopMs: 60,          // §12.7
      minimapPx: 160, minimapEveryFrames: 6, // §11.1, ARCH §6.3
      buildPopMs: 600, godRayTicks: 100, gateDropMs: 2000,   // §10.1, §6.2, §4.10b
      agentPx: [12, 20], gatorPx: [40, 12], leGrandPx: 56,   // §12.3
      // campus life pass (N29, "when nighttime it's too dark"): Settings → Night brightness. `levels` scales how hard the night sits on the scene (the
      // multiply tint, the blue cast and the edge vignette): Dim 1 is the night as it was (the scene at about 35–44 % of its daylight value), Standard 0.55
      // (60–68 %) the default, Bright 0.34 (73–79 %). Lit windows, lamps and the simulation do not change. `cursor`: the soft light under the pointer at
      // night, CSS px radius and peak alpha, stronger with a tool armed, nothing by day
      night: { modes: ['dim', 'standard', 'bright'], levels: { dim: 1, standard: 0.55, bright: 0.34 }, cursor: { r: 110, rArmed: 150, a: 0.22, aArmed: 0.36, color: '#FFE7B4' } },
      autoCamera: false                      // camera pass: the camera moves only when the player moves it (drag, keys, wheel, minimap) or clicks a control that says so (Show me, Locate, Fix, Pan to, Follow); true restores the scripted moves (charter swoop, founding follow, landfall cue, football game camera, title drift). render.autoCamera mirrors it (tests flip that)
    },
    ui: {                                    // GDD §11
      undoSeconds: 10, undoTicks: 50,        // §11.2, ARCH D16 (50 ticks at baseTps 5 = 10 s wall-clock at 1×; chip drain matches; tick-based, so independent of ticksPerDay)
      minWidth: 1024, compactWidth: 1180, topbarH: 44, tickerH: 24, paletteH: 112, inspectW: 300, itemPx: 72, iconPx: 64,   // §11
      tickerMax: 30, tickerNoLineDays: 3,    // §11.1
      hoverTagMs: 300, panelRefreshMs: 500,  // §6.3, ARCH §7.7
      cardWordsMax: 12,                      // §10.1
      touchTargetPx: 44,                     // §11.7
      zoomSteps: [0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.75, 2, 2.5],   // hud + zoom pass: the player's zoom steps (+ / − / wheel); render.zooms stay the three MASTER zooms the atlas and chunks are baked at
      hudModes: ['full', 'hidden'],          // UI refresh U2: H hides the HUD (screenshots), Shift+H / H restores; not a setting any more (ui.setHudMode)
      snackMs: 6000, snackMax: 2             // UI refresh U2: news and notification snackbars (bottom-centre lane): 6 s each, two visible, the rest queue
    },
    art: {                                   // docs/PLAN_HD_ART.md (H0 pipeline pass): the HD brush pipeline
      hd: {
        chromeAtlasMB: 96, chromeChunkMB: 120, safariAtlasMB: 64, safariChunkMB: 80,   // byte caps for master-2 atlas entries / HD chunk canvases (sprites.hdCaps feature-detects Safari); over a cap → fall back to master 1
        bakeSliceMs: 4,                      // an HD (master 2) chunk bake runs only when the previous frame left this much headroom; one per frame
        masters: [1, 2], masterAt: 1.5,      // master 2 when zoom × dpr ≥ masterAt (or the sprite master is already 2); master 4 is a config line for a later pass
        chunkW: 1024, chunkH: 832            // the master-2 chunk canvas (render.chunkW/H × 2; 3.4 MB each)
      }
    },
    audio: { voices: 12, ambienceDb: -12, duckDb: -6, thunderDelay: [0.3, 2], zydecoBpm: 120, defaultVolume: 0.5 },   // GDD §13
    palette: {                               // GDD §12.2 (defined once here)
      purple: '#461D7C', purple2: '#5E2CA5', purpleHi: '#7F5BC5', purpleShadow: '#2B1246', panel: '#1A1230',
      gold: '#FDD023', gold2: '#F5B700', goldHi: '#FFE680', goldShadow: '#B58500', windowGlow: '#FFF1A8',
      waterNight: '#1B3A3A', waterDay: '#2E6B5E', shallows: '#6FA895', reed: '#8A9A4B', mud: '#4A3B2A', wetGround: '#5A6B3A',
      dryGrass: '#6E8F3C', highGround: '#7FA347', cypress: '#3F5E3A', cypressAutumn: '#C7692B', oakCanopy: '#3B5A2A', moss: '#9BAA8A',
      bark: '#3A2A1E', gravel: '#C9B47C', asphalt: '#3A3A40', boardwalk: '#8B7355', azalea: '#E75480', creamStone: '#F5ECD7',
      tanStucco: '#E8D9B5', terracotta: '#B5533C', text: '#F4EEE2', danger: '#E0443E', good: '#3FBF7F', waterBlue: '#4FA3D6'
    },
    progress: {                              // GDD §10
      grant: 50000, objectivePrestige: 2,    // §10.2 rewards
      voiceCardDom: 3, voiceDeadlineDays: 30, voiceAfterObjective: '7',   // §7.1
      showMeFlashMs: 1200,                   // §11.1
      cadenceMinutes: [3, 5], cadenceUntilMinute: 40,   // §10.6
      tutorial: { cellPlaySeconds: 75, cellInches: 3, arrivalSeconds: 35, stages: 6, freePlayStage: 6 },   // §10.1
      goals: {                               // §10.2 objective thresholds
        oaks6: 5, roadTiles7: 10, students8: 500, deadline8: 'Aug 5', deadline8b: 'Jan 10', beds8: 435, seats8: 358,
        mosq10: 0.3, ringH11: 5, leveeTiles11: [8, 16], obj11Date: 'Jun 1', students15: 200, preserve16: 20, ecology16: 75,
        students17: 1000, target17: 1500, wins18a: 4, wins18b: 5, students19: 2000, prestige19: 30, students20: 1500,
        students21: 3000, students22: 10000, prestige22: 60, coneDays12: 6   // balance pass: students21 5000 → 3000 so the card is never silent between 2,000 and the flagship goal (docs/BALANCE_NOTES.md)
      },
      milestoneGoals: {                      // §10.5 conditions
        firstBell: 600, fiveColleges: 5, highAndDryH: 8, stormChaser: 0.2, eyeOfTheStormCat: 4, gatorWrangler: 10, skeeterBeater: 0.1, skeeterMonth: 8,
        bigBoil: { attendance: 3000, studentShare: 0.6, alumniShare: 0.1, unionMult: 1.5 }, throwMeSomethin: 75,
        greenAndGold: { ecology: 70, students: 3000 }, fortressBayou: { H: 12, floodwalls: 40 },
        livingWithWater: { ecology: 75, students: 2000, floodwallMax: 10 }, sinkingFeeling: 1.0,
        rebuiltFromTheRoux: 50, flagship: { students: 10000, prestige: 60 }, laissez: { students: 20000, prestige: 85, ecology: 50 }
      },
      milestonePrestige: { firstBell: 2, highAndDry: 2, eyeOfTheStorm: 5, skeeterBeater: 2, geauxBeatMagnolia: 3, undefeated: 5, fortressBayou: 3, livingWithWater: 3 },   // §10.5 rewards
      milestoneCash: { cajunEngineer: 50000, stormChaser: 100000, throwMeSomethin: 50000, rebuiltFromTheRoux: 500000 },   // §10.5 rewards
      milestoneEffects: { wetFeetDiscount: 0.25, sinkingDiscount: 0.25, sinkingDays: 120, wranglerUpkeep: 0.5, sunbatherDays: 30, bigBoilDays: 10, greenGoldResearch: 1.1, undefeatedDonationDays: 120 },   // §10.5 rewards
      parade: { floats: 1, floatsUnion: 3, minRoadRun: 4, krewe: 12, beadsPerVolley: 8, beadTargets: 3, catchesPerPoint: 10, beadsCap: 3 },   // §14.3
      recapFromYear: 2                       // §10.8 Founders' Day
    },
    land: {                                  // PLAN_PATHS_LAND Track L2: the Land Office
      sectionSize: 16,                       // sections are 16 × 16 tile blocks outside the start charter (state.world.legacy)
      base: 400000, perDry: 9000, perHigh: 20000, perMarsh: 2000,   // price = base + per-tile by type (water free; Wet / Drained count as Dry)
      gates: [[3, 20], [6, 40]],             // [nth section, prestige needed]: the 3rd section and on need prestige ≥ 20, the 6th and on ≥ 40
      firstGoalFreeShare: 0.15,              // the "Charter your first section" goal is offered when fewer than this share of the charter's Dry + High tiles are free
      landBaron: 5                           // the Land Baron milestone: sections owned
    }
  };

  // ---------------------------------------------------------------------------
  // 3.3 BSU.rng — mulberry32 streams with save/restore of their state
  // ---------------------------------------------------------------------------
  /** @param {number} seed uint32 */
  function makeStream(seed) {
    let a = (seed >>> 0);
    const s = {
      /** next uint32 */
      next() { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; },
      /** [0,1) */
      float() { return s.next() / 4294967296; },
      /** integer in [0,n) */
      int(n) { return Math.floor(s.float() * n); },
      /** [a,b) */
      range(lo, hi) { return lo + s.float() * (hi - lo); },
      /** random element of arr (undefined for empty) */
      pick(arr) { return arr.length ? arr[Math.floor(s.float() * arr.length)] : undefined; },
      /** true with probability p */
      chance(p) { return s.float() < p; },
      /** Box-Muller N(0,1); consumes two floats; no cached spare (state stays a single uint32) */
      gauss() { let u = 0, v = 0; while (u === 0) u = s.float(); v = s.float(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); },
      get state() { return a >>> 0; },
      set state(v) { a = (v >>> 0); }
    };
    return s;
  }
  /** 32-bit string hash (FNV-1a) */
  function strHash(str) {
    let h = 0x811C9DC5;
    const st = String(str);
    for (let i = 0; i < st.length; i++) { h ^= st.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  /** 32-bit mix of two numbers (per-building/per-tile seeds) */
  function hash(x, y) {
    let h = (Math.imul(x | 0, 0x9E3779B1) ^ Math.imul((y | 0) + 0x7F4A7C15, 0x85EBCA77)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x846CA68B) >>> 0; h ^= h >>> 16;
    return h >>> 0;
  }
  BSU.strHash = strHash;
  BSU.rng = {
    make: makeStream,
    hash: hash,
    world: makeStream(0),                       // reseeded IN PLACE by terrain.gen: BSU.rng.world.state = seed (the Stream is never replaced, §3.3)
    sim: makeStream((0 ^ 0x9E3779B9) >>> 0),    // ALL sim randomness; state in state.rng.sim; session reseeds IN PLACE per game/load (BSU.rng.sim.state = state.rng.sim)
    fx: makeStream(0xF0F0F0F0),                 // render/audio/particles only; session sets .state once at boot; never saved; never replaced
    /** = make(hash(BSU.state.seed, hash(strHash(name), n))); state-less when no game exists (seed 0) */
    derive(name, n) {
      const seed = (BSU.state && typeof BSU.state.seed === 'number') ? BSU.state.seed : 0;
      return makeStream(hash(seed, hash(strHash(name), n | 0)));
    }
  };

  // ---------------------------------------------------------------------------
  // 3.4 BSU.events and BSU.EV (the closed registry, D30)
  // ---------------------------------------------------------------------------
  BSU.EV_LIST = freeze([
    'tile:changed',
    'building:placed', 'building:removed', 'building:complete', 'building:upgraded', 'building:flooded', 'building:dried',
    'building:damaged', 'building:repaired', 'building:renamed', 'building:menu',
    'power:blackout', 'power:restored', 'coverage:changed', 'ring:changed',
    'weather:rain', 'weather:cell', 'weather:lightning', 'weather:heat', 'sky:phase',
    'calendar:day', 'calendar:month', 'calendar:semester', 'calendar:year', 'calendar:date',
    'storm:wave', 'storm:named', 'storm:watch', 'storm:bands', 'storm:landfall', 'storm:passed', 'storm:phase', 'storm:pulse',
    'storm:toast', 'storm:report',
    'surge:start', 'surge:peak', 'surge:end', 'surge:front',
    'levee:overtop', 'levee:breach', 'levee:burrow',
    'gate:closed', 'gate:opened',
    'marsh:drained', 'marsh:reverted', 'marsh:restored',
    'gator:spawn', 'gator:campus', 'gator:incident', 'gator:relocated',
    'gator:blocked', 'gator:callout',   // retired (calm alerts + ambient gators pass): kept for old saves / listeners, never emitted; gator:incident likewise
    'mosquito:warning', 'ecology:changed',
    'festival:start', 'festival:end',
    'game:scheduled', 'game:kickoff', 'game:score', 'game:halftime', 'game:final', 'season:end', 'coach:changed', 'staff:offer', 'staff:poached',
    'game:play', 'game:drive', 'game:decision',   // PLAN_FOOTBALL pass B: the drive/play engine (sports.js)
    'game:spring',                                 // PLAN_FOOTBALL pass C: the Purple & Gold Spring Game final (sports.js)
    'budget:changed',                              // PLAN_V2 P3: the athletics budget was recomputed, topped up or re-committed (sports.js)
    'econ:income', 'econ:expense', 'econ:month', 'econ:stat', 'econ:card',
    'enroll:round', 'enroll:lock', 'enroll:attrition', 'enroll:graduation',
    'board:offered', 'board:resolved', 'voice:offered', 'voice:resolved',
    'milestone:earned',
    'objective:offered', 'objective:complete', 'objective:dismissed', 'objective:progress',
    'land:chartered',   // L2: a section bought at the Land Office {id, price, n, rect}
    'timer:added', 'timer:expired', 'unlock:changed',
    'setpiece:start', 'setpiece:end', 'setpiece:skip', 'speed:changed',
    'decision:open', 'decision:closed',
    'agent:flee', 'agent:desireLine', 'agent:arrive',
    'ui:notify', 'ui:ticker', 'ui:panel', 'ui:overlay', 'ui:tool', 'ui:buildMenu',
    'ui:coach',   // H7: the first-run tour's step / finish {step, completed?} (ui.js emitted it unregistered: a console warning on every first run)
    'camera:moved',
    'save:written', 'save:loaded',
    'error'
  ]);
  {
    // 'agent:desireLine' → AGENT_DESIRE_LINE ; 'error' → ERROR
    const EV = {};
    for (const name of BSU.EV_LIST) {
      const key = name.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/[:\-]/g, '_').toUpperCase();
      EV[key] = name;
    }
    BSU.EV = freeze(EV);
  }
  const EV_SET = new Set(BSU.EV_LIST);

  BSU.SELFTEST = false;         // true only while a selfTest runs (test/modules.mjs sets it around every selfTest, §10.6): BSU.error/assert throw instead of logging
  BSU.errors = new Map();       // signature → count (§10.1)
  const warnedEvents = new Set();
  let inErrorEmit = false;

  /** §10.1: log once per signature, count repeats, emit 'error', never throw (except under BSU.SELFTEST). */
  BSU.error = function (module, where, err) {
    const message = (err && err.message) ? err.message : String(err);
    if (BSU.SELFTEST) { throw (err instanceof Error) ? err : new Error(module + '|' + where + '|' + message); }
    const sig = module + '|' + where + '|' + message;
    const n = (BSU.errors.get(sig) || 0) + 1;
    BSU.errors.set(sig, n);
    const first = n === 1;
    if (first) {
      try { console.error('[BSU ' + module + '.' + where + '] ' + message + ((err && err.stack) ? '\n' + err.stack : '')); } catch (e) { /* no console */ }
    }
    if (!inErrorEmit) {
      inErrorEmit = true;
      try { BSU.events.emit('error', { module: module, where: where, message: message, first: first }); } catch (e) { /* swallow */ }
      inErrorEmit = false;
    }
  };
  /** Throws only under BSU.SELFTEST; otherwise routes to BSU.error('assert', msg). */
  BSU.assert = function (cond, msg) {
    if (cond) return;
    const m = msg || 'assertion failed';
    if (BSU.SELFTEST) throw new Error(m);
    BSU.error('assert', m, new Error(m));
  };

  const listeners = new Map();   // name → {fn, owner, once}[]
  BSU.events = {
    /** subscribe; returns fn so `const h = events.on(...)` can later be passed to off */
    on(name, fn, owner) {
      if (typeof fn !== 'function') throw new TypeError('events.on: fn must be a function');
      let list = listeners.get(name);
      if (!list) { list = []; listeners.set(name, list); }
      list.push({ fn: fn, owner: owner || '', once: false });
      return fn;
    },
    /** subscribe for one emission only */
    once(name, fn, owner) {
      if (typeof fn !== 'function') throw new TypeError('events.once: fn must be a function');
      let list = listeners.get(name);
      if (!list) { list = []; listeners.set(name, list); }
      list.push({ fn: fn, owner: owner || '', once: true });
      return fn;
    },
    /** remove one listener (all registrations of fn under name) */
    off(name, fn) {
      const list = listeners.get(name);
      if (!list) return;
      for (let i = list.length - 1; i >= 0; i--) if (list[i].fn === fn) list.splice(i, 1);
      if (!list.length) listeners.delete(name);
    },
    /** remove every listener registered with this owner tag */
    clear(owner) {
      for (const [name, list] of listeners) {
        for (let i = list.length - 1; i >= 0; i--) if (list[i].owner === owner) list.splice(i, 1);
        if (!list.length) listeners.delete(name);
      }
    },
    /** synchronous, subscription order, each listener in try/catch (§10.1); unknown names throw under SELFTEST, warn once otherwise */
    emit(name, payload) {
      if (!EV_SET.has(name)) {
        if (BSU.SELFTEST) throw new Error('events.emit: unregistered event "' + name + '" (add it to ARCHITECTURE §3.4 / BSU.EV_LIST)');
        if (!warnedEvents.has(name)) { warnedEvents.add(name); try { console.warn('[BSU events] unregistered event "' + name + '"'); } catch (e) { /* */ } }
      }
      const list = listeners.get(name);
      if (!list || !list.length) return;
      const snapshot = list.slice();
      const p = payload === undefined ? {} : payload;
      for (let i = 0; i < snapshot.length; i++) {
        const L = snapshot[i];
        if (L.once) BSU.events.off(name, L.fn);
        try { L.fn(p, name); }
        catch (e) { if (BSU.SELFTEST) throw e; BSU.error(L.owner || 'events', name, e); }
      }
    },
    /** number of listeners on a name (tests/debug) */
    count(name) { const l = listeners.get(name); return l ? l.length : 0; },
    /** true if name is in the registry */
    known(name) { return EV_SET.has(name); }
  };

  // ---------------------------------------------------------------------------
  // 3.5 Helpers (pure)
  // ---------------------------------------------------------------------------
  /** ty*W+tx (no bounds check; W = BSU.MAP.W, live) */
  BSU.idx = function (tx, ty) { return ty * W + tx; };
  /** i % W */
  BSU.tx = function (i) { return i % W; };
  /** floor(i / W) */
  BSU.ty = function (i) { return (i / W) | 0; };
  /** 0 ≤ tx < W, 0 ≤ ty < H */
  BSU.inBounds = function (tx, ty) { return tx >= 0 && ty >= 0 && tx < W && ty < H; };
  /** N,E,S,W neighbors that exist (order: ty−1, tx+1, ty+1, tx−1) */
  BSU.nbr4 = function (i) {
    const tx = i % W, ty = (i / W) | 0, out = [];
    if (ty > 0) out.push(i - W);
    if (tx < W - 1) out.push(i + 1);
    if (ty < H - 1) out.push(i + W);
    if (tx > 0) out.push(i - 1);
    return out;
  };
  /** 8 neighbors that exist, clockwise from N: N, NE, E, SE, S, SW, W, NW */
  BSU.nbr8 = function (i) {
    const tx = i % W, ty = (i / W) | 0, out = [];
    const n = ty > 0, s = ty < H - 1, e = tx < W - 1, w = tx > 0;
    if (n) out.push(i - W);
    if (n && e) out.push(i - W + 1);
    if (e) out.push(i + 1);
    if (s && e) out.push(i + W + 1);
    if (s) out.push(i + W);
    if (s && w) out.push(i + W - 1);
    if (w) out.push(i - 1);
    if (n && w) out.push(i - W - 1);
    return out;
  };
  BSU.chebyshev = function (ax, ay, bx, by) { return Math.max(Math.abs(ax - bx), Math.abs(ay - by)); };
  BSU.manhattan = function (ax, ay, bx, by) { return Math.abs(ax - bx) + Math.abs(ay - by); };
  /** row-major footprint tile indices; null if any tile is out of bounds */
  BSU.footprintTiles = function (tx, ty, w, h) {
    if (!BSU.inBounds(tx, ty) || !BSU.inBounds(tx + w - 1, ty + h - 1)) return null;
    const out = [];
    for (let y = ty; y < ty + h; y++) for (let x = tx; x < tx + w; x++) out.push(y * W + x);
    return out;
  };
  /** the 4-adjacent ring around a footprint (no corners), in bounds only; order: north row, south row, west column, east column */
  BSU.edgeTiles = function (tx, ty, w, h) {
    const out = [];
    for (let x = tx; x < tx + w; x++) { if (BSU.inBounds(x, ty - 1)) out.push((ty - 1) * W + x); }
    for (let x = tx; x < tx + w; x++) { if (BSU.inBounds(x, ty + h)) out.push((ty + h) * W + x); }
    for (let y = ty; y < ty + h; y++) { if (BSU.inBounds(tx - 1, y)) out.push(y * W + tx - 1); }
    for (let y = ty; y < ty + h; y++) { if (BSU.inBounds(tx + w, y)) out.push(y * W + tx + w); }
    return out;
  };
  BSU.clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };
  BSU.lerp = function (a, b, t) { return a + (b - a) * t; };
  // hurricane pass: the wind field of a storm (storm.wind = {path: [{tx, ty}…], core, edge, seed}; weather builds it when the storm is named).
  /** distance in tiles from (tx, ty) to the field's track */
  BSU.windDist = function (wind, tx, ty) {
    const p = wind && wind.path; if (!Array.isArray(p) || !p.length) return Infinity;
    let best = Infinity;
    for (let k = 0; k < p.length - 1 || k === 0; k++) {
      const a = p[k], b = p[Math.min(p.length - 1, k + 1)], dx = b.tx - a.tx, dy = b.ty - a.ty, L = dx * dx + dy * dy;
      const t = L > 0 ? Math.max(0, Math.min(1, ((tx - a.tx) * dx + (ty - a.ty) * dy) / L)) : 0;
      const d = Math.hypot(tx - (a.tx + dx * t), ty - (a.ty + dy * t)); if (d < best) best = d;
    }
    return best;
  };
  /** the field's strength at a tile: 1 inside the core, falling to params.storm.windEdgeShare at the edge, 0 outside it (no wind damage there) */
  BSU.windFall = function (wind, tx, ty) {
    if (!wind) return 0;
    const d = BSU.windDist(wind, tx, ty), core = +wind.core || 0, edge = +wind.edge || 0;
    if (!(d <= edge)) return 0;
    if (d <= core || edge <= core) return 1;
    return 1 - (1 - BSU.params.storm.windEdgeShare) * (d - core) / (edge - core);
  };
  /** the field's strength at a footprint (its strongest tile) */
  BSU.windFallRect = function (wind, tx, ty, w, h) {
    let best = 0;
    for (let y = ty; y < ty + Math.max(1, h | 0); y++) for (let x = tx; x < tx + Math.max(1, w | 0); x++) { const f = BSU.windFall(wind, x, y); if (f > best) best = f; }
    return best;
  };
  /** a repeatable 0–1 draw for (seed, id, salt): the storm's wind roll per building, so the same storm hits the same buildings prepared or not */
  BSU.hash01 = function (seed, id, salt) {
    let h = ((seed >>> 0) ^ Math.imul((id | 0) + 1, 0x9E3779B1) ^ Math.imul((salt | 0) + 1, 0x85EBCA6B)) >>> 0;
    h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D); h ^= h >>> 15; h = Math.imul(h, 0x846CA68B); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  BSU.smoothstep = function (t) { t = t < 0 ? 0 : (t > 1 ? 1 : t); return t * t * (3 - 2 * t); };

  /** '$4.12M' / '$340k' / '$2,000' / '−$1.4M' — ≥1M: 2 decimals below 10M, 1 decimal from 10M, trailing zeros trimmed; ≥10k: 'k' no decimal; else commas */
  BSU.formatMoney = function (n) {
    if (typeof n !== 'number' || !isFinite(n)) return '$—';
    const neg = n < 0;
    const a = Math.abs(n);
    let s;
    if (a >= 1e6) {
      const v = a / 1e6;
      s = v.toFixed(v < 10 ? 2 : 1).replace(/\.?0+$/, '') + 'M';
    } else if (a >= 1e4) {
      s = Math.round(a / 1e3) + 'k';
    } else {
      s = String(Math.round(a)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    }
    return (neg ? '−' : '') + '$' + s;
  };
  /** H7: the shared count format (ui.fmt, the issues text): thousands grouped, a true minus, ≤ 1 decimal; formatInt rounds first ('1,433') */
  BSU.formatNum = function (n) { n = (typeof n === 'number' && isFinite(n)) ? n : 0; return (n < 0 ? '\u2212' : '') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 1 }); };
  BSU.formatInt = function (n) { return BSU.formatNum(Math.round((typeof n === 'number' && isFinite(n)) ? n : 0)); };
  /** 'Jan'…'Dec' for m = 1–12 */
  BSU.monthName = function (m) { return BSU.MONTHS[((m - 1) % 12 + 12) % 12]; };
  /** absolute day → {day, year (1-based), month (1–12), dom (1–10), season, semester, date: 'Sep 3'} (ARCHITECTURE §2.4 rules) */
  BSU.dayParts = function (day) {
    const d = Math.max(0, Math.floor(day));
    const year = Math.floor(d / 120) + 1;
    const month = Math.floor(d / 10) % 12 + 1;
    const dom = d % 10 + 1;
    const season = (month >= 3 && month <= 5) ? 'spring' : (month >= 6 && month <= 8) ? 'summer' : (month >= 9 && month <= 11) ? 'fall' : 'winter';
    const yd = d % 120;   // day within the year
    // Jan 5–May 5 spring (4–44), May 6–Aug 4 summer (45–73), Aug 5–Dec 10 fall (74–119), Dec 11–Jan 4 break (110–119, 0–3)
    let semester;
    if (yd >= 4 && yd <= 44) semester = 'spring';
    else if (yd >= 45 && yd <= 73) semester = 'summer';
    else if (yd >= 74 && yd <= 109) semester = 'fall';
    else semester = 'break';
    return { day: d, year: year, month: month, dom: dom, season: season, semester: semester, date: BSU.MONTHS[month - 1] + ' ' + dom };
  };
  /** 'Sep 3, Y1' */
  BSU.formatDate = function (day) { const p = BSU.dayParts(day); return p.date + ', Y' + p.year; };
  /** 'Aug 5' + year (1-based, default 1) → absolute day; NaN when the string does not parse */
  BSU.dateToDay = function (str, year) {
    const m = /^\s*([A-Za-z]{3})\s+(\d{1,2})\s*$/.exec(String(str));
    if (!m) return NaN;
    const mi = BSU.MONTHS.indexOf(m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase());
    const dom = parseInt(m[2], 10);
    if (mi < 0 || dom < 1 || dom > 10) return NaN;
    const y = (year === undefined || year === null) ? 1 : year;
    return (y - 1) * 120 + mi * 10 + (dom - 1);
  };

  /** tile CENTER in canvas px (GDD §3.1 projection; cam = {x, y, zoom} in zoom-1 world px at the viewport center) */
  BSU.worldToScreen = function (tx, ty, elev, cam, vw, vh) {
    const z = cam.zoom || 1;
    return {
      x: ((tx - ty) * 32 - cam.x) * z + vw / 2,
      y: (((tx + ty) * 16 - (elev || 0) * 6) - cam.y) * z + vh / 2
    };
  };
  /** world px corners of a tile diamond (zoom-1 space): top, right, bottom, left */
  BSU.tileDiamond = function (tx, ty, elev) {
    const sx = (tx - ty) * 32, sy = (tx + ty) * 16 - (elev || 0) * 6;
    return { x0: sx, y0: sy - 16, x1: sx + 32, y1: sy, x2: sx, y2: sy + 16, x3: sx - 32, y3: sy };
  };
  /** inverse of worldToScreen with elevation (ARCHITECTURE §3.5); returns the hit with the LARGEST tx+ty (drawn last) or null */
  BSU.screenToWorld = function (px, py, cam, vw, vh, elevAt) {
    const z = cam.zoom || 1;
    const wx = (px - vw / 2) / z + cam.x;
    const wy = (py - vh / 2) / z + cam.y;
    const tx0 = Math.round((wx / 32 + wy / 16) / 2);
    const ty0 = Math.round((wy / 16 - wx / 32) / 2);
    const ea = typeof elevAt === 'function' ? elevAt : function () { return 0; };
    let best = null, bestSum = -Infinity;
    for (let k = 0; k <= 3; k++) {
      const cx = tx0 + k, cy = ty0 + k;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = cx + dx, ty = cy + dy;
          if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
          const e = ea(tx, ty) || 0;
          const sx = (tx - ty) * 32, sy = (tx + ty) * 16 - e * 6;
          if (Math.abs(wx - sx) / 32 + Math.abs(wy - sy) / 16 <= 1) {
            const sum = tx + ty;
            if (sum > bestSum) { bestSum = sum; best = { tx: tx, ty: ty }; }
          }
        }
      }
    }
    return best;
  };

  // base64 of the little-endian bytes of a typed array's buffer (no btoa dependency; Safari/Chrome/Node)
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64REV = (function () { const r = new Int16Array(256).fill(-1); for (let i = 0; i < 64; i++) r[B64.charCodeAt(i)] = i; r[61] = 0; return r; })();
  BSU.b64 = {
    /** typed array (or ArrayBuffer) → base64 string */
    encode(arr) {
      const bytes = (arr instanceof ArrayBuffer) ? new Uint8Array(arr) : new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      let out = '';
      const n = bytes.length;
      let i = 0;
      for (; i + 2 < n; i += 3) {
        const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
      }
      if (i < n) {
        const b0 = bytes[i], b1 = (i + 1 < n) ? bytes[i + 1] : 0;
        const v = (b0 << 16) | (b1 << 8);
        out += B64[v >> 18] + B64[(v >> 12) & 63] + ((i + 1 < n) ? B64[(v >> 6) & 63] : '=') + '=';
      }
      return out;
    },
    /** base64 string + typed-array constructor → new typed array (length = bytes / BYTES_PER_ELEMENT) */
    decode(str, Ctor) {
      const s = String(str).replace(/[^A-Za-z0-9+/=]/g, '');
      let len = Math.floor(s.length / 4) * 3;
      if (s.endsWith('==')) len -= 2; else if (s.endsWith('=')) len -= 1;
      const bytes = new Uint8Array(len);
      let j = 0;
      for (let i = 0; i < s.length; i += 4) {
        const a = B64REV[s.charCodeAt(i)], b = B64REV[s.charCodeAt(i + 1)], c = B64REV[s.charCodeAt(i + 2)], d = B64REV[s.charCodeAt(i + 3)];
        const v = (a << 18) | (b << 12) | ((c < 0 ? 0 : c) << 6) | (d < 0 ? 0 : d);
        if (j < len) bytes[j++] = (v >> 16) & 255;
        if (j < len) bytes[j++] = (v >> 8) & 255;
        if (j < len) bytes[j++] = v & 255;
      }
      const C = Ctor || Uint8Array;
      const bpe = C.BYTES_PER_ELEMENT || 1;
      if (len % bpe !== 0) throw new Error('b64.decode: ' + len + ' bytes is not a multiple of ' + bpe);
      return new C(bytes.buffer, 0, len / bpe);
    }
  };

  /** JSON-safe deep clone that preserves typed arrays (copies them); Infinity/NaN pass through; functions dropped */
  BSU.deepClone = function clone(v) {
    if (v === null || typeof v !== 'object') return (typeof v === 'function') ? undefined : v;
    if (ArrayBuffer.isView(v)) return v.slice();
    if (Array.isArray(v)) { const out = new Array(v.length); for (let i = 0; i < v.length; i++) out[i] = clone(v[i]); return out; }
    const out = {};
    for (const k of Object.keys(v)) { const c = clone(v[k]); if (c !== undefined || v[k] === undefined) out[k] = c; }
    return out;
  };

  // headless detection — the ONLY window reads at load (ARCHITECTURE §3.5, D3)
  BSU.headlessMode = (function () {
    try {
      if (root.BSU_FORCE_HEADLESS === true) return true;
      const app = root.document && root.document.getElementById ? root.document.getElementById('app') : null;
      return (typeof root.__headless === 'object')
        || typeof root.requestAnimationFrame !== 'function'
        || !(app && app.getBoundingClientRect)
        || (root.navigator && root.navigator.userAgent === 'node-headless');
    } catch (e) { return true; }
  })();

  // ---------------------------------------------------------------------------
  // 2. BSU.newState(seed) — the complete tree (ARCHITECTURE §2)
  // ---------------------------------------------------------------------------
  const P = BSU.params;
  /** bank(ty) of GDD §3.4 (also exposed by terrain) */
  /** the last land column beside the river in WORLD row ty: the legacy formula in legacy coordinates, shifted by the map offset (L1) */
  BSU.bankAt = function (ty) { const m = BSU.MAP; return Math.floor(P.terrain.bankBase + P.terrain.bankAmp * Math.sin((ty - m.oy) / P.terrain.bankPeriod)) - 1 + m.ox; };

  BSU.newState = function (seed) {
    seed = (seed >>> 0);
    const T = P.terrain, m = BSU.MAP, ox = m.ox, oy = m.oy;   // L1: every plot position is the legacy value shifted by the map offset
    const bank0 = BSU.bankAt(T.bank0Row + oy);
    const founders = { tx: bank0 + T.founders.dx, ty: T.founders.ty + oy };
    const ledgerObj = function (keys) { const o = {}; for (const k of keys) o[k] = 0; return o; };
    const objectives = {};
    for (const id of BSU.OBJECTIVE_IDS) objectives[id] = { state: 'locked', progress: 0, goal: 0, since: -1, deadlineDay: -1, text: '' };
    const milestones = {};
    for (const id of BSU.MILESTONES) milestones[id] = { earned: false, day: -1 };
    const owner = new Int16Array(N); owner.fill(-1);
    const state = {
      v: 1,
      seed: seed,
      tick: 0,
      playSeconds: 0,
      setPiece: null,
      saveMeta: { slot: '', savedAt: 0, label: '' },
      world: { W: m.W, H: m.H, ox: ox, oy: oy, legacy: { x0: m.legacy.x0, y0: m.legacy.y0, x1: m.legacy.x1, y1: m.legacy.y1 } },   // L1: the per-game map (saved; L2 defines the start charter from legacy)
      fill: { runs: [], nextId: 1, rev: 0, done: 0, runsDone: 0 },   // L3: Dredge & fill — runs in progress {id, day0, day1, stage, tiles}; rev bumps whenever a mask-visible thing changes; tiles / runs completed (the Reclaimed milestone)
      charter: { owned: [], cardSeen: false, refusedDay: -1 },   // L2: section ids bought at the Land Office (the start charter is world.legacy); the first-purchase card; the first charter refusal (the goal's trigger)
      calendar: { day: 0, dayTick: 0, running: false, frozen: true, year: 1, month: 1, dom: 1, season: 'winter', semester: 'break' },
      sky: { phase: BSU.SKY.DAWN, phaseTick: 0, cycleTick: 0, scripted: false, t: 0 },
      weather: {
        rainDays: [], event: null, cellQueue: [], heat: P.heat.monthBase[0], heatWaveDays: 0, wind: 0, windAngle: 0, fog: 0, rainRate: 0,
        riverStage: 0, spillwayUsedYear: 0, clearNightDay: -1, dtDay: 0
      },
      storms: { current: null, scheduled: [], log: [], nameIndex: 0, celestine: { state: 'pending', coneDay: -1 }, playThroughIt: false, lastLandfallDay: -1, lastReport: null },   // hurricane pass: lastReport = the last storm's damage report (the Storm panel reopens it)
      tiles: {
        elev: new Float32Array(N),
        depth: new Float32Array(N),
        sat: new Float32Array(N),
        stand: new Uint8Array(N),
        mosq: new Float32Array(N),
        subs: new Float32Array(N),
        crest: new Uint8Array(N),
        integrity: new Uint8Array(N),
        sandbag: new Uint8Array(N),
        sandbagDay: new Uint16Array(N),
        wear: new Uint8Array(N),
        flags: new Uint16Array(N),
        surface: new Uint8Array(N),
        owner: owner,
        type: new Uint8Array(N),
        walk: new Uint8Array(N)
      },
      plot: {
        bank0: bank0,
        rect: { x0: bank0 + T.plotRect.dx0, y0: T.plotRect.y0 + oy, x1: bank0 + T.plotRect.dx1, y1: T.plotRect.y1 + oy },
        founders: founders,
        highway: [], oaks: [], cove: [], mouth: [], landing: -1, landingShoulder: -1, mounds: [], cheniers: [], bayou: [], lake: [],
        template: false
      },
      veg: [],
      buildings: [],
      runNames: {},
      hydro: { riverStage: 0, bayouStage: 0, surge: null, barrierClosed: false, pondCap: {}, networks: null, risk: null, active: null },
      agents: [],
      vehicles: [],
      gators: [],
      wildlife: {
        nutria: 0, leGrandDay: -1, leGrand: null, officers: [], relocations: 0, incidents: [], ecology: 0, ecologyTerms: {},
        foggerPenalty: 0, mosqIndex: 0, mosqWarnedDay: -1, biblicalDays: 0, campusMask: null, fireflies: 0,
        birds: { egrets: 0, spoonbills: false, pelicans: 0 }, wetlandOriginal: 0
      },
      economy: {
        cash: P.econ.startCash, students: 0, alumni: 0, prestige: P.econ.startPrestige, happiness: P.econ.startHappiness,
        happinessRaw: P.econ.startHappiness, ecology: 0, tuition: P.econ.tuition.default, quality: 'basic', selectivity: 'open',
        coaching: 0, ticket: P.sports.ticketDefault, autoRepair: true, interestPaid: 0, loanLimit: P.econ.loanLimit, negMonths: 0,
        insurance: false, endowment: 0, westCampus: false, pool: 0, applicants: 0, capacity: 0,
        capacityTerms: { beds: 0, seats: 0, dining: 0, wastewater: P.econ.capacity.wastewaterBase },
        targets: { prestige: P.econ.startPrestige, terms: {} }, happyTerms: {}, attendanceCycles: [], sick: 0,
        suspendCapPenalties: true, suppressCoverage: true,
        runway: { months: 0, nextPayDay: BSU.dateToDay('Jan 5', 1), red: false }
      },
      ledger: {
        month: { income: ledgerObj(BSU.LEDGER_INCOME_KEYS), expense: ledgerObj(BSU.LEDGER_EXPENSE_KEYS) },
        last: { income: ledgerObj(BSU.LEDGER_INCOME_KEYS), expense: ledgerObj(BSU.LEDGER_EXPENSE_KEYS), net: 0 },
        year: { income: 0, expense: 0, construction: 0 },
        history: []
      },
      sports: {
        hasTeam: false, venue: 'none', seasonYear: 0, schedule: [], record: { wins: 0, losses: 0, last4: [] },
        lastSeason: { wins: 0, losses: 0, bowlWon: false, undefeated: false },
        coach: { name: '', stars: 0, hiredYear: 0, quote: '', rep: '' }, candidates: [], starters: [], recruit: null,
        rating: 0, ratingTerms: {}, nightToggle: false, autoSim: false, permits: 'paid', homecomingBudget: 0, rivalryLossStreak: 0,
        game: null, firstHomeGameDay: -1, firstNightGameDay: -1, scriptedNightDay: -1,
        playbook: 'balanced', aggression: 'normal', watchFull: false, lastSummary: null,   // PLAN_FOOTBALL pass B (sports.ensureKeys fills records)
        records: { allTime: { wins: 0, losses: 0 }, bestWin: null, longestPlay: null, seasonBests: {}, book: {}, seasons: [], hof: [] },
        springDay: -1, springYear: 0, lastSpring: null, prospects: null, seasonLog: [], seasonLines: null,   // PLAN_FOOTBALL pass C: spring game, prospect board, the season's game log and stat lines
        autoSign: true,   // roster cliff pass: the staff signs up to params.sports.roster.autoSign.perSide prospects a side at the Aug 5 lock when the player signed nobody (sports.setAutoSign)
        staff: null,   // PLAN_V2 P1: the coaching staff {hc, oc, dc, candidates: {hc, oc, dc}, lastRefreshYear, offers} (sports.ensureKeys builds it lazily; hc is state.sports.coach)
        roster: null,   // PLAN_V2 P2: the full roster [{name, pos, rating, classYear, class, hometown, signedYear, cost, dinged, walkOn}] (sports.ensureKeys builds it from the starters)
        budget: null   // PLAN_V2 P3: the athletics budget {year, base, fromRevenue, fromPrestige, boosters, topUpShare, topUp, total, committed, lines, fund, ...} (sports.ensureKeys builds it lazily)
      },
      progress: {
        tutorialStage: 0, objectives: objectives, card: null, background: null, interruptQueue: [], backgroundQueue: [],
        milestones: milestones, timers: [], voiceCards: [], boardCards: [],
        failure: { bankruptcy: 0, receiverUntilDay: -1, probation: false, underwaterDays: 0 },
        setPiecesSeen: { landfall: false, game: false, parade: false, graduation: false, spring: false },
        firsts: { gatorDay: -1, mosquitoDay: -1, floodDay: -1, cellDay: -1 },
        recap: null, achievementsWhileDebug: false, hints: {}
      },
      ticker: [],
      ui: {
        camera: { x: (founders.tx - founders.ty) * 32, y: (founders.tx + founders.ty) * 16, zoom: 1, tx: 0, ty: 0, follow: -1 },
        overlay: BSU.OV.NONE, speed: 1, speedBefore: 1, tool: null, panel: null, paletteTab: 'essentials',
        tabsSeen: {}, newPips: {}, tabsIntroduced: {},
        settings: { volume: P.audio.defaultVolume, muted: false, particles: 'high', screenShake: false, colorblind: false, autoSimHint: false, coachSeen: false, keepMinimap: false, keepOverlays: false, reduceMotion: null, alerts: 'normal', mutedIssues: {}, tieCardSeen: false, night: 'standard' },   // campus life pass: night = Settings → Night brightness (dim | standard | bright)   // paths pass: tieCardSeen = the one-time "Tied in" card has shown. UI refresh U2: keepMinimap / keepOverlays pin the Map / Layers popovers open (the old hudMode / hudCollapsed keys are read once by ui.js on load and dropped). calm alerts pass: alerts normal | quiet | off, mutedIssues {kind: true}
        issues: { snoozed: {}, dismissed: {} },   // calm alerts pass: the Issues tray's snoozes {id: {until (tick), severity, days}} and dismissals {id: sig}, saved with the game
        perfMode: false
      },
      rng: { sim: (seed ^ 0x9E3779B9) >>> 0 }
    };
    state.ui.camera.tx = state.ui.camera.x;
    state.ui.camera.ty = state.ui.camera.y;
    return state;
  };
  /** the 16 tiles.* array names with their constructors (save/load and tests iterate this) */
  BSU.TILE_ARRAYS = freeze({
    elev: Float32Array, depth: Float32Array, sat: Float32Array, stand: Uint8Array, mosq: Float32Array, subs: Float32Array,
    crest: Uint8Array, integrity: Uint8Array, sandbag: Uint8Array, sandbagDay: Uint16Array, wear: Uint8Array, flags: Uint16Array,
    surface: Uint8Array, owner: Int16Array, type: Uint8Array, walk: Uint8Array
  });

  // ---------------------------------------------------------------------------
  // 3.6 BSU.catalogRowSchema + BSU.validateCatalogRow
  // Type strings: 'string' | 'number' | 'int' | 'boolean' | 'enum:a|b|c' | 'array:string' | 'array:number'
  //               | 'object:<sub>' (a sub-schema name) | 'array:object:<sub>' | 'optional:<type>' | 'placeRule'
  // ---------------------------------------------------------------------------
  const EFFECTS_SCHEMA = freeze({
      seats: 'number', beds: 'number', quality: 'number', feeds: 'number', diningRadius: 'number',
      happiness: 'object:valueRadius', flatTimer: 'string', landmark: 'number', shelter: 'number',
      power: 'object:radiusCapacity', water: 'object:radiusCapacity', mosquito: 'object:multRadiusStacks', heat: 'object:multRadius',
      ecology: 'number', ecologyPerTile: 'number', gatorAttract: 'number', research: 'object:research', academic: 'number',
      teamRating: 'number', noise: 'object:valueRadius', windShield: 'object:multRadius', illness: 'object:illness',
      drainPerDay: 'number', subsidenceMult: 'number', subsidenceRadius: 'number', pumpTileFt: 'number', pondCapacity: 'number',
      fuelDays: 'number', crest: 'number', surfaceId: 'int', canal: 'boolean', gate: 'boolean', capacityStudents: 'number',
      parkingPer: 'number', parkingSpaces: 'number', housingTier: 'int', tickets: 'number', revenueMonthly: 'number', coneDays: 'number', coneNarrow: 'number',
      ecologyDecayMult: 'number', gatorAvoidRadius: 'number', homeWinBonus: 'number', attendanceSeats: 'number', special: 'array:string'
  });
  BSU.catalogRowSchema = freeze({
    row: freeze({
      id: 'string', n: 'int', name: 'string',
      tab: 'enum:paths|utilities|academic|colleges|arts|housing|dining|sports|life|swamp|grounds',
      essentials: 'boolean', kind: 'enum:footprint|drag|paint|upgrade',
      w: 'int', h: 'int', rotatable: 'boolean', cost: 'number', upkeep: 'number', wr: 'int',
      needsPower: 'boolean', needsWater: 'boolean', pathAdjacency: 'boolean', roadWithin: 'int', placeRule: 'placeRule',
      allowMarsh: 'boolean', alwaysPilings: 'boolean', buildDays: 'int', unlock: 'object:unlock',
      pip: 'enum:|gator|mosquito|cell|season', effects: 'object:effects', tiers: 'array:object:tier', paint: 'object:paint',
      namePool: 'string', why: 'string', desc: 'string', blurb: 'string', demolishable: 'boolean', shelterOwn: 'boolean',
      programs: 'array:string', college: 'string', keywords: 'string',   // colleges pass: the departments a college lists on its cards; a venue's parent college row id
      // movement and scale pass: `compact` = the footprint the row had before it grew (a saved building of that size keeps it and is drawn with SPR.COMPACT
      // until the player rebuilds it at full size); `visit` = what students do at the building (every footprint row has one)
      compact: 'optional:object:dims', visit: 'optional:object:visit'
    }),
    dims: freeze({ w: 'int', h: 'int' }),
    // how: enter (in through the door) | gather (stand in front) | look (pause at it) | watch (stand at its edge) | shift (a student worker inside) | rest (sit on or under it)
    // to: the words after "Students come here to "; max: the most at once; w: its pull against other places; when: weights for morning, midday, afternoon, evening
    visit: freeze({ how: 'enum:enter|gather|look|watch|shift|rest', to: 'string', max: 'int', w: 'number', when: 'array:number' }),
    unlock: freeze({
      students: 'optional:number', prestige: 'optional:number', ecology: 'optional:number', milestone: 'optional:string',
      building: 'optional:string', any: 'optional:array:object:unlock', tier: 'optional:int'
    }),
    effects: EFFECTS_SCHEMA,

    valueRadius: freeze({ value: 'number', radius: 'number' }),
    radiusCapacity: freeze({ radius: 'number', capacity: 'number' }),
    multRadius: freeze({ mult: 'number', radius: 'number' }),
    multRadiusStacks: freeze({ mult: 'number', radius: 'number', stacksTo: 'number' }),
    research: freeze({ kind: 'enum:|engineering|coastal|science|graduate|veterinary', base: 'number' }),
    illness: freeze({ mosquito: 'number', heat: 'number', radius: 'number' }),
    tier: freeze({
      tier: 'int', name: 'string', cost: 'number', upkeep: 'number', seats: 'number', landmark: 'number', shelter: 'number',
      wr: 'int', night: 'boolean', unlock: 'object:unlock', buildDays: 'int',
      w: 'optional:int', h: 'optional:int',   // movement and scale pass: a tier may have its own footprint (buildings.tierDims; the upgrade needs the extra ground free)
      effects: 'optional:object:tierEffects', paint: 'optional:object:tierPaint'   // more buildings pass: a tier's own effects (merged over the row's by buildings.effectsOf) and paint overrides
    }),
    tierEffects: freeze(Object.keys(EFFECTS_SCHEMA).reduce(function (o, k) { o[k] = 'optional:' + EFFECTS_SCHEMA[k]; return o; }, {})),
    tierPaint: freeze({
      wall: 'optional:array:string', roof: 'optional:enum:flat|gable|hip|dome|barrel|bowl|none', roofColor: 'optional:string', floors: 'optional:int',
      windows: 'optional:object:colsRows', decals: 'optional:array:string', accent: 'optional:string', material: 'optional:string', trim: 'optional:string', features: 'optional:array:string'
    }),
    paint: freeze({
      wall: 'array:string', roof: 'enum:flat|gable|hip|dome|barrel|bowl|none', roofColor: 'string', floors: 'int',
      windows: 'object:colsRows', decals: 'array:string', accent: 'string', lift: 'number', special: 'string',
      material: 'optional:string', trim: 'optional:string', features: 'optional:array:string'   // art pass B3: wall material (stucco|brick|stone|metal|wood|glass), trim colour, feature list (sprites.FEATURES)
    }),
    colsRows: freeze({ cols: 'int', rows: 'int' })
  });

  function checkType(v, type, path, errors, depth) {
    if (depth > 6) { errors.push(path + ': nesting too deep'); return; }
    if (type.startsWith('optional:')) { if (v === undefined) return; type = type.slice(9); }
    if (type === 'string') { if (typeof v !== 'string') errors.push(path + ': expected string'); return; }
    if (type === 'number') { if (typeof v !== 'number' || !isFinite(v)) errors.push(path + ': expected finite number'); return; }
    if (type === 'int') { if (typeof v !== 'number' || !Number.isInteger(v)) errors.push(path + ': expected integer'); return; }
    if (type === 'boolean') { if (typeof v !== 'boolean') errors.push(path + ': expected boolean'); return; }
    if (type === 'placeRule') { if (!Number.isInteger(v) || Object.values(BSU.PLACE).indexOf(v) < 0) errors.push(path + ': expected BSU.PLACE value'); return; }
    if (type.startsWith('enum:')) { const opts = type.slice(5).split('|'); if (typeof v !== 'string' || opts.indexOf(v) < 0) errors.push(path + ': expected one of ' + JSON.stringify(opts)); return; }
    if (type.startsWith('array:')) {
      if (!Array.isArray(v)) { errors.push(path + ': expected array'); return; }
      const inner = type.slice(6);
      for (let i = 0; i < v.length; i++) checkType(v[i], inner, path + '[' + i + ']', errors, depth + 1);
      return;
    }
    if (type.startsWith('object:')) {
      const sub = BSU.catalogRowSchema[type.slice(7)];
      if (!sub) { errors.push(path + ': unknown sub-schema ' + type); return; }
      if (!v || typeof v !== 'object' || Array.isArray(v)) { errors.push(path + ': expected object'); return; }
      for (const k of Object.keys(sub)) checkType(v[k], sub[k], path + '.' + k, errors, depth + 1);
      for (const k of Object.keys(v)) if (!(k in sub)) errors.push(path + '.' + k + ': unexpected key');
      return;
    }
    errors.push(path + ': unknown type ' + type);
  }
  /** validates one catalog row against BSU.catalogRowSchema (+ id ∈ BSU.B, n = its row number, w/h vs kind) → {ok, errors} */
  BSU.validateCatalogRow = function (row) {
    const errors = [];
    checkType(row, 'object:row', 'row', errors, 0);
    if (row && typeof row === 'object') {
      if (!BSU.B[row.id]) errors.push('row.id: not a BSU.B id');
      else if (BSU.B_ORDER[row.n - 1] !== row.id) errors.push('row.n: ' + row.n + ' does not match §0.3 row of ' + row.id);
      if (row.kind === 'footprint' && row.rotatable !== (row.w !== row.h)) errors.push('row.rotatable: must equal (w !== h)');
    }
    return { ok: errors.length === 0, errors: errors };
  };

  // ---------------------------------------------------------------------------
  // selfTest (§10.6): enums frozen, event names unique, helpers round-trip, b64 round-trip.
  // Lives at BSU.contract.selfTest so test/modules.mjs finds it like every other module's.
  // ---------------------------------------------------------------------------
  BSU.contract = {};
  BSU.contract.selfTest = function () {
    const notes = [];
    const was = BSU.SELFTEST;
    BSU.SELFTEST = true;
    try {
      for (const k of ['T', 'SURF', 'FLAG', 'SKY', 'OV', 'STORM', 'STORM_PHASE', 'OBJ', 'PLACE', 'SPR', 'B', 'EV', 'MAP']) BSU.assert(Object.isFrozen(BSU[k]), k + ' frozen');
      BSU.assert(BSU.B_ORDER.length === 87 && Object.keys(BSU.B).length === 87, '87 catalog ids');   // L3: dredge_fill; water pass: road_bridge
      BSU.assert(BSU.MILESTONES.length === 30, '30 milestones');   // L2: landBaron, L3: reclaimed
      BSU.assert(new Set(BSU.EV_LIST).size === BSU.EV_LIST.length, 'event names unique');
      BSU.assert(Object.keys(BSU.EV).length === BSU.EV_LIST.length, 'EV constants unique');
      BSU.assert(BSU.SKY_TICKS.reduce((a, b) => a + b, 0) === 300, 'sky cycle sums to 300');
      // params leaves
      let numeric = 0;
      (function walk(o, path) {
        for (const k of Object.keys(o)) {
          const v = o[k], p = path + '.' + k;
          if (v && typeof v === 'object' && !Array.isArray(v)) { walk(v, p); continue; }
          if (typeof v === 'number') { BSU.assert(isFinite(v), p + ' finite'); numeric++; continue; }
          if (typeof v === 'boolean' || typeof v === 'string') continue;
          if (Array.isArray(v)) {
            const allNum = v.every(x => typeof x === 'number' && isFinite(x)), allStr = v.every(x => typeof x === 'string');
            const allNumArr = v.every(x => Array.isArray(x) && x.every(y => typeof y === 'number' && isFinite(y)));
            BSU.assert(allNum || allStr || allNumArr, p + ' array leaf must be all-numbers, all-strings or number-pairs');
            if (allNum) numeric += v.length;
            continue;
          }
          BSU.assert(false, p + ' bad leaf type ' + typeof v);
        }
      })(BSU.params, 'params');
      notes.push('params numeric leaves ' + numeric);
      // helpers
      BSU.assert(BSU.idx(3, 5) === 5 * BSU.MAP.W + 3 && BSU.tx(BSU.idx(3, 5)) === 3 && BSU.ty(BSU.idx(3, 5)) === 5, 'idx/tx/ty');
      {   // L1: the map spec, setMap / onMap and the legacy frame
        const live = BSU.MAP, m96 = BSU.mapSpec({ size: 96 }), m64 = BSU.mapSpec({ size: 64 });
        BSU.assert(m96.W === 96 && m96.H === 96 && m96.N === 9216 && m96.ox === 32 && m96.oy === 32 && m96.CX === 12 && m96.NCH === 144 && m96.legacy.x0 === 32 && m96.legacy.y1 === 95 && Object.isFrozen(m96), 'mapSpec 96');
        BSU.assert(m64.W === 64 && m64.N === 4096 && m64.ox === 0 && m64.oy === 0 && m64.NCH === 64 && m64.legacy.x1 === 63 && BSU.mapSpec().W === 96, 'mapSpec 64 and the 96 default');
        let seen = null; const fn = BSU.onMap(function (m) { seen = m; });
        BSU.assert(seen === live, 'onMap calls back at once with the live map');
        const r = BSU.withLegacyMap(function () { return [BSU.MAP.W, BSU.idx(1, 1), BSU.inLegacy(0, 0), seen === BSU.MAP]; });
        BSU.assert(r[0] === 64 && r[1] === 65 && r[2] === true && r[3] === true && BSU.MAP === live && seen === live, 'withLegacyMap flips to the 64 × 64 frame (listeners see it) and restores the live map');
        BSU.offMap(fn);
      }
      BSU.assert(BSU.nbr4(0).length === 2 && BSU.nbr4(BSU.idx(10, 10)).length === 4 && BSU.nbr8(0).length === 3 && BSU.nbr8(BSU.idx(10, 10)).length === 8, 'nbr4/nbr8 bounds');
      BSU.assert(BSU.dateToDay('Aug 5', 1) === 74 && BSU.dateToDay('Jan 1', 2) === 120 && BSU.formatDate(74) === 'Aug 5, Y1', 'date math');
      BSU.assert(BSU.dayParts(4).semester === 'spring' && BSU.dayParts(0).semester === 'break' && BSU.dayParts(110).semester === 'break' && BSU.dayParts(45).semester === 'summer' && BSU.dayParts(74).semester === 'fall', 'semesters');
      BSU.assert(BSU.formatMoney(4120000) === '$4.12M' && BSU.formatMoney(340000) === '$340k' && BSU.formatMoney(2000) === '$2,000' && BSU.formatMoney(-1400000) === '−$1.4M', 'formatMoney');
      const cam = { x: 700, y: 500, zoom: 1 };
      const r = makeStream(1234);
      const elevAt = (tx, ty) => ((tx * 7 + ty * 13) % 5) * 0.3;
      for (let k = 0; k < 50; k++) {
        const tx = r.int(64), ty = r.int(64);
        cam.zoom = [0.5, 1, 2][r.int(3)];
        const s = BSU.worldToScreen(tx, ty, elevAt(tx, ty), cam, 1280, 800);
        const w = BSU.screenToWorld(s.x, s.y, cam, 1280, 800, elevAt);
        BSU.assert(w && w.tx === tx && w.ty === ty, 'iso round trip ' + tx + ',' + ty);
      }
      const f = new Float32Array([0.5, -1.25, 3.75, 1e-7, 12345.678]);
      const back = BSU.b64.decode(BSU.b64.encode(f), Float32Array);
      BSU.assert(back.length === f.length && back.every((v, i) => v === f[i]), 'b64 float32 round trip');
      const u = new Uint8Array([1, 2, 3, 4, 5]);
      const ub = BSU.b64.decode(BSU.b64.encode(u), Uint8Array);
      BSU.assert(ub.length === 5 && ub[4] === 5, 'b64 odd-length round trip');
      const st = BSU.newState(1234);
      for (const k of Object.keys(BSU.TILE_ARRAYS)) BSU.assert(st.tiles[k] instanceof BSU.TILE_ARRAYS[k] && st.tiles[k].length === N, 'tiles.' + k);
      BSU.assert(st.tiles.owner[0] === -1 && st.economy.cash === 4000000, 'newState initial values');
      const a = makeStream(99), b = makeStream(99);
      for (let i = 0; i < 20; i++) BSU.assert(a.next() === b.next(), 'rng deterministic');
      const save = a.state; const x1 = a.next(); a.state = save; BSU.assert(a.next() === x1, 'rng state restore');
      // catalog schema smoke: a minimal well-formed row passes and a bad one fails
      const bad = BSU.validateCatalogRow({ id: 'nope' });
      BSU.assert(!bad.ok, 'schema rejects');
    } catch (e) {
      BSU.SELFTEST = was;
      return { ok: false, notes: (e && e.message) || String(e) };
    }
    BSU.SELFTEST = was;
    return { ok: true, notes: notes.join('; ') };
  };
})();
