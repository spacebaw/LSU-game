#!/usr/bin/env node
// Movement and scale pass scene (a student's notes, CONTENT_BACKLOG section 3, Step C: S6, S16, S2, S13). Seed 42 at 96, real pointer input
// where a student would use the mouse; every case runs on a fresh game.
//
//   s6   "every building a point of interest": one of every catalog row with a footprint (74 rows) on one campus, six sky days counted in the
//        page: per row, how many students went in, stood at it or watched it; the rows nobody came to; the walkers on screen; three cards.
//   s16  "the Practice Field is too small and its players are half the size of the students": the field's footprint and sprite, the height in
//        pixels of a player on it against a walking student at the same zoom (read off the frame's own drawImage calls), the same for every
//        other person the game draws at a venue (officials, the band, cheerleaders, the crowd), the old-size field of a save made before the pass.
//   s2   "roads through the wet ground on pilings": the Campus Road dragged with the mouse across marsh, low wet ground, shallow water and
//        open deep water (the label mid-drag, what is laid, what it costs, the refusal), a vehicle route and a walker across it, the water under it.
//   s13  "the upgraded Tiger Habitat should need more space and be larger": the tiers' footprints and sprites, the upgrade's outline on the map,
//        the refusal with something in the way and its Show me, the upgraded habitat with students at the viewing side.
//
//   save "an old save": the --tag before run builds two Practice Fields and two upgraded Tiger Habitats (one of each hemmed in by a hall and
//        a path, one in the open) and a Campus Road with marsh banks, saves the game and writes it to tools/qa/out/movement-save-before.json; the
//        after run loads that file and shows that nothing moved, nothing overlaps, the old buildings are drawn at their old size, and what the
//        card offers (Rebuild at full size, or what is in the way with a Show me).
//
//   node tools/qa/movement_scene.mjs [--strict] [--index path] [--tag before|after] [--only s6,s16,s2,s13,save] [--out dir]
//
// Run it on tools/qa/out/index-before.html with --tag before for the "before" numbers and shots (nothing is asserted there: that build has no
// visit behaviours, no piled road and one habitat footprint). --strict exits 1 unless the pass's promises hold. Scaffolding, not play: cash,
// g.unlockAll(), chartered sections, fast-forwarded days, the sky pinned to day for the shots, the save of the old build (tools/qa/out/movement-save-before.json,
// written by the --tag before run and loaded by the after run).
import { openGame, parseArgs, DEFAULT_OUT, resolveIndex, killStrays, sleep } from './lib.mjs';
import { buildEveryRowCampus, countVisits, clearGround, openSite, hemmedSite } from './movement_campus.mjs';
const clearGroundSrc = clearGround.toString();
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = parseArgs(process.argv.slice(2), { index: { type: 'str', def: '' }, tag: { type: 'str', def: 'after' }, out: { type: 'str', def: DEFAULT_OUT }, strict: { type: 'bool', def: false }, only: { type: 'list', def: ['s6', 's16', 's2', 's13', 'save'] }, width: { type: 'num', def: 1440 }, height: { type: 'num', def: 900 }, days: { type: 'num', def: 6 } });
const TAG = args.tag, J = JSON.stringify, BEFORE = TAG === 'before';
const SAVE_FILE = join(args.out, 'movement-save-before.json');
killStrays();
let g = null, problems = 0;
const bad = (m) => { problems++; console.log('  PROBLEM: ' + m); };
const must = (cond, m) => { if (args.strict && !BEFORE && !cond) bad(m); return cond; };
const DAY = `(function () { try { if (!BSU.state.setPiece) BSU.weather.scriptSky(BSU.state, 1, 0.4); } catch (e) {} return true; })()`;
const shot = async (name) => { await sleep(220); const p = await g.shot(`movement-${TAG}-${name}`); console.log('  shot ' + p.split('/').slice(-1)[0]); };
const view = async (z, tx, ty) => { await g.setZoom(z); await g.panToTile(tx, ty); await sleep(150); await g.settleCamera(); await g.waitBake({ timeoutMs: 60000 }); await sleep(200); };
const fresh = async () => { if (g) await g.close(); g = await openGame({ index: resolveIndex(args.index), width: args.width, height: args.height, size: 96, seed: 42, outDir: args.out, noGuard: true }); await g.cash(9e8); await g.unlockAll(); await g.eval(`(BSU.ui.setHudMode && BSU.ui.setHudMode('full'), true)`); };
const closeCards = async () => { await g.eval(`(function () { try { BSU.ui.closeInspect(); } catch (e) {} try { BSU.ui.dismissNotifs(); } catch (e) {} return true; })()`); for (let k = 0; k < 40; k++) { const open = await g.eval(`(function () { var c = document.querySelector('#cards'); var on = !!c && !c.classList.contains('hidden') && c.children.length > 0; try { BSU.ui.closeCard(); } catch (e) {} return on; })()`); await sleep(40); if (!open) break; } };
const money = (n) => '$' + Math.round(n).toLocaleString('en-US');

/**
 * In the page: render one frame with sprites.get and drawImage wrapped, and return, per class of person the frame drew, how tall it stands on
 * screen: { class: { n, cell (source cell height), drawn (dest height), figure (the opaque rows of the cell × the draw scale), scale (dest / source per camera zoom) } }.
 * Classes: student (agent*), player (fbplayer:*), official (fbref, fbcrew), sideline (fbcheer, fbstaff, fbroux), band (fbband), fan (fbfan:*), other ids by name.
 */
const FIGURES = `(function () {
  var S = BSU.sprites, P = CanvasRenderingContext2D.prototype, get0 = S.get, draw0 = P.drawImage, gets = [], draws = [];
  S.get = function (id, variant, frame, zoom) { var r = get0.apply(this, arguments); if (r && r.canvas && typeof id === 'string') gets.push([id, r]); return r; };
  P.drawImage = function (img, sx, sy, sw, sh, dx, dy, dw, dh) { if (arguments.length === 9) draws.push([img, sx, sy, sw, sh, dw, dh]); return draw0.apply(this, arguments); };
  try { BSU.render.frame(BSU.state, 0, 16.67); } finally { S.get = get0; P.drawImage = draw0; }
  var z = BSU.state.ui.camera.zoom, out = {};
  var cls = function (id) { if (id === 'agent' || id.indexOf('agent:') === 0) return 'student'; if (id.indexOf('fbplayer') === 0) return 'player'; if (id === 'fbref' || id === 'fbcrew') return 'official'; if (id === 'fbcheer' || id === 'fbstaff' || id === 'fbroux') return 'sideline'; if (id === 'fbband') return 'band'; if (id.indexOf('fbfan') === 0) return 'fan'; if (id === 'officer' || id === 'band' || id === 'krewe' || id === 'crew' || id === 'grad' || id === 'roux') return id; return ''; };
  var opaque = function (r) { try { var c = document.createElement('canvas'); c.width = r.sw; c.height = r.sh; var x = c.getContext('2d'); draw0.call(x, r.canvas, r.sx, r.sy, r.sw, r.sh, 0, 0, r.sw, r.sh); var d = x.getImageData(0, 0, r.sw, r.sh).data, top = -1, bot = -1; for (var yy = 0; yy < r.sh; yy++) { var any = false; for (var xx = 0; xx < r.sw; xx++) if (d[(yy * r.sw + xx) * 4 + 3] > 40) { any = true; break; } if (any) { if (top < 0) top = yy; bot = yy; } } return top < 0 ? 0 : bot - top + 1; } catch (e) { return 0; } };
  gets.forEach(function (q) {
    var c = cls(q[0]); if (!c) return; var r = q[1];
    for (var k = 0; k < draws.length; k++) { var d = draws[k]; if (d[0] === r.canvas && d[1] === r.sx && d[2] === r.sy && d[3] === r.sw && d[4] === r.sh) {
      var o = out[c] || (out[c] = { n: 0, cell: 0, drawn: 0, figure: 0, scale: 0, ids: {} });
      if (!o.ids[q[0]]) { o.ids[q[0]] = 1; var fig = opaque(r) * d[6] / r.sh; o.n++; o.cell += r.sh / (r.zoom || 1); o.drawn += d[6]; o.figure += fig; o.scale += d[6] / (r.sh / (r.zoom || 1)) / z; }
      break; } }
  });
  for (var c2 in out) { var o2 = out[c2]; o2.cell = Math.round(o2.cell / o2.n * 10) / 10; o2.drawn = Math.round(o2.drawn / o2.n * 10) / 10; o2.figure = Math.round(o2.figure / o2.n * 10) / 10; o2.scale = Math.round(o2.scale / o2.n * 100) / 100; o2.ids = Object.keys(o2.ids).join(' '); }
  return { zoom: z, classes: out };
})()`;

