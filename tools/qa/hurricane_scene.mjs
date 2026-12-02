#!/usr/bin/env node
// Hurricane pass scene (a student's notes, S10: "the forecast names an area but every building ends up affected; Prepare for hurricane seems
// to do nothing"). One campus (seed 42 at 96, 25 buildings from the founders' plot 35 tiles west) through the same Cat 3 twice, coming
// ashore due south of the cove: once with bare walls, once prepared through the Storm panel's real buttons.
//
//   bare      the forecast on the map (the wind field, a marker on every building at risk) · the Storm panel's at-risk list · landfall · the
//             snackbar and the report it opens
//   prepared  Prepare all at risk (a real click) · the crews' queue · three days on: boards and green checks on the map, the panel's total,
//             a building's card · landfall · the report: prepared against unprepared, and what preparing avoided
//
//   node tools/qa/hurricane_scene.mjs [--strict] [--index path] [--tag before|after] [--out dir]
//
// Run it on tools/qa/out/index-before.html with --tag before for the "before" shots (that build has no at-risk list: the scene prints what
// its panel says, boards every building through Board Up all instead, and asserts nothing). --strict exits 1 unless the pass's promises
// hold. Scaffolding, not play: cash, g.unlockAll(), the charter bought outright, the forced storm, fast-forwarded days.
import { openGame, parseArgs, DEFAULT_OUT, resolveIndex, killStrays, sleep } from './lib.mjs';

const args = parseArgs(process.argv.slice(2), { index: { type: 'str', def: '' }, tag: { type: 'str', def: 'after' }, out: { type: 'str', def: DEFAULT_OUT }, strict: { type: 'bool', def: false }, width: { type: 'num', def: 1440 }, height: { type: 'num', def: 900 } });
const TAG = args.tag, J = JSON.stringify;
killStrays();
const g = await openGame({ index: resolveIndex(args.index), width: args.width, height: args.height, size: 96, seed: 42, outDir: args.out, noGuard: true });
let problems = 0;
const bad = (m) => { problems++; console.log('  PROBLEM: ' + m); };
const must = (cond, m) => { if (args.strict && !cond) bad(m); return cond; };
const DAY = `(function () { try { if (!BSU.state.setPiece) BSU.weather.scriptSky(BSU.state, 1, 0.4); } catch (e) {} return true; })()`;
const shot = async (name) => { await g.eval(DAY); await sleep(220); const p = await g.shot(`hurricane-${TAG}-${name}`); console.log('  shot ' + p.split('/').slice(-1)[0]); };
const view = async (z, tx, ty) => { await g.setZoom(z); await g.panToTile(tx, ty); await sleep(150); await g.settleCamera(); await g.waitBake({ timeoutMs: 60000 }); await sleep(200); };
const PLAN = [['substation', 0, -3], ['water_tower', 4, -3], ['dorm', -4, 0], ['dorm', -8, 2], ['lecture_hall', 4, 3], ['dining_hall', 0, 5], ['library', -6, -5],
  ['poboy', 2, 6], ['poboy', -10, -2], ['greek_house', -12, 4], ['greek_house', -15, -4], ['health_center', -18, 0], ['dorm', -20, 5], ['rec_center', -22, -5],
  ['union', -14, 8], ['bunkhouse', -28, -3], ['lecture_hall', -30, 6], ['campus_store', -9, -9], ['art_gallery', -16, -10],
  ['substation', -24, -8], ['water_tower', -27, 8], ['computer_lab', -33, 0], ['dorm', -35, -6], ['practice_field', -6, 10], ['engineering', -20, -12]];

