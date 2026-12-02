#!/usr/bin/env node
// Quick wins pass (Step A of the second student's notes): the Colleges tab on a new game (compact bar and full sheet), a refusal naming Fill Land,
// the six sculptures, Build cards with owned-count badges, the red Alerts bell, the Union and the Dining Hall before and after upgrading, the menu
// editor with the appeal thermometer at three levels, and the five coloured panel headers. About eighteen shots into tools/qa/out.
//
//   node tools/qa/quickwins_scene.mjs [--strict] [--index path] [--tag after] [--out dir]
//
// --strict exits 1 unless: on a new game the Colleges and Arts & Venues tabs are in the compact bar and the full sheet with every card greyed and a lock line,
// the Fill Land refusal names it, all six sculptures place and bake to six different sprites, the count badge shows "×N" (never at zero, never on a drag tool),
// the bell is red at an urgent issue or five open ones and normal below, the upgraded Union / Dining Hall sprites differ from their bases, the menu editor shows
// its explanation, a cost line and a thermometer at three levels, the five headers carry their band class, and there is no BSU or console error.
// Scaffolding, not play: cash, g.unlockAll(), the campus packer, constructions finished by fast-forwarded days.
import { openGame, parseArgs, DEFAULT_OUT, resolveIndex, killStrays, sleep } from './lib.mjs';

const args = parseArgs(process.argv.slice(2), {
  index: { type: 'str', def: '' }, tag: { type: 'str', def: 'after' }, out: { type: 'str', def: DEFAULT_OUT },
  strict: { type: 'bool', def: false }, width: { type: 'num', def: 1440 }, height: { type: 'num', def: 900 },
});
const SCULPT = ['sculpt_still', 'sculpt_mudbug', 'sculpt_spire', 'sculpt_muse', 'sculpt_ribbons', 'sculpt_ring'];
const TAG = args.tag;
killStrays();
const g = await openGame({ index: resolveIndex(args.index), width: args.width, height: args.height, size: 96, seed: 42, outDir: args.out, noGuard: true });
let problems = 0;
const bad = (m) => { problems++; console.log('  PROBLEM: ' + m); };
const must = (cond, m) => { if (args.strict && !cond) bad(m); else if (!cond) console.log('  note: ' + m); return cond; };
const shot = async (name) => { await sleep(300); const p = await g.shot(`quickwins-${TAG}-${name}`); console.log('  shot ' + p.split('/').slice(-1)[0]); };
const mark = await g.mark();

// a contact sheet from the sprite atlas at master 2: cells of [id, variant, label]
const sheet = async (cells, cols, rows, name) => {
  const r = await g.eval(`(function () {
    var S = BSU.sprites, cells = ${JSON.stringify(cells)}, cols = ${cols}, rows = ${rows}, empty = 0;
    var cv = document.createElement('canvas'); cv.id = 'qa-sheet'; cv.width = 1440; cv.height = 900; cv.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
    var c = cv.getContext('2d'); c.fillStyle = '#7FA347'; c.fillRect(0, 0, cv.width, cv.height);
    var cw = cv.width / cols, ch = cv.height / rows;
    cells.forEach(function (cell, k) {
      var e = S.get(cell[0], cell[1], 0, 2), x0 = (k % cols) * cw, y0 = Math.floor(k / cols) * ch;
      c.strokeStyle = 'rgba(255,255,255,.35)'; c.strokeRect(x0 + 2, y0 + 2, cw - 4, ch - 4);
      if (!e || !e.canvas) { empty++; return; }
      var w = e.canvas.width, h = e.canvas.height, sc = Math.min((cw - 24) / w, (ch - 44) / h, 1.6);
      c.drawImage(e.canvas, x0 + (cw - w * sc) / 2, y0 + 30 + (ch - 44 - h * sc) / 2, w * sc, h * sc);
      c.fillStyle = '#fff'; c.font = 'bold 15px sans-serif'; c.fillText(cell[2], x0 + 12, y0 + 22);
    });
    document.body.appendChild(cv); return { empty: empty };
  })()`);
  must(r.empty === 0, 'every cell of the ' + name + ' sheet bakes');
  await shot(name);
  await g.eval(`(function () { var e = document.getElementById('qa-sheet'); if (e) e.remove(); return true; })()`);
};

