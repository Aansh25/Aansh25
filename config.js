/* ARES 2.0 | config.js
 * Every physical constant, alarm limit and display setting lives here.
 * Change the rig, change this file; nothing else holds a magic number. */
(function (ARES) {
  'use strict';

  ARES.config = {
    /* 12 V brushed DC motor (775 class) driving a small centrifugal pump */
    motor: {
      supplyV: 12,        // V
      R20: 0.22,          // ohm, armature resistance at 20 C
      alphaCu: 0.0039,    // 1/K, copper temperature coefficient
      Ke: 0.0315,         // V.s/rad (equals Kt in N.m/A)
      J: 1.0e-3,          // kg.m2, rotor + coupling + shaft + impeller
      frictionNm: 0.008,  // N.m, brush and windage drag
      driverLimitA: 12,   // A, current limit of the motor driver
      ratedRpm: 3000,     // reference speed for every scaling law
      minRpm: 1000, maxRpm: 3000, defaultRpm: 2800,
      rampRpmPerS: 600,   // soft start
      kp: 0.04, ki: 0.15  // speed controller, V per rad/s and V per rad
    },

    pump: {
      torqueNm: 0.170,    // N.m at rated speed, torque follows speed squared
      flowLpm: 30,        // L/min at rated speed, flow follows speed
      headM: 6            // m at rated speed, head follows speed squared
    },

    /* 608 deep-groove ball bearing, one each side of the shaft */
    bearing: {
      balls: 7, ballDia: 3.97, pitchDia: 15.0,  // mm
      bore: 8,                                   // mm
      C: 3450,            // N, basic dynamic load rating
      aISO: 0.10,         // ISO 281 life factor for heavy contamination (silt, damp)
      mu0: 0.0015,        // friction coefficient, new and greased
      muWear: 61,         // friction grows as 1 + muWear * damage^2 + muDry * grease loss
      muDry: 28,
      dryWear: 5,         // wear runs (1 + dryWear * grease loss) times faster
      k: 4,               // shape of the damage curve (slow start, fast finish)
      load: {             // N, static part + hydraulic part at rated speed
        A: { stat: 60, hyd: 160 },  // pump end, carries the overhung impeller
        B: { stat: 70, hyd: 90 }    // motor end
      },
      startDamage: { A: 0.05, B: 0.03 }          // light running-in wear
    },

    thermal: {
      ambientC: 30,
      motor: { Rth: 3.0, C: 200, ironW: 1.5 },   // K/W, J/K, W
      bearing: { Rth: 3.6, C: 67, fromMotor: 0.18 }
    },

    /* Three clocks. Motor dynamics always run in real time. */
    time: {
      dt: 0.002,          // s, integration step
      thermalX: 40,       // heating shown 40 times faster than real
      hoursPerSec: 5      // default bearing ageing: 1 s = 5 operating hours
    },

    trip: { amps: 11.5, seconds: 2.5 },

    /* Alarm limits. Vibration uses ISO 10816-1 Class I (machines under 15 kW). */
    limits: {
      vib:       { good: 0.71, warn: 1.8, crit: 4.5 },  // mm/s RMS
      motorC:    { good: 60, warn: 75, crit: 95 },
      bearingC:  { good: 50, warn: 70, crit: 90 },
      band:      { good: 0.25, warn: 0.9, crit: 2.3 },  // mm/s RMS at the bearing defect frequency
      amps:      { good: 1.23, warn: 1.4, crit: 1.7 },  // times the normal current at this speed
      lowAmps:   { good: 0.9, warn: 0.72, crit: 0.45 },
      excessC:   { warn: 10, crit: 60 },                // bearing heat that wear does not explain, K
      rpmDev:    { good: 1.0, warn: 3.0, crit: 8.0 },   // % away from set speed
      bearing:   { warn: 70, crit: 40 },                // % health
      machine:   { warn: 80, degraded: 60, crit: 40 },  // % health
      rulH:      { warn: 300, crit: 100 }               // hours to failure
    },

    /* Real rig: how far a reading may move from its own healthy baseline.
     * Temperatures also stay under the fixed limits above. */
    rig: {
      vib:      { good: 0.3, warn: 1.4, crit: 4.0 },    // mm/s above baseline
      band:     { good: 0.15, warn: 0.8, crit: 2.2 },
      motorC:   { good: 5, warn: 15, crit: 35 },        // C above baseline
      bearingC: { good: 3, warn: 10, crit: 25 },
      amps:     { good: 1.15, warn: 1.4, crit: 1.8 },   // times baseline
      lowAmps:  { good: 0.85, warn: 0.7, crit: 0.45 }
    },

    /* Machine health = 100 - points lost by each reading */
    health: {
      atWarn: 20,         // points a reading loses at its warning limit
      atCrit: 60,         // and at its critical limit
      most: 80            // the most one reading can lose
    },

    dutyHoursPerDay: 6    // used to turn hours into irrigation days
  };

  ARES.SEVERITY = { mild: 0.35, moderate: 0.65, severe: 1.0 };

  ARES.FAULTS = {
    clog:   { name: 'Clogged impeller',  note: 'Silt drags on the impeller. Current rises, flow drops, speed sags when the supply runs out of volts.' },
    dry:    { name: 'Dry running',       note: 'Air in the suction line. Current falls, flow stops, broadband vibration rises.' },
    align:  { name: 'Shaft misalignment', note: 'Coupling out of line. Vibration appears at twice shaft speed and both bearings carry more load.' },
    lube:   { name: 'Grease loss',       note: 'Bearings run dry. Friction and heat rise and wear speeds up.' },
    supply: { name: 'Low supply voltage', note: 'Weak, fluctuating feeder. The motor cannot hold its set speed.' }
  };

  /* Bearing defect frequencies as multiples of shaft speed */
  var b = ARES.config.bearing, g = b.ballDia / b.pitchDia;
  ARES.ORDERS = {
    bpfo: b.balls / 2 * (1 - g),   // outer race
    bpfi: b.balls / 2 * (1 + g),   // inner race
    ftf: 0.5 * (1 - g)             // cage, i.e. how fast the balls orbit
  };

  /* Damage D (0 new, 1 seized) against life fraction x (0 new, 1 end of life) */
  var E = Math.exp(b.k) - 1;
  ARES.damageFromLife = function (x) { return (Math.exp(b.k * x) - 1) / E; };
  ARES.lifeFromDamage = function (D) { return Math.log(1 + Math.max(0, D) * E) / b.k; };
  ARES.lifeSlope = function (D) { return E / (b.k * (1 + Math.max(0, D) * E)); }; // dx/dD

  /* Modified rating life in hours: aISO (C/P)^3 million revolutions */
  ARES.ratingLifeHours = function (P, rpm) {
    return b.aISO * Math.pow(b.C / P, 3) * 1e6 / (60 * Math.max(rpm, 1));
  };
  /* Grease life halves for every 15 C above 70 C */
  ARES.heatFactor = function (T) { return Math.pow(2, Math.max(0, T - 70) / 15); };
  ARES.bearingLoad = function (id, r) { return b.load[id].stat + b.load[id].hyd * r * r; };
  /* Friction coefficient and friction torque, M = 0.5 mu P d (N.m) */
  ARES.frictionTorque = function (P, D, dry) {
    return 0.5 * b.mu0 * (1 + b.muWear * D * D + b.muDry * dry) * P * b.bore / 1000;
  };
  ARES.expectedAmps = function (r) {
    var c = ARES.config;
    return (c.pump.torqueNm * r * r + c.motor.frictionNm + 0.002) / c.motor.Ke;
  };
  ARES.clamp = function (v, a, z) { return v < a ? a : v > z ? z : v; };
})(globalThis.ARES = globalThis.ARES || {});
