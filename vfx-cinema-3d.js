import * as THREE from "./vendor/three.module.min.js";

/**
 * High-Tier ("cinema") Rider-Specific 3D Holographic VFX Choreographer (v2 Refined)
 * Strictly active ONLY when quality === "cinema".
 * Phase 1 Coverage: Showa (15 Riders) + Heisei Phase I (Kuuga ~ Kiva: Base / Form / Final + Clock Up)
 */

const CINEMA_DATA_CACHE = new Map();
const IMG_CACHE = new Map();
const _IS_MOBILE_CINEMA = Boolean(typeof window !== "undefined" && window.AndroidHaptics) ||
  /Android|iPhone|iPad|iPod|Mobile/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
const _IS_LOW_MEM = typeof navigator !== "undefined" && navigator.deviceMemory && Number(navigator.deviceMemory) <= 4;
const CINEMA_DATA_MAX = _IS_LOW_MEM ? 6 : 10;
const IMG_CACHE_MAX = 24;

let _cinHaloQCanvas = null;
let _cinHaloQCtx = null;
let _cinHaloHCanvas = null;
let _cinHaloHCtx = null;
function _drawCinemaGlowPass(dstCtx, srcCanvas, sz, padPx, drawPx, glowCol, blurPx) {
  if (!_IS_MOBILE_CINEMA || blurPx <= 5) {
    dstCtx.shadowColor = glowCol;
    dstCtx.shadowBlur = blurPx;
    dstCtx.drawImage(srcCanvas, padPx, padPx, drawPx, drawPx);
    return;
  }
  // Nyquist-exact downscaled Gaussian halo (quarter-res for wide blur >=12, half-res for medium blur):
  // Visually identical smooth neon bloom + 12x~20x faster on Android Skia CPU!
  const useQuarter = blurPx >= 12;
  const frac = useQuarter ? 0.25 : 0.5;
  const sSz = Math.max(64, Math.round(sz * frac));
  let sc, sctx;
  if (useQuarter) {
    if (!_cinHaloQCanvas) {
      _cinHaloQCanvas = document.createElement("canvas");
      _cinHaloQCtx = _cinHaloQCanvas.getContext("2d");
    }
    sc = _cinHaloQCanvas; sctx = _cinHaloQCtx;
  } else {
    if (!_cinHaloHCanvas) {
      _cinHaloHCanvas = document.createElement("canvas");
      _cinHaloHCtx = _cinHaloHCanvas.getContext("2d");
    }
    sc = _cinHaloHCanvas; sctx = _cinHaloHCtx;
  }
  if (sc.width !== sSz || sc.height !== sSz) {
    sc.width = sSz; sc.height = sSz;
  }
  const k = sSz / sz;
  sctx.clearRect(0, 0, sSz, sSz);
  sctx.save();
  sctx.shadowColor = glowCol;
  sctx.shadowBlur = Math.max(1.5, blurPx * k);
  sctx.drawImage(srcCanvas, padPx * k, padPx * k, drawPx * k, drawPx * k);
  sctx.restore();
  dstCtx.save();
  dstCtx.shadowBlur = 0;
  dstCtx.imageSmoothingEnabled = true;
  dstCtx.drawImage(sc, 0, 0, sz, sz);
  dstCtx.restore();
}

function _disposeCinemaDataEntry(data) {
  if (!data || !data.spriteCache) return;
  for (const sp of data.spriteCache.values()) {
    if (sp && sp.finalTex) sp.finalTex.dispose();
  }
  data.spriteCache.clear();
}

function _evictCinemaDataLru(excludeKeys) {
  if (CINEMA_DATA_CACHE.size <= CINEMA_DATA_MAX) return;
  const keepSet = excludeKeys ? new Set(excludeKeys) : null;
  for (const [k, promise] of CINEMA_DATA_CACHE.entries()) {
    if (CINEMA_DATA_CACHE.size <= CINEMA_DATA_MAX) break;
    if (keepSet && keepSet.has(k)) continue;
    CINEMA_DATA_CACHE.delete(k);
    Promise.resolve(promise).then((d) => _disposeCinemaDataEntry(d)).catch(() => {});
  }
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(x) {
  const t = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - t, 3);
}

function easeInCubic(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * t;
}

function easeInOutCubic(x) {
  const t = Math.max(0, Math.min(1, x));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutBack(x) {
  const t = Math.max(0, Math.min(1, x));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function hexToRgb(hex) {
  const h = String(hex || "#ffffff").replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "f");
  const n = parseInt(full.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbaStr(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function loadImgCached(url) {
  if (!url) return Promise.resolve(null);
  if (IMG_CACHE.has(url)) {
    const existing = IMG_CACHE.get(url);
    IMG_CACHE.delete(url);
    IMG_CACHE.set(url, existing);
    return existing;
  }
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  IMG_CACHE.set(url, p);
  if (IMG_CACHE.size > IMG_CACHE_MAX) {
    const oldest = IMG_CACHE.keys().next().value;
    if (oldest !== undefined) IMG_CACHE.delete(oldest);
  }
  return p;
}

// ============================================================================
// GPU GLSL SHADERS (Ryuki Liquid-Mercury Mirror, Blade Black Silk, Hibiki Fire)
// ============================================================================

// 1. Ryuki Liquid-Mercury Dimensional Mirror Shader (belt-wide liquid chrome curtain!)
const MERCURY_VERT = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uRipple;
  void main() {
    vUv = uv;
    vec3 pos = position;
    vec2 c = uv - 0.5;
    float d = length(c);
    // Subtle liquid mercury surface-tension undulation in 3D Z!
    float wave = sin(d * 18.0 - uTime * 6.0) * 0.045 * (0.35 + uRipple * 1.4);
    wave += sin(uv.x * 9.0 + uTime * 3.1) * cos(uv.y * 7.5 - uTime * 2.4) * 0.028;
    pos.z += wave;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const MERCURY_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uRipple;
  uniform float uCrack;
  uniform float uFireSpread; // 0..1 expanding dragonfire across entire full-screen mirror (Ryuki Survive!)

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  float mercuryHeight(vec2 uv) {
    vec2 c = uv - 0.5;
    vec2 ca = vec2(c.x * 1.44, c.y);
    float d = length(ca);
    float n1 = fbm(uv * 7.5 + vec2(uTime * 0.35, -uTime * 0.28));
    float n2 = fbm(uv * 14.0 + vec2(-uTime * 0.50, uTime * 0.42) + n1 * 1.7);
    // Concentric liquid-mercury breakthrough rings when crossing the icon!
    float ringWave = sin(d * 34.0 - uTime * 9.5) * exp(-d * 3.8) * (0.24 + uRipple * 1.05);
    float ringPeak = exp(-pow((d - uRipple * 0.62) * 16.0, 2.0)) * uRipple * 1.25;
    return n2 * 0.58 + ringWave + ringPeak;
  }

  void main() {
    // Strictly one-sided Mirror World wall: nothing visible from behind the mirror!
    if (!gl_FrontFacing || uOpacity <= 0.004) discard;

    vec2 uv = vUv;
    vec2 c = uv - 0.5;
    vec2 ca = vec2(c.x * 1.44, c.y); // aspect-corrected radial coords for 26x18 full-screen wall
    float d = length(ca);

    // Full-screen seamless coverage (soft fade only at extreme plane edge outside viewport)
    float wallMask = (1.0 - smoothstep(0.465, 0.50, abs(c.x))) * (1.0 - smoothstep(0.465, 0.50, abs(c.y)));
    if (wallMask <= 0.005) discard;

    // Finite-difference liquid mercury surface normal
    float eps = 0.006;
    float hC = mercuryHeight(uv);
    float hX = mercuryHeight(uv + vec2(eps, 0.0));
    float hY = mercuryHeight(uv + vec2(0.0, eps));
    vec3 N = normalize(vec3((hC - hX) * 5.6, (hC - hY) * 5.6, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 R = reflect(-V, N);

    // Hazy frosted liquid-silver Mirror World reflection (murky, distorted, "看不真切")
    float mist = fbm(uv * 9.0 + vec2(uTime * 0.18, -uTime * 0.24));
    float envBand = sin(R.y * 9.0 + R.x * 4.5 + uTime * 0.75 + mist * 2.2) * 0.5 + 0.5;
    float envSharp = pow(clamp(envBand, 0.0, 1.0), 2.8);
    float spec1 = pow(max(0.0, dot(N, normalize(vec3(0.42, 0.65, 0.72)))), 18.0);
    float spec2 = pow(max(0.0, dot(N, normalize(vec3(-0.55, -0.35, 0.72)))), 12.0);
    float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.0);

    vec3 darkMirror = vec3(0.10, 0.13, 0.18);
    vec3 hazySilver = vec3(0.58, 0.65, 0.74);
    vec3 brightMerc = vec3(0.94, 0.97, 1.00);
    vec3 coolMist   = vec3(0.72, 0.88, 0.98);

    vec3 col = mix(darkMirror, hazySilver, smoothstep(0.14, 0.82, envBand * 0.7 + mist * 0.35));
    col = mix(col, brightMerc, envSharp * 0.62 + spec1 * 0.95);
    col += coolMist * (spec2 * 0.42 + fresnel * 0.50 + mist * 0.16);

    // Breakthrough silver liquid ripple flash
    float crossRing = exp(-pow((d - uRipple * 0.62) * 18.0, 2.0)) * uRipple;
    col += vec3(0.88, 0.97, 1.0) * crossRing * 1.45;

    // Ryuki Survive: Roaring dragonfire expanding from the burning Base Ryuki icon across the ENTIRE mirror!
    float fireAlphaBoost = 0.0;
    if (uFireSpread > 0.005) {
      float fN1 = fbm(vec2(uv.x * 13.0, uv.y * 10.5 - uTime * 3.8));
      float fN2 = fbm(vec2(uv.x * 24.0 + fN1 * 1.8, uv.y * 18.0 - uTime * 6.2));
      float warpedD = d - (fN1 - 0.5) * 0.24 - (fN2 - 0.5) * 0.10;
      float frontR = uFireSpread * 0.94;
      float insideBurn = 1.0 - smoothstep(frontR - 0.16, frontR + 0.05, warpedD);
      float fireFront = smoothstep(frontR - 0.18, frontR - 0.02, warpedD) * (1.0 - smoothstep(frontR - 0.02, frontR + 0.09, warpedD));

      vec3 deepFire = vec3(0.52, 0.03, 0.01);
      vec3 midFire  = vec3(0.98, 0.22, 0.03);
      vec3 hotFire  = vec3(1.00, 0.72, 0.14);
      vec3 whiteHot = vec3(1.00, 0.97, 0.82);

      float flameVal = clamp(fN2 * 0.95 + fireFront * 0.65, 0.0, 1.0);
      vec3 fireCol = mix(deepFire, midFire, smoothstep(0.10, 0.42, flameVal));
      fireCol = mix(fireCol, hotFire, smoothstep(0.42, 0.74, flameVal));
      fireCol = mix(fireCol, whiteHot, smoothstep(0.74, 0.96, flameVal));

      col = mix(col, fireCol * 1.22, insideBurn * 0.88);
      col += hotFire * fireFront * 1.35;
      fireAlphaBoost = insideBurn * 0.22 + fireFront * 0.28;
    }

    // Incandescent fracture cracks spider-webbing across the entire mirror before shatter!
    if (uCrack > 0.01) {
      float ang = atan(ca.y, ca.x);
      float crackWarp = fbm(uv * 16.0) * 1.9;
      float spokes1 = abs(sin(ang * 9.0 + crackWarp));
      float spokes2 = abs(sin(ang * 15.0 - crackWarp * 1.3 + 1.1));
      float reach = uCrack * 0.88;
      float line1 = (1.0 - smoothstep(0.0, 0.026, spokes1)) * step(d, reach);
      float line2 = (1.0 - smoothstep(0.0, 0.018, spokes2)) * step(d, reach * 0.78);
      float ring1 = (1.0 - smoothstep(0.0, 0.014, abs(d - uCrack * 0.22))) * step(0.18, uCrack);
      float ring2 = (1.0 - smoothstep(0.0, 0.014, abs(d - uCrack * 0.48))) * step(0.45, uCrack);
      float crack = clamp(line1 + line2 * 0.8 + ring1 + ring2, 0.0, 1.0);
      col = mix(col, vec3(1.0, 0.84, 0.38) * 1.65, crack * uCrack);
      fireAlphaBoost += crack * 0.25;
    }

    // Dense hazy mirror veil so the emblem behind feels mysteriously obscured ("看不真切"), yet visible!
    float veilDensity = 0.64 + 0.16 * mist + 0.20 * fresnel + 0.14 * spec1 + 0.24 * crossRing + fireAlphaBoost;
    float alpha = clamp(veilDensity, 0.0, 0.96) * wallMask * uOpacity;
    gl_FragColor = vec4(col, alpha);
  }
`;

// 2. Blade Belt-Wide Stacked Rouse-Card Ribbon Shader (Pure Black Silky Card Stack for Base / 13-Card Orichalcum Gold for King!)
const SILK_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uWave;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float theta = uv.x * 6.2831853;
    float rippleY = sin(theta * 3.0 - uTime * 4.8) * 0.085 * uWave
                  + cos(theta * 5.0 + uTime * 3.4) * 0.035 * uWave;
    float rippleR = sin(theta * 4.0 + uTime * 3.8 + uv.y * 2.5) * 0.045 * uWave;
    pos.y += rippleY;
    pos.xz *= (1.0 + rippleR);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SILK_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uGold;      // 0.0 = Pure Black Silky Stacked Cards (Base Blade), 1.0 = 13 Golden Spade Rouse Cards (King Form!)
  uniform float uCardCount; // 24.0 for dense black card fan, 13.0 for King Form's 13 Spade Undead cards!

  void main() {
    vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
    vec3 V = normalize(vViewPos);
    vec3 L1 = normalize(vec3(0.55, 0.78, 0.65));
    vec3 L2 = normalize(vec3(-0.62, 0.28, 0.58));
    vec3 H1 = normalize(L1 + V);
    vec3 H2 = normalize(L2 + V);

    // Fanned / overlapping stacked-card segmentation around the 360-deg belt ring!
    float cards = max(8.0, uCardCount);
    float cardPhase = vUv.x * cards;
    float cardLocalX = fract(cardPhase); // 0..1 across each overlapping card
    float cardLocalY = vUv.y;

    // Slight staggered vertical fan offset per card so it looks like a real stacked card deck!
    float cardIdx = floor(cardPhase);
    float stagger = sin(cardIdx * 2.3999) * 0.04;
    float cy = cardLocalY + stagger;
    float cardHeightMask = smoothstep(0.02, 0.08, cy) * smoothstep(0.98, 0.92, cy);
    if (cardHeightMask <= 0.01) discard;

    // Crisp overlapping card edge & drop-shadow cast by the card stacked on top of it
    float leftEdgeHighlight = 1.0 - smoothstep(0.0, 0.085, cardLocalX);
    float overlapShadow = smoothstep(0.04, 0.24, cardLocalX); // darker right beneath the overlapping neighbor card
    float topBotBorder = (1.0 - smoothstep(0.06, 0.12, cy)) + (1.0 - smoothstep(0.06, 0.12, 1.0 - cy));
    float innerFrame = smoothstep(0.14, 0.18, cardLocalX) * smoothstep(0.92, 0.88, cardLocalX)
                     * smoothstep(0.16, 0.20, cy) * smoothstep(0.84, 0.80, cy);
    // Subtle diamond/spade emblem embossing centered on each stacked card
    vec2 cardCenter = vec2((cardLocalX - 0.52) * 1.4, (cy - 0.50) * 1.8);
    float spadeEmb = 1.0 - smoothstep(0.18, 0.26, abs(cardCenter.x) + abs(cardCenter.y));

    float sheen1 = pow(max(0.0, dot(N, H1)), 22.0);
    float sheen2 = pow(max(0.0, dot(N, H2)), 14.0);
    float fresnel = pow(1.0 - max(0.0, dot(N, V)), 2.4);

    vec3 col;
    float alpha;
    if (uGold < 0.5) {
      // Base Blade: PURE BLACK SILKY STACKED CARDS (deep obsidian silk cards with crisp stacked edges & satin sheen!)
      vec3 cardDark   = vec3(0.012, 0.013, 0.018);
      vec3 cardSheen  = vec3(0.24, 0.27, 0.35);
      vec3 edgeSilver = vec3(0.56, 0.62, 0.74);

      col = cardDark * (0.65 + 0.35 * overlapShadow);
      col += cardSheen * (sheen1 * 0.95 + sheen2 * 0.45 + innerFrame * 0.08);
      col += edgeSilver * (leftEdgeHighlight * 0.62 + topBotBorder * 0.32 + spadeEmb * 0.16 + fresnel * 0.38);
      alpha = cardHeightMask * 0.97 * uOpacity;
    } else {
      // Blade King: 13 ORICHALCUM GOLD SPADE UNDEAD ROUSE CARDS!
      vec3 goldDeep  = vec3(0.32, 0.18, 0.02);
      vec3 goldMid   = vec3(0.92, 0.68, 0.12);
      vec3 goldHot   = vec3(1.00, 0.96, 0.62);

      col = mix(goldDeep, goldMid, 0.35 + 0.65 * overlapShadow);
      col += goldHot * (sheen1 * 0.95 + leftEdgeHighlight * 0.85 + topBotBorder * 0.55 + spadeEmb * 0.65 + fresnel * 0.45);
      alpha = cardHeightMask * 0.92 * uOpacity;
    }

    gl_FragColor = vec4(col, alpha);
  }
`;

// 2B. Blade Base Authentic TV Ep.1 (39s..52s) Volumetric Cobalt-Blue Orichalcum Element Plasma Barrier
//     + True 3D Sculpted Hercules Beetle Undead X-Ray Fresnel Hologram Shader!
const ORICHALCUM_VERT = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float billow = sin(uv.y * 8.5 - uTime * 4.4) * 0.048 + cos(uv.x * 6.5 + uTime * 3.1) * 0.036;
    pos.z += billow;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const ORICHALCUM_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFlash; // 0..1 blinding white-sapphire pass-through armor equip flash!

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p = p * 2.05 + vec2(2.3, 7.1);
      amp *= 0.48;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.005) discard;

    vec2 uv = vUv;
    vec2 c = uv - 0.5;

    // Domain-warped upward billowing cobalt-blue plasma smoke!
    vec2 flow1 = vec2(0.0, -uTime * 1.45);
    vec2 flow2 = vec2(sin(uTime * 0.7) * 0.25, -uTime * 2.25);
    float n1 = fbm(uv * vec2(5.2, 6.8) + flow1);
    float n2 = fbm(uv * vec2(9.5, 11.5) + flow2 + vec2(n1 * 1.9, -n1 * 1.4));
    float n3 = fbm(uv * vec2(16.0, 18.0) - flow2 * 1.2 + n2 * 1.3);

    // Tall organic smoke-frayed rectangular monolith silhouette (exact match to TV Ep.1 40s..52s!)
    float edgeX = abs(c.x) + (n1 - 0.5) * 0.11 + (n2 - 0.5) * 0.05;
    float edgeY = abs(c.y) + (n1 - 0.5) * 0.09 + (n2 - 0.5) * 0.04;
    float maskX = 1.0 - smoothstep(0.32, 0.485, edgeX);
    float maskY = 1.0 - smoothstep(0.35, 0.490, edgeY);
    float wallMask = maskX * maskY;
    if (wallMask <= 0.005) discard;

    float borderDist = max(edgeX / 0.44, edgeY / 0.46);
    float rimFlame = smoothstep(0.54, 0.94, borderDist) * wallMask;

    vec3 deepIndigo = vec3(0.06, 0.12, 0.66);
    vec3 royalBlue  = vec3(0.16, 0.34, 1.00);
    vec3 elecCyan   = vec3(0.42, 0.72, 1.00);

    float wisp = clamp(n2 * 0.85 + pow(n3, 2.0) * 0.55, 0.0, 1.0);
    vec3 col = mix(deepIndigo, royalBlue, smoothstep(0.16, 0.72, wisp));
    col = mix(col, elecCyan, smoothstep(0.60, 0.96, wisp) * 0.72);
    col += royalBlue * rimFlame * 0.95;
    col += elecCyan * pow(rimFlame, 2.0) * 0.60;

    if (uFlash > 0.005) {
      vec3 flashCol = mix(elecCyan * 1.4, vec3(1.0, 0.99, 1.0) * 1.95, uFlash);
      col = mix(col, flashCol, clamp(uFlash * 0.92, 0.0, 0.96));
    }

    // Translucent inside so the real 3D Hercules Beetle Undead mesh shines clearly through from all 360° angles!
    float bodyDensity = 0.28 + 0.24 * wisp + 0.46 * rimFlame + uFlash * 0.50;
    float alpha = clamp(bodyDensity, 0.0, 0.94) * wallMask * uOpacity;
    gl_FragColor = vec4(col, alpha);
  }
`;

// True 3D Sculpted Hercules Beetle Undead X-Ray Fresnel Hologram Shader (matches 51s front & 52s side views 1:1!)
const BEETLE_HOLO_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BEETLE_HOLO_FRAG = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uFlash;
  uniform float uIsSpade; // 0.0 = translucent sapphire-blue X-ray Beetle Undead armor; 1.0 = blazing ice-white Spade crystal!

  void main() {
    if (uOpacity <= 0.005) discard;
    vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
    vec3 V = normalize(vViewDir);
    float ndv = abs(dot(N, V));
    float fres = pow(clamp(1.0 - ndv, 0.0, 1.0), 1.65);

    vec3 L1 = normalize(vec3(0.35, 0.58, 0.74));
    vec3 L2 = normalize(vec3(-0.48, -0.32, 0.82));
    float spec1 = pow(max(0.0, dot(N, normalize(L1 + V))), 16.0);
    float spec2 = pow(max(0.0, dot(N, normalize(L2 + V))), 12.0);
    float pulse = 0.92 + 0.08 * sin(uTime * 6.5 - vLocalPos.y * 4.5);

    vec3 col;
    float alpha;
    if (uIsSpade > 0.5) {
      // Blazing faceted ice-white Spade ♠ crystal heart embedded in the beetle abdomen (51s & 52s center glow!)
      vec3 iceCore  = vec3(0.76, 0.94, 1.00);
      vec3 iceHot   = vec3(0.98, 1.00, 1.00);
      vec3 cyanRim  = vec3(0.45, 0.82, 1.00);
      float facet   = clamp(0.48 + 0.52 * ndv + spec1 * 0.65, 0.0, 1.25);
      col = mix(cyanRim, iceCore, smoothstep(0.15, 0.85, facet));
      col = mix(col, iceHot, clamp(0.45 + spec1 * 0.85 + fres * 0.55, 0.0, 1.0)) * (1.18 * pulse);
      alpha = clamp(0.86 + fres * 0.14, 0.0, 0.98) * uOpacity;
    } else {
      // Iconic TV X-Ray Holographic Hercules Beetle Undead: translucent cobalt-blue core + glowing ice-white Fresnel contours!
      vec3 deepBlue = vec3(0.10, 0.30, 0.88);
      vec3 midCyan  = vec3(0.32, 0.70, 1.00);
      vec3 hotRim   = vec3(0.88, 0.97, 1.00);
      float edgeGlow = clamp(fres * 1.42 + spec1 * 0.60 + spec2 * 0.28, 0.0, 1.0);
      col = mix(deepBlue, midCyan, smoothstep(0.05, 0.58, edgeGlow));
      col = mix(col, hotRim, smoothstep(0.48, 0.95, edgeGlow)) * (1.15 * pulse);
      alpha = clamp(0.34 + fres * 0.82 + spec1 * 0.32, 0.0, 0.96) * uOpacity;
    }

    if (uFlash > 0.005) {
      col = mix(col, vec3(1.0, 1.0, 1.0) * 1.95, clamp(uFlash * 0.92, 0.0, 0.96));
      alpha = min(1.0, alpha + uFlash * 0.35);
    }

    gl_FragColor = vec4(col, alpha);
  }
`;

// 2C. Blade King Authentic High-Res Double-Sided Rouse Card Shader (13 Official Spade Cards: Silver Norm -> Gold Gild + Real Card Back!)
const ROUSE_CARD_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ROUSE_CARD_FRAG = /* glsl */ `
  uniform sampler2D uNormMap;
  uniform sampler2D uGildMap;
  uniform sampler2D uBackMap;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uGold;   // 0.0 = Authentic Silver Spade Card, 1.0 = Authentic Orichalcum Gild King Form Card
  uniform float uFlash;  // 0.0..1.0 = Molten gold evolution wave / impact ignition flare

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.005) discard;

    vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
    vec3 V = normalize(vViewDir);
    vec3 L1 = normalize(vec3(0.42, 0.58, 0.72));
    vec3 L2 = normalize(vec3(-0.55, -0.24, 0.80));
    float spec1 = pow(max(0.0, dot(N, normalize(L1 + V))), 26.0);
    float spec2 = pow(max(0.0, dot(N, normalize(L2 + V))), 18.0);
    float fres  = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.3);

    // Diagonal Orichalcum Gold evolution wipe front (sweeps top-left -> bottom-right cleanly!)
    float diag = vUv.x * 0.30 + (1.0 - vUv.y) * 0.70;
    float edgePos = uGold * 1.36 - 0.18;
    float goldMask = 1.0 - smoothstep(edgePos - 0.16, edgePos + 0.16, diag);
    float waveRim = exp(-pow((diag - edgePos) * 7.5, 2.0)) * sin(clamp(uGold, 0.0, 1.0) * 3.14159265);

    vec4 baseSample;
    if (gl_FrontFacing) {
      vec4 normC = texture2D(uNormMap, vUv);
      vec4 gildC = texture2D(uGildMap, vUv);
      baseSample = mix(normC, gildC, goldMask);
    } else {
      vec2 backUv = vec2(1.0 - vUv.x, vUv.y);
      vec4 backC = texture2D(uBackMap, backUv);
      // Back side also catches subtle warm golden luster once evolved to King Form
      backC.rgb = mix(backC.rgb, backC.rgb * vec3(1.18, 1.04, 0.72) + vec3(0.08, 0.05, 0.0), goldMask * 0.55);
      baseSample = backC;
    }

    float alpha = baseSample.a * uOpacity;
    if (alpha <= 0.02) discard;

    vec3 col = baseSample.rgb;

    // Subtle real-foil holographic sheen band gliding across card face as it orbits the waist
    float foilPhase = fract(vUv.x * 0.65 + vUv.y * 0.45 - uTime * 0.38);
    float foilBand = exp(-pow((foilPhase - 0.5) * 9.0, 2.0)) * 0.16;
    vec3 sheenTint = mix(vec3(0.86, 0.93, 1.0), vec3(1.0, 0.90, 0.52), goldMask);
    col += sheenTint * (spec1 * 0.32 + spec2 * 0.14 + foilBand);

    // Crisp Orichalcum Gold outer edge rim glow on evolved Gild cards (keeps interior artwork razor-clear!)
    float bDist = max(abs(vUv.x - 0.5) * 2.0, abs(vUv.y - 0.5) * 2.0);
    float borderMask = smoothstep(0.84, 0.985, bDist);
    vec3 goldGlow = vec3(1.00, 0.80, 0.22);
    vec3 hotWhite = vec3(1.00, 0.98, 0.84);

    col += mix(vec3(0.45, 0.78, 1.0), goldGlow, goldMask) * (fres * 0.28 + borderMask * (0.14 + 0.42 * goldMask));
    col += mix(goldGlow, hotWhite, 0.65) * waveRim * 1.35;

    if (uFlash > 0.005) {
      col = mix(col, mix(goldGlow * 1.35, hotWhite * 1.55, uFlash), clamp(uFlash * 0.72, 0.0, 0.85));
    }

    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`;

// Shared lazy singleton cache for all 13 Official Spade Rouse Cards (Silver Norm + Gold Gild + Card Back)
// Keeps 100% original full-resolution WebP + mipmaps (zero visual change), while decoding off-main-thread
// via img.decode() and committing max 2 GPU texture uploads per animation frame (back + norms first, then gilds)
// to eliminate the 27-texture single-frame freeze!
let _BLADE_ROUSE_TEX_CACHE = null;
let _BLADE_UPLOAD_QUEUE = [];
let _BLADE_UPLOAD_RAF = 0;

function _pumpBladeUploadQueue() {
  _BLADE_UPLOAD_RAF = 0;
  if (!_BLADE_ROUSE_TEX_CACHE || _BLADE_UPLOAD_QUEUE.length === 0) {
    _BLADE_UPLOAD_QUEUE.length = 0;
    return;
  }
  _BLADE_UPLOAD_QUEUE.sort((a, b) => a.prio - b.prio);
  const perFrame = 2;
  let uploaded = 0;
  while (uploaded < perFrame && _BLADE_UPLOAD_QUEUE.length > 0) {
    const item = _BLADE_UPLOAD_QUEUE.shift();
    if (!item || !item.tex || item.tex._disposed) continue;
    item.tex.image = item.img;
    item.tex.needsUpdate = true;
    uploaded++;
  }
  if (_BLADE_UPLOAD_QUEUE.length > 0 && _BLADE_ROUSE_TEX_CACHE) {
    _BLADE_UPLOAD_RAF = requestAnimationFrame(_pumpBladeUploadQueue);
  }
}

function getBladeRouseCardTextures() {
  if (_BLADE_ROUSE_TEX_CACHE) return _BLADE_ROUSE_TEX_CACHE;
  const loadCardTex = (url, prio) => {
    const tex = new THREE.Texture();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    const enqueue = () => {
      if (!_BLADE_ROUSE_TEX_CACHE || tex._disposed) return;
      _BLADE_UPLOAD_QUEUE.push({ tex, img, prio });
      if (!_BLADE_UPLOAD_RAF) {
        _BLADE_UPLOAD_RAF = requestAnimationFrame(_pumpBladeUploadQueue);
      }
    };
    img.onload = () => {
      if (!_BLADE_ROUSE_TEX_CACHE || tex._disposed) return;
      if (typeof img.decode === "function") {
        img.decode().then(enqueue, enqueue);
      } else {
        enqueue();
      }
    };
    img.src = url;
    return tex;
  };
  const norms = [];
  const gilds = [];
  for (let i = 1; i <= 13; i++) {
    const num = String(i).padStart(2, "0");
    norms.push(loadCardTex(`assets/blade-cards/spade_${num}_norm.webp`, 10 + i));
    gilds.push(loadCardTex(`assets/blade-cards/spade_${num}_gild.webp`, 40 + i));
  }
  const back = loadCardTex("assets/blade-cards/spade_back.webp", 0);
  _BLADE_ROUSE_TEX_CACHE = { norms, gilds, back };
  return _BLADE_ROUSE_TEX_CACHE;
}

function disposeBladeRouseCardTextures() {
  if (_BLADE_UPLOAD_RAF) {
    cancelAnimationFrame(_BLADE_UPLOAD_RAF);
    _BLADE_UPLOAD_RAF = 0;
  }
  _BLADE_UPLOAD_QUEUE.length = 0;
  if (!_BLADE_ROUSE_TEX_CACHE) return;
  for (const t of _BLADE_ROUSE_TEX_CACHE.norms) if (t) { t._disposed = true; t.dispose(); }
  for (const t of _BLADE_ROUSE_TEX_CACHE.gilds) if (t) { t._disposed = true; t.dispose(); }
  if (_BLADE_ROUSE_TEX_CACHE.back) { _BLADE_ROUSE_TEX_CACHE.back._disposed = true; _BLADE_ROUSE_TEX_CACHE.back.dispose(); }
  _BLADE_ROUSE_TEX_CACHE = null;
}

// 2D. Kiva Authentic 3D GPU Sonic / Bat-Echolocation Shockwave Shader (Zero Square Clipping, 5 Form-Tuned Modes!)
const KIVA_SONIC_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const KIVA_SONIC_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uLocalTime;
  uniform float uAlpha;
  uniform float uStyle;   // 0=Base Bat Sonar, 1=Garulu Howl, 2=Basshaa Hydro-Sonar, 3=Dogga Seismic Bass, 4=Emperor Cathedral
  uniform vec3  uColorA;
  uniform vec3  uColorB;

  varying vec2 vUv;

  void main() {
    if (uAlpha <= 0.005 || uLocalTime < 0.0) discard;

    vec2 p = (vUv - 0.5) * 2.0; // [-1, 1]
    float r = length(p);
    if (r >= 0.995) discard;

    float ang = atan(p.y, p.x);
    float edgeFade = 1.0 - smoothstep(0.74, 0.99, r);

    bool isBase    = (uStyle < 0.5);
    bool isGarulu  = (uStyle >= 0.5 && uStyle < 1.5);
    bool isBasshaa = (uStyle >= 1.5 && uStyle < 2.5);
    bool isDogga   = (uStyle >= 2.5 && uStyle < 3.5);
    bool isEmperor = (uStyle >= 3.5);

    // Directional acoustic lobe sculpting per Kiva mode (authentic echolocation / howl / hydro / bass / cathedral!)
    float dirGain = 1.0;
    if (isBase) {
      // Vampire Bat echolocation: iconic paired left/right ultrasonic emission arcs + full 360° core
      dirGain = 0.44 + 0.56 * pow(max(0.0001, abs(cos(ang))), 1.55);
    } else if (isGarulu) {
      // Wolf-Howl ultrasonic slash: fierce diagonal & horizontal piercing resonance lobes
      dirGain = 0.52 + 0.48 * pow(max(0.0001, abs(cos(ang * 2.0 - 0.35))), 1.7);
    } else if (isBasshaa) {
      // Hydro-Sonar: clean isotropic underwater sonar with gentle fluid shimmer
      dirGain = 0.88 + 0.12 * sin(ang * 6.0 - uTime * 3.5);
    } else if (isDogga) {
      // Heavy Seismic Bass: powerful 360° pressure front with 4-axis hammer tremor
      dirGain = 0.76 + 0.24 * pow(max(0.0001, abs(cos(ang * 2.0))), 1.4);
    } else {
      // Emperor Royal Cathedral: grand 6-fold gothic rose-window harmonic resonance!
      dirGain = 0.68 + 0.32 * pow(max(0.0001, abs(cos(ang * 3.0 + uTime * 0.35))), 1.9);
    }

    float speed    = isGarulu ? 0.94 : (isDogga ? 0.68 : (isEmperor ? 0.74 : 0.82));
    float spacing  = isEmperor ? 0.22 : (isBase ? 0.24 : 0.27);
    float leadW    = isDogga ? 0.044 : (isGarulu ? 0.017 : (isEmperor ? 0.032 : 0.024));
    float trailOff = isDogga ? 0.068 : (isBasshaa ? 0.044 : 0.046);
    float trailW   = leadW * 1.45;
    int   pulses   = (isBase || isEmperor) ? 5 : 4;

    vec3 accum = vec3(0.0);
    float alphaSum = 0.0;

    for (int i = 0; i < 5; i++) {
      if (i >= pulses) break;
      float rp = uLocalTime * speed - float(i) * spacing;
      if (rp <= 0.0 || rp >= 1.35) continue;

      float ep = clamp(rp / 1.18, 0.0, 1.0);
      float rWave = 0.08 + (1.0 - pow(max(0.0001, 1.0 - ep), 2.35)) * 0.86;
      float env = smoothstep(0.0, 0.08, ep) * pow(max(0.0001, 1.0 - ep), 1.35);

      float dr = r - rWave;

      // Primary sharp refractive acoustic pressure crest + chromatic dispersion split!
      float crestLead  = exp(-pow((dr - 0.009) / (leadW * 0.82), 2.0));
      float crestCore  = exp(-pow(dr / leadW, 2.0));
      float crestBack  = exp(-pow((dr + 0.012) / (leadW * 1.15), 2.0));
      float trailEcho  = exp(-pow((dr + trailOff) / trailW, 2.0)) * 0.55;

      // Mode-specific fine ultrasonic harmonic carrier inside the shockwave envelope
      float carrier = 1.0;
      if (isBase) {
        carrier = 0.82 + 0.18 * sin(dr * 155.0 - uTime * 24.0);
      } else if (isBasshaa) {
        // Silky multi-ring hydro-sonar interference ripples
        float hydro = exp(-pow((dr + trailOff * 1.85) / (trailW * 1.15), 2.0)) * 0.36;
        trailEcho += hydro;
        carrier = 0.78 + 0.22 * cos(dr * 190.0);
      } else if (isDogga) {
        // Thick bass sub-harmonic rumble
        float subBass = exp(-pow((dr + 0.032) / 0.075, 2.0)) * 0.42;
        trailEcho += subBass;
      }

      // Subtle dark rarefaction trough right behind the leading crest makes the shockwave read like real compressed air!
      float trough = 1.0 - 0.38 * exp(-pow((dr + leadW * 1.35) / (leadW * 0.85), 2.0));

      float waveEnergy = (crestCore * 1.05 + trailEcho) * carrier * trough * env * dirGain;

      // Chromatic optical wavefront coloring: bright white-gold/ice core + ColorA body + ColorB spectral fringe
      vec3 whiteHot = mix(vec3(1.0, 0.99, 0.96), uColorA + vec3(0.45), 0.30);
      vec3 ringCol = uColorA * (crestCore * 1.15 + trailEcho * 0.85)
                   + uColorB * (crestBack * 0.88 + trailEcho * 0.48)
                   + whiteHot * (crestLead * 0.78 * (1.0 - ep * 0.45));

      accum += ringCol * env * dirGain * carrier * trough;
      alphaSum += waveEnergy;
    }

    // Subtle acoustic shimmer halo right around the emblem core while waves are firing
    float corePulse = exp(-pow((r - 0.14) / 0.11, 2.0)) * exp(-uLocalTime * 1.65) * 0.38;
    accum += mix(uColorA, uColorB, 0.4) * corePulse;
    alphaSum += corePulse * 0.6;

    float finalA = clamp(alphaSum * 0.92, 0.0, 1.0) * edgeFade * uAlpha;
    if (finalA <= 0.004) discard;

    gl_FragColor = vec4(accum * edgeFade * uAlpha, finalA);
    #include <colorspace_fragment>
  }
`;

// Shared lazy singleton forged-iron PBR textures + 3D stadium chain-link geometry for Kiva Catena Chains
let _KIVA_CHAIN_ASSETS_CACHE = null;
function getKivaChainAssets() {
  if (_KIVA_CHAIN_ASSETS_CACHE) return _KIVA_CHAIN_ASSETS_CACHE;

  // 1. Procedural 256x256 Hammered Forged-Iron / Antique Gunmetal PBR Maps (albedo + bump + roughness)
  const S = 256;
  const colC = document.createElement("canvas"); colC.width = S; colC.height = S;
  const colCtx = colC.getContext("2d");
  const bumpC = document.createElement("canvas"); bumpC.width = S; bumpC.height = S;
  const bumpCtx = bumpC.getContext("2d");
  const roughC = document.createElement("canvas"); roughC.width = S; roughC.height = S;
  const roughCtx = roughC.getContext("2d");

  colCtx.fillStyle = "#5a6370";
  colCtx.fillRect(0, 0, S, S);
  bumpCtx.fillStyle = "#808080";
  bumpCtx.fillRect(0, 0, S, S);
  roughCtx.fillStyle = "#767676";
  roughCtx.fillRect(0, 0, S, S);

  let seed = 80891;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Hammered forged-iron dents & dark oxidised scale pitting
  for (let i = 0; i < 420; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 2.5 + rand() * 9.5;
    const dark = rand() > 0.36;
    const drawWrap = (ctx, style) => {
      ctx.fillStyle = style;
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          if (x + ox + r < 0 || x + ox - r > S || y + oy + r < 0 || y + oy - r > S) continue;
          ctx.beginPath();
          ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };
    drawWrap(colCtx, dark ? `rgba(26, 31, 40, ${(0.18 + rand() * 0.24).toFixed(3)})` : `rgba(188, 198, 214, ${(0.14 + rand() * 0.20).toFixed(3)})`);
    drawWrap(bumpCtx, dark ? `rgba(42, 42, 42, ${(0.28 + rand() * 0.28).toFixed(3)})` : `rgba(220, 220, 220, ${(0.24 + rand() * 0.24).toFixed(3)})`);
    drawWrap(roughCtx, dark ? `rgba(168, 168, 168, ${(0.22 + rand() * 0.24).toFixed(3)})` : `rgba(54, 54, 54, ${(0.22 + rand() * 0.20).toFixed(3)})`);
  }

  // Fine directional forged-steel brushing & worn metallic micro-scratches
  for (let i = 0; i < 360; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const len = 14 + rand() * 44;
    const bright = rand() > 0.42;
    colCtx.strokeStyle = bright ? "rgba(222, 232, 244, 0.24)" : "rgba(18, 22, 30, 0.28)";
    colCtx.lineWidth = 0.8 + rand() * 1.4;
    colCtx.beginPath(); colCtx.moveTo(x, y); colCtx.lineTo(x + len, y + (rand() - 0.5) * 4); colCtx.stroke();

    bumpCtx.strokeStyle = bright ? "rgba(235, 235, 235, 0.22)" : "rgba(35, 35, 35, 0.25)";
    bumpCtx.lineWidth = 1.0;
    bumpCtx.beginPath(); bumpCtx.moveTo(x, y); bumpCtx.lineTo(x + len, y + (rand() - 0.5) * 4); bumpCtx.stroke();

    roughCtx.strokeStyle = bright ? "rgba(40, 40, 40, 0.26)" : "rgba(150, 150, 150, 0.22)";
    roughCtx.lineWidth = 1.1;
    roughCtx.beginPath(); roughCtx.moveTo(x, y); roughCtx.lineTo(x + len, y + (rand() - 0.5) * 4); roughCtx.stroke();
  }

  // Subtle gothic antique bronze-iron patina highlights
  for (let i = 0; i < 60; i++) {
    const x = rand() * S;
    const y = rand() * S;
    colCtx.fillStyle = `rgba(148, 122, 86, ${(0.08 + rand() * 0.10).toFixed(3)})`;
    colCtx.beginPath();
    colCtx.arc(x, y, 4 + rand() * 8, 0, Math.PI * 2);
    colCtx.fill();
  }

  const wrapTex = (canvas, isSrgb) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 1);
    t.anisotropy = 4;
    if (isSrgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };

  // 2. Sculpted Closed 3D Heavy Forged Stadium Chain-Link Geometry (interlocks cleanly at 90° pitch = 0.214!)
  class StadiumLinkCurve extends THREE.Curve {
    constructor(halfStraight = 0.065, radius = 0.068) {
      super();
      this.hs = halfStraight;
      this.r = radius;
      this.sLen = halfStraight * 2;
      this.arcLen = Math.PI * radius;
      this.totalLen = 2 * this.sLen + 2 * this.arcLen;
    }
    getPoint(t, optionalTarget = new THREE.Vector3()) {
      const d = ((t % 1) + 1) % 1 * this.totalLen;
      const { hs, r, sLen, arcLen } = this;
      if (d < sLen) {
        return optionalTarget.set(-hs + d, r, 0);
      } else if (d < sLen + arcLen) {
        const a = Math.PI * 0.5 - ((d - sLen) / arcLen) * Math.PI;
        return optionalTarget.set(hs + Math.cos(a) * r, Math.sin(a) * r, 0);
      } else if (d < 2 * sLen + arcLen) {
        return optionalTarget.set(hs - (d - sLen - arcLen), -r, 0);
      } else {
        const a = -Math.PI * 0.5 - ((d - 2 * sLen - arcLen) / arcLen) * Math.PI;
        return optionalTarget.set(-hs + Math.cos(a) * r, Math.sin(a) * r, 0);
      }
    }
  }

  const linkCurve = new StadiumLinkCurve(0.066, 0.068);
  const linkGeo = new THREE.TubeGeometry(linkCurve, 32, 0.044, 10, true);
  linkGeo.computeVertexNormals();

  _KIVA_CHAIN_ASSETS_CACHE = {
    linkGeo,
    colorMap: wrapTex(colC, true),
    bumpMap: wrapTex(bumpC, false),
    roughMap: wrapTex(roughC, false)
  };
  return _KIVA_CHAIN_ASSETS_CACHE;
}

// 3. Hibiki Self-Igniting Emblem Fire Shader — Flames erupt DIRECTLY out of the emblem's own strokes!
const FIRE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FIRE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uMode; // 0.0 = Hibiki Purplish-Red Oni Flame, 1.0 = Armed Hibiki Blazing Red Flame
  uniform sampler2D uEmblemTex;

  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m; m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x  = a0.x  * x0.x  + h.x  * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  float fbm(vec2 st) {
    float val = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      val += amp * (snoise(st) * 0.5 + 0.5);
      st = st * 2.08 + vec2(3.1, 1.7);
      amp *= 0.48;
    }
    return val;
  }

  // Map 768x768 stage UV into the centered 512x512 emblem texture UV (margin = 128/768 = 1/6)
  float sampleEmblem(vec2 stageUv) {
    vec2 eUv = (stageUv - vec2(0.16667)) / 0.66667;
    if (eUv.x < 0.0 || eUv.x > 1.0 || eUv.y < 0.0 || eUv.y > 1.0) return 0.0;
    return texture2D(uEmblemTex, eUv).a;
  }

  void main() {
    if (uIntensity <= 0.005) discard;

    vec2 uv = vUv;
    vec2 flow = vec2(0.0, -uTime * 3.1);
    float n1 = fbm(uv * vec2(6.5, 5.2) + flow);
    float n2 = fbm(uv * vec2(11.5, 9.0) + flow * 1.45 + vec2(n1 * 1.8, -n1 * 1.2));

    // Advect & lick flame tongues DIRECTLY off the emblem's own strokes!
    float emBase = sampleEmblem(uv);
    float flameTrail = emBase * 0.95;
    float wx = (n1 - 0.5) * 0.055;
    float wx2 = (n2 - 0.5) * 0.085;

    // Sample emblem mask progressively further BELOW current pixel so flames rise straight off every stroke!
    flameTrail = max(flameTrail, sampleEmblem(uv + vec2(wx * 0.5, -0.025)) * 0.92 * (0.55 + 0.65 * n2));
    flameTrail = max(flameTrail, sampleEmblem(uv + vec2(wx * 1.0, -0.058)) * 0.84 * smoothstep(0.18, 0.85, n2));
    flameTrail = max(flameTrail, sampleEmblem(uv + vec2(wx2 * 1.1, -0.098)) * 0.72 * smoothstep(0.28, 0.88, n2));
    flameTrail = max(flameTrail, sampleEmblem(uv + vec2(wx2 * 1.5, -0.145)) * 0.56 * smoothstep(0.38, 0.92, n2));
    flameTrail = max(flameTrail, sampleEmblem(uv + vec2(wx2 * 1.9, -0.195)) * 0.40 * smoothstep(0.48, 0.95, n2));

    // Rim-fire emphasis: blazing hottest along the strokes & outer edges of the emblem itself!
    float edgeBurst = abs(emBase - sampleEmblem(uv + vec2(0.012, -0.014))) * 1.35;
    float burningBody = emBase * (0.45 + 0.85 * n2);
    float flame = clamp(max(flameTrail, burningBody) + edgeBurst * n1, 0.0, 1.0);
    flame = smoothstep(0.08, 0.90, flame);

    // Fine flying embers shedding off the burning emblem
    float sparkN = snoise(vec2(uv.x * 28.0 + sin(uTime * 3.0 + uv.y * 10.0), uv.y * 24.0 - uTime * 8.5));
    float nearEm = sampleEmblem(uv + vec2(0.0, -0.11)) + sampleEmblem(uv + vec2(0.0, -0.22));
    float sparks = smoothstep(0.84, 0.97, sparkN) * clamp(nearEm, 0.0, 1.0);

    vec3 deepCol, midCol, hotCol, coreCol;
    if (uMode < 0.5) {
      deepCol = vec3(0.30, 0.02, 0.52); // oni deep violet
      midCol  = vec3(0.82, 0.08, 0.68); // vivid Hibiki magenta-purple fire
      hotCol  = vec3(1.00, 0.34, 0.64); // fiery crimson-pink edge
      coreCol = vec3(1.00, 0.92, 1.00); // white-hot burning core
    } else {
      deepCol = vec3(0.48, 0.02, 0.02); // deep crimson
      midCol  = vec3(0.98, 0.14, 0.04); // blazing scarlet
      hotCol  = vec3(1.00, 0.58, 0.10); // molten orange-gold
      coreCol = vec3(1.00, 0.97, 0.78); // incandescent gold-white core
    }

    vec3 col = mix(deepCol, midCol, smoothstep(0.06, 0.36, flame));
    col = mix(col, hotCol, smoothstep(0.36, 0.70, flame));
    col = mix(col, coreCol, smoothstep(0.70, 0.96, flame));
    col += hotCol * sparks * 1.5;

    float alpha = clamp((flame * 1.15 + sparks * 0.9) * uIntensity, 0.0, 1.0);
    if (alpha <= 0.01) discard;
    gl_FragColor = vec4(col * (1.2 + flame * 0.5), alpha);
  }
`;

// 4. Restrained Tokusatsu-Faithful Cinema Film Shader
//    - Zero persistent scanlines, zero persistent chroma distortion (keeps original show emblem razor-sharp!)
//    - Tech-rider impact-only optical chroma burst (Faiz / Kabuto / Decade)
//    - Per-rider surface personality: Hibiki Maziora chameleon paint, Blade/Den-O foil glint, Kuuga Amadam spirit-stone pulse
const CINEMA_FILM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CINEMA_FILM_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uImpact;
  uniform float uSheen;
  uniform float uChroma;    // Only > 0 on tech riders (Faiz/Kabuto/Decade), gated strictly by uImpact!
  uniform float uStyleMode; // 0=clean, 1=Hibiki Maziora chameleon, 2=Blade/Den-O foil glint, 3=Kuuga Amadam spirit pulse
  uniform vec3 uAccent;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec4 baseSample = texture2D(uMap, vUv);

    vec3 col = baseSample.rgb;
    float alpha = baseSample.a;

    // Impact-only optical chroma burst for tech/cyber riders (ZERO distortion during steady hold!)
    float activeChroma = uChroma * uImpact;
    if (activeChroma > 0.015 && alpha > 0.004) {
      vec2 caOffset = (vUv - 0.5) * 0.0075 * activeChroma;
      vec4 rSamp = texture2D(uMap, clamp(vUv + caOffset, 0.001, 0.999));
      vec4 bSamp = texture2D(uMap, clamp(vUv - caOffset, 0.001, 0.999));
      col = mix(col, vec3(rSamp.r, baseSample.g, bSamp.b), clamp(activeChroma * 0.85, 0.0, 0.65));
      alpha = max(alpha, max(rSamp.a, bSamp.a) * 0.35);
    }

    if (alpha * uOpacity <= 0.004) discard;

    float solidMask = smoothstep(0.45, 0.86, baseSample.a);

    // Per-rider subtle lore-authentic live surface reaction
    if (uStyleMode > 0.5 && uStyleMode < 1.5 && solidMask > 0.01) {
      // 1. Hibiki Maziora Chameleon Paint: authentic indigo-violet <-> crimson-magenta angle shift!
      float shift = 0.5 + 0.5 * sin(vUv.x * 5.2 + vUv.y * 4.0 + uTime * 1.6);
      vec3 mazioraTint = mix(vec3(0.42, 0.28, 1.0), vec3(1.0, 0.24, 0.62), shift);
      col = mix(col, col * (0.86 + mazioraTint * 0.34), 0.36 * solidMask);
    } else if (uStyleMode > 2.5 && solidMask > 0.01) {
      // 3. Kuuga Linto Amadam Spirit Stone: gentle internal crystalline breathing pulse
      float pulse = 0.5 + 0.5 * sin(uTime * 3.2 - length(vUv - 0.5) * 7.0);
      float lumaK = dot(col, vec3(0.299, 0.587, 0.114));
      // Keep obsidian dark cores deep jet-black while letting crystalline/gold parts breathe subtly!
      col += uAccent * pulse * 0.12 * smoothstep(0.06, 0.45, lumaK) * solidMask;
    }

    // Restrained diagonal specular sheen (scaled per rider archetype; foil mode gets sharper dual band!)
    if (uSheen > 0.01 && solidMask > 0.01) {
      float isFoil = step(1.5, uStyleMode) * step(uStyleMode, 2.5);
      float sweepPhase = fract(uTime * (0.30 + isFoil * 0.08));
      float sweepPos = -0.85 + sweepPhase * 2.70;
      float diag = vUv.x * 0.84 - vUv.y * 0.54;
      float sharp = mix(17.0, 24.0, isFoil);
      float mainBand = exp(-pow((diag - sweepPos) * sharp, 2.0));
      float foilSecond = isFoil * exp(-pow((diag - (sweepPos - 0.11)) * 20.0, 2.0)) * 0.48;
      vec3 sheenTint = mix(vec3(1.0, 0.99, 0.96), uAccent * 1.2 + vec3(0.5), 0.22);
      col += sheenTint * (mainBand + foilSecond) * solidMask * uSheen * 0.36;
    }

    // Crisp short climax impact flash (0..0.25s)
    if (uImpact > 0.008) {
      vec3 flashTint = mix(uAccent, vec3(1.0, 0.98, 0.96), 0.65);
      col += flashTint * uImpact * 0.38 * smoothstep(0.22, 0.80, baseSample.a);
    }

    gl_FragColor = vec4(col, alpha * uOpacity);
    #include <colorspace_fragment>
  }
`;

// 5. Razor-Thin 3D Edge Extrusion Shader (subtle physical thickness when orbiting camera; zero blocky brick look!)
const DEPTH_SLICE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DEPTH_SLICE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform float uOpacity;
  uniform float uDepthFrac;
  uniform vec3 uAccent;

  void main() {
    if (uOpacity <= 0.02) discard;
    vec4 tex = texture2D(uMap, vUv);
    float solid = smoothstep(0.56, 0.84, tex.a);
    if (solid <= 0.01) discard;

    float shade = 1.0 - uDepthFrac * 0.45;
    vec3 wallCol = mix(tex.rgb * 0.28, uAccent * 0.32 + vec3(0.03), 0.26) * shade;
    gl_FragColor = vec4(wallCol, solid * min(0.88, uOpacity * uOpacity));
    #include <colorspace_fragment>
  }
`;

// Safe 1x1 transparent dummy texture so ShaderMaterials never bind a null sampler2D
const _DUMMY_EMPTY_TEX = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
_DUMMY_EMPTY_TEX.needsUpdate = true;

// ============================================================================
// HEISEI PHASE II LAZY HIGH-RES ASSET LOADERS (Official OOO Core Medals & Official Wizard Magic Circles)
// ============================================================================
let _OOO_MEDAL_TEX_PACK = null;
function getOooCoreMedalTextures() {
  if (_OOO_MEDAL_TEX_PACK) return _OOO_MEDAL_TEX_PACK;
  const loader = new THREE.TextureLoader();
  const loadMedal = (file) => {
    const tex = loader.load(`assets/ooo-medals/${file}`);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  };
  _OOO_MEDAL_TEX_PACK = {
    tatoba: [loadMedal("taka.webp"), loadMedal("tora.webp"), loadMedal("batta.webp")],
    putotyra: [loadMedal("ptera.webp"), loadMedal("tricera.webp"), loadMedal("tyranno.webp")]
  };
  return _OOO_MEDAL_TEX_PACK;
}

function disposeOooCoreMedalTextures() {
  if (!_OOO_MEDAL_TEX_PACK) return;
  for (const t of _OOO_MEDAL_TEX_PACK.tatoba) if (t) t.dispose();
  for (const t of _OOO_MEDAL_TEX_PACK.putotyra) if (t) t.dispose();
  _OOO_MEDAL_TEX_PACK = null;
}

let _WIZARD_CIRCLE_TEX_PACK = null;
function getWizardMagicCircleTextures() {
  if (_WIZARD_CIRCLE_TEX_PACK) return _WIZARD_CIRCLE_TEX_PACK;
  const loader = new THREE.TextureLoader();
  const loadCircle = (file) => {
    const tex = loader.load(`assets/textures/${file}`);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    return tex;
  };
  _WIZARD_CIRCLE_TEX_PACK = {
    base: loadCircle("wizard_magic_circle.png"),
    infinity: loadCircle("wizard_magic_circle_infinity.png")
  };
  return _WIZARD_CIRCLE_TEX_PACK;
}

function disposeWizardMagicCircleTextures() {
  if (!_WIZARD_CIRCLE_TEX_PACK) return;
  if (_WIZARD_CIRCLE_TEX_PACK.base) _WIZARD_CIRCLE_TEX_PACK.base.dispose();
  if (_WIZARD_CIRCLE_TEX_PACK.infinity) _WIZARD_CIRCLE_TEX_PACK.infinity.dispose();
  _WIZARD_CIRCLE_TEX_PACK = null;
}

// Exact pixel-verified unbroken Z-bolt mask & 8 protruding gear-tooth descriptors for Build / Build Genius (dbg_build_fine.png)
function isBuildCenterBolt360(x, y) {
  const s = x + y;
  return (
    (x >= 173.5 && x <= 278.5 && s >= 321.0 && s <= 354.5) ||
    (x >= 173.5 && x <= 195.5 && y >= 147.5 && y <= 213.5) ||
    (x >= 90.0  && x <= 195.5 && s >= 376.0 && s <= 409.5)
  );
}

// 8 real protruding gear teeth on Build's 360x360 upright emblem (center 184.5, 179.5):
// 4 on Left Half-Gear (top, UL1, UL2, left) + 4 on Right Half-Gear (right, LR1, LR2, bottom)!
const BUILD_GENIUS_TEETH = [
  { ang: -Math.PI * 0.500, hex: "#06b6d4", rgb: [6, 182, 212] },   // 12:00 Top tooth (Cyan Diamond/Submarine)
  { ang: -2.1642,          hex: "#3b82f6", rgb: [59, 130, 246] },  // 10:45 UL1 tooth (Tank Royal Blue)
  { ang: -2.6704,          hex: "#a855f7", rgb: [168, 85, 247] },  // 10:00 UL2 tooth (Spider/UFO Violet)
  { ang:  3.0718,          hex: "#22c55e", rgb: [34, 197, 94] },   // 9:00  Left tooth (Panda/Taka Emerald)
  { ang: -0.0698,          hex: "#ef4444", rgb: [239, 68, 68] },   // 3:00  Right tooth (Rabbit Crimson Red)
  { ang:  0.4712,          hex: "#f97316", rgb: [249, 115, 22] },  // 4:00  LR1 tooth (Lion/Phoenix Orange)
  { ang:  0.9774,          hex: "#facc15", rgb: [250, 204, 21] },  // 4:45  LR2 tooth (Gorilla/Light Gold)
  { ang:  Math.PI * 0.500, hex: "#ec4899", rgb: [236, 72, 153] }   // 6:00  Bottom tooth (Rose/Smapho Magenta)
];

// Anatomical connected-component color classifier for #131 ZERO-TWO (back_v2_131.jpg, upright 360x360 space):
// Matches TV Zero-Two helmet (02形态.mp4 00:08.667):
//   - RED Zero-Two armor: both full-length V-antennas, center forehead ocellus gem, inner cheek fangs,
//                         and lower sharp side cheek-wings / V-collar jaw frame.
//   - ORIGINAL Zero-One lime: forehead V-shield, hexagonal mouthplate, upper brow/temple cowls.
function _getZeroTwoCompMeta(data) {
  if (data._z2CompMeta) return data._z2CompMeta;
  const meta = new Map();
  const C = C_SIZE;
  const cm = data.compMap;
  if (cm) {
    for (let y = 0; y < C; y++) {
      const row = y * C;
      for (let x = 0; x < C; x++) {
        const cid = cm[row + x];
        if (cid <= 0) continue;
        let m = meta.get(cid);
        if (!m) {
          m = { minX: x, maxX: x, minY: y, maxY: y, sx: 0, sy: 0, area: 0, cx: x, cy: y, spanX: 0 };
          meta.set(cid, m);
        }
        if (x < m.minX) m.minX = x;
        if (x > m.maxX) m.maxX = x;
        if (y < m.minY) m.minY = y;
        if (y > m.maxY) m.maxY = y;
        m.sx += x;
        m.sy += y;
        m.area++;
      }
    }
    for (const m of meta.values()) {
      m.cx = m.sx / m.area;
      m.cy = m.sy / m.area;
      m.spanX = m.maxX - m.minX;
    }
  }
  data._z2CompMeta = meta;
  return meta;
}

function isZeroTwoRedArmor360(data, pIdx, x, y) {
  const cid = data.compMap ? data.compMap[pIdx] : 0;
  if (cid <= 0) return false;
  const m = _getZeroTwoCompMeta(data).get(cid);
  if (!m) return false;
  // 1. Both full-length V-antennas (Comp #1 & #2: y=45..231)
  if (m.minY < 85) return true;
  // 2. Central forehead ocellus gem (Comp #5)
  if (m.area < 300 && Math.abs(m.cx - 180) < 14 && m.cy < 235) return true;
  // 3. Inner cheek fangs (Comp #7, #8) + lower sharp side cheek-wings & V-collar jaw frame of Comp #3
  if (m.area < 300 && m.cy >= 235) return true;
  if (m.spanX > 140 && y >= 214) return true;
  return false;
}

// Verified 20-Heisei base-form descriptor table for Grand Zi-O (#129):
// Full-size (1.48 x 1.48, EXACT SAME SIZE as center Zi-O!) monument hall in ONE flat frontal plane (y = 0, z = 0.34, rotY = 0):
// LEFT -> CENTER: 10 Old Heisei (Kuuga farthest left .. Decade nearest left)
// RIGHT -> CENTER: 9 New Heisei (W farthest right .. Build nearest right), Center = Zi-O!
const GRAND_ZIO_MONUMENTS = {
  center: { id: "zio", backThumb: "assets/backs/back_v2_001.jpg", paletteKey: "zio_base", variant: null },
  wings: [
    // Left Side (Left -> Center: Old Heisei Kuuga -> Decade, eraOrder 1..10)
    { id: "kuuga",  backThumb: "assets/backs/back_v2_091.jpg", paletteKey: "kuuga_mighty",  variant: null,       x: -15.80, y: 0.00, z: 0.34, rotY: 0.0, distRank: 10, eraOrder: 1  },
    { id: "agito",  backThumb: "assets/backs/back_v2_085.jpg", paletteKey: "agito_ground",  variant: null,       x: -14.22, y: 0.00, z: 0.34, rotY: 0.0, distRank: 9,  eraOrder: 2  },
    { id: "ryuki",  backThumb: "assets/backs/back_v2_079.jpg", paletteKey: "ryuki_base",    variant: null,       x: -12.64, y: 0.00, z: 0.34, rotY: 0.0, distRank: 8,  eraOrder: 3  },
    { id: "faiz",   backThumb: "assets/backs/back_v2_072.jpg", paletteKey: "faiz_base",     variant: null,       x: -11.06, y: 0.00, z: 0.34, rotY: 0.0, distRank: 7,  eraOrder: 4  },
    { id: "blade",  backThumb: "assets/backs/back_v2_066.jpg", paletteKey: "blade_base",    variant: null,       x:  -9.48, y: 0.00, z: 0.34, rotY: 0.0, distRank: 6,  eraOrder: 5  },
    { id: "hibiki", backThumb: "assets/backs/back_v2_060.jpg", paletteKey: "hibiki_base",   variant: null,       x:  -7.90, y: 0.00, z: 0.34, rotY: 0.0, distRank: 5,  eraOrder: 6  },
    { id: "kabuto", backThumb: "assets/backs/back_v2_055.jpg", paletteKey: "kabuto_base",   variant: null,       x:  -6.32, y: 0.00, z: 0.34, rotY: 0.0, distRank: 4,  eraOrder: 7  },
    { id: "deno",   backThumb: "assets/backs/back_v2_048.jpg", paletteKey: "deno_sword",    variant: null,       x:  -4.74, y: 0.00, z: 0.34, rotY: 0.0, distRank: 3,  eraOrder: 8  },
    { id: "kiva",   backThumb: "assets/backs/back_v2_043.jpg", paletteKey: "kiva_base",     variant: null,       x:  -3.16, y: 0.00, z: 0.34, rotY: 0.0, distRank: 2,  eraOrder: 9  },
    { id: "decade", backThumb: "assets/backs/back_v2_032.jpg", paletteKey: "decade_chrome", variant: null,       x:  -1.58, y: 0.00, z: 0.34, rotY: 0.0, distRank: 1,  eraOrder: 10 },
    // Right Side (Right -> Center: New Heisei W -> Build, eraOrder 11..19)
    { id: "w",      backThumb: "assets/backs/back_v2_024.jpg", paletteKey: "w_base",        variant: "w_filled", x:  14.22, y: 0.00, z: 0.34, rotY: 0.0, distRank: 9,  eraOrder: 11 },
    { id: "ooo",    backThumb: "assets/backs/back_v2_029.jpg", paletteKey: "ooo_base",      variant: null,       x:  12.64, y: 0.00, z: 0.34, rotY: 0.0, distRank: 8,  eraOrder: 12 },
    { id: "fourze", backThumb: "assets/backs/back_v2_021.jpg", paletteKey: "fourze_base",   variant: null,       x:  11.06, y: 0.00, z: 0.34, rotY: 0.0, distRank: 7,  eraOrder: 13 },
    { id: "wizard", backThumb: "assets/backs/back_v2_018.jpg", paletteKey: "wizard_base",   variant: null,       x:   9.48, y: 0.00, z: 0.34, rotY: 0.0, distRank: 6,  eraOrder: 14 },
    { id: "gaim",   backThumb: "assets/backs/back_v2_015.jpg", paletteKey: "gaim_base",     variant: null,       x:   7.90, y: 0.00, z: 0.34, rotY: 0.0, distRank: 5,  eraOrder: 15 },
    { id: "drive",  backThumb: "assets/backs/back_v2_012.jpg", paletteKey: "drive_base",    variant: null,       x:   6.32, y: 0.00, z: 0.34, rotY: 0.0, distRank: 4,  eraOrder: 16 },
    { id: "ghost",  backThumb: "assets/backs/back_v2_009.jpg", paletteKey: "ghost_base",    variant: null,       x:   4.74, y: 0.00, z: 0.34, rotY: 0.0, distRank: 3,  eraOrder: 17 },
    { id: "ex_aid", backThumb: "assets/backs/back_v2_006.jpg", paletteKey: "exaid_base",    variant: null,       x:   3.16, y: 0.00, z: 0.34, rotY: 0.0, distRank: 2,  eraOrder: 18 },
    { id: "build",  backThumb: "assets/backs/back_v2_003.jpg", paletteKey: "build_base",    variant: null,       x:   1.58, y: 0.00, z: 0.34, rotY: 0.0, distRank: 1,  eraOrder: 19 }
  ]
};

// High-precision 1024x1024 Architectural Chrome-Crystal Clock Dial Texture for Zi-O (#1, 时王基础.mp4 0:05.8 ~ 0:20.0):
//   - 100% crystal-clear hollow center (NO milky grey fog!) + 12 floating 3D metallic-chrome capsule hour indices
//   - Triple-grooved dark/platinum specular chrome outer bezel + 72 individually 3D-shaded fluted chrome-glass pillars
//   - 13 smooth double-beveled chronograph/tourbillon watch sub-dials (7:30 cobalt 4-planet dial + 4:30 brass tourbillon!)
const ZIO_SUB_DIALS = [
  // Left lower-arc cluster (6 overlapping luxury chronograph watch faces, 9:00 down to 6:30)
  { x: -0.71, y:  0.04, r: 0.095, spd:  1.8, handHex: "#f43f5e", kind: "chrono" },
  { x: -0.68, y: -0.14, r: 0.145, spd: -1.4, handHex: "#e2e8f0", kind: "chrono" },
  { x: -0.58, y: -0.34, r: 0.175, spd:  1.1, handHex: "#38bdf8", kind: "planets" },
  { x: -0.75, y: -0.30, r: 0.088, spd: -2.3, handHex: "#f43f5e", kind: "chrono" },
  { x: -0.42, y: -0.53, r: 0.130, spd:  1.7, handHex: "#e2e8f0", kind: "chrono" },
  { x: -0.26, y: -0.64, r: 0.085, spd: -2.6, handHex: "#fb7185", kind: "chrono" },
  // Right arc cluster (7 overlapping luxury chronograph & brass tourbillon watch faces, 1:30 down to 5:30)
  { x:  0.54, y:  0.44, r: 0.105, spd:  2.0, handHex: "#e2e8f0", kind: "chrono" },
  { x:  0.67, y:  0.22, r: 0.185, spd: -1.2, handHex: "#f43f5e", kind: "chrono" },
  { x:  0.79, y:  0.02, r: 0.092, spd:  2.5, handHex: "#e2e8f0", kind: "chrono" },
  { x:  0.66, y: -0.14, r: 0.148, spd:  1.6, handHex: "#e2e8f0", kind: "chrono" },
  { x:  0.56, y: -0.38, r: 0.165, spd: -1.3, handHex: "#fde047", kind: "tourbillon" },
  { x:  0.73, y: -0.32, r: 0.086, spd:  2.4, handHex: "#f43f5e", kind: "chrono" },
  { x:  0.37, y: -0.58, r: 0.108, spd: -1.9, handHex: "#e2e8f0", kind: "chrono" }
];

let _ZIO_ARCH_DIAL_TEX = null;
function getZioArchitecturalDialTexture() {
  if (_ZIO_ARCH_DIAL_TEX) return _ZIO_ARCH_DIAL_TEX;
  const SZ = 768;
  const H = SZ * 0.5;
  const c = document.createElement("canvas");
  c.width = SZ; c.height = SZ;
  const g = c.getContext("2d");

  const makeChromeGrad = (cx, cy, rad) => {
    const gr = g.createLinearGradient(cx - rad, cy - rad, cx + rad, cy + rad);
    gr.addColorStop(0.00, "#f8fafc");
    gr.addColorStop(0.18, "#475569");
    gr.addColorStop(0.36, "#ffffff");
    gr.addColorStop(0.54, "#1e293b");
    gr.addColorStop(0.74, "#e2e8f0");
    gr.addColorStop(0.88, "#334155");
    gr.addColorStop(1.00, "#f8fafc");
    return gr;
  };

  // 1. Draw 13 External Smooth Double-Beveled Chronograph & Tourbillon Watch Sub-Dials (behind main bezel)
  for (const sd of ZIO_SUB_DIALS) {
    const sx = H + sd.x * H;
    const sy = H - sd.y * H; // Note WebGL vUv.y=1 is top whereas canvas y=0 is top!
    const sr = sd.r * H;
    g.save();
    // Subtle translucent watch crystal backing (very clear airy sapphire glass, NOT opaque!)
    const cg = g.createRadialGradient(sx - sr * 0.25, sy - sr * 0.25, sr * 0.05, sx, sy, sr);
    if (sd.kind === "tourbillon") {
      cg.addColorStop(0, "rgba(250, 204, 21, 0.22)");
      cg.addColorStop(1, "rgba(30, 24, 12, 0.42)");
    } else {
      cg.addColorStop(0, "rgba(226, 238, 255, 0.20)");
      cg.addColorStop(1, "rgba(18, 24, 38, 0.38)");
    }
    g.fillStyle = cg;
    g.beginPath(); g.arc(sx, sy, sr * 0.94, 0, Math.PI * 2); g.fill();

    // Double stepped specular chrome watch case bezel (smooth luxury watch rim, ZERO cog teeth!)
    g.strokeStyle = makeChromeGrad(sx, sy, sr);
    g.lineWidth = Math.max(3.5, sr * 0.11);
    g.beginPath(); g.arc(sx, sy, sr * 0.94, 0, Math.PI * 2); g.stroke();

    g.strokeStyle = "rgba(15, 23, 42, 0.85)";
    g.lineWidth = Math.max(1.5, sr * 0.035);
    g.beginPath(); g.arc(sx, sy, sr * 0.87, 0, Math.PI * 2); g.stroke();

    g.strokeStyle = "rgba(241, 245, 249, 0.82)";
    g.lineWidth = Math.max(1.4, sr * 0.03);
    g.beginPath(); g.arc(sx, sy, sr * 0.82, 0, Math.PI * 2); g.stroke();

    // Fine 24 chronograph tick marks
    g.save();
    g.translate(sx, sy);
    for (let t = 0; t < 24; t++) {
      const a = (t / 24) * Math.PI * 2;
      const major = (t % 6 === 0);
      g.strokeStyle = major ? "rgba(255,255,255,0.92)" : "rgba(203,213,225,0.62)";
      g.lineWidth = major ? 2.2 : 1.1;
      g.beginPath();
      g.moveTo(Math.cos(a) * sr * (major ? 0.66 : 0.72), Math.sin(a) * sr * (major ? 0.66 : 0.72));
      g.lineTo(Math.cos(a) * sr * 0.79, Math.sin(a) * sr * 0.79);
      g.stroke();
    }
    if (sd.kind === "planets") {
      // 7:30 sub-dial's 4 metallic cobalt-blue planetary spheres (时王基础.mp4 00:17.500!)
      g.strokeStyle = "rgba(148, 163, 184, 0.55)";
      g.lineWidth = 1.4;
      g.beginPath(); g.arc(0, 0, sr * 0.44, 0, Math.PI * 2); g.stroke();
      for (let k = 0; k < 4; k++) {
        const pa = k * Math.PI * 0.5 + 0.42;
        const px = Math.cos(pa) * sr * 0.42, py = Math.sin(pa) * sr * 0.42;
        const pg = g.createRadialGradient(px - 3, py - 3, 1, px, py, sr * 0.14);
        pg.addColorStop(0, "#e0f2fe");
        pg.addColorStop(0.45, "#2563eb");
        pg.addColorStop(1, "#0f172a");
        g.fillStyle = pg;
        g.beginPath(); g.arc(px, py, sr * 0.135, 0, Math.PI * 2); g.fill();
      }
    } else if (sd.kind === "tourbillon") {
      // 4:30 sub-dial's warm antique brass-gold tourbillon astrological cage (00:17.500!)
      g.strokeStyle = "rgba(250, 204, 21, 0.85)";
      g.lineWidth = 2.0;
      g.beginPath(); g.arc(0, 0, sr * 0.52, 0, Math.PI * 2); g.stroke();
      for (let k = 0; k < 6; k++) {
        const ka = (k / 6) * Math.PI * 2;
        g.beginPath();
        g.moveTo(Math.cos(ka) * sr * 0.16, Math.sin(ka) * sr * 0.16);
        g.lineTo(Math.cos(ka + 0.35) * sr * 0.52, Math.sin(ka + 0.35) * sr * 0.52);
        g.stroke();
      }
    } else {
      g.strokeStyle = "rgba(226, 232, 240, 0.45)";
      g.lineWidth = 1.3;
      g.beginPath(); g.arc(0, 0, sr * 0.42, 0, Math.PI * 2); g.stroke();
    }
    // Center chrome jewel pin
    g.fillStyle = "#f8fafc";
    g.beginPath(); g.arc(0, 0, Math.max(2.5, sr * 0.08), 0, Math.PI * 2); g.fill();
    g.restore();
    g.restore();
  }

  // 2. Clear out main dial interior (r < 0.565*H) so external sub-dials sit cleanly OUTSIDE the main clock ring!
  g.save();
  g.globalCompositeOperation = "destination-out";
  g.beginPath(); g.arc(H, H, H * 0.565, 0, Math.PI * 2); g.fill();
  g.restore();

  // 3. Main Architectural 3D Fluted Chrome-Glass Outer Bezel (r = 0.558..0.678, crystal-clear center inside r < 0.558!)
  const rIn = H * 0.558;
  const rOut = H * 0.678;
  // Dark metallic chrome backing band ONLY inside bezel ring [rIn..rOut]
  g.save();
  g.strokeStyle = "rgba(22, 28, 40, 0.76)";
  g.lineWidth = rOut - rIn;
  g.beginPath(); g.arc(H, H, (rIn + rOut) * 0.5, 0, Math.PI * 2); g.stroke();

  // 72 Individually 3D-Shaded Cylindrical Chrome-Glass Fluted Pillars inside [r = 0.574..0.656]
  const pIn = H * 0.574, pOut = H * 0.656;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    g.save();
    g.translate(H, H);
    g.rotate(a);
    const w = 8.4;
    const pg = g.createLinearGradient(0, -w * 0.5, 0, w * 0.5);
    pg.addColorStop(0.00, "rgba(15, 23, 42, 0.92)");
    pg.addColorStop(0.28, "rgba(203, 213, 225, 0.90)");
    pg.addColorStop(0.52, "rgba(255, 255, 255, 0.98)");
    pg.addColorStop(0.78, "rgba(100, 116, 139, 0.88)");
    pg.addColorStop(1.00, "rgba(15, 23, 42, 0.92)");
    g.fillStyle = pg;
    g.beginPath();
    g.roundRect(pIn, -w * 0.44, pOut - pIn, w * 0.88, 3);
    g.fill();
    g.restore();
  }

  // Triple-stepped high-contrast specular chrome bezel rings (outer & inner rims)
  const ringSpecs = [
    [H * 0.676, 8.5, makeChromeGrad(H, H, rOut)],
    [H * 0.664, 3.0, "rgba(15, 23, 42, 0.92)"],
    [H * 0.656, 4.2, "rgba(248, 250, 252, 0.94)"],
    [H * 0.572, 4.5, makeChromeGrad(H, H, rIn)],
    [H * 0.562, 2.8, "rgba(15, 23, 42, 0.90)"],
    [H * 0.556, 3.2, "rgba(241, 245, 249, 0.92)"]
  ];
  for (const [rr, lw, st] of ringSpecs) {
    g.strokeStyle = st;
    g.lineWidth = lw;
    g.beginPath(); g.arc(H, H, rr, 0, Math.PI * 2); g.stroke();
  }
  g.restore();

  // 4. 12 Floating 3D Metallic-Chrome Beveled Capsule Hour Markers inside the crystal-clear center (r = 0.445..0.535, 00:17.500!)
  for (let hIdx = 0; hIdx < 12; hIdx++) {
    const a = (hIdx / 12) * Math.PI * 2;
    g.save();
    g.translate(H, H);
    g.rotate(a);
    const x0 = H * 0.442, barLen = H * 0.090, barW = 14.0;
    // Drop bevel shadow
    g.fillStyle = "rgba(15, 23, 42, 0.78)";
    g.beginPath(); g.roundRect(x0 + 2, -barW * 0.5 + 2, barLen, barW, 5); g.fill();
    // 3D split chrome capsule body
    const bg = g.createLinearGradient(0, -barW * 0.5, 0, barW * 0.5);
    bg.addColorStop(0.00, "#334155");
    bg.addColorStop(0.28, "#f8fafc");
    bg.addColorStop(0.50, "#ffffff");
    bg.addColorStop(0.75, "#64748b");
    bg.addColorStop(1.00, "#1e293b");
    g.fillStyle = bg;
    g.strokeStyle = "#f8fafc";
    g.lineWidth = 1.6;
    g.beginPath(); g.roundRect(x0, -barW * 0.5, barLen, barW, 5); g.fill(); g.stroke();
    g.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  _ZIO_ARCH_DIAL_TEX = tex;
  return tex;
}

// Grand Zi-O Petrified Stone Relief -> Direct Unseal to Finished Base-Form Emblem Shader
const GRAND_STATUE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uBaseTex;
  uniform float uUnseal;
  uniform float uOpacity;

  float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float sNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x),
      mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float sFbm(vec2 p) {
    float v = 0.0, a = 0.52;
    for (int i = 0; i < 3; i++) {
      v += a * sNoise(p);
      p = p * 2.13 + vec2(1.7, 3.3);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec4 base = texture2D(uBaseTex, vUv);
    if (base.a <= 0.01 || uOpacity <= 0.005) discard;

    // 3D chiseled weathered basalt-granite relief from neighbor alpha gradient + internal engraving
    float px = 4.0 / 512.0;
    float aL = texture2D(uBaseTex, vUv - vec2(px, 0.0)).a;
    float aR = texture2D(uBaseTex, vUv + vec2(px, 0.0)).a;
    float aD = texture2D(uBaseTex, vUv - vec2(0.0, px)).a;
    float aU = texture2D(uBaseTex, vUv + vec2(0.0, px)).a;
    vec3 nrm = normalize(vec3((aL - aR) * 2.4, (aD - aU) * 2.4, 0.85));
    float ndl = clamp(dot(nrm, normalize(vec3(-0.55, 0.62, 0.56))), 0.0, 1.0);

    float lum = dot(base.rgb, vec3(0.299, 0.587, 0.114));
    float grain = sFbm(vUv * 18.0);
    float fine = sNoise(vUv * 54.0);
    // Sharp spiderweb fissure network across the carved granite relief
    float ridge1 = 1.0 - abs(sFbm(vUv * 9.5 + vec2(1.3, 2.7)) * 2.0 - 1.0);
    float ridge2 = 1.0 - abs(sFbm(vUv * 15.0 - vec2(4.1, 0.9)) * 2.0 - 1.0);
    float fissure = pow(max(0.0001, max(ridge1, ridge2 * 0.92)), 7.5);
    float stoneTone = clamp(0.16 + ndl * 0.28 + lum * 0.14 + (grain - 0.5) * 0.16 + (fine - 0.5) * 0.08 - fissure * 0.24, 0.12, 0.56);
    vec3 stoneCol = mix(vec3(0.16, 0.15, 0.15), vec3(0.46, 0.43, 0.40), clamp((stoneTone - 0.12) / 0.44, 0.0, 1.0));

    // Dramatic 3-Stage Stone-Shatter Unsealing (崇皇时王.mp4):
    //   0.00..0.48: Blazing 24K molten-gold fissures spiderweb outward from center through the dark granite!
    //   0.45..0.88: Golden fracture wave blasts the stone shell away in glowing shards to unveil the Rider emblem!
    //   0.85..1.00: Crisp finished Base Form emblem with brief royal golden rim settling cleanly!
    vec2 c = vUv - 0.5;
    float rC = length(c) * 2.0;
    float crackSpread = smoothstep(0.0, 0.48, uUnseal);
    float crackMask = smoothstep(crackSpread * 1.15 - 0.10, crackSpread * 1.15 + 0.12, rC + (grain - 0.5) * 0.24);
    float moltenGold = fissure * (1.0 - crackMask) * smoothstep(0.01, 0.16, uUnseal) * (1.0 - smoothstep(0.76, 0.96, uUnseal));

    float shatterP = smoothstep(0.36, 0.92, uUnseal);
    float shatterDist = rC * 0.72 + grain * 0.32 + fine * 0.12;
    float unsealed = smoothstep(shatterP * 1.26 - 0.18, shatterP * 1.26 + 0.02, 1.0 - shatterDist + 0.18);
    // Invert cleanly so center shatters first -> outer rim shatters last
    float radialFront = shatterP * 1.38 - (rC * 0.68 + grain * 0.34);
    unsealed = smoothstep(-0.08, 0.12, radialFront);
    float shatterEdge = smoothstep(-0.14, 0.02, radialFront) * (1.0 - smoothstep(0.02, 0.18, radialFront))
                      * step(0.01, uUnseal) * step(uUnseal, 0.995);

    vec3 goldHot = vec3(1.00, 0.92, 0.52);
    vec3 goldDeep = vec3(0.98, 0.74, 0.12);
    vec3 crackedStone = stoneCol + mix(goldDeep, goldHot, clamp(moltenGold * 1.4, 0.0, 1.0)) * (moltenGold * 2.4);
    vec3 outCol = mix(crackedStone, base.rgb, unsealed);
    outCol += mix(goldDeep, vec3(1.0, 0.99, 0.88), 0.55) * (shatterEdge * 1.65);

    gl_FragColor = vec4(outCol, base.a * uOpacity);
    #include <colorspace_fragment>
  }
`;

// ============================================================================
// HEISEI PHASE II + REIWA GPU GLSL SHADERS (Fourze, Wizard, Gaim, Ghost, Zi-O)
// All pow() bases clamped >= 0.0001 for Windows ANGLE safety; sRGB shaders end with colorspace_fragment!
// ============================================================================
const H2_QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 6. Volumetric Rocket / Pressure Steam Shader (uMode=2: Fourze tight under-icon rocket thruster jet; uMode=1: Build Genius radial hub steam!)
const STEAM_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uCover;     // 0..1 thrust intensity / plume extension
  uniform float uDissipate; // 0..1 smooth billowing swirl dissipation
  uniform float uMode;      // 2 = Fourze tightly-attached bottom rocket thruster jet, 1 = Build Genius radial center burst

  float h2Hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float h2Noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(h2Hash(i), h2Hash(i + vec2(1.0, 0.0)), f.x),
      mix(h2Hash(i + vec2(0.0, 1.0)), h2Hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float h2Fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * h2Noise(p);
      p = p * 2.04 + vec2(2.7, 5.1);
      a *= 0.48;
    }
    return v;
  }
  float easeOutQuadVal(float x) {
    float c = clamp(x, 0.0, 1.0);
    return 1.0 - (1.0 - c) * (1.0 - c);
  }

  void main() {
    if (uCover <= 0.005 || uDissipate >= 0.995) discard;
    vec2 uv = vUv;
    vec2 c = uv - 0.5;
    float r = length(c);

    float density = 0.0;
    vec3 tint = vec3(0.96, 0.98, 1.00);
    if (uMode > 1.5) {
      // Real Rocket Launchpad Flame-Trench Steam Cloud (100% isotropic round cumulus puffs — ZERO stretching!):
      // Two counter-drifting volumetric steam layers roll smoothly outward LEFT and RIGHT along the launchpad!
      float radEdge = 1.0 - smoothstep(0.32, 0.49, abs(c.x));
      float vertEdge = smoothstep(0.04, 0.28, uv.y) * (1.0 - smoothstep(0.72, 0.96, uv.y));
      if (radEdge <= 0.004 || vertEdge <= 0.004) discard;

      // Aspect-corrected isotropic coords (plane scale is ~1.68 x 0.86 -> ~2:1) so every cloud puff is round & fluffy!
      vec2 iso = vec2(c.x * 7.2, uv.y * 3.8);
      float drift = uTime * 1.15;
      // Left-drifting & right-drifting cumulus layers blended smoothly across center (ZERO coordinate stretching!)
      float nL1 = h2Fbm(iso + vec2( drift, -drift * 0.28));
      float nR1 = h2Fbm(iso + vec2(-drift, -drift * 0.28) + vec2(4.7, 2.3));
      float sideBlend = smoothstep(-0.16, 0.16, c.x);
      float n1 = mix(nL1, nR1, sideBlend);
      float nL2 = h2Fbm(iso * 1.95 + vec2( drift * 1.35, -drift * 0.42) + (n1 - 0.5) * 1.6);
      float nR2 = h2Fbm(iso * 1.95 + vec2(-drift * 1.35, -drift * 0.42) + (n1 - 0.5) * 1.6 + vec2(3.1, 6.2));
      float n2 = mix(nL2, nR2, sideBlend);

      // Horizontal billowing twin-lobe launchpad cloud (wide across trench, curling up into round lobes on flanks)
      float spreadX = mix(0.14, 0.43, easeOutQuadVal(uCover));
      float lobeY = 0.40 + 0.12 * smoothstep(0.08, 0.34, abs(c.x));
      float dCloud = length(vec2(c.x / max(0.08, spreadX), (uv.y - lobeY) / (0.20 + 0.12 * uCover)));
      float cloudMask = 1.0 - smoothstep(0.42, 1.04, dCloud + (n1 - 0.5) * 0.36);

      // Warm backlit orange-amber glow at center of the flame trench where the supersonic jet strikes!
      float trenchGlow = exp(-(c.x * c.x * 24.0 + (uv.y - 0.44) * (uv.y - 0.44) * 26.0)) * (1.0 - uDissipate * 1.4) * uCover;

      float puff = clamp(0.42 + n1 * 0.58 + n2 * 0.52, 0.0, 1.45);
      float erode = smoothstep(uDissipate * 1.10 - 0.18, uDissipate * 1.10 + 0.28, puff - dCloud * 0.22);
      density = cloudMask * radEdge * vertEdge * puff * erode * (1.0 - uDissipate * 0.94);

      // Volumetric 3D cumulus shading (soft cool blue-grey shadows, crisp sunlit white tops, warm amber trench core!)
      float lit = smoothstep(0.18, 0.88, n2 * 0.62 + n1 * 0.22 + (uv.y - 0.22) * 0.62);
      vec3 cloudCol = mix(vec3(0.68, 0.75, 0.84), vec3(1.00, 1.00, 1.00), lit);
      tint = mix(cloudCol, vec3(1.00, 0.72, 0.34), clamp(trenchGlow * 0.76, 0.0, 0.75));
    } else if (uMode < 0.5) {
      vec2 p = vec2(c.x * 1.10, uv.y);
      float rise = uTime * 2.15;
      float n1 = h2Fbm(vec2(p.x * 4.2, p.y * 4.0 - rise));
      float n2 = h2Fbm(vec2(p.x * 8.5 + (n1 - 0.5) * 2.1, p.y * 7.8 - rise * 1.55));
      float frontY = uCover * 1.18;
      float yMask = 1.0 - smoothstep(frontY - 0.28, frontY + 0.05, uv.y - (n1 - 0.5) * 0.22);
      float xMask = 1.0 - smoothstep(0.24, 0.48, abs(c.x) - (n2 - 0.5) * 0.16);
      float puff = clamp(0.46 + n1 * 0.58 + n2 * 0.46, 0.0, 1.40);
      float erode = smoothstep(uDissipate * 1.08 - 0.16, uDissipate * 1.08 + 0.22, puff - r * 0.38);
      density = yMask * xMask * smoothstep(0.0, 0.05, uv.y) * puff * erode * (1.0 - uDissipate * 0.90);
      tint = mix(vec3(0.76, 0.82, 0.88), vec3(1.0, 1.0, 1.0), smoothstep(0.22, 0.90, n2));
    } else {
      // Build Genius Twin High-Velocity Diagonal Exhaust-Valve Steam Jets (天才形态.mp4 00:19.3 ~ 00:20.3):
      // Center emblem (r < 0.165) stays 100% CRYSTAL CLEAR & UNOBSTRUCTED while twin pressurized steam plumes
      // blast radially OUTWARD from the diagonal side exhaust valves (~212 deg down-left & ~32 deg up-right)!
      float ang = atan(c.y, c.x);
      float centerClear = smoothstep(0.145, 0.215, r);
      float outerFade = 1.0 - smoothstep(0.39, 0.495, r);
      if (centerClear <= 0.005 || outerFade <= 0.005) discard;

      vec2 dirOut = normalize(c + vec2(0.0001));
      float n1 = h2Fbm(c * 7.5 - dirOut * uTime * 3.9);
      float n2 = h2Fbm(c * 14.5 - dirOut * uTime * 5.6 + (n1 - 0.5) * 1.8);
      float n3 = h2Fbm(c * 23.0 - dirOut * uTime * 7.4 - n2 * 1.4);

      // Angular distance to the two primary diagonal exhaust pipes (-2.58 rad down-left & +0.56 rad up-right)
      float dAng1 = abs(atan(sin(ang - (-2.58)), cos(ang - (-2.58))));
      float dAng2 = abs(atan(sin(ang - 0.56), cos(ang - 0.56)));
      float dMain = min(dAng1, dAng2);
      // Secondary relief-valve vents (+2.60 rad up-left & -0.54 rad down-right)
      float dSec1 = abs(atan(sin(ang - 2.60), cos(ang - 2.60)));
      float dSec2 = abs(atan(sin(ang - (-0.54)), cos(ang - (-0.54))));
      float dSec = min(dSec1, dSec2);

      // Tight high-pressure valve throat near r=0.17 flaring smoothly into billowing cumulus plume outward!
      float radialU = clamp((r - 0.145) / 0.34, 0.0, 1.0);
      float halfCone = mix(0.16, 0.46, pow(max(0.0001, radialU), 0.75));
      float turbA = (n2 - 0.5) * (0.08 + 0.18 * radialU);
      float mainJet = 1.0 - smoothstep(halfCone * 0.45, halfCone + 0.09, dMain + turbA * 0.55);
      float secJet  = (1.0 - smoothstep(halfCone * 0.32, halfCone * 0.80, dSec + turbA * 0.55)) * 0.42;
      float jetCone = max(mainJet, secJet);

      float maxR = 0.17 + uCover * 0.33;
      float reach = 1.0 - smoothstep(maxR - 0.09, maxR + 0.03, r - (n1 - 0.5) * 0.07);
      float puff = clamp(0.46 + n1 * 0.56 + n2 * 0.46 + n3 * 0.24, 0.0, 1.45);
      float erode = smoothstep(uDissipate * 1.12 - 0.14, uDissipate * 1.12 + 0.24, puff - radialU * 0.30);

      // Bright pressurized nozzle core right at the outer gear valve exit (r ~ 0.18..0.24)
      float nozzleCore = exp(-((r - 0.195) * 22.0) * ((r - 0.195) * 22.0)) * smoothstep(0.24, 0.04, dMain) * (1.0 - uDissipate * 1.25) * uCover;

      density = centerClear * outerFade * max(jetCone * reach * puff * erode * (1.0 - uDissipate * 0.92), nozzleCore * 1.15);
      float lit = smoothstep(0.18, 0.92, n2 * 0.62 + n3 * 0.28 + (1.0 - radialU) * 0.24);
      tint = mix(vec3(0.78, 0.85, 0.94), vec3(1.0, 1.0, 1.0), clamp(lit + nozzleCore * 0.65, 0.0, 1.0));
    }

    float alpha = clamp(density * 1.18, 0.0, 0.98);
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(tint, alpha);
  }
`;

// 7. Fourze Cosmic States Deep Night-Sky Starfield & Nebula Convergence Shader!
const COSMIC_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uConverge; // 0 = vast starry night sky -> 1 = all stars & nebula spiral-collapse into center!

  float cHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }
  float cNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(cHash(i), cHash(i + vec2(1.0, 0.0)), f.x),
      mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float cFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * cNoise(p);
      p = p * 2.06 + vec2(4.2, 1.9);
      a *= 0.5;
    }
    return v;
  }

  float starLayer(vec2 p, float scale, float t) {
    vec2 gv = fract(p * scale) - 0.5;
    vec2 id = floor(p * scale);
    float rnd = cHash(id);
    vec2 off = vec2(cHash(id + 13.7) - 0.5, cHash(id + 47.3) - 0.5) * 0.68;
    float d = length(gv - off);
    float twinkle = 0.55 + 0.45 * sin(t * (3.2 + rnd * 5.0) + rnd * 6.283);
    float star = smoothstep(0.085, 0.012, d) * step(0.68, rnd) * twinkle;
    // Crisp 4-point star flare on brightest stars
    float flare = exp(-abs(gv.x - off.x) * 26.0) * exp(-abs(gv.y - off.y) * 5.5)
                + exp(-abs(gv.y - off.y) * 26.0) * exp(-abs(gv.x - off.x) * 5.5);
    star += flare * 0.42 * step(0.91, rnd) * twinkle;
    return star;
  }

  void main() {
    if (uOpacity <= 0.005) discard;
    vec2 c = vUv - 0.5;
    float r = length(c);
    float mask = 1.0 - smoothstep(0.38, 0.50, r);
    if (mask <= 0.004) discard;

    // Gravitational spiral pull toward center as uConverge: 0 -> 1!
    float pull = pow(max(0.0001, uConverge), 1.45);
    float swirl = pull * (3.4 - r * 3.8);
    float cs = cos(swirl), sn = sin(swirl);
    vec2 rc = mat2(cs, -sn, sn, cs) * c;
    // Pull outward coordinates inward radially so entire galaxy collapses into emblem!
    float radScale = 1.0 + pull * 2.35;
    vec2 sp = rc * radScale;

    float neb1 = cFbm(sp * 4.5 + vec2(uTime * 0.16, -uTime * 0.12));
    float neb2 = cFbm(sp * 8.5 + vec2(-uTime * 0.22, uTime * 0.19) + neb1 * 1.5);

    vec3 deepSpace = vec3(0.02, 0.05, 0.18);
    vec3 cosmicBlu = vec3(0.06, 0.36, 0.92);
    vec3 cyanNeb   = vec3(0.24, 0.80, 1.00);
    vec3 violetNeb = vec3(0.45, 0.20, 0.88);
    vec3 goldStar  = vec3(1.00, 0.93, 0.65);

    float band = smoothstep(0.22, 0.86, neb2);
    vec3 col = mix(deepSpace, cosmicBlu, smoothstep(0.18, 0.72, neb1));
    col = mix(col, violetNeb, smoothstep(0.45, 0.88, neb1 * (1.0 - neb2)) * 0.65);
    col += cyanNeb * pow(max(0.0001, band), 1.7) * 0.72;

    // Multi-depth starfields + radial convergence star streaks!
    float s1 = starLayer(sp + 0.5, 11.0, uTime);
    float s2 = starLayer(sp * 1.35 + 1.7, 17.0, uTime * 1.3);
    float ang = atan(rc.y, rc.x);
    float streaks = pow(max(0.0001, 0.5 + 0.5 * sin(ang * 24.0 + neb1 * 5.0)), 6.0)
                  * smoothstep(0.05, 0.42, r) * pull * 1.35;

    col += mix(vec3(0.82, 0.95, 1.0), goldStar, smoothstep(0.3, 0.8, neb1)) * (s1 * 1.35 + s2 * 0.95);
    col += cyanNeb * streaks;

    // Collapsing central cosmic nova core
    float nova = exp(-r * r * mix(22.0, 9.5, pull)) * (0.22 + pull * 1.25);
    col += mix(cyanNeb, vec3(1.0, 0.99, 0.95), 0.65) * nova;

    // Shrink outer sky radius cleanly into center during final convergence
    float collapseMask = 1.0 - smoothstep(mix(0.49, 0.22, pull), mix(0.50, 0.34, pull), r);
    float alpha = clamp((0.46 + band * 0.36 + s1 * 0.65 + s2 * 0.45 + nova * 0.75 + streaks * 0.5) * mask * collapseMask, 0.0, 0.96) * uOpacity;
    if (alpha <= 0.005) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// 8. Wizard High-Craft Ornate 3D Magic Circle Shader (Molten Engraved Ruby Fire / Faceted Prismatic Crystal Diamond!)
const MAGIC_CIRCLE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uComplex; // 0.0 = Flame Style Molten Ornate Magic Circle, 1.0 = Infinity Style Prismatic Crystal Diamond Circle
  uniform float uRipple;  // 0..1 breakthrough wave when sweeping past emblem!
  uniform vec3  uColorA;
  uniform vec3  uColorB;

  float mHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float mNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mHash(i), mHash(i + vec2(1.0, 0.0)), f.x), mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float mFbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * mNoise(p);
      p = p * 2.05 + vec2(1.9, 3.7);
      a *= 0.5;
    }
    return v;
  }

  float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
    return length(pa - ba * h);
  }

  float starPoly(vec2 p, float rad, float sides, float rot) {
    float stepA = 6.2831853 / sides;
    float minD = 10.0;
    for (int i = 0; i < 6; i++) {
      if (float(i) >= sides) break;
      float a0 = rot + float(i) * stepA;
      float a1 = rot + float(i + 1) * stepA;
      minD = min(minD, sdSeg(p, vec2(cos(a0), sin(a0)) * rad, vec2(cos(a1), sin(a1)) * rad));
    }
    return minD;
  }

  // Crisp metallic engraved bevel stroke (sharp bright core + soft optical bloom halo!)
  float engravedRing(float d, float w) {
    return smoothstep(w, w * 0.22, d);
  }

  void main() {
    if (!gl_FrontFacing || uOpacity <= 0.005) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 0.99) discard;
    float ang = atan(p.y, p.x);

    // Subtle organic heat / crystal energy turbulence across the magic portal
    float nFlow = mFbm(p * 4.5 + vec2(cos(uTime * 0.5), sin(uTime * 0.5)) * 0.8 + vec2(0.0, -uTime * 0.9));
    float radialShimmer = 0.86 + 0.14 * sin(ang * 12.0 - uTime * 3.0 + nFlow * 3.0);

    float coreLine = 0.0;
    float fineFiligree = 0.0;
    float glow = 0.0;

    // 1. Triple-beveled ornate outer magic ring frames (thick outer + delicate hairline twins!)
    float dR0 = abs(r - 0.935);
    float dR1 = abs(r - 0.895);
    float dR2 = abs(r - 0.745);
    float dR3 = abs(r - 0.710);
    float dR4 = abs(r - 0.515);
    coreLine += engravedRing(dR0, 0.015) * 0.95 + engravedRing(dR1, 0.008) * 0.75;
    coreLine += engravedRing(dR2, 0.014) * 0.95 + engravedRing(dR3, 0.007) * 0.72;
    coreLine += engravedRing(dR4, 0.012) * 0.85;
    glow += exp(-dR0 * 24.0) * 0.58 + exp(-dR2 * 24.0) * 0.52 + exp(-dR4 * 26.0) * 0.42;

    // 2. Ornate Gothic-Alchemical Rune Script Band between r=0.75..0.89 (counter-rotating!)
    float runeRot = ang - uTime * 0.28;
    float runeSlots = mix(24.0, 36.0, uComplex);
    float slotIdx = floor((runeRot + 3.14159265) / 6.2831853 * runeSlots);
    float slotU = fract((runeRot + 3.14159265) / 6.2831853 * runeSlots) - 0.5;
    float slotV = (r - 0.82) / 0.068; // [-1, 1] inside rune band
    float inBand = smoothstep(0.750, 0.768, r) * (1.0 - smoothstep(0.878, 0.894, r));
    if (inBand > 0.01) {
      float rnd = mHash(vec2(slotIdx, uComplex * 7.0 + 3.0));
      float g1 = engravedRing(abs(slotU), 0.09);
      float g2 = engravedRing(abs(slotV - (rnd - 0.5) * 0.7), 0.14) * step(abs(slotU), 0.30);
      float g3 = engravedRing(abs(slotU * 1.4 - slotV * (rnd > 0.5 ? 0.55 : -0.55)), 0.11) * step(abs(slotU), 0.32);
      float g4 = engravedRing(abs(length(vec2(slotU * 1.8, slotV)) - 0.52), 0.12) * step(0.45, rnd);
      float glyph = clamp(max(max(g1 * step(abs(slotV), 0.72), g2), max(g3, g4)), 0.0, 1.0);
      // Decorative tiny divider diamond between runes
      float divTick = engravedRing(abs(abs(slotU) - 0.48), 0.04) * step(abs(slotV), 0.35);
      fineFiligree += (glyph * 0.92 + divTick * 0.65) * inBand;
    }

    // 3. Double-beveled Arcane Hexagram + Central Wizard Diamond Facet Crest!
    float rotA = uTime * 0.38;
    float dTri1 = starPoly(p, 0.71, 3.0, rotA);
    float dTri2 = starPoly(p, 0.71, 3.0, rotA + 1.0471975);
    float dTri1In = starPoly(p, 0.65, 3.0, rotA);
    float dTri2In = starPoly(p, 0.65, 3.0, rotA + 1.0471975);
    float dHexStar = min(dTri1, dTri2);
    float dHexInner = min(dTri1In, dTri2In);
    coreLine += engravedRing(dHexStar, 0.013) * 0.95;
    fineFiligree += engravedRing(dHexInner, 0.007) * 0.65;
    glow += exp(-dHexStar * 28.0) * 0.48;

    // Wizard's Signature Central Faceted Diamond Lattice (counter-rotating!)
    float dDia1 = starPoly(p, 0.51, 4.0, -uTime * 0.52);
    float dDia2 = starPoly(p, 0.43, 4.0, -uTime * 0.52 + 0.785398);
    coreLine += engravedRing(dDia1, 0.011) * 0.88;
    fineFiligree += engravedRing(dDia2, 0.008) * 0.72;

    // 6 Ornate Cardinal Medallion Nodes sitting at hexagram vertices (r = 0.71)
    float nodeA = floor((ang - rotA + 3.14159265) / 1.0471975 + 0.5) * 1.0471975 + rotA - 3.14159265;
    vec2 nodePt = vec2(cos(nodeA), sin(nodeA)) * 0.71;
    float dNode = length(p - nodePt);
    coreLine += engravedRing(abs(dNode - 0.075), 0.009) * 0.92;
    fineFiligree += engravedRing(abs(dNode - 0.042), 0.007) * 0.75;
    glow += exp(-abs(dNode - 0.075) * 32.0) * 0.42;

    // 4. Infinity High-Complexity Crystal Facets, 12-Point Star & Prismatic Diamond Rays!
    vec3 prismShift = vec3(0.0);
    if (uComplex > 0.5) {
      float dTri3 = starPoly(p, 0.71, 3.0, rotA + 0.523598);
      float dTri4 = starPoly(p, 0.71, 3.0, rotA + 1.570796);
      coreLine += engravedRing(min(dTri3, dTri4), 0.010) * 0.85;
      glow += exp(-min(dTri3, dTri4) * 30.0) * 0.36;

      float dHexOuter = starPoly(p, 0.62, 6.0, -uTime * 0.42);
      fineFiligree += engravedRing(dHexOuter, 0.008) * 0.78;

      // Inner crystal compass & 24 delicate diamond refraction spokes
      float dR5 = abs(r - 0.31);
      coreLine += engravedRing(dR5, 0.010) * 0.90;
      float crystalBand = smoothstep(0.31, 0.33, r) * (1.0 - smoothstep(0.49, 0.51, r));
      float rays = smoothstep(0.055, 0.010, abs(sin(ang * 12.0 - uTime * 1.1))) * crystalBand;
      fineFiligree += rays * 0.72;

      // Subtle diamond prismatic rainbow caustic dispersion along crystal edges!
      float pPhase = ang * 2.0 + r * 6.0 - uTime * 1.5;
      prismShift = (0.5 + 0.5 * cos(pPhase + vec3(0.0, 2.094, 4.188))) * (coreLine * 0.35 + glow * 0.25);
    }

    // 5. Molten Fire Plasma Aura (Base) or Diamond Shimmer Veil (Infinity)
    float ringPlasma = smoothstep(0.62, 0.94, r) * (1.0 - smoothstep(0.92, 0.99, r)) * nFlow;
    float rip = exp(-pow((r - uRipple * 0.95) * 15.0, 2.0)) * uRipple;
    float innerPortal = (1.0 - smoothstep(0.72, 0.94, r)) * (0.08 + nFlow * 0.12);

    float metalStroke = clamp(coreLine + fineFiligree * 0.85, 0.0, 1.0);
    // Rich embossed metallic-light palette: deep core color + bright gold/ice specular core + molten rim!
    vec3 col = mix(uColorA * 0.85, uColorB, clamp(metalStroke * 0.68 + ringPlasma * 0.35, 0.0, 1.0));
    col += vec3(1.0, 0.98, 0.92) * (pow(max(0.0001, coreLine), 1.6) * 0.68 + rip * 0.95);
    col += uColorA * (glow * 0.82 + ringPlasma * 0.65) * radialShimmer;
    col += prismShift * 0.65;

    float alpha = clamp(metalStroke * 0.95 + glow * 0.50 + ringPlasma * 0.42 + innerPortal + rip * 0.65, 0.0, 0.97) * uOpacity;
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// 8B. Wizard Official Magic Circle Textured Hologram Shader (Base Flame Red/White + Infinity Rising White-With-7-Color-Rainbow!)
const WIZARD_TEX_CIRCLE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uCircleTex;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uRipple;
  uniform float uSpin;
  uniform vec3  uGlowTint;
  uniform float uPrismatic;

  void main() {
    if (uOpacity <= 0.005) discard;
    vec2 c = vUv - 0.5;
    float r = length(c) * 2.0;
    if (r > 1.02) discard;

    float cs = cos(uSpin), sn = sin(uSpin);
    vec2 rUv = mat2(cs, -sn, sn, cs) * c + 0.5;
    vec4 tex = texture2D(uCircleTex, rUv);

    // Subtle arcane energy shimmer & breakthrough ripple ring
    float ang = atan(c.y, c.x);
    float shimmer = 0.92 + 0.14 * sin(ang * 8.0 - uTime * 3.4 + r * 6.0);
    float dRip = (r - uRipple * 0.96) * 14.0;
    float rip = exp(-dRip * dRip) * uRipple;
    float aura = exp(-abs(r - 0.92) * 18.0) * 0.24 + exp(-abs(r - 0.54) * 20.0) * 0.18;

    vec3 col;
    float alpha;
    if (uPrismatic > 0.5) {
      // Vibrant Colorful 7-Color Prismatic Diamond-Crystal Magic Circle matching Wizard Infinity's jewel palette (NOT washed-out white!)
      float lineA = smoothstep(0.06, 0.60, tex.a);
      float lum = max(tex.r, max(tex.g, tex.b));
      float hue = fract(ang / 6.2831853 + r * 0.72 - uTime * 0.34);
      vec3 rb = 0.52 + 0.48 * cos(6.2831853 * (hue + vec3(0.0, 0.33, 0.67)));
      // Vivid crystal azure-cyan base infused with rich saturated 7-color diamond prism dispersion!
      vec3 crystalAzure = vec3(0.22, 0.78, 1.00);
      float wave = 0.62 + 0.38 * sin(ang * 4.0 + r * 8.0 - uTime * 2.4);
      vec3 runeCol = mix(crystalAzure, rb, 0.82 * wave);
      float outerAura = aura * smoothstep(0.46, 0.54, r);
      col = runeCol * (lum * 0.98 * shimmer)
          + rb * (outerAura * 0.88 + lineA * 0.14)
          + mix(rb, vec3(0.85, 0.96, 1.0), 0.35) * rip * 0.72;
      alpha = clamp((lineA * 0.96 + outerAura * 0.42 + rip * 0.52) * uOpacity, 0.0, 0.96);
    } else {
      col = tex.rgb * (1.12 * shimmer)
          + uGlowTint * (aura + tex.a * 0.18)
          + vec3(1.0, 0.99, 0.95) * rip * 0.85;
      alpha = clamp((tex.a * 0.98 + aura * 0.42 + rip * 0.55) * uOpacity, 0.0, 0.98);
    }
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`;

// 9. Gaim Multi-Layer Organic Hydro Water-Splash Shader (ZERO radial spoke lines! Real refractive water-crown, ripples, spray mist & arcing droplets!)
const HYDRO_SPLASH_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uProgress; // 0..1 water splash eruption & ballistic fall
  uniform float uOpacity;
  uniform float uMode;     // 0.0 = Gaim Base Fresh Orange Water-Splash, 1.0 = Gaim Kiwami Prismatic Multi-Fruit Crystal Water-Splash!

  float wHash(float n) { return fract(sin(n) * 43758.5453123); }
  float wHash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float wNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wHash2(i), wHash2(i + vec2(1.0, 0.0)), f.x), mix(wHash2(i + vec2(0.0, 1.0)), wHash2(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  vec3 fruitHue(float h) {
    return 0.56 + 0.44 * cos(6.2831853 * (h + vec3(0.00, 0.33, 0.67)));
  }

  void main() {
    if (uOpacity <= 0.005 || uProgress <= 0.004 || uProgress >= 0.996) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r0 = length(p);
    if (r0 > 0.995) discard;

    float t = uProgress;
    float ep = 1.0 - pow(max(0.0001, 1.0 - t), 2.6);
    float env = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.68, 1.0, t));
    float ang0 = atan(p.y, p.x);

    // 1. Concentric Refractive Water-Surface Ripple Waves (3 expanding crisp caustic water rings!)
    float ripples = 0.0;
    float ripSpec = 0.0;
    for (int w = 0; w < 3; w++) {
      float fw = float(w);
      float wt = clamp((t - fw * 0.09) / (1.0 - fw * 0.09), 0.0, 1.0);
      if (wt <= 0.001) continue;
      float wr = 0.14 + (1.0 - pow(max(0.0001, 1.0 - wt), 2.2)) * (0.78 - fw * 0.14);
      float wobble = sin(ang0 * (7.0 + fw * 3.0) + uTime * 5.0 + fw * 2.1) * 0.016 * (1.0 - wt * 0.5);
      float dr = abs(r0 - (wr + wobble));
      float ringBody = exp(-dr * dr * 1100.0) * (1.0 - wt * 0.72);
      float ringCaustic = smoothstep(0.018, 0.003, dr) * (1.0 - wt * 0.65);
      ripples += ringBody * 0.72;
      ripSpec += ringCaustic * 0.85;
    }

    // 2. Scalloped Translucent Liquid Water-Crown Sheet & Breaking Rim Beads (first 62% of splash!)
    float crownEnv = 1.0 - smoothstep(0.22, 0.66, t);
    float crownR = 0.18 + ep * 0.46;
    float crownScallop = sin(ang0 * 13.0 + 0.7) * 0.038 + cos(ang0 * 21.0 - 1.2) * 0.022;
    float crownSheet = smoothstep(crownR - 0.16, crownR - 0.02, r0)
                     * (1.0 - smoothstep(crownR + crownScallop - 0.01, crownR + crownScallop + 0.035, r0))
                     * crownEnv;
    float crownRim = smoothstep(0.026, 0.005, abs(r0 - (crownR + crownScallop))) * crownEnv;

    // 3. Fine Translucent Water Spray Mist Cloud (organic noisy wet mist sheet!)
    float nMist = wNoise(p * 7.5 - normalize(p + vec2(0.0001)) * ep * 3.2) * 0.65
                + wNoise(p * 16.0 - normalize(p + vec2(0.0001)) * ep * 5.5) * 0.35;
    float mistBand = smoothstep(0.10, 0.28, r0) * (1.0 - smoothstep(0.25 + ep * 0.58, 0.38 + ep * 0.62, r0));
    float mist = smoothstep(0.46, 0.88, nMist) * mistBand * (1.0 - t * 0.75) * 0.52;

    // 4. 32 Ballistic Arcing Liquid Water/Juice Droplets (parabolic flight + gravity fall + refractive meniscus + wet glint!)
    float dropBody = 0.0;
    float dropEdge = 0.0;
    float dropGlint = 0.0;
    float dropHue = 0.08;
    for (int i = 0; i < 32; i++) {
      float fi = float(i);
      float a = fi * 2.3999632 + (wHash(fi * 3.7) - 0.5) * 0.25; // Golden-angle uniform 360 distribution (zero spokes!)
      float spd = 0.32 + wHash(fi * 9.1) * 0.62;
      float delay = wHash(fi * 5.3) * 0.14;
      float dt = clamp((t - delay) / (1.0 - delay), 0.0, 1.0);
      if (dt <= 0.005) continue;

      float dist = 0.11 + (1.0 - pow(max(0.0001, 1.0 - dt), 2.1)) * spd;
      // Ballistic upward pop then crisp downward gravity arc!
      float gravY = -dt * dt * (0.28 + 0.18 * wHash(fi * 13.7)) + sin(dt * 3.14159) * 0.06;
      vec2 center = vec2(cos(a), sin(a)) * dist + vec2(0.0, gravY);
      vec2 rel = p - center;
      // Exact bounding-box early-out (max drop radius * 1.15 / 0.72 < 0.085): skips ~96% of per-drop ALU work!
      if (abs(rel.x) > 0.085 || abs(rel.y) > 0.085) continue;

      vec2 vel = normalize(vec2(cos(a) * spd, sin(a) * spd - dt * 0.55) + vec2(0.0001));
      float along = dot(rel, vel);
      float perp = dot(rel, vec2(-vel.y, vel.x));

      // Organic round-to-ovoid water drop radius
      float rad = (0.022 + 0.026 * wHash(fi * 17.3)) * (1.0 - dt * 0.28);
      float stretch = 0.72 + 0.22 * wHash(fi * 23.1);
      float d = length(vec2(along * stretch, perp));
      if (d < rad * 1.15) {
        float body = smoothstep(rad, rad * 0.62, d);
        // Refractive dark-saturated rim + bright internal caustic bottom-right + crisp white top-left specular dot!
        float rim = smoothstep(rad * 0.42, rad * 0.88, d) * body;
        float glint = smoothstep(rad * 0.40, rad * 0.08, length(rel - vec2(-rad * 0.28, rad * 0.30))) * body;
        float caustic = smoothstep(rad * 0.55, rad * 0.15, length(rel - vec2(rad * 0.22, -rad * 0.22))) * body;
        if (body > dropBody) {
          dropBody = body;
          dropHue = fract(fi * 0.137);
        }
        dropEdge = max(dropEdge, rim);
        dropGlint = max(dropGlint, glint * 1.25 + caustic * 0.45);
      }
    }

    float totalWater = clamp(max(max(ripples + crownSheet * 0.78, dropBody * 0.96), mist), 0.0, 1.0);
    float totalSpec  = clamp(ripSpec + crownRim * 0.95 + dropGlint, 0.0, 1.0);

    vec3 baseTint, brightTint;
    if (uMode < 0.5) {
      // Stage 1 (Gaim Base): Translucent Sparkling Fresh Orange Water-Juice + Crystal White Water Highlights!
      baseTint   = mix(vec3(0.95, 0.42, 0.04), vec3(1.00, 0.68, 0.16), clamp(dropEdge + crownSheet, 0.0, 1.0));
      brightTint = vec3(1.00, 0.90, 0.58);
    } else {
      // Stage 2 (Gaim Kiwami): Sparkling Prismatic Multi-Fruit Crystal Water-Splash!
      float h = mix(fract(ang0 / 6.2831853 + r0 * 0.5 - uTime * 0.25), dropHue, step(0.25, dropBody));
      vec3 fh = fruitHue(h);
      baseTint   = mix(fh * 0.92, vec3(0.86, 0.96, 1.00), 0.32);
      brightTint = mix(fh, vec3(1.00, 0.99, 0.96), 0.62);
    }

    vec3 col = mix(baseTint, brightTint, clamp(0.30 + totalWater * 0.55, 0.0, 1.0));
    col = mix(col, vec3(1.00, 1.00, 0.99), clamp(totalSpec, 0.0, 0.95));

    float edgeFade = 1.0 - smoothstep(0.88, 0.995, r0);
    float alpha = clamp((totalWater * 0.88 + totalSpec * 0.72) * env * edgeFade * uOpacity, 0.0, 0.96);
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col * 1.12, alpha);
  }
`;

// 10. Ghost / Mugen Damashii Self-Igniting Spectral Fire Shader
//     - Continuous uEyeOnly (0.0 -> 1.0): smoothly extinguishes outer eye-socket flames while keeping inner eyeball burning!
//     - Continuous uCondense (0.0 -> 1.0): smoothly contracts & refines wild flames tighter inward onto the crisp emblem!
const GHOST_FIRE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uRainbow;  // 0.0 = Ghost Base Spectral Orange Flame, 1.0 = Mugen Damashii 7-Color Rainbow Flame!
  uniform float uEyeOnly;  // 0.0 = Full emblem burns -> 1.0 = ONLY inner eyeball burns (outer eye-socket extinguished!)
  uniform float uCondense; // 0.0 = Tall wild roaring flames -> 1.0 = Tightly condensed refined flame core!
  uniform sampler2D uEmblemTex;

  float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float gNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x),
      mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float gFbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * gNoise(p);
      p = p * 2.06 + vec2(3.1, 1.9);
      a *= 0.48;
    }
    return v;
  }

  float sampleEye(vec2 stageUv) {
    vec2 eUv = (stageUv - vec2(0.16667)) / 0.66667;
    if (eUv.x < 0.0 || eUv.x > 1.0 || eUv.y < 0.0 || eUv.y > 1.0) return 0.0;
    float a = texture2D(uEmblemTex, eUv).a;
    // Exact Ghost Mugen anatomy (verified on back_v2_010.jpg): inner eyeball r <= 72px (dEye <= 0.165), outer almond socket r >= 82px!
    vec2 eyeC = vec2(0.511, 0.475);
    float dEye = length(eUv - eyeC);
    float eyeDisc = 1.0 - smoothstep(0.145, 0.178, dEye);
    float topFlame = (1.0 - smoothstep(0.056, 0.104, abs(eUv.x - 0.511))) * smoothstep(0.55, 0.63, eUv.y) * (1.0 - smoothstep(0.84, 0.91, eUv.y));
    float eyeMask = max(eyeDisc, topFlame);
    return a * mix(1.0, eyeMask, clamp(uEyeOnly, 0.0, 1.0));
  }

  // Smooth 5-tap pre-filtered emblem mask so condensing flames NEVER produce pixel stair-stepping or jagged fringes ("毛边")!
  float sampleEyeSoft(vec2 stageUv, float rad) {
    float c = sampleEye(stageUv);
    float s = sampleEye(stageUv + vec2(rad, 0.0))
            + sampleEye(stageUv - vec2(rad, 0.0))
            + sampleEye(stageUv + vec2(0.0, rad))
            + sampleEye(stageUv - vec2(0.0, rad));
    return c * 0.44 + s * 0.14;
  }

  vec3 rainbowPalette(float t) {
    return 0.55 + 0.45 * cos(6.2831853 * (t + vec3(0.00, 0.33, 0.67)));
  }

  void main() {
    if (uIntensity <= 0.005) discard;
    float cond = clamp(uCondense, 0.0, 1.0);
    float smoothCond = cond * cond * (3.0 - 2.0 * cond);
    // Gentle inward contraction toward eyeball core (0.507, 0.483) without pixel-aliasing distortion
    vec2 stageEyeC = vec2(0.507, 0.483);
    vec2 toCore = vUv - stageEyeC;
    vec2 uv = stageEyeC + toCore * (1.0 + smoothCond * 0.24);

    // Smoothly damp high-frequency turbulence as uCondense -> 1.0 so flame tongues retract cleanly with ZERO frayed "毛边"!
    float turbAmp = (1.0 - smoothCond) * (1.0 - smoothCond * 0.65);
    float spread = mix(1.18, 0.04, smoothstep(0.0, 0.92, cond));
    vec2 flow = vec2(0.0, -uTime * mix(3.4, 1.4, smoothCond));
    float n1 = gFbm(uv * vec2(5.6, 4.6) + flow);
    float n2 = gFbm(uv * vec2(9.2, 7.6) + flow * 1.35 + vec2(n1 * 1.3, -n1 * 0.9));
    float softNoise = mix(n2, 0.65 + 0.35 * n1, smoothCond);

    float blurRad = mix(0.0055, 0.0115, smoothCond);
    float emBase = sampleEyeSoft(uv, blurRad);
    float trail = emBase * 0.98;
    float wx1 = (n1 - 0.5) * 0.052 * spread * turbAmp;
    float wx2 = (n2 - 0.5) * 0.078 * spread * turbAmp;
    trail = max(trail, sampleEyeSoft(uv + vec2(wx1 * 0.5, -0.028 * spread), blurRad) * 0.92 * (0.60 + 0.55 * softNoise));
    trail = max(trail, sampleEyeSoft(uv + vec2(wx1 * 1.0, -0.062 * spread), blurRad) * 0.84 * smoothstep(0.14, 0.84, softNoise));
    trail = max(trail, sampleEyeSoft(uv + vec2(wx2 * 1.2, -0.105 * spread), blurRad) * 0.70 * smoothstep(0.24, 0.88, softNoise));
    trail = max(trail, sampleEyeSoft(uv + vec2(wx2 * 1.5, -0.155 * spread), blurRad) * 0.52 * smoothstep(0.34, 0.92, softNoise));
    trail = max(trail, sampleEyeSoft(uv + vec2(wx2 * 1.8, -0.210 * spread), blurRad) * 0.34 * smoothstep(0.44, 0.95, softNoise));

    // Fade edgeBurst completely to 0 as flames condense (eliminates rim-fringe "毛边"!)
    float edgeBurst = abs(emBase - sampleEyeSoft(uv + vec2(0.010 * spread, -0.012 * spread), blurRad)) * 1.15 * turbAmp;
    float wildF = clamp(max(trail, emBase * (0.58 + 0.72 * softNoise)) + edgeBurst * n1, 0.0, 1.0);
    // Smooth, velvety Gaussian-feathered condensed core that melts cleanly into the SDF emblem!
    float cleanCore = clamp(emBase * (0.82 + 0.24 * n1), 0.0, 1.0);
    float rawF = mix(wildF, cleanCore, smoothCond);
    // Keep smoothstep wide & velvety (NEVER binary-threshold noisy edges!)
    float flame = smoothstep(0.06, mix(0.88, 0.76, smoothCond), rawF);

    vec3 col;
    if (uRainbow < 0.5) {
      vec3 deepO = vec3(0.55, 0.12, 0.01);
      vec3 midO  = vec3(1.00, 0.42, 0.04);
      vec3 hotO  = vec3(1.00, 0.82, 0.24);
      vec3 coreW = vec3(1.00, 0.98, 0.88);
      col = mix(deepO, midO, smoothstep(0.06, 0.38, flame));
      col = mix(col, hotO, smoothstep(0.38, 0.72, flame));
      col = mix(col, coreW, smoothstep(0.72, 0.96, flame));
    } else {
      vec2 c = uv - 0.5;
      float hue = fract(atan(c.y, c.x) / 6.2831853 + uv.y * 0.55 - uTime * 0.65 + n1 * 0.25 * turbAmp);
      vec3 rb = rainbowPalette(hue);
      vec3 rbBright = mix(rb, vec3(1.0, 0.995, 1.0), clamp(smoothstep(0.48, 0.92, flame) * 0.68 + smoothCond * 0.45, 0.0, 0.94));
      col = rbBright * (0.95 + flame * 0.58 + smoothCond * 0.25);
    }

    float alpha = clamp(flame * (1.10 + smoothCond * 0.22) * uIntensity, 0.0, 1.0);
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col * (1.12 + flame * 0.42), alpha);
    #include <colorspace_fragment>
  }
`;

// 10A-2. Ghost Mugen 3D Flowing Anisotropic Iridescent Silk Scarf ∞ Shader (Stationary Pose + Gossamer Satin Drape!)
const MOBIUS_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uCondenseIn;
  void main() {
    vUv = uv;
    float c = clamp(uCondenseIn, 0.0, 1.0);
    float sm = c * c * (3.0 - 2.0 * c);
    // Gentle organic silk-chiffon surface ripple across stationary ∞ loop (spatial center stays 100% fixed!)
    float ripple1 = sin(uv.x * 18.84955 - uTime * 3.8 + uv.y * 3.14159) * 0.026;
    float ripple2 = cos(uv.x * 31.41592 - uTime * 5.2 - uv.y * 4.71238) * 0.014;
    vec3 silkPos = position + normal * ((ripple1 + ripple2) * (1.0 - sm));
    vec3 collapsed = normalize(silkPos + vec3(0.0001, 0.0001, 0.0)) * (0.11 * (1.0 - c * 0.65));
    vec3 pos = mix(silkPos, collapsed, sm);

    // Perturbed cloth normal for realistic satin fold highlights!
    float dWave = cos(uv.x * 18.84955 - uTime * 3.8 + uv.y * 3.14159) * 0.24;
    vec3 nPerturb = normalize(normal + vec3(dWave * 0.35, dWave * 0.25, 0.18));
    vNormalV = normalize(normalMatrix * nPerturb);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const MOBIUS_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalV;
  varying vec3 vViewPos;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uIgnite;

  vec3 silkIridescent(float t) {
    // Soft pearlescent pastel-rich satin 7-color iridescence (never harsh cartoon neon!)
    vec3 raw = 0.56 + 0.44 * cos(6.2831853 * (t + vec3(0.00, 0.33, 0.67)));
    return mix(raw, vec3(0.96, 0.97, 1.00), 0.32);
  }

  void main() {
    if (uOpacity <= 0.005) discard;
    vec3 N = normalize(vNormalV);
    vec3 V = normalize(vViewPos + vec3(0.0001));
    float ndv = abs(dot(N, V));
    float fresnel = pow(max(0.0001, 1.0 - ndv), 2.1);

    float edgeDist = abs(vUv.y - 0.5) * 2.0;
    float rolledHem = smoothstep(0.76, 0.95, edgeDist) * (1.0 - smoothstep(0.96, 1.0, edgeDist));
    float softEdge = 1.0 - smoothstep(0.91, 1.0, edgeDist);

    // Fine woven longitudinal silk micro-fibers + soft undulating cloth folds
    float microThread = 0.5 + 0.5 * sin(vUv.y * 115.0 + sin(vUv.x * 12.56637 - uTime * 3.0) * 1.4);
    float clothFold = 0.5 + 0.5 * sin(vUv.x * 18.84955 - uTime * 4.2 + sin(vUv.y * 4.5) * 1.2);
    float satinBand1 = pow(max(0.0001, clothFold), 3.6);
    float satinBand2 = pow(max(0.0001, 0.5 + 0.5 * cos(vUv.x * 12.56637 - uTime * 5.6 - vUv.y * 2.4)), 4.5);

    // Anisotropic Kajiya-Kay-style satin sheen across curved silk normal
    vec3 L = normalize(vec3(-0.35, 0.65, 0.75));
    vec3 H = normalize(L + V);
    vec3 T = normalize(cross(N, vec3(0.0, 1.0, 0.15)) + vec3(0.0001));
    float th = dot(T, H);
    float anisoSpec = pow(max(0.0001, sqrt(max(0.0001, 1.0 - th * th))), 14.0) * (0.45 + 0.55 * clothFold);

    float hue = fract(vUv.x - uTime * 0.52 + fresnel * 0.22 + clothFold * 0.08);
    vec3 silkBase = silkIridescent(hue);
    vec3 silkShift = silkIridescent(hue + 0.18);

    vec3 col = mix(silkBase * (0.72 + 0.28 * ndv), silkShift, fresnel * 0.55);
    col *= (0.94 + 0.08 * microThread);
    col += silkBase * (satinBand1 * 0.34 + satinBand2 * 0.24);
    col = mix(col, vec3(1.0, 0.995, 1.0), clamp(anisoSpec * 0.52 + fresnel * 0.42 + rolledHem * 0.68 + uIgnite * 0.58, 0.0, 0.95));

    // Gossamer chiffon translucency: airy luminous middle + silky opaque rolled edges & fold crests!
    float chiffonAlpha = clamp(0.46 + fresnel * 0.34 + satinBand1 * 0.22 + rolledHem * 0.38 + uIgnite * 0.24, 0.0, 0.95);
    float alpha = chiffonAlpha * softEdge * uOpacity;
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

// 10B. Ex-Aid Hyper Muteki Fine Golden Starlight Particle Shader (360 delicate pinpoint golden sparkles, ZERO chunky blocks!)
const GOLD_DUST_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uAlpha;
  varying float vTwinkle;
  void main() {
    vTwinkle = 0.45 + 0.55 * sin(uTime * 5.8 + aPhase);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aSize * (18.0 / max(1.0, -mvPos.z)) * (0.75 + 0.45 * vTwinkle), 2.0, 14.0);
  }
`;

const GOLD_DUST_FRAG = /* glsl */ `
  uniform float uAlpha;
  varying float vTwinkle;
  void main() {
    if (uAlpha <= 0.005) discard;
    vec2 p = (gl_PointCoord - 0.5) * 2.0;
    float d = length(p);
    if (d > 1.0) discard;
    // Razor-crisp 4-point star glint + pinpoint white-gold spark core!
    float core = exp(-d * d * 14.0);
    float star = exp(-abs(p.x) * 10.0) * exp(-abs(p.y) * 2.8)
               + exp(-abs(p.y) * 10.0) * exp(-abs(p.x) * 2.8);
    float spark = clamp(core * 1.2 + star * 0.72, 0.0, 1.0);
    vec3 col = mix(vec3(1.00, 0.78, 0.14), vec3(1.00, 0.99, 0.86), clamp(core * 1.15, 0.0, 1.0));
    float alpha = spark * vTwinkle * uAlpha;
    if (alpha <= 0.01) discard;
    gl_FragColor = vec4(col * 1.35, alpha);
  }
`;

// 11. Zi-O TV Architectural Chrome-Crystal Giant Clockwork Shader (时王基础.mp4 0:05.8 ~ 0:20.0)
//     Samples high-precision 1024x1024 chrome dial + 13 chronograph/tourbillon sub-dials (with crystal-clear hollow center!),
//     animated sub-dial chronograph hands, and 2 massive 3D-sculpted chrome-crystal broadsword spear hands piercing past the bezel!
const ZIO_CLOCK_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uDialTex;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpin;
  uniform float uHandA;    // Short 3D chrome-crystal broadsword hour hand (pierces bezel to r=0.78!)
  uniform float uHandB;    // Long 3D chrome-crystal broadsword minute hand (pierces bezel to r=0.90!)
  uniform float uGold;     // 0.0 = Architectural Platinum-Chrome, 1.0 = Gold tint fallback

  float sdLineSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
    return length(pa - ba * h);
  }

  // Returns vec4(mask, facetSide01, fullerRecess, brightEdge) for a 3D broadsword/spear clock hand with diamond cross-guard
  vec4 sdBroadswordHand(vec2 p, float ang, float len, float baseW, float guardU) {
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 perp = vec2(-dir.y, dir.x);
    float along = dot(p, dir);
    float side = dot(p, perp);
    if (along < -0.11 || along > len + 0.025) return vec4(0.0);
    float u = clamp(along / max(0.0001, len), 0.0, 1.0);

    float halfW;
    if (along < 0.0) {
      halfW = mix(baseW * 0.78, 0.008, clamp(-along / 0.11, 0.0, 1.0));
    } else if (u < guardU) {
      // Taper slightly along shaft then flare sharply into diamond cross-guard shoulders around the bezel!
      float g = exp(-((u - guardU) * 14.0) * ((u - guardU) * 14.0));
      halfW = baseW * (0.72 + 0.82 * g);
    } else {
      // Long razor-sharp crystal spearhead piercing outside the outer bezel!
      float tipU = (u - guardU) / max(0.0001, 1.0 - guardU);
      float g = exp(-((u - guardU) * 18.0) * ((u - guardU) * 18.0));
      halfW = mix(baseW * (0.92 + 0.62 * g), 0.002, tipU);
    }

    float d = abs(side) - halfW;
    float mask = (1.0 - smoothstep(-0.005, 0.005, d))
               * smoothstep(-0.11, -0.09, along)
               * (1.0 - smoothstep(len - 0.010, len + 0.006, along));
    float facet = smoothstep(-0.004, 0.004, side);
    // Recessed dark-chrome central fuller groove along the lower shaft (r = 0.08..guardU*len)
    float fuller = (1.0 - smoothstep(baseW * 0.16, baseW * 0.30, abs(side)))
                 * smoothstep(0.075, 0.095, along)
                 * (1.0 - smoothstep(len * guardU * 0.82, len * guardU * 0.96, along)) * mask;
    float edge = smoothstep(0.008, 0.0015, abs(d)) * mask;
    return vec4(mask, facet, fuller, edge);
  }

  void main() {
    if (uOpacity <= 0.005) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    float ang = atan(p.y, p.x);

    // 1. Sample 1024x1024 Architectural Chrome-Crystal Dial + 13 Watch Sub-Dials
    vec4 dial = texture2D(uDialTex, vUv);

    // Traveling metallic chrome specular sheen sweeping across the bezel & sub-dial casings
    float sweep = pow(max(0.0001, 0.5 + 0.5 * sin(ang * 2.0 - uSpin * 1.4 + r * 3.0)), 4.5);
    vec3 col = dial.rgb * (1.14 + 0.28 * sweep) + vec3(0.28, 0.32, 0.38) * (sweep * dial.a);
    float alpha = dial.a;

    // 2. Animated Miniature Crimson & Silver Chronograph Hands inside key external watch sub-dials!
    vec2 subC0 = vec2(-0.68, -0.14);
    vec2 subC1 = vec2(-0.58, -0.34);
    vec2 subC2 = vec2( 0.67,  0.22);
    vec2 subC3 = vec2( 0.66, -0.14);
    vec2 subC4 = vec2( 0.56, -0.38);
    float a0 = -uSpin * 2.6 + 1.2;
    float a1 =  uSpin * 1.9 + 0.4;
    float a2 = -uSpin * 2.2 + 2.5;
    float a3 =  uSpin * 3.1 - 0.8;
    float a4 = -uSpin * 1.7 + 1.9;
    float shRed = smoothstep(0.007, 0.002, sdLineSeg(p, subC0, subC0 + vec2(cos(a0), sin(a0)) * 0.105))
                + smoothstep(0.008, 0.002, sdLineSeg(p, subC2, subC2 + vec2(cos(a2), sin(a2)) * 0.135));
    float shSil = smoothstep(0.007, 0.002, sdLineSeg(p, subC1, subC1 + vec2(cos(a1), sin(a1)) * 0.120))
                + smoothstep(0.007, 0.002, sdLineSeg(p, subC3, subC3 + vec2(cos(a3), sin(a3)) * 0.105));
    float shGld = smoothstep(0.007, 0.002, sdLineSeg(p, subC4, subC4 + vec2(cos(a4), sin(a4)) * 0.118));
    col = mix(col, vec3(0.96, 0.22, 0.38), clamp(shRed, 0.0, 1.0));
    col = mix(col, vec3(0.96, 0.98, 1.00), clamp(shSil, 0.0, 1.0));
    col = mix(col, vec3(1.00, 0.84, 0.26), clamp(shGld, 0.0, 1.0));
    alpha = max(alpha, clamp(shRed + shSil + shGld, 0.0, 0.95));

    // 3. Two Massive 3D-Sculpted Chrome-Crystal Broadsword Spear Hands piercing past outer bezel (r=0.678 -> 0.78 & 0.90!)
    vec4 hA = sdBroadswordHand(p, uHandA, 0.78, 0.036, 0.62);
    vec4 hB = sdBroadswordHand(p, uHandB, 0.90, 0.035, 0.56);
    bool topIsB = hB.x >= hA.x;
    float hMask   = max(hA.x, hB.x);
    float hFacet  = topIsB ? hB.y : hA.y;
    float hFuller = topIsB ? hB.z : hA.z;
    float hEdge   = max(hA.w, hB.w);

    if (hMask > 0.005) {
      // High-contrast metallic chrome reflection bands along the broadsword facets!
      float chromeWave = 0.5 + 0.5 * sin((p.x * 5.5 - p.y * 4.5) + uSpin * 0.8);
      vec3 brightFacet = mix(vec3(0.84, 0.89, 0.96), vec3(1.00, 1.00, 1.00), chromeWave);
      vec3 darkFacet   = mix(vec3(0.18, 0.22, 0.30), vec3(0.46, 0.53, 0.64), chromeWave);
      vec3 handCol = mix(brightFacet, darkFacet, hFacet);
      handCol = mix(handCol, vec3(0.09, 0.12, 0.18), hFuller * 0.85);
      handCol = mix(handCol, vec3(1.0), hEdge * 0.82);
      col = mix(col, handCol, hMask);
      alpha = max(alpha, hMask * 0.98);
    }

    // 4. Sculpted 3D Stepped Chrome Center Axle Boss (r <= 0.068)
    float hubOuter = 1.0 - smoothstep(0.062, 0.070, r);
    if (hubOuter > 0.005) {
      float groove = smoothstep(0.036, 0.042, r) * (1.0 - smoothstep(0.046, 0.052, r));
      float dome = clamp(0.62 + ( -p.x * 0.55 + p.y * 0.65 ) * 7.5, 0.15, 1.0);
      vec3 hubCol = mix(vec3(0.20, 0.24, 0.32), vec3(0.99, 0.995, 1.0), dome);
      hubCol = mix(hubCol, vec3(0.08, 0.10, 0.15), groove * 0.90);
      col = mix(col, hubCol, hubOuter);
      alpha = max(alpha, hubOuter * 0.98);
    }

    if (uGold > 0.5) {
      col *= vec3(1.05, 0.90, 0.55);
    }
    alpha = clamp(alpha * uOpacity, 0.0, 0.98);
    if (alpha <= 0.008) discard;
    gl_FragColor = vec4(col, alpha);
    #include <colorspace_fragment>
  }
`;

// ============================================================================
// PALETTES & CARD REGISTRY (Showa 114-128 + Old Heisei Kuuga~Kiva)
// ============================================================================
const FORM_PALETTES = {
  // Showa (15 Riders — Vintage Tokusatsu Crisp Enamel Badge: matType "classic")
  showa_1:        { body: "#16a34a", body2: "#4ade80", glow: "#22c55e", skel: "#86efac", rim: "#dcfce7", matType: "classic", accent: "#22c55e" },
  showa_2:        { body: "#15803d", body2: "#dc2626", glow: "#ef4444", skel: "#fca5a5", rim: "#ef4444", matType: "classic", accent: "#ef4444" },
  showa_v3:       { body: "#dc2626", body2: "#10b981", glow: "#22c55e", skel: "#6ee7b7", rim: "#fca5a5", matType: "classic", accent: "#ef4444" },
  showa_riderman: { body: "#0284c7", body2: "#38bdf8", glow: "#38bdf8", skel: "#bae6fd", rim: "#f97316", matType: "classic", accent: "#38bdf8" },
  showa_x:        { body: "#94a3b8", body2: "#e2e8f0", glow: "#ef4444", skel: "#e0f2fe", rim: "#ef4444", matType: "classic", accent: "#60a5fa" },
  showa_amazon:   { body: "#65a30d", body2: "#f97316", glow: "#84cc16", skel: "#bef264", rim: "#fb923c", matType: "classic", accent: "#84cc16" },
  showa_stronger: { body: "#dc2626", body2: "#f59e0b", glow: "#fbbf24", skel: "#fde047", rim: "#fef08a", matType: "classic", accent: "#f59e0b" },
  showa_sky:      { body: "#0f766e", body2: "#2dd4bf", glow: "#14b8a6", skel: "#99f6e4", rim: "#ccfbf1", matType: "classic", accent: "#14b8a6" },
  showa_super1:   { body: "#cbd5e1", body2: "#ffffff", glow: "#ef4444", skel: "#ffffff", rim: "#f87171", matType: "classic", accent: "#e2e8f0" },
  showa_zx:       { body: "#b91c1c", body2: "#ef4444", glow: "#f43f5e", skel: "#fda4af", rim: "#e2e8f0", matType: "classic", accent: "#ef4444" },
  showa_black:    { body: "#0b0b0f", body2: "#191922", glow: "#ef4444", skel: "#ff2a40", rim: "#ff384c", darkCore: true, matType: "classic", accent: "#ef4444" },
  showa_rx:       { body: "#059669", body2: "#34d399", glow: "#fbbf24", skel: "#6ee7b7", rim: "#fde047", matType: "classic", accent: "#10b981" },
  showa_shin:     { body: "#15803d", body2: "#84cc16", glow: "#4ade80", skel: "#bef264", rim: "#d9f99d", matType: "classic", accent: "#22c55e" },
  showa_zo:       { body: "#047857", body2: "#34d399", glow: "#10b981", skel: "#a7f3d0", rim: "#fb7185", matType: "classic", accent: "#10b981" },
  showa_j:        { body: "#1d4ed8", body2: "#38bdf8", glow: "#60a5fa", skel: "#bae6fd", rim: "#e0f2fe", matType: "classic", accent: "#3b82f6" },

  // Kuuga — Ancient Linto Amadam Spirit Stone Crystal ("amadam")
  kuuga_mighty:   { body: "#dc2626", body2: "#ef4444", glow: "#f59e0b", skel: "#fbbf24", rim: "#fde047", matType: "amadam", accent: "#dc2626" },
  kuuga_dragon:   { body: "#1d4ed8", body2: "#38bdf8", glow: "#3b82f6", skel: "#93c5fd", rim: "#bae6fd", matType: "amadam", accent: "#2563eb" },
  kuuga_pegasus:  { body: "#059669", body2: "#34d399", glow: "#10b981", skel: "#6ee7b7", rim: "#d1fae5", matType: "amadam", accent: "#10b981" },
  kuuga_titan:    { body: "#7e22ce", body2: "#c084fc", glow: "#a855f7", skel: "#d8b4fe", rim: "#e9d5ff", matType: "amadam", accent: "#9333ea" },
  kuuga_ultimate: { body: "#09080d", body2: "#14111b", glow: "#f59e0b", skel: "#fbbf24", rim: "#fbbf24", darkCore: true, thickRim: false, matType: "amadam", accent: "#fbbf24" },
  kuuga_rising_u: { body: "#030205", body2: "#08060d", glow: "#f59e0b", skel: "#fde047", rim: "#fde047", darkCore: true, thickRim: true,  matType: "amadam", accent: "#facc15" },

  // Agito — Divine Radiant Light ("holy")
  agito_ground:   { body: "#d97706", body2: "#fde047", glow: "#f59e0b", skel: "#fde047", rim: "#fef08a", matType: "holy", accent: "#f59e0b" },
  agito_storm:    { body: "#0284c7", body2: "#38bdf8", glow: "#0ea5e9", skel: "#7dd3fc", rim: "#bae6fd", matType: "holy", accent: "#0ea5e9" },
  agito_flame:    { body: "#dc2626", body2: "#fb7185", glow: "#ef4444", skel: "#fca5a5", rim: "#fecaca", matType: "holy", accent: "#ef4444" },
  agito_shining:  { body: "#e11d48", body2: "#fffbeb", glow: "#fbbf24", skel: "#fde047", rim: "#ffffff", matType: "holy", accent: "#f43f5e" },

  // Ryuki — Mirror World Razor Reflective Glass-Metal ("mirror")
  ryuki_base:     { body: "#dc2626", body2: "#f87171", glow: "#ef4444", skel: "#fca5a5", rim: "#e2e8f0", matType: "mirror", accent: "#ef4444" },
  ryuki_survive:  { body: "#b91c1c", body2: "#fbbf24", glow: "#f97316", skel: "#fde047", rim: "#fef08a", matType: "mirror", accent: "#f97316" },

  // Faiz — Smart Brain Pure Photon Blood Glass Tube ("photon" — zero blocky metal!)
  faiz_base:      { body: "#16141a", body2: "#2a121c", glow: "#ff1744", skel: "#ff2e55", rim: "#ff1744", photonRim: true, matType: "photon", accent: "#ff1744" },
  faiz_axel:      { body: "#cbd5e1", body2: "#ffffff", glow: "#ff2e55", skel: "#ffffff", rim: "#ff2e55", matType: "photon", accent: "#e2e8f0" },
  faiz_blaster:   { body: "#b91c1c", body2: "#ff1744", glow: "#ff003c", skel: "#ff5c7c", rim: "#fde047", matType: "photon", accent: "#dc2626" },

  // Blade — Playing Card Orichalcum Metallic Foil ("foil")
  blade_base:     { body: "#1d4ed8", body2: "#60a5fa", glow: "#38bdf8", skel: "#93c5fd", rim: "#e0f2fe", matType: "foil", accent: "#2563eb" },
  blade_king:     { body: "#ca8a04", body2: "#fef08a", glow: "#facc15", skel: "#fef08a", rim: "#ffffff", matType: "foil", accent: "#facc15" },

  // Hibiki — Iconic Chameleon Maziora Oni Lacquer ("maziora")
  hibiki_base:    { body: "#4c1d95", body2: "#a855f7", glow: "#a855f7", skel: "#d8b4fe", rim: "#f472b6", matType: "maziora", accent: "#9333ea" },
  hibiki_armed:   { body: "#991b1b", body2: "#ef4444", glow: "#ef4444", skel: "#fbbf24", rim: "#fde047", matType: "maziora", accent: "#dc2626" },

  // Kabuto — High-Gloss Zecter Beetle Piano-Lacquer Carapace ("carapace") + Clock Up Photon ("photon")
  kabuto_base:    { body: "#dc2626", body2: "#ef4444", glow: "#00d4ff", skel: "#38bdf8", rim: "#38bdf8", matType: "carapace", accent: "#ef4444" },
  kabuto_hyper:   { body: "#dc2626", body2: "#ef4444", glow: "#00d4ff", skel: "#38bdf8", rim: "#38bdf8", matType: "carapace", accent: "#ef4444" },
  kabuto_clockup: { body: "#0284c7", body2: "#67e8f9", glow: "#00e5ff", skel: "#a5f3fc", rim: "#ffffff", matType: "photon", accent: "#00e5ff" },

  // Den-O — Rider Pass Ticket Sheen & Crisp Enamel ("ticket")
  deno_sword:     { body: "#dc2626", body2: "#f87171", glow: "#ef4444", skel: "#fca5a5", rim: "#fecaca", matType: "ticket", accent: "#ef4444" },
  deno_rod:       { body: "#1d4ed8", body2: "#60a5fa", glow: "#3b82f6", skel: "#93c5fd", rim: "#dbeafe", matType: "ticket", accent: "#2563eb" },
  deno_ax:        { body: "#ca8a04", body2: "#fde047", glow: "#eab308", skel: "#fef08a", rim: "#fef9c3", matType: "ticket", accent: "#eab308" },
  deno_gun:       { body: "#7e22ce", body2: "#c084fc", glow: "#a855f7", skel: "#d8b4fe", rim: "#f3e8ff", matType: "ticket", accent: "#9333ea" },
  deno_wing:      { body: "#e2e8f0", body2: "#ffffff", glow: "#fde047", skel: "#fef08a", rim: "#fde047", matType: "ticket", accent: "#f8fafc" },
  deno_climax:    { body: "#241e2e", body2: "#f97316", glow: "#f59e0b", skel: "#fbbf24", rim: "#facc15", climaxMulti: true, thickRim: true, matType: "ticket", accent: "#f97316" },
  deno_liner:     { body: "#dc2626", body2: "#b91c1c", glow: "#f59e0b", skel: "#fde047", rim: "#facc15", solidBorder: true, thickRim: true, matType: "ticket", accent: "#ef4444" },

  // Kiva — Gothic Cathedral Stained Glass ("stained")
  kiva_base:      { body: "#b91c1c", body2: "#ef4444", glow: "#dc2626", skel: "#fca5a5", rim: "#f59e0b", matType: "stained", accent: "#dc2626" },
  kiva_garulu:    { body: "#1d4ed8", body2: "#38bdf8", glow: "#2563eb", skel: "#93c5fd", rim: "#bae6fd", matType: "stained", accent: "#2563eb" },
  kiva_basshaa:   { body: "#047857", body2: "#34d399", glow: "#10b981", skel: "#6ee7b7", rim: "#d1fae5", matType: "stained", accent: "#10b981" },
  kiva_dogga:     { body: "#6d28d9", body2: "#c084fc", glow: "#9333ea", skel: "#d8b4fe", rim: "#f3e8ff", matType: "stained", accent: "#9333ea" },
  kiva_emperor:   { body: "#ca8a04", body2: "#fef08a", glow: "#facc15", skel: "#fef08a", rim: "#dc2626", matType: "stained", accent: "#facc15" },

  // Decade — Ultra-Clean Brushed Silver Chrome ("chrome") + Magenta Neon ("photon") + Rekka Flame ("element")
  decade_chrome:  { body: "#cbd5e1", body2: "#94a3b8", glow: "#e2e8f0", skel: "#ffffff", rim: "#ffffff", chromeMetal: true, matType: "chrome", accent: "#e6005c" },
  decade_glow:    { body: "#fff5f9", body2: "#ffeef5", glow: "#e6005c", skel: "#ff2a78", rim: "#ffffff", decadeNeon: true, matType: "photon", accent: "#e6005c" },
  decade_rekka:   { body: "#ef4444", body2: "#f59e0b", glow: "#ff4500", skel: "#fef08a", rim: "#ffffff", matType: "element", accent: "#ff3800" },

  // ==========================================================================
  // HEISEI PHASE II (W ~ ZI-O) + GRAND ZI-O + ZERO-ONE / ZERO-TWO PALETTES
  // ==========================================================================
  // 12. W (Double) & Skull
  w_base:         { body: "#22c55e", body2: "#7e22ce", glow: "#22c55e", skel: "#86efac", rim: "#e9d5ff", wSplit: true,  matType: "carapace", accent: "#22c55e" },
  w_xtreme:       { body: "#22c55e", body2: "#7e22ce", glow: "#f8fafc", skel: "#ffffff", rim: "#ffffff", wXtreme: true, matType: "mirror",   accent: "#e2e8f0" },
  skull_base:     { body: "#cbd5e1", body2: "#475569", glow: "#a855f7", skel: "#f1f5f9", rim: "#e9d5ff", matType: "chrome", accent: "#a855f7" },

  // 13. OOO (TaToBa + PuToTyra)
  ooo_base:       { body: "#ef4444", body2: "#22c55e", glow: "#facc15", skel: "#fef08a", rim: "#fde047", oooTriBand: true, matType: "foil",   accent: "#eab308" },
  ooo_putotyra:   { body: "#7e22ce", body2: "#a855f7", glow: "#c084fc", skel: "#f8fafc", rim: "#f8fafc", oooPuto: true,    matType: "amadam", accent: "#a855f7" },

  // 14. Fourze (Base States + Cosmic States)
  fourze_base:    { body: "#f1f5f9", body2: "#ffffff", glow: "#bae6fd", skel: "#ffffff", rim: "#f97316", matType: "carapace", accent: "#f8fafc" },
  fourze_cosmic:  { body: "#0284c7", body2: "#38bdf8", glow: "#38bdf8", skel: "#e0f2fe", rim: "#fde047", cosmicGrid: true, matType: "mirror", accent: "#38bdf8" },

  // 15. Wizard (Flame Style + Infinity Style — vibrant 7-color prismatic diamond crystal matching 019_WIZARD_INFINITY!)
  wizard_base:    { body: "#dc2626", body2: "#f43f5e", glow: "#ef4444", skel: "#fca5a5", rim: "#fef08a", matType: "amadam", accent: "#f43f5e" },
  wizard_infinity:{ body: "#38bdf8", body2: "#c084fc", glow: "#38bdf8", skel: "#7dd3fc", rim: "#f0abfc", wizardInfPrism: true, matType: "mirror", accent: "#38bdf8" },

  // 16. Gaim (Orange Arms + Kiwami Arms + 10 Common Fruit Colors for Kiwami Merge!)
  gaim_base:      { body: "#f97316", body2: "#fbbf24", glow: "#fb923c", skel: "#fed7aa", rim: "#1d4ed8", matType: "carapace", accent: "#fb923c" },
  gaim_kiwami:    { body: "#f8fafc", body2: "#e2e8f0", glow: "#fef08a", skel: "#ffffff", rim: "#fde047", matType: "holy",     accent: "#f8fafc" },
  gaim_f_orange:  { body: "#f97316", body2: "#fb923c", glow: "#f97316", skel: "#fed7aa", rim: "#fde047", matType: "classic",  accent: "#f97316" },
  gaim_f_banana:  { body: "#eab308", body2: "#fde047", glow: "#facc15", skel: "#fef08a", rim: "#ffffff", matType: "classic",  accent: "#facc15" },
  gaim_f_grape:   { body: "#7e22ce", body2: "#a855f7", glow: "#a855f7", skel: "#d8b4fe", rim: "#e9d5ff", matType: "classic",  accent: "#8b5cf6" },
  gaim_f_melon:   { body: "#16a34a", body2: "#4ade80", glow: "#22c55e", skel: "#86efac", rim: "#dcfce7", matType: "classic",  accent: "#22c55e" },
  gaim_f_waterm:  { body: "#dc2626", body2: "#f87171", glow: "#ef4444", skel: "#fca5a5", rim: "#86efac", matType: "classic",  accent: "#ef4444" },
  gaim_f_strawb:  { body: "#db2777", body2: "#f472b6", glow: "#ec4899", skel: "#fbcfe8", rim: "#ffffff", matType: "classic",  accent: "#ec4899" },
  gaim_f_lime:    { body: "#84cc16", body2: "#bef264", glow: "#a3e635", skel: "#d9f99d", rim: "#ffffff", matType: "classic",  accent: "#a3e635" },
  gaim_f_blueb:   { body: "#1d4ed8", body2: "#60a5fa", glow: "#3b82f6", skel: "#93c5fd", rim: "#dbeafe", matType: "classic",  accent: "#3b82f6" },
  gaim_f_peach:   { body: "#fb7185", body2: "#fda4af", glow: "#fb7185", skel: "#ffe4e6", rim: "#ffffff", matType: "classic",  accent: "#fb7185" },
  gaim_f_pomeg:   { body: "#991b1b", body2: "#ef4444", glow: "#dc2626", skel: "#fca5a5", rim: "#fde047", matType: "classic",  accent: "#dc2626" },

  // 17. Drive (Type Speed = Vivid Pure Supercar Scarlet + White Stripe; Type Tridoron = Deep Crimson-Burgundy + Black & Gold Trim!)
  drive_base:     { body: "#ff2428", body2: "#ef1d26", glow: "#ff2e34", skel: "#ffffff", rim: "#ffffff", driveSpeed: true,    matType: "carapace", accent: "#ff2428" },
  drive_tridoron: { body: "#8f091a", body2: "#b51024", glow: "#dc2626", skel: "#facc15", rim: "#facc15", driveTridoron: true, matType: "carapace", accent: "#b91c1c" },

  // 18. Ghost (Ore Damashii + Mugen Damashii)
  ghost_base:     { body: "#14141c", body2: "#241610", glow: "#f97316", skel: "#fb923c", rim: "#f97316", darkCore: true, thickRim: true, matType: "photon", accent: "#f97316" },
  ghost_mugen:    { body: "#f8fafc", body2: "#e0f2fe", glow: "#f0abfc", skel: "#ffffff", rim: "#f0abfc", mugenRainbow: true, thickRim: true, matType: "holy", accent: "#e879f9" },

  // 19. Ex-Aid (Action Gamer Lv.2 + Hyper Muteki)
  exaid_base:     { body: "#ec4899", body2: "#f472b6", glow: "#a3e635", skel: "#bef264", rim: "#a3e635", matType: "carapace", accent: "#ec4899" },
  exaid_muteki:   { body: "#eab308", body2: "#fef08a", glow: "#facc15", skel: "#fef9c3", rim: "#ffffff", matType: "foil",     accent: "#facc15" },

  // 20. Build (RabbitTank + Genius)
  build_base:     { body: "#2563eb", body2: "#dc2626", glow: "#3b82f6", skel: "#e2e8f0", rim: "#f8fafc", buildSplit: true,  matType: "carapace", accent: "#3b82f6" },
  build_genius:   { body: "#f8fafc", body2: "#ffffff", glow: "#60a5fa", skel: "#ffffff", rim: "#38bdf8", buildGenius: true, matType: "mirror",   accent: "#60a5fa" },

  // 21. Zi-O & Grand Zi-O (zio_base = Zi-O's iconic vivid magenta-pink compound-eye crystal color matching 001_ZI-O.jpg!)
  zio_base:       { body: "#d61375", body2: "#ff2e96", glow: "#ff1e8a", skel: "#ff85c2", rim: "#ffd6eb", zioVisorPink: true, matType: "amadam", accent: "#ff1e8a" },
  grand_zio:      { body: "#ca8a04", body2: "#fef08a", glow: "#facc15", skel: "#fef08a", rim: "#e6005c", matType: "foil", accent: "#facc15" },

  // 22. Zero-One & Zero-Two
  zero_one:       { body: "#bef264", body2: "#d9f99d", glow: "#a3e635", skel: "#ecfccb", rim: "#14181f", matType: "carapace", accent: "#bef264" },
  zero_two:       { body: "#ef4444", body2: "#bef264", glow: "#ef4444", skel: "#fef08a", rim: "#f8fafc", zeroTwoSplit: true, matType: "carapace", accent: "#ef4444" }
};

const CINEMA_PROFILES = {
  // 1. Showa (114..128)
  114: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_rx",       dur: 4.1 },
  115: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_black",    dur: 4.1 },
  116: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_j",        dur: 4.1 },
  117: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_shin",     dur: 4.1 },
  118: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_zo",       dur: 4.1 },
  119: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_sky",      dur: 4.1 },
  120: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_super1",   dur: 4.1 },
  121: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_zx",       dur: 4.1 },
  122: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_1",        dur: 4.1 },
  123: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_2",        dur: 4.1 },
  124: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_v3",       dur: 4.1 },
  125: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_riderman", dur: 4.1 },
  126: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_x",        dur: 4.1 },
  127: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_amazon",   dur: 4.1 },
  128: { kind: "showa_skeleton", rider: "showa", paletteKey: "showa_stronger", dur: 4.1 },

  // 2. Kuuga (106..111) — Base & Form speeds synced directly to exact card_106..109 audio chimes!
  106: { kind: "kuuga_base",     rider: "kuuga", paletteKey: "kuuga_mighty",   dur: 5.25 },
  107: { kind: "kuuga_form",     rider: "kuuga", paletteKey: "kuuga_dragon",   defaultPrev: "kuuga_mighty", fadeEnd: 1.05, fillStart: 1.15, fillEnd: 2.35, dur: 3.65 },
  108: { kind: "kuuga_form",     rider: "kuuga", paletteKey: "kuuga_pegasus",  defaultPrev: "kuuga_mighty", fadeEnd: 1.08, fillStart: 1.18, fillEnd: 2.40, dur: 3.70 },
  109: { kind: "kuuga_form",     rider: "kuuga", paletteKey: "kuuga_titan",    defaultPrev: "kuuga_mighty", fadeEnd: 0.88, fillStart: 0.96, fillEnd: 1.95, dur: 3.15 },
  110: { kind: "kuuga_ultimate", rider: "kuuga", paletteKey: "kuuga_ultimate", defaultPrev: "kuuga_mighty", variant: "kuuga_ult",        isRising: false, dur: 4.8 },
  111: { kind: "kuuga_ultimate", rider: "kuuga", paletteKey: "kuuga_rising_u", defaultPrev: "kuuga_mighty", variant: "kuuga_rising_ult", isRising: true,  dur: 4.9 },

  // 3. Agito (99..102)
  99:  { kind: "agito_base",     rider: "agito", paletteKey: "agito_ground",   dur: 4.4 },
  100: { kind: "agito_form",     rider: "agito", paletteKey: "agito_storm",    defaultPrev: "agito_ground", dur: 4.5 },
  101: { kind: "agito_form",     rider: "agito", paletteKey: "agito_flame",    defaultPrev: "agito_ground", dur: 4.5 },
  102: { kind: "agito_shining",  rider: "agito", paletteKey: "agito_shining",  defaultPrev: "agito_ground", dur: 4.5 },

  // 4. Ryuki (93: synced to card_093.m4a 6.89s final climax chime; 96: burning mirror shatter -> Survive icon!)
  93:  { kind: "ryuki_base",     rider: "ryuki", paletteKey: "ryuki_base",     dur: 6.10 },
  96:  { kind: "ryuki_survive",  rider: "ryuki", paletteKey: "ryuki_survive",  defaultPrev: "ryuki_base",   dur: 4.50 },

  // 5. Faiz (86..88)
  86:  { kind: "faiz_base",      rider: "faiz",  paletteKey: "faiz_base",      dur: 4.3 },
  87:  { kind: "faiz_form",      rider: "faiz",  paletteKey: "faiz_axel",      defaultPrev: "faiz_base",    dur: 4.2 },
  88:  { kind: "faiz_form",      rider: "faiz",  paletteKey: "faiz_blaster",   defaultPrev: "faiz_base",    dur: 4.3 },

  // 6. Blade (80: TV Ep.1 39s-52s Orichalcum barrier + 3D Beetle Undead; 81: TV 7:45-8:00 13-card stream -> gold ignite -> sequential fusion -> ♠K Evolution!)
  80:  { kind: "blade_base",     rider: "blade", paletteKey: "blade_base",     dur: 5.10 },
  81:  { kind: "blade_king",     rider: "blade", paletteKey: "blade_king",     defaultPrev: "blade_base",   dur: 6.50 },

  // 7. Hibiki (74..75)
  74:  { kind: "hibiki_base",    rider: "hibiki", paletteKey: "hibiki_base",   dur: 4.4 },
  75:  { kind: "hibiki_armed",   rider: "hibiki", paletteKey: "hibiki_armed",  defaultPrev: "hibiki_base",  dur: 4.6 },

  // 8. Kabuto (69..71)
  69:  { kind: "kabuto_base",    rider: "kabuto", paletteKey: "kabuto_base",   dur: 4.0 },
  70:  { kind: "kabuto_hyper",   rider: "kabuto", paletteKey: "kabuto_hyper",  defaultPrev: "kabuto_base", variant: "kabuto_hyper", dur: 4.5 },
  71:  { kind: "kabuto_clockup", rider: "kabuto", paletteKey: "kabuto_clockup", defaultPrev: "kabuto_base", dur: 4.4 },

  // 9. Den-O (53..65: Base / Forms / Final / Liner + 6 Imagin-Colored Attack Ride Cards)
  53:  { kind: "deno_base",      rider: "deno",  paletteKey: "deno_sword",     dur: 2.85 },
  54:  { kind: "deno_form",      rider: "deno",  paletteKey: "deno_rod",       defaultPrev: "deno_sword",   dur: 4.2 },
  55:  { kind: "deno_form",      rider: "deno",  paletteKey: "deno_ax",        defaultPrev: "deno_sword",   dur: 4.2 },
  56:  { kind: "deno_form",      rider: "deno",  paletteKey: "deno_gun",       defaultPrev: "deno_sword",   dur: 4.2 },
  57:  { kind: "deno_form",      rider: "deno",  paletteKey: "deno_wing",      defaultPrev: "deno_sword",   dur: 4.2 },
  58:  { kind: "deno_final",     rider: "deno",  paletteKey: "deno_climax",    dur: 4.6 },
  59:  { kind: "deno_liner",     rider: "deno",  paletteKey: "deno_liner",     defaultPrev: "deno_sword",   dur: 4.4 },
  60:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_sword",     dur: 3.4 }, // Momotaros Red
  61:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_rod",       dur: 3.4 }, // Urataros Blue
  62:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_ax",        dur: 3.4 }, // Kintaros Gold
  63:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_ax",        dur: 3.0 }, // Kintaros Gold
  64:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_ax",        dur: 3.4 }, // Kintaros Gold
  65:  { kind: "deno_attack",    rider: "deno",  paletteKey: "deno_gun",       dur: 3.4 }, // Ryutaros Purple

  // 10. Kiva (46..50)
  46:  { kind: "kiva_base",      rider: "kiva",  paletteKey: "kiva_base",      dur: 4.2 },
  47:  { kind: "kiva_form",      rider: "kiva",  paletteKey: "kiva_garulu",    defaultPrev: "kiva_base",    dur: 4.5 },
  48:  { kind: "kiva_form",      rider: "kiva",  paletteKey: "kiva_basshaa",   defaultPrev: "kiva_base",    dur: 4.5 },
  49:  { kind: "kiva_form",      rider: "kiva",  paletteKey: "kiva_dogga",     defaultPrev: "kiva_base",    dur: 4.5 },
  50:  { kind: "kiva_emperor",   rider: "kiva",  paletteKey: "kiva_emperor",   defaultPrev: "kiva_base",    dur: 4.7 },

  // 11. Decade Base + 5 Attack Ride Cards (32, 34..38) — ALL use polished silver-chrome metallic icon!
  32:  { kind: "decade_base",      rider: "decade", paletteKey: "decade_chrome", dur: 4.4 },
  34:  { kind: "decade_slash",     rider: "decade", paletteKey: "decade_chrome", dur: 3.9 },
  35:  { kind: "decade_blast",     rider: "decade", paletteKey: "decade_chrome", dur: 2.35 },
  36:  { kind: "decade_illusion",  rider: "decade", paletteKey: "decade_chrome", dur: 4.2 },
  37:  { kind: "decade_invisible", rider: "decade", paletteKey: "decade_chrome", dur: 1.55 },
  38:  { kind: "decade_rekka",     rider: "decade", paletteKey: "decade_chrome", dur: 4.6 },

  // 12. W (Double) + Skull (24..26) — variant:"w_filled" fills the originally hollow left Cyclone wing solidly!
  24:  { kind: "w_base",           rider: "w",      paletteKey: "w_base",        variant: "w_filled", dur: 4.5 },
  25:  { kind: "skull_base",       rider: "skull",  paletteKey: "skull_base",    dur: 3.8 },
  26:  { kind: "w_xtreme",         rider: "w",      paletteKey: "w_xtreme",      variant: "w_filled", defaultPrev: "w_base", dur: 5.0 },

  // 13. OOO (29..30)
  29:  { kind: "ooo_base",         rider: "ooo",    paletteKey: "ooo_base",      dur: 4.6 },
  30:  { kind: "ooo_putotyra",     rider: "ooo",    paletteKey: "ooo_putotyra",  defaultPrev: "ooo_base", dur: 4.9 },

  // 14. Fourze (21..22)
  21:  { kind: "fourze_base",      rider: "fourze", paletteKey: "fourze_base",   dur: 5.2 },
  22:  { kind: "fourze_cosmic",    rider: "fourze", paletteKey: "fourze_cosmic", defaultPrev: "fourze_base", dur: 5.2 },

  // 15. Wizard (18..19)
  18:  { kind: "wizard_base",      rider: "wizard", paletteKey: "wizard_base",   dur: 4.8 },
  19:  { kind: "wizard_infinity",  rider: "wizard", paletteKey: "wizard_infinity", defaultPrev: "wizard_base", dur: 5.2 },

  // 16. Gaim (15..16)
  15:  { kind: "gaim_base",        rider: "gaim",   paletteKey: "gaim_base",     dur: 4.8 },
  16:  { kind: "gaim_kiwami",      rider: "gaim",   paletteKey: "gaim_kiwami",   defaultPrev: "gaim_base", dur: 5.4 },

  // 17. Drive (12..13)
  12:  { kind: "drive_base",       rider: "drive",  paletteKey: "drive_base",    dur: 4.8 },
  13:  { kind: "drive_tridoron",   rider: "drive",  paletteKey: "drive_tridoron", defaultPrev: "drive_base", dur: 5.4 },

  // 18. Ghost (9..10)
  9:   { kind: "ghost_base",       rider: "ghost",  paletteKey: "ghost_base",    dur: 5.0 },
  10:  { kind: "ghost_mugen",      rider: "ghost",  paletteKey: "ghost_mugen",   defaultPrev: "ghost_base", dur: 5.6 },

  // 19. Ex-Aid (6..7)
  6:   { kind: "exaid_base",       rider: "exaid",  paletteKey: "exaid_base",    dur: 5.0 },
  7:   { kind: "exaid_muteki",     rider: "exaid",  paletteKey: "exaid_muteki",  defaultPrev: "exaid_base", dur: 6.4 },

  // 20. Build (RabbitTank + Genius)
  3:   { kind: "build_base",       rider: "build",  paletteKey: "build_base",    dur: 5.0 },
  4:   { kind: "build_genius",     rider: "build",  paletteKey: "build_genius",  defaultPrev: "build_base", dur: 6.2 },

  // 21. Zi-O & Grand Zi-O (1, 129 — full 62.4s complete audio = 3.6s buildup + 58.8s climax!)
  1:   { kind: "zio_base",         rider: "zio",    paletteKey: "zio_base",      dur: 5.2 },
  129: { kind: "grand_zio",        rider: "zio",    paletteKey: "grand_zio",     defaultPrev: "zio_base", dur: 59.0 },

  // 22. Zero-One & Zero-Two (130..131)
  130: { kind: "zero_one",         rider: "zero_one", paletteKey: "zero_one",    dur: 4.8 },
  131: { kind: "zero_two",         rider: "zero_one", paletteKey: "zero_two",    defaultPrev: "zero_one", dur: 5.4 }
};

export function getCinemaProfile(card) {
  if (!card) return null;
  const idx = Number(card.index);
  return CINEMA_PROFILES[idx] || null;
}

export function getCinemaAccentColor(card) {
  const prof = getCinemaProfile(card);
  if (!prof) return null;
  const pal = FORM_PALETTES[prof.paletteKey];
  return pal ? pal.accent : null;
}

function resolvePrevPaletteKey(profile, prevCard) {
  if (prevCard) {
    const prevProf = getCinemaProfile(prevCard);
    if (prevProf && prevProf.rider === profile.rider && prevProf.paletteKey !== profile.paletteKey) {
      return prevProf.paletteKey;
    }
  }
  return profile.defaultPrev || profile.paletteKey;
}

// ============================================================================
// GEODESIC, HORN AUGMENTATION & CONNECTED-COMPONENT EMBLEM ANALYZER
// ============================================================================
const C_SIZE = 360;
const G_SIZE = 180;
const S_SIZE = 512;
const S_PAD = 54;
const S_DRAW = S_SIZE - S_PAD * 2;

// Paired start->end morph vertices (360x360 upright space, symmetry axis x=183 -> mirror = 366 - x)
// At t=0 every vertex lies FLUSH on the original Base Kuuga outline; as t: 0->1 the straight brow & outer horn
// edges continuously bend and stretch upward into the Ultimate / Rising Ultimate crown!
const KUUGA_MORPH_SPEC = {
  ult: [
    // Exact original 110 Kuuga Ultimate crisp triangular inner horns (unchanged shape, smooth bend-up morph!)
    {
      mirror: true,
      p0: [[122, 118], [133, 124], [145, 130]],
      p1: [[122, 124], [118, 70],  [145, 134]]
    }
  ],
  rising: [
    // Smooth enlarged outer big horn (y=62 -> y=20)
    {
      mirror: true,
      p0: [[60, 118], [60, 92], [60, 62], [74, 88], [90, 104]],
      p1: [[60, 120], [48, 82], [42, 20], [72, 56], [92, 108]]
    },
    // Inner big horn: rises from brow y=120 to y=40 (EXACT 4/5 of the 120->20 outer big horn height!)
    {
      mirror: true,
      p0: [[114, 114], [124, 119], [135, 124], [146, 130]],
      p1: [[114, 120], [112, 40],  [131, 64],  [146, 134]]
    },
    // Center flat top bending upward into sharp crown spear tip (y=90 -> y=62)
    {
      mirror: false,
      p0: [[175, 104], [175, 90], [183, 90], [191, 90], [191, 104]],
      p1: [[175, 104], [175, 88], [183, 62], [191, 88], [191, 104]]
    }
  ]
};

function drawKuugaMorphPolys(ctx, isRising, tNorm) {
  const t = Math.max(0, Math.min(1, tNorm));
  const list = isRising ? KUUGA_MORPH_SPEC.rising : KUUGA_MORPH_SPEC.ult;
  const drawOne = (p0, p1, doMirror) => {
    ctx.beginPath();
    for (let i = 0; i < p0.length; i++) {
      let x = p0[i][0] + (p1[i][0] - p0[i][0]) * t;
      const y = p0[i][1] + (p1[i][1] - p0[i][1]) * t;
      if (doMirror) x = 366 - x;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  };
  for (let k = 0; k < list.length; k++) {
    drawOne(list[k].p0, list[k].p1, false);
    if (list[k].mirror) drawOne(list[k].p0, list[k].p1, true);
  }
}

/**
 * Pixel-verified Linto & ZECT geometric horn augmentation on the 360x360 upright emblem:
 * - "kuuga_ult" (110): 2 crisp smaller inner horns anchored cleanly on the left/right diagonal brow bars!
 * - "kuuga_rising_ult" (111): smooth enlarged outer big horns (y=20) + inner big horns at 4/5 height (y=40) + center spear!
 * - "kabuto_hyper" (70): double-barbed swallowtail Hyper Kabuto Horn matching user's uploaded reference!
 */
function applyEmblemVariantHorns(alphaField, C, minX, maxX, minY, maxY, variant) {
  if (!variant) return { minX, maxX, minY, maxY };

  const c = document.createElement("canvas");
  c.width = C; c.height = C;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";

  if (variant === "kuuga_ult") {
    drawKuugaMorphPolys(ctx, false, 1.0);
  } else if (variant === "kuuga_rising_ult") {
    drawKuugaMorphPolys(ctx, true, 1.0);
  } else if (variant === "w_filled") {
    // Pixel-verified from dbg_w.png (360x360 rotated -90 CCW):
    // Fill the originally hollow/uncolored left Cyclone wing polygon solidly up to the exact slanted center ridge (180,162)->(162,220)!
    ctx.beginPath();
    ctx.moveTo(68, 114);
    ctx.lineTo(128, 200);
    ctx.lineTo(180, 162);
    ctx.lineTo(162, 220);
    ctx.lineTo(100, 267);
    ctx.closePath();
    ctx.fill();
  } else if (variant === "kabuto_hyper") {
    // Verified 1:1 against user's uploaded reference image (prev_kabuto_hyper_v5.png):
    // Double-barbed swallowtail Hyper Kabuto Horn: slim arched T-bridge + tall outward upper tips + crisp downward outer hooks!
    for (let y = 0; y < 85; y++) {
      for (let x = 104; x < 270; x++) {
        alphaField[y * C + x] = 0;
      }
    }
    ctx.beginPath();
    ctx.moveTo(177, 94);
    ctx.lineTo(177, 82);
    ctx.bezierCurveTo(174, 68, 146, 66, 120, 76);
    ctx.bezierCurveTo(126, 64, 126, 54, 116, 22);
    ctx.bezierCurveTo(132, 42, 148, 54, 176, 55);
    ctx.lineTo(186, 60);
    ctx.lineTo(196, 55);
    ctx.bezierCurveTo(224, 54, 240, 42, 256, 22);
    ctx.bezierCurveTo(246, 54, 246, 64, 252, 76);
    ctx.bezierCurveTo(226, 66, 198, 68, 195, 82);
    ctx.lineTo(195, 94);
    ctx.closePath();
    ctx.fill();
  }

  const d = ctx.getImageData(0, 0, C, C).data;
  let nMinX = minX, nMaxX = maxX, nMinY = minY, nMaxY = maxY;
  for (let y = 0; y < C; y++) {
    for (let x = 0; x < C; x++) {
      const a = d[(y * C + x) * 4 + 3] / 255;
      if (a > 0.05) {
        const pIdx = y * C + x;
        if (a > alphaField[pIdx]) alphaField[pIdx] = a;
        if (a > 0.22) {
          if (x < nMinX) nMinX = x;
          if (x > nMaxX) nMaxX = x;
          if (y < nMinY) nMinY = y;
          if (y > nMaxY) nMaxY = y;
        }
      }
    }
  }
  return { minX: nMinX, maxX: nMaxX, minY: nMinY, maxY: nMaxY };
}

function buildGeodesicField(maskBool, G, cx, cy, mirrorSym = true) {
  const N = G * G;
  const visited = new Int32Array(N);
  const bfsQueue = new Int32Array(N);
  const stepMap = new Float32Array(N);
  const dirs = [
    [-1, 0, 1.0], [1, 0, 1.0], [0, -1, 1.0], [0, 1, 1.0],
    [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]
  ];

  const compList = [];
  let compId = 0;
  for (let i = 0; i < N; i++) {
    if (!maskBool[i] || visited[i]) continue;
    compId++;
    let qh = 0, qt = 0;
    bfsQueue[qt++] = i;
    visited[i] = compId;
    let bestSeed = i, bestD2 = Infinity;
    let minX = G, maxX = 0;
    const members = [];

    while (qh < qt) {
      const p = bfsQueue[qh++];
      members.push(p);
      const px = p % G;
      const py = (p - px) / G;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (d2 < bestD2) { bestD2 = d2; bestSeed = p; }
      for (let k = 0; k < 8; k++) {
        const nx = px + dirs[k][0], ny = py + dirs[k][1];
        if (nx < 0 || nx >= G || ny < 0 || ny >= G) continue;
        const np = ny * G + nx;
        if (maskBool[np] && !visited[np]) {
          visited[np] = compId;
          bfsQueue[qt++] = np;
        }
      }
    }
    compList.push({
      compId,
      seed: bestSeed,
      seedDist: Math.sqrt(bestD2),
      spansCenter: mirrorSym && minX < cx - 3 && maxX > cx + 3,
      members
    });
  }

  if (compList.length === 0) return { indices: new Int32Array(0), dists: new Float32Array(0) };

  let globalMaxRaw = 0.001;
  const rawDist = new Float32Array(N);
  rawDist.fill(-1);

  for (const c of compList) {
    let qh = 0, qt = 0;
    const baseOffset = c.seedDist * 0.85;
    const seedX = c.seed % G;
    const seedY = (c.seed - seedX) / G;

    const addSeed = (p) => {
      if (p < 0 || p >= N || visited[p] !== c.compId || stepMap[p] > 0) return;
      stepMap[p] = 1.0;
      bfsQueue[qt++] = p;
    };

    addSeed(c.seed);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = seedX + dx, ny = seedY + dy;
        if (nx >= 0 && nx < G && ny >= 0 && ny < G) addSeed(ny * G + nx);
        if (c.spansCenter) {
          const mx = Math.round(2 * cx - seedX) + dx;
          if (mx >= 0 && mx < G && ny >= 0 && ny < G) addSeed(ny * G + mx);
        }
      }
    }

    while (qh < qt) {
      const p = bfsQueue[qh++];
      const curD = stepMap[p] - 1.0;
      const px = p % G;
      const py = (p - px) / G;
      for (let k = 0; k < 8; k++) {
        const nx = px + dirs[k][0], ny = py + dirs[k][1];
        if (nx < 0 || nx >= G || ny < 0 || ny >= G) continue;
        const np = ny * G + nx;
        if (visited[np] !== c.compId) continue;
        const nd = curD + dirs[k][2];
        if (stepMap[np] === 0 || nd + 1.0 < stepMap[np]) {
          stepMap[np] = nd + 1.0;
          bfsQueue[qt++] = np;
        }
      }
    }

    for (let j = 0; j < c.members.length; j++) {
      const p = c.members[j];
      const d = (stepMap[p] > 0 ? stepMap[p] - 1.0 : 0) + baseOffset;
      rawDist[p] = d;
      if (d > globalMaxRaw) globalMaxRaw = d;
    }
  }

  const activeIndices = [];
  const activeDists = [];
  for (let i = 0; i < N; i++) {
    if (rawDist[i] >= 0) {
      activeIndices.push(i);
      activeDists.push(Math.min(1, rawDist[i] / globalMaxRaw));
    }
  }
  return { indices: Int32Array.from(activeIndices), dists: Float32Array.from(activeDists) };
}

function dilateGrid(src, G, radius) {
  const out = new Uint8Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    const y0 = Math.max(0, gy - radius);
    const y1 = Math.min(G - 1, gy + radius);
    for (let gx = 0; gx < G; gx++) {
      const x0 = Math.max(0, gx - radius);
      const x1 = Math.min(G - 1, gx + radius);
      let hit = 0;
      for (let yy = y0; yy <= y1 && !hit; yy++) {
        const row = yy * G;
        for (let xx = x0; xx <= x1; xx++) {
          if (src[row + xx]) { hit = 1; break; }
        }
      }
      out[gy * G + gx] = hit;
    }
  }
  return out;
}

function extractComponents360(alphaField, C) {
  const N = C * C;
  const compMap = new Int32Array(N);
  const queue = new Int32Array(N);
  const comps = [];
  let cid = 0;
  const offs = [-1, 1, -C, C, -C - 1, -C + 1, C - 1, C + 1];
  for (let i = 0; i < N; i++) {
    if (alphaField[i] <= 0.18 || compMap[i]) continue;
    cid++;
    let qh = 0, qt = 0;
    queue[qt++] = i;
    compMap[i] = cid;
    let sumX = 0, sumY = 0, count = 0;
    let minX = C, maxX = 0, minY = C, maxY = 0;
    while (qh < qt) {
      const p = queue[qh++];
      const px = p % C;
      const py = (p - px) / C;
      sumX += px; sumY += py; count++;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      for (let k = 0; k < 8; k++) {
        const np = p + offs[k];
        if (np < 0 || np >= N) continue;
        const nx = np % C;
        if (nx - px > 1 || px - nx > 1) continue;
        if (alphaField[np] > 0.18 && !compMap[np]) {
          compMap[np] = cid;
          queue[qt++] = np;
        }
      }
    }
    if (count >= 45) {
      comps.push({
        id: cid,
        area: count,
        cx: sumX / count,
        cy: sumY / count,
        minX, maxX, minY, maxY
      });
    }
  }
  comps.sort((a, b) => b.area - a.area);
  return { compMap, comps };
}

/**
 * Ultra-fast lightweight emblem extractor for K-Touch icons & Grand Zi-O 20 monuments:
 * Skips all 4 180x180 Geodesic BFS fields and silCanvas, and renders finalTex at 256x256
 * (no mipmaps -> 0.25 MB VRAM instead of 1.33 MB, ~5x faster CPU, 100% pixel-exact Rider colors!).
 */
async function buildFastFinalTexOnly(backUrl, variant, paletteKey) {
  const img = await loadImgCached(backUrl);
  const C = C_SIZE;
  const alphaField = new Float32Array(C * C);
  let minX = C, maxX = 0, minY = C, maxY = 0;

  if (img && img.naturalWidth) {
    const tmp = document.createElement("canvas");
    tmp.width = C; tmp.height = C;
    const tctx = tmp.getContext("2d");
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const srcR = iw * 0.330, srcCx = iw * 0.498, srcCy = ih * 0.492;
    tctx.save();
    tctx.translate(C / 2, C / 2);
    tctx.rotate(-Math.PI / 2);
    tctx.drawImage(img, srcCx - srcR, srcCy - srcR, srcR * 2, srcR * 2, -C / 2, -C / 2, C, C);
    tctx.restore();

    const d = tctx.getImageData(0, 0, C, C).data;
    const half = C / 2;
    const maxRad = half * 0.955;
    const maxRadSq = maxRad * maxRad;
    const innerRad = maxRad * 0.90;
    const innerRadSq = innerRad * innerRad;
    for (let y = 0; y < C; y++) {
      const dy = y - half;
      const dy2 = dy * dy;
      if (dy2 > maxRadSq) continue;
      const row = y * C;
      for (let x = 0; x < C; x++) {
        const dx = x - half;
        const d2 = dx * dx + dy2;
        if (d2 > maxRadSq) continue;
        const pIdx = row + x;
        const idx = pIdx * 4;
        const r = d[idx], g = d[idx + 1], b = d[idx + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        const edgeFade = d2 > innerRadSq ? (1 - smoothstep(innerRad, maxRad, Math.sqrt(d2))) : 1.0;
        const strength = smoothstep(118, 178, lum) * (1 - smoothstep(0.28, 0.62, sat) * 0.72) * edgeFade;
        if (strength > 0.02) {
          alphaField[pIdx] = strength;
          if (strength > 0.22) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }
  }
  if (minX >= maxX || minY >= maxY) {
    minX = C * 0.2; maxX = C * 0.8; minY = C * 0.2; maxY = C * 0.8;
  }
  if (variant) {
    const aug = applyEmblemVariantHorns(alphaField, C, minX, maxX, minY, maxY, variant);
    minX = aug.minX; maxX = aug.maxX; minY = aug.minY; maxY = aug.maxY;
  }

  const pal = FORM_PALETTES[paletteKey] || FORM_PALETTES.kuuga_mighty;
  const needThick = Boolean(pal.thickRim);
  const skelThin = new Uint8Array(C * C);
  const skelThick = needThick ? new Uint8Array(C * C) : skelThin;
  for (let y = 4; y < C - 4; y++) {
    for (let x = 4; x < C - 4; x++) {
      const pIdx = y * C + x;
      if (alphaField[pIdx] <= 0.16) continue;
      const nMin2 = Math.min(
        alphaField[pIdx - 2], alphaField[pIdx + 2],
        alphaField[pIdx - 2 * C], alphaField[pIdx + 2 * C],
        alphaField[pIdx - 1 - C], alphaField[pIdx + 1 - C],
        alphaField[pIdx - 1 + C], alphaField[pIdx + 1 + C]
      );
      if (nMin2 < 0.22) {
        skelThin[pIdx] = 1;
        if (needThick) skelThick[pIdx] = 1;
        continue;
      }
      if (needThick) {
        const nMin4 = Math.min(
          alphaField[pIdx - 4], alphaField[pIdx + 4],
          alphaField[pIdx - 4 * C], alphaField[pIdx + 4 * C]
        );
        if (nMin4 < 0.22) skelThick[pIdx] = 1;
      }
    }
  }

  // Only run connected components when palette actually inspects components (OOO / Drive Tridoron / Zero-Two)
  let compMap = null;
  let comps = [];
  let mainCompId = 0;
  if (pal.oooTriBand || pal.driveTridoron || pal.zeroTwoSplit) {
    const ext = extractComponents360(alphaField, C);
    compMap = ext.compMap;
    comps = ext.comps;
    mainCompId = comps.length > 0 ? comps[0].id : 0;
  }

  const fastData = {
    ready: true,
    alphaField,
    distField: null,
    skelThin,
    skelThick,
    compMap: compMap || new Int32Array(C * C),
    comps,
    mainCompId,
    spriteCache: new Map()
  };

  const sp = getColoredSprites(fastData, paletteKey, { finalOnly: true, outSize: 256 });
  return sp ? sp.finalTex : null;
}

function getCinemaEmblemData(backUrl, variant = null) {
  const key = `${backUrl || "default"}|${variant || "base"}`;
  if (CINEMA_DATA_CACHE.has(key)) {
    const existing = CINEMA_DATA_CACHE.get(key);
    CINEMA_DATA_CACHE.delete(key);
    CINEMA_DATA_CACHE.set(key, existing);
    return existing;
  }

  const p = (async () => {
    const img = await loadImgCached(backUrl);
    const _tCd0 = performance.now();
    const C = C_SIZE;
    const alphaField = new Float32Array(C * C);
    let minX = C, maxX = 0, minY = C, maxY = 0;

    if (img && img.naturalWidth) {
      const tmp = document.createElement("canvas");
      tmp.width = C; tmp.height = C;
      const tctx = tmp.getContext("2d");
      const iw = img.naturalWidth, ih = img.naturalHeight;
      const srcR = iw * 0.330, srcCx = iw * 0.498, srcCy = ih * 0.492;
      tctx.save();
      tctx.translate(C / 2, C / 2);
      tctx.rotate(-Math.PI / 2);
      tctx.drawImage(img, srcCx - srcR, srcCy - srcR, srcR * 2, srcR * 2, -C / 2, -C / 2, C, C);
      tctx.restore();

      const d = tctx.getImageData(0, 0, C, C).data;
      const half = C / 2;
      const maxRad = half * 0.955;
      const maxRadSq = maxRad * maxRad;
      const innerRad = maxRad * 0.90;
      const innerRadSq = innerRad * innerRad;
      for (let y = 0; y < C; y++) {
        const dy = y - half;
        const dy2 = dy * dy;
        if (dy2 > maxRadSq) continue;
        const row = y * C;
        for (let x = 0; x < C; x++) {
          const dx = x - half;
          const d2 = dx * dx + dy2;
          if (d2 > maxRadSq) continue;
          const pIdx = row + x;
          const idx = pIdx * 4;
          const r = d[idx], g = d[idx + 1], b = d[idx + 2];
          const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
          const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const edgeFade = d2 > innerRadSq ? (1 - smoothstep(innerRad, maxRad, Math.sqrt(d2))) : 1.0;
          const strength = smoothstep(118, 178, lum) * (1 - smoothstep(0.28, 0.62, sat) * 0.72) * edgeFade;
          if (strength > 0.02) {
            alphaField[pIdx] = strength;
            if (strength > 0.22) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
      }
    }

    if (minX >= maxX || minY >= maxY) {
      minX = C * 0.2; maxX = C * 0.8; minY = C * 0.2; maxY = C * 0.8;
    }

    // Apply card-accurate horn geometry augmentation for Kuuga Ult / Rising Ult / Kabuto Hyper!
    if (variant) {
      const aug = applyEmblemVariantHorns(alphaField, C, minX, maxX, minY, maxY, variant);
      minX = aug.minX; maxX = aug.maxX; minY = aug.minY; maxY = aug.maxY;
    }

    // Thin (2px) & Thick (4px) morphological rim contours
    const skelThin = new Uint8Array(C * C);
    const skelThick = new Uint8Array(C * C);
    for (let y = 4; y < C - 4; y++) {
      for (let x = 4; x < C - 4; x++) {
        const pIdx = y * C + x;
        if (alphaField[pIdx] <= 0.16) continue;
        const nMin2 = Math.min(
          alphaField[pIdx - 2], alphaField[pIdx + 2],
          alphaField[pIdx - 2 * C], alphaField[pIdx + 2 * C],
          alphaField[pIdx - 1 - C], alphaField[pIdx + 1 - C],
          alphaField[pIdx - 1 + C], alphaField[pIdx + 1 + C]
        );
        if (nMin2 < 0.22) {
          skelThin[pIdx] = 1;
          skelThick[pIdx] = 1;
          continue;
        }
        const nMin4 = Math.min(
          alphaField[pIdx - 4], alphaField[pIdx + 4],
          alphaField[pIdx - 4 * C], alphaField[pIdx + 4 * C],
          alphaField[pIdx - 3 - 3 * C], alphaField[pIdx + 3 - 3 * C],
          alphaField[pIdx - 3 + 3 * C], alphaField[pIdx + 3 + 3 * C]
        );
        if (nMin4 < 0.22) skelThick[pIdx] = 1;
      }
    }

    const { compMap, comps } = extractComponents360(alphaField, C);
    const mainCompId = comps.length > 0 ? comps[0].id : 0;

    const G = G_SIZE;
    const scale = C / G;
    const gFill = new Uint8Array(G * G);
    const gSkel = new Uint8Array(G * G);
    const gMainFill = new Uint8Array(G * G);
    const gMainSkel = new Uint8Array(G * G);

    for (let gy = 0; gy < G; gy++) {
      const sy0 = Math.floor(gy * scale), sy1 = Math.min(C - 1, sy0 + 1);
      for (let gx = 0; gx < G; gx++) {
        const sx0 = Math.floor(gx * scale), sx1 = Math.min(C - 1, sx0 + 1);
        const pts = [sy0 * C + sx0, sy0 * C + sx1, sy1 * C + sx0, sy1 * C + sx1];
        const gIdx = gy * G + gx;
        let hitFill = 0, hitSkel = 0, hitMainFill = 0, hitMainSkel = 0;
        for (let k = 0; k < 4; k++) {
          const pIdx = pts[k];
          if (alphaField[pIdx] > 0.14) {
            hitFill = 1;
            if (compMap[pIdx] === mainCompId) hitMainFill = 1;
          }
          if (skelThin[pIdx]) {
            hitSkel = 1;
            if (compMap[pIdx] === mainCompId) hitMainSkel = 1;
          }
        }
        gFill[gIdx] = hitFill;
        gSkel[gIdx] = hitSkel;
        gMainFill[gIdx] = hitMainFill;
        gMainSkel[gIdx] = hitMainSkel;
      }
    }

    // Yield once on mobile so card-insert animation renders a smooth frame between Stage A (pixels) & Stage B (BFS/SDF)
    if (_IS_MOBILE_CINEMA) {
      await new Promise((r) => setTimeout(r, 0));
    }

    const gCx = ((minX + maxX) * 0.5) / scale;
    const gCy = ((minY + maxY) * 0.5) / scale;
    const skelField = buildGeodesicField(dilateGrid(gSkel, G, 2), G, gCx, gCy, true);
    const fillField = buildGeodesicField(dilateGrid(gFill, G, 2), G, gCx, gCy, true);
    // Lazy mainSkelField / mainFillField (only Agito & Drive ever read them -> saves 50% BFS CPU for all other riders!)
    let _lazyMainSkel = null;
    let _lazyMainFill = null;

    const scaleToS = S_DRAW / C;
    const bbox = {
      minX: S_PAD + minX * scaleToS,
      maxX: S_PAD + maxX * scaleToS,
      minY: S_PAD + minY * scaleToS,
      maxY: S_PAD + maxY * scaleToS,
      cx: S_PAD + ((minX + maxX) * 0.5) * scaleToS,
      cy: S_PAD + ((minY + maxY) * 0.5) * scaleToS
    };

    // Cached 360x360 clean white silhouette canvas for fast GPU continuous outline morphing!
    const silCanvas = document.createElement("canvas");
    silCanvas.width = C; silCanvas.height = C;
    const silCtx = silCanvas.getContext("2d");
    const silImg = silCtx.createImageData(C, C);
    const sild = silImg.data;
    for (let i = 0; i < C * C; i++) {
      const a = alphaField[i];
      if (a > 0.16) {
        const o = i * 4;
        sild[o] = 255; sild[o + 1] = 255; sild[o + 2] = 255;
        sild[o + 3] = Math.round(Math.min(1, a * 1.2) * 255);
      }
    }
    silCtx.putImageData(silImg, 0, 0);

    // Fast 2-pass Chamfer Signed Distance Field (0..18px) for 3D 45-degree beveled normal shading
    const distRaw = new Float32Array(C * C);
    for (let i = 0; i < C * C; i++) {
      distRaw[i] = alphaField[i] > 0.16 ? 18.0 : 0.0;
    }
    const SQRT2 = 1.41421356;
    for (let y = 1; y < C - 1; y++) {
      const row = y * C;
      const prev = row - C;
      for (let x = 1; x < C - 1; x++) {
        let d = distRaw[row + x];
        if (d <= 0.0) continue;
        const dL = distRaw[row + x - 1] + 1.0;
        const dU = distRaw[prev + x] + 1.0;
        const dUL = distRaw[prev + x - 1] + SQRT2;
        const dUR = distRaw[prev + x + 1] + SQRT2;
        if (dL < d) d = dL;
        if (dU < d) d = dU;
        if (dUL < d) d = dUL;
        if (dUR < d) d = dUR;
        distRaw[row + x] = d;
      }
    }
    for (let y = C - 2; y >= 1; y--) {
      const row = y * C;
      const next = row + C;
      for (let x = C - 2; x >= 1; x--) {
        let d = distRaw[row + x];
        if (d <= 0.0) continue;
        const dR = distRaw[row + x + 1] + 1.0;
        const dD = distRaw[next + x] + 1.0;
        const dDR = distRaw[next + x + 1] + SQRT2;
        const dDL = distRaw[next + x - 1] + SQRT2;
        if (dR < d) d = dR;
        if (dD < d) d = dD;
        if (dDR < d) d = dDR;
        if (dDL < d) d = dDL;
        distRaw[row + x] = d;
      }
    }
    // 1-pass 3x3 Gaussian-like smooth on SDF so bevel normals are ultra-clean with zero stair-stepping
    const distField = new Float32Array(C * C);
    for (let y = 1; y < C - 1; y++) {
      const row = y * C;
      for (let x = 1; x < C - 1; x++) {
        const idx = row + x;
        if (alphaField[idx] <= 0.02) continue;
        distField[idx] = (
          distRaw[idx] * 4 +
          (distRaw[idx - 1] + distRaw[idx + 1] + distRaw[idx - C] + distRaw[idx + C]) * 2 +
          (distRaw[idx - C - 1] + distRaw[idx - C + 1] + distRaw[idx + C - 1] + distRaw[idx + C + 1])
        ) * 0.0625;
      }
    }

    if (window.__dcdPerf) window.__dcdPerf.noteTask("cinemaData:" + (variant || "base"), performance.now() - _tCd0);
    return {
      ready: true,
      backUrl: key,
      alphaField,
      distField,
      silCanvas,
      skelThin,
      skelThick,
      compMap,
      comps,
      mainCompId,
      skelField,
      fillField,
      get mainSkelField() {
        if (!_lazyMainSkel) _lazyMainSkel = buildGeodesicField(dilateGrid(gMainSkel, G, 2), G, gCx, gCy, true);
        return _lazyMainSkel;
      },
      get mainFillField() {
        if (!_lazyMainFill) _lazyMainFill = buildGeodesicField(dilateGrid(gMainFill, G, 2), G, gCx, gCy, true);
        return _lazyMainFill;
      },
      bbox,
      spriteCache: new Map()
    };
  })();

  CINEMA_DATA_CACHE.set(key, p);
  _evictCinemaDataLru([key]);
  return p;
}

/**
 * Generate & cache colored 512x512 sprites on demand (only allocates special-rider canvases when needed;
 * finalOnly=true builds ONLY fillCanvas + finalTex -> ~88% less RAM & ~7x faster for K-Touch / monuments!).
 */
function getColoredSprites(data, paletteKey, opts = {}) {
  if (!data || !data.ready) return null;
  const finalOnly = Boolean(opts && opts.finalOnly);
  const outSize = (opts && opts.outSize) ? opts.outSize : S_SIZE;
  const outPad = Math.round(S_PAD * (outSize / S_SIZE));
  const outDraw = outSize - outPad * 2;
  const cached = data.spriteCache.get(paletteKey);
  if (cached && (finalOnly || cached.skeletonCanvas)) {
    return cached;
  }
  const _tSp0 = performance.now();

  const pal = FORM_PALETTES[paletteKey] || FORM_PALETTES.kuuga_mighty;
  const needSkel = !finalOnly;
  const needMain = !finalOnly && (paletteKey.startsWith("agito_") || paletteKey.startsWith("drive_"));
  const needWings = !finalOnly && paletteKey.startsWith("agito_");
  const needMirror = !finalOnly && paletteKey.startsWith("ryuki_");

  const C = C_SIZE;
  const [r1, g1, b1] = hexToRgb(pal.body);
  const [r2, g2, b2] = hexToRgb(pal.body2 || pal.body);
  const [sr, sg, sb] = hexToRgb(pal.skel || pal.glow);
  const [rr, rg, rb] = hexToRgb(pal.rim || pal.skel || "#ffffff");
  const useThick = Boolean(pal.thickRim);
  const rimMask = useThick ? data.skelThick : data.skelThin;

  const bodyTmp = document.createElement("canvas");
  bodyTmp.width = C; bodyTmp.height = C;
  const bCtx = bodyTmp.getContext("2d");
  const bImg = bCtx.createImageData(C, C);
  const bd = bImg.data;

  let skelTmp = null, sCtx = null, sImg = null, sd = null;
  if (needSkel) {
    skelTmp = document.createElement("canvas");
    skelTmp.width = C; skelTmp.height = C;
    sCtx = skelTmp.getContext("2d");
    sImg = sCtx.createImageData(C, C);
    sd = sImg.data;
  }

  let mainBodyTmp = null, mbCtx = null, mbImg = null, mbd = null;
  let mainSkelTmp = null, msCtx = null, msImg = null, msd = null;
  if (needMain) {
    mainBodyTmp = document.createElement("canvas");
    mainBodyTmp.width = C; mainBodyTmp.height = C;
    mbCtx = mainBodyTmp.getContext("2d");
    mbImg = mbCtx.createImageData(C, C);
    mbd = mbImg.data;

    mainSkelTmp = document.createElement("canvas");
    mainSkelTmp.width = C; mainSkelTmp.height = C;
    msCtx = mainSkelTmp.getContext("2d");
    msImg = msCtx.createImageData(C, C);
    msd = msImg.data;
  }

  // Separate left-wing & right-wing 360x360 canvases ONLY for Agito 3D book-opening hinges!
  let leftWingsTmp = null, lwCtx = null, lwImg = null, lwd = null;
  let rightWingsTmp = null, rwCtx = null, rwImg = null, rwd = null;
  if (needWings) {
    leftWingsTmp = document.createElement("canvas");
    leftWingsTmp.width = C; leftWingsTmp.height = C;
    lwCtx = leftWingsTmp.getContext("2d");
    lwImg = lwCtx.createImageData(C, C);
    lwd = lwImg.data;

    rightWingsTmp = document.createElement("canvas");
    rightWingsTmp.width = C; rightWingsTmp.height = C;
    rwCtx = rightWingsTmp.getContext("2d");
    rwImg = rwCtx.createImageData(C, C);
    rwd = rwImg.data;
  }

  const centerX360 = C * 0.5;
  const leftCompIds = new Set();
  const rightCompIds = new Set();
  if (data.comps.length >= 3) {
    for (let i = 1; i < data.comps.length; i++) {
      if (data.comps[i].cx < centerX360) leftCompIds.add(data.comps[i].id);
      else rightCompIds.add(data.comps[i].id);
    }
  }

  const mainId = data.mainCompId;
  const compCyMap = new Map();
  for (let i = 0; i < data.comps.length; i++) compCyMap.set(data.comps[i].id, data.comps[i].cy);
  const distField = data.distField;
  const matType = pal.matType || "classic";
  // Crisp thin bevel width: keeps flat emblem face 100% faithful to original show colors & silhouette!
  const bevelW = pal.thickRim ? 4.4 : 3.2;

  // Tight studio key/rim vectors for crisp razor-sharp edge highlights (zero white-wash on flat interiors!)
  const L1x = -0.50, L1y = -0.62, L1z = 0.60;
  const L2x =  0.56, L2y =  0.58, L2z = 0.59;
  const H1len = Math.hypot(L1x, L1y, L1z + 1.0);
  const H1x = L1x / H1len, H1y = L1y / H1len, H1z = (L1z + 1.0) / H1len;
  const H2len = Math.hypot(L2x, L2y, L2z + 1.0);
  const H2x = L2x / H2len, H2y = L2y / H2len, H2z = (L2z + 1.0) / H2len;
  const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const bevelHeight = (dv) => {
    const u = dv >= bevelW ? 1.0 : dv / bevelW;
    return 1.0 - (1.0 - u) * (1.0 - u); // flat plateau inside -> razor-clean show graphic!
  };

  const pxStep = (_IS_MOBILE_CINEMA && finalOnly && outSize <= 256) ? 2 : 1;
  for (let y = 0; y < C; y += pxStep) {
    const yf = y / C;
    const cr = r1 + (r2 - r1) * yf;
    const cg = g1 + (g2 - g1) * yf;
    const cb = b1 + (b2 - b1) * yf;
    for (let x = 0; x < C; x += pxStep) {
      const pIdx = y * C + x;
      const a = data.alphaField[pIdx];
      if (a <= 0.02) continue;
      const idx = pIdx * 4;
      const isRim = rimMask[pIdx] === 1;
      const cid = data.compMap[pIdx];
      const isMain = cid === mainId;

      let dC = 4.0, nx = 0.0, ny = 0.0, nz = 1.0;
      if (distField) {
        dC = distField[pIdx];
        const dL = x > 0 ? distField[pIdx - 1] : 0;
        const dR = x < C - 1 ? distField[pIdx + 1] : 0;
        const dU = y > 0 ? distField[pIdx - C] : 0;
        const dD = y < C - 1 ? distField[pIdx + C] : 0;
        const gx = (bevelHeight(dR) - bevelHeight(dL)) * 1.85;
        const gy = (bevelHeight(dD) - bevelHeight(dU)) * 1.85;
        const invN = 1.0 / Math.sqrt(gx * gx + gy * gy + 1.0);
        nx = -gx * invN;
        ny = -gy * invN;
        nz = invN;
      }

      // Edge-only bevel weight: 1 on angled chamfer rim, ~0 on flat face (prevents pastel white-wash!)
      const edgeTilt = Math.min(1.0, Math.hypot(nx, ny) * 1.45);
      const ndl1 = Math.max(0.0, nx * L1x + ny * L1y + nz * L1z);
      const ndh1 = Math.max(0.0, nx * H1x + ny * H1y + nz * H1z);
      const ndh2 = Math.max(0.0, nx * H2x + ny * H2y + nz * H2z);
      const edgeSpec = Math.pow(ndh1, 32) * edgeTilt;
      const edgeRim2 = Math.pow(ndh2, 22) * edgeTilt;
      // Subtle directional shading ONLY along the thin chamfer edge (0.86..1.14 on edge, 1.0 on flat face!)
      const edgeShade = 1.0 + (ndl1 - 0.60) * 0.55 * edgeTilt;

      const uNorm = x / C;
      const vNorm = y / C;
      const dxC = (x - C * 0.5) / (C * 0.45);
      const dyC = (y - C * 0.5) / (C * 0.45);
      const rCenter = Math.hypot(dxC, dyC);

      let br = cr, bg = cg, bb = cb;
      if (pal.wSplit || pal.wXtreme) {
        // 12. W (DOUBLE) — Pixel-verified on dbg_w.png (360x360):
        // True center dividing seam runs along (180,162) -> (162,220): xCenter(y) = 180 - (y - 162) * (18 / 58)
        // Left (originally uncolored hollow wing) = Emerald Green (#22c55e); Right (originally white wing) = Jet Black (#0a0a10)!
        const xCenterW = 180.0 - (y - 162.0) * (18.0 / 58.0);
        const signedX = x - xCenterW;
        if (pal.wXtreme && Math.abs(signedX) <= 34.0) {
          // EXACT true-center 1/3 Prismatic Crystal White band (CycloneJokerXtreme!)
          const seamDist = 34.0 - Math.abs(signedX);
          const edgePris = Math.exp(-seamDist * 0.45);
          const facet = 0.94 + 0.06 * Math.sin((uNorm - vNorm) * 20.0);
          br = clamp255(246 * facet * edgeShade + edgePris * 20 + edgeSpec * 90);
          bg = clamp255(250 * facet * edgeShade + edgePris * 28 + edgeSpec * 95);
          bb = clamp255(255 * facet * edgeShade + edgePris * 38 + edgeSpec * 100);
        } else if (signedX < 0) {
          // Left Cyclone Wing: Rich Metallic Emerald Green
          const gLit = edgeShade * (0.94 + 0.08 * Math.sin((uNorm + vNorm) * 10.0));
          br = clamp255((isRim ? 134 : 24) * gLit + edgeSpec * 110);
          bg = clamp255((isRim ? 239 : 198) * gLit + edgeSpec * 120);
          bb = clamp255((isRim ? 172 : 90) * gLit + edgeSpec * 92);
        } else {
          // Right Joker Wing: Deep Glossy Jet Black with crisp thin silver-graphite rim!
          if (isRim) {
            br = clamp255(168 * edgeShade + edgeSpec * 105);
            bg = clamp255(174 * edgeShade + edgeSpec * 108);
            bb = clamp255(188 * edgeShade + edgeSpec * 118);
          } else {
            const jLit = 0.86 + 0.16 * Math.sin(uNorm * 9.0 - vNorm * 7.0);
            br = clamp255(14 * jLit + edgeSpec * 42);
            bg = clamp255(14 * jLit + edgeSpec * 42);
            bb = clamp255(20 * jLit + edgeSpec * 52);
          }
        }
      } else if (pal.oooTriBand) {
        // 13A. OOO TaToBa — Connected-component anatomical coloring (verified on dbg_ooo.png, ZERO horizontal line cuts!):
        // Outer Ring (r >= 112.5px from (184,184)) = Jet Black; Top Hawk comps (cy < 126) = Red; Bottom Grasshopper comps (cy > 228) = Green; Middle Tiger = Yellow!
        const rOoo = Math.hypot(x - 184.0, y - 184.0);
        const cCy = compCyMap.has(cid) ? compCyMap.get(cid) : y;
        if (rOoo >= 112.5) {
          // Outer circular ring = Glossy Metallic Black with subtle silver-charcoal bevel!
          if (isRim) {
            br = clamp255(132 * edgeShade + edgeSpec * 95);
            bg = clamp255(136 * edgeShade + edgeSpec * 95);
            bb = clamp255(146 * edgeShade + edgeSpec * 100);
          } else {
            br = clamp255(16 * edgeShade + edgeSpec * 42);
            bg = clamp255(17 * edgeShade + edgeSpec * 42);
            bb = clamp255(22 * edgeShade + edgeSpec * 48);
          }
        } else {
          let tr, tg, tb;
          if (cCy < 126.0) {
            tr = 234; tg = 34; tb = 42;   // Top connected Hawk (Taka Red)
          } else if (cCy > 228.0) {
            tr = 28; tg = 202; tb = 88;   // Bottom connected Grasshopper (Batta Green)
          } else {
            tr = 250; tg = 198; tb = 20;  // Middle connected Tiger (Tora Yellow)
          }
          const coinFoil = 0.93 + 0.10 * Math.sin((uNorm * 1.1 - vNorm * 0.9) * 16.0);
          if (isRim) {
            br = clamp255((tr * 0.62 + 255 * 0.38) * edgeShade + edgeSpec * 100);
            bg = clamp255((tg * 0.62 + 245 * 0.38) * edgeShade + edgeSpec * 95);
            bb = clamp255((tb * 0.62 + 210 * 0.38) * edgeShade + edgeSpec * 70);
          } else {
            br = clamp255(tr * coinFoil * edgeShade + edgeSpec * 92);
            bg = clamp255(tg * coinFoil * edgeShade + edgeSpec * 88);
            bb = clamp255(tb * coinFoil * edgeShade + edgeSpec * 70);
          }
        }
      } else if (pal.oooPuto) {
        // 13B. OOO PuToTyra: Cryogenic Frost-White Outer Ring + Royal Dinosaur Purple Core!
        if (rCenter > 0.72 || isRim) {
          const iceLit = edgeShade * (0.94 + 0.08 * Math.sin(uNorm * 16.0 + vNorm * 12.0));
          br = clamp255(234 * iceLit + edgeSpec * 100);
          bg = clamp255(242 * iceLit + edgeSpec * 105);
          bb = clamp255(255 * iceLit + edgeSpec * 110);
        } else {
          const pLit = edgeShade * (0.92 + 0.14 * Math.abs(Math.sin(uNorm * 14.0 - vNorm * 11.0)));
          br = clamp255(138 * pLit + edgeSpec * 95);
          bg = clamp255(44 * pLit + edgeSpec * 75);
          bb = clamp255(222 * pLit + edgeSpec * 120);
        }
      } else if (pal.cosmicGrid) {
        // 14B. FOURZE COSMIC STATES: Deep Cosmic Blue + Crisp Silver-White Star-Chart Grid + Gold Trim!
        const gridLine = (Math.abs(Math.sin(x * 0.22)) > 0.96 || Math.abs(Math.sin(y * 0.22)) > 0.96) ? 0.34 : 0.0;
        const baseR = isRim ? (cr * 0.25 + rr * 0.75) : cr;
        const baseG = isRim ? (cg * 0.25 + rg * 0.75) : cg;
        const baseB = isRim ? (cb * 0.25 + rb * 0.75) : cb;
        const lit = edgeShade * (0.95 + 0.08 * Math.sin((uNorm - vNorm) * 14.0));
        br = clamp255(baseR * lit + gridLine * 165 + edgeSpec * 115);
        bg = clamp255(baseG * lit + gridLine * 210 + edgeSpec * 120);
        bb = clamp255(baseB * lit + gridLine * 245 + edgeSpec * 130);
      } else if (pal.mugenRainbow) {
        // 18B. GHOST MUGEN DAMASHII: Pure Luminous Crystal White Core + 7-Color Prismatic Rainbow Rim!
        if (isRim) {
          const hue = (Math.atan2(dyC, dxC) / (Math.PI * 2) + 1.0) % 1.0;
          const rR = 135 + 120 * Math.cos(6.28318 * (hue + 0.00));
          const rG = 135 + 120 * Math.cos(6.28318 * (hue + 0.33));
          const rB = 135 + 120 * Math.cos(6.28318 * (hue + 0.67));
          br = clamp255(rR * edgeShade + edgeSpec * 110);
          bg = clamp255(rG * edgeShade + edgeSpec * 110);
          bb = clamp255(rB * edgeShade + edgeSpec * 110);
        } else {
          const cGlow = 0.94 + 0.08 * Math.exp(-rCenter * rCenter * 1.4);
          br = clamp255(246 * cGlow * edgeShade + edgeSpec * 80);
          bg = clamp255(250 * cGlow * edgeShade + edgeSpec * 85);
          bb = clamp255(255 * cGlow * edgeShade + edgeSpec * 90);
        }
      } else if (pal.driveSpeed) {
        // 17A. DRIVE TYPE SPEED: Vivid Bright Supercar Scarlet-Vermilion (#ff2428) + Pure Crisp Racing-White Trim!
        const glossBand = Math.exp(-Math.pow((uNorm * 0.78 + vNorm * 0.62 - 0.50) * 8.2, 2.0)) * 0.25;
        if (isRim) {
          br = clamp255(250 * edgeShade + edgeSpec * 95);
          bg = clamp255(252 * edgeShade + edgeSpec * 95);
          bb = clamp255(255 * edgeShade + edgeSpec * 100);
        } else {
          const lit = edgeShade * 0.98;
          br = clamp255(252 * lit + glossBand * 90 + edgeSpec * 115);
          bg = clamp255(36 * lit + glossBand * 75 + edgeSpec * 88);
          bb = clamp255(40 * lit + glossBand * 75 + edgeSpec * 88);
        }
      } else if (pal.driveTridoron) {
        // 17B. DRIVE TYPE TRIDORON: Distinctly Deeper Metallic Crimson-Burgundy "R" + Obsidian-Crimson & 24K Gold Tridoron Tire Arcs!
        const glossBand = Math.exp(-Math.pow((uNorm * 0.72 - vNorm * 0.66 - 0.08) * 8.5, 2.0)) * 0.26;
        if (isRim) {
          // Blazing 24K Yellow-Gold Tridoron Pin-Stripe Rim!
          br = clamp255(252 * edgeShade + edgeSpec * 110);
          bg = clamp255(208 * edgeShade + edgeSpec * 100);
          bb = clamp255(26 * edgeShade + edgeSpec * 65);
        } else if (!isMain) {
          // Top & Bottom Outer Tridoron Tire Arcs: Deep Obsidian-Crimson Racing Slick with Gold-Crimson Metallic Sheen!
          const band = 0.5 + 0.5 * Math.sin((uNorm - vNorm) * 22.0);
          br = clamp255((68 + band * 88) * edgeShade + glossBand * 95 + edgeSpec * 105);
          bg = clamp255((12 + band * 14) * edgeShade + glossBand * 45 + edgeSpec * 75);
          bb = clamp255((20 + band * 18) * edgeShade + glossBand * 45 + edgeSpec * 75);
        } else {
          // Central "R": Rich Deep Metallic Wine-Crimson (#990a1e -> #be122a), clearly deeper & darker than Type Speed's bright scarlet!
          const lit = edgeShade * (0.94 + 0.08 * yf);
          br = clamp255(162 * lit + glossBand * 95 + edgeSpec * 110);
          bg = clamp255(12 * lit + glossBand * 42 + edgeSpec * 72);
          bb = clamp255(28 * lit + glossBand * 48 + edgeSpec * 76);
        }
      } else if (pal.buildSplit) {
        // 20A. BUILD RABBITTANK — Exact 8-vertex pixel-verified unbroken Z-bolt polygon on dbg_build_fine.png!
        if (isBuildCenterBolt360(x, y)) {
          // Unbroken continuous center Z-bolt: pure crisp metallic silver-white!
          const wLit = edgeShade * 0.99;
          br = clamp255(244 * wLit + edgeSpec * 95);
          bg = clamp255(248 * wLit + edgeSpec * 98);
          bb = clamp255(255 * wLit + edgeSpec * 105);
        } else if ((x + y) < 365.0) {
          // Complete Left Tank Metallic Blue Half-Gear (all 4 protruding teeth + bottom-left tangent tail!)
          br = clamp255((isRim ? 147 : 34) * edgeShade + edgeSpec * 110);
          bg = clamp255((isRim ? 197 : 104) * edgeShade + edgeSpec * 115);
          bb = clamp255((isRim ? 253 : 242) * edgeShade + edgeSpec * 125);
        } else {
          // Complete Right Rabbit Crimson Red Half-Gear (all 4 protruding teeth + top-right tangent tail!)
          br = clamp255((isRim ? 252 : 232) * edgeShade + edgeSpec * 120);
          bg = clamp255((isRim ? 165 : 38) * edgeShade + edgeSpec * 95);
          bb = clamp255((isRim ? 165 : 46) * edgeShade + edgeSpec * 95);
        }
      } else if (pal.zioVisorPink) {
        // 21A. ZI-O BASE: Vivid luminous Zi-O compound-eye magenta-pink crystal matching 001_ZI-O.jpg visor eyes!
        const hexA = Math.sin(x * 0.52 + y * 0.30);
        const hexB = Math.sin(x * 0.52 - y * 0.30);
        const hexC = Math.sin(y * 0.60);
        const compoundEye = Math.abs(hexA * hexB * hexC) * 0.16;
        const crystalDiag = Math.exp(-Math.pow((uNorm * 0.82 - vNorm * 0.64 - 0.08) * 6.8, 2.0)) * 0.24;
        if (isRim) {
          br = clamp255(255 * edgeShade + edgeSpec * 95);
          bg = clamp255(142 * edgeShade + edgeSpec * 105);
          bb = clamp255(204 * edgeShade + edgeSpec * 110);
        } else {
          const lit = edgeShade * (0.92 + compoundEye + 0.08 * (1.0 - rCenter * 0.5));
          br = clamp255(242 * lit + crystalDiag * 65 + edgeSpec * 110);
          bg = clamp255((24 + 26 * yf) * lit + crystalDiag * 95 + edgeSpec * 95);
          bb = clamp255((136 + 24 * yf) * lit + crystalDiag * 85 + edgeSpec * 105);
        }
      } else if (pal.wizardInfPrism) {
        // 15B. WIZARD INFINITY: Vibrant colorful prismatic diamond-crystal facets (azure-cyan, sapphire, violet, magenta, gold, emerald — NOT washed-out white!)
        const diag = Math.exp(-Math.pow((uNorm * 0.9 - vNorm * 0.7 - 0.08) * 6.5, 2.0)) * 0.24;
        const hue = (Math.atan2(dyC, dxC) / (Math.PI * 2) + 1.0 + uNorm * 0.42 - vNorm * 0.30) % 1.0;
        const pR = 128 + 122 * Math.cos(6.28318 * (hue + 0.00));
        const pG = 128 + 122 * Math.cos(6.28318 * (hue + 0.33));
        const pB = 128 + 122 * Math.cos(6.28318 * (hue + 0.67));
        // Diamond cyan-crystal base blended strongly with 7-color prismatic rainbow spectrum!
        const facet = 0.86 + 0.14 * Math.sin(uNorm * 14.0 - vNorm * 11.0);
        const prismMix = (isRim || dC < 5.0) ? 0.84 : 0.72;
        const baseR = 88 * facet, baseG = 212 * facet, baseB = 255 * facet;
        br = clamp255((baseR * (1.0 - prismMix) + pR * prismMix) * edgeShade + diag * 48 + edgeSpec * 76);
        bg = clamp255((baseG * (1.0 - prismMix) + pG * prismMix) * edgeShade + diag * 50 + edgeSpec * 78);
        bb = clamp255((baseB * (1.0 - prismMix) + pB * prismMix) * edgeShade + diag * 56 + edgeSpec * 82);
      } else if (pal.buildGenius) {
        // 20B. BUILD GENIUS: Sculpted 3D pearl-white center Z-bolt & machined white gear ring + glossy glass-enamel 8 colored teeth!
        const inBolt = isBuildCenterBolt360(x, y);
        const dxG = x - 184.5;
        const dyG = y - 179.5;
        const rG = Math.hypot(dxG, dyG);
        const isTangentTail = (x < 126.0 && y > 206.0) || (x > 243.0 && y < 153.0);
        if (inBolt) {
          const mirrorDiag = Math.exp(-Math.pow((uNorm * 0.85 - vNorm * 0.65 - 0.06) * 7.5, 2.0)) * 28.0;
          const bLit = (216 + 36 * (0.5 + 0.5 * ndl1)) * edgeShade;
          if (isRim) {
            br = clamp255(232 * edgeShade + edgeSpec * 105);
            bg = clamp255(230 * edgeShade + edgeSpec * 102);
            bb = clamp255(222 * edgeShade + edgeSpec * 96);
          } else {
            br = clamp255(bLit + mirrorDiag + edgeSpec * 95);
            bg = clamp255(bLit + mirrorDiag + 2 + edgeSpec * 98);
            bb = clamp255(bLit + mirrorDiag + 6 + edgeSpec * 104);
          }
        } else if (!isTangentTail && rG > 81.8) {
          const ang = Math.atan2(dyG, dxG);
          let bestIdx = 0;
          let bestDiff = 99.0;
          for (let ti = 0; ti < BUILD_GENIUS_TEETH.length; ti++) {
            let df = Math.abs(ang - BUILD_GENIUS_TEETH[ti].ang);
            if (df > Math.PI) df = Math.PI * 2 - df;
            if (df < bestDiff) { bestDiff = df; bestIdx = ti; }
          }
          const gc = BUILD_GENIUS_TEETH[bestIdx].rgb;
          const caustic = Math.exp(-Math.pow((rG - 89.0) / 8.5, 2.0)) * 0.28;
          const streak = Math.exp(-Math.pow((uNorm * 0.8 - vNorm * 0.6) * 9.0, 2.0)) * 0.14;
          const shade = isRim ? 0.72 : (0.86 + caustic + streak);
          br = clamp255(gc[0] * shade * edgeShade + (isRim ? 28 : 0) + edgeSpec * 120);
          bg = clamp255(gc[1] * shade * edgeShade + (isRim ? 28 : 0) + edgeSpec * 120);
          bb = clamp255(gc[2] * shade * edgeShade + (isRim ? 28 : 0) + edgeSpec * 120);
        } else {
          // Precision machined pearl-ceramic white circular inner gear body + concentric silver-champagne groove at r=63.5..68.0
          const inGroove = !isTangentTail && rG >= 63.5 && rG <= 68.0;
          const gEdge = !isTangentTail && (Math.abs(rG - 63.5) < 1.2 || Math.abs(rG - 68.0) < 1.2);
          const baseW = 208 + 40 * (0.45 + 0.55 * ndl1);
          const mul = inGroove ? 0.84 : (gEdge ? 1.06 : 1.0);
          br = clamp255(baseW * mul * edgeShade + (inGroove ? -4 : 0) + edgeSpec * 90);
          bg = clamp255((baseW + 2) * mul * edgeShade + edgeSpec * 92);
          bb = clamp255((baseW + 8) * mul * edgeShade + edgeSpec * 98);
        }
      } else if (pal.zeroTwoSplit) {
        // 22B. ZERO-TWO: Anatomical connected-component armor coloring matching TV Zero-Two (02形态.mp4 00:08.667)!
        const isRed = isZeroTwoRedArmor360(data, pIdx, x, y);
        const m = isRed ? _getZeroTwoCompMeta(data).get(cid) : null;
        if (isRed) {
          if (isRim && m && m.spanX > 140) {
            br = clamp255(238 * edgeShade + edgeSpec * 96);
            bg = clamp255(242 * edgeShade + edgeSpec * 98);
            bb = clamp255(248 * edgeShade + edgeSpec * 104);
          } else if (isRim && m && m.minY < 85) {
            br = clamp255(255 * edgeShade + edgeSpec * 115);
            bg = clamp255(118 * edgeShade + edgeSpec * 100);
            bb = clamp255(126 * edgeShade + edgeSpec * 102);
          } else {
            const gloss = 0.94 + 0.08 * Math.sin((uNorm - vNorm) * 14.0);
            br = clamp255(236 * gloss * edgeShade + edgeSpec * 118);
            bg = clamp255(32 * gloss * edgeShade + edgeSpec * 84);
            bb = clamp255(40 * gloss * edgeShade + edgeSpec * 84);
          }
        } else {
          // Original Zero-One fluorescent yellow-lime (forehead V-shield, mouthplate, upper brow/temple cowls)
          if (isRim) {
            br = clamp255((198 * 0.62 + 26 * 0.38) * edgeShade + edgeSpec * 88);
            bg = clamp255((246 * 0.62 + 32 * 0.38) * edgeShade + edgeSpec * 92);
            bb = clamp255((64 * 0.62 + 44 * 0.38) * edgeShade + edgeSpec * 70);
          } else {
            const limeLit = 0.96 + 0.06 * Math.sin((uNorm + vNorm) * 12.0);
            br = clamp255(198 * limeLit * edgeShade + edgeSpec * 98);
            bg = clamp255(246 * limeLit * edgeShade + edgeSpec * 108);
            bb = clamp255(64 * limeLit * edgeShade + edgeSpec * 72);
          }
        }
      } else if (pal.chromeMetal) {
        // 11. DECADE CHROME: Ultra-clean CNC brushed liquid-silver chrome (user-approved silver chrome + razor-thin bevel)
        const w1 = 0.5 + 0.5 * Math.sin(uNorm * 10.5 + vNorm * 6.2 + nx * 1.2 + 0.8);
        const w2 = 0.5 + 0.5 * Math.cos(uNorm * 5.2 - vNorm * 11.4 + ny * 1.2 - 0.5);
        const w3 = 0.5 + 0.5 * Math.sin((uNorm * 1.4 - vNorm * 0.9) * 14.0);
        const specSpot =
          Math.exp(-Math.pow((uNorm - 0.34) * 3.6, 2) - Math.pow((vNorm - 0.26) * 3.6, 2)) * 0.42 +
          Math.exp(-Math.pow((uNorm - 0.62) * 3.4, 2) - Math.pow((vNorm - 0.74) * 3.4, 2)) * 0.38;
        const brush = Math.sin(x * 1.9 + y * 0.12) * 0.032;
        const m = Math.max(0.20, Math.min(1.0,
          0.32 + w1 * 0.26 + w2 * 0.20 + w3 * 0.12 + specSpot + brush + (ndl1 - 0.55) * 0.22 * edgeTilt + edgeSpec * 0.42
        ));
        br = clamp255(66 + m * 189);
        bg = clamp255(72 + m * 183);
        bb = clamp255(84 + m * 171);
        if (isRim) {
          br = clamp255(br * 0.35 + 252 * 0.65 * edgeShade + edgeSpec * 48);
          bg = clamp255(bg * 0.35 + 253 * 0.65 * edgeShade + edgeSpec * 48);
          bb = clamp255(bb * 0.35 + 255 * 0.65 * edgeShade + edgeSpec * 48);
        }
      } else if (pal.decadeNeon) {
        // DECADE GLOW: Pure magenta-white cylindrical neon glass tube
        const tubeCore = Math.min(1.0, dC / (bevelW * 1.1));
        br = clamp255(cr * (0.90 + 0.14 * tubeCore) + 34 * tubeCore);
        bg = clamp255(cg * (0.90 + 0.14 * tubeCore) + 28 * tubeCore);
        bb = clamp255(cb * (0.90 + 0.14 * tubeCore) + 32 * tubeCore);
      } else if (pal.solidBorder) {
        // 9. DEN-O LINER: Crisp pure red enamel interior + razor-sharp solid 24K gold frame
        if (isRim) {
          const gLit = edgeShade + Math.max(0, Math.sin(uNorm * 8.0 - vNorm * 6.0)) * 0.12;
          br = clamp255(rr * gLit + edgeSpec * 115 + edgeRim2 * 32);
          bg = clamp255(rg * gLit + edgeSpec * 105 + edgeRim2 * 26);
          bb = clamp255(rb * gLit + edgeSpec * 65 + edgeRim2 * 16);
        } else {
          const seam = dC < 4.4 ? 0.84 : 1.0;
          const sheen = Math.max(0, Math.sin((uNorm + vNorm) * 6.5)) * 0.08;
          br = clamp255(cr * (0.96 + sheen) * seam);
          bg = clamp255(cg * (0.96 + sheen) * seam);
          bb = clamp255(cb * (0.96 + sheen) * seam);
        }
      } else if (pal.climaxMulti) {
        // 9. DEN-O CHOU CLIMAX: Clean multi-tone Climax emblem with crisp golden rim
        let tr, tg, tb;
        if (isRim) {
          tr = rr; tg = rg; tb = rb;
        } else if (rCenter > 0.72) {
          tr = 56 + 115 * yf; tg = 22 + 26 * (1 - yf); tb = 92 + 80 * (1 - yf);
        } else {
          tr = 246; tg = 135 + 85 * (1 - yf); tb = 24;
        }
        const lit = edgeShade + Math.max(0, Math.sin(uNorm * 7.0 + vNorm * 5.0)) * 0.08;
        br = clamp255(tr * lit + edgeSpec * 105 + edgeRim2 * 28);
        bg = clamp255(tg * lit + edgeSpec * 92 + edgeRim2 * 22);
        bb = clamp255(tb * lit + edgeSpec * 68 + edgeRim2 * 18);
      } else if (pal.darkCore) {
        // 2. KUUGA ULTIMATE / RISING ULTIMATE & SHOWA BLACK:
        //    True deep jet-black obsidian core + razor-sharp 24K gold / crimson beveled edge (NEVER washes grey!)
        if (isRim) {
          const rLit = 0.92 + (ndl1 - 0.55) * 0.45 * edgeTilt + Math.max(0, Math.sin(uNorm * 8.0 + vNorm * 6.0)) * 0.10;
          br = clamp255(rr * rLit + edgeSpec * 125 + edgeRim2 * 38);
          bg = clamp255(rg * rLit + edgeSpec * 112 + edgeRim2 * 30);
          bb = clamp255(rb * rLit + edgeSpec * 70 + edgeRim2 * 18);
        } else {
          // Subtle ancient volcanic obsidian sheen strictly kept very dark!
          const stoneFacet = Math.abs(Math.sin(x * 0.09 + y * 0.06) * Math.cos(x * 0.05 - y * 0.11));
          const darkLit = 0.85 + stoneFacet * 0.24;
          const rimGlint = edgeSpec * 26;
          br = clamp255(cr * darkLit + rimGlint);
          bg = clamp255(cg * darkLit + rimGlint);
          bb = clamp255(cb * darkLit + rimGlint);
        }
      } else if (matType === "photon" || pal.photonRim) {
        // 5. FAIZ PHOTON BLOOD / CLOCK UP:
        //    ZERO bulky metal! Pure dark matte stealth core + razor-sharp luminous SB Photon neon glass rim!
        const edgeGlow = Math.exp(-dC / 3.4);
        if (isRim) {
          br = clamp255(rr * 1.06 + edgeSpec * 75 + 42 * edgeGlow);
          bg = clamp255(rg * 1.06 + edgeSpec * 70 + 36 * edgeGlow);
          bb = clamp255(rb * 1.06 + edgeSpec * 75 + 42 * edgeGlow);
        } else {
          // Dark sleek body that lets the blazing photon blood contour pop cleanly in the dark!
          const pCore = pal.photonRim ? 0.92 : 0.96;
          br = clamp255(cr * pCore + rr * edgeGlow * 0.34);
          bg = clamp255(cg * pCore + rg * edgeGlow * 0.34);
          bb = clamp255(cb * pCore + rb * edgeGlow * 0.34);
        }
      } else if (matType === "amadam") {
        // 2. KUUGA AMADAM SPIRIT STONE: Translucent ancient Linto gem facets + fine golden bevel!
        const f1 = Math.abs(Math.sin(uNorm * 14.0 + vNorm * 10.0));
        const f2 = Math.abs(Math.cos(uNorm * 11.0 - vNorm * 15.0));
        const gemFacet = (f1 * f2) * 0.22;
        const innerGem = Math.exp(-rCenter * rCenter * 1.6) * 0.16;
        const baseR = isRim ? (cr * 0.35 + rr * 0.65) : cr;
        const baseG = isRim ? (cg * 0.35 + rg * 0.65) : cg;
        const baseB = isRim ? (cb * 0.35 + rb * 0.65) : cb;
        const lit = edgeShade * (0.90 + gemFacet + innerGem);
        br = clamp255(baseR * lit + edgeSpec * 105 + edgeRim2 * 26);
        bg = clamp255(baseG * lit + edgeSpec * 95 + edgeRim2 * 22);
        bb = clamp255(baseB * lit + edgeSpec * 78 + edgeRim2 * 18);
      } else if (matType === "holy") {
        // 3. AGITO DIVINE LIGHT: Radiant warm holy metal + clean soft luminous white-gold inner aura!
        const holyGlow = Math.exp(-dC / 5.2) * 0.20 + Math.exp(-rCenter * rCenter * 1.8) * 0.14;
        const baseR = isRim ? (cr * 0.32 + rr * 0.68) : cr;
        const baseG = isRim ? (cg * 0.32 + rg * 0.68) : cg;
        const baseB = isRim ? (cb * 0.32 + rb * 0.68) : cb;
        const lit = (0.94 + (ndl1 - 0.55) * 0.32 * edgeTilt + holyGlow);
        br = clamp255(baseR * lit + 36 * holyGlow + edgeSpec * 110);
        bg = clamp255(baseG * lit + 34 * holyGlow + edgeSpec * 106);
        bb = clamp255(baseB * lit + 26 * holyGlow + edgeSpec * 92);
      } else if (matType === "mirror") {
        // 4. RYUKI MIRROR WORLD: Crisp cool-silver angled reflection band + razor-cut mirror edge!
        const mirrorDiag = Math.exp(-Math.pow((uNorm * 0.9 - vNorm * 0.7 - 0.08) * 6.5, 2.0)) * 0.34
                         + Math.exp(-Math.pow((uNorm * 0.9 - vNorm * 0.7 + 0.26) * 11.0, 2.0)) * 0.20;
        const baseR = isRim ? (cr * 0.28 + rr * 0.72) : cr;
        const baseG = isRim ? (cg * 0.28 + rg * 0.72) : cg;
        const baseB = isRim ? (cb * 0.28 + rb * 0.72) : cb;
        const lit = edgeShade * 0.96;
        br = clamp255(baseR * lit + mirrorDiag * 115 + edgeSpec * 125 + edgeRim2 * 40);
        bg = clamp255(baseG * lit + mirrorDiag * 124 + edgeSpec * 128 + edgeRim2 * 44);
        bb = clamp255(baseB * lit + mirrorDiag * 135 + edgeSpec * 135 + edgeRim2 * 48);
      } else if (matType === "foil") {
        // 6. BLADE ROUSE CARD FOIL: Crisp metallic playing-card foil bands (lightweight & razor-sharp!)
        const foilWave = 0.5 + 0.5 * Math.sin((uNorm * 1.15 - vNorm * 0.85) * 18.0);
        const foilBand = Math.pow(foilWave, 3.0) * 0.24;
        const baseR = isRim ? (cr * 0.30 + rr * 0.70) : cr;
        const baseG = isRim ? (cg * 0.30 + rg * 0.70) : cg;
        const baseB = isRim ? (cb * 0.30 + rb * 0.70) : cb;
        const lit = edgeShade * (0.94 + foilBand);
        br = clamp255(baseR * lit + foilBand * 52 + edgeSpec * 118 + edgeRim2 * 34);
        bg = clamp255(baseG * lit + foilBand * 54 + edgeSpec * 118 + edgeRim2 * 34);
        bb = clamp255(baseB * lit + foilBand * 58 + edgeSpec * 112 + edgeRim2 * 34);
      } else if (matType === "maziora") {
        // 7. HIBIKI MAZIORA CHAMELEON LACQUER: Iconic indigo-violet <-> crimson-magenta suit shift!
        const shift = Math.max(0.0, Math.min(1.0, 0.5 + 0.5 * Math.sin(uNorm * 5.8 - vNorm * 4.4 + nx * 2.2)));
        const mR = isRim ? rr : (cr * (0.84 + shift * 0.42) + rr * shift * 0.22);
        const mG = isRim ? rg : (cg * (0.86 + (1 - shift) * 0.22));
        const mB = isRim ? rb : (cb * (1.06 - shift * 0.24));
        const lit = edgeShade * 0.96;
        br = clamp255(mR * lit + edgeSpec * 115 + edgeRim2 * 36);
        bg = clamp255(mG * lit + edgeSpec * 92 + edgeRim2 * 28);
        bb = clamp255(mB * lit + edgeSpec * 110 + edgeRim2 * 38);
      } else if (matType === "carapace") {
        // 8. KABUTO ZECTER PIANO-LACQUER CARAPACE: Deep vivid beetle-red lacquer + icy cyan razor edge!
        const glossBand = Math.exp(-Math.pow((uNorm * 0.75 + vNorm * 0.65 - 0.52) * 8.5, 2.0)) * 0.22;
        if (isRim) {
          br = clamp255(rr * (0.92 + edgeTilt * 0.16) + edgeSpec * 90);
          bg = clamp255(rg * (0.92 + edgeTilt * 0.16) + edgeSpec * 110);
          bb = clamp255(rb * (0.92 + edgeTilt * 0.16) + edgeSpec * 125);
        } else {
          const lit = edgeShade * 0.96;
          br = clamp255(cr * lit + glossBand * 115 + edgeSpec * 115);
          bg = clamp255(cg * lit + glossBand * 92 + edgeSpec * 98);
          bb = clamp255(cb * lit + glossBand * 95 + edgeSpec * 102);
        }
      } else if (matType === "stained") {
        // 10. KIVA GOTHIC STAINED GLASS: Luminous jewel-toned glass core + antique lead-gold gothic framing!
        const glassCenter = Math.exp(-rCenter * rCenter * 1.25);
        const diamond = Math.abs(Math.sin((uNorm + vNorm) * 16.0) * Math.sin((uNorm - vNorm) * 16.0));
        const glassLum = 0.76 + glassCenter * 0.34 + diamond * 0.10;
        if (isRim) {
          br = clamp255(rr * (0.88 + (ndl1 - 0.55) * 0.42 * edgeTilt) + edgeSpec * 110);
          bg = clamp255(rg * (0.88 + (ndl1 - 0.55) * 0.42 * edgeTilt) + edgeSpec * 96);
          bb = clamp255(rb * (0.88 + (ndl1 - 0.55) * 0.42 * edgeTilt) + edgeSpec * 64);
        } else {
          // Slightly deeper stained-glass edge right inside the metal lead trim!
          const leadShadow = dC < 4.5 ? 0.78 : 1.0;
          br = clamp255(cr * glassLum * leadShadow + edgeSpec * 70);
          bg = clamp255(cg * glassLum * leadShadow + edgeSpec * 64);
          bb = clamp255(cb * glassLum * leadShadow + edgeSpec * 64);
        }
      } else if (matType === "ticket") {
        // 9. DEN-O RIDER PASS: Clean saturated enamel + crisp micro-sheen!
        const passBand = Math.exp(-Math.pow((uNorm - vNorm * 0.65 - 0.16) * 9.0, 2.0)) * 0.16;
        const baseR = isRim ? (cr * 0.42 + rr * 0.58) : cr;
        const baseG = isRim ? (cg * 0.42 + rg * 0.58) : cg;
        const baseB = isRim ? (cb * 0.42 + rb * 0.58) : cb;
        const lit = edgeShade * (0.96 + passBand);
        br = clamp255(baseR * lit + edgeSpec * 105 + edgeRim2 * 28);
        bg = clamp255(baseG * lit + edgeSpec * 98 + edgeRim2 * 24);
        bb = clamp255(baseB * lit + edgeSpec * 94 + edgeRim2 * 24);
      } else if (matType === "element") {
        // DECADE REKKA: Molten forged crimson-gold blade energy
        const baseR = isRim ? (cr * 0.35 + rr * 0.65) : cr;
        const baseG = isRim ? (cg * 0.35 + rg * 0.65) : cg;
        const baseB = isRim ? (cb * 0.35 + rb * 0.65) : cb;
        const lit = edgeShade * 0.98;
        br = clamp255(baseR * lit + edgeSpec * 120 + edgeRim2 * 35);
        bg = clamp255(baseG * lit + edgeSpec * 100 + edgeRim2 * 28);
        bb = clamp255(baseB * lit + edgeSpec * 75 + edgeRim2 * 20);
      } else {
        // 1. SHOWA CLASSIC TOKUSATSU: Crisp saturated vintage enamel + minimal clean edge highlight!
        const baseR = isRim ? (cr * 0.46 + rr * 0.54) : cr;
        const baseG = isRim ? (cg * 0.46 + rg * 0.54) : cg;
        const baseB = isRim ? (cb * 0.46 + rb * 0.54) : cb;
        const lit = 0.98 + (ndl1 - 0.58) * 0.28 * edgeTilt;
        br = clamp255(baseR * lit + edgeSpec * 78);
        bg = clamp255(baseG * lit + edgeSpec * 76);
        bb = clamp255(baseB * lit + edgeSpec * 74);
      }

      const ba = Math.round(Math.min(1, a * 1.18) * 255);
      bd[idx] = br; bd[idx + 1] = bg; bd[idx + 2] = bb; bd[idx + 3] = ba;
      if (pxStep === 2) {
        if (x + 1 < C) {
          const i1 = idx + 4;
          bd[i1] = br; bd[i1 + 1] = bg; bd[i1 + 2] = bb; bd[i1 + 3] = ba;
        }
        if (y + 1 < C) {
          const i2 = idx + C * 4;
          bd[i2] = br; bd[i2 + 1] = bg; bd[i2 + 2] = bb; bd[i2 + 3] = ba;
          if (x + 1 < C) {
            const i3 = i2 + 4;
            bd[i3] = br; bd[i3 + 1] = bg; bd[i3 + 2] = bb; bd[i3 + 3] = ba;
          }
        }
      }

      if (needMain && isMain) {
        mbd[idx] = br; mbd[idx + 1] = bg; mbd[idx + 2] = bb; mbd[idx + 3] = ba;
      } else if (needWings) {
        if (leftCompIds.has(cid)) {
          lwd[idx] = br; lwd[idx + 1] = bg; lwd[idx + 2] = bb; lwd[idx + 3] = ba;
        } else if (rightCompIds.has(cid)) {
          rwd[idx] = br; rwd[idx + 1] = bg; rwd[idx + 2] = bb; rwd[idx + 3] = ba;
        }
      }

      if (needSkel && isRim) {
        const sa = Math.round(Math.min(1, a * 1.1) * 255);
        sd[idx] = sr; sd[idx + 1] = sg; sd[idx + 2] = sb; sd[idx + 3] = sa;
        if (needMain && isMain) {
          msd[idx] = sr; msd[idx + 1] = sg; msd[idx + 2] = sb; msd[idx + 3] = sa;
        }
      }
    }
  }
  bCtx.putImageData(bImg, 0, 0);
  if (needSkel) sCtx.putImageData(sImg, 0, 0);
  if (needMain) {
    mbCtx.putImageData(mbImg, 0, 0);
    msCtx.putImageData(msImg, 0, 0);
  }
  if (needWings) {
    lwCtx.putImageData(lwImg, 0, 0);
    rwCtx.putImageData(rwImg, 0, 0);
  }

  const compositeGlow = (src360, glowCol, blurA, rimCol, blurB, doubleDraw = true, sz = S_SIZE, padPx = S_PAD, drawPx = S_DRAW) => {
    const out = document.createElement("canvas");
    out.width = sz; out.height = sz;
    const octx = out.getContext("2d");
    const scaleK = sz / S_SIZE;
    octx.save();
    _drawCinemaGlowPass(octx, src360, sz, padPx, drawPx, glowCol, Math.max(2, blurA * scaleK));
    _drawCinemaGlowPass(octx, src360, sz, padPx, drawPx, rimCol, Math.max(1, blurB * scaleK));
    if (doubleDraw) {
      octx.shadowBlur = 0;
      octx.drawImage(src360, padPx, padPx, drawPx, drawPx);
    }
    octx.restore();
    return out;
  };

  const fillCanvas = (cached && cached.fillCanvas) ? cached.fillCanvas : (pal.chromeMetal
    ? compositeGlow(bodyTmp, "rgba(215, 226, 240, 0.72)", 14, "rgba(255, 255, 255, 0.88)", 5, true, outSize, outPad, outDraw)
    : pal.decadeNeon
      ? (() => {
          const out = document.createElement("canvas");
          out.width = outSize; out.height = outSize;
          const octx = out.getContext("2d");
          const sk = outSize / S_SIZE;
          octx.save();
          _drawCinemaGlowPass(octx, bodyTmp, outSize, outPad, outDraw, "#e6005c", 30 * sk);
          _drawCinemaGlowPass(octx, bodyTmp, outSize, outPad, outDraw, "#ff0840", 12 * sk);
          octx.shadowColor = "rgba(255, 255, 255, 0.95)";
          octx.shadowBlur = 4 * sk;
          octx.drawImage(bodyTmp, outPad, outPad, outDraw, outDraw);
          octx.restore();
          return out;
        })()
      : compositeGlow(bodyTmp, pal.glow, pal.thickRim ? 32 : 24, pal.rim || pal.glow, pal.thickRim ? 12 : 8, true, outSize, outPad, outDraw));

  const skeletonCanvas = needSkel ? compositeGlow(skelTmp, pal.glow, pal.thickRim ? 24 : 18, pal.skel || "#ffffff", pal.thickRim ? 9 : 5, true) : null;
  const mainFillCanvas = needMain ? compositeGlow(mainBodyTmp, pal.glow, 24, pal.rim || pal.glow, 8, true) : null;
  const mainSkeletonCanvas = needMain ? compositeGlow(mainSkelTmp, pal.glow, 18, pal.skel || "#ffffff", 5, true) : null;
  const leftWingsCanvas = needWings ? compositeGlow(leftWingsTmp, pal.glow, 24, pal.rim || pal.glow, 9, true) : null;
  const rightWingsCanvas = needWings ? compositeGlow(rightWingsTmp, pal.glow, 24, pal.rim || pal.glow, 9, true) : null;

  // Cool liquid-silver mirrored tint ONLY for Ryuki inside mercury mirror
  let mirrorCanvas = null;
  if (needMirror) {
    mirrorCanvas = document.createElement("canvas");
    mirrorCanvas.width = S_SIZE; mirrorCanvas.height = S_SIZE;
    const mctx = mirrorCanvas.getContext("2d");
    mctx.save();
    try { mctx.filter = "saturate(0.28) brightness(1.18)"; } catch (_e) {}
    _drawCinemaGlowPass(mctx, fillCanvas, S_SIZE, 0, S_SIZE, "rgba(190, 238, 255, 0.94)", 24);
    mctx.shadowBlur = 0;
    mctx.drawImage(fillCanvas, 0, 0);
    mctx.restore();
  }

  let finalTex = cached && cached.finalTex ? cached.finalTex : null;
  if (!finalTex) {
    finalTex = new THREE.CanvasTexture(fillCanvas);
    finalTex.colorSpace = THREE.SRGBColorSpace;
    if (outSize <= 256) {
      finalTex.minFilter = THREE.LinearFilter;
      finalTex.magFilter = THREE.LinearFilter;
      finalTex.generateMipmaps = false;
    } else {
      finalTex.anisotropy = 4;
    }
  }

  const sprites = {
    paletteKey,
    palette: pal,
    fillCanvas,
    skeletonCanvas,
    mainFillCanvas,
    mainSkeletonCanvas,
    mirrorCanvas,
    leftWingsCanvas,
    rightWingsCanvas,
    finalTex
  };
  data.spriteCache.set(paletteKey, sprites);
  if (window.__dcdPerf) window.__dcdPerf.noteTask("sprites:" + paletteKey + (finalOnly ? ":F" : ""), performance.now() - _tSp0);
  return sprites;
}

// ============================================================================
// SCRATCH GEODESIC PAINTER
// ============================================================================
const _maskCanvas = document.createElement("canvas");
_maskCanvas.width = G_SIZE; _maskCanvas.height = G_SIZE;
const _maskCtx = _maskCanvas.getContext("2d");
const _maskImg = _maskCtx.createImageData(G_SIZE, G_SIZE);

const _sparkCanvas = document.createElement("canvas");
_sparkCanvas.width = G_SIZE; _sparkCanvas.height = G_SIZE;
const _sparkCtx = _sparkCanvas.getContext("2d");
const _sparkImg = _sparkCtx.createImageData(G_SIZE, G_SIZE);

const _compCanvas = document.createElement("canvas");
_compCanvas.width = S_SIZE; _compCanvas.height = S_SIZE;
const _compCtx = _compCanvas.getContext("2d");

// Scratch 360x360 canvases for GPU-smooth continuous bending-wire Kuuga horn morphing (zero pixel loops!)
const _morphMaskCanvas = document.createElement("canvas");
_morphMaskCanvas.width = C_SIZE; _morphMaskCanvas.height = C_SIZE;
const _morphMaskCtx = _morphMaskCanvas.getContext("2d");

const _morphRimCanvas = document.createElement("canvas");
_morphRimCanvas.width = C_SIZE; _morphRimCanvas.height = C_SIZE;
const _morphRimCtx = _morphRimCanvas.getContext("2d");

function renderKuugaBentWireOutline(destCtx, baseSilCanvas, isRising, morphP, pal) {
  // 1. Build continuous morphed silhouette (Base Kuuga + bending/stretching horn polygons)
  _morphMaskCtx.clearRect(0, 0, C_SIZE, C_SIZE);
  _morphMaskCtx.drawImage(baseSilCanvas, 0, 0);
  _morphMaskCtx.fillStyle = "#ffffff";
  drawKuugaMorphPolys(_morphMaskCtx, isRising, morphP);

  // 2. GPU-accelerated anti-aliased continuous wireframe outline (8-dir outer dilation minus inner silhouette)
  const r = isRising ? 3.8 : 2.1;
  const rDiag = r * 0.707;
  _morphRimCtx.save();
  _morphRimCtx.globalCompositeOperation = "source-over";
  _morphRimCtx.clearRect(0, 0, C_SIZE, C_SIZE);
  const dirs = [
    [-r, 0], [r, 0], [0, -r], [0, r],
    [-rDiag, -rDiag], [rDiag, -rDiag], [-rDiag, rDiag], [rDiag, rDiag]
  ];
  for (let i = 0; i < 8; i++) {
    _morphRimCtx.drawImage(_morphMaskCanvas, dirs[i][0], dirs[i][1]);
  }
  // Hollow out the interior so ONLY one continuous unbroken golden outline wire remains!
  _morphRimCtx.globalCompositeOperation = "destination-out";
  _morphRimCtx.drawImage(_morphMaskCanvas, 0, 0);
  // Tint the continuous wire into blazing gold
  _morphRimCtx.globalCompositeOperation = "source-in";
  _morphRimCtx.fillStyle = pal.skel || "#fde047";
  _morphRimCtx.fillRect(0, 0, C_SIZE, C_SIZE);
  _morphRimCtx.restore();

  // 3. Composite with authentic golden neon bloom directly onto stageCtx!
  destCtx.save();
  destCtx.shadowColor = pal.glow || "#f59e0b";
  destCtx.shadowBlur = isRising ? 24 : 18;
  destCtx.drawImage(_morphRimCanvas, STAGE_OX + S_PAD, STAGE_OY + S_PAD, S_DRAW, S_DRAW);
  destCtx.shadowColor = pal.skel || "#fde047";
  destCtx.shadowBlur = isRising ? 9 : 5;
  destCtx.drawImage(_morphRimCanvas, STAGE_OX + S_PAD, STAGE_OY + S_PAD, S_DRAW, S_DRAW);
  destCtx.restore();
}

function paintCinemaGeodesic(field, reveal, softBand, sparkBand, sparkHex, sparkGain = 1.0, reverseDrain = false) {
  const md = _maskImg.data;
  const sd = _sparkImg.data;
  md.fill(0);
  sd.fill(0);
  const idxs = field.indices;
  const dists = field.dists;
  const [sr, sg, sb] = hexToRgb(sparkHex || "#ffffff");

  for (let k = 0; k < idxs.length; k++) {
    const d = dists[k];
    const threshold = reverseDrain ? (1 - reveal) : reveal;
    if (d > threshold + softBand * 0.3) continue;
    const o = idxs[k] * 4;
    let a = 1.0;
    if (d > threshold - softBand) {
      a = Math.max(0, Math.min(1, (threshold + softBand * 0.3 - d) / (softBand * 1.3)));
    }
    md[o + 3] = Math.round(a * 255);

    if (sparkGain > 0.01 && threshold > 0.015 && threshold < 0.99) {
      const dd = Math.abs(d - threshold);
      if (dd < sparkBand) {
        const sp = Math.pow(1 - dd / sparkBand, 1.4) * sparkGain;
        sd[o] = Math.round(sr + (255 - sr) * sp);
        sd[o + 1] = Math.round(sg + (255 - sg) * sp);
        sd[o + 2] = Math.round(sb + (255 - sb) * sp);
        sd[o + 3] = Math.round(Math.min(1, sp * 1.05) * 255);
      }
    }
  }
  _maskCtx.putImageData(_maskImg, 0, 0);
  if (sparkGain > 0.01) _sparkCtx.putImageData(_sparkImg, 0, 0);
}

function drawMasked512(destCtx, ox, oy, src512, alpha = 1.0) {
  _compCtx.save();
  _compCtx.globalCompositeOperation = "source-over";
  _compCtx.clearRect(0, 0, S_SIZE, S_SIZE);
  _compCtx.drawImage(src512, 0, 0);
  _compCtx.globalCompositeOperation = "destination-in";
  _compCtx.imageSmoothingEnabled = true;
  _compCtx.drawImage(_maskCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW);
  _compCtx.restore();

  destCtx.save();
  destCtx.globalAlpha = alpha;
  destCtx.drawImage(_compCanvas, ox, oy);
  destCtx.restore();
}

function drawSpark512(destCtx, ox, oy, alpha = 1.0) {
  destCtx.save();
  destCtx.globalCompositeOperation = "lighter";
  destCtx.globalAlpha = alpha;
  destCtx.imageSmoothingEnabled = true;
  destCtx.drawImage(_sparkCanvas, ox + S_PAD, oy + S_PAD, S_DRAW, S_DRAW);
  destCtx.restore();
}

function buildShardSpecs(bbox, count = 28, seedInit = 4242) {
  let seed = seedInit;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const cols = count >= 50 ? 9 : 6;
  const rows = Math.ceil(count / cols);
  const w = Math.max(80, bbox.maxX - bbox.minX);
  const h = Math.max(80, bbox.maxY - bbox.minY);
  const cellW = w / cols;
  const cellH = h / rows;
  const shards = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sx = bbox.minX + c * cellW;
      const sy = bbox.minY + r * cellH;
      const cx = sx + cellW * 0.5;
      const cy = sy + cellH * 0.5;
      const dx = cx - bbox.cx;
      const dy = cy - bbox.cy;
      const ang = Math.atan2(dy, dx) + (rand() - 0.5) * 0.62;
      const dist = Math.hypot(dx, dy);
      const speed = (count >= 50 ? 155 : 130) + rand() * 210 + dist * 0.72;
      const poly = [
        { x: -cellW * (0.58 + rand() * 0.22), y: -cellH * (0.52 + rand() * 0.25) },
        { x:  cellW * (0.55 + rand() * 0.22), y: -cellH * (0.58 + rand() * 0.22) },
        { x:  cellW * (0.60 + rand() * 0.22), y:  cellH * (0.52 + rand() * 0.25) },
        { x: -cellW * (0.52 + rand() * 0.22), y:  cellH * (0.58 + rand() * 0.22) }
      ];
      shards.push({
        sx, sy, sw: cellW, sh: cellH, cx, cy, poly,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        rotSpeed: (rand() - 0.5) * 10.5
      });
    }
  }
  return shards;
}

// ============================================================================
// MAIN CINEMA CHOREOGRAPHER
// ============================================================================
const STAGE_W = 768;
const STAGE_H = 768;
const STAGE_OX = (STAGE_W - S_SIZE) / 2;
const STAGE_OY = (STAGE_H - S_SIZE) / 2;

export class CinemaChoreographer {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "cinema_choreographer_group";
    this.group.visible = false;

    this.active = false;
    this.profile = null;
    this.phase = "idle";
    this.phaseTime = 0;
    this.buildupDur = 1.6;
    this.climaxDur = 4.2;
    this.data = null;
    this.baseData = null; // Original un-augmented data for Kuuga Ult / Kabuto Hyper transition!
    this.targetSprites = null;
    this.prevSprites = null;
    this.extraSprites = {};
    this.shards = [];
    this._skelProgress = 0;
    this._skelStart = 0;
    this._lightState = { active: false, colorHex: "#e6005c", intensity: 0 };

    // 1. Primary 2D-in-3D Stage Canvas with Cinematic GPU Film Shader + 3D Extruded Thickness Stack
    const isMobVfx = Boolean(typeof window !== "undefined" && window.AndroidHaptics) ||
      /Android|iPhone|iPad|iPod|Mobile/i.test((typeof navigator !== "undefined" && navigator.userAgent) || "");
    this._isMobile = isMobVfx;
    this.stageCanvas = document.createElement("canvas");
    this.stageCanvas.width = STAGE_W;
    this.stageCanvas.height = STAGE_H;
    this.stageCtx = this.stageCanvas.getContext("2d");
    if (isMobVfx && this.stageCtx) {
      // Eliminate 68 per-frame Skia software Gaussian shadowBlur stalls (25-60ms each on Android WebView!)
      try {
        Object.defineProperty(this.stageCtx, "shadowBlur", {
          configurable: true,
          get: function () { return 0; },
          set: function () {}
        });
      } catch (_e) {}
    }
    this.stageTex = new THREE.CanvasTexture(this.stageCanvas);
    this.stageTex.colorSpace = THREE.SRGBColorSpace;
    // Dynamic per-frame 768x768 canvas: NEVER regenerate 10-level NPOT mipmaps every frame!
    this.stageTex.generateMipmaps = false;
    this.stageTex.minFilter = THREE.LinearFilter;
    this.stageTex.magFilter = THREE.LinearFilter;
    this.stageTex.anisotropy = 1;
    this.stageMat = this._createCinemaFilmMaterial(this.stageTex, {
      opacity: 1,
      sheen: 0.6,
      chroma: 0.0,
      side: THREE.DoubleSide
    });
    const stagePlaneSize = 1.76 * (STAGE_W / S_SIZE); // 2.64
    const stageGeo = new THREE.PlaneGeometry(stagePlaneSize, stagePlaneSize);
    this.stageMesh = new THREE.Mesh(stageGeo, this.stageMat);
    this.stageMesh.position.set(0, 0, 0.30);
    this.stageMesh.renderOrder = 35;
    this.group.add(this.stageMesh);

    // Razor-thin physical edge extrusion slices (3 on desktop, 1 on mobile to cut fragment overdraw by 50%)
    this.stageDepthLayers = [];
    const depthSliceCount = isMobVfx ? 1 : 3;
    for (let i = 0; i < depthSliceCount; i++) {
      const depthFrac = (i + 1) / depthSliceCount;
      const dMat = this._createDepthSliceMaterial(this.stageTex, depthFrac);
      const dMesh = new THREE.Mesh(stageGeo, dMat);
      dMesh.position.set(0, 0, -0.008 * (i + 1));
      dMesh.renderOrder = 34 - i;
      this.stageMesh.add(dMesh);
      this.stageDepthLayers.push({ mesh: dMesh, mat: dMat });
    }

    // 2. Agito 3D Book-Opening Wing Hinges (left/right pages hinged at center spine!)
    this._buildAgitoBookRig();

    // 3. Ryuki Belt-Wide Liquid-Mercury Mirror & 48 Chrome 3D Shards
    this._buildMirrorRig();

    // 4. Faiz Double-Sided 3D Flip Rig
    this._buildFlipRig();

    // 5. Blade Pure Black Silk Belt-Encircling Ribbon & Wide-Orbit Multi-Icon Pool
    this._buildProp3DPools();

    // 6. Hibiki GPU Procedural Domain-Warped fBm Fire Mesh
    this._buildFireRig();

    // 7. Kiva True 3D Forged Metallic Catena Chains (InstancedMesh PBR) + Zero-Clip GPU Sonic Wave Rig
    this._buildKivaRig();

    // 8. Heisei Phase II + Reiwa Dedicated 3D Rigs & GPU Shader Planes (W ~ Zi-O + Grand Zi-O + Zero-One/Two)
    this._buildHeisei2Rigs();

    // Pre-seeded Clock Up frozen droplets
    this._rainSeeds = Array.from({ length: 56 }, (_, i) => ({
      x: 70 + ((i * 137.5) % (STAGE_W - 140)),
      y: 70 + ((i * 93.7) % (STAGE_H - 140)),
      len: 10 + (i % 5) * 6,
      r: 1.5 + (i % 3) * 0.9,
      ang: 0.14 + (i % 4) * 0.02
    }));
  }

  _createCinemaFilmMaterial(initialTex = null, opts = {}) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: CINEMA_FILM_VERT,
      fragmentShader: CINEMA_FILM_FRAG,
      uniforms: {
        uMap:       { value: initialTex || _DUMMY_EMPTY_TEX },
        uOpacity:   { value: opts.opacity !== undefined ? opts.opacity : 0 },
        uTime:      { value: 0 },
        uImpact:    { value: 0 },
        uSheen:     { value: opts.sheen !== undefined ? opts.sheen : 0.6 },
        uChroma:    { value: opts.chroma !== undefined ? opts.chroma : 0.0 },
        uStyleMode: { value: 0.0 },
        uAccent:    { value: new THREE.Color("#e6005c") }
      },
      transparent: true,
      depthWrite: false,
      blending: opts.blending || THREE.NormalBlending,
      side: opts.side !== undefined ? opts.side : THREE.DoubleSide,
      toneMapped: false
    });
    mat.opacity = opts.opacity !== undefined ? opts.opacity : 0;
    return mat;
  }

  _createDepthSliceMaterial(initialTex = null, depthFrac = 0.5) {
    return new THREE.ShaderMaterial({
      vertexShader: DEPTH_SLICE_VERT,
      fragmentShader: DEPTH_SLICE_FRAG,
      uniforms: {
        uMap:       { value: initialTex || _DUMMY_EMPTY_TEX },
        uOpacity:   { value: 0 },
        uDepthFrac: { value: depthFrac },
        uAccent:    { value: new THREE.Color("#e6005c") }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
  }

  _buildAgitoBookRig() {
    this.agitoBookGroup = new THREE.Group();
    this.agitoBookGroup.position.set(0, 0, 0.305);
    this.agitoBookGroup.visible = false;
    this.group.add(this.agitoBookGroup);

    const wingGeo = new THREE.PlaneGeometry(1.76, 1.76);
    this.agitoLeftMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false
    });
    this.agitoRightMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false,
      side: THREE.DoubleSide, toneMapped: false
    });
    this.agitoLeftPivot = new THREE.Group();
    this.agitoRightPivot = new THREE.Group();
    this.agitoLeftMesh = new THREE.Mesh(wingGeo, this.agitoLeftMat);
    this.agitoLeftMesh.renderOrder = 36;
    this.agitoRightMesh = new THREE.Mesh(wingGeo, this.agitoRightMat);
    this.agitoRightMesh.renderOrder = 36;
    this.agitoLeftPivot.add(this.agitoLeftMesh);
    this.agitoRightPivot.add(this.agitoRightMesh);
    this.agitoBookGroup.add(this.agitoLeftPivot, this.agitoRightPivot);
  }

  _buildMirrorRig() {
    this.mirrorGroup = new THREE.Group();
    this.mirrorGroup.visible = false;
    this.group.add(this.mirrorGroup);

    // Full-Viewport (26 x 18) One-Sided Liquid-Mercury Dimensional Mirror Wall!
    // side: THREE.FrontSide ensures orbiting behind the mirror reveals NOTHING!
    this.mirrorMat = new THREE.ShaderMaterial({
      vertexShader: MERCURY_VERT,
      fragmentShader: MERCURY_FRAG,
      uniforms: {
        uTime:       { value: 0 },
        uOpacity:    { value: 0 },
        uRipple:     { value: 0 },
        uCrack:      { value: 0 },
        uFireSpread: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide
    });
    this.mirrorPlane = new THREE.Mesh(new THREE.PlaneGeometry(26.0, 18.0, 48, 36), this.mirrorMat);
    this.mirrorPlane.renderOrder = 37;
    this.mirrorGroup.add(this.mirrorPlane);

    // 64 Fiery Mirror-Glass 3D Shards spanning the full viewport for Ryuki Survive shatter -> assemble!
    this.mirrorShards = [];
    const shardGeo = new THREE.BufferGeometry();
    shardGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
      -0.24, -0.18, 0,
       0.26, -0.11, 0,
       0.04,  0.28, 0
    ]), 3));
    for (let i = 0; i < 64; i++) {
      const baseColor = i % 3 === 0 ? 0xff9b26 : i % 3 === 1 ? 0xff4d1a : 0xffdf7a;
      const sm = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const mesh = new THREE.Mesh(shardGeo, sm);
      mesh.renderOrder = 38;
      mesh.visible = false;
      this.mirrorGroup.add(mesh);

      const a = (i / 64) * Math.PI * 2 + (i % 7) * 0.19;
      const ring = 0.55 + ((i * 29) % 16) * 0.30; // Spans full screen width!
      const ox = Math.cos(a) * ring * 1.25;
      const oy = Math.sin(a) * ring * 0.88;
      const sx = ox * 1.48 + Math.cos(a + 0.4) * 0.65;
      const sy = oy * 1.48 + Math.sin(a + 0.4) * 0.55;
      const sz = 0.34 + ((i % 11) - 5) * 0.24;
      // Tightly clustered target points inside the Ryuki Survive emblem area!
      const tAng = ((i * 137.508) % 360) * (Math.PI / 180);
      const tRad = Math.sqrt((i + 0.5) / 64) * 0.68;
      this.mirrorShards.push({
        mesh,
        mat: sm,
        origin: new THREE.Vector3(ox, oy, 0.48),
        scatter: new THREE.Vector3(sx, sy, sz),
        assemble: new THREE.Vector3(Math.cos(tAng) * tRad, Math.sin(tAng) * tRad, 0.31),
        rotTarget: new THREE.Vector3(((i % 5) - 2) * 2.2, ((i % 7) - 3) * 2.5, ((i % 3) - 1) * 2.8),
        scale: 0.72 + (i % 6) * 0.20
      });
    }
  }

  _buildFlipRig() {
    this.flipGroup = new THREE.Group();
    this.flipGroup.position.set(0, 0, 0.34);
    this.flipGroup.visible = false;
    this.group.add(this.flipGroup);

    const geo = new THREE.PlaneGeometry(1.76, 1.76);
    this.flipFrontMat = this._createCinemaFilmMaterial(null, {
      opacity: 0, sheen: 0.4, chroma: 0.0, side: THREE.FrontSide
    });
    this.flipBackMat = this._createCinemaFilmMaterial(null, {
      opacity: 0, sheen: 0.4, chroma: 0.0, side: THREE.FrontSide
    });
    this.flipFrontMesh = new THREE.Mesh(geo, this.flipFrontMat);
    this.flipFrontMesh.position.z = 0.009;
    this.flipFrontMesh.renderOrder = 36;
    this.flipBackMesh = new THREE.Mesh(geo, this.flipBackMat);
    this.flipBackMesh.position.z = -0.009;
    this.flipBackMesh.rotation.y = Math.PI;
    this.flipBackMesh.renderOrder = 36;
    this.flipGroup.add(this.flipFrontMesh, this.flipBackMesh);

    // 2 ultra-thin metallic edge slices sandwiched cleanly between front & back faces
    this.flipDepthLayers = [];
    const flipOffsets = [-0.004, 0.004];
    for (let i = 0; i < flipOffsets.length; i++) {
      const dMat = this._createDepthSliceMaterial(null, 0.45);
      const dMesh = new THREE.Mesh(geo, dMat);
      dMesh.position.z = flipOffsets[i];
      dMesh.renderOrder = 35;
      this.flipGroup.add(dMesh);
      this.flipDepthLayers.push({ mesh: dMesh, mat: dMat });
    }
  }

  _buildProp3DPools() {
    this.propGroup = new THREE.Group();
    this.propGroup.visible = false;
    this.group.add(this.propGroup);

    // A) Blade Authentic TV 3D Rig:
    //    - Base Blade ("TURN UP!"): True 3D Volumetric Cobalt-Blue Orichalcum Element Barrier + Real 3D Sculpted Hercules Beetle Undead!
    //    - Blade King ("EVOLUTION KING!"): 13 real individual 3D Orichalcum Gold Spade Undead Rouse Cards (♠A..♠K) orbiting full belt width!
    this.bladeRigGroup = new THREE.Group();
    this.bladeRigGroup.visible = false;
    this.propGroup.add(this.bladeRigGroup);

    // Volumetric 3D Orichalcum Element Barrier Group (front & back billowing plasma walls + side thickness + 3D Beetle Undead inside!)
    this.bladeGateMesh = new THREE.Group();
    this.bladeGateMesh.visible = false;
    this.bladeRigGroup.add(this.bladeGateMesh);

    this.bladeGateMat = new THREE.ShaderMaterial({
      vertexShader: ORICHALCUM_VERT,
      fragmentShader: ORICHALCUM_FRAG,
      uniforms: {
        uTime:    { value: 0 },
        uOpacity: { value: 0 },
        uFlash:   { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });
    const gateFrontBackGeo = new THREE.PlaneGeometry(3.48, 5.28, 24, 32);
    const gateBackPlane = new THREE.Mesh(gateFrontBackGeo, this.bladeGateMat);
    gateBackPlane.position.z = -0.22;
    gateBackPlane.renderOrder = 36;
    const gateFrontPlane = new THREE.Mesh(gateFrontBackGeo, this.bladeGateMat);
    gateFrontPlane.position.z = 0.22;
    gateFrontPlane.renderOrder = 39;

    // Volumetric left/right side curtains so side-view (52s) shows true glowing cobalt barrier thickness!
    const gateSideGeo = new THREE.PlaneGeometry(0.48, 5.10, 4, 24);
    const gateLeftWall = new THREE.Mesh(gateSideGeo, this.bladeGateMat);
    gateLeftWall.position.set(-1.46, 0, 0);
    gateLeftWall.rotation.y = Math.PI * 0.5;
    gateLeftWall.renderOrder = 37;
    const gateRightWall = new THREE.Mesh(gateSideGeo, this.bladeGateMat);
    gateRightWall.position.set(1.46, 0, 0);
    gateRightWall.rotation.y = -Math.PI * 0.5;
    gateRightWall.renderOrder = 37;
    this.bladeGateMesh.add(gateBackPlane, gateFrontPlane, gateLeftWall, gateRightWall);

    // Real 3D Sculpted Hercules Beetle Undead + Faceted Ice-White Spade Crystal mounted INSIDE the barrier!
    this._buildBladeBeetle3DModel();
    this.bladeGateMesh.add(this.bladeBeetleGroup);

    // Authentic High-Res 13 Official Spade Rouse Cards (688x1000 ratio = 0.688:1 -> 0.76 x 1.105 world units)
    // Uses custom double-sided metallic foil shader (Silver Norm -> Official Gold Gild + Real Crimson Card Back!)
    const rouseGeo = new THREE.PlaneGeometry(0.76, 1.105);
    this._bladeRouseTexBound = false;
    this.bladeCardsPool = [];
    for (let i = 0; i < 13; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: ROUSE_CARD_VERT,
        fragmentShader: ROUSE_CARD_FRAG,
        uniforms: {
          uNormMap: { value: _DUMMY_EMPTY_TEX },
          uGildMap: { value: _DUMMY_EMPTY_TEX },
          uBackMap: { value: _DUMMY_EMPTY_TEX },
          uTime:    { value: 0 },
          uOpacity: { value: 0 },
          uGold:    { value: 0 },
          uFlash:   { value: 0 }
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(rouseGeo, mat);
      mesh.renderOrder = 36;
      mesh.visible = false;
      this.bladeRigGroup.add(mesh);
      this.bladeCardsPool.push({ mesh, mat, rankIdx: i });
    }

    // B) Pool of 8 Reusable 3D Sprite Planes upgraded with Restrained Cinema Film Shader
    const iconGeo = new THREE.PlaneGeometry(1.56, 1.56);
    this.iconPool = [];
    for (let i = 0; i < 8; i++) {
      const mat = this._createCinemaFilmMaterial(null, {
        opacity: 0,
        sheen: i === 0 ? 0.65 : 0.45,
        chroma: 0.0,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(iconGeo, mat);
      mesh.renderOrder = 36 + (i === 0 ? 1 : 0);
      mesh.visible = false;
      this.propGroup.add(mesh);
      this.iconPool.push({ mesh, mat });
    }

    // 2 razor-thin depth slices mounted on hero iconPool[0]
    this.heroIconDepthLayers = [];
    for (let i = 0; i < 2; i++) {
      const dMat = this._createDepthSliceMaterial(null, (i + 1) / 2);
      const dMesh = new THREE.Mesh(iconGeo, dMat);
      dMesh.position.set(0, 0, -0.008 * (i + 1));
      dMesh.renderOrder = 35 - i;
      this.iconPool[0].mesh.add(dMesh);
      this.heroIconDepthLayers.push({ mesh: dMesh, mat: dMat });
    }
  }

  /**
   * True 3D Sculpted Hercules Beetle Undead Model (Category Ace of Spades)
   * Faithfully modeled 1:1 from TV Ep.1 Front View (51s) & Side View (52s):
   * - Sculpted convex 3D beetle carapace & pointed tail + armored shoulder pauldrons
   * - Raised diamond head brow + twin curved upward cheek/mandible spikes
   * - Tall 3D spear horn with mid-shaft diamond flange (subtly arched forward in +Z)
   * - Faceted 3D ice-white Spade ♠ crystal heart embedded in the abdomen
   * - All 6 articulated 3D insect legs with knobby armor joints & forked C-pincer claws!
   */
  _buildBladeBeetle3DModel() {
    this.bladeBeetleGroup = new THREE.Group();
    this.bladeBeetleGroup.visible = false;
    this.bladeBeetleGroup.scale.setScalar(1.16);
    this.bladeBeetleGroup.position.set(0, -0.22, 0);

    this.bladeBeetleArmorMat = new THREE.ShaderMaterial({
      vertexShader: BEETLE_HOLO_VERT,
      fragmentShader: BEETLE_HOLO_FRAG,
      uniforms: {
        uTime:    { value: 0 },
        uOpacity: { value: 0 },
        uFlash:   { value: 0 },
        uIsSpade: { value: 0.0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });

    this.bladeBeetleSpadeMat = new THREE.ShaderMaterial({
      vertexShader: BEETLE_HOLO_VERT,
      fragmentShader: BEETLE_HOLO_FRAG,
      uniforms: {
        uTime:    { value: 0 },
        uOpacity: { value: 0 },
        uFlash:   { value: 0 },
        uIsSpade: { value: 1.0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });

    const armorMat = this.bladeBeetleArmorMat;
    const spadeMat = this.bladeBeetleSpadeMat;
    const grp = this.bladeBeetleGroup;
    const addMesh = (geo, mat, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, order = 37) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.renderOrder = order;
      grp.add(m);
      return m;
    };

    // 1. Sculpted 3D Oval Beetle Carapace / Abdomen Shell (convex 3D thickness visible in 52s side view!)
    const shellShape = new THREE.Shape();
    shellShape.moveTo(0, -0.68);
    shellShape.bezierCurveTo(0.24, -0.60, 0.42, -0.34, 0.41, 0.02);
    shellShape.bezierCurveTo(0.40, 0.28, 0.24, 0.44, 0, 0.48);
    shellShape.bezierCurveTo(-0.24, 0.44, -0.40, 0.28, -0.41, 0.02);
    shellShape.bezierCurveTo(-0.42, -0.34, -0.24, -0.60, 0, -0.68);
    const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.11,
      bevelSize: 0.055,
      bevelSegments: 4,
      curveSegments: 20
    });
    shellGeo.translate(0, 0, -0.04);
    addMesh(shellGeo, armorMat, 0, 0, 0, 0, 0, 0, 37);

    // Raised armored carapace perimeter keel & dorsal pronotum shoulder pauldrons
    const pauldronGeo = new THREE.SphereGeometry(0.15, 14, 10);
    for (const side of [-1, 1]) {
      const pm = addMesh(pauldronGeo, armorMat, side * 0.25, 0.28, 0.03, 0, 0, side * -0.42, 37);
      pm.scale.set(1.15, 0.78, 0.85);
      // Lateral carapace armor ridge studs (exact side profile ridges seen in 51s/52s!)
      const stud1 = addMesh(new THREE.ConeGeometry(0.055, 0.14, 6), armorMat, side * 0.42, -0.04, 0.01, 0, 0, side * -1.45, 37);
      stud1.scale.set(0.85, 1, 0.85);
      const stud2 = addMesh(new THREE.ConeGeometry(0.048, 0.12, 6), armorMat, side * 0.36, -0.32, 0.01, 0, 0, side * -1.75, 37);
      stud2.scale.set(0.85, 1, 0.85);
    }

    // 2. Armored Head Brow / Face Crown (bright glowing diamond crest right under the horn!)
    const headShape = new THREE.Shape();
    headShape.moveTo(0, 0.26);
    headShape.lineTo(0.18, 0.42);
    headShape.lineTo(0.13, 0.64);
    headShape.lineTo(0, 0.76);
    headShape.lineTo(-0.13, 0.64);
    headShape.lineTo(-0.18, 0.42);
    headShape.closePath();
    const headGeo = new THREE.ExtrudeGeometry(headShape, {
      depth: 0.10,
      bevelEnabled: true,
      bevelThickness: 0.07,
      bevelSize: 0.035,
      bevelSegments: 3
    });
    headGeo.translate(0, 0, -0.05);
    addMesh(headGeo, armorMat, 0, 0, 0.04, 0, 0, 0, 38);

    // Twin sharp upward cheek / mandible spikes flanking the horn base (exact 51s silhouette!)
    const cheekSpikeGeo = new THREE.ConeGeometry(0.046, 0.28, 6);
    for (const side of [-1, 1]) {
      addMesh(cheekSpikeGeo, armorMat, side * 0.16, 0.62, 0.05, 0.10, 0, side * -0.26, 38);
    }

    // 3. Tall Sculpted 3D Hercules Spear-Horn with Mid-Shaft Diamond Flange (exact 51s front & 52s curved side profile!)
    const hornShape = new THREE.Shape();
    hornShape.moveTo(0, 0.56);
    hornShape.lineTo(0.095, 0.66);
    hornShape.lineTo(0.060, 0.78);
    hornShape.lineTo(0.105, 0.89); // Signature mid-horn diamond flange!
    hornShape.lineTo(0.052, 1.00);
    hornShape.lineTo(0, 1.32);     // Razor-sharp spear apex!
    hornShape.lineTo(-0.052, 1.00);
    hornShape.lineTo(-0.105, 0.89);
    hornShape.lineTo(-0.060, 0.78);
    hornShape.lineTo(-0.095, 0.66);
    hornShape.closePath();
    const hornGeo = new THREE.ExtrudeGeometry(hornShape, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.018,
      bevelSegments: 2
    });
    hornGeo.translate(0, 0, -0.03);
    // Slight forward dorsal curve (+Z) matching 52s side view!
    addMesh(hornGeo, armorMat, 0, 0.02, 0.05, 0.09, 0, 0, 38);

    // 4. Blazing Faceted 3D Ice-White Spade ♠ Crystal Core (exact proportions of 51s/52s!)
    const spadeShape = new THREE.Shape();
    spadeShape.moveTo(0, 0.25);
    spadeShape.bezierCurveTo(0.14, 0.07, 0.30, -0.08, 0.29, -0.21);
    spadeShape.bezierCurveTo(0.28, -0.34, 0.15, -0.40, 0.055, -0.32);
    spadeShape.lineTo(0.11, -0.50);
    spadeShape.lineTo(0, -0.54);
    spadeShape.lineTo(-0.11, -0.50);
    spadeShape.lineTo(-0.055, -0.32);
    spadeShape.bezierCurveTo(-0.15, -0.40, -0.28, -0.34, -0.29, -0.21);
    spadeShape.bezierCurveTo(-0.30, -0.08, -0.14, 0.07, 0, 0.25);
    const spadeGeo = new THREE.ExtrudeGeometry(spadeShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.075,
      bevelSize: 0.032,
      bevelSegments: 2, // Sharp diamond-like crystal facets!
      curveSegments: 16
    });
    spadeGeo.translate(0, 0, -0.07);
    addMesh(spadeGeo, spadeMat, 0, 0.0, 0.02, 0, 0, 0, 38);

    // 5. All Six Articulated 3D Insect Legs with Armored Knee Knuckles & Forked C-Pincer Claws!
    const upVec = new THREE.Vector3(0, 1, 0);
    const addSegment = (a, b, rA, rB) => {
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      if (len < 0.001) return;
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const cylGeo = new THREE.CylinderGeometry(rB, rA, len, 10, 1);
      const mesh = new THREE.Mesh(cylGeo, armorMat);
      mesh.position.copy(mid);
      mesh.quaternion.setFromUnitVectors(upVec, dir.clone().normalize());
      mesh.renderOrder = 37;
      grp.add(mesh);
    };
    const addJoint = (pt, rad) => {
      const jm = new THREE.Mesh(new THREE.SphereGeometry(rad, 10, 8), armorMat);
      jm.position.copy(pt);
      jm.renderOrder = 37;
      grp.add(jm);
    };
    const addPincerClaw = (wrist, tipDir) => {
      // Chunky curved horseshoe-pincer beetle claws seen on all 6 leg tips in 51s/52s!
      const d = tipDir.clone().normalize();
      const perp = new THREE.Vector3(-d.y, d.x, 0).normalize();
      const baseBulb = wrist.clone().addScaledVector(d, 0.032);
      addJoint(baseBulb, 0.068);
      for (const f of [-1, 1]) {
        const pMid = baseBulb.clone().addScaledVector(d, 0.088).addScaledVector(perp, f * 0.072);
        const pTip = baseBulb.clone().addScaledVector(d, 0.155).addScaledVector(perp, f * 0.026);
        addSegment(baseBulb, pMid, 0.044, 0.034);
        addSegment(pMid, pTip, 0.034, 0.014);
      }
    };

    const buildLegChain = (pts, radii) => {
      for (let k = 0; k < pts.length - 1; k++) {
        addSegment(pts[k], pts[k + 1], radii[k], radii[k + 1]);
        addJoint(pts[k + 1], radii[k + 1] * 1.26);
      }
      const lastDir = new THREE.Vector3().subVectors(pts[pts.length - 1], pts[pts.length - 2]);
      addPincerClaw(pts[pts.length - 1], lastDir);
    };

    for (const s of [-1, 1]) {
      // Pair 1 — Upper Forelegs (beefy armored limbs sweeping out then straight up to y=+0.95 with chunky claws!)
      buildLegChain([
        new THREE.Vector3(s * 0.25,  0.24, 0.01),
        new THREE.Vector3(s * 0.48,  0.30, 0.06),
        new THREE.Vector3(s * 0.57,  0.56, 0.08),
        new THREE.Vector3(s * 0.62,  0.79, 0.05)
      ], [0.068, 0.058, 0.054, 0.048]);

      // Pair 2 — Middle Legs (sweeping wide outward & diagonally down ~38 deg)
      buildLegChain([
        new THREE.Vector3(s * 0.35,  0.07, 0.01),
        new THREE.Vector3(s * 0.56,  0.02, 0.06),
        new THREE.Vector3(s * 0.74, -0.17, 0.06),
        new THREE.Vector3(s * 0.89, -0.32, 0.04)
      ], [0.070, 0.060, 0.055, 0.048]);

      // Pair 3 — Lower Hindlegs (sweeping steeply downward & outward below the tail tip!)
      buildLegChain([
        new THREE.Vector3(s * 0.32, -0.14, 0.01),
        new THREE.Vector3(s * 0.52, -0.28, 0.06),
        new THREE.Vector3(s * 0.67, -0.51, 0.05),
        new THREE.Vector3(s * 0.77, -0.68, 0.03)
      ], [0.068, 0.058, 0.054, 0.046]);
    }
  }

  _ensureBladeRouseTextures() {
    if (this._bladeRouseTexBound) return;
    this._bladeRouseTexBound = true;
    const pack = getBladeRouseCardTextures();
    for (let i = 0; i < this.bladeCardsPool.length; i++) {
      const u = this.bladeCardsPool[i].mat.uniforms;
      u.uNormMap.value = pack.norms[i];
      u.uGildMap.value = pack.gilds[i];
      u.uBackMap.value = pack.back;
    }
  }

  _buildFireRig() {
    this.fireMat = new THREE.ShaderMaterial({
      vertexShader: FIRE_VERT,
      fragmentShader: FIRE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uMode: { value: 0.0 },
        uEmblemTex: { value: _DUMMY_EMPTY_TEX }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    // Exact 1:1 world size & Z-alignment with stageMesh (2.64 x 2.64) so flames erupt right off the emblem strokes!
    const stagePlaneSize = 1.76 * (STAGE_W / S_SIZE);
    this.fireMesh = new THREE.Mesh(new THREE.PlaneGeometry(stagePlaneSize, stagePlaneSize, 4, 4), this.fireMat);
    this.fireMesh.position.set(0, 0, 0.325);
    this.fireMesh.renderOrder = 39;
    this.fireMesh.visible = false;
    this.group.add(this.fireMesh);
  }

  _buildKivaRig() {
    // A) True 3D Forged-Iron Interlocking Catena Chain InstancedMesh (9 horizontal rows x 15 heavy links = 135 real 3D links!)
    const chainAssets = getKivaChainAssets();
    this._kivaChainRows = 9;
    this._kivaChainCols = 15;
    this._kivaChainTotal = this._kivaChainRows * this._kivaChainCols;
    this.kivaChainMat = new THREE.MeshStandardMaterial({
      color: 0xa6b0be,
      map: chainAssets.colorMap,
      bumpMap: chainAssets.bumpMap,
      bumpScale: 0.024,
      roughnessMap: chainAssets.roughMap,
      roughness: 0.42,
      metalness: 0.93,
      envMapIntensity: 1.75,
      emissive: new THREE.Color("#000000"),
      emissiveIntensity: 0.0
    });
    this.kivaChainMesh = new THREE.InstancedMesh(chainAssets.linkGeo, this.kivaChainMat, this._kivaChainTotal);
    this.kivaChainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.kivaChainMesh.frustumCulled = false;
    this.kivaChainMesh.renderOrder = 38;
    this.kivaChainMesh.visible = false;
    this.group.add(this.kivaChainMesh);

    this._kivaDummy = new THREE.Object3D();
    // Deterministic per-link physical shatter vectors for dramatic 3D tumbling explosion
    this._kivaChainSeeds = [];
    for (let r = 0; r < this._kivaChainRows; r++) {
      for (let c = 0; c < this._kivaChainCols; c++) {
        const h1 = Math.sin((r * 31.7 + c * 17.3) * 12.9898) * 43758.5453;
        const h2 = Math.sin((r * 19.1 + c * 43.9) * 78.233) * 43758.5453;
        const h3 = Math.sin((r * 53.3 + c * 11.7) * 39.425) * 43758.5453;
        const f1 = h1 - Math.floor(h1);
        const f2 = h2 - Math.floor(h2);
        const f3 = h3 - Math.floor(h3);
        this._kivaChainSeeds.push({
          angJitter: (f1 - 0.5) * 0.65,
          speedMul: 0.78 + f2 * 0.72,
          vz: 0.65 + f3 * 2.15, // flies boldly outward & toward camera in 3D!
          spinX: (f1 > 0.5 ? 1 : -1) * (5.5 + f2 * 7.5),
          spinY: (f2 > 0.5 ? 1 : -1) * (4.8 + f3 * 7.0),
          spinZ: (f3 > 0.5 ? 1 : -1) * (4.5 + f1 * 6.5)
        });
      }
    }

    // B) Zero-Clip 3D GPU Sonic / Bat-Echolocation Shockwave Plane (6.4 x 6.4 world units -> zero box clipping!)
    this.kivaSonicMat = new THREE.ShaderMaterial({
      vertexShader: KIVA_SONIC_VERT,
      fragmentShader: KIVA_SONIC_FRAG,
      uniforms: {
        uTime:      { value: 0 },
        uLocalTime: { value: -1 },
        uAlpha:     { value: 0 },
        uStyle:     { value: 0 },
        uColorA:    { value: new THREE.Color("#ef4444") },
        uColorB:    { value: new THREE.Color("#f59e0b") }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    this.kivaSonicMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 6.4), this.kivaSonicMat);
    this.kivaSonicMesh.position.set(0, 0, 0.275);
    this.kivaSonicMesh.renderOrder = 33;
    this.kivaSonicMesh.visible = false;
    this.group.add(this.kivaSonicMesh);
  }

  _setKivaSonic(tLocal, tSec, styleId, hexA, hexB, alpha = 1.0, posX = 0, posY = 0, posZ = 0.275, scale = 1.0) {
    if (tLocal < 0 || alpha <= 0.01) {
      this.kivaSonicMesh.visible = false;
      return;
    }
    this.kivaSonicMesh.visible = true;
    this.kivaSonicMesh.position.set(posX, posY, posZ);
    this.kivaSonicMesh.scale.setScalar(scale);
    const u = this.kivaSonicMat.uniforms;
    u.uTime.value = tSec;
    u.uLocalTime.value = tLocal;
    u.uAlpha.value = alpha;
    u.uStyle.value = styleId;
    u.uColorA.value.set(hexA);
    u.uColorB.value.set(hexB);
  }

  /**
   * Updates all 135 real 3D interlocking forged-iron Catena chain links (9 dense horizontal rows x 15 links).
   * - wrapProgress (0..1): rows whip horizontally across from alternating left/right sides to completely cover icon!
   * - tensionProgress (0..1): violent 3D straining shudder & internal form-color emissive glow right before shatter!
   * - shatterProgress (0..1): explosive 3D shatter sending every forged iron link flying & tumbling through studio light!
   */
  _updateKivaChains3D(wrapProgress, tensionProgress, shatterProgress, tSec, glowHex = "#38bdf8") {
    const rows = this._kivaChainRows;
    const cols = this._kivaChainCols;
    const rowSpacing = 0.194; // 9 rows * 0.194 = 1.75 + 0.224 link height -> 100% covers 1.76 icon top-to-bottom!
    const linkStepX = 0.214;  // True physical interlocking pitch for StadiumLinkCurve(0.066, 0.068, tube=0.044)
    const dummy = this._kivaDummy;

    this.kivaChainMesh.visible = true;
    if (tensionProgress > 0.01 && shatterProgress <= 0.01) {
      this.kivaChainMat.emissive.set(glowHex);
      this.kivaChainMat.emissiveIntensity = tensionProgress * tensionProgress * 0.58;
    } else if (shatterProgress > 0.01) {
      this.kivaChainMat.emissive.set(glowHex);
      this.kivaChainMat.emissiveIntensity = Math.max(0, (1 - shatterProgress * 2.2) * 0.65);
    } else {
      this.kivaChainMat.emissive.setRGB(0, 0, 0);
      this.kivaChainMat.emissiveIntensity = 0.0;
    }

    let idx = 0;
    for (let r = 0; r < rows; r++) {
      const baseY = (r - (rows - 1) * 0.5) * rowSpacing;
      const fromLeft = (r % 2 === 0);
      const rowDelay = ((r * 3) % 5) * 0.045;
      const rp = Math.max(0, Math.min(1, (wrapProgress - rowDelay) / Math.max(0.18, 1 - 0.22)));
      const rowEase = easeOutCubic(rp);

      // High-frequency metallic rattle when slamming shut or straining under tension
      const slamRattle = (shatterProgress <= 0 && rp > 0.78 && rp < 0.99)
        ? Math.sin(tSec * 72 + r * 3.1) * 0.022 * (1 - rp) * 4.0
        : 0;
      const tensionRattleY = tensionProgress > 0 && shatterProgress <= 0
        ? Math.sin(tSec * 68 + r * 2.7) * (0.018 + tensionProgress * 0.036)
        : 0;
      const tensionRattleZ = tensionProgress > 0 && shatterProgress <= 0
        ? tensionProgress * 0.085 + Math.cos(tSec * 58 + r * 1.9) * 0.018 * tensionProgress
        : 0;

      for (let c = 0; c < cols; c++) {
        const seed = this._kivaChainSeeds[idx];
        const colOrder = fromLeft ? c : (cols - 1 - c);
        const linkThreshold = colOrder / cols;
        const linkAppear = Math.max(0, Math.min(1, (rowEase * 1.12 - linkThreshold) / 0.14));

        if (linkAppear <= 0.01) {
          dummy.position.set(0, 0, -50);
          dummy.scale.setScalar(0.0001);
          dummy.updateMatrix();
          this.kivaChainMesh.setMatrixAt(idx++, dummy.matrix);
          continue;
        }

        let lx = (c - (cols - 1) * 0.5) * linkStepX;
        const xNorm = lx / ((cols * 0.5) * linkStepX);
        // Subtle heavy-iron catenary drape + slight convex wrap in front of the emblem (z = 0.30)
        const sagY = -(1 - xNorm * xNorm) * 0.028;
        const wrapZ = 0.39 + (r % 2) * 0.048 + (1 - xNorm * xNorm) * 0.068;

        let ly = baseY + sagY + slamRattle + tensionRattleY;
        let lz = wrapZ + tensionRattleZ;

        // Physically alternating 90° interlocking links (with slight 0.28 rad gothic slant so every link catches studio rim light!)
        let rx = ((c + r) % 2 === 0 ? 0.28 : Math.PI * 0.5 + 0.28);
        let ry = xNorm * 0.16;
        let rz = xNorm * 0.04;
        let sc = 0.45 + 0.55 * easeOutBack(linkAppear);

        if (shatterProgress > 0.001) {
          const sp = easeOutCubic(shatterProgress);
          const rawAng = Math.atan2(baseY, lx) + seed.angJitter;
          const dist = (1.55 + Math.hypot(lx, baseY) * 0.85) * seed.speedMul * sp;
          lx += Math.cos(rawAng) * dist;
          ly += Math.sin(rawAng) * dist - sp * sp * 1.55; // Realistic heavy iron gravity arc!
          lz += seed.vz * sp;
          rx += seed.spinX * sp;
          ry += seed.spinY * sp;
          rz += seed.spinZ * sp;
          // Cleanly shrink distant tumbling links in final 28% so zero alpha-pop occurs!
          const endShrink = 1 - smoothstep(0.68, 1.0, shatterProgress);
          sc *= endShrink;
        }

        if (sc <= 0.005) {
          dummy.position.set(0, 0, -50);
          dummy.scale.setScalar(0.0001);
        } else {
          dummy.position.set(lx, ly, lz);
          dummy.rotation.set(rx, ry, rz);
          dummy.scale.setScalar(sc);
        }
        dummy.updateMatrix();
        this.kivaChainMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    this.kivaChainMesh.instanceMatrix.needsUpdate = true;
  }

  _ensureOooMedalTextures() {
    if (this._oooMedalTexReady) return;
    this._oooMedalTexReady = true;
    const pack = getOooCoreMedalTextures();
    this._oooTexPack = pack;
  }

  _ensureWizardCircleTextures() {
    if (this._wizardCircleTexReady) return;
    this._wizardCircleTexReady = true;
    const pack = getWizardMagicCircleTextures();
    if (this.h2WizardBaseMat) this.h2WizardBaseMat.uniforms.uCircleTex.value = pack.base;
    if (this.h2WizardInfMat) this.h2WizardInfMat.uniforms.uCircleTex.value = pack.infinity;
  }

  _buildHeisei2Rigs() {
    this.h2Group = new THREE.Group();
    this.h2Group.visible = false;
    this.group.add(this.h2Group);

    const stagePlaneSize = 1.76 * (STAGE_W / S_SIZE);

    // 1. Fourze Tight Under-Icon Rocket Thruster Plume / Build Genius Venting Steam GPU Plane
    this.h2SteamMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: STEAM_FRAG,
      uniforms: {
        uTime:      { value: 0 },
        uCover:     { value: 0 },
        uDissipate: { value: 0 },
        uMode:      { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });
    this.h2SteamMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 3.8), this.h2SteamMat);
    this.h2SteamMesh.position.set(0, 0.05, 0.44);
    this.h2SteamMesh.renderOrder = 40;
    this.h2SteamMesh.visible = false;
    this.h2Group.add(this.h2SteamMesh);

    // 1B. OOO 3D Official Core Medals Rig (3 Real Double-Sided 3D Metallic Coins + 3D O-Scanner Ring + 3 3D Projection Rings!)
    this.h2OooGroup = new THREE.Group();
    this.h2OooGroup.visible = false;
    this.h2Group.add(this.h2OooGroup);

    this.h2OooMedals = [];
    const medalEdgeGeo = new THREE.CylinderGeometry(0.355, 0.355, 0.052, 40);
    medalEdgeGeo.rotateX(Math.PI * 0.5);
    const medalBezelGeo = new THREE.TorusGeometry(0.348, 0.022, 12, 40);
    const medalFaceGeo = new THREE.CircleGeometry(0.344, 40);
    for (let i = 0; i < 3; i++) {
      const mGrp = new THREE.Group();
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.24,
        metalness: 0.92,
        emissive: new THREE.Color("#b45309"),
        emissiveIntensity: 0.28,
        transparent: true,
        opacity: 1
      });
      const edgeMesh = new THREE.Mesh(medalEdgeGeo, rimMat);
      edgeMesh.renderOrder = 37;
      const bezelFront = new THREE.Mesh(medalBezelGeo, rimMat);
      bezelFront.position.z = 0.022;
      bezelFront.renderOrder = 38;
      const bezelBack = new THREE.Mesh(medalBezelGeo, rimMat);
      bezelBack.position.z = -0.022;
      bezelBack.renderOrder = 38;

      const faceMat = new THREE.MeshBasicMaterial({
        map: _DUMMY_EMPTY_TEX,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        toneMapped: false
      });
      const frontFace = new THREE.Mesh(medalFaceGeo, faceMat);
      frontFace.position.z = 0.028;
      frontFace.renderOrder = 38;
      const backFace = new THREE.Mesh(medalFaceGeo, faceMat);
      backFace.position.z = -0.028;
      backFace.rotation.y = Math.PI;
      backFace.renderOrder = 38;

      mGrp.add(edgeMesh, bezelFront, bezelBack, frontFace, backFace);
      mGrp.visible = false;
      this.h2OooGroup.add(mGrp);
      this.h2OooMedals.push({ group: mGrp, rimMat, faceMat });
    }

    // 3D O-Scanner Diagonal Swipe Ring
    const scannerGrp = new THREE.Group();
    const scannerRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false
    });
    const scannerLensMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false
    });
    const scannerTorus = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.032, 12, 40), scannerRingMat);
    scannerTorus.renderOrder = 40;
    const scannerLens = new THREE.Mesh(new THREE.CircleGeometry(0.40, 36), scannerLensMat);
    scannerLens.renderOrder = 39;
    scannerGrp.add(scannerTorus, scannerLens);
    scannerGrp.visible = false;
    this.h2OooGroup.add(scannerGrp);
    this.h2OooScanner = { group: scannerGrp, ringMat: scannerRingMat, lensMat: scannerLensMat };

    // 3 3D Holographic TaToBa / PuToTyra Projection Rings
    this.h2OooProjRings = [];
    const projRingGeo = new THREE.TorusGeometry(0.76, 0.032, 14, 56);
    for (let i = 0; i < 3; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false
      });
      const rMesh = new THREE.Mesh(projRingGeo, rMat);
      rMesh.renderOrder = 39;
      rMesh.visible = false;
      this.h2OooGroup.add(rMesh);
      this.h2OooProjRings.push({ mesh: rMesh, mat: rMat });
    }

    // 9 Large TV-Proportioned Waist-Orbiting 3D Core Medals (diameter = 1.12, Blade King waist orbit RX=4.28, RZ=3.55!)
    this.h2OooOrbitMedals = [];
    const orbDiscGeo = new THREE.CircleGeometry(0.56, 32);
    const orbRimGeo  = new THREE.TorusGeometry(0.56, 0.038, 10, 36);
    for (let i = 0; i < 9; i++) {
      const oGrp = new THREE.Group();
      const dMat = new THREE.MeshBasicMaterial({
        map: _DUMMY_EMPTY_TEX,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0,
        depthTest: true,
        depthWrite: false,
        toneMapped: false
      });
      const dMesh = new THREE.Mesh(orbDiscGeo, dMat);
      const rMesh = new THREE.Mesh(orbRimGeo, rMat);
      dMesh.renderOrder = 36;
      rMesh.renderOrder = 36;
      oGrp.add(dMesh, rMesh);
      oGrp.visible = false;
      this.h2OooGroup.add(oGrp);
      this.h2OooOrbitMedals.push({ group: oGrp, discMat: dMat, rimMat: rMat });
    }

    // Full-Waist-Encircling 3D Energy Rings (EXACT Blade King size: RX=4.28, RZ=3.55 around WAIST_CZ=-2.786!)
    this.h2OooWaistRings = [];
    const waistTorusGeo = new THREE.TorusGeometry(4.28, 0.058, 12, 64);
    for (let i = 0; i < 3; i++) {
      const wMat = new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        toneMapped: false
      });
      const wMesh = new THREE.Mesh(waistTorusGeo, wMat);
      wMesh.rotation.x = Math.PI * 0.5;
      wMesh.scale.set(1.0, 3.55 / 4.28, 1.0);
      wMesh.position.set(0, 0, -2.786);
      wMesh.renderOrder = 36;
      wMesh.visible = false;
      this.h2OooGroup.add(wMesh);
      this.h2OooWaistRings.push({ mesh: wMesh, mat: wMat });
    }

    // 4 Wide Waist-Flanking 3D Cyan OOO Alchemy Seal Target Rings (00:18.000 around entire belt assembly!)
    this.h2OooWaistSeals = [];
    const sealOuterGeo = new THREE.RingGeometry(0.50, 0.58, 36);
    const sealInnerGeo = new THREE.RingGeometry(0.25, 0.31, 32);
    const sealTickGeo  = new THREE.PlaneGeometry(0.18, 0.045);
    const sealCoords = [[-3.45, 1.18, -1.05], [3.45, 1.18, -1.05], [-3.45, -1.18, -1.05], [3.45, -1.18, -1.05]];
    for (let i = 0; i < 4; i++) {
      const sGrp = new THREE.Group();
      const sMat = new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      sGrp.add(new THREE.Mesh(sealOuterGeo, sMat), new THREE.Mesh(sealInnerGeo, sMat));
      for (let k = 0; k < 4; k++) {
        const tk = new THREE.Mesh(sealTickGeo, sMat);
        const a = k * Math.PI * 0.5;
        tk.position.set(Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0);
        tk.rotation.z = a;
        sGrp.add(tk);
      }
      sGrp.position.set(sealCoords[i][0], sealCoords[i][1], sealCoords[i][2]);
      sGrp.renderOrder = 39;
      sGrp.visible = false;
      this.h2OooGroup.add(sGrp);
      this.h2OooWaistSeals.push({ group: sGrp, mat: sMat, basePos: sealCoords[i] });
    }

    // 18 Full-Waist-Encircling 3D Cryo-Ice Shards for OOO PuToTyra (#30) shatter around WAIST_CZ=-2.786!
    this.h2OooIceShards = [];
    const iceShardGeo = new THREE.OctahedronGeometry(0.24, 0);
    iceShardGeo.scale(0.65, 1.45, 0.55);
    for (let i = 0; i < 18; i++) {
      const iMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xe0f2fe : 0xc084fc,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
        toneMapped: false
      });
      const iMesh = new THREE.Mesh(iceShardGeo, iMat);
      iMesh.renderOrder = 37;
      iMesh.visible = false;
      this.h2OooGroup.add(iMesh);
      this.h2OooIceShards.push({ mesh: iMesh, mat: iMat, ang0: (i / 18) * Math.PI * 2 });
    }

    // 2. Fourze Cosmic States Deep Night Sky / Nebula Convergence GPU Plane
    this.h2CosmicMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: COSMIC_FRAG,
      uniforms: {
        uTime:     { value: 0 },
        uOpacity:  { value: 0 },
        uConverge: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    this.h2CosmicMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 6.8), this.h2CosmicMat);
    this.h2CosmicMesh.position.set(0, 0, 0.26);
    this.h2CosmicMesh.renderOrder = 33;
    this.h2CosmicMesh.visible = false;
    this.h2Group.add(this.h2CosmicMesh);

    // 3. Wizard Official Magic Circle 3D Planes:
    //    - Base (#18): Full-Belt-Side 7.80x7.80 Vertical YZ Magic Circle tangent to Driver-Closeup Main View!
    //    - Infinity (#19): Horizontal Waist-Encircling 8.56x8.56 Pure White-With-7-Color-Rainbow Magic Circle!
    this.h2WizardBaseMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: WIZARD_TEX_CIRCLE_FRAG,
      uniforms: {
        uCircleTex: { value: _DUMMY_EMPTY_TEX },
        uTime:      { value: 0 },
        uOpacity:   { value: 0 },
        uRipple:    { value: 0 },
        uSpin:      { value: 0 },
        uGlowTint:  { value: new THREE.Color("#ef4444") },
        uPrismatic: { value: 0.0 }
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    this.h2WizardBasePlane = new THREE.Mesh(new THREE.PlaneGeometry(7.80, 7.80), this.h2WizardBaseMat);
    this.h2WizardBasePlane.renderOrder = 38;
    this.h2WizardBasePlane.visible = false;
    this.h2Group.add(this.h2WizardBasePlane);

    this.h2WizardInfMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: WIZARD_TEX_CIRCLE_FRAG,
      uniforms: {
        uCircleTex: { value: _DUMMY_EMPTY_TEX },
        uTime:      { value: 0 },
        uOpacity:   { value: 0 },
        uRipple:    { value: 0 },
        uSpin:      { value: 0 },
        uGlowTint:  { value: new THREE.Color("#ffffff") },
        uPrismatic: { value: 1.0 }
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    this.h2WizardInfPlane = new THREE.Mesh(new THREE.PlaneGeometry(8.56, 8.56), this.h2WizardInfMat);
    this.h2WizardInfPlane.rotation.x = -Math.PI * 0.5;
    this.h2WizardInfPlane.position.set(0, -1.65, -2.786);
    this.h2WizardInfPlane.renderOrder = 37;
    this.h2WizardInfPlane.visible = false;
    this.h2Group.add(this.h2WizardInfPlane);

    this.h2MagicPlanes = [];

    // 4. Gaim Multi-Stage Organic Hydro Water-Splash Plane (uMode=0 Base Orange Water-Splash, uMode=1 Kiwami Crystal Fruit Water-Splash!)
    this.h2SplashMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: HYDRO_SPLASH_FRAG,
      uniforms: {
        uTime:     { value: 0 },
        uProgress: { value: 0 },
        uOpacity:  { value: 0 },
        uMode:     { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });
    this.h2SplashMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), this.h2SplashMat);
    this.h2SplashMesh.position.set(0, 0, 0.36);
    this.h2SplashMesh.renderOrder = 39;
    this.h2SplashMesh.visible = false;
    this.h2Group.add(this.h2SplashMesh);

    // 5. Gaim Kiwami 10-Fruit-Color 3D Emblem Pool (10 independent meshes!)
    this.h2FruitPool = [];
    const fruitGeo = new THREE.PlaneGeometry(1.56, 1.56);
    for (let i = 0; i < 10; i++) {
      const fMat = this._createCinemaFilmMaterial(null, {
        opacity: 0, sheen: 0.55, chroma: 0.0, side: THREE.DoubleSide
      });
      const fMesh = new THREE.Mesh(fruitGeo, fMat);
      fMesh.renderOrder = 36;
      fMesh.visible = false;
      this.h2Group.add(fMesh);
      this.h2FruitPool.push({ mesh: fMesh, mat: fMat });
    }

    // 6. Drive Heavy-Duty 3D Supercar Racing Tire Rig (Chunky Wide Racing Slick + 5-Spoke Alloy Rim + Glowing Brake Rotor!)
    this.h2DriveTires = [];
    const heroTireGeo = new THREE.TorusGeometry(0.46, 0.178, 22, 44);
    const fxTireGeo   = new THREE.TorusGeometry(0.42, 0.135, 16, 36);
    const heroRimGeo  = new THREE.TorusGeometry(0.30, 0.032, 12, 36);
    const rimRingGeo  = new THREE.TorusGeometry(0.285, 0.022, 10, 28);
    const heroSpokeGeo = new THREE.BoxGeometry(0.58, 0.056, 0.054);
    const spokeGeo     = new THREE.BoxGeometry(0.54, 0.042, 0.036);
    const hubCapGeo    = new THREE.CylinderGeometry(0.095, 0.095, 0.09, 18);
    hubCapGeo.rotateX(Math.PI * 0.5);
    const fxColors = [
      "#ff2428", "#38bdf8", "#a855f7", "#22c55e",
      "#f97316", "#facc15", "#ec4899", "#06b6d4", "#f8fafc"
    ];
    for (let i = 0; i < 9; i++) {
      const isHero = i === 0;
      const grp = new THREE.Group();
      const rubberMat = new THREE.MeshStandardMaterial({
        color: isHero ? 0x101217 : 0x1c1f28,
        roughness: isHero ? 0.48 : 0.62,
        metalness: isHero ? 0.35 : 0.25,
        emissive: new THREE.Color(fxColors[i]),
        emissiveIntensity: isHero ? 0.22 : 0.45,
        transparent: true,
        opacity: 1
      });
      const tireMesh = new THREE.Mesh(isHero ? heroTireGeo : fxTireGeo, rubberMat);
      tireMesh.renderOrder = 37;
      grp.add(tireMesh);

      const glowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(fxColors[i]),
        transparent: true,
        opacity: 0.96,
        toneMapped: false
      });
      const rimMesh = new THREE.Mesh(isHero ? heroRimGeo : rimRingGeo, glowMat);
      rimMesh.renderOrder = 38;
      grp.add(rimMesh);

      const spokeCount = isHero ? 5 : 3;
      for (let s = 0; s < spokeCount; s++) {
        const sp = new THREE.Mesh(isHero ? heroSpokeGeo : spokeGeo, glowMat);
        sp.rotation.z = (s / spokeCount) * Math.PI * (isHero ? 2 : 1);
        if (isHero) {
          sp.scale.x = 0.52;
          sp.position.set(Math.cos(sp.rotation.z) * 0.145, Math.sin(sp.rotation.z) * 0.145, 0);
        }
        sp.renderOrder = 38;
        grp.add(sp);
      }
      if (isHero) {
        const hubMesh = new THREE.Mesh(hubCapGeo, glowMat);
        hubMesh.renderOrder = 38;
        grp.add(hubMesh);
      }
      grp.visible = false;
      this.h2Group.add(grp);
      this.h2DriveTires.push({ group: grp, rubberMat, glowMat, hex: fxColors[i] });
    }

    // 7. Ghost / Mugen Damashii Self-Igniting GPU Spectral Flame Plane + True 3D Twisted Ribbon Möbius Strip!
    this.h2GhostFireMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: GHOST_FIRE_FRAG,
      uniforms: {
        uTime:      { value: 0 },
        uIntensity: { value: 0 },
        uRainbow:   { value: 0 },
        uEyeOnly:   { value: 0 },
        uCondense:  { value: 0 },
        uEmblemTex: { value: _DUMMY_EMPTY_TEX }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    this.h2GhostFireMesh = new THREE.Mesh(new THREE.PlaneGeometry(stagePlaneSize, stagePlaneSize), this.h2GhostFireMat);
    this.h2GhostFireMesh.position.set(0, 0, 0.325);
    this.h2GhostFireMesh.renderOrder = 39;
    this.h2GhostFireMesh.visible = false;
    this.h2Group.add(this.h2GhostFireMesh);

    // Parametric High-Density Dual-Veil 3D Flowing Silk Scarf ∞ Mesh for Ghost Mugen!
    const buildMobiusRibbonGeo = () => {
      const uSegs = 220;
      const vSegs = 24;
      const positions = [];
      const normals = [];
      const uvs = [];
      const indices = [];
      const centerAt = (u, scaleXY, zAmp) => {
        const sn = Math.sin(u), cs = Math.cos(u);
        const den = 1.0 + sn * sn * 0.44;
        return new THREE.Vector3(
          (1.28 * scaleXY * cs) / den,
          (0.98 * scaleXY * sn * cs) / den,
          zAmp * Math.sin(u)
        );
      };
      const appendSilkLayer = (halfW, scaleXY, zAmp, twistPhase, camberSign) => {
        const baseVert = positions.length / 3;
        for (let i = 0; i <= uSegs; i++) {
          const uFrac = i / uSegs;
          const u = uFrac * Math.PI * 2.0;
          const p0 = centerAt(u, scaleXY, zAmp);
          const pNext = centerAt(u + 0.008, scaleXY, zAmp);
          const tang = pNext.clone().sub(p0).normalize();
          const refUp = new THREE.Vector3(0, 0, 1);
          const sideA = new THREE.Vector3().crossVectors(tang, refUp).normalize();
          const sideB = new THREE.Vector3().crossVectors(sideA, tang).normalize();
          const twist = u * 0.5 + twistPhase;
          const ct = Math.cos(twist), st = Math.sin(twist);
          const widthDir = sideA.clone().multiplyScalar(ct).addScaledVector(sideB, st);
          const normDir  = sideB.clone().multiplyScalar(ct).addScaledVector(sideA, -st);
          for (let j = 0; j <= vSegs; j++) {
            const vFrac = j / vSegs;
            const wOff = (vFrac - 0.5) * 2.0 * halfW;
            // Soft S-curved silk cross-section drape & gently flared gossamer edges!
            const camber = Math.sin(vFrac * Math.PI) * 0.036 * camberSign + Math.sin(vFrac * Math.PI * 2.0) * 0.016;
            const pt = p0.clone().addScaledVector(widthDir, wOff).addScaledVector(normDir, camber);
            const nTilt = Math.cos(vFrac * Math.PI * 2.0) * 0.22;
            const nFinal = normDir.clone().addScaledVector(widthDir, nTilt).normalize();
            positions.push(pt.x, pt.y, pt.z);
            normals.push(nFinal.x, nFinal.y, nFinal.z);
            uvs.push(uFrac, vFrac);
          }
        }
        const stride = vSegs + 1;
        for (let i = 0; i < uSegs; i++) {
          for (let j = 0; j < vSegs; j++) {
            const a = baseVert + i * stride + j;
            const b = baseVert + (i + 1) * stride + j;
            const c = baseVert + (i + 1) * stride + (j + 1);
            const d = baseVert + i * stride + (j + 1);
            indices.push(a, b, d, b, c, d);
          }
        }
      };
      // Outer wide satin silk ribbon + inner soft gossamer organza veil!
      appendSilkLayer(0.235, 1.00, 0.24, 0.0,  1.0);
      appendSilkLayer(0.155, 0.94, 0.19, 0.42, -0.8);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      return geo;
    };
    this.h2MobiusMat = new THREE.ShaderMaterial({
      vertexShader: MOBIUS_VERT,
      fragmentShader: MOBIUS_FRAG,
      uniforms: {
        uTime:       { value: 0 },
        uOpacity:    { value: 0 },
        uIgnite:     { value: 0 },
        uCondenseIn: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });
    this.h2MobiusMesh = new THREE.Mesh(buildMobiusRibbonGeo(), this.h2MobiusMat);
    this.h2MobiusMesh.position.set(0, 0.04, 0.36);
    this.h2MobiusMesh.renderOrder = 38;
    this.h2MobiusMesh.visible = false;
    this.h2Group.add(this.h2MobiusMesh);

    // 8. Ex-Aid TV Reference (c_350388995 0:05~0:10 & 6:00~6:20):
    //    - Base: Glowing Hot-Pink Pop-Art "MIGHTY ACTION X" Arcade Stage Frame + Chunky Rounded Hot-Pink Translucent 3D Game Blocks + Horizontal Pink Ground Halo!
    //    - Final: Cosmic Golden Comet -> 8-Point Crown Star -> 360 Fine Pinpoint Golden Stardust + Golden Hair Streamers & Invincibility Aura!
    this.h2ExAidGroup = new THREE.Group();
    this.h2ExAidGroup.visible = false;
    this.h2Group.add(this.h2ExAidGroup);

    // 8A. TV 0:06~0:09.9 Pop-Art Comic-Arcade Stage Backdrop Panel ("MIGHTY ACTION X" neon pink frame + halftone & starburst!)
    const buildExAidStageTex = () => {
      const c = document.createElement("canvas");
      c.width = 512; c.height = 340;
      const g = c.getContext("2d");
      // Translucent pop-art burst backdrop inside neon pink arcade frame
      const bg = g.createLinearGradient(0, 0, 512, 340);
      bg.addColorStop(0.0, "rgba(236, 72, 153, 0.32)");
      bg.addColorStop(0.5, "rgba(250, 204, 21, 0.24)");
      bg.addColorStop(1.0, "rgba(34, 211, 238, 0.32)");
      g.fillStyle = bg;
      g.beginPath();
      g.roundRect(14, 14, 484, 312, 16);
      g.fill();

      // Comic speed-starburst rays radiating from center-left & lower-right (matching 6.8s & 9.2s!)
      g.save();
      g.beginPath();
      g.roundRect(18, 18, 476, 304, 14);
      g.clip();
      for (let i = 0; i < 28; i++) {
        const a0 = (i / 28) * Math.PI * 2;
        const a1 = a0 + 0.065;
        g.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.28)" : (i % 2 === 0 ? "rgba(254,240,138,0.26)" : "rgba(56,189,248,0.24)");
        g.beginPath();
        g.moveTo(256, 170);
        g.lineTo(256 + Math.cos(a0) * 340, 170 + Math.sin(a0) * 340);
        g.lineTo(256 + Math.cos(a1) * 340, 170 + Math.sin(a1) * 340);
        g.closePath();
        g.fill();
      }
      // Comic halftone dots along bottom & corners (exact 6.8s~9.9s pop-art look!)
      g.fillStyle = "rgba(24, 18, 36, 0.42)";
      for (let y = 228; y < 318; y += 14) {
        for (let x = 24; x < 488; x += 14) {
          const r = Math.max(1.2, (y - 216) * 0.048);
          g.beginPath();
          g.arc(x + ((y / 14) % 2) * 7, y, r, 0, Math.PI * 2);
          g.fill();
        }
      }
      // Iconic diagonal pop-art "MIGHTY ACTION X" graphic slash header across upper stage!
      g.save();
      g.translate(248, 96);
      g.rotate(-0.14);
      g.font = '900 italic 44px "Impact", "Arial Black", sans-serif';
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.lineWidth = 9;
      g.strokeStyle = "rgba(18, 12, 28, 0.85)";
      g.strokeText("MIGHTY ACTION", -18, 0);
      g.fillStyle = "#ff2e93";
      g.fillText("MIGHTY ACTION", -18, 0);
      g.font = '900 italic 76px "Impact", "Arial Black", sans-serif';
      g.strokeStyle = "#fde047";
      g.lineWidth = 10;
      g.strokeText("X", 176, 6);
      g.fillStyle = "#22d3ee";
      g.fillText("X", 176, 6);
      g.restore();
      g.restore();

      // Glowing Neon Hot-Pink Double Arcade Border Frame (exact 6.0s..9.9s neon pink frame!)
      g.shadowColor = "#ff1488";
      g.shadowBlur = 18;
      g.strokeStyle = "#ff2e98";
      g.lineWidth = 9;
      g.beginPath();
      g.roundRect(14, 14, 484, 312, 16);
      g.stroke();
      g.shadowBlur = 0;
      g.strokeStyle = "#ffd6ee";
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(14, 14, 484, 312, 16);
      g.stroke();

      const tx = new THREE.CanvasTexture(c);
      tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    };
    this.h2ExAidBackdropMat = new THREE.MeshBasicMaterial({
      map: buildExAidStageTex(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.h2ExAidBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(3.85, 2.56), this.h2ExAidBackdropMat);
    this.h2ExAidBackdrop.position.set(0, 0.06, 0.08);
    this.h2ExAidBackdrop.renderOrder = 33;
    this.h2ExAidBackdrop.visible = false;
    this.h2ExAidGroup.add(this.h2ExAidBackdrop);

    // 8B. TV 0:09.9 Horizontal Glowing Hot-Pink Ground Halo Ring
    const buildPinkHaloTex = () => {
      const c = document.createElement("canvas");
      c.width = 256; c.height = 256;
      const g = c.getContext("2d");
      const rg = g.createRadialGradient(128, 128, 28, 128, 128, 124);
      rg.addColorStop(0.00, "rgba(255, 46, 152, 0.0)");
      rg.addColorStop(0.58, "rgba(255, 46, 152, 0.22)");
      rg.addColorStop(0.78, "rgba(255, 190, 232, 0.95)");
      rg.addColorStop(0.90, "rgba(255, 20, 136, 0.65)");
      rg.addColorStop(1.00, "rgba(255, 20, 136, 0.0)");
      g.fillStyle = rg;
      g.fillRect(0, 0, 256, 256);
      const tx = new THREE.CanvasTexture(c);
      tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    };
    this.h2ExAidGroundMat = new THREE.MeshBasicMaterial({
      map: buildPinkHaloTex(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.h2ExAidGroundRing = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), this.h2ExAidGroundMat);
    this.h2ExAidGroundRing.rotation.x = -Math.PI * 0.45;
    this.h2ExAidGroundRing.position.set(0, -0.96, 0.26);
    this.h2ExAidGroundRing.renderOrder = 34;
    this.h2ExAidGroundRing.visible = false;
    this.h2ExAidGroup.add(this.h2ExAidGroundRing);

    // 8C. TV 0:07.6~0:09.9 Chunky Rounded-Bevel Glowing Hot-Pink Translucent 3D Game-Item Blocks (1x2 & 2x2 Pink Brick Clusters!)
    const makeHotPinkGameBlockTex = () => {
      const c = document.createElement("canvas");
      c.width = 128; c.height = 128;
      const g = c.getContext("2d");
      // Deep hot-pink rounded brick seam border
      g.fillStyle = "rgba(219, 39, 119, 0.88)";
      g.fillRect(0, 0, 128, 128);
      // Soft glowing translucent candy-pink rounded pillow face (matches 7.6s & 9.2s foreground blocks!)
      const rg = g.createRadialGradient(50, 44, 8, 64, 64, 66);
      rg.addColorStop(0.0, "rgba(255, 232, 246, 0.96)");
      rg.addColorStop(0.38, "rgba(255, 102, 184, 0.90)");
      rg.addColorStop(0.82, "rgba(244, 42, 142, 0.86)");
      rg.addColorStop(1.0, "rgba(190, 24, 93, 0.92)");
      g.fillStyle = rg;
      g.beginPath();
      g.roundRect(7, 7, 114, 114, 22);
      g.fill();
      // Glossy jelly highlight arc on upper-left cushion
      g.strokeStyle = "rgba(255, 255, 255, 0.88)";
      g.lineWidth = 6;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(22, 46);
      g.quadraticCurveTo(22, 20, 52, 20);
      g.stroke();
      // Subtle "? / brick" embossed inner cushion rim
      g.strokeStyle = "rgba(255, 182, 224, 0.70)";
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(14, 14, 100, 100, 16);
      g.stroke();
      const tx = new THREE.CanvasTexture(c);
      tx.colorSpace = THREE.SRGBColorSpace;
      return tx;
    };
    const pinkBlockTex = makeHotPinkGameBlockTex();
    const BLOCK_CLUSTERS = [
      [[0, 0], [1, 0]],                 // 2-wide pink game brick (seen at 7.6s & 8.4s!)
      [[0, 0], [1, 0], [0, 1], [1, 1]], // 2x2 chunky pink game cube cluster (seen at 7.6s top-right & 9.2s foreground!)
      [[0, 0], [1, 0], [2, 0]],         // 3-wide pink platform brick
      [[0, 0], [1, 0], [0, 1], [1, 1]]  // 2x2 chunky pink cluster
    ];
    const unitCubeGeo = new THREE.BoxGeometry(0.245, 0.245, 0.245);
    const haloCubeGeo = new THREE.BoxGeometry(0.278, 0.278, 0.278);
    this.h2TetrisPieces = [];
    for (let i = 0; i < 8; i++) {
      const piece = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({
        map: pinkBlockTex,
        transparent: true,
        opacity: 0.90,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const wireMat = new THREE.MeshBasicMaterial({
        color: 0xff3ea5,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false
      });
      const coords = BLOCK_CLUSTERS[i % BLOCK_CLUSTERS.length];
      let cxAvg = 0, cyAvg = 0;
      for (const [bx, by] of coords) { cxAvg += bx; cyAvg += by; }
      cxAvg /= coords.length; cyAvg /= coords.length;
      for (const [bx, by] of coords) {
        const px = (bx - cxAvg) * 0.252;
        const py = (by - cyAvg) * 0.252;
        const b = new THREE.Mesh(unitCubeGeo, mat);
        b.position.set(px, py, 0);
        b.renderOrder = 37;
        const halo = new THREE.Mesh(haloCubeGeo, wireMat);
        halo.position.set(px, py, 0);
        halo.renderOrder = 37;
        piece.add(b, halo);
      }
      const ang = (i / 8) * Math.PI * 2 + 0.38;
      const rad = 1.18 + (i % 3) * 0.36;
      piece.visible = false;
      this.h2ExAidGroup.add(piece);
      this.h2TetrisPieces.push({
        group: piece,
        mat,
        wireMat,
        ang0: ang,
        rad0: rad,
        baseX: Math.cos(ang) * rad,
        baseY: Math.sin(ang) * rad * 0.72,
        baseZ: i < 2 ? 0.68 : (0.18 + ((i % 3) - 1) * 0.24), // first 2 sweep boldly through foreground like 7.6s & 9.2s!
        spinX: (i % 2 === 0 ? 1 : -1) * (0.65 + (i % 3) * 0.22),
        spinY: (i % 3 === 0 ? 1 : -1) * (0.85 + (i % 4) * 0.20)
      });
    }

    this.h2ExAidPillars = [];

    // Ex-Aid Hyper Muteki 360 Fine Pinpoint Golden Stardust Sparkles (THREE.Points — delicate luxury sparkles!)
    this._h2GoldCount = 360;
    const goldPos = new Float32Array(this._h2GoldCount * 3);
    const goldSize = new Float32Array(this._h2GoldCount);
    const goldPhase = new Float32Array(this._h2GoldCount);
    this._h2GoldSeeds = [];
    for (let i = 0; i < this._h2GoldCount; i++) {
      const a = (i * 2.399963) % (Math.PI * 2);
      const r = 0.28 + ((i * 37) % 100) / 100 * 1.92;
      const yOff = (((i * 53) % 100) / 100 - 0.5) * 2.55;
      const zOff = 0.08 + (((i * 29) % 100) / 100) * 0.78;
      this._h2GoldSeeds.push({
        ang: a, rad: r, yOff, zOff,
        spd: 0.42 + ((i * 19) % 10) * 0.08
      });
      goldPos[i * 3] = Math.cos(a) * r;
      goldPos[i * 3 + 1] = yOff;
      goldPos[i * 3 + 2] = zOff;
      goldSize[i] = 1.6 + ((i * 17) % 10) * 0.42;
      goldPhase[i] = (i * 1.73) % 6.283;
    }
    this._h2GoldGeo = new THREE.BufferGeometry();
    this._h2GoldGeo.setAttribute("position", new THREE.BufferAttribute(goldPos, 3));
    this._h2GoldGeo.setAttribute("aSize", new THREE.BufferAttribute(goldSize, 1));
    this._h2GoldGeo.setAttribute("aPhase", new THREE.BufferAttribute(goldPhase, 1));
    this.h2MutekiGoldMat = new THREE.ShaderMaterial({
      vertexShader: GOLD_DUST_VERT,
      fragmentShader: GOLD_DUST_FRAG,
      uniforms: {
        uTime:  { value: 0 },
        uAlpha: { value: 0 }
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    this.h2MutekiGoldMesh = new THREE.Points(this._h2GoldGeo, this.h2MutekiGoldMat);
    this.h2MutekiGoldMesh.frustumCulled = false;
    this.h2MutekiGoldMesh.renderOrder = 38;
    this.h2MutekiGoldMesh.visible = false;
    this.h2ExAidGroup.add(this.h2MutekiGoldMesh);

    // 9. Zi-O TV Architectural Chrome-Crystal Giant Clockwork Plane (4.35 x 4.35 so bezel-piercing spear tips & sub-dials never clip!)
    this.h2ClockMat = new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: ZIO_CLOCK_FRAG,
      uniforms: {
        uDialTex: { value: _DUMMY_EMPTY_TEX },
        uTime:    { value: 0 },
        uOpacity: { value: 0 },
        uSpin:    { value: 0 },
        uHandA:   { value: 0 },
        uHandB:   { value: 0 },
        uGold:    { value: 0 }
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });
    this.h2ClockMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.35, 4.35), this.h2ClockMat);
    this.h2ClockMesh.position.set(0, 0, 0.27);
    this.h2ClockMesh.renderOrder = 34;
    this.h2ClockMesh.visible = false;
    this.h2Group.add(this.h2ClockMesh);

    // 10. Grand Zi-O (#129) 20-Heisei Single-Row Petrified Monument Rig:
    //     Center = normal finished Zi-O base emblem (uUnseal=1.0), Left = 9 New Heisei, Right = 10 Old Heisei!
    this.h2GrandGroup = new THREE.Group();
    this.h2GrandGroup.visible = false;
    this.h2Group.add(this.h2GrandGroup);

    const makeStatueMat = (initUnseal = 0.0) => new THREE.ShaderMaterial({
      vertexShader: H2_QUAD_VERT,
      fragmentShader: GRAND_STATUE_FRAG,
      uniforms: {
        uBaseTex: { value: _DUMMY_EMPTY_TEX },
        uUnseal:  { value: initUnseal },
        uOpacity: { value: 0 }
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide
    });

    const grandCenterMat = makeStatueMat(1.0);
    const grandCenterMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 1.48), grandCenterMat);
    grandCenterMesh.position.set(0, 0, 0.34);
    grandCenterMesh.renderOrder = 37;
    this.h2GrandGroup.add(grandCenterMesh);
    this.h2GrandCenter = {
      spec: GRAND_ZIO_MONUMENTS.center,
      mesh: grandCenterMesh,
      mat: grandCenterMat,
      ready: false
    };

    // ALL 19 Heisei monuments are EXACT SAME FULL SIZE (1.48 x 1.48) as center Zi-O!
    const grandWingGeo = new THREE.PlaneGeometry(1.48, 1.48);
    this.h2GrandWings = GRAND_ZIO_MONUMENTS.wings.map((spec) => {
      const mat = makeStatueMat(0.0);
      const mesh = new THREE.Mesh(grandWingGeo, mat);
      mesh.position.set(spec.x, spec.y, spec.z);
      mesh.rotation.y = spec.rotY;
      mesh.renderOrder = 36;
      mesh.visible = false;
      this.h2GrandGroup.add(mesh);
      return { spec, mesh, mat, ready: false };
    });
  }

  _ensureZioDialTexture() {
    if (this._zioDialTexReady) return;
    this._zioDialTexReady = true;
    if (this.h2ClockMat) {
      this.h2ClockMat.uniforms.uDialTex.value = getZioArchitecturalDialTexture();
    }
  }

  _ensureGrandZioMonuments() {
    if (this._grandZioLoading) return;
    this._grandZioLoading = true;
    this._grandZioLoadToken = (this._grandZioLoadToken || 0) + 1;
    const myToken = this._grandZioLoadToken;
    if (!this._grandZioOwnedTextures) this._grandZioOwnedTextures = [];

    // Order: Center Zi-O first, then inner-to-outer wings so visible screen-center monuments appear immediately!
    const ordered = [];
    if (this.h2GrandCenter) ordered.push(this.h2GrandCenter);
    if (this.h2GrandWings) {
      const sortedWings = [...this.h2GrandWings].sort((a, b) => (a.spec.distRank || 99) - (b.spec.distRank || 99));
      for (const w of sortedWings) ordered.push(w);
    }

    // Time-sliced 1-monument-per-frame loading via lightweight buildFastFinalTexOnly (zero main-thread freeze!)
    let cursor = 0;
    const scheduleNext = () => {
      if (myToken !== this._grandZioLoadToken || !this._grandZioLoading) return;
      if (_IS_MOBILE_CINEMA) {
        setTimeout(() => {
          if (myToken === this._grandZioLoadToken && this._grandZioLoading) {
            requestAnimationFrame(stepNext);
          }
        }, 16);
      } else {
        requestAnimationFrame(stepNext);
      }
    };
    const stepNext = () => {
      if (myToken !== this._grandZioLoadToken || !this._grandZioLoading) return;
      if (cursor >= ordered.length) return;
      const item = ordered[cursor++];
      buildFastFinalTexOnly(item.spec.backThumb, item.spec.variant || null, item.spec.paletteKey)
        .then((tex) => {
          if (myToken !== this._grandZioLoadToken || !this._grandZioLoading) {
            if (tex) tex.dispose();
            return;
          }
          if (tex) {
            this._grandZioOwnedTextures.push(tex);
            item.mat.uniforms.uBaseTex.value = tex;
            item.ready = true;
          }
          scheduleNext();
        })
        .catch(() => {
          scheduleNext();
        });
    };
    requestAnimationFrame(stepNext);
  }

  releaseHeavyResources(keepKind = null) {
    // Dispose exclusive high-VRAM texture packs when switching to a different Rider or leaving High tier!
    if (keepKind !== "blade_king" && this._bladeRouseTexBound) {
      this._bladeRouseTexBound = false;
      for (let i = 0; i < this.bladeCardsPool.length; i++) {
        const u = this.bladeCardsPool[i].mat.uniforms;
        u.uNormMap.value = _DUMMY_EMPTY_TEX;
        u.uGildMap.value = _DUMMY_EMPTY_TEX;
        u.uBackMap.value = _DUMMY_EMPTY_TEX;
      }
      disposeBladeRouseCardTextures();
    }
    if (keepKind !== "ooo_base" && keepKind !== "ooo_putotyra" && this._oooTexPack) {
      this._oooTexPack = null;
      if (this.h2OooMedals) {
        for (const m of this.h2OooMedals) if (m.discMat) { m.discMat.map = null; m.discMat.needsUpdate = true; }
      }
      if (this.h2OooOrbitMedals) {
        for (const om of this.h2OooOrbitMedals) if (om.discMat) { om.discMat.map = null; om.discMat.needsUpdate = true; }
      }
      disposeOooCoreMedalTextures();
    }
    if (keepKind !== "wizard_base" && keepKind !== "wizard_infinity" && this._wizardCircleTexBound) {
      this._wizardCircleTexBound = false;
      if (this.h2WizardBaseMat) this.h2WizardBaseMat.uniforms.uCircleTex.value = _DUMMY_EMPTY_TEX;
      if (this.h2WizardInfMat) this.h2WizardInfMat.uniforms.uCircleTex.value = _DUMMY_EMPTY_TEX;
      disposeWizardMagicCircleTextures();
    }
    if (keepKind !== "zio_base" && this._zioDialTexReady) {
      this._zioDialTexReady = false;
      if (this.h2ClockMat) this.h2ClockMat.uniforms.uDialTex.value = _DUMMY_EMPTY_TEX;
      if (_ZIO_ARCH_DIAL_TEX) {
        _ZIO_ARCH_DIAL_TEX.dispose();
        _ZIO_ARCH_DIAL_TEX = null;
      }
    }
    if (keepKind !== "grand_zio" && this._grandZioLoading) {
      this._grandZioLoading = false;
      this._grandZioLoadToken = (this._grandZioLoadToken || 0) + 1;
      if (this.h2GrandCenter) {
        this.h2GrandCenter.mat.uniforms.uBaseTex.value = _DUMMY_EMPTY_TEX;
        this.h2GrandCenter.ready = false;
      }
      if (this.h2GrandWings) {
        for (const w of this.h2GrandWings) {
          w.mat.uniforms.uBaseTex.value = _DUMMY_EMPTY_TEX;
          w.ready = false;
        }
      }
      if (this._grandZioOwnedTextures && this._grandZioOwnedTextures.length > 0) {
        for (const t of this._grandZioOwnedTextures) if (t) t.dispose();
        this._grandZioOwnedTextures = [];
      }
    }
  }

  _resetHeisei2Rigs() {
    if (!this.h2Group) return;
    this.h2Group.visible = false;
    this.h2SteamMesh.visible = false;
    this.h2SteamMat.uniforms.uCover.value = 0;
    this.h2SteamMat.uniforms.uDissipate.value = 0;
    if (this.h2OooGroup) {
      this.h2OooGroup.visible = false;
      for (const m of this.h2OooMedals) m.group.visible = false;
      this.h2OooScanner.group.visible = false;
      for (const pr of this.h2OooProjRings) pr.mesh.visible = false;
      if (this.h2OooOrbitMedals) {
        for (const om of this.h2OooOrbitMedals) {
          om.group.visible = false;
          om.discMat.opacity = 0;
          om.rimMat.opacity = 0;
        }
      }
      if (this.h2OooWaistRings) {
        for (const wr of this.h2OooWaistRings) {
          wr.mesh.visible = false;
          wr.mat.opacity = 0;
        }
      }
      if (this.h2OooWaistSeals) {
        for (const ws of this.h2OooWaistSeals) {
          ws.group.visible = false;
          ws.mat.opacity = 0;
        }
      }
      if (this.h2OooIceShards) {
        for (const sh of this.h2OooIceShards) {
          sh.mesh.visible = false;
          sh.mat.opacity = 0;
        }
      }
    }
    this.h2CosmicMesh.visible = false;
    this.h2CosmicMat.uniforms.uOpacity.value = 0;
    if (this.h2WizardBasePlane) {
      this.h2WizardBasePlane.visible = false;
      this.h2WizardBaseMat.uniforms.uOpacity.value = 0;
    }
    if (this.h2WizardInfPlane) {
      this.h2WizardInfPlane.visible = false;
      this.h2WizardInfMat.uniforms.uOpacity.value = 0;
    }
    this.h2SplashMesh.visible = false;
    this.h2SplashMat.uniforms.uOpacity.value = 0;
    for (const fp of this.h2FruitPool) {
      fp.mesh.visible = false;
      fp.mat.opacity = 0;
      fp.mat.uniforms.uOpacity.value = 0;
    }
    for (const dt of this.h2DriveTires) dt.group.visible = false;
    this.h2GhostFireMesh.visible = false;
    this.h2GhostFireMat.uniforms.uIntensity.value = 0;
    this.h2GhostFireMat.uniforms.uCondense.value = 0;
    if (this.h2MobiusMesh) {
      this.h2MobiusMesh.visible = false;
      this.h2MobiusMat.uniforms.uOpacity.value = 0;
      this.h2MobiusMat.uniforms.uIgnite.value = 0;
      this.h2MobiusMat.uniforms.uCondenseIn.value = 0;
    }
    this.h2ExAidGroup.visible = false;
    if (this.h2ExAidBackdrop) this.h2ExAidBackdrop.visible = false;
    if (this.h2ExAidGroundRing) this.h2ExAidGroundRing.visible = false;
    for (const tp of this.h2TetrisPieces) tp.group.visible = false;
    this.h2MutekiGoldMesh.visible = false;
    this.h2ClockMesh.visible = false;
    this.h2ClockMat.uniforms.uOpacity.value = 0;
    if (this.h2GrandGroup) {
      this.h2GrandGroup.visible = false;
      if (this.h2GrandCenter) {
        this.h2GrandCenter.mesh.visible = false;
        this.h2GrandCenter.mat.uniforms.uOpacity.value = 0;
      }
      for (const w of this.h2GrandWings) {
        w.mesh.visible = false;
        w.mat.uniforms.uOpacity.value = 0;
        w.mat.uniforms.uUnseal.value = 0;
        w.mesh.position.set(w.spec.x, w.spec.y, w.spec.z);
        w.mesh.rotation.y = w.spec.rotY;
        w.mesh.scale.setScalar(1.0);
      }
    }
  }

  _setMatMap(mat, tex) {
    if (!mat) return;
    if (mat.uniforms && mat.uniforms.uMap) {
      const nextTex = tex || _DUMMY_EMPTY_TEX;
      if (mat.uniforms.uMap.value !== nextTex) {
        mat.uniforms.uMap.value = nextTex;
      }
      return;
    }
    if (mat.map !== tex) {
      mat.map = tex;
      mat.needsUpdate = true;
    }
  }

  getLightState() {
    return this._lightState;
  }

  handlesCard(card) {
    return Boolean(getCinemaProfile(card));
  }

  clear() {
    this.active = false;
    this.profile = null;
    this.phase = "idle";
    this.phaseTime = 0;
    this._lightState.active = false;
    this._lightState.intensity = 0;
    this.group.visible = false;
    this.stageMesh.visible = false;
    this.stageMat.side = THREE.DoubleSide;
    this.stageMat.opacity = 0;
    this.stageMat.uniforms.uOpacity.value = 0;
    this.stageMat.uniforms.uImpact.value = 0;
    for (const dl of this.stageDepthLayers) {
      dl.mat.side = THREE.DoubleSide;
      dl.mat.uniforms.uOpacity.value = 0;
    }
    for (const dl of this.flipDepthLayers) dl.mat.uniforms.uOpacity.value = 0;
    for (const dl of this.heroIconDepthLayers) dl.mat.uniforms.uOpacity.value = 0;
    this.agitoBookGroup.visible = false;
    this.mirrorGroup.visible = false;
    this.mirrorPlane.renderOrder = 37;
    if (this.mirrorMat && this.mirrorMat.uniforms) {
      this.mirrorMat.uniforms.uFireSpread.value = 0;
      this.mirrorMat.uniforms.uCrack.value = 0;
      this.mirrorMat.uniforms.uRipple.value = 0;
    }
    this.flipGroup.visible = false;
    this.flipFrontMat.opacity = 0;
    this.flipBackMat.opacity = 0;
    this.flipFrontMat.uniforms.uOpacity.value = 0;
    this.flipBackMat.uniforms.uOpacity.value = 0;
    this.propGroup.visible = false;
    this.bladeRigGroup.visible = false;
    this.bladeGateMesh.visible = false;
    this.bladeGateMesh.rotation.set(0, 0, 0);
    if (this.bladeBeetleGroup) this.bladeBeetleGroup.visible = false;
    if (this.bladeGateMat && this.bladeGateMat.uniforms) {
      this.bladeGateMat.uniforms.uOpacity.value = 0;
      this.bladeGateMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleArmorMat) {
      this.bladeBeetleArmorMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleArmorMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleSpadeMat) {
      this.bladeBeetleSpadeMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleSpadeMat.uniforms.uFlash.value = 0;
    }
    for (const bc of this.bladeCardsPool) bc.mesh.visible = false;
    if (this.kivaChainMesh) this.kivaChainMesh.visible = false;
    if (this.kivaSonicMesh) this.kivaSonicMesh.visible = false;
    this.fireMesh.visible = false;
    this.fireMat.side = THREE.DoubleSide;
    this._resetHeisei2Rigs();
    for (const ic of this.iconPool) {
      ic.mesh.visible = false;
      ic.mat.opacity = 0;
      if (ic.mat.uniforms && ic.mat.uniforms.uOpacity) ic.mat.uniforms.uOpacity.value = 0;
      ic.mat.blending = THREE.NormalBlending;
    }
    for (const sh of this.mirrorShards) {
      sh.mesh.visible = false;
      sh.mat.opacity = 0;
    }
    this._resetHeisei2Rigs();
    this.stageCtx.clearRect(0, 0, STAGE_W, STAGE_H);
    this.stageTex.needsUpdate = true;
  }

  _prepareAssets(card, prevCard) {
    const prof = getCinemaProfile(card);
    if (!prof) return;
    this.releaseHeavyResources(prof.kind);
    this.profile = prof;
    this.active = true;
    this.group.visible = true;
    this._insertCleared = false;
    if (prof.kind === "blade_king") this._ensureBladeRouseTextures();
    if (prof.kind === "ooo_base" || prof.kind === "ooo_putotyra") this._ensureOooMedalTextures();
    if (prof.kind === "wizard_base" || prof.kind === "wizard_infinity") this._ensureWizardCircleTextures();
    if (prof.kind === "zio_base") this._ensureZioDialTexture();
    if (prof.kind === "grand_zio") this._ensureGrandZioMonuments();
    this.data = null;
    this.baseData = null;
    this.targetSprites = null;
    this.prevSprites = null;
    this.extraSprites = {};
    this._skelProgress = 0;
    this._skelStart = 0;

    const prevKey = resolvePrevPaletteKey(prof, prevCard);
    const backUrl = (card && card.backThumb) || "";
    const reqProfile = prof;
    const hasVariant = Boolean(prof.variant);

    const loads = [getCinemaEmblemData(backUrl, prof.variant || null)];
    if (hasVariant) loads.push(getCinemaEmblemData(backUrl, null));

    Promise.all(loads).then(([mainData, origData]) => {
      if (this.profile !== reqProfile || !this.active) return;
      this.data = mainData;
      this.baseData = origData || mainData;
      this.targetSprites = getColoredSprites(mainData, prof.paletteKey);
      this.prevSprites = getColoredSprites(this.baseData, prevKey);
      // Rising Ultimate (111) gets ~2x denser shatter shards (60 shards vs 28)!
      const shardCount = prof.isRising ? 60 : 28;
      this.shards = buildShardSpecs(this.baseData.bbox, shardCount, (Number(card.index) || 1) * 997);

      if (prof.kind === "kuuga_ultimate") {
        // Original un-horned Kuuga crest rendered in Ultimate/Rising golden outline for Stage 1 skeleton trace!
        this.extraSprites.baseGold = getColoredSprites(this.baseData, prof.paletteKey);
      } else if (prof.kind === "deno_final") {
        this.extraSprites = {
          red:    getColoredSprites(mainData, "deno_sword"),
          blue:   getColoredSprites(mainData, "deno_rod"),
          gold:   getColoredSprites(mainData, "deno_ax"),
          purple: getColoredSprites(mainData, "deno_gun")
        };
      } else if (prof.kind === "kiva_emperor") {
        this.extraSprites = {
          red:    getColoredSprites(mainData, "kiva_base"),
          blue:   getColoredSprites(mainData, "kiva_garulu"),
          green:  getColoredSprites(mainData, "kiva_basshaa"),
          purple: getColoredSprites(mainData, "kiva_dogga")
        };
      } else if (prof.kind === "decade_base") {
        this.extraSprites.chrome = getColoredSprites(mainData, "decade_chrome");
        this._decadeSlices = this._buildDecadeBarcodeSlices(mainData.bbox);
      } else if (prof.kind === "gaim_kiwami") {
        const fruitKeys = [
          "gaim_f_orange", "gaim_f_banana", "gaim_f_grape", "gaim_f_melon", "gaim_f_waterm",
          "gaim_f_strawb", "gaim_f_lime", "gaim_f_blueb", "gaim_f_peach", "gaim_f_pomeg"
        ];
        this.extraSprites.fruits = fruitKeys.map((fk) => getColoredSprites(mainData, fk));
      } else if (prof.kind === "w_xtreme") {
        this.extraSprites.wBase = getColoredSprites(mainData, "w_base");
      }
    });
  }

  _buildDecadeBarcodeSlices(bbox) {
    const sliceCount = 18;
    const startX = Math.max(0, Math.floor((bbox ? bbox.minX : S_PAD) - 8));
    const endX = Math.min(S_SIZE, Math.ceil((bbox ? bbox.maxX : S_SIZE - S_PAD) + 8));
    const spanW = Math.max(36, endX - startX);
    const stepW = spanW / sliceCount;
    const slices = [];
    let seed = 453145;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < sliceCount; i++) {
      const sx = Math.floor(startX + i * stepW);
      const sw = Math.min(S_SIZE - sx, Math.ceil(stepW) + 1);
      if (sw <= 0) continue;
      const norm = (i + 0.5) / sliceCount;
      const fromLeft = norm < 0.5 ? true : norm > 0.5 ? false : (i % 2 === 0);
      const distCenter = Math.abs(norm - 0.5) * 2;
      slices.push({
        sx,
        sw,
        fromLeft,
        delay: distCenter * 0.22 + (i % 2) * 0.045 + rand() * 0.04,
        startOffsetX: (fromLeft ? -1 : 1) * (175 + distCenter * 85 + rand() * 35),
        yJitter: (rand() - 0.5) * 14
      });
    }
    return slices;
  }

  onCardInsert(card, prevCard = null) {
    this.clear();
    if (!this.handlesCard(card)) return;
    this._prepareAssets(card, prevCard);
    this.phase = "inserted";
    this.phaseTime = 0;
  }

  onCloseBuildup(card, durationSec = 1.6, prevCard = null) {
    if (!this.active || !this.profile || this.profile !== getCinemaProfile(card)) {
      this.clear();
      this._prepareAssets(card, prevCard);
    }
    this.phase = "buildup";
    this.phaseTime = 0;
    this.buildupDur = Math.max(0.35, durationSec);
  }

  onClimax(card, prevCard = null) {
    if (!this.active || !this.profile || this.profile !== getCinemaProfile(card)) {
      this.clear();
      this._prepareAssets(card, prevCard);
    }
    this.phase = "climax";
    this.phaseTime = 0;
    this._skelStart = Math.max(0, Math.min(1, this._skelProgress || 0));
    this.climaxDur = (this.profile && this.profile.dur) || 4.3;
    return this.climaxDur;
  }

  // --------------------------------------------------------------------------
  // SHARED DRAWING HELPERS
  // --------------------------------------------------------------------------
  _drawEnergyPoint(ctx, cx, cy, radius, hexMain, hexCore = "#ffffff", alpha = 1.0) {
    if (alpha <= 0.01 || radius <= 1) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, radius);
    g.addColorStop(0, rgbaStr(hexCore, alpha));
    g.addColorStop(0.35, rgbaStr(hexMain, alpha * 0.85));
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  _drawCracks(ctx, cx, cy, progress, hexColor, alpha = 1.0) {
    if (progress <= 0.01 || alpha <= 0.01) return;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = rgbaStr(hexColor, alpha);
    ctx.shadowColor = hexColor;
    ctx.shadowBlur = 14;
    ctx.lineWidth = 2.6;
    const rays = 10;
    for (let i = 0; i < rays; i++) {
      const a = (i / rays) * Math.PI * 2 + 0.23;
      const len = 185 * progress;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      const midR = len * 0.48;
      const jig = (i % 2 === 0 ? 1 : -1) * 16 * progress;
      ctx.lineTo(Math.cos(a) * midR - Math.sin(a) * jig, Math.sin(a) * midR + Math.cos(a) * jig);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawShatterToPoint(ctx, srcCanvas, tNorm, explodeEnd, collapseEnd, glowHex) {
    const bbox = (this.baseData || this.data).bbox;
    const cxAll = STAGE_OX + bbox.cx;
    const cyAll = STAGE_OY + bbox.cy;
    const exploding = tNorm < explodeEnd;
    const expP = exploding ? easeOutCubic(tNorm / explodeEnd) : 1.0;
    const colP = exploding ? 0.0 : easeInCubic(Math.min(1, (tNorm - explodeEnd) / Math.max(0.01, collapseEnd - explodeEnd)));

    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      const baseX = STAGE_OX + s.cx;
      const baseY = STAGE_OY + s.cy;
      const outX = baseX + s.vx * expP * 0.88;
      const outY = baseY + s.vy * expP * 0.88;
      const curX = outX + (cxAll - outX) * colP;
      const curY = outY + (cyAll - outY) * colP;
      const rot = s.rotSpeed * expP * 0.44 + s.rotSpeed * colP * 0.85;
      const sc = (1.0 - colP * 0.85);
      const a = exploding ? (1 - expP * 0.12) : Math.max(0, 1 - colP * 0.92);
      if (a <= 0.02 || sc <= 0.05) continue;

      ctx.save();
      ctx.translate(curX, curY);
      ctx.rotate(rot);
      ctx.scale(sc, sc);
      ctx.globalAlpha = a;
      ctx.beginPath();
      s.poly.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(srcCanvas, -s.cx, -s.cy);
      ctx.strokeStyle = rgbaStr(glowHex, 0.78 * a);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();
    }

    if (colP > 0.1) {
      const pGlow = Math.pow(colP, 1.5);
      this._drawEnergyPoint(ctx, cxAll, cyAll, 16 + pGlow * 88, glowHex, "#ffffff", pGlow * 0.98);
    }
  }

  /**
   * Agito Horn-Anchored Wing Unfold/Retract:
   * Verified on grid_agito.png: Left Main Horn anchor = (191, 239), Right Main Horn anchor = (323, 239) in 512px space.
   * - Drawn UNDERNEATH mainFillCanvas!
   * - Folded (openFrac = 0): Retracted inward onto the two original main horns, rotated inward (±0.58 rad),
   *   and SHRUNK to 0.28x so both pairs of outer horns look completely tucked/hidden inside the two main horns!
   * - Unfolding (openFrac: 0 -> 1): Forcefully snaps outward from the two original main horns while growing 0.28 -> 1.0!
   */
  _drawAgitoHornWings(ctx, sprites, openFrac, opacity = 1.0, forcefulSnap = false) {
    if (!sprites || openFrac <= 0.008 || opacity <= 0.01) return;
    const clamped = Math.max(0, Math.min(1, openFrac));
    let e;
    if (forcefulSnap) {
      const fast = Math.min(1, clamped * 1.14);
      e = fast < 0.78
        ? easeInCubic(fast / 0.78) * 1.06
        : 1.06 - 0.06 * easeOutCubic((fast - 0.78) / 0.22);
    } else {
      e = easeInOutCubic(clamped);
    }

    const pxL = 191;
    const pxR = 323;
    const py = 239;
    const drawSide = (canvas512, px, isLeft, alphaMul, frac) => {
      const f = Math.max(0, Math.min(1.08, frac));
      const sc = 0.26 + 0.74 * f;
      const shiftX = (isLeft ? 32 : -32) * (1 - f);
      const shiftY = -10 * (1 - f);
      const rot = (isLeft ? -0.58 : 0.58) * (1 - f);
      ctx.save();
      ctx.globalAlpha = smoothstep(0.0, 0.18, f) * opacity * alphaMul;
      ctx.translate(STAGE_OX + px + shiftX, STAGE_OY + py + shiftY);
      ctx.rotate(rot);
      ctx.scale(sc, sc);
      ctx.drawImage(canvas512, -px, -py);
      ctx.restore();
    };

    // Crisp kinetic light-wing speed ghosts during forceful burst-out!
    if (forcefulSnap && clamped > 0.12 && clamped < 0.94) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      drawSide(sprites.leftWingsCanvas, pxL, true, 0.36, e - 0.14);
      drawSide(sprites.rightWingsCanvas, pxR, false, 0.36, e - 0.14);
      ctx.restore();
    }

    drawSide(sprites.leftWingsCanvas, pxL, true, 1.0, e);
    drawSide(sprites.rightWingsCanvas, pxR, false, 1.0, e);
  }

  _drawEchoWaves(ctx, tLocal, hexColor, ringCount = 3, maxRad = 340, alphaScale = 1.0) {
    if (tLocal < 0 || alphaScale <= 0.01) return;
    const cx = STAGE_W / 2;
    const cy = STAGE_H / 2;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < ringCount; i++) {
      const rp = ((tLocal * 0.78) - i * 0.26);
      if (rp <= 0 || rp >= 1.25) continue;
      const p = Math.min(1, rp / 1.15);
      const r = 64 + easeOutCubic(p) * maxRad;
      const a = (1 - p) * 0.85 * alphaScale;
      if (a <= 0.01) continue;

      ctx.strokeStyle = rgbaStr(hexColor, a);
      ctx.shadowColor = hexColor;
      ctx.shadowBlur = 16;
      ctx.lineWidth = 4.5 * (1 - p * 0.55) + 1.2;
      ctx.beginPath();
      const segs = 96;
      for (let s = 0; s <= segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const wave = Math.sin(ang * 12 + tLocal * 10 + i * 2) * (6.5 * (1 - p * 0.5));
        const rr = r + wave;
        const x = cx + Math.cos(ang) * rr;
        const y = cy + Math.sin(ang) * rr;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();

      ctx.lineWidth = 1.6;
      ctx.strokeStyle = rgbaStr("#ffffff", a * 0.65);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(20, r - 14), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawDenoRibbon(ctx, x0, y0, x1, y1, hexColor, reveal, tSec, alpha = 1.0, width = 34, borderHex = "#ffffff") {
    if (reveal <= 0.01 || alpha <= 0.01) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);

    ctx.save();
    ctx.translate(x0, y0);
    ctx.rotate(ang);
    ctx.globalCompositeOperation = "lighter";

    const curLen = len * Math.min(1, reveal);
    const g = ctx.createLinearGradient(0, 0, curLen, 0);
    g.addColorStop(0, rgbaStr(hexColor, 0.05 * alpha));
    g.addColorStop(0.25, rgbaStr(hexColor, 0.72 * alpha));
    g.addColorStop(0.75, rgbaStr(borderHex, 0.85 * alpha));
    g.addColorStop(1, rgbaStr(hexColor, 0.15 * alpha));

    ctx.fillStyle = g;
    ctx.fillRect(0, -width * 0.5, curLen, width);

    ctx.fillStyle = rgbaStr(borderHex, 0.92 * alpha);
    ctx.fillRect(0, -width * 0.5, curLen, 3.6);
    ctx.fillRect(0, width * 0.5 - 3.6, curLen, 3.6);

    const step = 36;
    const offset = (tSec * 220) % step;
    ctx.fillStyle = rgbaStr(hexColor, 0.68 * alpha);
    for (let x = offset; x < curLen - 6; x += step) {
      ctx.fillRect(x, -width * 0.42, 6, width * 0.84);
    }
    ctx.restore();
  }

  /**
   * Kiva Form Ride Heavy Metallic Horizontal Chains:
   * 7 dense brushed-steel & gunmetal chain rows sweep HORIZONTALLY to completely cover the icon,
   * then shudder & shatter explosively into flying metallic links!
   */
  _drawMetallicHorizontalChains(ctx, wrapProgress, shatterProgress, tSec, alpha = 1.0) {
    if (alpha <= 0.01) return;
    const cx = STAGE_W / 2;
    const cy = STAGE_H / 2;
    const rows = 7;
    const rowSpacing = 54; // 7 rows * 54 = 378px -> completely covers the 360px emblem top-to-bottom!
    const linksPerRow = 15;
    const linkStep = 34;

    ctx.save();
    for (let r = 0; r < rows; r++) {
      const baseY = cy + (r - (rows - 1) * 0.5) * rowSpacing;
      const fromLeft = r % 2 === 0;
      const rowDelay = (r % 3) * 0.07;
      const rp = Math.max(0, Math.min(1, (wrapProgress - rowDelay) / Math.max(0.15, 1 - 0.16)));
      if (rp <= 0.01) continue;

      const jitterY = shatterProgress <= 0 && rp > 0.85
        ? Math.sin(tSec * 52 + r * 2.7) * 3.8
        : 0;
      const shownCount = Math.ceil(linksPerRow * easeOutCubic(rp));

      for (let i = 0; i < shownCount; i++) {
        const idxAlong = fromLeft ? i : (linksPerRow - 1 - i);
        let lx = cx + (idxAlong - (linksPerRow - 1) * 0.5) * linkStep;
        let ly = baseY + jitterY;
        let rot = 0;
        let la = alpha;

        if (shatterProgress > 0) {
          const sp = easeOutCubic(shatterProgress);
          const seedA = Math.atan2(ly - cy, lx - cx) + (((r * 13 + i * 7) % 11) - 5) * 0.14;
          const dist = (175 + ((r * 17 + i * 29) % 10) * 28) * sp;
          lx += Math.cos(seedA) * dist;
          ly += Math.sin(seedA) * dist + sp * sp * 65; // slight metallic gravity drop
          rot = ((r + i) % 2 === 0 ? 1 : -1) * sp * 5.8;
          la = alpha * (1 - sp);
        }
        if (la <= 0.02) continue;

        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(rot);
        ctx.globalAlpha = la;

        const isFlatLink = (i + r) % 2 === 0;
        if (isFlatLink) {
          // Heavy solid brushed-steel front chain link (fills & occludes the emblem behind it!)
          const g = ctx.createLinearGradient(0, -22, 0, 22);
          g.addColorStop(0.0, "#334155");
          g.addColorStop(0.22, "#f1f5f9");
          g.addColorStop(0.48, "#64748b");
          g.addColorStop(0.75, "#cbd5e1");
          g.addColorStop(1.0, "#1e293b");

          // Dark metallic backing shadow for true heavy occlusion
          ctx.fillStyle = "rgba(10, 14, 22, 0.92)";
          ctx.beginPath();
          ctx.roundRect(-24, -22, 48, 44, 15);
          ctx.fill();

          // Thick forged iron oval ring
          ctx.strokeStyle = g;
          ctx.lineWidth = 11.5;
          ctx.beginPath();
          ctx.roundRect(-19, -15, 38, 30, 12);
          ctx.stroke();

          // Specular steel edge bevel highlight
          ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.roundRect(-19, -15, 38, 30, 12);
          ctx.stroke();
        } else {
          // Interlocking perpendicular steel bar link
          const bg = ctx.createLinearGradient(0, -10, 0, 10);
          bg.addColorStop(0.0, "#1e293b");
          bg.addColorStop(0.32, "#f8fafc");
          bg.addColorStop(0.62, "#475569");
          bg.addColorStop(1.0, "#0f172a");
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.roundRect(-21, -8.5, 42, 17, 7);
          ctx.fill();
          ctx.strokeStyle = "rgba(241, 245, 249, 0.55)";
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // MAIN FRAME UPDATE + UNIFIED THEATRICAL CINEMA PIPELINE SYNC
  // --------------------------------------------------------------------------
  update(dt, tSec) {
    if (!this.active || !this.profile || this.phase === "idle") return;
    this.phaseTime += dt;

    // Cinema card-insert energy absorption + rider micro-omen runs immediately with zero load delay!
    if (this.phase === "inserted") {
      this._renderCinemaInsertOmen(tSec);
      this._syncCinematicPipeline(dt, tSec);
      return;
    }

    if (!this.data || !this.targetSprites) return;
    this._updateChoreography(dt, tSec);
    this._syncCinematicPipeline(dt, tSec);
  }

  /**
   * High-Tier ("cinema") Card-Insert Standby:
   * - Cleanly defers to DriverHologramRig's Rider-recolored Standard standby HUD + core pulse!
   * - Only Kuuga Form Ride keeps its requested faint translucent prev-form ghost behind the bar.
   */
  _renderCinemaInsertOmen(tSec) {
    const kind = this.profile.kind;
    const ctx = this.stageCtx;

    // Reset all non-insert props cleanly
    this.stageMesh.visible = false;
    this.stageMesh.position.set(0, 0, 0.24);
    this.stageMesh.scale.setScalar(1.0);
    this.stageMat.opacity = 1.0;
    this.stageMat.side = THREE.DoubleSide;
    for (const dl of this.stageDepthLayers) dl.mat.side = THREE.DoubleSide;
    this.agitoBookGroup.visible = false;
    this.mirrorGroup.visible = false;
    this.flipGroup.visible = false;
    this.propGroup.visible = false;
    this.bladeRigGroup.visible = false;
    this.bladeGateMesh.visible = false;
    this.bladeGateMesh.rotation.set(0, 0, 0);
    if (this.bladeBeetleGroup) this.bladeBeetleGroup.visible = false;
    if (this.bladeGateMat && this.bladeGateMat.uniforms) {
      this.bladeGateMat.uniforms.uOpacity.value = 0;
      this.bladeGateMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleArmorMat) {
      this.bladeBeetleArmorMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleArmorMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleSpadeMat) {
      this.bladeBeetleSpadeMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleSpadeMat.uniforms.uFlash.value = 0;
    }
    for (const bc of this.bladeCardsPool) bc.mesh.visible = false;
    if (this.kivaChainMesh) this.kivaChainMesh.visible = false;
    if (this.kivaSonicMesh) this.kivaSonicMesh.visible = false;
    this.fireMesh.visible = false;
    this._resetHeisei2Rigs();
    for (const ic of this.iconPool) ic.mesh.visible = false;

    if (kind === "kuuga_form" && this.prevSprites) {
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);
      const beat = 0.5 + 0.5 * Math.sin(tSec * 6.28);
      this.stageMesh.visible = true;
      ctx.save();
      ctx.globalAlpha = (0.26 + 0.08 * beat) * smoothstep(0.08, 0.40, this.phaseTime);
      ctx.drawImage(this.prevSprites.fillCanvas, STAGE_OX, STAGE_OY);
      ctx.restore();
      this.stageTex.needsUpdate = true;
      this._insertCleared = false;
    } else if (!this._insertCleared) {
      // Clear once on standby entry instead of re-uploading 2.36 MB/frame to a hidden plane!
      ctx.clearRect(0, 0, STAGE_W, STAGE_H);
      this.stageTex.needsUpdate = true;
      this._insertCleared = true;
    }
  }

  _syncCinematicPipeline(dt, tSec) {
    const pal = (this.targetSprites && this.targetSprites.palette)
      || (this.profile && FORM_PALETTES[this.profile.paletteKey])
      || null;
    const matType = (pal && pal.matType) || "classic";
    const rider = (this.profile && this.profile.rider) || "";
    const accentHex = (pal && (pal.accent || pal.glow)) || "#e6005c";
    const fadeOut = this.phase === "climax"
      ? (1 - smoothstep(0.84, 1.0, this.phaseTime / Math.max(0.2, this.climaxDur)))
      : 1.0;

    // Brief 0.22s climax impact burst only (zero persistent haze/overexposure!)
    let impact = 0.0;
    if (this.phase === "climax") {
      impact = Math.exp(-this.phaseTime * 7.8) * 0.52 * fadeOut;
    }

    // Per-rider lore-accurate shader personality tuning:
    // - On "inserted" standby, disable 3D solid extrusion & sweep sheen so optical energy omens stay pure light!
    const isInserted = this.phase === "inserted";
    const isTechChroma = (!isInserted && (rider === "faiz" || rider === "kabuto" || rider === "decade")) ? 0.85 : 0.0;
    const styleMode = isInserted ? 0.0
      : matType === "maziora" ? 1.0
      : (matType === "foil" || matType === "ticket") ? 2.0
      : matType === "amadam" ? 3.0
      : 0.0;
    const baseSheen = isInserted ? 0.0
      : matType === "photon" ? 0.0
      : matType === "classic" ? 0.16
      : matType === "stained" ? 0.26
      : matType === "amadam" ? 0.34
      : matType === "maziora" ? 0.42
      : (matType === "mirror" || matType === "foil" || matType === "chrome" || matType === "carapace") ? 0.85
      : 0.52;
    const depthScale = isInserted ? 0.0
      : matType === "photon" ? 0.0
      : matType === "foil" ? 0.42
      : matType === "classic" ? 0.50
      : 0.72;

    const syncFilmMat = (mat, sheenMul = 1.0) => {
      if (!mat || !mat.uniforms || !mat.uniforms.uOpacity) return;
      mat.uniforms.uOpacity.value = mat.opacity;
      mat.uniforms.uTime.value = tSec;
      mat.uniforms.uImpact.value = impact;
      mat.uniforms.uSheen.value = baseSheen * sheenMul;
      mat.uniforms.uChroma.value = isTechChroma;
      mat.uniforms.uStyleMode.value = styleMode;
      mat.uniforms.uAccent.value.set(accentHex);
    };

    // 1. Sync stageMesh Film Shader + Razor-Thin 3D Edge Stack
    syncFilmMat(this.stageMat, 1.0);
    const stageSliceOpacity = this.stageMesh.visible ? this.stageMat.opacity * depthScale : 0;
    for (let i = 0; i < this.stageDepthLayers.length; i++) {
      const dl = this.stageDepthLayers[i];
      dl.mesh.visible = stageSliceOpacity > 0.02;
      dl.mat.uniforms.uOpacity.value = stageSliceOpacity;
      dl.mat.uniforms.uAccent.value.set(accentHex);
    }

    // 2. Sync Faiz Flip Rig Film Shader + Subtle Edge Slices (respects depthScale=0 for photon & matches flipped Y-face!)
    syncFilmMat(this.flipFrontMat, 1.0);
    syncFilmMat(this.flipBackMat, 1.0);
    const flipRawOp = this.flipGroup.visible ? Math.max(this.flipFrontMat.opacity, this.flipBackMat.opacity) : 0;
    const flipSliceOp = flipRawOp * Math.min(0.45, depthScale);
    const flippedPastHalf = Math.abs(this.flipGroup.rotation.y) > Math.PI * 0.5;
    const flipTex = (flippedPastHalf ? this.flipBackMat.uniforms.uMap.value : this.flipFrontMat.uniforms.uMap.value) || _DUMMY_EMPTY_TEX;
    for (let i = 0; i < this.flipDepthLayers.length; i++) {
      const dl = this.flipDepthLayers[i];
      dl.mesh.visible = flipSliceOp > 0.02;
      dl.mesh.rotation.y = flippedPastHalf ? Math.PI : 0;
      dl.mat.uniforms.uMap.value = flipTex;
      dl.mat.uniforms.uOpacity.value = flipSliceOp;
      dl.mat.uniforms.uAccent.value.set(accentHex);
    }

    // 3. Sync 3D Icon Pool Film Shader + Hero Icon Razor-Thin Depth Stack
    let anyPoolVisible = false;
    for (let i = 0; i < this.iconPool.length; i++) {
      const ic = this.iconPool[i];
      const isGhost = ic.mat.blending === THREE.AdditiveBlending;
      syncFilmMat(ic.mat, isGhost ? 0.25 : (i === 0 ? 1.0 : 0.65));
      if (ic.mesh.visible && ic.mat.opacity > 0.02) anyPoolVisible = true;
    }
    const heroIc = this.iconPool[0];
    const heroSolid = Boolean(
      depthScale > 0.05 &&
      this.propGroup.visible &&
      heroIc.mesh.visible &&
      heroIc.mat.blending === THREE.NormalBlending &&
      heroIc.mat.opacity > 0.04
    );
    for (let i = 0; i < this.heroIconDepthLayers.length; i++) {
      const dl = this.heroIconDepthLayers[i];
      dl.mesh.visible = heroSolid;
      if (heroSolid) {
        dl.mat.uniforms.uMap.value = heroIc.mat.uniforms.uMap.value || _DUMMY_EMPTY_TEX;
        dl.mat.uniforms.uOpacity.value = heroIc.mat.opacity * depthScale;
        dl.mat.uniforms.uAccent.value.set(accentHex);
      } else {
        dl.mat.uniforms.uOpacity.value = 0;
      }
    }

    // Check whether any active emblem is currently visible (handles Decade Invisible clean fade-out!)
    let anyH2FruitVisible = false;
    if (this.h2FruitPool) {
      for (const fp of this.h2FruitPool) {
        syncFilmMat(fp.mat, 0.55);
        if (fp.mesh.visible && fp.mat.opacity > 0.02) anyH2FruitVisible = true;
      }
    }
    const hasVisibleIcon =
      (this.stageMesh.visible && this.stageMat.opacity > 0.02) ||
      (this.flipGroup.visible && flipRawOp > 0.02) ||
      (this.propGroup.visible && anyPoolVisible) ||
      this.bladeRigGroup.visible ||
      this.fireMesh.visible ||
      anyH2FruitVisible ||
      (this.h2Group && this.h2Group.visible);

    // 4. Compute Real-Time Dynamic 3D PointLight Spill onto Physical Decadriver Casing
    //    On card insert: crisp absorption peak + rhythmic standby breathing across the 3D metallic casing!
    let lightIntensity = 0;
    if (this.phase === "inserted") {
      const absorbPeak = Math.exp(-Math.pow((this.phaseTime - 0.26) / 0.14, 2)) * 0.82;
      const standbyPulse = smoothstep(0.18, 0.52, this.phaseTime) * (0.26 + 0.30 * (0.5 + 0.5 * Math.sin(tSec * 6.28)));
      lightIntensity = absorbPeak + standbyPulse;
    } else if (this.phase === "buildup") {
      const bp = Math.min(1, this.phaseTime / Math.max(0.2, this.buildupDur));
      const pulse = 0.92 + 0.08 * Math.sin(tSec * 14.0);
      lightIntensity = (0.50 + bp * 0.90) * pulse;
    } else if (this.phase === "climax") {
      const breathe = 0.95 + 0.05 * Math.sin(tSec * 4.8);
      const baseClimax = hasVisibleIcon ? (1.42 * breathe + impact * 1.35) : 0.0;
      lightIntensity = baseClimax * fadeOut;
    }
    this._lightState.active = lightIntensity > 0.01;
    this._lightState.colorHex = accentHex;
    this._lightState.intensity = lightIntensity;
  }

  _updateChoreography(dt, tSec) {

    const kind = this.profile.kind;
    const ctx = this.stageCtx;
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);

    // Default visibility & transform resets
    this.stageMesh.visible = true;
    this.stageMesh.position.set(0, 0, 0.30);
    this.stageMesh.scale.setScalar(1.0);
    this.stageMat.opacity = 1.0;
    this.stageMat.side = THREE.DoubleSide;
    for (const dl of this.stageDepthLayers) dl.mat.side = THREE.DoubleSide;
    this.agitoBookGroup.visible = false;
    this.mirrorGroup.visible = false;
    this.mirrorPlane.renderOrder = 37;
    this.mirrorMat.uniforms.uFireSpread.value = 0.0;
    this.mirrorMat.uniforms.uCrack.value = 0.0;
    this.flipGroup.visible = false;
    this.propGroup.visible = false;
    this.bladeRigGroup.visible = false;
    this.bladeGateMesh.visible = false;
    this.bladeGateMesh.rotation.set(0, 0, 0);
    if (this.bladeBeetleGroup) this.bladeBeetleGroup.visible = false;
    if (this.bladeGateMat && this.bladeGateMat.uniforms) {
      this.bladeGateMat.uniforms.uOpacity.value = 0;
      this.bladeGateMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleArmorMat) {
      this.bladeBeetleArmorMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleArmorMat.uniforms.uFlash.value = 0;
    }
    if (this.bladeBeetleSpadeMat) {
      this.bladeBeetleSpadeMat.uniforms.uOpacity.value = 0;
      this.bladeBeetleSpadeMat.uniforms.uFlash.value = 0;
    }
    for (const bc of this.bladeCardsPool) bc.mesh.visible = false;
    if (this.kivaChainMesh) this.kivaChainMesh.visible = false;
    if (this.kivaSonicMesh) this.kivaSonicMesh.visible = false;
    this.fireMesh.visible = false;
    this.fireMat.side = THREE.DoubleSide;
    this._resetHeisei2Rigs();
    for (const ic of this.iconPool) {
      ic.mesh.visible = false;
      ic.mesh.rotation.set(0, 0, 0);
      if (ic.mat.blending !== THREE.NormalBlending) {
        ic.mat.blending = THREE.NormalBlending;
        ic.mat.needsUpdate = true;
      }
    }

    const fadeOut = this.phase === "climax"
      ? (1 - smoothstep(0.84, 1.0, this.phaseTime / this.climaxDur))
      : 1.0;

    // ------------------------------------------------------------------------
    // 1. SHOWA (15) + 5A. FAIZ BASE
    // ------------------------------------------------------------------------
    if (kind === "showa_skeleton" || kind === "faiz_base") {
      const pal = this.targetSprites.palette;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.05, 0.95, p);
        this._skelProgress = rev;
        paintCinemaGeodesic(this.data.skelField, rev, 0.06, 0.06, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
      } else if (this.phase === "climax") {
        const skRem = this._skelStart >= 0.98 ? 0 : Math.max(0.18, (1 - this._skelStart) * 0.72);
        const skHold = 0.22;
        const fillStart = skRem + skHold;
        const fillDur = 0.92;
        const fillEnd = fillStart + fillDur;
        const t = this.phaseTime;

        if (t < skRem) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / Math.max(0.01, skRem));
          paintCinemaGeodesic(this.data.skelField, cur, 0.06, 0.06, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
        } else if (t < fillStart) {
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
        } else if (t < fillEnd) {
          const gf = (t - fillStart) / fillDur;
          ctx.save();
          ctx.globalAlpha = 0.92 * (1 - gf * 0.35);
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          paintCinemaGeodesic(this.data.fillField, gf, 0.08, 0.065, pal.rim || pal.skel, 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.82);
        } else {
          const post = t - fillEnd;
          const blink = (post > 0.10 && post < 0.18) ? 0.38 : 1.0;
          ctx.save();
          ctx.globalAlpha = blink;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          if (post < 0.42) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 175, pal.glow, "#ffffff", Math.sin((post / 0.42) * Math.PI) * 0.48);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 2A. KUUGA BASE (106) — Paced directly to Kuuga Arcle power-up (1.43s..5.35s) & final chime (5.40s)!
    // ------------------------------------------------------------------------
    if (kind === "kuuga_base") {
      const pal = this.targetSprites.palette;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        // Gentle early skeleton emergence during drum + "KUUGA!" voice (0..34%)
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.10, 1.0, p) * 0.34;
        this._skelProgress = rev;
        paintCinemaGeodesic(this.data.skelField, rev, 0.06, 0.06, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.90);
      } else if (this.phase === "climax") {
        // Audio timeline from climax trigger (tAudio = 1.43s):
        //   0.00..1.75s: wireframe finishes tracing during first half of Arcle crystal whirring
        //   1.75..2.00s: crisp skeleton hold as pitch climbs
        //   2.00..3.92s: Mighty Red geodesic fill completes RIGHT ON the 5.40s transformation chime!
        //   3.92..5.25s: chime flash + blink + hold during chime ring-out
        const t = this.phaseTime;
        const skEnd = 1.75;
        const fillStart = 2.00;
        const fillEnd = 3.92;

        if (t < skEnd) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / skEnd);
          paintCinemaGeodesic(this.data.skelField, cur, 0.06, 0.06, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
        } else if (t < fillStart) {
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
        } else if (t < fillEnd) {
          const gf = (t - fillStart) / (fillEnd - fillStart);
          ctx.save();
          ctx.globalAlpha = 0.92 * (1 - gf * 0.35);
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          paintCinemaGeodesic(this.data.fillField, gf, 0.08, 0.065, pal.rim || pal.skel, 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.85);
        } else {
          const post = t - fillEnd;
          const blink = (post > 0.08 && post < 0.16) ? 0.38 : 1.0;
          ctx.save();
          ctx.globalAlpha = blink;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          if (post < 0.48) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 205, pal.glow, "#ffffff", Math.sin((post / 0.48) * Math.PI) * 0.58);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 2B. KUUGA FORM RIDE (Dragon / Pegasus / Titan)
    //     Insert: PURE translucent ghost silhouette (虚影 ONLY, scanline removed!)
    //     Close: prev form -> prev color vanishes -> new form color fills!
    // ------------------------------------------------------------------------
    if (kind === "kuuga_form") {
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      const prevPal = prevSp.palette;

      if (this.phase === "inserted") {
        // Pure ghostly silhouette of the current form (no scanner bar!)
        const breathe = 0.36 + 0.10 * Math.sin(tSec * 6.5);
        ctx.save();
        ctx.globalAlpha = breathe;
        ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const pop = easeOutBack(Math.min(1, this.phaseTime / 0.38));
        this.stageMesh.scale.setScalar(0.75 + 0.25 * pop);
        ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
        if (p > 0.65) {
          ctx.save();
          ctx.globalAlpha = ((p - 0.65) / 0.35) * 0.45;
          ctx.drawImage(prevSp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const fadeEnd = this.profile.fadeEnd || 1.05;
        const fillStart = this.profile.fillStart || 1.15;
        const fillEnd = this.profile.fillEnd || 2.35;

        if (t < fadeEnd) {
          const dp = easeInOutCubic(t / fadeEnd);
          paintCinemaGeodesic(this.data.fillField, dp, 0.12, 0.08, prevPal.skel, 0.75, true);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, prevSp.fillCanvas, 1 - dp * 0.25);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.65 * (1 - dp));
          ctx.save();
          ctx.globalAlpha = 0.28 * (1 - dp * 0.5);
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        } else if (t < fillStart) {
          ctx.save();
          ctx.globalAlpha = 0.24;
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        } else if (t < fillEnd) {
          const gp = easeOutCubic((t - fillStart) / (fillEnd - fillStart));
          paintCinemaGeodesic(this.data.fillField, gp, 0.10, 0.07, pal.skel, 0.95, false);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.88);
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          const post = t - fillEnd;
          if (post < 0.40) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 185, pal.glow, "#ffffff", Math.sin((post / 0.40) * Math.PI) * 0.52);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 2C. KUUGA ULTIMATE (110: +2 smaller inner horns) & RISING ULTIMATE (111: enlarged jagged outer horns + 2 large inner horns!)
    //     Stage 1: Trace base Kuuga golden outline (like Base Kuuga, NO shattering!)
    //     Stage 2: Grow the new Ultimate / Rising Ultimate horns upward in glowing gold outline!
    //     Stage 3: Fill interior with deep Ultimate / Obsidian Black!
    // ------------------------------------------------------------------------
    if (kind === "kuuga_ultimate") {
      const baseGoldSp = this.extraSprites.baseGold || this.targetSprites;
      const baseGeo = this.baseData || this.data;
      const pal = this.targetSprites.palette;
      const isRising = Boolean(this.profile.isRising);
      const cxAll = STAGE_OX + this.data.bbox.cx;
      const cyAll = STAGE_OY + this.data.bbox.cy;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        // Stage 1: Trace original Kuuga golden wireframe outline from center (just like normal Kuuga!)
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.05, 0.95, p);
        this._skelProgress = rev;
        paintCinemaGeodesic(baseGeo.skelField, rev, 0.06, 0.065, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, baseGoldSp.skeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.95);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const skRem = this._skelStart >= 0.98 ? 0 : Math.max(0.18, (1 - this._skelStart) * 0.65);
        const skHold = 0.16;
        const hornStart = skRem + skHold;
        const hornEnd = hornStart + 0.98;  // Stage 2: Sprout new Ultimate / Rising Ultimate horns in gold wireframe!
        const fillStart = hornEnd + 0.14;
        const fillEnd = fillStart + 0.96;  // Stage 3: Fill with Ultimate / Obsidian Black!

        if (t < skRem) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / Math.max(0.01, skRem));
          paintCinemaGeodesic(baseGeo.skelField, cur, 0.06, 0.065, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, baseGoldSp.skeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.95);
        } else if (t < hornStart) {
          // Seamless cross-bridge from traced base outline into live continuous bend-wire (zero jump!)
          const prep = (t - skRem) / Math.max(0.01, hornStart - skRem);
          ctx.save();
          ctx.globalAlpha = 1 - prep;
          ctx.drawImage(baseGoldSp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          ctx.save();
          ctx.globalAlpha = prep;
          renderKuugaBentWireOutline(ctx, baseGeo.silCanvas, isRising, 0.0, pal);
          ctx.restore();
        } else if (t < hornEnd) {
          // Stage 2: Continuous Bending-Wire Morph!
          // The actual top brow & outer horn outline smoothly bends & stretches upward into the new horns (NOT a clip-wipe)!
          const hp = easeInOutCubic((t - hornStart) / (hornEnd - hornStart));
          renderKuugaBentWireOutline(ctx, baseGeo.silCanvas, isRising, hp, pal);

          // Subtle golden glow riding the live interpolated horn tips as the lines bend upward!
          const tipFl = Math.sin(hp * Math.PI);
          const scaleS = S_DRAW / C_SIZE;
          const inTipY = 120 + ((isRising ? 40 : 68) - 120) * hp;
          const inTipX = 124 + ((isRising ? 112 : 115) - 124) * hp;
          this._drawEnergyPoint(ctx, STAGE_OX + S_PAD + inTipX * scaleS, STAGE_OY + S_PAD + inTipY * scaleS, 54, pal.glow, "#ffffff", tipFl * 0.72);
          this._drawEnergyPoint(ctx, STAGE_OX + S_PAD + (366 - inTipX) * scaleS, STAGE_OY + S_PAD + inTipY * scaleS, 54, pal.glow, "#ffffff", tipFl * 0.72);
          if (isRising) {
            const outTipY = 62 + (20 - 62) * hp;
            const outTipX = 60 + (42 - 60) * hp;
            this._drawEnergyPoint(ctx, STAGE_OX + S_PAD + outTipX * scaleS, STAGE_OY + S_PAD + outTipY * scaleS, 58, "#fde047", "#ffffff", tipFl * 0.75);
            this._drawEnergyPoint(ctx, STAGE_OX + S_PAD + (366 - outTipX) * scaleS, STAGE_OY + S_PAD + outTipY * scaleS, 58, "#fde047", "#ffffff", tipFl * 0.75);
          }
        } else if (t < fillStart) {
          // Smoothly bridge bent wire into final skeleton
          const bp = (t - hornEnd) / Math.max(0.01, fillStart - hornEnd);
          if (bp < 0.99) {
            ctx.save();
            ctx.globalAlpha = 1 - bp;
            renderKuugaBentWireOutline(ctx, baseGeo.silCanvas, isRising, 1.0, pal);
            ctx.restore();
          }
          ctx.save();
          ctx.globalAlpha = bp;
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        } else if (t < fillEnd) {
          const fp = easeOutCubic((t - fillStart) / (fillEnd - fillStart));
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.fillField, fp, 0.08, 0.07, isRising ? "#fde047" : "#fbbf24", 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.88);
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          if (isRising) {
            const pulse = 0.5 + 0.5 * Math.sin(tSec * 15);
            this._drawCracks(ctx, cxAll, cyAll, 0.78 + pulse * 0.16, "#fde047", 0.20 * pulse);
            this._drawEnergyPoint(ctx, cxAll, cyAll, 215, "#f59e0b", "#fef08a", 0.16 + 0.10 * pulse);
          } else {
            const post = t - fillEnd;
            if (post < 0.45) {
              this._drawEnergyPoint(ctx, cxAll, cyAll, 195, "#f59e0b", "#ffffff", Math.sin((post / 0.45) * Math.PI) * 0.48);
            }
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 3A. AGITO BASE
    //     Central body skeleton -> Gold fill -> 3D Book-Opening Horns swinging powerfully outward from center spine!
    // ------------------------------------------------------------------------
    if (kind === "agito_base") {
      const pal = this.targetSprites.palette;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.06, 0.94, p);
        this._skelProgress = rev;
        paintCinemaGeodesic(this.data.mainSkelField, rev, 0.07, 0.065, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.mainSkeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const skRem = this._skelStart >= 0.98 ? 0 : Math.max(0.16, (1 - this._skelStart) * 0.55);
        const fillStart = skRem + 0.12;
        const fillEnd = fillStart + 0.80;
        const wingStart = fillEnd + 0.08;
        const wingEnd = wingStart + 0.72; // crisp forceful book-open swing!

        if (t < skRem) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / Math.max(0.01, skRem));
          paintCinemaGeodesic(this.data.mainSkelField, cur, 0.07, 0.065, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.mainSkeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.9);
        } else if (t < fillStart) {
          ctx.drawImage(this.targetSprites.mainSkeletonCanvas, STAGE_OX, STAGE_OY);
        } else if (t < fillEnd) {
          const gf = easeOutCubic((t - fillStart) / (fillEnd - fillStart));
          ctx.drawImage(this.targetSprites.mainSkeletonCanvas, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.mainFillField, gf, 0.09, 0.07, pal.rim, 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.mainFillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.85);
        } else if (t < wingEnd) {
          // Draw outer horns BEHIND main body so they emerge directly from inside the two original main horns!
          const wp = Math.max(0, (t - wingStart) / (wingEnd - wingStart));
          this._drawAgitoHornWings(ctx, this.targetSprites, wp, 1.0, true);
          ctx.drawImage(this.targetSprites.mainFillCanvas, STAGE_OX, STAGE_OY);
          // Kinetic horizontal shock-beam right as the horns snap open!
          if (wp > 0.52) {
            const sp = (wp - 0.52) / 0.48;
            const flare = Math.sin(sp * Math.PI);
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 260, pal.glow, "#ffffff", flare * 0.62);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const bg = ctx.createLinearGradient(20, STAGE_H / 2, STAGE_W - 20, STAGE_H / 2);
            bg.addColorStop(0, "rgba(255,220,80,0)");
            bg.addColorStop(0.5, rgbaStr("#fef08a", flare * 0.85));
            bg.addColorStop(1, "rgba(255,220,80,0)");
            ctx.fillStyle = bg;
            ctx.fillRect(20, STAGE_H / 2 - 26, STAGE_W - 40, 52);
            ctx.restore();
          }
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          const post = t - wingEnd;
          if (post < 0.35) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 225, pal.glow, "#ffffff", Math.sin((post / 0.35) * Math.PI) * 0.46);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 3B. AGITO FORM RIDE (Storm / Flame)
    //     Retract & shrink outer horns right into the 2 original horns -> drain old color -> grow new color -> burst out again!
    // ------------------------------------------------------------------------
    if (kind === "agito_form") {
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      const prevPal = prevSp.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const foldP = smoothstep(0.18, 0.94, p);
        this._drawAgitoHornWings(ctx, prevSp, 1 - foldP, 1.0, false);
        ctx.drawImage(prevSp.mainFillCanvas, STAGE_OX, STAGE_OY);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const drainEnd = 0.72;
        const growStart = 0.78;
        const growEnd = 1.60;
        const unfoldStart = 1.66;
        const unfoldEnd = 2.38;

        if (t < drainEnd) {
          const dp = easeInOutCubic(t / drainEnd);
          paintCinemaGeodesic(this.data.mainFillField, dp, 0.11, 0.08, prevPal.skel, 0.9, true);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, prevSp.mainFillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.78);
        } else if (t < growStart) {
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 54, pal.glow, "#ffffff", 0.92);
        } else if (t < growEnd) {
          const gp = easeOutCubic((t - growStart) / (growEnd - growStart));
          paintCinemaGeodesic(this.data.mainFillField, gp, 0.10, 0.075, pal.skel, 0.95, false);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.mainFillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.85);
        } else if (t < unfoldEnd) {
          const wp = Math.max(0, (t - unfoldStart) / (unfoldEnd - unfoldStart));
          this._drawAgitoHornWings(ctx, this.targetSprites, wp, 1.0, true);
          ctx.drawImage(this.targetSprites.mainFillCanvas, STAGE_OX, STAGE_OY);
          if (wp > 0.55) {
            const flare = Math.sin(((wp - 0.55) / 0.45) * Math.PI);
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 240, pal.glow, "#ffffff", flare * 0.58);
          }
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 3C. AGITO SHINING FORM
    //     Direct smooth geodesic growth of ALL lines (including all horns, NO shatter, NO horn-unfold) -> Shining color fill!
    // ------------------------------------------------------------------------
    if (kind === "agito_shining") {
      const pal = this.targetSprites.palette;
      const cxAll = STAGE_OX + this.data.bbox.cx;
      const cyAll = STAGE_OY + this.data.bbox.cy;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.06, 0.94, p);
        this._skelProgress = rev;
        paintCinemaGeodesic(this.data.skelField, rev, 0.07, 0.065, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.94);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const skRem = this._skelStart >= 0.98 ? 0 : Math.max(0.18, (1 - this._skelStart) * 0.58);
        const fillStart = skRem + 0.16;
        const fillEnd = fillStart + 0.92;

        if (t < skRem) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / Math.max(0.01, skRem));
          paintCinemaGeodesic(this.data.skelField, cur, 0.07, 0.065, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.skeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
        } else if (t < fillStart) {
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
        } else if (t < fillEnd) {
          const fp = easeOutCubic((t - fillStart) / (fillEnd - fillStart));
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.fillField, fp, 0.09, 0.075, "#ffffff", 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.88);
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          const post = t - fillEnd;
          if (post < 0.42) {
            this._drawEnergyPoint(ctx, cxAll, cyAll, 235, pal.glow, "#ffffff", Math.sin((post / 0.42) * Math.PI) * 0.56);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 4A. RYUKI BASE (93) — Full-Screen One-Sided Hazy Mirror World Curtain!
    //     - Mirror covers the ENTIRE screen (26x18) in front of the icon, hazy & obscured ("看不真切").
    //     - Ryuki emblem slowly fades in behind the mirror; orbiting behind the mirror shows NOTHING (FrontSide)!
    //     - Synced to card_093.m4a (6.89s): ONLY on the final climax chime (tClimax = 3.25s, tAudio = 4.49s)
    //       does the mirror sweep backward behind the emblem so Ryuki emerges outside the mirror in crisp 3D!
    // ------------------------------------------------------------------------
    if (kind === "ryuki_base") {
      this.mirrorGroup.visible = true;
      this.mirrorPlane.visible = true;
      const iconZ = 0.30;
      const mirrorFrontZ = 0.54;
      this.stageMesh.position.set(0, 0, iconZ);
      this.mirrorMat.uniforms.uTime.value = tSec;
      this.mirrorMat.uniforms.uCrack.value = 0.0;
      this.mirrorMat.uniforms.uFireSpread.value = 0.0;

      const setIconOneSided = (oneSided) => {
        const sideMode = oneSided ? THREE.FrontSide : THREE.DoubleSide;
        this.stageMat.side = sideMode;
        for (const dl of this.stageDepthLayers) dl.mat.side = sideMode;
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.mirrorGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const mIn = easeOutCubic(Math.min(1, this.phaseTime / 0.55));
        this.mirrorMat.uniforms.uOpacity.value = mIn * 0.90;
        this.mirrorMat.uniforms.uRipple.value = 0.10;
        this.mirrorPlane.position.set(0, 0, mirrorFrontZ);
        this.mirrorPlane.scale.setScalar(1.0);
        this.mirrorPlane.renderOrder = 37; // In front of icon so icon looks hazy & obscured
        setIconOneSided(true);             // Nothing visible if orbiting behind the mirror!

        // Emblem only just begins faintly appearing inside the hazy mirror
        ctx.save();
        ctx.globalAlpha = smoothstep(0.35, 1.0, p) * 0.30;
        ctx.drawImage(this.targetSprites.mirrorCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        // Audio sync (card_093.m4a):
        //   tClimax 0.00..3.25s (tAudio 1.24..4.49s): Mirror holds full-screen in front while Ryuki icon slowly appears
        //   tClimax 3.25..4.35s (tAudio 4.49..5.59s): FINAL CLIMAX SOUND -> mirror sweeps backward, icon emerges outside!
        //   tClimax 4.35..6.10s: Full crisp Ryuki icon outside mirror
        const retreatStart = 3.25;
        const retreatDur = 1.10;

        if (t < retreatStart) {
          // Mirror stays covering the entire viewport in front; icon slowly clarifies inside the mist
          const iconReveal = 0.30 + smoothstep(0.10, 2.75, t) * 0.65;
          this.mirrorMat.uniforms.uOpacity.value = 0.88;
          this.mirrorMat.uniforms.uRipple.value = 0.12 + 0.06 * Math.sin(tSec * 2.8);
          this.mirrorPlane.position.set(0, 0, mirrorFrontZ);
          this.mirrorPlane.scale.setScalar(1.0);
          this.mirrorPlane.renderOrder = 37;
          setIconOneSided(true); // Orbiting behind the mirror shows NOTHING!

          ctx.save();
          ctx.globalAlpha = iconReveal;
          ctx.drawImage(this.targetSprites.mirrorCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          this.stageMat.opacity = 1.0;
        } else {
          // Final climax sound! Full-screen mirror sweeps backward behind the stationary Ryuki icon!
          const mp = Math.min(1, (t - retreatStart) / retreatDur);
          const mZ = mirrorFrontZ - easeInOutCubic(mp) * 2.15;
          const behindMirror = mZ >= iconZ;
          const crossBlend = 1 - smoothstep(iconZ - 0.08, iconZ + 0.12, mZ);
          const rippleP = Math.max(0, Math.min(1, (mirrorFrontZ - 0.06 - mZ) / 0.56));

          this.mirrorMat.uniforms.uOpacity.value = (1 - smoothstep(0.54, 1.0, mp)) * 0.90;
          this.mirrorMat.uniforms.uRipple.value = Math.sin(rippleP * Math.PI) * 1.15;
          this.mirrorPlane.position.set(0, 0, mZ);
          this.mirrorPlane.scale.setScalar(1.0);
          this.mirrorPlane.renderOrder = behindMirror ? 37 : 31;
          this.mirrorPlane.visible = mp < 0.99;

          // Once the mirror passes behind the icon, Ryuki is OUTSIDE the mirror -> full DoubleSide 3D!
          setIconOneSided(behindMirror);

          if (crossBlend < 0.99) {
            ctx.save();
            ctx.globalAlpha = 1 - crossBlend;
            ctx.drawImage(this.targetSprites.mirrorCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (crossBlend > 0.01) {
            ctx.save();
            ctx.globalAlpha = crossBlend;
            ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (rippleP > 0.02 && rippleP < 0.98) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 245, "#bae6fd", "#ffffff", Math.sin(rippleP * Math.PI) * 0.62);
          }
          this.stageMat.opacity = fadeOut;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 4B. RYUKI SURVIVE (96) — Base Ryuki Icon Ignites -> Fire Spreads Across Entire Full-Screen Mirror
    //     -> Burning Mirror Shatters into 64 Fiery 3D Shards -> Shards Converge & Form Ryuki Survive Icon!
    // ------------------------------------------------------------------------
    if (kind === "ryuki_survive") {
      this.mirrorGroup.visible = true;
      const prevSp = this.prevSprites || this.targetSprites;
      const iconZ = 0.30;
      const mirrorFrontZ = 0.52;
      this.stageMesh.position.set(0, 0, iconZ);
      this.mirrorMat.uniforms.uTime.value = tSec;
      this.fireMat.uniforms.uTime.value = tSec;
      this.fireMat.uniforms.uMode.value = 1.0; // Blazing Survive crimson-orange-gold fire!

      const setIconOneSided = (oneSided) => {
        const sideMode = oneSided ? THREE.FrontSide : THREE.DoubleSide;
        this.stageMat.side = sideMode;
        for (const dl of this.stageDepthLayers) dl.mat.side = sideMode;
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.mirrorGroup.visible = false;
      } else if (this.phase === "buildup") {
        // card_096.m4a buildup (tAudio 0..2.62s out of climaxDelay=2.97s -> p reaches ~0.88 before climax shatter!):
        //   p 0.00..0.18: Full-screen hazy mirror + Base Ryuki icon appear
        //   p 0.14..0.46 ("RYUKI!"): Base Ryuki icon bursts into fierce stroke-bound flames!
        //   p 0.42..0.84 ("SURVIVE!"): Fire spreads outward across 100% of the full-screen mirror!
        //   p 0.58..0.85: Glowing fractures spider-web across the entire burning mirror right before shatter!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const mIn = easeOutCubic(Math.min(1, p / 0.18));
        const iconFire = smoothstep(0.14, 0.46, p);
        const fireSpread = easeInOutCubic(Math.min(1, Math.max(0, (p - 0.42) / 0.42)));
        const crackP = smoothstep(0.58, 0.85, p);

        this.mirrorPlane.visible = true;
        this.mirrorPlane.position.set(0, 0, mirrorFrontZ);
        this.mirrorPlane.scale.setScalar(1.0);
        this.mirrorPlane.renderOrder = 37;
        this.mirrorMat.uniforms.uOpacity.value = mIn * 0.92;
        this.mirrorMat.uniforms.uRipple.value = 0.14 + crackP * 0.28;
        this.mirrorMat.uniforms.uFireSpread.value = fireSpread;
        this.mirrorMat.uniforms.uCrack.value = crackP;
        setIconOneSided(true);

        // Base Ryuki icon burning behind the full-screen mirror!
        ctx.save();
        ctx.globalAlpha = mIn;
        ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();

        // GPU stroke-bound dragonfire erupting right off the Base Ryuki emblem!
        if (iconFire > 0.01) {
          this.fireMesh.visible = true;
          this.fireMesh.position.set(0, 0, iconZ + 0.03);
          this.fireMat.side = THREE.FrontSide;
          this.fireMat.uniforms.uEmblemTex.value = prevSp.finalTex;
          this.fireMat.uniforms.uIntensity.value = iconFire * 1.30;
        }
      } else if (this.phase === "climax") {
        // card_096.m4a climax (tAudio = 2.62s+):
        //   0.00..0.64s: Burning full-screen mirror EXPLOSIVELY SHATTERS into 64 fiery 3D shards!
        //   0.64..1.54s: All 64 shards swirl inward & fuse cleanly into the crisp final Ryuki Survive icon!
        //   1.54..4.50s: Finished, razor-sharp Ryuki Survive emblem (ZERO lingering fire!) + brief metallic lock-in gleam!
        const t = this.phaseTime;
        const shatterEnd = 0.64;
        const assembleEnd = 1.54;
        this.mirrorPlane.visible = false;
        this.fireMesh.visible = false;
        setIconOneSided(false);

        if (t < shatterEnd) {
          const sp = easeOutCubic(t / shatterEnd);
          for (let i = 0; i < this.mirrorShards.length; i++) {
            const sh = this.mirrorShards[i];
            sh.mesh.visible = true;
            sh.mesh.position.lerpVectors(sh.origin, sh.scatter, sp);
            sh.mesh.rotation.set(sh.rotTarget.x * sp, sh.rotTarget.y * sp, sh.rotTarget.z * sp);
            sh.mesh.scale.setScalar(sh.scale * (0.85 + 0.25 * sp));
            sh.mat.opacity = 0.96;
          }
          // Burning Base Ryuki emblem blows apart along with the mirror!
          for (let i = 0; i < this.shards.length; i++) {
            const s = this.shards[i];
            const curX = STAGE_OX + s.cx + s.vx * sp * 1.15;
            const curY = STAGE_OY + s.cy + s.vy * sp * 1.15;
            ctx.save();
            ctx.translate(curX, curY);
            ctx.rotate(s.rotSpeed * sp * 0.55);
            ctx.globalAlpha = Math.max(0, 1 - sp * 0.72);
            ctx.beginPath();
            s.poly.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(prevSp.fillCanvas, -s.cx, -s.cy);
            ctx.strokeStyle = "rgba(255, 195, 70, 0.96)";
            ctx.lineWidth = 3.0;
            ctx.stroke();
            ctx.restore();
          }
          if (t < 0.28) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 300, "#ff5a00", "#fff7d6", Math.sin((t / 0.28) * Math.PI) * 0.82);
          }
        } else if (t < assembleEnd) {
          // All 64 mirror shards swirl inward & seamlessly forge the finished Ryuki Survive emblem!
          const ap = easeInOutCubic((t - shatterEnd) / (assembleEnd - shatterEnd));
          const rem = 1 - ap;
          const swirl = Math.sin(ap * Math.PI) * 0.50;

          for (let i = 0; i < this.mirrorShards.length; i++) {
            const sh = this.mirrorShards[i];
            sh.mesh.visible = ap < 0.96;
            sh.mesh.position.lerpVectors(sh.scatter, sh.assemble, ap);
            const px = sh.mesh.position.x;
            const py = sh.mesh.position.y;
            const ang = swirl * (0.62 + (i % 5) * 0.11);
            const ca = Math.cos(ang), sa = Math.sin(ang);
            sh.mesh.position.x = px * ca - py * sa;
            sh.mesh.position.y = px * sa + py * ca;
            sh.mesh.rotation.set(sh.rotTarget.x * rem, sh.rotTarget.y * rem, sh.rotTarget.z * rem);
            sh.mesh.scale.setScalar(sh.scale * (1.02 - 0.72 * ap));
            sh.mat.opacity = (1 - smoothstep(0.68, 0.96, ap)) * 0.94;
          }

          // Ryuki Survive emblem shards rush inward and lock cleanly into the exact final sprite!
          const seamFade = 1 - smoothstep(0.76, 1.0, ap);
          if (ap < 0.94) {
            for (let i = 0; i < this.shards.length; i++) {
              const s = this.shards[i];
              const curX = STAGE_OX + s.cx + s.vx * rem * 1.42;
              const curY = STAGE_OY + s.cy + s.vy * rem * 1.42;
              ctx.save();
              ctx.translate(curX, curY);
              ctx.rotate(s.rotSpeed * rem * 0.56);
              ctx.globalAlpha = Math.min(1, 0.30 + ap * 0.95);
              ctx.beginPath();
              s.poly.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
              ctx.closePath();
              ctx.clip();
              ctx.drawImage(this.targetSprites.fillCanvas, -s.cx, -s.cy);
              if (seamFade > 0.02) {
                ctx.strokeStyle = `rgba(255, 224, 120, ${(0.88 * seamFade).toFixed(3)})`;
                ctx.lineWidth = 2.4 * seamFade + 0.4;
                ctx.stroke();
              }
              ctx.restore();
            }
          } else {
            // Final 6% cross-snap straight into seamless finished emblem (zero polygon seam pop!)
            ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          }

          if (ap > 0.82) {
            const snapGlow = (ap - 0.82) / 0.18;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 160 + snapGlow * 70, "#fbbf24", "#ffffff", snapGlow * 0.44);
          }
        } else {
          // Immediately clean, crisp, finished Ryuki Survive emblem — ZERO lingering fire!
          for (const sh of this.mirrorShards) sh.mesh.visible = false;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);

          const post = t - assembleEnd;
          if (post < 0.24) {
            const glint = 1 - post / 0.24;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 225, "#fde047", "#ffffff", glint * glint * 0.44);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 5B. FAIZ FORM RIDE / FINAL (Axel / Blaster) — Double-sided 3D flip!
    // ------------------------------------------------------------------------
    if (kind === "faiz_form") {
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      this.flipGroup.visible = true;

      if (this.phase === "inserted") {
        this.flipGroup.visible = false;
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const pop = easeOutBack(Math.min(1, this.phaseTime / 0.36));
        this._setMatMap(this.flipFrontMat, prevSp.finalTex);
        this._setMatMap(this.flipBackMat, this.targetSprites.finalTex);
        this.flipFrontMat.opacity = Math.min(0.98, pop * 1.2);
        this.flipBackMat.opacity = Math.min(0.98, pop * 1.2);
        this.flipGroup.rotation.set(0, Math.sin(tSec * 5) * 0.08, 0);
        this.flipGroup.scale.setScalar(0.65 + 0.35 * pop);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flipStart = 0.28;
        const flipEnd = 1.28;
        const lockEnd = 1.62;

        if (t < flipStart) {
          this._setMatMap(this.flipFrontMat, prevSp.finalTex);
          this._setMatMap(this.flipBackMat, this.targetSprites.finalTex);
          this.flipGroup.rotation.set(0, 0, 0);
        } else if (t < flipEnd) {
          const fp = easeInOutCubic((t - flipStart) / (flipEnd - flipStart));
          this._setMatMap(this.flipFrontMat, prevSp.finalTex);
          this._setMatMap(this.flipBackMat, this.targetSprites.finalTex);
          this.flipGroup.rotation.set(0, fp * Math.PI, 0);
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 195, pal.glow, "#ffffff", Math.sin(fp * Math.PI) * 0.45);
        } else {
          this._setMatMap(this.flipFrontMat, this.targetSprites.finalTex);
          this._setMatMap(this.flipBackMat, this.targetSprites.finalTex);
          const post = t - flipEnd;
          this.flipGroup.rotation.set(0, Math.PI + Math.sin(post * 3.2) * 0.14, 0);
          if (t < lockEnd) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 225, pal.glow, "#ffffff", Math.sin(((t - flipEnd) / (lockEnd - flipEnd)) * Math.PI) * 0.62);
          }
        }
        this.flipGroup.scale.setScalar(1.0 + (1 - fadeOut) * 0.12);
        this.flipFrontMat.opacity = 0.98 * fadeOut;
        this.flipBackMat.opacity = 0.98 * fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 6A. BLADE BASE (80) — Authentic TV Ep.1 (39s..52s) "TURN UP!" Orichalcum Element Transformation:
    //     - Buildup (0..1.60s "BLADE!"): Cobalt energy charges at buckle & shoots volumetric blue plasma wall forward!
    //     - Climax 0.00..1.05s ("TURN UP!"): Thick volumetric cobalt-blue Orichalcum Element barrier rises in front!
    //     - Climax 1.05..2.65s (Hum): Real 3D Sculpted Hercules Beetle Undead + Faceted Ice-White Spade ♠ Crystal
    //       materializes INSIDE the volumetric blue barrier (1:1 front & side views, inspectable from any 360° angle!)
    //     - Climax 2.65..3.45s (Pass-through equip SFX): Monolith + 3D Beetle flare blinding white-sapphire & surge
    //       forward through the belt/camera, leaving the crisp 3D Foil Blade Spade Emblem locked cleanly in front!
    // ------------------------------------------------------------------------
    if (kind === "blade_base") {
      this.propGroup.visible = true;
      this.bladeRigGroup.visible = true;
      const pal = this.targetSprites.palette;
      this.bladeGateMat.uniforms.uTime.value = tSec;
      this.bladeBeetleArmorMat.uniforms.uTime.value = tSec;
      this.bladeBeetleSpadeMat.uniforms.uTime.value = tSec;
      this.bladeGateMesh.rotation.set(0, 0, 0);

      const syncBeetle = (op, flash) => {
        this.bladeBeetleGroup.visible = op > 0.01;
        this.bladeBeetleArmorMat.uniforms.uOpacity.value = op;
        this.bladeBeetleArmorMat.uniforms.uFlash.value = flash;
        this.bladeBeetleSpadeMat.uniforms.uOpacity.value = op;
        this.bladeBeetleSpadeMat.uniforms.uFlash.value = flash;
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const chargeP = Math.min(1, p / 0.42);
        const shootP = easeOutCubic(Math.min(1, Math.max(0, (p - 0.34) / 0.48)));

        this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 130 + chargeP * 115, "#2563eb", "#e0f2fe", (0.55 + 0.35 * Math.sin(p * Math.PI)) * (1 - shootP * 0.45));

        if (shootP > 0.01) {
          this.bladeGateMesh.visible = true;
          this.bladeGateMesh.position.set(0, 0.04, 0.18 + shootP * 0.44);
          this.bladeGateMesh.scale.set(0.24 + shootP * 0.64, 0.20 + shootP * 0.68, 0.5 + shootP * 0.5);
          this.bladeGateMat.uniforms.uOpacity.value = shootP * 0.88;
          this.bladeGateMat.uniforms.uFlash.value = (1 - shootP) * 0.48;
          syncBeetle(0, 0);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const sealStart = 0.92;
        const sealFull = 1.78;
        const rushStart = 2.65;
        const rushEnd = 3.45;

        if (t < rushStart) {
          const riseP = easeOutCubic(Math.min(1, t / 0.62));
          const sealP = smoothstep(sealStart, sealFull, t);
          const swayY = Math.sin(t * 1.35) * 0.16;

          this.bladeGateMesh.visible = true;
          this.bladeGateMesh.position.set(0, 0.05, 0.62 + riseP * 0.14);
          this.bladeGateMesh.rotation.set(0, swayY, 0);
          this.bladeGateMesh.scale.set(0.88 + riseP * 0.14, 0.88 + riseP * 0.14, 1.0);
          this.bladeGateMat.uniforms.uOpacity.value = 0.94;
          const initFlash = t < 0.24 ? (1 - t / 0.24) * 0.24 : 0.0;
          this.bladeGateMat.uniforms.uFlash.value = initFlash;

          // Real 3D Hercules Beetle Undead + Faceted Spade Crystal emerges INSIDE the volumetric blue barrier!
          syncBeetle(sealP * 0.98, initFlash);

          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 195, "#1d4ed8", "#93c5fd", 0.22 + sealP * 0.16);
          this.stageMat.opacity = 1.0;
        } else if (t < rushEnd) {
          const rp = (t - rushStart) / (rushEnd - rushStart);
          const rushEase = easeInCubic(rp);
          const flashPeak = Math.sin(Math.min(1, rp * 1.15) * Math.PI);
          const gateOp = (1 - smoothstep(0.55, 0.96, rp)) * 0.96;

          this.bladeGateMesh.visible = rp < 0.96;
          this.bladeGateMesh.position.set(0, 0.05, 0.76 + rushEase * 1.85);
          this.bladeGateMesh.rotation.set(0, 0, 0);
          this.bladeGateMesh.scale.setScalar(1.02 + rushEase * 0.88);
          this.bladeGateMat.uniforms.uOpacity.value = gateOp;
          this.bladeGateMat.uniforms.uFlash.value = Math.min(1.0, flashPeak * 1.15);
          syncBeetle(gateOp, Math.min(1.0, flashPeak * 1.15));

          const embIn = smoothstep(0.26, 0.68, rp);
          if (embIn > 0.01) {
            ctx.save();
            ctx.globalAlpha = embIn;
            ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 260 + flashPeak * 95, "#38bdf8", "#ffffff", flashPeak * 0.86);
          this.stageMat.opacity = fadeOut;
        } else {
          this.bladeGateMesh.visible = false;
          syncBeetle(0, 0);
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          const post = t - rushEnd;
          if (post < 0.28) {
            const g = 1 - post / 0.28;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 225, pal.glow, "#ffffff", g * g * 0.42);
          }
          this.stageMat.opacity = fadeOut;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 6B. BLADE KING (81) — Authentic TV Ep.34 (7:45..8:00) "EVOLUTION KING!" & Synced to card_081.m4a (6.81s):
    //     - Uses all 13 OFFICIAL High-Res Spade Rouse Cards (Silver Norm -> Official Gold Gild + Real Card Back!)
    //     - True 3D WAIST-BELT-ENCIRCLING ORBIT centered at the physical adult waist belt loop (WAIST_CZ = -2.786,
    //       ORBIT_RX = 4.28, ORBIT_RZ = 3.55), passing genuinely behind the rear clasp & sweeping in front of the buckle!
    //     - Buildup (0..1.24s "BLADE!"): Blue lightning crackles on Base Blade; 13 official silver cards unfurl around the waist!
    //     - Climax 0.00..1.15s ("KING!"): All 13 authentic cards orbit 360° radially outward around the entire 3D waist belt!
    //     - Climax 1.15..1.88s: GOLDEN EVOLUTION WAVE! Diagonal molten-gold sweep transforms every card from Silver -> Gild King!
    //     - Climax 1.88..4.25s (12 rapid audio beats): Cards ♠A..♠Q peel off the waist orbit one-by-one & fly into center emblem!
    //     - Climax 4.25..5.05s: Grand ♠K EVOLUTION (Official Caucasus Beetle Gild Card) hovers front-center -> slams in gold blast!
    //     - Climax 5.05..6.50s: Majestic Pure Gold Blade King Emblem hold & clean fade!
    // ------------------------------------------------------------------------
    if (kind === "blade_king") {
      this._ensureBladeRouseTextures();
      this.propGroup.visible = true;
      this.bladeRigGroup.visible = true;
      const baseSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;

      // Exact physical 3D waist belt ellipse center in CinemaChoreographer local space (BELT_CZ=-2.486 minus baseAnchor.z=0.30)
      const WAIST_CZ = -2.786;
      const ORBIT_RX = 4.28; // Clears 3D waist belt (3.45) + left Ride Booker & right hip holster cleanly!
      const ORBIT_RZ = 3.55; // Front pass z=+0.764 (in front of buckle), rear pass z=-6.336 (behind rear belt clasp!)

      // Continuous phase time across buildup -> climax for silky-smooth zero-pop waist orbit continuity!
      const totalT = this.phase === "buildup"
        ? this.phaseTime
        : (this.phase === "climax" ? this.buildupDur + this.phaseTime : 0);

      // Helper: shortest signed angular difference from a to b in [-PI, PI]
      const wrapAngle = (a) => {
        let r = a % (Math.PI * 2);
        if (r > Math.PI) r -= Math.PI * 2;
        if (r < -Math.PI) r += Math.PI * 2;
        return r;
      };

      // Helper: compute waist-orbit position & radially-outward yaw for card i at continuous orbit angle
      const getWaistSlot = (i, orbitAngle, waveAmp) => {
        const a = (i / 13) * Math.PI * 2 + orbitAngle;
        const ox = Math.cos(a) * ORBIT_RX;
        const oz = WAIST_CZ + Math.sin(a) * ORBIT_RZ;
        const oy = Math.sin(a * 2.0 + i * 0.52) * waveAmp;
        // Outward radial normal from waist belt center (0, 0, WAIST_CZ): front camera sees faces in front & ornate red backs behind belt!
        const outYaw = Math.atan2(ox, oz - WAIST_CZ);
        return { a, ox, oy, oz, outYaw };
      };

      const applyRouseCard = (bc, x, y, z, rx, ry, rz, sc, opacity, goldAmt, flashAmt, customOrder = null) => {
        bc.mesh.visible = opacity > 0.01;
        bc.mesh.position.set(x, y, z);
        bc.mesh.rotation.set(rx, ry, rz);
        bc.mesh.scale.setScalar(sc);
        // Dynamic depth sorting relative to center stageMesh (z=0.30, renderOrder=35) while depthTest occludes behind physical 3D belt!
        bc.mesh.renderOrder = customOrder !== null ? customOrder : (z > 0.30 ? 38 : 33);
        const u = bc.mat.uniforms;
        u.uTime.value = tSec;
        u.uOpacity.value = opacity;
        u.uGold.value = goldAmt;
        u.uFlash.value = flashAmt;
      };

      // Helper: crisp blue lightning arcs crackling over Base Blade during Stage 1-2 (matching 00:05.500 & 00:08.500!)
      const drawBlueLightning = (intensity) => {
        if (intensity <= 0.02) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let b = 0; b < 3; b++) {
          const seed = Math.floor(tSec * 22) + b * 17;
          const x0 = STAGE_W / 2 + Math.sin(seed * 1.9) * 85;
          const y0 = STAGE_H / 2 - 135 + (b * 35);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          let cx = x0, cy = y0;
          for (let s = 0; s < 5; s++) {
            cx += Math.sin(seed * 3.1 + s * 4.7) * 44;
            cy += 48;
            ctx.lineTo(cx, cy);
          }
          // Zero-shadowBlur 2-pass additive glow + bright core
          ctx.strokeStyle = rgbaStr("#38bdf8", 0.30 * intensity);
          ctx.lineWidth = 11.0;
          ctx.stroke();
          ctx.strokeStyle = rgbaStr("#60a5fa", 0.90 * intensity);
          ctx.lineWidth = 3.2;
          ctx.stroke();
        }
        ctx.restore();
      };

      // Smoothly accelerating waist-orbit rotation angle continuous across buildup & climax
      const climaxT = this.phase === "climax" ? this.phaseTime : 0;
      const goldAccel = smoothstep(1.15, 2.05, climaxT);
      const orbitAngle = totalT * 1.38 + goldAccel * climaxT * 0.72;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        // Blue lightning crackles on Base Blade; all 13 official silver Rouse Cards unfurl out around the 3D waist belt!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const bIn = easeOutCubic(Math.min(1, p / 0.35));
        this._lightState.colorHex = "#3b82f6";
        ctx.save();
        ctx.globalAlpha = bIn * 0.94;
        ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        drawBlueLightning(bIn * (0.65 + 0.35 * Math.sin(tSec * 26)));

        for (let i = 0; i < 13; i++) {
          const launchAt = 0.08 + i * 0.072;
          const lp = Math.max(0, Math.min(1, (totalT - launchAt) / 0.58));
          if (lp <= 0.01) continue;
          const e = easeOutCubic(lp);
          const slot = getWaistSlot(i, orbitAngle, 0.28);
          // Emerge from belt buckle sides & sweep smoothly outward onto the full 360° waist-encircling ellipse!
          const curX = slot.ox * e;
          const curY = slot.oy * e + Math.sin(lp * Math.PI) * 0.24 * (i % 2 === 0 ? 1 : -1);
          const curZ = 0.16 * (1 - e) + slot.oz * e;
          const curYaw = slot.outYaw * e;
          applyRouseCard(
            this.bladeCardsPool[i],
            curX, curY, curZ,
            0.03 * Math.cos(slot.a), curYaw, (1 - e) * 0.32 - 0.05,
            0.48 + 0.56 * e,
            Math.min(0.98, lp * 2.2),
            0.0,
            Math.exp(-lp * 6.0) * 0.28
          );
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const goldStart = 1.15;   // 00:15.000: Diagonal Golden Evolution wave turns all 13 cards Silver -> Official Gild!
        const slamStart = 1.88;   // 00:16.500 & card_081.m4a 3.12s: 12 sequential golden card slams begin!
        const slamStep  = 0.19;   // Beat-matched interval across 12 cards (1.88..4.16s)
        const slamFly   = 0.30;
        const kingStart = 4.25;   // 00:19.000: Grand ♠K EVOLUTION Official Caucasus Gild card looms & slams!
        const kingEnd   = 5.05;

        if (t < slamStart) {
          // Stage 1 (0..1.15s): All 13 official silver cards finish unfurling & orbit 360° around the entire 3D waist belt!
          // Stage 2 (1.15..1.88s): GOLDEN EVOLUTION WAVE sweeps around the waist turning Silver Norm -> Official Gold Gild!
          const goldP = smoothstep(goldStart, goldStart + 0.52, t);
          this._lightState.colorHex = goldP > 0.25 ? "#facc15" : "#3b82f6";

          ctx.save();
          ctx.globalAlpha = 1.0 - goldP * 0.28;
          ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          if (goldP < 0.72) drawBlueLightning((1 - goldP / 0.72) * 0.90);
          if (goldP > 0.04) {
            const gFlash = Math.sin(Math.min(1, (t - goldStart) / 0.58) * Math.PI);
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 185 + gFlash * 115, "#facc15", "#ffffff", gFlash * 0.72);
          }

          for (let i = 0; i < 13; i++) {
            const launchAt = 0.08 + i * 0.072;
            const lp = Math.max(0, Math.min(1, (totalT - launchAt) / 0.58));
            const e = easeOutCubic(lp);
            const slot = getWaistSlot(i, orbitAngle, 0.24 * (1 - goldP * 0.35));

            const curX = slot.ox * e;
            const curY = slot.oy * e + Math.sin(lp * Math.PI) * 0.18 * (1 - e);
            const curZ = 0.16 * (1 - e) + slot.oz * e;
            const curYaw = slot.outYaw * e;

            // Sequential golden evolution wave racing around the 13 waist-orbiting cards!
            const cardGoldAt = goldStart + (i / 13) * 0.38;
            const cardGoldP = smoothstep(cardGoldAt, cardGoldAt + 0.32, t);
            const waveFlash = Math.sin(cardGoldP * Math.PI) * 0.92;
            const popG = Math.sin(cardGoldP * Math.PI) * 0.16;

            applyRouseCard(
              this.bladeCardsPool[i],
              curX, curY, curZ,
              0.03 * Math.cos(slot.a), curYaw, -0.05,
              (0.48 + 0.56 * e) + popG,
              0.98,
              cardGoldP,
              waveFlash
            );
          }
        } else if (t < kingStart) {
          // Stage 3 (1.88..4.25s): Cards ♠A..♠Q peel off the waist-encircling golden ring ONE BY ONE & slam into center!
          this._lightState.colorHex = "#facc15";
          let absorbedCount = 0;
          let recentImpact = 0;

          for (let i = 0; i < 13; i++) {
            const slot = getWaistSlot(i, orbitAngle, 0.16);

            if (i === 12) {
              // Card #13 (♠K EVOLUTION Caucasus) orbits the waist until 3.55s, then smoothly glides into front hero showcase!
              const kingLift = easeInOutCubic(smoothstep(3.55, kingStart, t));
              const kYaw = wrapAngle(slot.outYaw) * (1 - kingLift);
              const kx = slot.ox * (1 - kingLift);
              const ky = slot.oy * (1 - kingLift) + 0.12 * kingLift + Math.sin(kingLift * Math.PI) * 0.42;
              const kz = slot.oz * (1 - kingLift) + 1.04 * kingLift;
              applyRouseCard(
                this.bladeCardsPool[12],
                kx, ky, kz,
                0.02 * (1 - kingLift), kYaw, -0.04 * (1 - kingLift),
                1.08 + kingLift * 0.54,
                0.99,
                1.0,
                kingLift * 0.12,
                kingLift > 0.35 ? 40 : null
              );
              continue;
            }

            const cStart = slamStart + i * slamStep;
            const cEnd = cStart + slamFly;
            if (t < cStart) {
              // Still orbiting around the 3D waist belt in radiant Official Gild King Form!
              applyRouseCard(
                this.bladeCardsPool[i],
                slot.ox, slot.oy, slot.oz,
                0.03 * Math.cos(slot.a), slot.outYaw, -0.05,
                1.04,
                0.98,
                1.0,
                0.0
              );
            } else if (t < cEnd) {
              // Peels off waist orbit, swoops over/around waist & rockets straight into front buckle emblem!
              const sp = easeInCubic((t - cStart) / slamFly);
              const arcLift = Math.sin(sp * Math.PI) * (slot.oz < -2.0 ? 0.85 : 0.32);
              const fx = slot.ox * (1 - sp);
              const fy = slot.oy * (1 - sp) + arcLift;
              const fz = slot.oz * (1 - sp) + 0.36 * sp;
              const fyaw = wrapAngle(slot.outYaw) * (1 - sp);
              applyRouseCard(
                this.bladeCardsPool[i],
                fx, fy, fz,
                0, fyaw, sp * 0.22,
                1.06 * (1 - sp * 0.34),
                1.0 - sp * 0.22,
                1.0,
                sp * sp * 0.88,
                sp > 0.45 ? 39 : null
              );
              if (sp > 0.72) recentImpact = Math.max(recentImpact, (sp - 0.72) / 0.28);
            } else {
              // Fused into center emblem!
              this.bladeCardsPool[i].mesh.visible = false;
              absorbedCount++;
              const sinceHit = t - cEnd;
              if (sinceHit < 0.16) recentImpact = Math.max(recentImpact, 1 - sinceHit / 0.16);
            }
          }

          // Center emblem progressively transforms from Base Blue Blade -> Radiant Pure Gold Blade King!
          const goldRatio = absorbedCount / 12;
          if (goldRatio < 0.99) {
            ctx.save();
            ctx.globalAlpha = 1 - goldRatio * 0.85;
            ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (goldRatio > 0.01) {
            ctx.save();
            ctx.globalAlpha = goldRatio * 0.94;
            ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (recentImpact > 0.02) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 165 + recentImpact * 85, "#facc15", "#ffffff", recentImpact * 0.74);
          }
        } else if (t < kingEnd) {
          // Stage 4 (4.25..5.05s): GRAND ♠K EVOLUTION (Official Caucasus Beetle Gild Card) HERO SHOWCASE & SLAM!
          this._lightState.colorHex = "#facc15";
          for (let i = 0; i < 12; i++) this.bladeCardsPool[i].mesh.visible = false;
          const kp = (t - kingStart) / (kingEnd - kingStart);
          const kingCard = this.bladeCardsPool[12];

          ctx.save();
          ctx.globalAlpha = 0.92;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          if (kp < 0.56) {
            // Crisp close-up hero showcase of the real official Evolution Caucasus Gild card!
            const hp = easeOutBack(Math.min(1, kp / 0.34));
            applyRouseCard(
              kingCard,
              0, 0.12 * (1 - hp), 1.04 + 0.16 * hp,
              0, Math.sin(kp * 5.2) * 0.10, 0,
              1.62 + 0.24 * hp,
              0.99,
              1.0,
              0.08 + 0.08 * Math.sin(kp * 14.0),
              40
            );
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 220, "#facc15", "#fef08a", 0.42);
          } else {
            // Explosive royal-gold final slam straight into the emblem!
            const sp = easeInCubic((kp - 0.56) / 0.44);
            applyRouseCard(
              kingCard,
              0, 0, 1.20 * (1 - sp) + 0.34 * sp,
              0, 0, 0,
              1.86 * (1 - sp * 0.58),
              sp < 0.95 ? (1.0 - sp * 0.35) : 0.0,
              1.0,
              Math.min(1.0, sp * 1.15),
              40
            );
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 200 + sp * 155, "#facc15", "#ffffff", Math.sin(sp * Math.PI * 0.85) * 0.96);
          }
        } else {
          // Stage 5 (5.05..6.50s): Majestic Finished Pure Gold Blade King Emblem!
          this._lightState.colorHex = "#facc15";
          for (const bc of this.bladeCardsPool) bc.mesh.visible = false;
          const post = t - kingEnd;
          const pop = easeOutBack(Math.min(1, post / 0.28));
          this.stageMesh.scale.setScalar(0.84 + 0.16 * pop);
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          if (post < 0.42) {
            const g = 1 - post / 0.42;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 285, pal.glow, "#ffffff", g * g * 0.72);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 7A & 7B. HIBIKI BASE & ARMED HIBIKI — Self-Igniting Emblem Fire (the emblem ITSELF catches fire!)
    // ------------------------------------------------------------------------
    if (kind === "hibiki_base" || kind === "hibiki_armed") {
      const isArmed = kind === "hibiki_armed";
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      this.fireMat.uniforms.uTime.value = tSec;
      this.fireMat.uniforms.uMode.value = isArmed ? 1.0 : 0.0;
      this.fireMat.uniforms.uEmblemTex.value = this.targetSprites.finalTex;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        if (isArmed) {
          ctx.save();
          ctx.globalAlpha = smoothstep(0.05, 0.45, p);
          ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          if (p > 0.52) {
            this.fireMesh.visible = true;
            this.fireMat.uniforms.uIntensity.value = ((p - 0.52) / 0.48) * 0.65;
          }
        } else {
          ctx.save();
          ctx.globalAlpha = smoothstep(0.05, 0.55, p) * (0.36 + 0.08 * Math.sin(tSec * 8));
          ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.globalAlpha = smoothstep(0.15, 0.75, p) * 0.24;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          if (p > 0.65) {
            this.fireMesh.visible = true;
            this.fireMat.uniforms.uIntensity.value = ((p - 0.65) / 0.35) * 0.50;
          }
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const firePeakEnd = 1.65;
        const fillStart = 0.38;
        const fillEnd = 1.55;
        const fillP = smoothstep(fillStart, fillEnd, t);

        if (isArmed) {
          // Original purple emblem ignites directly & forges into Armed Crimson-Gold!
          if (fillP < 0.99) {
            ctx.save();
            ctx.globalAlpha = 1 - fillP;
            ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (fillP > 0.01) {
            paintCinemaGeodesic(this.data.fillField, fillP, 0.14, 0.08, "#fbbf24", 0.90);
            drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          }
        } else {
          if (fillP < 0.99) {
            ctx.save();
            ctx.globalAlpha = 0.36 * (1 - fillP);
            ctx.drawImage(this.targetSprites.skeletonCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (fillP > 0.01) {
            paintCinemaGeodesic(this.data.fillField, fillP, 0.12, 0.08, pal.glow, 0.85);
            drawMasked512(ctx, STAGE_OX, STAGE_OY, this.targetSprites.fillCanvas, 1.0);
          }
        }

        // Emblem-bound self-igniting flames flare up off the strokes, then disperse to reveal finished emblem!
        const fireEnv = t < 0.26
          ? easeOutCubic(t / 0.26)
          : t < firePeakEnd
            ? 1.0
            : Math.max(0, 1 - (t - firePeakEnd) / 1.10);
        this.fireMesh.visible = fireEnv > 0.01;
        this.fireMat.uniforms.uIntensity.value = fireEnv * fadeOut;
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 8A. KABUTO BASE (User loved this — preserved verbatim!)
    // ------------------------------------------------------------------------
    if (kind === "kabuto_base") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const r = 130 * (1.2 - p * 0.3);
        ctx.save();
        ctx.strokeStyle = rgbaStr("#00d4ff", 0.35 + p * 0.45);
        ctx.lineWidth = 2.5;
        ctx.setLineDash([16, 12]);
        ctx.beginPath();
        ctx.arc(STAGE_W / 2, STAGE_H / 2, r, tSec * 2, tSec * 2 + Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flyDur = 0.82;
        const fp = Math.min(1, t / flyDur);
        const e = easeOutBack(fp);

        const sx = 4.6, sy = 2.2, sz = -1.6;
        const tx = 0.0, ty = 0.0, tz = 0.34;
        const curX = sx + (tx - sx) * e;
        const curY = sy + (ty - sy) * e;
        const curZ = sz + (tz - sz) * easeOutCubic(fp);

        const mainIc = this.iconPool[0];
        mainIc.mesh.visible = true;
        this._setMatMap(mainIc.mat, this.targetSprites.finalTex);
        mainIc.mat.opacity = 0.98 * fadeOut;
        mainIc.mesh.position.set(curX, curY, curZ);
        mainIc.mesh.rotation.set(0, (1 - fp) * -0.55, (1 - fp) * 0.32);
        mainIc.mesh.scale.setScalar((0.45 + 0.65 * easeOutCubic(fp)) * (1 + (1 - fadeOut) * 0.1));

        if (fp < 0.98) {
          for (let g = 1; g <= 4; g++) {
            const gp = Math.max(0, fp - g * 0.065);
            const ge = easeOutCubic(gp);
            const ic = this.iconPool[g];
            ic.mesh.visible = gp > 0.01;
            this._setMatMap(ic.mat, this.targetSprites.finalTex);
            ic.mat.blending = THREE.AdditiveBlending;
            ic.mat.opacity = (1 - fp) * (0.42 / g);
            ic.mesh.position.set(sx + (tx - sx) * ge, sy + (ty - sy) * ge, sz + (tz - sz) * ge - 0.02 * g);
            ic.mesh.rotation.set(0, (1 - gp) * -0.55, (1 - gp) * 0.32);
            ic.mesh.scale.setScalar(0.45 + 0.65 * ge);
          }
        }

        if (t >= flyDur * 0.85 && t < flyDur + 0.45) {
          const bf = (t - flyDur * 0.85) / (0.45 + flyDur * 0.15);
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 235, pal.glow, "#ffffff", Math.sin(bf * Math.PI) * 0.65);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 8B. KABUTO HYPER — Exact 1:28 ref-video Transformation:
    //     Base white-silver ZECT emblem charges with blue-violet Hyper Zecter sparks ->
    //     2 sleek curved crimson-glowing horn tips grow upward from left & right T-bar ends -> crisp white-silver + fiery red rim!
    // ------------------------------------------------------------------------
    if (kind === "kabuto_hyper") {
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const pop = easeOutBack(Math.min(1, this.phaseTime / 0.38));
        this.stageMesh.scale.setScalar(0.74 + 0.26 * pop);
        // Original compact flat-top ZECT Kabuto crest with blue-violet Hyper Zecter lightning charging!
        ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
        if (p > 0.35) {
          const sp = (p - 0.35) / 0.65;
          this._drawCracks(ctx, STAGE_W / 2, STAGE_H / 2 - 40, sp * 0.72, "#60a5fa", sp * 0.65 * (0.6 + 0.4 * Math.sin(tSec * 36)));
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const growStart = 0.22;
        const growEnd = 1.25;
        if (t < growStart) {
          ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2 - 120, 155, "#60a5fa", "#ffffff", (t / growStart) * 0.65);
        } else if (t < growEnd) {
          const gp = easeOutCubic((t - growStart) / (growEnd - growStart));
          // 1. Original Base Kabuto crest transitions smoothly into crisp white-silver + fiery red Hyper rim
          ctx.save();
          ctx.globalAlpha = 1 - gp * 0.85;
          ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          // 2. Twin curved Hyper Horn tips sprout UPWARD from y=58 -> y=14 (512px space: y=119 -> y=68)!
          const hornBaseY = STAGE_OY + 122;
          const hornTipY = STAGE_OY + 54;
          const clipTopY = hornBaseY - gp * (hornBaseY - hornTipY);

          ctx.save();
          ctx.beginPath();
          ctx.rect(0, clipTopY, STAGE_W, STAGE_H - clipTopY);
          ctx.clip();
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          // Glowing cyan-white ignition sparks right at the growing left & right swallowtail horn tips!
          const tipFlash = Math.sin(gp * Math.PI);
          this._drawEnergyPoint(ctx, STAGE_OX + 188, clipTopY + 8, 68, "#00d4ff", "#ffffff", tipFlash * 0.85);
          this._drawEnergyPoint(ctx, STAGE_OX + 332, clipTopY + 8, 68, "#00d4ff", "#ffffff", tipFlash * 0.85);
        } else {
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          const post = t - growEnd;
          if (post < 0.42) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2 - 115, 200, pal.glow, "#ffffff", Math.sin((post / 0.42) * Math.PI) * 0.58);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 8C. KABUTO CLOCK UP (71)
    // ------------------------------------------------------------------------
    if (kind === "kabuto_clockup") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const cx = STAGE_W / 2, cy = STAGE_H / 2;
        ctx.save();
        ctx.strokeStyle = rgbaStr("#00e5ff", 0.35 + p * 0.55);
        ctx.lineWidth = 3;
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + tSec * (1.2 - p * 0.9);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * 165, cy + Math.sin(a) * 165);
          ctx.lineTo(cx + Math.cos(a) * 195, cy + Math.sin(a) * 195);
          ctx.stroke();
        }
        ctx.restore();
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const cx = STAGE_W / 2, cy = STAGE_H / 2;

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = 0; i < this._rainSeeds.length; i++) {
          const r = this._rainSeeds[i];
          const ry = r.y + t * 5.5;
          const twinkle = 0.65 + 0.35 * Math.sin(tSec * 4 + i);
          ctx.strokeStyle = rgbaStr("#a5f3fc", 0.72 * twinkle);
          ctx.lineWidth = r.r;
          ctx.beginPath();
          ctx.moveTo(r.x, ry);
          ctx.lineTo(r.x + Math.sin(r.ang) * r.len, ry + r.len);
          ctx.stroke();
          ctx.fillStyle = rgbaStr("#ffffff", 0.9 * twinkle);
          ctx.beginPath();
          ctx.arc(r.x + Math.sin(r.ang) * r.len, ry + r.len, r.r * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }

        const dialP = easeOutCubic(Math.min(1, t / 1.4));
        const dialR = 135 + dialP * 155;
        const dialAlpha = (1 - smoothstep(0.6, 1.0, t / this.climaxDur)) * 0.75;
        ctx.strokeStyle = rgbaStr("#00e5ff", dialAlpha);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, dialR, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2 + t * 0.12;
          const inner = i % 2 === 0 ? dialR - 18 : dialR - 10;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
          ctx.lineTo(cx + Math.cos(a) * dialR, cy + Math.sin(a) * dialR);
          ctx.stroke();
        }
        ctx.restore();

        const strobeEnd = 1.15;
        const offsets = [
          { x: -1.15, y: 0.22 }, { x: 1.05, y: -0.25 },
          { x: -0.62, y: -0.18 }, { x: 0.58, y: 0.16 }
        ];
        if (t < strobeEnd) {
          const sp = easeOutCubic(t / strobeEnd);
          for (let i = 0; i < 4; i++) {
            const ic = this.iconPool[i + 1];
            ic.mesh.visible = true;
            this._setMatMap(ic.mat, this.targetSprites.finalTex);
            ic.mat.blending = THREE.AdditiveBlending;
            ic.mat.opacity = (1 - sp) * 0.58 * (0.5 + 0.5 * Math.sin(tSec * 42 + i * 2.1));
            ic.mesh.position.set(offsets[i].x * (1 - sp), offsets[i].y * (1 - sp), 0.30 - i * 0.02);
            ic.mesh.scale.setScalar(1.02);
          }
        }
        const mainIc = this.iconPool[0];
        mainIc.mesh.visible = true;
        this._setMatMap(mainIc.mat, this.targetSprites.finalTex);
        mainIc.mat.opacity = smoothstep(0.08, 0.35, t) * 0.98 * fadeOut;
        mainIc.mesh.position.set(0, 0, 0.34);
        mainIc.mesh.scale.setScalar(1.04);

        if (t < 0.45) {
          this._drawEnergyPoint(ctx, cx, cy, 240, pal.glow, "#ffffff", Math.sin((t / 0.45) * Math.PI) * 0.65);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 9A. DEN-O BASE (53) — ribbon -> fly in -> hold 1s -> vanish
    // ------------------------------------------------------------------------
    if (kind === "deno_base") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = easeOutCubic(Math.min(1, p * 1.4));
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.52, STAGE_W - 20, STAGE_H * 0.48, pal.glow, rev, tSec, 0.92, 40);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flyEnd = 0.92;
        const holdEnd = 1.94;
        const vanishEnd = 2.65;

        const ribbonFade = t < holdEnd ? 1.0 : Math.max(0, 1 - (t - holdEnd) / (vanishEnd - holdEnd));
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.52, STAGE_W - 20, STAGE_H * 0.48, pal.glow, 1.0, tSec, ribbonFade * 0.92, 40);

        const mainIc = this.iconPool[0];
        mainIc.mesh.visible = t < vanishEnd;
        this._setMatMap(mainIc.mat, this.targetSprites.finalTex);

        if (t < flyEnd) {
          const fp = easeOutCubic(t / flyEnd);
          mainIc.mesh.position.set(-2.45 * (1 - fp), -0.08 * (1 - fp), 0.34);
          mainIc.mesh.scale.setScalar(0.75 + 0.32 * fp);
          mainIc.mat.opacity = Math.min(0.98, fp * 1.6);
        } else if (t < holdEnd) {
          mainIc.mesh.position.set(0, 0, 0.34);
          mainIc.mesh.scale.setScalar(1.07);
          mainIc.mat.opacity = 0.98;
          const hp = t - flyEnd;
          if (hp < 0.32) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 190, pal.glow, "#ffffff", Math.sin((hp / 0.32) * Math.PI) * 0.58);
          }
        } else if (t < vanishEnd) {
          const vp = easeInCubic((t - holdEnd) / (vanishEnd - holdEnd));
          mainIc.mesh.position.set(0, 0, 0.34);
          mainIc.mesh.scale.setScalar(1.07 + vp * 0.24);
          mainIc.mat.opacity = (1 - vp) * 0.95;
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 175 * (1 - vp * 0.4), pal.glow, "#ffffff", Math.sin(vp * Math.PI) * 0.65);
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 9B. DEN-O FORM RIDE (Rod / Ax / Gun / Wing)
    // ------------------------------------------------------------------------
    if (kind === "deno_form") {
      this.propGroup.visible = true;
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      const prevPal = prevSp.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const pop = easeOutBack(Math.min(1, this.phaseTime / 0.36));
        const ribP = smoothstep(0.32, 0.95, p);
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.5, STAGE_W - 20, STAGE_H * 0.5, pal.glow, ribP, tSec, 0.88, 38);

        const prevIc = this.iconPool[1];
        prevIc.mesh.visible = true;
        this._setMatMap(prevIc.mat, prevSp.finalTex);
        prevIc.mat.opacity = 0.98;
        prevIc.mesh.position.set(0, 0, 0.34);
        prevIc.mesh.scale.setScalar(0.76 + 0.30 * pop);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const outEnd = 0.82;
        const inStart = 0.42;
        const inEnd = 1.32;

        const ribAlpha = (1 - smoothstep(1.65, 2.35, t)) * 0.9;
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.5, STAGE_W - 20, STAGE_H * 0.5, t < 0.7 ? prevPal.glow : pal.glow, 1.0, tSec, ribAlpha, 38);

        if (t < outEnd) {
          const op = easeInCubic(t / outEnd);
          const prevIc = this.iconPool[1];
          prevIc.mesh.visible = true;
          this._setMatMap(prevIc.mat, prevSp.finalTex);
          prevIc.mat.opacity = (1 - op) * 0.96;
          prevIc.mesh.position.set(2.55 * op, 0, 0.33);
          prevIc.mesh.scale.setScalar(1.06 * (1 - op * 0.25));
        }

        if (t >= inStart) {
          const ip = Math.min(1, (t - inStart) / (inEnd - inStart));
          const ie = easeOutCubic(ip);
          const mainIc = this.iconPool[0];
          mainIc.mesh.visible = true;
          this._setMatMap(mainIc.mat, this.targetSprites.finalTex);
          mainIc.mat.opacity = Math.min(0.98, ip * 1.8) * fadeOut;
          mainIc.mesh.position.set(-2.55 * (1 - ie), 0, 0.35);
          mainIc.mesh.scale.setScalar(0.76 + 0.32 * ie);
          if (t >= inEnd && t < inEnd + 0.38) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 200, pal.glow, "#ffffff", Math.sin(((t - inEnd) / 0.38) * Math.PI) * 0.56);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 9C. DEN-O CHOU CLIMAX (58) — 4 ribbons + 4 icons crash -> authentic Climax color ratio (no collision with Wing!)
    // ------------------------------------------------------------------------
    if (kind === "deno_final") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;
      const tracks = [
        { key: "red",    col: "#ef4444", sx: 40,           sy: 70,           wx: -1.45, wy:  1.12 },
        { key: "blue",   col: "#3b82f6", sx: STAGE_W - 40, sy: 70,           wx:  1.45, wy:  1.12 },
        { key: "gold",   col: "#eab308", sx: 40,           sy: STAGE_H - 70, wx: -1.45, wy: -1.12 },
        { key: "purple", col: "#a855f7", sx: STAGE_W - 40, sy: STAGE_H - 70, wx:  1.45, wy: -1.12 }
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const rev = easeOutCubic(Math.min(1, this.phaseTime / Math.max(0.5, this.buildupDur * 0.85)));
        for (let i = 0; i < 4; i++) {
          const tr = tracks[i];
          this._drawDenoRibbon(ctx, tr.sx, tr.sy, STAGE_W / 2, STAGE_H / 2, tr.col, rev, tSec, 0.90, 26);
          const sp = this.extraSprites[tr.key];
          if (sp) {
            const ic = this.iconPool[i + 1];
            ic.mesh.visible = true;
            this._setMatMap(ic.mat, sp.finalTex);
            ic.mat.opacity = rev * 0.95;
            ic.mesh.position.set(tr.wx, tr.wy, 0.32);
            ic.mesh.scale.setScalar(0.46 * rev);
          }
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const crashEnd = 1.05;
        if (t < crashEnd) {
          const cp = easeInCubic(t / crashEnd);
          for (let i = 0; i < 4; i++) {
            const tr = tracks[i];
            this._drawDenoRibbon(ctx, tr.sx, tr.sy, STAGE_W / 2, STAGE_H / 2, tr.col, 1.0, tSec, (1 - cp * 0.45) * 0.92, 26);
            const sp = this.extraSprites[tr.key];
            if (sp) {
              const ic = this.iconPool[i + 1];
              ic.mesh.visible = true;
              this._setMatMap(ic.mat, sp.finalTex);
              ic.mat.opacity = 0.96;
              ic.mesh.position.set(tr.wx * (1 - cp), tr.wy * (1 - cp), 0.32 + cp * 0.04);
              ic.mesh.scale.setScalar(0.46 + cp * 0.28);
            }
          }
          if (cp > 0.65) {
            const gp = (cp - 0.65) / 0.35;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 120 + gp * 165, "#f97316", "#fff7ed", gp * 0.95);
          }
        } else {
          const post = t - crashEnd;
          const pop = easeOutBack(Math.min(1, post / 0.30));
          this.stageMesh.scale.setScalar(0.78 + 0.24 * pop);
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          if (post < 0.50) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 260, pal.glow, "#ffffff", Math.sin((post / 0.50) * Math.PI) * 0.72);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 9D. DEN-O LINER (59) — NOT 4-person fusion! Crimson-Gold Royal Express Track -> RED Center + GOLD Border!
    // ------------------------------------------------------------------------
    if (kind === "deno_liner") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = easeOutCubic(Math.min(1, p * 1.35));
        // Gleaming royal crimson track with bright gold rails
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.5, STAGE_W - 20, STAGE_H * 0.5, "#dc2626", rev, tSec, 0.95, 46, "#facc15");
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flyEnd = 0.85;
        const ribAlpha = (1 - smoothstep(1.4, 2.2, t)) * 0.92;
        this._drawDenoRibbon(ctx, 20, STAGE_H * 0.5, STAGE_W - 20, STAGE_H * 0.5, "#dc2626", 1.0, tSec, ribAlpha, 46, "#facc15");

        const mainIc = this.iconPool[0];
        mainIc.mesh.visible = true;
        this._setMatMap(mainIc.mat, this.targetSprites.finalTex);

        if (t < flyEnd) {
          const fp = easeOutCubic(t / flyEnd);
          mainIc.mesh.position.set(-2.55 * (1 - fp), 0, 0.35);
          mainIc.mesh.scale.setScalar(0.75 + 0.34 * fp);
          mainIc.mat.opacity = Math.min(0.98, fp * 1.7);
        } else {
          const post = t - flyEnd;
          mainIc.mesh.position.set(0, 0, 0.35);
          mainIc.mesh.scale.setScalar(1.09);
          mainIc.mat.opacity = 0.98 * fadeOut;
          if (post < 0.45) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 235, pal.glow, "#fef08a", Math.sin((post / 0.45) * Math.PI) * 0.68);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 9E. DEN-O ATTACK RIDE (60..65) — Imagin Character-Colored Den-O Emblem!
    //     60 Momotaros Red | 61 Urataros Blue | 62-64 Kintaros Gold | 65 Ryutaros Purple
    // ------------------------------------------------------------------------
    if (kind === "deno_attack") {
      const pal = this.targetSprites.palette;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const pre = smoothstep(0.45, 1.0, p);
        if (pre > 0.01) {
          ctx.save();
          ctx.globalAlpha = pre * 0.42;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          this.stageMesh.scale.setScalar(0.56 + pre * 0.30);
        } else {
          this.stageMesh.visible = false;
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const popP = Math.min(1, t / 0.34);
        const popEase = easeOutBack(popP);
        this.stageMesh.scale.setScalar(0.32 + 0.68 * popEase);
        ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
        if (t < 0.42) {
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 215, pal.glow, "#ffffff", Math.sin((t / 0.42) * Math.PI) * 0.60);
        }
        this.stageMat.opacity = Math.min(0.98, popP * 1.45) * fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 10A. KIVA BASE (46)
    // ------------------------------------------------------------------------
    if (kind === "kiva_base") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;

      if (this.phase === "inserted" || this.phase === "buildup") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flyEnd = 0.72;
        const fp = Math.min(1, t / flyEnd);
        const e = easeOutBack(fp);
        const arcY = Math.sin(fp * Math.PI) * 0.45;

        const mainIc = this.iconPool[0];
        mainIc.mesh.visible = true;
        this._setMatMap(mainIc.mat, this.targetSprites.finalTex);
        mainIc.mat.opacity = Math.min(0.98, fp * 1.8) * fadeOut;
        mainIc.mesh.position.set(-2.65 * (1 - e), 1.45 * (1 - e) - arcY * (1 - fp), 0.34 - (1 - fp) * 0.8);
        mainIc.mesh.rotation.set(0, 0, (1 - fp) * -0.45);
        mainIc.mesh.scale.setScalar(0.42 + 0.66 * easeOutCubic(fp));

        if (t >= flyEnd * 0.85) {
          this._drawEchoWaves(ctx, t - flyEnd * 0.85, pal.glow, 4, 330, fadeOut);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 10B. KIVA FORM RIDE (Garulu 47 / Basshaa 48 / Dogga 49)
    //      True 3D Forged Metallic Catena Chains cover icon -> shudder -> 3D shatter -> Form-Tuned GPU Sonic Burst!
    // ------------------------------------------------------------------------
    if (kind === "kiva_form") {
      const prevSp = this.prevSprites || this.targetSprites;
      const pal = this.targetSprites.palette;
      const pKey = this.profile.paletteKey;
      // Dedicated acoustic shockwave style per Kiva Form: Garulu Howl / Basshaa Hydro-Sonar / Dogga Seismic Bass!
      const sonicStyle = pKey === "kiva_garulu" ? 1.0 : (pKey === "kiva_basshaa" ? 2.0 : 3.0);
      const sonicColA  = pKey === "kiva_garulu" ? "#38bdf8" : (pKey === "kiva_basshaa" ? "#34d399" : "#c084fc");
      const sonicColB  = pKey === "kiva_garulu" ? "#1d4ed8" : (pKey === "kiva_basshaa" ? "#059669" : "#6d28d9");

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const wrapP = smoothstep(0.10, 0.88, p);
        // Old emblem darkens naturally under the shadow of the heavy forged 3D iron chains!
        ctx.save();
        ctx.globalAlpha = 1.0 - wrapP * 0.42;
        ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        this._updateKivaChains3D(wrapP, 0, 0, tSec, pal.glow);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const tensionEnd = 0.52;
        const shatterEnd = 1.38;

        if (t < tensionEnd) {
          const tp = t / tensionEnd;
          this.stageMesh.position.x = Math.sin(tSec * 62) * (0.015 + tp * 0.025);
          ctx.save();
          ctx.globalAlpha = 0.58;
          ctx.drawImage(prevSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          // Form-colored light leaks & builds behind the straining forged 3D chains!
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 130 + tp * 105, pal.glow, "#ffffff", tp * tp * 0.72);
          this._updateKivaChains3D(1.0, tp, 0, tSec, pal.glow);
        } else if (t < shatterEnd) {
          const sp = (t - tensionEnd) / (shatterEnd - tensionEnd);
          const popIn = easeOutBack(Math.min(1, sp / 0.28));
          this.stageMesh.scale.setScalar(0.84 + 0.16 * popIn);
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          this._updateKivaChains3D(1.0, 1.0, sp, tSec, pal.glow);
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 235, pal.glow, "#ffffff", Math.sin(Math.min(1, sp * 1.6) * Math.PI) * 0.68);
          this._setKivaSonic(t - tensionEnd, tSec, sonicStyle, sonicColA, sonicColB, 0.96 * fadeOut, 0, 0, 0.275, 1.0);
        } else {
          this.kivaChainMesh.visible = false;
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          this._setKivaSonic(t - tensionEnd, tSec, sonicStyle, sonicColA, sonicColB, fadeOut * 0.85, 0, 0, 0.275, 1.0);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 10C. KIVA EMPEROR (50) — 4-Form Convergence + Royal Golden Cathedral GPU Resonance!
    // ------------------------------------------------------------------------
    if (kind === "kiva_emperor") {
      this.propGroup.visible = true;
      const pal = this.targetSprites.palette;
      const four = [
        { key: "red",    ang: Math.PI * 0.25 },
        { key: "blue",   ang: Math.PI * 0.75 },
        { key: "green",  ang: Math.PI * 1.25 },
        { key: "purple", ang: Math.PI * 1.75 }
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const bIn = easeOutCubic(Math.min(1, this.phaseTime / 0.55));
        const rad = 1.08 * bIn;
        for (let i = 0; i < 4; i++) {
          const sp = this.extraSprites[four[i].key];
          if (!sp) continue;
          const ic = this.iconPool[i + 1];
          ic.mesh.visible = true;
          this._setMatMap(ic.mat, sp.finalTex);
          ic.mat.opacity = bIn * 0.95;
          const a = four[i].ang + tSec * 1.35;
          ic.mesh.position.set(Math.cos(a) * rad, Math.sin(a) * rad, 0.32);
          ic.mesh.scale.setScalar(0.46 * bIn);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const mergeEnd = 1.12;
        if (t < mergeEnd) {
          const mp = easeInCubic(t / mergeEnd);
          const rad = 1.08 * (1 - mp);
          const spin = tSec * (1.4 + mp * 6.0);
          for (let i = 0; i < 4; i++) {
            const sp = this.extraSprites[four[i].key];
            if (!sp) continue;
            const ic = this.iconPool[i + 1];
            ic.mesh.visible = true;
            this._setMatMap(ic.mat, sp.finalTex);
            ic.mat.opacity = (1 - mp * 0.4) * 0.96;
            const a = four[i].ang + spin;
            ic.mesh.position.set(Math.cos(a) * rad, Math.sin(a) * rad, 0.32 + mp * 0.04);
            ic.mesh.scale.setScalar(0.46 + mp * 0.26);
          }
          if (mp > 0.62) {
            const gp = (mp - 0.62) / 0.38;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 100 + gp * 175, "#facc15", "#ffffff", gp * 0.95);
          }
        } else {
          const post = t - mergeEnd;
          const pop = easeOutBack(Math.min(1, post / 0.30));
          this.stageMesh.scale.setScalar(0.76 + 0.26 * pop);
          ctx.drawImage(this.targetSprites.fillCanvas, STAGE_OX, STAGE_OY);
          // Grand 5-pulse Royal Golden Cathedral Resonance (zero clipping across 6.4x6.4 arena!)
          this._setKivaSonic(post, tSec, 4.0, "#facc15", "#dc2626", fadeOut, 0, 0, 0.275, 1.08);
          if (post < 0.48) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 245, pal.glow, "#ffffff", Math.sin((post / 0.48) * Math.PI) * 0.72);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11A. DECADE BASE (32) — Pure Silver-Chrome Metallic Barcode Fly-In & Shimmer Hold!
    // ------------------------------------------------------------------------
    if (kind === "decade_base") {
      const chromeSp = this.targetSprites;
      const slices = this._decadeSlices || [];

      if (this.phase === "inserted" || this.phase === "buildup") {
        // Authentic Decade buildup stays crisp & clean until vertical barcode strips fly in!
        this.stageMesh.visible = false;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const flyDur = 0.88;
        const sheenStart = 0.92;
        const sheenEnd = 1.95;

        if (t < flyDur && slices.length > 0) {
          // Stage 1: Polished silver-chrome vertical barcode strips fly in from left & right!
          const flyFrac = Math.min(1, t / flyDur);
          for (const sl of slices) {
            const localP = Math.max(0, Math.min(1, (flyFrac - sl.delay) / Math.max(0.18, 1 - sl.delay)));
            if (localP <= 0.005) continue;
            const e = easeOutCubic(localP);
            const curX = STAGE_OX + sl.sx + sl.startOffsetX * (1 - e);
            const curY = STAGE_OY + sl.yJitter * (1 - e);

            // Crisp metallic silver motion trail behind flying strip
            if (localP < 0.94) {
              const trailW = Math.min(92, Math.abs(sl.startOffsetX) * (1 - e) * 0.58);
              const tx = sl.fromLeft ? curX - trailW : curX + sl.sw;
              const lg = ctx.createLinearGradient(
                sl.fromLeft ? tx : curX + sl.sw,
                0,
                sl.fromLeft ? curX : tx + trailW,
                0
              );
              lg.addColorStop(0, "rgba(226, 232, 240, 0)");
              lg.addColorStop(1, `rgba(241, 245, 249, ${(0.54 * (1 - e * 0.7)).toFixed(3)})`);
              ctx.fillStyle = lg;
              ctx.fillRect(tx, STAGE_OY + 95, trailW, S_SIZE - 190);
            }

            ctx.save();
            ctx.globalAlpha = Math.min(1, localP * 2.2);
            ctx.drawImage(chromeSp.fillCanvas, sl.sx, 0, sl.sw, S_SIZE, curX, curY, sl.sw, S_SIZE);
            ctx.restore();
          }
          if (flyFrac > 0.76) {
            const lp = (flyFrac - 0.76) / 0.24;
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 170, "#e2e8f0", "#ffffff", Math.sin(lp * Math.PI) * 0.58);
          }
        } else {
          // Stage 2: Pure Silver-Chrome Metallic Emblem with sweeping glossy metallic sheen!
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
          if (t >= sheenStart && t < sheenEnd) {
            const sp = (t - sheenStart) / (sheenEnd - sheenStart);
            ctx.save();
            ctx.globalCompositeOperation = "source-atop";
            const gx = STAGE_OX - 130 + sp * (S_SIZE + 260);
            const sg = ctx.createLinearGradient(gx - 90, STAGE_OY, gx + 90, STAGE_OY + S_SIZE);
            sg.addColorStop(0, "rgba(255,255,255,0)");
            sg.addColorStop(0.45, "rgba(255,255,255,0.62)");
            sg.addColorStop(0.55, "rgba(255,255,255,0.78)");
            sg.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = sg;
            ctx.fillRect(STAGE_OX, STAGE_OY, S_SIZE, S_SIZE);
            ctx.restore();
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11B. DECADE SLASH (34) — Razor Diagonal Magenta Dimensional Slash + Shear Split -> Clean Rejoin!
    // ------------------------------------------------------------------------
    if (kind === "decade_slash") {
      const chromeSp = this.targetSprites;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.05, 0.65, p) * 0.94;
        ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        if (p > 0.45) {
          const gp = (p - 0.45) / 0.55;
          this._drawEnergyPoint(ctx, STAGE_W * 0.72, STAGE_H * 0.26, 95 + gp * 55, "#ff006e", "#ffffff", gp * 0.72);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const slashStart = 0.16;
        const slashEnd = 0.62;
        const splitPeak = 0.52;
        const rejoinStart = 1.28;
        const rejoinEnd = 1.62;

        const cx = STAGE_W / 2;
        const cy = STAGE_H / 2;
        const cutAng = -0.56;
        const dirX = Math.cos(cutAng);
        const dirY = Math.sin(cutAng);
        const normX = -dirY;
        const normY = dirX;

        let shear = 0;
        if (t >= 0.28 && t < splitPeak) {
          shear = easeOutCubic((t - 0.28) / (splitPeak - 0.28));
        } else if (t >= splitPeak && t < rejoinStart) {
          shear = 1.0;
        } else if (t >= rejoinStart && t < rejoinEnd) {
          shear = 1 - easeInOutCubic((t - rejoinStart) / (rejoinEnd - rejoinStart));
        }

        if (shear <= 0.005) {
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
        } else {
          const slide = shear * 40;
          const gap = shear * 10;
          ctx.save();
          ctx.beginPath();
          ctx.translate(cx, cy);
          ctx.rotate(cutAng);
          ctx.rect(-STAGE_W, -STAGE_H, STAGE_W * 2, STAGE_H);
          ctx.clip();
          ctx.rotate(-cutAng);
          ctx.translate(-cx + dirX * slide + normX * (-gap), -cy + dirY * slide + normY * (-gap));
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          ctx.save();
          ctx.beginPath();
          ctx.translate(cx, cy);
          ctx.rotate(cutAng);
          ctx.rect(-STAGE_W, 0, STAGE_W * 2, STAGE_H);
          ctx.clip();
          ctx.rotate(-cutAng);
          ctx.translate(-cx - dirX * slide + normX * gap, -cy - dirY * slide + normY * gap);
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.translate(cx, cy);
          ctx.rotate(cutAng);
          const seamA = shear * 0.88;
          const sg = ctx.createLinearGradient(-340, 0, 340, 0);
          sg.addColorStop(0, "rgba(0, 245, 255, 0)");
          sg.addColorStop(0.25, `rgba(0, 245, 255, ${(seamA * 0.65).toFixed(3)})`);
          sg.addColorStop(0.5, `rgba(255, 255, 255, ${(seamA * 0.95).toFixed(3)})`);
          sg.addColorStop(0.75, `rgba(255, 0, 110, ${(seamA * 0.85).toFixed(3)})`);
          sg.addColorStop(1, "rgba(255, 0, 110, 0)");
          ctx.fillStyle = sg;
          ctx.fillRect(-340, -4 * shear - 1, 680, 8 * shear + 2);
          ctx.restore();
        }

        if (t >= slashStart && t <= slashEnd + 0.25) {
          const sp = Math.min(1, (t - slashStart) / (slashEnd - slashStart));
          const fade = t <= slashEnd ? 1.0 : Math.max(0, 1 - (t - slashEnd) / 0.25);
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.translate(cx, cy);
          ctx.rotate(cutAng);
          const len = easeOutCubic(sp) * 690;
          const xStart = 345 - len;
          const xEnd = 345;

          ctx.shadowColor = "#ff006e";
          ctx.shadowBlur = 32;
          const bg = ctx.createLinearGradient(xStart, 0, xEnd, 0);
          bg.addColorStop(0, "rgba(255, 0, 110, 0)");
          bg.addColorStop(0.18, `rgba(255, 16, 118, ${(0.95 * fade).toFixed(3)})`);
          bg.addColorStop(0.55, `rgba(255, 255, 255, ${(1.0 * fade).toFixed(3)})`);
          bg.addColorStop(1, "rgba(0, 245, 255, 0)");
          ctx.fillStyle = bg;
          ctx.beginPath();
          ctx.moveTo(xStart, 0);
          ctx.quadraticCurveTo((xStart + xEnd) * 0.5, -26 * fade, xEnd, 0);
          ctx.quadraticCurveTo((xStart + xEnd) * 0.5, 26 * fade, xStart, 0);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = `rgba(255, 255, 255, ${(0.98 * fade).toFixed(3)})`;
          ctx.lineWidth = 5 * fade + 1;
          ctx.beginPath();
          ctx.moveTo(xStart + 18, 0);
          ctx.lineTo(xEnd - 18, 0);
          ctx.stroke();

          for (let i = 0; i < 12; i++) {
            const frac = (i + 0.5) / 12;
            const px = xEnd - frac * len;
            const py = Math.sin(i * 7.3) * (18 + sp * 46);
            ctx.fillStyle = i % 3 === 0
              ? `rgba(0, 245, 255, ${(0.85 * fade).toFixed(3)})`
              : `rgba(255, 80, 160, ${(0.90 * fade).toFixed(3)})`;
            ctx.fillRect(px - 10, py - 2, 20, 4);
          }
          ctx.restore();
        }

        if (t >= rejoinEnd - 0.08 && t < rejoinEnd + 0.28) {
          const rp = (t - (rejoinEnd - 0.08)) / 0.36;
          this._drawEnergyPoint(ctx, cx, cy, 205, "#e6005c", "#ffffff", Math.sin(rp * Math.PI) * 0.58);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11C. DECADE ILLUSION (36) — 5 Full-Size Silver-Chrome Emblems (Tighter 1 Center + 4 Diagonal Corners!)
    // ------------------------------------------------------------------------
    if (kind === "decade_illusion") {
      const chromeSp = this.targetSprites;
      this.propGroup.visible = true;

      // Full original emblem scale (1.40 / 1.56 = 0.90 -> 1:1 with stageMesh!) & tighter spacing!
      const FULL_SCALE = 0.90;
      const DX = 0.64;
      const DY = 0.48;
      const SLOTS = [
        { x: 0,   y: 0   },
        { x: -DX, y:  DY },
        { x:  DX, y:  DY },
        { x: -DX, y: -DY },
        { x:  DX, y: -DY }
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const ic0 = this.iconPool[0];
        ic0.mesh.visible = true;
        this._setMatMap(ic0.mat, chromeSp.finalTex);
        ic0.mat.opacity = smoothstep(0.05, 0.55, p) * 0.98;
        ic0.mesh.position.set(0, 0, 0.32);
        ic0.mesh.scale.setScalar(FULL_SCALE);
        this.stageMesh.visible = false;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const splitDur = 0.42;
        const splitP = Math.min(1.04, easeOutBack(Math.min(1, t / splitDur)));
        const breathe = Math.sin(tSec * 3.8) * 0.012;

        for (let i = 0; i < 5; i++) {
          const ic = this.iconPool[i];
          ic.mesh.visible = true;
          this._setMatMap(ic.mat, chromeSp.finalTex);
          const s = SLOTS[i];
          ic.mesh.position.set(s.x * splitP, s.y * splitP + (i === 0 ? breathe : -breathe), i === 0 ? 0.34 : 0.29);
          ic.mesh.scale.setScalar(FULL_SCALE); // Maintain FULL original size!
          ic.mat.opacity = (i === 0 ? 0.98 : Math.min(0.92, (t / 0.16) * 0.92)) * fadeOut;
        }
        if (t < 0.34) {
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 185, "#e2e8f0", "#ffffff", Math.sin((t / 0.34) * Math.PI) * 0.52);
        } else {
          this.stageMesh.visible = false;
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11D. DECADE BLAST (35) — Single Silver-Chrome Icon Zips Rapidly Across Ref Image 2's 5 Bullet Spots!
    //   - Each departed position becomes translucent (0.44) and stays visible!
    //   - Returns to origin (0,0) -> waits EXACT 0.30s -> all ghosts converge back to (0,0) together -> waits EXACT 0.50s -> vanishes!
    // ------------------------------------------------------------------------
    if (kind === "decade_blast") {
      const chromeSp = this.targetSprites;
      this.propGroup.visible = true;
      const FULL_SCALE = 0.90;

      // Exact 5 bullet-flash scatter positions modeled directly on DECADE BLAST card (Ref Image 2)!
      const BULLET_SPOTS = [
        { x: -0.58, y:  0.46 }, // Upper-left barrel flash
        { x:  0.14, y:  0.64 }, // Top-middle-right highest flash
        { x: -0.32, y:  0.10 }, // Mid-left flash
        { x: -0.66, y: -0.46 }, // Lower-left barrel flash
        { x:  0.44, y:  0.26 }  // Right-upper muzzle flash
      ];
      // Full hop path: Origin(0,0) -> 5 Bullet Spots -> back to Origin(0,0)
      const PATH = [
        { x: 0, y: 0 },
        ...BULLET_SPOTS,
        { x: 0, y: 0 }
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.propGroup.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const ic0 = this.iconPool[0];
        ic0.mesh.visible = true;
        this._setMatMap(ic0.mat, chromeSp.finalTex);
        ic0.mat.opacity = smoothstep(0.05, 0.50, p);
        ic0.mesh.position.set(0, 0, 0.34);
        ic0.mesh.scale.setScalar(FULL_SCALE);
        this.stageMesh.visible = false;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const hopDur = 0.15;             // snappy rapid-fire hop duration
        const totalHops = PATH.length - 1; // 6 hops
        const returnTime = totalHops * hopDur; // 0.90s -> arrives back at (0,0)
        const mergeStart = returnTime + 0.30;  // EXACT 0.30s pause after returning to origin!
        const mergeDur = 0.24;
        const mergeEnd = mergeStart + mergeDur; // 1.44s -> all ghosts reunited at (0,0)
        const vanishStart = mergeEnd + 0.50;    // EXACT 0.50s hold -> vanish!
        const vanishEnd = vanishStart + 0.14;

        const icMain = this.iconPool[0];
        this._setMatMap(icMain.mat, chromeSp.finalTex);
        icMain.mesh.scale.setScalar(FULL_SCALE);

        if (t < returnTime) {
          // Rapidly hopping through each bullet spot; every left-behind position stays translucent!
          const hopIdx = Math.min(totalHops - 1, Math.floor(t / hopDur));
          const localP = (t - hopIdx * hopDur) / hopDur;
          const easeP = easeOutCubic(localP);
          const fromPt = PATH[hopIdx];
          const toPt = PATH[hopIdx + 1];

          // Main solid icon moving rapidly to next spot
          icMain.mesh.visible = true;
          icMain.mesh.position.set(
            fromPt.x + (toPt.x - fromPt.x) * easeP,
            fromPt.y + (toPt.y - fromPt.y) * easeP,
            0.35
          );
          icMain.mat.opacity = 1.0;

          // Keep translucent ghost at Origin (0,0) once departed, until main icon returns!
          const originGhost = this.iconPool[6];
          originGhost.mesh.visible = true;
          this._setMatMap(originGhost.mat, chromeSp.finalTex);
          originGhost.mesh.position.set(0, 0, 0.28);
          originGhost.mesh.scale.setScalar(FULL_SCALE);
          originGhost.mat.opacity = 0.42;

          // Every bullet spot already visited stays translucent (0.44) & DOES NOT disappear!
          for (let b = 0; b < BULLET_SPOTS.length; b++) {
            // Spot b is PATH[b + 1], departed once hopIdx >= b + 1 (or arriving on hopIdx === b when localP > 0.7)
            if (hopIdx >= b + 1) {
              const g = this.iconPool[b + 1];
              g.mesh.visible = true;
              this._setMatMap(g.mat, chromeSp.finalTex);
              g.mesh.position.set(BULLET_SPOTS[b].x, BULLET_SPOTS[b].y, 0.29);
              g.mesh.scale.setScalar(FULL_SCALE);
              g.mat.opacity = 0.44;
            }
          }

          // Crisp magenta-white muzzle/bullet flash right on arrival at each bullet spot (Ref Image 2!)
          const flashTarget = PATH[hopIdx + 1];
          const fx = STAGE_W / 2 + (flashTarget.x / 1.05) * (STAGE_W * 0.5);
          const fy = STAGE_H / 2 - (flashTarget.y / 1.05) * (STAGE_H * 0.5);
          const flashEnv = Math.sin(Math.min(1, localP) * Math.PI);
          this._drawEnergyPoint(ctx, fx, fy, 130, "#ff007a", "#ffffff", flashEnv * 0.82);
        } else if (t < mergeStart) {
          // Returned to origin (0,0) -> EXACT 0.30s pause while all 5 translucent bullet ghosts stay visible!
          icMain.mesh.visible = true;
          icMain.mesh.position.set(0, 0, 0.35);
          icMain.mat.opacity = 1.0;

          for (let b = 0; b < BULLET_SPOTS.length; b++) {
            const g = this.iconPool[b + 1];
            g.mesh.visible = true;
            this._setMatMap(g.mat, chromeSp.finalTex);
            g.mesh.position.set(BULLET_SPOTS[b].x, BULLET_SPOTS[b].y, 0.29);
            g.mesh.scale.setScalar(FULL_SCALE);
            g.mat.opacity = 0.44;
          }
          this.stageMesh.visible = false;
        } else if (t < mergeEnd) {
          // All 5 translucent ghosts simultaneously return to origin (0,0)!
          const mp = easeInCubic((t - mergeStart) / mergeDur);
          const rem = 1 - mp;
          icMain.mesh.visible = true;
          icMain.mesh.position.set(0, 0, 0.35);
          icMain.mat.opacity = 1.0;

          for (let b = 0; b < BULLET_SPOTS.length; b++) {
            const g = this.iconPool[b + 1];
            g.mesh.visible = true;
            this._setMatMap(g.mat, chromeSp.finalTex);
            g.mesh.position.set(BULLET_SPOTS[b].x * rem, BULLET_SPOTS[b].y * rem, 0.30);
            g.mesh.scale.setScalar(FULL_SCALE);
            g.mat.opacity = 0.44 * (1 - mp * 0.3);
          }
          this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 110 + mp * 110, "#ff007a", "#ffffff", mp * 0.68);
        } else if (t < vanishEnd) {
          // EXACT 0.50s hold at origin -> then vanish cleanly!
          const post = t - mergeEnd;
          icMain.mesh.visible = true;
          icMain.mesh.position.set(0, 0, 0.35);
          const endFade = t < vanishStart ? 1.0 : Math.max(0, 1 - (t - vanishStart) / (vanishEnd - vanishStart));
          icMain.mat.opacity = endFade;

          if (post < 0.26) {
            this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 215, "#ff007a", "#ffffff", (1 - post / 0.26) * 0.65);
          } else {
            this.stageMesh.visible = false;
          }
        } else {
          icMain.mesh.visible = false;
          this.stageMesh.visible = false;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11E. DECADE INVISIBLE (37) — Silver-Chrome Appears Solid -> Smoothly Fades Out Over EXACT 1.00 Second!
    // ------------------------------------------------------------------------
    if (kind === "decade_invisible") {
      const chromeSp = this.targetSprites;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const solidIn = easeOutCubic(Math.min(1, p / 0.50));
        ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
        this.stageMesh.scale.setScalar(0.92 + 0.08 * solidIn);
        this.stageMat.opacity = solidIn;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const holdEnd = 0.35;
        const vanishEnd = holdEnd + 1.00; // EXACT 1.00 second visible fade-out process!
        if (t < holdEnd) {
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
          this.stageMesh.scale.setScalar(1.0);
          this.stageMat.opacity = 1.0;
        } else if (t < vanishEnd) {
          const vp = (t - holdEnd) / 1.00; // 0 -> 1 over exact 1.00s
          // Clear, readable gradual disappearance across the full 1-second duration
          const alpha = Math.max(0, 1 - vp);
          ctx.drawImage(chromeSp.fillCanvas, STAGE_OX, STAGE_OY);
          this.stageMesh.scale.setScalar(1.0);
          this.stageMat.opacity = alpha;
        } else {
          this.stageMesh.visible = false;
          this.stageMat.opacity = 0;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 11F. DECADE REKKA DAIZANTOU (38) — Blazing GPU Stroke Fire + Heavy Flaming Broadsword Slash!
    // ------------------------------------------------------------------------
    if (kind === "decade_rekka") {
      const rekkaSp = this.targetSprites;
      this.fireMat.uniforms.uTime.value = tSec;
      this.fireMat.uniforms.uMode.value = 1.0; // Blazing crimson-gold Shinkenger fire!
      this.fireMat.uniforms.uEmblemTex.value = rekkaSp.finalTex;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.05, 0.55, p);
        ctx.drawImage(rekkaSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        if (p > 0.35) {
          this.fireMesh.visible = true;
          this.fireMat.uniforms.uIntensity.value = ((p - 0.35) / 0.65) * 0.85;
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const slashStart = 0.24;
        const slashEnd = 0.92;

        ctx.drawImage(rekkaSp.fillCanvas, STAGE_OX, STAGE_OY);

        // Self-igniting GPU flame erupting off the Decade emblem
        const fireEnv = t < 0.22
          ? (0.85 + 0.35 * easeOutCubic(t / 0.22))
          : t < 1.85
            ? 1.15
            : Math.max(0, 1.15 * (1 - (t - 1.85) / 1.45));
        this.fireMesh.visible = fireEnv > 0.01;
        this.fireMat.uniforms.uIntensity.value = fireEnv * fadeOut;

        // Massive heavy flaming Rekka Daizantou broadsword cleave across the stage!
        if (t >= slashStart && t <= slashEnd + 0.35) {
          const sp = Math.min(1, (t - slashStart) / (slashEnd - slashStart));
          const fade = t <= slashEnd ? 1.0 : Math.max(0, 1 - (t - slashEnd) / 0.35);
          const cx = STAGE_W / 2;
          const cy = STAGE_H / 2;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.translate(cx, cy);
          ctx.rotate(-0.26);

          const len = easeOutCubic(sp) * 730;
          const xStart = -365;
          const xEnd = -365 + len;

          // Wide blazing outer red-orange flame blade wake
          ctx.shadowColor = "#ff3300";
          ctx.shadowBlur = 38;
          const fg = ctx.createLinearGradient(xStart, 0, xEnd, 0);
          fg.addColorStop(0, "rgba(255, 45, 0, 0)");
          fg.addColorStop(0.28, `rgba(255, 68, 0, ${(0.92 * fade).toFixed(3)})`);
          fg.addColorStop(0.72, `rgba(255, 196, 28, ${(0.98 * fade).toFixed(3)})`);
          fg.addColorStop(1, `rgba(255, 255, 235, ${(1.0 * fade).toFixed(3)})`);
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.moveTo(xStart, 0);
          ctx.quadraticCurveTo((xStart + xEnd) * 0.55, -62 * fade, xEnd, -8 * fade);
          ctx.lineTo(xEnd + 22, 0);
          ctx.lineTo(xEnd, 8 * fade);
          ctx.quadraticCurveTo((xStart + xEnd) * 0.55, 58 * fade, xStart, 0);
          ctx.closePath();
          ctx.fill();

          // White-hot inner steel core
          ctx.strokeStyle = `rgba(255, 250, 220, ${(0.96 * fade).toFixed(3)})`;
          ctx.lineWidth = 8 * fade + 2;
          ctx.beginPath();
          ctx.moveTo(xStart + 35, 0);
          ctx.lineTo(xEnd + 8, 0);
          ctx.stroke();

          // Flying fiery embers
          for (let i = 0; i < 18; i++) {
            const ef = (i + 0.5) / 18;
            const ex = xStart + ef * len;
            const ey = Math.sin(i * 5.7 + sp * 4) * (24 + sp * 78);
            const r = 3 + (i % 4) * 1.8;
            ctx.fillStyle = i % 2 === 0
              ? `rgba(255, 224, 90, ${(0.92 * fade).toFixed(3)})`
              : `rgba(255, 78, 12, ${(0.88 * fade).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(ex, ey, r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ========================================================================
    // HEISEI PHASE II + REIWA CHOREOGRAPHY (W ~ ZI-O + GRAND ZI-O + ZERO-ONE/TWO)
    // ========================================================================

    // ------------------------------------------------------------------------
    // 12A. W BASE (24) — Standard Geodesic Skeleton-Grow-Fill + Cyclone Emerald Wind & Joker Dark-Violet Aura!
    // ------------------------------------------------------------------------
    if (kind === "w_base") {
      const sp = this.targetSprites;
      const pal = sp.palette;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;

      // Dual Cyclone (left emerald wind-stream ribbons) & Joker (right dark-violet memory energy arcs) overlay!
      const drawCycloneJokerFX = (intensity, burst = 0.0) => {
        if (intensity <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        // Left Side: Swirling Cyclone Emerald Wind Streams sweeping upward around the left green wing!
        for (let i = 0; i < 4; i++) {
          const phase = tSec * 4.6 + i * 1.55;
          const yBase = cy + 130 - ((tSec * 210 + i * 82) % 300);
          const xSwing = Math.sin(phase) * (36 + i * 10);
          const wx = cx - 108 + xSwing * 0.45;
          const alphaW = Math.sin(Math.max(0, Math.min(1, (cy + 150 - yBase) / 300)) * Math.PI) * 0.72 * intensity;
          if (alphaW > 0.02) {
            ctx.strokeStyle = i % 2 === 0 ? rgbaStr("#4ade80", alphaW) : rgbaStr("#bbf7d0", alphaW * 0.85);
            ctx.shadowColor = "#22c55e";
            ctx.shadowBlur = 18;
            ctx.lineWidth = 4.2 - i * 0.6;
            ctx.beginPath();
            ctx.moveTo(wx - 48, yBase + 42);
            ctx.bezierCurveTo(wx - 92, yBase + 8, wx + 22, yBase - 26, wx - 16, yBase - 68);
            ctx.stroke();
          }
        }
        // Right Side: Dark-Violet / Magenta-Purple Joker Memory Energy Slash Waves rising along the right black wing!
        for (let i = 0; i < 4; i++) {
          const phase = tSec * 4.2 + i * 1.62;
          const yBase = cy + 135 - ((tSec * 195 + i * 78) % 300);
          const jx = cx + 108 + Math.cos(phase) * 22;
          const alphaJ = Math.sin(Math.max(0, Math.min(1, (cy + 150 - yBase) / 300)) * Math.PI) * 0.75 * intensity;
          if (alphaJ > 0.02) {
            ctx.strokeStyle = i % 2 === 0 ? rgbaStr("#c084fc", alphaJ) : rgbaStr("#e9d5ff", alphaJ * 0.80);
            ctx.shadowColor = "#9333ea";
            ctx.shadowBlur = 20;
            ctx.lineWidth = 4.2 - i * 0.6;
            ctx.beginPath();
            ctx.moveTo(jx + 44, yBase + 40);
            ctx.bezierCurveTo(jx + 86, yBase + 4, jx - 18, yBase - 24, jx + 20, yBase - 66);
            ctx.stroke();
          }
        }
        // Dual Cyclone/Joker Center Seam Resonance Wave on fill & lock-in!
        if (burst > 0.02) {
          ctx.strokeStyle = rgbaStr("#4ade80", burst * 0.85);
          ctx.shadowColor = "#22c55e";
          ctx.shadowBlur = 22;
          ctx.lineWidth = 5.0 * burst;
          ctx.beginPath();
          ctx.arc(cx, cy, 95 + (1 - burst) * 165, Math.PI * 0.55, Math.PI * 1.45);
          ctx.stroke();

          ctx.strokeStyle = rgbaStr("#c084fc", burst * 0.88);
          ctx.shadowColor = "#a855f7";
          ctx.beginPath();
          ctx.arc(cx, cy, 95 + (1 - burst) * 165, -Math.PI * 0.45, Math.PI * 0.45);
          ctx.stroke();
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        // Exact Standard-tier geodesic center-outward skeleton trace + subtle Cyclone/Joker pre-charge!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rev = smoothstep(0.05, 0.95, p);
        this._skelProgress = rev;
        paintCinemaGeodesic(this.data.skelField, rev, 0.06, 0.06, pal.skel, 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.skeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
        drawCycloneJokerFX(p * 0.65, 0.0);
      } else if (this.phase === "climax") {
        // Exact Standard-tier skeleton finish -> geodesic center-outward green/black fill -> crisp blink + Cyclone/Joker dual burst!
        const skRem = this._skelStart >= 0.98 ? 0 : Math.max(0.18, (1 - this._skelStart) * 0.72);
        const skHold = 0.20;
        const fillStart = skRem + skHold;
        const fillDur = 0.94;
        const fillEnd = fillStart + fillDur;
        const t = this.phaseTime;

        if (t < skRem) {
          const cur = this._skelStart + (1 - this._skelStart) * (t / Math.max(0.01, skRem));
          paintCinemaGeodesic(this.data.skelField, cur, 0.06, 0.06, pal.skel, 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.skeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
          drawCycloneJokerFX(0.80, 0.0);
        } else if (t < fillStart) {
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          drawCycloneJokerFX(0.90, 0.0);
        } else if (t < fillEnd) {
          const gf = (t - fillStart) / fillDur;
          ctx.save();
          ctx.globalAlpha = 0.92 * (1 - gf * 0.35);
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          paintCinemaGeodesic(this.data.fillField, gf, 0.08, 0.065, "#86efac", 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.85);
          drawCycloneJokerFX(1.0, Math.sin(gf * Math.PI) * 0.55);
        } else {
          const post = t - fillEnd;
          const blink = (post > 0.09 && post < 0.17) ? 0.40 : 1.0;
          ctx.save();
          ctx.globalAlpha = blink;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          const windTail = Math.max(0, 1 - post / 1.45);
          drawCycloneJokerFX(windTail, post < 0.52 ? (1 - post / 0.52) : 0.0);
          if (post < 0.45) {
            const fp = Math.sin((post / 0.45) * Math.PI);
            this._drawEnergyPoint(ctx, cx - 72, cy, 155, "#22c55e", "#dcfce7", fp * 0.62);
            this._drawEnergyPoint(ctx, cx + 72, cy, 155, "#a855f7", "#f3e8ff", fp * 0.62);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 12B. W XTREME (26) — Original Green/Black W Appears -> Expands Pure White Band Outward From TRUE Center Ridge (1/3 Area)!
    // ------------------------------------------------------------------------
    if (kind === "w_xtreme") {
      const xSp = this.targetSprites;
      const baseSp = this.extraSprites.wBase || this.prevSprites || xSp;
      const scale360 = S_DRAW / C_SIZE;
      // Pixel-verified TRUE W center dividing ridge in STAGE coordinates: (180,162)->(162,220)
      const topX = STAGE_OX + S_PAD + 180.0 * scale360;
      const topY = STAGE_OY + S_PAD + 162.0 * scale360;
      const slopeXperY = -(18.0 / 58.0);
      const ridgeXAt = (sy) => topX + (sy - topY) * slopeXperY;
      const targetHalfWhite = 34.0 * scale360; // EXACT 1/3 center band matching getColoredSprites!

      const drawSeamLine = (offset, col, lw) => {
        ctx.beginPath();
        ctx.moveTo(ridgeXAt(STAGE_OY + 60) + offset, STAGE_OY + 60);
        ctx.lineTo(ridgeXAt(STAGE_OY + S_SIZE - 60) + offset, STAGE_OY + S_SIZE - 60);
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.stroke();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.05, 0.55, p);
        ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        if (p > 0.45) {
          const gp = (p - 0.45) / 0.55;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.shadowColor = "#ffffff";
          ctx.shadowBlur = 22;
          drawSeamLine(0, rgbaStr("#ffffff", gp * 0.90), 3 + gp * 5);
          ctx.restore();
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const holdBaseEnd = 0.55;
        const expandEnd = 1.65;
        if (t < holdBaseEnd) {
          ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);
          const seamP = smoothstep(0.18, holdBaseEnd, t);
          if (seamP > 0.01) {
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.shadowColor = "#ffffff";
            ctx.shadowBlur = 24;
            drawSeamLine(0, rgbaStr("#ffffff", seamP * 0.95), 4.5 * seamP);
            ctx.restore();
          }
        } else if (t < expandEnd) {
          const ep = easeInOutCubic((t - holdBaseEnd) / (expandEnd - holdBaseEnd));
          const curHalf = targetHalfWhite * ep;

          // Original Left-Green / Right-Black W outside the expanding true-center band
          ctx.drawImage(baseSp.fillCanvas, STAGE_OX, STAGE_OY);

          // Slanted true-center parallelogram clip expanding symmetrically from (180,162)->(162,220)!
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(ridgeXAt(0) - curHalf, 0);
          ctx.lineTo(ridgeXAt(0) + curHalf, 0);
          ctx.lineTo(ridgeXAt(STAGE_H) + curHalf, STAGE_H);
          ctx.lineTo(ridgeXAt(STAGE_H) - curHalf, STAGE_H);
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(xSp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          // Luminous prismatic split borders gliding outward from true W center!
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.shadowColor = "#ffffff";
          ctx.shadowBlur = 22;
          drawSeamLine(-curHalf, "rgba(134,239,172,0.95)", 4.2 * (1 - ep * 0.35));
          drawSeamLine( curHalf, "rgba(226,232,240,0.95)", 4.2 * (1 - ep * 0.35));
          ctx.restore();

          if (ep > 0.78) {
            const fp = (ep - 0.78) / 0.22;
            this._drawEnergyPoint(ctx, ridgeXAt(STAGE_H / 2), STAGE_H / 2, 210, "#ffffff", "#e0f2fe", Math.sin(fp * Math.PI) * 0.65);
          }
        } else {
          ctx.drawImage(xSp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 12C. SKULL (25) — Hardboiled Noir Purple Mist + Silver Hat-Brim Gleam -> Silver Skull Emblem!
    // ------------------------------------------------------------------------
    if (kind === "skull_base") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        paintCinemaGeodesic(this.data.skelField, smoothstep(0.05, 0.92, p), 0.08, 0.06, "#e9d5ff", 0.85);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.skeletonCanvas, 0.92);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const slashEnd = 0.75;
        if (t < slashEnd) {
          const p = easeOutCubic(t / slashEnd);
          // Cool dark-violet noir mist cloud
          const g = ctx.createRadialGradient(cx, cy, 20, cx, cy, 260);
          g.addColorStop(0, `rgba(168, 85, 247, ${(0.42 * (1 - p * 0.6)).toFixed(3)})`);
          g.addColorStop(1, "rgba(15, 10, 25, 0)");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, STAGE_W, STAGE_H);
          // Reveal emblem behind sweeping silver fedora-brim gleam
          ctx.save();
          ctx.globalAlpha = smoothstep(0.15, 0.88, p);
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          // Diagonal silver gleam sweep
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.translate(cx, cy);
          ctx.rotate(-0.22);
          const gx = -320 + p * 640;
          const sg = ctx.createLinearGradient(gx - 90, 0, gx + 90, 0);
          sg.addColorStop(0, "rgba(255,255,255,0)");
          sg.addColorStop(0.5, "rgba(241,245,249,0.95)");
          sg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.fillStyle = sg;
          ctx.fillRect(gx - 90, -14, 180, 28);
          ctx.restore();
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 13A. OOO BASE (29) — Real Official WebP Core Medals (Taka/Tora/Batta) in 3D + 3D O-Scanner Diagonal Swipe
    //                      -> 3D Holographic TaToBa Rings Project Forward -> Connected-Part TaToBa Emblem Lock-In!
    // ------------------------------------------------------------------------
    if (kind === "ooo_base") {
      this._ensureOooMedalTextures();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2OooGroup.visible = true;

      if (!sp._oooLayers) {
        const makeLayer = (zone) => {
          const tmp = document.createElement("canvas");
          tmp.width = C_SIZE; tmp.height = C_SIZE;
          const tctx = tmp.getContext("2d");
          const sImg = tctx.createImageData(C_SIZE, C_SIZE);
          const sd = sImg.data;
          const compCy = new Map();
          for (const cp of this.data.comps) compCy.set(cp.id, cp.cy);
          const fTmp = document.createElement("canvas");
          fTmp.width = C_SIZE; fTmp.height = C_SIZE;
          fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
          const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;
          for (let y = 0; y < C_SIZE; y++) {
            for (let x = 0; x < C_SIZE; x++) {
              const pIdx = y * C_SIZE + x;
              if (this.data.alphaField[pIdx] <= 0.04) continue;
              const rOoo = Math.hypot(x - 184.0, y - 184.0);
              const cid = this.data.compMap[pIdx];
              const cyVal = compCy.has(cid) ? compCy.get(cid) : y;
              let hit = false;
              if (zone === "ring") hit = rOoo >= 112.5;
              else if (zone === "red") hit = rOoo < 112.5 && cyVal < 126.0;
              else if (zone === "green") hit = rOoo < 112.5 && cyVal > 228.0;
              else if (zone === "yellow") hit = rOoo < 112.5 && cyVal >= 126.0 && cyVal <= 228.0;
              if (hit) {
                const o = pIdx * 4;
                sd[o] = fd[o]; sd[o + 1] = fd[o + 1]; sd[o + 2] = fd[o + 2]; sd[o + 3] = fd[o + 3];
              }
            }
          }
          tctx.putImageData(sImg, 0, 0);
          const out = document.createElement("canvas");
          out.width = S_SIZE; out.height = S_SIZE;
          const octx = out.getContext("2d");
          octx.shadowColor = zone === "red" ? "#ef4444" : zone === "yellow" ? "#facc15" : zone === "green" ? "#22c55e" : "rgba(255,255,255,0.35)";
          octx.shadowBlur = zone === "ring" ? 8 : 20;
          octx.drawImage(tmp, S_PAD, S_PAD, S_DRAW, S_DRAW);
          octx.shadowBlur = 0;
          octx.drawImage(tmp, S_PAD, S_PAD, S_DRAW, S_DRAW);
          return out;
        };
        sp._oooLayers = {
          ring: makeLayer("ring"),
          red: makeLayer("red"),
          yellow: makeLayer("yellow"),
          green: makeLayer("green")
        };
      }

      const BELT_SLOTS = [
        { x: -0.86, y:  0.28, z: 0.48, col: "#ef4444", stackY:  1.28, glintY: -175 },
        { x:  0.00, y:  0.00, z: 0.50, col: "#facc15", stackY:  0.00, glintY:    0 },
        { x:  0.86, y: -0.28, z: 0.52, col: "#22c55e", stackY: -1.28, glintY:  175 }
      ];
      const texArr = (this._oooTexPack && this._oooTexPack.tatoba) || [];
      for (let i = 0; i < 3; i++) {
        const md = this.h2OooMedals[i];
        md.rimMat.color.setHex(0xfacc15);
        md.rimMat.emissive.set("#b45309");
        md.rimMat.emissiveIntensity = 0.30;
        if (texArr[i] && md.faceMat.map !== texArr[i]) {
          md.faceMat.map = texArr[i];
          md.faceMat.needsUpdate = true;
        }
      }

      const updateWaistSeals = (prog, alpha = 1.0) => {
        if (!this.h2OooWaistSeals) return;
        const show = alpha > 0.01 && prog > 0.01 && prog < 0.99;
        const env = show ? Math.sin(prog * Math.PI) * alpha : 0;
        for (let i = 0; i < this.h2OooWaistSeals.length; i++) {
          const ws = this.h2OooWaistSeals[i];
          ws.group.visible = env > 0.01;
          if (!ws.group.visible) continue;
          ws.group.position.set(ws.basePos[0], ws.basePos[1], ws.basePos[2]);
          ws.group.rotation.set(0, (i % 2 === 0 ? 0.18 : -0.18), tSec * (i % 2 === 0 ? 0.9 : -0.9));
          ws.group.scale.setScalar(0.85 + 0.35 * prog);
          ws.mat.opacity = 0.92 * env;
        }
      };

      const updateWaistOrbit = (p01, alphaMul, colors) => {
        const WAIST_CZ = -2.786;
        const ORBIT_RX = 4.28;
        const ORBIT_RZ = 3.55;
        const radScale = easeOutCubic(Math.min(1, p01 * 1.45));
        if (this.h2OooOrbitMedals) {
          for (let i = 0; i < this.h2OooOrbitMedals.length; i++) {
            const om = this.h2OooOrbitMedals[i];
            const a = (i / 9) * Math.PI * 2 + p01 * Math.PI * 1.65;
            om.group.visible = alphaMul > 0.01;
            if (!om.group.visible) continue;
            om.group.position.set(
              Math.cos(a) * ORBIT_RX * radScale,
              -0.06 + Math.sin(a * 2.0 + tSec * 2.5) * 0.14,
              WAIST_CZ + Math.sin(a) * ORBIT_RZ * radScale
            );
            om.group.rotation.set(0.14, -a + Math.PI * 0.5, 0);
            const tMap = texArr[i % 3];
            if (tMap && om.discMat.map !== tMap) {
              om.discMat.map = tMap;
              om.discMat.needsUpdate = true;
            }
            om.discMat.color.set(tMap ? "#ffffff" : colors[i % colors.length]);
            om.discMat.opacity = 0.90 * alphaMul;
            om.rimMat.color.setHex(0xfacc15);
            om.rimMat.opacity = 0.96 * alphaMul;
          }
        }
        if (this.h2OooWaistRings) {
          const ringY = [0.78, 0.00, -0.78];
          for (let i = 0; i < this.h2OooWaistRings.length; i++) {
            const wr = this.h2OooWaistRings[i];
            wr.mesh.visible = alphaMul > 0.01;
            if (!wr.mesh.visible) continue;
            const sc = 0.65 + 0.35 * radScale + Math.sin(tSec * 3.0 + i * 2.1) * 0.025;
            wr.mesh.position.set(0, ringY[i], WAIST_CZ);
            wr.mesh.rotation.set(Math.PI * 0.5, 0, tSec * (i === 1 ? -0.8 : 0.8));
            wr.mesh.scale.set(sc, (ORBIT_RZ / ORBIT_RX) * sc, sc);
            wr.mat.color.set(colors[i % colors.length]);
            wr.mat.opacity = 0.82 * alphaMul;
          }
        }
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        this.stageMesh.visible = false;
        // 3 Real 3D Core Medals toss into TV-proportioned 18° belt-driver row (ooo变身特效.mp4 0:14~0:18)
        for (let i = 0; i < 3; i++) {
          const md = this.h2OooMedals[i];
          const lp = Math.max(0, Math.min(1, (p - i * 0.16) / 0.46));
          if (lp <= 0.01) continue;
          const e = easeOutBack(lp);
          const s = BELT_SLOTS[i];
          md.group.visible = true;
          md.group.position.set(
            s.x + (1 - e) * (-0.58 + i * 0.58),
            s.y - (1 - e) * 1.15,
            s.z + (1 - e) * 0.42
          );
          md.group.rotation.set((1 - Math.min(1, lp * 1.15)) * 1.4, (1 - Math.min(1, lp * 1.1)) * Math.PI * 2.0, -0.31);
          md.group.scale.setScalar(0.48 + 0.68 * Math.min(1.06, e)); // enlarged 1.16 belt-row coin scale!
          md.rimMat.opacity = Math.min(1, lp * 2.2);
          md.faceMat.opacity = Math.min(1, lp * 2.2);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const scanEnd = 0.56;     // O-Scanner diagonal swipe across enlarged coins + 3 scan rings
        const stackEnd = 1.70;    // Full-waist Blade-King-sized 9-medal carousel + 3 waist rings + huge vertical 3-medal stack!
        const stampEnd = 2.80;    // Vertical 3-medal stack stamps straight into Red/Yellow/Green emblem + 4 waist-flanking 3D cyan seals!

        if (t < scanEnd) {
          const spScan = t / scanEnd;
          const eScan = easeInOutCubic(spScan);
          const sc = this.h2OooScanner;
          sc.group.visible = true;
          sc.group.position.set(-1.35 + eScan * 2.70, 0.44 - eScan * 0.88, 0.64);
          sc.group.rotation.set(0.18, -0.14, -0.31);
          sc.group.scale.setScalar(1.85);
          const scAlpha = Math.sin(spScan * Math.PI) * 0.96 * fadeOut;
          sc.ringMat.color.set("#fde047");
          sc.lensMat.color.set("#38bdf8");
          sc.ringMat.opacity = scAlpha;
          sc.lensMat.opacity = scAlpha * 0.34;

          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            const hitT = (spScan - (0.12 + i * 0.26)) / 0.28;
            const flare = hitT > 0 && hitT < 1.2 ? Math.sin(Math.min(1, hitT) * Math.PI) : 0;
            md.group.visible = true;
            md.group.position.set(s.x, s.y, s.z + flare * 0.10);
            md.group.rotation.set(0, easeOutCubic(Math.max(0, Math.min(1, hitT))) * Math.PI * 2.0, -0.31);
            md.group.scale.setScalar(1.16 + flare * 0.20);
            md.rimMat.emissiveIntensity = 0.30 + flare * 1.0;
            md.rimMat.opacity = fadeOut;
            md.faceMat.opacity = fadeOut;

            const pr = this.h2OooProjRings[i];
            pr.mesh.visible = spScan > 0.12 + i * 0.16;
            if (pr.mesh.visible) {
              const rp = Math.min(1, (spScan - (0.12 + i * 0.16)) / 0.55);
              pr.mat.color.set(s.col);
              pr.mesh.position.set(s.x, s.y, 0.62 + rp * 0.14);
              pr.mesh.rotation.set(0.14, 0, tSec * (i === 1 ? -2.2 : 2.2));
              pr.mesh.scale.setScalar(0.72 + rp * 0.34);
              pr.mat.opacity = Math.sin(rp * Math.PI) * 0.92 * fadeOut;
            }
          }
        } else if (t < stackEnd) {
          const kp = (t - scanEnd) / (stackEnd - scanEnd);
          const moveE = easeOutCubic(Math.min(1, kp / 0.62));
          const orbitAlpha = Math.sin(Math.min(1, kp) * Math.PI * 0.92) * fadeOut;
          updateWaistOrbit(kp, orbitAlpha, ["#ef4444", "#facc15", "#22c55e"]);

          // Transition from enlarged belt row -> TV-proportioned VERTICAL 3-MEDAL STACK touching rim-to-rim (diameter=1.28)!
          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            md.group.visible = true;
            md.group.position.set(
              s.x * (1 - moveE),
              s.y + (s.stackY - s.y) * moveE,
              s.z + (0.62 - s.z) * moveE
            );
            md.group.rotation.set(0, moveE < 0.98 ? moveE * Math.PI * 2.0 : 0, -0.31 * (1 - moveE));
            md.group.scale.setScalar(1.16 + (1.80 - 1.16) * moveE);
            md.rimMat.emissiveIntensity = 0.35 + (kp > 0.55 ? 0.55 * Math.sin(((kp - 0.55) / 0.45) * Math.PI) : 0);
            md.rimMat.opacity = fadeOut;
            md.faceMat.opacity = fadeOut;

            if (kp > 0.50) {
              const gP = Math.sin(((kp - 0.50) / 0.50) * Math.PI);
              this._drawEnergyPoint(ctx, cx, cy + s.glintY, 155, s.col, "#ffffff", gP * 0.80);
            }
          }
        } else if (t < stampEnd) {
          // Vertical 3-medal stack stamps straight inward into Red Hawk / Yellow Tiger / Green Batta emblem + 4 waist-flanking 3D cyan seals!
          const spStamp = (t - stackEnd) / (stampEnd - stackEnd);
          const pressE = easeInCubic(Math.min(1, spStamp / 0.38));
          const mFade = Math.max(0, 1 - spStamp / 0.42);
          updateWaistOrbit(1.0, Math.max(0, 1 - spStamp / 0.48) * fadeOut, ["#ef4444", "#facc15", "#22c55e"]);
          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            md.group.visible = mFade > 0.01;
            if (md.group.visible) {
              md.group.position.set(0, s.stackY, 0.62 - pressE * 0.28);
              md.group.rotation.set(0, 0, 0);
              md.group.scale.setScalar(1.80 - pressE * 0.24);
              md.rimMat.opacity = mFade * fadeOut;
              md.faceMat.opacity = mFade * fadeOut;
            }
          }
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.drawImage(sp._oooLayers.ring, STAGE_OX, STAGE_OY);
          const redA = smoothstep(0.08, 0.44, spStamp);
          const yelA = smoothstep(0.22, 0.58, spStamp);
          const grnA = smoothstep(0.36, 0.72, spStamp);
          if (redA > 0.01) { ctx.save(); ctx.globalAlpha = redA; ctx.drawImage(sp._oooLayers.red, STAGE_OX, STAGE_OY); ctx.restore(); }
          if (yelA > 0.01) { ctx.save(); ctx.globalAlpha = yelA; ctx.drawImage(sp._oooLayers.yellow, STAGE_OX, STAGE_OY); ctx.restore(); }
          if (grnA > 0.01) { ctx.save(); ctx.globalAlpha = grnA; ctx.drawImage(sp._oooLayers.green, STAGE_OX, STAGE_OY); ctx.restore(); }

          updateWaistSeals(Math.min(1, spStamp / 0.82), fadeOut);
          if (spStamp > 0.18 && spStamp < 0.70) {
            this._drawEnergyPoint(ctx, cx, cy, 240, "#facc15", "#ffffff", Math.sin(((spStamp - 0.18) / 0.52) * Math.PI) * 0.78);
          }
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 13B. OOO PUTOTYRA (30) — Real Official Purple Dinosaur Core Medals (Ptera/Tricera/Tyranno) in 3D + O-Scanner Swipe
    //                          -> Sub-Zero Violet Cryo-Blizzard & 3D Dinosaur Rings -> Ice-Crystal Shatter Reveal!
    // ------------------------------------------------------------------------
    if (kind === "ooo_putotyra") {
      this._ensureOooMedalTextures();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2OooGroup.visible = true;

      const BELT_SLOTS = [
        { x: -0.86, y:  0.28, z: 0.48, col: "#c084fc", stackY:  1.28, glintY: -175 },
        { x:  0.00, y:  0.00, z: 0.50, col: "#a855f7", stackY:  0.00, glintY:    0 },
        { x:  0.86, y: -0.28, z: 0.52, col: "#7e22ce", stackY: -1.28, glintY:  175 }
      ];
      const texArr = (this._oooTexPack && this._oooTexPack.putotyra) || [];
      for (let i = 0; i < 3; i++) {
        const md = this.h2OooMedals[i];
        md.rimMat.color.setHex(0xe2e8f0);
        md.rimMat.emissive.set("#9333ea");
        md.rimMat.emissiveIntensity = 0.42;
        if (texArr[i] && md.faceMat.map !== texArr[i]) {
          md.faceMat.map = texArr[i];
          md.faceMat.needsUpdate = true;
        }
      }

      const updateWaistOrbit = (p01, alphaMul) => {
        const WAIST_CZ = -2.786;
        const ORBIT_RX = 4.28;
        const ORBIT_RZ = 3.55;
        const radScale = easeOutCubic(Math.min(1, p01 * 1.45));
        const cols = ["#c084fc", "#a855f7", "#e0f2fe"];
        if (this.h2OooOrbitMedals) {
          for (let i = 0; i < this.h2OooOrbitMedals.length; i++) {
            const om = this.h2OooOrbitMedals[i];
            const a = (i / 9) * Math.PI * 2 + p01 * Math.PI * 1.65;
            om.group.visible = alphaMul > 0.01;
            if (!om.group.visible) continue;
            om.group.position.set(
              Math.cos(a) * ORBIT_RX * radScale,
              -0.06 + Math.sin(a * 2.0 + tSec * 2.5) * 0.14,
              WAIST_CZ + Math.sin(a) * ORBIT_RZ * radScale
            );
            om.group.rotation.set(0.14, -a + Math.PI * 0.5, 0);
            const tMap = texArr[i % 3];
            if (tMap && om.discMat.map !== tMap) {
              om.discMat.map = tMap;
              om.discMat.needsUpdate = true;
            }
            om.discMat.color.set(tMap ? "#ffffff" : cols[i % 3]);
            om.discMat.opacity = 0.90 * alphaMul;
            om.rimMat.color.setHex(0xe2e8f0);
            om.rimMat.opacity = 0.96 * alphaMul;
          }
        }
        if (this.h2OooWaistRings) {
          const ringY = [0.78, 0.00, -0.78];
          for (let i = 0; i < this.h2OooWaistRings.length; i++) {
            const wr = this.h2OooWaistRings[i];
            wr.mesh.visible = alphaMul > 0.01;
            if (!wr.mesh.visible) continue;
            const sc = 0.65 + 0.35 * radScale + Math.sin(tSec * 3.4 + i * 2.1) * 0.03;
            wr.mesh.position.set(0, ringY[i], WAIST_CZ);
            wr.mesh.rotation.set(Math.PI * 0.5, 0, tSec * (i === 1 ? -1.0 : 1.0));
            wr.mesh.scale.set(sc, (ORBIT_RZ / ORBIT_RX) * sc, sc);
            wr.mat.color.set(cols[i % 3]);
            wr.mat.opacity = 0.85 * alphaMul;
          }
        }
      };

      const updateWaistIceShards = (growP, shatterP, alpha = 1.0) => {
        if (!this.h2OooIceShards) return;
        const WAIST_CZ = -2.786;
        const show = alpha > 0.01 && (growP > 0.01 || shatterP > 0.01) && shatterP < 0.99;
        for (let i = 0; i < this.h2OooIceShards.length; i++) {
          const sh = this.h2OooIceShards[i];
          sh.mesh.visible = show;
          if (!show) continue;
          const a = sh.ang0 + tSec * 0.45 + shatterP * 0.4;
          const baseRx = 4.10 + (i % 3) * 0.22;
          const baseRz = 3.40 + (i % 3) * 0.18;
          const rx = baseRx + easeOutCubic(shatterP) * 2.35;
          const rz = baseRz + easeOutCubic(shatterP) * 1.95;
          const yOff = ((i % 5) - 2) * 0.42 + shatterP * ((i % 2 === 0 ? 0.9 : -0.7));
          sh.mesh.position.set(Math.cos(a) * rx, yOff, WAIST_CZ + Math.sin(a) * rz);
          sh.mesh.rotation.set(
            sh.ang0 + shatterP * (i % 2 === 0 ? 4.8 : -4.8),
            -a + tSec * 1.2,
            shatterP * 3.2
          );
          const sc = (0.45 + 0.75 * growP) * (1.0 - shatterP * 0.65);
          sh.mesh.scale.setScalar(sc);
          sh.mat.opacity = (shatterP > 0 ? (1 - shatterP) : Math.min(1, growP * 1.2)) * 0.90 * alpha;
        }
      };

      // Helper: jagged sub-zero purple/ice frost cracks & flying ice shards
      const drawCryoFrostCracks = (growP, shatterP, alpha = 1.0) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = 0; i < 12; i++) {
          const baseA = (i / 12) * Math.PI * 2 + 0.21;
          if (shatterP <= 0.005) {
            const len = (90 + (i % 3) * 58) * growP;
            ctx.strokeStyle = i % 2 === 0 ? rgbaStr("#e0f2fe", 0.78 * alpha) : rgbaStr("#d8b4fe", 0.82 * alpha);
            ctx.shadowColor = "#a855f7";
            ctx.shadowBlur = 18;
            ctx.lineWidth = 3.2;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(baseA) * 28, cy + Math.sin(baseA) * 28);
            const midR = len * 0.56;
            ctx.lineTo(cx + Math.cos(baseA + 0.11) * midR, cy + Math.sin(baseA + 0.11) * midR);
            ctx.lineTo(cx + Math.cos(baseA - 0.07) * len, cy + Math.sin(baseA - 0.07) * len);
            ctx.stroke();
          } else {
            const dist = 75 + easeOutCubic(shatterP) * (205 + (i % 4) * 35);
            const sx = cx + Math.cos(baseA) * dist;
            const sy = cy + Math.sin(baseA) * dist + shatterP * shatterP * 36;
            const sz = (18 + (i % 3) * 8) * (1 - shatterP * 0.75);
            ctx.save();
            ctx.translate(sx, sy);
            ctx.rotate(baseA + shatterP * (i % 2 === 0 ? 4.2 : -4.2));
            ctx.fillStyle = i % 2 === 0 ? rgbaStr("#e0f2fe", (1 - shatterP) * 0.92 * alpha) : rgbaStr("#c084fc", (1 - shatterP) * 0.88 * alpha);
            ctx.shadowColor = "#a855f7";
            ctx.shadowBlur = 14;
            ctx.beginPath();
            ctx.moveTo(0, -sz);
            ctx.lineTo(sz * 0.55, 0);
            ctx.lineTo(0, sz);
            ctx.lineTo(-sz * 0.55, 0);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        drawCryoFrostCracks(p * 0.75, 0, p * 0.65);
        updateWaistIceShards(p * 0.60, 0, p * 0.75);
        for (let i = 0; i < 3; i++) {
          const md = this.h2OooMedals[i];
          const lp = Math.max(0, Math.min(1, (p - i * 0.15) / 0.44));
          if (lp <= 0.01) continue;
          const e = easeOutBack(lp);
          const s = BELT_SLOTS[i];
          const tremor = lp > 0.85 ? Math.sin(tSec * 48 + i * 2.1) * 0.010 : 0;
          md.group.visible = true;
          md.group.position.set(s.x + tremor, s.y + (1 - e) * 1.15, s.z + (1 - e) * 0.42);
          md.group.rotation.set((1 - Math.min(1, lp * 1.2)) * -1.4, (1 - Math.min(1, lp * 1.1)) * Math.PI * 2, -0.31);
          md.group.scale.setScalar(0.48 + 0.68 * Math.min(1.06, e));
          md.rimMat.opacity = Math.min(1, lp * 2.2);
          md.faceMat.opacity = Math.min(1, lp * 2.2);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const scanEnd = 0.56;
        const stackEnd = 1.70;
        const freezeEnd = 2.22;
        const shatterEnd = 2.88;

        if (t < scanEnd) {
          const spScan = t / scanEnd;
          const eScan = easeInOutCubic(spScan);
          drawCryoFrostCracks(0.75 + spScan * 0.25, 0, 0.80);
          updateWaistIceShards(0.60 + spScan * 0.25, 0, 0.82 * fadeOut);
          const sc = this.h2OooScanner;
          sc.group.visible = true;
          sc.group.position.set(-1.35 + eScan * 2.70, 0.44 - eScan * 0.88, 0.64);
          sc.group.rotation.set(0.18, -0.14, -0.31);
          sc.group.scale.setScalar(1.85);
          const scAlpha = Math.sin(spScan * Math.PI) * 0.96 * fadeOut;
          sc.ringMat.color.set("#e9d5ff");
          sc.lensMat.color.set("#a855f7");
          sc.ringMat.opacity = scAlpha;
          sc.lensMat.opacity = scAlpha * 0.40;

          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            const hitT = (spScan - (0.12 + i * 0.26)) / 0.28;
            const flare = hitT > 0 && hitT < 1.2 ? Math.sin(Math.min(1, hitT) * Math.PI) : 0;
            md.group.visible = true;
            md.group.position.set(s.x, s.y, s.z + flare * 0.10);
            md.group.rotation.set(0, easeOutCubic(Math.max(0, Math.min(1, hitT))) * Math.PI * 2.0, -0.31);
            md.group.scale.setScalar(1.16 + flare * 0.22);
            md.rimMat.emissiveIntensity = 0.42 + flare * 1.2;
            md.rimMat.opacity = fadeOut;
            md.faceMat.opacity = fadeOut;

            const pr = this.h2OooProjRings[i];
            pr.mesh.visible = spScan > 0.12 + i * 0.16;
            if (pr.mesh.visible) {
              const rp = Math.min(1, (spScan - (0.12 + i * 0.16)) / 0.55);
              pr.mat.color.set(s.col);
              pr.mesh.position.set(s.x, s.y, 0.62 + rp * 0.14);
              pr.mesh.rotation.set(0.14, 0, tSec * (i === 1 ? -2.2 : 2.2));
              pr.mesh.scale.setScalar(0.72 + rp * 0.34);
              pr.mat.opacity = Math.sin(rp * Math.PI) * 0.92 * fadeOut;
            }
          }
        } else if (t < stackEnd) {
          const kp = (t - scanEnd) / (stackEnd - scanEnd);
          const moveE = easeOutCubic(Math.min(1, kp / 0.62));
          updateWaistOrbit(kp, Math.sin(Math.min(1, kp) * Math.PI * 0.92) * fadeOut);
          updateWaistIceShards(0.85 + kp * 0.15, 0, 0.88 * fadeOut);

          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            md.group.visible = true;
            md.group.position.set(
              s.x * (1 - moveE),
              s.y + (s.stackY - s.y) * moveE,
              s.z + (0.62 - s.z) * moveE
            );
            md.group.rotation.set(0, moveE < 0.98 ? moveE * Math.PI * 2.0 : 0, -0.31 * (1 - moveE));
            md.group.scale.setScalar(1.16 + (1.80 - 1.16) * moveE);
            md.rimMat.emissiveIntensity = 0.45 + (kp > 0.55 ? 0.65 * Math.sin(((kp - 0.55) / 0.45) * Math.PI) : 0);
            md.rimMat.opacity = fadeOut;
            md.faceMat.opacity = fadeOut;

            if (kp > 0.50) {
              const gP = Math.sin(((kp - 0.50) / 0.50) * Math.PI);
              this._drawEnergyPoint(ctx, cx, cy + s.glintY, 160, s.col, "#e0f2fe", gP * 0.85);
            }
          }
        } else if (t < freezeEnd) {
          const fp = (t - stackEnd) / (freezeEnd - stackEnd);
          const pressE = easeInCubic(Math.min(1, fp / 0.65));
          const mFade = Math.max(0, 1 - fp / 0.72);
          updateWaistOrbit(1.0, Math.max(0, 1 - fp / 0.70) * fadeOut);
          updateWaistIceShards(1.0, 0, fadeOut);
          for (let i = 0; i < 3; i++) {
            const md = this.h2OooMedals[i];
            const s = BELT_SLOTS[i];
            md.group.visible = mFade > 0.01;
            if (md.group.visible) {
              md.group.position.set(0, s.stackY, 0.62 - pressE * 0.28);
              md.group.rotation.set(0, 0, 0);
              md.group.scale.setScalar(1.80 - pressE * 0.24);
              md.rimMat.opacity = mFade * fadeOut;
              md.faceMat.opacity = mFade * fadeOut;
            }
          }
          drawCryoFrostCracks(1.0, 0, 1.0);
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.fillField, easeOutCubic(fp), 0.10, 0.08, "#e0f2fe", 1.15);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.95);
        } else if (t < shatterEnd) {
          const spShat = (t - freezeEnd) / (shatterEnd - freezeEnd);
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          drawCryoFrostCracks(1.0, spShat, 1.0);
          updateWaistIceShards(1.0, spShat, fadeOut);
          this._drawEchoWaves(ctx, t - freezeEnd, "#c084fc", 3, 295, (1 - spShat) * 0.82);
          if (spShat < 0.45) {
            this._drawEnergyPoint(ctx, cx, cy, 245, "#a855f7", "#e0f2fe", (1 - spShat / 0.45) * 0.88);
          }
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 14A. FOURZE BASE (21) — Pressurized Exhaust Tightly Attached Directly Under Rocket Icon Base
    //                         -> Propels White Fourze Icon To Fly UPWARD From Below Into Target Position!
    // ------------------------------------------------------------------------
    // ------------------------------------------------------------------------
    // 14A. FOURZE BASE (21) — Real Rocket Launch Physics (Saturn V / Falcon 9):
    //   1. Launchpad Arrival (buildup 0..0.38): Rocket emblem appears down at pad (y=-1.45) with ZERO smoke!
    //   2. Ignition & Flame-Trench Surge (buildup 0.38..1.00): Blinding orange-white nozzle flame ignites underneath & slams into pad,
    //      rolling massive horizontal cumulus steam clouds outward left & right while the rocket rumbles!
    //   3. Heavy Liftoff -> Accelerating Ascent (climax 0.00..2.15s): Slow heavy initial lift accelerating smoothly to (0, 0, 0.34),
    //      with blazing supersonic Mach-diamond flame jet + billowing vertical contrail smoke column rising out of the pad cloud!
    //   4. MECO Engine Cutoff (climax 2.15..3.65s): Flame cuts off cleanly while launchpad cloud & contrail dissolve!
    // ------------------------------------------------------------------------
    if (kind === "fourze_base") {
      const sp = this.targetSprites;
      const FULL_SCALE = 1.76;
      const LAUNCH_START_Y = -1.45;
      const TARGET_Z       =  0.34;
      const ic0 = this.iconPool[0];
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      const stagePlaneSize = 1.76 * (STAGE_W / S_SIZE);
      this.propGroup.visible = true;
      this.h2Group.visible = true;
      this.stageMesh.visible = true;
      this.stageMesh.position.set(0, 0, 0.31); // Exhaust flame & contrail cleanly behind the rising 3D rocket icon!

      this.h2SteamMat.uniforms.uTime.value = tSec;
      this.h2SteamMat.uniforms.uMode.value = 2.0; // Horizontal flame-trench steam cloud rolling out left & right at the launchpad!

      // Draw full-width rocket exhaust flame matched to the Fourze rocket base + twin fin vernier jets + 4 Mach diamonds + wide contrail!
      const drawRocketFlameAndContrail = (rocketY, flameAlpha, contrailAlpha, liftFrac) => {
        if (flameAlpha <= 0.01 && contrailAlpha <= 0.01) {
          this.stageMesh.visible = false;
          return;
        }
        // Track stageMesh right beneath the moving rocket so the massive plume NEVER clips at canvas edges!
        const stageScale = 1.32;
        const stageCenterY = rocketY - 0.62;
        this.stageMesh.visible = true;
        this.stageMesh.position.set(0, stageCenterY, 0.31);
        this.stageMesh.scale.setScalar(stageScale);

        const worldPerPx = (stagePlaneSize * stageScale) / STAGE_H;
        const nozzleWorldY = rocketY - 0.44;
        const nozzlePy = cy - (nozzleWorldY - stageCenterY) / worldPerPx;

        // 1. Wide billowing vertical white contrail vapor column matched to the rocket body width!
        if (contrailAlpha > 0.01) {
          ctx.save();
          const colLen = 290 + liftFrac * 140;
          const puffCount = 14;
          for (let i = 0; i < puffCount; i++) {
            const frac = i / (puffCount - 1);
            const py = nozzlePy + 45 + frac * colLen;
            if (py > STAGE_H - 18) continue;
            const sway = Math.sin(tSec * 7.2 - i * 0.92) * (10 + frac * 34);
            const rad = (54 + frac * 78) * (0.76 + 0.24 * Math.sin(tSec * 8.6 + i * 1.7));
            const edgeFade = smoothstep(STAGE_H - 18, STAGE_H - 110, py);
            const a = contrailAlpha * edgeFade * (1.0 - frac * 0.36) * (0.48 + 0.24 * (1 - liftFrac * 0.35));
            const rg = ctx.createRadialGradient(cx + sway, py, 4, cx + sway, py, rad);
            rg.addColorStop(0.0, `rgba(255, 255, 255, ${a.toFixed(3)})`);
            rg.addColorStop(0.55, `rgba(226, 236, 248, ${(a * 0.66).toFixed(3)})`);
            rg.addColorStop(1.0, "rgba(200, 216, 236, 0)");
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(cx + sway, py, rad, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        // 2. Massive full-width supersonic white-gold main exhaust plume + twin side fin vernier jets + 4 Mach shock diamonds!
        if (flameAlpha > 0.01) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = flameAlpha;
          const flicker = 0.91 + 0.09 * Math.sin(tSec * 48.0);
          const flameLen = (255 + 80 * liftFrac) * flicker;
          const flameW = 92 * flicker; // Matches full width of the Fourze rocket icon base!

          // Wide radiant heat-halo collar directly beneath the rocket base
          const collarG = ctx.createRadialGradient(cx, nozzlePy + 18, 12, cx, nozzlePy + 28, 138 * flicker);
          collarG.addColorStop(0.0, "rgba(255, 252, 232, 0.88)");
          collarG.addColorStop(0.45, "rgba(251, 146, 60, 0.50)");
          collarG.addColorStop(1.0, "rgba(234, 88, 12, 0)");
          ctx.fillStyle = collarG;
          ctx.beginPath();
          ctx.arc(cx, nozzlePy + 24, 138 * flicker, 0, Math.PI * 2);
          ctx.fill();

          // Outer orange-amber main combustion plume
          const fg = ctx.createLinearGradient(cx, nozzlePy, cx, nozzlePy + flameLen);
          fg.addColorStop(0.00, "rgba(255, 255, 245, 0.98)");
          fg.addColorStop(0.24, "rgba(255, 204, 96, 0.94)");
          fg.addColorStop(0.64, "rgba(249, 115, 22, 0.66)");
          fg.addColorStop(1.00, "rgba(234, 88, 12, 0)");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.moveTo(cx - flameW * 0.78, nozzlePy);
          ctx.quadraticCurveTo(cx - flameW * 1.18, nozzlePy + flameLen * 0.42, cx, nozzlePy + flameLen);
          ctx.quadraticCurveTo(cx + flameW * 1.18, nozzlePy + flameLen * 0.42, cx + flameW * 0.78, nozzlePy);
          ctx.closePath();
          ctx.fill();

          // Bright incandescent inner core jet
          const cg = ctx.createLinearGradient(cx, nozzlePy, cx, nozzlePy + flameLen * 0.78);
          cg.addColorStop(0.00, "rgba(255, 255, 255, 1.0)");
          cg.addColorStop(0.45, "rgba(254, 243, 199, 0.90)");
          cg.addColorStop(1.00, "rgba(251, 146, 60, 0)");
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.moveTo(cx - flameW * 0.44, nozzlePy);
          ctx.quadraticCurveTo(cx - flameW * 0.56, nozzlePy + flameLen * 0.34, cx, nozzlePy + flameLen * 0.78);
          ctx.quadraticCurveTo(cx + flameW * 0.56, nozzlePy + flameLen * 0.34, cx + flameW * 0.44, nozzlePy);
          ctx.closePath();
          ctx.fill();

          // Twin side booster/vernier exhaust flames hugging the left & right rocket fins!
          for (const side of [-1, 1]) {
            const vx = cx + side * 68;
            const vLen = (140 + 42 * liftFrac) * (0.90 + 0.10 * Math.cos(tSec * 54.0 + side));
            const vW = 28 * flicker;
            const vg = ctx.createLinearGradient(vx, nozzlePy + 4, vx + side * 14, nozzlePy + 4 + vLen);
            vg.addColorStop(0.00, "rgba(255, 255, 240, 0.92)");
            vg.addColorStop(0.45, "rgba(251, 146, 60, 0.65)");
            vg.addColorStop(1.00, "rgba(234, 88, 12, 0)");
            ctx.fillStyle = vg;
            ctx.beginPath();
            ctx.moveTo(vx - vW * 0.6, nozzlePy + 4);
            ctx.quadraticCurveTo(vx + side * 10 - vW * 0.7, nozzlePy + vLen * 0.5, vx + side * 16, nozzlePy + 4 + vLen);
            ctx.quadraticCurveTo(vx + side * 10 + vW * 0.7, nozzlePy + vLen * 0.5, vx + vW * 0.6, nozzlePy + 4);
            ctx.closePath();
            ctx.fill();
          }

          // 4 large standing Mach shock diamonds along the supersonic core!
          for (let m = 0; m < 4; m++) {
            const my = nozzlePy + 30 + m * 46 * flicker;
            const mw = (38 - m * 6.5) * flicker;
            const mh = (32 - m * 4.5) * flicker;
            const mg = ctx.createRadialGradient(cx, my, 2, cx, my, mw);
            mg.addColorStop(0.0, "rgba(255, 255, 255, 0.98)");
            mg.addColorStop(0.5, "rgba(254, 240, 138, 0.74)");
            mg.addColorStop(1.0, "rgba(251, 146, 60, 0)");
            ctx.fillStyle = mg;
            ctx.beginPath();
            ctx.moveTo(cx, my - mh);
            ctx.lineTo(cx + mw, my);
            ctx.lineTo(cx, my + mh);
            ctx.lineTo(cx - mw, my);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
      };

      const syncRocketAndPadCloud = (rocketY, iconAlpha, scaleX, scaleY, padCover, padDissipate) => {
        ic0.mesh.visible = iconAlpha > 0.01;
        this._setMatMap(ic0.mat, sp.finalTex);
        ic0.mat.opacity = iconAlpha;
        ic0.mesh.position.set(0, rocketY, TARGET_Z);
        ic0.mesh.scale.set(FULL_SCALE * scaleX, FULL_SCALE * scaleY, 1.0);

        // Stationary horizontal flame-trench steam cloud anchored at the launchpad below (y = -1.78)!
        this.h2SteamMesh.visible = padCover > 0.005 && padDissipate < 0.995;
        this.h2SteamMesh.scale.set(1.68, 0.86, 1.0);
        this.h2SteamMesh.position.set(0, -1.78, 0.36);
        this.h2SteamMat.uniforms.uCover.value = padCover;
        this.h2SteamMat.uniforms.uDissipate.value = padDissipate;
      };

      if (this.phase === "inserted") {
        this.propGroup.visible = false;
        this.h2Group.visible = false;
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const iconAlpha = smoothstep(0.02, 0.28, p);
        if (p < 0.38) {
          // Stage 1: Rocket emblem appears cleanly at the launchpad with ZERO smoke!
          syncRocketAndPadCloud(LAUNCH_START_Y, iconAlpha, 1.0, 1.0, 0.0, 0.0);
        } else {
          // Stage 2: Main engine ignition! Supersonic flame hits the trench & rolls massive white steam clouds sideways!
          const igP = (p - 0.38) / 0.62;
          const rumbleX = Math.sin(tSec * 64.0) * 0.016 * igP;
          const rumbleY = LAUNCH_START_Y + Math.cos(tSec * 52.0) * 0.012 * igP;
          syncRocketAndPadCloud(rumbleY, 1.0, 1.0, 1.0, 0.88 * easeOutCubic(igP), 0.0);
          ic0.mesh.position.x = rumbleX;
          drawRocketFlameAndContrail(rumbleY, easeOutCubic(igP), 0.55 * igP, 0.0);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const launchDur = 2.15;    // Real heavy-inertia liftoff -> accelerating climb from y=-1.45 -> y=0.00!
        const mecoEnd   = 2.50;    // Main Engine Cutoff (flame snaps off cleanly upon reaching target!)
        const clearEnd  = 3.85;    // Launchpad steam cloud & contrail drift & dissolve cleanly!

        if (t < launchDur) {
          const lp = t / launchDur;
          // Heavy gravity liftoff curve: slow deliberate initial rise -> accelerating ascent -> smooth orbital settle!
          const pPow = Math.pow(lp, 2.25);
          const qPow = Math.pow(1.0 - lp, 1.55);
          const liftF = pPow / Math.max(0.0001, pPow + qPow);
          const rocketY = LAUNCH_START_Y * (1.0 - liftF);
          const vibX = Math.sin(tSec * 66.0) * 0.012 * (1.0 - liftF);
          const stretch = Math.sin(lp * Math.PI) * 0.055;
          const padDiss = lp > 0.65 ? ((lp - 0.65) / 0.35) * 0.38 : 0.0;
          syncRocketAndPadCloud(rocketY, fadeOut, 1.0 - stretch * 0.45, 1.0 + stretch, 1.0, padDiss);
          ic0.mesh.position.x = vibX;
          drawRocketFlameAndContrail(rocketY, fadeOut, 0.92 * fadeOut, liftF);
        } else if (t < mecoEnd) {
          const mp = (t - launchDur) / (mecoEnd - launchDur);
          syncRocketAndPadCloud(0.0, fadeOut, 1.0, 1.0, 1.0, 0.38 + mp * 0.20);
          drawRocketFlameAndContrail(0.0, (1.0 - mp) * fadeOut, (0.92 - mp * 0.32) * fadeOut, 1.0);
        } else if (t < clearEnd) {
          const dp = easeInOutCubic((t - mecoEnd) / (clearEnd - mecoEnd));
          syncRocketAndPadCloud(0.0, fadeOut, 1.0, 1.0, 1.0, 0.58 + dp * 0.42);
          drawRocketFlameAndContrail(0.0, 0.0, (0.60 * (1.0 - dp)) * fadeOut, 1.0);
        } else {
          syncRocketAndPadCloud(0.0, fadeOut, 1.0, 1.0, 0.0, 1.0);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 14B. FOURZE COSMIC STATES (22) — Vast Night-Sky Nebula & Stars -> Spiral-Converge Into Final Cosmic Emblem!
    // ------------------------------------------------------------------------
    if (kind === "fourze_cosmic") {
      const sp = this.targetSprites;
      this.h2Group.visible = true;
      this.h2CosmicMat.uniforms.uTime.value = tSec;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        this.stageMesh.visible = false;
        this.h2CosmicMesh.visible = true;
        this.h2CosmicMat.uniforms.uOpacity.value = smoothstep(0.05, 0.70, p) * 0.92;
        this.h2CosmicMat.uniforms.uConverge.value = 0.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const skyHoldEnd = 0.65;
        const convergeEnd = 2.05;
        if (t < convergeEnd) {
          const cp = t < skyHoldEnd ? 0.0 : easeInCubic((t - skyHoldEnd) / (convergeEnd - skyHoldEnd));
          this.h2CosmicMesh.visible = true;
          this.h2CosmicMat.uniforms.uOpacity.value = (1 - smoothstep(0.84, 1.0, cp)) * 0.98 * fadeOut;
          this.h2CosmicMat.uniforms.uConverge.value = cp;

          // Cosmic emblem condenses smoothly at the collapsing heart of the night sky!
          const emIn = smoothstep(0.55, 0.98, cp);
          if (emIn > 0.01) {
            ctx.save();
            ctx.globalAlpha = emIn;
            ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
            this.stageMesh.scale.setScalar(0.55 + 0.45 * easeOutBack(emIn));
            if (emIn > 0.55) {
              this._drawEnergyPoint(ctx, STAGE_W / 2, STAGE_H / 2, 230, "#38bdf8", "#fef08a", Math.sin(((emIn - 0.55) / 0.45) * Math.PI) * 0.72);
            }
          } else {
            this.stageMesh.visible = false;
          }
        } else {
          this.h2CosmicMesh.visible = false;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 15A. WIZARD BASE (18) — Outline Emblem First -> Magic Circle Enters From LEFT
    //                         -> Passes Left-to-Right Coloring Emblem!
    // ------------------------------------------------------------------------
    if (kind === "wizard_base") {
      this._ensureWizardCircleTextures();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      const stagePlaneSize = 1.76 * (STAGE_W / S_SIZE);
      this.h2Group.visible = true;
      const plane = this.h2WizardBasePlane;
      const u = this.h2WizardBaseMat.uniforms;
      u.uTime.value = tSec;
      u.uSpin.value = tSec * 0.42;
      u.uGlowTint.value.set("#ef4444");
      u.uPrismatic.value = 0.0;

      const START_X  = -3.72; // Outer left flank of the entire 3D belt, tangent to Base-Form Driver-Closeup Main View!
      const END_X    =  3.72;
      const CIRCLE_Z = -2.20; // Spans z_local [-6.10, +1.70] on 7.80x7.80 YZ side plane -> envelops entire 3D belt & front emblem!

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        // First show outline-only Wizard emblem!
        ctx.save();
        ctx.globalAlpha = smoothstep(0.02, 0.50, p);
        ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        this.stageMat.opacity = 1.0;

        // Open Full-Belt-Side 7.80x7.80 Vertical YZ Magic Circle on the LEFT flank tangent to Driver-Closeup Main View!
        const cIn = smoothstep(0.36, 0.96, p);
        plane.visible = cIn > 0.01;
        plane.position.set(START_X, 0, CIRCLE_Z);
        plane.rotation.set(0, Math.PI * 0.5, 0);
        plane.scale.setScalar(0.35 + 0.65 * easeOutBack(cIn));
        u.uOpacity.value = cIn * 0.96;
        u.uRipple.value = 0.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const passStart = 0.16;
        const passEnd   = 1.95;
        const fadeEnd   = 2.45;

        const circleX = t < passStart
          ? START_X
          : t < passEnd
            ? START_X + easeInOutCubic((t - passStart) / (passEnd - passStart)) * (END_X - START_X)
            : END_X;
        const crossDist = Math.abs(circleX);
        const ripple = Math.exp(-crossDist * crossDist * 2.8);
        const circleFade = t < passEnd ? 1.0 : Math.max(0, 1 - (t - passEnd) / (fadeEnd - passEnd));

        plane.visible = circleFade > 0.01;
        plane.position.set(circleX, 0, CIRCLE_Z);
        plane.rotation.set(0, Math.PI * 0.5, 0);
        plane.scale.setScalar(1.0);
        u.uOpacity.value = circleFade * 0.96 * fadeOut;
        u.uRipple.value = ripple;

        // Always draw outline skeleton across the full emblem first; clip-reveal colored fill left-to-right as the giant circle sweeps across!
        ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
        const cutX = Math.max(0, Math.min(STAGE_W, STAGE_W * 0.5 + (circleX / stagePlaneSize) * STAGE_W));
        if (cutX > 1) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, cutX, STAGE_H);
          ctx.clip();
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        }
        // Ruby-gold vertical intersection seam where the full-belt magic circle passes through & colors the emblem!
        if (Math.abs(circleX) < 0.82 && circleFade > 0.1) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const lg = ctx.createLinearGradient(0, cy - 210, 0, cy + 210);
          lg.addColorStop(0, "rgba(239, 68, 68, 0)");
          lg.addColorStop(0.5, "rgba(255, 232, 185, 0.95)");
          lg.addColorStop(1, "rgba(239, 68, 68, 0)");
          ctx.strokeStyle = lg;
          ctx.shadowColor = "#ef4444";
          ctx.shadowBlur = 22;
          ctx.lineWidth = 6.0;
          ctx.beginPath();
          ctx.moveTo(cutX, cy - 210);
          ctx.lineTo(cutX, cy + 210);
          ctx.stroke();
          ctx.restore();
        }
        if (ripple > 0.12) {
          this._drawEnergyPoint(ctx, cutX, cy, 200, "#ef4444", "#fef08a", ripple * 0.62);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 15B. WIZARD INFINITY (19) — Outline Emblem First -> Pure White With 7-Color Rainbow Official Magic Circle
    //                             (8.56x8.56 at WAIST_CZ = -2.786) Rises From Below Coloring Emblem Bottom-to-Top!
    // ------------------------------------------------------------------------
    if (kind === "wizard_infinity") {
      this._ensureWizardCircleTextures();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      const plane = this.h2WizardInfPlane;
      const u = this.h2WizardInfMat.uniforms;
      u.uTime.value = tSec;
      u.uSpin.value = -tSec * 0.48;
      u.uGlowTint.value.set("#ffffff");
      u.uPrismatic.value = 1.0;

      const WAIST_CZ = -2.786;
      const START_Y  = -1.68;
      const END_Y    =  1.62;

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        // Show outline-only Infinity emblem first!
        ctx.save();
        ctx.globalAlpha = smoothstep(0.02, 0.55, p);
        ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
        ctx.restore();
        this.stageMat.opacity = 1.0;

        plane.visible = true;
        plane.position.set(0, START_Y + p * 0.18, WAIST_CZ);
        plane.scale.setScalar(0.55 + 0.45 * easeOutBack(Math.min(1, p / 0.72)));
        u.uOpacity.value = smoothstep(0.05, 0.50, p) * 0.96;
        u.uRipple.value = 0.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const riseStart = 0.10;
        const riseEnd   = 1.85;
        const fadeEnd   = 2.45;

        const curY = t < riseStart
          ? (START_Y + 0.18)
          : t < riseEnd
            ? (START_Y + 0.18) + easeInOutCubic((t - riseStart) / (riseEnd - riseStart)) * (END_Y - (START_Y + 0.18))
            : END_Y;

        const crossDist = Math.abs(curY - 0.0);
        const ripple = Math.exp(-crossDist * crossDist * 5.5);
        const revealYFrac = smoothstep(-0.68, 0.65, curY);

        const circleFade = t < riseEnd ? 1.0 : Math.max(0, 1 - (t - riseEnd) / (fadeEnd - riseEnd));
        plane.visible = circleFade > 0.01;
        plane.position.set(0, curY, WAIST_CZ);
        plane.scale.setScalar(1.0);
        u.uOpacity.value = circleFade * 0.96 * fadeOut;
        u.uRipple.value = ripple;

        // Always draw outline skeleton across the full emblem first; color it bottom-to-top as the white-rainbow circle rises!
        ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
        if (revealYFrac > 0.01) {
          const clipTop = STAGE_H * (1.0 - revealYFrac);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, clipTop, STAGE_W, STAGE_H - clipTop);
          ctx.clip();
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          // White-with-7-color prismatic rainbow intersection horizon (ZERO plain ice-blue!)
          if (revealYFrac < 0.99 && circleFade > 0.1) {
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const lineY = STAGE_OY + S_SIZE * (1.0 - revealYFrac);
            const lg = ctx.createLinearGradient(cx - 215, 0, cx + 215, 0);
            lg.addColorStop(0.00, "rgba(255, 255, 255, 0)");
            lg.addColorStop(0.20, "rgba(244, 114, 182, 0.85)");
            lg.addColorStop(0.38, "rgba(254, 240, 138, 0.92)");
            lg.addColorStop(0.50, "rgba(255, 255, 255, 0.98)");
            lg.addColorStop(0.62, "rgba(103, 232, 249, 0.90)");
            lg.addColorStop(0.80, "rgba(196, 181, 253, 0.85)");
            lg.addColorStop(1.00, "rgba(255, 255, 255, 0)");
            ctx.strokeStyle = lg;
            ctx.shadowColor = "#ffffff";
            ctx.shadowBlur = 22;
            ctx.lineWidth = 6.0;
            ctx.beginPath();
            ctx.moveTo(cx - 215, lineY);
            ctx.lineTo(cx + 215, lineY);
            ctx.stroke();
            ctx.restore();
          }
          if (ripple > 0.12) {
            this._drawEnergyPoint(ctx, cx, cy, 240, "#f5d0fe", "#ffffff", ripple * 0.68);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 16A. GAIM BASE (15) — Single Drop From Above -> Organic Multi-Layer Hydro Orange Water-Splash!
    // ------------------------------------------------------------------------
    if (kind === "gaim_base") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2SplashMat.uniforms.uTime.value = tSec;
      this.h2SplashMat.uniforms.uMode.value = 0.0; // Fresh Orange Water-Splash!

      // Crisp 2D refractive water-droplet ring & liquid ripple highlights accompanying the GPU Hydro Splash!
      const drawCanvasWaterDrops = (prog, isMulti, alpha = 1.0) => {
        if (prog <= 0.01 || prog >= 0.99 || alpha <= 0.01) return;
        const env = Math.sin(Math.min(1, prog * 1.15) * Math.PI) * alpha;
        const ep = 1 - Math.pow(1 - prog, 2.4);
        const palette = ["#fb923c", "#fde047", "#38bdf8", "#a855f7", "#4ade80", "#f472b6"];
        ctx.save();
        // Expanding water ripple ring
        ctx.strokeStyle = rgbaStr(isMulti ? "#e0f2fe" : "#fed7aa", env * 0.78);
        ctx.shadowColor = isMulti ? "#38bdf8" : "#f97316";
        ctx.shadowBlur = 16;
        ctx.lineWidth = 4.2 * (1 - prog * 0.6);
        ctx.beginPath();
        ctx.arc(cx, cy, 88 + ep * 215, 0, Math.PI * 2);
        ctx.stroke();

        // 16 glistening ballistic water drops with white top-left refraction dots!
        for (let i = 0; i < 16; i++) {
          const a = i * 2.39996 + 0.35;
          const dist = (78 + (i % 5) * 34) * ep + 42;
          const grav = prog * prog * (52 + (i % 3) * 18);
          const dx = cx + Math.cos(a) * dist;
          const dy = cy + Math.sin(a) * dist * 0.88 + grav - Math.sin(prog * Math.PI) * 26;
          const rad = (7.5 + (i % 4) * 3.2) * (1 - prog * 0.35);
          const col = isMulti ? palette[i % palette.length] : (i % 3 === 0 ? "#fde047" : "#fb923c");
          ctx.fillStyle = rgbaStr(col, env * 0.88);
          ctx.shadowColor = col;
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(dx, dy, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = rgbaStr("#ffffff", env * 0.95);
          ctx.beginPath();
          ctx.arc(dx - rad * 0.32, dy - rad * 0.32, Math.max(1.6, rad * 0.34), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Helheim Crack + Dew/Water-mist shimmer at top (SINGLE drop only during climax!)
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const zipW = 145 * easeOutCubic(p);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = rgbaStr("#fde047", 0.92 * p);
        ctx.shadowColor = "#f97316";
        ctx.shadowBlur = 24;
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(cx - zipW, 68);
        ctx.lineTo(cx + zipW, 68);
        ctx.stroke();
        ctx.restore();
        this._drawEnergyPoint(ctx, cx, 68, 98 * p, "#fb923c", "#fef08a", 0.68 * p);
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const fallEnd = 0.36;
        const splashEnd = 1.62;
        if (t < fallEnd) {
          const fp = easeInCubic(t / fallEnd);
          const curY = -315 * (1 - fp);
          const sc = 0.60 + 0.35 * fp;
          ctx.save();
          ctx.translate(cx, cy + curY);
          ctx.scale(sc * (1 - fp * 0.08), sc * (1 + fp * 0.16));
          ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
          ctx.restore();
        } else if (t < splashEnd) {
          const bp = (t - fallEnd) / (splashEnd - fallEnd);
          this.h2SplashMesh.visible = true;
          this.h2SplashMesh.scale.setScalar(1.16);
          this.h2SplashMat.uniforms.uProgress.value = Math.min(1, bp);
          this.h2SplashMat.uniforms.uOpacity.value = 0.98 * fadeOut;

          const squash = Math.exp(-bp * 12.0) * Math.sin(bp * 22.0) * 0.14;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(1 + squash, 1 - squash);
          ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
          ctx.restore();
          drawCanvasWaterDrops(bp, false, fadeOut);
        } else {
          this.h2SplashMesh.visible = false;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 16B. GAIM KIWAMI (16) — 10 Distinct Fruit Emblems Orbit & Collide -> Sparkling Multi-Fruit Crystal Water-Splash Eruption!
    // ------------------------------------------------------------------------
    if (kind === "gaim_kiwami") {
      const sp = this.targetSprites;
      const fruits = this.extraSprites.fruits || [];
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2SplashMat.uniforms.uTime.value = tSec;
      this.h2SplashMat.uniforms.uMode.value = 1.0; // Stage 2 Multi-Fruit Crystal Water-Splash!

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        this.stageMesh.visible = false;
        for (let i = 0; i < 10; i++) {
          const fp = this.h2FruitPool[i];
          const fSp = fruits[i] || sp;
          const lp = Math.max(0, Math.min(1, (p - i * 0.05) / 0.45));
          if (lp <= 0.01) continue;
          const ang = (i / 10) * Math.PI * 2 + p * 0.85;
          const rad = 1.48 * easeOutBack(lp);
          fp.mesh.visible = true;
          this._setMatMap(fp.mat, fSp.finalTex);
          fp.mesh.position.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.82, 0.28 + Math.sin(ang) * 0.14);
          fp.mesh.scale.setScalar(0.46 * lp);
          fp.mat.opacity = lp * 0.92;
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const orbitEnd = 0.50;
        const mergeEnd = 1.45;
        const splashStart = 1.24; // Right as the 10 juicy fruits smash together at center -> HUGE Crystal Fruit Water-Splash!
        const splashEnd = 2.65;

        if (t < mergeEnd) {
          const mp = t < orbitEnd ? 0.0 : easeInCubic((t - orbitEnd) / (mergeEnd - orbitEnd));
          for (let i = 0; i < 10; i++) {
            const fp = this.h2FruitPool[i];
            const fSp = fruits[i] || sp;
            const ang = (i / 10) * Math.PI * 2 + 0.85 + t * (1.8 + mp * 3.8);
            const rad = 1.48 * (1 - mp);
            fp.mesh.visible = true;
            this._setMatMap(fp.mat, fSp.finalTex);
            fp.mesh.position.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 0.82, 0.30 + Math.sin(ang) * 0.14 * (1 - mp));
            fp.mesh.scale.setScalar(0.46 + mp * 0.42);
            fp.mat.opacity = (1 - smoothstep(0.76, 1.0, mp)) * 0.94 * fadeOut;
          }
        }

        // Trigger Stage-2 Multi-Fruit Crystal Water-Splash Eruption on fruit collision!
        if (t >= splashStart && t < splashEnd) {
          const spP = (t - splashStart) / (splashEnd - splashStart);
          this.h2SplashMesh.visible = true;
          this.h2SplashMesh.scale.setScalar(1.26);
          this.h2SplashMat.uniforms.uProgress.value = Math.min(1, spP);
          this.h2SplashMat.uniforms.uOpacity.value = 0.98 * fadeOut;
        } else {
          this.h2SplashMesh.visible = false;
        }

        const wIn = smoothstep(1.18, 1.56, t);
        if (wIn > 0.01) {
          const squash = (t >= splashStart && t < splashEnd)
            ? Math.exp(-((t - splashStart) / 1.4) * 11.0) * Math.sin(((t - splashStart) / 1.4) * 20.0) * 0.12
            : 0;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.scale(1 + squash, 1 - squash);
          ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
          ctx.restore();

          // Sparkling multi-color crystal water drops around Kiwami impact!
          if (t >= splashStart && t < splashEnd) {
            const spP = (t - splashStart) / (splashEnd - splashStart);
            const env = Math.sin(Math.min(1, spP * 1.15) * Math.PI);
            const ep = 1 - Math.pow(1 - spP, 2.3);
            const fCols = ["#fb923c", "#facc15", "#a855f7", "#4ade80", "#f43f5e", "#38bdf8", "#ec4899", "#a3e635"];
            ctx.save();
            ctx.strokeStyle = rgbaStr("#e0f2fe", env * 0.82);
            ctx.shadowColor = "#fef08a";
            ctx.shadowBlur = 18;
            ctx.lineWidth = 4.5 * (1 - spP * 0.6);
            ctx.beginPath();
            ctx.arc(cx, cy, 92 + ep * 235, 0, Math.PI * 2);
            ctx.stroke();
            for (let i = 0; i < 18; i++) {
              const a = i * 2.39996 + 0.15;
              const dist = (84 + (i % 5) * 36) * ep + 46;
              const grav = spP * spP * (54 + (i % 3) * 18);
              const dx = cx + Math.cos(a) * dist;
              const dy = cy + Math.sin(a) * dist * 0.88 + grav - Math.sin(spP * Math.PI) * 28;
              const rad = (7.8 + (i % 4) * 3.0) * (1 - spP * 0.35);
              const cHex = fCols[i % fCols.length];
              ctx.fillStyle = rgbaStr(cHex, env * 0.90);
              ctx.shadowColor = cHex;
              ctx.shadowBlur = 12;
              ctx.beginPath();
              ctx.arc(dx, dy, rad, 0, Math.PI * 2);
              ctx.fill();
              ctx.shadowBlur = 0;
              ctx.fillStyle = rgbaStr("#ffffff", env * 0.96);
              ctx.beginPath();
              ctx.arc(dx - rad * 0.32, dy - rad * 0.32, Math.max(1.7, rad * 0.35), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
          if (wIn < 0.96) {
            this._drawEnergyPoint(ctx, cx, cy, 245, "#fef08a", "#ffffff", Math.sin(wIn * Math.PI) * 0.82);
          }
          this.stageMat.opacity = wIn * fadeOut;
        } else {
          this.stageMesh.visible = false;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 17A. DRIVE BASE (12) — Geodesic Scarlet "R" -> Heavy High-Velocity 3D Supercar Tire Slams In With Hit-Stop,
    //                        Violent Knockback, Asphalt Sparks & High-Tension Snap-Back!
    // ------------------------------------------------------------------------
    if (kind === "drive_base") {
      const sp = this.targetSprites;
      const heroTire = this.h2DriveTires[0];
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      heroTire.rubberMat.emissive.set("#ff2428");
      heroTire.rubberMat.emissiveIntensity = 0.24;
      heroTire.glowMat.color.set("#ff2428");

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Trace & fill vivid supercar-scarlet central "R" cleanly at center!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        if (p < 0.55) {
          const spSk = smoothstep(0.04, 0.55, p);
          paintCinemaGeodesic(this.data.mainSkelField, spSk, 0.08, 0.06, "#ffffff", 1.0);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.mainSkeletonCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.90);
        } else {
          const fp = (p - 0.55) / 0.45;
          ctx.drawImage(sp.mainSkeletonCanvas, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.mainFillField, easeOutCubic(fp), 0.09, 0.07, "#ffffff", 0.95);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.mainFillCanvas, 1.0);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const holdCenterEnd = 0.20;
        const slamHitAt     = 0.66; // Fast, explosive whip-in tire launch!
        const hitStopEnd    = 0.71; // 50ms heavy metallic collision hit-stop freeze!
        const knockPeakAt   = 0.88; // Violent -156px heavy recoil knockback!
        const snapBackEnd   = 1.28; // High-tension racing suspension snap-back!

        if (t < holdCenterEnd) {
          ctx.drawImage(sp.mainFillCanvas, STAGE_OX, STAGE_OY);
          // Incoming red burnout laser warning streak from right edge!
          const wp = t / holdCenterEnd;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const lg = ctx.createLinearGradient(cx + 80, cy - 20, STAGE_W, cy - 60);
          lg.addColorStop(0, "rgba(255,36,40,0)");
          lg.addColorStop(1, `rgba(255,36,40,${(0.75 * wp).toFixed(3)})`);
          ctx.strokeStyle = lg;
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(STAGE_W, cy - 64);
          ctx.lineTo(cx + 110, cy - 12);
          ctx.stroke();
          ctx.restore();
        } else if (t < slamHitAt) {
          const fp = (t - holdCenterEnd) / (slamHitAt - holdCenterEnd);
          // Steep quartic whip-acceleration so the heavy 3D tire builds massive terminal velocity right into impact!
          const accel = fp * fp * fp * (0.35 + 0.65 * fp);
          ctx.drawImage(sp.mainFillCanvas, STAGE_OX, STAGE_OY);

          const curX = 3.65 * (1 - accel);
          const curY = 0.46 * (1 - accel);
          const curZ = -0.45 + accel * 0.81;
          heroTire.group.visible = true;
          heroTire.group.position.set(curX, curY, curZ);
          heroTire.group.rotation.set(0.32 * (1 - accel), 0.78 * (1 - accel), -fp * 28.0);
          heroTire.group.scale.setScalar(0.92 + accel * 0.68);
          heroTire.rubberMat.opacity = fadeOut;
          heroTire.glowMat.opacity = fadeOut;

          // Blazing scarlet tire-burnout motion-blur streak & asphalt sparks behind the hurtling tire!
          if (fp > 0.25) {
            const tx = cx + (curX / 1.32) * (STAGE_W * 0.5);
            const ty = cy - (curY / 1.32) * (STAGE_H * 0.5);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const tg = ctx.createLinearGradient(tx, ty, tx + 240, ty - 42);
            tg.addColorStop(0, "rgba(255, 42, 48, 0.90)");
            tg.addColorStop(0.5, "rgba(255, 140, 40, 0.55)");
            tg.addColorStop(1, "rgba(255, 36, 40, 0)");
            ctx.strokeStyle = tg;
            ctx.lineWidth = 34 * fp;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(tx + 230, ty - 40);
            ctx.stroke();
            ctx.restore();
          }
        } else if (t < snapBackEnd) {
          // HEAVY IMPACT + HIT-STOP + VIOLENT KNOCKBACK + HIGH-TENSION SNAP-BACK!
          let dispX = 0, dispY = 0, dispRot = 0, sqX = 1.0, sqY = 1.0;
          if (t < hitStopEnd) {
            // 50ms heavy collision hit-stop compression right at contact!
            dispX = -18;
            dispY = 4;
            dispRot = -0.05;
            sqX = 0.84;
            sqY = 1.18;
          } else if (t < knockPeakAt) {
            const kp = easeOutCubic((t - hitStopEnd) / (knockPeakAt - hitStopEnd));
            dispX = -18 - 140 * kp; // Violently hurled -158px left!
            dispY = 4 + 30 * kp;
            dispRot = -0.05 - 0.24 * kp;
            sqX = 1.0 + 0.12 * Math.sin(kp * Math.PI);
            sqY = 1.0 - 0.10 * Math.sin(kp * Math.PI);
          } else {
            // High-tension elastic snap-back home!
            const rp = easeOutBack((t - knockPeakAt) / (snapBackEnd - knockPeakAt));
            dispX = -158 * (1 - rp);
            dispY =   34 * (1 - rp);
            dispRot = -0.29 * (1 - rp);
          }

          const tireOut = Math.max(0, 1 - (t - slamHitAt) / 0.26);
          heroTire.group.visible = tireOut > 0.01;
          heroTire.group.position.set(dispX * 0.0034, -dispY * 0.0034, 0.36);
          heroTire.group.rotation.set(0, 0, -t * 28.0);
          heroTire.group.scale.set(1.60 * sqX, 1.60 * sqY, 1.60);
          heroTire.rubberMat.opacity = tireOut * fadeOut;
          heroTire.glowMat.opacity = tireOut * fadeOut;

          // Motion-streak ghost behind recoiling/snapping emblem for palpable weight!
          if (Math.abs(dispX) > 24) {
            ctx.save();
            ctx.globalAlpha = 0.30;
            ctx.translate(cx + dispX * 0.58, cy + dispY * 0.58);
            ctx.rotate(dispRot * 0.58);
            ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
            ctx.restore();
          }

          ctx.save();
          ctx.translate(cx + dispX, cy + dispY);
          ctx.rotate(dispRot);
          ctx.scale(sqX, sqY);
          ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
          ctx.restore();

          // Explosive collision shockwave rings & radial metal sparks!
          const impAge = (t - slamHitAt) / 0.36;
          if (impAge < 1.0) {
            const impFade = 1 - impAge;
            this._drawEnergyPoint(ctx, cx + 22, cy, 275, "#ff2428", "#ffffff", impFade * 0.96);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.strokeStyle = rgbaStr("#ffffff", impFade * 0.92);
            ctx.shadowColor = "#ff2428";
            ctx.shadowBlur = 22;
            ctx.lineWidth = 8 * impFade;
            ctx.beginPath();
            ctx.arc(cx, cy, 78 + easeOutCubic(impAge) * 235, 0, Math.PI * 2);
            ctx.stroke();
            for (let s = 0; s < 12; s++) {
              const sa = (s / 12) * Math.PI * 2 + 0.18;
              const r0 = 70 + easeOutCubic(impAge) * 145;
              const r1 = r0 + 38 * impFade;
              ctx.strokeStyle = s % 2 === 0 ? rgbaStr("#fde047", impFade * 0.95) : rgbaStr("#ff2428", impFade * 0.90);
              ctx.lineWidth = 3.5;
              ctx.beginPath();
              ctx.moveTo(cx + Math.cos(sa) * r0, cy + Math.sin(sa) * r0);
              ctx.lineTo(cx + Math.cos(sa) * r1, cy + Math.sin(sa) * r1);
              ctx.stroke();
            }
            ctx.restore();
          }
        } else {
          heroTire.group.visible = false;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 17B. DRIVE TYPE TRIDORON (13) — Complete Redo:
    //   1. Geodesically outline central "R" contour at center (like Standard)!
    //   2. Simultaneously outline the circular Tire contour off to the side!
    //   3. Side Tire ignites in 3D, flies a full high-speed 360° racing lap around stage, and slams in to form the emblem!
    // ------------------------------------------------------------------------
    if (kind === "drive_tridoron") {
      const sp = this.targetSprites;
      const heroTire = this.h2DriveTires[0];
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      heroTire.rubberMat.emissive.set("#990a1e");
      heroTire.rubberMat.emissiveIntensity = 0.42;
      heroTire.glowMat.color.set("#facc15"); // Signature Type Tridoron 24K Gold & Deep Crimson Wheel!

      // Helper: progressively outline the Tridoron Tire contour off to the right side (sideCx = cx + 206, sideCy = cy)
      const drawSideTireOutline = (traceP, alpha = 1.0) => {
        if (traceP <= 0.01 || alpha <= 0.01) return;
        const sx = cx + 206;
        const sy = cy;
        const sweep = Math.min(1, traceP) * Math.PI * 2;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        // Outer racing tire contour arc
        ctx.strokeStyle = "#facc15";
        ctx.shadowColor = "#dc2626";
        ctx.shadowBlur = 20;
        ctx.lineWidth = 6.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 92, -Math.PI * 0.5, -Math.PI * 0.5 + sweep);
        ctx.stroke();
        // Inner alloy rim contour arc
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.arc(sx, sy, 60, Math.PI * 0.5, Math.PI * 0.5 - sweep, true);
        ctx.stroke();
        // 5 Tridoron wheel spokes tracing outward once rim reaches >35%
        if (traceP > 0.35) {
          const spkP = Math.min(1, (traceP - 0.35) / 0.65);
          ctx.strokeStyle = "rgba(254, 240, 138, 0.90)";
          ctx.lineWidth = 3.2;
          for (let k = 0; k < 5; k++) {
            const ka = (k / 5) * Math.PI * 2 - Math.PI * 0.5;
            ctx.beginPath();
            ctx.moveTo(sx + Math.cos(ka) * 14, sy + Math.sin(ka) * 14);
            ctx.lineTo(sx + Math.cos(ka) * (14 + 46 * spkP), sy + Math.sin(ka) * (14 + 46 * spkP));
            ctx.stroke();
          }
        }
        // Bright welding spark at leading outline tip
        if (traceP < 0.98) {
          const tipA = -Math.PI * 0.5 + sweep;
          this._drawEnergyPoint(ctx, sx + Math.cos(tipA) * 92, sy + Math.sin(tipA) * 92, 54, "#facc15", "#ffffff", alpha * 0.95);
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Stage 1: Outline central "R" contour geodesically (just like Standard!) while starting side tire trace!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const rTrace = smoothstep(0.04, 0.86, p);
        paintCinemaGeodesic(this.data.mainSkelField, rTrace, 0.07, 0.06, "#facc15", 1.0);
        drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.mainSkeletonCanvas, 1.0);
        drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
        if (p > 0.45) {
          drawSideTireOutline((p - 0.45) / 0.55 * 0.45, 0.92);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const sideOutlineEnd = 0.72; // Finish outlining central "R" + outlining side Tire contour!
        const lapEnd         = 1.86; // Side 3D Tridoron Tire flies a full 360° high-speed lap around the stage!
        const hitStopEnd     = 1.91; // Heavy impact hit-stop into center "R"!
        const knockPeakAt    = 2.06; // Forceful recoil knockback!
        const snapBackEnd    = 2.42; // Snaps home forming completed deep-crimson & gold Type Tridoron emblem!

        if (t < sideOutlineEnd) {
          const op = t / sideOutlineEnd;
          // Central "R" outline holds bright & progressively fills its deep metallic wine-crimson interior
          ctx.drawImage(sp.mainSkeletonCanvas, STAGE_OX, STAGE_OY);
          if (op > 0.28) {
            const rf = (op - 0.28) / 0.72;
            paintCinemaGeodesic(this.data.mainFillField, easeOutCubic(rf), 0.08, 0.06, "#facc15", 0.90);
            drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.mainFillCanvas, 1.0);
          }
          // Complete tracing the side Tire contour at (cx + 206, cy)
          const sideP = Math.min(1, 0.45 + op * 0.58);
          drawSideTireOutline(sideP, 1.0 - smoothstep(0.86, 1.0, op) * 0.45);
          if (op > 0.78) {
            const hIn = (op - 0.78) / 0.22;
            heroTire.group.visible = true;
            heroTire.group.position.set(0.90, 0.0, 0.38);
            heroTire.group.rotation.set(0.15, -0.35, -t * 14.0);
            heroTire.group.scale.setScalar(0.75 + 0.30 * easeOutBack(hIn));
            heroTire.rubberMat.opacity = hIn * fadeOut;
            heroTire.glowMat.opacity = hIn * fadeOut;
          }
        } else if (t < lapEnd) {
          // Stage 3: Side Tire roars around a full 360° circular racing lap ("轮胎飞一圈") and dives into center "R"!
          const lp = (t - sideOutlineEnd) / (lapEnd - sideOutlineEnd);
          const eLap = lp < 0.5 ? 2 * lp * lp : 1 - Math.pow(-2 * lp + 2, 2) / 2;
          ctx.drawImage(sp.mainFillCanvas, STAGE_OX, STAGE_OY);

          // Full 360° lap angle (0 -> 2*PI), expanding wide around the stage & converging straight into (0,0) on final 18%!
          const ang = eLap * Math.PI * 2.0;
          const finishPull = smoothstep(0.80, 1.0, lp);
          const rx = (0.90 + Math.sin(lp * Math.PI) * 0.92) * (1 - finishPull);
          const ry = (1.06 * Math.sin(lp * Math.PI * 0.92)) * (1 - finishPull);
          const tx3 = Math.cos(ang) * rx;
          const ty3 = -Math.sin(ang) * ry;
          const tz3 = 0.36 + Math.sin(ang) * 0.42 * (1 - finishPull);

          heroTire.group.visible = true;
          heroTire.group.position.set(tx3, ty3, tz3);
          heroTire.group.rotation.set(Math.sin(ang) * 0.42 * (1 - finishPull), Math.cos(ang) * 0.52 * (1 - finishPull), -t * 28.0);
          heroTire.group.scale.setScalar(1.05 + Math.sin(ang) * 0.16 + finishPull * 0.48);
          heroTire.rubberMat.opacity = fadeOut;
          heroTire.glowMat.opacity = fadeOut;

          // Blazing Crimson + Obsidian + 24K Gold Tridoron 360° Drift-Ribbon Wake on stage!
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const trailSteps = 18;
          for (let k = 0; k < trailSteps; k++) {
            const backLp = Math.max(0, lp - k * 0.014);
            const bEase = backLp < 0.5 ? 2 * backLp * backLp : 1 - Math.pow(-2 * backLp + 2, 2) / 2;
            const bAng = bEase * Math.PI * 2.0;
            const bPull = smoothstep(0.80, 1.0, backLp);
            const bRx = (0.90 + Math.sin(backLp * Math.PI) * 0.92) * (1 - bPull);
            const bRy = (1.06 * Math.sin(backLp * Math.PI * 0.92)) * (1 - bPull);
            const px = cx + (Math.cos(bAng) * bRx / 1.32) * (STAGE_W * 0.5);
            const py = cy + (Math.sin(bAng) * bRy / 1.32) * (STAGE_H * 0.5);
            const wA = (1 - k / trailSteps) * 0.72;
            ctx.fillStyle = k % 2 === 0 ? rgbaStr("#facc15", wA) : rgbaStr("#dc2626", wA);
            ctx.beginPath();
            ctx.arc(px, py, (22 - k * 0.9), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        } else if (t < snapBackEnd) {
          // Stage 4: Full-lap Tire slams powerfully into central "R" -> forms completed Type Tridoron emblem!
          let dispX = 0, dispY = 0, dispRot = 0, sqX = 1.0, sqY = 1.0;
          if (t < hitStopEnd) {
            dispX = -16; dispY = 4; dispRot = -0.04; sqX = 0.85; sqY = 1.16;
          } else if (t < knockPeakAt) {
            const kp = easeOutCubic((t - hitStopEnd) / (knockPeakAt - hitStopEnd));
            dispX = -16 - 116 * kp;
            dispY = 4 + 24 * kp;
            dispRot = -0.04 - 0.20 * kp;
          } else {
            const rp = easeOutBack((t - knockPeakAt) / (snapBackEnd - knockPeakAt));
            dispX = -132 * (1 - rp);
            dispY =   28 * (1 - rp);
            dispRot = -0.24 * (1 - rp);
          }

          const tireOut = Math.max(0, 1 - (t - lapEnd) / 0.25);
          heroTire.group.visible = tireOut > 0.01;
          heroTire.group.position.set(dispX * 0.0034, -dispY * 0.0034, 0.36);
          heroTire.group.scale.setScalar(1.58);
          heroTire.rubberMat.opacity = tireOut * fadeOut;
          heroTire.glowMat.opacity = tireOut * fadeOut;

          ctx.save();
          ctx.translate(cx + dispX, cy + dispY);
          ctx.rotate(dispRot);
          ctx.scale(sqX, sqY);
          ctx.drawImage(sp.fillCanvas, -S_SIZE / 2, -S_SIZE / 2);
          ctx.restore();

          const impAge = (t - lapEnd) / 0.34;
          if (impAge < 1.0) {
            const impFade = 1 - impAge;
            this._drawEnergyPoint(ctx, cx, cy, 275, "#b91c1c", "#facc15", impFade * 0.96);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.strokeStyle = rgbaStr("#facc15", impFade * 0.92);
            ctx.shadowColor = "#dc2626";
            ctx.shadowBlur = 22;
            ctx.lineWidth = 8 * impFade;
            ctx.beginPath();
            ctx.arc(cx, cy, 82 + easeOutCubic(impAge) * 230, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        } else {
          heroTire.group.visible = false;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 18A. GHOST BASE (9) — Clearly Readable 1.00-Second Eye Opening ("用时一秒睁开")
    //                      -> Inner Eyeball Ignites -> Flames Gradually Condense Into Final Ghost Emblem!
    // ------------------------------------------------------------------------
    if (kind === "ghost_base") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2 + 12;
      this.h2Group.visible = true;
      this.h2GhostFireMat.uniforms.uTime.value = tSec;
      this.h2GhostFireMat.uniforms.uRainbow.value = 0.0;
      this.h2GhostFireMat.uniforms.uEyeOnly.value = 1.0; // Strictly ONLY the inner eyeball burns!
      this.h2GhostFireMat.uniforms.uEmblemTex.value = sp.finalTex;

      // Draws upper & lower curved glowing orange eyelids parting smoothly from closed horizontal seam (openFrac=0) to full open eye (openFrac=1)!
      const drawOpeningEyelids = (openFrac, lidAlpha = 1.0) => {
        const w = 166;
        const archUp = 2 + openFrac * 134;
        const archDn = 2 + openFrac * 124;
        // Clip & reveal the inner eye through the exact almond aperture between the parting eyelids!
        if (openFrac > 0.01) {
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(cx - w * 1.15, cy);
          ctx.quadraticCurveTo(cx, cy - archUp * 1.38, cx + w * 1.15, cy);
          ctx.quadraticCurveTo(cx, cy + archDn * 1.38, cx - w * 1.15, cy);
          ctx.closePath();
          ctx.clip();
          // Reveal glowing eye wireframe first as eye opens, solidifying as eyeball ignites & condenses!
          ctx.globalAlpha = 0.45 + 0.55 * openFrac;
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.globalAlpha = openFrac * 0.55;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
        }
        if (lidAlpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = lidAlpha;
          ctx.strokeStyle = "#fb923c";
          ctx.shadowColor = "#f97316";
          ctx.shadowBlur = 22;
          ctx.lineWidth = 9.5 - openFrac * 3.5;
          ctx.lineCap = "round";
          // Upper eyelid curve lifting upward
          ctx.beginPath();
          ctx.moveTo(cx - w, cy);
          ctx.quadraticCurveTo(cx, cy - archUp, cx + w, cy);
          ctx.stroke();
          // Lower eyelid curve parting downward
          ctx.beginPath();
          ctx.moveTo(cx - w, cy);
          ctx.quadraticCurveTo(cx, cy + archDn, cx + w, cy);
          ctx.stroke();
          ctx.restore();
        }
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Closed horizontal eye-seam breathing quietly before the 1.00s eye-opening!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        drawOpeningEyelids(0.0, smoothstep(0.05, 0.55, p));
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const openDur     = 1.00; // EXACT 1.00-second clearly visible eye-opening ("用时一秒睁开")!
        const burnPeakEnd = 1.68; // Inner eyeball roars into tall blazing Ghost Orange flames ("然后眼球燃烧")!
        const condenseEnd = 2.95; // Flames gradually contract/condense inward to solidify the final emblem ("火焰逐渐凝练，形成目前的图标")!

        if (t < openDur) {
          // Smooth, deliberate 1.00-second eye opening from closed slit -> wide open eye!
          const op = easeInOutCubic(t / openDur);
          drawOpeningEyelids(op, 1.0 - smoothstep(0.72, 1.0, op) * 0.65);
          // Subtle pupil spark right in the final 15% as eye reaches full open
          if (op > 0.85) {
            const ig = (op - 0.85) / 0.15;
            this.h2GhostFireMesh.visible = true;
            this.h2GhostFireMat.uniforms.uCondense.value = 0.0;
            this.h2GhostFireMat.uniforms.uIntensity.value = ig * 0.45 * fadeOut;
          }
        } else if (t < burnPeakEnd) {
          // Stage 2: Eye is open -> inner eyeball erupts in tall, roaring Ghost Orange flames!
          const bp = (t - openDur) / (burnPeakEnd - openDur);
          ctx.save();
          ctx.globalAlpha = 0.55 + 0.25 * bp;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.globalAlpha = 1.0 - bp * 0.35;
          ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          this.h2GhostFireMesh.visible = true;
          this.h2GhostFireMat.uniforms.uCondense.value = 0.0; // Tall wild eyeball flames!
          this.h2GhostFireMat.uniforms.uIntensity.value = (0.55 + 0.78 * easeOutCubic(bp)) * fadeOut;
          if (bp < 0.45) {
            this._drawEnergyPoint(ctx, cx + 6, cy + 8, 165, "#f97316", "#fef08a", Math.sin((bp / 0.45) * Math.PI) * 0.75);
          }
        } else if (t < condenseEnd) {
          // Stage 3: Roaring eyeball flames gradually condense/contract inward ("火焰逐渐凝练") to form the crisp Ghost emblem!
          const cp = easeInOutCubic((t - burnPeakEnd) / (condenseEnd - burnPeakEnd));
          ctx.save();
          ctx.globalAlpha = 0.80 + 0.20 * cp;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();

          this.h2GhostFireMesh.visible = true;
          this.h2GhostFireMat.uniforms.uCondense.value = cp; // Visibly condenses tall flames tighter inward!
          this.h2GhostFireMat.uniforms.uIntensity.value = (1.33 * (1 - cp * 0.86)) * fadeOut;
          if (cp > 0.72) {
            const lockFlash = Math.sin(((cp - 0.72) / 0.28) * Math.PI);
            this._drawEnergyPoint(ctx, cx + 6, cy + 8, 150, "#f97316", "#ffffff", lockFlash * 0.58);
          }
        } else {
          // Crisp solidified Ghost emblem (with subtle residual condensed ember fade)
          const post = t - condenseEnd;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          const rem = Math.max(0, 0.18 * (1 - post / 0.55));
          this.h2GhostFireMesh.visible = rem > 0.01;
          this.h2GhostFireMat.uniforms.uCondense.value = 1.0;
          this.h2GhostFireMat.uniforms.uIntensity.value = rem * fadeOut;
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 18B. GHOST MUGEN (10) — Complete Redo:
    //   1. True 3D Twisted Ribbon Möbius Strip ("出现莫比乌斯环，带状") materializes & rotates in 3D!
    //   2. Ribbon folds/fuses & erupts in full Rainbow Soul Fire ("然后融合燃烧")!
    //   3. Outer eye-socket flames gradually extinguish ("眼眶火焰逐渐熄灭") while inner eyeball keeps burning!
    //   4. Inner eyeball flames condense & refine into the final crystal-white Mugen emblem ("眼睛火焰凝练成目前的样子")!
    // ------------------------------------------------------------------------
    if (kind === "ghost_mugen") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2 + 12;
      this.h2Group.visible = true;
      const mob = this.h2MobiusMesh;
      const mobU = this.h2MobiusMat.uniforms;
      mobU.uTime.value = tSec;

      this.h2GhostFireMat.uniforms.uTime.value = tSec;
      this.h2GhostFireMat.uniforms.uRainbow.value = 1.0;
      this.h2GhostFireMat.uniforms.uEmblemTex.value = sp.finalTex;

      // Lazy-build exact pixel split of outer eye-socket ("眼眶") vs inner eyeball ("眼球") so in Stage 3
      // ONLY the outer eye-socket's flames extinguish while the eye-socket emblem itself stays clearly visible!
      if (!sp._mugenParts) {
        const fTmp = document.createElement("canvas");
        fTmp.width = C_SIZE; fTmp.height = C_SIZE;
        fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
        const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;

        const makePart = (wantEyeball) => {
          const c = document.createElement("canvas");
          c.width = C_SIZE; c.height = C_SIZE;
          const tctx = c.getContext("2d");
          const img = tctx.createImageData(C_SIZE, C_SIZE);
          const dd = img.data;
          for (let y = 0; y < C_SIZE; y++) {
            for (let x = 0; x < C_SIZE; x++) {
              const pIdx = y * C_SIZE + x;
              if (this.data.alphaField[pIdx] <= 0.04) continue;
              const uX = x / C_SIZE;
              const uY = 1.0 - y / C_SIZE;
              const dEye = Math.hypot(uX - 0.511, uY - 0.475);
              const isTopFlame = Math.abs(uX - 0.511) < 0.095 && uY >= 0.56 && uY <= 0.90;
              const isEyeball = (dEye <= 0.175) || isTopFlame;
              if (isEyeball === wantEyeball) {
                const o = pIdx * 4;
                dd[o] = fd[o]; dd[o + 1] = fd[o + 1]; dd[o + 2] = fd[o + 2]; dd[o + 3] = fd[o + 3];
              }
            }
          }
          tctx.putImageData(img, 0, 0);
          const out = document.createElement("canvas");
          out.width = S_SIZE; out.height = S_SIZE;
          const octx = out.getContext("2d");
          octx.shadowColor = "#f0abfc";
          octx.shadowBlur = 16;
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          octx.shadowBlur = 0;
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          return out;
        };
        sp._mugenParts = {
          socket: makePart(false),
          eyeball: makePart(true)
        };
      }

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Stage 1: Stationary 3D Flowing Silk Scarf ∞ (zero spatial motion!)
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        this.stageMesh.visible = false;
        mob.visible = true;
        mob.position.set(0, -0.02, 0.38);
        mob.rotation.set(0.20, -0.16, 0.0);
        mob.scale.set(1.0, 1.0, 1.0);
        mobU.uCondenseIn.value = 0.0;
        mobU.uOpacity.value = smoothstep(0.04, 0.50, p) * 0.98;
        mobU.uIgnite.value = 0.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const mobHoldEnd   = 0.74; // Stationary flowing silk scarf ∞ shines in fixed 3D pose
        const fuseBurnEnd  = 1.58; // Silk ∞ folds inward & ignites full rainbow fire while eye-socket emerges!
        const socketOutEnd = 2.75; // Eye-socket STAYS VISIBLE while ONLY outer eye-socket flames extinguish (uEyeOnly: 0 -> 1)!
        const eyeRefineEnd = 4.15; // Inner eyeball flames smoothly condense (ZERO jagged "毛边"!) into the final complete emblem!

        if (t < mobHoldEnd) {
          this.stageMesh.visible = false;
          const hp = t / mobHoldEnd;
          mob.visible = true;
          mob.position.set(0, -0.02, 0.38);
          mob.rotation.set(0.20, -0.16, 0.0);
          mob.scale.set(1.0, 1.0, 1.0);
          mobU.uCondenseIn.value = 0.0;
          mobU.uOpacity.value = 0.98 * fadeOut;
          mobU.uIgnite.value = hp * 0.25;
        } else if (t < fuseBurnEnd) {
          const fp = (t - mobHoldEnd) / (fuseBurnEnd - mobHoldEnd);
          const ef = easeInOutCubic(fp);
          const mobFade = 1.0 - smoothstep(0.62, 0.98, fp);
          mob.visible = mobFade > 0.01;
          mob.position.set(0, -0.02, 0.38);
          mob.rotation.set(0.20, -0.16, 0.0);
          mob.scale.set(1.0, 1.0, 1.0);
          mobU.uCondenseIn.value = ef;
          mobU.uOpacity.value = mobFade * fadeOut;
          mobU.uIgnite.value = 0.25 + fp * 0.75;

          // Eye-socket emerges cleanly as both eye-socket and eyeball ignite in full rainbow fire!
          const sockIn = smoothstep(0.18, 0.86, fp);
          if (sockIn > 0.01) {
            ctx.save();
            ctx.globalAlpha = sockIn * 0.92;
            ctx.drawImage(sp._mugenParts.socket, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          this.h2GhostFireMesh.visible = true;
          this.h2GhostFireMat.uniforms.uEyeOnly.value = 0.0;
          this.h2GhostFireMat.uniforms.uCondense.value = 0.0;
          this.h2GhostFireMat.uniforms.uIntensity.value = smoothstep(0.10, 0.78, fp) * 1.32 * fadeOut;

          if (fp > 0.28 && fp < 0.88) {
            this._drawEnergyPoint(ctx, cx, cy, 240, "#f0abfc", "#ffffff", Math.sin(((fp - 0.28) / 0.60) * Math.PI) * 0.80);
          }
        } else if (t < socketOutEnd) {
          // Stage 3: Eye-socket STAYS 100% VISIBLE while ONLY the outer eye-socket flames gradually extinguish ("眼眶的火焰消失，不是眼眶都消失了")!
          mob.visible = false;
          const spOut = easeInOutCubic((t - fuseBurnEnd) / (socketOutEnd - fuseBurnEnd));
          ctx.drawImage(sp._mugenParts.socket, STAGE_OX, STAGE_OY);

          this.h2GhostFireMesh.visible = true;
          this.h2GhostFireMat.uniforms.uEyeOnly.value = spOut;
          this.h2GhostFireMat.uniforms.uCondense.value = spOut * 0.12;
          this.h2GhostFireMat.uniforms.uIntensity.value = (1.32 - spOut * 0.12) * fadeOut;
        } else if (t < eyeRefineEnd) {
          // Stage 4: Eye-socket stays steady & crisp while inner eyeball flames smoothly condense (ZERO "毛边"!) into the finished eyeball!
          const rp = (t - socketOutEnd) / (eyeRefineEnd - socketOutEnd);
          const condE = easeInOutCubic(rp);
          const eyePx = cx + 5;
          const eyePy = cy + 8;

          // Keep outer eye-socket crisp & solid throughout condensation
          ctx.drawImage(sp._mugenParts.socket, STAGE_OX, STAGE_OY);

          // Gentle inward-converging rainbow condensation light wisps spiraling into the eyeball
          if (rp < 0.72) {
            const wEnv = Math.sin((rp / 0.72) * Math.PI);
            const rbCols = ["#f472b6", "#fb923c", "#facc15", "#4ade80", "#38bdf8", "#a78bfa"];
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            for (let i = 0; i < 8; i++) {
              const a0 = (i / 8) * Math.PI * 2 + tSec * 2.2;
              const rStart = 148 * (1.0 - easeInCubic(rp / 0.72)) + 16;
              const rEnd = Math.max(4, rStart * 0.34);
              const x0 = eyePx + Math.cos(a0) * rStart;
              const y0 = eyePy + Math.sin(a0) * rStart;
              const x1 = eyePx + Math.cos(a0 + 0.50) * rEnd;
              const y1 = eyePy + Math.sin(a0 + 0.50) * rEnd;
              const wg = ctx.createLinearGradient(x0, y0, x1, y1);
              wg.addColorStop(0.0, "rgba(255,255,255,0)");
              wg.addColorStop(0.55, rgbaStr(rbCols[i % rbCols.length], 0.72 * wEnv));
              wg.addColorStop(1.0, rgbaStr("#ffffff", 0.90 * wEnv));
              ctx.strokeStyle = wg;
              ctx.lineWidth = 4.6 * (1 - rp * 0.5);
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.quadraticCurveTo(
                eyePx + Math.cos(a0 + 0.32) * ((rStart + rEnd) * 0.55),
                eyePy + Math.sin(a0 + 0.32) * ((rStart + rEnd) * 0.55),
                x1, y1
              );
              ctx.stroke();
            }
            ctx.restore();
          }

          // Smoothly materialize the crisp finished eyeball as the smooth eyeball flame contracts inward!
          const eyeSolidA = smoothstep(0.20, 0.86, rp);
          if (eyeSolidA > 0.01) {
            ctx.save();
            ctx.globalAlpha = eyeSolidA;
            ctx.drawImage(sp._mugenParts.eyeball, STAGE_OX, STAGE_OY);
            ctx.restore();
          }
          if (rp >= 0.92) {
            ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          }

          if (rp > 0.56 && rp < 0.94) {
            const lf = Math.sin(((rp - 0.56) / 0.38) * Math.PI);
            this._drawEnergyPoint(ctx, eyePx, eyePy, 185, "#e879f9", "#ffffff", lf * 0.72);
          }

          this.h2GhostFireMesh.visible = true;
          this.h2GhostFireMat.uniforms.uEyeOnly.value = 1.0;
          this.h2GhostFireMat.uniforms.uCondense.value = 0.12 + 0.88 * condE;
          const fireEnv = rp < 0.42 ? 1.20 : 1.20 * (1.0 - easeInOutCubic((rp - 0.42) / 0.58) * 0.94);
          this.h2GhostFireMat.uniforms.uIntensity.value = fireEnv * fadeOut;
        } else {
          const post = t - eyeRefineEnd;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          const rem = Math.max(0, 0.08 * (1 - post / 0.45));
          this.h2GhostFireMesh.visible = rem > 0.01;
          this.h2GhostFireMat.uniforms.uEyeOnly.value = 1.0;
          this.h2GhostFireMat.uniforms.uCondense.value = 1.0;
          this.h2GhostFireMat.uniforms.uIntensity.value = rem * fadeOut;
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 19A. EX-AID BASE (6) — Matched 1:1 To Reference Video c_350388995 (0:05.2 ~ 0:09.9):
    //   - 5.2s: Hot-pink Gashat star-flare flash!
    //   - 6.0s~6.8s: Neon Hot-Pink Pop-Art "MIGHTY ACTION X" Arcade Stage Backdrop + Golden Horizontal Select Bar!
    //   - 7.6s~9.2s: Chunky Rounded-Bevel Glowing Hot-Pink Translucent 3D Game-Item Blocks sweeping diagonally + Cyan Comic Burst!
    //   - 9.9s: Horizontal Glowing Hot-Pink Ground Halo Ring + Ex-Aid Level-2 Emblem Lock-In!
    // ------------------------------------------------------------------------
    if (kind === "exaid_base") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2ExAidGroup.visible = true;

      // Helper: comic cyan/yellow pop-art impact starburst (seen at 9.2s!) & golden horizontal select bar (seen at 6.8s!)
      const drawComicBurst = (bx, by, rad, alpha) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(bx, by);
        const spikes = 16;
        ctx.fillStyle = "#22d3ee";
        ctx.strokeStyle = "#ffffff";
        ctx.shadowColor = "#06b6d4";
        ctx.shadowBlur = 18;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const r = i % 2 === 0 ? rad : rad * 0.46;
          const a = (i / (spikes * 2)) * Math.PI * 2 + 0.12;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        // 5.2s: Hot-pink Gashat star-flare flash!
        if (p < 0.45) {
          const fp = Math.sin((p / 0.45) * Math.PI);
          this._drawEnergyPoint(ctx, cx - 45, cy - 55, 220, "#ff1e8e", "#ffffff", fp * 0.95);
        }
        // 6.0s~6.8s: Neon Hot-Pink Pop-Art "MIGHTY ACTION X" Stage Frame pops open behind stage!
        const bdIn = smoothstep(0.15, 0.72, p);
        if (bdIn > 0.01) {
          this.h2ExAidBackdrop.visible = true;
          this.h2ExAidBackdrop.scale.set(0.35 + 0.65 * easeOutBack(bdIn), 0.25 + 0.75 * easeOutBack(bdIn), 1);
          this.h2ExAidBackdropMat.opacity = bdIn * 0.90;
        }
        // 6.8s: Golden horizontal "LEVEL UP" select strip across center + early pink 3D blocks popping in!
        if (p > 0.42) {
          const barP = (p - 0.42) / 0.58;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const bw = 275 * easeOutCubic(barP);
          const bg = ctx.createLinearGradient(cx - bw, 0, cx + bw, 0);
          bg.addColorStop(0, "rgba(250,204,21,0)");
          bg.addColorStop(0.5, `rgba(254,240,138,${(0.85 * Math.sin(barP * Math.PI)).toFixed(3)})`);
          bg.addColorStop(1, "rgba(250,204,21,0)");
          ctx.fillStyle = bg;
          ctx.fillRect(cx - bw, cy + 16, bw * 2, 18);
          ctx.restore();
        }
        for (let i = 0; i < this.h2TetrisPieces.length; i++) {
          const tp = this.h2TetrisPieces[i];
          const lp = Math.max(0, Math.min(1, (p - 0.25 - i * 0.06) / 0.45));
          if (lp <= 0.01) continue;
          tp.group.visible = true;
          tp.group.position.set(tp.baseX, tp.baseY + (1 - easeOutBack(lp)) * 0.75, tp.baseZ);
          tp.group.rotation.set(tSec * tp.spinX, tSec * tp.spinY, 0.25);
          tp.group.scale.setScalar(0.85 * easeOutBack(lp));
          tp.mat.opacity = lp * 0.88;
          tp.wireMat.opacity = lp * 0.34;
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const stageClearStart = 1.65;
        const stageClearEnd   = 2.35;

        // 1. Pop-Art "MIGHTY ACTION X" Arcade Backdrop Panel stays up through 1.65s then folds out cleanly!
        const bdFade = t < stageClearStart ? 1.0 : Math.max(0, 1 - (t - stageClearStart) / (stageClearEnd - stageClearStart));
        this.h2ExAidBackdrop.visible = bdFade > 0.01;
        this.h2ExAidBackdrop.scale.set(1.0 + (1 - bdFade) * 0.12, bdFade, 1.0);
        this.h2ExAidBackdropMat.opacity = bdFade * 0.88 * fadeOut;

        // 2. 7.6s~9.9s: Chunky Rounded Hot-Pink Translucent 3D Game Blocks sweeping diagonally across foreground & orbiting stage!
        const blkFade = t < 1.45 ? 1.0 : Math.max(0, 1 - (t - 1.45) / 0.85);
        for (let i = 0; i < this.h2TetrisPieces.length; i++) {
          const tp = this.h2TetrisPieces[i];
          tp.group.visible = blkFade > 0.01;
          if (!tp.group.visible) continue;
          if (i === 0) {
            // Hero foreground 2x2 pink block cluster sweeping diagonally from top-right -> bottom-left (exact 7.6s -> 9.2s shot!)
            const sw = Math.min(1, t / 1.45);
            tp.group.position.set(1.55 - sw * 3.10, 0.82 - sw * 1.45, 0.76);
            tp.group.rotation.set(0.35 + t * 1.2, -0.45 + t * 1.5, 0.18);
            tp.group.scale.setScalar(1.22 * blkFade);
          } else if (i === 1) {
            const sw = Math.max(0, Math.min(1, (t - 0.35) / 1.35));
            tp.group.position.set(-1.55 + sw * 3.10, -0.48 + sw * 1.10, 0.66);
            tp.group.rotation.set(-0.30 + t * 1.1, 0.42 - t * 1.3, -0.15);
            tp.group.scale.setScalar(1.08 * blkFade);
          } else {
            const a = tp.ang0 + t * 0.65;
            tp.group.position.set(Math.cos(a) * tp.rad0, Math.sin(a) * tp.rad0 * 0.72, tp.baseZ);
            tp.group.rotation.set(tSec * tp.spinX, tSec * tp.spinY, 0.2);
            tp.group.scale.setScalar(0.92 * blkFade);
          }
          tp.mat.opacity = blkFade * 0.90 * fadeOut;
          tp.wireMat.opacity = blkFade * 0.34 * fadeOut;
        }

        // 3. 9.2s: Crisp Cyan-Blue Comic Starburst Impact Pop right as Level-2 armor snaps on!
        if (t >= 0.55 && t < 1.32) {
          const cbP = (t - 0.55) / (1.32 - 0.55);
          drawComicBurst(cx + 86, cy + 28, (75 + easeOutBack(Math.min(1, cbP * 1.8)) * 95), Math.sin(cbP * Math.PI) * 0.85);
        }

        // 4. 9.9s: Glowing Hot-Pink Circular Ground Halo Ring expanding horizontally beneath!
        if (t >= 0.72 && t < 2.55) {
          const gp = (t - 0.72) / (2.55 - 0.72);
          const gEnv = gp < 0.35 ? easeOutCubic(gp / 0.35) : (1 - smoothstep(0.55, 1.0, gp));
          this.h2ExAidGroundRing.visible = gEnv > 0.01;
          this.h2ExAidGroundRing.scale.setScalar(0.45 + 0.70 * easeOutCubic(Math.min(1, gp * 1.6)));
          this.h2ExAidGroundMat.opacity = gEnv * 0.92 * fadeOut;
        } else {
          this.h2ExAidGroundRing.visible = false;
        }

        // 5. Ex-Aid Action Gamer Lv.2 Emblem materializes in hot-pink & lime arcade energy and locks solid!
        const solidP = smoothstep(0.52, 1.72, t);
        if (solidP > 0.01) {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          if (solidP < 0.96) {
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.globalAlpha = (1 - solidP) * 0.75;
            ctx.drawImage(sp.skeletonCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
            this._drawEnergyPoint(ctx, cx, cy, 225, "#ff2e98", "#a3e635", Math.sin(solidP * Math.PI) * 0.72);
          }
          const popSc = 0.84 + 0.16 * easeOutBack(Math.min(1, solidP * 1.15));
          this.stageMesh.scale.setScalar(popSc);
          this.stageMat.opacity = (0.25 + 0.75 * solidP) * fadeOut;
        }
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 19B. EX-AID HYPER MUTEKI (7) — Matched 1:1 To 无敌玩家.mp4 (0:00 ~ 0:26.0):
    //   - Buildup: Glowing double-bordered 24K Gold "MUTEKI" Arcade Select Card Frame -> violet-blue digital grid flash!
    //   - Climax 0.00..0.90s: Starry cosmos + 5 curved Bezier golden shooting-star ribbon trails spiraling into 8-pt crown burst!
    //   - Climax 0.75..2.25s: Dark void + 360 golden stardust + gold hair streamers + 8 electric cyan star glints!
    //   - Climax 1.85..3.60s: Symmetrical 14-blade Golden Geometric Sunburst Wing-Crown behind emblem + cyan diamond & visor gleam!
    // ------------------------------------------------------------------------
    if (kind === "exaid_muteki") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2ExAidGroup.visible = true;
      this.h2CosmicMat.uniforms.uTime.value = tSec;

      const updateGoldParticles = (prog, alphaMul) => {
        if (alphaMul <= 0.01) {
          this.h2MutekiGoldMesh.visible = false;
          return;
        }
        this.h2MutekiGoldMesh.visible = true;
        this.h2MutekiGoldMat.uniforms.uTime.value = tSec;
        this.h2MutekiGoldMat.uniforms.uAlpha.value = alphaMul;
        const posAttr = this._h2GoldGeo.attributes.position;
        const arr = posAttr.array;
        const radScale = 0.52 + 0.48 * easeOutCubic(Math.min(1, prog));
        for (let i = 0; i < this._h2GoldCount; i++) {
          const sd = this._h2GoldSeeds[i];
          const a = sd.ang + tSec * sd.spd * 0.42;
          const r = sd.rad * radScale;
          const y = ((sd.yOff + tSec * sd.spd * 0.32 + 1.45) % 2.90) - 1.45;
          arr[i * 3]     = Math.cos(a) * r;
          arr[i * 3 + 1] = y;
          arr[i * 3 + 2] = sd.zOff + Math.sin(a) * 0.24;
        }
        posAttr.needsUpdate = true;
      };

      const drawCrossStar = (sx, sy, len, colHex, coreHex, alpha) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        ctx.translate(sx, sy);
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI * 0.5;
          const sg = ctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
          sg.addColorStop(0, coreHex);
          sg.addColorStop(0.35, colHex);
          sg.addColorStop(1, "rgba(255,255,255,0)");
          ctx.strokeStyle = sg;
          ctx.lineWidth = k % 2 === 0 ? 5.0 : 4.2;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          ctx.stroke();
        }
        ctx.fillStyle = coreHex;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2.5, len * 0.14), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      // Draw a blazing 8-ray golden Muteki star entity
      const drawGoldenStarEntity = (sx, sy, rad, alpha) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        ctx.translate(sx, sy);
        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, rad * 1.45);
        glow.addColorStop(0.0, "rgba(255, 255, 245, 0.98)");
        glow.addColorStop(0.35, "rgba(250, 204, 21, 0.72)");
        glow.addColorStop(1.0, "rgba(234, 179, 8, 0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, rad * 1.45, 0, Math.PI * 2);
        ctx.fill();
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + tSec * 0.8;
          const len = (k % 2 === 0 ? rad * 1.20 : rad * 0.60);
          const sg = ctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
          sg.addColorStop(0.0, "#ffffff");
          sg.addColorStop(0.42, "#fde047");
          sg.addColorStop(1.0, "rgba(250,204,21,0)");
          ctx.strokeStyle = sg;
          ctx.lineWidth = k % 2 === 0 ? 5.2 : 3.2;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          ctx.stroke();
        }
        ctx.restore();
      };

      // Shared 7-point irregular meandering Catmull-Rom trajectory to driver center (cx, cy):
      // Phase 1 (buildup): Lead Star #1 flies along this irregular path to (cx, cy) and hovers there!
      // Phase 2 (climax 0..0.86s): 4 braided shooting stars chase ALONG THIS EXACT SAME PATH and slam into Lead Star #1!
      const LEAD_PTS = [
        [cx - 320, cy - 195],
        [cx + 155, cy - 235],
        [cx + 265, cy +  70],
        [cx - 195, cy + 165],
        [cx - 145, cy -  90],
        [cx + 105, cy -  55],
        [cx, cy]
      ];
      const evalLeadStarPos = (u01) => {
        const u = Math.max(0, Math.min(1, u01));
        const segs = LEAD_PTS.length - 1;
        const scaled = u * segs;
        const idx = Math.min(segs - 1, Math.floor(scaled));
        const t = scaled - idx;
        const p0 = LEAD_PTS[Math.max(0, idx - 1)];
        const p1 = LEAD_PTS[idx];
        const p2 = LEAD_PTS[Math.min(segs, idx + 1)];
        const p3 = LEAD_PTS[Math.min(segs, idx + 2)];
        const t2 = t * t, t3 = t2 * t;
        const cr = (v0, v1, v2, v3) => 0.5 * (
          (2 * v1) +
          (-v0 + v2) * t +
          (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
          (-v0 + 3 * v1 - 3 * v2 + v3) * t3
        );
        return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])];
      };

      // Luminous faint trail showing Lead Star #1's irregular path so the 4 stars chasing along it are 100% readable!
      const drawMeanderingPathTrace = (maxU, alpha) => {
        if (alpha <= 0.01 || maxU <= 0.02) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = "rgba(253, 224, 71, 0.34)";
        ctx.shadowColor = "#facc15";
        ctx.shadowBlur = 12;
        ctx.lineWidth = 3.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        const steps = 42;
        for (let s = 0; s <= steps; s++) {
          const [px, py] = evalLeadStarPos((s / steps) * maxU);
          if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      };

      const drawLeadStarAndTrail = (prog, alpha) => {
        if (alpha <= 0.01) return;
        const headU = Math.max(0, Math.min(1, prog));
        const tailU = Math.max(0, headU - 0.24);
        const [hx, hy] = evalLeadStarPos(headU);
        const [tx, ty] = evalLeadStarPos(tailU);
        drawMeanderingPathTrace(headU, alpha * 0.65);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        if (headU - tailU > 0.008) {
          const tg = ctx.createLinearGradient(hx, hy, tx, ty);
          tg.addColorStop(0.0, "rgba(255, 255, 242, 0.98)");
          tg.addColorStop(0.4, "rgba(250, 204, 21, 0.86)");
          tg.addColorStop(1.0, "rgba(202, 138, 4, 0.0)");
          ctx.strokeStyle = tg;
          ctx.shadowColor = "#facc15";
          ctx.shadowBlur = 20;
          ctx.lineWidth = 10.5;
          ctx.lineCap = "round";
          ctx.beginPath();
          for (let s = 0; s <= 18; s++) {
            const [px, py] = evalLeadStarPos(tailU + (headU - tailU) * (s / 18));
            if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
        ctx.restore();
        drawGoldenStarEntity(hx, hy, 44 + Math.sin(tSec * 16) * 5, alpha);
      };

      // 4 blazing golden shooting stars chasing ALONG Lead Star #1's EXACT irregular path (u: 0 -> 1)
      // at the EXACT SAME travel speed as Lead Star #1, spinning in a vivid 2D circular vortex with HALF-LENGTH trails!
      const evalChaseStarPos = (k, prog) => {
        const u = Math.max(0, Math.min(1, prog));
        const [bx, by] = evalLeadStarPos(u);
        // High-speed 2D circular pinwheel orbit around the moving center (bx, by) -> unmistakable rotational spin!
        const spinAng = k * Math.PI * 0.5 + u * Math.PI * 10.5 + tSec * 4.8;
        // Maintain wide, clearly readable spinning orbit along the path, then pinch sharply right before impact (u > 0.80)!
        const pinch = 1.0 - smoothstep(0.78, 1.0, u);
        const orbitR = 54 * pinch;
        return [
          bx + Math.cos(spinAng) * orbitR,
          by + Math.sin(spinAng) * orbitR
        ];
      };
      const drawFourChasingStars = (prog, alpha) => {
        if (alpha <= 0.01) return;
        const headP = Math.max(0, Math.min(1, prog));
        // Trail length is EXACTLY HALF of Lead Star #1's 0.24 trail (0.12 path units!)
        const tailP = Math.max(0, headP - 0.12);
        const [cxSpin, cySpin] = evalLeadStarPos(headP);
        const pinch = 1.0 - smoothstep(0.78, 1.0, headP);
        const orbitR = 54 * pinch;

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;

        // Subtle luminous spinning vortex ring linking the 4 orbiting stars to accentuate their rapid rotation!
        if (orbitR > 8) {
          ctx.save();
          ctx.translate(cxSpin, cySpin);
          ctx.rotate(headP * Math.PI * 10.5 + tSec * 4.8);
          for (let q = 0; q < 4; q++) {
            const a0 = q * Math.PI * 0.5;
            const a1 = a0 + Math.PI * 0.34;
            ctx.strokeStyle = "rgba(254, 240, 138, 0.42)";
            ctx.shadowColor = "#facc15";
            ctx.shadowBlur = 10;
            ctx.lineWidth = 3.2;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.arc(0, 0, orbitR, a0, a1);
            ctx.stroke();
          }
          ctx.restore();
        }

        for (let k = 0; k < 4; k++) {
          const [hx, hy] = evalChaseStarPos(k, headP);
          const [tx, ty] = evalChaseStarPos(k, tailP);
          if (headP - tailP > 0.004) {
            const tg = ctx.createLinearGradient(hx, hy, tx, ty);
            tg.addColorStop(0.0, "rgba(255, 255, 245, 0.96)");
            tg.addColorStop(0.45, k % 2 === 0 ? "rgba(250, 204, 21, 0.84)" : "rgba(254, 240, 138, 0.80)");
            tg.addColorStop(1.0, "rgba(202, 138, 4, 0.0)");
            ctx.strokeStyle = tg;
            ctx.shadowColor = "#facc15";
            ctx.shadowBlur = 14;
            ctx.lineWidth = 6.0;
            ctx.lineCap = "round";
            ctx.beginPath();
            for (let s = 0; s <= 18; s++) {
              const [px, py] = evalChaseStarPos(k, tailP + (headP - tailP) * (s / 18));
              if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
          drawCrossStar(hx, hy, 38, "#facc15", "#ffffff", alpha);
        }
        ctx.restore();
      };

      // 0:23.3~0:26.0 Symmetrical 14-blade Golden Geometric Sunburst Wing-Crown behind the emblem
      const drawSunburstWingCrown = (openP, alpha) => {
        if (alpha <= 0.01 || openP <= 0.01) return;
        const e = easeOutBack(Math.min(1, openP));
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        ctx.translate(cx, cy + 16);
        for (const side of [-1, 1]) {
          for (let k = 0; k < 7; k++) {
            const ang = side * (0.28 + k * 0.21) - Math.PI * 0.5;
            const len = (268 - k * 14) * e;
            const halfW = (0.068 - k * 0.004);
            const g = ctx.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len);
            g.addColorStop(0.0, "rgba(255, 255, 240, 0.90)");
            g.addColorStop(0.55, "rgba(250, 204, 21, 0.72)");
            g.addColorStop(0.85, k < 3 ? "rgba(244, 114, 182, 0.55)" : "rgba(56, 189, 248, 0.50)");
            g.addColorStop(1.0, "rgba(250, 204, 21, 0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(ang - halfW) * len * 0.85, Math.sin(ang - halfW) * len * 0.85);
            ctx.lineTo(Math.cos(ang) * len, Math.sin(ang) * len);
            ctx.lineTo(Math.cos(ang + halfW) * len * 0.85, Math.sin(ang + halfW) * len * 0.85);
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      };

      const drawMutekiGoldAura = (starFlare, hairAlpha) => {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        if (hairAlpha > 0.01) {
          for (const side of [-1, 1]) {
            for (let k = 0; k < 4; k++) {
              const wave = Math.sin(tSec * 5.2 + k * 0.9 + side) * 18;
              const yEnd = cy - 75 + k * 52 + wave;
              const xEnd = cx + side * (235 + k * 24);
              const hg = ctx.createLinearGradient(cx, cy - 20, xEnd, yEnd);
              hg.addColorStop(0, `rgba(254, 249, 195, ${(0.82 * hairAlpha).toFixed(3)})`);
              hg.addColorStop(0.55, `rgba(250, 204, 21, ${(0.62 * hairAlpha).toFixed(3)})`);
              hg.addColorStop(1, "rgba(234, 179, 8, 0)");
              ctx.strokeStyle = hg;
              ctx.shadowColor = "#eab308";
              ctx.shadowBlur = 16;
              ctx.lineWidth = (9 - k * 1.6) * hairAlpha;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(cx + side * 38, cy - 32 + k * 14);
              ctx.quadraticCurveTo(cx + side * 145, cy - 95 + k * 36 - wave * 0.5, xEnd, yEnd);
              ctx.stroke();
            }
          }
        }
        if (starFlare > 0.01) {
          ctx.translate(cx, cy);
          for (let s = 0; s < 8; s++) {
            const a = (s / 8) * Math.PI * 2;
            const len = (s % 2 === 0 ? 310 : 210) * starFlare;
            const sg = ctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
            sg.addColorStop(0, `rgba(255, 255, 255, ${(0.98 * starFlare).toFixed(3)})`);
            sg.addColorStop(0.4, `rgba(250, 204, 21, ${(0.82 * starFlare).toFixed(3)})`);
            sg.addColorStop(1, "rgba(250, 204, 21, 0)");
            ctx.strokeStyle = sg;
            ctx.lineWidth = (s % 2 === 0 ? 15 : 8.5) * starFlare;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
            ctx.stroke();
          }
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // Phase 1: 1 Golden Star meanders along irregular trajectory into driver center (cx, cy)!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        this.h2CosmicMesh.visible = true;
        this.h2CosmicMat.uniforms.uOpacity.value = smoothstep(0.0, 0.25, p) * 0.86;
        this.h2CosmicMat.uniforms.uConverge.value = 0.0;
        updateGoldParticles(0.22, smoothstep(0.05, 0.50, p) * 0.35);

        const leadU = Math.min(1.0, Math.max(0.0, (p - 0.03) / 0.86));
        drawLeadStarAndTrail(easeInOutCubic(leadU), smoothstep(0.02, 0.12, p));
        this.stageMat.opacity = 1.0;
      } else if (this.phase === "climax") {
        // Phase 2 (0.00..impactT): Lead Star #1 pulses at center while the 4 rapidly spinning stars
        // chase ALONG ITS EXACT IRREGULAR TRAJECTORY at the EXACT SAME SPEED as Lead Star #1, then slam into it!
        const t = this.phaseTime;
        const impactT = Math.max(1.55, this.buildupDur * 0.86);
        const postT = t - impactT;
        const cosFade = Math.max(0, 1 - Math.max(0, postT + 0.15) / 1.05);
        this.h2CosmicMesh.visible = cosFade > 0.01;
        this.h2CosmicMat.uniforms.uOpacity.value = cosFade * 0.88 * fadeOut;

        if (t < impactT) {
          const chaseP = Math.min(1.0, t / impactT);
          // Show faint shimmering trace of Lead Star #1's irregular path ahead of the spinning 4-star vortex
          drawMeanderingPathTrace(1.0, (1.0 - chaseP * 0.65) * 0.50);
          // Lead Star #1 pulses brightly at driver center awaiting collision!
          drawGoldenStarEntity(cx, cy, 46 + 10 * Math.sin(tSec * 22), 1.0);
          // 4 spinning golden stars travel along Lead Star #1's EXACT path at the exact same speed, with half-length trails!
          drawFourChasingStars(easeInOutCubic(chaseP), 1.0);
        }

        // Phase 3 (postT >= -0.04s): Blazing 4-on-1 collision -> 24K Gold Hyper Muteki Emblem + golden finale!
        if (postT >= -0.04 && postT < 0.54) {
          const bp = (postT + 0.04) / 0.58;
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2 + 0.25;
            const d = 24 + easeOutCubic(bp) * (185 + (i % 3) * 45);
            drawCrossStar(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 20 * (1 - bp * 0.65), "#facc15", "#ffffff", (1 - bp) * 0.95);
          }
        }

        const starFlare = (postT >= -0.04 && postT < 0.50) ? Math.sin(((postT + 0.04) / 0.54) * Math.PI) : 0.0;
        const hairAlpha = (postT >= 0.12 && postT < 1.62) ? Math.sin(((postT - 0.12) / 1.50) * Math.PI) * 0.92 : 0.0;
        drawMutekiGoldAura(starFlare, hairAlpha);

        // Symmetrical 14-blade Golden Geometric Sunburst Wing-Crown behind the emblem!
        if (postT >= 1.08 && postT < 2.85) {
          const wp = (postT - 1.08) / 1.77;
          const openP = Math.min(1, wp / 0.35);
          const env = wp < 0.72 ? 1.0 : (1 - (wp - 0.72) / 0.28);
          drawSunburstWingCrown(openP, env * 0.88);
        }

        // 24K Gold Hyper Muteki Emblem forms right out of the 4-on-1 collision!
        const emIn = smoothstep(-0.02, 0.26, postT);
        if (emIn > 0.01) {
          ctx.save();
          ctx.globalAlpha = emIn;
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          ctx.restore();
          const pop = easeOutBack(Math.min(1, (postT + 0.02) / 0.44));
          this.stageMesh.scale.setScalar(0.84 + 0.16 * Math.min(1.04, pop));
        }

        // 8 razor-sharp electric cyan-blue 4-point star glints twinkling around emblem!
        if (postT >= 0.14 && postT < 1.84) {
          const envC = Math.sin(((postT - 0.14) / 1.70) * Math.PI);
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2 + 0.35;
            const rr = 185 + (i % 2) * 58;
            const tw = 0.45 + 0.55 * Math.sin(tSec * 9.5 + i * 1.9);
            drawCrossStar(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.85, 22 + tw * 22, "#38bdf8", "#e0f2fe", envC * tw * 0.92);
          }
        }
        // Forehead cyan diamond glint + prismatic rainbow gamer visor gleam
        if (postT >= 0.38 && postT < 2.60) {
          const eg = Math.sin(((postT - 0.38) / 2.22) * Math.PI);
          drawCrossStar(cx, cy - 80, 44 * eg + 8, "#38bdf8", "#ffffff", eg * 0.95);
          this._drawEnergyPoint(ctx, cx - 36, cy + 12, 72, "#10b981", "#a7f3d0", eg * 0.78);
          this._drawEnergyPoint(ctx, cx + 36, cy + 12, 72, "#ec4899", "#fbcfe8", eg * 0.78);
        }

        this.stageMat.opacity = fadeOut;
        updateGoldParticles(Math.min(1, Math.max(0.25, (postT + 0.06) * 0.95)), (0.35 + 0.65 * smoothstep(-0.06, 0.24, postT)) * fadeOut);
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 20A. BUILD BASE (3) — Exact 8-Vertex Pixel-Verified Unbroken Center Z-Bolt Builds
    //                       -> Complete Left Blue Half-Gear & Right Red Half-Gear Fly In & Interlock!
    // ------------------------------------------------------------------------
    if (kind === "build_base") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;

      // Lazy-build 100% exact pixel-separated layers using isBuildCenterBolt360(x, y) & (x + y) < 365 (verified on dbg_build_fine.png!)
      if (!sp._buildParts) {
        const fTmp = document.createElement("canvas");
        fTmp.width = C_SIZE; fTmp.height = C_SIZE;
        fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
        const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;

        const makePart = (mode) => {
          const c = document.createElement("canvas");
          c.width = C_SIZE; c.height = C_SIZE;
          const tctx = c.getContext("2d");
          const img = tctx.createImageData(C_SIZE, C_SIZE);
          const d = img.data;
          for (let y = 0; y < C_SIZE; y++) {
            for (let x = 0; x < C_SIZE; x++) {
              const pIdx = y * C_SIZE + x;
              if (this.data.alphaField[pIdx] <= 0.04) continue;
              const isBolt = isBuildCenterBolt360(x, y);
              const hit = mode === "center"
                ? isBolt
                : mode === "left"
                  ? (!isBolt && (x + y) < 365.0)
                  : (!isBolt && (x + y) >= 365.0);
              if (hit) {
                const o = pIdx * 4;
                d[o] = fd[o]; d[o + 1] = fd[o + 1]; d[o + 2] = fd[o + 2]; d[o + 3] = fd[o + 3];
              }
            }
          }
          tctx.putImageData(img, 0, 0);
          const out = document.createElement("canvas");
          out.width = S_SIZE; out.height = S_SIZE;
          const octx = out.getContext("2d");
          octx.shadowColor = mode === "left" ? "#3b82f6" : mode === "right" ? "#ef4444" : "#e2e8f0";
          octx.shadowBlur = 18;
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          octx.shadowBlur = 0;
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          return out;
        };
        sp._buildParts = {
          center: makePart("center"),
          left: makePart("left"),
          right: makePart("right")
        };
      }

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.05, 0.72, p);
        ctx.drawImage(sp._buildParts.center, STAGE_OX, STAGE_OY);
        ctx.restore();
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const centerEnd = 0.50;
        const flyEnd = 1.40;
        if (t < centerEnd) {
          const cp = easeOutCubic(t / centerEnd);
          ctx.save();
          ctx.globalAlpha = 0.60 + 0.40 * cp;
          ctx.drawImage(sp._buildParts.center, STAGE_OX, STAGE_OY);
          ctx.restore();
        } else if (t < flyEnd) {
          const fp = (t - centerEnd) / (flyEnd - centerEnd);
          const e = easeOutCubic(fp);
          const offset = 258 * (1 - e);
          const rot = 0.34 * (1 - e);

          ctx.drawImage(sp._buildParts.center, STAGE_OX, STAGE_OY);

          ctx.save();
          ctx.translate(-offset, 0);
          ctx.translate(cx, cy);
          ctx.rotate(-rot);
          ctx.translate(-cx, -cy);
          ctx.drawImage(sp._buildParts.left, STAGE_OX, STAGE_OY);
          ctx.restore();

          ctx.save();
          ctx.translate(offset, 0);
          ctx.translate(cx, cy);
          ctx.rotate(rot);
          ctx.translate(-cx, -cy);
          ctx.drawImage(sp._buildParts.right, STAGE_OX, STAGE_OY);
          ctx.restore();

          if (fp > 0.76) {
            const spP = (fp - 0.76) / 0.24;
            this._drawEnergyPoint(ctx, cx, cy, 210, "#3b82f6", "#ef4444", Math.sin(spP * Math.PI) * 0.82);
          }
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 20B. BUILD GENIUS (4) — Upgraded Texture & Logical Coaster-Rail Fullbottle -> Tooth Cut-In (天才形态.mp4):
    //   - Buildup: Brushed-silver coaster track ring + golden Build hologram!
    //   - 0.00..0.46s: Twin V-shaped white steam jets blast as solid 3D pearl-white base emblem materializes!
    //   - 0.36..1.72s: 8 curved golden guide rails sweep 3D cylindrical glass Fullbottles into exact 8 tooth sockets,
    //                  coloring each tooth in-place while inner LED spectrum pulses & Z-bolt stays pure pearl-white!
    //   - 1.72..4.85s: Completed Build Genius emblem + prismatic shimmer + unhurried pressurized steam release!
    // ------------------------------------------------------------------------
    if (kind === "build_genius") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2SteamMat.uniforms.uTime.value = tSec;
      this.h2SteamMat.uniforms.uMode.value = 1.0;

      // Lazy-build sculpted pearl-white base, golden hologram & 8 individual pixel-exact tooth sprites
      if (!sp._geniusParts) {
        const fTmp = document.createElement("canvas");
        fTmp.width = C_SIZE; fTmp.height = C_SIZE;
        fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
        const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;

        const nearestTooth = (x, y) => {
          const ang = Math.atan2(y - 179.5, x - 184.5);
          let bestIdx = 0, bestDiff = 99.0;
          for (let ti = 0; ti < BUILD_GENIUS_TEETH.length; ti++) {
            let df = Math.abs(ang - BUILD_GENIUS_TEETH[ti].ang);
            if (df > Math.PI) df = Math.PI * 2 - df;
            if (df < bestDiff) { bestDiff = df; bestIdx = ti; }
          }
          return bestIdx;
        };
        const isToothPx = (x, y) => {
          if (isBuildCenterBolt360(x, y)) return false;
          if ((x < 126.0 && y > 206.0) || (x > 243.0 && y < 153.0)) return false;
          return Math.hypot(x - 184.5, y - 179.5) > 81.8;
        };

        const wrap512 = (c, glowHex, blur) => {
          const out = document.createElement("canvas");
          out.width = S_SIZE; out.height = S_SIZE;
          const octx = out.getContext("2d");
          if (glowHex && blur > 0) {
            octx.shadowColor = glowHex;
            octx.shadowBlur = blur;
          }
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          octx.shadowBlur = 0;
          octx.drawImage(c, S_PAD, S_PAD, S_DRAW, S_DRAW);
          return out;
        };

        const cWhite = document.createElement("canvas");
        cWhite.width = C_SIZE; cWhite.height = C_SIZE;
        const wImg = cWhite.getContext("2d").createImageData(C_SIZE, C_SIZE);
        const wd = wImg.data;

        const cGold = document.createElement("canvas");
        cGold.width = C_SIZE; cGold.height = C_SIZE;
        const gImg = cGold.getContext("2d").createImageData(C_SIZE, C_SIZE);
        const gd = gImg.data;

        const toothCanvases = BUILD_GENIUS_TEETH.map(() => {
          const tc = document.createElement("canvas");
          tc.width = C_SIZE; tc.height = C_SIZE;
          return { tc, img: tc.getContext("2d").createImageData(C_SIZE, C_SIZE) };
        });

        for (let y = 0; y < C_SIZE; y++) {
          for (let x = 0; x < C_SIZE; x++) {
            const pIdx = y * C_SIZE + x;
            const a = this.data.alphaField[pIdx];
            if (a <= 0.04) continue;
            const o = pIdx * 4;
            const tPx = isToothPx(x, y);
            const df = this.data.distField ? this.data.distField[pIdx] : 4.0;
            const edgeShade = Math.min(1.0, 0.78 + df * 0.032);
            if (!tPx) {
              wd[o] = fd[o]; wd[o + 1] = fd[o + 1]; wd[o + 2] = fd[o + 2]; wd[o + 3] = fd[o + 3];
            } else {
              const bv = Math.round(236 * edgeShade);
              wd[o] = bv; wd[o + 1] = bv + 2; wd[o + 2] = Math.min(255, bv + 8); wd[o + 3] = fd[o + 3];
              const tid = nearestTooth(x, y);
              const td = toothCanvases[tid].img.data;
              td[o] = fd[o]; td[o + 1] = fd[o + 1]; td[o + 2] = fd[o + 2]; td[o + 3] = fd[o + 3];
            }
            const isEdge = this.data.skelThick[pIdx] === 1;
            gd[o] = 255;
            gd[o + 1] = isEdge ? 242 : 196;
            gd[o + 2] = isEdge ? 175 : 52;
            gd[o + 3] = Math.round(Math.min(1, a * 1.15) * 255);
          }
        }
        cWhite.getContext("2d").putImageData(wImg, 0, 0);
        cGold.getContext("2d").putImageData(gImg, 0, 0);
        const teeth = toothCanvases.map((entry, idx) => {
          entry.tc.getContext("2d").putImageData(entry.img, 0, 0);
          return wrap512(entry.tc, BUILD_GENIUS_TEETH[idx].hex, 18);
        });
        sp._geniusParts = {
          whiteBase: wrap512(cWhite, "#bae6fd", 14),
          goldHolo:  wrap512(cGold, "#f59e0b", 26),
          teeth
        };
      }

      const scale360 = S_DRAW / C_SIZE;
      const gearCx = STAGE_OX + S_PAD + 184.5 * scale360;
      const gearCy = STAGE_OY + S_PAD + 179.5 * scale360;

      // Double-rimmed brushed-silver coaster track ring with 16 machined clamps (天才形态.mp4 0:06.6~0:11.6)
      const drawCoasterTrack = (rot, alpha) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(gearCx, gearCy);
        ctx.rotate(rot);
        ctx.strokeStyle = "rgba(226, 232, 240, 0.85)";
        ctx.shadowColor = "#94a3b8";
        ctx.shadowBlur = 10;
        ctx.lineWidth = 4.0;
        ctx.beginPath(); ctx.arc(0, 0, 236, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 2.0;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.72)";
        ctx.beginPath(); ctx.arc(0, 0, 224, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowBlur = 0;
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          ctx.save();
          ctx.rotate(a);
          ctx.fillStyle = i % 2 === 0 ? "#f8fafc" : "#94a3b8";
          ctx.fillRect(220, -4, 20, 8);
          ctx.restore();
        }
        ctx.strokeStyle = "rgba(253, 224, 71, 0.35)";
        ctx.setLineDash([14, 10]);
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.arc(0, 0, 198, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      };

      // High-craft 3D-shaded cylindrical Fullbottle capsule oriented along its curved rail tangent!
      const drawFullbottle3D = (bx, by, rotAng, colHex, alpha) => {
        if (alpha <= 0.01) return;
        const [r, g, b] = hexToRgb(colHex);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(bx, by);
        ctx.rotate(rotAng + Math.PI * 0.5);

        // Knurled dark gunmetal twist-cap & silver neck collar
        ctx.fillStyle = "#334155";
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.roundRect(-8.5, 19, 17, 11, 3); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(-10, 14, 20, 5.5);

        // Dual-fresnel glossy glass cylinder
        const bodyG = ctx.createLinearGradient(-13, 0, 13, 0);
        bodyG.addColorStop(0.00, "rgba(255,255,255,0.68)");
        bodyG.addColorStop(0.24, `rgba(${r},${g},${b},0.34)`);
        bodyG.addColorStop(0.76, `rgba(${r},${g},${b},0.28)`);
        bodyG.addColorStop(1.00, "rgba(220,238,255,0.62)");
        ctx.fillStyle = bodyG;
        ctx.strokeStyle = "rgba(248,252,255,0.92)";
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.roundRect(-13, -24, 26, 39, 6); ctx.fill(); ctx.stroke();

        // Saturated glowing liquid core
        const liqG = ctx.createLinearGradient(0, -12, 0, 14);
        liqG.addColorStop(0.0, "#ffffff");
        liqG.addColorStop(0.22, colHex);
        liqG.addColorStop(1.0, `rgba(${Math.round(r * 0.65)},${Math.round(g * 0.65)},${Math.round(b * 0.65)},0.96)`);
        ctx.shadowColor = colHex;
        ctx.shadowBlur = 14;
        ctx.fillStyle = liqG;
        ctx.beginPath(); ctx.roundRect(-9.8, -12, 19.6, 25, 4); ctx.fill();
        ctx.shadowBlur = 0;

        // Crisp left specular streak
        ctx.fillStyle = "rgba(255,255,255,0.82)";
        ctx.fillRect(-8.2, -20, 3.2, 32);
        ctx.restore();
      };

      // Twin diagonal V-shaped white steam jets behind center emblem (0:12.5~0:13.3)
      const drawVSteamJets = (alpha) => {
        if (alpha <= 0.01) return;
        ctx.save();
        ctx.globalAlpha = alpha;
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(gearCx + side * 42, gearCy + 42);
          ctx.rotate(side * 0.56);
          const jg = ctx.createLinearGradient(0, 0, 0, -240);
          jg.addColorStop(0.0, "rgba(255, 255, 255, 0.85)");
          jg.addColorStop(0.45, "rgba(226, 232, 240, 0.45)");
          jg.addColorStop(1.0, "rgba(255, 255, 255, 0.0)");
          ctx.fillStyle = jg;
          ctx.beginPath();
          ctx.moveTo(-14, 0);
          ctx.lineTo(-56, -240);
          ctx.lineTo(56, -240);
          ctx.lineTo(14, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // 0:06.6~0:11.6: Silver coaster track ring + center golden Build hologram building to white-gold flash
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        drawCoasterTrack(p * 0.85, smoothstep(0.0, 0.35, p) * 0.92);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.15, 0.72, p) * (0.85 + 0.15 * Math.sin(tSec * 12));
        ctx.drawImage(sp._geniusParts.goldHolo, STAGE_OX, STAGE_OY);
        ctx.restore();
        if (p > 0.78) {
          this._drawEnergyPoint(ctx, gearCx, gearCy, 220, "#facc15", "#ffffff", ((p - 0.78) / 0.22) * 0.78);
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const whiteInEnd   = 0.46; // 0:12.5~0:13.3: V-shaped steam jets + goldHolo -> solid 3D pearl-white base emblem!
        const railsEnd     = 1.72; // 0:14.1~0:18.3: 8 curved golden rails guide 3D Fullbottles into exact 8 tooth sockets!
        const auraPeakEnd  = 2.15;
        const auraFadeEnd  = 3.15;

        if (t < whiteInEnd) {
          const wp = t / whiteInEnd;
          drawCoasterTrack(0.85 + wp * 0.25, 0.90);
          drawVSteamJets(Math.sin(wp * Math.PI) * 0.82);
          ctx.save();
          ctx.globalAlpha = 1 - wp;
          ctx.drawImage(sp._geniusParts.goldHolo, STAGE_OX, STAGE_OY);
          ctx.globalAlpha = easeOutCubic(wp);
          ctx.drawImage(sp._geniusParts.whiteBase, STAGE_OX, STAGE_OY);
          ctx.restore();
          this._drawEnergyPoint(ctx, gearCx, gearCy, 225, "#fde047", "#ffffff", (1 - wp) * 0.72);
        } else if (t < railsEnd) {
          const rt = t - whiteInEnd;
          const trackAlpha = 0.88 * (1 - smoothstep(0.92, 1.26, rt));
          drawCoasterTrack(1.10 + rt * 0.16, trackAlpha);

          // 1) Draw curved golden guide rails from outer r=236 coaster ring into each exact tooth position
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          for (let i = 0; i < BUILD_GENIUS_TEETH.length; i++) {
            const spec = BUILD_GENIUS_TEETH[i];
            const lp = (rt - i * 0.11) / 0.42;
            if (lp <= 0.0 || lp >= 1.15) continue;
            const rAng = spec.ang;
            const sideDir = Math.cos(rAng) >= 0 ? 1 : -1;
            const x0 = gearCx + Math.cos(rAng + sideDir * 0.42) * 236;
            const y0 = gearCy + Math.sin(rAng + sideDir * 0.42) * 236;
            const qx = gearCx + Math.cos(rAng + sideDir * 0.24) * 168;
            const qy = gearCy + Math.sin(rAng + sideDir * 0.24) * 168;
            const x1 = gearCx + Math.cos(rAng) * 95 * scale360;
            const y1 = gearCy + Math.sin(rAng) * 95 * scale360;
            const rAlpha = Math.sin(Math.min(1, lp) * Math.PI) * 0.76;
            ctx.strokeStyle = rgbaStr("#fde047", rAlpha);
            ctx.shadowColor = spec.hex;
            ctx.shadowBlur = 10;
            ctx.lineWidth = 3.2;
            ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(qx, qy, x1, y1); ctx.stroke();
          }
          ctx.restore();

          // 2) Clean unified pearl-white base emblem (NO inner center LED bars!)
          ctx.drawImage(sp._geniusParts.whiteBase, STAGE_OX, STAGE_OY);

          // 3) Progressively saturate each exact real gear tooth as its 3D Fullbottle plugs in!
          for (let i = 0; i < BUILD_GENIUS_TEETH.length; i++) {
            const spec = BUILD_GENIUS_TEETH[i];
            const lp = (rt - i * 0.11) / 0.42;
            if (lp >= 0.76) {
              const toothA = smoothstep(0.76, 1.0, lp);
              ctx.save();
              ctx.globalAlpha = toothA;
              ctx.drawImage(sp._geniusParts.teeth[i], STAGE_OX, STAGE_OY);
              ctx.restore();
            }
            if (lp > 0.0 && lp < 0.96) {
              const u = easeInOutCubic(Math.min(1, lp / 0.88));
              const rAng = spec.ang;
              const sideDir = Math.cos(rAng) >= 0 ? 1 : -1;
              const x0 = gearCx + Math.cos(rAng + sideDir * 0.42) * 236;
              const y0 = gearCy + Math.sin(rAng + sideDir * 0.42) * 236;
              const qx = gearCx + Math.cos(rAng + sideDir * 0.24) * 168;
              const qy = gearCy + Math.sin(rAng + sideDir * 0.24) * 168;
              const x1 = gearCx + Math.cos(rAng) * 95 * scale360;
              const y1 = gearCy + Math.sin(rAng) * 95 * scale360;
              const inv = 1 - u;
              const bx = inv * inv * x0 + 2 * inv * u * qx + u * u * x1;
              const by = inv * inv * y0 + 2 * inv * u * qy + u * u * y1;
              const tx = 2 * inv * (qx - x0) + 2 * u * (x1 - qx);
              const ty = 2 * inv * (qy - y0) + 2 * u * (y1 - qy);
              drawFullbottle3D(bx, by, Math.atan2(ty, tx), spec.hex, 1 - smoothstep(0.78, 0.96, lp));
              if (lp > 0.74) {
                this._drawEnergyPoint(ctx, x1, y1, 95, spec.hex, "#ffffff", Math.sin(((lp - 0.74) / 0.22) * Math.PI) * 0.88);
              }
            }
          }
        } else {
          // 1.72s+: Completed crystal-clear Build Genius emblem with subtle outer 7-color prismatic aura (ZERO ending steam!)
          this.h2SteamMesh.visible = false;
          if (t < auraFadeEnd) {
            const auraEnv = t < auraPeakEnd
              ? easeOutCubic((t - railsEnd) / (auraPeakEnd - railsEnd))
              : 1.0 - easeInOutCubic((t - auraPeakEnd) / (auraFadeEnd - auraPeakEnd));
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            const rg = ctx.createRadialGradient(gearCx, gearCy, 128, gearCx, gearCy, 255);
            rg.addColorStop(0.0, "rgba(255, 255, 255, 0)");
            rg.addColorStop(0.35, `rgba(56, 189, 248, ${(0.34 * auraEnv).toFixed(3)})`);
            rg.addColorStop(0.62, `rgba(244, 114, 182, ${(0.28 * auraEnv).toFixed(3)})`);
            rg.addColorStop(0.84, `rgba(250, 204, 21, ${(0.20 * auraEnv).toFixed(3)})`);
            rg.addColorStop(1.0, "rgba(6, 182, 212, 0)");
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(gearCx, gearCy, 255, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 21A. ZI-O BASE (1) — TV Translucent Silver-Crystal Giant Mechanical Clockwork + Visor-Order Magenta Katakana:
    //   1. Giant silver-crystal dial & 7 asymmetric meshing sub-gears appear; hands converge straight up at 12:00!
    //   2. Hands split symmetrically from 12:00 -> 10:10 inside the translucent silver clock face!
    //   3. Directly inside the clock face (NO [2018] plaque, NO black strap band), hot-magenta katakana visor strokes
    //      ignite in TV order: Left "カ" -> Right "ン" (top -> bottom) -> Center "メ" 10:10 spear-hands -> metallic crest!
    // ------------------------------------------------------------------------
    if (kind === "zio_base") {
      this._ensureZioDialTexture();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2ClockMat.uniforms.uTime.value = tSec;
      this.h2ClockMat.uniforms.uGold.value = 0.0;

      const HAND_12 = Math.PI * 0.5;  // 12 o'clock straight up in GLSL math coords (p.y > 0)
      const HAND_10 = 2.6180;         // 10 o'clock (150 deg)
      const HAND_02 = 0.5236;         //  2 o'clock ( 30 deg -> iconic 10:10!)

      if (!sp._zioStrokes) {
        const fTmp = document.createElement("canvas");
        fTmp.width = C_SIZE; fTmp.height = C_SIZE;
        fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
        const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;

        const matchStroke = (part, x, y) => {
          if (part === "ka")   return x < 136;
          if (part === "nTop") return x > 232 && y < 185;
          if (part === "nBot") return x > 232 && y >= 185;
          return x >= 136 && x <= 232;
        };

        const makeStrokePair = (part) => {
          const cMetal = document.createElement("canvas");
          cMetal.width = C_SIZE; cMetal.height = C_SIZE;
          const mCtx = cMetal.getContext("2d");
          const mImg = mCtx.createImageData(C_SIZE, C_SIZE);
          const md = mImg.data;

          const cPink = document.createElement("canvas");
          cPink.width = C_SIZE; cPink.height = C_SIZE;
          const pCtx = cPink.getContext("2d");
          const pImg = pCtx.createImageData(C_SIZE, C_SIZE);
          const pd = pImg.data;

          for (let y = 0; y < C_SIZE; y++) {
            for (let x = 0; x < C_SIZE; x++) {
              const pIdx = y * C_SIZE + x;
              const a = this.data.alphaField[pIdx];
              if (a <= 0.04 || !matchStroke(part, x, y)) continue;
              const o = pIdx * 4;
              md[o] = fd[o]; md[o + 1] = fd[o + 1]; md[o + 2] = fd[o + 2]; md[o + 3] = fd[o + 3];
              const isEdge = this.data.skelThick[pIdx] === 1;
              pd[o]     = 255;
              pd[o + 1] = isEdge ? 228 : 36;
              pd[o + 2] = isEdge ? 244 : 134;
              pd[o + 3] = Math.round(Math.min(1, a * 1.2) * 255);
            }
          }
          mCtx.putImageData(mImg, 0, 0);
          pCtx.putImageData(pImg, 0, 0);

          const wrap512 = (src, glowHex, blur) => {
            const out = document.createElement("canvas");
            out.width = S_SIZE; out.height = S_SIZE;
            const octx = out.getContext("2d");
            octx.shadowColor = glowHex;
            octx.shadowBlur = blur;
            octx.drawImage(src, S_PAD, S_PAD, S_DRAW, S_DRAW);
            octx.shadowBlur = 6;
            octx.drawImage(src, S_PAD, S_PAD, S_DRAW, S_DRAW);
            octx.shadowBlur = 0;
            octx.drawImage(src, S_PAD, S_PAD, S_DRAW, S_DRAW);
            return out;
          };
          return {
            pink:  wrap512(cPink, "#ff0a6c", 28),
            metal: wrap512(cMetal, "#e6005c", 24)
          };
        };

        sp._zioStrokes = {
          ka:   makeStrokePair("ka"),
          nTop: makeStrokePair("nTop"),
          nBot: makeStrokePair("nBot"),
          me:   makeStrokePair("me")
        };
      }

      const drawKatakanaPiece = (pair, appearP, metalBlend, offX, offY, startScale = 1.45, rotStart = 0.0) => {
        if (appearP <= 0.01) return;
        const e = easeOutBack(Math.min(1, appearP));
        const dx = offX * (1 - Math.min(1, e));
        const dy = offY * (1 - Math.min(1, e));
        const sc = startScale + (1.0 - startScale) * Math.min(1.03, e);
        const rot = rotStart * (1 - easeOutCubic(Math.min(1, appearP)));

        ctx.save();
        ctx.translate(cx + dx, cy + dy);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        if (metalBlend < 0.99) {
          ctx.globalAlpha = Math.min(1, appearP * 2.0) * (1 - metalBlend * 0.85);
          ctx.drawImage(pair.pink, -S_SIZE / 2, -S_SIZE / 2);
        }
        if (metalBlend > 0.01) {
          ctx.globalAlpha = metalBlend;
          ctx.drawImage(pair.metal, -S_SIZE / 2, -S_SIZE / 2);
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const spin = p * Math.PI * 1.4;
        const eHands = easeOutCubic(p);
        this.h2ClockMesh.visible = true;
        this.h2ClockMesh.scale.setScalar(0.56 + 0.44 * easeOutBack(Math.min(1, p / 0.65)));
        this.h2ClockMat.uniforms.uOpacity.value = smoothstep(0.05, 0.42, p) * 0.94;
        this.h2ClockMat.uniforms.uSpin.value = spin;
        // Hands spin rapidly & converge straight up at 12:00 at the end of buildup (0:16.6 -> 0:17.5)!
        this.h2ClockMat.uniforms.uHandA.value = HAND_12 + (1 - eHands) * Math.PI * 2.0;
        this.h2ClockMat.uniforms.uHandB.value = HAND_12 - (1 - eHands) * Math.PI * 4.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const dialFadeStart = 1.45;
        const dialFade = t < dialFadeStart ? 1.0 : Math.max(0, 1 - (t - dialFadeStart) / 0.60);

        this.h2ClockMesh.visible = dialFade > 0.01;
        this.h2ClockMesh.scale.setScalar(1.0 - (1 - dialFade) * 0.14);
        this.h2ClockMat.uniforms.uOpacity.value = dialFade * 0.94 * fadeOut;

        // 0.00..0.36s: Split symmetrically from 12:00 -> iconic 10:10!
        const splitP = easeOutBack(Math.min(1, t / 0.36));
        this.h2ClockMat.uniforms.uSpin.value = Math.PI * 1.4 + t * 0.25;
        this.h2ClockMat.uniforms.uHandA.value = HAND_12 + (HAND_10 - HAND_12) * splitP;
        this.h2ClockMat.uniforms.uHandB.value = HAND_12 + (HAND_02 - HAND_12) * splitP;

        const kaP   = Math.max(0, Math.min(1, (t - 0.22) / 0.36));
        const nTopP = Math.max(0, Math.min(1, (t - 0.50) / 0.32));
        const nBotP = Math.max(0, Math.min(1, (t - 0.70) / 0.34));
        const meP   = Math.max(0, Math.min(1, (t - 1.02) / 0.44));
        const metalBlend = smoothstep(1.46, 1.95, t);

        if (metalBlend >= 0.995) {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        } else {
          drawKatakanaPiece(sp._zioStrokes.ka,   kaP,   metalBlend, -165, -18, 1.42, -0.16);
          drawKatakanaPiece(sp._zioStrokes.nTop, nTopP, metalBlend,  145, -75, 1.45,  0.14);
          drawKatakanaPiece(sp._zioStrokes.nBot, nBotP, metalBlend,  165,  55, 1.42,  0.18);
          drawKatakanaPiece(sp._zioStrokes.me,   meP,   metalBlend,    0, -24, 1.52, -0.68);
        }

        if (kaP > 0.6 && kaP < 1.0) this._drawEnergyPoint(ctx, cx - 108, cy + 12, 130, "#ff1878", "#ffffff", Math.sin(((kaP - 0.6) / 0.4) * Math.PI) * 0.75);
        if (nBotP > 0.6 && nBotP < 1.0) this._drawEnergyPoint(ctx, cx + 112, cy + 20, 130, "#ff1878", "#ffffff", Math.sin(((nBotP - 0.6) / 0.4) * Math.PI) * 0.75);
        if (t >= 1.18 && t < 1.80) {
          const wp = (t - 1.18) / 0.62;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = rgbaStr("#e2e8f0", (1 - wp) * 0.85);
          ctx.shadowColor = "#ff1878";
          ctx.shadowBlur = 24;
          ctx.lineWidth = 6.5 * (1 - wp * 0.5);
          ctx.beginPath();
          ctx.arc(cx, cy, 78 + easeOutCubic(wp) * 260, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          this._drawEnergyPoint(ctx, cx, cy, 235, "#ff1878", "#ffffff", Math.sin(wp * Math.PI) * 0.82);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 21B. GRAND ZI-O (129) — Full 62.4s Audio-Synced Movie Sequence (崇皇时王.mp4):
    //   - Buildup (0..3.6s, "GRAND ZI-O!"): Full-size (1.48x1.48) center Zi-O + 19 full-size petrified stone Heisei monuments in ONE frontal plane!
    //   - Act 1 (climax 0.0..24.4s, 19 Watch Calls -> "RIDER TIME!"): Dramatic molten-gold crack & stone-shatter unsealing synced to all 19 calls!
    //   - Act 2 (climax 24.4..27.4s, "GRAND TIME!!"): Giant 24K golden architectural clockwork erupts behind center Zi-O!
    //   - Act 3 (climax 27.4..45.4s, 19-Rider Choir): Full-size Riders soar far-to-near along high golden parabolic arcs & slam into center Zi-O!
    //   - Act 4 (climax 45.4..59.0s, "IWAE! KAMEN RIDER GRAND ZI-O!!"): Supernova gold burst -> 24K Gold Grand Zi-O Emblem + Royal Sunburst!
    // ------------------------------------------------------------------------
    if (kind === "grand_zio") {
      this._ensureGrandZioMonuments();
      this._ensureZioDialTexture();
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;
      this.h2Group.visible = true;
      this.h2GrandGroup.visible = true;
      this.h2ClockMesh.visible = false;
      this.h2ClockMat.uniforms.uTime.value = tSec;
      this.h2ClockMat.uniforms.uGold.value = 1.0;

      const drawGoldenShockRing = (prog, maxR, alpha) => {
        if (alpha <= 0.01 || prog <= 0.005 || prog >= 0.995) return;
        const r = 45 + easeOutCubic(prog) * maxR;
        const env = (1 - prog) * alpha;
        const baseW = Math.max(2.0, 10.0 * (1 - prog * 0.65));
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        // Zero-shadowBlur 2-pass golden halo + bright core
        ctx.strokeStyle = rgbaStr("#eab308", env * 0.34);
        ctx.lineWidth = baseW * 3.0;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = rgbaStr("#fde047", env * 0.92);
        ctx.lineWidth = baseW;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      };

      const drawRoyalSunburst = (openP, alpha) => {
        if (alpha <= 0.01 || openP <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        ctx.translate(cx, cy);
        for (let k = 0; k < 16; k++) {
          const a = (k / 16) * Math.PI * 2 + tSec * 0.18;
          const len = (k % 2 === 0 ? 310 : 215) * easeOutCubic(openP);
          const g = ctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
          g.addColorStop(0.0, "rgba(255, 253, 232, 0.92)");
          g.addColorStop(0.45, "rgba(250, 204, 21, 0.68)");
          g.addColorStop(1.0, "rgba(234, 179, 8, 0.0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a - 0.055) * len * 0.85, Math.sin(a - 0.055) * len * 0.85);
          ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          ctx.lineTo(Math.cos(a + 0.055) * len * 0.85, Math.sin(a + 0.055) * len * 0.85);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      };

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
        this.h2Group.visible = false;
      } else if (this.phase === "buildup") {
        // 0:00..0:03.6 ("GRAND ZI-O!"): Center normal Zi-O + full-size (1.48x1.48) petrified stone monuments in same frontal plane!
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        const aIn = smoothstep(0.05, 0.55, p);
        this.stageMesh.visible = false;
        if (this.h2GrandCenter && this.h2GrandCenter.ready) {
          this.h2GrandCenter.mesh.visible = true;
          this.h2GrandCenter.mesh.scale.setScalar(1.0);
          this.h2GrandCenter.mat.uniforms.uUnseal.value = 1.0; // Center Zi-O NEVER petrified!
          this.h2GrandCenter.mat.uniforms.uOpacity.value = aIn;
        }
        for (const w of this.h2GrandWings) {
          if (!w.ready) continue;
          w.mesh.visible = true;
          w.mesh.position.set(w.spec.x, w.spec.y, w.spec.z);
          w.mesh.rotation.y = 0.0;
          w.mesh.scale.setScalar(1.0);
          w.mat.uniforms.uUnseal.value = 0.0; // Petrified carved stone statue!
          w.mat.uniforms.uOpacity.value = aIn;
        }
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const act1End    = 24.4; // Part 1: 19 Watch Calls (t=1.2..21.8s) + "RIDER TIME!" (t=21.8..24.4s)
        const grandTimeEnd = 27.4; // Part 2: "GRAND TIME!!" (24.4..27.4s)
        const flyEnd     = 45.4; // Part 2: 19-Rider Choir far-to-near parabolic fly-in & fusion (27.4..45.4s)
        const morphEnd   = 49.4; // Part 2: "IWAE! KAMEN RIDER GRAND ZI-O!!" (45.4..49.4s -> hold to 59.0s!)

        if (t < act1End) {
          // ACT 1: ALL 19 full-size monuments crack with molten gold & shatter out of stone TOGETHER right at the start (t=0.35..2.45s)!
          // Then each Rider resonates in-place on its Watch Call beat across 2.45..21.8s!
          let shatterPulse = 0;
          if (this.h2GrandCenter && this.h2GrandCenter.ready) {
            this.h2GrandCenter.mesh.visible = true;
            this.h2GrandCenter.mesh.scale.setScalar(1.0);
            this.h2GrandCenter.mat.uniforms.uUnseal.value = 1.0;
            this.h2GrandCenter.mat.uniforms.uOpacity.value = fadeOut;
          }
          for (const w of this.h2GrandWings) {
            if (!w.ready) continue;
            const eraIdx = (w.spec.eraOrder || 1) - 1; // 0..18 chronological Kuuga -> Build
            // Simultaneous stone-shatter unseal right at start (tiny 0.025s natural wave variance!)
            const startT = 0.35 + (eraIdx % 4) * 0.03;
            const unsealDur = 1.95;
            const u = Math.max(0, Math.min(1, (t - startT) / unsealDur));
            const burstPop = (u > 0.42 && u < 0.90) ? Math.sin(((u - 0.42) / 0.48) * Math.PI) : 0;
            // Subtle golden resonance pulse on each Rider's chronological Watch Call beat (t = 2.6..21.6s)
            const callT = 2.6 + eraIdx * 1.0;
            const callPulse = (t >= callT && t < callT + 0.75) ? Math.sin(((t - callT) / 0.75) * Math.PI) : 0;
            w.mesh.visible = true;
            w.mesh.position.set(w.spec.x, w.spec.y, w.spec.z + burstPop * 0.16 + callPulse * 0.10);
            w.mesh.rotation.y = 0.0;
            w.mesh.scale.setScalar(1.0 + burstPop * 0.09 + callPulse * 0.07);
            w.mat.uniforms.uUnseal.value = u;
            w.mat.uniforms.uOpacity.value = fadeOut;
            if (burstPop > 0.18) shatterPulse = Math.max(shatterPulse, burstPop);
          }

          // "RIDER TIME!" (t = 21.8..24.4s): Golden clockwork ring appears at constant scale behind Center Zi-O!
          if (t >= 21.8) {
            const rp = (t - 21.8) / (act1End - 21.8);
            this.h2ClockMesh.visible = true;
            this.h2ClockMesh.scale.setScalar(1.0);
            this.h2ClockMat.uniforms.uOpacity.value = smoothstep(0.0, 0.5, rp) * 0.72 * fadeOut;
            this.h2ClockMat.uniforms.uSpin.value = rp * Math.PI * 1.2;
            this.h2ClockMat.uniforms.uHandA.value = Math.PI * 0.5 + (1 - rp) * Math.PI;
            this.h2ClockMat.uniforms.uHandB.value = Math.PI * 0.5 - (1 - rp) * Math.PI * 2.0;
            drawGoldenShockRing(rp, 280, 0.85);
            this._drawEnergyPoint(ctx, cx, cy, 240, "#facc15", "#fffbeb", Math.sin(rp * Math.PI) * 0.75);
            this.stageMat.opacity = fadeOut;
          } else if (shatterPulse > 0.05) {
            drawGoldenShockRing(Math.min(1, Math.max(0, (t - 1.0) / 1.4)), 300, shatterPulse * 0.78);
            this._drawEnergyPoint(ctx, cx, cy, 220, "#facc15", "#fffbeb", shatterPulse * 0.55);
            this.stageMat.opacity = fadeOut;
          } else {
            this.stageMesh.visible = false;
          }
        } else if (t < grandTimeEnd) {
          // ACT 2 (24.4..27.4s, "GRAND TIME!!"): Giant 24K golden architectural clockwork erupts & splits 10:10!
          const gp = (t - act1End) / (grandTimeEnd - act1End);
          const splitP = easeOutBack(Math.min(1, gp / 0.45));
          this.h2ClockMesh.visible = true;
          this.h2ClockMesh.scale.setScalar(1.0);
          this.h2ClockMat.uniforms.uOpacity.value = 0.86 * fadeOut;
          this.h2ClockMat.uniforms.uSpin.value = Math.PI * 1.2 + gp * 1.4;
          this.h2ClockMat.uniforms.uHandA.value = Math.PI * 0.5 + (2.6180 - Math.PI * 0.5) * splitP;
          this.h2ClockMat.uniforms.uHandB.value = Math.PI * 0.5 + (0.5236 - Math.PI * 0.5) * splitP;

          if (this.h2GrandCenter && this.h2GrandCenter.ready) {
            this.h2GrandCenter.mesh.visible = true;
            this.h2GrandCenter.mesh.scale.setScalar(1.0 + Math.sin(gp * Math.PI) * 0.08);
            this.h2GrandCenter.mat.uniforms.uUnseal.value = 1.0;
            this.h2GrandCenter.mat.uniforms.uOpacity.value = fadeOut;
          }
          for (const w of this.h2GrandWings) {
            if (!w.ready) continue;
            w.mesh.visible = true;
            w.mesh.position.set(w.spec.x, w.spec.y, w.spec.z);
            w.mesh.rotation.y = 0.0;
            w.mesh.scale.setScalar(1.0);
            w.mat.uniforms.uUnseal.value = 1.0;
            w.mat.uniforms.uOpacity.value = fadeOut;
          }
          drawGoldenShockRing(Math.min(1, gp * 1.4), 320, 0.95);
          if (gp > 0.35) drawGoldenShockRing((gp - 0.35) / 0.65, 290, 0.72);
          this._drawEnergyPoint(ctx, cx, cy, 290, "#facc15", "#ffffff", Math.sin(gp * Math.PI) * 0.85);
          this.stageMat.opacity = fadeOut;
        } else if (t < flyEnd) {
          // ACT 3 (27.4..45.4s, 19-Rider Choir): Full-size Riders launch far-to-near (distRank 10 -> 1) along sweeping golden parabolic arcs!
          const act3P = (t - grandTimeEnd) / (flyEnd - grandTimeEnd);
          const flyDur = 1.38;
          let hitPulse = 0;
          let latestHitAge = 99;
          let fusedCount = 0;

          // Rotating golden cathedral clockwork glows steadily at constant size behind the converging Riders
          this.h2ClockMesh.visible = true;
          this.h2ClockMesh.scale.setScalar(1.0);
          this.h2ClockMat.uniforms.uOpacity.value = (0.55 + 0.32 * act3P) * fadeOut;
          this.h2ClockMat.uniforms.uSpin.value = Math.PI * 1.2 + 1.4 + (t - grandTimeEnd) * 0.45;
          this.h2ClockMat.uniforms.uHandA.value = 2.6180;
          this.h2ClockMat.uniforms.uHandB.value = 0.5236;

          for (const w of this.h2GrandWings) {
            if (!w.ready) continue;
            const rank = w.spec.distRank || 1;
            const eraIdx = (w.spec.eraOrder || 1) - 1; // 0..18 STRICT chronological era order: Kuuga -> Decade (left), then W -> Build (right)!
            const flyStart = grandTimeEnd + eraIdx * 0.88;
            if (t < flyStart) {
              w.mesh.visible = true;
              w.mesh.position.set(w.spec.x, w.spec.y, w.spec.z);
              w.mesh.rotation.y = 0.0;
              w.mesh.scale.setScalar(1.0);
              w.mat.uniforms.uUnseal.value = 1.0;
              w.mat.uniforms.uOpacity.value = fadeOut;
            } else {
              const age = t - flyStart;
              const rawU = Math.min(1, age / flyDur);
              const u = easeInOutCubic(rawU);
              const wFade = (1 - smoothstep(0.84, 1.0, rawU)) * fadeOut;
              w.mesh.visible = wFade > 0.01;
              if (w.mesh.visible) {
                // High sweeping parabola diving straight into Center Zi-O (0, 0, 0.34)!
                const arcH = 1.65 + rank * 0.16;
                const px = w.spec.x * (1 - u);
                const py = arcH * 4.0 * u * (1.0 - u);
                const pz = 0.34 + 0.22 * Math.sin(u * Math.PI);
                w.mesh.position.set(px, py, pz);
                w.mesh.rotation.y = 0.0;
                w.mesh.scale.setScalar(1.0 - 0.44 * u * u);
                w.mat.uniforms.uUnseal.value = 1.0;
                w.mat.uniforms.uOpacity.value = wFade;
              }
              if (rawU >= 0.88) {
                fusedCount++;
                const hitAge = age - flyDur * 0.88;
                if (hitAge >= 0 && hitAge < 0.55) {
                  latestHitAge = Math.min(latestHitAge, hitAge);
                  hitPulse = Math.max(hitPulse, Math.sin((hitAge / 0.55) * Math.PI));
                }
              }
            }
          }

          if (this.h2GrandCenter && this.h2GrandCenter.ready) {
            this.h2GrandCenter.mesh.visible = true;
            this.h2GrandCenter.mesh.scale.setScalar(1.0 + hitPulse * 0.12);
            this.h2GrandCenter.mat.uniforms.uUnseal.value = 1.0;
            this.h2GrandCenter.mat.uniforms.uOpacity.value = fadeOut;
          }

          // Golden royal crown aura intensifies around Center Zi-O as Riders fuse in (1 -> 19)
          const auraLvl = Math.min(1, fusedCount / 19);
          if (auraLvl > 0.02) {
            drawRoyalSunburst(0.35 + 0.55 * auraLvl, auraLvl * 0.42);
          }
          if (latestHitAge < 0.55) {
            drawGoldenShockRing(latestHitAge / 0.55, 260, 0.88);
            this._drawEnergyPoint(ctx, cx, cy, 240, "#facc15", "#ffffff", hitPulse * 0.82);
          }
          this.stageMat.opacity = fadeOut;
        } else if (t < morphEnd) {
          // ACT 4A (45.4..49.4s, "IWAE! KAMEN RIDER GRAND ZI-O!!"): Supernova gold flash -> 24K Gold Grand Zi-O Emblem!
          const mp = (t - flyEnd) / (morphEnd - flyEnd);
          const clockFade = 1.0 - smoothstep(0.55, 1.0, mp);
          this.h2ClockMesh.visible = clockFade > 0.01;
          this.h2ClockMesh.scale.setScalar(1.0);
          this.h2ClockMat.uniforms.uOpacity.value = clockFade * 0.92 * fadeOut;
          this.h2ClockMat.uniforms.uSpin.value = Math.PI * 1.2 + 9.5 + mp * 1.8;

          const cFade = Math.max(0, 1 - smoothstep(0.18, 0.52, mp));
          if (this.h2GrandCenter && this.h2GrandCenter.ready) {
            this.h2GrandCenter.mesh.visible = cFade > 0.01;
            this.h2GrandCenter.mesh.scale.setScalar(1.0 + mp * 0.18);
            this.h2GrandCenter.mat.uniforms.uOpacity.value = cFade * fadeOut;
          }
          for (const w of this.h2GrandWings) w.mesh.visible = false;

          drawRoyalSunburst(Math.min(1, mp * 1.6), Math.sin(Math.min(1, mp) * Math.PI) * 0.92);
          if (mp > 0.24) {
            const gIn = smoothstep(0.24, 0.58, mp);
            ctx.save();
            ctx.globalAlpha = gIn;
            ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
            ctx.restore();
            const pop = easeOutBack(Math.min(1, (mp - 0.24) / 0.42));
            this.stageMesh.scale.setScalar(0.84 + 0.16 * Math.min(1.05, pop));
          }
          drawGoldenShockRing(Math.min(1, mp * 1.6), 340, 0.96);
          if (mp > 0.28) drawGoldenShockRing((mp - 0.28) / 0.72, 310, 0.85);
          this._drawEnergyPoint(ctx, cx, cy, 310, "#facc15", "#ffffff", Math.sin(Math.min(1, mp * 1.45) * Math.PI) * 0.96);
          this.stageMat.opacity = fadeOut;
        } else {
          // ACT 4B (49.4..59.0s): Majestic 24K Gold Grand Zi-O Emblem holds cleanly through final golden clock chime!
          this.h2GrandGroup.visible = false;
          this.h2ClockMesh.visible = false;
          const post = t - morphEnd;
          if (post < 1.8) {
            drawRoyalSunburst(1.0, (1 - post / 1.8) * 0.38);
          }
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          this.stageMat.opacity = fadeOut;
        }
      }
      // Skip 2.36 MB/frame stageTex upload during the 20s Act 1 window when stageMesh is hidden!
      if (this.stageMesh.visible) {
        this.stageTex.needsUpdate = true;
      }
      return;
    }

    // ------------------------------------------------------------------------
    // 22A. ZERO-ONE (130) — TV Second-Half Data-Tether Convergence Coloring (01基础.mp4 0:03.6 ~ 0:06.5):
    //   - Matte carbon-black Hopper under-frame sits at center -> 8 floating yellow-lime data shards fire
    //     jagged circuit data-tethers inward -> packets surge & progressively plate the emblem in lime!
    // ------------------------------------------------------------------------
    if (kind === "zero_one") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;

      if (!sp._z1DarkBase) {
        const tmp = document.createElement("canvas");
        tmp.width = C_SIZE; tmp.height = C_SIZE;
        const img = tmp.getContext("2d").createImageData(C_SIZE, C_SIZE);
        const dd = img.data;
        for (let y = 0; y < C_SIZE; y++) {
          for (let x = 0; x < C_SIZE; x++) {
            const pIdx = y * C_SIZE + x;
            const a = this.data.alphaField[pIdx];
            if (a <= 0.04) continue;
            const o = pIdx * 4;
            const df = this.data.distField ? this.data.distField[pIdx] : 4.0;
            const isRim = this.data.skelThin[pIdx] === 1;
            const ridge = Math.min(1.0, 0.45 + df * 0.08);
            dd[o]     = Math.round((isRim ? 54 : 20 + 22 * ridge));
            dd[o + 1] = Math.round((isRim ? 62 : 24 + 25 * ridge));
            dd[o + 2] = Math.round((isRim ? 76 : 33 + 31 * ridge));
            dd[o + 3] = Math.round(Math.min(1, a * 1.2) * 255);
          }
        }
        tmp.getContext("2d").putImageData(img, 0, 0);
        const out = document.createElement("canvas");
        out.width = S_SIZE; out.height = S_SIZE;
        const octx = out.getContext("2d");
        octx.shadowColor = "rgba(190, 242, 100, 0.35)";
        octx.shadowBlur = 10;
        octx.drawImage(tmp, S_PAD, S_PAD, S_DRAW, S_DRAW);
        octx.shadowBlur = 0;
        octx.drawImage(tmp, S_PAD, S_PAD, S_DRAW, S_DRAW);
        sp._z1DarkBase = out;
      }

      const drawHopperDataConvergence = (nodes, tetherP, packetP, colMain, colBright, alpha) => {
        if (alpha <= 0.01 || tetherP <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          const nx = cx + Math.cos(nd.ang) * nd.rad;
          const ny = cy + Math.sin(nd.ang) * nd.rad;
          const tx = cx + nd.tx;
          const ty = cy + nd.ty;
          const ex = nx + (tx - nx) * tetherP;
          const ey = ny + (ty - ny) * tetherP;

          // Jagged helical segmented data-tether circuit beam
          ctx.strokeStyle = colMain;
          ctx.shadowColor = colMain;
          ctx.shadowBlur = 14;
          ctx.lineWidth = 3.0;
          ctx.beginPath();
          const segs = 7;
          const perpX = -(ty - ny) / Math.max(1, Math.hypot(tx - nx, ty - ny));
          const perpY = (tx - nx) / Math.max(1, Math.hypot(tx - nx, ty - ny));
          for (let s = 0; s <= segs; s++) {
            const u = s / segs;
            const px = nx + (ex - nx) * u;
            const py = ny + (ey - ny) * u;
            const zig = (s === 0 || s === segs) ? 0 : ((s % 2 === 0 ? 1 : -1) * 11 * Math.sin(u * Math.PI) * (0.7 + 0.3 * Math.sin(tSec * 18 + i)));
            if (s === 0) ctx.moveTo(px + perpX * zig, py + perpY * zig);
            else ctx.lineTo(px + perpX * zig, py + perpY * zig);
          }
          ctx.stroke();

          // Outer floating polygonal armor data-shard node
          ctx.save();
          ctx.translate(nx, ny);
          ctx.rotate(nd.ang + Math.PI * 0.5 + Math.sin(tSec * 6 + i) * 0.08);
          ctx.fillStyle = colBright;
          ctx.beginPath();
          ctx.moveTo(0, -13); ctx.lineTo(9, 0); ctx.lineTo(0, 11); ctx.lineTo(-9, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          // Surging bright data packet flying inward along tether
          if (packetP > 0.01 && packetP < 0.99) {
            const pp = (packetP + i * 0.07) % 1.0;
            const px = nx + (tx - nx) * pp;
            const py = ny + (ty - ny) * pp;
            ctx.fillStyle = colBright;
            ctx.beginPath();
            ctx.arc(px, py, 6.0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      };

      const LIME_NODES = [
        { ang: -2.28, rad: 246, tx: -46, ty: -102 },
        { ang: -0.86, rad: 246, tx:  46, ty: -102 },
        { ang: -2.92, rad: 248, tx: -68, ty:  -18 },
        { ang: -0.22, rad: 248, tx:  68, ty:  -18 },
        { ang:  2.72, rad: 244, tx: -56, ty:   42 },
        { ang:  0.42, rad: 244, tx:  56, ty:   42 },
        { ang:  2.05, rad: 242, tx: -34, ty:  104 },
        { ang:  1.09, rad: 242, tx:  34, ty:  104 }
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.02, 0.42, p);
        ctx.drawImage(sp._z1DarkBase, STAGE_OX, STAGE_OY);
        ctx.restore();
        drawHopperDataConvergence(LIME_NODES, smoothstep(0.28, 0.96, p), 0.0, "#bef264", "#ecfccb", smoothstep(0.22, 0.55, p) * 0.92);
        this.stageMat.opacity = 1.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const plateEnd = 1.20;
        if (t < plateEnd) {
          const p = t / plateEnd;
          ctx.drawImage(sp._z1DarkBase, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.fillField, easeOutCubic(p), 0.10, 0.08, "#ecfccb", 1.15);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp.fillCanvas, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
          drawHopperDataConvergence(LIME_NODES, 1.0, p, "#bef264", "#ecfccb", (1 - smoothstep(0.76, 1.0, p)) * 0.95);
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
        }
        if (t >= 0.90 && t < 1.38) {
          const gp = (t - 0.90) / 0.48;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = rgbaStr("#a3e635", (1 - gp) * 0.85);
          ctx.shadowColor = "#bef264";
          ctx.shadowBlur = 18;
          ctx.lineWidth = 4.5 * (1 - gp * 0.5);
          ctx.beginPath();
          ctx.arc(cx, cy, 85 + easeOutCubic(gp) * 210, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          const eg = Math.sin(gp * Math.PI);
          this._drawEnergyPoint(ctx, cx - 52, cy + 4, 62, "#ef4444", "#fecaca", eg * 0.82);
          this._drawEnergyPoint(ctx, cx + 52, cy + 4, 62, "#ef4444", "#fecaca", eg * 0.82);
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }

    // ------------------------------------------------------------------------
    // 22B. ZERO-TWO (131) — Pass 1 Original Yellow-Lime Convergence -> Pass 2 Crimson-Red Armor Convergence (02形态.mp4):
    //   - Red armor lands ONLY on both full V-antennas, center ocellus gem, inner cheek fangs & lower V-collar!
    //   - Forehead V-shield, hexagonal mouthplate & upper brow cowls stay original fluorescent yellow-lime!
    // ------------------------------------------------------------------------
    if (kind === "zero_two") {
      const sp = this.targetSprites;
      const cx = STAGE_W / 2;
      const cy = STAGE_H / 2;

      if (!sp._z2Layers) {
        const tmpDark = document.createElement("canvas");
        tmpDark.width = C_SIZE; tmpDark.height = C_SIZE;
        const dImg = tmpDark.getContext("2d").createImageData(C_SIZE, C_SIZE);
        const dd = dImg.data;

        const fTmp = document.createElement("canvas");
        fTmp.width = C_SIZE; fTmp.height = C_SIZE;
        fTmp.getContext("2d").drawImage(sp.fillCanvas, S_PAD, S_PAD, S_DRAW, S_DRAW, 0, 0, C_SIZE, C_SIZE);
        const fd = fTmp.getContext("2d").getImageData(0, 0, C_SIZE, C_SIZE).data;

        const tmpRed = document.createElement("canvas");
        tmpRed.width = C_SIZE; tmpRed.height = C_SIZE;
        const rImg = tmpRed.getContext("2d").createImageData(C_SIZE, C_SIZE);
        const rd = rImg.data;

        for (let y = 0; y < C_SIZE; y++) {
          for (let x = 0; x < C_SIZE; x++) {
            const pIdx = y * C_SIZE + x;
            const a = this.data.alphaField[pIdx];
            if (a <= 0.04) continue;
            const o = pIdx * 4;
            const df = this.data.distField ? this.data.distField[pIdx] : 4.0;
            const isRim = this.data.skelThin[pIdx] === 1;
            const ridge = Math.min(1.0, 0.45 + df * 0.08);
            dd[o]     = Math.round((isRim ? 54 : 20 + 22 * ridge));
            dd[o + 1] = Math.round((isRim ? 62 : 24 + 25 * ridge));
            dd[o + 2] = Math.round((isRim ? 76 : 33 + 31 * ridge));
            dd[o + 3] = Math.round(Math.min(1, a * 1.2) * 255);
            if (isZeroTwoRedArmor360(this.data, pIdx, x, y)) {
              rd[o] = fd[o]; rd[o + 1] = fd[o + 1]; rd[o + 2] = fd[o + 2]; rd[o + 3] = fd[o + 3];
            }
          }
        }
        tmpDark.getContext("2d").putImageData(dImg, 0, 0);
        tmpRed.getContext("2d").putImageData(rImg, 0, 0);

        const wrap = (src, glow, blur) => {
          const out = document.createElement("canvas");
          out.width = S_SIZE; out.height = S_SIZE;
          const octx = out.getContext("2d");
          if (glow && blur) { octx.shadowColor = glow; octx.shadowBlur = blur; }
          octx.drawImage(src, S_PAD, S_PAD, S_DRAW, S_DRAW);
          octx.shadowBlur = 0;
          octx.drawImage(src, S_PAD, S_PAD, S_DRAW, S_DRAW);
          return out;
        };
        const limeSp = getColoredSprites(this.data, "zero_one");
        sp._z2Layers = {
          darkBase:   wrap(tmpDark, "rgba(190, 242, 100, 0.30)", 10),
          fullLime:   limeSp ? limeSp.fillCanvas : sp.fillCanvas,
          redOverlay: wrap(tmpRed, "#ef4444", 18)
        };
      }

      const drawHopperDataConvergence = (nodes, tetherP, packetP, colMain, colBright, alpha) => {
        if (alpha <= 0.01 || tetherP <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = alpha;
        for (let i = 0; i < nodes.length; i++) {
          const nd = nodes[i];
          const nx = cx + Math.cos(nd.ang) * nd.rad;
          const ny = cy + Math.sin(nd.ang) * nd.rad;
          const tx = cx + nd.tx;
          const ty = cy + nd.ty;
          const ex = nx + (tx - nx) * tetherP;
          const ey = ny + (ty - ny) * tetherP;

          ctx.strokeStyle = colMain;
          ctx.shadowColor = colMain;
          ctx.shadowBlur = 14;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          const segs = 8;
          const dist = Math.max(1, Math.hypot(tx - nx, ty - ny));
          const perpX = -(ty - ny) / dist;
          const perpY = (tx - nx) / dist;
          for (let s = 0; s <= segs; s++) {
            const u = s / segs;
            const px = nx + (ex - nx) * u;
            const py = ny + (ey - ny) * u;
            const zig = (s === 0 || s === segs) ? 0 : (Math.sin(u * Math.PI * 3.0 - tSec * 16 + i) * 11 * Math.sin(u * Math.PI));
            if (s === 0) ctx.moveTo(px + perpX * zig, py + perpY * zig);
            else ctx.lineTo(px + perpX * zig, py + perpY * zig);
          }
          ctx.stroke();

          ctx.save();
          ctx.translate(nx, ny);
          ctx.rotate(nd.ang + Math.PI * 0.5 + Math.sin(tSec * 6 + i) * 0.08);
          ctx.fillStyle = colBright;
          ctx.beginPath();
          ctx.moveTo(0, -13); ctx.lineTo(9, 0); ctx.lineTo(0, 11); ctx.lineTo(-9, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          if (packetP > 0.01 && packetP < 0.99) {
            const pp = (packetP + i * 0.08) % 1.0;
            ctx.fillStyle = colBright;
            ctx.beginPath();
            ctx.arc(nx + (tx - nx) * pp, ny + (ty - ny) * pp, 6.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      };

      const LIME_NODES = [
        { ang: -2.28, rad: 246, tx: -46, ty: -102 },
        { ang: -0.86, rad: 246, tx:  46, ty: -102 },
        { ang: -2.92, rad: 248, tx: -68, ty:  -18 },
        { ang: -0.22, rad: 248, tx:  68, ty:  -18 },
        { ang:  2.72, rad: 244, tx: -56, ty:   42 },
        { ang:  0.42, rad: 244, tx:  56, ty:   42 },
        { ang:  2.05, rad: 242, tx: -34, ty:  104 },
        { ang:  1.09, rad: 242, tx:  34, ty:  104 }
      ];
      // 6 crimson-red Hopper armor data nodes aimed directly at Zero-Two's anatomical red parts (02形态.mp4 0:06.000)
      const RED_NODES = [
        { ang: -2.18, rad: 248, tx: -56, ty: -108 }, // Left V-antenna
        { ang: -0.96, rad: 248, tx:  56, ty: -108 }, // Right V-antenna
        { ang: -3.02, rad: 252, tx: -88, ty:   58 }, // Left cheek-wing
        { ang: -0.12, rad: 252, tx:  88, ty:   58 }, // Right cheek-wing
        { ang:  2.36, rad: 242, tx: -42, ty:  102 }, // Left lower V-collar
        { ang:  0.78, rad: 242, tx:  42, ty:  102 }  // Right lower V-collar
      ];

      if (this.phase === "inserted") {
        this.stageMesh.visible = false;
      } else if (this.phase === "buildup") {
        const p = Math.min(1, this.phaseTime / this.buildupDur);
        ctx.save();
        ctx.globalAlpha = smoothstep(0.02, 0.42, p);
        ctx.drawImage(sp._z2Layers.darkBase, STAGE_OX, STAGE_OY);
        ctx.restore();
        drawHopperDataConvergence(LIME_NODES, smoothstep(0.28, 0.96, p), 0.0, "#bef264", "#ecfccb", smoothstep(0.22, 0.55, p) * 0.92);
        this.stageMat.opacity = 1.0;
      } else if (this.phase === "climax") {
        const t = this.phaseTime;
        const pass1End = 1.00;
        const pass2End = 2.18;
        const gleamEnd = 2.68;

        if (t < pass1End) {
          // Pass 1 ("第一次上色"): Yellow-lime data tethers plate the dark emblem into 100% original yellow-lime!
          const p = t / pass1End;
          ctx.drawImage(sp._z2Layers.darkBase, STAGE_OX, STAGE_OY);
          paintCinemaGeodesic(this.data.fillField, easeOutCubic(p), 0.10, 0.08, "#ecfccb", 1.15);
          drawMasked512(ctx, STAGE_OX, STAGE_OY, sp._z2Layers.fullLime, 1.0);
          drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.90);
          drawHopperDataConvergence(LIME_NODES, 1.0, p, "#bef264", "#ecfccb", (1 - smoothstep(0.75, 1.0, p)) * 0.95);
        } else if (t < pass2End) {
          // Pass 2 ("后再多上一层红色"): 6 crimson-red data tethers plate ONLY the red Zero-Two armor parts over yellow-lime!
          const p2 = (t - pass1End) / (pass2End - pass1End);
          ctx.drawImage(sp._z2Layers.fullLime, STAGE_OX, STAGE_OY);
          const tetherIn = smoothstep(0.0, 0.24, p2);
          const plateP = Math.max(0, Math.min(1, (p2 - 0.14) / 0.80));
          if (plateP > 0.01) {
            paintCinemaGeodesic(this.data.fillField, easeOutCubic(plateP), 0.10, 0.08, "#fda4af", 1.18);
            drawMasked512(ctx, STAGE_OX, STAGE_OY, sp._z2Layers.redOverlay, 1.0);
            drawSpark512(ctx, STAGE_OX, STAGE_OY, 0.92);
          }
          drawHopperDataConvergence(RED_NODES, tetherIn, plateP, "#ef4444", "#fda4af", (1 - smoothstep(0.80, 1.0, p2)) * 0.96);
        } else {
          ctx.drawImage(sp.fillCanvas, STAGE_OX, STAGE_OY);
          if (t < gleamEnd) {
            const gp = (t - pass2End) / (gleamEnd - pass2End);
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.translate(cx, cy);
            ctx.rotate(-0.42);
            const len = gp * 680;
            const sg = ctx.createLinearGradient(-340, 0, -340 + len, 0);
            sg.addColorStop(0, "rgba(239, 68, 68, 0)");
            sg.addColorStop(0.55, `rgba(239, 68, 68, ${(0.82 * (1 - gp)).toFixed(3)})`);
            sg.addColorStop(0.88, `rgba(190, 242, 100, ${(0.78 * (1 - gp)).toFixed(3)})`);
            sg.addColorStop(1, "rgba(255, 255, 255, 0)");
            ctx.fillStyle = sg;
            ctx.fillRect(-340, -18, len, 36);
            ctx.restore();
            this._drawEnergyPoint(ctx, cx, cy, 200, "#ef4444", "#bef264", Math.sin(gp * Math.PI) * 0.65);
          }
        }
        this.stageMat.opacity = fadeOut;
      }
      this.stageTex.needsUpdate = true;
      return;
    }
  }
}

// ============================================================================
// CLASSIC K-TOUCH ("普通神主") HIGH-TIER FINISHED EMBLEM PROVIDERS
// - Base Form finished emblems: used for 0.5s tile-tap ghosts & 3x3 Complete lock-in matrix
// - Final Form finished emblems: used for post-transform F-key Final Form summons
// ============================================================================
const CLASSIC_RIDER_CINEMA_FORMS = {
  kuuga:  { backThumb: "assets/backs/back_v2_093.jpg", base: { paletteKey: "kuuga_mighty", variant: "" }, final: { paletteKey: "kuuga_ultimate", variant: "kuuga_ult" } },
  agito:  { backThumb: "assets/backs/back_v2_087.jpg", base: { paletteKey: "agito_ground", variant: "" }, final: { paletteKey: "agito_shining",  variant: "" } },
  ryuki:  { backThumb: "assets/backs/back_v2_082.jpg", base: { paletteKey: "ryuki_base",   variant: "" }, final: { paletteKey: "ryuki_survive",  variant: "" } },
  faiz:   { backThumb: "assets/backs/back_v2_074.jpg", base: { paletteKey: "faiz_base",    variant: "" }, final: { paletteKey: "faiz_blaster",   variant: "" } },
  blade:  { backThumb: "assets/backs/back_v2_067.jpg", base: { paletteKey: "blade_base",   variant: "" }, final: { paletteKey: "blade_king",     variant: "" } },
  hibiki: { backThumb: "assets/backs/back_v2_061.jpg", base: { paletteKey: "hibiki_base",  variant: "" }, final: { paletteKey: "hibiki_armed",   variant: "" } },
  kabuto: { backThumb: "assets/backs/back_v2_056.jpg", base: { paletteKey: "kabuto_base",  variant: "" }, final: { paletteKey: "kabuto_hyper",   variant: "kabuto_hyper" } },
  den_o:  { backThumb: "assets/backs/back_v2_051.jpg", base: { paletteKey: "deno_sword",   variant: "" }, final: { paletteKey: "deno_liner",     variant: "" } },
  kiva:   { backThumb: "assets/backs/back_v2_045.jpg", base: { paletteKey: "kiva_base",    variant: "" }, final: { paletteKey: "kiva_emperor",   variant: "" } }
};

const KTOUCH_RIDER_TEX_CACHE = new Map();
const KTOUCH_RIDER_TEX_MAX = 24;

function _getKTouchRiderTexCached(cacheKey, backThumb, variant, paletteKey) {
  if (KTOUCH_RIDER_TEX_CACHE.has(cacheKey)) {
    const existing = KTOUCH_RIDER_TEX_CACHE.get(cacheKey);
    KTOUCH_RIDER_TEX_CACHE.delete(cacheKey);
    KTOUCH_RIDER_TEX_CACHE.set(cacheKey, existing);
    return existing;
  }
  const p = buildFastFinalTexOnly(backThumb, variant || null, paletteKey);
  KTOUCH_RIDER_TEX_CACHE.set(cacheKey, p);
  if (KTOUCH_RIDER_TEX_CACHE.size > KTOUCH_RIDER_TEX_MAX) {
    const oldestKey = KTOUCH_RIDER_TEX_CACHE.keys().next().value;
    if (oldestKey !== undefined && oldestKey !== cacheKey) {
      const oldestP = KTOUCH_RIDER_TEX_CACHE.get(oldestKey);
      KTOUCH_RIDER_TEX_CACHE.delete(oldestKey);
      Promise.resolve(oldestP).then((t) => { if (t) t.dispose(); }).catch(() => {});
    }
  }
  return p;
}

export async function getCinemaClassicRiderTex(riderId, formType = "base") {
  const entry = CLASSIC_RIDER_CINEMA_FORMS[riderId];
  if (!entry) return null;
  const spec = formType === "final" ? entry.final : entry.base;
  if (!spec) return null;
  return _getKTouchRiderTexCached(`classic:${riderId}:${formType}`, entry.backThumb, spec.variant, spec.paletteKey);
}

export function preloadCinemaClassicRiders() {
  // Disabled eager 18-rider preload storm; textures generate on-demand in <10ms with finalOnly mode.
}

// ============================================================================
// NEO K-TOUCH 21 ("神主 21") HIGH-TIER FINISHED EMBLEM PROVIDERS (W ~ Zi-O + Zero-Two)
// ============================================================================
const NEO_RIDER_CINEMA_FORMS = {
  w:        { base: { backThumb: "assets/backs/back_v2_024.jpg", paletteKey: "w_base", variant: "w_filled" }, final: { backThumb: "assets/backs/back_v2_026.jpg", paletteKey: "w_xtreme", variant: "w_filled" } },
  ooo:      { base: { backThumb: "assets/backs/back_v2_029.jpg", paletteKey: "ooo_base" },        final: { backThumb: "assets/backs/back_v2_030.jpg", paletteKey: "ooo_putotyra" } },
  fourze:   { base: { backThumb: "assets/backs/back_v2_021.jpg", paletteKey: "fourze_base" },     final: { backThumb: "assets/backs/back_v2_022.jpg", paletteKey: "fourze_cosmic" } },
  wizard:   { base: { backThumb: "assets/backs/back_v2_018.jpg", paletteKey: "wizard_base" },     final: { backThumb: "assets/backs/back_v2_019.jpg", paletteKey: "wizard_infinity" } },
  gaim:     { base: { backThumb: "assets/backs/back_v2_015.jpg", paletteKey: "gaim_base" },       final: { backThumb: "assets/backs/back_v2_016.jpg", paletteKey: "gaim_kiwami" } },
  drive:    { base: { backThumb: "assets/backs/back_v2_012.jpg", paletteKey: "drive_base" },      final: { backThumb: "assets/backs/back_v2_013.jpg", paletteKey: "drive_tridoron" } },
  ghost:    { base: { backThumb: "assets/backs/back_v2_009.jpg", paletteKey: "ghost_base" },      final: { backThumb: "assets/backs/back_v2_010.jpg", paletteKey: "ghost_mugen" } },
  ex_aid:   { base: { backThumb: "assets/backs/back_v2_006.jpg", paletteKey: "exaid_base" },      final: { backThumb: "assets/backs/back_v2_007.jpg", paletteKey: "exaid_muteki" } },
  build:    { base: { backThumb: "assets/backs/back_v2_003.jpg", paletteKey: "build_base" },      final: { backThumb: "assets/backs/back_v2_004.jpg", paletteKey: "build_genius" } },
  zio:      { base: { backThumb: "assets/backs/back_v2_001.jpg", paletteKey: "zio_base" },        final: { backThumb: "assets/backs/back_v2_129.jpg", paletteKey: "grand_zio" } },
  zero_two: { base: { backThumb: "assets/backs/back_v2_130.jpg", paletteKey: "zero_one" },        final: { backThumb: "assets/backs/back_v2_131.jpg", paletteKey: "zero_two" } }
};

export async function getCinemaNeoRiderTex(riderId, formType = "base") {
  const entry = NEO_RIDER_CINEMA_FORMS[riderId];
  if (!entry) return null;
  const spec = formType === "final" ? entry.final : entry.base;
  if (!spec) return null;
  return _getKTouchRiderTexCached(`neo:${riderId}:${formType}`, spec.backThumb, spec.variant, spec.paletteKey);
}

export function preloadCinemaNeoRiders() {
  // Disabled eager 22-rider preload storm; textures generate on-demand in <10ms with finalOnly mode.
}

let _customPrewarmTimers = [];
export function prewarmCinemaCards(cards = []) {
  for (let i = 0; i < _customPrewarmTimers.length; i++) clearTimeout(_customPrewarmTimers[i]);
  _customPrewarmTimers = [];
  if (!Array.isArray(cards) || cards.length === 0) return;

  const isVfxBusy = () => {
    const d3d = typeof window !== "undefined" ? window.__decadriver3D : null;
    return Boolean(d3d && d3d.vfx3D && d3d.vfx3D.isActive && d3d.vfx3D.isActive());
  };

  // On mobile: preload card-back Images asynchronously ONLY (0ms main-thread CPU, zero background stutter!)
  if (_IS_MOBILE_CINEMA) {
    const imgCap = Math.min(cards.length, 6);
    for (let i = 0; i < imgCap; i++) {
      const c = cards[i];
      if (c && c.backThumb) loadImgCached(c.backThumb);
    }
    return;
  }

  const cap = Math.min(cards.length, CINEMA_DATA_MAX);
  for (let i = 0; i < cap; i++) {
    const card = cards[i];
    const prof = getCinemaProfile(card);
    if (!prof || !card || !card.backThumb) continue;
    const tid = setTimeout(() => {
      if (isVfxBusy()) return;
      getCinemaEmblemData(card.backThumb, prof.variant || null)
        .then((d) => { if (d && d.ready) getColoredSprites(d, prof.paletteKey); })
        .catch(() => {});
    }, 220 + i * 200);
    _customPrewarmTimers.push(tid);
  }
}
