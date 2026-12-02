// The campuses and the counters of the movement and scale pass (S6, S16, S2, S13), shared by test/unit/movement.test.mjs (Node, through
// test/domstub.mjs) and tools/qa/movement_scene.mjs (real Chrome: the functions are sent to the page as source), so both measure the same thing.
//
// Every function takes the page's BSU and uses nothing else: they run on any build, the one before the pass included
// (tools/qa/out/index-before.html), which is how the "before" numbers of docs/INTEGRATION_NOTES.md were taken.

/**
 * One of every catalog row that has a footprint (74 of the 87 rows; the other 13 are drag, paint and upgrade tools), on the current game
 * (a fresh seed-42 game at 96): every row unlocked, every section chartered, a Campus Road laid for the rows that need one, each row placed on
 * the legal site nearest the founders' plot through buildings.place (the UI's own validation, so a row that wants a path brings its tie), the rows
 * that do not ask for a path (decorations, lawns, ponds, the cistern, plants) given one tile of path to the network through buildings.linkBuilding,
 * `days` days run so everything finishes, enrolment raised to `students`, the agents regenerated.
 * Returns { placed: {rowId: buildingId | -1 (a plant)}, refused: {rowId: reason}, linked: {rowId: bool}, rows: [ids] }.
 */
export function buildEveryRowCampus(BSU, opts) {
  opts = opts || {};
  var s = BSU.state, B = BSU.buildings, W = BSU.MAP.W, H = BSU.MAP.H, C = BSU.data.catalog, f = s.plot.founders;
  BSU.progress.unlocked = function () { return true; }; BSU.progress.unlockOk = function () { return true; };
  s.economy.cash = 1e10; s.economy.suppressCoverage = true;
  for (var k = 0; k < 40; k++) { var sec = BSU.land.sections(s).filter(function (x) { return x.forSale && !x.owned; }); if (!sec.length) break; BSU.headless.charter(sec[0].id, true); }
  var skip = opts.skip || {};
  var rows = BSU.data.catalogList.filter(function (r) { return r.kind === 'footprint' && !skip[r.id] && !(r.id === 'founders_hall' && B.count(s, 'founders_hall') > 0); });
  var isPlant = function (r) { return r.id === 'live_oak' || r.id === 'cypress' || r.id === 'azalea'; };
  rows.sort(function (a, b) { return (isPlant(a) ? 1 : 0) - (isPlant(b) ? 1 : 0) || (b.w * b.h) - (a.w * a.h) || a.n - b.n; });   // the largest first; the plants last (a later building would clear them)
  var placed = {}, refused = {}, linked = {}, plants = {};
  if (B.count(s, 'founders_hall') > 0) { placed.founders_hall = B.list(s, 'founders_hall')[0].id; linked.founders_hall = true; }
  // a Campus Road on the longest straight piece of free dry ground near the founders' plot (the Stadium, the Wastewater Plant and the Bus Depot want a road in reach)
  var roadY = -1, bestRun = null;
  for (var dy = -20; dy <= 24; dy++) {
    var y = f.ty + dy; if (y < 2 || y >= H - 2) continue;
    var cur = [];
    for (var x = Math.max(2, f.tx - 34); x <= Math.min(W - 3, f.tx + 12); x++) {
      var c0 = B.canPlace(s, 'road', x, y, { ignoreCash: true }), dry = c0 && c0.ok && s.tiles.type[y * W + x] >= 4 && s.tiles.type[y * W + x] <= 5;
      if (dry) cur.push(y * W + x); else { if (cur.length >= 10 && (!bestRun || cur.length - Math.abs(dy) * 0.4 > bestRun.score)) bestRun = { run: cur.slice(0, 22), score: cur.length - Math.abs(dy) * 0.4, y: y }; cur = []; }
    }
    if (cur.length >= 10 && (!bestRun || cur.length - Math.abs(dy) * 0.4 > bestRun.score)) bestRun = { run: cur.slice(0, 22), score: cur.length - Math.abs(dy) * 0.4, y: y };
  }
  if (bestRun) { var pr = B.placeRun(s, 'road', bestRun.run, {}); if (pr && pr.ok) roadY = bestRun.y; }
  var linkOk = function (c) { return c && c.ok && !c.unlinked; };
  /** no other building within one tile of the footprint (the game's own soft spacing), and, for a row that brings no path of its own, a path of the campus network within 3 tiles */
  var roomy = function (row, tx, ty, needNet) {
    var conn = needNet ? B.connectedMask(s) : null, net = !needNet;
    for (var yy = ty - 3; yy <= ty + row.h + 2; yy++) for (var xx = tx - 3; xx <= tx + row.w + 2; xx++) {
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      var i = yy * W + xx, ring1 = xx >= tx - 1 && xx <= tx + row.w && yy >= ty - 1 && yy <= ty + row.h;
      if (ring1 && s.tiles.owner[i] >= 0) return false;
      if (conn && conn[i]) net = true;
    }
    return net;
  };
  var find = function (row, needLink) {
    for (var r = 2; r <= 70; r++) for (var dy2 = -r; dy2 <= r; dy2++) for (var dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy2)) !== r) continue;
      var tx = f.tx + dx, ty = f.ty + dy2; if (tx < 1 || ty < 1 || tx > W - row.w - 1 || ty > H - row.h - 1) continue;
      if (!roomy(row, tx, ty, !row.pathAdjacency)) continue;
      if (isPlant(row) && s.veg.some(function (v) { return v && Math.max(Math.abs(v.tx - tx), Math.abs(v.ty - ty)) <= 2; })) continue;   // a plant of its own, clear of every other
      var c = B.canPlace(s, row.id, tx, ty, { rot: 0, ignoreCash: true });
      if (needLink ? linkOk(c) : (c && c.ok)) return { tx: tx, ty: ty };
    }
    return null;
  };
  rows.forEach(function (row) {
    var at = find(row, row.pathAdjacency) || (row.pathAdjacency ? find(row, false) : null);
    if (!at) { refused[row.id] = 'no legal site'; return; }
    var p = B.place(s, row.id, at.tx, at.ty, { rot: 0 });
    if (!p || !p.ok) { refused[row.id] = (p && p.reason) || 'refused'; return; }
    placed[row.id] = Number.isInteger(p.id) ? p.id : -1;
    if (placed[row.id] >= 0) {
      var b = B.get(s, placed[row.id]);
      // linked = a path, road or boardwalk of the campus network on its edge. A row that asks for no path gets the Issues tray's own tie; one that the game
      // counts as linked across Founders' lawn (the hall's ring is the root of the network) gets one tile of path on its edge, so every row is measured alike
      var touch = function () { var conn = B.connectedMask(s), e = BSU.edgeTiles(b.tx, b.ty, b.w, b.h); for (var q = 0; q < e.length; q++) { var sf = s.tiles.surface[e[q]]; if (sf >= 1 && sf <= 3 && conn[e[q]]) return true; } return false; };
      if (b && !touch()) B.linkBuilding(s, b.id);
      if (b && !touch()) { var ed = BSU.edgeTiles(b.tx, b.ty, b.w, b.h); for (var q4 = 0; q4 < ed.length && !touch(); q4++) { var c4 = B.canPlace(s, 'path', ed[q4] % W, (ed[q4] / W) | 0, { ignoreCash: true }); if (c4 && c4.ok) B.placeRun(s, 'path', [ed[q4]], {}); } }
      linked[row.id] = !!(b && touch());
    } else {   // a plant: one path tile beside it when none is there
      linked[row.id] = false; plants[row.id] = [at.tx, at.ty];
      var nb = BSU.nbr4(at.ty * W + at.tx);
      for (var q2 = 0; q2 < nb.length && !linked[row.id]; q2++) { var sf = s.tiles.surface[nb[q2]]; if (sf === 1 || sf === 2 || sf === 3) linked[row.id] = true; }
      for (var q3 = 0; q3 < nb.length && !linked[row.id]; q3++) { var t1 = B.runTie(s, 'path', [nb[q3]]); var r1 = B.placeRun(s, 'path', [nb[q3]], {}); if (r1 && r1.ok && r1.placed) linked[row.id] = true; void t1; }
    }
  });
  BSU.headless.fastForwardDays(opts.days || 30);
  for (var i = 0; i < s.buildings.length; i++) { var bb = s.buildings[i]; if (bb && bb.built < 1 && !bb.ruin) bb.built = 1; }
  var want = opts.students || 5000;
  if (s.economy.students < want) BSU.economy.addStudents(s, want - s.economy.students, 'qa');
  BSU.agents.regenerate(s);
  void C;
  return { placed: placed, refused: refused, linked: linked, plants: plants, rows: ['founders_hall'].concat(rows.map(function (r) { return r.id; })).filter(function (id, k, a) { return a.indexOf(id) === k; }), roadY: roadY };
}

