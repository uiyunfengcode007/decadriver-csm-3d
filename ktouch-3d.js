import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";

/**
 * Safe GLB loader for Android WebView (OriginOS / ColorOS / Chromium 69+):
 * Reads binary directly via fetch().arrayBuffer() (with XHR arraybuffer fallback)
 * and feeds loader.parse(), bypassing Three.js FileLoader's ReadableStream pump
 * which can stall when shouldInterceptRequest omits Content-Length.
 */
export function loadGLBSafe(loader, url, onLoad, onError, diagKey = "") {
  const t0 = performance.now();
  const diag = typeof window !== "undefined" ? window.__dcdDiag : null;
  if (diag && diagKey) diag.setGlb(diagKey, "loading");

  const basePath = THREE.LoaderUtils.extractUrlBase(url);

  const fetchArrayBuffer = (targetUrl) => {
    if (typeof fetch === "function") {
      return fetch(targetUrl).then((res) => {
        if (!res.ok && res.status !== 0) {
          throw new Error("HTTP " + res.status + " for " + targetUrl);
        }
        return res.arrayBuffer();
      }).catch((fetchErr) => {
        // Fallback to XHR arraybuffer for older WebViews or custom schemes
        return new Promise((resolve, reject) => {
          try {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", targetUrl, true);
            xhr.responseType = "arraybuffer";
            xhr.onload = () => {
              if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 0) {
                resolve(xhr.response);
              } else {
                reject(fetchErr || new Error("XHR HTTP " + xhr.status));
              }
            };
            xhr.onerror = () => reject(fetchErr || new Error("XHR network error"));
            xhr.send();
          } catch (xhrErr) {
            reject(fetchErr || xhrErr);
          }
        });
      });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", targetUrl, true);
      xhr.responseType = "arraybuffer";
      xhr.onload = () => resolve(xhr.response);
      xhr.onerror = () => reject(new Error("XHR network error"));
      xhr.send();
    });
  };

  fetchArrayBuffer(url)
    .then((buffer) => {
      if (!buffer || buffer.byteLength < 12) {
        throw new Error("Empty GLB buffer: " + url);
      }
      loader.parse(
        buffer,
        basePath,
        (gltf) => {
          if (diag && diagKey) {
            diag.setGlb(diagKey, Math.round(performance.now() - t0) + "ms");
          }
          if (onLoad) onLoad(gltf);
        },
        (parseErr) => {
          if (diag) {
            if (diagKey) diag.setGlb(diagKey, "parse-err");
            diag.log("GLB", "parse failed (" + url + "): " + (parseErr && parseErr.message ? parseErr.message : parseErr), true);
          }
          if (onError) onError(parseErr);
        }
      );
    })
    .catch((err) => {
      if (diag) {
        if (diagKey) diag.setGlb(diagKey, "fetch-err");
        diag.log("GLB", "load failed (" + url + "): " + (err && err.message ? err.message : err), true);
      }
      if (onError) onError(err);
    });
}

/**
 * Alignment offsets (world units) for Complete Belt assemblies so
 * Base <-> Complete and Classic <-> Neo transitions stay strictly registered.
 */
export const COMPLETE_ALIGNMENT = {
  classic: {
    completeBeltOffset: { x: 0, y: 0, z: 0 },
    ktouchDockedOffset: { x: 0, y: 0, z: 0 }
  },
  neo: {
    completeBeltOffset: { x: 0, y: 0, z: 0 },
    ktouchDockedOffset: { x: 0, y: 0, z: 0 }
  }
};

/**
 * Exact measured 4x3 row-major grid for 045_DECADE_神主牌.jpg rotated 90° CW (405x280 landscape).
 * R1: Kuuga | Blade | Faiz | F
 * R2: Agito | Kabuto | Hibiki | DECADE (magenta)
 * R3: Ryuki | Kiva | Den-O | C
 */
export const CLASSIC_GRID = [
  { id: "kuuga",    row: 0, col: 0, num: "01", name: "KUUGA",     color: "#ef4444", action: "toggle" },
  { id: "blade",    row: 0, col: 1, num: "02", name: "BLADE",     color: "#38bdf8", action: "toggle" },
  { id: "faiz",     row: 0, col: 2, num: "03", name: "FAIZ",      color: "#f43f5e", action: "toggle" },
  { id: "final_f",  row: 0, col: 3, num: "F",  name: "FINAL (F)", color: "#facc15", action: "final" },
  { id: "agito",    row: 1, col: 0, num: "04", name: "AGITO",     color: "#f59e0b", action: "toggle" },
  { id: "kabuto",   row: 1, col: 1, num: "05", name: "KABUTO",    color: "#0ea5e9", action: "toggle" },
  { id: "hibiki",   row: 1, col: 2, num: "06", name: "HIBIKI",    color: "#a855f7", action: "toggle" },
  { id: "decade",   row: 1, col: 3, num: "10", name: "DECADE",    color: "#e6005c", action: "activate", isActivate: true },
  { id: "ryuki",    row: 2, col: 0, num: "07", name: "RYUKI",     color: "#dc2626", action: "toggle" },
  { id: "kiva",     row: 2, col: 1, num: "08", name: "KIVA",      color: "#fbbf24", action: "toggle" },
  { id: "den_o",    row: 2, col: 2, num: "09", name: "DEN-O",     color: "#fb7185", action: "toggle" },
  { id: "cancel_c", row: 2, col: 3, num: "C",  name: "CLEAR (C)", color: "#94a3b8", action: "cancel" }
];

/**
 * Exact measured official DX K-Touch 21 4x3 row-major grid for assets/textures/ktouch21_card_front.png.
 * R1: W | Wizard | Gaim | F
 * R2: OOO | Ghost | Drive | Zi-O
 * R3: Fourze | Build | Ex-Aid | Zero-Two
 * (No DECADE / C tile on grid: right-side physical green confirm button activates Complete 21!)
 */
export const NEO_GRID = [
  { id: "w",        row: 0, col: 0, num: "11", name: "W (DOUBLE)", color: "#22c55e", action: "toggle" },
  { id: "gaim",     row: 0, col: 1, num: "15", name: "GAIM",       color: "#fb923c", action: "toggle" },
  { id: "wizard",   row: 0, col: 2, num: "14", name: "WIZARD",     color: "#f43f5e", action: "toggle" },
  { id: "final_f",  row: 0, col: 3, num: "F",  name: "FINAL (F)",  color: "#e6005c", action: "final", isActivate: true },
  { id: "ooo",      row: 1, col: 0, num: "12", name: "OOO",        color: "#eab308", action: "toggle" },
  { id: "ghost",    row: 1, col: 1, num: "17", name: "GHOST",      color: "#fdba74", action: "toggle" },
  { id: "drive",    row: 1, col: 2, num: "16", name: "DRIVE",      color: "#ef4444", action: "toggle" },
  { id: "zio",      row: 1, col: 3, num: "20", name: "ZI-O",       color: "#e6005c", action: "toggle" },
  { id: "fourze",   row: 2, col: 0, num: "13", name: "FOURZE",     color: "#38bdf8", action: "toggle" },
  { id: "build",    row: 2, col: 1, num: "19", name: "BUILD",      color: "#3b82f6", action: "toggle" },
  { id: "ex_aid",   row: 2, col: 2, num: "18", name: "EX-AID",     color: "#a3e635", action: "toggle" },
  { id: "zero_two", row: 2, col: 3, num: "21", name: "ZERO-TWO",   color: "#facc15", action: "toggle" }
];

const ERA_CONFIG = {
  classic: {
    glbUrl: "./assets/models/decadriver_complete.glb?v=20261222s4b",
    grid: CLASSIC_GRID,
    requiredCount: 9,
    crop: { u0: 0.4320, u1: 0.9020, v0: 0.2560, v1: 0.7540 },
    frontUrl: "assets/thumbs/045_DECADE_神主牌.jpg",
    backUrl: "assets/backs/back_v2_042.jpg",
    rotateFront90CW: true,
    mirrorTranslucentBack: false,
    emptyHint: "请从左侧插入神主面板卡",
    standbyGrid: false,
    sweepSchedule: [
      { id: "kuuga",  at: 0.02 },
      { id: "agito",  at: 0.36 },
      { id: "ryuki",  at: 0.82 },
      { id: "faiz",   at: 1.32 },
      { id: "blade",  at: 1.74 },
      { id: "hibiki", at: 2.18 },
      { id: "kabuto", at: 2.56 },
      { id: "den_o",  at: 3.18 },
      { id: "kiva",   at: 3.60 },
      { id: "decade", at: 3.98 }
    ],
    phase2SweepAt: 4.35,
    ledPatterns: [
      ["kuuga", "blade", "faiz"],
      ["agito", "kabuto", "hibiki", "decade"],
      ["ryuki", "kiva", "den_o"],
      ["blade", "kabuto", "kiva"],
      ["kuuga", "blade", "faiz", "agito", "kabuto", "hibiki", "decade", "ryuki", "kiva", "den_o"],
      []
    ]
  },
  neo: {
    glbUrl: "./assets/models/decadriver_complete21.glb?v=20261222s4b",
    grid: NEO_GRID,
    requiredCount: 11,
    // Exact 1:1 UV projection of touchOverlay (0.784x0.570 at 0,0) onto slidingCardMesh (1.6675x1.144 at -0.2785,+0.0057)
    // Eliminates pixel offset / scale ghosting ("重影") between lit LED crests and the physical K-Touch 21 card!
    crop: { u0: 0.43193, u1: 0.90210, v0: 0.25586, v1: 0.75411 },
    frontUrl: "assets/textures/ktouch21_card_front.png?v=20261222s4b",
    backUrl: null, // Official DX K-Touch 21 PET card has no separate back art -> horizontally mirrored darkened front!
    rotateFront90CW: false,
    mirrorTranslucentBack: true,
    emptyHint: "请从左侧插入 K-Touch 21 面板卡",
    standbyGrid: true,
    sweepSchedule: [
      { id: "w",        at: 0.04 },
      { id: "ooo",      at: 0.48 },
      { id: "fourze",   at: 0.92 },
      { id: "wizard",   at: 1.36 },
      { id: "gaim",     at: 1.82 },
      { id: "drive",    at: 2.24 },
      { id: "ghost",    at: 2.68 },
      { id: "ex_aid",   at: 3.12 },
      { id: "build",    at: 3.45 },
      { id: "zio",      at: 3.76 },
      { id: "zero_two", at: 4.18 },
      { id: "final_f",  at: 5.05 }
    ],
    phase2SweepAt: 5.30,
    ledPatterns: [
      ["w", "wizard", "gaim"],
      ["ooo", "ghost", "drive", "zio"],
      ["fourze", "build", "ex_aid", "zero_two"],
      ["wizard", "ghost", "build"],
      ["w", "wizard", "gaim", "ooo", "ghost", "drive", "zio", "fourze", "build", "ex_aid", "zero_two"],
      []
    ]
  }
};

const CLASSIC_CARD_BACK_URL = "assets/backs/back_v2_042.jpg";
const CLASSIC_ORB_COLORS = [0x22b568, 0xd9385a, 0x2692d6];

const CONTRACT_NODES = [
  "belt_frame_grips",
  "driver_core_holstered",
  "ktouch_root",
  "body_shell",
  "faceplate_black",
  "ribs_magenta",
  "btn_green",
  "top_latch",
  "slot_entry_anchor",
  "screen_card_plane",
  "screen_glass"
];

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function rotateImage90CWToCanvas(img, targetW = 810, targetH = 560) {
  const c = document.createElement("canvas");
  c.width = targetW;
  c.height = targetH;
  const ctx = c.getContext("2d");
  ctx.save();
  ctx.translate(targetW / 2, targetH / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -targetH / 2, -targetW / 2, targetH, targetW);
  ctx.restore();
  return c;
}

