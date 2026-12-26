/* ARES 2.0 | twin3d.js
 * The 3D pump set. Draws whatever view state it is handed, from either source:
 *   { rpm, amps, flow, temp:{M,A,B}, vib:{A,B}, health:{A,B}, dry } */
(function (ARES) {
  'use strict';
  var T = globalThis.THREE, SLOW = 50, SKY = '#20302f';          // rotation is shown 50 times slower than real

  function Twin(host) {
    this.host = host; this.ok = false; this.angle = 0; this.cage = 0; this.anchors = {}; this.hot = {};
    this.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try { this.gl = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch (e) { return; }
    this.ok = true;
    var gl = this.gl;
    this.dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    gl.setPixelRatio(this.dpr);
    gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap;
    gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.12;
    host.appendChild(gl.domElement);
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(30, 2, 0.1, 80);
    this.view('rig', true);
    this.build();
    this.orbit();
    var self = this;
    this.ro = new ResizeObserver(function () { self.resize(); }); this.ro.observe(host); this.resize();
  }

  var VIEWS = {
    rig:      { at: [1.15, 1.95, 0],  yaw: 0.5, pitch: 0.23, w: 12.9 },
    bearings: { at: [0.15, 1.4, 0],   yaw: 0.5, pitch: 0.3,  w: 5.2 },
    pump:     { at: [3.0, 1.75, 0],   yaw: 0.85, pitch: 0.18, w: 6.4 }
  };
  Twin.prototype.view = function (name, now) {
    var v = VIEWS[name]; this.goal = { at: new T.Vector3().fromArray(v.at), yaw: v.yaw, pitch: v.pitch, w: v.w };
    if (now) this.pose = { at: this.goal.at.clone(), yaw: v.yaw, pitch: v.pitch, w: v.w };
  };

  Twin.prototype.resize = function () {
    var w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.gl.setSize(w, h); this.gl.domElement.style.cssText = 'display:block;width:100%;height:100%';
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
  };

  Twin.prototype.orbit = function () {
    var el = this.gl.domElement, self = this, p = null;
    el.style.touchAction = 'pan-y'; el.style.cursor = 'grab';
    el.addEventListener('pointerdown', function (e) { p = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', function (e) {
      if (!p) return;
      self.goal.yaw = ARES.clamp(self.goal.yaw - (e.clientX - p[0]) * 0.006, -1.35, 1.5);
      self.goal.pitch = ARES.clamp(self.goal.pitch + (e.clientY - p[1]) * 0.004, 0.04, 1.2);
      p = [e.clientX, e.clientY];
    });
    ['pointerup', 'pointercancel'].forEach(function (k) { el.addEventListener(k, function () { p = null; }); });
  };

  /* ---------- scene ---------- */
  function streaks(n, a) {                       // moving-water texture
    var c = document.createElement('canvas'); c.width = 128; c.height = 64;
    var g = c.getContext('2d'); g.fillStyle = '#3f9fc4'; g.fillRect(0, 0, 128, 64);
    for (var i = 0; i < n; i++) {
      var y = (i * 37) % 64, x = (i * 53) % 128, w = 18 + (i * 29) % 46;
      g.fillStyle = 'rgba(225,246,255,' + (a * (0.4 + (i % 5) / 8)) + ')';
      g.fillRect(x, y, w, 1.6); g.fillRect(x - 128, y, w, 1.6);
    }
    var t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; return t;
  }
  function ring(R, r, depth, seg, from, to) {     // full ring, or an open one from angle to angle
    var s = new T.Shape();
    if (from != null) { s.absarc(0, 0, R, to, from, false); s.absarc(0, 0, r, from, to, true); s.closePath(); }
    else { s.absarc(0, 0, R, 0, Math.PI * 2); var h = new T.Path(); h.absarc(0, 0, r, 0, Math.PI * 2, true); s.holes.push(h); }
    var g = new T.ExtrudeGeometry(s, { depth: depth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: seg || 48 });
    g.translate(0, 0, -depth / 2); g.rotateY(Math.PI / 2); return g;    // axis along x
  }
  function pipe(pts, radius, bend) {             // straight runs with rounded corners
    var path = new T.CurvePath(), v = pts.map(function (p) { return new T.Vector3().fromArray(p); }), from = v[0];
    for (var i = 1; i < v.length; i++) {
      if (i === v.length - 1) { path.add(new T.LineCurve3(from, v[i])); break; }
      var a = v[i].clone().add(v[i - 1].clone().sub(v[i]).setLength(bend)), b = v[i].clone().add(v[i + 1].clone().sub(v[i]).setLength(bend));
      path.add(new T.LineCurve3(from, a)); path.add(new T.QuadraticBezierCurve3(a, v[i], b)); from = b;
    }
    return new T.TubeGeometry(path, 90, radius, 24, false);
  }

  Twin.prototype.build = function () {
    var self = this, sc = this.scene;

    /* dusk sky, also used as fog colour near the ground */
    var c = document.createElement('canvas'); c.width = 4; c.height = 256;
    var g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#0f171a'); gr.addColorStop(0.3, SKY); gr.addColorStop(1, SKY);
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    sc.background = new T.CanvasTexture(c); sc.background.colorSpace = T.SRGBColorSpace;
    sc.fog = new T.Fog(SKY, 17, 40);

    /* soft boxes for reflections */
    var env = new T.Scene(), box = function (w, h, x, y, z, k, col) {
      var b = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(k), side: T.DoubleSide }));
      b.position.set(x, y, z); b.lookAt(0, 0, 0); env.add(b);
    };
    env.background = new T.Color('#1b2628');
    box(9, 3, 0, 8, 3, 7, '#fff3df'); box(3, 7, -9, 3, 5, 3, '#cfe8ef'); box(3, 6, 9, 3, 4, 3.4, '#ffe2bd'); box(14, 1.2, 0, 1.4, 10, 1.6, '#dfeef0');
    var pm = new T.PMREMGenerator(this.gl); sc.environment = pm.fromScene(env, 0.03).texture; pm.dispose();

    var key = new T.DirectionalLight('#ffe6c4', 2.6); key.position.set(4.5, 8, 7); key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02;
    Object.assign(key.shadow.camera, { left: -8, right: 9, top: 7, bottom: -5, near: 1, far: 26 }); sc.add(key);
    var rim = new T.DirectionalLight('#8fd0e4', 1.3); rim.position.set(-6, 5, -7); sc.add(rim);
    sc.add(new T.HemisphereLight('#9fc0c4', '#3a2c20', 0.5));

    var mat = function (col, metal, rough, more) { return new T.MeshStandardMaterial(Object.assign({ color: col, metalness: metal, roughness: rough }, more)); };
    var paint = mat('#17707a', 0.25, 0.42), dark = mat('#2b3336', 0.5, 0.55), steel = mat('#c9d1d3', 0.95, 0.24), iron = mat('#5b676b', 0.7, 0.48);
    var bronze = mat('#c08a45', 0.9, 0.32, { side: T.DoubleSide }), glass = mat('#d9f2f6', 0.1, 0.06, { transparent: true, opacity: 0.2, depthWrite: false, side: T.DoubleSide });
    var add = function (geo, m, x, y, z, parent) {
      var o = new T.Mesh(geo, m); o.position.set(x || 0, y || 0, z || 0); o.castShadow = m !== glass; o.receiveShadow = true; (parent || sc).add(o); return o;
    };
    var cylX = function (r, len, r2) { var q = new T.CylinderGeometry(r2 == null ? r : r2, r, len, 48); q.rotateZ(-Math.PI / 2); return q; };
    var Y = 1.5;                                 // shaft height

    /* ground, furrows and crop rows */
    var soil = mat('#34291f', 0, 1), gnd = add(new T.PlaneGeometry(70, 50), soil, 0, -0.02, -8); gnd.rotation.x = -Math.PI / 2; gnd.castShadow = false;
    for (var i = 0; i < 9; i++) { var ridge = add(new T.CylinderGeometry(0.5, 0.5, 44, 10, 1, false, 0, Math.PI), soil, 0, -0.3, -3.6 - i * 1.7); ridge.rotation.z = Math.PI / 2; ridge.rotation.y = 0; ridge.rotation.order = 'ZYX'; ridge.castShadow = false; }
    var blades = [], n = 9;
    for (i = 0; i < n; i++) {
      var a = i / n * Math.PI * 2, rr = 0.2 + 0.16 * (i % 3), h1 = 0.55 + 0.2 * (i % 4), px = Math.cos(a), pz = Math.sin(a), wx = -pz * 0.035, wz = px * 0.035;
      blades.push(wx, 0, wz, -wx, 0, -wz, px * rr * 0.5, h1 * 0.8, pz * rr * 0.5, px * rr * 0.5 + wx, h1 * 0.72, pz * rr * 0.5 + wz, px * rr * 0.5 - wx, h1 * 0.72, pz * rr * 0.5 - wz, px * rr * 1.5, h1 * 0.86, pz * rr * 1.5);
    }
    var bg = new T.BufferGeometry(); bg.setAttribute('position', new T.Float32BufferAttribute(blades, 3)); bg.computeVertexNormals();
    var crop = new T.InstancedMesh(bg, mat('#5c8f3f', 0, 0.85, { side: T.DoubleSide }), 9 * 70), M = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), k = 0;
    for (i = 0; i < 9; i++) for (var j = 0; j < 70; j++) {
      var gx = -21 + j * 0.62 + 0.12 * Math.sin(j * 5.1 + i), s = gx > 5.0 && gx < 7.2 ? 0 : 0.85 + 0.35 * Math.abs(Math.sin(j * 12.9 + i * 78.2)); q.setFromAxisAngle(up, (j * 2.4 + i) % 6.28);
      M.compose(new T.Vector3(gx, 0.16, -3.6 - i * 1.7 + 0.08 * Math.cos(j * 3.3)), q, new T.Vector3(s, s, s)); crop.setMatrixAt(k++, M);
    }
    sc.add(crop);

    /* plinth and steel base frame */
    add(new T.BoxGeometry(9.0, 0.34, 2.7), mat('#8b8f8a', 0, 0.92), -0.75, 0.13, 0);
    [-0.62, 0.62].forEach(function (z) { add(new T.BoxGeometry(8.2, 0.16, 0.26), dark, -0.8, 0.38, z); });

    /* motor */
    this.motorMat = paint.clone();
    var mo = this.motor = new T.Group(); mo.position.set(-3.35, Y, 0); sc.add(mo);
    add(cylX(0.74, 2.0), this.motorMat, 0, 0, 0, mo);
    var fin = new T.BoxGeometry(1.86, 0.17, 0.035);
    for (i = 0; i < 30; i++) { a = i / 30 * Math.PI * 2; var f = add(fin, this.motorMat, 0, Math.sin(a) * 0.8, Math.cos(a) * 0.8, mo); f.rotation.x = -a + Math.PI / 2; }
    add(cylX(0.84, 0.16), dark, 1.06, 0, 0, mo); add(cylX(0.7, 0.14, 0.46), dark, 1.2, 0, 0, mo);
    add(cylX(0.86, 0.5, 0.88), dark, -1.2, 0, 0, mo); add(cylX(0.62, 0.06), iron, -1.47, 0, 0, mo);
    add(new T.BoxGeometry(0.7, 0.34, 0.56), dark, 0.05, 0.95, 0, mo); add(new T.BoxGeometry(0.76, 0.05, 0.62), iron, 0.05, 1.13, 0, mo);
    [-0.6, 0.6].forEach(function (x) { add(new T.BoxGeometry(0.34, 0.5, 1.5), dark, x, -0.86, 0, mo); });

    /* everything on the shaft */
    var sh = this.shaft = new T.Group(); sh.position.set(0, Y, 0); sc.add(sh);
    add(cylX(0.17, 5.3), steel, 0.35, 0, 0, sh);
    add(new T.BoxGeometry(2.1, 0.05, 0.07), dark, 0.2, 0.165, 0, sh);       // keyway makes the turning visible
    [[-1.95, iron], [-1.53, iron]].forEach(function (p) { add(cylX(0.4, 0.3), p[1], p[0], 0, 0, sh); });
    for (i = 0; i < 6; i++) { a = i / 6 * Math.PI * 2; add(new T.BoxGeometry(0.2, 0.17, 0.2), mat('#c8452f', 0, 0.6), -1.74, Math.sin(a) * 0.3, Math.cos(a) * 0.3, sh).rotation.x = -a; }

    /* two ball bearings in split housings */
    this.bearing = {};
    ['B', 'A'].forEach(function (id) {
      var grp = new T.Group(), x = id === 'A' ? 1.15 : -0.72; grp.position.set(x, Y, 0); sc.add(grp);
      /* front upper quarter cut away so the balls can be seen */
      var c0 = 1.42, c1 = -2.98, s = new T.Shape();
      s.moveTo(-1.0, -1.05); s.lineTo(1.0, -1.05); s.lineTo(1.0, -0.8); s.lineTo(0.82, -0.72); s.lineTo(0.82, 0); s.absarc(0, 0, 0.82, 0, c0, false);
      s.lineTo(0.62 * Math.cos(c0), 0.62 * Math.sin(c0)); s.absarc(0, 0, 0.62, c0, c1, true); s.lineTo(-0.82, 0.82 * Math.sin(c1)); s.lineTo(-0.82, -0.72); s.lineTo(-1.0, -0.8); s.closePath();
      var hg = new T.ExtrudeGeometry(s, { depth: 0.42, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 48 }); hg.translate(0, 0, -0.21); hg.rotateY(Math.PI / 2);
      var hm = paint.clone(), rm = steel.clone();
      add(hg, hm, 0, 0, 0, grp);
      add(ring(0.62, 0.5, 0.34, 48, 1.5, -3.06), rm, 0, 0, 0, grp);
      var inner = add(ring(0.34, 0.17, 0.34), steel, 0, 0, 0, grp), balls = new T.Group(); grp.add(balls);
      for (var b = 0; b < 7; b++) { var t = b / 7 * Math.PI * 2; add(new T.SphereGeometry(0.115, 24, 18), steel, 0, Math.sin(t) * 0.42, Math.cos(t) * 0.42, balls); }
      [-0.13, 0.13].forEach(function (cx) { var cg = new T.TorusGeometry(0.42, 0.022, 8, 48); cg.rotateY(Math.PI / 2); add(cg, bronze, cx, 0, 0, balls); });
      [-0.86, 0.86].forEach(function (z) { add(new T.CylinderGeometry(0.075, 0.075, 0.1, 6), steel, 0, -0.74, z, grp); });
      self.bearing[id] = { grp: grp, balls: balls, inner: inner, housing: hm, race: rm, x: x };
    });

    /* pump: spiral casing with a clear front cover */
    var pu = this.pump = new T.Group(); pu.position.set(2.72, Y, 0); sc.add(pu);
    var spiral = function (grow, neck) {
      var s = new T.Shape(), N = 144;
      for (var i = 0; i <= N; i++) { var u = i / N, an = -u * Math.PI * 2, R = 0.9 + grow + 0.36 * u; var X = R * Math.cos(an), YY = R * Math.sin(an); i ? s.lineTo(X, YY) : s.moveTo(X, YY); if (i === N) { s.lineTo(1.26 + grow, neck); s.lineTo(0.72 - grow, neck); s.lineTo(0.72 - grow, Math.sqrt(Math.max(0.02, Math.pow(0.9 + grow, 2) - Math.pow(0.72 - grow, 2)))); } }
      return s;
    };
    var ex = function (s, d, x, m) { var e = new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 24 }); e.rotateY(Math.PI / 2); return add(e, m, x, 0, 0, pu); };
    var wall = spiral(0.13, 1.42); wall.holes.push(new T.Path(spiral(0, 1.42).getPoints().reverse()));
    var tint = mat('#1f8a95', 0.1, 0.12, { transparent: true, opacity: 0.3, depthWrite: false, side: T.DoubleSide });
    ex(wall, 0.62, -0.32, tint).castShadow = true; ex(wall, 0.07, 0.29, paint); ex(spiral(0.13, 1.42), 0.09, -0.41, paint);
    var clear = glass.clone(); clear.opacity = 0.1; ex(spiral(0.1, 1.42), 0.02, 0.33, clear).castShadow = false;
    this.casingWater = ex(spiral(-0.01, 1.42), 0.6, -0.3, new T.MeshStandardMaterial({ color: '#3f9fc4', transparent: true, opacity: 0.3, roughness: 0.1, depthWrite: false }));
    this.casingWater.castShadow = false;
    for (i = 0; i < 10; i++) { a = i / 10 * Math.PI * 2 + 0.3; var R = 1.0 + 0.34 * ((1 - i / 10 + 0.95) % 1); add(cylX(0.05, 0.08), steel, 0.39, Math.sin(a) * R, -Math.cos(a) * R, pu); }
    [-0.55, 0.55].forEach(function (z) { add(new T.BoxGeometry(0.6, 0.55, 0.24), paint, 0, -1.12, z, pu); });

    var im = this.impeller = new T.Group(); im.position.set(0.02, 0, 0); pu.add(im);
    add(cylX(0.8, 0.05), bronze, -0.2, 0, 0, im); add(cylX(0.24, 0.46, 0.16), bronze, 0.0, 0, 0, im);
    for (i = 0; i < 6; i++) {
      var v = new T.Shape(), out = [], back = [];
      for (j = 0; j <= 14; j++) { var u = j / 14, ang = i / 6 * Math.PI * 2 - 1.15 * u, rad = 0.22 + 0.56 * u; out.push(new T.Vector2(rad * Math.cos(ang), rad * Math.sin(ang))); back.unshift(new T.Vector2((rad + 0.0) * Math.cos(ang - 0.045 / rad), rad * Math.sin(ang - 0.045 / rad))); }
      v.setFromPoints(out.concat(back)); var vg = new T.ExtrudeGeometry(v, { depth: 0.36, bevelEnabled: false }); vg.rotateY(Math.PI / 2); add(vg, bronze, -0.18, 0, 0, im);
    }

    /* pipework: clear pipe so the flow shows, steel flanges, open sump and outlet channel */
    var zD = -0.99, top = Y + 1.42;
    var suction = [[3.1, Y, 0], [4.5, Y, 0], [4.5, -0.5, 0]], disch = [[2.72, top, zD], [2.72, 3.7, zD], [6.1, 3.7, zD], [6.1, 2.75, zD]];
    this.water = [streaks(46, 0.75), streaks(46, 0.75), streaks(60, 1)];
    var wm = function (t, rx, ry) { t.repeat.set(rx, ry); return new T.MeshStandardMaterial({ map: t, transparent: true, opacity: 0.85, roughness: 0.2, metalness: 0 }); };
    this.wMat = [wm(this.water[0], 4, 2), wm(this.water[1], 8, 2), wm(this.water[2], 3, 2)];
    add(pipe(suction, 0.2, 0.42), this.wMat[0]); add(pipe(disch, 0.2, 0.42), this.wMat[1]);
    add(pipe(suction, 0.27, 0.42), glass); add(pipe(disch, 0.27, 0.42), glass);
    var flX = function (x, y, z) { add(ring(0.42, 0.26, 0.09), iron, x, y, z); }, flY = function (x, y, z) { var o = add(ring(0.42, 0.26, 0.09), iron, x, y, z); o.rotation.z = Math.PI / 2; };
    flX(3.12, Y, 0); flY(4.5, 0.75, 0); flY(2.72, top + 0.04, zD); flX(3.4, 3.7, zD); flX(5.35, 3.7, zD); flY(6.1, 2.8, zD);
    add(new T.BoxGeometry(0.1, 3.5, 0.1), dark, 4.95, 1.7, zD - 0.02); add(ring(0.33, 0.27, 0.14), dark, 4.95, 3.7, zD);

    this.jet = add(new T.CylinderGeometry(0.17, 0.23, 2.6, 20, 1, true), this.wMat[2], 6.1, 1.45, zD); this.jet.castShadow = false; this.water[2].rotation = Math.PI / 2;
    var con = mat('#74797a', 0, 0.95), pool = new T.MeshStandardMaterial({ color: '#2f7f9c', roughness: 0.08, metalness: 0.2 });
    add(ring(0.98, 0.86, 0.5), con, 4.5, 0.06, 0).rotation.z = Math.PI / 2; var su = add(new T.CircleGeometry(0.88, 40), pool, 4.5, 0.2, 0); su.rotation.x = -Math.PI / 2;
    [-0.62, 0.62].forEach(function (d) { add(new T.BoxGeometry(0.14, 0.36, 18), con, 6.1 + d, 0.1, -8.4); }); add(new T.BoxGeometry(1.38, 0.36, 0.14), con, 6.1, 0.1, 0.6);
    this.chan = streaks(40, 0.5); this.chan.repeat.set(9, 1);
    this.chanMat = new T.MeshStandardMaterial({ map: this.chan, roughness: 0.12, metalness: 0.1 }); var cw = add(new T.PlaneGeometry(18, 1.12), this.chanMat, 6.1, 0.235, -8.4); cw.rotation.set(-Math.PI / 2, 0, Math.PI / 2); cw.castShadow = false;

    /* label anchor points */
    this.anchors = { M: new T.Vector3(-3.3, Y + 1.2, 0), B: new T.Vector3(-0.72, Y - 1.05, 0.95), A: new T.Vector3(1.15, Y + 0.84, 0), P: new T.Vector3(2.75, Y - 0.95, 0.95) };
  };

  /* ---------- per frame ---------- */
  var glow = new T.Color('#ff4a14');
  function heat(m, t, from, to, k) { var h = ARES.clamp((t - from) / (to - from), 0, 1); m.emissive.copy(glow); m.emissiveIntensity = h * h * k; }

  Twin.prototype.frame = function (dt, s) {
    if (!this.ok) return;
    var p = this.pose, g = this.goal, k = 1 - Math.exp(-dt * 7), self = this;
    p.at.lerp(g.at, k); p.yaw += (g.yaw - p.yaw) * k; p.pitch += (g.pitch - p.pitch) * k; p.w += (g.w - p.w) * k;
    var half = Math.tan(this.cam.fov * Math.PI / 360), d = Math.max(p.w / (2 * half * this.cam.aspect), p.w * 0.38 / (2 * half));
    this.cam.position.set(p.at.x + d * Math.sin(p.yaw) * Math.cos(p.pitch), p.at.y + d * Math.sin(p.pitch), d * Math.cos(p.yaw) * Math.cos(p.pitch) + p.at.z);
    this.cam.lookAt(p.at);
    this.scene.fog.near = d + 5; this.scene.fog.far = d + 26;

    if (!this.still) {
      var dA = s.rpm / 60 / SLOW * 2 * Math.PI * dt; this.angle -= dA; this.cage -= dA * ARES.ORDERS.ftf; this.clock = (this.clock || 0) + dt;
    }
    this.shaft.rotation.x = this.impeller.rotation.x = this.angle;
    ['A', 'B'].forEach(function (id, i) {
      var b = self.bearing[id], v = s.vib[id] || 0, a = self.still || s.rpm < 60 ? 0 : Math.min(0.035, 0.0065 * Math.max(0, v - 0.4));
      b.balls.rotation.x = self.cage; b.inner.rotation.x = self.angle;
      b.grp.position.y = 1.5 + a * Math.sin(self.clock * 83 + i); b.grp.position.z = 0.6 * a * Math.sin(self.clock * 61 + 2 * i);
      heat(b.housing, s.temp[id] || 0, 55, 115, 0.45); heat(b.race, s.temp[id] || 0, 45, 105, 1.4);
    });
    heat(this.motorMat, s.temp.M || 0, 70, 130, 0.5);

    var q = s.flow / ARES.config.pump.flowLpm, wet = ARES.clamp(q * 1.6, 0, 1);
    if (!this.still) { this.water[0].offset.x -= q * dt * 1.5; this.water[1].offset.x -= q * dt * 2.6; this.water[2].offset.x -= q * dt * 2.4; this.chan.offset.x -= q * dt * 0.5; }
    this.wMat[0].opacity = this.wMat[1].opacity = 0.25 + 0.6 * wet; this.wMat[2].opacity = 0.9 * wet; this.jet.visible = wet > 0.03; this.jet.scale.set(0.35 + 0.65 * wet, 1, 0.35 + 0.65 * wet);
    this.casingWater.material.opacity = 0.04 + 0.16 * wet;
    this.gl.render(this.scene, this.cam);

    /* lower the resolution if this laptop struggles */
    this.slow = (this.slow || 16) * 0.95 + dt * 1000 * 0.05;
    this.count = (this.count || 0) + 1;
    if (this.count > 90 && this.slow > 30 && this.dpr > 0.8) { this.dpr *= 0.75; this.gl.setPixelRatio(this.dpr); this.resize(); this.count = 0; this.slow = 16; }
  };

  /* Screen position of a label anchor, in CSS px */
  Twin.prototype.place = function (id) {
    var v = this.anchors[id].clone().project(this.cam);
    return [(v.x * 0.5 + 0.5) * this.host.clientWidth, (-v.y * 0.5 + 0.5) * this.host.clientHeight, v.z < 1];
  };

  Twin.SLOW = SLOW;
  ARES.Twin = Twin;
})(globalThis.ARES = globalThis.ARES || {});
