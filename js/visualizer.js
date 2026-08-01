/**
 * ViTANEURO · Visualizer
 * Нейро-поле (из player narabotk): клетки, золотое ядро, волна, Julia, Lissajous, curl-noise.
 * API: setProgram, setShape, setAudioSource, start, stop, getState, getFPS, getParticleCount.
 * S(t)=(E,R,H,C,D,Φ) + профили calm/focus/wake/flow.
 */
(function (global) {
  'use strict';

  class Visualizer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.state = { E: 0.3, R: 0.2, H: 0.7, C: 0.2, D: 0.3, Phi: 0 };
      this.tau = { E: 0.15, R: 0.80, H: 2.50, C: 0.60, D: 0.50 };
      this.baseHues = { calm: 200, focus: 160, wake: 30, flow: 280 };
      // Профили настроений (ТЗ)
      this.programModifiers = {
        calm:  { E_bias: -0.25, R_gain: 1.00, H_bias: +0.30, C_cap: 0.22, D_bias: -0.10 },
        focus: { E_bias:  0.00, R_gain: 1.20, H_bias: +0.35, C_cap: 0.35, D_bias:  0.00 },
        wake:  { E_bias: +0.20, R_gain: 1.30, H_bias:  0.00, C_cap: 0.85, D_bias: +0.18 },
        flow:  { E_bias:  0.00, R_gain: 1.00, H_bias: 'drift', C_cap: 1.00, D_bias:  0.00 }
      };
      this.program = 'flow';
      this._audioSource = null;
      this.running = false;
      this.animationId = null;
      this.lastTime = 0;
      this.wallT = 0;
      this.fps = 60;
      this.fpsEma = 60;

      this.bufGlow = document.createElement('canvas');
      this.ctxG = this.bufGlow.getContext('2d');
      this.bufAcc = document.createElement('canvas');
      this.ctxA = this.bufAcc.getContext('2d');
      this.bufPrev = document.createElement('canvas');
      this.ctxP = this.bufPrev.getContext('2d');
      this.bufFrac = document.createElement('canvas');
      this.ctxFrac = this.bufFrac.getContext('2d');
      this.FW = 0; this.FH = 0; this.fracImg = null;
      this.cRe = -0.70; this.cIm = 0.27; this.zoomCur = 1.35;
      this.MAXITER = 56; this.LOG2 = Math.LN2;
      this.dpr = 1; this.W = 0; this.H = 0;
      this._nodesCache = null; this._nodesW = 0; this._nodesH = 0;

      this.PMAX = 3200;
      this.PP = {
        x: new Float32Array(this.PMAX), y: new Float32Array(this.PMAX),
        px: new Float32Array(this.PMAX), py: new Float32Array(this.PMAX),
        life: new Float32Array(this.PMAX), tlife: new Float32Array(this.PMAX),
        size: new Float32Array(this.PMAX)
      };
      this.pActive = 0;

      this.perm = new Uint8Array(512);
      const p = new Uint8Array(256);
      for (let i = 0; i < 256; i++) p[i] = i;
      for (let i = 255; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        const t = p[i]; p[i] = p[j]; p[j] = t;
      }
      for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];

      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
      if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(canvas.parentElement);
      }
      this.resize();
    }

    setProgram(program) { if (this.programModifiers[program]) this.program = program; }
    setShape() {}
    setAudioSource(fn) { this._audioSource = fn; }
    getState() { return Object.assign({}, this.state); }
    getFPS() { return this.fpsEma; }
    getParticleCount() { return this.pActive; }

    clamp01(a) { return a < 0 ? 0 : a > 1 ? 1 : a; }
    clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    hsl2rgb(h, s, l) {
      h = ((h % 360) + 360) % 360; s = this.clamp01(s); l = this.clamp01(l);
      const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), mm = l - c / 2;
      let r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
      else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
      else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
      return [(r + mm) * 255, (g + mm) * 255, (b + mm) * 255];
    }
    rgba(c, a) { return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + this.clamp01(a) + ')'; }
    baseHue(extra) {
      return this.baseHues[this.program] + 120 * (1 - this.state.H) + 30 * Math.sin(this.state.Phi) + (extra || 0);
    }
    fieldSat() { return 0.35 + 0.65 * this.state.E; }
    fieldLight() { return this.clamp(0.30 + 0.30 * this.state.E - 0.15 * this.state.C, 0.12, 0.58); }
    baseCol(extra) { return this.hsl2rgb(this.baseHue(extra), this.fieldSat(), this.fieldLight()); }
    goldCol(t) {
      const h0 = this.baseHue(0);
      const h = h0 * 0.25 + (32 + 18 * (1 - t)) * 0.75 + 12 * Math.sin(this.state.Phi * 0.5);
      const s = this.clamp(this.fieldSat() * 0.9 + 0.15, 0.45, 0.95);
      const l = this.clamp(this.fieldLight() * 0.55 + 0.18 * t + 0.08 * this.state.E, 0.22, 0.56);
      return this.hsl2rgb(h, s, l);
    }
    coolCol(t) {
      const h0 = this.baseHue(40);
      const h = h0 * 0.55 + (200 + 16 * t) * 0.45;
      const s = this.clamp(this.fieldSat() * 0.45 + 0.12, 0.12, 0.65);
      const l = this.clamp(0.18 + 0.18 * t + 0.10 * this.state.E - 0.06 * this.state.C, 0.12, 0.48);
      return this.hsl2rgb(h, s, l);
    }
    glassCol(t, warm) {
      if (warm > 0.4) {
        const c1 = this.goldCol(warm), c2 = this.coolCol(t);
        const k = this.clamp01((warm - 0.4) / 0.6);
        return [c1[0] * k + c2[0] * (1 - k), c1[1] * k + c2[1] * (1 - k), c1[2] * k + c2[2] * (1 - k)];
      }
      return this.coolCol(t);
    }
    lineW(scale) { return (0.5 + 3.0 * this.state.E) * (scale == null ? 1 : scale); }
    breathM(u) { return 1 + 0.08 * this.state.E * Math.sin(6 * (u || 0) + this.state.Phi); }
    pulseScale() { return 1 + 0.10 * this.state.E * Math.sin(this.state.Phi) + 0.04 * this.state.R * Math.sin(this.wallT * 2.2); }
    morphAmp() { return 0.04 + 0.22 * this.state.C; }

    softGlowTint(g, x, y, r, a, col) {
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, this.rgba(col, this.clamp01(a) * 0.55));
      grd.addColorStop(0.35, this.rgba(col, this.clamp01(a) * 0.22));
      grd.addColorStop(1, this.rgba(col, 0));
      g.fillStyle = grd;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }

    fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
    vhash(x, y, z) {
      const perm = this.perm;
      return perm[(perm[(perm[x & 255] + y) & 255] + z) & 255] / 255;
    }
    vnoise(x, y, z) {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const xf = x - xi, yf = y - yi, zf = z - zi;
      const u = this.fade(xf), v = this.fade(yf), w = this.fade(zf);
      const c000 = this.vhash(xi, yi, zi), c100 = this.vhash(xi + 1, yi, zi);
      const c010 = this.vhash(xi, yi + 1, zi), c110 = this.vhash(xi + 1, yi + 1, zi);
      const c001 = this.vhash(xi, yi, zi + 1), c101 = this.vhash(xi + 1, yi, zi + 1);
      const c011 = this.vhash(xi, yi + 1, zi + 1), c111 = this.vhash(xi + 1, yi + 1, zi + 1);
      const x00 = c000 + (c100 - c000) * u, x10 = c010 + (c110 - c010) * u;
      const x01 = c001 + (c101 - c001) * u, x11 = c011 + (c111 - c011) * u;
      const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
      return y0 + (y1 - y0) * w;
    }
    psi(x, y, t) { return this.vnoise(x, y, t) + 0.5 * this.vnoise(x * 2.03, y * 2.03, t * 2.03); }
    curl(x, y, t) {
      const e = 0.012;
      let vx = (this.psi(x, y + e, t) - this.psi(x, y - e, t)) / (2 * e);
      let vy = -(this.psi(x + e, y, t) - this.psi(x - e, y, t)) / (2 * e);
      const m = Math.hypot(vx, vy) || 1;
      if (m > 3) { vx = vx / m * 3; vy = vy / m * 3; }
      return [vx, vy];
    }

    updateState(audioFeatures, dt) {
      if (!audioFeatures) return;
      const S = this.state;
      const E_raw = Math.min(1, (audioFeatures.rms || 0) * 2.5);
      const R_raw = Math.min(1, (audioFeatures.onsetRate || 0) / 4);
      const H_raw = 1 - (audioFeatures.spectralFlatness || 0);
      const C_raw = Math.min(1, 0.6 * (audioFeatures.spectralCentroid || 0) + 0.4 * (audioFeatures.spectralFlatness || 0));
      const D_raw = Math.min(1, 0.6 * E_raw + 0.4 * R_raw);
      const mod = this.programModifiers[this.program] || this.programModifiers.flow;
      const Hb = mod.H_bias === 'drift' ? 0.2 * Math.sin(0.03 * this.wallT) : mod.H_bias;
      const E_t = this.clamp01(E_raw + mod.E_bias);
      const R_t = this.clamp01(R_raw * mod.R_gain);
      const H_t = this.clamp01(H_raw + Hb);
      const C_t = Math.min(mod.C_cap, Math.max(0, C_raw));
      const D_t = this.clamp01(D_raw + (mod.D_bias || 0));
      const a = function (p, self) { return 1 - Math.exp(-dt / self.tau[p]); };
      S.E += a('E', this) * (E_t - S.E);
      S.R += a('R', this) * (R_t - S.R);
      S.H += a('H', this) * (H_t - S.H);
      S.C += a('C', this) * (C_t - S.C);
      S.D += a('D', this) * (D_t - S.D);
      const bpm = audioFeatures.bpm || 60;
      S.Phi = (S.Phi + 2 * Math.PI * bpm / 60 * dt) % (2 * Math.PI);
    }

    _idleState(dt) {
      const S = this.state;
      const mod = this.programModifiers[this.program] || this.programModifiers.flow;
      const Hb = mod.H_bias === 'drift' ? 0.2 * Math.sin(0.03 * this.wallT) : mod.H_bias;
      const targets = {
        E: this.clamp01(0.22 + mod.E_bias),
        R: 0.18,
        H: this.clamp01(0.55 + (typeof Hb === 'number' ? Hb : 0)),
        C: Math.min(mod.C_cap, 0.18),
        D: this.clamp01(0.28 + (mod.D_bias || 0))
      };
      const keys = ['E', 'R', 'H', 'C', 'D'];
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        S[k] += (1 - Math.exp(-dt / this.tau[k])) * (targets[k] - S[k]);
      }
      S.Phi = (S.Phi + 2 * Math.PI * 0.45 * dt) % (2 * Math.PI);
    }

    spawnParticle(i) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.pow(Math.random(), 0.65) * 1.05;
      this.PP.x[i] = Math.cos(ang) * rad; this.PP.y[i] = Math.sin(ang) * rad * 0.92;
      this.PP.px[i] = this.PP.x[i]; this.PP.py[i] = this.PP.y[i];
      this.PP.tlife[i] = 2 + 6 * (1 - this.state.C);
      this.PP.life[i] = Math.random() * this.PP.tlife[i];
      this.PP.size[i] = 0.4 + Math.random() * (0.8 + 1.6 * this.state.E);
    }
    ensureParticles(target) {
      target = Math.max(0, Math.min(this.PMAX, Math.round(target)));
      // мобильные: меньше частиц = стабильный FPS
      if (this._isPhone) target = Math.floor(target * 0.35);
      else if (this._isMobile) target = Math.floor(target * 0.55);
      if (this.fpsEma < 40) target = Math.floor(target * 0.6);
      if (this.fpsEma < 25) target = Math.floor(target * 0.35);
      target = Math.max(80, Math.min(this.PMAX, target));
      while (this.pActive < target) { this.spawnParticle(this.pActive); this.pActive++; }
      if (target < this.pActive) this.pActive = target;
    }

    organicPath(cx, cy, r, seed, detail) {
      const N = detail || 56;
      const path = new Path2D();
      const ma = this.morphAmp();
      const kHarm = 2 + Math.round(4 * this.state.D);
      for (let i = 0; i <= N; i++) {
        const u = i / N * Math.PI * 2;
        const lob = (0.045 + ma * 0.35) * Math.sin(u * 3 + seed + this.state.Phi * 0.15)
          + (0.032 + ma * 0.25) * Math.sin(u * 5 + seed * 1.7)
          + (0.02 + ma * 0.4) * Math.sin(u * kHarm + seed * 0.5 + this.state.C * 2)
          + ma * 0.35 * Math.sin(u * (7 + Math.round(4 * this.state.C)) + seed * 2.1 + this.wallT * 0.4);
        const breath = (this.breathM(u) - 1) + 0.025 * this.state.R * Math.sin(this.wallT * (1.2 + this.state.R * 2) + seed + u * 1.5);
        const rr = r * (1 + lob + breath);
        const x = cx + rr * Math.cos(u), y = cy + rr * Math.sin(u);
        if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
      }
      path.closePath();
      return path;
    }

    drawMembraneFibers(g, cx, cy, r, alpha) {
      const S = this.state;
      g.lineCap = 'round';
      const n = Math.round(48 + 40 * S.D);
      const spin = this.wallT * (0.06 + 0.25 * S.R) + S.Phi * 0.2;
      for (let i = 0; i < n; i++) {
        const u0 = i / n * Math.PI * 2 + spin;
        const curlA = 0.35 + 0.25 * Math.sin(i * 1.7 + S.Phi * 0.3) + 0.35 * S.C * Math.sin(i * 2.4 + this.wallT);
        const u1 = u0 + curlA;
        const r0 = r * (0.12 + 0.08 * Math.sin(i * 0.9 + this.wallT * 0.25 + S.Phi));
        const r1 = r * (0.86 + 0.10 * Math.sin(i * 2.3 + S.Phi) * (1 + 0.3 * S.C));
        const x0 = cx + r0 * Math.cos(u0), y0 = cy + r0 * Math.sin(u0);
        const x1 = cx + r1 * Math.cos(u1), y1 = cy + r1 * Math.sin(u1);
        const cpx = cx + r * (0.48 + 0.1 * S.C) * Math.cos((u0 + u1) * 0.5 + 0.55 * Math.sin(i + S.Phi));
        const cpy = cy + r * (0.48 + 0.1 * S.C) * Math.sin((u0 + u1) * 0.5 + 0.55 * Math.sin(i + S.Phi));
        const midR = (r0 + r1) * 0.5 / r;
        const warm = this.clamp01(1.15 - midR * 1.35);
        g.strokeStyle = this.rgba(this.glassCol(0.55, warm), alpha * (0.06 + 0.14 * warm + 0.06 * S.E));
        g.lineWidth = this.lineW(0.18 + 0.22 * warm);
        g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cpx, cpy, x1, y1); g.stroke();
      }
      const rings = Math.round(8 + 8 * S.D);
      for (let j = 1; j <= rings; j++) {
        const t = j / rings;
        const rr = r * (0.14 + t * 0.78);
        const path = new Path2D();
        const segs = Math.round(64 + 48 * S.D);
        for (let i = 0; i <= segs; i++) {
          const u = i / segs * Math.PI * 2;
          const wav = (0.012 + 0.04 * S.C) * Math.sin(u * (3 + j % 4) + this.wallT * (0.3 + S.R) + j)
            + (0.008 + 0.03 * S.C) * Math.sin(u * (6 + j) + S.Phi * (0.5 + S.R));
          const m = this.breathM(u);
          const x = cx + rr * (1 + wav) * m * Math.cos(u);
          const y = cy + rr * (1 + wav) * m * Math.sin(u);
          if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
        }
        path.closePath();
        const warm = this.clamp01(1.0 - t * 1.1);
        g.strokeStyle = this.rgba(this.glassCol(0.5, warm), alpha * (0.04 + 0.08 * warm + 0.04 * S.E * (1 - t)));
        g.lineWidth = this.lineW(0.14 + 0.1 * warm);
        g.stroke(path);
      }
    }

    drawGoldenCore(g, cx, cy, r, alpha) {
      const S = this.state;
      const coreR = r * (0.40 + 0.12 * S.E);
      const glowA = alpha * (0.45 + 0.40 * S.E);
      const well = g.createRadialGradient(cx - coreR * 0.05, cy - coreR * 0.05, 0, cx, cy, coreR * 1.25);
      well.addColorStop(0, this.rgba(this.goldCol(1.0), glowA * 0.85));
      well.addColorStop(0.12, this.rgba(this.goldCol(0.88), glowA * 0.62));
      well.addColorStop(0.32, this.rgba(this.goldCol(0.62), glowA * 0.36));
      well.addColorStop(0.55, this.rgba(this.goldCol(0.38), glowA * 0.16));
      well.addColorStop(0.78, this.rgba(this.goldCol(0.18), glowA * 0.05));
      well.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = well;
      g.beginPath(); g.arc(cx, cy, coreR * 1.25, 0, Math.PI * 2); g.fill();
      g.lineCap = 'round'; g.lineJoin = 'round';
      const arms = 3 + Math.round(3 * S.D) + (S.C > 0.45 ? 1 : 0);
      const spin = S.Phi * (1 + S.R) + this.wallT * (0.6 + 2.2 * S.R);
      const turns = 2.4 + 1.4 * S.C;
      for (let arm = 0; arm < arms; arm++) {
        const path = new Path2D();
        const segs = Math.round(70 + 50 * S.D);
        for (let i = 0; i < segs; i++) {
          const t = i / (segs - 1);
          const ang = t * Math.PI * 2 * turns + spin + arm * (Math.PI * 2 / arms);
          const rad = coreR * (0.03 + 0.92 * Math.pow(t, 0.85 - 0.2 * S.C));
          const wob = 1 + 0.08 * S.C * Math.sin(ang * 3 + this.wallT);
          const x = cx + rad * wob * Math.cos(ang), y = cy + rad * wob * Math.sin(ang);
          if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
        }
        g.strokeStyle = this.rgba(this.goldCol(0.95 - arm * 0.08), alpha * (0.30 + 0.22 * S.E - arm * 0.03));
        g.lineWidth = this.lineW(0.45 - arm * 0.05);
        g.stroke(path);
      }
      this.softGlowTint(g, cx, cy, coreR * 0.75, alpha * 0.55 * (0.4 + 0.6 * S.E), this.goldCol(0.9));
      this.softGlowTint(g, cx, cy, coreR * 0.35, alpha * 0.4 * (0.5 + 0.5 * S.E), this.goldCol(1));
      g.fillStyle = this.rgba(this.goldCol(0.95), alpha * (0.55 + 0.3 * S.E));
      g.beginPath(); g.arc(cx, cy, Math.max(1.2, coreR * (0.05 + 0.04 * S.E)), 0, Math.PI * 2); g.fill();
    }

    drawDendrites(g, cx, cy, r, alpha, tips) {
      const S = this.state, W = this.W, H = this.H;
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (let i = 0; i < tips.length; i++) {
        const tip = tips[i];
        const u = Math.atan2(tip.y - cy, tip.x - cx);
        const len = Math.hypot(tip.x - cx, tip.y - cy);
        const mid = len * (0.42 + 0.12 * S.R);
        const side = (i % 2 ? 1 : -1) * r * (0.18 + 0.12 * S.C + 0.08 * Math.sin(i + S.Phi));
        const c1x = cx + mid * 0.4 * Math.cos(u) + side * Math.cos(u + 1.15);
        const c1y = cy + mid * 0.4 * Math.sin(u) + side * Math.sin(u + 1.15);
        const c2x = cx + mid * 1.05 * Math.cos(u) - side * (0.45 + 0.2 * S.C) * Math.cos(u + 1.15);
        const c2y = cy + mid * 1.05 * Math.sin(u) - side * (0.45 + 0.2 * S.C) * Math.sin(u + 1.15);
        const warm = this.clamp01(1.05 - len / (Math.min(W, H) * (0.42 + 0.1 * S.E)));
        const pulse = 0.75 + 0.25 * Math.sin(S.Phi * 2 + i * 0.7 + this.wallT * S.R);
        g.strokeStyle = this.rgba(warm > 0.35 ? this.goldCol(0.35 * warm) : this.coolCol(0.4), alpha * (0.08 + 0.12 * warm) * pulse);
        g.lineWidth = this.lineW(0.7 + 0.35 * warm);
        g.beginPath(); g.moveTo(cx + r * 0.55 * Math.cos(u), cy + r * 0.55 * Math.sin(u));
        g.bezierCurveTo(c1x, c1y, c2x, c2y, tip.x, tip.y); g.stroke();
        g.strokeStyle = this.rgba(warm > 0.4 ? this.goldCol(0.5 * warm + 0.15) : this.coolCol(0.62), alpha * (0.18 + 0.25 * warm) * pulse);
        g.lineWidth = this.lineW(0.28 + 0.22 * warm);
        g.beginPath(); g.moveTo(cx + r * 0.62 * Math.cos(u), cy + r * 0.62 * Math.sin(u));
        g.bezierCurveTo(c1x, c1y, c2x, c2y, tip.x, tip.y); g.stroke();
        const flash = 0.5 + 0.5 * Math.sin(S.Phi * 3 + i + this.wallT * 4 * S.R);
        g.fillStyle = this.rgba(warm > 0.3 ? this.goldCol(0.5) : this.coolCol(0.5), alpha * (0.14 + 0.2 * warm) * flash);
        g.beginPath(); g.arc(tip.x, tip.y, (1.2 + 1.4 * warm) * (0.7 + 0.5 * S.E), 0, Math.PI * 2); g.fill();
      }
    }

    drawCentralOrganism(g, cx, cy, r, alpha) {
      const S = this.state;
      const R = r * this.pulseScale();
      const body = this.organicPath(cx, cy, R, 0.7 + S.C * 0.3, Math.round(64 + 24 * S.D));
      const aura = g.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * (1.4 + 0.25 * S.E));
      aura.addColorStop(0, this.rgba(this.coolCol(0.4), alpha * (0.05 + 0.06 * S.H)));
      aura.addColorStop(0.5, this.rgba(this.coolCol(0.25), alpha * 0.03));
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = aura;
      g.beginPath(); g.arc(cx, cy, R * (1.4 + 0.25 * S.E), 0, Math.PI * 2); g.fill();
      const bodyA = alpha * (0.85 + 0.15 * S.E - 0.08 * S.C);
      const shell = g.createRadialGradient(cx - R * 0.12, cy - R * 0.14, R * 0.02, cx, cy, R * 1.02);
      shell.addColorStop(0, this.rgba(this.goldCol(0.7), bodyA * 0.40 * (0.7 + 0.3 * S.E)));
      shell.addColorStop(0.18, this.rgba(this.goldCol(0.48), bodyA * 0.28));
      shell.addColorStop(0.38, this.rgba(this.goldCol(0.28), bodyA * 0.14));
      shell.addColorStop(0.58, this.rgba(this.coolCol(0.55), bodyA * 0.14 * (0.7 + 0.3 * S.H)));
      shell.addColorStop(0.78, this.rgba(this.coolCol(0.38), bodyA * 0.10));
      shell.addColorStop(1, this.rgba([10, 16, 24], bodyA * 0.06));
      g.fillStyle = shell; g.fill(body);
      g.strokeStyle = this.rgba(this.coolCol(0.72), alpha * (0.32 + 0.2 * S.E));
      g.lineWidth = this.lineW(0.45); g.stroke(body);
      g.strokeStyle = this.rgba(this.goldCol(0.45), alpha * (0.12 + 0.12 * S.E));
      g.lineWidth = this.lineW(0.22); g.stroke(this.organicPath(cx, cy, R * 0.97, 0.9, 64));
      this.drawMembraneFibers(g, cx, cy, R, alpha);
      this.drawGoldenCore(g, cx, cy, R, alpha);
      g.strokeStyle = this.rgba(this.goldCol(0.55), alpha * (0.10 + 0.08 * S.E));
      g.lineWidth = this.lineW(0.22);
      g.stroke(this.organicPath(cx, cy, R * (0.68 + 0.06 * Math.sin(S.Phi)), 1.3, 56));
    }

    drawGlassCell(g, x, y, r, depth, seed, alpha) {
      const path = this.organicPath(x, y, r, seed, depth > 0.55 ? 22 : 36);
      const warm = this.clamp01(0.15 + 0.55 * (1 - depth) - Math.hypot(x - this.W / 2, y - this.H / 2) / (Math.min(this.W, this.H) * 1.2));
      const fill = g.createRadialGradient(x - r * 0.2, y - r * 0.22, r * 0.05, x, y, r);
      fill.addColorStop(0, this.rgba(this.glassCol(0.55, warm * 0.5), alpha * (0.14 + 0.08 * warm)));
      fill.addColorStop(0.45, this.rgba(this.coolCol(0.4), alpha * (0.10 + 0.04 * (1 - depth))));
      fill.addColorStop(0.82, this.rgba(this.coolCol(0.25), alpha * 0.06));
      fill.addColorStop(1, this.rgba([5, 8, 14], alpha * 0.03));
      g.fillStyle = fill; g.fill(path);
      g.strokeStyle = this.rgba(this.coolCol(0.65), alpha * (0.28 + 0.12 * (1 - depth) + 0.1 * this.state.E));
      g.lineWidth = this.lineW(0.22 + 0.18 * (1 - depth));
      g.stroke(path);
      if (depth < 0.7) {
        g.fillStyle = this.rgba(warm > 0.25 ? this.goldCol(0.3) : this.coolCol(0.4), alpha * (0.12 + 0.1 * warm));
        g.beginPath(); g.arc(x, y, r * (0.12 + 0.06 * warm), 0, Math.PI * 2); g.fill();
      }
    }

    drawCellNetwork(g, W, H, cx, cy) {
      const minD = Math.min(W, H);
      if (!this._nodesCache || this._nodesW !== W || this._nodesH !== H) {
        const nodes = [];
        const cols = 11, rows = 8;
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < cols; i++) {
            const nx = (i + 0.35 + (j % 2) * 0.5) / cols;
            const ny = (j + 0.4) / rows;
            const dx = (nx - 0.5) * W * 1.22;
            const dy = (ny - 0.5) * H * 1.22;
            const dist = Math.hypot(dx, dy) / minD;
            if (dist < 0.16) continue;
            const jx = Math.sin(i * 17.3 + j * 9.1) * 0.5 * minD * 0.035;
            const jy = Math.cos(i * 11.7 + j * 13.2) * 0.5 * minD * 0.035;
            const depth = this.clamp01(0.12 + dist * 0.95);
            nodes.push({
              ox: dx + jx, oy: dy + jy, depth,
              seed: i * 12.7 + j * 3.1 + dist * 5,
              rBase: minD * (0.028 + 0.07 * (1 - depth) * 0.9 + 0.012 * Math.abs(Math.sin(i * 2.3 + j)))
            });
          }
        }
        for (let k = 0; k < 16; k++) {
          const ang = k / 16 * Math.PI * 2 + 0.2;
          const dist = 0.28 + 0.06 * (k % 3);
          nodes.push({
            ox: Math.cos(ang) * minD * dist * (W > H ? 1.2 : 1),
            oy: Math.sin(ang) * minD * dist * (H > W ? 1.15 : 1),
            depth: 0.28 + 0.12 * (k % 3) / 2, seed: k * 7.1,
            rBase: minD * (0.055 + 0.025 * ((k % 4) / 3))
          });
        }
        for (let k = 0; k < 22; k++) {
          const ang = k / 22 * Math.PI * 2 + 0.55;
          const dist = 0.52 + 0.32 * (k % 5) / 4;
          nodes.push({
            ox: Math.cos(ang) * minD * dist * (W > H ? 1.25 : 1.05),
            oy: Math.sin(ang) * minD * dist * (H > W ? 1.2 : 1.05),
            depth: 0.72 + 0.25 * (k % 4) / 3, seed: k * 4.4 + 20,
            rBase: minD * (0.04 + 0.05 * ((k % 5) / 4))
          });
        }
        this._nodesCache = nodes; this._nodesW = W; this._nodesH = H;
      }
      const S = this.state;
      const live = this._nodesCache.map(n => {
        const pull = 0.012 * S.E + 0.02 * S.E * Math.sin(S.Phi * 0.28 + n.seed);
        const bx = 0.01 * minD * (1 + 0.8 * S.R) * Math.sin(this.wallT * (0.18 + 0.4 * S.R) + n.seed + S.Phi * 0.2);
        const by = 0.01 * minD * (1 + 0.8 * S.R) * Math.cos(this.wallT * (0.16 + 0.35 * S.R) + n.seed * 1.3);
        const br = 1 + 0.08 * S.E * Math.sin(S.Phi * 0.35 + n.seed) + 0.04 * S.R * Math.sin(this.wallT * 2 + n.seed);
        return { x: cx + n.ox * (1 - pull) + bx, y: cy + n.oy * (1 - pull) + by, r: n.rBase * br, depth: n.depth, seed: n.seed };
      }).sort((a, b) => b.depth - a.depth);

      g.lineCap = 'round';
      for (let i = 0; i < live.length; i++) {
        let links = 0;
        for (let j = i + 1; j < live.length && links < 5; j++) {
          const a = live[i], b = live[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const maxL = minD * (0.18 + 0.10 * (1 - Math.min(a.depth, b.depth)));
          if (d > maxL || d < 2) continue;
          links++;
          const midD = (a.depth + b.depth) * 0.5;
          g.strokeStyle = this.rgba(this.coolCol(0.48), (1 - d / maxL) * (1 - midD * 0.5) * 0.22);
          g.lineWidth = 0.55 + 0.7 * (1 - midD);
          g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
        }
      }
      for (let ni = 0; ni < live.length; ni++) {
        const n = live[ni];
        const alpha = 0.95 * (1 - n.depth * 0.48);
        const blur = n.depth * 5.5;
        if (blur > 0.6) { try { g.filter = 'blur(' + blur.toFixed(1) + 'px)'; } catch (e) {} }
        this.drawGlassCell(g, n.x, n.y, n.r, n.depth, n.seed, alpha);
        g.filter = 'none';
      }
      return live;
    }

    drawSignalWave(g, W, H, cx, cy, R) {
      const S = this.state;
      const waveLen = W * 1.2;
      const amp = R * (0.12 + 0.14 * S.E) * (0.85 + 0.55 * S.R);
      const steps = Math.round(140 + 80 * S.D);
      g.lineCap = 'round'; g.lineJoin = 'round';
      const self = this;
      function waveY(t) {
        const env = Math.pow(Math.sin(t * Math.PI), 0.65);
        const freq = 2.0 + 1.2 * S.R + 1.5 * S.C;
        return cy
          + Math.sin(t * Math.PI * 2 * freq + self.wallT * (1.2 + 1.5 * S.R) + S.Phi) * amp * env
          + Math.sin(t * Math.PI * 2 * (freq * 2.4) + self.wallT * 2.3) * amp * (0.2 + 0.2 * S.C) * env
          + Math.sin(t * Math.PI * 2 * (freq * 5) + self.wallT * 3.0) * amp * 0.1 * env
          + Math.sin(t * Math.PI * 2 * 1.1 + S.Phi * 0.5) * amp * 0.15 * env;
      }
      const path = new Path2D();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = cx - waveLen * 0.5 + waveLen * t;
        if (i === 0) path.moveTo(x, waveY(t)); else path.lineTo(x, waveY(t));
      }
      g.strokeStyle = this.rgba(this.goldCol(0.4), 0.12 + 0.14 * S.E);
      g.lineWidth = this.lineW(1.6); g.stroke(path);
      g.strokeStyle = this.rgba(this.goldCol(0.78), 0.38 + 0.28 * S.E);
      g.lineWidth = this.lineW(0.55); g.stroke(path);
      g.strokeStyle = this.rgba(this.goldCol(0.95), 0.18 + 0.18 * S.E);
      g.lineWidth = this.lineW(0.2); g.stroke(path);
      const sparks = Math.round(16 + 20 * S.D);
      for (let k = 0; k < sparks; k++) {
        const t = (k + 0.3) / sparks;
        const x = cx - waveLen * 0.5 + waveLen * t, y = waveY(t);
        const env = Math.sin(t * Math.PI);
        const pulse = 0.45 + 0.55 * Math.sin(S.Phi * 2 + k * 1.1 + this.wallT * (3 + 4 * S.R));
        g.fillStyle = this.rgba(this.goldCol(0.85), (0.12 + 0.35 * pulse * S.E) * env);
        g.beginPath(); g.arc(x, y, 1.0 + 1.8 * pulse * S.E, 0, Math.PI * 2); g.fill();
      }
    }

    drawLissajousField(g, W, H, cx, cy, R) {
      const S = this.state;
      const a = Math.round(2 + 4 * S.H);
      const b = Math.round(3 + 4 * (1 - S.H));
      const delta = Math.PI * S.C;
      const eps = 0.05 + 0.25 * S.C;
      const k = 2 + Math.round(4 * S.D);
      const baseA = 0.45 + 0.15 * S.E;
      const scale = R * 1.05;
      const aspect = W / Math.max(1, H);
      const N = Math.round(200 + 1000 * S.D);
      const waves = 1 + Math.round(1 + S.R);
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (let w = 0; w < waves; w++) {
        const phase = S.Phi + w * Math.PI * 2 / Math.max(1, waves);
        const path = new Path2D();
        for (let i = 0; i <= N; i++) {
          const u = i / N * Math.PI * 2;
          const m = 1 + 0.08 * S.E * Math.sin(6 * u + phase);
          const x = (baseA * Math.sin(a * u + phase) + eps * Math.sin(k * a * u + phase)) * m;
          const y = (baseA * Math.sin(b * u + delta + phase) + eps * Math.cos(k * b * u)) * m;
          const X = cx + x * scale * aspect * 0.8, Y = cy + y * scale;
          if (i === 0) path.moveTo(X, Y); else path.lineTo(X, Y);
        }
        g.strokeStyle = this.rgba(this.baseCol(w * 30), (0.10 + 0.12 * S.H) * (1 - w / Math.max(1, waves)));
        g.lineWidth = this.lineW(0.22);
        g.stroke(path);
      }
    }

    drawLayerA(g, W, H, cx, cy, R) {
      const S = this.state;
      const voidG = g.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(W, H) * 0.6);
      voidG.addColorStop(0, 'rgba(55,35,12,0.18)');
      voidG.addColorStop(0.28, 'rgba(30,22,14,0.08)');
      voidG.addColorStop(0.55, 'rgba(8,12,20,0.04)');
      voidG.addColorStop(1, 'rgba(2,4,8,0)');
      g.fillStyle = voidG; g.fillRect(0, 0, W, H);
      const neighbors = this.drawCellNetwork(g, W, H, cx, cy);
      const tips = neighbors
        .filter(function (n) { return n.depth < 0.72; })
        .sort(function (a, b) { return Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy); })
        .slice(0, Math.round(10 + 12 * S.D))
        .map(function (n) { return { x: n.x, y: n.y }; });
      const freeN = Math.round(6 + 8 * S.D);
      for (let i = 0; i < freeN; i++) {
        const u = i / freeN * Math.PI * 2 + S.Phi * 0.12 + 0.15;
        const len = R * (1.35 + 0.55 * Math.sin(i * 1.9 + this.wallT * 0.28));
        tips.push({ x: cx + len * Math.cos(u) * (W > H ? 1.25 : 1.05), y: cy + len * Math.sin(u) * (H > W ? 1.15 : 1.0) });
      }
      this.drawLissajousField(g, W, H, cx, cy, R);
      const centralR = Math.min(W, H) * 0.22 * (0.92 + 0.10 * S.E) * (0.97 + 0.05 * Math.sin(S.Phi));
      this.drawDendrites(g, cx, cy, centralR, 1.0, tips);
      this.drawCentralOrganism(g, cx, cy, centralR, 1.0);
      this.drawSignalWave(g, W, H, cx, cy, centralR);
    }

    drawLayerB(g, W, H, cx, cy, dt) {
      const S = this.state;
      const sParam = 0.5 + 3.0 * S.C, omega = 0.1 + 2.0 * S.R, F = 0.2 + 1.8 * S.E;
      const t = this.wallT * omega;
      const hx = W * 0.5, hy = H * 0.5;
      this.ensureParticles(500 + 3500 * S.D);
      g.lineCap = 'round';
      for (let i = 0; i < this.pActive; i++) {
        this.PP.life[i] -= dt;
        const cv = this.curl(sParam * this.PP.x[i], sParam * this.PP.y[i], t);
        this.PP.px[i] = this.PP.x[i]; this.PP.py[i] = this.PP.y[i];
        this.PP.x[i] += F * cv[0] * dt * 0.16; this.PP.y[i] += F * cv[1] * dt * 0.16;
        const dead = this.PP.life[i] <= 0 || Math.abs(this.PP.x[i]) > 1.35 || Math.abs(this.PP.y[i]) > 1.35;
        if (!dead) {
          const lf = this.PP.life[i] / this.PP.tlife[i];
          const fadeA = Math.sin(Math.min(1, lf) * Math.PI);
          const c = this.baseCol(this.PP.size[i] * 10 + (1 - lf) * 40);
          g.strokeStyle = this.rgba(c, 0.22 * fadeA * (0.5 + 0.5 * S.E));
          g.lineWidth = this.lineW(0.18);
          g.beginPath();
          g.moveTo(cx + this.PP.px[i] * hx, cy + this.PP.py[i] * hy);
          g.lineTo(cx + this.PP.x[i] * hx, cy + this.PP.y[i] * hy);
          g.stroke();
          const dist = Math.hypot(this.PP.x[i], this.PP.y[i]);
          const warm = this.clamp01(1 - dist * 1.1);
          const pc = warm > 0.4 ? this.goldCol(0.4 + 0.4 * fadeA) : c;
          g.fillStyle = this.rgba(pc, 0.20 * fadeA + 0.15 * S.E * fadeA);
          const pr = this.PP.size[i] * (0.5 + 0.6 * fadeA) * (0.7 + 0.5 * S.E);
          g.beginPath(); g.arc(cx + this.PP.x[i] * hx, cy + this.PP.y[i] * hy, pr, 0, Math.PI * 2); g.fill();
        }
        if (dead) this.spawnParticle(i);
      }
    }

    renderFractal() {
      if (!this.fracImg) return;
      const S = this.state;
      const data = this.fracImg.data;
      const amp = 0.06 + 0.22 * S.C;
      const tRe = -0.72 + amp * Math.cos(S.Phi * 0.5 + this.wallT * 0.04);
      const tIm = 0.26 + amp * Math.sin(S.Phi * 0.5 + this.wallT * 0.055);
      this.cRe += (tRe - this.cRe) * 0.05; this.cIm += (tIm - this.cIm) * 0.05;
      const zT = 1.15 + 0.45 * S.E + 0.12 * Math.sin(S.Phi);
      this.zoomCur += (zT - this.zoomCur) * 0.07;
      const aspect = this.FW / Math.max(1, this.FH);
      const invW = 2 * this.zoomCur * aspect / Math.max(1, this.FW);
      const invH = 2 * this.zoomCur / Math.max(1, this.FH);
      const sharp = 16 - 8 * S.E;
      const lineFreq = 0.07 + 0.28 * S.C;
      const lineInt = 0.10 + 0.22 * S.E;
      const hueBase = this.baseHue(0);
      const sat = this.fieldSat() * 0.55;
      const twoPi = Math.PI * 2;
      let p = 0;
      for (let j = 0; j < this.FH; j++) {
        const y0 = (j * invH - this.zoomCur);
        for (let i = 0; i < this.FW; i++) {
          let zr = (i * invW - this.zoomCur * aspect), zi = y0;
          let n = 0, zr2 = zr * zr, zi2 = zi * zi;
          while (n < this.MAXITER && zr2 + zi2 < 4) {
            zi = 2 * zr * zi + this.cIm; zr = zr2 - zi2 + this.cRe; zr2 = zr * zr; zi2 = zi * zi; n++;
          }
          let r, g, b;
          if (n < this.MAXITER) {
            const logZn = Math.log(zr2 + zi2) * 0.5;
            const mu = n + 1 - Math.log(logZn / this.LOG2) / this.LOG2;
            const hue = hueBase + mu * 3.5;
            const fillL = 0.018 + 0.05 * this.clamp01(mu * 0.02);
            const fill = this.hsl2rgb(hue, sat * 0.65, fillL);
            let line = Math.cos(mu * lineFreq * twoPi); line = line * 0.5 + 0.5; line = Math.pow(line, sharp);
            const lv = line * lineInt;
            const lineC = this.hsl2rgb(hue + 6, Math.min(0.45, sat), 0.22 + 0.10 * S.E);
            r = fill[0] + (lineC[0] - fill[0]) * lv;
            g = fill[1] + (lineC[1] - fill[1]) * lv;
            b = fill[2] + (lineC[2] - fill[2]) * lv;
          } else {
            const deep = this.hsl2rgb(hueBase + 20, 0.25 + 0.15 * S.E, 0.02 + 0.02 * S.C);
            r = deep[0]; g = deep[1]; b = deep[2];
          }
          data[p++] = r; data[p++] = g; data[p++] = b; data[p++] = 255;
        }
      }
      this.ctxFrac.putImageData(this.fracImg, 0, 0);
    }

    resize() {
      const parent = this.canvas.parentElement;
      const vw = window.innerWidth || 800;
      const vh = window.innerHeight || 800;
      const isMobile = vw <= 760;
      const isPhone = vw <= 480;
      // fullscreen: stage занимает весь экран — рисуем на 100% viewport
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      const isFs = !!(parent && (parent === fsEl || parent.classList.contains('is-fs-fallback') || parent.classList.contains('is-fs')));

      let cssW, cssH;
      if (isFs) {
        cssW = Math.max(1, parent.clientWidth || vw);
        cssH = Math.max(1, parent.clientHeight || vh);
      } else {
        const parentW = parent ? parent.clientWidth : (this.canvas.clientWidth || 800);
        cssW = Math.max(isPhone ? 260 : 300, parentW || Math.min(vw - 24, 800));
        const ratio = isPhone ? 0.72 : (isMobile ? 0.58 : 0.62);
        const maxH = isPhone ? Math.round(vh * 0.36) : (isMobile ? Math.round(vh * 0.42) : Math.round(vh * 0.55));
        const minH = isPhone ? 180 : (isMobile ? 200 : 280);
        cssH = Math.max(minH, Math.min(Math.round(cssW * ratio), maxH));
      }

      const maxDpr = isFs ? Math.min(2, window.devicePixelRatio || 1)
        : (isPhone ? 1.5 : (isMobile ? 1.75 : 2));
      this.dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
      this.W = cssW; this.H = cssH;
      this.canvas.style.width = cssW + 'px';
      this.canvas.style.height = cssH + 'px';
      if (isFs) {
        this.canvas.style.position = 'absolute';
        this.canvas.style.left = '0';
        this.canvas.style.top = '0';
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';
      } else {
        this.canvas.style.position = '';
        this.canvas.style.left = '';
        this.canvas.style.top = '';
      }
      const w = Math.max(1, Math.floor(cssW * this.dpr));
      const h = Math.max(1, Math.floor(cssH * this.dpr));
      const canvases = [this.canvas, this.bufGlow, this.bufAcc, this.bufPrev];
      for (let i = 0; i < canvases.length; i++) { canvases[i].width = w; canvases[i].height = h; }
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxG.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxA.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxP.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const fracDiv = isPhone && !isFs ? 4.8 : (isMobile && !isFs ? 4.0 : 3.6);
      this.FW = Math.max(isPhone ? 80 : 100, Math.round(cssW / fracDiv));
      this.FH = Math.max(isPhone ? 48 : 56, Math.round(this.FW * cssH / Math.max(1, cssW)));
      this.bufFrac.width = this.FW; this.bufFrac.height = this.FH;
      this.fracImg = this.ctxFrac.createImageData(this.FW, this.FH);
      this._nodesCache = null;
      this._isMobile = isMobile;
      this._isPhone = isPhone;
      this._isFs = isFs;
    }

    composite(dt) {
      const S = this.state, W = this.W, H = this.H;
      const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.5;
      const wA = 0.35 + 0.65 * S.H;
      const wB = 0.30 + 0.70 * S.C;
      const sigma = 1 + 4 * (1 - S.R);
      const lambda = Math.max(0.40, Math.min(0.78, 0.82 - 0.32 * S.R));
      this.renderFractal();
      this.ctxG.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxG.clearRect(0, 0, W, H);
      this.ctxG.globalCompositeOperation = 'source-over';
      this.ctxG.globalAlpha = 0.55 + 0.45 * wA;
      this.drawLayerA(this.ctxG, W, H, cx, cy, R);
      this.ctxG.globalAlpha = 0.35 + 0.65 * wB;
      this.drawLayerB(this.ctxG, W, H, cx, cy, dt);
      this.ctxG.globalAlpha = 1;
      this.ctxA.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxA.clearRect(0, 0, W, H);
      this.ctxA.globalCompositeOperation = 'source-over'; this.ctxA.globalAlpha = 1;
      try { this.ctxA.filter = 'blur(' + Math.min(6, sigma).toFixed(2) + 'px)'; } catch (e) {}
      this.ctxA.drawImage(this.bufGlow, 0, 0, W, H);
      this.ctxA.filter = 'none';
      this.ctxA.globalAlpha = lambda;
      this.ctxA.drawImage(this.bufPrev, 0, 0, W, H);
      this.ctxA.globalAlpha = 1;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.clearRect(0, 0, W, H);
      this.ctx.globalCompositeOperation = 'source-over';
      this.ctx.imageSmoothingEnabled = true; this.ctx.imageSmoothingQuality = 'high';
      this.ctx.fillStyle = '#03060a';
      this.ctx.fillRect(0, 0, W, H);
      this.ctx.globalAlpha = 0.55 + 0.35 * S.H * (0.5 + 0.5 * S.D);
      this.ctx.drawImage(this.bufFrac, 0, 0, W, H);
      this.ctx.globalAlpha = 0.55 + 0.25 * (1 - S.R);
      this.ctx.drawImage(this.bufAcc, 0, 0, W, H);
      this.ctx.globalAlpha = 1;
      this.ctx.drawImage(this.bufGlow, 0, 0, W, H);
      this.ctxP.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctxP.clearRect(0, 0, W, H);
      this.ctxP.globalAlpha = 0.9;
      this.ctxP.drawImage(this.bufAcc, 0, 0, W, H);
      this.ctxP.globalAlpha = 1;
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.lastTime = 0;
      this.resize();
      const self = this;
      const loop = function (ts) {
        if (!self.running) return;
        self.animationId = requestAnimationFrame(loop);
        if (!self.lastTime) self.lastTime = ts;
        let dt = (ts - self.lastTime) / 1000;
        self.lastTime = ts;
        if (dt > 0.05) dt = 0.05;
        if (dt > 0) self.fpsEma = self.fpsEma * 0.9 + (1 / dt) * 0.1;
        self.fps = self.fpsEma;
        self.wallT += dt;
        if (self._audioSource) {
          const f = self._audioSource();
          if (f && f.rms > 0.001) self.updateState(f, dt);
          else self._idleState(dt);
        } else {
          self._idleState(dt);
        }
        self.composite(dt);
      };
      this.animationId = requestAnimationFrame(loop);
    }

    stop() {
      this.running = false;
      if (this.animationId) cancelAnimationFrame(this.animationId);
    }
  }

  global.Visualizer = Visualizer;
})(typeof window !== 'undefined' ? window : this);