async function campus() {
  await g.newGame(); await g.cash(9e7); await g.unlockAll();
  await g.eval(`(function () {
    var s = BSU.state, B = BSU.buildings, W = BSU.MAP.W, H = BSU.MAP.H, f = s.plot.founders, plan = ${J(PLAN)};
    (BSU.land.sections(s) || []).forEach(function (sec) { try { BSU.land.buy(s, sec.id, { force: true }); } catch (e) {} });
    s.economy.cash = 9e7;
    function spot(id, cx, cy) { for (var r = 0; r <= 14; r++) for (var y = cy - r; y <= cy + r; y++) for (var x = cx - r; x <= cx + r; x++) { if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || x < 0 || y < 0 || x >= W || y >= H) continue; var q = B.canPlace(s, id, x, y, { rot: 0 }); if (q && q.ok) return { x: x, y: y }; } return null; }
    plan.forEach(function (p) { var at = spot(p[0], f.tx + p[1], f.ty + p[2]); if (at) B.place(s, p[0], at.x, at.y, { rot: 0 }); });
    BSU.headless.fastForwardDays(16); s.economy.cash = 2e7;
    window.__hx = {
      cam: function () { var c = BSU.state.ui.camera; return [Math.round(c.x), Math.round(c.y), c.zoom].join(','); },
      state: function () { var s2 = BSU.state, st = s2.storms.current, sp = s2.setPiece; return { storm: st ? st.name : null, phase: st ? st.phase : -1, sp: sp ? sp.kind + ':' + sp.tick : null, card: (document.querySelector('#cards .card-title, #cards .card h2, #cards') || {}).innerText || '', cardOpen: !!document.querySelector('#cards') && !document.querySelector('#cards').classList.contains('hidden'), day: s2.calendar.day, cash: s2.economy.cash }; },
      damaged: function () { return BSU.buildings.list(BSU.state).filter(function (b) { return b.built >= 1 && b.hp < 1; }).map(function (b) { return b.id; }); },
      risk: function () { var r = BSU.buildings.stormRisk ? BSU.buildings.stormRisk(BSU.state) : null; return r ? { wind: r.wind, water: r.water, prepared: r.prepared, queued: r.queued, late: r.late, total: r.total, ids: r.rows.filter(function (x) { return x.wind; }).map(function (x) { return x.id; }), rows: r.rows.length, first: r.rows[0] ? r.rows[0].id : -1 } : null; },
      panel: function () { var q = function (id) { var e = document.getElementById(id); return e ? (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim() : null; }; var list = document.getElementById('storm-risk'); return { status: q('storm-status'), sum: q('storm-risksum'), wide: q('storm-riskwide'), rows: list ? list.children.length : -1, row0: list && list.children[0] ? (list.children[0].innerText || '').replace(/\\s+/g, ' ').trim() : null, all: q('btn-prepatrisk'), reached: q('storm-reached'), boardsum: q('storm-boardsum'), boardAll: q('btn-boardall') }; },
      inspect: function () { var c = document.getElementById('insp-body'); return c ? Array.from(c.children).map(function (r) { return (r.innerText || '').replace(/\\s+/g, ' ').trim(); }).filter(function (t) { return /^(Storm|Surge|Wind rating|Damage)/.test(t); }) : []; }
    };
    return true; })()`);
  await g.eval(`(BSU.ui.setHudMode && BSU.ui.setHudMode('full'), true)`);
  await g.tick(20); await closeCards(); await g.eval(DAY);
}
/** close every card on screen and queued behind it (the Land Office's welcome for each section bought, the Board's proposal after a storm) */
async function closeCards() { for (let k = 0; k < 40; k++) { const open = await g.eval(`(function () { var c = document.querySelector('#cards'); var on = !!c && !c.classList.contains('hidden') && c.children.length > 0; try { BSU.ui.closeCard(); } catch (e) {} return on; })()`); await sleep(40); if (!open) break; } }
const spawn = () => g.eval(`(function () { var s = BSU.state; var st = BSU.weather.spawnStorm(s, { cat: 3, forecastCat: 3, compressed: true, coneNowTick: s.tick, landfallTick: s.tick + BSU.params.storm.coneDays * BSU.params.time.ticksPerDay, point: BSU.idx(80, BSU.MAP.H - 1) }); return st ? st.name : null; })()`);

