/* RuderWerk – Rudergerät per Bluetooth, Live-Training und Auswertung. Aufbau wie WetterWerk / FunkStille / MuskelWerk */
'use strict';
const N = window.N || null;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const VER = N ? N.version() : '1.0';
const UPD_REPO = 'catcar727/RuderWerk';
const LS = {
  get(k, d) { try { const v = localStorage.getItem('rw_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('rw_' + k, JSON.stringify(v)); } catch (e) {} }
};
const cfg = Object.assign({
  autoConnect: true, autoStart: true, autoPause: true, keepOn: true, vibrate: true, ghost: true,
  targetPace: 135, weekGoal: 20000, maxHr: 185, autoUpdate: true, lastRower: null, lastHr: null, mode: 'free', orient: 'auto', focus: true,
  voice: true, voiceEvery: 'd500', voiceWhat: ['pace', 'spm'], big: 'pace', custom: {n: 6, w: 'd', v: 500, rest: 90},
  prog: null, plan: null, planDone: [], hc: false,
  recUpload: true, name: '', metro: false, metroSpm: 24, metroVol: 2, watchLive: true, monthGoal: 80000, weekKcal: 2000,
  remOn: false, remDays: 21, remMin: 1080, reviewOn: true, duel: null
}, LS.get('cfg', {}));
cfg.game = Object.assign({ghost: {D: 2000, opp: 'best'}, regatta: {D: 1000, lvl: 'mittel'}, hold: {T: 600}, watt: {}}, cfg.game || {});
if (!cfg.prog) cfg.prog = {kind: 'quick', id: cfg.mode || 'free'};
const saveCfg = () => LS.set('cfg', cfg);
let toastT;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), 2600); }
window.onToast = toast;
$$('.vlabel').forEach(e => e.textContent = VER);