// ---- 1-2: a brand-new game: the Colleges and Arts & Venues tabs, greyed cards with their lock lines
console.log('== a new game: the Colleges and Arts & Venues tabs (compact bar and full sheet)');
await g.clearUi();
await g.eval(`(BSU.ui.openPalette(true), BSU.state.ui.paletteTab = 'colleges', BSU.ui.refreshPalette(BSU.state), true)`); await sleep(500);
const compact = await g.eval(`(function () {
  var tabs = Array.from(document.querySelectorAll('#palette-tabs .tab')).map(function (e) { return e.textContent; });
  var items = Array.from(document.querySelectorAll('#palette-items .item')).map(function (e) { return { locked: e.classList.contains('locked'), why: (e.querySelector('.why') || {}).textContent || '' }; });
  return { tabs: tabs, items: items, rows: BSU.data.tabs.find(function (t) { return t.id === 'colleges'; }).rows.length };
})()`);
console.log('  compact tabs: ' + compact.tabs.join(' | ') + '; Colleges cards ' + compact.items.length + ', locked ' + compact.items.filter((i) => i.locked).length);
must(compact.tabs.some((t) => /^Colleges/.test(t)) && compact.tabs.some((t) => /^Arts/.test(t)), 'the compact bar lists Colleges and Arts & Venues on a new game (' + compact.tabs.join(', ') + ')');
must(compact.items.length === compact.rows && compact.items.every((i) => i.locked && /^Unlocks (at|when)/.test(i.why)), 'every compact Colleges card is greyed with an "Unlocks at / when" line (' + compact.items.slice(0, 3).map((i) => i.why).join(' | ') + ')');
await shot('1-colleges-compact-newgame');
await g.eval(`(BSU.ui.openBuildMenu(BSU.state, { tab: 'colleges' }), true)`); await sleep(900);
const full = await g.eval(`(function () {
  var cats = Array.from(document.querySelectorAll('.bm-cat-name')).map(function (e) { return e.textContent; });
  var cards = Array.from(document.querySelectorAll('.bm-card')).map(function (e) { return { locked: e.classList.contains('locked'), lock: (e.querySelector('.bm-lock') || {}).textContent || '' }; });
  var band = document.querySelector('#build-menu .bm-head'); return { cats: cats, cards: cards, band: !!band && /hd-band/.test(band.className) };
})()`);
console.log('  full sheet categories: ' + full.cats.join(' | ') + '; Colleges cards ' + full.cards.length + ' (' + full.cards.slice(0, 3).map((c) => c.lock).join(' | ') + ')');
must(full.cats.includes('Colleges') && full.cats.includes('Arts & Venues'), 'the full sheet lists Colleges and Arts & Venues on a new game');
must(full.cards.length === 15 && full.cards.every((c) => c.locked && /^Unlocks (at|when)/.test(c.lock)), 'all 15 full-sheet Colleges cards are greyed with a lock line');
must(full.band, 'the Build sheet header carries the gold-to-purple band');
await shot('2-colleges-full-newgame');
await g.eval(`(BSU.ui.openBuildMenu(BSU.state, { tab: 'arts' }), true)`); await sleep(700);
const arts = await g.eval(`Array.from(document.querySelectorAll('.bm-card .bm-lock')).map(function (e) { return e.textContent; })`);
console.log('  Arts & Venues locks: ' + arts.slice(0, 3).join(' | '));
must(arts.length === 8 && arts.every((t) => /^Unlocks when the .+ is built$/.test(t)), 'the Arts & Venues cards read "Unlocks when the … is built" (' + arts.join(' | ') + ')');
await shot('3-arts-full-newgame');
await g.eval(`(BSU.ui.closeBuildMenu(), true)`); await g.clearUi();

