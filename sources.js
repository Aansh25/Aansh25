/* ARES 2.0 | sources.js
 * Two interchangeable data sources. Each one calls onFrame(frame) ten times a
 * second or slower with the same fields, so nothing downstream knows or cares
 * where a reading came from. */
(function (ARES) {
  'use strict';
  var cfg = ARES.config;

  /* ---------- simulated pump ---------- */
  function SimSource(onFrame) {
    this.kind = 'sim'; this.onFrame = onFrame;
    this.model = new ARES.PumpModel(); this.sensors = new ARES.SensorModel();
    this.acc = 0; this.n = 0;
  }
  SimSource.prototype.tick = function (sec) {
    var dt = cfg.time.dt;
    this.acc = Math.min(this.acc + sec, 0.5);        // drop time if the tab was asleep
    while (this.acc >= dt) {
      this.acc -= dt; this.model.step(dt);
      if (++this.n % 50 === 0) this.onFrame(this.sensors.read(this.model));
    }
  };
  SimSource.prototype.start = function () { this.model.start(); };
  SimSource.prototype.stop = function () { this.model.stop(); };
  SimSource.prototype.reset = function () { this.model.reset(); this.sensors.reset(); this.acc = this.n = 0; };
  SimSource.prototype.setRpm = function (v) { this.model.setRpm = v; };
  SimSource.prototype.setFault = function (k, sev) { this.model.cmd[k] = sev; };

  /* ---------- Arduino over USB (Web Serial, Chrome or Edge) ----------
   * Frame: $ARES,ms,state,set,rpm,vA,vB,bA,bB,tM,tA,tB,amps*CS
   *   state 0 stopped, 1 running, 2 tripped. vX vibration mm/s RMS, bX the part
   *   of it at the outer-race frequency, tX deg C. Empty field = sensor absent.
   *   CS = XOR of every character between $ and *, two hex digits.          */
  function SerialSource(onFrame, onStatus) {
    this.kind = 'arduino'; this.onFrame = onFrame; this.onStatus = onStatus || function () {};
    this.buf = ''; this.hours = 0; this.lastMs = null; this.amb = null; this.good = this.bad = 0; this.port = null;
    this.set = cfg.motor.defaultRpm;
  }
  SerialSource.supported = function () { return typeof navigator !== 'undefined' && 'serial' in navigator; };

  SerialSource.parse = function (line) {
    var m = /^\$(ARES,[^*]*)\*([0-9A-F]{2})$/i.exec(line.trim());
    if (!m) return null;
    var cs = 0, i;
    for (i = 0; i < m[1].length; i++) cs ^= m[1].charCodeAt(i);
    if (cs !== parseInt(m[2], 16)) return null;
    var v = m[1].split(',').slice(1).map(function (x) { return x === '' || !isFinite(+x) ? null : +x; });
    if (v.length !== 12 || v[0] == null || v[3] == null) return null;
    return { ms: v[0], state: ['stop', 'run', 'tripped'][v[1]] || 'stop', set: v[2] || 0, rpm: v[3],
      vib: { A: v[4], B: v[5] }, band: { A: v[6], B: v[7] }, temp: { M: v[8], A: v[9], B: v[10] }, amps: v[11] || 0 };
  };

  SerialSource.prototype.feed = function (text) {
    this.buf += text;
    var lines = this.buf.split('\n'), self = this;
    this.buf = lines.pop().slice(-300);
    lines.forEach(function (l) {
      if (!l.trim()) return;
      var f = SerialSource.parse(l);
      if (!f) { self.bad++; return; }
      self.good++;
      var gap = self.lastMs == null || f.ms < self.lastMs ? 0 : Math.min(2000, f.ms - self.lastMs);
      self.lastMs = f.ms;
      if (f.state === 'run') self.hours += gap / 3.6e6;
      if (self.amb == null) {                         // cold rig: coolest probe is ambient
        var t = [f.temp.M, f.temp.A, f.temp.B].filter(function (x) { return x != null; });
        if (t.length) self.amb = Math.min.apply(null, t);
      }
      f.source = 'arduino'; f.t = f.ms / 1000; f.hours = self.hours; f.amb = self.amb == null ? cfg.thermal.ambientC : self.amb; f.volts = null;
      f.trip = f.state === 'tripped' ? 'Drive tripped' : null;
      self.onFrame(f);
    });
  };

  SerialSource.prototype.connect = function () {
    var self = this;
    return navigator.serial.requestPort().then(function (port) {
      return port.open({ baudRate: 115200 }).then(function () {
        self.port = port; self.onStatus('Connected. Waiting for the first frame.');
        self.beat = setInterval(function () { self.send('HB'); }, 1000);   // sketch stops the motor if this ends
        self.read();
      });
    });
  };
  SerialSource.prototype.read = async function () {
    var dec = new TextDecoder();
    try {
      this.reader = this.port.readable.getReader();
      for (;;) { var r = await this.reader.read(); if (r.done) break; this.feed(dec.decode(r.value, { stream: true })); }
    } catch (e) { this.onStatus('Link lost. Check the USB cable, then connect again.'); }
    this.close();
  };
  SerialSource.prototype.close = async function () {
    clearInterval(this.beat);
    var p = this.port; this.port = null;
    if (!p) return;
    try { if (this.reader) { await this.reader.cancel().catch(function () {}); this.reader.releaseLock(); } await p.close(); } catch (e) { /* already closed */ }
  };
  SerialSource.prototype.send = async function (cmd) {
    if (!this.port || !this.port.writable) return;
    var w = this.port.writable.getWriter();
    try { await w.write(new TextEncoder().encode(cmd + '\n')); } catch (e) { /* reader reports the loss */ } finally { w.releaseLock(); }
  };
  SerialSource.prototype.tick = function () {};
  SerialSource.prototype.start = function () { this.live = true; this.send('RUN ' + this.set); };
  SerialSource.prototype.stop = function () { this.live = false; this.send('STOP'); };
  SerialSource.prototype.reset = function () { this.live = false; this.send('RESET'); this.hours = 0; this.amb = null; };
  SerialSource.prototype.setRpm = function (v) { this.set = v; if (this.live) this.send('RUN ' + v); };

  ARES.SimSource = SimSource;
  ARES.SerialSource = SerialSource;
})(globalThis.ARES = globalThis.ARES || {});
