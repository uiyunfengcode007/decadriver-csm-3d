import * as THREE from "./vendor/three.module.min.js";
import { GLTFLoader } from "./vendor/GLTFLoader.js";
import { CompleteBeltController, COMPLETE_ALIGNMENT, loadGLBSafe } from "./ktouch-3d.js?v=20261230opt16";
import { DecadeVFX3D } from "./vfx-3d.js?v=20261230opt16";

/**
 * High-Detail 360° Decadriver & Neo Decadriver 3D Engine (Route A PBR-Refined)
 * Built on the articulated Blender GLB (CC-BY-4.0 by Ahbangkun) with:
 * - Equirectangular studio cyclorama reflection sphere (zero harsh box artifacts)
 * - Surgical triangle-group material splitting for true hollow black wing cutouts & orb track bar
 * - Triplanar cast-gunmetal bump/roughness & lathe-brushed concentric aluminum collar
 * - Authentic Classic (milky-white thin-ring orbs + warm cast gunmetal) & Neo (magenta + stealth black)
 */
class Decadriver3D {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.mode = "classic"; // "classic" | "neo"
    this.beltForm = "base"; // "base" | "complete"
    this.openProgress = 0; // 0 = closed (0°), 1 = opened (90°)
    this.targetOpenProgress = 0;
    this.state = "idle"; // "idle" | "opened" | "card_inserted" | "transformed"
    this.coreColor = new THREE.Color("#e6005c");
    this.autoSpin = false;

    // Full 360° spherical orbit state + 3-view focus controller ("overview" | "driver" | "ktouch")
    this.viewMode = "overview";
    this.baseDistance = 5.45;
    this.curLookAt = new THREE.Vector3(0, 0.02, -1.65);
    this.targetLookAt = new THREE.Vector3(0, 0.02, -1.65);
    this.curDist = 11.4;
    this.targetDist = 11.4;
    this.targetYaw = 0;
    this.targetPitch = 0.22;
    this.targetZoom = 1.0;
    this.curYaw = 0;
    this.curPitch = 0.22;
    this.curZoom = 1.0;

    this.ktouch = null;
    this.hoveredPart = null;

    this.recoilZ = 0;
    this.recoilShake = 0;
    this.orbChaseStart = -1;
    this.hoveredWing = null;
    this.lastTick = performance.now();

    // Mechanical open/slam kinematics & lock-in impact physics (zero camera zoom!)
    this.beltAnim = null;
    this.slamImpactStart = -1;
    this._wingImpactOffset = 0;
    this._coreImpactTorque = 0;
    this._slamFlash = 0;
    this._coreRotAxis = new THREE.Vector3(0, -1, 0);
    this._qCoreTemp = new THREE.Quaternion();
    this._qCoreDelta = new THREE.Quaternion();

    this.cardAnim = null;
    this.cardEjectAnim = null;
    this.hasCard = false;
    this.stagedCard = null;
    this._stagedHoverY = 1.66;
    this._stagedCamActive = false;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.cardTexCache = new Map();
    this.crestDecals = {};

    // GLB rig references
    this.glbLoaded = false;
    this.glbParts = {};
    this.sideOrbItems = [];
    this.qCoreClosed = new THREE.Quaternion(0.7071068, 0.0, 0.0, 0.7071067);
    this.qCoreOpened = new THREE.Quaternion(0.5, -0.5, -0.5, 0.5);

