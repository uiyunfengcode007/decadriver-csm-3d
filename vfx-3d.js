import * as THREE from "./vendor/three.module.min.js";

/**
 * Show-Accurate 3D Spatial Holographic VFX Engine for CSM Decadriver & K-Touch (Classic / Neo 21)
 * - Authentic TV/Movie Decadriver HUD: KAMENRIDE, ATTACKRIDE, FORMRIDE, FINAL ATTACKRIDE, FINAL FORMRIDE (incl. ALL RIDER 3x3), FKAF
 * - Automatic 128-card Rider Emblem extractor from real card backs (assets/backs/back_v2_*.jpg)
 * - Dual-anchor support: Center Base Decadriver & Right-Hip Holstered Core (Complete / Complete 21)
 * - Complete / Complete 21 Holographic Crest Matrix (3x3 / 4x3 neon-crimson), K-Touch emerald flash & vertical barcode Final Form summon
 */

const EM_CACHE = new Map();
const EM_ASSETS_CACHE = new Map();
const TEX_CACHE = new Map();

function isDecadeBarcodeBack(backUrl) {
  return /back_v2_0(32|33|34|35|38|40)\.jpg/i.test(String(backUrl || ""));
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeOutCubic(x) {
  const t = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(x) {
  const t = Math.max(0, Math.min(1, x));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function loadImgCached(url) {
  if (!url) return Promise.resolve(null);
  if (TEX_CACHE.has(url)) return TEX_CACHE.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  TEX_CACHE.set(url, p);
  return p;
}

const GEO_SIZE = 180; // fast 180x180 geodesic BFS grid for line-tracing & center-fill

/**
 * Compute an 8-connected geodesic distance field across active pixels starting from the
 * pixel(s) closest to the emblem center (cx, cy). Works seamlessly on both hollow/multi-island
 * emblems and symmetrical crests so lines trace organically from center along actual strokes!
 */
function buildGeodesicField(maskBool, G, cx, cy, mirrorSym = true) {
  const N = G * G;
  const visited = new Int32Array(N); // 0 = unvisited, else componentId
  const distOut = new Float32Array(N);
  distOut.fill(-1);

  const compList = [];
  const bfsQueue = new Int32Array(N);
  const stepMap = new Float32Array(N);
  const dirs = [
    [-1, 0, 1.0], [1, 0, 1.0], [0, -1, 1.0], [0, 1, 1.0],
    [-1, -1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [1, 1, 1.414]
  ];

  // 1. Identify connected components via fast flood-fill
  let compId = 0;
  for (let i = 0; i < N; i++) {
    if (!maskBool[i] || visited[i]) continue;
    compId++;
    let qh = 0;
    let qt = 0;
    bfsQueue[qt++] = i;
    visited[i] = compId;
    let bestSeed = i;
    let bestD2 = Infinity;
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
      if (d2 < bestD2) {
        bestD2 = d2;
        bestSeed = p;
      }
      for (let k = 0; k < 8; k++) {
        const nx = px + dirs[k][0];
        const ny = py + dirs[k][1];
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

  if (compList.length === 0) {
    return { indices: new Int32Array(0), dists: new Float32Array(0) };
  }

  // Max Euclidean radius across all mask pixels for smooth disconnected-island offset
  let maxEuclid = 1;
  for (const c of compList) {
    for (let j = 0; j < c.members.length; j++) {
      const p = c.members[j];
      const px = p % G;
      const py = (p - px) / G;
      const d = Math.hypot(px - cx, py - cy);
      if (d > maxEuclid) maxEuclid = d;
    }
  }

  // 2. Run geodesic BFS along actual strokes for each component from its center-closest seed(s)
  let globalMaxRaw = 0.001;
  const rawDist = new Float32Array(N);
  rawDist.fill(-1);

  for (const c of compList) {
    let qh = 0;
    let qt = 0;
    const baseOffset = c.seedDist * 0.85;
    const seedX = c.seed % G;
    const seedY = (c.seed - seedX) / G;

    const addSeed = (p) => {
      if (p < 0 || p >= N || visited[p] !== c.compId || stepMap[p] > 0) return;
      stepMap[p] = 1.0; // sentinel > 0 (actual dist = stepMap - 1)
      bfsQueue[qt++] = p;
    };

    addSeed(c.seed);
    // Also seed close neighbor(s) and horizontal mirror when component spans center for crisp symmetry
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = seedX + dx;
        const ny = seedY + dy;
        if (nx >= 0 && nx < G && ny >= 0 && ny < G) {
          addSeed(ny * G + nx);
        }
        if (c.spansCenter) {
          const mx = Math.round(2 * cx - seedX) + dx;
          if (mx >= 0 && mx < G && ny >= 0 && ny < G) {
            addSeed(ny * G + mx);
          }
        }
      }
    }

    while (qh < qt) {
      const p = bfsQueue[qh++];
      const curD = stepMap[p] - 1.0;
      const px = p % G;
      const py = (p - px) / G;
      for (let k = 0; k < 8; k++) {
        const nx = px + dirs[k][0];
        const ny = py + dirs[k][1];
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

  // 3. Compact active pixel lists normalized to [0..1]
  const activeIndices = [];
  const activeDists = [];
  for (let i = 0; i < N; i++) {
    if (rawDist[i] >= 0) {
      activeIndices.push(i);
      activeDists.push(Math.min(1, rawDist[i] / globalMaxRaw));
    }
  }

  return {
    indices: Int32Array.from(activeIndices),
    dists: Float32Array.from(activeDists)
  };
}

/**
 * Shared scratch canvases for zero-allocation 60fps masked geodesic drawing
 */
const _geoMaskCanvas = document.createElement("canvas");
_geoMaskCanvas.width = GEO_SIZE;
_geoMaskCanvas.height = GEO_SIZE;
const _geoMaskCtx = _geoMaskCanvas.getContext("2d");
const _geoMaskImg = _geoMaskCtx.createImageData(GEO_SIZE, GEO_SIZE);

const _geoSparkCanvas = document.createElement("canvas");
_geoSparkCanvas.width = GEO_SIZE;
_geoSparkCanvas.height = GEO_SIZE;
const _geoSparkCtx = _geoSparkCanvas.getContext("2d");
const _geoSparkImg = _geoSparkCtx.createImageData(GEO_SIZE, GEO_SIZE);

const _geoCompCanvas = document.createElement("canvas");
_geoCompCanvas.width = 512;
_geoCompCanvas.height = 512;
const _geoCompCtx = _geoCompCanvas.getContext("2d");

function paintGeodesicMaskAndSpark(field, reveal, softBand, sparkBand, isGold, sparkAlphaScale = 1.0) {
  const mData = _geoMaskImg.data;
  const sData = _geoSparkImg.data;
  mData.fill(0);
  sData.fill(0);

  const idxs = field.indices;
  const dists = field.dists;
  const [sr, sg, sb] = isGold ? [255, 224, 96] : [255, 110, 165];

  for (let k = 0; k < idxs.length; k++) {
    const d = dists[k];
    if (d > reveal + softBand * 0.3) continue;
    const o = idxs[k] * 4;
    let a = 1.0;
    if (d > reveal - softBand) {
      a = Math.max(0, Math.min(1, (reveal + softBand * 0.3 - d) / (softBand * 1.3)));
    }
    mData[o + 3] = Math.round(a * 255);

    // Bright glowing leading tip / wavefront tracing along the actual lines!
    if (sparkAlphaScale > 0.01 && reveal > 0.01 && reveal < 0.995) {
      const dd = Math.abs(d - reveal);
      if (dd < sparkBand) {
        const sp = Math.pow(1 - dd / sparkBand, 1.4) * sparkAlphaScale;
        sData[o] = Math.round(sr + (255 - sr) * sp);
        sData[o + 1] = Math.round(sg + (255 - sg) * sp);
        sData[o + 2] = Math.round(sb + (255 - sb) * sp);
        sData[o + 3] = Math.round(Math.min(1, sp * 1.05) * 255);
      }
    }
  }

  _geoMaskCtx.putImageData(_geoMaskImg, 0, 0);
  if (sparkAlphaScale > 0.01) {
    _geoSparkCtx.putImageData(_geoSparkImg, 0, 0);
  }
}

/**
 * Composite a pre-blurred 512x512 source canvas through a 180x180 geodesic mask aligned to the emblem aperture!
 */
function drawMaskedEmblemLayer(destCtx, destOx, srcCanvas, alpha = 1.0) {
  const pad = 54;
  const drawSize = 512 - pad * 2;

  _geoCompCtx.save();
  _geoCompCtx.globalCompositeOperation = "source-over";
  _geoCompCtx.clearRect(0, 0, 512, 512);
  _geoCompCtx.drawImage(srcCanvas, 0, 0);
  // Mask aligned 1:1 to emblem aperture; tiny multi-tap offset keeps outer neon bloom unclipped!
  _geoCompCtx.globalCompositeOperation = "destination-in";
  _geoCompCtx.imageSmoothingEnabled = true;
  _geoCompCtx.drawImage(_geoMaskCanvas, pad, pad, drawSize, drawSize);
  _geoCompCtx.restore();

  destCtx.save();
  destCtx.globalAlpha = alpha;
  destCtx.drawImage(_geoCompCanvas, destOx, 0);
  destCtx.restore();
}

function drawEmblemSparkLayer(destCtx, destOx, alpha = 1.0) {
  const pad = 54;
  const drawSize = 512 - pad * 2;
  destCtx.save();
  destCtx.globalCompositeOperation = "lighter";
  destCtx.globalAlpha = alpha;
  destCtx.imageSmoothingEnabled = true;
  destCtx.drawImage(_geoSparkCanvas, destOx + pad, pad, drawSize, drawSize);
  destCtx.restore();
}

/**
 * Extract full emblem assets from any of the 128 real card back images:
 * - finalTex / finalCanvas: crisp luminous final emblem (used directly in lite & cinema, and end state of standard)
 * - skeletonCanvas: thin neon contour wireframe (Standard tier Stage 1, ref video 0..3s)
 * - neonGrowCanvas: vivid crimson/gold full silhouette grown out of the skeleton (Standard tier Stage 2)
 * - skelField / fillField: true 8-connected geodesic distance fields starting from emblem center!
 * - barcodeSlices: vertical barcode column strips for Decade's left/right fly-in assembly
 */
async function getEmblemAssets(backUrl, style = "crimson", accentHex = "#ff1452") {
  const cacheKey = `${backUrl || "default"}|${style}|${accentHex}`;
  if (EM_ASSETS_CACHE.has(cacheKey)) return EM_ASSETS_CACHE.get(cacheKey);

  const S = 512;
  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = S;
  finalCanvas.height = S;
  const finalTex = new THREE.CanvasTexture(finalCanvas);
  finalTex.colorSpace = THREE.SRGBColorSpace;
  finalTex.anisotropy = 4;

  const skeletonCanvas = document.createElement("canvas");
  skeletonCanvas.width = S;
  skeletonCanvas.height = S;

  const neonGrowCanvas = document.createElement("canvas");
  neonGrowCanvas.width = S;
  neonGrowCanvas.height = S;

  const assets = {
    ready: false,
    backUrl: backUrl || "",
    style,
    isDecadeBarcode: isDecadeBarcodeBack(backUrl),
    finalTex,
    finalCanvas,
    skeletonCanvas,
    neonGrowCanvas,
    skelField: { indices: new Int32Array(0), dists: new Float32Array(0) },
    fillField: { indices: new Int32Array(0), dists: new Float32Array(0) },
    barcodeSlices: [],
    bbox: { minX: 120, maxX: 392, minY: 120, maxY: 392, cx: 256, cy: 256 }
  };
  EM_CACHE.set(cacheKey, finalTex);

  const promise = (async () => {
    const img = await loadImgCached(backUrl);
    const ctx = finalCanvas.getContext("2d");
    ctx.clearRect(0, 0, S, S);

    if (!img || !img.naturalWidth) {
      drawFallbackDecadeCrest(ctx, S, style, accentHex);
      neonGrowCanvas.getContext("2d").drawImage(finalCanvas, 0, 0);
      skeletonCanvas.getContext("2d").drawImage(finalCanvas, 0, 0);
      finalTex.needsUpdate = true;
      assets.ready = true;
      return assets;
    }

    // 1. Crop circular center aperture and rotate -90° (CCW) into an upright 360x360 temp canvas
    const C = 360;
    const tmp = document.createElement("canvas");
    tmp.width = C;
    tmp.height = C;
    const tctx = tmp.getContext("2d");

    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const srcR = iw * 0.330;
    const srcCx = iw * 0.498;
    const srcCy = ih * 0.492;

    tctx.save();
    tctx.translate(C / 2, C / 2);
    tctx.rotate(-Math.PI / 2);
    tctx.drawImage(
      img,
      srcCx - srcR, srcCy - srcR, srcR * 2, srcR * 2,
      -C / 2, -C / 2, C, C
    );
    tctx.restore();

    // 2. Luminance + low-saturation keying inside the dark circular aperture
    const imgData = tctx.getImageData(0, 0, C, C);
    const d = imgData.data;
    const alphaField = new Float32Array(C * C);
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = C;
    maskCanvas.height = C;
    const mctx = maskCanvas.getContext("2d");
    const out = mctx.createImageData(C, C);
    const od = out.data;

    // Separate pure neon-tinted growth mask for Standard Stage 2 (before snapping to crisp white!)
    const growMaskCanvas = document.createElement("canvas");
    growMaskCanvas.width = C;
    growMaskCanvas.height = C;
    const gctx = growMaskCanvas.getContext("2d");
    const gout = gctx.createImageData(C, C);
    const god = gout.data;

    const half = C / 2;
    const maxRad = half * 0.955;
    let minX = C, maxX = 0, minY = C, maxY = 0;

    const isGold = style === "gold";
    const [gr, gg, gb] = isGold ? [255, 194, 42] : [255, 42, 98];

    for (let y = 0; y < C; y++) {
      for (let x = 0; x < C; x++) {
        const pIdx = y * C + x;
        const idx = pIdx * 4;
        const dist = Math.hypot(x - half, y - half);
        if (dist > maxRad) {
          od[idx + 3] = 0;
          god[idx + 3] = 0;
          continue;
        }
        const r = d[idx];
        const g = d[idx + 1];
        const b = d[idx + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

        // White/silver emblem vs dark brown/crimson circular backdrop
        const edgeFade = 1 - smoothstep(maxRad * 0.90, maxRad, dist);
        const strength = smoothstep(118, 178, lum) * (1 - smoothstep(0.28, 0.62, sat) * 0.72) * edgeFade;

        if (strength <= 0.02) {
          od[idx + 3] = 0;
          god[idx + 3] = 0;
          continue;
        }

        alphaField[pIdx] = strength;
        if (strength > 0.22) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }

        if (style === "gold") {
          od[idx] = 255;
          od[idx + 1] = Math.round(220 + strength * 32);
          od[idx + 2] = Math.round(70 + strength * 95);
          od[idx + 3] = Math.round(Math.min(1, strength * 1.15) * 255);
        } else if (style === "neon_red") {
          od[idx] = 255;
          od[idx + 1] = Math.round(92 + strength * 125);
          od[idx + 2] = Math.round(118 + strength * 115);
          od[idx + 3] = Math.round(Math.min(1, strength * 1.15) * 255);
        } else {
          od[idx] = 255;
          od[idx + 1] = Math.round(244 + strength * 11);
          od[idx + 2] = Math.round(248 + strength * 7);
          od[idx + 3] = Math.round(Math.min(1, strength * 1.18) * 255);
        }

        // Vivid crimson/gold neon growth body (matches ref video Row 3 before turning crisp white!)
        god[idx] = gr;
        god[idx + 1] = Math.round(gg + strength * 48);
        god[idx + 2] = Math.round(gb + strength * 36);
        god[idx + 3] = Math.round(Math.min(1, strength * 1.2) * 255);
      }
    }
    mctx.putImageData(out, 0, 0);
    gctx.putImageData(gout, 0, 0);

    // Fallback bbox safety
    if (minX >= maxX || minY >= maxY) {
      minX = C * 0.2; maxX = C * 0.8; minY = C * 0.2; maxY = C * 0.8;
    }

    // 3. Composite finalTex (512x512) with authentic glowing contour rim
    const pad = 54;
    const drawSize = S - pad * 2;
    const scaleToS = drawSize / C;
    assets.bbox = {
      minX: pad + minX * scaleToS,
      maxX: pad + maxX * scaleToS,
      minY: pad + minY * scaleToS,
      maxY: pad + maxY * scaleToS,
      cx: pad + ((minX + maxX) * 0.5) * scaleToS,
      cy: pad + ((minY + maxY) * 0.5) * scaleToS
    };

    ctx.save();
    if (style === "gold") {
      ctx.shadowColor = "rgba(255, 118, 0, 0.96)";
      ctx.shadowBlur = 28;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowColor = "rgba(170, 76, 0, 0.85)";
      ctx.shadowBlur = 6;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowColor = "rgba(255, 208, 42, 0.90)";
      ctx.shadowBlur = 8;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
    } else if (style === "neon_red") {
      ctx.shadowColor = "rgba(255, 20, 72, 0.98)";
      ctx.shadowBlur = 34;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowColor = "rgba(255, 90, 130, 0.95)";
      ctx.shadowBlur = 14;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowBlur = 0;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
    } else {
      const rim = accentHex || "#ff0a48";
      ctx.shadowColor = rim;
      ctx.shadowBlur = 30;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowColor = "#ff0840";
      ctx.shadowBlur = 12;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
      ctx.shadowColor = "rgba(255, 255, 255, 0.95)";
      ctx.shadowBlur = 4;
      ctx.drawImage(maskCanvas, pad, pad, drawSize, drawSize);
    }
    ctx.restore();

    // 4. Build neonGrowCanvas (512x512): vivid crimson/gold growing body before turning crisp white
    const ngCtx = neonGrowCanvas.getContext("2d");
    ngCtx.save();
    ngCtx.shadowColor = isGold ? "rgba(255, 118, 0, 0.98)" : "rgba(255, 12, 72, 0.98)";
    ngCtx.shadowBlur = 24;
    ngCtx.drawImage(growMaskCanvas, pad, pad, drawSize, drawSize);
    ngCtx.shadowColor = isGold ? "rgba(255, 200, 48, 0.92)" : "rgba(255, 72, 128, 0.92)";
    ngCtx.shadowBlur = 9;
    ngCtx.drawImage(growMaskCanvas, pad, pad, drawSize, drawSize);
    ngCtx.restore();

    // 5. Build skeletonCanvas (512x512): thin neon wireframe contour + crisp center spine!
    //    Matches reference video 43407968393 rows 1-2: center wireframe skeleton first!
    const skMask = document.createElement("canvas");
    skMask.width = C;
    skMask.height = C;
    const skmCtx = skMask.getContext("2d");
    const skOut = skmCtx.createImageData(C, C);
    const sd = skOut.data;
    const emCx = (minX + maxX) * 0.5;
    const emHalfW = Math.max(16, (maxX - minX) * 0.5);

    const skelMask360 = new Uint8Array(C * C);
    for (let y = 2; y < C - 2; y++) {
      for (let x = 2; x < C - 2; x++) {
        const pIdx = y * C + x;
        const a = alphaField[pIdx];
        if (a <= 0.16) continue;

        // Crisp morphological 2-pixel rim contour detector (true wireframe lines of the emblem!)
        const nMin = Math.min(
          alphaField[pIdx - 2],
          alphaField[pIdx + 2],
          alphaField[pIdx - 2 * C],
          alphaField[pIdx + 2 * C],
          alphaField[pIdx - 1 - C],
          alphaField[pIdx + 1 - C],
          alphaField[pIdx - 1 + C],
          alphaField[pIdx + 1 + C]
        );
        const isEdge = nMin < 0.22;
        if (!isEdge) continue;

        skelMask360[pIdx] = 1;
        const idx = pIdx * 4;
        const lineStrength = 1.0;
        sd[idx] = 255;
        sd[idx + 1] = isGold ? Math.round(170 + lineStrength * 68) : Math.round(45 + lineStrength * 92);
        sd[idx + 2] = isGold ? Math.round(35 + lineStrength * 52) : Math.round(92 + lineStrength * 72);
        sd[idx + 3] = Math.round(Math.min(1, lineStrength * a) * 255);
      }
    }
    skmCtx.putImageData(skOut, 0, 0);

    const skCtx = skeletonCanvas.getContext("2d");
    skCtx.save();
    skCtx.shadowColor = isGold ? "rgba(255, 118, 0, 0.98)" : "rgba(255, 0, 68, 0.98)";
    skCtx.shadowBlur = 18;
    skCtx.drawImage(skMask, pad, pad, drawSize, drawSize);
    skCtx.shadowColor = isGold ? "rgba(255, 224, 96, 0.92)" : "rgba(255, 120, 160, 0.90)";
    skCtx.shadowBlur = 5;
    skCtx.drawImage(skMask, pad, pad, drawSize, drawSize);
    skCtx.restore();

    // 5b. Build true 8-connected geodesic distance fields on 180x180 grid for NON-Decade emblems:
    //     - skelField: traces organically from center ALONG THE ACTUAL WIREFRAME LINES!
    //     - fillField: pours outward from center ALONG THE ACTUAL EMBLEM INTERIOR!
    if (!assets.isDecadeBarcode) {
      const G = GEO_SIZE;
      const gSkel = new Uint8Array(G * G);
      const gFill = new Uint8Array(G * G);
      const scale360 = C / G; // 2.0
      for (let gy = 0; gy < G; gy++) {
        const sy0 = Math.floor(gy * scale360);
        const sy1 = Math.min(C - 1, sy0 + 1);
        for (let gx = 0; gx < G; gx++) {
          const sx0 = Math.floor(gx * scale360);
          const sx1 = Math.min(C - 1, sx0 + 1);
          const p00 = sy0 * C + sx0;
          const p10 = sy0 * C + sx1;
          const p01 = sy1 * C + sx0;
          const p11 = sy1 * C + sx1;
          const gIdx = gy * G + gx;
          if (alphaField[p00] > 0.14 || alphaField[p10] > 0.14 || alphaField[p01] > 0.14 || alphaField[p11] > 0.14) {
            gFill[gIdx] = 1;
          }
          if (skelMask360[p00] || skelMask360[p10] || skelMask360[p01] || skelMask360[p11]) {
            gSkel[gIdx] = 1;
          }
        }
      }
      // Dilate masks by 2px on 180x180 grid so neon outer bloom around strokes stays smoothly visible
      const dilateMask = (src, radius) => {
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
      };
      const gSkelDil = dilateMask(gSkel, 2);
      const gFillDil = dilateMask(gFill, 2);
      const gCx = ((minX + maxX) * 0.5) / scale360;
      const gCy = ((minY + maxY) * 0.5) / scale360;
      assets.skelField = buildGeodesicField(gSkelDil, G, gCx, gCy, true);
      assets.fillField = buildGeodesicField(gFillDil, G, gCx, gCy, true);
    }

    // 6. For Decade barcode-emblem cards: slice upright emblem into crisp vertical barcode strips
    //    so they fly in from LEFT and RIGHT and snap together into the icon!
    if (assets.isDecadeBarcode) {
      const sliceCount = 20;
      const startX = Math.max(0, Math.floor(assets.bbox.minX - 6));
      const endX = Math.min(S, Math.ceil(assets.bbox.maxX + 6));
      const spanW = Math.max(32, endX - startX);
      const stepW = spanW / sliceCount;
      const slices = [];

      // Measure column opacity to drop empty gaps cleanly
      const fData = finalCanvas.getContext("2d").getImageData(0, 0, S, S).data;
      let orderSeed = 1337;
      const rand = () => {
        orderSeed = (orderSeed * 16807) % 2147483647;
        return (orderSeed - 1) / 2147483646;
      };

      for (let i = 0; i < sliceCount; i++) {
        const sx = Math.floor(startX + i * stepW);
        const sw = Math.ceil(stepW) + 1;
        if (sx >= S) continue;

        let maxA = 0;
        for (let y = 0; y < S; y += 4) {
          const cxCheck = Math.min(S - 1, sx + Math.floor(sw * 0.5));
          const a = fData[(y * S + cxCheck) * 4 + 3];
          if (a > maxA) maxA = a;
        }
        if (maxA < 20) continue;

        const normPos = (i + 0.5) / sliceCount; // 0 = left, 1 = right
        const fromLeft = normPos < 0.5 ? true : normPos > 0.5 ? false : (i % 2 === 0);
        // Inner slices arrive slightly first, alternating stagger for snappy barcode lock-in!
        const distCenter = Math.abs(normPos - 0.5) * 2; // 0 center .. 1 edge
        const delay = distCenter * 0.24 + (i % 2) * 0.045 + rand() * 0.04;
        const startOffsetX = (fromLeft ? -1 : 1) * (195 + distCenter * 95 + rand() * 45);
        const yJitter = (rand() - 0.5) * 14;
        slices.push({
          sx,
          sw: Math.min(sw, S - sx),
          fromLeft,
          delay,
          startOffsetX,
          yJitter
        });
      }
      assets.barcodeSlices = slices;
    }

    finalTex.needsUpdate = true;
    assets.ready = true;
    return assets;
  })();

  EM_ASSETS_CACHE.set(cacheKey, promise);
  return promise;
}

async function getEmblemTexture(backUrl, style = "crimson", accentHex = "#ff1452") {
  const assets = await getEmblemAssets(backUrl, style, accentHex);
  return assets.finalTex;
}

function drawFallbackDecadeCrest(ctx, S, style, accentHex) {
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.shadowColor = style === "gold" ? "#ff9900" : (accentHex || "#ff0a48");
  ctx.shadowBlur = 22;
  ctx.fillStyle = style === "gold" ? "#ffe866" : "#ffffff";
  const bars = [-95, -62, -32, 0, 32, 62, 95];
  bars.forEach((bx, i) => {
    const h = i % 2 === 0 ? 190 : 140;
    ctx.fillRect(bx - 8, -h / 2, 16, h);
  });
  ctx.restore();
}

/**
 * Helper to resolve card display strings matching the TV HUD typography
 */
function resolveCardHudMeta(card) {
  const prefixType = (card && card.prefixType) || "kamen";
  const rawName = (card && card.cardName ? String(card.cardName) : "DECADE").trim().toUpperCase();
  const shortRiderRaw = (card && card.shortRider ? String(card.shortRider) : rawName).toUpperCase();
  // Clean Chinese characters from rider short name for crisp English TV HUD subtitle
  const cleanRider = shortRiderRaw.replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim() || rawName;
  const isAllRiderFfr = prefixType === "ffr" && rawName.includes("ALL RIDER");
  const isFkaf = prefixType === "fkaf";

  let bannerText = "KAMENRIDE";
  let theme = "crimson"; // "crimson" | "gold"
  let secondaryText = `MASKED RIDER ${cleanRider}`;
  let climaxPrimary = cleanRider;
  let climaxSecondary = "KAMENRIDE";

  if (prefixType === "far") {
    bannerText = "FINAL ATTACKRIDE";
    theme = "gold";
    // Strip leading "RIDER " / "DECADE RIDER " for clean rider subtitle
    const rName = rawName.replace(/^DECADE\s+RIDER\s+/, "").replace(/^RIDER\s+/, "").trim() || cleanRider;
    secondaryText = `MASKED RIDER ${rName}`;
    climaxPrimary = rName;
    climaxSecondary = "FINAL ATTACKRIDE";
  } else if (prefixType === "ffr") {
    bannerText = "FINAL FORMRIDE";
    theme = "gold";
    if (isAllRiderFfr) {
      secondaryText = "";
      climaxPrimary = "ALL RIDER";
      climaxSecondary = "FINAL FORMRIDE";
    } else {
      secondaryText = `MASKED RIDER ${cleanRider}`;
      // Per user & FFR reference video: line 1 is the exact Final Form Ride card name (e.g. KUUGA GOURAM)
      climaxPrimary = rawName;
      climaxSecondary = "FINAL FORMRIDE";
    }
  } else if (prefixType === "fkaf") {
    bannerText = "FINAL KAMEN ATTACK FORMRIDE";
    theme = "gold";
    secondaryText = "MASKED RIDER DECADE";
    climaxPrimary = "ALL RIDER";
    climaxSecondary = "FINAL KAMEN ATTACK FORMRIDE";
  } else if (prefixType === "attack") {
    bannerText = "ATTACKRIDE";
    theme = "crimson";
    secondaryText = rawName;
    climaxPrimary = rawName;
    climaxSecondary = "ATTACKRIDE";
  } else if (prefixType === "form") {
    bannerText = "FORMRIDE";
    theme = "crimson";
    secondaryText = rawName;
    climaxPrimary = rawName;
    climaxSecondary = "FORMRIDE";
  } else {
    bannerText = "KAMENRIDE";
    theme = "crimson";
    secondaryText = `MASKED RIDER ${rawName}`;
    climaxPrimary = rawName;
    climaxSecondary = "KAMENRIDE";
  }

  return {
    prefixType,
    rawName,
    cleanRider,
    bannerText,
    theme,
    secondaryText,
    climaxPrimary,
    climaxSecondary,
    isAllRiderFfr,
    isFkaf,
    coreColor: (card && card.coreColor) || (theme === "gold" ? "#ffaa00" : "#e6005c"),
    backThumb: (card && card.backThumb) || "",
    thumb: (card && card.thumb) || ""
  };
}

/**
 * Deterministic radial barcode pattern matching Video 1 (FINAL ATTACKRIDE)
 */
const RADIAL_BARS = (() => {
  const bars = [];
  let seed = 453145;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const count = 96;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const w = 0.008 + rand() * 0.036;
    const keep = rand() > 0.22;
    const bright = 0.80 + rand() * 0.20;
    if (keep) bars.push({ a, w, bright });
  }
  return bars;
})();

const RADIAL_BARS_2 = (() => {
  const bars = [];
  let seed = 918273;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const count = 112;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const w = 0.007 + rand() * 0.030;
    const keep = rand() > 0.20;
    const bright = 0.82 + rand() * 0.18;
    if (keep) bars.push({ a, w, bright });
  }
  return bars;
})();

/**
 * Standard-Tier Emblem Build Animators (Reference: 43407968393 first 5s)
 * - Non-Decade Riders: Neon center-spine skeleton -> full emblem grows outward from skeleton -> energy flare -> crisp white blink-flash!
 * - Decade Special: Real vertical barcode strips fly in from left & right -> snap together into icon -> crisp white blink-flash!
 */
const EMB_ANIM_W = 768;
const EMB_ANIM_H = 512;
const EMB_ANIM_OX = (EMB_ANIM_W - 512) / 2; // 128px horizontal runway on both left & right!

function renderSkeletonReveal(ctx, assets, revealFrac, isGold) {
  ctx.clearRect(0, 0, EMB_ANIM_W, EMB_ANIM_H);
  if (!assets || !assets.ready || revealFrac <= 0.005) return;

  const r = Math.max(0, Math.min(1, revealFrac));
  if (assets.skelField && assets.skelField.indices.length > 0) {
    // True geodesic line-tracing from center point along actual wireframe strokes!
    paintGeodesicMaskAndSpark(assets.skelField, r, 0.06, 0.055, isGold, 0.95);
    drawMaskedEmblemLayer(ctx, EMB_ANIM_OX, assets.skeletonCanvas, 1.0);
    drawEmblemSparkLayer(ctx, EMB_ANIM_OX, 0.88);
  } else {
    ctx.save();
    ctx.globalAlpha = Math.min(1, r * 1.4);
    ctx.drawImage(assets.skeletonCanvas, EMB_ANIM_OX, 0);
    ctx.restore();
  }

  // Tiny center ignition spark on initial appearance
  if (r < 0.25) {
    const { cx, cy } = assets.bbox;
    const sparkA = (1 - r / 0.25) * 0.72;
    const g = ctx.createRadialGradient(EMB_ANIM_OX + cx, cy, 2, EMB_ANIM_OX + cx, cy, 34);
    g.addColorStop(0, `rgba(255,255,255,${sparkA.toFixed(3)})`);
    g.addColorStop(0.45, isGold ? `rgba(255,175,30,${(sparkA * 0.75).toFixed(3)})` : `rgba(255,28,92,${(sparkA * 0.75).toFixed(3)})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(EMB_ANIM_OX + cx - 38, cy - 38, 76, 76);
  }
}

function renderEmblemFromSkeleton(ctx, assets, growFrac, whiteBlend, isGold) {
  ctx.clearRect(0, 0, EMB_ANIM_W, EMB_ANIM_H);
  if (!assets || !assets.ready) return;

  // 1. Keep full already-traced skeleton wireframe visible underneath/ahead while filling!
  const skelAlpha = whiteBlend >= 0.99 ? 0 : (1 - whiteBlend * 0.95) * 0.94;
  if (skelAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = skelAlpha;
    ctx.drawImage(assets.skeletonCanvas, EMB_ANIM_OX, 0);
    ctx.restore();
  }

  // 2. Geodesic interior fill pouring outward from the center point along the emblem geometry!
  if (growFrac > 0.01 && whiteBlend < 0.99) {
    const neonAlpha = 1 - whiteBlend * 0.95;
    if (assets.fillField && assets.fillField.indices.length > 0) {
      const gf = Math.max(0, Math.min(1, growFrac));
      paintGeodesicMaskAndSpark(assets.fillField, gf, 0.08, 0.06, isGold, gf < 0.97 ? 0.85 : 0);
      drawMaskedEmblemLayer(ctx, EMB_ANIM_OX, assets.neonGrowCanvas, neonAlpha);
      if (gf < 0.97) {
        drawEmblemSparkLayer(ctx, EMB_ANIM_OX, 0.72 * neonAlpha);
      }
    } else {
      ctx.save();
      ctx.globalAlpha = growFrac * neonAlpha;
      ctx.drawImage(assets.neonGrowCanvas, EMB_ANIM_OX, 0);
      ctx.restore();
    }
  }

  // 3. Snap cleanly into razor-sharp pure luminous white final emblem with neon rim!
  if (whiteBlend > 0.01) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, whiteBlend);
    ctx.drawImage(assets.finalCanvas, EMB_ANIM_OX, 0);
    ctx.restore();
  }
}

    // (Decade buildup intentionally stays 100% blank — no vertical guide line!)

function renderDecadeBarcodeFlyIn(ctx, assets, flyFrac, whiteBlend, isGold) {
  ctx.clearRect(0, 0, EMB_ANIM_W, EMB_ANIM_H);
  if (!assets || !assets.ready) return;

  const slices = assets.barcodeSlices || [];
  if (slices.length === 0) {
    ctx.save();
    ctx.globalAlpha = Math.max(flyFrac, whiteBlend);
    ctx.drawImage(assets.finalCanvas, EMB_ANIM_OX, 0);
    ctx.restore();
    return;
  }

  // Draw flying barcode blocks while assembling (before pure crisp finalCanvas takes over)
  if (whiteBlend < 0.99) {
    const blockAlphaBase = 1 - whiteBlend * 0.9;
    const trailColA = isGold ? "255, 196, 40" : "255, 22, 108";
    const trailColB = isGold ? "255, 240, 140" : "0, 242, 255";

    for (let i = 0; i < slices.length; i++) {
      const s = slices[i];
      const localP = Math.max(0, Math.min(1, (flyFrac - s.delay) / (1 - 0.34)));
      if (localP <= 0.01) continue;

      const ease = easeOutCubic(localP);
      const offsetX = s.startOffsetX * (1 - ease);
      const offsetY = s.yJitter * (1 - ease);
      const dx = EMB_ANIM_OX + s.sx + offsetX;
      const dy = offsetY;

      // Horizontal barcode speed-trail streak behind flying block
      if (localP < 0.92) {
        const trailLen = Math.abs(offsetX) * 0.55 + 16;
        const tx0 = s.fromLeft ? dx - trailLen : dx + s.sw;
        const tx1 = s.fromLeft ? dx + s.sw : dx + s.sw + trailLen;
        const tg = ctx.createLinearGradient(tx0, 0, tx1, 0);
        const col = i % 3 === 0 ? trailColB : trailColA;
        if (s.fromLeft) {
          tg.addColorStop(0, `rgba(${col}, 0)`);
          tg.addColorStop(1, `rgba(${col}, ${((1 - localP) * 0.52 * blockAlphaBase).toFixed(3)})`);
        } else {
          tg.addColorStop(0, `rgba(${col}, ${((1 - localP) * 0.52 * blockAlphaBase).toFixed(3)})`);
          tg.addColorStop(1, `rgba(${col}, 0)`);
        }
        ctx.fillStyle = tg;
        ctx.fillRect(Math.min(tx0, tx1), assets.bbox.minY + 12, trailLen, Math.max(20, assets.bbox.maxY - assets.bbox.minY - 24));
      }

      // Draw real vertical barcode slice from Decade's upright emblem!
      ctx.save();
      ctx.globalAlpha = Math.min(1, localP * 2.2) * blockAlphaBase;
      ctx.drawImage(
        assets.finalCanvas,
        s.sx, 0, s.sw, 512,
        dx, dy, s.sw, 512
      );
      ctx.restore();

      // Crisp vertical snap glint right when each barcode block locks into place
      if (localP > 0.86 && localP < 1.0) {
        const snapA = (1 - Math.abs(localP - 0.93) / 0.07) * 0.65 * blockAlphaBase;
        if (snapA > 0.02) {
          ctx.fillStyle = `rgba(255,255,255,${snapA.toFixed(3)})`;
          ctx.fillRect(EMB_ANIM_OX + s.sx + s.sw * 0.5 - 2, assets.bbox.minY - 6, 4, (assets.bbox.maxY - assets.bbox.minY) + 12);
        }
      }
    }
  }

  // Final crisp assembled Decade barcode emblem!
  if (whiteBlend > 0.01) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, whiteBlend);
    ctx.drawImage(assets.finalCanvas, EMB_ANIM_OX, 0);
    ctx.restore();
  }
}

/**
 * Single Driver 3D Hologram Rig — mounted once on Center Base Driver and once on Right-Hip Holstered Core!
 * Identical visual language for both Base and Complete right-hip triggers.
 */
class DriverHologramRig {
  constructor(name = "driver_holo_rig") {
    this.group = new THREE.Group();
    this.group.name = name;
    this.group.visible = false;

    this.phase = "idle"; // "idle" | "inserted" | "buildup" | "climax"
    this.phaseTime = 0;
    this.totalTime = 0;
    this.buildupDur = 1.8;
    this.climaxDur = 2.6;
    this.meta = null;
    this.quality = "standard"; // "lite" | "standard" | "cinema"

    // 1. Horizontal Glassy Holographic Text Banner (KAMENRIDE / FINAL ATTACKRIDE / FINAL FORMRIDE...)
    this.hudCanvas = document.createElement("canvas");
    this.hudCanvas.width = 1024;
    this.hudCanvas.height = 256;
    this.hudCtx = this.hudCanvas.getContext("2d");
    this.hudTex = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTex.colorSpace = THREE.SRGBColorSpace;
    this.hudMat = new THREE.MeshBasicMaterial({
      map: this.hudTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.hudMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.56, 0.64), this.hudMat);
    this.hudMesh.position.set(0, 0, 0.16);
    this.hudMesh.renderOrder = 32;
    this.group.add(this.hudMesh);

    // 2. Single Coplanar Dual-Ring Canvas (1024x1024):
    //    Ring 1 (inner, CW sweep on insert) + clean concentric gap + Ring 2 (outer, CCW sweep on close-slam!)
    //    Strictly ONE plane so the two concentric rings NEVER stack/blur into double layers!
    this.wheelCanvas = document.createElement("canvas");
    this.wheelCanvas.width = 1024;
    this.wheelCanvas.height = 1024;
    this.wheelCtx = this.wheelCanvas.getContext("2d");
    this.wheelTex = new THREE.CanvasTexture(this.wheelCanvas);
    this.wheelTex.colorSpace = THREE.SRGBColorSpace;
    this.wheelTex.anisotropy = 4;
    this.wheelMat = new THREE.MeshBasicMaterial({
      map: this.wheelTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.wheelMesh = new THREE.Mesh(new THREE.PlaneGeometry(5.10, 5.10), this.wheelMat);
    this.wheelMesh.position.set(0, 0, 0.09);
    this.wheelMesh.renderOrder = 25;
    this.group.add(this.wheelMesh);

    // 3. 12-o'clock Slot Barcode Scan Beam (during card insert)
    this.scanCanvas = document.createElement("canvas");
    this.scanCanvas.width = 256;
    this.scanCanvas.height = 256;
    this.scanCtx = this.scanCanvas.getContext("2d");
    this.scanTex = new THREE.CanvasTexture(this.scanCanvas);
    this.scanTex.colorSpace = THREE.SRGBColorSpace;
    this.scanMat = new THREE.MeshBasicMaterial({
      map: this.scanTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.scanMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.85), this.scanMat);
    this.scanMesh.position.set(0, 0.72, 0.12);
    this.scanMesh.renderOrder = 28;
    this.group.add(this.scanMesh);

    // 4. Central Lens High-Energy Core Flash + Horizontal Glint
    this.flashCanvas = document.createElement("canvas");
    this.flashCanvas.width = 512;
    this.flashCanvas.height = 512;
    this.flashCtx = this.flashCanvas.getContext("2d");
    this.flashTex = new THREE.CanvasTexture(this.flashCanvas);
    this.flashTex.colorSpace = THREE.SRGBColorSpace;
    this.flashMat = new THREE.MeshBasicMaterial({
      map: this.flashTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.8), this.flashMat);
    this.flashMesh.position.set(0, 0, 0.22);
    this.flashMesh.renderOrder = 36;
    this.group.add(this.flashMesh);

    // 5. 3D Pop-Out Rider Emblem (extracted from card.backThumb)
    this.emblemMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.emblemMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.76, 1.76), this.emblemMat);
    this.emblemMesh.position.set(0, 0, 0.28);
    this.emblemMesh.renderOrder = 34;
    this.group.add(this.emblemMesh);

    // Subtle additive glow clone behind emblem for genuine TV optical bloom
    this.emblemGlowMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.emblemGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 1.88), this.emblemGlowMat);
    this.emblemGlowMesh.position.set(0, 0, 0.25);
    this.emblemGlowMesh.renderOrder = 33;
    this.group.add(this.emblemGlowMesh);

    // 6. Climax Emblem Caption Overlay (FAR bottom dual-line / FFR center dual-line)
    this.capCanvas = document.createElement("canvas");
    this.capCanvas.width = 1024;
    this.capCanvas.height = 256;
    this.capCtx = this.capCanvas.getContext("2d");
    this.capTex = new THREE.CanvasTexture(this.capCanvas);
    this.capTex.colorSpace = THREE.SRGBColorSpace;
    this.capMat = new THREE.MeshBasicMaterial({
      map: this.capTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.capMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 0.59), this.capMat);
    this.capMesh.position.set(0, -0.58, 0.36);
    this.capMesh.renderOrder = 38;
    this.group.add(this.capMesh);

    // 7. Concentric Holographic Ripple Rings (Video 2 KAMENRIDE / ATTACKRIDE climax)
    this.ripples = [];
    const ringGeo = new THREE.RingGeometry(0.955, 1.0, 64);
    for (let i = 0; i < 3; i++) {
      const rm = new THREE.MeshBasicMaterial({
        color: 0xffd6e6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const mesh = new THREE.Mesh(ringGeo, rm);
      mesh.position.set(0, 0, 0.24 + i * 0.015);
      mesh.renderOrder = 31;
      this.group.add(mesh);
      this.ripples.push({ mesh, mat: rm });
    }

    // 8. Phase 3 Extension: FAR 3D Floating Energy Card Queue Tunnel + Attack Ride Micro-VFX
    this.farTunnelGroup = new THREE.Group();
    this.farTunnelGroup.visible = false;
    this.group.add(this.farTunnelGroup);
    this.farCards = [];
    this._buildFarTunnel();

    this.attackFxCanvas = document.createElement("canvas");
    this.attackFxCanvas.width = 512;
    this.attackFxCanvas.height = 512;
    this.attackFxCtx = this.attackFxCanvas.getContext("2d");
    this.attackFxTex = new THREE.CanvasTexture(this.attackFxCanvas);
    this.attackFxTex.colorSpace = THREE.SRGBColorSpace;
    this.attackFxMat = new THREE.MeshBasicMaterial({
      map: this.attackFxTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.attackFxMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), this.attackFxMat);
    this.attackFxMesh.position.set(0, 0, 0.30);
    this.attackFxMesh.renderOrder = 35;
    this.group.add(this.attackFxMesh);

    // 9. Standard Tier Emblem Animation Canvas (768x512 -> extra left/right runway for Decade barcode fly-in!)
    this.emblemAnimCanvas = document.createElement("canvas");
    this.emblemAnimCanvas.width = EMB_ANIM_W;
    this.emblemAnimCanvas.height = EMB_ANIM_H;
    this.emblemAnimCtx = this.emblemAnimCanvas.getContext("2d");
    this.emblemAnimTex = new THREE.CanvasTexture(this.emblemAnimCanvas);
    this.emblemAnimTex.colorSpace = THREE.SRGBColorSpace;
    this.emblemAnimTex.anisotropy = 4;
    this.emblemAnimMat = new THREE.MeshBasicMaterial({
      map: this.emblemAnimTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    // Width is 1.5x emblemMesh so the centered 512px region aligns 1:1 with the 1.76x1.76 emblem plane!
    this.emblemAnimMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.76 * (EMB_ANIM_W / 512), 1.76), this.emblemAnimMat);
    this.emblemAnimMesh.position.set(0, 0, 0.28);
    this.emblemAnimMesh.renderOrder = 34;
    this.emblemAnimMesh.visible = false;
    this.group.add(this.emblemAnimMesh);

    this.emblemAssets = null;
    this._lastHudSig = "";
    this._flashColorKey = "";
    this._ccwSweepFrac = 0;
    this._skelRevealFrac = 0;
    this._skelStartFrac = 0;
  }

  _buildFarTunnel() {
    // 8 translucent luminous golden/magenta holographic cards extending outward along +Z
    const cardGeo = new THREE.PlaneGeometry(1.06, 1.54);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd466,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const frame = new THREE.Mesh(cardGeo, mat);
      frame.renderOrder = 22;

      // Crisp border outline around each floating tunnel card
      const edges = new THREE.EdgesGeometry(cardGeo);
      const lineMat = new THREE.LineBasicMaterial({
        color: 0xffe880,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        toneMapped: false
      });
      const border = new THREE.LineSegments(edges, lineMat);
      frame.add(border);

      this.farTunnelGroup.add(frame);
      this.farCards.push({ mesh: frame, mat, lineMat, index: i });
    }
  }

  _paintFlashTexture(mode) {
    if (this._flashColorKey === mode) return;
    this._flashColorKey = mode;
    const ctx = this.flashCtx;
    const S = 512;
    const cx = S / 2;
    const cy = S / 2;
    ctx.clearRect(0, 0, S, S);

    const isGreen = mode === "ffr_green";
    const isGold = mode === "gold";

    // Radial soft core bloom
    const rad = ctx.createRadialGradient(cx, cy, 8, cx, cy, S * 0.48);
    rad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    if (isGreen) {
      rad.addColorStop(0.22, "rgba(170, 255, 195, 0.90)");
      rad.addColorStop(0.52, "rgba(34, 230, 95, 0.42)");
      rad.addColorStop(1, "rgba(0, 180, 60, 0)");
    } else if (isGold) {
      rad.addColorStop(0.22, "rgba(255, 240, 150, 0.92)");
      rad.addColorStop(0.52, "rgba(255, 150, 20, 0.42)");
      rad.addColorStop(1, "rgba(255, 100, 0, 0)");
    } else {
      rad.addColorStop(0.22, "rgba(255, 170, 200, 0.90)");
      rad.addColorStop(0.52, "rgba(235, 12, 76, 0.44)");
      rad.addColorStop(1, "rgba(200, 0, 56, 0)");
    }
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, S, S);

    // Crisp horizontal anamorphic glint across lens & grips
    const hg = ctx.createLinearGradient(0, cy, S, cy);
    hg.addColorStop(0, "rgba(255,255,255,0)");
    hg.addColorStop(0.35, isGreen ? "rgba(110,255,150,0.45)" : isGold ? "rgba(255,200,80,0.50)" : "rgba(255,110,150,0.45)");
    hg.addColorStop(0.5, "rgba(255,255,255,0.95)");
    hg.addColorStop(0.65, isGreen ? "rgba(110,255,150,0.45)" : isGold ? "rgba(255,200,80,0.50)" : "rgba(255,110,150,0.45)");
    hg.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = hg;
    ctx.fillRect(0, cy - 10, S, 20);

    this.flashTex.needsUpdate = true;
  }

  _drawHudBanner(revealFrac, showSubtitle) {
    if (!this.meta) return;
    const sig = `${this.meta.bannerText}|${this.meta.secondaryText}|${Math.round(revealFrac * 40)}|${showSubtitle ? 1 : 0}`;
    if (sig === this._lastHudSig) return;
    this._lastHudSig = sig;

    const ctx = this.hudCtx;
    const W = this.hudCanvas.width;
    const H = this.hudCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const isGold = this.meta.theme === "gold";
    const barH = 82;
    const barY = 58;
    const fullW = 910;
    const curW = Math.max(46, fullW * Math.max(0.05, Math.min(1, revealFrac)));
    const barX = (W - curW) / 2;

    ctx.save();
    // Clip reveal horizontally from center outward (matching Video 2 d_00 -> d_01!)
    ctx.beginPath();
    ctx.rect(barX - 8, barY - 14, curW + 16, barH + 28);
    ctx.clip();

    // Translucent glass strip fill with subtle dark backing for razor contrast on Classic white casing
    const bgGrad = ctx.createLinearGradient(0, barY, 0, barY + barH);
    if (isGold) {
      bgGrad.addColorStop(0, "rgba(42, 24, 4, 0.62)");
      bgGrad.addColorStop(0.5, "rgba(135, 78, 4, 0.56)");
      bgGrad.addColorStop(1, "rgba(42, 24, 4, 0.62)");
    } else {
      bgGrad.addColorStop(0, "rgba(48, 4, 18, 0.64)");
      bgGrad.addColorStop(0.5, "rgba(165, 4, 46, 0.54)");
      bgGrad.addColorStop(1, "rgba(48, 4, 18, 0.64)");
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect((W - fullW) / 2, barY, fullW, barH);

    // Crisp glowing top & bottom rail borders
    const strokeCol = isGold ? "#ffe45e" : "#ff1f5e";
    const glowCol = isGold ? "#ff9d00" : "#ff0048";
    ctx.shadowColor = glowCol;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 4;
    ctx.strokeRect((W - fullW) / 2 + 2, barY + 2, fullW - 4, barH - 4);

    // Inner subtle hairline highlight
    ctx.shadowBlur = 0;
    ctx.strokeStyle = isGold ? "rgba(255, 250, 210, 0.45)" : "rgba(255, 180, 205, 0.36)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect((W - fullW) / 2 + 8, barY + 7, fullW - 16, barH - 14);

    // Wide futuristic geometric sans-serif HUD label
    const txt = this.meta.bannerText;
    const fontSize = txt.length > 20 ? 38 : txt.length > 14 ? 52 : 62;
    ctx.font = `700 ${fontSize}px "Orbitron", "Eurostile", "Segoe UI", "Arial Narrow", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = glowCol;
    ctx.shadowBlur = 16;
    ctx.fillStyle = isGold ? "#fff49c" : "#ff4478";

    // Stretch text slightly wide for authentic Decade TV HUD proportions
    ctx.save();
    ctx.translate(W / 2, barY + barH / 2 + 2);
    const measured = ctx.measureText(txt).width;
    const targetTextW = fullW - 56;
    const sx = measured > 10 ? Math.min(1.38, targetTextW / measured) : 1;
    ctx.scale(sx, 0.94);
    ctx.fillText(txt, 0, 0);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = isGold ? "rgba(255,255,235,0.82)" : "rgba(255,190,210,0.72)";
    ctx.strokeText(txt, 0, 0);
    ctx.restore();

    ctx.restore();

    // Italic white luminous subtitle ("MASKED RIDER AGITO" / "MASKED RIDER HIBIKI") beneath bar when shifted up
    if (showSubtitle && this.meta.secondaryText) {
      ctx.save();
      ctx.font = `italic 800 32px "Segoe UI", "Arial", sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      // Subtle dark outline so subtitle remains sharp over white Classic bezel & green LED
      ctx.lineWidth = 6;
      ctx.strokeStyle = "rgba(10, 6, 12, 0.78)";
      ctx.strokeText(this.meta.secondaryText, (W - fullW) / 2 + 12, barY + barH + 10);
      ctx.shadowColor = isGold ? "rgba(255, 185, 30, 0.92)" : "rgba(255, 90, 145, 0.92)";
      ctx.shadowBlur = 10;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(this.meta.secondaryText, (W - fullW) / 2 + 12, barY + barH + 10);
      ctx.restore();
    }

    this.hudTex.needsUpdate = true;
  }

  _drawClimaxCaption() {
    if (!this.meta) return;
    const ctx = this.capCtx;
    const W = this.capCanvas.width;
    const H = this.capCanvas.height;
    ctx.clearRect(0, 0, W, H);

    const isFfr = this.meta.prefixType === "ffr" || this.meta.prefixType === "fkaf";
    const isFar = this.meta.prefixType === "far";
    if (!isFfr && !isFar) {
      this.capTex.needsUpdate = true;
      return;
    }

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (isFfr) {
      // Exact FFR video layout (f06_t016.00s.jpg & m02_t389.30s.jpg):
      // Line 1: Bold bright white-gold FFR Card Name (e.g. "KUUGA GOURAM" or "ALL RIDER")
      // Line 2: Amber-gold "FINAL FORMRIDE"
      const line1 = this.meta.climaxPrimary;
      const line2 = this.meta.climaxSecondary;
      const f1 = line1.length > 15 ? 64 : line1.length > 11 ? 76 : 88;

      ctx.font = `900 ${f1}px "Segoe UI", "Impact", "Arial Black", sans-serif`;
      // Crisp dark contrast rim behind gold text so it reads cleanly over the bright emblem & white casing
      ctx.lineWidth = 10;
      ctx.strokeStyle = "rgba(38, 16, 0, 0.82)";
      ctx.strokeText(line1, W / 2, 92, W - 40);
      ctx.shadowColor = "rgba(255, 145, 0, 0.95)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#fffbe0";
      ctx.fillText(line1, W / 2, 92, W - 40);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#ffd038";
      ctx.strokeText(line1, W / 2, 92, W - 40);

      const f2 = line2.length > 18 ? 34 : 46;
      ctx.font = `800 ${f2}px "Segoe UI", "Arial", sans-serif`;
      ctx.lineWidth = 8;
      ctx.strokeStyle = "rgba(38, 16, 0, 0.82)";
      ctx.strokeText(line2, W / 2, 178, W - 60);
      ctx.shadowColor = "rgba(255, 120, 0, 0.92)";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#ffd84d";
      ctx.fillText(line2, W / 2, 178, W - 60);
    } else if (isFar) {
      // Exact Video 1 layout (d_07_t2.90s.jpg):
      // Line 1: "MASKED RIDER  AGITO" (smaller italic prefix + bold big rider name)
      // Line 2: "FINAL ATTACKRIDE" (amber gold)
      ctx.shadowColor = "rgba(255, 150, 0, 0.95)";
      ctx.shadowBlur = 18;
      ctx.fillStyle = "#fff9cc";
      ctx.font = `800 32px "Segoe UI", sans-serif`;
      const prefixW = ctx.measureText("MASKED RIDER ").width;
      ctx.font = `900 74px "Segoe UI", "Arial Black", sans-serif`;
      const nameW = ctx.measureText(this.meta.climaxPrimary).width;
      const totalW = Math.min(W - 60, prefixW + nameW);
      const startX = (W - totalW) / 2;

      ctx.textAlign = "left";
      ctx.font = `800 30px "Segoe UI", sans-serif`;
      ctx.fillStyle = "#ffe89e";
      ctx.fillText("MASKED RIDER", startX, 102);

      ctx.font = `900 72px "Segoe UI", "Arial Black", sans-serif`;
      ctx.fillStyle = "#fffdf0";
      ctx.fillText(this.meta.climaxPrimary, startX + prefixW, 92, W - startX - prefixW - 20);

      ctx.textAlign = "center";
      ctx.font = `800 44px "Segoe UI", sans-serif`;
      ctx.fillStyle = "#ffb82e";
      ctx.fillText("FINAL ATTACKRIDE", W / 2, 174);
    }

    ctx.restore();
    this.capTex.needsUpdate = true;
  }

  /**
   * Coplanar Concentric Dual-Ring Renderer (single 1024x1024 plane -> ZERO double-layer overlap!):
   * - Ring 1 (Inner): r in [0.165, 0.275], crisp flat circular edges, sweeps CLOCKWISE from 12 o'clock on insert.
   * - Clean concentric gap: r in [0.275, 0.340], strictly empty for sharp visual separation!
   * - Ring 2 (Outer): r in [0.340, 0.465], crisp flat circular edges, sweeps COUNTER-CLOCKWISE from 12 o'clock on close-slam!
   */
  _drawBarcodeWheel(sweepCW, ring1Expand, ring2SweepCCW, ring2RotCCW, isCleanGoldRing) {
    const ctx = this.wheelCtx;
    const S = this.wheelCanvas.width;
    const cx = S / 2;
    const cy = S / 2;
    const isCinema = this.quality === "cinema";
    ctx.clearRect(0, 0, S, S);

    // Non-cinema (lite / standard): remove pure circular hollow rings for FFR
    if (isCleanGoldRing && !isCinema) {
      this.wheelTex.needsUpdate = true;
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);

    // Inner hollow gold bezel rings: preserved ONLY in Cinema mode (removed in lite / standard)
    if (isCinema) {
      const rBezel1 = S * 0.132;
      const rBezel2 = S * 0.156;
      ctx.strokeStyle = "rgba(255, 175, 28, 0.90)";
      ctx.shadowColor = "#ff8800";
      ctx.shadowBlur = 12;
      ctx.lineWidth = isCleanGoldRing ? 8 : 5;
      ctx.beginPath();
      ctx.arc(0, 0, rBezel1, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 130, 10, 0.72)";
      ctx.lineWidth = isCleanGoldRing ? 12 : 4;
      ctx.beginPath();
      ctx.arc(0, 0, rBezel2 + (isCleanGoldRing ? 28 : 0), 0, Math.PI * 2);
      ctx.stroke();

      if (isCleanGoldRing) {
        ctx.strokeStyle = "rgba(255, 224, 90, 0.58)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, S * 0.255, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        this.wheelTex.needsUpdate = true;
        return;
      }
    }

    ctx.shadowBlur = 0;

    // --- RING 1 (INNER): Crisp flat-edged radial barcode ring sweeping CLOCKWISE from 12 o'clock (-PI/2) ---
    const r1In = S * (0.160 + ring1Expand * 0.012);
    const r1Out = S * (0.252 + ring1Expand * 0.028);
    const maxA1 = Math.min(Math.PI * 2, Math.max(0.04, sweepCW));

    for (const bar of RADIAL_BARS) {
      if (bar.a > maxA1) continue;
      const worldA = -Math.PI / 2 + bar.a;
      const halfW = bar.w * 0.5;
      const leadDist = maxA1 - bar.a;
      const leadBoost = maxA1 < Math.PI * 1.98 && leadDist < 0.26 ? 1.30 : 1.0;

      const grad = ctx.createRadialGradient(0, 0, r1In, 0, 0, r1Out);
      grad.addColorStop(0, `rgba(255, 224, 92, ${(0.95 * bar.bright).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(255, 148, 16, ${(0.92 * bar.bright).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 118, 8, ${(0.88 * bar.bright).toFixed(3)})`);

      ctx.fillStyle = grad;
      ctx.globalAlpha = Math.min(1, leadBoost);
      ctx.beginPath();
      ctx.arc(0, 0, r1Out, worldA - halfW, worldA + halfW);
      ctx.arc(0, 0, r1In, worldA + halfW, worldA - halfW, true);
      ctx.closePath();
      ctx.fill();
    }

    // --- RING 2 (OUTER, SAME PLANE): Clean gap -> sweeps COUNTER-CLOCKWISE from 12 o'clock on close-slam! ---
    // In lite / standard: ZERO rotation (effRot2 = 0) and NO inner guide arc stroke — pure CCW growth matching Ring 1!
    if (ring2SweepCCW > 0.02) {
      const r2In = S * (0.335 + ring1Expand * 0.022);
      const r2Out = S * (0.455 + ring1Expand * 0.028);
      const maxA2 = Math.min(Math.PI * 2, ring2SweepCCW);
      const effRot2 = isCinema ? ring2RotCCW : 0;

      // Subtle glowing inner guide arc kept ONLY in Cinema mode
      if (isCinema) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 185, 42, 0.62)";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(0, 0, r2In - 4, -Math.PI / 2 - effRot2, -Math.PI / 2 - effRot2 - maxA2, true);
        ctx.stroke();
        ctx.restore();
      }

      for (const bar of RADIAL_BARS_2) {
        if (bar.a > maxA2) continue;
        // Counter-clockwise from 12 o'clock (-PI/2 -> -PI -> -3PI/2 -> -5PI/2)
        const worldA = -Math.PI / 2 - bar.a - effRot2;
        const halfW = bar.w * 0.5;
        const leadDist = maxA2 - bar.a;
        const leadBoost = maxA2 < Math.PI * 1.98 && leadDist < 0.28 ? 1.32 : 1.0;

        const grad = ctx.createRadialGradient(0, 0, r2In, 0, 0, r2Out);
        grad.addColorStop(0, `rgba(255, 232, 112, ${(0.94 * bar.bright).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(255, 152, 18, ${(0.90 * bar.bright).toFixed(3)})`);
        grad.addColorStop(1, `rgba(255, 110, 8, ${(0.82 * bar.bright).toFixed(3)})`);

        ctx.fillStyle = grad;
        ctx.globalAlpha = Math.min(1, leadBoost);
        ctx.beginPath();
        ctx.arc(0, 0, r2Out, worldA - halfW, worldA + halfW);
        ctx.arc(0, 0, r2In, worldA + halfW, worldA - halfW, true);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.restore();
    this.wheelTex.needsUpdate = true;
  }

  _drawSlotScan(p, colorHex) {
    const ctx = this.scanCtx;
    const S = this.scanCanvas.width;
    ctx.clearRect(0, 0, S, S);
    const fade = Math.sin(Math.min(1, p) * Math.PI);
    if (fade <= 0.01) {
      this.scanTex.needsUpdate = true;
      return;
    }

    ctx.save();
    // Vertical barcode refraction strips inside 12-o'clock notch
    const isGold = colorHex === "gold";
    const colA = isGold ? "255, 210, 60" : "255, 30, 90";
    const colB = isGold ? "255, 130, 10" : "0, 240, 210";

    for (let i = 0; i < 11; i++) {
      const x = 36 + i * 18;
      const bw = i % 3 === 0 ? 7 : 3;
      const alpha = fade * (0.28 + 0.45 * (0.5 + 0.5 * Math.sin(p * 14 + i * 1.3)));
      ctx.fillStyle = `rgba(${i % 4 === 0 ? colB : colA}, ${alpha.toFixed(3)})`;
      ctx.fillRect(x, 26 + p * 75, bw, 135 * (1 - p * 0.35));
    }

    // Crisp horizontal optical reader scanline sweeping downward
    const sy = 24 + p * 190;
    const lg = ctx.createLinearGradient(12, sy, S - 12, sy);
    lg.addColorStop(0, `rgba(${colA}, 0)`);
    lg.addColorStop(0.5, `rgba(255, 255, 255, ${(0.95 * fade).toFixed(3)})`);
    lg.addColorStop(1, `rgba(${colA}, 0)`);
    ctx.fillStyle = lg;
    ctx.fillRect(12, sy - 4, S - 24, 8);
    ctx.restore();
    this.scanTex.needsUpdate = true;
  }

  _drawAttackMicroFx(p, rawName, coreColor) {
    const ctx = this.attackFxCtx;
    const S = this.attackFxCanvas.width;
    const cx = S / 2;
    const cy = S / 2;
    ctx.clearRect(0, 0, S, S);

    const fade = Math.max(0, 1 - p);
    if (fade <= 0.01) {
      this.attackFxTex.needsUpdate = true;
      return;
    }

    ctx.save();
    ctx.translate(cx, cy);

    if (rawName.includes("SLASH") || rawName.includes("REKKA") || rawName.includes("BLADE")) {
      // Sweeping diagonal neon slash arc
      const arcStart = -Math.PI * 0.78 + p * 0.65;
      const arcEnd = arcStart + Math.PI * 0.72 * (1 - p * 0.35);
      ctx.rotate(-0.28);
      ctx.strokeStyle = `rgba(255, 45, 118, ${(fade * 0.92).toFixed(3)})`;
      ctx.shadowColor = "#ff006e";
      ctx.shadowBlur = 24;
      ctx.lineWidth = 18 * fade + 3;
      ctx.beginPath();
      ctx.arc(0, 0, 168 + p * 46, arcStart, arcEnd);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 255, 255, ${(fade * 0.95).toFixed(3)})`;
      ctx.lineWidth = 5 * fade + 1;
      ctx.beginPath();
      ctx.arc(0, 0, 168 + p * 46, arcStart + 0.08, arcEnd - 0.08);
      ctx.stroke();
    } else if (rawName.includes("BLAST") || rawName.includes("GIGANT") || rawName.includes("BASSHAR")) {
      // Focused multi-ray energy barrage bursts
      const rays = 8;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + 0.2;
        const r0 = 56 + p * 120;
        const r1 = r0 + 68 * fade;
        ctx.strokeStyle = i % 2 === 0
          ? `rgba(0, 245, 255, ${(fade * 0.9).toFixed(3)})`
          : `rgba(255, 30, 105, ${(fade * 0.9).toFixed(3)})`;
        ctx.lineWidth = 6 * fade + 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }
    } else if (rawName.includes("INVISIBLE")) {
      // Optical refraction stealth ripples
      for (let k = 0; k < 3; k++) {
        const rp = (p + k * 0.22) % 1;
        ctx.strokeStyle = `rgba(0, 245, 255, ${((1 - rp) * fade * 0.72).toFixed(3)})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([14, 10]);
        ctx.beginPath();
        ctx.arc(0, 0, 62 + rp * 165, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (rawName.includes("ILLUSION") || rawName.includes("CLOCK UP") || rawName.includes("MACH")) {
      // CMY / speed-ring triple offset afterimage frames
      const offsets = [
        { dx: -44 * (1 - p), col: `rgba(0, 245, 255, ${(fade * 0.65).toFixed(3)})` },
        { dx: 44 * (1 - p), col: `rgba(255, 230, 0, ${(fade * 0.65).toFixed(3)})` },
        { dx: 0, col: `rgba(255, 0, 110, ${(fade * 0.75).toFixed(3)})` }
      ];
      for (const o of offsets) {
        ctx.strokeStyle = o.col;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(o.dx, 0, 126 + p * 54, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      // Generic crisp kinetic accent arc in rider coreColor
      ctx.strokeStyle = coreColor || "#ff1a66";
      ctx.globalAlpha = fade * 0.75;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, 125 + p * 75, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
    this.attackFxTex.needsUpdate = true;
  }

  setQuality(q) {
    this.quality = q === "lite" || q === "cinema" ? q : "standard";
  }

  clear() {
    this.phase = "idle";
    this.phaseTime = 0;
    this.totalTime = 0;
    this.meta = null;
    this.group.visible = false;
    this.hudMat.opacity = 0;
    this.wheelMat.opacity = 0;
    this.scanMat.opacity = 0;
    this.flashMat.opacity = 0;
    this.emblemMat.opacity = 0;
    this.emblemGlowMat.opacity = 0;
    this.capMat.opacity = 0;
    this.attackFxMat.opacity = 0;
    this.emblemAnimMat.opacity = 0;
    this.emblemAnimMesh.visible = false;
    this.emblemAssets = null;
    this.farTunnelGroup.visible = false;
    this._ccwSweepFrac = 0;
    this._skelRevealFrac = 0;
    this._skelStartFrac = 0;
    for (const r of this.ripples) r.mat.opacity = 0;
  }

  onCardInsert(card) {
    this.meta = resolveCardHudMeta(card);
    this.phase = "inserted";
    this.phaseTime = 0;
    this.totalTime = 0;
    this._lastHudSig = "";
    this.group.visible = true;

    // Reset climax-only layers
    this.emblemMat.opacity = 0;
    this.emblemGlowMat.opacity = 0;
    this.capMat.opacity = 0;
    this.attackFxMat.opacity = 0;
    this.emblemAnimMat.opacity = 0;
    this.emblemAnimMesh.visible = false;
    this.emblemAssets = null;
    this.farTunnelGroup.visible = false;
    this._ccwSweepFrac = 0;
    this._skelRevealFrac = 0;
    this._skelStartFrac = 0;
    for (const r of this.ripples) r.mat.opacity = 0;

    // Pre-extract real Rider Emblem + skeleton + Decade barcode strips while standby plays!
    const emblemStyle = this.meta.theme === "gold" ? "gold" : "crimson";
    getEmblemAssets(this.meta.backThumb, emblemStyle, this.meta.coreColor).then((assets) => {
      if (!this.meta || this.meta.backThumb !== (card && card.backThumb ? card.backThumb : "")) return;
      this.emblemAssets = assets;
      this.emblemMat.map = assets.finalTex;
      this.emblemMat.needsUpdate = true;
      this.emblemGlowMat.map = assets.finalTex;
      this.emblemGlowMat.needsUpdate = true;
    });

    // Also pre-load card front texture for FAR 3D energy card tunnel
    if (this.meta.prefixType === "far" || this.meta.prefixType === "fkaf") {
      if (this.meta.thumb) {
        loadImgCached(this.meta.thumb).then((img) => {
          if (!img) return;
          const t = new THREE.Texture(img);
          t.colorSpace = THREE.SRGBColorSpace;
          t.needsUpdate = true;
          for (const fc of this.farCards) {
            fc.mat.map = t;
            fc.mat.needsUpdate = true;
          }
        });
      }
    }

    this._paintFlashTexture(
      this.meta.prefixType === "ffr" ? "ffr_green" : this.meta.theme === "gold" ? "gold" : "crimson"
    );
    this._drawHudBanner(0.08, false);
    this._drawClimaxCaption();
  }

  onCloseBuildup(card, durationSec = 1.6) {
    if (!this.meta || (card && this.meta.rawName !== String(card.cardName || "").toUpperCase())) {
      this.onCardInsert(card);
    }
    this.phase = "buildup";
    this.phaseTime = 0;
    this.buildupDur = Math.max(0.35, durationSec);
    this.group.visible = true;
  }

  onClimax(card) {
    if (!this.meta || (card && this.meta.rawName !== String(card.cardName || "").toUpperCase())) {
      this.onCardInsert(card);
    }
    this.phase = "climax";
    this.phaseTime = 0;
    this._skelStartFrac = Math.max(0, Math.min(1, this._skelRevealFrac || 0));
    const isFarOrFfr = this.meta.prefixType === "far" || this.meta.prefixType === "ffr" || this.meta.prefixType === "fkaf";
    if (this.quality === "standard") {
      // Unhurried, proud display duration in Standard mode ("符号时长可以久一点，没必要那么快结束")
      this.climaxDur = isFarOrFfr ? 5.20 : 4.60;
    } else {
      this.climaxDur = isFarOrFfr ? 2.85 : 2.15;
    }
    this.group.visible = true;
    this._drawClimaxCaption();
  }

  update(dt, tSec) {
    if (this.phase === "idle" || !this.meta) return;
    this.phaseTime += dt;
    this.totalTime += dt;

    const pt = this.meta.prefixType;
    const isFar = pt === "far" || pt === "fkaf";
    const isFfr = pt === "ffr";
    const isGold = this.meta.theme === "gold";
    const isAttack = pt === "attack";

    // --- PHASE 1: INSERTED / STANDBY ---
    if (this.phase === "inserted") {
      // Horizontal HUD bar wipes open smoothly from center (0..0.38s) matching Video 2!
      const reveal = easeOutCubic(Math.min(1, this.phaseTime / 0.38));
      this._drawHudBanner(reveal, false);
      this.hudMesh.position.set(0, 0.0, 0.17);
      this.hudMesh.scale.setScalar(1.0);
      this.hudMat.opacity = Math.min(0.96, reveal * 1.15);

      // 12-o'clock card slot optical scan beam (0..0.72s)
      if (this.phaseTime < 0.72) {
        this._drawSlotScan(this.phaseTime / 0.72, isGold ? "gold" : "crimson");
        this.scanMat.opacity = 0.88;
      } else {
        this.scanMat.opacity = 0;
      }

      // FAR: Ring 1 sweeps clockwise from 12 o'clock (Ring 2 hidden until close-slam!)
      // FFR: clean amber-gold double concentric ring kept ONLY in Cinema mode (removed in lite / standard)
      if (isFar) {
        const sweepFrac = Math.min(1, 0.14 + (this.phaseTime / 1.35) * 0.86);
        const sweepRad = sweepFrac * Math.PI * 2.0;
        this._drawBarcodeWheel(sweepRad, 0.0, 0, 0, false);
        this.wheelMesh.scale.setScalar(0.96);
        this.wheelMat.opacity = Math.min(0.95, this.phaseTime * 3.0);
      } else if (isFfr && this.quality === "cinema") {
        this._drawBarcodeWheel(Math.PI * 2, 0.0, 0, 0, true);
        const breathe = 0.96 + 0.025 * Math.sin(tSec * 6.0);
        this.wheelMesh.scale.setScalar(breathe);
        this.wheelMat.opacity = Math.min(0.84, this.phaseTime * 2.8);
      } else {
        this.wheelMat.opacity = 0;
      }

      this.emblemAnimMat.opacity = 0;
      this.emblemAnimMesh.visible = false;

      // Subtle core lens glint on card-in
      if (this.phaseTime < 0.35) {
        this.flashMat.opacity = (1 - this.phaseTime / 0.35) * 0.42;
        this.flashMesh.scale.setScalar(0.55 + this.phaseTime * 0.8);
      } else {
        this.flashMat.opacity = 0;
      }
      return;
    }

    // --- PHASE 2: CLOSE-SLAM & BUILDUP ---
    if (this.phase === "buildup") {
      const p = Math.min(1, this.phaseTime / this.buildupDur);
      const slideP = easeOutCubic(Math.min(1, this.phaseTime / 0.34));

      // HUD bar glides smoothly upward above top bezel & green LED, revealing italic white "MASKED RIDER <NAME>"!
      this._drawHudBanner(1.0, slideP > 0.35);
      this.hudMesh.position.set(0, slideP * 0.82, 0.19);
      this.hudMesh.scale.setScalar(1.0 - slideP * 0.08);
      this.hudMat.opacity = 0.96;
      this.scanMat.opacity = 0;

      // Instant close-slam core lens flash (crisp & fast so it never washes out the emblem!)
      if (this.phaseTime < 0.34) {
        const fp = this.phaseTime / 0.34;
        const bell = Math.sin(fp * Math.PI);
        this.flashMat.opacity = bell * (isFfr ? 0.72 : 0.66);
        this.flashMesh.scale.setScalar(0.62 + fp * 0.58);
      } else {
        this.flashMat.opacity = 0.08 * (0.5 + 0.5 * Math.sin(tSec * 14));
        this.flashMesh.scale.setScalar(0.68);
      }

      // FAR: Coplanar Ring 1 (full 360° inner) + Ring 2 (outer on SAME plane) sweeps COUNTER-CLOCKWISE from 12 o'clock!
      // In lite / standard: pure CCW growth to full 360° with ZERO rotation, matching Ring 1's feel!
      if (isFar) {
        const boost = easeOutCubic(Math.min(1, this.phaseTime / 0.45));
        if (this.quality === "cinema") {
          const ccwSweep = easeOutCubic(Math.min(1, this.phaseTime / Math.max(0.75, this.buildupDur * 0.88))) * Math.PI * 1.75;
          const ccwRot = this.phaseTime * 0.22;
          this._drawBarcodeWheel(Math.PI * 2, boost * 0.65, ccwSweep, ccwRot, false);
        } else {
          const ccwFrac = Math.min(1, 0.08 + (this.phaseTime / Math.max(0.75, this.buildupDur * 0.88)) * 0.92);
          this._ccwSweepFrac = ccwFrac;
          this._drawBarcodeWheel(Math.PI * 2, boost * 0.55, ccwFrac * Math.PI * 2.0, 0, false);
        }
        this.wheelMesh.scale.setScalar(0.96 + boost * 0.06);
        this.wheelMat.opacity = 0.95;
      } else if (isFfr && this.quality === "cinema") {
        this._drawBarcodeWheel(Math.PI * 2, 0.4, 0, 0, true);
        this.wheelMesh.scale.setScalar(0.98 + p * 0.08);
        this.wheelMat.opacity = 0.86;
      } else {
        this.wheelMat.opacity = 0;
      }

      // Standard tier (Ref video 43407968393 rows 1-2):
      // - Non-Decade Riders: Pure neon wireframe skeleton traces organically along real lines from center!
      // - Decade Special: completely blank during buildup until vertical barcode strips fly in on climax!
      if (this.quality === "standard" && this.emblemAssets && this.emblemAssets.ready) {
        const isDecade = this.emblemAssets.isDecadeBarcode;
        const skScale = (this.meta.isAllRiderFfr ? 1.40 : isFfr ? 1.18 : isFar ? 1.02 : 0.92);
        if (isDecade) {
          this.emblemAnimCtx.clearRect(0, 0, EMB_ANIM_W, EMB_ANIM_H);
          this.emblemAnimMat.opacity = 0;
          this.emblemAnimMesh.visible = false;
        } else {
          const revealFrac = smoothstep(0.06, 0.94, p);
          this._skelRevealFrac = revealFrac;
          renderSkeletonReveal(this.emblemAnimCtx, this.emblemAssets, revealFrac, isGold);
          this.emblemAnimTex.needsUpdate = true;
          this.emblemAnimMesh.position.set(0, isFar ? 0.06 : 0.0, 0.26);
          this.emblemAnimMesh.scale.setScalar(skScale);
          this.emblemAnimMesh.visible = revealFrac > 0.01;
          this.emblemAnimMat.opacity = Math.min(0.98, revealFrac * 1.6);
        }
        // Keep static emblem hidden during Standard buildup so only the crisp skeleton shows!
        this.emblemMat.opacity = 0;
        this.emblemGlowMat.opacity = 0;
      } else {
        this.emblemAnimMat.opacity = 0;
        this.emblemAnimMesh.visible = false;
        // Subtle preview silhouette of emblem glowing inside lens just before climax (lite / cinema)
        const preEmb = smoothstep(0.55, 1.0, p);
        if (preEmb > 0.01) {
          this.emblemMesh.position.set(0, 0, 0.06 + preEmb * 0.06);
          this.emblemMesh.scale.setScalar(0.32 + preEmb * 0.22);
          this.emblemMat.opacity = preEmb * 0.35;
        }
      }
      return;
    }

    // --- PHASE 3: CLIMAX EMBLEM POP-OUT & SIGNATURE FINISH ---
    if (this.phase === "climax") {
      const p = this.phaseTime / this.climaxDur;
      if (p >= 1) {
        this.clear();
        return;
      }

      const fadeOut = this.quality === "standard"
        ? (1 - smoothstep(0.82, 1.0, p))
        : (1 - smoothstep(0.72, 1.0, p));
      const popP = Math.min(1, this.phaseTime / 0.34);
      const popEase = easeOutBack(popP);

      // Keep top HUD bar cleanly above bezel & LED, then fade gracefully
      this._drawHudBanner(1.0, true);
      this.hudMesh.position.set(0, 0.82, 0.19);
      this.hudMesh.scale.setScalar(0.92);
      this.hudMat.opacity = 0.94 * fadeOut;

      // Crisp short climax core flash burst (0..0.28s) so the golden Rider Emblem stays sharp and never washes out!
      if (this.phaseTime < 0.28) {
        const fp = this.phaseTime / 0.28;
        this.flashMat.opacity = Math.pow(1 - fp, 1.8) * (isFfr ? 0.68 : 0.62);
        this.flashMesh.scale.setScalar(0.84 + fp * 0.72);
      } else {
        this.flashMat.opacity = 0;
      }

      // 3D Pop-Out Rider Emblem right in front of central lens!
      const baseScale = this.meta.isAllRiderFfr ? 1.44 : isFfr ? 1.24 : isFar ? 1.06 : 0.96;
      const embScale = (0.24 + (baseScale - 0.24) * popEase) * (1 + (1 - fadeOut) * 0.16);
      const embZ = 0.08 + easeOutCubic(popP) * 0.28 + Math.sin(tSec * 4.5) * 0.012;
      const embY = isFar ? 0.06 : 0.0;

      // Standard tier (Ref video 43407968393 rows 2-5):
      // - Non-Decade: True line-traced skeleton from center -> brief hold -> geodesic fill from center -> energy flare -> crisp white blink-flash -> long hold!
      // - Decade Special: Vertical barcode strips fly in from left & right -> snap together -> crisp white blink-flash -> long hold!
      if (this.quality === "standard" && this.emblemAssets && this.emblemAssets.ready) {
        const isDecade = this.emblemAssets.isDecadeBarcode;
        const stdScale = baseScale * (0.96 + 0.04 * easeOutCubic(Math.min(1, this.phaseTime / 0.55))) * (1 + (1 - fadeOut) * 0.12);
        const stdZ = 0.25 + easeOutCubic(Math.min(1, this.phaseTime / 0.55)) * 0.12 + Math.sin(tSec * 4.0) * 0.010;

        let blinkGain = 1.0;
        let haloBoost = 0.0;
        let whiteBlend = 0.0;
        let flareStart = 0.85;
        let flareEnd = 1.25;

        if (isDecade) {
          const flyDur = 0.95;
          const snapEnd = flyDur + 0.24;
          const blinkDipStart = snapEnd + 0.08;
          const blinkDipLow = blinkDipStart + 0.08;
          const blinkPeakEnd = blinkDipLow + 0.16;
          flareStart = flyDur - 0.10;
          flareEnd = snapEnd + 0.16;

          if (this.phaseTime >= blinkDipStart && this.phaseTime < blinkDipLow) {
            blinkGain = 0.32 + 0.68 * (1 - smoothstep(blinkDipStart, blinkDipLow, this.phaseTime));
          } else if (this.phaseTime >= blinkDipLow && this.phaseTime < blinkPeakEnd) {
            const bp = (this.phaseTime - blinkDipLow) / (blinkPeakEnd - blinkDipLow);
            blinkGain = 1.0;
            haloBoost = (1 - bp) * 0.68;
          }

          whiteBlend = this.phaseTime < flyDur
            ? 0
            : this.phaseTime < snapEnd
              ? smoothstep(flyDur, snapEnd, this.phaseTime)
              : 1.0;

          const flyFrac = Math.min(1, this.phaseTime / flyDur);
          renderDecadeBarcodeFlyIn(this.emblemAnimCtx, this.emblemAssets, flyFrac, whiteBlend, isGold);
        } else {
          // 1. Finish tracing skeleton along actual lines from where buildup left off
          const skStart = Math.max(0, Math.min(1, this._skelStartFrac || 0));
          const skRemDur = skStart >= 0.98 ? 0.0 : Math.max(0.22, (1 - skStart) * 0.85);
          const skHoldDur = 0.24;
          const fillStart = skRemDur + skHoldDur;
          const fillDur = 0.96;
          const fillEnd = fillStart + fillDur;
          const snapEnd = fillEnd + 0.26;
          const blinkDipStart = snapEnd + 0.08;
          const blinkDipLow = blinkDipStart + 0.08;
          const blinkPeakEnd = blinkDipLow + 0.16;
          flareStart = fillEnd - 0.10;
          flareEnd = snapEnd + 0.18;

          if (this.phaseTime < skRemDur) {
            const curSk = skStart + (1 - skStart) * (this.phaseTime / Math.max(0.01, skRemDur));
            renderSkeletonReveal(this.emblemAnimCtx, this.emblemAssets, curSk, isGold);
          } else if (this.phaseTime < fillStart) {
            // Brief dramatic hold on the completed glowing wireframe skeleton!
            renderSkeletonReveal(this.emblemAnimCtx, this.emblemAssets, 1.0, isGold);
          } else {
            const growFrac = Math.min(1, (this.phaseTime - fillStart) / fillDur);
            whiteBlend = this.phaseTime < fillEnd
              ? 0
              : this.phaseTime < snapEnd
                ? smoothstep(fillEnd, snapEnd, this.phaseTime)
                : 1.0;
            renderEmblemFromSkeleton(this.emblemAnimCtx, this.emblemAssets, growFrac, whiteBlend, isGold);
          }

          if (this.phaseTime >= blinkDipStart && this.phaseTime < blinkDipLow) {
            blinkGain = 0.32 + 0.68 * (1 - smoothstep(blinkDipStart, blinkDipLow, this.phaseTime));
          } else if (this.phaseTime >= blinkDipLow && this.phaseTime < blinkPeakEnd) {
            const bp = (this.phaseTime - blinkDipLow) / (blinkPeakEnd - blinkDipLow);
            blinkGain = 1.0;
            haloBoost = (1 - bp) * 0.68;
          }
        }

        this.emblemAnimTex.needsUpdate = true;
        this.emblemAnimMesh.position.set(0, embY, stdZ);
        this.emblemAnimMesh.scale.setScalar(stdScale);
        this.emblemAnimMesh.visible = true;
        this.emblemAnimMat.opacity = Math.min(1.0, blinkGain) * fadeOut;

        // Brief vivid energy flare right as the fill / barcode assembly completes!
        if (this.phaseTime >= flareStart && this.phaseTime <= flareEnd) {
          const fp = (this.phaseTime - flareStart) / Math.max(0.01, flareEnd - flareStart);
          const bell = Math.sin(Math.max(0, Math.min(1, fp)) * Math.PI);
          this.flashMat.opacity = Math.max(this.flashMat.opacity, bell * (isFfr ? 0.62 : 0.56));
          this.flashMesh.scale.setScalar(0.76 + fp * 0.44);
        }

        // Keep static emblem hidden while animated canvas owns it; use subtle additive glow for crisp white peak!
        this.emblemMat.opacity = 0;
        this.emblemGlowMesh.position.set(0, embY, stdZ - 0.03);
        this.emblemGlowMesh.scale.setScalar(stdScale * (1.04 + haloBoost * 0.06));
        this.emblemGlowMat.opacity = (whiteBlend * 0.34 + haloBoost * 0.48) * blinkGain * fadeOut;
      } else {
        this.emblemAnimMat.opacity = 0;
        this.emblemAnimMesh.visible = false;
        this.emblemMesh.position.set(0, embY, embZ);
        this.emblemMesh.scale.setScalar(embScale);
        this.emblemMat.opacity = Math.min(0.98, popP * 1.45) * fadeOut;

        this.emblemGlowMesh.position.set(0, embY, embZ - 0.03);
        this.emblemGlowMesh.scale.setScalar(embScale * 1.05);
        this.emblemGlowMat.opacity = Math.min(0.32, popP * 0.42) * fadeOut;
      }

      // Caption overlay for FAR (below emblem) & FFR (centered across emblem!)
      if (isFar || isFfr) {
        const capP = easeOutCubic(Math.min(1, Math.max(0, (this.phaseTime - 0.08) / 0.28)));
        this.capMesh.position.set(0, isFfr ? -0.06 : -0.60, embZ + 0.08);
        this.capMesh.scale.setScalar((0.86 + capP * 0.14) * (this.meta.isAllRiderFfr ? 1.08 : 1.0));
        this.capMat.opacity = capP * fadeOut;
      } else {
        this.capMat.opacity = 0;
      }

      // FAR Coplanar Two Concentric Rings: Ring 1 (inner 360°) + clean gap + Ring 2 (outer completing CCW sweep!)
      if (isFar) {
        if (this.quality === "cinema") {
          const ccwSweep = Math.min(Math.PI * 2, Math.PI * 1.75 + easeOutCubic(Math.min(1, this.phaseTime / 0.45)) * Math.PI * 0.25);
          const ccwRot = 0.32 + this.phaseTime * 0.38;
          this._drawBarcodeWheel(Math.PI * 2, 0.85, ccwSweep, ccwRot, false);
          this.wheelMesh.scale.setScalar(1.02 + Math.min(0.14, this.phaseTime * 0.055));
        } else {
          // Pure closed CCW dual barcode rings with ZERO rotation (smoothly finishes any remaining CCW arc from buildup!)
          const startFrac = Math.max(0.08, Math.min(1, this._ccwSweepFrac || 0));
          const ccwFrac = startFrac >= 0.995
            ? 1.0
            : Math.min(1, startFrac + (this.phaseTime / 0.24) * (1 - startFrac));
          this._drawBarcodeWheel(Math.PI * 2, 0.65, ccwFrac * Math.PI * 2.0, 0, false);
          this.wheelMesh.scale.setScalar(1.02 + Math.min(0.06, this.phaseTime * 0.03));
        }
        this.wheelMat.opacity = 0.96 * fadeOut;

        // 3D Floating Energy Card Queue Tunnel strictly in Cinema mode
        if (this.quality === "cinema") {
          this.farTunnelGroup.visible = true;
          const tunnelFade = smoothstep(0.10, 0.30, p) * fadeOut;
          const cardCount = 8;
          for (let i = 0; i < this.farCards.length; i++) {
            const fc = this.farCards[i];
            fc.mesh.visible = i < cardCount;
            const depthFrac = ((i / cardCount) + this.phaseTime * 0.58) % 1.0;
            const zPos = 0.55 + depthFrac * 3.85;
            const sc = 0.76 + depthFrac * 0.72;
            fc.mesh.position.set(0, 0.04, zPos);
            fc.mesh.scale.setScalar(sc);
            const edgeA = Math.sin(depthFrac * Math.PI);
            fc.mat.opacity = edgeA * tunnelFade * 0.20;
            fc.lineMat.opacity = edgeA * tunnelFade * 0.68;
          }
        } else {
          this.farTunnelGroup.visible = false;
        }
        for (const r of this.ripples) r.mat.opacity = 0;
      } else if (isFfr && this.quality === "cinema") {
        this._drawBarcodeWheel(Math.PI * 2, 0.85, 0, 0, true);
        this.wheelMesh.scale.setScalar(1.06 + Math.sin(tSec * 7) * 0.025);
        this.wheelMat.opacity = 0.88 * fadeOut;
        this.farTunnelGroup.visible = false;
        for (const r of this.ripples) r.mat.opacity = 0;
      } else {
        this.wheelMat.opacity = 0;
        this.farTunnelGroup.visible = false;

        // Concentric hollow ripple rings: ONLY in Cinema mode (removed in lite & standard!)
        if (this.quality === "cinema") {
          const rippleColor = pt === "attack" ? new THREE.Color(this.meta.coreColor) : new THREE.Color(0xffd6e6);
          for (let i = 0; i < this.ripples.length; i++) {
            const rp = ((this.phaseTime * 0.82) + i * 0.33) % 1.0;
            const rObj = this.ripples[i];
            rObj.mat.color.copy(rippleColor);
            rObj.mesh.scale.setScalar(0.66 + rp * 0.96);
            rObj.mat.opacity = (1 - rp) * 0.68 * fadeOut;
          }
        } else {
          for (const r of this.ripples) r.mat.opacity = 0;
        }
      }

      // Attack Ride move-specific 3D kinetic accent: kept ONLY in Cinema mode
      if (isAttack && this.quality === "cinema" && this.phaseTime < 1.25) {
        this._drawAttackMicroFx(this.phaseTime / 1.25, this.meta.rawName, this.meta.coreColor);
        this.attackFxMat.opacity = 0.92;
      } else {
        this.attackFxMat.opacity = 0;
      }
    }
  }
}

/**
 * K-Touch & Complete / Complete 21 3D Spatial Hologram Controller
 * - Panel card left-slit scan light + tap/swipe micro holographic crest
 * - Complete Form Lock-In: 3x3 (Classic 9-Rider) / 4x3 (Neo 11-Rider) floating neon-crimson glowing Rider Crest matrix (Video 235930533 t=30.5s~32s!)
 * - Final Form Summon: Bright emerald-green K-Touch flash + vertical digital barcode pixel rain + 3D floating Final Form holographic card (Video 235930533 t=116.6s~119.8s!)
 */
class KTouchHologramRig {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = "ktouch_holo_rig";
    this.quality = "standard";

    // 1. Complete Transform Lock-In: Floating 3x3 / 4x3 Neon-Crimson Rider Crest Matrix
    this.matrixGroup = new THREE.Group();
    this.matrixGroup.visible = false;
    this.group.add(this.matrixGroup);
    this.matrixAnim = null;
    this.matrixMeshes = [];

    // 2. K-Touch Emerald Flash Pulse (on Final Form Summon F press & Activate burst)
    this.ktFlashCanvas = document.createElement("canvas");
    this.ktFlashCanvas.width = 512;
    this.ktFlashCanvas.height = 512;
    this.ktFlashCtx = this.ktFlashCanvas.getContext("2d");
    this.ktFlashTex = new THREE.CanvasTexture(this.ktFlashCanvas);
    this.ktFlashTex.colorSpace = THREE.SRGBColorSpace;
    this.ktFlashMat = new THREE.MeshBasicMaterial({
      map: this.ktFlashTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.ktFlashMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), this.ktFlashMat);
    this.ktFlashMesh.position.set(0, 0, 0.34);
    this.ktFlashMesh.renderOrder = 39;
    this.group.add(this.ktFlashMesh);
    this.ktFlashAnim = null;
    this._ktFlashMode = "";

    // 3. Final Form Summon Symbol Rig (mounted directly in front of K-Touch driver — NO cards, NO circle rings!)
    //    Single or multi-summon glowing Rider Symbols auto-arranged 3 per row (三个一行自动排版)
    this.summonGroup = new THREE.Group();
    this.summonGroup.name = "ktouch_summon_symbols_group";
    this.summonGroup.visible = false;
    this.group.add(this.summonGroup);
    this.summonAnim = null;
    this.summonEntries = [];

    // Subtle vertical barcode rain backdrop right behind the summoned symbols
    this.rainCanvas = document.createElement("canvas");
    this.rainCanvas.width = 512;
    this.rainCanvas.height = 512;
    this.rainCtx = this.rainCanvas.getContext("2d");
    this.rainTex = new THREE.CanvasTexture(this.rainCanvas);
    this.rainTex.colorSpace = THREE.SRGBColorSpace;
    this.rainMat = new THREE.MeshBasicMaterial({
      map: this.rainTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      side: THREE.DoubleSide,
      toneMapped: false
    });
    this.rainMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.8), this.rainMat);
    this.rainMesh.position.set(0, 0, 0.30);
    this.rainMesh.renderOrder = 32;
    this.summonGroup.add(this.rainMesh);

    // Pre-generate deterministic barcode rain columns
    this.rainBars = [];
    for (let i = 0; i < 64; i++) {
      this.rainBars.push({
        x: Math.random() * 512,
        y: Math.random() * 512,
        w: 2 + Math.random() * 5,
        h: 20 + Math.random() * 72,
        spd: 140 + Math.random() * 240,
        kind: i % 5 === 0 ? "magenta" : i % 3 === 0 ? "white" : "black"
      });
    }
  }

  _paintKtFlash(mode) {
    if (this._ktFlashMode === mode) return;
    this._ktFlashMode = mode;
    const ctx = this.ktFlashCtx;
    const S = 512;
    const cx = S / 2;
    const cy = S / 2;
    ctx.clearRect(0, 0, S, S);

    const isEmerald = mode === "emerald";
    const rad = ctx.createRadialGradient(cx, cy, 8, cx, cy, S * 0.49);
    rad.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    if (isEmerald) {
      // Video 235930533 f02_t116.60s.jpg & f04_t118.20s.jpg iconic bright emerald-lime burst!
      rad.addColorStop(0.24, "rgba(185, 255, 155, 0.94)");
      rad.addColorStop(0.55, "rgba(62, 238, 92, 0.48)");
      rad.addColorStop(1, "rgba(10, 190, 50, 0)");
    } else {
      // Complete Transform white-pink fusion flare (Video 235930533 m02_t024.00s.jpg)
      rad.addColorStop(0.26, "rgba(255, 210, 230, 0.94)");
      rad.addColorStop(0.58, "rgba(255, 36, 108, 0.46)");
      rad.addColorStop(1, "rgba(220, 0, 76, 0)");
    }
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, S, S);
    this.ktFlashTex.needsUpdate = true;
  }

  triggerKtFlash(mode = "pink", dur = 0.72) {
    this._paintKtFlash(mode);
    this.ktFlashAnim = { t: 0, dur, mode };
    this.ktFlashMesh.visible = true;
  }

  triggerTileTap(_row, _col, _colorHex) {
    // Pure icon LED glow handled directly by ktouch-3d.js (no circle/ring overlay)
  }

  setStandbyBeacon(_active, _era = "classic") {
    // Pure native DECADE / F icon LED pulse handled by ktouch-3d.js (no circle/ring overlay)
  }

  /**
   * Complete / Complete 21 Lock-In Holographic Neon-Crimson Rider Crest Matrix
   * Directly inspired by Video 235930533 f01_t030.50s.jpg & f02_t032.00s.jpg!
   * Extracts crisp individual neon-red crests from the active K-Touch card canvas!
   */
  triggerCompleteCrestMatrix(era = "classic", ktouchFrontCanvas = null, crop = null) {
    // Clear previous matrix children (never dispose shared EM_CACHE textures!)
    for (const m of this.matrixMeshes) {
      if (m.userData && m.userData.animTex) m.userData.animTex.dispose();
      if (m.userData && m.userData.ownsMap && m.material && m.material.map) m.material.map.dispose();
      if (m.material) m.material.dispose();
      this.matrixGroup.remove(m);
    }
    this.matrixMeshes = [];

    const isNeo = era === "neo";
    const MATRIX_BACK_MAP = isNeo
      ? {
          "0,0": "assets/backs/back_v2_026.jpg", // W
          "0,1": "assets/backs/back_v2_016.jpg", // Gaim (matches ktouch21_card_front.png R0C1!)
          "0,2": "assets/backs/back_v2_019.jpg", // Wizard (matches ktouch21_card_front.png R0C2!)
          "1,0": "assets/backs/back_v2_030.jpg", // OOO
          "1,1": "assets/backs/back_v2_010.jpg", // Ghost
          "1,2": "assets/backs/back_v2_013.jpg", // Drive
          "1,3": "assets/backs/back_v2_001.jpg", // Zi-O
          "2,0": "assets/backs/back_v2_022.jpg", // Fourze
          "2,1": "assets/backs/back_v2_004.jpg", // Build
          "2,2": "assets/backs/back_v2_007.jpg"  // Ex-Aid
        }
      : {
          "0,0": "assets/backs/back_v2_093.jpg", // Kuuga
          "0,1": "assets/backs/back_v2_067.jpg", // Blade
          "0,2": "assets/backs/back_v2_074.jpg", // Faiz
          "1,0": "assets/backs/back_v2_087.jpg", // Agito
          "1,1": "assets/backs/back_v2_056.jpg", // Kabuto
          "1,2": "assets/backs/back_v2_061.jpg", // Hibiki
          "2,0": "assets/backs/back_v2_082.jpg", // Ryuki
          "2,1": "assets/backs/back_v2_045.jpg", // Kiva
          "2,2": "assets/backs/back_v2_051.jpg"  // Den-O
        };

    const cells = [];
    if (isNeo) {
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          if (r === 0 && c === 3) continue; // skip F tile
          cells.push({ r, c });
        }
      }
    } else {
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          cells.push({ r, c });
        }
      }
    }

    const cols = isNeo ? 4 : 3;
    // Tighter viewport-safe layout for Neo 21 (4x3) so all 11 crests stay crisp inside the frame without clipping/sidebar overlap
    const spacingX = isNeo ? 0.66 : 1.08;
    const spacingY = isNeo ? 0.60 : 0.92;
    const tileSize = isNeo ? 0.56 : 0.84;
    const tilePlaneGeo = new THREE.PlaneGeometry(tileSize, tileSize);

    for (let i = 0; i < cells.length; i++) {
      const { r, c } = cells[i];
      const backUrl = MATRIX_BACK_MAP[`${r},${c}`] || null;
      const tex = backUrl ? null : this._buildNeonCrestTileTex(ktouchFrontCanvas, crop, r, c, isNeo);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        // NormalBlending on Neo 21 prevents additive whiteout/ghosting over the bright pink-chrome 21 faceplate!
        blending: isNeo ? THREE.NormalBlending : THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      if (backUrl) {
        getEmblemAssets(backUrl, "neon_red", isNeo ? "#ff1888" : "#ff1a48").then((assets) => {
          mesh.userData.emblemAssets = assets;
          if (mat) {
            mat.map = assets.finalTex;
            mat.needsUpdate = true;
          }
        });
      }
      const mesh = new THREE.Mesh(tilePlaneGeo, mat);
      const gx = (c - (cols - 1) * 0.5) * spacingX;
      const gy = (1 - r) * spacingY;
      mesh.userData.targetPos = new THREE.Vector3(gx, gy, 0.36 + (r === 1 ? 0.08 : 0.0));
      mesh.userData.delay = i * 0.045;
      mesh.userData.ownsMap = !backUrl;
      mesh.position.set(gx * 0.22, gy * 0.22, 0.22);
      mesh.renderOrder = 38;
      this.matrixGroup.add(mesh);
      this.matrixMeshes.push(mesh);
    }

    this.matrixGroup.visible = true;
    // Standard tier Complete transform matches Lite (no heavy per-tile BFS animation -> smooth, zero lag!)
    this.matrixAnim = { t: 0, dur: 3.4, era };
    this.triggerKtFlash("pink", 0.62);
  }

  _buildNeonCrestTileTex(frontCanvas, crop, row, col, isNeo) {
    const S = 192;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");

    if (frontCanvas && crop) {
      const sw = (crop.u1 - crop.u0) * frontCanvas.width;
      const sh = (crop.v1 - crop.v0) * frontCanvas.height;
      const cellW = sw / 4;
      const cellH = sh / 3;
      const sx = crop.u0 * frontCanvas.width + col * cellW;
      const sy = crop.v0 * frontCanvas.height + row * cellH;
      const cw = cellW;

      // Isolate bright crest strokes from tile (higher threshold drops dark horizontal scanlines cleanly!)
      const tmp = document.createElement("canvas");
      tmp.width = S;
      tmp.height = S;
      const tctx = tmp.getContext("2d");
      tctx.drawImage(frontCanvas, sx, sy, cw, cellH, 24, 24, S - 48, S - 48);
      const id = tctx.getImageData(0, 0, S, S);
      const d = id.data;
      const lumLo = isNeo ? 110 : 82;
      const lumHi = isNeo ? 182 : 168;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const a = smoothstep(lumLo, lumHi, lum);
        if (a > 0.03) {
          d[i] = 255;
          d[i + 1] = Math.round(isNeo ? (92 + a * 125) : (64 + a * 128));
          d[i + 2] = Math.round(isNeo ? (118 + a * 115) : (98 + a * 110));
          d[i + 3] = Math.round(a * 255);
        } else {
          d[i + 3] = 0;
        }
      }
      tctx.putImageData(id, 0, 0);

      // Match crisp neon_red glow intensity of back_v2_*.jpg crests (zero over-bloom / ghosting!)
      ctx.save();
      ctx.shadowColor = isNeo ? "#ff1888" : "#ff1a48";
      ctx.shadowBlur = isNeo ? 16 : 26;
      ctx.drawImage(tmp, 0, 0);
      ctx.shadowColor = "#ff688c";
      ctx.shadowBlur = isNeo ? 6 : 10;
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = "#ff4477";
      ctx.shadowColor = "#ff1048";
      ctx.shadowBlur = 18;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, 54, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _clearSummonEntries() {
    for (const item of this.summonEntries) {
      if (item.ownsCrestMap && item.crestMat && item.crestMat.map) item.crestMat.map.dispose();
      if (item.animTex) item.animTex.dispose();
      if (item.crestMat) item.crestMat.dispose();
      if (item.ringMat) item.ringMat.dispose();
      if (item.labelMat && item.labelMat.map) item.labelMat.map.dispose();
      if (item.labelMat) item.labelMat.dispose();
      this.summonGroup.remove(item.root);
    }
    this.summonEntries = [];
  }

  _buildSummonSymbolTex(frontCanvas, crop, row, col, accentHex) {
    const S = 256;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");

    if (frontCanvas && crop && typeof row === "number" && typeof col === "number") {
      const sw = (crop.u1 - crop.u0) * frontCanvas.width;
      const sh = (crop.v1 - crop.v0) * frontCanvas.height;
      const sx = crop.u0 * frontCanvas.width + (col / 4) * sw;
      const sy = crop.v0 * frontCanvas.height + (row / 3) * sh;

      const tmp = document.createElement("canvas");
      tmp.width = S;
      tmp.height = S;
      const tctx = tmp.getContext("2d");
      tctx.drawImage(frontCanvas, sx, sy, sw / 4, sh / 3, 24, 24, S - 48, S - 48);
      const id = tctx.getImageData(0, 0, S, S);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const a = smoothstep(78, 162, lum);
        if (a > 0.03) {
          d[i] = 255;
          d[i + 1] = Math.round(238 + a * 17);
          d[i + 2] = Math.round(244 + a * 11);
          d[i + 3] = Math.round(a * 255);
        } else {
          d[i + 3] = 0;
        }
      }
      tctx.putImageData(id, 0, 0);

      // Luminous Rider Symbol with crisp accent + crimson halo (no card background!)
      ctx.save();
      ctx.shadowColor = accentHex || "#ff1a58";
      ctx.shadowBlur = 30;
      ctx.drawImage(tmp, 0, 0);
      ctx.shadowColor = "#ff2058";
      ctx.shadowBlur = 14;
      ctx.drawImage(tmp, 0, 0);
      ctx.shadowColor = "rgba(255,255,255,0.95)";
      ctx.shadowBlur = 4;
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = accentHex || "#38ff8c";
      ctx.shadowColor = accentHex || "#38ff8c";
      ctx.shadowBlur = 20;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, 70, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildSummonCaptionTex(name, accentHex) {
    const W = 512;
    const H = 112;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const text = String(name || "FINAL FORM").toUpperCase();
    const fontSize = text.length > 14 ? 38 : 46;
    ctx.font = `900 ${fontSize}px "Segoe UI", "Arial Black", sans-serif`;
    ctx.lineWidth = 8;
    ctx.strokeStyle = "rgba(10, 8, 16, 0.85)";
    ctx.strokeText(text, W / 2, H / 2, W - 28);
    ctx.shadowColor = accentHex || "#ff2878";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(text, W / 2, H / 2, W - 28);
    ctx.restore();
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Final Form Symbol Summon Choreography right in front of K-Touch driver (NO cards!):
   * - Instant emerald-green K-Touch flash
   * - Supports 1..9 Riders sequentially announced after F, auto-arranged 3 per row (三个一行自动排版)
   * - Each symbol pops in right on cue when its Rider name is spoken!
   */
  triggerFinalFormSummon({
    items = [],
    durationSec = 4.6,
    ktouchFrontCanvas = null,
    crop = null,
    getElapsed = null
  } = {}) {
    this._clearSummonEntries();
    this.triggerKtFlash("emerald", 0.95);

    const list = Array.isArray(items) && items.length > 0 ? items : [];
    const N = list.length;
    if (N === 0) return;

    const COLS = 3;
    const totalRows = Math.ceil(N / COLS);

    // Responsive 3-per-row auto-layout directly in front of K-Touch
    let cellScale = 1.0;
    let spacingX = 1.06;
    let spacingY = 0.98;
    if (N === 1) {
      cellScale = 1.38;
      spacingX = 1.0;
      spacingY = 1.0;
    } else if (N <= 3) {
      cellScale = 0.94;
      spacingX = 0.96;
      spacingY = 0.96;
    } else if (N <= 6) {
      cellScale = 0.84;
      spacingX = 0.92;
      spacingY = 0.92;
    } else {
      cellScale = 0.74;
      spacingX = 0.86;
      spacingY = 0.84;
    }

    const crestGeo = new THREE.PlaneGeometry(0.92, 0.92);
    const labelGeo = new THREE.PlaneGeometry(1.12, 0.245);

    for (let i = 0; i < N; i++) {
      const spec = list[i];
      const row = Math.floor(i / COLS);
      const colInRow = i % COLS;
      const itemsInRow = (row === totalRows - 1 && N % COLS !== 0) ? (N % COLS) : COLS;

      const tx = (colInRow - (itemsInRow - 1) * 0.5) * spacingX;
      const ty = ((totalRows - 1) * 0.5 - row) * spacingY;
      const tz = 0.40 + (row === 1 ? 0.04 : 0);

      const root = new THREE.Group();
      root.position.set(tx, ty, tz);
      root.visible = false;

      const useCardBack = Boolean(spec.backThumb);
      const symTex = useCardBack
        ? null
        : this._buildSummonSymbolTex(
            ktouchFrontCanvas,
            crop,
            spec.tileRow,
            spec.tileCol,
            spec.color
          );
      const crestMat = new THREE.MeshBasicMaterial({
        map: symTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      let animCanvas = null;
      let animCtx = null;
      let animTex = null;
      const entryRef = { emblemAssets: null, animDone: false };
      if (useCardBack) {
        if (this.quality === "standard") {
          animCanvas = document.createElement("canvas");
          animCanvas.width = EMB_ANIM_W;
          animCanvas.height = EMB_ANIM_H;
          animCtx = animCanvas.getContext("2d");
          animTex = new THREE.CanvasTexture(animCanvas);
          animTex.colorSpace = THREE.SRGBColorSpace;
          crestMat.map = animTex;
        }
        getEmblemAssets(spec.backThumb, "crimson", spec.color || "#ff1a58").then((assets) => {
          entryRef.emblemAssets = assets;
          if (this.quality !== "standard" && crestMat) {
            crestMat.map = assets.finalTex;
            crestMat.needsUpdate = true;
          }
        });
      }
      const crestMesh = new THREE.Mesh(
        useCardBack && this.quality === "standard"
          ? new THREE.PlaneGeometry(0.92 * (EMB_ANIM_W / 512), 0.92)
          : crestGeo,
        crestMat
      );
      crestMesh.renderOrder = 38;
      root.add(crestMesh);

      const labelTex = this._buildSummonCaptionTex(spec.name, spec.color);
      const labelMat = new THREE.MeshBasicMaterial({
        map: labelTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false
      });
      const labelMesh = new THREE.Mesh(labelGeo, labelMat);
      labelMesh.position.set(0, -0.50, 0.03);
      labelMesh.renderOrder = 39;
      root.add(labelMesh);

      this.summonGroup.add(root);
      this.summonEntries.push({
        root,
        crestMesh,
        crestMat,
        ownsCrestMap: !useCardBack,
        animCanvas,
        animCtx,
        animTex,
        entryRef,
        labelMesh,
        labelMat,
        targetPos: new THREE.Vector3(tx, ty, tz),
        baseScale: cellScale,
        triggerAt: Math.max(0, Number(spec.triggerAtSec) || 0),
        flashed: false,
        color: new THREE.Color(spec.color || "#38ff8c")
      });
    }

    // Scale backdrop barcode rain gently to fit multi-row symbol layout
    this.rainMesh.scale.set(
      N === 1 ? 0.85 : 1.05,
      totalRows >= 3 ? 1.18 : totalRows === 2 ? 0.96 : 0.78,
      1
    );

    this.summonAnim = {
      t: 0,
      dur: this.quality === "standard" ? Math.max(5.4, durationSec + 1.2) : Math.max(2.6, durationSec),
      color: new THREE.Color(list[0].color || "#38ff8c"),
      getElapsed: typeof getElapsed === "function" ? getElapsed : null
    };
    this.summonGroup.visible = true;
  }

  _drawBarcodeRain(dt, intensity, accentColor) {
    const ctx = this.rainCtx;
    const W = this.rainCanvas.width;
    const H = this.rainCanvas.height;
    ctx.clearRect(0, 0, W, H);
    if (intensity <= 0.01) {
      this.rainTex.needsUpdate = true;
      return;
    }

    ctx.save();
    // Vertical monochrome + magenta digital barcode strips (Video 235930533 f04_t118.20s.jpg!)
    for (const b of this.rainBars) {
      b.y -= b.spd * dt;
      if (b.y + b.h < 0) {
        b.y = H + 20;
        b.x = Math.random() * W;
      }
      const edgeX = 1 - Math.abs((b.x / W) * 2 - 1);
      const a = intensity * Math.max(0.15, edgeX) * 0.85;
      if (b.kind === "black") {
        ctx.fillStyle = `rgba(12, 14, 22, ${(a * 0.82).toFixed(3)})`;
      } else if (b.kind === "magenta") {
        ctx.fillStyle = `rgba(255, 28, 112, ${(a * 0.88).toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(235, 255, 245, ${(a * 0.72).toFixed(3)})`;
      }
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }

    // Subtle glowing summon pillar mist
    const pillar = ctx.createLinearGradient(0, H, 0, 0);
    pillar.addColorStop(0, `rgba(60, 255, 130, ${(intensity * 0.22).toFixed(3)})`);
    pillar.addColorStop(0.5, `rgba(${Math.round(accentColor.r * 255)}, ${Math.round(accentColor.g * 255)}, ${Math.round(accentColor.b * 255)}, ${(intensity * 0.16).toFixed(3)})`);
    pillar.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = pillar;
    ctx.fillRect(W * 0.18, 0, W * 0.64, H);

    ctx.restore();
    this.rainTex.needsUpdate = true;
  }

  clear() {
    this.matrixAnim = null;
    this.matrixGroup.visible = false;
    this.ktFlashAnim = null;
    this.ktFlashMat.opacity = 0;
    this.summonAnim = null;
    this.summonGroup.visible = false;
    this._clearSummonEntries();
  }

  update(dt, tSec) {
    // 1. K-Touch emerald / pink energy flash
    if (this.ktFlashAnim) {
      this.ktFlashAnim.t += dt;
      const p = this.ktFlashAnim.t / this.ktFlashAnim.dur;
      if (p >= 1) {
        this.ktFlashAnim = null;
        this.ktFlashMat.opacity = 0;
        this.ktFlashMesh.visible = false;
      } else {
        const env = p < 0.22 ? easeOutCubic(p / 0.22) : Math.pow(1 - (p - 0.22) / 0.78, 1.45);
        this.ktFlashMat.opacity = env * 0.94;
        this.ktFlashMesh.scale.setScalar(0.58 + p * 0.85);
      }
    }

    // 2. Complete Lock-In 3x3 / 4x3 Neon-Crimson Rider Crest Matrix (Video 235930533 t=30.5s~32s!)
    if (this.matrixAnim) {
      this.matrixAnim.t += dt;
      const p = this.matrixAnim.t / this.matrixAnim.dur;
      if (p >= 1) {
        this.matrixAnim = null;
        this.matrixGroup.visible = false;
      } else {
        const globalFade = 1 - smoothstep(0.68, 1.0, p);
        for (const m of this.matrixMeshes) {
          const localT = Math.max(0, this.matrixAnim.t - m.userData.delay);
          const pop = easeOutBack(Math.min(1, localT / 0.34));
          const tp = m.userData.targetPos;
          m.position.set(
            tp.x * (0.25 + 0.75 * pop),
            tp.y * (0.25 + 0.75 * pop) + Math.sin(tSec * 4.2 + m.userData.delay * 9) * 0.02,
            0.22 + (tp.z - 0.22) * pop
          );
          const sc = (0.35 + 0.65 * pop) * (1 + Math.sin(tSec * 7.5 + m.userData.delay * 12) * 0.04);
          m.scale.setScalar(sc);
          m.material.opacity = Math.min(0.94, localT * 3.8) * globalFade;
        }
      }
    }

    // 5. Final Form Symbol Summon (front of K-Touch, 3-per-row sequential pop-in, zero cards!)
    if (this.summonAnim) {
      if (this.summonAnim.getElapsed) {
        const synced = this.summonAnim.getElapsed();
        if (typeof synced === "number" && Number.isFinite(synced) && synced >= 0) {
          this.summonAnim.t = synced;
        } else {
          this.summonAnim.t += dt;
        }
      } else {
        this.summonAnim.t += dt;
      }
      const p = this.summonAnim.t / this.summonAnim.dur;
      if (p >= 1) {
        this.summonAnim = null;
        this.summonGroup.visible = false;
        this._clearSummonEntries();
      } else {
        const fadeOut = 1 - smoothstep(0.84, 1.0, p);
        const rainIn = smoothstep(0.03, 0.16, p);
        this._drawBarcodeRain(dt, rainIn * fadeOut * 0.55, this.summonAnim.color);
        this.rainMat.opacity = rainIn * fadeOut * 0.65;

        for (let i = 0; i < this.summonEntries.length; i++) {
          const item = this.summonEntries[i];
          const localT = this.summonAnim.t - item.triggerAt;
          if (localT < 0) {
            item.root.visible = false;
            continue;
          }
          item.root.visible = true;
          if (!item.flashed) {
            item.flashed = true;
            this.summonAnim.color.copy(item.color);
            if (i > 0) this.triggerKtFlash("emerald", 0.42);
          }

          const popP = Math.min(1, localT / 0.34);
          const popEase = easeOutBack(popP);
          const sc = item.baseScale * (0.28 + 0.72 * popEase);
          item.root.scale.setScalar(sc);
          item.root.position.set(
            item.targetPos.x,
            item.targetPos.y + Math.sin(tSec * 3.8 + i * 0.9) * 0.022,
            item.targetPos.z - 0.12 * (1 - easeOutCubic(popP))
          );

          let blinkGain = 1.0;
          // Standard tier: skeleton -> grow full symbol -> blink-flash ("最后再亮一下") on voice cue!
          if (item.animCtx && item.animTex && item.entryRef && item.entryRef.emblemAssets && item.entryRef.emblemAssets.ready) {
            if (!item.entryRef.animDone) {
              const skEnd = 0.28;
              const growEnd = 0.68;
              const snapEnd = 0.86;
              if (localT < skEnd) {
                renderSkeletonReveal(item.animCtx, item.entryRef.emblemAssets, localT / skEnd, false);
              } else if (localT < snapEnd) {
                const gf = Math.min(1, (localT - skEnd) / (growEnd - skEnd));
                const wb = localT < growEnd ? 0 : smoothstep(growEnd, snapEnd, localT);
                renderEmblemFromSkeleton(item.animCtx, item.entryRef.emblemAssets, gf, wb, false);
              } else {
                renderEmblemFromSkeleton(item.animCtx, item.entryRef.emblemAssets, 1.0, 1.0, false);
                item.entryRef.animDone = true;
              }
              item.animTex.needsUpdate = true;
            }
            if (localT >= 0.90 && localT <= 0.98) {
              blinkGain = 0.32;
            }
          }

          item.crestMat.opacity = Math.min(0.98, popP * 1.45) * blinkGain * fadeOut;
          item.labelMat.opacity = smoothstep(0.10, 0.36, popP) * fadeOut;
        }
      }
    }
  }
}

/**
 * Top-level 3D Spatial VFX Manager attached to Decadriver3D scene
 */
export class DecadeVFX3D {
  constructor({ scene, rootGroup, baseBeltGroup, completeController }) {
    this.scene = scene;
    this.rootGroup = rootGroup;
    this.baseBeltGroup = baseBeltGroup;
    this.completeController = completeController;
    this.quality = "standard";

    // 1. Center Base Decadriver Hologram Anchor (rides baseBeltGroup kinetic kick, stays horizontally upright!)
    this.baseAnchor = new THREE.Group();
    this.baseAnchor.name = "vfx_base_driver_anchor";
    this.baseAnchor.position.set(0, 0, 0.30);
    this.baseBeltGroup.add(this.baseAnchor);

    this.baseRig = new DriverHologramRig("base_driver_holo");
    this.baseAnchor.add(this.baseRig.group);

    // 2. Right-Hip Holstered Driver Hologram Anchor (dynamically tracks driver_core_holstered world matrix!)
    this.holsterAnchor = new THREE.Group();
    this.holsterAnchor.name = "vfx_holster_driver_anchor";
    this.scene.add(this.holsterAnchor);

    this.holsterRig = new DriverHologramRig("holster_driver_holo");
    // Local offset +0.23 along holstered core's front +Z normal, scaled 0.88 for right-hip proportion
    this.holsterRig.group.position.set(0, 0, 0.23);
    this.holsterRig.group.scale.setScalar(0.90);
    this.holsterAnchor.add(this.holsterRig.group);

    // 3. K-Touch Hologram Anchor (tracks active ktouch_root world matrix!)
    this.ktouchAnchor = new THREE.Group();
    this.ktouchAnchor.name = "vfx_ktouch_anchor";
    this.scene.add(this.ktouchAnchor);

    this.ktouchRig = new KTouchHologramRig();
    this.ktouchAnchor.add(this.ktouchRig.group);

    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpScale = new THREE.Vector3();
  }

  setQuality(level) {
    this.quality = level === "lite" || level === "cinema" ? level : "standard";
    this.baseRig.setQuality(this.quality);
    this.holsterRig.setQuality(this.quality);
    this.ktouchRig.quality = this.quality;
  }

  _getRigForTarget(target) {
    return target === "holster" ? this.holsterRig : this.baseRig;
  }

  triggerCardInsert(card, target = "base") {
    this._getRigForTarget(target).onCardInsert(card);
  }

  triggerBuildup(card, durationSec = 1.6, target = "base") {
    this._getRigForTarget(target).onCloseBuildup(card, durationSec);
  }

  triggerClimax(card, target = "base") {
    this._getRigForTarget(target).onClimax(card);
  }

  triggerKTouchInsert() {
    this.ktouchRig.triggerKtFlash("pink", 0.45);
  }

  triggerKTouchTileTap(row, col, colorHex) {
    this.ktouchRig.triggerTileTap(row, col, colorHex);
  }

  setKTouchStandbyBeacon(active, era = "classic") {
    this.ktouchRig.setStandbyBeacon(active, era);
  }

  triggerCompletePhase(phase, era = "classic") {
    if (phase === "phase2_open_detach") {
      this.ktouchRig.triggerKtFlash("pink", 0.65);
    } else if (phase === "phase3_dock") {
      this.ktouchRig.triggerKtFlash("pink", 0.72);
    } else if (phase === "phase3_lock") {
      const rig = this.completeController ? this.completeController._getRig(era) : null;
      this.ktouchRig.triggerCompleteCrestMatrix(
        era,
        rig ? rig.cardFrontCanvas : null,
        rig ? rig.cfg.crop : null
      );
    }
  }

  triggerFinalFormSummon(payload = {}, era = "classic") {
    const rig = this.completeController ? this.completeController._getRig(era) : null;
    const grid = rig && rig.cfg ? rig.cfg.grid : [];
    const rawItems = Array.isArray(payload.items) && payload.items.length > 0
      ? payload.items
      : [payload];
    const items = rawItems.map((it) => {
      const tile = grid.find((t) => t.id === it.id);
      return {
        ...it,
        tileRow: tile ? tile.row : null,
        tileCol: tile ? tile.col : null
      };
    });
    this.ktouchRig.triggerFinalFormSummon({
      items,
      durationSec: payload.durationSec || 4.6,
      ktouchFrontCanvas: rig ? rig.cardFrontCanvas : null,
      crop: rig ? rig.cfg.crop : null,
      getElapsed: payload.getElapsed || null
    });
  }

  clearAll() {
    this.baseRig.clear();
    this.holsterRig.clear();
    this.ktouchRig.clear();
  }

  clearDriver(target = "base") {
    this._getRigForTarget(target).clear();
  }

  update(dt, tSec) {
    // Sync Right-Hip Holstered Core & K-Touch world anchors seamlessly without mutating GLB hierarchy
    if (this.completeController) {
      const activeRig = this.completeController._getRig();
      if (activeRig && activeRig.group.visible) {
        const hCore = activeRig.nodes.driver_core_holstered;
        if (hCore && hCore.visible) {
          hCore.updateWorldMatrix(true, false);
          hCore.matrixWorld.decompose(this._tmpPos, this._tmpQuat, this._tmpScale);
          this.holsterAnchor.position.copy(this._tmpPos);
          this.holsterAnchor.quaternion.copy(this._tmpQuat);
          this.holsterAnchor.visible = true;
        } else {
          this.holsterAnchor.visible = false;
        }

        const ktRoot = activeRig.nodes.ktouch_root;
        if (ktRoot && ktRoot.visible) {
          ktRoot.updateWorldMatrix(true, false);
          ktRoot.matrixWorld.decompose(this._tmpPos, this._tmpQuat, this._tmpScale);
          this.ktouchAnchor.position.copy(this._tmpPos);
          this.ktouchAnchor.quaternion.copy(this._tmpQuat);
          this.ktouchAnchor.visible = true;
        } else {
          this.ktouchAnchor.visible = false;
        }
      } else {
        this.holsterAnchor.visible = false;
        this.ktouchAnchor.visible = false;
      }
    }

    this.baseRig.update(dt, tSec);
    this.holsterRig.update(dt, tSec);
    this.ktouchRig.update(dt, tSec);
  }
}
