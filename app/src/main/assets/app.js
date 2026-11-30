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
  targetPace: 135, weekGoal: 20000, maxHr: 185, autoUpdate: true, lastRower: null, lastHr: null, mode: 'free', orient: 'auto', focus: true
}, LS.get('cfg', {}));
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

/* ---------- Training ---------- */
const MODES = [
  {id: 'free', l: 'Frei'}, {id: 'd500', l: '500 m', d: 500}, {id: 'd1000', l: '1.000 m', d: 1000}, {id: 'd2000', l: '2.000 m', d: 2000},
  {id: 'd5000', l: '5.000 m', d: 5000}, {id: 't10', l: '10 min', t: 600}, {id: 't20', l: '20 min', t: 1200}, {id: 't30', l: '30 min', t: 1800}
];
const modeOf = id => MODES.find(m => m.id === id) || MODES[0];
// run.st: idle | run | pause
let run = {st: 'idle'};
let prev = null; // letzte Rohwerte für Zuwächse
let autoBlock = false, idleStill = 0; // nach Trainingsende erst neu automatisch starten, wenn kurz Ruhe war

function newRun() {
  run = {st: 'idle', t: 0, d: 0, strokes: 0, kcal: 0, kcalDev: null, samples: [], tAcc: 0, startAt: 0, lastTick: 0, still: 0, auto: false, mode: cfg.mode, hrs: [], pows: [], spms: []};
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
  if (run.st === 'idle') { newRun(); run.startAt = Date.now(); }
  run.st = 'run'; run.auto = false; run.lastTick = performance.now(); run.still = 0;
  if (cfg.keepOn && N) N.keepScreen(true);
  if (cfg.vibrate && N) N.vibrate(60);
  if (auto) toast('Training automatisch gestartet');
  renderCtrl();
}
function pauseRun(auto) { if (run.st !== 'run') return; run.st = 'pause'; run.auto = !!auto; renderCtrl(); }
function resumeRun() { if (run.st !== 'pause') return; run.st = 'run'; run.auto = false; run.lastTick = performance.now(); run.still = 0; renderCtrl(); }

function finishRun() {
  if (run.st === 'idle') return;
  const r = run; r.st = 'idle'; autoBlock = true; idleStill = 0;
  if (N) N.keepScreen(false);
  renderCtrl();
  if (r.t < 20 && r.d < 50) { newRun(); toast('Zu kurz – nicht gespeichert'); renderLive(); return; }
  const s = buildSession(r);
  sessions.unshift(s); saveSessions();
  newRun(); renderLive();
  if (cfg.vibrate && N) N.vibrate(220);
  openDetail(s.id, true);
}

function buildSession(r) {
  const S = r.samples;
  const pows = S.map(x => x[3]).filter(x => x > 0), hrs = S.map(x => x[5]).filter(x => x > 0), spms = S.map(x => x[2]).filter(x => x > 0);
  const pace = r.d > 0 ? r.t / (r.d / 500) : 0;
  const kcal = r.kcalDev != null && r.kcalDev > 0 ? r.kcalDev : r.kcal;
  return {
    id: 's' + r.startAt, start: r.startAt, mode: r.mode, dev: conn.rower.n || (demo ? 'Demo' : ''),
    dur: Math.round(r.t), dist: Math.round(r.d), strokes: r.strokes,
    spm: spms.length ? +avg(spms).toFixed(1) : (r.t ? +(r.strokes / (r.t / 60)).toFixed(1) : 0),
    pace: +pace.toFixed(1), pw: Math.round(avg(pows)), pwMax: Math.round(Math.max(0, ...pows)),
    kcal: Math.round(kcal), hr: Math.round(avg(hrs)), hrMax: Math.max(0, ...hrs), note: '', s: S
  };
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
    }
    if (cfg.autoPause && run.still > 7 && conn.rower.s === 'on') pauseRun(true);
    const m = modeOf(run.mode);
    if ((m.d && run.d >= m.d) || (m.t && run.t >= m.t)) finishRun();
  }
  renderLive();
}, 250);

const curPace = () => live.pace > 0 ? live.pace : (live.power > 0 ? paceFromPow(live.power) : 0);
const curPow = () => live.power > 0 ? live.power : (live.pace > 0 ? powFromPace(live.pace) : 0);
const curHr = () => live.hrBelt || live.hr || 0;