/**
 * Run `ticks` sim ticks and count, per catalog row, the visits its buildings get: a visit is one student coming to rest there after a walk.
 *   enter : the student is inside the building (class, a meal, a visit, home for the night, a shift)
 *   stop  : the student stands still outdoors on the building's own ground or within 1 tile of its footprint (a door step, a lawn, a viewing edge);
 *           a student standing between two buildings counts for both (the counter does not know which one it came for, and must not guess)
 * A plant row (live_oak, cypress, azalea) is counted by standing on one of the 8 tiles around the plant placed by buildEveryRowCampus (opts.plants: {rowId: [tx, ty]}).
 * → { rows: {rowId: {enter, stop, agents (distinct students), peak (most at once)}}, ticks, agents (the mean number present), walkers (mean outdoors and moving), carry }
 * Pass the returned `carry` back as opts.carry to go on counting in a later call (the scene counts a day at a time); the totals are then cumulative.
 */
export function countVisits(BSU, ticks, opts) {
  opts = opts || {};
  var c0 = opts.carry || { rows: {}, prev: new Map(), sumA: 0, sumW: 0, ticks: 0 };
  var s = BSU.state, W = BSU.MAP.W, rows = c0.rows, prev = c0.prev, now = {}, plants = opts.plants || {}, sumA = c0.sumA, sumW = c0.sumW;
  var rec = function (id) { return rows[id] || (rows[id] = { enter: 0, stop: 0, agents: new Set(), peak: 0 }); };
  /** every building (and plant) this standing student is at: [[key, rowId]…] */
  var nearAll = function (a) {
    var out = [], i = (a.ty | 0) * W + (a.tx | 0), o = s.tiles.owner[i];
    if (o >= 0 && s.buildings[o]) return [['stop:' + o, s.buildings[o].type]];
    for (var k = 0; k < s.buildings.length; k++) {
      var b = s.buildings[k]; if (!b) continue;
      var dx = Math.max(b.tx - a.tx, 0, a.tx - (b.tx + b.w)), dy = Math.max(b.ty - a.ty, 0, a.ty - (b.ty + b.h));
      if (Math.max(dx, dy) <= 1.001) out.push(['stop:' + b.id, b.type]);
    }
    for (var id in plants) { var p = plants[id]; if (Math.max(Math.abs(a.tx - (p[0] + 0.5)), Math.abs(a.ty - (p[1] + 0.5))) <= 1.5) out.push(['stop:plant:' + id, id]); }
    return out;
  };
  for (var t = 0; t < ticks; t++) {
    BSU.headless.tick(1);
    for (var id2 in now) now[id2] = 0;
    var A = s.agents, present = 0, walkers = 0;
    for (var k2 = 0; k2 < A.length; k2++) {
      var a = A[k2]; if (!a || a.state === 'GONE' || a.arrival) continue;
      present++;
      var moving = a.state === 'WALK' || a.state === 'FLEE' || a.state === 'WADE' || a.approach || a.step > 0.001;
      if (moving && !a.inside) walkers++;
      var at = [], kind = 'stop';
      if (a.inside) { var b2 = a.target >= 0 && a.goal !== 'idle' ? s.buildings[a.target] : (a.home >= 0 ? s.buildings[a.home] : null); kind = 'enter'; if (b2) at = [['enter:' + b2.id, b2.type]]; }
      else if (!moving) at = nearAll(a);
      var was = prev.get(a.id) || '', cur = '';
      for (var q = 0; q < at.length; q++) {
        var key = '|' + at[q][0] + '|'; cur += key; now[at[q][1]] = (now[at[q][1]] || 0) + 1;
        if (was.indexOf(key) < 0) { var r = rec(at[q][1]); r[kind]++; r.agents.add(a.id); }
      }
      prev.set(a.id, cur);
    }
    for (var id3 in now) { var r3 = rec(id3); if (now[id3] > r3.peak) r3.peak = now[id3]; }
    sumA += present; sumW += walkers;
  }
  var out = {}, total = c0.ticks + ticks;
  for (var id4 in rows) out[id4] = { enter: rows[id4].enter, stop: rows[id4].stop, agents: rows[id4].agents.size, peak: rows[id4].peak };
  return { rows: out, ticks: total, agents: sumA / Math.max(1, total), walkers: sumW / Math.max(1, total), carry: { rows: rows, prev: prev, sumA: sumA, sumW: sumW, ticks: total } };
}

