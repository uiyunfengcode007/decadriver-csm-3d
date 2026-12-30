// Real CSM Decadriver Audio Engine: hardware-clock-synced insert -> prefix -> seamless standby loop & close-slam transform

const OPEN_SFX = { start: 3.53, end: 5.24 };
const INSERT_SFX = { start: 215.90, end: 216.92 };
const CLOSE_SFX = { start: 220.62, end: 221.48 };

const GLOBAL_SFX = {
  open:    "assets/sfx/open.m4a",
  insert:  "assets/sfx/insert.m4a",
  close:   "assets/sfx/close.m4a",
  standby: "assets/sfx/standby_loop.wav"
};

const PREFIX_SFX = {
  kamen:  { url: "assets/sfx/prefix_kamen.m4a",  label: "KAMEN RIDE" },
  form:   { url: "assets/sfx/prefix_form.m4a",   label: "FORM RIDE" },
  attack: { url: "assets/sfx/prefix_attack.m4a", label: "ATTACK RIDE" },
  ffr:    { url: "assets/sfx/prefix_ffr.m4a",    label: "FINAL FORM RIDE" },
  far:    { url: "assets/sfx/prefix_far.m4a",    label: "FINAL ATTACK RIDE" },
  fkaf:   { url: "assets/sfx/prefix_fkaf.m4a",   label: "FINAL KAMEN ATTACK FORM RIDE" }
};

