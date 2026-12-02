// Unit test for src/js/buildings.js: loads contract.js + the manifest modules that exist before
// buildings.js (missing ones are stubbed per docs/briefs/buildings.md §7), then buildings.js,
// through makeWindow() from test/domstub.mjs with vm.runInContext; runs BSU.buildings.selfTest()
// and the scenario checks from the brief's "Done means" list.
// Usage: node test/unit/buildings.test.mjs   (exit 1 on any failure)
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeWindow } from '../domstub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
let failures = 0, passes = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } else { passes++; console.log('ok  :', msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

// --- load ------------------------------------------------------------------
const src = readFileSync(join(root, 'src', 'js', 'buildings.js'), 'utf8');
ok(!/<\/script/i.test(src), 'no "</script" in source');
ok(!/Math\.random/.test(src), 'no Math.random in source');

const win = makeWindow();
win.BSU_FORCE_HEADLESS = true;
const ctx = vm.createContext(win);
const manifest = JSON.parse(readFileSync(join(root, 'src', 'manifest.json'), 'utf8')).modules;
const upTo = manifest.slice(0, manifest.indexOf('buildings.js'));
const loaded = new Set();
for (const f of upTo) {
  const p = join(root, 'src', 'js', f);
  if (!existsSync(p)) { console.log('skip:', f, '(not written yet)'); continue; }
  vm.runInContext(readFileSync(p, 'utf8'), ctx, { filename: f });
  loaded.add(f);
}
// brief §7 stubs for the modules that do not exist yet
vm.runInContext(`
  BSU.terrain = BSU.terrain || { setSurface(s,i,v){ s.tiles.surface[i]=v; BSU.terrain.touch(s,i,'surface'); }, setElev(s,i,v){ s.tiles.elev[i]=v; }, setFlag(s,i,b,on){ on? s.tiles.flags[i]|=b : s.tiles.flags[i]&=~b; }, touch(s,i,w){ BSU.events.emit(BSU.EV.TILE_CHANGED,{i,tx:i&63,ty:i>>6,what:w,chunk:0}); }, rewalk(){}, classify(){}, ridgeFull(){ return null; }, plantVeg(s,t,x,y){ s.veg.push({type:t,tx:x,ty:y,stage:0,plantedDay:0,planted:true}); }, removeVeg(s,k){ s.veg.splice(k,1); }, bank(ty){ return 57; } };
  BSU.hydro = BSU.hydro || { footprintDepth(){ return 0; }, depthAt(){ return 0; }, riskAt(){ return 0; }, markCanal(s,i,on){ on? s.tiles.flags[i]|=BSU.FLAG.CANAL : s.tiles.flags[i]&=~BSU.FLAG.CANAL; }, markPond(){}, markLeveeChange(){}, networks(){ return []; }, stormLog(){ return {held:[],overtopped:[],breached:[]}; }, floodedBuildings(){ return []; }, pumpRunning(){ return false; } };
  BSU.economy = BSU.economy || { canAfford(s,c){ return s.economy.cash - c >= -s.economy.loanLimit; }, charge(s,c,k){ if (!this.canAfford(s,c)) return false; s.economy.cash -= c; return true; }, refund(s,a){ s.economy.cash += a; }, post(){} };
  BSU.progress = BSU.progress || { unlocked(){ return true; }, unlockReason(){ return ''; }, unlockOk(){ return true; }, earned(){ return false; }, timer(){ return null; }, timers(){ return []; }, removeTimer(){}, receiverActive(){ return false; } };
  BSU.weather = BSU.weather || { date(s){ return BSU.dayParts(s.calendar.day); }, storm(s){ return s.storms.current; }, forecastSurge(){ return 5; } };
  BSU.wildlife = BSU.wildlife || { onCampus(){ return []; }, nutriaTraps(){ return false; }, applyEcologyOnce(){} };
`, ctx);
let threw = null;
const t0 = performance.now();
try { vm.runInContext(src, ctx, { filename: 'buildings.js' }); } catch (e) { threw = e; }
const loadMs = performance.now() - t0;
ok(!threw, 'buildings.js loads in the DOM stub without throwing' + (threw ? ': ' + (threw.stack || threw) : ''));
if (threw) process.exit(1);
ok(loadMs < 50, `definition time ${loadMs.toFixed(1)} ms < 50 ms`);
const BSU = win.BSU;
const B = BSU.buildings;
ok(B && typeof B === 'object', 'BSU.buildings exists');
for (const fn of ['init', 'reset', 'tick', 'selfTest', 'canPlace', 'place', 'placeRun', 'remove', 'undo', 'list', 'get', 'at', 'count', 'has', 'footprint', 'coverage', 'auras', 'recomputeCoverage', 'protection', 'gaps', 'ringClosed', 'coveTilesUnreached', 'boundaryLevees', 'repair', 'repairAll', 'repairLevee', 'repairAllLevees', 'retrofitPilings', 'regrade', 'rename', 'upgrade', 'setPolicy', 'refuel', 'boardUp', 'sandbags', 'applyWindPulse', 'applySubsidence', 'onIntegrityChanged', 'damageReport', 'shelter', 'shelterAssignments', 'stats', 'upkeepTotal', 'leveeRuns', 'dumpsterTile', 'unlocked', 'constructionMult', 'effective', 'dirtyRing', 'shelterOverflow', 'gatorClosed', 'boilWaterTriggered', 'clearBoilWater']) {
  ok(typeof B[fn] === 'function', 'BSU.buildings.' + fn + ' is a function');
}
ok(B.placeOpts && typeof B.placeOpts === 'object', 'placeOpts documented');

// --- init on a dummy root, then selfTest (harness-owned flag) --------------
const dummy = BSU.newState(0);
BSU.state = dummy;
B.init(dummy); B.reset(dummy, true);
const errorsBefore = BSU.errors.size;
BSU.SELFTEST = true;
let st;
const t1 = performance.now();
try { st = B.selfTest(); } catch (e) { st = { ok: false, notes: 'threw: ' + (e.stack || e) }; } finally { BSU.SELFTEST = false; }
const stMs = performance.now() - t1;
ok(st && st.ok === true, 'selfTest().ok === true — ' + (st && st.notes));
ok(BSU.errors.size === errorsBefore, 'BSU.errors did not grow during selfTest');
ok(stMs < 200, `selfTest ran in ${stMs.toFixed(1)} ms < 200 ms`);

// --- scenario: the brief §7 isolation script (Founders' + a dorm, 2 days → Boudreaux Hall) -----
const s = BSU.newState(21);
for (let i = 0; i < 4096; i++) { s.tiles.owner[i] = -1; s.tiles.elev[i] = 6; s.tiles.type[i] = BSU.T.DRY; }
s.plot.bank0 = 57; s.plot.founders = { tx: 50, ty: 7 }; s.plot.highway = [52, 116, 180, 244, 308, 372, 436]; s.plot.cove = []; s.plot.mouth = [0, 0, 0]; s.plot.bayou = []; s.plot.cheniers = []; s.plot.mounds = [];
for (const i of s.plot.highway) s.tiles.surface[i] = 2;
s.economy.suppressCoverage = false;
BSU.state = s;
B.reset(s, true);
const pf = B.place(s, 'founders_hall', 50, 7, { ignoreCash: true, instant: true });
ok(pf.ok && pf.id === 0 && s.buildings[0].built === 1, "Founders' Hall placed instantly and free");
eq(s.economy.cash, 4000000, 'founders was free');
const cp = B.canPlace(s, 'dorm', 46, 7, { rot: 0 });
ok(cp.ok && cp.color === 'green' && cp.cost === 700000 && cp.access, 'dorm next to Founders\' edge tile: ' + cp.reason);
const lay = (x, y, v = 1) => BSU.terrain.setSurface(s, BSU.idx(x, y), v);   // through the terrain API → tile:changed
const events = [];
for (const n of ['building:placed', 'building:complete', 'coverage:changed', 'ring:changed', 'power:blackout']) BSU.events.on(n, (p) => events.push({ n, p }), 'test');
const pd = B.place(s, 'dorm', 46, 7, { rot: 0 });
ok(pd.ok && pd.id === 1, 'dorm placed');
eq(s.economy.cash, 3300000, 'place charges cash (economy stub)');
eq(s.buildings[1].name, 'Boudreaux Hall', 'auto-name Boudreaux Hall');
eq(s.buildings[1].built, 0, 'built starts at 0');
ok(events.some(e => e.n === 'building:placed' && e.p.id === 1 && e.p.type === 'dorm' && e.p.cost === 700000), 'building:placed reached the live bus with cost');
for (let d = 1; d <= 3; d++) { s.calendar.day = d; B.tick(s, { newDay: true, newMonth: false, newYear: false, day: d }); }
eq(s.buildings[1].built, 1, 'dorm complete after 2 days');
eq(s.buildings[1].builtDay, 2, 'builtDay 2');
eq(events.filter(e => e.n === 'building:complete' && e.p.id === 1).length, 1, 'building:complete exactly once');
const pd2 = B.place(s, 'dorm', 46, 9, { rot: 0 });
ok(pd2.ok && s.buildings[pd2.id].name === 'Fontenot Hall', 'second dorm is Fontenot Hall (' + (pd2.ok ? s.buildings[pd2.id].name : pd2.reason) + ')');

// --- scenario: illegal placements carry the documented reasons ----------------
const TIE_REASON = B.TIE_REASON; ok(TIE_REASON === "Can't reach a path: draw one from campus first", 'paths pass: the tie reason is exported');
{ const nr = B.canPlace(s, 'dorm', 20, 40, {}); ok(!nr.ok && nr.reason === TIE_REASON && nr.nearest && Number.isInteger(nr.nearest.i) && nr.unlinked === true, 'no path within 12 while the window is open: refused with the tie reason and the nearest network tile (' + JSON.stringify(nr.nearest) + ')'); }
{ const st = B.canPlace(s, 'stadium', 40, 20, {}); ok(!st.ok && (st.reason === TIE_REASON || (st.connector && /^Needs a Road/.test(st.reason))), 'stadium: access checked before road (order): ' + st.reason); }
eq(B.canPlace(s, 'dorm', 50, 8, {}).reason, 'Occupied', 'occupied reason');
eq(B.canPlace(s, 'founders_hall', 10, 10, {}).reason, 'Founders’ Hall goes on the ridge', 'founders elsewhere');
for (let y = 10; y <= 16; y++) lay(50, y);
s.economy.cash = -1900000;
eq(B.canPlace(s, 'dorm', 47, 11, {}).reason, 'Not enough cash', 'cash reason');
ok(B.canPlace(s, 'dorm', 47, 11, { ignoreCash: true }).ok, 'ignoreCash still validates and passes');
s.economy.cash = 4000000;
// preserve refused for a dorm; marsh gives pilings
for (let x = 20; x <= 25; x++) for (let y = 20; y <= 25; y++) { const i = BSU.idx(x, y); s.tiles.elev[i] = 1; s.tiles.type[i] = BSU.T.MARSH; }
for (let x = 26; x <= 40; x++) lay(x, 22);   // a path (unconnected)
{ const ru = B.canPlace(s, 'dorm', 23, 21, {}); ok(ru.ok === false && ru.reason === TIE_REASON && ru.unlinked === true && ru.connector === null, 'paths pass: beside an unlinked path with no network within 12 → refused while fewer than 5 buildings stand (' + ru.reason + ')'); }
for (let y = 8; y <= 22; y++) lay(40, y);    // connect it to the Founders' ring
for (let x = 40; x <= 49; x++) lay(x, 8);    // (49,8) is a Founders' west edge tile
B.tick(s, {});
const mp = B.canPlace(s, 'dorm', 23, 21, {});
ok(mp.ok && mp.needsPilings && mp.pilingsCost === 280000 && mp.color === 'yellow' && mp.cost === 980000, 'marsh dorm: pilings auto-applied (' + mp.reason + ' ' + mp.cost + ')');
s.tiles.flags[BSU.idx(23, 21)] |= BSU.FLAG.PRESERVE;
eq(B.canPlace(s, 'dorm', 23, 21, {}).reason, 'Preserve', 'preserve reason');
s.tiles.flags[BSU.idx(23, 21)] &= ~BSU.FLAG.PRESERVE;
{ const rm = B.canPlace(s, 'road', 23, 23, {}); ok(rm.ok && rm.piled === true && rm.cost === BSU.params.build.pileRoadCost, 'road on marsh: laid on pilings at the piled price (movement and scale pass, S2): ' + rm.reason + ' ' + rm.cost); }
ok(B.canPlace(s, 'boardwalk', 23, 23, {}).ok, 'boardwalk on marsh');

// --- bridge pass: the Pedestrian Bridge drag (water only, both ends on land, $45k/tile, landings get a path) ----
{
  const W64 = 64, at = (x, y) => y * W64 + x;
  for (let x = 23; x <= 25; x++) for (let y = 29; y <= 31; y++) { const i = at(x, y); s.tiles.type[i] = BSU.T.BAYOU; s.tiles.flags[i] |= BSU.FLAG.BAYOU; s.tiles.elev[i] = -2; s.tiles.depth[i] = 2; }
  eq(B.canPlace(s, 'bridge', 22, 30, {}).reason, 'Bridges go over water', 'bridge on land is refused');
  eq(B.canPlace(s, 'bridge', 24, 30, {}).reason, 'Both ends must reach land', 'a lone mid-channel bridge tile does not reach land');
  const edge = B.canPlace(s, 'bridge', 23, 30, {});
  ok(edge.ok && edge.cost === 45000, 'a bridge tile beside the bank is fine at $45k (' + edge.reason + ' ' + edge.cost + ')');
  const noLand = B.placeRun(s, 'bridge', [at(24, 30), at(24, 31)], { ignoreCash: true });
  ok(noLand.placed === 0 && noLand.skipped.length === 2 && noLand.skipped[0].reason === 'Both ends must reach land', 'a run that never touches land is refused with the plain reason');
  const cash0 = s.economy.cash, up0 = B.upkeepTotal(s);
  const span = B.placeRun(s, 'bridge', [at(22, 30), at(23, 30), at(24, 30), at(25, 30), at(26, 30)], {});
  // crossings pass: the bridge now ties itself in like every other access drag — the east landing (26,30) is 8 tiles south of the connected path on row 22,
  // so 7 tiles of gravel come along ($14k) on the same purchase and the same undo record (the two-bank rules are in crossings.test.mjs)
  ok(span.ok && span.placed === 5 && span.tie && span.tie.tiles.length === 7 && span.tie.cost === 14000 && span.cost === 3 * 45000 + 2 * 2000 + 14000, 'land-to-land run: 3 bridge tiles + 2 gravel landings ($139k) + a 7-tile tie to the campus path ($14k) (' + span.placed + ', ' + span.cost + ')');
  ok(B.connectedMask(s)[at(24, 30)] === 1 && B.connectedMask(s)[at(22, 30)] === 1, 'the bridge and both landings are on the campus network');
  ok([23, 24, 25].every(x => s.tiles.surface[at(x, 30)] === BSU.SURF.BRIDGE) && s.tiles.surface[at(22, 30)] === BSU.SURF.PATH && s.tiles.surface[at(26, 30)] === BSU.SURF.PATH, 'water tiles carry SURF.BRIDGE, the landings a path');
  ok([23, 24, 25].every(x => s.tiles.walk[at(x, 30)] > 0), 'bridge tiles are walkable');
  eq(cash0 - s.economy.cash, 153000, 'the run charged $153k ($139k + the $14k tie)');
  eq(B.upkeepTotal(s) - up0, 900, 'upkeep +$300 per bridge tile');
  eq(B.canPlace(s, 'bridge', 24, 30, {}).reason, 'Already a bridge', 'already a bridge');
  eq(B.canPlace(s, 'path', 24, 30, {}).reason, 'Not on water', 'a path still cannot go on the water');
  const ext = B.canPlace(s, 'bridge', 24, 31, {});
  ok(ext.ok, 'a tile beside an existing bridge extends it (' + ext.reason + ')');
  const u = B.undoInfo(s); ok(u && u.ok !== false, 'the run is undoable: ' + JSON.stringify(u).slice(0, 80));
  ok(B.undo(s) && [23, 24, 25, 22, 26].every(x => s.tiles.surface[at(x, 30)] === BSU.SURF.NONE) && [23, 24, 25, 26, 27, 28, 29].every(y => s.tiles.surface[at(26, y)] === BSU.SURF.NONE) && s.economy.cash === cash0, 'undo clears the bridge, its landings and its tie, and refunds');
}

// --- scenario: cost math (§0.3 examples) --------------------------------------
for (let x = 30; x <= 32; x++) for (let y = 12; y <= 13; y++) { const i = BSU.idx(x, y); s.tiles.elev[i] = 2.5; s.tiles.type[i] = BSU.T.WET; }
for (let x = 30; x <= 33; x++) lay(x, 14); for (let y = 8; y <= 14; y++) lay(33, y); for (let x = 34; x <= 40; x++) lay(x, 8);
B.tick(s, {});
const wet = B.canPlace(s, 'dorm', 30, 12, {});
ok(wet.ok && Math.abs(wet.terrainMod - 0.2) < 1e-9 && wet.cost === 840000, 'Wet +20% → $840k (' + wet.reason + ' ' + wet.cost + ')');
s.calendar.day = BSU.dateToDay('Jun 1', 1);
const sum = B.canPlace(s, 'dorm', 30, 12, {});
ok(sum.summer && sum.cost === Math.round(700000 * 1.2 * 0.85), 'summer −15% on top: ' + sum.cost);
eq(B.constructionMult(s), 0.85, 'constructionMult in summer');
s.calendar.day = 3;
s.tiles.elev[BSU.idx(30, 12)] = 4.5;
const gr = B.canPlace(s, 'dorm', 30, 12, {});
ok(gr.needsGrading && gr.gradingCost === 90000 && gr.cost === 840000 + 90000, 'grading $15k × 6 (' + gr.cost + ')');
const pg = B.place(s, 'dorm', 30, 12, {});
ok(pg.ok && Math.abs(s.tiles.elev[BSU.idx(30, 12)] - s.tiles.elev[BSU.idx(31, 12)]) < 1e-6, 'grading levelled the footprint');

// --- scenario: coverage + effective + undo/demolish on the live bus ---------------
// paths pass: (44,1) is within the 12-tile auto-tie now, so the "needs a path" case moves to x=20 (beyond reach of every path)
const ps = B.place(s, 'substation', 20, 1, {}), pt = B.place(s, 'water_tower', 20, 4, {});
ok(!ps.ok && ps.reason === TIE_REASON && !pt.ok, 'substation needs a path too (beyond tie reach): ' + ps.reason + ' / ' + pt.reason);
ok(B.canPlace(s, 'substation', 44, 3, {}).connector && B.canPlace(s, 'substation', 44, 3, {}).connector.tiles.length === 3, 'substation 3 tiles above the path: a 3-tile connector is offered');
for (let x = 41; x <= 46; x++) lay(x, 9);
for (let y = 3; y <= 9; y++) lay(43, y);
B.tick(s, {});
const ps2 = B.place(s, 'substation', 44, 3, {}), pt2 = B.place(s, 'water_tower', 44, 5, {});
ok(ps2.ok && pt2.ok, 'substation + tower placed (' + ps2.reason + ' / ' + pt2.reason + ')');
for (let d = 4; d <= 6; d++) { s.calendar.day = d; B.tick(s, { newDay: true, day: d }); }
ok(s.buildings[1].powered && s.buildings[1].watered && s.buildings[0].powered, 'dorm and Founders\' covered');
eq(B.effective(s, 1), 1, 'effective 1');
ok(B.coverage(s, 'power', 46, 7) === 1 && B.coverage(s, 'water', 46, 7) === 1, 'coverage(power/water) at the dorm');
ok(B.stats(s).beds === 750 && B.stats(s).seats === 300, 'stats beds 300 + 300 + 150 (half-covered) / seats 300 (' + JSON.stringify([B.stats(s).beds, B.stats(s).seats]) + ')');
s.buildings[ps2.id].flooded = true; BSU.events.emit('building:flooded', { id: ps2.id, type: 'substation', depth: 0.4 }); B.tick(s, {});
ok(events.some(e => e.n === 'power:blackout' && e.p.provider === ps2.id && e.p.cause === 'flood'), 'flooded substation → power:blackout on the bus');
eq(B.effective(s, 1), 0.5, 'dorm at 0.5 without power');
s.buildings[ps2.id].flooded = false; BSU.events.emit('building:dried', { id: ps2.id, type: 'substation', depth: 0 }); B.tick(s, {});
eq(B.effective(s, 1), 1, 'restored');
const cashBefore = s.economy.cash;
const rm = B.remove(s, pg.id);
ok(rm.ok && rm.refund === 280000 && s.economy.cash === cashBefore + 280000 && s.buildings[pg.id] === null, 'demolish refunds 40% and leaves a null hole');
ok(B.remove(s, 0).ok === false, "Founders' refuses demolition");
s.tick = 500;
const cash2 = s.economy.cash;
const p3 = B.place(s, 'poboy', 49, 12, {});
ok(p3.ok, 'poboy placed for undo: ' + p3.reason);
s.tick = 530;
ok(B.undo(s).ok && s.buildings[p3.id] === null && s.economy.cash === cash2, 'undo refunds the full cost');
ok(B.list(s).every(b => b.id === s.buildings.indexOf(b)), 'id === index for every building');

// --- scenario: ring / gaps / sandbags on a levee square with a pump inside ---------
const s2 = BSU.newState(5);
for (let i = 0; i < 4096; i++) { s2.tiles.owner[i] = -1; s2.tiles.elev[i] = 2; s2.tiles.type[i] = BSU.T.WET; }
BSU.state = s2; B.reset(s2, true);
for (let x = 10; x <= 19; x++) for (let y = 10; y <= 19; y++) { const i = BSU.idx(x, y); if (x === 10 || x === 19 || y === 10 || y === 19) { s2.tiles.crest[i] = 6; s2.tiles.integrity[i] = 100; } else s2.tiles.elev[i] = 3; }
s2.buildings.push({ id: 0, type: 'pump', tx: 14, ty: 14, w: 2, h: 2, rot: 0, name: 'Pump Station 1', hp: 1, built: 1, builtDay: 0, pilings: false, sunk: 0, powered: true, watered: false, provider: { power: -1, water: -1 }, flooded: false, floodedSince: -1, closedUntil: -1, blackout: false, tier: 0, upgradeDoneDay: -1, ruin: false, tarp: false, data: { fuelDays: 0, stockedDay: -1, active: true, policies: { gatorProofDumpsters: false, nutriaBounty: false }, boardedUntil: -1, regradeUntil: -1, dumpsterTile: -1, seed: 1 } });
for (const i of BSU.footprintTiles(14, 14, 2, 2)) s2.tiles.owner[i] = 0;
B.dirtyRing(s2);
ok(B.ringClosed(s2, 5) === true && B.gaps(s2, 5).gaps.length === 0, 'closed levee square at H 5');
ok(B.ringClosed(s2, 8) === false, 'the same square is overtopped at H 8 (crest 8 ≥ 8)');
s2.tiles.crest[BSU.idx(15, 10)] = 0; B.dirtyRing(s2);
const gp = B.gaps(s2, 5);
ok(!B.ringClosed(s2, 5) && gp.gaps.length === 1 && gp.gaps[0].len >= 1 && typeof gp.gaps[0].name === 'string', 'one gap reported: ' + (gp.gaps[0] && gp.gaps[0].name));
s2.tiles.crest[BSU.idx(15, 10)] = 6; s2.tiles.integrity[BSU.idx(15, 10)] = 100; B.onIntegrityChanged(s2, BSU.idx(15, 10));
// --- storm prep pass (P4): levee runs for the Storm panel, run-scoped sandbags, precautionary Board Up, the repair quote -----------------
{
  const runs = B.sandbagRuns(s2, 5);
  ok(runs.length === 1 && runs[0].tiles.length === 36 && runs[0].cost === 40000 && runs[0].weak === false && runs[0].sandbagged === false && runs[0].integrity === 100 && runs[0].length === 36, 'sandbagRuns lists the run with boundary tiles, integrity and price');
  const wk = BSU.idx(12, 10); s2.tiles.integrity[wk] = 60;
  ok(B.sandbagRuns(s2, 5)[0].weak === true && B.sandbagRuns(s2, 5)[0].minIntegrity === 60, 'a tile under 85% integrity makes the run weak'); s2.tiles.integrity[wk] = 100;
  const none = B.sandbags(s2, 5, { runs: ['levee:none'] });
  ok(!none.ok && /No levee run/.test(none.reason) && none.cost === 0, 'sandbags with an unknown run key is refused with a reason');
  s2.calendar.day = 10; s2.storms.current = { name: 'T', cat: 3, forecastCat: 3, phase: BSU.STORM.NAMED, landfallDay: 18, rolls: {}, boardQueue: [] };
  const cash0 = s2.economy.cash, sbs = B.sandbags(s2, 5, { runs: [runs[0].key] });
  ok(sbs.ok && sbs.cost === 40000 && sbs.until === 19 && s2.tiles.sandbagDay[BSU.idx(10, 10)] === 19 && s2.economy.cash === cash0 - 40000, 'run sandbags laid in the cone last through the landfall day (19), not 5 days');
  ok(B.sandbagRuns(s2, 5)[0].sandbagged === true && !B.sandbags(s2, 5, { runs: [runs[0].key] }).ok, 'an already sandbagged run is not charged twice');
  s2.storms.current = null; for (let i = 0; i < 4096; i++) { s2.tiles.sandbag[i] = 0; s2.tiles.sandbagDay[i] = 0; } B.dirtyRing(s2);
  // Board Up: precautionary with no storm, crew queue in the cone, refused once the storm is here
  const pump = s2.buildings[0];
  const bi = B.boardInfo(s2);
  ok(bi.rows.length === 1 && bi.rows[0].eligible && bi.live === false && bi.unit === 5000 && bi.perDay === 6 && bi.daysLeft === -1, 'boardInfo lists the finished building as eligible, no storm');
  const c1 = s2.economy.cash, pu = B.boardUp(s2, 'all');
  ok(pu.ok && pu.precautionary === true && pu.cost === 5000 && pu.boarded === 1 && pump.data.boardedUntil === 20 && s2.economy.cash === c1 - 5000 && pu.ids[0] === 0, 'no storm: Board Up boards at once, $5,000, for 10 days (precautionary)');
  const again = B.boardUp(s2, 'all'), bi2 = B.boardInfo(s2);
  ok(!again.ok && again.alreadyDone === true && bi2.rows[0].boarded && bi2.rows[0].until === 20 && !bi2.rows[0].eligible, 'boarded: not eligible again, alreadyDone');
  s2.storms.current = { name: 'T', cat: 3, forecastCat: 3, phase: BSU.STORM.NAMED, landfallDay: 25, rolls: {}, boardQueue: [] };
  ok(B.boardInfo(s2).rows[0].eligible && B.boardInfo(s2).daysLeft === 15 && B.boardInfo(s2).live, 'boards that expire before landfall (day 20 < 26) can be ordered again');
  const qd = B.boardUp(s2, 'all');
  ok(qd.ok && qd.queued === 1 && qd.precautionary === false && s2.storms.current.boardQueue.length === 1 && B.boardInfo(s2).rows[0].queued === 1, 'in the cone the order goes to the crew queue');
  s2.storms.current.phase = BSU.STORM.LANDFALL;
  ok(!B.boardUp(s2, 'all').ok && /too late/.test(B.boardUp(s2, 'all').reason), 'once the storm is here it is too late to board up');
  s2.storms.current = null; pump.data.boardedUntil = -1;
  // Repair All quote equals what the repair then charges
  pump.hp = 0.5; s2.tiles.integrity[BSU.idx(12, 10)] = 70; B.onIntegrityChanged(s2, BSU.idx(12, 10));
  const rq = B.repairQuote(s2), c2 = s2.economy.cash, ra = B.repairAll(s2);
  ok(rq.cost > 5000 && rq.ids.length === 1 && rq.levees === 1 && rq.towers === 0 && ra.ok && ra.cost === rq.cost && s2.economy.cash === c2 - rq.cost, 'repairQuote itemizes the damaged pump and the weak levee tile and equals the bill (' + rq.cost + ')');
  ok(B.repairQuote(s2).cost === 0, 'nothing left to repair after Repair All');
  B.dirtyRing(s2);
}
const sb = B.sandbags(s2, 5);
ok(sb.ok && sb.cost === 40000 && sb.tiles.length === 36 && s2.tiles.sandbag[BSU.idx(10, 10)] === 15, 'sandbags on 36 boundary tiles for $40k');
ok(B.ringClosed(s2, 8) === true, 'sandbagged square (9.5 ft) holds H 8');
const lr = B.leveeRuns(s2);
ok(lr.length === 1 && lr[0].tiles.length === 36 && lr[0].name === 'The Great Wall of Boudreaux', 'levee run auto-named');

// --- design pass: setbackSpot (soft spacing) ---------------------------------------
{
  const sd = BSU.newState(23); Object.assign(sd, JSON.parse(JSON.stringify({ plot: s.plot })));
  B.reset(sd, true);
  for (const k of ['type', 'elev', 'flags', 'surface', 'owner', 'crest', 'depth']) if (s.tiles[k] && sd.tiles[k]) sd.tiles[k].set(s.tiles[k]);
  sd.economy.cash = 1e9;
  let spot = null;
  for (let ty = 2; ty < 40 && !spot; ty++) for (let tx = 30; tx < 62; tx++) { const r = B.canPlace(sd, 'lecture_hall', tx, ty, { rot: 0 }); if (r && r.ok) { spot = { tx, ty }; break; } }
  if (spot) {
    const free = B.setbackSpot(sd, 'lecture_hall', spot.tx, spot.ty, { rot: 0 });
    ok(free && free.tx === spot.tx && free.ty === spot.ty && free.snapped === false && free.touching === false, 'setbackSpot leaves a free spot alone');
    const pr = B.place(sd, 'lecture_hall', spot.tx, spot.ty, { rot: 0 }); ok(pr.ok, 'lecture hall placed for the setback scenario');
    // a lecture hall flush against the first one's east side
    const sb = B.setbackSpot(sd, 'lecture_hall', spot.tx + 3, spot.ty, { rot: 0 });
    ok(sb && sb.touching === true, 'a flush footprint is reported as touching');
    if (sb.snapped) {
      let touch = false; for (const e of BSU.edgeTiles(sb.tx, sb.ty, 3, 2)) if (sd.tiles.owner[e] >= 0) touch = true;
      ok(!touch && Math.abs(sb.tx - spot.tx - 3) <= 1 && Math.abs(sb.ty - spot.ty) <= 1 && B.canPlace(sd, 'lecture_hall', sb.tx, sb.ty, { rot: 0 }).ok, `snapped within one tile to a legal gap spot (${sb.tx}, ${sb.ty})`);
    } else ok(sb.tx === spot.tx + 3 && sb.ty === spot.ty, 'no legal gap spot within one tile → the flush position is kept (never refuses)');
  } else ok(true, 'setbackSpot scenario skipped: no lecture hall spot on the synthetic plot');
  const junk = B.setbackSpot(sd, 'path', 5, 5, {}); ok(junk.snapped === false && junk.tx === 5, 'drag rows are never snapped');
  ok(B.setbackSpot(null, 'dorm', 1, 1).tx === 1 && B.setbackSpot(sd, 'nope', 1, 1).snapped === false, 'setbackSpot tolerates garbage');
}

// --- scenario: undo pass — a drag run is undone EXACTLY (surface, flags, crest, integrity, elevation, walk class, cash) --------
{
  const su = BSU.newState(31);
  for (let i = 0; i < 4096; i++) { su.tiles.owner[i] = -1; su.tiles.elev[i] = 6; su.tiles.type[i] = BSU.T.DRY; su.tiles.surface[i] = 0; su.tiles.crest[i] = 0; su.tiles.flags[i] = 0; }
  su.plot.bank0 = 57; su.plot.founders = { tx: 50, ty: 7 }; su.plot.highway = []; su.plot.cove = []; su.plot.mouth = [0, 0, 0]; su.plot.bayou = []; su.plot.cheniers = []; su.plot.mounds = [];
  su.economy.suppressCoverage = true; su.economy.cash = 50000000;
  BSU.state = su; B.reset(su, true);
  BSU.terrain.rewalk(su);
  const A = ['surface', 'crest', 'integrity', 'flags', 'elev', 'walk', 'owner', 'type'];
  const snap = () => { const o = {}; for (const k of A) o[k] = su.tiles[k].slice(); o.cash = su.economy.cash; o.veg = su.veg.length; return o; };
  const same = (a, b) => { for (const k of A) for (let i = 0; i < a[k].length; i++) if (a[k][i] !== b[k][i]) return k + '[' + i + '] ' + a[k][i] + ' != ' + b[k][i]; return a.cash === b.cash && a.veg === b.veg ? '' : 'cash/veg ' + a.cash + '/' + b.cash; };
  const Lrun = [], tx0 = 12, ty0 = 30;
  for (let x = tx0; x <= tx0 + 4; x++) Lrun.push(BSU.idx(x, ty0));
  for (let y = ty0 + 1; y <= ty0 + 3; y++) Lrun.push(BSU.idx(tx0 + 4, y));
  // 1. an L-shaped gravel path
  su.tick = 1000; const before = snap();
  const pr = B.placeRun(su, 'path', Lrun, {});
  ok(pr.ok && pr.placed === Lrun.length && pr.cost === 2000 * Lrun.length, 'path run placed: ' + pr.placed + ' tiles for ' + pr.cost);
  ok(su.tiles.surface[Lrun[3]] === BSU.SURF.PATH && su.economy.cash === before.cash - pr.cost, 'path surface laid, cash charged');
  const inf = B.undoInfo(su);
  ok(inf && inf.n === Lrun.length && inf.refund === pr.cost && /path/i.test(inf.name) && inf.ticksLeft > 0, 'undoInfo reports what Undo will take back: ' + JSON.stringify(inf));
  su.tick = 1020;
  const un = B.undo(su);
  ok(un.ok && un.refund === pr.cost && un.n === Lrun.length, 'run undo ok, refund ' + un.refund);
  eq(same(before, snap()), '', 'path run undone: every tile array and the cash are exactly as before');
  ok(B.undoInfo(su) === null && B.undo(su).ok === false, 'a second undo has nothing to take');
  // 2. a road run over an existing path (prev surface PATH must come back, not NONE)
  B.placeRun(su, 'path', Lrun, {}); su.tick = 1100; const b2 = snap();
  const fr = B.placeRun(su, 'road', Lrun.slice(0, 4), {});
  ok(fr.ok && su.tiles.surface[Lrun[1]] === BSU.SURF.ROAD, 'road laid over the path: ' + JSON.stringify(fr));
  ok(B.undo(su).ok, 'road run undone'); eq(same(b2, snap()), '', 'road undo restores the PATH surface under it');
  const fz = [BSU.idx(60, 50), BSU.idx(61, 50), BSU.idx(62, 50)]; const bf = snap();
  const fnr = B.placeRun(su, 'gator_fence', fz, {});
  if (fnr.ok) { ok(B.undo(su).ok, 'fence run undone'); eq(same(bf, snap()), '', 'fence undo exact'); } else ok(true, 'fence run skipped on bare ground: ' + (fnr.skipped[0] && fnr.skipped[0].reason));
  const cRun = []; for (let x = 20; x <= 26; x++) cRun.push(BSU.idx(x, 40));
  su.tick = 1200; const b3 = snap();
  const cr = B.placeRun(su, 'canal', cRun, {});
  ok(cr.ok && cr.placed === cRun.length && (su.tiles.flags[cRun[2]] & BSU.FLAG.CANAL) !== 0 && su.tiles.elev[cRun[2]] < 6, 'canal dug: flag set and bed cut');
  const eco0 = su.wildlife && su.wildlife.ecologyTerms ? su.wildlife.ecologyTerms.once : 0;
  ok(B.undo(su).ok, 'canal run undone'); eq(same(b3, snap()), '', 'canal undo restores flags, elevation, walk class and cash exactly');
  const lRun = []; for (let x = 30; x <= 36; x++) lRun.push(BSU.idx(x, 44));
  su.tick = 1300; const b4 = snap();
  const lr = B.placeRun(su, 'levee', lRun, {});
  ok(lr.ok && su.tiles.crest[lRun[3]] > 0, 'levee raised');
  ok(B.undo(su).ok, 'levee run undone'); eq(same(b4, snap()), '', 'levee undo restores crest, integrity, flags and cash exactly');
  // levee over a canal tile = a floodgate; its undo must clear the floodgate and leave the canal
  B.placeRun(su, 'canal', cRun, {}); su.tick = 1400; const b5 = snap();
  B.placeRun(su, 'levee', cRun.slice(2, 4), {}); ok((su.tiles.flags[cRun[2]] & BSU.FLAG.FLOODGATE) !== 0, 'levee across the canal makes a floodgate');
  ok(B.undo(su).ok, 'floodgate levee undone'); eq(same(b5, snap()), '', 'floodgate undo leaves the plain canal');
  B.undo(su);
  // 3. the window: refused once it has closed, nothing changes, no money appears
  B.remove(su, { tile: Lrun[0] }); for (const i of Lrun) B.remove(su, { tile: i }); const Mrun = Lrun.map(i => i + 64 * 8); su.tick = 2000; const b6pre = snap(); B.placeRun(su, 'path', Mrun, {}); const b6 = snap();
  su.tick = 2000 + 51;
  ok(B.undoInfo(su) === null, 'undoInfo is null once the window has closed');
  const late = B.undo(su);
  ok(late.ok === false && /Too late/.test(late.reason) && same(b6, snap()) === '', 'undo refused after the window: ' + late.reason);
  void b6pre;
  // 4. something changed since: refused with a reason, and the refund cannot be farmed
  su.tick = 3000; B.remove(su, { tile: Mrun[0] }); for (const i of Mrun) B.remove(su, { tile: i }); const Nrun = Lrun.map(i => i + 64 * 14); B.placeRun(su, 'path', Nrun, {}); const cashRun = su.economy.cash;
  ok(B.remove(su, { tile: Nrun[2] }).ok, 'one tile of the run bulldozed afterwards');
  const cashMid = su.economy.cash; su.tick = 3010;
  const blocked = B.undo(su);
  ok(blocked.ok === false && /changed since/.test(blocked.reason) && su.economy.cash === cashMid && su.tiles.surface[Nrun[1]] === BSU.SURF.PATH, 'undo refused when a tile was changed since: ' + blocked.reason);
  ok(B.undo(su).ok === false, 'the blocked record is dropped');
  // 5. demolished since: refused, and the refund cannot be farmed (tree and building)
  su.tick = 4000; const oak = B.place(su, 'live_oak', 46, 16, {}); ok(oak.ok, 'live oak planted: ' + oak.reason);
  const oi = B.undoInfo(su); ok(oi && oi.n === 1 && oi.refund === oak.cost && /oak/i.test(oi.name), 'tree undoInfo: ' + JSON.stringify(oi));
  B.remove(su, { tile: BSU.idx(46, 16) }); su.tick = 4005; const cashOak = su.economy.cash;
  const goneT = B.undo(su); ok(goneT.ok === false && /tree is gone/.test(goneT.reason) && su.economy.cash === cashOak, 'undo of a removed tree refused: ' + goneT.reason);
  su.tick = 4010; const oak2 = B.place(su, 'live_oak', 47, 16, {}); ok(oak2.ok && su.veg.some(v => v.tx === 47 && v.ty === 16), 'second oak planted');
  ok(B.undo(su).ok && !su.veg.some(v => v.tx === 47 && v.ty === 16), 'undo removes the planted tree (terrain.removeVeg takes tx,ty)');
  su.tick = 4020; B.place(su, 'live_oak', 48, 16, {}); su.tick = 4030; B.undo(su); su.tick = 4040; B.place(su, 'live_oak', 48, 16, {}); B.remove(su, { tile: BSU.idx(48, 16) }); ok(!su.veg.some(v => v.tx === 48 && v.ty === 16), 'bulldozing a tree removes it');
  su.veg.push({ type: 'oak', tx: 49, ty: 20, stage: 3, plantedDay: 0 }); const wild = B.remove(su, { tile: BSU.idx(49, 20) });
  ok(wild.ok && wild.refund === 0 && !su.veg.some(v => v.tx === 49 && v.ty === 20), 'bulldozing a wild tree clears it for no refund');
  let bid = null, bp = null;
  for (const cand of ['pond', 'water_tower', 'substation', 'gazebo', 'bandstand']) { su.tick = 4100; bp = B.place(su, cand, 50, 22, {}); if (bp.ok) { bid = cand; break; } }
  if (bid) {
    const bi = B.undoInfo(su); ok(bi && bi.n === 1 && bi.refund === bp.cost, 'building undoInfo (' + bid + '): ' + JSON.stringify(bi));
    B.remove(su, bp.id); su.tick = 4105; const cashB = su.economy.cash;
    const goneB = B.undo(su); ok(goneB.ok === false && /gone|replaced/.test(goneB.reason) && su.economy.cash === cashB, 'undo of a demolished building refused: ' + goneB.reason);
    su.tick = 4200; const bp2 = B.place(su, bid, 50, 22, {}); ok(bp2.ok && B.undo(su).ok && su.buildings[bp2.id] === null, bid + ' placed and undone');
  } else ok(true, 'no no-path building placeable on the synthetic plot; building undo covered by the selfTest');
}

// --- scenario: connector pass — a path-adjacency building up to 4 tiles from the network lays its own gravel tie ------
{
  const sc = BSU.newState(41);
  for (let i = 0; i < 4096; i++) { sc.tiles.owner[i] = -1; sc.tiles.elev[i] = 6; sc.tiles.type[i] = BSU.T.DRY; sc.tiles.surface[i] = 0; sc.tiles.crest[i] = 0; sc.tiles.flags[i] = 0; }
  sc.plot.bank0 = 57; sc.plot.founders = { tx: 50, ty: 7 }; sc.plot.highway = []; sc.plot.cove = []; sc.plot.mouth = [0, 0, 0]; sc.plot.bayou = []; sc.plot.cheniers = []; sc.plot.mounds = [];
  sc.economy.suppressCoverage = true; sc.economy.cash = 50000000;
  BSU.state = sc; B.reset(sc, true);
  BSU.terrain.rewalk(sc);
  ok(B.place(sc, 'founders_hall', 50, 7, { ignoreCash: true, instant: true }).ok, 'connector world: Founders\' placed');
  for (let x = 30; x <= 49; x++) BSU.terrain.setSurface(sc, BSU.idx(x, 7), BSU.SURF.PATH);   // a path from the Founders' west ring tile (49,7) → connected
  B.tick(sc, {});
  const PATH = BSU.SURF.PATH, NONE = BSU.SURF.NONE;
  const pathCount = () => { let n = 0; for (let i = 0; i < 4096; i++) if (sc.tiles.surface[i] === PATH) n++; return n; };
  const adj4 = (a, b) => (Math.abs((a & 63) - (b & 63)) + Math.abs((a >> 6) - (b >> 6))) === 1;
  // 1. a dining hall (3×2) with its north edge 3 tiles below the path: a 3-tile tie, charged with the building, undone with it
  const c3 = B.canPlace(sc, 'dining_hall', 36, 11, { rot: 0 });
  ok(c3.ok && c3.connector && c3.connector.tiles.length === 3 && c3.connector.cost === 6000 && c3.access === true, 'dining hall 3 tiles from the path: placeable with a 3-tile connector (' + c3.reason + ' ' + JSON.stringify(c3.connector) + ')');
  const cf = B.connectorFor(sc, 'dining_hall', 36, 11, 0);
  ok(cf && cf.tiles.join() === c3.connector.tiles.join(), 'connectorFor agrees with canPlace');
  ok(cf.tiles.every((t, k) => k === 0 || adj4(t, cf.tiles[k - 1])), 'connector is 4-connected');
  ok(BSU.edgeTiles(36, 11, 3, 2).indexOf(cf.tiles[0]) >= 0, 'connector starts beside the footprint edge');
  ok(BSU.nbr4(cf.tiles[cf.tiles.length - 1]).some(n => sc.tiles.surface[n] === PATH), 'connector ends beside the existing path');
  ok(cf.tiles.every(t => (t & 63) === 36 && (t >> 6) >= 8 && (t >> 6) <= 10), 'the tie runs straight up column 36 (rows 8–10): ' + cf.tiles.map(t => [(t & 63), (t >> 6)]).join(' '));
  const paths0 = pathCount(), cash0 = sc.economy.cash; sc.tick = 2000;
  const p3 = B.place(sc, 'dining_hall', 36, 11, { rot: 0 });
  ok(p3.ok && p3.cost === 500000 + 6000 && p3.connector && p3.connector.tiles.length === 3 && p3.connector.cost === 6000, 'place charges building + tie in one purchase: ' + p3.cost + ' ' + p3.reason);
  eq(sc.economy.cash, cash0 - 506000, 'cash down by $506k');
  eq(pathCount(), paths0 + 3, 'three gravel tiles laid');
  ok(cf.tiles.every(t => sc.tiles.surface[t] === PATH && sc.tiles.walk[t] === BSU.terrain.walkClassOf(sc, t)), 'the tie is on the surface grid and walked');
  const ui3 = B.undoInfo(sc);
  ok(ui3 && ui3.n === 1 && ui3.connector === 3 && ui3.refund === 506000 && /Dining/.test(ui3.name), 'undoInfo: one Dining Hall + 3 connector tiles, refund $506k: ' + JSON.stringify(ui3));
  sc.tick = 2010;
  const u3 = B.undo(sc);
  ok(u3.ok && u3.refund === 506000 && u3.connector === 3, 'undo refunds building + tie: ' + JSON.stringify(u3));
  ok(sc.buildings[p3.id] === null && cf.tiles.every(t => sc.tiles.surface[t] === NONE && sc.tiles.owner[t] === -1) && pathCount() === paths0 && sc.economy.cash === cash0, 'undo removed the building and the tie and restored the cash');
  // 2. touching the path: no tie, nothing extra charged
  const ct = B.canPlace(sc, 'dining_hall', 36, 8, { rot: 0 });
  ok(ct.ok && ct.connector === null && ct.access === true, 'dining hall touching the path: no connector');
  const cashT = sc.economy.cash;
  const pt3 = B.place(sc, 'dining_hall', 36, 8, { rot: 0 });
  ok(pt3.ok && pt3.connector === null && pt3.cost === 500000 && sc.economy.cash === cashT - 500000 && pathCount() === paths0, 'touching: placed for $500k, no gravel laid');
  ok(B.undo(sc).ok && pathCount() === paths0, 'touching undo leaves the path count alone');
  // 3. paths pass: 5 tiles away ties in (was "No path within 4 tiles"); 13 tiles is beyond autoTieMax 12 → refused with the tie reason while the window is open
  const c5 = B.canPlace(sc, 'dining_hall', 36, 13, { rot: 0 });
  ok(c5.ok && c5.connector && c5.connector.tiles.length === 5 && c5.connector.cost === 10000 && c5.connector.water === 0, 'dining hall 5 tiles away: a 5-tile tie (' + c5.reason + ')');
  const c12 = B.canPlace(sc, 'dining_hall', 36, 20, { rot: 0 });
  ok(c12.ok && c12.connector && c12.connector.tiles.length === 12, 'exactly 12 tiles away still ties in (12-tile connector)');
  const cfar = B.canPlace(sc, 'dining_hall', 36, 21, { rot: 0 });
  ok(!cfar.ok && cfar.reason === TIE_REASON && cfar.connector === null && cfar.nearest && cfar.nearest.d <= 13, 'dining hall 13 tiles away: ' + cfar.reason + ' · nearest ' + JSON.stringify(cfar.nearest));
  ok(B.connectorFor(sc, 'dining_hall', 36, 21, 0) === null && !B.place(sc, 'dining_hall', 36, 21, { rot: 0 }).ok, 'connectorFor null beyond reach, place refuses');
  const c4 = B.canPlace(sc, 'dining_hall', 36, 12, { rot: 0 });
  ok(c4.ok && c4.connector && c4.connector.tiles.length === 4, 'exactly 4 tiles away still ties in (4-tile connector)');
  // 4. paths pass: water across the straight line → the tie crosses it as a boardwalk at boardwalk cost (was a 4-tile detour); laid as planks, undone with the hall
  for (const x of [36, 37, 38]) { const i = BSU.idx(x, 9); sc.tiles.type[i] = BSU.T.OPEN_WATER; sc.tiles.flags[i] |= BSU.FLAG.OPEN_WATER; }
  BSU.terrain.rewalk(sc); B.tick(sc, {});
  const cw = B.canPlace(sc, 'dining_hall', 36, 11, { rot: 0 });
  const walkCost = BSU.data.catalog.boardwalk.cost;
  ok(cw.ok && cw.connector && cw.connector.tiles.length === 3 && cw.connector.water === 1 && cw.connector.surfaces.join() === 'path,boardwalk,path' && cw.connector.cost === 2 * 2000 + walkCost, 'water across the straight line: a 3-tile tie with one plank tile at boardwalk cost (' + JSON.stringify(cw.connector) + ')');
  ok(cw.connector.tiles.every((t, k) => k === 0 || adj4(t, cw.connector.tiles[k - 1])) && BSU.nbr4(cw.connector.tiles[2]).some(n => sc.tiles.surface[n] === PATH), 'the tie is 4-connected and reaches the path');
  { const cashW = sc.economy.cash, pathsW = pathCount(); sc.tick = 3000;
    const pw = B.place(sc, 'dining_hall', 36, 11, { rot: 0 });
    ok(pw.ok && pw.cost === 500000 + 4000 + walkCost && pw.connector && pw.connector.tiles.length === 3, 'placed with the water tie in one purchase: ' + pw.cost);
    ok(sc.tiles.surface[BSU.idx(36, 9)] === BSU.SURF.BOARDWALK && sc.tiles.surface[BSU.idx(36, 10)] === PATH && sc.tiles.surface[BSU.idx(36, 8)] === PATH, 'planks on the water tile, gravel on land');
    sc.tick = 3010; const uw = B.undo(sc);
    ok(uw.ok && uw.connector === 3 && uw.refund === 504000 + walkCost && sc.economy.cash === cashW && sc.tiles.surface[BSU.idx(36, 9)] === NONE && pathCount() === pathsW, 'undo takes the hall, the gravel and the planks back: ' + JSON.stringify(uw)); }
  for (const x of [36, 37, 38]) { const i = BSU.idx(x, 9); sc.tiles.type[i] = BSU.T.DRY; sc.tiles.flags[i] &= ~BSU.FLAG.OPEN_WATER; }
  // 5. not enough cash for the tie: one purchase, refused as a whole
  sc.economy.cash = 503000 - sc.economy.loanLimit;
  const cpoor = B.canPlace(sc, 'dining_hall', 36, 11, { rot: 0 });
  ok(!cpoor.ok && cpoor.reason === 'Not enough cash' && cpoor.cost === 500000 && cpoor.connector && cpoor.connector.cost === 6000, 'building affordable but not building + tie → Not enough cash');
  sc.economy.cash = 50000000;
  // 6. drag tools and placeRun are untouched
  const run = [BSU.idx(20, 20), BSU.idx(21, 20), BSU.idx(22, 20)];
  const prr = B.placeRun(sc, 'path', run, {});
  ok(prr.ok && prr.placed === 3 && prr.cost === 6000 && B.undoInfo(sc).n === 3 && B.undoInfo(sc).connector === 0, 'path run: 3 tiles, no connector bookkeeping');
  ok(B.undo(sc).ok, 'run undone');
}

// --- PLAN_V2 P6: dining menus — default card, caps, presets, throughput, the festival special, the aura bonus ------
{
  const sc = BSU.newState(43);
  for (let i = 0; i < 4096; i++) { sc.tiles.owner[i] = -1; sc.tiles.elev[i] = 6; sc.tiles.type[i] = BSU.T.DRY; sc.tiles.surface[i] = 0; sc.tiles.crest[i] = 0; sc.tiles.flags[i] = 0; }
  sc.plot.bank0 = 57; sc.plot.founders = { tx: 50, ty: 7 }; sc.plot.highway = []; sc.plot.cove = []; sc.plot.mouth = [0, 0, 0]; sc.plot.bayou = []; sc.plot.cheniers = []; sc.plot.mounds = [];
  sc.economy.suppressCoverage = true; sc.economy.cash = 50000000; sc.calendar.day = 60;   // Jun 1 (summer: snoballs in, king cake and the boil out)
  BSU.state = sc; B.reset(sc, true); BSU.terrain.rewalk(sc);
  B.place(sc, 'founders_hall', 50, 7, { ignoreCash: true, instant: true });
  for (let x = 30; x <= 49; x++) BSU.terrain.setSurface(sc, BSU.idx(x, 7), BSU.SURF.PATH);
  const ph = B.place(sc, 'dining_hall', 36, 8, { rot: 0, instant: true }), ps = B.place(sc, 'poboy', 32, 8, { rot: 0, instant: true });
  ok(ph.ok && ps.ok, 'a hall and a shack place (' + ph.reason + ' / ' + ps.reason + ')');
  const hall = B.list(sc, 'dining_hall')[0], shack = B.list(sc, 'poboy')[0], D = BSU.data, PM = BSU.params.econ.menu;
  ok(Array.isArray(hall.data.menu) && hall.data.menu.join() === D.menuPresets.classic.dishes.join(), 'a new hall opens on Campus Classic');
  ok(shack.data.menu.join() === D.menuDefaults.poboy.join(), 'a new shack lists its three-dish default');
  ok(B.list(sc, 'founders_hall')[0].data.menu === null, 'rows without a kitchen carry menu null');
  const m0 = B.menuOf(sc, hall.id);
  ok(m0 && m0.cap === 10 && m0.menu.length === 10 && m0.active.length === 10 && m0.meanPrep === 2 && Math.abs(m0.mult - 1) < 1e-9 && m0.throughput === 1200 && Math.abs(m0.meanAppeal - 2.3) < 1e-9 && Math.abs(m0.meanCost - 6.5) < 1e-9, 'Campus Classic on a 1,200 hall: prep 2 → 1,200 a day, appeal 2.3, $6.50 a plate (' + JSON.stringify([m0.meanPrep, m0.throughput, m0.meanAppeal, m0.meanCost]) + ')');
  ok(B.applyMenuPreset(sc, hall.id, 'cheap').ok && B.menuOf(sc, hall.id).throughput === 2400 && B.menuOf(sc, hall.id).meanAppeal === 1, 'Cheap & Fast: prep 1 → 2,400 a day, appeal 1');
  ok(B.applyMenuPreset(sc, hall.id, 'chef').ok && B.menuOf(sc, hall.id).throughput === 800 && B.menuOf(sc, hall.id).meanAppeal === 4, "Chef's Table: prep 3 → 800 a day, appeal 4");
  ok(B.applyMenuPreset(sc, hall.id, 'nope').ok === false && B.applyMenuPreset(sc, hall.id, 'nope').reason === 'Unknown preset', 'unknown preset refused');
  // caps and the floor
  const ten = D.dishes.filter(d => !d.festival).slice(0, 10).map(d => d.id), eleven = D.dishes.filter(d => !d.festival).slice(0, 11).map(d => d.id);
  ok(B.setMenu(sc, hall.id, ten).ok && B.setMenu(sc, hall.id, eleven).ok === false && /10 dishes at most/.test(B.setMenu(sc, hall.id, eleven).reason), 'a hall lists 10 at most, with a reason');
  const t11 = B.toggleDish(sc, hall.id, D.dishes.filter(d => !d.festival)[10].id);
  ok(t11.ok === false && /at most/.test(t11.reason) && hall.data.menu.length === 10, 'toggling an eleventh dish refuses and leaves the card alone');
  ok(B.toggleDish(sc, hall.id, ten[0]).ok && hall.data.menu.length === 9 && B.toggleDish(sc, hall.id, ten[0]).ok && hall.data.menu.length === 10, 'toggle removes and re-adds');
  ok(B.setMenu(sc, shack.id, ten.slice(0, 4)).ok === false && /3 dishes at most/.test(B.setMenu(sc, shack.id, ten.slice(0, 4)).reason) && B.setMenu(sc, shack.id, ten.slice(0, 3)).ok, 'a shack lists 3 at most');
  ok(B.setMenu(sc, hall.id, []).ok === false && B.setMenu(sc, hall.id, []).reason === 'Keep at least one dish', 'the card never empties');
  ok(B.setMenu(sc, hall.id, ['gumbo', 'not_a_dish']).ok === false && B.setMenu(sc, hall.id, ['gumbo', 'not_a_dish']).reason === 'Unknown dish', 'unknown ids refused');
  ok(B.setMenu(sc, hall.id, ['gumbo', 'gumbo']).ok && hall.data.menu.join() === 'gumbo', 'duplicates collapse');
  ok(B.setMenu(sc, B.list(sc, 'founders_hall')[0].id, ['gumbo']).ok === false && B.menuOf(sc, B.list(sc, 'founders_hall')[0].id) === null, 'no kitchen → no menu');
  // seasons and the festival special
  ok(B.setMenu(sc, hall.id, ['king_cake', 'snoballs', 'gumbo']).ok, 'a seasonal card');
  let m = B.menuOf(sc, hall.id);
  ok(m.active.length === 2 && m.active.every(d => d.id !== 'king_cake') && B.dishActive(sc, 'snoballs') && !B.dishActive(sc, 'king_cake'), 'Jun 1: snoballs in season, king cake out (ignored in the means)');
  ok(Math.abs(m.meanPrep - 2) < 1e-9 && m.specials.length === 0, 'summer: no special, the two active dishes average prep 2');
  sc.calendar.day = BSU.dateToDay('Mar 5', 1); B.tick(sc, { newDay: true, day: sc.calendar.day });
  m = B.menuOf(sc, hall.id);
  ok(m.specials.join() === 'crawfish_boil' && m.active.some(d => d.id === 'crawfish_boil') && m.menu.length === 3 && m.active.length === 3, 'Mar 5: the crawfish boil joins the card free (king cake in, snoballs out, boil on)');
  ok(Math.abs(m.meanPrep - (3 + 2 + 3) / 3) < 1e-9, 'the special counts in the means (king cake 3, gumbo 2, boil 3)');
  ok(B.menuOf(sc, shack.id).specials.length === 0, 'the special joins halls only');
  ok(B.setMenu(sc, hall.id, ['sweet_tea']).ok && B.menuOf(sc, hall.id).active.length === 2 && Math.abs(B.menuOf(sc, hall.id).meanPrep - 2) < 1e-9, 'a one-dish cheap card in spring: tea + the boil → prep 2');
  sc.calendar.day = 60; B.tick(sc, { newDay: true, day: 60 });
  // stats: feeds is the throughput; menuCost / menuAppeal are plate-weighted
  B.applyMenuPreset(sc, hall.id, 'cheap'); B.setMenu(sc, shack.id, D.menuDefaults.poboy);
  let st = B.stats(sc);
  ok(st.feeds === 2400 + 200 && Math.abs(st.menuAppeal - (2400 * 1 + 200 * 2) / 2600) < 1e-9 && Math.abs(st.menuCost - (2400 * (22.25 / 8) + 200 * 6.25) / 2600) < 1e-6, 'stats: feeds 2,600 (2,400 cheap hall + 200 shack), plate-weighted appeal and cost (' + st.feeds + ' ' + st.menuAppeal.toFixed(3) + ' $' + st.menuCost.toFixed(3) + ')');
  B.applyMenuPreset(sc, hall.id, 'chef'); st = B.stats(sc);
  ok(st.feeds === 1000 && Math.abs(st.menuAppeal - (800 * 4 + 200 * 2) / 1000) < 1e-9, "Chef's Table: feeds 1,000, appeal 3.6");
  // the aura bonus: +0 cheap, +3 premium, on top of the row's +3 within the dining radius
  const i0 = BSU.idx(37, 10);
  B.applyMenuPreset(sc, hall.id, 'cheap'); ok(Math.abs(B.auras(sc).life[i0] - 3) < 1e-6, 'cheap card: the hall keeps its +3 (' + B.auras(sc).life[i0] + ')');
  B.applyMenuPreset(sc, hall.id, 'chef'); ok(Math.abs(B.auras(sc).life[i0] - 6) < 1e-6, "Chef's Table: +6 (" + B.auras(sc).life[i0] + ')');
  B.applyMenuPreset(sc, hall.id, 'classic'); ok(Math.abs(B.auras(sc).life[i0] - 4.3) < 1e-6, 'Campus Classic: +4.3 (' + B.auras(sc).life[i0] + ')');
  // heal on load: a bad menu field gets the default, junk ids are dropped, a trimmed card keeps the cap
  hall.data.menu = 'nope'; shack.data.menu = ['gumbo', 'zzz', 'gumbo', 'jambalaya', 'boudin', 'beignets']; B.reset(sc, false);
  ok(hall.data.menu.join() === D.menuPresets.classic.dishes.join() && shack.data.menu.join() === 'gumbo,jambalaya,boudin', 'reset heals a broken menu field and trims junk / duplicates / the overflow');
}

// --- scenario: no exceptions on garbage input -------------------------------------
let threwAny = false;
try {
  B.canPlace(null, 'dorm', 1, 1); B.canPlace(s2, undefined, NaN, Infinity); B.place(s2, 'dorm', 'a', {}); B.remove(s2, { tile: 99999 }); B.remove(s2, 'x');
  B.undo(null); B.repair(s2, 77); B.upgrade(s2, -1); B.sandbags(s2, NaN); B.gaps(s2, undefined); B.effective(s2, 'q'); B.stats(BSU.newState(9)); B.shelter(BSU.newState(9));
  B.tick(null); B.tick(s2, null); B.applyWindPulse(s2, 1, 1 / 3); B.damageReport(s2, null); B.coverage(s2, 'life', -1, 400); B.placeRun(s2, 'levee', [1, 'x', -5, 99999]);
} catch (e) { threwAny = true; console.error(e); }
ok(!threwAny, 'public functions never throw on bad input');

// --- issues v2 pass: linkQuote / linkBuilding (Link it), leveeRunQuote / repairLeveeRun, spotNear, repairCost ----
try {
  const sl = BSU.newState(43);
  for (let i = 0; i < 4096; i++) { sl.tiles.owner[i] = -1; sl.tiles.elev[i] = 6; sl.tiles.type[i] = BSU.T.DRY; sl.tiles.surface[i] = 0; sl.tiles.crest[i] = 0; sl.tiles.flags[i] = 0; sl.tiles.integrity[i] = 100; }
  sl.plot.bank0 = 57; sl.plot.founders = { tx: 50, ty: 7 }; sl.plot.highway = []; sl.plot.cove = []; sl.plot.mouth = [0, 0, 0]; sl.plot.bayou = []; sl.plot.cheniers = []; sl.plot.mounds = [];
  sl.economy.suppressCoverage = true; sl.economy.cash = 50000000; sl.economy.loanLimit = 0;
  BSU.state = sl; B.reset(sl, true); BSU.terrain.rewalk(sl);
  ok(B.place(sl, 'founders_hall', 50, 7, { ignoreCash: true, instant: true }).ok, 'link world: Founders\' placed');
  for (let x = 30; x <= 49; x++) BSU.terrain.setSurface(sl, BSU.idx(x, 7), BSU.SURF.PATH);
  B.tick(sl, {});
  const PATH = BSU.SURF.PATH;
  const paths = () => { let n = 0; for (let i = 0; i < 4096; i++) if (sl.tiles.surface[i] === PATH) n++; return n; };
  const p1 = B.place(sl, 'dining_hall', 36, 11, { rot: 0 });
  ok(p1.ok && p1.connector && p1.connector.tiles.length === 3, 'dining hall 3 tiles below the path: placed with a 3-tile tie');
  ok(B.linkQuote(sl, p1.id).ok === false && B.linkQuote(sl, p1.id).reason === 'Already linked', 'linkQuote on a linked building: Already linked');
  for (const t of p1.connector.tiles) ok(B.remove(sl, { tile: t }, 'demolish').ok, 'tie tile ' + t + ' demolished');
  const q1 = B.linkQuote(sl, p1.id);
  ok(q1.ok && q1.tiles.length === 3 && q1.cost === 6000 && q1.reason === '', 'the tie gone → linkQuote: 3 tiles for $6,000 (' + JSON.stringify(q1) + ')');
  const cash1 = sl.economy.cash, n1 = paths();
  const l1 = B.linkBuilding(sl, p1.id);
  ok(l1.ok && l1.placed === 3 && l1.cost === 6000 && sl.economy.cash === cash1 - 6000 && paths() === n1 + 3, 'linkBuilding lays the 3 tiles, charges $6,000');
  ok(B.linkQuote(sl, p1.id).reason === 'Already linked', 'and the building is linked again');
  // 5 tiles away (beyond the 4-tile placement connector) still links through linkQuote's 8-tile reach
  for (let y = 8; y <= 12; y++) BSU.terrain.setSurface(sl, BSU.idx(42, y), PATH); B.tick(sl, {});
  const p2 = B.place(sl, 'dining_hall', 41, 13, { rot: 0 }); ok(p2.ok, 'a hall 5 tiles below the path placed beside a temporary path');
  for (let y = 8; y <= 12; y++) ok(B.remove(sl, { tile: BSU.idx(42, y) }, 'demolish').ok, 'temp path tile removed y=' + y);
  const q2 = B.linkQuote(sl, p2.id);
  ok(q2.ok && q2.tiles.length === 5 && q2.cost === 10000, 'linkQuote reaches 5 tiles (' + JSON.stringify(q2.tiles) + ')');
  ok(B.linkBuilding(sl, p2.id).ok && B.linkQuote(sl, p2.id).reason === 'Already linked', 'Link it at 5 tiles');
  // beyond 12 tiles (paths pass: linkMax 8 → 12): refused with the reason; cash short: refused with the reason
  for (let y = 8; y <= 22; y++) BSU.terrain.setSurface(sl, BSU.idx(32, y), PATH); B.tick(sl, {});
  const p3 = B.place(sl, 'dining_hall', 29, 22, { rot: 0 }); ok(p3.ok, 'a hall 14 tiles below the path placed beside a temporary path');
  for (let y = 8; y <= 22; y++) B.remove(sl, { tile: BSU.idx(32, y) }, 'demolish');
  const q3 = B.linkQuote(sl, p3.id);
  ok(q3.ok === false && /within 12 tiles/.test(q3.reason) && !B.linkBuilding(sl, p3.id).ok, 'no route within 12 tiles: ' + q3.reason);
  for (let y = 8; y <= 12; y++) BSU.terrain.setSurface(sl, BSU.idx(46, y), PATH); B.tick(sl, {});
  const p4 = B.place(sl, 'dining_hall', 45, 13, { rot: 0 }); for (let y = 8; y <= 12; y++) B.remove(sl, { tile: BSU.idx(46, y) }, 'demolish');
  const cash4 = sl.economy.cash; sl.economy.cash = 1000;
  const q4 = B.linkQuote(sl, p4.id); ok(p4.ok && q4.ok === false && /Not enough cash/.test(q4.reason) && q4.tiles.length >= 4 && !B.linkBuilding(sl, p4.id).ok && sl.economy.cash === 1000, 'cash short: quote carries the route and the reason, nothing charged');
  sl.economy.cash = cash4;
  // repairCost / leveeRunQuote / repairLeveeRun
  const hall = B.get(sl, p1.id); hall.built = 1; hall.hp = 0.5;
  ok(B.repairCost(sl, p1.id) > 0 && B.repairCost(sl, p2.id) === 0, 'repairCost: damaged > 0, intact 0'); hall.hp = 1;
  const run = []; for (let x = 10; x < 14; x++) { const i = BSU.idx(x, 30); sl.tiles.crest[i] = 6; sl.tiles.integrity[i] = 60; run.push(i); }
  const lq = B.leveeRunQuote(sl, run); ok(lq.ok && lq.count === 4 && lq.cost === 4 * BSU.params.storm.repairPerTile, 'leveeRunQuote: 4 tiles, $20k');
  const cashR = sl.economy.cash; const rr = B.repairLeveeRun(sl, run);
  ok(rr.ok && rr.repaired === 4 && rr.cost === 20000 && sl.economy.cash === cashR - 20000 && run.every((i) => sl.tiles.integrity[i] === 100), 'repairLeveeRun repairs every tile of the run');
  ok(B.repairLeveeRun(sl, run).ok === false && B.repairLeveeRun(sl, run).reason === 'Nothing to repair', 'again: Nothing to repair');
  for (const i of run) sl.tiles.integrity[i] = 60; sl.economy.cash = 1000;
  const rr2 = B.repairLeveeRun(sl, run); ok(rr2.ok === false && /Not enough cash/.test(rr2.reason) && run.every((i) => sl.tiles.integrity[i] === 60), 'cash short: the whole run refused, nothing repaired');
  sl.economy.cash = cashR; for (const i of run) { sl.tiles.crest[i] = 0; sl.tiles.integrity[i] = 100; }
  // spotNear: the nearest legal substation spot that covers the hall
  const sn = B.spotNear(sl, 'substation', hall.tx + 1, hall.ty, { radius: 10, reach: 10, target: hall.id });
  ok(sn && B.canPlace(sl, 'substation', sn.tx, sn.ty, { rot: 0 }).ok && sn.d <= 4, 'spotNear finds a legal substation spot beside the hall: ' + JSON.stringify(sn));
  ok(B.spotNear(sl, 'substation', 0, 0, { radius: 0 }) === null || B.canPlace(sl, 'substation', 0, 0, {}).ok, 'spotNear with radius 0 only tests the one spot');
} catch (e) { ok(false, 'issues v2 buildings: ' + (e.stack || e)); }

// --- paths pass (PLAN_PATHS_LAND Track P): Alt opt-out, the refusal window, drag-end ties and snaps, nearestNetwork / connectedMask ----
try {
  const sp = BSU.newState(44);
  for (let i = 0; i < 4096; i++) { sp.tiles.owner[i] = -1; sp.tiles.elev[i] = 6; sp.tiles.type[i] = BSU.T.DRY; sp.tiles.surface[i] = 0; sp.tiles.crest[i] = 0; sp.tiles.flags[i] = 0; sp.tiles.integrity[i] = 100; }
  sp.plot.bank0 = 57; sp.plot.founders = { tx: 50, ty: 7 }; sp.plot.highway = []; sp.plot.cove = []; sp.plot.mouth = [0, 0, 0]; sp.plot.bayou = []; sp.plot.cheniers = []; sp.plot.mounds = [];
  sp.economy.suppressCoverage = true; sp.economy.cash = 50000000; sp.economy.loanLimit = 0;
  BSU.state = sp; B.reset(sp, true); BSU.terrain.rewalk(sp);
  ok(B.place(sp, 'founders_hall', 50, 7, { ignoreCash: true, instant: true }).ok, 'paths world: Founders\' placed');
  for (let x = 30; x <= 49; x++) BSU.terrain.setSurface(sp, BSU.idx(x, 7), BSU.SURF.PATH);
  B.tick(sp, {});
  const PATH = BSU.SURF.PATH, NONE = BSU.SURF.NONE, ROAD = BSU.SURF.ROAD;
  const surfCount = (v) => { let n = 0; for (let i = 0; i < 4096; i++) if (sp.tiles.surface[i] === v) n++; return n; };
  const TIE = B.TIE_REASON;
  ok(BSU.params.build.autoTieMax === 12 && BSU.params.build.tieSnap === 2 && BSU.params.build.tieRefuseUntil === 5 && BSU.params.issues.linkMax === 12 && !('connectorMax' in BSU.params.build), 'params: autoTieMax 12, tieSnap 2, tieRefuseUntil 5, linkMax 12, connectorMax gone');
  // connectedMask / nearestNetwork
  const cm = B.connectedMask(sp);
  ok(cm && cm.length === 4096 && cm[BSU.idx(30, 7)] === 1 && cm[BSU.idx(30, 9)] === 0, 'connectedMask: the path row reaches the hall, bare ground does not');
  const nn = B.nearestNetwork(sp, 36, 20);
  ok(nn && nn.ty === 7 && nn.d === 13 && nn.i === BSU.idx(nn.tx, 7) && sp.tiles.surface[nn.i] === BSU.SURF.PATH, 'nearestNetwork from (36,20): a path tile 13 rows up (' + JSON.stringify(nn) + ')');
  // Alt (opts.noTie): the tie is quoted as tieSkipped, the placement goes in unlinked and nothing extra is laid or charged
  const q0 = B.canPlace(sp, 'dining_hall', 36, 11, { rot: 0 });
  ok(q0.ok && q0.connector && q0.connector.tiles.length === 3 && q0.tieSkipped === null && q0.unlinked === false, 'dining hall 3 tiles below the path: a 3-tile tie by default');
  const qn = B.canPlace(sp, 'dining_hall', 36, 11, { rot: 0, noTie: true });
  ok(qn.ok && qn.connector === null && qn.unlinked === true && qn.tieSkipped && qn.tieSkipped.tiles.length === 3 && qn.nearest && qn.nearest.ty === 7, 'noTie: allowed, unlinked, the skipped tie quoted (' + JSON.stringify(qn.tieSkipped) + ')');
  { const cash = sp.economy.cash, paths = surfCount(PATH); sp.tick = 100;
    const pn = B.place(sp, 'dining_hall', 36, 11, { rot: 0, noTie: true });
    ok(pn.ok && pn.cost === 500000 && pn.connector === null && sp.economy.cash === cash - 500000 && surfCount(PATH) === paths, 'noTie place: $500k, no gravel laid');
    const lq = B.linkQuote(sp, pn.id); ok(lq.ok && lq.tiles.length === 3 && lq.cost === 6000, 'the untied hall is unlinked: Link it quotes the same 3 tiles');
    sp.tick = 105; ok(B.undo(sp).ok && sp.buildings[pn.id] === null && sp.economy.cash === cash, 'undone'); }
  // the enforcement window: refused with the tie reason until five buildings are complete, then allowed as "Not linked"
  ok(B.tieEnforced(sp) === true && B.completedCount(sp) === 0, 'window open: Founders\' does not count');
  const far = B.canPlace(sp, 'dining_hall', 36, 22, { rot: 0 });
  ok(!far.ok && far.reason === TIE && far.unlinked === true && far.nearest && far.nearest.i >= 0, 'nothing within 12: refused with the tie reason + nearest');
  ok(!B.canPlace(sp, 'dining_hall', 36, 22, { rot: 0, noTie: true }).ok, 'noTie does not bypass the refusal (nothing to skip)');
  const built = [];
  for (let k = 0; k < 5; k++) { const pb = B.place(sp, 'dorm', 30 + k * 4, 9, { rot: 0 }); ok(pb.ok, 'dorm ' + k + ' placed beside the path: ' + pb.reason); if (pb.ok) built.push(pb.id); }
  ok(B.tieEnforced(sp) === true && B.completedCount(sp) === 0, 'five dorms under construction still count for nothing');
  for (const id of built) { const b = B.get(sp, id); b.built = 1; }
  ok(B.completedCount(sp) === 5 && B.tieEnforced(sp) === false, 'five complete dorms close the window');
  const far2 = B.canPlace(sp, 'dining_hall', 36, 22, { rot: 0 });
  ok(far2.ok && far2.unlinked === true && far2.connector === null && far2.nearest, 'after the window: allowed, unlinked (the tray\'s "Not linked" suggestion), no tie');
  { sp.tick = 200; const pf = B.place(sp, 'dining_hall', 36, 22, { rot: 0 }); ok(pf.ok && pf.connector === null, 'placed far off the network'); const lq2 = B.linkQuote(sp, pf.id); ok(lq2.ok === false && /within 12 tiles/.test(lq2.reason), 'Link it finds no route within 12: ' + lq2.reason); sp.tick = 205; ok(B.undo(sp).ok, 'undone'); }
  for (const id of built) B.remove(sp, id, 'demolish');
  for (let x = 20; x < 50; x++) { const i = BSU.idx(x, 8); if (sp.tiles.surface[i] !== NONE) B.remove(sp, { tile: i }, 'demolish'); }   // the dorms' one-tile ties stay when a building goes (as in life): clear them for the run tests
  B.tick(sp, {});
  // drag-end ties: a path run ending 5 tiles short of the network ties in; ≤ 2 snaps; touching → nothing
  const col = (x, y0, y1) => { const t = []; for (let y = y0; y <= y1; y++) t.push(BSU.idx(x, y)); return t; };
  const run5 = col(36, 13, 20);   // 8 tiles straight down column 36, the top one 5 tiles below the y=7 path
  const rt5 = B.runTie(sp, 'path', run5);
  ok(rt5 && rt5.tiles.length === 5 && rt5.snap === false && rt5.cost === 10000 && rt5.water === 0 && rt5.surfaces.every((v) => v === 'path'), 'runTie: 5 tiles of gravel from the run\'s top to the path (' + JSON.stringify(rt5 && rt5.tiles) + ')');
  ok(rt5.tiles.every((t) => (t & 63) === 36 && (t >> 6) >= 8 && (t >> 6) <= 12) && run5.indexOf(rt5.tiles[0]) < 0, 'the tie sits outside the run, straight up column 36');
  const rtSnap = B.runTie(sp, 'path', col(36, 10, 20));
  ok(rtSnap && rtSnap.tiles.length === 2 && rtSnap.snap === true && rtSnap.cost === 4000, 'a run ending 2 short snaps on (2 tiles)');
  ok(B.runTie(sp, 'path', col(36, 8, 20)) === null, 'a run touching the path: no tie');
  ok(B.runTie(sp, 'path', col(36, 21, 30)) === null, 'a run 13 tiles short: no tie within 12');
  ok(B.runTie(sp, 'levee', col(36, 13, 20)) === null && B.runTie(sp, 'canal', col(36, 13, 20)) === null, 'levees and canals never tie');
  { const cash = sp.economy.cash, paths = surfCount(PATH); sp.tick = 300;
    const pr5 = B.placeRun(sp, 'path', run5, {});
    ok(pr5.ok && pr5.placed === 8 && pr5.tie && pr5.tie.tiles.length === 5 && pr5.tie.cost === 10000 && pr5.cost === 16000 + 10000, 'placeRun lays the 8 tiles and the 5-tile tie in one purchase: ' + JSON.stringify({ placed: pr5.placed, cost: pr5.cost, tie: pr5.tie }));
    ok(sp.economy.cash === cash - 26000 && surfCount(PATH) === paths + 13 && rt5.tiles.every((t) => sp.tiles.surface[t] === PATH) && B.connectedMask(sp)[run5[7]] === 1, 'cash −$26k, 13 gravel tiles, the run\'s far end is connected');
    const ui5 = B.undoInfo(sp);
    ok(ui5 && ui5.n === 8 && ui5.connector === 5 && ui5.refund === 26000 && /Gravel/.test(ui5.name), 'undoInfo: 8 × Gravel Path + 5 path tiles, refund $26k: ' + JSON.stringify(ui5));
    sp.tick = 310; const u5 = B.undo(sp);
    ok(u5.ok && u5.refund === 26000 && u5.connector === 5 && sp.economy.cash === cash && surfCount(PATH) === paths && rt5.tiles.every((t) => sp.tiles.surface[t] === NONE), 'undo takes the run and its tie back together'); }
  { const paths = surfCount(PATH); sp.tick = 400;
    const prn = B.placeRun(sp, 'path', run5, { noTie: true });
    ok(prn.ok && prn.placed === 8 && !prn.tie && prn.cost === 16000 && surfCount(PATH) === paths + 8 && B.connectedMask(sp)[run5[0]] === 0, 'noTie run: 8 tiles, no tie, unconnected');
    sp.tick = 405; ok(B.undo(sp).ok && surfCount(PATH) === paths, 'undone'); }
  // a road ending 2 short of the gravel path snaps on as ROAD (its own material and price)
  const road = col(40, 10, 16);
  const rtRoad = B.runTie(sp, 'road', road);
  const roadPer = B.canPlace(sp, 'road', 40, 9, { ignoreCash: true }).cost;
  ok(rtRoad && rtRoad.snap === true && rtRoad.tiles.length === 2 && rtRoad.surfaces.every((v) => v === 'road') && rtRoad.cost === 2 * roadPer, 'a road 2 short of the network snaps on as road: ' + JSON.stringify(rtRoad));
  { const roads = surfCount(ROAD); sp.tick = 500;
    const prr = B.placeRun(sp, 'road', road, {});
    ok(prr.ok && prr.tie && prr.tie.tiles.length === 2 && surfCount(ROAD) === roads + 9 && sp.tiles.surface[BSU.idx(40, 8)] === ROAD && B.connectedMask(sp)[road[6]] === 1, 'the snap is laid as road and the run is connected');
    sp.tick = 505; ok(B.undo(sp).ok && surfCount(ROAD) === roads, 'undone'); }
  // a road ending 5 short gets a gravel tie (not road)
  const rtRoad5 = B.runTie(sp, 'road', col(40, 13, 16));
  ok(rtRoad5 && rtRoad5.snap === false && rtRoad5.tiles.length === 5 && rtRoad5.surfaces.every((v) => v === 'path') && rtRoad5.cost === 10000, 'a road 5 short ties in with gravel');
  // a run over water ties in with planks
  for (const y of [10, 11]) { const i = BSU.idx(44, y); sp.tiles.type[i] = BSU.T.OPEN_WATER; sp.tiles.flags[i] |= BSU.FLAG.OPEN_WATER; }
  BSU.terrain.rewalk(sp); B.tick(sp, {});
  const rtW = B.runTie(sp, 'path', col(44, 12, 16));
  ok(rtW && rtW.tiles.length === 4 && rtW.water === 2 && rtW.surfaces.join() === 'boardwalk,boardwalk,path,path' && rtW.cost === 2 * 2000 + 2 * BSU.data.catalog.boardwalk.cost, 'a run across a channel: planks, planks, gravel, gravel (' + JSON.stringify(rtW) + ')');
  for (const y of [10, 11]) { const i = BSU.idx(44, y); sp.tiles.type[i] = BSU.T.DRY; sp.tiles.flags[i] &= ~BSU.FLAG.OPEN_WATER; }
  BSU.terrain.rewalk(sp); B.tick(sp, {});
  // Link it still works for the Issues tray (an unlinked hall, a boardwalk tie over water)
  { for (const y of [9, 10]) { const i = BSU.idx(37, y); sp.tiles.type[i] = BSU.T.OPEN_WATER; sp.tiles.flags[i] |= BSU.FLAG.OPEN_WATER; } BSU.terrain.rewalk(sp); B.tick(sp, {});
    sp.tick = 600; const ph = B.place(sp, 'dining_hall', 36, 11, { rot: 0, noTie: true }); ok(ph.ok, 'an untied hall beside a channel');
    const lq = B.linkQuote(sp, ph.id); ok(lq.ok && lq.tiles.length === 3 && lq.surfaces && lq.water === 0, 'Link it: a 3-tile gravel tie up column 36 (the channel is in column 37): ' + JSON.stringify(lq));
    const cash = sp.economy.cash; const lb = B.linkBuilding(sp, ph.id);
    ok(lb.ok && lb.placed === 3 && lb.cost === 6000 && sp.economy.cash === cash - 6000 && B.linkQuote(sp, ph.id).reason === 'Already linked', 'Link it lays it and the hall is linked');
    const ui6 = B.undoInfo(sp); ok(ui6 && ui6.n === 3 && ui6.connector === 0 && ui6.refund === 6000, 'Link it undo record: 3 × Gravel Path, refund $6k: ' + JSON.stringify(ui6));
    sp.tick = 610; ok(B.undo(sp).ok && sp.economy.cash === cash && B.linkQuote(sp, ph.id).ok, 'Link it undone');
    for (const y of [9, 10]) { const i = BSU.idx(37, y); sp.tiles.type[i] = BSU.T.DRY; sp.tiles.flags[i] &= ~BSU.FLAG.OPEN_WATER; } }
} catch (e) { ok(false, 'paths pass buildings: ' + (e.stack || e)); }

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
