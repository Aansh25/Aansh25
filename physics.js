/* ARES 2.0 | physics.js
 * Deterministic model of the rig: DC motor -> coupling -> bearing B -> shaft
 * -> bearing A -> centrifugal pump. No random numbers in this file. */
(function (ARES) {
  'use strict';
  var cfg = ARES.config, m = cfg.motor, p = cfg.pump, br = cfg.bearing, th = cfg.thermal;
  var RPM = 60 / (2 * Math.PI), clamp = ARES.clamp;

  function PumpModel() { this.reset(); }

  PumpModel.prototype.reset = function () {
    this.t = 0; this.hours = 0;
    this.w = 0; this.ref = 0; this.integ = 0;       // rad/s, rad/s, rad
    this.amps = 0; this.volts = 0;
    this.on = false; this.tripped = null; this.overT = 0;
    this.setRpm = m.defaultRpm;
    this.hoursPerSec = cfg.time.hoursPerSec;
    this.life = { A: ARES.lifeFromDamage(br.startDamage.A), B: ARES.lifeFromDamage(br.startDamage.B) };
    this.T = { M: th.ambientC, A: th.ambientC, B: th.ambientC };
    this.cmd = { clog: 0, dry: 0, align: 0, lube: 0, supply: 0 };   // requested severity
    this.f = { clog: 0, dry: 0, align: 0, lube: 0, supply: 0 };     // actual, builds up over ~1.5 s
  };

  PumpModel.prototype.start = function () { if (!this.tripped) this.on = true; };
  PumpModel.prototype.stop = function () { this.on = false; this.ref = 0; this.integ = 0; };
  PumpModel.prototype.damage = function (id) { return Math.min(1, ARES.damageFromLife(this.life[id])); };
  PumpModel.prototype.addDamage = function (id, d) {
    this.life[id] = ARES.lifeFromDamage(clamp(this.damage(id) + d, 0, 1));
  };
  PumpModel.prototype.replaceBearings = function () {
    this.life.A = this.life.B = ARES.lifeFromDamage(0.01);
    this.tripped = null; this.overT = 0;
  };
  PumpModel.prototype.rpm = function () { return this.w * RPM; };

  /* Slow torque wander from ball skidding, air slugs or a weak feeder.
   * A sum of unrelated sine waves: irregular to look at, fully repeatable. */
  PumpModel.prototype.wander = function (phase) {
    var t = this.t;
    return 0.5 * Math.sin(4.4 * t + phase) + 0.3 * Math.sin(10.2 * t + 1 + phase) + 0.2 * Math.sin(1.9 * t + 2 * phase);
  };

  /* Radial load on a bearing, N */
  PumpModel.prototype.load = function (id, r, D) {
    var f = this.f;
    return ARES.bearingLoad(id, r) * (1 + 0.6 * f.align) * (1 + 0.2 * f.clog) * (1 + 0.25 * D);
  };

  /* Friction torque of one bearing: M = 0.5 mu P d, N.m */
  PumpModel.prototype.bearingTorque = function (id, r, D) {
    return ARES.frictionTorque(this.load(id, r, D), D, this.f.lube);
  };

  PumpModel.prototype.step = function (dt) {
    var self = this, f = this.f, k, r = this.w * RPM / m.ratedRpm;
    this.t += dt;
    for (k in f) f[k] += (this.cmd[k] - f[k]) * dt / 1.5;

    /* 1. Load torque on the shaft */
    var DA = this.damage('A'), DB = this.damage('B');
    var tA = this.bearingTorque('A', r, DA), tB = this.bearingTorque('B', r, DB);
    var tHyd = p.torqueNm * r * r * (1 - 0.8 * f.dry + 0.35 * f.dry * this.wander(0)) + 0.16 * f.clog * r;
    var tFric = m.frictionNm + 0.012 * f.align
      + tA * (1 + 0.6 * DA * this.wander(1)) + tB * (1 + 0.6 * DB * this.wander(2));
    if (DA >= 1 || DB >= 1) tFric += 0.6;           // seized
    var tLoad = tHyd + tFric;

    /* 2. Speed controller and armature circuit */
    var R = m.R20 * (1 + m.alphaCu * (this.T.M - 20));
    var Vs = m.supplyV - 3.4 * Math.sqrt(f.supply) - 0.9 * f.supply * this.wander(3);
    if (this.on) {
      var target = this.setRpm / RPM, ramp = m.rampRpmPerS / RPM * dt;
      this.ref += clamp(target - this.ref, -ramp, ramp);
      var e = this.ref - this.w;
      var V = m.Ke * this.ref + m.kp * e + m.ki * this.integ;
      var Vc = clamp(V, 0, Vs);
      if (V === Vc || (V > Vs && e < 0)) this.integ += e * dt;   // anti-windup
      this.integ = clamp(this.integ, -20, 20);
      this.amps = clamp((Vc - m.Ke * this.w) / R, 0, m.driverLimitA);
      this.volts = m.Ke * this.w + this.amps * R;
    } else { this.amps = 0; this.volts = 0; }

    /* 3. Newton's second law for the rotor */
    this.w = Math.max(0, this.w + (m.Ke * this.amps - (this.w > 0 ? tLoad : Math.min(tLoad, m.Ke * this.amps))) / m.J * dt);

    /* 4. Heat balance, first order for each body */
    var ht = dt * cfg.time.thermalX, amb = th.ambientC;
    var RthM = th.motor.Rth / (0.5 + 0.5 * Math.min(1, r));      // shaft fan
    var qM = this.amps * this.amps * R + (this.w > 1 ? th.motor.ironW : 0);
    this.T.M += (qM - (this.T.M - amb) / RthM) / th.motor.C * ht;
    var heat = { A: tA * this.w + 8 * f.dry * r, B: tB * this.w };
    ['A', 'B'].forEach(function (id) {
      var sink = amb + (id === 'B' ? th.bearing.fromMotor : th.bearing.fromMotor / 3) * (self.T.M - amb);
      self.T[id] += (heat[id] - (self.T[id] - sink) / th.bearing.Rth) / th.bearing.C * ht;
    });

    /* 5. Bearing wear, only while turning */
    if (this.on && this.w > 5) {
      var dh = dt * this.hoursPerSec;
      this.hours += dh;
      this.life.A = Math.min(1, this.life.A + dh * this.wearRate('A'));
      this.life.B = Math.min(1, this.life.B + dh * this.wearRate('B'));
    }

    /* 6. Driver protection */
    this.overT = this.on && this.amps >= cfg.trip.amps ? this.overT + dt : 0;
    if (this.overT > cfg.trip.seconds) {
      this.tripped = DA >= 1 ? 'Bearing A seized' : DB >= 1 ? 'Bearing B seized' : 'Motor overcurrent';
      this.stop();
    }
  };

  /* Life fraction used per operating hour (ISO 281 + heat + grease) */
  PumpModel.prototype.wearRate = function (id) {
    var rpm = this.rpm(), P = this.load(id, rpm / m.ratedRpm, this.damage(id));
    return ARES.heatFactor(this.T[id]) * (1 + br.dryWear * this.f.lube) / ARES.ratingLifeHours(P, rpm);
  };

  /* Velocity components at a bearing housing, mm/s RMS */
  PumpModel.prototype.vibration = function (id) {
    var f = this.f, r = this.rpm() / m.ratedRpm, fr = this.rpm() / 60, a = id === 'A';
    var D = this.damage(id), Do = this.damage(a ? 'B' : 'A');
    var hit = function (d) { return 5.6 * Math.pow(d, 1.3) * r; };
    var defect = Math.hypot(hit(D), 0.25 * hit(Do));            // a quarter crosses the shaft
    var c = {
      x1: { f: fr, v: ((a ? 0.45 : 0.36) + (a ? 1.7 : 0.85) * f.clog + 1.0 * f.align) * r * r },
      x2: { f: 2 * fr, v: (0.15 + (a ? 2.4 : 3.0) * f.align) * r * r },
      bpfo: { f: ARES.ORDERS.bpfo * fr, v: 0.85 * defect },
      bpfo2: { f: 2 * ARES.ORDERS.bpfo * fr, v: 0.5 * defect },
      floor: { f: 0, v: (0.12 + (a ? 2.2 : 1.1) * f.dry + 0.5 * f.lube + 0.8 * D * D) * r }
    };
    c.rms = Math.hypot(c.x1.v, c.x2.v, c.bpfo.v, c.bpfo2.v, c.floor.v);
    return c;
  };

  PumpModel.prototype.flow = function () {
    var r = this.rpm() / m.ratedRpm, f = this.f;
    return p.flowLpm * r * (1 - 0.55 * f.clog) * (1 - 0.97 * f.dry);
  };

  /* What only the simulator knows. Shown for comparison, never fed to the diagnostics. */
  PumpModel.prototype.truth = function () {
    return { A: 100 * (1 - this.damage('A')), B: 100 * (1 - this.damage('B')), flow: this.flow() };
  };

  ARES.PumpModel = PumpModel;
})(globalThis.ARES = globalThis.ARES || {});