const AUDIO_CUES = [
  { id: 0,  label: "台词：路过的假面骑士", start: 0.24, end: 1.72, openAt: 0, insertAt: 0, closeAt: 0, climaxAt: 0.5 },
  { id: 1,  label: "台词：给我记好了", start: 2.62, end: 3.18, openAt: 0, insertAt: 0, closeAt: 0, climaxAt: 0.2 },
  { id: 2,  label: "帝骑 DECADE 电影变身全段", start: 3.53, end: 17.68, openAt: 0.0, insertAt: 2.57, closeAt: 8.72, climaxAt: 10.47 },
  { id: 3,  label: "帝骑 Final Attack Ride (Dimension Kick)", start: 17.92, end: 24.92, openAt: 0.0, insertAt: 0.84, closeAt: 3.42, climaxAt: 5.58 },
  { id: 4,  label: "Attack Ride · Blast", start: 26.24, end: 31.32, openAt: 0.0, insertAt: 0.0, closeAt: 1.90, climaxAt: 3.68 },
  { id: 5,  label: "Attack Ride · Slash", start: 31.92, end: 37.04, openAt: 0.0, insertAt: 0.0, closeAt: 1.90, climaxAt: 3.56 },
  { id: 6,  label: "Attack Ride · Invisible", start: 37.64, end: 42.90, openAt: 0.0, insertAt: 0.0, closeAt: 1.90, climaxAt: 3.60 },
  { id: 7,  label: "Attack Ride · Illusion", start: 42.94, end: 48.34, openAt: 0.0, insertAt: 0.0, closeAt: 1.91, climaxAt: 3.65 },
  { id: 8,  label: "Final Form Ride · Decade", start: 48.48, end: 54.40, openAt: 0.0, insertAt: 0.0, closeAt: 2.41, climaxAt: 4.60 },
  { id: 9,  label: "白帝 · 假面驾驭 空我 Kuuga", start: 54.80, end: 62.00, openAt: 0.0, insertAt: 0.0, closeAt: 3.06, climaxAt: 4.56 },
  { id: 10, label: "白帝 · 假面驾驭 亚极陀 Agito", start: 63.56, end: 70.66, openAt: 0.0, insertAt: 0.0, closeAt: 3.16, climaxAt: 4.66 },
  { id: 11, label: "白帝 · 假面驾驭 龙骑 Ryuki", start: 72.22, end: 78.24, openAt: 0.0, insertAt: 0.0, closeAt: 3.18, climaxAt: 4.68 },
  { id: 12, label: "白帝 · 假面驾驭 555 Faiz", start: 79.50, end: 86.78, openAt: 0.0, insertAt: 0.0, closeAt: 3.75, climaxAt: 5.25 },
  { id: 13, label: "白帝 · 假面驾驭 剑 Blade", start: 88.36, end: 94.44, openAt: 0.0, insertAt: 0.0, closeAt: 3.30, climaxAt: 4.80 },
  { id: 14, label: "白帝 · 假面驾驭 响鬼 Hibiki", start: 96.02, end: 102.78, openAt: 0.0, insertAt: 0.0, closeAt: 3.26, climaxAt: 4.76 },
  { id: 15, label: "白帝 · 假面驾驭 甲斗 Kabuto", start: 103.76, end: 110.90, openAt: 0.0, insertAt: 0.0, closeAt: 4.47, climaxAt: 5.97 },
  { id: 16, label: "白帝 · 假面驾驭 电王 Den-O", start: 112.46, end: 120.80, openAt: 0.0, insertAt: 0.0, closeAt: 3.63, climaxAt: 5.13 },
  { id: 17, label: "白帝 · 假面驾驭 月骑 Kiva", start: 122.36, end: 129.00, openAt: 0.0, insertAt: 0.0, closeAt: 3.29, climaxAt: 4.79 },
  { id: 18, label: "白帝完整变身 · 空我 Kuuga", start: 130.04, end: 138.90, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.10 },
  { id: 19, label: "白帝完整变身 · 亚极陀 Agito", start: 139.92, end: 147.74, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.10 },
  { id: 20, label: "白帝完整变身 · 龙骑 Ryuki", start: 148.62, end: 157.84, openAt: 0.0, insertAt: 0.0, closeAt: 2.33, climaxAt: 3.92 },
  { id: 21, label: "白帝完整变身 · 555 Faiz", start: 159.02, end: 166.90, openAt: 0.0, insertAt: 0.0, closeAt: 2.31, climaxAt: 4.20 },
  { id: 22, label: "白帝完整变身 · 剑 Blade", start: 167.44, end: 174.98, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.28 },
  { id: 23, label: "白帝完整变身 · 响鬼 Hibiki", start: 176.04, end: 184.70, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.24 },
  { id: 24, label: "白帝完整变身 · 甲斗 Kabuto", start: 185.84, end: 195.22, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.18 },
  { id: 25, label: "白帝完整变身 · 电王 Den-O", start: 196.00, end: 206.52, openAt: 0.0, insertAt: 0.0, closeAt: 2.33, climaxAt: 4.00 },
  { id: 26, label: "白帝完整变身 · 月骑 Kiva", start: 207.26, end: 215.66, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.02 },
  { id: 27, label: "Neo 品红 · 双骑 Double", start: 215.90, end: 226.84, openAt: 0.0, insertAt: 0.0, closeAt: 4.72, climaxAt: 6.84 },
  { id: 28, label: "Neo 品红 · 欧兹 OOO", start: 227.20, end: 235.68, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.10 },
  { id: 29, label: "Neo 品红 · 卌骑 Fourze", start: 236.48, end: 246.38, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 3.94 },
  { id: 30, label: "Neo 品红 · 巫骑 Wizard", start: 247.00, end: 256.66, openAt: 0.0, insertAt: 0.0, closeAt: 2.27, climaxAt: 4.06 },
  { id: 31, label: "Neo 品红 · 铠武 Gaim", start: 257.60, end: 268.64, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 5.06 },
  { id: 32, label: "Neo 品红 · 驰骑 Drive", start: 269.68, end: 279.54, openAt: 0.0, insertAt: 0.0, closeAt: 2.31, climaxAt: 4.64 },
  { id: 33, label: "Neo 品红 · 灵骑 Ghost", start: 280.62, end: 295.60, openAt: 0.0, insertAt: 0.0, closeAt: 2.31, climaxAt: 4.50 },
  { id: 34, label: "Neo 品红 · 艾克赛德 Ex-Aid", start: 296.74, end: 308.40, openAt: 0.0, insertAt: 0.0, closeAt: 2.33, climaxAt: 4.60 },
  { id: 35, label: "Neo 品红 · 创骑 Build", start: 309.70, end: 323.26, openAt: 0.0, insertAt: 0.0, closeAt: 2.32, climaxAt: 4.50 },
  { id: 36, label: "Neo 品红 · 时王 Zi-O", start: 324.48, end: 337.42, openAt: 0.0, insertAt: 0.0, closeAt: 2.31, climaxAt: 4.80 },
  { id: 37, label: "帝骑 · 激情态前奏", start: 338.72, end: 340.74, openAt: 0.0, insertAt: 0.0, closeAt: 0.0, climaxAt: 1.0 },
  { id: 38, label: "帝骑 · 神主牌完全形态 (Complete)", start: 341.32, end: 355.52, openAt: 0.0, insertAt: 0.0, closeAt: 0.0, climaxAt: 6.50 },
  { id: 39, label: "帝骑 · 新神主牌 21 (Complete 21)", start: 360.10, end: 380.44, openAt: 0.0, insertAt: 0.0, closeAt: 0.0, climaxAt: 8.40 },
  { id: 40, label: "终骑 Diend · 变身段 1", start: 381.20, end: 395.74, openAt: 0.0, insertAt: 0.0, closeAt: 7.42, climaxAt: 9.20 },
  { id: 41, label: "终骑 Diend · 变身段 2", start: 396.88, end: 412.76, openAt: 0.0, insertAt: 0.0, closeAt: 4.18, climaxAt: 5.80 },
  { id: 42, label: "终骑 Diend · 召唤 / 必杀", start: 413.20, end: 427.72, openAt: 0.0, insertAt: 0.0, closeAt: 9.96, climaxAt: 11.50 },
  { id: 43, label: "终骑完全形态 · 前奏 1", start: 428.96, end: 432.28, openAt: 0.0, insertAt: 0.0, closeAt: 1.55, climaxAt: 2.20 },
  { id: 44, label: "终骑完全形态 · 前奏 2", start: 433.06, end: 435.40, openAt: 0.0, insertAt: 0.0, closeAt: 0.46, climaxAt: 1.50 },
  { id: 45, label: "终骑完全形态 · 变身完成", start: 438.24, end: 455.46, openAt: 0.0, insertAt: 0.0, closeAt: 8.63, climaxAt: 10.50 }
];