/* ---------- Formatierung ---------- */
const pad = n => String(n).padStart(2, '0');
function fmtT(s) { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? h + ':' + pad(m) + ':' + pad(x) : m + ':' + pad(x); }
function fmtP(p) { if (!p || !isFinite(p) || p <= 0 || p > 900) return '–:––'; const m = Math.floor(p / 60), s = p - m * 60; return m + ':' + pad(Math.floor(s)) + (p < 600 ? ',' + Math.floor((s % 1) * 10) : ''); }
const fmtPs = p => fmtP(p).replace(/,\d$/, '');
const fmtM = m => Math.round(m || 0).toLocaleString('de-DE');
const fmtKm = m => m >= 10000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : fmtM(m) + ' m';
const fmtDur = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? h + ' h ' + pad(m) + ' min' : m + ' min'; };
const DOW = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const dDate = t => new Date(t).toLocaleDateString('de-DE', {weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric'});
const dTime = t => new Date(t).toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
const powFromPace = p => p > 0 && p < 900 ? 2.8 / Math.pow(p / 500, 3) : 0;      // Concept2-Formel
const paceFromPow = w => w > 0 ? 500 * Math.cbrt(2.8 / w) : 0;
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;

/* ---------- Daten ---------- */
let sessions = [];
function loadSessions() { try { sessions = JSON.parse(N ? N.loadSessions() : (localStorage.getItem('rw_sessions') || '[]')) || []; } catch (e) { sessions = []; } sessions.sort((a, b) => b.start - a.start); }
function saveSessions() { const j = JSON.stringify(sessions); if (N) { if (!N.saveSessions(j)) toast('Speichern fehlgeschlagen'); } else try { localStorage.setItem('rw_sessions', j); } catch (e) {} }

/* ---------- Verbindung & Live-Werte ---------- */
const conn = {rower: {s: 'off', n: '', a: '', p: ''}, hr: {s: 'off', n: '', a: '', p: ''}};
const live = {};          // letzte Werte vom Gerät
let lastDataAt = 0, demo = null;

function btOk(ask) {
  if (!N) return true;
  if (!N.permsOk()) { if (ask) N.requestPerms(); return false; }
  const st = N.btState();
  if (st === 'none') { if (ask) toast('Dieses Gerät hat kein Bluetooth LE'); return false; }
  if (st === 'off') { if (ask) N.enableBt(); return false; }
  return true;
}

window.onConn = o => {
  const c = conn[o.role]; if (!c) return;
  const was = c.s;
  Object.assign(c, {s: o.s, n: o.n || c.n, a: o.a, p: o.p});
  if (o.s === 'on') {
    if (o.role === 'rower') { cfg.lastRower = {a: o.a, n: o.n}; if (was !== 'on') toast('Verbunden mit ' + (o.n || 'Rudergerät')); }
    else { cfg.lastHr = {a: o.a, n: o.n}; if (was !== 'on') toast('Pulsgurt verbunden'); }
    saveCfg();
  }
  if (o.s === 'on' && o.p === 'raw' && was !== 'on') { toast('Unbekanntes Protokoll – der Datenrekorder zeichnet auf' + (cfg.recUpload ? ' und lädt automatisch hoch' : '')); if (N) N.keepScreen(true); rec.t0 = rec.t0 || Date.now(); setTimeout(() => recUpload(true, true), 5000); }
  if (o.role === 'rower' && o.s !== 'on' && was === 'on' && c.p === 'raw') { recUpload(true); if (N && run.st === 'idle') N.keepScreen(false); }
  if (o.role === 'hr' && o.s === 'on' && o.p === 'watch' && was !== 'on') toast('Uhr verbunden – Puls und Live-Werte');
  if (o.s === 'unsupported') toast((o.n || 'Gerät') + ' liefert keine bekannten Rudergerät-Daten');
  if (o.s === 'off' && was === 'on') toast((o.role === 'hr' ? 'Pulsgurt' : 'Rudergerät') + ' getrennt');
  if (o.role === 'hr' && o.s !== 'on') delete live.hrBelt;
  renderConn(); renderLinked(); renderFound();
};

window.onData = o => {
  lastDataAt = Date.now();
  if (o.role === 'hr') { if (o.hr) live.hrBelt = o.hr; return; }
  if (o.bat != null) { live.bat = o.bat; return; }
  for (const k in o) if (k !== 'role') live[k] = o[k];
  if (o.pace != null && (o.pace <= 0 || o.pace > 900)) live.pace = 0;
  feed();
};

function renderConn() {
  const r = conn.rower, b = $('#connBtn');
  const busy = ['connecting', 'discover', 'reconnect'].includes(r.s);
  b.classList.toggle('on', r.s === 'on'); b.classList.toggle('busy', busy);
  let t = 'Nicht verbunden';
  if (r.s === 'on') t = (r.n || 'Rudergerät') + (conn.hr.s === 'on' || live.hr ? ' · ♥' : '');
  else if (r.s === 'reconnect') t = 'Verbinde erneut …';
  else if (busy) t = 'Verbinde …';
  $('#connTxt').textContent = t;
  renderRowState();
}

/* ---------- Programme: Einfach, Intervalle, Spiele, Pläne ---------- */
const rep = (n, st) => Array.from({length: n}, () => Object.assign({}, st));
const PG = (id, name, steps, x) => Object.assign({id, name, steps}, x || {});
const fmtClock = v => v < 60 ? v + ' s' : v % 60 === 0 ? v / 60 + ' min' : fmtT(v);
const QUICK = [
  PG('free', 'Frei', [{w: null}]), PG('d500', '500 m', [{w: 'd', v: 500}]), PG('d1000', '1.000 m', [{w: 'd', v: 1000}]),
  PG('d2000', '2.000 m', [{w: 'd', v: 2000}]), PG('d5000', '5.000 m', [{w: 'd', v: 5000}]),
  PG('t10', '10 min', [{w: 't', v: 600}]), PG('t20', '20 min', [{w: 't', v: 1200}]), PG('t30', '30 min', [{w: 't', v: 1800}])
];
const INT = (id, n, w, v, rest, x) => PG(id, n + ' × ' + (w === 'd' ? fmtM(v) + ' m' : fmtClock(v)), rep(n, {w, v, rest}), Object.assign({sub: 'Pause ' + fmtClock(rest), int: 1}, x || {}));
const INTERVALS = [
  INT('i6x1m', 6, 't', 60, 60), INT('i10x1m', 10, 't', 60, 60), INT('i5x4m', 5, 't', 240, 120),
  INT('i8x250', 8, 'd', 250, 60), INT('i5x500', 5, 'd', 500, 90), INT('i8x500', 8, 'd', 500, 90),
  INT('i4x1000', 4, 'd', 1000, 180), INT('i5x1000', 5, 'd', 1000, 180), INT('i3x1500', 3, 'd', 1500, 180), INT('i3x2000', 3, 'd', 2000, 240),
  PG('ipyr', 'Pyramide', [250, 500, 750, 1000, 750, 500, 250].map(v => ({w: 'd', v, rest: 90})), {sub: '250 → 1.000 → 250 m · Pause 1:30', int: 1}),
  PG('itab', 'Tabata', rep(8, {w: 't', v: 20, rest: 10}), {sub: '8 × 20 s Vollgas · 10 s Pause', int: 1})
];
const intById = id => INTERVALS.find(x => x.id === id);
function customProg() { const c = cfg.custom; return INT('icustom', c.n, c.w, c.v, c.rest, {sub: 'Eigenes Intervall · Pause ' + fmtClock(c.rest)}); }

const GAMES = {
  ghost: {name: 'Gegen dich selbst', sub: 'Ruder gegen dein Geisterboot – deine Bestzeit, deine letzte Fahrt oder die Zielpace.'},
  regatta: {name: 'Regatta', sub: 'Drei Computer-Boote – Neckar, Rhein und Donau. Schaffst du Platz 1?'},
  hold: {name: 'Pace halten', sub: 'Bleib im Korridor ±3 s um deine Zielpace. Jede Sekunde im Korridor gibt Punkte, Serien geben Bonus.'},
  watt: {name: 'Watt-Jagd', sub: '10 Sprints à 15 s mit 45 s Pause. Deine Durchschnitts-Watt jedes Sprints werden zu Punkten.'}
};
function gameProg(type) {
  const o = cfg.game[type] || {};
  if (type === 'ghost' && o.opp === 'duel' && cfg.duel) return PG('g:duel:' + cfg.duel.code, 'Duell · ' + cfg.duel.name + ' · ' + fmtM(cfg.duel.dist) + ' m', [{w: 'd', v: cfg.duel.dist}], {game: 'ghost'});
  if (type === 'ghost') return PG('g:ghost:' + o.D, 'Geisterboot · ' + fmtM(o.D) + ' m', [{w: 'd', v: o.D}], {game: 'ghost'});
  if (type === 'regatta') return PG('g:regatta:' + o.D, 'Regatta · ' + fmtM(o.D) + ' m', [{w: 'd', v: o.D}], {game: 'regatta'});
  if (type === 'hold') return PG('g:hold:' + o.T, 'Pace halten · ' + fmtClock(o.T), [{w: 't', v: o.T}], {game: 'hold'});
  return PG('g:watt', 'Watt-Jagd', rep(10, {w: 't', v: 15, rest: 45}), {game: 'watt', int: 1});
}

const TM = m => PG('t' + m, m + ' min ruhig', [{w: 't', v: m * 60}]);
const DM = m => PG('d' + m, fmtM(m) + ' m', [{w: 'd', v: m}]);
const PLANS = [
  {id: 'start', name: 'Einsteiger', sub: '3 Wochen · 3 Einheiten pro Woche · 15–25 min',
    weeks: [[TM(15), intById('i6x1m'), TM(15)], [TM(20), intById('i10x1m'), DM(2000)], [TM(25), intById('i5x500'), DM(3000)]]},
  {id: '2k', name: '2.000 m schneller', sub: '4 Wochen · Intervalle und Grundlage, am Ende der 2.000-m-Test',
    weeks: [[intById('i4x1000'), TM(30), intById('i8x500')], [intById('i3x1500'), TM(35), intById('i10x1m')], [intById('i5x1000'), TM(40), intById('ipyr')], [intById('i8x250'), TM(20), PG('test2k', '2.000 m Test', [{w: 'd', v: 2000}])]]},
  {id: 'base', name: 'Grundlage aufbauen', sub: '6 Wochen · ruhige lange Einheiten von 20 bis 50 min',
    weeks: [20, 25, 30, 35, 40, 45].map((m, i) => [TM(m), intById(i % 2 ? 'i4x1000' : 'i5x4m'), TM(m + 5)])},
  {id: 'fit', name: 'Fit in 4 Wochen', sub: '4 Wochen · kurz und knackig mit Tabata, Pyramide und Strecke',
    weeks: [[TM(20), intById('itab'), DM(3000)], [TM(25), intById('i10x1m'), DM(4000)], [TM(30), intById('itab'), DM(5000)], [TM(30), intById('ipyr'), DM(6000)]]}
];
const planById = id => PLANS.find(p => p.id === id);
function planNext() {
  const a = cfg.plan; if (!a) return null; const p = planById(a.id); if (!p) return null;
  for (let w = 0; w < p.weeks.length; w++) for (let k = 0; k < p.weeks[w].length; k++) {
    const key = w + '-' + k; if (!a.done[key]) return {plan: p, w, k, key, prog: p.weeks[w][k]};
  }
  return null;
}
const planTotal = p => p.weeks.reduce((a, w) => a + w.length, 0);

function curProg() {
  const c = cfg.prog || {kind: 'quick', id: 'free'};
  if (c.kind === 'int') return intById(c.id) || QUICK[0];
  if (c.kind === 'custom') return customProg();
  if (c.kind === 'game') return gameProg(c.id);
  if (c.kind === 'plan') { const n = planNext(); if (n) return Object.assign({}, n.prog, {name: n.prog.name, planKey: n.key, planId: n.plan.id}); }
  return QUICK.find(q => q.id === c.id) || QUICK[0];
}
function setProg(p) { cfg.prog = p; saveCfg(); if (run.st === 'idle') newRun(); renderModes(); renderLive(); }

/* ---------- Training ---------- */
// run.st: idle | run | pause
let run = {st: 'idle'};
let prev = null; // letzte Rohwerte für Zuwächse
let autoBlock = false, idleStill = 0; // nach Trainingsende erst neu automatisch starten, wenn kurz Ruhe war

function newRun() {
  run = {st: 'idle', t: 0, d: 0, strokes: 0, kcal: 0, kcalDev: null, samples: [], tAcc: 0, startAt: 0, lastTick: 0, still: 0, auto: false,
    prog: curProg(), step: 0, phase: 'work', sT: 0, sD: 0, restEnd: 0, reps: [], ann: {i: 0}, flags: {}, game: null};
}

newRun();

/** Verrechnet neue Gerätewerte (Zuwächse bei Distanz/Zügen, robust gegen Rücksetzen am Gerät). */
function feed() {
  const cur = {dist: live.dist, strokes: live.strokes, kcal: live.kcal};
  if (prev) {
    let dd = cur.dist != null && prev.dist != null ? cur.dist - prev.dist : 0;
    if (dd < 0) dd = cur.dist;               // Gerät wurde zurückgesetzt
    if (dd > 60) dd = 0;                     // Ausreißer
    let ds = cur.strokes != null && prev.strokes != null ? cur.strokes - prev.strokes : 0;
    if (ds < 0) ds = cur.strokes; if (ds > 5) ds = 0;
    let dk = cur.kcal != null && prev.kcal != null ? cur.kcal - prev.kcal : 0;
    if (dk < 0 || dk > 20) dk = 0;
    const moving = dd > 0 || ds > 0;
    if (moving) idleStill = 0;
    if (run.st === 'idle' && moving && cfg.autoStart && !autoBlock && conn.rower.s === 'on') startRun(true);
    if (run.st === 'pause' && run.auto && moving) resumeRun();
    if (run.st === 'run') {
      run.d += dd; run.strokes += ds;
      if (cur.kcal != null) run.kcalDev = (run.kcalDev || 0) + dk;
      if (moving) run.still = 0;
    }
  }
  prev = cur;
}

function startRun(auto) {
  if (run.st === 'run') return;
  autoBlock = false;
  if (run.st === 'idle') { newRun(); run.startAt = Date.now(); run.game = initGame(run.prog); }
  run.st = 'run'; run.auto = false; run.lastTick = performance.now(); run.still = 0;
  if (cfg.keepOn && N) N.keepScreen(true);
  if (cfg.vibrate && N) N.vibrate(60);
  if (auto) toast('Training automatisch gestartet');
  if (run.t < 1) { say(startText(run.prog), true); watchEvent('Los!'); }
  renderCtrl();
}
function pauseRun(auto) { if (run.st !== 'run') return; run.st = 'pause'; run.auto = !!auto; say('Pause'); renderCtrl(); }
function resumeRun() { if (run.st !== 'pause') return; run.st = 'run'; run.auto = false; run.lastTick = performance.now(); run.still = 0; say('Weiter'); renderCtrl(); }

function startText(p) {
  if (p.game === 'ghost') return 'Los! Dein Geisterboot rudert mit.';
  if (p.game === 'regatta') return 'Achtung, los! Regatta über ' + fmtM(p.steps[0].v) + ' Meter.';
  if (p.game === 'hold') return 'Los! Halte deine Zielpace von ' + spokenPace(cfg.targetPace) + '.';
  if (p.steps.length > 1) return 'Los! ' + p.name.replace('×', 'mal').replace(/ m\b/g, ' Meter').replace(/ s\b/g, ' Sekunden').replace(/ min\b/g, ' Minuten') + '. Intervall 1.';
  return 'Training gestartet';
}

function finishRun() {
  if (run.st === 'idle') return;
  const r = run; r.st = 'idle'; autoBlock = true; idleStill = 0;
  if (N) N.keepScreen(false);
  renderCtrl();
  if (r.t < 20 && r.d < 50) { newRun(); toast('Zu kurz – nicht gespeichert'); renderLive(); return; }
  const before = trophyState().map(x => x.id);
  const kmBefore = totalKm();
  const s = buildSession(r);
  sessions.unshift(s);
  // Trainingsplan abhaken
  if (r.prog.planKey && cfg.plan && cfg.plan.id === r.prog.planId) {
    cfg.plan.done[r.prog.planKey] = s.id;
    const p = planById(cfg.plan.id);
    if (Object.keys(cfg.plan.done).length >= planTotal(p)) {
      cfg.planDone = (cfg.planDone || []).concat({id: p.id, at: Date.now()}); cfg.plan = null; cfg.prog = {kind: 'quick', id: 'free'};
      s.planDone = p.name;
    }
    saveCfg();
  }
  s.newTrophies = trophyState().map(x => x.id).filter(id => !before.includes(id));
  s.newStations = STATIONS.filter(st => st[0] > kmBefore && st[0] <= totalKm()).map(st => st[1]);
  saveSessions();
  newRun(); renderModes(); renderLive();
  if (cfg.vibrate && N) N.vibrate(220);
  say(finishText(s), true); watchEvent('Geschafft!');
  pushReminders();
  if (s.game && s.game.code && s.dist >= s.game.D - 1) sbPost('ruderwerk_duel_result', {code: s.game.code, name: (cfg.name || 'Ruderer').slice(0, 40), dur: s.dur}).catch(() => {});
  if (cfg.hc) hcSend(s);
  openDetail(s.id, true);
}
function finishText(s) {
  const L = ['Geschafft.', spokenDist(s.dist) + ' in ' + spokenClock(s.dur) + '.', 'Durchschnitt ' + spokenPace(s.pace) + '.'];
  if (s.game) L.push(gameSpoken(s.game));
  if (s.newTrophies.length) L.push(s.newTrophies.length === 1 ? 'Neuer Pokal: ' + trophyById(s.newTrophies[0]).n + '.' : s.newTrophies.length + ' neue Pokale.');
  if (s.planDone) L.push('Trainingsplan abgeschlossen!');
  return L.join(' ');
}

function buildSession(r) {
  const S = r.samples;
  const pows = S.map(x => x[3]).filter(x => x > 0), hrs = S.map(x => x[5]).filter(x => x > 0), spms = S.map(x => x[2]).filter(x => x > 0);
  const pace = r.d > 0 ? r.t / (r.d / 500) : 0;
  const kcal = r.kcalDev != null && r.kcalDev > 0 ? r.kcalDev : r.kcal;
  const win = (a, b) => S.filter(x => x[0] > a && x[0] <= b);
  const reps = r.prog.steps.length > 1 ? r.reps.map(p => { const w = win(p.t0, p.t1), t = p.t1 - p.t0, d = p.d1 - p.d0;
    return {w: p.w, v: p.v, t: Math.round(t), d: Math.round(d), pace: d > 0 ? +(t / (d / 500)).toFixed(1) : 0,
      spm: Math.round(avg(w.map(x => x[2]).filter(Boolean))), pw: Math.round(avg(w.map(x => x[3]).filter(Boolean))), hr: Math.round(avg(w.map(x => x[5]).filter(Boolean)))}; }) : null;
  const s = {
    id: 's' + r.startAt, start: r.startAt, mode: r.prog.id, prog: {id: r.prog.id, name: r.prog.name, int: !!r.prog.int, game: r.prog.game || null},
    dev: conn.rower.n || (demo ? 'Demo' : ''),
    dur: Math.round(r.t), dist: Math.round(r.d), strokes: r.strokes,
    spm: spms.length ? +avg(spms).toFixed(1) : (r.t ? +(r.strokes / (r.t / 60)).toFixed(1) : 0),
    pace: +pace.toFixed(1), pw: Math.round(avg(pows)), pwMax: Math.round(Math.max(0, ...pows)),
    kcal: Math.round(kcal), hr: Math.round(avg(hrs)), hrMax: Math.max(0, ...hrs), note: '', s: S
  };
  if (reps) s.reps = reps;
  if (r.game) s.game = gameResult(r, s);
  return s;
}

/* ---------- Intervall-Ablauf ---------- */
function endStep() {
  const st = run.prog.steps[run.step];
  run.reps.push({w: st.w, v: st.v, t0: run.sT, t1: run.t, d0: run.sD, d1: run.d});
  if (run.game && run.game.type === 'watt') {
    const w = run.samples.filter(x => x[0] > run.sT && x[0] <= run.t).map(x => x[3]).filter(Boolean);
    const sc = Math.round(avg(w)); run.game.score += sc; run.game.reps.push(sc);
    say(sc + ' Watt. ' + run.game.score + ' Punkte.');
  }
  if (run.step >= run.prog.steps.length - 1) return finishRun();
  if (st.rest > 0) {
    run.phase = 'rest'; run.restEnd = run.t + st.rest; watchEvent('Pause');
    if (cfg.vibrate && N) N.vibrate(300);
    if (!(run.game && run.game.type === 'watt')) {
      const p = run.reps[run.reps.length - 1], t = p.t1 - p.t0, d = p.d1 - p.d0;
      say('Pause, ' + spokenClock(st.rest) + '. ' + (d > 20 ? 'Intervall ' + (run.step + 1) + ': ' + spokenPace(t / (d / 500)) + '.' : ''));
    } else say('Pause, ' + spokenClock(st.rest) + '.');
  } else beginStep(run.step + 1);
}
function beginStep(i) {
  run.step = i; run.phase = 'work'; run.sT = run.t; run.sD = run.d; run.still = 0;
  if (cfg.vibrate && N) N.vibrate(400);
  say('Los! Intervall ' + (i + 1) + ' von ' + run.prog.steps.length + '.', true);
  watchEvent('Los! Intervall ' + (i + 1));
}

// Takt: Zeit hochzählen, Probe pro Sekunde, Auto-Pause, Ziel prüfen
setInterval(() => {
  const now = performance.now();
  if (Date.now() - lastDataAt > 4000 && live.spm) { live.spm = 0; live.pace = 0; live.power = 0; }
  if (run.st === 'idle' && autoBlock) { idleStill += .25; if (idleStill > 5) autoBlock = false; }
  if (run.st === 'run') {
    const dt = Math.min(2, (now - run.lastTick) / 1000); run.lastTick = now;
    run.t += dt; run.tAcc += dt; run.still += dt;
    // Kein Distanzwert vom Gerät → aus Pace integrieren
    if (live.dist == null && curPace() > 0) run.d += 500 / curPace() * dt;
    const pw = curPow(); run.kcal += (4 * pw + 300) / 3600 * dt * (pw > 0 ? 1 : 0.25);
    if (run.tAcc >= 1) {
      run.tAcc -= 1;
      run.samples.push([Math.round(run.t), Math.round(run.d * 10) / 10, Math.round(live.spm || 0), Math.round(pw), Math.round(curPace() * 10) / 10, curHr() || 0]);
      gameSecond();
    }
    const p = run.prog, st = p.steps[run.step], multi = p.steps.length > 1;
    if (cfg.autoPause && !multi && !p.game && run.still > 7 && conn.rower.s === 'on') pauseRun(true);
    if (run.st === 'run') {
      if (run.phase === 'work') {
        stepHints(st);
        const done = st.w === 'd' ? run.d - run.sD >= st.v : st.w === 't' ? run.t - run.sT >= st.v : false;
        if (done) endStep(); else voiceTick();
      } else {
        const left = run.restEnd - run.t;
        [10, 3, 2, 1].forEach(n => { if (n === 10 && st.rest < 30) return; if (left <= n + .1 && !run.flags['c' + run.step + n]) { run.flags['c' + run.step + n] = 1; say(n === 10 ? 'Noch 10 Sekunden' : String(n), n < 10); } });
        if (left <= 0) beginStep(run.step + 1);
      }
    }
  }
  metroTick(); watchTick();
  renderLive();
}, 250);

function stepHints(st) {
  const k = 'h' + run.step;
  if (st.w === 'd' && st.v >= 500 && st.v - (run.d - run.sD) <= 100 && !run.flags[k]) { run.flags[k] = 1; say('Noch 100 Meter!'); }
  if (st.w === 't' && st.v >= 60 && st.v - (run.t - run.sT) <= 10 && !run.flags[k]) { run.flags[k] = 1; say('Noch 10 Sekunden!'); }
}

const curPace = () => live.pace > 0 ? live.pace : (live.power > 0 ? paceFromPow(live.power) : 0);
const curPow = () => live.power > 0 ? live.power : (live.pace > 0 ? powFromPace(live.pace) : 0);
const curHr = () => live.hrBelt || live.hr || 0;
const recentPace = () => { const S = run.samples.slice(-10).map(x => x[4]).filter(Boolean); return S.length ? avg(S) : curPace(); };

/* ---------- Sprachansagen ---------- */
function say(t, now) { if (!cfg.voice || !t || !N || !N.speak) return; try { N.speak(t, !!now); } catch (e) {} }
function spokenPace(p) { if (!p || p > 900) return ''; p = Math.round(p); const m = Math.floor(p / 60), s = p % 60; return (m === 1 ? '1 Minute' : m + ' Minuten') + (s ? ' ' + s : ''); }
function spokenClock(v) { v = Math.round(v); const h = Math.floor(v / 3600), m = Math.floor(v % 3600 / 60), s = v % 60; const L = []; if (h) L.push(h + (h === 1 ? ' Stunde' : ' Stunden')); if (m) L.push(m + (m === 1 ? ' Minute' : ' Minuten')); if (s && !h) L.push(s + (s === 1 ? ' Sekunde' : ' Sekunden')); return L.join(' ') || '0 Sekunden'; }
const spokenDist = d => Math.round(d) + ' Meter';
function voiceTick() {
  if (!cfg.voice) return;
  const e = cfg.voiceEvery, unit = e[0], v = +e.slice(1);
  const x = unit === 'd' ? run.d : run.t, idx = Math.floor(x / v);
  if (idx > run.ann.i) { run.ann.i = idx; say(statusText(unit === 'd' ? spokenDist(idx * v) : spokenClock(idx * v))); }
}
function statusText(lead) {
  const L = [lead + '.'], w = cfg.voiceWhat;
  if (w.includes('pace') && recentPace()) L.push('Pace ' + spokenPace(recentPace()) + '.');
  if (w.includes('spm') && live.spm) L.push('Schlagzahl ' + Math.round(live.spm) + '.');
  if (w.includes('pow') && curPow()) L.push(Math.round(curPow()) + ' Watt.');
  if (w.includes('hr') && curHr()) L.push('Puls ' + curHr() + '.');
  if (w.includes('avg') && run.d > 50) L.push('Schnitt ' + spokenPace(run.t / (run.d / 500)) + '.');
  const g = gameStatusSpoken(); if (g) L.push(g);
  return L.join(' ');
}

/* ---------- Spiele ---------- */
function bestWin(S, D) {
  if (!S || S.length < 2 || S[S.length - 1][1] < D) return null;
  let best = Infinity, b0 = 0, i = 0;
  for (let j = 1; j < S.length; j++) {
    const target = S[j][1] - D; if (target < 0) continue;
    while (i + 1 < j && S[i + 1][1] <= target) i++;
    const a = S[i], b = S[i + 1] || a;
    const ti = b[1] > a[1] ? a[0] + (b[0] - a[0]) * ((target - a[1]) / (b[1] - a[1])) : a[0];
    if (S[j][0] - ti < best) { best = S[j][0] - ti; b0 = ti; }
  }
  return isFinite(best) && best > 0 ? {t: best, t0: b0} : null;
}
function distAt(S, t) { if (!S.length) return 0; if (t <= S[0][0]) return S[0][1] * Math.max(0, t) / Math.max(1, S[0][0]); for (let i = 1; i < S.length; i++) if (S[i][0] >= t) { const a = S[i - 1], b = S[i]; return a[1] + (b[1] - a[1]) * ((t - a[0]) / Math.max(.01, b[0] - a[0])); } return S[S.length - 1][1]; }
function timeAt(S, d) { for (let i = 1; i < S.length; i++) if (S[i][1] >= d) { const a = S[i - 1], b = S[i]; return a[0] + (b[0] - a[0]) * ((d - a[1]) / Math.max(.01, b[1] - a[1])); } return 0; }
function ghostCurve(D, opp) {
  if (opp === 'duel' && cfg.duel) { const S = cfg.duel.samples, T = timeAt(S, D) || cfg.duel.dur; return {f: e => Math.min(D, distAt(S, e)), T, label: 'Duell · ' + cfg.duel.name + ' ' + fmtT(T), code: cfg.duel.code}; }
  if (opp === 'best') {
    let c = null;
    sessions.forEach(s => { const r = s.s && bestWin(s.s, D); if (r && (!c || r.t < c.T)) c = {S: s.s, t0: r.t0, T: r.t}; });
    if (c) { const d0 = distAt(c.S, c.t0); return {f: e => Math.min(D, distAt(c.S, c.t0 + e) - d0), T: c.T, label: 'Bestzeit ' + fmtT(c.T)}; }
  }
  if (opp === 'last') {
    const s = sessions.find(s => s.s && s.s.length > 5 && s.dist >= D);
    if (s) { const T = timeAt(s.s, D); return {f: e => Math.min(D, distAt(s.s, e)), T, label: 'Letzte Fahrt ' + fmtT(T)}; }
  }
  const p = cfg.targetPace; return {f: e => Math.min(D, e * 500 / p), T: D / 500 * p, label: 'Zielpace ' + fmtPs(p)};
}
function initGame(p) {
  if (!p.game) return null;
  const D = p.steps[0].v, o = cfg.game[p.game] || {};
  if (p.game === 'ghost') return {type: 'ghost', D, ghost: ghostCurve(D, o.opp), opp: o.opp};
  if (p.game === 'regatta') {
    const bw = sessions.reduce((a, s) => { const r = s.s && bestWin(s.s, D); return r && (!a || r.t < a) ? r.t : a; }, 0);
    const base = (bw ? bw / (D / 500) : cfg.targetPace) + ({locker: 7, mittel: 1, stark: -4}[o.lvl] || 0);
    return {type: 'regatta', D, lvl: o.lvl, boats: [{n: 'Neckar', p: base + 6}, {n: 'Rhein', p: base}, {n: 'Donau', p: base - 4}]};
  }
  if (p.game === 'hold') return {type: 'hold', band: 3, score: 0, streak: 0, bestStreak: 0, inn: 0, tot: 0};
  if (p.game === 'watt') return {type: 'watt', score: 0, reps: []};
  return null;
}
function gameSecond() {
  const g = run.game; if (!g || g.type !== 'hold' || run.phase !== 'work') return;
  const p = recentPace(); g.tot++;
  if (p && Math.abs(p - cfg.targetPace) <= g.band) { g.inn++; g.streak++; g.score += 1 + Math.floor(g.streak / 30); g.bestStreak = Math.max(g.bestStreak, g.streak); }
  else { if (g.streak >= 20) say('Korridor verlassen'); g.streak = 0; }
}
function placeNow(g) { const me = run.d; return 1 + g.boats.filter(b => Math.min(g.D, run.t * 500 / b.p) > me).length; }
function gameStatusSpoken() {
  const g = run.game; if (!g) return '';
  if (g.type === 'ghost') { const diff = Math.round(run.d - g.ghost.f(run.t)); return diff >= 0 ? diff + ' Meter vor deinem Geist.' : -diff + ' Meter hinter deinem Geist.'; }
  if (g.type === 'regatta') return 'Platz ' + placeNow(g) + '.';
  if (g.type === 'hold') return Math.round(g.inn / Math.max(1, g.tot) * 100) + ' Prozent im Korridor.';
  return '';
}
function gameResult(r, s) {
  const g = r.game;
  if (g.type === 'ghost') { const diff = g.ghost.T - r.t; return {type: 'ghost', D: g.D, won: diff > 0 && r.d >= g.D - 1, diff: +diff.toFixed(1), opp: g.ghost.label, code: g.ghost.code || null}; }
  if (g.type === 'regatta') { const done = r.d >= g.D - 1; const place = done ? 1 + g.boats.filter(b => g.D / 500 * b.p < r.t).length : 4; return {type: 'regatta', D: g.D, lvl: g.lvl, place, of: 4, boats: g.boats.map(b => ({n: b.n, t: +(g.D / 500 * b.p).toFixed(1)}))}; }
  if (g.type === 'hold') return {type: 'hold', score: g.score, pct: +(g.inn / Math.max(1, g.tot)).toFixed(3), streak: g.bestStreak, target: cfg.targetPace};
  if (g.type === 'watt') return {type: 'watt', score: g.score, reps: g.reps};
  return null;
}
function gameSpoken(g) {
  if (g.type === 'ghost') return g.won ? 'Du hast deinen Geist um ' + Math.abs(g.diff).toFixed(1).replace('.', ',') + ' Sekunden geschlagen!' : 'Dein Geist war ' + Math.abs(g.diff).toFixed(1).replace('.', ',') + ' Sekunden schneller.';
  if (g.type === 'regatta') return g.place === 1 ? 'Sieg! Platz 1.' : 'Platz ' + g.place + ' von 4.';
  if (g.type === 'hold') return Math.round(g.pct * 100) + ' Prozent im Korridor, ' + g.score + ' Punkte.';
  if (g.type === 'watt') return g.score + ' Punkte.';
  return '';
}
function gameLine(g) {
  if (!g) return '';
  if (g.type === 'ghost') return (g.won ? 'Geist geschlagen · ' : 'Geist vorn · ') + (g.diff >= 0 ? '−' : '+') + Math.abs(g.diff).toFixed(1).replace('.', ',') + ' s';
  if (g.type === 'regatta') return 'Regatta · Platz ' + g.place + ' von 4';
  if (g.type === 'hold') return 'Pace halten · ' + Math.round(g.pct * 100) + ' % · ' + g.score + ' Punkte';
  if (g.type === 'watt') return 'Watt-Jagd · ' + g.score + ' Punkte';
  return '';
}
function renderRace() {
  const g = run.game, el = $('#race');
  const on = g && (g.type === 'ghost' || g.type === 'regatta') && run.st !== 'idle';
  el.hidden = !on; document.body.classList.toggle('racing', !!on);
  if (!on) return;
  const lanes = g.type === 'ghost' ? [{n: 'Du', d: run.d, me: 1}, {n: 'Geist', d: g.ghost.f(run.t), gh: 1}]
    : [{n: 'Du', d: run.d, me: 1}].concat(g.boats.map(b => ({n: b.n, d: Math.min(g.D, run.t * 500 / b.p)})));
  const W = 300, LH = 18, H = lanes.length * LH + 4;
  const boat = (x, y, c) => `<g transform="translate(${x},${y})"><path class="${c}" d="M-22 0h22l-4 3.4h-15z"/><path class="${c} oar" d="M-13 -5.5l3 12M-8 -5.5l3 12"/></g>`;
  $('#race').innerHTML = `<div class="spark-h"><span>${g.type === 'ghost' ? esc(g.ghost.label) : 'Regatta · Stufe ' + g.lvl}</span><span class="muted">${g.type === 'ghost' ? (() => { const d = Math.round(run.d - g.ghost.f(run.t)); return (d >= 0 ? '+' : '−') + Math.abs(d) + ' m'; })() : 'Platz ' + placeNow(g) + ' von 4'}</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="lane">${lanes.map((l, i) => { const y = i * LH + 11, x = 52 + Math.min(1, l.d / g.D) * (W - 62); return `<path class="ln" d="M30 ${y + 4}H${W - 10}"/><text x="0" y="${y + 3}">${l.n}</text>${boat(x, y, l.me ? 'me' : l.gh ? 'gh' : 'cp')}`; }).join('')}<path class="fin" d="M${W - 10} 0V${H}"/></svg>`;
}

/* ---------- Anzeige ---------- */
const BIG = {pace: 'Pace', pow: 'Watt', spm: 'Schlagzahl', hr: 'Puls'};
function renderLive() {
  const p = run.prog, st = p.steps[run.step] || p.steps[0], active = run.st !== 'idle';
  const rest = active && run.phase === 'rest';
  const sd = active ? run.d - run.sD : 0, stt = active ? run.t - run.sT : 0;
  // große Anzeige
  let big, lbl;
  if (rest) { big = fmtT(Math.max(0, run.restEnd - run.t)); lbl = 'Pause <span class="muted">· gleich Intervall ' + (run.step + 2) + '</span>'; }
  else if (cfg.big === 'pow') { big = curPow() ? Math.round(curPow()) : '–'; lbl = 'Watt'; }
  else if (cfg.big === 'spm') { big = live.spm ? Math.round(live.spm) : '–'; lbl = 'Schlagzahl <span class="muted">/min</span>'; }
  else if (cfg.big === 'hr') { big = curHr() || '–'; lbl = 'Puls'; }
  else { big = fmtP(curPace()).replace(/,\d$/, ''); lbl = 'Pace <span class="muted">/500 m</span>'; }
  $('#mPace').textContent = big; $('#bigLbl').innerHTML = lbl;
  $('.pace-big').classList.toggle('rest', !!rest);
  const tLeft = st.w === 't' && active, dLeft = st.w === 'd' && active;
  $('#mTime').textContent = fmtT(tLeft && !rest ? st.v - stt : run.t);
  $('#mTime').nextElementSibling.textContent = tLeft && !rest ? 'Restzeit' : 'Zeit';
  $('#mDist').textContent = fmtM(dLeft && !rest ? Math.max(0, st.v - sd) : run.d);
  $('#mDist').nextElementSibling.textContent = dLeft && !rest ? 'Rest-Meter' : 'Meter';
  $('#mSpm').textContent = live.spm ? Math.round(live.spm) : '–';
  const pw = curPow(); $('#mPow').textContent = pw ? Math.round(pw) : '–';
  const hr = curHr(); $('#mHr').textContent = hr || '–';
  $('#mHr').parentElement.classList.toggle('hz', hr > 0 && hr >= cfg.maxHr * .9);
  $('#mKcal').textContent = Math.round(run.kcalDev != null && run.kcalDev > 0 ? run.kcalDev : run.kcal);
  $('#mStr').textContent = run.strokes;
  $('#mAvg').textContent = run.d > 5 ? fmtPs(run.t / (run.d / 500)) : '–:––';
  // Zeile unter der großen Zahl
  const g = run.game;
  if (g && g.type === 'hold' && active) {
    const inBand = Math.abs(recentPace() - cfg.targetPace) <= g.band;
    $('#ghost').innerHTML = `Korridor ${fmtPs(cfg.targetPace - g.band)}–${fmtPs(cfg.targetPace + g.band)} · <b class="${inBand ? 'ahead' : 'behind'}">${inBand ? 'drin' : 'draußen'}</b> · ${g.score} Punkte · Serie ${g.streak} s`;
  } else if (g && g.type === 'watt' && active) {
    $('#ghost').innerHTML = `Watt-Jagd · <b class="ahead">${g.score}</b> Punkte${g.reps.length ? ' · letzter Sprint ' + g.reps[g.reps.length - 1] + ' W' : ''}`;
  } else if (cfg.ghost && active && run.t > 3 && !g) {
    const gd = run.t * 500 / cfg.targetPace, diff = Math.round(run.d - gd);
    $('#ghost').innerHTML = `Ziel ${fmtPs(cfg.targetPace)}: <b class="${diff >= 0 ? 'ahead' : 'behind'}">${diff >= 0 ? '+' : '−'}${Math.abs(diff)} m</b>`;
  } else $('#ghost').textContent = !active && cfg.ghost ? 'Zielpace ' + fmtPs(cfg.targetPace) + (cfg.big !== 'pace' || true ? ' · Zahl antippen wechselt die Anzeige' : '') : '';
  // Fortschritt / Intervall-Status
  const gb = $('#goalBox'), multi = p.steps.length > 1, has = st.w || multi;
  gb.hidden = !has;
  if (has) {
    let pc, txt;
    if (multi) {
      const n = p.steps.length;
      pc = rest ? 1 - (run.restEnd - run.t) / st.rest : st.w === 'd' ? sd / st.v : stt / st.v;
      txt = esc(p.name) + ' · ' + (active ? (rest ? 'Pause nach ' : 'Intervall ') + (run.step + 1) + ' von ' + n + (rest ? '' : ' · ' + (st.w === 'd' ? fmtM(st.v) + ' m' : fmtClock(st.v))) : n + ' Intervalle · ' + esc(p.sub || ''));
      $('#goalDots').innerHTML = p.steps.map((_, i) => `<i class="${i < run.step || (i === run.step && rest) ? 'done' : i === run.step && active ? 'cur' : ''}"></i>`).join('');
    } else {
      pc = st.w === 'd' ? run.d / st.v : run.t / st.v;
      txt = esc(p.name) + ' · ' + Math.round(Math.min(1, pc) * 100) + ' %' + (active && run.d > 20 && st.w === 'd' ? ' · Prognose ' + fmtT(run.t / run.d * st.v) : active && st.w === 't' && run.t > 20 ? ' · Prognose ' + fmtKm(run.d / run.t * st.v) : '');
      $('#goalDots').innerHTML = '';
    }
    $('#goalFill').style.width = (Math.max(0, Math.min(1, pc || 0)) * 100) + '%';
    $('#goalTxt').innerHTML = txt;
  }
  renderPlanCard();
  renderRace();
  renderSpark();
  if (view === 'row') renderRowState();
}
$('.pace-big').addEventListener('click', () => {
  const k = Object.keys(BIG), i = k.indexOf(cfg.big); cfg.big = k[(i + 1) % k.length]; saveCfg(); renderLive(); toast('Große Anzeige: ' + BIG[cfg.big]);
});

function renderPlanCard() {
  const el = $('#planCard'), n = planNext();
  const show = n && run.st === 'idle' && !(run.prog.planKey === n.key);
  el.hidden = !show; if (!show) return;
  el.innerHTML = `<div class="l"><small>Trainingsplan · ${esc(n.plan.name)} · Woche ${n.w + 1}/${n.plan.weeks.length}</small><b>Einheit ${n.k + 1}: ${esc(n.prog.name)}</b></div><button class="btn" id="planLoad">Laden</button>`;
  $('#planLoad').onclick = () => setProg({kind: 'plan'});
}

function renderSpark() {
  const S = run.samples.slice(-120).filter(x => x[4] > 0);
  const svg = $('#spark');
  if (S.length < 2) { svg.innerHTML = ''; $('#sparkR').textContent = ''; return; }
  const ps = S.map(x => x[4]), lo = Math.min(...ps, cfg.targetPace) - 3, hi = Math.max(...ps, cfg.targetPace) + 3;
  const y = p => 4 + (p - lo) / (hi - lo) * 62; // schneller = oben
  const x0 = S[0][0], x1 = Math.max(S[S.length - 1][0], x0 + 1);
  const d = S.map((s, i) => (i ? 'L' : 'M') + ((s[0] - x0) / (x1 - x0) * 300).toFixed(1) + ' ' + y(s[4]).toFixed(1)).join('');
  svg.innerHTML = `<path class="t" d="M0 ${y(cfg.targetPace)}H300"/><path d="${d}"/>`;
  $('#sparkR').textContent = fmtPs(Math.min(...ps)) + ' – ' + fmtPs(Math.max(...ps));
}

function renderRowState() {
  let t;
  if (run.st === 'run') t = run.phase === 'rest' ? 'Pause – locker weiterrudern oder durchatmen' : 'Training läuft' + (cfg.autoPause && run.prog.steps.length === 1 && !run.prog.game ? ' · Auto-Pause an' : '') + (cfg.voice ? ' · Ansagen an' : '');
  else if (run.st === 'pause') t = run.auto ? 'Auto-Pause – einfach weiterrudern' : 'Pausiert';
  else if (conn.rower.s === 'on' && conn.rower.p === 'raw') t = 'Unbekanntes Protokoll – der Datenrekorder zeichnet auf. Öffne ihn über „Geräte“.';
  else if (conn.rower.s === 'on' && autoBlock && cfg.autoStart) t = 'Gespeichert – kurz Ruhe, dann startet das nächste Training automatisch.';
  else if (conn.rower.s === 'on') t = cfg.autoStart ? 'Bereit – losrudern startet das Training automatisch.' : 'Bereit – tippe auf Start.';
  else if (['connecting', 'discover', 'reconnect'].includes(conn.rower.s)) t = 'Verbinde mit ' + (conn.rower.n || 'Rudergerät') + ' …';
  else t = 'Verbinde dein Rudergerät oben rechts, um zu starten.';
  $('#rowState').textContent = t;
}

function renderCtrl() {
  document.body.classList.toggle('rowing', run.st !== 'idle');
  document.body.classList.toggle('focus', !!cfg.focus);
  const b = $('#btnStart'), s = $('#btnStop');
  s.hidden = run.st === 'idle';
  b.classList.toggle('pause', run.st === 'run');
  b.textContent = run.st === 'run' ? 'Pause' : run.st === 'pause' ? 'Weiter' : 'Start';
  $$('#modes .chip').forEach(c => c.disabled = run.st !== 'idle');
  renderRowState();
}

function renderModes() {
  const c = cfg.prog || {kind: 'quick', id: 'free'}, p = curProg();
  const q = QUICK.map(m => `<button class="chip ${c.kind === 'quick' && c.id === m.id ? 'on' : ''}" data-m="${m.id}">${m.l || m.name}</button>`).join('');
  const isInt = c.kind === 'int' || c.kind === 'custom', isGame = c.kind === 'game', isPlan = c.kind === 'plan' && p.planKey;
  $('#modes').innerHTML = (isPlan ? `<button class="chip on" data-x="plan">Plan · ${esc(p.name)}</button>` : '') +
    `<button class="chip ${isInt ? 'on' : ''}" data-x="int">${isInt ? esc(p.name) : 'Intervalle'} ▾</button><button class="chip ${isGame ? 'on' : ''}" data-x="game">${isGame ? esc(GAMES[c.id].name) : 'Spiele'} ▾</button>` + q;
}
$('#modes').addEventListener('click', e => {
  if (run.st !== 'idle') return;
  const x = e.target.closest('[data-x]');
  if (x) { if (x.dataset.x === 'int') openIntervals(); else if (x.dataset.x === 'game') openGames(); else show('goals'); return; }
  const b = e.target.closest('[data-m]'); if (!b) return;
  setProg({kind: 'quick', id: b.dataset.m});
});
$('#btnStart').addEventListener('click', () => {
  if (run.st === 'run') return pauseRun(false);
  if (run.st === 'pause') return resumeRun();
  if (conn.rower.s !== 'on') { openScan(); return toast('Erst ein Rudergerät verbinden'); }
  startRun(false);
});
$('#btnStop').addEventListener('click', () => {
  const was = run.st; pauseRun(false);
  confirmBox('Training beenden?', 'Die Einheit wird gespeichert und ausgewertet.', 'Beenden & speichern', finishRun, () => { if (was === 'run') resumeRun(); });
});

/* ---------- Auswahl: Intervalle & Spiele ---------- */
function openIntervals() {
  const c = cfg.custom;
  openSheet('Intervalle', `<div class="plist">${INTERVALS.map(p => `<button class="prow ${cfg.prog && cfg.prog.kind === 'int' && cfg.prog.id === p.id ? 'on' : ''}" data-int="${p.id}"><b>${esc(p.name)}</b><small>${esc(p.sub)} · ca. ${estMin(p)} min</small></button>`).join('')}</div>
    <div class="fb-l">Eigenes Intervall</div>
    <div class="set"><div class="l">Wiederholungen</div><div class="step"><button data-cs="n" data-dir="-1">−</button><b>${c.n} ×</b><button data-cs="n" data-dir="1">+</button></div></div>
    <div class="set"><div class="l">Belastung<div class="chips" style="margin-top:8px"><button class="chip ${c.w === 'd' ? 'on' : ''}" data-cw="d">Meter</button><button class="chip ${c.w === 't' ? 'on' : ''}" data-cw="t">Zeit</button></div></div><div class="step"><button data-cs="v" data-dir="-1">−</button><b>${c.w === 'd' ? fmtM(c.v) + ' m' : fmtClock(c.v)}</b><button data-cs="v" data-dir="1">+</button></div></div>
    <div class="set"><div class="l">Pause</div><div class="step"><button data-cs="rest" data-dir="-1">−</button><b>${fmtClock(c.rest)}</b><button data-cs="rest" data-dir="1">+</button></div></div>
    <button class="btn solid wide" data-int="icustom">Eigenes Intervall wählen</button>`);
}
const estMin = p => Math.round(p.steps.reduce((a, s, i) => a + (s.w === 'd' ? s.v / 500 * cfg.targetPace : s.v) + (i < p.steps.length - 1 ? s.rest || 0 : 0), 0) / 60);
$('#sheetBody').addEventListener('click', e => {
  const i = e.target.closest('[data-int]');
  if (i) { setProg(i.dataset.int === 'icustom' ? {kind: 'custom'} : {kind: 'int', id: i.dataset.int}); cbNo = null; closeSheet(); return toast(curProg().name + ' gewählt'); }
  const cs = e.target.closest('[data-cs]');
  if (cs) {
    const c = cfg.custom, k = cs.dataset.cs, d = +cs.dataset.dir;
    if (k === 'n') c.n = Math.min(30, Math.max(2, c.n + d));
    if (k === 'v') c.v = c.w === 'd' ? Math.min(5000, Math.max(100, c.v + d * (c.v >= 1000 ? 250 : 50))) : Math.min(1800, Math.max(10, c.v + d * (c.v >= 120 ? 30 : 10)));
    if (k === 'rest') c.rest = Math.min(600, Math.max(0, c.rest + d * (c.rest >= 120 ? 30 : 10)));
    saveCfg(); return openIntervals();
  }
  const cw = e.target.closest('[data-cw]');
  if (cw) { cfg.custom.w = cw.dataset.cw; cfg.custom.v = cfg.custom.w === 'd' ? 500 : 60; saveCfg(); return openIntervals(); }
  if (e.target.closest('[data-duelload]')) return loadDuel($('#duelIn').value);
  const g = e.target.closest('[data-gsel]');
  if (g) { setProg({kind: 'game', id: g.dataset.gsel}); cbNo = null; closeSheet(); return toast(GAMES[g.dataset.gsel].name + ' gewählt'); }
  const go = e.target.closest('[data-gopt]');
  if (go) { const [type, k, v] = go.dataset.gopt.split(':'); cfg.game[type][k] = isNaN(+v) ? v : +v; saveCfg(); return openGames(); }
});
function openGames() {
  const o = cfg.game, chip = (type, k, v, l) => `<button class="chip ${o[type][k] === v ? 'on' : ''}" data-gopt="${type}:${k}:${v}">${l}</button>`;
  const opt = {
    ghost: `<div class="chips">${chip('ghost', 'opp', 'best', 'Bestzeit')}${chip('ghost', 'opp', 'last', 'Letzte Fahrt')}${chip('ghost', 'opp', 'target', 'Zielpace')}${chip('ghost', 'opp', 'duel', 'Duell-Code')}</div>` +
      (o.ghost.opp === 'duel' ? `<div class="duel-in"><input id="duelIn" maxlength="6" placeholder="Code, z. B. K7MX2Q" value="${cfg.duel ? esc(cfg.duel.code) : ''}" autocapitalize="characters"><button class="btn" data-duelload="1">Laden</button></div>${cfg.duel ? `<div class="muted" style="font-size:12.5px">Gegner: ${esc(cfg.duel.name)} · ${fmtM(cfg.duel.dist)} m in ${fmtT(cfg.duel.dur)}</div>` : ''}`
        : `<div class="chips">${[500, 1000, 2000, 5000].map(D => chip('ghost', 'D', D, fmtM(D) + ' m')).join('')}</div>`),
    regatta: `<div class="chips">${[500, 1000, 2000].map(D => chip('regatta', 'D', D, fmtM(D) + ' m')).join('')}</div><div class="chips">${chip('regatta', 'lvl', 'locker', 'Locker')}${chip('regatta', 'lvl', 'mittel', 'Mittel')}${chip('regatta', 'lvl', 'stark', 'Stark')}</div>`,
    hold: `<div class="chips">${[300, 600, 1200].map(T => chip('hold', 'T', T, fmtClock(T))).join('')}</div>`,
    watt: ''
  };
  openSheet('Spiele', Object.keys(GAMES).map(k => `<div class="game"><div class="gh"><b>${GAMES[k].name}</b>${gameRecord(k) ? `<span class="muted">${gameRecord(k)}</span>` : ''}</div><p>${GAMES[k].sub}</p>${opt[k]}<button class="btn ${cfg.prog && cfg.prog.kind === 'game' && cfg.prog.id === k ? 'solid' : ''}" data-gsel="${k}">${cfg.prog && cfg.prog.kind === 'game' && cfg.prog.id === k ? 'Gewählt' : 'Spielen'}</button></div>`).join(''));
}
function gameRecord(k) {
  const G = sessions.filter(s => s.game && s.game.type === k).map(s => s.game);
  if (!G.length) return '';
  if (k === 'ghost') return G.filter(g => g.won).length + ' von ' + G.length + ' gewonnen';
  if (k === 'regatta') return G.filter(g => g.place === 1).length + ' Siege · ' + G.length + ' Rennen';
  if (k === 'hold') return 'Rekord ' + Math.max(...G.map(g => g.score)) + ' Punkte';
  if (k === 'watt') return 'Rekord ' + Math.max(...G.map(g => g.score)) + ' Punkte';
  return '';
}

/* ---------- Demo-Rudergerät (zum Ausprobieren ohne Gerät) ---------- */
function startDemo() {
  stopDemo(); closeScan();
  let d = 0, k = 0, str = 0, t = 0, ph = 0;
  conn.rower = {s: 'on', n: 'Demo-Rudergerät', a: 'demo', p: 'demo'}; renderConn();
  toast('Demo verbunden – rudert in 3 Sekunden los');
  demo = setInterval(() => {
    t += .5; if (t < 3) { window.onData({role: 'rower', dist: 0, strokes: 0, spm: 0, pace: 0}); return; }
    ph += .5;
    const spm = 24 + Math.sin(ph / 40) * 3 + Math.random(), pace = 128 + Math.sin(ph / 25) * 6 + Math.random() * 2;
    d += 500 / pace * .5; k += (4 * powFromPace(pace) + 300) / 3600 * .5; str += spm / 120;
    window.onData({role: 'rower', dist: Math.floor(d), strokes: Math.floor(str), spm: Math.round(spm * 2) / 2, pace: Math.round(pace), power: Math.round(powFromPace(pace)), hr: Math.round(128 + ph / 12 + Math.random() * 3)});
  }, 500);
}
function stopDemo() { if (demo) { clearInterval(demo); demo = null; } if (conn.rower.a === 'demo') { conn.rower = {s: 'off', n: '', a: '', p: ''}; ['spm', 'pace', 'power', 'hr', 'dist', 'strokes'].forEach(k => delete live[k]); prev = null; renderConn(); } }

/* ---------- Gerätesuche ---------- */
const found = new Map();
let scanOn = false, scanFilter = 'fit';
const KIND = {
  rower: {l: 'Rudergerät (FTMS)', fit: 1, role: 'rower'}, c2: {l: 'Concept2 PM5', fit: 1, role: 'rower'},
  ftms: {l: 'Fitnessgerät (FTMS)', fit: 1, role: 'rower'}, hr: {l: 'Pulsgurt', fit: 1, role: 'hr'}, watch: {l: 'Uhr · RuderWerk Uhr', fit: 1, role: 'hr'}, other: {l: 'Bluetooth-Gerät', fit: 0, role: 'rower'}
};
const ROWISH = /row|ruder|rudern|pm5|concept|c2|ftms|kingsmith|merach|xterra|skandika|hydrow|waterrower|sportstech|capital|kettler|first ?degree|domyos|aviron|ergatta|yosuda|echelon|renpho|snode/i;
const ICON = {
  rower: '<svg viewBox="0 0 24 24"><path d="M4 13q8 3.5 16 0M8 5l8 14"/></svg>',
  hr: '<svg viewBox="0 0 24 24"><path d="M12 19s-7-4.4-7-9.3A3.7 3.7 0 0 1 12 7a3.7 3.7 0 0 1 7 2.7C19 14.6 12 19 12 19z"/></svg>',
  other: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg>'
};
window.onScan = o => {
  const k = o.k === 'other' && ROWISH.test(o.n) ? 'rower' : o.k === 'hr' && /watch|galaxy|uhr|wear/i.test(o.n) ? 'watch' : o.k;
  found.set(o.a, Object.assign(found.get(o.a) || {}, o, {k, seen: Date.now()}));
  renderFound();
};
window.onScanState = on => {
  scanOn = !!on; $('#radar').classList.toggle('on', scanOn);
  $('#scanTitle').textContent = scanOn ? 'Suche läuft …' : found.size ? found.size + (found.size === 1 ? ' Gerät gefunden' : ' Geräte gefunden') : 'Suche bereit';
  $('#scanSub').textContent = scanOn ? 'Rudergerät einschalten und kurz anrudern, damit es sichtbar wird.' : 'Tippe auf ein Gerät, um dich zu verbinden.';
  $('#scanGo').textContent = scanOn ? 'Suche stoppen' : found.size ? 'Erneut suchen' : 'Suche starten';
};
function sig(r) { const n = r > -60 ? 4 : r > -70 ? 3 : r > -80 ? 2 : 1; return '<span class="sig">' + [5, 8, 11, 14].map((h, i) => `<i class="${i < n ? 'on' : ''}" style="height:${h}px"></i>`).join('') + '</span>'; }
function renderFound() {
  if ($('#scan').hidden) return;
  const list = [...found.values()].filter(d => (scanFilter === 'all' || KIND[d.k].fit) && d.a !== conn.rower.a && d.a !== conn.hr.a)
    .sort((a, b) => KIND[b.k].fit - KIND[a.k].fit || b.r - a.r);
  const hidden = found.size - list.length;
  $('#found').innerHTML = list.length ? list.map(d => `<button class="dev ${KIND[d.k].fit ? 'fit' : ''}" data-dev="${esc(d.a)}"><span class="ic">${ICON[d.k === 'hr' || d.k === 'watch' ? 'hr' : KIND[d.k].fit ? 'rower' : 'other']}</span><span class="l"><div class="n">${esc(d.n || 'Unbenanntes Gerät')}</div><div class="p">${KIND[d.k].l} · ${d.r} dBm</div></span>${sig(d.r)}</button>`).join('')
    : `<div class="empty">${scanOn ? 'Noch nichts gefunden …' : 'Starte die Suche, um Geräte in der Nähe zu finden.'}${hidden && scanFilter === 'fit' ? '<br><small>' + hidden + ' weitere Geräte unter „Alle Geräte“.</small>' : ''}</div>`;
}
function renderLinked() {
  if ($('#scan').hidden) return;
  const row = (role, c) => {
    const st = {on: 'Verbunden', connecting: 'Verbinde …', discover: 'Verbinde …', reconnect: 'Verbinde erneut …'}[c.s];
    if (!st) return '';
    const proto = {ftms: 'FTMS', c2: 'Concept2 PM5', hr: 'Pulsgurt', demo: 'Demo', raw: 'Unbekanntes Protokoll', watch: 'Uhr · Puls & Live-Werte'}[c.p] || '';
    return `<div class="dev fit"><span class="ic">${ICON[role === 'hr' ? 'hr' : 'rower']}</span><span class="l"><div class="n">${esc(c.n || (role === 'hr' ? 'Pulsgurt' : 'Rudergerät'))}</div><div class="p">${st}${proto ? ' · ' + proto : ''}${role === 'rower' && live.bat != null ? ' · Akku ' + live.bat + ' %' : ''}</div></span>${c.p === 'raw' ? '<button class="btn solid" data-rec="1" style="margin-right:6px">Rekorder</button>' : ''}<button class="btn" data-unlink="${role}">Trennen</button></div>`;
  };
  const h = row('rower', conn.rower) + row('hr', conn.hr);
  $('#linked').innerHTML = h ? '<div class="linked">' + h + '</div>' : '';
}
function openScan() {
  $('#scan').hidden = false; renderLinked(); renderFound(); window.onScanState(scanOn);
  if (!scanOn && btOk(true) && N) N.startScan();
}
function closeScan() { $('#scan').hidden = true; if (scanOn && N) N.stopScan(); }
$('#connBtn').addEventListener('click', openScan);
$('#scanClose').addEventListener('click', closeScan);
$('#scan').addEventListener('click', e => {
  if (e.target.id === 'scan') return closeScan();
  const f = e.target.closest('[data-sf]');
  if (f) { scanFilter = f.dataset.sf; $$('#scanFilter .chip').forEach(c => c.classList.toggle('on', c === f)); return renderFound(); }
  if (e.target.closest('[data-rec]')) { closeScan(); return openRecorder(); }
  const u = e.target.closest('[data-unlink]');
  if (u) { const r = u.dataset.unlink; if (r === 'rower' && demo) stopDemo(); else if (N) N.disconnect(r); if (r === 'rower') cfg.lastRower = null; else cfg.lastHr = null; saveCfg(); return renderLinked(); }
  const d = e.target.closest('[data-dev]');
  if (d) {
    const dev = found.get(d.dataset.dev); if (!dev) return;
    const role = KIND[dev.k].role;
    if (role === 'rower') stopDemo();
    conn[role] = {s: 'connecting', n: dev.n, a: dev.a, p: ''};
    if (N) N.connect(dev.a, role, dev.n || '');
    renderConn(); renderLinked(); renderFound();
  }
});
$('#scanGo').addEventListener('click', () => {
  if (!N) return toast('Bluetooth nur in der App');
  if (scanOn) return N.stopScan();
  if (btOk(true)) { found.clear(); renderFound(); N.startScan(); }
});
$('#demoGo').addEventListener('click', startDemo);
window.onPerm = () => { if (view === 'set') renderSettings(); if (!$('#scan').hidden && !scanOn && btOk(false)) N.startScan(); autoConnect(); };
function autoConnect() {
  if (!N || !cfg.autoConnect || !btOk(false)) return;
  if (cfg.lastRower && conn.rower.s === 'off') { conn.rower = {s: 'connecting', n: cfg.lastRower.n, a: cfg.lastRower.a, p: ''}; N.connect(cfg.lastRower.a, 'rower', cfg.lastRower.n || ''); }
  if (cfg.lastHr && conn.hr.s === 'off') { conn.hr = {s: 'connecting', n: cfg.lastHr.n, a: cfg.lastHr.a, p: ''}; N.connect(cfg.lastHr.a, 'hr', cfg.lastHr.n || ''); }
  renderConn();
}

/* ---------- Auswertung ---------- */
const BEST_D = [500, 1000, 2000, 5000, 10000];
/** Schnellste Zeit über Distanz D innerhalb einer Einheit (gleitendes Fenster mit Interpolation). */
function bestTime(S, D) {
  if (!S || S.length < 2 || S[S.length - 1][1] < D) return 0;
  let best = Infinity, i = 0;
  for (let j = 1; j < S.length; j++) {
    const target = S[j][1] - D; if (target < 0) continue;
    while (i + 1 < j && S[i + 1][1] <= target) i++;
    const a = S[i], b = S[i + 1] || a;
    const ti = b[1] > a[1] ? a[0] + (b[0] - a[0]) * ((target - a[1]) / (b[1] - a[1])) : a[0];
    best = Math.min(best, S[j][0] - ti);
  }
  return isFinite(best) && best > 0 ? best : 0;
}
function sessBest(s, D) {
  if (s.s && s.s.length) return bestTime(s.s, D);
  return s.dist >= D && Math.abs(s.dist - D) < D * .02 ? s.dur : 0; // importiert: nur genaue Distanz
}
function splits(s, step) {
  const S = s.s || []; if (S.length < 2) return [];
  const out = []; let from = 0, tFrom = 0, k = 1;
  const at = d => { for (let i = 1; i < S.length; i++) if (S[i][1] >= d) { const a = S[i - 1], b = S[i]; return a[0] + (b[0] - a[0]) * ((d - a[1]) / Math.max(.01, b[1] - a[1])); } return null; };
  while (true) {
    const end = Math.min(k * step, s.dist), last = end >= s.dist;
    if (end - from < 20) break;
    const tEnd = last ? S[S.length - 1][0] : at(end); if (tEnd == null) break;
    const win = S.filter(x => x[0] > tFrom && x[0] <= tEnd);
    out.push({d: end, len: end - from, t: tEnd - tFrom, pace: (tEnd - tFrom) / ((end - from) / 500),
      spm: avg(win.map(x => x[2]).filter(Boolean)), pw: avg(win.map(x => x[3]).filter(Boolean)), hr: avg(win.map(x => x[5]).filter(Boolean))});
    if (last) break; from = end; tFrom = tEnd; k++;
  }
  return out;
}

let period = 'week';
function periodRange(p) {
  const n = new Date(), s = new Date(n); s.setHours(0, 0, 0, 0);
  if (p === 'week') { s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); return [s.getTime(), 7, 'day']; }
  if (p === 'month') { s.setDate(1); return [s.getTime(), new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate(), 'day']; }
  if (p === 'year') { s.setMonth(0, 1); return [s.getTime(), 12, 'month']; }
  return [0, 0, 'all'];
}
function renderStats() {
  const [from, n, unit] = periodRange(period);
  const list = sessions.filter(s => s.start >= from);
  const sum = k => list.reduce((a, s) => a + (s[k] || 0), 0);
  const dist = sum('dist'), dur = sum('dur');
  $('#sumStats').innerHTML = `<div>${list.length}<small>Einheiten</small></div><div>${fmtKm(dist)}<small>Strecke</small></div><div>${fmtDur(dur)}<small>Zeit</small></div><div>${dist ? fmtPs(dur / (dist / 500)) : '–:––'}<small>Ø Pace /500 m</small></div><div>${fmtM(sum('kcal'))}<small>kcal</small></div><div>${fmtM(sum('strokes'))}<small>Züge</small></div>`;
  renderBars(list, from, n, unit);
  renderGoalsRings(); weekReview(); renderTrend(); renderBests(); renderSessList();
}
function renderBars(list, from, n, unit) {
  let buckets = [], labels = [], curIdx = -1;
  if (unit === 'day') {
    for (let i = 0; i < n; i++) { const d = new Date(from); d.setDate(d.getDate() + i); buckets.push(0); labels.push(period === 'week' ? DOW[d.getDay()] : (i % 5 === 0 || i === n - 1 ? String(i + 1) : '')); if (d.toDateString() === new Date().toDateString()) curIdx = i; }
    list.forEach(s => { const i = Math.floor((new Date(s.start).setHours(0, 0, 0, 0) - from) / 864e5 + .01); if (i >= 0 && i < n) buckets[i] += s.dist; });
  } else if (unit === 'month') {
    buckets = Array(12).fill(0); labels = MON.map(m => m[0]); curIdx = new Date().getMonth();
    list.forEach(s => buckets[new Date(s.start).getMonth()] += s.dist);
  } else {
    // Gesamt: letzte 12 Wochen
    const w0 = periodRange('week')[0];
    buckets = Array(12).fill(0); labels = Array(12).fill('').map((_, i) => i === 11 ? 'jetzt' : i % 3 === 0 ? '−' + (11 - i) + ' W' : ''); curIdx = 11;
    sessions.forEach(s => { const i = 11 - Math.floor((w0 - new Date(s.start).setHours(0, 0, 0, 0)) / (7 * 864e5) + (s.start >= w0 ? 1 : 0)); if (i >= 0 && i < 12) buckets[i] += s.dist; });
  }
  $('#barsHint').textContent = unit === 'all' ? 'Meter je Woche' : unit === 'month' ? 'Meter je Monat' : 'Meter je Tag';
  const W = 320, H = 120, mx = Math.max(...buckets, 1), bw = W / buckets.length;
  const bars = buckets.map((v, i) => { const h = v ? Math.max(3, v / mx * (H - 26)) : 2; return `<rect class="bar ${i === curIdx ? 'cur' : v ? 'on' : ''}" x="${i * bw + bw * .2}" y="${H - 16 - h}" width="${bw * .6}" height="${h}" rx="1.5"/><text x="${i * bw + bw / 2}" y="${H - 3}" text-anchor="middle">${labels[i]}</text>`; }).join('');
  $('#bars').innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}"><text x="0" y="8">${fmtKm(mx)}</text>${bars}</svg>`;
}
function renderWeek() {
  const w0 = periodRange('week')[0], d = sessions.filter(s => s.start >= w0).reduce((a, s) => a + s.dist, 0);
  const pc = Math.min(1, d / cfg.weekGoal), C = 2 * Math.PI * 38;
  const left = Math.max(0, cfg.weekGoal - d), days = 7 - ((new Date().getDay() + 6) % 7);
  $('#weekTxt').textContent = fmtKm(cfg.weekGoal);
  $('#weekGoal').innerHTML = `<div class="wg"><svg viewBox="0 0 86 86"><circle class="bg" cx="43" cy="43" r="38"/><circle class="fg" cx="43" cy="43" r="38" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pc)}"/></svg><div><b>${Math.round(pc * 100)} %</b><small>${fmtKm(d)} von ${fmtKm(cfg.weekGoal)}<br>${left ? 'Noch ' + fmtKm(left) + ' · ' + days + (days === 1 ? ' Tag' : ' Tage') + ' übrig' : 'Ziel erreicht – stark!'}</small></div></div>`;
}
function renderTrend() {
  const pts = sessions.filter(s => s.pace > 0 && s.dist >= 500).slice(0, 20).reverse();
  if (pts.length < 2) { $('#trend').innerHTML = '<div class="empty">Ab zwei Einheiten siehst du hier deine Entwicklung.</div>'; return; }
  $('#trend').innerHTML = lineChart(pts.map((s, i) => [i, s.pace]), {invert: true, fmt: fmtPs, target: cfg.targetPace, dots: true, xl: [dDate(pts[0].start).slice(4, 10), dDate(pts[pts.length - 1].start).slice(4, 10)]});
}
function bestsAll() {
  const res = {};
  BEST_D.forEach(D => { let b = 0, sid = null; sessions.forEach(s => { const t = sessBest(s, D); if (t && (!b || t < b)) { b = t; sid = s.id; } }); res[D] = {t: b, id: sid}; });
  const longest = sessions.reduce((a, s) => !a || s.dist > a.dist ? s : a, null);
  const longT = sessions.reduce((a, s) => !a || s.dur > a.dur ? s : a, null);
  const maxW = sessions.reduce((a, s) => !a || s.pwMax > a.pwMax ? s : a, null);
  return {res, longest, longT, maxW};
}
function renderBests() {
  const B = bestsAll();
  const lab = {500: '500 m', 1000: '1.000 m', 2000: '2.000 m', 5000: '5.000 m', 10000: '10.000 m'};
  let h = BEST_D.map(D => { const r = B.res[D]; return `<div class="best" ${r.id ? `data-open="${r.id}"` : ''}><div class="l">${lab[D]}<small>${r.t ? 'Pace ' + fmtPs(r.t / (D / 500)) + ' · ' + dDate(sessions.find(s => s.id === r.id).start) : 'noch nicht gerudert'}</small></div><div class="v ${r.t ? '' : 'none'}">${r.t ? fmtP(r.t).replace(/,\d$/, '') : '–'}</div></div>`; }).join('');
  if (B.longest) h += `<div class="best" data-open="${B.longest.id}"><div class="l">Längste Strecke<small>${dDate(B.longest.start)}</small></div><div class="v">${fmtKm(B.longest.dist)}</div></div>`;
  if (B.longT) h += `<div class="best" data-open="${B.longT.id}"><div class="l">Längste Einheit<small>${dDate(B.longT.start)}</small></div><div class="v">${fmtT(B.longT.dur)}</div></div>`;
  if (B.maxW && B.maxW.pwMax) h += `<div class="best" data-open="${B.maxW.id}"><div class="l">Höchste Leistung<small>${dDate(B.maxW.start)}</small></div><div class="v">${B.maxW.pwMax} W</div></div>`;
  $('#bests').innerHTML = h;
}
function isPB(s) { return BEST_D.some(D => { const t = sessBest(s, D); if (!t) return false; return !sessions.some(o => o.id !== s.id && o.start < s.start && (() => { const x = sessBest(o, D); return x && x <= t; })()); }); }
function renderSessList() {
  $('#sessCount').textContent = sessions.length ? sessions.length + ' gesamt' : '';
  if (!sessions.length) { $('#sessList').innerHTML = '<div class="empty">Noch keine Einheiten.<br>Verbinde dein Rudergerät und leg los.</div>'; return; }
  $('#sessList').innerHTML = sessions.slice(0, 200).map(s => { const d = new Date(s.start); return `<button class="ses" data-open="${s.id}"><span class="d"><b>${d.getDate()}</b><small>${MON[d.getMonth()]}</small></span><span class="l"><div class="n">${fmtKm(s.dist)} · ${fmtT(s.dur)}${isPB(s) ? '<span class="pb">BESTZEIT</span>' : ''}</div>${progName(s) || s.game ? `<div class="p" style="color:var(--tx2)">${esc(s.game ? gameLine(s.game) : progName(s))}</div>` : ''}<div class="p">${DOW[d.getDay()]} ${dTime(s.start)} · ${fmtPs(s.pace)} /500 m · ${Math.round(s.spm) || '–'} s/min${s.pw ? ' · ' + s.pw + ' W' : ''}${s.hr ? ' · ♥ ' + s.hr : ''}</div></span><span class="chev">›</span></button>`; }).join('');
}
$('#periods').addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (!b) return; period = b.dataset.p; $$('#periods .chip').forEach(c => c.classList.toggle('on', c === b)); renderStats(); });
$('#v-stats').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) openDetail(b.dataset.open); });

