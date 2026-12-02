// Quick wins pass (Step A of the second student's notes): colleges visible from the start with lock lines (S1), Fill Land findable (S4), six sculptures (S5),
// the owned-count badge (S14), the red Alerts bell (S8), the Spanish-style Union / Dining Hall tiers (S3), the menu editor's explanation, cost line and appeal
// thermometer (S12), and the coloured panel headers (S7a). Runs on the real built game in the Node DOM stub.
// Usage: node build.mjs --check && node test/unit/quickwins.test.mjs   (exit 1 on any failure)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../domstub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let failures = 0, passes = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error('FAIL:', msg); } else { passes++; console.log('ok  :', msg); } };
const eq = (a, b, msg) => ok(a === b, `${msg} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

const { win } = loadGame();
const BSU = win.BSU, U = BSU.ui, D = BSU.data, C = D.catalog, B = BSU.buildings, H = BSU.headless;
const fresh = () => { BSU.session.newGame({ seed: 42, skipTutorial: true, size: 64 }); const s = BSU.state; U.update(s, 50); U.update(s, 50); return s; };
const settle = (s, days) => { H.fastForwardDays(days || 5); for (const b of B.list(s)) if (b.built < 1 && !b.ruin) b.built = 1; };
const placeAt = (id) => { const sp = H.findSpot(id); if (!sp) return null; const r = B.place(BSU.state, id, sp.x, sp.y, { rot: sp.rot || 0 }); return r && r.ok ? B.get(BSU.state, r.id) : null; };
const texts = (el) => String(el.textContent || '') + (el.children || []).map(texts).join('');
const flat = (el) => [el].concat((el.children || []).flatMap(flat));
const find = (el, cls) => flat(el).filter((x) => String(x.className || '').split(/\s+/).indexOf(cls) >= 0);

// --- 1. S1: colleges visible from a brand-new game ---------------------------------------------------------------------------------
{
  const s = fresh();
  U.openPalette(true); s.ui.paletteTab = 'colleges'; U.refreshPalette(s); U.update(s, 50);
  const tabs = Object.keys(U.el.tabEls);
  ok(tabs.includes('colleges') && tabs.includes('arts'), 'a new game: the compact bar lists Colleges and Arts & Venues (' + tabs.join(' ') + ')');
  const ids = D.tabs.find((t) => t.id === 'colleges').rows;
  ok(ids.length === 15 && ids.every((id) => U.el.itemEls[id] && U.el.itemEls[id].classList.contains('locked') && U.el.itemEls[id].getAttribute('aria-disabled') === 'true'), 'all 15 compact Colleges cards are greyed on a new game');
  const why = (id) => texts(find(U.el.itemEls[id], 'why')[0]);
  eq(why('art_college'), 'Unlocks at 1,200 students', 'a student lock reads "Unlocks at 1,200 students"');
  eq(why('honors_college'), 'Unlocks at 2,500 students and prestige 35', 'a student + prestige lock reads "Unlocks at 2,500 students and prestige 35"');
  ok(ids.every((id) => /^Unlocks at [\d,]+ students( and prestige \d+)?$/.test(why(id))), 'every College lock line reads "Unlocks at N students (and prestige P)"');
  s.ui.paletteTab = 'arts'; U.refreshPalette(s); U.update(s, 50);
  eq(why('nat_museum'), 'Unlocks when the College of Science is built', 'a venue lock reads "Unlocks when the College of Science is built"');
  ok(D.tabs.find((t) => t.id === 'arts').rows.every((id) => /^Unlocks when the .+ is built$/.test(why(id))), 'every Arts & Venues card names the building that unlocks it');
  U.openBuildMenu(s, {}); s.ui.paletteTab = 'colleges'; U.update(s, 50); U.openBuildMenu(s, { tab: 'colleges' }); U.update(s, 50);
  ok(Object.keys(U.el.bmCats).includes('colleges') && Object.keys(U.el.bmCats).includes('arts'), 'a new game: the full sheet rail lists Colleges and Arts & Venues');
  U.el.bmCats.colleges.dispatchEvent({ type: 'click' }); U.update(s, 50);
  const cards = Object.keys(U.el.bmCards);
  ok(cards.length === 15 && cards.every((id) => U.el.bmCards[id].classList.contains('locked') && find(U.el.bmCards[id], 'bm-lock').length === 1 && /^Unlocks at /.test(texts(find(U.el.bmCards[id], 'bm-lock')[0]))), 'the full sheet shows 15 greyed Colleges cards each with its lock line on the face');
  U.closeBuildMenu();
  ok(!tabs.includes('sports'), 'Sports still waits for something to unlock (only the two tabs the student could not find are always shown)');
}

// --- 2. S4: Fill Land ------------------------------------------------------------------------------------------------------------
{
  const r = C.dredge_fill;
  eq(r.name, 'Fill Land', 'row 47 is named Fill Land');
  ok(['terraform', 'fill', 'raise ground', 'dredge & fill', 'dredge'].every((w) => (r.name + ' ' + r.keywords).toLowerCase().indexOf(w) >= 0), 'its search keywords carry terraform, fill, raise ground and the old name');
  ok(/terraform/i.test(r.blurb) && /terraform/i.test(r.desc) && r.tab === 'swamp' && Object.keys(r.unlock).length === 0 && r.cost === 40000, 'the blurb and description say terraform; it sits on the Swamp tab, unlocked from the start, $40k a tile');
  const s = fresh(); U.openBuildMenu(s, {}); U.update(s, 50);
  for (const q of ['terraform', 'raise ground', 'dredge', 'fill']) { U.searchBuildings(q); U.update(s, 50); ok(Object.keys(U.el.bmCards).includes('dredge_fill'), 'searching "' + q + '" finds Fill Land'); }
  U.searchBuildings(''); U.closeBuildMenu();
  // every wet-ground refusal ends by naming it
  const s2 = fresh(); s2.economy.cash = 9e8; s2.economy.students = 5000;
  // (movement and scale pass, S2: a road on marsh is no longer refused, it is laid on pilings at params.build.pileRoadCost a tile; the refusals
  // that remain for wet ground are the footprint ones, and they still end by naming Fill Land)
  const W = BSU.MAP.W; let marshTile = -1;
  for (let i = 0; i < s2.tiles.type.length; i++) if (s2.tiles.type[i] === BSU.T.MARSH && s2.tiles.owner[i] < 0 && !(s2.tiles.flags[i] & BSU.FLAG.DRAINED) && B.canPlace(s2, 'road', i % W, (i / W) | 0, { ignoreCash: true }).piled) { marshTile = i; break; }
  ok(marshTile >= 0, 'a marsh tile exists to lay a road on pilings on');
  if (marshTile >= 0) {
    const rq = B.canPlace(s2, 'road', marshTile % W, (marshTile / W) | 0, { ignoreCash: true });
    ok(rq.ok && rq.piled === true && rq.cost === BSU.params.build.pileRoadCost, 'a road on marsh is laid on pilings for $' + rq.cost + ' (it was refused with "Use a Boardwalk or a bridge, or raise the ground with Fill Land")');
  }
  const bsrc = readFileSync(join(here, '..', '..', 'src', 'js', 'buildings.js'), 'utf8');
  ok(/'Too wet: drain it, add Pilings, or raise the ground with Fill Land'/.test(bsrc) && !/Marsh bank too wide/.test(bsrc) && !/'Use a Boardwalk or a bridge'/.test(bsrc), 'every marsh refusal left in buildings.js ends by naming Fill Land (the bank-width refusals went with the piled road)');
  ok(/Fill Land/.test(D.requirements.marsh.text), 'the marsh needs-line names Fill Land (' + D.requirements.marsh.text + ')');
  ok(!/Dredge/.test(D.catalog.dredge_fill.name) && !/Dredge & Fill/.test(readFileSync(join(here, '..', '..', 'src', 'js', 'ui.js'), 'utf8').match(/dredgeFill: '[^']*'/)[0]), 'the player-facing text says Fill Land');
}

// --- 3. S5: six sculptures ---------------------------------------------------------------------------------------------------------
{
  const SC = ['sculpt_still', 'sculpt_mudbug', 'sculpt_spire', 'sculpt_muse', 'sculpt_ribbons', 'sculpt_ring'];
  const tiger = C.tiger_statue;
  eq(BSU.B_ORDER.slice(81).join(','), SC.join(','), 'rows 82-87 are the six sculptures');
  const grounds = D.tabs.find((t) => t.id === 'grounds').rows;
  ok(SC.every((id) => grounds.includes(id)), 'all six are on the Grounds tab');
  ok(new Set(SC.map((id) => C[id].name)).size === 6 && SC.every((id) => { const r = C[id]; return BSU.validateCatalogRow(r).ok && r.why.length > 10 && r.desc.length > 10 && r.blurb && r.cost > 0 && (r.w === 1 || r.w === 2) && r.w === r.h && r.effects.landmark === 1 && r.effects.happiness.value >= 1 && r.effects.happiness.value <= 2 && r.effects.happiness.radius <= 6 && r.cost <= 250000; }), 'six distinct names; each validates, has why, desc, blurb, 1×1 or 2×2, landmark +1, happiness +1 / +2, a price near the Tiger Statue\'s');
  ok(tiger.effects.landmark === 1 && SC.every((id) => C[id].upkeep <= 500), 'landmark and upkeep stay at the Tiger Statue\'s scale');
  const ur = SC.map((id) => (C[id].unlock.students || 0) * 100 + (C[id].unlock.prestige || 0));
  ok(new Set(ur).size === 6 && ur.every((v, k) => k === 0 || v !== ur[k - 1]), 'the unlocks are staggered (' + SC.map((id) => C[id].unlock.students + (C[id].unlock.prestige ? '+p' + C[id].unlock.prestige : '')).join(', ') + ')');
  ok(!/\b(LSU|Ourso|Manship|Tiger Stadium|Mike the Tiger|Union Pacific|Boeing|Nike)\b/i.test(SC.map((id) => C[id].name + C[id].why + C[id].desc).join(' ')), 'no real name in the six');
  const styles = SC.map((id) => BSU.sprites.isHDBuilding(id));
  ok(styles.every(Boolean), 'each has an HD painter entry (a Build thumbnail comes with it)');
  const s = fresh(); s.economy.cash = 9e8; s.economy.students = 9000; s.progress.prestige = 60; BSU.progress.unlockOk = () => true;
  let placed = 0; for (const id of SC) { const b = placeAt(id); if (b) { placed++; ok(B.get(s, b.id).type === id, id + ' places'); } else ok(false, id + ' places (' + (H.findSpot(id) ? 'refused' : 'no spot') + ')'); }
  eq(placed, 6, 'all six are placeable');
  settle(s, 6);
  const bakes = SC.map((id) => { const e = BSU.sprites.get(id, 0, 0, 2); return e && e.canvas ? e.sw : 0; });
  ok(bakes.every((w) => w > 0), 'all six bake at master 2');
  for (const id of SC) { const e = BSU.sprites.get(id, 0, 0, 1); ok(!!e && !!e.canvas && e.sh >= 30, id + ' reads at zoom 1 (sprite height ' + (e && e.sh) + ' px)'); }
  const lm = BSU.buildings.stats(s).landmarks; ok(lm >= 6, 'the sculptures count as landmarks (' + lm + ')');
}

// --- 4. S14: the owned-count badge --------------------------------------------------------------------------------------------------
{
  const s = fresh(); s.economy.cash = 9e8; s.economy.students = 5000;
  U.openPalette(true); s.ui.paletteTab = 'essentials'; U.refreshPalette(s); U.update(s, 50);
  const badge = (id) => { const o = find(U.el.itemEls[id], 'owned')[0]; return o ? texts(o) : ''; };
  eq(badge('dorm'), '', 'nothing at zero');
  const a = placeAt('dorm'), b2 = placeAt('dorm'), c = placeAt('dorm'); U.update(s, 50); U.update(s, 50);
  ok(a && b2 && c, 'three dorms placed');
  eq(badge('dorm'), '×3', 'the compact card shows ×3');
  eq(badge('path'), '', 'a drag tool (Gravel Path) never shows a count');
  eq(badge('quad'), '', 'a block tool (Quad Lawn) never shows a count');
  U.openBuildMenu(s, { tab: 'essentials' }); U.update(s, 50);
  const fb = (id) => { const o = find(U.el.bmCards[id], 'owned')[0]; return o ? texts(o) : ''; };
  eq(fb('dorm'), '×3', 'the full sheet card shows ×3 too');
  eq(fb('path'), '', 'no count on a full-sheet drag card');
  B.remove(s, c.id, 'demolish'); U.update(s, 50); U.update(s, 50);
  eq(fb('dorm'), '×2', 'demolishing one updates the full-sheet badge to ×2');
  U.closeBuildMenu(); U.openPalette(true); U.update(s, 50);
  eq(badge('dorm'), '×2', 'and the compact badge');
  B.remove(s, a.id, 'demolish'); B.remove(s, b2.id, 'demolish'); U.update(s, 50); U.update(s, 50);
  eq(badge('dorm'), '', 'at zero again the badge is gone');
  const css = readFileSync(join(here, '..', '..', 'src', 'style.css'), 'utf8');
  ok(/\.owned\{position:absolute;top:\.4rem;right:\.4rem/.test(css), 'the badge sits in the top right corner');
}

// --- 5. S8: the red bell -------------------------------------------------------------------------------------------------------------
{
  const mkU = (n, sev) => Array.from({ length: n }, (_, k) => ({ id: 'qa' + k, kind: 'flooded', severity: sev, title: 'QA ' + k, rows: [] }));
  const mk = (n, sev) => Array.from({ length: n }, () => ({ severity: sev }));
  ok(!U.alertsRed([]) && !U.alertsRed(mk(1, 1)) && !U.alertsRed(mk(4, 2)) && U.alertsRed(mk(5, 1)) && U.alertsRed(mk(1, 3)) && U.alertsRed(mk(2, 3)) && U.alertsRed(mk(9, 1)), 'red at one urgent issue or five open; normal at none, one, four non-urgent');
  const s = fresh(); const I = BSU.issues, keep = I.main;
  const bell = () => win.document.getElementById('btn-alerts');
  I.main = () => mkU(4, 1); U.update(s, 400); U.update(s, 400);
  ok(!bell().classList.contains('alarm'), 'four low issues: the bell keeps its normal look');
  I.main = () => mkU(5, 1); U.update(s, 400); U.update(s, 400);
  ok(bell().classList.contains('alarm'), 'five issues: the bell turns red');
  I.main = () => mkU(1, 3); U.update(s, 400); U.update(s, 400);
  ok(bell().classList.contains('alarm'), 'one urgent issue: red');
  I.main = () => []; U.update(s, 400); U.update(s, 400);
  ok(!bell().classList.contains('alarm'), 'back to none: normal');
  I.main = keep;
  const css = readFileSync(join(here, '..', '..', 'src', 'style.css'), 'utf8');
  ok(/\.btn\.icon\.alarm\{background:var\(--error\);color:var\(--on-error\)\}/.test(css), 'the red is the error token with its on-error text');
}

// --- 6. S3: the Spanish-style tiers ----------------------------------------------------------------------------------------------------
{
  const SH = BSU.SPR.TIER_SHIFT, S = BSU.sprites;
  const cases = [['union', 1], ['dining_hall', 1], ['dining_hall', 2]];
  for (const [id, tier] of cases) {
    const row = C[id], tp = row.tiers[tier - 1].paint;
    ok(tp.features.includes('spanish') && tp.features.includes('belltower') && tp.roof === 'hip' && /#B5472E/i.test(tp.roofColor) && tp.material === 'stucco' && tp.floors > row.paint.floors, id + ' tier ' + tier + ' paints stucco, a red clay-tile hip roof, the arcade and a bell tower, and more floors than its base');
    const a = S.get(id, 0, 0, 2), b = S.get(id, tier << SH, 0, 2);
    ok(a && b && a.canvas && b.canvas && b.sh !== a.sh, id + ' tier ' + tier + ' bakes its own sprite (not the base)');
    ok(b.sh >= a.sh + 40, id + ' tier ' + tier + ' is clearly taller (' + a.sh + ' → ' + b.sh + ' px at master 2)');
  }
  const t1 = S.get('dining_hall', 1 << SH, 0, 2), t2 = S.get('dining_hall', 2 << SH, 0, 2);
  ok(t2.sh > t1.sh, 'the Culinary Pavilion stands taller than the Food Court (' + t1.sh + ' → ' + t2.sh + ' px)');
}

// --- 7. S12: the dining menu editor ---------------------------------------------------------------------------------------------------
{
  const s = fresh(); s.economy.cash = 9e8; s.economy.students = 5000;
  const hall = placeAt('dining_hall'); settle(s, 6);
  ok(!!hall, 'a dining hall for the menu test');
  const ms = (key) => { B.applyMenuPreset(s, hall.id, key); return B.menuOf(s, hall.id); };
  const std = BSU.params.econ.menu.tier.standard.cost;
  // the pure rules
  const am = (a) => U.appealMeter(a);
  ok(am(1).band === 'low' && am(1).pct === 0 && am(2).band === 'mid' && am(2.5).band === 'mid' && am(3.2).band === 'full' && am(4).band === 'full' && am(4).pct === 100 && am(9).pct === 100, 'the thermometer level: low under a third, mid in the middle, full from two thirds, clamped at 0 and 100 %');
  for (const [key, band] of [['cheap', 'low'], ['classic', 'mid'], ['chef', 'full']]) {
    const m = ms(key); const d = U.menuDelta(s, B.get(s, hall.id), m);
    ok(Math.abs(d.perMeal - Math.round((m.meanCost - std) * 100) / 100) < 1e-9, key + ': the per-meal change is the mean dish cost against the standard menu (' + d.perMeal + ')');
    ok(/^Menu cost [+−]\$\d+\.\d\d a meal · [+−]\$[\d.,]+k? a month$/.test(d.text.replace(/⁠/g, '')), key + ': the cost line reads like "Menu cost +$1.20 a meal · +$14k a month" (' + d.text + ')');
    eq(am(m.meanAppeal).band, band, key + ' menu: appeal ' + m.meanAppeal.toFixed(2) + ' reads ' + band);
    U.openMenuEditor(hall.id); U.update(s, 50);
    const th = win.document.getElementById('menu-therm'), fill = win.document.getElementById('menu-fill'), num = win.document.getElementById('menu-therm-n'), delta = win.document.getElementById('menu-delta'), how = win.document.getElementById('menu-how');
    ok(!!th && th.dataset.band === band && /of 4$/.test(texts(num)) && /^Menu cost /.test(texts(delta)) && /How this works/.test(texts(how)), key + ' menu: the editor shows the thermometer band ' + band + ', the number "' + texts(num) + '", the cost line and the explanation');
    ok(parseFloat(fill.style.width) >= 4, key + ' menu: the fill has a width (' + fill.style.width + ')');
    U.closeMenuEditor();
  }
  const how = texts(win.document.getElementById('menu-how'));
  ok(['cost', 'prep', 'appeal', 'happ', 'capacity', 'budget'].every((w) => how.toLowerCase().indexOf(w) >= 0), 'the explanation covers cost, prep, appeal, happiness, capacity and the budget');
  const css = readFileSync(join(here, '..', '..', 'src', 'style.css'), 'utf8');
  ok(/\.mo-fill\{[^}]*linear-gradient\(90deg,var\(--success\),var\(--secondary\) 50%,var\(--tertiary\)\)/.test(css) && /\.mo-therm-n\{/.test(css), 'the fill is a green → purple → gold gradient and the number sits beside it');
}

// --- 8. S7a: the coloured headers ------------------------------------------------------------------------------------------------------
{
  const s = fresh(); const head = () => win.document.getElementById('sheet-head');
  const want = { budget: 'hd-budget', season: 'hd-season', storm: 'hd-storm', land: 'hd-land' };
  for (const name of Object.keys(want)) { U.openPanel(name); U.update(s, 50); ok(head().classList.contains('hd-band') && head().classList.contains(want[name]), name + ' panel: the header carries the band (' + head().className + ')'); }
  U.openPanel('almanac'); U.update(s, 50); ok(!head().classList.contains('hd-band'), 'other panels keep the plain header');
  U.openPanel(null); U.openBuildMenu(s, {}); U.update(s, 50);
  const bmHead = U.el['build-menu'].children.find((c) => String(c.className).indexOf('bm-head') >= 0) || flat(U.el['build-menu']).find((c) => String(c.className).indexOf('bm-head') >= 0);
  ok(bmHead && bmHead.classList.contains('hd-band') && bmHead.classList.contains('hd-build'), 'the Build sheet header carries the gold-to-purple band');
  U.closeBuildMenu();
  const css = readFileSync(join(here, '..', '..', 'src', 'style.css'), 'utf8');
  const stops = (v) => (css.match(new RegExp('--hd-' + v + ':linear-gradient\\(90deg,(#[0-9A-F]{6}),(#[0-9A-F]{6})\\)', 'i')) || []).slice(1);
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (const v of ['build', 'storm', 'land']) {
    const [a, b] = stops(v).map(rgbOf); let min = 99;
    for (let t = 0; t <= 100; t++) { const c = a.map((x, k) => x + (b[k] - x) * t / 100); min = Math.min(min, 1.05 / (lum(c) + 0.05)); }
    ok(stops(v).length === 2 && min >= 4.5, 'white title and icons on the ' + v + ' band hold ' + min.toFixed(2) + ':1 along the whole gradient');
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
