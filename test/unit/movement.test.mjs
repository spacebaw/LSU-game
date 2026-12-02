// Movement and scale pass (a student's playtest notes S6 "every building should be a point of interest that students walk to, stand at or enter",
// S16 "the Practice Field is too small and its players are half the size of the students", S2 "a road through sunken wet ground, on pilings",
// S13 "the upgraded Tiger Habitat should take more ground and be drawn larger"). Real numbers on seed 42 at 96.
//   1. S6  visits: the behaviour is data on every footprint row; one of every row on a campus and six days → every row gets a visitor, with no
//          agent added; a building no path touches gets nobody and says so; the card's line and its live count
//   2. S16 the field: 6 × 4 with the layout for full-size people, the football layer at a walking student's scale, the build time kept;
//          a building saved at the old size keeps it, is offered a free rebuild, refuses it with what is in the way, and nothing else moves
//   3. S2  a road on pilings: the price between a road and a deck, single tiles and runs, the split label, walkers and vehicles cross it,
//          it closes when the water tops it, and the marsh under it holds exactly the water it held without the road
//   4. S13 a tier with its own footprint: the Grand Habitat's 5 × 5 site in the quote, the outline, the refusal with its blockers,
//          the upgrade taking the ground at once with nothing else moved, the viewers at the viewing side
// Usage: node build.mjs --check && node test/unit/movement.test.mjs   (exit 1 on any failure; about a minute and a half)
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../domstub.mjs';
import { buildEveryRowCampus, countVisits, charterAll, openSite, hemmedSite, rectsOf, overlapCount, asOldSave } from '../../tools/qa/movement_campus.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..');
let failures = 0, passes = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } else { passes++; console.log('ok  :', msg); } };

const { win } = loadGame();
const BSU = win.BSU, U = BSU.ui, B = BSU.buildings, R = BSU.render, A = BSU.agents, SP = BSU.sprites, HY = BSU.hydro, D = BSU.data, P = BSU.params, PB = P.build, PL = P.agents.life;
const SURF = BSU.SURF, T = BSU.T, FLAG = BSU.FLAG, SPR = BSU.SPR, C = D.catalog;
const W = 96, I = (x, y) => y * W + x, xy = (i) => (i % W) + ',' + ((i / W) | 0);
const TPD = P.time.ticksPerDay, CYC = P.time.skyCycleTicks;   // a calendar day is 200 ticks; the students' day (dawn to dawn) is the 300-tick sky cycle
let s = null;
const fresh = (cash = 1e9) => { BSU.session.newGame({ seed: 42, skipTutorial: true, size: 96 }); s = BSU.state; BSU.progress.unlocked = () => true; BSU.progress.unlockOk = () => true; s.economy.cash = cash; U.showTitle(false); return s; };
const finish = (days) => { BSU.headless.fastForwardDays(days); for (const b of s.buildings) if (b && b.built < 1 && !b.ruin) b.built = 1; };
const text = (e) => (e && e.children && e.children.length) ? Array.from(e.children).map(text).join('') : String((e && e.textContent) || '');   // the stub's textContent does not gather its children's
const byId = (e, id) => { if (!e) return null; if (e.id === id) return e; for (const c of Array.from(e.children || [])) { const r = byId(c, id); if (r) return r; } return null; };
const card = (id) => { U.inspect(s, { kind: 'building', id: id }); U.update(s, 600); U.update(s, 600); const root2 = U.el['insp-body']; return { el: (q) => byId(root2, q) || byId(U.el['insp-actions'], q), t: (q) => { const e = byId(root2, q) || byId(U.el['insp-actions'], q); return e ? text(e) : null; } }; };
const click = (e) => e.dispatchEvent({ type: 'click', preventDefault() {}, stopPropagation() {} });
const sameRects = (a, b, except) => { const m = new Map(b.map((r) => [r[0], r])); let diff = 0; for (const r of a) { if (except && except.includes(r[0])) continue; const q = m.get(r[0]); if (!q || q.slice(1, 6).join() !== r.slice(1, 6).join()) diff++; } return diff + (except ? 0 : Math.abs(a.length - b.length)); };
const money = (v) => BSU.formatMoney(v);
const errs0 = BSU.errors ? BSU.errors.size : 0;