// ---- Fill Land: the search finds it and the marsh refusal names it
console.log('== Fill Land: findable, and the wet-ground refusal names it');
const fl = await g.eval(`(function () {
  var r = BSU.data.catalog.dredge_fill, hits = {};
  ['terraform', 'fill', 'raise ground', 'dredge'].forEach(function (q) { var hay = (r.name + ' ' + r.keywords + ' ' + r.blurb + ' ' + r.desc).toLowerCase(); hits[q] = q.split(' ').every(function (w) { return hay.indexOf(w) >= 0; }); });
  // movement and scale pass (S2): a road on marsh is no longer refused (the refusal named Fill Land): it is laid on pilings. Fill Land is still named
  // where a player reads about marsh: the needs-line of every building's card. The tile: the first marsh tile of the player's land that takes a road
  var s = BSU.state, marsh = -1;
  for (var i = 0; i < s.tiles.type.length && marsh < 0; i++) if (s.tiles.type[i] === BSU.T.MARSH && s.tiles.owner[i] < 0 && !(s.tiles.flags[i] & BSU.FLAG.DRAINED)) { var q0 = BSU.buildings.canPlace(s, 'road', i % BSU.MAP.W, (i / BSU.MAP.W) | 0, { ignoreCash: true }); if (q0.ok) marsh = i; }
  var rq = marsh >= 0 ? BSU.buildings.canPlace(s, 'road', marsh % BSU.MAP.W, (marsh / BSU.MAP.W) | 0, { ignoreCash: true }) : null;
  return { name: r.name, hits: hits, tile: marsh, road: rq && { ok: rq.ok, piled: !!rq.piled, cost: rq.cost, reason: rq.reason || '' }, needs: BSU.data.requirements.marsh.text, unlock: r.unlock, cost: r.cost };
})()`);
console.log('  ' + JSON.stringify(fl));
must(fl.name === 'Fill Land' && Object.values(fl.hits).every(Boolean), 'Fill Land is found by terraform / fill / raise ground / dredge');
await g.eval(`(BSU.ui.openBuildMenu(BSU.state, { tab: 'swamp' }), BSU.ui.searchBuildings('terraform'), true)`); await sleep(700);
const found = await g.eval(`Array.from(document.querySelectorAll('.bm-card .bm-name')).map(function (e) { return e.textContent; })`);
console.log('  search "terraform": ' + found.join(', '));
must(found.includes('Fill Land'), 'searching "terraform" shows Fill Land');
await shot('4-search-terraform');
await g.eval(`(BSU.ui.searchBuildings(''), BSU.ui.closeBuildMenu(), true)`); await g.clearUi();
if (fl.tile >= 0) {
  const tx = fl.tile % 96, ty = (fl.tile / 96) | 0;
  must(!!fl.road && fl.road.ok && fl.road.piled, 'a road on marsh is laid on pilings (it was refused with a line naming Fill Land): ' + JSON.stringify(fl.road));
  must(/Fill Land/.test(fl.needs || ''), 'the marsh needs-line on a building card names Fill Land (' + fl.needs + ')');
  await g.eval(`(BSU.ui.selectTool(BSU.state, 'road'), true)`); await g.panToTile(tx, ty); await g.settleCamera();
  const p = await g.tilePx(tx, ty);
  await g.eval(`(BSU.ui.pointer('move', ${p.x}, ${p.y}, 0, {}), true)`); await sleep(500);
  const label = await g.eval(`(function () { var e = document.getElementById('ghost-label'); return e ? e.innerText : ''; })()`);
  console.log('  ghost label: ' + label.replace(/\n/g, ' / '));
  must(/on pilings/.test(label), 'the ghost label of a road held over marsh reads "on pilings"');
  await shot('5-marsh-road-on-pilings');
  await g.eval(`(BSU.ui.selectTool(BSU.state, null), true)`);
} else must(false, 'a marsh tile of the player\'s land takes a road');