// ---------------------------------------------------------------------------------------------------------------------------------------
// S16: the Practice Field and the people on it
// ---------------------------------------------------------------------------------------------------------------------------------------
async function s16() {
  console.log('\n(s16) the Practice Field: its size, and the people on it against a walking student');
  await fresh();
  const info = await g.eval(`(function () {
    var s = BSU.state, B = BSU.buildings, C = BSU.data.catalog, f = s.plot.founders, row = C.practice_field, out = { row: row.w + ' x ' + row.h };
    var at = null; for (var r = 4; r < 40 && !at; r++) for (var dy = -r; dy <= r && !at; dy++) for (var dx = -r; dx <= r && !at; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; var q = B.canPlace(s, 'practice_field', f.tx + dx, f.ty + dy, { rot: 0, ignoreCash: true }); if (q && q.ok && !q.unlinked) at = { tx: f.tx + dx, ty: f.ty + dy }; }
    var p = B.place(s, 'practice_field', at.tx, at.ty, { rot: 0 }); out.id = p.id; out.at = at;
    var d = B.place(s, 'dorm', f.tx - 5, f.ty + 4, {}); var l = B.place(s, 'lecture_hall', f.tx + 4, f.ty - 4, {}); void d; void l;
    BSU.headless.fastForwardDays(12); BSU.economy.addStudents(s, 1500, 'qa'); BSU.agents.regenerate(s);
    var b = B.get(s, p.id); out.w = b.w; out.h = b.h; out.tier = b.tier;
    var box = BSU.sprites.buildingBox(row, 0, 1, 0); out.sprite = box.w + ' x ' + box.h; out.quad = BSU.render.fieldQuad(b);
    return out; })()`);
  console.log(`  catalog footprint ${info.row} · placed ${info.w} x ${info.h} · sprite canvas ${info.sprite} px at zoom 1 · playing field ${(info.quad.x1 - info.quad.x0).toFixed(1)} x ${(info.quad.y1 - info.quad.y0).toFixed(1)} tiles for 120 x 53.3 yd`);
  await closeCards(); await g.clearUi({ panel: true }); await g.eval(DAY);
  await g.tick(40); await g.eval(DAY);
  const res = {};
  for (const z of [1, 2]) {
    await view(z, info.at.tx + info.w / 2, info.at.ty + info.h / 2); await g.eval(DAY); await sleep(300);
    await shot(`s16-1-practice-field-z${z}`);
    const a = await g.eval(FIGURES);
    // a walking student in the same frame scale: pan to one that is outdoors when none was in view
    if (!a.classes.student) {
      const at = await g.eval(`(function () { var A = BSU.state.agents; for (var k = 0; k < A.length; k++) { var a = A[k]; if (a && a.state === 'WALK' && !a.inside) return { tx: a.tx, ty: a.ty }; } return null; })()`);
      if (at) { await g.panToTile(at.tx, at.ty); await sleep(200); await g.settleCamera(); const b = await g.eval(FIGURES); if (b.classes.student) a.classes.student = b.classes.student; }
    }
    res[z] = a.classes;
    const st = a.classes.student, pl = a.classes.player;
    console.log(`  zoom ${z}: a walking student stands ${st ? st.figure : '?'} px tall (cell ${st ? st.cell : '?'} px drawn ×${st ? st.scale : '?'}); a player on the field ${pl ? pl.figure : '?'} px (cell ${pl ? pl.cell : '?'} px drawn ×${pl ? pl.scale : '?'})${st && pl ? ' → ' + Math.round(pl.figure / st.figure * 100) + ' % of the student' : ''}`);
  }
  must(res[2].player && res[2].student && Math.abs(res[2].player.scale - res[2].student.scale) < 0.01, 'a player on the Practice Field is drawn at the students\' scale');
  must(res[2].player && res[2].student && res[2].player.figure >= res[2].student.figure * 0.85 && res[2].player.figure <= res[2].student.figure * 1.25, 'a player stands as tall as a student (within the helmet)');
  // the audit: a full home game at the Stadium (players, officials, the sideline, the band at halftime, the crowd) and the Bayou Field
  const audit = await g.eval(`(function () {
    var s = BSU.state, B = BSU.buildings, f = s.plot.founders, out = {};
    var pf = B.list(s, 'practice_field')[0]; B.upgrade(s, pf.id); BSU.headless.fastForwardDays(8);
    var road = null; for (var dy = -12; dy <= 20 && !road; dy++) { var run = []; for (var x = f.tx - 30; x <= f.tx - 12; x++) run.push((f.ty + dy) * BSU.MAP.W + x); var q = B.runQuote(s, 'road', run, {}); if (q && q.placed >= run.length - 1) { B.placeRun(s, 'road', run, {}); road = dy; } }
    for (var kk = 0; kk < 40; kk++) { var sec = BSU.land.sections(s).filter(function (x) { return x.forSale && !x.owned; }); if (!sec.length) break; BSU.headless.charter(sec[0].id, true); }
    var sc = B.siteScan(s, 'stadium'); out.site = sc && sc.ok ? [sc.tx, sc.ty] : (sc ? sc.need : null);
    if (sc && sc.ok) { var p = B.place(s, 'stadium', sc.tx, sc.ty, { rot: sc.rot || 0 }); out.stadium = p.ok ? p.id : p.reason; BSU.headless.fastForwardDays(12); }
    return out; })()`);
  console.log(`  the audit campus: Bayou Field, Stadium ${J(audit)}`);
  const classes = {};
  const merge = (c) => { for (const k in c) if (!classes[k] || c[k].n > classes[k].n) classes[k] = c[k]; };
  if (Number.isInteger(audit.stadium)) {
    await closeCards(); await g.clearUi({ panel: true });
    const st = await g.eval(`(function () { var s = BSU.state, b = BSU.buildings.get(s, ${audit.stadium}); BSU.economy.addStudents(s, 3000, 'qa'); var r = BSU.sports.playHome ? BSU.sports.playHome(s) : null; return { ok: !!(r && r.ok), reason: r && r.reason, at: [b.tx + b.w / 2, b.ty + b.h / 2], sp: s.setPiece ? s.setPiece.kind : null }; })()`);
    console.log(`  a home game at the Stadium: ${J(st)}`);
    if (st.ok) {
      await g.setZoom(2); await g.panToTile(st.at[0], st.at[1]); await sleep(300);
      let shotGame = false, shotHalf = false;
      await g.run(900, { slice: 10, frameMs: 20, each: async (i) => {
        await g.eval(`(BSU.render.setZoom(2), BSU.render.panToTile(${st.at[0]}, ${st.at[1]}, false), true)`);
        const a = await g.eval(FIGURES); merge(a.classes);
        const ph = await g.eval(`(function () { var l = BSU.sports.live(BSU.state); return l && l.active ? l.phase : null; })()`);
        if (!shotGame && a.classes.player && (ph === 'live' || ph === 'snap' || ph === 'huddle')) { shotGame = true; await shot('s16-2-stadium-game-z2'); }
        if (!shotHalf && ph === 'halftime' && a.classes.band) { shotHalf = true; await shot('s16-3-stadium-halftime-z2'); }
        return ph === null || (shotGame && shotHalf);
      } });
    }
  }
  const student = res[2].student;
  console.log('  every person the game draws at a venue, at zoom 2 (figure px · draw scale against a student\'s ' + (student ? student.scale : '?') + '):');
  for (const k of Object.keys(classes).sort()) { const c = classes[k]; console.log(`    ${k.padEnd(9)} ${String(c.figure).padStart(5)} px · ×${c.scale}${student ? ' · ' + Math.round(c.figure / student.figure * 100) + ' % of a student' : ''} (${c.ids})`); }
  for (const k of Object.keys(classes)) if (k !== 'student') must(!student || Math.abs(classes[k].scale - student.scale) < 0.01, `${k} figures are drawn at the students' scale`);
  return res;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// S2: roads through the wet ground on pilings
// ---------------------------------------------------------------------------------------------------------------------------------------
const pev = (type, p, buttons) => g.eval(`(function () { var c = BSU.ui.el.world, r = c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent(${J(type)}, { clientX: r.left + ${p.x}, clientY: r.top + ${p.y}, button: 0, buttons: ${buttons}, bubbles: true, cancelable: true, pointerId: 1, isPrimary: true })); return true; })()`);
const labelNow = () => g.eval(`(function () { var e = document.getElementById('ghost-label'); if (!e || e.classList.contains('hidden')) return null; var q = e.getBoundingClientRect(); return { l1: e.querySelector('.l1').textContent, l2: e.querySelector('.l2').textContent, color: e.dataset.color || '', w: Math.round(q.width), h: Math.round(q.height), right: Math.round(q.right), bottom: Math.round(q.bottom) }; })()`);
/** a real drag with the armed tool: pressed on `from`, glided to `to`, held for the shot (the ghost and its label), released. → the label held mid-drag */
async function dragRun(tool, from, to, name) {
  await g.eval(`(BSU.ui.selectTool(BSU.state, ${J(tool)}), true)`); await sleep(80);
  const pa = await g.tilePx(from[0], from[1]), pb = await g.tilePx(to[0], to[1]);
  await pev('pointermove', pa, 0); await pev('pointerdown', pa, 1);
  const steps = 14; for (let k = 1; k <= steps; k++) { await pev('pointermove', { x: pa.x + (pb.x - pa.x) * k / steps, y: pa.y + (pb.y - pa.y) * k / steps }, 1); await sleep(20); }
  await sleep(260);
  const lab = await labelNow();
  if (name) await shot(name);
  await pev('pointerup', pb, 0); await sleep(300);
  await g.eval(`(BSU.ui.selectTool(BSU.state, null), true)`);
  return lab;
}
/** in the page: the first straight east-west run of free tiles whose ground reads as `re` (d dry / high, w low wet ground, m marsh, B bayou, O open water) */
const SITE = `function (re) { var s = BSU.state, W = BSU.MAP.W, H = BSU.MAP.H, tl = s.tiles, T = BSU.T, f = s.plot.founders, best = null;
  for (var y = 4; y < H - 4; y++) { var str = ''; for (var x = 0; x < W; x++) { var i = y * W + x, t = tl.type[i]; str += (tl.owner[i] >= 0 || tl.surface[i] || (tl.flags[i] & (BSU.FLAG.PRESERVE | BSU.FLAG.MOUND | BSU.FLAG.CANAL)) || tl.crest[i] > 0) ? 'X' : (t === T.OPEN_WATER ? 'O' : t === T.BAYOU ? 'B' : t === T.MARSH ? 'm' : t === T.WET ? 'w' : t === T.POND ? 'P' : 'd'); }
    var m, rx = new RegExp(re, 'g'); while ((m = rx.exec(str))) { var d = Math.abs(y - f.ty) + Math.abs(m.index + m[0].length / 2 - f.tx); if (!best || d < best.d) best = { y: y, x0: m.index, len: m[0].length, str: m[0], d: d }; rx.lastIndex = m.index + 1; } }
  return best; }`;
const tilesOf = (f) => { const r = []; for (let x = f.x0; x < f.x0 + f.len; x++) r.push([x, f.y]); return r; };
/** what the run's tiles carry now: road tiles, how many stand on marsh (pilings), how many on water (deck) */
const laidOn = (f) => g.eval(`(function () { var s = BSU.state, W = BSU.MAP.W, tl = s.tiles, T = BSU.T, o = { road: 0, piled: 0, deck: 0 }; for (var x = ${f.x0}; x < ${f.x0 + f.len}; x++) { var i = ${f.y} * W + x; if (tl.surface[i] !== BSU.SURF.ROAD) continue; o.road++; if (tl.type[i] === T.MARSH) o.piled++; else if (tl.type[i] === T.BAYOU || tl.type[i] === T.OPEN_WATER) o.deck++; } return o; })()`);
async function s2() {
  console.log('\n(s2) the Campus Road across the wet ground');
  await fresh();
  await g.eval(`(function () { var s = BSU.state; for (var k = 0; k < 40; k++) { var sec = BSU.land.sections(s).filter(function (x) { return x.forSale && !x.owned; }); if (!sec.length) break; BSU.headless.charter(sec[0].id, true); } return true; })()`);
  const P = await g.eval(`(function () { var c = BSU.data.catalog, b = BSU.params.build; return { road: c.road.cost, deck: c.road.cost * b.bridgeCostMult, rb: c.road_bridge.cost, pile: b.pileRoadCost || null, span: b.bridgeMaxSpan, rbSpan: b.roadBridgeMaxSpan, bank: b.bridgeBankMax || null, rbBank: b.roadBridgeBankMax || null, boardwalk: c.boardwalk.cost }; })()`);
  console.log(`  prices a tile: Campus Road ${money(P.road)} · road on pilings ${P.pile ? money(P.pile) : 'none (no such thing)'} · a Campus Road deck tile ${money(P.deck)} · a Road Bridge deck tile ${money(P.rb)} · Boardwalk ${money(P.boardwalk)}`);
  console.log(`  reach: a Campus Road bridges ${P.span} water tiles${P.bank ? ' with ' + P.bank + ' marsh tiles a bank' : ''}; the Road Bridge ${P.rbSpan}${P.rbBank ? ' with ' + P.rbBank + ' a bank' : ''}`);
  const cases = [
    ['marsh', 'a band of marsh between dry ground', '[dw]{3}m{4,7}[dw]{3}', 'road'],
    ['lowwet', 'low wet ground', 'd{2}w{5,8}d{2}', 'road'],
    ['bayou', 'the bayou with wide marsh banks', '[dw]{2}m{3,5}B{1,3}m{3,5}[dw]{2}', 'road'],
    ['deep', 'four tiles of open water with marsh on the near bank', '[dw]m{2,4}B{4,7}m{1,3}[dw]', 'road'],
    ['deeprb', 'the same reach with the Road Bridge', '[dw]m{2,4}B{4,7}m{1,3}[dw]', 'road_bridge'],
  ];
  const out = {};
  for (const [key, what, re, tool] of cases) {
    const f = await g.eval(`(${SITE})(${J(re)})`);
    if (!f) { console.log(`  ${what}: no such run on this map`); continue; }
    const T = tilesOf(f), a = T[0], b = T[T.length - 1], cash0 = await g.eval(`BSU.state.economy.cash`);
    await closeCards(); await g.clearUi({ panel: true });
    await view(2, f.x0 + f.len / 2, f.y); await g.eval(DAY);
    const lab = await dragRun(tool, a, b, `s2-${key}-1-drag`);
    await closeCards();
    const laid = await laidOn(f), spent = cash0 - (await g.eval(`BSU.state.economy.cash`));
    console.log(`  ${what} [${f.str}] with the ${tool === 'road' ? 'Campus Road' : 'Road Bridge'}:`);
    console.log(`    label: ${lab ? J(lab.l1) + ' / ' + J(lab.l2) + ' (' + lab.color + ', ' + lab.w + ' px wide)' : 'none'}`);
    console.log(`    laid: ${laid.road} of ${f.len} tiles (${laid.piled} on marsh, ${laid.deck} over water) for ${money(spent)}`);
    await g.eval(`(BSU.ui.selectTool(BSU.state, null), true)`); await g.eval(DAY); await g.waitBake({ timeoutMs: 60000 }); await sleep(250);
    await shot(`s2-${key}-2-laid`);
    out[key] = { f, lab, laid, spent };
    if (lab) must(lab.right <= args.width && lab.w <= 560, `${key}: the drag label fits the screen (${lab.w} px)`);
  }
  if (out.marsh) {
    const m = out.marsh, nm = (m.f.str.match(/m/g) || []).length;
    must(m.laid.road === m.f.len && m.laid.piled === nm, 'one drag lays road on the dry tiles and pilings on every marsh tile');
    must(m.spent === (m.f.len - nm) * P.road + nm * P.pile && P.pile > P.road && P.pile < P.rb, 'each part at its own price, the pilings between the road and the Road Bridge');
    must(m.lab && new RegExp('^' + (m.f.len - nm) + ' tiles road .* · ' + nm + ' tiles on pilings ').test(m.lab.l1), 'the label shows the split: ' + (m.lab && m.lab.l1));
    // traversal and the water under it
    const tr = await g.eval(`(function () { var s = BSU.state, W = BSU.MAP.W, a = ${m.f.y} * W + ${m.f.x0}, b = ${m.f.y} * W + ${m.f.x0 + m.f.len - 1}, mid = ${m.f.y} * W + ${m.f.x0 + (m.f.len >> 1)};
      var rv = BSU.agents.routeSync(s, a, b, 'road'), rw = BSU.agents.routeSync(s, a, b, 'walk'), hy = BSU.hydro;
      return { vehicle: rv ? rv.length : 0, walker: rw ? rw.length : 0, walk: s.tiles.walk[mid], path: BSU.params.agents.walkClass.path, depth: s.tiles.depth[mid], type: s.tiles.type[mid], deck: BSU.render.curves && BSU.render.curves.deckOf ? BSU.render.curves.deckOf(mid) : null, piled: BSU.buildings.isPiledRoad ? BSU.buildings.isPiledRoad(s, mid) : null, elev: s.tiles.elev[mid] }; })()`);
    console.log(`    a vehicle's route across it: ${tr.vehicle} tiles; a walker's: ${tr.walker} tiles (walk class ${tr.walk}, path is ${tr.path}); the marsh under the middle tile stands ${tr.depth.toFixed(2)} ft deep; the deck is at ${tr.deck !== null ? Number(tr.deck).toFixed(1) : '?'} ft over ground at ${tr.elev.toFixed(1)} ft`);
    must(tr.vehicle === m.f.len && tr.walker === m.f.len && tr.walk === tr.path, 'vehicles and walkers cross it as road, and nobody wades');
    await closeCards(); await g.clearUi({ panel: true });
    await view(2, m.f.x0 + m.f.len / 2, m.f.y); await g.eval(DAY); await sleep(200); await shot('s2-marsh-3-causeway-z2');
    await view(1, m.f.x0 + m.f.len / 2, m.f.y); await g.eval(DAY); await sleep(200); await shot('s2-marsh-4-causeway-z1');
  }
  if (out.lowwet) must(out.lowwet.laid.road === out.lowwet.f.len && out.lowwet.laid.piled === 0 && out.lowwet.spent === out.lowwet.f.len * P.road, 'low wet ground still takes the ordinary road at the road price');
  if (out.bayou) { const b = out.bayou; must(b.laid.road === b.f.len && b.laid.deck === (b.f.str.match(/B/g) || []).length && b.laid.piled === (b.f.str.match(/m/g) || []).length, 'the bayou: deck over the water, pilings on both marsh banks, whatever their width'); }
  if (out.deep) { const d = out.deep; must(d.laid.deck === 0 && d.laid.piled === (/^[dw](m+)B/.exec(d.f.str) || ['', ''])[1].length && d.lab && /use the Road Bridge/.test(d.lab.l2), 'open water wider than 3 is refused, naming the Road Bridge; the pilings reach the water\'s edge: ' + (d.lab && d.lab.l2)); }
  if (out.deeprb) { const d = out.deeprb; must(d.laid.road === d.f.len && d.laid.deck === (d.f.str.match(/B/g) || []).length, 'the Road Bridge crosses it: deck over the water, pilings on the marsh'); }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// shared: the card, sites, the hemmed-in building
// ---------------------------------------------------------------------------------------------------------------------------------------
const CHARTER = `(function () { var s = BSU.state; for (var k = 0; k < 40; k++) { var sec = BSU.land.sections(s).filter(function (x) { return x.forSale && !x.owned; }); if (!sec.length) break; BSU.headless.charter(sec[0].id, true); } return true; })()`;
/** open a building's card and read what the pass put on it */
const card = async (id) => {
  await g.eval(`(BSU.ui.inspect(BSU.state, { kind: 'building', id: ${id} }), true)`); await sleep(700);
  return g.eval(`(function () { var t = function (q) { var e = document.querySelector(q); return e ? (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim() : null; }, d = function (q) { var e = document.querySelector(q); return e ? !!e.disabled : null; };
    var c = document.getElementById('inspect') || document.getElementById('insp-body'), box = c ? c.getBoundingClientRect() : null, sp = BSU.render.siteSpec || null;
    return { title: t('#insp-title'), sub: t('#insp-sub'), visit: t('#insp-visit'), here: t('#insp-here'), up: t('#btn-insp-upgrade'), upOff: d('#btn-insp-upgrade'), gain: t('#insp-upgrade .up-gain'), why: t('#insp-up-why'), upShow: t('#btn-insp-up-show'),
      grow: t('#btn-insp-grow'), growOff: d('#btn-insp-grow'), growWhy: t('#insp-grow-why'), growShow: t('#btn-insp-grow-show'), outline: sp ? sp.tiles.length + sp.bad.length : 0, outlineBad: sp ? sp.bad.length : 0,
      scroll: (function () { var b = document.getElementById('insp-body'); return b ? b.scrollWidth - b.clientWidth : 0; })(), w: box ? Math.round(box.width) : 0 }; })()`);
};
/** in the page: place \`rowId\` in the open / hemmed in (tools/qa/movement_campus.mjs openSite / hemmedSite, the unit test's own) */
const OPEN_SITE = `function (rowId, far) { ${clearGroundSrc}; return (${openSite.toString()})(BSU, rowId, far); }`;
const HEMMED_SITE = `function (rowId, far) { ${clearGroundSrc}; return (${hemmedSite.toString()})(BSU, rowId, far); }`;
const rects = () => g.eval(`(function () { var s = BSU.state, out = []; for (var k = 0; k < s.buildings.length; k++) { var b = s.buildings[k]; if (b) out.push([b.id, b.type, b.tx, b.ty, b.w, b.h, b.tier | 0]); } return out; })()`);
const overlaps = () => g.eval(`(function () { var s = BSU.state, W = BSU.MAP.W, own = new Map(), bad = 0; for (var k = 0; k < s.buildings.length; k++) { var b = s.buildings[k]; if (!b) continue; for (var y = b.ty; y < b.ty + b.h; y++) for (var x = b.tx; x < b.tx + b.w; x++) { var i = y * W + x; if (own.has(i) || s.tiles.owner[i] !== b.id) bad++; own.set(i, b.id); } } for (var i2 = 0; i2 < s.tiles.owner.length; i2++) if (s.tiles.owner[i2] >= 0 && !own.has(i2)) bad++; return bad; })()`);
const sameRects = (a, b, except) => { const m = new Map(b.map((r) => [r[0], r])); let diff = 0; for (const r of a) { if (except && except.includes(r[0])) continue; const q = m.get(r[0]); if (!q || q[2] !== r[2] || q[3] !== r[3] || q[4] !== r[4] || q[5] !== r[5] || q[1] !== r[1]) diff++; } return diff + (except ? 0 : Math.abs(a.length - b.length)); };

// ---------------------------------------------------------------------------------------------------------------------------------------
// S13: the Tiger Habitat's upgrade takes a larger site
// ---------------------------------------------------------------------------------------------------------------------------------------
async function s13() {
  console.log('\n(s13) the Tiger Habitat and its upgrade');
  await fresh(); await g.eval(CHARTER);
  const info = await g.eval(`(function () {
    var s = BSU.state, B = BSU.buildings, C = BSU.data.catalog, row = C.tiger_habitat, SP = BSU.SPR, out = {};
    out.tiers = [{ name: row.name, w: row.w, h: row.h }].concat(row.tiers.map(function (t) { var d = B.tierDims ? B.tierDims('tiger_habitat', t.tier) : { w: row.w, h: row.h }; return { name: t.name, w: d.w, h: d.h, cost: t.cost, days: t.buildDays }; }));
    out.box = [0, 1].map(function (t) { var x = BSU.sprites.buildingBox(row, t << SP.TIER_SHIFT, 1, 0); return x.w + ' x ' + x.h; });
    var lot = function (id, far) { return (${OPEN_SITE})(id, far); };
    out.a = lot('tiger_habitat', 6);
    out.b = (${HEMMED_SITE})('tiger_habitat', 8);
    B.place(s, 'dorm', out.a.tx - 9, out.a.ty + 6, {}); B.place(s, 'lecture_hall', out.a.tx + 8, out.a.ty - 7, {});
    BSU.headless.fastForwardDays(14); for (var k = 0; k < s.buildings.length; k++) { var b = s.buildings[k]; if (b && b.built < 1 && !b.ruin) b.built = 1; }
    BSU.economy.addStudents(s, 3000, 'qa'); BSU.agents.regenerate(s);
    return out; })()`);
  console.log(`  tiers: ${info.tiers.map((t) => `${t.name} ${t.w} x ${t.h}`).join(' → ')} · sprite canvas at zoom 1: ${info.box.join(' → ')} px`);
  console.log(`  habitat A in the open at (${info.a.tx}, ${info.a.ty}); habitat B hemmed in at (${info.b.tx}, ${info.b.ty}) by a Lecture Hall behind and a path in front`);
  const A = info.a, B2 = info.b, cx = A.tx + 1.5, cy = A.ty + 1.5;
  await closeCards(); await g.clearUi({ panel: true }); await g.eval(DAY); await g.tick(60); await g.eval(DAY);
  await view(2, cx, cy); await g.eval(DAY); await shot('s13-1-habitat-tier0-z2');
  const before0 = await rects();
  // the card of A: the upgrade, its larger site on the map before anything is paid
  await view(2, cx - 2, cy); const cA = await card(A.id); await sleep(300); await g.eval(DAY);
  console.log(`  card A: button ${J(cA.up)}${cA.upOff ? ' (disabled)' : ''} · gains ${J(cA.gain)} · why ${J(cA.why)} · outline on the map: ${cA.outline} tiles (${cA.outlineBad} in the way)`);
  await shot('s13-2-card-upgrade-outline');
  must(info.tiers[1].w === 5 && info.tiers[1].h === 5 && info.tiers[0].w === 3, 'the upgraded tier has its own 5 × 5 footprint (the first tier 3 × 3)');
  must(cA.outline === 25 && cA.outlineBad === 0 && !cA.upOff && /5 × 5/.test(cA.gain || ''), 'the card shows the 5 × 5 site on the map before paying, and says so: ' + J(cA.gain));
  must(cA.scroll <= 0, 'the card does not scroll sideways');
  // the card of B: refused, what is in the way, Show me
  await closeCards(); await view(2, B2.tx + 1.5, B2.ty + 1.5); const cB = await card(B2.id); await g.eval(DAY);
  console.log(`  card B: button ${J(cB.up)}${cB.upOff ? ' (disabled)' : ''} · why ${J(cB.why)} · ${J(cB.upShow)} · outline ${cB.outline} tiles (${cB.outlineBad} in the way)`);
  await shot('s13-3-card-blocked');
  must(BEFORE || (cB.upOff && /in the way/.test(cB.why || '') && /Lecture Hall|a path/.test(cB.why || '') && cB.upShow && cB.outlineBad > 0), 'hemmed in: the button is disabled, says what is in the way and offers a Show me: ' + J(cB.why));
  if (cB.upShow) {
    await view(2, B2.tx + 14, B2.ty + 10); await card(B2.id);   // the camera somewhere else: Show me is the click that brings it back
    const cam0 = await g.eval(`(function () { var c = BSU.state.ui.camera; return [c.tx, c.ty]; })()`);
    await g.clickEl('#btn-insp-up-show'); await sleep(900); await g.settleCamera();
    const sm = await g.eval(`(function () { var c = BSU.state.ui.camera; return { cam: [c.tx, c.ty], flashes: BSU.render.flashes.length, tiles: BSU.render.flashes.length ? BSU.render.flashes[0].tiles.length : 0 }; })()`);
    console.log(`    Show me: ${sm.tiles} tiles lit, the view ${Math.hypot(sm.cam[0] - cam0[0], sm.cam[1] - cam0[1]) > 1 ? 'went to them (the player\'s click)' : 'stayed'}`);
    await g.eval(DAY); await shot('s13-4-show-me');
    must(sm.flashes > 0 && sm.tiles > 0, 'Show me lights what is in the way');
  }
  const refuse = await g.eval(`(function () { var r = BSU.buildings.upgrade(BSU.state, ${B2.id}); var b = BSU.buildings.get(BSU.state, ${B2.id}); return { ok: r.ok, reason: r.reason, w: b.w, h: b.h, tier: b.tier, up: b.upgradeDoneDay }; })()`);
  if (!BEFORE) { console.log(`    buildings.upgrade on B: ${J(refuse)}`); must(!refuse.ok && refuse.w === 3 && refuse.up < 0, 'the refused upgrade charges nothing and changes nothing'); }
  // upgrade A with the button
  await closeCards(); await view(2, cx - 2, cy); await card(A.id);
  const cash0 = await g.eval(`BSU.state.economy.cash`);
  if (BEFORE) await g.eval(`(BSU.buildings.upgrade(BSU.state, ${A.id}), true)`); else await g.clickEl('#btn-insp-upgrade');
  await sleep(500);
  const up = await g.eval(`(function () { var b = BSU.buildings.get(BSU.state, ${A.id}); return { w: b.w, h: b.h, tx: b.tx, ty: b.ty, tier: b.tier, done: b.upgradeDoneDay - BSU.state.calendar.day, cash: BSU.state.economy.cash }; })()`);
  console.log(`  upgrade A: paid ${money(cash0 - up.cash)} · the site is ${up.w} x ${up.h} at (${up.tx}, ${up.ty}) from the first day · done in ${up.done} days`);
  const mid = await rects();
  must(up.w === 5 && up.h === 5 && cash0 - up.cash === info.tiers[1].cost, 'paying takes the 5 × 5 site at once (nothing else can be built on it while it builds)');
  must(sameRects(before0, mid, [A.id]) === 0 && (await overlaps()) === 0, 'nothing else moved and nothing overlaps');
  await closeCards(); await g.clearUi({ panel: true }); await g.eval(`(BSU.headless.fastForwardDays(3), true)`); await g.eval(DAY);
  await view(2, up.tx + up.w / 2, up.ty + up.h / 2); await g.eval(DAY); await shot('s13-5-upgrade-under-way-z2');
  await g.eval(`(BSU.headless.fastForwardDays(${(info.tiers[1].days || 8) + 1}), true)`); await g.eval(DAY);
  await g.eval(`(BSU.agents.regenerate(BSU.state), true)`);
  // students at the viewing side: let the day run to the afternoon, then count and look
  let best = { here: 0 }, shotAt = -1;
  await g.run(600, { slice: 20, frameMs: 20, each: async (i) => {
    await g.eval(DAY);
    const v = await g.eval(`(function () { var s = BSU.state, b = BSU.buildings.get(s, ${A.id}), A = s.agents, at = [], va = BSU.agents.visitorsAt ? BSU.agents.visitorsAt(s, b.id) : null; for (var k = 0; k < A.length; k++) { var a = A[k]; if (a && a.view === b.id && a.state !== 'WALK') at.push([Math.round((a.tx - b.tx) * 10) / 10, Math.round((a.ty - b.ty) * 10) / 10]); } return { here: at.length, at: at, va: va, w: b.w, h: b.h, tier: b.tier, roux: (function () { var r = BSU.render.habitatRoux(b.id); return r ? [Math.round(r.x * 100) / 100, Math.round(r.y * 100) / 100, r.act || r.state || ''] : null; })() }; })()`);
    if (v.here > best.here) best = v;
    if (v.here >= 6 && shotAt < 0) { shotAt = i; return true; }
    return false; } });
  await closeCards(); await view(2, up.tx + up.w / 2, up.ty + up.h / 2); await g.eval(DAY); await sleep(300);
  const fig = await g.eval(FIGURES);
  await shot('s13-6-grand-habitat-z2');
  await view(1, up.tx + up.w / 2, up.ty + up.h / 2); await g.eval(DAY); await shot('s13-7-grand-habitat-z1');
  await view(3, up.tx + up.w / 2 + 0.6, up.ty + up.h / 2); await g.eval(DAY); await shot('s13-8-grand-habitat-z3');
  const now = await g.eval(`(function () { var s = BSU.state, b = BSU.buildings.get(s, ${A.id}), at = [], A = s.agents; for (var k = 0; k < A.length; k++) { var a = A[k]; if (a && a.view === b.id && a.state !== 'WALK') at.push([Math.round((a.tx - b.tx) * 10) / 10, Math.round((a.ty - b.ty) * 10) / 10]); } return { at: at, w: b.w, h: b.h, tier: b.tier }; })()`);
  console.log(`  the upgraded habitat: ${now.w} x ${now.h}, tier ${now.tier} · most students watching at once ${best.here} · now ${now.at.length} at ${J(now.at.slice(0, 8))} (tiles from its corner: the viewing side is x ≥ ${now.w - 1.5})`);
  const st = fig.classes.student, rx = fig.classes.roux;
  console.log(`  at zoom 2: a student ${st ? st.figure + ' px (×' + st.scale + ')' : '?'} · Roux ${rx ? rx.figure + ' px tall (×' + rx.scale + ')' : 'not in the frame'}`);
  must(now.tier === 1 && now.w === 5, 'the habitat finished its upgrade on the 5 × 5 site');
  must(best.here >= 3 && now.at.every((p) => p[0] >= now.w - 1.6), 'students stand at the viewing side (the deck and the path in front), never in the enclosure');
  must(!rx || !st || Math.abs(rx.scale - st.scale) < 0.01, 'Roux is drawn at the students\' scale');
  const cA2 = await card(A.id); console.log(`  card A now: ${J(cA2.visit)} · ${J(cA2.here)}`);
  must(/watch Roux/.test(cA2.visit || '') && cA2.here, 'the card says what students come for, and who is there');
  await g.eval(DAY); await shot('s13-9-card-visitors');
  await closeCards(); await g.clearUi({ panel: true });
  await g.eval(`(function () { try { BSU.weather.scriptSky(BSU.state, 4, 0.5); } catch (e) {} return true; })()`); await sleep(400);
  await view(2, up.tx + up.w / 2, up.ty + up.h / 2); await g.eval(`(function () { try { BSU.weather.scriptSky(BSU.state, 4, 0.5); } catch (e) {} return true; })()`); await sleep(500); await shot('s13-10-grand-habitat-night');
  return info;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// S6: every building is somewhere to go
// ---------------------------------------------------------------------------------------------------------------------------------------
async function s6() {
  console.log('\n(s6) one of every footprint row on one campus: who goes where');
  await fresh();
  const camp = await g.eval(`(${buildEveryRowCampus.toString()})(BSU, { students: 5000 })`);
  const nRows = camp.rows.length, unl = Object.keys(camp.linked).filter((k) => !camp.linked[k]);
  console.log(`  ${Object.keys(camp.placed).length} of ${nRows} rows placed${Object.keys(camp.refused).length ? ' (refused: ' + J(camp.refused) + ')' : ''}${unl.length ? ' · no path: ' + unl.join(', ') : ''} · ${await g.eval('BSU.state.agents.length')} agents for ${await g.eval('BSU.state.economy.students')} students`);
  await closeCards(); await g.clearUi({ panel: true });
  await g.eval(`(window.__cv = ${countVisits.toString()}, window.__cvCarry = null, true)`);
  let v = null; const t0 = Date.now();
  for (let d = 0; d < args.days; d++) for (let part = 0; part < 6; part++) v = await g.eval(`(function () { var r = window.__cv(BSU, 50, { plants: ${J(camp.plants)}, carry: window.__cvCarry }); window.__cvCarry = r.carry; return { rows: r.rows, ticks: r.ticks, agents: r.agents, walkers: r.walkers }; })()`);
  const none = [], some = [];
  for (const id of camp.rows) { const r = v.rows[id]; if (!r || r.enter + r.stop === 0) none.push(id); else some.push([id, r]); }
  console.log(`  ${args.days} days (${v.ticks} ticks, ${((Date.now() - t0) / 1000).toFixed(0)} s): ${some.length} of ${nRows} rows had a visitor · mean students present ${v.agents.toFixed(0)}, of them walking ${v.walkers.toFixed(1)}`);
  console.log('  per row (went in · stood at · distinct students · most at once):');
  for (let k = 0; k < some.length; k += 4) console.log('    ' + some.slice(k, k + 4).map(([id, r]) => `${id} ${r.enter}·${r.stop}·${r.agents}·${r.peak}`.padEnd(34)).join(''));
  console.log(`  NO VISITOR (${none.length}): ${none.join(', ') || 'none'}`);
  must(none.length === 0, 'every footprint row had a visitor in ' + args.days + ' days (none: ' + none.join(', ') + ')');
  const info = await g.eval(`(function () { var s = BSU.state, C = BSU.data.catalog, out = { noVisit: [], hows: {} }; BSU.data.catalogList.forEach(function (r) { if (r.kind !== 'footprint') return; if (!r.visit) out.noVisit.push(r.id); else out.hows[r.visit.how] = (out.hows[r.visit.how] || 0) + 1; }); return out; })()`);
  console.log(`  visit behaviours on the rows: ${J(info.hows)}${info.noVisit.length ? ' · rows with none: ' + info.noVisit.length : ''}`);
  must(info.noVisit.length === 0, 'every footprint row carries a visit behaviour as data');
  // the campus at midday, and three cards with someone there
  await g.eval(DAY);
  const f = await g.eval(`(function () { var f = BSU.state.plot.founders; return [f.tx, f.ty]; })()`);
  await view(1, f[0] - 6, f[1]); await g.eval(DAY); await shot('s6-1-campus-z1');
  const want = ['practice_field', 'pump', 'tiger_statue', 'locomotive', 'bus_depot', 'wastewater', 'sculpt_mudbug', 'trainer_jet', 'pond', 'substation'];
  const shown = new Set(); let cards = 0;
  await g.run(900, { slice: 10, frameMs: 20, each: async () => {
    const hit = BEFORE ? null : await g.eval(`(function () { var s = BSU.state, want = ${J(want)}, done = ${J([...shown])}; for (var k = 0; k < want.length; k++) { if (done.indexOf(want[k]) >= 0) continue; var b = BSU.buildings.list(s, want[k])[0]; if (!b) continue; var v = BSU.agents.visitorsAt(s, b.id); if (v.here > 0) return { type: want[k], id: b.id, tx: b.tx + b.w / 2, ty: b.ty + b.h / 2, here: v.here, coming: v.coming }; } return null; })()`);
    if (hit) {
      shown.add(hit.type); await g.eval(DAY); await view(2, hit.tx - 2, hit.ty); const c = await card(hit.id); await g.eval(DAY);
      console.log(`  card of ${c.title} (${hit.type}): ${J(c.visit)} · ${J(c.here)}`);
      await shot(`s6-${2 + cards}-card-${hit.type}`); cards++;
      must(/^Students come here to /.test(c.visit || '') && /\d+ student/.test(c.here || ''), `${hit.type}: the card says what students come for and counts who is there`);
      must(c.scroll <= 0, `${hit.type}: the card does not scroll sideways`);
      await closeCards();
    }
    return cards >= 4; } });
  if (BEFORE) { const b = await g.eval(`(function () { var b = BSU.buildings.list(BSU.state, 'tiger_statue')[0]; return b ? { id: b.id, tx: b.tx, ty: b.ty } : null; })()`); if (b) { await view(2, b.tx - 2, b.ty); const c = await card(b.id); await g.eval(DAY); console.log(`  card of ${c.title}: visit line ${J(c.visit)} · here ${J(c.here)}`); await shot('s6-2-card-tiger_statue'); await closeCards(); } }
  else must(cards >= 3, 'three cards were caught with a visitor at the building (' + [...shown].join(', ') + ')');
  // a building no path touches
  const lone = await g.eval(`(function () { var s = BSU.state, B = BSU.buildings, W = BSU.MAP.W, H = BSU.MAP.H, tl = s.tiles, T = BSU.T, f = s.plot.founders;
    for (var r = 6; r < 60; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; var tx = f.tx + dx, ty = f.ty + dy, ok = true;
      for (var y = ty - 2; y <= ty + 3 && ok; y++) for (var x = tx - 2; x <= tx + 3 && ok; x++) { if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) { ok = false; break; } var i = y * W + x; if (tl.owner[i] >= 0 || tl.surface[i] || (tl.type[i] !== T.DRY && tl.type[i] !== T.HIGH)) ok = false; }
      if (!ok) continue; var p = B.place(s, 'sculpt_still', tx, ty, { rot: 0, noTie: true }); if (p && p.ok) { var b = B.get(s, p.id); b.built = 1; return { id: p.id, tx: tx, ty: ty }; } }
    return null; })()`);
  if (lone) {
    await g.tick(5); await g.eval(DAY); await view(2, lone.tx - 2, lone.ty); const c = await card(lone.id); await g.eval(DAY);
    console.log(`  a sculpture with no path: ${J(c.visit)} · here ${J(c.here)}`);
    await shot('s6-9-card-no-path');
    must(/No path touches it, so no students come by/.test(c.visit || '') && !c.here, 'a building no path touches says so, and counts nobody');
    await closeCards();
  }
  return { some: some.length, none, walkers: v.walkers };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// an old save: made on the build before the pass, loaded on this one
// ---------------------------------------------------------------------------------------------------------------------------------------
async function save() {
  console.log('\n(save) a game saved before the pass: two Practice Fields, two upgraded habitats, a road over marsh banks');
  await fresh(); await g.eval(CHARTER);
  if (BEFORE) {
    const made = await g.eval(`(function () {
      var s = BSU.state, B = BSU.buildings, W = BSU.MAP.W, out = {};
      out.pfOpen = (${OPEN_SITE})('practice_field', 6); out.pfHem = (${HEMMED_SITE})('practice_field', 8);
      out.hbOpen = (${OPEN_SITE})('tiger_habitat', 10); out.hbHem = (${HEMMED_SITE})('tiger_habitat', 12);
      B.place(s, 'dorm', out.pfOpen.tx - 8, out.pfOpen.ty + 7, {});
      BSU.headless.fastForwardDays(14); for (var k = 0; k < s.buildings.length; k++) { var b = s.buildings[k]; if (b && b.built < 1 && !b.ruin) b.built = 1; }
      out.up = [B.upgrade(s, out.hbOpen.id).ok, B.upgrade(s, out.hbHem.id).ok];
      BSU.headless.fastForwardDays(10);
      var f = (${SITE})('[dw]{2}m{1,2}B{1,3}m{1,2}[dw]{2}');
      if (f) { var run = []; for (var x = f.x0; x < f.x0 + f.len; x++) run.push(f.y * W + x); var r = B.placeRun(s, 'road', run, {}); out.road = { y: f.y, x0: f.x0, len: f.len, str: f.str, placed: r && r.placed }; }
      BSU.economy.addStudents(s, 1500, 'qa');
      out.rects = []; for (var k2 = 0; k2 < s.buildings.length; k2++) { var b2 = s.buildings[k2]; if (b2) out.rects.push([b2.id, b2.type, b2.tx, b2.ty, b2.w, b2.h, b2.tier | 0]); }
      var h = 0; for (var i = 0; i < s.tiles.owner.length; i++) h = (h * 31 + (s.tiles.owner[i] + 2)) >>> 0; out.ownerHash = h;
      var sh = 0; for (var i2 = 0; i2 < s.tiles.surface.length; i2++) sh = (sh * 31 + s.tiles.surface[i2]) >>> 0; out.surfaceHash = sh;
      out.cash = s.economy.cash; out.day = s.calendar.day;
      out.json = BSU.session.save('manual.4');
      return out; })()`);
    const json = made.json; delete made.json;
    mkdirSync(args.out, { recursive: true }); writeFileSync(SAVE_FILE, J({ manifest: made, json }));
    const dims = (id) => { const r = made.rects.find((q) => q[0] === id); return r ? r[4] + ' x ' + r[5] + (r[6] ? ' tier ' + r[6] : '') : '?'; };
    console.log(`  saved ${(json.length / 1024).toFixed(0)} KB to ${SAVE_FILE.split('/').slice(-3).join('/')}: ${made.rects.length} buildings · Practice Fields ${dims(made.pfOpen.id)} (open) and ${dims(made.pfHem.id)} (hemmed in) · habitats ${dims(made.hbOpen.id)} and ${dims(made.hbHem.id)} (upgrades ${J(made.up)}) · road ${made.road ? made.road.str + ' laid ' + made.road.placed : 'none'}`);
    await closeCards(); await g.clearUi({ panel: true }); await g.eval(DAY);
    await view(2, made.pfHem.tx + 1, made.pfHem.ty + 1.5); await g.eval(DAY); await shot('save-1-practice-field-hemmed');
    await view(2, made.hbHem.tx + 1, made.hbHem.ty + 1.5); await g.eval(DAY); await shot('save-2-habitat-hemmed');
    return made;
  }
  if (!existsSync(SAVE_FILE)) { must(false, 'no save of the old build: run with --index tools/qa/out/index-before.html --tag before first'); console.log('  (no ' + SAVE_FILE + ')'); return null; }
  const doc = JSON.parse(readFileSync(SAVE_FILE, 'utf8')), M = doc.manifest;
  const loaded = await g.eval(`(function () { try { window.localStorage.setItem('bsu.save.manual.4', ${J(doc.json)}); } catch (e) { return { err: String(e) }; }
    var s = BSU.session.load('manual.4'); if (!s) return { err: 'load refused' };
    var h = 0; for (var i = 0; i < s.tiles.owner.length; i++) h = (h * 31 + (s.tiles.owner[i] + 2)) >>> 0;
    var sh = 0; for (var i2 = 0; i2 < s.tiles.surface.length; i2++) sh = (sh * 31 + s.tiles.surface[i2]) >>> 0;
    BSU.progress.unlocked = function () { return true; }; BSU.progress.unlockOk = function () { return true; };
    return { ownerHash: h, surfaceHash: sh, cash: s.economy.cash, day: s.calendar.day, compact: s.buildings.filter(function (b) { return b && BSU.buildings.isCompact(s, b); }).map(function (b) { return b.id; }) }; })()`);
  if (loaded.err) { bad('the old save did not load: ' + loaded.err); return null; }
  await sleep(600); await closeCards(); await g.clearUi({ panel: true });
  const r0 = await rects();
  console.log(`  loaded: ${r0.length} buildings (the save had ${M.rects.length}) · rectangles that differ ${sameRects(M.rects, r0)} · owner map ${loaded.ownerHash === M.ownerHash ? 'identical' : 'DIFFERS'} · surfaces ${loaded.surfaceHash === M.surfaceHash ? 'identical' : 'DIFFER'} · overlapping tiles ${await overlaps()} · cash ${loaded.cash === M.cash ? 'identical' : 'differs'}`);
  must(sameRects(M.rects, r0) === 0 && loaded.ownerHash === M.ownerHash && loaded.surfaceHash === M.surfaceHash && (await overlaps()) === 0, 'loading the old save moves nothing, deletes nothing and overlaps nothing');
  const want = [M.pfOpen.id, M.pfHem.id, M.hbOpen.id, M.hbHem.id].sort((a, b) => a - b);
  console.log(`  on the older, smaller site (drawn at that size): buildings ${J(loaded.compact)} (the two fields and the two habitats are ${J(want)})`);
  must(J(loaded.compact.slice().sort((a, b) => a - b)) === J(want), 'exactly the old fields and the old upgraded habitats are on their old sites');
  await g.eval(DAY); await g.tick(30); await g.eval(DAY);
  const pair = [['practice_field', M.pfOpen, M.pfHem, '6 × 4', 6, 4], ['tiger_habitat', M.hbOpen, M.hbHem, '5 × 5', 5, 5]];
  let n = 1;
  for (const [type, open, hem, size, fw, fh] of pair) {
    // the hemmed-in one: drawn at its old size, the rebuild refused with what is in the way
    await view(2, hem.tx + 1, hem.ty + 1.5); await g.eval(DAY); await shot(`save-${n++}-${type}-hemmed-old-size`);
    await view(2, hem.tx - 1, hem.ty + 1.5); const ch = await card(hem.id); await g.eval(DAY);
    console.log(`  ${type} (hemmed in): ${J(ch.grow)}${ch.growOff ? ' (disabled)' : ''} · ${J(ch.growWhy)} · ${J(ch.growShow)} · outline ${ch.outline} tiles (${ch.outlineBad} in the way)`);
    await shot(`save-${n++}-${type}-hemmed-card`);
    must(ch.growOff && /in the way/.test(ch.growWhy || '') && ch.growShow && ch.outlineBad > 0, `${type}: the rebuild is refused in words, with a Show me`);
    must(ch.scroll <= 0, `${type}: the card does not scroll sideways`);
    const rb = await rects();   // (as the map stands now: the field in the open has been rebuilt by the time the habitat is tried)
    const rf = await g.eval(`(function () { var r = BSU.buildings.grow(BSU.state, ${hem.id}), b = BSU.buildings.get(BSU.state, ${hem.id}); return { ok: r.ok, reason: r.reason, w: b.w, h: b.h }; })()`);
    must(!rf.ok && sameRects(rb, await rects()) === 0 && (await overlaps()) === 0, `${type}: a refused rebuild changes nothing (${rf.reason})`);
    await g.clickEl('#btn-insp-grow-show'); await sleep(700); await g.eval(DAY); await shot(`save-${n++}-${type}-hemmed-show-me`);
    await closeCards();
    // the one in the open: the outline, then the rebuild with the button
    await view(2, open.tx - 1, open.ty + 1.5); const co = await card(open.id); await g.eval(DAY);
    console.log(`  ${type} (in the open): ${J(co.grow)}${co.growOff ? ' (disabled)' : ''} · outline ${co.outline} tiles`);
    await shot(`save-${n++}-${type}-open-card-outline`);
    must(!co.growOff && new RegExp(size).test(co.grow || '') && co.outline === fw * fh && co.outlineBad === 0, `${type}: the card offers the rebuild at ${size} and shows the site`);
    const before = await rects();
    await g.clickEl('#btn-insp-grow'); await sleep(600);
    const after = await rects(), me = after.find((q) => q[0] === open.id);
    console.log(`    rebuilt: ${me[4]} x ${me[5]} at (${me[2]}, ${me[3]}) (was ${open.tx}, ${open.ty}) · other buildings changed ${sameRects(before, after, [open.id])} · overlapping tiles ${await overlaps()}`);
    must(me[4] * me[5] === fw * fh && sameRects(before, after, [open.id]) === 0 && (await overlaps()) === 0 && me[2] <= open.tx && me[3] <= open.ty, `${type}: rebuilt at full size round where it stood, nothing else touched`);
    await closeCards(); await g.clearUi({ panel: true }); await g.eval(DAY); await g.waitBake({ timeoutMs: 60000 });
    await view(2, me[2] + me[4] / 2, me[3] + me[5] / 2); await g.eval(DAY); await shot(`save-${n++}-${type}-open-rebuilt`);
  }
  if (M.road) {
    const rd = await g.eval(`(function () { var s = BSU.state, W = BSU.MAP.W, n = 0, piled = 0; for (var x = ${M.road.x0}; x < ${M.road.x0 + M.road.len}; x++) { var i = ${M.road.y} * W + x; if (s.tiles.surface[i] === BSU.SURF.ROAD) n++; if (BSU.buildings.isPiledRoad(s, i)) piled++; } var r = BSU.agents.routeSync(s, ${M.road.y} * W + ${M.road.x0}, ${M.road.y} * W + ${M.road.x0 + M.road.len - 1}, 'road'); return { n: n, piled: piled, route: r ? r.length : 0 }; })()`);
    console.log(`  the old road [${M.road.str}]: ${rd.n} of ${M.road.len} tiles still road (${rd.piled} now read as pilings) · a vehicle's route across it ${rd.route} tiles`);
    must(rd.n === M.road.placed && rd.route === M.road.len, 'the old road with marsh banks is whole and driveable');
    await view(2, M.road.x0 + M.road.len / 2, M.road.y); await g.eval(DAY); await shot(`save-${n++}-old-road-marsh-banks`);
  }
  return loaded;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
const run = { s6, s16, s2, s13, save };
for (const k of args.only) { if (!run[k]) { console.log('(skipped: no case ' + k + ')'); continue; } try { await run[k](); } catch (e) { bad(k + ' threw: ' + (e && e.message || e)); } }
if (g) { const errs = await g.errorsSince(); if (errs.length) { for (const e of errs.slice(0, 6)) bad('page error: ' + e); } await g.close(); }
console.log(problems ? `\n${problems} PROBLEM(S)` : '\nALL OK');
process.exit(problems ? 1 : 0);