/* Liniendiagramm (SVG) */
function lineChart(pts, o) {
  o = o || {};
  const W = 320, H = o.h || 120, L = 34, T = 8, B = 16;
  pts = pts.filter(p => p[1] > 0 && isFinite(p[1]));
  if (pts.length < 2) return '<div class="empty">Keine Daten</div>';
  let ys = pts.map(p => p[1]); if (o.target) ys = ys.concat(o.target);
  let lo = Math.min(...ys), hi = Math.max(...ys); if (hi - lo < 1) { hi += 1; lo -= 1; } const pad_ = (hi - lo) * .08; lo -= pad_; hi += pad_;
  const x0 = pts[0][0], x1 = pts[pts.length - 1][0] || 1;
  const X = x => L + (x - x0) / Math.max(1e-6, x1 - x0) * (W - L), Y = y => o.invert ? T + (y - lo) / (hi - lo) * (H - T - B) : T + (hi - y) / (hi - lo) * (H - T - B);
  const step = Math.max(1, Math.floor(pts.length / 300)), P = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  const d = P.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
  const f = o.fmt || (v => Math.round(v));
  const top = o.invert ? lo : hi, bot = o.invert ? hi : lo;
  const xl = o.xl || [fmtT(x0), fmtT(x1)];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path class="grid" d="M${L} ${T}H${W}M${L} ${(H - B + T) / 2}H${W}M${L} ${H - B}H${W}"/>
    <text x="0" y="${T + 3}">${f(top)}</text><text x="0" y="${H - B + 3}">${f(bot)}</text>
    ${o.target ? `<path class="tg" d="M${L} ${Y(o.target)}H${W}"/>` : ''}
    <path class="ar" d="${d}L${X(x1)} ${H - B}L${L} ${H - B}Z"/><path class="ln ${o.accent ? 'a' : ''}" d="${d}"/>
    ${o.dots ? P.map(p => `<circle class="dot" cx="${X(p[0])}" cy="${Y(p[1])}" r="2"/>`).join('') : ''}
    <text x="${L}" y="${H - 2}">${xl[0]}</text><text x="${W}" y="${H - 2}" text-anchor="end">${xl[1]}</text></svg>`;
}

/* ---------- Detailansicht ---------- */
let detId = null;
function openDetail(id, fresh) {
  const s = sessions.find(x => x.id === id); if (!s) return;
  detId = id;
  $('#detKicker').textContent = fresh ? 'Gespeichert · Auswertung' : 'Einheit';
  const S = s.s || [], pn = progName(s);
  const dps = s.strokes ? s.dist / s.strokes : 0;
  let h = `<div class="det-h">${fmtKm(s.dist)} in ${fmtT(s.dur)}</div><div class="det-s">${dDate(s.start)} · ${dTime(s.start)}${pn ? ' · ' + esc(pn) : ''}${s.dev ? ' · ' + esc(s.dev) : ''}</div>
    <div class="kpi"><div class="big">${fmtP(s.pace)}<small>Ø Pace /500 m</small></div>
    <div>${Math.round(s.spm) || '–'}<small>Ø Schläge/min</small></div><div>${fmtM(s.strokes)}<small>Züge</small></div><div>${dps ? dps.toFixed(1).replace('.', ',') + ' m' : '–'}<small>Meter je Zug</small></div>
    <div>${s.pw || '–'}<small>Ø Watt</small></div><div>${s.pwMax || '–'}<small>Max. Watt</small></div><div>${s.kcal || '–'}<small>kcal</small></div>
    ${s.hr ? `<div>${s.hr}<small>Ø Puls</small></div><div>${s.hrMax}<small>Max. Puls</small></div><div>${Math.round(s.hr / cfg.maxHr * 100)} %<small>Ø der Max-HF</small></div>` : ''}</div>`;
  h += detailExtra(s);
  // Bestzeiten dieser Einheit
  const bs = BEST_D.map(D => [D, sessBest(s, D)]).filter(x => x[1]);
  if (bs.length) h += `<div class="sec"><h2>Schnellste Abschnitte</h2>${bs.map(([D, t]) => { const pb = !sessions.some(o => o.id !== s.id && (() => { const x = sessBest(o, D); return x && x < t; })()); return `<div class="best"><div class="l">${fmtM(D)} m<small>Pace ${fmtPs(t / (D / 500))}${pb ? ' · <span style="color:var(--warm)">persönliche Bestzeit</span>' : ''}</small></div><div class="v">${fmtP(t).replace(/,\d$/, '')}</div></div>`; }).join('')}</div>`;
  if (S.length > 5) {
    h += `<div class="sec"><div class="ch-h">Pace <span class="muted">/500 m · Linie = Zielpace</span></div>${lineChart(smooth(S, 4), {invert: true, fmt: fmtPs, target: cfg.targetPace})}</div>`;
  }
  if (S.length > 5) {
    if (S.some(x => x[2])) h += `<div class="sec"><div class="ch-h">Schlagzahl <span class="muted">Schläge/min</span></div>${lineChart(S.map(x => [x[0], x[2]]), {h: 100})}</div>`;
    if (S.some(x => x[3])) h += `<div class="sec"><div class="ch-h">Leistung <span class="muted">Watt</span></div>${lineChart(smoothIdx(S, 3, 4), {h: 100, accent: true})}</div>`;
    if (S.some(x => x[5])) h += `<div class="sec"><div class="ch-h">Puls <span class="muted">Schläge/min</span></div>${lineChart(S.map(x => [x[0], x[5]]), {h: 100})}</div>${zones(S)}`;
    const sp = splits(s, s.dist > 6000 ? 1000 : 500);
    if (sp.length > 1) {
      const fast = Math.min(...sp.filter(x => x.len >= 400).map(x => x.pace));
      h += `<div class="sec"><h2>Splits <span class="muted">je ${s.dist > 6000 ? '1.000' : '500'} m</span></h2><table class="tbl"><tr><th>Meter</th><th>Zeit</th><th>Pace</th><th>s/min</th><th>Watt</th>${s.hr ? '<th>Puls</th>' : ''}</tr>${sp.map(x => `<tr class="${x.pace === fast ? 'fast' : ''}"><td>${fmtM(x.d)}</td><td>${fmtT(x.t)}</td><td>${fmtPs(x.pace)}</td><td>${Math.round(x.spm) || '–'}</td><td>${Math.round(x.pw) || '–'}</td>${s.hr ? `<td>${Math.round(x.hr) || '–'}</td>` : ''}</tr>`).join('')}</table></div>`;
    }
  }
  h += `<div class="sec"><h2>Notiz</h2><input class="note-in" id="detNote" placeholder="z. B. Widerstand 5, locker" value="${esc(s.note || '')}"></div>`;
  if (cfg.hc && !s.hc) h += `<button class="btn wide" id="detHc">An Samsung Health senden</button>`;
  const duelCode = (s.game && s.game.code) || s.duelCode;
  if (duelCode) h += '<div id="duelBoard"></div>';
  if (s.s && s.s.length > 10 && !(s.game && s.game.code)) h += `<button class="btn wide" id="detDuel">${s.duelCode ? 'Duell erneut teilen · ' + s.duelCode : 'Als Duell an Freunde schicken'}</button>`;
  h += `<button class="btn wide" id="detShare">Ergebnis teilen</button><button class="btn wide" id="detCsv">Messwerte als CSV speichern</button><button class="btn wide ghostb" id="detDel" style="color:var(--red);border-color:var(--line2)">Einheit löschen</button>`;
  $('#detBody').innerHTML = h; $('#detBody').scrollTop = 0;
  $('#detail').hidden = false;
  $('#detNote').addEventListener('change', e => { s.note = e.target.value.trim(); saveSessions(); });
  $('#detShare').addEventListener('click', () => shareSession(s));
  if ($('#detDuel')) $('#detDuel').addEventListener('click', () => shareDuel(s));
  if (duelCode) duelBoard(duelCode, $('#duelBoard'));
  if ($('#detHc')) $('#detHc').addEventListener('click', () => { if (!hcSend(s)) hcEnable(); });
  $('#detCsv').addEventListener('click', () => sampleCsv(s));
  $('#detDel').addEventListener('click', () => confirmBox('Einheit löschen?', 'Das lässt sich nicht rückgängig machen.', 'Löschen', () => { sessions = sessions.filter(x => x.id !== s.id); saveSessions(); closeDetail(); renderStats(); toast('Gelöscht'); }));
}
function progName(s) {
  if (s.prog) return s.prog.id === 'free' ? '' : s.prog.name;
  const q = QUICK.find(x => x.id === s.mode); return q && q.id !== 'free' ? q.name : '';
}
function detailExtra(s) {
  let h = '';
  if (s.game) {
    const g = s.game; let body = '';
    if (g.type === 'ghost') body = `<b>${g.won ? 'Geist geschlagen!' : 'Der Geist war schneller'}</b><small>${esc(g.opp)} · ${g.diff >= 0 ? Math.abs(g.diff).toFixed(1).replace('.', ',') + ' s schneller' : Math.abs(g.diff).toFixed(1).replace('.', ',') + ' s langsamer'}</small>`;
    if (g.type === 'regatta') body = `<b>Platz ${g.place} von 4</b><small>Stufe ${g.lvl} · ${g.boats.map(b => b.n + ' ' + fmtT(b.t)).join(' · ')}</small>`;
    if (g.type === 'hold') body = `<b>${g.score} Punkte · ${Math.round(g.pct * 100)} % im Korridor</b><small>Zielpace ${fmtPs(g.target)} ±3 s · längste Serie ${g.streak} s</small>`;
    if (g.type === 'watt') body = `<b>${g.score} Punkte</b><small>Sprints: ${g.reps.join(' · ')} W</small>`;
    h += `<div class="gcard ${g.type === 'ghost' && g.won || g.type === 'regatta' && g.place === 1 ? 'win' : ''}">${cupSvg(g.type === 'regatta' ? ['#d4af37', '#c9c9c9', '#b0835a', '#555'][g.place - 1] : '#d4af37', g.type === 'ghost' && !g.won || g.type === 'regatta' && g.place === 4)}<div>${body}</div></div>`;
  }
  const nt = s.newTrophies || [];
  if (nt.length || (s.newStations || []).length || s.planDone) h += `<div class="sec"><h2>Neu erreicht</h2>${nt.map(id => { const t = trophyById(id); return `<div class="nt">${cupSvg(TIER[t.t].c)}<div style="flex:1"><b>${t.n}</b><small>${t.d} · ${TIER[t.t].n} · +${TIER[t.t].xp} XP</small></div><button class="btn" data-sharecup="${id}">Teilen</button></div>`; }).join('')}${(s.newStations || []).map(n => `<div class="best"><div class="l">Rhein-Reise<small>${esc(n)} erreicht</small></div></div>`).join('')}${s.planDone ? `<div class="best"><div class="l">Trainingsplan geschafft<small>${esc(s.planDone)}</small></div></div>` : ''}</div>`;
  if (s.reps && s.reps.length) {
    const ps = s.reps.filter(x => x.pace).map(x => x.pace), fast = Math.min(...ps);
    h += `<div class="sec"><h2>Intervalle <span class="muted">${s.reps.length} Wiederholungen</span></h2><table class="tbl"><tr><th>#</th><th>Strecke</th><th>Zeit</th><th>Pace</th><th>s/min</th><th>Watt</th>${s.hr ? '<th>Puls</th>' : ''}</tr>${s.reps.map((x, i) => `<tr class="${x.pace === fast ? 'fast' : ''}"><td>${i + 1}</td><td>${fmtM(x.d)} m</td><td>${fmtT(x.t)}</td><td>${fmtPs(x.pace)}</td><td>${x.spm || '–'}</td><td>${x.pw || '–'}</td>${s.hr ? `<td>${x.hr || '–'}</td>` : ''}</tr>`).join('')}</table></div>`;
  }
  return h;
}
function smooth(S, w) { return S.map((x, i) => { const win = S.slice(Math.max(0, i - w), i + w + 1).map(y => y[4]).filter(Boolean); return [x[0], win.length ? avg(win) : 0]; }); }
function smoothIdx(S, k, w) { return S.map((x, i) => { const win = S.slice(Math.max(0, i - w), i + w + 1).map(y => y[k]).filter(Boolean); return [x[0], win.length ? avg(win) : 0]; }); }
function zones(S) {
  const z = [0, 0, 0, 0, 0], mx = cfg.maxHr; let tot = 0;
  S.forEach(x => { if (!x[5]) return; const r = x[5] / mx; const i = r < .6 ? 0 : r < .7 ? 1 : r < .8 ? 2 : r < .9 ? 3 : 4; z[i]++; tot++; });
  if (!tot) return '';
  const names = ['Locker', 'Grundlage', 'Aerob', 'Schwelle', 'Maximal'], top = Math.max(...z);
  return `<div class="sec"><h2>Pulszonen <span class="muted">Max-HF ${mx}</span></h2><div class="zones">${z.map((v, i) => `<div class="z"><span>Z${i + 1}</span><i style="width:${v / top * 55}%"></i><b>${names[i]} · ${fmtT(v)} · ${Math.round(v / tot * 100)} %</b></div>`).join('')}</div></div>`;
}
function closeDetail() { $('#detail').hidden = true; detId = null; }
$('#detClose').addEventListener('click', closeDetail);
$('#detMore').addEventListener('click', () => { const s = sessions.find(x => x.id === detId); if (s) shareSession(s); });
function shareSession(s) {
  const L = ['RuderWerk – ' + dDate(s.start), '', fmtKm(s.dist) + ' in ' + fmtT(s.dur), 'Ø Pace ' + fmtP(s.pace) + ' /500 m', 'Ø ' + (Math.round(s.spm) || '–') + ' Schläge/min · ' + s.strokes + ' Züge'];
  if (s.pw) L.push('Ø ' + s.pw + ' W · max. ' + s.pwMax + ' W');
  if (s.hr) L.push('Puls Ø ' + s.hr + ' · max. ' + s.hrMax);
  if (s.kcal) L.push(s.kcal + ' kcal');
  const bs = BEST_D.map(D => [D, sessBest(s, D)]).filter(x => x[1]); if (bs.length) L.push('', ...bs.map(([D, t]) => 'Schnellste ' + fmtM(D) + ' m: ' + fmtP(t)));
  if (N) N.share('RuderWerk', L.join('\n')); else toast('Teilen nur in der App');
}