class DecadriverAudio {
  constructor() {
    this.ctx = null;
    this.audioBuffer = null;
    this.loadingPromise = null;
    this.preloadCorePromise = null;
    this.sfxCache = new Map(); // url -> { promise, buffer, bytes, pinned }
    this.pinnedUrls = new Set([
      ...Object.values(GLOBAL_SFX),
      ...Object.values(PREFIX_SFX).map((p) => p.url)
    ]);
    this.sfxCacheBytes = 0;
    const devMem = (typeof navigator !== "undefined" && navigator.deviceMemory) ? Number(navigator.deviceMemory) : 8;
    this.maxSfxCacheBytes = (devMem > 0 && devMem <= 4 ? 24 : 48) * 1024 * 1024;
    this._wasRunningBeforeBg = false;
    this.activeSource = null;
    this.activeNodes = [];
    this.activeMeta = null;
    this.standbyNodes = [];
    this.soundEnabled = true;
    this.standbyTimer = null;
    this.insertTimer = null;
    this.insertToken = 0;
    this.progressTimer = null;
    this.onStatusChange = null;
    this.onCuePlay = null;
    this.onProgress = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getCurrentTime() {
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  pinSfxUrl(url) {
    if (!url) return;
    this.pinnedUrls.add(url);
    const entry = this.sfxCache.get(url);
    if (entry) entry.pinned = true;
  }

  _updateDiagAudioBytes() {
    if (typeof window !== "undefined" && window.__dcdDiag) {
      const m4sBytes = this.audioBuffer ? (this.audioBuffer.length * this.audioBuffer.numberOfChannels * 4) : 0;
      const totalMB = (this.sfxCacheBytes + m4sBytes) / (1024 * 1024);
      window.__dcdDiag.setMeta("audioMB", totalMB.toFixed(1));
    }
  }

  _evictSfxLru(excludeUrl) {
    if (this.sfxCacheBytes <= this.maxSfxCacheBytes) return;
    const activeBuffers = new Set();
    for (let i = 0; i < this.activeNodes.length; i++) {
      const src = this.activeNodes[i] && this.activeNodes[i].source;
      if (src && src.buffer) activeBuffers.add(src.buffer);
    }
    for (let i = 0; i < this.standbyNodes.length; i++) {
      const src = this.standbyNodes[i] && this.standbyNodes[i].source;
      if (src && src.buffer) activeBuffers.add(src.buffer);
    }
    for (const [k, entry] of this.sfxCache.entries()) {
      if (this.sfxCacheBytes <= this.maxSfxCacheBytes) break;
      if (k === excludeUrl || entry.pinned || !entry.buffer) continue;
      if (activeBuffers.has(entry.buffer)) continue;
      this.sfxCacheBytes = Math.max(0, this.sfxCacheBytes - entry.bytes);
      this.sfxCache.delete(k);
    }
    this._updateDiagAudioBytes();
  }

  async loadSfxBuffer(url) {
    if (!url) return null;
    if (this.sfxCache.has(url)) {
      const existing = this.sfxCache.get(url);
      // Refresh LRU recency
      this.sfxCache.delete(url);
      this.sfxCache.set(url, existing);
      return existing.promise;
    }
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const entry = { promise: null, buffer: null, bytes: 0, pinned: this.pinnedUrls.has(url) };
    entry.promise = (async () => {
      try {
        const fetchUrl = url.includes("?") ? url : `${url}?v=20261217a`;
        const res = await fetch(fetchUrl);
        if (!res.ok) {
          if (this.sfxCache.get(url) === entry) this.sfxCache.delete(url);
          return null;
        }
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        if (!decoded) {
          if (this.sfxCache.get(url) === entry) this.sfxCache.delete(url);
          return null;
        }
        entry.buffer = decoded;
        entry.bytes = decoded.length * decoded.numberOfChannels * 4;
        this.sfxCacheBytes += entry.bytes;
        this._evictSfxLru(url);
        this._updateDiagAudioBytes();
        return decoded;
      } catch (_e) {
        if (this.sfxCache.get(url) === entry) this.sfxCache.delete(url);
        return null;
      }
    })();
    this.sfxCache.set(url, entry);
    return entry.promise;
  }

  warmupCore() {
    this.ensureContext();
    return this.preloadCoreSfx();
  }

  suspendForBackground() {
    if (this.ctx && this.ctx.state === "running") {
      this._wasRunningBeforeBg = true;
      this.ctx.suspend().catch(() => {});
    }
  }

  resumeFromBackground() {
    if (this.ctx && this._wasRunningBeforeBg && this.ctx.state === "suspended") {
      this._wasRunningBeforeBg = false;
      this.ctx.resume().catch(() => {});
    }
  }

  preloadCoreSfx() {
    if (this.preloadCorePromise) return this.preloadCorePromise;
    const urls = [
      ...Object.values(GLOBAL_SFX),
      ...Object.values(PREFIX_SFX).map((p) => p.url)
    ];
    this.preloadCorePromise = Promise.all(urls.map((u) => this.loadSfxBuffer(u)));
    return this.preloadCorePromise;
  }

  async loadRealAudio() {
    this.preloadCoreSfx();
    if (this.audioBuffer) return this.audioBuffer;
    if (this.loadingPromise) return this.loadingPromise;

    const ctx = this.ensureContext();
    if (!ctx) return null;

    if (this.onStatusChange) this.onStatusChange("loading", "原声解码中...");

    this.loadingPromise = (async () => {
      try {
        const res = await fetch("audio.m4s");
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.audioBuffer = decoded;
        this._updateDiagAudioBytes();
        if (this.onStatusChange) this.onStatusChange("ready", "原声已激活 (CSM)");
        return decoded;
      } catch (_e) {
        this.loadingPromise = null;
        if (this.onStatusChange) this.onStatusChange("fallback", "合成音效模式");
        return null;
      }
    })();

    return this.loadingPromise;
  }

  stopActiveCue() {
    if (this.progressTimer) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.activeNodes.length > 0) {
      const ctx = this.ctx;
      const now = ctx ? ctx.currentTime : 0;
      for (const item of this.activeNodes) {
        try {
          if (item.gain && ctx) {
            item.gain.gain.cancelScheduledValues(now);
            item.gain.gain.setValueAtTime(item.gain.gain.value, now);
            item.gain.gain.linearRampToValueAtTime(0.0001, now + 0.008);
            item.source.stop(now + 0.01);
          } else {
            item.source.stop();
          }
        } catch (_e) {
          // ignore already stopped
        }
      }
      this.activeNodes = [];
    }
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch (_e) {
        // ignore
      }
      this.activeSource = null;
    }
    this.activeMeta = null;
    if (this.onCuePlay) this.onCuePlay(null);
    if (this.onProgress) this.onProgress(null, 0, 0);
  }