/** charter every section that is for sale (the test sites need more ground than the first charter) */
export function charterAll(BSU) {
  var s = BSU.state;
  for (var k = 0; k < 40; k++) { var sec = BSU.land.sections(s).filter(function (x) { return x.forSale && !x.owned; }); if (!sec.length) break; BSU.headless.charter(sec[0].id, true); }
  return true;
}

/** free, dry, chartered-or-not ground with nothing on it over the whole rectangle (the test sites are found with this, then asked of the game's own canPlace) */
export function clearGround(BSU, x0, y0, x1, y1) {
  var s = BSU.state, W = BSU.MAP.W, H = BSU.MAP.H, tl = s.tiles, T = BSU.T;
  for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
    if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
    var i = y * W + x;
    if (tl.owner[i] >= 0 || tl.surface[i] || tl.crest[i] > 0 || (tl.type[i] !== T.DRY && tl.type[i] !== T.HIGH && tl.type[i] !== T.DRAINED) || (tl.flags[i] & (BSU.FLAG.PRESERVE | BSU.FLAG.MOUND | BSU.FLAG.CANAL))) return false;
  }
  return true;
}

/** place `rowId` in the open: a block of free dry ground 4 tiles wide all round it, its own path to the network → {id, tx, ty} | null */
export function openSite(BSU, rowId, far) {
  var s = BSU.state, B = BSU.buildings, f = s.plot.founders, row = BSU.data.catalog[rowId];
  for (var r = (far || 5); r < 60; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    var tx = f.tx + dx, ty = f.ty + dy;
    if (!clearGround(BSU, tx - 4, ty - 4, tx + row.w + 3, ty + row.h + 3)) continue;
    var c = B.canPlace(s, rowId, tx, ty, { rot: 0, ignoreCash: true }); if (!c || !c.ok || c.unlinked) continue;
    var p = B.place(s, rowId, tx, ty, { rot: 0 }); if (p && p.ok) return { id: p.id, tx: tx, ty: ty };
  }
  return null;
}

