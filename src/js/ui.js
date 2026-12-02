'use strict';
// ============================================================================
// BAYOU STATE — ui.js (module 15) → BSU.ui
// Owner of: state.ui.overlay / tool / panel / paletteTab / tabsSeen / newPips /
// tabsIntroduced / settings (speed through session.setSpeed; camera is render's).
// The only DOM owner: builds the whole HUD inside #app once in init, refreshes
// it in update(state, dtMs) with diffing, translates every pointer/wheel/key
// event through ONE input state machine, and exposes the notification / card /
// toast / inspect / palette APIs. Sim state is written only through action
// functions (buildings.place/placeRun/remove/undo/…, session.setSpeed,
// progress.*, economy.set*). ui_panels.js extends this object through
// registerPanel / registerCard.
// Implements: ARCHITECTURE §7 (all), §9.2, §9.5; GDD §11 (all), §10.1–10.2,
// §6.3 Tell, §12.7, §13 (mute hint), §9.4 (speed buttons), §14.3 (parade card).
// Zero DOM access at definition time (registerPanel/registerCard are plain map
// writes). Loads and no-ops in Node through test/domstub.mjs.
//
// DOM skeleton (ARCHITECTURE §7.1; every node is kept in BSU.ui.el, never re-queried). UI refresh U2: the at-rest screen is the
// app bar, the goal pill, the Build FAB and the snackbar lane; everything else nests in a popover (one open at a time) or a panel.
//   #app
//   ├─ canvas#world.world                        (render.js; pointer/wheel/key target)
//   ├─ #hud (pointer-events:none; interactive children auto)
//   │  ├─ #topbar (the app bar)  #brand · .stats(.stat#stat-cash(svg.ic .dot .txt(.line(.odometer) .stat-label) .delta) · #stat-students(.line(.odometer #chip-capacity.cap)) ·
//   │  │   #stat-prestige · #stat-happiness · #stat-ecology) · #date-chip(#sky-glyph #stat-date(.date-text) #chip-weather) · #speed(.speed-btn[data-speed]) ·
//   │  │   .actions(#btn-alerts(#alerts-badge) · #ov-lit (the lit overlay chip) · #btn-layers · #btn-map · #btn-menu · #btn-mute · #chip-endowed)
//   │  ├─ #alert-strip.hidden  #alert-icon #alert-text #alert-action #alert-gator
//   │  ├─ #board-chip.hidden[data-tone]  (unstick pass: the Board's standing chip, top-right under the bar: "Losing $240k a month" / "Board deadline · 42 days" / "Receivership · 23 days left"; a click opens the 'receiver' dialog)
//   │  ├─ #goal-pill (at rest: ring + #gp-kicker #gp-title #gp-count) ↔ #objective-card (the goal card: canvas#obj-portrait #obj-kicker #obj-title #obj-text #obj-why
//   │  │     #btn-goal-collapse #btn-obj-dismiss #obj-progress(.fill) #obj-count #btn-obj-build #btn-showme #obj-next #obj-background #speech-bubble)
//   │  ├─ #voice-card.hidden (the scrim host)  #voice-dialog.card  #voice-student #voice-text #voice-payoff #btn-voice-decline #btn-voice-accept
//   │  ├─ #milestones-card.hidden  .ms-row×3
//   │  ├─ popovers (.popover, anchored under their chip / icon; ui.openPopover / closePopover):
//   │  │   #pop-needs(#needs-strip(.need×6 #needs-text #needs-locate) #needs-apps) · #pop-budget(#mb-income #mb-expense #mb-net #mb-runway #btn-mb-open) ·
//   │  │   #pop-alerts(#issues-head(#issues-count #issues-sub) #issues-tray(#issues-list #issues-progress #issues-more #issues-suggest #issues-hidden) #issues-spot #issues-clear) ·
//   │  │   #pop-layers(#overlay-buttons(.ov-btn[data-ov=1..6]) #legend) · #pop-map(#btn-map-pin #minimap-wrap(canvas#minimap #minimap-viewport)) ·
//   │  │   (the Menu is the side sheet #menu-sheet in #panels, below)
//   │  ├─ #snack-lane  #notif-dismiss · #notifications(.snackbar.notif[data-kind]) · #decision-toast.snackbar.decision(#dt-text #dt-options #btn-dt-no #btn-dt-yes #dt-foot #dt-countdown(.fill))
//   │  ├─ #inspect.inspect-card.hidden[.collapsed = the pill]  canvas#insp-sprite #insp-title #insp-sub #btn-insp-collapse #btn-insp-close #insp-body #insp-actions  (a kitchen's #insp-menu = summary + #btn-edit-menu)
//   │  ├─ #ghost-label.hidden · #tooltip.hidden · #popover.hidden(#pop-title .pop-line×7 #pop-next)   (the stat breakdown: Prestige / Happiness / Ecology)
//   │  ├─ #palette.hidden (the interim Build sheet; G / the FAB toggle it)  #btn-build-menu · #palette-tabs(.tab[data-tab] .pip) · #palette-items(.item[data-id]) · #btn-bulldoze · #btn-palette-info · #btn-palette-close
//   │  ├─ #fab-build (the gold Build FAB, bottom-right)
//   │  ├─ #build-menu.hidden  #bm-cats(.bm-cat[data-tab]) · #bm-cards(.bm-card[data-id] .bm-badge .bm-reqs .bm-lock) · #bm-detail · #bm-foot   (UX pass; key Shift+G)
//   │  ├─ #coach.hidden  .coach-pane×4 · .coach-ring · .coach-box(#coach-step #coach-title #coach-text #btn-coach-back #btn-coach-skip #btn-coach-next)
//   │  ├─ #cards (modal stack: .card#card-<id> .card-title .card-body .card-actions)
//   │  └─ #perf-chip.hidden · #perfmode-chip.hidden · #hint.hidden · #btn-skip.hidden · #undo-chip · #hud-chip
//   ├─ #panels  (the layer over the map)  #menu-sheet.side-sheet(#sheet-head(#btn-sheet-back #sheet-title #btn-sheet-close) #sheet-body(#sheet-list(.list-item#btn-budget … #btn-about) #panel-<name>.panel built through registerPanel)) · #menu-overlay (the kitchen's Edit menu dialog)
//   └─ #title  #title-name #title-tag .title-hint #btn-charter #btn-continue #btn-title-howto #btn-title-about input#title-seed #btn-title-settings #btn-title-mute
//
// Input state machine (ARCHITECTURE §7.3):
//   IDLE/INSPECTING + down(left)            → armed (down recorded)
//   armed + move > 4 px                     → PANNING (render.panBy per move)
//   armed + up ≤ 4 px                       → hit? inspect (gator/agent → building → levee → tile) → INSPECTING, else IDLE
//   PANNING + up                            → previous state
//   any + down(middle/right)                → pan-drag → PANNING; release ≤ 4 px + right → cancel tool / close inspect
//   IDLE/INSPECTING + selectTool            → PLACING
//   PLACING + move                          → buildings.canPlace → render.ghost + #ghost-label
//   PLACING(footprint) + up ≤ 4 px          → buildings.place (ok → IDLE unless Shift; !ok → invalid + shake)
//   PLACING(drag row) + down(left)          → DRAGGING (run starts; Shift = straight line)
//   DRAGGING + move                         → the run is RE-PLANNED from the anchor (the down tile) to the cursor as ONE elbow (roads pass):
//                                             x-first or y-first by fewest refused tiles, then the shorter tie, then fewer wet tiles; a tie
//                                             keeps the previous elbow (no flip-flop along a diagonal); a Z when neither L is legal but a Z
//                                             is; Shift = the axis-locked straight line. Backing toward the anchor shortens the run.
//                                             Refused tiles are red in the ghost with the first reason in the label, before release.
//   DRAGGING + up                           → buildings.placeRun → PLACING (tool kept)
//   DRAGGING + Esc/right-click              → the whole pending run is dropped (nothing placed) → PLACING, tool kept
//   PLACING + Esc/right-click               → IDLE;  R → rotate in place
//   any + wheel                             → render.panBy;  ctrl+wheel / pinch → render.setZoom at the cursor
//   any + cancel (pointercancel/blur)       → drop drag/pan without placing
// ============================================================================
(function () {
  const BSU = window.BSU;
  const M = (BSU.ui = BSU.ui || {});
  const P = BSU.params, PR = P.render || {}, PU = P.ui || {}, PT = P.time || {};
  const OV = BSU.OV, SPR = BSU.SPR, STORM = BSU.STORM, SKY = BSU.SKY, T = BSU.T, EV = BSU.EV, PLACE = BSU.PLACE;   // paths pass: PLACE for the drag status line
  let W = 64, HGT = 64, N = 4096;
  BSU.onMap(function (m) { W = m.W; HGT = m.H; N = m.N; });   // L1: the live map size (refreshed inside BSU.setMap, before any allocation)
  const fin = function (v, d) { return Number.isFinite(v) ? v : d; };
  const clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  // numbers the brief states but params does not carry (or carries under render)
  const L = {
    dragThreshold: fin(PR.dragThreshold, 4), tooltipMs: fin(PR.tooltipMs, 300),
    notifMs: fin(PR.snackMs, 6000), notifMax: fin(PR.snackMax, 2), notifQueueMax: 6, notifTicks: 120, bubbleIdleMs: fin(PR.bubbleIdleMs, 8000),   // U2: snackbars (6 s, two visible, the rest queue)
    bubbleMs: fin(PR.bubbleMs, 6000), hintMs: 6000, hintTicks: 60, nTapMs: 350, panPx: fin(PR.panPxPerFrame, 12), refreshMs: fin(PU.panelRefreshMs, 500),
    deltaMs: 600, odoMs: 150, holdTicks: 600, logMax: fin(PU.tickerMax, 30), popLines: 7, minimapPx: fin(PR.minimapPx, 160),
    hudStaggerMs: fin(PT.hudStaggerMs, 100), ringThrottleMs: 50, skipAfterTick: fin(PT.skipAfterTick, 150),
    autoCardTicksPerSec: 10, toastTicks: fin(PT.toastTicks, 80), cardWords: fin(PU.cardWordsMax, 12)
  };
  const M0 = { ctrl: false, shift: false, meta: false, alt: false };
  const TILE_NAMES = ['Open water', 'Bayou', 'Marsh', 'Wet ground', 'Dry ground', 'High ground', 'Drained marsh', 'Pond'];
  const SKY_GLYPH = ['sunrise', 'sunny', 'sunset', 'sunset', 'moon'];   // U5: registry names (Dawn, Day, Golden, Dusk, Night)
  const SKY_NAME = ['Dawn', 'Day', 'Golden', 'Dusk', 'Night'];
  const MOOD_FACES = ['mood_bad', 'mood_bad', 'mood_neutral', 'mood', 'mood'];   // U5: registry names
  const HINT_TEXT = { dredgeFill: 'Fill Land: spoil from the bayou raises marsh to dry, buildable ground in ten days. Ecology pays for it.', saveUnavailable: 'Saves unavailable in this browser mode', perfMode: 'Performance mode', mute: 'Sound on · Shift+M to mute', pauseToPlan: 'Pause to plan', desireLine: 'Students want a path here' };
  const PANEL_KEYS = { budget: 'Budget', season: 'Season', storm: 'Storm', land: 'Land Office', almanac: 'Almanac', milestones: 'Milestones', log: 'Log', settings: 'Settings', howto: 'How to play', about: 'About', debug: 'Debug' };   // L2: land; U2: log
  // UI refresh U5: every icon comes from the one registry, BSU.icons (src/js/icons.js); `icon(name, cls)` below is the short local name for icons.get
  const SVG_NS = 'http://www.w3.org/2000/svg';
  /** U5: the glyph beside each overlay chip's key letter (F flood, W water, K mosquito, P power, C coverage, E ecology) */
  const OV_ICON = { F: 'wave', W: 'drop', K: 'mosquito', P: 'bolt', C: 'crowd', E: 'eco' };
  /** U5: a snackbar's kind → its leading icon */
  const SNACK_ICON = { info: 'info', danger: 'warning', water: 'drop', wildlife: 'pets', money: 'paid', sports: 'football', event: 'calendar', milestone: 'star', good: 'check_circle' };
  /** the legend swatches of the Layers popover (the overlays themselves are canvas colours in render.js; these echo its OV_COLORS at the legend's four steps) */
  const OV_LEGEND = {
    F: ['rgba(224,68,62,.2)', 'rgba(224,68,62,.35)', 'rgba(224,68,62,.5)', 'rgba(224,68,62,.7)'], W: ['rgba(79,163,214,.2)', 'rgba(79,163,214,.35)', 'rgba(79,163,214,.5)', 'rgba(79,163,214,.7)'],
    K: ['rgba(155,212,74,.2)', 'rgba(155,212,74,.35)', 'rgba(155,212,74,.5)', 'rgba(155,212,74,.7)'], P: ['rgba(63,191,127,.5)', 'rgba(224,68,62,.5)', 'rgba(224,68,62,.3)', 'rgba(42,40,48,.6)'],
    C: ['rgba(245,183,0,.55)', 'rgba(245,183,0,.35)', 'rgba(245,183,0,.2)', 'rgba(202,196,208,.5)'], E: ['rgba(127,163,71,.35)', 'rgba(127,163,71,.15)', 'rgba(63,191,127,.4)', 'rgba(181,83,60,.5)']
  };

  // ---------------------------------------------------------------------------
  // Small helpers (stub-safe: textContent/classList/style/dataset only)
  // ---------------------------------------------------------------------------
  function mod(name) { return BSU[name]; }
  function has(name, fn) { const m = BSU[name]; return !!(m && typeof m[fn] === 'function'); }
  function call(name, fn) {
    const m = BSU[name]; if (!m || typeof m[fn] !== 'function') return undefined;
    try { return m[fn].apply(m, Array.prototype.slice.call(arguments, 2)); } catch (e) { uerr(name + '.' + fn, e); return undefined; }
  }
  function uerr(where, e) { BSU.error('ui', where, e); }
  function emit(name, payload) { const f = M._deps && M._deps.emit; if (typeof f === 'function') return f(name, payload); return BSU.events.emit(name, payload); }
  /** H6 number rules. A text that is nothing but a number (sign, $, digits, k / M / %, a clock, "/tile") gets data-nw="1" (CSS: nowrap + tabular figures); a sentence that
   *  carries a signed amount ("… · −$1.69M") gets a U+2060 word joiner between the minus and the "$" (invisible; both are prefix-numeric, so a line may otherwise break between
   *  them and strand the minus; a plus sign is left alone). Every DOM text write in this module goes through el() / setText(), so the rule holds everywhere. */
  const NUMTXT = /^[\u2212+\-]?\$?\d[\d,.:]*\s?[kM%x\u00d7]?(?:\s?\/\s?[A-Za-z]+)?$/;
  function signJoin(s) { return s.indexOf('$') < 0 ? s : s.replace(/\u2212\$/g, '\u2212\u2060$'); }
  function tidyText(e, s) { const num = s.length < 24 && NUMTXT.test(s); if (num !== (e.dataset.nw === '1')) { if (num) e.dataset.nw = '1'; else delete e.dataset.nw; } return num ? s : signJoin(s); }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = tidyText(e, String(text)); return e; }
  function setText(e, s) { if (!e) return; s = tidyText(e, s == null ? '' : String(s)); if (e.textContent !== s) e.textContent = s; }
  function show(e, on) { if (!e) return; const hid = e.classList.contains('hidden'); if (on && hid) e.classList.remove('hidden'); else if (!on && !hid) e.classList.add('hidden'); }
  function cls(e, c, on) { if (!e) return; const h = e.classList.contains(c); if (on && !h) e.classList.add(c); else if (!on && h) e.classList.remove(c); }
  function clear(e) { if (!e) return; while (e.firstChild) e.removeChild(e.firstChild); }
  function isEl(v) { return !!(v && typeof v === 'object' && typeof v.tagName === 'string'); }
  function btn(id, label, cls_, onClick) { const b = el('button', 'btn' + (cls_ ? ' ' + cls_ : ''), label); if (id) b.id = id; b.type = 'button'; if (onClick) b.addEventListener('click', function (ev) { try { onClick(ev); } catch (e) { uerr('click:' + (id || label), e); } }); return b; }
  /** a plain button (no .btn styling: the goal pill, the FAB) */
  function plainBtn(id, cls_, onClick) { const b = el('button', cls_); if (id) b.id = id; b.type = 'button'; if (onClick) b.addEventListener('click', function (ev) { try { onClick(ev); } catch (e) { uerr('click:' + id, e); } }); return b; }
  /** U2: an inline SVG icon (svg.ic) from the ICONS table; `cls_` adds classes (e.g. 'sm', 'hidden') through classList so show() / cls() work on it in both the DOM and the stub */
  function icon(name, cls_) { return BSU.icons.get(name, cls_); }
  M.icon = function (name, cls_) { return icon(name, cls_); };   // U3: kept as an alias of BSU.icons.get for ui_panels and the tests
  function iconBtn(id, name, title, onClick) { const b = btn(id, null, 'icon', onClick); b.title = title || ''; b.appendChild(icon(name)); if (id) E[id] = b; return b; }
  function money(n) { return BSU.formatMoney(fin(n, 0)); }
  /** H6 number rules: the sign is part of the number (a true minus U+2212, never a hyphen: formatMoney already does it for cash), thousands are grouped, and every
   *  element that shows one is nowrap + tabular in CSS, so "−$1.69M" can never break after its sign. `numStr` keeps one decimal; `int` rounds; `compact` is the gauge form (1.5k / 12k) */
  function numStr(n) { return BSU.formatNum(fin(n, 0)); }   // H7: the format lives in contract.js (issues.js uses it too)
  function fmtInt(n) { return BSU.formatInt(fin(n, 0)); }
  function tileOf(i) { return { tx: i % W, ty: (i / W) | 0 }; }
  function catalog() { return (BSU.data && BSU.data.catalog) || {}; }
  function rowOf(id) { return id ? catalog()[id] || null : null; }
  function stateOf() { return root || BSU.state || null; }
  function tickOf(s) { return fin(s && s.tick, 0); }
  function dayOf(s) { return fin(s && s.calendar && s.calendar.day, 0); }
  function dom() { return inited && !dry; }
  function nameOfBuilding(s, id) { const b = call('buildings', 'get', s, id); return b ? (b.name || (rowOf(b.type) || {}).name || b.type) : ''; }

  // ---------------------------------------------------------------------------
  // Module-private bookkeeping (ui-private DOM/machine state; never mirrors of state.*)
  // ---------------------------------------------------------------------------
  const E = (M.el = M.el || {});
  M.debug = M.debug || { hydroNumbers: false, perfHud: false, open: false };
  M.state = 'IDLE';
  M.hoverTile = -1;
  M.cards = M.cards || {};
  M._tests = M._tests || [];
  M._deps = M._deps || { emit: null };
  M.fmt = { money: function (n) { return BSU.formatMoney(n); }, date: function (d) { return BSU.formatDate(d); }, int: function (n) { return fmtInt(n); }, num: function (n) { return numStr(n); }, compact: function (n) { return compactNum(n); } };
  const panels = {};                       // name → {build, refresh, events, el, built, lastRefresh}
  let root = null, inited = false, dry = false, clock = 0, titleOn = false, focusedInput = null;
  let toolLocked = false, undoAtMs = -1e9, lastRunLen = 0, lastGhost = null, ghostPin = null, lastArm = null, lastRingMs = -1e9, shakeUntil = 0, ghostCache = null;
  let heldShift = false;   // design pass: Shift held → the footprint ghost places flush (no setback snap)
  let heldAlt = false, heldN = false, nDownAt = -1e9, nHeldLong = false;   // paths pass: Alt held → "no tie" while placing / dragging; N held → the network view (a tap still opens the Season panel on release)
  let hoverKey = '', hoverSince = 0, hoverPx = 0, hoverPy = 0, tipShown = '', lastPx = 0, lastPy = 0;
  const notifs = [];                       // {spec, el, born, bornTick, closed}
  let toast = null; const toastQueue = [];
  const gameDecs = {};   // football pass D: game:decision payloads (options with win probabilities) by decision id, consumed by the toast
  let card = null; const cardQueue = [];
  let insp = null, inspAt = -1e9, inspDirty = false, renaming = null, inspCollapsed = false;   // U3: inspCollapsed = the card shows as its one-line pill
  let menuEdit = null, menuReason = { text: '', until: 0 }, menuSig = '';   // menu layout pass: the Edit menu overlay ({id} while open, never saved), its inline refusal line, the dish-grid signature (cells are rebuilt only when the set changes)
  let tk = { seen: 0, lastLen: -1 };       // U2: the news lines of state.ticker already shown as snackbars (the Log panel lists them all)
  const snackQueue = [];                   // U2: notifications / news waiting for one of the two snackbar slots ({spec, kind, …} like `notifs`)
  const goal = { open: false, until: 0, hover: false, id: '', paused: '' };   // U2: the goal pill ↔ goal card (open = the card; until = the clock the card folds at)
  // goal steps pass: the card's steps (progress.goalSteps). Recomputed when the goal's key changes, an event marks them dirty, a day turns, or
  // (card open) once a second; the list's DOM is rebuilt only when its signature changes. Never per frame.
  const gsteps = { id: '', list: [], cur: null, sig: null, at: -1e9, day: -1, dirty: true, open: false, tool: '' };
  const STEPS_MS = 1000, STEPS_FOLD = 4;   // a chain longer than STEPS_FOLD steps shows its finished steps as one "n done" row
  let lit = null;                           // the control a step button lit: {id, at, until, el} (inspect card: rebuilt every refresh, so the class is re-applied; a panel control: the element itself)
  const LIT_MS = 9000;
  M._goalCollapseMs = 10000;               // the card folds this long after it opened (hover restarts it; tests shorten it)
  const pops = { open: null };             // U2: the one transient popover (needs | budget | alerts | layers | map | menu | breakdown) or null
  const pal = { open: false };             // U2: the Build sheet (today's palette) shown by the FAB / G
  const sheet = { open: false };           // U3: the Menu side sheet (list state when state.ui.panel is null, panel state when it names the open panel)
  const dlg = { prev: null };              // U3: the element that had focus before a dialog (card / voice) opened; focus goes back to it on close
  const odo = { cash: NaN, students: NaN, shownStudents: NaN, holdUntil: -1, lastStudents: NaN, deltaUntil: 0 };
  const held = { up: false, down: false, left: false, right: false };
  let hint = null;                         // {until, untilTick}
  let bubble = { since: 0, until: 0, key: '' };
  let manualAlert = null, alertAt = -1e9, alertKey = '';
  let alertClosedKey = '';                 // the alert key the player closed with ✕ (hidden until the alert changes)
  let paletteDirty = true, paletteKey = '', paletteTab = '', pipKey = '', hudFade = false, hudFadeAt = 0, capacityShown = false;
  let objKey = '', msAt = -1e9, panelAt = -1e9, perfAt = -1e9, speedKey = '', skipShown = false, paletteHidden = false, errCount = 0;
  let pendingPlaceSound = 0;
  // UX pass: build menu, needs strip cache, coach-mark tour
  const kb = { in: false, id: null, el: null };       // U4: keyboard focus inside the Build sheet (arrows move it, Enter arms the focused card); set by G / Shift+G / a card gaining focus
  const bm = { open: false, query: '', hover: null, selected: null, pulseId: null, pulseUntil: 0, focusUntil: 0, keepOpen: false, key: '', detailKey: '', dirty: true };
  let needsCache = null, needsAt = -1e9, needsKey = '';
  const coach = { step: -1, armedAt: 0, paused: false, overlayBefore: 0, layoutAt: -1e9 };
  // U2: the HUD has one at-rest state; H hides everything (screenshots), Shift+H / H restores. Not a setting: the old settings.hudMode is read once on load (migrateSettings)
  const HUD_MODES = (BSU.params.ui && Array.isArray(BSU.params.ui.hudModes) && BSU.params.ui.hudModes.length >= 2) ? BSU.params.ui.hudModes.slice() : ['full', 'hidden'];
  let hudModeNow = 'full', migratedFor = null, rmApplied = null;
  const hudSt = { eff: '', chipOn: null, wheelAcc: 0, wheelAt: -1e9, wheelStepAt: -1e9 };

  // ---------------------------------------------------------------------------
  // Panel / card registries (plain map writes; ui_panels registers at definition time)
  // ---------------------------------------------------------------------------
  /** ui_panels: registerPanel(name, {build(el, state), refresh(state), events: string[]}) — build runs once on first open into #panel-<name> */
  M.registerPanel = function (name, def) {
    if (!name || !def) return;
    const prev = panels[name];
    panels[name] = { build: def.build || def.open || null, refresh: def.refresh || def.render || null, close: def.close || null, events: Array.isArray(def.events) ? def.events.slice() : [], el: prev ? prev.el : null, built: false, lastRefresh: -1e9 };
    if (prev && prev.el) clear(prev.el);
  };
  /** ui_panels: registerCard(id, builder(state, payload) → CardSpec) */
  M.registerCard = function (id, builder) { if (id && typeof builder === 'function') M.cards[id] = builder; };

  // ---------------------------------------------------------------------------
  // DOM build (init)
  // ---------------------------------------------------------------------------
  /** U2 stat chip: icon · value (+ the Students "cap N" suffix) over an uppercase label; a badge dot at the icon; click opens its popover (Cash: mini budget, Students: needs) or the breakdown */
  function statEl(id, label, key, iconName, onClick) {
    const s = btn(id, null, 'stat sl', function () { if (onClick) onClick(); else M.breakdown(stateOf(), key); }); s.dataset.stat = key; s.title = label;
    s.appendChild(icon(iconName)); const dot = el('span', 'dot hidden'); s.appendChild(dot);
    const txt = el('span', 'txt'); const line = el('span', 'line'); const val = el('span', 'odometer num', '—'); line.appendChild(val); txt.appendChild(line); const lab = el('span', 'stat-label', label); txt.appendChild(lab); s.appendChild(txt);
    const d = el('span', 'delta', ''); s.appendChild(d);
    E[id] = s; E[id + '-value'] = val; E[id + '-delta'] = d; E[id + '-label'] = lab; E[id + '-dot'] = dot; E[id + '-line'] = line;
    return s;
  }
  /** U3 Menu list item (a row of the side sheet's list state; U2's interim popover kept these ids): leading icon, label + a small second line, the hotkey cap */
  function menuItem(id, label, sub, key, iconName, onClick) {
    const b = btn(id, null, 'list-item sl', function () { onClick(); }); if (iconName) b.appendChild(icon(iconName, 'lead')); const t = el('span', 't', label); if (sub) t.appendChild(el('small', null, sub)); b.appendChild(t); if (key) b.appendChild(el('span', 'hk', key)); else b.appendChild(icon('chevron_right', 'go')); b.title = label + (key ? ' (' + key + ')' : ''); E[id] = b; return b;
  }
  function buildTopbar() {
    const tb = el('div'); tb.id = 'topbar'; E.topbar = tb;
    const brand = el('div', null, ''); brand.id = 'brand'; brand.appendChild((function () { const bmk = el('span', 'brand-mark'); bmk.appendChild(icon('eco')); return bmk; })()); brand.appendChild(el('span', 'brand-name', 'BAYOU STATE')); E.brand = brand; tb.appendChild(brand);
    const stats = el('div', 'stats'); E.stats = stats; tb.appendChild(stats);
    stats.appendChild(statEl('stat-cash', 'Cash', 'cash', 'paid', function () { togglePopover('budget'); }));
    const st = statEl('stat-students', 'Students', 'students', 'group', function () { togglePopover('needs'); }); const cap = el('span', 'cap hidden', ''); cap.id = 'chip-capacity'; E['chip-capacity'] = cap; E['stat-students-line'].appendChild(cap); stats.appendChild(st);
    stats.appendChild(statEl('stat-prestige', 'Prestige', 'prestige', 'star'));
    stats.appendChild(statEl('stat-happiness', 'Happiness', 'happiness', 'mood'));
    stats.appendChild(statEl('stat-ecology', 'Ecology', 'ecology', 'eco'));
    tb.appendChild(el('div', 'grow'));
    // the date-and-weather chip: sky glyph · date (title size) over the weather line (label size); click = the Almanac
    const dc = plainBtn('date-chip', 'sl', function () { M.openPanel('almanac'); }); dc.title = 'Almanac';
    const glyph = el('span'); glyph.id = 'sky-glyph'; glyph.dataset.icon = 'sunny'; glyph.appendChild(icon('sunny')); dc.appendChild(glyph);
    const dtx = el('span', 'txt'); const date = el('span'); date.id = 'stat-date'; const dateText = el('span', 'date-text', ''); date.appendChild(dateText); dtx.appendChild(date);
    const wx = el('span', 'lbl', ''); wx.id = 'chip-weather'; dtx.appendChild(wx); dc.appendChild(dtx);
    E['stat-date'] = date; E['stat-date-text'] = dateText; E['sky-glyph'] = glyph; E['chip-weather'] = wx; E['date-chip'] = dc; tb.appendChild(dc);
    const sp = el('div'); sp.id = 'speed'; sp.setAttribute('role', 'group'); E.speed = sp; E.speedBtns = {};
    [[0, '', 'Pause (Space)'], [1, '1×', 'Normal speed (1)'], [2, '2×', 'Double speed (2)'], [4, '4×', 'Fast (3)'], [8, '8×', 'Fastest (4)']].forEach(function (d) {
      const b = btn(null, d[1] || null, 'speed-btn', function () { M.setSpeed(stateOf(), d[0]); }); if (!d[1]) b.appendChild(icon('pause')); b.dataset.speed = String(d[0]); b.title = d[2]; b.setAttribute('aria-pressed', 'false'); sp.appendChild(b); E.speedBtns[d[0]] = b;
    });
    tb.appendChild(sp);
    tb.appendChild(el('div', 'grow'));
    // the right cluster: Alerts (badge) · the lit overlay chip · Layers · Map · Menu · mute · Endowed
    const acts = el('div', 'actions'); E.actions = acts; tb.appendChild(acts);
    const alerts = iconBtn('btn-alerts', 'notifications', 'Alerts (I cycles the issues)', function () { togglePopover('alerts'); }); const badge = el('span', 'badge hidden', ''); badge.id = 'alerts-badge'; alerts.appendChild(badge); E['alerts-badge'] = badge; acts.appendChild(alerts);
    const lit = btn('ov-lit', '', 'lit-chip hidden', function () { togglePopover('layers'); }); E['ov-lit'] = lit; acts.appendChild(lit);
    acts.appendChild(iconBtn('btn-layers', 'layers', 'Layers (F W K P C E)', function () { togglePopover('layers'); }));
    acts.appendChild(iconBtn('btn-map', 'map', 'Map', function () { togglePopover('map'); }));
    acts.appendChild(iconBtn('btn-menu', 'menu', 'Menu (M)', function () { M.toggleMenu(); }));
    const mute = btn('btn-mute', null, 'icon', function () { toggleMute(); }); mute.title = 'Mute (Shift+M)'; const mOn = icon('volume_up'), mOff = icon('volume_off', 'hidden'); mute.appendChild(mOn); mute.appendChild(mOff); E['btn-mute'] = mute; E['btn-mute-on'] = mOn; E['btn-mute-off'] = mOff; acts.appendChild(mute);
    const endowed = el('span', 'chip gold hidden', 'Endowed'); endowed.id = 'chip-endowed'; E['chip-endowed'] = endowed; acts.appendChild(endowed);
    return tb;
  }
  /** U2 popover shell: section.popover#pop-<name> with a head (title [+ sub] · extra · close) and a body; the caller fills the body and appends a foot */
  function popShell(name, title, extraCls) {
    const p = el('section', 'popover surface-float hidden' + (extraCls ? ' ' + extraCls : '')); p.id = 'pop-' + name;
    const head = el('div', 'head'); const tcol = el('div', 'tcol'); const t = el('div', 'title', title); tcol.appendChild(t); head.appendChild(tcol);
    const x = btn('btn-pop-' + name + '-close', null, 'icon', function () { closePopover(); }); x.title = 'Close (Esc)'; x.appendChild(icon('close')); head.appendChild(x);
    const body = el('div', 'body'); p.appendChild(head); p.appendChild(body);
    E['pop-' + name] = p; E['pop-' + name + '-title'] = t;
    return { el: p, head: head, tcol: tcol, title: t, close: x, body: body };
  }
  /** U2: every popover (needs, mini budget, Alerts, Layers, Map; U3 moved the Menu to the side sheet); one is open at a time (openPopover); the Map / Layers ones can be pinned through settings */
  function buildPopovers() {
    const out = [];
    const nd = popShell('needs', 'What the campus needs', 'needs'); nd.body.appendChild(buildNeedsStrip()); const ne = el('div', 'muted hidden', 'Nothing to report yet: the first buildings set what the campus needs.'); ne.id = 'needs-empty'; nd.body.appendChild(ne); E['needs-empty'] = ne; out.push(nd.el);
    const mb = popShell('budget', 'Last month', 'budget'); const rows = el('div', 'rows'); mb.body.appendChild(rows);
    const mkRow = function (id, label, cls_) { const r = el('div', 'row' + (cls_ ? ' ' + cls_ : '')); r.appendChild(el('span', 'k', label)); const v = el('span', 'v', ''); v.id = id; r.appendChild(v); rows.appendChild(r); E[id] = v; return r; };
    mkRow('mb-income', 'Income'); mkRow('mb-expense', 'Expenses'); mkRow('mb-net', 'Net', 'total'); mkRow('mb-runway', 'Runway');
    const mf = el('div', 'foot'); const ob = btn('btn-mb-open', 'Open Budget', '', function () { closePopover(); M.openPanel('budget'); }); ob.appendChild(el('span', 'key', 'B')); mf.appendChild(ob); mb.el.appendChild(mf); E['btn-mb-open'] = ob; out.push(mb.el);
    const al = popShell('alerts', 'Alerts', 'alerts'); al.head.id = 'issues-head'; E['issues-head'] = al.head; al.title.id = 'issues-count'; E['issues-count'] = al.title; const sub = el('div', 'sub', ''); sub.id = 'issues-sub'; al.tcol.appendChild(sub); E['issues-sub'] = sub;
    al.body.appendChild(buildIssuesTray());
    const af = el('div', 'foot'); const spot = btn('issues-spot', 'Spotlight', '', function () { toggleSpotlight(); }); spot.title = 'Dim the map except the issues (Shift+I; hold I)';
    const clr = btn('issues-clear', 'Clear all', 'primary hidden', function () { const s = stateOf(); if (s) clearAllResolvable(s, false); }); clr.title = 'Run every one-click fix: repairs within cash, gravel ties, free officer wrangles (a confirm line shows the total)';
    af.appendChild(spot); af.appendChild(clr); al.el.appendChild(af); E['issues-spot'] = spot; E['issues-clear'] = clr; out.push(al.el);
    const ly = popShell('layers', 'Layers', 'layers'); const ov = buildOverlays(); ly.body.appendChild(ov[0]); ly.body.appendChild(ov[1]); out.push(ly.el);
    const mp = popShell('map', 'Map', 'map'); const pin = btn('btn-map-pin', null, 'icon', function () { M.pinMinimap(); }); pin.appendChild(icon('push_pin')); pin.title = 'Keep the minimap open (remembered)'; mp.head.insertBefore(pin, mp.close); E['btn-map-pin'] = pin;
    mp.body.appendChild(buildMinimap()); const mft = el('div', 'foot muted', 'Click to pan · the pin keeps it open'); mft.id = 'map-foot'; mp.el.appendChild(mft); out.push(mp.el);
    return out;
  }
  function buildAlert() {
    const a = el('div', 'hidden'); a.id = 'alert-strip';
    const ic = el('span', null, ''); ic.id = 'alert-icon'; const tx = el('span', null, ''); tx.id = 'alert-text';
    const act = btn('alert-action', '', 'small', function () { const s = stateOf(); const sp = currentAlert; if (sp && sp.action && typeof sp.action.fn === 'function') sp.action.fn(s); });
    const g = el('span', 'chip gator hidden', ''); g.id = 'alert-gator'; g.addEventListener('click', function () { const sp = currentAlert; if (sp && sp.gator && Number.isFinite(sp.gator.i)) { const t = tileOf(sp.gator.i); call('render', 'panToTile', t.tx, t.ty); } });
    const x = btn('alert-close', null, 'icon', function () { closeAlert(); }); x.appendChild(icon('close'));   // every chip can be closed (the #alert-gator chip is Le Grand's, the lake legend: ambient)
    x.title = 'Dismiss (the Log keeps every line)';
    a.appendChild(ic); a.appendChild(tx); a.appendChild(act); a.appendChild(g); a.appendChild(x);
    E['alert-strip'] = a; E['alert-icon'] = ic; E['alert-text'] = tx; E['alert-action'] = act; E['alert-gator'] = g; E['alert-close'] = x; return a;
  }
  function buildMinimap() {
    const wrap = el('div'); wrap.id = 'minimap-wrap';
    const c = el('canvas'); c.id = 'minimap'; c.width = mmPx(effScale); c.height = c.width; const vp = el('div'); vp.id = 'minimap-viewport';
    wrap.appendChild(c); wrap.appendChild(vp);
    let mdown = false;
    const go = function (ev) { const cw = fin(c.clientWidth, 0) || c.width || MM_BASE, ch = fin(c.clientHeight, 0) || c.height || MM_BASE; const mx = fin(ev.offsetX, cw / 2), my = fin(ev.offsetY, ch / 2); const tt = call('render', 'minimapToTile', mx / cw, my / ch); if (tt) call('render', 'panToTile', tt.tx, tt.ty, false);   // CSS px of the (scaled) element; render inverts its iso layout
      const s = stateOf(); if (s && s.setPiece) call('render', 'captureCameraTouch', s); };
    c.addEventListener('pointerdown', function (ev) { mdown = true; go(ev); if (ev.preventDefault) ev.preventDefault(); });
    c.addEventListener('pointermove', function (ev) { if (mdown) go(ev); });
    c.addEventListener('pointerup', function () { mdown = false; }); c.addEventListener('pointerleave', function () { mdown = false; });
    E['minimap-wrap'] = wrap; E.minimap = c; E['minimap-viewport'] = vp; return wrap;
  }
  /** U2: the six overlays as filter chips (key cap + name) and the legend of the active one (swatches + the four labels + a note); both live in the Layers popover */
  function buildOverlays() {
    const wrap = el('div'); wrap.id = 'overlay-buttons'; E['overlay-buttons'] = wrap; E.ovBtns = {};
    const list = (BSU.data && BSU.data.overlays) || [];
    for (const o of list) { const b = btn(null, null, 'ov-btn', function () { const s = stateOf(); M.setOverlay(s, s && s.ui.overlay === o.ov ? OV.NONE : o.ov); }); b.dataset.ov = String(o.ov); b.title = o.name + ' (' + o.key + ')'; b.setAttribute('aria-pressed', 'false'); b.appendChild(el('span', 'key', o.key)); b.appendChild(icon(OV_ICON[o.key] || 'layers', 'sm')); b.appendChild(el('span', 'ov-name', o.name)); wrap.appendChild(b); E.ovBtns[o.ov] = b; }
    const legend = el('div', 'hidden', ''); legend.id = 'legend'; E.legend = legend;
    return [wrap, legend];
  }
  let legendKey = '';
  /** fill #legend for overlay `o` (null = none): four swatch + label pairs and the note; keyed so it is rebuilt only when the overlay changes */
  function refreshLegend(o) {
    const key = o ? String(o.ov) : ''; if (key === legendKey) return; legendKey = key;
    const lg = E.legend; clear(lg); show(lg, !!o); if (!o) return;
    const cols = OV_LEGEND[o.key] || [];
    o.legend.forEach(function (label, k) { const sw = el('span', 'sw'); const i = el('i'); i.style.background = cols[k] || 'transparent'; sw.appendChild(i); sw.appendChild(el('span', null, label)); lg.appendChild(sw); });
    lg.appendChild(el('span', 'note', o.name + ' · ' + o.key + ' again turns it off · Settings can keep this popover open'));
  }
  /** U6: the glyph that leads each needs gauge (registry names; power and water share the requirement icons) */
  const NEED_ICON = { beds: 'bed', seats: 'school', dining: 'restaurant', power: 'bolt', water: 'drop', wastewater: 'sewage' };
  /** U2: the needs strip (six gauges as rows, the binding line, Locate, the applicants line) now lives in the Students chip's popover; the ids are the UX pass's */
  function buildNeedsStrip() {
    const strip = el('div', 'hidden'); strip.id = 'needs-strip'; E.needEls = {};
    const gauges = el('div', 'needs-gauges');
    for (const k of ['beds', 'seats', 'dining', 'power', 'water', 'wastewater']) {
      const g = el('div', 'need sl'); g.dataset.key = k; const lab = el('div', 'need-label', (BSU.data && BSU.data.needs && BSU.data.needs[k] ? BSU.data.needs[k].label : k)); lab.prepend(icon(NEED_ICON[k] || 'info', 'sm')); const bar = el('div', 'bar'); const f = el('div', 'fill'); bar.appendChild(f); const val = el('div', 'need-val', '—');   // U6: each gauge leads with its glyph (the Sewage drain was the one the spec left undrawn)
      g.appendChild(lab); g.appendChild(bar); g.appendChild(val); gauges.appendChild(g); E.needEls[k] = { el: g, fill: f, val: val };
      g.addEventListener('click', function () { const s = stateOf(); const b = (BSU.data.needs[k] || {}).build; if (s && b) { closePopover(); M.openBuildMenu(s, { focus: b, pulse: true }); } });
      if (k === 'power' || k === 'water') { g.addEventListener('mouseenter', function () { const I = issuesApi(); if (I) I.pulse(k); }); g.addEventListener('mouseleave', function () { const I = issuesApi(); if (I) I.pulse(null); }); }   // issue spotlight pass: hovering the gauge pulses every unpowered / unwatered beacon
    }
    const ntext = el('button', 'needs-text'); ntext.id = 'needs-text'; ntext.type = 'button'; ntext.addEventListener('click', function () { const s = stateOf(); const b = ntext.dataset.build; if (s && b) { closePopover(); M.openBuildMenu(s, { focus: b, pulse: true }); } });
    const nloc = btn('needs-locate', 'Locate', 'small hidden', function () { const s = stateOf(); const fam = nloc.dataset.family; if (!s || !fam) return; const it = issueFirstOf(s, (issuesApi() && issuesApi().families()[fam]) || []); if (it) locateIssue(s, it); }); nloc.title = 'Ease the camera to the first building with this problem';
    const nrow = el('div', 'needs-row'); nrow.appendChild(ntext); nrow.appendChild(nloc);
    const apps = el('div', 'needs-apps', ''); apps.id = 'needs-apps';
    strip.appendChild(gauges); strip.appendChild(nrow); strip.appendChild(apps); E['needs-locate'] = nloc; E['needs-strip'] = strip; E['needs-text'] = ntext; E['needs-apps'] = apps;
    return strip;
  }
  /** U2: the goal pill (at rest): a 24 px progress ring · "GOAL n" · the title · "2 / 5" · expand_more; click opens the goal card */
  function buildGoalPill() {
    const p = plainBtn('goal-pill', 'goal-pill surface-float sl hidden', function () { goalOpen(false); }); p.title = 'Your current goal (click for the card)';
    const ring = document.createElementNS(SVG_NS, 'svg'); ring.setAttribute('class', 'ring'); ring.setAttribute('viewBox', '0 0 24 24'); ring.setAttribute('aria-hidden', 'true');
    const tr = document.createElementNS(SVG_NS, 'circle'); tr.setAttribute('class', 'track'); tr.setAttribute('cx', '12'); tr.setAttribute('cy', '12'); tr.setAttribute('r', '9');
    const fl = document.createElementNS(SVG_NS, 'circle'); fl.setAttribute('class', 'fill'); fl.setAttribute('cx', '12'); fl.setAttribute('cy', '12'); fl.setAttribute('r', '9'); fl.setAttribute('stroke-dasharray', '56.5'); fl.setAttribute('stroke-dashoffset', '56.5');
    ring.appendChild(tr); ring.appendChild(fl); p.appendChild(ring);
    const k = el('span', 'kicker', 'Goal'); k.id = 'gp-kicker'; const t = el('span', 'ttl', ''); t.id = 'gp-title'; const n = el('span', 'count', ''); n.id = 'gp-count';
    const st = el('span', 'step hidden', ''); st.id = 'gp-step';   // goal steps pass: the current step, as the pill's second line
    p.appendChild(k); p.appendChild(t); p.appendChild(n); p.appendChild(icon('expand_more')); p.appendChild(st); E['gp-step'] = st;
    E['goal-pill'] = p; E['gp-kicker'] = k; E['gp-title'] = t; E['gp-count'] = n; E['gp-ring'] = fl; return p;
  }
  /** unstick pass: the Board's standing chip (progress.receivership): a deficit, the Board's deadline, receivership; a click opens the explanation */
  function buildBoardChip() {
    const b = plainBtn('board-chip', 'sl hidden', function () { const s = stateOf(); if (s) M.card(s, 'receiver', {}); });
    const ic = el('span', 'ic-w'); ic.appendChild(icon('hourglass')); const t = el('span', 't', ''); b.appendChild(ic); b.appendChild(t); b.appendChild(icon('chevron_right', 'go'));
    E['board-chip'] = b; E['board-chip-text'] = t; E['board-chip-icon'] = ic; return b;
  }
  function buildObjective() {
    // the goal card (U2; the UX pass's GOALS TRACKER ids are kept so progress / tests keep working): top-left under the bar, opened from the pill or by a goal change
    const c = el('div', 'goal-card hidden'); c.id = 'objective-card';
    const head = el('div', 'obj-head'); const portrait = el('canvas'); portrait.id = 'obj-portrait'; portrait.width = 64; portrait.height = 64;
    const col = el('div', 'obj-col'); const kick = el('div', 'obj-kicker', 'Goal'); kick.id = 'obj-kicker'; const title = el('div', null, ''); title.id = 'obj-title'; const text = el('div', null, ''); text.id = 'obj-text'; const why = el('div', 'hidden', ''); why.id = 'obj-why';
    col.appendChild(kick); col.appendChild(title); col.appendChild(text); col.appendChild(why);
    const openMs = function () { const s = stateOf(); if (!s || coach.step >= 0) return; M.openPanel(s.ui.panel === 'milestones' ? null : 'milestones'); };
    col.addEventListener('click', openMs); col.title = 'All milestones'; portrait.addEventListener('click', openMs);
    const fold = btn('btn-goal-collapse', null, 'icon', function () { goalCollapse(); }); fold.title = 'Fold to the pill'; fold.appendChild(icon('expand_less'));
    const dis = btn('btn-obj-dismiss', null, 'icon', function () { dismissGoal(); }); dis.title = 'Put this goal away (Menu → Milestones brings it back)'; dis.appendChild(icon('close'));
    head.appendChild(portrait); head.appendChild(col); head.appendChild(fold); head.appendChild(dis);
    const progRow = el('div', 'obj-prog-row'); const prog = el('div', 'bar'); prog.id = 'obj-progress'; const fill = el('div', 'fill'); prog.appendChild(fill); const count = el('span', null, ''); count.id = 'obj-count'; progRow.appendChild(prog); progRow.appendChild(count);
    const acts = el('div', 'obj-actions');
    // goal steps pass: the steps of the goal (an ordered list under the goal text); #btn-obj-build is the current step's one button (it sits in that step's row; in .obj-actions, hidden, while no step has a button)
    const steps = el('ol', 'obj-steps hidden'); steps.id = 'obj-steps'; steps.setAttribute('aria-label', 'Steps'); steps.setAttribute('role', 'list');   // role: a list without markers keeps its list semantics in Safari
    const build = btn('btn-obj-build', 'Build it', 'gold small', function () { stepClick(); }); build.title = 'Take me to the next step';
    const showme = btn('btn-showme', 'Show me', '', function () { objShowMe(); });
    const post = btn('btn-postcard-obj', 'Postcard', 'hidden', function () { postcard(stateOf()); });
    acts.appendChild(build); acts.appendChild(showme); acts.appendChild(post);
    const next = el('div', 'obj-next hidden', ''); next.id = 'obj-next';
    // unstick pass: the game is paused and this goal is waiting on the clock (its steps are done, or the next goal is on its way): say so, with the one button that goes on
    const paused = el('div', 'obj-paused hidden'); paused.id = 'obj-paused'; paused.setAttribute('role', 'status'); const pausedT = el('span', null, ''); paused.appendChild(icon('pause')); paused.appendChild(pausedT);
    const resume = btn('btn-obj-resume', 'Resume', 'gold small', function () { const s = stateOf(); if (s) M.setSpeed(s, 1); }); resume.title = 'Run the clock (Space)'; paused.appendChild(resume);
    E['obj-paused'] = paused; E['obj-paused-text'] = pausedT; E['btn-obj-resume'] = resume;
    const bg = el('div', 'row hidden', ''); bg.id = 'obj-background'; const bub = el('div', 'hidden', ''); bub.id = 'speech-bubble';
    c.addEventListener('mouseenter', function () { goal.hover = true; }); c.addEventListener('mouseleave', function () { goal.hover = false; goal.until = clock + M._goalCollapseMs; });   // hover holds the card; leaving restarts its 10 s
    c.appendChild(bub); c.appendChild(head); c.appendChild(steps); c.appendChild(paused); c.appendChild(progRow); c.appendChild(acts); c.appendChild(next); c.appendChild(bg);
    E['obj-steps'] = steps;
    E['objective-card'] = c; E['obj-portrait'] = portrait; E['obj-kicker'] = kick; E['obj-title'] = title; E['obj-text'] = text; E['obj-why'] = why; E['obj-progress'] = prog; E['obj-prog-row'] = progRow; E['obj-fill'] = fill; E['obj-count'] = count; E['obj-actions'] = acts;
    E['btn-obj-build'] = build; E['btn-showme'] = showme; E['btn-postcard-obj'] = post; E['btn-obj-dismiss'] = dis; E['btn-goal-collapse'] = fold; E['obj-next'] = next; E['obj-background'] = bg; E['speech-bubble'] = bub;
    // U3: the student voice is a dialog like the cards: #voice-card is its scrim host, #voice-dialog the card (Decline = the dismiss action, Esc)
    const v = el('div', 'hidden'); v.id = 'voice-card'; const vd = el('div', 'card voice-dialog'); vd.id = 'voice-dialog'; const vh = el('div', 'card-kicker', 'Student voice'); const vs = el('div', 'voice-student card-title', ''); const vt = el('div', 'card-body'); vt.id = 'voice-text'; const vp = el('div', 'card-body voice-payoff', ''); vp.id = 'voice-payoff';
    const va = el('div', 'card-actions'); const acc = btn('btn-voice-accept', 'Accept', 'primary', function () { answerVoice(true); }); const dec = btn('btn-voice-decline', 'Decline', '', function () { answerVoice(false); }); va.appendChild(dec); va.appendChild(acc);
    vd.appendChild(vh); vd.appendChild(vs); vd.appendChild(vt); vd.appendChild(vp); vd.appendChild(va); v.appendChild(vd);
    E['voice-card'] = v; E['voice-dialog'] = vd; E['voice-student'] = vs; E['voice-text'] = vt; E['voice-payoff'] = vp; E['btn-voice-accept'] = acc; E['btn-voice-decline'] = dec;
    const ms = el('div', 'hidden'); ms.id = 'milestones-card'; const mh = el('div', 'card-kicker', 'Next milestones'); ms.appendChild(mh); E.msRows = [];
    for (let k = 0; k < 3; k++) { const r = el('div', 'ms-row'); const n = el('span', 'ms-name', ''); const b = el('div', 'bar'); const f = el('div', 'fill'); b.appendChild(f); const cnt = el('span', 'ms-count', ''); r.appendChild(n); r.appendChild(b); r.appendChild(cnt); ms.appendChild(r); E.msRows.push({ row: r, name: n, fill: f, count: cnt }); }
    E['milestones-card'] = ms;
    return [c, v, ms];
  }
  /** U2: the decision toast is a snackbar in the lane: bold lead · No (text) · Yes (tonal) · the countdown as a 3 px primary line along the bottom edge */
  function buildToast() {
    const t = el('div', 'snackbar decision hidden'); t.id = 'decision-toast';
    const tx = el('div', 'notif-text', ''); tx.id = 'dt-text'; const bar = el('div', 'countdown'); bar.id = 'dt-countdown'; const fill = el('div', 'fill'); bar.appendChild(fill);
    const opts = el('div', 'hidden'); opts.id = 'dt-options';   // football pass D: one button per engine option (label, win probability, delta); the yes/no row hides while it shows
    const acts = el('div', 'acts'); const n = btn('btn-dt-no', 'No', 'text', function () { if (toast) answerToast(toast.id, 'no'); }); const y = btn('btn-dt-yes', 'Yes', '', function () { if (toast) answerToast(toast.id, 'yes'); });
    const ky = el('span', 'key', 'Y'), kn = el('span', 'key', 'N'); y.appendChild(ky); n.appendChild(kn); acts.appendChild(n); acts.appendChild(y);
    const foot = el('div', 'hidden'); foot.id = 'dt-foot';
    t.appendChild(tx); t.appendChild(opts); t.appendChild(acts); t.appendChild(foot); t.appendChild(bar);
    E['decision-toast'] = t; E['dt-text'] = tx; E['dt-options'] = opts; E['dt-foot'] = foot; E['dt-countdown'] = bar; E['dt-fill'] = fill; E['btn-dt-yes'] = y; E['btn-dt-no'] = n; E['dt-actions'] = acts; return t;
  }
  /** U3: the inspect card (bottom-left above the lane): sprite · title + sub · collapse chevron · ✕; rows; actions. Collapsed (.collapsed) it is a one-line pill (sprite, title, chevron up, ✕) that re-expands on a click */
  function buildInspect() {
    const p = el('div', 'panel side inspect-card hidden'); p.id = 'inspect';
    const head = el('div', 'insp-head'); const sprite = el('canvas'); sprite.id = 'insp-sprite'; sprite.width = 64; sprite.height = 64;
    const col = el('div', 'insp-col'); const title = el('div', null, ''); title.id = 'insp-title'; const sub = el('div', null, ''); sub.id = 'insp-sub'; const meta = el('div', null, ''); meta.id = 'insp-meta'; col.appendChild(title); col.appendChild(meta); col.appendChild(sub);   // U5: the pill's one-line meta (hidden while the card is open)
    const fold = btn('btn-insp-collapse', null, 'icon', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); M.collapseInspect(); }); fold.title = 'Collapse'; const less = icon('expand_less', 'hidden'), more = icon('expand_more'); fold.appendChild(more); fold.appendChild(less);
    const close = btn('btn-insp-close', null, 'icon', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); M.closeInspect(); }); close.title = 'Close (Esc)'; close.appendChild(icon('close'));
    head.appendChild(sprite); head.appendChild(col); head.appendChild(fold); head.appendChild(close);
    const body = el('div', 'rows'); body.id = 'insp-body'; const acts = el('div', 'insp-actions'); acts.id = 'insp-actions';
    p.appendChild(head); p.appendChild(body); p.appendChild(acts);
    p.addEventListener('click', function () { if (inspCollapsed) M.collapseInspect(false); });
    E.inspect = p; E['insp-title'] = title; E['insp-sub'] = sub; E['insp-meta'] = meta; E['btn-insp-collapse'] = fold; E['insp-fold-more'] = more; E['insp-fold-less'] = less; E['btn-insp-close'] = close; E['insp-sprite'] = sprite; E['insp-body'] = body; E['insp-actions'] = acts; return p;
  }
  function buildPopover() {
    const p = el('div', 'hidden'); p.id = 'popover'; const t = el('div', null, ''); t.id = 'pop-title'; p.appendChild(t); E.popLines = [];
    for (let k = 0; k < L.popLines; k++) { const l = el('div', 'pop-line'); const a = el('span', 'k', ''), b = el('span', 'v', ''); l.appendChild(a); l.appendChild(b); p.appendChild(l); E.popLines.push({ row: l, k: a, v: b }); }
    const n = el('div', null, ''); n.id = 'pop-next'; p.appendChild(n); const x = btn('btn-pop-close', null, 'icon', function () { closePopover(); }); x.title = 'Close (Esc)'; x.appendChild(icon('close')); p.appendChild(x);
    E.popover = p; E['pop-title'] = t; E['pop-next'] = n; return p;
  }
  /** U4: the palette is the collapsed Build sheet (a bottom sheet: handle row with the expand and close icons, the category tabs, the card scroller, bulldoze + info at the right); hidden at rest, the FAB / G open it, Esc or its ✕ closes it */
  function buildPalette() {
    const p = el('div', 'hidden bottom-sheet'); p.id = 'palette'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Build');
    const hr = el('div', 'handle-row'); const handle = handleBtn('pal-handle', 'Expand the build sheet (Shift+G)'); hr.appendChild(handle);
    const corner = el('div', 'corner');
    const bmBtn = iconBtn('btn-build-menu', 'open_in_full', 'Expand to the full build sheet (Shift+G)', function () { const s = stateOf(); if (!s) return; if (bm.open) M.collapseBuildSheet(); else M.openBuildMenu(s, {}); });
    const close = iconBtn('btn-palette-close', 'close', 'Close the Build sheet (Esc)', function () { M.openPalette(false); });
    corner.appendChild(bmBtn); corner.appendChild(close); hr.appendChild(corner);
    const tabs = el('div'); tabs.id = 'palette-tabs'; tabs.setAttribute('role', 'tablist');
    const row = el('div', 'pal-row'); const items = el('div'); items.id = 'palette-items';
    const side = el('div', 'palette-side');
    const bull = iconBtn('btn-bulldoze', 'delete', 'Bulldoze (X)', function () { const s = stateOf(); const t = s && s.ui.tool; M.selectTool(s, t && t.id === 'bulldoze' ? null : 'bulldoze'); });
    const info = iconBtn('btn-palette-info', 'info', 'How the build sheet works (opens How to play)', function () { M.openPanel('howto'); });
    // palette pass: the card row scrolls sideways (no scrollbar; a mouse wheel scrolls it, the edges fade while there is more to see)
    try { items.addEventListener('scroll', function () { paletteFade(); }); items.addEventListener('wheel', function (ev) { if (items.scrollWidth <= items.clientWidth + 1 || Math.abs(fin(ev.deltaX, 0)) >= Math.abs(fin(ev.deltaY, 0))) return; items.scrollLeft += ev.deltaY; ev.preventDefault(); }, { passive: false }); } catch (e) { /* stub */ }
    side.appendChild(bull); side.appendChild(info); row.appendChild(items); row.appendChild(side);
    p.appendChild(hr); p.appendChild(tabs); p.appendChild(row);
    E.palette = p; E['palette-tabs'] = tabs; E['palette-items'] = items; E['btn-bulldoze'] = bull; E['btn-palette-info'] = info; E['btn-build-menu'] = bmBtn; E['btn-palette-close'] = close; E['pal-handle'] = handle; E.tabEls = {}; E.itemEls = {}; return p;
  }
  /** U4: the sheet's drag handle: a click toggles collapsed / expanded; a drag of 24 px up expands, down collapses (down from the collapsed sheet closes it) */
  function handleBtn(id, title) {
    const h = plainBtn(id, 'sheet-handle', null); h.title = title; h.setAttribute('aria-label', title); h.appendChild(el('span', 'handle'));
    let y0 = null, dragged = false;
    const toggle = function () { const s = stateOf(); if (!s) return; if (bm.open) M.collapseBuildSheet(); else M.openBuildMenu(s, {}); };
    try {
      h.addEventListener('pointerdown', function (ev) { y0 = fin(ev.clientY, 0); dragged = false; });
      h.addEventListener('pointerup', function (ev) {
        if (y0 === null) return; const dy = fin(ev.clientY, 0) - y0; y0 = null;
        if (Math.abs(dy) >= 24) { dragged = true; const s = stateOf(); if (dy < 0) { if (!bm.open && s) M.openBuildMenu(s, {}); } else if (bm.open) M.collapseBuildSheet(); else M.openPalette(false); }
      });
      h.addEventListener('click', function () { if (dragged) { dragged = false; return; } toggle(); });
    } catch (e) { /* stub */ }
    return h;
  }
  /** U2: the gold Build FAB (bottom-right): construction icon · "Build" · key cap G; toggles the Build sheet; hidden while the sheet, a panel, a card or the build menu is open */
  function buildFab() {
    const f = plainBtn('fab-build', 'fab sl hidden', function () { M.togglePalette(); }); f.title = 'Build (G)';
    f.appendChild(icon('construction')); f.appendChild(el('span', 'label', 'Build')); f.appendChild(el('span', 'key', 'G'));
    E['fab-build'] = f; return f;
  }
  function buildTitle() {
    const t = el('div', 'hidden'); t.id = 'title';
    const box = el('div', 'title-box');
    const kicker = el('div', 'title-kicker', 'A campus builder in the swamp');
    const name = el('h1', null, 'BAYOU STATE'); name.id = 'title-name';
    const tag = el('div', null, 'Build a university in the swamp. Keep it above water.'); tag.id = 'title-tag';   // framing pass: the one-line subtitle for a first-time visitor
    const hint = el('div', 'title-hint', 'Best on a laptop in Chrome or Safari');   // shown by CSS only under 900 px wide or on a touch-only device; never blocks play
    const charter = btn('btn-charter', 'Charter the university', 'primary big', function () { charterClick(); });
    const cont = btn('btn-continue', 'Continue', '', function () { call('audio', 'unlock'); call('session', 'continue_'); }); cont.disabled = true;
    const help = el('div', 'title-row title-help');   // U5: Continue · How to play · About · Settings, one row of text buttons
    const howBtn = btn('btn-title-howto', 'How to play', '', function () { M.openPanel('howto'); });
    const aboutBtn = btn('btn-title-about', 'About this build', '', function () { M.openPanel('about'); });
    const row = el('div', 'title-row title-seedrow');
    const seedLab = el('label', 'of seed-label'); seedLab.appendChild(el('span', 'of-l', 'Seed')); const seed = el('input'); seed.id = 'title-seed'; seed.type = 'text'; seed.placeholder = 'random'; seed.setAttribute('inputmode', 'numeric'); seed.setAttribute('autocomplete', 'off');
    seed.addEventListener('focus', function () { focusedInput = seed; }); seed.addEventListener('blur', function () { if (focusedInput === seed) focusedInput = null; });
    seedLab.appendChild(seed);
    const ts = btn('btn-title-settings', 'Settings', '', function () { M.openPanel('settings'); });
    help.appendChild(cont); help.appendChild(howBtn); help.appendChild(aboutBtn); help.appendChild(ts);
    const tm = btn('btn-title-mute', null, 'icon', function () { toggleMute(); }); tm.title = 'Mute (Shift+M)'; const tmOn = icon('volume_up'), tmOff = icon('volume_off', 'hidden'); tm.appendChild(tmOn); tm.appendChild(tmOff); E['btn-title-mute-on'] = tmOn; E['btn-title-mute-off'] = tmOff;
    row.appendChild(seedLab); row.appendChild(tm);
    const sz = el('div', 'title-size'); sz.appendChild(el('span', 'title-size-label', 'Display size')); const szs = el('div', 'seg'); const szn = el('div', 'seg-note hidden', '');   // P5: Compact 100 / Comfortable 115 / Large 130 / Auto
    SIZE_CHOICES.forEach(function (c) { const b = btn('btn-size-' + c[0], c[1], 'seg-btn', function () { M.setUiScale(c[2]); refreshTitleSize(); }); b.dataset.scale = String(c[2]); if (c[3]) b.appendChild(el('span', 'pct', c[3])); b.title = c[2] === 'auto' ? 'Pick the size from this window (1366 px and up: 115 %, 1680 px and up: 130 %)' : c[1] + ' (' + c[3] + ')'; szs.appendChild(b); });
    sz.appendChild(szs); sz.appendChild(szn);
    const campus = el('canvas', 'hidden'); campus.id = 'title-campus'; campus.width = 320; campus.height = 200;
    const foot = el('div', 'title-foot', 'Louisiana. One ridge. Mind the water.');
    box.appendChild(kicker); box.appendChild(name); box.appendChild(tag); box.appendChild(hint); box.appendChild(charter); box.appendChild(help); box.appendChild(row); box.appendChild(sz); box.appendChild(campus); box.appendChild(foot);
    t.appendChild(box);
    E.title = t; E['title-name'] = name; E['title-tag'] = tag; E['btn-charter'] = charter; E['btn-continue'] = cont; E['title-seed'] = seed; E['btn-title-settings'] = ts; E['btn-title-mute'] = tm; E['title-hint'] = hint; E['btn-title-howto'] = howBtn; E['btn-title-about'] = aboutBtn; E['title-campus'] = campus; E['title-size'] = sz; E['title-size-note'] = szn; return t;
  }
  /** U3: #panels is the layer over the map (pointer-events none) that holds the Menu side sheet (#menu-sheet) and the kitchen's Edit menu dialog (#menu-overlay) */
  function buildPanelsHost() { const p = el('div'); p.id = 'panels'; E.panels = p; p.appendChild(buildSheet()); p.appendChild(buildMenuOverlay()); return p; }
  /** U3: the Menu side sheet. Head: back arrow (panel state only) · title · ✕. Body: the list state (#sheet-list, the ten list items) and the registered panels' hosts (#panel-<name>, one visible at a time), scrolling inside the sheet */
  function buildSheet() {
    const sh = el('aside', 'side-sheet hidden'); sh.id = 'menu-sheet'; sh.setAttribute('aria-label', 'Menu');
    const head = el('div', 'sheet-head'); head.id = 'sheet-head';
    const back = btn('btn-sheet-back', null, 'icon hidden', function () { M.panelBack(); }); back.title = 'Back to the menu'; back.appendChild(icon('arrow_back'));
    const title = el('div', 'title', 'Menu'); title.id = 'sheet-title';
    const close = btn('btn-sheet-close', null, 'icon', function () { M.openPanel(null); }); close.title = 'Close (Esc)'; close.appendChild(icon('close'));
    head.appendChild(back); head.appendChild(title); head.appendChild(close);
    const body = el('div', 'sheet-body'); body.id = 'sheet-body';
    const list = el('div', 'menu-list'); list.id = 'sheet-list'; body.appendChild(list);
    list.appendChild(menuItem('btn-budget', 'Budget', 'Income, expenses, tuition and faculty', 'B', 'paid', function () { M.openPanel('budget'); }));
    list.appendChild(menuItem('btn-season', 'Season', 'Schedule, roster, the coach', 'N', 'football', function () { M.openPanel('season'); }));
    const storm = menuItem('btn-storm', 'Storm', 'Board up, sandbags, pumps, shelters', 'T', 'cyclone', function () { M.openPanel('storm'); }); const dot = el('span', 'dot'); storm.appendChild(dot); E['btn-storm-dot'] = dot; list.appendChild(storm);
    list.appendChild(menuItem('btn-land', 'Land Office', 'Buy the next section of state land', 'O', 'landscape', function () { M.openPanel('land'); }));   // L2: the Land Office (a deed)
    list.appendChild(menuItem('btn-almanac', 'Almanac', 'The year so far, by month', '', 'calendar', function () { M.openPanel('almanac'); }));
    list.appendChild(menuItem('btn-milestones', 'Milestones', 'Every goal, done and to come', 'L', 'flag', function () { M.openPanel('milestones'); }));
    list.appendChild(menuItem('btn-log', 'Log', 'The last 30 news lines', '', 'list', function () { M.openPanel('log'); }));
    list.appendChild(el('div', 'divider'));
    list.appendChild(menuItem('btn-settings', 'Settings', '', '', 'settings', function () { M.openPanel('settings'); }));
    list.appendChild(menuItem('btn-howto', 'How to play', '', '', 'help', function () { M.openPanel('howto'); }));
    list.appendChild(menuItem('btn-about', 'About this build', '', '', 'info', function () { M.openPanel('about'); }));
    sh.appendChild(head); sh.appendChild(body);
    E['menu-sheet'] = sh; E['sheet-head'] = head; E['btn-sheet-back'] = back; E['sheet-title'] = title; E['btn-sheet-close'] = close; E['sheet-body'] = body; E['sheet-list'] = list;
    return sh;
  }
  /** menu layout pass: the Edit menu overlay (a 64-rem panel centred over the map, the existing panel chrome + close button): title, live summary, presets, "x / cap" count, the inline reason line, the dish grid, the note. Built once; syncMenuOverlay updates it in place */
  function buildMenuOverlay() {
    const p = el('div', 'panel menu-overlay hidden'); p.id = 'menu-overlay';
    const head = el('div', 'panel-head'); const x = btn('btn-menu-close', null, 'icon', function () { M.closeMenuEditor(); }); x.appendChild(icon('close')); x.title = 'Close (Esc)'; head.appendChild(x);
    const title = el('div', 'panel-title', 'Menu'); title.id = 'menu-title';
    const sum = el('div', 'menu-sum', ''); sum.id = 'menu-sum';
    const bar = el('div', 'mo-bar'); const pre = el('div', 'menu-presets'); pre.id = 'menu-presets';
    const count = el('div', 'mo-count', ''); count.id = 'menu-count';
    bar.appendChild(pre); bar.appendChild(count);
    const reason = el('div', 'mo-reason', ''); reason.id = 'menu-reason';
    const grid = el('div', 'menu-grid'); grid.id = 'menu-grid';
    const note = el('div', 'menu-note', ''); note.id = 'menu-note';
    const how = el('div', 'mo-how'); how.id = 'menu-how'; how.appendChild(el('div', 'k', 'How this works'));
    how.appendChild(el('div', 'mo-how-t', 'Each dish has a cost per plate, a prep time and an appeal; the menu uses their averages. Cost is what the kitchen spends on every meal, so it comes straight out of the budget each month. Prep is how long a plate takes: a slower menu feeds fewer students a day, which cuts dining capacity. Appeal makes nearby students happier and brings in a few more applicants.'));
    const delta = el('div', 'mo-delta', ''); delta.id = 'menu-delta';
    const therm = el('div', 'mo-therm'); therm.id = 'menu-therm'; const thl = el('span', 'mo-therm-l', 'Appeal'); const tk = el('span', 'mo-track'); const tf = el('span', 'mo-fill'); tf.id = 'menu-fill'; tk.appendChild(tf); const tn = el('span', 'mo-therm-n', ''); tn.id = 'menu-therm-n'; therm.appendChild(thl); therm.appendChild(tk); therm.appendChild(tn);
    p.appendChild(head); p.appendChild(title); p.appendChild(sum); p.appendChild(how); p.appendChild(delta); p.appendChild(therm); p.appendChild(bar); p.appendChild(reason); p.appendChild(grid); p.appendChild(note);
    E['menu-overlay'] = p; E['btn-menu-close'] = x; E['menu-title'] = title; E['menu-sum'] = sum; E['menu-how'] = how; E['menu-delta'] = delta; E['menu-therm'] = therm; E['menu-fill'] = tf; E['menu-therm-n'] = tn; E['menu-presets'] = pre; E['menu-count'] = count; E['menu-reason'] = reason; E['menu-grid'] = grid; E['menu-note'] = note; return p;
  }
  function buildChips() {
    const perf = el('div', 'chip hidden', ''); perf.id = 'perf-chip'; const pm = el('div', 'chip hidden', 'Performance mode'); pm.id = 'perfmode-chip';
    const h = el('div', 'hidden'); h.id = 'hint'; const ht = el('span', null, ''); const ha = btn('btn-hint-action', '', 'small hidden', function () { if (hint && hint.action && typeof hint.action.fn === 'function') { hint.action.fn(stateOf()); } hideHint(); }); h.appendChild(ht); h.appendChild(ha);
    const skip = btn('btn-skip', 'Skip', 'hidden', function () { skipNow(); }); skip.appendChild(icon('skip_next', 's20'));
    // undo pass: the Undo chip (above the palette, bottom-left) — shown for the undo window after any placement or drag run; click = Ctrl+Z
    const uc = btn('undo-chip', '', 'hidden', function () { doUndo(stateOf()); }); const ucMain = el('span', 'uc-main', ''); const ucBar = el('span', 'uc-bar'); const ucFill = el('span', 'uc-fill'); ucBar.appendChild(ucFill);
    uc.appendChild((function () { const g = el('span', 'uc-glyph'); g.appendChild(icon('undo', 's20')); return g; })()); uc.appendChild(ucMain); uc.appendChild(el('span', 'key', 'Ctrl+Z')); uc.appendChild(ucBar);
    E['undo-chip'] = uc; E['undo-main'] = ucMain; E['undo-fill'] = ucFill;
    const hc = btn('hud-chip', 'HUD hidden · H', 'chip hidden', function () { M.setHudMode('full'); }); hc.title = 'Show the HUD again (H or Shift+H)'; E['hud-chip'] = hc;   // hud + zoom pass / U2: H hides, Shift+H or H restores
    E['perf-chip'] = perf; E['perfmode-chip'] = pm; E.hint = h; E['hint-text'] = ht; E['btn-hint-action'] = ha; E['btn-skip'] = skip; return [perf, pm, h, skip, uc, hc];
  }
  function buildCards() { const c = el('div', 'hidden'); c.id = 'cards'; E.cards = c; return c; }
  function buildLabels() {
    const g = el('div', 'hidden'); g.id = 'ghost-label'; const g1 = el('div', 'l1', ''), g2 = el('div', 'l2', ''); g.appendChild(g1); g.appendChild(g2);
    const tt = el('div', 'hidden'); tt.id = 'tooltip';
    E['ghost-label'] = g; E['ghost-l1'] = g1; E['ghost-l2'] = g2; E.tooltip = tt; return [g, tt];
  }

  /** once per page load: the whole HUD inside #app (guarded by #hud), listeners, subscriptions */
  M.init = function (state) {
    if (E.hud) return;
    inited = true; root = state || null;
    let app = null; try { app = document.getElementById('app'); } catch (e) { app = null; }
    if (!app) { uerr('init', new Error('#app missing')); return; }
    E.app = app;
    let world = null; try { for (let k = 0; k < app.children.length; k++) if (app.children[k] && app.children[k].id === 'world') { world = app.children[k]; break; } } catch (e) { world = null; }
    if (!world) { world = el('canvas', 'world'); world.id = 'world'; world.setAttribute('tabindex', '0'); app.appendChild(world); }
    E.world = world;
    const hud = el('div'); hud.id = 'hud'; E.hud = hud;
    hud.appendChild(buildTopbar()); hud.appendChild(buildAlert()); hud.appendChild(buildGoalPill()); hud.appendChild(buildBoardChip());
    buildObjective().forEach(function (x) { hud.appendChild(x); });
    buildPopovers().forEach(function (x) { hud.appendChild(x); });
    // U2: the snackbar lane (bottom centre): the Dismiss-all button, the news / notification stack (at most two), the decision snackbar
    const lane = el('div'); lane.id = 'snack-lane'; E['snack-lane'] = lane;
    const nd = btn('notif-dismiss', 'Dismiss all (Esc)', 'small hidden', function () { M.dismissNotifs(); }); nd.title = 'Clear every notification and queued news line (the Log keeps them)'; lane.appendChild(nd); E['notif-dismiss'] = nd;
    const notes = el('div'); notes.id = 'notifications'; E.notifications = notes; lane.appendChild(notes);
    lane.appendChild(buildToast()); hud.appendChild(lane);
    hud.appendChild(buildInspect());
    buildLabels().forEach(function (x) { hud.appendChild(x); });
    hud.appendChild(buildPopover()); hud.appendChild(buildPalette()); hud.appendChild(buildFab()); hud.appendChild(buildBuildMenu()); hud.appendChild(buildCards());
    buildChips().forEach(function (x) { hud.appendChild(x); });
    hud.appendChild(buildCoach());
    hud.addEventListener('pointerdown', function (ev) { try { hudPointerDown(ev); } catch (e) { uerr('hud:down', e); } }, true);   // U2: a press anywhere outside the open popover / goal card closes it
    app.appendChild(hud); app.appendChild(buildPanelsHost()); app.appendChild(buildTitle());
    try { call('render', 'attachMinimap', E.minimap); } catch (e) { uerr('init:minimap', e); }
    attachInput(world);
    subscribe();
    registerBuiltins();
    try { const raw = window.localStorage.getItem('bsu.settings'); const o = raw ? JSON.parse(raw) : null; applyScale(o && o.uiScale != null ? o.uiScale : 'auto'); } catch (e) { try { applyScale('auto'); } catch (e2) { /* stub */ } }   // the title screen is scaled too; nothing stored (first run) = the smart default for this window
    fitTopbar();
  };
  /** the app bar must never push its right cluster off-screen. U2: the CSS container query hides the stat labels, the cap suffix and the weather
   *  line under 118 rem of bar width; this is the JS backstop for the rest, re-measured from scratch on every resize / scale change:
   *  1 `tight` collapses the brand to its mark, 2 `bare` hides the labels and the weather line even where the container query did not fire.
   *  A once-a-second check only ever escalates (cash growing a digit) */
  let fitLevel = 0, fitAt = 0;
  function fitTopbar() {
    try {
      const tb = E.topbar; if (!tb || typeof tb.scrollWidth !== 'number' || typeof tb.clientWidth !== 'number' || !tb.clientWidth) return;
      const set = function (n) { cls(tb, 'tight', n >= 1); cls(tb, 'bare', n >= 2); fitLevel = n; };
      set(0); let n = 0;
      while (n < 2 && tb.scrollWidth > tb.clientWidth + 1) set(++n);
    } catch (e) { /* stub */ }
  }
  // ---- UI scale (UI scale pass): html{font-size:calc(10px * var(--ui-scale))} and every CSS length is rem, so the layout math and every
  // getBoundingClientRect() (coach spotlights, ghost label, tooltips) stay in real viewport pixels at 90 / 100 / 115 / 130 %
  const UI_SCALES = [0.9, 1, 1.15, 1.3], MM_BASE = 200;
  /** the minimap canvas's backing size: 200 px × the UI scale × the device pixel ratio (≤ 2, render's cap), so render draws it at device resolution; the CSS box stays 20 rem */
  function mmPx(eff) { let d = 1; try { d = Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1)); } catch (e) { d = 1; } return Math.round(MM_BASE * eff * d); }
  /** P5 Display size choices (title screen): the three presets the plan names + Auto (= the viewport default below) */
  const SIZE_CHOICES = [['compact', 'Compact', 1, '100\u00a0%'], ['comfortable', 'Comfortable', 1.15, '115\u00a0%'], ['large', 'Large', 1.3, '130\u00a0%'], ['auto', 'Auto', 'auto', '']];
  let appliedScale = 1, effScale = 1, uiMode = 'auto';   // the chosen factor / what the window can actually hold / 'auto' or the explicit factor
  function scaleOf(v) { v = Number(v); if (!Number.isFinite(v) || v <= 0) return 1; if (v > 3) v /= 100; let b = 1; for (const c of UI_SCALES) if (Math.abs(c - v) < Math.abs(b - v)) b = c; return b; }
  /** P5 smart default by window width: < 1366 → 100 %, 1366–1679 → 115 %, ≥ 1680 → 130 % (effectiveScale still caps it to what the window holds) */
  function autoScaleFor(w) { w = fin(w, 1280); return w >= 1680 ? 1.3 : w >= 1366 ? 1.15 : 1; }
  function isAuto(v) { return v == null || v === 'auto'; }
  function wantScale(v) { return isAuto(v) ? autoScaleFor(window.innerWidth) : scaleOf(v); }
  /** a bigger-than-100 % UI is limited to what the window can hold (a 1280×800 laptop tops out near 114 %): the HUD columns must never collide, and never shrink below 100 % */
  function effectiveScale(sc) {
    if (sc <= 1) return sc;
    const cap = Math.min(fin(window.innerWidth, 1280) / 1100, fin(window.innerHeight, 800) / 700);
    return Math.round(Math.max(1, Math.min(sc, cap)) * 1000) / 1000;
  }
  function applyScale(v) {
    const auto = isAuto(v), sc = wantScale(v), eff = effectiveScale(sc), mode = auto ? 'auto' : sc;
    const changed = eff !== effScale || sc !== appliedScale || mode !== uiMode; appliedScale = sc; effScale = eff; uiMode = mode;
    if (!dom()) return;
    try { const de = document.documentElement; if (de && de.style && typeof de.style.setProperty === 'function') de.style.setProperty('--ui-scale', String(eff)); } catch (e) { /* stub */ }
    try { const c = E.minimap; if (c) { const px = mmPx(eff); if (c.width !== px) { c.width = px; c.height = px; } } } catch (e) { /* stub */ }
    try { cls(E.hud, 'short', fin(window.innerHeight, 800) < eff * 760); } catch (e) { /* stub */ }   // P5: a short window drops the goal card's flavour text and "next up" line so the card never runs down into the lane
    if (changed) { fitTopbar(); refreshTitleSize(); try { coach.layoutAt = -1e9; const st = stateOf(); if (st && coach.step >= 0) layoutCoach(st); } catch (e) { /* stub */ } }
  }
  /** title screen "Display size" row: the active button follows the stored mode, the note says what Auto picked / what the window limited */
  function refreshTitleSize() {
    try {
      const box = E['title-size']; if (!box) return;
      for (const b of box.children[1].children) { const d = b.dataset.scale; cls(b, 'active', d === 'auto' ? uiMode === 'auto' : uiMode !== 'auto' && Number(d) === appliedScale); b.setAttribute('aria-pressed', b.classList.contains('active') ? 'true' : 'false'); }
      const note = E['title-size-note']; const lim = effScale < appliedScale - 0.005;
      const txt = uiMode === 'auto' ? 'Auto picks ' + Math.round(effScale * 100) + '\u00a0% for this window.' : lim ? 'Limited to ' + Math.round(effScale * 100) + '\u00a0% by this window size.' : '';
      if (note) { setText(note, txt); show(note, !!txt); }
    } catch (e) { /* stub */ }
  }
  /** the chosen factor (1 = 100 %), snapped to the four offered sizes; M.uiScaleEffective() is what the window allows */
  M.uiScale = function () { return appliedScale; };
  M.uiScaleEffective = function () { return effScale; };
  /** P5: 'auto' (the viewport default) or the explicit factor; M.autoScaleFor(width) is the default's table */
  M.uiScaleMode = function () { return uiMode; };
  M.autoScaleFor = autoScaleFor;
  /** Settings → UI size: remember it (state.ui.settings + localStorage) and apply it now */
  M.setUiScale = function (v) { try { const sc = isAuto(v) ? 'auto' : scaleOf(v); M.settings().uiScale = sc; M.saveSettings(); applyScale(sc); return appliedScale; } catch (e) { uerr('setUiScale', e); return appliedScale; } };

  // ---- HUD visibility (U2; the hud + zoom pass's modes folded) -----------------------------------------------------------------
  // One at-rest state. H hides everything but the decision snackbar, cards, chips and the coach (screenshots); Shift+H or H restores.
  // Not a setting any more: migrateSettings reads the old settings.hudMode once ('hidden' → hidden, anything else → nothing) and drops
  // it with hudCollapsed; #hud[data-hud=full|hidden] drives the CSS.
  function hudModeOf() { return hudModeNow; }
  /** the mode the HUD is drawn in right now: the coach-mark tour always runs in full (its spotlights point at HUD elements) */
  function hudEffective() { return coach.step >= 0 ? 'full' : hudModeOf(); }
  M.hudMode = function () { return hudModeOf(); };
  M.hudModes = function () { return HUD_MODES.slice(); };
  M.setHudMode = function (mode) { try { if (HUD_MODES.indexOf(mode) < 0) return hudModeOf(); hudModeNow = mode; const s = stateOf(); if (s && dom()) updateHud(s); return mode; } catch (e) { uerr('setHudMode', e); return hudModeOf(); } };
  /** H: full ↔ hidden (`dir` is kept for the API; a two-state cycle reads the same either way) */
  M.cycleHud = function (dir) { void dir; const n = hudModeNow === 'hidden' ? 'full' : 'hidden'; M.setHudMode(n); const s = stateOf(); if (s && dom() && !BSU.headlessMode) hudHint(s, n === 'hidden' ? 'HUD hidden · H or Shift+H brings it back' : ''); return n; };
  /** a short, replaceable hint for the mode just chosen (M.hint is once-per-save; this one must follow every press) */
  function hudHint(s, t) { if (!t) { if (hint && hint.hud) hideHint(); return; } hint = { until: clock + 3500, untilTick: tickOf(s) + L.hintTicks, action: null, text: t, hud: true }; setText(E['hint-text'], t); show(E['btn-hint-action'], false); show(E.hint, true); }
  /** what render_fx's label placement reads: the mode, plus which parts are drawn small or not at all right now (a "pill" in the H7 sense: the goal pill, a closed Map / Alerts popover, the closed Build sheet) */
  M.hudState = function () { return { mode: hudModeOf(), effective: hudEffective(), collapsed: {}, pill: { goals: !goal.open, needs: true, minimap: !popVisible('map'), issues: !popVisible('alerts'), palette: !pal.open } }; };
  /** U2 settings migration, once per settings object (boot, newGame, load): the old hudMode ('hidden' → the HUD starts hidden, else nothing) and hudCollapsed keys leave; keepMinimap / keepOverlays default off */
  /** U5: the OS-level reduced-motion preference (the default of settings.reduceMotion) */
  function prefersReducedMotion() { try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } }
  /** U5 / U6: settings.reduceMotion → one of two classes on <body>: `reduce-motion` (true: every animation and transition ends at once) or `motion-on` (false: the
   *  token-driven motion runs even when the OS asks for reduced motion; the body class wins, the media query only sets the default). Unset (no state yet) → neither. */
  function applyReduceMotion() { if (!dom()) return; const v = M.settings().reduceMotion; const key = v === true ? 'on' : v === false ? 'off' : 'unset'; if (key !== rmApplied) { rmApplied = key; cls(document.body, 'reduce-motion', v === true); cls(document.body, 'motion-on', v === false); } }
  M.reduceMotion = function (on) { const set = M.settings(); if (on !== undefined) { set.reduceMotion = !!on; M.saveSettings(); } applyReduceMotion(); return !!set.reduceMotion; };
  function migrateSettings() {
    const set = M.settings(); let changed = false;
    if ('hudMode' in set) { if (set.hudMode === 'hidden') hudModeNow = 'hidden'; delete set.hudMode; changed = true; }
    if ('hudCollapsed' in set) { delete set.hudCollapsed; changed = true; }
    if ('shake' in set) { delete set.shake; changed = true; }   // camera pass: the old opt-out key goes; screenShake is opt-in (off until the player switches it on)
    if (typeof set.screenShake !== 'boolean') { set.screenShake = false; changed = true; }
    if (typeof set.keepMinimap !== 'boolean') { set.keepMinimap = false; changed = true; }
    if (typeof set.keepOverlays !== 'boolean') { set.keepOverlays = false; changed = true; }
    if (typeof set.reduceMotion !== 'boolean') set.reduceMotion = prefersReducedMotion();   // U5: unset → follows the media query (not written back: the key is saved when the player flips the switch, and migration runs on the contract's default object before the stored settings are read)
    if (changed) M.saveSettings();
  }
  /** per frame: the mode on #hud and the "HUD hidden" chip */
  function updateHud(s) {
    if (!dom() || !E.hud) return;
    if (s && s.ui && s.ui.settings !== migratedFor) { migratedFor = s.ui.settings; try { migrateSettings(); } catch (e) { uerr('migrateSettings', e); } }
    applyReduceMotion();
    const eff = hudEffective();
    if (E.hud.dataset.hud !== eff) { E.hud.dataset.hud = eff; hudSt.eff = eff; fitTopbar(); coach.layoutAt = -1e9; if (eff === 'hidden') { hideTooltip(); show(E['ghost-label'], false); } }
    const chip = eff === 'hidden' && !titleOn; if (chip !== hudSt.chipOn) { hudSt.chipOn = chip; show(E['hud-chip'], chip); }
  }

  // ---- popovers (U2) ---------------------------------------------------------------------------------------------------------------
  // One transient popover at a time, anchored 8 px under its chip / icon: needs (Students chip), budget (Cash chip), alerts, layers, map,
  // menu (the icons) and breakdown (today's #popover for Prestige / Happiness / Ecology). Esc, an outside press or the same control closes
  // it; the control shows `selected` while it is open. The Map and Layers popovers can be pinned (settings.keepMinimap / keepOverlays):
  // a pinned one stays through Esc / outside presses and while another popover is open; its icon unpins it.
  const POP_ANCHOR = { needs: 'stat-students', budget: 'stat-cash', alerts: 'btn-alerts', layers: 'btn-layers', map: 'btn-map', breakdown: null };
  function popEl(name) { return name === 'breakdown' ? E.popover : E['pop-' + name]; }
  function popPinned(name) { const set = M.settings(); return (name === 'map' && !!set.keepMinimap) || (name === 'layers' && !!set.keepOverlays); }
  function popVisible(name) { return !sheet.open && !bm.open && (pops.open === name || popPinned(name)); }   // U3: the Menu sheet covers the right gutter, so a pinned popover steps aside while it is open
  /** icon popovers right-align to their icon (clamped to the gutter); the stat-chip popovers sit on the left gutter (CSS); a pinned Layers stacks under a visible Map */
  function placePopover(name) {
    const p = popEl(name); if (!p || !p.style) return;
    if (name === 'needs' || name === 'budget' || name === 'breakdown') return;
    let right = 16; try { const a = E[POP_ANCHOR[name]]; const r = a && typeof a.getBoundingClientRect === 'function' ? a.getBoundingClientRect() : null; if (r && r.width > 0) right = Math.max(16, Math.round(fin(window.innerWidth, 1280) - r.right)); } catch (e) { right = 16; }
    p.style.right = right + 'px'; p.style.top = '';
    if (name === 'layers' && popVisible('map')) { try { const m = popEl('map').getBoundingClientRect(); if (m && m.height > 0) p.style.top = Math.round(m.bottom + 8) + 'px'; } catch (e) { /* stub */ } }
  }
  /** show / hide every popover from pops.open + the pins; the anchors' `selected` state follows */
  function syncPopovers() {
    if (!dom()) return;
    for (const name in POP_ANCHOR) {
      const p = popEl(name); if (!p) continue;
      const on = popVisible(name) && !titleOn;
      if (on !== !p.classList.contains('hidden')) { show(p, on); if (on) placePopover(name); }
      const a = POP_ANCHOR[name] ? E[POP_ANCHOR[name]] : null; if (a) cls(a, 'selected', on);
    }
    if (popVisible('layers') && popVisible('map')) placePopover('layers');
    cls(E['btn-map-pin'], 'selected', !!M.settings().keepMinimap);
  }
  function openPopover(name) {
    if (!popEl(name) || titleOn) return false;
    if (sheet.open) M.openPanel(null);   // U3: one of sheet / popover / Build sheet at a time: a popover closes the Menu sheet
    if (pal.open || bm.open) M.openPalette(false);   // U4: … and the Build sheet
    pops.open = name;
    if (dom()) { syncPopovers(); placePopover(name); hideTooltip(); }
    return true;
  }
  /** close the transient popover: true when one was open (a pinned Map / Layers stays and counts as nothing open) */
  function closePopover() {
    if (!pops.open) return false;
    const was = pops.open; pops.open = null;
    if (dom()) syncPopovers();
    return !popPinned(was);
  }
  /** the chip / icon click: a visible popover closes (a pinned one unpins first), a closed one opens (closing the previous) */
  function togglePopover(name) {
    if (popVisible(name)) { if (popPinned(name)) setKeep(name, false); if (pops.open === name) pops.open = null; if (dom()) syncPopovers(); return false; }
    return openPopover(name);
  }
  function setKeep(name, on) { const set = M.settings(); const key = name === 'map' ? 'keepMinimap' : 'keepOverlays'; if (!!set[key] !== !!on) { set[key] = !!on; M.saveSettings(); } }
  /** a press anywhere on the HUD outside the open popover (and its anchor) closes it; outside the open goal card folds it to the pill */
  function hudPointerDown(ev) {
    const t = ev && ev.target; if (!t) return;
    const inside = function (e) { return !!(e && typeof e.contains === 'function' && e.contains(t)); };
    if (pops.open && !popPinned(pops.open)) { const p = popEl(pops.open), a = POP_ANCHOR[pops.open] ? E[POP_ANCHOR[pops.open]] : null; if (!inside(p) && !inside(a) && !(pops.open === 'layers' && inside(E['ov-lit']))) closePopover(); }
    if (goal.open && coach.step < 0 && !inside(E['objective-card']) && !inside(E['goal-pill'])) goalCollapse();
  }
  M.openPopover = function (name) { return openPopover(name); };
  M.closePopover = function () { return closePopover(); };
  M.togglePopover = function (name) { return togglePopover(name); };
  /** the open transient popover's name, or null */
  M.popover = function () { return pops.open; };
  /** true while that popover is on screen (open, or pinned through settings) */
  M.popoverVisible = function (name) { return popVisible(name); };
  /** pin the Map popover open (settings.keepMinimap); no argument toggles; returns the new value */
  M.pinMinimap = function (on) { try { const set = M.settings(); const v = on === undefined ? !set.keepMinimap : !!on; setKeep('map', v); if (dom()) syncPopovers(); return v; } catch (e) { uerr('pinMinimap', e); return false; } };
  /** keep the Layers popover open (settings.keepOverlays); no argument toggles */
  M.keepOverlays = function (on) { try { const set = M.settings(); const v = on === undefined ? !set.keepOverlays : !!on; setKeep('layers', v); if (dom()) syncPopovers(); return v; } catch (e) { uerr('keepOverlays', e); return false; } };

  // ---- the goal pill ↔ goal card (U2) ---------------------------------------------------------------------------------------------
  /** open the card (from the pill, a goal change or the coach); the 10 s fold timer restarts on every open and on every hover leave */
  /** goal steps pass: the goal card (taller, with its steps) and the expanded inspect card share the left edge, so one is open at a time: a goal change
   *  does not pop the card open over an inspect card the player is reading (the pill carries the news); the player's own click on the pill folds the
   *  inspect card to its pill; opening an inspect card folds the goal card (M.inspect) */
  function goalOpen(auto) {
    if (insp && !inspCollapsed) { if (auto) return; M.collapseInspect(true); }
    if (!goal.open) { goal.open = true; goal.hover = false; } goal.until = clock + M._goalCollapseMs; if (dom()) { show(E['objective-card'], objKey !== ''); show(E['goal-pill'], false); }
  }
  function goalCollapse() { if (!goal.open) return; goal.open = false; if (dom()) { show(E['objective-card'], false); show(E['goal-pill'], objKey !== '' && !setPieceOn()); show(E['speech-bubble'], false); } }
  function setPieceOn() { const s = stateOf(); return !!(s && s.setPiece); }
  /** goalOpen(false) folds the card to the pill; anything else opens it; returns the card state */
  M.goalOpen = function (on) { if (on === false) goalCollapse(); else goalOpen(false); return goal.open; };
  M.goalExpanded = function () { return goal.open; };

  // ---- the Build sheet (U4): closed | collapsed (#palette, the quick bar) | expanded (#build-menu, 80 % height). pal.open = the sheet is up in either state; bm.open = it is expanded.
  //      One of Menu sheet / transient popover / Build sheet at a time; the inspect card may stay. Esc closes it outright from either state (the ⤢ / handle / Shift+G collapse it).
  function sheetSync() { try { const s = stateOf(); if (s && dom()) updateSetPiece(s); } catch (e) { /* stub */ } }
  M.openPalette = function (on, opts) {
    try {
      const v = on === undefined ? !pal.open : !!on; opts = opts || {};
      if (!v) {
        if (!pal.open && !bm.open) return false;
        if (bm.open) bmShut(false);
        pal.open = false; kbClear(); kb.id = null; paletteHidden = null; hideTooltip(); sheetSync(); emit('ui:buildMenu', { open: false, state: 'closed' }); return false;
      }
      if (bm.open) { M.collapseBuildSheet(); }   // openPalette(true) from the expanded sheet: back to the quick bar
      if (!pal.open) {
        if (sheet.open || M.panel()) M.openPanel(null); closePopover(); menuEdit && M.closeMenuEditor();
        pal.open = true; paletteHidden = null; paletteDirty = true; sheetSync(); emit('ui:buildMenu', { open: false, state: 'collapsed' });
      }
      if (opts.focus) { const s = stateOf(); if (s && dom()) M.refreshPalette(s); kbStart(); }
      return pal.open;
    } catch (e) { uerr('openPalette', e); return pal.open; }
  };
  M.togglePalette = function () { return M.openPalette(); };
  M.paletteOpen = function () { return pal.open; };
  /** 'closed' | 'collapsed' | 'expanded' */
  M.buildSheetState = function () { return bm.open ? 'expanded' : (pal.open ? 'collapsed' : 'closed'); };
  /** the expanded sheet back to the collapsed one (⤢, the handle, Shift+G; arming a card) */
  M.collapseBuildSheet = function () { try { if (!bm.open) return; bmShut(true); } catch (e) { uerr('collapseBuildSheet', e); } };
  M.expandBuildSheet = function () { const s = stateOf(); if (s) M.openBuildMenu(s, {}); return bm.open; };
  /** the id of the card that has the keyboard focus in the open sheet (null when none) */
  M.focusedCard = function () { return kb.in ? kb.id : null; };
  M.focusCard = function (id) { try { if (!pal.open && !bm.open) return false; return kbSet(id, true); } catch (e) { uerr('focusCard', e); return false; } };
  M.searchBuildings = function (text) { try { bm.query = String(text == null ? '' : text).trim().toLowerCase(); bm.dirty = true; bm.key = ''; if (E['bm-search'] && E['bm-search'].value !== String(text || '')) E['bm-search'].value = String(text || ''); const s = stateOf(); if (s && bm.open) refreshBuildMenu(s); return bm.query; } catch (e) { uerr('searchBuildings', e); return ''; } };
  M.buildQuery = function () { return bm.query; };
  /** the ids of the cards on show, in reading order (collapsed: the scroller; expanded: the grid) */
  function cardOrder() { const box = bm.open ? E['bm-cards'] : E['palette-items']; const out = []; if (!box) return out; for (const c of box.children) if (c && c.dataset && c.dataset.id) out.push(c.dataset.id); return out; }
  function cardEl(id) { if (bm.open) return (E.bmCards || {})[id] || null; if (E.itemEls && E.itemEls[id]) return E.itemEls[id]; const box = E['palette-items']; if (box) for (const c of box.children) if (c.dataset && c.dataset.id === id) return c; return null; }
  /** put the keyboard focus on a card (and the real DOM focus, scrolled into view inside its own scroller: never scrollIntoView, it shifts the fixed #app) */
  function kbSet(id, doFocus) {
    const c = id ? cardEl(id) : null; if (!c) return false;
    kb.id = id; kb.in = true; if (bm.open) bm.hover = id;
    if (kb.el && kb.el !== c) cls(kb.el, 'kbf', false); cls(c, 'kbf', true); kb.el = c;   // the ring is a class, not :focus-visible alone: a mouse-opened sheet then moved by the keyboard still shows it
    if (doFocus && dom()) { try { if (typeof c.focus === 'function') c.focus({ preventScroll: true }); } catch (e) { /* stub */ } }
    if (bm.open) scrollCardIntoView(id); else scrollItemIntoView(c);
    return true;
  }
  function kbClear() { kb.in = false; if (kb.el) { cls(kb.el, 'kbf', false); kb.el = null; } }
  function scrollItemIntoView(c) { const box = E['palette-items']; if (!box || !c) return; try { const l = fin(c.offsetLeft, 0) - fin(box.offsetLeft, 0), w = fin(c.offsetWidth, 0), sl = fin(box.scrollLeft, 0), cw = fin(box.clientWidth, 0); if (l < sl + 12) box.scrollLeft = Math.max(0, l - 12); else if (cw > 0 && l + w > sl + cw - 12) box.scrollLeft = l + w - cw + 12; } catch (e) { /* stub */ } }
  /** G / Shift+G: the keyboard is in the sheet: the armed tool's card, else the first card */
  function kbStart() {
    const ids = cardOrder(); if (!ids.length) return; const s = stateOf(); const t = s && s.ui && s.ui.tool ? s.ui.tool.id : null;
    kbSet(kb.id && ids.indexOf(kb.id) >= 0 ? kb.id : (t && ids.indexOf(t) >= 0 ? t : (bm.selected && ids.indexOf(bm.selected) >= 0 ? bm.selected : ids[0])), true);
  }
  function kbRestore() { const ids = cardOrder(); if (!ids.length) return; kbSet(kb.id && ids.indexOf(kb.id) >= 0 ? kb.id : ids[0], true); }
  /** columns of the expanded grid: the cards that share the first row's top */
  function bmCols(ids) { const first = ids.length ? E.bmCards[ids[0]] : null; if (!first) return 1; let n = 0; for (const id of ids) { if (fin(E.bmCards[id].offsetTop, 0) === fin(first.offsetTop, 0)) n++; else break; } return Math.max(1, n); }
  /** ← → move through the cards (↑ ↓ by rows in the expanded grid); no wrap; the first press with nothing focused lands on the armed / first card. true = consumed */
  function kbArrow(key) {
    const ids = cardOrder(); if (!ids.length) return false;
    const horiz = key === 'ArrowLeft' || key === 'ArrowRight'; if (!horiz && !bm.open) return false;   // the quick bar is one row: ↑ ↓ keep panning the map
    let i = kb.id ? ids.indexOf(kb.id) : -1;
    if (i < 0) { kbStart(); return true; }
    if (horiz) i += key === 'ArrowRight' ? 1 : -1; else { const cols = bmCols(ids); const j = i + (key === 'ArrowDown' ? cols : -cols); i = j >= ids.length && i < ids.length - 1 && key === 'ArrowDown' && Math.floor(i / cols) < Math.floor((ids.length - 1) / cols) ? ids.length - 1 : j; }
    i = Math.max(0, Math.min(ids.length - 1, i)); kbSet(ids[i], true); return true;
  }
  /** Enter / Space on the focused card = a click on it (a button that has the DOM focus keeps its own Enter) */
  function kbEnterOk() { try { const a = typeof document !== 'undefined' ? document.activeElement : null; return !a || a === document.body || (a.dataset && a.dataset.id === kb.id); } catch (e) { return true; } }
  /** the one way a card arms its tool (click, Enter, the Place button): a greyed card says why instead; the expanded sheet collapses so the map is in view */
  function armCard(s, id, place) {
    if (!s || !s.ui) return false;
    if (id === 'land') { M.openPanel('land'); return true; }
    const r = rowOf(id); if (!r) return false; const u = unlockOf(s, id);
    if (!u.ok) { call('audio', 'play', 'invalid'); M.notify(s, { kind: 'info', text: r.name + ' — unlocks: ' + (u.reason || 'later'), ttl: 4000 }); return false; }
    const t = s.ui.tool; bm.selected = id;
    if (bm.open || place) { if (!(t && t.id === id)) M.selectTool(s, id); if (bm.open) M.collapseBuildSheet(); }
    else M.selectTool(s, t && t.id === id ? null : id);
    return true;
  }
  /** quick wins (S1): the plain line on a greyed card: "Unlocks at 1,200 students", "Unlocks at 2,500 students and prestige 35", "Unlocks when the College of Science is built" */
  function unlockText(reason) {
    const r = String(reason || 'later');
    if (/^unlocks?\b/i.test(r)) return r;
    let m = /^Reach (.+)$/i.exec(r); if (m) return 'Unlocks at ' + m[1];
    m = /^Build the (.+)$/i.exec(r); if (m) return 'Unlocks when the ' + m[1] + ' is built';
    return 'Unlocks: ' + r;
  }

  // ---------------------------------------------------------------------------
  // DOM listeners → the machine (pointer / wheel / keys / gestures)
  // ---------------------------------------------------------------------------
  function modsOf(e) { return { ctrl: !!e.ctrlKey, shift: !!e.shiftKey, meta: !!e.metaKey, alt: !!e.altKey, code: e.code, repeat: !!e.repeat }; }
  function attachInput(world) {
    const pt = function (type) { return function (e) { try { if (type === 'down' && typeof world.focus === 'function') world.focus(); M.pointer(type, fin(e.offsetX, 0), fin(e.offsetY, 0), fin(e.button, 0), modsOf(e)); if (type === 'down' && e.preventDefault) e.preventDefault(); } catch (err) { uerr('pointer:' + type, err); } }; };
    world.addEventListener('pointerdown', pt('down'));
    world.addEventListener('pointermove', pt('move'));
    world.addEventListener('pointerup', pt('up'));
    world.addEventListener('pointercancel', function () { M.pointer('cancel', lastPx, lastPy, 0, M0); });
    world.addEventListener('pointerleave', function () { if (BSU.render && BSU.render.cursor) BSU.render.cursor.on = false; hideTooltip(); show(E['ghost-label'], false); if (live.down) M.pointer('cancel', lastPx, lastPy, 0, M0); });   // the ghost label must not linger over HUD panels
    world.addEventListener('contextmenu', function (e) { if (e.preventDefault) e.preventDefault(); });
    world.addEventListener('dblclick', function (e) { if (e.preventDefault) e.preventDefault(); });
    world.addEventListener('wheel', function (e) { try { M.wheel(fin(e.offsetX, 0), fin(e.offsetY, 0), fin(e.deltaX, 0), fin(e.deltaY, 0), !!(e.ctrlKey || e.metaKey)); if (e.preventDefault) e.preventDefault(); } catch (err) { uerr('wheel', err); } }, { passive: false });
    let gestureZoom = 1;
    world.addEventListener('gesturestart', function (e) { gestureZoom = 1; if (e.preventDefault) e.preventDefault(); });
    world.addEventListener('gesturechange', function (e) { try { const sc = fin(e.scale, 1); if (sc / gestureZoom > 1.25) { gestureZoom = sc; call('render', 'zoomStep', 1, { x: lastPx, y: lastPy }); } else if (sc / gestureZoom < 0.8) { gestureZoom = sc; call('render', 'zoomStep', -1, { x: lastPx, y: lastPy }); } if (e.preventDefault) e.preventDefault(); } catch (err) { uerr('gesture', err); } });
    world.addEventListener('gestureend', function (e) { if (e.preventDefault) e.preventDefault(); });
    try {
      if (typeof window.addEventListener === 'function') {
        window.addEventListener('keydown', function (e) {
          try {
            if (isTextTarget(e.target) && !(e.key === 'Escape' && e.target.type === 'range')) return;   // U3: Esc still closes the sheet from a focused slider
            const handled = M.keydown(e.key, modsOf(e));
            if (handled && shouldPrevent(e)) e.preventDefault();
          } catch (err) { uerr('keydown', err); }
        });
        window.addEventListener('keyup', function (e) { try { keyup(e.key); } catch (err) { uerr('keyup', err); } });
        window.addEventListener('blur', function () { try { for (const k in held) held[k] = false; heldAlt = false; heldN = false; if (live.down || live.state === 'DRAGGING') M.pointer('cancel', lastPx, lastPy, 0, M0); } catch (err) { uerr('blur', err); } });
        window.addEventListener('pointerup', function (e) { try { if (live.down && e.target !== world) M.pointer('up', lastPx, lastPy, fin(e.button, 0), modsOf(e)); } catch (err) { uerr('pointerup:window', err); } });
        window.addEventListener('resize', function () { try { applyScale(uiMode); } catch (err) { /* stub */ } fitTopbar(); paletteFade(); try { for (const name in POP_ANCHOR) if (popVisible(name)) placePopover(name); } catch (err) { /* stub */ } });
      }
    } catch (e) { /* stub window */ }
  }
  function isTextTarget(t) { try { if (!t || typeof t.tagName !== 'string') return false; const tag = t.tagName.toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true; } catch (e) { return false; } }
  function shouldPrevent(e) {
    const k = e.key; if (k === 'Tab' || k === ' ' || k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight') return true;
    if ((e.ctrlKey || e.metaKey) && typeof k === 'string' && /^[spz]$/i.test(k)) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // Event subscriptions (owner 'ui'): listeners mark dirty flags; DOM writes happen in update
  // ---------------------------------------------------------------------------
  function subscribe() {
    const on = function (name, fn) { try { BSU.events.on(name, function (p) { try { fn(p || {}); } catch (e) { uerr('on:' + name, e); } }, 'ui'); } catch (e) { uerr('subscribe:' + name, e); } };
    on('econ:stat', function (p) { if (p.stat === 'cash' && fin(p.delta, 0) !== 0) { flashDelta(p.delta); } if (p.stat === 'students') needsAt = -1e9; });   // the needs strip follows enrollment at once
    on('agent:arrive', function () { odo.holdUntil = -1; });
    on('unlock:changed', function (p) { paletteDirty = true; bm.dirty = true; needsAt = -1e9; const s = stateOf(); if (!s) return; for (const id of (p.ids || [])) { const r = rowOf(id); if (r && r.tab && s.ui.tabsIntroduced[r.tab] && r.tab !== s.ui.paletteTab) s.ui.newPips[r.tab] = true; } });
    on('objective:offered', function () { objKey = ''; bubble.since = clock; });
    on('objective:complete', function (p) { objKey = ''; if (p.id === '1') { hudFade = true; hudFadeAt = clock; } });
    on('objective:dismissed', function () { objKey = ''; }); on('objective:progress', function () { objKey = ''; });
    on('ring:changed', function () { objKey = ''; });
    for (const ev of ['objective:offered', 'objective:progress', 'objective:complete', 'objective:dismissed', 'building:placed', 'building:complete', 'building:upgraded', 'building:removed', 'unlock:changed', 'land:chartered', 'game:scheduled', 'game:final', 'milestone:earned', 'ring:changed', 'enroll:round', 'enroll:lock', 'econ:month'])
      on(ev, function () { gsteps.dirty = true; });   // goal steps pass
    on('milestone:earned', function () { msAt = -1e9; paletteDirty = true; });   // progress posts the paw-stamped notify itself
    on('game:decision', function (p) { if (!p || !p.id) return; if (p.closed) { delete gameDecs[p.id]; return; } gameDecs[p.id] = { id: p.id, kind: p.kind, options: Array.isArray(p.options) ? p.options : null, def: p.def, deadlineTicks: fin(p.deadlineTicks, 0) }; });   // football pass D: the engine emits this just before ui.decision, so openToast finds the options
    on('storm:toast', function (p) { const s = stateOf(); if (s) M.decision(s, { id: p.id, text: p.text, yes: p.yes, no: p.no, untilTick: p.untilTick, ticks: L.toastTicks }); });
    on('storm:named', function () { alertAt = -1e9; }); on('storm:watch', function () { alertAt = -1e9; }); on('storm:bands', function () { alertAt = -1e9; }); on('storm:landfall', function () { alertAt = -1e9; }); on('storm:passed', function () { alertAt = -1e9; });
    on('mosquito:warning', function (p) { alertAt = -1e9; const s = stateOf(); if (s && p && p.text) M.notify(s, { kind: 'wildlife', text: p.text, locate: 'mosquito' }); });
    on('weather:heat', function () { alertAt = -1e9; });
    on('power:blackout', function () { alertAt = -1e9; }); on('power:restored', function () { alertAt = -1e9; });
    on('building:flooded', function () { alertAt = -1e9; }); on('building:dried', function () { alertAt = -1e9; });
    on('coverage:changed', function () { inspDirty = true; });
    on('building:placed', function () { paletteDirty = true; inspDirty = true; needsAt = -1e9; bm.dirty = true; });
    on('building:complete', function () { needsAt = -1e9; bm.dirty = true; });
    on('building:menu', function () { needsAt = -1e9; inspAt = -1e9; });   // P6: a new card moves the Dining gauge and the inspect Menu section at once
    on('coverage:changed', function () { needsAt = -1e9; });
    on('building:removed', function () { paletteDirty = true; bm.dirty = true; if (insp && insp.kind === 'building') { const s = stateOf(); if (s && !call('buildings', 'get', s, insp.id)) M.closeInspect(); } });
    on('ui:ticker', function () { tk.lastLen = -1; const s = stateOf(); if (s && s.ui && s.ui.panel === 'log' && dom()) refreshPanel(s, 'log'); });   // U2: the Log panel re-reads at once; the news snackbar follows in update
    on('save:written', function (p) { const s = stateOf(); if (s && p && p.slot && String(p.slot).indexOf('auto') !== 0 && String(p.slot)[0] !== '_') M.notify(s, { kind: 'info', text: 'Saved', ttl: 3000 }); });
    on('save:loaded', function () { if (titleOn) M.showTitle(false); });
    on('speed:changed', function () { speedKey = ''; });
    on('setpiece:start', function () {
      const s = stateOf(); if (s && s.ui.tool && !toolLocked) M.selectTool(s, null);
      M.closeBuildMenu();
      // an open modal card goes back to the queue front (no onClose: it is re-offered when the set piece ends)
      if (card && !card.spec.duringSetPiece) { cardQueue.unshift(card.spec); card = null; if (dom()) { clear(E.cards); show(E.cards, false); } }
      hideTooltip();
    });
    on('setpiece:end', function () { skipShown = false; if (!card && cardQueue.length) { const s = stateOf(); if (s) openCard(s, cardQueue.shift()); } });
    on('error', function () { errCount++; });
    on('game:kickoff', function (p) { const s = stateOf(); if (s) M.notify(s, { kind: 'sports', text: 'Kickoff vs ' + (p.opp && p.opp.name ? p.opp.name : ((BSU.data && BSU.data.opponents && BSU.data.opponents[p.opp] && BSU.data.opponents[p.opp].name) || p.opp || 'the visitors')) + (p.night ? ' under the lights' : ''), ttl: 8000 }); });
    on('festival:start', function (p) { const s = stateOf(); if (s && p && p.id === 'mardiGras') M.notify(s, { kind: 'event', text: 'Laissez les bons temps rouler — Mardi Gras!' }); });
    on('econ:card', function () { /* ui_panels opens the failure card */ });
    on('camera:moved', function () { /* render draws the minimap viewport */ });
    on('building:renamed', function () { inspDirty = true; });
  }

  // ---------------------------------------------------------------------------
  // The input state machine — a pure step over a context with injected callbacks (testable without the DOM)
  // ---------------------------------------------------------------------------
  function makeMachine(cb) { return { state: 'IDLE', prev: 'IDLE', down: null, run: [], runStart: -1, runTile: -1, elbow: 0, plan: null, snapEnd: -1, cb: cb }; }
  function mcSet(mc, s) { mc.state = s; if (mc === live) M.state = s; }
  function lineRun(a, b) {
    const ax = a % W, ay = (a / W) | 0, bx = b % W, by = (b / W) | 0, out = [];
    if (Math.abs(bx - ax) >= Math.abs(by - ay)) { const st = bx >= ax ? 1 : -1; for (let x = ax; ; x += st) { out.push(ay * W + x); if (x === bx) break; } }
    else { const st = by >= ay ? 1 : -1; for (let y = ay; ; y += st) { out.push(y * W + ax); if (y === by) break; } }
    return out;
  }
  // roads pass — anchor → cursor planning. The pending run is re-planned on every move from the anchor (the down tile) to the cursor:
  // elbowRun = one elbow (x-first: along the anchor's row to the cursor's column, then down it; y-first: the other way; a shared row or
  // column gives the same straight run either way), zRun = two elbows with the cross leg on column / row c.
  function elbowRun(a, b, yFirst) {
    const ax = a % W, ay = (a / W) | 0, bx = b % W, by = (b / W) | 0, out = [a];
    let x = ax, y = ay;
    const goX = function () { while (x !== bx) { x += bx > x ? 1 : -1; out.push(y * W + x); } };
    const goY = function () { while (y !== by) { y += by > y ? 1 : -1; out.push(y * W + x); } };
    if (yFirst) { goY(); goX(); } else { goX(); goY(); }
    return out;
  }
  function zRun(a, b, yFirst, c) {
    const ax = a % W, ay = (a / W) | 0, bx = b % W, by = (b / W) | 0, out = [a];
    let x = ax, y = ay;
    const goX = function (to) { while (x !== to) { x += to > x ? 1 : -1; out.push(y * W + x); } };
    const goY = function (to) { while (y !== to) { y += to > y ? 1 : -1; out.push(y * W + x); } };
    if (yFirst) { goY(c); goX(bx); goY(by); } else { goX(c); goY(by); goX(bx); }
    return out;
  }
  // goal pass: a 'paint' row (Wetland Preserve) drags a filled rectangle from the anchor to the cursor, row by row from the anchor's corner; each side is capped at AREA_SIDE tiles
  const AREA_SIDE = 12;
  function rectRun(a, b) {
    const ax = a % W, ay = (a / W) | 0;
    const bx = ax + clamp((b % W) - ax, 1 - AREA_SIDE, AREA_SIDE - 1), by = ay + clamp(((b / W) | 0) - ay, 1 - AREA_SIDE, AREA_SIDE - 1);
    const sx = bx >= ax ? 1 : -1, sy = by >= ay ? 1 : -1, out = [];
    for (let y = ay; y !== by + sy; y += sy) for (let x = ax; x !== bx + sx; x += sx) out.push(y * W + x);
    return out;
  }
  /** a row laid as a run of tiles by a drag: the 'drag' rows (paths, roads, levees…) and the 'paint' rows (Wetland Preserve) */
  function isRunRow(r) { return !!(r && (r.kind === 'drag' || r.kind === 'paint' || isBlockRow(r))); }
  /** campus life pass (N26): a footprint row laid as a BLOCK by a drag (the Quad Lawn: press, drag out a rectangle, release: every lawn of it in one go; a click is one lawn) */
  function isBlockRow(r) { return !!(r && r.kind === 'footprint' && call('buildings', 'isBlockRow', r.id) === true); }
  function isAreaRow(r) { return !!(r && (r.kind === 'paint' || isBlockRow(r))); }
  const Z_TRIES = 12;   // cross-leg positions tried per family (nearest the middle first) before the better L is kept with its red tiles
  function quoteOf(mc, run) { const q = mc.cb.quote; return typeof q === 'function' ? (q(run) || null) : null; }
  /** which of two quotes wins: < 0 → x; fewest refused tiles, then the run that touches the network / needs the shorter tie (tieRank), then fewer wet tiles */
  function quoteCmp(x, y) {
    if (!x || !y) return 0;
    if (x.refused !== y.refused) return x.refused - y.refused;
    const tx = fin(x.tieRank, 0), ty = fin(y.tieRank, 0); if (tx !== ty) return tx - ty;
    return fin(x.wet, 0) - fin(y.wet, 0);
  }
  /** plan mc.run from the anchor to tile j as ONE elbow (the L); mc.elbow (0 x-first, 1 y-first) is kept while the candidates tie, so the preview
   *  never flip-flops as the cursor slides along a diagonal. Neither L fully legal but a Z (two elbows) is → the Z (elbow kept). Without a quote
   *  callback (tests, non-drag rows) the previous elbow decides. */
  function planRun(mc, j) {
    planTo(mc, j);
    // crossings pass: cb.snapEnd(anchor, cursor tile, previous answer, the plan) may move the run's END off the cursor's tile (a crossing ends on the
    // tile that lines up with the path already on the far bank). The run keeps its line: it is cut after its tile nearest the snap tile and steps
    // on to it (a diagonal step is tried both ways, the better quote wins); kept unless it refuses more tiles than the plain run.
    // mc.snapEnd is the tile in use (−1 none) and goes back in as `previous`, so the choice holds while candidates tie.
    const snap = mc.cb.snapEnd; let to = j;
    if (typeof snap === 'function' && mc.plan) { const t = snap(mc.runStart, j, mc.snapEnd, mc.plan); if (Number.isInteger(t) && t >= 0 && t !== j) to = t; }
    if (to !== j) {
      const run0 = mc.run, plan0 = mc.plan, tx = to % W, ty = (to / W) | 0; let u = run0.length - 1, ud = Infinity;
      for (let k = run0.length - 1; k >= 0; k--) { const d = Math.abs((run0[k] % W) - tx) + Math.abs(((run0[k] / W) | 0) - ty); if (d < ud) { ud = d; u = k; } }
      const head = run0.slice(0, u + 1), from = run0[u], straight = (from % W) === tx || ((from / W) | 0) === ty;
      let best = null, bq = null;
      for (let yf = 0; yf < (straight ? 1 : 2); yf++) {
        const ext = elbowRun(from, to, yf === 1).slice(1); if (ext.some(function (i) { return head.indexOf(i) >= 0; })) continue;
        const run = head.concat(ext), q = quoteOf(mc, run); if (!q) continue;
        if (!bq || quoteCmp(q, bq) < 0) { best = run; bq = q; }
      }
      if (best && fin(bq.refused, 0) <= fin(plan0.refused, 0)) { mc.run = best; mc.plan = bq; } else to = j;
    }
    mc.snapEnd = to !== j ? to : -1;
  }
  function planTo(mc, j) {
    const a = mc.runStart, ax = a % W, ay = (a / W) | 0, bx = j % W, by = (j / W) | 0;
    if (ax === bx || ay === by || typeof mc.cb.quote !== 'function') { mc.run = elbowRun(a, j, mc.elbow === 1); mc.plan = quoteOf(mc, mc.run); return; }
    const cand = [elbowRun(a, j, false), elbowRun(a, j, true)], sc = [quoteOf(mc, cand[0]), quoteOf(mc, cand[1])];
    const c = quoteCmp(sc[0], sc[1]), pick = c < 0 ? 0 : c > 0 ? 1 : mc.elbow;
    if (sc[0] && sc[1] && sc[0].refused > 0 && sc[1].refused > 0) {
      const fam = [mc.elbow === 1, mc.elbow !== 1];   // the previous orientation's family first
      for (let f = 0; f < 2; f++) {
        const yFirst = fam[f], lo = yFirst ? Math.min(ay, by) : Math.min(ax, bx), hi = yFirst ? Math.max(ay, by) : Math.max(ax, bx);
        if (hi - lo < 2) continue;
        const mid = (lo + hi) / 2, cs = []; for (let k = lo + 1; k < hi; k++) cs.push(k);
        cs.sort(function (p, q) { return Math.abs(p - mid) - Math.abs(q - mid); });
        for (let k = 0; k < cs.length && k < Z_TRIES; k++) { const run = zRun(a, j, yFirst, cs[k]), q = quoteOf(mc, run); if (q && q.refused === 0) { mc.run = run; mc.plan = q; return; } }
      }
    }
    mc.elbow = pick; mc.run = cand[pick]; mc.plan = sc[pick];
  }
  /** the pending run follows the cursor: re-planned from the anchor on every move onto a new tile (force: the same tile, after Shift changes);
   *  mc.runTile is the cursor's tile, mc.plan the quote of the run shown ({skipped, refused, same, tie, touches, …} from buildings.runQuote or null).
   *  Shift = the axis-locked straight line from the anchor; backing toward the anchor shortens the run; the anchor alone is a 1-tile run. */
  function extendRun(mc, ev, force) {
    const j = mc.cb.tileAt(ev.px, ev.py); if (j < 0 || (j === mc.runTile && !force)) return false;
    const tl = mc.cb.getTool(), area = !!(tl && typeof mc.cb.isArea === 'function' && mc.cb.isArea(tl.id));
    if (ev.mods && ev.mods.shift) { mc.run = lineRun(mc.runStart, j); mc.plan = quoteOf(mc, mc.run); mc.snapEnd = -1; }
    else if (area) { mc.run = rectRun(mc.runStart, j); mc.plan = quoteOf(mc, mc.run); mc.snapEnd = -1; }   // goal pass: a paint row fills the rectangle (Shift = a straight line)
    else planRun(mc, j);
    mc.runTile = j;
    return true;
  }
  /** drop the pending run: nothing was placed while dragging, so everything that already exists stays; the tool stays selected */
  function cancelRun(mc, px, py) { mc.run = []; mc.runTile = -1; mc.runStart = -1; mc.plan = null; mc.snapEnd = -1; mc.down = null; mcSet(mc, 'PLACING'); if (px == null) mc.cb.ghost(null); else mc.cb.ghost(px, py); }
  function mcRightClick(mc) { const cb = mc.cb; if (cb.getTool() && !cb.locked()) { mcStep(mc, { type: 'tool', id: null }); return; } if (cb.inspecting()) { cb.closeInspect(); mcSet(mc, 'IDLE'); } }
  /** one transition; ev = {type:'down'|'move'|'up'|'cancel'|'tool'|'key', px, py, button, mods, id, key} */
  function mcStep(mc, ev) {
    const cb = mc.cb, tool = cb.getTool();
    const isDrag = !!(tool && cb.isDrag(tool.id));
    switch (ev.type) {
      case 'tool': {
        if (ev.id == null) { if (cb.locked()) return false; cb.setTool(null); mc.run = []; mc.plan = null; mc.down = null; if (mc.state === 'PLACING' || mc.state === 'DRAGGING') mcSet(mc, cb.inspecting() ? 'INSPECTING' : 'IDLE'); cb.ghost(null); return true; }
        cb.setTool({ id: ev.id, rot: 0, shift: false }); mc.run = []; mc.plan = null; mc.down = null; mcSet(mc, 'PLACING'); cb.ghost(ev.px, ev.py); return true;
      }
      case 'down': {
        if (mc.state === 'DRAGGING' && ev.button !== 0) { if (ev.button === 2) cancelRun(mc, ev.px, ev.py); return true; }   // right-click mid-drag = cancel the whole run (kept tool); the stray release does nothing
        if (ev.button === 1 || ev.button === 2) { mc.down = { px: ev.px, py: ev.py, lx: ev.px, ly: ev.py, button: ev.button, moved: false, pan: true, prev: mc.state }; return true; }
        if (ev.button !== 0) return false;
        if (mc.state === 'PLACING' && isDrag) { const i = cb.tileAt(ev.px, ev.py); if (i < 0) return false; mc.run = [i]; mc.runStart = i; mc.runTile = i; mc.elbow = 0; mc.snapEnd = -1; mc.plan = quoteOf(mc, mc.run); mcSet(mc, 'DRAGGING'); cb.ghost(ev.px, ev.py); return true; }
        mc.down = { px: ev.px, py: ev.py, lx: ev.px, ly: ev.py, button: 0, moved: false, pan: false, prev: mc.state }; return true;
      }
      case 'move': {
        if (mc.down) {
          const d = mc.down;
          if (!d.moved && Math.hypot(ev.px - d.px, ev.py - d.py) > L.dragThreshold) { d.moved = true; mc.prev = d.prev; mcSet(mc, 'PANNING'); }
          if (d.moved) cb.pan(-(ev.px - d.lx), -(ev.py - d.ly));
          d.lx = ev.px; d.ly = ev.py; return true;
        }
        if (mc.state === 'DRAGGING') { extendRun(mc, ev); cb.ghost(ev.px, ev.py); return true; }
        if (mc.state === 'PLACING') { cb.ghost(ev.px, ev.py); return true; }
        cb.hover(ev.px, ev.py); return true;
      }
      case 'up': {
        if (mc.state === 'DRAGGING') { if (ev.button != null && ev.button !== 0) return true; const r = mc.run; mc.run = []; mc.runTile = -1; mc.plan = null; mc.snapEnd = -1; mcSet(mc, 'PLACING'); const res = cb.placeRun(r); if (res === 'drop' && !cb.locked()) { cb.setTool(null); mcSet(mc, cb.inspecting() ? 'INSPECTING' : 'IDLE'); cb.ghost(null); } else cb.ghost(ev.px, ev.py); return true; }   // release pass: placeRun → 'drop' = nothing laid for want of cash
        const d = mc.down; if (!d) return false; mc.down = null;
        if (mc.state === 'PANNING') mcSet(mc, d.prev === 'PANNING' ? 'IDLE' : d.prev);
        if (d.pan) { if (d.button === 2 && !d.moved) mcRightClick(mc); return true; }
        if (d.moved) return true;
        if (mc.state === 'PLACING') {
          const ok = cb.place(ev.px, ev.py, ev.mods || M0);
          // release pass: one click ends a click-placement, built or refused. The tool is kept only by Shift, by a locked (tutorial) tool, after a success
          // while a counted goal still wants more of it (keepArmed), or after a miss by a mode tool that never "places" (stayOnMiss: the bulldozer)
          const keep = !!(ev.mods && ev.mods.shift) || cb.locked() || (ok ? (typeof cb.keepArmed === 'function' && cb.keepArmed()) : (typeof cb.stayOnMiss === 'function' && cb.stayOnMiss()));
          if (!keep) { cb.setTool(null); mcSet(mc, cb.inspecting() ? 'INSPECTING' : 'IDLE'); cb.ghost(null); }
          else if (ok) { const t = cb.getTool(); if (t && ev.mods && ev.mods.shift) t.shift = true; cb.ghost(ev.px, ev.py); }
          return true;
        }
        if (cb.inspectAt(ev.px, ev.py)) mcSet(mc, 'INSPECTING'); else { cb.closeInspect(); mcSet(mc, 'IDLE'); }
        return true;
      }
      case 'cancel': { mc.down = null; if (mc.state === 'DRAGGING') cancelRun(mc, null); else if (mc.state === 'PANNING') mcSet(mc, mc.prev === 'PANNING' ? 'IDLE' : mc.prev); return true; }
      case 'key': {
        if (ev.key === 'Escape') {
          if (mc.state === 'DRAGGING') { cancelRun(mc, ev.px, ev.py); return true; }   // first Esc drops the pending run, the next one drops the tool
          if (cb.getTool()) { if (cb.locked()) return true; mcStep(mc, { type: 'tool', id: null }); return true; }
          if (cb.inspecting()) { cb.closeInspect(); if (mc.state === 'INSPECTING') mcSet(mc, 'IDLE'); return true; }
          return false;
        }
        if (ev.key === 'r') { const t = cb.getTool(); if (t && cb.rotatable(t.id)) { t.rot ^= 1; cb.ghost(ev.px, ev.py); return true; } return false; }
        return false;
      }
    }
    return false;
  }
  /** tests: a private machine over injected callbacks → step(ev) (ARCHITECTURE §10.6; no DOM) */
  M._machine = function (cb) {
    const defaults = { tool: null, insp: false };
    const c = {
      getTool: function () { return defaults.tool; }, setTool: function (t) { defaults.tool = t; }, isDrag: function (id) { return isRunRow(rowOf(id)); }, isArea: function (id) { return isAreaRow(rowOf(id)); },
      rotatable: function (id) { const r = rowOf(id); return !!(r && r.rotatable); }, locked: function () { return false; }, inspecting: function () { return defaults.insp; },
      tileAt: function (px, py) { const tx = Math.floor(px / 20), ty = Math.floor(py / 11); return BSU.inBounds(tx, ty) ? ty * W + tx : -1; },
      pan: function () {}, hover: function () {}, ghost: function () {}, place: function () { return true; }, placeRun: function () {},
      inspectAt: function () { defaults.insp = true; return true; }, closeInspect: function () { defaults.insp = false; },
      quote: null,   // roads pass: (run) → {refused, tieRank, wet, …} scores the L candidates; null = the previous elbow (x-first at first) decides
      snapEnd: null   // crossings pass: (anchor, cursorTile, previous, plan) → the tile the run should end on (the cursor's own = no snap)
    };
    if (cb) for (const k in cb) c[k] = cb[k];
    const mc = makeMachine(c);
    return { mc: mc, step: function (ev) { return mcStep(mc, ev); }, get state() { return mc.state; }, get run() { return mc.run; }, get tool() { return c.getTool(); }, get plan() { return mc.plan; }, get elbow() { return mc.elbow; }, get snapEnd() { return mc.snapEnd; } };
  };
  /** roads pass: the live machine's quote of a candidate run — buildings.runQuote plus tieRank (0 touching the network, else the tie's length, 99 none within reach).
   *  crossings pass: a crossing is scored on BOTH banks (the sum: 0 for a bank that touches a surface, its tie's length, 99 for a bank with nothing in reach) */
  function quoteRun(s, run) {
    if (!s || !s.ui || !s.ui.tool) return null;
    const tool = s.ui.tool, row = rowOf(tool.id); if (!isRunRow(row)) return null;
    const q = call('buildings', 'runQuote', s, tool.id, run, { rot: tool.rot, noTie: heldAlt }); if (!q) return null;   // noTie (water pass): a canal's outlet tie is not planned while Alt is held
    const access = [PLACE.PATH, PLACE.ROAD, PLACE.BOARDWALK].indexOf(row.placeRule) >= 0;
    if (q.cross && Array.isArray(q.cross.shores)) { let rank = 0; for (const sh of q.cross.shores) rank += sh.tie ? sh.tie.tiles.length : (sh.touch ? 0 : 99); q.tieRank = rank; }
    else q.tieRank = q.touches ? 0 : (q.tie ? q.tie.tiles.length : (access ? 99 : 0));
    return q;
  }
  /** crossings pass: the live machine's end snap — only a run that is a crossing (its quote carries `cross`), never with Alt held (Alt = no ties, no snapping) */
  function crossSnapOf(s, a, j, prev, plan) {
    if (!s || !s.ui || !s.ui.tool || heldAlt || !plan || !plan.cross) return j;
    const t = call('buildings', 'crossSnap', s, s.ui.tool.id, a, j, prev);
    return Number.isInteger(t) ? t : j;
  }
  /** roads pass: re-plan the live drag at the last pointer position (Shift pressed / released mid-drag) */
  function replanLive() {
    try { const s = stateOf(); if (!s || live.state !== 'DRAGGING') return; extendRun(live, { px: lastPx, py: lastPy, mods: { ctrl: false, shift: heldShift, meta: false, alt: heldAlt } }, true); updateGhost(s, lastPx, lastPy); }
    catch (e) { uerr('replan', e); }
  }

  // the live machine: callbacks bound to render/buildings/inspect
  const live = makeMachine({
    getTool: function () { const s = stateOf(); return s && s.ui ? s.ui.tool : null; },
    setTool: function (t) { if (!t || !ghostPin || ghostPin.id !== t.id) ghostPin = null; const s = stateOf(); if (s && s.ui) { s.ui.tool = t; } markToolDom(s); if (t && bm.open && !bm.keepOpen) M.collapseBuildSheet(); try { emit('ui:tool', { tool: t ? t.id : null }); } catch (e) { uerr('emit:tool', e); } },
    isDrag: function (id) { return isRunRow(rowOf(id)); }, isArea: function (id) { return isAreaRow(rowOf(id)); },
    rotatable: function (id) { const r = rowOf(id); return !!(r && r.rotatable); },
    locked: function () { return toolLocked; },
    inspecting: function () { return !!insp; },
    tileAt: function (px, py) { return tileIndexAt(px, py); },
    pan: function (dx, dy) { call('render', 'panBy', dx, dy, true); },
    hover: function (px, py) { hoverEntity(stateOf(), px, py); },
    ghost: function (px, py) { if (px == null) { call('render', 'ghost', null); call('render', 'tiePreview', null); show(E['ghost-label'], false); lastGhost = null; } else updateGhost(stateOf(), px, py); },
    place: function (px, py, mods) { return clickPlace(stateOf(), px, py, mods); },
    keepArmed: function () { return goalKeepsTool(stateOf()); },   // goal pass
    stayOnMiss: function () { const s = stateOf(); return !!(s && s.ui && s.ui.tool && s.ui.tool.id === 'bulldoze'); },   // release pass: the bulldozer is a mode (its click never "places")
    placeRun: function (run) { return finishRun(stateOf(), run); },
    inspectAt: function (px, py) { return clickInspect(stateOf(), px, py); },
    closeInspect: function () { closeInspectDom(); },
    quote: function (run) { return quoteRun(stateOf(), run); },
    snapEnd: function (a, j, prev, plan) { return crossSnapOf(stateOf(), a, j, prev, plan); }
  });

  function tileIndexAt(px, py) { const t = call('render', 'screenToTile', px, py); if (!t) return -1; const tx = Math.floor(fin(t.tx, -1)), ty = Math.floor(fin(t.ty, -1)); return BSU.inBounds(tx, ty) ? ty * W + tx : -1; }

  /** the single pointer entry (also headless.click); px/py are canvas CSS px */
  M.pointer = function (type, px, py, button, mods) {
    try {
      const s = stateOf(); if (!s || !s.ui) return;
      px = fin(px, 0); py = fin(py, 0); lastPx = px; lastPy = py; mods = mods || M0;
      if (ghostPin && ghostPin.fresh && type === 'move' && Math.hypot(px - ghostPin.px0, py - ghostPin.py0) > 12) ghostPin.fresh = false;   // issues v2: the armed ghost follows the pointer once it travels onto the map (it still snaps back within ~2 tiles of the spot)
      heldShift = !!mods.shift; heldAlt = !!mods.alt;
      if (titleOn) return;
      if (type === 'down' && (sheet.open || s.ui.panel) && !s.ui.tool && !bm.open) { M.openPanel(null); return; }   // a map click dismisses the open Menu sheet (U3: the list state too)
      if (type === 'down') { if (call('progress', 'tutorialStage', s) === 1) { call('progress', 'skipSwoop', s); return; } if (s.setPiece) call('render', 'captureCameraTouch', s); closePopover(); if (goal.open && coach.step < 0) goalCollapse(); if (bm.open) M.closeBuildMenu(); }   // U2: a map press is an outside click for the popover and the goal card; a press while the menu is up (Build it keeps it open) is the player's answer: close it and place   // the swoop-skipping click must not also open the tile inspector behind the charter card
      if (type === 'move' || type === 'down') { const i = tileIndexAt(px, py); M.hoverTile = i; if (BSU.render) { BSU.render.hoverTile = i; const rc = BSU.render.cursor; if (rc) { rc.x = px; rc.y = py; rc.on = true; } } }   // campus life pass (N29): render_fx's night light follows the pointer
      mcStep(live, { type: type, px: px, py: py, button: fin(button, 0) | 0, mods: mods });
    } catch (e) { uerr('pointer:' + type, e); }
  };
  /** wheel (hud + zoom pass): the wheel zooms AT THE CURSOR, one step per notch — a mouse notch (|dy| ≥ 40) steps at once, a trackpad's
   *  pixel stream accumulates to the same notch, and steps are rate-limited to one per 90 ms of HUD clock (rapid events coalesce);
   *  ctrl+wheel (a pinch) takes the same path with a finer notch. A sideways two-finger scroll (|dx| > 1.5·|dy|) still pans. */
  M.wheel = function (px, py, dx, dy, ctrl) {
    try {
      const s = stateOf(); if (titleOn || !s) return;
      dx = fin(dx, 0); dy = fin(dy, 0);
      if (!ctrl && Math.abs(dx) > Math.abs(dy) * 1.5) { call('render', 'panBy', clamp(dx, -120, 120), clamp(dy, -120, 120), true); if (live.state === 'PLACING' || live.state === 'DRAGGING') updateGhost(s, px, py); return; }
      if (Math.abs(dy) < 0.5) return;
      if (clock - hudSt.wheelAt > 250) hudSt.wheelAcc = 0;
      hudSt.wheelAt = clock; hudSt.wheelAcc += dy;
      if (Math.abs(hudSt.wheelAcc) < (ctrl ? WHEEL_NOTCH_PINCH : WHEEL_NOTCH)) return;
      const dir = hudSt.wheelAcc < 0 ? 1 : -1; hudSt.wheelAcc = 0;
      if (clock - hudSt.wheelStepAt < WHEEL_STEP_MS) return;
      hudSt.wheelStepAt = clock;
      call('render', 'zoomStep', dir, { x: px, y: py });
      if (live.state === 'PLACING' || live.state === 'DRAGGING') updateGhost(s, px, py);
    } catch (e) { uerr('wheel', e); }
  };
  const WHEEL_NOTCH = 40, WHEEL_NOTCH_PINCH = 8, WHEEL_STEP_MS = 90;

  // ---------------------------------------------------------------------------
  // Keyboard (ARCHITECTURE §7.4): precedence toast → focused input → card → map
  // ---------------------------------------------------------------------------
  let KEYMAP = null;
  function keyId(key, ctrl, shift) { return (ctrl ? 'C' : '') + (shift ? 'S' : '') + ':' + (typeof key === 'string' && key.length === 1 ? key.toLowerCase() : key); }
  function keymap() {
    if (KEYMAP) return KEYMAP;
    KEYMAP = new Map();
    for (const k of ((BSU.data && BSU.data.keys) || [])) KEYMAP.set(keyId(k.key, !!k.ctrl, !!k.shift), k.action);
    return KEYMAP;
  }
  function panDirOf(key) {
    const pk = (BSU.data && BSU.data.panKeys) || {}; const km = keymap();
    for (const dir in pk) for (const k of pk[dir]) {
      if (k !== key) continue;
      const bound = km.get(keyId(k, false, false));
      if (bound && bound.indexOf('pan') !== 0) continue;   // `w` is the Water overlay (data.js note); arrows + a/s/d pan
      return dir;
    }
    return null;
  }
  function keyup(key) {
    const d = panDirOf(key); if (d) held[d] = false;
    if (key === 'Shift') { heldShift = false; if (live.state === 'PLACING') updateGhostQuiet(); else if (live.state === 'DRAGGING') replanLive(); }   // roads pass: the line becomes the L again at once
    if (key === 'Alt') { heldAlt = false; if (live.state === 'DRAGGING') replanLive(); else if (live.state === 'PLACING') updateGhostQuiet(); }   // paths pass: the tie comes back (crossings pass: and the end snap, at once)
    if (key === 'i' || key === 'I') { if (heldI) { heldI = false; applySpotlight(); } }   // issue spotlight pass: releasing I restores the map
    if ((key === 'n' || key === 'N') && heldN) {   // paths pass: a TAP opens the Season panel on release; a hold was the network view
      heldN = false; const tap = !nHeldLong && clock - nDownAt < L.nTapMs; nHeldLong = false;
      if (tap) { const s = stateOf(); if (s && s.ui) doAction(s, 'season', M0); }
    }
  }
  /** paths pass: true while the map shows the network (N held, or any drag tool armed): render_fx's sheen / amber dash / Campus hub badge */
  M.networkView = function () { try { if (heldN) return true; const s = stateOf(); const t = s && s.ui ? s.ui.tool : null; const row = t ? rowOf(t.id) : null; return !!(row && row.kind === 'drag' && row.placeRule !== PLACE.FILL); } catch (e) { return false; } };   // L3: the campus network view is for paths; the Dredge & Fill drag has its own preview
  /** keyup(key) (also headless): Shift / Alt / I / N releases */
  M.keyup = function (key) { try { keyup(String(key)); } catch (e) { uerr('keyup', e); } };
  /** keydown(key, mods) → true when handled (also headless.key) */
  M.keydown = function (key, mods) {
    try {
      mods = mods || M0; const s = stateOf(); if (!s || !s.ui) return false;
      if (key === 'Shift') { if (!heldShift) { heldShift = true; if (live.state === 'PLACING') updateGhostQuiet(); else if (live.state === 'DRAGGING') replanLive(); } return false; }   // design pass: flush placement while held; roads pass: a straight line at once mid-drag
      if (key === 'Alt') { if (!heldAlt) { heldAlt = true; if (live.state === 'DRAGGING') replanLive(); else if (live.state === 'PLACING') updateGhostQuiet(); } return false; }   // paths pass: "no tie" while held (crossings pass: no end snap either: the run is re-planned at once)
      const isBackquote = mods.code === 'Backquote' || key === '`';
      // (1) decision toast
      if (toast) {
        const tkeys = (BSU.data && BSU.data.toastKeys) || { yes: ['y', 'Enter'], no: ['n', 'Escape'] };
        if (toast.options && key.length === 1 && key >= '1' && key <= '9') { const o = toast.options[Number(key) - 1]; if (o) { answerToast(toast.id, o.key); return true; } }   // football pass D: 1/2/3 pick an engine option
        if (tkeys.yes.indexOf(key) >= 0) { answerToast(toast.id, 'yes'); return true; }
        if (tkeys.no.indexOf(key) >= 0) { answerToast(toast.id, 'no'); return true; }
      }
      // (2) a focused text field takes every key
      if (focusedInput) {
        if (key === 'Enter' || key === 'Escape') { if (renaming && focusedInput === renaming.input) { if (key === 'Enter') commitRename(s); else cancelRename(); return true; } if (focusedInput === E['title-seed'] && key === 'Enter') { charterClick(); return true; } }
        return false;
      }
      // (3-) the student voice dialog: Esc declines (its dismiss action); Enter is left alone (accepting is a choice)
      if (voiceOpen() && key === 'Escape' && !card && !s.ui.tool && !insp && !sheet.open && !s.ui.panel) { answerVoice(false); return true; }
      // (3) an open card takes Enter / Escape
      if (card) {
        if (key === 'Enter') { cardPrimary(s); return true; }
        if (key === 'Escape' && !s.ui.tool && !insp && !sheet.open && !s.ui.panel) { if (card.spec.modal === true) return true; cardDismiss(s); return true; }   // Esc peels one layer: tool → inspect → Menu sheet → card (U3: the card's dismiss action)
      }
      if (titleOn) { if (key === 'Escape' && (sheet.open || s.ui.panel)) { M.openPanel(null); return true; } return false; }   // framing pass: Esc closes How to play / About / Settings on the title screen
      // (3b) the coach-mark tour owns the keyboard while it is up: Enter/→/Space next, ← back, Esc skips
      if (coach.step >= 0 && !coach.paused) {
        if (key === 'Enter' || key === 'ArrowRight' || key === ' ') { coachNext(s, 1); return true; }
        if (key === 'ArrowLeft') { coachNext(s, -1); return true; }
        if (key === 'Escape') { coachFinish(s, false); return true; }
        return true;
      }
      // (4) the map
      if (isBackquote) { toggleDebug(s); return true; }
      if (key === 'Escape') {
        if (closePopover()) return true;   // U2: the open popover goes first
        if (menuEdit) { M.closeMenuEditor(); return true; }   // menu layout pass: Esc closes the Edit menu overlay before anything else
        if (bm.open) { M.closeBuildMenu(); return true; }
        if (mcStep(live, { type: 'key', key: 'Escape', px: lastPx, py: lastPy })) return true;
        if (pal.open) { M.openPalette(false); return true; }   // U2: the Build sheet, once the tool is down
        if (sheet.open || s.ui.panel) { M.openPanel(null); return true; }   // U3: Esc closes the Menu sheet whatever it shows
        if (card) { cardDismiss(s); return true; }
        if (spotToggled || (issuesApi() && issuesApi().selectedId() !== null)) { clearIssueUi(); return true; }   // issue spotlight pass: Esc #5 clears the issue selection / spotlight
        if (notifs.length || snackQueue.length) { M.dismissNotifs(); return true; }   // gator pass: Esc #6 clears the notification stack
        if (goal.open && coach.step < 0) { goalCollapse(); return true; }   // U2: Esc #7 folds the goal card to its pill
        return false;
      }
      // issue spotlight pass: I is handled here (not in data.keys, data.js is not edited in this pass): tap = next issue, hold = spotlight, Shift+I = toggle spotlight
      if ((key === 'i' || key === 'I') && !mods.ctrl && !mods.meta && !mods.alt) {
        if (mods.shift) { toggleSpotlight(); return true; }
        if (!mods.repeat) cycleIssue(s, 1);
        heldI = true; applySpotlight(); return true;
      }
      // paths pass: N held = the network view (connected surfaces green, unconnected amber, the Campus hub badge); the Season panel opens on a TAP's release (keyup)
      if ((key === 'n' || key === 'N') && !mods.ctrl && !mods.meta && !mods.alt && !mods.shift) {
        if (mods.repeat) nHeldLong = true;
        else if (!heldN) { heldN = true; nDownAt = clock; nHeldLong = false; }
        return true;
      }
      // U4: the Build sheet owns ← → ↑ ↓ (cards), Enter / Space (arm the focused card) and / (search) while the keyboard is in it
      if ((pal.open || bm.open) && !mods.ctrl && !mods.meta && !mods.alt) {
        if (kb.in && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') && kbArrow(key)) return true;
        if (kb.in && kb.id && (key === 'Enter' || key === ' ') && kbEnterOk()) { armCard(s, kb.id, false); return true; }
        if (key === '/' && !mods.repeat) { if (!bm.open) M.openBuildMenu(s, {}); const inp = E['bm-search']; if (inp && dom()) { kb.in = false; try { inp.focus(); } catch (e) { /* stub */ } } return true; }
      }
      let k = key;
      if (k === '+') k = '=';   // hud + zoom pass: + (Shift+=) and = both zoom in
      if (mods.shift && typeof mods.code === 'string' && /^Digit[1-9]$/.test(mods.code)) k = mods.code.slice(5);
      const action = keymap().get(keyId(k, !!(mods.ctrl || mods.meta), !!mods.shift)) || (mods.shift ? keymap().get(keyId(k, !!(mods.ctrl || mods.meta), false)) : null);
      const pd = (!mods.ctrl && !mods.meta) ? panDirOf(key) : null;
      if (pd) { held[pd] = true; return true; }
      if (!action) return false;
      return doAction(s, action, mods);
    } catch (e) { uerr('keydown', e); return false; }
  };
  function doAction(s, action, mods) {
    switch (action) {
      case 'pause': { const sp = fin(s.ui.speed, 1); M.setSpeed(s, sp === 0 ? (fin(s.ui.speedBefore, 1) || 1) : 0); return true; }
      case 'speed1': M.setSpeed(s, 1); return true;
      case 'speed2': M.setSpeed(s, 2); return true;
      case 'speed4': M.setSpeed(s, 4); return true;
      case 'speed8': M.setSpeed(s, 8); return true;
      case 'budget': M.openPanel(s.ui.panel === 'budget' ? null : 'budget'); return true;
      case 'season': M.openPanel(s.ui.panel === 'season' ? null : 'season'); return true;
      case 'storm': M.openPanel(s.ui.panel === 'storm' ? null : 'storm'); return true;   // qa pass 4: no cone gate — since P4 the panel offers precautions with no storm (the topbar button never had the gate)
      case 'milestones': M.openPanel(s.ui.panel === 'milestones' ? null : 'milestones'); return true;
      case 'land': M.openPanel(s.ui.panel === 'land' ? null : 'land'); return true;   // L2: O (L is the Milestones panel)
      case 'overlayFlood': case 'overlayWater': case 'overlayMosquito': case 'overlayPower': case 'overlayCoverage': case 'overlayEcology': {
        const ov = { overlayFlood: OV.FLOOD, overlayWater: OV.WATER, overlayMosquito: OV.MOSQUITO, overlayPower: OV.POWER, overlayCoverage: OV.COVERAGE, overlayEcology: OV.ECOLOGY }[action];
        M.setOverlay(s, s.ui.overlay === ov ? OV.NONE : ov); return true;
      }
      case 'zoomOut': call('render', 'zoomStep', -1, null); return true;
      case 'zoomIn': call('render', 'zoomStep', 1, null); return true;
      case 'hud': M.cycleHud(1); return true;   // hud + zoom pass / U2: H hides the HUD, H again restores
      case 'hudFull': M.setHudMode('full'); return true;   // Shift+H
      case 'nextTab': cycleTab(s, 1); return true;
      case 'prevTab': cycleTab(s, -1); return true;
      case 'bulldoze': { const t = s.ui.tool; if (toolLocked) return true; M.selectTool(s, t && t.id === 'bulldoze' ? null : 'bulldoze'); return true; }
      case 'palette': { if (titleOn || s.setPiece) return true; if (pal.open) M.openPalette(false); else M.openPalette(true, { focus: true }); return true; }   // U4: G toggles the Build sheet (collapsed or expanded: closes it; closed: opens the quick bar with the keyboard in it)
      case 'buildMenu': { if (titleOn || s.setPiece) return true; if (bm.open) M.collapseBuildSheet(); else M.openBuildMenu(s, { kbd: true }); return true; }   // U4: Shift+G expands the sheet (from closed or collapsed); again = back to the quick bar
      case 'rotate': return mcStep(live, { type: 'key', key: 'r', px: lastPx, py: lastPy }) || true;
      case 'home': { const f = s.plot && s.plot.founders; if (f) call('render', 'panToTile', f.tx + 1, f.ty + 1); return true; }
      case 'follow': { const cam = s.ui.camera; if (cam && cam.follow >= 0) { call('render', 'follow', -1); } else { const a = call('agents', 'follow', s); if (a && Number.isFinite(a.id)) call('render', 'follow', a.id); } return true; }
      case 'escape': return mcStep(live, { type: 'key', key: 'Escape', px: lastPx, py: lastPy });
      case 'save': call('session', 'save', 'manual.0'); return true;
      case 'undo': doUndo(s); return true;
      case 'postcard': postcard(s); return true;
      case 'mute': toggleMute(); return true;   // U6: Shift+M (M is the Menu sheet)
      case 'menu': M.toggleMenu(); return true;   // U6: M toggles the Menu sheet (the title screen never reaches here: keydown returns before the map keys while it is on)
      case 'toastYes': return false;
      case 'debug': toggleDebug(s); return true;
      default: {
        const m = /^pick([1-9])$/.exec(action);
        if (m) { pickItem(s, parseInt(m[1], 10) - 1); return true; }
        if (action.indexOf('pan') === 0) return true;
        return false;
      }
    }
  }
  function heldPan() {
    let dx = 0, dy = 0; if (held.left) dx -= L.panPx; if (held.right) dx += L.panPx; if (held.up) dy -= L.panPx; if (held.down) dy += L.panPx;
    if (dx || dy) { const s = stateOf(); const z = s && s.ui.camera ? fin(s.ui.camera.zoom, 1) : 1; call('render', 'panBy', dx / z, dy / z, true); }
  }
  /** U5: swap the date chip's weather icon (a registry name) */
  function setSkyIcon(name) { const g = E['sky-glyph']; if (!g || g.dataset.icon === name) return; g.dataset.icon = name; while (g.firstChild) g.removeChild(g.firstChild); g.appendChild(icon(name)); }
  function toggleMute() { const s = stateOf(); if (!s) return; const set = M.settings(); const on = !set.muted; set.muted = on; call('audio', 'mute', on); M.saveSettings(); refreshMuteButtons(); }
  function refreshMuteButtons() { const set = M.settings(); const m = !!(set && set.muted); show(E['btn-mute-on'], !m); show(E['btn-mute-off'], m); if (E['btn-mute']) E['btn-mute'].title = m ? 'Unmute (Shift+M)' : 'Mute (Shift+M)'; show(E['btn-title-mute-on'], !m); show(E['btn-title-mute-off'], m); }
  function toggleDebug(s) { const open = !M.debug.open; M.debug.open = open; if (dom()) M.openPanel(open ? 'debug' : (s.ui.panel === 'debug' ? null : s.ui.panel)); call('progress', 'debugOpen', s, open); }
  function postcard(s) {
    const r = call('render', 'postcard', s, undefined); let url = typeof r === 'string' ? r : (r && typeof r.toDataURL === 'function' ? r.toDataURL('image/png') : '');
    if (!url || url.length < 40) { M.notify(s, { kind: 'info', text: 'Postcard not available here', ttl: 3000 }); return; }
    try { const a = document.createElement('a'); a.href = url; a.download = 'bayou-state-' + BSU.formatDate(dayOf(s)).replace(/[^A-Za-z0-9]+/g, '-') + '.png'; a.click(); M.notify(s, { kind: 'event', text: 'Postcard saved', ttl: 3000 }); } catch (e) { uerr('postcard', e); }
  }

  // ---------------------------------------------------------------------------
  // Tools, palette actions, ghost, placing
  // ---------------------------------------------------------------------------
  /** select a catalog row / 'bulldoze' / null (cancel); locked rows → invalid sound */
  M.selectTool = function (state, id) {
    try {
      if (typeof state === 'string' || state === null) { id = state; state = stateOf(); }
      const s = state || stateOf(); if (!s || !s.ui) return;
      if (id == null) { mcStep(live, { type: 'tool', id: null }); return; }
      if (toolLocked) return;
      if (id !== 'bulldoze') {
        const row = rowOf(id); if (!row) { uerr('selectTool', new Error('unknown tool ' + id)); return; }
        if (id !== 'founders_hall') { const u = call('buildings', 'unlocked', s, id); if (u && u.ok === false) { call('audio', 'play', 'invalid'); if (u.reason) M.notify(s, { kind: 'info', text: u.reason, ttl: 4000 }); return; } }
      }
      if (s.setPiece && !toolLocked && id !== 'founders_hall') return;
      if (insp && dom()) closeInspectDom();
      mcStep(live, { type: 'tool', id: id, px: lastPx, py: lastPy });
      if (id === 'dredge_fill') M.hint(s, 'dredgeFill');   // L3: one line, once per save, the first time the Dredge & Fill tool is armed
    } catch (e) { uerr('selectTool', e); }
  };
  M.tool = function () { const s = stateOf(); return s && s.ui ? s.ui.tool : null; };
  /** Objective 1: the Founders' ghost cannot be cancelled until placed — lockTool(on) or lockTool(state, on) */
  M.lockTool = function (a, b) { toolLocked = (typeof a === 'boolean') ? a : !!b; };
  function markToolDom(s) {
    if (!dom() || !s) return;
    const t = s.ui.tool; const id = t ? t.id : null;
    for (const k in E.itemEls) cls(E.itemEls[k], 'active', k === id);
    cls(E['btn-bulldoze'], 'active', id === 'bulldoze');
    cls(E.world, 'placing', !!id);
    if (!id) { show(E['ghost-label'], false); }
  }
  function ghostLabel(px, py, l1, l2, color) {
    const g = E['ghost-label']; if (!g) return;
    setText(E['ghost-l1'], l1); setText(E['ghost-l2'], l2 || ''); show(E['ghost-l2'], !!l2);
    g.dataset.color = color || 'green';
    const vw = fin(window.innerWidth, 1280), vh = fin(window.innerHeight, 800); const w = fin(g.offsetWidth, 200) || 200, h = fin(g.offsetHeight, 40) || 40;
    g.style.left = Math.round(clamp(px + 18, 4, vw - w - 4)) + 'px'; g.style.top = Math.round(clamp(py + 18, 4, vh - h - 4)) + 'px';
    show(g, true);
  }
  function ghostTarget(s, tool, px, py) {
    const t = call('render', 'screenToTile', px, py); if (!t) return null;
    let tx = Math.floor(fin(t.tx, 0)), ty = Math.floor(fin(t.ty, 0)); let cove = false;
    let pinned = false;   // issues v2: an armed ghost sits on the recommended spot until the pointer travels onto the map, then snaps to it within ~2 tiles; a building on the spot drops the pin
    if (ghostPin && ghostPin.id === tool.id && live.state !== 'DRAGGING') {
      if (call('buildings', 'at', s, ghostPin.tx, ghostPin.ty)) ghostPin = null;
      else {
        let near = !!ghostPin.fresh;
        if (!near) { const a = call('render', 'tileToScreen', ghostPin.tx, ghostPin.ty), b2 = call('render', 'tileToScreen', ghostPin.tx + 2, ghostPin.ty + 2); if (a && b2) near = Math.hypot(px - a.x, py - a.y) <= Math.hypot(b2.x - a.x, b2.y - a.y); }
        if (near) { tx = ghostPin.tx; ty = ghostPin.ty; pinned = true; }
      }
    }
    if (tool.id === 'founders_hall' && s.plot && s.plot.founders) { const c = s.plot.cove || []; const i = BSU.inBounds(tx, ty) ? ty * W + tx : -1; cove = i >= 0 && c.indexOf(i) >= 0; tx = s.plot.founders.tx; ty = s.plot.founders.ty; }
    const g = { tx: clamp(tx, 0, W - 1), ty: clamp(ty, 0, HGT - 1), cove: cove, setback: false };
    // design pass — soft spacing: a footprint that would touch another building snaps one tile out to leave a gap (Shift = flush)
    const row = rowOf(tool.id);
    if (row && row.kind === 'footprint' && tool.id !== 'founders_hall' && !heldShift && !cove && !pinned) {
      const sb = call('buildings', 'setbackSpot', s, tool.id, g.tx, g.ty, { rot: tool.rot });
      // connector pass: the setback must never push the ghost off its path — keep the candidate that touches a path
      // outright, else the one with the shorter tie, else the snapped one (Shift still forces flush)
      if (sb && sb.snapped && pathScore(s, tool, sb.tx, sb.ty) >= pathScore(s, tool, g.tx, g.ty)) { g.tx = sb.tx; g.ty = sb.ty; g.setback = true; }
    }
    return g;
  }
  /** how well a footprint candidate reaches the path network: touching 200, a tie 100 − its length, unplaceable −1 */
  function pathScore(s, tool, tx, ty) {
    const r = call('buildings', 'canPlace', s, tool.id, tx, ty, { rot: tool.rot, ignoreCash: true });
    if (!r || !r.ok) return -1;
    return r.connector && Array.isArray(r.connector.tiles) ? 100 - r.connector.tiles.length : 200;
  }
  /** re-run the ghost at the last pointer position (Shift released / pressed) */
  function updateGhostQuiet() { try { const s = stateOf(); if (s && s.ui && s.ui.tool && s.ui.tool.id !== 'bulldoze') updateGhost(s, lastPx, lastPy); } catch (e) { uerr('ghost', e); } }
  function updateGhost(s, px, py) {
    if (!s || !s.ui || !s.ui.tool) return;
    const tool = s.ui.tool;
    if (tool.id === 'bulldoze') { const i = tileIndexAt(px, py); const b = i >= 0 ? call('buildings', 'at', s, i % W, (i / W) | 0) : null; const row = b ? rowOf(b.type) : null; call('render', 'ghost', i >= 0 ? { tiles: b ? (call('buildings', 'footprint', s, b.id) || [i]) : [i], color: b && row && !row.demolishable ? 'red' : 'red', label: '' } : null); if (dom()) ghostLabel(px, py, b ? 'Demolish ' + (b.name || (row && row.name) || b.type) : 'Demolish', b && row && !row.demolishable ? 'Landmarks stay' : (b ? 'Refund 50%' : 'Click a path, road, levee, canal or fence'), 'red'); return; }
    const row = rowOf(tool.id); if (!row) return;
    const g = ghostTarget(s, tool, px, py); if (!g) return;
    const dragging = live.state === 'DRAGGING' && !(isBlockRow(row) && live.run.length <= 1);   // (a Quad Lawn pressed but not dragged yet is still the click's ghost)
    const isRing = row.id === 'levee' || row.id === 'floodwall';
    const shrank = dragging && live.run.length < lastRunLen; lastRunLen = dragging ? live.run.length : 0;   // a backtrack changes the ring maths at once: never serve the throttled copy
    // water pass: the ring preview is the machine plan's (buildings.runQuote → ring, one per candidate run on every move), so the 50-ms throttle that
    // served the previous ghost is gone: it showed the run as it was up to 50 ms before the pointer stopped ("0 tiles · $0" after a quick drag), and
    // canPlace is told not to compute its own copy of the preview (noRing)
    void shrank; void isRing;
    const opts = { rot: tool.rot, noTie: heldAlt }; if (dragging) { opts.tiles = live.run; opts.noRing = true; }
    const r = call('buildings', 'canPlace', s, tool.id, g.tx, g.ty, opts); if (!r) return;
    if (dragging) {   // paths pass: the drag end's tie / snap preview; roads pass: from the machine's plan (one quote per move) when it has one
      const pl = live.plan && live.plan.n === live.run.length ? live.plan : null; r.plan = pl;
      r.tie = heldAlt ? null : (pl ? (pl.tie || null) : (call('buildings', 'runTie', s, tool.id, live.run) || null));
      r.tieTouching = !r.tie && !heldAlt && (pl ? pl.touches : runTouches(s, live.run));
      r.cross = (pl && pl.cross) ? pl.cross : null;   // crossings pass: a crossing's banks ({shores, ties, cost, n}); the ties are not laid while Alt is held
    }
    if (dragging && isRing) lastRingMs = clock;
    lastGhost = { r: r, tx: g.tx, ty: g.ty };
    drawGhost(s, tool, row, r, g, px, py, dragging);
  }
  /** canPlace's ridgeFull is a string or terrain's {text|reason} object: the label wants text, never '[object Object]' */
  /** canPlace's sink line is {rate, year, retrofit}: the wet-feet warning in words (GDD §4.8 subsidence) */
  function sinkText(sk) { if (!sk) return ''; if (typeof sk === 'string') return sk; if (typeof sk !== 'object') return ''; if (sk.text) return sk.text; return Number.isFinite(sk.rate) ? 'Wet ground: sinks ' + sk.rate + ' ft/yr' + (Number.isFinite(sk.year) ? ' · needs Pilings by Y' + sk.year : '') + (Number.isFinite(sk.retrofit) ? ' (' + money(sk.retrofit) + ' later)' : '') : ''; }
  function ridgeText(rf) { if (!rf) return ''; if (typeof rf === 'string') return rf; if (typeof rf !== 'object') return ''; if (rf.text || rf.reason) return rf.text || rf.reason; return Number.isFinite(rf.tx) ? 'Ridge full · best open site (' + rf.tx + ', ' + rf.ty + ') at ' + rf.elev + ' ft floods at ' + (rf.floodsAt || 'rain') : ''; }
  function drawGhost(s, tool, row, r, g, px, py, dragging) {
    let color = g.cove ? 'red' : (r.color || (r.ok ? 'green' : 'red'));
    let tiles = r.tiles && r.tiles.length ? r.tiles : [g.ty * W + g.tx];
    if (dragging && live.run.length) tiles = live.run;
    // L3: a Dredge & Fill drag previews the tiles it WILL fill (the cursor tile alone cannot say), the skipped ones in red, and quotes the whole run
    const fq = (dragging && row.placeRule === PLACE.FILL && live.run.length) ? call('buildings', 'fillQuote', s, live.run) : null;
    if (fq) { color = (fq.n === 0 || !fq.affordable) ? 'red' : (fq.skipped.length ? 'yellow' : 'green'); if (fq.n) tiles = fq.tiles; }
    if (g.cove && s.plot && s.plot.cove) tiles = s.plot.cove;
    // roads pass: every drag tool previews the tiles placeRun will skip (red, the first reason in the label); nothing is placed differently
    const pl = (dragging && !fq && r.plan) ? r.plan : null;
    const crossRow = row.kind === 'drag' && [PLACE.ROAD, PLACE.BOARDWALK, PLACE.BRIDGE].indexOf(row.placeRule) >= 0;
    if (pl && crossRow) color = pl.placed === 0 ? 'red' : 'green';   // crossings pass: the run's colour is the plan's (the cursor may sit off a run whose end snapped onto a path's line)
    if (pl && pl.skipped.length) { color = pl.placed === 0 ? 'red' : 'yellow'; const sk = new Set(pl.skipped.map(function (x) { return x.i; })); tiles = live.run.filter(function (i) { return !sk.has(i); }); }   // the skipped tiles are red only, never under the run's own fill
    if (pl && pl.extra && pl.extra.length) tiles = tiles.concat(pl.extra);   // crossings pass: the landing a bridge that starts / ends on the water steps off onto
    const blk = (pl && pl.block) ? pl : null;   // campus life pass (N26): a Quad Lawn drag shows every lawn it will lay (the block reaches past the cursor to whole lawns), the refused ones red
    if (blk) { tiles = blk.tiles; color = blk.placed === 0 ? 'red' : (blk.skipped.length ? 'yellow' : 'green'); }
    const conn = (!dragging && !g.cove && r.connector && Array.isArray(r.connector.tiles) && r.connector.tiles.length) ? r.connector : (dragging && r.tie && r.tie.tiles.length ? r.tie : null);   // paths pass: the tie this placement (or this drag's end) would lay
    const cross = (dragging && r.cross && !heldAlt) ? r.cross : null, xties = cross && cross.ties.length ? cross.ties : null;   // crossings pass: one tie per bank
    const cnl = (pl && pl.canal && pl.placed > 0) ? pl.canal : null;   // water pass: where a canal run drains to, and the tiles it digs on to get there
    if (cnl && !cnl.outlet && color === 'green') color = 'yellow';
    const spec = { tiles: tiles, skipTiles: fq ? fq.skipped.map(function (x) { return x.i; }) : (pl && pl.skipped.length ? pl.skipped.map(function (x) { return x.i; }) : null), color: color, connectorTiles: (cnl && cnl.tie) ? cnl.tie.tiles : null, ringTiles: r.ring && Array.isArray(r.ring.tiles) ? r.ring.tiles : null, label: '', radius: fin(r.radius, 0), radiusCenter: { tx: g.tx, ty: g.ty } };
    if ((row.kind === 'footprint' || row.kind === 'upgrade') && !(dragging && isBlockRow(row))) spec.sprite = { id: tool.id, variant: r.needsPilings ? SPR.PILINGS : 0, tx: g.tx, ty: g.ty, rot: tool.rot };
    if (dragging && live.run.length > 1 && row.kind === 'drag' && [PLACE.PATH, PLACE.ROAD, PLACE.BOARDWALK, PLACE.BRIDGE].indexOf(row.placeRule) >= 0) { spec.line = live.run; spec.lineKind = fin(row.effects && row.effects.surfaceId, 0); }   // roads pass: the run as a stroked centreline (its L and elbow)
    call('render', 'ghost', spec);
    const tieSpecOf = function (t) { return { tiles: t.tiles, surfaces: t.surfaces || null, snap: !!t.snap, water: fin(t.water, 0), end: fin(t.end, 1) }; };
    call('render', 'tiePreview', xties ? (xties.length > 1 ? { ties: xties.map(tieSpecOf) } : tieSpecOf(xties[0])) : (conn ? { tiles: conn.tiles, surfaces: conn.surfaces || null, snap: !!conn.snap, water: fin(conn.water, 0) } : null));   // render_fx draws each as a dashed gold path (planks over water); a crossing shows one per bank
    if (!dom()) return;
    let l1, l2 = '';
    const netRow = !!(row.kind === 'footprint' && row.pathAdjacency && row.id !== 'founders_hall');
    if (fq) { const t2 = fillLines(s, fq, r); l1 = t2[0]; l2 = t2[1]; }
    else if (dragging) {
      const n = pl ? pl.placed : live.run.length; const per = fin(r.cost, row.cost) || row.cost; l1 = n + (n === 1 ? ' tile' : ' tiles') + ' · ' + money(pl ? pl.cost : per * n);   // the tiles that will be laid, at their own prices (bridge tiles ×4)
      if (pl && row.placeRule === PLACE.BRIDGE && pl.placed > 0) { const nb = pl.placed - fin(pl.landings, 0); l1 = 'Bridge ' + nb + (nb === 1 ? ' tile' : ' tiles') + (pl.landings ? ' + ' + pl.landings + ' path' : '') + ' · ' + money(pl.cost); }   // crossings pass: the deck and the gravel it lays on land, both priced
      if (pl && row.id === 'road_bridge' && pl.placed > 0) { const nb = fin(pl.bridge, 0), nr = pl.placed - nb; l1 = 'Road Bridge ' + nb + (nb === 1 ? ' tile' : ' tiles') + (nr > 0 ? ' + ' + nr + ' road' : '') + ' · ' + money(pl.cost); }   // water pass: the deck and the road it lays on the dry ground of the run
      if (pl && row.placeRule === PLACE.ROAD && pl.placed > 0 && fin(pl.piled, 0) > 0) {   // movement and scale pass (S2): the split, each part at its own price: "12 tiles road $120k · 5 tiles on pilings $110k"
        const np = fin(pl.piled, 0), nb = fin(pl.bridge, 0), nr = pl.placed - np - nb, parts = [], tl = function (k) { return k + (k === 1 ? ' tile ' : ' tiles '); };
        if (nr > 0) parts.push(tl(nr) + 'road ' + money(pl.cost - fin(pl.pileCost, 0) - fin(pl.bridgeCost, 0)));
        parts.push(tl(np) + 'on pilings ' + money(fin(pl.pileCost, 0)));
        if (nb > 0) parts.push(tl(nb) + 'bridge ' + money(fin(pl.bridgeCost, 0)));
        l1 = parts.join(' · ');
      }
      if (cnl && cnl.tie) l1 += ' + ' + money(cnl.tie.cost) + ' outlet';   // "3 tiles · $75k + $50k outlet"
      if (xties) l1 += ' + ' + money(cross.cost) + (xties.length > 1 ? ' ties (both banks)' : ((xties[0].snap ? ' snap (' : ' tie (') + bankName(xties[0].end).toLowerCase() + ')'));   // "Bridge 3 tiles · $135k + $6k ties (both banks)"
      else if (conn) l1 += ' + ' + money(conn.cost) + (conn.snap ? ' snap' : ' tie');   // "12 tiles · $24k + $8k tie"
      { const nc = pl ? fin(heldAlt ? pl.clearsRun : pl.clears, 0) : 0; if (nc > 0) l1 += ' · clears ' + nc + (nc === 1 ? ' tree' : ' trees'); }   // rule 8: a surface clears its tile
      if (blk) { const nl = fin(blk.blocks, 0); l1 = n + (n === 1 ? ' tile' : ' tiles') + ' · ' + money(blk.cost); l2 = nl + (nl === 1 ? ' lawn' : ' lawns') + ' · ' + money(fin(blk.perTile, 0)) + ' a tile' + (nl > 1 ? ' · they join into one quad' : ''); }   // "12 tiles · $90k" / "3 lawns · $7.5k a tile · they join into one quad"
      { const ring = (pl && pl.ring) || r.ring; if (ring && ring.text) l2 = ring.text; }   // water pass: buildings' wall report ("Closes the ring: holds a 5 ft surge off 14 tiles" / "Ring open: 1 gap · …" / "Open wall: …"); the old branch read a field (`closed`) the preview never had
      if (cnl) l2 = cnl.outlet ? ('Drains ' + cnl.drains + (cnl.drains === 1 ? ' tile' : ' tiles') + ' to ' + cnl.outlet + (cnl.tie ? ' · digs on ' + cnl.tie.tiles.length + (cnl.tie.tiles.length === 1 ? ' tile' : ' tiles') + ' to reach it' : '')) : ('No outlet: this canal drains nowhere' + (heldAlt ? ' (Alt held: no outlet tie)' : ' · no water within ' + fin(cnl.reach, 6) + ' tiles of its ends'));
      const st = dragStatus(s, row, r, conn); if (st) l2 = st + (l2 ? ' · ' + l2 : '');
      const sk = skipText(pl); if (sk) l2 = sk + (pl.cut > 0 ? ' · nothing is laid past it' : '') + (l2 ? ' · ' + l2 : '');   // roads pass: the first refusal and its count first
      if (!l2 && live.run.length > 1) l2 = 'Drag back to shorten · Esc cancels'; else if (st && !sk && live.run.length > 1) l2 += ' · Drag back to shorten';
    }
    else if (g.cove) { l1 = 'Not here'; l2 = 'The cove floods every rain. Build on the ridge.'; }
    else if (!r.ok && (row.placeRule === PLACE.BRIDGE || row.id === 'road_bridge') && isRunRow(row) && r.reason === 'Bridges go over water') { color = 'yellow'; l1 = money(row.cost) + ' / tile'; l2 = 'Press on the bank and drag across the water: both ends connect themselves'; }   // crossings pass: the bank is where the drag starts, not a refusal
    else if (!r.ok) { l1 = r.reason || 'Cannot build here'; l2 = r.charter ? 'State land · click to open the Land Office (O)' : (r.reason === tieReason() ? 'Hold N to see the campus network' : (ridgeText(r.ridgeFull) || sinkText(r.sink) || '')); }   // L2: the charter line
    else {
      l1 = money(r.cost); if (isRunRow(row) && !isBlockRow(row)) l1 += ' / tile';
      if (r.piled) l1 += ' on pilings';   // S2: the Campus Road over marsh
      if (conn) l1 += ' + ' + money(conn.cost) + ' tie';   // "$600k + $8k tie"
      if (r.needsGrading) l1 += ' · Grade the site +' + money(r.gradingCost || 0); else if (r.needsPilings) l1 += ' · Pilings +' + money(r.pilingsCost || 0);
      if (call('buildings', 'clearsPlants', tool.id) === true) { const nc = fin(call('buildings', 'plantsOn', s, (r.tiles || []).concat(conn && conn.tiles ? conn.tiles : [])), 0); if (nc > 0) l1 += ' · clears ' + nc + (nc === 1 ? ' tree' : ' trees'); }   // water pass (N5): a building clears its footprint
      if (ridgeText(r.ridgeFull)) l2 = ridgeText(r.ridgeFull); else if (sinkText(r.sink)) l2 = sinkText(r.sink); else if (r.ring && r.ring.text) l2 = r.ring.text; else if (!r.affordable) l2 = 'Not enough cash';
      else { const uw = utilityWarning(s, row, r); if (uw) l2 = uw; }
      if (!l2 && row.kind === 'paint') l2 = 'Drag to paint an area';   // goal pass
      if (isBlockRow(row)) l2 = (l2 ? l2 + ' · ' : '') + 'Click for one lawn · drag to lay a block';   // campus life pass (N26)
      if (netRow) { const st = netStatus(r, conn); l2 = st + (l2 ? ' · ' + l2 : ''); }   // paths pass: Connected / Ties in (+$8k, 4 tiles) / Can't reach a path…
      if (g.setback) l2 = (l2 ? l2 + ' · ' : '') + 'Setback · hold Shift to place flush';
      if (tool.rot) l1 += ' · rotated (R)';
      if (row.placeRule === PLACE.FILL && r.ok) { const t2 = fillLines(s, { n: 1, cost: fin(r.cost, row.cost), ecology: fin(row.effects.ecologyPerTile, 0), days: fin(BSU.params.terrain.fill.days, 10), skipped: [], affordable: r.affordable !== false }, r); l1 = t2[0]; l2 = 'Drag to fill a run · ' + t2[1]; }   // L3
    }
    ghostLabel(px, py, l1, l2, color);
  }
  /** L3: the two ghost lines of a Dredge & Fill quote ({n, cost, ecology, days, skipped, affordable, reason, charter}): "Fills 12 marsh tiles · $480k · 10 days" / the ecology cost or why tiles are skipped */
  function fillLines(s, q, r) {
    const n = q.n | 0, days = fin(q.days, 10);
    if (n <= 0) return [q.reason || (r && r.reason) || 'Cannot fill here', q.charter ? 'State land · click to open the Land Office (O)' : ''];
    const eco = Math.round(Math.abs(fin(q.ecology, 0)) * 10) / 10, sk = q.skipped || [];
    const l1 = 'Fills ' + n + ' marsh ' + (n === 1 ? 'tile' : 'tiles') + ' · ' + money(q.cost) + ' · ' + days + ' days';
    let l2 = eco > 0 ? 'Ecology −' + eco + ' · permanent' : '';
    if (!q.affordable) l2 = 'Not enough cash' + (l2 ? ' · ' + l2 : '');
    else if (sk.length) l2 = sk.length + (sk.length === 1 ? ' tile' : ' tiles') + ' skipped: ' + (sk[0].reason || 'not fillable') + (l2 ? ' · ' + l2 : '');
    return [l1, l2];
  }
  // paths pass: the ghost's network status line (one of three, the Alt note appended) and the drag end's
  function tieReason() { const B = BSU.buildings; return (B && B.TIE_REASON) || "Can't reach a path: draw one from campus first"; }
  function tieWords(t) { const n = t.tiles.length; return '+' + money(t.cost) + ', ' + n + (n === 1 ? ' tile' : ' tiles') + (t.water > 0 ? ', ' + t.water + ' over water' : ''); }
  function netStatus(r, conn) {
    if (conn) return 'Ties in (' + tieWords(conn) + ')';
    if (r.tieSkipped && r.tieSkipped.tiles) return 'No tie (Alt held): ' + r.tieSkipped.tiles.length + ' tiles of gravel skipped';
    if (r.unlinked) return tieReason();
    return 'Connected';
  }
  function runTouches(s, run) { return call('buildings', 'runTouches', s, run) === true; }
  /** roads pass: the first refusal of a drag plan with its count ("3 tiles skipped: bridges span 3 water tiles at most…"); '' when nothing is skipped */
  function skipText(pl) {
    if (!pl || !pl.skipped || !pl.skipped.length) return '';
    let first = String(pl.skipped[0].reason || 'cannot build here'), n = 0;
    if (/^Not laid: /.test(first)) { for (let k = 0; k < pl.skipped.length; k++) if (!/^Not laid: /.test(String(pl.skipped[k].reason))) { first = String(pl.skipped[k].reason); break; } }   // crossings pass: the refused crossing's own reason, not "past it"
    for (let k = 0; k < pl.skipped.length; k++) if (pl.skipped[k].reason === first) n++;
    const noun = first === 'Not on water' ? 'water ' : '';
    return n + ' ' + noun + (n === 1 ? 'tile' : 'tiles') + ' skipped: ' + first.charAt(0).toLowerCase() + first.slice(1);
  }
  // crossings pass: a crossing names both banks — "Near bank: connected · Far bank: ties in (3 tiles)" (near = where the drag started)
  function bankName(end) { return end === 0 ? 'Near bank' : 'Far bank'; }
  function bankWords(sh) {
    if (sh.tie) { const n = sh.tie.tiles.length; return (sh.tie.snap ? 'snaps on (' : 'ties in (') + n + (n === 1 ? ' tile)' : ' tiles)'); }
    if (sh.touch) return 'connected';
    return 'no path within ' + fin(sh.reach, 0) + ' tiles';
  }
  function dragStatus(s, row, r, conn) {
    if (row && row.kind === 'drag' && r && r.cross && Array.isArray(r.cross.shores)) {
      if (heldAlt) return 'No tie (Alt held)';
      return r.cross.shores.map(function (sh) { return bankName(sh.end) + ': ' + bankWords(sh); }).join(' · ');
    }
    if (!row || row.kind !== 'drag' || [PLACE.PATH, PLACE.ROAD, PLACE.BOARDWALK].indexOf(row.placeRule) < 0) return '';
    if (conn) return (conn.snap ? 'Snaps onto the network (' : 'Ties in (') + tieWords(conn) + ')';
    if (heldAlt) return 'No tie (Alt held)';
    return r.tieTouching ? 'Connected' : tieReason();
  }
  /** paths pass: the one-time "Tied in" card the first time an auto-tie is laid (settings.tieCardSeen persists it; never again) */
  function firstTieCard(s, tie) {
    try {
      if (!tie || !Array.isArray(tie.tiles) || !tie.tiles.length) return false;
      const st = M.settings(); if (st.tieCardSeen) return false;
      st.tieCardSeen = true; M.saveSettings();
      M.card(s, 'firstTie', { n: tie.tiles.length, cost: fin(tie.cost, 0), water: fin(tie.water, 0), snap: !!tie.snap });
      return true;
    } catch (e) { uerr('firstTieCard', e); return false; }
  }
  // ---------------------------------------------------------------------------
  // Undo (undo pass): Ctrl/Cmd+Z and the chip both land here. buildings.undo restores the last placement / drag run exactly
  // (or says why not); the ui adds the 5 s wall-clock half of the window (D16) and tells the player what happened.
  // ---------------------------------------------------------------------------
  function undoWallOpen() { return !!BSU.headlessMode || clock - undoAtMs <= fin(PU.undoSeconds, 5) * 1000 + 250; }
  function undoLabel(info) { if (!info) return ''; let t = info.n > 1 ? info.n + ' × ' + info.name : info.name; const k = fin(info.connector, 0); if (k > 0) t += ' + ' + k + (k === 1 ? ' path tile' : ' path tiles'); return t; }   // connector pass: "Dining Hall + 3 path tiles"
  function doUndo(s) {
    if (!s) return false;
    const info = call('buildings', 'undoInfo', s);
    let r;
    if (!undoWallOpen()) r = { ok: false, reason: info ? 'Too late to undo ' + undoLabel(info) + ' (' + fin(PU.undoSeconds, 5) + ' s window)' : 'Nothing to undo' };   // the ui half of the window (5 s wall-clock, D16) closed while the sim was paused
    else r = call('buildings', 'undo', s);
    if (r && r.ok) {
      call('audio', 'play', 'tick');
      const what = undoLabel(info) || (r.name ? (r.n > 1 ? r.n + ' × ' + r.name : r.name) : 'placement');
      M.notify(s, { kind: 'info', text: 'Undid ' + what + (r.refund > 0 ? ' · refunded ' + money(r.refund) : ''), ttl: 3500 });
      undoAtMs = -1e9; paletteDirty = true;
      if (live.state === 'PLACING') updateGhostQuiet();
    } else {
      call('audio', 'play', 'invalid');
      M.notify(s, { kind: 'info', text: (r && r.reason) || 'Nothing to undo', ttl: 3500 });
      undoAtMs = -1e9;
    }
    updateUndoChip(s);
    return !!(r && r.ok);
  }
  let undoChipKey = '';
  function updateUndoChip(s) {
    if (!dom() || !E['undo-chip']) return;
    const info = s && s.ui ? call('buildings', 'undoInfo', s) : null;
    const open = !!info && undoWallOpen() && !BSU.headlessMode;
    show(E['undo-chip'], open);
    if (!open) { undoChipKey = ''; return; }
    const key = info.id + '|' + info.n + '|' + info.refund; if (key !== undoChipKey) { undoChipKey = key; setText(E['undo-main'], 'Undo ' + undoLabel(info) + (info.refund > 0 ? ' · refund ' + money(info.refund) : '')); E['undo-chip'].title = 'Take back ' + undoLabel(info) + (info.refund > 0 ? ' and refund ' + money(info.refund) : '') + ' (Ctrl+Z)'; }
    const left = clamp(1 - (clock - undoAtMs) / (fin(PU.undoSeconds, 5) * 1000), 0, 1);
    const f = E['undo-fill']; if (f && f.style) f.style.width = Math.round(left * 100) + '%';
  }
  function clickPlace(s, px, py, mods) {
    if (!s || !s.ui.tool) return false;
    heldShift = !!(mods && mods.shift);
    const tool = s.ui.tool;
    if (tool.id === 'bulldoze') {
      const i = tileIndexAt(px, py); if (i < 0) return false;
      const b = call('buildings', 'at', s, i % W, (i / W) | 0);
      const r = b ? call('buildings', 'remove', s, b.id, 'demolish') : call('buildings', 'remove', s, { tile: i }, 'demolish');
      if (r && r.ok) { call('audio', 'play', 'tick'); if (dom()) ghostLabel(px, py, 'Removed' + (r.refund ? ' · refund ' + money(r.refund) : ''), '', 'green'); }   // undo covers the last placement only (GDD §11.2 / D16) — do not promise it here
      else { call('audio', 'play', 'invalid'); if (dom()) { ghostLabel(px, py, r && r.reason ? r.reason : 'Nothing here', '', 'red'); shakeLabel(); } }
      return false;   // the bulldozer stays selected
    }
    const row = rowOf(tool.id); if (!row) return false;
    const g = ghostTarget(s, tool, px, py); if (!g) return false;
    if (g.cove) { call('audio', 'play', 'invalid'); if (dom()) shakeLabel(); return false; }
    const pre = (lastGhost && lastGhost.tx === g.tx && lastGhost.ty === g.ty) ? lastGhost.r : null;
    const r = call('buildings', 'place', s, tool.id, g.tx, g.ty, { rot: tool.rot, noTie: heldAlt });
    if (r && r.ok) {
      call('audio', 'play', 'place'); undoAtMs = clock;
      if (toolLocked) toolLocked = false;
      const tie = r.connector && r.connector.tiles && r.connector.tiles.length ? r.connector : null;
      if (dom()) ghostLabel(px, py, row.placeRule === PLACE.FILL ? 'Filling 1 marsh tile · ' + money(r.cost) + ' · ready in ' + fin(BSU.params.terrain.fill.days, 10) + ' days' : 'Placed · ' + money(r.cost) + (tie ? ' (incl. ' + money(tie.cost) + ' tie)' : ''), 'Ctrl+Z to undo', 'green');
      placedHint(s, row, pre);
      if (tie) firstTieCard(s, tie);
      return true;
    }
    call('audio', 'play', 'invalid');
    if (dom()) { ghostLabel(px, py, r && r.reason ? r.reason : 'Cannot build here', r && r.charter ? 'State land · click to open the Land Office (O)' : ((r && r.reason === tieReason()) ? 'Hold N to see the campus network' : ''), 'red'); shakeLabel(); }
    if (r && r.charter) charterRefusal(s, r.charter);   // L2: the Land Office reason with a button that opens the panel on that section
    else if (r && r.reason === tieReason()) tieRefusal(s, pre, g);
    else if (!heldShift && !toolLocked) M.notify(s, { kind: 'info', text: row.name + ': ' + (r && r.reason ? r.reason : 'cannot build here'), ttl: 4000, stamp: 'placeRefused', action: (r && /^Receivership/.test(r.reason || '')) ? { label: 'Why?', card: 'receiver' } : null });   // release pass: the click drops the tool, so the reason is a snackbar   // paths pass: the P2 reason with a Show me that pans to the nearest network tile
    return false;
  }
  // L2: a tool refused on unchartered land. The first refusal is noted (the "Charter your first section" goal's trigger); the toast carries
  // the reason, a Land Office button that opens the panel on that section and a Show me that pans to the section's centre.
  function charterReason() { const L = BSU.land; return (L && L.CHARTER_REASON) || 'Charter this section at the Land Office'; }
  function charterRefusal(s, ch) {
    try {
      if (!ch) return;
      call('land', 'noteRefusal', s);
      const sec = call('land', 'section', s, ch.id) || null;
      const cx = sec ? ((sec.x0 + sec.x1) >> 1) : fin(ch.tx, -1), cy = sec ? ((sec.y0 + sec.y1) >> 1) : fin(ch.ty, -1);
      const why = sec && !sec.forSale ? ' It is not next to your land yet.' : (sec && sec.locked ? ' Needs prestige ' + sec.gate + '.' : '');
      M.notify(s, { kind: 'info', text: (ch.reason || charterReason()) + '.' + why, ttl: 7000, stamp: 'charterRefusal', action: { label: 'Land Office', fn: function () { M.openLandOffice(ch.id); } }, showMe: cx >= 0 ? { tx: cx, ty: cy } : undefined });
    } catch (e) { uerr('charterRefusal', e); }
  }
  /** open the Land Office with section `id` selected (ui_panels' panel; a plain open when it is absent) */
  M.openLandOffice = function (a, b) { try { const id = (a && typeof a === 'object') ? b : a; const LP = M.panels && M.panels.land; if (LP) { LP.selected = Number.isFinite(id) ? (id | 0) : LP.selected; LP.confirm = null; } M.openPanel('land'); } catch (e) { uerr('openLandOffice', e); } };   // (id) or (state, id): progress's ui() passes the state first
  function tieRefusal(s, pre, g) {
    const near = (pre && pre.nearest) || call('buildings', 'nearestNetwork', s, g.tx, g.ty) || null;
    M.notify(s, { kind: 'info', text: tieReason() + (near ? ' (the nearest campus path is ' + Math.round(fin(near.d, 0)) + ' tiles away)' : ''), ttl: 7000, stamp: 'tieRefusal', showMe: near ? { tx: near.tx, ty: near.ty, tiles: [near.i] } : undefined });
  }
  function shakeLabel() { const g = E['ghost-label']; if (!g) return; cls(g, 'shake', true); shakeUntil = clock + 400; }
  function finishRun(s, run) {
    if (!s || !s.ui.tool || !run || !run.length) return;
    const tool = s.ui.tool;
    if (run.length === 1 && isBlockRow(rowOf(tool.id))) {   // campus life pass (N26): a press and release on one tile is a CLICK: one lawn where the ghost stood, and one click ends a click-placement (release pass)
      const ok = clickPlace(s, lastPx, lastPy, { ctrl: false, shift: heldShift, meta: false, alt: heldAlt });
      return (heldShift || toolLocked || (ok && goalKeepsTool(s))) ? undefined : 'drop';
    }
    const r = call('buildings', 'placeRun', s, tool.id, run, { noTie: heldAlt });
    if (!r) return;
    const placed = fin(r.placed, 0);
    for (let k = 0; k < Math.min(placed, 24); k++) call('audio', 'play', 'tick', { delayMs: 60 * k });
    if (placed > 0) {
      undoAtMs = clock;
      const tie = r.tie && r.tie.tiles && r.tie.tiles.length ? r.tie : null;
      const ties = Array.isArray(r.ties) && r.ties.length > 1 ? r.ties : null; let tiesCost = 0; if (ties) for (const t of ties) tiesCost += fin(t.cost, 0);   // crossings pass: one per bank
      if (dom()) {
        const fillRun = tool.id === 'dredge_fill';   // L3
        ghostLabel(lastPx, lastPy, fillRun ? 'Filling ' + placed + ' marsh ' + (placed === 1 ? 'tile' : 'tiles') + ' · ' + money(r.cost) + ' · ready in ' + fin(BSU.params.terrain.fill.days, 10) + ' days' : placed + (placed === 1 ? ' tile' : ' tiles') + ' · ' + money(r.cost) + (ties ? ' (incl. ' + money(tiesCost) + ' ties, both banks)' : (tie ? ' (incl. ' + money(tie.cost) + (tie.snap ? ' snap)' : ' tie)') : '')), 'Ctrl+Z to undo', 'green');
      }
      if (tie) firstTieCard(s, tie);
    }
    else {
      const sk = r.skipped && r.skipped[0]; call('audio', 'play', 'invalid');
      const ch = sk && typeof sk.reason === 'string' && sk.reason.indexOf(charterReason()) === 0 ? (call('land', 'refusal', s, [sk.i]) || null) : null;   // L2: a drag onto state land
      if (dom()) { ghostLabel(lastPx, lastPy, sk && sk.reason ? sk.reason : 'Nothing placed', ch ? 'State land · open the Land Office (O)' : '', 'red'); shakeLabel(); }
      if (ch) charterRefusal(s, ch);
      if (!ch && sk && /cash/i.test(String(sk.reason || ''))) { M.notify(s, { kind: 'info', text: (rowOf(tool.id) || { name: 'That' }).name + ': ' + sk.reason, ttl: 4000, stamp: 'placeRefused' }); return 'drop'; }   // release pass
    }
  }

  // ---------------------------------------------------------------------------
  // Inspect (GDD §11.3)
  // ---------------------------------------------------------------------------
  function gatorsOf(s) { const g = (call('wildlife', 'gators', s) || []).slice(); if (s && s.wildlife && s.wildlife.leGrand) g.push(s.wildlife.leGrand); return g; }
  function gatorNear(s, tx, ty) { let best = null, bd = 1.5; for (const g of gatorsOf(s)) { if (!g) continue; const d = Math.max(Math.abs(fin(g.tx, -99) - (tx + 0.5)), Math.abs(fin(g.ty, -99) - (ty + 0.5))); if (d < bd) { bd = d; best = g; } } return best; }
  function clickInspect(s, px, py) {
    if (!s) return false;
    const i = tileIndexAt(px, py); if (i < 0) return false;
    const tx = i % W, ty = (i / W) | 0;
    const g = gatorNear(s, tx, ty);
    if (g) { M.inspect(s, { kind: 'gator', id: g.id, legend: g === s.wildlife.leGrand }); return true; }
    const a = call('agents', 'nearest', s, tx + 0.5, ty + 0.5, 1);
    if (a) { M.inspect(s, { kind: 'agent', id: a.id }); return true; }
    const b = call('buildings', 'at', s, tx, ty);
    if (b) { M.inspect(s, { kind: 'building', id: b.id }); return true; }
    if (s.tiles.crest[i] > 0) { M.inspect(s, { kind: 'levee', i: i }); return true; }
    M.inspect(s, { kind: 'tile', i: i }); return true;
  }
  /** open the inspect panel on {kind, id?, i?} */
  M.inspect = function (state, target) {
    try {
      const s = state || stateOf(); if (!s || !target || !target.kind) return;
      insp = { kind: target.kind, id: fin(target.id, -1), i: fin(target.i, -1), legend: !!target.legend }; inspAt = -1e9; renaming = null;
      if (goal.open && coach.step < 0) goalCollapse();   // goal steps pass: one card on the left edge at a time
      if (dom()) { E.inspect.dataset.kind = insp.kind; inspCollapsed = false; syncInspectFold(); show(E.inspect, true); cls(E.hud, 'inspect-open', true); refreshInspect(s); }
      if (live.state === 'IDLE') mcSet(live, 'INSPECTING');
    } catch (e) { uerr('inspect', e); }
  };
  /** U3: fold the inspect card to its one-line pill (on / off; no argument toggles) */
  M.collapseInspect = function (on) { try { inspCollapsed = on === undefined ? !inspCollapsed : !!on; if (dom()) syncInspectFold(); return inspCollapsed; } catch (e) { uerr('collapseInspect', e); return false; } };
  M.inspectCollapsed = function () { return !!insp && inspCollapsed; };
  function syncInspectFold() { cls(E.inspect, 'collapsed', inspCollapsed); show(E['insp-fold-more'], !inspCollapsed); show(E['insp-fold-less'], inspCollapsed); if (E['btn-insp-collapse']) E['btn-insp-collapse'].title = inspCollapsed ? 'Expand' : 'Collapse'; }
  M.closeInspect = function () { closeInspectDom(); if (live.state === 'INSPECTING') mcSet(live, 'IDLE'); };
  function closeInspectDom() { insp = null; renaming = null; inspCollapsed = false; if (menuEdit) M.closeMenuEditor(); if (focusedInput && focusedInput !== E['title-seed']) focusedInput = null; if (dom()) { syncInspectFold(); show(E.inspect, false); cls(E.hud, 'inspect-open', false); } }
  function row(k, v, cls_) { const r = el('div', 'row' + (cls_ ? ' ' + cls_ : '')); r.appendChild(el('span', 'k', k)); const isNode = v && typeof v === 'object' && v.tagName; const vv = el('span', 'v', isNode ? null : v); if (isNode) vv.appendChild(v); r.appendChild(vv); return r; }   // U5: v may be a node (an icon meter, a check mark)
  function action(label, fn, cls_) { return btn(null, label, 'small' + (cls_ ? ' ' + cls_ : ''), function () { const s = stateOf(); const r = fn(s); if (r && r.ok === false && r.reason) M.notify(s, { kind: 'info', text: r.reason, ttl: 4000 }); inspAt = -1e9; }); }
  /** U5: a 0–max readout as `max` small icons, the first n lit (star for a quality, dot for a rating), the rest dim; text lines carry the same number in words */
  function meter(n, max, name) { const w = el('span', 'meter'); w.title = clamp(fin(n, 0) | 0, 0, max) + ' of ' + max; for (let k = 0; k < max; k++) w.appendChild(icon(name || 'star', 'sm' + (k < n ? '' : ' off'))); return w; }
  /** U5: a label with a check / cross after it (Power ✓): 'Power' + a small success or error icon */
  function mark(text, ok) { const w = el('span', 'mark ' + (ok ? 'ok' : 'no')); w.appendChild(el('span', null, text)); w.appendChild(icon(ok ? 'check' : 'close', 'sm')); return w; }
  /** P6: appeal 1–4 as four stars (the mean rounds) */
  function appealStars(n) { n = clamp(Math.round(fin(n, 0)), 0, 4); return n + ' of 4'; }
  /** the preset whose dishes (its first `cap`, any order) are exactly the card, or null */
  function menuPresetKey(ms) {
    const presets = (BSU.data && BSU.data.menuPresets) || {}, have = ms.menu.slice().sort().join();
    for (const key of ['cheap', 'classic', 'chef']) { const pr = presets[key]; if (pr && pr.dishes.slice(0, ms.cap).sort().join() === have) return key; }
    return null;
  }
  /** quick wins (S12): the menu's cost against the standard menu: {perMeal, monthly, text}; "Menu cost +$1.20 a meal · +$14k a month". Monthly = this kitchen's plates a month at the cost difference (a hall that has served nothing yet is estimated from its daily throughput) */
  M.menuDelta = function (s, b, ms) {
    const std = (((BSU.params && BSU.params.econ && BSU.params.econ.menu) || {}).tier || {}).standard || { cost: 6 };
    const per = Math.round((fin(ms.meanCost, 0) - fin(std.cost, 6)) * 100) / 100;
    const food = (b && call('economy', 'foodCostOf', s, b.id)) || { plates: 0 };
    const plates = fin(food.plates, 0) > 0 ? fin(food.plates, 0) : fin(ms.throughput, 0) * 30;
    const mo = Math.round(per * plates / 1000) * 1000;
    const sg = function (v) { return v > 0 ? '+' : v < 0 ? '\u2212' : ''; };
    const text = per === 0 ? 'Menu cost matches the standard menu ($' + fin(std.cost, 6).toFixed(2) + ' a meal)' : 'Menu cost ' + sg(per) + '$' + Math.abs(per).toFixed(2) + ' a meal \u00b7 ' + sg(mo || per) + money(Math.abs(mo)) + ' a month';
    return { perMeal: per, monthly: mo, text: text };
  };
  /** quick wins (S12): the appeal thermometer: appeal 1-4 maps to 0-100 %, band low (green) under a third, full (gold) from two thirds up, mid (purple) between */
  M.appealMeter = function (appeal) { const a = clamp(fin(appeal, 1), 1, 4), t = (a - 1) / 3; return { pct: Math.round(t * 100), appeal: Math.round(a * 10) / 10, band: t < 1 / 3 ? 'low' : t >= 2 / 3 ? 'full' : 'mid' }; };
  /** menu layout pass: the one-line summary the inspect panel and the overlay share — "Serves ~1,200/day · appeal ★★☆☆ · food $78k/mo · Campus Classic" */
  function menuSummary(s, b, ms) {
    const presets = (BSU.data && BSU.data.menuPresets) || {}, key = menuPresetKey(ms), food = call('economy', 'foodCostOf', s, b.id) || { total: 0 };
    const nb = function (t) { return t.replace(/ /g, '\u00a0'); }, segs = ['Serves ~' + ms.throughput.toLocaleString('en-US') + '/day', 'appeal ' + appealStars(ms.meanAppeal), 'food ' + money(food.total) + '/mo', key ? presets[key].name : 'Custom menu'];
    return segs.map(nb).join('\u00a0· ');   // no-break spaces keep each segment (and its dot) whole when the line wraps
  }
  /** P6 + menu layout pass: the inspect panel's Menu section for a kitchen — kicker + "x / cap", the one-line summary, and the Edit menu button (the presets and the dish grid live in the overlay) */
  function menuSection(s, b, ms) {
    const box = el('div', 'insp-menu'); box.id = 'insp-menu';
    const open = !!(menuEdit && menuEdit.id === b.id);
    const head = el('div', 'menu-head'); const ttl = el('span', 'menu-ttl'); ttl.appendChild(el('span', 'k', 'Menu')); ttl.appendChild(el('span', 'menu-count', ms.menu.length + ' / ' + ms.cap));
    head.appendChild(ttl);
    const eb = btn('btn-edit-menu', open ? 'Close editor' : 'Edit menu', 'small primary' + (open ? ' on' : ''), function () { if (menuEdit && menuEdit.id === b.id) M.closeMenuEditor(); else M.openMenuEditor(b.id); });
    eb.title = 'Pick dishes and presets (Esc closes)'; head.appendChild(eb);
    box.appendChild(head);
    box.appendChild(el('div', 'menu-sum', menuSummary(s, b, ms)));
    return box;
  }
  /** open the Edit menu overlay for a kitchen (default: the inspected one); false when it has no kitchen / is not built */
  M.openMenuEditor = function (id) {
    try {
      const s = stateOf(); if (!s) return false;
      const bid = id != null ? fin(id, -1) : (insp && insp.kind === 'building' ? insp.id : -1);
      const b = bid >= 0 ? call('buildings', 'get', s, bid) : null, ms = b ? call('buildings', 'menuOf', s, bid) : null;
      if (!b || !ms || b.ruin || b.built < 1) return false;
      if (!insp || insp.kind !== 'building' || insp.id !== bid) M.inspect(s, { kind: 'building', id: bid });
      menuEdit = { id: bid }; menuReason = { text: '', until: 0 }; menuSig = ''; fadeAt = -1e9;
      if (dom()) {
        if (s.ui && s.ui.panel) M.openPanel(null);
        if (bm.open) M.closeBuildMenu();
        cls(E.hud, 'menu-open', true); show(E['menu-overlay'], true); syncMenuOverlay(s); inspAt = -1e9;
      }
      return true;
    } catch (e) { uerr('openMenuEditor', e); return false; }
  };
  M.closeMenuEditor = function () {
    if (!menuEdit) return false;
    menuEdit = null; menuSig = ''; fadeAt = -1e9; inspAt = -1e9;
    if (dom()) { show(E['menu-overlay'], false); cls(E.hud, 'menu-open', false); }
    return true;
  };
  M.menuEditorOpen = function () { return !!menuEdit; };
  /** a refusal's reason (cap, one-dish floor, unknown dish) shows on the overlay's own reason line for 5 s */
  function menuFlash(text) { menuReason = { text: String(text || ''), until: clock + 5000 }; }
  /** build or update the overlay in place from the live card: the presets, the dish cells (class / title only; rebuilt only when the shown set changes, so scroll and focus stay), the count, the reason, the note */
  function syncMenuOverlay(s) {
    if (!dom() || !menuEdit || !E['menu-overlay']) return;
    const D = BSU.data || {}, dishes = D.dishes || [], presets = D.menuPresets || {};
    const b = call('buildings', 'get', s, menuEdit.id), ms = b && !b.ruin && b.built >= 1 ? call('buildings', 'menuOf', s, b.id) : null;
    if (!b || !ms) { M.closeMenuEditor(); return; }
    const r = rowOf(b.type) || { name: b.type };
    setText(E['menu-title'], (b.name || r.name) + ' · Menu'); setText(E['menu-sum'], menuSummary(s, b, ms));
    setText(E['menu-delta'], M.menuDelta(s, b, ms).text);
    { const am = M.appealMeter(ms.meanAppeal), fl = E['menu-fill']; if (fl && fl.style) { fl.style.width = Math.max(am.pct, 4) + '%'; fl.style.backgroundSize = (10000 / Math.max(am.pct, 4)) + '% 100%'; } E['menu-therm'].dataset.band = am.band; setText(E['menu-therm-n'], am.appeal.toFixed(1) + ' of 4'); }
    // presets (built once)
    const pre = E['menu-presets'];
    if (!pre.children.length) for (const key of ['cheap', 'classic', 'chef']) {
      const pr = presets[key]; if (!pr) continue;
      const pb = btn(null, pr.name, 'small preset', function () { const st = stateOf(); if (!menuEdit) return; const rr = call('buildings', 'applyMenuPreset', st, menuEdit.id, key); if (rr && rr.ok === false && rr.reason) menuFlash(rr.reason); inspAt = -1e9; syncMenuOverlay(st); });
      pb.title = pr.blurb || ''; pb.dataset.preset = key; pre.appendChild(pb);
    }
    const pk = menuPresetKey(ms);
    for (const pb of pre.children) cls(pb, 'on', pb.dataset.preset === pk);
    // dish grid
    const order = dishes.slice().sort(function (a, c) { return (ms.specials.indexOf(c.id) >= 0 ? 1 : 0) - (ms.specials.indexOf(a.id) >= 0 ? 1 : 0); }).filter(function (d) { return !d.festival || ms.menu.indexOf(d.id) >= 0 || ms.specials.indexOf(d.id) >= 0; });   // the festival special leads the grid while it is on the card and shows only then
    const sig = order.map(function (d) { return d.id; }).join(','), grid = E['menu-grid'];
    if (sig !== menuSig) {
      const keep = fin(E['menu-overlay'].scrollTop, 0); menuSig = sig; clear(grid);
      for (const d of order) {
        const cell = btn(null, null, 'dish tier-' + d.tier, function () {
          const st = stateOf(); if (!menuEdit) return; const sp = (call('buildings', 'menuOf', st, menuEdit.id) || { specials: [] }).specials.indexOf(d.id) >= 0;
          if (sp) menuFlash(d.name + ' joins every hall for the festival (free)');
          else { const rr = call('buildings', 'toggleDish', st, menuEdit.id, d.id); if (rr && rr.ok === false && rr.reason) menuFlash(rr.reason); else menuReason = { text: '', until: 0 }; }
          inspAt = -1e9; syncMenuOverlay(st);
        });
        cell.dataset.dish = d.id; cell.title = d.text + (d.window ? ' (' + d.window.start + '–' + d.window.end + ')' : '');
        cell.appendChild(el('span', 'nm', d.name));
        const chips = el('span', 'chips');
        chips.appendChild(el('span', 'chip-m cost', '$' + (Math.round(d.cost * 100) / 100)));
        chips.appendChild(el('span', 'chip-m prep', 'prep ' + d.prep));
        chips.appendChild((function () { const c = el('span', 'chip-m appeal'); c.appendChild(icon('star', 'sm')); c.appendChild(el('span', null, String(clamp(Math.round(fin(d.appeal, 1)), 1, 4)))); return c; })());   // "★4": narrow enough for four columns
        cell.appendChild(chips); grid.appendChild(cell);
      }
      if (keep > 0) E['menu-overlay'].scrollTop = keep;
    }
    for (const cell of grid.children) {
      const d = dishes.find(function (x) { return x.id === cell.dataset.dish; }); if (!d) continue;
      const listed = ms.menu.indexOf(d.id) >= 0, special = ms.specials.indexOf(d.id) >= 0, inSeason = call('buildings', 'dishActive', s, d.id) !== false;
      const c = 'btn dish tier-' + d.tier + (listed || special ? ' on' : '') + (!inSeason ? ' off-season' : '') + (special ? ' special' : '');
      if (cell.className !== c) cell.className = c;
      const nm = cell.children[0]; setText(nm, d.name + (special ? ' · special' : ''));
    }
    // count + inline reason
    const full = ms.menu.length >= ms.cap;
    setText(E['menu-count'], ms.menu.length + ' / ' + ms.cap); cls(E['menu-count'], 'full', full);
    const flash = menuReason.text && clock < menuReason.until;
    setText(E['menu-reason'], flash ? menuReason.text : full ? 'Menu is full (' + ms.cap + ' of ' + ms.cap + ') — remove a dish to add another' : 'Click a dish to add or remove it · ' + ms.cap + ' at most');
    cls(E['menu-reason'], 'flash', !!flash); cls(E['menu-reason'], 'full', !flash && full);
    setText(E['menu-note'], (ms.specials.length ? 'Festival special on the card, free · ' : '') + (ms.active.length < ms.menu.length ? (ms.menu.length - ms.active.length) + ' out of season · ' : '') + 'prep ' + (Math.round(ms.meanPrep * 10) / 10) + ' → ×' + (Math.round(ms.mult * 100) / 100) + ' throughput · $' + (Math.round(ms.meanCost * 100) / 100) + ' a plate');
  }
  function ft(v, d) { return fin(v, 0).toFixed(d == null ? 1 : d) + ' ft'; }
  /** the half-second refresh rebuilds the body; keep the player's scroll position (the P6 Menu grid made a long body common) */
  function refreshInspect(s) {
    if (!insp || !dom() || !s) return;
    const body0 = E['insp-body'], keep = body0 ? fin(body0.scrollTop, 0) : 0;
    refreshInspectBody(s);
    if (body0 && keep > 0 && body0.scrollTop !== keep) body0.scrollTop = keep;
  }
  function refreshInspectBody(s) {
    if (!insp || !dom() || !s) return;
    inspAt = clock; inspDirty = false;
    const body = E['insp-body'], acts = E['insp-actions']; clear(body); clear(acts);
    const spr = E['insp-sprite']; let hasSprite = false; let inspMeta = '';   // U5: the pill's meta line (a building's key stat, else the sub line)
    const kind = insp.kind;
    if (menuEdit && !(kind === 'building' && insp.id === menuEdit.id)) M.closeMenuEditor();   // the overlay belongs to the inspected kitchen
    if (kind === 'building') {
      const b = call('buildings', 'get', s, insp.id); if (!b) { closeInspectDom(); return; }
      const r = rowOf(b.type) || { name: b.type, effects: {}, wr: 0, tiers: [] }, ef = call('buildings', 'effectsOf', s, b) || r.effects || {}, i0 = b.ty * W + b.tx, tl = s.tiles;   // more buildings pass: what it does at its current tier
      if (!renaming) setText(E['insp-title'], b.name || r.name);
      setText(E['insp-sub'], r.name + (b.tier > 0 && r.tiers && r.tiers[b.tier - 1] ? ' · ' + (r.tiers[b.tier - 1].name || 'Tier ' + b.tier) : '') + (b.pilings ? ' · on pilings' : ''));
      call('render', 'drawIcon', spr, b.type); hasSprite = true;
      inspMeta = b.ruin ? 'Ruin' : b.built < 1 ? 'Under construction ' + Math.round(fin(b.built, 0) * 100) + '%' : b.flooded ? 'Flooded' : b.blackout ? 'No power' : ef.beds ? ef.beds + ' beds' : ef.seats ? ef.seats + ' seats' : ef.feeds ? 'feeds ~' + (ef.feeds | 0) + ' a day' : '';
      if (b.ruin) body.appendChild(row('Status', 'Ruin', 'bad')); else if (b.built < 1) body.appendChild(row('Status', 'Under construction ' + Math.round(fin(b.built, 0) * 100) + '%')); else if (b.flooded) body.appendChild(row('Status', 'Flooded', 'bad')); else if (b.blackout) body.appendChild(row('Status', 'Blackout', 'bad')); else if (b.closedUntil >= 0 && b.closedUntil > dayOf(s)) body.appendChild(row('Status', 'Closed · reopens ' + BSU.formatDate(b.closedUntil)));
      const ms = ef.feeds ? call('buildings', 'menuOf', s, b.id) : null;   // P6: a kitchen feeds its menu's throughput
      if (ms && b.built >= 1 && !b.ruin) body.appendChild(menuSection(s, b, ms));   // menu layout pass: first in the body, so the summary and Edit menu never need scrolling to
      // movement and scale pass (S6): what students do here in plain words, and who is here now (agents.visitInfo: the row's `visit`; no path, no visitors)
      { const vi = r.kind === 'footprint' ? call('agents', 'visitInfo', s, b.id) : null;
        if (vi && vi.text) {
          const vl = el('div', 'insp-visit' + (vi.reachable ? '' : ' off'), vi.text); vl.id = 'insp-visit'; body.appendChild(vl);
          if (vi.tracked) { const hr = row('Here now', vi.here + (vi.here === 1 ? ' student' : ' students') + (vi.coming ? ' · ' + vi.coming + ' on the way' : '')); hr.id = 'insp-here'; body.appendChild(hr); }
        } }
      if (b.type === 'quad') {   // campus life pass (N26): the quad this lawn is part of, and how lawns add up
        const lg = call('buildings', 'lawnGroup', s, b.id);
        if (lg) { body.appendChild(row('Quad', lg.text)); body.appendChild(row('Happiness', '+' + lg.value + ' within ' + lg.radius + ' tiles of each lawn · adds up to +' + lg.cap + ' where lawns overlap')); inspMeta = lg.lawns > 1 ? lg.tiles + '-tile quad' : inspMeta; }
      }
      if (ef.beds) body.appendChild(row('Beds', String(ef.beds))); if (ef.seats) body.appendChild(row('Seats', String(ef.seats))); if (ef.feeds) body.appendChild(row('Feeds', ms ? '~' + ms.throughput.toLocaleString('en-US') + ' a day (menu)' : String(ef.feeds)));
      if (ef.quality) body.appendChild(row('Quality', meter(ef.quality, 5, 'star')));
      if (r.programs && r.programs.length && b.built >= 1 && !b.ruin) { const pn = r.programs.length; body.appendChild(row('Programs', pn + (pn === 1 ? ' program' : ' programs') + ' offered')); const pl = el('div', 'bm-ddesc', r.programs.join(' · ')); pl.id = 'insp-programs'; body.appendChild(pl); }   // colleges pass: the Programs list on the built building's card
      body.appendChild(row('Ground', (TILE_NAMES[tl.type[i0]] || '') + ' · ' + ft(tl.elev[i0])));
      const depth = call('hydro', 'footprintDepth', s, b.id); if (Number.isFinite(depth) && depth > 0.01) body.appendChild(row('Water', ft(depth), 'water'));
      body.appendChild(row('Saturation', Math.round(fin(tl.sat[i0], 0) * 100) + '%'));
      const rate = call('terrain', 'subsidenceRate', s, i0, true); if (Number.isFinite(rate) && rate > 0) body.appendChild(row('Sinking', rate.toFixed(2) + ' ft/yr · dropped ' + fin(b.sunk, 0).toFixed(2) + ' ft'));
      if (r.wr) body.appendChild(row('Wind rating', meter(r.wr, 5, 'dot')));
      if (b.hp < 1) body.appendChild(row('Damage', Math.round((1 - fin(b.hp, 1)) * 100) + '%', 'bad'));
      // hurricane pass: what the storm on the map can do to THIS building, and what its boards change ("Prepared: damage chance 40% → 18%")
      const wf = (b.built >= 1 && !b.ruin && r.kind === 'footprint') ? call('weather', 'windField', s) : null;
      if (wf) {
        const sr = call('buildings', 'stormRisk', s, b.id), sw = sr && sr.wind, pc = function (v) { return Math.round(fin(v, 0) * 100) + '%'; };
        const sl = sw ? row('Storm', sw.prepared ? 'Prepared: damage chance ' + pc(sw.chance0) + ' → ' + pc(sw.chance) : (sw.queued ? 'Crew queued (#' + sw.queued + (sw.inTime ? '' : ', too late') + '): damage chance ' + pc(sw.chance0) + ' → ' + pc(sw.chance0 * fin(P.storm.prepChanceMult, 0.45)) + ' once boarded' : 'In ' + (wf.name || 'the storm') + '\'s wind field: damage chance ' + pc(sw.chance0)), sw.prepared ? 'good' : 'bad') : (r.wr ? row('Storm', 'Outside ' + (wf.name || 'the storm') + '\'s wind field: the wind will not damage it') : null);
        if (sl) { sl.id = 'insp-storm'; body.appendChild(sl); }
        if (sr && sr.surge) { const sg = row('Surge', sr.surge.sure ? sr.surge.depth.toFixed(1) + ' ft of water at the forecast ' + sr.surge.H + ' ft · a levee or pilings, not boards' : 'Reached only if it comes in a category stronger (' + sr.surge.H + ' ft)'); sg.id = 'insp-surge'; body.appendChild(sg); }
        if (sw && !sw.prepared && !sw.queued) { const qb = call('weather', 'prepQuote', s, 'boardUp', [b.id]); if (qb && (qb.ok || qb.cost > 0)) { const pb = action('Prepare · ' + money(qb.cost), function (st) { const q2 = call('weather', 'prepAction', st, 'boardUp', [b.id]); if (q2 && q2.ok) M.notify(st, { kind: 'money', text: 'Prepare ' + (b.name || r.name) + ' (' + money(q2.cost) + '): ' + q2.effectText, ttl: 6000, confirm: true }); return q2; }); pb.id = 'btn-insp-prepare'; pb.disabled = !qb.ok; if (!qb.ok) pb.title = qb.reason; acts.appendChild(pb); } }
      }
      if (ef.shelter) body.appendChild(row('Shelter', String(ef.shelter)));
      const util = el('span', 'marks'); if (r.needsPower) util.appendChild(mark('Power', !!b.powered)); if (r.needsWater) util.appendChild(mark('Water', !!b.watered)); if (util.children.length) body.appendChild(row('Utilities', util));
      const risk = call('hydro', 'riskAt', s, i0); if (Number.isFinite(risk) && risk >= 0.3) body.appendChild(row('Flood risk', ft(risk) + ' after 2 in of rain', 'bad'));
      if (b.type === 'generator' && b.data) body.appendChild(row('Fuel', fin(b.data.fuelDays, 0) + ' days'));
      const res = (s.agents || []).find(function (a) { return a && a.home === b.id && a.state !== 'GONE'; });
      if (res) { const q = call('agents', 'inspect', s, res.id); if (q && q.quote) body.appendChild(row('A resident', '“' + q.quote + '”', 'quote')); }
      acts.appendChild(action('Rename', function () { startRename(b); return null; }));
      if (!b.pilings && r.kind === 'footprint' && b.built >= 1 && !b.ruin) { const pq = call('buildings', 'canPlace', s, 'pilings', b.tx, b.ty, { target: b.id, ignoreCash: true }); const pb = action('Pilings' + (pq && fin(pq.cost, 0) > 0 ? ' · ' + money(pq.cost) : ''), function (st) { return call('buildings', 'retrofitPilings', st, b.id, {}); }); pb.id = 'btn-insp-pilings'; litClass(pb, 'insp:pilings'); acts.appendChild(pb); }   // goal steps pass: priced, and lit by the sinking goal's step
      if (b.hp < 1 && !b.ruin) { const rb = action('Repair', function (st) { return call('buildings', 'repair', st, b.id); }); rb.id = 'btn-insp-repair'; litClass(rb, 'insp:repair'); acts.appendChild(rb); }
      // paths pass: a grey "Not connected" pill on a building off the network, with the tray's Link it (the tie from linkQuote: gravel, planks over water)
      if (r.pathAdjacency && b.type !== 'founders_hall') {
        const lq = call('buildings', 'linkQuote', s, b.id) || null;
        if (lq && lq.reason !== 'Already linked') {
          const pill = el('div', 'insp-pill grey', 'Not connected'); pill.id = 'insp-netpill'; pill.title = lq.ok ? ('No path reaches Founders\' Hall: Link it lays ' + lq.tiles.length + (lq.tiles.length === 1 ? ' tile' : ' tiles') + ' for ' + money(lq.cost)) : (lq.reason || 'No path reaches Founders\' Hall');
          body.insertBefore(pill, body.firstChild);
          acts.appendChild(action(lq.ok ? 'Link it · ' + money(lq.cost) : 'Link it', function (st) { const r2 = call('buildings', 'linkBuilding', st, b.id); if (r2 && r2.ok) { if (issuesApi()) issuesApi().invalidate(); inspDirty = true; M.notify(st, { kind: 'info', text: 'Linked to campus: ' + r2.placed + (r2.placed === 1 ? ' tile' : ' tiles') + ' of path · ' + money(r2.cost), ttl: 3500 }); } return r2; }, 'link'));
        }
      }
      // goal steps pass: the upgrade says what it buys ("Upgrade to The Cauldron · $8M" + "45,000 seats · night games · 6 days"); when it cannot be
      // bought the button is disabled and the reason is text on the card; while it is under way the card says so and when it ends; the top tier shows nothing
      if (r.tiers && r.tiers.length) {
        const q = call('buildings', 'upgradeQuote', s, b.id) || null, nx = q && q.next;
        if (q && q.inProgress) { const left = fin(q.doneDay, 0) - dayOf(s); const up = el('div', 'insp-up'); up.id = 'insp-upgrade'; up.appendChild(el('div', 'up-now', 'Upgrading' + (nx ? ' to ' + nx.name : '') + ' · done ' + (left <= 0 ? 'today' : left === 1 ? 'in 1 day' : 'in ' + left + ' days') + ' · closed until then')); acts.appendChild(up); }
        else if (nx) {
          const up = el('div', 'insp-up'); up.id = 'insp-upgrade';
          const ub = action('Upgrade to ' + nx.name + ' · ' + money(nx.cost), function (st) { const rr = call('buildings', 'upgrade', st, b.id); if (rr && rr.ok) lightControl(null); return rr; }, 'primary'); ub.id = 'btn-insp-upgrade';
          if (!q.ok) { ub.disabled = true; ub.setAttribute('aria-disabled', 'true'); ub.setAttribute('aria-describedby', 'insp-up-why'); }
          litClass(ub, 'insp:upgrade'); up.appendChild(ub);
          const gain = []; if (nx.w) gain.push('a larger ' + nx.w + ' × ' + nx.h + ' site (shown on the map)'); if (nx.seats) gain.push(fmtInt(nx.seats) + ' seats'); if (nx.night) gain.push('night games'); if (q.gains) for (const gl of q.gains) gain.push(gl); if (nx.upkeep) gain.push(money(nx.upkeep) + '/mo upkeep'); gain.push(nx.buildDays + (nx.buildDays === 1 ? ' day' : ' days') + ' to build'); gain.push('closed while it upgrades');
          up.appendChild(el('div', 'up-gain', gain.join(' · ')));
          if (!q.ok) { const why = el('div', 'up-why', q.needs && q.needs.length ? 'Needs ' + q.needs.join(' · ') : (q.reason || 'Not available yet')); why.id = 'insp-up-why'; up.appendChild(why); }
          if (q.site) {   // movement and scale pass (S13): the tier's larger site is on the map before anything is paid; what is in the way is red, with a Show me
            const badT = (q.blockers || []).map(function (k) { return k.i; }).filter(function (i) { return i >= 0; });
            call('render', 'siteOutline', q.site.tiles, badT, 900);
            if (q.show) { const sb = action('Show me what is in the way', function () { call('render', 'panToTile', q.show.tx, q.show.ty); if (badT.length) call('render', 'flashTiles', badT, 6000); return null; }); sb.id = 'btn-insp-up-show'; up.appendChild(sb); }
          }
          acts.appendChild(up);
        }
      }
      // movement and scale pass (S13, S16): a building on a smaller site than its row has now (a save from before it grew) keeps that site and is drawn at
      // that size; the card offers a free rebuild at full size when the ground is free. Nothing else on the map is moved, deleted or overlapped.
      if (r.kind === 'footprint' && b.built >= 1 && !b.ruin && !(b.upgradeDoneDay >= 0) && call('buildings', 'isCompact', s, b)) {
        const gq = call('buildings', 'growQuote', s, b.id);
        if (gq && gq.compact) {
          const up = el('div', 'insp-up'); up.id = 'insp-grow';
          const gb = action('Rebuild at full size · ' + gq.w + ' × ' + gq.h + ' · free', function (st) { const rr = call('buildings', 'grow', st, b.id); if (rr && rr.ok) M.notify(st, { kind: 'info', text: (b.name || r.name) + ' rebuilt at full size (' + rr.w + ' × ' + rr.h + ').', ttl: 4000 }); return rr; }); gb.id = 'btn-insp-grow';
          if (!gq.ok) { gb.disabled = true; gb.setAttribute('aria-disabled', 'true'); gb.setAttribute('aria-describedby', 'insp-grow-why'); }
          up.appendChild(gb);
          up.appendChild(el('div', 'up-gain', 'Built on the older ' + b.w + ' × ' + b.h + ' site, and it stays that size until you rebuild it. The full site is shown on the map; nothing else moves.'));
          const badG = (gq.blockers || []).map(function (k) { return k.i; }).filter(function (i) { return i >= 0; });
          if (!gq.ok) { const why = el('div', 'up-why', gq.reason || 'Not available yet'); why.id = 'insp-grow-why'; up.appendChild(why); }
          if (!gq.ok && gq.show) { const sb = action('Show me what is in the way', function () { call('render', 'panToTile', gq.show.tx, gq.show.ty); if (badG.length) call('render', 'flashTiles', badG, 6000); return null; }); sb.id = 'btn-insp-grow-show'; up.appendChild(sb); }
          call('render', 'siteOutline', gq.tiles, badG, 900);
          acts.appendChild(up);
        }
      }
      if (b.type === 'generator') acts.appendChild(action('Refuel +3 days $5k', function (st) { return call('buildings', 'refuel', st, b.id); }));
      if (b.type === 'wildlife_post') acts.appendChild(action((b.data && b.data.nutriaBounty ? 'On · ' : '') + 'Nutria bounty', function (st) { return call('buildings', 'setPolicy', st, b.id, 'nutriaBounty', !(b.data && b.data.nutriaBounty)); }));
      if (b.type === 'abatement') acts.appendChild(action(b.data && b.data.active === false ? 'Abatement off → on' : 'Abatement on → off', function (st) { return call('buildings', 'setPolicy', st, b.id, 'active', !(b.data && b.data.active !== false)); }));
      if ((tl.type[i0] === T.WET || tl.type[i0] === T.DRAINED) && r.kind === 'footprint') acts.appendChild(action('Re-grade', function (st) { return call('buildings', 'regrade', st, b.id); }));
      if (r.demolishable !== false) acts.appendChild(action('Demolish', function (st) { const rr = call('buildings', 'remove', st, b.id, 'demolish'); if (rr && rr.ok) { closeInspectDom(); } return rr; }, 'danger'));
    } else if (kind === 'tile' || kind === 'levee') {
      const i = insp.i; if (i < 0 || i >= N) { closeInspectDom(); return; }
      const t = call('terrain', 'tileAt', s, i % W, (i / W) | 0) || { type: s.tiles.type[i], elev: s.tiles.elev[i], depth: s.tiles.depth[i], sat: s.tiles.sat[i], stand: s.tiles.stand[i], mosq: s.tiles.mosq[i], subs: s.tiles.subs[i], flags: s.tiles.flags[i], drainsTo: 'ground', crest: s.tiles.crest[i], integrity: s.tiles.integrity[i], sandbag: s.tiles.sandbag[i] };
      const tname = TILE_NAMES[t.type] || 'Ground';
      if (kind === 'levee') {
        const runs = call('buildings', 'leveeRuns', s) || []; const run = runs.find(function (x) { return x && x.tiles && x.tiles.indexOf(i) >= 0; });
        const rname = run ? ((s.runNames && s.runNames[run.key]) || run.name || '') : '';
        setText(E['insp-title'], rname || 'Levee'); setText(E['insp-sub'], tname + ' · (' + (i % W) + ', ' + ((i / W) | 0) + ')');
        const sand = fin(t.sandbag, 0); const sd = s.tiles.sandbagDay ? s.tiles.sandbagDay[i] : 0;
        body.appendChild(row('Crest', ft(t.crest) + (sand ? ' (+' + (sand / 10).toFixed(1) + ' sandbags, ' + Math.max(0, sd - dayOf(s)) + ' days left)' : '')));
        const integ = fin(t.integrity, 100); body.appendChild(row('Integrity', integ + '%' + (integ < 50 ? ' · halved' : integ < 80 ? ' · weak' : ''), integ < 80 ? 'bad' : ''));
        const bl = s.wildlife && s.wildlife.burrowLog && s.wildlife.burrowLog[i]; if (bl) body.appendChild(row('Burrows', bl.n + ' · last ' + BSU.formatDate(bl.day)));
        // water pass: what this wall does, in plain words (buildings.leveeStatus): closed and what it keeps dry, or open and where; how rain inside gets out
        const ws = call('buildings', 'leveeStatus', s, i);
        if (ws) {
          if (!rname) setText(E['insp-title'], t.crest >= 12 ? 'Concrete Floodwall' : 'Earthen Levee');
          body.appendChild(row('Protects', ws.text, ws.closed ? 'good' : (ws.text.indexOf('No water') === 0 ? '' : 'bad')));
          if (ws.missing) body.appendChild(row(ws.closed ? 'Rain inside' : 'To close it', ws.closed ? ws.missing.replace(/^Rain inside /, '') : ws.missing, 'bad'));
          else if (ws.rain) body.appendChild(row('Rain inside', ws.rain.replace(/^Rain inside /, '')));
          body.appendChild(row('Holds back', ft(ws.holds) + ' of water along ' + ws.tiles + (ws.tiles === 1 ? ' tile' : ' tiles') + ' (its lowest crest is at ' + ft(ws.lowTop) + ')'));
          if (!ws.closed && ((ws.gaps && ws.gaps.length) || (ws.openEnds && ws.openEnds.length))) acts.appendChild(action(ws.gaps.length ? 'Show me the gap' : 'Show me the open end', function () { const g0 = ws.gaps[0] || ws.openEnds[0]; call('render', 'panToTile', g0.cx, g0.cy); call('render', 'flashTiles', g0.tiles, 6000); return null; }, 'primary'));
        }
        if (integ < 100) acts.appendChild(action('Repair $5k', function (st) { return call('buildings', 'repairLevee', st, i); }));
        if (integ < 100 && issuesApi()) { const wl = issuesApi().list(s).find(function (it) { return it.kind === 'weakLevee' && it.tiles.indexOf(i) >= 0; }); if (wl && wl.action && wl.action.run && wl.action.run.length > 1) acts.appendChild(action('Repair run · ' + money(wl.cost), function (st) { const r2 = call('buildings', 'repairLeveeRun', st, wl.action.run); if (r2 && r2.ok && issuesApi()) issuesApi().invalidate(); return r2; })); }   // issues v2
        acts.appendChild(action('Demolish', function (st) { const rr = call('buildings', 'remove', st, { tile: i }, 'demolish'); if (rr && rr.ok) closeInspectDom(); return rr; }, 'danger'));
      } else {
        setText(E['insp-title'], tname); setText(E['insp-sub'], 'Tile (' + (i % W) + ', ' + ((i / W) | 0) + ')');
        const cs = (t.flags & BSU.FLAG.CANAL) ? call('hydro', 'canalStats', s, i) : null;   // water pass: a canal tile's card is the canal's (what it drains, where to, what is in it)
        if (cs) {
          setText(E['insp-title'], (t.flags & BSU.FLAG.FLOODGATE) ? 'Floodgate' : 'Drainage Canal'); setText(E['insp-sub'], cs.tiles + (cs.tiles === 1 ? ' tile' : ' tiles') + ' · (' + (i % W) + ', ' + ((i / W) | 0) + ')');
          if (cs.drains) body.appendChild(row('Draining', cs.catchment + (cs.catchment === 1 ? ' tile' : ' tiles') + ' · outlet: ' + cs.outlet, 'good'));
          else { body.appendChild(row('Draining', 'No outlet: this canal drains nowhere', 'bad')); body.appendChild(row('To fix it', 'Dig it on to the bayou or open water, or put a Pump Station on it')); }
          body.appendChild(row('In the channel', cs.depth < 0.03 ? 'dry' : (ft(cs.depth) + ' of water, ' + (cs.flowing ? 'flowing to ' + cs.outlet : (cs.pumps ? 'waiting for the pump' : 'standing'))), cs.depth >= 0.03 ? 'water' : ''));
          if (cs.drains) body.appendChild(row('Carried off', (Math.round(cs.movedToday * 10) / 10) + ' tile-ft today · ' + (Math.round(cs.movedYesterday * 10) / 10) + ' yesterday'));
          body.appendChild(row('Around it', cs.wet ? cs.wet + (cs.wet === 1 ? ' tile' : ' tiles') + ' under water now' : 'no standing water'));
          if (cs.gates) body.appendChild(row('Floodgates', cs.gates + ' · close when the water outside passes 1 ft'));
        }
        body.appendChild(row('Elevation', ft(t.elev)));
        if (fin(t.depth, 0) > 0.005) body.appendChild(row('Water', ft(t.depth), 'water'));
        body.appendChild(row('Saturation', Math.round(fin(t.sat, 0) * 100) + '%'));
        if (fin(t.stand, 0) > 0) body.appendChild(row('Standing', t.stand + (t.stand === 1 ? ' day' : ' days')));
        body.appendChild(row('Mosquitoes', fin(t.mosq, 0) < 0.1 ? 'ambient' : fin(t.mosq, 0) < 0.4 ? 'annoying' : fin(t.mosq, 0) < 0.7 ? 'biblical' : 'state bird'));
        const rate = call('terrain', 'subsidenceRate', s, i, false); if (Number.isFinite(rate) && rate > 0) body.appendChild(row('Sinking', rate.toFixed(2) + ' ft/yr'));
        if (t.flags & BSU.FLAG.WETLAND_ORIGINAL) body.appendChild(row('Wetland', 'original marsh'));
        if (t.flags & BSU.FLAG.PRESERVE) body.appendChild(row('Preserve', 'protected'));
        if (!cs) body.appendChild(row('Drains to', String(t.drainsTo || 'ground')));
        const can = t.type === T.MARSH ? 'Boardwalks, levees, canals; buildings on Pilings; or raise it with Fill Land' : (t.type === T.OPEN_WATER || t.type === T.BAYOU) ? 'Boardwalk bridges, a Surge Barrier' : t.type === T.POND ? 'nothing — it is a pond' : 'anything with a path on its edge';
        if (!cs) body.appendChild(row('Can build', can));
      }
    } else if (kind === 'agent') {
      const a = (s.agents || [])[insp.id]; const q = call('agents', 'inspect', s, insp.id) || {};
      if (!a) { closeInspectDom(); return; }
      setText(E['insp-title'], q.name || a.name || 'Student'); setText(E['insp-sub'], (q.major || a.major || '') + ' · Year ' + fin(q.year || a.year, 1));
      const mood = clamp(fin(q.mood, fin(a.mood, 0.5)), 0, 1);
      body.appendChild(row('Mood', (function () { const w = el('span', 'mark'); w.appendChild(icon(MOOD_FACES[Math.min(4, Math.floor(mood * 5))], 'sm')); w.appendChild(el('span', null, Math.round(mood * 100) + '%')); return w; })()));
      body.appendChild(row('Doing', q.activity || a.state || ''));
      if (q.quote) body.appendChild(row('Says', '“' + q.quote + '”', 'quote'));
      if (a.home >= 0) body.appendChild(row('Lives at', nameOfBuilding(s, a.home)));
      acts.appendChild(action(s.ui.camera && s.ui.camera.follow === a.id ? 'Stop following' : 'Follow', function (st) { call('render', 'follow', st.ui.camera && st.ui.camera.follow === a.id ? -1 : a.id); return null; }));
    } else if (kind === 'gator') {
      const legend = insp.legend && s.wildlife && s.wildlife.leGrand; const g = legend ? s.wildlife.leGrand : gatorsOf(s).find(function (x) { return x && x.id === insp.id; });
      if (!g) { closeInspectDom(); return; }
      setText(E['insp-title'], g.name || 'Gator'); setText(E['insp-sub'], legend || g.size === 'legend' ? 'The legend of the cypress lake' : g.size === 'juvenile' ? 'Juvenile alligator' : 'Alligator');
      body.appendChild(row('Length', legend || g.size === 'legend' ? '5 m' : g.size === 'juvenile' ? '1.5 m' : '3–4 m'));
      const mood = legend ? 'Unbothered' : ({ SUN: 'Sunning', SWIM: 'Swimming', WANDER: 'Peckish', LOUNGE: 'Lounging', RETREAT: 'Heading home', WRANGLED: 'Wrangled' }[g.state] || 'Sunning');
      body.appendChild(row('Mood', mood));
      // calm alerts + ambient gators pass: where it is and what it is doing; nothing to fix, nothing it costs
      const st = legend ? null : call('wildlife', 'gatorStatus', s, g.id);
      if (st && st.onCampus) {
        const verb = ({ SUN: 'sunning', SWIM: 'swimming', WANDER: 'prowling', LOUNGE: 'lounging', RETREAT: 'heading home', WRANGLED: 'being walked home' }[g.state] || 'sunning');
        body.appendChild(row('Doing', verb + ' ' + (st.near ? 'by ' + st.near.name : 'on the bank') + ' · it will wander back to the water'));
        body.appendChild(row('On campus', st.visitDays === 0 ? 'since today' : st.visitDays + (st.visitDays === 1 ? ' day' : ' days')));
      } else if (st) {
        body.appendChild(row('Doing', mood.toLowerCase() + (st.near ? ' near ' + st.near.name : ' off campus')));
      }
      if (Number.isFinite(g.den) && g.den >= 0) body.appendChild(row('Home den', '(' + (g.den % W) + ', ' + ((g.den / W) | 0) + ')'));
      if (Number.isFinite(g.target) && g.target >= 0) { const ob = call('buildings', 'at', s, g.target % W, (g.target / W) | 0); body.appendChild(row('Headed for', ob ? 'the ' + (ob.name || (rowOf(ob.type) || {}).name) + ' dumpster' : 'the water')); }
      if (Number.isFinite(g.lastIncidentDay) && g.lastIncidentDay >= 0) body.appendChild(row('Last seen', BSU.formatDate(g.lastIncidentDay)));
      if (legend) acts.appendChild(action('Photograph', function (st2) { return call('wildlife', 'photographLeGrand', st2); }, 'primary'));
      acts.appendChild(action('Pan to', function () { call('render', 'panToTile', Math.floor(fin(g.tx, 32)), Math.floor(fin(g.ty, 32))); return null; }));
    } else {
      setText(E['insp-title'], insp.kind); setText(E['insp-sub'], '');
    }
    show(spr, hasSprite);
    setText(E['insp-meta'], inspMeta || (E['insp-sub'] ? E['insp-sub'].textContent : ''));
    if (menuEdit) syncMenuOverlay(s);
  }
  function startRename(b) {
    if (!dom()) return;
    const input = el('input'); input.type = 'text'; input.value = b.name || ''; input.className = 'rename'; input.setAttribute('maxlength', '32');
    const title = E['insp-title']; clear(title); title.appendChild(input);
    renaming = { id: b.id, input: input }; focusedInput = input;
    input.addEventListener('blur', function () { if (renaming && renaming.input === input) commitRename(stateOf()); });
    try { input.focus(); } catch (e) { /* stub */ }
  }
  function commitRename(s) { if (!renaming) return; const r = renaming; renaming = null; if (focusedInput === r.input) focusedInput = null; const v = String(r.input.value || '').trim(); if (v) call('buildings', 'rename', s, r.id, v); inspAt = -1e9; try { if (E.world && typeof E.world.focus === 'function') E.world.focus(); } catch (e) { /* stub */ } }
  function cancelRename() { if (!renaming) return; const r = renaming; renaming = null; if (focusedInput === r.input) focusedInput = null; inspAt = -1e9; }

  // ---------------------------------------------------------------------------
  // Hover tooltips / name tags (300 ms)
  // ---------------------------------------------------------------------------
  function hoverEntity(s, px, py) {
    if (!s) return; hoverPx = px; hoverPy = py;
    const i = tileIndexAt(px, py); let key = '';
    if (i >= 0) {
      const tx = i % W, ty = (i / W) | 0;
      const g = gatorNear(s, tx, ty); if (g) key = 'gator:' + (g === s.wildlife.leGrand ? 'legend' : g.id);
      else { const a = call('agents', 'nearest', s, tx + 0.5, ty + 0.5, 1); if (a) key = 'agent:' + a.id; else { const b = call('buildings', 'at', s, tx, ty); if (b) key = 'building:' + b.id; } }
    }
    if (key !== hoverKey) { hoverKey = key; hoverSince = clock; if (!key) hideTooltip(); }
  }
  function hideTooltip() { if (tipShown) { tipShown = ''; show(E.tooltip, false); } }
  /** (px, py) is the tooltip's top-left corner; `above` = (px, py) is the bottom-centre anchor instead (palette tiles: the card sits above the tile, never over its neighbours) */
  function showTooltipAt(text, px, py, above) {
    const t = E.tooltip; if (!t) return; if (tipShown !== text) { setText(t, text); tipShown = text; }
    const vw = fin(window.innerWidth, 1280), vh = fin(window.innerHeight, 800); const w = fin(t.offsetWidth, 160) || 160, h = fin(t.offsetHeight, 24) || 24;
    const x = above ? px - w / 2 : px, y = above ? py - h : py;
    t.style.left = Math.round(clamp(x, 4, vw - w - 4)) + 'px'; t.style.top = Math.round(clamp(y, 4, vh - h - 4)) + 'px'; show(t, true);
  }
  function updateTooltip(s) {
    if (!dom()) return;
    if (itemHover && itemHover.key) {
      if (clock - itemHover.since >= L.tooltipMs) { const txt = itemTooltip(s, itemHover.id); if (itemHover.ax != null) showTooltipAt(txt, itemHover.ax, itemHover.ay, true); else showTooltipAt(txt, itemHover.px, itemHover.py - 8); E.tooltip.dataset.kind = 'item'; }
      return;
    }
    if (!hoverKey || card || s.ui.panel || live.state === 'PLACING' || live.state === 'DRAGGING' || live.state === 'PANNING') { if (!taggedGator(s)) hideTooltip(); return; }
    if (clock - hoverSince < L.tooltipMs) return;
    const parts = hoverKey.split(':'); let text = '', at = null;
    if (parts[0] === 'gator') { const g = parts[1] === 'legend' ? s.wildlife.leGrand : gatorsOf(s).find(function (x) { return x && String(x.id) === parts[1]; }); if (g) { text = (g.name || 'Gator'); at = call('render', 'entityScreen', g); } }
    else if (parts[0] === 'agent') { const a = (s.agents || [])[parseInt(parts[1], 10)]; if (a) { text = a.name || 'Student'; at = call('render', 'entityScreen', a); } }
    else if (parts[0] === 'building') { const b = call('buildings', 'get', s, parseInt(parts[1], 10)); if (b) { const r = rowOf(b.type) || {}; text = (b.name || r.name || b.type) + (b.name && r.name && b.name !== r.name ? ' · ' + r.name : ''); } }
    if (!text) { hideTooltip(); return; }
    E.tooltip.dataset.kind = parts[0];
    if (at && Number.isFinite(at.x)) showTooltipAt(text, at.x - 40, at.y - 44); else showTooltipAt(text, hoverPx + 14, hoverPy - 28);
  }
  function taggedGator(s) {
    const selId = insp && insp.kind === 'gator' ? insp.id : -1, locId = issuesApi() && typeof issuesApi().selectedId() === 'string' && issuesApi().selectedId().indexOf('gator:') === 0 ? parseInt(issuesApi().selectedId().slice(6), 10) : -1;
    for (const g of gatorsOf(s)) { if (g && (g.id === selId || g.id === locId)) { const at = call('render', 'entityScreen', g); if (at && Number.isFinite(at.x)) {   // gator pass: tags only on hover (tooltip), selection or Locate — not for 3 s on every campus entry
      // only while the gator is in the map strip between the topbar and the palette: the tag is a world label, not HUD chrome (it floated over the palette icons)
      const top = fin(E.topbar && E.topbar.offsetHeight, 44) + 8, bot = (E.palette && !E.palette.classList.contains('hidden') ? fin(E.palette.getBoundingClientRect().top, 1e9) : fin(window.innerHeight, 800)) - 8;
      if (at.y < top || at.y > bot) return false;
      let ty = at.y - 44;   // gator pass: the tag drops under the gator when it would sit on the alert strip (beside an open inspect the strip shares the map centre)
      try { const st = E['alert-strip']; if (st && !st.classList.contains('hidden')) { const r = st.getBoundingClientRect(); if (ty + 32 > r.top && ty < r.bottom && at.x + 50 > r.left && at.x - 50 < r.right) ty = at.y + 12; } } catch (e) { /* stub */ }
      E.tooltip.dataset.kind = 'gator'; showTooltipAt((g.name || 'Gator'), at.x - 40, ty); return true; } } }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Palette (GDD §11.2; ARCHITECTURE §7.5)
  // ---------------------------------------------------------------------------
  let itemHover = null;   // {key, id, since, px, py}
  function tabsData() { return (BSU.data && BSU.data.tabs) || []; }
  function unlockOf(s, id) { const u = call('buildings', 'unlocked', s, id); return u ? { ok: u.ok !== false, reason: u.reason || '' } : { ok: true, reason: '' }; }
  /** pure rule: a tab shows when introduced and (essentials or ≥ 1 unlocked row) */
  function tabVisible(tabId, introduced, unlockedCount) { return !!introduced && (tabId === 'essentials' || unlockedCount > 0); }
  /** quick wins (S14): how many of each type stand on the campus (a Build card's top-right "×3"; nothing for a drag / paint tool, nothing at zero) */
  function ownedCounts(s) { const m = {}; try { for (const b of (call('buildings', 'list', s) || [])) if (b && b.type) m[b.type] = (m[b.type] || 0) + 1; } catch (e) { /* stub */ } return m; }
  function ownedBadge(r, own) { const n = r && r.kind === 'footprint' ? fin(own[r.id], 0) : 0; if (n <= 0) return null; const b = el('span', 'owned', '\u00d7' + n); b.title = n + (n === 1 ? ' stands' : ' stand') + ' on your campus'; return b; }
  const ALWAYS_TABS = { colleges: 1, arts: 1 };   // quick wins (S1): these two tabs show from a new game with every card greyed and a line saying what unlocks it
  function visibleTabs(s) {
    const out = []; const intro = (s.ui && s.ui.tabsIntroduced) || {};
    for (const t of tabsData()) { let n = 0; for (const id of t.rows) if (id !== 'founders_hall' && unlockOf(s, id).ok) n++; if (tabVisible(t.id, intro[t.id], n) || (ALWAYS_TABS[t.id] && intro[t.id])) out.push(t); }
    return out;
  }
  function currentTab(s) { const vis = visibleTabs(s); if (!vis.length) return null; const cur = vis.find(function (t) { return t.id === s.ui.paletteTab; }); return cur || vis[0]; }
  function setTab(s, tabId) { if (!s || !s.ui) return; if (s.ui.paletteTab !== tabId) { s.ui.paletteTab = tabId; } s.ui.tabsSeen[tabId] = true; if (s.ui.newPips[tabId]) delete s.ui.newPips[tabId]; paletteDirty = true; }
  function cycleTab(s, dir) { const vis = visibleTabs(s); if (!vis.length) return; const cur = currentTab(s); let k = vis.indexOf(cur); k = (k + dir + vis.length) % vis.length; setTab(s, vis[k].id); }
  function pickItem(s, n) { const tab = currentTab(s); if (!tab) return; const rows = tab.rows.filter(function (id) { return id !== 'founders_hall'; }); const id = rows[n]; if (id) M.selectTool(s, id); }
  /** progress: a tab becomes available (+ pip) — introduceTab(state, tab) */
  M.introduceTab = function (state, tab) { try { const s = state || stateOf(); if (!s || !s.ui || !tab) return; if (!s.ui.tabsIntroduced[tab]) { s.ui.tabsIntroduced[tab] = true; if (s.ui.paletteTab !== tab) s.ui.newPips[tab] = true; } paletteDirty = true; } catch (e) { uerr('introduceTab', e); } };
  /** palette pass: the label a tile shows when the full name will not fit two 15-px lines (the tooltip and the build menu keep the full name) */
  const PAL_SHORT = { 'Mosquito Abatement Station': 'Mosquito Abatement', 'Bat House / Purple Martin Tower': 'Bat House', 'Marsh Restoration Program': 'Marsh Restoration', 'Coastal Studies Institute': 'Coastal Institute' };
  let palShownTab = '', palRecoKey = '', palRecoAt = -1e9;
  /** palette pass: fade the quick-bar's left / right edge only while there is more to scroll to that side */
  function paletteFade() {
    try {
      const it = E['palette-items']; if (!it || !dom()) return;
      const sl = fin(it.scrollLeft, 0), over = fin(it.scrollWidth, 0) - fin(it.clientWidth, 0);
      cls(it, 'fade-l', over > 1 && sl > 1); cls(it, 'fade-r', over > 1 && sl < over - 1);
    } catch (e) { /* stub */ }
  }
  /** rebuild tabs + items (on unlock:changed / tab change / reset) */
  M.refreshPalette = function (state) {
    try {
      const s = state || stateOf(); if (!dom() || !s || !s.ui) return;
      paletteDirty = false;
      const vis = visibleTabs(s), cur = currentTab(s); const reco = recommend(s), own = ownedCounts(s);
      if (cur && s.ui.paletteTab !== cur.id) s.ui.paletteTab = cur.id;
      const key = vis.map(function (t) { return t.id; }).join(',') + '|' + (cur ? cur.id : '') + '|' + (cur ? cur.rows.map(function (id) { const u = unlockOf(s, id); return id + (u.ok ? '+' : '-' + u.reason) + (reco[id] || '') + (own[id] || ''); }).join(',') : '');
      palRecoKey = JSON.stringify(reco); palRecoAt = clock;
      if (key === paletteKey) { refreshPips(s); return; }
      const hadKb = kb.in;
      const tabChanged = !!cur && cur.id !== palShownTab; palShownTab = cur ? cur.id : '';
      paletteKey = key; bm.dirty = true;
      const tabs = E['palette-tabs']; clear(tabs); E.tabEls = {};
      for (const t of vis) {
        const b = el('button', 'tab' + (cur && cur.id === t.id ? ' active' : '')); b.type = 'button'; b.dataset.tab = t.id; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', cur && cur.id === t.id ? 'true' : 'false');
        b.appendChild(el('span', 'tab-name', t.name)); const pip = el('span', 'pip hidden'); b.appendChild(pip);
        b.addEventListener('click', function () { setTab(stateOf(), t.id); });
        tabs.appendChild(b); E.tabEls[t.id] = { el: b, pip: pip };
      }
      const items = E['palette-items']; clear(items); E.itemEls = {};
      if (cur) for (const id of cur.rows) {
        if (id === 'founders_hall') continue;
        const r = rowOf(id); if (!r) continue; const u = unlockOf(s, id);
        const it = el('div', 'item' + (u.ok ? '' : ' locked') + (reco[id] ? ' reco' : '')); it.dataset.id = id; it.setAttribute('tabindex', '0'); it.setAttribute('role', 'button'); if (!u.ok) it.setAttribute('aria-disabled', 'true');
        // palette pass: a vertical stack, nothing overlaps: framed icon -> name (two lines reserved, centred) -> price (U4: or the "Unlocks at …" line of a greyed card); the ★ rides the icon's corner
        const ic = el('canvas', 'icon'); ic.width = 64; ic.height = 64; it.appendChild(ic); call('render', 'drawIcon', ic, id);
        const nm = el('div', 'name'); nm.appendChild(el('span', '', PAL_SHORT[r.name] || r.name)); it.appendChild(nm);
        if (u.ok) { const cost = el('div', 'cost', money(r.cost)); if (isRunRow(r)) cost.appendChild(el('span', 'per', '/tile')); it.appendChild(cost); }
        else { const cd = el('div', 'cost cond'); cd.appendChild(el('span', 'why', unlockText(u.reason))); it.appendChild(cd); }
        if (reco[id]) { const st = el('span', 'star'); st.title = badgeText(reco[id]); st.appendChild(icon('star', 'sm')); it.appendChild(st); }
        { const ob = ownedBadge(r, own); if (ob) it.appendChild(ob); }
        it.addEventListener('click', function () { armCard(stateOf(), id, false); });
        it.addEventListener('focus', function () { kb.id = id; kb.in = true; });
        it.addEventListener('pointerenter', function (ev) { itemHover = { key: 'item:' + id, id: id, since: clock, px: fin(ev.clientX, 0), py: fin(ev.clientY, 0) }; try { const q = it.getBoundingClientRect(); itemHover.ax = q.left + q.width / 2; itemHover.ay = q.top - 8; } catch (e) { /* stub */ } });
        it.addEventListener('pointermove', function (ev) { if (itemHover && itemHover.id === id) { itemHover.px = fin(ev.clientX, itemHover.px); itemHover.py = fin(ev.clientY, itemHover.py); } });
        it.addEventListener('pointerleave', function () { if (itemHover && itemHover.id === id) { itemHover = null; hideTooltip(); } });
        items.appendChild(it); E.itemEls[id] = it;
      }
      if (cur && cur.id === 'grounds' && BSU.land) items.appendChild(landCard(s));   // L2: the "Charter land" card opens the Land Office
      if (tabChanged) { try { items.scrollLeft = 0; } catch (e) { /* stub */ } }
      refreshPips(s); markToolDom(s); paletteFade(); if (hadKb && !bm.open) kbRestore();
    } catch (e) { uerr('refreshPalette', e); }
  };
  /** L2: the Grounds tab's "Charter land" card: a deed glyph, the cheapest section for sale (or the reason there is none), click = the Land Office */
  function landCard(s) {
    const st = call('land', 'stats', s) || {};
    const it = el('div', 'item land-card'); it.dataset.id = 'land'; it.setAttribute('tabindex', '0'); it.setAttribute('role', 'button');
    const ic = el('div', 'icon glyph'); ic.appendChild(icon('landscape')); it.appendChild(ic);
    const nm = el('div', 'name'); nm.appendChild(el('span', '', 'Charter land')); it.appendChild(nm);
    it.appendChild(el('div', 'cost', !fin(st.sections, 0) ? 'Charter complete' : (fin(st.forSale, 0) ? 'from ' + money(st.cheapest) : 'Land Office')));
    it.title = 'Land Office (O): buy 16 × 16 sections of state land next to your campus';
    it.addEventListener('click', function () { M.openPanel('land'); });
    it.addEventListener('focus', function () { kb.id = 'land'; kb.in = true; });
    return it;
  }
  function refreshPips(s) { const pk = JSON.stringify(s.ui.newPips || {}) + '|' + s.ui.paletteTab; if (pk === pipKey) return; pipKey = pk; for (const id in E.tabEls) { show(E.tabEls[id].pip, !!s.ui.newPips[id]); cls(E.tabEls[id].el, 'active', id === s.ui.paletteTab); } }
  function itemTooltip(s, id) {
    const r = rowOf(id); if (!r) return ''; const u = unlockOf(s, id);
    const parts = [r.name + ' · ' + money(r.cost) + (isRunRow(r) ? ' per tile' : '') + (r.w > 1 || r.h > 1 ? ' · ' + r.w + '×' + r.h : '')];
    if (r.upkeep) parts.push('Upkeep ' + money(r.upkeep) + '/mo');
    if (r.desc) parts.push(r.desc);
    if (!u.ok && u.reason) parts.push('Unlock: ' + u.reason);
    if (r.why) parts.push('“' + r.why + '”');
    return parts.join('\n');
  }

  // ---------------------------------------------------------------------------
  // UX pass: goals tracker helpers, needs strip, build menu, placement hints, coach-mark tour
  // ---------------------------------------------------------------------------
  function guideOf(id) { return (BSU.data && BSU.data.guide && BSU.data.guide[id]) || null; }
  function needsData() { return (BSU.data && BSU.data.needs) || {}; }
  /** the building the current objective's "Build it" offers: the first unlocked goal building not yet built (drag/paint rows always count as unbuilt) */
  function objTarget(s, o) {
    if (!s || !o) return null;
    const g = guideOf(o.id); if (!g || !g.build || !g.build.length) return null;
    let first = null;
    for (const id of g.build) {
      if (id === 'founders_hall') continue;
      const r = rowOf(id); if (!r) continue;
      if (!unlockOf(s, id).ok) continue;
      if (!first) first = id;
      if (r.kind !== 'footprint') return id;
      if (fin(call('buildings', 'count', s, id), 0) === 0) return id;
    }
    return first;
  }
  /** goal pass: after a click-placement the tool stays armed while the active goal still counts placements of exactly this row
   *  (data.guide[id].repeat: 5 Live Oaks, 20 Preserve tiles), so a counted goal is one trip to the Build sheet, not one per placement */
  function goalKeepsTool(s) {
    try {
      if (!s || !s.ui || !s.ui.tool) return false;
      const o = call('progress', 'objective', s); if (!o) return false;
      const g = guideOf(o.id); if (!g || !g.repeat || objTarget(s, o) !== s.ui.tool.id) return false;
      const p = call('progress', 'goalProgress', s, o.id) || { progress: fin(o.progress, 0), goal: fin(o.goal, 0) };
      return fin(p.goal, 0) > 1 && fin(p.progress, 0) < fin(p.goal, 0);
    } catch (e) { uerr('goalKeepsTool', e); return false; }
  }
  /** "Build it": arm the tool and open the Build sheet on its card (tool: a step's own; default: the goal's target) */
  function objBuildIt(tool) {
    const s = stateOf(); if (!s) return;
    let id = (typeof tool === 'string' && rowOf(tool)) ? tool : null;
    if (!id) { const o = call('progress', 'objective', s); id = o ? objTarget(s, o) : null; }
    if (!id) { M.openBuildMenu(s, {}); return; }
    if (!toolLocked && !s.setPiece) { bm.keepOpen = true; try { M.selectTool(s, id); } finally { bm.keepOpen = false; } }
    M.openBuildMenu(s, { focus: id, pulse: true });
  }
  /** goal steps pass: light a control for LIT_MS (a ring that pulses three times; a steady ring under Reduce motion). The inspect card is rebuilt
   *  every refresh, so its buttons are lit by id as they are built (litClass); a panel control keeps the class on its own element */
  function lightControl(id, elem, bid) {
    if (lit && lit.el) cls(lit.el, 'step-lit', false);
    lit = id ? { id: id, at: clock, until: clock + LIT_MS, el: elem || null, b: Number.isFinite(bid) ? bid : -1 } : null;
    if (lit && lit.el) {
      cls(lit.el, 'step-lit', true);
      // bring it into the Menu sheet's own scroll (never scrollIntoView: that would shift the fixed #app)
      try { const body = E['sheet-body'], r = lit.el.getBoundingClientRect(), q = body ? body.getBoundingClientRect() : null; if (q && r.height > 0 && q.height > 0 && (r.top < q.top || r.bottom > q.bottom)) body.scrollTop = Math.max(0, fin(body.scrollTop, 0) + r.top - q.top - (q.height - r.height) / 2); } catch (e) { /* stub */ }
    }
  }
  function litClass(elem, id) { if (!elem || !lit || lit.id !== id || clock >= lit.until || !insp || lit.b !== insp.id) return; elem.classList.add('step-lit'); try { elem.style.animationDelay = '-' + Math.round(clock - lit.at) + 'ms'; } catch (e) { /* stub */ } }
  function litTick() { if (lit && clock >= lit.until) lightControl(null); }
  /**
   * goal steps pass: run a step's action ("take me there"; the player still clicks to build or pay). Every pan here is the direct result of
   * the player's click on the step's button.
   *   build → objBuildIt(tool) · inspect → pan to the building, open its card, light a control · panel → open the Menu sheet on it, light a
   *   control (land: the Land Office on a section for sale) · show → Show me (the goal's own target, or a tile)
   */
  function runStepAction(s, a) {
    if (!s || !a || !a.kind) return false;
    if (a.kind === 'build') { objBuildIt(a.tool); return true; }
    if (a.kind === 'show') {
      const r = Number.isFinite(a.tx) ? { tx: a.tx, ty: a.ty, tiles: a.tiles } : call('progress', 'showMe', s, a.id || goal.id);
      if (bm.open) M.closeBuildMenu();
      if (r) { showMe(s, r); if (Number.isFinite(a.tx) && Array.isArray(a.tiles) && a.tiles.length) call('render', 'flashTiles', a.tiles, 6000); }   // a site the step points at stays lit long enough to act on
      return !!r;
    }
    if (a.kind === 'inspect') {
      const b = call('buildings', 'get', s, a.buildingId); if (!b) return false;
      if (s.setPiece) return false;
      if (pal.open) M.openPalette(false);
      if (sheet.open || M.panel()) M.openPanel(null);
      if (s.ui.tool && !toolLocked) M.selectTool(s, null);
      call('render', 'panToTile', b.tx + fin(b.w, 1) / 2, b.ty + fin(b.h, 1) / 2);
      M.inspect(s, { kind: 'building', id: b.id });
      lightControl(a.highlight ? 'insp:' + a.highlight : null, null, b.id); inspAt = -1e9; if (dom()) refreshInspect(s);
      return true;
    }
    if (a.kind === 'panel') {
      if (a.tab) { const pd = M.panels && M.panels[a.panel]; if (pd) pd.tab = a.tab; }   // the panel's refresh shows this tab (Season: Overview holds the Night games switch)
      if (a.panel === 'land') M.openLandOffice(Number.isFinite(a.section) && a.section >= 0 ? a.section : undefined); else M.openPanel(a.panel);
      if (a.highlight) { const e = E[a.highlight] || (typeof document !== 'undefined' && document.getElementById ? document.getElementById(a.highlight) : null); lightControl('panel:' + a.highlight, e); }
      return M.panel() === a.panel;
    }
    return false;
  }
  function stepClick() { const s = stateOf(); if (!s || !gsteps.cur || !gsteps.cur.action) return; goal.until = clock + M._goalCollapseMs; runStepAction(s, gsteps.cur.action); gsteps.dirty = true; }
  /** the steps of the goal on the card, refreshed on a key change, a dirty mark, a new day or (card open) once a second */
  function refreshSteps(s, view, force) {
    const isGoal = !!view && view.kind !== 'milestone' && view.kind !== 'wait';
    const day = dayOf(s), tool = s.ui.tool ? s.ui.tool.id : '';
    const due = force || gsteps.dirty || gsteps.id !== (isGoal ? view.id : '') || gsteps.day !== day || gsteps.open !== goal.open || gsteps.tool !== tool || (goal.open && clock - gsteps.at >= STEPS_MS);
    if (!due) return;
    gsteps.at = clock; gsteps.dirty = false; gsteps.day = day; gsteps.open = goal.open; gsteps.tool = tool; gsteps.id = isGoal ? view.id : '';
    const list = isGoal ? (call('progress', 'goalSteps', s, view.id, { sites: goal.open }) || []) : [];
    gsteps.list = list; gsteps.cur = list.find(function (x) { return x.current; }) || null;
    // while an interrupt goal holds the card, the background goal waits on the "Next up" line: it carries that goal's current step
    { const bl = (isGoal && view.bg) ? (call('progress', 'goalSteps', s, view.bg, {}) || []) : [], bc = bl.find(function (x) { return x.current; }); gsteps.bgStep = bc ? bc.text : ''; }
    const sp = !!s.setPiece, cur = gsteps.cur, armed = !!(cur && cur.action && cur.action.kind === 'build' && tool === cur.action.tool);
    const sig = gsteps.id + '|' + (sp ? 'sp' : '') + '|' + (armed ? 'armed' : '') + '|' + (gsteps.bgStep || '') + '|' + list.map(function (x) { return x.id + (x.done ? '+' : x.current ? '>' : '-') + x.text + '~' + x.needs.join('~') + '~' + (x.note || '') + '~' + x.actionLabel; }).join('|');
    if (sig === gsteps.sig) return;
    gsteps.sig = sig;
    renderSteps(s, list, sp, armed);
  }
  function renderSteps(s, list, sp, armed) {
    const ol = E['obj-steps'], b = E['btn-obj-build'], acts = E['obj-actions']; if (!ol || !b) return;
    if (b.parentNode !== acts) { if (b.parentNode) b.parentNode.removeChild(b); acts.insertBefore(b, acts.firstChild); }   // home, before the list is cleared
    clear(ol); show(ol, list.length > 0);
    const cur = list.find(function (x) { return x.current; }) || null;
    const nDone = list.filter(function (x) { return x.done; }).length, fold = list.length > STEPS_FOLD && nDone >= 2;
    const mark = function (li, n, done) { const m = el('span', 'st-n'); m.setAttribute('aria-hidden', 'true'); if (done) m.appendChild(icon('check', 'sm')); else m.textContent = String(n); li.appendChild(m); };
    if (fold) { const li = el('li', 'st done sum'); mark(li, 0, true); li.appendChild(el('span', 'st-t', nDone + ' done')); li.title = list.filter(function (x) { return x.done; }).map(function (x) { return x.text; }).join(' · '); li.setAttribute('aria-label', 'Steps 1 to ' + nDone + ' are done'); ol.appendChild(li); }
    list.forEach(function (x, k) {
      if (x.done && fold) return;
      const li = el('li', 'st' + (x.done ? ' done' : x.current ? ' cur' : '')); li.dataset.step = x.id;
      mark(li, k + 1, x.done);
      const body = el('div', 'st-b'); body.appendChild(el('span', 'st-t', x.text));
      if (x.done) li.setAttribute('aria-label', x.text + ' (done)');
      if (x.current) {
        li.setAttribute('aria-current', 'step');
        if (x.needs.length) { const nd = el('div', 'st-need'); nd.id = 'obj-step-needs'; nd.appendChild(el('span', 'st-k', 'Needs ')); nd.appendChild(el('span', null, x.needs.join(' · '))); body.appendChild(nd); }
        if (x.note) { const nt = el('div', 'st-need st-note', x.note); nt.id = 'obj-step-note'; body.appendChild(nt); }
        if (x.action && !sp) { setText(b, armed ? 'Placing…' : x.actionLabel); b.setAttribute('aria-label', x.actionLabel + ': ' + x.text); b.dataset.kind = x.action.kind; b.dataset.id = x.action.tool || ''; b.title = armed ? 'Click the map to place it (Esc cancels)' : x.actionLabel; body.appendChild(b); }
      }
      li.appendChild(body); ol.appendChild(li);
    });
    show(b, !!(cur && cur.action) && !sp);
    syncStepChrome(s);
  }
  /** what hangs off the current step outside the list: Show me (kept only where the step's own button does not already take the player there),
   *  and the pill's second line + tooltip (CSS keeps the line inside the pill's own width) */
  function syncStepChrome(s) {
    const cur = gsteps.cur, ca = cur && cur.action, sp = !!(s && s.setPiece);
    show(E['btn-showme'], !!gsteps.showme && !sp && !(ca && (ca.kind === 'show' || ca.kind === 'inspect')));
    const line = goal.paused ? 'Paused: press Play to go on' : (cur && gsteps.list.length > 1) ? 'Next: ' + cur.text : '';   // a one-step goal's step only repeats its title: the pill stays one line
    setText(E['gp-step'], line); show(E['gp-step'], !!line); cls(E['goal-pill'], 'has-step', !!line);
    // unstick pass: "Step 2 of 4" where the old counter counted steps (the bar and the ring follow the steps done)
    const n = gsteps.list.length, stepped = !!gsteps.stepCounted && n > 1;
    const count = stepped ? 'Step ' + Math.min(n, gsteps.list.filter(function (x) { return x.done; }).length + 1) + ' of ' + n : (gsteps.countBase || '');
    const frac = stepped ? gsteps.list.filter(function (x) { return x.done; }).length / n : fin(gsteps.fracBase, 0);
    if (gsteps.title !== undefined) {
      setText(E['obj-count'], count); setText(E['gp-count'], count); show(E['gp-count'], !!count); gsteps.pillBase = (gsteps.title || '') + (count ? ' · ' + count : '');
      if (stepped) { const w = Math.round(frac * 100) + '%'; if (E['obj-fill'] && E['obj-fill'].style.width !== w) E['obj-fill'].style.width = w; }
      try { if (E['gp-ring']) E['gp-ring'].setAttribute('stroke-dashoffset', String(Math.round(56.5 * (1 - frac) * 10) / 10)); } catch (e) { /* stub */ }
    }
    if (E['goal-pill']) E['goal-pill'].title = (gsteps.pillBase || '') + (line ? ' · ' + line.replace(/^Next: /, 'next: ') : '') + ' · click for the goal card';
    setText(E['obj-next'], (gsteps.nextBase || '') + (gsteps.nextBase && gsteps.bgStep ? ' · ' + gsteps.bgStep : ''));
  }
  /** the five gauges + the binding constraint, from the same numbers the Students popover uses (economy.capacity) plus live coverage */
  function needsOf(s) {
    const e = (s && s.economy) || {}; const students = fin(e.students, 0);
    const cap = call('economy', 'capacity', s) || e.capacityTerms || {};
    const cat = catalog(); const list = call('buildings', 'list', s) || [];
    let needP = 0, powered = 0, needW = 0, watered = 0, subs = 0, towers = 0, lots = 0;
    for (const b of list) {
      if (!b) continue; const r = cat[b.type]; if (!r || fin(b.built, 0) < 1) continue;
      if (r.needsPower) { needP++; if (b.powered) powered++; }
      if (r.needsWater) { needW++; if (b.watered) watered++; }
      if (b.type === 'substation') subs++; else if (b.type === 'water_tower') towers++; else if (b.type === 'parking') lots++;
    }
    const suppressed = !!e.suppressCoverage;
    const perSub = fin(cat.substation && cat.substation.effects.power.capacity, 40), perTower = fin(cat.water_tower && cat.water_tower.effects.water.capacity, 50);
    const terms = [
      { key: 'beds', used: students, cap: fin(cap.beds, 0) },
      { key: 'seats', used: students, cap: fin(cap.seats, 0) },
      { key: 'dining', used: students, cap: fin(cap.dining, 0) },
      { key: 'power', used: needP, cap: subs * perSub, short: suppressed ? 0 : needP - powered },
      { key: 'water', used: needW, cap: towers * perTower, short: suppressed ? 0 : needW - watered }
    ];
    const ND = needsData(); const nameOf = function (k) { const r = rowOf((ND[k] || {}).build); return r ? r.name : k; }; const labelOf = function (k) { return (ND[k] || {}).label || k; };
    const mk = function (key, text, level) { return { key: key, text: text, level: level, build: (ND[key] || {}).build || null }; };
    const ww = { key: 'wastewater', used: students, cap: fin(cap.wastewater, 1500) };
    let m = terms[0]; for (const t of [terms[1], terms[2], ww]) if (t.cap - t.used < m.cap - m.used) m = t;
    const need = fin(call('economy', 'lotsNeeded', s), Math.ceil(students / 600));   // P7: Magnolia Suites' parking spaces count toward the requirement
    let binding = null;
    if (m.cap <= m.used) binding = mk(m.key, labelOf(m.key) + ' full (' + fmtInt(m.used) + ' / ' + fmtInt(m.cap) + ') → build a ' + nameOf(m.key), 'bad');
    else if (terms[3].short > 0) binding = mk('power', terms[3].short + (terms[3].short === 1 ? ' building has' : ' buildings have') + ' no power → build a ' + nameOf('power'), 'bad');
    else if (terms[4].short > 0) binding = mk('water', terms[4].short + (terms[4].short === 1 ? ' building has' : ' buildings have') + ' no water → build a ' + nameOf('water'), 'bad');
    else if (m.used >= 0.85 * m.cap) binding = mk(m.key, labelOf(m.key) + ' nearly full (' + fmtInt(m.used) + ' / ' + fmtInt(m.cap) + ') → build a ' + nameOf(m.key), 'warn');
    else if (students > 600 && lots < need) binding = mk('parking', 'Students want parking (' + fmtInt(lots) + ' / ' + fmtInt(need) + ' lots) → build a ' + nameOf('parking'), 'warn');
    else binding = mk(m.key, 'Room for ' + fmtInt(m.cap - m.used) + ' more students; ' + labelOf(m.key).toLowerCase() + ' fill first → next: ' + nameOf(m.key), 'ok');
    return { students: students, terms: terms, binding: binding, suppressed: suppressed, sewage: ww };   // U2: the Sewage gauge (wastewater) is the sixth row of the needs popover
  }
  let needsState = null;
  function needsNow(s) { if (!needsCache || needsState !== s || clock - needsAt >= L.refreshMs) { needsAt = clock; needsState = s; needsCache = needsOf(s); } return needsCache; }
  /** gold badges for the build menu: the objective's building ('Goal') and the needs strip's fix ('Needed' | 'Next') */
  function recommend(s) {
    const out = {};
    const o = call('progress', 'objective', s); const t = o ? objTarget(s, o) : null; if (t) out[t] = 'Goal';
    const n = needsNow(s); const b = n && n.binding;
    if (b && b.build) {
      // P7 housing tiers: the beds fix is the standard Dorm unless cash is short (then the economy Bunkhouse); a parking squeeze also badges the premium Suites (60 spaces each)
      let pick = b.build;
      if (b.key === 'beds' && unlockOf(s, 'bunkhouse').ok && fin(s.economy && s.economy.cash, 0) < 1.5 * fin((rowOf('dorm') || {}).cost, 700000)) pick = 'bunkhouse';
      if (unlockOf(s, pick).ok && !out[pick]) out[pick] = b.level === 'ok' ? 'Next' : 'Needed';
      if (b.key === 'parking' && unlockOf(s, 'suites').ok && !out.suites) out.suites = 'Needed';
    }
    return out;
  }
  function compactNum(n) { n = fin(n, 0); const a = Math.abs(n), sg = n < 0 ? '\u2212' : ''; return sg + (a >= 10000 ? Math.round(a / 1000) + 'k' : a >= 1000 ? (Math.round(a / 100) / 10).toFixed(1).replace(/\.0$/, '') + 'k' : String(a)); }
  function refreshNeeds(s) {
    const n = needsNow(s); if (!n || !E.needEls) return;
    const key = JSON.stringify(n.terms) + '|' + (n.sewage ? n.sewage.used + '/' + n.sewage.cap : '') + '|' + (n.binding ? n.binding.text + n.binding.level : '');
    if (key === needsKey) return; needsKey = key;
    for (const t of (n.sewage ? n.terms.concat([n.sewage]) : n.terms)) {
      const g = E.needEls[t.key]; if (!g) continue;
      const ratio = t.cap > 0 ? t.used / t.cap : (t.used > 0 ? 1 : 0);
      const w = Math.round(clamp(ratio, 0, 1) * 100) + '%'; if (g.fill.style.width !== w) g.fill.style.width = w;
      setText(g.val, compactNum(t.used) + ' / ' + compactNum(t.cap));   // 1500 / 7680 → 1.5k / 7.7k so five gauges fit the strip
      const lvl = (t.short > 0 || (t.cap <= t.used && t.used > 0)) ? 'bad' : (ratio >= 0.85 ? 'warn' : 'ok');
      if (g.el.dataset.level !== lvl) g.el.dataset.level = lvl;
      g.el.title = (needsData()[t.key] || {}).label + ': ' + t.used + ' ' + ((needsData()[t.key] || {}).unit || '') + ' using ' + t.cap + ' of capacity' + (t.short > 0 ? ' · ' + t.short + ' unserved' : '') + ' · click to build a ' + ((rowOf((needsData()[t.key] || {}).build) || {}).name || '');
    }
    const nt = E['needs-text']; if (n.binding) { setText(nt, n.binding.text); nt.dataset.level = n.binding.level; nt.dataset.build = n.binding.build || ''; nt.disabled = !n.binding.build; }
    try { const fam = n.binding && n.binding.level !== 'ok' ? ({ power: 'power', water: 'water', beds: 'capacity', seats: 'capacity', dining: 'capacity' })[n.binding.key] || '' : ''; const nl = E['needs-locate']; if (nl) { const any = fam && issuesApi() && issuesApi().ofFamily(s, fam).length > 0; nl.dataset.family = fam; show(nl, !!any); } } catch (e) { uerr('needsLocate', e); }
  }
  /** utility coverage warning for the ghost's second line (none while the tutorial suppresses coverage) */
  function utilityWarning(s, row, r) {
    if (!row || !r || (s.economy && s.economy.suppressCoverage)) return '';
    if (row.needsPower && r.power === false) return 'No power here yet: a Substation within ' + fin((rowOf('substation') || {}).effects && rowOf('substation').effects.power.radius, 10) + ' tiles';
    if (row.needsWater && r.water === false) return 'No water here yet: a Water Tower within ' + fin((rowOf('water_tower') || {}).effects && rowOf('water_tower').effects.water.radius, 12) + ' tiles';
    return '';
  }
  /** after a placement that is out of power/water coverage: one notification with a one-click overlay */
  function placedHint(s, row, pre) {
    try {
      if (!row || !pre || (s.economy && s.economy.suppressCoverage)) return;
      let text = '', ov = OV.NONE;
      if (row.needsPower && pre.power === false) { text = row.name + ' placed with no power yet. Build a Power Substation within 10 tiles (P shows coverage).'; ov = OV.POWER; }
      else if (row.needsWater && pre.water === false) { text = row.name + ' placed with no water yet. Build a Water Tower within 12 tiles (W shows coverage).'; ov = OV.WATER; }
      if (!text) return;
      try { if (BSU.issues) BSU.issues.invalidate(); } catch (e) { /* */ }
      M.notify(s, { kind: 'info', text: text, ttl: 9000, locate: ov === OV.POWER ? 'power' : 'water', action: { label: 'Show coverage', fn: function (st) { M.setOverlay(st, ov); } } });
    } catch (e) { uerr('placedHint', e); }
  }
  // ---- effects → plain lines (the detail card)
  const SPECIAL_TEXT = { boilPot: 'Crawfish boil pot', dumpster: 'Dumpster (gator bait)', porch: 'Porch parties', tailgate: 'Tailgates near the venue', festivalHost: 'Hosts festivals (revenue ×2)', idleHub: 'Students hang out here', pool: 'Pool', teamHeatFix: 'Fixes the team heat penalty', idleSpot: 'Students idle here', oakDecal: 'Plants a Live Oak', floodsAt03: 'Floods at 0.3 ft of water', tailgateLot: 'Tailgate lot', nutriaImmune: 'Nutria cannot burrow it', egret: 'Egrets visit', stockAfter10: 'Stocked with bream after a month', gatorBlock: 'Gators cannot cross', fogger: 'Fogger truck at dusk', martins: 'Purple martins swirl at dusk', officer: 'Relocates gators within 14', traps: 'Nutria traps', debris: 'Clears storm debris', cajunNavy: 'Cajun Navy rescues', preserve: 'Protected wetland', bells: 'Bells at midday and dusk', beacon: 'Beacon at night', tank: 'Water tank', habitat: 'Home of Roux the tiger', restore: 'Restores marsh', spoonbills: 'Spoonbills at dawn', postcardFrame: 'The postcard frame', discountSwamp: 'Levees, floodwalls, canals and pumps −15%', radar: 'Weather radar', wastewater: 'Sewage treatment', events: 'Hosts events', golf: 'Fairways, greens, a pond and a clubhouse', ecoSite: 'Counts toward the ecology score', cistern: 'Rain water: serves any building that needs water within its radius', depotBuses: 'Two more buses in every game-day fleet (up to four)', paradeArmory: 'Worth +2 more within 8 tiles of an ROTC Armory' };
  function pct(mult) { return Math.round((1 - mult) * 100) + '%'; }
  function within(r) { return r > 0 ? ' within ' + r + ' tiles' : ''; }
  function effectLines(row) {
    const out = []; if (!row) return out; const e = row.effects || {};
    const add = function (t) { if (t) out.push(t); };
    if (e.beds) add(e.beds + ' beds');
    if (e.housingTier && e.beds) { const fee = fin(BSU.params.econ.housing && BSU.params.econ.housing.roomFee[e.housingTier], 0); add(['', 'Economy', 'Standard', 'Premium'][e.housingTier] + ' housing: ' + (fee > 0 ? 'room fee $' + fee + ' a bed each semester' : 'no room fee')); }
    if (e.parkingSpaces) add(e.parkingSpaces + ' parking spaces (they count toward the lot requirement)');
    if (e.seats) add(e.seats + ' lecture seats');
    if (e.feeds) add('Feeds ' + e.feeds.toLocaleString('en-US') + ' students' + within(e.diningRadius) + (row && (row.id === 'dining_hall' || row.id === 'poboy') ? ' with a standard menu (up to ' + (row.id === 'poboy' ? 3 : 10) + ' dishes: cheap feeds more, premium draws more)' : ''));
    if (e.quality) add('Housing quality ' + clamp(e.quality | 0, 0, 5) + ' of 5');
    if (e.happiness && e.happiness.value) add((e.happiness.value > 0 ? '+' : '−') + Math.abs(e.happiness.value) + ' happiness' + (e.happiness.radius > 0 ? within(e.happiness.radius) : ' campus-wide'));
    if (e.landmark) add('Landmark +' + e.landmark + ' (prestige)');
    if (e.academic) add('Academic +' + e.academic + ' (prestige)');
    if (e.shelter) add('Shelters ' + e.shelter.toLocaleString('en-US') + ' in a hurricane');
    if (e.power && e.power.radius) add(e.power.capacity ? 'Powers ' + e.power.capacity + ' buildings' + within(e.power.radius) : 'Backup power' + within(e.power.radius));
    if (e.water && e.water.radius) add('Water for ' + e.water.capacity + ' buildings' + within(e.water.radius));
    if (e.fuelDays) add(e.fuelDays + ' days of fuel');
    if (e.mosquito && e.mosquito.radius) add('Mosquitoes −' + pct(e.mosquito.mult) + within(e.mosquito.radius) + (e.mosquito.stacksTo ? ' (stacks to −' + pct(e.mosquito.stacksTo) + ')' : ''));
    if (e.heat && e.heat.radius) add('Heat −' + pct(e.heat.mult) + within(e.heat.radius));
    if (e.illness && e.illness.radius) add('Mosquito illness −' + pct(e.illness.mosquito) + ', heat illness −' + pct(e.illness.heat) + within(e.illness.radius));
    if (e.windShield && e.windShield.radius) add('Wind damage −' + pct(e.windShield.mult) + within(e.windShield.radius));
    if (e.noise && e.noise.value) add('Noise: −' + e.noise.value + ' happiness to dorms' + within(e.noise.radius));
    if (e.ecology) add((e.ecology > 0 ? '+' : '') + e.ecology + ' ecology');
    if (e.ecologyPerTile) add((e.ecologyPerTile > 0 ? '+' : '') + e.ecologyPerTile + ' ecology per tile');
    if (e.ecologyDecayMult) add('Ecology decay −' + pct(e.ecologyDecayMult));
    if (e.gatorAttract) add('Attracts gators (+' + e.gatorAttract + ')');
    if (e.gatorAvoidRadius) add('Gators keep ' + e.gatorAvoidRadius + ' tiles away');
    if (e.research && e.research.base) add('Research grants ' + money(e.research.base) + '/mo (' + e.research.kind + ')');
    if (e.teamRating) add('Team rating +' + e.teamRating);
    if (e.attendanceSeats) add(e.attendanceSeats.toLocaleString('en-US') + ' stadium seats');
    if (e.homeWinBonus) add('Home win chance +' + Math.round(e.homeWinBonus * 100) + '%');
    if (e.revenueMonthly) add('+' + money(e.revenueMonthly) + '/mo');
    if (e.tickets) add('+' + money(e.tickets) + '/mo in tickets');
    if (e.parkingPer) add('Parks ' + e.parkingPer + ' students’ cars');
    if (e.capacityStudents) add('Sewage for ' + e.capacityStudents.toLocaleString('en-US') + ' students');
    if (e.crest) add('Holds water up to ' + e.crest + ' ft above the ground');
    if (e.canal) add('Carries water downhill to the bayou');
    if (e.gate) add('Closes against storm surge');
    if (row.programs && row.programs.length) { const n = row.programs.length, pg = BSU.params.econ.programs || { perProgram: 0.004 }; add('Adds ' + n + (n === 1 ? ' program' : ' programs') + ': applications +' + (Math.round(n * pg.perProgram * 1000) / 10) + '% (all programs together cap at +' + Math.round(fin(pg.cap, 0.25) * 100) + '%)'); }   // colleges pass
    if (e.pumpTileFt) add('Pumps ' + e.pumpTileFt + ' tile-ft of water a day');
    if (e.pondCapacity) add('Holds ' + e.pondCapacity + ' tile-ft of runoff');
    if (e.drainPerDay) add('Drains ' + e.drainPerDay + ' ft of water a day nearby');
    if (e.subsidenceRadius) add(e.subsidenceMult === 0 ? 'Stops the ground sinking' + within(e.subsidenceRadius) : 'Sinking −' + pct(e.subsidenceMult) + within(e.subsidenceRadius));
    if (e.coneDays) add('Storm cone ' + e.coneDays + ' days out' + (e.coneNarrow ? ', ' + Math.round(e.coneNarrow * 100) + '% narrower' : ''));
    if (Array.isArray(e.special)) for (const k of e.special) add(SPECIAL_TEXT[k] || '');
    // goal steps pass: tiers by name, and said to be upgrades ("Tier 2" named nothing on screen); a Stadium is placed at its tier 1
    if (Array.isArray(row.tiers) && row.tiers.length) {
      const base = row.id === 'stadium' ? 1 : 0;
      for (const t of row.tiers) add((t.tier > base ? 'Upgrade to ' + t.name : 'Opens as ' + t.name) + ': ' + (t.seats ? t.seats.toLocaleString('en-US') + ' seats, ' : '') + money(t.cost) + (t.night ? ', night games' : ''));
      add('Upgrades are bought on the building’s own card: click it on the map');
    }
    return out;
  }
  /** requirement glyphs for a row → [{glyph, text}] */
  const REQ_LABEL = { '⚡': 'Power', '💧': 'Water', '🚶': 'Path', '🛣': 'Road', '🪵': 'Pilings', '↔': 'Drag' };   // UI scale pass: the requirement glyphs carry a word
  /** U5: a requirement's data glyph (data.js keeps the emoji) → its registry icon */
  function reqIcon(q) { return (q && q.icon && BSU.icons.has(q.icon)) ? q.icon : (BSU.icons.fromGlyph(q && q.glyph) || 'help'); }   // water pass: a requirement may name its own registry icon (the Road Bridge)
  function requirementsOf(row) {
    const RQ = (BSU.data && BSU.data.requirements) || {}; const out = []; if (!row) return out;
    const place = (RQ.row && RQ.row[row.id]) || (RQ.place && RQ.place[row.placeRule]); if (place && row.placeRule !== BSU.PLACE.LAND) out.push(place);   // water pass: a row's own line (the Road Bridge) wins over its placeRule's
    if (row.pathAdjacency && RQ.path) out.push(RQ.path);
    if (row.roadWithin > 0 && RQ.road) out.push({ glyph: RQ.road.glyph, text: RQ.road.text.replace('{n}', String(row.roadWithin)) });
    if (row.needsPower && RQ.power) out.push(RQ.power);
    if (row.needsWater && RQ.water) out.push(RQ.water);
    if (row.alwaysPilings && RQ.marsh) out.push({ glyph: RQ.marsh.glyph, text: 'Always on Pilings (in the price)' });
    return out;
  }
  // ---- the expanded Build sheet (#build-menu): the quick bar grown to 80 % height
  function buildBuildMenu() {
    const m = el('div', 'hidden bottom-sheet expanded'); m.id = 'build-menu'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-label', 'Build');
    const hr = el('div', 'handle-row'); const handle = handleBtn('bm-handle', 'Collapse to the quick bar (Shift+G)'); hr.appendChild(handle);
    const head = el('div', 'bm-head hd-band hd-build'); head.appendChild(el('div', 'bm-title', 'Build')); const sub = el('div', 'bm-sub', 'Pick a category, then a building. The star marks what the campus needs right now; greyed cards say what unlocks them.'); sub.id = 'bm-sub'; head.appendChild(sub);
    const field = el('label', 'text-field'); field.appendChild(icon('search')); const input = el('input'); input.id = 'bm-search'; input.type = 'search'; input.placeholder = 'Search buildings'; input.setAttribute('aria-label', 'Search buildings'); input.autocomplete = 'off'; input.spellcheck = false; field.appendChild(input);
    try {
      input.addEventListener('input', function () { M.searchBuildings(input.value); });
      input.addEventListener('focus', function () { focusedInput = input; }); input.addEventListener('blur', function () { if (focusedInput === input) focusedInput = null; });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); if (input.value) { M.searchBuildings(''); } else { input.blur(); M.openPalette(false); } }
        else if (ev.key === 'Enter' || ev.key === 'ArrowDown') { ev.preventDefault(); input.blur(); const ids = cardOrder(); if (ids.length) kbSet(ids[0], true); }
      });
    } catch (e) { /* stub */ }
    const collapse = iconBtn('btn-bm-collapse', 'close_fullscreen', 'Back to the quick bar (Shift+G)', function () { M.collapseBuildSheet(); });
    const close = iconBtn('btn-bm-close', 'close', 'Close the Build sheet (Esc)', function () { M.closeBuildMenu(); });
    head.appendChild(field); head.appendChild(collapse); head.appendChild(close);
    const body = el('div', 'bm-body'); const cats = el('div'); cats.id = 'bm-cats'; const cards = el('div'); cards.id = 'bm-cards'; const detail = el('div'); detail.id = 'bm-detail';
    const dbody = el('div', 'bm-dbody'); dbody.id = 'bm-dbody'; const dfoot = el('div', 'bm-dfoot'); dfoot.id = 'bm-dfoot'; detail.appendChild(dbody); detail.appendChild(dfoot);
    body.appendChild(cats); body.appendChild(cards); body.appendChild(detail);
    m.appendChild(hr); m.appendChild(head); m.appendChild(body);
    E['build-menu'] = m; E['bm-cats'] = cats; E['bm-cards'] = cards; E['bm-detail'] = detail; E['bm-dbody'] = dbody; E['bm-dfoot'] = dfoot; E['bm-search'] = input; E['bm-handle'] = handle; E['btn-bm-collapse'] = collapse; E['btn-bm-close'] = close; E.bmCards = {}; E.bmCats = {};
    try {
      for (const root of [m, E.palette]) if (root) {
        root.addEventListener('focusin', function () { kb.in = true; });
        root.addEventListener('focusout', function (ev) { const r = ev.relatedTarget; if (!r || !root.contains(r)) { if (!kbKeep) kbClear(); } });
      }
    } catch (e) { /* stub */ }
    return m;
  }
  let kbKeep = false;   // true while the sheet rebuilds its cards (the removed card's focusout is not the player leaving)
  function tabFor(s, id) {
    const vis = visibleTabs(s); const cur = vis.find(function (t) { return t.id === s.ui.paletteTab; });
    if (cur && cur.rows.indexOf(id) >= 0) return cur.id;
    const ess = vis.find(function (t) { return t.id === 'essentials'; }); if (ess && ess.rows.indexOf(id) >= 0) return 'essentials';
    const r = rowOf(id); const own = r && vis.find(function (t) { return t.id === r.tab; }); return own ? own.id : (cur ? cur.id : (vis[0] ? vis[0].id : null));
  }
  /** openBuildMenu(state, {tab?, focus?: id, pulse?, kbd?}) — the expanded sheet (Shift+G). focus picks the tab holding that card, selects it in the detail, pulses it and gives it the keyboard focus; kbd puts the keyboard in the sheet */
  M.openBuildMenu = function (state, opts) {
    try {
      const s = state || stateOf(); if (!s || !s.ui || titleOn || s.setPiece) return; opts = opts || {};
      if (!visibleTabs(s).length) return;
      if (menuEdit) M.closeMenuEditor();   // tutorial stages 1–3: no tab yet, the objective hands the tool over
      if (!pal.open && (sheet.open || M.panel())) M.openPanel(null);
      const was = bm.open; bm.open = true; pal.open = true; paletteHidden = null;
      if (!was) { bm.query = ''; if (E['bm-search']) E['bm-search'].value = ''; }
      if (opts.focus && rowOf(opts.focus)) { const t = tabFor(s, opts.focus); if (t) setTab(s, t); bm.selected = opts.focus; bm.pulseId = opts.pulse ? opts.focus : null; bm.pulseUntil = clock + 2600; bm.focusUntil = clock + 2600; }
      else if (opts.tab) setTab(s, opts.tab);
      bm.hover = null; bm.dirty = true; bm.key = '';
      if (dom()) { show(E['build-menu'], true); cls(E.hud, 'bm-open', true); closePopover(); hideTooltip(); refreshBuildMenu(s); scrollCardIntoView(opts.focus); if (!was) sheetSync(); }
      if (opts.focus && rowOf(opts.focus)) kbSet(opts.focus, true); else if (opts.kbd || (was && kb.in)) kbStart();
      emit('ui:buildMenu', { open: true, state: 'expanded', tab: s.ui.paletteTab, focus: opts.focus || null });
    } catch (e) { uerr('openBuildMenu', e); }
  };
  /** scroll the card grid (never the page: scrollIntoView would shift the fixed #app) */
  function scrollCardIntoView(id) { const c = id && E.bmCards[id], grid = E['bm-cards']; if (!c || !grid) return; try { const top = fin(c.offsetTop, 0) - fin(grid.offsetTop, 0); if (Number.isFinite(top) && (top < fin(grid.scrollTop, 0) || top + fin(c.offsetHeight, 0) > fin(grid.scrollTop, 0) + fin(grid.clientHeight, 0))) grid.scrollTop = Math.max(0, top - 10); } catch (e) { /* stub */ } }
  /** shut the expanded sheet: collapse = the quick bar stays up; else the whole sheet closes */
  function bmShut(collapse) {
    if (!bm.open) return;
    const keep = kb.in && collapse; bm.open = false; bm.hover = null; bm.pulseId = null; bm.scrollTab = ''; bm.query = ''; bm.key = ''; bm.detailKey = '';
    const inp = E['bm-search']; if (inp) { try { if (inp.value) inp.value = ''; if (focusedInput === inp) { focusedInput = null; inp.blur(); } } catch (e) { /* stub */ } }
    if (dom()) { show(E['build-menu'], false); cls(E.hud, 'bm-open', false); }
    if (!collapse) { pal.open = false; kbClear(); kb.id = null; } else { paletteDirty = true; }
    paletteHidden = null; sheetSync();
    emit('ui:buildMenu', { open: false, collapsed: !!collapse, state: collapse ? 'collapsed' : 'closed' });
    if (collapse) { const s = stateOf(); if (s && dom()) { M.refreshPalette(s); if (keep) kbRestore(); else if (kb.id && !cardEl(kb.id)) kb.id = null; } }
  }
  /** close the whole Build sheet from the expanded state (Esc, ✕, the set piece); M.collapseBuildSheet() keeps the quick bar */
  M.closeBuildMenu = function () { try { if (!bm.open) return; bmShut(false); } catch (e) { uerr('closeBuildMenu', e); } };
  M.buildMenuOpen = function () { return bm.open; };
  function badgeText(kind) { return kind === 'Goal' ? 'Goal' : kind === 'Needed' ? 'Needed now' : 'Recommended'; }
  /** the ids the expanded grid shows: the current category, or (a search term) every visible category's match */
  function bmRows(s, vis, cur) {
    const ok = function (id) { return id !== 'founders_hall' && !!rowOf(id); };
    if (!bm.query) return cur ? cur.rows.filter(ok) : [];
    const q = bm.query.split(/\s+/).filter(Boolean), out = [], seen = {};
    for (const t of vis) for (const id of t.rows) {
      if (!ok(id) || seen[id]) continue; const r = rowOf(id);
      const hay = (r.name + ' ' + (r.keywords || '') + ' ' + t.name + ' ' + (r.blurb || '') + ' ' + (r.desc || '') + ' ' + (r.programs ? r.programs.join(' ') : '') + ' ' + id).toLowerCase();
      if (q.every(function (w) { return hay.indexOf(w) >= 0; })) { seen[id] = 1; out.push(id); }
    }
    return out;
  }
  function refreshBuildMenu(s) {
    if (!dom() || !bm.open || !s || !s.ui) return;
    bm.dirty = false;
    const vis = visibleTabs(s), cur = currentTab(s); if (cur && s.ui.paletteTab !== cur.id) s.ui.paletteTab = cur.id;
    const reco = recommend(s), own = ownedCounts(s); const rows = bmRows(s, vis, cur);
    const key = vis.map(function (t) { return t.id + (s.ui.newPips[t.id] ? '!' : ''); }).join(',') + '|' + (bm.query ? 'q:' + bm.query : (cur ? cur.id : '')) + '|' + rows.map(function (id) { const u = unlockOf(s, id); return id + (u.ok ? '+' : '-' + u.reason) + (reco[id] || '') + (own[id] || ''); }).join(',') + '|' + fin(s.economy && s.economy.cash, 0);
    if (key !== bm.key) {
      bm.key = key; kbKeep = true;
      try {
        const cats = E['bm-cats']; clear(cats); E.bmCats = {};
        for (const t of vis) {
          const act = !bm.query && cur && cur.id === t.id;
          const b = el('button', 'bm-cat list-item' + (act ? ' active selected' : '')); b.type = 'button'; b.dataset.tab = t.id; b.setAttribute('aria-pressed', act ? 'true' : 'false');
          b.appendChild(el('span', 'bm-cat-name', t.name));
          if (t.rows.some(function (id) { return reco[id]; })) { const st = el('span', 'bm-cat-star'); st.appendChild(icon('star', 'sm')); b.appendChild(st); }
          if (s.ui.newPips[t.id]) b.appendChild(el('span', 'pip'));
          const all = t.rows.filter(function (id) { return id !== 'founders_hall'; }); const n = all.filter(function (id) { return unlockOf(s, id).ok; }).length;
          b.appendChild(el('span', 'bm-cat-count', n + '/' + all.length));
          b.addEventListener('click', function () { const st = stateOf(); if (bm.query) { bm.query = ''; if (E['bm-search']) E['bm-search'].value = ''; } setTab(st, t.id); bm.hover = null; bm.dirty = true; bm.key = ''; });
          cats.appendChild(b); E.bmCats[t.id] = b;
        }
        if (cur && bm.scrollTab !== cur.id) { bm.scrollTab = cur.id; const act = E.bmCats[cur.id]; try { if (act) { const cr = cats.getBoundingClientRect(), ar = act.getBoundingClientRect(); if (ar.bottom > cr.bottom) cats.scrollTop += ar.bottom - cr.bottom + 4; else if (ar.top < cr.top) cats.scrollTop -= cr.top - ar.top + 4; } } catch (e) { /* stub */ } }   // H7: bring the active category into view when the tab changes / the menu opens (not on a refresh; never scrollIntoView: it shifts #app)
        const cards = E['bm-cards']; clear(cards); E.bmCards = {};
        if (!rows.length) cards.appendChild(el('div', 'bm-empty', bm.query ? 'No building matches “' + bm.query + '”.' : 'Nothing to build in this category yet.'));
        for (const id of rows) {
          const r = rowOf(id); const u = unlockOf(s, id);
          const c = el('div', 'bm-card grid-card' + (u.ok ? '' : ' locked') + (reco[id] ? ' reco' : '')); c.dataset.id = id; c.setAttribute('tabindex', '0'); c.setAttribute('role', 'button'); if (!u.ok) c.setAttribute('aria-disabled', 'true');
          const ic = el('canvas', 'icon'); ic.width = 64; ic.height = 64; c.appendChild(ic); call('render', 'drawIcon', ic, id);
          c.appendChild(el('div', 'bm-name', r.name));
          const price = el('div', 'bm-price'); price.appendChild(el('span', 'bm-cost', money(r.cost) + (r.kind === 'drag' || r.kind === 'paint' ? '/tile' : (r.kind === 'upgrade' ? ' +40%' : '')))); if (r.upkeep || !(r.kind === 'drag' || r.kind === 'paint')) price.appendChild(el('span', 'bm-upkeep', r.upkeep ? '· ' + money(r.upkeep) + '/mo' : '· no upkeep')); c.appendChild(price);
          if (u.ok) { const reqs = el('div', 'bm-reqs'); for (const q of requirementsOf(r)) { const sp = el('span', 'bm-req'); sp.appendChild(icon(reqIcon(q), 'sm')); if (REQ_LABEL[q.glyph]) sp.appendChild(el('span', 'rq-l', REQ_LABEL[q.glyph])); sp.title = q.text; reqs.appendChild(sp); } if (r.w > 1 || r.h > 1) { const fp = el('span', 'bm-req fp', r.w + '×' + r.h); fp.title = 'Footprint ' + r.w + '×' + r.h + ' tiles' + (r.rotatable ? ' (R rotates)' : ''); reqs.appendChild(fp); } c.appendChild(reqs); }
          else { const lk = el('div', 'bm-lock'); lk.appendChild(el('span', null, unlockText(u.reason))); c.appendChild(lk); }
          if (reco[id]) { const st = el('span', 'bm-star star'); st.title = badgeText(reco[id]); st.appendChild(icon('star', 'sm')); c.appendChild(st); }
          { const ob = ownedBadge(r, own); if (ob) c.appendChild(ob); }
          c.addEventListener('click', function () { armCard(stateOf(), id, false); });
          c.addEventListener('pointerenter', function () { bm.hover = id; }); c.addEventListener('pointerleave', function () { if (bm.hover === id) bm.hover = null; });
          c.addEventListener('focus', function () { bm.hover = id; kb.id = id; kb.in = true; });
          cards.appendChild(c); E.bmCards[id] = c;
        }
        bm.detailKey = '';
        if (kb.in && kb.id && E.bmCards[kb.id]) { try { if (typeof E.bmCards[kb.id].focus === 'function' && document.activeElement !== E['bm-search']) E.bmCards[kb.id].focus({ preventScroll: true }); } catch (e) { /* stub */ } }
      } finally { kbKeep = false; }
    }
    refreshDetail(s, reco, rows);
  }
  function refreshDetail(s, reco, rowsIn) {
    const rows = rowsIn || bmRows(s, visibleTabs(s), currentTab(s));
    const sel = bm.selected && rows.indexOf(bm.selected) >= 0 ? bm.selected : null;
    let id = (sel && clock < fin(bm.focusUntil, 0)) ? sel : (bm.hover && rows.indexOf(bm.hover) >= 0 ? bm.hover : sel);
    if (!id) { for (const k of rows) if (reco[k]) { id = k; break; } }
    if (!id) id = rows[0] || null;
    const r = rowOf(id); const u = r ? unlockOf(s, id) : { ok: false, reason: '' };
    const key = (id || '') + '|' + (r ? (u.ok ? '+' : u.reason) : '') + '|' + (reco[id] || '') + '|' + (s.ui.tool ? s.ui.tool.id : '');
    for (const k in E.bmCards) { cls(E.bmCards[k], 'hover', k === id); const armed = !!(s.ui.tool && s.ui.tool.id === k); cls(E.bmCards[k], 'active', armed); cls(E.bmCards[k], 'selected', armed); }
    if (key === bm.detailKey) return; bm.detailKey = key; bm.detailId = id;
    const d = E['bm-dbody'], f = E['bm-dfoot']; clear(d); clear(f); if (!r) { d.appendChild(el('div', 'muted', bm.query ? 'No building matches your search.' : 'Nothing to build in this category yet.')); return; }
    const head = el('div', 'bm-dhead'); const ic = el('canvas', 'icon'); ic.width = 96; ic.height = 96; head.appendChild(ic); call('render', 'drawIcon', ic, id);
    const col = el('div'); col.appendChild(el('div', 'bm-dname', r.name)); col.appendChild(el('div', 'bm-dsub', money(r.cost) + (r.kind === 'drag' || r.kind === 'paint' ? ' per tile' : '') + (r.upkeep ? ' · ' + money(r.upkeep) + '/mo upkeep' : ' · no upkeep') + (r.kind === 'footprint' ? ' · ' + r.w + '×' + r.h + ' tiles' : (r.w > 1 || r.h > 1 ? ' · ' + r.w + '×' + r.h : '')))); head.appendChild(col); d.appendChild(head);
    if (reco[id]) { const bn = el('div', 'bm-badge inline'); bn.appendChild(icon('star', 'sm')); bn.appendChild(el('span', null, (reco[id] === 'Goal' ? 'Goal · your current objective' : badgeText(reco[id]) + ' · ' + ((needsNow(s) || {}).binding || {}).text))); d.appendChild(bn); }
    d.appendChild(el('div', 'bm-dblurb', r.blurb || ''));
    if (r.why) d.appendChild(el('div', 'bm-dwhy', '“' + r.why + '”'));
    const eff = effectLines(r); if (eff.length) { d.appendChild(el('div', 'card-kicker', 'Effects')); const ul = el('div', 'bm-list'); for (const line of eff) ul.appendChild(el('div', 'bm-li', line)); d.appendChild(ul); }
    if (r.programs && r.programs.length) { d.appendChild(el('div', 'card-kicker', 'Programs')); const pd = el('div', 'bm-ddesc', r.programs.join(' · ')); pd.id = 'bm-programs'; d.appendChild(pd); }   // colleges pass: every school and department, by name
    const rq = requirementsOf(r); if (rq.length) { d.appendChild(el('div', 'card-kicker', 'Needs')); const ul = el('div', 'bm-list'); for (const q of rq) { const li = el('div', 'bm-li'); li.appendChild(icon(reqIcon(q), 's20')); li.appendChild(el('span', null, q.text)); ul.appendChild(li); } d.appendChild(ul); }
    if (r.desc) d.appendChild(el('div', 'bm-ddesc', r.desc));
    if (!u.ok) d.appendChild(el('div', 'bm-dlock', unlockText(u.reason)));
    else {
      const go = btn('btn-bm-place', 'Place', 'primary', function () { armCard(stateOf(), id, true); }); go.appendChild(el('span', 'key', 'Enter')); f.appendChild(go); E['btn-bm-place'] = go;
      const show_ = btn('btn-bm-show', 'Show on map', 'text', function () { showOnMap(stateOf(), id); }); f.appendChild(show_); E['btn-bm-show'] = show_;
    }
  }
  /** "Show on map": the camera goes to the nearest built one; none built = a note (the sheet collapses so the map is in view) */
  function showOnMap(s, id) {
    if (!s) return; const r = rowOf(id); const list = (call('buildings', 'list', s, id) || []).filter(function (b) { return b && Number.isFinite(b.tx); });
    if (!list.length) { M.notify(s, { kind: 'info', text: 'No ' + (r ? r.name : 'such building') + ' on campus yet', ttl: 3500 }); return; }
    const cam = s.ui && s.ui.camera; let best = list[list.length - 1];
    if (cam && Number.isFinite(cam.x) && Number.isFinite(cam.y)) { let bd = 1e18; for (const b of list) { const d = (b.tx - cam.x) * (b.tx - cam.x) + (b.ty - cam.y) * (b.ty - cam.y); if (d < bd) { bd = d; best = b; } } }
    M.collapseBuildSheet(); call('render', 'panToTile', best.tx + fin(best.w, 1) / 2, best.ty + fin(best.h, 1) / 2);
  }
  function updateBuildMenu(s) {
    if (!dom()) return;
    if (!bm.open) return;
    if (bm.dirty || clock - needsAt >= L.refreshMs) refreshBuildMenu(s); else refreshDetail(s, recommend(s));
    for (const k in E.bmCards) cls(E.bmCards[k], 'pulse', k === bm.pulseId && clock < bm.pulseUntil);
    if (bm.pulseId && clock >= bm.pulseUntil) bm.pulseId = null;
  }
  // ---- the coach-mark tour (first game; replay from Settings)
  function buildCoach() {
    const c = el('div', 'hidden'); c.id = 'coach'; E.coachPanes = [];
    for (let k = 0; k < 4; k++) { const p = el('div', 'coach-pane'); c.appendChild(p); E.coachPanes.push(p); }
    const ring = el('div', 'coach-ring hidden'); c.appendChild(ring); E['coach-ring'] = ring;
    const box = el('div', 'coach-box'); box.id = 'coach-box'; const step = el('div', 'card-kicker', ''); step.id = 'coach-step'; const title = el('div', 'coach-title', ''); title.id = 'coach-title'; const text = el('div', 'coach-text', ''); text.id = 'coach-text';
    const acts = el('div', 'card-actions'); const back = btn('btn-coach-back', 'Back', 'small hidden', function () { coachNext(stateOf(), -1); }); const skip = btn('btn-coach-skip', 'Skip tour', 'small', function () { coachFinish(stateOf(), false); }); const next = btn('btn-coach-next', 'Next', 'primary', function () { coachNext(stateOf(), 1); });
    acts.appendChild(back); acts.appendChild(skip); acts.appendChild(next);
    box.appendChild(step); box.appendChild(title); box.appendChild(text); box.appendChild(acts); c.appendChild(box);
    E.coach = c; E['coach-box'] = box; E['coach-step'] = step; E['coach-title'] = title; E['coach-text'] = text; E['btn-coach-back'] = back; E['btn-coach-skip'] = skip; E['btn-coach-next'] = next; return c;
  }
  function coachSteps() { return (BSU.data && BSU.data.coach) || []; }
  /** first game only, once the Essentials tab exists (tutorial stage 4) and the founders have landed — never in headless mode, never over a card, toast or set piece */
  function coachEligible(s) {
    if (M.settings().coachSeen || BSU.headlessMode || !dom() || titleOn) return false;
    if (card || toast || s.setPiece || !coachSteps().length) return false;
    const stage = fin(call('progress', 'tutorialStage', s), 6);
    if (stage < 4) { coach.armedAt = 0; return false; }
    if (!coach.armedAt) coach.armedAt = clock;
    return fin(s.economy && s.economy.students, 0) >= 100 || clock - coach.armedAt > 8000 * 10 / fin(PT.baseTps, 5);   // the founders' count-up runs on sim ticks: the fallback stretches with the base clock
  }
  /** the element a step spotlights: the 'menu' step rings the objective's Goal card inside the open Build sheet, collapsed or expanded (else the whole sheet) */
  function coachTarget(s, st) {
    if (!st.target) return null;
    if (st.id === 'menu' && (bm.open || pal.open)) {   // U4: the goal's card inside the open sheet (expanded grid or the quick bar), else the whole sheet
      const o = call('progress', 'objective', s); const t = o ? objTarget(s, o) : null; const c = t ? cardEl(t) : null;
      if (c) { if (bm.open) scrollCardIntoView(t); else scrollItemIntoView(c); return c; }
      return bm.open ? E['build-menu'] : E.palette;
    }
    return E[st.target];
  }
  function updateCoach(s) {
    if (coach.step < 0) { if (coachEligible(s)) coachStart(s); return; }
    const pause = !!(card || toast || s.setPiece || titleOn);
    if (pause !== coach.paused) { coach.paused = pause; show(E.coach, !pause); }
    if (pause) return;
    if (clock - coach.layoutAt > 250) layoutCoach(s);
  }
  function coachStart(s) { coach.step = 0; coach.paused = false; coach.overlayBefore = fin(s.ui.overlay, OV.NONE); applyCoachStep(s); show(E.coach, true); emit('ui:coach', { step: 0 }); }
  function applyCoachStep(s) {
    const steps = coachSteps(); const st = steps[coach.step]; if (!st) { coachFinish(s, true); return; }
    if (st.id === 'menu') M.openBuildMenu(s, { tab: 'essentials' }); else if (bm.open) M.closeBuildMenu();
    if (st.id === 'swamp') M.setOverlay(s, OV.FLOOD); else if (fin(s.ui.overlay, 0) === OV.FLOOD && coach.overlayBefore !== OV.FLOOD) M.setOverlay(s, coach.overlayBefore);
    setText(E['coach-step'], 'Quick tour · ' + (coach.step + 1) + ' of ' + steps.length); setText(E['coach-title'], st.title); setText(E['coach-text'], st.text);
    setText(E['btn-coach-next'], coach.step === steps.length - 1 ? 'Geaux build' : 'Next'); show(E['btn-coach-back'], coach.step > 0);
    // U2: a step that points inside a popover or the goal card opens that surface for the step (the tour itself always runs in the full HUD)
    if (st.target === 'needs-strip') openPopover('needs'); else if (st.target === 'overlay-buttons') openPopover('layers'); else closePopover();
    if (st.target === 'objective-card') goalOpen(true); else if (goal.open) goalCollapse();
    updateHud(s);
    coach.layoutAt = -1e9; layoutCoach(s);
  }
  function coachNext(s, dir) { if (coach.step < 0) return; const n = coachSteps().length; const k = coach.step + dir; if (k >= n) { coachFinish(s, true); return; } coach.step = clamp(k, 0, n - 1); applyCoachStep(s); emit('ui:coach', { step: coach.step }); }
  function coachFinish(s, completed) {
    coach.step = -1; coach.paused = false; show(E.coach, false); show(E['coach-ring'], false);
    M.settings().coachSeen = true; M.saveSettings();
    closePopover(); if (goal.open) goal.until = clock + M._goalCollapseMs;   // U2: the popovers the steps opened close; the goal card folds on its own timer
    if (s && dom()) updateHud(s);   // hud + zoom pass: the player's mode comes back
    if (s && fin(s.ui.overlay, 0) === OV.FLOOD && coach.overlayBefore !== OV.FLOOD) M.setOverlay(s, coach.overlayBefore);
    // hand-off: land in the build menu on the goal's card (the existing objective chain takes it from here)
    if (s && !s.setPiece) { const o = call('progress', 'objective', s); const t = o ? objTarget(s, o) : null; M.openBuildMenu(s, t ? { focus: t, pulse: true } : { tab: 'essentials' }); }
    emit('ui:coach', { step: -1, completed: !!completed });
  }
  /** cut the spotlight around the step's target and park the caption where there is room */
  function layoutCoach(s) {
    coach.layoutAt = clock; const st = coachSteps()[coach.step]; if (!st || !dom()) return;
    const vw = fin(window.innerWidth, 1280), vh = fin(window.innerHeight, 800);
    let r = null; const tgt = coachTarget(s, st);
    try { if (tgt && typeof tgt.getBoundingClientRect === 'function' && !tgt.classList.contains('hidden')) { const b = tgt.getBoundingClientRect(); if (b && b.width > 0 && b.height > 0) r = { x: Math.max(0, b.left - 8), y: Math.max(0, b.top - 8), w: b.width + 16, h: b.height + 16 }; } } catch (e) { r = null; }
    const P4 = E.coachPanes; const put = function (p, x, y, w, h) { p.style.left = Math.round(x) + 'px'; p.style.top = Math.round(y) + 'px'; p.style.width = Math.round(Math.max(0, w)) + 'px'; p.style.height = Math.round(Math.max(0, h)) + 'px'; };
    if (r) { put(P4[0], 0, 0, vw, r.y); put(P4[1], 0, r.y, r.x, r.h); put(P4[2], r.x + r.w, r.y, vw - r.x - r.w, r.h); put(P4[3], 0, r.y + r.h, vw, vh - r.y - r.h); put(E['coach-ring'], r.x, r.y, r.w, r.h); show(E['coach-ring'], true); }
    else { put(P4[0], 0, 0, vw, vh); put(P4[1], 0, 0, 0, 0); put(P4[2], 0, 0, 0, 0); put(P4[3], 0, 0, 0, 0); show(E['coach-ring'], false); }
    const box = E['coach-box']; const bw = fin(box.offsetWidth, 340) || 340, bh = fin(box.offsetHeight, 170) || 170;
    let lim = vh - 8;   // the box stays above the Build sheet unless the sheet is what is being shown
    try { const pal = E.palette; if (r && pal && !pal.classList.contains('hidden') && tgt !== pal && !(pal.contains && tgt && pal.contains(tgt))) lim = Math.min(lim, fin(pal.getBoundingClientRect().top, vh) - 8); } catch (e) { /* stub */ }
    const at = coachPlace(r, bw, bh, vw, vh, lim);
    box.style.left = Math.round(at.x) + 'px'; box.style.top = Math.round(at.y) + 'px';
    box.dataset.pos = at.pos;
  }
  /** U5: where the coach card goes: never over its own target. `r` is the spotlight rect {x, y, w, h} (null = centred). Tries below / above (above first for a target in the
   *  lower half) right-aligned to a target on the right side, then right / left of it, then the four window corners; the first spot that fits the window (and sits above
   *  `lim`, the Build sheet's top) without touching the rect wins; if none is clear (a target as big as the window) the corner with the least overlap. → {x, y, pos} */
  function coachPlace(r, bw, bh, vw, vh, lim) {
    const G = 14, E0 = 12; lim = Number.isFinite(lim) ? lim : vh - 8;
    if (!r) return { x: (vw - bw) / 2, y: (vh - bh) / 2 - 40, pos: 'center' };
    const rightSide = r.x + r.w / 2 > vw / 2;
    const hx = clamp(rightSide ? r.x + r.w - bw : r.x, E0, Math.max(E0, vw - bw - E0)), vy = clamp(r.y + r.h / 2 - bh / 2, 8, Math.max(8, lim - bh));
    const below = { pos: 'below', x: hx, y: r.y + r.h + G }, above = { pos: 'above', x: hx, y: r.y - G - bh };
    const cands = (r.y + r.h / 2 > vh / 2) ? [above, below] : [below, above];
    cands.push({ pos: 'right', x: r.x + r.w + G, y: vy }, { pos: 'left', x: r.x - G - bw, y: vy });
    const inside = function (c) { return c.x >= E0 - 0.5 && c.y >= 8 - 0.5 && c.x + bw <= vw - E0 + 0.5 && c.y + bh <= lim + 0.5; };
    const hit = function (c) { const ox = Math.min(c.x + bw, r.x + r.w) - Math.max(c.x, r.x), oy = Math.min(c.y + bh, r.y + r.h) - Math.max(c.y, r.y); return ox > 0 && oy > 0 ? ox * oy : 0; };
    for (const c of cands) if (inside(c) && hit(c) === 0) return c;
    const corners = [{ pos: 'corner', x: vw - bw - E0, y: lim - bh }, { pos: 'corner', x: E0, y: lim - bh }, { pos: 'corner', x: vw - bw - E0, y: 56 }, { pos: 'corner', x: E0, y: 56 }];
    let best = corners[0], bo = Infinity; for (const c of corners) { const o = hit(c); if (o < bo) { bo = o; best = c; } }
    return best;
  }
  M._coachPlace = coachPlace;   // tests
  /** Settings → replay: forget the flag and let the next frame start the tour (Settings closes) */
  M.startCoach = function (state, opts) { try { const s = state || stateOf(); M.settings().coachSeen = false; M.saveSettings(); coach.step = -1; coach.armedAt = clock - 1e5; if (s && s.ui && s.ui.panel) M.openPanel(null); if (opts && opts.now === true && s && dom()) coachStart(s); } catch (e) { uerr('startCoach', e); } };   // hud + zoom pass: {now: true} starts the tour at once (tests; headless has no eligibility)
  M.coachStep = function () { return coach.step; };
  M._ux = { stepAction: runStepAction, needsOf: needsOf, recommend: recommend, objTarget: objTarget, effectLines: effectLines, requirementsOf: requirementsOf, utilityWarning: utilityWarning, coachTarget: coachTarget, goalKeepsTool: goalKeepsTool, quoteRun: quoteRun };

  // ---------------------------------------------------------------------------
  // Issue spotlight pass: the Issues tray (docked under the minimap / overlay keys), Fix / Locate, keys
  // ---------------------------------------------------------------------------
  const tray = { key: '', ageAt: -1e9, rows: [], clearAt: -1e9, hadIssues: false, at: -1e9 };   // U2: the fold / pill fields are gone with the tray's collapse
  let heldI = false, spotToggled = false;
  function issuesApi() { const I = BSU.issues; return (I && typeof I.list === 'function') ? I : null; }
  function applySpotlight() { const I = issuesApi(); if (I) I.spotlight(spotToggled || heldI); if (E['issues-spot']) cls(E['issues-spot'], 'active', spotToggled); }
  function toggleSpotlight() { spotToggled = !spotToggled; applySpotlight(); tray.key = ''; }
  /** ease the camera to an issue, select it (the floating label) and flash its tiles */
  function locateIssue(s, it) {
    const I = issuesApi(); if (!I || !it) return false;
    I.select(it.id); const a = it.anchor || { tx: 32, ty: 32 };
    call('render', 'panToTile', fin(a.tx, 32), fin(a.ty, 32));
    if (it.tiles && it.tiles.length) call('render', 'flashTiles', it.tiles.slice(0, 64), 900);
    if (s && s.setPiece) call('render', 'captureCameraTouch', s);
    tray.key = ''; return true;
  }
  tray.open = {};   // issues v2: kind → the group is unfolded in the tray
  /** issues v2: open the build menu on the card AND arm the tool with the ghost pinned to the nearest legal spot within reach of the affected building (the player just clicks) */
  function armTool(s, it, a) {
    const id = a.arm; const row = rowOf(id);
    if (!row) { M.openBuildMenu(s, { focus: a.openMenuCard || id, pulse: true }); return { ok: true, spot: null }; }
    if (id !== 'founders_hall') { const u = call('buildings', 'unlocked', s, id); if (u && u.ok === false) { M.openBuildMenu(s, { focus: a.openMenuCard || id, pulse: true }); return { ok: false, reason: u.reason || (row.name + ' is locked') }; } }
    if (toolLocked || s.setPiece) { M.openBuildMenu(s, { focus: a.openMenuCard || id, pulse: true }); return { ok: true, spot: null }; }
    let near = null;
    if (Number.isFinite(a.near)) { const b = call('buildings', 'get', s, a.near); if (b) near = { tx: (b.tx | 0) + ((b.w | 0) - 1) / 2, ty: (b.ty | 0) + ((b.h | 0) - 1) / 2, target: b.id }; }
    if (!near && Number.isFinite(a.nearTile)) near = { tx: a.nearTile % W, ty: (a.nearTile / W) | 0, target: null };
    if (!near && it.anchor) near = { tx: fin(it.anchor.tx, 32), ty: fin(it.anchor.ty, 32), target: null };
    const reach = fin(a.reach, 12);
    const spot = near ? call('buildings', 'spotNear', s, id, Math.round(near.tx), Math.round(near.ty), { radius: Math.max(reach, 6), reach: reach, target: near.target }) : null;
    lastArm = { id: id, spot: spot || null, issue: it.id };
    if (!spot) {   // nothing legal in reach: the full build menu on the card, the player picks a spot by hand
      ghostPin = null; M.openBuildMenu(s, { focus: a.openMenuCard || id, pulse: true });
      bm.keepOpen = true; try { M.selectTool(s, id); } finally { bm.keepOpen = false; }
      M.notify(s, { kind: 'info', text: 'No clear spot for a ' + row.name + ' within ' + reach + ' tiles of it: pick one on the map', ttl: 5000 });
      return { ok: true, spot: null };
    }
    // a spot: no full-screen menu (it would hide the ghost) — the palette tab shows the card, the tool is armed and the ghost pinned on the spot; the camera jumps there
    if (bm.open) M.collapseBuildSheet();
    const tab = tabFor(s, id); if (tab) setTab(s, tab);
    call('render', 'panToTile', spot.tx + ((row.w | 0) - 1) / 2, spot.ty + ((row.h | 0) - 1) / 2, false);
    const q = call('render', 'tileToScreen', spot.tx, spot.ty); if (q && Number.isFinite(q.x)) { lastPx = q.x; lastPy = q.y; }
    ghostPin = { id: id, tx: spot.tx, ty: spot.ty, fresh: true, px0: lastPx, py0: lastPy };
    M.selectTool(s, id);
    if (!s.ui.tool || s.ui.tool.id !== id) { ghostPin = null; return { ok: true, spot: null }; }
    M.notify(s, { kind: 'info', text: row.name + ' armed: click the glowing ghost to place it there (' + money(row.cost) + '), or anywhere else · Esc cancels', ttl: 5000 });
    return { ok: true, spot: spot };
  }
  /** run an issue's one-click fix: arm the card's tool (ghost pinned), repair / repair the whole run / link it / relocate, or open the card */
  function fixIssue(s, it) {
    const I = issuesApi(); if (!I || !it) return { ok: false, reason: 'No issue' };
    it = I.byId(s, it.id) || it;
    const a = it.action; let r = { ok: true };
    locateIssue(s, it);
    if (!a) return r;
    if (a.arm || a.tool || a.openMenuCard) closePopover();   // U2: a Fix that arms a tool (or opens the menu) hands the map back: the Alerts popover would cover the pinned ghost
    if (it.progress && !Number.isFinite(a.repair) && !Number.isFinite(a.repairLevee) && !a.link) { M.notify(s, { kind: 'info', text: 'Already in progress: ' + it.progress.text, ttl: 3500 }); I.invalidate(); tray.key = ''; return { ok: true, pending: true }; }
    if (a.arm) { r = armTool(s, it, a) || r; }
    else if (a.openMenuCard) { M.openBuildMenu(s, { focus: a.openMenuCard, pulse: true }); }
    else if (a.link) { r = call('buildings', 'linkBuilding', s, a.link) || { ok: false, reason: 'Cannot link' }; if (r.ok) { call('audio', 'play', 'tick'); I.select(null); M.notify(s, { kind: 'info', text: 'Linked to campus: ' + r.placed + (r.placed === 1 ? ' tile' : ' tiles') + ' of path · ' + money(r.cost), ttl: 3500 }); } }
    else if (a.tool) { M.selectTool(s, a.tool); }
    else if (Number.isFinite(a.overlay)) { M.setOverlay(s, a.overlay); }
    else if (Number.isFinite(a.repair)) { r = call('buildings', 'repair', s, a.repair) || r; }
    else if (Number.isFinite(a.repairLevee)) { r = (a.run && a.run.length ? call('buildings', 'repairLeveeRun', s, a.run) : call('buildings', 'repairLevee', s, a.repairLevee)) || r; }
    if (r && r.ok === false) { call('audio', 'play', 'invalid'); if (r.reason) M.notify(s, { kind: 'info', text: r.reason, ttl: 4000 }); }
    else if (Number.isFinite(a.repair) || Number.isFinite(a.repairLevee)) { I.select(null); M.notify(s, { kind: 'info', text: 'Fixed: ' + it.title + (r && r.cost > 0 ? ' · ' + money(r.cost) : ''), ttl: 3500 }); }
    I.invalidate(); tray.key = ''; inspAt = -1e9;
    return r;
  }
  /** issues v2: every zero-click fix at once (repairs and gravel ties within cash, free officer wrangles); a confirm line first when it costs money */
  function clearAllResolvable(s, confirmed) {
    const I = issuesApi(); if (!I) return { ok: false, reason: 'No issues', count: 0, total: 0 };
    const q = I.resolvable(s);
    if (!q.rows.length) { M.notify(s, { kind: 'info', text: 'Nothing to clear: no one-click fixes right now', ttl: 3000 }); return { ok: false, reason: 'Nothing to clear', count: 0, total: 0 }; }
    if (!confirmed && q.total > 0) {
      const by = {}; for (const it of q.rows) by[it.kind] = (by[it.kind] || 0) + 1;
      const parts = Object.keys(by).map(function (k) { return by[k] + ' × ' + I.labelOf(k).toLowerCase(); });
      M.notify(s, { kind: 'money', confirm: true, ttl: 20000, text: 'Clear ' + q.rows.length + (q.rows.length === 1 ? ' issue' : ' issues') + ' (' + parts.join(', ') + ') for ' + money(q.total) + ' total?', why: 'Repairs and gravel ties are charged now; officer wrangles are free.', action: { label: 'Confirm ' + money(q.total), fn: function (s2) { clearAllResolvable(s2, true); } } });
      return { ok: true, pending: true, count: q.rows.length, total: q.total };
    }
    let n = 0, spent = 0, failed = 0;
    for (const it of q.rows) { const r = fixOne(s, it); if (r && r.ok !== false) { n++; spent += fin(r.cost, 0); } else failed++; }
    I.invalidate(); tray.key = ''; inspAt = -1e9;
    if (n) call('audio', 'play', 'tick');
    M.notify(s, { kind: 'info', text: 'Cleared ' + n + (n === 1 ? ' issue' : ' issues') + (spent > 0 ? ' · ' + money(spent) : '') + (failed ? ' · ' + failed + ' could not be fixed' : ''), ttl: 4000 });
    return { ok: n > 0, count: n, total: spent, failed: failed };
  }
  /** the silent fix behind Clear all (no camera move, no per-row notification) */
  function fixOne(s, it) {
    const a = it.action || {};
    if (Number.isFinite(a.repair)) return call('buildings', 'repair', s, a.repair);
    if (Number.isFinite(a.repairLevee)) return a.run && a.run.length ? call('buildings', 'repairLeveeRun', s, a.run) : call('buildings', 'repairLevee', s, a.repairLevee);
    if (a.link) return call('buildings', 'linkBuilding', s, a.link);
    return { ok: false, reason: 'Not a one-click fix' };
  }
  function cycleIssue(s, dir) { const I = issuesApi(); if (!I) return null; const it = I.cycle(s, dir); if (it) locateIssue(s, it); else { I.select(null); M.notify(s, { kind: 'info', text: 'All clear: no issues on campus', ttl: 2500 }); } return it; }
  function clearIssueUi() { const I = issuesApi(); if (I) I.select(null); spotToggled = false; heldI = false; applySpotlight(); tray.key = ''; }
  function issueFirstOf(s, kinds) { const I = issuesApi(); if (!I) return null; const l = I.ofKinds(s, kinds); return l.length ? l[0] : null; }
  // ---------------------------------------------------------------------------
  // calm alerts pass: the Alerts mode (Settings → Alerts: Normal / Quiet / Off, settings.alerts) and per-kind mutes (settings.mutedIssues)
  // ---------------------------------------------------------------------------
  const ALERT_MODES = (P.issues && Array.isArray(P.issues.alertModes) && P.issues.alertModes.length === 3) ? P.issues.alertModes.slice() : ['normal', 'quiet', 'off'];
  function alertModeOf() { const m = M.settings().alerts; return ALERT_MODES.indexOf(m) >= 0 ? m : ALERT_MODES[0]; }
  M.alertMode = function () { return alertModeOf(); };
  M.alertModes = function () { return ALERT_MODES.slice(); };
  /** setAlertMode('normal' | 'quiet' | 'off'): Normal = beacons from severity 2 (≤ 6), toasts once per kind per week; Quiet = severity-3 beacons, no toasts but decisions; Off = the tray pill only */
  M.setAlertMode = function (mode) {
    try {
      if (ALERT_MODES.indexOf(mode) < 0) return alertModeOf();
      const set = M.settings(); if (set.alerts !== mode) { set.alerts = mode; M.saveSettings(); }
      const I = issuesApi(); if (I) I.invalidate(); tray.key = ''; alertAt = -1e9; alertKey = '';
      const s = stateOf(); if (s && dom()) { updateHud(s); if (mode === 'off') { for (let k = notifs.length - 1; k >= 0; k--) if (locateKindsOf(notifs[k].spec)) closeNotif(notifs[k], 'alertsOff'); } }
      return mode;
    } catch (e) { uerr('setAlertMode', e); return alertModeOf(); }
  };
  // campus life pass (N29): Settings → Night brightness (settings.night: dim | standard | bright; render_fx scales the night tint by params.render.night.levels)
  const NIGHT_MODES = (P.render && P.render.night && Array.isArray(P.render.night.modes)) ? P.render.night.modes.slice() : ['dim', 'standard', 'bright'];
  M.nightModes = function () { return NIGHT_MODES.slice(); };
  M.nightMode = function () { const m = M.settings().night; return NIGHT_MODES.indexOf(m) >= 0 ? m : 'standard'; };
  /** setNightMode('dim' | 'standard' | 'bright'): saved with the settings; the next frame draws it */
  M.setNightMode = function (mode) { try { if (NIGHT_MODES.indexOf(mode) < 0) return M.nightMode(); const set = M.settings(); if (set.night !== mode) { set.night = mode; M.saveSettings(); } return mode; } catch (e) { uerr('setNightMode', e); return M.nightMode(); } };
  /** mute / unmute one issue kind: its rows sit under Suggestions (no beacon, no toast, not in Clear N); remembered in the settings */
  M.muteIssueKind = function (kind, on) {
    const I = issuesApi(); const s = stateOf(); if (!I || !s) return false;
    const v = I.mute(s, kind, on); M.saveSettings(); tray.key = '';
    return v;
  };
  function closeAlert() { alertClosedKey = alertKey; alertAt = -1e9; alertKey = ''; show(E['alert-strip'], false); }
  M.closeAlert = function () { closeAlert(); };
  M.dismissNotifs = function () { for (let k = snackQueue.length - 1; k >= 0; k--) closeNotif(snackQueue[k], 'dismissed'); for (let k = notifs.length - 1; k >= 0; k--) closeNotif(notifs[k], 'dismissed'); if (dom()) show(E['notif-dismiss'], false); };
  /** which issue kinds a notification / needs line is about (used to add a 'Locate' button) */
  function locateKindsOf(spec) {
    if (!spec || spec.milestone) return null;   // milestone notes never carry a Locate
    if (spec.locate) { const lc = spec.locate; if (typeof lc === 'string') return (issuesApi() && issuesApi().families()[lc]) || [lc]; if (Array.isArray(lc)) return lc; if (lc.kind) return [lc.kind]; if (lc.family) return (issuesApi() && issuesApi().families()[lc.family]) || null; return null; }
    const t = String(spec.text || ''); const F = issuesApi() ? issuesApi().families() : null; if (!F) return null;
    if (/flood/i.test(t)) return F.flood; if (/levee/i.test(t)) return F.levee; if (/mosquito/i.test(t)) return F.mosquito;
    if (/blackout|brownout|no power|unpowered/i.test(t)) return F.power; if (/boil|no water/i.test(t)) return F.water; if (/damage|ruin/i.test(t)) return F.damage;
    return null;
  }
  /** U2: the Issues tray is the list inside the Alerts popover (its head, Spotlight and Clear N are built with the popover in buildPopovers); the ids are the issue spotlight pass's */
  function buildIssuesTray() {
    const wrap = el('div', 'hidden'); wrap.id = 'issues-tray';
    const list = el('div'); list.id = 'issues-list';
    const prog = el('div', 'hidden'); prog.id = 'issues-progress'; prog.appendChild(el('div', 'ph', 'In progress')); const plist = el('div'); plist.id = 'issues-progress-list'; prog.appendChild(plist);
    const more = el('div', 'hidden', ''); more.id = 'issues-more';
    const hid = btn('issues-hidden', '', 'small hidden', function () { const I = issuesApi(); const s = stateOf(); if (I) { I.restoreAll(s); tray.key = ''; } }); hid.title = 'Snoozed and dismissed rows: click to show them again';
    // calm alerts pass: the collapsed Suggestions group (severity-1 kinds and muted kinds) at the bottom of the tray
    const sg = el('div', 'hidden'); sg.id = 'issues-suggest';
    const sh = btn('issues-suggest-head', 'Suggestions', 'small', function () { tray.suggestOpen = !tray.suggestOpen; tray.key = ''; }); sh.title = 'Low-priority rows (unlinked paths, mosquito hotspots) and muted kinds: never a beacon, never a toast · click to list them';
    const sl = el('div'); sl.id = 'issues-suggest-list'; sg.appendChild(sh); sg.appendChild(sl);
    wrap.appendChild(list); wrap.appendChild(prog); wrap.appendChild(more); wrap.appendChild(sg); wrap.appendChild(hid);
    E['issues-tray'] = wrap; E['issues-list'] = list; E['issues-progress'] = prog; E['issues-progress-list'] = plist; E['issues-more'] = more; E['issues-hidden'] = hid;
    E['issues-suggest'] = sg; E['issues-suggest-head'] = sh; E['issues-suggest-list'] = sl;
    return wrap;
  }
  function rowTitle(it) { let t = it.fix || it.title; if (it.persist) t += '\nWhy it persists: ' + it.persist; return t; }
  /** one tray row; opts.lead = the first row of a kind (carries the ×N badge), opts.sub = an unfolded sibling, opts.progress = an "In progress" row (Locate only) */
  function issueRow(s, it, sel, opts) {
    opts = opts || {};
    const row = el('div', 'issue-row' + (sel ? ' sel' : '') + (opts.lead ? ' lead' : '') + (opts.sub ? ' sub' : '') + (opts.progress ? ' progress' : '')); row.dataset.id = it.id; row.dataset.kind = it.kind;
    row.title = (opts.progress && it.progress) ? ('In progress: ' + it.progress.text + '\n' + rowTitle(it)) : rowTitle(it);
    const ic = el('span', 'ig'); ic.dataset.sev = String(it.severity || 1); ic.appendChild(icon(BSU.icons.has(it.glyph) ? it.glyph : 'warning', 's20'));   // U5: the kind's registry icon on a severity tile (the map beacons stay canvas)
    const col = el('div', 't', (opts.progress && it.progress) ? it.progress.text : it.title); const age = el('span', 'a', ' · ' + (issuesApi() ? issuesApi().ageText(s, it) : '')); col.appendChild(age);
    row.appendChild(ic); row.appendChild(col);
    const I = issuesApi(), sd = fin(P.issues && P.issues.snoozeDays, 3);
    if (opts.count > 1) { const bd = btn(null, '×' + opts.count, 'small badge', function () { const o = opts.suggest ? tray.sopen : tray.open; o[it.kind] = !o[it.kind]; tray.key = ''; }); bd.title = opts.count + ' ' + (I ? I.labelOf(it.kind).toLowerCase() : it.kind) + ' issues: click to ' + (opts.expanded ? 'fold them' : 'list them all'); row.appendChild(bd); }
    let fix = null;
    if (!opts.progress) { const link = it.kind === 'unlinkedPath'; fix = btn(null, link ? 'Link it' : 'Fix', 'small fix', function () { const st = stateOf(); if (st) fixIssue(st, issuesApi().byId(st, it.id) || it); }); fix.prepend(icon(link ? 'link' : 'construction', 'sm')); fix.title = it.fix || 'Fix it'; row.appendChild(fix); }   // paths pass: the Not linked suggestion's button reads Link it; U6: a tonal icon + label chip (the label stays the button's own text: issues.test and play.mjs read it)
    const loc = btn(null, null, 'small icon-sm locate', function () { const st = stateOf(); if (st) locateIssue(st, issuesApi().byId(st, it.id) || it); }); loc.appendChild(icon('my_location', 'sm')); loc.title = 'Locate: ease the camera there (I cycles)'; loc.dataset.act = 'locate'; row.appendChild(loc);
    if (!opts.progress) {
      const zz = btn(null, null, 'small icon-sm', function () { const st = stateOf(); const I2 = issuesApi(); if (st && I2 && I2.snooze(st, it.id)) { tray.key = ''; M.notify(st, { kind: 'info', text: 'Snoozed ' + sd + ' days: ' + it.title, ttl: 2500 }); } }); zz.appendChild(icon('snooze', 'sm')); zz.title = 'Snooze ' + sd + ' days: hides this row until ' + BSU.formatDate(dayOf(s) + sd) + '; it comes back sooner if it gets worse'; zz.dataset.act = 'snooze'; row.appendChild(zz);
      const dm = btn(null, null, 'small icon-sm', function () { const st = stateOf(); const I2 = issuesApi(); if (st && I2 && I2.dismiss(st, it.id)) tray.key = ''; }); dm.appendChild(icon('close', 'sm')); dm.title = 'Dismiss: hides this row until the condition changes (it gets worse, or moves to a new stage)'; dm.dataset.act = 'dismiss'; row.appendChild(dm);
    }
    // calm alerts pass: the bell on a group's lead row mutes that kind (rows move under Suggestions, no beacons, no toasts; remembered); a muted kind's bell unmutes it
    if (opts.lead && !opts.progress && I && (opts.muted || !opts.suggest)) { const bell = btn(null, null, 'small icon-sm bell' + (opts.muted ? ' muted' : ''), function () { M.muteIssueKind(it.kind, !opts.muted); const st = stateOf(); if (st) M.notify(st, { kind: 'info', text: (opts.muted ? 'Unmuted: ' : 'Muted: ') + (I.labelOf(it.kind)) + (opts.muted ? '' : ' · its rows sit under Suggestions (no beacons, no toasts)'), ttl: 3000 }); }); bell.appendChild(icon(opts.muted ? 'notifications_off' : 'notifications', 'sm')); bell.title = opts.muted ? 'Unmute ' + I.labelOf(it.kind).toLowerCase() + ': back to the main list, beacons and toasts' : 'Mute ' + I.labelOf(it.kind).toLowerCase() + ': rows move under Suggestions, no beacons, no toasts (remembered)'; bell.dataset.act = 'mute'; row.appendChild(bell); }
    const why = (!opts.progress && it.why) ? el('div', 'why', it.why) : null; if (why) { why.title = it.why; row.appendChild(why); }   // gator pass: the one-line "why it matters" as a full-width second grid row
    row.addEventListener('click', function (ev) { if (ev && ev.target && ev.target !== row && ev.target !== col && ev.target !== ic && ev.target !== age && ev.target !== why) return; const st = stateOf(); if (st) locateIssue(st, issuesApi().byId(st, it.id) || it); });
    return { el: row, age: age, id: it.id };
  }
  /** U2: the Alerts popover lists up to six lead rows (the list scrolls inside the popover; "+N more · I cycles" says the rest) */
  const TRAY_MAX = 6;
  function trayRowsFit(withWhy) { void withWhy; return TRAY_MAX; }
  function hiddenLine(hidden) {
    const e = E['issues-hidden']; if (!e) return;
    if (!hidden.length) { show(e, false); return; }
    let sn = 0, dm = 0; for (const it of hidden) { if (it.hidden === 'snoozed') sn++; else dm++; }
    const parts = []; if (sn) parts.push(sn + ' snoozed'); if (dm) parts.push(dm + ' dismissed');
    setText(e, parts.join(' · ') + ' · show'); show(e, true);
  }
  /** U2: the Alerts badge on its icon: the open count in error, a success dot when all clear; the rows below are built whether or not the popover is open (cheap: keyed) */
  /** quick wins (S8): the bell is red when any open issue is urgent (severity 3) or five or more are open */
  M.ALERT_RED_COUNT = 5;
  M.alertsRed = function (main) { const l = main || []; if (l.length >= M.ALERT_RED_COUNT) return true; for (const it of l) if (it && fin(it.severity, 0) >= 3) return true; return false; };
  function refreshAlertsBadge(main, prog) {
    const b = E['alerts-badge']; if (!b) return;
    const n = main.length, red = M.alertsRed(main); const k = n + '|' + (prog.length ? 'p' : '') + (red ? 'r' : '');
    if (b.dataset.k === k) return; b.dataset.k = k;
    setText(b, n ? String(n) : ''); cls(b, 'dot', !n); show(b, true); cls(E['btn-alerts'], 'alarm', red);   // quick wins (S8): the bell turns red when a lot needs fixing
    E['btn-alerts'].title = n ? 'Alerts: ' + n + (n === 1 ? ' issue' : ' issues') + ' (I cycles)' : (prog.length ? 'Alerts: no open issues, ' + prog.length + ' in progress' : 'Alerts: all clear');
  }
  function updateIssues(s) {
    if (!dom() || !E['issues-tray']) return;
    const I = issuesApi(); if (!I) return;
    if (clock - tray.at < 250) return; tray.at = clock;
    if (titleOn) { show(E['issues-tray'], false); tray.key = ''; return; }
    const list = I.list(s), main = I.main(s), sugg = I.suggestions(s), prog = I.inProgress(s), hidden = I.hiddenList(s), sel = I.selectedId();
    refreshAlertsBadge(main, prog);
    const fit = trayRowsFit(main.some(function (it) { return !!it.why; }));
    if (list.length === 0) {
      if (tray.hadIssues) { tray.hadIssues = false; tray.clearAt = clock; }
      const showClear = clock - tray.clearAt < 3000 || hidden.length > 0;
      show(E['issues-tray'], showClear);
      const k = 'clear|' + hidden.length;
      if (tray.key !== k) { tray.key = k; setText(E['issues-count'], 'All clear'); setText(E['issues-sub'], sugg.length ? sugg.length + (sugg.length === 1 ? ' suggestion' : ' suggestions') : 'Nothing needs you right now'); cls(E['issues-head'], 'clear', true); clear(E['issues-list']); clear(E['issues-progress-list']); show(E['issues-progress'], false); clear(E['issues-suggest-list']); show(E['issues-suggest'], false); tray.rows = []; show(E['issues-more'], false); show(E['issues-clear'], false); hiddenLine(hidden); }
      return;
    }
    tray.hadIssues = true; show(E['issues-tray'], true);
    const groups = I.groups(s), sgroups = I.suggestionGroups(s), res = I.resolvable(s);
    // the plan: one lead row per kind (count badge) + the siblings when the group is unfolded; the row budget is shared with the In progress section and the open Suggestions group
    const plan = []; for (const g of groups) { const open = !!tray.open[g.kind]; plan.push({ it: g.rows[0], lead: true, count: g.rows.length, expanded: open, muted: g.muted }); if (open) for (let k = 1; k < g.rows.length; k++) plan.push({ it: g.rows[k], sub: true }); }
    const splan = []; for (const g of sgroups) { const open = !!tray.sopen[g.kind]; splan.push({ it: g.rows[0], lead: true, count: g.rows.length, expanded: open, muted: g.muted, suggest: true }); if (open) for (let k = 1; k < g.rows.length; k++) splan.push({ it: g.rows[k], sub: true, suggest: true }); }
    const progFit = prog.length ? Math.max(1, Math.min(prog.length, Math.floor(fit / 3))) : 0;
    const shown = Math.min(Math.max(0, fit - progFit), plan.length), pShown = progFit;
    const sShown = !tray.suggestOpen ? 0 : Math.min(splan.length, Math.max(1, fit - shown - pShown));
    const key = [main.length, sugg.length, prog.length, hidden.length, shown, pShown, sShown, tray.suggestOpen ? 'S' : '', sel || '', res.rows.length, res.total, plan.slice(0, shown).map(function (p) { return p.it.id + p.it.title + p.it.severity + (p.count || 0) + (p.expanded ? 'o' : '') + (p.muted ? 'm' : ''); }).join(';'), prog.slice(0, pShown).map(function (it) { return it.id + it.progress.text; }).join(';'), splan.slice(0, sShown).map(function (p) { return p.it.id + p.it.title + (p.count || 0) + (p.expanded ? 'o' : '') + (p.muted ? 'm' : ''); }).join(';')].join('|');
    if (key !== tray.key) {
      tray.key = key; tray.ageAt = clock;
      const none = main.length === 0;
      setText(E['issues-count'], none ? (prog.length ? 'No open issues' : 'All clear') : 'Alerts · ' + main.length + (main.length === 1 ? ' issue' : ' issues'));
      const w3 = main.filter(function (it) { return it.severity >= 3; }).length; const subs = []; if (w3) subs.push(w3 + ' urgent'); if (prog.length) subs.push(prog.length + ' in progress'); if (none && sugg.length) subs.push(sugg.length + (sugg.length === 1 ? ' suggestion' : ' suggestions')); if (!subs.length) subs.push('I cycles the issues');
      setText(E['issues-sub'], subs.join(' · '));
      show(E['issues-clear'], res.rows.length > 0); setText(E['issues-clear'], 'Clear ' + res.rows.length + (res.total > 0 ? ' · ' + money(res.total) : ''));
      E['issues-clear'].title = res.rows.length + ' one-click fix' + (res.rows.length === 1 ? '' : 'es') + ' (repairs within cash, gravel ties; suggestions and muted kinds are never counted): ' + (res.total > 0 ? money(res.total) + ' total, confirm first' : 'free');
      cls(E['issues-head'], 'clear', none);
      clear(E['issues-list']); tray.rows = [];
      for (let k = 0; k < shown; k++) { const p = plan[k]; const r = issueRow(s, p.it, p.it.id === sel, p); E['issues-list'].appendChild(r.el); tray.rows.push(r); }
      clear(E['issues-progress-list']); for (let k = 0; k < pShown; k++) { const r = issueRow(s, prog[k], prog[k].id === sel, { progress: true }); E['issues-progress-list'].appendChild(r.el); tray.rows.push(r); }
      show(E['issues-progress'], pShown > 0);
      const rest = (plan.length - shown) + (prog.length - pShown); setText(E['issues-more'], rest > 0 ? '+' + rest + ' more · I cycles through all' : ''); show(E['issues-more'], rest > 0);
      // the Suggestions group: a one-line header (count, caret), the rows only while unfolded
      clear(E['issues-suggest-list']); show(E['issues-suggest'], sugg.length > 0);
      if (sugg.length) { setText(E['issues-suggest-head'], 'Suggestions · ' + sugg.length + (sShown < splan.length && tray.suggestOpen ? ' (' + sShown + ' shown)' : '')); cls(E['issues-suggest'], 'open', tray.suggestOpen && sShown > 0); for (let k = 0; k < sShown; k++) { const p = splan[k]; const r = issueRow(s, p.it, p.it.id === sel, p); r.el.classList.add('suggest'); E['issues-suggest-list'].appendChild(r.el); tray.rows.push(r); } }
      hiddenLine(hidden);
    } else if (clock - tray.ageAt >= 1000) {
      tray.ageAt = clock; for (const r of tray.rows) { const it = I.byId(s, r.id); if (it) setText(r.age, ' · ' + I.ageText(s, it)); }
    }
  }
  M.issues = { locate: function (s, idOrIt) { const I = issuesApi(); const it = typeof idOrIt === 'string' ? (I && I.byId(s || stateOf(), idOrIt)) : idOrIt; return locateIssue(s || stateOf(), it); }, fix: function (s, idOrIt) { const I = issuesApi(); const it = typeof idOrIt === 'string' ? (I && I.byId(s || stateOf(), idOrIt)) : idOrIt; return fixIssue(s || stateOf(), it); }, cycle: function (s, dir) { return cycleIssue(s || stateOf(), dir); }, spotlight: function (on) { if (on !== undefined) { spotToggled = !!on; applySpotlight(); } return spotToggled; }, clear: clearIssueUi, rowsFit: trayRowsFit, kindsOf: locateKindsOf, held: function () { return heldI; } };
  Object.assign(M.issues, {   // issues v2: snooze / dismiss / Clear all / the armed ghost
    snooze: function (s, id, days) { const I = issuesApi(); const r = !!(I && I.snooze(s || stateOf(), id, days)); tray.key = ''; return r; },
    dismiss: function (s, id) { const I = issuesApi(); const r = !!(I && I.dismiss(s || stateOf(), id)); tray.key = ''; return r; },
    restoreAll: function () { const I = issuesApi(); const n = I ? I.restoreAll() : 0; tray.key = ''; return n; },
    clearAll: function (s, confirmed) { return clearAllResolvable(s || stateOf(), !!confirmed); },
    arm: function (s, idOrIt) { const I = issuesApi(); const st = s || stateOf(); const it = typeof idOrIt === 'string' ? (I && I.byId(st, idOrIt)) : idOrIt; return (it && it.action && it.action.arm) ? armTool(st, it, it.action) : { ok: false, reason: 'Not an arm action' }; },
    lastArm: function () { return lastArm; }, pin: function () { return ghostPin; }, toggleGroup: function (kind) { tray.open[kind] = !tray.open[kind]; tray.key = ''; }, groupOpen: function (kind) { return !!tray.open[kind]; },
    // calm alerts pass
    mute: function (kind, on) { return M.muteIssueKind(kind, on); }, muted: function (kind) { const I = issuesApi(); return !!(I && I.muted(stateOf(), kind)); },
    alertMode: function () { return alertModeOf(); }, setAlertMode: function (mode) { return M.setAlertMode(mode); },
    toggleSuggestions: function (on) { tray.suggestOpen = on === undefined ? !tray.suggestOpen : !!on; tray.key = ''; return tray.suggestOpen; }, suggestionsOpen: function () { return !!tray.suggestOpen; }
  });
  tray.sopen = {}; tray.suggestOpen = false;

  // ---------------------------------------------------------------------------
  // Notifications, hints
  // ---------------------------------------------------------------------------
  function mapAction(s, a) {
    if (!a) return null;
    if (typeof a.fn === 'function') return a;
    const out = { label: a.label || 'Do it' };
    if (a.fn === 'buildPath' && Array.isArray(a.tiles)) out.fn = function (st) { const r = call('buildings', 'placeRun', st, 'path', a.tiles, {}); if (r && !r.placed && r.skipped && r.skipped[0]) M.notify(st, { kind: 'info', text: r.skipped[0].reason || 'Path not laid', ttl: 4000 }); };
    else if (Number.isFinite(a.overlay)) out.fn = function (st) { M.setOverlay(st, a.overlay); };
    else if (a.event) out.fn = function () { emit(a.event, a.payload || {}); };
    else if (a.panel) out.fn = function () { M.openPanel(a.panel); };
    else if (a.card) out.fn = function (st) { M.card(st, a.card, a.payload || {}); };   // unstick pass: "What is this?" on the Board's snackbars
    else return null;
    return out;
  }
  function showMe(s, sm) {
    if (sm == null) return;
    let tx, ty, tiles = null;
    if (typeof sm === 'number') { if (sm < 0 || sm >= N) return; tx = sm % W; ty = (sm / W) | 0; tiles = [sm]; }
    else { tx = fin(sm.tx, -1); ty = fin(sm.ty, -1); tiles = Array.isArray(sm.tiles) ? sm.tiles : null; if (tx < 0 && tiles && tiles.length) { tx = tiles[0] % W; ty = (tiles[0] / W) | 0; } }
    if (tx < 0) return;
    call('render', 'panToTile', tx, ty); if (tiles && tiles.length) call('render', 'flashTiles', tiles, fin(P.progress && P.progress.showMeFlashMs, 1200));
  }
  /** notify(state, {text, kind, action?, showMe?, ttl?, onClose?, stamp?}) — U2: a snackbar in the bottom-centre lane; two show at a time (newest at the bottom), the rest queue in order; onClose exactly once */
  M.notify = function (state, spec) {
    try {
      const s = state || stateOf(); if (!spec || !spec.text) return;
      const kind = spec.kind || 'info';
      const act = mapAction(s, spec.action);
      let onClose = spec.onClose; if (onClose === 'restoreWarning') onClose = function () { call('progress', 'warningClosed', s); }; if (typeof onClose !== 'function') onClose = null;
      // calm alerts pass: an issue toast (one that names issue kinds) passes the registry's gate: never under Alerts Off / Quiet, never for a
      // severity-1 kind or a muted kind, once per kind per week. A confirm line (the player's own click) always shows. A gated toast with an
      // onClose (the speed-dropping first warning) still runs it, so nothing stays paused.
      if (!spec.confirm && !spec.milestone && issuesApi()) {
        const lk0 = locateKindsOf(spec);
        if (lk0 && lk0.length && !issuesApi().toastGate(s, typeof spec.locate === 'string' ? spec.locate : lk0)) { if (onClose) { try { onClose('gated'); } catch (e) { uerr('notif:gated', e); } } return; }
      }
      pushSnack(s, { spec: spec, kind: kind, el: null, born: clock, bornTick: tickOf(s), ttl: fin(spec.ttl, L.notifMs), closed: false, onClose: onClose, act: act, news: false, subject: -1 });
      const payload = { text: spec.text, kind: kind }; if (act) payload.action = { label: act.label }; if (spec.showMe != null) payload.showMe = spec.showMe; if (spec.ttl != null) payload.ttl = spec.ttl;
      emit('ui:notify', payload);
    } catch (e) { uerr('notify', e); }
  };
  /** the snackbar's DOM (built when it takes a slot, not when it is queued): message · why · action · Show me · Locate · Log (news) · ✕, all direct children (tests read them) */
  function snackEl(n) {
    const spec = n.spec; const d = el('div', 'snackbar notif' + (spec.stamp === 'paw' || spec.milestone ? ' paw' : '') + (n.news ? ' news' : '')); d.dataset.kind = n.kind;
    const msg = el('span', 'notif-text', spec.text); d.appendChild(msg);
    if (n.news && n.subject >= 0) { msg.classList.add('link'); msg.title = 'Pan there'; msg.addEventListener('click', function () { const p = tileOf(n.subject); call('render', 'panToTile', p.tx, p.ty); }); }
    if (spec.why) d.appendChild(el('span', 'notif-why', spec.why));   // gator pass: the one-line "why it matters"
    if (n.act) { const b = btn(null, n.act.label || 'Do it', 'notif-action small', function () { try { n.act.fn(stateOf()); } catch (e) { uerr('notif:action', e); } closeNotif(n, 'action'); }); d.appendChild(b); }
    if (spec.showMe != null) { const b = btn(null, 'Show me', 'notif-action small', function () { showMe(stateOf(), spec.showMe); }); d.appendChild(b); }
    const lk = n.news ? null : locateKindsOf(spec); const s = stateOf();
    if (lk && lk.length && issuesApi() && s && issuesApi().ofKinds(s, lk).length) { const b = btn(null, 'Locate', 'notif-action small locate', function () { const st = stateOf(); const it = issueFirstOf(st, lk); if (it) locateIssue(st, it); else M.notify(st, { kind: 'info', text: 'Already resolved', ttl: 2500 }); closeNotif(n, 'action'); }); d.appendChild(b); }   // issue spotlight pass
    if (n.news) { const b = btn(null, 'Log', 'notif-action small', function () { M.openPanel('log'); }); b.title = 'Every news line (the Log)'; d.appendChild(b); }
    const x = btn(null, null, 'notif-close icon', function () { closeNotif(n, 'close'); }); x.title = 'Dismiss'; x.appendChild(icon('close')); d.appendChild(x);
    const lead = icon(spec.milestone ? 'star' : spec.stamp === 'paw' ? 'pets' : (SNACK_ICON[n.kind] || 'info'), 's20 kind'); d.appendChild(lead);   // U5: the kind's icon (CSS order puts it first; the text stays children[0] for the tests)
    return d;
  }
  /** a snack takes one of the two slots at once; when both are taken a news line waits in order (the queue holds six; older waiting lines are dropped with
   *  onClose('replaced')), while a notification never waits (it answers a click or an event): the oldest visible news line, else the oldest notification, makes room */
  function pushSnack(s, n) {
    if (notifs.length < L.notifMax) { openSnack(s, n); return; }
    if (n.news) { snackQueue.push(n); while (snackQueue.length > L.notifQueueMax) closeNotif(snackQueue[0], 'replaced'); return; }
    let victim = null; for (const v of notifs) if (v.news) { victim = v; break; }
    closeNotif(victim || notifs[0], 'replaced'); openSnack(s, n);
  }
  function openSnack(s, n) { n.born = clock; n.bornTick = tickOf(s); if (dom()) { n.el = snackEl(n); E.notifications.appendChild(n.el); } notifs.push(n); }
  function closeNotif(n, why) {
    if (!n || n.closed) return; n.closed = true;
    let k = notifs.indexOf(n); if (k >= 0) notifs.splice(k, 1); else { k = snackQueue.indexOf(n); if (k >= 0) snackQueue.splice(k, 1); }
    if (n.el && n.el.parentNode) n.el.parentNode.removeChild(n.el);
    if (n.onClose) { try { n.onClose(why); } catch (e) { uerr('notif:onClose', e); } }
  }
  function updateNotifs(s) {
    for (let k = notifs.length - 1; k >= 0; k--) { const n = notifs[k]; if (clock - n.born > n.ttl || (BSU.headlessMode && tickOf(s) - n.bornTick > L.notifTicks)) closeNotif(n, 'ttl'); }
    while (notifs.length < L.notifMax && snackQueue.length) openSnack(s, snackQueue.shift());
    if (E['notif-dismiss']) show(E['notif-dismiss'], notifs.length + snackQueue.length >= 3);   // gator pass: 'Dismiss all' once three are stacked / waiting (Esc does the same)
  }
  /** U2: a new line of state.ticker (progress / sports / land post them) becomes a news snackbar: 6 s, a Log button, a click pans to its subject */
  function updateNews(s) {
    const lines = s.ticker || [];
    if (tk.lastLen !== lines.length) { tk.lastLen = lines.length; if (tk.seen > lines.length) tk.seen = Math.max(0, lines.length - 1); if (lines.length - tk.seen > 3) tk.seen = lines.length - 3; }
    while (tk.seen < lines.length) { const l = lines[tk.seen++]; if (!l || !l.text) continue; pushSnack(s, { spec: { text: l.text }, kind: l.kind || 'info', el: null, born: clock, bornTick: tickOf(s), ttl: L.notifMs, closed: false, onClose: null, act: null, news: true, subject: Number.isFinite(l.subject) ? l.subject : -1 }); }
  }
  /** tests: the visible snackbars and the queue ({visible: [{text, kind, news}], queued: [...]}) */
  M._snacks = function () { const one = function (n) { return { text: n.spec.text, kind: n.kind, news: !!n.news }; }; return { visible: notifs.map(one), queued: snackQueue.map(one) }; };
  /** one-time hint (state.progress.hints[id] via progress.markHint); text may be omitted for known ids */
  M.hint = function (state, id, text, opts) {
    try {
      const s = state || stateOf(); if (!s || !id) return;
      if (text && typeof text === 'object' && !opts) { opts = text; text = null; }
      const hints = (s.progress && s.progress.hints) || {}; if (hints[id]) return;
      if (has('progress', 'markHint')) call('progress', 'markHint', s, id); else if (s.progress && s.progress.hints) s.progress.hints[id] = true;
      let t = text || HINT_TEXT[id] || String(id); if (id === 'saveUnavailable' && opts && opts.slot) t = HINT_TEXT.saveUnavailable;
      let act = null; if (opts && opts.action) act = typeof opts.action === 'string' ? mapAction(s, { fn: opts.action, tiles: opts.tiles, label: opts.action === 'buildPath' ? 'Build it' : 'Do it' }) : mapAction(s, opts.action);
      if (opts && opts.action === 'buildPath' && Array.isArray(opts.tiles)) t += ' · ' + money(opts.tiles.length * ((rowOf('path') || {}).cost || 2000));
      hint = { until: clock + L.hintMs, untilTick: tickOf(s) + L.hintTicks, action: act, text: t };
      if (dom()) { setText(E['hint-text'], t); show(E['btn-hint-action'], !!act); if (act) setText(E['btn-hint-action'], act.label || 'Do it'); show(E.hint, true); }
    } catch (e) { uerr('hint', e); }
  };
  function hideHint() { hint = null; if (dom()) show(E.hint, false); }
  function updateHint(s) { if (hint && (clock > hint.until || (BSU.headlessMode && tickOf(s) > hint.untilTick))) hideHint(); }

  // ---------------------------------------------------------------------------
  // Decision toast (GDD §6.2, §8; D43): one open at a time, tick-based countdown, decision:closed exactly once
  // ---------------------------------------------------------------------------
  M.decision = function (state, spec) {
    try { const s = state || stateOf(); if (!s || !spec || !spec.id) return; if (toast) { if (toast.id !== spec.id && !toastQueue.some(function (q) { return q.id === spec.id; })) toastQueue.push(spec); return; } openToast(s, spec); } catch (e) { uerr('decision', e); }
  };
  function openToast(s, spec) {
    const ticks = Math.max(1, fin(spec.ticks, L.toastTicks)); const t0 = tickOf(s);
    let gd = gameDecs[spec.id] || null;
    if (!gd && (spec.id === 'halftime' || spec.id === 'fourthDown' || spec.id === 'twoPoint')) {   // a toast re-issued after a load: game:decision is not re-emitted, the engine's live view still holds the options
      const lv = call('sports', 'live', s), d = lv && lv.decision;
      if (d && d.id === spec.id && Array.isArray(d.options)) gd = { id: d.id, kind: d.kind, options: d.options, def: d.def };
    }
    const options = spec.options || (gd && gd.options) || null;
    toast = { id: spec.id, text: spec.text || '', ticks: ticks, startTick: t0, untilTick: Number.isFinite(spec.untilTick) && spec.untilTick > t0 ? spec.untilTick : t0 + ticks, onAnswer: typeof spec.onAnswer === 'function' ? spec.onAnswer : null, resolved: false,
      game: !!gd, options: Array.isArray(options) && options.length ? options.slice(0, 9) : null, def: (gd && gd.def) || spec.def || null, kind: (gd && gd.kind) || spec.kind || null, secs: -1 };
    if (toast.options) toast.secs = Math.max(0, Math.ceil((toast.untilTick - t0) / L.autoCardTicksPerSec));
    if (toast.options && toast.kind === 'fourthDown' && toast.text.indexOf(' · ') > 0) toast.text = toast.text.slice(0, toast.text.indexOf(' · '));   // the buttons carry the Go / FG / Punt odds the engine text repeats
    if (dom()) {
      setText(E['dt-text'], toast.text); setText(E['btn-dt-yes'], spec.yes || 'Yes'); E['btn-dt-yes'].appendChild(el('span', 'key', 'Y')); setText(E['btn-dt-no'], spec.no || 'No'); E['btn-dt-no'].appendChild(el('span', 'key', 'N')); E['dt-fill'].style.width = '100%';
      renderToastOptions();
      show(E['decision-toast'], true);
    }
    emit('decision:open', { id: toast.id });
  }
  /** football pass D: the option buttons of an engine decision ("1 Go for it · 54% · best", "2 Punt · 49% · -5"): win probability as the engine supplies it, delta against the best option */
  function renderToastOptions() {
    const t = toast; const box = E['dt-options']; if (!t || !box) return;
    clear(box);
    const on = !!t.options; show(box, on); show(E['dt-actions'], !on); cls(E['decision-toast'], 'dt-opts', on);
    if (!on) { show(E['dt-foot'], false); return; }
    let best = -1, bp = -1; t.options.forEach(function (o, i) { const p = fin(o.p, -1); if (p > bp) { bp = p; best = i; } });
    t.options.forEach(function (o, i) {
      const p = fin(o.p, NaN); const d = Number.isFinite(p) && bp >= 0 ? Math.round(p * 100) - Math.round(bp * 100) : null;
      const b = btn('btn-dt-opt-' + i, String(o.label || o.key), (i === best ? 'primary' : '') + (o.key === t.def ? ' def' : ''), function () { if (toast && toast.id === t.id) answerToast(t.id, o.key); });
      b.dataset.key = String(o.key); b.appendChild(el('span', 'key', String(i + 1)));
      if (Number.isFinite(p)) { b.appendChild(el('span', 'dt-p', Math.round(p * 100) + '%')); if (d !== null) b.appendChild(el('span', 'dt-d' + (d < 0 ? ' down' : ' up'), d === 0 ? (i === best ? 'best' : '=') : String(d))); }
      box.appendChild(b);
    });
    show(E['dt-foot'], true); toastFoot();
  }
  function toastFoot() {
    const t = toast; if (!t || !t.options || !E['dt-foot']) return;
    const defOpt = t.options.filter(function (o) { return o.key === t.def; })[0];
    setText(E['dt-foot'], 'Win probability per option (change vs the best) · keys 1-' + t.options.length + ' or Y / N' + (defOpt ? ' · default: ' + defOpt.label : '') + (t.secs >= 0 ? ' · ' + t.secs + 's' : ''));
  }
  /** a toast answer: engine decisions go through sports.decide (the halftime / 4th-down / two-point hook); anything else (storm, play-through) closes by id */
  function answerToast(id, choice) {
    const t = toast; if (!t || t.id !== id) return;
    if (t.game) { const s = stateOf(); const r = s ? call('sports', 'decide', s, choice) : null; if (r && r.ok) { if (toast && toast.id === id) M.answerDecision(id, 'default'); return; } }
    M.answerDecision(id, choice);
  }
  /** idempotent: resolves the open toast with 'yes'|'no'|'default' — emits decision:closed once */
  M.answerDecision = function (id, answer) {
    try {
      if (!toast || toast.id !== id || toast.resolved) return;
      const t = toast; t.resolved = true; toast = null; delete gameDecs[id];
      if (dom()) { show(E['decision-toast'], false); cls(E['decision-toast'], 'dt-opts', false); show(E['dt-options'], false); show(E['dt-foot'], false); show(E['dt-actions'], true); }
      emit('decision:closed', { id: id, answer: answer || 'default' });
      if (t.onAnswer) { try { t.onAnswer(answer || 'default'); } catch (e) { uerr('toast:onAnswer', e); } }
      if (toastQueue.length) { const next = toastQueue.shift(); const s = stateOf(); if (s) openToast(s, next); }
    } catch (e) { uerr('answerDecision', e); }
  };
  function updateToast(s) {
    if (!toast) return;
    const tick = tickOf(s);
    if (tick >= toast.untilTick) { M.answerDecision(toast.id, 'default'); return; }
    if (dom()) {
      const frac = clamp((toast.untilTick - tick) / Math.max(1, toast.untilTick - toast.startTick), 0, 1); const w = Math.round(frac * 100) + '%'; if (E['dt-fill'].style.width !== w) E['dt-fill'].style.width = w;
      if (toast.options) { const secs = Math.max(0, Math.ceil((toast.untilTick - tick) / L.autoCardTicksPerSec)); if (secs !== toast.secs) { toast.secs = secs; toastFoot(); } }   // the footer's countdown ticks once a second; the buttons are built once (a re-render would eat a half-finished click)
    }
  }

  // ---------------------------------------------------------------------------
  // Cards (D45): card(state, idOrSpec, payload) — queued, one at a time
  // ---------------------------------------------------------------------------
  M.card = function (state, idOrSpec, payload) {
    try {
      const s = state || stateOf(); let spec;
      if (typeof idOrSpec === 'string') {
        const b = M.cards[idOrSpec];
        if (typeof b !== 'function') { uerr('card', new Error('unknown card ' + idOrSpec)); return; }
        spec = b(s, payload || {}); if (!spec) return; if (!spec.id) spec.id = idOrSpec;
      } else spec = idOrSpec;
      if (!spec || typeof spec !== 'object') return;
      if (spec.side === 'voice') { showVoice(s, spec); return; }
      // a modal card must not cover a set piece (the Board's proposal over the Mardi Gras parade): hold it until setpiece:end
      if (s && s.setPiece && !spec.duringSetPiece) { if (!cardQueue.some(function (q) { return q.id === spec.id; }) || spec.allowDuplicate) cardQueue.push(spec); return; }
      if (card) { if (card.spec.id !== spec.id || spec.allowDuplicate) cardQueue.push(spec); return; }
      openCard(s, spec);
    } catch (e) { uerr('card', e); }
  };
  function openCard(s, spec) {
    card = { spec: spec, el: null, born: clock, bornTick: tickOf(s) };
    if (!dom()) return;
    const c = el('div', 'card'); c.id = 'card-' + String(spec.id).replace(/[^A-Za-z0-9_-]/g, '');
    if (spec.kicker) c.appendChild(el('div', 'card-kicker', spec.kicker));
    c.appendChild(el('div', 'card-title', spec.title || ''));
    if (typeof spec.canvas === 'function') { const cv = el('canvas', 'card-canvas'); cv.width = fin(spec.canvasW, 320); cv.height = fin(spec.canvasH, 120); c.appendChild(cv); try { spec.canvas(cv.getContext('2d'), cv); } catch (e) { uerr('card:canvas', e); } }
    const body = el('div', 'card-body'); if (isEl(spec.body)) body.appendChild(spec.body); else if (Array.isArray(spec.body)) spec.body.forEach(function (line) { body.appendChild(el('p', null, String(line))); }); else setText(body, spec.body || ''); c.appendChild(body);
    const acts = el('div', 'card-actions'); const list = Array.isArray(spec.actions) ? spec.actions : [];
    list.forEach(function (a, k) { const b = btn(null, a.label || 'OK', (a.primary || (list.length === 1 && k === 0 && a.primary !== false) ? 'primary' : '') + (a.danger ? ' danger' : ''), function () { runCardAction(a); }); acts.appendChild(b); });
    if (!list.length && !spec.modal) acts.appendChild(btn(null, spec.closeLabel || 'Continue', 'primary', function () { M.closeCard(); }));
    c.appendChild(acts);
    if (spec.clickToClose) c.addEventListener('click', function () { M.closeCard(); });
    clear(E.cards); E.cards.appendChild(c); show(E.cards, true); card.el = c; dialogFocus(c);
  }
  /** the open dialog card's id (the queue is not counted), or null; U3 */
  M.cardOpen = function () { return card ? card.spec.id : null; };
  /** the student-voice dialog is on screen (U3) */
  M.voiceOpen = function () { return voiceOpen(); };
  function runCardAction(a) { const s = stateOf(); let keep = false; try { if (typeof a.fn === 'function') keep = a.fn(s) === true || a.keep === true; } catch (e) { uerr('card:action', e); } if (!keep) M.closeCard(); }
  function cardPrimary(s) { if (!card) return; const list = Array.isArray(card.spec.actions) ? card.spec.actions : []; const a = list.find(function (x) { return x.primary; }) || list[0]; if (a) runCardAction(a); else if (!card.spec.modal) M.closeCard(); }
  /** close the current card (or a queued one by id) */
  M.closeCard = function (id) {
    try {
      if (id && card && card.spec.id !== id) { for (let k = cardQueue.length - 1; k >= 0; k--) if (cardQueue[k].id === id) cardQueue.splice(k, 1); return; }
      if (!card) return;
      const c = card; card = null;
      if (dom()) { clear(E.cards); show(E.cards, false); }
      if (typeof c.spec.onClose === 'function') { try { c.spec.onClose(stateOf()); } catch (e) { uerr('card:onClose', e); } }
      if (cardQueue.length) { const s = stateOf(); if (s) openCard(s, cardQueue.shift()); }
      if (dom() && !card) dialogRestore();
    } catch (e) { uerr('closeCard', e); }
  };
  function updateCards(s) {
    if (!card) return;
    const ms = fin(card.spec.autoMs, 0);
    if (ms > 0 && (clock - card.born >= ms || tickOf(s) - card.bornTick >= Math.ceil(ms / 100))) M.closeCard();
  }
  function showVoice(s, spec) {
    if (!dom()) return;
    setText(E['voice-student'], (spec.student || '') + (spec.major ? ' · ' + spec.major : '')); setText(E['voice-text'], spec.text || ''); setText(E['voice-payoff'], spec.payoff || '');
    E['voice-card'].dataset.voice = spec.voiceId || ''; show(E['voice-card'], true); dialogFocus(E['voice-dialog']);
  }
  function answerVoice(accept) { const s = stateOf(); const id = E['voice-card'] && E['voice-card'].dataset.voice; if (s && id) call('progress', 'answerVoice', s, id, !!accept); if (dom()) { show(E['voice-card'], false); dialogRestore(); } }
  function voiceOpen() { return !!(dom() && E['voice-card'] && !E['voice-card'].classList.contains('hidden')); }
  /** U3 dialogs: focus moves into the dialog when it opens (the dialog itself, tabindex -1: Enter / Esc stay with the key handler) and back to what had it when the last one closes */
  function dialogFocus(elm) {
    try {
      if (!dlg.prev && typeof document !== 'undefined') { const a = document.activeElement; if (a && a !== document.body && typeof a.focus === 'function' && !(E.cards && E.cards.contains(a)) && !(E['voice-card'] && E['voice-card'].contains(a))) dlg.prev = a; }
      elm.tabIndex = -1; elm.setAttribute('role', 'dialog'); elm.setAttribute('aria-modal', 'true'); elm.focus();
    } catch (e) { /* stub */ }
  }
  function dialogRestore() {
    if (card || voiceOpen()) return;
    const p = dlg.prev; dlg.prev = null;
    try { if (p && p.isConnected !== false && typeof p.focus === 'function') p.focus(); else if (E.world && typeof E.world.focus === 'function') E.world.focus(); } catch (e) { /* stub */ }
  }
  /** Esc on a card: its dismiss action (`dismiss: true`: Later, Not now, Decline all, Back), else just closing it */
  function cardDismiss(s) { if (!card) return; const list = Array.isArray(card.spec.actions) ? card.spec.actions : []; const a = list.find(function (x) { return x && x.dismiss === true; }); if (a) runCardAction(a); else M.closeCard(); void s; }
  function registerBuiltins() {
    const reg = function (id, fn) { if (!M.cards[id]) M.registerCard(id, fn); };
    reg('charter', function (s, p) {
      const txt = (BSU.data && BSU.data.tutorial && BSU.data.tutorial[1] && BSU.data.tutorial[1].card) || '$4,000,000, one ridge, and a swamp. Build a university. Geaux.';
      return { id: 'charter', kicker: 'The charter', title: 'BAYOU STATE', body: txt, actions: [{ label: 'Geaux', primary: true }], autoMs: fin(p && p.autoMs, fin(PT.charterCardMs, 3000)), clickToClose: true, onClose: function (st) { call('progress', 'advanceTutorial', st, 2); } };
    });
    reg('firstTie', function (s, p) {   // paths pass: the first auto-tie, once per browser (settings.tieCardSeen)
      p = p || {}; const n = fin(p.n, 0), water = fin(p.water, 0), land = n - water;
      const what = land > 0 && water > 0 ? (land + (land === 1 ? ' tile' : ' tiles') + ' of gravel and ' + water + ' of boardwalk') : water > 0 ? (water + (water === 1 ? ' tile' : ' tiles') + ' of boardwalk') : (n + (n === 1 ? ' tile' : ' tiles') + ' of gravel');
      return { id: 'firstTie', kicker: p.snap ? 'Snapped on' : 'Tied in', title: 'Tied in: ' + what + ', ' + money(p.cost), body: "Paths that reach Founders' Hall are what make a building work. Build near the campus network and we lay the last few tiles for you (planks over water). Hold Alt to skip the tie; hold N to see the network.", actions: [{ label: 'Got it', primary: true }] };
    });
    reg('landFirst', function (s, p) {   // L2: the first section bought, once per save (state.charter.cardSeen)
      p = p || {}; const c = p.counts || {};
      return { id: 'landFirst', kicker: 'Land Office', title: 'Section ' + fin(p.id, 0) + ' is yours · ' + money(p.cost != null ? p.cost : p.price), body: 'The state sells land in 16 × 16 sections next to your charter: dry ground costs more, swamp is cheap (this one: ' + fin(c.dry, 0) + ' dry, ' + fin(c.high, 0) + ' high, ' + fin(c.marsh, 0) + ' marsh). Build on it like any other land. The Dredge & Fill tool (Swamp tab) turns marsh inside your charter into dry ground.', actions: [{ label: 'Open the Land Office', fn: function () { M.openPanel('land'); } }, { label: 'Got it', primary: true }] };
    });
    reg('obj8', function (s, p) { return { id: 'obj8', kicker: 'Objective 8', title: 'Capped', body: (p && p.text) || ('Enrollment is capped at ' + fin(p && p.students, 0) + '. Beds, seats and dining set the ceiling.'), actions: [{ label: 'Show me the Budget', fn: function () { M.openPanel('budget'); } }, { label: 'OK', primary: true }] }; });
    reg('voice', function (s, p) { p = p || {}; return { id: 'voice', side: 'voice', voiceId: p.id, student: p.student, major: p.major, text: p.text, payoff: p.payoff }; });
    reg('board', function (s, p) {
      const cards = (p && Array.isArray(p.cards)) ? p.cards : []; const defs = (BSU.data && BSU.data.boardCards) || [];
      const body = el('div', 'board-list');
      const actions = [];
      cards.forEach(function (cid) { const d = defs.find(function (x) { return x.id === cid; }) || { id: cid, name: cid, text: '' }; const b = btn(null, '', 'board-card', function () { call('progress', 'answerBoard', stateOf(), cid); M.closeCard(); }); b.appendChild(el('div', 'board-name', d.name)); b.appendChild(el('div', 'board-text', d.text)); body.appendChild(b); });
      actions.push({ label: 'Decline all', dismiss: true, fn: function (st) { call('progress', 'answerBoard', st, null); } });
      return { id: 'board', kicker: 'Board of Regents', title: 'The Board has a proposal', body: body, actions: actions };
    });
    reg('recap', function (s, p) {
      p = p || {}; const lines = [];
      if (Array.isArray(p.lines)) lines.push.apply(lines, p.lines); else { for (const k in p) if (typeof p[k] === 'string' || typeof p[k] === 'number') lines.push(k.replace(/([A-Z])/g, ' $1').replace(/^./, function (c) { return c.toUpperCase(); }) + ': ' + (typeof p[k] === 'number' && Math.abs(p[k]) >= 1000 ? money(p[k]) : p[k])); }
      return { id: 'recap', kicker: "Founders' Day", title: p.title || ('Year ' + fin(p.year, fin(s && s.calendar && s.calendar.year, 1) - 1) + ' in review'), body: lines.length ? lines : ['Another year on the ridge.'], actions: [{ label: 'Postcard', fn: function (st) { postcard(st); return true; } }, { label: 'Onward', primary: true }] };
    });
    reg('versionMismatch', function (s, p) { p = p || {}; return { id: 'versionMismatch', kicker: 'Save', title: 'That save is from another version', body: 'Version ' + fin(p.version, 0) + ' cannot be loaded here. Start fresh with the same seed (' + fin(p.seed, 0) + ')?', actions: [{ label: 'Start fresh, same seed', primary: true, fn: function () { call('audio', 'unlock'); M.showTitle(false); call('session', 'newGame', { seed: fin(p.seed, 0) >>> 0 }); } }, { label: 'Back', dismiss: true }] }; });
    if (!panels.settings) M.registerPanel('settings', { build: buildSettingsPanel, refresh: refreshSettingsPanel, events: [] });
    if (!panels.howto) M.registerPanel('howto', { build: buildHowPanel, refresh: null, events: [] });
    if (!panels.about) M.registerPanel('about', { build: buildAboutPanel, refresh: null, events: [] });
    if (!panels.debug) M.registerPanel('debug', { build: buildDebugPanel, refresh: refreshDebugPanel, events: [] });
    if (!panels.log) M.registerPanel('log', { build: function (host) { host.appendChild(el('div', 'panel-title', 'Log')); host.appendChild(el('div', 'panel-status', 'The last ' + L.logMax + ' news lines · click one to pan there')); const list = el('div', 'log-list'); list.id = 'log-list'; host.appendChild(list); host._list = list; E['log-list'] = list; }, refresh: function (s, host) { rebuildLog(s, host._list); }, events: ['ui:ticker'] });   // U2: the ticker's history
    if (!panels.milestones) M.registerPanel('milestones', { build: function (host) { host.appendChild(el('div', 'panel-title', 'Milestones')); const list = el('div', 'ms-list'); host.appendChild(list); host._list = list; }, refresh: function (s, host) { const list = host._list; if (!list) return; clear(list); for (const r of (call('progress', 'nearestMilestones', s, 8) || [])) { const d = el('div', 'ms-row'); d.appendChild(el('span', 'ms-name', r.name)); const b = el('div', 'bar'); const f = el('div', 'fill'); f.style.width = Math.round(clamp(r.goal > 0 ? r.progress / r.goal : 0, 0, 1) * 100) + '%'; b.appendChild(f); d.appendChild(b); d.appendChild(el('span', 'ms-count', r.goal > 1 ? Math.round(r.progress) + ' / ' + r.goal : '')); list.appendChild(d); } }, events: ['milestone:earned'] });
  }

  // ---------------------------------------------------------------------------
  // Panels (one open at a time), overlay, speed, title, settings, breakdown
  // ---------------------------------------------------------------------------
  function panelHost(name) {
    const p = panels[name]; if (!p) return null;
    if (!p.el && dom()) { const host = el('div', 'panel hidden'); host.id = 'panel-' + name; E['sheet-body'].appendChild(host); p.el = host; E['panel-' + name] = host; }   // U3: the panel lives in the sheet body (the ✕ and the title are the sheet's head)
    return p.el;
  }
  const HEAD_BANDS = { budget: 'budget', season: 'season', storm: 'storm', land: 'land' };
  const PANEL_TITLES = { budget: 'Budget', season: 'Season', storm: 'Storm', land: 'Land Office', almanac: 'Almanac', milestones: 'Milestones', log: 'Log', settings: 'Settings', howto: 'How to play', about: 'About this build', debug: 'Debug' };
  /** U3: show the sheet in the state state.ui.panel names (null = the list): head title, back arrow, list vs panel host, the Menu icon's selected look, the FAB / pinned popovers stepping aside */
  function syncSheet() {
    if (!dom()) return;
    const s = stateOf(); const name = s && s.ui ? s.ui.panel : null; const on = sheet.open;
    show(E['menu-sheet'], on); cls(E['btn-menu'], 'selected', on); cls(E.app, 'sheet-open', on);   // U5: .sheet-open + .title-on = the title card dims and slides aside (CSS)
    cls(E['menu-sheet'], 'panel-state', on && !!name);
    { const hd = E['sheet-head'], k = name && HEAD_BANDS[name]; if (hd) { cls(hd, 'hd-band', on && !!k); for (const n in HEAD_BANDS) cls(hd, 'hd-' + HEAD_BANDS[n], on && k === HEAD_BANDS[n]); } }   // quick wins (S7a): Budget and Season gold-to-purple, Storm grey-to-navy, Land green-to-brown
    setText(E['sheet-title'], name ? (PANEL_TITLES[name] || PANEL_KEYS[name] || name) : 'Menu');
    show(E['btn-sheet-back'], on && !!name && !titleOn);   // opened from the title screen there is no list to go back to
    show(E['sheet-list'], !name);
    for (const k in panels) { const pp = panels[k]; if (pp.el) show(pp.el, on && k === name); }
    if (E['sheet-body']) E['sheet-body'].scrollTop = 0;
    syncPopovers(); fabShown = null;
  }
  /** U3: the Menu sheet in its list state (on / off; no argument toggles). Opening it closes the popover and the Build sheet; a panel already open in it stays */
  M.openSheet = function (on) {
    try {
      const s = stateOf(); const v = on === undefined ? !sheet.open : !!on;
      if (!v) { if (sheet.open || (s && s.ui && s.ui.panel)) M.openPanel(null); return false; }
      if (sheet.open) return true;
      if (!s || !s.ui) return false;
      if (menuEdit) M.closeMenuEditor();
      closePopover(); hideTooltip(); if (pal.open) M.openPalette(false);
      sheet.open = true; if (dom()) syncSheet();
      emit('ui:panel', { panel: s.ui.panel || null, sheet: true });
      return true;
    } catch (e) { uerr('openSheet', e); return false; }
  };
  /** the Menu icon: closes the sheet when it is open, else opens its list */
  M.toggleMenu = function () { return M.openSheet(!(sheet.open || M.panel())); };
  /** the Menu sheet is open (list or panel state); with a name: that panel is the one showing */
  M.panelOpen = function (name) { const s = stateOf(); const p = s && s.ui ? s.ui.panel : null; return name ? p === name && sheet.open : sheet.open || !!p; };
  /** 'closed' | 'list' | 'panel' */
  M.sheetState = function () { const s = stateOf(); const p = s && s.ui ? s.ui.panel : null; return !(sheet.open || p) ? 'closed' : p ? 'panel' : 'list'; };
  /** the back arrow: the open panel closes and the sheet shows its list again (a no-op in the list state) */
  M.panelBack = function () { try { const s = stateOf(); if (!s || !s.ui || !s.ui.panel) return false; if (titleOn) { M.openPanel(null); return true; } closePanelOnly(s); sheet.open = true; if (dom()) syncSheet(); emit('ui:panel', { panel: null, sheet: true }); return true; } catch (e) { uerr('panelBack', e); return false; } };
  /** close the sheet (list or panel); the same as openPanel(null) */
  M.closePanel = function () { M.openPanel(null); };
  function closePanelOnly(s) {
    const prev = s.ui.panel; if (!prev) return;
    const pp = panels[prev]; s.ui.panel = null;
    if (pp && pp.el && dom()) show(pp.el, false);
    if (pp && typeof pp.close === 'function') { try { pp.close(s); } catch (e) { uerr('panel:close', e); } }
    if (prev === 'debug') { M.debug.open = false; call('progress', 'debugOpen', s, false); }
    if (E.hud && E.hud.dataset.panel) E.hud.dataset.panel = '';
  }
  /** open a registered panel inside the Menu sheet (closing the one showing; hotkeys deep-link); null closes the panel and the sheet; the same hotkey again calls openPanel(null) */
  M.openPanel = function (name) {
    try {
      const s = stateOf(); if (!s || !s.ui) return;
      const prev = s.ui.panel;
      if (name && menuEdit) M.closeMenuEditor();   // one centred overlay at a time
      if (prev && prev !== name) closePanelOnly(s);
      if (!name) { const was = sheet.open || !!prev; sheet.open = false; if (dom()) syncSheet(); if (was) emit('ui:panel', { panel: null }); return; }
      const p = panels[name]; if (!p) { s.ui.panel = null; M.notify(s, { kind: 'info', text: (PANEL_KEYS[name] || name) + ' panel is not available yet', ttl: 3000 }); return; }
      s.ui.panel = name; sheet.open = true;
      if (dom()) {
        closePopover(); hideTooltip(); if (pal.open) M.openPalette(false);
        const host = panelHost(name);
        if (host) { if (!p.built) { p.built = true; try { if (typeof p.build === 'function') p.build(host, s); } catch (e) { uerr('panel:build:' + name, e); } } refreshPanel(s, name); }
        syncSheet();
        if (E.hud) E.hud.dataset.panel = name;
      }
      if (name === 'debug') { M.debug.open = true; call('progress', 'debugOpen', s, true); }
      if (prev !== name) emit('ui:panel', { panel: name });
    } catch (e) { uerr('openPanel', e); }
  };
  M.panel = function () { const s = stateOf(); return s && s.ui ? s.ui.panel : null; };
  function refreshPanel(s, name) { const p = panels[name]; if (!p || !p.el) return; p.lastRefresh = clock; try { if (typeof p.refresh === 'function') p.refresh(s, p.el); } catch (e) { uerr('panel:refresh:' + name, e); } }
  /** UI scale pass: a panel wide enough to reach the docked cards (goals tracker, minimap, overlay keys, notifications, voice card) fades just the ones it overlaps, so no half-hidden text peeks out around it */
  const FADE_IDS = ['objective-card', 'goal-pill', 'snack-lane', 'alert-strip', 'undo-chip', 'inspect', 'fab-build', 'board-chip'];   // 'inspect' fades only under the Edit menu overlay (menu layout pass); U2: the popovers close when a panel opens
  let fadeAt = -1e9;
  function syncPanelFade(s) {
    if (!dom() || clock - fadeAt < 250) return; fadeAt = clock;
    try {
      let host = sheet.open ? E['menu-sheet'] : null;   // U3: the Menu sheet (list or panel) fades the HUD pieces it overlaps
      if (menuEdit && E['menu-overlay']) host = E['menu-overlay'];
      let p = null; if (host && !host.classList.contains('hidden') && typeof host.getBoundingClientRect === 'function') p = host.getBoundingClientRect();
      for (const id of FADE_IDS) {
        const e = E[id]; if (!e) continue; let over = false;
        if (p && p.width > 0 && !e.classList.contains('hidden') && (id !== 'inspect' || menuEdit)) { const r = e.getBoundingClientRect(); over = r.width > 0 && r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top; }
        cls(e, 'hud-fade', over);
      }
    } catch (e) { /* stub */ }
  }
  function updatePanels(s) { syncPanelFade(s); const name = s.ui.panel; if (!name) { if (E.hud && E.hud.dataset.panel) E.hud.dataset.panel = ''; return; } const p = panels[name]; if (!p) return; if (clock - p.lastRefresh >= L.refreshMs) refreshPanel(s, name); }
  /** switch the overlay (render owns the write; the legend chip follows) */
  M.setOverlay = function (state, ov) { try { const s = state || stateOf(); if (!s) return; ov = fin(ov, OV.NONE) | 0; if (has('render', 'setOverlay')) call('render', 'setOverlay', ov); else s.ui.overlay = ov; emit('ui:overlay', { overlay: s.ui.overlay }); } catch (e) { uerr('setOverlay', e); } };
  /** user intent → session.setSpeed(state, speed, 'user') */
  M.setSpeed = function (state, speed) { try { const s = state || stateOf(); if (!s) return; if (s.setPiece) return; speed = fin(speed, 1); if (has('session', 'setSpeed')) call('session', 'setSpeed', s, speed, 'user'); else s.ui.speed = speed; speedKey = ''; } catch (e) { uerr('setSpeed', e); } };
  /** showTitle(on, opts) or showTitle(state, on, opts) */
  M.showTitle = function (a, b, c) {
    try {
      let on, opts; if (typeof a === 'boolean') { on = a; opts = b || {}; } else { on = !!b; opts = c || {}; }
      titleOn = on;
      if (!dom()) return;
      show(E.title, on); show(E.hud, !on); cls(E.app, 'title-on', on);
      if (on) {
        let can = !!opts.canContinue; if (!can) { try { can = !!window.localStorage.getItem('bsu.last'); } catch (e) { can = false; } }
        E['btn-continue'].disabled = !can; show(E['btn-continue'], can); refreshMuteButtons(); refreshTitleSize();
        try { const slots = call('session', 'slots') || []; const last = slots.find(function (x) { return x && (x.last || x.slot === 'bsu.last'); }); if (last && last.label) { E['btn-continue'].title = last.label; setText(E['btn-continue'], 'Continue · ' + String(last.label).split(' · ')[0].slice(0, 24)); } else setText(E['btn-continue'], 'Continue'); } catch (e) { /* optional */ }
      } else { if (focusedInput === E['title-seed']) focusedInput = null; }
    } catch (e) { uerr('showTitle', e); }
  };
  function charterClick() {
    const s = stateOf();
    call('audio', 'unlock'); M.showTitle(false);
    let seed; try { const v = parseInt(String(E['title-seed'].value || '').trim(), 10); if (Number.isFinite(v)) seed = v >>> 0; } catch (e) { seed = undefined; }
    call('session', 'newGame', seed === undefined ? {} : { seed: seed });
    void s;
  }
  M.settings = function () { const s = stateOf(); if (s && s.ui && s.ui.settings) return s.ui.settings; return { volume: 0.5, muted: false, particles: 'high', screenShake: false, colorblind: false, autoSimHint: false, keepMinimap: false, keepOverlays: false, reduceMotion: false, alerts: 'normal', mutedIssues: {}, tieCardSeen: false, night: 'standard' }; };
  /** mirror state.ui.settings to localStorage['bsu.settings'] (a failure → one 'saveUnavailable' hint) */
  M.saveSettings = function () { try { window.localStorage.setItem('bsu.settings', JSON.stringify(M.settings())); } catch (e) { const s = stateOf(); if (s) M.hint(s, 'saveUnavailable'); } };
  /** stat popover from economy.breakdown */
  M.breakdown = function (state, stat) {
    try {
      const s = state || stateOf(); if (!s || !dom()) return;
      const r = call('economy', 'breakdown', s, stat) || { value: 0, lines: [], next: '' };
      const label = { cash: 'Cash', students: 'Students', prestige: 'Prestige', happiness: 'Happiness', ecology: 'Ecology' }[stat] || stat;
      const val = stat === 'cash' ? money(r.value) : numStr(Math.round(fin(r.value, 0) * 10) / 10);
      setText(E['pop-title'], label + ' · ' + val);
      const lines = Array.isArray(r.lines) ? r.lines.slice(0, L.popLines) : [];
      E.popLines.forEach(function (pl, k) { const ln = lines[k]; show(pl.row, !!ln); if (ln) { setText(pl.k, ln.label || ''); const v = fin(ln.value, 0); setText(pl.v, stat === 'cash' || Math.abs(v) >= 10000 ? (v > 0 ? '+' : '') + money(v) : (v > 0 && stat !== 'students' ? '+' : '') + numStr(Math.round(v * 10) / 10)); pl.v.dataset.sign = v < 0 ? 'neg' : v > 0 ? 'pos' : 'zero'; } });
      setText(E['pop-next'], r.next || ''); show(E['pop-next'], !!r.next);
      const anchor = E['stat-' + stat]; let left = 200; try { const rc = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null; if (rc) left = fin(rc.left, 200); } catch (e) { left = 200; }
      const pw = fin(E.popover.offsetWidth, 0) || Math.round(340 * effScale); E.popover.style.left = Math.round(clamp(left, 8, fin(window.innerWidth, 1280) - pw - 20)) + 'px';
      openPopover('breakdown');   // U2: one popover at a time (the decision toast is in the bottom lane now, nothing to dodge)
    } catch (e) { uerr('breakdown', e); }
  };
  /** U2: the Cash chip's mini budget: last month's income / expenses / net from economy.statement, the runway line (red when the next payday is not covered) */
  let mbAt = -1e9;
  function refreshMiniBudget(s) {
    if (!dom() || clock - mbAt < L.refreshMs) return; mbAt = clock;
    const stm = call('economy', 'statement', s) || { income: {}, expense: {} }; let inc = 0, exp = 0;
    for (const k in (stm.income || {})) inc += fin(stm.income[k], 0); for (const k in (stm.expense || {})) exp += fin(stm.expense[k], 0);
    const net = inc - exp; const rw = call('economy', 'runway', s) || { months: 0, nextPayDay: -1, red: false };
    setText(E['mb-income'], money(inc)); setText(E['mb-expense'], money(exp)); setText(E['mb-net'], (net >= 0 ? '+' : '') + money(net)); cls(E['mb-net'], 'good', net >= 0); cls(E['mb-net'], 'bad', net < 0);
    setText(E['mb-runway'], rw.nextPayDay >= 0 ? fmtInt(rw.months) + (rw.months === 1 ? ' month' : ' months') + ' · ' + BSU.formatDate(rw.nextPayDay) + ' payday' : fmtInt(rw.months) + ' months'); cls(E['mb-runway'], 'bad', !!rw.red);
  }

  // ---------------------------------------------------------------------------
  // How to play + About panels (framing pass): plain DOM, built once on first open; reached from the title screen and from Settings (the ☰ menu)
  // ---------------------------------------------------------------------------
  const HOW_GOAL = "Charter a university on the one dry ridge in a Louisiana swamp, and grow it into a flagship with 10,000 students and prestige 60. The swamp pushes back with floods, hurricanes and mosquitoes, so build for the water as much as for the students.";
  const HOW_GROUPS = [
    { h: 'Build', p: ['Pick a building (G) and click to place it. Drag to lay paths, roads and canals. A path or road clears the trees in its way.', "Everything must link to the Founders' Hall path. Build near a path and the game lays the tie for you. To cross water, drag a road, boardwalk or bridge bank to bank: both ends connect themselves."] },
    { h: 'Survive the swamp', p: ['Rain floods low ground. Dig canals, add pumps, and use Fill Land to raise marsh into dry land.', 'Close a levee ring before a hurricane lands, and keep mosquitoes down with ponds and bat houses.'] },
    { h: 'Grow', p: ['Beds, seats and dining set how many students can enroll, and tuition pays the bills.', 'Prestige comes from landmarks and winning football seasons. Buy more land at the Land Office (O).'] }
  ];
  /** the key table, one entry per column: k = the key chip, t = what it does, b = the data.keys bindings the row documents ([key, ctrl, shift, action]; ui.test checks every one against BSU.data.keys). N, I, Alt and the mouse are handled in keydown / the pointer machine, not data.keys */
  const HOW_KEYS = [
    { h: 'Build', rows: [
      { k: 'G', t: 'Build sheet (Shift+G: the full sheet; Esc closes)', b: [['g', 0, 0, 'palette'], ['g', 0, 1, 'buildMenu']] },
      { k: 'Tab', t: 'Next build tab (Shift: previous)', b: [['Tab', 0, 0, 'nextTab'], ['Tab', 0, 1, 'prevTab']] },
      { k: '← →', t: 'In the Build sheet: move between cards (↑ ↓ by rows in the full sheet)', b: [] },
      { k: 'Enter', t: 'Arm the focused card', b: [] },
      { k: '/', t: 'Search the full Build sheet', b: [] },
      { k: 'Shift+1–9', t: 'Pick item 1 to 9', b: [['1', 0, 1, 'pick1'], ['9', 0, 1, 'pick9']] },
      { k: 'X', t: 'Bulldoze', b: [['x', 0, 0, 'bulldoze']] },
      { k: 'R', t: 'Rotate while placing', b: [['r', 0, 0, 'rotate']] },
      { k: 'Alt', t: 'Hold to skip the auto tie', b: [] },
      { k: 'Ctrl+Z', t: 'Undo', b: [['z', 1, 0, 'undo']] },
      { k: 'Esc', t: 'Cancel or close', b: [['Escape', 0, 0, 'escape']] }] },
    { h: 'Menu', rows: [
      { k: 'O', t: 'Land Office', b: [['o', 0, 0, 'land']] },
      { k: 'B', t: 'Budget', b: [['b', 0, 0, 'budget']] },
      { k: 'T', t: 'Storm', b: [['t', 0, 0, 'storm']] },
      { k: 'L', t: 'Milestones', b: [['l', 0, 0, 'milestones']] },
      { k: 'N', t: 'Season (hold: network view)', b: [['n', 0, 0, 'season']] },
      { k: 'I', t: 'Next issue (hold: spotlight)', b: [] },
      { k: 'M', t: 'Menu (Shift+M: mute)', b: [['m', 0, 0, 'menu'], ['m', 0, 1, 'mute']] },
      { k: 'Ctrl+S', t: 'Save', b: [['s', 1, 0, 'save']] },
      { k: 'Ctrl+P', t: 'Postcard', b: [['p', 1, 0, 'postcard']] }] },
    { h: 'Time and view', rows: [
      { k: 'Space', t: 'Pause', b: [[' ', 0, 0, 'pause']] },
      { k: '1 2 3 4', t: 'Speed 1× 2× 4× 8×', b: [['1', 0, 0, 'speed1'], ['2', 0, 0, 'speed2'], ['3', 0, 0, 'speed4'], ['4', 0, 0, 'speed8']] },
      { k: 'F W K', t: 'Flood, water, mosquito maps', b: [['f', 0, 0, 'overlayFlood'], ['w', 0, 0, 'overlayWater'], ['k', 0, 0, 'overlayMosquito']] },
      { k: 'P C E', t: 'Power, coverage, ecology maps', b: [['p', 0, 0, 'overlayPower'], ['c', 0, 0, 'overlayCoverage'], ['e', 0, 0, 'overlayEcology']] },
      { k: 'H', t: 'Hide the HUD (Shift+H: show)', b: [['h', 0, 0, 'hud'], ['h', 0, 1, 'hudFull']] },
      { k: '− =', t: 'Zoom out, in (or the wheel)', b: [['-', 0, 0, 'zoomOut'], ['=', 0, 0, 'zoomIn']] },
      { k: 'Arrows', t: 'Pan (or right-drag)', b: [['ArrowUp', 0, 0, 'panUp'], ['ArrowLeft', 0, 0, 'panLeft']] },
      { k: 'Home', t: "Back to Founders' Hall", b: [['Home', 0, 0, 'home']] },
      { k: '.', t: 'Follow a student', b: [['.', 0, 0, 'follow']] }] }
  ];
  M._ux.howKeys = HOW_KEYS;
  function buildHowPanel(host) {
    host.appendChild(el('div', 'panel-title', 'How to play'));
    host.appendChild(el('p', 'how-goal', HOW_GOAL));
    const groups = el('div', 'how-groups');
    for (const g of HOW_GROUPS) { const c = el('div', 'how-col'); c.appendChild(el('div', 'card-kicker', g.h)); for (const t of g.p) c.appendChild(el('p', null, t)); groups.appendChild(c); }
    host.appendChild(groups);
    host.appendChild(el('div', 'card-kicker', 'Keys'));
    const keys = el('div', 'how-keys'); keys.id = 'how-keys';
    for (const g of HOW_KEYS) { const c = el('div', 'how-kcol'); for (const r of g.rows) { c.appendChild(el('span', 'key', r.k)); c.appendChild(el('span', 't', r.t)); } keys.appendChild(c); }
    host.appendChild(keys);
  }
  function buildAboutPanel(host) {
    host.appendChild(el('div', 'panel-title', 'About this build'));
    const rows = [
      ['Built by', 'Josh Fleig for LSU students, with Claude Code (Anthropic).'],
      ['Started', 'October 2026, built over sixty-odd commits.'],
      ['Format', 'One self-contained HTML file. No install, no network.'],
      ['Code', 'Vanilla JavaScript and Canvas 2D. ' + ABOUT_MODULES + ' source modules joined by a build script.'],
      ['Art', 'Hand-drawn in code. No image files.'],
      ['Fiction', 'Bayou State University is made up. No real trademarks.']];
    for (const r of rows) { const d = el('div', 'about-row'); d.appendChild(el('span', 'k', r[0])); d.appendChild(el('span', 'v', r[1])); host.appendChild(d); }
  }
  const ABOUT_MODULES = 29;   // src/manifest.json (ui.test checks it)

  // Settings panel (built in): U3 consolidated it into one list inside the Menu sheet, in this order: Display size, Alerts, Audio (volume + mute),
  // Keep the minimap open, Keep overlays visible, Particles, Shake, Colour-blind; then the Tour replay and Save / Load / New game. Every settings key keeps its name and its migration.
  function buildSettingsPanel(host, s) {
    host.appendChild(el('div', 'panel-title', 'Settings'));
    const set = M.settings();
    const rowEl = function (label, control, stack) { const r = el('div', 'set-row' + (stack ? ' stack' : '')); r.appendChild(el('span', 'k', label)); r.appendChild(control); host.appendChild(r); return r; };
    const chk = function (id, label, get, put, stack) { const b = btn(id, '', 'toggle', function () { put(!get()); M.saveSettings(); refreshSettingsPanel(stateOf(), host); }); b.setAttribute('aria-pressed', get() ? 'true' : 'false'); setText(b, get() ? 'On' : 'Off'); b._get = get; if (label) rowEl(label, b, stack); return b; };
    // 1. Display size: the title screen's segmented control (Compact 100 % · Comfortable 115 % · Large 130 % · Auto)
    const us = el('div', 'seg sizes'); host._uiScale = us;
    SIZE_CHOICES.forEach(function (c) { const b = btn('btn-uiscale-' + c[0], c[1], 'seg-btn', function () { M.setUiScale(c[2]); refreshSettingsPanel(stateOf(), host); }); b.dataset.scale = String(c[2]); if (c[3]) b.appendChild(el('span', 'pct', c[3])); b.title = c[2] === 'auto' ? 'Pick the size from this window (1366 px and up: 115 %, 1680 px and up: 130 %)' : 'Interface size ' + c[3]; us.appendChild(b); });
    const uw = el('div', 'seg-wrap'); const un = el('div', 'seg-note hidden', ''); host._uiNote = un; uw.appendChild(us); uw.appendChild(un); rowEl('Display size', uw, true);   // UI scale pass (C7)
    // 2. Alerts: Normal / Quiet / Off (calm alerts pass)
    const as = el('div', 'seg'); host._alerts = as; [['normal', 'Normal', 'Map beacons from severity 2 (at most 6), issue toasts once per kind per week'], ['quiet', 'Quiet', 'Beacons only for severity 3; no toasts except decisions'], ['off', 'Off', 'The Alerts list folds to its count; no beacons, no toasts']].forEach(function (d) { const b = btn('btn-alerts-' + d[0], d[1], 'seg-btn', function () { M.setAlertMode(d[0]); refreshSettingsPanel(stateOf(), host); }); b.dataset.alerts = d[0]; b.title = d[2]; as.appendChild(b); });
    const aw = el('div', 'seg-wrap'); aw.appendChild(as); aw.appendChild(el('div', 'seg-note', 'Quiet keeps beacons to severity 3 and drops the toasts; Off folds the Alerts list to its count. The bell on an alert row mutes that kind.')); rowEl('Alerts', aw, true);
    // 2b. Night brightness: Dim / Standard / Bright (campus life pass, N29)
    const ns = el('div', 'seg'); host._night = ns; [['dim', 'Dim', 'The night as it used to be: deep and moody, the map is hard to read'], ['standard', 'Standard', 'A moonlit night: terrain, water, paths and buildings stay readable'], ['bright', 'Bright', 'The lightest night: for a dim screen or a bright room']].forEach(function (d) { const b = btn('btn-night-' + d[0], d[1], 'seg-btn', function () { M.setNightMode(d[0]); refreshSettingsPanel(stateOf(), host); }); b.dataset.night = d[0]; b.title = d[2]; ns.appendChild(b); });
    const nw = el('div', 'seg-wrap'); nw.appendChild(ns); nw.appendChild(el('div', 'seg-note', 'How dark the map gets at night. Lit windows and lamps glow at every setting, and a soft light follows the pointer after dark.')); rowEl('Night brightness', nw, true);
    // 3. Audio: the volume slider and the mute switch (On = sound on)
    const au = el('div', 'set-audio'); const vol = el('input'); vol.id = 'sl-volume'; vol.type = 'range'; vol.min = '0'; vol.max = '1'; vol.step = '0.05'; vol.value = String(fin(set.volume, 0.5)); vol.setAttribute('aria-label', 'Volume'); vol.addEventListener('input', function () { const v = clamp(parseFloat(vol.value) || 0, 0, 1); M.settings().volume = v; call('audio', 'setVolume', v); M.saveSettings(); }); host._vol = vol;
    host._audio = chk('chk-audio', null, function () { return !M.settings().muted; }, function (v) { M.settings().muted = !v; call('audio', 'mute', !v); refreshMuteButtons(); }); host._audio.title = 'Sound on / muted (M)';
    au.appendChild(vol); au.appendChild(host._audio); rowEl('Audio', au);
    // 4-5. the popovers the player can keep on screen (U2); 6-8. effects and the colour-blind palette
    host._keepMap = chk('chk-keep-minimap', 'Keep the minimap open', function () { return !!M.settings().keepMinimap; }, function (v) { M.settings().keepMinimap = v; syncPopovers(); });
    host._keepOv = chk('chk-keep-overlays', 'Keep overlays visible', function () { return !!M.settings().keepOverlays; }, function (v) { M.settings().keepOverlays = v; syncPopovers(); });
    host._particles = chk('seg-particles', 'Particles', function () { return M.settings().particles !== 'low'; }, function (v) { M.settings().particles = v ? 'high' : 'low'; });
    host._shake = chk('chk-shake', 'Screen shake', function () { return M.settings().screenShake === true; }, function (v) { M.settings().screenShake = !!v; });
    host._rm = chk('chk-reduce-motion', 'Reduce motion', function () { return !!M.settings().reduceMotion; }, function (v) { M.reduceMotion(v); }); host._rm.title = 'Turns off the sheet, popover and dialog animations (follows your system setting until you change it)';
    host._cb = chk('chk-colorblind', 'Colour-blind overlays', function () { return !!M.settings().colorblind; }, function (v) { M.settings().colorblind = v; });
    rowEl('Tour', btn('btn-coach-replay', 'Replay the 60-second tour', 'small', function () { M.startCoach(stateOf()); }));
    const acts = el('div', 'set-actions');
    acts.appendChild(btn('btn-save-manual', 'Save', 'small', function () { call('session', 'save', 'manual.0'); }));
    acts.appendChild(btn('btn-load', 'Load', 'small', function () { call('session', 'continue_'); M.openPanel(null); }));
    acts.appendChild(btn('btn-newgame', 'New game', 'small danger', function () { M.openPanel(null); M.showTitle(true, {}); }));
    rowEl('Game', acts);
    void s;
  }
  function refreshSettingsPanel(s, host) {
    if (!host) return;
    [host._audio, host._particles, host._shake, host._rm, host._cb, host._keepMap, host._keepOv].forEach(function (b) { if (!b || !b._get) return; const on = !!b._get(); setText(b, on ? 'On' : 'Off'); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    if (host._alerts) for (const b of host._alerts.children) { const on = b.dataset.alerts === alertModeOf(); cls(b, 'active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }   // calm alerts pass
    if (host._night) for (const b of host._night.children) { const on = b.dataset.night === M.nightMode(); cls(b, 'active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }   // campus life pass (N29)
    if (host._vol) host._vol.value = String(fin(M.settings().volume, 0.5));
    if (host._uiScale) for (const b of host._uiScale.children) { const d = b.dataset.scale; const on = d === 'auto' ? uiMode === 'auto' : uiMode !== 'auto' && Number(d) === appliedScale; cls(b, 'active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (host._uiNote) { const lim = effScale < appliedScale - 0.005; const txt = uiMode === 'auto' ? 'Auto picks ' + Math.round(effScale * 100) + '\u00a0% for this window.' : lim ? 'Limited to ' + Math.round(effScale * 100) + '\u00a0% by this window size.' : ''; show(host._uiNote, !!txt); if (txt) setText(host._uiNote, txt); }
    void s;
  }
  // Debug panel (built in; hidden; Backquote). ui_panels may re-register 'debug' with the full params tree.
  function buildDebugPanel(host) {
    host.appendChild(el('div', 'panel-title', 'Debug'));
    const grid = el('div', 'dbg-grid'); host.appendChild(grid);
    const add = function (label, fn) { grid.appendChild(btn(null, label, 'small', function () { const s = stateOf(); try { fn(s); } catch (e) { uerr('debug:' + label, e); } refreshDebugPanel(s, host); })); };
    add('+$1M', function (s) { call('economy', 'post', s, 'misc', 1e6); });
    add('+500 students', function (s) { call('economy', 'addStudents', s, 500, 'debug'); });
    add('Skip 10 days', function (s) { if (has('session', 'skipToDate')) { const d = BSU.dayParts(dayOf(s) + 10); call('session', 'skipToDate', s, d.date, d.year - fin(s.calendar.year, 1)); } });
    add('Cat 3 in 6 days', function (s) { call('weather', 'spawnStorm', s, { cat: 3, coneNowTick: tickOf(s), landfallTick: tickOf(s) + fin(P.storm && P.storm.coneDays, 6) * fin(PT.ticksPerDay, 200), compressed: true }); });
    add('Rain here', function (s) { const i = M.hoverTile >= 0 ? M.hoverTile : (s.plot && s.plot.founders ? BSU.idx(s.plot.founders.tx, s.plot.founders.ty) : 2080); call('hydro', 'forceRain', s, { i: i, tx: i % W, ty: (i / W) | 0, inches: 2 }); });
    add('Spawn gator', function (s) { const i = M.hoverTile >= 0 ? M.hoverTile : -1; if (i >= 0) call('wildlife', 'spawnGator', s, i); else call('wildlife', 'forceFirstGator', s); });
    add('Mosquitoes', function (s) { call('wildlife', 'forceMosquito', s, 0.8); });
    add('Home game', function (s) { call('sports', 'playHome', s); });
    add('Fire toasts', function (s) { call('progress', 'fireAllToasts', s); });
    add('Time-lapse 20×', function (s) { call('session', 'setSpeed', s, 20, 'user'); });
    add('Hydro numbers', function () { M.debug.hydroNumbers = !M.debug.hydroNumbers; });
    add('Perf HUD', function () { M.debug.perfHud = !M.debug.perfHud; show(E['perf-chip'], M.debug.perfHud); });
    const info = el('div', 'dbg-info', ''); host.appendChild(info); host._info = info;
  }
  function refreshDebugPanel(s, host) {
    if (!host || !host._info) return;
    const pf = call('render', 'perf') || {};
    setText(host._info, 'tick ' + tickOf(s) + ' · day ' + dayOf(s) + ' · ' + BSU.formatDate(dayOf(s)) + ' · speed ' + fin(s.ui.speed, 0) + '× · frame ' + fin(pf.frameMs, 0).toFixed(1) + ' ms · ' + fin(pf.drawCalls, 0) + ' draws · ' + fin(pf.memMB, 0) + ' MB · errors ' + (BSU.errors ? BSU.errors.size : 0) + ' · hydro ' + (M.debug.hydroNumbers ? 'on' : 'off') + ' · machine ' + live.state);
  }

  // ---------------------------------------------------------------------------
  // Alert strip (priority order; one action)
  // ---------------------------------------------------------------------------
  let currentAlert = null;
  /** manual override of the strip: alert(state, {icon, text, action?: {label, fn}, gator?: {name, i}} | null) */
  M.alert = function (state, spec) { manualAlert = spec || null; alertAt = -1e9; void state; };
  function autoAlert(s) {
    const day = dayOf(s);
    const mode = alertModeOf(); if (mode === 'off') return null;   // calm alerts pass: Off = no strip at all; Quiet = the danger chips only (storm, heat, blackout)
    if (mode === 'quiet') { const a = autoAlertFull(s, day); return a && a.kind === 'danger' ? a : null; }
    return autoAlertFull(s, day);
  }
  function autoAlertFull(s, day) {
    const st = call('weather', 'storm', s);
    if (st && !st.nearMiss && st.phase >= STORM.NAMED && st.phase <= STORM.LANDFALL) {
      const H = fin(call('weather', 'forecastSurge', s), 0); const g = H > 0 ? call('buildings', 'gaps', s, H) : null; const gl = g && Array.isArray(g.gaps) ? g.gaps : [];
      // hurricane pass: the strip counts what the storm can damage ("ring holds at 8 ft" showed on a campus with no levee at all and 17 buildings below the surge)
      const rk = st.phase < STORM.LANDFALL ? call('buildings', 'stormRisk', s) : null;
      const ring = rk ? (rk.wind ? rk.wind + ' in its wind field, ' + rk.prepared + ' prepared' : 'nothing in its wind field') + (rk.water ? ' · ' + rk.water + ' below the surge' : '') + (gl.length ? ' · ring open at ' + (gl[0].name || 'the shore') : '')
        : (gl.length ? 'ring open at ' + (gl[0].name || 'the shore') : (H > 0 ? 'ring holds at ' + H.toFixed(0) + ' ft' : ''));
      const days = Math.max(0, fin(st.landfallDay, day) - day);
      return { icon: 'cyclone', text: (st.name || 'Hurricane') + ' · Cat ' + fin(st.forecastCat || st.cat, 1) + (st.phase >= STORM.LANDFALL ? ' · landfall' : ' · landfall in ' + days + (days === 1 ? ' day' : ' days')) + (ring ? ' · ' + ring : ''), action: { label: 'Prepare', fn: function () { M.openPanel('storm'); } }, kind: 'danger' };
    }
    if (s.wildlife && fin(s.wildlife.biblicalDays, 0) > 0) return { icon: 'mosquito', text: 'Mosquito emergency · biblical', action: { label: 'Show', fn: function (st) { M.setOverlay(st, OV.MOSQUITO); } }, kind: 'wildlife' };
    const heat = call('weather', 'heat', s); if (heat && heat.wave) return { icon: 'thermostat', text: 'Heat wave · index ' + Math.round(fin(heat.index, 0)), kind: 'danger' };
    const list = call('buildings', 'list', s) || [];
    const black = list.find(function (b) { return b && b.blackout && b.built >= 1 && !b.ruin; }); if (black) return { icon: 'bolt', text: 'Blackout · ' + (black.name || black.type), action: { label: 'Show me', fn: function () { call('render', 'panToTile', black.tx, black.ty); } }, kind: 'danger' };
    const flooded = list.find(function (b) { if (!b || !b.flooded || b.ruin) return false; const r = rowOf(b.type); return b.type === 'founders_hall' || (r && r.needsPower); });
    if (flooded) return { icon: 'wave', text: (flooded.name || flooded.type) + ' is flooded', action: { label: 'Show me', fn: function () { call('render', 'panToTile', flooded.tx, flooded.ty); } }, kind: 'water' };
    if (call('buildings', 'boilWaterTriggered', s)) return { icon: 'no_water', text: 'Boil-water advisory', kind: 'water' };
    const lg = s.wildlife && s.wildlife.leGrand; if (lg) { const left = Math.max(0, fin(s.wildlife.leGrandDay, day) + 3 - day); const i = clamp(Math.floor(fin(lg.tx, 0)), 0, W - 1) + clamp(Math.floor(fin(lg.ty, 0)), 0, HGT - 1) * W; return { icon: 'gator', text: '', gator: { name: 'Le Grand at the cypress lake · ' + left + (left === 1 ? ' day' : ' days'), i: i }, kind: 'wildlife' }; }
    return null;
  }
  /** U5: the alert strip's icon: a registry name, or (callers of ui.alert that still pass an emoji) the name the registry maps it to */
  function setAlertIcon(name) {
    const e = E['alert-icon']; if (!e) return; const n = !name ? '' : BSU.icons.has(name) ? name : (BSU.icons.fromGlyph(name) || 'warning');
    if (e.dataset.icon === n) return; e.dataset.icon = n; while (e.firstChild) e.removeChild(e.firstChild); if (n) e.appendChild(icon(n));
  }
  function updateAlert(s) {
    if (clock - alertAt < L.refreshMs) return; alertAt = clock;
    const spec = manualAlert || autoAlert(s); currentAlert = spec;
    const key = spec ? (spec.icon || '') + '|' + (spec.text || '') + '|' + (spec.gator ? spec.gator.name : '') + '|' + (spec.action ? spec.action.label : '') : '';
    if (key === alertKey) return; alertKey = key;
    if (!spec || key === alertClosedKey) { show(E['alert-strip'], false); return; }   // gator pass: a chip closed with ✕ stays closed until the alert changes
    setAlertIcon(spec.icon); setText(E['alert-text'], spec.text || ''); show(E['alert-text'], !!spec.text);
    show(E['alert-action'], !!(spec.action && spec.action.label)); if (spec.action) setText(E['alert-action'], spec.action.label || 'Go');
    show(E['alert-gator'], !!spec.gator); if (spec.gator) setText(E['alert-gator'], spec.gator.name);
    E['alert-strip'].dataset.kind = spec.kind || 'info'; show(E['alert-strip'], true);
  }

  // ---------------------------------------------------------------------------
  // The Board's chip and dialog (unstick pass): a deficit, the Board's deadline, receivership
  // ---------------------------------------------------------------------------
  const board = { key: '', at: -1e9 };
  const BOARD_ICON = { receiver: 'hourglass', notice: 'hourglass', deficit: 'warning' };
  /** twice a second: the chip follows progress.receivership (hidden when there is nothing to say); its text, title and accessible name are the countdown */
  function updateBoard(s) {
    if (clock - board.at < L.refreshMs) return; board.at = clock;
    const r = call('progress', 'receivership', s) || { phase: 'none', chip: '' };
    const on = r.phase !== 'none' && !!r.chip, key = on ? r.phase + '|' + r.tone + '|' + r.chip : '';
    if (key === board.key) return; board.key = key;
    const b = E['board-chip']; if (!b) return;
    show(b, on); if (!on) return;
    setText(E['board-chip-text'], r.chip); b.dataset.tone = r.tone || 'warn'; b.dataset.phase = r.phase;
    const ic = E['board-chip-icon'], name = BOARD_ICON[r.phase] || 'warning'; if (ic && ic.dataset.icon !== name) { ic.dataset.icon = name; clear(ic); ic.appendChild(icon(name)); }
    b.title = r.chip + ' · click for what it means and what fixes it'; b.setAttribute('aria-label', r.chip + ': what it means and what fixes it');
  }
  /** the 'receiver' dialog: progress.receiverBrief as a card (payload.phase 'exit' = the day the Board leaves; otherwise today's phase). One "Got it";
   *  the deadline and deficit versions add Open Budget, the deadline version also "The Board's offers" */
  M.registerCard('receiver', function (s, p) {
    const br = call('progress', 'receiverBrief', s, p && p.phase === 'exit' ? 'exit' : undefined); if (!br) return null;
    board.at = -1e9;   // the chip is re-read on the next frame (the dialog opens the day the phase changes)
    let body = null;
    if (dom()) {
      body = el('div', 'brief'); body.appendChild(el('p', 'lead', br.lead));
      const facts = el('div', 'facts'); br.facts.forEach(function (f) { const r = el('div', 'row' + (f.bad ? ' bad' : '')); r.appendChild(el('span', 'k', f.k)); r.appendChild(el('span', 'v', f.v)); facts.appendChild(r); }); body.appendChild(facts);
      br.sections.forEach(function (sc) { body.appendChild(el('div', 'card-kicker', sc.title)); const ul = el('ul'); sc.lines.forEach(function (ln) { ul.appendChild(el('li', null, ln)); }); body.appendChild(ul); });
    }
    const actions = [{ label: 'Got it', primary: true }];
    if (br.buttons.indexOf('budget') >= 0) actions.push({ label: 'Open Budget', fn: function () { M.openPanel('budget'); } });
    if (br.buttons.indexOf('offers') >= 0) actions.push({ label: 'The Board\'s offers', fn: function (st) { call('progress', 'boardOffers', st); } });
    return { id: 'receiver', kicker: br.kicker, title: br.title, body: body || [br.lead], actions: actions, brief: br };
  });
  /** the goal card's X: a goal that can be put away goes to Menu → Milestones, and a snackbar says so with the way back (a tutorial goal has no X) */
  function dismissGoal() {
    const s = stateOf(); const o = s ? call('progress', 'objective', s) : null; if (!o || call('progress', 'dismissable', s, o.id) === false) return;
    call('progress', 'dismiss', s, o.id);
    const st = s.progress && s.progress.objectives && s.progress.objectives[o.id];
    if (st && st.state === 'dismissed') M.notify(s, { kind: 'info', text: 'Goal put away: ' + (o.title || 'this goal') + '. Menu → Milestones brings it back.', ttl: 9000, confirm: true, action: { label: 'Bring it back', fn: function (s2) { call('progress', 'reopen', s2, o.id); } } });
  }

  // ---------------------------------------------------------------------------
  // Top bar (GDD §11.1): odometers, delta flash, chips, speed, storm dot, mute
  // ---------------------------------------------------------------------------
  function flashDelta(delta) { if (!dom()) return; const d = E['stat-cash-delta']; setText(d, (delta > 0 ? '+' : '−') + money(Math.abs(delta))); d.dataset.sign = delta > 0 ? 'pos' : 'neg'; cls(d, 'on', true); odo.deltaUntil = clock + L.deltaMs; }
  function updateTopbar(s, dtMs) {
    const e = s.economy || {}; const k = Math.min(1, dtMs / L.odoMs);
    if (clock - fitAt > 500) { fitAt = clock; fitTopbar(); }
    // cash odometer
    const cash = fin(e.cash, 0); if (!Number.isFinite(odo.cash)) odo.cash = cash; else odo.cash += (cash - odo.cash) * k; if (Math.abs(cash - odo.cash) < 1) odo.cash = cash;
    setText(E['stat-cash-value'], money(Math.round(odo.cash))); cls(E['stat-cash'], 'neg', cash < 0);
    if (odo.deltaUntil && clock > odo.deltaUntil) { cls(E['stat-cash-delta'], 'on', false); odo.deltaUntil = 0; }
    // students odometer (held until agent:arrive for cohort jumps)
    const students = fin(e.students, 0);
    if (!Number.isFinite(odo.lastStudents)) { odo.lastStudents = students; odo.students = students; }
    if (students - odo.lastStudents >= 20) { odo.holdUntil = tickOf(s) + L.holdTicks; }
    odo.lastStudents = students;
    if (odo.holdUntil >= 0 && tickOf(s) >= odo.holdUntil) odo.holdUntil = -1;
    if (odo.holdUntil < 0) { odo.students += (students - odo.students) * k; if (Math.abs(students - odo.students) < 0.5) odo.students = students; }
    setText(E['stat-students-value'], fmtInt(odo.students));
    // the "cap N" suffix on the Students chip (the applicants line is in the needs popover); the badge dots: Students when a need binds, Cash when the runway is red
    const stage = fin(call('progress', 'tutorialStage', s), 6);
    const capOn = stage >= 5 || !!call('progress', 'offered', s, '4');
    if (capOn !== capacityShown) { capacityShown = capOn; show(E['chip-capacity'], capOn); }
    if (capOn) { setText(E['chip-capacity'], 'cap ' + fmtInt(e.capacity)); const ct = e.capacityTerms || {}; let bind = '', bv = Infinity; for (const key in ct) { if (Number.isFinite(ct[key]) && ct[key] < bv) { bv = ct[key]; bind = key; } } const tt = 'Students · click for what the campus needs' + (bind ? ' (' + ({ beds: 'beds', seats: 'seats', dining: 'dining', wastewater: 'sewage' }[bind] || bind) + ' are the bottleneck)' : ''); if (E['stat-students'].title !== tt) E['stat-students'].title = tt; setText(E['needs-apps'], 'Applicants ' + fmtInt(e.applicants) + ' · capacity ' + fmtInt(e.capacity)); }
    const nb = capOn && stage >= 4 ? needsNow(s) : null; show(E['stat-students-dot'], !!(nb && nb.binding && nb.binding.level !== 'ok'));
    const rw = e.runway; show(E['stat-cash-dot'], cash < 0 || !!(rw && rw.red));
    // prestige / happiness / ecology
    [['prestige', e.prestige], ['happiness', e.happiness], ['ecology', e.ecology]].forEach(function (p) { const v = fin(p[1], 0); setText(E['stat-' + p[0] + '-value'], fmtInt(v)); E['stat-' + p[0]].title = p[0][0].toUpperCase() + p[0].slice(1) + ' ' + (Math.round(v * 10) / 10); });
    // date + sky glyph
    const d = call('weather', 'date', s) || { str: BSU.formatDate(dayOf(s)), season: s.calendar ? s.calendar.season : '' };
    const season = d.season ? d.season[0].toUpperCase() + d.season.slice(1) : '';
    setText(E['stat-date-text'], (d.str || '') + (season ? ' · ' + season : ''));
    const ph = clamp(fin(s.sky && s.sky.phase, SKY.DAY), 0, 4);
    const stm = call('weather', 'storm', s); const sph = (stm && !stm.nearMiss) ? fin(stm.phase, 0) : 0;   // the storm owns the glyph from the outer bands through landfall
    setSkyIcon(sph === STORM.LANDFALL ? 'cyclone' : sph === STORM.BANDS ? 'storm' : (s.weather && fin(s.weather.rainRate, 0) > 0) ? 'rainy' : SKY_GLYPH[ph]); E['sky-glyph'].title = sph === STORM.LANDFALL ? 'Landfall' : sph === STORM.BANDS ? 'Outer bands' : SKY_NAME[ph];
    // weather chip
    const heat = call('weather', 'heat', s) || { index: fin(s.weather && s.weather.heat, 70), advisory: false }; const river = call('weather', 'riverStage', s) || { river: 0, window: false };
    let rainTmrw = false; try { const rd = s.weather && s.weather.rainDays; if (Array.isArray(rd)) { const tm = dayOf(s) + 1; rainTmrw = rd.some(function (r) { return r === tm || (r && r.day === tm); }); } } catch (err) { rainTmrw = false; }
    let wx = Math.round(fin(heat.index, 0)) + '°'; if (rainTmrw) wx += ' · Rain tmrw'; if (river.window && fin(river.river, 0) > 0) wx += ' · River +' + fin(river.river, 0).toFixed(0) + ' ft'; 
    setText(E['chip-weather'], wx); cls(E['chip-weather'], 'warn', !!heat.advisory); cls(E['chip-weather'], 'water', !!river.window);
    // endowment
    show(E['chip-endowed'], fin(e.endowment, 0) > 0);
    // speed buttons
    const sp = fin(s.ui.speed, 1); const sk = sp + '|' + (s.setPiece ? 'sp' : '');
    if (sk !== speedKey) { speedKey = sk; for (const v in E.speedBtns) { const b = E.speedBtns[v]; const on = Number(v) === sp; b.setAttribute('aria-pressed', on ? 'true' : 'false'); cls(b, 'active', on); b.disabled = !!s.setPiece; } }
    // the Storm item's live dot (the Menu list; the panel offers precautions with no storm, so it is never disabled)
    const st = call('weather', 'storm', s); const stormOn = !!(st && !st.nearMiss && st.phase >= STORM.NAMED && st.phase <= STORM.LANDFALL);
    cls(E['btn-storm'], 'live', stormOn);
    // mute glyph
    refreshMuteButtons();
    // HUD stat fade-in (tutorial)
    const hints = (s.progress && s.progress.hints) || {};
    const pre = stage < 3 && !hints.hudShown && !hudFade;
    cls(E.stats, 'pre', pre);
    if (hudFade && !hints.hudShown && clock - hudFadeAt > 5 * L.hudStaggerMs + 600) { call('progress', 'markHint', s, 'hudShown'); hudFade = false; }
  }

  // ---------------------------------------------------------------------------
  // Objective card, speech bubble, milestones card
  // ---------------------------------------------------------------------------
  function objShowMe() { const s = stateOf(); const o = s ? call('progress', 'objective', s) : null; if (!o) return; const r = call('progress', 'showMe', s, o.id); if (r) showMe(s, r); }
  /** what the tracker shows: the active objective, else (after the chain) the nearest milestone */
  function trackerView(s, o, stage) {
    if (o) {
      const g = guideOf(o.id);
      const target = objTarget(s, o);
      let next = '';
      if (o.background && o.background.id !== o.id) next = 'Next up: ' + (o.background.title || o.background.text || '');
      else { const ms = call('progress', 'nearestMilestones', s, 1) || []; if (ms[0]) next = 'Next milestone: ' + ms[0].name + (ms[0].goal > 1 ? ' · ' + Math.round(fin(ms[0].progress, 0)) + ' / ' + ms[0].goal : ''); }
      return { id: o.id, kind: o.kind === BSU.OBJ.BACKGROUND ? 'background' : 'interrupt', kicker: o.kind === BSU.OBJ.BACKGROUND ? 'Goal · in the background' : 'Goal', title: o.title || '', text: o.text || '', why: g ? g.why : '', progress: fin(o.progress, 0), goal: fin(o.goal, 0), deadline: o.deadline, target: target, next: next, bg: (o.background && o.background.id !== o.id) ? o.background.id : '', showme: true, dismiss: call('progress', 'dismissable', s, o.id) !== false, postcard: o.id === '7' && /parade|postcard/i.test(o.text || ''), capped: o.id === '8' && /capped/i.test(o.text || '') };
    }
    // unstick pass: the gap between tutorial goals 3 and 4 (the next goal comes with the first rain, about half a minute at 1×): the card says so instead of going blank
    if (stage === 5) return { id: 'next', kind: 'wait', kicker: 'Goal', title: 'The next goal is on its way', text: 'The founders are settling in. Keep building: the next goal arrives with the first rain.', why: '', progress: 0, goal: 0, deadline: -1, target: null, next: '', bg: '', showme: false, dismiss: false, postcard: false, capped: false };
    if (stage < 6) return null;
    const ms = call('progress', 'nearestMilestones', s, 2) || []; const m = ms[0]; if (!m) return null;
    const def = ((BSU.data && BSU.data.milestones) || []).find(function (x) { return x.id === m.id; }) || {};
    return { id: 'ms:' + m.id, kind: 'milestone', kicker: 'Next milestone', title: m.name || '', text: def.text || '', why: def.reward ? '' : '', progress: fin(m.progress, 0), goal: fin(m.goal, 0), deadline: -1, target: null, next: ms[1] ? 'Then: ' + ms[1].name : '', showme: false, dismiss: false, postcard: false, capped: false };
  }
  const GOAL_TOTAL = (function () { try { return Object.keys((BSU.data && BSU.data.objectives) || {}).filter(function (k) { return /^\d+$/.test(k); }).length; } catch (e) { return 0; } })();
  function updateObjective(s) {
    const o = call('progress', 'objective', s);
    const stage = fin(call('progress', 'tutorialStage', s), 6);
    const view = trackerView(s, o, stage);
    show(E['milestones-card'], false);   // the tracker carries the nearest milestone now
    if (!view) { if (objKey !== '' || goal.id !== '') { objKey = ''; goal.id = ''; goal.open = false; goal.paused = ''; show(E['objective-card'], false); show(E['goal-pill'], false); show(E['speech-bubble'], false); } litTick(); return; }   // unstick pass: goal.id too (the objective:complete / :dismissed handlers clear objKey to force a redraw, so with no next goal the finished goal's card stayed up)
    const sp = !!s.setPiece;
    const key = view.id + '|' + view.title + '|' + view.text + '|' + view.progress + '/' + view.goal + '|' + (view.deadline >= 0 ? view.deadline : '') + '|' + (view.target || '') + '|' + view.next + '|' + (sp ? 'sp' : '') + '|' + (s.ui.tool ? s.ui.tool.id : '');
    if (key !== objKey) {
      const changed = view.id !== goal.id; goal.id = view.id;
      objKey = key; bubble.since = clock; bubble.key = '';
      const num = /^\d+$/.test(String(view.id)) ? String(view.id) : '';
      setText(E['obj-kicker'], (changed && num ? 'New goal' : view.kicker) + (num && GOAL_TOTAL ? ' · ' + num + ' of ' + GOAL_TOTAL : '')); setText(E['obj-title'], view.title); setText(E['obj-text'], view.text);
      show(E['obj-text'], !!view.text && String(view.text).replace(/\.\s*$/, '').toLowerCase() !== String(view.title).replace(/\.\s*$/, '').toLowerCase());   // U2: a text that only repeats the title stays out of the card
      setText(E['obj-why'], view.why); show(E['obj-why'], !!view.why);
      show(E['obj-prog-row'], view.goal > 1 || view.deadline >= 0);
      const frac = view.goal > 1 ? clamp(view.progress / view.goal, 0, 1) : 0;
      show(E['obj-progress'], view.goal > 1); if (view.goal > 1) { const w = Math.round(frac * 100) + '%'; if (E['obj-fill'].style.width !== w) E['obj-fill'].style.width = w; }
      const countText = view.goal > 1 ? Math.round(view.progress) + ' / ' + view.goal : (view.deadline >= 0 ? 'by ' + BSU.formatDate(view.deadline) : '');
      setText(E['obj-count'], countText);
      // unstick pass: a goal whose counter counts steps ("0 / 4" on Game Day read as "build 4 fields") says "Step 1 of 4" from the steps list (syncStepChrome); counted goals keep "3 / 5"
      gsteps.countBase = countText; gsteps.fracBase = frac; gsteps.title = view.title; gsteps.stepCounted = view.kind !== 'milestone' && view.kind !== 'wait' && call('progress', 'countsSteps', s, view.id) === true;
      gsteps.showme = !!view.showme; gsteps.pillBase = view.title + (countText ? ' · ' + countText : ''); gsteps.nextBase = view.next || '';
      refreshSteps(s, view, true); syncStepChrome(s);   // goal steps pass: the steps and the current step's one button (#btn-obj-build: "Build it" and "Show me" are folded into it where they say the same thing)
      show(E['btn-obj-dismiss'], view.dismiss && !sp);
      show(E['btn-postcard-obj'], view.postcard);
      E['obj-title'].title = view.capped ? 'Pilings lift a building 3 ft above the flood line' : '';
      show(E['obj-next'], !!view.next);
      show(E['obj-background'], false);
      E['objective-card'].dataset.kind = view.kind; E['goal-pill'].dataset.kind = view.kind;
      // the pill: "GOAL n" (or the milestone kicker) · title · count · the ring
      setText(E['gp-kicker'], num ? 'Goal ' + num : (view.kind === 'milestone' ? 'Milestone' : 'Goal')); setText(E['gp-title'], view.title);   // the count and the ring are syncStepChrome's (a step-counted goal reads "Step 2 of 4")
      syncStepChrome(s);
      call('render', 'drawPortrait', E['obj-portrait'], 0);
      if (changed && !sp && !titleOn) goalOpen(true);   // a goal change opens the card on its own (it folds after 10 s without hover)
      show(E['objective-card'], goal.open); show(E['goal-pill'], !goal.open && !sp);
    }
    else refreshSteps(s, view, false);
    litTick();
    // unstick pass: paused with nothing left to do but wait (every step done, or the next goal on its way): the card and the pill say so, with Resume
    { const isGoal = view.kind !== 'milestone' && view.kind !== 'wait';
      const pz = (fin(s.ui.speed, 1) === 0 && !sp) ? (view.kind === 'wait' ? 'The game is paused. Press Play and the next goal arrives.' : (isGoal && gsteps.list.length && !gsteps.cur) ? 'Done. The game is paused: press Play to go on.' : '') : '';
      if (fin(s.ui.speed, 1) === 0 && isGoal && clock - gsteps.at > 500) gsteps.dirty = true;   // paused: nothing ticks, so the steps are re-read here (a path drawn while paused ticks its step)
      if (pz !== goal.paused) { goal.paused = pz; setText(E['obj-paused-text'], pz); show(E['obj-paused'], !!pz); syncStepChrome(s); } }
    if (sp && goal.open) goalCollapse();
    if (goal.open && coach.step < 0 && !goal.hover && clock >= goal.until) goalCollapse();
    // the needs gauges (in the Students popover) once the Essentials tab exists (tutorial stage 4+)
    const needsOn = stage >= 4 && !sp;
    show(E['needs-strip'], needsOn); show(E['needs-empty'], !needsOn); if (needsOn) refreshNeeds(s);
    // speech bubble (inside the open card): idle 8 s → the last news line for 6 s
    const bubOn = !E['speech-bubble'].classList.contains('hidden');
    if (sp || coach.step >= 0 || !goal.open) { if (bubOn) { show(E['speech-bubble'], false); bubble.since = clock; } return; }
    if (!bubOn && clock - bubble.since >= L.bubbleIdleMs && s.ticker && s.ticker.length) {
      const line = s.ticker[s.ticker.length - 1]; const bk = line.text + '|' + line.tick;
      if (bk !== bubble.key) { bubble.key = bk; bubble.until = clock + L.bubbleMs; setText(E['speech-bubble'], line.text); show(E['speech-bubble'], true); call('render', 'drawPortrait', E['obj-portrait'], 1); }
      else bubble.since = clock;
    } else if (bubOn && clock > bubble.until) { show(E['speech-bubble'], false); bubble.since = clock; call('render', 'drawPortrait', E['obj-portrait'], 0); }
  }

  // ---------------------------------------------------------------------------
  // News (U2: state.ticker lines as snackbars; the Log panel is the history)
  // ---------------------------------------------------------------------------
  /** re-read state.ticker (progress pushes): the next update shows any new line; an open Log panel refreshes */
  M.ticker = function (state) { tk.lastLen = -1; const s = state || stateOf(); if (s && s.ui && s.ui.panel === 'log' && dom()) refreshPanel(s, 'log'); };
  function rebuildLog(s, lg) {
    if (!dom() || !s || !lg) return; clear(lg);
    const lines = (s.ticker || []).slice(-L.logMax).reverse();
    if (!lines.length) lg.appendChild(el('div', 'log-line muted', 'Nothing yet.'));
    for (const l of lines) { const d = el('div', 'log-line'); d.dataset.kind = l.kind || 'info'; d.appendChild(el('span', 'log-day', BSU.formatDate(fin(l.day, 0)))); d.appendChild(el('span', 'log-text', l.text || '')); if (Number.isFinite(l.subject) && l.subject >= 0) d.addEventListener('click', function () { const p = tileOf(l.subject); call('render', 'panToTile', p.tx, p.ty); }); lg.appendChild(d); }
  }

  // ---------------------------------------------------------------------------
  // Set pieces, perf chip, uiQueue
  // ---------------------------------------------------------------------------
  /** skip pass: Skip, then run the one tick that ends the set piece. A set piece only ends inside a sim tick, so a paused game (or one
   *  held on a decision) used to take the click and show nothing until it was unpaused. */
  function skipNow() {
    const s = stateOf(); if (!s || !s.setPiece) return false;
    call('session', 'skipSetPiece', s);
    const sp = s.setPiece;
    if (sp && fin(sp.tick, 0) >= fin(sp.len, 0) - 1) call('session', 'tick1');
    return !s.setPiece;
  }
  let fabShown = null;
  function updateSetPiece(s) {
    const sp = s.setPiece; const hasTabs = !!paletteKey.split('|')[0]; const hidePalette = !!sp || titleOn || !hasTabs || !pal.open || bm.open;   // U2: the Build sheet shows only while open
    if (hidePalette !== paletteHidden) { paletteHidden = hidePalette; show(E.palette, !hidePalette); cls(E.hud, 'no-palette', hidePalette); if (hidePalette) hideTooltip(); }   // a palette-item tooltip must not outlive the palette
    const fabOn = !sp && !titleOn && hasTabs && !pal.open && !card && !voiceOpen() && !bm.open && !menuEdit && !sheet.open && !s.ui.panel;   // the FAB hides while the Build sheet, the Menu sheet, a card or the build menu is open
    if (fabOn !== fabShown) { fabShown = fabOn; show(E['fab-build'], fabOn); }
    cls(E.hud, 'setpiece', !!sp);
    if (sp && bm.open) M.closeBuildMenu();
    const cs = sp ? call('session', 'canSkip', s) : false;   // skip pass: ask the session, which knows the owner's rule (a stub without canSkip keeps the old test)
    const skip = !!(sp && (typeof cs === 'boolean' ? cs : (sp.skippable && fin(sp.tick, 0) >= L.skipAfterTick)));
    if (skip !== skipShown) { skipShown = skip; show(E['btn-skip'], skip); }
    if (sp && s.ui.tool && !toolLocked) M.selectTool(s, null);
  }
  function updatePerf(s) {
    show(E['perfmode-chip'], !!s.ui.perfMode);
    if (!M.debug.perfHud) { if (!E['perf-chip'].classList.contains('hidden')) show(E['perf-chip'], false); return; }
    if (clock - perfAt < L.refreshMs) return; perfAt = clock;
    const pf = call('render', 'perf') || {}; setText(E['perf-chip'], fin(pf.frameMs, 0).toFixed(1) + ' ms · ' + fin(pf.drawCalls, 0) + ' draws · ' + fin(pf.agentsDrawn, 0) + ' agents · ' + fin(pf.hydroActive, 0) + ' wet · ' + fin(pf.memMB, 0) + ' MB · err ' + (BSU.errors ? BSU.errors.size : 0)); show(E['perf-chip'], true);
  }
  function drainQueue(s) {
    const q = s.progress && s.progress.uiQueue; if (!Array.isArray(q) || !q.length) return;
    const items = q.slice(); q.length = 0; const tick = tickOf(s);
    for (const e of items) {
      const a = Array.isArray(e.args) ? e.args : [];
      try {
        switch (e.kind) {
          case 'card': M.card(s, a[0], a[1]); break;
          case 'notify': if (tick - fin(e.tick, tick) <= 600 && a[0]) M.notify(s, a[0]); break;
          case 'hint': M.hint(s, a[0], a[1], a[2]); break;
          case 'introduceTab': M.introduceTab(s, a[0]); break;
          case 'selectTool': M.selectTool(s, a[0]); break;
          case 'lockTool': M.lockTool(s, a[0]); break;
          case 'closeCard': M.closeCard(a[0]); break;
          default: break;
        }
      } catch (err) { uerr('uiQueue:' + e.kind, err); }
    }
  }
  function updateGhostCosmetics() { if (shakeUntil && clock > shakeUntil) { shakeUntil = 0; cls(E['ghost-label'], 'shake', false); } }

  // ---------------------------------------------------------------------------
  // update / reset
  // ---------------------------------------------------------------------------
  function sec(name, fn, s, dt) { try { fn(s, dt); } catch (e) { uerr('update:' + name, e); } }
  /** per frame: diff the HUD against state (each section in try/catch; ≤ 1 ms) */
  M.update = function (state, dtMs) {
    if (!inited || !state || !state.ui) return;
    root = state; dtMs = fin(dtMs, 16.67); clock += dtMs;
    if (dom()) { try { const raw = M.settings().uiScale; const want = wantScale(raw); if (want !== appliedScale || (isAuto(raw) ? 'auto' : want) !== uiMode) applyScale(raw); if (clock - fitAt > 1000) { fitAt = clock; const tb = E.topbar; if (tb && fitLevel < 2 && tb.scrollWidth > tb.clientWidth + 1) fitTopbar(); } } catch (e) { /* stub */ } }
    if (titleOn) { sec('title', function (s) { refreshMuteButtons(); if (s.ui.panel) updatePanels(s); if (board.key) { board.key = ''; board.at = -1e9; show(E['board-chip'], false); } }, state, dtMs); return; }   // (unstick pass: the Board's chip belongs to the game, not the title)
    sec('queue', drainQueue, state, dtMs);
    sec('pan', heldPan, state, dtMs);
    sec('topbar', updateTopbar, state, dtMs);
    sec('hud', updateHud, state, dtMs);   // hud + zoom pass: mode + pills
    sec('scorebug', function (s) { if (typeof M.scoreBug === 'function') M.scoreBug(s); }, state, dtMs);   // ui_panels' live score bug (hidden when no game)
    sec('alert', updateAlert, state, dtMs);
    sec('board', updateBoard, state, dtMs);
    sec('objective', updateObjective, state, dtMs);
    sec('notifs', updateNotifs, state, dtMs);
    sec('toast', updateToast, state, dtMs);
    sec('cards', updateCards, state, dtMs);
    sec('inspect', function (s) { if (insp && (inspDirty || clock - inspAt >= L.refreshMs)) refreshInspect(s); }, state, dtMs);
    sec('news', updateNews, state, dtMs);
    sec('popovers', function (s) { syncPopovers(); if (popVisible('budget')) refreshMiniBudget(s); }, state, dtMs);   // U2
    sec('palette', function (s) { if (!paletteDirty && pal.open && clock - palRecoAt >= L.refreshMs) { palRecoAt = clock; if (JSON.stringify(recommend(s)) !== palRecoKey) paletteDirty = true; } if (paletteDirty) M.refreshPalette(s); else refreshPips(s); }, state, dtMs);
    sec('buildmenu', updateBuildMenu, state, dtMs);
    sec('coach', updateCoach, state, dtMs);
    sec('hint', updateHint, state, dtMs);
    sec('setpiece', updateSetPiece, state, dtMs);
    sec('panels', updatePanels, state, dtMs);
    sec('tooltip', updateTooltip, state, dtMs);
    sec('ghost', updateGhostCosmetics, state, dtMs);
    sec('undochip', updateUndoChip, state, dtMs);
    sec('perf', updatePerf, state, dtMs);
    sec('issues', updateIssues, state, dtMs);
    sec('legend', function (s) { const ov = fin(s.ui.overlay, 0); const list = (BSU.data && BSU.data.overlays) || []; for (const o of list) { const on = o.ov === ov; cls(E.ovBtns[o.ov], 'active', on); E.ovBtns[o.ov].setAttribute('aria-pressed', on ? 'true' : 'false'); } const o = list.find(function (x) { return x.ov === ov; }) || null; refreshLegend(o); const lit = E['ov-lit']; show(lit, !!o); if (o) { setText(lit, o.key); lit.title = o.name + ' overlay on (' + o.key + ' turns it off)'; } }, state, dtMs);   // U2: the filter chips, the legend and the lit chip in the bar
  };
  /** every newGame (fresh) and load: close everything, tool null, palette refresh from the new root */
  M.reset = function (state, fresh) {
    try {
      root = state || null; void fresh;
      if (state && state.ui && state.ui.settings && state.ui.settings !== migratedFor) { migratedFor = state.ui.settings; try { migrateSettings(); } catch (e) { uerr('migrateSettings', e); } }   // U2: the old hudMode / hudCollapsed keys leave on the first game that carries them
      toolLocked = false; live.down = null; live.run = []; live.runTile = -1; mcSet(live, 'IDLE');
      if (state && state.ui) { state.ui.tool = null; state.ui.panel = null; }
      sheet.open = false; dlg.prev = null; inspCollapsed = false;   // U3
      card = null; cardQueue.length = 0; toast = null; toastQueue.length = 0; for (const k in gameDecs) delete gameDecs[k]; insp = null; renaming = null; focusedInput = null; hint = null; manualAlert = null; itemHover = null; hoverKey = '';
      for (let k = notifs.length - 1; k >= 0; k--) { notifs[k].closed = true; } notifs.length = 0; snackQueue.length = 0;
      odo.cash = NaN; odo.students = NaN; odo.lastStudents = NaN; odo.holdUntil = -1; odo.deltaUntil = 0;
      tk = { seen: Math.max(0, ((state && state.ticker) || []).length - 1), lastLen: -1 };   // the latest line shows once after a load
      alertClosedKey = ''; tray.suggestOpen = false; tray.sopen = {};
      gsteps.id = ''; gsteps.list = []; gsteps.cur = null; gsteps.sig = null; gsteps.dirty = true; gsteps.day = -1; if (lit && lit.el) cls(lit.el, 'step-lit', false); lit = null;   // goal steps pass
      pops.open = null; goal.open = false; goal.id = ''; goal.paused = ''; goal.hover = false; board.key = ''; board.at = -1e9; show(E['board-chip'], false); pal.open = false; kb.in = false; kb.id = null; bm.query = ''; fabShown = null; legendKey = ''; mbAt = -1e9;   // U2
      bubble = { since: clock, until: 0, key: '' }; objKey = ''; alertKey = ''; alertAt = -1e9; msAt = -1e9; speedKey = ''; paletteKey = ''; palShownTab = ''; pipKey = ''; paletteDirty = true; capacityShown = false; skipShown = false; paletteHidden = null; hudFade = false;   // null: the first updateSetPiece re-syncs #palette and #hud.no-palette (a stale no-palette from the title / tutorial left a 0-height palette after newGame/load)
      M.debug.open = false; M.hoverTile = -1; lastGhost = null;
      tray.key = ''; tray.rows = []; tray.hadIssues = false; tray.clearAt = -1e9; heldI = false; spotToggled = false; try { if (BSU.issues) { BSU.issues.select(null); BSU.issues.spotlight(false); BSU.issues.pulse(null); } } catch (e) { /* */ }
      bm.open = false; bm.hover = null; bm.selected = null; bm.pulseId = null; bm.key = ''; bm.detailKey = ''; bm.dirty = true; needsCache = null; needsAt = -1e9; needsKey = ''; coach.step = -1; coach.armedAt = 0; coach.paused = false;
      for (const k in held) held[k] = false;
      if (dom()) {
        show(E.cards, false); clear(E.cards); show(E['decision-toast'], false); show(E.inspect, false); cls(E.hud, 'inspect-open', false); show(E['ghost-label'], false); show(E.tooltip, false); show(E.hint, false); show(E['voice-card'], false); show(E['alert-strip'], false); show(E['btn-skip'], false); show(E.palette, false); show(E['fab-build'], false); show(E['build-menu'], false); cls(E.hud, 'bm-open', false); show(E.coach, false); show(E['objective-card'], false); show(E['goal-pill'], false);
        syncPopovers(); clear(E.notifications); show(E['notif-dismiss'], false);
        for (const name in panels) { const p = panels[name]; if (p.el) show(p.el, false); }
        syncSheet();
        if (E.hud) E.hud.dataset.panel = '';
        call('render', 'ghost', null);
        if (state && state.ui) { M.refreshPalette(state); markToolDom(state); refreshMuteButtons(); }
      }
    } catch (e) { uerr('reset', e); }
  };

  // ---------------------------------------------------------------------------
  // selfTest (ARCHITECTURE §10.6): pure over a private state; emits through a recorder; no DOM writes (dry mode)
  // ---------------------------------------------------------------------------
  M.selfTest = function () {
    const A = BSU.assert; const notes = [];
    const saved = { root: root, dry: dry, toast: toast, toastQ: toastQueue.slice(), card: card, cardQ: cardQueue.slice(), focused: focusedInput, emit: M._deps.emit, debugOpen: M.debug.open, locked: toolLocked, live: { state: live.state, down: live.down, run: live.run, prev: live.prev } };
    const rec = [];
    try {
      dry = true; M._deps.emit = function (name, p) { rec.push({ name: name, p: p }); };
      const s = BSU.newState(1234); s.ui.tabsIntroduced = { essentials: true, paths: true, housing: true }; root = s;
      // 1. key table
      const keys = BSU.data.keys; const seen = new Set();
      for (const k of keys) { const id = keyId(k.key, !!k.ctrl, !!k.shift); A(!seen.has(id), 'duplicate key binding ' + id); seen.add(id); }
      const need = [' ', '1', '2', '3', 'b', 'n', 't', 'l', 'f', 'w', 'k', 'p', 'c', 'e', '-', '=', 'Tab', 'x', 'r', 'h', '.', 'Escape', 'm', 'y', '`'];
      for (const k of need) A(seen.has(keyId(k, false, false)), 'key missing: ' + k);
      A(seen.has(keyId('s', true, false)) && seen.has(keyId('z', true, false)) && seen.has(keyId('p', true, false)), 'ctrl S/Z/P present');
      A(!seen.has(keyId('q', false, false)), 'q is unbound');
      A(keymap().get(keyId('g', false, false)) === 'palette' && keymap().get(keyId('g', false, true)) === 'buildMenu', 'G toggles the Build sheet, Shift+G the full build menu');
      // UX pass helpers (pure over the private state)
      s.economy.students = 500; const nd = needsOf(s); A(nd.terms.length === 5 && nd.binding && nd.binding.build === 'dorm' && /Beds full/.test(nd.binding.text), 'needs: 500 students, no beds → Beds full → dorm (' + (nd.binding && nd.binding.text) + ')');
      const rc = recommend(s); A(rc.dorm === 'Needed', 'recommend marks the binding fix (' + JSON.stringify(rc) + ')');
      A(effectLines(rowOf('dorm')).some(function (l) { return /300 beds/.test(l); }) && effectLines(rowOf('substation')).some(function (l) { return /40 buildings/.test(l); }), 'effectLines read the effects');
      A(objTarget(s, { id: '3' }) === 'dorm' && objTarget(s, { id: '5' }) === 'substation' && objTarget(s, { id: '13' }) === null, 'objTarget picks the first unbuilt unlocked goal building');
      s.economy.students = 0;
      for (const k of keys) if (['1', '2', '3'].indexOf(k.key) >= 0 && !k.shift) A(/^speed/.test(k.action), 'digit ' + k.key + ' maps to a speed');
      // 2. machine transitions on synthetic events
      let placed = 0, runs = []; let tool = null, inspOpen = false;
      const m = M._machine({ getTool: function () { return tool; }, setTool: function (t) { tool = t; }, inspecting: function () { return inspOpen; }, inspectAt: function () { inspOpen = true; return true; }, closeInspect: function () { inspOpen = false; }, place: function () { placed++; return true; }, placeRun: function (r) { runs.push(r.slice()); } });
      A(m.state === 'IDLE', 'starts IDLE');
      m.step({ type: 'down', px: 100, py: 100, button: 0, mods: M0 }); A(m.state === 'IDLE' && m.mc.down, 'down → armed');
      m.step({ type: 'move', px: 102, py: 102, button: 0, mods: M0 }); A(m.state === 'IDLE', 'move 3 px stays armed');
      m.step({ type: 'move', px: 106, py: 104, button: 0, mods: M0 }); A(m.state === 'PANNING', 'move > 4 px → PANNING');
      m.step({ type: 'up', px: 106, py: 104, button: 0, mods: M0 }); A(m.state === 'IDLE', 'PANNING + up → IDLE');
      m.step({ type: 'down', px: 100, py: 100, button: 0, mods: M0 }); m.step({ type: 'up', px: 101, py: 100, button: 0, mods: M0 }); A(m.state === 'INSPECTING' && inspOpen, 'click → INSPECTING');
      A(m.step({ type: 'key', key: 'Escape' }) === true && m.state === 'IDLE' && !inspOpen, 'INSPECTING + Esc → IDLE');
      m.step({ type: 'tool', id: 'dorm' }); A(m.state === 'PLACING' && tool && tool.id === 'dorm', 'selectTool(dorm) → PLACING');
      A(m.step({ type: 'key', key: 'r' }) === true && tool.rot === 1, 'r rotates a rotatable row');
      m.step({ type: 'key', key: 'Escape' }); A(m.state === 'IDLE' && tool === null, 'PLACING + Esc → IDLE');
      m.step({ type: 'tool', id: 'dorm' }); m.step({ type: 'down', px: 100, py: 100, button: 0, mods: M0 }); m.step({ type: 'up', px: 100, py: 100, button: 0, mods: M0 }); A(placed === 1 && m.state === 'IDLE', 'footprint click places and returns to IDLE');
      m.step({ type: 'tool', id: 'dorm' }); m.step({ type: 'down', px: 100, py: 100, button: 2, mods: M0 }); m.step({ type: 'up', px: 101, py: 101, button: 2, mods: M0 }); A(m.state === 'IDLE' && tool === null, 'right-click ≤ 4 px cancels the tool');
      m.step({ type: 'tool', id: 'path' }); m.step({ type: 'down', px: 200, py: 110, button: 0, mods: M0 }); A(m.state === 'DRAGGING' && m.run.length === 1, 'drag row + down → DRAGGING');
      m.step({ type: 'move', px: 280, py: 132, button: 0, mods: M0 });
      const r1 = m.run.slice(); A(r1.length > 2, 'run grows');
      for (let k = 1; k < r1.length; k++) { const d = Math.abs(r1[k] - r1[k - 1]); A(d === 1 || d === W, 'run is 4-connected (step ' + k + ')'); }
      m.step({ type: 'up', px: 280, py: 132, button: 0, mods: M0 }); A(m.state === 'PLACING' && runs.length === 1 && runs[0].length === r1.length && tool && tool.id === 'path', 'DRAGGING + up → placeRun, PLACING, tool kept');
      // 3. straight line with Shift from (10,10) to (14,12) → all on ty 10
      const ln = lineRun(10 * W + 10, 12 * W + 14); A(ln.length === 5 && ln.every(function (i) { return ((i / W) | 0) === 10; }), 'Shift line keeps ty 10 (larger delta axis x)');
      // 4. Esc layer order via the live keydown in dry mode: tool → inspect → panel → card (the live game's queued cards are restored at the end)
      cardQueue.length = 0; s.ui.tool = { id: 'dorm', rot: 0, shift: false }; mcSet(live, 'PLACING'); insp = { kind: 'tile', i: 5 }; s.ui.panel = 'settings'; card = { spec: { id: 'x', title: 't', body: 'b', actions: [] }, born: 0, bornTick: 0 };
      A(M.keydown('Escape', M0) === true && s.ui.tool === null && insp !== null && s.ui.panel === 'settings', 'Esc #1 cancels the tool');
      A(M.keydown('Escape', M0) === true && insp === null && s.ui.panel === 'settings' && card, 'Esc #2 closes inspect');
      A(M.keydown('Escape', M0) === true && s.ui.panel === null && card, 'Esc #3 closes the panel');
      A(M.keydown('Escape', M0) === true && card === null, 'Esc #4 closes the card');
      // 5. decision toast
      let answered = 0; toast = null; toastQueue.length = 0; rec.length = 0;
      M.decision(s, { id: 't', text: 'x', ticks: 80, onAnswer: function () { answered++; } });
      A(rec.some(function (e) { return e.name === 'decision:open' && e.p.id === 't'; }), 'decision:open emitted');
      M.answerDecision('t', 'yes'); M.answerDecision('t', 'no');
      const closed = rec.filter(function (e) { return e.name === 'decision:closed'; });
      A(closed.length === 1 && closed[0].p.id === 't' && closed[0].p.answer === 'yes' && answered === 1, 'exactly one decision:closed{yes}; onAnswer once');
      rec.length = 0; M.decision(s, { id: 'u', ticks: 80 }); s.tick += 80; updateToast(s);
      A(rec.some(function (e) { return e.name === 'decision:closed' && e.p.id === 'u' && e.p.answer === 'default'; }) && toast === null, 'timeout resolves default');
      // 6. precedence
      M.decision(s, { id: 'v', ticks: 80 }); A(M.keydown('y', M0) === true && toast === null, 'toast captures y');
      focusedInput = {}; A(M.keydown('b', M0) === false, 'focused input: b not handled'); focusedInput = null;
      let prim = 0; card = { spec: { id: 'c', title: 't', body: 'b', actions: [{ label: 'ok', primary: true, fn: function () { prim++; } }] }, born: 0, bornTick: 0 };
      A(M.keydown('Enter', M0) === true && prim === 1 && card === null, 'card: Enter fires the primary action');
      // 7. formatMoney
      A(money(4120000) === '$4.12M' && money(340000) === '$340k' && money(-1400000) === '−$1.4M', 'formatMoney samples');
      // 8. palette visibility rule
      A(tabVisible('housing', true, 0) === false && tabVisible('housing', true, 2) === true && tabVisible('essentials', true, 0) === true && tabVisible('paths', false, 3) === false, 'tab visibility rule');
      // 9. skeleton through M.el
      if (inited) {
        const ids = ['hud', 'topbar', 'brand', 'stat-cash', 'stat-students', 'chip-capacity', 'stat-prestige', 'stat-happiness', 'stat-ecology', 'date-chip', 'stat-date', 'sky-glyph', 'chip-weather', 'speed', 'btn-alerts', 'alerts-badge', 'ov-lit', 'btn-layers', 'btn-map', 'btn-menu', 'btn-mute', 'chip-endowed', 'btn-budget', 'btn-season', 'btn-storm', 'btn-land', 'btn-almanac', 'btn-milestones', 'btn-log', 'btn-settings', 'btn-howto', 'btn-about', 'alert-strip', 'alert-icon', 'alert-text', 'alert-action', 'alert-gator', 'goal-pill', 'gp-kicker', 'gp-title', 'gp-count', 'pop-needs', 'pop-budget', 'pop-alerts', 'pop-layers', 'pop-map', 'btn-map-pin', 'mb-income', 'mb-net', 'btn-mb-open', 'minimap-wrap', 'minimap', 'minimap-viewport', 'overlay-buttons', 'legend', 'objective-card', 'obj-portrait', 'obj-title', 'obj-text', 'obj-progress', 'obj-count', 'btn-showme', 'btn-obj-dismiss', 'btn-goal-collapse', 'obj-background', 'speech-bubble', 'needs-strip', 'needs-text', 'needs-apps', 'voice-card', 'voice-dialog', 'milestones-card', 'snack-lane', 'notifications', 'notif-dismiss', 'decision-toast', 'dt-text', 'dt-countdown', 'btn-dt-yes', 'btn-dt-no', 'inspect', 'insp-title', 'insp-sub', 'btn-insp-close', 'btn-insp-collapse', 'insp-sprite', 'insp-body', 'insp-actions', 'ghost-label', 'undo-chip', 'tooltip', 'popover', 'pop-title', 'pop-next', 'palette', 'palette-tabs', 'palette-items', 'btn-bulldoze', 'btn-palette-info', 'btn-palette-close', 'fab-build', 'cards', 'menu-sheet', 'sheet-head', 'sheet-title', 'sheet-body', 'sheet-list', 'btn-sheet-back', 'btn-sheet-close', 'perf-chip', 'perfmode-chip', 'hint', 'hud-chip', 'panels', 'title', 'title-name', 'title-tag', 'btn-charter', 'btn-continue', 'title-seed', 'btn-title-settings', 'btn-title-mute', 'title-campus'];
        for (const id of ids) A(isEl(E[id]) && E[id].id === id, 'skeleton id through M.el: ' + id);
        A(E.msRows.length === 3 && E.popLines.length === L.popLines && Object.keys(E.speedBtns).length === 5 && Object.keys(E.ovBtns).length === 6, 'ms-rows, pop-lines, speed and overlay buttons exist');
      } else notes.push('skeleton check skipped (init not run)');
      // 10. cards
      let threw = false; card = null; cardQueue.length = 0;
      try { M.card(s, 'nope'); } catch (e) { threw = true; }
      A(threw && card === null, 'unknown card id → one BSU.error, nothing opens');
      M.card(s, { id: 'x', title: 't', body: 'b', actions: [] }); A(card && card.spec.id === 'x' && cardQueue.length === 0, 'spec card opens');
      M.card(s, { id: 'y', title: 't', body: 'b', actions: [] }); A(cardQueue.length === 1, 'second card queues'); M.closeCard(); A(card && card.spec.id === 'y', 'queue advances'); M.closeCard(); A(card === null, 'queue empties');
      // 11. Backquote variants toggle debug
      const d0 = M.debug.open; s.ui.panel = null;
      A(M.keydown('`', M0) === true && M.debug.open === !d0, 'backquote key toggles debug');
      A(M.keydown('Dead', { ctrl: false, shift: false, meta: false, alt: false, code: 'Backquote' }) === true && M.debug.open === d0, 'Dead + code Backquote toggles back');
      A(M.keydown('Backquote', { ctrl: false, shift: false, meta: false, alt: false, code: 'Backquote' }) === true && M.debug.open === !d0, 'Backquote name toggles');
      M.debug.open = d0;
      // 12. issue spotlight pass: I / Shift+I / Esc and the Fix action on a synthetic unpowered dorm
      if (BSU.issues) {
        const I = BSU.issues; I.reset(); s.economy.suppressCoverage = false; s.buildings = []; const dr = rowOf('dorm');
        s.buildings[0] = { id: 0, type: 'dorm', tx: 20, ty: 20, w: dr ? dr.w : 3, h: dr ? dr.h : 2, rot: 0, name: 'Test Hall', hp: 1, built: 1, builtDay: 0, pilings: false, sunk: 0, powered: false, watered: true, provider: { power: -1, water: -1 }, flooded: false, floodedSince: -1, closedUntil: -1, blackout: false, tier: 0, upgradeDoneDay: -1, ruin: false, tarp: false };
        s.plot = s.plot || {}; s.plot.founders = { tx: 20, ty: 26 }; for (let y = 22; y < 26; y++) s.tiles.surface[BSU.idx(20, y)] = BSU.SURF.PATH;
        I.invalidate(); const li = I.list(s); A(li.length >= 1 && li[0].kind === 'unpowered', 'synthetic dorm → unpowered issue');
        A(M.keydown('i', M0) === true && I.selectedId() === li[0].id && heldI === true && I.spotlight() === true, 'I selects the first issue and spotlights while held');
        keyup('i'); A(heldI === false && I.spotlight() === false, 'releasing I restores the map');
        A(M.keydown('i', { ctrl: false, shift: false, meta: false, alt: false, repeat: true }) === true && I.selectedId() === li[0].id, 'key repeat does not cycle'); keyup('i');
        A(M.keydown('I', { ctrl: false, shift: true, meta: false, alt: false }) === true && I.spotlight() === true && spotToggled, 'Shift+I toggles spotlight on');
        s.ui.tool = null; s.ui.panel = null; A(M.keydown('Escape', M0) === true && I.spotlight() === false && I.selectedId() === null, 'Esc clears the selection and the spotlight');
        A(locateKindsOf({ text: 'Tiger Hall is flooded' })[0] === 'flooded' && locateKindsOf({ text: 'A gator is on the quad' }) === null && locateKindsOf({ locate: 'power' }).length === 3 && locateKindsOf({ text: 'Saved' }) === null, 'locate kinds from a notification (gators are not issues)');
        const r = fixIssue(s, li[0]); A(r && r.ok !== false && (bm.open === true || (s.ui.tool && s.ui.tool.id === 'substation')) && I.selectedId() === li[0].id, 'Fix arms the Substation (palette card, or the build menu when no spot is in reach)'); M.closeBuildMenu(); M.selectTool(s, null);
        s.buildings = []; I.invalidate(); A(I.list(s).length === 0 && I.selectedId() === null, 'issue gone → selection gone'); I.reset();
      }
      for (const t of M._tests) { try { t(s, A); } catch (e) { throw e; } }
      return { ok: true, notes: notes.join('; ') };
    } catch (e) {
      return { ok: false, notes: (e && e.message) || String(e) };
    } finally {
      root = saved.root; dry = saved.dry; toast = saved.toast; toastQueue.length = 0; saved.toastQ.forEach(function (x) { toastQueue.push(x); }); card = saved.card; cardQueue.length = 0; saved.cardQ.forEach(function (x) { cardQueue.push(x); });
      focusedInput = saved.focused; M._deps.emit = saved.emit; M.debug.open = saved.debugOpen; toolLocked = saved.locked; insp = null;
      live.state = saved.live.state; live.down = saved.live.down; live.run = saved.live.run; live.prev = saved.live.prev; M.state = live.state;
    }
  };
})();
