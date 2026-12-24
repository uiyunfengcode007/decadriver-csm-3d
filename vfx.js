// Low-Obstruction Cinematic Tokusatsu 2D Atmosphere Layer for Kamen Rider Decade
// Pairs with 3D Spatial Hologram Engine (vfx-3d.js): keeps the center 3D Decadriver crystal-clear!

class DecadeVFX {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;

    this.originX = this.w * 0.5;
    this.originY = this.h * 0.42;
    this.quality = "standard"; // "lite" | "standard" | "cinema"

    this.ambientMotes = [];
    this.particles = [];
    this.shockwaves = [];
    this.flares = [];
    this.buildup = null;
    this.climax = null;
    this.fusion = null;
    this.summonAtmo = null;
    this.cmyCache = new WeakMap();

    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.initAmbient();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  setQuality(level) {
    this.quality = level === "lite" || level === "cinema" ? level : "standard";
    if (this.quality === "lite") {
      this.particles = [];
      this.shockwaves = [];
      this.buildup = null;
    } else if (this.quality === "standard") {
      this.particles = [];
      this.shockwaves = [];
    }
  }

  getIntensityScale() {
    if (this.quality === "lite") return 0.35;
    if (this.quality === "cinema") return 1.25;
    return 0.85;
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  setDriverCenter(x, y) {
    this.originX = x;
    this.originY = y;
  }

  initAmbient() {
    this.ambientMotes = [];
    for (let i = 0; i < 24; i++) {
      this.ambientMotes.push({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        vy: -0.22 - Math.random() * 0.38,
        w: 1.5 + Math.random() * 1.8,
        h: 8 + Math.random() * 16,
        alpha: 0.05 + Math.random() * 0.10,
        color: i % 2 === 0 ? "#e6005c" : "#00f0c8"
      });
    }
  }

  getCMYLayers(cardImg) {
    if (!cardImg || !cardImg.complete || cardImg.naturalWidth === 0) return null;
    if (this.cmyCache.has(cardImg)) return this.cmyCache.get(cardImg);

    const cw = 160;
    const ch = 232;
    const colors = [
      { key: "cyan", hex: "#00f5ff" },
      { key: "magenta", hex: "#ff006e" },
      { key: "yellow", hex: "#ffe600" }
    ];

    const layers = {};
    for (const c of colors) {
      const off = document.createElement("canvas");
      off.width = cw;
      off.height = ch;
      const octx = off.getContext("2d");

      octx.drawImage(cardImg, 0, 0, cw, ch);
      octx.globalCompositeOperation = "source-atop";
      octx.fillStyle = c.hex;
      octx.globalAlpha = 0.58;
      octx.fillRect(0, 0, cw, ch);

      // Horizontal holographic scanlines
      octx.globalCompositeOperation = "destination-out";
      octx.globalAlpha = 0.34;
      for (let y = 0; y < ch; y += 4) {
        octx.fillRect(0, y, cw, 1.5);
      }

      octx.globalCompositeOperation = "source-over";
      octx.globalAlpha = 0.85;
      octx.strokeStyle = c.hex;
      octx.lineWidth = 3.5;
      octx.strokeRect(2, 2, cw - 4, ch - 4);

      layers[c.key] = off;
    }

    this.cmyCache.set(cardImg, layers);
    return layers;
  }

  spawnBurst(color, count = 28, speed = 6.5, originYOffset = 0, ringStartRadius = 64) {
    if (this.quality !== "cinema") return;
    const n = Math.round(count * this.getIntensityScale());
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * speed;
      const rx = Math.cos(ang) * ringStartRadius;
      const ry = Math.sin(ang) * ringStartRadius;
      this.particles.push({
        x: this.originX + rx + (Math.random() - 0.5) * 18,
        y: this.originY + originYOffset + ry + (Math.random() - 0.5) * 18,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.0 + Math.random() * 3.4,
        alpha: 0.92,
        decay: 0.020 + Math.random() * 0.016,
        color,
        kind: Math.random() > 0.4 ? "bar" : "diamond",
        rot: Math.random() * Math.PI
      });
    }
  }

