/* ARES 2.0 | charts.js
 * One small canvas line chart used by every panel, plus the two gauges. */
(function (ARES) {
  'use strict';
  var css = getComputedStyle(document.documentElement), tok = function (n) { return css.getPropertyValue(n).trim(); };
  var C = { ink: tok('--ink'), ink2: tok('--ink2'), ink3: tok('--ink3'), grid: '#2c363a', panel: tok('--panel'), lift: tok('--lift'),
    A: tok('--a'), B: tok('--b'), M: tok('--m'), good: tok('--good'), warning: tok('--warning'), serious: tok('--serious'), critical: tok('--critical') };
  ARES.colors = C;
  var FONT = '13px Barlow, "Segoe UI", sans-serif';

  function niceStep(span, n) {
    var raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  ARES.fmt = function (v, d) { return v == null || !isFinite(v) ? '--' : (Math.abs(v) < 1e-9 ? 0 : v).toLocaleString('en-US', { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 }); };

  /* spec: { x:[from,to], xTicks:[[x,label]], y:[lo,hi], series:[{name,color,pts:[[x,y]],band:[[x,lo,hi]]}],
   *         limits:[{v,name}], marks:[{x,name}], unit, digits, xName:fn, fill, dot } */
  function Chart(canvas) {
    var self = this; this.el = canvas; this.g = canvas.getContext('2d'); this.r = null; this.at = null;
    this.tip = document.createElement('div'); this.tip.className = 'tip'; this.tip.hidden = true; canvas.parentNode.appendChild(this.tip);
    canvas.addEventListener('pointermove', function (e) { self.at = e.offsetX; self.draw(); });
    canvas.addEventListener('pointerleave', function () { self.at = null; self.tip.hidden = true; self.draw(); });
    this.ro = new ResizeObserver(function () { self.draw(); }); this.ro.observe(canvas);
  }

  Chart.prototype.set = function (spec) {
    /* ease the y range so the axis does not jump */
    if (!this.r) this.r = spec.y.slice();
    else for (var i = 0; i < 2; i++) this.r[i] += (spec.y[i] - this.r[i]) * (spec.ease || 0.18);
    this.s = spec; this.draw();
  };

  Chart.prototype.draw = function () {
    var s = this.s, g = this.g, el = this.el, w = el.clientWidth, h = el.clientHeight, dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    if (!s || !w || !h) return;
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) { el.width = Math.round(w * dpr); el.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.font = FONT; g.textBaseline = 'middle';
    var lo = this.r[0], hi = this.r[1], step = niceStep(hi - lo, Math.max(2, Math.min(5, h / 38))), dec = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    var lab = [], v; for (v = Math.ceil(lo / step - 1e-6) * step; v <= hi + 1e-6; v += step) lab.push(v);
    var L = Math.max.apply(null, lab.map(function (q) { return g.measureText(ARES.fmt(q, dec)).width; }).concat(14)) + 9, R = 10, T = s.marks ? 18 : 9, B = 21;
    var X = function (x) { return L + (x - s.x[0]) / (s.x[1] - s.x[0]) * (w - L - R); }, Y = function (y) { return T + (hi - y) / (hi - lo) * (h - T - B); };

    g.lineWidth = 1; g.strokeStyle = C.grid; g.fillStyle = C.ink3; g.textAlign = 'right';
    lab.forEach(function (q) { var y = Math.round(Y(q)) + 0.5; g.beginPath(); g.moveTo(L, y); g.lineTo(w - R, y); g.stroke(); g.fillText(ARES.fmt(q, dec), L - 7, y); });
    s.xTicks.forEach(function (t, i) { var x = X(t[0]); g.textAlign = i === 0 && x < L + 12 ? 'left' : i === s.xTicks.length - 1 && x > w - 40 ? 'right' : 'center'; g.fillText(t[1], x, h - 8); });

    g.save(); g.beginPath(); g.rect(L, T - 6, w - L - R + 6, h - T - B + 12); g.clip();
    (s.marks || []).forEach(function (m) { g.strokeStyle = '#46545a'; g.beginPath(); g.moveTo(X(m.x), T); g.lineTo(X(m.x), h - B); g.stroke(); });
    (s.limits || []).forEach(function (m) { if (m.v > hi || m.v < lo) return; g.setLineDash([6, 4]); g.lineWidth = 1.5; g.strokeStyle = C.ink3; g.beginPath(); g.moveTo(L, Y(m.v)); g.lineTo(w - R, Y(m.v)); g.stroke(); g.setLineDash([]); });
    s.series.forEach(function (q) {
      if (q.band && q.band.length > 1) {
        g.globalAlpha = 0.2; g.fillStyle = q.color; g.beginPath();
        q.band[0].forEach(function (p, i) { i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])); });
        q.band[1].slice().reverse().forEach(function (p) { g.lineTo(X(p[0]), Y(p[1])); }); g.closePath(); g.fill(); g.globalAlpha = 1;
      }
      if (!q.pts.length) return;
      var line = function () { var pen = false; g.beginPath(); q.pts.forEach(function (p) { if (p[1] == null) { pen = false; return; } pen ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])); pen = true; }); };
      if (s.fill) { line(); g.lineTo(X(q.pts[q.pts.length - 1][0]), Y(lo)); g.lineTo(X(q.pts[0][0]), Y(lo)); g.closePath(); g.globalAlpha = 0.12; g.fillStyle = q.color; g.fill(); g.globalAlpha = 1; }
      line(); g.lineWidth = 2; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = q.color; g.stroke();
    });
    g.restore();
    if (s.dot) s.series.forEach(function (q) { var p = q.pts[q.pts.length - 1]; if (!p || p[1] == null) return; g.beginPath(); g.arc(X(p[0]), Y(p[1]), 5.5, 0, 7); g.fillStyle = C.panel; g.fill(); g.beginPath(); g.arc(X(p[0]), Y(p[1]), 4, 0, 7); g.fillStyle = q.color; g.fill(); });

    g.fillStyle = C.ink2;
    var used = [];
    (s.limits || []).slice().sort(function (p, q) { return q.v - p.v; }).forEach(function (m) {
      if (m.v > hi || m.v < lo) return;
      var text = m.name + ' ' + ARES.fmt(m.v, m.v % 1 ? 1 : 0), tw = g.measureText(text).width, y = Y(m.v) - 11; if (y < 8 || used.some(function (u) { return Math.abs(u - y) < 16; })) y = Y(m.v) + 11; used.push(y);
      g.globalAlpha = 0.82; g.fillStyle = C.panel; g.fillRect(L + 3, y - 8, tw + 6, 16); g.globalAlpha = 1; g.fillStyle = C.ink2; g.textAlign = 'left'; g.fillText(text, L + 6, y);
    });
    var end = -99; g.textAlign = 'center';
    (s.marks || []).forEach(function (m) { var tw = g.measureText(m.name).width / 2, x = Math.max(end + 5 + tw, Math.min(X(m.x), w - R - tw)); if (x + tw > w) return; g.fillText(m.name, x, 8); end = x + tw; });

    /* hover */
    if (this.at == null || !s.series[0] || !s.series[0].pts.length) { this.tip.hidden = true; return; }
    var xv = s.x[0] + (this.at - L) / (w - L - R) * (s.x[1] - s.x[0]), best = null, html = [];
    s.series.forEach(function (q) {
      var i = near(q.pts, xv); if (i < 0 || q.pts[i][1] == null) return; var p = q.pts[i]; if (best == null) best = p[0];
      g.beginPath(); g.arc(X(p[0]), Y(p[1]), 4, 0, 7); g.fillStyle = q.color; g.fill(); g.strokeStyle = C.panel; g.lineWidth = 2; g.stroke();
      html.push([q, p[1]]);
    });
    if (best == null) return;
    g.strokeStyle = C.ink3; g.lineWidth = 1; g.beginPath(); g.moveTo(X(best), T); g.lineTo(X(best), h - B); g.stroke();
    this.tip.textContent = ''; var hd = document.createElement('div'); hd.textContent = s.xName(best); hd.style.color = C.ink2; this.tip.appendChild(hd);
    html.forEach(function (q) { var d = document.createElement('div'), k = document.createElement('i'), b = document.createElement('b'); k.style.cssText = 'display:inline-block;width:12px;height:3px;vertical-align:middle;margin-right:6px;background:' + q[0].color; b.textContent = ARES.fmt(q[1], s.digits) + ' ' + s.unit; d.append(k, q[0].name + ' ', b); this.tip.appendChild(d); }, this);
    this.tip.hidden = false; var tw = this.tip.offsetWidth, tx = X(best) + 12; this.tip.style.left = (tx + tw > w ? Math.max(0, X(best) - tw - 12) : tx) + 'px'; this.tip.style.top = '2px';
  };

  function near(pts, x) {
    if (!pts.length) return -1; var a = 0, b = pts.length - 1;
    while (b - a > 1) { var m = (a + b) >> 1; pts[m][0] < x ? a = m : b = m; }
    return Math.abs(pts[a][0] - x) < Math.abs(pts[b][0] - x) ? a : b;
  }

  /* ---------- machine health gauge (SVG, 240 degrees) ---------- */
  ARES.drawGauge = function (svg, v, color) {
    var arc = function (a, b, R) { var P = function (q) { var t = (150 + 240 * q) * Math.PI / 180; return (100 + R * Math.cos(t)).toFixed(2) + ' ' + (98 + R * Math.sin(t)).toFixed(2); }; return 'M' + P(a) + 'A' + R + ' ' + R + ' 0 ' + ((b - a) * 240 > 180 ? 1 : 0) + ' 1 ' + P(b); };
    if (!svg.firstChild) {
      var m = ARES.config.limits.machine, z = [[0, m.crit, C.critical], [m.crit, m.degraded, C.serious], [m.degraded, m.warn, C.warning], [m.warn, 100, C.good]];
      svg.innerHTML = z.map(function (q) { return '<path fill="none" stroke-width="4" stroke="' + q[2] + '" d="' + arc(q[0] / 100 + (q[0] ? 0.004 : 0), q[1] / 100 - (q[1] < 100 ? 0.004 : 0), 90) + '"/>'; }).join('') +
        '<path fill="none" stroke-width="15" stroke="' + C.lift + '" d="' + arc(0, 1, 77) + '"/><path id="gFill" fill="none" stroke-width="15"/>';
    }
    var f = svg.lastChild; f.setAttribute('d', v == null ? '' : arc(0, Math.max(0.004, v / 100), 77)); f.setAttribute('stroke', color);
  };

  /* ---------- bearing dial: health ring around a front view of the bearing ---------- */
  var PITS = []; for (var i = 0; i < 16; i++) PITS.push([Math.PI / 2 + (((i * 7) % 16) / 16 - 0.5) * 2.3, 0.5 + ((i * 5) % 7) / 7, (i * 3) % 5]);
  ARES.drawBearing = function (cv, health, color, temp, shaft, cage) {
    var g = cv.getContext('2d'), c = 138, k, t; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 276, 276); g.translate(c, c);
    var D = health == null ? 0 : 1 - health / 100, hot = ARES.clamp(((temp || 30) - 50) / 55, 0, 1);
    var arc = function (r, w, col, a, b) { g.beginPath(); g.arc(0, 0, r, a || 0, b == null ? 6.2832 : b); g.lineWidth = w; g.strokeStyle = col; g.lineCap = 'butt'; g.stroke(); };
    arc(128, 14, C.lift); if (health != null) arc(128, 14, color, -Math.PI / 2, -Math.PI / 2 + 6.2832 * health / 100);
    var mix = function (a, b) { return Math.round(a + (b - a) * hot); };
    arc(101, 22, 'rgb(' + mix(150, 226) + ',' + mix(162, 92) + ',' + mix(166, 50) + ')'); arc(91.5, 3, '#e4ebec');
    PITS.forEach(function (p, i) {                                  // spalls grow in the loaded zone
      var s = ARES.clamp(D * 20 - i, 0, 1); if (!s) return;
      g.beginPath(); g.ellipse(92 * Math.cos(p[0]), 92 * Math.sin(p[0]), 3 + 7 * p[1] * s * (0.5 + D), 2.5 + 5 * s * (0.4 + D), p[0] + Math.PI / 2, 0, 7); g.fillStyle = '#1a1512'; g.fill();
    });
    arc(46, 20, '#9aa7ab'); arc(56.5, 3, '#e4ebec');
    arc(74, 5, '#9a6c33');
    for (k = 0; k < 7; k++) {
      t = k / 7 * 6.2832 - cage; var x = 74 * Math.cos(t), y = 74 * Math.sin(t), q = g.createRadialGradient(x - 5, y - 6, 1, x, y, 16);
      q.addColorStop(0, '#fff'); q.addColorStop(0.35, '#c2cdd0'); q.addColorStop(1, '#4d585c'); g.beginPath(); g.arc(x, y, 15.5, 0, 7); g.fillStyle = q; g.fill();
    }
    g.beginPath(); g.arc(0, 0, 35, 0, 7); g.fillStyle = '#58656a'; g.fill();
    g.save(); g.rotate(-shaft); g.fillStyle = '#20282b'; g.fillRect(24, -6, 14, 12); g.restore();
  };

  ARES.Chart = Chart;
})(globalThis.ARES = globalThis.ARES || {});