/** place `rowId` hemmed in: a Lecture Hall against its back (the −x side) and a path along its front (the +x side), so no larger site fits → {id, hall, tx, ty} | null */
export function hemmedSite(BSU, rowId, far) {
  var s = BSU.state, B = BSU.buildings, W = BSU.MAP.W, f = s.plot.founders, C = BSU.data.catalog, row = C[rowId], hall = C.lecture_hall;
  for (var r = (far || 5); r < 60; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    var tx = f.tx + dx, ty = f.ty + dy;
    if (!clearGround(BSU, tx - hall.w - 2, ty - 3, tx + row.w + 2, ty + Math.max(row.h, hall.h) + 2)) continue;
    var run = []; for (var y = ty - 1; y <= ty + row.h; y++) run.push(y * W + tx + row.w);
    var q = B.runQuote(s, 'path', run, {}); if (!q || q.placed !== run.length) continue;
    var ph = B.canPlace(s, 'lecture_hall', tx - hall.w, ty, { rot: 0, ignoreCash: true }); if (!ph || !ph.ok) continue;
    B.placeRun(s, 'path', run, {});
    var c = B.canPlace(s, rowId, tx, ty, { rot: 0, ignoreCash: true }); if (!c || !c.ok) continue;
    var p = B.place(s, rowId, tx, ty, { rot: 0 }); if (!p || !p.ok) continue;
    var h2 = B.place(s, 'lecture_hall', tx - hall.w, ty, { rot: 0 });
    return { id: p.id, hall: h2 && h2.ok ? h2.id : -1, tx: tx, ty: ty };
  }
  return null;
}

/** every building as [id, type, tx, ty, w, h, tier] */
export function rectsOf(BSU) {
  var s = BSU.state, out = [];
  for (var k = 0; k < s.buildings.length; k++) { var b = s.buildings[k]; if (b) out.push([b.id, b.type, b.tx, b.ty, b.w, b.h, b.tier | 0]); }
  return out;
}

/** tiles where the owner map and the buildings' rectangles disagree (two buildings on one tile, a tile owned by nobody's rectangle): 0 on a sound map */
export function overlapCount(BSU) {
  var s = BSU.state, W = BSU.MAP.W, own = new Map(), bad = 0;
  for (var k = 0; k < s.buildings.length; k++) {
    var b = s.buildings[k]; if (!b) continue;
    for (var y = b.ty; y < b.ty + b.h; y++) for (var x = b.tx; x < b.tx + b.w; x++) { var i = y * W + x; if (own.has(i) || s.tiles.owner[i] !== b.id) bad++; own.set(i, b.id); }
  }
  for (var i2 = 0; i2 < s.tiles.owner.length; i2++) if (s.tiles.owner[i2] >= 0 && !own.has(i2)) bad++;
  return bad;
}

/**
 * Turn building `id` into what a save made before the pass holds: the same building on the `w` × `h` site it had then (the corner that faces its path
 * stays, the tiles behind it go back to open ground), optionally at `tier`. Nothing else is touched. → the building
 */
export function asOldSave(BSU, id, w, h, tier) {
  var s = BSU.state, W = BSU.MAP.W, b = BSU.buildings.get(s, id);
  var tx = b.tx + (b.w - w), ty = b.ty + (b.h - h);
  for (var y = b.ty; y < b.ty + b.h; y++) for (var x = b.tx; x < b.tx + b.w; x++) if (x < tx || y < ty) { var i = y * W + x; s.tiles.owner[i] = -1; BSU.terrain.rewalk(s, i); }
  b.tx = tx; b.ty = ty; b.w = w; b.h = h;
  if (Number.isInteger(tier)) { b.tier = tier; b.upgradeDoneDay = -1; if (b.data) delete b.data.growTier; }
  BSU.buildings.reset(s, false);   // (the module's caches are rebuilt from the state, as after a load)
  return b;
}