/* ---------- Erfolge: Pokale, Level, Rhein-Reise, Pläne ---------- */
const TIER = {b: {n: 'Bronze', c: '#b0835a', xp: 100}, s: {n: 'Silber', c: '#c9c9c9', xp: 250}, g: {n: 'Gold', c: '#d4af37', xp: 500}};
const TROPHIES = [
  ['first', 'Erster Zug', 'Die erste Einheit gerudert', 'b', a => a.count >= 1],
  ['c10', 'Dranbleiber', '10 Einheiten', 'b', a => a.count >= 10],
  ['c25', 'Stammgast', '25 Einheiten', 's', a => a.count >= 25],
  ['c50', 'Ruderherz', '50 Einheiten', 's', a => a.count >= 50],
  ['c100', 'Hundert Fahrten', '100 Einheiten', 'g', a => a.count >= 100],
  ['k10', '10 Kilometer', '10 km insgesamt', 'b', a => a.km >= 10],
  ['k50', '50 Kilometer', '50 km insgesamt', 'b', a => a.km >= 50],
  ['k100', '100 Kilometer', '100 km insgesamt', 's', a => a.km >= 100],
  ['k250', '250 Kilometer', '250 km insgesamt', 's', a => a.km >= 250],
  ['k500', '500 Kilometer', '500 km insgesamt', 'g', a => a.km >= 500],
  ['k1000', '1.000 Kilometer', '1.000 km insgesamt', 'g', a => a.km >= 1000],
  ['d5', '5 km am Stück', 'Eine Einheit mit mindestens 5.000 m', 'b', a => a.maxDist >= 5000],
  ['d10', '10 km am Stück', 'Eine Einheit mit mindestens 10.000 m', 's', a => a.maxDist >= 10000],
  ['hm', 'Halbmarathon', '21.097 m in einer Einheit', 'g', a => a.maxDist >= 21097],
  ['mar', 'Marathon', '42.195 m in einer Einheit', 'g', a => a.maxDist >= 42195],
  ['m30', 'Halbe Stunde', '30 Minuten am Stück', 'b', a => a.maxDur >= 1800],
  ['m60', 'Stundenruderer', '60 Minuten am Stück', 's', a => a.maxDur >= 3600],
  ['2k9', '2.000 m unter 9:00', 'Schnellste 2.000 m unter 9 Minuten', 'b', a => a.b2k && a.b2k < 540],
  ['2k8', '2.000 m unter 8:00', 'Schnellste 2.000 m unter 8 Minuten', 's', a => a.b2k && a.b2k < 480],
  ['2k75', '2.000 m unter 7:30', 'Schnellste 2.000 m unter 7:30', 'g', a => a.b2k && a.b2k < 450],
  ['2k7', '2.000 m unter 7:00', 'Schnellste 2.000 m unter 7 Minuten', 'g', a => a.b2k && a.b2k < 420],
  ['5h2', '500 m unter 2:00', 'Schnellste 500 m unter 2 Minuten', 'b', a => a.b500 && a.b500 < 120],
  ['5h145', '500 m unter 1:45', 'Schnellste 500 m unter 1:45', 's', a => a.b500 && a.b500 < 105],
  ['5h135', '500 m unter 1:35', 'Schnellste 500 m unter 1:35', 'g', a => a.b500 && a.b500 < 95],
  ['s3', '3 Tage in Folge', 'An drei Tagen hintereinander gerudert', 'b', a => a.dayStreak >= 3],
  ['s7', 'Eine Woche durch', 'Sieben Tage hintereinander gerudert', 'g', a => a.dayStreak >= 7],
  ['w1', 'Wochenziel', 'Ein Wochenziel geschafft', 'b', a => a.weekStreak >= 1],
  ['w4', 'Vier Wochen stark', '4 Wochen in Folge das Wochenziel', 's', a => a.weekStreak >= 4],
  ['w12', 'Ein Quartal stark', '12 Wochen in Folge das Wochenziel', 'g', a => a.weekStreak >= 12],
  ['i1', 'Intervall-Start', 'Die erste Intervall-Einheit', 'b', a => a.ints >= 1],
  ['i10', 'Intervall-Profi', '10 Intervall-Einheiten', 's', a => a.ints >= 10],
  ['gh1', 'Geist besiegt', 'Das Geisterboot geschlagen', 'b', a => a.ghostWins >= 1],
  ['gh5', 'Geisterjäger', '5-mal das Geisterboot geschlagen', 's', a => a.ghostWins >= 5],
  ['rg1', 'Regatta-Sieg', 'Platz 1 in einer Regatta', 's', a => a.regWins >= 1],
  ['rgs', 'Regatta-Champion', 'Regatta-Sieg auf Stufe „Stark“', 'g', a => a.regStrong >= 1],
  ['ho', 'Taktgefühl', '90 % im Pace-Korridor', 's', a => a.holdBest >= .9],
  ['wa', 'Watt-Jäger', '2.000 Punkte in der Watt-Jagd', 's', a => a.wattBest >= 2000],
  ['ear', 'Frühaufsteher', 'Vor 7 Uhr gerudert', 'b', a => a.early],
  ['nig', 'Nachteule', 'Nach 22 Uhr gerudert', 'b', a => a.night],
  ['rbs', 'Basel erreicht', 'Rhein-Reise: 166 km bis Basel', 's', a => a.km >= 166],
  ['rkn', 'Köln erreicht', 'Rhein-Reise: 688 km bis Köln', 'g', a => a.km >= 688],
  ['rns', 'Nordsee!', 'Rhein-Reise: Konstanz bis zur Nordsee', 'g', a => a.km >= 1032],
  ['mo1', 'Monatsziel', 'Ein Monatsziel geschafft', 's', a => a.monthGoal],
  ['kc1', 'Kalorienziel', 'Ein Kalorien-Wochenziel geschafft', 'b', a => a.kcalGoal],
  ['plan', 'Planerfüller', 'Einen Trainingsplan abgeschlossen', 'g', a => a.plans >= 1]
].map(([id, n, d, t, f]) => ({id, n, d, t, f}));
const trophyById = id => TROPHIES.find(t => t.id === id) || {n: id, d: '', t: 'b'};
const STATIONS = [[0, 'Konstanz'], [45, 'Schaffhausen · Rheinfall'], [166, 'Basel'], [226, 'Breisach'], [294, 'Straßburg'], [362, 'Karlsruhe'], [424, 'Mannheim'], [498, 'Mainz'], [554, 'Loreley'], [591, 'Koblenz'], [655, 'Bonn'], [688, 'Köln'], [744, 'Düsseldorf'], [780, 'Duisburg'], [852, 'Emmerich'], [1000, 'Rotterdam'], [1032, 'Hoek van Holland · Nordsee']];
const totalKm = () => sessions.reduce((a, s) => a + (s.dist || 0), 0) / 1000;
const dayKey = t => { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const weekKey = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };

