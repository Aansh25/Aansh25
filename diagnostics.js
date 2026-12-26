/* ARES 2.0 | diagnostics.js
 * Sees only sensor frames, never the simulator's internal state, so the same
 * code works on Arduino data. Steps: filter -> machine health -> alerts. On
 * simulated data a neural net also estimates bearing health and remaining life. */
(function (ARES) {
  'use strict';
  var cfg = ARES.config, L = cfg.limits, clamp = ARES.clamp;
  var LEVELS = ['normal', 'warning', 'critical'];

  /* ---------- neural net ---------- */
  ARES.netPredict = function (net, x) {
    var a = x.map(function (v, i) { return (v - net.mean[i]) / net.std[i]; });
    for (var l = 0; l < net.W.length; l++) {
      a = net.W[l].map(function (row, j) {
        var s = net.b[l][j];
        for (var i = 0; i < row.length; i++) s += row[i] * a[i];
        return l < net.W.length - 1 ? Math.tanh(s) : 1 / (1 + Math.exp(-s));
      });
    }
    return a[0];
  };

  /* Six inputs per bearing. o = the other bearing. */
  ARES.features = function (s, id) {
    var o = id === 'A' ? 'B' : 'A', r = Math.max(s.rpm / cfg.motor.ratedRpm, 0.2);
    var band = function (b) { return b == null ? 0 : Math.log(1 + b / r); };
    var T = s.temp[id] == null ? s.amb + 5 : s.temp[id];
    return [r, Math.log(1 + s.vib[id]), band(s.band[id]), band(s.band[o]), (T - s.amb) / 50,
      s.amps / ARES.expectedAmps(r) - 1];
  };

  /* Points a reading takes off machine health: none while normal, then a
   * straight line through the warning and critical limits. Limits that fall
   * (low current) work the same way downwards. */
  ARES.loss = function (v, lim) {
    if (v == null || !lim) return 0;
    var h = cfg.health, way = lim.crit > lim.good ? 1 : -1, d = function (a, b) { return way * (a - b); };
    if (d(v, lim.good) <= 0) return 0;
    if (d(v, lim.warn) <= 0) return h.atWarn * d(v, lim.good) / d(lim.warn, lim.good);
    return Math.min(h.most, h.atWarn + (h.atCrit - h.atWarn) * d(v, lim.warn) / d(lim.crit, lim.warn));
  };
  function scaled(k, by) { return { good: k.good * by, warn: k.warn * by, crit: k.crit * by }; }
  function raised(k, by, cap) {
    var l = { good: k.good + by, warn: k.warn + by, crit: k.crit + by };
    if (cap) { l.crit = Math.min(l.crit, cap.crit); l.warn = Math.min(l.warn, cap.warn); l.good = Math.min(l.good, l.warn - 1); }
    return l;
  }

  /* What counts as normal, in the units on the dashboard */
  ARES.limitsNow = function (s, base) {
    if (!base) {
      var I = ARES.expectedAmps(s.rpm / cfg.motor.ratedRpm);
      return { vib: { A: L.vib, B: L.vib }, band: { A: L.band, B: L.band }, temp: { M: L.motorC, A: L.bearingC, B: L.bearingC }, normalAmps: I, amps: scaled(L.amps, I), low: scaled(L.lowAmps, I), rpm: L.rpmDev };
    }
    var m = base.mean, g = cfg.rig, at = function (k, v, cap) { return v == null ? null : raised(k, v, cap); };
    var warm = function (v) { return v == null ? null : v + s.amb; };                 // baseline temperatures are stored above ambient
    return { vib: { A: at(g.vib, m.vib.A), B: at(g.vib, m.vib.B) }, band: { A: at(g.band, m.band.A), B: at(g.band, m.band.B) },
      temp: { M: at(g.motorC, warm(m.temp.M), L.motorC), A: at(g.bearingC, warm(m.temp.A), L.bearingC), B: at(g.bearingC, warm(m.temp.B), L.bearingC) },
      normalAmps: m.amps, amps: scaled(g.amps, m.amps), low: scaled(g.lowAmps, m.amps), rpm: L.rpmDev };
  };

  /* The five measured parameters and what each one costs */
  ARES.parameters = function (s, lim, dev, set) {
    var pick = function (list) { return list.filter(function (q) { return q.v != null && q.lim; }).map(function (q) { q.loss = ARES.loss(q.v, q.lim); return q; }).sort(function (a, b) { return b.loss - a.loss || (/defect/.test(a.where) - /defect/.test(b.where)) || b.v / b.lim.good - a.v / a.lim.good; })[0] || null; };
    var P = function (id, name, q, now, normal) { return { id: id, name: name, loss: q ? q.loss : 0, now: q ? now(q) : null, normal: q ? normal(q) : 'No sensor', where: q ? q.where : null }; };
    var deg = function (q) { return q.v.toFixed(0) + ' °C'; }, upTo = function (n, u) { return function (q) { return 'Normal up to ' + q.lim.good.toFixed(n) + u; }; };
    var i = pick([{ v: s.amps, lim: lim.amps }, { v: s.amps, lim: lim.low }]);
    return [
      P('tempM', 'Motor temperature', pick([{ v: s.temp.M, lim: lim.temp.M }]), deg, upTo(0, ' °C')),
      P('tempBrg', 'Bearing temperature', pick([{ v: s.temp.A, lim: lim.temp.A, where: 'A' }, { v: s.temp.B, lim: lim.temp.B, where: 'B' }]), deg, upTo(0, ' °C')),
      P('vib', 'Vibration', pick([{ v: s.vib.A, lim: lim.vib.A, where: 'A' }, { v: s.vib.B, lim: lim.vib.B, where: 'B' }, { v: s.band.A, lim: lim.band.A, where: 'A, defect frequency' }, { v: s.band.B, lim: lim.band.B, where: 'B, defect frequency' }]),
        function (q) { return q.v.toFixed(1) + ' mm/s'; }, upTo(1, ' mm/s')),
      P('amps', 'Motor current', i, function () { return s.amps.toFixed(1) + ' A'; }, function () { return 'Normal ' + lim.low.good.toFixed(1) + ' to ' + lim.amps.good.toFixed(1) + ' A'; }),
      P('rpm', 'Speed', pick([{ v: dev, lim: lim.rpm }]), function () { return s.rpm.toFixed(0) + ' rpm'; }, function () { return 'Normal ' + set + ' rpm, within ' + lim.rpm.good + '%'; })
    ];
  };

  function Diagnostics() { this.reset(); }

  Diagnostics.prototype.reset = function () {
    this.s = null; this.last = null;
    this.settleAt = 0; this.set = 0;
    this.win = [];
    this.D = { A: null, B: null };
    this.trend = { A: newTrend(), B: newTrend() };
    this.on = {}; this.log = [];
    this.out = null;
  };

  /* ---------- healthy baseline for a real rig ----------
   * A real rig never matches the simulated pump, so normal means this rig's own
   * readings with good bearings fitted. */
  Diagnostics.prototype.record = function (seconds, done) { this.rec = { need: seconds, t0: null, n: 0, sum: null, done: done }; };
  function each(f) { [['vib', 'A'], ['vib', 'B'], ['band', 'A'], ['band', 'B'], ['temp', 'M'], ['temp', 'A'], ['temp', 'B']].forEach(function (k) { f(k[0], k[1]); }); }

  Diagnostics.prototype.recording = function (f) {
    var q = this.rec, self = this;
    if (q.t0 == null) { q.t0 = f.t; q.set = f.set; q.first = f.temp; q.sum = { vib: {}, band: {}, temp: {}, amps: 0 }; each(function (g, k) { q.sum[g][k] = f[g][k] == null ? null : 0; }); }
    q.n++; q.sum.amps += f.amps; q.left = Math.max(0, q.need - (f.t - q.t0));
    each(function (g, k) { if (q.sum[g][k] != null && f[g][k] != null) q.sum[g][k] += f[g][k] - (g === 'temp' ? f.amb : 0); });
    if (q.left > 0) return;
    var b = { set: q.set, mean: { vib: {}, band: {}, temp: {}, amps: q.sum.amps / q.n } };
    each(function (g, k) { var v = q.sum[g][k]; b.mean[g][k] = v == null ? null : v / q.n; });
    b.drift = Math.max.apply(null, ['M', 'A', 'B'].map(function (k) { return f.temp[k] == null || q.first[k] == null ? 0 : f.temp[k] - q.first[k]; }));
    this.rec = null; this.setBase(b); q.done(b);
  };
  Diagnostics.prototype.setBase = function (b) { this.base = b; this.restartTrend(true); this.out = null; };

  function newTrend() { return { S: 0, h: 0, hh: 0, y: 0, hy: 0, slow: null, hold: 0 }; }

  /* Call after a known step change, such as new bearings */
  Diagnostics.prototype.restartTrend = function (newParts) {
    if (newParts) { this.D = { A: null, B: null }; this.s = null; }
    this.trend = { A: newTrend(), B: newTrend() };
    this.trend.A.hold = this.trend.B.hold = 3;
  };

  Diagnostics.prototype.update = function (f) {
    var self = this, dt = this.last ? clamp(f.t - this.last.t, 0, 1) : 0.1;
    var dh = this.last ? Math.max(0, f.hours - this.last.hours) : 0;
    this.last = f;

    /* 1. Low-pass filter, 0.6 s */
    var a = 1 - Math.exp(-dt / 0.6);
    if (!this.s) this.s = JSON.parse(JSON.stringify(f));
    var s = this.s, mix = function (o, n, k) { o[k] = n[k] == null ? null : o[k] == null ? n[k] : o[k] + a * (n[k] - o[k]); };
    mix(s, f, 'rpm'); mix(s, f, 'amps'); s.amb = f.amb;
    ['A', 'B'].forEach(function (id) { mix(s.vib, f.vib, id); mix(s.band, f.band, id); });
    ['M', 'A', 'B'].forEach(function (id) { mix(s.temp, f.temp, id); });

    /* 2. Judge only when up to speed */
    if (f.set !== this.set) {
      this.settleAt = f.t + Math.abs(f.set - this.set) / cfg.motor.rampRpmPerS + (f.source === 'arduino' ? 6 : 3);
      this.set = f.set; this.win = [];
    }
    var settled = f.state === 'run' && f.set > 0 && f.t >= this.settleAt;
    var stall = settled && Math.min(f.rpm, s.rpm) < 0.6 * f.set;     // too slow for the readings to mean anything
    var ready = settled && !stall;
    if (ready) { this.win.push(f.rpm); if (this.win.length > 30) this.win.shift(); }

    var out = this.out || { bearing: { A: null, B: null }, machine: null, params: null, lim: null, rul: null, state: 'Waiting' };
    out.ready = ready; out.stall = stall;
    if (this.rec) { if (ready) this.recording(f); else if (this.rec.t0 != null) { var cb = this.rec.done; this.rec = null; cb(null); } }
    if (!this.out) out = { bearing: { A: null, B: null }, machine: null, params: null, lim: null, rul: null, state: 'Waiting', ready: ready, stall: stall };

    this.out = out;

    /* a real rig is judged only against its own baseline, at the same speed */
    var real = f.source === 'arduino', b = this.base, raw = real && !(b && Math.abs(b.set - f.set) <= 50);
    if (f.set) { out.raw = raw; out.wrongSpeed = raw && !!b; }
    if (ready && raw) { out.machine = out.params = out.lim = null; }
    if (ready) {
      var mean = this.win.reduce(sum, 0) / this.win.length;
      var sd = Math.sqrt(this.win.reduce(function (q, v) { return q + (v - mean) * (v - mean); }, 0) / this.win.length);
      out.rpmDev = 100 * (Math.abs(mean - f.set) + 1.5 * sd) / f.set;
    }
    if (ready && !raw) {
      /* 3. Machine health: 100 minus the points each measured parameter loses */
      out.lim = ARES.limitsNow(s, real ? b : null);
      out.params = ARES.parameters(s, out.lim, out.rpmDev, f.set);
      /* one fault often disturbs several readings, so the largest loss counts in full and the rest by half */
      var all = 0, big = 0; out.params.forEach(function (p) { all += p.loss; big = Math.max(big, p.loss); });
      var total = Math.min(100, (all + big) / 2);
      out.params.forEach(function (p) { p.points = all ? p.loss * total / all : 0; });       // these add up to the total
      out.machine = 100 - total;
      out.state = ARES.machineState(out.machine);
      out.loadRatio = s.amps / out.lim.normalAmps;
    }
    if (ready && !real) {
      /* 4. Simulation only: bearing health from the neural net, then remaining life */
      ['A', 'B'].forEach(function (id) {
        var d = ARES.netPredict(ARES.net, ARES.features(s, id));
        self.D[id] = self.D[id] == null ? d : self.D[id] + (1 - Math.exp(-dt / 0.8)) * (d - self.D[id]);
        out.bearing[id] = 100 * (1 - self.D[id]);
      });
      out.life = { A: this.predict('A', s, dt, dh), B: this.predict('B', s, dt, dh) };
      out.rul = [out.life.A, out.life.B].sort(function (x, y) { return x.hours - y.hours; })[0];
    }
    if (f.state === 'tripped' && /seized/.test(f.trip)) this.failed(out, f.trip.indexOf('Bearing B') === 0 ? 'B' : 'A');
    out.smooth = s; out.real = real;
    this.out = out;
    this.alerts(f, out, dt);
    return out;
  };

  /* A seized bearing has no life left, whatever the last estimate said */
  Diagnostics.prototype.failed = function (out, id) {
    this.D[id] = 1; out.bearing[id] = 0; out.machine = 0; out.state = 'Critical';
    out.rul = { id: id, hours: 0, lo: 0, hi: 0, service: 0, path: [[0, 0]], x: 1, rate: 0, excess: 0 };
  };

  /* Damage grows exponentially, so its life fraction x(D) grows in a straight
   * line under steady conditions. Fit that line with recent data weighted most,
   * blend it with the ISO 281 rate as a prior, then step forward to x = 1,
   * letting the bearing load and temperature rise as the damage does. */
  Diagnostics.prototype.predict = function (id, s, dt, dh) {
    var D = this.D[id], q = this.trend[id], th = cfg.thermal, br = cfg.bearing;
    if (D == null) return null;
    var x = ARES.lifeFromDamage(D), sigma = Math.max(0.006, 0.02 * ARES.lifeSlope(D));
    q.slow = q.slow == null ? x : q.slow + (1 - Math.exp(-dt / 3)) * (x - q.slow);
    q.hold = Math.max(0, q.hold - dt);
    if (Math.abs(x - q.slow) > 0.08 && !q.hold) { this.trend[id] = q = newTrend(); q.hold = 3; }

    /* load and heat implied by the readings */
    var r = s.rpm / cfg.motor.ratedRpm, w = s.rpm * Math.PI / 30;
    var other = Math.sqrt(Math.max(0, s.vib[id] * s.vib[id] - 1.35 * s.band[id] * s.band[id]));
    var P0 = ARES.bearingLoad(id, r) * (1 + 0.28 * Math.max(0, other - 0.7 * r * r));
    var load = function (d) { return P0 * (1 + 0.25 * d); };
    var rise = function (d, dry) { return th.bearing.Rth * w * ARES.frictionTorque(load(d), d, dry); };
    var T = s.temp[id], dry = 0;
    q.excess = 0;
    if (T != null) {
      var sink = s.amb + (id === 'B' ? 1 : 1 / 3) * th.bearing.fromMotor * ((s.temp.M == null ? s.amb : s.temp.M) - s.amb);
      q.excess = T - sink - 1.25 * rise(D, 0);               // K that wear does not explain
      if (this.out.loadRatio > 0.85) dry = clamp((q.excess - 4) / (rise(0, 1) - rise(0, 0)), 0, 1);
    } else T = s.amb + rise(D, 0);
    var rateAt = function (d) {
      return ARES.heatFactor(T + rise(d, dry) - rise(D, dry)) * (1 + br.dryWear * dry) / ARES.ratingLifeHours(load(d), s.rpm);
    };
    var s0 = rateAt(D), v0 = Math.pow(0.25 * s0, 2);

    if (dh > 0 && !q.hold) {
      var g = Math.exp(-dh / 150), wt = Math.min(1, dh / 10) / (sigma * sigma);
      q.hh = g * (q.hh - 2 * dh * q.h + dh * dh * q.S); q.hy = g * (q.hy - dh * q.y);
      q.h = g * (q.h - dh * q.S); q.S *= g; q.y *= g;
      q.S += wt; q.y += wt * x;                                 // new point sits at h = 0
    }
    var info = 0, fit = 0;
    if (q.S > 0) { info = Math.max(0, q.hh - q.h * q.h / q.S); if (info > 0) fit = (q.hy - q.h * q.y / q.S) / info; }
    var rate = Math.max(0.2 * s0, (s0 / v0 + fit * info) / (1 / v0 + info)), gain = rate / s0;

    /* step forward in life fraction, keeping the path for the forecast chart */
    var n = 24, dx = Math.max(0, 1 - x) / n, h = 0, path = [[0, 100 * (1 - D)]], service = null, lim = 1 - L.bearing.crit / 100;
    for (var i = 0; i < n; i++) {
      var d1 = ARES.damageFromLife(x + (i + 0.5) * dx), step = dx / (gain * rateAt(d1)), d2 = ARES.damageFromLife(x + (i + 1) * dx);
      if (service == null && d2 >= lim) service = D >= lim ? 0 : h + step * (lim - 1 + path[i][1] / 100) / Math.max(1e-6, d2 - 1 + path[i][1] / 100);
      h += step; path.push([h, 100 * (1 - Math.min(1, d2))]);
    }
    var left = Math.max(1e-6, 1 - x);
    var rel = Math.sqrt(1 / ((1 / v0 + info) * rate * rate) + sigma * sigma / (left * left) + 0.0064);
    return { id: id, hours: h, lo: h / (1 + 1.28 * rel), hi: h * (1 + 1.28 * rel), service: service || 0, path: path, x: x, rate: rate, excess: q.excess };
  };

  ARES.machineState = function (h) {
    var m = L.machine;
    return h >= m.warn ? 'Healthy' : h >= m.degraded ? 'Warning' : h >= m.crit ? 'Degraded' : 'Critical';
  };
  ARES.bearingStage = function (h) { return h >= L.bearing.warn ? 'Healthy' : h >= L.bearing.crit ? 'Worn' : 'Critical'; };

  /* ---------- alerts ---------- */
  Diagnostics.prototype.alerts = function (f, o, dt) {
    var self = this, s = o.smooth, lim = o.lim, now = [], names = { A: 'Bearing A', B: 'Bearing B' }, low = function (b) { return 'bearing ' + b; };
    var add = function (id, lvl, title, detail, action) { now.push({ id: id, level: lvl, title: title, detail: detail, action: action }); };
    /* 4 % hysteresis so an alert does not flicker at its limit */
    var over = function (id, v, lim) {
      var was = self.on[id] ? self.on[id].level : 0;
      return v == null || !lim ? 0 : v > lim.crit * (was > 1 ? 0.96 : 1) ? 2 : v > lim.warn * (was > 0 ? 0.96 : 1) ? 1 : 0;
    };
    var under = function (id, v, lim) {
      var was = self.on[id] ? self.on[id].level : 0;
      return v == null ? 0 : v < lim.crit * (was > 1 ? 1.04 : 1) ? 2 : v < lim.warn * (was > 0 ? 1.03 : 1) ? 1 : 0;
    };
    var l, id;

    if (f.state === 'tripped') {
      add('trip', 2, f.trip || 'Drive tripped', 'The motor driver cut power to protect the machine.',
        /seized/.test(f.trip) ? 'Replace the bearings before restarting.' : 'Clear the fault, then reset.');
    } else if (o.stall) {
      add('stall', 2, 'Shaft stalling', s.rpm.toFixed(0) + ' rpm against a set speed of ' + f.set + ' rpm', 'Stop the pump now and turn the shaft by hand to check it.');
    } else if (o.ready) {
      var bh = null, worn = false;
      if (!o.real) {
      var wornId = o.bearing.B != null && (o.bearing.A == null || o.bearing.B < o.bearing.A) ? 'B' : 'A';
      bh = o.bearing[wornId]; worn = bh < 80;

      l = under('bearing', bh, L.bearing);
      if (l) add('bearing', l, names[wornId] + (l > 1 ? ' critically worn' : ' wearing out'),
        'Health ' + bh.toFixed(0) + '%, limit ' + (l > 1 ? L.bearing.crit : L.bearing.warn) + '%',
        l > 1 ? 'Stop the pump and replace ' + low(wornId) + '.' : 'Order a 608 bearing and plan the change within ' + nice(o.rul ? o.rul.service : 0) + ' h.');

      if (o.rul) {
        l = under('rul', o.rul.hours, L.rulH);
        if (l) add('rul', l, 'Remaining life is short', 'About ' + nice(o.rul.hours) + ' h left, limit ' + (l > 1 ? L.rulH.crit : L.rulH.warn) + ' h',
          l > 1 ? 'Do not start another irrigation cycle.' : 'Book maintenance before the next long run.');
      }

      }
      if (lim) ['A', 'B'].forEach(function (b) {
        id = 'vib' + b; l = over(id, s.vib[b], lim.vib[b]);
        if (l) add(id, l, 'High vibration at ' + low(b), s.vib[b].toFixed(1) + ' mm/s, limit ' + lim.vib[b][l > 1 ? 'crit' : 'warn'].toFixed(1) + ' mm/s',
          o.bearing[b] < 80 || o.real && ARES.loss(s.band[b], lim.band[b]) > 5 ? 'Listen for grinding and check the bearing for pitting.'
            : o.loadRatio < 0.8 ? 'Check for air in the suction line.' : 'Check coupling alignment and base bolts.');
        id = 'defect' + b; l = o.real ? over(id, s.band[b], lim.band[b]) : 0;
        if (l) add(id, l, 'Bearing damage signal at ' + low(b), s.band[b].toFixed(1) + ' mm/s at the defect frequency, limit ' + lim.band[b][l > 1 ? 'crit' : 'warn'].toFixed(1) + ' mm/s', l > 1 ? 'Stop and inspect ' + low(b) + '.' : 'Inspect ' + low(b) + ' at the next stop.');
      });

      ['A', 'B'].forEach(function (b) {
        id = 'temp' + b; var k = lim ? lim.temp[b] : L.bearingC; l = over(id, s.temp[b], k);
        if (l) add(id, l, names[b] + ' running hot', s.temp[b].toFixed(0) + ' °C, limit ' + k[l > 1 ? 'crit' : 'warn'].toFixed(0) + ' °C',
          l > 1 ? 'Stop and let it cool before inspecting.' : 'Check the grease and the bearing for wear.');
        id = 'grease' + b; l = o.life && o.life[b] && o.loadRatio > 0.85 ? over(id, o.life[b].excess, L.excessC) : 0;
        if (l) add(id, 1, names[b] + ' short of grease', o.life[b].excess.toFixed(0) + ' °C hotter than its wear explains', 'Re-grease the bearing and check the seal for water.');
      });
      var kM = lim ? lim.temp.M : L.motorC; l = over('tempM', s.temp.M, kM);
      if (l) add('tempM', l, 'Motor running hot', s.temp.M.toFixed(0) + ' °C, limit ' + kM[l > 1 ? 'crit' : 'warn'].toFixed(0) + ' °C',
        l > 1 ? 'Stop the motor and let it cool.' : 'Lower the speed and clear the cooling vents.');

      if (lim) {
      l = over('amps', s.amps, lim.amps);
      if (l) add('amps', l, 'Motor overloaded', s.amps.toFixed(1) + ' A, limit ' + lim.amps[l > 1 ? 'crit' : 'warn'].toFixed(1) + ' A',
        worn ? 'Extra bearing friction is loading the motor. Inspect the bearings.' : o.real ? 'Turn the shaft by hand and feel for drag.' : 'Clean the impeller and the suction strainer.');
      l = under('low', s.amps, lim.low);
      if (l) add('low', l, o.real ? 'Motor load too low' : 'Pump running dry',
        'Current is ' + (100 * o.loadRatio).toFixed(0) + '% of normal for this speed', o.real ? 'Check that the coupling still turns the shaft.' : l > 1 ? 'Stop now. The seal runs without cooling water.' : 'Check the foot valve and prime the pump.');
      }

      l = over('rpm', o.rpmDev, L.rpmDev);
      if (l) add('rpm', l, 'Speed unstable', o.rpmDev.toFixed(1) + '% off the set speed, limit ' + L.rpmDev[l > 1 ? 'crit' : 'warn'] + '%',
        lim && s.amps > lim.amps.warn ? 'The motor is out of voltage headroom. Reduce the load.' : worn ? 'Uneven bearing drag. Inspect the bearings.' : 'Check the supply voltage and cable joints.');

      if (o.machine != null && !now.length && under('machine', o.machine, { warn: L.machine.warn, crit: 0 })) {
        var big = o.params.slice().sort(function (x, y) { return y.loss - x.loss; })[0];
        add('machine', 1, 'Machine health reduced', o.machine.toFixed(0) + '%. ' + big.name + ' takes off the most, ' + big.points.toFixed(0) + ' points', 'Check it at the next stop.');
      }
      if (o.machine != null && o.machine < L.machine.crit) add('machine', 2, 'Machine health critical', o.machine.toFixed(0) + '%, limit ' + L.machine.crit + '%', 'Shut down in a controlled way and inspect.');
    } else {
      for (id in this.on) if (id !== 'trip') now.push(this.on[id]);  // hold while stopped or changing speed
    }

    /* 0.8 s persistence, then log every change of level */
    var next = {};
    now.forEach(function (n) {
      var old = self.on[n.id];
      n.age = old ? Math.min(9, old.age + dt) : 0;
      n.shown = n.age >= 0.8 || n.id === 'trip';
      if (n.shown && (!old || !old.shown || n.level > old.level)) self.note(f, n.level, n.title, n.detail);
      next[n.id] = n;
    });
    if (f.state !== 'tripped' && !o.stall) for (id in this.on) if (this.on[id].shown && !next[id]) this.note(f, 0, this.on[id].title + ' cleared', '');
    this.on = next;
    o.alerts = now.filter(function (n) { return n.shown; }).sort(function (x, y) { return y.level - x.level; });
    o.level = LEVELS[o.alerts.length ? o.alerts[0].level : 0];
  };

  Diagnostics.prototype.note = function (f, level, title, detail) {
    this.log.unshift({ hours: f.hours, t: f.t, level: LEVELS[level], title: title, detail: detail });
    if (this.log.length > 60) this.log.pop();
  };

  function sum(a, b) { return a + b; }
  function nice(h) { return h >= 100 ? Math.round(h / 10) * 10 : Math.round(h); }
  ARES.niceHours = nice;
  ARES.Diagnostics = Diagnostics;
})(globalThis.ARES = globalThis.ARES || {});