function drawImageToCanvas(img, targetW = 1079, targetH = 741, { mirrorX = false, darkenAlpha = 0 } = {}) {
  const c = document.createElement("canvas");
  c.width = targetW;
  c.height = targetH;
  const ctx = c.getContext("2d");
  ctx.save();
  if (mirrorX) {
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  ctx.restore();
  if (darkenAlpha > 0) {
    ctx.fillStyle = `rgba(12, 14, 20, ${darkenAlpha})`;
    ctx.fillRect(0, 0, targetW, targetH);
  }
  return c;
}

function buildCrimsonCrestCanvas(srcCanvas) {
  const c = document.createElement("canvas");
  c.width = srcCanvas.width;
  c.height = srcCanvas.height;
  const ctx = c.getContext("2d");
  ctx.drawImage(srcCanvas, 0, 0);
  const imgData = ctx.getImageData(0, 0, c.width, c.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const strength = Math.max(0, Math.min(1, (lum - 86) / 118));
    if (strength > 0.02) {
      d[i] = 255;
      d[i + 1] = Math.round(52 + strength * 98);
      d[i + 2] = Math.round(24 + strength * 38);
      d[i + 3] = Math.round(strength * 250);
    } else {
      d[i + 3] = 0;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return c;
}

/**
 * Pre-bake 4x3 padded glow tile atlas once on card load so runtime K-Touch
 * redraws never execute 11x per-frame Canvas2D shadowBlur Gaussian passes.
 */
function buildCrimsonGlowAtlas(crestCanvas, crop, screenW, screenH, pad = 16) {
  const cw = screenW / 4;
  const ch = screenH / 3;
  const cellW = Math.ceil(cw) + pad * 2;
  const cellH = Math.ceil(ch) + pad * 2;
  const atlas = document.createElement("canvas");
  atlas.width = cellW * 4;
  atlas.height = cellH * 3;
  const actx = atlas.getContext("2d");

  const srcW = crestCanvas.width;
  const srcH = crestCanvas.height;
  const sx = crop.u0 * srcW;
  const sy = crop.v0 * srcH;
  const sw = (crop.u1 - crop.u0) * srcW;
  const sh = (crop.v1 - crop.v0) * srcH;

  actx.save();
  actx.shadowColor = "#ff2418";
  actx.shadowBlur = 12;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      const csx = sx + (col / 4) * sw;
      const csy = sy + (row / 3) * sh;
      actx.drawImage(
        crestCanvas,
        csx, csy, sw / 4, sh / 3,
        col * cellW + pad, row * cellH + pad, cw, ch
      );
    }
  }
  actx.restore();
  return { canvas: atlas, cellW, cellH, pad };
}

/**
 * Dual-Era GLB-driven Complete Belt & K-Touch Controller (zero procedural box shells).
 * Manages both Classic Complete (`decadriver_complete.glb`) and Neo Complete 21 (`decadriver_complete21.glb`)
 * under identical 1:1 proportions, contract nodes, 4x3 capacitive touchscreens, and right-hip holstered cores.
 */
export class CompleteBeltController {
  constructor({
    rootGroup,
    castBumpTex = null,
    concentricAluTex = null,
    bezelAOTex = null,
    coreReticleTex = null,
    onEraLoaded = null
  } = {}) {
    this.rootGroup = rootGroup;
    this.castBumpTex = castBumpTex;
    this.concentricAluTex = concentricAluTex;
    this.bezelAOTex = bezelAOTex;
    this.coreReticleTex = coreReticleTex;
    this.onEraLoaded = onEraLoaded;

    this.activeEra = "classic"; // "classic" | "neo"
    this.isCompleteActive = false;
    this.operatingPreview = false;
    this.poseMode = "docked"; // "docked" | "handheld"

    // Exposed per-era alignment fine-tuning vectors
    this.completeBeltOffset = {
      classic: new THREE.Vector3(
        COMPLETE_ALIGNMENT.classic.completeBeltOffset.x,
        COMPLETE_ALIGNMENT.classic.completeBeltOffset.y,
        COMPLETE_ALIGNMENT.classic.completeBeltOffset.z
      ),
      neo: new THREE.Vector3(
        COMPLETE_ALIGNMENT.neo.completeBeltOffset.x,
        COMPLETE_ALIGNMENT.neo.completeBeltOffset.y,
        COMPLETE_ALIGNMENT.neo.completeBeltOffset.z
      )
    };
    this.ktouchDockedOffset = {
      classic: new THREE.Vector3(
        COMPLETE_ALIGNMENT.classic.ktouchDockedOffset.x,
        COMPLETE_ALIGNMENT.classic.ktouchDockedOffset.y,
        COMPLETE_ALIGNMENT.classic.ktouchDockedOffset.z
      ),
      neo: new THREE.Vector3(
        COMPLETE_ALIGNMENT.neo.ktouchDockedOffset.x,
        COMPLETE_ALIGNMENT.neo.ktouchDockedOffset.y,
        COMPLETE_ALIGNMENT.neo.ktouchDockedOffset.z
      )
    };

    this.handheldPos = new THREE.Vector3(0, 0.02, 1.50);
    this.holsteredCardTexCache = new Map();

    // Unified per-era rig state ("classic" and "neo") — initialized lazily per era on demand
    this.rigs = {
      classic: this._createEraRig("classic"),
      neo: this._createEraRig("neo")
    };
  }

  ensureEraInitialized(era = this.activeEra) {
    const rig = this._getRig(era);
    if (rig.initialized) return rig;
    rig.initialized = true;
    this._initEraRig(rig.era);
    return rig;
  }

  _createEraRig(era) {
    const group = new THREE.Group();
    group.name = era === "neo" ? "complete_assembly_neo" : "complete_assembly_classic";
    group.visible = false;
    this.rootGroup.add(group);

    return {
      era,
      cfg: ERA_CONFIG[era],
      initialized: false,
      loaded: false,
      group,
      nodes: {},
      dockedPos: new THREE.Vector3(0, 0, 0.25),
      coreRestPos: new THREE.Vector3(-3.654, -0.06, -1.604),
      coreRestQuat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -1.2246, 0)),
      wingLeft: null,
      wingRight: null,
      wingLeftBasePos: new THREE.Vector3(),
      wingRightBasePos: new THREE.Vector3(),

      // K-Touch touchscreen & physical card state
      cardInserted: false,
      cardAnim: null,
      insertFlashUntil: 0,
      hardwareAnim: null,
      ledShowStart: -1,
      ledShowStep: -1,
      singleFlashTimer: null,
      tappedRiders: new Set(),
      standbyReady: false,
      standbyRingActive: false,
      summonTargetId: null,
      summonQueue: [],
      summonAnim: null,
      cardDockedPos: new THREE.Vector3(-0.2785, 0.0057, 0.205),
      litTiles: new Set(),
      hoveredTileId: null,
      swipeTrail: [],
      activatePulseUntil: 0,
      btnPressUntil: 0,
      dockSnapStart: -1,
      overviewHighlight: false,
      gripOrbs: [],
      ribsMat: null,
      greenBtnMat: null,
      greenBtnBaseX: 0,
      coreLedMat: null,
      coreLensMat: null,
      holsteredCoreReticleMat: null,
      holsteredCardMesh: null,
      holsteredCardFrontMat: null,
      holsteredCardBackMat: null,
      holsteredCardBasePos: new THREE.Vector3(0, 0, 0.05),
      holsteredCardState: "empty", // "empty" | "inserted" | "triggered"
      holsteredCardAnim: null,
      holsteredCardColor: new THREE.Color("#e6005c"),
      holsteredTriggerStart: -1,

      // Screen & overlay canvases/materials
      screenW: 512,
      screenH: 372,
      screenCanvas: null,
      screenCtx: null,
      screenTex: null,
      screenMat: null,
      overlayCanvas: null,
      overlayCtx: null,
      overlayTex: null,
      overlayMat: null,
      touchOverlay: null,
      screenDirty: true,
      overlayDirty: true,

      // Card artwork textures
      cardFrontCanvas: null,
      crimsonCrestCanvas: null,
      crestTileAtlas: null,
      cardBackCanvas: null,
      frontTex: null,
      backTex: null,
      slidingCardMesh: null,
      slidingCardFrontMat: null,
      slidingCardBackMat: null,

      // Overview hitboxes
      overviewHitbox: null,
      holsteredCoreHitbox: null,
      cascadeTimers: []
    };
  }

  _getRig(era = this.activeEra) {
    return era === "neo" ? this.rigs.neo : this.rigs.classic;
  }

  // Convenience getters pointing cleanly to the currently active era's rig
  get classicGroup() { return this.rigs.classic.group; }
  get neoGroup() { return this.rigs.neo.group; }
  get classicLoaded() { return this.rigs.classic.loaded; }
  get neoLoaded() { return this.rigs.neo.loaded; }
  get classicDockedPos() { return this._getRig().dockedPos; }
  get classicLitTiles() { return this._getRig().litTiles; }
  get completeOverviewHitbox() { return this._getRig().overviewHitbox; }
  get holsteredCoreHitbox() { return this._getRig().holsteredCoreHitbox; }

  hasEra(era) {
    return era === "classic" || era === "neo";
  }

  isEraLoaded(era) {
    return this._getRig(era).loaded;
  }

  getActiveEraState(era = this.activeEra) {
    const rig = this._getRig(era);
    return {
      era: rig.era,
      loaded: rig.loaded,
      cardInserted: rig.cardInserted,
      litCount: rig.tappedRiders.size,
      requiredCount: rig.cfg.requiredCount,
      hasDecadeLit: rig.litTiles.has("decade"),
      standbyReady: rig.standbyReady,
      standbyRingActive: rig.standbyRingActive,
      summonTargetId: rig.summonTargetId,
      summonQueue: [...rig.summonQueue],
      isAnimatingInsert: Boolean(rig.cardAnim)
    };
  }

  get activeScreenMesh() {
    const rig = this._getRig();
    return rig.touchOverlay || rig.nodes.screen_card_plane || null;
  }

  get activeGreenBtn() {
    return this._getRig().nodes.btn_green || null;
  }

  get activeTopLatch() {
    return this._getRig().nodes.top_latch || null;
  }

  get activeKTouchRoot() {
    return this._getRig().nodes.ktouch_root || null;
  }

  _initEraRig(era) {
    const rig = this._getRig(era);
    this._initScreenCanvas(rig);
    this._preloadCardImages(rig);
    this._loadCompleteGLB(rig);
  }

  _initScreenCanvas(rig) {
    rig.screenCanvas = document.createElement("canvas");
    rig.screenCanvas.width = rig.screenW;
    rig.screenCanvas.height = rig.screenH;
    rig.screenCtx = rig.screenCanvas.getContext("2d");

    rig.screenTex = new THREE.CanvasTexture(rig.screenCanvas);
    rig.screenTex.flipY = false; // glTF screen_card_plane UV has V=0 at top, V=1 at bottom
    rig.screenTex.colorSpace = THREE.SRGBColorSpace;
    rig.screenTex.anisotropy = 4;

    rig.screenMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rig.screenTex,
      emissive: 0xffffff,
      emissiveMap: rig.screenTex,
      emissiveIntensity: 0.35,
      roughness: 0.24,
      metalness: 0.04,
      transparent: true,
      opacity: 0.88
    });

    // Dedicated click-through transparent touch & backlit glow overlay (Three.js PlaneGeometry -> flipY = true)
    rig.overlayCanvas = document.createElement("canvas");
    rig.overlayCanvas.width = rig.screenW;
    rig.overlayCanvas.height = rig.screenH;
    rig.overlayCtx = rig.overlayCanvas.getContext("2d");

    rig.overlayTex = new THREE.CanvasTexture(rig.overlayCanvas);
    rig.overlayTex.flipY = true;
    rig.overlayTex.colorSpace = THREE.SRGBColorSpace;
    rig.overlayTex.anisotropy = 4;

    rig.overlayMat = new THREE.MeshBasicMaterial({
      map: rig.overlayTex,
      transparent: true,
      depthWrite: false
    });

    this._flushScreen(rig, true, true);
  }

  _preloadCardImages(rig) {
    const cfg = rig.cfg;
    loadImage(cfg.frontUrl)
      .then((img) => {
        rig.cardFrontCanvas = cfg.rotateFront90CW
          ? rotateImage90CWToCanvas(img, 810, 560)
          : drawImageToCanvas(img, 1079, 741);
        rig.crimsonCrestCanvas = buildCrimsonCrestCanvas(rig.cardFrontCanvas);
        rig.crestTileAtlas = buildCrimsonGlowAtlas(rig.crimsonCrestCanvas, cfg.crop, rig.screenW, rig.screenH, 16);
        rig.frontTex = new THREE.CanvasTexture(rig.cardFrontCanvas);
        rig.frontTex.colorSpace = THREE.SRGBColorSpace;
        rig.frontTex.anisotropy = 4;
        if (rig.slidingCardFrontMat) {
          rig.slidingCardFrontMat.map = rig.frontTex;
          rig.slidingCardFrontMat.emissiveMap = rig.frontTex;
          rig.slidingCardFrontMat.needsUpdate = true;
        }
        // DX K-Touch 21 single-sided translucent PET card: horizontally mirrored darkened front as back!
        if (cfg.mirrorTranslucentBack) {
          rig.cardBackCanvas = drawImageToCanvas(img, 1079, 741, { mirrorX: true, darkenAlpha: 0.44 });
          rig.backTex = new THREE.CanvasTexture(rig.cardBackCanvas);
          rig.backTex.colorSpace = THREE.SRGBColorSpace;
          rig.backTex.anisotropy = 4;
          if (rig.slidingCardBackMat) {
            rig.slidingCardBackMat.map = rig.backTex;
            rig.slidingCardBackMat.needsUpdate = true;
          }
        }
        this._flushScreen(rig, true, true);
      })
      .catch((err) => console.warn(`[CompleteBeltController] Failed to preload ${rig.era} card front:`, err));

    if (cfg.backUrl) {
      loadImage(cfg.backUrl)
        .then((img) => {
          rig.cardBackCanvas = cfg.rotateFront90CW
            ? rotateImage90CWToCanvas(img, 810, 560)
            : drawImageToCanvas(img, 810, 560);
          rig.backTex = new THREE.CanvasTexture(rig.cardBackCanvas);
          rig.backTex.colorSpace = THREE.SRGBColorSpace;
          rig.backTex.anisotropy = 4;
          if (rig.slidingCardBackMat) {
            rig.slidingCardBackMat.map = rig.backTex;
            rig.slidingCardBackMat.needsUpdate = true;
          }
        })
        .catch((err) => console.warn(`[CompleteBeltController] Failed to preload ${rig.era} card back:`, err));
    }
  }

  _buildSlidingPanelCard(rig, parentNode) {
    // True 1:1 physical Rider Card size IDENTICAL to driver-3d.js masterCardMesh (86mm x 59mm -> 1.6675 x 1.144)
    const cardW = 1.6675;
    const cardH = 1.144;
    const cardD = 0.008;

    rig.slidingCardFrontMat = new THREE.MeshPhysicalMaterial({
      color: rig.era === "neo" ? 0xd8dce4 : 0xaab4c4,
      map: rig.frontTex || null,
      emissive: 0xffffff,
      emissiveMap: rig.frontTex || null,
      emissiveIntensity: rig.era === "neo" ? 0.10 : 0.08,
      roughness: rig.era === "neo" ? 0.16 : 0.22,
      metalness: rig.era === "neo" ? 0.10 : 0.06,
      clearcoat: rig.era === "neo" ? 0.95 : 0.85,
      clearcoatRoughness: 0.07
    });
    rig.slidingCardBackMat = new THREE.MeshPhysicalMaterial({
      color: rig.era === "neo" ? 0xb4b8c2 : 0xd0d4dc,
      map: rig.backTex || null,
      roughness: rig.era === "neo" ? 0.18 : 0.26,
      metalness: 0.08,
      clearcoat: rig.era === "neo" ? 0.95 : 0.85,
      clearcoatRoughness: 0.08
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: rig.era === "neo" ? 0x6b5c34 : 0x3b404a,
      roughness: 0.40,
      metalness: 0.35
    });

    const geo = new THREE.BoxGeometry(cardW, cardH, cardD);
    rig.slidingCardMesh = new THREE.Mesh(geo, [
      edgeMat,
      edgeMat,
      edgeMat,
      edgeMat,
      rig.slidingCardFrontMat,
      rig.slidingCardBackMat
    ]);
    rig.slidingCardMesh.name = `ktouch_sliding_panel_card_${rig.era}`;
    rig.slidingCardMesh.position.copy(rig.cardDockedPos);
    rig.slidingCardMesh.visible = false;
    rig.slidingCardMesh.castShadow = false;
    parentNode.add(rig.slidingCardMesh);
  }

  _buildHolsteredCardMesh(rig, holsteredCore) {
    if (!holsteredCore || rig.holsteredCardMesh) return;
    const cardW = 1.144;
    const cardH = 1.144 * (86 / 59); // 1.6675
    const cardD = 0.008;

    rig.holsteredCardFrontMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.24,
      roughness: 0.20,
      metalness: 0.06,
      clearcoat: 0.88,
      clearcoatRoughness: 0.08
    });
    rig.holsteredCardBackMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.24,
      roughness: 0.20,
      metalness: 0.06,
      clearcoat: 0.88,
      clearcoatRoughness: 0.08
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0x262932,
      roughness: 0.44,
      metalness: 0.30
    });

    const geo = new THREE.BoxGeometry(cardW, cardH, cardD);
    rig.holsteredCardMesh = new THREE.Mesh(geo, [
      edgeMat,
      edgeMat,
      edgeMat,
      edgeMat,
      rig.holsteredCardFrontMat,
      rig.holsteredCardBackMat
    ]);
    rig.holsteredCardMesh.name = `holstered_core_rider_card_${rig.era}`;
    rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
    rig.holsteredCardMesh.visible = false;
    rig.holsteredCardMesh.castShadow = false;

    rig.holsteredCardHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.50, 2.08, 0.38),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    rig.holsteredCardHitbox.name = `holstered_card_hitbox_${rig.era}`;
    rig.holsteredCardHitbox.userData.isStagedCard = true;
    rig.holsteredCardMesh.add(rig.holsteredCardHitbox);

    holsteredCore.add(rig.holsteredCardMesh);
  }

  _loadCompleteGLB(rig) {
    const isNeo = rig.era === "neo";
    const loader = new GLTFLoader();
    loadGLBSafe(
      loader,
      rig.cfg.glbUrl,
      (gltf) => {
        const root = gltf.scene;
        rig.group.add(root);

        for (const name of CONTRACT_NODES) {
          const obj = root.getObjectByName(name);
          if (obj) {
            rig.nodes[name] = obj;
          } else {
            console.warn(`[CompleteBeltController] Missing contract node in ${rig.era} GLB: ${name}`);
          }
        }

        rig.wingLeft = root.getObjectByName("wing_grip_left") || null;
        rig.wingRight = root.getObjectByName("wing_grip_right") || null;
        if (rig.wingLeft) rig.wingLeftBasePos.copy(rig.wingLeft.position);
        if (rig.wingRight) rig.wingRightBasePos.copy(rig.wingRight.position);

        const ktouchRoot = rig.nodes.ktouch_root;
        const beltFrame = rig.nodes.belt_frame_grips;
        const holsteredCore = rig.nodes.driver_core_holstered;
        const screenPlane = rig.nodes.screen_card_plane;
        const screenGlass = rig.nodes.screen_glass;
        const btnGreen = rig.nodes.btn_green;
        const topLatch = rig.nodes.top_latch;
        const ribsMesh = rig.nodes.ribs_magenta;
        const bodyShell = rig.nodes.body_shell;
        const faceplate = rig.nodes.faceplate_black;

        if (ktouchRoot) {
          rig.dockedPos.copy(ktouchRoot.position);
          this._buildSlidingPanelCard(rig, ktouchRoot);
        }
        if (holsteredCore) {
          rig.coreRestPos.copy(holsteredCore.position);
          rig.coreRestQuat.copy(holsteredCore.quaternion);
        }

        root.traverse((obj) => {
          if (!obj.isMesh) return;
          const isGlass = obj === screenGlass || obj.name === "Circle.010_Material.004_0";
          obj.castShadow = !isGlass && obj !== screenPlane;
          obj.receiveShadow = !isGlass;

          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => {
            if (!m) return;
            m.envMapIntensity = 1.25;
            if (m.map) m.map.anisotropy = 4;
          });
        });

        // Body shell PBR
        if (bodyShell && bodyShell.isMesh) {
          const mats = Array.isArray(bodyShell.material) ? bodyShell.material : [bodyShell.material];
          mats.forEach((m) => {
            if (!m) return;
            if (m.name === "KT_SilverBody" || m.name === "KT21_SilverBody") {
              m.metalness = 0.74;
              m.roughness = 0.26;
              m.envMapIntensity = 1.40;
            } else if (m.name === "KT_DarkFrame") {
              m.metalness = 0.26;
              m.roughness = 0.50;
            }
          });
        }

        // Faceplate black PBR
        if (faceplate && faceplate.isMesh) {
          const mats = Array.isArray(faceplate.material) ? faceplate.material : [faceplate.material];
          mats.forEach((m) => {
            if (!m) return;
            if (m.name === "KT_FaceplateBlack" || m.name === "KT21_FaceplateBlack") {
              m.metalness = 0.10;
              m.roughness = 0.16;
              m.envMapIntensity = 1.35;
              if (isNeo) {
                m.emissiveIntensity = 0.26;
              }
            }
          });
        }

        // Ribs magenta PBR
        if (ribsMesh && ribsMesh.isMesh) {
          const m = Array.isArray(ribsMesh.material) ? ribsMesh.material[0] : ribsMesh.material;
          if (m) {
            const ribHex = isNeo ? 0xf01070 : 0xe6005c;
            m.color.setHex(ribHex);
            m.emissive = new THREE.Color(ribHex);
            m.emissiveIntensity = isNeo ? 0.22 : 0.18;
            m.metalness = 0.20;
            m.roughness = 0.24;
            rig.ribsMat = m;
          }
        }

        // Green tactile confirm button
        if (btnGreen && btnGreen.isMesh) {
          const m = Array.isArray(btnGreen.material) ? btnGreen.material[0] : btnGreen.material;
          if (m) {
            m.color.setHex(0x14b866);
            m.emissive = new THREE.Color(0x00d964);
            m.emissiveIntensity = 0.28;
            m.metalness = 0.08;
            m.roughness = 0.16;
            rig.greenBtnMat = m;
          }
          rig.greenBtnBaseX = btnGreen.position.x;
          btnGreen.userData.isKTouchGreenBtn = true;
        }

        // Top translucent acrylic latch
        if (topLatch && topLatch.isMesh) {
          topLatch.material = new THREE.MeshPhysicalMaterial({
            color: 0xe6eaf0,
            metalness: 0.04,
            roughness: 0.14,
            clearcoat: 1.0,
            clearcoatRoughness: 0.08,
            transparent: true,
            opacity: 0.72,
            envMapIntensity: 1.35
          });
          topLatch.userData.isKTouchTopLatch = true;
        }

        // Recessed translucent LED touch-sensor bed + front 4x3 click/glow overlay
        if (screenPlane && screenPlane.isMesh) {
          screenPlane.material = rig.screenMat;
          screenPlane.raycast = () => {};
          if (ktouchRoot) {
            rig.touchOverlay = new THREE.Mesh(
              new THREE.PlaneGeometry(0.784, 0.570),
              rig.overlayMat
            );
            rig.touchOverlay.name = `ktouch_touch_overlay_${rig.era}`;
            // Sit tightly 0.0025 in front of physical card front face (0.209) to eliminate angled-view parallax ghosting
            rig.touchOverlay.position.set(0, 0, 0.2115);
            rig.touchOverlay.userData.isKTouchScreen = true;
            ktouchRoot.add(rig.touchOverlay);
          }
        }

        // Clear protective acrylic window over screen
        if (screenGlass && screenGlass.isMesh) {
          screenGlass.material = new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            metalness: 0.06,
            roughness: 0.04,
            clearcoat: 1.0,
            clearcoatRoughness: 0.03,
            transparent: true,
            opacity: 0.20,
            depthWrite: false,
            envMapIntensity: 1.65
          });
          screenGlass.raycast = () => {};
        }

        // Collect 6 grip orbs + apply 1:1 base-driver PBR materials to belt_frame_grips
        rig.gripOrbs = [];
        if (beltFrame) {
          beltFrame.traverse((obj) => {
            if (!obj.isMesh || !obj.name) return;
            if (obj.name.startsWith("grip_orb_")) {
              const idxMatch = obj.name.match(/_(\d)$/);
              const idx = idxMatch ? parseInt(idxMatch[1], 10) : 0;
              const col = isNeo ? 0xff2084 : CLASSIC_ORB_COLORS[idx % 3];
              const m = new THREE.MeshPhysicalMaterial({
                color: isNeo ? 0x11131a : 0xe4e6ea,
                emissive: new THREE.Color(col),
                emissiveIntensity: isNeo ? 0.44 : 0.22,
                roughness: 0.14,
                metalness: 0.02,
                clearcoat: 1.0,
                clearcoatRoughness: 0.06,
                transparent: true,
                opacity: 0.95
              });
              obj.material = m;
              rig.gripOrbs.push({ mat: m, color: col, index: idx, isNeo });
              return;
            }
            if (obj.name.startsWith("grip_ring_")) return;

            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            const upgraded = mats.map((m) => {
              if (!m) return m;
              if (m.name === "ClassicGripPewter") {
                return new THREE.MeshStandardMaterial({
                  color: 0xb2b4b8,
                  metalness: 0.62,
                  roughness: 0.34,
                  bumpMap: this.castBumpTex || null,
                  bumpScale: 0.009,
                  roughnessMap: this.castBumpTex || null,
                  envMapIntensity: 1.25,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "NeoGripCarbon") {
                return new THREE.MeshStandardMaterial({
                  color: 0x24262e,
                  metalness: 0.42,
                  roughness: 0.38,
                  bumpMap: this.castBumpTex || null,
                  bumpScale: 0.005,
                  roughnessMap: this.castBumpTex || null,
                  envMapIntensity: 1.15,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "NeoOrbRing") {
                return new THREE.MeshStandardMaterial({
                  color: 0xf01c80,
                  emissive: 0x5c062e,
                  emissiveIntensity: 0.45,
                  metalness: 0.18,
                  roughness: 0.26,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "ClassicOrbRing") {
                return new THREE.MeshStandardMaterial({
                  color: 0x161820,
                  emissive: 0x000000,
                  emissiveIntensity: 0.0,
                  metalness: 0.16,
                  roughness: 0.65,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "NeoDecadeLetter") {
                return new THREE.MeshStandardMaterial({
                  color: 0xdadce0,
                  metalness: 0.82,
                  roughness: 0.22,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "ClassicDecadeLetter") {
                return new THREE.MeshStandardMaterial({
                  color: 0x262930,
                  metalness: 0.45,
                  roughness: 0.38,
                  side: THREE.DoubleSide
                });
              }
              if (m.name === "CavityDark") {
                return new THREE.MeshStandardMaterial({
                  color: 0x0a0b0e,
                  metalness: 0.10,
                  roughness: 0.88,
                  side: THREE.DoubleSide
                });
              }
              return m;
            });
            obj.material = Array.isArray(obj.material) ? upgraded : upgraded[0];
          });
        }

        // Apply 1:1 base-driver PBR materials & textures onto driver_core_holstered (White Classic or Magenta Neo!)
        if (holsteredCore) {
          const coreFaceMat = isNeo
            ? new THREE.MeshPhysicalMaterial({
                color: 0xe2186e,
                metalness: 0.08,
                roughness: 0.24,
                clearcoat: 0.78,
                clearcoatRoughness: 0.14,
                envMapIntensity: 1.32,
                side: THREE.DoubleSide
              })
            : new THREE.MeshPhysicalMaterial({
                color: 0xe5e6e8,
                metalness: 0.04,
                roughness: 0.32,
                clearcoat: 0.50,
                clearcoatRoughness: 0.20,
                envMapIntensity: 1.25,
                side: THREE.DoubleSide
              });
          const coreDarkMat = new THREE.MeshStandardMaterial({
            color: 0x13151b,
            metalness: 0.24,
            roughness: 0.58,
            side: THREE.DoubleSide
          });
          const coreAluMat = new THREE.MeshPhysicalMaterial({
            color: 0xf7f8fa,
            map: this.concentricAluTex || null,
            roughnessMap: this.concentricAluTex || null,
            bumpMap: this.concentricAluTex || null,
            bumpScale: 0.008,
            metalness: 0.72,
            roughness: 0.24,
            clearcoat: 0.28,
            clearcoatRoughness: 0.18,
            envMapIntensity: 1.45,
            side: THREE.DoubleSide
          });

          holsteredCore.traverse((obj) => {
            if (!obj.isMesh) return;
            if (
              obj.name === "Circle.010_Material.001_0" ||
              (obj.material && (obj.material.name === "ClassicCoreFace" || obj.material.name === "NeoCoreFace"))
            ) {
              obj.material = coreFaceMat;
            } else if (obj.name === "Circle.010_Material.003_0") {
              obj.material = coreAluMat;
            } else if (obj.name === "Circle.010_Material.002_0") {
              obj.material = coreDarkMat;
            } else if (obj.name === "holstered_core_reticle") {
              const rMat = new THREE.MeshBasicMaterial({
                map: this.coreReticleTex || null,
                color: this.coreReticleTex ? 0xffffff : 0x991126,
                transparent: true,
                opacity: 0.80,
                depthWrite: false
              });
              obj.material = rMat;
              rig.holsteredCoreReticleMat = rMat;
              if (obj.geometry) {
                obj.geometry.computeBoundingBox();
                if (obj.geometry.boundingBox) {
                  const rc = new THREE.Vector3();
                  obj.geometry.boundingBox.getCenter(rc);
                  rig.holsteredCardBasePos.set(rc.x, rc.y, rc.z + 0.012);
                }
              }
            } else if (obj.name === "Circle.010_Material.006_0") {
              const m = new THREE.MeshPhysicalMaterial({
                color: 0x0ea64e,
                emissive: new THREE.Color(0x00e65a),
                emissiveIntensity: 0.85,
                metalness: 0.05,
                roughness: 0.08,
                clearcoat: 1.0,
                clearcoatRoughness: 0.06
              });
              obj.material = m;
              rig.coreLedMat = m;
            } else if (obj.name === "Circle.010_Material.004_0") {
              const m = new THREE.MeshPhysicalMaterial({
                color: 0x24040a,
                emissive: new THREE.Color(0x991126),
                emissiveIntensity: 0.16,
                metalness: 0.05,
                roughness: 0.08,
                clearcoat: 1.0,
                clearcoatRoughness: 0.05,
                transparent: true,
                opacity: 0.44
              });
              obj.material = m;
              rig.coreLensMat = m;
            }
          });

          if (this.bezelAOTex) {
            const normS = 3.84 / 3.844;
            const bezelAO = new THREE.Mesh(
              new THREE.PlaneGeometry(1.52 * normS, 1.52 * normS),
              new THREE.MeshBasicMaterial({
                map: this.bezelAOTex,
                transparent: true,
                opacity: 0.38,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -1
              })
            );
            bezelAO.position.set(0, 0.0068 * normS, 0.184);
            holsteredCore.add(bezelAO);
          }

          this._buildHolsteredCardMesh(rig, holsteredCore);
        }

        // Overview hitboxes (distinct 1:1 K-Touch center vs mirrored Right-Hip Holstered Core)
        rig.overviewHitbox = new THREE.Mesh(
          new THREE.BoxGeometry(3.35, 1.92, 0.95),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        rig.overviewHitbox.position.copy(rig.dockedPos);
        rig.overviewHitbox.userData.assemblyPart = "ktouch";
        rig.group.add(rig.overviewHitbox);

        rig.holsteredCoreHitbox = new THREE.Mesh(
          new THREE.BoxGeometry(1.90, 2.25, 0.85),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        rig.holsteredCoreHitbox.position.copy(rig.coreRestPos);
        if (holsteredCore) {
          rig.holsteredCoreHitbox.quaternion.copy(holsteredCore.quaternion);
        }
        rig.holsteredCoreHitbox.userData.assemblyPart = "holstered_core";
        rig.group.add(rig.holsteredCoreHitbox);

        rig.loaded = true;
        if (rig.slidingCardMesh) {
          rig.slidingCardMesh.visible = Boolean(rig.cardInserted || rig.cardAnim);
        }
        this._flushScreen(rig, true, true);
        if (typeof this.onEraLoaded === "function") {
          // Allow driver-3d.js to asynchronously compile shaders (KHR_parallel_shader_compile)
          // BEFORE showing the 55-mesh Complete GLB, eliminating the 570ms first-draw stall!
          const handled = this.onEraLoaded(rig.era, rig.group, rig, () => {
            this._syncVisibilityAndTransforms();
          });
          if (!handled) {
            this._syncVisibilityAndTransforms();
          }
        } else {
          this._syncVisibilityAndTransforms();
        }
      },
      (err) => {
        console.error(`[CompleteBeltController] Failed to load ${rig.era} Complete GLB:`, err);
      },
      isNeo ? "c21" : "comp"
    );
  }

  _getHolsteredCardTexture(url) {
    if (!url) return null;
    if (this.holsteredCardTexCache.has(url)) {
      const existing = this.holsteredCardTexCache.get(url);
      this.holsteredCardTexCache.delete(url);
      this.holsteredCardTexCache.set(url, existing);
      return existing;
    }
    const tex = new THREE.TextureLoader().load(url, () => {
      tex.needsUpdate = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.holsteredCardTexCache.set(url, tex);
    const MAX_HOLSTER_TEX = 12;
    if (this.holsteredCardTexCache.size > MAX_HOLSTER_TEX) {
      const rig = this._getRig();
      const activeF = rig && rig.holsteredCardFrontMat ? rig.holsteredCardFrontMat.map : null;
      const activeB = rig && rig.holsteredCardBackMat ? rig.holsteredCardBackMat.map : null;
      for (const [k, t] of this.holsteredCardTexCache.entries()) {
        if (this.holsteredCardTexCache.size <= MAX_HOLSTER_TEX) break;
        if (k === url || t === activeF || t === activeB) continue;
        this.holsteredCardTexCache.delete(k);
        if (t && typeof t.dispose === "function") t.dispose();
      }
    }
    return tex;
  }

  isAnimatingShadowParts() {
    const rig = this._getRig();
    if (!rig || !rig.group.visible) return false;
    return Boolean(
      rig.hardwareAnim ||
      rig.cardAnim ||
      rig.dockSnapStart > 0 ||
      rig.holsteredCardAnim ||
      rig.holsteredCardState === "staged"
    );
  }

  get activeHolsteredCardHitbox() {
    const rig = this._getRig();
    return (this.isCompleteActive && rig.holsteredCardState === "staged" && rig.holsteredCardMesh && rig.holsteredCardMesh.visible)
      ? rig.holsteredCardHitbox
      : null;
  }

  stageHolsteredCard(frontUrl, coreColor = "#e6005c", backUrl = "") {
    const rig = this._getRig();
    if (!rig.holsteredCardMesh || !rig.holsteredCardFrontMat) return false;
    const fTex = this._getHolsteredCardTexture(frontUrl);
    const bTex = this._getHolsteredCardTexture(backUrl || CLASSIC_CARD_BACK_URL);
    if (fTex) {
      rig.holsteredCardFrontMat.map = fTex;
      rig.holsteredCardFrontMat.emissiveMap = fTex;
      rig.holsteredCardFrontMat.needsUpdate = true;
    }
    if (bTex && rig.holsteredCardBackMat) {
      rig.holsteredCardBackMat.map = bTex;
      rig.holsteredCardBackMat.emissiveMap = bTex;
      rig.holsteredCardBackMat.needsUpdate = true;
    }
    rig.holsteredCardColor.set(coreColor || "#e6005c");
    rig.holsteredCardState = "staged";
    rig.holsteredCardAnim = null;
    rig.holsteredTriggerStart = -1;
    rig.holsteredStagedPose = { x: 0, y: 1.68, z: 0.08, rotX: 0, rotY: 0, rotZ: 0 };
    rig.holsteredCardMesh.visible = true;
    return true;
  }

  setHolsteredStagedPose(pose) {
    const rig = this._getRig();
    if (!pose) return;
    rig.holsteredStagedPose = pose;
  }

  finalizeStagedHolsteredCard(coreColor = null) {
    const rig = this._getRig();
    if (coreColor) rig.holsteredCardColor.set(coreColor);
    rig.holsteredCardState = "inserted";
    rig.holsteredCardAnim = null;
    rig.holsteredStagedPose = null;
    rig.holsteredTriggerStart = -1;
    if (rig.holsteredCardMesh) {
      rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
      rig.holsteredCardMesh.rotation.set(0, Math.PI, 0);
      rig.holsteredCardMesh.visible = true;
    }
  }

  insertHolsteredCard(frontUrl, coreColor = "#e6005c", backUrl = "") {
    const rig = this._getRig();
    if (!rig.holsteredCardMesh || !rig.holsteredCardFrontMat) return false;
    const fTex = this._getHolsteredCardTexture(frontUrl);
    const bTex = this._getHolsteredCardTexture(backUrl || CLASSIC_CARD_BACK_URL);
    if (fTex) {
      rig.holsteredCardFrontMat.map = fTex;
      rig.holsteredCardFrontMat.emissiveMap = fTex;
      rig.holsteredCardFrontMat.needsUpdate = true;
    }
    if (bTex && rig.holsteredCardBackMat) {
      rig.holsteredCardBackMat.map = bTex;
      rig.holsteredCardBackMat.emissiveMap = bTex;
      rig.holsteredCardBackMat.needsUpdate = true;
    }
    rig.holsteredCardColor.set(coreColor || "#e6005c");
    rig.holsteredCardState = "inserted";
    rig.holsteredTriggerStart = -1;
    rig.holsteredCardAnim = { startTime: performance.now(), duration: 680 };
    rig.holsteredCardMesh.visible = true;
    return true;
  }

  triggerHolsteredCard(coreColor = null) {
    const rig = this._getRig();
    if (coreColor) rig.holsteredCardColor.set(coreColor);
    rig.holsteredCardState = "triggered";
    rig.holsteredTriggerStart = performance.now();
    rig.activatePulseUntil = performance.now() + 1400;
    if (rig.holsteredCardMesh) {
      rig.holsteredCardAnim = null;
      rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
      rig.holsteredCardMesh.rotation.set(0, Math.PI, 0);
      rig.holsteredCardMesh.visible = true;
    }
  }

  clearHolsteredCard(era = null) {
    const targets = era ? [this._getRig(era)] : [this.rigs.classic, this.rigs.neo];
    for (const rig of targets) {
      rig.holsteredCardState = "empty";
      rig.holsteredCardAnim = null;
      rig.holsteredStagedPose = null;
      rig.holsteredTriggerStart = -1;
      if (rig.holsteredCardMesh) {
        rig.holsteredCardMesh.visible = false;
        rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
        rig.holsteredCardMesh.rotation.set(0, 0, 0);
      }
    }
  }

  getHolsteredCoreWorldPos(target = new THREE.Vector3()) {
    const rig = this._getRig();
    const holsteredCore = rig.nodes.driver_core_holstered;
    if (holsteredCore) {
      holsteredCore.getWorldPosition(target);
      return target;
    }
    return target.copy(rig.coreRestPos);
  }

  _clearCascadeTimers(rig = this._getRig()) {
    for (const id of rig.cascadeTimers) clearTimeout(id);
    rig.cascadeTimers = [];
  }

  setActiveEra(era) {
    const next = era === "neo" ? "neo" : "classic";
    if (this.activeEra !== next) {
      this.activeEra = next;
    }
    if (this.isCompleteActive || this.operatingPreview) {
      this.ensureEraInitialized(next);
    }
    this._syncVisibilityAndTransforms();
  }

  setStandbyRingActive(era, active) {
    const targets = era ? [this._getRig(era)] : [this.rigs.classic, this.rigs.neo];
    const next = Boolean(active);
    for (const rig of targets) {
      rig.standbyRingActive = next;
      this._redrawScreen(rig);
    }
  }

  clearEraState(era = null) {
    const targets = era ? [this._getRig(era)] : [this.rigs.classic, this.rigs.neo];
    for (const rig of targets) {
      this._clearCascadeTimers(rig);
      if (rig.singleFlashTimer) { clearTimeout(rig.singleFlashTimer); rig.singleFlashTimer = null; }
      rig.ledShowStart = -1;
      rig.ledShowStep = -1;
      rig.cardInserted = false;
      rig.cardAnim = null;
      rig.insertFlashUntil = 0;
      rig.litTiles.clear();
      rig.tappedRiders.clear();
      rig.standbyReady = false;
      rig.standbyRingActive = false;
      rig.summonTargetId = null;
      rig.summonQueue = [];
      rig.summonAnim = null;
      rig.hoveredTileId = null;
      rig.swipeTrail = [];
      rig.activatePulseUntil = 0;
      if (rig.slidingCardMesh) rig.slidingCardMesh.visible = false;
      this.clearHolsteredCard(rig.era);
      this._redrawScreen(rig);
    }
  }

  setCompleteActive(active, { snap = false } = {}) {
    const wasComplete = this.isCompleteActive;
    this.isCompleteActive = Boolean(active);
    const rig = this._getRig();
    if (this.isCompleteActive) {
      this.ensureEraInitialized(this.activeEra);
      this.operatingPreview = false;
      this.poseMode = "docked";
      if (snap) {
        rig.dockSnapStart = performance.now();
      }
    } else {
      if (wasComplete) {
        this.clearEraState();
      } else {
        this.clearHolsteredCard();
      }
    }
    this._syncVisibilityAndTransforms();
  }

  setOperatingPreview(era, active) {
    const targetEra = era === "neo" ? "neo" : "classic";
    this.activeEra = targetEra;
    this.operatingPreview = Boolean(active);
    if (this.operatingPreview) {
      this.ensureEraInitialized(targetEra);
    }
    if (this.operatingPreview && !this.isCompleteActive) {
      this.poseMode = "handheld";
    } else {
      this.poseMode = "docked";
    }
    this._syncVisibilityAndTransforms();
  }

  setPoseMode(mode) {
    this.poseMode = mode === "handheld" ? "handheld" : "docked";
    this._syncVisibilityAndTransforms();
  }

  setHighlight(on) {
    this._getRig().overviewHighlight = Boolean(on);
  }

  setHoveredTile(tileId) {
    const rig = this._getRig();
    const next = tileId || null;
    if (rig.hoveredTileId === next) return;
    rig.hoveredTileId = next;
    this._redrawScreen(rig, { base: false, overlay: true });
  }

  pushSwipeTrailUV(uv) {
    const rig = this._getRig();
    if (!uv || !rig.cardInserted) return;
    const now = performance.now();
    rig.swipeTrail.push({ u: uv.x, v: 1 - uv.y, time: now });
    if (rig.swipeTrail.length > 22) rig.swipeTrail.shift();
    this._redrawScreen(rig, { base: false, overlay: true });
  }

  clearSwipeTrail() {
    const rig = this._getRig();
    if (rig.swipeTrail.length === 0) return;
    rig.swipeTrail = [];
    this._redrawScreen(rig, { base: false, overlay: true });
  }

  triggerDockSnap() {
    this._getRig().dockSnapStart = performance.now();
  }

  _syncVisibilityAndTransforms() {
    for (const era of ["classic", "neo"]) {
      const rig = this.rigs[era];
      const isSelectedEra = this.activeEra === era;
      // Never hide or override an actively running K-Touch hardware enter/exit animation
      // (prevents belt from vanishing if user clicks "完整腰带" during/right after Complete transform)
      if (rig.hardwareAnim) {
        rig.group.visible = isSelectedEra;
        continue;
      }
      const showRig = isSelectedEra && (this.isCompleteActive || this.operatingPreview);
      rig.group.visible = showRig;
      rig.group.position.copy(this.completeBeltOffset[era]);

      const beltFrame = rig.nodes.belt_frame_grips;
      const holsteredCore = rig.nodes.driver_core_holstered;
      const ktouchRoot = rig.nodes.ktouch_root;

      const showFullBelt = isSelectedEra && this.isCompleteActive;
      if (beltFrame) beltFrame.visible = showFullBelt;
      if (holsteredCore) holsteredCore.visible = showFullBelt;
      if (rig.overviewHitbox) rig.overviewHitbox.visible = showFullBelt;
      if (rig.holsteredCoreHitbox) rig.holsteredCoreHitbox.visible = showFullBelt;

      if (ktouchRoot) {
        if (isSelectedEra && this.poseMode === "handheld" && !this.isCompleteActive) {
          ktouchRoot.position.copy(this.handheldPos);
        } else {
          ktouchRoot.position.copy(rig.dockedPos).add(this.ktouchDockedOffset[era]);
        }
      }
    }
  }

  insertPanelCard(era = this.activeEra, { instant = false } = {}) {
    const rig = this.ensureEraInitialized(era);
    this.activeEra = rig.era;
    this._clearCascadeTimers(rig);
    if (rig.singleFlashTimer) { clearTimeout(rig.singleFlashTimer); rig.singleFlashTimer = null; }
    rig.ledShowStart = -1;
    rig.cardInserted = false;
    rig.litTiles.clear();
    rig.tappedRiders.clear();
    rig.standbyReady = false;
    rig.summonTargetId = null;
    rig.summonQueue = [];
    rig.summonAnim = null;
    rig.hoveredTileId = null;
    rig.swipeTrail = [];

    if (instant) {
      rig.cardAnim = null;
      rig.cardInserted = true;
      if (rig.slidingCardMesh) {
        rig.slidingCardMesh.position.copy(rig.cardDockedPos);
        rig.slidingCardMesh.rotation.set(0, 0, 0);
        rig.slidingCardMesh.visible = true;
      }
      this._redrawScreen(rig);
      return true;
    }

    rig.cardAnim = { startTime: performance.now(), duration: 680 };
    if (rig.slidingCardMesh) {
      rig.slidingCardMesh.visible = true;
    }
    this._redrawScreen(rig);
    return true;
  }

  runActivationCascade(onComplete) {
    const rig = this._getRig();
    this._clearCascadeTimers(rig);
    if (!rig.cardInserted) {
      rig.cardAnim = null;
      rig.cardInserted = true;
    }
    if (rig.slidingCardMesh) {
      rig.slidingCardMesh.position.copy(rig.cardDockedPos);
      rig.slidingCardMesh.rotation.set(0, 0, 0);
      rig.slidingCardMesh.visible = true;
    }
    rig.litTiles.clear();
    const order = rig.cfg.sweepSchedule.map((s) => s.id);
    order.forEach((id, idx) => {
      const tid = setTimeout(() => {
        rig.litTiles.add(id);
        rig.activatePulseUntil = performance.now() + 900;
        this._redrawScreen(rig);
      }, idx * 40);
      rig.cascadeTimers.push(tid);
    });
    const endTid = setTimeout(() => {
      rig.activatePulseUntil = performance.now() + 1800;
      if (typeof onComplete === "function") onComplete();
    }, order.length * 40 + 60);
    rig.cascadeTimers.push(endTid);
  }

  _resetMechanicalRig(rig) {
    if (rig.wingLeft) rig.wingLeft.position.copy(rig.wingLeftBasePos);
    if (rig.wingRight) rig.wingRight.position.copy(rig.wingRightBasePos);
    const holsteredCore = rig.nodes.driver_core_holstered;
    if (holsteredCore) {
      holsteredCore.position.copy(rig.coreRestPos);
      holsteredCore.quaternion.copy(rig.coreRestQuat);
    }
    const ktouchRoot = rig.nodes.ktouch_root;
    if (ktouchRoot) ktouchRoot.visible = true;
  }

  isHardwareAnimRunning() {
    return Boolean(this.rigs.classic.hardwareAnim || this.rigs.neo.hardwareAnim);
  }

  cancelHardwareAnim() {
    for (const rig of [this.rigs.classic, this.rigs.neo]) {
      this._clearCascadeTimers(rig);
      rig.hardwareAnim = null;
      rig.summonAnim = null;
      this._resetMechanicalRig(rig);
    }
    this._syncVisibilityAndTransforms();
  }

  startSummonAnimation(riderIdsOrSingle, durationMs = 5200) {
    const rig = this._getRig();
    const list = Array.isArray(riderIdsOrSingle)
      ? riderIdsOrSingle.filter(Boolean)
      : (riderIdsOrSingle ? [riderIdsOrSingle] : []);
    if (!rig.cardInserted || list.length === 0) return;
    if (rig.singleFlashTimer) {
      clearTimeout(rig.singleFlashTimer);
      rig.singleFlashTimer = null;
    }
    rig.ledShowStart = -1;
    rig.standbyReady = false;
    rig.summonTargetId = list[0];
    rig.summonQueue = [...list];
    const now = performance.now();
    rig.summonAnim = {
      riderId: list[0],
      riderIds: [...list],
      startTime: now,
      durationMs: Math.max(1800, Number(durationMs) || 5200),
      flashFUntil: now + 380
    };
    rig.litTiles = new Set([...list, "final_f"]);
    rig.activatePulseUntil = now + Math.max(1800, Number(durationMs) || 5200);
    this._redrawScreen(rig);
  }

  /**
   * Show-accurate physical hardware transformation sequence for both Classic & Neo Complete 21:
   * Phase 1 (optional sweep) -> Phase 2 grips open & core detaches to right hip -> Phase 3 K-Touch docks & grips slam closed -> post-lock LED show -> ALL LEDs OFF.
   */
  startHardwareTransform({ era = this.activeEra, skipSweep = false, onPhase, onComplete } = {}) {
    const rig = this.ensureEraInitialized(era);
    this.activeEra = rig.era;
    this.cancelHardwareAnim();

    rig.cardAnim = null;
    rig.cardInserted = true;
    rig.standbyReady = false;
    rig.summonTargetId = null;
    rig.summonQueue = [];
    rig.summonAnim = null;
    this.clearHolsteredCard(rig.era);
    rig.hoveredTileId = null;
    this.operatingPreview = true;
    this.poseMode = "handheld";
    this._syncVisibilityAndTransforms();
    rig.group.visible = true;

    if (skipSweep) {
      for (const t of rig.cfg.grid) {
        if (t.action === "toggle" || t.action === "activate") {
          rig.litTiles.add(t.id);
        }
      }
      rig.activatePulseUntil = performance.now() + 2200;
    } else {
      rig.litTiles.clear();
    }

    if (rig.slidingCardMesh) {
      rig.slidingCardMesh.position.copy(rig.cardDockedPos);
      rig.slidingCardMesh.rotation.set(0, 0, 0);
      rig.slidingCardMesh.visible = true;
    }
    this._resetMechanicalRig(rig);

    const beltFrame = rig.nodes.belt_frame_grips;
    const holsteredCore = rig.nodes.driver_core_holstered;
    const ktouchRoot = rig.nodes.ktouch_root;
    if (beltFrame) beltFrame.visible = false;
    if (holsteredCore) holsteredCore.visible = false;
    if (ktouchRoot) {
      ktouchRoot.visible = true;
      ktouchRoot.position.copy(this.handheldPos);
    }

    rig.hardwareAnim = {
      mode: "enter",
      skipSweep: Boolean(skipSweep),
      startTime: performance.now(),
      sweepIdx: skipSweep ? rig.cfg.sweepSchedule.length : -1,
      phase2Fired: false,
      phase3aFired: false,
      phase3bFired: false,
      onPhase: onPhase || null,
      onComplete: onComplete || null
    };
    this._redrawScreen(rig);
  }

  /**
   * Reverse physical hardware exit (Complete -> Base) for both Classic & Neo Complete 21.
   */
  startHardwareExit({ era = this.activeEra, onPhase, onComplete } = {}) {
    const rig = this.ensureEraInitialized(era);
    this.activeEra = rig.era;
    this._clearCascadeTimers(rig);
    rig.hardwareAnim = null;
    this.clearHolsteredCard(rig.era);
    rig.group.visible = true;
    this._resetMechanicalRig(rig);

    const beltFrame = rig.nodes.belt_frame_grips;
    const holsteredCore = rig.nodes.driver_core_holstered;
    const ktouchRoot = rig.nodes.ktouch_root;
    if (beltFrame) beltFrame.visible = true;
    if (holsteredCore) holsteredCore.visible = true;
    if (ktouchRoot) {
      ktouchRoot.visible = true;
      ktouchRoot.position.copy(rig.dockedPos).add(this.ktouchDockedOffset[rig.era]);
    }

    rig.hardwareAnim = {
      mode: "exit",
      startTime: performance.now(),
      openFired: false,
      closeFired: false,
      onPhase: onPhase || null,
      onComplete: onComplete || null
    };
  }

  resetSession() {
    for (const rig of [this.rigs.classic, this.rigs.neo]) {
      this._clearCascadeTimers(rig);
      if (rig.singleFlashTimer) { clearTimeout(rig.singleFlashTimer); rig.singleFlashTimer = null; }
      rig.hardwareAnim = null;
      rig.ledShowStart = -1;
      rig.ledShowStep = -1;
      rig.cardInserted = false;
      rig.cardAnim = null;
      rig.insertFlashUntil = 0;
      rig.litTiles.clear();
      rig.tappedRiders.clear();
      rig.standbyReady = false;
      rig.summonTargetId = null;
      rig.summonQueue = [];
      rig.summonAnim = null;
      this.clearHolsteredCard(rig.era);
      rig.hoveredTileId = null;
      rig.swipeTrail = [];
      rig.activatePulseUntil = 0;
      if (rig.slidingCardMesh) rig.slidingCardMesh.visible = false;
      this._resetMechanicalRig(rig);
      this._redrawScreen(rig);
    }
    this.operatingPreview = false;
    this.isCompleteActive = false;
    this.poseMode = "docked";
    this._syncVisibilityAndTransforms();
  }

  pickTileFromUV(uv) {
    const rig = this._getRig();
    if (!uv || !rig.cardInserted) return null;
    const col = Math.max(0, Math.min(3, Math.floor(uv.x * 4)));
    const row = Math.max(0, Math.min(2, Math.floor((1 - uv.y) * 3)));
    return rig.cfg.grid.find((t) => t.row === row && t.col === col) || null;
  }

  tapTile(tileId) {
    const rig = this._getRig();
    const era = rig.era;
    if (!rig.cardInserted) {
      return { needsCard: true, era };
    }
    const tile = rig.cfg.grid.find((t) => t.id === tileId);
    if (!tile) return null;

    // Post-transform Complete / Complete 21 Form: Final Form Rider Summon mode
    if (this.isCompleteActive) {
      if (rig.singleFlashTimer) {
        clearTimeout(rig.singleFlashTimer);
        rig.singleFlashTimer = null;
      }
      rig.ledShowStart = -1;
      rig.standbyReady = false;

      if (tile.action === "cancel") {
        rig.summonAnim = null;
        rig.summonTargetId = null;
        rig.summonQueue = [];
        rig.litTiles.clear();
        this._redrawScreen(rig);
        return { tile, action: "cancel", era, mode: "complete", litCount: 0, queue: [] };
      }

      if (tile.action === "toggle") {
        // In Neo Complete 21, Zi-O & Zero-Two only speak their standalone voice (no Final Form summon required)
        if (tile.noSummon) {
          rig.summonAnim = null;
          rig.litTiles = new Set([...rig.summonQueue, tile.id]);
          this._redrawScreen(rig);
          rig.singleFlashTimer = setTimeout(() => {
            if (!rig.summonAnim) {
              rig.litTiles = new Set(rig.summonQueue);
              this._redrawScreen(rig);
            }
            rig.singleFlashTimer = null;
          }, 850);
          return { tile, action: "complete_voice_only", riderId: tile.id, era, mode: "complete", litCount: rig.summonQueue.length, queue: [...rig.summonQueue] };
        }
        // If a previous summon animation was still running, start a fresh queue cleanly
        if (rig.summonAnim) {
          rig.summonAnim = null;
          rig.summonQueue = [];
          rig.litTiles.clear();
        }
        // Deduplication rule: pressing the same Rider twice before F discards the duplicate input!
        if (rig.summonQueue.includes(tile.id)) {
          return {
            tile,
            action: "summon_duplicate",
            riderId: tile.id,
            era,
            mode: "complete",
            litCount: rig.summonQueue.length,
            queue: [...rig.summonQueue]
          };
        }
        rig.summonQueue.push(tile.id);
        rig.summonTargetId = tile.id;
        rig.litTiles.add(tile.id);
        this._redrawScreen(rig);
        return {
          tile,
          action: "summon_select",
          riderId: tile.id,
          era,
          mode: "complete",
          litCount: rig.summonQueue.length,
          queue: [...rig.summonQueue]
        };
      }

      if (tile.action === "final") {
        if (rig.summonQueue.length === 0) {
          rig.summonAnim = null;
          rig.litTiles = new Set(["final_f"]);
          this._redrawScreen(rig);
          rig.singleFlashTimer = setTimeout(() => {
            rig.litTiles.delete("final_f");
            this._redrawScreen(rig);
            rig.singleFlashTimer = null;
          }, 420);
          return { tile, action: "summon_need_rider", era, mode: "complete", litCount: 0, queue: [] };
        }
        const targets = [...rig.summonQueue];
        return {
          tile,
          action: "summon_execute",
          riderId: targets[0],
          riderIds: targets,
          era,
          mode: "complete",
          litCount: targets.length,
          queue: targets
        };
      }

      // DECADE emblem tapped while already in Classic Complete Form
      rig.summonAnim = null;
      rig.litTiles = new Set([...rig.summonQueue, "decade"]);
      rig.activatePulseUntil = performance.now() + 900;
      this._redrawScreen(rig);
      rig.singleFlashTimer = setTimeout(() => {
        if (!rig.summonAnim) {
          rig.litTiles = new Set(rig.summonQueue);
          this._redrawScreen(rig);
        }
        rig.singleFlashTimer = null;
      }, 900);
      return { tile, action: "complete_decade", era, mode: "complete", litCount: rig.summonQueue.length, queue: [...rig.summonQueue] };
    }

    // Pre-transform K-Touch / K-Touch 21 mode
    if (tile.action === "cancel") {
      this._clearCascadeTimers(rig);
      if (rig.singleFlashTimer) { clearTimeout(rig.singleFlashTimer); rig.singleFlashTimer = null; }
      rig.ledShowStart = -1;
      rig.standbyReady = false;
      rig.standbyRingActive = false;
      rig.litTiles.clear();
      rig.tappedRiders.clear();
      this._redrawScreen(rig);
      return { tile, action: "cancel", era, litCount: 0, requiredCount: rig.cfg.requiredCount };
    }

    if (tile.action === "activate" || (era === "neo" && tile.action === "final")) {
      const allLit = rig.tappedRiders.size >= rig.cfg.requiredCount;
      const canActivate = allLit && rig.standbyRingActive;
      if (!canActivate) {
        return {
          tile,
          action: "need_standby_ready",
          activated: false,
          allLit,
          standbyRingActive: rig.standbyRingActive,
          era,
          litCount: rig.tappedRiders.size,
          requiredCount: rig.cfg.requiredCount
        };
      }
      if (rig.singleFlashTimer) { clearTimeout(rig.singleFlashTimer); rig.singleFlashTimer = null; }
      rig.standbyReady = false;
      rig.standbyRingActive = false;
      for (const t of rig.cfg.grid) {
        if (t.action === "toggle" || t.action === "activate" || (era === "neo" && t.action === "final")) {
          rig.litTiles.add(t.id);
          if (t.action === "toggle") rig.tappedRiders.add(t.id);
        }
      }
      rig.activatePulseUntil = performance.now() + 1800;
      this._redrawScreen(rig);
      return {
        tile,
        action: "activate",
        activated: true,
        wasAllNineReady: true,
        wasAllReady: true,
        era,
        litCount: rig.cfg.requiredCount,
        requiredCount: rig.cfg.requiredCount
      };
    }

    if (tile.action === "final") {
      rig.litTiles.add("final_f");
      rig.activatePulseUntil = performance.now() + 900;
      this._redrawScreen(rig);
      if (rig.singleFlashTimer) clearTimeout(rig.singleFlashTimer);
      rig.singleFlashTimer = setTimeout(() => {
        rig.litTiles.delete("final_f");
        this._redrawScreen(rig);
        rig.singleFlashTimer = null;
      }, 850);
      return { tile, action: "final", era, litCount: rig.tappedRiders.size, requiredCount: rig.cfg.requiredCount };
    }

    // Cumulative stay-lit Rider press
    if (rig.singleFlashTimer) {
      clearTimeout(rig.singleFlashTimer);
      rig.singleFlashTimer = null;
    }
    rig.ledShowStart = -1;
    const alreadyTapped = rig.tappedRiders.has(tile.id);
    rig.tappedRiders.add(tile.id);
    rig.litTiles.add(tile.id);
    const allReady = rig.tappedRiders.size >= rig.cfg.requiredCount;
    rig.standbyReady = allReady;
    this._redrawScreen(rig);

    return {
      tile,
      action: "toggle",
      isLit: true,
      wasAlreadyLit: alreadyTapped,
      litCount: rig.tappedRiders.size,
      requiredCount: rig.cfg.requiredCount,
      allNineReady: allReady,
      allReady,
      era
    };
  }

  pressGreenButton() {
    const rig = this._getRig();
    rig.btnPressUntil = performance.now() + 220;
    if (!rig.cardInserted) {
      return { needsCard: true, era: rig.era };
    }
    // In Complete Form, pressing right green button clears any pending summon selection (especially useful for Neo K-Touch 21 which has no C tile!)
    if (this.isCompleteActive) {
      rig.summonAnim = null;
      rig.summonTargetId = null;
      rig.summonQueue = [];
      rig.litTiles.clear();
      this._redrawScreen(rig);
      return {
        action: "clear_complete",
        era: rig.era,
        cardInserted: true,
        litCount: 0
      };
    }
    const allLit = rig.tappedRiders.size >= rig.cfg.requiredCount;
    if (!allLit || !rig.standbyRingActive) {
      return {
        action: "need_standby_ready",
        era: rig.era,
        cardInserted: true,
        allLit,
        standbyRingActive: rig.standbyRingActive,
        litCount: rig.tappedRiders.size,
        requiredCount: rig.cfg.requiredCount
      };
    }
    rig.standbyReady = false;
    rig.standbyRingActive = false;
    return {
      action: "confirm",
      era: rig.era,
      cardInserted: true,
      wasAllReady: true,
      litCount: rig.tappedRiders.size,
      requiredCount: rig.cfg.requiredCount
    };
  }

  _redrawScreen(rig, { base = true, overlay = true } = {}) {
    if (!rig) return;
    if (base) rig.screenDirty = true;
    if (overlay) rig.overlayDirty = true;
  }

  _flushScreen(rig, forceBase = false, forceOverlay = false) {
    if (!rig || !rig.screenCtx || !rig.overlayCtx) return;
    const doBase = forceBase || rig.screenDirty;
    const doOverlay = forceOverlay || rig.overlayDirty;
    if (!doBase && !doOverlay) return;
    rig.screenDirty = false;
    rig.overlayDirty = false;

    const ctx = rig.screenCtx;
    const octx = rig.overlayCtx;
    const W = rig.screenW;
    const H = rig.screenH;
    const cw = W / 4;
    const ch = H / 3;
    const now = performance.now();

    // 1. Recessed translucent LED backing behind the physical card (only redraw/upload when base state changed)
    if (doBase) {
      ctx.clearRect(0, 0, W, H);
      if (rig.cfg.standbyGrid) {
        // Official DX K-Touch 21 empty standby: smokey-gray fine 4x3 grid!
        const g = ctx.createRadialGradient(W * 0.5, H * 0.48, 16, W * 0.5, H * 0.5, W * 0.68);
        g.addColorStop(0, "rgba(74, 78, 88, 0.94)");
        g.addColorStop(0.7, "rgba(50, 53, 62, 0.96)");
        g.addColorStop(1, "rgba(28, 30, 36, 0.98)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);

        if (!rig.cardInserted) {
          ctx.strokeStyle = "rgba(180, 186, 198, 0.28)";
          ctx.lineWidth = 2;
          for (let c = 1; c < 4; c++) {
            ctx.beginPath();
            ctx.moveTo(c * cw, 10);
            ctx.lineTo(c * cw, H - 10);
            ctx.stroke();
          }
          for (let r = 1; r < 3; r++) {
            ctx.beginPath();
            ctx.moveTo(10, r * ch);
            ctx.lineTo(W - 10, r * ch);
            ctx.stroke();
          }
          ctx.strokeStyle = "rgba(200, 206, 218, 0.22)";
          ctx.lineWidth = 1;
          for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 3; r++) {
              ctx.strokeRect(c * cw + 8, r * ch + 8, cw - 16, ch - 16);
            }
          }
        }
      } else {
        // Authentic Classic CSM empty standby: cool dark steel-blue-gray matte sensor pad
        const g = ctx.createRadialGradient(W * 0.5, H * 0.46, 18, W * 0.5, H * 0.5, W * 0.65);
        g.addColorStop(0, "rgba(48, 64, 86, 0.90)");
        g.addColorStop(0.68, "rgba(30, 42, 58, 0.95)");
        g.addColorStop(1, "rgba(16, 22, 32, 0.98)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }

      if (rig.cardInserted) {
        for (const tile of rig.cfg.grid) {
          if (!rig.litTiles.has(tile.id)) continue;
          const cx = (tile.col + 0.5) * cw;
          const cy = (tile.row + 0.5) * ch;
          const led = ctx.createRadialGradient(cx, cy, 4, cx, cy, cw * 0.62);
          led.addColorStop(0, "rgba(255, 118, 32, 0.96)");
          led.addColorStop(0.48, "rgba(242, 20, 32, 0.60)");
          led.addColorStop(1, "rgba(180, 0, 20, 0.0)");
          ctx.fillStyle = led;
          ctx.fillRect(tile.col * cw, tile.row * ch, cw, ch);
        }
      } else {
        ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
        ctx.lineWidth = 14;
        ctx.strokeRect(7, 7, W - 14, H - 14);
        if (this.operatingPreview && this.activeEra === rig.era && !rig.cardAnim) {
          ctx.fillStyle = "rgba(225, 232, 245, 0.62)";
          ctx.font = "600 17px 'Segoe UI', 'Microsoft YaHei', sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(rig.cfg.emptyHint, W / 2, H * 0.5);
        }
      }
      rig.screenTex.needsUpdate = true;
    }

    if (!doOverlay) return;

    // 2. Click-through transparent orange-crimson LED backlight bloom right over the physical card crests
    octx.clearRect(0, 0, W, H);
    if (rig.cardInserted && rig.cardFrontCanvas) {
      const srcW = rig.cardFrontCanvas.width;
      const srcH = rig.cardFrontCanvas.height;
      const crop = rig.cfg.crop;
      const sx = crop.u0 * srcW;
      const sy = crop.v0 * srcH;
      const sw = (crop.u1 - crop.u0) * srcW;
      const sh = (crop.v1 - crop.v0) * srcH;

      if (now < rig.insertFlashUntil) {
        const flashP = Math.max(0, (rig.insertFlashUntil - now) / 280);
        const fg = octx.createRadialGradient(W * 0.5, H * 0.5, 16, W * 0.5, H * 0.5, W * 0.62);
        fg.addColorStop(0, `rgba(255, 138, 64, ${(0.72 * flashP).toFixed(3)})`);
        fg.addColorStop(0.58, `rgba(235, 36, 48, ${(0.42 * flashP).toFixed(3)})`);
        fg.addColorStop(1, "rgba(200, 12, 28, 0)");
        octx.fillStyle = fg;
        octx.fillRect(0, 0, W, H);
      }

      const atlas = rig.crestTileAtlas;
      for (const tile of rig.cfg.grid) {
        const dx = tile.col * cw;
        const dy = tile.row * ch;
        const cx = dx + cw * 0.5;
        const cy = dy + ch * 0.5;
        const isLit = rig.litTiles.has(tile.id);
        const isStandbyActivate = ((rig.era === "classic" && tile.id === "decade") || (rig.era === "neo" && tile.id === "final_f")) && rig.standbyRingActive && !this.isCompleteActive;
        const isHover = rig.hoveredTileId === tile.id;

        if (isLit || isStandbyActivate) {
          octx.save();
          let glowAlpha = 1.0;
          if (isStandbyActivate && !isLit) {
            glowAlpha = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(now * 0.014));
          } else if (
            rig.summonAnim &&
            now >= rig.summonAnim.flashFUntil &&
            (tile.id === rig.summonAnim.riderId || (rig.summonAnim.riderIds && rig.summonAnim.riderIds.includes(tile.id)))
          ) {
            glowAlpha = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin((now - rig.summonAnim.startTime) * 0.022));
          }
          octx.globalAlpha = glowAlpha;
          const rad = octx.createRadialGradient(cx, cy, 3, cx, cy, cw * 0.62);
          if (tile.id === "decade" || (rig.era === "neo" && tile.id === "final_f") || tile.id === "zero_two" || tile.id === "zio") {
            rad.addColorStop(0, "rgba(255, 96, 62, 0.92)");
            rad.addColorStop(0.42, "rgba(248, 18, 48, 0.66)");
            rad.addColorStop(0.80, "rgba(198, 0, 32, 0.18)");
            rad.addColorStop(1, "rgba(170, 0, 24, 0.0)");
          } else {
            rad.addColorStop(0, "rgba(255, 118, 36, 0.92)");
            rad.addColorStop(0.42, "rgba(242, 20, 32, 0.62)");
            rad.addColorStop(0.80, "rgba(190, 0, 20, 0.16)");
            rad.addColorStop(1, "rgba(160, 0, 16, 0.0)");
          }
          octx.fillStyle = rad;
          octx.fillRect(dx - 6, dy - 6, cw + 12, ch + 12);

          octx.globalAlpha = 0.98 * glowAlpha;
          if (atlas) {
            // Zero-shadowBlur pre-baked crimson glow tile stamp (1:1 identical, ~15x faster!)
            octx.drawImage(
              atlas.canvas,
              tile.col * atlas.cellW, tile.row * atlas.cellH, atlas.cellW, atlas.cellH,
              dx - atlas.pad, dy - atlas.pad, atlas.cellW, atlas.cellH
            );
          } else {
            const csx = sx + (tile.col / 4) * sw;
            const csy = sy + (tile.row / 3) * sh;
            const crestSrc = rig.crimsonCrestCanvas || rig.cardFrontCanvas;
            octx.drawImage(crestSrc, csx, csy, sw / 4, sh / 3, dx, dy, cw, ch);
          }
          octx.restore();
        } else if (isHover) {
          octx.save();
          const hrad = octx.createRadialGradient(cx, cy, 2, cx, cy, cw * 0.52);
          hrad.addColorStop(0, "rgba(255, 210, 218, 0.30)");
          hrad.addColorStop(0.65, "rgba(255, 140, 160, 0.10)");
          hrad.addColorStop(1, "rgba(255, 120, 140, 0.0)");
          octx.fillStyle = hrad;
          octx.fillRect(dx, dy, cw, ch);
          octx.restore();
        }
      }

      if (rig.swipeTrail.length > 0) {
        const cutoff = now - 340;
        rig.swipeTrail = rig.swipeTrail.filter((pt) => pt.time >= cutoff);
        if (rig.swipeTrail.length > 1) {
          octx.save();
          octx.lineCap = "round";
          octx.lineJoin = "round";
          // Zero-shadowBlur 2-pass neon trail (outer soft red halo + crisp bright orange core)
          for (let i = 1; i < rig.swipeTrail.length; i++) {
            const p0 = rig.swipeTrail[i - 1];
            const p1 = rig.swipeTrail[i];
            const age = Math.max(0, Math.min(1, (p1.time - cutoff) / 340));
            octx.strokeStyle = `rgba(255, 36, 24, ${(age * 0.28).toFixed(3)})`;
            octx.lineWidth = 14 + age * 16;
            octx.beginPath();
            octx.moveTo(p0.u * W, p0.v * H);
            octx.lineTo(p1.u * W, p1.v * H);
            octx.stroke();

            octx.strokeStyle = `rgba(255, 132, 48, ${(age * 0.84).toFixed(3)})`;
            octx.lineWidth = 4 + age * 11;
            octx.beginPath();
            octx.moveTo(p0.u * W, p0.v * H);
            octx.lineTo(p1.u * W, p1.v * H);
            octx.stroke();
          }
          const head = rig.swipeTrail[rig.swipeTrail.length - 1];
          const hg = octx.createRadialGradient(head.u * W, head.v * H, 2, head.u * W, head.v * H, 28);
          hg.addColorStop(0, "rgba(255, 220, 140, 0.92)");
          hg.addColorStop(0.45, "rgba(255, 72, 32, 0.55)");
          hg.addColorStop(1, "rgba(255, 20, 24, 0)");
          octx.fillStyle = hg;
          octx.beginPath();
          octx.arc(head.u * W, head.v * H, 28, 0, Math.PI * 2);
          octx.fill();
          octx.restore();
        }
      }
    }
    rig.overlayTex.needsUpdate = true;
  }

  _updateHardwareAnim(rig, now) {
    const anim = rig.hardwareAnim;
    if (!anim) return false;
    const elapsed = (now - anim.startTime) * 0.001;
    const beltFrame = rig.nodes.belt_frame_grips;
    const holsteredCore = rig.nodes.driver_core_holstered;
    const ktouchRoot = rig.nodes.ktouch_root;

    const easeInOut = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
    const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
    const setWingsOpen = (openFrac) => {
      const shift = 0.32 * openFrac;
      if (rig.wingLeft) {
        rig.wingLeft.position.set(
          rig.wingLeftBasePos.x - shift,
          rig.wingLeftBasePos.y,
          rig.wingLeftBasePos.z
        );
      }
      if (rig.wingRight) {
        rig.wingRight.position.set(
          rig.wingRightBasePos.x + shift,
          rig.wingRightBasePos.y,
          rig.wingRightBasePos.z
        );
      }
    };

    const centerPos = new THREE.Vector3(0, 0, 0.16);
    const arcMidPos = new THREE.Vector3(-2.15, 0.24, 1.18);
    const qCenterClosed = new THREE.Quaternion();
    const qCenterOpened = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI * 0.5));
    const stagingKTouchPos = new THREE.Vector3(0, 0.20, 1.65);
    const dockedPos = rig.dockedPos.clone().add(this.ktouchDockedOffset[rig.era]);

    if (anim.mode === "enter") {
      const sweepSchedule = rig.cfg.sweepSchedule;
      const tP2 = anim.skipSweep ? 0.45 : rig.cfg.phase2SweepAt;
      const tP2b = tP2 + 0.45;
      const tP3a = tP2 + 1.50;
      const tP3b = tP3a + 0.70;
      const tEnd = tP3b + 0.60;

      if (!anim.skipSweep) {
        let nextIdx = anim.sweepIdx;
        for (let i = anim.sweepIdx + 1; i < sweepSchedule.length; i++) {
          if (elapsed >= sweepSchedule[i].at) {
            const cid = sweepSchedule[i].id;
            rig.litTiles.add(cid);
            if (cid !== "decade") rig.tappedRiders.add(cid);
            nextIdx = i;
          }
        }
        if (nextIdx > anim.sweepIdx) {
          anim.sweepIdx = nextIdx;
          const curId = sweepSchedule[nextIdx].id;
          rig.activatePulseUntil = now + 1200;
          this._redrawScreen(rig);
          if (anim.onPhase) anim.onPhase("sweep_tick", { id: curId, index: nextIdx });
        }
      }

      if (elapsed < tP2) {
        if (ktouchRoot) {
          ktouchRoot.visible = true;
          ktouchRoot.position.set(
            this.handheldPos.x,
            this.handheldPos.y + Math.sin(elapsed * 4.5) * 0.010,
            this.handheldPos.z
          );
        }
        return true;
      }

      if (!anim.phase2Fired) {
        anim.phase2Fired = true;
        rig.litTiles = new Set(rig.cfg.grid.filter((t) => t.action === "toggle" || t.action === "activate").map((t) => t.id));
        this._redrawScreen(rig);
        if (beltFrame) beltFrame.visible = true;
        if (holsteredCore) {
          holsteredCore.visible = true;
          holsteredCore.position.copy(centerPos);
          holsteredCore.quaternion.copy(qCenterClosed);
        }
        setWingsOpen(0);
        if (anim.onPhase) anim.onPhase("phase2_open_detach");
      }

      if (elapsed < tP3a) {
        if (ktouchRoot) {
          const kp = Math.min(1, (elapsed - tP2) / 0.45);
          ktouchRoot.position.lerpVectors(this.handheldPos, stagingKTouchPos, easeInOut(kp));
        }

        if (elapsed < tP2b) {
          const p = easeOutCubic(Math.max(0, Math.min(1, (elapsed - tP2) / (tP2b - tP2))));
          setWingsOpen(p);
          if (holsteredCore) {
            holsteredCore.position.copy(centerPos);
            holsteredCore.quaternion.copy(qCenterClosed).slerp(qCenterOpened, p);
          }
        } else {
          setWingsOpen(1);
          const p = easeInOut(Math.max(0, Math.min(1, (elapsed - tP2b) / (tP3a - tP2b))));
          const omt = 1 - p;
          if (holsteredCore) {
            holsteredCore.position.set(
              omt * omt * centerPos.x + 2 * omt * p * arcMidPos.x + p * p * rig.coreRestPos.x,
              omt * omt * centerPos.y + 2 * omt * p * arcMidPos.y + p * p * rig.coreRestPos.y,
              omt * omt * centerPos.z + 2 * omt * p * arcMidPos.z + p * p * rig.coreRestPos.z
            );
            holsteredCore.quaternion.copy(qCenterOpened).slerp(rig.coreRestQuat, p);
          }
        }
        return true;
      }

      if (!anim.phase3aFired) {
        anim.phase3aFired = true;
        if (holsteredCore) {
          holsteredCore.position.copy(rig.coreRestPos);
          holsteredCore.quaternion.copy(rig.coreRestQuat);
        }
        if (anim.onPhase) anim.onPhase("phase3_dock");
      }

      if (elapsed < tP3b) {
        setWingsOpen(1);
        const p = easeInOut(Math.max(0, Math.min(1, (elapsed - tP3a) / (tP3b - tP3a))));
        if (ktouchRoot) ktouchRoot.position.lerpVectors(stagingKTouchPos, dockedPos, p);
        return true;
      }

      if (!anim.phase3bFired) {
        anim.phase3bFired = true;
        if (ktouchRoot) ktouchRoot.position.copy(dockedPos);
        rig.activatePulseUntil = now + 2000;
        if (anim.onPhase) anim.onPhase("phase3_lock");
      }

      if (elapsed < tEnd) {
        const p = Math.max(0, Math.min(1, (elapsed - tP3b) / (tEnd - tP3b)));
        const closeEase = p < 0.42
          ? easeOutCubic(p / 0.42)
          : 1.0 - Math.exp(-(p - 0.42) * 10.0) * Math.sin((p - 0.42) * Math.PI * 5.0) * 0.06;
        setWingsOpen(Math.max(0, 1 - closeEase));
        if (ktouchRoot) {
          const recoil = p < 0.42 ? 0 : Math.exp(-(p - 0.42) * 9.0) * Math.sin((p - 0.42) * Math.PI * 4.0) * 0.045;
          ktouchRoot.position.set(dockedPos.x, dockedPos.y, dockedPos.z + recoil);
        }
        return true;
      }

      const cb = anim.onComplete;
      rig.hardwareAnim = null;
      this.isCompleteActive = true;
      this.operatingPreview = false;
      this.poseMode = "docked";
      rig.ledShowStart = now;
      rig.ledShowStep = -1;
      this._resetMechanicalRig(rig);
      this._syncVisibilityAndTransforms();
      if (typeof cb === "function") cb();
      return true;
    }

    if (anim.mode === "exit") {
      if (!anim.openFired) {
        anim.openFired = true;
        if (anim.onPhase) anim.onPhase("exit_open");
      }
      if (elapsed < 0.35) {
        setWingsOpen(easeOutCubic(elapsed / 0.35));
        return true;
      }
      if (elapsed < 1.10) {
        setWingsOpen(1);
        const p = easeInOut((elapsed - 0.35) / 0.75);
        const omt = 1 - p;
        if (ktouchRoot) {
          ktouchRoot.visible = p < 0.92;
          ktouchRoot.position.lerpVectors(dockedPos, stagingKTouchPos, p);
        }
        if (holsteredCore) {
          holsteredCore.position.set(
            omt * omt * rig.coreRestPos.x + 2 * omt * p * arcMidPos.x + p * p * centerPos.x,
            omt * omt * rig.coreRestPos.y + 2 * omt * p * arcMidPos.y + p * p * centerPos.y,
            omt * omt * rig.coreRestPos.z + 2 * omt * p * arcMidPos.z + p * p * centerPos.z
          );
          holsteredCore.quaternion.copy(rig.coreRestQuat).slerp(qCenterClosed, p);
        }
        return true;
      }
      if (!anim.closeFired) {
        anim.closeFired = true;
        if (ktouchRoot) ktouchRoot.visible = false;
        if (holsteredCore) {
          holsteredCore.position.copy(centerPos);
          holsteredCore.quaternion.copy(qCenterClosed);
        }
        if (anim.onPhase) anim.onPhase("exit_lock");
      }
      if (elapsed < 1.45) {
        setWingsOpen(Math.max(0, 1 - easeOutCubic((elapsed - 1.10) / 0.35)));
        return true;
      }

      const cb = anim.onComplete;
      rig.hardwareAnim = null;
      this.isCompleteActive = false;
      this.operatingPreview = false;
      this.poseMode = "docked";
      this.clearEraState(rig.era);
      this._resetMechanicalRig(rig);
      this._syncVisibilityAndTransforms();
      if (typeof cb === "function") cb();
      return true;
    }

    return false;
  }

  update(tSec) {
    const rig = this._getRig();
    if (!rig.group.visible) return;
    const now = performance.now();
    const ktouchRoot = rig.nodes.ktouch_root;
    const btnGreen = rig.nodes.btn_green;
    const holsteredCore = rig.nodes.driver_core_holstered;
    const pulse = 0.72 + 0.28 * Math.sin(tSec * 4.2);

    // 1. Physical horizontal panel card slides straight into left-end card slit and stays docked
    if (rig.cardAnim && rig.slidingCardMesh) {
      const p = Math.min(1, (now - rig.cardAnim.startTime) / rig.cardAnim.duration);
      const ease = 1 - Math.pow(1 - p, 3);
      const startX = -2.85;
      const endX = rig.cardDockedPos.x;
      rig.slidingCardMesh.position.set(startX + (endX - startX) * ease, rig.cardDockedPos.y, rig.cardDockedPos.z);
      rig.slidingCardMesh.rotation.set(0, 0, 0);
      rig.slidingCardMesh.visible = true;

      if (p >= 1) {
        rig.cardAnim = null;
        rig.cardInserted = true;
        rig.insertFlashUntil = now + 280;
        rig.slidingCardMesh.position.copy(rig.cardDockedPos);
        rig.slidingCardMesh.visible = true;
        this._redrawScreen(rig);
      }
    } else if (rig.slidingCardMesh) {
      rig.slidingCardMesh.visible = rig.cardInserted;
      if (rig.cardInserted) {
        rig.slidingCardMesh.position.copy(rig.cardDockedPos);
      }
    }

    if (rig.insertFlashUntil > 0) {
      if (now <= rig.insertFlashUntil + 40) {
        this._redrawScreen(rig, { base: false, overlay: true });
      } else {
        rig.insertFlashUntil = 0;
        this._redrawScreen(rig, { base: false, overlay: true });
      }
    }

    if (rig.swipeTrail.length > 0) {
      this._redrawScreen(rig, { base: false, overlay: true });
    }

    if (rig.standbyRingActive && !this.isCompleteActive && !rig.hardwareAnim) {
      this._redrawScreen(rig, { base: false, overlay: true });
    }

    // Post-transform Final Form Rider Summon LED choreography -> turn ALL LEDs OFF when done
    if (rig.summonAnim) {
      const sa = rig.summonAnim;
      const elMs = now - sa.startTime;
      if (elMs >= sa.durationMs) {
        rig.summonAnim = null;
        rig.summonTargetId = null;
        rig.summonQueue = [];
        rig.litTiles.clear();
        this._redrawScreen(rig, { base: true, overlay: true });
      } else {
        let baseChanged = false;
        if (now >= sa.flashFUntil && rig.litTiles.has("final_f")) {
          rig.litTiles.delete("final_f");
          baseChanged = true;
        }
        this._redrawScreen(rig, { base: baseChanged, overlay: true });
      }
    }

    // 2. Multi-phase physical hardware transformation / exit animation
    const hardwareRunning = this._updateHardwareAnim(rig, now);

    // 2b. Post-lock CSM LED row/column chase -> ALL LIGHTS TURN OFF cleanly
    if (!hardwareRunning && this.isCompleteActive && rig.ledShowStart > 0) {
      const sEl = (now - rig.ledShowStart) * 0.001;
      const patterns = rig.cfg.ledPatterns;
      const stepIdx = Math.min(patterns.length - 1, Math.floor(sEl / 0.44));
      if (stepIdx !== rig.ledShowStep) {
        rig.ledShowStep = stepIdx;
        rig.litTiles = new Set(patterns[stepIdx]);
        this._redrawScreen(rig, { base: true, overlay: true });
      }
      if (sEl >= 2.68) {
        rig.litTiles.clear();
        rig.ledShowStart = -1;
        this._redrawScreen(rig, { base: true, overlay: true });
      }
    }

    // Coalesced single-per-frame screen & overlay Canvas2D flush
    this._flushScreen(rig);

    if (!hardwareRunning && ktouchRoot) {
      if (this.poseMode === "handheld" && !this.isCompleteActive) {
        ktouchRoot.position.set(
          this.handheldPos.x,
          this.handheldPos.y + Math.sin(tSec * 2.1) * 0.014,
          this.handheldPos.z
        );
      } else {
        let snapZ = 0;
        if (rig.dockSnapStart > 0) {
          const elapsed = (now - rig.dockSnapStart) * 0.001;
          if (elapsed < 0.55) {
            const k = elapsed / 0.55;
            snapZ = Math.exp(-k * 6.5) * Math.cos(k * Math.PI * 2.2) * 0.28;
          } else {
            rig.dockSnapStart = -1;
          }
        }
        const off = this.ktouchDockedOffset[rig.era];
        ktouchRoot.position.set(
          rig.dockedPos.x + off.x,
          rig.dockedPos.y + off.y,
          rig.dockedPos.z + off.z + snapZ
        );
      }
    }

    // 3. Green button press depression & Neo 11/11 standby beacon pulse
    if (btnGreen) {
      const pressed = now < rig.btnPressUntil;
      btnGreen.position.x = rig.greenBtnBaseX - (pressed ? 0.025 : 0);
      if (rig.greenBtnMat) {
        if (pressed) {
          rig.greenBtnMat.emissiveIntensity = 1.95;
        } else if (rig.standbyRingActive && !this.isCompleteActive) {
          rig.greenBtnMat.emissiveIntensity = 0.75 + 1.25 * (0.5 + 0.5 * Math.sin(tSec * 12.0));
        } else {
          rig.greenBtnMat.emissiveIntensity = rig.cardInserted ? 0.44 : 0.22;
        }
      }
    }

    // 4. Emissive ribs, screen backlight & holstered core card slot / recoil / breathing
    const isActivating = now < rig.activatePulseUntil || hardwareRunning;
    if (rig.ribsMat) {
      rig.ribsMat.emissiveIntensity = isActivating
        ? (0.55 + 0.35 * Math.sin(tSec * 12.0))
        : rig.overviewHighlight
          ? 0.55
          : (this.isCompleteActive ? ((rig.era === "neo" ? 0.24 : 0.18) + 0.16 * pulse) : (rig.era === "neo" ? 0.18 : 0.14));
    }

    if (rig.screenMat) {
      if (!rig.cardInserted) {
        rig.screenMat.emissiveIntensity = 0.16;
      } else if (isActivating) {
        rig.screenMat.emissiveIntensity = 1.05 + 0.22 * Math.sin(tSec * 12.0);
      } else if (rig.litTiles.size > 0) {
        rig.screenMat.emissiveIntensity = 0.85 + 0.14 * pulse;
      } else {
        rig.screenMat.emissiveIntensity = 0.30;
      }
    }
    if (rig.slidingCardFrontMat) {
      rig.slidingCardFrontMat.emissiveIntensity = isActivating
        ? (0.20 + 0.08 * Math.sin(tSec * 10.0))
        : (rig.litTiles.size > 0 ? 0.14 : 0.12);
    }

    if (!hardwareRunning && holsteredCore) {
      // Animate physical Rider Card sliding straight down into right-hip core's 12-o'clock top slot with 180° Y-flip
      if (rig.holsteredCardMesh) {
        const isStaged = rig.holsteredCardState === "staged" && rig.holsteredStagedPose;
        const hasCard = rig.holsteredCardState !== "empty";
        if (isStaged) {
          const sp = rig.holsteredStagedPose;
          const bx = rig.holsteredCardBasePos.x;
          const by = rig.holsteredCardBasePos.y;
          const bz = rig.holsteredCardBasePos.z;
          rig.holsteredCardMesh.position.set(bx + (sp.x || 0), by + (sp.y || 0), bz + (sp.z || 0));
          rig.holsteredCardMesh.rotation.set(sp.rotX || 0, sp.rotY || 0, sp.rotZ || 0);
          rig.holsteredCardMesh.visible = true;
        } else if (hasCard && rig.holsteredCardAnim) {
          const p = Math.min(1, (now - rig.holsteredCardAnim.startTime) / rig.holsteredCardAnim.duration);
          const bx = rig.holsteredCardBasePos.x;
          const by = rig.holsteredCardBasePos.y;
          const bz = rig.holsteredCardBasePos.z;
          if (p < 0.36) {
            const k = p / 0.36;
            const e = 1 - Math.pow(1 - k, 3);
            rig.holsteredCardMesh.position.set(
              bx + 0.24 * (1 - e),
              by + 2.38 - (2.38 - 1.78) * e,
              bz + 0.16 * (1 - e)
            );
            rig.holsteredCardMesh.rotation.set(
              -0.18 * (1 - e),
              0.18 + (Math.PI - 0.18) * e,
              -0.08 * (1 - e)
            );
          } else {
            const k = (p - 0.36) / 0.64;
            const e = 1 - Math.pow(1 - k, 2.6);
            rig.holsteredCardMesh.position.set(bx, by + 1.78 * (1 - e), bz);
            rig.holsteredCardMesh.rotation.set(0, Math.PI, 0);
          }
          if (p >= 1) {
            rig.holsteredCardAnim = null;
            rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
            rig.holsteredCardMesh.rotation.set(0, Math.PI, 0);
          }
          rig.holsteredCardMesh.visible = true;
        } else if (hasCard) {
          rig.holsteredCardMesh.position.copy(rig.holsteredCardBasePos);
          rig.holsteredCardMesh.rotation.set(0, Math.PI, 0);
          rig.holsteredCardMesh.visible = true;
        } else {
          rig.holsteredCardMesh.visible = false;
        }
      }

      let pressOffset = 0;
      let trigBurst = 0;
      if (rig.holsteredTriggerStart > 0) {
        const tEl = (now - rig.holsteredTriggerStart) * 0.001;
        if (tEl < 0.48) {
          pressOffset = -0.14 * Math.exp(-tEl * 7.5) * Math.sin(tEl * Math.PI * 3.8);
        }
        if (tEl < 1.8) {
          trigBurst = Math.exp(-tEl * 1.9);
        } else {
          rig.holsteredTriggerStart = -1;
        }
      }

      const microY = this.isCompleteActive ? Math.sin(tSec * 1.8) * 0.008 : 0;
      const localOut = new THREE.Vector3(0, 0, pressOffset).applyQuaternion(rig.coreRestQuat);
      holsteredCore.position.set(
        rig.coreRestPos.x + localOut.x,
        rig.coreRestPos.y + microY + localOut.y,
        rig.coreRestPos.z + localOut.z
      );

      const isHolsterWaiting = rig.holsteredCardState === "inserted";
      const isHolsterTriggered = rig.holsteredCardState === "triggered";
      const fastPulse = 0.5 + 0.5 * Math.sin(tSec * 9.5);

      if (rig.holsteredCardFrontMat) {
        rig.holsteredCardFrontMat.emissiveIntensity = isHolsterWaiting
          ? (0.24 + 0.16 * fastPulse)
          : isHolsterTriggered
            ? (0.34 + 0.30 * trigBurst + 0.12 * pulse)
            : 0.20;
      }
      if (rig.holsteredCardBackMat) {
        rig.holsteredCardBackMat.emissiveIntensity = isHolsterWaiting
          ? (0.28 + 0.20 * fastPulse)
          : isHolsterTriggered
            ? (0.42 + 0.36 * trigBurst + 0.14 * pulse)
            : 0.24;
      }
      if (rig.holsteredCoreReticleMat) {
        rig.holsteredCoreReticleMat.opacity = (isHolsterWaiting || isHolsterTriggered) ? 0.26 : 0.80;
      }
      if (rig.coreLedMat) {
        rig.coreLedMat.emissiveIntensity = isHolsterWaiting
          ? (1.45 + 0.95 * fastPulse)
          : isHolsterTriggered
            ? (1.75 + 1.15 * trigBurst)
            : ((this.isCompleteActive || hardwareRunning) ? (0.75 + 0.55 * pulse) : 0.25);
      }
      if (rig.coreLensMat) {
        if (isHolsterWaiting || isHolsterTriggered) {
          rig.coreLensMat.emissive.copy(rig.holsteredCardColor);
          rig.coreLensMat.emissiveIntensity = isHolsterWaiting
            ? (0.32 + 0.28 * fastPulse)
            : (0.42 + 0.72 * trigBurst + 0.16 * pulse);
          rig.coreLensMat.opacity = 0.28;
        } else {
          rig.coreLensMat.emissive.setHex(0x991126);
          rig.coreLensMat.emissiveIntensity = (this.isCompleteActive || hardwareRunning) ? (0.18 + 0.16 * pulse) : 0.05;
          rig.coreLensMat.opacity = 0.44;
        }
      }
    } else {
      if (rig.coreLedMat) {
        rig.coreLedMat.emissiveIntensity = (this.isCompleteActive || hardwareRunning) ? (0.75 + 0.55 * pulse) : 0.25;
      }
      if (rig.coreLensMat) {
        rig.coreLensMat.emissiveIntensity = (this.isCompleteActive || hardwareRunning) ? (0.18 + 0.16 * pulse) : 0.05;
      }
    }

    for (const orb of rig.gripOrbs) {
      if (orb.isNeo) {
        orb.mat.emissiveIntensity = isActivating
          ? (0.95 + 0.45 * Math.sin(tSec * 10 - orb.index * 0.8))
          : (this.isCompleteActive ? (0.44 + 0.18 * Math.sin(tSec * 3.6 - orb.index * 0.6)) : 0.38);
      } else {
        orb.mat.emissiveIntensity = isActivating
          ? (0.85 + 0.45 * Math.sin(tSec * 10 - orb.index * 0.8))
          : (this.isCompleteActive ? (0.32 + 0.22 * Math.sin(tSec * 3.6 - orb.index * 0.6)) : 0.12);
      }
    }
  }
}