/** Geht alle Einheiten chronologisch durch und merkt sich, wann jeder Pokal erreicht wurde. */
function trophyState() {
  const asc = sessions.slice().sort((a, b) => a.start - b.start);
  const a = {count: 0, km: 0, maxDist: 0, maxDur: 0, b2k: 0, b500: 0, dayStreak: 0, weekStreak: 0, ints: 0, ghostWins: 0, regWins: 0, regStrong: 0, holdBest: 0, wattBest: 0, early: false, night: false, plans: 0, monthGoal: false, kcalGoal: false};
  const months = {}, wkc = {};
  const days = new Set(), weeks = {}, got = {};
  const plans = (cfg.planDone || []).slice().sort((x, y) => x.at - y.at);
  const check = (at, sid) => TROPHIES.forEach(t => { if (!got[t.id] && t.f(a)) got[t.id] = {id: t.id, at, sid}; });
  asc.forEach(s => {
    a.count++; a.km += (s.dist || 0) / 1000; a.maxDist = Math.max(a.maxDist, s.dist || 0); a.maxDur = Math.max(a.maxDur, s.dur || 0);
    const b2 = sessBest(s, 2000), b5 = sessBest(s, 500);
    if (b2 && (!a.b2k || b2 < a.b2k)) a.b2k = b2; if (b5 && (!a.b500 || b5 < a.b500)) a.b500 = b5;
    const h = new Date(s.start).getHours(); if (h < 7) a.early = true; if (h >= 22) a.night = true;
    if (s.prog && s.prog.int && !s.prog.game) a.ints++;
    const g = s.game;
    if (g) { if (g.type === 'ghost' && g.won) a.ghostWins++; if (g.type === 'regatta' && g.place === 1) { a.regWins++; if (g.lvl === 'stark') a.regStrong++; } if (g.type === 'hold') a.holdBest = Math.max(a.holdBest, g.pct); if (g.type === 'watt') a.wattBest = Math.max(a.wattBest, g.score); }
    // Tagesserie
    const dk = dayKey(s.start); days.add(dk);
    let n = 0, d = new Date(s.start); d.setHours(12); while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); } a.dayStreak = Math.max(a.dayStreak, n);
    // Wochenserie
    const wk = weekKey(s.start); weeks[wk] = (weeks[wk] || 0) + (s.dist || 0);
    let m = 0, w = wk; while (weeks[w] >= cfg.weekGoal) { m++; w -= 7 * 864e5; const dd = new Date(w + 12 * 36e5); w = weekKey(dd); } a.weekStreak = Math.max(a.weekStreak, m);
    const mk = new Date(s.start).getFullYear() * 100 + new Date(s.start).getMonth(); months[mk] = (months[mk] || 0) + (s.dist || 0); if (months[mk] >= cfg.monthGoal) a.monthGoal = true;
    wkc[wk] = (wkc[wk] || 0) + (s.kcal || 0); if (wkc[wk] >= cfg.weekKcal) a.kcalGoal = true;
    a.plans = plans.filter(p => p.at <= s.start + 6 * 36e5).length;
    check(s.start, s.id);
  });
  if (plans.length) { a.plans = plans.length; check(plans[plans.length - 1].at, null); }
  return Object.values(got);
}
function levelInfo(tr) {
  const xp = Math.round(totalKm() * 100 + tr.reduce((s, t) => s + TIER[trophyById(t.id).t].xp, 0));
  const lvl = Math.floor(Math.sqrt(xp / 300)) + 1, lo = 300 * (lvl - 1) ** 2, hi = 300 * lvl ** 2;
  const titles = [[1, 'Neuling'], [3, 'Freizeitruderer'], [6, 'Vereinsruderer'], [10, 'Regattaruderer'], [15, 'Bootsführer'], [20, 'Schlagmann'], [30, 'Olympia-Kader']];
  const title = titles.filter(x => lvl >= x[0]).pop()[1];
  return {xp, lvl, lo, hi, title};
}
function curStreaks() {
  const days = new Set(sessions.map(s => dayKey(s.start)));
  let ds = 0; const d = new Date(); d.setHours(12); if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d))) { ds++; d.setDate(d.getDate() - 1); }
  const weeks = {}; sessions.forEach(s => { const k = weekKey(s.start); weeks[k] = (weeks[k] || 0) + s.dist; });
  let ws = 0, w = weekKey(Date.now()); if (!(weeks[w] >= cfg.weekGoal)) w = weekKey(w - 3 * 864e5);
  while (weeks[w] >= cfg.weekGoal) { ws++; w = weekKey(w - 3 * 864e5); }
  return {ds, ws};
}
const cupSvg = (c, locked) => `<svg viewBox="0 0 40 40" class="cup ${locked ? 'lock' : ''}"><path d="M13 8h14v8a7 7 0 0 1-14 0z" style="${locked ? '' : 'fill:' + c + ';stroke:' + c}"/><path d="M13 11H9a4 4 0 0 0 4 6M27 11h4a4 4 0 0 1-4 6M20 23v5M15 33h10M17 33l1-5h4l1 5" style="${locked ? '' : 'stroke:' + c}"/></svg>`;

function renderGoals() {
  const tr = trophyState(), L = levelInfo(tr), st = curStreaks(), km = totalKm();
  $('#lvl').innerHTML = `<div class="lv"><div class="lv-n"><small>Level</small>${L.lvl}</div><div class="lv-r"><b>${L.title}</b><div class="goal-bar"><i style="width:${(L.xp - L.lo) / (L.hi - L.lo) * 100}%"></i></div><small>${fmtM(L.xp)} XP · noch ${fmtM(L.hi - L.xp)} bis Level ${L.lvl + 1}</small></div></div>
    <div class="stats"><div>${st.ds}<small>Tage in Folge</small></div><div>${st.ws}<small>Wochen Ziel in Folge</small></div><div>${tr.length}/${TROPHIES.length}<small>Pokale</small></div></div><button class="btn wide" id="lvlShare">Erfolge teilen</button>`;
  // Rhein-Reise
  const lap = Math.floor(km / 1032), pos = km - lap * 1032;
  const nx = STATIONS.find(s => s[0] > pos) || STATIONS[STATIONS.length - 1], pv = STATIONS.filter(s => s[0] <= pos).pop();
  $('#rhine').innerHTML = `<div class="rh-t"><b>km ${pos.toFixed(1).replace('.', ',')}</b> von 1.032${lap ? ' · Runde ' + (lap + 1) : ''}<small>${pos >= 1032 ? 'An der Nordsee angekommen!' : 'Zwischen ' + pv[1] + ' und ' + nx[1] + ' · noch ' + (nx[0] - pos).toFixed(1).replace('.', ',') + ' km'}</small></div>
    <svg viewBox="0 0 320 64" class="rh"><path class="rl" d="${Array.from({length: 78}, (_, i) => (i ? 'L' : 'M') + (6 + i * 4) + ' ' + rhY(6 + i * 4).toFixed(1)).join('')}"/>
    ${STATIONS.map(s => { const x = 6 + s[0] / 1032 * 308; return `<circle class="${s[0] <= pos ? 'on' : ''}" cx="${x}" cy="${rhY(x)}" r="${s === nx ? 3.4 : 2.2}"/>`; }).join('')}
    <circle class="me" cx="${6 + pos / 1032 * 308}" cy="${rhY(6 + pos / 1032 * 308)}" r="5"/></svg>
    <div class="rh-l">${STATIONS.filter(s => s[0] > pos).slice(0, 3).map(s => `<span>${s[1]}<small>in ${(s[0] - pos).toFixed(0)} km</small></span>`).join('')}</div>`;
  renderPlans();
  // Pokale
  const gotIds = Object.fromEntries(tr.map(t => [t.id, t]));
  $('#cups').innerHTML = TROPHIES.map(t => { const g = gotIds[t.id]; return `<button class="cupb ${g ? '' : 'lock'}" data-cup="${t.id}">${cupSvg(TIER[t.t].c, !g)}<span>${t.n}</span></button>`; }).join('');
  // Spiele-Rekorde
  $('#records').innerHTML = Object.keys(GAMES).map(k => `<div class="best"><div class="l">${GAMES[k].name}<small>${gameRecord(k) || 'noch nicht gespielt'}</small></div><button class="btn" data-play="${k}">Spielen</button></div>`).join('');
}
function rhY(x) { // folgt der Flusslinie im SVG
  const t = (x - 6) / 308;
  return 32 + Math.sin(t * Math.PI * 3) * -11;
}
$('#v-goals').addEventListener('click', e => {
  const c = e.target.closest('[data-cup]');
  if (c) { const t = trophyById(c.dataset.cup), g = trophyState().find(x => x.id === t.id); return openSheet(t.n, `<div class="cupbig">${cupSvg(TIER[t.t].c, !g)}</div><p style="text-align:center">${t.d}<br><span class="muted">${TIER[t.t].n} · ${TIER[t.t].xp} XP</span><br>${g ? 'Erreicht am ' + dDate(g.at) : '<span class="muted">Noch nicht erreicht</span>'}</p>${g ? `<button class="btn solid wide" data-sharecup="${t.id}">Pokal teilen</button>` : ''}${g && g.sid ? `<button class="btn wide" data-opensess="${g.sid}">Zur Einheit</button>` : ''}`); }
  const pl = e.target.closest('[data-play]'); if (pl) { setProg({kind: 'game', id: pl.dataset.play}); show('row'); return toast(GAMES[pl.dataset.play].name + ' gewählt'); }
  const ps = e.target.closest('[data-pstart]');
  if (ps) { const go = () => { cfg.plan = {id: ps.dataset.pstart, start: Date.now(), done: {}}; saveCfg(); setProg({kind: 'plan'}); renderGoals(); toast('Plan gestartet – die nächste Einheit ist geladen'); }; return cfg.plan ? confirmBox('Plan wechseln?', 'Der Fortschritt im aktuellen Plan geht verloren.', 'Wechseln', go) : go(); }
  if (e.target.closest('#planStop')) return confirmBox('Plan beenden?', 'Dein Fortschritt in diesem Plan wird gelöscht.', 'Beenden', () => { cfg.plan = null; if (cfg.prog && cfg.prog.kind === 'plan') cfg.prog = {kind: 'quick', id: 'free'}; saveCfg(); newRun(); renderModes(); renderGoals(); });
  if (e.target.closest('#planLoad2')) { setProg({kind: 'plan'}); show('row'); }
});
$('#sheetBody').addEventListener('click', e => { const o = e.target.closest('[data-opensess]'); if (o) { cbNo = null; closeSheet(); openDetail(o.dataset.opensess); } });
function renderPlans() {
  const a = cfg.plan, p = a && planById(a.id), n = planNext();
  let h = '';
  if (p) {
    h += `<div class="plan-act"><div class="gh"><b>${p.name}</b><span class="muted">${Object.keys(a.done).length} von ${planTotal(p)}</span></div>
      <div class="pweeks">${p.weeks.map((w, wi) => `<div><small>W${wi + 1}</small>${w.map((x, k) => `<i class="${a.done[wi + '-' + k] ? 'done' : n && n.key === wi + '-' + k ? 'cur' : ''}" title="${esc(x.name)}"></i>`).join('')}</div>`).join('')}</div>
      ${n ? `<div class="set"><div class="l">Als Nächstes<small>Woche ${n.w + 1} · Einheit ${n.k + 1}: ${esc(n.prog.name)}</small></div><button class="btn solid" id="planLoad2">Laden</button></div>` : ''}
      <button class="btn wide ghostb" id="planStop">Plan beenden</button></div>`;
  }
  h += PLANS.filter(x => !p || x.id !== p.id).map(x => `<div class="best"><div class="l">${x.name}<small>${x.sub}${(cfg.planDone || []).some(d => d.id === x.id) ? ' · <span style="color:var(--warm)">abgeschlossen</span>' : ''}</small></div><button class="btn" data-pstart="${x.id}">Starten</button></div>`).join('');
  $('#plans').innerHTML = h;
}