  _startDecodedBuffer(buffer, startSec, durationSec, cueId = null, label = "") {
    const ctx = this.ensureContext();
    if (!ctx || !buffer) return null;

    const safeStart = Math.max(0, Math.min(buffer.duration - 0.05, startSec));
    const safeDur = Math.max(0.06, Math.min(buffer.duration - safeStart, durationSec));

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const gain = ctx.createGain();
    const startCtxTime = ctx.currentTime;
    gain.gain.setValueAtTime(0.001, startCtxTime);
    gain.gain.linearRampToValueAtTime(1.0, startCtxTime + 0.008);
    gain.gain.setValueAtTime(1.0, Math.max(startCtxTime + 0.012, startCtxTime + safeDur - 0.02));
    gain.gain.linearRampToValueAtTime(0.001, startCtxTime + safeDur);

    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(startCtxTime, safeStart, safeDur);

    this.activeSource = source;
    this.activeNodes.push({ source, gain });
    this.activeMeta = { cueId, label, startCtxTime, duration: safeDur };
    if (this.onCuePlay) this.onCuePlay(cueId);

    this.progressTimer = setInterval(() => {
      if (!this.activeMeta || !this.ctx) return;
      const elapsed = Math.min(this.activeMeta.duration, this.ctx.currentTime - this.activeMeta.startCtxTime);
      if (this.onProgress) this.onProgress(this.activeMeta.label, elapsed, this.activeMeta.duration);
    }, 50);

    source.onended = () => {
      if (this.activeSource === source) {
        this.stopActiveCue();
      }
    };

    return {
      startCtxTime,
      duration: safeDur,
      stop: () => this.stopActiveCue()
    };
  }

  async playCueRange(startSec, durationSec, cueId = null, label = "") {
    if (!this.soundEnabled) return null;
    this.stopStandbyLoop();
    this.stopActiveCue();

    const buffer = await this.loadRealAudio();
    return this._startDecodedBuffer(buffer, startSec, durationSec, cueId, label);
  }

