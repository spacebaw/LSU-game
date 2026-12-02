// Hurricane pass (a student's notes, S10: "the forecast names an area but every building ends up affected; Prepare for hurricane seems to do
// nothing; preparing must cut the chance of damage by at least 50 %"). Real storms on a fixed campus (seed 42 at 96, 26 buildings from the
// founders' plot 35 tiles west), each claim measured.
//   1. the wind field: params, geometry, the same field whatever the storm's real category
//   2. the at-risk set from the forecast (buildings.stormRisk): who is in it and why, by track and by category
//   3. no damage from a limited channel outside it: wind, outages, topples and the surge's hit, over several tracks and strengths
//   4. preparing halves the chance: 240 seeded storms against the same campus bare and boarded; the stated chance against the measured one
//   5. what preparing costs, the crew queue, "too late"; preparing closes nothing
//   6. the Storm panel: the at-risk list, Prepare / Prepare all at risk / Show me, the counts; the mini-map; the newsflash
//   7. the building card's line
//   8. the report: its numbers add up, the avoided repairs against the same storm unprepared; a snackbar, never a card by itself
//   9. goal 12's steps; no automatic camera movement
// Usage: node build.mjs --check && node test/unit/hurricane.test.mjs   (exit 1 on any failure)
import { loadGame } from '../domstub.mjs';

let failures = 0, passes = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } else { passes++; console.log('ok  :', msg); } };

const { win } = loadGame();
const BSU = win.BSU, U = BSU.ui, B = BSU.buildings, Wt = BSU.weather, PR = BSU.progress, H = BSU.headless, PS = BSU.params.storm, TPD = BSU.params.time.ticksPerDay;
const W = 96, HT = 96, I = (x, y) => y * W + x;
const errs0 = BSU.errors ? BSU.errors.size : 0;
const PLAN = [['substation', 0, -3], ['water_tower', 4, -3], ['dorm', -4, 0], ['dorm', -8, 2], ['lecture_hall', 4, 3], ['dining_hall', 0, 5], ['library', -6, -5],
  ['poboy', 2, 6], ['poboy', -10, -2], ['greek_house', -12, 4], ['greek_house', -15, -4], ['health_center', -18, 0], ['dorm', -20, 5], ['rec_center', -22, -5],
  ['union', -14, 8], ['bunkhouse', -28, -3], ['lecture_hall', -30, 6], ['campus_store', -9, -9], ['art_gallery', -16, -10],
  ['substation', -24, -8], ['water_tower', -27, 8], ['computer_lab', -33, 0], ['dorm', -35, -6], ['practice_field', -6, 10], ['engineering', -20, -12]];
let s = null;
function campus() {
  BSU.session.newGame({ seed: 42, skipTutorial: true, size: 96 }); s = BSU.state;
  PR.unlocked = () => true; PR.unlockOk = () => true; U.showTitle(false);
  s.economy.cash = 9e7;
  for (const sec of (BSU.land.sections(s) || [])) { try { BSU.land.buy(s, sec.id, { force: true }); } catch (e) { /* owned */ } }
  s.economy.cash = 9e7;
  const f = s.plot.founders;
  const spot = (id, cx, cy) => { for (let r = 0; r <= 14; r++) for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) { if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || x < 0 || y < 0 || x >= W || y >= HT) continue; const q = B.canPlace(s, id, x, y, { rot: 0 }); if (q && q.ok) return { x, y }; } return null; };
  for (const [id, dx, dy] of PLAN) { const p = spot(id, f.tx + dx, f.ty + dy); if (p) B.place(s, id, p.x, p.y, { rot: 0 }); }
  H.fastForwardDays(16);
  s.economy.cash = 2e7;
}
const POINTS = { S40: I(40, HT - 1), S62: I(62, HT - 1), S80: I(80, HT - 1), E75: I(W - 1, 75) };
const footprints = () => B.list(s).filter((b) => b.built >= 1 && !b.ruin && BSU.data.catalog[b.type].kind === 'footprint');
const spawn = (cat, point, forecastCat, days) => Wt.spawnStorm(s, { cat, compressed: true, coneNowTick: s.tick, landfallTick: s.tick + (days || PS.coneDays) * TPD, point, forecastCat: forecastCat == null ? cat : forecastCat });
/** one storm to its end → {risk (at naming), wind / surge / topple (ids damaged by that channel), outage (substations blacked out), report, repair} */
function run(cat, point, forecastCat, prep) {
  for (const b of B.list(s)) if (b.hp < 1) { b.hp = 1; b.tarp = false; }
  const st = spawn(cat, point, forecastCat), risk = B.stormRisk(s);
  if (prep) prep(st, risk);
  const out = { st, risk, wind: new Set(), surge: new Set(), topple: new Set(), outage: new Set(), report: null };
  BSU.events.on('storm:report', (p) => { out.report = p.report; }, 'hurricane-test');
  BSU.events.on('building:damaged', (p) => { if (out[p.cause]) out[p.cause].add(p.id); }, 'hurricane-test');
  for (let g = 0; g < 400 && s.storms.current; g++) { H.tick(50); for (const b of B.list(s, 'substation')) if (b.blackout && s.setPiece) out.outage.add(b.id); }
  BSU.events.clear('hurricane-test');
  out.repair = B.repairQuote(s).cost;
  return out;
}
const walk = (e, fn) => { fn(e); for (const c of (e.children || [])) walk(c, fn); };
const byId = (root, id) => { let f = null; walk(root, (e) => { if (e.id === id && !f) f = e; }); return f; };
const text = (e) => (e && e.children && e.children.length) ? Array.from(e.children).map(text).join(' ') : String((e && e.textContent) || '');
const click = (b) => b.dispatchEvent({ type: 'click' });
const refreshN = (n) => { for (let i = 0; i < n; i++) U.update(s, 600); };