/* ---------- Erfolge teilen: Bild mit Pokal oder Level auf Themen-Hintergrund (wie TourWerk) ---------- */
const SBG = ['Morgensee', 'Rhein', 'Abendrot', 'Nacht', 'Regatta', 'Gold'];
const SH = {kind: 'cup', id: null, bg: 0, fmt: 0};
const SFONT = "'Manrope',system-ui,sans-serif";
function sRnd(a) { a = (a | 0) || 1; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function sHills(c, W, H, y0, amp, col, r) {
  const p = [0, 1, 2].map(() => r() * 6.28), f = [1.2, 2.7, 5.3].map(x => x * (.8 + r() * .4));
  c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= W; x += 6) { const u = x / W; let y = y0; [1, .45, .18].forEach((a, i) => { y += Math.sin(u * f[i] * 3.14 + p[i]) * amp * a; }); c.lineTo(x, y); }
  c.lineTo(W, H); c.closePath(); c.fillStyle = col; c.fill();
}
function sWaves(c, W, y0, y1, col, n, r) { // feine Wellenlinien auf dem Wasser
  c.strokeStyle = col; c.lineWidth = Math.max(1, W / 540);
  for (let k = 0; k < n; k++) { const y = y0 + (y1 - y0) * Math.pow(r(), .7), x = r() * W, w = W * (.04 + r() * .12) * (.4 + (y - y0) / (y1 - y0)); c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + w / 2, y - W / 400, x + w, y); c.stroke(); }
}
function shareBg(c, W, H, i, seed) {
  const r = sRnd(seed + i * 97), lg = (st, x1, y1) => { const g = c.createLinearGradient(0, 0, x1 || 0, y1 == null ? H : y1); st.forEach(q => g.addColorStop(q[0], q[1])); c.fillStyle = g; c.fillRect(0, 0, W, H); };
  const hz = H * .58;
  if (i === 0) { // Morgensee: ruhiger See im Morgenlicht mit Spiegelung
    lg([[0, '#0e1a2b'], [.42, '#5b7fa6'], [.58, '#e9d6b8'], [.6, '#8fa9c4'], [1, '#17283b']]);
    sHills(c, W, hz, hz - H * .05, H * .025, '#40566f', r); sHills(c, W, hz, hz - H * .02, H * .015, '#2b3d52', r);
    c.save(); c.globalAlpha = .35; c.fillStyle = '#f3e3c6'; c.fillRect(W * .35, hz, W * .3, H * .006); c.restore();
    sWaves(c, W, hz + H * .01, H, 'rgba(255,255,255,.18)', 90, r);
  } else if (i === 1) { // Rhein: Fluss schlängelt sich durch Hügel
    lg([[0, '#0f1d17'], [.4, '#5c7f73'], [.55, '#c8d6c4']]);
    ['#4f6d5b', '#3a5446', '#283d31', '#18271f'].forEach((col, k) => sHills(c, W, H, H * (.48 + k * .1), H * .05, col, r));
    c.beginPath(); c.moveTo(W * .44, H * .5);
    c.bezierCurveTo(W * .7, H * .62, W * .1, H * .74, W * .45, H * 1.02); c.lineTo(W * .95, H * 1.02);
    c.bezierCurveTo(W * .45, H * .76, W * .95, H * .62, W * .5, H * .5); c.closePath();
    const g = c.createLinearGradient(0, H * .5, 0, H); g.addColorStop(0, '#a9c3cf'); g.addColorStop(1, '#3f6577'); c.fillStyle = g; c.fill();
  } else if (i === 2) { // Abendrot: Sonne versinkt im Wasser
    lg([[0, '#120f1d'], [.35, '#4b2740'], [.55, '#e07a3f'], [.6, '#f7c27a'], [.61, '#a64f35'], [1, '#1b1016']]);
    const sx = W * (r() < .5 ? .18 + r() * .1 : .72 + r() * .1); c.save(); c.beginPath(); c.rect(0, 0, W, hz + H * .02); c.clip();
    c.beginPath(); c.arc(sx, hz + H * .015, W * .12, 0, 7); c.fillStyle = 'rgba(255,224,170,.95)'; c.fill(); c.restore();
    c.fillStyle = 'rgba(255,200,130,.45)'; for (let k = 0; k < 14; k++) { const y = hz + H * .03 + k * H * .022, w = W * (.2 - k * .011) * (.7 + r() * .5); c.fillRect(sx - w / 2, y, w, H * .005); }
    sWaves(c, W, hz + H * .02, H, 'rgba(255,170,110,.16)', 70, r);
  } else if (i === 3) { // Nacht: Sterne, Mond und Spiegelung
    lg([[0, '#03050c'], [.58, '#121a33'], [.6, '#0a0f1f'], [1, '#020308']]);
    for (let k = 0; k < 160; k++) { c.globalAlpha = .25 + r() * .7; c.fillStyle = '#fff'; c.fillRect(r() * W, r() * hz * .95, 1.5 + r() * 2.2 * W / 1080, 1.5 + r() * 2.2 * W / 1080); } c.globalAlpha = 1;
    const mx = W * (.62 + r() * .2), my = H * .2; c.beginPath(); c.arc(mx, my, W * .06, 0, 7); c.fillStyle = '#f1ecd9'; c.fill();
    c.beginPath(); c.arc(mx + W * .025, my - W * .012, W * .055, 0, 7); c.fillStyle = '#0b1124'; c.fill();
    sHills(c, W, hz, hz - H * .012, H * .01, '#060a16', r);
    c.fillStyle = 'rgba(241,236,217,.35)'; for (let k = 0; k < 12; k++) { const w = W * (.06 - k * .003) * (.6 + r() * .8); c.fillRect(mx - w / 2, hz + H * .02 + k * H * .025, w, H * .004); }
  } else if (i === 4) { // Regatta: Blick von oben auf die Bahnen mit Bojen
    lg([[0, '#0d3a4f'], [1, '#062231']], W, H);
    sWaves(c, W, 0, H, 'rgba(255,255,255,.07)', 160, r);
    [[.07, .85], [.93, .85], [.3, .28], [.7, .28]].forEach(([lx, al]) => { c.globalAlpha = al; for (let y = H * .02; y < H; y += H * .035) { c.beginPath(); c.arc(lx * W, y, W * .007, 0, 7); c.fillStyle = (Math.round(y / (H * .035)) % 6) ? '#f2f2f2' : '#e5674f'; c.fill(); } }); c.globalAlpha = 1;
  } else { // Gold: Ruhepol-Look mit Ringen
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    const cx = W * .5, cy = H * .42, g = c.createRadialGradient(cx, cy, 0, cx, cy, W * .8); g.addColorStop(0, 'rgba(212,175,55,.22)'); g.addColorStop(1, 'rgba(212,175,55,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(212,175,55,.32)'; c.lineWidth = Math.max(1, W / 540);
    for (let k = 1; k <= 7; k++) { c.beginPath(); c.arc(cx, cy, W * (.12 + k * .085), 0, 7); c.globalAlpha = 1 - k * .12; c.stroke(); } c.globalAlpha = 1;
  }
}
/** Pokal aus dem App-Symbol (40er-Raster) auf die Leinwand zeichnen. */
function sCup(c, x, y, s, col) {
  c.save(); c.translate(x, y); c.scale(s / 40, s / 40); c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = 1.6;
  c.shadowColor = col; c.shadowBlur = 18;
  const bowl = new Path2D('M13 8h14v8a7 7 0 0 1-14 0z'); c.fillStyle = col; c.globalAlpha = .92; c.fill(bowl); c.globalAlpha = 1; c.strokeStyle = col; c.stroke(bowl);
  c.stroke(new Path2D('M13 11H9a4 4 0 0 0 4 6M27 11h4a4 4 0 0 1-4 6M20 23v5M15 33h10M17 33l1-5h4l1 5'));
  c.restore();
}
function sWrap(c, t, mw, max) { const w = String(t).split(' '), ln = []; let cur = ''; w.forEach(x => { const n = cur ? cur + ' ' + x : x; if (c.measureText(n).width > mw && cur) { ln.push(cur); cur = x; } else cur = n; }); if (cur) ln.push(cur); return ln.slice(0, max || 3); }
function drawShare(cv, small) {
  const W = small ? 90 : 1080, H = small ? 112 : (SH.fmt ? 1920 : 1350);
  cv.width = W; cv.height = H; const c = cv.getContext('2d'), seed = 7 + (SH.id ? [...SH.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) : 3);
  shareBg(c, W, H, SH.bg, seed); if (small) return;
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(.3, 'rgba(0,0,0,.08)'); g.addColorStop(.55, 'rgba(0,0,0,.2)'); g.addColorStop(1, 'rgba(0,0,0,.78)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const tr = trophyState(), L = levelInfo(tr), M = 90, gold = '#d4af37';
  c.textBaseline = 'alphabetic'; c.fillStyle = '#fff'; c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 14;
  // Kopf: Marke und Datum
  c.font = '600 30px ' + SFONT; c.letterSpacing = '6px'; c.fillText('RUDERWERK', M, 118); c.letterSpacing = '0px';
  c.fillStyle = gold; c.beginPath(); c.arc(M + c.measureText('RUDERWERK').width + 42 + 18, 108, 6, 0, 7); c.fill(); c.fillStyle = '#fff';
  const sub = c.measureText('RUDERWERK').width;
  let when = '';
  const cy = H * (SH.fmt ? .36 : .33);
  if (SH.kind === 'cup') {
    const t = trophyById(SH.id), gt = tr.find(x => x.id === SH.id), ti = TIER[t.t];
    when = gt ? new Date(gt.at).toLocaleDateString('de-DE', {day: 'numeric', month: 'long', year: 'numeric'}) : '';
    // Strahlenkranz hinter dem Pokal
    const rg = c.createRadialGradient(W / 2, cy, 0, W / 2, cy, 330); rg.addColorStop(0, ti.c + '66'); rg.addColorStop(1, ti.c + '00'); c.fillStyle = rg; c.fillRect(0, cy - 340, W, 680);
    c.strokeStyle = ti.c; c.lineWidth = 3; c.globalAlpha = .8; c.beginPath(); c.arc(W / 2, cy, 235, 0, 7); c.stroke(); c.globalAlpha = 1;
    sCup(c, W / 2 - 175, cy - 185, 350, ti.c);
    c.fillStyle = ti.c; c.font = '600 30px ' + SFONT; c.letterSpacing = '8px'; c.textAlign = 'center'; c.fillText((ti.n + ' · Pokal').toUpperCase(), W / 2, cy + 330); c.letterSpacing = '0px';
    c.fillStyle = '#fff'; c.font = '200 96px ' + SFONT; const ln = sWrap(c, t.n, W - 2 * M, 2); ln.forEach((x, k) => c.fillText(x, W / 2, cy + 440 + k * 104));
    c.globalAlpha = .75; c.font = '300 38px ' + SFONT; sWrap(c, t.d, W - 2 * M, 2).forEach((x, k) => c.fillText(x, W / 2, cy + 440 + ln.length * 104 + 6 + k * 50)); c.globalAlpha = 1;
  } else {
    when = new Date().toLocaleDateString('de-DE', {day: 'numeric', month: 'long', year: 'numeric'});
    const rg = c.createRadialGradient(W / 2, cy, 0, W / 2, cy, 360); rg.addColorStop(0, 'rgba(212,175,55,.35)'); rg.addColorStop(1, 'rgba(212,175,55,0)'); c.fillStyle = rg; c.fillRect(0, cy - 360, W, 720);
    c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.18)'; c.beginPath(); c.arc(W / 2, cy, 230, 0, 7); c.stroke();
    c.strokeStyle = gold; c.lineCap = 'round'; c.lineWidth = 8; c.beginPath(); c.arc(W / 2, cy, 230, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(.02, (L.xp - L.lo) / (L.hi - L.lo))); c.stroke();
    c.textAlign = 'center'; c.fillStyle = '#fff'; c.globalAlpha = .7; c.font = '600 28px ' + SFONT; c.letterSpacing = '8px'; c.fillText('LEVEL', W / 2, cy - 78); c.letterSpacing = '0px'; c.globalAlpha = 1;
    c.font = '200 200px ' + SFONT; c.fillText(String(L.lvl), W / 2, cy + 82);
    c.font = '200 96px ' + SFONT; c.fillText(L.title, W / 2, cy + 400);
    c.globalAlpha = .75; c.font = '300 38px ' + SFONT; c.fillText(fmtM(L.xp) + ' XP', W / 2, cy + 460); c.globalAlpha = 1;
  }
  c.textAlign = 'left';
  // Datum rechts oben
  if (when) { c.globalAlpha = .78; c.font = '300 30px ' + SFONT; c.textAlign = 'right'; c.fillText(when.toLowerCase(), W - M, 118); c.textAlign = 'left'; c.globalAlpha = 1; }
  // Werte unten
  const km = totalKm(), lap = Math.floor(km / 1032), pos = km - lap * 1032, pv = STATIONS.filter(s => s[0] <= pos).pop();
  const cols = [['level', String(L.lvl), ''], ['pokale', tr.length + '/' + TROPHIES.length, ''], ['gesamt', km >= 10 ? km.toFixed(0) : km.toFixed(1).replace('.', ','), 'km'], ['rhein', pv ? pv[1].split(' ·')[0] : 'Konstanz', '']];
  const cw = (W - 2 * M) / 4, y = H - 210;
  c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(M, y - 90, W - 2 * M, 2);
  cols.forEach((q, k) => {
    const x = M + k * cw; c.fillStyle = '#fff'; c.globalAlpha = .65; c.font = '300 27px ' + SFONT; c.fillText(q[0], x, y - 26); c.globalAlpha = 1;
    let fz = 64; c.font = '200 ' + fz + 'px ' + SFONT; while (c.measureText(q[1]).width + (q[2] ? 56 : 0) > cw - 14 && fz > 30) { fz -= 4; c.font = '200 ' + fz + 'px ' + SFONT; }
    c.fillText(q[1], x, y + 50);
    if (q[2]) { const w = c.measureText(q[1]).width; c.globalAlpha = .65; c.font = '300 27px ' + SFONT; c.fillText(q[2], x + w + 8, y + 50); c.globalAlpha = 1; }
  });
  c.globalAlpha = .5; c.font = '300 26px ' + SFONT; c.fillText('gerudert mit RuderWerk', M, H - 80); c.globalAlpha = 1;
}
function openShareCard(kind, id) {
  SH.kind = kind; SH.id = id || null;
  cbNo = null;
  openSheet(kind === 'cup' ? 'Pokal teilen' : 'Erfolge teilen', `<canvas id="shCv" class="shcv"></canvas>
    <div class="sec" style="margin-top:6px"><h2>Hintergrund</h2><div class="shbgs">${SBG.map((n, i) => `<button class="shbg${SH.bg === i ? ' on' : ''}" data-shbg="${i}"><canvas data-shbt="${i}"></canvas>${n}</button>`).join('')}</div></div>
    <div class="chips" style="margin:10px 0 0"><button class="chip${SH.fmt ? '' : ' on'}" data-shfmt="0">4:5 Beitrag</button><button class="chip${SH.fmt ? ' on' : ''}" data-shfmt="1">9:16 Story</button></div>
    <button class="btn solid wide" id="shGo">Teilen</button><button class="btn wide" id="shSave">Als Bild speichern</button>`);
  const paint = () => { drawShare($('#shCv')); $$('[data-shbt]').forEach(cv => { const b = SH.bg; SH.bg = +cv.dataset.shbt; drawShare(cv, true); SH.bg = b; }); };
  (document.fonts && document.fonts.load ? Promise.all(['200 80px Manrope', '300 30px Manrope', '600 30px Manrope'].map(f => document.fonts.load(f))).catch(() => {}) : Promise.resolve()).then(paint);
  $('#sheetBody').onclick = e => {
    const b = e.target.closest('[data-shbg]'), f = e.target.closest('[data-shfmt]');
    if (b) { SH.bg = +b.dataset.shbg; $$('.shbg').forEach(x => x.classList.toggle('on', x === b)); drawShare($('#shCv')); LS.set('shareBg', SH.bg); }
    if (f) { SH.fmt = +f.dataset.shfmt; $$('[data-shfmt]').forEach(x => x.classList.toggle('on', x === f)); drawShare($('#shCv')); LS.set('shareFmt', SH.fmt); }
    if (e.target.closest('#shGo')) shareExport(true);
    if (e.target.closest('#shSave')) shareExport(false);
  };
}
function shareExport(share) {
  const cv = $('#shCv'); if (!cv) return;
  const name = 'ruderwerk-' + (SH.kind === 'cup' ? SH.id : 'level') + '-' + new Date().toISOString().slice(0, 10) + '.png';
  const b64 = cv.toDataURL('image/png').split(',')[1];
  const title = SH.kind === 'cup' ? 'Neuer Pokal: ' + trophyById(SH.id).n : 'Mein RuderWerk-Level';
  if (N && N.shareImage) { if (share) N.shareImage(name, b64, title); else { const p = N.saveImage(name, b64); toast(p ? 'Gespeichert in ' + p : 'Speichern fehlgeschlagen'); } return; }
  const a = document.createElement('a'); a.href = 'data:image/png;base64,' + b64; a.download = name; a.click();
}
SH.bg = LS.get('shareBg', 0); SH.fmt = LS.get('shareFmt', 0);
document.addEventListener('click', e => { const s = e.target.closest('[data-sharecup]'); if (s) { e.stopPropagation(); openShareCard('cup', s.dataset.sharecup); } const l = e.target.closest('#lvlShare'); if (l) openShareCard('level'); }, true);

/* ---------- Samsung Health (über Health Connect) ---------- */
function hcSend(s) {
  if (!N || !N.hcState || N.hcState() !== 'ok') return false;
  const hr = (s.s || []).filter((x, i) => x[5] > 0 && i % 5 === 0).map(x => [x[0], x[5]]);
  N.hcWrite(JSON.stringify({id: s.id, start: s.start, dur: s.dur, dist: s.dist, kcal: s.kcal, title: 'Rudern · ' + (s.prog ? s.prog.name : 'RuderWerk'), notes: fmtKm(s.dist) + ' · Ø ' + fmtPs(s.pace) + ' /500 m', hr}));
  return true;
}
let hcQueue = [];
window.onHc = (id, ok, msg) => {
  const s = sessions.find(x => x.id === id);
  if (s && ok) { s.hc = 1; saveSessions(); }
  if (hcQueue.length) { const n = hcQueue.shift(); hcSend(n); if (!hcQueue.length) toast('Alle Einheiten an Samsung Health übertragen'); return; }
  toast(ok ? 'An Samsung Health übertragen' : 'Samsung Health: ' + (msg || 'Fehler'));
  if (view === 'set') renderSettings();
};
function hcSyncAll() {
  const st = N && N.hcState ? N.hcState() : 'none';
  if (st !== 'ok') return hcEnable();
  hcQueue = sessions.filter(s => !s.hc).slice().reverse();
  if (!hcQueue.length) return toast('Alles schon übertragen');
  toast(hcQueue.length + ' Einheiten werden übertragen …'); hcSend(hcQueue.shift());
}
function hcEnable() {
  const st = N && N.hcState ? N.hcState() : 'none';
  if (st === 'none') { cfg.hc = false; saveCfg(); renderSettings(); return toast('Health Connect gibt es erst ab Android 14'); }
  if (st === 'noperm') N.hcRequest();
}

/* ---------- Datenrekorder für unbekannte Geräte ---------- */
const rec = {t0: 0, lines: [], chars: {}, info: {}, services: []};
window.onRaw = o => {
  if (!rec.t0) rec.t0 = Date.now();
  const c = rec.chars[o.u] = rec.chars[o.u] || {n: 0, last: '', p: o.p || ''}; c.n++; c.last = o.h;
  if (rec.lines.length < 20000) rec.lines.push(((Date.now() - rec.t0) / 1000).toFixed(2) + (o.r ? ' LESEN ' : ' ') + o.u + ' ' + o.h);
  if (!$('#sheet').hidden && $('#recLive')) renderRecLive();
};
window.onInfo = o => { rec.info[o.k] = o.v; };
window.onServices = o => { rec.services = o.list || []; };
function openRecorder() {
  openSheet('Datenrekorder', `<p>Dein Gerät spricht kein bekanntes Protokoll. RuderWerk zeichnet alles auf, was es sendet. So geht’s:</p>
    <ol class="ds" style="padding-left:18px;margin:0"><li>Einfach rudern – 1 Minute ruhig, 30 Sekunden schnell, 20 Sekunden Pause ist ideal.</li><li>Alles wird automatisch hochgeladen – auch der Aufbau des Geräts, falls es noch keine Daten schickt.</li><li>Wenn möglich beim Wechsel kurz die passende Phase antippen.</li></ol>
    <div class="fb-l">Gerät</div><div class="muted" style="font-size:13px;line-height:1.5">${esc(conn.rower.n || '–')} · ${esc(conn.rower.a || '')}${Object.keys(rec.info).map(k => '<br>' + esc(k) + ': ' + esc(rec.info[k])).join('')}</div>
    <div class="fb-l">Upload</div><div class="muted" id="recUp" style="font-size:13px"></div>
    <div class="fb-l">Phase markieren <span class="muted">(optional, hilft beim Entschlüsseln)</span></div>
    <div class="chips" id="recMarks">${['Ruhig rudern', 'Schnell', 'Pause', 'Widerstand höher', 'Widerstand niedriger', 'Fertig'].map(m => `<button class="chip" data-mark="${m}">${m}</button>`).join('')}</div>
    <div class="duel-in"><input id="recNote" placeholder="Eigene Notiz, z. B. Stufe 5"><button class="btn" id="recNoteGo">Senden</button></div>
    <div class="fb-l">Live-Daten <span class="muted" id="recCount"></span></div><div id="recLive"></div>
    <button class="btn solid wide" id="recShare">Aufnahme teilen</button><button class="btn wide" id="recSave">Als Datei speichern</button><button class="btn wide ghostb" id="recClear">Aufnahme leeren</button>`);
  renderRecLive(); renderRecUp();
  $('#recMarks').onclick = e => { const b = e.target.closest('[data-mark]'); if (!b) return; if (!rec.t0) rec.t0 = Date.now(); rec.lines.push(((Date.now() - rec.t0) / 1000).toFixed(2) + ' MARKE ' + b.dataset.mark); toast('Markiert: ' + b.dataset.mark); if (cfg.vibrate && N) N.vibrate(40); recUpload(true); };
  $('#recNoteGo').onclick = () => { const v = $('#recNote').value.trim(); if (!v) return; if (!rec.t0) rec.t0 = Date.now(); rec.lines.push(((Date.now() - rec.t0) / 1000).toFixed(2) + ' NOTIZ ' + v); $('#recNote').value = ''; toast('Notiz gespeichert'); recUpload(true); };
  $('#recShare').onclick = () => { if (N) N.share('RuderWerk Datenrekorder', recText(2500)); };
  $('#recSave').onclick = () => saveFile('ruderwerk-rekorder-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt', recText(20000));
  $('#recClear').onclick = () => { rec.lines = []; rec.t0 = 0; Object.values(rec.chars).forEach(c => c.n = 0); renderRecLive(); };
}
function renderRecLive() {
  const k = Object.keys(rec.chars);
  $('#recCount').textContent = rec.lines.length + ' Pakete';
  $('#recLive').innerHTML = k.length ? k.map(u => `<div class="rc"><b>${esc(u)}</b><small>${rec.chars[u].n} × · ${esc(rec.chars[u].p)}</small><code>${esc(rec.chars[u].last)}</code></div>`).join('') : '<div class="empty">Noch keine Datenpakete. Das ist bei Geräten normal, die ihr Display ausschalten und auf Befehle der App warten – der Geräte-Aufbau wurde trotzdem hochgeladen.</div>';
}
function recText(max) {
  const L = ['RuderWerk ' + VER + ' – Datenrekorder', 'Gerät: ' + (conn.rower.n || '') + ' ' + (conn.rower.a || ''), 'Telefon: ' + devInfo()];
  Object.keys(rec.info).forEach(k => L.push(k + ': ' + rec.info[k]));
  L.push('', 'Dienste:'); rec.services.forEach(s => L.push('  ' + s));
  L.push('', 'Zeit_s Merkmal Daten(hex)'); return L.concat(rec.lines.slice(-max)).join('\n');
}

/* ---------- Cloud (Supabase): automatischer Upload des Datenrekorders, Duelle ---------- */
const SB = {url: 'https://lbaberwpquoiirzgdwyj.supabase.co', key: 'sb_publishable_SM3NAaZiIdBtvdmlbtFfeA_IcJlR1FL',
  anon: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxiYWJlcndwcXVvaWlyemdkd3lqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyOTEzNTQsImV4cCI6MjExMDg2NzM1NH0.l6CZ0xfOlt4bjXi3I5JKgA0LzGJPh-XZCWTf9tqxfCU'};
async function sbPost(path, body, wantJson) {
  const go = h => fetch(SB.url + '/rest/v1/' + path, {method: 'POST', headers: Object.assign({'Content-Type': 'application/json', Prefer: 'return=minimal'}, h), body: JSON.stringify(body)});
  let r = await go({apikey: SB.key});
  if (r.status === 401 || r.status === 403) r = await go({apikey: SB.anon, Authorization: 'Bearer ' + SB.anon});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return wantJson ? r.json() : true;
}
if (!cfg.iid) { cfg.iid = 'rw-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); saveCfg(); }
Object.assign(rec, {sent: 0, chunk: 0, upAt: 0, upErr: '', busy: false});
async function recUpload(force, structure) {
  if (!cfg.recUpload || rec.busy) return;
  if (!structure && rec.lines.length <= rec.sent) return;
  if (!force && rec.lines.length - rec.sent < 20 && Date.now() - rec.upAt < 120000) return;
  rec.busy = true;
  const part = rec.lines.slice(rec.sent, rec.sent + 4000);
  if (structure && !part.length) part.push('VERBUNDEN ' + new Date().toISOString() + ' · noch keine Datenpakete');
  try {
    await sbPost('ruderwerk_rec', {install_id: cfg.iid, app_ver: VER, device_name: (conn.rower.n || '').slice(0, 120), device_addr: (conn.rower.a || '').slice(0, 40),
      info: Object.assign({start: rec.t0 ? new Date(rec.t0).toISOString() : null, phone: devInfo()}, rec.info), services: rec.services, chunk: rec.chunk, lines: part.join('\n')});
    rec.sent = Math.min(rec.lines.length, rec.sent + part.length); rec.chunk++; rec.upAt = Date.now(); rec.upErr = '';
  } catch (e) { rec.upErr = e.message || 'Fehler'; }
  rec.busy = false;
  if ($('#recUp')) renderRecUp();
}
setInterval(() => recUpload(false), 30000);
function renderRecUp() {
  const el = $('#recUp'); if (!el) return;
  el.textContent = !cfg.recUpload ? 'Automatischer Upload ist aus' : rec.upErr ? 'Upload fehlgeschlagen (' + rec.upErr + ') – neuer Versuch in 30 s'
    : rec.upAt ? 'Automatisch hochgeladen: ' + rec.sent + ' Pakete · zuletzt ' + dTime(rec.upAt) : 'Wird automatisch alle 30 Sekunden hochgeladen';
}

const DUEL_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({length: 6}, () => DUEL_CH[Math.floor(Math.random() * DUEL_CH.length)]).join('');
async function shareDuel(s) {
  if (!s.s || s.s.length < 10 || s.dist < 100) return toast('Für ein Duell braucht es Messwerte');
  if (!s.duelCode) {
    const code = newCode();
    try { await sbPost('ruderwerk_duel', {code, name: (cfg.name || 'Ruderer').slice(0, 40), dist: Math.round(s.dist), dur: s.dur, samples: s.s.map(x => [x[0], x[1]])}); }
    catch (e) { return toast('Duell konnte nicht angelegt werden (' + e.message + ')'); }
    s.duelCode = code; saveSessions();
  }
  const txt = `Ruder gegen mich in RuderWerk! ${fmtKm(s.dist)} in ${fmtT(s.dur)}.\nIn RuderWerk: Spiele › Gegen dich selbst › Duell-Code ${s.duelCode}`;
  if (N) N.share('RuderWerk-Duell', txt); else toast('Code ' + s.duelCode);
  if (!$('#detail').hidden) openDetail(s.id);
}
async function loadDuel(code) {
  code = String(code || '').trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) return toast('Der Code hat 6 Zeichen');
  try {
    const d = await sbPost('rpc/ruderwerk_get_duel', {p_code: code}, true);
    if (!d) return toast('Code nicht gefunden');
    cfg.duel = {code: d.code, name: d.name || 'Unbekannt', dist: d.dist, dur: +d.dur, samples: d.samples};
    cfg.game.ghost.opp = 'duel'; saveCfg();
    setProg({kind: 'game', id: 'ghost'}); openGames();
    toast('Duell gegen ' + cfg.duel.name + ' geladen');
  } catch (e) { toast('Laden fehlgeschlagen (' + e.message + ')'); }
}
async function duelBoard(code, el) {
  try {
    const d = await sbPost('rpc/ruderwerk_get_duel', {p_code: code}, true);
    if (!d || !el) return;
    const rows = [{name: (d.name || '?') + ' (Vorlage)', dur: +d.dur}].concat((d.results || []).map(r => ({name: r.name || '?', dur: +r.dur}))).sort((a, b) => a.dur - b.dur);
    el.innerHTML = `<div class="sec"><h2>Duell ${esc(code)} <span class="muted">${fmtM(d.dist)} m · ${rows.length} Fahrten</span></h2>${rows.slice(0, 10).map((r, i) => `<div class="best"><div class="l">${i + 1}. ${esc(r.name)}</div><div class="v">${fmtT(r.dur)}</div></div>`).join('')}</div>`;
  } catch (e) {}
}

/* ---------- Takt-Klick (Metronom) ---------- */
let actx = null, metroNext = 0;
function metroTick() {
  if (!cfg.metro || run.st !== 'run' || run.phase !== 'work') { metroNext = 0; return; }
  try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { return; }
  const iv = 60 / cfg.metroSpm, now = actx.currentTime, vol = {1: .25, 2: .55, 3: 1}[cfg.metroVol] || .55;
  if (metroNext < now) metroNext = now + .05;
  while (metroNext < now + .4) { click(metroNext, 1500, vol); click(metroNext + iv / 3, 900, vol * .35); metroNext += iv; }
}
function click(t, f, v) {
  const o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = f; o.type = 'sine';
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .004); g.gain.exponentialRampToValueAtTime(.001, t + .06);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .08);
}
$('#btnStart').addEventListener('click', () => { try { if (cfg.metro && !actx) actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} });

/* ---------- Uhr: Live-Werte senden ---------- */
let watchEv = {t: 0, txt: '', buzz: false}, watchLast = 0;
function watchEvent(txt) { watchEv = {t: Date.now(), txt, buzz: true}; watchLast = 0; }
function watchTick() {
  if (!N || !N.watchSend || conn.hr.s !== 'on' || conn.hr.p !== 'watch' || !cfg.watchLive) return;
  const now = Date.now(), idle = run.st === 'idle';
  if (now - watchLast < (idle ? 5000 : 1000)) return;
  watchLast = now;
  const p = run.prog, st = p.steps[run.step] || p.steps[0], g = run.game;
  let x = '';
  if (now - watchEv.t < 6000) x = watchEv.txt;
  else if (idle) x = 'Bereit';
  else if (run.phase === 'rest') x = 'Pause ' + fmtT(Math.max(0, run.restEnd - run.t));
  else if (g && g.type === 'ghost') { const d = Math.round(run.d - g.ghost.f(run.t)); x = (d >= 0 ? '+' : '−') + Math.abs(d) + ' m zum Geist'; }
  else if (g && g.type === 'regatta') x = 'Platz ' + placeNow(g) + ' von 4';
  else if (g && g.type === 'hold') x = g.score + ' Punkte';
  else if (p.steps.length > 1) x = 'Intervall ' + (run.step + 1) + '/' + p.steps.length;
  const tLeft = st.w === 't' && !idle && run.phase === 'work', dLeft = st.w === 'd' && !idle && run.phase === 'work';
  const msg = (watchEv.buzz ? '!' : '') + [fmtPs(curPace()), fmtT(tLeft ? st.v - (run.t - run.sT) : run.t), fmtM(dLeft ? Math.max(0, st.v - (run.d - run.sD)) : run.d) + ' m', (live.spm ? Math.round(live.spm) : '–') + ' s/min', x].join('|');
  watchEv.buzz = false;
  N.watchSend(msg);
}