  triggerInsertScan(_cardImg, accentColor = "#00f0c8", meta = null) {
    const isGold = meta && (meta.prefixType === "far" || meta.prefixType === "ffr" || meta.prefixType === "fkaf");
    const col = isGold ? "#ffb820" : (accentColor || "#ff1a66");
    this.flares.push({
      t: 0,
      dur: 0.36,
      x: this.originX,
      y: this.originY - 76,
      color: col,
      strength: 0.45 * this.getIntensityScale(),
      widthScale: 0.42
    });
    this.spawnBurst(col, 14, 4.0, -82, 26);
  }

  triggerCloseSlam(accentColor = "#ff006e", prefixType = "kamen") {
    const isFfr = prefixType === "ffr";
    const isGold = prefixType === "far" || prefixType === "fkaf";
    const flareColor = isFfr ? "#28ff78" : isGold ? "#ffaa18" : (accentColor || "#ff1860");
    this.flares.push({
      t: 0,
      dur: 0.42,
      x: this.originX,
      y: this.originY,
      color: flareColor,
      strength: 0.82 * this.getIntensityScale(),
      widthScale: 0.72
    });
    if (this.quality === "cinema" && prefixType !== "far" && prefixType !== "fkaf") {
      this.shockwaves.push({
        r: 92,
        maxR: 360,
        alpha: 0.65 * this.getIntensityScale(),
        color: flareColor,
        lw: 3.5
      });
    }
  }

  triggerBuildup(cardImg, accentColor = "#e6005c", durationSec = 2.0, meta = null) {
    this.buildup = {
      t: 0,
      dur: Math.max(0.4, durationSec),
      color: accentColor || "#e6005c",
      prefixType: (meta && meta.prefixType) || "kamen",
      cardImg
    };
  }

  triggerClimaxConvergence(cardImg, accentColor = "#e6005c", isFinal = false, meta = null) {
    this.buildup = null;
    const pt = (meta && meta.prefixType) || (isFinal ? "far" : "kamen");
    const cardName = (meta && meta.cardName ? String(meta.cardName).toUpperCase() : "");
    const isDecadeMain = cardName === "DECADE" || cardName.includes("COMPLETE") || pt === "fkaf";

    const baseDur = pt === "far" || pt === "ffr" || pt === "fkaf" ? 2.45 : 1.85;
    this.climax = {
      t: 0,
      dur: this.quality === "standard" ? (pt === "far" || pt === "ffr" || pt === "fkaf" ? 4.8 : 4.2) : baseDur,
      slamAt: 0.34,
      slammed: false,
      color: accentColor || "#e6005c",
      prefixType: pt,
      isDecadeMain,
      isFinal: Boolean(isFinal || pt === "far" || pt === "fkaf"),
      layers: isDecadeMain ? this.getCMYLayers(cardImg) : null
    };
  }

  triggerCompleteFusion(era = "classic") {
    this.fusion = {
      t: 0,
      dur: 2.8,
      era,
      color: era === "neo" ? "#ff1480" : "#e6005c"
    };
    this.flares.push({
      t: 0,
      dur: 0.62,
      x: this.originX,
      y: this.originY,
      color: era === "neo" ? "#ff1888" : "#ff1a60",
      strength: 0.95 * this.getIntensityScale(),
      widthScale: 0.92
    });
    if (this.quality === "cinema") {
      this.shockwaves.push({ r: 85, maxR: 480, alpha: 0.78, color: "#ff006e", lw: 5 });
      this.shockwaves.push({ r: 65, maxR: 380, alpha: 0.62, color: "#00f5ff", lw: 3 });
      this.spawnBurst("#ff006e", 26, 8.5, 0, 95);
      this.spawnBurst("#00f5ff", 20, 7.5, 0, 95);
      this.spawnBurst("#ffe600", 14, 6.5, 0, 95);
    }
  }

  triggerSummonAtmosphere(accentColor = "#22c55e", durationSec = 4.2) {
    this.summonAtmo = {
      t: 0,
      dur: Math.max(2.4, durationSec),
      color: accentColor || "#22c55e"
    };
    this.flares.push({
      t: 0,
      dur: 0.56,
      x: this.originX,
      y: this.originY,
      color: "#38ff8c",
      strength: 0.88 * this.getIntensityScale(),
      widthScale: 0.68
    });
    if (this.quality === "cinema") {
      this.shockwaves.push({ r: 70, maxR: 390, alpha: 0.72, color: "#38ff8c", lw: 4 });
      this.spawnBurst("#38ff8c", 22, 6.8, 0, 75);
      this.spawnBurst(accentColor || "#ff006e", 16, 6.0, 0, 90);
    }
  }