// ---------------------------------------------------------------------------------------------------------------------
// 1. S6: every building is somewhere students go
// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 1. S6: visits ---');
{
  fresh();
  const HOWS = ['enter', 'gather', 'look', 'watch', 'shift', 'rest'];
  const foot = D.catalogList.filter((r) => r.kind === 'footprint'), tools = D.catalogList.filter((r) => r.kind !== 'footprint');
  const valid = (r) => { const v = r.visit; return !!v && HOWS.includes(v.how) && typeof v.to === 'string' && v.to.length >= 3 && !/[.!]$/.test(v.to) && /^[a-z]/.test(v.to) && Number.isInteger(v.max) && v.max >= 1 && v.w > 0 && Array.isArray(v.when) && v.when.length === 4 && v.when.every((x) => x > 0); };
  const badRows = foot.filter((r) => !valid(r)).map((r) => r.id);
  ok(foot.length === 74 && badRows.length === 0, `every footprint row (${foot.length}) carries its visit behaviour as data: {how, to, max, w, when[4]}` + (badRows.length ? ': ' + badRows.join(' ') : ''));
  ok(tools.every((r) => !r.visit), `no drag, paint or upgrade row (${tools.length}) has one`);
  const byHow = {}; for (const r of foot) byHow[r.visit.how] = (byHow[r.visit.how] || 0) + 1;
  console.log('      ' + HOWS.map((h) => h + ' ' + (byHow[h] || 0)).join(' · '));
  ok(HOWS.every((h) => byHow[h] > 0), 'all six kinds are used: enter, gather, look, watch, shift, rest');
  ok(PL.placeFull > 0 && PL.placeFairTicks === CYC && PL.plantPlaces === 24 && PL.errandShare > 0 && PL.errandShare <= 0.15 && PL.errandMax > 0 && PL.errandTries >= 1 && Array.isArray(PL.weights.place) && PL.weights.plant === undefined, `params.agents.life: places are fair over a day and a night (${PL.placeFairTicks} ticks), at most ${PL.plantPlaces} planted trees are places, at most ${Math.round(PL.errandShare * 100)} % of students run a morning errand`);
  ok(typeof A.visitInfo === 'function' && typeof A.visitorsAt === 'function', 'API: agents.visitInfo / visitorsAt');

  // one of every row, 5,000 students, six days and nights (6 × 300 ticks)
  const camp = buildEveryRowCampus(BSU, { students: 5000 });
  const budget = Math.min(P.agents.cap, P.agents.base + Math.floor(s.economy.students / P.agents.perStudents));
  const live = () => s.agents.filter((a) => a && a.state !== 'GONE').length;
  const n0 = live();
  ok(Object.keys(camp.refused).length === 0 && camp.rows.length === 74 && camp.rows.every((id) => camp.linked[id]), `the every-row campus: ${Object.keys(camp.placed).length} of ${camp.rows.length} rows placed, each with a path at its edge` + (Object.keys(camp.refused).length ? ' (refused: ' + JSON.stringify(camp.refused) + ')' : ''));
  const v = countVisits(BSU, 6 * CYC, { plants: camp.plants });
  const none = camp.rows.filter((id) => !v.rows[id] || v.rows[id].enter + v.rows[id].stop === 0);
  console.log(`      six days: ${camp.rows.length - none.length} of ${camp.rows.length} rows visited; on average ${v.agents.toFixed(0)} students on the map, ${v.walkers.toFixed(1)} walking`);
  ok(none.length === 0, `every footprint row gets a visitor within six days (${camp.rows.length - none.length} of ${camp.rows.length}; the build before the pass: 43 of 74)` + (none.length ? ': none at ' + none.join(' ') : ''));
  ok(n0 <= budget && live() <= budget && v.agents <= budget + 0.5, `no agent was added: ${live()} on the map, the budget for ${s.economy.students} students is ${budget}`);
  const fewest = camp.rows.map((id) => [id, v.rows[id].enter + v.rows[id].stop]).sort((a, b) => a[1] - b[1]).slice(0, 5);
  console.log('      the five least visited: ' + fewest.map((q) => q[0] + ' ' + q[1]).join(' · '));
  // the card's words for every placed building
  let badText = [];
  for (const id of camp.rows) { const bid = camp.placed[id]; if (!(bid >= 0)) continue; const vi = A.visitInfo(s, bid); if (!vi || !vi.reachable || !vi.tracked || vi.text !== 'Students come here to ' + C[id].visit.to + '.' || !(vi.here >= 0) || !(vi.coming >= 0) || vi.how !== C[id].visit.how) badText.push(id); }
  ok(badText.length === 0, 'agents.visitInfo of every building on it: "Students come here to …." in the row\'s words, reachable, with a live count' + (badText.length ? ': ' + badText.join(' ') : ''));
  { const lec = camp.placed.lecture_hall, c = card(lec);
    ok(c.t('insp-visit') === 'Students come here to go to class.' && !/\boff\b/.test(c.el('insp-visit').className) && /^Here now\d+ students?( · \d+ on the way)?$/.test(c.t('insp-here')), `the Lecture Hall's card: "${c.t('insp-visit')}" / "${c.t('insp-here')}"`);
    U.closeInspect(); }
  ok((BSU.errors ? BSU.errors.size : 0) === errs0, 'no BSU.error on the every-row campus');

  // a building no path touches: nobody comes, and the card says so; a path to its edge and they do
  fresh(); charterAll(BSU);
  BSU.economy.addStudents(s, 1500, 'qa');
  const dorm = openSite(BSU, 'dorm', 5), hall = openSite(BSU, 'lecture_hall', 5);
  let lone = null;
  { const f = s.plot.founders, conn = B.connectedMask(s);
    search: for (let r = 6; r < 40; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const tx = f.tx + dx, ty = f.ty + dy; let free = true;
      for (let y = ty - 3; y <= ty + 3 && free; y++) for (let x = tx - 3; x <= tx + 3; x++) { const i = I(x, y); if (x < 1 || y < 1 || x >= W - 1 || y >= W - 1 || s.tiles.owner[i] >= 0 || s.tiles.surface[i] || conn[i] || s.tiles.type[i] !== T.DRY) { free = false; break; } }
      if (!free) continue;
      const p = B.place(s, 'sculpt_still', tx, ty, {}); if (p.ok) { lone = { id: p.id, tx, ty }; break search; }
    } }
  finish(8); A.regenerate(s);
  ok(dorm && hall && lone, 'a dorm, a Lecture Hall and a bronze placed three tiles from any path');
  const vi0 = A.visitInfo(s, lone.id);
  ok(vi0 && vi0.reachable === false && vi0.tracked === false && vi0.text === 'No path touches it, so no students come by. Lay a path to its edge and they will come to stop and look at the bronze.', `no path: "${vi0 && vi0.text}"`);
  { const c = card(lone.id); ok(c.t('insp-visit') === vi0.text && /\boff\b/.test(c.el('insp-visit').className) && c.el('insp-here') === null, 'its card shows that line in the warning style, and no "Here now" count'); U.closeInspect(); }
  let seen = 0; for (let k = 0; k < 3 * CYC / 5; k++) { BSU.headless.tick(5); const q = A.visitorsAt(s, lone.id); seen += q.here + q.coming; }
  ok(seen === 0, 'three days on, nobody has come to it or set out for it');
  const lk = B.linkBuilding(s, lone.id), vi1 = A.visitInfo(s, lone.id);
  ok(lk && lk.ok && vi1.reachable && vi1.text === 'Students come here to stop and look at the bronze.', `a path laid to its edge (buildings.linkBuilding): "${vi1.text}"`);
  let came = 0, most = 0; for (let k = 0; k < 4 * CYC / 5; k++) { BSU.headless.tick(5); const q = A.visitorsAt(s, lone.id); came += q.here; if (q.here > most) most = q.here; }
  ok(came > 0 && most <= C.sculpt_still.visit.max, `within four days students stand at it (at most ${most} at once; the row allows ${C.sculpt_still.visit.max})`);
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. S16: the Practice Field, the people on it, and a field saved at the old size
// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 2. S16: the field ---');
{
  fresh(); charterAll(BSU);
  const row = C.practice_field, g64 = SP.practiceGeom(6, 4), g43 = SP.practiceGeom(4, 3);
  ok(row.w === 6 && row.h === 4 && row.compact && row.compact.w === 4 && row.compact.h === 3 && row.buildDays === 3, 'the Practice Field row is 6 × 4 (it was 4 × 3, kept as row.compact); it still builds in 3 days');
  ok(D.catalogList.filter((r) => r.compact).map((r) => r.id).join() === 'practice_field', 'no other row changed its footprint');
  const len = (g) => g.x1 - g.x0, wid = (g) => g.y1 - g.y0;
  ok(g64.big && !g43.big && len(g64) >= 4.5 && wid(g64) >= 2.6 && len(g43) < 3 && g64.rows.length === 3 && g43.rows.length === 1, `the playing rectangle is ${len(g64).toFixed(1)} × ${wid(g64).toFixed(2)} tiles (it was ${len(g43).toFixed(1)} × ${wid(g43).toFixed(1)}), with three rows for full-size fans on the Bayou Field stand`);
  { const b1 = SP.buildingBox(row, 0, 1, 0), b0 = SP.buildingBox(row, SPR.COMPACT, 1, 0);
    ok(b1.w === 324 && b1.h === 184 && b0.w === 228 && b0.h === 136, `the sprite is ${b1.w} × ${b1.h} px (the old-size field, variant SPR.COMPACT: ${b0.w} × ${b0.h})`); }
  ok(R.fbInfo().scale === 1, 'render.fbInfo().scale is 1: players, officials, the sideline, the band and the fans are drawn at a walking student\'s scale (they were at 0.5)');
  { const st = SP.get('agent', SP.agentLook ? SP.agentLook(0) : 0, 0, 1), pl = SP.get('fbplayer:run', 0, 0, 1);
    ok(st && pl && pl.sh / st.sh >= 0.8 && pl.sh / st.sh <= 1.5, `at the same zoom a player's sprite cell is ${pl && pl.sh} px tall, a student's ${st && st.sh} px`); }

  // two fields, then both turned into what an older save holds (4 × 3); the hemmed one gets its freed strip paved, as it was when it was built
  const open = openSite(BSU, 'practice_field', 6), hem = hemmedSite(BSU, 'practice_field', 8);
  finish(8);
  ok(open && hem && B.get(s, open.id).w === 6 && !B.isCompact(s, open.id), 'two new Practice Fields are 6 × 4, and not compact');
  asOldSave(BSU, open.id, 4, 3); const hb = asOldSave(BSU, hem.id, 4, 3);
  { const run = []; for (let y = hb.ty - 1; y < hb.ty + hb.h; y++) run.push(I(hb.tx - 1, y)); for (let x = hb.tx; x < hb.tx + hb.w; x++) run.push(I(x, hb.ty - 1)); B.placeRun(s, 'path', run, { ignoreCash: true, noTie: true }); }
  const json = BSU.session.save('manual.3'), r0 = rectsOf(BSU);
  ok(json.length > 1000 && r0.filter((q) => q[1] === 'practice_field').every((q) => q[4] === 4 && q[5] === 3), 'saved with both fields on their 4 × 3 sites');
  s = BSU.session.load('manual.3'); BSU.progress.unlocked = () => true; BSU.progress.unlockOk = () => true;
  ok(s && sameRects(r0, rectsOf(BSU)) === 0 && overlapCount(BSU) === 0, 'loaded: every building where it was and the size it was; the owner map is sound');
  const bo = B.get(s, open.id), bh = B.get(s, hem.id);
  ok(B.isCompact(s, open.id) && B.isCompact(s, bh) && !B.isCompact(s, bh.id + 1), 'buildings.isCompact: both fields (and not the Lecture Hall)');
  { const lay = R.fieldQuad(bo); ok(lay.fw === 4 && lay.fh === 3 && lay.x0 === 0.6 && lay.y0 === 0.3 && !lay.big, 'the old-size field keeps the layout it was painted with (render.fieldQuad: 0.6 / 0.3 in)'); }
  // the open one: a free rebuild on the larger site, shown first
  const q1 = B.growQuote(s, open.id);
  ok(q1.ok && q1.compact && q1.w === 6 && q1.h === 4 && q1.tiles.length === 24 && q1.add.length === 12 && q1.blockers.length === 0 && q1.show === null && q1.cost === 0, `growQuote (open ground): ok, a 6 × 4 site of 24 tiles, 12 of them new, free`);
  ok([I(bo.tx, bo.ty), I(bo.tx + 3, bo.ty + 2)].every((i) => q1.tiles.includes(i)), 'the new site contains the field as it stands');
  { const c = card(open.id), gb = c.el('btn-insp-grow');
    ok(gb && !gb.disabled && /^Rebuild at full size · 6 × 4 · free$/.test(text(gb)) && c.el('insp-grow-why') === null && c.el('btn-insp-grow-show') === null, `its card: "${gb && text(gb)}"`);
    ok(R.siteSpec && R.siteSpec.tiles.length === 24 && R.siteSpec.bad.length === 0, 'the 6 × 4 site is outlined on the map while the card is open (24 tiles, none in the way)');
    const cash0 = s.economy.cash, before = rectsOf(BSU); click(gb);
    const after = rectsOf(BSU), nb = B.get(s, open.id);
    ok(nb.w === 6 && nb.h === 4 && !B.isCompact(s, nb) && s.economy.cash === cash0 && sameRects(before, after, [open.id]) === 0 && overlapCount(BSU) === 0, 'one click on the button: the field is 6 × 4, nothing was charged, nothing else moved, nothing overlaps');
    ok(q1.tiles.every((i) => s.tiles.owner[i] === open.id) && B.growQuote(s, open.id).reason === 'Already at full size', 'it stands on exactly the quoted site; a second rebuild: "Already at full size"');
    U.closeInspect(); }
  // the hemmed one: refused with what is in the way, Show me, and nothing changes
  const q2 = B.growQuote(s, hem.id);
  ok(!q2.ok && q2.compact && /^Needs clear ground for its 6 × 4 site \((a path|Lecture Hall).* on \d+ tiles? in the way\)$/.test(q2.reason) && q2.blockers.length > 0 && q2.show && q2.blockers.some((k) => k.tx === q2.show.tx && k.ty === q2.show.ty), `growQuote (hemmed in): "${q2.reason}"`);
  ok(q2.blockers.every((k) => s.tiles.surface[k.i] === SURF.PATH || s.tiles.owner[k.i] >= 0), 'every blocker is a real thing on the map (a path tile or another building\'s tile)');
  { const before = rectsOf(BSU), own0 = Array.from(s.tiles.owner), surf0 = Array.from(s.tiles.surface), r = B.grow(s, hem.id);
    ok(!r.ok && r.reason === q2.reason && sameRects(before, rectsOf(BSU)) === 0 && own0.every((o, i) => s.tiles.owner[i] === o) && surf0.every((o, i) => s.tiles.surface[i] === o), 'buildings.grow refuses with the same words; no tile changed owner or surface');
    const c = card(hem.id), gb = c.el('btn-insp-grow'), sb = c.el('btn-insp-grow-show');
    ok(gb && gb.disabled && c.t('insp-grow-why') === q2.reason && sb && text(sb) === 'Show me what is in the way', `its card: the button is disabled, "${c.t('insp-grow-why')}", and a "Show me what is in the way"`);
    ok(R.siteSpec && R.siteSpec.bad.length === q2.blockers.length && R.siteSpec.tiles.length + R.siteSpec.bad.length === 24, `the site is outlined with the ${q2.blockers.length} tiles in the way in red`);
    const cam0 = [s.ui.camera.tx, s.ui.camera.ty]; U.update(s, 600);
    ok(s.ui.camera.tx === cam0[0] && s.ui.camera.ty === cam0[1], 'opening the card does not move the view');
    click(sb); ok(R.flashes.length > 0 && R.flashes[R.flashes.length - 1].tiles.length === q2.blockers.length, 'Show me (the player\'s click) lights the tiles in the way');
    U.closeInspect(); }
  // an old-size field still upgrades where it stands (the Stadium asks for a Bayou Field: an older campus must not be stuck behind a hall)
  { const uq = B.upgradeQuote(s, hem.id);
    ok(uq.ok && uq.site === null && uq.blockers.length === 0 && uq.next && uq.next.name === 'Bayou Field' && uq.next.w === undefined, 'upgradeQuote of the hemmed-in old-size field: Bayou Field is offered on the site it has (no larger site asked for: the tier has no footprint of its own)');
    const before = rectsOf(BSU), r = B.upgrade(s, hem.id); for (let k = 0; k < 20 && B.get(s, hem.id).tier === 0; k++) BSU.headless.fastForwardDays(1);
    const b2 = B.get(s, hem.id), lay = R.fieldQuad(b2);
    ok(r.ok && b2.tier === 1 && b2.w === 4 && b2.h === 3 && B.isCompact(s, b2) && sameRects(before, rectsOf(BSU)) === 0 && !lay.big && SP.fieldLayout('practice_field', 1, 4, 3).stands.length === 1, 'upgraded: a Bayou Field on its 4 × 3 site, drawn with the stand it had before the pass; still offered the rebuild; nothing moved');
    ok(!B.growQuote(s, hem.id).ok && B.growQuote(s, hem.id).w === 6, 'the rebuild is still refused while the ground is taken'); }
  // clear what is in the way and it is offered
  for (const k of q2.blockers) if (s.tiles.surface[k.i] === SURF.PATH) B.remove(s, { tile: k.i }, 'demolish');
  { const q3 = B.growQuote(s, hem.id); ok(q3.ok || q3.blockers.every((k) => s.tiles.owner[k.i] >= 0), 'with the path taken up the rebuild is offered (or only the Lecture Hall is left in the way): ' + (q3.ok ? 'ok' : q3.reason)); }
  // a save of the build before the pass, when the scene has made one (tools/qa/movement_scene.mjs --index tools/qa/out/index-before.html --tag before)
  const SAVE = join(root, 'tools', 'qa', 'out', 'movement-save-before.json');
  if (existsSync(SAVE)) {
    const doc = JSON.parse(readFileSync(SAVE, 'utf8')), M = doc.manifest;
    win.localStorage.setItem('bsu.save.manual.4', doc.json);
    s = BSU.session.load('manual.4'); BSU.progress.unlocked = () => true; BSU.progress.unlockOk = () => true;
    const rr = rectsOf(BSU);
    ok(s && sameRects(M.rects, rr) === 0 && overlapCount(BSU) === 0 && s.economy.cash === M.cash, `a real save of the build before the pass loads: ${rr.length} buildings where they were and the size they were (two 4 × 3 fields, two Grand Habitats on 3 × 3)`);
    ok([M.pfOpen.id, M.pfHem.id, M.hbOpen.id, M.hbHem.id].every((id) => B.isCompact(s, id)) && B.growQuote(s, M.pfOpen.id).ok && !B.growQuote(s, M.pfHem.id).ok && B.growQuote(s, M.hbOpen.id).w === 5, 'all four are compact: the open ones are offered the rebuild, the hemmed field is refused');
    if (M.road) { const run = []; for (let x = M.road.x0; x < M.road.x0 + M.road.len; x++) run.push(I(x, M.road.y)); const piled = run.filter((i) => B.isPiledRoad(s, i)).length, m = (M.road.str.match(/m/g) || []).length;
      ok(run.every((i) => s.tiles.surface[i] === SURF.ROAD) && piled === m && run.every((i) => s.tiles.walk[i] > 0), `its road over the marsh banks (${M.road.str}) is still there and walkable; the ${m} bank tiles now read as pilings`); }
  } else console.log('      (no tools/qa/out/movement-save-before.json: the real old-save check runs in the scene; skipped here)');
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. S2: a road on pilings through the marsh
// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 3. S2: pilings ---');
{
  fresh(); charterAll(BSU);
  const ROAD = C.road.cost, DECK = ROAD * PB.bridgeCostMult, PILE = PB.pileRoadCost;
  ok(PILE === 22000 && PILE > ROAD && PILE < DECK && PILE < C.road_bridge.cost && PB.bridgeBankMax === undefined && PB.roadBridgeBankMax === undefined, `params.build.pileRoadCost ${money(PILE)} a tile: between a Campus Road tile (${money(ROAD)}) and a deck tile (${money(DECK)}; the Road Bridge ${money(C.road_bridge.cost)}); the bank caps are gone`);
  ok(typeof B.isPiledRoad === 'function', 'API: buildings.isPiledRoad');
  // a strip dry, marsh × n, dry on the generated map (no water in it), found by the tiles and asked of runQuote
  const tl = s.tiles, wetF = FLAG.BAYOU | FLAG.OPEN_WATER | FLAG.CANAL;
  const kind = (i) => (tl.owner[i] >= 0 || tl.surface[i] || tl.crest[i] > 0 || (tl.flags[i] & (wetF | FLAG.PRESERVE | FLAG.MOUND))) ? 'x' : (tl.type[i] === T.MARSH && !(tl.flags[i] & FLAG.DRAINED)) ? 'm' : (tl.type[i] === T.DRY || tl.type[i] === T.HIGH || tl.type[i] === T.WET || tl.type[i] === T.DRAINED) ? 'd' : 'x';
  let site = null;
  for (let y = 4; y < W - 4 && !site; y++) { let str = ''; for (let x = 0; x < W; x++) str += kind(I(x, y)); const m = /dd(m{2,5})dd/.exec(str); if (m) { const x0 = m.index, run = []; for (let x = x0; x < x0 + m[0].length; x++) run.push(I(x, y)); const q = B.runQuote(s, 'road', run, { noTie: true }); if (q && q.refused === 0 && q.piled === m[1].length && q.bridge === 0) site = { y, x0, run, n: m[1].length, str: m[0] }; } }
  ok(!!site, 'a strip of marsh between dry ground on the map: ' + (site ? `${site.str} at (${site.x0}, ${site.y})` : 'none'));
  if (site) {
    const marsh = site.run.slice(2, 2 + site.n), dryT = [site.run[0], site.run[1], site.run[site.run.length - 2], site.run[site.run.length - 1]], mid = marsh[site.n >> 1];
    const c1 = B.canPlace(s, 'road', mid % W, (mid / W) | 0, { ignoreCash: true });
    ok(c1.ok && c1.piled === true && c1.cost === PILE && !B.canPlace(s, 'road', dryT[0] % W, (dryT[0] / W) | 0, { ignoreCash: true }).piled, `one click on a marsh tile: laid on pilings for ${money(c1.cost)} (it was refused: "Use a Boardwalk or a bridge, or raise the ground with Fill Land")`);
    const q = B.runQuote(s, 'road', site.run, { noTie: true });
    ok(q.refused === 0 && q.placed === site.run.length && q.piled === site.n && q.bridge === 0 && q.cost === 4 * ROAD + site.n * PILE, `the run: 4 tiles of road and ${site.n} on pilings, ${money(q.cost)}`);
    // hydrology: the same rain on the same marsh, with the road laid only on the dry ground either side (the control: ordinary road is paving, and sheds
    // its rain) and with the whole run laid (the marsh tiles on pilings). The pilings must add nothing. The strip's plants are cleared first in both:
    // a road takes the trees on its tiles, as every build does, and a cypress slows the water (that is the trees' effect, not the pilings')
    const bare = () => { for (let k = s.veg.length - 1; k >= 0; k--) { const v = s.veg[k]; if (v && site.run.includes(I(v.tx, v.ty))) BSU.terrain.removeVeg(s, v.tx, v.ty); } };
    bare();
    const rainRun = () => { HY.forceRain(s, { cx: site.x0 + 3, cy: site.y, inches: 4, radius: 8, steps: 40 }); const out = []; for (let k = 0; k < 6; k++) { BSU.headless.tick(20); out.push(Array.from(s.tiles.depth)); } return out; };
    const sum = (d, tiles) => tiles.reduce((a, i) => a + d[i], 0);
    B.placeRun(s, 'road', dryT.slice(0, 2), { ignoreCash: true, noTie: true }); B.placeRun(s, 'road', dryT.slice(2), { ignoreCash: true, noTie: true });
    const ctl = rainRun();
    fresh(); charterAll(BSU); bare();
    const cash0 = s.economy.cash, pr = B.placeRun(s, 'road', site.run, { noTie: true });
    ok(pr.ok && pr.placed === site.run.length && cash0 - s.economy.cash === q.cost && site.run.every((i) => s.tiles.surface[i] === SURF.ROAD) && marsh.every((i) => B.isPiledRoad(s, i)) && dryT.every((i) => !B.isPiledRoad(s, i)), 'laid for exactly the quote; isPiledRoad on the marsh tiles only');
    ok(marsh.every((i) => s.tiles.type[i] === T.MARSH && !(s.tiles.flags[i] & FLAG.DRAINED) && s.tiles.owner[i] < 0), 'the ground under it is still marsh: not drained, not filled, not owned');
    { const lab = B.runQuote(s, 'road', site.run, { noTie: true }); ok(lab.placed === 0 && lab.same && lab.same.length === site.run.length, 'dragging the same run again lays nothing ("already a road")'); }
    const piled = rainRun();
    let worst = 0, k0 = -1; for (let k = 0; k < ctl.length; k++) for (let i = 0; i < ctl[k].length; i++) { const d = Math.abs(ctl[k][i] - piled[k][i]); if (d > worst) { worst = d; k0 = k; } }
    console.log(`      4 in of rain over the strip, six samples 20 ticks apart: water on the ${site.n} marsh tiles ${ctl.map((d) => sum(d, marsh).toFixed(2)).join(' ')} ft with the dry ends alone, ${piled.map((d) => sum(d, marsh).toFixed(2)).join(' ')} ft with the pilings between them; largest difference on any tile of the map ${worst.toExponential(1)} ft`);
    ok(sum(ctl[0], marsh) > 0.05 && worst < 1e-6, 'hydrology neutral: with the marsh tiles on pilings every tile of the map holds the water it held without them, at every sample (the marsh under the deck soaks and drains as before)');
    // the same strip paved (a Boardwalk is paving to the water model): the measure can tell the difference
    fresh(); charterAll(BSU); bare(); B.placeRun(s, 'road', dryT.slice(0, 2), { ignoreCash: true, noTie: true }); B.placeRun(s, 'road', dryT.slice(2), { ignoreCash: true, noTie: true }); B.placeRun(s, 'boardwalk', marsh, { ignoreCash: true, noTie: true });
    if (marsh.every((i) => s.tiles.surface[i] === SURF.BOARDWALK)) { const bw = rainRun(); let dmax = 0; for (let k = 0; k < ctl.length; k++) for (const i of marsh) dmax = Math.max(dmax, Math.abs(ctl[k][i] - bw[k][i])); ok(dmax > 1e-4, `(the control: a Boardwalk on the same tiles does change the water, by up to ${dmax.toFixed(3)} ft a tile)`); }
    // traversal, flooding, the art's deck, the refund
    fresh(); charterAll(BSU); B.placeRun(s, 'road', site.run, { noTie: true });
    const a = site.run[0], z = site.run[site.run.length - 1], rv = A.routeSync(s, a, z, 'road'), rw = A.routeSync(s, a, z, 'walk');
    ok(rv && rv.length === site.run.length && rw && rw.length === site.run.length && site.run.every((i) => s.tiles.walk[i] === P.agents.walkClass.path), `a vehicle and a walker both route straight across it (${rv && rv.length} tiles; every tile is walk class "path": nobody wades)`);
    { const cv = R.curves.build(s); ok(marsh.every((i) => Number.isFinite(cv.deck[i]) && cv.deck[i] > s.tiles.elev[i] + 1) && dryT.every((i) => Number.isNaN(cv.deck[i])), `drawn as a deck on pilings: ${(cv.deck[mid] - s.tiles.elev[mid]).toFixed(1)} ft over the marsh (the dry tiles are road on the ground)`); }
    { const TH = P.hydro.thresholds, d0 = s.tiles.depth[mid], set = (d) => { s.tiles.depth[mid] = d; BSU.terrain.rewalk(s, mid); return s.tiles.walk[mid]; }, deckUp = P.render.deckFt.road - s.tiles.elev[mid];
      const w1 = set(1), wTop = set(deckUp + 1.5), wBack = set(d0);
      ok(TH.impassable < 1 && w1 === P.agents.walkClass.path && wTop === 0 && wBack === P.agents.walkClass.path, `a foot of water in the marsh leaves the deck open (a road on the ground is shut at ${TH.impassable} ft); water over the deck (${deckUp.toFixed(1)} ft up) closes it; it reopens`); }
    { const rm = B.remove(s, { tile: mid }, 'demolish'), rd = B.remove(s, { tile: dryT[0] }, 'demolish');
      ok(rm.ok && rd.ok && rm.refund > rd.refund && Math.abs(rm.refund / PILE - rd.refund / ROAD) < 1e-9 && s.tiles.surface[mid] === SURF.NONE && s.tiles.type[mid] === T.MARSH, `demolished: the piling tile refunds ${money(rm.refund)}, the road tile ${money(rd.refund)} (the same share of what each cost); the marsh is as it was`); }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. S13: the Grand Habitat's own, larger footprint
// ---------------------------------------------------------------------------------------------------------------------
console.log('--- 4. S13: the tier footprint ---');
{
  fresh(); charterAll(BSU);
  const row = C.tiger_habitat, t1 = row.tiers[0];
  const d0 = B.tierDims('tiger_habitat', 0), d1 = B.tierDims('tiger_habitat', 1);
  ok(row.w === 3 && row.h === 3 && t1.w === 5 && t1.h === 5 && d0.w === 3 && d0.h === 3 && d1.w === 5 && d1.h === 5, `buildings.tierDims: ${row.name} 3 × 3 → ${t1.name} 5 × 5 (the tier carries its own w, h)`);
  ok(D.catalogList.filter((r) => (r.tiers || []).some((t) => t.w || t.h)).map((r) => r.id).join() === 'tiger_habitat' && B.tierDims('stadium', 2).w === C.stadium.w && B.tierDims('dorm', 0).w === C.dorm.w, 'the mechanism is general and only the habitat uses it: every other tier keeps its row\'s footprint');
  { const b0 = SP.buildingBox(row, 0, 1, 0), b1 = SP.buildingBox(row, 1 << SPR.TIER_SHIFT, 1, 0), bc = SP.buildingBox(row, ((1 << SPR.TIER_SHIFT) | SPR.COMPACT) >>> 0, 1, 0);
    ok(b1.w > b0.w * 1.5 && b1.h > b0.h * 1.5 && bc.w === b0.w && SP.habitatScale(5, 5) > 1.6 && SP.habitatScale(3, 3) === 1, `the sprite grows with it: ${b0.w} × ${b0.h} → ${b1.w} × ${b1.h} px (a Grand Habitat saved on 3 × 3 keeps ${bc.w} × ${bc.h})`); }
  const a = openSite(BSU, 'tiger_habitat', 6), h = hemmedSite(BSU, 'tiger_habitat', 8);
  B.place(s, 'dorm', a.tx - 9, a.ty + 6, {}); B.place(s, 'lecture_hall', a.tx + 8, a.ty - 7, {});
  finish(14); BSU.economy.addStudents(s, 3000, 'qa'); A.regenerate(s);
  ok(a && h, 'two habitats: one in the open, one with a Lecture Hall behind it and a path along its front');
  // the quote and the outline before paying
  const q = B.upgradeQuote(s, a.id), ba = B.get(s, a.id);
  ok(q.ok && q.next && q.next.w === 5 && q.next.h === 5 && q.site && q.site.ok && q.site.w === 5 && q.site.h === 5 && q.site.tiles.length === 25 && q.site.add.length === 16 && q.blockers.length === 0 && q.show === null, `upgradeQuote (open ground): ok, next ${q.next && q.next.name} on a 5 × 5 site (25 tiles, 16 of them new)`);
  ok(BSU.footprintTiles(ba.tx, ba.ty, 3, 3).every((i) => q.site.tiles.includes(i)) && q.site.add.every((i) => s.tiles.owner[i] < 0), 'the site contains the habitat as it stands; the new tiles are free ground');
  { const c = card(a.id), ub = c.el('btn-insp-upgrade');
    ok(ub && !ub.disabled && /^Upgrade to Roux's Grand Habitat · \$2\.4M$/.test(text(ub)) && /a larger 5 × 5 site \(shown on the map\)/.test(c.t('insp-upgrade') || ''), `its card: "${ub && text(ub)}", "a larger 5 × 5 site (shown on the map)"`);
    ok(R.siteSpec && R.siteSpec.tiles.length === 25 && R.siteSpec.bad.length === 0, 'render.siteSpec: the 25 tiles are outlined on the map before anything is paid');
    R.siteOutline(null); ok(R.siteSpec === null, 'render.siteOutline(null) clears it');
    U.closeInspect(); }
  // hemmed in: refused, with the blockers
  const qh = B.upgradeQuote(s, h.id);
  ok(!qh.ok && /^Needs clear ground for its 5 × 5 site \(.* on \d+ tiles in the way\)$/.test(qh.reason) && qh.site && !qh.site.ok && qh.blockers.length > 0 && qh.show && qh.blockers.some((k) => k.tx === qh.show.tx && k.ty === qh.show.ty), `upgradeQuote (hemmed in): "${qh.reason}"`);
  ok(qh.blockers.every((k) => typeof k.what === 'string' && k.what.length > 0 && (s.tiles.surface[k.i] !== SURF.NONE || s.tiles.owner[k.i] >= 0)), 'every blocker names a real thing on its tile: ' + [...new Set(qh.blockers.map((k) => k.what))].join(', '));
  { const before = rectsOf(BSU), cash0 = s.economy.cash, r = B.upgrade(s, h.id), bh = B.get(s, h.id);
    ok(!r.ok && r.reason === qh.reason && s.economy.cash === cash0 && bh.w === 3 && bh.h === 3 && bh.tier === 0 && bh.upgradeDoneDay < 0 && sameRects(before, rectsOf(BSU)) === 0, 'buildings.upgrade refuses with the same words: nothing charged, nothing changed');
    const c = card(h.id), ub = c.el('btn-insp-upgrade'), sb = c.el('btn-insp-up-show');
    ok(ub && ub.disabled && /in the way/.test(c.t('insp-up-why') || '') && sb && text(sb) === 'Show me what is in the way', `its card: the button is disabled, "${c.t('insp-up-why')}", and a "Show me what is in the way"`);
    ok(R.siteSpec && R.siteSpec.bad.length === qh.blockers.length && R.siteSpec.bad.length + R.siteSpec.tiles.length === 25, `the outline shows the ${qh.blockers.length} tiles in the way in red`);
    click(sb); ok(R.flashes.length > 0, 'Show me lights them');
    U.closeInspect(); }
  // the upgrade takes the ground at once
  { const before = rectsOf(BSU), cash0 = s.economy.cash, day0 = s.calendar.day, r = B.upgrade(s, a.id), b = B.get(s, a.id);
    ok(r.ok && cash0 - s.economy.cash === t1.cost && b.w === 5 && b.h === 5 && b.tier === 0 && B.sizeTier(b) === 1 && b.upgradeDoneDay === day0 + t1.buildDays, `paid ${money(t1.cost)}: the habitat stands on its 5 × 5 site from the first day (sizeTier 1 while tier is still 0), done in ${t1.buildDays} days`);
    ok(q.site.tiles.every((i) => s.tiles.owner[i] === a.id) && sameRects(before, rectsOf(BSU), [a.id]) === 0 && overlapCount(BSU) === 0, 'it owns exactly the quoted site; no other building moved; nothing overlaps');
    ok(B.canPlace(s, 'sculpt_still', q.site.add[0] % W, (q.site.add[0] / W) | 0, { ignoreCash: true }).ok === false, 'nothing can be built on the new ground while it builds');
    const vi = A.visitInfo(s, a.id); ok(vi && A.visitorsAt(s, a.id).here === 0, 'no viewers stand in it while it is rebuilt');
    for (let k = 0; k < 20 && B.get(s, a.id).tier === 0; k++) BSU.headless.fastForwardDays(1);   // (a calendar day can stretch over a set piece)
    const b2 = B.get(s, a.id); ok(b2.tier === 1 && b2.w === 5 && b2.upgradeDoneDay < 0 && !B.isCompact(s, b2) && B.upgradeQuote(s, a.id).reason === 'Top tier', 'after its build days it is the Grand Habitat (tier 1), at full size, at the top tier'); }
  // the viewers, at the viewing side
  { A.regenerate(s); const b = B.get(s, a.id); let most = 0, bad = 0, n = 0;
    // (the plaza and its deck face the path: the SE edge (+x) when a path lies along it, else the SW edge (+y), as render draws it)
    let frontLeft = true; for (let y = b.ty; y < b.ty + b.h; y++) { const q = s.tiles.surface[I(b.tx + b.w, y)]; if (q >= 1 && q <= 3) frontLeft = false; }
    for (let k = 0; k < 2 * CYC / 5; k++) { BSU.headless.tick(5); let here = 0; for (const ag of s.agents) if (ag && ag.view === b.id && ag.state !== 'WALK' && !ag.inside) { here++; n++; const lx = ag.tx - b.tx, ly = ag.ty - b.ty, along = frontLeft ? ly : lx; if (along < b.w - 1.6) bad++; } if (here > most) most = here; }
    ok(most >= 3 && bad === 0, `two days and nights: up to ${most} students watch at once, all ${n} sightings on the viewing deck or the path in front of it (never in the enclosure)`);
    const vi = A.visitInfo(s, a.id); ok(vi.text === 'Students come here to watch Roux through the glass.' && vi.max > C.tiger_habitat.visit.max, `the card: "${vi.text}"; the larger deck holds ${vi.max} (the 3 × 3 exhibit ${C.tiger_habitat.visit.max})`); }
  // a Grand Habitat saved on its old 3 × 3 site
  { fresh(); charterAll(BSU); const o = openSite(BSU, 'tiger_habitat', 6); finish(6); asOldSave(BSU, o.id, 3, 3, 1);
    BSU.session.save('manual.2'); s = BSU.session.load('manual.2'); BSU.progress.unlocked = () => true; BSU.progress.unlockOk = () => true;
    const b = B.get(s, o.id), gq = B.growQuote(s, o.id);
    ok(b.tier === 1 && b.w === 3 && b.h === 3 && B.isCompact(s, b) && gq.ok && gq.w === 5 && gq.h === 5 && gq.cost === 0, 'a Grand Habitat from an older save stays on its 3 × 3 site, is drawn at that size, and is offered the free rebuild on 5 × 5');
    const r = B.grow(s, o.id); ok(r.ok && b.w === 5 && b.h === 5 && b.tier === 1 && overlapCount(BSU) === 0, 'rebuilt: 5 × 5, still tier 1'); }
}

ok((BSU.errors ? BSU.errors.size : 0) === errs0, 'no BSU.error raised (' + ((BSU.errors ? BSU.errors.size : 0) - errs0) + ')' + ((BSU.errors && BSU.errors.size !== errs0) ? ': ' + [...BSU.errors.keys()].slice(errs0).join(' | ') : ''));
console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