campus();
BSU.session.save('hurricane');
const reload = () => { BSU.session.load('hurricane'); s = BSU.state; PR.unlocked = () => true; PR.unlockOk = () => true; };
const ALL = footprints().length;
ok(ALL >= 24, `the campus: ${ALL} finished buildings from x ${Math.min(...footprints().map((b) => b.tx))} to ${Math.max(...footprints().map((b) => b.tx))}`);

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 1. the wind field ---');
{
  ok(Array.isArray(PS.windCore) && Array.isArray(PS.windEdge) && PS.windCore.length === 6 && PS.windEdge.every((e, c) => c === 0 || e > PS.windCore[c]) && PS.windEdgeShare > 0 && PS.windEdgeShare < 1 && PS.trackPast > 0, 'params.storm: windCore / windEdge by category, windEdgeShare, trackPast');
  ok(PS.prepChanceMult <= 0.5 && PS.prepChanceMult > 0 && PS.boardedMult < 1, `params.storm.prepChanceMult ${PS.prepChanceMult}: boards cut the chance of damage by ${Math.round((1 - PS.prepChanceMult) * 100)}% (at least half)`);
  ok(PS.substationOutageBoardedP <= PS.substationOutageP / 2 && PS.towerToppleBracedP <= PS.towerToppleP / 2, 'a boarded substation / Water Tower: outage and topple odds at most half');
  ok(['stormRisk', 'applySurge', 'applyWindPulse'].every((k) => typeof B[k] === 'function') && typeof Wt.windField === 'function' && ['windDist', 'windFall', 'windFallRect', 'hash01'].every((k) => typeof BSU[k] === 'function'), 'API: buildings.stormRisk / applySurge, weather.windField, BSU.windFall / windFallRect / windDist / hash01');
  const wf = { path: [{ tx: 10, ty: 90 }, { tx: 10, ty: 50 }, { tx: 10, ty: 20 }], core: 3, edge: 8 };
  ok(BSU.windFall(wf, 10, 60) === 1 && BSU.windFall(wf, 13, 60) === 1 && Math.abs(BSU.windFall(wf, 18, 60) - PS.windEdgeShare) < 1e-9 && BSU.windFall(wf, 19, 60) === 0 && BSU.windFall(wf, 40, 60) === 0, 'windFall: 1 in the core, windEdgeShare at the edge, 0 one tile outside it');
  ok(BSU.windFall(wf, 15, 60) < 1 && BSU.windFall(wf, 15, 60) > BSU.windFall(wf, 17, 60) && BSU.windFallRect(wf, 19, 60, 3, 2) === 0 && BSU.windFallRect(wf, 17, 60, 3, 2) > 0, 'it falls off across the band; a footprint counts by its nearest tile');
  ok(Wt.windField(s) === null && B.stormRisk(s) === null, 'no storm: no wind field, no at-risk list');
  const st = spawn(2, POINTS.S62, 2), f = Wt.windField(s), m = s.plot.mouth[1];
  ok(st.wind && f && f.path.length === 3 && f.path[0].tx === 62 && f.path[0].ty === HT - 1 && f.path[1].tx === m % W && f.path[1].ty === ((m / W) | 0) && f.path[2].ty < f.path[1].ty, `the field runs from the landfall point through the cove mouth and on (${f.path.map((p) => p.tx + ',' + p.ty).join(' → ')})`);
  ok(f.core === PS.windCore[2] && f.edge === PS.windEdge[2] && f.cat === 2 && f.name === st.name, 'its half-widths are the forecast category\'s');
  ok(st.track.length === 6 && st.track[5].tx === m % W, 'the cone track still ends at the cove mouth');
  s.storms.current = null;
  const a = spawn(4, POINTS.S62, 2); const ea = a.wind.edge; s.storms.current = null;
  const b2 = spawn(1, POINTS.S62, 2); ok(ea === b2.wind.edge && ea === PS.windEdge[2], 'a storm that comes in stronger or weaker than forecast keeps the field it was forecast with');
  s.storms.current = null;
  const nm = Wt.spawnStorm(s, { cat: 1, nearMiss: true, compressed: true, landfallTick: s.tick + 3 * TPD }); ok(nm && !nm.wind && Wt.windField(s) === null && B.stormRisk(s) === null, 'a near miss has no wind field and puts nothing at risk');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 2. the at-risk set from the forecast ---');
{
  const sets = {};
  for (const [k, p] of Object.entries(POINTS)) {
    reload(); const st = spawn(2, p, 2), r = B.stormRisk(s);
    const windIds = r.rows.filter((x) => x.wind).map((x) => x.id);
    sets[k] = windIds;
    const inField = footprints().filter((b) => BSU.windFallRect(st.wind, b.tx, b.ty, b.w, b.h) > 0 && BSU.data.catalog[b.type].wr > 0).map((b) => b.id).sort((x, y) => x - y);
    ok(windIds.slice().sort((x, y) => x - y).join(',') === inField.join(',') && r.wind === windIds.length && r.total === ALL, `${k}: the wind's at-risk set is exactly the buildings inside the field (${windIds.length} of ${ALL})`);
    ok(r.rows.every((x) => !x.wind || (x.wind.chance0 > 0 && x.wind.chance0 <= 1 && x.wind.chance === x.wind.chance0 && !x.wind.prepared)), 'every wind row carries its damage chance (bare walls)');
    ok(r.atRisk === r.rows.length && r.prepared === 0 && r.queued === 0 && r.prepIds.length === r.wind && r.prepCost === r.wind * PS.boardCost, 'counts: nothing prepared yet; Prepare all at risk is priced per building');
  }
  ok(new Set(Object.values(sets).map((a) => a.slice().sort().join(','))).size >= 3 && sets.S40.length < ALL && sets.E75.length < ALL, 'different tracks put different buildings at risk, never the whole campus at Cat 2 (' + Object.entries(sets).map(([k, a]) => k + ' ' + a.length).join(', ') + ')');
  reload(); spawn(1, POINTS.E75, 1); const r1 = B.stormRisk(s); reload(); spawn(5, POINTS.E75, 5); const r5 = B.stormRisk(s);
  ok(r1.wind < r5.wind && r5.rows.filter((x) => x.wind).every((x) => { const y = r1.rows.find((z) => z.id === x.id); return !y || !y.wind || x.wind.chance0 > y.wind.chance0; }), `a Cat 5 puts more at risk than a Cat 1 on the same track (${r1.wind} → ${r5.wind}), each at higher odds`);
  // a weak building is likelier to be hit than a strong one at the same distance; the surge rows name the depth
  const wrRow = r5.rows.filter((x) => x.wind && x.wind.fall === 1);
  if (wrRow.length >= 2) { const lo = wrRow.reduce((a, b) => a.wr <= b.wr ? a : b), hi = wrRow.reduce((a, b) => a.wr >= b.wr ? a : b); ok(lo.wr === hi.wr || lo.wind.chance0 >= hi.wind.chance0, `in the core a WR ${lo.wr} building is likelier to be hit than a WR ${hi.wr} one (${Math.round(lo.wind.chance0 * 100)}% against ${Math.round(hi.wind.chance0 * 100)}%)`); }
  reload(); spawn(2, POINTS.S80, 2); const rs = B.stormRisk(s), sure = rs.rows.filter((x) => x.surge && x.surge.sure), maybe = rs.rows.filter((x) => x.surge && !x.surge.sure);
  const reached2 = new Set((B.gaps(s, PS.surge[2]).reachedBuildings || []).map((x) => x.id)), reached3 = new Set((B.gaps(s, PS.surge[3]).reachedBuildings || []).map((x) => x.id));
  ok(sure.length > 0 && sure.every((x) => reached2.has(x.id) && x.surge.depth >= 0.5 && x.surge.H === PS.surge[2]) && maybe.every((x) => reached3.has(x.id) && x.surge.H === PS.surge[3]) && rs.water === sure.length + maybe.length, `surge rows: ${sure.length} below the forecast ${PS.surge[2]} ft, ${maybe.length} more only if it comes in a category stronger`);
  ok(B.stormRisk(s, rs.rows[0].id).id === rs.rows[0].id && B.stormRisk(s, -5) === null, 'stormRisk(state, id): one building\'s row, null when it is not at risk');
  reload(); spawn(3, POINTS.S40, 3); const far = B.stormRisk(s);
  ok(far.rows.filter((x) => x.surge).length < far.total, 'a landfall far to the south-west: the surge front does not reach the whole campus before the tide turns, and the list says so (' + far.rows.filter((x) => x.surge).length + ' of ' + far.total + ')');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 3. nothing outside the stated risk is damaged ---');
let totals = { storms: 0, atRisk: 0, wind: 0, surge: 0 };
for (const [cat, pk, fc] of [[1, 'S40', 1], [2, 'S80', 2], [3, 'S62', 3], [3, 'E75', 2], [4, 'S80', 4], [5, 'E75', 5], [5, 'S62', 4]]) {
  reload();
  const r = run(cat, POINTS[pk], fc);
  const windIds = new Set(r.risk.rows.filter((x) => x.wind).map((x) => x.id)), surgeIds = new Set(r.risk.rows.filter((x) => x.surge).map((x) => x.id));
  const badWind = [...r.wind].filter((id) => !windIds.has(id)), badSurge = [...r.surge].filter((id) => !surgeIds.has(id)), badRoll = [...r.topple, ...r.outage].filter((id) => !windIds.has(id));
  totals.storms++; totals.atRisk += windIds.size; totals.wind += r.wind.size; totals.surge += r.surge.size;
  ok(badWind.length === 0 && r.wind.size <= windIds.size, `Cat ${cat} (forecast ${fc}) from ${pk}: wind damaged ${r.wind.size} of the ${windIds.size} in the field, none of the ${ALL - windIds.size} outside it`);
  ok(badSurge.length === 0, `  the surge's hit landed on ${r.surge.size} buildings, all on the at-risk list (${surgeIds.size} listed)`);
  ok(badRoll.length === 0, `  outages and topples (${r.outage.size + r.topple.size}) stayed inside the field`);
  ok(r.report && r.report.wind && r.report.wind.atRisk === windIds.size && r.report.wind.hit === r.wind.size && r.report.surge.hit === r.surge.size, '  the report counts the same buildings');
}
ok(totals.wind > 0 && totals.wind < totals.atRisk && totals.surge > 0, `over ${totals.storms} storms: ${totals.atRisk} building-storms at risk from wind, ${totals.wind} damaged by it, ${totals.surge} by the surge; before the pass the wind damaged every building in every storm`);

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 4. preparing halves the chance (240 seeded storms, the same campus bare and boarded) ---');
{
  reload();
  const pulses = () => { BSU.events.emit('storm:landfall', {}); for (const sh of BSU.params.time.windPulseShare) B.applyWindPulse(s, 0, sh); };
  const heal = () => { for (const b of B.list(s)) { b.hp = 1; b.tarp = false; b.ruin = false; } };
  let bare = 0, boarded = 0, bareCost = 0, boardedCost = 0, expected = 0, atRisk = 0, worstRatio = 0, subset = true, outside = 0;
  const cols = [34, 40, 46, 52, 58, 64, 70, 76, 82, 88, 94];
  for (let k = 0; k < 240; k++) {
    s.storms.current = null; heal();
    const cat = 1 + (k % 5), east = k % 4 === 3, point = east ? I(W - 1, 64 + (k * 7) % 30) : I(cols[k % cols.length] + (k % 3), HT - 1);
    const st = spawn(cat, point, cat, 6 + (k % 9)); st.phase = BSU.STORM.LANDFALL;
    const risk = B.stormRisk(s), ids = risk.rows.filter((x) => x.wind).map((x) => x.id), idSet = new Set(ids);
    for (const x of risk.rows) if (x.wind) { expected += x.wind.chance0; atRisk++; }
    for (const b of B.list(s)) b.data.boardedUntil = -1;
    pulses(); const hitA = new Set(B.list(s).filter((b) => b.hp < 1).map((b) => b.id)); bare += hitA.size; bareCost += B.repairQuote(s).cost; outside += [...hitA].filter((id) => !idSet.has(id)).length;
    heal(); for (const id of ids) B.get(s, id).data.boardedUntil = s.calendar.day + 30;
    for (const x of B.stormRisk(s).rows) if (x.wind) worstRatio = Math.max(worstRatio, x.wind.chance / x.wind.chance0);
    pulses(); const hitB = new Set(B.list(s).filter((b) => b.hp < 1).map((b) => b.id)); boarded += hitB.size; boardedCost += B.repairQuote(s).cost;
    for (const id of hitB) if (!hitA.has(id)) subset = false;
  }
  for (const b of B.list(s)) b.data.boardedUntil = -1; heal(); s.storms.current = null;
  console.log(`      measured: ${atRisk} building-storms at risk · bare ${bare} damaged (${(bare / atRisk * 100).toFixed(1)}%, stated ${(expected / atRisk * 100).toFixed(1)}%) · boarded ${boarded} damaged (${(boarded / atRisk * 100).toFixed(1)}%) · ratio ${(boarded / bare).toFixed(3)} · repairs $${Math.round(bareCost / 1000)}k → $${Math.round(boardedCost / 1000)}k (${(boardedCost / bareCost).toFixed(3)})`);
  ok(worstRatio <= 0.5 + 1e-9, `every at-risk building's stated chance drops by at least half once boarded (worst ratio ${worstRatio.toFixed(3)})`);
  ok(bare > 400 && boarded <= bare * 0.5, `measured: boarded buildings were damaged ${boarded} times against ${bare} bare (${(boarded / bare * 100).toFixed(1)}% as often: at most half)`);
  ok(boardedCost <= bareCost * 0.5, `and the repair bill fell from $${Math.round(bareCost / 1000)}k to $${Math.round(boardedCost / 1000)}k (${(boardedCost / bareCost * 100).toFixed(1)}%)`);
  ok(subset, 'a boarded building is never hit in a storm that would have spared it bare (the same draw per building and storm)');
  ok(Math.abs(bare - expected) / expected < 0.08, `the chance on the card is the chance in the storm: ${expected.toFixed(0)} hits expected from the stated odds, ${bare} measured`);
  ok(outside === 0, 'and in 240 storms no building outside the field was touched by the wind');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 5. what preparing costs ---');
{
  reload();
  const st = spawn(3, POINTS.S80, 3), risk = B.stormRisk(s), cash0 = s.economy.cash, ids = risk.prepIds.slice(), half = ids.slice(0, Math.ceil(ids.length / 2));
  const closed0 = half.map((id) => B.get(s, id).closedUntil).join(','), eff0 = half.map((id) => B.effective(s, id)).join(',');
  const q = Wt.prepQuote(s, 'boardUp', half);
  ok(q.ok && q.cost === half.length * PS.boardCost && new RegExp(Math.round((1 - PS.prepChanceMult) * 100) + '% less likely').test(q.effectText), `the quote: $${q.cost.toLocaleString('en-US')} for ${half.length} buildings · "${q.effectText.slice(-96)}"`);
  const r = Wt.prepAction(s, 'boardUp', half);
  ok(r.ok && cash0 - s.economy.cash === half.length * PS.boardCost && st.boardQueue.length === half.length, `Prepare charges $${PS.boardCost.toLocaleString('en-US')} a building at once and queues the crews`);
  const r1 = B.stormRisk(s);
  ok(r1.queued === half.length && r1.prepared === 0 && r1.late === 0 && r1.prepIds.length === ids.length - half.length && r1.rows.filter((x) => x.wind && x.wind.queued).every((x) => x.wind.inTime && x.wind.chance === x.wind.chance0), 'queued is not prepared yet: the odds change when the boards are up');
  ok(half.map((id) => B.get(s, id).closedUntil).join(',') === closed0 && half.map((id) => B.effective(s, id)).join(',') === eff0, 'preparing closes nothing: the price is cash and the crews\' time');
  H.fastForwardDays(3);
  const r2 = B.stormRisk(s);
  ok(r2.prepared === half.length && r2.queued === 0 && r2.rows.filter((x) => x.wind && x.wind.prepared).every((x) => Math.abs(x.wind.chance - x.wind.chance0 * PS.prepChanceMult) < 1e-9), `three days on the crews have boarded all ${half.length}: each one's chance is ×${PS.prepChanceMult}`);
  ok(half.every((id) => BSU.render.variantOf(B.get(s, id), { day: s.calendar.day }) & BSU.SPR.BOARDED), 'a prepared building draws boarded (SPR.BOARDED)');
  const again = Wt.prepAction(s, 'boardUp', half); ok(!again.ok && again.alreadyDone, 'preparing it twice is refused, not charged twice');
  // the day before landfall, too many for the crews: the rest are flagged
  H.fastForwardDays(2);
  const rest = B.stormRisk(s).prepIds.slice(); Wt.prepAction(s, 'boardUp', rest);
  const r3 = B.stormRisk(s), per = B.boardInfo(s).perDay;
  ok(r3.queued === rest.length && r3.late === Math.max(0, rest.length - per * r3.daysLeft), `ordered a day before landfall: ${r3.queued} queued, ${r3.late} the crews will not reach (${per} a day)`);
  for (let g = 0; g < 60 && s.storms.current && s.storms.current.phase < BSU.STORM.LANDFALL; g++) H.tick(50);
  const late = Wt.prepQuote(s, 'boardUp', 'all'); ok(!late.ok && /too late/.test(late.reason), 'once the storm is here it is too late: ' + late.reason);
  for (let g = 0; g < 200 && s.storms.current; g++) H.tick(50);
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 6. the Storm panel ---');
{
  reload(); U.openPanel('storm'); refreshN(2);
  const host = U.el['panel-storm'];
  ok(byId(host, 'sp-risk').classList.contains('hidden'), 'no storm: no at-risk block');
  const cam0 = JSON.stringify([s.ui.camera.x, s.ui.camera.y, s.ui.camera.zoom]);
  const st = spawn(3, POINTS.S80, 3); refreshN(2);
  const risk = B.stormRisk(s), list = byId(host, 'storm-risk'), sum = byId(host, 'storm-risksum'), wide = byId(host, 'storm-riskwide'), all = byId(host, 'btn-prepatrisk');
  ok(!byId(host, 'sp-risk').classList.contains('hidden') && new RegExp('^At risk from ' + st.name + ' \\(forecast Cat 3\\)$').test(host._riskHead.textContent), 'storm named: the at-risk block appears: ' + host._riskHead.textContent);
  ok(list.children.length === risk.rows.length && risk.rows.every((x, k) => Number(list.children[k].dataset.id) === x.id), `one row per at-risk building, likeliest first (${list.children.length})`);
  ok(sum.textContent === `0 of ${risk.wind} at-risk buildings prepared.`, 'the campus total: ' + sum.textContent);
  ok(new RegExp('only the buildings inside the wind field drawn on the map can be damaged, ' + risk.wind + ' of your ' + risk.total).test(wide.textContent) && /Everywhere on campus, whatever the track: rain floods low ground/.test(wide.textContent) && /live oaks can come down anywhere/.test(wide.textContent), 'the words say what is limited to the field and what is campus-wide');
  const first = list.children[0], rowText = text(first), w0 = risk.rows[0].wind;
  ok(new RegExp('Wind: damage chance ' + Math.round(w0.chance0 * 100) + '%').test(rowText) && first.children.some((c) => c.dataset && c.dataset.act === 'show') && first.children.some((c) => c.dataset && c.dataset.act === 'prep' && /Prepare · \$5,000/.test(c.textContent)), 'a row: name, why, Show me, Prepare · $5,000 (' + rowText.replace(/\s+/g, ' ').slice(0, 90) + ')');
  ok(new RegExp('Prepare all at risk \\(' + risk.wind + '\\) · \\$' + (risk.wind * PS.boardCost).toLocaleString('en-US')).test(all.textContent) && !all.disabled, 'Prepare all at risk: ' + all.textContent);
  ok(JSON.stringify([s.ui.camera.x, s.ui.camera.y, s.ui.camera.zoom]) === cam0, 'naming the storm and listing the buildings moved no camera');
  // Show me pans (a click the player made); Prepare on one row; then all
  let panned = null; const pan0 = BSU.render.panToTile; BSU.render.panToTile = function (tx, ty) { panned = [tx, ty]; };
  click(first.children.find((c) => c.dataset && c.dataset.act === 'show')); BSU.render.panToTile = pan0;
  ok(panned && Math.abs(panned[0] - (risk.rows[0].tx + (risk.rows[0].w - 1) / 2)) < 1e-9, 'Show me pans to that building');
  const cashA = s.economy.cash; click(first.children.find((c) => c.dataset && c.dataset.act === 'prep')); refreshN(1);
  ok(cashA - s.economy.cash === PS.boardCost && st.boardQueue.indexOf(risk.rows[0].id) === 0 && /Crew queued \(#1\)/.test(text(list.children[0])), 'Prepare on a row: $5,000, the crew is queued and the row says so');
  ok(/0 of \d+ at-risk buildings prepared · 1 crew queued\./.test(sum.textContent), 'the total counts the queue: ' + sum.textContent);
  const cashB = s.economy.cash; click(all); refreshN(1);
  ok(cashB - s.economy.cash === (risk.wind - 1) * PS.boardCost && B.stormRisk(s).prepIds.length === 0 && all.disabled && /All at risk prepared or queued/.test(all.textContent), 'Prepare all at risk boards the rest for the quoted price, then reads done');
  H.fastForwardDays(4); refreshN(2);
  const r4 = B.stormRisk(s);
  ok(sum.textContent === `${r4.prepared} of ${r4.wind} at-risk buildings prepared.` && r4.prepared === r4.wind, 'four days on: ' + sum.textContent);
  ok(/Prepared: damage chance \d+% → \d+%/.test(text(list.children[0])) && /sp-boarded/.test(list.children[0].className), 'a prepared row: ' + text(list.children[0]).replace(/\s+/g, ' ').slice(0, 80));
  // the recommended set is the at-risk buildings
  reload(); spawn(2, POINTS.S62, 2); const rk = B.stormRisk(s), plan = Wt.prepQuote(s, 'prepareAll'), bstep = (plan.steps || []).find((x) => x.action === 'boardUp');
  ok(bstep && bstep.affected.slice().sort().join(',') === rk.prepIds.slice().sort().join(',') && bstep.cost === rk.prepCost, `Prepare everything boards the ${rk.wind} at-risk buildings, not the campus (${bstep ? bstep.label : 'no step'})`);
  const nf = U.cards.newsflash(s, { name: s.storms.current.name, forecastCat: 2, cat: 2, landfallDay: s.storms.current.landfallDay });
  ok(new RegExp(rk.wind + ' of your ' + rk.total + ' buildings stand inside its wind field').test([].concat(nf.body).join(' ')), 'the newsflash says how much of the campus is at risk');
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 7. the building card ---');
{
  reload(); const st = spawn(3, POINTS.S80, 3), risk = B.stormRisk(s), inRow = risk.rows.find((x) => x.wind), outB = footprints().find((b) => !risk.rows.some((x) => x.id === b.id) && BSU.data.catalog[b.type].wr > 0);
  const rows = () => Array.from(U.el['insp-body'].children).map(text), btns = () => Array.from(U.el['insp-actions'].children);
  U.inspect(s, { kind: 'building', id: inRow.id }); U.update(s, 600);
  ok(rows().some((t) => new RegExp('Storm.*In ' + st.name + '\'s wind field: damage chance ' + Math.round(inRow.wind.chance0 * 100) + '%').test(t)), 'an at-risk building\'s card: ' + rows().find((t) => /^Storm/.test(t)));
  const pb = btns().find((b2) => b2.id === 'btn-insp-prepare');
  ok(pb && /Prepare · \$5k|Prepare · \$5,000/.test(pb.textContent) && !pb.disabled, 'and a Prepare button with its price: ' + (pb && pb.textContent));
  const c0 = s.economy.cash; click(pb); U.update(s, 600);
  ok(c0 - s.economy.cash === PS.boardCost && rows().some((t) => /Crew queued \(#1\): damage chance \d+% → \d+% once boarded/.test(t)) && !btns().some((b2) => b2.id === 'btn-insp-prepare'), 'the card\'s button queues the crew: ' + rows().find((t) => /^Storm/.test(t)));
  H.fastForwardDays(1); U.update(s, 600);
  const line = rows().find((t) => /^Storm/.test(t)) || '';
  ok(new RegExp('Prepared: damage chance ' + Math.round(inRow.wind.chance0 * 100) + '% → ' + Math.round(inRow.wind.chance0 * PS.prepChanceMult * 100) + '%').test(line), 'the next day: ' + line);
  if (outB) { U.inspect(s, { kind: 'building', id: outB.id }); U.update(s, 600); ok(rows().some((t) => new RegExp('Outside ' + st.name + '\'s wind field: the wind will not damage it').test(t)) && !btns().some((b2) => b2.id === 'btn-insp-prepare'), 'a building outside the field says so and offers no boards: ' + rows().find((t) => /^Storm/.test(t))); }
  else ok(false, 'no building outside the field to inspect');
  U.closeInspect && U.closeInspect();
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 8. the report ---');
{
  // a strong storm with half of the at-risk buildings boarded, against the same storm with none
  const prepHalf = (st, risk) => { const ids = risk.rows.filter((x) => x.wind).map((x) => x.id).filter((id, k) => k % 2 === 0); Wt.prepAction(s, 'boardUp', ids); };
  reload(); const bare = run(5, POINTS.E75, 5);
  reload(); U.dismissNotifs && U.dismissNotifs(); const cam0 = JSON.stringify([s.ui.camera.x, s.ui.camera.y, s.ui.camera.zoom]);
  const half = run(5, POINTS.E75, 5, prepHalf), rep = half.report, w = rep.wind;
  ok(w && w.atRisk === w.prepared + w.unprepared && w.hit === w.preparedHit + w.unpreparedHit && w.hit === half.wind.size && w.prepared > 0 && w.unprepared > 0, `the report: prepared ${w.prepared}, damaged ${w.preparedHit}; unprepared ${w.unprepared}, damaged ${w.unpreparedHit}; ${w.atRisk} at risk, ${w.hit} hit`);
  ok(rep.damaged.length === new Set([...half.wind, ...half.surge, ...half.topple]).size + [...half.topple].filter((id) => half.wind.has(id) || half.surge.has(id)).length && rep.damaged.every((d) => d.name && /wind|surge|toppled/.test(d.by) && d.cost >= 0), `it lists every damaged building with its channel (${rep.damaged.length}: ${rep.damaged.slice(0, 3).map((d) => d.name + ' ' + d.by).join(', ')}…)`);
  const sumCost = rep.damaged.filter((d) => d.by !== 'toppled').reduce((a, d) => a + d.cost, 0);
  ok(Math.abs(sumCost + rep.towerTopple + rep.leveeTiles * PS.repairPerTile - rep.bill) <= rep.damaged.length + 1, `and the lines add up to the bill ($${Math.round(sumCost / 1000)}k of buildings in $${Math.round(rep.bill / 1000)}k)`);
  const preparedIds = new Set(half.risk.rows.filter((x) => x.wind).map((x) => x.id).filter((id, k) => k % 2 === 0));
  ok(w.prepared === preparedIds.size && w.preparedHit === [...half.wind].filter((id) => preparedIds.has(id)).length, 'prepared / unprepared are the buildings that were boarded at landfall');
  ok([...half.wind].every((id) => bare.wind.has(id)) && bare.wind.size - half.wind.size === w.saved, `against the same storm unprepared: ${bare.wind.size} hit bare, ${half.wind.size} with boards: ${w.saved} saved outright`);
  const windBill = (r) => r.report.damaged.filter((d) => /wind/.test(d.by)).reduce((a, d) => a + d.cost, 0), saved$ = bare.repair - half.repair;
  ok(w.avoided > 0 && Math.abs(saved$ - w.avoided) <= Math.max(2000, w.avoided * 0.02), `"Preparation avoided about $${Math.round(w.avoided / 1000)}k of repairs": the unprepared run's bill was $${Math.round(saved$ / 1000)}k higher`);
  void windBill;
  const card = U.cards.damage(s, { report: rep }), body = [].concat(card.body).join(' | ');
  ok(new RegExp('Prepared buildings: ' + w.prepared + ', damaged ' + w.preparedHit + '\\. Unprepared: ' + w.unprepared + ', damaged ' + w.unpreparedHit + '\\. Preparation avoided about \\$').test(body) && /Wind: \d+ of the \d+ buildings in the wind field (was|were) damaged/.test(body) && /Nothing outside it was touched/.test(body) && /Damaged: /.test(body), 'the card says it: ' + body.slice(0, 260));
  const bareCard = [].concat(U.cards.damage(s, { report: bare.report }).body).join(' | ');
  ok(/Nothing was boarded up\. Unprepared: \d+, damaged \d+\./.test(bareCard), 'with no boards it says what boards would have done: ' + (bareCard.match(/Nothing was boarded up[^|]*/) || [''])[0]);
  // a snackbar, never a card by itself; the storm is over without closing anything
  const snacks = U._snacks(), allSnacks = snacks.visible.concat(snacks.queued);
  ok(allSnacks.some((n) => new RegExp('^Hurricane ' + rep.name + ' has passed: \\d+ buildings? damaged').test(n.text)), 'a snackbar announces the report: ' + ((allSnacks.find((n) => /has passed/.test(n.text)) || {}).text || 'none'));
  ok(!U.el.cards || U.el.cards.classList.contains('hidden') || !/Damage report/.test(text(U.el.cards)), 'no damage card opened by itself');
  ok(s.storms.current === null && s.storms.lastReport === rep && s.storms.log.length >= 1, 'the storm is over and logged with no card to close; the report is kept (state.storms.lastReport)');
  U.openPanel('storm'); refreshN(2);
  const lr = byId(U.el['panel-storm'], 'btn-stormreport');
  ok(lr && !lr.classList.contains('hidden') && /See the last storm report/.test(lr.textContent), 'the Storm panel keeps a way back to it');
  for (let k = 0; k < 4; k++) { try { U.closeCard(); } catch (e) { /* none */ } }   // the newsflash from the naming is still up in this headless run
  click(lr); U.update(s, 100);
  ok(/Damage report/.test(text(U.el.cards)), 'and the button opens the report');
  try { U.closeCard('damage'); } catch (e) { /* none */ }
  ok(JSON.stringify([s.ui.camera.x, s.ui.camera.y, s.ui.camera.zoom]) === cam0, 'the whole storm, landfall included, moved no camera');
  // a skipped landfall bills the wind too
  reload(); s.progress.setPiecesSeen.landfall = true; const st = spawn(4, POINTS.S80, 4); let rp = null;
  BSU.events.on('storm:report', (p) => { rp = p.report; }, 'hurricane-test');
  for (let g = 0; g < 400 && !(s.setPiece && s.setPiece.kind === 'landfall'); g++) H.tick(25);
  for (let g = 0; g < 60 && s.setPiece && s.setPiece.tick < BSU.params.time.skipAfterTick + 5; g++) H.tick(5);
  BSU.session.skipSetPiece(s); for (let g = 0; g < 40 && s.storms.current; g++) H.tick(10);
  BSU.events.clear('hurricane-test');
  ok(rp && rp.wind && rp.wind.atRisk > 0 && rp.wind.hit === B.list(s).filter((b) => rp.damaged.some((d) => d.id === b.id && /wind/.test(d.by))).length && rp.tarps >= rp.wind.hit, `a skipped landfall still rolls the wind and bills it (${rp ? rp.wind.hit + ' hit, $' + Math.round(rp.bill / 1000) + 'k' : 'no report'})`);
  void st;
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 9. goal 12 ---');
{
  reload(); const st = spawn(2, POINTS.S80, 2), risk = B.stormRisk(s);
  const steps = PR.goalSteps(s, '12'), board = steps.find((x) => x.id === 'board');
  ok(steps.length === 5 && board && new RegExp('^Prepare the ' + risk.wind + ' buildings in the wind field · 0 of ' + risk.wind + '$').test(board.text) && !board.done, 'goal 12 lists its steps; the boards step counts the real at-risk buildings: ' + (board && board.text));
  ok(steps.filter((x) => x.current).length === 1 && steps.find((x) => x.current).action, 'the current step has a take-me-there button (' + steps.find((x) => x.current).id + ': ' + steps.find((x) => x.current).actionLabel + ')');
  // with the other four done, the boards step is the current one: its button opens the Storm panel on Prepare all at risk
  const keep = { ringClosed: B.ringClosed, gaps: B.gaps, shelter: B.shelter };
  B.ringClosed = () => true; B.gaps = () => ({ gaps: [], weak: [], gates: [], reachedBuildings: [] }); B.shelter = () => ({ ok: true });
  for (const sub of B.list(s, 'substation')) sub.pilings = true;
  const cur = PR.goalSteps(s, '12', {}).find((x) => x.current);
  Object.assign(B, keep); for (const sub of B.list(s, 'substation')) sub.pilings = false;
  ok(cur && cur.id === 'board' && cur.action && cur.action.kind === 'panel' && cur.action.panel === 'storm' && cur.action.highlight === 'btn-prepatrisk' && /less than half as often/.test(cur.note), 'the boards step opens the Storm panel on Prepare all at risk: ' + (cur ? cur.actionLabel + ' · ' + cur.note : 'not current'));
  Wt.prepAction(s, 'boardUp', risk.prepIds);
  const b2 = PR.goalSteps(s, '12').find((x) => x.id === 'board');
  ok(b2.done && new RegExp(risk.wind + ' of ' + risk.wind + '$').test(b2.text), 'queued in time counts: ' + b2.text);
  s.storms.current = null; spawn(2, POINTS.S80, 2);
  s.storms.current.boardQueue = []; const one = B.stormRisk(s).prepIds.slice(0, 1); Wt.prepAction(s, 'boardUp', one);
  ok(!PR.goalSteps(s, '12').find((x) => x.id === 'board').done, 'one board is no longer "the campus boarded"');
  // the boards step, when it is the current one, lights Prepare all at risk
  const src = String(PR.goalSteps);
  void src; void st;
}

ok((BSU.errors ? BSU.errors.size : 0) === errs0, 'no BSU.error raised (' + (BSU.errors ? [...BSU.errors.keys()].slice(errs0).join(' | ') : '') + ')');
console.log(`\n${failures ? 'FAILURES: ' + failures : 'ALL OK'} (${passes} passed)`);
process.exit(failures ? 1 : 0);
