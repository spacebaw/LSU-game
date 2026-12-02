'use strict';
// =============================================================================
// BAYOU STATE — progress.js (module 18) → BSU.progress
// Owner of: state.progress.* (tutorial stage, objectives + queues, milestones, timers, voice/board/failure
//           cards, set-pieces-seen, firsts, recap, hints, uiQueue) and state.ticker[] (≤ 30).
// Implements GDD §10 (tutorial §10.1, objective chain §10.2, scripted weather §10.3–10.4, milestones §10.5,
// unlocks §10.6, failure states §10.7, Founders' Day §10.8), §7.1 (Student Voice), §5.9 (Board of Regents),
// §5.6 (the timer table), §6.2 (recovery duties), §9.2/§9.4 (dates, first-warning drops), §14.3 (parade),
// §14.4 (ticker). ARCHITECTURE §5.10 API; §1 row 18: the ONLY module that scripts other modules.
// Every listener only queues; everything acts inside tick (at most one objective:offered per tick).
// Every emit goes through M._deps.emit; every sibling call is guarded (ui/render may not exist: ui calls that
// cannot be delivered are queued on state.progress.uiQueue — see docs/INTEGRATION_NOTES.md '## progress.js').
// =============================================================================
(function () {
  const BSU = window.BSU;
  const M = (BSU.progress = BSU.progress || {});
  const EV = BSU.EV, P = BSU.params, PP = P.progress, PT = P.time, PE = P.econ, PS = P.storm, PL = P.land || {}, PFILL = (P.terrain && P.terrain.fill) || {};   // L2: PL = the Land Office; L3: PFILL = Dredge & fill
  let W = 64, HGT = 64, N = 4096;
  BSU.onMap(function (m) { W = m.W; HGT = m.H; N = m.N; });   // L1: the live map size (refreshed inside BSU.setMap, before any allocation)
  const SKY = BSU.SKY, SURF = BSU.SURF, FLAG = BSU.FLAG, T = BSU.T, OBJ = BSU.OBJ, OV = BSU.OV;
  const NONE = -1;
  const TICKER_MAX = 30, UI_QUEUE_MAX = 40, DAYS_PER_YEAR = PT.daysPerYear || 120, TPD = PT.ticksPerDay || 100;

  M._deps = { emit: function (name, payload) { return BSU.events.emit(name, payload); } };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------
  function fin(v, d) { return (typeof v === 'number' && Number.isFinite(v)) ? v : d; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function emit(name, payload) { try { M._deps.emit(name, payload); } catch (e) { BSU.error('progress', 'emit:' + name, e); } }
  function mod(name) { const d = M._deps[name]; return d !== undefined ? d : BSU[name]; }
  function has(name, fn) { const m = mod(name); return !!(m && typeof m[fn] === 'function'); }
  function call(name, fn) {
    const m = mod(name);
    if (!m || typeof m[fn] !== 'function') return undefined;
    const args = Array.prototype.slice.call(arguments, 2);
    try { return m[fn].apply(m, args); } catch (e) { BSU.error('progress', name + '.' + fn, e); return undefined; }
  }
  function data() { return mod('data') || BSU.data || {}; }
  function catalog() { return data().catalog || {}; }
  function today(state) { return fin(state && state.calendar && state.calendar.day, 0) | 0; }
  function yearOf(day) { return Math.floor(Math.max(0, day) / DAYS_PER_YEAR) + 1; }
  function parts(day) { return BSU.dayParts(day); }
  /** absolute day of 'Mon D' in the given year (-1 when unparsable) */
  function dateDay(str, year) { const d = BSU.dateToDay(str, year); return Number.isFinite(d) ? d : NONE; }
  /** the next absolute day ≥ day on which 'Mon D' falls */
  function nextDate(str, day) { let d = dateDay(str, yearOf(day)); if (d < 0) return NONE; if (d < day) d = dateDay(str, yearOf(day) + 1); return d; }
  function students(state) { return fin(state.economy && state.economy.students, 0); }
  function prestige(state) { return fin(state.economy && state.economy.prestige, 0); }
  function happiness(state) { return fin(state.economy && state.economy.happiness, 0); }
  function ecology(state) { const v = call('wildlife', 'ecology', state); return fin(v, fin(state.wildlife && state.wildlife.ecology, 0)); }
  function blist(state, type) { const r = call('buildings', 'list', state, type); if (Array.isArray(r)) return r; const out = []; for (const b of (state.buildings || [])) if (b && (!type || b.type === type)) out.push(b); return out; }
  function bhas(state, type, minTier) { const r = call('buildings', 'has', state, type, minTier); if (typeof r === 'boolean') return r; for (const b of blist(state, type)) if (b.built >= 1 && !b.ruin && (b.tier || 0) >= (minTier || 0)) return true; return false; }
  function bcount(state, type) { return blist(state, type).length; }
  function complete(b) { return !!b && b.built >= 1 && !b.ruin; }
  function footTiles(b) { return BSU.footprintTiles(b.tx, b.ty, b.w, b.h); }
  function cheb(ax, ay, bx, by) { return Math.max(Math.abs(ax - bx), Math.abs(ay - by)); }
  function tileCheb(i, j) { return cheb(i % W, (i / W) | 0, j % W, (j / W) | 0); }
  function fmt(text, fields) {
    if (!fields) return text;
    return String(text).replace(/\{(\w+)\}/g, function (m, k) { return (k in fields) ? String(fields[k]) : m; });
  }
  function money(n) { return typeof BSU.formatMoney === 'function' ? BSU.formatMoney(n) : '$' + n; }
  function num(n) { return (Math.round(fin(n, 0))).toLocaleString('en-US'); }
  function isWater(state, i) { const ty = state.tiles.type[i]; return ty === T.OPEN_WATER || ty === T.BAYOU; }
  function coveLowest(state) {
    const cove = (state.plot && state.plot.cove) || [];
    if (!cove.length) return NONE;
    let best = cove[0]; for (const i of cove) if (state.tiles.elev[i] < state.tiles.elev[best]) best = i;
    return best;
  }
  function coveCenter(state) {
    const cove = (state.plot && state.plot.cove) || [];
    if (!cove.length) { const f = state.plot && state.plot.founders; return f ? { tx: f.tx, ty: f.ty + 6 } : { tx: W >> 1, ty: HGT >> 1 }; }
    let sx = 0, sy = 0; for (const i of cove) { sx += i % W; sy += (i / W) | 0; }
    return { tx: Math.round(sx / cove.length), ty: Math.round(sy / cove.length) };
  }
  function foundersFront(state) { const f = state.plot && state.plot.founders; return f ? { tx: f.tx + 1, ty: f.ty + 3 } : { tx: W >> 1, ty: HGT >> 1 }; }

  // ---------------------------------------------------------------------------
  // Timer registry (canonical; identical to economy.md / GDD §5.6)
  // ---------------------------------------------------------------------------
  const EFFECT_TIMERS = ['rivalrySpirit', 'insurance', 'lobby', 'researchPush', 'recruitingTrip', 'summerSession', 'tuitionLock', 'tuitionFreezeApplicants',
    'tuitionHike', 'austerityUpkeep', 'noConstruction', 'probation', 'biblicalApplicants', 'voiceApplicants', 'pilingsDiscount', 'pilingsDiscountYear',
    'postUpkeepHalf', 'researchBonus', 'undefeatedDonations', 'rivalryDonations', 'cajunNavy', 'voiceTeamRating', 'voiceTailgate', 'voicePoboy',
    'voiceHeatIllness', 'voiceFoggerWaiver', 'voiceCypressLine', 'zydecoFriday', 'voiceParking'];
  M.TIMER_IDS = Object.freeze(BSU.HAPPINESS_TIMERS.concat(EFFECT_TIMERS));
  const TIMER_SET = new Set(M.TIMER_IDS);
  const GRANT_IDS = new Set(['1', '2', '3', '4', '5', '6', '7', '9', '10', '11']);
  const TUTORIAL_IDS = ['1', '2', '3', '4', '5'];
  const FILLER_LINES = [12, 40, 33];

  // ---------------------------------------------------------------------------
  // Private context (closure; rebuilt in reset; self-heals on a foreign root)
  // ---------------------------------------------------------------------------
  let C = null;
  function freshCtx(state) {
    return {
      root: state, pendingEvents: [], tileDirty: false, ringDirty: false, dirty: true, unlockDirty: true,
      stageEntered: -1, swoop: null, charterShown: false, cellTick: NONE, cellQueuedTick: NONE, cellEndTick: NONE, pooledNotified: false,
      awaitFounding: false, parade: null, paradeWanted: NONE, gradWanted: NONE, gradStartTick: NONE, lastGraduates: 0,
      lastSky: NONE, trig: {}, warning: null, unlockSet: null, unlockDay: NONE, nearest: null, nearestDay: NONE,
      relocCount: {}, relocMonth: NONE, burrowAlt: false, shelterOk: true, lastReport: null, lastStormCat: 0, lastStormName: '',
      stockedSeen: 0, offeredThisTick: false, zydecoDay: NONE, heatDay: NONE, desireDay: NONE, desirePending: null, desireRuns: 0, obj11Text: '', firstGatorTile: NONE, worstMosqTile: NONE,
      foundingIds: null, foundingAdded: 0,
      lastGatorEnterDay: NONE, receiverTick: NONE
    };
  }
  function ctx(state) { if (!C || C.root !== state) C = freshCtx(state); return C; }
  /** camera pass: the scripted camera moves (charter swoop, the founding follow) run only when render.autoCamera is on (off by default) */
  function autoCam() { const R = BSU.render; return !!(R && R.autoCamera === true); }
  function pr(state) { return state.progress; }
  function lazyKeys(state) {
    const p = pr(state);
    if (!p.objectives || typeof p.objectives !== 'object') p.objectives = {};
    for (const id of BSU.OBJECTIVE_IDS) if (!p.objectives[id]) p.objectives[id] = { state: 'locked', progress: 0, goal: 0, since: NONE, deadlineDay: NONE, text: '' };
    if (!p.milestones || typeof p.milestones !== 'object') p.milestones = {};
    for (const id of BSU.MILESTONES) if (!p.milestones[id]) p.milestones[id] = { earned: false, day: NONE };
    if (!Array.isArray(p.timers)) p.timers = [];
    if (!Array.isArray(p.voiceCards)) p.voiceCards = [];
    if (!Array.isArray(p.boardCards)) p.boardCards = [];
    if (!Array.isArray(p.interruptQueue)) p.interruptQueue = [];
    if (!Array.isArray(p.backgroundQueue)) p.backgroundQueue = [];
    if (!p.failure || typeof p.failure !== 'object') p.failure = { bankruptcy: 0, receiverUntilDay: NONE, probation: false, underwaterDays: 0 };
    if (p.failure.pendingKind === undefined) p.failure.pendingKind = null;
    if (typeof p.failure.receiver !== 'boolean') p.failure.receiver = false;
    if (typeof p.failure.watch !== 'boolean') p.failure.watch = false;   // unstick pass: left receivership still short every month (the standing warning)
    if (p.failure.brief === undefined) p.failure.brief = null;   // unstick pass: what the Board found and did on the day it took over ({day, cash, income, costs, wrote, cuts, speedBefore, autoRepairBefore})
    if (!p.setPiecesSeen) p.setPiecesSeen = { landfall: false, game: false, parade: false, graduation: false, spring: false };
    if (typeof p.setPiecesSeen.spring !== 'boolean') p.setPiecesSeen.spring = false;   // PLAN_FOOTBALL pass C: the Spring Game set piece (older saves)
    if (!p.firsts) p.firsts = { gatorDay: NONE, mosquitoDay: NONE, floodDay: NONE, cellDay: NONE };
    if (!p.hints || typeof p.hints !== 'object') p.hints = {};
    if (!Number.isFinite(p.forceFirefliesDay)) p.forceFirefliesDay = NONE;
    if (typeof p.drainedEver !== 'boolean') p.drainedEver = false;
    if (!Array.isArray(p.uiQueue)) p.uiQueue = [];
    if (!Number.isFinite(p.skeeterStreak)) p.skeeterStreak = 0;
    if (!Number.isFinite(p.paradeYear)) p.paradeYear = NONE;
    if (typeof p.achievementsWhileDebug !== 'boolean') p.achievementsWhileDebug = false;
    if (p.card === undefined) p.card = null;
    if (p.background === undefined) p.background = null;
    if (p.recap === undefined) p.recap = null;
    if (!Array.isArray(state.ticker)) state.ticker = [];
  }

  // ---------------------------------------------------------------------------
  // UI routing: call BSU.ui when present, else queue on state.progress.uiQueue (plain data only)
  // ---------------------------------------------------------------------------
  function plain(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined) return null;
    if (typeof v === 'function') return undefined;
    if (typeof v !== 'object') return (typeof v === 'number' && !Number.isFinite(v)) ? 0 : v;
    if (depth > 4) return null;
    if (Array.isArray(v)) { const a = []; for (const x of v) { const y = plain(x, depth + 1); if (y !== undefined) a.push(y); } return a; }
    const o = {};
    for (const k of Object.keys(v)) { const y = plain(v[k], depth + 1); if (y !== undefined) o[k] = y; }
    return o;
  }
  function uiQueue(state, kind, args) {
    const q = pr(state).uiQueue;
    if (kind === 'introduceTab') { for (const e of q) if (e.kind === kind && e.args[0] === args[0]) return; }
    q.push({ kind: kind, tick: fin(state.tick, 0), day: today(state), args: plain(args) || [] });
    while (q.length > UI_QUEUE_MAX) {   // evict the oldest notify first; introduceTab/card/hint/selectTool entries survive
      let k = -1; for (let i = 0; i < q.length; i++) if (q[i].kind === 'notify') { k = i; break; }
      q.splice(k >= 0 ? k : 0, 1);
    }
  }
  /** ui.<fn>(state, ...args) when ui has it, else queued for ui to drain (INTEGRATION_NOTES '## progress.js') */
  function ui(state, fn) {
    const args = Array.prototype.slice.call(arguments, 2);
    if (has('ui', fn)) { const r = call.apply(null, ['ui', fn, state].concat(args)); return r === undefined ? true : r; }
    uiQueue(state, fn, args);
    return false;
  }
  function notify(state, spec) { ui(state, 'notify', spec); }
  function audio(id) { call('audio', 'play', id); }

  // ---------------------------------------------------------------------------
  // Ticker (§14.4)
  // ---------------------------------------------------------------------------
  function lastTickerDay(state) { const t = state.ticker; return t.length ? fin(t[t.length - 1].day, NONE) : NONE; }
  /** push a ticker line: a §14.4 line number (1-based) with {fields}, or raw text */
  M.ticker = function (state, textOrLineNo, fields, kind, subject) {
    try {
      lazyKeys(state);
      let text, k = kind;
      if (typeof textOrLineNo === 'number') {
        const lines = data().ticker || [];
        const n = textOrLineNo | 0;
        text = fmt(lines[n - 1] || '', fields);
        if (!k) k = (data().tickerKinds || {})[n] || 'info';
      } else text = fmt(String(textOrLineNo), fields);
      if (!text) return;
      if (!k) k = 'info';
      const line = { day: today(state), tick: fin(state.tick, 0), text: text, subject: Number.isFinite(subject) ? subject | 0 : NONE, kind: k };
      state.ticker.push(line);
      while (state.ticker.length > TICKER_MAX) state.ticker.shift();
      emit(EV.UI_TICKER, { text: text, kind: k, subject: line.subject });
    } catch (e) { BSU.error('progress', 'ticker', e); }
  };
  function tick1Filler(state) {
    const r = BSU.rng.sim;
    const pool = FILLER_LINES.slice();
    if (bhas(state, 'water_tower')) pool.push(32);
    if (bhas(state, 'bell_tower') && state.sky && state.sky.phase === SKY.NIGHT) pool.push(38);
    if (fin(state.weather && state.weather.fog, 0) > 0 && state.sky && state.sky.phase === SKY.DAWN) pool.push(15);
    M.ticker(state, pool[r.int(pool.length)]);
  }

  // ---------------------------------------------------------------------------
  // Timers (D23)
  // ---------------------------------------------------------------------------
  /** add/replace a timer; untilDay = -1 when days is Infinity or < 0 (open-ended); voiceApplicants accumulates */
  M.addTimer = function (state, id, value, days, meta) {
    try {
      lazyKeys(state);
      id = String(id);   // any id is accepted (callers' test ids included); the registry rule covers the ids THIS module adds (selfTest scans them)
      const v = fin(value, 0);
      const day = today(state);
      const d = (days === Infinity || days === undefined || days === null || !Number.isFinite(days) || days < 0) ? NONE : Math.floor(days);
      const untilDay = d < 0 ? NONE : day + d;
      const list = pr(state).timers;
      let t = null;
      for (const x of list) if (x && x.id === id) { t = x; break; }
      if (t) {
        t.value = (id === 'voiceApplicants') ? fin(t.value, 0) + v : v;
        t.untilDay = untilDay;
        if (meta !== undefined) t.meta = plain(meta);
      } else {
        t = { id: id, untilDay: untilDay, value: v };
        if (meta !== undefined && meta !== null) t.meta = plain(meta);
        list.push(t);
      }
      if (id === 'brownout') M.ticker(state, 16);
      if (id === 'noParking') M.ticker(state, 36);
      emit(EV.TIMER_ADDED, { id: id, value: t.value, untilDay: untilDay });
    } catch (e) { BSU.error('progress', 'addTimer', e); }
  };
  M.removeTimer = function (state, id) {
    try {
      const list = pr(state).timers;
      for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].id === id) list.splice(i, 1);
    } catch (e) { BSU.error('progress', 'removeTimer', e); }
  };
  M.timer = function (state, id) {
    const list = state && state.progress && state.progress.timers;
    if (!Array.isArray(list)) return null;
    for (const t of list) if (t && t.id === id) return t;
    return null;
  };
  M.timers = function (state) { const list = state && state.progress && state.progress.timers; return Array.isArray(list) ? list : []; };
  function timerActive(state, id) { const t = M.timer(state, id); return !!t && (t.untilDay === NONE || t.untilDay > today(state)); }
  function expireTimers(state) {
    const day = today(state), list = pr(state).timers;
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i];
      if (!t) { list.splice(i, 1); continue; }
      if (!Number.isFinite(t.untilDay)) t.untilDay = NONE;
      if (t.untilDay >= 0 && t.untilDay <= day) { list.splice(i, 1); emit(EV.TIMER_EXPIRED, { id: t.id, value: t.value, untilDay: t.untilDay }); }
    }
  }
  function daysUntil(state, dateStr) { const d = nextDate(dateStr, today(state)); return d < 0 ? NONE : Math.max(1, d - today(state)); }

  // ---------------------------------------------------------------------------
  // Unlocks (§10.6; the single owner of the condition phrasing, D52)
  // ---------------------------------------------------------------------------
  /** evaluate an Unlock object ({students, prestige, ecology, milestone, building, tier, any}) against state */
  M.unlockOk = function (state, u) {
    try {
      if (!u || typeof u !== 'object' || !state) return true;
      if (Array.isArray(u.any)) { let ok = false; for (const alt of u.any) if (M.unlockOk(state, alt)) { ok = true; break; } if (!ok) return false; }
      if (Number.isFinite(u.students) && students(state) < u.students) return false;
      if (Number.isFinite(u.prestige) && prestige(state) < u.prestige) return false;
      if (Number.isFinite(u.ecology) && ecology(state) < u.ecology) return false;
      if (typeof u.milestone === 'string' && u.milestone && !M.earned(state, u.milestone)) return false;
      if (typeof u.building === 'string' && u.building && !bhas(state, u.building, fin(u.tier, 0))) return false;
      return true;
    } catch (e) { BSU.error('progress', 'unlockOk', e); return false; }
  };
  M.unlocked = function (state, id) {
    const row = catalog()[id];
    if (!row) return false;
    return M.unlockOk(state, row.unlock);
  };
  function lowerFirst(s) { return s ? s.charAt(0).toLowerCase() + s.slice(1) : s; }
  function upperFirst(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  /** "a Practice Field", "an Earthen Levee", "The Bell Tower" (a name that carries its own article keeps it) */
  function aName(name) { name = String(name || ''); return /^the /i.test(name) ? name : (/^[aeiou]/i.test(name) ? 'an ' : 'a ') + name; }
  function reasonParts(state, u) {
    const out = [];
    if (!u) return out;
    if (Number.isFinite(u.students) && students(state) < u.students) out.push('Reach ' + num(u.students) + ' students');
    if (Number.isFinite(u.prestige) && prestige(state) < u.prestige) out.push('Prestige ' + num(u.prestige));
    if (Number.isFinite(u.ecology) && ecology(state) < u.ecology) out.push('Ecology ' + num(u.ecology));
    if (u.milestone && !M.earned(state, u.milestone)) { const m = (data().milestones || []).find(function (x) { return x.id === u.milestone; }); out.push('Earn ' + (m ? m.name : u.milestone)); }
    if (u.building && !bhas(state, u.building, fin(u.tier, 0))) {
      const row = catalog()[u.building], name = row ? row.name : u.building;
      // goal steps pass: a tier is an UPGRADE of a building, not something in the Build sheet ("Build the Bayou Field" named nothing a player could find)
      const tr = (fin(u.tier, 0) > 0 && row && Array.isArray(row.tiers)) ? row.tiers.find(function (t) { return t.tier === u.tier; }) : null;
      if (tr) out.push(bcount(state, u.building) > 0 ? 'Upgrade the ' + name + ' to ' + tr.name : 'Build ' + aName(name) + ', then upgrade it to ' + tr.name);
      else out.push('Build the ' + name);
    }
    if (Array.isArray(u.any) && !u.any.some(function (alt) { return M.unlockOk(state, alt); })) {
      const alts = [];
      for (const alt of u.any) { const ps = reasonParts(state, alt); if (ps.length) alts.push(ps.join(' and ')); }
      if (alts.length) out.push(alts.map(function (s, i) { return i ? lowerFirst(s) : s; }).join(' or '));
    }
    return out;
  }
  /** human condition text for a LOCKED row ('' when unlocked) */
  M.unlockReason = function (state, id) {
    try {
      const row = catalog()[id];
      if (!row) return 'Unknown building';
      if (M.unlockOk(state, row.unlock)) return '';
      const ps = reasonParts(state, row.unlock);
      return ps.length ? ps.map(function (s, i) { return i ? lowerFirst(s) : s; }).join(' and ') : 'Locked';
    } catch (e) { BSU.error('progress', 'unlockReason', e); return 'Locked'; }
  };
  /**
   * goal steps pass: the unmet parts of an Unlock as live "what it takes (what you have)" strings, [] when it is met:
   * "1,500 students (you have 1,240)", "Prestige 30 (you have 22)", "Bayou Field (upgrade the Practice Field)", "the Fortress Bayou milestone".
   * Used by buildings.upgradeQuote and by goalSteps; unlockReason stays the one-line imperative for the Build sheet.
   */
  M.unlockNeeds = function (state, u) {
    const out = [];
    try {
      if (!u || typeof u !== 'object' || !state) return out;
      if (Number.isFinite(u.students) && students(state) < u.students) out.push(num(u.students) + ' students (you have ' + num(Math.floor(students(state))) + ')');
      if (Number.isFinite(u.prestige) && prestige(state) < u.prestige) out.push('Prestige ' + num(u.prestige) + ' (you have ' + num(Math.floor(prestige(state))) + ')');
      if (Number.isFinite(u.ecology) && ecology(state) < u.ecology) out.push('Ecology ' + num(u.ecology) + ' (you have ' + num(Math.floor(ecology(state))) + ')');
      if (typeof u.milestone === 'string' && u.milestone && !M.earned(state, u.milestone)) { const m = (data().milestones || []).find(function (x) { return x.id === u.milestone; }); out.push('the ' + (m ? m.name : u.milestone) + ' milestone'); }
      if (typeof u.building === 'string' && u.building && !bhas(state, u.building, fin(u.tier, 0))) {
        const row = catalog()[u.building], name = row ? row.name : u.building;
        const tr = (fin(u.tier, 0) > 0 && row && Array.isArray(row.tiers)) ? row.tiers.find(function (t) { return t.tier === u.tier; }) : null;
        if (tr) out.push(tr.name + ' (' + (bcount(state, u.building) > 0 ? 'upgrade the ' + name : 'build ' + aName(name) + ' and upgrade it') + ')');
        else out.push(bcount(state, u.building) > 0 ? 'the ' + name + ', finished' : aName(name));
      }
      if (Array.isArray(u.any) && u.any.length && !u.any.some(function (alt) { return M.unlockOk(state, alt); })) {
        const alts = [];
        for (const alt of u.any) { const ps = M.unlockNeeds(state, alt); if (ps.length) alts.push(ps.join(' and ')); }
        if (alts.length) out.push(alts.join(', or '));
      }
    } catch (e) { BSU.error('progress', 'unlockNeeds', e); }
    return out;
  };
  /** goal steps pass: '' when `cost` can be paid (cash plus what is left of the loan line), else "$8M (you have $3.2M + $2M loan line)" */
  M.cashNeed = function (state, cost) {
    try {
      const e = (state && state.economy) || {}, cash = fin(e.cash, 0), line = Math.max(0, fin(e.loanLimit, fin(PE.loanLimit, 0)));
      cost = fin(cost, 0);
      if (!(cost > 0) || cash - cost >= -line) return '';
      const left = Math.max(0, line + Math.min(0, cash));
      return money(cost) + ' (you have ' + money(Math.max(0, cash)) + (left > 0 ? ' + ' + money(left) + ' loan line' : '') + ')';
    } catch (e) { BSU.error('progress', 'cashNeed', e); return ''; }
  };
  function unlockedIds(state) {
    const ids = [];
    const list = data().catalogList || [];
    for (const row of list) if (M.unlockOk(state, row.unlock)) ids.push(row.id);
    return ids;
  }
  function refreshUnlocks(state, c, emitChanges) {
    const now = unlockedIds(state);
    const prev = c.unlockSet;
    c.unlockSet = new Set(now);
    c.unlockDirty = false;
    if (!prev || !emitChanges) return;
    const fresh = now.filter(function (id) { return !prev.has(id); });
    if (fresh.length) emit(EV.UNLOCK_CHANGED, { ids: fresh });
  }

  // ---------------------------------------------------------------------------
  // Milestones (§10.5)
  // ---------------------------------------------------------------------------
  const MG = PP.milestoneGoals || {};
  function floodwallTiles(state, boundaryOnly, H) {
    let n = 0;
    if (boundaryOnly) { const b = call('buildings', 'boundaryLevees', state, H); if (Array.isArray(b)) for (const i of b) if (state.tiles.crest[i] === 12) n++; return n; }
    const crest = state.tiles.crest; for (let i = 0; i < N; i++) if (crest[i] === 12) n++;
    return n;
  }
  function pumpInsideRing(state, H) {
    const gaps = call('buildings', 'gaps', state, H) || { reachedBuildings: [] };
    const reached = new Set(gaps.reachedBuildings || []);
    for (const b of blist(state, 'pump')) if (complete(b) && !reached.has(b.id) && fin(call('buildings', 'effective', state, b.id), 1) > 0) return true;
    return false;
  }
  function otherExclusiveThisYear(state, otherId) {
    const m = pr(state).milestones[otherId];
    return !!(m && m.earned && yearOf(m.day) === yearOf(today(state)));
  }
  /** L3: marsh tiles Dredge & Fill has turned to dry ground (state.fill.done, kept by buildings) */
  function filledTiles(s) { return fin(s && s.fill && s.fill.done, 0); }
  /** colleges pass: the college rows = the 15 new colleges (rows 49-63) + Engineering Hall and the Coastal Studies Institute (their colleges' buildings); Library, ROTC and the venues are counted among the 15 / not at all */
  function collegeRows() { const L = (data().catalogList || []); return L.filter(function (r) { return (r.n >= 49 && r.n <= 63) || r.id === 'engineering' || r.id === 'coastal_institute'; }); }
  function collegesBuilt(s) { let n = 0; for (const r of collegeRows()) if (bcount(s, r.id) > 0) n++; return n; }
  const MILESTONE_COND = {
    chartered: null, welcome: null, cajunEngineer: null, wetFeet: null, stormChaser: null, eyeOfTheStorm: null, sunbather: null,
    bayouField: null, nightFalls: null, geauxBeatMagnolia: null, undefeated: null, bigBoil: null, throwMeSomethin: null, skeeterBeater: null,
    firstBell: function (s) { return students(s) >= fin(MG.firstBell, 600); },
    highAndDry: function (s) { const H = fin(MG.highAndDryH, 8); if (!call('buildings', 'ringClosed', s, H)) return false; const g = call('buildings', 'gaps', s, H); if (g && g.gaps && g.gaps.length) return false; return pumpInsideRing(s, H); },
    gatorWrangler: function () { return false; },   // retired (calm alerts + ambient gators pass): never earned, hidden in the panel
    greenAndGold: function (s) { const g = MG.greenAndGold || {}; return ecology(s) >= fin(g.ecology, 70) && students(s) >= fin(g.students, 3000); },
    fortressBayou: function (s) { const g = MG.fortressBayou || {}; if (otherExclusiveThisYear(s, 'livingWithWater')) return false; return !!call('buildings', 'ringClosed', s, fin(g.H, 12)) && floodwallTiles(s, true, fin(g.H, 12)) >= fin(g.floodwalls, 40); },
    livingWithWater: function (s) { const g = MG.livingWithWater || {}; if (otherExclusiveThisYear(s, 'fortressBayou')) return false; return ecology(s) >= fin(g.ecology, 75) && students(s) >= fin(g.students, 2000) && floodwallTiles(s, false) <= fin(g.floodwallMax, 10); },
    lightsAreOn: function (s) { return bhas(s, 'bell_tower'); },
    sinkingFeeling: function (s) { for (const b of blist(s)) if (fin(b.sunk, 0) >= fin(MG.sinkingFeeling, 1)) return true; return false; },
    rebuiltFromTheRoux: function (s) { return fin(pr(s).failure.bankruptcy, 0) > 0 && prestige(s) >= fin(MG.rebuiltFromTheRoux, 50); },
    flagship: function (s) { const g = MG.flagship || {}; return students(s) >= fin(g.students, 10000) && prestige(s) >= fin(g.prestige, 60); },
    laissez: function (s) { const g = MG.laissez || {}; return students(s) >= fin(g.students, 20000) && prestige(s) >= fin(g.prestige, 85) && ecology(s) >= fin(g.ecology, 50); },
    untouched: function (s) { return M.earned(s, 'flagship') && !pr(s).drainedEver; },
    landBaron: function (s) { return fin(call('land', 'count', s), 0) >= fin(PL.landBaron, 5); },   // L2
    reclaimed: function (s) { return filledTiles(s) >= fin(PFILL.reclaimed, 50); },   // L3
    fiveColleges: function (s) { return collegesBuilt(s) >= fin(MG.fiveColleges, 5); },   // colleges pass
    fullCurriculum: function (s) { const n = collegeRows().length; return n > 0 && collegesBuilt(s) >= n; }   // colleges pass: every college stands
  };
  const MILESTONE_PROGRESS = {
    fiveColleges: function (s) { return { progress: Math.min(collegesBuilt(s), fin(MG.fiveColleges, 5)), goal: fin(MG.fiveColleges, 5) }; },   // colleges pass
    fullCurriculum: function (s) { return { progress: collegesBuilt(s), goal: collegeRows().length }; },
    reclaimed: function (s) { return { progress: filledTiles(s), goal: fin(PFILL.reclaimed, 50) }; },   // L3
    landBaron: function (s) { return { progress: fin(call('land', 'count', s), 0), goal: fin(PL.landBaron, 5) }; },   // L2
    firstBell: function (s) { return { progress: students(s), goal: fin(MG.firstBell, 600) }; },
    gatorWrangler: function () { return { progress: 0, goal: fin(MG.gatorWrangler, 10) }; },
    greenAndGold: function (s) { const g = MG.greenAndGold || {}; return { progress: Math.min(ecology(s) / fin(g.ecology, 70), students(s) / fin(g.students, 3000)), goal: 1 }; },
    fortressBayou: function (s) { const g = MG.fortressBayou || {}; return { progress: floodwallTiles(s, false), goal: fin(g.floodwalls, 40) }; },
    livingWithWater: function (s) { const g = MG.livingWithWater || {}; return { progress: Math.min(ecology(s) / fin(g.ecology, 75), students(s) / fin(g.students, 2000)), goal: 1 }; },
    flagship: function (s) { const g = MG.flagship || {}; return { progress: Math.min(students(s) / fin(g.students, 10000), prestige(s) / fin(g.prestige, 60)), goal: 1 }; },
    laissez: function (s) { const g = MG.laissez || {}; return { progress: Math.min(students(s) / fin(g.students, 20000), prestige(s) / fin(g.prestige, 85)), goal: 1 }; },
    rebuiltFromTheRoux: function (s) { return { progress: fin(pr(s).failure.bankruptcy, 0) > 0 ? prestige(s) : 0, goal: fin(MG.rebuiltFromTheRoux, 50) }; },
    skeeterBeater: function (s) { return { progress: fin(pr(s).skeeterStreak, 0), goal: 10 }; },
    highAndDry: function (s) { return { progress: call('buildings', 'ringClosed', s, fin(MG.highAndDryH, 8)) ? (pumpInsideRing(s, fin(MG.highAndDryH, 8)) ? 2 : 1) : 0, goal: 2 }; },
    untouched: function (s) { return { progress: pr(s).drainedEver ? 0 : (M.earned(s, 'flagship') ? 1 : 0.5), goal: 1 }; }
  };
  function milestoneRow(id) { return (data().milestones || []).find(function (m) { return m.id === id; }) || { id: id, name: id, text: '', reward: {} }; }
  /** {progress, goal, text} for the Milestones panel and nearestMilestones */
  M.milestoneProgress = function (state, id) {
    try {
      const row = milestoneRow(id);
      if (M.earned(state, id)) return { progress: 1, goal: 1, text: row.text };
      const f = MILESTONE_PROGRESS[id];
      if (f) { const r = f(state); return { progress: clamp(fin(r.progress, 0), 0, fin(r.goal, 1)), goal: fin(r.goal, 1), text: row.text }; }
      return { progress: 0, goal: 1, text: row.text };
    } catch (e) { BSU.error('progress', 'milestoneProgress', e); return { progress: 0, goal: 1, text: '' }; }
  };
  M.earned = function (state, id) { const m = state && state.progress && state.progress.milestones && state.progress.milestones[id]; return !!(m && m.earned); };
  function applyMilestoneReward(state, id, reward, meta) {
    const cash = fin(reward.cash, fin((PP.milestoneCash || {})[id], 0));
    const pres = fin(reward.prestige, fin((PP.milestonePrestige || {})[id], 0));
    if (cash > 0) call('economy', 'post', state, 'grants', cash, { note: milestoneRow(id).name });
    if (pres !== 0) call('economy', 'bump', state, 'prestige', pres, 'milestone:' + id);
    const ME = PP.milestoneEffects || {};
    switch (reward.effect) {
      case 'pilingsDiscount': M.addTimer(state, 'pilingsDiscount', fin(ME.wetFeetDiscount, 0.25), NONE, meta || null); break;
      case 'postUpkeepHalf': M.addTimer(state, 'postUpkeepHalf', fin(ME.wranglerUpkeep, 0.5), NONE); break;
      case 'sunbather': M.addTimer(state, 'sunbather', fin((PE.timers || {}).sunbather && PE.timers.sunbather.value, 1), fin(ME.sunbatherDays, 30)); break;
      case 'undefeatedDonations': M.addTimer(state, 'undefeatedDonations', 1.5, fin(ME.undefeatedDonationDays, 120)); break;
      case 'bigBoil': M.addTimer(state, 'bigBoil', fin((PE.timers || {}).bigBoil && PE.timers.bigBoil.value, 3), fin(ME.bigBoilDays, 10)); break;
      case 'researchBonus': M.addTimer(state, 'researchBonus', 0.10, NONE); break;
      case 'pilingsDiscountYear': M.addTimer(state, 'pilingsDiscountYear', fin(ME.sinkingDiscount, 0.25), fin(ME.sinkingDays, 120)); break;
      default: break;   // goldRing / titleCampus: render reads earned()
    }
  }
  /** award a milestone once (no-op while the debug panel is open) */
  M.achieve = function (state, id, meta) {
    try {
      lazyKeys(state);
      const p = pr(state);
      if (p.achievementsWhileDebug) return;
      const m = p.milestones[id];
      if (!m) { BSU.error('progress', 'achieve', new Error('unknown milestone ' + id)); return; }
      if (m.earned) return;
      m.earned = true; m.day = today(state);
      const row = milestoneRow(id);
      applyMilestoneReward(state, id, row.reward || {}, meta);
      emit(EV.MILESTONE_EARNED, { id: id, name: row.name, reward: row.reward || {} });
      notify(state, { kind: 'event', text: 'Milestone: ' + row.name, stamp: 'paw', milestone: id });
      audio('milestone');
      ctx(state).unlockDirty = true; ctx(state).nearestDay = NONE;
    } catch (e) { BSU.error('progress', 'achieve', e); }
  };
  M.nearestMilestones = function (state, n) {
    try {
      const c = ctx(state), day = today(state);
      n = fin(n, 3);
      if (!c.nearest || c.nearestDay !== day) {
        const rows = [];
        for (const id of BSU.MILESTONES) {
          if (M.earned(state, id)) continue;
          const mp = M.milestoneProgress(state, id);
          rows.push({ id: id, name: milestoneRow(id).name, progress: mp.progress, goal: mp.goal, ratio: mp.goal > 0 ? mp.progress / mp.goal : 0 });
        }
        rows.sort(function (a, b) { return b.ratio - a.ratio; });
        c.nearest = rows; c.nearestDay = day;
      }
      return c.nearest.slice(0, n).map(function (r) { return { id: r.id, name: r.name, progress: r.progress, goal: r.goal }; });
    } catch (e) { BSU.error('progress', 'nearestMilestones', e); return []; }
  };
  function pollMilestones(state) {
    for (const id of BSU.MILESTONES) {
      const f = MILESTONE_COND[id];
      if (!f || M.earned(state, id)) continue;
      let ok = false;
      try { ok = !!f(state); } catch (e) { BSU.error('progress', 'milestone:' + id, e); }
      if (ok) {
        if (id === 'sinkingFeeling') { const b = blist(state).find(function (x) { return fin(x.sunk, 0) >= 1; }); M.ticker(state, 26, { hall: b ? b.name : 'A hall' }, null, b ? BSU.idx(b.tx, b.ty) : NONE); }
        if (id === 'fortressBayou' || id === 'livingWithWater') ctx(state).unlockDirty = true;
        M.achieve(state, id);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Objectives (§10.2): table, scheduler, goals
  // ---------------------------------------------------------------------------
  const G = PP.goals || {};
  function od(id) { return (data().objectives || {})[id] || null; }
  function kindOf(id) {
    if (EXTRA_OBJ[id]) return EXTRA_OBJ[id].kind;   // L2: land1 is a background goal
    if (id.indexOf('v:') === 0 || id.indexOf('p') === 0) return OBJ.BACKGROUND;
    const d = od(id); return d ? d.kind : OBJ.INTERRUPT;
  }
  function ost(state, id) { const o = pr(state).objectives; if (!o[id]) o[id] = { state: 'locked', progress: 0, goal: 0, since: NONE, deadlineDay: NONE, text: '' }; return o[id]; }
  function done(state, id) { const o = pr(state).objectives[id]; return !!o && o.state === 'done'; }
  function closed(state, id) { const o = pr(state).objectives[id]; return !!o && (o.state === 'done' || o.state === 'dismissed'); }
  M.offered = function (state, id) { const o = state && state.progress && state.progress.objectives && state.progress.objectives[id]; return !!o && o.state !== 'locked'; };
  const EXTRA_OBJ = {
    p1: { kind: OBJ.BACKGROUND, title: 'Accreditation Task Force: a Library', text: 'Build a Library.', showMe: 'target' },
    p2: { kind: OBJ.BACKGROUND, title: 'Accreditation Task Force: seats', text: 'Lecture seats for 5 of every 6 students.', showMe: 'target' },
    p3: { kind: OBJ.BACKGROUND, title: 'Accreditation Task Force: dry feet', text: 'No flooded buildings for 30 days.', showMe: 'ring' },
    land1: { kind: OBJ.BACKGROUND, title: 'Charter your first section', text: 'The charter is filling up. Buy a section of state land at the Land Office (O).', showMe: 'land' },   // L2
    sink1: { kind: OBJ.BACKGROUND, title: 'Halls are sinking', text: 'A hall has dropped a foot and will flood for good. Put Pilings under every sunk hall (inspect it), or re-grade it a foot.', showMe: 'sunk' }   // balance pass
  };
  /** balance pass: complete halls without pilings that have sunk past the Sinking Feeling line (worst first) */
  function sunkHalls(state) {
    const lim = fin(MG.sinkingFeeling, 1);
    return blist(state).filter(function (b) { return complete(b) && !b.pilings && fin(b.sunk, 0) >= lim; }).sort(function (a, b) { return fin(b.sunk, 0) - fin(a.sunk, 0); });
  }
  const SINK_REARM_DAYS = 120;
  function objDef(id) {
    if (EXTRA_OBJ[id]) return EXTRA_OBJ[id];
    if (id.indexOf('v:') === 0) { const vc = (data().voiceCards || []).find(function (v) { return 'v:' + v.id === id; }); return vc ? { kind: OBJ.BACKGROUND, title: vc.student.split(' ')[0] + ' asks', text: vc.text, showMe: 'target', payoff: vc.payoff } : null; }
    return od(id);
  }
  /** a counted geometry: how many of `tiles` lie within r (Chebyshev) of any tile for which pred(i) holds */
  function near(i, r, pred) { const x0 = i % W, y0 = (i / W) | 0; for (let y = y0 - r; y <= y0 + r; y++) for (let x = x0 - r; x <= x0 + r; x++) if (BSU.inBounds(x, y) && pred(y * W + x)) return true; return false; }
  function surfaceRoute(state) {
    // BFS over surface 1–3 from the Founders' ring to plot.landingShoulder (Objective 2)
    const f = state.plot && state.plot.founders, target = fin(state.plot && state.plot.landingShoulder, NONE);
    if (!f || target < 0) return false;
    const fb = blist(state, 'founders_hall')[0];
    const ring = fb ? BSU.edgeTiles(fb.tx, fb.ty, fb.w, fb.h) : BSU.edgeTiles(f.tx, f.ty, 3, 3);
    const surf = state.tiles.surface, seen = new Uint8Array(N), q = [];
    const passable = function (i) { return surf[i] >= SURF.PATH && surf[i] <= SURF.BOARDWALK || surf[i] === SURF.BRIDGE; };
    for (const i of ring) if (i >= 0 && i < N && passable(i) && !seen[i]) { seen[i] = 1; q.push(i); }
    if (target < N && passable(target) === false) { /* the shoulder itself may be bare: accept adjacency */ }
    let head = 0;
    while (head < q.length) {
      const i = q[head++];
      if (i === target || tileCheb(i, target) <= 1) return true;
      for (const n of BSU.nbr4(i)) if (!seen[n] && passable(n)) { seen[n] = 1; q.push(n); }
    }
    return false;
  }
  function canalReachesBayou(state) {
    const nets = call('hydro', 'networks', state) || [];
    const low = coveLowest(state); if (low < 0) return false;
    for (const net of nets) {
      if (!net || !net.drainsToWater) continue;
      for (const i of (net.tiles || [])) if (tileCheb(i, low) <= 2) return true;
    }
    return false;
  }
  function oaksAlongPaths(state) {
    const surf = state.tiles.surface; let n = 0;
    for (const v of (state.veg || [])) if (v && v.type === 'oak' && v.planted && near(BSU.idx(v.tx, v.ty), 1, function (i) { return surf[i] >= SURF.PATH && surf[i] <= SURF.BOARDWALK || surf[i] === SURF.BRIDGE; })) n++;
    return n;
  }
  function longestRoadRun(state) {
    const surf = state.tiles.surface, seen = new Uint8Array(N); let best = 0;
    for (let s0 = 0; s0 < N; s0++) {
      if (surf[s0] !== SURF.ROAD || seen[s0]) continue;
      const q = [s0]; seen[s0] = 1; let head = 0;
      while (head < q.length) { const i = q[head++]; for (const n of BSU.nbr4(i)) if (surf[n] === SURF.ROAD && !seen[n]) { seen[n] = 1; q.push(n); } }
      if (q.length > best) best = q.length;
    }
    return best;
  }
  function fenceGuardsDining(state) {
    if (bcount(state, 'wildlife_post') > 0) return true;
    const dining = blist(state, 'dining_hall'); if (!dining.length) return false;
    const surf = state.tiles.surface;
    for (let i = 0; i < N; i++) {
      if (surf[i] !== SURF.FENCE) continue;
      if (!near(i, 3, function (j) { return isWater(state, j); })) continue;
      const x = i % W, y = (i / W) | 0;
      for (const d of dining) if (cheb(x, y, d.tx + (d.w >> 1), d.ty + (d.h >> 1)) <= 8) return true;
    }
    return false;
  }
  function coveLeveed(state) {
    const H = fin(G.ringH11, 5);
    if (!call('buildings', 'coveTilesUnreached', state, H)) return false;
    const gaps = call('buildings', 'gaps', state, H) || { reachedBuildings: [] };
    const reached = new Set(gaps.reachedBuildings || []);
    for (const b of blist(state, 'pump')) {
      if (!complete(b) || reached.has(b.id)) continue;
      for (const e of BSU.edgeTiles(b.tx, b.ty, b.w, b.h)) if (call('hydro', 'networkAt', state, e)) return true;
    }
    return false;
  }
  /** Objective 12's five checks, named (goal steps pass: the card lists them as steps) */
  function stormChecks(state) {
    const st = state.storms && state.storms.current;
    const subs = blist(state, 'substation').filter(complete), gens = blist(state, 'generator').filter(complete);
    let subsOk = subs.length > 0;
    for (const s of subs) if (!s.pilings && !gens.some(function (g) { return cheb(g.tx, g.ty, s.tx, s.ty) <= 6; })) { subsOk = false; break; }
    const H = fin(call('weather', 'forecastSurge', state), fin(PS.ringDefaultH, 5));
    const gaps = call('buildings', 'gaps', state, H) || { gaps: [], weak: [], gates: [] };
    const ring = !!call('buildings', 'ringClosed', state, H) && !(gaps.weak && gaps.weak.length);
    let gatesOk = true;
    for (const g of (gaps.gaps || [])) for (const i of (g.tiles || [])) if (state.tiles.flags[i] & FLAG.CANAL) { gatesOk = false; break; }
    const sh = call('buildings', 'shelter', state) || { ok: false };
    // hurricane pass: "prepared" is every building inside the storm's wind field boarded, or queued where the crews reach it before landfall (it was
    // any one board anywhere). A storm without a field (an old save) keeps the old test.
    const risk = st ? call('buildings', 'stormRisk', state) : null, ready = risk ? risk.prepared + risk.queued - risk.late : 0;
    const board = risk ? ready >= risk.wind : !!(st && ((st.boardQueue && st.boardQueue.length > 0) || fin(st.boardedCount, 0) > 0));
    return { subs: subsOk, ring: ring, gates: gatesOk, shelter: !!(sh.ok || (st && st.evacuated)), board: board, risk: risk, ready: ready, H: H, gaps: gaps };
  }
  function stormChecklist(state) {
    const k = stormChecks(state);
    return { progress: (k.subs ? 1 : 0) + (k.ring ? 1 : 0) + (k.gates ? 1 : 0) + (k.shelter ? 1 : 0) + (k.board ? 1 : 0), goal: 5 };
  }
  /** goal pass: every preserved tile counts toward "Preserve it" (it used to count only the rows south of the founders' plot, a rule nothing on the map showed) */
  function preserveTiles(state) { let n = 0; const fl = state.tiles.flags; for (let i = 0; i < N; i++) if (fl[i] & FLAG.PRESERVE) n++; return n; }
  // Triggers: id → (state, c) → boolean (locked objectives only)
  const TRIGGERS = {
    '6': function (s) { return done(s, '5'); },
    '7': function (s) { return done(s, '6'); },
    '8': function (s) { return done(s, '7'); },
    '9': function (s, c) { return !!c.trig['9']; },
    '10': function (s, c) { return !!c.trig['10']; },
    '11': function (s, c) { return !!c.trig['11']; },
    '11a': function (s, c) { return !!c.trig['11a']; },
    '12': function (s, c) { return !!c.trig['12']; },
    '13': function (s, c) { return !!c.trig['13']; },
    '14': function (s, c) { return !!c.trig['14']; },
    '15': function (s) { return students(s) >= fin(G.students15, 400); },
    '16': function (s, c) { return !!c.trig['16'] || ecology(s) < fin(G.ecology16, 75); },   // calm pass: Objective 9 (gator counterplay) is retired; the first gator visit still opens Preserve it
    '17': function (s) { return students(s) >= fin(G.students17, 1000); },
    '18a': function (s) { return bhas(s, 'practice_field', 1); },
    '18b': function (s) { return done(s, '18a'); },
    '18': function (s) { return done(s, '18b'); },
    '19': function (s) { return students(s) >= fin(G.students19, 2000); },
    '20': function (s) { return students(s) >= fin(G.students20, 1500); },
    '21': function (s) { return students(s) >= fin(G.students21, 5000); },
    '22': function (s) { return done(s, '21'); },
    land1: function (s) { const L = call('land', 'stats', s); if (!L || !L.sections) return false; if (fin(s.charter && s.charter.refusedDay, NONE) >= 0) return true; const fs = call('land', 'freeShare', s); return !!fs && fs.total > 0 && fs.share < fin(PL.firstGoalFreeShare, 0.15); },   // L2: the first charter refusal, or the charter's buildable land nearly spent
    p2: function (s) { return done(s, 'p1'); },
    p3: function (s) { return done(s, 'p2'); },
    sink1: function (s) { return sunkHalls(s).length > 0; }   // balance pass: re-armed by the daily step 120 days after it was last done
  };
  // Goals: id → (state, c) → {progress, goal, text?}
  const GOALS = {
    '1': function (s) { return { progress: bcount(s, 'founders_hall') ? 1 : 0, goal: 1 }; },
    '2': function (s, c) { if (c.tileDirty || c.obj2 === undefined) c.obj2 = surfaceRoute(s); return { progress: c.obj2 ? 1 : 0, goal: 1 }; },
    '3': function (s) { return { progress: (bcount(s, 'dorm') ? 1 : 0) + (bcount(s, 'dining_hall') ? 1 : 0), goal: 2 }; },
    '4': function (s) { return { progress: canalReachesBayou(s) ? 1 : 0, goal: 1 }; },
    '5': function (s) { return { progress: (bcount(s, 'substation') ? 1 : 0) + (bcount(s, 'water_tower') ? 1 : 0), goal: 2 }; },
    '6': function (s) { return { progress: Math.min(oaksAlongPaths(s), fin(G.oaks6, 5)), goal: fin(G.oaks6, 5) }; },
    '7': function (s) { return { progress: Math.min(longestRoadRun(s), fin(G.roadTiles7, 10)), goal: fin(G.roadTiles7, 10) }; },
    '8': function (s) { return { progress: Math.min(students(s), fin(G.students8, 500)), goal: fin(G.students8, 500) }; },
    '9': function (s) { return { progress: fenceGuardsDining(s) ? 1 : 0, goal: 1 }; },
    '10': function (s) { const idx = fin(call('wildlife', 'mosqIndex', s), fin(s.wildlife && s.wildlife.mosqIndex, 0)); const o = ost(s, '10'); const okDays = idx < fin(G.mosq10, 0.3) ? fin(o.progress, 0) : 0; return { progress: okDays, goal: 1, daily: true }; },
    '11': function (s, c) { const ok = coveLeveed(s); if (!ok) { const g = call('buildings', 'gaps', s, fin(G.ringH11, 5)); const first = g && g.gaps && g.gaps[0]; c.obj11Text = first ? ('still ' + first.len + ' tile' + (first.len === 1 ? '' : 's') + ' short at ' + first.name) : (call('buildings', 'coveTilesUnreached', s, fin(G.ringH11, 5)) ? 'ring closed: a Pump inside, touching a canal' : 'close the cove mouth'); } return { progress: ok ? 1 : 0, goal: 1, text: c.obj11Text }; },
    '11a': function () { return { progress: 0, goal: 1 }; },
    '12': function (s) { return stormChecklist(s); },
    '13': function () { return { progress: 0, goal: 1 }; },
    '14': function (s) { const st = call('buildings', 'stats', s) || {}; return { progress: fin(st.unrepaired, 0) === 0 ? 1 : 0, goal: 1 }; },
    '15': function (s) { let n = 0; if (bcount(s, 'practice_field')) n++; if (M.setPieceSeen(s, 'spring') || (s.sports && s.sports.lastSpring)) n++; if (bhas(s, 'practice_field', 1)) n++; if (fin(s.sports && s.sports.firstHomeGameDay, NONE) >= 0) n++; return { progress: n, goal: 4 }; },   // PLAN_FOOTBALL §2.4 (pass C): field → Spring Game → Bayou Field → first home game
    '16': function (s) { return { progress: Math.min(preserveTiles(s), fin(G.preserve16, 20)), goal: fin(G.preserve16, 20) }; },
    '17': function (s) { return { progress: (students(s) >= fin(G.target17, 1500) ? 1 : 0) + (bhas(s, 'wastewater') ? 1 : 0), goal: 2 }; },
    '18a': function (s) { const r = s.sports && s.sports.record; return { progress: Math.min(fin(r && r.wins, 0), fin(G.wins18a, 4)), goal: fin(G.wins18a, 4) }; },
    '18b': function (s) { const r = s.sports && s.sports.record, ls = s.sports && s.sports.lastSeason; const w = Math.max(fin(r && r.wins, 0), fin(ls && ls.wins, 0)); return { progress: Math.min(w, fin(G.wins18b, 5)), goal: fin(G.wins18b, 5) }; },
    '18': function (s) { return { progress: M.earned(s, 'geauxBeatMagnolia') ? 1 : 0, goal: 1 }; },
    '19': function (s) { return { progress: (prestige(s) >= fin(G.prestige19, 30) ? 1 : 0) + (bhas(s, 'bell_tower') ? 1 : 0), goal: 2 }; },
    '20': function (s) { return { progress: (bhas(s, 'stadium', 2) ? 1 : 0) + (M.earned(s, 'nightFalls') ? 1 : 0), goal: 2 }; },
    '21': function (s) { return { progress: (bhas(s, 'surge_barrier') || bhas(s, 'marsh_restoration')) ? 1 : 0, goal: 1 }; },
    '22': function (s) { return { progress: (students(s) >= fin(G.students22, 10000) ? 1 : 0) + (prestige(s) >= fin(G.prestige22, 60) ? 1 : 0), goal: 2 }; },
    land1: function (s) { return { progress: fin(call('land', 'count', s), 0) >= 1 ? 1 : 0, goal: 1 }; },   // L2
    p1: function (s) { return { progress: bhas(s, 'library') ? 1 : 0, goal: 1 }; },
    p2: function (s) { const st = call('buildings', 'stats', s) || {}; return { progress: fin(st.seats, 0) >= students(s) / 1.2 ? 1 : 0, goal: 1 }; },
    p3: function (s) { const o = ost(s, 'p3'); return { progress: Math.min(fin(o.progress, 0), 30), goal: 30, daily: true }; },
    sink1: function (s) { return { progress: sunkHalls(s).length === 0 ? 1 : 0, goal: 1 }; }   // balance pass
  };
  // Voice-card goals (background objectives 'v:<id>')
  function unionTiles(s) { return blist(s, 'union').filter(complete); }
  function oaksWithin(s, r, pred) { let n = 0; for (const v of (s.veg || [])) if (v && v.type === 'oak' && v.planted && pred(v)) n++; return n; }
  function withinOf(b, r, tx, ty) { return !!b && cheb(b.tx + (b.w >> 1), b.ty + (b.h >> 1), tx, ty) <= r; }
  const VOICE_GOALS = {
    boardwalk: function (s) { let n = 0; const surf = s.tiles.surface, ty = s.tiles.type, fl = s.tiles.flags; for (let i = 0; i < N; i++) if (surf[i] === SURF.BOARDWALK && (ty[i] === T.MARSH || (fl[i] & FLAG.PRESERVE))) n++; return { progress: Math.min(n, 6), goal: 6 }; },
    recPool: function (s) { const f = blist(s, 'practice_field')[0]; const ok = !!f && blist(s, 'rec_center').some(function (r) { return withinOf(r, 10, f.tx, f.ty); }); return { progress: ok ? 1 : 0, goal: 1 }; },
    zydeco: function (s) { const u = unionTiles(s)[0]; const n = u ? oaksWithin(s, 3, function (v) { return withinOf(u, 3, v.tx, v.ty); }) : 0; return { progress: Math.min(n, 4), goal: 4 }; },
    poboyRoute: function (s) {
      const dorms = blist(s, 'dorm'), hall = blist(s, 'lecture_hall')[0];
      if (!hall || !dorms.length) return { progress: 0, goal: 1 };
      const surf = s.tiles.surface, passable = function (i) { return surf[i] >= SURF.PATH && surf[i] <= SURF.BOARDWALK || surf[i] === SURF.BRIDGE; };
      const shacks = blist(s, 'poboy').filter(complete); if (!shacks.length) return { progress: 0, goal: 1 };
      const shackEdges = new Set(); for (const sh of shacks) for (const e of BSU.edgeTiles(sh.tx, sh.ty, sh.w, sh.h)) shackEdges.add(e);
      // BFS from any dorm edge over surfaces; the path to the hall must touch a shack edge: approximate by reachability of both from a shack edge
      const seen = new Uint8Array(N), q = [];
      for (const e of shackEdges) if (passable(e)) { seen[e] = 1; q.push(e); }
      let head = 0, dormHit = false, hallHit = false;
      const hallEdges = new Set(BSU.edgeTiles(hall.tx, hall.ty, hall.w, hall.h)); const dormEdges = new Set(); for (const d of dorms) for (const e of BSU.edgeTiles(d.tx, d.ty, d.w, d.h)) dormEdges.add(e);
      while (head < q.length) { const i = q[head++]; if (hallEdges.has(i)) hallHit = true; if (dormEdges.has(i)) dormHit = true; if (hallHit && dormHit) break; for (const n of BSU.nbr4(i)) if (!seen[n] && passable(n)) { seen[n] = 1; q.push(n); } }
      return { progress: hallHit && dormHit ? 1 : 0, goal: 1 };
    },
    quadOak: function (s) { const f = s.plot && s.plot.founders; const ok = !!f && blist(s, 'quad').some(function (q) { return withinOf(q, 6, f.tx, f.ty); }); return { progress: ok ? 1 : 0, goal: 1 }; },
    batHouse: function (s) { const n = blist(s, 'bat_house').filter(function (b) { return near(BSU.idx(b.tx, b.ty), 4, function (i) { return isWater(s, i) || s.tiles.type[i] === T.MARSH; }); }).length; return { progress: Math.min(n, 3), goal: 3 }; },
    parking: function (s) { return { progress: bcount(s, 'parking') ? 1 : 0, goal: 1 }; },
    healthShade: function (s) {
      const hc = blist(s, 'health_center')[0]; if (!hc) return { progress: 0, goal: 1 };
      const surf = s.tiles.surface; let paths = 0, shaded = 0;
      for (let y = hc.ty - 6; y <= hc.ty + hc.h + 5; y++) for (let x = hc.tx - 6; x <= hc.tx + hc.w + 5; x++) {
        if (!BSU.inBounds(x, y) || surf[y * W + x] !== SURF.PATH) continue; paths++;
        if ((s.veg || []).some(function (v) { return v && v.type === 'oak' && cheb(v.tx, v.ty, x, y) <= 1; })) shaded++;
      }
      return { progress: paths > 0 && shaded === paths ? 1 : 0, goal: 1 };
    },
    greekPorch: function (s) { const f = blist(s, 'practice_field')[0]; const ok = !!f && blist(s, 'greek_house').some(function (g) { return withinOf(g, 8, f.tx, f.ty); }); return { progress: ok ? 1 : 0, goal: 1 }; },
    cypressLine: function (s) { const crest = s.tiles.crest; const n = blist(s, 'cypress').filter(function (b) { return near(BSU.idx(b.tx, b.ty), 1, function (i) { return crest[i] > 0; }); }).length + (s.veg || []).filter(function (v) { return v && v.type === 'cypress' && v.planted && near(BSU.idx(v.tx, v.ty), 1, function (i) { return crest[i] > 0; }); }).length; return { progress: Math.min(n, 10), goal: 10 }; },
    lookout: function (s) { const fl = s.tiles.flags, surf = s.tiles.surface; let ok = false; for (let i = 0; i < N && !ok; i++) if (surf[i] === SURF.BOARDWALK && near(i, 1, function (j) { return !!(fl[j] & FLAG.PRESERVE); })) ok = true; return { progress: ok ? 1 : 0, goal: 1 }; },
    bellSelfie: function (s) { const bt = blist(s, 'bell_tower')[0]; const ok = !!bt && blist(s, 'quad').some(function (q) { return withinOf(q, 2, bt.tx, bt.ty); }); return { progress: ok ? 1 : 0, goal: 1 }; }
  };
  const VOICE_PREREQ = {
    boardwalk: function (s) { if (bcount(s, 'preserve')) return true; const f = s.plot && s.plot.founders; if (!f) return false; let n = 0; for (let y = f.ty - 12; y <= f.ty + 12; y++) for (let x = f.tx - 12; x <= f.tx + 12; x++) if (BSU.inBounds(x, y) && (s.tiles.type[y * W + x] === T.MARSH || (s.tiles.flags[y * W + x] & FLAG.PRESERVE))) n++; return n >= 20; },
    recPool: function (s) { return bcount(s, 'practice_field') > 0 && M.unlocked(s, 'rec_center'); },
    zydeco: function (s) { return bhas(s, 'union'); },
    poboyRoute: function (s) { return bcount(s, 'dorm') >= 2 && bcount(s, 'lecture_hall') > 0; },
    quadOak: function (s) { return students(s) >= 300; },
    batHouse: function (s) { return pr(s).firsts.mosquitoDay >= 0; },
    parking: function (s) { return students(s) >= 600; },
    healthShade: function (s) { return bhas(s, 'health_center'); },
    greekPorch: function (s) { return M.unlocked(s, 'greek_house') && bhas(s, 'practice_field', 1); },
    cypressLine: function (s) { let n = 0; const crest = s.tiles.crest; for (let i = 0; i < N; i++) if (crest[i] > 0) n++; return ecology(s) < 60 && n >= 10; },
    lookout: function (s) { return bcount(s, 'preserve') > 0 || preserveTiles(s) > 0 || anyPreserve(s); },
    bellSelfie: function (s) { return bhas(s, 'bell_tower'); }
  };
  function anyPreserve(s) { const fl = s.tiles.flags; for (let i = 0; i < N; i++) if (fl[i] & FLAG.PRESERVE) return true; return false; }
  function goalFor(id) { if (id.indexOf('v:') === 0) return VOICE_GOALS[id.slice(2)] || null; return GOALS[id] || null; }

  function queueFor(state, id) { return kindOf(id) === OBJ.INTERRUPT ? pr(state).interruptQueue : pr(state).backgroundQueue; }
  /** trigger fired: locked → queued */
  function offerObjective(state, id) {
    const def = objDef(id);
    if (!def) { BSU.error('progress', 'offer', new Error('unknown objective ' + id)); return; }
    const o = ost(state, id);
    if (o.state !== 'locked') return;
    o.state = 'queued';
    const q = queueFor(state, id);
    if (PREEMPT.has(id)) {
      // storm interrupts jump the queue and push the active interrupt back to the front behind them (it is re-offered after)
      if (q.indexOf(id) < 0) q.unshift(id);
      const p = pr(state);
      if (interruptActive(state)) { const cur = p.card; ost(state, cur).state = 'queued'; if (q.indexOf(cur) < 0) q.splice(1, 0, cur); p.card = p.background; }
    } else if (bgPriority(id) > 0) {
      // balance pass: the growth goals (wastewater at 1,500, prestige 30, the Cauldron, the bayou choice, the flagship) jump the single
      // background slot instead of waiting behind the football chain (15 → 18a → 18b → 18 can hold it for seasons while the 1,500
      // sewage cap stalls enrollment), and the sinking goal jumps everything (the flagship goal is open for years); the goal they
      // displace goes back to the front of the queue and is re-offered after
      if (q.indexOf(id) < 0) q.unshift(id);
      const p = pr(state), cur = p.background;
      if (cur && bgPriority(cur) < bgPriority(id) && ost(state, cur).state === 'active') { ost(state, cur).state = 'queued'; if (q.indexOf(cur) < 0) q.splice(1, 0, cur); if (p.card === cur) p.card = null; p.background = null; }
    } else if (q.indexOf(id) < 0) q.push(id);
    ctx(state).dirty = true;
  }
  const PREEMPT = new Set(['12', '13', '14']);
  const GROWTH = new Set(['17', '19', '20', '21', '22']);
  function bgPriority(id) { return id === 'sink1' ? 2 : (GROWTH.has(id) ? 1 : 0); }
  function deadlineFor(state, id) {
    const day = today(state);
    if (id === '8') return nextDate(G.deadline8 || 'Aug 5', day);
    if (id === '12') { const st = state.storms && state.storms.current; return st && Number.isFinite(st.landfallDay) ? st.landfallDay : day + fin(G.coneDays12, 6); }
    if (id.indexOf('v:') === 0) return day + fin(PP.voiceDeadlineDays, 30);
    return NONE;
  }
  function activate(state, id, asBackground) {
    const o = ost(state, id), def = objDef(id) || {};
    o.state = 'active'; o.since = today(state); o.deadlineDay = deadlineFor(state, id);
    o.text = def.text || '';
    const g = goalFor(id); if (g) { try { const r = g(state, ctx(state)); o.goal = fin(r.goal, 1); o.progress = r.daily ? fin(o.progress, 0) : fin(r.progress, 0); } catch (e) { BSU.error('progress', 'goal:' + id, e); } }
    if (asBackground) pr(state).background = id; else pr(state).card = id;
    if (!asBackground && id === '2') { const l = fin(state.plot && state.plot.landing, NONE); if (l >= 0) call('render', 'flashTiles', [l], 1e9); }
    emit(EV.OBJECTIVE_OFFERED, { id: id, kind: kindOf(id), text: o.text, progress: o.progress, goal: o.goal });
    if (id === '11') audio('sting');
  }
  function interruptActive(state) { const p = pr(state); return p.card !== null && p.card !== p.background; }
  /** one promotion per tick (interrupt first, then background) */
  function promote(state, c) {
    if (c.offeredThisTick) return;
    const p = pr(state);
    while (p.interruptQueue.length && !objDef(p.interruptQueue[0])) { BSU.error('progress', 'queue', new Error('dropping unknown objective ' + p.interruptQueue[0])); p.interruptQueue.shift(); }
    while (p.backgroundQueue.length && !objDef(p.backgroundQueue[0])) { BSU.error('progress', 'queue', new Error('dropping unknown objective ' + p.backgroundQueue[0])); p.backgroundQueue.shift(); }
    if (!interruptActive(state) && p.interruptQueue.length) {
      const id = p.interruptQueue.shift();
      if (ost(state, id).state !== 'queued') return;
      activate(state, id, false); c.offeredThisTick = true; return;
    }
    if (!p.background && p.backgroundQueue.length) {
      const id = p.backgroundQueue.shift();
      if (ost(state, id).state !== 'queued') return;
      activate(state, id, true); c.offeredThisTick = true;
      if (p.card === null) p.card = id;
    }
  }
  function clearActive(state, id) {
    const p = pr(state);
    if (p.background === id) p.background = null;
    if (p.card === id) p.card = p.background;
    if (p.card === null && p.background) p.card = p.background;
    const qi = p.interruptQueue.indexOf(id); if (qi >= 0) p.interruptQueue.splice(qi, 1);
    const qb = p.backgroundQueue.indexOf(id); if (qb >= 0) p.backgroundQueue.splice(qb, 1);
  }
  function voicePayoff(state, vid) {
    const dayStr = function (d) { return daysUntil(state, d); };
    switch (vid) {
      case 'boardwalk': M.addTimer(state, 'voiceApplicants', 40, NONE); break;
      case 'recPool': M.addTimer(state, 'voiceTeamRating', 2, dayStr('Dec 9')); break;
      case 'zydeco': M.addTimer(state, 'studentVoice', fin(PE.timers && PE.timers.studentVoice && PE.timers.studentVoice.value, 2), 30); M.addTimer(state, 'zydecoFriday', 1, NONE); break;
      case 'poboyRoute': { const sh = blist(state, 'poboy').filter(complete)[0]; M.addTimer(state, 'voicePoboy', 3000, NONE, { building: sh ? sh.id : NONE }); break; }
      case 'quadOak': M.addTimer(state, 'studentVoice', fin(PE.timers && PE.timers.studentVoice && PE.timers.studentVoice.value, 2), 30); break;
      case 'batHouse': call('wildlife', 'applyEcologyOnce', state, 1); M.addTimer(state, 'voiceFoggerWaiver', 1, 30); break;
      case 'parking': M.removeTimer(state, 'noParking'); M.addTimer(state, 'voiceParking', 2000, NONE); break;
      case 'healthShade': M.addTimer(state, 'voiceHeatIllness', 0.2, dayStr('Aug 4')); break;
      case 'greekPorch': M.addTimer(state, 'voiceTailgate', 0.25, dayStr('Dec 9')); break;
      case 'cypressLine': { const tiles = []; const crest = state.tiles.crest; for (const b of blist(state, 'cypress')) { const i = BSU.idx(b.tx, b.ty); if (near(i, 1, function (j) { return crest[j] > 0; })) tiles.push(i); } M.addTimer(state, 'voiceCypressLine', 1, NONE, { tiles: tiles }); call('wildlife', 'applyEcologyOnce', state, 2); break; }
      case 'lookout': pr(state).hints.lookoutPending = true; break;
      case 'bellSelfie': M.addTimer(state, 'voiceApplicants', 60, NONE); break;
      default: break;
    }
    const vc = pr(state).voiceCards.find(function (v) { return v.id === vid; }); if (vc) vc.state = 'done';
    emit(EV.VOICE_RESOLVED, { id: vid, state: 'done' });
  }
  /** mark done, pay the reward once, emit objective:complete; the next offer happens next tick */
  M.complete = function (state, id) {
    try {
      lazyKeys(state);
      const o = ost(state, id);
      if (o.state === 'done') return;
      const wasActive = o.state === 'active' || o.state === 'queued';
      o.state = 'done'; o.progress = Math.max(o.progress, o.goal);
      clearActive(state, id);
      if (id.indexOf('v:') === 0) voicePayoff(state, id.slice(2));
      else if (id.indexOf('p') === 0) { /* Accreditation chain: no reward */ }
      else if (GRANT_IDS.has(id)) {
        const grant = fin(PP.grant, 50000);
        call('economy', 'post', state, 'grants', grant, { note: 'Legislature approves' });
        notify(state, { kind: 'money', text: 'Legislature approves: +' + money(grant) });
      } else call('economy', 'bump', state, 'prestige', fin(PP.objectivePrestige, 2), 'objective:' + id);
      emit(EV.OBJECTIVE_COMPLETE, { id: id, kind: kindOf(id), text: o.text });
      if (wasActive) audio('chime');
      if (id === '2') call('render', 'clearFlashes');
      if (TUTORIAL_IDS.indexOf(id) >= 0 && pr(state).tutorialStage < 6) onTutorialComplete(state, id);
      if (id === '14' && !M.earned(state, 'stormChaser')) {
        const log = (state.storms && state.storms.log) || []; let last = null;
        for (let i = log.length - 1; i >= 0; i--) if (log[i] && !log[i].nearMiss) { last = log[i]; break; }
        const value = fin(call('economy', 'buildingValue', state), 0);
        if (last && value > 0 && fin(last.damage, 0) < fin(MG.stormChaser, 0.2) * value) M.achieve(state, 'stormChaser');
      }
      if (id === '16') { pr(state).forceFirefliesDay = today(state); call('weather', 'suppressRainOn', state, today(state)); }
      ctx(state).dirty = true;
    } catch (e) { BSU.error('progress', 'complete', e); }
  };
  M.dismiss = function (state, id) {
    try {
      const o = ost(state, id);
      if (o.state === 'done' || o.state === 'dismissed') return;
      if (!M.dismissable(state, id)) return;   // unstick pass: the next tab and the next goal hang on a tutorial goal
      o.state = 'dismissed';
      clearActive(state, id);
      if (id.indexOf('v:') === 0) { const vc = pr(state).voiceCards.find(function (v) { return v.id === id.slice(2); }); if (vc) vc.state = 'declined'; emit(EV.VOICE_RESOLVED, { id: id.slice(2), state: 'declined' }); }
      emit(EV.OBJECTIVE_DISMISSED, { id: id, kind: kindOf(id), text: o.text });
      ctx(state).dirty = true;
    } catch (e) { BSU.error('progress', 'dismiss', e); }
  };
  /** unstick pass: a tutorial goal (1–5) cannot be dismissed while the tutorial runs. Dismissing one used to stop the tutorial for good: no next
   *  goal, and the Build tabs it hands out (Essentials at goal 3, the rest when goal 5 is done) never came */
  M.dismissable = function (state, id) { try { return !(TUTORIAL_IDS.indexOf(String(id)) >= 0 && fin(state && state.progress && state.progress.tutorialStage, 6) < 6); } catch (e) { return true; } };
  M.reopen = function (state, id) {
    try {
      const o = ost(state, id);
      if (o.state !== 'dismissed') return;
      o.state = 'locked';
      offerObjective(state, id);
    } catch (e) { BSU.error('progress', 'reopen', e); }
  };
  function evalGoals(state, c, newDay) {
    const p = pr(state);
    const ids = [];
    if (p.card && p.card !== p.background) ids.push(p.card);
    if (p.background) ids.push(p.background);
    for (const id of ids) {
      const o = ost(state, id); if (o.state !== 'active') continue;
      const g = goalFor(id); if (!g) continue;
      let r; try { r = g(state, c); } catch (e) { BSU.error('progress', 'goal:' + id, e); continue; }
      if (r.daily) {
        if (!newDay) continue;
        if (id === '10') { const idx = fin(call('wildlife', 'mosqIndex', state), fin(state.wildlife && state.wildlife.mosqIndex, 0)); o.progress = idx < fin(G.mosq10, 0.3) ? fin(o.progress, 0) + 1 : 0; }
        else if (id === 'p3') { const flooded = blist(state).some(function (b) { return b.flooded; }); o.progress = flooded ? 0 : fin(o.progress, 0) + 1; }
        r = { progress: o.progress, goal: r.goal, text: r.text };
      }
      const goal = fin(r.goal, 1), prog = fin(r.progress, 0);
      if (prog !== o.progress || goal !== o.goal || (r.text && r.text !== c['txt:' + id])) {
        o.progress = prog; o.goal = goal; c['txt:' + id] = r.text || '';
        emit(EV.OBJECTIVE_PROGRESS, { id: id, kind: kindOf(id), text: r.text || o.text, progress: prog, goal: goal });
      }
      if (id === '11a' || id === '13') continue;   // watch objectives complete on their events
      if (prog >= goal && goal > 0) M.complete(state, id);
    }
  }
  function evalTriggers(state, c) {
    const p = pr(state);
    if (p.tutorialStage < 6) {
      // tutorial objectives are offered by the stage machine; later chain triggers still wait
      return;
    }
    for (const id of Object.keys(TRIGGERS)) {
      const o = ost(state, id);
      if (o.state !== 'locked') continue;
      if (id.indexOf('p') === 0 && !p.failure.probation) continue;
      let fire = false;
      try { fire = !!TRIGGERS[id](state, c); } catch (e) { BSU.error('progress', 'trigger:' + id, e); }
      if (fire) offerObjective(state, id);
    }
    for (const k of Object.keys(c.trig)) c.trig[k] = false;
  }
  function checkDeadlines(state, c) {
    const p = pr(state), day = today(state);
    const ids = [p.card, p.background];
    for (const id of ids) {
      if (!id) continue;
      const o = ost(state, id); if (o.state !== 'active' || o.deadlineDay < 0 || day < o.deadlineDay) continue;
      if (id === '8') {
        const d = od('8');
        o.text = fmt((d && d.cappedText) || 'Capped at {students}', { students: num(students(state)) });
        o.deadlineDay = nextDate(G.deadline8b || 'Jan 10', day + 1);
        emit(EV.OBJECTIVE_PROGRESS, { id: '8', kind: kindOf('8'), text: o.text, progress: o.progress, goal: o.goal, capped: true, deadlineText: 'by ' + (G.deadline8b || 'Jan 10') });
        ui(state, 'card', 'obj8', { students: students(state), text: o.text });
      } else if (id === '12') { /* resolved at landfall */ }
      else if (id.indexOf('v:') === 0) M.dismiss(state, id);
    }
  }
  /** what the card shows (interrupt first, else the background); null → ui shows the Milestones card */
  /** goal pass: an objective's {progress, goal} evaluated now (objective() carries the last tick's numbers); null for an id without a goal function */
  M.goalProgress = function (state, id) {
    try { const f = GOALS[id]; if (!state || typeof f !== 'function') return null; const r = f(state, ctx(state)); return r ? { progress: fin(r.progress, 0), goal: fin(r.goal, 0) } : null; }
    catch (e) { BSU.error('progress', 'goalProgress', e); return null; }
  };
  /** unstick pass: the goals whose {progress, goal} counts steps, not things (Game Day's "0 / 4" was read as "build four fields"): the card and the
   *  pill say "Step 1 of 4" from goalSteps instead. Counted goals (5 oaks, 20 Preserve tiles, 500 students, 4 wins) keep "3 / 5" */
  const STEP_COUNTED = { '3': 1, '5': 1, '12': 1, '15': 1, '17': 1, '19': 1, '20': 1, '22': 1 };
  M.countsSteps = function (state, id) { return STEP_COUNTED[String(id)] === 1; };
  M.objective = function (state) {
    try {
      if (!state || !state.progress) return null;
      const p = state.progress;
      const bg = p.background ? ost(state, p.background) : null;
      const bgDef = p.background ? objDef(p.background) : null;
      const background = (bg && bg.state === 'active') ? { id: p.background, text: bg.text || (bgDef && bgDef.text) || '', title: bgDef ? bgDef.title : '', progress: bg.progress, goal: bg.goal, deadline: bg.deadlineDay } : null;
      let id = p.card || p.background;
      if (!id) return null;
      const o = ost(state, id);
      if (o.state !== 'active') { id = p.background; if (!id || ost(state, id).state !== 'active') return null; }
      const def = objDef(id) || {};
      const c = ctx(state);
      return { id: id, kind: kindOf(id), title: def.title || '', text: (id === '11' && c.obj11Text) ? (o.text + ' ' + c.obj11Text) : (id === '2' ? ((o.text || def.text || '') + ' ' + TIE_LINE) : o.text || def.text || ''), progress: o.progress, goal: o.goal, showMe: def.showMe || 'target', deadline: o.deadlineDay, deadlineText: def.deadlineText || '', background: (background && background.id !== id) ? background : null };
    } catch (e) { BSU.error('progress', 'objective', e); return null; }
  };
  /** camera target for an objective id or a showMe key */
  M.showMe = function (state, id) {
    try {
      const f = state.plot && state.plot.founders; const fb = f || { tx: W >> 1, ty: HGT >> 1 };
      const key = (od(id) || EXTRA_OBJ[id]) ? ((od(id) || EXTRA_OBJ[id]).showMe || 'target') : String(id);
      const tilesOf = function (arr) { return arr.filter(function (i) { return Number.isFinite(i) && i >= 0 && i < N; }); };
      const center = function (tiles, fallback) { if (!tiles.length) return fallback; let sx = 0, sy = 0; for (const i of tiles) { sx += i % W; sy += (i / W) | 0; } return { tx: Math.round(sx / tiles.length), ty: Math.round(sy / tiles.length) }; };
      if (key === 'plot') { const r = state.plot && state.plot.rect; if (r) { const tiles = []; for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) if (BSU.inBounds(x, y)) tiles.push(y * W + x); return { tx: (r.x0 + r.x1) >> 1, ty: (r.y0 + r.y1) >> 1, tiles: tiles }; } return { tx: fb.tx, ty: fb.ty }; }
      if (key === 'cove') { const t = tilesOf((state.plot && state.plot.cove) || []); const cc = center(t, coveCenter(state)); return { tx: cc.tx, ty: cc.ty, tiles: t }; }
      if (key === 'landing') { const l = fin(state.plot && state.plot.landing, NONE); if (l >= 0) return { tx: l % W, ty: (l / W) | 0, tiles: [l] }; return { tx: fb.tx, ty: fb.ty }; }
      if (key === 'crown') { const r = call('terrain', 'reachableHigh5', state); const t = Array.isArray(r) ? tilesOf(r).filter(function (i) { return state.tiles.owner[i] < 0; }) : []; const cc = center(t, fb); return { tx: cc.tx, ty: cc.ty, tiles: t }; }
      if (key === 'land') { const sec = (call('land', 'sections', state) || []).find(function (x) { return x.forSale; }); ui(state, 'openLandOffice', sec ? sec.id : undefined); if (sec) return { tx: (sec.x0 + sec.x1) >> 1, ty: (sec.y0 + sec.y1) >> 1 }; return { tx: fb.tx, ty: fb.ty }; }   // L2: the goal's Show me opens the Land Office on the first section for sale
      if (key === 'ring') { const g = call('buildings', 'gaps', state, fin(G.ringH11, 5)); let t = []; if (g && g.gaps) for (const gap of g.gaps) t = t.concat(gap.tiles || []); if (!t.length) t = tilesOf((state.plot && state.plot.mouth) || []); const cc = center(t, coveCenter(state)); return { tx: cc.tx, ty: cc.ty, tiles: t }; }
      if (key === 'sunk') { const b = sunkHalls(state)[0]; if (b) return { tx: b.tx, ty: b.ty, tiles: footTiles(b) }; return { tx: fb.tx, ty: fb.ty }; }   // balance pass
      // target: per objective
      const c = ctx(state);
      if (id === '9') { const g = (call('wildlife', 'onCampus', state) || [])[0]; const i = g ? BSU.idx(g.tx | 0, g.ty | 0) : (c.firstGatorTile >= 0 ? c.firstGatorTile : NONE); if (i >= 0) return { tx: i % W, ty: (i / W) | 0, tiles: [i] }; const d = blist(state, 'dining_hall')[0]; if (d) { const dt = fin(call('buildings', 'dumpsterTile', state, d.id), NONE); if (dt >= 0) return { tx: dt % W, ty: (dt / W) | 0, tiles: [dt] }; return { tx: d.tx, ty: d.ty }; } }
      if (id === '10') { let best = c.worstMosqTile; if (best < 0) { best = 0; const mq = state.tiles.mosq; for (let i = 1; i < N; i++) if (mq[i] > mq[best]) best = i; } return { tx: best % W, ty: (best / W) | 0, tiles: [best] }; }
      if (id === '14') { const b = blist(state).find(function (x) { return fin(x.hp, 1) < 1 || x.flooded; }); if (b) return { tx: b.tx, ty: b.ty }; }
      if (id === '15' || id === '18a' || id === '18b' || id === '18' || id === '20') { const v = blist(state, 'stadium')[0] || blist(state, 'practice_field')[0]; if (v) return { tx: v.tx, ty: v.ty }; }
      if (id === '16') {   // goal pass: the nearest marsh tile the Preserve can be painted on (any marsh counts now), else the old spot south of the plot
        const r = state.plot && state.plot.rect;
        if (r) {
          const cx = (r.x0 + r.x1) >> 1, cy = (r.y0 + r.y1) >> 1, ty2 = state.tiles.type, fl = state.tiles.flags, cand = [];
          for (let i = 0; i < N; i++) if (ty2[i] === T.MARSH && !(fl[i] & FLAG.PRESERVE)) cand.push(i);
          const dist = function (i) { return Math.abs((i % W) - cx) + Math.abs(((i / W) | 0) - cy); };
          cand.sort(function (p, q) { return dist(p) - dist(q); });
          for (let k = 0; k < cand.length && k < 120; k++) { const i = cand[k], ok = call('buildings', 'canPlace', state, 'preserve', i % W, (i / W) | 0, { ignoreCash: true }); if (ok && ok.ok) return { tx: i % W, ty: (i / W) | 0, tiles: [i] }; }
          return { tx: cx, ty: Math.min(HGT - 1, r.y1 + 4) };
        }
      }
      return { tx: fb.tx, ty: fb.ty };
    } catch (e) { BSU.error('progress', 'showMe', e); return { tx: W >> 1, ty: HGT >> 1 }; }
  };

  // ---------------------------------------------------------------------------
  // Goal steps (goal steps pass): what to do for a goal, in order, with what is missing and where the button is
  // ---------------------------------------------------------------------------
  // Josh was stuck on Objective 20 ("Upgrade to Stadium II and play the first night game") with a card that offered only Show me: the route
  // (Practice Field → its upgrade → Stadium → its upgrade → a night game) was nowhere on screen. goalSteps(state, id) is that route for every
  // goal the card can show. A step is {id, text, done, more}: `more` (the current step only) → {needs, note, action, actionLabel}. Steps mirror the
  // real rules (the same helpers the GOALS functions use); nothing here changes a rule.
  const STEP_TEXT_MAX = 72;
  M.STEP_TEXT_MAX = STEP_TEXT_MAX;
  const ACTION_LABEL = { build: 'Build it', inspect: 'Take me there', show: 'Show me' };
  const PANEL_NAME = { season: 'Season', land: 'the Land Office', storm: 'the Storm panel', milestones: 'Milestones', budget: 'Budget' };
  function rowOfId(id) { return catalog()[id] || null; }
  function nameOfRow(id) { const r = rowOfId(id); return r ? r.name : id; }
  function step(id, text, isDone, more) { return { id: id, text: text, done: !!isDone, more: more || null }; }
  function countText(n, goal) { return ' · ' + num(Math.min(n, goal)) + ' of ' + num(goal); }
  function inDays(state, day) { const d = fin(day, NONE) - today(state); return d <= 0 ? 'today' : d === 1 ? 'in 1 day' : 'in ' + d + ' days'; }
  function oppNameOf(e) { const o = (data().opponents || {})[e && e.opp]; return o ? o.name : String((e && e.opp) || 'the visitors'); }
  function goalNow(state, id) { const g = goalFor(id); if (!g) return { progress: 0, goal: 1 }; try { const r = g(state, ctx(state)) || {}; const o = pr(state).objectives[id]; return { progress: r.daily ? fin(o && o.progress, 0) : fin(r.progress, 0), goal: Math.max(1, fin(r.goal, 1)), text: r.text || '' }; } catch (e) { BSU.error('progress', 'goalNow:' + id, e); return { progress: 0, goal: 1 }; } }
  /**
   * what a "Build X" step still needs and what its button does: the unlock (live numbers), the price, and, for a big or road-bound
   * footprint while the card is open (opts.sites), whether any site is left on the campus's own land (buildings.siteScan: cached, budgeted).
   */
  function buildMore(state, tool, opts) {
    const row = rowOfId(tool); if (!row) return { needs: [], action: null };
    const act = { kind: 'build', tool: tool };
    const locked = !M.unlockOk(state, row.unlock);
    if (locked) { const needs = M.unlockNeeds(state, row.unlock); return { needs: needs.length ? needs : [M.unlockReason(state, tool) || 'Locked'], action: null }; }
    const cash = row.kind === 'footprint' ? M.cashNeed(state, fin(row.cost, 0)) : '';
    if (cash) return { needs: [cash], action: null };
    if (opts && opts.sites && row.kind === 'footprint' && (fin(row.roadWithin, 0) > 0 || fin(row.w, 1) * fin(row.h, 1) >= 6)) {
      const sc = call('buildings', 'siteScan', state, tool);
      if (sc && !sc.ok) {
        const size = sc.w + ' × ' + sc.h, R = fin(row.roadWithin, 0);
        const tiles = sc.at ? BSU.footprintTiles(sc.at.tx, sc.at.ty, sc.at.rot ? sc.h : sc.w, sc.at.rot ? sc.w : sc.h) : null;
        const show = sc.at ? { kind: 'show', tx: sc.at.tx + ((sc.at.rot ? sc.h : sc.w) >> 1), ty: sc.at.ty + ((sc.at.rot ? sc.w : sc.h) >> 1), tiles: tiles || [] } : null;
        const turn = sc.at && sc.at.rot ? ' (it is turned: press R while placing)' : '';
        if (sc.need === 'road') return { needs: ['a Campus Road within ' + R + ' tiles of a free ' + size + ' site'], note: 'Your land has room for it, but no road beside the room. Lay a Campus Road next to the site shown' + turn, action: show, actionLabel: 'Show me the site' };
        if (sc.need === 'link') return { needs: ['a path within reach of a free ' + size + ' site'], note: 'Your land has room for it, but no path near the room. Draw a Gravel Path to the site shown' + turn, action: show, actionLabel: 'Show me the site' };
        return { needs: ['a free ' + size + ' site' + (R > 0 ? ' with a Campus Road within ' + R + ' tiles' : '')], note: 'No ' + size + ' site is left on your land: buy a section at the Land Office', action: landAction(state), actionLabel: 'Open the Land Office' };
      }
      if (sc && sc.ok && sc.rot) return { needs: [], note: 'The one free site on your land is turned: press R while placing', action: act };
    }
    return { needs: [], action: act };
  }
  function landAction(state) { const sec = (call('land', 'sections', state) || []).find(function (x) { return x.forSale && !x.owned; }); return { kind: 'panel', panel: 'land', section: sec ? sec.id : NONE }; }
  function buildStep(state, tool, text, isDone) {
    return step('build:' + tool, text || ('Build ' + aName(nameOfRow(tool))), isDone !== undefined ? isDone : bcount(state, tool) > 0, function (opts) { return buildMore(state, tool, opts); });
  }
  /** the upgrade of building `b` to its next tier: the inspect card with the priced button lit; the needs are upgradeQuote's */
  function upgradeMore(state, b) {
    if (!b) return { needs: [], action: null };
    const act = { kind: 'inspect', buildingId: b.id, highlight: 'upgrade' };
    const q = call('buildings', 'upgradeQuote', state, b.id) || { needs: [] };
    if (q.inProgress) return { needs: [], note: 'Under way: done ' + inDays(state, q.doneDay), action: act, actionLabel: 'Show me' };
    if (!complete(b)) return { needs: [], note: (b.name || nameOfRow(b.type)) + ' is still under construction', action: act, actionLabel: 'Show me' };
    return { needs: Array.isArray(q.needs) ? q.needs.slice() : [], action: act };
  }
  /** one "X for N students" step per capacity term short of `target` (the terms economy.capacity caps enrollment with), then the head count itself */
  function studentSteps(state, target, sewage) {
    const c = call('economy', 'capacity', state) || (state.economy && state.economy.capacityTerms) || {};
    const out = [], n = students(state);
    const cap = function (key, label, tool) {
      const have = fin(c[key], 0);
      out.push(step('cap:' + key, label + ' for ' + num(target) + ' students', have >= target || n >= target, function (opts) { const m = buildMore(state, tool, opts); return { needs: m.needs, note: m.note || (label + ' for ' + num(have) + ' students now'), action: m.action, actionLabel: m.action && m.action.kind === 'build' ? 'Build ' + aName(nameOfRow(tool)) : m.actionLabel }; }));
    };
    cap('beds', 'Beds', 'dorm'); cap('seats', 'Seats', 'lecture_hall'); cap('dining', 'Dining', 'dining_hall');
    if (sewage) cap('wastewater', 'Sewage', 'wastewater');
    out.push(step('students', 'Reach ' + num(target) + ' students' + countText(Math.floor(n), target), n >= target, function () { const room = fin(c.capacity, 0) - n; return { needs: [], note: room > 0 ? 'Room for ' + num(room) + ' more: they enrol at each admissions round' : 'The campus is full: add capacity first', action: null }; }));
    return out;
  }
  function prestigeStep(state, target) {
    const p = prestige(state);
    return step('prestige', 'Reach prestige ' + num(target) + countText(Math.floor(p), target), p >= target, function () { return { needs: [], note: 'Landmarks, football wins, research and happy students raise it, month by month', action: null }; });
  }
  /** the first row of `list` that is unlocked and not yet built (a drag / paint row always counts as unbuilt), else the first unlocked one, else list[0] */
  function firstToBuild(state, list) {
    let first = null;
    for (const id of list) { const r = rowOfId(id); if (!r || !M.unlockOk(state, r.unlock)) continue; if (!first) first = id; if (r.kind !== 'footprint' || bcount(state, id) === 0) return id; }
    return first || list[0] || null;
  }
  function nextHome(state) { const day = today(state); let best = null; for (const e of ((state.sports && state.sports.schedule) || [])) if (homeAhead(state, e, day) && (!best || e.day < best.day)) best = e; return best; }
  function nextGame(state) { const e = call('sports', 'upcoming', state); return e || null; }
  function seasonNote(state) {
    const e = nextGame(state);
    if (e) return 'Next game: ' + BSU.formatDate(e.day) + (e.home ? ' vs ' : ' at ') + oppNameOf(e);
    return 'No game on the calendar: the season opens ' + ((PS_SCHED && PS_SCHED.opener) || 'Aug 8');
  }
  const PS_SCHED = (P.sports && P.sports.schedule) || null;
  const SEASON = { kind: 'panel', panel: 'season' };
  const STEPS = {
    '1': function (s) { return [step('place', "Place Founders' Hall on the ridge", bcount(s, 'founders_hall') > 0, function () { return { needs: [], action: { kind: 'show', id: '1' } }; })]; },
    '2': function (s) { return [buildStep(s, 'path', "Drag a Gravel Path from Founders' Hall to the Pirogue Landing", goalNow(s, '2').progress >= 1)]; },
    '4': function (s) { return [buildStep(s, 'canal', 'Dig a Drainage Canal from the low spot to the bayou', canalReachesBayou(s))]; },
    '6': function (s) { const g = goalNow(s, '6'); return [buildStep(s, 'live_oak', 'Plant Live Oaks beside a path' + countText(g.progress, g.goal), g.progress >= g.goal)]; },
    '7': function (s) { const g = goalNow(s, '7'); return [buildStep(s, 'road', 'Lay one Campus Road ' + g.goal + ' tiles long' + countText(g.progress, g.goal), g.progress >= g.goal)]; },
    '8': function (s) { return studentSteps(s, fin(G.students8, 500), false); },
    '9': function (s) { return [buildStep(s, firstToBuild(s, ['wildlife_post', 'gator_fence']), 'Build a Wildlife Officer Post, or fence the Dining Hall', fenceGuardsDining(s))]; },
    '10': function (s) {
      const idx = fin(call('wildlife', 'mosqIndex', s), fin(s.wildlife && s.wildlife.mosqIndex, 0)), lim = fin(G.mosq10, 0.3), tool = firstToBuild(s, ['pond', 'bat_house', 'abatement']);
      return [step('mosq', 'Get the mosquito index below ' + lim, idx < lim, function (opts) { const m = buildMore(s, tool, opts); return { needs: m.needs, note: m.note || ('Index now ' + idx.toFixed(2) + ': drain standing water, or add ' + aName(nameOfRow(tool))), action: m.action, actionLabel: m.action && m.action.kind === 'build' ? 'Build ' + aName(nameOfRow(tool)) : m.actionLabel }; })];
    },
    '11': function (s) {
      const H = fin(G.ringH11, 5), closedRing = !!call('buildings', 'coveTilesUnreached', s, H), all = coveLeveed(s);
      return [
        step('levee', 'Close the cove mouth with an Earthen Levee', closedRing || all, function (opts) { const g = call('buildings', 'gaps', s, H), first = g && g.gaps && g.gaps[0]; const m = buildMore(s, 'levee', opts); return { needs: m.needs, note: m.note || (first ? 'Still ' + first.len + ' tile' + (first.len === 1 ? '' : 's') + ' short at ' + first.name : ''), action: m.action }; }),
        step('pump', 'Build a Pump Station inside the ring, touching a canal', all, function (opts) { return buildMore(s, 'pump', opts); })
      ];
    },
    '11a': function () { return [step('watch', 'Watch Tropical Storm Amélie fill the ring', false, function () { return { needs: [], note: 'Nothing to build: the pump drains what the storm leaves', action: { kind: 'show', id: '11a' } }; })]; },
    '12': function (s) {
      const k = stormChecks(s), storm = { kind: 'panel', panel: 'storm' };
      const gap = k.gaps && k.gaps.gaps && k.gaps.gaps[0];
      return [
        step('subs', 'Substations on Pilings, or a Backup Generator within 6', k.subs, function (opts) { return buildMore(s, 'generator', opts); }),
        step('ring', 'Close the levee ring at ' + Math.round(k.H) + ' ft', k.ring, function (opts) { const m = buildMore(s, 'levee', opts); return { needs: m.needs, note: m.note || (gap ? 'Still ' + gap.len + ' tile' + (gap.len === 1 ? '' : 's') + ' short at ' + gap.name : (k.gaps && k.gaps.weak && k.gaps.weak.length ? 'A levee run is weak: repair it' : '')), action: m.action }; }),
        step('gates', 'Run the levee over every canal that crosses it', k.gates, function (opts) { const m = buildMore(s, 'levee', opts); return { needs: m.needs, note: m.note || 'A levee tile on a canal becomes a floodgate', action: m.action }; }),
        step('shelter', 'Shelter every student, or Evacuate', k.shelter, function () { return { needs: [], action: Object.assign({ highlight: 'btn-evacuate' }, storm) }; }),
        step('board', k.risk ? (k.risk.wind ? 'Prepare the ' + k.risk.wind + (k.risk.wind === 1 ? ' building' : ' buildings') + ' in the wind field · ' + Math.min(k.ready, k.risk.wind) + ' of ' + k.risk.wind : 'Nothing stands in the wind field: no boards needed') : 'Board Up the campus', k.board, function () { return { needs: [], note: k.risk && k.risk.wind ? 'A boarded building is damaged less than half as often' : '', action: Object.assign({ highlight: k.risk ? 'btn-prepatrisk' : 'btn-boardall' }, storm) }; })
      ];
    },
    '13': function () { return [step('watch', 'Watch the landfall and answer the toasts', false, function () { return { needs: [], note: 'The prep you did decides the rest', action: null }; })]; },
    '14': function (s) {
      const st = call('buildings', 'stats', s) || {}, n = fin(st.unrepaired, 0);
      return [step('repair', 'Repair every damaged building' + (n > 0 ? ' · ' + n + ' left' : ''), n === 0, function () { return { needs: [], action: { kind: 'panel', panel: 'storm', highlight: 'btn-repairall' } }; })];
    },
    '15': function (s) {
      const pf = blist(s, 'practice_field')[0] || null, sp = s.sports || {};
      const tier1 = bhas(s, 'practice_field', 1), spring = !!(M.setPieceSeen(s, 'spring') || sp.lastSpring), home = fin(sp.firstHomeGameDay, NONE) >= 0;
      return [
        buildStep(s, 'practice_field', 'Build a Practice Field', !!pf || tier1 || home),
        step('spring', 'Watch the Purple & Gold Spring Game', spring, function () { return { needs: [], note: fin(sp.springDay, NONE) >= today(s) ? 'It kicks off ' + inDays(s, sp.springDay) : 'It plays three days after the field is finished', action: null }; }),
        step('upgrade:practice_field', 'Upgrade the Practice Field to ' + tierName('practice_field', 1), tier1 || home, function () { return upgradeMore(s, pf); }),
        step('home', 'Play the first home game', home, function () { const e = nextHome(s); return { needs: [], note: e ? 'Next home game: ' + BSU.formatDate(e.day) + ' vs ' + oppNameOf(e) : 'No home game on the calendar: the season opens ' + ((PS_SCHED && PS_SCHED.opener) || 'Aug 8'), action: SEASON }; })
      ];
    },
    '16': function (s) { const g = goalNow(s, '16'); return [buildStep(s, 'preserve', 'Paint Wetland Preserve across marsh' + countText(g.progress, g.goal), g.progress >= g.goal)]; },
    '17': function (s) { return studentSteps(s, fin(G.target17, 1500), false).concat([buildStep(s, 'wastewater', 'Build a Wastewater Plant', bhas(s, 'wastewater'))]); },
    '18a': function (s) { const g = goalNow(s, '18a'); return [step('wins', 'Win ' + g.goal + ' games in one season' + countText(g.progress, g.goal), g.progress >= g.goal, function () { return { needs: [], note: seasonNote(s), action: SEASON }; })]; },
    '18b': function (s) { const g = goalNow(s, '18b'); return [step('wins', 'Win ' + g.goal + ' games in one season' + countText(g.progress, g.goal), g.progress >= g.goal, function () { return { needs: [], note: seasonNote(s) + '. Five wins make the Sugar Cane Bowl', action: SEASON }; })]; },
    '18': function (s) {
      return [step('rival', 'Beat Magnolia State', M.earned(s, 'geauxBeatMagnolia'), function () {
        const day = today(s); let e = null; for (const x of ((s.sports && s.sports.schedule) || [])) if (x && !x.played && !x.cancelled && fin(x.day, NONE) >= day && String(x.opp).toLowerCase().indexOf('magnolia') === 0 && (!e || x.day < e.day)) e = x;
        return { needs: [], note: e ? 'The Golden Pirogue: ' + BSU.formatDate(e.day) + (e.home ? ', at home' : ', away') : 'The Golden Pirogue is played every ' + ((PS_SCHED && PS_SCHED.rivalry) || 'Nov 8'), action: SEASON };
      })];
    },
    '19': function (s) { return [prestigeStep(s, fin(G.prestige19, 30)), buildStep(s, 'bell_tower', 'Build The Bell Tower', bhas(s, 'bell_tower'))]; },
    '20': function (s) {
      const pf = blist(s, 'practice_field')[0] || null, st = blist(s, 'stadium')[0] || null;
      const cauldron = bhas(s, 'stadium', 2), night = M.earned(s, 'nightFalls');
      return [
        buildStep(s, 'practice_field', 'Build a Practice Field', !!pf || !!st),
        step('upgrade:practice_field', 'Upgrade the Practice Field to ' + tierName('practice_field', 1), bhas(s, 'practice_field', 1) || !!st, function () { return upgradeMore(s, pf); }),
        buildStep(s, 'stadium', 'Build a Stadium', !!st),
        step('upgrade:stadium', 'Upgrade the Stadium to ' + tierName('stadium', 2), cauldron || night, function () { return upgradeMore(s, st); }),
        step('night', 'Play a night game', night, function () {
          const n = nightPlan(s), e = n.night || n.entry;
          if (!n.capable) return { needs: [], note: 'The Cauldron is closed until its work is done', action: null };
          if (n.playing) return { needs: [], note: 'The night game is being played', action: null };
          if (e) return { needs: [], note: 'The lights come on ' + BSU.formatDate(e.day) + ' vs ' + oppNameOf(e) + ': nothing else to do', action: null };
          return { needs: [], note: 'No home game is on the calendar: the season opens ' + ((PS_SCHED && PS_SCHED.opener) || 'Aug 8') + '. Night games On makes every home game a night game', action: { kind: 'panel', panel: 'season', tab: 'overview', highlight: 'chk-night' }, actionLabel: 'Night games switch' };
        })
      ];
    },
    '21': function (s) {
      const fort = M.earned(s, 'fortressBayou'), lww = M.earned(s, 'livingWithWater'), built = bhas(s, 'surge_barrier') || bhas(s, 'marsh_restoration') || bcount(s, 'surge_barrier') + bcount(s, 'marsh_restoration') > 0;
      const tool = fort && !lww ? 'surge_barrier' : (lww ? 'marsh_restoration' : 'surge_barrier');
      const g = MG.fortressBayou || {}, w = MG.livingWithWater || {};
      return [
        step('milestone', 'Earn Fortress Bayou or Living With Water', fort || lww || built, function () {
          const walls = floodwallTiles(s, false);
          return { needs: ['the Fortress Bayou or the Living With Water milestone'], note: 'Fortress Bayou: a closed ' + fin(g.H, 12) + ' ft ring with ' + fin(g.floodwalls, 40) + ' Concrete Floodwall tiles (you have ' + walls + '). Living With Water: ecology ' + fin(w.ecology, 75) + ' (you have ' + Math.floor(ecology(s)) + '), ' + num(fin(w.students, 2000)) + ' students, at most ' + fin(w.floodwallMax, 10) + ' floodwall tiles', action: { kind: 'panel', panel: 'milestones' } };
        }),
        step('build:capstone', 'Build the ' + (fort || lww ? nameOfRow(tool) : 'Bayou Surge Barrier or the Marsh Restoration Program'), bhas(s, 'surge_barrier') || bhas(s, 'marsh_restoration'), function (opts) { return buildMore(s, tool, opts); })
      ];
    },
    '22': function (s) { return studentSteps(s, fin(G.students22, 10000), true).concat([prestigeStep(s, fin(G.prestige22, 60))]); },
    land1: function (s) {
      return [step('land', 'Buy a section of state land at the Land Office', fin(call('land', 'count', s), 0) >= 1, function () {
        const L = call('land', 'stats', s) || {}, needs = [];
        let note = '';
        if (!fin(L.forSale, 0)) note = 'No section is for sale next to your land yet';
        else { const c = M.cashNeed(s, fin(L.cheapest, 0)); if (c) needs.push(c); if (fin(L.nextGate, 0) > prestige(s)) needs.push('Prestige ' + num(L.nextGate) + ' (you have ' + num(Math.floor(prestige(s))) + ')'); note = 'The cheapest section for sale is ' + money(fin(L.cheapest, 0)); }
        return { needs: needs, note: note, action: landAction(s) };
      })];
    },
    p2: function (s) {
      const st = call('buildings', 'stats', s) || {}, want = Math.ceil(students(s) / 1.2), have = fin(st.seats, 0);
      return [step('seats', 'Lecture seats for 5 of every 6 students' + countText(have, Math.max(1, want)), have >= students(s) / 1.2, function (opts) { const m = buildMore(s, 'lecture_hall', opts); return { needs: m.needs, note: m.note, action: m.action, actionLabel: m.action && m.action.kind === 'build' ? 'Build a Lecture Hall' : m.actionLabel }; })];
    },
    p3: function (s) {
      const g = goalNow(s, 'p3'), wet = blist(s).find(function (b) { return b.flooded; });
      return [step('dry', 'Keep every building dry for ' + g.goal + ' days' + countText(g.progress, g.goal), g.progress >= g.goal, function () { return wet ? { needs: [], note: (wet.name || nameOfRow(wet.type)) + ' is flooded: the count starts over', action: { kind: 'inspect', buildingId: wet.id, highlight: '' }, actionLabel: 'Show me' } : { needs: [], note: 'Nothing is flooded: keep the ring closed and the pumps on', action: null }; })];
    },
    sink1: function (s) {
      const halls = sunkHalls(s), b = halls[0] || null;
      return [step('pilings', 'Put Pilings under every sunk hall' + (halls.length ? ' · ' + halls.length + ' left' : ''), halls.length === 0, function () { return b ? { needs: [], note: (b.name || nameOfRow(b.type)) + ' has dropped ' + fin(b.sunk, 0).toFixed(1) + ' ft. Pilings stop it; Re-grade lifts it a foot', action: { kind: 'inspect', buildingId: b.id, highlight: 'pilings' } } : { needs: [], action: null }; })];
    }
  };
  /** Student Voice goals: [step text, the tool its button arms] (the count comes from the voice goal itself) */
  const VOICE_STEPS = {
    boardwalk: ['Lay a Boardwalk over marsh', 'boardwalk'],
    recPool: ['Build a Rec Center within 10 tiles of the Practice Field', 'rec_center'],
    zydeco: ['Plant Live Oaks within 3 tiles of the Student Union', 'live_oak'],
    poboyRoute: ["Build a Po'boy Shack on the path from dorms to the Lecture Hall", 'poboy'],
    quadOak: ["Build a Quad Lawn within 6 tiles of Founders' Hall", 'quad'],
    batHouse: ['Build Bat Houses within 4 tiles of water or marsh', 'bat_house'],
    parking: ['Build a Parking Lot', 'parking'],
    healthShade: ['Plant a Live Oak by every path tile near the Health Center', 'live_oak'],
    greekPorch: ['Build a Greek Row House within 8 tiles of the Practice Field', 'greek_house'],
    cypressLine: ['Plant Bald Cypress beside the levee', 'cypress'],
    lookout: ['Lay a Boardwalk beside the Wetland Preserve', 'boardwalk'],
    bellSelfie: ['Build a Quad Lawn within 2 tiles of The Bell Tower', 'quad']
  };
  function tierName(type, tier) { const r = rowOfId(type), t = r && Array.isArray(r.tiers) ? r.tiers.find(function (x) { return x.tier === tier; }) : null; return t ? t.name : ('tier ' + tier); }
  /** the steps before ordering: authored where the route is a chain or runs through an upgrade, a panel or the Land Office; else one "Build X" per guide building */
  function rawSteps(state, id) {
    if (STEPS[id]) return STEPS[id](state);
    if (id.indexOf('v:') === 0) {
      const v = VOICE_STEPS[id.slice(2)], g = goalNow(state, id);
      if (v) return [buildStep(state, v[1], v[0] + (g.goal > 1 ? countText(g.progress, g.goal) : ''), g.progress >= g.goal)];
    }
    const guide = (data().guide || {})[id], def = objDef(id);
    const list = guide && Array.isArray(guide.build) ? guide.build.filter(function (t) { return !!rowOfId(t); }) : [];
    if (list.length) return list.map(function (t) { return buildStep(state, t); });
    const g = goalNow(state, id), text = String((def && def.text) || (def && def.title) || 'Finish this goal').replace(/\.\s*$/, '');
    return [step('goal', text.length > STEP_TEXT_MAX ? text.slice(0, STEP_TEXT_MAX - 1) + '…' : text, g.progress >= g.goal, function () { return { needs: [], action: { kind: 'show', id: id } }; })];
  }
  /**
   * goal steps pass: the ordered steps of objective `id` (any id the goal card can show: '1'…'22', '11a', '18a', '18b', 'land1', 'p1'…'p3',
   * 'sink1', 'v:<voice id>') → [{ id, text, done, current, needs: [strings], note, action, actionLabel }]. Done steps come first; at most one
   * step is current (the first not done); only the current step carries needs (what is missing, with live numbers: "600 students (you have
   * 420)", "$2M (you have $1.2M + $800k loan line)", "a Campus Road within 4 tiles of a free 6 × 5 site"), a note (one line of when or how:
   * "The lights come on Sep 8, Y3 vs Delta A&M") and an action:
   *   {kind: 'build', tool}                                     arm that tool (the card's old "Build it")
   *   {kind: 'inspect', buildingId, highlight: 'upgrade' | …}   pan to the building, open its card, light that control
   *   {kind: 'panel', panel, highlight?, tab?, section?}        open the Menu sheet on that panel, light that control
   *   {kind: 'show', id? | tx, ty, tiles?}                      Show me (the goal's own target, or a tile)
   *   null                                                      nothing to click: wait, or meet the needs first
   * Pure over state and cheap: call it when the card renders or goes dirty, never per frame. opts.sites (the card is open) adds the
   * "is any site left on my land" scan for big / road-bound footprints.
   */
  M.goalSteps = function (state, id, opts) {
    try {
      if (!state || !state.progress || !state.tiles || typeof id !== 'string' || !objDef(id)) return [];
      const raw = rawSteps(state, id) || [], doneList = raw.filter(function (x) { return x.done; }), todo = raw.filter(function (x) { return !x.done; });
      return doneList.concat(todo).map(function (st, k) {
        const cur = !st.done && k === doneList.length;
        let m = null; if (cur && typeof st.more === 'function') { try { m = st.more(opts || {}); } catch (e) { BSU.error('progress', 'goalSteps:' + id + ':' + st.id, e); } }
        const action = (m && m.action) || null;
        return { id: st.id, text: st.text, done: st.done, current: cur, needs: m && Array.isArray(m.needs) ? m.needs.filter(Boolean) : [], note: (m && typeof m.note === 'string') ? m.note : '', action: action, actionLabel: action ? ((m && m.actionLabel) || (action.kind === 'panel' ? 'Open ' + (PANEL_NAME[action.panel] || action.panel) : ACTION_LABEL[action.kind]) || 'Go') : '' };
      });
    } catch (e) { BSU.error('progress', 'goalSteps', e); return []; }
  };

  // ---------------------------------------------------------------------------
  // Tutorial (§10.1; stages 0–6)
  // ---------------------------------------------------------------------------
  /** paths pass: the sentence the path step (Objective 2) carries — the one place the access rule is taught */
  const TIE_LINE = 'Everything you build must link back to this path. If you build near it, we lay the tie for you.';
  M.TIE_LINE = TIE_LINE;
  M.tutorialStage = function (state) { return fin(state && state.progress && state.progress.tutorialStage, 0); };
  function introduceAllTabs(state) { for (const t of (data().tabs || [])) ui(state, 'introduceTab', t.id); }
  function enterStage(state, stage) {
    const c = ctx(state), p = pr(state);
    p.tutorialStage = stage;
    if (c.stageEntered === stage) return;
    c.stageEntered = stage;
    switch (stage) {
      case 1: {
        const f = state.plot && state.plot.founders;
        const swoopTicks = (BSU.headlessMode || !autoCam()) ? 0 : Math.round(fin(PT.charterSwoopMs, 4000) / 1000 * fin(PT.baseTps, 5));   // sim ticks at 1× (was ms/100: 8 s once the base clock halved)
        if (f && autoCam()) { call('render', 'panToTile', f.tx, HGT - 1, false); call('render', 'panToTile', f.tx, f.ty, true); }
        c.swoop = { until: fin(state.tick, 0) + swoopTicks };
        c.charterShown = false;
        break;
      }
      case 2: offerObjective(state, '1'); ui(state, 'selectTool', 'founders_hall'); ui(state, 'lockTool', true); break;
      case 3: offerObjective(state, '2'); ui(state, 'selectTool', 'path'); c.tileDirty = true; c.obj2 = undefined; break;
      case 4: ui(state, 'introduceTab', 'essentials'); offerObjective(state, '3'); break;
      case 5:
        c.cellQueuedTick = NONE; c.pooledNotified = false; c.cellEndTick = NONE;
        if (p.firsts.cellDay >= 0) { c.cellTick = NONE; c.cellQueuedTick = fin(state.tick, 0); }   // loaded after the cell was queued: never queue a second one
        else c.cellTick = (fin(state.playSeconds, 0) >= fin(PP.tutorial && PP.tutorial.cellPlaySeconds, 75)) ? fin(state.tick, 0) : fin(state.tick, 0) + 30;
        break;
      case 6: if (!p.hints.freePlay) { p.hints.freePlay = true; introduceAllTabs(state); } if (c.boardDeferred) { c.boardDeferred = false; M.offerBoard(state); } break;
      default: break;
    }
  }
  /** ui/debug: jump the tutorial to a stage (runs that stage's entry script once) */
  M.advanceTutorial = function (state, stage) { try { lazyKeys(state); enterStage(state, clamp(fin(stage, 6) | 0, 0, 6)); } catch (e) { BSU.error('progress', 'advanceTutorial', e); } };
  /** ui: any input during the charter swoop ends it (camera snaps to the plot, the charter card shows) */
  M.skipSwoop = function (state) { try { const c = ctx(state); if (c.swoop) c.swoop.until = fin(state.tick, 0); } catch (e) { BSU.error('progress', 'skipSwoop', e); } };
  function showCharter(state, c) {
    c.charterShown = true; c.swoop = null;
    const f = state.plot && state.plot.founders; if (f && autoCam()) call('render', 'panToTile', f.tx, f.ty, false);
    const delivered = ui(state, 'card', 'charter', { autoMs: fin(PT.charterCardMs, 3000) });
    if (!delivered) enterStage(state, 2);   // no ui: nothing will close the card → stage 2 now
  }
  function tutorialTick(state, c) {
    const p = pr(state);
    const stage = p.tutorialStage;
    if (stage <= 0 || stage >= 6) return;
    if (c.stageEntered !== stage) enterStage(state, stage);
    for (const id of TUTORIAL_IDS) { const o = p.objectives[id]; if (o && o.state === 'dismissed') { o.state = 'locked'; offerObjective(state, id); } }   // unstick pass: a save where a tutorial goal was dismissed (the old X) picks the tutorial up again
    if (stage === 1 && c.swoop && fin(state.tick, 0) >= c.swoop.until && !c.charterShown) showCharter(state, c);
    if (stage === 3 && c.tileDirty) { /* polled by evalGoals via GOALS['2'] */ }
    if (stage === 5) {
      if (c.cellQueuedTick < 0 && c.cellTick >= 0 && fin(state.tick, 0) >= c.cellTick) {
        const cc = coveCenter(state);
        call('weather', 'queueCell', state, { day: today(state), cx: cc.tx - 4, cy: cc.ty + 4, inches: fin(PP.tutorial && PP.tutorial.cellInches, 3), scripted: true });
        c.cellQueuedTick = fin(state.tick, 0);
        if (p.firsts.cellDay < 0) p.firsts.cellDay = today(state);
      }
      if (c.cellQueuedTick >= 0 && !c.pooledNotified) {
        const cove = (state.plot && state.plot.cove) || [];
        const pooled = [];
        for (const i of cove) if (state.tiles.surface[i] === SURF.PATH && fin(call('hydro', 'depthAt', state, i % W, (i / W) | 0), 0) >= 0.3) pooled.push(i);
        const ev = state.weather && state.weather.event;
        const cellPending = (state.weather && state.weather.cellQueue || []).some(function (q) { return q && q.scripted; });
        if (!ev && !cellPending && c.cellEndTick < 0 && fin(state.tick, 0) > c.cellQueuedTick + 5) c.cellEndTick = fin(state.tick, 0);
        const timeout = (c.cellEndTick >= 0 && fin(state.tick, 0) >= c.cellEndTick + 60) || fin(state.tick, 0) >= c.cellQueuedTick + 600;
        if (pooled.length || timeout) {
          c.pooledNotified = true;
          const at = pooled.length ? pooled[0] : coveLowest(state);
          notify(state, { text: 'Students are wading to class.', kind: 'water', showMe: { tx: at % W, ty: (at / W) | 0, tiles: pooled }, action: { label: 'Flood map', overlay: OV.FLOOD } });   // the showMe button already reads 'Show me'
          ui(state, 'introduceTab', 'swamp');
          offerObjective(state, '4');
        }
      }
    }
  }
  function onTutorialComplete(state, id) {
    const p = pr(state);
    if (p.tutorialStage >= 6 && TUTORIAL_IDS.indexOf(id) >= 0) return;
    switch (id) {
      case '1': ui(state, 'lockTool', false); M.achieve(state, 'chartered'); if (!p.hints.hudShown) { p.hints.hudShown = true; ui(state, 'hint', 'hudShown'); } enterStage(state, 3); break;
      case '2': {
        call('weather', 'setRunning', state, true);
        if (has('agents', 'spawnArrival')) { const c2 = ctx(state); c2.awaitFounding = true; c2.foundingDeadline = fin(state.tick, 0) + 600; call('agents', 'spawnArrival', state, FOUNDING, 'founding'); foundingLaunched(state, c2); }
        else foundingArrived(state);
        enterStage(state, 4);
        break;
      }
      case '3': call('economy', 'setSuspendCapPenalties', state, false); enterStage(state, 5); break;
      case '4': M.achieve(state, 'cajunEngineer'); audio('splash'); ui(state, 'introduceTab', 'utilities'); offerObjective(state, '5'); break;
      case '5': call('economy', 'setSuppressCoverage', state, false); enterStage(state, 6); break;
      default: break;
    }
  }
  const FOUNDING = 120;   // the founding cohort (GDD §2.4)
  /** the pirogues are away: remember who is aboard (the Students stat counts up as they step ashore), pan to the Landing and follow the lead pirogue */
  function foundingLaunched(state, c) {
    c.foundingIds = (state.agents || []).filter(function (a) { return a && a.aboard && a.arrival; }).map(function (a) { return a.id; });
    c.foundingAdded = 0;
    const L = fin(state.plot && state.plot.landing, NONE);
    if (L >= 0 && autoCam()) call('render', 'panToTile', L % W, (L / W) | 0, true);
    if (autoCam()) call('render', 'followVehicle', function (v) { return !!(v && v.kind === 'pirogue' && v.arrival && v.state === 'GO'); });
  }
  /** ≤ 4 students per tick toward the share of the cohort already ashore (the rest lands with agent:arrive) */
  function foundingCountUp(state, c) {
    const A = state.agents || []; let ashore = 0;
    for (let k = 0; k < c.foundingIds.length; k++) { const a = A[c.foundingIds[k]]; if (a && !a.aboard) ashore++; }
    const target = Math.round(FOUNDING * ashore / c.foundingIds.length);
    const step = Math.min(4, target - c.foundingAdded);
    if (step > 0) { c.foundingAdded += step; call('economy', 'addStudents', state, step, 'founding'); }
  }
  const DESIRE_DAYS = 3;
  /** post the merged desire-line hint/notify for everything pending (one Build-it action over all the tiles) */
  function flushDesire(state, c, day) {
    const p = pr(state), tiles = c.desirePending || [];
    if (!tiles.length) return;
    const runs = Math.max(1, c.desireRuns | 0);
    c.desireDay = day; c.desirePending = null; c.desireRuns = 0;
    const cost = tiles.length * fin(catalog().path && catalog().path.cost, 2000);
    const what = runs > 1 ? 'Students want paths in ' + runs + ' places' : 'Students want a path here';
    const verb = runs > 1 ? 'Build them' : 'Build it';
    if (!p.hints.desireLine) { p.hints.desireLine = true; ui(state, 'hint', 'desireLine', what + '. ' + verb + ' for ' + money(cost) + '?', { action: 'buildPath', tiles: tiles }); }
    else notify(state, { kind: 'info', text: what + ' (' + money(cost) + ').', showMe: { tx: tiles[0] % W, ty: (tiles[0] / W) | 0, tiles: tiles }, action: { label: verb, fn: 'buildPath', tiles: tiles } });
    M.ticker(state, 51, null, null, tiles[0]);
  }
  function foundingArrived(state) {
    const c = ctx(state), p = pr(state);
    c.awaitFounding = false;
    call('render', 'followVehicle', null);
    if (M.earned(state, 'welcome')) return;
    const rest = FOUNDING - fin(c.foundingAdded, 0); c.foundingIds = null; c.foundingAdded = 0;
    if (rest > 0) call('economy', 'addStudents', state, rest, 'founding');
    M.achieve(state, 'welcome');
    M.ticker(state, 'First 120 students arrive at Bayou State. One asks where the parking is.', null, 'event', fin(state.plot && state.plot.landing, NONE));
    if (!p.hints.mute) { p.hints.mute = true; ui(state, 'hint', 'mute', 'Sound on · Shift+M to mute'); }
  }
  /** session (skipTutorial): stage 6, Objectives 1–5 done without grants, every tab introduced, hints set, first-warning drops off; queues NO cell (D57) */
  M.applySkipTutorial = function (state) {
    try {
      lazyKeys(state);
      const p = pr(state), c = ctx(state);
      p.tutorialStage = 6; c.stageEntered = 6;
      for (const id of TUTORIAL_IDS) { const o = ost(state, id); o.state = 'done'; o.since = today(state); o.goal = 1; o.progress = 1; o.text = (od(id) || {}).text || ''; }
      p.card = null; p.background = null; p.interruptQueue.length = 0; p.backgroundQueue.length = 0;
      p.hints.hudShown = true; p.hints.mute = true; p.hints.noFirstWarnings = true;
      if (!p.hints.freePlay) { p.hints.freePlay = true; introduceAllTabs(state); }
      c.dirty = true;
    } catch (e) { BSU.error('progress', 'applySkipTutorial', e); }
  };
  M.markHint = function (state, id) { try { lazyKeys(state); pr(state).hints[String(id)] = true; } catch (e) { BSU.error('progress', 'markHint', e); } };

  // ---------------------------------------------------------------------------
  // Student Voice (§7.1)
  // ---------------------------------------------------------------------------
  function fillVoiceDeck(state) {
    const p = pr(state);
    if (p.voiceCards.length) return;
    for (const v of (data().voiceCards || [])) p.voiceCards.push({ id: v.id, state: 'unseen', offeredDay: NONE });
  }
  /** draw the first unseen card whose prereq holds (no interrupt on the card, no voice card active) */
  M.offerVoice = function (state) {
    try {
      lazyKeys(state); fillVoiceDeck(state);
      const p = pr(state);
      if (interruptActive(state)) return;
      if (p.voiceCards.some(function (v) { return v.state === 'active'; })) return;
      for (const v of p.voiceCards) {
        if (v.state !== 'unseen') continue;
        const pre = VOICE_PREREQ[v.id];
        let ok = false; try { ok = !pre || !!pre(state); } catch (e) { BSU.error('progress', 'voice:' + v.id, e); }
        if (!ok) continue;
        const row = (data().voiceCards || []).find(function (x) { return x.id === v.id; }) || { student: '', text: '' };
        v.state = 'active'; v.offeredDay = today(state);
        emit(EV.VOICE_OFFERED, { id: v.id, student: row.student, text: row.text });
        ui(state, 'card', 'voice', { id: v.id, student: row.student, major: row.major, text: row.text, payoff: row.payoff });
        return;
      }
    } catch (e) { BSU.error('progress', 'offerVoice', e); }
  };
  M.answerVoice = function (state, id, accept) {
    try {
      const p = pr(state);
      const v = p.voiceCards.find(function (x) { return x.id === id; });
      if (!v || v.state !== 'active') return;
      if (accept) { ost(state, 'v:' + id); offerObjective(state, 'v:' + id); }
      else { v.state = 'declined'; emit(EV.VOICE_RESOLVED, { id: id, state: 'declined' }); }
    } catch (e) { BSU.error('progress', 'answerVoice', e); }
  };

  // ---------------------------------------------------------------------------
  // Board of Regents (§5.9; Tier 1 offers Insurance alone)
  // ---------------------------------------------------------------------------
  M.offerBoard = function (state) {
    try {
      lazyKeys(state);
      const p = pr(state);
      if (p.boardCards.some(function (b) { return b.chosen === null && b.pending; })) M.answerBoard(state, null);   // an unanswered offer lapses when the next one arrives
      const cards = [];
      if (!M.timer(state, 'insurance')) cards.push('insurance');
      if (!cards.length) return;
      if (p.tutorialStage < 6) { ctx(state).boardDeferred = true; return; }   // the Jan 10 lock lands mid-tutorial at 1×: the Board waits for free play (offered again at stage 6)
      p.boardCards.push({ offeredDay: today(state), cards: cards, chosen: null, pending: true });
      emit(EV.BOARD_OFFERED, { cards: cards });
      if (M.receiverActive(state)) { M.answerBoard(state, null); return; }   // receiver autopilot: every card answered by default
      ui(state, 'card', 'board', { cards: cards });
    } catch (e) { BSU.error('progress', 'offerBoard', e); }
  };
  M.answerBoard = function (state, cardId, option) {
    try {
      const p = pr(state);
      let entry = null;
      for (let i = p.boardCards.length - 1; i >= 0; i--) if (p.boardCards[i] && p.boardCards[i].pending) { entry = p.boardCards[i]; break; }
      if (!entry) return;
      entry.pending = false; entry.chosen = cardId || null;
      if (cardId && entry.cards.indexOf(cardId) >= 0) {
        const BC = PE.boardCards || {};
        switch (cardId) {
          case 'insurance': M.addTimer(state, 'insurance', fin(BC.insurance && BC.insurance.premium, 0.02), NONE); break;
          case 'lobby': M.addTimer(state, 'lobby', 0.10, NONE); break;
          case 'researchPush': M.addTimer(state, 'researchPush', fin(BC.researchPush && BC.researchPush.researchMult, 1.5), fin(BC.researchPush && BC.researchPush.days, 120)); break;
          case 'tuitionFreeze': { const d = fin(BC.tuitionFreeze && BC.tuitionFreeze.days, 120); M.addTimer(state, 'tuitionFreeze', fin(BC.tuitionFreeze && BC.tuitionFreeze.happiness, 5), d); M.addTimer(state, 'tuitionLock', 1, d); M.addTimer(state, 'tuitionFreezeApplicants', 0.10, d); break; }
          case 'recruitingTrip': M.addTimer(state, 'recruitingTrip', fin(BC.recruitingTrip && BC.recruitingTrip.rating, 3), daysUntil(state, 'Dec 9')); break;
          case 'summerSession': M.addTimer(state, 'summerSession', 1, 120); break;
          case 'homecomingBudget': { const tier = clamp(fin(option, 0) | 0, 0, 2); const hv = (PE.timers && PE.timers.homecomingBudget && PE.timers.homecomingBudget.value) || [0, 3, 6]; if (hv[tier]) M.addTimer(state, 'homecomingBudget', hv[tier], 10); break; }
          default: break;
        }
        call('economy', 'applyCard', state, cardId, option);
      }
      emit(EV.BOARD_RESOLVED, { chosen: entry.chosen });
    } catch (e) { BSU.error('progress', 'answerBoard', e); }
  };
  M.cancelInsurance = function (state) { try { M.removeTimer(state, 'insurance'); } catch (e) { BSU.error('progress', 'cancelInsurance', e); } };

  // ---------------------------------------------------------------------------
  // Failure states (§10.7): ui_panels opens the card on econ:card; progress records and answers
  // ---------------------------------------------------------------------------
  const FL = PE.failure || {};
  /** record the pending failure card kind (never opens a card); 'underwater' also emits econ:card (progress owns that counter) */
  M.failureCard = function (state, kind) {
    try {
      lazyKeys(state);
      const f = pr(state).failure;
      if (f.pendingKind === kind) return;
      f.pendingKind = kind;
      if (kind === 'underwater') emit(EV.ECON_CARD, { kind: 'underwater', options: ['ok'] });
    } catch (e) { BSU.error('progress', 'failureCard', e); }
  };
  /** the card's buttons; idempotent per pendingKind */
  M.answerFailure = function (state, kind, optionId) {
    try {
      lazyKeys(state);
      const f = pr(state).failure, day = today(state);
      if (f.pendingKind !== kind) return;
      f.pendingKind = null;
      if (kind === 'bankruptcy') {
        const again = noticeOn(state);   // unstick pass: the Board's offers reopened from the deadline dialog (boardOffers)
        if (!again) f.bankruptcy = fin(f.bankruptcy, 0) + 1;
        if (again && (optionId === 'austerity' || optionId === 'hike' || optionId === 'naming')) { f.receiverUntilDay = NONE; notify(state, { kind: 'money', text: 'The Board takes your offer and drops its deadline.' }); }   // as if it had been picked on the first card
        if (optionId === 'austerity') {
          M.addTimer(state, 'austerity', -fin(FL.austerityHappiness, 10), fin(FL.austerityDays, 120));
          M.addTimer(state, 'austerityUpkeep', fin(FL.austerityUpkeep, 0.3), fin(FL.austerityDays, 120));
          M.addTimer(state, 'noConstruction', 1, 30);
          call('economy', 'applyCard', state, 'austerity', optionId);
        } else if (optionId === 'hike') {
          call('economy', 'applyCard', state, 'hike', optionId);
          M.addTimer(state, 'tuitionHike', -fin(FL.hikeApplicants, 0.4), fin(FL.hikeDays, 120));
        } else if (optionId === 'naming') {
          const before = {}; for (const b of blist(state)) before[b.id] = b.name;
          call('economy', 'applyCard', state, 'naming', optionId);
          const hall = blist(state).find(function (b) { return before[b.id] !== undefined && before[b.id] !== b.name; });
          const oldName = hall ? before[hall.id] : 'A hall';
          M.ticker(state, 52, { hall: oldName, family: String(oldName).split(' ')[0] }, null, hall ? BSU.idx(hall.tx, hall.ty) : NONE);
        } else if (!again) {   // "Not now": the Board's deadline. The chip counts it down (receivership(): phase 'notice'); the snackbar's button opens the explanation
          f.receiverUntilDay = day + fin(FL.receiverDays, 60); f.receiver = false;
          notify(state, { kind: 'danger', text: 'The Board checks your cash on ' + BSU.formatDate(f.receiverUntilDay) + ' (' + fin(FL.receiverDays, 60) + ' days). Below $0 then means receivership.', ttl: 12000, action: { label: 'What is this?', card: 'receiver' } });
        }
      } else if (kind === 'underwater') {
        call('economy', 'applyCard', state, 'underwater', optionId);
        f.underwaterDays = 0;
        M.ticker(state, 'Semester cancelled. The marching band plays the Coastal Resilience Grant in.', null, 'danger');
      } else if (kind === 'probation') { /* set up on the econ:card event */ }
    } catch (e) { BSU.error('progress', 'answerFailure', e); }
  };
  M.receiverActive = function (state) { const f = state && state.progress && state.progress.failure; return !!(f && f.receiver && f.receiverUntilDay > today(state)); };
  /** economy reports the daily flooded share; 15 consecutive days > 50% → the Semester Cancelled card */
  M.reportUnderwater = function (state, share) {
    try {
      lazyKeys(state);
      const f = pr(state).failure;
      f.underwaterDays = fin(share, 0) > fin(FL.underwaterShare, 0.5) ? fin(f.underwaterDays, 0) + 1 : 0;
      if (f.underwaterDays >= fin(FL.underwaterDays, 15) && !f.pendingKind && !(state.economy && state.economy.cancelledSemester)) M.failureCard(state, 'underwater');
    } catch (e) { BSU.error('progress', 'reportUnderwater', e); }
  };
  // ---------------------------------------------------------------------------
  // Receivership (§10.7; unstick pass). A playtester met it as one red line ("Receivership. The Board runs the university for a year.") and
  // then could build nothing, for 120 days, with nothing saying why or for how long; the Board's card came back the same tick, and a campus
  // that spends more than it earns went straight back in after it ended. Now:
  //   deficit  cash below $0 and the average month loses money (or the campus left receivership still short): a standing chip with the gap.
  //   notice   the Board's card answered "Not now": 60 days, counted down on the chip, with what gets cash back to $0. On the deadline, cash
  //            at $0 or more lifts it; below $0 starts receivership.
  //   receiver receiverTermDays (30): the Board writes the debt off and takes the prestige on day one, cuts what a click can undo (Faculty to
  //            Basic, Coaching spend to $0) and freezes construction. Never frozen: the bulldozer, receiverAllow rows (Gravel Path, Boardwalk),
  //            repairs, storm prep, every Budget control. Refusals read "Receivership: N days left".
  //   exit     every tool back, cash at $0 or better, the bankruptcy counter restarted; still short → the standing chip.
  // The Board cannot come back sooner than 3 months past the loan line plus its 60-day notice, and never without both having been shown.
  // ---------------------------------------------------------------------------
  const RECV_TERM = Math.max(1, fin(FL.receiverTermDays, 30) | 0), RECV_SPEED = fin(FL.receiverSpeed, 4);
  function days(n) { return n + (n === 1 ? ' day' : ' days'); }
  function months(n) { return n + (n === 1 ? ' month' : ' months'); }
  function loanLine(state) { return Math.max(0, fin(state.economy && state.economy.loanLimit, fin(PE.loanLimit, 0))); }
  function budgetNow(state) { const b = call('economy', 'budget', state); return (b && typeof b === 'object') ? b : { income: 0, costs: 0, net: 0, lines: { income: {}, costs: {} } }; }
  /** the Board's 60-day notice is running (its card was answered "Not now") */
  function noticeOn(state) { const f = pr(state).failure; return !f.receiver && fin(f.receiverUntilDay, NONE) >= 0; }
  function enterReceivership(state) {
    const f = pr(state).failure, day = today(state), e = state.economy || {};
    const b0 = budgetNow(state), cash0 = fin(e.cash, 0), cuts = [];
    f.receiver = true; f.receiverUntilDay = day + RECV_TERM; f.watch = false;
    // what the Board cuts: the two Budget settings a click puts back
    const q = e.quality, qm = fin(PE.qualityMult && PE.qualityMult[q], 1);
    if (q && q !== 'basic' && qm > 1) { cuts.push({ id: 'faculty', text: 'Faculty set to Basic', saving: Math.round(students(state) * fin(PE.salaryPerStudent, 0) * (qm - 1)) }); call('economy', 'setQuality', state, 'basic'); }
    if (fin(e.coaching, 0) > 0) { cuts.push({ id: 'coaching', text: 'Coaching spend cut to $0', saving: Math.round(fin(e.coaching, 0) / fin(PT.monthsPerYear, 12)) }); call('economy', 'setCoaching', state, 0); }
    f.brief = { day: day, cash: Math.round(cash0), income: b0.income, costs: b0.costs, wrote: Math.max(0, Math.round(-cash0)), cuts: cuts, speedBefore: fin(state.ui && state.ui.speed, 1), autoRepairBefore: !!e.autoRepair };
    call('economy', 'applyCard', state, 'receiver', null);   // the debt is written off, prestige −receiverPrestige, the bankruptcy counter restarts
    call('session', 'setSpeed', state, RECV_SPEED, 'receiver');
    call('economy', 'setAutoRepair', state, true);
    if (f.pendingKind === 'bankruptcy') f.pendingKind = null;   // a Board card left open is moot now
    call('ui', 'closeCard', 'failure');   // (ui.closeCard takes an id, not the state: the old call closed nothing, so the Board's card sat on top of the receivership it had just started)
    ui(state, 'card', 'receiver', { phase: 'receiver' });
    M.ticker(state, 'The Board of Regents appoints a receiver. The receiver asks where the parking is.', null, 'money');
  }
  function exitReceivership(state) {
    const f = pr(state).failure, br = f.brief || {};
    f.receiver = false; f.receiverUntilDay = NONE;
    if (f.pendingKind === 'bankruptcy') { f.pendingKind = null; call('ui', 'closeCard', 'failure'); }   // a save from before the pass carries the Board's card as pending for ever (it was never closed): economy would offer no card again
    call('economy', 'applyCard', state, 'receiverExit', null);   // what ran up while the Board was in charge is covered: cash is $0 or better
    call('economy', 'setAutoRepair', state, br.autoRepairBefore !== false);
    const cur = fin(state.ui && state.ui.speed, 1);
    call('session', 'restoreSpeed', state, 'receiver');   // releases session's remember (a set piece may have overwritten what it remembered)
    const want = cur === RECV_SPEED ? fin(br.speedBefore, 1) : cur;   // the player's own speed is left alone
    if (fin(state.ui && state.ui.speed, 1) !== want) call('session', 'setSpeed', state, want, 'restore');
    f.watch = budgetNow(state).net < 0;
    ui(state, 'card', 'receiver', { phase: 'exit' });
    M.ticker(state, 'The receiver departs. The debt: gone. Prestige: less. The swamp: unchanged.', null, 'money');
  }
  /** '' or "Receivership: 23 days left": every construction refusal while the Board is in charge (buildings.canPlace / upgrade / pilings, land.quote).
   *  rowId names a catalog row: the receiverAllow rows (Gravel Path, Boardwalk) are never refused */
  M.receiverRefusal = function (state, rowId) {
    try {
      if (!M.receiverActive(state)) return '';
      if (rowId && Array.isArray(FL.receiverAllow) && FL.receiverAllow.indexOf(String(rowId)) >= 0) return '';
      return 'Receivership: ' + days(Math.max(1, pr(state).failure.receiverUntilDay - today(state))) + ' left';
    } catch (e) { BSU.error('progress', 'receiverRefusal', e); return ''; }
  };
  /** the levers that really move the budget, with today's numbers: [{id, text, monthly, now}] (at most `max`). `quick` (the Board's deadline) leads
   *  with what raises cash at once. Pure */
  function budgetLevers(state, quick, max) {
    const e = state.economy || {}, out = [], n = students(state), MY = fin(PT.monthsPerYear, 12);
    const qm = fin(PE.qualityMult && PE.qualityMult[e.quality], 1);
    const faculty = (e.quality && e.quality !== 'basic' && qm > 1) ? { id: 'faculty', monthly: Math.round(n * fin(PE.salaryPerStudent, 0) * (qm - 1)), now: 0 } : null;
    if (faculty) faculty.text = 'Budget: set Faculty to Basic. Saves ' + money(faculty.monthly) + ' a month.';
    const coaching = fin(e.coaching, 0) > 0 ? { id: 'coaching', monthly: Math.round(fin(e.coaching, 0) / MY), now: 0 } : null;
    if (coaching) coaching.text = 'Budget: cut Coaching spend. Up to ' + money(coaching.monthly) + ' a month.';
    // the building the bulldozer will take (landmarks stay) that saves the most a month; for the Board's deadline, the one that pays the most back.
    // The last field carries the football program: its coaching staff and the roster's scholarships go with it
    let best = null; const cat = catalog(), refund = fin(PE.demolishRefund, 0.4);
    const fields = blist(state, 'practice_field').length + blist(state, 'stadium').length;
    let program = 0; if (fields === 1) { const sb = call('sports', 'budget', state), pl = sb && Array.isArray(sb.lines) ? sb.lines.find(function (x) { return x && x.key === 'players'; }) : null; program = Math.max(0, fin(call('sports', 'staffSalaryMonthly', state), 0)) + Math.max(0, fin(pl && pl.amount, 0)) / MY; }
    for (const b of blist(state)) {
      const row = cat[b.type]; if (!row || !row.demolishable || !complete(b)) continue;
      const tr = (Array.isArray(row.tiers) && fin(b.tier, 0) > 0) ? row.tiers.find(function (x) { return x.tier === b.tier; }) : null;
      const prog = (b.type === 'practice_field' && program > 0) ? program : 0;
      const up = (tr ? (b.type === 'practice_field' ? fin(row.upkeep, 0) + fin(tr.upkeep, 0) : fin(tr.upkeep, 0)) : fin(row.upkeep, 0)) + prog, back = Math.round(fin(row.cost, 0) * refund);
      if (up > 0 && (!best || (quick ? back > best.now : up > best.monthly))) best = { id: 'demolish', monthly: Math.round(up), now: back, name: row.name + (prog ? ' (its football program goes too)' : ''), buildingId: b.id };
    }
    if (best) best.text = 'Bulldozer: sell what you can spare. ' + Math.round(refund * 100) + '% of the price comes back at once and the upkeep ends. ' + (quick ? 'The most cash: ' + best.name + ', ' + money(best.now) + ' back, ' + money(best.monthly) + ' a month saved.' : 'Your costliest: ' + best.name + ', ' + money(best.monthly) + ' a month, ' + money(best.now) + ' back.');
    const T = PE.tuition || {}, locked = !!M.timer(state, 'tuitionLock');
    const tuition = (!locked && fin(e.tuition, 0) < fin(T.max, 15000) && n > 0) ? { id: 'tuition', monthly: Math.round(n * fin(T.step, 250) * fin(PE.installmentShare, 0.5) * (Array.isArray(PE.installments) ? PE.installments.length : 4) / MY), now: 0 } : null;
    if (tuition) tuition.text = 'Budget: raise tuition. Each +' + money(fin(T.step, 250)) + ' brings about ' + money(tuition.monthly) + ' a month (and fewer applicants).';
    const insured = M.timer(state, 'insurance') ? { id: 'insurance', monthly: Math.round(fin(call('economy', 'buildingValue', state), 0) * fin(PE.boardCards && PE.boardCards.insurance && PE.boardCards.insurance.premium, 0.02) / MY), now: 0 } : null;
    if (insured) insured.text = 'Budget: cancel the insurance. Saves ' + money(insured.monthly) + ' a month (no payout after a storm).';
    for (const l of (quick ? [best, faculty, coaching, tuition, insured] : [faculty, coaching, best, tuition, insured])) if (l && out.length < (max || 3)) out.push(l);
    return out;
  }
  /** where the university stands with the Board, for the chip and every refusal:
   *  {phase: 'none' | 'deficit' | 'notice' | 'receiver', daysLeft, untilDay, cash, income, costs, net, chip: '' | text, tone: 'warn' | 'danger' | 'ok'}.
   *  income / costs / net are economy.budget's average month. Pure; the UI reads it twice a second */
  M.receivership = function (state) {
    const out = { phase: 'none', daysLeft: 0, untilDay: NONE, cash: 0, income: 0, costs: 0, net: 0, chip: '', tone: 'warn' };
    try {
      if (!state || !state.progress || !state.economy) return out;
      lazyKeys(state);
      const f = pr(state).failure, day = today(state), b = budgetNow(state);
      out.cash = Math.round(fin(state.economy.cash, 0)); out.income = b.income; out.costs = b.costs; out.net = b.net;
      if (f.receiver && f.receiverUntilDay > day) {
        out.phase = 'receiver'; out.untilDay = f.receiverUntilDay; out.daysLeft = f.receiverUntilDay - day; out.tone = 'danger';
        out.chip = 'Receivership · ' + days(out.daysLeft) + ' left';
      } else if (noticeOn(state)) {
        out.phase = 'notice'; out.untilDay = f.receiverUntilDay; out.daysLeft = Math.max(0, f.receiverUntilDay - day);
        if (out.cash < 0) { out.tone = 'danger'; out.chip = 'Board deadline · ' + days(out.daysLeft); } else { out.tone = 'ok'; out.chip = 'Board check in ' + days(out.daysLeft) + ' · on track'; }
      } else if (b.net < 0 && (out.cash < 0 || f.watch)) {
        out.phase = 'deficit'; out.chip = 'Losing ' + money(-b.net) + ' a month';
      }
    } catch (e) { BSU.error('progress', 'receivership', e); }
    return out;
  };
  /** the explanation behind the chip, in plain words with today's numbers: {phase, kicker, title, lead, facts: [{k, v, bad}], sections: [{title, lines}],
   *  buttons: ['budget'?, 'offers'?]} or null when there is nothing to explain. `which` 'exit' = the day the Board leaves; otherwise the phase
   *  receivership() reports. Pure: ui renders it (the 'receiver' card), the tests read it */
  M.receiverBrief = function (state, which) {
    try {
      const r = M.receivership(state), phase = which === 'exit' ? 'exit' : r.phase;
      if (phase === 'none') return null;
      const f = pr(state).failure, e = state.economy || {}, line = loanLine(state), short = Math.max(0, -r.net);
      const out = { phase: phase, kicker: 'Board of Regents', title: '', lead: '', facts: [], sections: [], buttons: [] };
      const fact = function (k, v, bad) { out.facts.push({ k: k, v: v, bad: !!bad }); };
      const sec = function (title, lines) { if (lines.length) out.sections.push({ title: title, lines: lines }); };
      const texts = function (ls) { return ls.map(function (l) { return l.text; }); };
      const lineLasts = short > 0 ? Math.floor((line + Math.max(0, r.cash)) / short) : 0;
      const liveFacts = function () { fact('Cash today', money(r.cash), r.cash < 0); fact('Income, an average month', money(r.income)); fact('Costs, an average month', money(r.costs), r.net < 0); if (r.net < 0) fact('Short every month', money(short), true); };
      if (phase === 'receiver') {
        const br = f.brief || { day: today(state), cash: r.cash, income: r.income, costs: r.costs, wrote: 0, cuts: [] };
        const mins = Math.max(1, Math.round(RECV_TERM * fin(PT.ticksPerDay, 200) / (Math.max(1, fin(PT.baseTps, 5)) * Math.max(1, RECV_SPEED)) / 60));
        out.title = 'Receivership: ' + days(r.daysLeft) + ' left';
        out.lead = 'The university ran out of money: on ' + BSU.formatDate(br.day) + ', the Board\'s deadline, cash was still below $0. The Board of Regents runs the budget for ' + days(RECV_TERM) + '.';
        fact('Cash on ' + BSU.formatDate(br.day), money(br.cash), br.cash < 0); fact('Income, an average month', money(br.income)); fact('Costs, an average month', money(br.costs), br.costs > br.income); fact('The Board leaves', BSU.formatDate(r.untilDay) + ' · ' + days(r.daysLeft));
        const did = [];
        did.push((br.wrote > 0 ? 'Paid off the debt: cash went from ' + money(br.cash) + ' to $0. ' : '') + 'Prestige −' + fin(FL.receiverPrestige, 20) + '.');
        for (const c of (br.cuts || [])) did.push(c.text + ': saves ' + money(c.saving) + ' a month. Budget puts it back.');
        did.push('Time set to ' + RECV_SPEED + '×: the ' + days(RECV_TERM) + ' pass in about ' + mins + ' minutes. The speed buttons still work.');
        did.push('Auto-repair on. Storm, game-day and Board choices get their default answers.');
        sec('What the Board did', did);
        sec('Frozen until it leaves', ['New buildings, upgrades, pilings and land.']);
        sec('Still yours', ['The bulldozer (' + Math.round(fin(PE.demolishRefund, 0.4) * 100) + '% of the price back, and the upkeep ends), Gravel Path and Boardwalk.', 'Repairs, storm prep and Budget: tuition, faculty, coaching, insurance.']);
        const end = ['Every tool comes back, with cash at $0 or better and the full ' + money(line) + ' loan line.'];
        if (r.net < 0) { end.push('Today the campus is still short ' + money(short) + ' a month. Close that gap or the debt returns, and the Board with it.'); for (const l of texts(budgetLevers(state, false, 1))) end.push(l); }
        else end.push('Today the books balance: about ' + money(r.net) + ' a month to the good.');
        sec('When it ends', end);
      } else if (phase === 'notice') {
        out.title = r.cash < 0 ? days(r.daysLeft) + ' to get cash back to $0' : 'On track: the Board checks in ' + days(r.daysLeft);
        out.lead = 'Cash stayed past the ' + money(line) + ' loan line for ' + months(fin(PE.bankruptMonths, 3)) + ', so the Board of Regents set a deadline. On ' + BSU.formatDate(r.untilDay) + ' it checks your cash. At $0 or more it backs off. Below $0 it takes over for ' + days(RECV_TERM) + ': that is receivership (no new buildings, prestige −' + fin(FL.receiverPrestige, 20) + ').';
        liveFacts();
        const ls = texts(budgetLevers(state, true, 2)); ls.splice(Math.min(1, ls.length), 0, 'The Board\'s offers still stand: Austerity, a Tuition Hike, or Naming Rights (' + money(fin(FL.namingRights, 1000000)) + ' at once). Taking one drops the deadline.');
        sec('What gets you there', ls);
        out.buttons = ['budget', 'offers'];
      } else if (phase === 'deficit') {
        out.title = 'Costs exceed income by ' + money(short) + ' a month';
        out.lead = (-r.cash > line ? 'You are ' + money(-r.cash) + ' in debt, past the ' + money(line) + ' loan line, and it grows every month.' : r.cash < 0 ? 'You are ' + money(-r.cash) + ' into the ' + money(line) + ' loan line and it grows every month.' : 'Cash covers about ' + months(Math.floor(r.cash / Math.max(1, short))) + ' at this rate, then the ' + money(line) + ' loan line.') + ' ' + months(fin(PE.bankruptMonths, 3)).replace(/^./, function (c) { return c.toUpperCase(); }) + ' past the line and the Board of Regents steps in. Nothing is frozen now: this is the time to fix it.';
        liveFacts();
        sec('What closes the gap', texts(budgetLevers(state, false, 3)));
        out.buttons = ['budget'];
      } else {   // exit
        out.title = 'The Board has left';
        out.lead = 'Receivership is over. Every tool is back, the old debt is gone and the ' + money(line) + ' loan line is open again.';
        liveFacts();
        if (r.net < 0) sec('Still losing money', ['Costs still exceed income by ' + money(short) + ' a month. At that rate the loan line lasts ' + months(lineLasts) + '; ' + months(fin(PE.bankruptMonths, 3)) + ' past it, the Board is back. The warning stays up until the gap is closed.'].concat(texts(budgetLevers(state, false, 3))));
        else sec('The books balance', ['An average month now leaves about ' + money(r.net) + '.']);
      }
      return out;
    } catch (e) { BSU.error('progress', 'receiverBrief', e); return null; }
  };
  /** the deadline dialog's "The Board's offers": the three remedies again while the notice runs (taking one drops the deadline; "Keep my deadline" changes nothing) */
  M.boardOffers = function (state) {
    try {
      lazyKeys(state); const f = pr(state).failure; if (!noticeOn(state) || f.pendingKind) return false;
      M.failureCard(state, 'bankruptcy');   // pending at once (events reach progress on the next tick; the card's buttons must work while paused)
      ui(state, 'card', 'failure', { kind: 'bankruptcy', options: ['austerity', 'hike', 'naming'] });
      return true;
    }
    catch (e) { BSU.error('progress', 'boardOffers', e); return false; }
  };
  function failureDaily(state, c) {
    const f = pr(state).failure, day = today(state);
    if (f.receiverUntilDay >= 0 && day >= f.receiverUntilDay) {
      if (f.receiver) exitReceivership(state);
      else if (fin(state.economy && state.economy.cash, 0) < 0) enterReceivership(state);
      else { f.receiverUntilDay = NONE; if (f.pendingKind === 'bankruptcy') { f.pendingKind = null; call('ui', 'closeCard', 'failure'); } notify(state, { kind: 'good', text: 'Cash is at $0 or better on the Board\'s deadline: the Board backs off.' }); }
    }
    if (f.watch && budgetNow(state).net >= 0) f.watch = false;   // the standing warning goes when the average month stops losing money
    if (f.probation && prestige(state) > fin(FL.probationExit, 15)) {
      f.probation = false; M.removeTimer(state, 'probation');
      M.ticker(state, 'Accreditation restored. The catfish in the library has been asked to leave.', null, 'event');
      for (const id of ['p1', 'p2', 'p3']) { const o = pr(state).objectives[id]; if (o && (o.state === 'active' || o.state === 'queued')) M.dismiss(state, id); }
    }
    if (M.receiverActive(state) && state.setPiece && state.setPiece.skippable && state.setPiece.tick >= fin(PT.skipAfterTick, 150)) call('session', 'skipSetPiece', state);
  }
  function onProbation(state) {
    const f = pr(state).failure;
    if (f.probation) return;
    f.probation = true;
    M.addTimer(state, 'probation', -0.5, NONE);
    ost(state, 'p1'); ost(state, 'p2'); ost(state, 'p3');
    offerObjective(state, 'p1');
  }

  // ---------------------------------------------------------------------------
  // Set pieces progress owns (D13): Mardi Gras parade, Graduation, bonfires
  // ---------------------------------------------------------------------------
  function buildParade(state) {
    const route = call('terrain', 'paradeRoute', state);
    let tiles = Array.isArray(route) ? route.slice() : [];
    const surf = state.tiles.surface;
    const roadRun = tiles.length >= fin(PP.parade && PP.parade.minRoadRun, 4) && tiles.every(function (i) { return surf[i] === SURF.ROAD; });
    let floats = 0, krewe = 0, band = 0;
    if (roadRun) { floats = bhas(state, 'union') ? fin(PP.parade && PP.parade.floatsUnion, 3) : fin(PP.parade && PP.parade.floats, 1); band = 1; }
    else if (tiles.length >= 2) krewe = fin(PP.parade && PP.parade.krewe, 12);
    else {
      const f = blist(state, 'founders_hall')[0] || (state.plot && state.plot.founders ? { tx: state.plot.founders.tx, ty: state.plot.founders.ty, w: 3, h: 3 } : null);
      tiles = f ? BSU.edgeTiles(f.tx, f.ty, f.w || 3, f.h || 3) : [];
      krewe = fin(PP.parade && PP.parade.krewe, 12);
    }
    return { route: tiles, floats: floats, band: band, krewe: krewe, catches: 0 };
  }
  function startParade(state, c) {
    if (state.setPiece) return false;
    const ok = call('session', 'startSetPiece', state, 'parade', { len: fin(PT.paradeTicks, 250), skippable: !!pr(state).setPiecesSeen.parade });
    if (!ok) return false;
    c.parade = buildParade(state);
    c.paradeWanted = NONE; c.paradeStart = false;
    pr(state).paradeYear = yearOf(today(state));
    return true;
  }
  /** render reads during the parade: positions along the route (1 tile per 10 ticks) */
  M.parade = function (state) {
    try {
      const sp = state && state.setPiece;
      if (!sp || sp.kind !== 'parade') return null;
      const c = ctx(state);
      if (!c.parade) c.parade = buildParade(state);
      const pd = c.parade, L = pd.route.length;
      if (!L) return { floats: [], band: [], krewe: [], catches: pd.catches };
      const at = function (k) { const i = pd.route[((Math.floor(sp.tick / 10) + k) % L + L) % L]; return { tx: i % W, ty: (i / W) | 0 }; };
      const floats = [], band = [], krewe = [];
      for (let k = 0; k < pd.floats; k++) floats.push(at(-k * 3));
      for (let k = 0; k < pd.band * 4; k++) band.push(at(-pd.floats * 3 - 1 - k));
      for (let k = 0; k < pd.krewe; k++) krewe.push(at(-k));
      return { floats: floats, band: band, krewe: krewe, catches: pd.catches };
    } catch (e) { BSU.error('progress', 'parade', e); return null; }
  };
  /** ui forwards clicks during the parade: a bead volley from the float under the cursor */
  M.paradeClick = function (state, px, py) {
    try {
      const pd = M.parade(state); if (!pd || !has('render', 'entityScreen')) return false;
      for (const f of pd.floats) {
        const sc = call('render', 'entityScreen', { tx: f.tx + 0.5, ty: f.ty + 0.5, px: f.tx + 0.5, py: f.ty + 0.5 });
        if (!sc || Math.hypot(fin(sc.x, 1e9) - px, fin(sc.y, 1e9) - py) > 24) continue;
        const c = ctx(state); c.parade.catches++;
        const agents = (state.agents || []).filter(function (a) { return a && a.state !== 'GONE'; }).map(function (a) { return { a: a, d: cheb(a.tx, a.ty, f.tx, f.ty) }; }).sort(function (x, y) { return x.d - y.d; }).slice(0, fin(PP.parade && PP.parade.beadTargets, 3));
        const R = mod('render');
        if (R && R.particles && typeof R.particles.emit === 'function') { for (let k = 0; k < fin(PP.parade && PP.parade.beadsPerVolley, 8); k++) { const tgt = agents.length ? agents[k % agents.length].a : f; try { R.particles.emit('bead', (f.tx - f.ty) * 32, (f.tx + f.ty) * 16, 1, { toX: (tgt.tx - tgt.ty) * 32, toY: (tgt.tx + tgt.ty) * 16 }); } catch (e) { /* presentation */ } } }
        audio('beads');
        return true;
      }
      return false;
    } catch (e) { BSU.error('progress', 'paradeClick', e); return false; }
  };
  function endParade(state, c) {
    const p = pr(state);
    const catches = c.parade ? c.parade.catches : 0;
    const per = fin(PP.parade && PP.parade.catchesPerPoint, 10), cap = fin(PP.parade && PP.parade.beadsCap, 3);
    const beads = Math.min(cap, Math.floor(catches / per));
    if (beads > 0) M.addTimer(state, 'beads', beads, fin(PE.timers && PE.timers.beads && PE.timers.beads.days, 10));
    p.setPiecesSeen.parade = true;
    if (ost(state, '7').state === 'active') M.complete(state, '7');
    if (bhas(state, 'union') && happiness(state) >= fin(MG.throwMeSomethin, 75)) M.achieve(state, 'throwMeSomethin');
    c.parade = null;
  }
  function startGraduation(state, c) {
    if (state.setPiece) return false;
    const ok = call('session', 'startSetPiece', state, 'graduation', { len: fin(PT.graduationTicks, 150), skippable: !!pr(state).setPiecesSeen.graduation });
    if (!ok) return false;
    c.gradWanted = NONE;
    return true;
  }
  /** session dispatch for parade/graduation: nothing left to resolve mid-script; jump to the last tick */
  M.skipSetPiece = function (state) { try { const sp = state && state.setPiece; if (sp && (sp.kind === 'parade' || sp.kind === 'graduation')) sp.tick = sp.len - 1; } catch (e) { BSU.error('progress', 'skipSetPiece', e); } };
  M.setPieceSeen = function (state, kind) { const s = state && state.progress && state.progress.setPiecesSeen; return !!(s && s[kind]); };
  /** PLAN_FOOTBALL pass C: a sports newsflash card (spring game, bowl, season recap) through the ui queue — held during a set piece, queued when ui is absent. spec = ui.card spec {id, kicker, title, body[], actions?}. */
  M.sportsCard = function (state, spec) {
    try {
      if (!state || !spec || typeof spec !== 'object' || !spec.id) return false;
      if (!spec.kicker) spec.kicker = 'Athletics';
      return ui(state, 'card', spec);
    } catch (e) { BSU.error('progress', 'sportsCard', e); return false; }
  };
  /** PLAN_FOOTBALL pass C: the off-season prospect board as a card with one Sign button per prospect and Pass; sports.prospects(state) is the board. */
  M.offerProspects = function (state) {
    try {
      const board = call('sports', 'prospects', state);
      if (!board || !Array.isArray(board.list) || !board.list.length) return false;
      const money = function (n) { return BSU.formatMoney ? BSU.formatMoney(n) : '$' + Math.round(n / 1000) + 'k'; };
      const body = board.list.map(function (pr, i) { return (i + 1) + '. ' + pr.pos + ' ' + pr.name + ' (' + pr.hometown + ') · ' + pr.title + ' · rated ' + pr.rating + ' · ' + money(pr.cost) + (pr.signed ? ' · SIGNED' : ''); });
      body.push('Up to ' + fin(board.maxSignings, 2) + ' signings; a signed prospect replaces the starter at that position at the Aug 5 lock. The coaching budget sets the board size and quality.');
      const actions = board.list.map(function (pr, i) {
        return { label: 'Sign ' + pr.pos + ' ' + String(pr.name).split(' ').pop() + ' · ' + money(pr.cost), fn: function (s) {
          const r = call('sports', 'signProspect', s, i) || { ok: false, reason: 'error' };
          notify(s, { text: r.ok ? pr.pos + ' ' + pr.name + ' signs for ' + money(r.cost) + '. Arrives Aug 5.' : 'Cannot sign ' + pr.name + ': ' + (r.reason || ''), kind: 'sports' });
          return true;   // keep the card open for a second signing
        } };
      });
      actions.push({ label: 'Pass', primary: true, fn: function (s) { call('sports', 'passProspects', s); } });
      return ui(state, 'card', { id: 'prospects', kicker: 'Recruiting · off-season', title: 'Prospect board ' + fin(board.year, 0), body: body, actions: actions });
    } catch (e) { BSU.error('progress', 'offerProspects', e); return false; }
  };
  /** tiles with a bonfire tonight (Oct 7 quad; Dec 9 every 5th levee tile) */
  M.bonfires = function (state) {
    try {
      if (!state || !state.sky || state.sky.phase !== SKY.NIGHT) return [];
      const pt = parts(today(state)), date = pt.date;
      if (date === 'Oct 7') return blist(state, 'quad').filter(complete).map(function (q) { return BSU.idx(q.tx, q.ty); });
      if (date === 'Dec 9') { const runs = call('buildings', 'leveeRuns', state) || []; const out = []; for (const r of runs) for (let k = 0; k < (r.tiles || []).length; k += 5) out.push(r.tiles[k]); return out; }
      return [];
    } catch (e) { BSU.error('progress', 'bonfires', e); return []; }
  };

  // ---------------------------------------------------------------------------
  // Recovery duties (§6.2), storms, first warnings, first gator, scripted night game
  // ---------------------------------------------------------------------------
  function warningsOn(state) { return !pr(state).hints.noFirstWarnings && yearOf(today(state)) === 1 && !BSU.headlessMode; }
  function firstWarningDrop(state, c, text, kind, tile) {
    const speed = fin(state.ui && state.ui.speed, 1);
    if (speed > 1) { call('session', 'setSpeed', state, 1, 'warning'); c.warning = { until: fin(state.tick, 0) + fin(PT.firstWarningDropTicks, 100), restored: false }; }
    notify(state, { kind: kind, text: text, showMe: tile >= 0 ? { tx: tile % W, ty: (tile / W) | 0, tiles: [tile] } : null, onClose: 'restoreWarning' });
  }
  function restoreWarning(state, c) { if (c.warning && !c.warning.restored) { c.warning.restored = true; call('session', 'restoreSpeed', state, 'warning'); } c.warning = null; }
  function debrisAfterStorm(state, report) {
    if (!has('terrain', 'setFlag')) return;
    const r = BSU.rng.sim;
    const mask = call('wildlife', 'campusMask', state);
    const rect = state.plot && state.plot.rect;
    for (let i = 0; i < N; i++) {
      const onCampus = mask && mask.length === N ? !!mask[i] : (rect ? (i % W >= rect.x0 && i % W <= rect.x1 && ((i / W) | 0) >= rect.y0 && ((i / W) | 0) <= rect.y1) : false);
      if (onCampus && state.tiles.type[i] >= T.MARSH && r.float() < 0.05) call('terrain', 'setFlag', state, i, FLAG.DEBRIS, true);
    }
    const flooded = call('hydro', 'floodedTiles', state);
    if (Array.isArray(flooded)) for (const i of flooded) if (state.tiles.type[i] >= T.MARSH) call('terrain', 'setFlag', state, i, FLAG.DEBRIS, true);
  }
  function onStormPassed(state, c, payload) {
    const p = pr(state), day = today(state);
    if (payload && payload.nearMiss) {
      if (M.offered(state, '11a') && !closed(state, '11a')) M.complete(state, '11a');
      return;
    }
    if (M.offered(state, '13') && !closed(state, '13')) M.complete(state, '13');
    const sh = call('buildings', 'shelter', state) || { ok: false };
    if (!(c.shelterOk || sh.ok || (payload && payload.evacuated))) M.addTimer(state, 'unsheltered', fin(PE.timers && PE.timers.unsheltered && PE.timers.unsheltered.value, -8), fin(PE.timers && PE.timers.unsheltered && PE.timers.unsheltered.days, 10));
    if (call('buildings', 'boilWaterTriggered', state)) { M.addTimer(state, 'boilWater', fin(PE.timers && PE.timers.boilWater && PE.timers.boilWater.value, -4), fin(PE.timers && PE.timers.boilWater && PE.timers.boilWater.days, 3)); M.ticker(state, 58); call('buildings', 'clearBoilWater', state); }
    const cat = fin(payload && payload.cat, c.lastStormCat);
    if (cat >= fin(PS.cajunNavyMinCat, 3) && bhas(state, 'wildlife_post')) {
      const dorms = blist(state, 'dorm').filter(function (b) { return b.flooded; }).map(function (b) { return b.id; });
      call('agents', 'launchCajunNavy', state, dorms);
      M.addTimer(state, 'cajunNavy', 1, 3);
      const un = M.timer(state, 'unsheltered'); if (un) un.untilDay = day + 4;
      M.ticker(state, 59);
    }
    if (p.firsts.floodDay < 0 && blist(state).some(function (b) { return b.flooded; })) p.firsts.floodDay = day;
    c.trig['14'] = true;
  }
  function onStormReport(state, c, payload) {
    const report = payload && payload.report;
    c.lastReport = report || null;
    pr(state).setPiecesSeen.landfall = true;
    const st = state.storms && state.storms.current;
    if (st) { c.lastStormCat = fin(st.cat, 0); c.lastStormName = st.name || ''; }
    debrisAfterStorm(state, report);
    if (st && fin(st.cat, 0) >= fin(MG.eyeOfTheStormCat, 4) && report && Array.isArray(report.flooded) && report.flooded.length === 0) M.achieve(state, 'eyeOfTheStorm');
    if (ost(state, '12').state === 'active') M.dismiss(state, '12');
  }
  function scheduleAmelie(state) {
    const day = today(state);
    if (yearOf(day) !== 1) return false;
    const st = state.storms || {};
    const seen = function (x) { return x && x.name === 'Amélie'; };
    if ((st.log || []).some(seen) || (st.scheduled || []).some(seen) || seen(st.current)) return false;
    call('weather', 'scheduleNearMiss', state, day, 'Amélie');
    ctx(state).trig['11a'] = true;
    return true;
  }
  function amelieDaily(state) {
    const day = today(state), pt = parts(day);
    if (pt.year !== 1) return;
    const start = dateDay(PS.amelie && PS.amelie.date || 'Jul 2', 1);
    let latest = dateDay(PS.amelie && PS.amelie.latest || 'Jul 20', 1);
    if (latest < 0) latest = dateDay('Jul 10', 1);   // 'Jul 20' does not exist in 10-day months: the end of July is the latest
    if (day < start || day > latest) return;
    if (day === latest || closed(state, '11')) scheduleAmelie(state);
  }
  /** a home game still to be played, dated today or later (a game already on the field today is not "ahead": its day / night was fixed at kickoff) */
  function homeAhead(state, e, day) {
    if (!e || !e.home || e.played || e.cancelled || !(fin(e.day, NONE) >= day) || (e.postponed && fin(e.postponedTo, NONE) < 0)) return false;
    const g = state.sports && state.sports.game;
    return !(g && e.day === day && fin(g.day, NONE) === day);
  }
  /**
   * goal steps pass (pure): where the scripted first night game stands →
   * { capable (a complete Stadium of tier ≥ 2), earned (Night Falls), day (the scripted day while its home game is still ahead, else NONE),
   *   entry (that schedule entry), pick (the entry a re-script would choose: the first Sep / Oct home game ahead, else the next home game
   *   of any month, else null), night (the first home game ahead that will be played at night, scripted or not), playing (a night home
   *   game is on the field today) }
   */
  function nightPlan(state) {
    const sp = state.sports || {}, day = today(state), sched = Array.isArray(sp.schedule) ? sp.schedule : [];
    const out = { capable: bhas(state, 'stadium', 2), earned: M.earned(state, 'nightFalls'), day: NONE, entry: null, pick: null, night: null, playing: false };
    const sd = fin(sp.scriptedNightDay, NONE), g = sp.game;
    out.playing = !!(g && g.home && g.night && fin(g.day, NONE) === day);   // a night home game is on the field right now
    let win = null, any = null;
    for (const e of sched) {
      if (!homeAhead(state, e, day)) continue;
      if (e.day === sd) { out.day = sd; out.entry = e; }
      const m = parts(e.day).month;
      if ((m === 9 || m === 10) && (!win || e.day < win.day)) win = e;
      if (!any || e.day < any.day) any = e;
      if ((e.night || e.day === sd) && (!out.night || e.day < out.night.day)) out.night = e;
    }
    out.pick = win || any;
    return out;
  }
  /**
   * The scripted clear night (GDD §10.4). goal steps pass: it can no longer be missed. It used to be scripted once, on the upgrade's own
   * event, and only when a Sep / Oct home game was still ahead (an upgrade finishing after Oct 8, or between seasons, scripted nothing,
   * ever). Now: while a night-capable Stadium stands, Night Falls is not earned and no scripted game is still ahead, script one; the daily
   * step calls this, so a cancelled, postponed or passed game is replaced and a new season's schedule is picked up the day it arrives.
   */
  function nightGameScript(state) {
    const n = nightPlan(state);
    if (!n.capable || n.earned || n.playing || n.day >= 0 || !n.pick) return;
    call('sports', 'startNightGameScript', state, n.pick.day);
  }

  // ---------------------------------------------------------------------------
  // Founders' Day recap (§10.8)
  // ---------------------------------------------------------------------------
  function buildRecap(state) {
    const day = today(state), year = yearOf(day) - 1;
    const lines = [];
    const log = ((state.storms && state.storms.log) || []).filter(function (l) { return l && l.year === year; });
    const flooded = blist(state).filter(function (b) { return b.flooded || (b.floodedSince >= 0 && yearOf(b.floodedSince) === year); }).map(function (b) { return b.name; });
    lines.push(flooded.length ? 'Flooded: ' + flooded.slice(0, 4).join(', ') + (flooded.length > 4 ? ' and ' + (flooded.length - 4) + ' more' : '') : 'Nothing flooded. The water is still here.');
    const ls = (state.sports && state.sports.lastSeason) || { wins: 0, losses: 0 };
    const coach = state.sports && state.sports.coach && state.sports.coach.name;
    lines.push(state.sports && state.sports.hasTeam ? ('Football: ' + fin(ls.wins, 0) + '–' + fin(ls.losses, 0) + (coach ? ' under Coach ' + coach : '')) : 'No football yet. The Marsh Mob waits.');
    const sinking = blist(state).filter(function (b) { return fin(b.sunk, 0) >= 0.5; }).map(function (b) { return b.name; });
    lines.push(sinking.length ? 'Sinking: ' + sinking.slice(0, 3).join(', ') : 'Nothing is sinking. Yet.');
    lines.push(log.length ? 'Storms: ' + log.map(function (l) { return l.name + (l.nearMiss ? ' (missed)' : ' (Cat ' + l.cat + ')'); }).join(', ') : 'No storms. The Gulf was elsewhere.');
    let tarps = 0; for (const l of log) tarps += fin(l.tarps, 0);
    lines.push('Blue tarps: ' + tarps);
    lines.push('Ecology: ' + Math.round(ecology(state)));
    const candidates = state.ticker.filter(function (t) { return t && (t.kind === 'danger' || t.kind === 'sports') && yearOf(t.day) === year; });
    let best = '';
    if (candidates.length) { let b = candidates[0]; for (const t of candidates) if (t.text.length > b.text.length) b = t; best = b.text; }
    else if (state.ticker.length) best = state.ticker[BSU.rng.sim.int(state.ticker.length)].text;
    const hist = (state.ledger && Array.isArray(state.ledger.history)) ? state.ledger.history.filter(function (h) { return h && h.year === year; }) : [];
    const sparks = { students: hist.map(function (h) { return fin(h.students, 0); }), cash: hist.map(function (h) { return fin(h.cash, 0); }), prestige: hist.map(function (h) { return fin(h.prestige, 0); }) };
    return { year: year, lines: lines, best: best, sparks: sparks };
  }
  M.recap = function (state) { return (state && state.progress && state.progress.recap) || null; };

  // ---------------------------------------------------------------------------
  // Date handler (also the selfTest entry point): calendar:date → scripted beats
  // ---------------------------------------------------------------------------
  M._onDate = function (state, date, day) {
    const c = ctx(state), p = pr(state), year = yearOf(fin(day, today(state)));
    switch (date) {
      case 'Jan 1':
        if (year >= fin(PP.recapFromYear, 2)) { p.recap = buildRecap(state); M.ticker(state, 56); M.ticker(state, 48); ui(state, 'card', 'recap', p.recap); }
        c.relocCount = {};
        break;
      case 'Feb 8': break;   // the parade starts at the first Dusk on/after Feb 8 (sky:phase handler; p.paradeYear guards once per year)
      case 'Feb 9': break;   // the first gator is handled at Dusk (sky:phase) from state, not from a closure flag
      case 'Mar 1': if (anyPreserve(state)) M.ticker(state, 13); break;
      case 'Apr 4': if (year === 1) call('hydro', 'forceSat', state, (state.plot && state.plot.cove) || [], 0.7); break;
      case 'Apr 5': {
        if (year === 1) { const cc = coveCenter(state); call('weather', 'queueCell', state, { day: day, cx: cc.tx - 3, cy: cc.ty + 3, inches: fin(PP.tutorial && PP.tutorial.cellInches, 3), scripted: true }); if (p.firsts.cellDay < 0) p.firsts.cellDay = day; }
        const bb = MG.bigBoil || {};
        const att = Math.round((students(state) * fin(bb.studentShare, 0.6) + fin(state.economy && state.economy.alumni, 0) * fin(bb.alumniShare, 0.1)) * (bhas(state, 'union') ? fin(bb.unionMult, 1.5) : 1));
        M.ticker(state, 11, { n: num(att) });
        if (att >= fin(bb.attendance, 3000)) M.achieve(state, 'bigBoil');
        break;
      }
      case 'May 5': c.gradWanted = day; c.gradStartTick = fin(state.tick, 0) + 1; break;
      case 'Jun 1': if (!closed(state, '11') && p.tutorialStage >= 6) c.trig['11'] = true; break;
      case 'Jul 1': if (ecology(state) >= 60) M.ticker(state, 14); break;
      case 'Aug 6': M.ticker(state, year % 2 ? 31 : 33); break;
      case 'Oct 7': if (bhas(state, 'quad')) M.ticker(state, 30); else if (year === 1) notify(state, { kind: 'info', text: 'No quad, no bonfire.' }); break;
      case 'Nov 1': M.ticker(state, 9); break;
      case 'Nov 7': M.ticker(state, 29); break;
      case 'Nov 8': M.ticker(state, 49); break;
      case 'Dec 8': if (ost(state, '18b').state === 'active' && fin(state.sports && state.sports.record && state.sports.record.wins, 0) >= fin(G.wins18b, 5)) M.complete(state, '18b'); break;
      case 'Dec 9': { const pumps = blist(state, 'pump').filter(complete); if (pumps.length) M.ticker(state, 53, { n: pumps[0].id + 1 }); break; }
      case 'Dec 10': M.ticker(state, 25); break;
      default: break;
    }
  };

  // ---------------------------------------------------------------------------
  // Event drain (every listener only queued; this runs inside tick)
  // ---------------------------------------------------------------------------
  function handleEvent(state, c, name, e) {
    const p = pr(state), day = today(state);
    switch (name) {
      case EV.BUILDING_PLACED:
        if (e && e.type === 'founders_hall' && p.tutorialStage === 2) M.complete(state, '1');
        c.unlockDirty = true; break;
      case EV.BUILDING_COMPLETE:
        c.unlockDirty = true;
        if (e && e.type === 'coastal_institute') M.ticker(state, 27);
        break;
      case EV.BUILDING_UPGRADED:
        if (e && e.type === 'stadium' && fin(e.tier, 0) >= 2) nightGameScript(state);
        c.unlockDirty = true; break;
      case EV.BUILDING_FLOODED:
        if (!M.earned(state, 'wetFeet')) M.achieve(state, 'wetFeet', { building: e ? e.id : NONE });
        if (p.firsts.floodDay < 0) p.firsts.floodDay = day;
        break;
      case EV.BUILDING_REMOVED: case EV.BUILDING_DRIED: case EV.BUILDING_DAMAGED: break;
      case EV.RING_CHANGED: c.ringDirty = true; break;
      case EV.ENROLL_GRADUATION: c.lastGraduates = fin(e && e.count, 0); break;
      case EV.ENROLL_ROUND: case EV.ENROLL_LOCK: break;
      case EV.AGENT_ARRIVE: if (e && e.kind === 'founding') foundingArrived(state); break;
      case EV.AGENT_DESIRE_LINE: {
        // throttled: one line per DESIRE_DAYS calendar days; runs that fire inside the window merge into the next line
        const tiles = (e && Array.isArray(e.tiles)) ? e.tiles : [];
        if (!tiles.length) break;
        if (!c.desirePending) c.desirePending = [];
        for (let k = 0; k < tiles.length; k++) if (c.desirePending.indexOf(tiles[k]) < 0) c.desirePending.push(tiles[k]);
        c.desireRuns = (c.desireRuns | 0) + 1;
        if (c.desireDay === NONE || day - c.desireDay >= DESIRE_DAYS) flushDesire(state, c, day);
        break;
      }
      case EV.GATOR_CAMPUS: {
        if (!e || !e.enter) break;
        const i = fin(e.i, NONE);
        // calm alerts + ambient gators pass: no first-gator warning, no Objective 9, no incident / relocation lines; the culvert line is a rare flavour (≥ 90 days apart)
        if (p.firsts.gatorDay < 0) { p.firsts.gatorDay = day; c.firstGatorTile = i; }
        c.trig['16'] = true;
        if (i >= 0 && (state.tiles.flags[i] & FLAG.CANAL) && state.tiles.surface[i] >= SURF.PATH && (c.lastGatorEnterDay === NONE || day - c.lastGatorEnterDay >= 90)) { c.lastGatorEnterDay = day; M.ticker(state, 1, null, null, i); }
        break;
      }
      case EV.GATOR_INCIDENT: break;    // retired, never emitted
      case EV.GATOR_RELOCATED: break;   // ambient (an officer walking a gator home); no ticker line
      case EV.MOSQUITO_WARNING:
        if (p.firsts.mosquitoDay < 0) { p.firsts.mosquitoDay = day; if (warningsOn(state)) firstWarningDrop(state, c, 'Mosquito warning: standing water on campus.', 'wildlife', fin(e && e.worstTile, NONE)); }
        if (e && Number.isFinite(e.worstTile)) c.worstMosqTile = e.worstTile;
        if (e && fin(e.index, 0) > fin(P.wildlife && P.wildlife.mosq && P.wildlife.mosq.biblical, 0.5)) M.ticker(state, 3);
        c.trig['10'] = true;
        break;
      case EV.ECOLOGY_CHANGED: c.unlockDirty = true; break;
      case EV.WEATHER_HEAT: if (c.heatDay !== day && e && (e.advisory || fin(e.index, 0) >= 92)) { c.heatDay = day; M.ticker(state, 10, { hi: Math.round(fin(e.index, fin(state.weather && state.weather.heat, 0))) }); } break;
      case EV.STORM_NAMED:
        if (e && e.nearMiss) break;
        c.trig['12'] = true;
        if (warningsOn(state) || (yearOf(day) === 1 && !p.hints.noFirstWarnings)) { call('session', 'setSpeed', state, 1, 'cone'); if (!p.hints.pauseToPlan) { p.hints.pauseToPlan = true; ui(state, 'hint', 'pauseToPlan', 'Pause to plan'); } }
        break;
      case EV.STORM_WATCH: break;
      case EV.STORM_BANDS: if (!(e && e.nearMiss)) M.ticker(state, 46); break;
      case EV.STORM_LANDFALL: {
        if (e && e.nearMiss) break;
        const sh = call('buildings', 'shelter', state) || { ok: false };
        const st = state.storms && state.storms.current;
        c.shelterOk = !!(sh.ok || (st && (st.evacuated || st.shelterOverflow)));
        if (st) { c.lastStormCat = fin(st.cat, 0); c.lastStormName = st.name || ''; }
        const o12 = ost(state, '12');
        if (o12.state === 'active') { const r = stormChecklist(state); if (r.progress >= r.goal) M.complete(state, '12'); else M.dismiss(state, '12'); }
        else if (o12.state === 'queued') M.dismiss(state, '12');
        c.trig['13'] = true;
        for (const b of blist(state, 'pump')) if (complete(b) && call('hydro', 'pumpRunning', state, b.id)) { M.ticker(state, 17, { n: b.id + 1 }, null, BSU.idx(b.tx, b.ty)); break; }
        break;
      }
      case EV.STORM_REPORT: onStormReport(state, c, e); break;
      case EV.STORM_PASSED: onStormPassed(state, c, e); break;
      case EV.LEVEE_BURROW: c.burrowAlt = !c.burrowAlt; if (c.burrowAlt) M.ticker(state, 6, null, null, fin(e && e.i, NONE)); else M.ticker(state, 57, { x: fin(e && e.tx, fin(e && e.i, 0) % W), y: fin(e && e.ty, (fin(e && e.i, 0) / W) | 0) }, null, fin(e && e.i, NONE)); break;
      case EV.LEVEE_OVERTOP: if (state.hydro && state.hydro.surge && c.overtopDay !== day) { c.overtopDay = day; M.ticker(state, 22, null, null, fin(e && e.i, NONE)); } break;
      case EV.LEVEE_BREACH: break;
      case EV.GAME_KICKOFF:
        if (!e) break;
        if (e.home) { if (e.venue === 'stadium2' || e.venue === 'stadium3') M.ticker(state, 7); else M.ticker(state, 19); }
        if (e.night && (e.venue === 'stadium2' || e.venue === 'stadium3') && !M.earned(state, 'nightFalls')) { M.achieve(state, 'nightFalls'); p.forceFirefliesDay = day; }
        break;
      case EV.GAME_FINAL:
        if (!e) break;
        if (e.home && e.night && (e.venue === 'stadium2' || e.venue === 'stadium3') && !M.earned(state, 'nightFalls')) { M.achieve(state, 'nightFalls'); p.forceFirefliesDay = day; }   // goal steps pass: a night game resolved off-screen sends no kickoff; it was still played
        if (e.home && !M.earned(state, 'bayouField')) M.achieve(state, 'bayouField');
        if (e.won && String(e.opp).toLowerCase().indexOf('magnolia') === 0) M.achieve(state, 'geauxBeatMagnolia');
        break;
      case EV.SEASON_END:
        if (e && e.undefeated) M.achieve(state, 'undefeated');
        if (e && fin(e.wins, 0) >= fin(G.wins18b, 5) && ost(state, '18b').state === 'active') M.complete(state, '18b');
        break;
      case EV.ECON_CARD:
        if (!e) break;
        if (e.kind === 'probation') { M.failureCard(state, 'probation'); onProbation(state); }
        else if (e.kind === 'bankruptcy') M.failureCard(state, 'bankruptcy');
        break;
      case EV.ECON_INCOME: if (e && e.key === 'disaster') M.ticker(state, 55); break;
      case EV.ECON_MONTH: { const st = call('buildings', 'stats', state) || {}; const lots = fin(st.lots, fin(st.parkingLots, 0)); if (lots > 0) M.ticker(state, 5, { n: lots * 40, cars: lots * 30 }); break; }
      case EV.ECON_STAT: if (e && (e.stat === 'students' || e.stat === 'prestige' || e.stat === 'ecology')) c.unlockDirty = true; break;
      case EV.FESTIVAL_START: case EV.FESTIVAL_END: break;
      case EV.CALENDAR_DATE: if (e && typeof e.date === 'string') M._onDate(state, e.date, fin(e.day, day)); break;
      case EV.CALENDAR_DAY: case EV.CALENDAR_MONTH: case EV.CALENDAR_YEAR: break;
      case EV.DECISION_OPEN: if (M.receiverActive(state) && e && e.id) call('ui', 'answerDecision', e.id, 'default'); break;
      case EV.DECISION_CLOSED: break;
      case EV.SETPIECE_END:
        if (e && e.kind === 'parade') endParade(state, c);
        else if (e && e.kind === 'graduation') { p.setPiecesSeen.graduation = true; M.ticker(state, 41, { n: num(c.lastGraduates) }); }
        else if (e && e.kind === 'landfall') { /* storm:report / storm:passed carry the bookkeeping */ }
        else if (e && (e.kind === 'game' || e.kind === 'montage')) p.setPiecesSeen.game = true;   // PLAN_FOOTBALL §1.1 finding 2: unlocks Skip ▸ and the auto-sim montage for later home games
        else if (e && e.kind === 'spring') p.setPiecesSeen.spring = true;   // PLAN_FOOTBALL pass C: later Spring Games are skippable
        break;
      case EV.POWER_BLACKOUT: {
        const ids = (e && Array.isArray(e.affected)) ? e.affected : [];
        for (const id of ids) { const b = state.buildings[id]; if (b && b.type === 'pump') { M.ticker(state, 18, { n: id + 1 }, null, BSU.idx(b.tx, b.ty)); break; } }
        break;
      }
      case EV.MARSH_DRAINED: p.drainedEver = true; break;
      case EV.SKY_PHASE: {
        const ph = e ? e.phase : NONE;
        if (ph === SKY.DUSK) {
          // Mardi Gras parade (§14.3): the first Dusk on or after Feb 8 (the sky cycle is 3 calendar days, so Feb 8 itself may have none), once per year
          { const yr = yearOf(day), feb8 = dateDay('Feb 8', yr); if (p.tutorialStage >= 6 && feb8 >= 0 && day >= feb8 && day <= feb8 + 4 && p.paradeYear !== yr) { c.paradeWanted = day; c.paradeStart = true; } }
          // first gator (§9.2): the first Dusk on or after Feb 9 Y1, any year until Objective 9 has been offered; once per day
          if (p.firsts.gatorDay < 0 && p.tutorialStage >= 6 && day >= dateDay('Feb 9', 1) && c.firstGatorDay !== day) { c.firstGatorDay = day; call('wildlife', 'forceFirstGator', state); }   // calm pass: an ambient first visit (once; Objective 9 is retired)
          if (day % 5 === 0 && bhas(state, 'union') && c.zydecoDay !== day) { c.zydecoDay = day; M.ticker(state, 8); }
        }
        if (ph === SKY.NIGHT && !p.hints.ticker24 && fin(state.wildlife && state.wildlife.fireflies, 0) >= 50) { p.hints.ticker24 = true; M.ticker(state, 24); }
        break;
      }
      case EV.SAVE_LOADED: break;
      default: break;
    }
  }
  const LISTEN = ['building:placed', 'building:complete', 'building:upgraded', 'building:removed', 'building:flooded', 'building:dried', 'building:damaged',
    'ring:changed', 'enroll:round', 'enroll:lock', 'enroll:graduation', 'agent:arrive', 'agent:desireLine', 'gator:campus', 'gator:incident', 'gator:relocated',
    'mosquito:warning', 'ecology:changed', 'weather:cell', 'weather:heat', 'storm:named', 'storm:watch', 'storm:bands', 'storm:landfall', 'storm:report', 'storm:passed',
    'levee:burrow', 'levee:overtop', 'levee:breach', 'game:kickoff', 'game:final', 'season:end', 'econ:card', 'econ:income', 'econ:month', 'econ:stat',
    'festival:start', 'festival:end', 'calendar:date', 'calendar:day', 'calendar:month', 'calendar:year', 'decision:open', 'decision:closed', 'setpiece:end',
    'power:blackout', 'save:loaded', 'marsh:drained', 'sky:phase'];
  function drain(state, c) {
    if (!c.pendingEvents.length) return;
    const list = c.pendingEvents; c.pendingEvents = [];
    c.dirty = true;
    for (const ev of list) { try { handleEvent(state, c, ev.name, ev.payload); } catch (e) { BSU.error('progress', 'event:' + ev.name, e); } }
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------
  M.init = function (state) {
    try {
      const push = function (name) { return function (payload) { const s = BSU.state; if (!s || !s.progress) return; ctx(s).pendingEvents.push({ name: name, payload: payload }); }; };
      for (const name of LISTEN) BSU.events.on(name, push(name), 'progress');
      BSU.events.on('tile:changed', function () { const s = BSU.state; if (s && s.progress) { const c = ctx(s); c.tileDirty = true; c.dirty = true; } }, 'progress');
      if (state) ctx(state);
    } catch (e) { BSU.error('progress', 'init', e); }
  };
  /** newGame (fresh) / load (!fresh): rebuild the closure; lazily initialize the saved keys; fresh fills the voice deck */
  M.reset = function (state, fresh) {
    try {
      C = freshCtx(state);
      lazyKeys(state);
      if (fresh === true) fillVoiceDeck(state);
      const p = pr(state);
      if (p.tutorialStage >= 6) C.stageEntered = 6;
      refreshUnlocks(state, C, false);
    } catch (e) { BSU.error('progress', 'reset', e); }
  };
  M.tick = function (state, flags) {
    if (!state || !state.progress || !state.calendar) return;
    const c = ctx(state), p = pr(state);
    flags = flags || { newDay: false, newMonth: false, newYear: false, day: today(state) };
    const day = today(state);
    c.offeredThisTick = false;
    drain(state, c);
    tutorialTick(state, c);
    if (p.tutorialStage >= 4 && p.tutorialStage < 6 && !M.earned(state, 'welcome') && !c.awaitFounding) { c.awaitFounding = true; c.foundingDeadline = fin(state.tick, 0) + 600; }   // loaded mid-arrival: the pirogues are gone (agents are not saved)
    if (c.awaitFounding && (!has('agents', 'spawnArrival') || fin(state.tick, 0) >= fin(c.foundingDeadline, 1e12))) foundingArrived(state);
    else if (c.awaitFounding && c.foundingIds && c.foundingIds.length) foundingCountUp(state, c);
    // Daily work
    if (flags.newDay) {
      c.dirty = true;
      expireTimers(state);
      if (c.desirePending && c.desirePending.length && day - c.desireDay >= DESIRE_DAYS) flushDesire(state, c, day);
      const pt = parts(day);
      if (pt.date === 'Aug 1') p.skeeterStreak = 0;
      if (pt.month === fin(MG.skeeterMonth, 8)) { const idx = fin(call('wildlife', 'mosqIndex', state), fin(state.wildlife && state.wildlife.mosqIndex, 0)); if (idx < fin(MG.skeeterBeater, 0.1)) p.skeeterStreak = fin(p.skeeterStreak, 0) + 1; else p.skeeterStreak = -100; if (pt.dom === 10 && p.skeeterStreak >= 10) M.achieve(state, 'skeeterBeater'); }
      if (pt.dom === fin(PP.voiceCardDom, 3) && done(state, PP.voiceAfterObjective || '7')) { const o7 = ost(state, PP.voiceAfterObjective || '7'); if (o7.since < 0 || parts(o7.since).month !== pt.month || parts(o7.since).year !== pt.year) M.offerVoice(state); }
      amelieDaily(state);
      { const o = p.objectives.sink1; if (o && o.state === 'done' && day - fin(o.since, 0) >= SINK_REARM_DAYS && sunkHalls(state).length) o.state = 'locked'; }   // balance pass: the sinking goal comes back when another hall drops a foot
      pollMilestones(state);
      checkDeadlines(state, c);
      failureDaily(state, c);
      nightGameScript(state);   // goal steps pass: the daily re-script (a no-op while a scripted game is ahead or Night Falls is earned)
      if (fin(state.sports && state.sports.scriptedNightDay, NONE) === day) M.ticker(state, 34);
      if (fin(state.economy && state.economy.blackoutDays, 0) === 3) M.ticker(state, 54);
      { const stocked = blist(state, 'pond').filter(function (b) { return b.data && fin(b.data.stockedDay, NONE) >= 0 && b.data.stockedDay <= day; }).length; if (stocked > c.stockedSeen && c.stockedSeen >= 0 && day > 0) M.ticker(state, 35); c.stockedSeen = stocked; }
      { const birds = call('wildlife', 'birds', state); if (birds && birds.spoonbills && !p.hints.spoonbills) { p.hints.spoonbills = true; M.ticker(state, 37); if (p.hints.lookoutPending) { p.hints.lookoutPending = false; call('economy', 'bump', state, 'prestige', 1, 'voice:lookout'); } } }
      if (lastTickerDay(state) <= day - 3) tick1Filler(state);
      c.unlockDirty = true; c.nearestDay = NONE;
    }
    // Objective machinery
    evalTriggers(state, c);
    if (c.dirty || flags.newDay) evalGoals(state, c, !!flags.newDay);
    promote(state, c);
    if (c.unlockDirty) refreshUnlocks(state, c, true);
    // Set pieces
    if (c.paradeStart) { if (!startParade(state, c) && day > c.paradeWanted + 1) { c.paradeWanted = NONE; c.paradeStart = false; } }   // another set piece running: retry until the day after
    if (c.gradWanted >= 0 && fin(state.tick, 0) >= c.gradStartTick) { if (startGraduation(state, c) || c.gradWanted !== day) c.gradWanted = NONE; }
    if (state.setPiece && state.setPiece.kind === 'parade') { call('weather', 'scriptSky', state, SKY.DUSK, state.setPiece.tick / Math.max(1, state.setPiece.len)); if (!c.parade) c.parade = buildParade(state); }
    // First-warning restore
    if (c.warning && !c.warning.restored && fin(state.tick, 0) >= c.warning.until) restoreWarning(state, c);
    c.dirty = false; c.tileDirty = false; c.ringDirty = false;
  };
  /** ui: the first-warning notification closed */
  M.warningClosed = function (state) { try { restoreWarning(state, ctx(state)); } catch (e) { BSU.error('progress', 'warningClosed', e); } };

  // ---------------------------------------------------------------------------
  // Debug
  // ---------------------------------------------------------------------------
  M.debugOpen = function (state, open) { try { lazyKeys(state); pr(state).achievementsWhileDebug = !!open; } catch (e) { BSU.error('progress', 'debugOpen', e); } };
  M.fireAllToasts = function (state) {
    try {
      for (const id of ['sandbag', 'shelter', 'fuel', 'gate']) call('weather', '_openToast', state, id);
      call('sports', 'halftime', state);
      call('sports', 'offerPlayThrough', state);
    } catch (e) { BSU.error('progress', 'fireAllToasts', e); }
  };

  // ---------------------------------------------------------------------------
  // selfTest (§10.6; private state, recorder emit, stubbed deps)
  // ---------------------------------------------------------------------------
  M.selfTest = function () {
    const notes = [];
    const A = function (cond, msg) { BSU.assert(cond, 'progress: ' + msg); };
    const saved = {}; for (const k of Object.keys(M._deps)) saved[k] = M._deps[k];
    const savedC = C;
    const rec = [];
    const liveState = BSU.state;
    try {
      M._deps.emit = function (name, payload) { rec.push({ name: name, payload: payload }); };
      const names = function (n) { return rec.filter(function (r) { return r.name === n; }); };
      const s = BSU.newState(1234);
      s.plot.founders = { tx: 30, ty: 10 }; s.plot.rect = { x0: 26, y0: 8, x1: 36, y1: 16 }; s.plot.cove = [BSU.idx(30, 20), BSU.idx(31, 20)]; s.plot.landing = BSU.idx(30, 30); s.plot.landingShoulder = BSU.idx(30, 29); s.plot.mouth = [BSU.idx(30, 22)];
      s.tiles.type.fill(T.DRY);
      const stubs = {
        economy: { post: function () {}, bump: function () {}, addStudents: function (st, n) { st.economy.students += n; }, applyCard: function () {}, setAutoRepair: function () {}, setSuspendCapPenalties: function () {}, setSuppressCoverage: function () {}, buildingValue: function () { return 4e6; } },
        weather: { queueCell: function () {}, suppressRainOn: function () {}, scheduleNearMiss: function () {}, setRunning: function (st, on) { st.calendar.running = !!on; }, forecastSurge: function () { return 5; }, scriptSky: function () {}, _openToast: function () {} },
        wildlife: { forceFirstGator: function () {}, ecology: function () { return 80; }, mosqIndex: function () { return 0; }, birds: function () { return { spoonbills: false }; }, applyEcologyOnce: function () {}, onCampus: function () { return []; }, campusMask: function () { return null; } },
        hydro: { forceSat: function () {}, networks: function () { return []; }, networkAt: function () { return null; }, depthAt: function () { return 0; }, floodedTiles: function () { return []; }, pumpRunning: function () { return false; } },
        buildings: { list: function (st, t) { return (st.buildings || []).filter(function (b) { return b && (!t || b.type === t); }); }, has: function (st, t, mt) { return (st.buildings || []).some(function (b) { return b && b.type === t && b.built >= 1 && (b.tier || 0) >= (mt || 0); }); }, count: function (st, t) { return (st.buildings || []).filter(function (b) { return b && (!t || b.type === t); }).length; }, coveTilesUnreached: function () { return false; }, ringClosed: function () { return false; }, gaps: function () { return { gaps: [], weak: [], gates: [], reachedBuildings: [] }; }, shelter: function () { return { ok: false }; }, stats: function () { return { unrepaired: 0, seats: 0, lots: 0 }; }, boilWaterTriggered: function () { return false; }, clearBoilWater: function () {}, leveeRuns: function () { return []; }, placeRun: function () { return { ok: true }; }, effective: function () { return 1; }, dumpsterTile: function () { return -1; }, boundaryLevees: function () { return []; } },
        session: { startSetPiece: function (st, k, o) { if (st.setPiece) return false; st.setPiece = { kind: k, tick: 0, len: o.len, skippable: !!o.skippable, choices: {}, speedBefore: 1, cameraTouched: false }; return true; }, setSpeed: function () {}, restoreSpeed: function () {}, skipSetPiece: function () {} },
        ui: { card: function () { stubs.uiCards++; }, notify: function () {}, hint: function () {}, selectTool: function () {}, lockTool: function () {}, introduceTab: function () {}, answerDecision: function () {}, closeCard: function () {} },
        render: { panToTile: function () {}, flashTiles: function () {}, particles: { emit: function () {} } },
        sports: { startNightGameScript: function () {}, halftime: function () {}, offerPlayThrough: function () {} },
        agents: { spawnArrival: function () {}, launchCajunNavy: function () {} }, terrain: { paradeRoute: function () { return []; }, setFlag: function () {}, reachableHigh5: function () { return []; } }, audio: { play: function () {} },
        uiCards: 0
      };
      for (const k of Object.keys(stubs)) if (k !== 'uiCards') M._deps[k] = stubs[k];
      M.reset(s, true);
      const flags = function (newDay) { return { newDay: !!newDay, newMonth: false, newYear: false, day: s.calendar.day }; };
      const step = function (n) { for (let i = 0; i < (n || 1); i++) { M.tick(s, flags(false)); s.tick++; } };
      const nextDay = function () { s.calendar.day++; M._onDate(s, parts(s.calendar.day).date, s.calendar.day); M.tick(s, flags(true)); s.tick++; };

      // 1. objective graph
      const allIds = BSU.OBJECTIVE_IDS;
      for (const id of allIds) A(!!od(id), 'data.objectives has ' + id);
      for (const id of allIds) if (TUTORIAL_IDS.indexOf(id) < 0) A(typeof TRIGGERS[id] === 'function', 'objective ' + id + ' has a trigger');
      for (const id of allIds) A(typeof GOALS[id] === 'function', 'objective ' + id + ' has a goal');
      for (const id of allIds) A(kindOf(id) === od(id).kind, 'kind matches data for ' + id);
      // goal steps pass: every goal the card can show has steps: at most one current, the first not done, text within the cap
      for (const id of allIds.concat(Object.keys(EXTRA_OBJ)).concat((data().voiceCards || []).map(function (v) { return 'v:' + v.id; }))) {
        const st = M.goalSteps(s, id, { sites: true }), k = st.findIndex(function (x) { return !x.done; });
        A(st.length >= 1 && st.filter(function (x) { return x.current; }).length <= 1 && (k < 0 || st[k].current) && st.every(function (x) { return x.text && x.text.length <= STEP_TEXT_MAX; }), 'goal ' + id + ' has well-formed steps');
      }
      for (const id of allIds) A(GRANT_IDS.has(id) === !!(od(id).reward && od(id).reward.grant), 'grant reward set matches data for ' + id);

      // 2. scheduler: three interrupts in one tick → one offer per tick, FIFO; background waits; promotes after completion
      s.progress.tutorialStage = 6; C.stageEntered = 6;
      offerObjective(s, '9'); offerObjective(s, '10'); offerObjective(s, '16'); offerObjective(s, '8');
      step(1); A(names(EV.OBJECTIVE_OFFERED).length === 1 && names(EV.OBJECTIVE_OFFERED)[0].payload.id === '9', 'tick 1 offers 9 only');
      A(s.progress.background === null, 'background waits while the interrupt is on the card');
      step(1); A(names(EV.OBJECTIVE_OFFERED).length === 2 && s.progress.background === '8', 'tick 2 promotes the background row');
      M.complete(s, '9'); step(1); A(s.progress.card === '10', 'completing the interrupt promotes the next interrupt (FIFO)');
      offerObjective(s, '12'); step(1); A(s.progress.card === '12' && ost(s, '10').state === 'queued' && s.progress.interruptQueue[0] === '10', 'a storm interrupt preempts the card; the active one returns to the queue front');
      M.dismiss(s, '12'); step(1); A(s.progress.card === '10', 'the preempted interrupt is re-offered');
      M.complete(s, '10'); step(1); A(s.progress.card === '16', '16 after 10');
      M.dismiss(s, '16'); M.dismiss(s, '8'); step(1);
      A(names(EV.OBJECTIVE_COMPLETE).length === 2, 'two completions recorded');

      // 3. timers
      rec.length = 0;
      M.addTimer(s, 'austerity', 1, 5); const d0 = s.calendar.day;
      for (let k = 0; k < 4; k++) nextDay(); A(!!M.timer(s, 'austerity'), 'timer alive before day + 5');
      nextDay(); A(!M.timer(s, 'austerity') && names(EV.TIMER_EXPIRED).some(function (r) { return r.payload.id === 'austerity'; }) && s.calendar.day === d0 + 5, 'timer expires exactly on day + 5');
      M.addTimer(s, 'insurance', 1, -1); M.addTimer(s, 'probation', 1, Infinity);
      A(M.timer(s, 'insurance').untilDay === -1 && M.timer(s, 'probation').untilDay === -1, 'open-ended timers store -1');
      for (let k = 0; k < 1000; k++) { s.calendar.day++; expireTimers(s); }
      A(!!M.timer(s, 'insurance') && !!M.timer(s, 'probation'), 'open-ended timers never expire');
      for (const t of s.progress.timers) A(Number.isFinite(t.untilDay) && Number.isFinite(t.value), 'timer fields finite');
      M.addTimer(s, 'insurance', 0.5, 10); A(s.progress.timers.filter(function (t) { return t.id === 'insurance'; }).length === 1 && M.timer(s, 'insurance').value === 0.5, 're-adding replaces');
      M.addTimer(s, 'voiceApplicants', 40, -1); M.addTimer(s, 'voiceApplicants', 60, -1); A(M.timer(s, 'voiceApplicants').value === 100, 'voiceApplicants accumulates');
      for (const id of M.TIMER_IDS) M.addTimer(s, id, 1, 1);
      A(s.progress.timers.every(function (t) { return TIMER_SET.has(t.id); }), 'every timer id in the registry');
      const src = String(M.addTimer) + String(applyMilestoneReward) + String(voicePayoff) + String(M.answerBoard) + String(M.answerFailure) + String(onStormPassed) + String(endParade) + String(onProbation);
      const re = /addTimer\((?:state|s|st),\s*'([A-Za-z]+)'/g; let mm; while ((mm = re.exec(src))) A(TIMER_SET.has(mm[1]), 'module adds a registered timer id: ' + mm[1]);
      s.progress.timers.length = 0;

      // 4. unlocks
      const rich = BSU.newState(99); rich.economy.students = 20000; rich.economy.prestige = 100; rich.wildlife.ecology = 100;
      for (const id of BSU.MILESTONES) rich.progress.milestones[id] = { earned: true, day: 0 };
      let bid = 0; for (const row of data().catalogList) { rich.buildings.push({ id: bid++, type: row.id, tx: 1, ty: 1, w: 1, h: 1, built: 1, tier: 3, ruin: false }); }
      const richWl = M._deps.wildlife; M._deps.wildlife = { ecology: function (st) { return st.wildlife.ecology; } };
      for (const row of data().catalogList) A(M.unlockOk(rich, row.unlock) && M.unlocked(rich, row.id), 'row unlocks on the rich state: ' + row.id);
      for (const row of data().catalogList) for (const tr of (row.tiers || [])) A(M.unlockOk(rich, tr.unlock), 'tier unlocks on the rich state: ' + row.id + ' ' + tr.tier);
      const empty = BSU.newState(98);
      for (const row of data().catalogList) { const start = !row.unlock || Object.keys(row.unlock).length === 0; A(M.unlocked(empty, row.id) === start, 'empty state: only Start rows unlocked (' + row.id + ')'); if (!start) A(M.unlockReason(empty, row.id).length > 0, 'locked row has a reason: ' + row.id); }
      A(M.unlockReason(empty, 'engineering') === '' || typeof M.unlockReason(empty, 'engineering') === 'string', 'unlockReason is a string');
      M._deps.wildlife = richWl;

      // 5. milestones
      for (const id of BSU.MILESTONES) A(id in MILESTONE_COND, 'milestone has a condition entry: ' + id);
      rec.length = 0; M.achieve(s, 'firstBell'); M.achieve(s, 'firstBell'); A(names(EV.MILESTONE_EARNED).length === 1, 'achieve twice → one event');
      s.progress.achievementsWhileDebug = true; M.achieve(s, 'lightsAreOn'); A(names(EV.MILESTONE_EARNED).length === 1 && !M.earned(s, 'lightsAreOn'), 'no achievements while the debug panel is open'); s.progress.achievementsWhileDebug = false;

      // 6. ticker
      s.ticker.length = 0;
      M.ticker(s, 43, { w: 28, l: 17, opp: 'Magnolia State' });
      A(s.ticker[0].text === 'BSU 28, Magnolia State 17 — FINAL. Bells ring until someone finds the off switch.', 'line 43 formats (got ' + s.ticker[0].text + ')');
      A(s.ticker[0].kind === 'sports', 'line 43 kind sports');
      for (let k = 0; k < 40; k++) M.ticker(s, 'x' + k); A(s.ticker.length === 30, 'ticker buffer ≤ 30');
      s.ticker.length = 0; M.ticker(s, 'quiet'); const d1 = s.calendar.day;
      nextDay(); nextDay(); A(s.ticker.length === 1, 'no filler on days 1–2');
      nextDay(); A(s.ticker.length === 2 && s.ticker[1].day === d1 + 3, 'filler on the silent day 3');

      // 7. showMe
      for (const id of allIds.concat(['plot', 'cove', 'landing', 'crown', 'ring', 'target'])) { const r = M.showMe(s, id); A(r && Number.isFinite(r.tx) && Number.isFinite(r.ty), 'showMe finite for ' + id); }

      // 8. voice deck
      for (const v of data().voiceCards) { A(typeof VOICE_PREREQ[v.id] === 'function', 'voice prereq exists: ' + v.id); A(typeof VOICE_GOALS[v.id] === 'function', 'voice goal exists: ' + v.id); }
      A(s.progress.voiceCards.length === data().voiceCards.length, 'voice deck filled on fresh reset');
      s.economy.students = 300; s.progress.objectives['7'].state = 'done';
      rec.length = 0; M.offerVoice(s); A(names(EV.VOICE_OFFERED).length === 1 && names(EV.VOICE_OFFERED)[0].payload.id === 'quadOak', 'first eligible card offered (quadOak at 300 students)');
      M.answerVoice(s, 'quadOak', false); A(s.progress.voiceCards.find(function (v) { return v.id === 'quadOak'; }).state === 'declined', 'declined card recorded');
      rec.length = 0; M.offerVoice(s); A(names(EV.VOICE_OFFERED).length === 0, 'a declined card is never re-offered');
      s.economy.students = 700; offerObjective(s, '14'); step(1); A(interruptActive(s) && s.progress.card === '14', 'interrupt on the card');
      rec.length = 0; M.offerVoice(s); A(names(EV.VOICE_OFFERED).length === 0, 'voice skipped while an interrupt is active'); M.dismiss(s, '14');

      // 9. Célestine gate
      const s9 = BSU.newState(55); s9.plot.founders = { tx: 30, ty: 10 }; s9.plot.cove = []; s9.progress.tutorialStage = 6;
      M.reset(s9, true); C.stageEntered = 6;
      A(!M.offered(s9, '11'), "'11' not offered before Jun 1");
      s9.calendar.day = dateDay('Jun 1', 1); M._onDate(s9, 'Jun 1', s9.calendar.day); M.tick(s9, { newDay: true, newMonth: false, newYear: false, day: s9.calendar.day });
      A(M.offered(s9, '11'), "'11' offered after Jun 1 + one tick");
      A(rec.every(function (r) { return typeof r.name === 'string'; }), 'all emits went to the recorder');

      // 10. failure cards
      stubs.uiCards = 0;
      M.failureCard(s, 'bankruptcy'); A(s.progress.failure.pendingKind === 'bankruptcy' && stubs.uiCards === 0, 'failureCard records pendingKind and opens no card');
      const t0 = s.progress.timers.length; M.answerFailure(s, 'bankruptcy', 'austerity'); M.answerFailure(s, 'bankruptcy', 'austerity');
      A(s.progress.failure.pendingKind === null && s.progress.failure.bankruptcy === 1 && s.progress.timers.length === t0 + 3, 'answerFailure applies once (' + (s.progress.timers.length - t0) + ' timers)');

      // 11. set pieces start on their dates (parade needs a Dusk, graduation starts next tick)
      s.setPiece = null; s.calendar.day = dateDay('Feb 8', 2); M._onDate(s, 'Feb 8', s.calendar.day); C.pendingEvents.push({ name: EV.SKY_PHASE, payload: { phase: SKY.DUSK, prev: SKY.GOLDEN } }); step(1);
      A(!!s.setPiece && s.setPiece.kind === 'parade', 'parade starts at the first Dusk of Feb 8');
      A(M.parade(s) !== null, 'parade() returns positions during the parade');
      s.setPiece = null; C.pendingEvents.push({ name: EV.SETPIECE_END, payload: { kind: 'parade' } }); step(1); A(s.progress.setPiecesSeen.parade === true, 'parade seen after setpiece:end');
      A(s.progress.setPiecesSeen.game === false, 'game not seen before a game set piece ends');
      C.pendingEvents.push({ name: EV.SETPIECE_END, payload: { kind: 'game' } }); step(1); A(s.progress.setPiecesSeen.game === true && M.setPieceSeen(s, 'game'), 'game seen after setpiece:end{game} (PLAN_FOOTBALL hotfix)');
      s.progress.setPiecesSeen.game = false; C.pendingEvents.push({ name: EV.SETPIECE_END, payload: { kind: 'montage' } }); step(1); A(s.progress.setPiecesSeen.game === true, 'game seen after setpiece:end{montage}');
      s.calendar.day = dateDay('May 5', 2); M._onDate(s, 'May 5', s.calendar.day); step(2); A(!!s.setPiece && s.setPiece.kind === 'graduation', 'graduation starts after May 5');
      s.setPiece = null;

      // finite scan of the private tree's progress branch
      const scan = function (o, path) { if (o == null) return null; if (typeof o === 'number') return Number.isFinite(o) ? null : path; if (typeof o !== 'object') return null; for (const k of Object.keys(o)) { const r = scan(o[k], path + '.' + k); if (r) return r; } return null; };
      A(scan(s.progress, 'progress') === null && scan(s.ticker, 'ticker') === null, 'no non-finite number in progress/ticker');
      notes.push('objective graph, scheduler, timers, unlocks, milestones, ticker, showMe, voice, Célestine gate, failure cards, set pieces');
      return { ok: true, notes: notes.join('; ') };
    } catch (e) {
      return { ok: false, notes: 'progress.selfTest: ' + (e && e.stack || e) };
    } finally {
      for (const k of Object.keys(M._deps)) delete M._deps[k];
      for (const k of Object.keys(saved)) M._deps[k] = saved[k];
      C = savedC;
      if (liveState !== BSU.state) BSU.state = liveState;
    }
  };
})();