/* ---------- Ziele (Woche Meter/kcal, Monat Meter) ---------- */
function goalRing(pc, big, sub) {
  const C = 2 * Math.PI * 30;
  return `<div class="gr"><svg viewBox="0 0 70 70"><circle class="bg" cx="35" cy="35" r="30"/><circle class="fg ${pc >= 1 ? 'full' : ''}" cx="35" cy="35" r="30" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.min(1, pc))}"/></svg><b>${Math.round(pc * 100)} %</b><span>${big}</span><small>${sub}</small></div>`;
}
function renderGoalsRings() {
  const w0 = periodRange('week')[0], m0 = periodRange('month')[0];
  const wk = sessions.filter(s => s.start >= w0), mo = sessions.filter(s => s.start >= m0);
  const wd = wk.reduce((a, s) => a + s.dist, 0), wkc = wk.reduce((a, s) => a + (s.kcal || 0), 0), md = mo.reduce((a, s) => a + s.dist, 0);
  const days = 7 - ((new Date().getDay() + 6) % 7), mdays = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate() - new Date().getDate() + 1;
  $('#weekTxt').textContent = 'noch ' + days + (days === 1 ? ' Tag' : ' Tage') + ' diese Woche';
  $('#weekGoal').innerHTML = `<div class="grs">${goalRing(wd / cfg.weekGoal, 'Woche', fmtKm(wd) + ' / ' + fmtKm(cfg.weekGoal))}${goalRing(wkc / cfg.weekKcal, 'Kalorien', fmtM(wkc) + ' / ' + fmtM(cfg.weekKcal) + ' kcal')}${goalRing(md / cfg.monthGoal, 'Monat', fmtKm(md) + ' / ' + fmtKm(cfg.monthGoal) + ' · ' + mdays + ' T')}</div>`;
}

/* ---------- Wochenrückblick ---------- */
function weekReview() {
  const now = new Date(), w0 = periodRange('week')[0];
  // Laufende Woche, solange darin gerudert wurde – sonst die letzte volle Woche
  const cur = sessions.some(x => x.start >= w0);
  const from = cur ? w0 : w0 - 7 * 864e5, to = from + 7 * 864e5;
  const L = sessions.filter(s => s.start >= from && s.start < to), P = sessions.filter(s => s.start >= from - 7 * 864e5 && s.start < from);
  const sum = (a, k) => a.reduce((x, s) => x + (s[k] || 0), 0);
  const d = sum(L, 'dist'), pd = sum(P, 'dist'), t = sum(L, 'dur'), kc = sum(L, 'kcal');
  const trs = trophyState().filter(x => x.at >= from && x.at < to);
  const best = L.filter(s => s.pace > 0 && s.dist >= 500).sort((a, b) => a.pace - b.pace)[0];
  const lbl = new Date(from).toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit'}) + ' – ' + new Date(to - 1).toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit'});
  if (!L.length && !P.length) { $('#review').innerHTML = '<div class="empty">Der erste Rückblick erscheint nach deiner ersten Trainingswoche.</div>'; $('#reviewHint').textContent = lbl; return; }
  $('#reviewHint').textContent = (cur ? 'diese Woche · ' : 'letzte Woche · ') + lbl;
  const diff = pd ? Math.round((d - pd) / pd * 100) : null;
  $('#review').innerHTML = `<div class="stats"><div>${L.length}<small>Einheiten</small></div><div>${fmtKm(d)}<small>Meter${diff != null ? ` · <span class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '+' : ''}${diff} %</span>` : ''}</small></div><div>${fmtDur(t)}<small>Zeit</small></div><div>${fmtM(kc)}<small>kcal</small></div></div>
    ${best ? `<div class="best" data-open="${best.id}"><div class="l">Schnellste Einheit<small>${dDate(best.start)} · ${fmtKm(best.dist)}</small></div><div class="v">${fmtPs(best.pace)}</div></div>` : ''}
    ${trs.length ? `<div class="best"><div class="l">Neue Pokale<small>${trs.map(x => trophyById(x.id).n).join(' · ')}</small></div></div>` : ''}
    <div class="best"><div class="l">Wochenziel<small>${d >= cfg.weekGoal ? 'geschafft' : Math.round(d / cfg.weekGoal * 100) + ' % von ' + fmtKm(cfg.weekGoal)}</small></div></div>`;
}

/* ---------- Erinnerungen ---------- */
const DAYN = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
function pushReminders() {
  if (!N || !N.setReminders) return;
  const n = planNext();
  N.setReminders(JSON.stringify({trainOn: !!cfg.remOn, days: cfg.remDays, min: cfg.remMin, reviewOn: !!cfg.reviewOn, weekGoal: cfg.weekGoal,
    text: n ? 'Trainingsplan ' + n.plan.name + ': Woche ' + (n.w + 1) + ', Einheit ' + (n.k + 1) + ' – ' + n.prog.name : ''}));
}
const fmtMin = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
window.onOpen = w => { closeNews(); if (w === 'stats') show('stats'); else show('row'); };

/* ---------- CSV ---------- */
const CSV_HEAD = 'Datum;Uhrzeit;Dauer_s;Meter;Pace_500m_s;Schlagzahl;Zuege;Watt_Schnitt;Watt_Max;kcal;Puls_Schnitt;Puls_Max;Modus;Geraet;Notiz';
const num = v => String(v == null ? '' : v).replace('.', ',');
function exportCsv() {
  if (!sessions.length) return toast('Noch keine Einheiten');
  const rows = sessions.map(s => { const d = new Date(s.start); return [d.toLocaleDateString('de-DE'), dTime(s.start), s.dur, s.dist, num(s.pace), num(s.spm), s.strokes, s.pw, s.pwMax, s.kcal, s.hr, s.hrMax, '"' + (s.prog ? s.prog.name : s.mode) + '"', '"' + (s.dev || '').replace(/"/g, '') + '"', '"' + (s.note || '').replace(/"/g, "'") + '"'].join(';'); });
  saveFile('ruderwerk-einheiten-' + new Date().toISOString().slice(0, 10) + '.csv', [CSV_HEAD].concat(rows).join('\n'));
}
function sampleCsv(s) {
  const rows = (s.s || []).map(x => [x[0], num(x[1]), x[2], x[3], num(x[4]), x[5]].join(';'));
  if (!rows.length) return toast('Keine Messwerte vorhanden');
  saveFile('ruderwerk-' + new Date(s.start).toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv', ['Sekunde;Meter;Schlagzahl;Watt;Pace_500m_s;Puls'].concat(rows).join('\n'));
}
function saveFile(name, text) {
  if (!N) return toast('Speichern nur in der App');
  const p = N.saveDownload(name, text);
  toast(p ? 'Gespeichert unter ' + p : 'Speichern fehlgeschlagen');
}
window.onImport = text => {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length || !/^Datum;/.test(lines[0])) return toast('Keine RuderWerk-CSV');
  const H = lines[0].split(';'), ix = k => H.indexOf(k), f = v => parseFloat(String(v || '0').replace(',', '.')) || 0;
  let added = 0;
  lines.slice(1).forEach(l => {
    const c = l.split(';').map(x => x.replace(/^"|"$/g, ''));
    const [dd, mm, yy] = (c[ix('Datum')] || '').split('.'), [hh, mi] = (c[ix('Uhrzeit')] || '0:0').split(':');
    const t = new Date(+yy, +mm - 1, +dd, +hh || 0, +mi || 0).getTime(); if (!t) return;
    if (sessions.some(s => Math.abs(s.start - t) < 60000)) return;
    sessions.push({id: 's' + t, start: t, mode: c[ix('Modus')] || 'free', dev: c[ix('Geraet')] || '', dur: f(c[ix('Dauer_s')]), dist: f(c[ix('Meter')]), pace: f(c[ix('Pace_500m_s')]),
      spm: f(c[ix('Schlagzahl')]), strokes: f(c[ix('Zuege')]), pw: f(c[ix('Watt_Schnitt')]), pwMax: f(c[ix('Watt_Max')]), kcal: f(c[ix('kcal')]), hr: f(c[ix('Puls_Schnitt')]), hrMax: f(c[ix('Puls_Max')]), note: c[ix('Notiz')] || '', s: []});
    added++;
  });
  sessions.sort((a, b) => b.start - a.start); saveSessions(); renderStats(); if (view === 'set') renderSettings();
  toast(added ? added + ' Einheiten importiert' : 'Keine neuen Einheiten gefunden');
};

/* ---------- Dialoge ---------- */
let cbYes = null, cbNo = null;
function openSheet(title, html) { $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; if (cbNo) { const f = cbNo; cbNo = null; f(); } }
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
function confirmBox(t, p, yes, onYes, onNo) {
  cbYes = onYes; cbNo = onNo || null;
  openSheet(t, `<p>${p}</p><button class="btn solid wide" id="cbYes">${yes}</button><button class="btn wide" id="cbNo">Abbrechen</button>`);
  $('#cbYes').onclick = () => { cbNo = null; closeSheet(); cbYes && cbYes(); };
  $('#cbNo').onclick = () => { closeSheet(); };
}

/* ---------- Einstellungen ---------- */
function sw(k, l, sub) { return `<label class="set"><div class="l">${l}${sub ? `<small>${sub}</small>` : ''}</div><span class="sw"><input type="checkbox" data-cfg="${k}" ${cfg[k] ? 'checked' : ''}><span></span></span></label>`; }
function stepper(k, l, sub, txt) { return `<div class="set"><div class="l">${l}${sub ? `<small>${sub}</small>` : ''}</div><div class="step"><button data-st="${k}" data-dir="-1">−</button><b>${txt}</b><button data-st="${k}" data-dir="1">+</button></div></div>`; }
const STEP = {targetPace: [1, 80, 300], weekGoal: [2500, 2500, 200000], maxHr: [1, 120, 220], monthGoal: [10000, 10000, 1000000], weekKcal: [250, 250, 20000], metroSpm: [1, 14, 40], remMin: [30, 0, 1410]};
function renderSettings() {
  const perm = !N || N.permsOk(), bt = N ? N.btState() : 'ok';
  $('#settings').innerHTML = `
    <div class="sec-t">Gerät</div>
    <div class="set"><div class="l">Rudergerät<small>${conn.rower.s === 'on' ? 'Verbunden: ' + esc(conn.rower.n) : cfg.lastRower ? 'Zuletzt: ' + esc(cfg.lastRower.n || cfg.lastRower.a) : 'Noch keins verbunden'}</small></div><button class="btn" id="sOpenScan">Suchen</button></div>
    ${!perm ? `<div class="set"><div class="l">Bluetooth-Erlaubnis fehlt<small>„Geräte in der Nähe“ wird für die Suche gebraucht.</small></div><button class="btn" id="sPerm">Erlauben</button></div>` : bt === 'off' ? `<div class="set"><div class="l">Bluetooth ist aus</div><button class="btn" id="sBt">Einschalten</button></div>` : ''}
    ${sw('autoConnect', 'Automatisch verbinden', 'Beim Öffnen mit dem zuletzt genutzten Rudergerät und Pulsgurt')}
    <div class="set"><div class="l">Datenrekorder<small>Für Geräte ohne FTMS: zeichnet die Rohdaten auf, damit dein Gerät eingebaut werden kann${rec.lines.length ? ' · ' + rec.lines.length + ' Pakete' : ''}</small></div><button class="btn" id="sRec">Öffnen</button></div>
    ${sw('recUpload', 'Rohdaten automatisch hochladen', 'Aufnahmen unbekannter Geräte gehen automatisch zur Auswertung – nur Gerätedaten, keine persönlichen Daten')}
    <div class="sec-t">Uhr</div>
    ${sw('watchLive', 'Live-Werte auf der Uhr', 'Mit der App „RuderWerk Uhr“ auf der Galaxy Watch: Puls zum Handy, Pace, Zeit, Meter und Hinweise zur Uhr – Uhr verbinden über Geräte › Suche')}
    <div class="sec-t">Sprachansagen</div>
    ${sw('voice', 'Ansagen', 'Zwischenstände, Intervalle, Spiele und Ergebnis – Musik wird kurz leiser')}
    <div class="set"><div class="l">Wie oft<div class="chips" style="margin-top:8px">${[['d250', '250 m'], ['d500', '500 m'], ['d1000', '1.000 m'], ['t60', '1 min'], ['t120', '2 min'], ['t300', '5 min']].map(([k, l]) => `<button class="chip ${cfg.voiceEvery === k ? 'on' : ''}" data-ve="${k}">${l}</button>`).join('')}</div></div></div>
    <div class="set"><div class="l">Was<div class="chips" style="margin-top:8px">${[['pace', 'Pace'], ['avg', 'Ø Pace'], ['spm', 'Schlagzahl'], ['pow', 'Watt'], ['hr', 'Puls']].map(([k, l]) => `<button class="chip ${cfg.voiceWhat.includes(k) ? 'on' : ''}" data-vw="${k}">${l}</button>`).join('')}</div></div></div>
    <div class="set"><div class="l">Probe hören</div><button class="btn" id="sVoice">Abspielen</button></div>
    <div class="sec-t">Training</div>
    ${sw('autoStart', 'Automatisch starten', 'Training beginnt mit dem ersten Zug')}
    ${sw('autoPause', 'Auto-Pause', 'Pausiert nach 7 Sekunden ohne Zug, weiter beim nächsten Zug')}
    ${sw('ghost', 'Zielpace anzeigen', 'Zeigt, wie viele Meter du vor oder hinter deiner Zielpace liegst')}
    ${stepper('targetPace', 'Zielpace', 'je 500 m', fmtPs(cfg.targetPace))}
    ${stepper('weekGoal', 'Wochenziel', 'Meter pro Woche', fmtKm(cfg.weekGoal))}
    ${stepper('monthGoal', 'Monatsziel', 'Meter pro Monat', fmtKm(cfg.monthGoal))}
    ${stepper('weekKcal', 'Kalorienziel', 'kcal pro Woche', fmtM(cfg.weekKcal))}
    ${stepper('maxHr', 'Maximaler Puls', 'für die Pulszonen', cfg.maxHr)}
    <div class="set"><div class="l">Dein Name<small>Für Duelle mit Freunden</small></div><input class="txt-in" data-cfgtxt="name" maxlength="30" placeholder="z. B. Chris" value="${esc(cfg.name)}"></div>
    <div class="sec-t">Takt-Klick</div>
    ${sw('metro', 'Metronom', 'Hoher Klick beim Einsetzen, leiser Klick am Ende des Durchzugs – gibt dir den Rhythmus vor')}
    ${stepper('metroSpm', 'Schlagzahl', 'Schläge pro Minute', cfg.metroSpm)}
    <div class="set"><div class="l">Lautstärke<div class="chips" style="margin-top:8px">${[[1, 'Leise'], [2, 'Mittel'], [3, 'Laut']].map(([k, l]) => `<button class="chip ${cfg.metroVol === k ? 'on' : ''}" data-mv="${k}">${l}</button>`).join('')}</div></div></div>
    <div class="sec-t">Erinnerungen</div>
    ${sw('remOn', 'Trainings-Erinnerung', 'Nur an Tagen, an denen noch nicht gerudert wurde – mit der nächsten Plan-Einheit')}
    ${cfg.remOn ? `<div class="chips" style="margin:0 0 6px">${DAYN.map((d, i) => `<button class="chip ${cfg.remDays & (1 << i) ? 'on' : ''}" data-rd="${i}">${d}</button>`).join('')}</div>${stepper('remMin', 'Uhrzeit', '', fmtMin(cfg.remMin))}` : ''}
    ${sw('reviewOn', 'Wochenrückblick', 'Sonntags um 19 Uhr: Einheiten, Meter, Zeit, kcal und der Vergleich zur Vorwoche')}
    <div class="set"><div class="l">Rückblick jetzt anzeigen</div><button class="btn" id="sRevTest">Testen</button></div>
    <div class="sec-t">Anzeige</div>
    <div class="set"><div class="l">Ausrichtung<small>Automatisch folgt der Drehsperre deines Handys</small></div></div>
    <div class="chips" style="margin:0 0 12px">${[['auto', 'Automatisch'], ['portrait', 'Hochformat'], ['landscape', 'Querformat']].map(([k, l]) => `<button class="chip ${cfg.orient === k ? 'on' : ''}" data-or="${k}">${l}</button>`).join('')}</div>
    ${sw('focus', 'Fokus beim Training', 'Untere Leiste und Programmauswahl während des Trainings ausblenden – im Hoch- und Querformat')}
    <div class="set"><div class="l">Große Anzeige<small>Auch durch Antippen der großen Zahl im Training</small><div class="chips" style="margin-top:8px">${Object.keys(BIG).map(k => `<button class="chip ${cfg.big === k ? 'on' : ''}" data-big="${k}">${BIG[k]}</button>`).join('')}</div></div></div>
    ${sw('keepOn', 'Bildschirm anlassen', 'Während des Trainings')}
    ${sw('vibrate', 'Vibration', 'Bei Start und Ziel')}
    <div class="sec-t">Samsung Health</div>
    ${sw('hc', 'Einheiten teilen', hcInfo())}
    ${cfg.hc ? `<div class="set"><div class="l">Bisherige Einheiten übertragen<small>${sessions.filter(x => !x.hc).length} noch nicht übertragen</small></div><button class="btn" id="sHcAll">Übertragen</button></div>` : ''}
    <div class="sec-t">Daten</div>
    <div class="set"><div class="l">Einheiten exportieren<small>${sessions.length} Einheiten als CSV in Downloads/RuderWerk</small></div><button class="btn" id="sExp">Export</button></div>
    <div class="set"><div class="l">Einheiten importieren<small>RuderWerk-CSV einlesen</small></div><button class="btn" id="sImp">Import</button></div>
    <div class="set"><div class="l">Alle Einheiten löschen</div><button class="btn" id="sWipe" style="color:var(--red);border-color:var(--line2)">Löschen</button></div>
    <div class="sec-t">Updates</div>
    ${sw('autoUpdate', 'Bei jedem Start prüfen', LS.get('updLast', 'Noch nicht geprüft'))}
    <div class="set"><div class="l">Jetzt nach Updates suchen</div><button class="btn" id="sUpd">Prüfen</button></div>
    <div class="sec-t">Über RuderWerk</div>
    <div class="set"><div class="l">Infos & Neuerungen<small>Was RuderWerk kann</small></div><button class="btn" id="sNews">Anzeigen</button></div>
    <div class="set"><div class="l">Datenschutz<small>Alles bleibt auf deinem Handy</small></div><button class="btn" id="sPriv">Lesen</button></div>
    <div class="set"><div class="l">App-Berechtigungen</div><button class="btn" id="sInfo">Öffnen</button></div>
    <div class="foot">RuderWerk ${VER}<br>Unterstützt Rudergeräte mit FTMS-Bluetooth, Concept2 PM5 und Pulsgurte<br>Andere Geräte über den Datenrekorder</div>`;
}
function hcInfo() {
  const st = N && N.hcState ? N.hcState() : 'none';
  if (st === 'none') return 'Über Health Connect – ab Android 14';
  if (st === 'noperm') return cfg.hc ? 'Erlaubnis fehlt – Schalter erneut antippen' : 'Als Rudertraining mit Strecke, kcal und Puls über Health Connect';
  return 'Aktiv – in Samsung Health unter Einstellungen › Health Connect die Synchronisierung einschalten';
}
$('#settings').addEventListener('change', e => {
  if (e.target.dataset.cfgtxt) { cfg[e.target.dataset.cfgtxt] = e.target.value.trim(); saveCfg(); return; }
  const k = e.target.dataset.cfg; if (!k) return;
  cfg[k] = e.target.checked; saveCfg();
  if (k === 'autoConnect' && cfg[k]) autoConnect();
  if (k === 'hc' && cfg[k]) hcEnable();
  if (k === 'voice' && cfg[k] && N && N.speak) say('Ansagen sind an.', true);
  if (k === 'hc' || k === 'remOn') renderSettings();
  if (['remOn', 'reviewOn'].includes(k)) pushReminders();
  renderLive(); renderCtrl();
});
$('#settings').addEventListener('click', e => {
  const or = e.target.closest('[data-or]');
  if (or) { cfg.orient = or.dataset.or; saveCfg(); if (N) N.setOrientation(cfg.orient); renderSettings(); return; }
  const ve = e.target.closest('[data-ve]'); if (ve) { cfg.voiceEvery = ve.dataset.ve; saveCfg(); return renderSettings(); }
  const vw = e.target.closest('[data-vw]'); if (vw) { const k = vw.dataset.vw; cfg.voiceWhat = cfg.voiceWhat.includes(k) ? cfg.voiceWhat.filter(x => x !== k) : cfg.voiceWhat.concat(k); saveCfg(); return renderSettings(); }
  const mv = e.target.closest('[data-mv]'); if (mv) { cfg.metroVol = +mv.dataset.mv; saveCfg(); return renderSettings(); }
  const rd = e.target.closest('[data-rd]'); if (rd) { cfg.remDays ^= 1 << +rd.dataset.rd; saveCfg(); pushReminders(); return renderSettings(); }
  const bg = e.target.closest('[data-big]'); if (bg) { cfg.big = bg.dataset.big; saveCfg(); renderLive(); return renderSettings(); }
  const st = e.target.closest('[data-st]');
  if (st) { const k = st.dataset.st, [d, lo, hi] = STEP[k]; cfg[k] = Math.min(hi, Math.max(lo, cfg[k] + d * +st.dataset.dir)); saveCfg(); if (k === 'remMin' || k === 'weekGoal') pushReminders(); renderSettings(); renderLive(); return; }
  const id = e.target.id;
  if (id === 'sOpenScan') openScan();
  if (id === 'sRec') openRecorder();
  if (id === 'sRevTest') { if (N && N.testReview) { if (!N.notifOk()) N.requestPerms(); N.testReview(); toast('Benachrichtigung gesendet'); } show('stats'); }
  if (id === 'sVoice') { if (!N || !N.speak) return toast('Ansagen nur in der App'); const v = cfg.voice; cfg.voice = true; say('500 Meter. Pace 2 Minuten 5. Schlagzahl 24. Puls 142.', true); cfg.voice = v; }
  if (id === 'sHcAll') hcSyncAll();
  if (id === 'sPerm') N.requestPerms();
  if (id === 'sBt') N.enableBt();
  if (id === 'sExp') exportCsv();
  if (id === 'sImp') { if (N) N.pickImport(); else toast('Nur in der App'); }
  if (id === 'sWipe') confirmBox('Alle Einheiten löschen?', 'Exportiere sie vorher als CSV, falls du sie behalten willst.', 'Alles löschen', () => { sessions = []; saveSessions(); renderSettings(); renderStats(); toast('Alle Einheiten gelöscht'); });
  if (id === 'sUpd') checkUpdate(true);
  if (id === 'sNews') openNews(INTRO.concat(NEWS.filter(n => n.v === VER)), 'RuderWerk ' + VER);
  if (id === 'sPriv') openSheet('Datenschutz', '<div class="ds"><p>RuderWerk speichert alle Trainingsdaten nur lokal auf deinem Handy. Es gibt kein Konto und keine Cloud.</p><h4>Bluetooth</h4><p>Die Erlaubnis „Geräte in der Nähe“ dient nur dazu, dein Rudergerät und deinen Pulsgurt zu finden und zu verbinden. Dein Standort wird nicht erfasst.</p><h4>Internet</h4><p>Die App fragt beim Start bei GitHub nach, ob eine neue Version von RuderWerk verfügbar ist.</p><h4>Datenrekorder & Duelle</h4><p>Nur wenn ein Rudergerät mit unbekanntem Protokoll verbunden ist, werden dessen Rohdaten (Bluetooth-Pakete, Gerätename, Telefonmodell) automatisch hochgeladen – abschaltbar. Für ein Duell werden nur Meter je Sekunde, Dauer und der von dir gewählte Name gespeichert; sehen kann das nur, wer den Code kennt.</p><h4>Feedback</h4><p>Feedback wird nur über den Messenger geteilt, den du selbst auswählst.</p></div>');
  if (id === 'sInfo' && N) N.openAppInfo();
});