  clearEffects() {
    this.buildup = null;
    this.climax = null;
    this.fusion = null;
    this.summonAtmo = null;
    this.shockwaves = [];
    this.flares = [];
  }

  // Draw vertical CMY Dimensional Wall strictly on outer left/right flanks so center 3D driver stays crisp!
  drawEdgeDimensionalCurtain(progress, intensity, singleAccent = null) {
    if (this.quality !== "cinema" || intensity <= 0.01) return;
    const ctx = this.ctx;
    const scale = this.getIntensityScale();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    const cols = 28;
    const colW = this.w / cols;
    const colors = singleAccent
      ? [singleAccent, "rgba(255,0,110,", "rgba(0,245,255,"]
      : ["rgba(0,245,255,", "rgba(255,0,110,", "rgba(255,230,0,"];

    const safeHalfW = Math.min(this.w * 0.28, 300);

    for (let i = 0; i < cols; i++) {
      const seed = Math.sin(i * 12.9898) * 43758.5453;
      const frac = seed - Math.floor(seed);
      if (frac < 0.34) continue;
      const barW = colW * (0.22 + frac * 0.52);
      const x = ((i * colW + progress * 190 * (i % 2 === 0 ? 1 : -1)) % this.w + this.w) % this.w;

      // Center clearance mask: fade to near-zero right over the 3D driver center!
      const dxCenter = Math.abs((x + barW * 0.5) - this.originX);
      const centerClear = Math.max(0, Math.min(1, (dxCenter - safeHalfW * 0.55) / (safeHalfW * 0.85)));
      if (centerClear <= 0.02) continue;

      const alpha = intensity * scale * centerClear * (0.06 + 0.11 * Math.sin(progress * 9 + i));
      if (alpha <= 0.004) continue;
      const prefix = colors[i % 3];
      if (prefix.startsWith("rgba(")) {
        ctx.fillStyle = prefix + alpha.toFixed(3) + ")";
      } else {
        ctx.fillStyle = prefix;
        ctx.globalAlpha = alpha;
      }
      ctx.fillRect(x, 0, barW, this.h);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Subtle rider-themed outer vignette energy aura (inspired by Video 2 Hibiki purple flame finish, zero center washout!)
  drawOuterRiderAura(colorHex, intensity, phase) {
    if (this.quality === "lite" || intensity <= 0.01) return;
    const ctx = this.ctx;
    const scale = this.getIntensityScale();
    const rInner = Math.min(this.w, this.h) * 0.28;
    const rOuter = Math.max(this.w, this.h) * 0.68;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = Math.min(0.42, intensity * scale * 0.34);

    const g = ctx.createRadialGradient(this.originX, this.originY, rInner, this.originX, this.originY, rOuter);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.55, colorHex || "#e6005c");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);

    // Subtle rising flame-like energy ribbons at left/right outer edges in cinema mode
    if (this.quality === "cinema") {
      ctx.globalAlpha = Math.min(0.28, intensity * 0.24);
      for (const side of [-1, 1]) {
        const bx = this.originX + side * (rInner * 1.18 + Math.sin(phase * 4 + side) * 24);
        const rg = ctx.createRadialGradient(bx, this.originY + 30, 12, bx, this.originY - 30, 175);
        rg.addColorStop(0, colorHex || "#e6005c");
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(bx, this.originY, 175, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawAnamorphicStreak(cx, cy, intensity, colorHex, widthScale = 0.72) {
    if (intensity <= 0.01) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    const streakW = this.w * widthScale * (0.72 + intensity * 0.38);
    const grad = ctx.createLinearGradient(cx - streakW / 2, cy, cx + streakW / 2, cy);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.28, colorHex || "#ff006e");
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(0.72, colorHex || "#00f5ff");
    grad.addColorStop(1, "rgba(255,255,255,0)");

    ctx.globalAlpha = Math.min(0.88, intensity * 0.85);
    ctx.fillStyle = grad;
    const h = 2.5 + intensity * 4.5;
    ctx.fillRect(cx - streakW / 2, cy - h / 2, streakW, h);

    // Crisp bright pinpoint core without washing out the buckle
    ctx.globalAlpha = Math.min(0.65, intensity * 0.55);
    const rad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 85 * intensity + 24);
    rad.addColorStop(0, "#ffffff");
    rad.addColorStop(0.35, colorHex || "#ff006e");
    rad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(cx, cy, 85 * intensity + 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawGlitchCard(layerCanvas, cx, cy, scaleX, scaleY, alpha, glitchAmp) {
    const ctx = this.ctx;
    const w = 132 * scaleX;
    const h = 190 * scaleY;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (glitchAmp <= 0.5) {
      ctx.drawImage(layerCanvas, cx - w / 2, cy - h / 2, w, h);
    } else {
      const slices = 7;
      const shSrc = layerCanvas.height / slices;
      const shDst = h / slices;
      for (let i = 0; i < slices; i++) {
        const jx = (Math.random() - 0.5) * glitchAmp;
        ctx.drawImage(
          layerCanvas,
          0, i * shSrc, layerCanvas.width, shSrc,
          cx - w / 2 + jx, cy - h / 2 + i * shDst, w, shDst
        );
      }
    }
    ctx.restore();
  }

  loop(now) {
    const dt = Math.min(0.05, (now - (this.lastNow || now)) / 1000);
    this.lastNow = now;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, this.w, this.h);

    // 1. Subtle Ambient Dimensional Motes (outer zone weighted)
    for (const m of this.ambientMotes) {
      m.y += m.vy;
      if (m.y < -30) {
        m.y = this.h + 20;
        m.x = Math.random() * this.w;
      }
      ctx.save();
      ctx.globalAlpha = m.alpha * (this.quality === "lite" ? 0.5 : 1.0);
      ctx.fillStyle = m.color;
      ctx.fillRect(m.x, m.y, m.w, m.h);
      ctx.restore();
    }

    // 2. Buildup Edge Dimensional Curtain (center strictly clear for 3D Hologram HUD!)
    if (this.buildup) {
      const b = this.buildup;
      b.t += dt;
      const p = Math.min(1, b.t / b.dur);
      const isGold = b.prefixType === "far" || b.prefixType === "ffr" || b.prefixType === "fkaf";
      this.drawEdgeDimensionalCurtain(p * 1.2, 0.22 + p * 0.42, isGold ? "rgba(255,180,30," : null);
      this.drawOuterRiderAura(isGold ? "#ffaa18" : b.color, 0.18 + p * 0.35, b.t);
      if (b.t >= b.dur) {
        this.buildup = null;
      }
    }

    // 3. Climax Atmosphere (CMY flanking convergence for Decade + crisp edge aura + anamorphic streak)
    if (this.climax) {
      const c = this.climax;
      c.t += dt;
      const isGold = c.prefixType === "far" || c.prefixType === "ffr" || c.prefixType === "fkaf";

      if (!c.slammed && c.t >= c.slamAt) {
        c.slammed = true;
        const primaryCol = c.prefixType === "ffr" ? "#28ff78" : isGold ? "#ffb420" : c.color;
        this.flares.push({
          t: 0,
          dur: 0.46,
          x: this.originX,
          y: this.originY,
          color: primaryCol,
          strength: 0.92 * this.getIntensityScale(),
          widthScale: 0.85
        });
        if (this.quality === "cinema") {
          if (c.prefixType !== "far" && c.prefixType !== "fkaf") {
            this.shockwaves.push({ r: 96, maxR: 460, alpha: 0.72, color: primaryCol, lw: 4.5 });
            this.shockwaves.push({ r: 72, maxR: 340, alpha: 0.55, color: isGold ? "#ffe870" : "#00f5ff", lw: 2.5 });
          }
          this.spawnBurst(primaryCol, 22, 8.2, 0, 125);
          this.spawnBurst(isGold ? "#ffe666" : "#00f5ff", 14, 7.0, 0, 125);
        }
      }

      // Signature CMY Triple Afterimage Convergence: Cinema mode ONLY (Standard stays pure center-outward growth!)
      if (c.layers && this.quality === "cinema" && c.t < c.slamAt + 0.24) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        if (c.t < c.slamAt) {
          const k = c.t / c.slamAt;
          // Starts wide on left/right flanks and converges sharply inward to avoid sitting on top of the driver
          const spread = (1 - Math.pow(k, 2.2)) * 320 + 60 * (1 - k);
          const alpha = (0.52 + k * 0.28) * this.getIntensityScale() * 0.78;
          this.drawGlitchCard(c.layers.cyan, this.originX - spread, this.originY, 0.95, 1.0, alpha, 10);
          this.drawGlitchCard(c.layers.yellow, this.originX + spread, this.originY, 0.95, 1.0, alpha, 10);
        }
        ctx.restore();
      }

      if (c.t >= c.slamAt) {
        const post = Math.min(1, (c.t - c.slamAt) / (c.dur - c.slamAt));
        const fade = Math.max(0, 1 - post);
        this.drawEdgeDimensionalCurtain(post * 1.9, fade * 0.75, isGold ? "rgba(255,180,30," : null);
        // In Standard mode: subtle outer aura peak synchronized with 3D ray tip flash ("最后再亮一下")
        let auraStrength = fade * 0.85;
        if (this.quality === "standard") {
          const tipPeak = c.isDecadeMain ? 1.45 : 1.75;
          const dist = Math.abs(c.t - tipPeak);
          const pulse = dist < 0.28 ? Math.pow(1 - dist / 0.28, 1.8) : 0;
          auraStrength = fade * 0.28 + pulse * 0.62;
        }
        this.drawOuterRiderAura(isGold ? "#ffa818" : c.color, auraStrength, c.t);
      }

      if (c.t >= c.dur) {
        this.climax = null;
      }
    }

    // 4. Complete / Complete 21 Fusion Curtain
    if (this.fusion) {
      const f = this.fusion;
      f.t += dt;
      const p = Math.min(1, f.t / f.dur);
      const fade = Math.max(0, 1 - p);
      this.drawEdgeDimensionalCurtain(p * 2.1, fade * 0.85, null);
      this.drawOuterRiderAura(f.color, fade * 0.78, f.t);
      if (f.t >= f.dur) this.fusion = null;
    }

    // 5. Final Form Summon Emerald/Rider Edge Atmosphere
    if (this.summonAtmo) {
      const s = this.summonAtmo;
      s.t += dt;
      const p = Math.min(1, s.t / s.dur);
      const fade = p < 0.15 ? p / 0.15 : Math.max(0, 1 - (p - 0.15) / 0.85);
      this.drawOuterRiderAura(p < 0.25 ? "#38ff8c" : s.color, fade * 0.58, s.t);
      if (s.t >= s.dur) this.summonAtmo = null;
    }

    // 6. Anamorphic Horizontal Lens Flares
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const fl = this.flares[i];
      fl.t += dt;
      const p = fl.t / fl.dur;
      if (p >= 1) {
        this.flares.splice(i, 1);
        continue;
      }
      const env = p < 0.18 ? p / 0.18 : Math.pow(1 - (p - 0.18) / 0.82, 1.5);
      this.drawAnamorphicStreak(fl.x, fl.y, env * fl.strength, fl.color, fl.widthScale);
    }

    // 7. Outer Shockwave Rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.r += (sw.maxR - sw.r) * 0.14 + 5;
      sw.alpha -= 0.028;
      if (sw.alpha <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = sw.alpha;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lw;
      ctx.beginPath();
      ctx.arc(this.originX, this.originY, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Outer Specular Barcode / Diamond Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.96;
      p.vy *= 0.96;
      p.alpha -= p.decay;
      if (p.alpha <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      if (p.kind === "bar") {
        ctx.fillRect(p.x, p.y, p.size * 0.6, p.size * 4.2);
      } else {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size, -p.size, p.size * 2, p.size * 2);
      }
      ctx.restore();
    }

    requestAnimationFrame(this.loop);
  }
}

window.DecadeVFX = DecadeVFX;
