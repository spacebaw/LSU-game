'use strict';
// ============================================================================
// BAYOU STATE — data.js (module 1; immutable tables)
// Owner: nothing at runtime. Assigns BSU.data: the 43-row building catalog (+ row 44 'bridge', bridge pass; rows 45 'bunkhouse' and 46 'suites', housing tiers pass P7; row 47 'dredge_fill', L3; row 48 'road_bridge', water pass),
// tabs, decals, name pools, students/coaches/gators/storms, opponents and the
// schedule, the calendar, the 62 ticker lines, objectives, milestones, Student
// Voice and Board cards, failure cards, the tutorial script, overlays, the key
// map and the rain kinds. Deep-frozen after definition. No init/reset/tick.
// Implements: ARCHITECTURE.md §4 (all); GDD §0.3, §4, §5.9, §6.2, §7.1, §8,
// §9.2, §10.1–§10.7, §11.2, §11.8, §14 (transcribed verbatim).
// Zero DOM / timer / audio access at definition time. Reads only BSU.
//
// Decisions recorded here (see docs/INTEGRATION_NOTES.md '## data.js'):
//  - tab assignment: rows 1–3 paths; 4–7 utilities; 8–12 academic; 13–15
//    housing; 16–17 dining; 18–19 sports; 20–24 life; 25–35 + 41, 42 swamp;
//    36–40 + 43 grounds. founders_hall is in no tab (Objective 1 places it).
//  - unused effect keys are 0 / false / '' / [] / {…:0} exactly as ARCH §4.1
//    says; consumers gate on `radius > 0` (mult 0 is "unused", not "×0").
//  - allowMarsh is true for every row except `road` (GDD: "not on Marsh").
//  - surge_barrier keeps its §0.3 WR 5 although it is a drag row (it produces
//    a Building struct and takes wind damage); other drag rows are 0 except
//    boardwalk (2, flavor).
//  - keys: one entry per {key, ctrl, shift} triple (ui.selfTest checks this);
//    the toast-capture layer (Y/N/Enter/Esc) and the held pan keys (WASD +
//    arrows) that would collide with `n` (Season) and `w` (Water overlay) are
//    in data.toastKeys / data.panKeys; the arrows and a/s/d are also in keys.
// ============================================================================
(function () {
  const root = (typeof window !== 'undefined') ? window : globalThis;
  const BSU = root.BSU;
  const PLACE = BSU.PLACE, SURF = BSU.SURF, OV = BSU.OV, OBJ = BSU.OBJ;

  // ---------------------------------------------------------------------------
  // Row builders: every schema key present on every row (ARCH §3.6, §4.1)
  // ---------------------------------------------------------------------------
  /** Effects with every key of BSU.catalogRowSchema.effects, defaults = unused. */
  function E(o) {
    const e = {
      seats: 0, beds: 0, quality: 0, feeds: 0, diningRadius: 0,
      happiness: { value: 0, radius: 0 }, flatTimer: '', landmark: 0, shelter: 0,
      power: { radius: 0, capacity: 0 }, water: { radius: 0, capacity: 0 },
      mosquito: { mult: 0, radius: 0, stacksTo: 0 }, heat: { mult: 0, radius: 0 },
      ecology: 0, ecologyPerTile: 0, gatorAttract: 0, research: { kind: '', base: 0 }, academic: 0,
      teamRating: 0, noise: { value: 0, radius: 0 }, windShield: { mult: 0, radius: 0 },
      illness: { mosquito: 0, heat: 0, radius: 0 }, drainPerDay: 0, subsidenceMult: 0, subsidenceRadius: 0,
      pumpTileFt: 0, pondCapacity: 0, fuelDays: 0, crest: 0, surfaceId: 0, canal: false, gate: false,
      capacityStudents: 0, parkingPer: 0, parkingSpaces: 0, housingTier: 0, tickets: 0, revenueMonthly: 0, coneDays: 0, coneNarrow: 0,
      ecologyDecayMult: 0, gatorAvoidRadius: 0, homeWinBonus: 0, attendanceSeats: 0, special: []
    };
    if (o) for (const k of Object.keys(o)) e[k] = o[k];
    return e;
  }
  // GDD §4 house style: cream/tan stucco, terracotta hip roof, arcade decal, gold accent.
  const CREAM = '#F5ECD7', TAN = '#E8D9B5', TERRACOTTA = '#B5533C', GOLD = '#FDD023', PURPLE = '#461D7C';
  const HOUSE_WALL = [CREAM, TAN];
  /** Paint descriptor with every key of BSU.catalogRowSchema.paint. */
  function P(o) {
    const p = {
      wall: HOUSE_WALL, roof: 'hip', roofColor: TERRACOTTA, floors: 1, windows: { cols: 0, rows: 0 },
      decals: ['arcade'], accent: GOLD, lift: 0, special: '', material: 'stucco', trim: '', features: []   // B3: material, trim, features (sprites.FEATURES)
    };
    if (o) for (const k of Object.keys(o)) p[k] = o[k];
    return p;
  }
  /** A non-building paint (drag tools, lawns, trees): no roof, no windows, no arcade. */
  function flat(wall, decals, special) {
    return P({ wall: wall, roof: 'none', roofColor: '', floors: 0, decals: decals || [], special: special || '' });
  }
  const NEW_ROWS = BSU.B_ORDER.slice(48, 71);   // colleges and venues pass: rows 49-71 (15 colleges, then 8 venues)
  const NEEDS_POWER = {
    water_tower: 1, wastewater: 1, founders_hall: 1, lecture_hall: 1, library: 1, engineering: 1, coastal_institute: 1,
    dorm: 1, res_tower: 1, greek_house: 1, bunkhouse: 1, suites: 1, dining_hall: 1, poboy: 1, stadium: 1, union: 1, rec_center: 1, health_center: 1,
    bell_tower: 1, tiger_habitat: 1, surge_barrier: 1, marsh_restoration: 1,
    pump: 1   // decision: the Pump "needs ⚡ (stops in blackout)"; one coverage rule for buildings
  };
  for (const id of NEW_ROWS) NEEDS_POWER[id] = 1;
  for (const id of ['campus_store', 'arena', 'golf_course', 'recycling', 'bus_depot']) NEEDS_POWER[id] = 1;   // more buildings pass: the cistern, the depot's water, the decorations and the Parade Ground need none
  const NEEDS_WATER = {
    founders_hall: 1, lecture_hall: 1, library: 1, engineering: 1, coastal_institute: 1, dorm: 1, res_tower: 1,
    greek_house: 1, bunkhouse: 1, suites: 1, dining_hall: 1, stadium: 1, union: 1, rec_center: 1, health_center: 1, tiger_habitat: 1
  };
  for (const id of NEW_ROWS) NEEDS_WATER[id] = 1;
  for (const id of ['campus_store', 'arena', 'golf_course']) NEEDS_WATER[id] = 1;
  const NEW_TAB = { campus_store: 'life', bus_depot: 'life', arena: 'sports', golf_course: 'sports', recycling: 'utilities', cistern: 'utilities',
    tiger_statue: 'grounds', locomotive: 'grounds', trainer_jet: 'grounds', parade: 'grounds', sculpt_still: 'grounds', sculpt_mudbug: 'grounds', sculpt_spire: 'grounds', sculpt_muse: 'grounds', sculpt_ribbons: 'grounds', sculpt_ring: 'grounds',   // more buildings pass: rows 72-81
    concert_hall: 'arts', theatre: 'arts', band_hall: 'arts', art_gallery: 'arts', vet_hospital: 'arts', nat_museum: 'arts', computer_lab: 'arts', ag_greenhouses: 'arts' };   // every other new college is in 'colleges'
  const PATH_ADJ_ROWS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 28, 32, 34, 39, 40, 42, 43, 45, 46].concat(NEW_ROWS.map(function (id, i) { return 49 + i; })).concat([72, 73, 74, 75, 77]);   // 72-77: the store, arena, golf course, recycling center and bus depot want a path; the cistern and the decorations do not   // 45, 46 = bunkhouse, suites (P7)
  const ESSENTIALS = { path: 1, dorm: 1, dining_hall: 1, lecture_hall: 1, poboy: 1, quad: 1, live_oak: 1 };
  const NOT_DEMOLISHABLE = { founders_hall: 1, library: 1, res_tower: 1, stadium: 1, bell_tower: 1, tiger_habitat: 1, rookery: 1, surge_barrier: 1, marsh_restoration: 1 };
  const TAB_OF_ROW = function (n) {
    if (n <= 3 || n === 44 || n === 48) return 'paths';   // 44 = Pedestrian Bridge (bridge pass): after the boardwalk; 48 = Road Bridge (water pass): after the road
    if (n <= 7) return 'utilities';
    if (n <= 12) return 'academic';
    if (n <= 15 || n === 45 || n === 46) return 'housing';   // 45 / 46 = Bayou Bunkhouse / Magnolia Suites (P7), ordered in the tab below
    if (n <= 17) return 'dining';
    if (n <= 19) return 'sports';
    if (n <= 24) return 'life';
    if (n >= 49) return NEW_TAB[BSU.B_ORDER[n - 1]] || 'colleges';   // colleges pass: rows 49-71
    if (n <= 35 || n === 41 || n === 42 || n === 47) return 'swamp';   // 47 = Dredge & fill (L3), placed right after the canal below
    return 'grounds';
  };

  /** One plain line per row: what it does (the build menu's first line; GDD §11.2 "say it in one breath"). */
  const BLURB = {
    path: 'A gravel walkway. Every building needs one on its edge.',
    road: 'A paved road for buses and parades; on pilings over marsh; bridges 3 water tiles (wider: Road Bridge).',
    road_bridge: 'A road on concrete piers across the bayou: up to 8 water tiles, Campus Road at both ends.',
    boardwalk: 'A raised walk over marsh and water that leaves the wetland alone.',
    bridge: 'A high pedestrian span over the bayou: six feet of clearance, passable through a Cat 3 surge.',
    substation: 'Powers up to 40 buildings within 10 tiles.',
    water_tower: 'Water for 50 buildings within 12 tiles. Needs power itself.',
    generator: 'Three days of backup power for everything within 6 tiles.',
    wastewater: 'Sewage for 6,000 students. Needs a road within 4 and water nearby.',
    founders_hall: '300 seats, shelter for 300, and the root of every path on campus.',
    lecture_hall: '400 lecture seats.',
    library: 'Academic +20, landmark +4, +4 happiness within 10 tiles; shelters 800.',
    engineering: '500 seats, academic +20, $12k/mo research grants; swamp works cost 15% less.',
    coastal_institute: '150 seats, academic +20, coastal research, and a 9-day storm cone.',
    dorm: '300 beds for first-years.',
    res_tower: '900 beds on one 3×3 footprint; landmark +2.',
    greek_house: '80 beds, +3 happiness within 6 tiles, and a tailgate scene.',
    bunkhouse: '360 cheap beds in tin-roof rows: no room fee, shared baths, −1 happiness within 4.',
    suites: '240 premium beds, 60 parking spaces, +3 happiness within 6; room fees $400 a bed.',
    dining_hall: 'Feeds 1,200 within 10 tiles; +3 happiness nearby. Up to 10 dishes: cheap feeds more, fancy draws more.',
    poboy: 'Feeds 200 on the walk to class; +2 happiness within 5; earns $2k/mo. Three-dish menu.',
    practice_field: 'Fields a football team (rating +5). Upgrade to Bayou Field for 6,000 seats and home games.',
    stadium: '15,000 seats and ticket money. Grows to 45,000 under the lights, then 80,000.',
    union: '+8 happiness within 12 tiles, feeds 400, hosts the Crawfish Boil; shelters 2,000.',
    rec_center: '+6 happiness within 10 tiles; a pool that halves the heat penalty nearby.',
    health_center: 'Mosquito illness −60% and heat illness −50% within 12 tiles.',
    quad: '+2 happiness within 6 tiles and a free Live Oak. No path needed.',
    parking: 'Parks 600 students’ cars; +$4k/mo in tickets. Needs a road within 4.',
    levee: 'A 6-foot earthen wall against rising water: close it into a ring. Walkable.',
    floodwall: 'A 12-foot concrete wall. Nutria-proof; −1 happiness within 3.',
    canal: 'A ditch that carries rain off low ground to the bayou; its end digs itself on to water.',
    pump: 'Pumps 15 tile-ft a day out of its canal network. Needs power.',
    pond: 'Holds 20 tile-ft of runoff; once stocked, mosquitoes −80% within 4.',
    pilings: 'Lifts one building 3 ft above the flood line (+40% of its cost).',
    gator_fence: 'A low cypress rail along the bank: gators keep to their side, students step over. Pure scenery.',   // calm pass: ambient
    abatement: 'A fogger truck: mosquitoes −70% along paths within 8. Costs ecology.',
    bat_house: 'Bats and martins: mosquitoes −30% within 4 (stacks to −60%); +0.5 ecology.',
    wildlife_post: 'Nutria burrowing −80% within 14, debris cleared, Cajun Navy, +3 ecology; the officer walks stray gators home.',   // calm pass
    preserve: 'Protects a tile as wetland: +0.5 ecology, slows the surge; gators like to lounge here.',   // calm pass
    live_oak: '+1 happiness within 4; shade cuts heat −30%; wind damage −30% within 2.',
    cypress: 'Roots drink 0.05 ft of water a day and halve sinking next door; +0.5 ecology.',
    azalea: '+1 happiness within 3; +1 more while it blooms in March.',
    bell_tower: 'Landmark +10 and +3 happiness campus-wide; bells at midday and dusk.',
    tiger_habitat: 'Landmark +8, +5 happiness within 15, home win +5%; the gators give Roux a wide berth.',
    surge_barrier: 'A gate that closes the bayou when the stage passes 2 ft. Needs 2 powered Pumps.',
    marsh_restoration: 'Turns 10–40 tiles back into marsh over 30 days; up to +15 ecology.',
    dredge_fill: 'Terraform: raise marsh into dry buildable ground in ten days at $40k a tile. Ecology pays.',   // L3
    rookery: 'Landmark +6, +2 happiness within 8, and spoonbills every dawn.',
    // colleges and venues pass
    univ_college: '300 seats and +3 happiness within 8 tiles for first-years who are still deciding.',
    online_center: '$20k a month in tuition with no beds, no parking and no dining.',
    business_college: '350 seats and $14k a month in consulting income.',
    education_college: '300 seats; heat penalty ×0.7 within 8 tiles; five programs.',
    humanities_college: '600 seats, landmark +1 and 23 programs: the most of any college.',
    masscomm_school: '250 seats, landmark +2 and +2 happiness campus-wide within 12.',
    art_college: '300 seats and +3 happiness within 8 tiles; opens the Art Studios & Gallery.',
    music_college: '250 seats, landmark +1, +4 happiness within 10; opens three arts venues.',
    ag_college: '300 seats, feeds 400, $8k a month in farm sales; opens the Ag Greenhouses.',
    science_college: '450 seats and $10k a month in research; opens the Natural Science Museum.',
    honors_college: '150 seats and landmark +3: prestige in a small footprint.',
    grad_school: '200 seats and $9k a month in graduate research.',
    rotc_armory: 'Shelters 1,500 in a storm; +2 happiness within 6; three service programs.',
    law_center: '250 seats and landmark +4: the surest prestige on the list.',
    vet_school: '300 seats, landmark +2, $8k a month in research; opens the Teaching Hospital.',
    concert_hall: 'Landmark +2, +6 happiness within 12 and $6k a month in tickets.',
    theatre: '+4 happiness within 9 and $3k a month at the box office.',
    band_hall: '+3 happiness within 10: the game-day spirit.',
    art_gallery: '+3 happiness within 7 and $2k a month in gallery sales.',
    vet_hospital: 'Landmark +1, +3 happiness within 8 and $14k a month in clinic fees.',
    nat_museum: 'Landmark +3, +3 happiness within 10 and $4k a month in admissions.',
    computer_lab: '300 more seats in a 2×2 footprint.',
    ag_greenhouses: '+2 happiness within 5 and $5k a month in plant sales.',
    // more buildings and upgrades pass
    campus_store: '$7k a month in apparel and merchandise and +2 happiness within 6.',
    arena: 'Landmark +5, +5 happiness within 12, shelters 3,000 and $14k a month in events.',
    golf_course: 'A 10×8 course: landmark +6, +3 happiness within 10, $18k a month; costs ecology.',
    recycling: 'Ecology +3 and $4k a month from sorted aluminum and paper.',
    cistern: 'Rain water for 14 buildings within 6 tiles; no power needed.',
    bus_depot: '+3 happiness within 16 tiles; adds two buses to every game-day fleet. Needs a road within 3.',
    tiger_statue: 'Landmark +1 and +1 happiness within 5: the selfie spot.',
    locomotive: 'A retired steam engine on a short track: landmark +1.',
    trainer_jet: 'A retired trainer jet on a pole: landmark +1.',
    sculpt_still: 'Minimalist: one white monolith with a gold line. Landmark +1, +1 happiness within 5.',
    sculpt_mudbug: 'Playful: a giant red crawfish in a Mardi Gras crown. Landmark +1, +2 happiness within 6.',
    sculpt_spire: 'Gothic: a pinnacled stone spire with a gargoyle. Landmark +1, +1 happiness within 5.',
    sculpt_muse: 'Classical: a marble figure with a lyre on a fluted pedestal. Landmark +1, +1 happiness within 5.',
    sculpt_ribbons: 'Abstract: three interlocking steel ribbons. Landmark +1, +2 happiness within 6.',
    sculpt_ring: 'Contemporary: a polished ring around a golden sphere. Landmark +1, +2 happiness within 6.',
    parade: 'A drill lawn you drag out as a block: +3 happiness within 8, more beside an ROTC Armory.'
  };

  // movement and scale pass (S6): what students do at each building, on the row as `visit` {how, to, max, w, when}. Columns here: how, the words after
  // "Students come here to ", the most at once, the pull against other places, the hours (a key of WHEN: morning, midday, afternoon, evening weights).
  const WHEN = { d: [1, 1, 1, 1], c: [2, 2, 1, 0.3], e: [0.4, 1, 1.5, 2.5], m: [0.6, 2, 1.5, 0.6], a: [0.6, 1, 2, 1.5], s: [1.5, 1, 1, 0.3] };
  const SHIFT = 'on a maintenance shift', CLS = 'go to class', LOOKS = 'stop and look at ';
  const VISIT = {
    substation: ['shift', 'check the switchgear ' + SHIFT, 1, 0.5, 's'], water_tower: ['shift', 'read the gauges ' + SHIFT, 1, 0.5, 's'],
    generator: ['shift', 'top up the fuel ' + SHIFT, 1, 0.4, 's'], wastewater: ['shift', 'take samples for a lab class, or work a plant shift', 2, 0.5, 's'],
    pump: ['shift', 'keep the pumps running ' + SHIFT, 1, 0.5, 's'], abatement: ['shift', 'load the fogger on a work shift', 1, 0.4, 's'],
    recycling: ['shift', 'drop off recycling, or work a sorting shift', 2, 0.6, 's'], cistern: ['look', 'read the level for a class project', 2, 0.4, 'm'],
    pond: ['look', 'watch the turtles from the bank', 4, 0.6, 'a'], bat_house: ['look', 'watch the bats come out at dusk', 4, 0.5, 'e'],
    wildlife_post: ['enter', 'report a gator, or ask the officer about one', 2, 0.5, 'd'], bus_depot: ['gather', 'wait for the bus', 8, 0.9, 'a'],
    parking: ['gather', 'walk in from their cars', 5, 0.6, 'c'],
    founders_hall: ['enter', CLS + ' and see the registrar', 30, 1.2, 'c'], lecture_hall: ['enter', CLS, 30, 1, 'c'], library: ['enter', 'study, late into the night', 30, 1, 'e'],
    engineering: ['enter', CLS + ' and work in the labs', 30, 1, 'c'], coastal_institute: ['enter', CLS + ' and study the marsh', 24, 1, 'c'],
    univ_college: ['enter', CLS + ' and meet an advisor', 24, 1, 'c'], online_center: ['enter', 'record lectures and sit proctored exams', 12, 1, 'c'],
    business_college: ['enter', CLS, 30, 1, 'c'], education_college: ['enter', CLS, 24, 1, 'c'], masscomm_school: ['enter', CLS + ' and put out the paper', 24, 1, 'c'],
    humanities_college: ['enter', CLS, 30, 1, 'c'], art_college: ['enter', CLS + ' and work in the studios', 24, 1, 'c'], music_college: ['enter', CLS + ' and practise', 24, 1, 'c'],
    ag_college: ['enter', CLS, 30, 1, 'c'], science_college: ['enter', CLS + ' and work in the labs', 30, 1, 'c'], honors_college: ['enter', 'go to a seminar', 16, 1, 'c'],
    grad_school: ['enter', 'teach, research and defend a thesis', 20, 1, 'c'], rotc_armory: ['enter', 'drill, and ' + CLS, 16, 1, 'c'], law_center: ['enter', CLS + ' and argue moot court', 24, 1, 'c'],
    vet_school: ['enter', CLS + ' and work in the clinic', 24, 1, 'c'], computer_lab: ['enter', 'print, code and finish a paper', 12, 1, 'a'],
    concert_hall: ['enter', 'hear a concert', 24, 1, 'e'], theatre: ['enter', 'see a play', 20, 1, 'e'], band_hall: ['enter', 'rehearse with the band', 16, 1, 'a'],
    art_gallery: ['enter', 'walk through the exhibits', 10, 1, 'a'], nat_museum: ['enter', 'walk through the exhibits', 16, 1, 'a'],
    vet_hospital: ['enter', 'work a clinic shift, or bring in a pet', 10, 0.9, 'd'], ag_greenhouses: ['enter', 'tend the plants for a lab', 8, 0.9, 'm'],
    campus_store: ['enter', 'buy books and school colors', 12, 1, 'm'],
    dorm: ['enter', 'live, sleep and see friends', 30, 0.6, 'e'], res_tower: ['enter', 'live, sleep and see friends', 30, 0.6, 'e'], greek_house: ['enter', 'live, and go to the house party', 20, 0.6, 'e'],
    bunkhouse: ['enter', 'live, sleep and see friends', 30, 0.6, 'e'], suites: ['enter', 'live, sleep and see friends', 30, 0.6, 'e'],
    dining_hall: ['enter', 'eat', 30, 0.6, 'm'], poboy: ['gather', "queue for a po'boy", 8, 0.6, 'm'],
    practice_field: ['watch', 'watch practice from the sideline', 10, 1.2, 'a'], stadium: ['gather', 'meet at the gates, and fill the stands on game day', 12, 1, 'a'],
    arena: ['enter', 'watch a game or shoot around', 24, 1, 'e'], golf_course: ['enter', 'play a round', 8, 0.9, 'a'],
    union: ['enter', 'meet friends, eat and study', 30, 0.8, 'd'], rec_center: ['enter', 'work out', 24, 0.8, 'a'], health_center: ['enter', 'see a nurse', 8, 0.8, 'd'],
    quad: ['rest', 'sit on the grass, study and throw a disc', 12, 0.8, 'a'], bell_tower: ['look', 'hear the bells and take a picture', 8, 1, 'd'],
    tiger_habitat: ['watch', 'watch Roux through the glass', 12, 1, 'd'], tiger_statue: ['look', "rub the tiger's paw for luck before an exam", 4, 0.8, 'c'],
    locomotive: ['look', 'look over the old engine', 5, 0.8, 'a'], trainer_jet: ['look', 'look over the old trainer jet', 5, 0.8, 'a'],
    parade: ['watch', 'watch the cadets drill', 6, 0.7, 'a'],
    sculpt_still: ['look', LOOKS + 'the bronze', 3, 0.6, 'd'], sculpt_mudbug: ['look', 'take a picture with the mudbug', 4, 0.7, 'd'], sculpt_spire: ['look', LOOKS + 'the spire', 3, 0.6, 'd'],
    sculpt_muse: ['look', LOOKS + 'the marble muse', 3, 0.6, 'd'], sculpt_ribbons: ['look', LOOKS + 'the steel ribbons', 4, 0.6, 'd'], sculpt_ring: ['look', LOOKS + 'the ring', 4, 0.6, 'd'],
    live_oak: ['rest', 'sit in its shade', 4, 0.6, 'm'], cypress: ['look', 'stop under the cypress', 2, 0.4, 'a'], azalea: ['look', 'stop at the azaleas when they bloom', 2, 0.4, 'a'],
    marsh_restoration: ['look', 'watch the new marsh grow in', 3, 0.5, 'a'], rookery: ['look', 'watch the egrets through binoculars', 5, 0.8, 'm']
  };
  // the size a row had before the movement and scale pass (a saved building of that size keeps it until the player rebuilds it; buildings.isCompact)
  const COMPACT = { practice_field: { w: 4, h: 3 } };

  /** One catalog row; fills every §4.1 field from the row-number rules, then applies overrides. */
  function row(o) {
    const n = o.n, id = BSU.B_ORDER[n - 1];
    const kind = o.kind || 'footprint';
    const w = o.w === undefined ? 1 : o.w, h = o.h === undefined ? 1 : o.h;
    const r = {
      id: id, n: n, name: o.name, tab: TAB_OF_ROW(n), essentials: !!ESSENTIALS[id], kind: kind,
      w: w, h: h, rotatable: w !== h, cost: o.cost, upkeep: o.upkeep, wr: o.wr || 0,
      needsPower: !!NEEDS_POWER[id], needsWater: !!NEEDS_WATER[id],
      pathAdjacency: PATH_ADJ_ROWS.indexOf(n) >= 0, roadWithin: o.roadWithin || 0,
      placeRule: o.placeRule === undefined ? PLACE.LAND : o.placeRule,
      allowMarsh: id !== 'road', alwaysPilings: !!o.alwaysPilings,
      buildDays: kind === 'footprint' ? 1 + Math.floor((COMPACT[id] ? COMPACT[id].w * COMPACT[id].h : w * h) / 6) : (kind === 'upgrade' ? 1 : 0),   // (S16: a row that grew keeps the build time of its old site, so the football calendar keeps its pace)
      unlock: o.unlock || {}, pip: o.pip || '', effects: E(o.effects), tiers: o.tiers || [], paint: o.paint,
      namePool: o.namePool || '', why: o.why, desc: o.desc, blurb: BLURB[id] || '',
      programs: o.programs || [], college: o.college || '', keywords: o.keywords || '',   // quick wins: extra search words (the old name, what a student would type)
        // colleges pass: departments listed on the cards (each adds to applications); a venue's parent college row
      demolishable: !NOT_DEMOLISHABLE[id], shelterOwn: id === 'dorm' || id === 'res_tower' || id === 'suites'
    };
    const v = VISIT[id];
    if (v) r.visit = { how: v[0], to: v[1], max: v[2], w: v[3], when: WHEN[v[4]] };
    if (COMPACT[id]) r.compact = COMPACT[id];
    return r;
  }

  // ---------------------------------------------------------------------------
  // The 43 rows (GDD §0.3; visuals GDD §4; unlock/pip GDD §10.6)
  // ---------------------------------------------------------------------------
  const catalogList = [
    row({ n: 1, name: 'Gravel Path', kind: 'drag', cost: 2000, upkeep: 0, placeRule: PLACE.PATH,
      effects: { surfaceId: SURF.PATH },
      paint: flat(['#C9B47C', '#B8A36B']),
      why: 'Students walk on paths. A building with no path on its edge is unreachable.',
      desc: 'Walkable at 4 tiles/s; the required adjacency; wading at 0.3 ft, impassable at 0.6 ft.' }),
    row({ n: 2, name: 'Campus Road', kind: 'drag', cost: 10000, upkeep: 100, placeRule: PLACE.ROAD,
      effects: { surfaceId: SURF.ROAD, noise: { value: 1, radius: 1 } },
      paint: flat(['#3A3A40', '#2E2E34'], ['lights']),
      why: 'Roads carry buses, parades and the Stadium. Dorms next door hear them.',
      desc: 'Walkable + vehicles; crosses marsh on pilings at $' + (BSU.params.build.pileRoadCost / 1000) + 'k a tile (the marsh under it is untouched); bridges water up to 3 tiles at ×4; −1 happiness to adjacent dorms.' }),
    row({ n: 3, name: 'Boardwalk', kind: 'drag', cost: 14000, upkeep: 150, wr: 2, placeRule: PLACE.BOARDWALK,
      effects: { surfaceId: SURF.BOARDWALK },
      paint: flat(['#8B7355', '#6F5A42'], ['stilts']),
      why: 'The marsh stays marsh under a boardwalk. Nothing drains, nothing drowns.',
      desc: 'Walkable over Marsh, Preserve or water; no draining, no ecology loss; WR 2.' }),
    row({ n: 4, name: 'Power Substation', w: 2, h: 2, cost: 250000, upkeep: 4000, wr: 2,
      effects: { power: { radius: 10, capacity: 40 } },
      paint: P({ wall: ['#9A9A9E', '#7E7E82'], roof: 'flat', roofColor: '#8A8A8E', decals: ['pipes', 'beacon'], special: 'substation' }),
      why: 'Unpowered buildings run at half. Keep it above the water line.',
      desc: 'Power radius 10 for 40 buildings; summer draw ×1.5; blackout at 0.3 ft of water.' }),
    row({ n: 5, name: 'Water Tower', w: 2, h: 2, cost: 220000, upkeep: 2000, wr: 2,
      effects: { water: { radius: 12, capacity: 50 } },
      paint: P({ wall: ['#5E2CA5', PURPLE], roof: 'dome', roofColor: PURPLE, floors: 0, decals: ['beacon'], special: 'water_tower' }),   // the special painter letters the tank itself; DECALS.letters spells the stadium's CAULDRON
      why: 'No water, no showers, no students. Brace it before a Cat 4.',
      desc: 'Water radius 12 for 50 buildings; flooded or unpowered → Boil-Water Advisory.' }),
    row({ n: 6, name: 'Backup Generator', cost: 60000, upkeep: 500, wr: 3,
      effects: { fuelDays: 3, power: { radius: 6, capacity: 0 } },
      paint: P({ wall: ['#F5B700', '#B58500'], roof: 'flat', roofColor: '#B58500', decals: ['vents'], special: 'generator' }),
      why: 'Three fuel days between you and a dark campus.',
      desc: 'Keeps radius 6 powered through a blackout; 3 fuel days; refuel +3 for $5k; +$2k/day running.' }),
    row({ n: 7, name: 'Wastewater Plant', w: 3, h: 3, cost: 400000, upkeep: 6000, wr: 3, roadWithin: 4, placeRule: PLACE.NEAR_WATER,
      unlock: { students: 1000 },
      effects: { capacityStudents: 6000, ecology: 0, special: ['wastewater'] },
      paint: P({ wall: ['#B8B0A0', '#9A9284'], roof: 'flat', roofColor: '#8A8A8E', windows: { cols: 2, rows: 1 }, decals: ['tank', 'vents'], special: 'wastewater', material: 'metal', features: ['vents', 'stack'] }),
      why: 'Past 1,500 students the campus smells like a boil gone wrong.',
      desc: 'Serves 6,000 students; within 3 of water and a Road within 4; −5 ecology once on Marsh.' }),
    row({ n: 8, name: "Founders' Hall", w: 3, h: 3, cost: 0, upkeep: 8000, wr: 4,
      effects: { seats: 300, landmark: 2, shelter: 300, academic: 0 },
      paint: P({ floors: 2, windows: { cols: 5, rows: 2 }, decals: ['columns', 'clock', 'flag'], features: ['pediment', 'cupola:gold', 'banner:roux', 'steps', 'planters', 'arched', 'mullions', 'gutters'] }),
      why: 'Where it started. It cannot fall, and it cannot be demolished.',
      desc: '300 seats; landmark +2; shelter 300 (600 in a declared emergency); root of the access network.' }),
    row({ n: 9, name: 'Lecture Hall', w: 3, h: 2, cost: 600000, upkeep: 10000, wr: 3,
      effects: { seats: 400 },
      paint: P({ wall: ['#C9A97A', '#B08D5E'], floors: 2, windows: { cols: 5, rows: 2 }, decals: ['awning'], accent: PURPLE, features: ['gallery', 'awnings', 'mullions', 'planters', 'steps'] }),
      namePool: 'halls',
      why: 'Seats cap enrollment just like beds do. More seats, more tuition.',
      desc: '400 seats.' }),
    row({ n: 10, name: 'Library', w: 4, h: 3, cost: 1800000, upkeep: 14000, wr: 4,
      unlock: { students: 800 },
      effects: { academic: 20, landmark: 4, happiness: { value: 4, radius: 10 }, shelter: 800 },
      tiers: [{ tier: 1, name: 'Research Library', cost: 2200000, upkeep: 20000, seats: 0, landmark: 7, shelter: 1200, wr: 4, night: false, unlock: { students: 2000, prestige: 25 }, buildDays: 8,
        effects: { seats: 300, academic: 20, landmark: 7, happiness: { value: 6, radius: 12 }, shelter: 1200 },
        paint: { floors: 3, windows: { cols: 6, rows: 3 }, wall: ['#E8E0CC', '#CFC4A6'], material: 'stone', roofColor: '#47536A', decals: ['arcade', 'dome', 'lights', 'flag'], features: ['arched', 'mullions', 'gutters', 'sign:LIBRARY', 'steps', 'planters', 'pediment'] } }],
      programs: ['Libraries'],
      paint: P({ floors: 2, windows: { cols: 6, rows: 2 }, decals: ['arcade', 'dome', 'lights'], features: ['arched', 'mullions', 'gutters', 'sign:LIBRARY', 'steps', 'planters'] }),
      namePool: 'library',
      why: 'Prestige lives here, and so do the finals-week crowds.',
      desc: 'Academic +20; landmark +4; +4 happiness radius 10; finals hub; shelter 800.' }),
    row({ n: 11, name: 'Engineering Hall', w: 4, h: 3, cost: 2600000, upkeep: 30000, wr: 4,
      unlock: { students: 1500 },
      effects: { seats: 500, academic: 20, research: { kind: 'engineering', base: 12000 }, shelter: 800, special: ['discountSwamp'] },
      programs: ['Biological & Agricultural', 'Chemical', 'Civil & Environmental', 'Computer Science', 'Construction Management', 'Electrical & Computer', 'Mechanical & Industrial', 'Petroleum'],
      paint: P({ wall: ['#8A8A8E', '#6E6E72'], roof: 'flat', roofColor: '#6E6E72', floors: 3, windows: { cols: 6, rows: 3 }, decals: ['pipes', 'crane'], material: 'metal', accent: '#4FA3D6', features: ['hvac', 'vents', 'tank', 'stack', 'mullions'] }),
      namePool: 'engineering',
      why: 'The engineers designed it themselves. Levees get cheaper the day it opens.',
      desc: '500 seats; academic +20; research $12k/mo; levees, floodwalls, canals, pumps −15%; shelter 800.' }),
    row({ n: 12, name: 'Coastal Studies Institute', w: 3, h: 3, cost: 2200000, upkeep: 24000, wr: 3, placeRule: PLACE.TOUCH_MARSH_BAYOU, alwaysPilings: true,
      unlock: { students: 1200, ecology: 40 },
      effects: { seats: 150, academic: 20, research: { kind: 'coastal', base: 10000 }, coneDays: 9, coneNarrow: 0.3, ecologyDecayMult: 0.5, special: ['radar'] },
      programs: ['Environmental Sciences', 'Oceanography & Coastal Sciences'],
      paint: P({ roof: 'gable', roofColor: '#3F5E3A', floors: 2, windows: { cols: 4, rows: 2 }, decals: ['stilts', 'dish', 'airboat'], special: 'coastal_institute', material: 'wood', accent: '#3F5E3A', features: ['shutters', 'gallery', 'gutters'] }),
      namePool: 'institute',
      why: 'A longer warning and a narrower cone, paid for by keeping the marsh.',
      desc: '150 seats; academic +20; research scales with ecology; cone at T−9, 30% narrower; ecology decay −50%.' }),
    row({ n: 13, name: 'Freshman Dorm', w: 3, h: 2, cost: 700000, upkeep: 9000, wr: 3,
      effects: { beds: 300, quality: 2, housingTier: 2 },
      paint: P({ wall: ['#B87A5A', '#96604A'], floors: 4, windows: { cols: 6, rows: 4 }, decals: ['couch'], accent: PURPLE, material: 'brick', features: ['shutters', 'vents', 'gutters', 'planters', 'steps'] }),
      namePool: 'halls',
      why: 'Nobody enrolls without a bed. Beds are your enrollment ceiling.',
      desc: '300 beds; quality 2; shelters its own residents on ≥ 5-ft ground or Pilings.' }),
    row({ n: 14, name: 'Residence Tower', w: 3, h: 3, cost: 2400000, upkeep: 22000, wr: 4,
      unlock: { students: 1500 },
      effects: { beds: 900, quality: 3, housingTier: 2, landmark: 2 },
      paint: P({ floors: 12, windows: { cols: 4, rows: 12 }, decals: ['tank', 'lights'], features: ['tank', 'hvac', 'mullions', 'gutters'] }),
      namePool: 'towers',
      why: 'Nine hundred beds on one footprint. The ridge is small.',
      desc: '900 beds; quality 3; landmark +2; shelters its own residents on ≥ 5 ft or Pilings.' }),
    row({ n: 15, name: 'Greek Row House', w: 2, h: 2, cost: 350000, upkeep: 5000, wr: 2,
      unlock: { students: 600 },
      effects: { beds: 80, quality: 3, housingTier: 2, happiness: { value: 3, radius: 6 }, gatorAttract: 2, special: ['porch', 'tailgate'] },
      paint: P({ wall: ['#FFFFFF', '#EDEDED'], floors: 2, windows: { cols: 3, rows: 2 }, decals: ['columns', 'letters', 'lights'], special: 'greek_house', accent: '#2E5C2A', features: ['pediment', 'gallery', 'shutters', 'steps'] }),
      namePool: 'greek',
      why: 'Tailgates, porches, and the gators that love both.',
      desc: '80 beds; quality 3; +3 happiness radius 6; tailgate +50% within 8 of the venue; gator attraction +2.' }),
    row({ n: 16, name: 'Dining Hall', w: 3, h: 2, cost: 500000, upkeep: 8000, wr: 3,
      effects: { feeds: 1200, diningRadius: 10, happiness: { value: 3, radius: 10 }, gatorAttract: 2, special: ['boilPot', 'dumpster'] },
      tiers: [
        { tier: 1, name: 'Food Court', cost: 650000, upkeep: 12000, seats: 0, landmark: 0, shelter: 0, wr: 3, night: false, unlock: { students: 1200 }, buildDays: 5,
          effects: { feeds: 2000, diningRadius: 12, happiness: { value: 4, radius: 12 } },
          paint: { floors: 3, windows: { cols: 6, rows: 3 }, wall: ['#F4E7CF', '#E3CFA6'], material: 'stucco', roof: 'hip', roofColor: '#B5472E', trim: '#FBF4E4', features: ['spanish', 'belltower', 'awnings', 'vents', 'hvac', 'sign:DINING', 'planters', 'gallery'] } },
        { tier: 2, name: 'Culinary Pavilion', cost: 1500000, upkeep: 22000, seats: 0, landmark: 0, shelter: 0, wr: 3, night: false, unlock: { students: 3500, prestige: 25 }, buildDays: 7,
          effects: { feeds: 3200, diningRadius: 14, happiness: { value: 5, radius: 14 } },
          paint: { floors: 4, windows: { cols: 6, rows: 4 }, wall: ['#F4E7CF', '#E3CFA6'], material: 'stucco', roof: 'hip', roofColor: '#B5472E', trim: '#FBF4E4', features: ['spanish', 'belltower', 'awnings', 'vents', 'hvac', 'sign:DINING', 'planters', 'gallery:both'] } }],
      paint: P({ floors: 1, windows: { cols: 6, rows: 1 }, decals: ['vents', 'boilpot', 'dumpster'], features: ['awnings', 'vents', 'hvac', 'sign:DINING', 'planters'] }),
      namePool: 'dining',
      why: 'Hungry students leave. Dining is the third enrollment ceiling.',
      desc: 'Feeds 1,200; dining radius 10; +3 happiness radius 10; gator attraction +2 (dumpster).' }),
    row({ n: 17, name: "Po'boy Shack", cost: 60000, upkeep: 1000, wr: 1,
      effects: { feeds: 200, diningRadius: 5, happiness: { value: 2, radius: 5 }, revenueMonthly: 2000 },
      paint: P({ wall: ['#C9B47C', '#A8925C'], roof: 'gable', roofColor: '#8A8A8E', windows: { cols: 1, rows: 1 }, decals: ['sign'], special: 'poboy', material: 'wood', accent: '#E07020', features: ['awnings'] }),
      namePool: 'poboy',
      why: 'Dressed, pressed, and on the way to class.',
      desc: 'Feeds 200; dining radius 5; +2 happiness radius 5 (walk-by only); +$2k/mo.' }),
    row({ n: 18, name: 'Practice Field', w: 6, h: 4, cost: 200000, upkeep: 3000, wr: 1,
      unlock: { students: 200 },   // PLAN_FOOTBALL §2.4 reachability (pass C): 200, not 400; Bayou Field's bleachers stay at 400 (params.sports.engine.spring.unlockStudents mirrors this)
      effects: { teamRating: 5, attendanceSeats: 0 },
      tiers: [{ tier: 1, name: 'Bayou Field', cost: 600000, upkeep: 4000, seats: 6000, landmark: 1, shelter: 0, wr: 1, night: false, unlock: { students: 400 }, buildDays: 6 }],
      paint: flat(['#6E8F3C', '#5A7A2E'], ['goalposts', 'bleachers', 'banner'], 'practice_field'),
      why: 'A team needs a field. A home game needs the bleachers.',
      desc: 'Team rating +5; enables a team; the Bayou Field upgrade adds 6,000 seats and home games.' }),
    row({ n: 19, name: 'Stadium', w: 6, h: 5, cost: 2000000, upkeep: 30000, wr: 3, roadWithin: 4,
      unlock: { students: 600, building: 'practice_field', tier: 1 },
      effects: { landmark: 4, shelter: 5000, attendanceSeats: 15000, tickets: 0 },
      tiers: [
        { tier: 1, name: 'Red Stick Stadium', cost: 2000000, upkeep: 30000, seats: 15000, landmark: 4, shelter: 5000, wr: 3, night: false, unlock: { students: 600, building: 'practice_field', tier: 1 }, buildDays: 6 },
        { tier: 2, name: 'The Cauldron', cost: 8000000, upkeep: 80000, seats: 45000, landmark: 10, shelter: 15000, wr: 4, night: true, unlock: { students: 1500 }, buildDays: 6 },
        { tier: 3, name: 'Cauldron Grand', cost: 32000000, upkeep: 180000, seats: 80000, landmark: 18, shelter: 25000, wr: 5, night: true, unlock: { students: 8000, prestige: 50 }, buildDays: 6 }
      ],
      paint: P({ wall: ['#B8B0A0', '#8A8A8E'], roof: 'bowl', roofColor: PURPLE, floors: 3, decals: ['masts', 'letters', 'jumbotron'], special: 'stadium' }),
      namePool: 'stadium',
      why: 'Fifteen thousand seats, then forty-five, then eighty. Fill them.',
      desc: 'Red Stick Stadium: 15,000 seats, landmark +4, shelter 5,000. Upgrades: The Cauldron (45,000, night games), Cauldron Grand (80,000, fireworks, opponent −5).' }),
    row({ n: 20, name: 'Student Union', w: 4, h: 3, cost: 1600000, upkeep: 15000, wr: 3,
      unlock: { students: 600 },
      effects: { happiness: { value: 8, radius: 12 }, feeds: 400, shelter: 2000, special: ['festivalHost', 'idleHub'] },
      tiers: [{ tier: 1, name: 'Student Union Commons', cost: 2000000, upkeep: 22000, seats: 0, landmark: 0, shelter: 3000, wr: 3, night: false, unlock: { students: 1500 }, buildDays: 7,
        effects: { happiness: { value: 11, radius: 14 }, feeds: 800, shelter: 3000, special: ['festivalHost', 'idleHub'] },
        paint: { floors: 4, windows: { cols: 6, rows: 4 }, wall: ['#F4E7CF', '#E3CFA6'], material: 'stucco', roof: 'hip', roofColor: '#B5472E', trim: '#FBF4E4', features: ['spanish', 'belltower', 'gallery:both', 'mullions', 'sign:UNION', 'flagpole', 'planters', 'steps'] } }],
      paint: P({ floors: 2, windows: { cols: 6, rows: 2 }, decals: ['arcade', 'banner', 'fountain'], accent: PURPLE, features: ['gallery:both', 'mullions', 'sign:UNION', 'flagpole', 'planters', 'steps'] }),
      namePool: 'union',
      why: 'Where the campus idles, eats, and throws the Crawfish Boil.',
      desc: '+8 happiness radius 12; idle hub; feeds 400; festival revenue ×2; shelter 2,000.' }),
    row({ n: 21, name: 'Rec Center', w: 3, h: 3, cost: 1200000, upkeep: 12000, wr: 3,
      unlock: { students: 800 },
      effects: { happiness: { value: 6, radius: 10 }, heat: { mult: 0.5, radius: 10 }, shelter: 1000, special: ['pool', 'teamHeatFix'] },
      tiers: [{ tier: 1, name: 'Wellness Complex', cost: 1600000, upkeep: 17000, seats: 0, landmark: 0, shelter: 1500, wr: 3, night: false, unlock: { students: 2000 }, buildDays: 6,
        effects: { happiness: { value: 9, radius: 12 }, heat: { mult: 0.35, radius: 12 }, shelter: 1500, special: ['pool', 'teamHeatFix'] },
        paint: { floors: 2, windows: { cols: 4, rows: 2 }, wall: ['#E6E2D6', '#CBC5B2'], material: 'stone', roofColor: '#5B5AA0', features: ['mullions', 'sign:REC', 'hvac', 'gallery', 'vents', 'banner:roux'] } }],
      paint: P({ roof: 'barrel', floors: 1, windows: { cols: 4, rows: 1 }, decals: ['arcade', 'pool'], roofColor: '#5E8F5A', accent: '#4FA3D6', features: ['mullions', 'sign:REC', 'hvac'] }),
      why: 'A pool in August is the difference between a team and a heat stroke.',
      desc: '+6 happiness radius 10; heat penalty −50% radius 10; fixes the team heat penalty; shelter 1,000.' }),
    row({ n: 22, name: 'Health Center', w: 2, h: 2, cost: 450000, upkeep: 6000, wr: 3,
      unlock: { students: 400 },
      effects: { illness: { mosquito: 0.6, heat: 0.5, radius: 12 } },
      tiers: [{ tier: 1, name: 'Student Clinic', cost: 700000, upkeep: 9000, seats: 0, landmark: 0, shelter: 0, wr: 3, night: false, unlock: { students: 1200 }, buildDays: 5,
        effects: { illness: { mosquito: 0.8, heat: 0.7, radius: 15 } },
        paint: { floors: 2, windows: { cols: 3, rows: 2 }, features: ['awnings', 'sign:HEALTH', 'hvac', 'planters'] } }],
      paint: P({ wall: ['#FFFFFF', '#EDEDED'], floors: 1, windows: { cols: 3, rows: 1 }, decals: ['arcade', 'sign'], accent: '#3FBF7F', features: ['awnings', 'sign:HEALTH'] }),
      why: 'Sick students skip class. Skipped class is lost tuition.',
      desc: 'Mosquito illness −60% and heat illness −50% within 12.' }),
    row({ n: 23, name: 'Quad Lawn', w: 2, h: 2, cost: 30000, upkeep: 300,
      effects: { happiness: { value: 2, radius: 6 }, special: ['idleSpot', 'oakDecal'] },
      paint: flat(['#6E8F3C', '#7FA347'], [], 'quad'),
      why: 'A lawn, an oak, and somewhere to sit between classes.',
      desc: '+2 happiness radius 6 (stacks to +6); idle spot; plants one Live Oak; no path needed.' }),
    row({ n: 24, name: 'Parking Lot', w: 3, h: 2, cost: 150000, upkeep: 1500, wr: 1, roadWithin: 4,
      effects: { parkingPer: 600, tickets: 4000, special: ['floodsAt03', 'tailgateLot'] },
      tiers: [
        { tier: 1, name: 'Parking Garage', cost: 900000, upkeep: 5000, seats: 0, landmark: 0, shelter: 0, wr: 2, night: false, unlock: { students: 1500 }, buildDays: 5,
          effects: { parkingPer: 1800, tickets: 4000, revenueMonthly: 2500, special: ['floodsAt03', 'tailgateLot'] },
          paint: { floors: 3, roof: 'flat', roofColor: '#7A7A80', wall: ['#BDB7AA', '#9C968A'], material: 'stone', windows: { cols: 0, rows: 0 }, decals: [], features: [] } },
        { tier: 2, name: 'Parking Tower', cost: 2200000, upkeep: 11000, seats: 0, landmark: 0, shelter: 0, wr: 3, night: false, unlock: { students: 4000 }, buildDays: 7,
          effects: { parkingPer: 4200, tickets: 4000, revenueMonthly: 7000, special: ['floodsAt03', 'tailgateLot'] },
          paint: { floors: 6, roof: 'flat', roofColor: '#7A7A80', wall: ['#BDB7AA', '#9C968A'], material: 'stone', windows: { cols: 0, rows: 0 }, decals: [], features: [] } }],
      paint: flat(['#3A3A40', '#2E2E34'], ['cars'], 'parking'),
      why: 'One lot per 600 students, or they complain. Floods at 0.3 ft.',
      desc: '1 per 600 students (else −4 happiness); tickets +$4k/mo; tailgate lot; floods at 0.3 ft.' }),
    row({ n: 25, name: 'Earthen Levee', kind: 'drag', cost: 35000, upkeep: 400, placeRule: PLACE.LEVEE, pip: 'season',
      effects: { crest: 6, ecologyPerTile: -0.2, surfaceId: 0 },
      paint: flat(['#6E8F3C', '#4A3B2A'], ['burrow']),
      why: 'Six feet of dirt between the cove and the Gulf.',
      desc: 'Crest = elev + 6 ft; integrity 100; repair $5k/tile; walkable; −0.2 ecology/tile on Marsh.' }),
    row({ n: 26, name: 'Concrete Floodwall', kind: 'drag', cost: 110000, upkeep: 900, placeRule: PLACE.LEVEE,
      unlock: { any: [{ building: 'engineering' }, { students: 2000 }] },
      effects: { crest: 12, ecologyPerTile: -0.2, happiness: { value: -1, radius: 3 }, special: ['nutriaImmune'] },
      paint: flat(['#9A9A9E', '#7E7E82']),
      why: 'Twelve feet of concrete. Nutria-proof, and nobody likes the view.',
      desc: 'Crest = elev + 12 ft; nutria-immune; −1 happiness within 3 unless a Live Oak is adjacent.' }),
    row({ n: 27, name: 'Drainage Canal', kind: 'drag', cost: 25000, upkeep: 500, placeRule: PLACE.CANAL, pip: 'cell',
      effects: { canal: true, ecologyPerTile: -0.3 },
      paint: flat(['#8A8A8E', '#1B3A3A'], ['pipes']),
      why: 'Rain pools in the low spots. A canal sends it to the bayou.',
      desc: 'Bed cut 2 ft; conductance ×8; drains by gravity to Bayou or Water, else needs a Pump.' }),
    row({ n: 28, name: 'Pump Station', w: 2, h: 2, cost: 500000, upkeep: 8000, wr: 3, placeRule: PLACE.TOUCH_CANAL_WATER, pip: 'season',
      effects: { pumpTileFt: 15, subsidenceMult: 0, subsidenceRadius: 8, noise: { value: 2, radius: 4 } },
      paint: P({ wall: ['#3F7A3A', '#2E5C2A'], roof: 'gable', roofColor: '#2E5C2A', windows: { cols: 1, rows: 1 }, decals: ['pipes', 'impeller'], material: 'metal', features: ['vents'] }),
      why: 'A levee keeps water out. A pump gets it out. You need both.',
      desc: 'Removes 15 tile-ft/day from its canal network; needs power; +$3k while running; subsidence +0.06/yr within 8.' }),
    row({ n: 29, name: 'Retention Pond', w: 2, h: 2, cost: 120000, upkeep: 1000, pip: 'mosquito',
      effects: { pondCapacity: 20, mosquito: { mult: 0.2, radius: 4, stacksTo: 0 }, happiness: { value: 2, radius: 6 }, special: ['egret', 'stockAfter10'] },
      paint: flat(['#6FA895', '#2E6B5E'], ['reeds'], 'pond'),
      why: 'Standing water that works for you, once the bream move in.',
      desc: 'Tiles cut −3 ft; 20 tile-ft sink; stocked after a month → mosquito −80% within 4; +2 happiness radius 6.' }),
    row({ n: 30, name: 'Pilings', kind: 'upgrade', cost: 0, upkeep: 0, placeRule: PLACE.UPGRADE,
      effects: {},
      paint: flat(['#3A2A1E', '#2A1E14'], ['stilts']),
      why: 'Pilings: the marsh keeps the marsh, you keep the building',
      desc: 'Building ignores depth < 3 ft; no subsidence; allowed on Marsh; +40% cost, +5% upkeep; 1-day retrofit.' }),
    row({ n: 31, name: 'Gator Fence', kind: 'drag', cost: 8000, upkeep: 80, placeRule: PLACE.FENCE, pip: 'gator',
      effects: { surfaceId: SURF.FENCE, special: ['gatorBlock'] },
      paint: flat(['#9A9A9E', GOLD], ['sign']),
      why: 'A rail along the bank. The gators respect it; so do the photographers.',
      desc: 'Decorative bank rail: gators and nutria keep to their side, students step over; Cat 3+ breaks 30% of segments.' }),
    row({ n: 32, name: 'Mosquito Abatement Station', cost: 90000, upkeep: 2500, wr: 2, pip: 'mosquito',
      effects: { mosquito: { mult: 0.3, radius: 8, stacksTo: 0 }, special: ['fogger'] },
      paint: P({ wall: ['#5E2CA5', PURPLE], roof: 'gable', roofColor: PURPLE, windows: { cols: 1, rows: 1 }, decals: ['truck'], special: 'abatement', material: 'metal', features: ['sign:FOG'] }),
      why: 'Rich and lazy: the fogger works, and the marsh pays for it.',
      desc: 'Fogger patrols paths within 8 at Dusk: mosquito −70%; ecology −0.5/mo while on.' }),
    row({ n: 33, name: 'Bat House / Purple Martin Tower', cost: 12000, upkeep: 100, wr: 1, pip: 'mosquito',
      effects: { mosquito: { mult: 0.7, radius: 4, stacksTo: 0.4 }, ecology: 0.5, special: ['martins'] },
      paint: flat(['#3A2A1E', '#2A1E14'], ['gourds'], 'bat_house'),
      why: 'Cheap, ecological, and the bats do the work.',
      desc: 'Mosquito −30% radius 4 (stacks to −60%); +0.5 ecology; martins swirl at Dusk.' }),
    row({ n: 34, name: 'Wildlife Officer Post', cost: 140000, upkeep: 4000, wr: 2, pip: 'gator',
      effects: { ecology: 3, special: ['officer', 'traps', 'debris', 'cajunNavy'] },
      paint: P({ wall: ['#C9B47C', '#A8925C'], roof: 'gable', roofColor: '#4A3B2A', windows: { cols: 2, rows: 1 }, decals: ['truck', 'airboat', 'sign'], special: 'wildlife_post' }),
      why: 'One officer, a truck, and an airboat. The nutria know the truck.',
      desc: 'Nutria burrowing −80% within 14; clears debris; Cajun Navy; +3 ecology; the officer walks stray gators home (scenery).' }),
    row({ n: 35, name: 'Wetland Preserve', kind: 'paint', cost: 5000, upkeep: 0, placeRule: PLACE.PRESERVE,
      effects: { ecologyPerTile: 0.5, special: ['preserve'] },
      paint: flat(['#8A9A4B', '#6E8F3C'], ['reeds', 'lookout']),
      why: 'Preserving swamp is cheaper flood defense with a longer payback.',
      desc: 'Protected tile; +0.5 ecology/tile; gators lounge here; surge head loss 0.12 ft/tile; fireflies ×3.' }),
    row({ n: 36, name: 'Live Oak', cost: 12000, upkeep: 0, wr: 5,
      effects: { happiness: { value: 1, radius: 4 }, heat: { mult: 0.7, radius: 3 }, windShield: { mult: 0.7, radius: 2 }, ecology: 0.3 },
      paint: flat(['#3A2A1E', '#3B5A2A'], [], 'live_oak'),
      why: 'The cheapest happiness in the game, on purpose.',
      desc: '+1 happiness radius 4; shade: heat −30% radius 3; wind damage −30% within 2; +0.3 ecology.' }),
    row({ n: 37, name: 'Bald Cypress', cost: 8000, upkeep: 0, wr: 5, placeRule: PLACE.CYPRESS,
      effects: { ecology: 0.5, drainPerDay: 0.05, subsidenceMult: 0.5, subsidenceRadius: 1 },
      paint: flat(['#3A2A1E', '#3F5E3A'], [], 'cypress'),
      why: 'Roots hold the ground and drink the water. Orange in November.',
      desc: '+0.5 ecology; drains 0.05 ft/day on its tile and neighbors; subsidence −50% within 1.' }),
    row({ n: 38, name: 'Azalea Bed', cost: 5000, upkeep: 100, wr: 1,
      effects: { happiness: { value: 1, radius: 3 }, special: ['bloom'] },
      paint: flat(['#3F5E3A', '#E75480'], [], 'azalea'),
      why: 'Hot pink for six weeks a year. Worth it.',
      desc: '+1 happiness radius 3; blooms Mar 1–Apr 10 for +1 more; shredded by Cat 3+, regrows.' }),
    row({ n: 39, name: 'The Bell Tower', w: 2, h: 2, cost: 2500000, upkeep: 5000, wr: 5,
      unlock: { students: 2000, prestige: 30 },
      effects: { landmark: 10, happiness: { value: 3, radius: 0 }, flatTimer: 'bellTower', special: ['bells', 'beacon'] },
      paint: P({ wall: ['#D9C9A3', '#B8A57E'], floors: 6, windows: { cols: 1, rows: 6 }, decals: ['clock', 'flag', 'beacon'], special: 'bell_tower', material: 'stone', features: ['belfry', 'arched'] }),
      namePool: 'bellTower',
      why: 'Bells at midday and dusk. The whole campus hears them.',
      desc: 'Landmark +10; +3 happiness campus-wide; bells at midday and Dusk; beacon at night.' }),
    row({ n: 40, name: 'Tiger Habitat', w: 3, h: 3, cost: 1800000, upkeep: 12000, wr: 4,
      unlock: { students: 1000, prestige: 20 },
      effects: { landmark: 8, happiness: { value: 5, radius: 15 }, homeWinBonus: 0.05, gatorAvoidRadius: 10, special: ['tank', 'habitat'] },
      tiers: [{ tier: 1, name: "Roux's Grand Habitat", cost: 2400000, upkeep: 18000, seats: 0, landmark: 14, shelter: 0, wr: 5, night: false, unlock: { students: 2500, prestige: 30 }, buildDays: 8, w: 5, h: 5,   // movement and scale pass (S13): the grand habitat takes a 5 × 5 site
        effects: { landmark: 14, happiness: { value: 7, radius: 18 }, homeWinBonus: 0.08, gatorAvoidRadius: 14, special: ['tank', 'habitat'] } }],
      paint: P({ wall: ['#9C978E', '#7C776F'], roof: 'none', roofColor: '', floors: 0, decals: [], special: 'tiger_habitat', material: 'stone', accent: '#E07020', features: ['sign:ROUX'] }),   // habitat pass: a bespoke zoo-exhibit painter (sprites_buildings.js habitatPaint) draws the pool, den, glass, plaza; the paint row only names it
      why: 'Roux lives here. The gators keep their distance. So do opponents.',
      desc: 'Landmark +8; +5 happiness radius 15; home win +5%; gators keep 10 tiles from Roux; floods → Roux Is Loose.' }),
    row({ n: 41, name: 'Bayou Surge Barrier', kind: 'drag', cost: 6000000, upkeep: 40000, wr: 5, placeRule: PLACE.BARRIER,
      unlock: { milestone: 'fortressBayou' },
      effects: { gate: true, ecology: -10, happiness: { value: -2, radius: 4 }, flatTimer: 'surgeBarrier', noise: { value: 2, radius: 4 } },
      paint: flat(['#B8B0A0', '#8A8A8E'], ['beacon'], 'surge_barrier'),
      why: 'Close the bayou and the surge comes overland, through the marsh.',
      desc: 'Gate closes at stage > 2 ft; needs 2 powered Pumps upstream; ecology −10; −2 happiness within 4.' }),
    row({ n: 42, name: 'Marsh Restoration Program', cost: 4000000, upkeep: 10000, wr: 2, placeRule: PLACE.RESTORE,
      unlock: { milestone: 'livingWithWater' },
      effects: { special: ['restore'] },
      paint: P({ wall: ['#8FBF8A', '#5E8F5A'], roof: 'gable', roofColor: '#3F5E3A', windows: { cols: 2, rows: 1 }, decals: ['sign', 'airboat'], special: 'marsh_restoration' }),
      why: 'Give the swamp back some ground and it gives you spoonbills.',
      desc: 'Paint 10–40 tiles back to Marsh over 30 days; up to +15 ecology; coastal research ×1.25; unlocks the Rookery.' }),
    row({ n: 43, name: 'Spoonbill Rookery', w: 2, h: 2, cost: 1200000, upkeep: 4000, wr: 3, placeRule: PLACE.MARSH_OR_PRESERVE, alwaysPilings: true,
      unlock: { building: 'marsh_restoration' },
      effects: { landmark: 6, happiness: { value: 2, radius: 8 }, special: ['spoonbills', 'postcardFrame'] },
      paint: flat(['#8B7355', '#6F5A42'], ['stilts', 'nest'], 'rookery'),
      why: 'Spoonbills at dawn, whatever the ecology. The Marketing office cries.',
      desc: 'Landmark +6; +2 happiness radius 8; spoonbills every Dawn; +1 prestige target; the postcard frame.' }),
    // bridge pass — row 44, Paths tab after the boardwalk: a 1×1 water-only drag whose deck sits 6 ft over normal stage
    row({ n: 44, name: 'Pedestrian Bridge', kind: 'drag', cost: 45000, upkeep: 300, wr: 4, placeRule: PLACE.BRIDGE,
      unlock: { any: [{ students: 800 }, { building: 'engineering' }] },
      effects: { surfaceId: SURF.BRIDGE },
      paint: flat(['#B8B8BC', '#8E8E94'], ['stilts', 'lights'], 'bridge'),
      why: 'Six feet up: the one crossing that stays open through a Cat 3 surge.',
      desc: 'Walkable at path speed; water only, both ends on land; concrete piers, purple truss rails, lamps; WR 4; overtopped only above +6 ft.' }),
    // housing tiers pass (P7) — rows 45 / 46: the economy and premium tiers around the Freshman Dorm (standard). Housing tab order is set below.
    row({ n: 45, name: 'Bayou Bunkhouse', w: 3, h: 2, cost: 420000, upkeep: 6000, wr: 2,
      effects: { beds: 360, quality: 1, housingTier: 1, happiness: { value: -1, radius: 4 } },
      paint: P({ wall: ['#B9A57C', '#9A8662'], roof: 'gable', roofColor: '#9AA3AC', floors: 1, windows: { cols: 5, rows: 1 }, decals: [], special: 'bunkhouse', material: 'wood', accent: '#6C7A6A', features: ['vents', 'gutters'] }),
      namePool: 'bunks',
      why: 'The cheapest beds on campus: no frills, a little noisy next door.',
      desc: '360 beds; quality 1; shared baths; room fee $0; −1 happiness radius 4; tin roofs and plain siding (no hurricane shelter, WR 2).' }),
    row({ n: 46, name: 'Magnolia Suites', w: 3, h: 3, cost: 1400000, upkeep: 16000, wr: 3,
      unlock: { students: 800 },
      effects: { beds: 240, quality: 3, housingTier: 3, parkingSpaces: 60, happiness: { value: 3, radius: 6 } },
      paint: P({ wall: ['#A5503C', '#843F31'], roof: 'hip', roofColor: '#4C5566', floors: 3, windows: { cols: 4, rows: 3 }, decals: [], special: 'suites', material: 'brick', trim: '#F0EBDD', accent: '#2E5C2A', features: ['gallery:both', 'shutters', 'planters', 'gutters'] }),
      namePool: 'suites',
      why: 'Bigger rooms, a courtyard and a parking apron. Students pay for it.',
      desc: '240 beds; quality 3; +3 happiness radius 6; 60 parking spaces count toward the lot requirement; room fee $400 a bed a semester; shelters its own residents on ≥ 5-ft ground or Pilings.' }),
    // L3 — row 47, Swamp tab right after the canal: a 1×1 drag over Marsh only, on chartered land, ≥ 3 tiles from a Preserve; each run fills over params.terrain.fill.days
    row({ n: 47, name: 'Fill Land', keywords: 'terraform terraforming fill raise ground raise land dredge dredge and fill dredge & fill reclaim reclamation dry land dry ground fill marsh', kind: 'drag', cost: BSU.params.terrain.fill.cost, upkeep: 0, placeRule: PLACE.FILL,
      effects: { ecologyPerTile: -1 / BSU.params.terrain.fill.ecologyPer, special: ['fill'] },
      paint: flat(['#8A7A5A', '#5E5238'], ['pipes']),
      why: 'Spoil from the bayou raises marsh to dry, buildable land. Ecology pays.',
      desc: 'Terraform: turns marsh into dry, buildable ground (the old Dredge & Fill). Marsh only, on chartered land; $40k a tile, ten days to fill; −1 ecology per 4 tiles (permanent); refused within 2 tiles of a Preserve; the tile becomes Dry ground.' }),
    // water pass — row 48, Paths tab right after the Campus Road: a road run that must cross water; deck at its own price, Campus Road on the dry ground of the run
    row({ n: 48, name: 'Road Bridge', kind: 'drag', cost: 10000 * BSU.params.build.bridgeCostMult, upkeep: 100, wr: 3, placeRule: PLACE.ROAD,
      effects: { surfaceId: SURF.ROAD, noise: { value: 1, radius: 1 } },
      paint: flat(['#3A3A40', '#B8B8BC'], ['stilts', 'lights'], 'bridge'),
      why: 'The bayou splits the campus. This carries road, buses and parade across.',
      desc: 'Drag bank to bank: up to 8 water tiles on concrete piers at $40k a deck tile; road on pilings ($' + (BSU.params.build.pileRoadCost / 1000) + 'k) on the marsh of the run and Campus Road ($10k) on its dry ground; both banks tie themselves in; open to vehicles and walkers; impassable above a 4-ft surge.' }),
    // ---- colleges and venues pass: rows 49-63 colleges (one building each), 64-71 signature venues. Programs = the schools and departments of docs/CONTENT_BACKLOG.md §2 ----
    row({ n: 49, name: 'University College', w: 3, h: 2, cost: 900000, upkeep: 11000, wr: 3, unlock: { students: 300 },
      effects: { seats: 300, happiness: { value: 3, radius: 8 } },
      programs: ['First-Year & Undeclared Studies'],
      paint: P({ floors: 2, windows: { cols: 4, rows: 2 }, decals: ['arcade'], accent: GOLD, features: ['arched', 'steps', 'planters', 'sign:UC'] }),
      why: 'Where the undecided wait out their first year, enrolled.',
      desc: '300 seats; +3 happiness radius 8; 1 program.' }),
    row({ n: 50, name: 'Continuing Education Center', w: 3, h: 2, cost: 700000, upkeep: 9000, wr: 3, unlock: { students: 400 },
      effects: { revenueMonthly: 20000 },
      programs: ['Online & Continuing Education'],
      paint: P({ wall: ['#7FA6C4', '#5E86A3'], roof: 'flat', roofColor: '#6E6E72', floors: 2, windows: { cols: 5, rows: 2 }, decals: ['dish', 'lights'], material: 'glass', accent: '#4FA3D6', features: ['hvac', 'mullions', 'sign:ONLINE'] }),
      why: 'Tuition from students who never need a bed or a parking space.',
      desc: '$20k/mo in online and continuing tuition; no beds, parking or dining; 1 program.' }),
    row({ n: 51, name: 'College of Business', w: 4, h: 3, cost: 1500000, upkeep: 18000, wr: 3, unlock: { students: 600 },
      effects: { seats: 350, revenueMonthly: 14000 },
      programs: ['Accounting', 'Economics', 'Finance', 'Marketing', 'Public Administration', 'Management', 'Entrepreneurship & Information Systems', 'MBA'],
      paint: P({ wall: ['#D9D2C0', '#B9B09A'], roof: 'flat', roofColor: '#6E6E72', floors: 4, windows: { cols: 6, rows: 4 }, decals: ['columns', 'flag'], material: 'stone', accent: '#1F4D3A', features: ['cornice', 'mullions', 'steps', 'flagpole'] }),
      why: 'Teaches balance sheets, then invoices yours for the consulting.',
      desc: '350 seats; $14k/mo consulting and executive education; 8 programs.' }),
    row({ n: 52, name: 'College of Human Sciences & Education', w: 3, h: 3, cost: 1400000, upkeep: 16000, wr: 3, unlock: { students: 700 },
      effects: { seats: 300, heat: { mult: 0.7, radius: 8 } },
      programs: ['Education', 'Information Studies', 'Kinesiology', 'Leadership & Human Resource Development', 'Social Work'],
      paint: P({ wall: ['#A8604A', '#8A4A3A'], roof: 'gable', roofColor: '#5A5A66', floors: 2, windows: { cols: 5, rows: 2 }, decals: ['clock'], material: 'brick', accent: '#E8C14A', features: ['gallery', 'shutters', 'dormers', 'steps'] }),
      why: 'Kinesiology runs laps in August so the rest of you need not.',
      desc: '300 seats; heat penalty ×0.7 within 8 tiles (Kinesiology); 5 programs.' }),
    row({ n: 53, name: 'School of Mass Communication', w: 3, h: 3, cost: 1300000, upkeep: 15000, wr: 3, unlock: { students: 900 },
      effects: { seats: 250, landmark: 2, happiness: { value: 2, radius: 12 } },
      programs: ['Journalism', 'Public Relations', 'Digital Advertising', 'Political Communication'],
      paint: P({ wall: ['#4A4A58', '#34343F'], roof: 'flat', roofColor: '#34343F', floors: 3, windows: { cols: 4, rows: 3 }, decals: ['dish', 'sign'], material: 'metal', accent: '#E0443E', features: ['hvac', 'mullions', 'sign:NEWS'] }),
      why: 'The student paper says you are flagship. It prints it either way.',
      desc: '250 seats; landmark +2; +2 happiness radius 12; 4 programs.' }),
    row({ n: 54, name: 'College of Humanities & Social Sciences', w: 5, h: 3, cost: 1800000, upkeep: 20000, wr: 3, unlock: { students: 1000 },
      effects: { seats: 600, landmark: 1 },
      programs: ['African & African American Studies', 'Communication Sciences & Disorders', 'Communication Studies', 'English', 'French Studies', 'Geography & Anthropology', 'History', 'Philosophy & Religious Studies', 'Political Science', 'Psychology', 'Sociology', 'World Languages, Literatures & Cultures', 'Asian Studies', 'Classical Civilization', 'Comparative Literature', 'Disaster Science & Management', 'Interdisciplinary Studies', 'International Studies', 'Jewish Studies', 'Linguistics', 'Liberal Arts', 'Screen Arts', "Women's, Gender & Sexuality Studies"],
      paint: P({ wall: ['#EDE6D3', '#D6CDB5'], roof: 'hip', roofColor: '#5E6B5A', floors: 3, windows: { cols: 8, rows: 3 }, decals: ['columns', 'clock'], material: 'stone', accent: GOLD, features: ['pediment', 'arched', 'cupola', 'steps', 'planters'] }),
      why: 'Twenty-three programs and one very large hallway. Plan for the hallway.',
      desc: '600 seats; landmark +1; 23 programs, the most of any college.' }),
    row({ n: 55, name: 'College of Art & Design', w: 4, h: 3, cost: 1700000, upkeep: 17000, wr: 3, unlock: { students: 1200 },
      effects: { seats: 300, happiness: { value: 3, radius: 8 } },
      programs: ['Architecture', 'Art', 'Interior Design', 'Landscape Architecture'],
      paint: P({ wall: ['#F5F1EA', '#E2DCCF'], roof: 'barrel', roofColor: '#8A8A8E', floors: 2, windows: { cols: 6, rows: 2 }, decals: ['banner', 'awning'], accent: '#E07020', features: ['awnings', 'vents', 'mullions'] }),
      why: 'North light, loud critiques and a studio that is never empty.',
      desc: '300 seats; +3 happiness radius 8; 4 programs.' }),
    row({ n: 56, name: 'College of Music & Dramatic Arts', w: 4, h: 3, cost: 2000000, upkeep: 22000, wr: 3, unlock: { students: 1400 },
      effects: { seats: 250, landmark: 1, happiness: { value: 4, radius: 10 } },
      programs: ['School of Music', 'Bands', 'School of Theatre & Film'],
      paint: P({ wall: ['#D8C8B0', '#B8A890'], roof: 'hip', roofColor: PURPLE, floors: 2, windows: { cols: 5, rows: 2 }, decals: ['columns', 'banner'], material: 'stone', accent: PURPLE, features: ['pediment', 'arched', 'cupola:gold', 'steps'] }),
      why: 'Practice rooms leak sound. The whole campus gets the rehearsal.',
      desc: '250 seats; landmark +1; +4 happiness radius 10; 3 programs; opens the Concert Hall, Theatre and Band Hall.' }),
    row({ n: 57, name: 'College of Agriculture', w: 5, h: 3, cost: 2400000, upkeep: 24000, wr: 3, unlock: { students: 1700 },
      effects: { seats: 300, feeds: 400, diningRadius: 8, revenueMonthly: 8000 },
      programs: ['Agricultural Economics & Agribusiness', 'Agricultural & Extension Education', 'Animal Sciences', 'Entomology', 'Experimental Statistics', 'Nutrition & Food Sciences', 'Plant, Environmental & Soil Sciences', 'Plant Pathology & Crop Physiology', 'Renewable Natural Resources', 'Textiles, Apparel Design & Merchandising'],
      paint: P({ wall: ['#8FAE6A', '#6F8F4F'], roof: 'gable', roofColor: '#8A3A2E', floors: 2, windows: { cols: 7, rows: 2 }, decals: ['sign'], material: 'wood', accent: '#E8C14A', features: ['gallery:both', 'vents', 'tank', 'shutters'] }),
      why: 'The farm stand feeds four hundred and sells the surplus.',
      desc: '300 seats; feeds 400 within 8 tiles; $8k/mo farm sales; 10 programs; opens the Ag Greenhouses.' }),
    row({ n: 58, name: 'College of Science', w: 4, h: 3, cost: 2800000, upkeep: 30000, wr: 4, unlock: { students: 2000 },
      effects: { seats: 450, research: { kind: 'science', base: 10000 } },
      programs: ['Biological Sciences', 'Chemistry', 'Geology & Geophysics', 'Mathematics', 'Physics & Astronomy', 'Museum of Natural Science'],
      paint: P({ wall: ['#9FB4C4', '#7C93A6'], roof: 'flat', roofColor: '#6E6E72', floors: 4, windows: { cols: 6, rows: 4 }, decals: ['dome', 'vents'], material: 'glass', accent: '#4FA3D6', features: ['hvac', 'vents', 'stack', 'mullions'] }),
      why: 'Grants arrive faster than lab space. The labs run late.',
      desc: '450 seats; research $10k/mo (scales with prestige); 6 programs; opens the Natural Science Museum.' }),
    row({ n: 59, name: 'Honors College', w: 3, h: 2, cost: 1800000, upkeep: 16000, wr: 3, unlock: { students: 2500, prestige: 35 },
      effects: { seats: 150, landmark: 3 },
      programs: ['Honors College'],
      paint: P({ wall: ['#E8E0CC', '#CFC5AA'], roof: 'hip', roofColor: '#3F3F4A', floors: 2, windows: { cols: 4, rows: 2 }, decals: ['columns', 'clock'], material: 'stone', accent: GOLD, features: ['pediment', 'cupola:gold', 'arched', 'steps', 'flagpole'] }),
      why: 'Small seminars, large reputation. Admissions mentions it twice.',
      desc: '150 seats; landmark +3 (prestige); 1 program.' }),
    row({ n: 60, name: 'Graduate School', w: 3, h: 3, cost: 2200000, upkeep: 22000, wr: 3, unlock: { students: 3000, prestige: 40 },
      effects: { seats: 200, research: { kind: 'graduate', base: 9000 } },
      programs: ['Graduate School'],
      paint: P({ wall: ['#6E4A44', '#583A36'], roof: 'gable', roofColor: '#4A4A55', floors: 3, windows: { cols: 4, rows: 3 }, decals: ['arcade'], material: 'brick', accent: '#C9A97A', features: ['dormers', 'gutters', 'belfry', 'steps'] }),
      why: 'Where research gets done by people who are also grading.',
      desc: '200 seats; research $9k/mo (scales with prestige); 1 program.' }),
    row({ n: 61, name: 'ROTC Armory', w: 4, h: 4, cost: 1400000, upkeep: 14000, wr: 4, unlock: { students: 3500 },
      effects: { shelter: 1500, happiness: { value: 2, radius: 6 } },
      programs: ['Army (Military Science)', 'Air Force (Aerospace Studies)', 'Naval'],
      paint: P({ wall: ['#8E8A74', '#706C5A'], roof: 'flat', roofColor: '#5A5A4A', floors: 1, windows: { cols: 5, rows: 1 }, decals: ['flag'], material: 'stone', accent: '#6B7A3A', features: ['cornice', 'steps', 'sign:ROTC'] }),
      why: 'Drills at dawn, shelters a regiment when the surge comes.',
      desc: 'Shelter 1,500 (storm readiness); +2 happiness radius 6; 3 programs.' }),
    row({ n: 62, name: 'Law Center', w: 4, h: 3, cost: 3400000, upkeep: 34000, wr: 4, unlock: { students: 4500, prestige: 50 },
      effects: { seats: 250, landmark: 4 },
      programs: ['Law Center'],
      paint: P({ wall: ['#CFC6AE', '#A9A087'], roof: 'flat', roofColor: '#3A3A46', floors: 4, windows: { cols: 6, rows: 4 }, decals: ['columns', 'flag'], material: 'stone', accent: '#7A1F2E', features: ['pediment', 'cornice', 'steps', 'arched'] }),
      why: 'Columns do half the arguing. Prestige does the rest.',
      desc: '250 seats; landmark +4 (prestige); 1 program.' }),
    row({ n: 63, name: 'School of Veterinary Medicine', w: 5, h: 4, cost: 3800000, upkeep: 40000, wr: 4, unlock: { students: 6000, prestige: 45 },
      effects: { seats: 300, landmark: 2, research: { kind: 'veterinary', base: 8000 } },
      programs: ['Comparative Biomedical Sciences', 'Pathobiological Sciences', 'Veterinary Clinical Sciences', 'Veterinary Teaching Hospital'],
      paint: P({ wall: ['#F0ECE2', '#D8D2C2'], roof: 'gable', roofColor: '#5E8F5A', floors: 3, windows: { cols: 8, rows: 3 }, decals: ['sign', 'lights'], accent: '#3FBF7F', features: ['gutters', 'mullions', 'awnings', 'hvac', 'sign:VET'] }),
      why: 'The largest footprint on campus. The patients are larger still.',
      desc: '300 seats; landmark +2; research $8k/mo (scales with prestige); 4 programs; opens the Teaching Hospital.' }),
    row({ n: 64, name: 'Concert Hall', w: 4, h: 3, cost: 2200000, upkeep: 20000, wr: 3, college: 'music_college', unlock: { building: 'music_college' },
      effects: { landmark: 2, happiness: { value: 6, radius: 12 }, revenueMonthly: 6000 },
      paint: P({ wall: ['#EDE6D3', '#C9BFA0'], roof: 'barrel', roofColor: '#C9A04A', floors: 2, windows: { cols: 4, rows: 1 }, decals: ['lights', 'banner'], material: 'stone', accent: GOLD, features: ['arched', 'steps', 'planters', 'banner:roux'] }),
      why: 'A shell for the orchestra and a reason to dress up.',
      desc: 'Landmark +2; +6 happiness radius 12; $6k/mo in ticket sales.' }),
    row({ n: 65, name: 'Theatre', w: 3, h: 3, cost: 1200000, upkeep: 12000, wr: 3, college: 'music_college', unlock: { building: 'music_college' },
      effects: { happiness: { value: 4, radius: 9 }, revenueMonthly: 3000 },
      paint: P({ wall: ['#5A3A5E', '#43294A'], roof: 'flat', roofColor: '#2A2A34', floors: 3, windows: { cols: 3, rows: 2 }, decals: ['awning', 'lights'], material: 'brick', accent: '#E0443E', features: ['gallery', 'sign:THEATRE'] }),
      why: 'The fly tower is the tall part. The drama is the rest.',
      desc: '+4 happiness radius 9; $3k/mo at the box office.' }),
    row({ n: 66, name: 'Band Hall', w: 3, h: 2, cost: 800000, upkeep: 9000, wr: 3, college: 'music_college', unlock: { building: 'music_college' },
      effects: { happiness: { value: 3, radius: 10 } },
      paint: P({ wall: ['#5E2CA5', PURPLE], roof: 'gable', roofColor: '#3A3A46', floors: 1, windows: { cols: 3, rows: 1 }, decals: ['banner', 'lights'], accent: GOLD, features: ['awnings', 'sign:BAND'] }),
      why: 'Game-day spirit starts here, at 7 a.m., in a stairwell.',
      desc: '+3 happiness radius 10 (game-day spirit).' }),
    row({ n: 67, name: 'Art Studios & Gallery', w: 2, h: 2, cost: 600000, upkeep: 7000, wr: 2, college: 'art_college', unlock: { building: 'art_college' },
      effects: { happiness: { value: 3, radius: 7 }, revenueMonthly: 2000 },
      paint: P({ wall: ['#FFFFFF', '#E8E8E8'], roof: 'flat', roofColor: '#E8E8E8', floors: 1, windows: { cols: 3, rows: 1 }, decals: ['banner'], accent: '#E75480', features: ['planters', 'steps', 'sign:ART'] }),
      why: 'A white box for work the department could not sell.',
      desc: '+3 happiness radius 7; $2k/mo in gallery sales.' }),
    row({ n: 68, name: 'Veterinary Teaching Hospital', w: 4, h: 4, cost: 2600000, upkeep: 28000, wr: 3, college: 'vet_school', unlock: { building: 'vet_school' },
      effects: { landmark: 1, happiness: { value: 3, radius: 8 }, revenueMonthly: 14000 },
      paint: P({ wall: ['#FFFFFF', '#EDEDED'], roof: 'gable', roofColor: '#3FBF7F', floors: 2, windows: { cols: 5, rows: 2 }, decals: ['sign'], accent: '#3FBF7F', features: ['awnings', 'hvac', 'sign:VET'] }),
      why: 'Open to every animal in the parish that can be walked in.',
      desc: 'Landmark +1; +3 happiness radius 8; $14k/mo in clinic fees; barn wing and paddock.' }),
    row({ n: 69, name: 'Museum of Natural Science', w: 4, h: 3, cost: 2000000, upkeep: 18000, wr: 3, college: 'science_college', unlock: { building: 'science_college' },
      effects: { landmark: 3, happiness: { value: 3, radius: 10 }, revenueMonthly: 4000 },
      paint: P({ wall: ['#E9DDBF', '#CDBE98'], roof: 'dome', roofColor: '#6E8F7A', floors: 2, windows: { cols: 5, rows: 2 }, decals: ['columns', 'dome', 'banner'], material: 'stone', accent: '#C9A04A', features: ['pediment', 'steps', 'banner:roux', 'planters'] }),
      why: 'A dome, a skeleton and a school group in every hallway.',
      desc: 'Landmark +3; +3 happiness radius 10; $4k/mo in admissions.' }),
    row({ n: 70, name: 'Computer Lab', w: 2, h: 2, cost: 700000, upkeep: 9000, wr: 3, college: 'engineering', unlock: { building: 'engineering' },
      effects: { seats: 300 },
      paint: P({ wall: ['#6E7A8A', '#525C6B'], roof: 'flat', roofColor: '#4A5260', floors: 2, windows: { cols: 3, rows: 2 }, decals: ['vents'], material: 'glass', accent: '#4FA3D6', features: ['hvac', 'mullions', 'sign:LAB'] }),
      why: 'Three hundred seats and one printer that works.',
      desc: '300 seats.' }),
    row({ n: 71, name: 'Ag Greenhouses', w: 3, h: 3, cost: 500000, upkeep: 6000, wr: 2, college: 'ag_college', unlock: { building: 'ag_college' },
      effects: { happiness: { value: 2, radius: 5 }, revenueMonthly: 5000 },
      paint: P({ wall: ['#BFE0D0', '#9CC8B4'], roof: 'barrel', roofColor: '#CFE8DA', floors: 1, windows: { cols: 6, rows: 1 }, decals: [], material: 'glass', accent: '#3F8F3B', features: ['vents', 'planters'] }),
      why: 'Glass houses. Throw nothing; the plant sale is Saturday.',
      desc: '+2 happiness radius 5; $5k/mo in plant sales; glass bays.' }),
    // ---- more buildings and upgrades pass: rows 72-81 (a student playtester's wish list). Effects use only keys the simulation already reads (docs/INTEGRATION_NOTES.md) ----
    row({ n: 72, name: 'Campus Store', w: 3, h: 2, cost: 450000, upkeep: 5000, wr: 2, unlock: { students: 600 },
      effects: { revenueMonthly: 7000, happiness: { value: 2, radius: 6 } },
      paint: P({ wall: ['#EFE4CC', '#D6C7A4'], roof: 'flat', roofColor: '#6E6E72', floors: 1, windows: { cols: 3, rows: 1 }, decals: ['awning', 'banner'], accent: PURPLE, features: ['awnings', 'sign:STORE', 'planters', 'steps'] }),
      why: 'Every logo on campus came from here. So did the receipts.',
      desc: '$7k/mo in apparel and merchandise (flat: the game has no home-game hook for shops); +2 happiness radius 6.' }),
    row({ n: 73, name: 'Basketball Arena', w: 5, h: 4, cost: 4200000, upkeep: 40000, wr: 4, unlock: { students: 2500, prestige: 25 },
      effects: { landmark: 5, shelter: 3000, happiness: { value: 5, radius: 12 }, revenueMonthly: 14000, special: ['events'] },
      paint: P({ wall: ['#8E8E9A', '#6E6E7C'], roof: 'barrel', roofColor: '#5A6B88', floors: 3, windows: { cols: 8, rows: 2 }, decals: ['columns', 'banner', 'lights'], material: 'metal', accent: PURPLE, features: ['arched', 'banner:roux', 'steps', 'sign:ARENA', 'flagpole', 'hvac'] }),
      why: 'Eleven thousand people and one shot clock. The roof holds the noise in.',
      desc: 'Landmark +5; +5 happiness radius 12; shelter 3,000; $14k/mo in events. No new sport to manage.' }),
    row({ n: 74, name: 'Golf Course', w: 10, h: 8, cost: 5500000, upkeep: 32000, wr: 1, unlock: { students: 2000, prestige: 20 },
      effects: { landmark: 6, happiness: { value: 3, radius: 10 }, revenueMonthly: 18000, ecology: -6, special: ['ecoSite', 'golf'] },
      paint: P({ wall: ['#6E8F3C', '#5A7A2E'], roof: 'none', roofColor: '', floors: 1, windows: { cols: 0, rows: 0 }, decals: [], features: [] }),
      why: 'Eighty tiles of fairway. You will be chartering land for it.',
      desc: '10 × 8 tiles: fairways, greens, a pond and a clubhouse. Landmark +6; +3 happiness radius 10; $18k/mo; ecology −6.' }),
    row({ n: 75, name: 'Recycling Center', w: 3, h: 3, cost: 650000, upkeep: 7000, wr: 2, unlock: { students: 1000 },
      effects: { ecology: 3, revenueMonthly: 4000, special: ['ecoSite'] },
      paint: P({ wall: ['#4F8F5A', '#3F7A4A'], roof: 'flat', roofColor: '#5A5A60', floors: 1, windows: { cols: 2, rows: 1 }, decals: ['vents'], material: 'metal', accent: '#3FBF7F', features: ['hvac', 'vents', 'sign:RECYCLE'] }),
      why: 'The blue bins end up here, sorted, baled and sold.',
      desc: 'Ecology +3; $4k/mo from sorted aluminum and paper.' }),
    row({ n: 76, name: 'Rainwater Cistern', w: 2, h: 2, cost: 140000, upkeep: 1500, wr: 2, unlock: { students: 300 },
      effects: { water: { radius: 6, capacity: 14 }, special: ['cistern'] },
      paint: P({ wall: ['#8FB8C8', '#6C97AA'], roof: 'none', roofColor: '', floors: 2, windows: { cols: 0, rows: 0 }, decals: [], material: 'metal' }),
      why: 'The roof sends the rain here. Cheaper than a tower, and smaller.',
      desc: 'A small water provider like the Water Tower: 14 buildings within 6 tiles, no power needed. Serves any building that needs water.' }),
    row({ n: 77, name: 'Bus Depot', w: 4, h: 3, cost: 850000, upkeep: 9000, wr: 3, roadWithin: 3, unlock: { students: 1200 },
      effects: { happiness: { value: 3, radius: 16 }, special: ['depotBuses'] },
      paint: P({ wall: ['#8E8E9A', '#6E6E7A'], roof: 'gable', roofColor: '#5A5A66', floors: 1, windows: { cols: 0, rows: 0 }, decals: ['sign'], material: 'metal', accent: '#E8C14A', features: ['vents', 'sign:BUS', 'hvac'] }),
      why: 'Nobody walks across a campus this big in August, once there are buses.',
      desc: '+3 happiness radius 16; two buses join every game-day fleet and evacuation; a Road within 3 tiles.' }),
    row({ n: 78, name: 'Tiger Statue', cost: 60000, upkeep: 200, wr: 3, unlock: { students: 300 },
      effects: { landmark: 1, happiness: { value: 1, radius: 5 } },
      paint: P({ wall: ['#9C978E', '#7C776F'], roof: 'none', roofColor: '', floors: 2, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#E07020' }),
      why: 'Every freshman is photographed on it. Every senior is, too.',
      desc: '1 × 1 decoration: landmark +1; +1 happiness radius 5.' }),
    row({ n: 79, name: 'Heritage Locomotive', w: 3, h: 1, cost: 180000, upkeep: 600, wr: 3, unlock: { students: 800 },
      effects: { landmark: 1 },
      paint: P({ wall: ['#2B2B33', '#1B1B22'], roof: 'none', roofColor: '', floors: 1, windows: { cols: 0, rows: 0 }, decals: [], material: 'metal', accent: GOLD }),
      why: 'It hauled cotton, then freshmen, then nothing. Now it just looks great.',
      desc: 'A retired steam engine on a short track: landmark +1.' }),
    row({ n: 80, name: 'Trainer Jet', w: 2, h: 2, cost: 220000, upkeep: 600, wr: 3, unlock: { students: 1000 },
      effects: { landmark: 1 },
      paint: P({ wall: ['#E8E8EC', '#C2C2C8'], roof: 'none', roofColor: '', floors: 2, windows: { cols: 0, rows: 0 }, decals: [], material: 'metal', accent: PURPLE }),
      why: 'ROTC got it for free and the campus got the pedestal.',
      desc: 'A retired trainer jet on a pole: landmark +1.' }),
    row({ n: 81, name: 'Parade Ground', w: 2, h: 2, cost: 45000, upkeep: 400, unlock: { students: 1200 },
      effects: { happiness: { value: 3, radius: 8 }, special: ['paradeArmory', 'idleSpot'] },
      paint: flat(['#7FA347', '#6E8F3C'], [], 'parade'),
      why: 'A drill lawn for the whole corps. Drag it as wide as the regiment.',
      desc: 'Drag a block of 2 × 2 lawns: +3 happiness radius 8, +2 more within 8 of a finished ROTC Armory; students idle here; no path needed.' }),
    // quick wins pass (S5): rows 82-87, the six sculptures (Grounds tab)
    row({ n: 82, name: 'Still Column', cost: 55000, upkeep: 150, wr: 3, unlock: { students: 500 },
      effects: { landmark: 1, happiness: { value: 1, radius: 5 } },
      paint: P({ wall: ['#E4E0D8', '#CFCBC2'], roof: 'none', roofColor: '', floors: 3, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'It says nothing, and everyone has an opinion about it.',
      desc: 'Minimalist sculpture, 1 × 1: landmark +1; +1 happiness radius 5; no path needed.' }),
    row({ n: 83, name: 'Mardi Gras Mudbug', w: 2, h: 2, cost: 140000, upkeep: 400, wr: 3, unlock: { students: 700 },
      effects: { landmark: 1, happiness: { value: 2, radius: 6 } },
      paint: P({ wall: ['#C8321E', '#9E2414'], roof: 'none', roofColor: '', floors: 3, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'Twelve feet of crawfish in a paper crown. The freshmen climb it anyway.',
      desc: 'Playful Louisiana sculpture, 2 × 2: landmark +1; +2 happiness radius 6; no path needed.' }),
    row({ n: 84, name: 'Vesper Spire', cost: 85000, upkeep: 250, wr: 3, unlock: { students: 1200 },
      effects: { landmark: 1, happiness: { value: 1, radius: 5 } },
      paint: P({ wall: ['#7B7670', '#6A655F'], roof: 'none', roofColor: '', floors: 4, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'Pointed arches, a stern gargoyle and absolutely no shortcuts to the library.',
      desc: 'Gothic sculpture, 1 × 1: landmark +1; +1 happiness radius 5; no path needed.' }),
    row({ n: 85, name: 'Marble Muse', cost: 120000, upkeep: 300, wr: 3, unlock: { students: 1800, prestige: 15 },
      effects: { landmark: 1, happiness: { value: 1, radius: 5 } },
      paint: P({ wall: ['#EDEAE2', '#D8D2C4'], roof: 'none', roofColor: '', floors: 3, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'She holds a lyre and has seen every finals week since the founding.',
      desc: 'Classical sculpture, 1 × 1: landmark +1; +1 happiness radius 5; no path needed.' }),
    row({ n: 86, name: 'Bayou Ribbons', w: 2, h: 2, cost: 180000, upkeep: 450, wr: 3, unlock: { students: 2400 },
      effects: { landmark: 1, happiness: { value: 2, radius: 6 } },
      paint: P({ wall: ['#5E2CA5', '#4B2290'], roof: 'none', roofColor: '', floors: 3, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'Three steel loops that look like the river on a good day.',
      desc: 'Abstract sculpture, 2 × 2: landmark +1; +2 happiness radius 6; no path needed.' }),
    row({ n: 87, name: 'Horizon Ring', w: 2, h: 2, cost: 240000, upkeep: 500, wr: 3, unlock: { students: 3000, prestige: 25 },
      effects: { landmark: 1, happiness: { value: 2, radius: 6 } },
      paint: P({ wall: ['#C9D3DC', '#7E8C98'], roof: 'none', roofColor: '', floors: 3, windows: { cols: 0, rows: 0 }, decals: [], material: 'stone', accent: '#F5B700' }),
      why: 'A polished ring around a gold sun. Best photographed at four.',
      desc: 'Contemporary sculpture, 2 × 2: landmark +1; +2 happiness radius 6; no path needed.' })

  ];
  const catalog = {};
  for (const r of catalogList) catalog[r.id] = r;

  // ---------------------------------------------------------------------------
  // Tabs (GDD §11.2): Essentials first, then the nine tabs in n order
  // ---------------------------------------------------------------------------
  const TAB_NAMES = [['paths', 'Paths'], ['utilities', 'Utilities'], ['academic', 'Academic'], ['colleges', 'Colleges'], ['arts', 'Arts & Venues'], ['housing', 'Housing'], ['dining', 'Dining'], ['sports', 'Sports'], ['life', 'Life'], ['swamp', 'Swamp'], ['grounds', 'Grounds']];
  const tabs = [{ id: 'essentials', name: 'Essentials', rows: ['path', 'dorm', 'dining_hall', 'lecture_hall', 'poboy', 'quad', 'live_oak'] }];
  const TAB_ORDER = {
    academic: ['lecture_hall', 'library', 'engineering', 'coastal_institute'],
    colleges: ['univ_college', 'online_center', 'business_college', 'education_college', 'masscomm_school', 'humanities_college', 'art_college', 'music_college', 'ag_college', 'science_college', 'honors_college', 'grad_school', 'rotc_armory', 'law_center', 'vet_school'],
    arts: ['concert_hall', 'theatre', 'band_hall', 'art_gallery', 'nat_museum', 'computer_lab', 'ag_greenhouses', 'vet_hospital'],
    housing: ['bunkhouse', 'dorm', 'suites', 'res_tower', 'greek_house'],
    sports: ['practice_field', 'stadium', 'arena', 'golf_course'],
    utilities: ['substation', 'water_tower', 'generator', 'wastewater', 'cistern', 'recycling'],
    life: ['union', 'rec_center', 'health_center', 'campus_store', 'bus_depot', 'quad', 'parking'],
    grounds: ['live_oak', 'cypress', 'azalea', 'tiger_statue', 'sculpt_still', 'sculpt_mudbug', 'parade', 'sculpt_spire', 'locomotive', 'sculpt_muse', 'trainer_jet', 'sculpt_ribbons', 'sculpt_ring', 'bell_tower', 'tiger_habitat', 'rookery'] };   // P7: cheap → premium, then the towers and the Greek row
  for (const t of TAB_NAMES) {
    const ids = catalogList.filter(r => r.tab === t[0] && r.id !== 'founders_hall').map(r => r.id);
    const order = TAB_ORDER[t[0]];
    if (order) ids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (t[0] === 'paths') { const k = ids.indexOf('road_bridge'); if (k >= 0) { ids.splice(k, 1); ids.splice(ids.indexOf('road') + 1, 0, 'road_bridge'); } }   // water pass: the Road Bridge sits right after the Campus Road
    if (t[0] === 'swamp') { const k = ids.indexOf('dredge_fill'), c = ids.indexOf('canal'); if (k >= 0 && c >= 0) { ids.splice(k, 1); ids.splice(ids.indexOf('canal') + 1, 0, 'dredge_fill'); } }   // L3: Dredge & fill sits right after the canal
    tabs.push({ id: t[0], name: t[1], rows: ids });
  }

  // ---------------------------------------------------------------------------
  // Decal library (GDD §4 header + the extras the painter needs); 1× px
  // ---------------------------------------------------------------------------
  const decals = {
    clock: { w: 10, h: 10, anchor: 'side', frames: 1 },
    columns: { w: 40, h: 22, anchor: 'ground', frames: 1 },
    arcade: { w: 48, h: 16, anchor: 'ground', frames: 1 },
    awning: { w: 18, h: 6, anchor: 'side', frames: 1 },
    sign: { w: 14, h: 8, anchor: 'side', frames: 1 },
    vents: { w: 12, h: 6, anchor: 'roof', frames: 2 },
    tank: { w: 12, h: 14, anchor: 'roof', frames: 1 },
    masts: { w: 6, h: 40, anchor: 'ground', frames: 2 },
    stilts: { w: 48, h: 12, anchor: 'ground', frames: 1 },
    scaffold: { w: 48, h: 32, anchor: 'ground', frames: 1 },
    tarp: { w: 24, h: 12, anchor: 'roof', frames: 1 },
    boilpot: { w: 10, h: 10, anchor: 'ground', frames: 1 },
    dumpster: { w: 14, h: 8, anchor: 'ground', frames: 1 },
    cars: { w: 8, h: 5, anchor: 'ground', frames: 3 },
    pool: { w: 40, h: 20, anchor: 'ground', frames: 2 },
    dome: { w: 24, h: 14, anchor: 'roof', frames: 1 },
    dish: { w: 12, h: 10, anchor: 'roof', frames: 2 },
    pipes: { w: 32, h: 8, anchor: 'side', frames: 1 },
    impeller: { w: 12, h: 12, anchor: 'side', frames: 2 },
    fountain: { w: 16, h: 12, anchor: 'ground', frames: 3 },
    reeds: { w: 12, h: 10, anchor: 'ground', frames: 2 },
    flag: { w: 8, h: 14, anchor: 'roof', frames: 3 },
    banner: { w: 28, h: 8, anchor: 'side', frames: 1 },
    lights: { w: 4, h: 4, anchor: 'side', frames: 2 },
    letters: { w: 32, h: 8, anchor: 'side', frames: 1 },
    gourds: { w: 10, h: 12, anchor: 'roof', frames: 1 },
    truck: { w: 16, h: 8, anchor: 'ground', frames: 1 },
    airboat: { w: 16, h: 10, anchor: 'ground', frames: 1 },
    bleachers: { w: 48, h: 14, anchor: 'ground', frames: 1 },
    goalposts: { w: 8, h: 16, anchor: 'ground', frames: 1 },
    beacon: { w: 4, h: 6, anchor: 'roof', frames: 2 },
    plywood: { w: 12, h: 10, anchor: 'side', frames: 1 },
    burrow: { w: 6, h: 4, anchor: 'ground', frames: 1 },
    nest: { w: 8, h: 6, anchor: 'roof', frames: 1 },
    lookout: { w: 12, h: 24, anchor: 'ground', frames: 1 },
    couch: { w: 10, h: 6, anchor: 'roof', frames: 1 },
    crane: { w: 20, h: 16, anchor: 'roof', frames: 4 },
    jumbotron: { w: 24, h: 16, anchor: 'roof', frames: 4 }
  };

  // ---------------------------------------------------------------------------
  // Name pools (GDD §14.2)
  // ---------------------------------------------------------------------------
  const names = {
    halls: ['Boudreaux Hall', 'Fontenot Hall', 'Guidry Hall', 'Prejean Hall', 'Landry Hall', 'Broussard Hall', 'Toussaint Hall', 'Batiste Hall', 'Evangeline Hall', 'Acadiana Hall', 'Pontchartrain Hall', 'Atchafalaya Hall', 'Teche Hall', 'Sabine Hall', 'Vermilion Hall', 'Cane River Hall', 'Lafourche Hall', 'Calcasieu Hall', 'Tchefuncte Hall', 'Maurepas Hall'],
    towers: ['Pontchartrain Tower', 'Delacroix Tower'],
    dining: ['The Roux', 'Big Easy Eats', "Ma Tante's Kitchen", 'Tiger Boil', 'Étouffée Station'],
    poboy: ['Dressed & Pressed', 'Debris & Gravy', 'Fried Oyster Hut', "Tee-Boy's", "Nonc Pierre's", "Mama T's"],
    bunks: ['Cypress Bunks', 'Pirogue Bunks', 'Crawdad Bunks', 'Egret Bunks', 'Muskrat Bunks', 'Heron Bunks', 'Gar Bunks', 'Nutria Bunks'],
    suites: ['Magnolia Suites', 'Sweet Olive Suites', 'Camellia Suites', 'Jasmine Suites', 'Crape Myrtle Suites', 'Wisteria Suites'],
    greek: ['Kappa Gumbo Kappa', 'Delta Pirogue', 'Sigma Zydeco', 'Alpha Boudin Beta', 'Rougarou Row'],
    library: ['The Delphine Prudhomme Library'],
    union: ['Laissez Union'],
    engineering: ['Delta Dynamics Center'],
    institute: ['Marsh Lab at Pointe-aux-Chênes'],
    stadium: ['Bayou Field', 'Red Stick Stadium', 'The Cauldron', 'Cauldron Grand'],
    bellTower: ['Cypress Bell Tower'],
    leveeRun: ['The Great Wall of Boudreaux']
  };

  // ---------------------------------------------------------------------------
  // Students (GDD §14.1)
  // ---------------------------------------------------------------------------
  const students = {
    firstCajun: ['Beau', 'Remy', 'Thibault', 'Jean-Luc', 'Landry', 'Boone', 'Cyprien', 'Étienne', 'André', 'Achille', 'Jude', 'Toussaint', 'Ambrose', 'Bastien', 'Claude', 'Emile', 'Hollis', 'Jasper', 'Jules', 'Lucien', 'Marcel', 'Octave', 'Placide', 'Sébastien', 'Ulysse', 'Wade', 'Cécile', 'Delphine', 'Marguerite', 'Noelie', 'Odette', 'Amélie', 'Josée', 'Camille', 'Clothilde', 'Evangeline', 'Fleur', 'Geneviève', 'Ida', 'Jolie', 'Lisette', 'Magnolia', 'Mireille', 'Nadia', 'Ophelia', 'Perrine', 'Renée', 'Simone', 'Solange', 'Tallulah', 'Vivienne', 'Yvette', 'Zoé', 'Bijou', 'Coralie', 'Rosalie'],
    firstModern: ['Tyler', 'Kaitlyn', 'Jaylen', 'Brooklyn', 'DeShawn', 'Madison', 'Hunter', 'Kayla', 'Trey', 'Destiny', 'Marcus', 'Jasmine', 'Darius', 'Alyssa', 'Cedric', 'Monique', 'Kobe', 'Imani', 'Terrance', 'Keisha', 'Tanner', 'Tiana', 'Jamal', 'Aaliyah'],
    last: ['Boudreaux', 'Thibodeaux', 'Fontenot', 'Guidry', 'Landry', 'Hebert', 'Broussard', 'LeBlanc', 'Melancon', 'Arceneaux', 'Robichaux', 'Cormier', 'Breaux', 'Trahan', 'Babineaux', 'Bourgeois', 'Dupré', 'Toussaint', 'Batiste', 'Delacroix', 'Lafleur', 'Prejean', 'Mouton', 'Doucet', 'Savoie', 'Chauvin', 'Gautreaux', 'Comeaux', 'Benoit', 'Domingue', 'Ledet', 'Naquin', 'Picou', 'Rousseau', 'Simoneaux', 'Theriot', 'Vidrine', 'Champagne', 'Duplantis', 'Falgoust', 'Metoyer', 'Balthazar', 'Jolivette', 'Honoré', 'Ancelet', 'Sonnier', 'Fuselier', 'Ardoin', 'Malveaux', 'Guillory', 'Bellard', 'Cheramie', 'Terrebonne', 'Delahoussaye', 'Toups'],
    nicknames: ['Tee', 'Boo', 'Peanut', 'Catfish', 'Coco', 'T-Jean', 'Sha', 'Bébé', 'Skeeter', 'Crawdad', 'Nonc', 'T-Boy', 'Beaux', 'Tank', 'Pook', 'Boudin'],
    majors: ['Coastal Engineering', 'Petroleum Geology', 'Mass Comm', 'Kinesiology', 'Sugarcane Agronomy', 'Cajun French', 'Marine Biology', 'Hospitality (Gumbo Track)', 'Political Science ("Pre-Governor")', 'Nursing', 'Wildlife Management', 'Music (Accordion Performance)', 'Wetland Ecology', 'Sports Management'],
    hometowns: ['Thibodaux', 'Houma', 'Lafayette', 'Opelousas', 'Ville Platte', 'Breaux Bridge', 'Eunice', 'Mamou', 'Golden Meadow', 'Cut Off', 'Chalmette', 'Gretna', 'Plaquemine', 'New Roads', 'Natchitoches', 'Monroe', 'Shreveport', "somewhere in Texas, don't hold it against her."],
    quotes: [
      'Class was underwater again.',
      "The AC works. That's the bar.",
      'Saw a gator by the dumpster. He was polite about it.',
      'The mosquitoes have a syllabus.',
      "My dorm is sinking. Slowly. That's the good news.",
      'Zydeco Friday is the only reason I stayed.',
      'They put the parking lot in the cove. Again.',
      "Roux yawned at me. I think we're friends.",
      "The po'boy line is longer than the levee.",
      'Boil-water advisory day three. Coffee still fine.',
      'The Bell Tower rings at dusk. The frogs answer.',
      'Fireflies over the marsh tonight. Nobody went to the library.'
    ],
    modernShare: 0.25,
    nicknameShare: 0.12
  };

  // ---------------------------------------------------------------------------
  // Coaches (GDD §14.1), gators (§14), storms (§6.2)
  // ---------------------------------------------------------------------------
  const coaches = [
    { name: 'Bobby Cheramie', rep: 'has played in worse', style: 'balanced' },
    { name: 'Delphine Arceneaux', rep: 'runs the option and the boosters', style: 'ground' },
    { name: 'T-Boy Guidry', rep: 'recruits the bayou by pirogue', style: 'balanced' },
    { name: 'Marcus Batiste', rep: 'defense, gumbo, in that order', style: 'ground' },
    { name: 'Hollis Duplantis', rep: 'a clipboard and a grudge', style: 'balanced' },
    { name: 'Renée Fontenot', rep: 'won a bowl somewhere dry', style: 'balanced' },
    { name: 'Cedric Malveaux', rep: 'special teams evangelist', style: 'ground' },
    { name: 'Octave Robichaux', rep: 'older than the levee', style: 'ground' },
    { name: 'Imani Sonnier', rep: 'the analytics one', style: 'air' },
    { name: 'Wade Terrebonne', rep: 'yells in two languages', style: 'air' }
  ];
  const coachQuotes = [
    "We don't rebuild. We re-grade.",
    "We've played in worse.",
    'The humidity is undefeated. We are not the humidity.',
    'Special teams is a mindset. So is the levee.',
    "Magnolia State declines to host. We'll host.",
    'Our kicker practices on a boardwalk. Explains a lot.',
    'Defense wins championships. Pumps win Septembers.',
    "The field is dry. That's the game plan.",
    'I recruit by pirogue. The good ones live on the water.',
    'We go for it on fourth. The Marsh Mob insists.',
    'A gator on the fifty is a home-field advantage.',
    "Night game. Lights on. Swamp quiet. Then it isn't."
  ];
  // PLAN_V2 P1: the coaching staff — name pools per role (30 each; surnames repeat across roles on purpose), six styles,
  // ten reps and ten quotes per role. Candidates draw a name, a style, stars and a contract (sports.refreshCandidates).
  const staff = {
    roleNames: { hc: 'Head coach', oc: 'Offensive coordinator', dc: 'Defensive coordinator' },
    roleShort: { hc: 'HC', oc: 'OC', dc: 'DC' },
    roleStyles: { hc: ['ground', 'balanced', 'air'], oc: ['ground', 'balanced', 'air'], dc: ['stout', 'aggressive', 'bend'] },
    styles: {
      ground: { name: 'Ground', desc: 'Runs it between the tackles and bleeds the clock.' },
      balanced: { name: 'Balanced', desc: 'Takes what the defense gives, run or pass.' },
      air: { name: 'Air Raid', desc: 'Four wide, throws on first down, lives with the picks.' },
      stout: { name: 'Stout', desc: 'Stops the run first and makes you throw into the heat.' },
      aggressive: { name: 'Blitz-happy', desc: 'Brings pressure every down and hunts turnovers.' },
      bend: { name: "Bend-don't-break", desc: 'Gives up the short stuff, never the big play.' }
    },
    interim: { hc: 'Interim Staff', oc: 'Interim OC', dc: 'Interim DC' },
    poachers: ['Magnolia State', 'a Big Money program out west', 'the Crescent City pros', 'a dry-field school up north', 'Delta Tech', 'the Gulf Coast conference champion'],
    names: {
      hc: ['Bobby Cheramie', 'Delphine Arceneaux', 'T-Boy Guidry', 'Marcus Batiste', 'Hollis Duplantis', 'Renée Fontenot', 'Cedric Malveaux', 'Octave Robichaux', 'Imani Sonnier', 'Wade Terrebonne',
        'Beau Thibodeaux', 'Clovis Landry', 'Jermaine Broussard', 'Odile Hebert', 'Russ Boudreaux', 'Darnell LeBlanc', 'Pierre Melancon', 'Tasha Breaux', 'Alcide Richard', 'Monroe Picou',
        'Celestine Dugas', 'Junior Naquin', 'Lionel Toups', 'Yvette Comeaux', 'Hank Pellerin', 'Marcel Trahan', 'Rufus Babineaux', 'Lorena Champagne', 'Dewey Benoit', 'Ernest Savoie'],
      oc: ['Blaise Theriot', 'Kenny Bergeron', 'Simone Boudreaux', 'Anthony LeBlanc', 'Chase Fontenot', 'Rhett Guillory', 'Dominique Landry', 'Terrell Richard', 'Jolie Thibodeaux', 'Pete Cormier',
        'Mason Arceneaux', 'Lance Hebert', 'Desmond Guidry', 'Nolan Broussard', 'Camille Duplantis', 'Reggie Sonnier', 'Travis Melancon', 'Ashton Breaux', 'Leon Robichaux', 'Felix Dugas',
        'Gabe Pellerin', 'Isaiah Malveaux', 'Wyatt Trahan', 'Kirby Naquin', 'Sam Babineaux', 'Trey Comeaux', 'Louis Picou', 'Odette Savoie', 'Dale Champagne', 'Mitch Toups'],
      dc: ['Ray Thibodeaux', 'Darius Broussard', 'Joe Fontenot', 'Earl Guidry', 'Tommy Landry', 'Andre Richard', 'Buster LeBlanc', 'Vance Hebert', 'Lamar Boudreaux', 'Otis Arceneaux',
        'Cleo Malveaux', 'Jules Robichaux', 'Nate Duplantis', 'Perry Sonnier', 'Hollis Melancon', 'Ike Breaux', 'Rocky Dugas', 'Lucas Pellerin', 'Virgil Trahan', 'Amos Naquin',
        'Curtis Babineaux', 'Floyd Comeaux', 'Theo Picou', 'Marlon Savoie', 'Dub Champagne', 'Gus Toups', 'Sidney Cormier', 'Bernard Guillory', 'Hank Theriot', 'Elroy Bergeron']
    },
    reps: {
      hc: ['has played in worse', 'runs the option and the boosters', 'recruits the bayou by pirogue', 'defense, gumbo, in that order', 'a clipboard and a grudge',
        'won a bowl somewhere dry', 'special teams evangelist', 'older than the levee', 'the analytics one', 'yells in two languages'],
      oc: ['never met a screen pass he did not like', 'draws plays on po-boy wrappers', 'turned a walk-on into a 3,000-yard passer', 'has a trick play named after a gator', 'the tempo is the message',
        'calls the game from the box in a sweat towel', 'runs the counter until it works', 'scripted the first 15 at a high school powerhouse', 'quarterback whisperer, allegedly', 'believes in the fullback'],
      dc: ['blitzes on third and short out of spite', 'coaches tackling like a church sermon', 'the Marsh Mob chants his name', 'has not allowed a kick return since 2019', 'bends but swears he never breaks',
        'teaches the swim move at the boat launch', 'turnover chain made of crawfish', 'film room at 5 a.m., every day', 'two gaps, no excuses', 'quiet man, loud defense']
    },
    quotes: {
      hc: ["We don't rebuild. We re-grade.", "We've played in worse.", 'The humidity is undefeated. We are not the humidity.', 'Special teams is a mindset. So is the levee.', "Magnolia State declines to host. We'll host.",
        'Defense wins championships. Pumps win Septembers.', "The field is dry. That's the game plan.", 'I recruit by pirogue. The good ones live on the water.', 'We go for it on fourth. The Marsh Mob insists.', 'A gator on the fifty is a home-field advantage.'],
      oc: ['First down is a passing down. So is second.', 'If the box is loaded, the box is wrong.', 'Tempo is a weapon. So is a fullback.', 'We score in the rain. The rain can watch.', 'Every play is a touchdown that ran out of field.',
        'The quarterback is the offense. Protect him like a levee.', 'I do not punt on purpose.', 'Run the counter until they cry, then run it again.', 'Screens are free yards. We take free yards.', 'The clock is a myth until the fourth quarter.'],
      dc: ['Stop the run, then stop the pass, then stop the band.', 'Pressure finds the ball.', 'Bend all you want. Breaking is a choice.', 'Tackling is a courtesy we extend to the offense.', 'Third and long is my favorite restaurant.',
        'The ball belongs to us. They are borrowing it.', 'Two gaps, no excuses, no mercy.', 'We practice in the heat so the heat practices on them.', 'Every turnover is a crawfish on the chain.', 'Eleven hats on the ball. Then the ball is ours.']
    },
    text: {
      whyNo5: 'Why no 5★? Candidates top out at one star per 20 prestige (plus one reach candidate a star above who asks +60%). ',
      hint: 'At prestige {prestige}: up to {max}★ ({next} more prestige unlocks the next star).',
      hintMax: 'At prestige {prestige}: every star is on the table.',
      interim: 'Interim staff: no scheme, no contract, no buyout. Hire a coordinator below.',
      reach: 'reach', hireRefused: 'Hire refused — ', fireRefused: 'Fire refused — ',
      confirmFire: 'Click Fire again to confirm: {name} leaves, the buyout is {buyout} (50% of the remaining contract).',
      ocFit: 'Scheme fit: a {style} coordinator runs your {playbook} playbook (+{fit} to both offense units)', ocNoFit: 'No fit: coordinator runs {style}, your playbook is {playbook} ({perStar} per star over 2 still applies)',
      dcLine: 'Defense units {def} · the opponent coughs it up {to} more often',
      candidates: 'Candidates refresh each off-season (Dec 9) and after a firing.'
    }
  };
  const gatorNames = ['Big Al', 'Beignet', 'Marie', 'Chomp Chomp', "Ol' Frontenac", 'Tabasco', 'Professor Snaps', 'Étouffée', 'Tante Lou', 'Boudreaux Jr.', 'Mudbug', 'Sazerac', 'Gumbo', 'Praline'];
  const leGrand = 'Le Grand';
  const stormNames = ['Amélie', 'Boudin', 'Célestine', 'Delphine', 'Étienne', 'Fifolet', 'Gaspard', 'Hébert', 'Isidore', 'Josephine', 'Kingcake', 'Landry', 'Mirliton', 'Narcisse', 'Odile', 'Praline', 'Quenelle', 'Rémy', 'Satsuma', 'Thibodeaux', 'Ulysse', 'Violette', 'Wilhelmina', 'Xavier', 'Yvette', 'Zéphyrine'];

  // ---------------------------------------------------------------------------
  // Opponents and the season schedule (GDD §8, ARCH §4.2)
  // ---------------------------------------------------------------------------
  const opponents = {
    magnolia: { name: 'Magnolia State University', nick: 'Magnolias', rating: 78, colors: ['#1E7B3C', '#FFFFFF'], rival: true, crosstown: false, style: 'air', defBias: 3 },
    crescent: { name: 'Crescent City University', nick: 'Pelicans', rating: 70, colors: ['#1B3A6B', '#F4EEE2'], rival: false, crosstown: false, style: 'balanced', defBias: 2 },
    delta: { name: 'Delta A&M', nick: 'Catfish', rating: 62, colors: ['#5A4632', '#FDD023'], rival: false, crosstown: false, style: 'ground', defBias: 4 },
    gulfcoast: { name: 'Gulf Coast Tech', nick: 'Shrimpers', rating: 58, colors: ['#E0443E', '#FFFFFF'], rival: false, crosstown: false, style: 'air', defBias: -2 },
    atchafalaya: { name: 'Atchafalaya Polytechnic', nick: 'Bullfrogs', rating: 55, colors: ['#3F5E3A', '#9BAA8A'], rival: false, crosstown: false, style: 'ground', defBias: 1 },
    pineywoods: { name: 'Pineywoods State', nick: 'Loggers', rating: 52, colors: ['#7A4A1E', '#C9B47C'], rival: false, crosstown: false, style: 'ground', defBias: 0 },
    sabine: { name: 'Sabine River Baptist', nick: 'Prophets', rating: 45, colors: ['#8A1C2B', '#FFFFFF'], rival: false, crosstown: false, style: 'balanced', defBias: -2 },
    vermilion: { name: 'Vermilion College', nick: 'Cranes', rating: 40, colors: ['#B22222', '#F4EEE2'], rival: false, crosstown: false, style: 'air', defBias: -3 },
    redstick: { name: 'Red Stick College', nick: 'Ferrymen', rating: 35, colors: ['#2E6B5E', '#F5B700'], rival: false, crosstown: true, style: 'balanced', defBias: -4 }
  };
  const schedule = [
    { date: 'Aug 8', home: true, kind: 'regular' },
    { date: 'Sep 3', home: false, kind: 'regular' },
    { date: 'Sep 8', home: true, kind: 'regular' },
    { date: 'Oct 3', home: false, kind: 'regular' },
    { date: 'Oct 8', home: true, kind: 'homecoming' },
    { date: 'Nov 3', home: false, kind: 'regular' },
    { date: 'Nov 8', home: true, kind: 'rivalry' },
    { date: 'Dec 8', home: false, kind: 'bowl' }
  ];

  // ---------------------------------------------------------------------------
  // Football tables (PLAN_FOOTBALL pass A). Constant data only; the pass B/C engine and the
  // pass D–F UI/sprites/render consume them. Numbers live in params.sports.engine.
  // ---------------------------------------------------------------------------
  const FB_POS = ['QB', 'RB', 'WR', 'OL', 'DL', 'LB', 'DB', 'K'];
  // §14.1 pools reused: the male half of firstCajun (it lists the men before 'Cécile'), the men of firstModern, the nickname pool + football extras
  const FB_MODERN_MEN = ['Tyler', 'Jaylen', 'DeShawn', 'Hunter', 'Trey', 'Marcus', 'Darius', 'Cedric', 'Kobe', 'Terrance', 'Tanner', 'Jamal'];
  const football = {
    positions: FB_POS,
    // PLAN_FOOTBALL §2.1: the eight rated starters. field = players of that position on the field for a base play; depth = backups the roster keeps (flavor only).
    roster: {
      names: {
        first: students.firstCajun.slice(0, students.firstCajun.indexOf('Cécile')),
        modern: students.firstModern.filter(function (n) { return FB_MODERN_MEN.indexOf(n) >= 0; }),
        last: students.last,
        nick: students.nicknames.concat(['Big Tee', 'Slim', 'Hoss', 'Doux', 'Cap', 'Bam']),
        hometowns: students.hometowns,
        modernShare: 0.3, nickShare: 0.25
      },
      classes: ['Fr', 'So', 'Jr', 'Sr'],
      classWeights: [0.15, 0.25, 0.3, 0.3],
      // PLAN_V2 P2: the Roster / Recruiting tabs' copy (sports.roster / sports.prospects supply the numbers)
      text: {
        sides: { offense: 'Offense', defense: 'Defense' },
        walkOn: 'walk-on', dinged: 'dinged', backup: 'backup', starter: 'starter', free: 'free',
        noTeam: 'Starters arrive with the team: build a Practice Field.',
        seniors: 'Leaving next May', noSeniors: 'No seniors on the roster: nobody graduates next May.',
        emptyBackups: 'No backup at', walkOnStarters: 'Walk-ons starting at', dingedLine: 'Dinged this week',
        scholarships: 'Scholarships', perYear: '/yr', classLine: 'Roster by class',
        boardClosed: 'The recruiting board opens Dec 9: two prospects per position, up to 4 offense and 4 defense per class, each on a 4-year scholarship paid out of the athletics budget.',
        boardOpen: 'Sign up to {n} offense and {n} defense; they report Aug 5 as freshmen and a full position releases its weakest.',
        locks: 'Board locks Aug 5', locksIn: 'locks in {d} days', lockedToday: 'locks today',
        signedCounter: 'signed {a} of {n}', full: 'class full', history: 'Recruiting history', noHistory: 'No signings have arrived yet: sign prospects in December, they report Aug 5.',
        cardOpen: { kicker: 'Recruiting · off-season', title: 'The recruiting board is open', body: '{n} prospects, two per position, rated around {mean}. Sign up to {per} offense and {per} defense before Aug 5; each costs its scholarship every year for four years.' },
        cardClosing: { kicker: 'Recruiting · last call', title: 'The board locks in {d} days', body: '{signed} signed so far ({off} offense, {def} defense of {per} each). Unsigned prospects go elsewhere at the Aug 5 lock; sign nobody and the staff signs a class for you unless you switch that off.' },
        // roster cliff pass: the staff's lock-day signings (sports.autoSignBoard) and the Recruiting tab's toggle copy
        autoSign: { kicker: 'Newsflash · Recruiting', title: 'Coach signed the class for you', body: '{names} signed on the staff\'s call: {cost} a year in scholarships. Sign your own class in December, or switch the staff\'s signings off on the Recruiting tab.',
          toggle: 'Let the staff sign a class if I sign nobody', toggleOn: 'Staff signs up to {n} a side at the lock', toggleOff: 'Nobody signs unless you do' },
        walkOnFloor: 'Walk-ons rate at least {floor} at this prestige',
        open: 'Open the Recruiting tab', later: 'Later'
      },
      template: {
        QB: { label: 'Quarterback', plural: 'Quarterbacks', jersey: [1, 19], field: 1, depth: 2, build: 'lean', blurb: 'Reads the defense, takes the blame.' },
        RB: { label: 'Running back', plural: 'Running backs', jersey: [20, 49], field: 2, depth: 3, build: 'stock', blurb: 'Hits the hole like a pirogue hits a dock.' },
        WR: { label: 'Receiver', plural: 'Receivers', jersey: [80, 89], field: 3, depth: 4, build: 'lean', blurb: 'Hands like a crab trap.' },
        OL: { label: 'Offensive line', plural: 'Offensive line', jersey: [50, 79], field: 5, depth: 4, build: 'big', blurb: 'The levee. Nobody gets through.' },
        DL: { label: 'Defensive line', plural: 'Defensive line', jersey: [90, 99], field: 4, depth: 4, build: 'big', blurb: 'Collapses the pocket like a bad levee.' },
        LB: { label: 'Linebacker', plural: 'Linebackers', jersey: [40, 59], field: 3, depth: 3, build: 'stock', blurb: 'Hits first, asks questions over gumbo.' },
        DB: { label: 'Defensive back', plural: 'Defensive backs', jersey: [20, 39], field: 4, depth: 4, build: 'lean', blurb: 'Reads the route, steals the ball.' },
        K: { label: 'Kicker/punter', plural: 'Kickers', jersey: [1, 19], field: 1, depth: 1, build: 'lean', blurb: 'Practices on a boardwalk. Explains a lot.' }
      }
    },
    // PLAN_FOOTBALL §2.3 recruiting board: archetypes the board draws from. ratingBias adds to the drawn rating (clamped by params), costMult scales the price.
    prospects: {
      posWeights: { QB: 1.2, RB: 1, WR: 1, OL: 1, DL: 1, LB: 0.8, DB: 1, K: 0.5 },
      archetypes: [
        { id: 'gunslinger', pos: 'QB', title: 'Bayou Gunslinger', blurb: 'Throws off the wrong foot and never misses.', ratingBias: 2, costMult: 1.3 },
        { id: 'gameManager', pos: 'QB', title: 'Game Manager', blurb: 'Never loses it. Never wins it alone either.', ratingBias: -2, costMult: 0.8 },
        { id: 'workhorse', pos: 'RB', title: 'Cane-Field Workhorse', blurb: 'Carries it forty times and asks for more.', ratingBias: 0, costMult: 1 },
        { id: 'burner', pos: 'RB', title: 'Delta Burner', blurb: 'Fast enough to outrun the humidity.', ratingBias: 2, costMult: 1.2 },
        { id: 'deepThreat', pos: 'WR', title: 'Deep Threat', blurb: 'Lives behind the secondary.', ratingBias: 1, costMult: 1.1 },
        { id: 'possession', pos: 'WR', title: 'Possession Receiver', blurb: 'Catches everything in traffic.', ratingBias: -1, costMult: 0.9 },
        { id: 'pancake', pos: 'OL', title: 'Pancake Artist', blurb: 'Flattens people like a Sunday breakfast.', ratingBias: 1, costMult: 1.1 },
        { id: 'leveeTackle', pos: 'OL', title: 'Levee Tackle', blurb: 'Immovable. Quiet. Eats a lot.', ratingBias: -1, costMult: 0.85 },
        { id: 'edgeRusher', pos: 'DL', title: 'Edge Rusher', blurb: 'Arrives at the quarterback before the snap does.', ratingBias: 2, costMult: 1.25 },
        { id: 'nose', pos: 'DL', title: 'Nose Tackle', blurb: 'Takes up two gaps and a parking space.', ratingBias: -1, costMult: 0.85 },
        { id: 'mike', pos: 'LB', title: 'Marsh Mike', blurb: 'Hits first, tackles second, talks all game.', ratingBias: 1, costMult: 1 },
        { id: 'ballhawk', pos: 'DB', title: 'Ballhawk', blurb: 'Steals passes like a raccoon at a crawfish boil.', ratingBias: 2, costMult: 1.2 },
        { id: 'shutdown', pos: 'DB', title: 'Shutdown Corner', blurb: 'Takes the other team\'s best and sends him home.', ratingBias: 1, costMult: 1.1 },
        { id: 'swampBoot', pos: 'K', title: 'Swamp Boot', blurb: 'Kicked on a boardwalk; now he kicks anywhere.', ratingBias: 0, costMult: 0.9 }
      ]
    },
    // PLAN_FOOTBALL §2.2 formations: pos[i] is the role at xy[i] = [x, y] in yards from the line of scrimmage / ball spot
    // (x along the attack axis, offense faces +x, negative = behind the ball; y across the field, 0 = the ball's hash; the field is 53 yd wide).
    // Mirrored by the renderer for the away side. 11 entries each; `roles` maps a role to the rated position that draws its sprite look.
    roles: { QB: 'QB', RB: 'RB', FB: 'RB', KR: 'RB', WR: 'WR', TE: 'WR', LT: 'OL', LG: 'OL', C: 'OL', RG: 'OL', RT: 'OL', LS: 'OL', BLK: 'OL', DE: 'DL', DT: 'DL', RSH: 'DL', LB: 'LB', PP: 'LB', CB: 'DB', S: 'DB', NB: 'DB', GN: 'DB', WNG: 'DB', PR: 'DB', COV: 'DB', K: 'K', P: 'K', H: 'K' },
    formations: {
      iform: { side: 'off', pos: ['QB', 'FB', 'RB', 'LT', 'LG', 'C', 'RG', 'RT', 'TE', 'WR', 'WR'], xy: [[-1, 0], [-4, 0], [-7, 0], [0, -4], [0, -2], [0, 0], [0, 2], [0, 4], [0, 6], [0, -20], [0, 18]] },
      shotgun: { side: 'off', pos: ['QB', 'RB', 'LT', 'LG', 'C', 'RG', 'RT', 'WR', 'WR', 'WR', 'TE'], xy: [[-5, 0], [-5, 3], [0, -4], [0, -2], [0, 0], [0, 2], [0, 4], [0, -22], [0, 20], [0, 12], [0, -6]] },
      punt: { side: 'kick', pos: ['P', 'PP', 'LS', 'LT', 'LG', 'RG', 'RT', 'BLK', 'BLK', 'GN', 'GN'], xy: [[-14, 0], [-4, 0], [0, 0], [0, -4], [0, -2], [0, 2], [0, 4], [0, -6], [0, 6], [0, -24], [0, 24]] },
      fieldGoal: { side: 'kick', pos: ['H', 'K', 'LS', 'LG', 'RG', 'LT', 'RT', 'BLK', 'BLK', 'TE', 'TE'], xy: [[-7, 0], [-9, -1], [0, 0], [0, -2], [0, 2], [0, -4], [0, 4], [0, -6], [0, 6], [0, -8], [0, 8]] },
      kickoff: { side: 'kick', pos: ['K', 'COV', 'COV', 'COV', 'COV', 'COV', 'COV', 'COV', 'COV', 'COV', 'COV'], xy: [[-4, 0], [0, -24], [0, -19], [0, -14], [0, -9], [0, -4], [0, 4], [0, 9], [0, 14], [0, 19], [0, 24]] },
      victory: { side: 'off', pos: ['QB', 'RB', 'LT', 'LG', 'C', 'RG', 'RT', 'TE', 'WR', 'WR', 'FB'], xy: [[-2, 0], [-4, 2], [0, -4], [0, -2], [0, 0], [0, 2], [0, 4], [0, 6], [-1, -8], [-1, 8], [-4, -2]] },
      d43: { side: 'def', pos: ['DE', 'DT', 'DT', 'DE', 'LB', 'LB', 'LB', 'CB', 'CB', 'S', 'S'], xy: [[1, -3], [1, -1], [1, 1], [1, 3], [4, -5], [4, 0], [4, 5], [1, -20], [1, 20], [10, -7], [10, 7]] },
      nickel: { side: 'def', pos: ['DE', 'DT', 'DT', 'DE', 'LB', 'LB', 'CB', 'CB', 'NB', 'S', 'S'], xy: [[1, -3], [1, -1], [1, 1], [1, 3], [4, -3], [4, 3], [1, -22], [1, 20], [6, -12], [10, -7], [10, 7]] },
      puntReturn: { side: 'def', pos: ['RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'WNG', 'WNG', 'PR'], xy: [[1, -14], [1, -10], [1, -6], [1, -2], [1, 2], [1, 6], [1, 10], [1, 14], [8, -12], [8, 12], [45, 0]] },
      fgBlock: { side: 'def', pos: ['RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH', 'RSH'], xy: [[1, -10], [1, -8], [1, -6], [1, -4], [1, -2], [1, 0], [1, 2], [1, 4], [1, 6], [1, 8], [1, 10]] },
      kickoffReturn: { side: 'def', pos: ['BLK', 'BLK', 'BLK', 'BLK', 'BLK', 'BLK', 'BLK', 'BLK', 'BLK', 'KR', 'KR'], xy: [[10, -16], [10, -8], [10, 0], [10, 8], [10, 16], [20, -18], [20, -6], [20, 6], [20, 18], [40, -6], [40, 6]] }
    },
    // PLAN_FOOTBALL §2.2/§2.3 play-by-play text. Placeholders: {off} {def} nicknames of the team with / without the ball ·
    // {qb} {rb} {wr} {k} {dl} {lb} {db} player last names · {yds} yards gained/lost and {d} kick distance (positive numbers) · {spot} reads "the MAG 38" / "own 20".
    // `reaction` lines are crowd/sideline color appended after BSU plays (good = BSU gains, bad = BSU loses).
    phraseVars: ['off', 'def', 'qb', 'rb', 'wr', 'k', 'dl', 'lb', 'db', 'yds', 'd', 'spot'],
    phrases: {
      run: [
        '{rb} up the gut for {yds}. Steady as a bayou current.',
        '{rb} keeps it on the ground, {yds} yards. Mais, that is football.',
        'Handoff to {rb}, picks up {yds} and a mouthful of turf.',
        '{rb} finds a seam for {yds}. The line earned its gumbo.',
        '{rb} off tackle for {yds}. Nothing fancy, nothing wasted.',
        '{rb} grinds out {yds}. Slow roux, good roux.',
        '{rb} cuts back for {yds}. The {def} got there late.',
        '{rb} bounces outside for {yds}. A pirogue\'s pace, but forward.'
      ],
      runStuff: [
        '{rb} stuffed at the line by {lb}. Hardly a gain.',
        '{lb} meets {rb} in the hole. No room, cher.',
        'Nowhere to go for {rb}. The {def} closed the door.',
        '{rb} met at the line, a yard or less. The {def} say no.',
        '{dl} shuts the gap. {rb} goes nowhere.'
      ],
      runLoss: [   // qa pass 3: a carry that loses yards (the stuff table read every loss as "hardly a gain")
        '{lb} blows it up. {rb} dropped for a loss of {yds}.',
        '{rb} swallowed up behind the line. Minus {yds}.',
        '{dl} is in the backfield before the handoff. {rb} loses {yds}.',
        'Nowhere to run. {rb} turned back for a loss of {yds}, cher.'
      ],
      runBig: [
        '{rb} breaks free! {yds} yards before anyone remembers to tackle.',
        '{rb} is loose for {yds}. Somebody call the fire department.',
        'The hole opens like the Atchafalaya at flood stage. {rb} for {yds}!',
        '{rb} hits the corner and goes {yds} yards. Cher, he was gone.',
        'Missed tackle, and {rb} is off for {yds}. Laissez les bons temps rouler.',
        '{rb} outruns everybody for {yds}. The {def} are still looking.'
      ],
      passComplete: [
        '{qb} to {wr}, {yds} yards. Smooth as étouffée.',
        '{qb} hits {wr} on the slant for {yds}.',
        'Quick out to {wr}, {yds} yards. Chains moving.',
        '{qb} stands tall and finds {wr} for {yds}.',
        '{wr} makes the catch in traffic, {yds} yards. Hands like a crab trap.',
        '{qb} checks down to {wr} for {yds}. Patience pays.',
        '{wr} on the crossing route for {yds}. Wide open as the marsh.',
        '{qb} over the middle to {wr}, {yds} yards.'
      ],
      passLoss: [   // qa pass 3: a completion behind the line (the gain table read "for 2" on a loss of 2)
        '{qb} dumps it to {wr}, who is dropped for a loss of {yds}.',
        'Screen to {wr}. {lb} sniffs it out, loss of {yds}.',
        '{wr} catches it behind the line and {db} wraps him up. Minus {yds}.',
        'Swing pass to {wr}. The {def} were waiting. Loss of {yds}.'
      ],
      passZero: [   // qa pass 3: a completion for no gain
        '{qb} to {wr} at the line of scrimmage. No gain.',
        '{wr} catches it and {db} is right there. Nothing doing.',
        'Quick hitch to {wr}, stopped where he caught it.',
        '{qb} finds {wr}, but {lb} closes before he can turn. No gain.'
      ],
      passBig: [
        '{qb} airs it out to {wr}! {yds} yards. Hold your hat.',
        'Deep ball, and {wr} hauls it in. {yds} yards. Mais, look at that.',
        '{wr} goes over the top of {db}. {yds} yards of pure lagniappe.',
        '{qb} launches it, {wr} outruns the secondary for {yds}.',
        'Play-action, and {wr} is behind everyone. {yds} yards!',
        '{qb} slings it deep. {wr} makes the grab, {yds} yards. Somebody ring something.'
      ],
      passIncomplete: [
        '{qb} throws it away. Better than a sack, cher.',
        '{qb} to {wr}, but {db} gets a hand in. Incomplete.',
        'Incomplete. {wr} and the ball were not on speaking terms.',
        '{qb} overthrows {wr}. The mosquitoes could have caught that one.',
        '{wr} drops it. The humidity gets the blame.',
        'Batted down at the line by {dl}. Incomplete.',
        '{qb} under pressure, ball sails out of bounds.',
        'Incomplete. {db} had {wr} wrapped like a tamale.'
      ],
      sack: [
        '{dl} gets home! {qb} goes down for a loss of {yds}.',
        'Sack! {dl} swallows {qb} whole. Loss of {yds}.',
        '{qb} never had a chance. {dl} drops him for {yds} yards.',
        'The pocket collapses like a bad levee. {dl} with the sack, minus {yds}.',
        '{dl} comes off the edge and {qb} is down. Minus {yds}.',
        'Sack by {dl}. {qb} will feel that in the morning.'
      ],
      punt: [
        'Punt. {k} booms one {d} yards, ball at {spot}.',
        '{k} sends it {d} yards. Field position is its own kind of gumbo.',
        'Three and out. {k} punts {d} yards to {spot}.',
        '{k} hangs one {d} yards. Ball at {spot}. Nicely done.',
        'Punt team trots out. {k} kicks it {d}, ball at {spot}.',
        '{k} gets off a {d}-yard punt. The swamp wind helped a little.'
      ],
      fgGood: [
        '{k} from {d}. Good! Bells.',
        'Field goal is good from {d}. {k} threads it.',
        '{k} splits the uprights from {d}. Bon temps!',
        '{d} yards, right down the middle. {k} makes it look like a Sunday stroll.',
        'Kick is up, kick is good. {k}, {d} yards. Three on the board.',
        '{k} nails it from {d}. Even the gators looked up.',
        'Good from {d}! {k} earns his plate lunch.',
        'Three more. {k} from {d} never wavers.'
      ],
      fgMiss: [
        '{k} from {d}... no good. Wide right, wide left, wide everywhere.',
        'The {d}-yard try sails wide. Sad trombone.',
        'No good! {k} hooks it from {d}. The pelicans look away.',
        'Doinked off the upright. {k} from {d}. So close, cher.',
        '{k} misses from {d}. The ball hit nothing but regret.',
        'Short! {d} yards was just too far for {k}.',
        'Blocked! {dl} gets a hand on the kick.'
      ],
      interception: [
        'Picked off! {db} steps in front and takes it from {qb}.',
        '{qb} stares down {wr}. {db} jumps it. Interception.',
        'Interception. {db} reads {qb} like a menu.',
        'Tipped, and {db} cradles it. Intercepted.',
        'That ball was meant for {wr}. {db} had other ideas.',
        '{qb} forces it into coverage and pays for it. {db} with the pick.',
        'Intercepted by {db}. Somebody\'s grandmother is yelling at the radio.',
        '{db} jumps the route. Gone. Turnover.'
      ],
      fumble: [
        'Fumble! {rb} loses it and the {def} fall on it.',
        'Ball\'s out! {def} recover. Turnover.',
        '{rb} gets stripped. The ball bounces like a crawfish in a skillet. {def} ball.',
        'Loose ball, and the {def} come up with it. Mais non.',
        '{lb} rips it loose from {rb}. Turnover.',
        'Fumble on the exchange, {def} pounce.',
        '{rb} puts it on the turf and the {def} take it.'
      ],
      touchdownRun: [
        '{rb} punches it in! Touchdown {off}.',
        '{rb} into the end zone from {yds}. Touchdown! Bells and boudin.',
        'Touchdown! {rb} dives across the line from {yds}.',
        '{rb} walks in untouched, {yds} yards. Somebody fire a cannon.',
        '{rb} bulls over the goal line. Six points. Laissez les bons temps rouler.',
        'Handoff, hole, end zone. {rb} scores from {yds}.',
        '{rb} crosses the goal line. The scoreboard operator is already smiling.'
      ],
      touchdownPass: [
        '{qb} throws a touchdown to {wr}! {yds} yards.',
        '{wr} in the end zone! {qb} hits him from {yds}. Touchdown {off}.',
        '{qb} lofts it, {wr} hauls it down, six points. {yds} yards.',
        'Touchdown! {wr} goes up and gets it, {yds} yards from {qb}.',
        '{qb} finds {wr} wide open as the marsh. {yds}-yard touchdown.',
        'Corner fade, and {wr} makes the grab. Touchdown, {yds} yards.',
        '{qb} to {wr} for six! Fireworks, probably.'
      ],
      twoPointGood: [
        'Two-point try is GOOD! {off} goes for it and gets it.',
        'They go for two... and get it! Mais, what a call.',
        'Two points! {qb} sneaks it across.',
        '{off} gambles on two and cashes in. Lagniappe!',
        'Conversion good. Two points and a big breath.',
        '{qb} finds {wr} for the two-point conversion. Cold-blooded.'
      ],
      twoPointFail: [
        'Two-point try fails. The {def} hold the line.',
        'No good! The conversion is stuffed short.',
        '{off} goes for two and comes up empty. Heavy sigh.',
        'Two-point pass falls incomplete. Back to the sideline.',
        'The {def} stop the try. The extra point was right there, cher.',
        'Stopped! The gamble does not pay. Not today.'
      ],
      reaction: {
        good: [
          'The Marsh Mob erupts.',
          'Bells ring across campus.',
          'Roux yawns approvingly.',
          'The student section does the gator chomp.',
          'Somewhere a boudin vendor is dancing.',
          'The brass band answers with a sting.'
        ],
        bad: [
          'A hush falls over the Marsh Mob.',
          'Sad trombone near the tailgates.',
          'Coach studies the clipboard like it owes him money.',
          'Even the gators look embarrassed.',
          'The Marsh Mob mutters in two languages.'
        ]
      }
    },
    // PLAN_V2 P3: the athletics budget and the tabbed Season panel (ui_panels.js reads these; numbers live in params.sports.budget)
    budget: {
      tabs: [['overview', 'Overview'], ['staff', 'Staff'], ['roster', 'Roster'], ['recruiting', 'Recruiting'], ['schedule', 'Schedule'], ['records', 'Records']],
      title: 'Athletics budget',
      sources: { base: 'Base allocation', revenue: 'Share of last season\'s gate', prestige: 'Prestige', boosters: 'Booster donations', topUp: 'University top-up' },
      lines: { coach: 'Head coach salary', oc: 'Offensive coordinator', dc: 'Defensive coordinator', coaching: 'Coaching spend', signings: 'Signed prospects', players: 'Player scholarships', upkeep: 'Venue upkeep share', homecoming: 'Homecoming' },
      topUpFx: 'Moves university cash to athletics each Jan 1 (raising it mid-year moves the difference now). Athletics spends draw on that fund first.',
      boostersFx: 'Boosters give after a season of 7 wins or more.',
      overBudget: 'Over budget: cut the coaching spend or raise the top-up.',
      comingSoon: 'Coordinators coming soon',
      ocLabel: 'Offensive coordinator', dcLabel: 'Defensive coordinator', hcLabel: 'Head coach',
      ledgerLabel: 'Athletics top-up'
    }
  };

  // ---------------------------------------------------------------------------
  // Calendar (ARCH §4.2 map; festival copy GDD §14.3 verbatim)
  // ---------------------------------------------------------------------------
  const calendar = {
    dates: {
      'Jan 1': ['newYear', 'subsidence', 'foundersDay'],
      'Jan 5': ['semester', 'tuition1'],
      'Jan 10': ['springLock'],
      'Feb 6': ['mardiGrasStart'],
      'Feb 8': ['parade'],
      'Feb 9': ['firstGator'],
      'Mar 1': ['crawfishStart', 'azaleas'],
      'Mar 5': ['tuition2'],
      'Mar 25': ['riverTicker'],
      'Apr 1': ['highWaterStart'],
      'Apr 5': ['crawfishBoil', 'scriptedCell'],
      'May 5': ['graduation', 'attrition'],
      'May 6': ['summer'],
      'Jun 1': ['hurricaneSeason', 'obj11'],
      'Jul 1': ['stateFunding'],
      'Jul 2': ['amelie'],
      'Aug 1': ['boudin'],
      'Aug 5': ['fallLock', 'tuition1', 'recruit', 'semester'],
      'Oct 5': ['tuition2'],
      'Oct 7': ['bonfire'],
      'Oct 8': ['homecoming'],
      'Dec 1': ['finals'],
      'Dec 9': ['leveeBonfires'],
      'Dec 10': ['attrition'],
      'Dec 11': ['break']
    },
    festivals: [
      { id: 'mardiGras', start: 'Feb 6', end: 'Feb 8', text: "Classes are technically in session. Nobody is technically in class. The Krewe of Roux rolls down the longest road at Dusk on the 8th; with a Student Union it's three floats and the Bayou Brass, who learned their part yesterday. Beads land on the Bell Tower. The gators have noticed the trash." },
      { id: 'crawfish', start: 'Mar 1', end: 'Apr 10', text: "Forty sacks, sixty pounds of corn, a hundred pounds of potatoes, and a suspicious amount of cayenne. If your Dining Hall dumpster is fenced, the gators watch from behind the wire. If it isn't, the gators attend." },
      { id: 'graduation', start: 'May 5', end: 'May 5', text: 'Caps in the air, mosquitoes in the cap. 22% of your students become alumni, and alumni write checks.' },
      { id: 'homecoming', start: 'Oct 7', end: 'Oct 8', text: "A bonfire on the quad, alumni on the riverbank, and the Marsh Mob louder than the Cauldron's engineers thought was structurally advisable." },
      { id: 'firstNightGame', start: '', end: '', text: "The Cauldron's lights come on for the first time and the swamp goes quiet. Then it doesn't." },
      { id: 'leveeBonfires', start: 'Dec 9', end: 'Dec 9', text: 'Bonfires on every levee run to light the way for Papa Noël. Your flood defense is also your best party. Happiness scales with the length of the wall you built.' },
      { id: 'foundersDay', start: 'Jan 1', end: 'Jan 1', text: "The Chancellor's annual recap. What flooded, who won, what's sinking." }
    ]
  };

  // ---------------------------------------------------------------------------
  // The 62 ticker lines (GDD §14.4 verbatim; index 0 = line 1) and their kinds
  // ---------------------------------------------------------------------------
  const ticker = [
    'Facilities crew reports a gator sunning on the culvert. Crew reports it back.',
    'Tropical wave off Africa has forecasters "mildly interested."',
    'Mosquito index: BIBLICAL. Student Health recommends long sleeves and prayer.',
    'Le Grand spotted at the cypress lake. He has been offered a scholarship.',
    'Parking Services issued {n} tickets today. Campus has {cars} cars.',
    'Levee inspection finds a nutria burrow "the size of a sophomore."',
    'The Marsh Mob has been asked to stop shaking the seismograph. The Marsh Mob has declined.',
    'Zydeco Friday: accordion audible in three parishes.',
    'Cypress trees turn orange; students confirm it\'s "fall, technically."',
    'Heat index {hi}. The quad\'s live oaks now have a waiting list.',
    'Crawfish boil draws {n} attendees and one uninvited reptile.',
    'Chancellor\'s office clarifies that "Geaux" is not a typo.',
    'Heron nesting season begins in the Preserve. Please do not name them.',
    'State legislature praises BSU\'s ecology. State legislature asks about the football score.',
    'Fog advisory: campus visibility reduced to "vibes."',
    'Brownout: labs dark, dorms warm, tempers warmer.',
    'Pump Station {n} running at full tilt. Engineers describe the sound as "reassuring."',
    'Pump Station {n} offline. Reason: the pump station flooded.',
    'Tailgate city population briefly exceeds enrollment.',
    'Roux yawned during {opp}\'s fight song. Analysts call it "a statement."',
    'Wildlife Officer relocates {gator} for the fourth time this month. {gator} files appeal.',
    'Storm surge overtops the south levee. Boardwalk now technically a dock.',
    'Tuition increase announced. Applicants describe reaction as "hmm."',
    'Fireflies over the marsh tonight. Astronomy Club cancels stargazing to watch bugs.',
    'Cold snap kills mosquitoes. Campus throws a parade for the cold snap.',
    '{hall} on wet ground has sunk a foot. Residents now "closer to nature."',
    'Coastal Studies Institute publishes paper: "The Campus Is Sinking (But So Is Everything)."',
    'Gator in the pool. Rec Center closed. Gator awarded the lap-swim record.',
    'Magnolia State\'s mascot spotted on campus. Roux unbothered.',
    'Homecoming bonfire "larger than permitted, smaller than legendary."',
    'Semester underway: 91% attendance, 9% "checking on the levee."',
    'A pelican has taken up residence on the Water Tower and refuses interviews.',
    'First-year students learn to pronounce "Atchafalaya." Second-year students stop trying.',
    'Night game forecast: clear skies, 78°F, 100% chance of goosebumps.',
    'Retention pond stocked with bream. Mosquitoes stocked with regret.',
    'Faculty Senate requests more parking. Parking Services requests more tickets.',
    'Spoonbills circle the Preserve at dawn; the Marketing office cries.',
    'Late-night po\'boy line reaches the Bell Tower. Bell Tower adds a second window.',
    'Hurricane {storm} cone narrows. Campus discovers what "gap in the levee" means.',
    'Cajun French class oversubscribed; "mais la" now the official campus greeting.',
    'Graduation: {n} seniors toss caps. One cap retrieved from a gator. Gator "kept it."',
    'Coach declines to comment on the loss, comments extensively on the humidity.',
    'BSU {w}, {opp} {l} — FINAL. Bells ring until someone finds the off switch.',
    '{opp} {w}, BSU {l} — FINAL. Sad trombone reported near Greek Row.',
    'Hurricane {storm} downgraded to "a mess."',
    'Athletic Director: "We\'ve played in worse." Weather Service: "You have not."',
    '{storm} has passed. Campus mostly here. Dining Hall serving hurricane gumbo.',
    'Subsidence survey complete. Findings: "Yes."',
    'Someone painted the Golden Pirogue purple. The Golden Pirogue was already purple.',
    'Roux is loose. Roux is fine. Roux is at the Dining Hall.',
    'Students cut a desire path across the quad. Facilities calls it "a suggestion."',
    'Naming rights sold: {hall} is now Boudreaux Petroleum Hall. The {family} family is "processing."',
    'Levee bonfires lit for Papa Noël. Pump Station {n} "feels seen."',
    'Blackout day 3. Freshmen have discovered stars.',
    'State Disaster Grant approved. Check is "in the mail." Mail is "flooded."',
    'Chancellor\'s Founders\' Day address: "We are still here. The water is also still here."',
    'Levee inspection finds a nutria burrow at ({x}, {y}). Facilities describes it as "a sophomore-sized problem."',
    'Boil-water advisory. Dining Hall boils everything anyway.',
    'The Cajun Navy has arrived. It brought sandwiches.',
    '{pos} {name} ({hometown}): {stat}. {opp} "had questions."',
    'Coach {coach} is going for it. The Marsh Mob approves. The Athletic Director is "watching."',
    'Tropical Storm Amélie fizzled in the Gulf. The new levee "did not fizzle."'
  ];
  const TICKER_KIND_SETS = {
    water: [17, 18, 22, 26, 48],
    wildlife: [1, 4, 6, 13, 21, 24, 28, 29, 32, 35, 37, 50, 57],
    money: [5, 23, 36, 52, 55],
    danger: [3, 16, 39, 45, 54, 58],
    sports: [7, 19, 20, 42, 43, 44, 46, 49, 60, 61],
    event: [2, 8, 9, 11, 12, 14, 15, 25, 30, 31, 33, 34, 38, 40, 41, 47, 53, 56, 59, 62],
    info: [10, 27, 51]
  };
  const tickerKinds = {};
  for (const kind of Object.keys(TICKER_KIND_SETS)) for (const n of TICKER_KIND_SETS[kind]) tickerKinds[n] = kind;
  const TICKER_KIND_LIST = Object.keys(TICKER_KIND_SETS);

  // ---------------------------------------------------------------------------
  // Objectives (GDD §10.1–10.2); every card text ≤ 12 words
  // ---------------------------------------------------------------------------
  const GRANT = { grant: 50000 }, PRESTIGE2 = { prestige: 2 };
  function obj(kind, title, text, teaches, showMe, reward, deadlineText) {
    return { kind: kind, title: title, text: text, reward: reward, teaches: teaches, showMe: showMe || 'target', deadlineText: deadlineText || '' };
  }
  const I = OBJ.INTERRUPT, BG = OBJ.BACKGROUND;
  const objectives = {
    '1': obj(I, "Place Founders' Hall", "Place Founders' Hall on the ridge.", 'Place', 'plot', GRANT),
    '2': obj(I, 'Drag a path to the Pirogue Landing', 'Drag a path from the front door to the Pirogue Landing.', 'Path', 'landing', GRANT),
    '3': obj(I, 'Build a Dorm and a Dining Hall', 'Build a Dorm and a Dining Hall.', 'House, feed', 'target', GRANT),
    '4': obj(I, 'Dig a canal from the low spot to the bayou', 'Dig a canal from the low spot to the bayou.', 'Drain', 'cove', GRANT),
    '5': obj(I, 'Keep the lights on', 'Keep the lights on: a Substation and a Water Tower.', 'Light', 'crown', GRANT),
    '6': obj(I, 'Plant 5 Live Oaks along a path', 'Plant 5 Live Oaks along a path.', 'Shade is life; oaks are the cheapest happiness', 'target', GRANT),
    '7': obj(I, 'Lay a 10-tile Campus Road: the parade route', 'Lay a 10-tile Campus Road. The Krewe of Roux needs it.', 'Roads and their −1 to adjacent dorms; festivals; the Postcard; the parade is the reward for an action, not a wait', 'target', GRANT),
    '8': obj(BG, 'Reach 500 students by the fall lock', 'Reach 500 students by the fall lock.', 'Beds are the bottleneck; the ridge is full: the cove-or-pilings choice, made before Célestine', 'crown', PRESTIGE2, 'by Aug 5'),
    '9': obj(I, 'Something in the water', "Fence the Dining Hall's water edge, or place a Wildlife Post.", 'Gator counterplay; Fence and Post pips; the gator chip in the alert strip', 'target', GRANT),
    '10': obj(I, 'Standing water', 'Get the campus mosquito index below 0.3.', 'Pond / Abatement / Bat House pips; K overlay', 'target', GRANT),
    '11': obj(I, 'Hold the line', 'Close the cove mouth with a Levee. Put a Pump inside.', 'Water inside a levee needs a pump; the gap detector runs live on the card; 8–16 levee tiles', 'ring', GRANT),
    '11a': obj(I, 'Amélie', 'Watch: Tropical Storm Amélie fills the ring. The pump drains it.', 'The ring works, or the gap shows; "Amélie fizzled in the Gulf" becomes true', 'ring', PRESTIGE2),
    '12': obj(I, 'Cone of concern', 'Six days: pilings or a Generator, ring closed, shelter everyone, Board Up.', 'The Storm panel; every prep action; the substation cascade explained in one line each', 'ring', PRESTIGE2, '6 days'),
    '13': obj(I, 'Landfall', 'Watch. Célestine makes landfall. Answer the toasts.', 'Consequence: the cove floods unless leveed; the shoulder floods at 5 ft; the crown holds', 'target', PRESTIGE2),
    '14': obj(I, 'Repair all storm damage', 'Repair all storm damage.', 'Repair UI, tarps, Disaster Grant, Boil-Water Advisory if the tower went under', 'target', PRESTIGE2),
    '15': obj(BG, 'Geaux Bayou', 'Build a Practice Field, watch the Spring Game, add Bayou Field.', 'Football in Year 1: the field at 200 students, the Purple & Gold Spring Game three days later on the tier-0 field, then Bayou Field (400) for the first home game; the Season panel, Coach Cheramie and the eight starters. The Aug 8 opener needs Bayou Field complete by Aug 8, otherwise the first home date is the next one', 'target', PRESTIGE2),
    '16': obj(I, 'Preserve it', 'Paint 20 tiles of Wetland Preserve. Drag across marsh to paint.', 'Ecology as flood defense; fireflies that Night', 'target', PRESTIGE2),
    '17': obj(BG, 'Reach 1,500 students; build a Wastewater Plant', 'Reach 1,500 students and build a Wastewater Plant.', 'The wastewater brake', 'target', PRESTIGE2),
    '18a': obj(BG, 'Win four games in a season', 'Win four games in a season.', 'The rating breakdown; coaching budget; "Underdog 12%" is a number, not a bug', 'target', PRESTIGE2),
    '18b': obj(BG, 'Make the Sugar Cane Bowl', 'Win five games and make the Sugar Cane Bowl.', 'The bowl; hire a better coach in the offseason', 'target', PRESTIGE2),
    '18': obj(BG, 'Beat Magnolia State', 'Beat Magnolia State for the Golden Pirogue.', 'Rivalry; the recruiting card; a five-year chase that is legible all the way', 'target', PRESTIGE2),
    '19': obj(BG, 'Reach prestige 30; build the Bell Tower', 'Reach prestige 30 and build the Bell Tower.', 'Landmarks', 'target', PRESTIGE2),
    '20': obj(BG, 'Night Falls on the Cauldron', 'Upgrade the Stadium to The Cauldron and play a night game.', 'The screenshot moment, scripted clear', 'target', PRESTIGE2),
    '21': obj(BG, 'Choose your bayou', 'Build the Surge Barrier or the Marsh Restoration Program.', 'Fortress vs Living With Water, each with a capstone that changes the surge', 'target', PRESTIGE2),
    '22': obj(BG, 'Flagship', 'Reach 10,000 students and prestige 60.', "Hands off to the Milestones panel with the ticker's blessing", 'target', PRESTIGE2)
  };
  objectives['8'].cappedText = 'Capped at {students} — beds are the bottleneck';

  // ---------------------------------------------------------------------------
  // Milestones (GDD §10.5; BSU.MILESTONES order)
  // ---------------------------------------------------------------------------
  const MILESTONE_ROWS = [
    ['Chartered', "Place Founders' Hall", {}],
    ['Welcome to the Bayou', 'The first 120 students arrive', {}],
    ['Cajun Engineer', 'A canal reaches the bayou', { cash: 50000 }],
    ['First Bell', '600 students', { prestige: 2 }],
    ['Wet Feet', 'First flooded building (a consolation card with the three fixes)', { effect: 'pilingsDiscount' }],
    ['High and Dry', 'Ring closed at H = 8 ft (every core building unreached, no gaps) with ≥ 1 powered Pump Station inside the unreached region', { prestige: 2 }],
    ['Storm Chaser', 'Survive a hurricane with < 20% damage', { cash: 100000 }],
    ['Eye of the Storm', 'Survive Cat 4+ with zero flooded buildings', { prestige: 5 }],
    ['Gator Wrangler', '10 relocations', { effect: 'postUpkeepHalf' }],
    ['Sunbather', 'A gator on the 50-yard line on game day', { effect: 'sunbather' }],
    ['Skeeter Beater', 'Campus mosquito index < 0.1 through August', { prestige: 2 }],
    ['Bayou Field', 'First home game', {}],
    ['Night Falls on the Cauldron', 'First Cauldron night game', { effect: 'goldRing' }],
    ['Geaux Beat Magnolia', 'Beat the rival', { prestige: 3 }],
    ['Undefeated', '7–0 regular season', { prestige: 5, effect: 'undefeatedDonations' }],
    ['The Big Boil', 'A Crawfish Boil with ≥ 3,000 attendance, where attendance = (students × 0.6 + alumni × 0.1) × (Union ? 1.5 : 1)', { effect: 'bigBoil' }],
    ["Throw Me Somethin'", 'Mardi Gras with the Union and happiness ≥ 75', { cash: 50000 }],
    ['Green and Gold', 'Ecology ≥ 70 with ≥ 3,000 students', { effect: 'researchBonus' }],
    ['Fortress Bayou', 'Ring closed at H = 12 ft whose boundary wall tiles include ≥ 40 floodwalls', { prestige: 3 }],
    ['Living With Water', 'Ecology ≥ 75 with ≥ 2,000 students and ≤ 10 floodwall tiles', { prestige: 3 }],
    ['Lights Are On', 'Build the Bell Tower', {}],
    ['Sinking Feeling', 'A building drops 1 ft (warning achievement)', { effect: 'pilingsDiscountYear' }],
    ['Rebuilt from the Roux', 'Reach prestige 50 after a bankruptcy card', { cash: 500000 }],
    ['Flagship', '10,000 students and prestige 60', { effect: 'titleCampus' }],
    ['Laissez les Bons Temps Rouler', '20,000 students, prestige 85, ecology ≥ 50', {}],
    ['Untouched', 'Reach Flagship without draining a single marsh tile', {}],
    ['Land Baron', 'Charter 5 sections at the Land Office', { prestige: 2 }],   // L2
    ['Reclaimed', 'Fill 50 marsh tiles to dry land with Fill Land', {}],   // L3
    ['Five Colleges', 'Build five colleges', { cash: 250000 }],   // colleges pass
    ['Flagship Curriculum', 'Build every college: all fifteen, plus Engineering and Coastal Studies', { prestige: 3 }]   // colleges pass
  ];
  const RETIRED_MILESTONES = { gatorWrangler: true, sunbather: true };   // calm alerts + ambient gators pass: never earned again, hidden in the panel
  const milestones = BSU.MILESTONES.map(function (id, i) {
    const m = MILESTONE_ROWS[i] || ['', '', {}];
    return { id: id, name: m[0], text: m[1], reward: m[2], retired: !!RETIRED_MILESTONES[id] };
  });

  // ---------------------------------------------------------------------------
  // Student Voice cards (GDD §7.1; BSU.VOICE_CARDS order)
  // ---------------------------------------------------------------------------
  const voiceCards = [
    { id: 'boardwalk', student: 'Marguerite "Sha" Guidry', major: 'Wetland Ecology', text: 'A 6-tile Boardwalk into the marsh and I bring 20 friends.', payoff: 'Applicants +40 at the next lock; 6 agents idle on the boardwalk at Golden Hour.', prereq: 'boardwalk' },
    { id: 'recPool', student: 'Jaylen Batiste', major: 'Kinesiology', text: 'A Rec Center within 10 of the field, or the starters practice in the heat.', payoff: 'Team rating +2 for the season, on top of the heat fix.', prereq: 'recPool' },
    { id: 'zydeco', student: 'Odette Fontenot', major: 'Music (Accordion Performance)', text: 'Zydeco Friday needs the plaza lit: 4 Live Oaks within 3 of the Union.', payoff: '+2 happiness for a month; the zydeco motif plays every 5th Dusk.', prereq: 'zydeco' },
    { id: 'poboyRoute', student: 'Trey Landry', major: 'Hospitality (Gumbo Track)', text: "A Po'boy Shack on the path between the dorms and the Lecture Hall.", payoff: '+$3k/mo on that shack (it is on the route).', prereq: 'poboyRoute' },
    { id: 'quadOak', student: 'Cécile Broussard', major: 'Cajun French', text: "A Quad Lawn with an oak we can sit under, within 6 of Founders'.", payoff: '+2 happiness for a month; a study-circle sprite under the oak at Golden Hour.', prereq: 'quadOak' },
    { id: 'batHouse', student: 'Jules "Skeeter" Robichaux', major: 'Marine Biology', text: 'Three Bat Houses by the water, not the fogger.', payoff: "Ecology +1; any Abatement Station's fogger penalty is waived for one month.", prereq: 'batHouse' },
    { id: 'parking', student: 'Kaitlyn Melancon', major: 'Mass Comm', text: 'A Parking Lot within 4 of the road; the walk from Highway 1 is a podcast.', payoff: 'The noParking timer cleared and +$2k/mo tickets.', prereq: 'parking' },
    { id: 'healthShade', student: 'Darius Metoyer', major: 'Nursing', text: 'Live Oaks on every path tile within 6 of the Health Center.', payoff: 'Heat illness −20% campus-wide that summer.', prereq: 'healthShade' },
    { id: 'greekPorch', student: 'Beau "T-Boy" Thibodeaux', major: 'Political Science (Pre-Governor)', text: 'A Greek Row House within 8 of the field for the tailgate.', payoff: 'Tailgate revenue +25% that season.', prereq: 'greekPorch' },
    { id: 'cypressLine', student: 'Solange Ancelet', major: 'Coastal Engineering', text: '10 Bald Cypress within 1 of the levee: roots hold the wall.', payoff: 'Levee subsidence ×0 on those tiles; ecology +2.', prereq: 'cypressLine' },
    { id: 'lookout', student: 'Achille Prejean', major: 'Wildlife Management', text: "A Boardwalk to the lookout tower; I'll count the spoonbills.", payoff: '+1 prestige when spoonbills next circle.', prereq: 'lookout' },
    { id: 'bellSelfie', student: 'Tiana Vidrine', major: 'Sports Management', text: 'A Quad Lawn at the foot of the Bell Tower for the selfies.', payoff: 'Applicants +60 at the next lock.', prereq: 'bellSelfie' }
  ];

  // ---------------------------------------------------------------------------
  // Board of Regents cards (GDD §5.9; BSU.BOARD_CARDS order); cost > 0 = spend
  // ---------------------------------------------------------------------------
  const boardCards = [
    { id: 'lobby', name: 'Lobby the Legislature', text: '−$100k; state funding +10% next Jul 1', cost: 100000, effect: 'stateFunding+10' },
    { id: 'researchPush', name: 'Research Push', text: '−$200k; research ×1.5 for a year', cost: 200000, effect: 'research×1.5/yr' },
    { id: 'tuitionFreeze', name: 'Tuition Freeze', text: '+5 happiness, applicants +10%; tuition locked for a year', cost: 0, effect: 'happiness+5, applicants+10%, tuition locked/yr' },
    { id: 'recruitingTrip', name: 'Recruiting Trip', text: '−$150k; team rating +3 next season', cost: 150000, effect: 'teamRating+3' },
    { id: 'marshGrant', name: 'Marsh Restoration Grant', text: '+$300k earmarked for Preserve/Cypress/Pond', cost: -300000, effect: 'earmarked+300k' },
    { id: 'summerSession', name: 'Summer Session', text: 'students stay in summer: +15% summer tuition, heat penalty ×1.5, agents present in summer', cost: 0, effect: 'summerTuition+15%, heat×1.5' },
    { id: 'insurance', name: 'Insurance Policy', text: '2% of building value per year; pays 50% of hurricane repairs; persists until cancelled', cost: 0, effect: '2%/yr, pays 50%' },
    { id: 'homecomingBudget', name: 'Homecoming Budget', text: '$0/$50k/$150k → +0/+3/+6 happiness, +0/+1/+3 prestige for 10 days', cost: 0, effect: 'homecomingBudget' }
  ];

  // ---------------------------------------------------------------------------
  // Failure cards (GDD §10.7)
  // ---------------------------------------------------------------------------
  const failureCards = {
    bankruptcy: {
      title: 'The Board has concerns',
      options: [
        { id: 'austerity', text: 'Austerity: upkeep −30% and happiness −10 for a year; no construction for a month' },
        { id: 'hike', text: 'Emergency Tuition Hike: +$3,000/semester, applicants −40% for a year' },
        { id: 'naming', text: 'Sell Naming Rights: a random hall becomes Boudreaux Petroleum Hall, +$1M, −3 prestige; the ticker never forgets' }
      ]
    },
    underwater: {
      title: 'Semester Cancelled',
      options: [{ id: 'ok', text: "No tuition installment this semester, attrition ×2, prestige −15. The Governor's Coastal Resilience Grant ($3M, earmarked for swamp infrastructure) arrives with this card, and a free Pump Station is delivered to a ridge tile. The marching band plays it in." }]
    },
    probation: {
      title: 'Accreditation Probation',
      options: [{ id: 'ok', text: 'Applicants ×0.5 until prestige > 15. The Accreditation Task Force: a Library, the seat ratio, no flooded buildings for 30 days. The ticker cites "the catfish in the library."' }]
    }
  };

  // ---------------------------------------------------------------------------
  // Tutorial script (GDD §10.1); every card ≤ 12 words
  // ---------------------------------------------------------------------------
  const tutorial = [
    { stage: 0, card: 'Click to charter the university.', hint: '' },
    { stage: 1, card: '$4,000,000, one ridge, and a swamp. Build a university. Geaux.', hint: '' },
    { stage: 2, card: "Place Founders' Hall on the ridge.", hint: 'Cove tiles are too wet.' },
    { stage: 3, card: 'Drag a path from the front door to the Pirogue Landing.', hint: '' },
    { stage: 4, card: 'Build a Dorm and a Dining Hall.', hint: 'Wet ground sinks; +20%.' },
    { stage: 5, card: 'Dig a canal from the low spot to the bayou.', hint: 'Keep the lights on: a Substation and a Water Tower.' },
    { stage: 6, card: '', hint: '' }
  ];

  // ---------------------------------------------------------------------------
  // Ms. Thibodeaux (GDD §14: one Cajun tic per line at most) and storm quotes
  // ---------------------------------------------------------------------------
  const thibodeaux = [
    'Cher, the ridge is the only dry ground you own. Build there first.',
    'That cove fills every time it rains. Ask me how I know.',
    'Mais, a path on the marsh is still a path. The marsh disagrees.',
    'Pilings cost more today and less every year after.',
    'The gators have noticed the trash. They will notice the dumpster next.',
    'A levee without a pump is a bathtub with a nice rim.',
    'Board up before the cone narrows, not after.',
    'The Legislature approves. Spend it before they change their minds, yeah.',
    'Live oaks along every path. Cheapest happiness in the parish.',
    'Hurricane season opens June 1. The Gulf did not check the calendar.',
    'Beds are the bottleneck. They are always the bottleneck.',
    'Ecology is flood defense with a longer payback. Write that down.'
  ];
  const stormQuotes = [
    "We've played in worse.",
    'You have not.',
    'The Water Tower is thinking about it.',
    'Everyone in the gym. Yes, everyone.',
    'The cove levee is holding. The cove levee is 55%.',
    'Pump Station 1 feels seen.',
    'Amélie fizzled in the Gulf. Boudin fizzled in the Gulf. Célestine did not.',
    'Cat 2 ± 1. The plus is the part to plan for.'
  ];

  // ---------------------------------------------------------------------------
  // Overlays (GDD §11.1, §6.4), keys (ARCH §7.4 / GDD §11.8), rain kinds
  // ---------------------------------------------------------------------------
  const overlays = [
    { ov: OV.FLOOD, key: 'F', name: 'Flood Risk', legend: ['0 ft', '0.3', '0.6', '1+ ft'] },
    { ov: OV.WATER, key: 'W', name: 'Water', legend: ['Dry', 'Puddle', 'Wading', 'Flooded'] },
    { ov: OV.MOSQUITO, key: 'K', name: 'Mosquito', legend: ['Ambient', 'Annoying', 'Biblical', 'State Bird'] },
    { ov: OV.POWER, key: 'P', name: 'Power & Water', legend: ['Covered', 'No power', 'No water', 'Dark'] },
    { ov: OV.COVERAGE, key: 'C', name: 'Coverage', legend: ['Dining', 'Happiness', 'Shade', 'Uncovered'] },
    { ov: OV.ECOLOGY, key: 'E', name: 'Ecology', legend: ['Wetland', 'Drained', 'Preserve', 'Sinking'] }
  ];
  const keys = [
    { key: ' ', action: 'pause' },
    { key: '1', action: 'speed1' }, { key: '2', action: 'speed2' }, { key: '3', action: 'speed4' }, { key: '4', action: 'speed8' },
    { key: 'b', action: 'budget' }, { key: 'n', action: 'season' }, { key: 't', action: 'storm' }, { key: 'l', action: 'milestones' },
    { key: 'o', action: 'land' },   // L2: the Land Office (L is taken by Milestones)
    { key: 'f', action: 'overlayFlood' }, { key: 'w', action: 'overlayWater' }, { key: 'k', action: 'overlayMosquito' },
    { key: 'p', action: 'overlayPower' }, { key: 'c', action: 'overlayCoverage' }, { key: 'e', action: 'overlayEcology' },
    { key: '-', action: 'zoomOut' }, { key: '=', action: 'zoomIn' },
    { key: 'Tab', action: 'nextTab' }, { key: 'Tab', action: 'prevTab', shift: true },
    { key: '1', action: 'pick1', shift: true }, { key: '2', action: 'pick2', shift: true }, { key: '3', action: 'pick3', shift: true },
    { key: '4', action: 'pick4', shift: true }, { key: '5', action: 'pick5', shift: true }, { key: '6', action: 'pick6', shift: true },
    { key: '7', action: 'pick7', shift: true }, { key: '8', action: 'pick8', shift: true }, { key: '9', action: 'pick9', shift: true },
    { key: 'g', action: 'palette' }, { key: 'g', action: 'buildMenu', shift: true },   // UI refresh U2: G toggles the Build sheet (the palette, same as the Build FAB); Shift+G opens the full build menu
    { key: 'x', action: 'bulldoze' }, { key: 'r', action: 'rotate' }, { key: 'Home', action: 'home' }, { key: '.', action: 'follow' },
    { key: 'h', action: 'hud' }, { key: 'h', action: 'hudFull', shift: true },   // hud + zoom pass / U2: H hides the HUD, Shift+H (or H again) restores it (Home now pans to Founders' Hall)
    { key: 'Escape', action: 'escape' },
    { key: 's', action: 'save', ctrl: true }, { key: 'z', action: 'undo', ctrl: true }, { key: 'p', action: 'postcard', ctrl: true },
    { key: 'm', action: 'menu' }, { key: 'm', action: 'mute', shift: true },   // UI refresh U6: M toggles the Menu sheet; Shift+M mutes (M was mute)
    { key: 'y', action: 'toastYes' },
    { key: '`', action: 'debug' },
    { key: 'a', action: 'panLeft' }, { key: 's', action: 'panDown' }, { key: 'd', action: 'panRight' },
    { key: 'ArrowUp', action: 'panUp' }, { key: 'ArrowDown', action: 'panDown' }, { key: 'ArrowLeft', action: 'panLeft' }, { key: 'ArrowRight', action: 'panRight' }
  ];
  // Layers that sit above the map (ARCH §7.4 precedence 1) or are held keys; they share
  // `n`/`w`/`Escape` with map bindings, so they live here rather than as duplicate rows.
  const toastKeys = { yes: ['y', 'Enter'], no: ['n', 'Escape'] };
  const panKeys = { up: ['w', 'ArrowUp'], down: ['s', 'ArrowDown'], left: ['a', 'ArrowLeft'], right: ['d', 'ArrowRight'] };
  const PRN = BSU.params.hydro.rain;   // step counts derive from params (time pass): a shower / frontal / band is 1 calendar day of hydro steps, a cell 1.5
  const rainKinds = {
    shower: { total: PRN.shower, steps: PRN.mapWideSteps },
    frontal: { total: PRN.frontal, steps: PRN.mapWideSteps },
    band: { total: PRN.band, steps: PRN.mapWideSteps },
    cell: { steps: PRN.cellSteps, radius: PRN.cellRadius },
    hurricane: { inches: PRN.hurricane.slice(), steps: PRN.hurricaneSteps }
  };

  // ---------------------------------------------------------------------------
  // UX pass: the goals tracker, needs strip, build-menu requirement glyphs and the coach-mark tour (ui.js reads these)
  // ---------------------------------------------------------------------------
  /** per objective: one line on WHY it matters + the buildings its "Build it" button offers (first not-yet-built, unlocked one wins) */
  const guide = {
    '1': { why: 'Everything starts here: the hall anchors the ridge and roots the path network.', build: ['founders_hall'] },
    '2': { why: 'Your first students arrive by pirogue. No path to the water, no way to class.', build: ['path'] },
    '3': { why: 'Beds and meals are the enrollment ceiling, and 120 founders are already on the water.', build: ['dorm', 'dining_hall'] },
    '4': { why: 'The low spot floods every rain. A canal drains it to the bayou.', build: ['canal'] },
    '5': { why: 'Buildings without power and water run at half capacity.', build: ['substation', 'water_tower'] },
    '6': { why: 'Shade cuts the August heat penalty, and oaks are the cheapest happiness in the game.', build: ['live_oak'], repeat: true },   // goal pass: repeat = the goal counts placements of its row; the tool stays armed until the count is met
    '7': { why: 'Roads carry buses and the Mardi Gras parade, and the Stadium will need one.', build: ['road'] },
    '8': { why: 'Tuition pays the bills. Beds, seats and dining set the cap on how many pay it.', build: ['dorm', 'lecture_hall', 'dining_hall'] },
    '9': { why: 'A gator at the dumpster closes the Dining Hall until it leaves.', build: ['gator_fence', 'wildlife_post'] },
    '10': { why: 'Mosquitoes make students sick, and sick students skip class.', build: ['pond', 'bat_house', 'abatement'] },
    '11': { why: 'A closed levee ring keeps the surge out; the pump gets the rain back out.', build: ['levee', 'pump'] },
    '11a': { why: 'Watch the ring hold, or find the gap before the real storm.', build: ['levee'] },
    '12': { why: 'Six days to harden the campus before landfall.', build: ['generator', 'levee'] },
    '13': { why: 'The storm is here. Answer the toasts; the prep you did decides the rest.', build: [] },
    '14': { why: 'Damaged buildings do nothing until they are repaired.', build: [] },
    '15': { why: 'Football brings applicants, ticket money and buzz. The Spring Game three days after the field is the first look.', build: ['practice_field'] },
    '16': { why: 'Preserved wetland soaks up surge and lifts ecology.', build: ['preserve'], repeat: true },
    '17': { why: 'Past 1,500 students the campus needs real sewage or enrollment stalls.', build: ['wastewater'] },
    '18a': { why: 'Wins fill the stands and the application pool.', build: ['stadium'] },
    '18b': { why: 'A bowl berth is prestige you cannot buy.', build: [] },
    '18': { why: 'The Golden Pirogue: a rivalry worth a five-year chase.', build: [] },
    '19': { why: 'Landmarks lift prestige, and the Bell Tower is the biggest one.', build: ['bell_tower'] },
    '20': { why: 'Night games under the lights: the Cauldron.', build: ['practice_field', 'stadium'] },
    '21': { why: 'Fortress or living with water: pick the future of the bayou.', build: ['surge_barrier', 'marsh_restoration'] },
    '22': { why: 'The flagship: 10,000 students and prestige 60.', build: ['res_tower', 'library'] },
    'p1': { why: 'Accreditation wants a Library.', build: ['library'] },
    'p2': { why: 'Accreditation wants lecture seats for 5 of every 6 students.', build: ['lecture_hall'] },
    'sink1': { why: 'Drained marsh sinks; a sunk hall floods for good. Pilings stop it, a re-grade lifts it a foot.', build: ['pilings'] }
  };
  /** the needs strip (GDD §5.4 capacity terms + utilities + parking): label, the fix, how the gauge reads */
  const needs = {
    beds: { label: 'Beds', build: 'dorm', unit: 'students' },
    seats: { label: 'Seats', build: 'lecture_hall', unit: 'students' },
    dining: { label: 'Dining', build: 'dining_hall', unit: 'students' },
    power: { label: 'Power', build: 'substation', unit: 'buildings' },
    water: { label: 'Water', build: 'water_tower', unit: 'buildings' },
    wastewater: { label: 'Sewage', build: 'wastewater', unit: 'students' },
    parking: { label: 'Parking', build: 'parking', unit: 'lots' }
  };
  // ---------------------------------------------------------------------------
  // PLAN_V2 P6: the 24 Louisiana dishes a Dining Hall (10) or Po'boy Shack (3) can list.
  // tier → params.econ.menu.tier (cheap $3 / prep 1 / appeal 1, standard $6 / 2 / 2, premium $11 / 3 / 4);
  // cost is the dish's own price per plate (a little above or below the tier's); window = the calendar
  // window the dish is served in (10-day months, wraps the year); festival = auto-joins every Dining
  // Hall's menu for its window without counting against the cap. hall throughput = feeds × 2 / mean prep.
  // ---------------------------------------------------------------------------
  const dish = function (id, name, tier, cost, tags, text, extra) {
    const t = { cheap: [1, 1], standard: [2, 2], premium: [3, 4] }[tier];
    return Object.assign({ id: id, name: name, tier: tier, cost: cost, prep: t[0], appeal: t[1], tags: tags, window: null, festival: null, text: text }, extra || {});
  };
  const dishes = [
    dish('red_beans', 'Red Beans & Rice', 'cheap', 2.75, ['rice', 'comfort'], "Monday's laundry-day pot, every day of the week."),
    dish('boudin', 'Boudin', 'cheap', 3.25, ['sausage', 'handheld'], 'Gas-station grade, which is the highest grade.'),
    dish('beignets', 'Beignets', 'cheap', 2.75, ['sweet', 'breakfast'], 'Powdered sugar on everything you own.'),
    dish('sweet_tea', 'Sweet Tea', 'cheap', 2.5, ['drink'], 'Sweet enough to count as dessert.'),
    dish('chicory_coffee', 'Chicory Coffee', 'cheap', 2.5, ['drink', 'breakfast'], 'Dark roast cut with a root, poured with conviction.'),
    dish('cornbread', 'Cornbread', 'cheap', 2.75, ['side', 'bread'], 'Skillet-crusted. Will argue about sugar.'),
    dish('dirty_rice', 'Dirty Rice', 'cheap', 3.25, ['rice', 'side'], 'Rice that has been places.'),
    dish('sno_cone', 'Sno-cone', 'cheap', 2.5, ['sweet', 'cold'], 'Shaved ice, neon syrup, a paper cone that gives up.'),
    dish('gumbo', 'Gumbo', 'standard', 6.25, ['roux', 'soup', 'classic'], "Dark roux, a long simmer, nobody's recipe but ours."),
    dish('jambalaya', 'Jambalaya', 'standard', 5.75, ['rice', 'classic'], 'One pot, three meats, a line out the door.'),
    dish('shrimp_poboy', "Shrimp Po'boy", 'standard', 6.5, ['poboy', 'seafood'], 'Dressed: lettuce, tomato, pickle, mayo. Pressed if you ask.'),
    dish('roast_beef_poboy', "Roast Beef Po'boy", 'standard', 6.25, ['poboy', 'beef'], 'Debris and gravy. Bring napkins, then more napkins.'),
    dish('fried_catfish', 'Fried Catfish', 'standard', 6, ['seafood', 'fried'], 'Cornmeal crust, pulled from a pond that may be ours.'),
    dish('plate_lunch', 'Plate Lunch Special', 'standard', 5.5, ['plate', 'comfort'], 'Whatever the kitchen cooked, two sides and a roll.'),
    dish('snoballs', 'Snoballs', 'standard', 5.75, ['sweet', 'cold', 'summer'], 'Fluffy ice and condensed milk: a summer-only line in the heat.', { window: { start: 'Jun 1', end: 'Aug 10' } }),
    dish('etouffee', 'Crawfish Étouffée', 'premium', 11.5, ['crawfish', 'roux'], 'Smothered tails over rice. The chef signs each plate.'),
    dish('grillades', 'Grillades & Grits', 'premium', 10.5, ['beef', 'brunch'], 'Brunch for people who mean it.'),
    dish('gator_sausage', 'Alligator Sausage', 'premium', 11, ['gator', 'sausage'], 'Local. Very local. Ask the Wildlife Post.'),
    dish('bread_pudding', 'Bread Pudding', 'premium', 10, ['sweet', 'dessert'], 'Whiskey sauce, day-old French bread, no regrets.'),
    dish('pralines', 'Pralines', 'premium', 10.5, ['sweet', 'pecan'], 'Hand-stirred to the soft-ball stage by someone who cares.'),
    dish('pecan_pie', 'Pecan Pie', 'premium', 11, ['sweet', 'pecan', 'dessert'], 'Orchard pecans, dark syrup, a crust that holds.'),
    dish('king_cake', 'King Cake', 'premium', 12, ['sweet', 'carnival'], 'Purple, green and gold. Find the baby, buy the next one.', { window: { start: 'Jan 1', end: 'Mar 10' } }),
    dish('muffuletta', 'Muffuletta', 'premium', 11.5, ['sandwich', 'olive'], 'Olive salad on a sesame round the size of a hubcap.'),
    dish('crawfish_boil', 'Crawfish Boil', 'premium', 11, ['crawfish', 'festival'], 'Forty sacks, cayenne, corn, potatoes. The gators attend.', { window: { start: 'Mar 1', end: 'Apr 10' }, festival: 'crawfish' })
  ];
  /** the three Dining Hall presets (and the shack's default): ids only; throughput / cost / appeal follow from the dishes */
  const menuPresets = {
    cheap: { name: 'Cheap & Fast', blurb: 'Eight dishes under $3.50. Feeds twice the hall, draws nobody.', dishes: ['red_beans', 'boudin', 'beignets', 'sweet_tea', 'chicory_coffee', 'cornbread', 'dirty_rice', 'sno_cone'] },
    classic: { name: 'Campus Classic', blurb: 'A full card across the tiers. The hall feeds its rated number.', dishes: ['gumbo', 'jambalaya', 'shrimp_poboy', 'fried_catfish', 'red_beans', 'sweet_tea', 'cornbread', 'etouffee', 'bread_pudding', 'pecan_pie'] },
    chef: { name: "Chef's Table", blurb: 'Seven premium plates. Two-thirds the throughput, every applicant hears about it.', dishes: ['etouffee', 'grillades', 'gator_sausage', 'bread_pudding', 'pralines', 'pecan_pie', 'muffuletta'] }
  };
  const menuDefaults = { dining_hall: 'classic', poboy: ['shrimp_poboy', 'roast_beef_poboy', 'fried_catfish'] };
  /** build-menu requirement glyphs and their hover text ({n} = roadWithin) */
  const requirements = {
    power: { glyph: '⚡', text: 'Needs power: a Power Substation within 10 tiles' },
    water: { glyph: '💧', text: 'Needs water: a Water Tower within 12 tiles' },
    path: { glyph: '🚶', text: 'Must touch a path or road on one edge' },
    road: { glyph: '🛣', text: 'Needs a Campus Road within {n} tiles' },
    marsh: { glyph: '🪵', text: 'On marsh it goes up on Pilings (+40% cost), or raise the ground with Fill Land' },
    place: {}
  };
  requirements.place[PLACE.PATH] = { glyph: '↔', text: 'Drag a run across land' };
  requirements.place[PLACE.ROAD] = { glyph: '↔', text: 'Drag a run; on pilings across marsh; bridges up to 3 tiles of water, bank to bank (both ends connect themselves)' };
  requirements.row = { road_bridge: { glyph: '↔', icon: 'road_bridge', text: 'Drag bank to bank across water (up to 8 tiles): both ends connect themselves' } };   // water pass: a row's own line wins over its placeRule's
  requirements.place[PLACE.BOARDWALK] = { glyph: '↔', text: 'Drag a run over marsh, preserve or water: both ends connect themselves' };
  requirements.place[PLACE.BRIDGE] = { glyph: '↔', text: 'Drag bank to bank across water: both ends connect themselves' };
  requirements.place[PLACE.LEVEE] = { glyph: '↔', text: 'Drag a run along the ground; close the ring (the label says when it is closed)' };
  requirements.place[PLACE.CANAL] = { glyph: '↔', text: 'Drag a run from the wet ground toward water: the end connects itself' };
  requirements.place[PLACE.FENCE] = { glyph: '↔', text: 'Drag a run along a water edge' };
  requirements.place[PLACE.PRESERVE] = { glyph: '🖌', text: 'Drag to paint marsh tiles' };
  requirements.place[PLACE.NEAR_WATER] = { glyph: '🌊', text: 'Within 3 tiles of water' };
  requirements.place[PLACE.TOUCH_MARSH_BAYOU] = { glyph: '🌊', text: 'Must touch marsh or the bayou' };
  requirements.place[PLACE.TOUCH_CANAL_WATER] = { glyph: '🌊', text: 'Must touch a canal or water' };
  requirements.place[PLACE.CYPRESS] = { glyph: '🌊', text: 'Wet ground or marsh only' };
  requirements.place[PLACE.MARSH_OR_PRESERVE] = { glyph: '🌊', text: 'Marsh or Wetland Preserve only' };
  requirements.place[PLACE.BARRIER] = { glyph: '↔', text: 'Drag across the mouth of the bayou' };
  requirements.place[PLACE.RESTORE] = { glyph: '🖌', text: 'Paint drained land back to marsh' };
  requirements.place[PLACE.FILL] = { glyph: '↔', text: 'Drag over marsh on your own land, away from a Preserve' };   // L3
  requirements.place[PLACE.UPGRADE] = { glyph: '⤴', text: 'Click a standing building to lift it' };
  /** the 60-second coach-mark tour (ui.js; first game only, replayable from Settings); target = a BSU.ui.el key, '' = none */
  const coach = [
    { id: 'stats', target: 'stats', title: 'Your money and your campus', text: 'Cash pays for buildings and upkeep; students pay tuition. Prestige, Happiness and Ecology grow next year’s applicant pool. Click any number for the breakdown.' },
    { id: 'goals', target: 'objective-card', title: 'Your current goal', text: 'Ms. Thibodeaux keeps the goal here, with its steps. The lit step’s button takes you to the right tool or building. Click the card for every milestone.' },
    { id: 'menu', target: 'build-menu', title: 'The Build sheet', text: 'The gold Build button (or G) opens the quick bar; Shift+G or the ⤢ button grows it into this full sheet. Pick a category on the left, then a building: click it or press Enter to place it, / to search. Gold ★ marks what the campus needs right now; greyed cards tell you what unlocks them.' },
    { id: 'place', target: '', title: 'Placing things', text: 'Click a tile to place a building. Paths, roads, levees and canals are dragged. Esc or right-click cancels. The label beside the cursor says why a spot will not work.' },
    { id: 'needs', target: 'needs-strip', title: 'What the campus needs', text: 'Beds, seats, dining, power and water: used against capacity. Whichever is full is the brake on enrollment; click the line under the gauges to build the fix.' },
    { id: 'swamp', target: 'overlay-buttons', title: 'Mind the water', text: 'This is a swamp. F shows flood risk. Levees keep the surge out; canals and pumps move the rain to the bayou. Célestine comes in Year 1.' }
  ];

  // ---------------------------------------------------------------------------
  // Assemble, deep-freeze, self-test
  // ---------------------------------------------------------------------------
  const data = {
    catalog: catalog, catalogList: catalogList, tabs: tabs, decals: decals, names: names, students: students,
    coaches: coaches, coachQuotes: coachQuotes, staff: staff, gatorNames: gatorNames, leGrand: leGrand, stormNames: stormNames,
    opponents: opponents, schedule: schedule, calendar: calendar, ticker: ticker, tickerKinds: tickerKinds,
    tickerKindList: TICKER_KIND_LIST, objectives: objectives, milestones: milestones, voiceCards: voiceCards,
    boardCards: boardCards, failureCards: failureCards, tutorial: tutorial, thibodeaux: thibodeaux,
    stormQuotes: stormQuotes, overlays: overlays, keys: keys, toastKeys: toastKeys, panKeys: panKeys, rainKinds: rainKinds,
    guide: guide, needs: needs, requirements: requirements, coach: coach, football: football,
    dishes: dishes, menuPresets: menuPresets, menuDefaults: menuDefaults
  };

  /** Recursive Object.freeze; no typed arrays, Maps or functions exist in the tables. */
  function deepFreeze(o) {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
    }
    return Object.freeze(o);
  }

  /** Pure; validates every table's shape and count (ARCH §4.2, brief §6) → {ok, notes}. */
  data.selfTest = function () {
    const fails = [], notes = [];
    const check = function (cond, msg) { if (!cond) fails.push(msg); };
    try {
      const D = BSU.data, L = D.catalogList, C = D.catalog;
      // 1. row count and numbering
      check(L.length === 87, 'catalogList.length === 87 (got ' + L.length + ')');   // L3: dredge_fill; water pass: road_bridge
      check(Object.keys(C).length === 87, 'catalog has 87 keys');
      for (let i = 0; i < L.length; i++) {
        check(L[i].n === i + 1, 'row ' + (i + 1) + ' has n ' + L[i].n);
        check(C[L[i].id] === L[i], 'catalog[' + L[i].id + '] is the same object as catalogList[' + i + ']');
      }
      // 2. schema validation (every key, every effects key, no extras)
      let schemaErrors = 0;
      for (const r of L) {
        const v = BSU.validateCatalogRow(r);
        if (!v.ok) { schemaErrors += v.errors.length; fails.push(r.id + ': ' + v.errors.slice(0, 3).join('; ')); }
        for (const k of Object.keys(BSU.catalogRowSchema.effects)) check(k in r.effects, r.id + '.effects.' + k + ' present');
        check(r.kind !== 'footprint' || r.buildDays === 1 + Math.floor((r.compact ? r.compact.w * r.compact.h : r.w * r.h) / 6), r.id + ' buildDays formula');
        check(typeof r.why === 'string' && r.why.length > 0 && typeof r.desc === 'string' && r.desc.length > 0, r.id + ' why/desc');
        check(r.why.split(/\s+/).length <= 14, r.id + ' why ≤ 14 words');
        check(typeof r.blurb === 'string' && r.blurb.length > 0 && r.blurb.split(/\s+/).length <= 18, r.id + ' blurb present, ≤ 18 words');
        for (const t of r.tiers) check(t.name.length > 0 && t.cost > 0 && t.seats >= 0 && (r.id === 'practice_field' || r.id === 'stadium' ? t.seats > 0 : true), r.id + ' tier ' + t.tier + ' sane');
        if (r.unlock.milestone) check(BSU.MILESTONES.indexOf(r.unlock.milestone) >= 0, r.id + ' unlock.milestone known');
        if (r.unlock.building) check(!!C[r.unlock.building], r.id + ' unlock.building known');
        if (r.college) check(!!C[r.college] && r.unlock.building === r.college, r.id + ' college is its unlock building');   // colleges pass
        check(Array.isArray(r.programs) && r.programs.every(x => typeof x === 'string' && x.length > 0), r.id + ' programs are strings');
        if (r.unlock.any) for (const u of r.unlock.any) if (u.building) check(!!C[u.building], r.id + ' unlock.any building known');
        if (r.namePool) check(Array.isArray(D.names[r.namePool]), r.id + ' namePool ' + r.namePool + ' exists');
        check(r.needsPower === !!NEEDS_POWER[r.id] && r.needsWater === !!NEEDS_WATER[r.id], r.id + ' power/water flags');
        check(Number.isInteger(r.cost) && Number.isInteger(r.upkeep) && r.cost >= 0 && r.upkeep >= 0, r.id + ' money is integer $');
      }
      notes.push(L.length + ' rows validated' + (schemaErrors ? ' (' + schemaErrors + ' schema errors)' : ''));
      // 3. ids
      for (const r of L) check(BSU.B[r.id] === r.id, r.id + ' in BSU.B');
      check(BSU.B_ORDER.every((id, i) => L[i] && L[i].id === id), 'B_ORDER equals catalogList ids');
      // 4. decals
      let decalRefs = 0;
      for (const r of L) for (const d of r.paint.decals) { decalRefs++; check(!!D.decals[d], r.id + ' decal ' + d + ' exists'); }
      for (const k of Object.keys(D.decals)) {
        const d = D.decals[k];
        check(d.w > 0 && d.h > 0 && d.frames >= 1 && ['roof', 'ground', 'side'].indexOf(d.anchor) >= 0, 'decal ' + k + ' shape');
      }
      check(Object.keys(D.decals).length >= 36, '≥ 36 decals');
      notes.push(Object.keys(D.decals).length + ' decals, ' + decalRefs + ' refs');
      // 5. ticker
      check(D.ticker.length === 62, 'ticker.length === 62 (got ' + D.ticker.length + ')');
      for (let n = 1; n <= 62; n++) check(D.tickerKindList.indexOf(D.tickerKinds[n]) >= 0, 'tickerKinds[' + n + '] valid');
      check(Object.keys(D.tickerKinds).length === 62, 'tickerKinds has 62 entries');
      for (const line of D.ticker) check(typeof line === 'string' && line.length > 0 && line.indexOf('<\/script') < 0, 'ticker line non-empty');
      // 6. dates. Two keys that ARCH §4.2 (and params.weather) spell outside the 10-day month
      // ('Mar 25' riverTicker, 'Dec 11' break) are kept verbatim; the frozen dateToDay rejects
      // them, so they are the only tolerated exceptions (see INTEGRATION_NOTES '## data.js').
      const dateOk = function (d, where) {
        check(Number.isInteger(BSU.dateToDay(d, 1)) || d === 'Mar 25' || d === 'Dec 11', where + ' date "' + d + '" parses');
      };
      for (const g of D.schedule) dateOk(g.date, 'schedule');
      for (const d of Object.keys(D.calendar.dates)) { dateOk(d, 'calendar.dates'); check(Array.isArray(D.calendar.dates[d]) && D.calendar.dates[d].length > 0, 'calendar.dates[' + d + '] non-empty'); }
      for (const f of D.calendar.festivals) { if (f.start) dateOk(f.start, 'festival ' + f.id); if (f.end) dateOk(f.end, 'festival ' + f.id); check(f.text.length > 0, 'festival ' + f.id + ' text'); }
      check(D.calendar.festivals.length === 7, '7 festivals');
      // P6 dishes: 24 unique ids, tier numbers from params.econ.menu, windows parse, presets and defaults name real dishes within the caps
      {
        const PM = BSU.params.econ.menu, ids = new Set(D.dishes.map(x => x.id));
        check(D.dishes.length === 24 && ids.size === 24, '24 unique dishes');
        check(D.dishes.every(x => PM.tier[x.tier] && x.prep === PM.tier[x.tier].prep && x.appeal === PM.tier[x.tier].appeal && Math.abs(x.cost - PM.tier[x.tier].cost) <= 1.5 && x.cost > 0 && x.text.length > 0 && x.tags.length > 0), 'every dish: tier prep/appeal, cost within $1.50 of the tier, a line, tags');
        for (const x of D.dishes) if (x.window) { dateOk(x.window.start, 'dish ' + x.id + ' start'); dateOk(x.window.end, 'dish ' + x.id + ' end'); }
        check(D.dishes.filter(x => x.festival).length === 1 && D.dishes.find(x => x.festival).festival === 'crawfish', 'one festival special (the crawfish boil)');
        for (const k of ['cheap', 'classic', 'chef']) { const pr = D.menuPresets[k]; check(pr && pr.name && pr.dishes.length >= 1 && pr.dishes.length <= PM.hallMax && new Set(pr.dishes).size === pr.dishes.length && pr.dishes.every(id => ids.has(id) && !D.dishes.find(x => x.id === id).window), 'preset ' + k + ' lists real, unique, year-round dishes within the cap'); }
        check(D.menuPresets[D.menuDefaults.dining_hall] && D.menuDefaults.poboy.length === PM.shackMax && D.menuDefaults.poboy.every(id => ids.has(id)), 'menu defaults: the hall preset exists, the shack lists 3 real dishes');
      }
      check(D.schedule.length === 8 && D.schedule.filter(g => g.home).length === 4, '8 games, 4 at home');
      // 7. counts
      check(D.stormNames.length === 26, '26 storm names');
      check(D.stormNames[0] === 'Amélie' && D.stormNames[2] === 'Célestine' && D.stormNames[25] === 'Zéphyrine', 'storm names with accents intact');
      check(D.gatorNames.length === 14 && D.leGrand === 'Le Grand', '14 gator names + Le Grand');
      check(D.coaches.length === 10 && D.coaches[0].name === 'Bobby Cheramie', '10 coaches, Cheramie first');
      check(D.coachQuotes.length === 12, '12 coach quotes');
      for (const r of ['hc', 'oc', 'dc']) { check(D.staff.names[r].length === 30 && new Set(D.staff.names[r]).size === 30, '30 unique ' + r + ' names'); check(D.staff.quotes[r].length === 10 && D.staff.reps[r].length === 10, '10 quotes and reps for ' + r); check(D.staff.roleStyles[r].every(k => D.staff.styles[k] && D.staff.styles[k].name && D.staff.styles[k].desc), r + ' styles described'); }
      check(Object.keys(D.staff.styles).length === 6 && D.staff.names.hc.slice(0, 10).join() === D.coaches.map(c => c.name).join(), '6 staff styles; the ten named coaches lead the HC pool');
      check(D.names.halls.length === 20 && D.names.towers.length === 2 && D.names.dining.length === 5 && D.names.poboy.length === 6 && D.names.greek.length === 5 && D.names.stadium.length === 4, 'name pool sizes');
      check(D.students.firstCajun.length === 56 && D.students.firstModern.length === 24 && D.students.last.length === 55 && D.students.nicknames.length === 16 && D.students.majors.length === 14 && D.students.hometowns.length === 18 && D.students.quotes.length >= 12, 'student table sizes');
      check(D.students.modernShare === 0.25 && D.students.nicknameShare === 0.12, 'student shares');
      check(D.voiceCards.length === 12 && D.voiceCards.every((c, i) => c.id === BSU.VOICE_CARDS[i]), '12 voice cards in BSU.VOICE_CARDS order');
      check(D.boardCards.length === 8 && D.boardCards.every((c, i) => c.id === BSU.BOARD_CARDS[i]), '8 board cards in BSU.BOARD_CARDS order');
      check(D.milestones.length === 30 && D.milestones.every((m, i) => m.id === BSU.MILESTONES[i] && m.name.length > 0 && m.text.length > 0), '30 milestones in BSU.MILESTONES order');   // L2: landBaron, L3: reclaimed
      const objIds = Object.keys(D.objectives);
      check(objIds.length === 25 && BSU.OBJECTIVE_IDS.every(id => !!D.objectives[id]), '25 objectives keyed by BSU.OBJECTIVE_IDS');
      for (const id of objIds) {
        const o = D.objectives[id];
        check(o.kind === OBJ.INTERRUPT || o.kind === OBJ.BACKGROUND, 'objective ' + id + ' kind');
        check(o.text.split(/\s+/).length <= 12, 'objective ' + id + ' text ≤ 12 words');
        check(['plot', 'cove', 'landing', 'crown', 'ring', 'target'].indexOf(o.showMe) >= 0, 'objective ' + id + ' showMe');
        check((o.reward.grant === 50000) !== (o.reward.prestige === 2), 'objective ' + id + ' has exactly one reward');
      }
      check(D.tabs.length === 12 && D.tabs[0].id === 'essentials', '12 tabs, essentials first');
      for (const t of D.tabs) check(t.rows.length <= (t.id === 'swamp' ? 14 : t.id === 'colleges' ? 15 : t.id === 'grounds' ? 16 : 12), 'tab ' + t.id + ' holds at most 12 cards, Swamp 14 as before, Colleges 15, Grounds 16 (got ' + t.rows.length + ')');   // colleges pass: the Build sheet stays scannable
      const opp = Object.keys(D.opponents);
      check(opp.length === 9 && opp.filter(k => D.opponents[k].rival).length === 1 && opp.filter(k => D.opponents[k].crosstown).length === 1, '9 opponents, one rival, one crosstown');
      check(D.tutorial.length === 7 && D.tutorial.every((t, i) => t.stage === i && t.card.split(/\s+/).filter(Boolean).length <= 12), '7 tutorial stages, cards ≤ 12 words');
      check(D.thibodeaux.length >= 8 && D.stormQuotes.length >= 6, 'thibodeaux ≥ 8, stormQuotes ≥ 6');
      // 7b. UX tables: a guide line for every objective (+ the accreditation pair), needs/requirements/coach shapes
      for (const id of BSU.OBJECTIVE_IDS.concat(['p1', 'p2'])) { const g = D.guide[id]; check(!!g && g.why.length > 0 && Array.isArray(g.build) && g.build.every(b => !!C[b]), 'guide ' + id); }
      check(['beds', 'seats', 'dining', 'power', 'water', 'wastewater', 'parking'].every(k => D.needs[k] && !!C[D.needs[k].build] && D.needs[k].label.length > 0), 'needs table');
      check(['power', 'water', 'path', 'road', 'marsh'].every(k => D.requirements[k].glyph && D.requirements[k].text) && Object.keys(D.requirements.place).length === 17, 'requirements table')   // L3: + PLACE.FILL;
      check(D.coach.length === 6 && D.coach.every(c => c.id && c.title && c.text.length > 0 && typeof c.target === 'string'), '6 coach steps');
      check(D.keys.some(k => k.key === 'g' && k.action === 'palette' && !k.ctrl && !k.shift) && D.keys.some(k => k.key === 'g' && k.action === 'buildMenu' && !k.ctrl && k.shift) && !D.keys.some(k => k.key === 'q'), 'G toggles the Build sheet, Shift+G the full build menu; Q stays unbound');
      check(D.overlays.length === 6 && D.overlays[2].legend.join() === 'Ambient,Annoying,Biblical,State Bird', '6 overlays, K legend');
      check(D.failureCards.bankruptcy.options.length === 3 && D.failureCards.underwater.options.length === 1 && D.failureCards.probation.options.length === 1, 'failure cards');
      // 8. frozen
      check(Object.isFrozen(D) && Object.isFrozen(D.catalog.dorm.effects) && Object.isFrozen(D.ticker) && Object.isFrozen(D.catalog.stadium.tiers[0].unlock), 'data deep-frozen');
      // 9. tabs cover every row except founders_hall exactly once outside essentials
      const seen = {};
      for (const t of D.tabs) if (t.id !== 'essentials') for (const id of t.rows) { seen[id] = (seen[id] || 0) + 1; check(!!C[id], 'tab row ' + id + ' exists'); }
      for (const r of L) check(r.id === 'founders_hall' ? !seen[r.id] : seen[r.id] === 1, r.id + ' in exactly one non-essentials tab');
      check(D.tabs[0].rows.every(id => C[id] && C[id].essentials) && L.filter(r => r.essentials).length === 7, 'essentials flags match the tab');
      // 10. keys unique per {key, ctrl, shift}
      const triples = new Set();
      for (const k of D.keys) {
        const sig = k.key + '|' + !!k.ctrl + '|' + !!k.shift;
        check(!triples.has(sig), 'duplicate key binding ' + sig);
        triples.add(sig);
        check(typeof k.action === 'string' && k.action.length > 0, 'key ' + k.key + ' has an action');
      }
      // 11. sanity numbers
      check(C.dorm.cost === 700000 && C.dorm.effects.beds === 300 && C.dorm.effects.quality === 2, 'dorm numbers');
      check(C.stadium.tiers.length === 3 && C.stadium.tiers[1].name === 'The Cauldron' && C.stadium.tiers[2].cost === 32000000, 'stadium tiers');
      check(C.practice_field.tiers.length === 1 && C.practice_field.tiers[0].seats === 6000, 'Bayou Field tier');
      check(C.levee.effects.crest === 6 && C.floodwall.effects.crest === 12 && C.pump.effects.pumpTileFt === 15, 'levee/floodwall/pump numbers');
      check(C.substation.effects.power.radius === 10 && C.substation.effects.power.capacity === 40 && C.water_tower.effects.water.radius === 12, 'utility radii');
      check(C.library.cost === 1800000 && C.engineering.cost === 2600000 && C.surge_barrier.cost === 6000000 && C.marsh_restoration.cost === 4000000, 'big-ticket costs');
      check(C.pilings.cost === 0 && C.pilings.upkeep === 0 && C.pilings.kind === 'upgrade', 'pilings row');
      check(C.rookery.alwaysPilings && C.coastal_institute.alwaysPilings && !C.dorm.alwaysPilings, 'alwaysPilings');
      check(!C.founders_hall.demolishable && !C.stadium.demolishable && C.dorm.demolishable, 'demolishable');
      check(C.dorm.shelterOwn && C.res_tower.shelterOwn && !C.library.shelterOwn, 'shelterOwn');
      check(D.rainKinds.hurricane.inches.length === 5 && D.rainKinds.cell.steps === BSU.params.hydro.rain.cellSteps && D.rainKinds.shower.total === 0.04, 'rainKinds');
      // 12. football tables (PLAN_FOOTBALL pass A): roster, prospects, formations, phrases, opponent/coach styles
      const FB = D.football, FPOS = ['QB', 'RB', 'WR', 'OL', 'DL', 'LB', 'DB', 'K'];
      const strs = function (a, min) { return Array.isArray(a) && a.length >= min && a.every(x => typeof x === 'string' && x.length > 0); };
      check(!!FB && FB.positions.join() === FPOS.join() && Object.keys(FB.roster.template).join() === FPOS.join(), 'football: eight rated positions in slot order');
      if (FB) {
        const N = FB.roster.names;
        check(strs(N.first, 20) && strs(N.modern, 8) && strs(N.last, 20) && strs(N.nick, 10) && strs(N.hometowns, 10), 'football: name pools present');
        check(N.first.indexOf('Cécile') < 0 && N.first.indexOf('Beau') >= 0 && N.first.every(n => D.students.firstCajun.indexOf(n) >= 0) && N.modern.every(n => D.students.firstModern.indexOf(n) >= 0), 'football: name pools drawn from the student tables (men only)');
        check(FB.roster.classes.length === 4 && FB.roster.classWeights.length === 4 && Math.abs(FB.roster.classWeights.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'football: four classes whose weights sum to 1');
        for (const p of FPOS) { const t = FB.roster.template[p]; check(!!t && t.jersey.length === 2 && t.jersey[0] <= t.jersey[1] && t.field >= 1 && t.depth >= 1 && typeof t.label === 'string' && t.blurb.length > 0, 'football: roster template ' + p); }
        check(FB.roster.template.OL.field === 5 && FB.roster.template.DL.field === 4 && FB.roster.template.QB.field === 1, 'football: field counts QB 1, OL 5, DL 4');
        const A = FB.prospects.archetypes, ids = new Set(A.map(a => a.id));
        check(A.length >= 12 && ids.size === A.length && FPOS.every(p => A.some(a => a.pos === p)) && FPOS.every(p => FB.prospects.posWeights[p] > 0), 'football: prospect archetypes unique, every position covered');
        check(A.every(a => FPOS.indexOf(a.pos) >= 0 && a.title.length > 0 && a.blurb.split(/\s+/).length <= 14 && Math.abs(a.ratingBias) <= 3 && a.costMult >= 0.8 && a.costMult <= 1.3), 'football: archetype fields (blurb ≤ 14 words, bias ±3, cost ×0.8–1.3)');
        const F = FB.formations, FN = ['iform', 'shotgun', 'punt', 'fieldGoal', 'kickoff', 'victory', 'd43', 'nickel', 'puntReturn', 'fgBlock', 'kickoffReturn'];
        check(FN.every(k => F[k]) && Object.keys(F).length === FN.length, 'football: eleven formation templates');
        for (const k of FN) {
          const f = F[k] || { pos: [], xy: [] }, seen = new Set();
          check(['off', 'def', 'kick'].indexOf(f.side) >= 0 && f.pos.length === 11 && f.xy.length === 11, 'football: formation ' + k + ' has 11 roles and 11 points');
          check(f.xy.every(q => Array.isArray(q) && q.length === 2 && Number.isFinite(q[0]) && Number.isFinite(q[1]) && Math.abs(q[0]) <= 60 && Math.abs(q[1]) <= 26.5), 'football: formation ' + k + ' points are finite and on the field');
          check(f.xy.every(q => { const key = q[0] + ',' + q[1]; if (seen.has(key)) return false; seen.add(key); return true; }), 'football: formation ' + k + ' stacks no two players');
          check(f.pos.every(r => FPOS.indexOf(FB.roles[r]) >= 0), 'football: formation ' + k + ' roles map to rated positions');
        }
        const cnt = (k, r) => F[k].pos.filter(x => x === r).length;
        check(['iform', 'shotgun', 'victory'].every(k => cnt(k, 'QB') === 1 && ['LT', 'LG', 'C', 'RG', 'RT'].every(r => cnt(k, r) === 1)), 'football: offensive sets have one QB and a five-man line');
        check(cnt('punt', 'P') === 1 && cnt('punt', 'LS') === 1 && cnt('fieldGoal', 'K') === 1 && cnt('fieldGoal', 'H') === 1 && cnt('kickoff', 'K') === 1 && cnt('kickoffReturn', 'KR') === 2 && cnt('puntReturn', 'PR') === 1, 'football: special-teams sets name their kicker/holder/returners');
        check(cnt('d43', 'DE') + cnt('d43', 'DT') === 4 && cnt('d43', 'LB') === 3 && cnt('d43', 'CB') + cnt('d43', 'S') === 4 && cnt('nickel', 'NB') === 1 && cnt('nickel', 'LB') === 2, 'football: 4-3 is 4 DL + 3 LB + 4 DB, nickel swaps a LB for a DB');
        check(F.iform.xy[0][0] === -1 && F.iform.xy[2][0] === -7 && F.shotgun.xy[0][0] === -5 && F.fieldGoal.xy[1][0] === -9, 'football: plan depths (I-form QB −1, RB −7; shotgun QB −5; FG kicker −9)');
        const P = FB.phrases, PK = ['run', 'runStuff', 'runLoss', 'runBig', 'passComplete', 'passLoss', 'passZero', 'passBig', 'passIncomplete', 'sack', 'punt', 'fgGood', 'fgMiss', 'interception', 'fumble', 'touchdownRun', 'touchdownPass', 'twoPointGood', 'twoPointFail'];
        let badPhrase = '';
        const vet = function (arr, name) {
          if (!Array.isArray(arr) || arr.length < 4 || arr.length > 8 || new Set(arr).size !== arr.length) { badPhrase = badPhrase || name + ' (4–8 unique variants)'; return; }
          for (const t of arr) {
            if (typeof t !== 'string' || t.length < 8 || t.length > 100) badPhrase = badPhrase || name + ': length "' + t + '"';
            const vars = (String(t).match(/\{[^}]*\}/g) || []);
            for (const v of vars) if (FB.phraseVars.indexOf(v.slice(1, -1)) < 0) badPhrase = badPhrase || name + ': unknown ' + v;
            if (/\{[^}]*$|^[^{]*\}/.test(String(t))) badPhrase = badPhrase || name + ': unbalanced braces';
          }
        };
        for (const k of PK) vet(P[k], k);
        vet(P.reaction && P.reaction.good, 'reaction.good'); vet(P.reaction && P.reaction.bad, 'reaction.bad');
        check(PK.every(k => !!P[k]) && Object.keys(P).length === PK.length + 1 && !badPhrase, 'football: phrase tables — ' + (badPhrase || 'nineteen tables + reaction, 4–8 variants each'));
        check(['run', 'runBig'].every(k => P[k].every(t => t.indexOf('{rb}') >= 0)) && P.passComplete.every(t => t.indexOf('{yds}') >= 0 && (t.indexOf('{wr}') >= 0)) && P.fgGood.every(t => t.indexOf('{k}') >= 0 || t.indexOf('{d}') >= 0) && P.sack.every(t => t.indexOf('{dl}') >= 0), 'football: phrases carry the placeholders their play needs');
      }
      for (const k of Object.keys(D.opponents)) { const o = D.opponents[k]; check(['ground', 'balanced', 'air'].indexOf(o.style) >= 0 && Number.isInteger(o.defBias) && Math.abs(o.defBias) <= 4 && o.colors.length === 2 && o.colors.every(c => /^#[0-9A-Fa-f]{6}$/.test(c)), 'opponent ' + k + ' has style, defBias ±4 and two colors'); }
      check(D.coaches.every(c => ['ground', 'balanced', 'air'].indexOf(c.style) >= 0), 'every coach has a playbook style');
      notes.push('ticker 62, storms 26, gators 14, milestones 28, objectives 25, keys ' + D.keys.length + ', football formations ' + Object.keys(D.football.formations).length + ', archetypes ' + D.football.prospects.archetypes.length);
    } catch (e) {
      fails.push('threw: ' + ((e && e.message) || String(e)));
    }
    if (fails.length) notes.unshift(fails.length + ' failures: ' + fails.slice(0, 12).join(' | '));
    return { ok: fails.length === 0, notes: notes.join('; ') };
  };

  BSU.data = deepFreeze(data);
})();