function renderLive() {
  const m = modeOf(run.mode);
  $('#mPace').textContent = fmtP(curPace()).replace(/,\d$/, '');
  $('#mTime').textContent = fmtT(m.t && run.st !== 'idle' ? m.t - run.t : run.t);
  $('#mTime').nextElementSibling.textContent = m.t && run.st !== 'idle' ? 'Restzeit' : 'Zeit';
  $('#mDist').textContent = fmtM(m.d && run.st !== 'idle' ? Math.max(0, m.d - run.d) : run.d);
  $('#mDist').nextElementSibling.textContent = m.d && run.st !== 'idle' ? 'Rest-Meter' : 'Meter';
  $('#mSpm').textContent = live.spm ? Math.round(live.spm) : '–';
  const pw = curPow(); $('#mPow').textContent = pw ? Math.round(pw) : '–';
  const hr = curHr(); $('#mHr').textContent = hr || '–';
  $('#mHr').parentElement.classList.toggle('hz', hr > 0 && hr >= cfg.maxHr * .9);
  $('#mKcal').textContent = Math.round(run.kcalDev != null && run.kcalDev > 0 ? run.kcalDev : run.kcal);
  $('#mStr').textContent = run.strokes;
  $('#mAvg').textContent = run.d > 5 ? fmtPs(run.t / (run.d / 500)) : '–:––';
  // Zielpace-Boot
  if (cfg.ghost && run.st !== 'idle' && run.t > 3) {
    const g = run.t * 500 / cfg.targetPace, diff = Math.round(run.d - g);
    $('#ghost').innerHTML = `Ziel ${fmtPs(cfg.targetPace)}: <b class="${diff >= 0 ? 'ahead' : 'behind'}">${diff >= 0 ? '+' : '−'}${Math.abs(diff)} m</b>`;
  } else $('#ghost').textContent = cfg.ghost ? 'Zielpace ' + fmtPs(cfg.targetPace) : '';
  // Fortschritt
  const gb = $('#goalBox'); gb.hidden = !(m.d || m.t);
  if (m.d || m.t) {
    const pc = Math.min(1, m.d ? run.d / m.d : run.t / m.t);
    $('#goalFill').style.width = (pc * 100) + '%';
    $('#goalTxt').textContent = m.l + ' · ' + Math.round(pc * 100) + ' %' + (run.st !== 'idle' && run.d > 20 && m.d ? ' · Prognose ' + fmtT(run.t / run.d * m.d) : run.st !== 'idle' && m.t && run.t > 20 ? ' · Prognose ' + fmtKm(run.d / run.t * m.t) : '');
  }
  renderSpark();
  if (view === 'row') renderRowState();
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
  if (run.st === 'run') t = 'Training läuft' + (cfg.autoPause ? ' · Auto-Pause an' : '');
  else if (run.st === 'pause') t = run.auto ? 'Auto-Pause – einfach weiterrudern' : 'Pausiert';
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
  $('#modes').innerHTML = MODES.map(m => `<button class="chip ${cfg.mode === m.id ? 'on' : ''}" data-m="${m.id}">${m.l}</button>`).join('');
}
$('#modes').addEventListener('click', e => {
  const b = e.target.closest('[data-m]'); if (!b || run.st !== 'idle') return;
  cfg.mode = b.dataset.m; saveCfg(); run.mode = cfg.mode; renderModes(); renderLive();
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
  ftms: {l: 'Fitnessgerät (FTMS)', fit: 1, role: 'rower'}, hr: {l: 'Pulsgurt', fit: 1, role: 'hr'}, other: {l: 'Bluetooth-Gerät', fit: 0, role: 'rower'}
};
const ROWISH = /row|ruder|rudern|pm5|concept|c2|ftms|kingsmith|merach|xterra|skandika|hydrow|waterrower|sportstech|capital|kettler|first ?degree|domyos|aviron|ergatta|yosuda|echelon|renpho|snode/i;
const ICON = {
  rower: '<svg viewBox="0 0 24 24"><path d="M4 13q8 3.5 16 0M8 5l8 14"/></svg>',
  hr: '<svg viewBox="0 0 24 24"><path d="M12 19s-7-4.4-7-9.3A3.7 3.7 0 0 1 12 7a3.7 3.7 0 0 1 7 2.7C19 14.6 12 19 12 19z"/></svg>',
  other: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg>'
};
window.onScan = o => {
  const k = o.k === 'other' && ROWISH.test(o.n) ? 'rower' : o.k;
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
  $('#found').innerHTML = list.length ? list.map(d => `<button class="dev ${KIND[d.k].fit ? 'fit' : ''}" data-dev="${esc(d.a)}"><span class="ic">${ICON[d.k === 'hr' ? 'hr' : KIND[d.k].fit ? 'rower' : 'other']}</span><span class="l"><div class="n">${esc(d.n || 'Unbenanntes Gerät')}</div><div class="p">${KIND[d.k].l} · ${d.r} dBm</div></span>${sig(d.r)}</button>`).join('')
    : `<div class="empty">${scanOn ? 'Noch nichts gefunden …' : 'Starte die Suche, um Geräte in der Nähe zu finden.'}${hidden && scanFilter === 'fit' ? '<br><small>' + hidden + ' weitere Geräte unter „Alle Geräte“.</small>' : ''}</div>`;
}
function renderLinked() {
  if ($('#scan').hidden) return;
  const row = (role, c) => {
    const st = {on: 'Verbunden', connecting: 'Verbinde …', discover: 'Verbinde …', reconnect: 'Verbinde erneut …'}[c.s];
    if (!st) return '';
    const proto = {ftms: 'FTMS', c2: 'Concept2 PM5', hr: 'Pulsgurt', demo: 'Demo'}[c.p] || '';
    return `<div class="dev fit"><span class="ic">${ICON[role === 'hr' ? 'hr' : 'rower']}</span><span class="l"><div class="n">${esc(c.n || (role === 'hr' ? 'Pulsgurt' : 'Rudergerät'))}</div><div class="p">${st}${proto ? ' · ' + proto : ''}${role === 'rower' && live.bat != null ? ' · Akku ' + live.bat + ' %' : ''}</div></span><button class="btn" data-unlink="${role}">Trennen</button></div>`;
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
window.onPerm = () => { if (!$('#scan').hidden && !scanOn && btOk(false)) N.startScan(); autoConnect(); };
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
  renderWeek(); renderTrend(); renderBests(); renderSessList();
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
  $('#sessList').innerHTML = sessions.slice(0, 200).map(s => { const d = new Date(s.start); return `<button class="ses" data-open="${s.id}"><span class="d"><b>${d.getDate()}</b><small>${MON[d.getMonth()]}</small></span><span class="l"><div class="n">${fmtKm(s.dist)} · ${fmtT(s.dur)}${isPB(s) ? '<span class="pb">BESTZEIT</span>' : ''}</div><div class="p">${DOW[d.getDay()]} ${dTime(s.start)} · ${fmtPs(s.pace)} /500 m · ${Math.round(s.spm) || '–'} s/min${s.pw ? ' · ' + s.pw + ' W' : ''}${s.hr ? ' · ♥ ' + s.hr : ''}</div></span><span class="chev">›</span></button>`; }).join('');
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
  const S = s.s || [], m = modeOf(s.mode);
  const dps = s.strokes ? s.dist / s.strokes : 0;
  let h = `<div class="det-h">${fmtKm(s.dist)} in ${fmtT(s.dur)}</div><div class="det-s">${dDate(s.start)} · ${dTime(s.start)}${m.id !== 'free' ? ' · ' + m.l : ''}${s.dev ? ' · ' + esc(s.dev) : ''}</div>
    <div class="kpi"><div class="big">${fmtP(s.pace)}<small>Ø Pace /500 m</small></div>
    <div>${Math.round(s.spm) || '–'}<small>Ø Schläge/min</small></div><div>${fmtM(s.strokes)}<small>Züge</small></div><div>${dps ? dps.toFixed(1).replace('.', ',') + ' m' : '–'}<small>Meter je Zug</small></div>
    <div>${s.pw || '–'}<small>Ø Watt</small></div><div>${s.pwMax || '–'}<small>Max. Watt</small></div><div>${s.kcal || '–'}<small>kcal</small></div>
    ${s.hr ? `<div>${s.hr}<small>Ø Puls</small></div><div>${s.hrMax}<small>Max. Puls</small></div><div>${Math.round(s.hr / cfg.maxHr * 100)} %<small>Ø der Max-HF</small></div>` : ''}</div>`;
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
  h += `<button class="btn wide" id="detShare">Ergebnis teilen</button><button class="btn wide" id="detCsv">Messwerte als CSV speichern</button><button class="btn wide ghostb" id="detDel" style="color:var(--red);border-color:var(--line2)">Einheit löschen</button>`;
  $('#detBody').innerHTML = h; $('#detBody').scrollTop = 0;
  $('#detail').hidden = false;
  $('#detNote').addEventListener('change', e => { s.note = e.target.value.trim(); saveSessions(); });
  $('#detShare').addEventListener('click', () => shareSession(s));
  $('#detCsv').addEventListener('click', () => sampleCsv(s));
  $('#detDel').addEventListener('click', () => confirmBox('Einheit löschen?', 'Das lässt sich nicht rückgängig machen.', 'Löschen', () => { sessions = sessions.filter(x => x.id !== s.id); saveSessions(); closeDetail(); renderStats(); toast('Gelöscht'); }));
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

/* ---------- CSV ---------- */
const CSV_HEAD = 'Datum;Uhrzeit;Dauer_s;Meter;Pace_500m_s;Schlagzahl;Zuege;Watt_Schnitt;Watt_Max;kcal;Puls_Schnitt;Puls_Max;Modus;Geraet;Notiz';
const num = v => String(v == null ? '' : v).replace('.', ',');
function exportCsv() {
  if (!sessions.length) return toast('Noch keine Einheiten');
  const rows = sessions.map(s => { const d = new Date(s.start); return [d.toLocaleDateString('de-DE'), dTime(s.start), s.dur, s.dist, num(s.pace), num(s.spm), s.strokes, s.pw, s.pwMax, s.kcal, s.hr, s.hrMax, s.mode, '"' + (s.dev || '').replace(/"/g, '') + '"', '"' + (s.note || '').replace(/"/g, "'") + '"'].join(';'); });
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
const STEP = {targetPace: [1, 80, 300], weekGoal: [2500, 2500, 200000], maxHr: [1, 120, 220]};
function renderSettings() {
  const perm = !N || N.permsOk(), bt = N ? N.btState() : 'ok';
  $('#settings').innerHTML = `
    <div class="sec-t">Gerät</div>
    <div class="set"><div class="l">Rudergerät<small>${conn.rower.s === 'on' ? 'Verbunden: ' + esc(conn.rower.n) : cfg.lastRower ? 'Zuletzt: ' + esc(cfg.lastRower.n || cfg.lastRower.a) : 'Noch keins verbunden'}</small></div><button class="btn" id="sOpenScan">Suchen</button></div>
    ${!perm ? `<div class="set"><div class="l">Bluetooth-Erlaubnis fehlt<small>„Geräte in der Nähe“ wird für die Suche gebraucht.</small></div><button class="btn" id="sPerm">Erlauben</button></div>` : bt === 'off' ? `<div class="set"><div class="l">Bluetooth ist aus</div><button class="btn" id="sBt">Einschalten</button></div>` : ''}
    ${sw('autoConnect', 'Automatisch verbinden', 'Beim Öffnen mit dem zuletzt genutzten Rudergerät und Pulsgurt')}
    <div class="sec-t">Training</div>
    ${sw('autoStart', 'Automatisch starten', 'Training beginnt mit dem ersten Zug')}
    ${sw('autoPause', 'Auto-Pause', 'Pausiert nach 7 Sekunden ohne Zug, weiter beim nächsten Zug')}
    ${sw('ghost', 'Zielpace anzeigen', 'Zeigt, wie viele Meter du vor oder hinter deiner Zielpace liegst')}
    ${stepper('targetPace', 'Zielpace', 'je 500 m', fmtPs(cfg.targetPace))}
    ${stepper('weekGoal', 'Wochenziel', 'Meter pro Woche', fmtKm(cfg.weekGoal))}
    ${stepper('maxHr', 'Maximaler Puls', 'für die Pulszonen', cfg.maxHr)}
    <div class="sec-t">Anzeige</div>
    <div class="set"><div class="l">Ausrichtung<small>Automatisch folgt der Drehsperre deines Handys</small></div></div>
    <div class="chips" style="margin:0 0 12px">${[['auto', 'Automatisch'], ['portrait', 'Hochformat'], ['landscape', 'Querformat']].map(([k, l]) => `<button class="chip ${cfg.orient === k ? 'on' : ''}" data-or="${k}">${l}</button>`).join('')}</div>
    ${sw('focus', 'Fokus im Querformat', 'Untere Leiste während des Trainings ausblenden')}
    ${sw('keepOn', 'Bildschirm anlassen', 'Während des Trainings')}
    ${sw('vibrate', 'Vibration', 'Bei Start und Ziel')}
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
    <div class="foot">RuderWerk ${VER}<br>Unterstützt Rudergeräte mit FTMS-Bluetooth, Concept2 PM5 und Pulsgurte</div>`;
}
$('#settings').addEventListener('change', e => {
  const k = e.target.dataset.cfg; if (!k) return;
  cfg[k] = e.target.checked; saveCfg();
  if (k === 'autoConnect' && cfg[k]) autoConnect();
  renderLive(); renderCtrl();
});
$('#settings').addEventListener('click', e => {
  const or = e.target.closest('[data-or]');
  if (or) { cfg.orient = or.dataset.or; saveCfg(); if (N) N.setOrientation(cfg.orient); renderSettings(); return; }
  const st = e.target.closest('[data-st]');
  if (st) { const k = st.dataset.st, [d, lo, hi] = STEP[k]; cfg[k] = Math.min(hi, Math.max(lo, cfg[k] + d * +st.dataset.dir)); saveCfg(); renderSettings(); renderLive(); return; }
  const id = e.target.id;
  if (id === 'sOpenScan') openScan();
  if (id === 'sPerm') N.requestPerms();
  if (id === 'sBt') N.enableBt();
  if (id === 'sExp') exportCsv();
  if (id === 'sImp') { if (N) N.pickImport(); else toast('Nur in der App'); }
  if (id === 'sWipe') confirmBox('Alle Einheiten löschen?', 'Exportiere sie vorher als CSV, falls du sie behalten willst.', 'Alles löschen', () => { sessions = []; saveSessions(); renderSettings(); renderStats(); toast('Alle Einheiten gelöscht'); });
  if (id === 'sUpd') checkUpdate(true);
  if (id === 'sNews') openNews(INTRO.concat(NEWS.filter(n => n.v === VER)), 'RuderWerk ' + VER);
  if (id === 'sPriv') openSheet('Datenschutz', '<div class="ds"><p>RuderWerk speichert alle Trainingsdaten nur lokal auf deinem Handy. Es gibt kein Konto und keine Cloud.</p><h4>Bluetooth</h4><p>Die Erlaubnis „Geräte in der Nähe“ dient nur dazu, dein Rudergerät und deinen Pulsgurt zu finden und zu verbinden. Dein Standort wird nicht erfasst.</p><h4>Internet</h4><p>Die App fragt beim Start nur bei GitHub nach, ob eine neue Version von RuderWerk verfügbar ist.</p><h4>Feedback</h4><p>Feedback wird nur über den Messenger geteilt, den du selbst auswählst.</p></div>');
  if (id === 'sInfo' && N) N.openAppInfo();
});

/* ---------- Infos beim Öffnen (Vollbild) ---------- */
const ART = {
  boat: '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="46" class="m"/><path d="M26 64Q60 80 94 64"/><g class="float"><path d="M44 36L76 90"/><path class="blade" d="M72 83L83 80L88 90L78 94Z"/></g><path class="m wave" d="M30 86q7-5 14 0t14 0"/><path class="m wave" d="M60 96q7-5 14 0t14 0"/></svg>',
  radar: '<svg viewBox="0 0 120 120"><circle class="m wave" cx="60" cy="60" r="20"/><circle class="m" cx="60" cy="60" r="36"/><circle class="m" cx="60" cy="60" r="52"/><circle class="fa pulse" cx="60" cy="60" r="6"/><circle class="ft" cx="86" cy="38" r="3.5"/><circle class="ft" cx="32" cy="76" r="3"/><path class="a" d="M60 60L96 30"/></svg>',
  live: '<svg viewBox="0 0 120 120"><text x="60" y="58" text-anchor="middle" class="ft" style="font:200 30px Manrope">2:04</text><path class="m" d="M16 72H104"/><path d="M16 92l12-8 10 4 12-10 10 6 12-12 10 4 12-6" class="float"/><path class="a" d="M16 84H104" stroke-dasharray="3 4"/></svg>',
  chart: '<svg viewBox="0 0 120 120"><path class="m" d="M18 98H102"/><path d="M28 98V70M44 98V56M60 98V76M76 98V42"/><path class="a" d="M92 98V30"/><path class="m" d="M20 40q20-14 40-4t40-12"/></svg>',
  trophy: '<svg viewBox="0 0 120 120"><path d="M42 28h36v18a18 18 0 0 1-36 0z"/><path class="m" d="M42 34H30a10 10 0 0 0 12 16M78 34h12a10 10 0 0 1-12 16"/><path d="M60 64v14M46 92h28M50 92l4-14h12l4 14"/><circle class="fa pulse" cx="60" cy="42" r="4"/></svg>',
  turn: '<svg viewBox="0 0 120 120"><rect class="m" x="40" y="18" width="40" height="66" rx="7"/><g class="float"><rect x="22" y="46" width="76" height="44" rx="7"/><path class="a" d="M34 76q14-6 26 0t26 0"/></g><path class="m" d="M92 30a26 26 0 0 1 4 18l-5-4"/></svg>',
  nav: '<svg viewBox="0 0 120 120"><rect class="m" x="26" y="14" width="68" height="92" rx="10"/><path class="m" d="M26 88H94"/><circle class="ft" cx="40" cy="97" r="2"/><circle class="fm" cx="53" cy="97" r="2"/><circle class="fm" cx="67" cy="97" r="2"/><circle class="fa pulse" cx="80" cy="97" r="2.4"/><path d="M38 34h44M38 46h30M38 58h38"/></svg>'
};
const INTRO = [
  {art: 'boat', t: 'Willkommen bei RuderWerk', p: 'Verbinde dein Rudergerät per Bluetooth, sieh alle Werte live und lass jede Einheit auswerten – Pace, Schlagzahl, Watt, Puls, Splits und Bestzeiten.'},
  {art: 'radar', t: 'Gerät suchen', p: 'Oben rechts startest du die Suche. RuderWerk erkennt Rudergeräte mit FTMS-Bluetooth, den Concept2 PM5 und Pulsgurte. Das letzte Gerät verbindet sich beim nächsten Öffnen von selbst.'},
  {art: 'live', t: 'Live rudern', p: 'Große Pace-Anzeige, Zeit, Meter, Schlagzahl, Watt und Puls. Wähle Frei, eine Distanz oder eine Zeit. Losrudern startet das Training, Stehenbleiben pausiert es. Die Zielpace zeigt, ob du vorn oder hinten liegst.'},
  {art: 'chart', t: 'Auswertung', p: 'Woche, Monat, Jahr: Meter, Zeit, Ø Pace, Wochenziel und Trend. Jede Einheit mit Kurven, Splits und Pulszonen.'},
  {art: 'trophy', t: 'Bestzeiten', p: 'RuderWerk findet in jeder Einheit deine schnellsten 500 m, 1.000 m, 2.000 m, 5.000 m und 10.000 m – auch mitten im Training.'},
  {art: 'nav', t: 'Feedback & Updates', p: 'Unten findest du Feedback und Einstellungen. Neue Versionen werden bei jedem Start gesucht und direkt in der App installiert. Ohne Gerät? Probier das Demo-Rudergerät in der Suche.'}
];
const NEWS = [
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
  area: ['Gerätesuche', 'Verbindung', 'Live-Werte', 'Training', 'Auswertung', 'Bestzeiten', 'Puls', 'Export/Import', 'Updates', 'Design', 'Sonstiges'],
  quick: ['Gerät wird nicht gefunden', 'Verbindung bricht ab', 'Werte stimmen nicht', 'Meter fehlen', 'Puls fehlt', 'Auto-Start/Pause klappt nicht', 'Mehr Trainingsprogramme', 'Intervalle gewünscht', 'Update klappt nicht', 'Gefällt mir sehr']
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
    const asset = (r.assets || []).find(a => /\.apk$/.test(a.name));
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