  async playClipUrl(url, startOffset = 0, label = "") {
    if (!this.soundEnabled || !url) return null;
    this.stopStandbyLoop();
    this.stopActiveCue();

    const buffer = await this.loadSfxBuffer(url);
    if (!buffer) return null;
    const safeOffset = Math.max(0, Math.min(buffer.duration - 0.15, startOffset));
    return this._startDecodedBuffer(buffer, safeOffset, buffer.duration - safeOffset, null, label);
  }

  async playCue(cueIndex) {
    this.insertToken++;
    const cue = AUDIO_CUES[cueIndex];
    if (!cue) return null;
    return this.playCueRange(cue.start, cue.end - cue.start, cue.id, cue.label);
  }

  // Fallback Web Audio Synth tones
  synthTone(freq, startOffset, duration, type = "sawtooth", gainPeak = 0.12) {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  async playLatchOpen() {
    if (!this.soundEnabled) return;
    this.insertToken++;
    this.stopStandbyLoop();
    this.stopActiveCue();

    const ok = await this.playClipUrl(GLOBAL_SFX.open, 0, "驱动器拉开机械音") ||
      await this.playCueRange(OPEN_SFX.start, OPEN_SFX.end - OPEN_SFX.start, null, "驱动器拉开机械音");
    if (!ok) {
      this.synthTone(523.25, 0, 0.11, "square", 0.09);
      this.synthTone(783.99, 0.08, 0.15, "square", 0.1);
    }
  }

  async playLatchClose() {
    if (!this.soundEnabled) return;
    this.insertToken++;
    this.stopStandbyLoop();
    this.stopActiveCue();

    const ok = await this.playClipUrl(GLOBAL_SFX.close, 0, "驱动器推合机械音") ||
      await this.playCueRange(CLOSE_SFX.start, CLOSE_SFX.end - CLOSE_SFX.start, null, "驱动器推合机械音");
    if (!ok) {
      this.synthTone(587.33, 0, 0.1, "square", 0.1);
      this.synthTone(392.0, 0.08, 0.12, "square", 0.1);
    }
  }

  async playCardInsert(card = null) {
    if (!this.soundEnabled) return;
    const token = ++this.insertToken;
    this.stopStandbyLoop();
    this.stopActiveCue();

    const pInfo = PREFIX_SFX[card && card.prefixType ? card.prefixType : "kamen"] || PREFIX_SFX.kamen;

    // Pre-decode target transform clip in parallel while card-in / prefix / standby play
    if (card && card.sfx) {
      this.loadSfxBuffer(card.sfx);
    }

    const [insertBuf, prefixBuf, standbyBuf] = await Promise.all([
      this.loadSfxBuffer(GLOBAL_SFX.insert),
      this.loadSfxBuffer(pInfo.url),
      this.loadSfxBuffer(GLOBAL_SFX.standby)
    ]);

    if (token !== this.insertToken || !this.soundEnabled) return;

    const ctx = this.ensureContext();
    if (ctx && insertBuf && prefixBuf && standbyBuf) {
      const t0 = ctx.currentTime + 0.005;
      const t1 = t0 + insertBuf.duration;
      const t2 = t1 + prefixBuf.duration;

      const scheduleOne = (buf, when, loop = false) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = loop;
        const g = ctx.createGain();
        g.gain.setValueAtTime(1.0, when);
        src.connect(g);
        g.connect(ctx.destination);
        src.start(when);
        this.standbyNodes.push({ source: src, gain: g });
        return src;
      };

      scheduleOne(insertBuf, t0, false);
      scheduleOne(prefixBuf, t1, false);
      scheduleOne(standbyBuf, t2, true);

      // Update HUD progress indicator along the hardware-scheduled sequence
      if (this.onProgress) this.onProgress("机械插卡音", 0.01, insertBuf.duration);
      const startTime = t0;
      const loopCycle = standbyBuf.duration;
      this.progressTimer = setInterval(() => {
        if (token !== this.insertToken || !this.ctx) return;
        const now = this.ctx.currentTime;
        if (now < t1) {
          this.onProgress && this.onProgress("机械插卡音", Math.max(0, now - startTime), insertBuf.duration);
        } else if (now < t2) {
          this.onProgress && this.onProgress(`${pInfo.label} (卡种识别)`, Math.max(0, now - t1), prefixBuf.duration);
        } else {
          const cycPos = ((now - t2) % loopCycle);
          this.onProgress && this.onProgress("CSM 待机循环中 · 请推合驱动器", cycPos, loopCycle);
        }
      }, 50);
      return;
    }

    // Fallback path if split SFX files could not load
    const snapOk = await this.playCueRange(INSERT_SFX.start, INSERT_SFX.end - INSERT_SFX.start, null, "插卡读码音");
    if (!snapOk) {
      this.synthTone(1760, 0.04, 0.05, "square", 0.09);
      this.synthTone(2349, 0.11, 0.08, "square", 0.1);
    }
    if (token !== this.insertToken || !this.soundEnabled) return;

    const snapWaitMs = snapOk ? Math.round((INSERT_SFX.end - INSERT_SFX.start) * 1000) : 220;
    this.insertTimer = setTimeout(() => {
      if (token !== this.insertToken || !this.soundEnabled) return;
      this.startStandbySynthFallback();
    }, snapWaitMs);
  }