// ---- the campus for everything else
await g.cash(1e10); await g.unlockAll();
console.log('== the six sculptures at zoom 2');
const placed = {};
for (const id of SCULPT) { const r = await g.placeAnywhere(id); placed[id] = r.ok; if (!r.ok) console.log('  ' + id + ' refused: ' + r.reason); }
must(SCULPT.every((id) => placed[id]), 'all six sculptures place (' + JSON.stringify(placed) + ')');
await g.eval(`(function () { BSU.state.buildings.filter(Boolean).forEach(function (b) { if (b.built < 1) b.built = 1; }); BSU.headless.fastForwardDays(3); return true; })()`);
const cen = await g.eval(`(function () { var n = 0, x = 0, y = 0; BSU.state.buildings.filter(Boolean).forEach(function (b) { if (/^sculpt_/.test(b.type)) { n++; x += b.tx + b.w / 2; y += b.ty + b.h / 2; } }); return { x: x / Math.max(1, n), y: y / Math.max(1, n), n: n }; })()`);
await g.clearUi(); await g.setZoom(2); await g.panToTile(cen.x, cen.y); await g.settleCamera(); await g.waitBake(); await g.clearUi(); await shot('6-sculptures-z2-in-game');
await g.setZoom(1); await g.panToTile(cen.x, cen.y); await g.settleCamera(); await g.waitBake(); await shot('7-sculptures-z1-in-game');
await sheet(SCULPT.map((id) => [id, 0, id.replace('sculpt_', '') + ' (' + ({ sculpt_still: 'minimalist', sculpt_mudbug: 'playful', sculpt_spire: 'gothic', sculpt_muse: 'classical', sculpt_ribbons: 'abstract', sculpt_ring: 'contemporary' })[id] + ')']), 3, 2, '8-sculptures-sheet-z2');
const sc = await g.eval(`(function () {
  var S = BSU.sprites, digests = {}, dup = [], bad = [];
  ${JSON.stringify(SCULPT)}.forEach(function (id) { var e = S.get(id, 0, 0, 2); if (!e || !e.canvas || !(e.sw > 0)) { bad.push(id); return; } var d = e.canvas.toDataURL(), k = d.length + d.slice(-80); if (digests[k]) dup.push(id); digests[k] = id; });
  return { bad: bad, dup: dup };
})()`);
must(sc.bad.length === 0 && sc.dup.length === 0, 'the six sculptures bake to six different sprites (bad ' + sc.bad + ', same ' + sc.dup + ')');
const tabRows = await g.eval(`(BSU.data.tabs.find(function (t) { return t.id === 'grounds'; }).rows.filter(function (id) { return /^sculpt_/.test(id); }).length)`);
must(tabRows === 6, 'the Grounds tab lists the six sculptures');