async function scene(mode) {
  console.log(`\n(${mode}) the same Cat 3 from due south, ${mode === 'bare' ? 'nothing prepared' : 'every at-risk building prepared through the Storm panel'}`);
  await campus();
  const f = await g.eval(`BSU.state.plot.founders`), all = await g.eval(`BSU.buildings.list(BSU.state).filter(function (b) { return b.built >= 1 && BSU.data.catalog[b.type].kind === 'footprint'; }).length`);
  const name = await spawn(); await sleep(200);
  const nf = await g.eval(`window.__hx.state()`);
  console.log(`  ${name} named · the newsflash: ${J(String(nf.card).replace(/\s+/g, ' ').slice(0, 230))}`);
  await closeCards(); await g.clearUi({ panel: true });
  const risk = await g.eval(`window.__hx.risk()`);
  if (risk) console.log(`  at risk: wind ${risk.wind} of ${risk.total} buildings, water ${risk.water}`); else console.log('  this build has no at-risk list (buildings.stormRisk)');
  must(!!risk && risk.wind > 0 && risk.wind < all, 'the forecast puts part of the campus at risk, not none of it and not all of it');
  if (mode === 'bare') {
    await view(0.5, f.tx - 16, f.ty + 8); await shot(`${mode}-1-forecast-map`);
    await view(1, f.tx - 4, f.ty + 2); await shot(`${mode}-2-forecast-close`);
  }
  await g.eval(`(BSU.ui.openPanel('storm'), true)`); await sleep(700);
  let p = await g.eval(`window.__hx.panel()`);
  console.log(`  Storm panel: ${J(p.status)}`); console.log(`    at-risk block: ${J(p.sum)} · ${p.rows} rows · first ${J(p.row0)} · button ${J(p.all)}`); console.log(`    in words: ${J(p.wide)}`); console.log(`    (surge line: ${J(String(p.reached).slice(0, 160))} · board group: ${J(String(p.boardsum).slice(0, 150))})`);
  if (mode === 'bare') await shot(`${mode}-3-panel`);
  must(!risk || (p.rows === risk.rows && new RegExp('^0 of ' + risk.wind + ' at-risk buildings prepared').test(p.sum || '')), 'the panel lists every at-risk building and the campus total');
  let prepCost = 0;
  if (mode === 'prepared') {
    const cash0 = (await g.eval(`window.__hx.state()`)).cash;
    if (!risk) { await g.eval(`(function () { var e = document.getElementById('btn-boardall'); if (e) e.scrollIntoView({ block: 'center' }); return true; })()`); await sleep(300); }
    const clicked = risk ? await g.clickEl('#btn-prepatrisk') : await g.clickEl('#btn-boardall');
    await sleep(500); p = await g.eval(`window.__hx.panel()`); prepCost = cash0 - (await g.eval(`window.__hx.state()`)).cash;
    console.log(`  clicked ${risk ? 'Prepare all at risk' : 'Board Up all'} (${clicked ? 'a real click' : 'NOT CLICKABLE'}): $${Math.round(prepCost).toLocaleString('en-US')} · ${J(p.sum)} · first row ${J(p.row0)}`);
    must(clicked && (!risk || prepCost === risk.wind * 5000), 'Prepare all at risk is clickable and charges the quoted price');
    await shot(`${mode}-1-queued-panel`);
    await g.clearUi({ panel: true }); await g.days(3); await g.eval(DAY);
    const r3 = await g.eval(`window.__hx.risk()`);
    if (r3) console.log(`  three days on: ${r3.prepared} of ${r3.wind} prepared, ${r3.queued} queued`);
    must(!r3 || r3.prepared === r3.wind, 'three days on every at-risk building is prepared');
    await view(0.5, f.tx - 16, f.ty + 8); await shot(`${mode}-2-prepared-map`);
    await view(2, f.tx - 3, f.ty + 1); await shot(`${mode}-3-prepared-close`);
    await view(1, f.tx - 4, f.ty + 2);
    const one = risk ? risk.first : await g.eval(`BSU.buildings.list(BSU.state, 'dorm')[0].id`);
    await g.eval(`(BSU.ui.inspect(BSU.state, { kind: 'building', id: ${one} }), true)`); await sleep(700);
    const card = await g.eval(`window.__hx.inspect()`); console.log(`  a prepared building's card: ${J(card)}`);
    must(!risk || card.some((t) => /^Storm.*Prepared: damage chance \d+% → \d+%/.test(t)), 'the card says "Prepared: damage chance A% → B%"');
    await shot(`${mode}-4-card`);
    await g.eval(`(BSU.ui.closeInspect && BSU.ui.closeInspect(), BSU.ui.openPanel('storm'), true)`); await sleep(600);
    p = await g.eval(`window.__hx.panel()`); console.log(`  the panel now: ${J(p.sum)}`);
    await shot(`${mode}-5-panel-prepared`);
  }
  await g.clearUi({ panel: true });
  await view(1, f.tx - 6, f.ty + 3);
  const cam0 = await g.eval(`window.__hx.cam()`);
  let shotLandfall = false, selfOpened = false, sawSnack = '';
  await g.run(4200, { slice: 25, frameMs: 6, each: async () => {
    const st = await g.eval(`(function () { var x = window.__hx.state(); var sn = Array.prototype.map.call(document.querySelectorAll('#notifications .snackbar'), function (e) { return (e.innerText || '').replace(/\\s+/g, ' ').trim(); }); x.snacks = sn; return x; })()`);
    const tick = st.sp && /^landfall:/.test(st.sp) ? Number(st.sp.split(':')[1]) : -1;
    if (!shotLandfall && tick >= 400) { shotLandfall = true; await sleep(200); const p2 = await g.shot(`hurricane-${TAG}-${mode}-${mode === 'bare' ? 4 : 6}-landfall`); console.log('  shot ' + p2.split('/').slice(-1)[0]); }
    for (const t of st.snacks) if (/has passed/.test(t)) sawSnack = t;
    if (st.cardOpen && /Damage report/.test(st.card)) selfOpened = true;
    return shotLandfall && !st.sp && (st.storm === null || st.phase >= 6);
  } });
  await sleep(500);
  const end = await g.eval(`(function () { var x = window.__hx.state(); x.snacks = Array.prototype.map.call(document.querySelectorAll('#notifications .snackbar'), function (e) { return (e.innerText || '').replace(/\\s+/g, ' ').trim(); }); x.cam = window.__hx.cam(); x.damaged = window.__hx.damaged(); x.rep = BSU.state.storms.lastReport || (BSU.state.storms.current && BSU.state.storms.current.damageReport) || null; x.bill = BSU.buildings.repairQuote(BSU.state).cost; return x; })()`);
  for (const t of end.snacks) if (/has passed/.test(t)) sawSnack = t;
  if (end.cardOpen && /Damage report/.test(end.card)) selfOpened = true;
  const hitOutside = risk ? end.damaged.filter((id) => !risk.ids.includes(id)) : [];
  console.log(`  after the storm: ${end.damaged.length} of ${all} buildings damaged · repairs $${Math.round(end.bill).toLocaleString('en-US')}${prepCost ? ' · boards $' + Math.round(prepCost).toLocaleString('en-US') : ''}`);
  if (risk) console.log(`    damaged outside the wind field by wind: ${end.rep && end.rep.damaged ? end.rep.damaged.filter((d) => /wind/.test(d.by) && !risk.ids.includes(d.id)).length : '?'} · the report's wind line: ${J(end.rep && end.rep.wind)} · surge ${J(end.rep && end.rep.surge)}`);
  console.log(`    the damage card ${selfOpened ? 'OPENED BY ITSELF' : 'did not open by itself'} · snackbar ${J(sawSnack || 'none')} · camera ${cam0 === end.cam ? 'never moved' : 'MOVED ' + cam0 + ' → ' + end.cam}`);
  must(!selfOpened, 'the report does not open by itself over the storm');
  must(/has passed/.test(sawSnack) && /See the report/.test(sawSnack), 'a snackbar with "See the report" announces it');
  must(cam0 === end.cam, 'no automatic camera movement through the landfall');
  must(!risk || !(end.rep && end.rep.damaged) || end.rep.damaged.every((d) => !/wind/.test(d.by) || risk.ids.includes(d.id)), 'the wind damaged nothing outside the at-risk list');
  void hitOutside;
  await shot(`${mode}-${mode === 'bare' ? 5 : 7}-after`);
  if (selfOpened && !risk) {   // the before build: the card opened by itself and, once closed, cannot be opened again; read it where it is
    const txt = await g.eval(`(function () { var c = document.querySelector('#cards'); return c ? (c.innerText || '').replace(/\\s+/g, ' ').trim() : ''; })()`);
    console.log(`  the report (it opened by itself): ${J(txt.slice(0, 600))}`);
    await closeCards(); await g.clearUi({ panel: true });
    return { damaged: end.damaged.length, bill: end.bill, prepCost, risk, rep: end.rep };
  }
  // the way in: the snackbar's button if it is still up, else the Storm panel's (the Board's proposal, if one came with the storm, is answered "not now" first)
  await closeCards();
  let opened = await g.clickButtonText('#notifications', 'See the report').catch(() => false);
  if (!opened) { await g.eval(`(BSU.ui.openPanel('storm'), true)`); await sleep(500); opened = await g.clickEl('#btn-stormreport'); }
  await sleep(600);
  const rep = await g.eval(`(function () { var c = document.querySelector('#cards'); return c && !c.classList.contains('hidden') ? (c.innerText || '').replace(/\\s+/g, ' ').trim() : ''; })()`);
  console.log(`  the report (${opened ? 'opened by a click' : 'NOT REACHABLE'}): ${J(rep.slice(0, 900))}`);
  must(opened && /Damage report/.test(rep) && /Wind: \d+ of the \d+ buildings in the wind field (was|were) damaged/.test(rep), 'the report opens from the snackbar or the panel and says what the wind did');
  if (mode === 'prepared') must(/Prepared buildings: \d+, damaged \d+\. Unprepared: \d+, damaged \d+\. Preparation avoided about \$/.test(rep), 'the report says what preparing saved');
  await shot(`${mode}-${mode === 'bare' ? 6 : 8}-report`);
  await g.clearUi({ panel: true });
  return { damaged: end.damaged.length, bill: end.bill, prepCost, risk, rep: end.rep };
}

try {
  const bare = await scene('bare');
  const prep = await scene('prepared');
  console.log(`\nsummary: bare ${bare.damaged} damaged, $${Math.round(bare.bill).toLocaleString('en-US')} · prepared ${prep.damaged} damaged, $${Math.round(prep.bill).toLocaleString('en-US')} (+ $${Math.round(prep.prepCost).toLocaleString('en-US')} of boards)`);
  must(prep.damaged <= bare.damaged && prep.bill <= bare.bill, 'the prepared campus is damaged no more than the bare one in the same storm');
  must(!(prep.rep && prep.rep.wind) || prep.rep.wind.avoided >= 0, 'the avoided repairs are a number');
  const errs = await g.bsuErrors(); if (errs && errs.length) bad('BSU errors: ' + J(errs).slice(0, 400));
} finally { await g.close(); }
killStrays();
console.log(problems ? problems + ' problem(s)' : 'ALL OK');
process.exit(problems && args.strict ? 1 : 0);