  startStandbySynthFallback() {
    this.stopStandbyLoop();
    if (!this.soundEnabled) return;
    let step = 0;
    const pattern = [493.88, 659.25, 739.99, 659.25];
    const playBeat = () => {
      if (!this.soundEnabled) return;
      const freq = pattern[step % pattern.length];
      this.synthTone(freq, 0, 0.085, "triangle", 0.075);
      this.synthTone(freq * 2, 0.01, 0.05, "sine", 0.032);
      step++;
    };
    playBeat();
    this.standbyTimer = setInterval(playBeat, 320);
  }

  stopStandbyLoop() {
    if (this.insertTimer) {
      clearTimeout(this.insertTimer);
      this.insertTimer = null;
    }
    if (this.standbyTimer) {
      clearInterval(this.standbyTimer);
      this.standbyTimer = null;
    }
    if (this.progressTimer && !this.activeMeta) {
      clearInterval(this.progressTimer);
      this.progressTimer = null;
      if (this.onProgress) this.onProgress(null, 0, 0);
    }
    if (this.standbyNodes.length > 0) {
      const ctx = this.ctx;
      const now = ctx ? ctx.currentTime : 0;
      for (const item of this.standbyNodes) {
        try {
          if (item.gain && ctx) {
            item.gain.gain.cancelScheduledValues(now);
            item.gain.gain.setValueAtTime(item.gain.gain.value, now);
            item.gain.gain.linearRampToValueAtTime(0.0001, now + 0.008);
            item.source.stop(now + 0.01);
          } else {
            item.source.stop();
          }
        } catch (_e) {
          // ignore
        }
      }
      this.standbyNodes = [];
    }
  }

  resolveCueForCard(card, driverMode) {
    let cueIdx = (card && card.cueIndex !== undefined && card.cueIndex !== null) ? card.cueIndex : 2;
    if (card.cardName === "DECADE 神主牌") {
      cueIdx = driverMode === "neo" ? 39 : 38;
    } else if (driverMode === "neo" && card.cardName === "DECADE") {
      cueIdx = 2;
    }
    return AUDIO_CUES[cueIdx] || AUDIO_CUES[2];
  }