// ---- count badges
console.log('== Build cards with owned-count badges');
for (const id of ['dorm', 'dorm', 'dorm', 'lecture_hall', 'live_oak']) { const r = await g.placeAnywhere(id); if (!r.ok) console.log('  ' + id + ' refused: ' + r.reason); }
await g.eval(`(function () { BSU.state.buildings.filter(Boolean).forEach(function (b) { if (b.built < 1) b.built = 1; }); BSU.headless.fastForwardDays(2); return true; })()`);
await g.clearUi();
await g.eval(`(BSU.ui.openPalette(true), BSU.state.ui.paletteTab = 'essentials', BSU.ui.refreshPalette(BSU.state), true)`); await sleep(600);
const badges = await g.eval(`(function () {
  var out = {}; Array.from(document.querySelectorAll('#palette-items .item')).forEach(function (e) { var o = e.querySelector('.owned'); out[e.dataset.id] = o ? o.textContent : ''; });
  return out;
})()`);
console.log('  compact badges: ' + JSON.stringify(badges));
must(badges.dorm === '×3' && badges.lecture_hall === '×1' && badges.path === '' && badges.quad === '', 'the compact bar shows ×3 on Freshman Dorm, ×1 on Lecture Hall and nothing on drag tools or at zero (' + JSON.stringify(badges) + ')');
await shot('9-count-badges-compact');
await g.eval(`(BSU.ui.openBuildMenu(BSU.state, { tab: 'essentials' }), true)`); await sleep(800);
const fb = await g.eval(`(function () { var o = {}; Array.from(document.querySelectorAll('.bm-card')).forEach(function (e) { var b = e.querySelector('.owned'); o[e.dataset.id] = b ? b.textContent : ''; }); return o; })()`);
must(fb.dorm === '×3' && fb.path === '', 'the full sheet shows the same counts (' + JSON.stringify(fb) + ')');
await shot('10-count-badges-full');
const dorm = await g.eval(`BSU.state.buildings.filter(Boolean).filter(function (b) { return b.type === 'dorm'; })[0].id`);
await g.eval(`(BSU.buildings.remove(BSU.state, ${dorm}, "demolish"), true)`); await sleep(1200);
const after = await g.eval(`(function () { var e = document.querySelector('.bm-card[data-id="dorm"] .owned'); return e ? e.textContent : ''; })()`);
must(after === '×2', 'demolishing one updates the badge to ×2 (' + after + ')');
await g.eval(`(BSU.ui.closeBuildMenu(), true)`); await g.clearUi();

// ---- the red bell
console.log('== the Alerts bell');
const bell = await g.eval(`(function () {
  var U = BSU.ui, mk = function (n, sev) { var a = []; for (var i = 0; i < n; i++) a.push({ severity: sev }); return a; };
  return { none: U.alertsRed([]), four: U.alertsRed(mk(4, 1)), five: U.alertsRed(mk(5, 1)), urgent: U.alertsRed(mk(1, 3)), two: U.alertsRed(mk(2, 2)) };
})()`);
must(!bell.none && !bell.four && bell.five && bell.urgent && !bell.two, 'the bell is red at five open issues or one urgent, normal below (' + JSON.stringify(bell) + ')');
const fake = (n, sev) => g.eval(`(function () {
  if (!window.__qaMain) window.__qaMain = BSU.issues.main; var a = []; for (var i = 0; i < ${n}; i++) a.push({ id: 'qa' + i, kind: 'flooded', severity: ${sev}, title: 'QA issue ' + i, rows: [] });
  BSU.issues.main = function () { return a; }; var e = document.getElementById('alerts-badge'); if (e) delete e.dataset.k; return true;
})()`);
for (const [name, n, sev, red] of [['normal', 2, 1, false], ['red', 6, 1, true]]) {
  await fake(n, sev); await g.tick(30); await sleep(700);
  const st = await g.eval(`(function () { var b = document.getElementById('btn-alerts'), c = getComputedStyle(b); return { red: b.classList.contains('alarm'), bg: c.backgroundColor, fg: c.color, badge: (document.getElementById('alerts-badge') || {}).textContent }; })()`);
  console.log('  ' + name + ': ' + JSON.stringify(st));
  must(st.red === red, 'the bell is ' + (red ? 'red' : 'normal') + ' with ' + n + ' issues (' + JSON.stringify(st) + ')');
  await shot('11-bell-' + name);
}
await g.eval(`(function () { if (window.__qaMain) BSU.issues.main = window.__qaMain; return true; })()`);