    this._initRendererAndScene();
    this._buildStudioEnv();
    this._buildLights();
    this._initProceduralTextures();
    this._buildBeltBackAndCard();
    this._buildSideAccessories();
    this._loadCrestDecals();
    this._loadDecadriverGLB();
    this.completeController = new CompleteBeltController({
      rootGroup: this.rootGroup,
      castBumpTex: this.castBumpTex,
      concentricAluTex: this.concentricAluTex,
      bezelAOTex: this.bezelAOTex,
      coreReticleTex: this.coreReticleTex,
      onEraLoaded: (_era, group, rig, onReady) => {
        // Async parallel shader compile (with real scene lights/envMap!) BEFORE revealing Complete GLB
        // Eliminates 569ms K-Touch first-draw freeze & 187ms sliding-card shader compile stall!
        if (this.renderer && this.camera && group && !this._contextLost && typeof this.renderer.compileAsync === "function") {
          const prevVis = group.visible;
          const prevSlideVis = rig && rig.slidingCardMesh ? rig.slidingCardMesh.visible : false;
          const prevHolsterVis = rig && rig.holsteredCardMesh ? rig.holsteredCardMesh.visible : false;
          group.visible = true;
          if (rig && rig.slidingCardMesh) rig.slidingCardMesh.visible = true;
          if (rig && rig.holsteredCardMesh) rig.holsteredCardMesh.visible = true;
          const p = this.renderer.compileAsync(group, this.camera, this.scene);
          // Immediately hide again so renderer.render() stays 100% smooth at 30 FPS while GPU compiles in background!
          group.visible = prevVis;
          if (rig && rig.slidingCardMesh) rig.slidingCardMesh.visible = prevSlideVis;
          if (rig && rig.holsteredCardMesh) rig.holsteredCardMesh.visible = prevHolsterVis;
          p.then(() => {
            if (typeof onReady === "function") onReady();
            this.markShadowDirty();
          }).catch(() => {
            if (typeof onReady === "function") onReady();
            this.markShadowDirty();
          });
          return true;
        }
        return false;
      }
    });
    this.completeBeltOffset = this.completeController.completeBeltOffset;
    this.ktouchDockedOffset = this.completeController.ktouchDockedOffset;
    this.completeAlignment = COMPLETE_ALIGNMENT;
    this.vfx3D = new DecadeVFX3D({
      scene: this.scene,
      rootGroup: this.rootGroup,
      baseBeltGroup: this.baseBeltGroup,
      completeController: this.completeController,
      onCinemaCreated: (cinemaRig) => {
        // Precompile ONLY the 2 core stage film shaders (not all 20+ hidden rider rigs!) -> <8ms, zero 750ms stall!
        if (this.renderer && this.camera && cinemaRig && cinemaRig.stageMesh && !this._contextLost && typeof this.renderer.compileAsync === "function") {
          setTimeout(() => {
            if (this._contextLost || !this.renderer || !cinemaRig || !cinemaRig.stageMesh) return;
            try {
              const prevGVis = cinemaRig.group.visible;
              const prevMVis = cinemaRig.stageMesh.visible;
              cinemaRig.group.visible = true;
              cinemaRig.stageMesh.visible = true;
              const p = this.renderer.compileAsync(cinemaRig.stageMesh, this.camera, this.scene);
              cinemaRig.stageMesh.visible = prevMVis;
              cinemaRig.group.visible = prevGVis;
              p.catch(() => {});
            } catch (_e) {}
          }, 16);
        }
      }
    });
    this._applyModeMaterials(this.mode);
    this._bindEvents();
    this._startLoop();
    window.__decadriver3D = this;
  }

  _initRendererAndScene() {
    this.scene = new THREE.Scene();

    const w = Math.max(320, this.container.clientWidth || 780);
    const h = Math.max(260, this.container.clientHeight || 410);

    this.camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 80);
    this.camera.position.set(0, 0.2, this.baseDistance);
    this._applyAspectCameraAdjust(w, h);

    this._paused = false;
    this._contextLost = false;
    this._rafId = null;
    this._isLowWebGL = false;
    this._isMobile = Boolean(window.AndroidHaptics) || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    this._targetFps = this._isMobile ? 30 : 60;
    this._renderedFrames = 0;
    this._gpuRendererName = "";
    this._lastActivityAt = performance.now();
    this._lastRenderNow = performance.now();
    this._emaFrameMs = 16.6;
    this._lastDprAdjustAt = 0;

    const createRenderer = () => {
      try {
        return new THREE.WebGLRenderer({
          // Disable 4x MSAA on high-DPI mobile screens: DPR 2.0 without MSAA is much sharper AND ~2.5x faster
          // on Adreno/Mali tile-based GPUs than low-DPR + 4x MSAA (avoids GMEM tile bin overflow!)
          antialias: !this._isMobile,
          alpha: true,
          powerPreference: "high-performance",
          preserveDrawingBuffer: false
        });
      } catch (_err1) {
        this._isLowWebGL = true;
        return new THREE.WebGLRenderer({
          antialias: false,
          alpha: true,
          preserveDrawingBuffer: false,
          failIfMajorPerformanceCaveat: false
        });
      }
    };

    this.renderer = createRenderer();
    const caps = this.renderer.capabilities || {};
    const isWebGL2 = Boolean(caps.isWebGL2);
    const maxTexSize = caps.maxTextureSize || 2048;
    if (!isWebGL2 || maxTexSize < 4096) {
      this._isLowWebGL = true;
    }

    const dprCap = this._isLowWebGL ? 1.5 : 2;
    this._baseDpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this._curDpr = this._baseDpr;
    // Keep mobile sharp (>= 1.65) so 3D belt & cards never look blurry on 1080p+ phones
    this._minAdaptiveDpr = Math.min(this._baseDpr, this._isMobile ? 1.65 : 1.15);
    this.renderer.setPixelRatio(this._curDpr);
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    if (this._isLowWebGL) {
      this.renderer.shadowMap.enabled = false;
    } else {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = this._isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
      // On-motion-only shadow updates: keeps 100% real belt shadows while eliminating
      // per-frame shadow passes during camera orbit and the entire 4s VFX climax!
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    }

    try {
      const gl = this.renderer.getContext();
      const dbg = gl && gl.getExtension("WEBGL_debug_renderer_info");
      const gpuName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : "-");
      this._gpuRendererName = String(gpuName || "-");
      // Lightweight WebGL upload & shader compile timing probes for diagnostic breakdown
      if (gl && !gl.__dcdPerfWrapped) {
        gl.__dcdPerfWrapped = true;
        const origTexImage2D = gl.texImage2D.bind(gl);
        gl.texImage2D = function () {
          const t0 = performance.now();
          const ret = origTexImage2D.apply(gl, arguments);
          const ms = performance.now() - t0;
          if (window.__dcdPerf) window.__dcdPerf.addUpload(ms);
          return ret;
        };
        const origTexSubImage2D = gl.texSubImage2D.bind(gl);
        gl.texSubImage2D = function () {
          const t0 = performance.now();
          const ret = origTexSubImage2D.apply(gl, arguments);
          const ms = performance.now() - t0;
          if (window.__dcdPerf) window.__dcdPerf.addUpload(ms);
          return ret;
        };
        const origLinkProgram = gl.linkProgram.bind(gl);
        gl.linkProgram = function () {
          const t0 = performance.now();
          const ret = origLinkProgram.apply(gl, arguments);
          const ms = performance.now() - t0;
          if (window.__dcdPerf) window.__dcdPerf.addShader(ms);
          return ret;
        };
        const origCompileShader = gl.compileShader.bind(gl);
        gl.compileShader = function () {
          const t0 = performance.now();
          const ret = origCompileShader.apply(gl, arguments);
          const ms = performance.now() - t0;
          if (window.__dcdPerf) window.__dcdPerf.addShader(ms);
          return ret;
        };
      }
    } catch (_e) {}

    // Report WebGL & GPU diagnostics to optional bottom bar
    if (window.__dcdDiag) {
      window.__dcdDiag.setMeta("gl", isWebGL2 ? "WebGL2" : "WebGL1");
      window.__dcdDiag.setMeta("dpr", this.renderer.getPixelRatio().toFixed(2));
      window.__dcdDiag.setMeta("gpu", this._gpuRendererName.slice(0, 32));
    }

    // WebGL context loss / restore recovery (prevents permanent black screen after Android backgrounding)
    this.renderer.domElement.addEventListener("webglcontextlost", (ev) => {
      ev.preventDefault();
      this._contextLost = true;
      if (this._rafId) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      if (window.__dcdDiag) {
        window.__dcdDiag.log("WEBGL", "webglcontextlost — waiting for restore", true);
      }
    }, false);

    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this._contextLost = false;
      this._buildStudioEnv();
      this.scene.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) m.needsUpdate = true;
        }
      });
      if (window.__dcdDiag) {
        window.__dcdDiag.log("WEBGL", "webglcontextrestored — resumed", false);
      }
      if (!this._paused && !this._rafId) {
        this.lastTick = performance.now();
        this._startLoop();
      }
    }, false);

    this.renderer.domElement.className = "driver-3d-canvas";
    this.container.appendChild(this.renderer.domElement);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);
    // Wraps base-driver components so Complete forms can swap cleanly while keeping waist belt & Ride Booker shared
    this.baseBeltGroup = new THREE.Group();
    this.baseBeltGroup.name = "base_belt_group";
    this.rootGroup.add(this.baseBeltGroup);
  }

  /**
   * Smooth equirectangular studio cyclorama sphere — feathered overhead softbox
   * and wrap-around neutral side/rear bounce gradients with zero hard rectangle edges.
   */
  _buildStudioEnv() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext("2d");

    // Neutral photographic studio cyclorama gradient (zero blue tint -> consistent white balance)
    const bg = ctx.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0.0, "#f7f7f8");
    bg.addColorStop(0.20, "#d6d8dc");
    bg.addColorStop(0.44, "#7e8188");
    bg.addColorStop(0.58, "#585b62");
    bg.addColorStop(0.78, "#2c2f36");
    bg.addColorStop(1.0, "#0b0c0f");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 256);

    // Soft feathered side & back wrap key-light lobes (radial gradients, no crisp rectangles)
    const addLobe = (cx, cy, rx, ry, colorCore, alpha) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx / 100, ry / 100);
      const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 100);
      g.addColorStop(0, `rgba(${colorCore},${alpha})`);
      g.addColorStop(0.55, `rgba(${colorCore},${(alpha * 0.38).toFixed(3)})`);
      g.addColorStop(1, `rgba(${colorCore},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 100, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    // Neutral studio overhead strip, lower bounce & symmetric side/rear wrap softboxes
    addLobe(256, 36, 175, 42, "255,252,246", 0.65);
    addLobe(120, 96, 84, 54, "240,242,246", 0.42);
    addLobe(392, 96, 84, 54, "240,242,246", 0.40);
    addLobe(256, 102, 110, 48, "230,234,240", 0.24);
    addLobe(256, 168, 160, 44, "215,218,224", 0.22);

    try {
      const envTex = new THREE.CanvasTexture(c);
      envTex.colorSpace = THREE.SRGBColorSpace;
      envTex.mapping = THREE.EquirectangularReflectionMapping;

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      envScene.add(
        new THREE.Mesh(
          new THREE.SphereGeometry(20, 48, 24),
          new THREE.MeshBasicMaterial({ map: envTex, side: THREE.BackSide })
        )
      );
      const envRT = pmrem.fromScene(envScene, 0.04);
      if (this._envRT) this._envRT.dispose();
      this._envRT = envRT;
      this.scene.environment = envRT.texture;
      pmrem.dispose();
      envTex.dispose();
    } catch (err) {
      // Fallback for legacy WebGL1 GPUs lacking float/half-float render targets for PMREM
      if (!this._fallbackHemiLight) {
        this._fallbackHemiLight = new THREE.HemisphereLight(0xf5f7fa, 0x2c2f36, 1.15);
        this.scene.add(this._fallbackHemiLight);
      }
      if (window.__dcdDiag) {
        window.__dcdDiag.log("WEBGL", "PMREM fallback to HemisphereLight: " + (err && err.message ? err.message : err), false);
      }
    }
  }

  _buildLights() {
    this.scene.add(new THREE.AmbientLight(0xebeef2, 0.30));

    const key = new THREE.DirectionalLight(0xfffaf2, 2.25);
    key.position.set(2.6, 4.2, 5.2);
    key.castShadow = true;
    const shadowRes = this._isMobile ? 1024 : 2048;
    key.shadow.mapSize.set(shadowRes, shadowRes);
    key.shadow.camera.left = -5.2;
    key.shadow.camera.right = 5.2;
    key.shadow.camera.top = 3.2;
    key.shadow.camera.bottom = -3.2;
    key.shadow.camera.near = 1.0;
    key.shadow.camera.far = 18.0;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.018;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xedf0f5, 0.85);
    fill.position.set(-4.0, 1.6, 3.8);
    this.scene.add(fill);

    const rimTop = new THREE.DirectionalLight(0xf5f7fa, 1.55);
    rimTop.position.set(0.0, 4.6, -3.6);
    this.scene.add(rimTop);

    const rearFill = new THREE.DirectionalLight(0xe4e7ee, 0.95);
    rearFill.position.set(-2.4, 2.2, -5.2);
    this.scene.add(rearFill);

    this.corePointLight = new THREE.PointLight(0xe6005c, 0, 3.0, 1.5);
    this.corePointLight.position.set(0, 0, 0.62);
    this.rootGroup.add(this.corePointLight);
  }

  _initProceduralTextures() {
    this.castBumpTex = this._createCastGunmetalTex();
    this.concentricAluTex = this._createConcentricBrushedTex();
    this.bezelAOTex = this._createBezelAOTex();
    this.coreReticleTex = this._createCoreReticleTex();
    this.backplateTex = this._createBackplateTex();
    this.cardBackTex = this._createCardBackTexture();
    this.neoStrapSlotTex = this._createNeoStrapTex();
  }

  /**
   * Fine sand-blasted Bandai CSM die-cast gunmetal grain bump & roughness texture
   */
  _createCastGunmetalTex() {
    const S = 256;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(S, S);
    const d = img.data;
    // Deterministic subtle micro-speckle
    let seed = 1337;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < d.length; i += 4) {
      const n1 = rand();
      const n2 = rand();
      const v = Math.round(108 + (n1 - 0.5) * 62 + (n2 > 0.92 ? 26 : 0));
      const clamped = Math.max(40, Math.min(220, v));
      d[i] = clamped;
      d[i + 1] = clamped;
      d[i + 2] = clamped;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Lathe-turned concentric brushed aluminum ring texture with subtle two-lobe anisotropic sheen
   */
  _createConcentricBrushedTex() {
    const S = 512;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");
    const cx = S / 2;
    const cy = S / 2;

    ctx.fillStyle = "#ececef";
    ctx.fillRect(0, 0, S, S);

    // Neutral two-lobe anisotropic brushed-aluminum sheen (zero blue cast)
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2;
      const aniso = Math.pow(Math.cos(a - 0.55), 2);
      const bright = Math.round(192 + aniso * 60);
      ctx.strokeStyle = `rgba(${bright},${bright},${bright},0.22)`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 260, cy + Math.sin(a) * 260);
      ctx.stroke();
    }

    // Crisp concentric lathe grooves
    for (let r = 135; r < 252; r += 2.2) {
      const shade = (Math.sin(r * 1.9) * 0.5 + 0.5) > 0.5 ? 245 : 138;
      ctx.strokeStyle = `rgba(${shade},${shade},${shade},0.22)`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Soft contact ambient occlusion halo beneath the aluminum bezel collar
   */
  _createBezelAOTex() {
    const S = 256;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");
    const cx = S / 2;
    const cy = S / 2;

    const grad = ctx.createRadialGradient(cx, cy, 94, cx, cy, 124);
    grad.addColorStop(0.0, "rgba(8, 9, 12, 0.0)");
    grad.addColorStop(0.22, "rgba(8, 9, 12, 0.85)");
    grad.addColorStop(0.55, "rgba(8, 9, 12, 0.35)");
    grad.addColorStop(1.0, "rgba(8, 9, 12, 0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Subtle deep crimson optical reticle inside the central smoked glass lens
   */
  _createCoreReticleTex() {
    const S = 256;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d");
    const cx = S / 2;
    const cy = S / 2;

    const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 122);
    grad.addColorStop(0, "rgba(150, 12, 34, 0.72)");
    grad.addColorStop(0.58, "rgba(85, 6, 20, 0.55)");
    grad.addColorStop(1, "rgba(12, 4, 8, 0.92)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);

    // Subtle vertical Decade barcode ribs visible through smoked lens
    ctx.fillStyle = "rgba(220, 28, 68, 0.24)";
    for (let i = -5; i <= 5; i++) {
      const x = cx + i * 16;
      const h = 112 - Math.abs(i) * 10;
      ctx.fillRect(x - 2, cy - h / 2, (i % 2 === 0 ? 5 : 2.5), h);
    }

    ctx.strokeStyle = "rgba(255, 50, 90, 0.28)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 74, 0, Math.PI * 2);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _createBackplateTex() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#14161d";
    ctx.fillRect(0, 0, 512, 256);

    const cx = 256;
    const cy = 128;

    ctx.fillStyle = "#222631";
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * 52, cy + sy * 48);
      ctx.lineTo(cx + sx * 126, cy + sy * 62);
      ctx.lineTo(cx + sx * 108, cy + sy * 102);
      ctx.lineTo(cx + sx * 42, cy + sy * 88);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = "#343b4a";
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i++) {
        const bw = i % 2 === 0 ? 6 : 3;
        ctx.fillRect(cx + side * (112 + i * 14), cy - 26, bw, 52);
      }
    }

    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a);
      ctx.fillStyle = i % 3 === 0 ? "#485164" : "#2f3644";
      ctx.fillRect(58, -2.5, 34, 5);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, 56, 0, Math.PI * 2);
    ctx.fillStyle = "#191c25";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#3e4656";
    ctx.stroke();

    ctx.fillStyle = "#8e96a8";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.fillText("BANDAI  CS-DECADE", cx, cy + 4);

    for (const [sx, sy] of [[92, 42], [420, 42], [92, 214], [420, 214]]) {
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#6c7484";
      ctx.fill();
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _createNeoStrapTex() {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#9da3ae";
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(0, 0, 512, 11);
    ctx.fillRect(0, 117, 512, 11);
    for (let x = 28; x < 484; x += 42) {
      ctx.fillStyle = "#2d313a";
      ctx.fillRect(x, 30, 12, 68);
      ctx.fillStyle = "rgba(255,255,255,0.28)";
      ctx.fillRect(x + 12, 30, 3, 68);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
  }

  _createCardBackTexture() {
    const W = 512;
    const H = 746;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const ctx = c.getContext("2d");

    ctx.fillStyle = "#0e1017";
    ctx.fillRect(0, 0, W, H);

    // Outer silver & Decade magenta double border
    ctx.strokeStyle = "#d8dce6";
    ctx.lineWidth = 10;
    ctx.strokeRect(12, 12, W - 24, H - 24);
    ctx.strokeStyle = "#e6005c";
    ctx.lineWidth = 8;
    ctx.strokeRect(24, 24, W - 48, H - 48);

    // 9 Vertical Decade barcode stripes
    ctx.fillStyle = "#e6005c";
    for (let i = 0; i < 9; i++) {
      const bw = i % 3 === 0 ? 24 : 12;
      ctx.fillRect(54 + i * 44, 44, bw, H - 88);
    }

    // Center crest plaque
    ctx.fillStyle = "#0b0d13";
    ctx.fillRect(76, 280, W - 152, 186);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 5;
    ctx.strokeRect(76, 280, W - 152, 186);

    ctx.fillStyle = "#e6005c";
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("MASKED RIDER", W / 2, 344);
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 48px sans-serif";
    ctx.fillText("DECADE", W / 2, 412);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Build the dedicated high-detail 3D Master Rider Card (59:86 real ratio,
   * rounded corners, beveled PVC edge, double-sided front/back planar UVs).
   * Selecting any of the 128 cards dynamically swaps front artwork texture.
   */
  _buildMasterRiderCard() {
    const CARD_W = 1.144;
    const CARD_H = 1.144 * (86 / 59); // 1.6675
    const CARD_R = 0.056;
    const CARD_DEPTH = 0.014;
    const BEVEL = 0.002;
    const hw = CARD_W / 2;
    const hh = CARD_H / 2;

    const s = new THREE.Shape();
    s.moveTo(-hw + CARD_R, -hh);
    s.lineTo(hw - CARD_R, -hh);
    s.quadraticCurveTo(hw, -hh, hw, -hh + CARD_R);
    s.lineTo(hw, hh - CARD_R);
    s.quadraticCurveTo(hw, hh, hw - CARD_R, hh);
    s.lineTo(-hw + CARD_R, hh);
    s.quadraticCurveTo(-hw, hh, -hw, hh - CARD_R);
    s.lineTo(-hw, -hh + CARD_R);
    s.quadraticCurveTo(-hw, -hh, -hw + CARD_R, -hh);
    s.closePath();

    const rawGeo = new THREE.ExtrudeGeometry(s, {
      depth: CARD_DEPTH,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 2,
      curveSegments: 10
    });
    rawGeo.translate(0, 0, -CARD_DEPTH / 2);

    const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    geo.computeVertexNormals();

    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const triCount = pos.count / 3;

    const frontTris = [];
    const backTris = [];
    const edgeTris = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      const nz = (norm.getZ(i0) + norm.getZ(i0 + 1) + norm.getZ(i0 + 2)) / 3;
      if (nz > 0.55) frontTris.push(t);
      else if (nz < -0.55) backTris.push(t);
      else edgeTris.push(t);
    }

    const totalVerts = (frontTris.length + backTris.length + edgeTris.length) * 3;
    const newPos = new Float32Array(totalVerts * 3);
    const newNorm = new Float32Array(totalVerts * 3);
    const newUV = new Float32Array(totalVerts * 2);

    let ptr = 0;
    const pushTris = (list, mode) => {
      for (const t of list) {
        for (let k = 0; k < 3; k++) {
          const src = t * 3 + k;
          const x = pos.getX(src);
          const y = pos.getY(src);
          const z = pos.getZ(src);
          newPos[ptr * 3] = x;
          newPos[ptr * 3 + 1] = y;
          newPos[ptr * 3 + 2] = z;
          newNorm[ptr * 3] = norm.getX(src);
          newNorm[ptr * 3 + 1] = norm.getY(src);
          newNorm[ptr * 3 + 2] = norm.getZ(src);
          if (mode === "front") {
            newUV[ptr * 2] = Math.max(0, Math.min(1, x / CARD_W + 0.5));
            newUV[ptr * 2 + 1] = Math.max(0, Math.min(1, y / CARD_H + 0.5));
          } else if (mode === "back") {
            newUV[ptr * 2] = Math.max(0, Math.min(1, -x / CARD_W + 0.5));
            newUV[ptr * 2 + 1] = Math.max(0, Math.min(1, y / CARD_H + 0.5));
          } else {
            newUV[ptr * 2] = 0.5;
            newUV[ptr * 2 + 1] = 0.5;
          }
          ptr++;
        }
      }
    };

    pushTris(frontTris, "front");
    pushTris(backTris, "back");
    pushTris(edgeTris, "edge");

    const cardGeo = new THREE.BufferGeometry();
    cardGeo.setAttribute("position", new THREE.BufferAttribute(newPos, 3));
    cardGeo.setAttribute("normal", new THREE.BufferAttribute(newNorm, 3));
    cardGeo.setAttribute("uv", new THREE.BufferAttribute(newUV, 2));
    cardGeo.clearGroups();
    const fCount = frontTris.length * 3;
    const bCount = backTris.length * 3;
    const eCount = edgeTris.length * 3;
    if (fCount > 0) cardGeo.addGroup(0, fCount, 0);
    if (bCount > 0) cardGeo.addGroup(fCount, bCount, 1);
    if (eCount > 0) cardGeo.addGroup(fCount + bCount, eCount, 2);

    this.cardFrontMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.20,
      metalness: 0.06,
      clearcoat: 0.90,
      clearcoatRoughness: 0.10,
      emissive: 0xffffff,
      emissiveIntensity: 0.16
    });
    this.cardBackMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: this.cardBackTex,
      emissive: 0xffffff,
      emissiveMap: this.cardBackTex,
      emissiveIntensity: 0.22,
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.88,
      clearcoatRoughness: 0.12
    });
    this.cardEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xd0d4dc,
      roughness: 0.30,
      metalness: 0.48
    });

    this.masterCardMesh = new THREE.Mesh(cardGeo, [
      this.cardFrontMat,
      this.cardBackMat,
      this.cardEdgeMat
    ]);
    this.masterCardMesh.castShadow = true;
    this.masterCardMesh.receiveShadow = true;
    this.masterCardMesh.visible = false;

    this.masterCardHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.50, 2.08, 0.38),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.masterCardHitbox.userData.isStagedCard = true;
    this.masterCardMesh.add(this.masterCardHitbox);
  }

  _setMasterCardTexture(cardThumbUrl, cardBackUrl) {
    if (cardThumbUrl && this.cardFrontMat) {
      const tex = this._getCardTexture(cardThumbUrl);
      this.cardFrontMat.map = tex;
      this.cardFrontMat.emissiveMap = tex;
      this.cardFrontMat.needsUpdate = true;
    }
    if (this.cardBackMat) {
      const backTex = cardBackUrl ? this._getCardTexture(cardBackUrl) : this.cardBackTex;
      this.cardBackMat.map = backTex;
      this.cardBackMat.emissiveMap = backTex;
      this.cardBackMat.needsUpdate = true;
    }
  }

  /**
   * Generate seamless triplanar UVs so procedural cast-metal bump & roughness maps
   * render crisply on untextured GLB meshes.
   */
  _assignTriplanarUVs(geometry, scale = 2.6) {
    const pos = geometry.attributes.position;
    const norm = geometry.attributes.normal;
    if (!pos) return;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = norm ? Math.abs(norm.getX(i)) : 0;
      const ny = norm ? Math.abs(norm.getY(i)) : 1;
      const nz = norm ? Math.abs(norm.getZ(i)) : 0;
      let u = x * scale;
      let v = z * scale;
      if (nx >= ny && nx >= nz) {
        u = y * scale;
        v = z * scale;
      } else if (nz >= nx && nz >= ny) {
        u = x * scale;
        v = y * scale;
      }
      uvs[i * 2] = u;
      uvs[i * 2 + 1] = v;
    }
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }

  /**
   * Assign normalized planar (X, Z) -> [0, 1] UVs for circular front parts (aluminum collar)
   */
  _assignPlanarFaceUVs(geometry, cx, cz, span) {
    const pos = geometry.attributes.position;
    if (!pos) return;
    const uvs = new Float32Array(pos.count * 2);
    const half = span * 0.5;
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = (pos.getX(i) - cx) / span + 0.5;
      uvs[i * 2 + 1] = (pos.getZ(i) - cz) / span + 0.5;
    }
    void half;
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  }

  /**
   * Partition a GLB mesh's triangles into two material groups (0 and 1) using
   * a centroid/normal predicate without altering vertex positions or normals.
   */
  _splitGeometryByPredicate(mesh, predicateFn, mat0, mat1) {
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const srcIdx = geo.index;
    const triCount = srcIdx ? srcIdx.count / 3 : pos.count / 3;

    const grp0 = [];
    const grp1 = [];
    for (let t = 0; t < triCount; t++) {
      const a = srcIdx ? srcIdx.getX(t * 3) : t * 3;
      const b = srcIdx ? srcIdx.getX(t * 3 + 1) : t * 3 + 1;
      const c = srcIdx ? srcIdx.getX(t * 3 + 2) : t * 3 + 2;

      const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
      const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
      const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
      const ny = norm ? (norm.getY(a) + norm.getY(b) + norm.getY(c)) / 3 : 0;

      if (predicateFn(cx, cy, cz, ny)) {
        grp1.push(a, b, c);
      } else {
        grp0.push(a, b, c);
      }
    }

    const newIndices = new Uint32Array(grp0.length + grp1.length);
    newIndices.set(grp0, 0);
    newIndices.set(grp1, grp0.length);
    geo.setIndex(new THREE.BufferAttribute(newIndices, 1));
    geo.clearGroups();
    if (grp0.length > 0) geo.addGroup(0, grp0.length, 0);
    if (grp1.length > 0) geo.addGroup(grp0.length, grp1.length, 1);
    mesh.material = [mat0, mat1];
  }

  /**
   * Extract sharp black Rider-Emblem ring onto transparent canvas
   * from classic-core.png / neo-core.png so 3D PBR faceplate shades cleanly beneath it.
   */
  _loadCrestDecals() {
    const extract = (url, mode) => {
      const img = new Image();
      img.onload = () => {
        const S = 512;
        const c = document.createElement("canvas");
        c.width = S;
        c.height = S;
        const ctx = c.getContext("2d");
        ctx.drawImage(img, 0, 0, S, S);
        const imgData = ctx.getImageData(0, 0, S, S);
        const d = imgData.data;

        const out = ctx.createImageData(S, S);
        const od = out.data;

        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const idx = (y * S + x) * 4;
            const r = d[idx];
            const g = d[idx + 1];
            const b = d[idx + 2];
            const a = d[idx + 3];
            if (a < 160) continue;

            const dx = x - 256;
            const dy = y - 256;
            const rad = Math.hypot(dx, dy);

            if (rad < 140 || rad > 203) continue;
            if (Math.abs(dy) < 42) continue;
            if (Math.hypot(dx, y - 82) < 28) continue;

            let inkAlpha = 0;
            if (mode === "classic") {
              const mx = Math.max(r, g, b);
              if (mx < 98) {
                inkAlpha = Math.round(255 * Math.min(1, (98 - mx) / 48));
              }
            } else {
              if (r < 92 && g < 72 && b < 88) {
                const mx = Math.max(r, g, b);
                inkAlpha = Math.round(255 * Math.min(1, (92 - mx) / 42));
              }
            }

            if (inkAlpha > 10) {
              od[idx] = 14;
              od[idx + 1] = 15;
              od[idx + 2] = 20;
              od[idx + 3] = inkAlpha;
            }
          }
        }
        ctx.putImageData(out, 0, 0);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        this.crestDecals[mode] = tex;
        if (this.mode === mode && this.decalMat) {
          this.decalMat.map = tex;
          this.decalMat.needsUpdate = true;
        }
      };
      img.src = url;
    };

    extract("assets/drivers/official/classic-core.png", "classic");
    extract("assets/drivers/official/neo-core.png", "neo");
  }

  _buildRearChassisShape() {
    const s = new THREE.Shape();
    s.moveTo(-0.74, 0.72);
    s.lineTo(0.74, 0.72);
    s.lineTo(1.12, 0.58);
    s.lineTo(1.52, 0.34);
    s.lineTo(1.52, -0.34);
    s.lineTo(1.12, -0.58);
    s.lineTo(0.74, -0.72);
    s.lineTo(-0.74, -0.72);
    s.lineTo(-1.12, -0.58);
    s.lineTo(-1.52, -0.34);
    s.lineTo(-1.52, 0.34);
    s.lineTo(-1.12, 0.58);
    s.closePath();
    return s;
  }

  /**
   * Build shared PBR materials, 360° wearable waist strap loop, CSM sunburst
   * backplate, wing hitboxes, and physical 3D double-sided Rider Card.
   */
  _buildBeltBackAndCard() {
    this.matCastGunmetal = new THREE.MeshStandardMaterial({
      color: 0x84817d,
      metalness: 0.74,
      roughness: 0.35,
      bumpMap: this.castBumpTex,
      bumpScale: 0.010,
      roughnessMap: this.castBumpTex,
      envMapIntensity: 1.30,
      side: THREE.DoubleSide
    });
    this.matCavityBlack = new THREE.MeshStandardMaterial({
      color: 0x0a0b0e,
      metalness: 0.10,
      roughness: 0.88,
      side: THREE.DoubleSide
    });
    this.matBlackTrim = new THREE.MeshStandardMaterial({
      color: 0x13151b,
      metalness: 0.22,
      roughness: 0.65,
      side: THREE.DoubleSide
    });
    this.matStrapOuter = new THREE.MeshStandardMaterial({
      color: 0x7e7b77,
      metalness: 0.70,
      roughness: 0.37,
      bumpMap: this.castBumpTex,
      bumpScale: 0.007
    });
    this.matStrapInner = new THREE.MeshStandardMaterial({
      color: 0x181a22,
      metalness: 0.1,
      roughness: 0.90
    });

    this.decalMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.96,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      depthWrite: false
    });

    this.reticleMat = new THREE.MeshBasicMaterial({
      map: this.coreReticleTex,
      transparent: true,
      opacity: 0.75,
      depthWrite: false
    });

    // 1. Solid contoured CSM rear housing + sunburst backplate behind GLB
    this.chassisGroup = new THREE.Group();
    this.baseBeltGroup.add(this.chassisGroup);

    const rearBodyGeo = new THREE.ExtrudeGeometry(this._buildRearChassisShape(), {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.015,
      bevelSegments: 2
    });
    const rearBody = new THREE.Mesh(rearBodyGeo, this.matBlackTrim);
    rearBody.position.set(0, 0, -0.37);
    rearBody.castShadow = true;
    rearBody.receiveShadow = true;
    this.chassisGroup.add(rearBody);

    const backplatePlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.62, 1.12),
      new THREE.MeshStandardMaterial({
        map: this.backplateTex,
        roughness: 0.52,
        metalness: 0.32
      })
    );
    backplatePlane.rotation.y = Math.PI;
    backplatePlane.position.set(0, 0, -0.392);
    this.chassisGroup.add(backplatePlane);

    // 2. Continuous 1:1 Adult Waist Belt Loop (rx=3.45, rz=2.75, cz=-2.486) + Molded Trim Ridges + Rear Clasp
    this.beltLoopGroup = new THREE.Group();
    this.rootGroup.add(this.beltLoopGroup);

    const BELT_RX = 3.45;
    const BELT_RZ = 2.75;
    const BELT_CZ = -2.486;
    const TH_START = 0.995;       // (+1.88, -0.18) wearer's left hinge
    const TH_END = -4.136;        // (-1.88, -0.18) wearer's right hinge
    const TH_SPAN = TH_START - TH_END;

    const buildBeltBand = (radiusScale, thickness, height, mat, yOffset = 0, assignArcUV = false) => {
      const ptsOut = [];
      const ptsIn = [];
      const segs = 72;
      for (let i = 0; i <= segs; i++) {
        const th = TH_START - (i / segs) * TH_SPAN;
        const rx = BELT_RX * radiusScale;
        const rz = BELT_RZ * radiusScale;
        const x = Math.cos(th) * rx;
        const z = BELT_CZ + Math.sin(th) * rz;
        // Outward normal of ellipse (x/rx^2, z/rz^2)
        const enx = Math.cos(th) / rx;
        const enz = Math.sin(th) / rz;
        const elen = Math.hypot(enx, enz) || 1;
        const nx = enx / elen;
        const nz = enz / elen;
        ptsOut.push([x + nx * (thickness * 0.5), z + nz * (thickness * 0.5)]);
        ptsIn.push([x - nx * (thickness * 0.5), z - nz * (thickness * 0.5)]);
      }
      const sh = new THREE.Shape();
      sh.moveTo(ptsOut[0][0], ptsOut[0][1]);
      for (let i = 1; i < ptsOut.length; i++) sh.lineTo(ptsOut[i][0], ptsOut[i][1]);
      for (let i = ptsIn.length - 1; i >= 0; i--) sh.lineTo(ptsIn[i][0], ptsIn[i][1]);
      sh.closePath();

      const g = new THREE.ExtrudeGeometry(sh, {
        depth: height,
        bevelEnabled: true,
        bevelThickness: 0.012,
        bevelSize: 0.010,
        bevelSegments: 2
      });
      g.translate(0, 0, -height / 2);
      g.rotateX(Math.PI / 2);
      g.translate(0, yOffset, 0);
      g.computeVertexNormals();

      if (assignArcUV) {
        const pos = g.attributes.position;
        const uvs = new Float32Array(pos.count * 2);
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vy = pos.getY(i);
          const vz = pos.getZ(i);
          let ang = Math.atan2((vz - BELT_CZ) / (BELT_RZ * radiusScale), vx / (BELT_RX * radiusScale));
          if (ang > TH_START + 0.3) ang -= Math.PI * 2;
          const t = Math.max(0, Math.min(1, (TH_START - ang) / TH_SPAN));
          uvs[i * 2] = t * 6.0;
          uvs[i * 2 + 1] = Math.max(0, Math.min(1, (vy - yOffset) / height + 0.5));
        }
        g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      }
      return new THREE.Mesh(g, mat);
    };

    this.outerBeltBand = buildBeltBand(1.0, 0.085, 0.58, this.matStrapOuter, 0, true);
    this.innerBeltLiner = buildBeltBand(0.976, 0.044, 0.52, this.matStrapInner, 0, false);
    this.beltTrimTop = buildBeltBand(1.008, 0.024, 0.048, this.matStrapOuter, 0.25, false);
    this.beltTrimBot = buildBeltBand(1.008, 0.024, 0.048, this.matStrapOuter, -0.25, false);
    for (const part of [this.outerBeltBand, this.innerBeltLiner, this.beltTrimTop, this.beltTrimBot]) {
      part.castShadow = true;
      part.receiveShadow = true;
    }
    this.beltLoopGroup.add(this.outerBeltBand, this.innerBeltLiner, this.beltTrimTop, this.beltTrimBot);

    // Compact dark matte-black hinge collars tucked tightly behind both buckle flanks
    this.strapConnectorGroup = new THREE.Group();
    for (const sign of [-1, 1]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.18), this.matBlackTrim);
      hinge.position.set(1.86 * sign, 0, -0.18);
      hinge.rotation.y = 0.62 * sign;
      hinge.castShadow = true;
      hinge.receiveShadow = true;
      const stub = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 0.10), this.matStrapOuter);
      stub.position.set(1.98 * sign, 0, -0.25);
      stub.rotation.y = 0.62 * sign;
      stub.castShadow = true;
      stub.receiveShadow = true;
      this.strapConnectorGroup.add(hinge, stub);
    }
    this.beltLoopGroup.add(this.strapConnectorGroup);

    const rearClaspGroup = new THREE.Group();
    rearClaspGroup.position.set(0, 0, -5.24);
    this.beltLoopGroup.add(rearClaspGroup);

    const claspBody = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.68, 0.15), this.matCastGunmetal);
    claspBody.castShadow = true;
    claspBody.receiveShadow = true;
    rearClaspGroup.add(claspBody);
    for (let i = -3; i <= 3; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.038, 0.04), this.matBlackTrim);
      bar.position.set(0, i * 0.074, -0.074);
      bar.castShadow = true;
      bar.receiveShadow = true;
      rearClaspGroup.add(bar);
    }

    // 3. Pointer Wing Hitboxes
    this.wingLeftHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.32, 1.56, 0.76),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.wingLeftHitbox.position.set(-1.38, 0, 0.08);
    this.wingLeftHitbox.userData.wingSide = "left";

    this.wingRightHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.32, 1.56, 0.76),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.wingRightHitbox.position.set(1.38, 0, 0.08);
    this.wingRightHitbox.userData.wingSide = "right";

    this.baseBeltGroup.add(this.wingLeftHitbox, this.wingRightHitbox);

    // 4. Dedicated Sculpted Master 3D Rider Card (mounted into Circle010 slot carrier on GLB load)
    this._buildMasterRiderCard();
  }

  /**
   * Build Left-Hip 1:1 Vertical Ride Booker (GLB Book Mode) holster & clean Right-Hip waist rail clamp.
   * (Old procedural right-hip K-Touch box removed in Stage 2; real GLB K-Touch arrives in Stages 3-4.)
   */
  _buildSideAccessories() {
    this.accessoriesGroup = new THREE.Group();
    this.rootGroup.add(this.accessoriesGroup);

    const BELT_RX = 3.45;
    const BELT_RZ = 2.75;
    const BELT_CZ = -2.486;
    const sideAngle = 0.28; // +16° on 1:1 adult waist ellipse -> zero occlusion from buckle grips
    const sideX = BELT_RX * Math.cos(sideAngle);
    const sideZ = BELT_CZ + BELT_RZ * Math.sin(sideAngle);
    const normYaw = Math.atan2(Math.cos(sideAngle) / BELT_RX, Math.sin(sideAngle) / BELT_RZ);

    // 1. Overview Decadriver center hitbox (used only in overview mode)
    this.driverOverviewHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(3.95, 1.95, 1.05),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.driverOverviewHitbox.position.set(0, 0.04, 0.02);
    this.driverOverviewHitbox.userData.assemblyPart = "driver";
    this.baseBeltGroup.add(this.driverOverviewHitbox);

    // 2. Wearer's Left Hip (+X side): CSM Holster Clip + 1:1 Vertical Ride Booker GLB (Book Mode)
    this.bookerMount = new THREE.Group();
    this.bookerMount.position.set(sideX, -0.06, sideZ);
    this.bookerMount.rotation.y = normYaw;
    this.accessoriesGroup.add(this.bookerMount);

    const bookerClamp = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.72, 0.22), this.matBlackTrim);
    bookerClamp.position.set(0, 0.06, 0.0);
    bookerClamp.castShadow = true;
    bookerClamp.receiveShadow = true;
    this.bookerMount.add(bookerClamp);

    const bookerPlate = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.58, 0.09), this.matCastGunmetal);
    bookerPlate.position.set(0, 0.06, 0.11);
    bookerPlate.castShadow = true;
    this.bookerMount.add(bookerPlate);

    this.rideBookerAnchor = new THREE.Group();
    this.rideBookerAnchor.position.set(0, -0.04, 0.28);
    this.bookerMount.add(this.rideBookerAnchor);

    this.bookerHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(2.55, 3.30, 0.72),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.bookerHitbox.position.set(0, -0.04, 0.28);
    this.bookerHitbox.userData.assemblyPart = "booker";
    this.bookerMount.add(this.bookerHitbox);

    this._loadRideBookerGLB();

    // 3. Wearer's Right Hip (-X side): Low-profile CSM waist rail clamp (hidden when Complete GLB holster takes over)
    this.rightHipMount = new THREE.Group();
    this.rightHipMount.position.set(-sideX, -0.02, sideZ);
    this.rightHipMount.rotation.y = -normYaw;
    this.accessoriesGroup.add(this.rightHipMount);

    const rightHipClamp = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.66, 0.16), this.matBlackTrim);
    rightHipClamp.position.set(0, 0, 0.0);
    rightHipClamp.castShadow = true;
    rightHipClamp.receiveShadow = true;
    this.rightHipMount.add(rightHipClamp);

    const rightHipPlate = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.52, 0.07), this.matCastGunmetal);
    rightHipPlate.position.set(0, 0, 0.09);
    rightHipPlate.castShadow = true;
    this.rightHipMount.add(rightHipPlate);

    this.rightHipHitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 1.35, 0.85),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.rightHipHitbox.position.set(0, 0, 0.14);
    this.rightHipHitbox.userData.assemblyPart = "ktouch";
    this.rightHipMount.add(this.rightHipHitbox);
  }

  _loadRideBookerGLB() {
    const loader = new GLTFLoader();
    loadGLBSafe(
      loader,
      "assets/models/ride_booker.glb",
      (gltf) => {
        const sceneRoot = gltf.scene;
        const allowedBookRoots = new Set(["Cube002", "Cube_002", "Cube.002", "Plane003", "Plane_003", "Plane.003"]);
        const isBookNode = (name) => {
          if (!name) return false;
          const clean = name.replace(/[._]/g, "");
          return clean === "Cube002" || clean === "Plane003";
        };

        // Hide Sword & Gun modes, keeping only Book Mode meshes
        const bookGroup = new THREE.Group();
        sceneRoot.updateMatrixWorld(true);
        sceneRoot.traverse((obj) => {
          if (!obj.isMesh) return;
          let cur = obj;
          let belongsToBook = false;
          while (cur) {
            if (allowedBookRoots.has(cur.name) || isBookNode(cur.name)) {
              belongsToBook = true;
              break;
            }
            cur = cur.parent;
          }
          if (!belongsToBook) {
            obj.visible = false;
            return;
          }
          obj.castShadow = true;
          obj.receiveShadow = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            m.side = THREE.DoubleSide;
            m.envMapIntensity = 1.18;
            m.needsUpdate = true;
          }
        });

        // Compute tight bounding box of only visible Book Mode meshes
        const box = new THREE.Box3();
        sceneRoot.traverse((obj) => {
          if (obj.isMesh && obj.visible) {
            box.expandByObject(obj);
          }
        });

        if (!box.isEmpty()) {
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          box.getSize(size);
          box.getCenter(center);
          // Mount 1:1 vertically: rotate Z by -90° so gun barrel points UP (+Y) & handle sits at bottom (-Y)
          const targetH = 3.10;
          const scale = size.x > 0.001 ? targetH / size.x : 1.0;

          bookGroup.add(sceneRoot);
          sceneRoot.position.set(-center.x, -center.y, -center.z);
          bookGroup.rotation.z = -Math.PI / 2;
          bookGroup.scale.setScalar(scale);
          this.rideBookerAnchor.add(bookGroup);
        } else {
          this.rideBookerAnchor.add(sceneRoot);
        }
        this.markShadowDirty();
      },
      (err) => {
        console.warn("Failed to load ride_booker.glb:", err);
      },
      "booker"
    );
  }

  /**
   * Build smooth, flush, hole-free +X bottom shell, solid rear core cap, and
   * monolithic flush -X top card-slot housing + enclosed shallow internal sleeve.
   */
  _buildCoreSlotAndBottomSeal(coreNode, faceplateMat) {
    // Exact measured (Z, |X|) outer cylindrical ridge profile from Circle010_Material001_0
    // along Y = -0.3117 (front bevel edge) and Y = +0.0061..+0.0395 (rear rim).
    const RIDGE_PTS = [
      [0.9782, 0.9373],
      [1.0492, 0.9660],
      [1.1269, 0.9909],
      [1.2102, 1.0117],
      [1.2981, 1.0281],
      [1.3896, 1.0400],
      [1.4220, 1.0425],
      [1.4980, 1.0450],
      [1.5785, 1.0458],
      [1.6590, 1.0450],
      [1.7411, 1.0420],
      [1.7675, 1.0400],
      [1.8589, 1.0281],
      [1.9469, 1.0117],
      [2.0302, 0.9909],
      [2.1079, 0.9660],
      [2.1789, 0.9373]
    ];

    const ridgeX = (z) => {
      if (z <= RIDGE_PTS[0][0]) return RIDGE_PTS[0][1];
      const last = RIDGE_PTS.length - 1;
      if (z >= RIDGE_PTS[last][0]) return RIDGE_PTS[last][1];
      for (let i = 0; i < last; i++) {
        const [z0, x0] = RIDGE_PTS[i];
        const [z1, x1] = RIDGE_PTS[i + 1];
        if (z <= z1) {
          const t = (z - z0) / (z1 - z0);
          return x0 + (x1 - x0) * t;
        }
      }
      return RIDGE_PTS[last][1];
    };

    const ridgeNormal = (z, sign) => {
      const zA = Math.max(RIDGE_PTS[0][0], z - 0.01);
      const zB = Math.min(RIDGE_PTS[RIDGE_PTS.length - 1][0], z + 0.01);
      const dxdz = (ridgeX(zB) - ridgeX(zA)) / Math.max(1e-5, zB - zA);
      // Tangent along +Z is (sign * dxdz, 0, 1); outward radial normal in XZ is (sign, 0, -dxdz)
      const nx = sign;
      const nz = -dxdz;
      const invLen = 1 / Math.hypot(nx, nz);
      return [nx * invLen, 0, nz * invLen];
    };

    const SLOT_Z0 = 0.9855;
    const SLOT_Z1 = 2.1418;
    const zStops = [
      0.9782, SLOT_Z0, 1.0492, 1.1269, 1.2102, 1.2981, 1.3596, 1.3896, 1.4220,
      1.4980, 1.5785, 1.6590, 1.7411, 1.7675, 1.8589, 1.9469, 2.0302, 2.1079,
      SLOT_Z1, 2.1789
    ];
    const PROUD = 0.0008;

    const pushQuadOutward = (positions, indices, i0, i1, i2, i3, refNx, refNy, refNz) => {
      const ax = positions[i1 * 3] - positions[i0 * 3];
      const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
      const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
      const bx = positions[i2 * 3] - positions[i0 * 3];
      const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
      const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
      const cx = ay * bz - az * by;
      const cy = az * bx - ax * bz;
      const cz = ax * by - ay * bx;
      if (cx * refNx + cy * refNy + cz * refNz >= 0) {
        indices.push(i0, i1, i2, i0, i2, i3);
      } else {
        indices.push(i0, i2, i1, i0, i3, i2);
      }
    };

    const addAnalyticalStrip = (stops, y0, y1, sign, mat, opts = {}) => {
      const positions = [];
      const normals = [];
      const indices = [];
      const xOffset = opts.xOffset !== undefined ? opts.xOffset : PROUD;
      for (let i = 0; i < stops.length; i++) {
        const z = stops[i];
        const x = sign * (ridgeX(z) + xOffset);
        const [nx, ny, nz] = ridgeNormal(z, sign);
        positions.push(x, y0, z, x, y1, z);
        normals.push(nx, ny, nz, nx, ny, nz);
      }
      for (let i = 0; i < stops.length - 1; i++) {
        const zMid = 0.5 * (stops[i] + stops[i + 1]);
        const [nx, ny, nz] = ridgeNormal(zMid, sign);
        const i0 = i * 2;
        const i1 = (i + 1) * 2;
        const i2 = (i + 1) * 2 + 1;
        const i3 = i * 2 + 1;
        pushQuadOutward(positions, indices, i0, i1, i2, i3, nx, ny, nz);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
      g.setIndex(indices);
      this._assignTriplanarUVs(g, 2.4);
      const m = new THREE.Mesh(g, mat);
      m.castShadow = Boolean(opts.castShadow);
      m.receiveShadow = opts.receiveShadow !== false;
      coreNode.add(m);
      return m;
    };

    const addFlatYCap = (stops, yConst, xInnerFn, xOuterFn, normalY, mat, opts = {}) => {
      const positions = [];
      const normals = [];
      const indices = [];
      for (let i = 0; i < stops.length; i++) {
        const z = stops[i];
        const xi = xInnerFn(z);
        const xo = xOuterFn(z);
        positions.push(xi, yConst, z, xo, yConst, z);
        normals.push(0, normalY, 0, 0, normalY, 0);
      }
      for (let i = 0; i < stops.length - 1; i++) {
        const i0 = i * 2;
        const i1 = (i + 1) * 2;
        const i2 = (i + 1) * 2 + 1;
        const i3 = i * 2 + 1;
        pushQuadOutward(positions, indices, i0, i1, i2, i3, 0, normalY, 0);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
      g.setIndex(indices);
      this._assignTriplanarUVs(g, 2.4);
      const m = new THREE.Mesh(g, mat);
      m.castShadow = Boolean(opts.castShadow);
      m.receiveShadow = opts.receiveShadow !== false;
      coreNode.add(m);
      return m;
    };

    // 1. 100% smooth, flush, hole-free +X bottom wall (6-o'clock bottom when opened 90°)
    addAnalyticalStrip(zStops, -0.3117, 0.0395, 1, faceplateMat, { castShadow: false });
    addFlatYCap(zStops, 0.0395, () => 0.88, (z) => ridgeX(z) + PROUD, 1, faceplateMat, {
      castShadow: false
    });
    // Seal the center 3-o'clock decorative recess floor strictly behind Y = -0.34 so closed wings never clip
    addFlatYCap(
      [1.4220, 1.4980, 1.5785, 1.6590, 1.7411],
      -0.3117,
      () => 0.935,
      (z) => ridgeX(z) + PROUD,
      -1,
      faceplateMat,
      { castShadow: false }
    );

    // Solid rear circular drum cap sealing the back face of Circle010
    const rearCap = new THREE.Mesh(new THREE.CircleGeometry(0.93, 48), this.matBlackTrim);
    rearCap.position.set(0, 0.0385, 1.5636);
    rearCap.rotation.x = -Math.PI / 2;
    rearCap.castShadow = true;
    rearCap.receiveShadow = true;
    coreNode.add(rearCap);

    // 2. Monolithic flush -X top card-slot housing (12-o'clock top when opened 90°)
    // Single unified mesh over zStops x yStops=[-0.3117, -0.2810, 0.0395] leaving ONLY the 0.995 x 0.0307 slit
    {
      const yStops = [-0.3117, -0.2810, 0.0395];
      const positions = [];
      const normals = [];
      const indices = [];
      for (let i = 0; i < zStops.length; i++) {
        const z = zStops[i];
        const x = -(ridgeX(z) + PROUD);
        const [nx, ny, nz] = ridgeNormal(z, -1);
        for (let k = 0; k < yStops.length; k++) {
          positions.push(x, yStops[k], z);
          normals.push(nx, ny, nz);
        }
      }
      for (let i = 0; i < zStops.length - 1; i++) {
        const z0 = zStops[i];
        const z1 = zStops[i + 1];
        const zMid = 0.5 * (z0 + z1);
        const [nx, ny, nz] = ridgeNormal(zMid, -1);
        const isShoulder = z1 <= SLOT_Z0 + 1e-4 || z0 >= SLOT_Z1 - 1e-4;
        // Band k=1 (y in [-0.2810 .. 0.0395]) covers entire zStops; band k=0 covers left/right shoulders only
        for (const k of isShoulder ? [0, 1] : [1]) {
          const i0 = i * 3 + k;
          const i1 = (i + 1) * 3 + k;
          const i2 = (i + 1) * 3 + (k + 1);
          const i3 = i * 3 + (k + 1);
          pushQuadOutward(positions, indices, i0, i1, i2, i3, nx, ny, nz);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
      g.setIndex(indices);
      this._assignTriplanarUVs(g, 2.4);
      const topHousing = new THREE.Mesh(g, faceplateMat);
      topHousing.castShadow = false;
      topHousing.receiveShadow = true;
      coreNode.add(topHousing);
    }

    // Flush rear flat cap bridging the top -X rear U-dip seamlessly
    addFlatYCap(
      zStops,
      0.0395,
      (z) => -(ridgeX(z) + PROUD),
      () => -0.88,
      1,
      faceplateMat,
      { castShadow: false }
    );

    // 3. Matte-black tight card-slot throat & enclosed shallow card reader chamber around Y = -0.295
    // Rear throat liner connecting the slit's rear edge cleanly down into the internal sleeve
    addFlatYCap(
      [SLOT_Z0, 1.0492, 1.1269, 1.2102, 1.2981, 1.3896, 1.4980, 1.5785, 1.6590, 1.7675, 1.8589, 1.9469, 2.0302, 2.1079, SLOT_Z1],
      -0.2805,
      (z) => -(ridgeX(z) - 0.002),
      () => -0.88,
      -1,
      this.matCavityBlack,
      { castShadow: false }
    );

    // Left & right throat end walls framing SLOT_Z0 and SLOT_Z1 cleanly
    for (const zWall of [SLOT_Z0 + 0.0005, SLOT_Z1 - 0.0005]) {
      const endWall = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.0305, 0.006), this.matCavityBlack);
      endWall.position.set(-0.905, -0.296, zWall);
      endWall.receiveShadow = true;
      coreNode.add(endWall);
    }

    // Rear sleeve wall framing the 1.144 x 1.6675 card down to bottom stop (+0.838) at Y = -0.276
    const rearChamberWall = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.012, 1.18), this.matCavityBlack);
    rearChamberWall.position.set(-0.04, -0.276, 1.56365);
    rearChamberWall.receiveShadow = true;
    coreNode.add(rearChamberWall);

    // Front left/right slot guide cheeks flanking the central U-notch (leaving center thumb pull open)
    for (const zc of [1.168, 1.958]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.032, 0.36), this.matBlackTrim);
      cheek.position.set(-0.78, -0.324, zc);
      cheek.castShadow = true;
      cheek.receiveShadow = true;
      coreNode.add(cheek);
    }

    // Left, right & bottom internal card guide rails framing the 1.144 x 1.6675 card cleanly
    const leftRail = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.032, 0.014), this.matBlackTrim);
    leftRail.position.set(-0.04, -0.295, 0.979);
    const rightRail = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.032, 0.014), this.matBlackTrim);
    rightRail.position.set(-0.04, -0.295, 2.148);
    const bottomStop = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.032, 1.17), this.matBlackTrim);
    bottomStop.position.set(0.838, -0.295, 1.56365);
    coreNode.add(leftRail, rightRail, bottomStop);
  }

  /**
   * Stretch left/right wings gently outward (1.085x from inner seam |X|=0.945)
   * with a subtle 10% outer Z taper while rigidly translating orb bezel rings
   * so all 6 side orbs remain perfectly circular and the overall buckle matches
   * the sleek ~1.95:1 CSM silhouette.
   */
  _sculptWingProportions() {
    for (const wingName of ["Plane013_Material002_0", "Plane005_Material002_0"]) {
      const mesh = this.glbParts[wingName];
      if (!mesh) continue;
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      const norm = geo.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ax = Math.abs(x);
        const sgn = x < 0 ? -1 : 1;
        const stretched = ax > 0.945;
        const xNew = stretched ? sgn * (0.945 + (ax - 0.945) * 1.085) : x;
        const t = Math.max(0, Math.min(1, (ax - 1.0) / 0.84));
        const zScale = 1 - 0.10 * t;
        const zNew = 1.5760 + (z - 1.5760) * zScale;
        pos.setXYZ(i, xNew, y, zNew);
        if (norm) {
          const nx = norm.getX(i) / (stretched ? 1.085 : 1);
          const ny = norm.getY(i);
          const nz = norm.getZ(i) / zScale;
          const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
          norm.setXYZ(i, nx * inv, ny * inv, nz * inv);
        }
      }
      pos.needsUpdate = true;
      if (norm) norm.needsUpdate = true;
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }

    for (const ringName of ["Plane013_Material001_0", "Plane005_Material001_0"]) {
      const mesh = this.glbParts[ringName];
      if (!mesh) continue;
      const geo = mesh.geometry;
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ax = Math.abs(x);
        const sgn = x < 0 ? -1 : 1;
        const cOrig = ax < 1.239 ? 1.1077 : (ax < 1.501 ? 1.3703 : 1.6329);
        const cNew = 0.945 + (cOrig - 0.945) * 1.085;
        pos.setXYZ(i, sgn * (cNew + (ax - cOrig)), y, z);
      }
      pos.needsUpdate = true;
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
  }

  _loadDecadriverGLB() {
    const loader = new GLTFLoader();
    loadGLBSafe(
      loader,
      "./assets/models/decadriver.glb",
      (gltf) => {
        const sceneRoot = gltf.scene;
        this.modelWrapper = new THREE.Group();

        const normScale = 3.84 / 3.844;
        this.modelWrapper.scale.setScalar(normScale);
        this.modelWrapper.position.set(0, -1.56365 * normScale, -0.16 * normScale);
        this.modelWrapper.add(sceneRoot);
        this.baseBeltGroup.add(this.modelWrapper);

        const builtinCard = sceneRoot.getObjectByName("Kamen_Ride_Decade");
        if (builtinCard) builtinCard.visible = false;

        this.boneCore = sceneRoot.getObjectByName("Bone007_03");
        this.boneWingRight = sceneRoot.getObjectByName("Bone004_05");
        this.boneWingLeft = sceneRoot.getObjectByName("Bone005_07");

        const physMeshes = new Set([
          "Circle010_Material001_0",
          "Circle010_Material003_0",
          "Circle010_Material004_0",
          "Circle010_Material006_0"
        ]);
        sceneRoot.traverse((obj) => {
          if (!obj.isMesh) return;
          const isLens = obj.name === "Circle010_Material004_0";
          obj.castShadow = !isLens;
          obj.receiveShadow = true;
          if (physMeshes.has(obj.name)) {
            obj.material = new THREE.MeshPhysicalMaterial({
              side: isLens ? THREE.FrontSide : THREE.DoubleSide
            });
          } else if (obj.material) {
            obj.material = obj.material.clone();
            obj.material.side = THREE.DoubleSide;
          }
          if (obj.name) {
            this.glbParts[obj.name] = obj;
          }
        });

        // 1. Sculpt wing proportions then generate clean triplanar UVs & planar UVs
        this._sculptWingProportions();
        for (const name of ["Plane_Material002_0", "Plane013_Material002_0", "Plane005_Material002_0"]) {
          if (this.glbParts[name]) {
            this._assignTriplanarUVs(this.glbParts[name].geometry, 2.8);
          }
        }
        const aluMesh = this.glbParts["Circle010_Material003_0"];
        if (aluMesh) {
          this._assignPlanarFaceUVs(aluMesh.geometry, -0.0068, 1.5636, 1.24);
        }

        // 2. Remove unwanted LED-side rectangular peg (z > 2.48 pre-norm) purely in memory on base core
        const coreFaceMesh = this.glbParts["Circle010_Material001_0"];
        if (coreFaceMesh && coreFaceMesh.geometry && coreFaceMesh.geometry.index) {
          const cg = coreFaceMesh.geometry;
          const cp = cg.attributes.position;
          const cIdx = cg.index;
          const kept = [];
          for (let t = 0; t < cIdx.count; t += 3) {
            const a = cIdx.getX(t);
            const b = cIdx.getX(t + 1);
            const c = cIdx.getX(t + 2);
            if (Math.max(cp.getZ(a), cp.getZ(b), cp.getZ(c)) > 2.48) continue;
            kept.push(a, b, c);
          }
          if (kept.length < cIdx.count) {
            cg.setIndex(kept);
            cg.computeBoundingBox();
            cg.computeBoundingSphere();
          }
        }

        // 3. Surgical triangle splitting for true hollow black cavities & orb track bar!
        const chassisMesh = this.glbParts["Plane_Material002_0"];
        if (chassisMesh) {
          this._splitGeometryByPredicate(
            chassisMesh,
            (_cx, _cy, cz) => cz < 2.41,
            this.matCastGunmetal,
            this.matCavityBlack
          );
        }

        for (const wingName of ["Plane013_Material002_0", "Plane005_Material002_0"]) {
          const wMesh = this.glbParts[wingName];
          if (wMesh) {
            this._splitGeometryByPredicate(
              wMesh,
              (cx, cy, cz) =>
                (cy < -0.352 && cz >= 1.44 && cz <= 1.72) ||
                (cy > -0.265 && cy < 0.025 && Math.abs(cx) > 0.96 && Math.abs(cx) < 1.73 && (cz > 1.73 || cz < 1.43)),
              this.matCastGunmetal,
              this.matCavityBlack
            );
          }
        }

        // 3. Nudge top "D E C A D E" lettering slightly upward/forward so front view reads unclipped
        const decadeLetters = this.glbParts["Plane_Material003_0"];
        if (decadeLetters) {
          decadeLetters.position.set(0, -0.018, 0.028);
        }

        // 4. Attach crisp Rider-Crest decals, contact AO, bezel groove, 3-o'clock ribs, LED socket & crimson reticle
        const coreNode = sceneRoot.getObjectByName("Circle010");
        if (coreNode) {
          this.crestDecalPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(2.14, 2.14),
            this.decalMat
          );
          this.crestDecalPlane.position.set(-0.0068, -0.4065, 1.5636);
          this.crestDecalPlane.rotation.x = Math.PI / 2;
          coreNode.add(this.crestDecalPlane);

          // Soft radial ambient occlusion contact ring grounding the aluminum collar onto the faceplate
          const bezelAO = new THREE.Mesh(
            new THREE.PlaneGeometry(1.52, 1.52),
            new THREE.MeshBasicMaterial({
              map: this.bezelAOTex,
              transparent: true,
              opacity: 0.38,
              depthWrite: false,
              polygonOffset: true,
              polygonOffsetFactor: -1
            })
          );
          bezelAO.position.set(-0.0068, -0.4045, 1.5636);
          bezelAO.rotation.x = Math.PI / 2;
          coreNode.add(bezelAO);

          // Crisp recessed black perimeter seam between aluminum collar and faceplate
          const bezelGroove = new THREE.Mesh(
            new THREE.TorusGeometry(0.602, 0.013, 12, 64),
            this.matCavityBlack
          );
          bezelGroove.position.set(-0.0068, -0.405, 1.5636);
          bezelGroove.rotation.x = Math.PI / 2;
          coreNode.add(bezelGroove);

          // 5 Real 3D machined mechanical ribs inside the 3-o'clock channel
          const ribMat = new THREE.MeshStandardMaterial({
            color: 0x22252e,
            roughness: 0.42,
            metalness: 0.48
          });
          for (const rx of [0.65, 0.72, 0.79, 0.86, 0.93]) {
            const rib = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.022, 0.16), ribMat);
            rib.position.set(rx, -0.398, 1.5636);
            rib.castShadow = true;
            rib.receiveShadow = true;
            coreNode.add(rib);
          }

          // Recessed chamfered dark collar framing the top green LED
          const ledCollar = new THREE.Mesh(
            new THREE.TorusGeometry(0.068, 0.011, 10, 28),
            this.matBlackTrim
          );
          ledCollar.position.set(-0.012, -0.404, 2.2595);
          ledCollar.rotation.x = Math.PI / 2;
          ledCollar.castShadow = true;
          ledCollar.receiveShadow = true;
          coreNode.add(ledCollar);

          // Recessed inner optical lens barrel ring
          const lensBarrel = new THREE.Mesh(
            new THREE.TorusGeometry(0.415, 0.016, 12, 48),
            this.matCavityBlack
          );
          lensBarrel.position.set(-0.0068, -0.382, 1.5636);
          lensBarrel.rotation.x = Math.PI / 2;
          coreNode.add(lensBarrel);

          // Subtle Decade barcode optical depth behind card slot (visible when empty)
          this.reticleMesh = new THREE.Mesh(
            new THREE.CircleGeometry(0.415, 48),
            this.reticleMat
          );
          this.reticleMesh.position.set(-0.0068, -0.283, 1.5636);
          this.reticleMesh.rotation.x = Math.PI / 2;
          coreNode.add(this.reticleMesh);

          // Seal smooth +X bottom wall and build tight -X top card slot + enclosed chamber
          const faceplateMesh = this.glbParts["Circle010_Material001_0"];
          if (faceplateMesh && faceplateMesh.material) {
            this._buildCoreSlotAndBottomSeal(coreNode, faceplateMesh.material);
          }

          // Mount dedicated Master 3D Rider Card centered on the central glass window
          this.cardSlotCarrier = new THREE.Group();
          const cardBasis = new THREE.Matrix4().makeBasis(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(-1, 0, 0),
            new THREE.Vector3(0, -1, 0)
          );
          this.cardSlotCarrier.quaternion.setFromRotationMatrix(cardBasis);
          this.cardSlotCarrier.position.set(-0.00685, -0.295, 1.56365);
          this.cardSlotCarrier.add(this.masterCardMesh);
          coreNode.add(this.cardSlotCarrier);
        }

        // 5. Attach tapered matte-black inner cavity backing plates inside left/right wings
        // so opening the belt keeps the wing cutouts cleanly backed with deep dark pockets!
        const addWingBacking = (parentNode, sign) => {
          if (!parentNode) return;
          const sh = new THREE.Shape();
          const pts = [
            [0.98 * sign, 1.08],
            [1.64 * sign, 1.34],
            [1.64 * sign, 1.82],
            [0.98 * sign, 2.22]
          ];
          if (sign < 0) pts.reverse();
          sh.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
          sh.closePath();

          const backGeo = new THREE.ShapeGeometry(sh);
          backGeo.rotateX(Math.PI / 2);
          const backMesh = new THREE.Mesh(backGeo, this.matCavityBlack);
          backMesh.position.set(0, -0.06, 0);
          parentNode.add(backMesh);
        };

        const wingRightNode = sceneRoot.getObjectByName("Plane013");
        const wingLeftNode = sceneRoot.getObjectByName("Plane005");
        addWingBacking(wingLeftNode, -1);
        addWingBacking(wingRightNode, 1);

        // 6. Attach 6 crystal orb domes + Classic thin colored crown rings
        this.sideOrbItems = [];
        const classicOrbColors = [0x22b568, 0xd9385a, 0x2692d6];

        const attachOrbs = (parentNode, xs) => {
          if (!parentNode) return;
          for (let i = 0; i < 3; i++) {
            const col = classicOrbColors[i];
            const domeMat = new THREE.MeshPhysicalMaterial({
              color: 0xeeedea,
              emissive: col,
              emissiveIntensity: 0.08,
              roughness: 0.14,
              metalness: 0.02,
              clearcoat: 1.0,
              clearcoatRoughness: 0.06,
              transparent: true,
              opacity: 0.95
            });
            const dome = new THREE.Mesh(new THREE.SphereGeometry(0.064, 22, 16), domeMat);
            dome.scale.set(1, 0.56, 1);
            dome.position.set(xs[i], -0.4032, 1.5760);
            dome.castShadow = true;
            dome.receiveShadow = true;
            parentNode.add(dome);

            const ringMat = new THREE.MeshStandardMaterial({
              color: col,
              emissive: col,
              emissiveIntensity: 0.18,
              roughness: 0.25,
              metalness: 0.20
            });
            const crownRing = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.0046, 10, 28), ringMat);
            crownRing.position.set(xs[i], -0.4275, 1.5760);
            crownRing.rotation.x = Math.PI / 2;
            parentNode.add(crownRing);

            this.sideOrbItems.push({ domeMat, crownRing, ringMat, classicColor: col, index: i });
          }
        };

        attachOrbs(wingLeftNode, [-1.6914, -1.4065, -1.1215]);
        attachOrbs(wingRightNode, [1.1215, 1.4065, 1.6914]);

        this.glbLoaded = true;
        this._applyModeMaterials(this.mode);
        this._syncGLBArticulation();
        this.markShadowDirty();
        // Gently warm up ONLY the currently active era's Complete GLB after base belt renders
        setTimeout(() => {
          if (this.completeController && !this._contextLost) {
            this.completeController.ensureEraInitialized(this.mode);
          }
        }, 1500);
      },
      (err) => {
        console.error("Failed to load decadriver.glb:", err);
      },
      "base"
    );
  }

  _syncGLBArticulation() {
    const p = this.openProgress;
    const wingPos = Math.max(-0.022, p * 0.30 + this._wingImpactOffset);
    if (this.wingLeftHitbox) this.wingLeftHitbox.position.x = -1.38 - Math.max(0, p) * 0.34;
    if (this.wingRightHitbox) this.wingRightHitbox.position.x = 1.38 + Math.max(0, p) * 0.34;

    if (!this.glbLoaded) return;
    if (this.boneWingRight) this.boneWingRight.position.y = 1.382463 + wingPos;
    if (this.boneWingLeft) this.boneWingLeft.position.y = 1.382463 + wingPos;
    if (this.boneCore) {
      // Exact 90° mechanical gear rotation with support for crisp impact torque overshoot past 0° / 90°
      const angle = (p * (Math.PI / 2)) + this._coreImpactTorque;
      this._qCoreDelta.setFromAxisAngle(this._coreRotAxis, angle);
      this._qCoreTemp.copy(this.qCoreClosed).multiply(this._qCoreDelta);
      this.boneCore.quaternion.copy(this._qCoreTemp);
    }
  }

  _triggerMechanicalImpact() {
    this.slamImpactStart = performance.now();
    this.recoilShake = Math.max(this.recoilShake, 0.062);
    this._slamFlash = 1.0;
  }

  _applyModeMaterials(mode) {
    const isNeo = mode === "neo";

    if (isNeo) {
      // Neo: Rich carbon-graphite wings/frame + neutral matte titanium-gray notched strap
      this.matCastGunmetal.color.setHex(0x24262e);
      this.matCastGunmetal.metalness = 0.42;
      this.matCastGunmetal.roughness = 0.38;
      this.matCastGunmetal.bumpScale = 0.005;
      this.matCastGunmetal.envMapIntensity = 1.15;

      this.matStrapOuter.color.setHex(0x9a9ea6);
      this.matStrapOuter.map = this.neoStrapSlotTex;
      this.matStrapOuter.bumpMap = null;
      this.matStrapOuter.metalness = 0.22;
      this.matStrapOuter.roughness = 0.56;
    } else {
      // Classic: Luminous neutral-pewter titanium silver wings/frame + matching belt strap
      this.matCastGunmetal.color.setHex(0xb2b4b8);
      this.matCastGunmetal.metalness = 0.62;
      this.matCastGunmetal.roughness = 0.34;
      this.matCastGunmetal.bumpScale = 0.009;
      this.matCastGunmetal.envMapIntensity = 1.25;

      this.matStrapOuter.color.setHex(0xa6a9ae);
      this.matStrapOuter.map = null;
      this.matStrapOuter.bumpMap = this.castBumpTex;
      this.matStrapOuter.bumpScale = 0.007;
      this.matStrapOuter.metalness = 0.60;
      this.matStrapOuter.roughness = 0.36;
    }
    this.matCastGunmetal.needsUpdate = true;
    this.matStrapOuter.needsUpdate = true;

    if (this.crestDecals[mode]) {
      this.decalMat.map = this.crestDecals[mode];
      this.decalMat.needsUpdate = true;
    }

    if (this.completeController) {
      this.completeController.setActiveEra(mode);
    }

    const setMeshMat = (name, props) => {
      const mesh = this.glbParts[name];
      if (!mesh || !mesh.material || Array.isArray(mesh.material)) return;
      const m = mesh.material;
      if (props.color !== undefined) m.color.setHex(props.color);
      if (props.emissive !== undefined) m.emissive.setHex(props.emissive);
      if (props.emissiveIntensity !== undefined) m.emissiveIntensity = props.emissiveIntensity;
      if (props.metalness !== undefined) m.metalness = props.metalness;
      if (props.roughness !== undefined) m.roughness = props.roughness;
      if (props.transparent !== undefined) m.transparent = props.transparent;
      if (props.opacity !== undefined) m.opacity = props.opacity;
      if (props.clearcoat !== undefined && "clearcoat" in m) m.clearcoat = props.clearcoat;
      if (props.clearcoatRoughness !== undefined && "clearcoatRoughness" in m) m.clearcoatRoughness = props.clearcoatRoughness;
      if (props.envMapIntensity !== undefined) m.envMapIntensity = props.envMapIntensity;
      if (props.bumpMap !== undefined) m.bumpMap = props.bumpMap;
      if (props.bumpScale !== undefined) m.bumpScale = props.bumpScale;
      if (props.map !== undefined) m.map = props.map;
      if (props.roughnessMap !== undefined) m.roughnessMap = props.roughnessMap;
      m.needsUpdate = true;
    };

    // Center faceplate: satin pearl off-white vs lacquered Bandai magenta
    setMeshMat("Circle010_Material001_0", isNeo
      ? { color: 0xd22072, metalness: 0.08, roughness: 0.26, clearcoat: 0.70, clearcoatRoughness: 0.16 }
      : { color: 0xe5e6e8, metalness: 0.04, roughness: 0.32, clearcoat: 0.50, clearcoatRoughness: 0.20 }
    );
    // Core dark interior ribs & slot channel
    setMeshMat("Circle010_Material002_0", {
      color: 0x13151b,
      metalness: 0.24,
      roughness: 0.58
    });
    // Lathe-turned neutral concentric brushed aluminum collar
    setMeshMat("Circle010_Material003_0", isNeo
      ? {
          color: 0xf2f3f5,
          map: this.concentricAluTex,
          roughnessMap: this.concentricAluTex,
          bumpMap: this.concentricAluTex,
          bumpScale: 0.008,
          metalness: 0.85,
          roughness: 0.22,
          clearcoat: 0.28,
          clearcoatRoughness: 0.18,
          envMapIntensity: 1.40
        }
      : {
          color: 0xf7f8fa,
          map: this.concentricAluTex,
          roughnessMap: this.concentricAluTex,
          bumpMap: this.concentricAluTex,
          bumpScale: 0.008,
          metalness: 0.72,
          roughness: 0.24,
          clearcoat: 0.28,
          clearcoatRoughness: 0.18,
          envMapIntensity: 1.45
        }
    );
    // Translucent ruby-tinted smoked crystal lens (FrontSide + clearcoat)
    setMeshMat("Circle010_Material004_0", {
      color: 0x24040a,
      metalness: 0.05,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.46
    });
    // Top emerald green LED (clearcoat jewel)
    setMeshMat("Circle010_Material006_0", {
      color: 0x0ea64e,
      emissive: 0x00e65a,
      emissiveIntensity: 0.28,
      metalness: 0.05,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06
    });

    // Top engraved "D E C A D E" lettering (dark engraved charcoal on Classic pewter, bright silver on Neo)
    setMeshMat("Plane_Material003_0", isNeo
      ? { color: 0xdadce0, metalness: 0.82, roughness: 0.22 }
      : { color: 0x262930, metalness: 0.45, roughness: 0.38 }
    );

    // Wing 3-orb bezel rings (matte charcoal collars in Classic, bright magenta rings in Neo)
    const ringProps = isNeo
      ? { color: 0xf01c80, emissive: 0x5c062e, emissiveIntensity: 0.45, metalness: 0.18, roughness: 0.26 }
      : { color: 0x161820, emissive: 0x000000, emissiveIntensity: 0.0, metalness: 0.16, roughness: 0.65 };
    setMeshMat("Plane013_Material001_0", ringProps);
    setMeshMat("Plane005_Material001_0", ringProps);

    // 6 Orb jewel domes + Classic crown rings
    for (const item of this.sideOrbItems) {
      if (isNeo) {
        item.domeMat.color.setHex(0x11131a);
        item.domeMat.emissive.setHex(0xff2084);
        item.crownRing.visible = false;
      } else {
        item.domeMat.color.setHex(0xe4e6ea);
        item.domeMat.emissive.setHex(item.classicColor);
        item.crownRing.visible = true;
      }
      item.domeMat.needsUpdate = true;
    }
  }

  _bindEvents() {
    const dom = this.renderer.domElement;
    let pointerMode = null;
    let activePid = null;
    let startX = 0;
    let startY = 0;
    let startYaw = 0;
    let startPitch = 0;
    let startProg = 0;
    let dragged = false;

    const updateNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const getKTouchInteractive = () => {
      const kt = this.completeController;
      return Boolean(kt && kt.hasEra(this.mode) && (this.beltForm === "complete" || kt.operatingPreview));
    };

    const getActiveStagedHitbox = () => {
      if (!this.stagedCard) return null;
      const p = this.stagedCard.phase;
      if (p !== "hover_front" && p !== "hover_flipped" && p !== "dragging") return null;
      if (this.stagedCard.target === "holster") {
        return this.completeController ? this.completeController.activeHolsteredCardHitbox : null;
      }
      return (this.beltForm === "base" && this.masterCardMesh && this.masterCardMesh.visible)
        ? this.masterCardHitbox
        : null;
    };

    let stagedDragActive = false;
    const activeTouchPoints = new Map();
    let pinchStartDist = 0;
    let pinchStartZoom = 1.0;

    const getPinchDist = () => {
      if (activeTouchPoints.size < 2) return 0;
      const pts = Array.from(activeTouchPoints.values());
      return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    };

    dom.addEventListener("pointermove", (e) => {
      if (activeTouchPoints.has(e.pointerId)) {
        activeTouchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouchPoints.size === 2 && pinchStartDist > 10) {
          const curDist = getPinchDist();
          if (curDist > 10) {
            this.targetZoom = Math.max(0.55, Math.min(2.35, pinchStartZoom * (curDist / pinchStartDist)));
          }
          return;
        }
      }
      updateNDC(e);
      if (!pointerMode) {
        if (e.pointerType === "touch") return;
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        const stagedHitbox = getActiveStagedHitbox();
        const stagedHits = stagedHitbox ? this.raycaster.intersectObject(stagedHitbox, false) : [];
        if (stagedHits.length) {
          const phase = this.stagedCard.phase;
          const nextKey = `staged_card:${phase}`;
          if (this.hoveredPart !== nextKey) {
            this.hoveredPart = nextKey;
            if (this.callbacks.onHoverPart) {
              this.callbacks.onHoverPart({ kind: "staged_card", phase, card: this.stagedCard.card });
            }
          }
          this.hoveredWing = null;
          dom.style.cursor = phase === "hover_flipped" ? "ns-resize" : "pointer";
          return;
        }

        const kt = this.completeController;
        const ktInteractive = getKTouchInteractive();

        if (ktInteractive) {
          const holsterHits = (this.beltForm === "complete" && kt.holsteredCoreHitbox)
            ? this.raycaster.intersectObject(kt.holsteredCoreHitbox, false)
            : [];
          const greenHits = (!holsterHits.length && kt.activeGreenBtn)
            ? this.raycaster.intersectObject(kt.activeGreenBtn, false)
            : [];
          const scrHits = (!holsterHits.length && !greenHits.length && kt.activeScreenMesh)
            ? this.raycaster.intersectObject(kt.activeScreenMesh, false)
            : [];
          const tile = scrHits.length ? kt.pickTileFromUV(scrHits[0].uv) : null;
          const bookerHits = (!holsterHits.length && !greenHits.length && !scrHits.length && this.bookerHitbox)
            ? this.raycaster.intersectObject(this.bookerHitbox, false)
            : [];
          kt.setHoveredTile(tile ? tile.id : null);

          let nextKey = null;
          let hoverPayload = null;
          if (holsterHits.length) {
            nextKey = "holstered_core";
            hoverPayload = { kind: "assembly", part: "holstered_core" };
          } else if (greenHits.length) {
            nextKey = "ktouch-green-btn";
            hoverPayload = { kind: "ktouch_green_btn" };
          } else if (tile) {
            nextKey = `tile:${tile.id}`;
            hoverPayload = { kind: "ktouch_tile", tile };
          } else if (scrHits.length) {
            nextKey = "ktouch-empty-screen";
            hoverPayload = { kind: "assembly", part: "ktouch_empty" };
          } else if (bookerHits.length) {
            nextKey = "booker";
            hoverPayload = { kind: "assembly", part: "booker" };
          }
          if (this.hoveredPart !== nextKey) {
            this.hoveredPart = nextKey;
            if (this.callbacks.onHoverPart) this.callbacks.onHoverPart(hoverPayload);
          }
          this.hoveredWing = null;
          dom.style.cursor = nextKey ? "pointer" : "grab";
        } else {
          // Base Form (in ANY viewMode: overview / driver / ktouch): direct grip pull/push, Ride Booker click,
          // and right-hip blank clasp click when handle is pulled open to summon K-Touch!
          if (kt) kt.setHoveredTile(null);
          const wingHits = this.raycaster.intersectObjects([this.wingLeftHitbox, this.wingRightHitbox], false);
          const centerHits = !wingHits.length
            ? this.raycaster.intersectObject(this.driverOverviewHitbox, false)
            : [];
          const bookerHits = (!wingHits.length && !centerHits.length && this.bookerHitbox)
            ? this.raycaster.intersectObject(this.bookerHitbox, false)
            : [];
          const isHandleOpen = this.state === "opened" || this.state === "card_inserted" || this.openProgress >= 0.65;
          const rightHipHits = (
            !wingHits.length && !centerHits.length && !bookerHits.length &&
            isHandleOpen && this.rightHipMount && this.rightHipMount.visible && this.rightHipHitbox
          ) ? this.raycaster.intersectObject(this.rightHipHitbox, false) : [];

          let nextKey = null;
          let hoverPayload = null;
          if (wingHits.length) {
            this.hoveredWing = wingHits[0].object.userData.wingSide;
            nextKey = "driver";
            hoverPayload = { kind: "assembly", part: "driver" };
          } else if (centerHits.length) {
            this.hoveredWing = "center";
            nextKey = "driver";
            hoverPayload = { kind: "assembly", part: "driver" };
          } else if (bookerHits.length) {
            this.hoveredWing = null;
            nextKey = "booker";
            hoverPayload = { kind: "assembly", part: "booker" };
          } else if (rightHipHits.length) {
            this.hoveredWing = null;
            nextKey = "right_hip_ktouch";
            hoverPayload = { kind: "assembly", part: "right_hip_ktouch" };
          } else {
            this.hoveredWing = null;
          }
          if (this.hoveredPart !== nextKey) {
            this.hoveredPart = nextKey;
            if (this.callbacks.onHoverPart) this.callbacks.onHoverPart(hoverPayload);
          }
          dom.style.cursor = nextKey ? "pointer" : "grab";
        }
        return;
      }
      if (e.pointerId !== activePid) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 5) dragged = true;

      if (pointerMode === "staged-card") {
        if (!this.stagedCard) return;
        const sc = this.stagedCard;
        if (sc.phase === "hover_flipped" || sc.phase === "dragging") {
          if (dy > 6) {
            stagedDragActive = true;
            sc.phase = "dragging";
            const pullFrac = Math.max(0, Math.min(1, (dy - 4) / 135));
            sc.dragPull = pullFrac;
            if (pullFrac >= 0.88) {
              stagedDragActive = false;
              this._commitStagedCardSlot();
            }
          }
        }
        return;
      }

      if (!dragged) return;

      if (pointerMode === "ktouch-swipe" && this.completeController) {
        // Continuous finger/mouse slide across K-Touch 4x3 touchscreen (does NOT orbit camera!)
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        const kt = this.completeController;
        const scrHits = kt.activeScreenMesh ? this.raycaster.intersectObject(kt.activeScreenMesh, false) : [];
        if (scrHits.length && scrHits[0].uv) {
          kt.pushSwipeTrailUV(scrHits[0].uv);
          const tile = kt.pickTileFromUV(scrHits[0].uv);
          kt.setHoveredTile(tile ? tile.id : null);
          if (tile && tile.id !== this._lastSwipedTileId) {
            this._lastSwipedTileId = tile.id;
            const res = kt.tapTile(tile.id);
            if (res && this.callbacks.onKTouchTileClick) {
              this.callbacks.onKTouchTileClick(tile, res, { isSwipe: true });
            }
          }
        }
        return;
      }

      if (pointerMode === "orbit" || pointerMode.startsWith("direct-") || pointerMode === "ktouch-green-btn") {
        if (pointerMode === "orbit" || Math.hypot(dx, dy) > 6) {
          this.targetYaw = startYaw - dx * 0.0085;
          this.targetPitch = Math.max(-0.85, Math.min(1.05, startPitch + dy * 0.0068));
        }
      } else {
        const outward = pointerMode === "wing-left" ? -dx : dx;
        const next = Math.max(0, Math.min(1, startProg + outward / 92));
        this.setOpenProgress(next, true);
        if (this.callbacks.onDragProgress) this.callbacks.onDragProgress(next);
      }
    });

    dom.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (e.pointerType === "touch") {
        activeTouchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouchPoints.size === 2) {
          // Enter two-finger pinch-to-zoom smoothly without orbiting or toggling grips
          pinchStartDist = getPinchDist();
          pinchStartZoom = this.targetZoom;
          pointerMode = "pinch";
          activePid = null;
          dragged = true;
          this.autoSpin = false;
          return;
        }
      }
      updateNDC(e);
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);

      activePid = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      dragged = false;
      stagedDragActive = false;
      dom.setPointerCapture(activePid);

      // Highest-priority hit test: hovering staged 3D card above driver slot
      // Long-press on an already-hovering card is intentionally disabled: only click-to-flip & drag-down-to-insert!
      const stagedHitbox = getActiveStagedHitbox();
      const stagedHits = stagedHitbox ? this.raycaster.intersectObject(stagedHitbox, false) : [];
      if (stagedHits.length && this.stagedCard) {
        pointerMode = "staged-card";
        this.autoSpin = false;
        dom.style.cursor = this.stagedCard.phase === "hover_flipped" ? "grabbing" : "pointer";
        return;
      }

      const kt = this.completeController;
      const ktInteractive = getKTouchInteractive();

      if (ktInteractive) {
        const holsterHits = (this.beltForm === "complete" && kt.holsteredCoreHitbox)
          ? this.raycaster.intersectObject(kt.holsteredCoreHitbox, false)
          : [];
        const greenHits = (!holsterHits.length && kt.activeGreenBtn)
          ? this.raycaster.intersectObject(kt.activeGreenBtn, false)
          : [];
        const scrHits = (!holsterHits.length && !greenHits.length && kt.activeScreenMesh)
          ? this.raycaster.intersectObject(kt.activeScreenMesh, false)
          : [];
        const tile = scrHits.length ? kt.pickTileFromUV(scrHits[0].uv) : null;
        const bookerHits = (!holsterHits.length && !greenHits.length && !scrHits.length && this.bookerHitbox)
          ? this.raycaster.intersectObject(this.bookerHitbox, false)
          : [];

        if (holsterHits.length) {
          pointerMode = "direct-holstered_core";
          this._pendingTile = null;
          this._lastSwipedTileId = null;
        } else if (greenHits.length) {
          pointerMode = "ktouch-green-btn";
          this._pendingTile = null;
          this._lastSwipedTileId = null;
        } else if (tile) {
          // Instant 0ms touch response + continuous finger slide across 4x3 touchscreen in ANY view!
          pointerMode = "ktouch-swipe";
          this._pendingTile = null;
          this._lastSwipedTileId = tile.id;
          kt.pushSwipeTrailUV(scrHits[0].uv);
          const res = kt.tapTile(tile.id);
          if (res && this.callbacks.onKTouchTileClick) {
            this.callbacks.onKTouchTileClick(tile, res, { isSwipe: false });
          }
        } else if (scrHits.length) {
          pointerMode = "direct-ktouch_empty";
          this._pendingTile = null;
          this._lastSwipedTileId = null;
        } else if (bookerHits.length) {
          pointerMode = "direct-booker";
          this._pendingTile = null;
          this._lastSwipedTileId = null;
        } else {
          pointerMode = "orbit";
          this._pendingTile = null;
          this._lastSwipedTileId = null;
        }
        this.autoSpin = false;
        startYaw = this.targetYaw;
        startPitch = this.targetPitch;
        dom.style.cursor = pointerMode === "ktouch-swipe" ? "pointer" : "grabbing";
      } else {
        // Base Form: direct wing pull/push (click OR drag!), Ride Booker click, and open-handle right-clasp K-Touch summon!
        const wingHits = this.raycaster.intersectObjects([this.wingLeftHitbox, this.wingRightHitbox], false);
        const centerHits = !wingHits.length
          ? this.raycaster.intersectObject(this.driverOverviewHitbox, false)
          : [];
        const bookerHits = (!wingHits.length && !centerHits.length && this.bookerHitbox)
          ? this.raycaster.intersectObject(this.bookerHitbox, false)
          : [];
        const isHandleOpen = this.state === "opened" || this.state === "card_inserted" || this.openProgress >= 0.65;
        const rightHipHits = (
          !wingHits.length && !centerHits.length && !bookerHits.length &&
          isHandleOpen && this.rightHipMount && this.rightHipMount.visible && this.rightHipHitbox
        ) ? this.raycaster.intersectObject(this.rightHipHitbox, false) : [];

        if (wingHits.length) {
          pointerMode = wingHits[0].object.userData.wingSide === "left" ? "wing-left" : "wing-right";
          startProg = (this.state === "opened" || this.state === "card_inserted") ? 1 : this.openProgress;
          dom.style.cursor = "grabbing";
          if (this.callbacks.onWingGrabStart) this.callbacks.onWingGrabStart();
        } else if (centerHits.length) {
          pointerMode = "direct-driver_toggle";
          this.autoSpin = false;
          startYaw = this.targetYaw;
          startPitch = this.targetPitch;
          dom.style.cursor = "grabbing";
        } else if (bookerHits.length) {
          pointerMode = "direct-booker";
          this.autoSpin = false;
          startYaw = this.targetYaw;
          startPitch = this.targetPitch;
          dom.style.cursor = "grabbing";
        } else if (rightHipHits.length) {
          pointerMode = "direct-right_hip_ktouch";
          this.autoSpin = false;
          startYaw = this.targetYaw;
          startPitch = this.targetPitch;
          dom.style.cursor = "pointer";
        } else {
          pointerMode = "orbit";
          this.autoSpin = false;
          startYaw = this.targetYaw;
          startPitch = this.targetPitch;
          dom.style.cursor = "grabbing";
        }
      }
    });

    const endPointer = (e) => {
      if (activeTouchPoints.has(e.pointerId)) {
        activeTouchPoints.delete(e.pointerId);
        if (activeTouchPoints.size < 2) {
          pinchStartDist = 0;
          if (pointerMode === "pinch") {
            pointerMode = null;
            return;
          }
        }
      }
      if (e.pointerId !== activePid) return;
      try { dom.releasePointerCapture(activePid); } catch (_e) {}
      const finishedMode = pointerMode;
      const wasStagedDrag = stagedDragActive;
      stagedDragActive = false;
      const pendingTile = this._pendingTile;
      this._pendingTile = null;
      this._lastSwipedTileId = null;
      pointerMode = null;
      activePid = null;
      dom.style.cursor = "grab";
      if (finishedMode === "staged-card") {
        if (this.stagedCard) {
          if (wasStagedDrag && this.stagedCard.phase === "dragging") {
            if (this.stagedCard.dragPull >= 0.36) {
              this._commitStagedCardSlot();
            } else {
              this.stagedCard.phase = "hover_flipped";
              this.stagedCard.dragPull = 0;
              this.stagedCard.returnFromY = this.stagedCard.curY;
              this.stagedCard.returnStart = performance.now();
            }
          } else if (!dragged && this.stagedCard.phase === "hover_front") {
            this.flipStagedCard();
          }
        }
        return;
      }
      if (finishedMode === "ktouch-swipe" && this.completeController) {
        this.completeController.clearSwipeTrail();
      }

      if (finishedMode === "wing-left" || finishedMode === "wing-right") {
        if (!dragged) {
          if (this.callbacks.onToggleBelt) this.callbacks.onToggleBelt();
        } else if (this.callbacks.onDragEnd) {
          this.callbacks.onDragEnd(this.targetOpenProgress);
        }
      } else if (!dragged && finishedMode && finishedMode.startsWith("direct-")) {
        const part = finishedMode.slice("direct-".length);
        if (part === "driver_toggle") {
          if (this.callbacks.onToggleBelt) this.callbacks.onToggleBelt();
        } else if (part === "ktouch_empty") {
          if (this.callbacks.onKTouchTileClick) {
            this.callbacks.onKTouchTileClick(null, { needsCard: true, era: this.mode }, { isSwipe: false });
          }
        } else if (part === "holstered_core") {
          if (this.callbacks.onHolsteredCoreClick) {
            this.callbacks.onHolsteredCoreClick();
          }
        } else if (part === "booker") {
          if (this.callbacks.onBookerClick) this.callbacks.onBookerClick();
        } else if (part === "right_hip_ktouch") {
          if (this.callbacks.onRightHipSummonKTouch) this.callbacks.onRightHipSummonKTouch();
        }
      } else if (!dragged && finishedMode === "ktouch-green-btn" && this.completeController) {
        const res = this.completeController.pressGreenButton();
        if (res && this.callbacks.onKTouchGreenBtnClick) {
          this.callbacks.onKTouchGreenBtnClick(res);
        }
      } else if (!dragged && finishedMode === "ktouch-tile" && pendingTile && this.completeController) {
        const res = this.completeController.tapTile(pendingTile.id);
        if (res && this.callbacks.onKTouchTileClick) {
          this.callbacks.onKTouchTileClick(pendingTile, res);
        }
      }
    };
    dom.addEventListener("pointerup", endPointer);
    dom.addEventListener("pointercancel", endPointer);

    // Smooth mouse-wheel model zoom (scroll up = larger, scroll down = smaller; clicking any of the 3 main view buttons resets size & angle!)
    dom.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.wakeUp();
      const zoomFactor = Math.exp(-e.deltaY * 0.0011);
      this.targetZoom = Math.max(0.55, Math.min(2.35, this.targetZoom * zoomFactor));
    }, { passive: false });

    dom.addEventListener("pointerdown", () => this.wakeUp(), { passive: true });
    dom.addEventListener("pointerup", () => this.wakeUp(), { passive: true });

    this._onResize = () => {
      this.wakeUp();
      const w = Math.max(320, this.container.clientWidth || 780);
      const h = Math.max(260, this.container.clientHeight || 410);
      this.camera.aspect = w / h;
      this._applyAspectCameraAdjust(w, h);
      const dprCap = this._isLowWebGL ? 1.5 : 2;
      this._baseDpr = Math.min(window.devicePixelRatio || 1, dprCap);
      this._minAdaptiveDpr = Math.min(this._baseDpr, this._isMobile ? 1.65 : 1.15);
      if (this._curDpr > this._baseDpr) {
        this._curDpr = this._baseDpr;
        this.renderer.setPixelRatio(this._curDpr);
      }
      this.renderer.setSize(w, h);
    };
    window.addEventListener("resize", this._onResize);
  }

  _applyAspectCameraAdjust(w, h) {
    if (!this.camera) return;
    const aspect = w / Math.max(1, h);
    let fov = 35;
    if (aspect < 0.85) {
      // Narrow portrait / folded outer screen: widen FOV so belt wings & hip holsters stay inside viewport
      fov = Math.min(46, 35 + (0.85 - aspect) * 28);
    } else if (aspect > 2.05) {
      // 20:9+ ultrawide landscape phones: slightly widen vertical FOV so top staged card & HUD never overlap
      fov = Math.min(39, 35 + (aspect - 2.05) * 6);
    }
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
    }
    this.camera.updateProjectionMatrix();
  }

  getRecommendedVFXQuality() {
    if (this._isLowWebGL) return "standard";
    const mem = Number(navigator.deviceMemory) || 0;
    const cores = Number(navigator.hardwareConcurrency) || 0;
    if ((mem > 0 && mem <= 4) || (cores > 0 && cores <= 4)) return "standard";
    const lowGpuRe = /adreno\s*\(tm\)\s*(3\d\d|4\d\d|50\d|51\d|610|612)|mali-(t|g51|g52|g57|400|450)|powervr|swiftshader|llvmpipe/i;
    if (this._gpuRendererName && lowGpuRe.test(this._gpuRendererName)) return "standard";
    return "cinema";
  }

  wakeUp() {
    this._lastActivityAt = performance.now();
  }

  setMode(mode) {
    const next = mode === "neo" ? "neo" : "classic";
    this.mode = next;
    if (this.completeController && this.completeController.isHardwareAnimRunning()) {
      this.completeController.cancelHardwareAnim();
    }
    // Cross-era rule: switching era while in a Complete form exits back to target era's Base form & zeros K-Touch cache
    if (this.beltForm === "complete") {
      this.setBeltForm("base");
      if (this.viewMode === "driver") {
        this.targetLookAt.set(0, 0.02, -0.35);
        this.targetDist = this.baseDistance;
        this.targetYaw = 0;
        this.targetPitch = 0.03;
      }
    } else if (this.completeController) {
      this.completeController.setActiveEra(this.mode);
    }
    this._applyModeMaterials(this.mode);
    this.markShadowDirty();
  }

  markShadowDirty() {
    this.wakeUp();
    if (this.renderer && this.renderer.shadowMap && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  setBeltForm(form, { snap = false } = {}) {
    const next = form === "complete" && this.completeController && this.completeController.hasEra(this.mode)
      ? "complete"
      : "base";
    this.beltForm = next;
    const isComplete = next === "complete";
    this.baseBeltGroup.visible = !isComplete;
    if (this.rightHipMount) this.rightHipMount.visible = !isComplete;
    if (this.completeController) {
      this.completeController.setActiveEra(this.mode);
      this.completeController.setCompleteActive(isComplete, { snap });
    }
    if (isComplete) {
      this.corePointLight.intensity = 0;
    }
    this.markShadowDirty();
  }

  setKTouchOperating(active) {
    if (this.completeController) {
      this.completeController.setActiveEra(this.mode);
      this.completeController.setOperatingPreview(this.mode, active);
    }
  }

  insertKTouchCard(era = this.mode, opts = {}) {
    if (this.completeController) {
      return this.completeController.insertPanelCard(era, opts);
    }
    return false;
  }

  runKTouchCascade(onComplete) {
    if (this.completeController) {
      this.completeController.runActivationCascade(onComplete);
    } else if (typeof onComplete === "function") {
      onComplete();
    }
  }

  focusHardwareStageCamera() {
    this.viewMode = "overview";
    this.autoSpin = false;
    this.targetLookAt.set(-0.35, 0.02, -1.35);
    this.targetDist = 11.2;
    this.targetYaw = -0.34;
    this.targetPitch = 0.21;
    this.targetZoom = 1.0;
    if (this.callbacks.onViewModeChange) {
      this.callbacks.onViewModeChange("overview");
    }
  }

  /**
   * Smoothly frames the right-hip holstered White Decadriver core in Complete Form
   * so the user can watch the Attack/FAR/FFR card slide into the 12-o'clock slot and click the core to trigger.
   */
  focusHolsteredCoreCamera() {
    this.viewMode = "overview";
    this.autoSpin = false;
    this.hoveredPart = null;
    if (this.completeController) {
      this.completeController.setHoveredTile(null);
      this.completeController.setOperatingPreview(this.mode, false);
    }
    if (this.callbacks.onHoverPart) this.callbacks.onHoverPart(null);
    const corePos = this.completeController
      ? this.completeController.getHolsteredCoreWorldPos(new THREE.Vector3())
      : new THREE.Vector3(-3.654, -0.06, -1.604);
    this.targetLookAt.set(corePos.x + 0.32, corePos.y + 0.14, corePos.z + 0.12);
    this.targetDist = 5.65;
    this.targetYaw = -1.12;
    this.targetPitch = 0.08;
    this.targetZoom = 1.0;
    if (this.callbacks.onViewModeChange) {
      this.callbacks.onViewModeChange("overview");
    }
  }

  insertHolsteredCard(frontUrl, coreColor, backUrl) {
    if (this.completeController && typeof this.completeController.insertHolsteredCard === "function") {
      return this.completeController.insertHolsteredCard(frontUrl, coreColor, backUrl);
    }
    return false;
  }

  triggerHolsteredCard(coreColor) {
    if (this.completeController && typeof this.completeController.triggerHolsteredCard === "function") {
      this.completeController.triggerHolsteredCard(coreColor);
    }
  }

  clearHolsteredCard() {
    if (this.completeController && typeof this.completeController.clearHolsteredCard === "function") {
      this.completeController.clearHolsteredCard();
    }
  }

  getHolsteredCoreScreenPos() {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pos = this.completeController
      ? this.completeController.getHolsteredCoreWorldPos(new THREE.Vector3())
      : new THREE.Vector3(-3.654, -0.06, -1.604);
    pos.project(this.camera);
    return {
      x: rect.left + (pos.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-pos.y * 0.5 + 0.5) * rect.height
    };
  }

  cancelHardwareAnim() {
    if (this.completeController && this.completeController.isHardwareAnimRunning()) {
      this.completeController.cancelHardwareAnim();
      const isComplete = this.beltForm === "complete";
      this.baseBeltGroup.visible = !isComplete;
      if (this.rightHipMount) this.rightHipMount.visible = !isComplete;
    }
  }

  startCompleteHardwareTransform({ skipSweep = false, onPhase, onComplete } = {}) {
    if (!this.completeController || !this.completeController.hasEra(this.mode)) {
      if (typeof onComplete === "function") onComplete();
      return;
    }
    this.baseBeltGroup.visible = true;
    if (this.rightHipMount) this.rightHipMount.visible = true;
    this.completeController.startHardwareTransform({
      era: this.mode,
      skipSweep,
      onPhase: (phase, payload) => {
        if (phase === "phase2_open_detach") {
          this.baseBeltGroup.visible = false;
          if (this.rightHipMount) this.rightHipMount.visible = false;
          this.corePointLight.intensity = 0;
        }
        if (typeof onPhase === "function") onPhase(phase, payload);
      },
      onComplete: () => {
        this.beltForm = "complete";
        this.baseBeltGroup.visible = false;
        if (this.rightHipMount) this.rightHipMount.visible = false;
        this.corePointLight.intensity = 0;
        // Keep current viewMode intact; track target hardware cleanly in ktouch or driver view
        if (this.viewMode === "ktouch") {
          const dockedZ = (this.completeController && this.completeController.classicDockedPos)
            ? this.completeController.classicDockedPos.z + 0.02
            : 0.27;
          this.targetLookAt.set(0, 0.02, dockedZ);
          this.targetDist = 4.85;
          this.targetYaw = 0;
          this.targetPitch = 0.04;
        } else if (this.viewMode === "driver") {
          this._aimCameraAtHolsteredDriver();
        }
        if (typeof onComplete === "function") onComplete();
      }
    });
  }

  startClassicHardwareTransform(opts = {}) {
    return this.startCompleteHardwareTransform(opts);
  }

  startCompleteHardwareExit({ onPhase, onComplete } = {}) {
    if (!this.completeController || !this.completeController.hasEra(this.mode)) {
      this.setBeltForm("base");
      if (typeof onComplete === "function") onComplete();
      return;
    }
    this.baseBeltGroup.visible = false;
    if (this.rightHipMount) this.rightHipMount.visible = false;
    this.completeController.startHardwareExit({
      era: this.mode,
      onPhase,
      onComplete: () => {
        this.beltForm = "base";
        this.baseBeltGroup.visible = true;
        if (this.rightHipMount) this.rightHipMount.visible = true;
        // Keep current viewMode intact; track target hardware cleanly in ktouch or driver view
        if (this.viewMode === "ktouch" && this.completeController && this.completeController.hasEra(this.mode)) {
          this.completeController.setOperatingPreview(this.mode, true);
          this.targetLookAt.set(0, 0.02, 1.50);
          this.targetDist = 4.55;
          this.targetYaw = 0;
          this.targetPitch = 0.03;
        } else if (this.viewMode === "driver") {
          this.targetLookAt.set(0, 0.02, -0.35);
          this.targetDist = this.baseDistance;
          this.targetYaw = 0;
          this.targetPitch = 0.03;
        }
        if (typeof onComplete === "function") onComplete();
      }
    });
  }

  setKTouchStandbyRingActive(era, active) {
    if (this.completeController && typeof this.completeController.setStandbyRingActive === "function") {
      this.completeController.setStandbyRingActive(era, active);
    }
  }

  clearKTouchState(era = null) {
    if (this.completeController && typeof this.completeController.clearEraState === "function") {
      this.completeController.clearEraState(era);
    }
  }

  _aimCameraAtHolsteredDriver() {
    const corePos = this.completeController
      ? this.completeController.getHolsteredCoreWorldPos(new THREE.Vector3())
      : new THREE.Vector3(-3.654, -0.06, -1.604);
    this.targetLookAt.set(corePos.x + 0.08, corePos.y + 0.04, corePos.z + 0.06);
    this.targetDist = 4.55;
    this.targetYaw = -1.22;
    this.targetPitch = 0.05;
    this.targetZoom = 1.0;
  }

  startClassicHardwareExit(opts = {}) {
    return this.startCompleteHardwareExit(opts);
  }

  getKTouchState(era = this.mode) {
    return this.completeController ? this.completeController.getActiveEraState(era) : null;
  }

  startCompleteSummonAnim(riderId, durationMs) {
    if (this.completeController && typeof this.completeController.startSummonAnimation === "function") {
      this.completeController.startSummonAnimation(riderId, durationMs);
    }
  }

  startClassicSummonAnim(riderId, durationMs) {
    return this.startCompleteSummonAnim(riderId, durationMs);
  }

  resetKTouch() {
    this.clearStagedCard();
    this.beltForm = "base";
    this.baseBeltGroup.visible = true;
    if (this.rightHipMount) this.rightHipMount.visible = true;
    if (this.completeController) {
      this.completeController.resetSession();
    }
  }

  setOpenProgress(val, immediate = false) {
    const clamped = Math.max(0, Math.min(1, val));
    const prevTarget = this.targetOpenProgress;
    this.targetOpenProgress = clamped;
    if (immediate) {
      this.beltAnim = null;
      this.openProgress = clamped;
      this._wingImpactOffset = 0;
      this._coreImpactTorque = 0;
      this._syncGLBArticulation();
      return;
    }
    const delta = clamped - this.openProgress;
    if (Math.abs(delta) > 0.025) {
      const isClosing = delta < 0;
      // Avoid restarting an identical in-flight open/close animation
      if (
        !this.beltAnim ||
        this.beltAnim.kind !== (isClosing ? "close" : "open") ||
        Math.abs(this.beltAnim.to - clamped) > 0.01
      ) {
        this.beltAnim = {
          kind: isClosing ? "close" : "open",
          from: this.openProgress,
          to: clamped,
          startTime: performance.now(),
          duration: isClosing ? 155 : 220
        };
      }
    } else if (Math.abs(clamped - prevTarget) < 0.001 && !this.beltAnim) {
      this.openProgress = clamped;
    }
  }

  _setCardOpacity(alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    const isTrans = a < 0.995;
    for (const m of [this.cardFrontMat, this.cardBackMat, this.cardEdgeMat]) {
      if (!m) continue;
      if (m.transparent !== isTrans) {
        m.transparent = isTrans;
        m.needsUpdate = true;
      }
      m.opacity = a;
      m.depthWrite = !isTrans;
    }
  }

  setState(nextState, card) {
    const prevHadCard = this.hasCard;
    this.state = nextState;
    if (card && card.coreColor) {
      this.coreColor.set(card.coreColor);
    } else if (nextState === "idle") {
      this.coreColor.set("#e6005c");
    }

    if (nextState === "idle" || nextState === "transformed") {
      this.setOpenProgress(0);
    } else if (nextState === "opened" || nextState === "card_inserted") {
      this.setOpenProgress(1);
    }

    if (nextState === "idle") {
      this.clearStagedCard();
      this.hasCard = false;
      this.cardAnim = null;
      this.cardEjectAnim = null;
      this._setCardOpacity(1);
      this.masterCardMesh.visible = false;
    } else if (nextState === "opened") {
      if (this.stagedCard && this.stagedCard.target === "base") {
        // Preserve active hovering staged card above the opened belt
        this.hasCard = false;
        this.cardAnim = null;
        return;
      }
      this.hasCard = false;
      this.cardAnim = null;
      if (prevHadCard && this.masterCardMesh) {
        // Auto spring-eject the previous card straight out of the 12-o'clock slot & dissolve smoothly!
        this.cardEjectAnim = { startTime: performance.now(), delayMs: 125, duration: 540 };
        this._setCardOpacity(1);
        this.masterCardMesh.visible = true;
      } else if (!this.cardEjectAnim && this.masterCardMesh) {
        this._setCardOpacity(1);
        this.masterCardMesh.visible = false;
      }
    } else if (card) {
      this.hasCard = true;
      this.cardEjectAnim = null;
      this._setCardOpacity(1);
      this._setMasterCardTexture(card.thumb, card.backThumb);
      this.masterCardMesh.visible = true;
      if (!this.cardAnim) {
        this.masterCardMesh.position.set(0, 0, 0);
        this.masterCardMesh.rotation.set(0, Math.PI, 0);
      }
    }
  }

  // --- Staged 3D Hovering Card Interaction (Appear -> Click Rotate -> Drag Down / Long-Press Direct Insert) ---
  _applyStagedCameraFraming(active) {
    this._stagedCamActive = Boolean(active);
    if (this.viewMode === "driver") {
      if (this.beltForm === "complete") {
        const corePos = this.completeController
          ? this.completeController.getHolsteredCoreWorldPos(new THREE.Vector3())
          : new THREE.Vector3(-3.654, -0.06, -1.604);
        this.targetLookAt.set(
          corePos.x + 0.08,
          corePos.y + (active ? 0.62 : 0.04),
          corePos.z + 0.06
        );
        this.targetDist = active ? 5.95 : 4.55;
        this.targetYaw = -1.22;
        this.targetPitch = 0.05;
      } else {
        this.targetLookAt.set(0, active ? 0.62 : 0.02, -0.35);
        this.targetDist = active ? (this.baseDistance + 1.55) : this.baseDistance;
        this.targetYaw = 0;
        this.targetPitch = 0.03;
      }
    }
  }

  stageCardAboveDriver(card, target = "base") {
    if (!card) return false;
    this.clearStagedCard({ keepCamera: true });
    const now = performance.now();
    if (target === "holster") {
      if (!this.completeController || !this.completeController.stageHolsteredCard(card.thumb, card.coreColor || "#e6005c", card.backThumb)) {
        return false;
      }
    } else {
      if (card.coreColor) this.coreColor.set(card.coreColor);
      this.cardEjectAnim = null;
      this.cardAnim = null;
      this.hasCard = false;
      this._setCardOpacity(1);
      this._setMasterCardTexture(card.thumb, card.backThumb);
      this.masterCardMesh.visible = true;
    }

    this.stagedCard = {
      card,
      target,
      phase: "hover_front", // "hover_front" | "flipping" | "hover_flipped" | "dragging" | "auto_inserting" | "slotting"
      spawnTime: now,
      flipStart: 0,
      autoStart: 0,
      autoFromRotY: 0,
      autoFromY: this._stagedHoverY,
      slotStart: 0,
      slotFromY: this._stagedHoverY,
      returnStart: 0,
      returnFromY: this._stagedHoverY,
      dragPull: 0,
      curY: this._stagedHoverY,
      curRotY: 0,
      holdStart: 0
    };
    this._applyStagedCameraFraming(true);
    return true;
  }

  flipStagedCard() {
    if (!this.stagedCard || this.stagedCard.phase !== "hover_front") return false;
    this.stagedCard.phase = "flipping";
    this.stagedCard.flipStart = performance.now();
    if (this.callbacks.onStagedCardFlip) {
      this.callbacks.onStagedCardFlip(this.stagedCard.card, this.stagedCard.target);
    }
    return true;
  }

  startStagedAutoInsert() {
    if (!this.stagedCard) return false;
    const p = this.stagedCard.phase;
    if (p === "auto_inserting" || p === "slotting") return false;
    this.stagedCard.phase = "auto_inserting";
    this.stagedCard.autoStart = performance.now();
    this.stagedCard.autoFromRotY = this.stagedCard.curRotY || 0;
    this.stagedCard.autoFromY = this.stagedCard.curY || this._stagedHoverY;
    if (this.callbacks.onStagedCardFlip && this.stagedCard.autoFromRotY < Math.PI * 0.5) {
      this.callbacks.onStagedCardFlip(this.stagedCard.card, this.stagedCard.target);
    }
    return true;
  }

  _commitStagedCardSlot() {
    if (!this.stagedCard) return;
    if (this.stagedCard.phase === "slotting") return;
    this.stagedCard.phase = "slotting";
    this.stagedCard.slotStart = performance.now();
    this.stagedCard.slotFromY = this.stagedCard.curY;
  }

  _finishStagedCardSlotted() {
    if (!this.stagedCard) return;
    const { card, target } = this.stagedCard;
    this.stagedCard = null;
    if (target === "holster") {
      if (this.completeController) {
        this.completeController.finalizeStagedHolsteredCard(card.coreColor || "#e6005c");
      }
    } else {
      this.hasCard = true;
      this.cardAnim = null;
      this.masterCardMesh.position.set(0, 0, 0);
      this.masterCardMesh.rotation.set(0, Math.PI, 0);
      this.masterCardMesh.visible = true;
    }
    this._applyStagedCameraFraming(false);
    if (this.callbacks.onStagedCardSlotted) {
      this.callbacks.onStagedCardSlotted(card, target);
    }
  }

  stageAndAutoInsertCard(card, target = "base") {
    const ok = this.stageCardAboveDriver(card, target);
    if (!ok) return false;
    // Immediately begin smooth rotate 180° + drop into slot (triggered by long-pressing card during selection!)
    this.stagedCard.phase = "auto_inserting";
    this.stagedCard.autoStart = performance.now();
    this.stagedCard.autoFromRotY = 0;
    this.stagedCard.autoFromY = this._stagedHoverY + 0.12;
    if (this.callbacks.onStagedCardFlip) {
      this.callbacks.onStagedCardFlip(this.stagedCard.card, this.stagedCard.target, { auto: true });
    }
    return true;
  }

  clearStagedCard({ keepCamera = false } = {}) {
    if (!this.stagedCard) return;
    const wasTarget = this.stagedCard.target;
    this.stagedCard = null;
    if (wasTarget === "holster") {
      if (this.completeController) {
        this.completeController.clearHolsteredCard();
      }
    } else if (!this.hasCard && this.masterCardMesh) {
      this.masterCardMesh.visible = false;
    }
    if (!keepCamera && this._stagedCamActive) {
      this._applyStagedCameraFraming(false);
    }
  }

  hasStagedCard() {
    return Boolean(this.stagedCard);
  }

  getRideBookerScreenPos() {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pos = new THREE.Vector3();
    if (this.rideBookerAnchor) {
      this.rideBookerAnchor.getWorldPosition(pos);
    } else {
      pos.set(3.32, -0.08, -1.72);
    }
    pos.project(this.camera);
    return {
      x: rect.left + (pos.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-pos.y * 0.5 + 0.5) * rect.height,
      visible: pos.z < 1
    };
  }

  _getCardTexture(url) {
    if (this.cardTexCache.has(url)) {
      const existing = this.cardTexCache.get(url);
      this.cardTexCache.delete(url);
      this.cardTexCache.set(url, existing);
      return existing;
    }
    const tex = new THREE.TextureLoader().load(url, () => {
      tex.needsUpdate = true;
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.cardTexCache.set(url, tex);
    const MAX_CARD_TEX = 16;
    if (this.cardTexCache.size > MAX_CARD_TEX) {
      const activeFront = this.cardFrontMat ? this.cardFrontMat.map : null;
      const activeBack = this.cardBackMat ? this.cardBackMat.map : null;
      for (const [k, t] of this.cardTexCache.entries()) {
        if (this.cardTexCache.size <= MAX_CARD_TEX) break;
        if (k === url || t === activeFront || t === activeBack) continue;
        this.cardTexCache.delete(k);
        if (t && typeof t.dispose === "function") t.dispose();
      }
    }
    return tex;
  }

  triggerCardInsert(cardThumbUrl, coreColor, cardBackUrl) {
    if (coreColor) this.coreColor.set(coreColor);
    this.cardEjectAnim = null;
    this._setCardOpacity(1);
    this._setMasterCardTexture(cardThumbUrl, cardBackUrl);
    this.hasCard = true;
    this.masterCardMesh.visible = true;
    this.cardAnim = { startTime: performance.now(), duration: 680 };
  }

  triggerCameraOpen(_on) {
    // Preserve user's current mouse-wheel zoom while opening/closing grips
  }

  triggerCameraSlam() {
    // Preserve user's current mouse-wheel zoom while applying crisp mechanical impact & subtle XY shock
    this.recoilZ = 0;
    if (!this.beltAnim || this.beltAnim.kind !== "close") {
      this._triggerMechanicalImpact();
    }
  }

  triggerCameraClimax() {
    this.recoilZ = 0;
    this.recoilShake = 0.075;
  }

  triggerOrbChase() {
    this.orbChaseStart = performance.now();
  }

  // --- 3D Spatial Holographic VFX Passthrough Hooks (zero impact on GLB rigs/camera/state machine) ---
  setVFXQuality(level) {
    if (this.vfx3D) this.vfx3D.setQuality(level);
  }

  prewarmCustomDeck(cards) {
    if (this.vfx3D && this.vfx3D.prewarmCustomDeck) {
      this.vfx3D.prewarmCustomDeck(cards);
    }
  }

  triggerVFXCardInsert(card, target = "base", prevCard = null) {
    if (this.vfx3D) this.vfx3D.triggerCardInsert(card, target, prevCard);
  }

  triggerVFXBuildup(card, durationSec = 1.6, target = "base", prevCard = null) {
    if (this.vfx3D) this.vfx3D.triggerBuildup(card, durationSec, target, prevCard);
  }

  triggerVFXClimax(card, target = "base", prevCard = null) {
    if (this.vfx3D) this.vfx3D.triggerClimax(card, target, prevCard);
  }

  getVFXCinemaMeta(card) {
    return (this.vfx3D && this.vfx3D.getCinemaMetaForCard) ? this.vfx3D.getCinemaMetaForCard(card) : null;
  }

  triggerVFXKTouchInsert() {
    if (this.vfx3D) this.vfx3D.triggerKTouchInsert();
  }

  triggerVFXKTouchTileTap(row, col, colorHex, riderId = null, era = this.mode) {
    if (this.vfx3D) this.vfx3D.triggerKTouchTileTap(row, col, colorHex, riderId, era);
  }

  setVFXKTouchStandbyBeacon(active, era = this.mode) {
    if (this.vfx3D) this.vfx3D.setKTouchStandbyBeacon(active, era);
  }

  triggerVFXCompletePhase(phase, era = this.mode) {
    if (this.vfx3D) this.vfx3D.triggerCompletePhase(phase, era);
  }

  triggerVFXFinalFormSummon(payload = {}, era = this.mode) {
    if (this.vfx3D) this.vfx3D.triggerFinalFormSummon(payload, era);
  }

  clearVFX3D(target = null) {
    if (!this.vfx3D) return;
    if (target) this.vfx3D.clearDriver(target);
    else this.vfx3D.clearAll();
  }

  setViewMode(mode) {
    const next = (mode === "driver" || mode === "ktouch") ? mode : "overview";
    this.viewMode = next;
    this.autoSpin = false;
    this.hoveredPart = null;
    this.hoveredWing = null;
    if (this.completeController) {
      this.completeController.setHighlight(false);
      this.completeController.setHoveredTile(null);
      if (next === "ktouch" && this.completeController.hasEra(this.mode)) {
        this.completeController.setOperatingPreview(this.mode, this.beltForm !== "complete");
      } else {
        this.completeController.setOperatingPreview(this.mode, false);
      }
    }
    if (this.callbacks.onHoverPart) this.callbacks.onHoverPart(null);

    if (next === "overview") {
      this.targetLookAt.set(0, 0.02, -1.65);
      this.targetDist = 11.4;
      this.targetYaw = 0;
      this.targetPitch = 0.22;
      this.targetZoom = 1.0;
    } else if (next === "driver") {
      if (this.beltForm === "complete") {
        // In Complete Form, "驱动器大图" locks squarely onto the right-hip regular Decadriver core!
        this._aimCameraAtHolsteredDriver();
      } else {
        this.targetLookAt.set(0, 0.02, -0.35);
        this.targetDist = this.baseDistance;
        this.targetYaw = 0;
        this.targetPitch = 0.03;
        this.targetZoom = 1.0;
      }
    } else {
      if (this.beltForm === "complete") {
        const dockedZ = (this.completeController && this.completeController.classicDockedPos)
          ? this.completeController.classicDockedPos.z + 0.02
          : 0.27;
        this.targetLookAt.set(0, 0.02, dockedZ);
        this.targetDist = 4.85;
        this.targetYaw = 0;
        this.targetPitch = 0.04;
      } else {
        this.targetLookAt.set(0, 0.02, 1.50);
        this.targetDist = 4.55;
        this.targetYaw = 0;
        this.targetPitch = 0.03;
      }
      this.targetZoom = 1.0;
    }

    if (this.stagedCard && next === "driver") {
      this._applyStagedCameraFraming(true);
    }

    if (this.callbacks.onViewModeChange) {
      this.callbacks.onViewModeChange(this.viewMode);
    }
  }

  setCameraPreset(preset) {
    this.autoSpin = false;
    const basePitch = this.viewMode === "overview" ? 0.22 : 0.03;
    if (preset === "front") {
      if (this.viewMode === "driver" && this.beltForm === "complete") {
        this.targetYaw = -1.22;
        this.targetPitch = 0.05;
      } else {
        this.targetYaw = 0;
        this.targetPitch = basePitch;
      }
      this.targetZoom = 1.0;
    } else if (preset === "hero45") {
      this.targetYaw = 0.64;
      this.targetPitch = 0.24;
      this.targetZoom = 1.02;
    } else if (preset === "side90") {
      this.targetYaw = 1.48;
      this.targetPitch = 0.14;
      this.targetZoom = 1.0;
    } else if (preset === "rear180") {
      this.targetYaw = Math.PI;
      this.targetPitch = 0.18;
      this.targetZoom = 0.96;
    } else if (preset === "topSlot") {
      this.targetYaw = 0.12;
      this.targetPitch = 0.78;
      this.targetZoom = 1.08;
    }
  }

  setAutoSpin(on) {
    this.autoSpin = !!on;
  }

  getCenterScreenPos() {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const center = new THREE.Vector3(0, 0, 0.2);
    center.project(this.camera);
    return {
      x: rect.left + (center.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-center.y * 0.5 + 0.5) * rect.height
    };
  }

  setTargetFps(fps) {
    this._targetFps = Number(fps) >= 60 ? 60 : 30;
    this._emaFrameMs = this._targetFps >= 60 ? 16.6 : 33.3;
  }

  getTargetFps() {
    return this._targetFps;
  }

  setPaused(paused) {
    const next = Boolean(paused);
    if (this._paused === next) return;
    this._paused = next;
    if (next) {
      if (this._rafId) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    } else if (!this._contextLost && !this._rafId) {
      this.lastTick = performance.now();
      this._startLoop();
    }
  }

  _startLoop() {
    if (this._paused || this._contextLost) return;
    const animate = (now) => {
      if (this._paused || this._contextLost) {
        this._rafId = null;
        return;
      }
      this._rafId = requestAnimationFrame(animate);
      if (window.__dcdPerf) window.__dcdPerf.tickRaf();

      // Idle render throttling: when belt, camera, K-Touch & VFX are completely still for >2.5s,
      // step down to ~15 FPS to save battery & thermals (wakes in 0ms on any interaction!)
      const vfxAnyActive = Boolean(this.vfx3D && this.vfx3D.isActive && this.vfx3D.isActive());
      const ktAnimActive = Boolean(this.completeController && this.completeController.isHardwareAnimRunning && this.completeController.isHardwareAnimRunning());
      const camMoving =
        this.autoSpin ||
        Math.abs(this.targetYaw - this.curYaw) > 0.001 ||
        Math.abs(this.targetPitch - this.curPitch) > 0.001 ||
        Math.abs(this.targetZoom - this.curZoom) > 0.001 ||
        Math.abs(this.targetDist - this.curDist) > 0.002 ||
        this.curLookAt.distanceToSquared(this.targetLookAt) > 0.00001 ||
        Math.abs(this.recoilZ) > 0.001 ||
        Math.abs(this.recoilShake) > 0.001;
      const mechMoving = Boolean(
        this.beltAnim ||
        this.slamImpactStart > 0 ||
        this.stagedCard ||
        this.cardAnim ||
        this.cardEjectAnim ||
        this.orbChaseStart > 0 ||
        Math.abs(this.targetOpenProgress - this.openProgress) > 0.001
      );
      const isSceneActive = vfxAnyActive || ktAnimActive || camMoving || mechMoving;
      if (isSceneActive) {
        this._lastActivityAt = now;
      } else if (now - this._lastActivityAt > 2500 && (now - this._lastRenderNow) < 62) {
        return;
      }

      // Manual 30 / 60 FPS frame pacing limiter (toggled directly by top-right FPS button!)
      const is30Mode = this._targetFps <= 30;
      const minStepMs = is30Mode ? 28.5 : (this._isMobile ? 14.2 : 0);
      if (minStepMs > 0 && (now - this._lastRenderNow) < minStepMs) {
        return;
      }

      const rawFrameMs = Math.max(4, Math.min(120, now - this._lastRenderNow));
      const realGapMs = now - this._lastRenderNow;
      this._lastRenderNow = now;
      const _perfT0 = performance.now();

      // Adaptive dynamic DPR: smoothly step down resolution only when genuinely below target FPS
      // (30fps mode -> <24fps / >42ms; 60fps mode -> <40fps / >25ms; mobile floor locked >= 1.65)
      if (isSceneActive) {
        this._emaFrameMs = this._emaFrameMs * 0.90 + rawFrameMs * 0.10;
        const adjustInterval = is30Mode ? 600 : 700;
        const downThreshold = is30Mode ? 42 : 25;
        const upThreshold = is30Mode ? 35 : 15.5;
        if (now - this._lastDprAdjustAt > adjustInterval) {
          let nextDpr = this._curDpr;
          if (vfxAnyActive && this._emaFrameMs > downThreshold && this._curDpr > this._minAdaptiveDpr + 0.04) {
            nextDpr = Math.max(this._minAdaptiveDpr, Math.round((this._curDpr - 0.15) * 100) / 100);
          } else if ((!vfxAnyActive || this._emaFrameMs < upThreshold) && this._curDpr < this._baseDpr - 0.04) {
            nextDpr = Math.min(this._baseDpr, Math.round((this._curDpr + 0.15) * 100) / 100);
          }
          if (Math.abs(nextDpr - this._curDpr) > 0.04) {
            this._curDpr = nextDpr;
            this._lastDprAdjustAt = now;
            this.renderer.setPixelRatio(this._curDpr);
            if (window.__dcdDiag) {
              window.__dcdDiag.setMeta("dpr", this._curDpr.toFixed(2));
            }
          }
        }
      } else if (this._curDpr < this._baseDpr - 0.05 && now - this._lastDprAdjustAt > 900) {
        this._curDpr = this._baseDpr;
        this._lastDprAdjustAt = now;
        this.renderer.setPixelRatio(this._curDpr);
        if (window.__dcdDiag) {
          window.__dcdDiag.setMeta("dpr", this._curDpr.toFixed(2));
        }
      }

      const dt = Math.min(0.06, (now - this.lastTick) * 0.001);
      this.lastTick = now;
      const tSec = now * 0.001;
      const dtScale60 = Math.max(0.25, Math.min(3.0, dt * 60));

      // Crisp mechanical kinematics: spring-loaded pull-open & accelerating power-slam close!
      if (this.beltAnim) {
        const anim = this.beltAnim;
        const t = Math.min(1, (now - anim.startTime) / anim.duration);
        if (anim.kind === "close") {
          // Phase A (0..12%): tiny grip-catch wind-up (+0.016) -> Phase B (12..100%): accelerating power-slam (k^2.8)!
          if (t < 0.12) {
            const k = t / 0.12;
            this.openProgress = anim.from + 0.018 * Math.sin(k * Math.PI);
          } else {
            const k = (t - 0.12) / 0.88;
            const slamEase = Math.pow(k, 2.8);
            this.openProgress = anim.from + (anim.to - anim.from) * slamEase;
          }
          if (t >= 1) {
            this.openProgress = anim.to;
            this.beltAnim = null;
            if (anim.to <= 0.02) {
              this._triggerMechanicalImpact();
            }
          }
        } else {
          // Crisp spring-loaded pull-out with slight metallic stop overshoot (+0.032) then lock
          const c1 = 1.35;
          const c3 = c1 + 1;
          const backEase = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
          this.openProgress = anim.from + (anim.to - anim.from) * backEase;
          if (t >= 1) {
            this.openProgress = anim.to;
            this.beltAnim = null;
          }
        }
      } else {
        const openAlpha = 1 - Math.pow(1 - 0.28, dtScale60);
        this.openProgress += (this.targetOpenProgress - this.openProgress) * openAlpha;
        if (Math.abs(this.targetOpenProgress - this.openProgress) < 0.001) {
          this.openProgress = this.targetOpenProgress;
        }
      }

      // Hard-stop metallic collision rebound, gear-torque snap & chassis kinetic thud (ZERO model scaling!)
      let chassisKickZ = 0;
      let chassisPitch = 0;
      if (this.slamImpactStart > 0) {
        const tImp = (now - this.slamImpactStart) * 0.001;
        if (tImp < 0.24) {
          // Wings compress slightly into the stop then bounce crisp back to 0 (damped metallic clack)
          this._wingImpactOffset = -0.024 * Math.exp(-tImp * 22.0) * Math.sin(tImp * 44.0);
          // Center core overshoots 0° by ~4.8° from rotational inertia, then snaps locked dead-vertical
          this._coreImpactTorque = -0.085 * Math.exp(-tImp * 18.0) * Math.sin(tImp * 38.0);
          // Subtle backward kinetic thud on belt body (real physical weight without changing camera zoom!)
          chassisKickZ = -0.068 * Math.exp(-tImp * 20.0) * Math.sin(Math.min(1, tImp / 0.045) * Math.PI * 0.5);
          chassisPitch = 0.036 * Math.exp(-tImp * 22.0) * Math.sin(tImp * 32.0);
          this._slamFlash = Math.exp(-tImp * 13.0);
        } else {
          this.slamImpactStart = -1;
          this._wingImpactOffset = 0;
          this._coreImpactTorque = 0;
          this._slamFlash = 0;
        }
      }
      if (this.baseBeltGroup) {
        this.baseBeltGroup.position.z = chassisKickZ;
        this.baseBeltGroup.rotation.x = chassisPitch;
      }

      this._syncGLBArticulation();

      if (this.stagedCard) {
        const sc = this.stagedCard;
        const hoverY = this._stagedHoverY;
        const bob = Math.sin(tSec * 3.2) * 0.045;
        let x = 0;
        let y = hoverY + bob;
        let z = 0.08;
        let rotX = 0;
        let rotY = 0;
        let rotZ = 0;

        const spawnT = Math.min(1, (now - sc.spawnTime) / 240);
        const spawnEase = 1 - Math.pow(1 - spawnT, 3);

        if (sc.phase === "hover_front") {
          x = 0.22 * (1 - spawnEase);
          y = (hoverY + 0.55 * (1 - spawnEase)) + bob;
          z = 0.08 + 0.14 * (1 - spawnEase);
          rotY = 0;
          rotX = 0;
          sc.curY = y;
          sc.curRotY = 0;
        } else if (sc.phase === "flipping") {
          const p = Math.min(1, (now - sc.flipStart) / 320);
          const e = 1 - Math.pow(1 - p, 3);
          y = hoverY + Math.sin(p * Math.PI) * 0.16;
          z = 0.08 * (1 - e) + 0.02 * e;
          rotY = Math.PI * e;
          rotZ = Math.sin(p * Math.PI) * -0.08;
          sc.curY = y;
          sc.curRotY = rotY;
          if (p >= 1) {
            sc.phase = "hover_flipped";
            sc.curY = hoverY;
            sc.curRotY = Math.PI;
          }
        } else if (sc.phase === "hover_flipped") {
          let baseY = hoverY;
          if (sc.returnStart > 0) {
            const rp = Math.min(1, (now - sc.returnStart) / 220);
            const re = 1 - Math.pow(1 - rp, 3);
            baseY = sc.returnFromY + (hoverY - sc.returnFromY) * re;
            if (rp >= 1) sc.returnStart = 0;
          }
          y = baseY + bob * 0.7;
          z = 0.02;
          rotY = Math.PI;
          sc.curY = y;
          sc.curRotY = Math.PI;
        } else if (sc.phase === "dragging") {
          y = hoverY * (1 - sc.dragPull);
          z = 0.02 * (1 - sc.dragPull);
          rotY = Math.PI;
          sc.curY = y;
          sc.curRotY = Math.PI;
        } else if (sc.phase === "slotting") {
          const p = Math.min(1, (now - sc.slotStart) / 200);
          const e = 1 - Math.pow(1 - p, 2.4);
          y = sc.slotFromY * (1 - e);
          z = 0;
          rotY = Math.PI;
          sc.curY = y;
          sc.curRotY = Math.PI;
          if (p >= 1) {
            this._finishStagedCardSlotted();
          }
        } else if (sc.phase === "auto_inserting") {
          const totalDur = sc.autoFromRotY < Math.PI * 0.7 ? 560 : 300;
          const p = Math.min(1, (now - sc.autoStart) / totalDur);
          if (sc.autoFromRotY < Math.PI * 0.7) {
            if (p < 0.45) {
              const k = p / 0.45;
              const e = 1 - Math.pow(1 - k, 3);
              y = sc.autoFromY + Math.sin(k * Math.PI) * 0.14;
              z = 0.08 * (1 - e);
              rotY = sc.autoFromRotY + (Math.PI - sc.autoFromRotY) * e;
              rotZ = Math.sin(k * Math.PI) * -0.07;
            } else {
              const k = (p - 0.45) / 0.55;
              const e = 1 - Math.pow(1 - k, 2.5);
              y = sc.autoFromY * (1 - e);
              z = 0;
              rotY = Math.PI;
            }
          } else {
            const e = 1 - Math.pow(1 - p, 2.5);
            y = sc.autoFromY * (1 - e);
            z = 0;
            rotY = Math.PI;
          }
          sc.curY = y;
          sc.curRotY = rotY;
          if (p >= 1) {
            this._finishStagedCardSlotted();
          }
        }

        if (this.stagedCard) {
          if (sc.target === "holster" && this.completeController) {
            this.completeController.setHolsteredStagedPose({ x, y, z, rotX, rotY, rotZ });
          } else if (this.masterCardMesh) {
            this.masterCardMesh.position.set(x, y, z);
            this.masterCardMesh.rotation.set(rotX, rotY, rotZ);
            this._setCardOpacity(1);
            this.masterCardMesh.visible = true;
          }
        }
      } else if (this.hasCard) {
        if (this.cardAnim) {
          const p = Math.min(1, (now - this.cardAnim.startTime) / this.cardAnim.duration);
          if (p < 0.36) {
            const k = p / 0.36;
            const e = 1 - Math.pow(1 - k, 3);
            this.masterCardMesh.position.set(0.32 * (1 - e), 2.38 - (2.38 - 1.84) * e, 0.22 * (1 - e));
            this.masterCardMesh.rotation.set(-0.18 * (1 - e), 0.18 + (Math.PI - 0.18) * e, -0.08 * (1 - e));
          } else {
            const k = (p - 0.36) / 0.64;
            const e = 1 - Math.pow(1 - k, 2.6);
            this.masterCardMesh.position.set(0, 1.84 * (1 - e), 0);
            this.masterCardMesh.rotation.set(0, Math.PI, 0);
          }
          if (p >= 1) {
            this.cardAnim = null;
            this.masterCardMesh.position.set(0, 0, 0);
            this.masterCardMesh.rotation.set(0, Math.PI, 0);
          }
        } else {
          this.masterCardMesh.position.set(0, 0, 0);
          this.masterCardMesh.rotation.set(0, Math.PI, 0);
        }
        this._setCardOpacity(1);
        this.masterCardMesh.visible = true;
      } else if (this.cardEjectAnim && this.masterCardMesh) {
        const elapsed = now - this.cardEjectAnim.startTime;
        if (elapsed < this.cardEjectAnim.delayMs) {
          // Stay seated inside slot while center buckle finishes rotating upright to 90°
          this.masterCardMesh.position.set(0, 0, 0);
          this.masterCardMesh.rotation.set(0, Math.PI, 0);
          this._setCardOpacity(1);
          this.masterCardMesh.visible = true;
        } else {
          const p = Math.min(1, (elapsed - this.cardEjectAnim.delayMs) / this.cardEjectAnim.duration);
          if (p < 0.42) {
            // Crisp spring-eject straight up out of the 12-o'clock card slot!
            const k = p / 0.42;
            const e = 1 - Math.pow(1 - k, 2.6);
            this.masterCardMesh.position.set(0, 2.10 * e, 0.04 * e);
            this.masterCardMesh.rotation.set(-0.08 * e, Math.PI, -0.04 * e);
            this._setCardOpacity(1);
          } else {
            // Rise gently, turn slightly & smoothly dissolve away
            const k = (p - 0.42) / 0.58;
            const e = 1 - Math.pow(1 - k, 2.0);
            const alpha = 0.5 * (1 + Math.cos(Math.PI * k));
            this.masterCardMesh.position.set(0.28 * e, 2.10 + 0.95 * e, 0.04 + 0.18 * e);
            this.masterCardMesh.rotation.set(-0.08 - 0.14 * e, Math.PI + 0.52 * e, -0.04 - 0.10 * e);
            this._setCardOpacity(alpha);
          }
          if (p >= 1) {
            this.cardEjectAnim = null;
            this._setCardOpacity(1);
            this.masterCardMesh.position.set(0, 0, 0);
            this.masterCardMesh.rotation.set(0, Math.PI, 0);
            this.masterCardMesh.visible = false;
          } else {
            this.masterCardMesh.visible = true;
          }
        }
      } else if (this.masterCardMesh) {
        this.masterCardMesh.visible = false;
      }

      const isTransformed = this.state === "transformed";
      const isOpen = this.state === "opened" || this.state === "card_inserted";
      const pulse = 0.72 + 0.28 * Math.sin(tSec * 5.2);

      const lensMesh = this.glbParts["Circle010_Material004_0"];
      const ledMesh = this.glbParts["Circle010_Material006_0"];

      if (this.cardFrontMat) {
        this.cardFrontMat.emissiveIntensity = isTransformed ? (0.42 * pulse) : 0.20;
      }
      if (this.cardBackMat) {
        this.cardBackMat.emissiveIntensity = isTransformed ? (0.46 * pulse) : 0.24;
      }
      if (lensMesh) {
        lensMesh.material.opacity = this.hasCard ? (isTransformed ? 0.28 : 0.34) : 0.48;
      }

      if (isTransformed) {
        this.reticleMat.opacity = 0.30;
        if (lensMesh) {
          lensMesh.material.emissive.copy(this.coreColor);
          lensMesh.material.emissiveIntensity = 0.40 * pulse + this._slamFlash * 1.15;
        }
        this.corePointLight.color.copy(this.coreColor);
        this.corePointLight.intensity = this.beltForm === "complete" ? 0 : (2.2 * pulse + this._slamFlash * 3.0);
        if (ledMesh) ledMesh.material.emissiveIntensity = 1.65 + this._slamFlash * 1.4;
      } else if (isOpen) {
        this.reticleMat.opacity = 0.92;
        if (lensMesh) {
          lensMesh.material.emissive.setHex(0x991126);
          lensMesh.material.emissiveIntensity = 0.28 * pulse;
        }
        this.corePointLight.color.setHex(0xff2244);
        this.corePointLight.intensity = this.beltForm === "complete" ? 0 : 0.9 * pulse;
        if (ledMesh) ledMesh.material.emissiveIntensity = 1.35;
      } else {
        this.reticleMat.opacity = 0.62;
        if (lensMesh) lensMesh.material.emissiveIntensity = 0.04 + this._slamFlash * 0.65;
        this.corePointLight.intensity = this.beltForm === "complete" ? 0 : this._slamFlash * 1.8;
        if (ledMesh) ledMesh.material.emissiveIntensity = 0.22 + this._slamFlash * 1.2;
      }

      // 6 Jewel Side Orb Domes Glow / Chase + Instant Slam-Impact Flare
      const chaseElapsed = this.orbChaseStart > 0 ? (now - this.orbChaseStart) * 0.001 : -1;
      for (const item of this.sideOrbItems) {
        let eInt = this.mode === "neo" ? 0.10 : 0.08;
        if (chaseElapsed >= 0 && chaseElapsed < 1.0) {
          const peakT = item.index * 0.14 + 0.16;
          const dist = Math.abs(chaseElapsed - peakT);
          eInt = 0.25 + 2.4 * Math.exp(-(dist * dist) / 0.015);
        } else if (isOpen || isTransformed) {
          eInt = 0.65 + 0.45 * Math.sin(tSec * 4.5 - item.index * 0.7);
        } else if (this.hoveredWing) {
          eInt = 0.24;
        }
        item.domeMat.emissiveIntensity = eInt + this._slamFlash * 1.65;
      }
      if (chaseElapsed > 1.0) this.orbChaseStart = -1;

      // Full continuous 360° turntable rotation & 3-view smooth camera / K-Touch interpolation
      if (this.autoSpin) {
        this.targetYaw += dt * 0.65;
        this.targetPitch = 0.18 + Math.sin(tSec * 0.5) * 0.08;
      }
      const camAlpha = 1 - Math.pow(1 - 0.12, dtScale60);
      this.curYaw += (this.targetYaw - this.curYaw) * camAlpha;
      this.curPitch += (this.targetPitch - this.curPitch) * camAlpha;
      this.curZoom += (this.targetZoom - this.curZoom) * camAlpha;
      this.curDist += (this.targetDist - this.curDist) * camAlpha;
      this.curLookAt.lerp(this.targetLookAt, camAlpha);
      this.recoilZ *= Math.pow(0.80, dtScale60);
      this.recoilShake *= Math.pow(0.74, dtScale60);

      if (this.completeController && typeof this.completeController.update === "function") {
        this.completeController.update(tSec);
      }

      const _perfT1 = performance.now();
      if (this.vfx3D && typeof this.vfx3D.update === "function") {
        this.vfx3D.update(dt, tSec);
      }
      const _perfT2 = performance.now();

      // Update directional shadow map ONLY on frames when physical shadow-casting belt/card parts move
      if (this.renderer.shadowMap.enabled && !this.renderer.shadowMap.autoUpdate) {
        const ktMoving = Boolean(this.completeController && this.completeController.isAnimatingShadowParts && this.completeController.isAnimatingShadowParts());
        const baseMoving = Boolean(
          this.beltAnim ||
          this.slamImpactStart > 0 ||
          this.stagedCard ||
          this.cardAnim ||
          this.cardEjectAnim ||
          Math.abs(this.targetOpenProgress - this.openProgress) > 0.001
        );
        if (baseMoving) {
          this.renderer.shadowMap.needsUpdate = true;
        } else if (ktMoving) {
          // Throttle 55-mesh Complete GLB shadow updates to every 3rd frame during K-Touch morph (-67% shadow cost)
          this._ktShadowSkip = ((this._ktShadowSkip || 0) + 1) % 3;
          if (this._ktShadowSkip === 0) {
            this.renderer.shadowMap.needsUpdate = true;
          }
        }
      }

      const dist = (this.curDist / this.curZoom) - this.recoilZ;
      const sx = (Math.random() - 0.5) * this.recoilShake;
      const sy = (Math.random() - 0.5) * this.recoilShake;

      this.camera.position.set(
        this.curLookAt.x + Math.sin(this.curYaw) * Math.cos(this.curPitch) * dist + sx,
        this.curLookAt.y + Math.sin(this.curPitch) * dist + sy,
        this.curLookAt.z + Math.cos(this.curYaw) * Math.cos(this.curPitch) * dist
      );
      this.camera.lookAt(this.curLookAt);

      // Phase-lock 2D atmosphere VFX canvas to our exact rendered mobile frame (halves WebView compositing!)
      if (this._isMobile && window.__decadeVfx && typeof window.__decadeVfx.renderSynced === "function") {
        window.__decadeVfx.renderSynced(now);
      }

      const _perf = window.__dcdPerf;
      if (_perf) {
        _perf._frameUploadMs = 0;
        _perf._frameUploadCnt = 0;
        _perf._frameShaderMs = 0;
      }
      const _perfT3 = performance.now();
      this.renderer.render(this.scene, this.camera);
      const _perfT4 = performance.now();
      this._renderedFrames++;

      if (_perf) {
        const upMs = _perf._frameUploadMs;
        const upCnt = _perf._frameUploadCnt;
        const shdMs = _perf._frameShaderMs;
        const renderTotalMs = _perfT4 - _perfT3;
        const glOnlyMs = Math.max(0, renderTotalMs - upMs - shdMs);
        const jsMs = (_perfT1 - _perfT0) + (_perfT3 - _perfT2);
        const v3dMs = _perfT2 - _perfT1;
        let phaseTag = "";
        if (this.vfx3D && this.vfx3D._sharedCinemaRig && this.vfx3D._sharedCinemaRig.active && this.vfx3D._sharedCinemaRig.profile) {
          phaseTag = this.vfx3D._sharedCinemaRig.profile.kind + ":" + this.vfx3D._sharedCinemaRig.phase;
        }
        _perf.recordFrame(jsMs, v3dMs, upMs, upCnt, shdMs, glOnlyMs, realGapMs, phaseTag);
      }
    };
    this._rafId = requestAnimationFrame(animate);
  }
}

window.Decadriver3D = Decadriver3D;
window.dispatchEvent(new CustomEvent("decadriver3d-ready"));