/* ---------- Infos beim Öffnen (Vollbild) ---------- */
const ART = {
  boat: '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="46" class="m"/><path d="M26 64Q60 80 94 64"/><g class="float"><path d="M44 36L76 90"/><path class="blade" d="M72 83L83 80L88 90L78 94Z"/></g><path class="m wave" d="M30 86q7-5 14 0t14 0"/><path class="m wave" d="M60 96q7-5 14 0t14 0"/></svg>',
  radar: '<svg viewBox="0 0 120 120"><circle class="m wave" cx="60" cy="60" r="20"/><circle class="m" cx="60" cy="60" r="36"/><circle class="m" cx="60" cy="60" r="52"/><circle class="fa pulse" cx="60" cy="60" r="6"/><circle class="ft" cx="86" cy="38" r="3.5"/><circle class="ft" cx="32" cy="76" r="3"/><path class="a" d="M60 60L96 30"/></svg>',
  live: '<svg viewBox="0 0 120 120"><text x="60" y="58" text-anchor="middle" class="ft" style="font:200 30px Manrope">2:04</text><path class="m" d="M16 72H104"/><path d="M16 92l12-8 10 4 12-10 10 6 12-12 10 4 12-6" class="float"/><path class="a" d="M16 84H104" stroke-dasharray="3 4"/></svg>',
  chart: '<svg viewBox="0 0 120 120"><path class="m" d="M18 98H102"/><path d="M28 98V70M44 98V56M60 98V76M76 98V42"/><path class="a" d="M92 98V30"/><path class="m" d="M20 40q20-14 40-4t40-12"/></svg>',
  trophy: '<svg viewBox="0 0 120 120"><path d="M42 28h36v18a18 18 0 0 1-36 0z"/><path class="m" d="M42 34H30a10 10 0 0 0 12 16M78 34h12a10 10 0 0 1-12 16"/><path d="M60 64v14M46 92h28M50 92l4-14h12l4 14"/><circle class="fa pulse" cx="60" cy="42" r="4"/></svg>',
  watch: '<svg viewBox="0 0 120 120"><rect class="m" x="44" y="14" width="32" height="18" rx="4"/><rect class="m" x="44" y="88" width="32" height="18" rx="4"/><circle cx="60" cy="60" r="28"/><text x="60" y="66" text-anchor="middle" class="ft" style="font:200 17px Manrope">142</text><circle class="fa pulse" cx="60" cy="44" r="3"/></svg>',
  cups: '<svg viewBox="0 0 120 120"><g class="float"><path d="M44 30h32v16a16 16 0 0 1-32 0z"/><path class="m" d="M44 35H34a9 9 0 0 0 10 14M76 35h10a9 9 0 0 1-10 14"/><path d="M60 62v12M48 88h24M52 88l3-14h10l3 14"/></g><circle class="fa pulse" cx="60" cy="42" r="4"/><path class="m" d="M18 104q10-6 20 0t20 0t20 0t20 0"/></svg>',
  int: '<svg viewBox="0 0 120 120"><path class="m" d="M14 96H106"/><path d="M20 96V60h14v36M44 96V60h14v36M68 96V60h14v36"/><path class="a" d="M92 96V60h14v36"/><path class="m" d="M34 78h10M58 78h10M82 78h10" stroke-dasharray="2 3"/><circle class="fa pulse" cx="99" cy="44" r="4"/></svg>',
  voice: '<svg viewBox="0 0 120 120"><path d="M30 50h14l18-14v48L44 70H30z"/><path class="a wave" d="M74 48a16 16 0 0 1 0 24"/><path class="m" d="M84 38a30 30 0 0 1 0 44"/></svg>',
  turn: '<svg viewBox="0 0 120 120"><rect class="m" x="40" y="18" width="40" height="66" rx="7"/><g class="float"><rect x="22" y="46" width="76" height="44" rx="7"/><path class="a" d="M34 76q14-6 26 0t26 0"/></g><path class="m" d="M92 30a26 26 0 0 1 4 18l-5-4"/></svg>',
  nav: '<svg viewBox="0 0 120 120"><rect class="m" x="26" y="14" width="68" height="92" rx="10"/><path class="m" d="M26 88H94"/><circle class="ft" cx="40" cy="97" r="2"/><circle class="fm" cx="53" cy="97" r="2"/><circle class="fm" cx="67" cy="97" r="2"/><circle class="fa pulse" cx="80" cy="97" r="2.4"/><path d="M38 34h44M38 46h30M38 58h38"/></svg>'
};
const INTRO = [
  {art: 'boat', t: 'Willkommen bei RuderWerk', p: 'Verbinde dein Rudergerät per Bluetooth, sieh alle Werte live und lass jede Einheit auswerten – Pace, Schlagzahl, Watt, Puls, Splits und Bestzeiten.'},
  {art: 'radar', t: 'Gerät suchen', p: 'Oben rechts startest du die Suche. RuderWerk erkennt Rudergeräte mit FTMS-Bluetooth, den Concept2 PM5 und Pulsgurte. Das letzte Gerät verbindet sich beim nächsten Öffnen von selbst.'},
  {art: 'live', t: 'Live rudern', p: 'Große Pace-Anzeige, Zeit, Meter, Schlagzahl, Watt und Puls. Wähle Frei, eine Distanz oder eine Zeit. Losrudern startet das Training, Stehenbleiben pausiert es. Die Zielpace zeigt, ob du vorn oder hinten liegst.'},
  {art: 'chart', t: 'Auswertung', p: 'Woche, Monat, Jahr: Meter, Zeit, Ø Pace, Wochenziel und Trend. Jede Einheit mit Kurven, Splits und Pulszonen.'},
  {art: 'cups', t: 'Spiele, Pokale & Pläne', p: 'Ruder gegen dein Geisterboot, gewinne Regatten, halte die Pace oder jag Watt. Sammle Pokale, steig im Level auf, ruder virtuell den Rhein hinunter – von Konstanz bis zur Nordsee – und teile deine Erfolge als Bild. Trainingspläne sagen dir, was als Nächstes dran ist.'},
  {art: 'trophy', t: 'Bestzeiten', p: 'RuderWerk findet in jeder Einheit deine schnellsten 500 m, 1.000 m, 2.000 m, 5.000 m und 10.000 m – auch mitten im Training.'},
  {art: 'nav', t: 'Feedback & Updates', p: 'Unten findest du Feedback und Einstellungen. Neue Versionen werden bei jedem Start gesucht und direkt in der App installiert. Ohne Gerät? Probier das Demo-Rudergerät in der Suche.'}
];
const NEWS = [
  {v: '1.6', art: 'cups', t: 'Leuchtende Erfolge', p: 'Der Reiter „Erfolge“ in der unteren Leiste hat jetzt einen weißen Lichtschein, damit du Pokale, Level und die Rhein-Reise schneller findest.'},
  {v: '1.5', art: 'cups', t: 'Erfolge teilen', p: 'Teile einen Pokal oder dein Level als Bild – mit deinen Werten auf einem von sechs Hintergründen: Morgensee, Rhein, Abendrot, Nacht, Regatta oder Gold. Als Beitrag im Format 4:5 oder als Story in 9:16, direkt teilen oder als Bild speichern.'},
  {v: '1.4', art: 'radar', t: 'Rekorder für Geräte mit dunklem Display', p: 'Schaltet dein Rudergerät beim Verbinden sein Display ab, wartet es auf Befehle der App. RuderWerk lädt jetzt sofort den kompletten Geräte-Aufbau hoch und liest alle Werte einmal aus. Phasen lassen sich mit einem Tipp markieren.'},
  {v: '1.3', art: 'radar', t: 'Automatischer Datenrekorder', p: 'Rudergeräte ohne FTMS: Die Rohdaten werden jetzt automatisch hochgeladen, niemand muss etwas teilen. Wer rudert, kann optional eintragen, was das Display zeigt.'},
  {v: '1.3', art: 'cups', t: 'Duelle mit Freunden', p: 'Schick eine Einheit als Duell-Code. Deine Freunde rudern in RuderWerk gegen dein Boot, und die Bestenliste zeigt, wer vorn liegt.'},
  {v: '1.3', art: 'watch', t: 'RuderWerk Uhr', p: 'Die neue App für die Galaxy Watch schickt den Puls ans Handy und zeigt Pace, Zeit, Meter und Hinweise am Handgelenk. Bei Intervallen vibriert sie.'},
  {v: '1.3', art: 'chart', t: 'Ziele, Rückblick & Erinnerungen', p: 'Ringe für Wochen-, Kalorien- und Monatsziel, ein Wochenrückblick sonntags um 19 Uhr, Erinnerungen an deinen Trainingstagen und ein Takt-Klick für die richtige Schlagzahl.'},
  {v: '1.2', art: 'int', t: 'Intervalle', p: '8 × 500 m, 4 × 1.000 m, Pyramide, Tabata und dein eigenes Intervall. Pausen laufen automatisch, jede Wiederholung wird einzeln ausgewertet.'},
  {v: '1.2', art: 'cups', t: 'Spiele & Pokale', p: 'Geisterboot gegen deine Bestzeit, Regatta gegen Neckar, Rhein und Donau, Pace halten und Watt-Jagd. Dazu 43 Pokale, Level, Serien und die Rhein-Reise im neuen Bereich „Erfolge“.'},
  {v: '1.2', art: 'voice', t: 'Sprachansagen', p: 'Alle 500 m oder jede Minute sagt RuderWerk Pace, Schlagzahl oder Puls an. Dazu Countdown in den Pausen, „Noch 100 Meter“ und dein Ergebnis.'},
  {v: '1.2', art: 'chart', t: 'Trainingspläne & Samsung Health', p: 'Vier Pläne von Einsteiger bis 2.000 m schneller. Einheiten landen auf Wunsch über Health Connect in Samsung Health. Für Geräte ohne FTMS gibt es den Datenrekorder.'},
  {v: '1.1', art: 'turn', t: 'Querformat', p: 'Dreh das Handy: Im Querformat steht die Pace groß links, alle Werte und die Kurve rechts. Während des Trainings blendet sich die untere Leiste aus. In den Einstellungen wählst du Automatisch, Hochformat oder Querformat.'},
  {v: '1.0', art: 'boat', t: 'Erste Version', p: 'Bluetooth-Suche, Live-Training mit Zielpace, automatischer Start und Pause, Auswertung mit Bestzeiten, Splits und Pulszonen, CSV-Export und -Import.'}
];
const vNum = v => String(v || '0').split('.').reduce((a, x, i) => a + (+x || 0) / Math.pow(100, i), 0);
let newsIdx = 0, newsList = [], newsDone = null;
function maybeShowNews(done) {
  const seen = LS.get('newsSeen', null);
  LS.set('newsSeen', VER);
  if (!seen) return openNews(INTRO, 'Willkommen · Version ' + VER, done);
  const list = NEWS.filter(n => vNum(n.v) > vNum(seen) && vNum(n.v) <= vNum(VER));
  if (list.length) return openNews(list.map(n => Object.assign({}, n, {t: 'Neu: ' + n.t})), 'Neu seit Version ' + seen, done);
  done && done();
}
function openNews(list, kicker, done) {
  newsList = list; newsIdx = 0; newsDone = done || null;
  $('#newsKicker').textContent = kicker || 'Neuigkeiten';
  $('#newsTrack').innerHTML = list.map(n => `<div class="slide"><div class="art">${ART[n.art] || ''}</div><div class="txt"><div class="tag">${n.v ? 'Version ' + n.v : 'RuderWerk'}</div><h3>${n.t}</h3><p>${n.p}</p></div></div>`).join('');
  $('#newsDots').innerHTML = list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('');
  $('#news').hidden = false; $('#newsTrack').scrollLeft = 0; newsMark(0);
}
function newsMark(i) {
  newsIdx = i;
  $$('#newsDots i').forEach((d, k) => d.classList.toggle('on', k === i));
  $$('#newsTrack .slide').forEach((d, k) => d.classList.toggle('vis', k === i));
  $('#newsNext').textContent = i === newsList.length - 1 ? 'Los geht’s' : 'Weiter';
}
function closeNews() { $('#news').hidden = true; if (newsDone) { const f = newsDone; newsDone = null; f(); } }
$('#newsTrack').addEventListener('scroll', e => { const t = e.target, i = Math.round(t.scrollLeft / t.clientWidth); if (i !== newsIdx) newsMark(i); });
$('#newsNext').addEventListener('click', () => {
  if (newsIdx >= newsList.length - 1) return closeNews();
  const t = $('#newsTrack'); t.scrollTo({left: (newsIdx + 1) * t.clientWidth, behavior: 'smooth'}); newsMark(newsIdx + 1);
});
$('#newsClose').addEventListener('click', closeNews);

/* ---------- Feedback ---------- */
const FB = {
  type: ['Lob', 'Fehler', 'Idee / Wunsch', 'Design', 'Frage', 'Sonstiges'],
  area: ['Gerätesuche', 'Verbindung', 'Datenrekorder', 'Duelle', 'Uhr', 'Takt-Klick', 'Ziele', 'Erinnerungen', 'Wochenrückblick', 'Live-Werte', 'Training', 'Intervalle', 'Spiele', 'Pokale/Level', 'Erfolge teilen', 'Rhein-Reise', 'Trainingspläne', 'Sprachansagen', 'Samsung Health', 'Auswertung', 'Bestzeiten', 'Puls', 'Export/Import', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Ansage zu leise/laut', 'Samsung Health zeigt nichts', 'Mehr Spiele', 'Gerät wird nicht gefunden', 'Verbindung bricht ab', 'Werte stimmen nicht', 'Meter fehlen', 'Puls fehlt', 'Auto-Start/Pause klappt nicht', 'Mehr Trainingsprogramme', 'Intervalle gewünscht', 'Update klappt nicht', 'Gefällt mir sehr']
};
const fbSel = {type: 'Lob', area: new Set(), quick: new Set(), rate: 0};
function fbRender() {
  $('#fbType').innerHTML = FB.type.map(t => `<button class="chip ${fbSel.type === t ? 'on' : ''}" data-fbt="${t}">${t}</button>`).join('');
  $('#fbArea').innerHTML = FB.area.map(t => `<button class="chip ${fbSel.area.has(t) ? 'on' : ''}" data-fba="${t}">${t}</button>`).join('');
  $('#fbQuick').innerHTML = FB.quick.map(t => `<button class="chip ${fbSel.quick.has(t) ? 'on' : ''}" data-fbq="${t}">${t}</button>`).join('');
  const words = ['', 'geht so', 'okay', 'gut', 'sehr gut', 'großartig'];
  $('#fbRate').innerHTML = [1, 2, 3, 4, 5].map(i => `<button class="${i <= fbSel.rate ? 'on' : ''}" data-fbr="${i}" aria-label="${i} von 5"></button>`).join('') + `<span>${fbSel.rate ? fbSel.rate + ' / 5 · ' + words[fbSel.rate] : 'antippen'}</span>`;
}
const devInfo = () => { try { return N ? N.deviceInfo() : navigator.userAgent; } catch (e) { return ''; } };
function openFeedback() { fbRender(); $('#fbDevInfo').textContent = 'RuderWerk ' + VER + ' · ' + devInfo(); $('#fb').hidden = false; }
function closeFeedback() { $('#fb').hidden = true; }
function fbCompose() {
  const L = ['RuderWerk ' + VER + ' – Feedback', '', 'Art: ' + fbSel.type];
  if (fbSel.area.size) L.push('Bereich: ' + [...fbSel.area].join(', '));
  if (fbSel.rate) L.push('Bewertung: ' + '●'.repeat(fbSel.rate) + '○'.repeat(5 - fbSel.rate) + ' (' + fbSel.rate + '/5)');
  if (fbSel.quick.size) L.push('', ...[...fbSel.quick].map(q => '• ' + q));
  const txt = $('#fbText').value.trim(); if (txt) L.push('', txt);
  if ($('#fbDev').checked) L.push('', '—', 'App: RuderWerk ' + VER, 'Gerät: ' + devInfo(),
    'Rudergerät: ' + (conn.rower.n || cfg.lastRower && cfg.lastRower.n || '–') + ' (' + (conn.rower.p || conn.rower.s) + ') · ' + sessions.length + ' Einheiten');
  return L.join('\n');
}
$('#fb').addEventListener('click', e => {
  if (e.target.id === 'fb') return closeFeedback();
  const b = e.target.closest('[data-fbt],[data-fba],[data-fbq],[data-fbr]'); if (!b) return;
  if (b.dataset.fbt) fbSel.type = b.dataset.fbt;
  const tog = (set, v) => set.has(v) ? set.delete(v) : set.add(v);
  if (b.dataset.fba) tog(fbSel.area, b.dataset.fba);
  if (b.dataset.fbq) tog(fbSel.quick, b.dataset.fbq);
  if (b.dataset.fbr) fbSel.rate = +b.dataset.fbr === fbSel.rate ? 0 : +b.dataset.fbr;
  fbRender();
});
$('#fbClose').addEventListener('click', closeFeedback);
$('#fbSend').addEventListener('click', () => {
  const text = fbCompose();
  if (N) N.share('RuderWerk ' + VER + ' – Feedback', text);
  else { try { navigator.clipboard.writeText(text); toast('In die Zwischenablage kopiert'); } catch (e) {} }
  closeFeedback(); $('#fbText').value = ''; fbSel.area.clear(); fbSel.quick.clear(); fbSel.rate = 0;
});

/* ---------- Selbst-Update über GitHub-Releases ---------- */
let updInfo = null, sessionSkip = '';
async function checkUpdate(manual) {
  if (!manual && (!cfg.autoUpdate || !N)) return;
  if (!$('#upd').hidden) return;
  try {
    const r = await (await fetch('https://api.github.com/repos/' + UPD_REPO + '/releases/latest?t=' + Date.now())).json();
    const tag = String(r.tag_name || '').replace(/^v/i, '');
    const asset = (r.assets || []).find(a => /^ruderwerk-\d.*\.apk$/.test(a.name)) || (r.assets || []).find(a => /\.apk$/.test(a.name) && !/uhr/.test(a.name));
    LS.set('updLast', 'Zuletzt geprüft: ' + new Date().toLocaleString('de-DE', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) + ' · neueste Version ' + (tag || '–'));
    if (view === 'set') renderSettings();
    if (!tag || !asset || vNum(tag) <= vNum(VER)) { if (manual) toast('RuderWerk ist aktuell'); return; }
    if (!manual && sessionSkip === tag) return;
    updInfo = {tag, url: asset.browser_download_url, size: asset.size, notes: r.body || '', date: r.published_at};
    openUpd();
  } catch (e) { if (manual) toast('Update-Suche fehlgeschlagen'); }
}
function openUpd() {
  const u = updInfo; if (!u) return;
  $('#updTitle').textContent = 'Update auf ' + u.tag + ' verfügbar';
  $('#updSub').textContent = 'Installiert: ' + VER + (u.size ? ' · ' + (u.size / 1048576).toFixed(2).replace('.', ',') + ' MB' : '') + (u.date ? ' · ' + new Date(u.date).toLocaleDateString('de-DE') : '');
  $('#updNotes').textContent = u.notes.replace(/[#*`]/g, '').trim() || 'Neue Version von RuderWerk.';
  $('#updBar').hidden = true; $('#updState').textContent = ''; $('#updGo').disabled = false; $('#updGo').textContent = 'Jetzt installieren';
  $('#updRelaunch').hidden = !N || N.canOverlay();
  $('#upd').hidden = false;
}
function closeUpd() { $('#upd').hidden = true; if (updInfo) sessionSkip = updInfo.tag; }
$('#updClose').addEventListener('click', closeUpd);
$('#relaunchAllow').addEventListener('click', () => N && N.allowOverlay());
$('#updGo').addEventListener('click', () => {
  if (!updInfo) return;
  if (!N) return window.open(updInfo.url);
  if (run.st !== 'idle') return toast('Erst das Training beenden');
  if (!N.canInstall()) {
    LS.set('pendingUpd', Object.assign({at: Date.now()}, updInfo));
    $('#updState').textContent = 'Erlaube RuderWerk einmalig „Unbekannte Apps installieren“. Danach geht es automatisch weiter.';
    return N.allowInstall();
  }
  $('#updGo').disabled = true; $('#updGo').textContent = 'Lade herunter …';
  $('#updBar').hidden = false; $('#updFill').style.width = '0';
  N.installUpdate(updInfo.url);
});
window.onUpdProgress = pc => {
  if (pc > 100) { $('#updFill').style.width = '100%'; $('#updGo').textContent = 'Installation läuft …'; $('#updState').textContent = 'Android fragt gleich nach der Bestätigung. Danach öffnet sich RuderWerk wieder.'; return; }
  $('#updFill').style.width = pc + '%'; $('#updState').textContent = pc + ' %';
};
window.onUpdError = m => { $('#updGo').disabled = false; $('#updGo').textContent = 'Erneut versuchen'; $('#updState').textContent = 'Fehler: ' + m; };
function resumePendingUpdate() {
  const p = LS.get('pendingUpd', null); if (!p) return false;
  LS.set('pendingUpd', null);
  if (Date.now() - p.at > 10 * 60000 || !N || !N.canInstall() || vNum(p.tag) <= vNum(VER)) return false;
  updInfo = p; openUpd(); setTimeout(() => $('#updGo').click(), 400); return true;
}

/* ---------- Navigation ---------- */
let view = 'row';
function show(v) {
  if (v === 'fb') return openFeedback();
  view = v;
  $$('.view').forEach(e => e.classList.toggle('active', e.id === 'v-' + v));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  if (v === 'stats') renderStats();
  if (v === 'set') renderSettings();
  if (v === 'goals') renderGoals();
}
$('#nav').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) show(b.dataset.v); });

window.onBack = () => {
  if (!$('#news').hidden) { closeNews(); return true; }
  for (const id of ['#upd', '#sheet', '#fb', '#scan']) if (!$(id).hidden) { id === '#upd' ? closeUpd() : id === '#sheet' ? closeSheet() : id === '#fb' ? closeFeedback() : closeScan(); return true; }
  if (!$('#detail').hidden) { closeDetail(); return true; }
  if (view !== 'row') { show('row'); return true; }
  return false;
};
window.onResume = () => {
  if (resumePendingUpdate()) return;
  if (view === 'set') renderSettings();
  if (conn.rower.s === 'off' && !demo) autoConnect();
};

/* ---------- Start ---------- */
if (N && N.setOrientation) N.setOrientation(cfg.orient);
pushReminders();
loadSessions(); renderModes(); renderConn(); renderCtrl(); renderLive();
setTimeout(() => {
  $('#splash').classList.add('out'); setTimeout(() => $('#splash').remove(), 500);
  if (N) N.updatedTo(); // Neuerungen zeigt maybeShowNews anhand der gesehenen Version
  maybeShowNews(() => {
    // Alle Abfragen gesammelt nach den Infos: Bluetooth (Geräte in der Nähe) + Benachrichtigungen
    if (N && (!N.permsOk() || !N.notifOk())) N.requestPerms();
    else if (N && N.btState() === 'off') N.enableBt();
    autoConnect();
    if (!resumePendingUpdate()) checkUpdate(false);
  });
}, 2900);