// ---- the Union and the Dining Hall, before and after
console.log('== the Union and the Dining Hall: Spanish-style tiers');
const T = (n) => n << 5;
await sheet([['union', 0, 'Student Union'], ['union', T(1), 'Student Union Commons'], ['dining_hall', 0, 'Dining Hall'], ['dining_hall', T(1), 'Food Court'], ['dining_hall', T(2), 'Culinary Pavilion']], 3, 2, '12-spanish-tiers-sheet-z2');
const diff = await g.eval(`(function () {
  var S = BSU.sprites, SH = BSU.SPR.TIER_SHIFT, out = {};
  [['union', [1]], ['dining_hall', [1, 2]]].forEach(function (p) { var base = S.get(p[0], 0, 0, 2); p[1].forEach(function (t) { var e = S.get(p[0], t << SH, 0, 2); out[p[0] + t] = { same: !e || !base || e.canvas.toDataURL() === base.canvas.toDataURL(), taller: e && base ? e.sh - base.sh : null, h: e && e.canvas.height, h0: base && base.canvas.height }; }); });
  return out;
})()`);
console.log('  ' + JSON.stringify(diff));
must(Object.values(diff).every((d) => !d.same && d.h > d.h0), 'each Spanish tier draws differently from its base and on a taller canvas (' + JSON.stringify(diff) + ')');
for (const id of ['union', 'dining_hall']) {
  const pair = await g.eval(`(function () {
    var s = BSU.state, B = BSU.buildings, F = s.plot.founders, W = BSU.MAP.W, Hh = BSU.MAP.H;
    function near(cx, cy, maxD) { var best = null, bd = 1e9; for (var y = 3; y < Hh - 3; y++) for (var x = 3; x < W - 3; x++) { var d = Math.abs(x - cx) + Math.abs(y - cy); if (d >= bd || d > maxD) continue; var q = B.canPlace(s, '${id}', x, y, { rot: 0, ignoreCash: true }); if (q && q.ok) { best = { x: x, y: y }; bd = d; } } return best; }
    var sp = near(F.tx + 6, F.ty + 6, 200); if (!sp) return { ok: false, reason: 'no spot' };
    var a = B.place(s, '${id}', sp.x, sp.y, { rot: 0 }); if (!a.ok) return { ok: false, reason: a.reason };
    var A = B.get(s, a.id), sp2 = near(A.tx + A.w + 3, A.ty, 26), got = sp2 ? B.place(s, '${id}', sp2.x, sp2.y, { rot: 0 }) : null;
    return got && got.ok ? { ok: true, a: a.id, b: got.id } : { ok: false, reason: 'no neighbour' };
  })()`);
  if (!must(pair.ok, id + ' pair places (' + pair.reason + ')')) continue;
  const tiers = id === 'union' ? 1 : 2;
  for (let k = 0; k < tiers; k++) {
    await g.eval(`(function () { BSU.state.buildings.filter(Boolean).forEach(function (b) { if (b.built < 1) b.built = 1; }); BSU.headless.fastForwardDays(4); return true; })()`);
    const up = await g.eval(`(function () { var r = BSU.buildings.upgrade(BSU.state, ${pair.b}); return { ok: r.ok, reason: r.reason || '' }; })()`);
    must(up.ok, id + ' upgrade ' + (k + 1) + ' is accepted (' + up.reason + ')');
    await g.eval(`(function () { BSU.headless.fastForwardDays(14); BSU.state.buildings.filter(Boolean).forEach(function (b) { if (b.built < 1) b.built = 1; }); return true; })()`);
  }
  const info = await g.eval(`(function () { var A = BSU.buildings.get(BSU.state, ${pair.a}), Bb = BSU.buildings.get(BSU.state, ${pair.b}); return { x: (A.tx + A.w / 2 + Bb.tx + Bb.w / 2) / 2, y: (A.ty + A.h / 2 + Bb.ty + Bb.h / 2) / 2, ta: A.tier, tb: Bb.tier, nb: Bb.name }; })()`);
  must(info.ta === 0 && info.tb === tiers, id + ': left stays tier 0, right is tier ' + tiers + ' (' + info.nb + ')');
  for (const z of [1, 2]) { await g.clearUi(); await g.setZoom(z); await g.panToTile(info.x, info.y); await g.settleCamera(); await g.waitBake(); await g.clearUi(); await shot(`13-${id}-before-after-z${z}`); }
}
await g.setZoom(1);