  async playManualTransform(card, driverMode, offsetSec = 0) {
    if (!this.soundEnabled) return null;
    this.insertToken++;
    this.stopStandbyLoop();
    this.stopActiveCue();

    // Neo Complete 21 switches to Complete 21 audio when in Neo driver mode (use dedicated wav first to avoid decoding 167MB audio.m4s!)
    if (card && card.cardName === "DECADE 神主牌" && driverMode === "neo") {
      const cue21 = AUDIO_CUES[39];
      const handle21Wav = await this.playClipUrl("assets/sfx/ktouch/ktouch21_full.wav?v=20261222s4c", offsetSec, "DECADE 神主牌 21 (推合变身)");
      if (handle21Wav) {
        return {
          startCtxTime: handle21Wav.startCtxTime,
          climaxDelay: Math.max(0.25, cue21.climaxAt - offsetSec),
          duration: handle21Wav.duration,
          cue: cue21
        };
      }
      const start21 = Math.max(cue21.start, Math.min(cue21.end - 0.5, cue21.start + offsetSec));
      const dur21 = Math.max(0.5, cue21.end - start21);
      const handle21 = await this.playCueRange(start21, dur21, cue21.id, "DECADE 神主牌 21 (推合变身)");
      if (handle21) {
        return {
          startCtxTime: handle21.startCtxTime,
          climaxDelay: Math.max(0.25, cue21.climaxAt - offsetSec),
          duration: handle21.duration,
          cue: cue21
        };
      }
    }

    if (card && card.sfx) {
      const cardIdx = Number(card.index);
      const baseClose = (card.sfxCloseAt !== undefined && card.sfxCloseAt !== null) ? card.sfxCloseAt : 0;
      const safeOff = Math.max(0, baseClose + offsetSec);
      const part2Url = card.sfxPart2 || (cardIdx === 129 ? "assets/sfx/card_129_part2.ogg" : null);

      // 1) Grand Zi-O (#129): Seamlessly chain Part 1 (28s 19-Rider Watch Calls) + Part 2 (34.5s "GRAND TIME! ... IWAE! KAMEN RIDER GRAND ZI-O!")
      if (part2Url) {
        const [buf1, buf2] = await Promise.all([
          this.loadSfxBuffer(card.sfx),
          this.loadSfxBuffer(part2Url)
        ]);
        const ctx = this.ensureContext();
        if (ctx && buf1 && buf2) {
          const t0 = ctx.currentTime + 0.01;
          const p1Start = Math.max(0, Math.min(buf1.duration - 0.1, safeOff));
          const p1Dur = Math.max(0.1, buf1.duration - p1Start);
          const overlap = 0.14;
          const t2 = t0 + Math.max(0.05, p1Dur - overlap);
          const totalDur = (t2 - t0) + buf2.duration;

          const s1 = ctx.createBufferSource();
          s1.buffer = buf1;
          const g1 = ctx.createGain();
          g1.gain.setValueAtTime(0.001, t0);
          g1.gain.linearRampToValueAtTime(1.0, t0 + 0.012);
          g1.gain.setValueAtTime(1.0, Math.max(t0 + 0.02, t2));
          g1.gain.linearRampToValueAtTime(0.001, t2 + overlap);
          s1.connect(g1); g1.connect(ctx.destination);
          s1.start(t0, p1Start, p1Dur);

          const s2 = ctx.createBufferSource();
          s2.buffer = buf2;
          const g2 = ctx.createGain();
          g2.gain.setValueAtTime(0.001, t2);
          g2.gain.linearRampToValueAtTime(1.0, t2 + 0.04);
          g2.gain.setValueAtTime(1.0, Math.max(t2 + 0.05, t0 + totalDur - 0.04));
          g2.gain.linearRampToValueAtTime(0.001, t0 + totalDur);
          s2.connect(g2); g2.connect(ctx.destination);
          s2.start(t2, 0, buf2.duration);

          this.activeNodes.push({ source: s1, gain: g1 }, { source: s2, gain: g2 });
          this.activeSource = s2;
          this.activeMeta = { cueId: null, label: `${card.cardName} (完整推合变身)`, startCtxTime: t0, duration: totalDur };
          this.progressTimer = setInterval(() => {
            if (!this.activeMeta || !this.ctx) return;
            const elapsed = Math.min(totalDur, Math.max(0, this.ctx.currentTime - t0));
            if (this.onProgress) this.onProgress(this.activeMeta.label, elapsed, totalDur);
          }, 50);
          s2.onended = () => { if (this.activeSource === s2) this.stopActiveCue(); };

          const climaxDelay = Math.max(0.25, (card.sfxClimax || 3.6) - safeOff);
          return {
            startCtxTime: t0,
            climaxDelay,
            duration: totalDur,
            cue: { id: null, label: card.cardName, closeAt: baseClose, climaxAt: card.sfxClimax || 3.6 }
          };
        }
      }

      const handle = await this.playClipUrl(card.sfx, safeOff, `${card.cardName} (推合变身)`);
      if (handle) {
        const climaxDelay = Math.max(0.25, (card.sfxClimax || 1.8) - safeOff);
        return {
          startCtxTime: handle.startCtxTime,
          climaxDelay,
          duration: handle.duration,
          cue: { id: null, label: card.cardName, closeAt: baseClose, climaxAt: card.sfxClimax || 1.8 }
        };
      }
    }

    const cue = this.resolveCueForCard(card, driverMode);
    const trimmedStart = Math.max(cue.start, Math.min(cue.end - 0.5, cue.start + cue.closeAt + offsetSec));
    const duration = Math.max(0.5, cue.end - trimmedStart);
    const climaxDelay = Math.max(0.25, cue.climaxAt - (cue.closeAt + offsetSec));

    const handle = await this.playCueRange(trimmedStart, duration, cue.id, `${card.cardName} (推合变身)`);
    if (!handle) {
      this.synthTone(587.33, 0, 0.12, "square", 0.12);
      this.synthTone(783.99, 0.12, 0.14, "square", 0.12);
      this.synthTone(1174.66, 0.28, 0.35, "sawtooth", 0.15);
      return { startCtxTime: this.getCurrentTime(), climaxDelay: 0.45, duration: 1.5, cue };
    }

    return {
      startCtxTime: handle.startCtxTime,
      climaxDelay,
      duration: handle.duration,
      cue
    };
  }

