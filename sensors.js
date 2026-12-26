/* ARES 2.0 | sensors.js
 * Turns the model's true state into what the real sensors would report:
 * same resolution, same noise floor. Noise comes from a seeded generator,
 * so every run repeats exactly, and it can be switched off. */
(function (ARES) {
  'use strict';

  function SensorModel(seed) { this.seed = this.s = seed || 2026; this.noise = true; }
  SensorModel.prototype.reset = function () { this.s = this.seed; };
  SensorModel.prototype.rand = function () {              // mulberry32
    var t = this.s += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  SensorModel.prototype.gauss = function () {
    if (!this.noise) return 0;
    return Math.sqrt(-2 * Math.log(1 - this.rand())) * Math.cos(2 * Math.PI * this.rand());
  };

  /* One reading set. Field names match the serial frame from the Arduino. */
  SensorModel.prototype.read = function (model) {
    var s = this, q = function (v, step) { return Math.round(v / step) * step; };
    var rpm = model.rpm(), vib = {}, band = {}, temp = {};
    ['A', 'B'].forEach(function (id) {
      var c = model.vibration(id), live = rpm > 60 ? 1 : 0;
      vib[id] = Math.max(0, c.rms * (1 + 0.012 * s.gauss()) + live * 0.02 * s.gauss());   // MPU6050
      band[id] = Math.max(0, c.bpfo.v * (1 + 0.02 * s.gauss()) + live * 0.025 * s.gauss());
    });
    ['M', 'A', 'B'].forEach(function (id) { temp[id] = q(model.T[id] + 0.03 * s.gauss(), 0.0625); }); // DS18B20
    return {
      source: 'sim', t: model.t, hours: model.hours,
      state: model.tripped ? 'tripped' : model.on ? 'run' : 'stop', trip: model.tripped,
      set: model.on ? model.setRpm : 0,
      rpm: rpm > 5 ? Math.round(rpm + 2.5 * s.gauss()) : 0,                                 // IR, one mark per turn
      vib: vib, band: band, temp: temp, amb: ARES.config.thermal.ambientC,
      amps: Math.max(0, q(model.amps + (model.on ? 0.03 * s.gauss() : 0), 0.01)),           // ACS712, averaged
      volts: model.volts
    };
  };

  /* Accelerometer spectrum: build 0.5 s of waveform at 1 kHz, window it, FFT it. */
  var N = 512, FS = 1000;
  SensorModel.prototype.spectrum = function (model, id) {
    var c = model.vibration(id), re = new Float64Array(N), im = new Float64Array(N), i, k;
    var parts = [c.x1, c.x2, c.bpfo, c.bpfo2].filter(function (x) { return x.f > 0 && x.f < 260; });
    var floor = c.floor.v;
    for (i = 0; i < N; i++) {
      var t = model.t + i / FS, v = 0.5 * floor * this.gauss();
      for (k = 0; k < parts.length; k++) v += Math.SQRT2 * parts[k].v * Math.sin(2 * Math.PI * parts[k].f * t + k);
      re[i] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    }
    fft(re, im);
    var out = [], df = FS / N;
    for (i = 0; i * df <= 280; i++) out.push([i * df, 4 * Math.hypot(re[i], im[i]) / N / Math.SQRT2]);
    return { bins: out, fr: model.rpm() / 60 };
  };

  function fft(re, im) {
    var n = re.length, i, j = 0, len, k;
    for (i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var a = re[i]; re[i] = re[j]; re[j] = a; }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len;
      for (i = 0; i < n; i += len) for (k = 0; k < len / 2; k++) {
        var c = Math.cos(ang * k), s = Math.sin(ang * k), u = i + k, w = u + len / 2;
        var x = re[w] * c - im[w] * s, y = re[w] * s + im[w] * c;
        re[w] = re[u] - x; im[w] = im[u] - y; re[u] += x; im[u] += y;
      }
    }
  }

  ARES.SensorModel = SensorModel;
})(globalThis.ARES = globalThis.ARES || {});