// ---- the menu editor at three appeal levels
console.log('== the Dining Hall menu editor');
const hall = await g.eval(`(function () { var b = BSU.state.buildings.filter(Boolean).filter(function (b) { return b.type === 'dining_hall' && b.built >= 1; })[0]; return b ? { id: b.id, x: b.tx, y: b.ty } : null; })()`);
if (must(!!hall, 'a finished Dining Hall stands')) {
  await g.panToTile(hall.x, hall.y); await g.settleCamera();
  for (const [key, band] of [['cheap', 'low'], ['classic', 'mid'], ['chef', 'full']]) {
    await g.eval(`(BSU.buildings.applyMenuPreset(BSU.state, ${hall.id}, '${key}'), BSU.ui.inspect(BSU.state, { kind: 'building', id: ${hall.id} }), BSU.ui.openMenuEditor(${hall.id}), true)`); await sleep(900);
    const m = await g.eval(`(function () {
      var th = document.getElementById('menu-therm'), f = document.getElementById('menu-fill'), n = document.getElementById('menu-therm-n');
      return { band: th && th.dataset.band, width: f && f.style.width, num: n && n.textContent, delta: (document.getElementById('menu-delta') || {}).textContent, how: ((document.getElementById('menu-how') || {}).textContent || '').slice(0, 40), fillBg: f && getComputedStyle(f).backgroundImage.slice(0, 60) };
    })()`);
    console.log('  ' + key + ': ' + JSON.stringify(m));
    must(m.band === band && /of 4$/.test(m.num || ''), key + ' menu: thermometer band ' + band + ' with its number written (' + JSON.stringify(m) + ')');
    must(/^Menu cost /.test(m.delta || '') && /a meal/.test(m.delta || ''), key + ' menu: a cost line against the standard menu (' + m.delta + ')');
    must(/How this works/.test(m.how || ''), 'the editor explains how the menu works');
    await shot('14-menu-' + key);
    await g.eval(`(BSU.ui.closeMenuEditor(), true)`);
  }
}

// ---- the five coloured headers
console.log('== the five coloured panel headers');
await g.clearUi();
for (const name of ['budget', 'season', 'storm', 'land']) {
  await g.eval(`(BSU.ui.openPanel('${name}'), true)`); await sleep(900);
  const h = await g.eval(`(function () { var e = document.getElementById('sheet-head'), c = getComputedStyle(e); return { cls: e.className, img: c.backgroundImage.slice(0, 70), fg: getComputedStyle(document.getElementById('sheet-title')).color, title: document.getElementById('sheet-title').textContent }; })()`);
  console.log('  ' + name + ': ' + JSON.stringify(h));
  must(/hd-band/.test(h.cls) && /hd-/.test(h.cls.replace('hd-band', '')) && /gradient/.test(h.img), name + ' header carries its coloured band (' + h.cls + ')');
  await shot('15-header-' + name);
  await g.eval(`(BSU.ui.openPanel(null), BSU.ui.openSheet(false), true)`);
}
await g.eval(`(BSU.ui.openBuildMenu(BSU.state, {}), true)`); await sleep(800); await shot('15-header-build'); await g.eval(`(BSU.ui.closeBuildMenu(), true)`);

const errs = await g.errorsSince(mark);
console.log('  console errors ' + JSON.stringify(errs).slice(0, 300));
must(errs.length === 0, 'no BSU error and no console error');
await g.close();
console.log(problems ? `\n${problems} problem(s)` : '\nOK');
process.exit(args.strict && problems ? 1 : 0);