  async playMovieSequence(card, driverMode) {
    if (!this.soundEnabled) return null;
    this.insertToken++;
    this.stopStandbyLoop();
    this.stopActiveCue();

    // Base DECADE & 神主牌 use the full continuous movie/K-Touch track in audio.m4s
    if (card && (card.cardName === "DECADE" || card.cardName === "DECADE 神主牌")) {
      const cue = this.resolveCueForCard(card, driverMode);
      const duration = Math.max(0.5, cue.end - cue.start);
      const handle = await this.playCueRange(cue.start, duration, cue.id, `🎬 ${cue.label}`);
      if (!handle) {
        return { startCtxTime: this.getCurrentTime(), duration, cue };
      }
      return {
        startCtxTime: handle.startCtxTime,
        duration: handle.duration,
        cue
      };
    }

    // Cards with dedicated post-close SFX: assemble full CSM movie chain on hardware audio clock
    if (card && card.sfx) {
      const cardIdx = Number(card.index);
      const part2Url = card.sfxPart2 || (cardIdx === 129 ? "assets/sfx/card_129_part2.ogg" : null);
      const pInfo = PREFIX_SFX[card.prefixType || "kamen"] || PREFIX_SFX.kamen;
      const [openBuf, insertBuf, prefixBuf, standbyBuf, cardBuf, part2Buf] = await Promise.all([
        this.loadSfxBuffer(GLOBAL_SFX.open),
        this.loadSfxBuffer(GLOBAL_SFX.insert),
        this.loadSfxBuffer(pInfo.url),
        this.loadSfxBuffer(GLOBAL_SFX.standby),
        this.loadSfxBuffer(card.sfx),
        part2Url ? this.loadSfxBuffer(part2Url) : Promise.resolve(null)
      ]);
      const ctx = this.ensureContext();
      if (ctx && openBuf && insertBuf && prefixBuf && standbyBuf && cardBuf) {
        const t0 = ctx.currentTime + 0.01;
        const insertAt = openBuf.duration * 0.85;
        const tInsert = t0 + insertAt;
        const tPrefix = tInsert + insertBuf.duration;
        const tStandby = tPrefix + prefixBuf.duration;
        const closeAt = (tStandby - t0) + standbyBuf.duration; // 1 full 1.20s standby cycle
        const tClose = t0 + closeAt;

        const chain = [
          { buf: openBuf, when: t0, lbl: "拉开驱动器" },
          { buf: insertBuf, when: tInsert, lbl: "机械插卡" },
          { buf: prefixBuf, when: tPrefix, lbl: pInfo.label },
          { buf: standbyBuf, when: tStandby, lbl: "待机循环" },
          { buf: cardBuf, when: tClose, lbl: `🎬 ${card.cardName} 推合变身` }
        ];

        let totalDur = closeAt + cardBuf.duration;
        if (part2Buf) {
          const tPart2 = tClose + Math.max(0.05, cardBuf.duration - 0.14);
          chain.push({ buf: part2Buf, when: tPart2, lbl: `🎬 ${card.cardName} 完整后段` });
          totalDur = (tPart2 - t0) + part2Buf.duration;
        }
        const climaxAt = closeAt + Math.max(0.4, card.sfxClimax || 1.8);

        let lastSrc = null;
        for (const step of chain) {
          const src = ctx.createBufferSource();
          src.buffer = step.buf;
          if (step.rate) src.playbackRate.setValueAtTime(step.rate, step.when);
          const g = ctx.createGain();
          g.gain.setValueAtTime(step.gainVal || 1.0, step.when);
          src.connect(g);
          g.connect(ctx.destination);
          if (step.dur) src.start(step.when, 0, step.dur);
          else src.start(step.when);
          this.activeNodes.push({ source: src, gain: g });
          lastSrc = src;
        }

        this.activeSource = lastSrc;
        this.activeMeta = {
          cueId: null,
          label: `🎬 ${card.cardName} 完整变身`,
          startCtxTime: t0,
          duration: totalDur
        };

        this.progressTimer = setInterval(() => {
          if (!this.activeMeta || !this.ctx) return;
          const elapsed = Math.min(totalDur, Math.max(0, this.ctx.currentTime - t0));
          if (this.onProgress) this.onProgress(this.activeMeta.label, elapsed, totalDur);
        }, 50);

        if (lastSrc) {
          lastSrc.onended = () => {
            if (this.activeSource === lastSrc) {
              this.stopActiveCue();
            }
          };
        }

        return {
          startCtxTime: t0,
          duration: totalDur,
          cue: {
            openAt: 0.0,
            insertAt,
            closeAt,
            climaxAt: Math.min(totalDur - 0.15, climaxAt)
          }
        };
      }
    }

    const cue = this.resolveCueForCard(card, driverMode);
    const duration = Math.max(0.5, cue.end - cue.start);
    const handle = await this.playCueRange(cue.start, duration, cue.id, `🎬 ${cue.label}`);
    if (!handle) {
      return { startCtxTime: this.getCurrentTime(), duration, cue };
    }
    return {
      startCtxTime: handle.startCtxTime,
      duration: handle.duration,
      cue
    };
  }

  stopAll() {
    this.insertToken++;
    this.stopStandbyLoop();
    this.stopActiveCue();
  }
}

window.AUDIO_CUES = AUDIO_CUES;
window.DecadriverAudio = DecadriverAudio;
