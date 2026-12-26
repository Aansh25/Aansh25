/* ARES 2.0 | app.js
 * Wires source -> diagnostics -> panels. No physics and no diagnosis here. */
(function (ARES) {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, cfg = ARES.config, L = cfg.limits, C = ARES.colors, fmt = ARES.fmt;
  var LETTER = { M: 'Motor', A: 'Bearing A', B: 'Bearing B' };
  var ICON = {
    good: '<circle cx="10" cy="10" r="9" fill="COL"/><path d="M5.6 10.4l3 3 5.8-6.4" fill="none" stroke="#0b0f10" stroke-width="2.2"/>',
    warning: '<path d="M10 1.2L19.4 18H.6z" fill="COL"/><path d="M10 7v5.2M10 14.2v2" stroke="#0b0f10" stroke-width="2.2"/>',
    serious: '<path d="M10 .6L19.4 10 10 19.4.6 10z" fill="COL"/><path d="M10 5v6M10 13v2.2" stroke="#0b0f10" stroke-width="2.2"/>',
    critical: '<path d="M6.2.8h7.6l5.4 5.4v7.6l-5.4 5.4H6.2L.8 13.8V6.2z" fill="COL"/><path d="M10 4.6v6.6M10 13.2v2.4" stroke="#fff" stroke-width="2.2"/>',
    idle: '<circle cx="10" cy="10" r="8" fill="none" stroke="#8f9da1" stroke-width="2"/>'
  };
  var icon = function (k) { return ICON[k].replace('COL', C[k] || ''); }, svg = function (k) { return '<svg class="ico" viewBox="0 0 20 20" aria-hidden="true">' + icon(k) + '</svg>'; };
  var OF = { normal: 'good', warning: 'warning', critical: 'critical', Healthy: 'good', Warning: 'warning', Worn: 'warning', Degraded: 'serious', Critical: 'critical' };
  var text = function (id, v) { var e = $(id); if (e.textContent !== v) e.textContent = v; };
  var hrs = function (h) { return fmt(ARES.niceHours(h)); };

  /* ---------- state ---------- */
  var diag = new ARES.Diagnostics(), hist = [], wear = [], rows = [], out = null, frame = null, dirty = false;
  var active = {}, sev = 'moderate', spectrum = false, lastRow = -9, live1 = false;
  var sim = new ARES.SimSource(onFrame), uno = new ARES.SerialSource(onFrame, function (m) { text('linkMsg', m); }), src = sim;

  function onFrame(f) {
    if ((f.source === 'sim') !== (src === sim)) return;
    if (f.source === 'arduino' && !live1) { live1 = true; $('link').hidden = true; origin(); }
    if (frame && f.t < frame.t) { hist = []; lastRow = -9; }        // the Uno restarted
    frame = f; out = diag.update(f); dirty = true;
    hist.push({ t: f.t, rpm: f.rpm, amps: f.amps, vA: f.vib.A, vB: f.vib.B, tM: f.temp.M, tA: f.temp.A, tB: f.temp.B });
    while (hist.length && f.t - hist[0].t > 61) hist.shift();
    if (out.ready) {
      wear.push([f.hours, out.bearing.A, out.bearing.B, out.machine]);
      if (wear.length > 900) wear = wear.filter(function (_, i) { return i % 2 === 0 || i > 850; });
    }
    if (f.t - lastRow >= 1) { lastRow = f.t; rows.push(row(f, out)); if (rows.length > 7200) rows.shift(); }
  }
  function row(f, o) {
    var on = Object.keys(active).map(function (k) { return ARES.FAULTS[k].name + ' (' + sev + ')'; }).join('; ');
    return [f.hours, f.rpm, f.vib.A, f.vib.B, f.temp.M, f.temp.A, f.temp.B, f.amps, o.bearing.A, o.bearing.B, o.machine, o.rul && o.rul.hours,
      f.band.A, f.band.B, f.t, f.state, f.set, o.level].concat(ROWS.map(function (q, i) { return o.params ? o.params[i].points : null; }), [ src === sim ? on : '', f.source === 'sim' ? 'simulated' : 'measured']);
  }
  function clearAll() { diag.reset(); hist = []; wear = []; rows = []; out = frame = null; lastRow = -9; for (var k in charts) charts[k].r = null; dirty = true; }

  /* ---------- charts ---------- */
  var charts = {}; ['Rpm', 'Vib', 'Temp', 'Amp', 'Brg', 'Rul', 'Health'].forEach(function (n) { charts[n] = new ARES.Chart($('c' + n)); });

  function live(name, series, y, limits, unit, digits) {
    var t1 = frame.t, t0 = t1 - 60;
    charts[name].set({ x: [t0, t1], xTicks: [[t0, '60 s ago'], [t0 + 30, '30'], [t1, 'now']], y: y, limits: limits, unit: unit, digits: digits, dot: true,
      series: series.map(function (s) { return { name: s[1], color: s[2], pts: hist.map(function (h) { return [h.t, h[s[0]]]; }) }; }),
      xName: function (x) { var a = t1 - x; return a < 0.5 ? 'Now' : a.toFixed(0) + ' s ago'; } });
  }
  function range(keys, floor, ceil, pad) {
    var lo = Infinity, hi = -Infinity; hist.forEach(function (h) { keys.forEach(function (k) { var v = h[k]; if (v == null) return; if (v < lo) lo = v; if (v > hi) hi = v; }); });
    return [Math.min(floor, lo), Math.max(ceil, hi * (1 + pad))];
  }

  function drawCharts() {
    if (!frame) { for (var k in charts) { charts[k].s = null; charts[k].g.clearRect(0, 0, 9999, 9999); } return; }
    var lo = Infinity, hi = -Infinity, set = frame.set; hist.forEach(function (h) { lo = Math.min(lo, h.rpm); hi = Math.max(hi, h.rpm); });
    if (set) { lo = Math.min(lo, set); hi = Math.max(hi, set); } var pad = Math.max(60, (hi - lo) * 0.12);
    var k0 = out && out.lim, lim = { vib: [], amps: [], temp: [] }, real = src !== sim, r1 = function (v) { return Math.round(v * 10) / 10; };
    if (k0) {
      var va = k0.vib.A, vb = k0.vib.B, two = va && vb && Math.abs(va.warn - vb.warn) >= 0.3, v1 = va || vb;
      lim.vib = two ? [{ v: r1(va.warn), name: 'Warning A' }, { v: r1(vb.warn), name: 'Warning B' }] : v1 ? [{ v: r1(v1.warn), name: 'Warning' }, { v: r1(v1.crit), name: 'Critical' }] : [];
      lim.amps = [{ v: r1(k0.amps.warn), name: 'Overload' }, { v: r1(k0.amps.crit), name: 'Critical' }];
      var tb = k0.temp.A || k0.temp.B; if (tb) lim.temp.push({ v: Math.round(tb.warn), name: 'Bearing limit' }); if (k0.temp.M) lim.temp.push({ v: Math.round(real ? k0.temp.M.warn : k0.temp.M.crit), name: real ? 'Motor limit' : 'Motor critical' });
    }
    live('Rpm', [['rpm', 'Speed', C.M]], [Math.max(0, lo - pad), hi + pad], set ? [{ v: set, name: 'Set' }] : [], 'rpm', 0);
    if (spectrum && src === sim) drawSpectrum();
    else live('Vib', [['vA', 'Bearing A', C.A], ['vB', 'Bearing B', C.B]], range(['vA', 'vB'], 0, 2.4, 0.12), lim.vib, 'mm/s', 2);
    live('Temp', [['tM', 'Motor', C.M], ['tA', 'Bearing A', C.A], ['tB', 'Bearing B', C.B]], range(['tM', 'tA', 'tB'], 20, real ? 50 : 80, 0.08), lim.temp, '°C', 1);
    live('Amp', [['amps', 'Current', C.M]], range(['amps'], 0, real ? (k0 ? k0.amps.warn * 1.12 : 1) : 7.8, 0.2), lim.amps, 'A', 2);

    var hp = real ? wear.filter(function (w) { return w[3] != null; }).map(function (w) { return [w[0] * 60, w[3]]; }) : [];
    if (hp.length > 1) {
      var m0 = hp[0][0], m1 = Math.max(hp[hp.length - 1][0], m0 + 0.2), sm = tick(m1 - m0, 4), tm = []; for (var u = Math.ceil(m0 / sm) * sm; u <= m1; u += sm) tm.push([u, fmt(u, sm < 1 ? 1 : 0) + ' min']);
      charts.Health.set({ x: [m0, m1], xTicks: tm, y: [0, 104], limits: [{ v: L.machine.warn, name: 'Healthy from' }, { v: L.machine.crit, name: 'Critical below' }], unit: '%', digits: 0, dot: true, series: [{ name: 'Machine', color: C.M, pts: hp }], xName: function (x) { return 'After ' + fmt(x, 1) + ' min'; } });
    } else { charts.Health.s = null; charts.Health.g.clearRect(0, 0, 9999, 9999); }

    if (wear.length > 1 && !real) {
      var h0 = wear[0][0], h1 = Math.max(wear[wear.length - 1][0], h0 + 0.02), st = tick(h1 - h0, 4), tk = []; for (var v = Math.ceil(h0 / st) * st; v <= h1; v += st) tk.push([v, fmt(v, Math.max(0, -Math.floor(Math.log10(st) + 1e-9))) + ' h']);
      charts.Brg.set({ x: [h0, h1], xTicks: tk, y: [0, 104], limits: [{ v: L.bearing.warn, name: 'Worn below' }, { v: L.bearing.crit, name: 'Critical below' }], unit: '%', digits: 0, dot: true,
        series: [{ name: 'Bearing A', color: C.A, pts: wear.map(function (w) { return [w[0], w[1]]; }) }, { name: 'Bearing B', color: C.B, pts: wear.map(function (w) { return [w[0], w[2]]; }) }],
        xName: function (x) { return fmt(x, h1 - h0 < 5 ? 2 : 0) + ' operating hours'; } });
    } else { charts.Brg.s = null; charts.Brg.g.clearRect(0, 0, 9999, 9999); }

    var r = out && out.rul;
    if (r && r.hours) {
      var max = Math.max(1, r.hi) * 1.02, s2 = tick(max, 4), t2 = []; for (v = 0; v <= max; v += s2) t2.push([v, v ? fmt(v) + ' h' : 'now']);
      var bend = function (k) { return r.path.map(function (p) { return [p[0] * k / r.hours, p[1]]; }); };
      charts.Rul.set({ x: [0, max], xTicks: t2, y: [0, 104], limits: [{ v: L.bearing.crit, name: 'Replace at' }], unit: '%', digits: 0,
        series: [{ name: LETTER[r.id], color: C[r.id], pts: r.path, band: r.hours > 0 ? [bend(r.lo), bend(r.hi)] : null }], xName: function (x) { return x < 1 ? 'Now' : 'In ' + hrs(x) + ' h'; } });
    } else { charts.Rul.s = null; charts.Rul.g.clearRect(0, 0, 9999, 9999); }
  }
  function tick(span, n) { var raw = Math.max(span, 1e-6) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; }

  function drawSpectrum() {
    var id = (frame.vib.A || 0) >= (frame.vib.B || 0) ? 'A' : 'B', s = sim.sensors.spectrum(sim.model, id), top = 0; s.bins.forEach(function (b) { top = Math.max(top, b[1]); });
    var m = s.fr > 3 ? [{ x: s.fr, name: '1x' }, { x: 2 * s.fr, name: '2x' }, { x: ARES.ORDERS.bpfo * s.fr, name: 'Outer' }, { x: ARES.ORDERS.bpfi * s.fr, name: 'Inner' }].filter(function (q) { return q.x < 270; }) : [];
    charts.Vib.set({ x: [0, 280], xTicks: [[0, '0'], [100, '100 Hz'], [200, '200 Hz']], y: [0, Math.max(0.8, top * 1.15)], marks: m, unit: 'mm/s', digits: 2, fill: true,
      series: [{ name: LETTER[id], color: C[id], pts: s.bins }], xName: function (x) { return x.toFixed(0) + ' Hz'; } });
    $('kVib').innerHTML = '<span style="--c:' + C[id] + '">' + LETTER[id] + ' <b>' + fmt(frame.vib[id], 1) + '</b></span>';
  }

  /* ---------- numbers and words ---------- */
  function key(id, list) { $(id).innerHTML = list.map(function (q) { return '<span style="--c:' + C[q[0]] + '">' + LETTER[q[0]] + ' <b>' + q[1] + '</b></span>'; }).join(''); }
  var ROWS = [['tempM', 'Motor temperature'], ['tempBrg', 'Bearing temperature'], ['vib', 'Vibration'], ['amps', 'Motor current'], ['rpm', 'Speed']];
  $('scores').innerHTML = ROWS.map(function (q) { return '<div class="score" id="sc_' + q[0] + '"><div><span>' + q[1] + '</span><b>--</b><em></em></div><i></i><p></p></div>'; }).join('');

  function words() {
    var f = frame, o = out, on = f && f.state === 'run', real = src !== sim, base = real && diag.base, raw = real && !(o && o.params);
    text('hours', f ? fmt(f.hours, src === sim ? 0 : 2) : '0');
    $('start').disabled = !!(f && f.state !== 'stop') || (src !== sim && !uno.port); $('stop').disabled = !on;
    $('swap').disabled = false;

    text('vRpm', f ? fmt(f.rpm) : '--'); text('rpmSub', f && f.set ? 'Set ' + fmt(f.set) + ' rpm' : 'Stopped');
    var vm = f ? Math.max(f.vib.A || 0, f.vib.B || 0) : null; text('vVib', fmt(vm, 1));
    if (!spectrum) key('kVib', [['A', fmt(f && f.vib.A, 1)], ['B', fmt(f && f.vib.B, 1)]]);
    var hot = f ? ['M', 'A', 'B'].filter(function (k) { return f.temp[k] != null; }).sort(function (a, b) { return f.temp[b] - f.temp[a]; })[0] : null;
    text('vTemp', hot ? fmt(f.temp[hot], 0) : '--'); text('tSub', hot ? 'Hottest: ' + LETTER[hot].replace('Motor', 'motor').replace('Bearing', 'bearing') : '');
    key('kTemp', ['M', 'A', 'B'].map(function (k) { return [k, fmt(f && f.temp[k], 0)]; }));
    text('vAmp', f ? fmt(f.amps, 1) : '--'); text('iSub', base ? 'Baseline ' + fmt(base.mean.amps, 1) + ' A' : on && !real ? 'Normal ' + fmt(ARES.expectedAmps(f.rpm / cfg.motor.ratedRpm), 1) + ' A' : '');

    text('kRpm', o && o.ready ? fmt(o.rpmDev, 1) + '% away from the set speed' : on ? 'Judged once the speed settles' : 'Not judged while stopped'); text('kAmp', o && o.ready && raw ? 'No baseline to compare with' : o && o.ready ? (base ? fmt(100 * f.amps / base.mean.amps) + '% of your healthy baseline' : fmt(100 * o.loadRatio) + '% of the normal load current') : on ? 'Judged once the speed settles' : 'Not judged while stopped');

    /* machine health */
    var st = o && o.machine != null ? o.state : null, col = st ? C[OF[st]] : C.lift;
    text('mVal', st ? fmt(o.machine) : '--'); $('mState').innerHTML = st ? svg(OF[st]) + st : svg('idle') + (o && o.ready && raw ? 'No baseline yet' : 'Waiting for data');
    ARES.drawGauge($('gauge'), st ? o.machine : null, col); $('gauge').setAttribute('aria-label', st ? 'Machine health ' + fmt(o.machine) + ' percent, ' + st : 'Machine health, waiting for data');
    ROWS.forEach(function (q, i) {
      var e = $('sc_' + q[0]), p = o && o.params ? o.params[i] : null, n = p ? Math.round(p.points) : 0;
      e.classList.toggle('off', n > 0); e.querySelector('b').textContent = p && p.now || '--'; e.querySelector('em').textContent = !p ? '' : n ? '\u2212' + n : '0';
      e.querySelector('i').style.cssText = '--v:' + (p ? Math.min(100, p.loss / cfg.health.most * 100) : 0) + '%;--c:' + (p ? C[p.loss >= cfg.health.atCrit ? 'critical' : p.loss >= cfg.health.atWarn ? 'serious' : 'warning'] : C.lift);
      e.querySelector('p').textContent = p ? p.normal + (p.where && n ? ', bearing ' + p.where : '') : '';
    });

    /* remaining life */
    var r = o && o.rul; text('rulH', r ? hrs(r.hours) + ' h' : '--'); text('rulR', r && r.hours ? hrs(r.lo) + ' to ' + hrs(r.hi) + ' h' : '--'); text('rulS', r ? (r.service > 0.5 ? hrs(r.service) + ' h' : 'Now') : '--');
    text('rulWho', r && !r.hours ? 'Bearing ' + r.id + ' has failed' : r ? 'Set by bearing ' + r.id + ', about ' + fmt(r.hours / cfg.dutyHoursPerDay) + ' days at ' + cfg.dutyHoursPerDay + ' h a day' : '');

    /* bearings */
    var tr = src === sim ? sim.model.truth() : null;
    ['A', 'B'].forEach(function (id) {
      var h = o && o.bearing[id], s = h == null ? null : ARES.bearingStage(h);
      $('s' + id).innerHTML = s ? svg(OF[s]) + '<span class="n">' + fmt(h) + '%</span> ' + s : svg('idle') + (f && f.vib[id] == null ? 'No sensor' : o && o.ready && raw ? 'No baseline' : 'Waiting');
      $('t' + id).textContent = (id === 'A' ? 'Bearing A, pump end' : 'Bearing B, motor end') + (tr && s ? '. Actual in simulator ' + fmt(tr[id]) + '%' : '');
    });
    key('kBrg', [['A', fmt(o && o.bearing.A) + '%'], ['B', fmt(o && o.bearing.B) + '%']]);

    /* alerts */
    var al = o && o.alerts || [], lv = o ? o.level : 'normal', name = lv[0].toUpperCase() + lv.slice(1);
    var known = !!(al.length || o && o.machine != null);
    $('level').innerHTML = svg(known ? OF[lv] : 'idle') + (known ? name : 'Not judged yet');
    var hold = f && f.state === 'stop' && al.length ? 'Held from the last run. ' : '';
    var html = al.map(function (a) { return '<li>' + svg(a.level > 1 ? 'critical' : 'warning') + '<div><b>' + a.title + '</b><p>' + hold + a.detail + '</p><p class="do">' + a.action + '</p></div></li>'; }).join('') ||
      '<li>' + svg(known ? 'good' : 'idle') + '<div><b>' + (known ? 'No maintenance needed' : real && f && o.ready ? 'Machine not judged yet' : 'Waiting for readings') + '</b><p>' + (real && !base ? 'Temperature and speed limits are active. Record a healthy baseline to get machine health.' : !known ? 'Start the pump to check it.' : on ? 'Every reading is inside its limit.' : 'Every reading was inside its limit in the last run.') + '</p></div></li>' +
      (r && r.service ? '<li>' + svg('idle') + '<div><b>Next planned job</b><p>Replace bearing ' + r.id + ' within ' + hrs(r.service) + ' h, before its health falls to ' + L.bearing.crit + '%.</p></div></li>' : '');
    if ($('alerts').dataset.h !== html) { $('alerts').innerHTML = html; $('alerts').dataset.h = html; }
    $('hist').innerHTML = diag.log.slice(0, 5).map(function (e) { return '<li><span class="n">' + fmt(e.hours) + ' h</span><span>' + e.title + (e.level === 'normal' || /critical/.test(e.title) ? '' : ', ' + e.level) + '</span></li>'; }).join('');

    /* banner over the pump */
    var b = al[0], key1 = b ? (b.level > 1 ? 'critical' : 'warning') : on && o.ready && !raw ? 'good' : 'idle';
    $('bIco').setAttribute('viewBox', '0 0 20 20'); if ($('bIco').dataset.k !== key1) { $('bIco').innerHTML = icon(key1); $('bIco').dataset.k = key1; }
    if (!f) { text('bTitle', 'Waiting for readings'); text('bText', ''); }
    else if (f.state === 'tripped') { text('bTitle', b ? b.title : 'Drive tripped'); text('bText', b ? b.action : ''); }
    else if (f.state === 'stop') { text('bTitle', f.rpm > 30 ? 'Slowing down' : 'Pump stopped'); text('bText', 'Press Start to run it.'); }
    else if (b) { text('bTitle', b.title); text('bText', b.action); }
    else if (o.ready && raw) { text('bTitle', 'Showing raw sensor readings'); text('bText', o.wrongSpeed ? 'Your baseline was recorded at ' + fmt(base.set) + ' rpm. Return to that speed or record a new one.' : 'Record a healthy baseline to get machine health.'); }
    else { text('bTitle', o.ready ? 'Running normally' : 'Coming up to speed'); text('bText', o.ready ? 'Every reading is inside its limit.' : 'Diagnosis starts once the speed settles.'); }

    /* healthy baseline, real rig only */
    if (real) {
      $('base').disabled = !(o && o.ready) || !!diag.rec;
      text('base', diag.rec ? 'Recording, ' + fmt(diag.rec.left == null ? 60 : diag.rec.left) + ' s left' : base ? 'Record a new baseline' : 'Record healthy baseline');
    }

    /* labels on the 3D view */
    var bad = function (re) { var m = al.filter(function (a) { return re.test(a.id); })[0]; return m ? svg(m.level > 1 ? 'critical' : 'warning').replace('class="ico"', 'style="width:14px;height:14px;vertical-align:-2px;margin-left:5px"') : ''; };
    var wid = o && o.bearing.B != null && o.bearing.B < o.bearing.A ? 'B' : 'A';
    var t = function (id, re) { return '<b>' + LETTER[id] + '</b>' + bad(re) + '<span>' + fmt(f && f.temp[id]) + ' °C, ' + (id === 'M' ? fmt(f && f.amps, 1) + ' A' : fmt(f && f.vib[id], 1) + ' mm/s') + '</span>'; };
    var put = function (e, h) { if (e.dataset.h !== h) { e.innerHTML = h; e.dataset.h = h; } };
    put(tags.M, t('M', /^(tempM|amps|rpm)$/)); put(tags.A, t('A', wid === 'A' ? /(A|^bearing)$/ : /A$/)); put(tags.B, t('B', wid === 'B' ? /(B|^bearing)$/ : /B$/));
    put(tags.P, '<b>' + (real ? 'Pump' : 'Pump flow') + '</b>' + bad(/^low$/) + '<span>' + (real ? 'No flow sensor' : fmt(flow(), 0) + ' L/min') + '</span>');

    if ($('logBox').open) $('rows').innerHTML = rows.slice(-12).reverse().map(function (r) { return '<tr>' + [[0, 0], [1, 0], [2, 2], [3, 2], [4, 1], [5, 1], [6, 1], [7, 2], [10, 0], [8, 0, 1], [9, 0, 1], [11, 0, 1]].map(function (q) { return '<td' + (q[2] ? ' class="simonly"' : '') + '>' + fmt(r[q[0]], q[1]) + '</td>'; }).join('') + '</tr>'; }).join('');
  }
  function flow() { return !frame ? 0 : src === sim ? sim.model.flow() : cfg.pump.flowLpm * frame.rpm / cfg.motor.ratedRpm; }

  /* ---------- 3D view ---------- */
  var tags = {}; ['M', 'B', 'A', 'P'].forEach(function (k) { var d = document.createElement('div'); d.className = 'tag' + (k === 'P' || k === 'B' ? ' low' : ''); d.style.setProperty('--c', C[k] || C.ink3); $('tags').appendChild(d); tags[k] = d; });
  var twin = globalThis.THREE ? new ARES.Twin($('scene')) : { ok: false };
  if (!twin.ok) { var n = document.createElement('p'); n.className = 'nogl'; n.textContent = 'The 3D view needs WebGL, which this browser has turned off. All readings and controls still work.'; $('scene').appendChild(n); $('tags').hidden = true; }
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches, ang = 0;

  /* ---------- main loop ---------- */
  var last = performance.now(), beat = 0;
  function loop(now) {
    var dt = Math.min(0.25, (now - last) / 1000); last = now;
    if (src === sim) sim.tick(dt);
    var f = frame, s = { rpm: f ? f.rpm : 0, flow: flow(), temp: f ? f.temp : {}, vib: f ? f.vib : {} };
    if (twin.ok) { twin.frame(dt, s); for (var k in tags) { var p = twin.place(k); tags[k].style.left = p[0].toFixed(1) + 'px'; tags[k].style.top = (k === 'P' || k === 'B' ? Math.min(p[1] + 14, $('stage').clientHeight - 48) : p[1] - 14).toFixed(1) + 'px'; tags[k].style.visibility = p[2] && p[0] > 40 && p[0] < $('stage').clientWidth - 40 && p[1] > 40 && p[1] < $('stage').clientHeight - 20 ? '' : 'hidden'; } }
    if (!still) ang += s.rpm / 60 / 50 * 6.2832 * dt;
    ['A', 'B'].forEach(function (id) { var h = out && out.bearing[id]; ARES.drawBearing($('d' + id), h, h == null ? C.lift : C[OF[ARES.bearingStage(h)]], s.temp[id], ang, ang * ARES.ORDERS.ftf); });
    if (dirty && now - beat > 95) { beat = now; dirty = false; drawCharts(); words(); }
    requestAnimationFrame(loop);
  }

  /* ---------- controls ---------- */
  var press = function (list, el) { list.forEach(function (b) { b.setAttribute('aria-pressed', String(b === el)); }); }, all = function (q) { return Array.prototype.slice.call(document.querySelectorAll(q)); };
  var say = function (m) { text('why', m); };
  var note = function (m) { if (frame) diag.note(frame, 0, m, ''); dirty = true; };
  $('start').onclick = function () { src.start(); note('Pump started'); };
  $('stop').onclick = function () { src.stop(); note('Pump stopped'); };
  $('reset').onclick = function () {
    active = {}; all('#faults button').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    src.reset(); clearAll(); if (src === sim) { sim.model.setRpm = +$('rpm').value; sim.model.hoursPerSec = +$('pace').value; onFrame(sim.sensors.read(sim.model)); }
    say('Everything is back to the start: 0 h, lightly run-in bearings, no faults.'); words(); drawCharts();
  };
  $('rpm').oninput = function () { text('rpmOut', fmt(+this.value) + ' rpm'); src.setRpm(+this.value); };
  $('faults').innerHTML = Object.keys(ARES.FAULTS).map(function (k) { return '<button data-k="' + k + '" aria-pressed="false">' + ARES.FAULTS[k].name + '</button>'; }).join('');
  $('faults').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return; var k = b.dataset.k, on = !active[k];
    if (on) active[k] = 1; else delete active[k];
    b.setAttribute('aria-pressed', String(on)); sim.setFault(k, on ? ARES.SEVERITY[sev] : 0);
    note(ARES.FAULTS[k].name + (on ? ' switched on, ' + sev : ' switched off'));
    say(on ? ARES.FAULTS[k].note : ARES.FAULTS[k].name + ' cleared. Readings return to normal as the parts cool.');
  };
  $('sev').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; sev = b.dataset.sev; press(all('#sev button'), b); for (var k in active) sim.setFault(k, ARES.SEVERITY[sev]); };
  $('pace').onchange = function () { sim.model.hoursPerSec = +this.value; };
  $('noise').onchange = function () { sim.sensors.noise = this.value === '1'; };
  ['A', 'B'].forEach(function (id) { $('wear' + id).onclick = function () { sim.model.addDamage(id, 0.1); diag.restartTrend(); note('10% wear added to bearing ' + id); say('Bearing ' + id + ' lost another 10% of its health. Watch vibration first, then current, then heat.'); }; });
  $('swap').onclick = function () {
    if (src === sim) sim.model.replaceBearings();
    diag.restartTrend(true); if (frame) diag.note(frame, 0, 'Both bearings replaced', ''); wear = [];
    if (frame && src === sim) onFrame(sim.sensors.read(sim.model));
    say(src !== sim ? 'Noted. If the new bearings are good ones, warm up and record a fresh baseline.' : frame && frame.state !== 'run' ? 'New bearings fitted. Press Start to run the pump.' : 'New bearings fitted.');
  };
  all('[data-view]').forEach(function (b) { b.onclick = function () { press(all('[data-view]'), b); if (twin.ok) twin.view(b.dataset.view); }; });
  $('vTrend').onclick = $('vSpec').onclick = function () { spectrum = this.id === 'vSpec'; press([$('vTrend'), $('vSpec')], this); charts.Vib.r = null; dirty = true; };

  /* ---------- data source ---------- */
  var NOUSB = 'This page cannot reach USB here. Open index.html from the project folder in Chrome or Edge on your laptop.';
  function origin() {
    var isSim = src === sim;
    document.body.classList.toggle('uno', !isSim); document.body.classList.toggle('live', live1);
    text('rulNote', isSim ? 'An estimate from a simulated wear model, at the present speed and load. It is not a guarantee.' : 'Worked out from assumed bearing loads, not measured on your rig. Treat it as a demonstration.'); $('origin').classList.toggle('live', live1);
    text('origin', isSim ? 'Simulated data, not sensor measurements' : live1 ? 'Live sensor measurements' : 'Arduino not connected, no data');
    all('.src').forEach(function (e) { e.textContent = (isSim ? 'Simulated ' : live1 ? 'Live from ' : 'No data yet from ') + e.dataset.s; });
  }
  function source(s) {
    if (src !== sim && s === sim) uno.close();
    src = s; var isSim = s === sim; press([$('srcSim'), $('srcUno')], isSim ? $('srcSim') : $('srcUno'));
    live1 = false; origin();
    all('#fsFault button,#fsSev button,#wearA,#wearB,#pace,#noise,#vSpec').forEach(function (e) { e.disabled = !isSim; });
    if (!isSim) { spectrum = false; press([$('vTrend'), $('vSpec')], $('vTrend')); }
    $('link').hidden = isSim; $('foot').hidden = !isSim; clearAll(); diag.base = isSim ? null : saved(); diag.rec = null;
    say(isSim ? 'Switch on a condition to see how every reading responds.' : diag.base ? 'Your saved healthy baseline is loaded. Every reading is compared with it.' : 'With good bearings fitted, run for 10 minutes, then record a healthy baseline. It takes 60 seconds.');
    if (isSim) onFrame(sim.sensors.read(sim.model));
    else if (!ARES.SerialSource.supported()) { $('connect').disabled = true; text('linkMsg', NOUSB); }
    words(); drawCharts();
  }
  $('srcSim').onclick = $('back').onclick = function () { if (src !== sim) source(sim); };
  $('srcUno').onclick = function () { if (src === sim) source(uno); };
  $('connect').onclick = function () { uno.setRpm(+$('rpm').value); uno.connect().catch(function (e) { text('linkMsg', e.name === 'NotFoundError' ? 'No port chosen.' : e.name === 'SecurityError' ? NOUSB : 'Could not open the port. Close the Arduino Serial Monitor and try again.'); }); };

  /* the baseline stays in this browser, so it survives a restart */
  function saved() { try { return JSON.parse(localStorage.getItem('ares.baseline')); } catch (e) { return null; } }
  $('base').onclick = function () {
    diag.record(60, function (b) {
      if (!b) { say('The motor stopped or changed speed, so nothing was recorded. Try again.'); return; }
      try { localStorage.setItem('ares.baseline', JSON.stringify(b)); } catch (e) { /* kept until the page closes */ }
      note('Healthy baseline recorded at ' + b.set + ' rpm');
      say(b.drift > 0.5 ? 'Recorded, but a probe warmed by ' + b.drift.toFixed(1) + ' °C meanwhile. Let the rig warm up fully and record again.' : 'Recorded. Readings are now compared with this healthy state.');
    }); dirty = true;
  };

  /* ---------- save log ---------- */
  $('csv').onclick = async function () {
    var head = 'hours,rpm,vib_a_mm_s,vib_b_mm_s,temp_motor_c,temp_a_c,temp_b_c,current_a,health_a_pct,health_b_pct,machine_pct,rul_h,band_a_mm_s,band_b_mm_s,session_s,state,set_rpm,alert,lost_motor_temp,lost_bearing_temp,lost_vibration,lost_current,lost_speed,faults,source';
    var data = head + '\n' + rows.map(function (r) { return r.map(function (v) { return v == null ? '' : typeof v === 'number' ? +v.toFixed(3) : v; }).join(','); }).join('\n') + '\n', name = 'ares_log.csv';
    try {
      if (globalThis.claude && claude.use) { var d = await claude.use('downloads'); if (!d) { text('csvMsg', 'Saving is not available in this view.'); return; } await d.save({ filename: name, data: data }); }
      else { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000); }
      text('csvMsg', rows.length + ' rows saved to ' + name + '.');
    } catch (e) { text('csvMsg', 'The file was not saved.'); }
  };

  /* ---------- start ---------- */
  function boot(d) {
    d = d || {}; source(sim);
    if (d.life) { sim.model.life = d.life; sim.model.hours = d.hours; }
    if (d.rpm) { $('rpm').value = d.rpm; $('rpm').oninput(); }
    if (d.pace) { $('pace').value = d.pace; $('pace').onchange(); }
    if (d.sev) $('sev').querySelector('[data-sev=' + d.sev + ']').click();
    (d.faults || []).forEach(function (k) { $('faults').querySelector('[data-k=' + k + ']').click(); });
    clearAll();
    /* open with 80 s already on the charts */
    if (d.off) onFrame(sim.sensors.read(sim.model)); else { sim.start(); onFrame(sim.sensors.read(sim.model)); note('Pump started'); for (var i = 0; i < 800; i++) sim.tick(0.1); }
    if (!d.life) say('Switch on a condition to see how every reading responds.');
    requestAnimationFrame(function (t) { last = t; loop(t); });
  }
  var hot = globalThis.claude && claude.hot;
  if (hot && hot.snapshot) hot.snapshot(function () { return { life: sim.model.life, hours: sim.model.hours, rpm: +$('rpm').value, pace: $('pace').value, sev: sev, faults: Object.keys(active), off: !sim.model.on }; });
  if (hot && hot.ready) hot.ready(boot); else boot(hot && hot.data);

  ARES.app = { sim: sim, uno: uno, diag: diag, twin: twin, get out() { return out; }, get frame() { return frame; } };   // for the browser console and tests
})(globalThis.ARES = globalThis.ARES || {});
