(() => {
  const audio = new window.DecadriverAudio();
  const canvas = document.getElementById("vfx-canvas");
  const vfx = new window.DecadeVFX(canvas);

  const STATE = {
    IDLE: "idle",
    OPENED: "opened",
    CARD_INSERTED: "card_inserted",
    TRANSFORMED: "transformed"
  };

  // Canonical Base Form card indices from cards-data.json
  const DECADE_BASE_INDEX = 32;
  const CLASSIC_BASE_RIDER_INDICES = [106, 99, 93, 86, 80, 74, 69, 53, 46]; // Kuuga ~ Kiva (Heisei I)
  const NEO_BASE_RIDER_INDICES = [24, 29, 21, 18, 15, 12, 9, 6, 3, 1];     // W ~ Zi-O (Heisei II)

  const CUSTOM_DECK_STORAGE_KEY = "dcd_custom_booker_v1";

  let allCards = [];
  let currentState = STATE.IDLE;
  let driverMode = "classic"; // "classic" | "neo"
  let beltForm = "base"; // "base" | "complete"
  let isActivatingComplete = false;
  let insertedCard = null;
  let transformedCard = null;
  let holsterCardState = "empty"; // "empty" | "inserted" | "triggered"
  let holsterInsertedCard = null;
  let holsterTriggeredCard = null;
  const closeOffsetSec = 0;

  // Persistent transformation identity (survives reopening grips so Ride Booker knows current Rider!)
  let activeFormState = {
    form: "none", // "none" | "decade" | "rider" | "complete"
    riderKey: null,
    card: null
  };

  // Custom Ride Booker Deck State (persisted in localStorage)
  let customDeck = { roleIds: [], attackIds: [] };
  let useCustomBooker = false;
  try {
    const rawSaved = localStorage.getItem(CUSTOM_DECK_STORAGE_KEY);
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved);
      if (parsed && Array.isArray(parsed.roleIds) && Array.isArray(parsed.attackIds)) {
        customDeck = { roleIds: parsed.roleIds, attackIds: parsed.attackIds };
        useCustomBooker = Boolean(parsed.enabled && (parsed.roleIds.length > 0 || parsed.attackIds.length > 0));
      }
    }
  } catch (_) {}

  let activeRafId = null;
  let insertSoundTimer = null;
  let flyEndTimer = null;
  let climaxCamTimer = null;
  let slamCamTimer = null;
  let completeTransitionTimer = null;
  let completeCardTimer = null;
  let summonHudTimers = [];
  let emergedTrackRafId = null;
  let bookerEmergedVisible = false;
  const imgCache = new Map();

  let driver3D = null;
  let currentDragProgress = 0;

  // DOM References
  const stageCamera = document.getElementById("stage-camera");
  const driverStageEl = document.getElementById("driver-3d-stage");
  const btnClassic = document.getElementById("btn-classic");
  const btnNeo = document.getElementById("btn-neo");
  const viewOverviewBtn = document.getElementById("view-overview");
  const viewDriverBtn = document.getElementById("view-driver");
  const viewKtouchBtn = document.getElementById("view-ktouch");
  const viewKtouchLabel = document.getElementById("view-ktouch-label");
  const viewBtns = [viewOverviewBtn, viewDriverBtn, viewKtouchBtn].filter(Boolean);

  const btnAllCards = document.getElementById("btn-all-cards");
  const customDeckDot = document.getElementById("custom-deck-dot");

  const formStatusBar = document.getElementById("form-status-bar");
  const statusCardThumb = document.getElementById("status-card-thumb");
  const statusEmptySigil = document.getElementById("status-empty-sigil");
  const statusFormName = document.getElementById("status-form-name");
  const statusSubBadge = document.getElementById("status-sub-badge");
  const statusRuleBadge = document.getElementById("status-rule-badge");

  const btnVfxQuality = document.getElementById("btn-vfx-quality");
  const vfxQualityText = document.getElementById("vfx-quality-text");
  const btnSound = document.getElementById("btn-sound");
  const soundStateText = document.getElementById("sound-state-text");
  const btnReset = document.getElementById("btn-reset");
  const btnFpsCap = document.getElementById("btn-fps-cap");
  const fpsCapText = document.getElementById("fps-cap-text");
  const btnHideUi = document.getElementById("btn-hide-ui");
  const btnRestoreUi = document.getElementById("btn-restore-ui");

  const announceBanner = document.getElementById("announce-banner");
  const announceType = document.getElementById("announce-type");
  const announceText = document.getElementById("announce-text");
  const henshinFlash = document.getElementById("henshin-flash");
  const stageHoverPill = document.getElementById("stage-hover-pill");

  const bookerEmergedCardBtn = document.getElementById("booker-emerged-card");
  const splitPanelsLayer = document.getElementById("split-panels-layer");
  const splitLeftPanel = document.getElementById("split-left-panel");
  const splitRightPanel = document.getElementById("split-right-panel");
  const builderActionBar = document.getElementById("builder-action-bar");
  const pickerOverlay = document.getElementById("card-picker-overlay");
  const pickerPanel = pickerOverlay ? pickerOverlay.querySelector(".card-picker-panel") : null;
  const pickerBackBtn = document.getElementById("picker-back-btn");
  const pickerCloseBtn = document.getElementById("picker-close-btn");
  const pickerBreadcrumb = document.getElementById("picker-breadcrumb");
  const pickerBody = document.getElementById("picker-body");

  // Manual 30 / 60 FPS Toggle (no GPU sniffing; persisted in localStorage)
  const isMobileApp = Boolean(window.AndroidHaptics) || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  let targetFpsCap = isMobileApp ? 30 : 60;
  try {
    const savedFps = Number(localStorage.getItem("dcd_fps_cap"));
    if (savedFps === 30 || savedFps === 60) {
      targetFpsCap = savedFps;
    }
  } catch (_) {}

  function applyFpsCap(fps, { persist = true } = {}) {
    targetFpsCap = Number(fps) >= 60 ? 60 : 30;
    if (persist) {
      try { localStorage.setItem("dcd_fps_cap", String(targetFpsCap)); } catch (_) {}
    }
    if (btnFpsCap) {
      btnFpsCap.classList.toggle("is-60", targetFpsCap >= 60);
    }
    if (fpsCapText) {
      fpsCapText.textContent = String(targetFpsCap);
    }
    if (driver3D && typeof driver3D.setTargetFps === "function") {
      driver3D.setTargetFps(targetFpsCap);
    }
  }

  // Pure Immersion Mode (Hide ALL HUD UI; card swapping remains strictly via 3D Ride Booker)
  let uiHiddenMode = false;
  function setUiHiddenMode(hidden) {
    uiHiddenMode = Boolean(hidden);
    document.body.classList.toggle("ui-hidden-mode", uiHiddenMode);
    if (btnRestoreUi) {
      btnRestoreUi.classList.toggle("hidden", !uiHiddenMode);
    }
    if (uiHiddenMode && drawerState.open) {
      closeDrawer();
    }
  }

  // VFX 3-Tier Quality Mapping: 低 (lite) / 中 (standard) / 高 (cinema)
  const VFX_QUALITY_ORDER = ["lite", "standard", "cinema"];
  const VFX_QUALITY_SHORT = { lite: "低", standard: "中", cinema: "高" };
  const VFX_QUALITY_CLASSES = { lite: "level-low", standard: "level-mid", cinema: "level-high" };
  let hasSavedVfxQuality = false;
  let vfxQuality = "standard";
  try {
    const savedQ = localStorage.getItem("dcd_vfx_quality");
    if (savedQ && VFX_QUALITY_SHORT[savedQ]) {
      vfxQuality = savedQ;
      hasSavedVfxQuality = true;
    }
  } catch (_) {}

  function applyVFXQuality(level, opts) {
    const persist = !opts || opts.persist !== false;
    vfxQuality = VFX_QUALITY_SHORT[level] ? level : "standard";
    if (persist) {
      hasSavedVfxQuality = true;
      try { localStorage.setItem("dcd_vfx_quality", vfxQuality); } catch (_) {}
    }
    vfx.setQuality(vfxQuality);
    if (driver3D && driver3D.setVFXQuality) driver3D.setVFXQuality(vfxQuality);
    if (vfxQualityText) vfxQualityText.textContent = VFX_QUALITY_SHORT[vfxQuality];
    if (btnVfxQuality) {
      btnVfxQuality.classList.remove("level-low", "level-mid", "level-high");
      btnVfxQuality.classList.add(VFX_QUALITY_CLASSES[vfxQuality]);
    }
    if (allCards.length > 0) {
      prewarmActiveBookerCards({ delayMs: 250 });
    }
  }

  let prewarmDelayTimer = null;

  /**
   * Targeted Ride Booker pre-warming:
   * - Custom Deck mode: ONLY pre-warm cards inside the user's custom deck.
   * - Story mode (Base):
   *     - form === "none"   -> ONLY DECADE initial card
   *     - form === "decade" -> ONLY selectable base Rider forms of current driver
   *     - form === "rider"  -> ONLY current Rider's form cards + all selectable base Rider forms of current driver
   */
  function prewarmActiveBookerCards({ delayMs = 0 } = {}) {
    if (prewarmDelayTimer) {
      clearTimeout(prewarmDelayTimer);
      prewarmDelayTimer = null;
    }
    const run = () => {
      prewarmDelayTimer = null;
      if (allCards.length === 0) return;
      // NEVER prewarm while any 3D VFX or transformation animation is running!
      if (driver3D && driver3D.vfx3D && driver3D.vfx3D.isActive && driver3D.vfx3D.isActive()) {
        prewarmDelayTimer = setTimeout(run, 2000);
        return;
      }
      let targetCards = [];

      if (useCustomBooker) {
        const ids = [...new Set([...customDeck.roleIds, ...customDeck.attackIds])];
        targetCards = ids.map(getCardById).filter(Boolean);
      } else if (beltForm === "base") {
        const isNeo = driverMode === "neo";
        const baseIndices = isNeo ? NEO_BASE_RIDER_INDICES : CLASSIC_BASE_RIDER_INDICES;
        if (activeFormState.form === "none") {
          const dcd = getCardByIndex(DECADE_BASE_INDEX);
          if (dcd) targetCards = [dcd];
        } else if (activeFormState.form === "decade") {
          targetCards = baseIndices.map(getCardByIndex).filter(Boolean);
        } else if (activeFormState.form === "rider") {
          const riderKey = activeFormState.riderKey;
          const riderForms = allCards.filter((c) => c.shortRider === riderKey && isRoleCategoryCard(c));
          const allBaseForms = [DECADE_BASE_INDEX, ...baseIndices].map(getCardByIndex).filter(Boolean);
          const seen = new Set();
          const merged = [];
          // Prioritize current Rider's forms first, then all selectable base forms of current driver
          for (const c of [...riderForms, ...allBaseForms]) {
            if (!c || seen.has(c.id)) continue;
            seen.add(c.id);
            merged.push(c);
          }
          targetCards = merged;
        }
      }

      if (targetCards.length === 0) {
        if (driver3D && driver3D.prewarmCustomDeck) driver3D.prewarmCustomDeck([]);
        return;
      }

      targetCards.slice(0, 14).forEach((c) => {
        if (c.thumb) getCardImage(c.thumb);
      });
      if (driver3D && driver3D.prewarmCustomDeck) {
        driver3D.prewarmCustomDeck(targetCards);
      }
    };

    if (delayMs > 0) {
      prewarmDelayTimer = setTimeout(run, delayMs);
    } else {
      run();
    }
  }

  function saveCustomDeckState() {
    try {
      localStorage.setItem(CUSTOM_DECK_STORAGE_KEY, JSON.stringify({
        roleIds: customDeck.roleIds,
        attackIds: customDeck.attackIds,
        enabled: useCustomBooker
      }));
    } catch (_) {}
  }

  function renderDriverVisuals(mode) {
    if (driver3D) driver3D.setMode(mode);
  }

  function setOpenProgress(val, immediate = false) {
    const clamped = Math.max(0, Math.min(1, val));
    currentDragProgress = clamped;
    if (driver3D) driver3D.setOpenProgress(clamped, immediate);
  }

  function syncVFXOrigin() {
    if (driver3D) {
      const p = (beltForm === "complete" && holsterCardState !== "empty" && driver3D.getHolsteredCoreScreenPos)
        ? driver3D.getHolsteredCoreScreenPos()
        : driver3D.getCenterScreenPos();
      if (p.x && p.y) {
        vfx.setDriverCenter(p.x, p.y);
        return;
      }
    }
    if (!driverStageEl) return;
    const rect = driverStageEl.getBoundingClientRect();
    if (rect.width > 0) {
      vfx.setDriverCenter(rect.left + rect.width / 2, rect.top + rect.height / 2);
    }
  }
  window.addEventListener("resize", syncVFXOrigin);

  function getCardImage(src) {
    if (imgCache.has(src)) {
      const existing = imgCache.get(src);
      imgCache.delete(src);
      imgCache.set(src, existing);
      return existing;
    }
    const img = new Image();
    img.src = src;
    imgCache.set(src, img);
    if (imgCache.size > 24) {
      const oldest = imgCache.keys().next().value;
      if (oldest !== undefined) imgCache.delete(oldest);
    }
    return img;
  }

  function triggerHaptic(ms = 20) {
    try {
      if (window.AndroidHaptics && typeof window.AndroidHaptics.vibrate === "function") {
        window.AndroidHaptics.vibrate(ms);
      } else if (navigator.vibrate) {
        navigator.vibrate(ms);
      }
    } catch (_) {}
  }

  function flashScreen() {
    if (!henshinFlash) return;
    henshinFlash.classList.add("active");
    setTimeout(() => henshinFlash.classList.remove("active"), 210);
  }

  function triggerCameraOpen(on) {
    if (stageCamera) stageCamera.classList.toggle("cam-open", !!on);
    if (driver3D) driver3D.triggerCameraOpen(on);
  }

  function triggerCameraSlam() {
    if (stageCamera) {
      stageCamera.classList.remove("cam-open", "cam-slam");
      void stageCamera.offsetWidth;
      stageCamera.classList.add("cam-slam");
      if (slamCamTimer) clearTimeout(slamCamTimer);
      slamCamTimer = setTimeout(() => stageCamera.classList.remove("cam-slam"), 450);
    }
    if (driver3D) driver3D.triggerCameraSlam();
  }

  function triggerCameraClimax() {
    if (stageCamera) {
      stageCamera.classList.remove("cam-climax");
      void stageCamera.offsetWidth;
      stageCamera.classList.add("cam-climax");
      if (climaxCamTimer) clearTimeout(climaxCamTimer);
      climaxCamTimer = setTimeout(() => stageCamera.classList.remove("cam-climax"), 520);
    }
    if (driver3D) driver3D.triggerCameraClimax();
  }

  function triggerOrbChase() {
    if (driver3D) driver3D.triggerOrbChase();
  }

  function setAnnouncement(type, text) {
    if (announceType) announceType.textContent = type;
    if (announceText) announceText.textContent = text;
    if (announceBanner) {
      announceBanner.classList.remove("pulse");
      void announceBanner.offsetWidth;
      announceBanner.classList.add("pulse");
    }
  }

  function cancelChoreography() {
    if (activeRafId) {
      cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }
    if (insertSoundTimer) { clearTimeout(insertSoundTimer); insertSoundTimer = null; }
    if (flyEndTimer) { clearTimeout(flyEndTimer); flyEndTimer = null; }
    if (completeTransitionTimer) { clearTimeout(completeTransitionTimer); completeTransitionTimer = null; }
    if (completeCardTimer) { clearTimeout(completeCardTimer); completeCardTimer = null; }
    if (summonHudTimers.length > 0) {
      summonHudTimers.forEach((tid) => clearTimeout(tid));
      summonHudTimers = [];
    }
    if (typeof stopKTouchStandbyRing === "function") stopKTouchStandbyRing();
    if (typeof stopKTouchTouchChime === "function") stopKTouchTouchChime();
    if (driver3D && driver3D.cancelHardwareAnim) driver3D.cancelHardwareAnim();
    isActivatingComplete = false;
    if (stageCamera) stageCamera.classList.remove("cam-open", "cam-slam", "cam-climax");
    vfx.clearEffects();
    if (driver3D && driver3D.clearVFX3D) driver3D.clearVFX3D();
  }

  function updateStatusBar() {
    if (!formStatusBar) return;
    const isNeo = driverMode === "neo";
    formStatusBar.classList.remove("state-none", "state-decade", "state-rider", "state-complete");

    if (beltForm === "complete") {
      formStatusBar.classList.add("state-complete");
      if (statusFormName) statusFormName.textContent = isNeo ? "DECADE COMPLETE 21" : "DECADE COMPLETE";
      if (statusSubBadge) statusSubBadge.textContent = isNeo ? "品红神主 21" : "白帝神主";
      if (statusCardThumb) {
        statusCardThumb.src = isNeo ? NEO_KTOUCH_CARD_THUMB_URL : "assets/thumbs/045_DECADE_神主牌.jpg";
        statusCardThumb.classList.remove("hidden");
      }
      if (statusEmptySigil) statusEmptySigil.classList.add("hidden");
    } else if (activeFormState.form === "decade") {
      formStatusBar.classList.add("state-decade");
      if (statusFormName) statusFormName.textContent = (activeFormState.card && activeFormState.card.cardName) || (isNeo ? "NEO DECADE" : "DECADE");
      if (statusSubBadge) statusSubBadge.textContent = isNeo ? "品红帝骑" : "白帝帝骑";
      if (statusCardThumb) {
        statusCardThumb.src = (activeFormState.card && activeFormState.card.thumb) || "assets/thumbs/032_DECADE.jpg";
        statusCardThumb.classList.remove("hidden");
      }
      if (statusEmptySigil) statusEmptySigil.classList.add("hidden");
    } else if (activeFormState.form === "rider") {
      formStatusBar.classList.add("state-rider");
      if (statusFormName) statusFormName.textContent = (activeFormState.card && activeFormState.card.cardName) || activeFormState.riderKey || "RIDER";
      if (statusSubBadge) statusSubBadge.textContent = activeFormState.riderKey || "假面驾驭";
      if (statusCardThumb && activeFormState.card && activeFormState.card.thumb) {
        statusCardThumb.src = activeFormState.card.thumb;
        statusCardThumb.classList.remove("hidden");
      }
      if (statusEmptySigil) statusEmptySigil.classList.add("hidden");
    } else {
      formStatusBar.classList.add("state-none");
      if (statusFormName) statusFormName.textContent = "NONE";
      if (statusSubBadge) statusSubBadge.textContent = "未变身";
      if (statusCardThumb) statusCardThumb.classList.add("hidden");
      if (statusEmptySigil) statusEmptySigil.classList.remove("hidden");
    }

    if (statusRuleBadge) {
      statusRuleBadge.textContent = useCustomBooker ? "自定卡盒" : "剧情卡盒";
      statusRuleBadge.classList.toggle("is-custom", useCustomBooker);
    }
    if (customDeckDot) {
      customDeckDot.classList.toggle("hidden", !useCustomBooker);
    }
  }

  function updateHUD() {
    updateStatusBar();

    if (beltForm === "complete") {
      setOpenProgress(0);
      if (holsterCardState === "inserted" && holsterInsertedCard) {
        document.documentElement.style.setProperty("--core-color", holsterInsertedCard.coreColor || "#e6005c");
      } else if (holsterCardState === "triggered" && holsterTriggeredCard) {
        document.documentElement.style.setProperty("--core-color", holsterTriggeredCard.coreColor || "#e6005c");
      } else {
        document.documentElement.style.setProperty("--core-color", driverMode === "neo" ? "#f01070" : "#e6005c");
      }
      requestAnimationFrame(syncVFXOrigin);
      return;
    }

    if (currentState === STATE.IDLE) {
      setOpenProgress(0);
    } else if (currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED) {
      setOpenProgress(1);
    } else if (currentState === STATE.TRANSFORMED) {
      setOpenProgress(0);
    }

    const isOpenState = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED;
    if (stageCamera) stageCamera.classList.toggle("is-open", isOpenState);

    if (driver3D) {
      const cardForState = currentState === STATE.CARD_INSERTED ? insertedCard : transformedCard;
      driver3D.setState(currentState, cardForState);
    }

    if (transformedCard) {
      document.documentElement.style.setProperty("--core-color", transformedCard.coreColor || "#e6005c");
    } else if (activeFormState.card) {
      document.documentElement.style.setProperty("--core-color", activeFormState.card.coreColor || "#e6005c");
    } else {
      document.documentElement.style.setProperty("--core-color", "#00e89d");
    }

    requestAnimationFrame(syncVFXOrigin);
  }

  // =========================================================
  // CARD CLASSIFICATION HELPERS & DRAWER STATE MACHINE
  // =========================================================
  const ERA_CONFIGS = [
    { key: "showa", title: "昭和", kicker: "SHOWA ERA", desc: "1号 ～ BLACK RX · 昭和骑士传奇卡组", accent: "#ef4444" },
    { key: "heisei2", title: "新十年", kicker: "HEISEI PHASE II", desc: "W ～ ZI-O · 平成新十年骑士卡组", accent: "#00f0c8" },
    { key: "heisei1", title: "旧十年", kicker: "HEISEI PHASE I", desc: "KUUGA ～ KIVA · 平成旧十年骑士卡组", accent: "#fbbf24" },
    { key: "reiwa", title: "令和", kicker: "REIWA ERA", desc: "ZERO-ONE · ZERO-TWO · 令和骑士卡组", accent: "#bef264" },
    { key: "decade", title: "帝骑", kicker: "KAMEN RIDER DECADE", desc: "假面骑士帝骑专属全系卡片", accent: "#e6005c" }
  ];

  const CARD_TYPE_CONFIGS = [
    {
      key: "kamen",
      zh: "角色卡",
      en: "KAMEN RIDE",
      desc: "骑士变身角色卡与最终形态角色卡",
      accent: "#e6005c",
      match: (c) => c.prefixType === "kamen"
    },
    {
      key: "form",
      zh: "形态卡",
      en: "FORM / FINAL FORM RIDE",
      desc: "形态转换卡与最终形态驾驭卡",
      accent: "#38bdf8",
      match: (c) => c.prefixType === "form" || c.prefixType === "ffr"
    },
    {
      key: "attack",
      zh: "攻击卡",
      en: "ATTACK RIDE",
      desc: "专属武装技能与特殊攻击卡",
      accent: "#f59e0b",
      match: (c) => c.prefixType === "attack"
    },
    {
      key: "far",
      zh: "最终攻击卡",
      en: "FINAL ATTACK RIDE",
      desc: "最终必杀技与合体必杀卡",
      accent: "#00f0c8",
      match: (c) => c.prefixType === "far" || c.prefixType === "fkaf"
    }
  ];

  function isCompletePanelCard(card) {
    return Boolean(card && (card.index === 45 || (card.cardName && card.cardName.includes("神主牌"))));
  }

  function isAttackCategoryCard(card) {
    if (!card) return false;
    return card.prefixType === "attack" || card.prefixType === "far" || card.prefixType === "fkaf";
  }

  function isRoleCategoryCard(card) {
    if (!card || isCompletePanelCard(card)) return false;
    return card.prefixType === "kamen" || card.prefixType === "form" || card.prefixType === "ffr";
  }

  function isCardBlockedInComplete(card, { bypassCustom = false } = {}) {
    if (beltForm !== "complete" || !card) return false;
    if (bypassCustom) return false;
    return (card.prefixType === "kamen" || card.prefixType === "form") && !isCompletePanelCard(card);
  }

  function getCardByIndex(idx) {
    return allCards.find((c) => c.index === idx) || null;
  }

  function getCardById(id) {
    return allCards.find((c) => c.id === id) || null;
  }

  // Unified Panel / Drawer State
  // mode: "booker_split" | "deck_builder" | "all_hub" | "all_era" | "all_rider" | "all_type" | "all_preview"
  const drawerState = {
    open: false,
    mode: "booker_split",
    bookerShowAllBase: false,
    era: null,
    rider: null,
    cardType: null,
    previewCardId: null,
    // Custom Deck Builder split state (Left = Role cards, Right = Attack cards only)
    builderRoleEra: "all",
    builderAttackEra: "all",
    draftRoleIds: [],
    draftAttackIds: []
  };

  let ghostClickGuardUntil = 0;
  let panelUnlockTimer = null;

  function suppressNextGhostClicks(ms = 420) {
    ghostClickGuardUntil = Math.max(ghostClickGuardUntil, performance.now() + ms);
  }

  document.addEventListener("click", (e) => {
    if (performance.now() < ghostClickGuardUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  function setLeftPanelCovered(covered) {
    if (panelUnlockTimer) {
      clearTimeout(panelUnlockTimer);
      panelUnlockTimer = null;
    }
    if (covered) {
      document.body.classList.add("left-panel-open");
    } else {
      // Delay unlocking top-left HUD slightly so any trailing mobile touch/click event cannot pierce through!
      panelUnlockTimer = setTimeout(() => {
        document.body.classList.remove("left-panel-open");
        panelUnlockTimer = null;
      }, 360);
    }
  }

  /**
   * Bind short-click (stage hovering card for manual flip + drag-down)
   * AND long-press during card selection (>= 360ms -> auto rotate & insert into slot!).
   */
  function bindCardSelectGesture(el, onShortSelect, onLongSelect) {
    let pressTimer = null;
    let longFired = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let activePid = null;

    const cancelPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      el.classList.remove("is-pressing");
      activePid = null;
    };

    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.stopPropagation();
      activePid = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
      longFired = false;
      el.classList.add("is-pressing");
      pressTimer = setTimeout(() => {
        pressTimer = null;
        if (!moved) {
          longFired = true;
          el.classList.remove("is-pressing");
          suppressNextGhostClicks(520);
          onLongSelect();
        }
      }, 360);
    });

    el.addEventListener("pointermove", (e) => {
      if (activePid === null || e.pointerId !== activePid) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
        moved = true;
        cancelPress();
      }
    });

    el.addEventListener("pointerup", (e) => {
      if (activePid === null || e.pointerId !== activePid) return;
      const wasLong = longFired;
      const wasMoved = moved;
      cancelPress();
      if (!wasLong && !wasMoved) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextGhostClicks(440);
        onShortSelect();
      } else if (wasLong) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextGhostClicks(440);
      }
    });

    el.addEventListener("touchend", (e) => {
      if (!moved) {
        e.preventDefault();
      }
    }, { passive: false });

    el.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    el.addEventListener("pointercancel", cancelPress);
    el.addEventListener("pointerleave", () => {
      if (activePid !== null && !longFired) {
        cancelPress();
      }
    });
    // Support keyboard Enter/Space accessibility cleanly without double-firing pointer taps
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onShortSelect();
      }
    });
  }

  function positionBookerEmergedCard() {
    if (!bookerEmergedVisible || !bookerEmergedCardBtn) return;
    if (driver3D && driver3D.getRideBookerScreenPos) {
      const p = driver3D.getRideBookerScreenPos();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const rawX = p.visible ? p.x + 18 : vw * 0.78;
      const rawY = p.visible ? p.y - 36 : vh * 0.5;
      const x = Math.max(120, Math.min(vw - 88, rawX));
      const y = Math.max(130, Math.min(vh - 110, rawY));
      bookerEmergedCardBtn.style.left = `${x.toFixed(1)}px`;
      bookerEmergedCardBtn.style.top = `${y.toFixed(1)}px`;
    }
    emergedTrackRafId = requestAnimationFrame(positionBookerEmergedCard);
  }

  function showBookerEmergedCard() {
    if (!bookerEmergedCardBtn) return;
    closeDrawer();
    bookerEmergedVisible = true;
    bookerEmergedCardBtn.classList.remove("hidden");
    if (emergedTrackRafId) cancelAnimationFrame(emergedTrackRafId);
    positionBookerEmergedCard();
  }

  function hideBookerEmergedCard() {
    bookerEmergedVisible = false;
    if (emergedTrackRafId) {
      cancelAnimationFrame(emergedTrackRafId);
      emergedTrackRafId = null;
    }
    if (bookerEmergedCardBtn) bookerEmergedCardBtn.classList.add("hidden");
  }

  function openBookerSmartDrawer() {
    hideBookerEmergedCard();
    drawerState.open = true;
    drawerState.mode = "booker_split";
    drawerState.bookerShowAllBase = false;
    setLeftPanelCovered(true);
    if (btnAllCards) btnAllCards.classList.remove("active");
    if (pickerOverlay) pickerOverlay.classList.add("hidden");
    if (splitPanelsLayer) splitPanelsLayer.classList.remove("hidden");
    renderDrawer();
  }

  function openAllCardsHub() {
    hideBookerEmergedCard();
    if (drawerState.open && drawerState.mode !== "booker_split") {
      closeDrawer();
      return;
    }
    drawerState.open = true;
    drawerState.mode = "all_hub";
    drawerState.era = null;
    drawerState.rider = null;
    drawerState.cardType = null;
    drawerState.previewCardId = null;
    setLeftPanelCovered(true);
    if (btnAllCards) btnAllCards.classList.add("active");
    if (splitPanelsLayer) splitPanelsLayer.classList.add("hidden");
    if (pickerOverlay) pickerOverlay.classList.remove("hidden");
    renderDrawer();
  }

  function openCustomDeckBuilder() {
    hideBookerEmergedCard();
    drawerState.open = true;
    drawerState.mode = "deck_builder";
    drawerState.builderRoleEra = "all";
    drawerState.builderAttackEra = "all";
    drawerState.draftRoleIds = [...customDeck.roleIds];
    drawerState.draftAttackIds = [...customDeck.attackIds];
    setLeftPanelCovered(true);
    if (btnAllCards) btnAllCards.classList.add("active");
    if (pickerOverlay) pickerOverlay.classList.add("hidden");
    if (splitPanelsLayer) splitPanelsLayer.classList.remove("hidden");
    renderDrawer();
  }

  function closeDrawer() {
    drawerState.open = false;
    drawerState.bookerShowAllBase = false;
    setLeftPanelCovered(false);
    if (btnAllCards) btnAllCards.classList.remove("active");
    if (pickerOverlay) pickerOverlay.classList.add("hidden");
    if (pickerPanel) pickerPanel.classList.remove("is-wide-drawer");
    if (splitPanelsLayer) splitPanelsLayer.classList.add("hidden");
    if (splitLeftPanel) splitLeftPanel.classList.add("hidden");
    if (splitRightPanel) splitRightPanel.classList.add("hidden");
    if (builderActionBar) builderActionBar.classList.add("hidden");
  }

  function goDrawerBack() {
    if (!drawerState.open) return;
    if (drawerState.mode === "all_preview") {
      drawerState.mode = "all_type";
      drawerState.cardType = null;
      drawerState.previewCardId = null;
    } else if (drawerState.mode === "all_type") {
      if (drawerState.era === "decade") {
        drawerState.mode = "all_era";
        drawerState.era = null;
      } else {
        drawerState.mode = "all_rider";
        drawerState.rider = null;
      }
    } else if (drawerState.mode === "all_rider") {
      drawerState.mode = "all_era";
      drawerState.era = null;
    } else if (drawerState.mode === "all_era" || drawerState.mode === "deck_builder") {
      drawerState.mode = "all_hub";
      drawerState.era = null;
      drawerState.rider = null;
      drawerState.cardType = null;
    }
    renderDrawer();
  }

  function getCardsForAllCardsSelection(typeKeyOverride = null) {
    let list = allCards.filter((c) => c.category === drawerState.era);
    if (drawerState.era !== "decade" && drawerState.rider) {
      list = list.filter((c) => c.shortRider === drawerState.rider);
    }
    const tk = typeKeyOverride !== null ? typeKeyOverride : drawerState.cardType;
    if (tk) {
      const cfg = CARD_TYPE_CONFIGS.find((t) => t.key === tk);
      if (cfg) list = list.filter(cfg.match);
    }
    return list;
  }

  function getSmartBookerColumns() {
    // 1. Custom Saved Loadout Mode: unrestricted!
    if (useCustomBooker) {
      const leftCards = customDeck.roleIds.map(getCardById).filter(Boolean);
      const rightCards = customDeck.attackIds.map(getCardById).filter(Boolean);
      return {
        isCustom: true,
        breadcrumb: "卡盒 · 自定义方案（无变身限制）",
        bannerText: `已启用自定义卡盒（角色 ${leftCards.length} · 攻击 ${rightCards.length}），不受剧情限制`,
        leftTitle: "自定义角色卡",
        rightTitle: "自定义攻击卡",
        leftEmpty: "左侧未配置角色卡 · 可点击「配置」添加",
        rightEmpty: "右侧未配置攻击卡 · 可点击「配置」添加",
        leftCards,
        rightCards
      };
    }

    const isNeo = driverMode === "neo";
    const eraKey = isNeo ? "heisei2" : "heisei1";
    const eraLabel = isNeo ? "新十年品红卡池" : "旧十年白帝卡池";

    // 2. Complete Form Mode
    if (beltForm === "complete") {
      const pool = allCards.filter((c) => c.category === "decade" || c.category === eraKey);
      const leftCards = pool.filter((c) => c.prefixType === "ffr");
      const rightCards = pool.filter((c) => isAttackCategoryCard(c));
      return {
        isCustom: false,
        breadcrumb: isNeo ? "卡盒 · 神主 21（新十年+帝骑）" : "卡盒 · 神主形态（旧十年+帝骑）",
        bannerText: "神主模式右腰驱动器：可选当前时代最终形态驾驭与攻击 / 必杀卡",
        leftTitle: "最终形态驾驭",
        rightTitle: "攻击 / 最终攻击卡",
        leftEmpty: "暂无最终形态驾驭卡",
        rightEmpty: "暂无攻击卡",
        leftCards,
        rightCards
      };
    }

    // 3. Base Form: Initial state NONE -> ONLY DECADE initial card!
    if (activeFormState.form === "none") {
      const decadeBase = getCardByIndex(DECADE_BASE_INDEX);
      return {
        isCustom: false,
        breadcrumb: `卡盒 · 状态 NONE（${isNeo ? "品红基础" : "白帝基础"}）`,
        bannerText: "初始状态仅可变身 DECADE，或点击左上角「神主终端」变身神主形态",
        leftTitle: "可选初始变身",
        rightTitle: "形态转换 / 攻击卡",
        leftEmpty: "未找到 DECADE 卡片",
        rightEmpty: "变身 DECADE 初始形态后，再次拉开握把即可解锁骑士驾驭与攻击卡",
        leftCards: decadeBase ? [decadeBase] : [],
        rightCards: []
      };
    }

    // 4. Base Form: Transformed into DECADE -> Left: Era's base Riders; Right: Decade's usable form/attack/finisher cards
    if (activeFormState.form === "decade") {
      const baseIndices = isNeo ? NEO_BASE_RIDER_INDICES : CLASSIC_BASE_RIDER_INDICES;
      const leftCards = baseIndices.map(getCardByIndex).filter(Boolean);
      const rightCards = allCards.filter((c) =>
        c.category === "decade" &&
        c.index !== DECADE_BASE_INDEX &&
        c.index !== 33 &&
        !isCompletePanelCard(c)
      );
      return {
        isCustom: false,
        breadcrumb: `卡盒 · DECADE（${eraLabel}）`,
        bannerText: isNeo
          ? "品红基础态：左侧为新十年骑士初始形态，右侧为帝骑技能与形态卡"
          : "白帝基础态：左侧为旧十年骑士初始形态，右侧为帝骑技能与形态卡",
        leftTitle: isNeo ? "新十年骑士初始形态" : "旧十年骑士初始形态",
        rightTitle: "可用形态转换与攻击卡",
        leftEmpty: "暂无可选骑士",
        rightEmpty: "暂无可用技能卡",
        leftCards,
        rightCards
      };
    }

    // 5. Base Form: Transformed into a specific Rider -> default to that Rider's series, with toggle to switch back to all base forms of current driver!
    const riderKey = activeFormState.riderKey;
    const riderSeries = allCards.filter((c) => c.shortRider === riderKey);
    const showingAllBase = Boolean(drawerState.bookerShowAllBase);
    const baseIndices = isNeo ? NEO_BASE_RIDER_INDICES : CLASSIC_BASE_RIDER_INDICES;
    const leftCards = showingAllBase
      ? [DECADE_BASE_INDEX, ...baseIndices].map(getCardByIndex).filter(Boolean)
      : riderSeries.filter((c) => isRoleCategoryCard(c));
    const rightCards = riderSeries.filter((c) => isAttackCategoryCard(c));
    return {
      isCustom: false,
      canToggleAllBase: true,
      showingAllBase,
      breadcrumb: showingAllBase
        ? `卡盒 · 所有基础形态（${eraLabel}）`
        : `卡盒 · ${riderKey} 专属系列`,
      bannerText: showingAllBase
        ? `当前已变身 ${riderKey}：可直接切换当前驱动器所有骑士基础形态`
        : `当前已变身 ${riderKey}：默认显示该骑士系列，可点「所有基础」切换其他骑士`,
      leftTitle: showingAllBase ? (isNeo ? "品红所有基础" : "白帝所有基础") : "角色 / 形态卡",
      rightTitle: "攻击 / 最终攻击卡",
      leftEmpty: "该骑士暂无形态卡",
      rightEmpty: "该骑士暂无攻击卡",
      leftCards,
      rightCards
    };
  }

  function createCompactCardItem(card, { onClick, ctaLabel = "选择", locked = false } = {}) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `picker-card-item${locked ? " complete-locked" : ""}`;
    item.dataset.cardId = card.id;
    item.innerHTML = `
      <img src="${card.thumb}" alt="${card.cardName}" loading="lazy" />
      <span class="picker-card-item-info">
        <strong class="picker-card-item-name">${card.cardName}</strong>
        <span class="picker-card-item-sub">${card.typeLabel}</span>
      </span>
      <span class="picker-card-item-cta">${ctaLabel}</span>
    `;
    item.addEventListener("click", () => onClick(card));
    return item;
  }

  function renderDrawer() {
    if (!pickerBody || !pickerBreadcrumb || !pickerBackBtn) return;

    const mode = drawerState.mode;
    const isWide = mode === "booker_smart" || mode === "all_preview" || mode === "deck_builder";
    if (pickerPanel) {
      pickerPanel.classList.toggle("is-wide-drawer", isWide);
    }

    const showBack = mode === "all_era" || mode === "all_rider" || mode === "all_type" || mode === "all_preview" || mode === "deck_builder";
    pickerBackBtn.classList.toggle("hidden", !showBack);

    pickerBody.innerHTML = "";

    if (mode === "booker_split") {
      if (pickerOverlay) pickerOverlay.classList.add("hidden");
      if (splitPanelsLayer) splitPanelsLayer.classList.remove("hidden");
      if (builderActionBar) builderActionBar.classList.add("hidden");

      const spec = getSmartBookerColumns();
      const source = spec.isCustom ? "custom_booker" : "smart_booker";

      const renderPureSide = (panelEl, title, cards, isLeft) => {
        if (!panelEl) return;
        panelEl.classList.remove("is-builder", "compact-col");
        const keepForBaseToggle = Boolean(isLeft && spec.canToggleAllBase);
        if ((!cards || cards.length === 0) && !keepForBaseToggle) {
          panelEl.classList.add("hidden");
          panelEl.innerHTML = "";
          return;
        }
        panelEl.classList.remove("hidden");
        if (cards && cards.length <= 3 && !spec.showingAllBase) panelEl.classList.add("compact-col");
        panelEl.innerHTML = "";

        const head = document.createElement("div");
        head.className = "split-panel-head";
        const titleEl = document.createElement("span");
        titleEl.className = "split-panel-title";
        titleEl.textContent = title;
        head.appendChild(titleEl);

        const actions = document.createElement("div");
        actions.className = "split-panel-actions";
        if (isLeft && spec.isCustom) {
          const ruleBtn = document.createElement("button");
          ruleBtn.type = "button";
          ruleBtn.className = "banner-mini-btn";
          ruleBtn.textContent = "剧情";
          ruleBtn.title = "切回剧情卡盒规则";
          ruleBtn.addEventListener("click", () => {
            useCustomBooker = false;
            saveCustomDeckState();
            prewarmActiveBookerCards({ delayMs: 250 });
            updateStatusBar();
            renderDrawer();
          });
          actions.appendChild(ruleBtn);
        } else if (keepForBaseToggle) {
          const baseToggleBtn = document.createElement("button");
          baseToggleBtn.type = "button";
          baseToggleBtn.id = "booker-toggle-all-base";
          baseToggleBtn.className = "banner-mini-btn";
          baseToggleBtn.textContent = spec.showingAllBase ? "当前角色" : "所有基础";
          baseToggleBtn.title = spec.showingAllBase
            ? "返回当前变身角色的专属形态卡"
            : "切换回选择当前驱动器所有骑士基础形态";
          if (spec.showingAllBase) {
            baseToggleBtn.style.borderColor = "#00f0c8";
            baseToggleBtn.style.color = "#00f0c8";
          }
          baseToggleBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            drawerState.bookerShowAllBase = !drawerState.bookerShowAllBase;
            renderDrawer();
          });
          actions.appendChild(baseToggleBtn);
        }
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "split-mini-close";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", closeDrawer);
        actions.appendChild(closeBtn);
        head.appendChild(actions);
        panelEl.appendChild(head);

        const grid = document.createElement("div");
        grid.className = "pure-card-grid";
        (cards || []).forEach((card) => {
          const tile = document.createElement("button");
          tile.type = "button";
          tile.className = "pure-card-tile";
          tile.dataset.cardId = card.id;
          tile.title = card.cardName;
          tile.innerHTML = `<img src="${card.thumb}" alt="${card.cardName}" loading="lazy" />`;
          bindCardSelectGesture(
            tile,
            () => handleConcreteCardSelect(card, { source, autoInsert: false }),
            () => handleConcreteCardSelect(card, { source, autoInsert: true })
          );
          grid.appendChild(tile);
        });
        panelEl.appendChild(grid);
      };

      const leftHeading = spec.isCustom
        ? "角色卡"
        : (activeFormState.form === "none"
          ? "变身"
          : (beltForm === "complete"
            ? "最终形态"
            : (spec.canToggleAllBase && spec.showingAllBase ? "基础形态" : "骑士")));
      renderPureSide(splitLeftPanel, leftHeading, spec.leftCards, true);
      renderPureSide(splitRightPanel, spec.isCustom ? "攻击卡" : "攻击 / 形态", spec.rightCards, false);
      return;
    }

    // =======================================================
    // MODE C: Custom Deck Configurator (Screen-Left Role / Screen-Right Attack ONLY)
    // =======================================================
    if (mode === "deck_builder") {
      if (pickerOverlay) pickerOverlay.classList.add("hidden");
      if (splitPanelsLayer) splitPanelsLayer.classList.remove("hidden");
      if (splitLeftPanel) {
        splitLeftPanel.classList.remove("hidden", "compact-col");
        splitLeftPanel.classList.add("is-builder");
      }
      if (splitRightPanel) {
        splitRightPanel.classList.remove("hidden", "compact-col");
        splitRightPanel.classList.add("is-builder");
      }
      if (builderActionBar) builderActionBar.classList.remove("hidden");

      const renderBuilderSide = (panelEl, kind) => {
        if (!panelEl) return;
        const isAttack = kind === "attack";
        const selectedIds = isAttack ? drawerState.draftAttackIds : drawerState.draftRoleIds;
        const activeEra = isAttack ? drawerState.builderAttackEra : drawerState.builderRoleEra;

        panelEl.innerHTML = "";
        const head = document.createElement("div");
        head.className = "split-panel-head";
        head.innerHTML = `
          <span class="split-panel-title">${isAttack ? "攻击卡（仅攻击卡）" : "角色卡"} · ${selectedIds.length}</span>
        `;
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "split-mini-close";
        closeBtn.textContent = "✕";
        closeBtn.addEventListener("click", closeDrawer);
        head.appendChild(closeBtn);
        panelEl.appendChild(head);

        if (selectedIds.length > 0) {
          const strip = document.createElement("div");
          strip.className = "builder-picked-strip";
          selectedIds.forEach((cid) => {
            const c = getCardById(cid);
            if (!c) return;
            const b = document.createElement("button");
            b.type = "button";
            b.className = "builder-picked-thumb";
            b.title = `移除 ${c.cardName}`;
            b.innerHTML = `<img src="${c.thumb}" alt="${c.cardName}" />`;
            b.addEventListener("click", () => {
              if (isAttack) {
                drawerState.draftAttackIds = drawerState.draftAttackIds.filter((x) => x !== cid);
              } else {
                drawerState.draftRoleIds = drawerState.draftRoleIds.filter((x) => x !== cid);
              }
              renderDrawer();
            });
            strip.appendChild(b);
          });
          panelEl.appendChild(strip);
        }

        const eras = isAttack
          ? [
              { key: "all", label: "全部" },
              { key: "decade", label: "帝骑" },
              { key: "heisei1", label: "旧十" },
              { key: "heisei2", label: "新十" }
            ]
          : [
              { key: "all", label: "全部" },
              { key: "decade", label: "帝骑" },
              { key: "heisei1", label: "旧十" },
              { key: "heisei2", label: "新十" },
              { key: "showa", label: "昭和" }
            ];
        const pills = document.createElement("div");
        pills.className = "builder-era-pills";
        eras.forEach((ef) => {
          const p = document.createElement("button");
          p.type = "button";
          p.className = `builder-era-pill${activeEra === ef.key ? " active" : ""}`;
          p.textContent = ef.label;
          p.addEventListener("click", () => {
            if (isAttack) drawerState.builderAttackEra = ef.key;
            else drawerState.builderRoleEra = ef.key;
            renderDrawer();
          });
          pills.appendChild(p);
        });
        panelEl.appendChild(pills);

        const pool = allCards.filter((c) => {
          if (activeEra !== "all" && c.category !== activeEra) return false;
          return isAttack ? isAttackCategoryCard(c) : isRoleCategoryCard(c);
        });

        const grid = document.createElement("div");
        grid.className = "pure-card-grid";
        pool.forEach((card) => {
          const inDeck = selectedIds.includes(card.id);
          const tile = document.createElement("button");
          tile.type = "button";
          tile.className = `pure-card-tile${inDeck ? " is-selected-slot" : ""}`;
          tile.dataset.cardId = card.id;
          tile.title = card.cardName;
          tile.innerHTML = `<img src="${card.thumb}" alt="${card.cardName}" loading="lazy" />${inDeck ? '<span class="pure-card-check">✓</span>' : ""}`;
          tile.addEventListener("click", () => {
            if (isAttack) {
              if (!isAttackCategoryCard(card)) return;
              if (drawerState.draftAttackIds.includes(card.id)) {
                drawerState.draftAttackIds = drawerState.draftAttackIds.filter((x) => x !== card.id);
              } else {
                drawerState.draftAttackIds.push(card.id);
              }
            } else {
              if (!isRoleCategoryCard(card)) return;
              if (drawerState.draftRoleIds.includes(card.id)) {
                drawerState.draftRoleIds = drawerState.draftRoleIds.filter((x) => x !== card.id);
              } else {
                drawerState.draftRoleIds.push(card.id);
              }
            }
            renderDrawer();
          });
          grid.appendChild(tile);
        });
        panelEl.appendChild(grid);
      };

      renderBuilderSide(splitLeftPanel, "role");
      renderBuilderSide(splitRightPanel, "attack");

      if (builderActionBar) {
        builderActionBar.innerHTML = "";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.id = "builder-btn-save";
        saveBtn.className = "builder-save-btn";
        saveBtn.textContent = `保存并启用（左 ${drawerState.draftRoleIds.length} · 右 ${drawerState.draftAttackIds.length}）`;
        saveBtn.addEventListener("click", () => {
          if (drawerState.draftRoleIds.length === 0 && drawerState.draftAttackIds.length === 0) {
            playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.7);
            setAnnouncement("EMPTY DECK", "请至少在左侧或右侧选择一张卡片！");
            return;
          }
          customDeck = {
            roleIds: [...drawerState.draftRoleIds],
            attackIds: [...drawerState.draftAttackIds]
          };
          useCustomBooker = true;
          saveCustomDeckState();
          updateStatusBar();
          closeDrawer();
          prewarmActiveBookerCards({ delayMs: 200 });
          setAnnouncement("CUSTOM DECK", `自定义方案已启用（左 ${customDeck.roleIds.length} · 右 ${customDeck.attackIds.length}）· 已定向预热卡盒`);
        });

        const restoreBtn = document.createElement("button");
        restoreBtn.type = "button";
        restoreBtn.id = "builder-btn-restore";
        restoreBtn.className = "builder-sec-btn";
        restoreBtn.textContent = "切回剧情规则";
        restoreBtn.addEventListener("click", () => {
          useCustomBooker = false;
          saveCustomDeckState();
          updateStatusBar();
          closeDrawer();
          prewarmActiveBookerCards({ delayMs: 250 });
          setAnnouncement("BOOKER MODE", "已恢复默认剧情卡盒规则");
        });

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "builder-sec-btn";
        clearBtn.textContent = "清空";
        clearBtn.addEventListener("click", () => {
          drawerState.draftRoleIds = [];
          drawerState.draftAttackIds = [];
          renderDrawer();
        });

        builderActionBar.appendChild(saveBtn);
        builderActionBar.appendChild(restoreBtn);
        builderActionBar.appendChild(clearBtn);
      }
      return;
    }

    // Modes below use the Left-Docked "所有卡片" Drawer
    if (splitPanelsLayer) splitPanelsLayer.classList.add("hidden");
    if (pickerOverlay) pickerOverlay.classList.remove("hidden");

    // =======================================================
    // MODE B: "所有卡片" 2-Option Hub (选择卡片 / 配置卡盒)
    // =======================================================
    if (mode === "all_hub") {
      pickerBreadcrumb.textContent = "所有卡片 · 选择功能";

      const hub = document.createElement("div");
      hub.className = "allcards-hub-grid";

      const btnBrowse = document.createElement("button");
      btnBrowse.type = "button";
      btnBrowse.className = "hub-option-card";
      btnBrowse.id = "hub-btn-select-cards";
      btnBrowse.style.setProperty("--hub-accent", "#00f0c8");
      btnBrowse.innerHTML = `
        <span class="hub-option-kicker">ALL 131 CARDS · FREE PICK</span>
        <strong class="hub-option-title">选择卡片</strong>
        <span class="hub-option-desc">按 昭和 / 新十年 / 旧十年 / 令和 / 帝骑 完整分类自由浏览全部卡片</span>
      `;
      btnBrowse.addEventListener("click", () => {
        drawerState.mode = "all_era";
        renderDrawer();
      });

      const btnConfig = document.createElement("button");
      btnConfig.type = "button";
      btnConfig.className = "hub-option-card";
      btnConfig.id = "hub-btn-config-booker";
      btnConfig.style.setProperty("--hub-accent", "#e6005c");
      btnConfig.innerHTML = `
        <span class="hub-option-kicker">CUSTOM RIDE BOOKER LOADOUT</span>
        <strong class="hub-option-title">配置卡盒${useCustomBooker ? "（当前已启用）" : ""}</strong>
        <span class="hub-option-desc">左屏选角色卡、右屏选攻击卡自由组合，保存后不受卡盒变身限制</span>
      `;
      btnConfig.addEventListener("click", () => {
        openCustomDeckBuilder();
      });

      hub.appendChild(btnBrowse);
      hub.appendChild(btnConfig);
      pickerBody.appendChild(hub);
      return;
    }

    // =======================================================
    // MODE D: All Cards 4-Level Hierarchical Browser (选择卡片)
    // =======================================================
    const eraCfg = ERA_CONFIGS.find((e) => e.key === drawerState.era);
    const typeCfg = CARD_TYPE_CONFIGS.find((t) => t.key === drawerState.cardType);
    const crumbs = ["所有卡片"];
    if (eraCfg) crumbs.push(eraCfg.title);
    if (drawerState.rider) crumbs.push(drawerState.rider);
    if (typeCfg) crumbs.push(typeCfg.zh);
    pickerBreadcrumb.textContent = crumbs.join(" / ");

    if (mode === "all_era") {
      const grid = document.createElement("div");
      grid.className = "picker-era-grid";
      ERA_CONFIGS.forEach((era) => {
        const count = allCards.filter((c) => c.category === era.key).length;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "picker-era-card";
        btn.dataset.era = era.key;
        btn.style.setProperty("--era-accent", era.accent);
        btn.innerHTML = `
          <span class="picker-era-kicker">${era.kicker}</span>
          <strong class="picker-era-title">${era.title}</strong>
          <span class="picker-era-desc">${era.desc}</span>
          <span class="picker-era-count">${count} 张卡片</span>
        `;
        btn.addEventListener("click", () => {
          drawerState.era = era.key;
          drawerState.rider = null;
          drawerState.cardType = null;
          drawerState.previewCardId = null;
          drawerState.mode = era.key === "decade" ? "all_type" : "all_rider";
          renderDrawer();
        });
        grid.appendChild(btn);
      });
      pickerBody.appendChild(grid);
      return;
    }

    if (mode === "all_rider") {
      const inEra = allCards.filter((c) => c.category === drawerState.era);
      const riderNames = [...new Set(inEra.map((c) => c.shortRider))];
      riderNames.sort((a, b) => {
        const ca = inEra.find((x) => x.shortRider === a);
        const cb = inEra.find((x) => x.shortRider === b);
        return (parseInt((ca && ca.eraNum) || "0", 10) || 0) - (parseInt((cb && cb.eraNum) || "0", 10) || 0);
      });

      const grid = document.createElement("div");
      grid.className = "picker-rider-grid";
      riderNames.forEach((riderName) => {
        const riderCards = inEra.filter((c) => c.shortRider === riderName);
        const rep = riderCards.find((c) => c.prefixType === "kamen") || riderCards[0];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "picker-rider-card";
        btn.dataset.rider = riderName;
        btn.style.setProperty("--rider-accent", (rep && rep.coreColor) || "#e6005c");
        btn.innerHTML = `
          <img class="picker-rider-thumb" src="${rep ? rep.thumb : "assets/thumbs/032_DECADE.jpg"}" alt="${riderName}" loading="lazy" />
          <span class="picker-rider-meta">
            <strong class="picker-rider-name">${riderName}</strong>
            <span class="picker-rider-count">${riderCards.length} 张卡片</span>
          </span>
        `;
        btn.addEventListener("click", () => {
          drawerState.rider = riderName;
          drawerState.cardType = null;
          drawerState.previewCardId = null;
          drawerState.mode = "all_type";
          renderDrawer();
        });
        grid.appendChild(btn);
      });
      pickerBody.appendChild(grid);
      return;
    }

    if (mode === "all_type") {
      const grid = document.createElement("div");
      grid.className = "picker-type-grid";
      CARD_TYPE_CONFIGS.forEach((tCfg) => {
        const matched = getCardsForAllCardsSelection(tCfg.key);
        const usableCount = matched.filter((c) => !isCardBlockedInComplete(c)).length;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "picker-type-card";
        btn.dataset.cardType = tCfg.key;
        btn.style.setProperty("--type-accent", tCfg.accent);
        btn.disabled = matched.length === 0;
        const subText = matched.length === 0
          ? "该角色暂无此类卡片"
          : (beltForm === "complete" && usableCount === 0
            ? `${matched.length} 张（神主右腰不可插）`
            : `${matched.length} 张 · ${tCfg.desc}`);
        btn.innerHTML = `
          <span class="picker-type-en">${tCfg.en}</span>
          <strong class="picker-type-zh">${tCfg.zh}</strong>
          <span class="picker-type-sub">${subText}</span>
        `;
        btn.addEventListener("click", () => {
          if (matched.length === 0) return;
          drawerState.cardType = tCfg.key;
          drawerState.previewCardId = matched[0].id;
          drawerState.mode = "all_preview";
          renderDrawer();
        });
        grid.appendChild(btn);
      });
      pickerBody.appendChild(grid);
      return;
    }

    if (mode === "all_preview") {
      const cards = getCardsForAllCardsSelection();
      if (cards.length === 0) {
        goDrawerBack();
        return;
      }
      const activePreview = cards.find((c) => c.id === drawerState.previewCardId) || cards[0];
      drawerState.previewCardId = activePreview.id;

      const layout = document.createElement("div");
      layout.className = "picker-preview-layout";

      const previewStage = document.createElement("div");
      previewStage.className = "picker-preview-stage";
      previewStage.innerHTML = `
        <div class="preview-card-box">
          <img id="picker-preview-img" src="${activePreview.thumb}" alt="${activePreview.cardName}" />
        </div>
        <div class="preview-card-meta">
          <span id="picker-preview-type" class="preview-type-badge">${activePreview.typeLabel}</span>
          <strong id="picker-preview-name" class="preview-card-title">${activePreview.cardName}</strong>
          <span class="preview-card-hint">点击右侧具体卡片即可悬浮至驱动器上方</span>
        </div>
      `;

      const listEl = document.createElement("div");
      listEl.className = "picker-card-list";

      const updatePreviewPanel = (card) => {
        drawerState.previewCardId = card.id;
        const imgEl = previewStage.querySelector("#picker-preview-img");
        const typeEl = previewStage.querySelector("#picker-preview-type");
        const nameEl = previewStage.querySelector("#picker-preview-name");
        if (imgEl) {
          imgEl.src = card.thumb;
          imgEl.alt = card.cardName;
        }
        if (typeEl) typeEl.textContent = card.typeLabel;
        if (nameEl) nameEl.textContent = card.cardName;
        listEl.querySelectorAll(".picker-card-item").forEach((item) => {
          item.classList.toggle("active-preview", item.dataset.cardId === card.id);
        });
      };

      cards.forEach((card) => {
        const blocked = isCardBlockedInComplete(card);
        const item = document.createElement("button");
        item.type = "button";
        item.className = `picker-card-item${card.id === activePreview.id ? " active-preview" : ""}${blocked ? " complete-locked" : ""}`;
        item.dataset.cardId = card.id;
        item.innerHTML = `
          <img src="${card.thumb}" alt="${card.cardName}" loading="lazy" />
          <span class="picker-card-item-info">
            <strong class="picker-card-item-name">${card.cardName}</strong>
            <span class="picker-card-item-sub">${card.typeLabel}</span>
          </span>
          <span class="picker-card-item-cta">${blocked ? "神主禁用" : "选择"}</span>
        `;
        item.addEventListener("mouseenter", () => updatePreviewPanel(card));
        item.addEventListener("focus", () => updatePreviewPanel(card));
        bindCardSelectGesture(
          item,
          () => handleConcreteCardSelect(card, { source: "all_cards", autoInsert: false }),
          () => handleConcreteCardSelect(card, { source: "all_cards", autoInsert: true })
        );
        listEl.appendChild(item);
      });

      layout.appendChild(previewStage);
      layout.appendChild(listEl);
      pickerBody.appendChild(layout);
    }
  }

  function handleConcreteCardSelect(card, { source = "smart_booker", autoInsert = false } = {}) {
    if (!card) return;
    if (isCompletePanelCard(card)) {
      closeDrawer();
      if (beltForm === "complete") {
        setAnnouncement("COMPLETE FORM", "已在神主完全形态中 · 可直接点选骑士纹章按 F 召唤最终形态");
        return;
      }
      insertCompletePanelCard(card);
      return;
    }

    const isCustom = source === "custom_booker";

    if (beltForm === "complete") {
      if (isCardBlockedInComplete(card, { bypassCustom: isCustom })) {
        playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.72);
        const blockedName = card.prefixType === "form" ? "FORM RIDE（形态驾驭）" : "KAMEN RIDE（假面驾驭）";
        setAnnouncement("HOLSTER LOCKED", `神主形态下右腰驱动器不可插入 ${blockedName} 卡 · 请选攻击 / 最终攻击 / 最终形态卡`);
        return;
      }
      closeDrawer();
      cancelChoreography();
      audio.warmupCore();
      getCardImage(card.thumb);
      if (driver3D) {
        if (driver3D.viewMode === "ktouch") {
          driver3D.setViewMode("driver");
        }
        if (autoInsert && driver3D.stageAndAutoInsertCard) {
          driver3D.stageAndAutoInsertCard(card, "holster");
        } else {
          driver3D.stageCardAboveDriver(card, "holster");
        }
      }
      if (!autoInsert) {
        setAnnouncement("CARD READY", `${card.cardName} · 点击卡片翻转，再手动下拉插入卡槽`);
      }
      return;
    }

    // Base Form: Ride Booker requires grips already open; All Cards free-pick smoothly auto-opens grips if closed!
    const isOpen = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED;
    if (!isOpen) {
      if (source === "all_cards") {
        closeDrawer();
        cancelChoreography();
        if (driver3D && driver3D.setKTouchOperating) driver3D.setKTouchOperating(false);
        audio.warmupCore();
        playBeltLatchOpenOnly();
        openBeltVisualOnly();
        setTimeout(() => {
          if (driver3D) {
            if (driver3D.viewMode === "ktouch") driver3D.setViewMode("driver");
            if (autoInsert && driver3D.stageAndAutoInsertCard) {
              driver3D.stageAndAutoInsertCard(card, "base");
            } else {
              driver3D.stageCardAboveDriver(card, "base");
            }
          }
          if (!autoInsert) {
            setAnnouncement("CARD READY", `${card.cardName} · 点击卡片旋转，再手动下拉插入卡槽`);
          }
        }, 180);
        return;
      }
      playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.72);
      setAnnouncement("NEED OPEN", "请先拉开驱动器握把后再选卡！");
      closeDrawer();
      return;
    }

    closeDrawer();
    cancelChoreography();
    if (driver3D && driver3D.setKTouchOperating) driver3D.setKTouchOperating(false);
    audio.warmupCore();
    getCardImage(card.thumb);

    insertedCard = null;
    currentState = STATE.OPENED;
    if (driver3D) {
      if (driver3D.viewMode === "ktouch") {
        driver3D.setViewMode("driver");
      }
      if (autoInsert && driver3D.stageAndAutoInsertCard) {
        driver3D.stageAndAutoInsertCard(card, "base");
      } else {
        driver3D.stageCardAboveDriver(card, "base");
      }
    }
    if (!autoInsert) {
      setAnnouncement("CARD READY", `${card.cardName} · 点击卡片旋转，再手动下拉插入卡槽`);
    }
    updateHUD();
  }

  function handleStagedCardSlotted(card, target) {
    if (!card) return;
    const cardImg = getCardImage(card.thumb);
    if (stageHoverPill) stageHoverPill.classList.add("hidden");

    const prevCard = activeFormState.card || null;
    const cinemaMeta = (vfxQuality === "cinema" && driver3D && driver3D.getVFXCinemaMeta)
      ? driver3D.getVFXCinemaMeta(card)
      : null;
    const insertCol = (cinemaMeta && cinemaMeta.accentColor) || card.coreColor || "#00f0c8";
    const insertMeta = cinemaMeta && cinemaMeta.isCustom
      ? { ...card, _cinemaCustom: true, _cinemaColor: cinemaMeta.accentColor }
      : card;

    if (target === "holster" || beltForm === "complete") {
      holsterInsertedCard = card;
      holsterCardState = "inserted";
      triggerHaptic(32);
      syncVFXOrigin();
      vfx.triggerInsertScan(cardImg, insertCol, insertMeta);
      if (driver3D && driver3D.triggerVFXCardInsert) {
        driver3D.triggerVFXCardInsert(card, "holster", prevCard);
      }
      const coreColorName = driverMode === "neo" ? "品红驱动器" : "白色驱动器";
      setAnnouncement("HOLSTER CARD IN", `${card.cardName} — 点击右腰${coreColorName}（或按 Space）触发！`);
      updateHUD();
      audio.playCardInsert(card);
      return;
    }

    insertedCard = card;
    currentState = STATE.CARD_INSERTED;
    // Cancel any background prewarming immediately so card insertion & transformation stay 100% smooth
    if (prewarmDelayTimer) {
      clearTimeout(prewarmDelayTimer);
      prewarmDelayTimer = null;
    }
    if (driver3D && driver3D.prewarmCustomDeck) driver3D.prewarmCustomDeck([]);

    triggerHaptic(32);
    syncVFXOrigin();
    vfx.triggerInsertScan(cardImg, insertCol, insertMeta);
    if (driver3D && driver3D.triggerVFXCardInsert) {
      driver3D.triggerVFXCardInsert(card, "base", prevCard);
    }
    setAnnouncement("CARD IN", `${card.cardName} — 推合驱动器触发变身！`);
    updateHUD();
    audio.playCardInsert(card);
  }

  function applyCardTransformIdentity(card) {
    if (!card) return;
    let changed = false;
    if (card.index === DECADE_BASE_INDEX || (card.category === "decade" && card.prefixType === "kamen")) {
      activeFormState = { form: "decade", riderKey: "DECADE 帝骑", card };
      changed = true;
    } else if (card.prefixType === "kamen" || card.prefixType === "form") {
      activeFormState = { form: "rider", riderKey: card.shortRider, card };
      changed = true;
    }
    // Attack / FAR / FFR / FKAF preserve the current Rider transformation state!
    // Delay contextual prewarm past climax peak & guard with isActive() so it never competes with active transform
    if (changed && !useCustomBooker) {
      prewarmActiveBookerCards({ delayMs: 5500 });
    }
  }

  // Visual Choreography Primitives
  function openBeltVisualOnly() {
    currentState = STATE.OPENED;
    insertedCard = null;
    transformedCard = null;
    triggerHaptic(22);
    if (driver3D && driver3D.clearVFX3D) driver3D.clearVFX3D("base");
    triggerCameraOpen(true);
    setAnnouncement("OPEN 90°", "卡扣旋转就位 · 点击左腰 Ride Booker 卡盒选卡");
    updateHUD();
  }

  function closeBeltVisualOnly(card) {
    currentState = STATE.TRANSFORMED;
    transformedCard = card;
    applyCardTransformIdentity(card);
    triggerHaptic(45);
    triggerCameraSlam();
    triggerOrbChase();
    syncVFXOrigin();
    const cinemaMeta = (vfxQuality === "cinema" && driver3D && driver3D.getVFXCinemaMeta)
      ? driver3D.getVFXCinemaMeta(card)
      : null;
    const slamCol = (cinemaMeta && cinemaMeta.accentColor) || card.coreColor || "#e6005c";
    vfx.triggerCloseSlam(slamCol, card.prefixType || "kamen", Boolean(cinemaMeta && cinemaMeta.isCustom));
    setAnnouncement(card.typeLabel, card.cardName);
    updateHUD();
  }

  function fireClimaxCGI(card, target = "base", prevCard = null) {
    syncVFXOrigin();
    const cardImg = getCardImage(card.thumb);
    const isFinal = card.typeLabel === "FINAL / COMPLETE" || card.prefixType === "far" || card.prefixType === "fkaf";
    const cinemaMeta = (vfxQuality === "cinema" && driver3D && driver3D.getVFXCinemaMeta)
      ? driver3D.getVFXCinemaMeta(card)
      : null;
    if (driver3D && driver3D.triggerVFXClimax) {
      driver3D.triggerVFXClimax(card, target, prevCard);
    }
    const vfxMeta = cinemaMeta && cinemaMeta.isCustom
      ? { ...card, _cinemaCustom: true, _cinemaColor: cinemaMeta.accentColor }
      : card;
    vfx.triggerClimaxConvergence(cardImg, (cinemaMeta && cinemaMeta.accentColor) || card.coreColor || "#e6005c", isFinal, vfxMeta);

    setTimeout(() => {
      triggerHaptic(60);
      triggerCameraClimax();
      if (vfxQuality === "standard" || (vfxQuality === "cinema" && cinemaMeta && cinemaMeta.isCustom)) flashScreen();
    }, 340);
  }

  // Precision split of untouched assets/sfx/open.m4a
  async function playOpenSlice(startSec, durSec, label) {
    if (!audio.soundEnabled) return false;
    audio.stopStandbyLoop();
    audio.stopActiveCue();
    const buf = await audio.loadSfxBuffer("assets/sfx/open.m4a");
    const ctx = audio.ensureContext();
    if (!ctx || !buf) return false;
    const t0 = ctx.currentTime;
    const safeStart = Math.max(0, Math.min(buf.duration - 0.05, startSec));
    const safeDur = Math.max(0.08, Math.min(buf.duration - safeStart, durSec));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    const fi = 0.008;
    const fo = Math.min(0.045, safeDur * 0.25);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.setValueCurveAtTime(makeCosineCurve(0.0001, 1.0, 16), t0, fi);
    const tailStart = Math.max(t0 + fi + 0.005, t0 + safeDur - fo);
    gain.gain.setValueAtTime(1.0, tailStart);
    gain.gain.setValueCurveAtTime(makeCosineCurve(1.0, 0.0001, 24), tailStart, Math.max(0.01, t0 + safeDur - tailStart));
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(t0, safeStart, safeDur);
    audio.activeSource = src;
    audio.activeNodes.push({ source: src, gain });
    audio.activeMeta = { cueId: null, label, startCtxTime: t0, duration: safeDur };
    src.onended = () => {
      if (audio.activeSource === src) audio.stopActiveCue();
    };
    return true;
  }

  async function playBeltLatchOpenOnly() {
    const ok = await playOpenSlice(0.00, 0.80, "驱动器拉开机械音");
    if (!ok) {
      audio.synthTone(523.25, 0, 0.11, "square", 0.09);
      audio.synthTone(783.99, 0.08, 0.15, "square", 0.1);
    }
  }

  async function playRideBookerRevSfx() {
    const ok = await playOpenSlice(0.82, 0.90, "Ride Booker 选卡音效");
    if (!ok) {
      audio.synthTone(1480, 0, 0.05, "triangle", 0.08);
      audio.synthTone(1980, 0.04, 0.06, "triangle", 0.07);
    }
  }

  function playCardFlipSfx() {
    if (!audio.soundEnabled) return;
    audio.synthTone(980, 0, 0.045, "triangle", 0.08);
    audio.synthTone(1520, 0.035, 0.06, "sine", 0.06);
  }

  // Standalone CSM Rider voices + touch chime, standby ring loop, C-cancel & Final Form Summon (Classic + Neo 21)
  const CLASSIC_KTOUCH_SFX_URL = "assets/sfx/card_045.m4a";
  const CLASSIC_KTOUCH_TOUCH_CHIME_URL = "assets/sfx/ktouch/ktouch_touch_chime.wav";
  const CLASSIC_KTOUCH_STANDBY_RING_URL = "assets/sfx/ktouch/ktouch_standby_ring.wav";
  const CLASSIC_KTOUCH_CANCEL_URL = "assets/sfx/ktouch/ktouch_cancel.wav";
  const CLASSIC_KTOUCH_INSERT_URL = "assets/sfx/ktouch/ktouch_card_insert.wav";
  const CLASSIC_PREFIX_KAMEN_URL = "assets/sfx/prefix_kamen.m4a";
  const CLASSIC_DECADE_FAR_URL = "assets/sfx/card_043.m4a";
  const NEO_KTOUCH_ACTIVATE_URL = "assets/sfx/ktouch/ktouch21_activate.wav?v=20261222s4c";
  const NEO_KTOUCH_FULL_URL = "assets/sfx/ktouch/ktouch21_full.wav?v=20261222s4c";
  const NEO_KTOUCH_ZEROTWO_URL = "assets/sfx/ktouch/ktouch21_zerotwo.wav?v=20261222s4c";
  const NEO_KTOUCH_CARD_THUMB_URL = "assets/textures/ktouch21_card_front.png?v=20261222s4b";

  const CLASSIC_KTOUCH_VOICES = {
    kuuga:   { url: "assets/sfx/card_106.m4a", start: 1.17, dur: 0.57, label: "K-TOUCH · KUUGA" },
    agito:   { url: "assets/sfx/card_099.m4a", start: 1.15, dur: 0.70, label: "K-TOUCH · AGITO" },
    ryuki:   { url: "assets/sfx/card_093.m4a", start: 1.15, dur: 0.70, label: "K-TOUCH · RYUKI" },
    faiz:    { url: "assets/sfx/card_086.m4a", start: 1.22, dur: 0.62, label: "K-TOUCH · FAIZ" },
    blade:   { url: "assets/sfx/card_080.m4a", start: 1.20, dur: 0.70, label: "K-TOUCH · BLADE" },
    hibiki:  { url: "assets/sfx/card_074.m4a", start: 1.17, dur: 0.68, label: "K-TOUCH · HIBIKI" },
    kabuto:  { url: "assets/sfx/card_069.m4a", start: 1.17, dur: 0.64, label: "K-TOUCH · KABUTO" },
    den_o:   { url: "assets/sfx/card_053.m4a", start: 1.20, dur: 0.93, label: "K-TOUCH · DEN-O" },
    kiva:    { url: "assets/sfx/card_046.m4a", start: 1.17, dur: 0.48, label: "K-TOUCH · KIVA" },
    final_f: { url: CLASSIC_KTOUCH_SFX_URL,    start: 4.36, dur: 2.35, label: "K-TOUCH · FINAL KAMEN RIDE" },
    decade:  { url: CLASSIC_KTOUCH_SFX_URL,    start: 4.36, dur: 9.84, label: "K-TOUCH · FINAL KAMEN RIDE DECADE" },
    full:    { url: CLASSIC_KTOUCH_SFX_URL,    start: 0.00, dur: 14.20, label: "K-TOUCH · COMPLETE HENSHIN" }
  };

  const NEO_KTOUCH_VOICES = {
    w:        { url: "assets/sfx/card_024.m4a", start: 1.18, dur: 0.88, label: "K-TOUCH 21 · W" },
    ooo:      { url: "assets/sfx/card_029.m4a", start: 1.15, dur: 0.96, label: "K-TOUCH 21 · OOO" },
    fourze:   { url: "assets/sfx/card_021.m4a", start: 1.22, dur: 0.85, label: "K-TOUCH 21 · FOURZE" },
    wizard:   { url: "assets/sfx/card_018.m4a", start: 1.18, dur: 0.82, label: "K-TOUCH 21 · WIZARD" },
    gaim:     { url: "assets/sfx/card_015.m4a", start: 1.18, dur: 0.82, label: "K-TOUCH 21 · GAIM" },
    drive:    { url: "assets/sfx/card_012.m4a", start: 1.20, dur: 0.96, label: "K-TOUCH 21 · DRIVE" },
    ghost:    { url: "assets/sfx/card_009.m4a", start: 1.18, dur: 0.94, label: "K-TOUCH 21 · GHOST" },
    ex_aid:   { url: "assets/sfx/card_006.m4a", start: 1.15, dur: 1.07, label: "K-TOUCH 21 · EX-AID" },
    build:    { url: "assets/sfx/card_003.m4a", start: 1.15, dur: 0.95, label: "K-TOUCH 21 · BUILD" },
    zio:      { url: "assets/sfx/card_001.m4a", start: 1.18, dur: 1.04, label: "K-TOUCH 21 · ZI-O" },
    zero_two: { url: NEO_KTOUCH_ZEROTWO_URL,    start: 0.00, dur: 1.04, label: "K-TOUCH 21 · ZERO-ONE / ZERO-TWO" },
    final_f:  { url: NEO_KTOUCH_ACTIVATE_URL,   start: 0.00, dur: 2.55, label: "K-TOUCH 21 · FINAL KAMEN RIDE" },
    activate: { url: NEO_KTOUCH_ACTIVATE_URL,   start: 0.00, dur: 14.30, label: "K-TOUCH 21 · DECADE COMPLETE 21" },
    full:     { url: NEO_KTOUCH_FULL_URL,       start: 0.00, dur: 20.38, label: "K-TOUCH 21 · COMPLETE 21 HENSHIN" }
  };

  const CLASSIC_FINAL_SUMMON_MAP = {
    kuuga:  { url: "assets/sfx/card_110.m4a", drumEnd: 0.86, suffixStart: 1.420, suffixDur: 0.78, name: "KUUGA ULTIMATE", thumb: "assets/thumbs/110_KUUGA_ULTIMATE_FORM.jpg", backThumb: "assets/backs/back_v2_093.jpg", color: "#fbbf24" },
    agito:  { url: "assets/sfx/card_102.m4a", drumEnd: 0.86, suffixStart: 1.610, suffixDur: 0.80, name: "AGITO SHINING",  thumb: "assets/thumbs/102_AGITO_SHINING_FORM.jpg",  backThumb: "assets/backs/back_v2_087.jpg", color: "#f59e0b" },
    ryuki:  { url: "assets/sfx/card_096.m4a", drumEnd: 0.86, suffixStart: 1.855, suffixDur: 0.68, name: "RYUKI SURVIVE",  thumb: "assets/thumbs/096_RYUKI_SURVIVE.jpg",       backThumb: "assets/backs/back_v2_082.jpg", color: "#ef4444" },
    faiz:   { url: "assets/sfx/card_088.m4a", drumEnd: 0.86, suffixStart: 1.460, suffixDur: 0.84, name: "FAIZ BLASTER",   thumb: "assets/thumbs/088_FAIZ_BLASTER_FORM.jpg",   backThumb: "assets/backs/back_v2_074.jpg", color: "#f43f5e" },
    blade:  { url: "assets/sfx/card_081.m4a", drumEnd: 0.86, suffixStart: 1.510, suffixDur: 0.62, name: "BLADE KING",     thumb: "assets/thumbs/081_BLADE_KING.jpg",          backThumb: "assets/backs/back_v2_067.jpg", color: "#eab308" },
    hibiki: { url: "assets/sfx/card_075.m4a", drumEnd: 0.86, suffixStart: 1.605, suffixDur: 0.64, name: "ARMED HIBIKI",   thumb: "assets/thumbs/075_ARMED_HIBIKI.jpg",        backThumb: "assets/backs/back_v2_061.jpg", color: "#a855f7" },
    kabuto: { url: "assets/sfx/card_070.m4a", drumEnd: 0.86, suffixStart: 1.510, suffixDur: 0.84, name: "KABUTO HYPER",   thumb: "assets/thumbs/070_KABUTO_HYPER.jpg",        backThumb: "assets/backs/back_v2_056.jpg", color: "#0ea5e9" },
    den_o:  { url: "assets/sfx/card_059.m4a", drumEnd: 0.86, suffixStart: 1.955, suffixDur: 0.64, name: "DEN-O LINER",    thumb: "assets/thumbs/059_DEN-O_LINER.jpg",         backThumb: "assets/backs/back_v2_051.jpg", color: "#fb7185" },
    kiva:   { url: "assets/sfx/card_050.m4a", drumEnd: 0.86, suffixStart: 1.480, suffixDur: 0.80, name: "KIVA EMPEROR",   thumb: "assets/thumbs/050_KIVA_EMPEROR.jpg",        backThumb: "assets/backs/back_v2_045.jpg", color: "#facc15" }
  };

  const NEO_FINAL_SUMMON_MAP = {
    w:      { url: "assets/sfx/card_026.m4a", drumEnd: 0.86, suffixStart: 1.855, suffixDur: 2.78, name: "W XTREME",       thumb: "assets/thumbs/026_W_X.jpg",                 backThumb: "assets/backs/back_v2_026.jpg", color: "#22c55e" },
    ooo:    { url: "assets/sfx/card_030.m4a", drumEnd: 0.86, suffixStart: 2.170, suffixDur: 1.42, name: "OOO PUTOTYRA",   thumb: "assets/thumbs/030_OOO_PUTOTYRA.jpg",        backThumb: "assets/backs/back_v2_030.jpg", color: "#a855f7" },
    fourze: { url: "assets/sfx/card_022.m4a", drumEnd: 0.86, suffixStart: 1.850, suffixDur: 1.90, name: "FOURZE COSMIC",  thumb: "assets/thumbs/022_FOURZE_COSMICSTATES.jpg", backThumb: "assets/backs/back_v2_022.jpg", color: "#38bdf8" },
    wizard: { url: "assets/sfx/card_019.m4a", drumEnd: 0.86, suffixStart: 1.850, suffixDur: 1.78, name: "WIZARD INFINITY",thumb: "assets/thumbs/019_WIZARD_INFINITY.jpg",     backThumb: "assets/backs/back_v2_019.jpg", color: "#00e5ff" },
    gaim:   { url: "assets/sfx/card_016.m4a", drumEnd: 0.86, suffixStart: 1.855, suffixDur: 1.65, name: "GAIM KIWAMI",    thumb: "assets/thumbs/016_GAIM_KIWAMI.jpg",         backThumb: "assets/backs/back_v2_016.jpg", color: "#f8fafc" },
    drive:  { url: "assets/sfx/card_013.m4a", drumEnd: 0.86, suffixStart: 2.085, suffixDur: 1.70, name: "DRIVE TRIDORON", thumb: "assets/thumbs/013_DRIVE_TYPE.jpg",          backThumb: "assets/backs/back_v2_013.jpg", color: "#ef4444" },
    ghost:  { url: "assets/sfx/card_010.m4a", drumEnd: 0.86, suffixStart: 2.095, suffixDur: 2.12, name: "GHOST MUGEN",    thumb: "assets/thumbs/010_GHOST_MUGEN.jpg",         backThumb: "assets/backs/back_v2_010.jpg", color: "#f0abfc" },
    ex_aid:   { url: "assets/sfx/card_007.m4a", drumEnd: 0.86, suffixStart: 2.095, suffixDur: 1.86, name: "EX-AID MUTEKI",  thumb: "assets/thumbs/007_EX-AID_MUTEKI.jpg",       backThumb: "assets/backs/back_v2_007.jpg", color: "#facc15" },
    build:    { url: "assets/sfx/card_004.m4a", drumEnd: 0.86, suffixStart: 2.015, suffixDur: 1.60, name: "BUILD GENIUS",   thumb: "assets/thumbs/004_BUILD_GENIUS.jpg",        backThumb: "assets/backs/back_v2_004.jpg", color: "#60a5fa" },
    zio:      { url: "assets/sfx/ktouch/ktouch21_summon_grandzio.wav?v=20261226c48", drumUrl: "assets/sfx/card_004.m4a", drumEnd: 0.86, suffixStart: 0.000, suffixDur: 1.60, name: "GRAND ZI-O",     thumb: "assets/thumbs/129_GRAND_ZI-O.jpg",         backThumb: "assets/backs/back_v2_129.jpg", color: "#facc15" },
    zero_two: { url: "assets/sfx/ktouch/ktouch21_summon_zerotwo.wav?v=20261226c48",  drumUrl: "assets/sfx/card_004.m4a", drumEnd: 0.86, suffixStart: 0.000, suffixDur: 0.88, name: "ZERO-TWO",       thumb: "assets/thumbs/131_ZERO-TWO.jpg",           backThumb: "assets/backs/back_v2_131.jpg", color: "#ef4444" }
  };

  let ktouchVoiceToken = 0;
  let ktouchChimeNode = null;
  let ktouchStandbyRingNode = null;
  let ktouchStandbyRingTimer = null;
  let ktouchStandbyRingToken = 0;
  let ktouchStandbyRingActive = false;

  function makeCosineCurve(fromVal, toVal, samples = 32) {
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const t = i / (samples - 1);
      const w = 0.5 * (1 - Math.cos(Math.PI * t));
      curve[i] = Math.max(0.0001, fromVal + (toVal - fromVal) * w);
    }
    return curve;
  }

  function preloadKTouchVoices(_era = driverMode) {
    // Only pin & preload lightweight K-Touch UI chimes (< 1.5 MB PCM total).
    // Individual Rider voice & summon tracks decode on-demand into the LRU pool to prevent
    // 26-track concurrent decode storms (~80MB spike) when opening K-Touch.
    const coreKTouchUrls = [
      CLASSIC_KTOUCH_TOUCH_CHIME_URL,
      CLASSIC_KTOUCH_STANDBY_RING_URL,
      CLASSIC_KTOUCH_CANCEL_URL,
      CLASSIC_KTOUCH_INSERT_URL,
      CLASSIC_PREFIX_KAMEN_URL
    ];
    coreKTouchUrls.forEach((u) => {
      if (audio.pinSfxUrl) audio.pinSfxUrl(u);
      audio.loadSfxBuffer(u);
    });
  }

  function stopKTouchTouchChime() {
    if (!ktouchChimeNode) return;
    try {
      const ctx = audio.ctx;
      if (ctx && ktouchChimeNode.gain) {
        ktouchChimeNode.gain.gain.cancelScheduledValues(ctx.currentTime);
        ktouchChimeNode.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.008);
      }
      ktouchChimeNode.source.stop(ctx ? ctx.currentTime + 0.03 : 0);
    } catch (_) {}
    ktouchChimeNode = null;
  }

  function stopKTouchStandbyRing() {
    ktouchStandbyRingToken++;
    ktouchStandbyRingActive = false;
    if (driver3D && driver3D.setKTouchStandbyRingActive) {
      driver3D.setKTouchStandbyRingActive(null, false);
    }
    if (driver3D && driver3D.setVFXKTouchStandbyBeacon) {
      driver3D.setVFXKTouchStandbyBeacon(false);
    }
    if (ktouchStandbyRingTimer) {
      clearTimeout(ktouchStandbyRingTimer);
      ktouchStandbyRingTimer = null;
    }
    if (!ktouchStandbyRingNode) return;
    const node = ktouchStandbyRingNode;
    ktouchStandbyRingNode = null;
    try {
      const ctx = audio.ctx;
      if (ctx && node.gain) {
        node.gain.gain.cancelScheduledValues(ctx.currentTime);
        node.gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.012);
      }
      node.source.stop(ctx ? ctx.currentTime + 0.05 : 0);
    } catch (_) {}
  }

  function startKTouchStandbyRing({ delayMs = 480, era = driverMode } = {}) {
    if (beltForm === "complete" || isActivatingComplete) return;
    if (ktouchStandbyRingActive || ktouchStandbyRingNode) return;
    if (ktouchStandbyRingTimer) {
      clearTimeout(ktouchStandbyRingTimer);
      ktouchStandbyRingTimer = null;
    }
    const myRingToken = ++ktouchStandbyRingToken;
    ktouchStandbyRingTimer = setTimeout(async () => {
      ktouchStandbyRingTimer = null;
      if (myRingToken !== ktouchStandbyRingToken || beltForm === "complete" || isActivatingComplete) {
        return;
      }
      if (audio.soundEnabled) {
        const buf = await audio.loadSfxBuffer(CLASSIC_KTOUCH_STANDBY_RING_URL);
        if (myRingToken !== ktouchStandbyRingToken || beltForm === "complete" || isActivatingComplete) {
          return;
        }
        const ctx = audio.ensureContext();
        if (ctx && buf) {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.loop = true;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.linearRampToValueAtTime(0.76, ctx.currentTime + 0.03);
          src.connect(gain);
          gain.connect(ctx.destination);
          src.start(ctx.currentTime);
          ktouchStandbyRingNode = { source: src, gain };
        }
      }
      ktouchStandbyRingActive = true;
      if (driver3D && driver3D.setKTouchStandbyRingActive) {
        driver3D.setKTouchStandbyRingActive(era, true);
      }
      if (driver3D && driver3D.setVFXKTouchStandbyBeacon) {
        driver3D.setVFXKTouchStandbyBeacon(true, era);
      }
      if (era === "neo") {
        setAnnouncement("STANDBY READY", "11/11 全亮 · 待机提示音已响起 · 请点击 F 键激活神主 21！");
      } else {
        setAnnouncement("STANDBY READY", "9/9 全亮 · 待机提示音已响起 · 请点击 DECADE 激活白帝神主！");
      }
    }, delayMs);
  }

  async function playClassicTouchChime(url = CLASSIC_KTOUCH_TOUCH_CHIME_URL, volume = 0.72) {
    if (!audio.soundEnabled) return;
    stopKTouchTouchChime();
    const chimeBuf = await audio.loadSfxBuffer(url);
    const ctx = audio.ensureContext();
    if (!ctx || !chimeBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = chimeBuf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, ctx.currentTime);
    src.connect(g);
    g.connect(ctx.destination);
    src.start(ctx.currentTime);
    ktouchChimeNode = { source: src, gain: g };
    src.onended = () => {
      if (ktouchChimeNode && ktouchChimeNode.source === src) ktouchChimeNode = null;
    };
  }

  async function playKTouchVoice(key, { withTouchPip = false, era = driverMode } = {}) {
    if (!audio.soundEnabled) return null;
    const voiceMap = era === "neo" ? NEO_KTOUCH_VOICES : CLASSIC_KTOUCH_VOICES;
    const spec = voiceMap[key];
    if (!spec) return null;
    const myToken = ++ktouchVoiceToken;
    audio.stopStandbyLoop();
    audio.stopActiveCue();
    if (withTouchPip) stopKTouchTouchChime();

    const [buf, chimeBuf] = await Promise.all([
      audio.loadSfxBuffer(spec.url),
      withTouchPip ? audio.loadSfxBuffer(CLASSIC_KTOUCH_TOUCH_CHIME_URL) : Promise.resolve(null)
    ]);
    if (myToken !== ktouchVoiceToken || !audio.soundEnabled) return null;

    const ctx = audio.ensureContext();
    if (ctx && buf) {
      const t0 = ctx.currentTime;
      if (withTouchPip && chimeBuf) {
        const chimeSrc = ctx.createBufferSource();
        chimeSrc.buffer = chimeBuf;
        const chimeGain = ctx.createGain();
        chimeGain.gain.setValueAtTime(0.68, t0);
        chimeSrc.connect(chimeGain);
        chimeGain.connect(ctx.destination);
        chimeSrc.start(t0);
        ktouchChimeNode = { source: chimeSrc, gain: chimeGain };
        chimeSrc.onended = () => {
          if (ktouchChimeNode && ktouchChimeNode.source === chimeSrc) ktouchChimeNode = null;
        };
      }

      const voiceDelay = withTouchPip ? 0.065 : 0.0;
      const tVoice = t0 + voiceDelay;
      const safeStart = Math.max(0, Math.min(buf.duration - 0.05, spec.start));
      const safeDur = Math.max(0.08, Math.min(buf.duration - safeStart, spec.dur));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      const fadeIn = 0.008;
      const fadeOut = Math.min(0.085, safeDur * 0.25);
      gain.gain.setValueAtTime(0.0001, tVoice);
      gain.gain.setValueCurveAtTime(makeCosineCurve(0.0001, 1.0, 16), tVoice, fadeIn);
      const tailStart = Math.max(tVoice + fadeIn + 0.005, tVoice + safeDur - fadeOut);
      gain.gain.setValueAtTime(1.0, tailStart);
      gain.gain.setValueCurveAtTime(makeCosineCurve(1.0, 0.0001, 32), tailStart, Math.max(0.01, tVoice + safeDur - tailStart));

      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(tVoice, safeStart, safeDur);
      audio.activeSource = src;
      audio.activeNodes.push({ source: src, gain });
      audio.activeMeta = { cueId: null, label: spec.label, startCtxTime: tVoice, duration: safeDur };
      src.onended = () => {
        if (audio.activeSource === src) {
          audio.stopActiveCue();
        }
      };
      return { startCtxTime: tVoice, duration: safeDur };
    }
    return era === "neo"
      ? audio.playCueRange(360.10, 20.34, 39, spec.label)
      : audio.playCueRange(341.32, 14.20, 38, spec.label);
  }

  async function playFinalFormSummon(riderIdsOrSingle, era = driverMode) {
    const summonMap = era === "neo" ? NEO_FINAL_SUMMON_MAP : CLASSIC_FINAL_SUMMON_MAP;
    const rawList = Array.isArray(riderIdsOrSingle) ? riderIdsOrSingle : [riderIdsOrSingle];
    const seen = new Set();
    const specs = [];
    for (const rid of rawList) {
      if (!rid || seen.has(rid) || !summonMap[rid]) continue;
      seen.add(rid);
      specs.push({ id: rid, ...summonMap[rid] });
    }
    if (specs.length === 0) return null;

    stopKTouchStandbyRing();
    stopKTouchTouchChime();
    audio.stopStandbyLoop();
    audio.stopActiveCue();
    if (summonHudTimers.length > 0) {
      summonHudTimers.forEach((tid) => clearTimeout(tid));
      summonHudTimers = [];
    }

    const first = specs[0];
    const allNames = specs.map((s) => s.name).join(" · ");
    document.documentElement.style.setProperty("--core-color", first.color);
    setAnnouncement(
      specs.length > 1 ? `FINAL FORM SUMMON ×${specs.length}` : "FINAL FORM SUMMON",
      `KAMEN RIDE · ${allNames}!`
    );

    const scheduleHudStep = (spec, delayMs, idx) => {
      const tid = setTimeout(() => {
        document.documentElement.style.setProperty("--core-color", spec.color);
        if (specs.length > 1) {
          setAnnouncement(`FINAL FORM (${idx + 1}/${specs.length})`, `KAMEN RIDE · ${spec.name}!`);
        }
      }, Math.max(0, Math.round(delayMs)));
      summonHudTimers.push(tid);
    };

    if (!audio.soundEnabled) {
      const stepGapSec = vfxQuality === "standard" ? 1.18 : 0.88;
      const baseStartSec = 0.55;
      const vfxItems = specs.map((s, idx) => {
        const triggerAtSec = baseStartSec + idx * stepGapSec;
        scheduleHudStep(s, triggerAtSec * 1000, idx);
        return { id: s.id, name: s.name, color: s.color, backThumb: s.backThumb || "", triggerAtSec };
      });
      const totalSec = Math.max(3.6, baseStartSec + specs.length * stepGapSec + 1.55);
      if (driver3D && driver3D.startCompleteSummonAnim) {
        driver3D.startCompleteSummonAnim(specs.map((s) => s.id), Math.round(totalSec * 1000));
      }
      syncVFXOrigin();
      if (driver3D && driver3D.triggerVFXFinalFormSummon) {
        driver3D.triggerVFXFinalFormSummon({ items: vfxItems, durationSec: totalSec }, era);
      }
      vfx.triggerSummonAtmosphere(first.color, totalSec);
      return null;
    }

    const myToken = ++ktouchVoiceToken;
    const uniqueUrls = [...new Set([
      ...specs.map((s) => s.url),
      ...specs.map((s) => s.drumUrl).filter(Boolean)
    ])];
    const [chimeBuf, kamenBuf, ...loadedFinalBufs] = await Promise.all([
      audio.loadSfxBuffer(CLASSIC_KTOUCH_TOUCH_CHIME_URL),
      audio.loadSfxBuffer(CLASSIC_PREFIX_KAMEN_URL),
      ...uniqueUrls.map((u) => audio.loadSfxBuffer(u))
    ]);
    if (myToken !== ktouchVoiceToken || !audio.soundEnabled) return null;

    const bufByUrl = new Map();
    uniqueUrls.forEach((u, idx) => bufByUrl.set(u, loadedFinalBufs[idx]));

    const ctx = audio.ensureContext();
    const firstBuf = bufByUrl.get(first.drumUrl || first.url) || bufByUrl.get(first.url);
    if (!ctx || !kamenBuf || !firstBuf) return null;

    const t0 = ctx.currentTime;
    if (chimeBuf) {
      const cSrc = ctx.createBufferSource();
      cSrc.buffer = chimeBuf;
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.66, t0);
      cSrc.connect(cGain);
      cGain.connect(ctx.destination);
      cSrc.start(t0);
      ktouchChimeNode = { source: cSrc, gain: cGain };
    }

    const tKamen = t0 + 0.06;
    const kamenDur = Math.min(0.95, kamenBuf.duration);
    const kSrc = ctx.createBufferSource();
    kSrc.buffer = kamenBuf;
    const kGain = ctx.createGain();
    kGain.gain.setValueAtTime(1.0, tKamen);
    kGain.gain.setValueAtTime(1.0, tKamen + Math.max(0.05, kamenDur - 0.03));
    kGain.gain.linearRampToValueAtTime(0.0001, tKamen + kamenDur);
    kSrc.connect(kGain);
    kGain.connect(ctx.destination);
    kSrc.start(tKamen, 0, kamenDur);
    audio.activeNodes.push({ source: kSrc, gain: kGain });

    const tDrum = tKamen + kamenDur - 0.03;
    const drumDur = Math.min(first.drumEnd, firstBuf.duration);
    const dSrc = ctx.createBufferSource();
    dSrc.buffer = firstBuf;
    const dGain = ctx.createGain();
    dGain.gain.setValueAtTime(1.0, tDrum);
    dGain.gain.setValueAtTime(1.0, tDrum + Math.max(0.05, drumDur - 0.025));
    dGain.gain.linearRampToValueAtTime(0.0001, tDrum + drumDur);
    dSrc.connect(dGain);
    dGain.connect(ctx.destination);
    dSrc.start(tDrum, 0, drumDur);
    audio.activeNodes.push({ source: dSrc, gain: dGain });

    let cursor = tDrum + drumDur + 0.035;
    let lastSrc = dSrc;
    const vfxItems = [];

    specs.forEach((spec, idx) => {
      const fBuf = bufByUrl.get(spec.url);
      if (!fBuf) return;
      const safeStart = Math.max(0, Math.min(fBuf.duration - 0.1, spec.suffixStart));
      const maxAvail = Math.max(0.2, fBuf.duration - safeStart);
      const suffixDur = spec.suffixDur ? Math.max(0.2, Math.min(spec.suffixDur, maxAvail)) : maxAvail;

      const sSrc = ctx.createBufferSource();
      sSrc.buffer = fBuf;
      const sRate = spec.suffixRate || 1.0;
      if (sRate !== 1.0) sSrc.playbackRate.setValueAtTime(sRate, cursor);
      const realDur = suffixDur / sRate;
      const sGain = ctx.createGain();
      const fadeIn = 0.012;
      const fadeOut = Math.min(0.085, realDur * 0.22);
      sGain.gain.setValueAtTime(0.0001, cursor);
      sGain.gain.setValueCurveAtTime(makeCosineCurve(0.0001, 1.0, 16), cursor, fadeIn);
      const tailStart = Math.max(cursor + fadeIn + 0.01, cursor + realDur - fadeOut);
      sGain.gain.setValueAtTime(1.0, tailStart);
      sGain.gain.setValueCurveAtTime(makeCosineCurve(1.0, 0.0001, 32), tailStart, Math.max(0.015, cursor + realDur - tailStart));

      if (spec.vocalFilter) {
        // Dry CSM K-Touch announcer vocal shaping (cleans out sub-rumble & bright synth hiss to match Mark Okita dry chant timbre!)
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(140, cursor);
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.setValueAtTime(4200, cursor);
        sSrc.connect(hp);
        hp.connect(lp);
        lp.connect(sGain);
      } else {
        sSrc.connect(sGain);
      }
      sGain.connect(ctx.destination);
      sSrc.start(cursor, safeStart, suffixDur);
      audio.activeNodes.push({ source: sSrc, gain: sGain });
      lastSrc = sSrc;

      const triggerAtSec = Math.max(0, cursor - t0);
      vfxItems.push({ id: spec.id, name: spec.name, color: spec.color, backThumb: spec.backThumb || "", triggerAtSec });
      scheduleHudStep(spec, triggerAtSec * 1000, idx);

      // In Standard mode, pace audio cue spacing to match the summon symbol's skeleton->fill->flash reveal (~1.18s min)
      const stepGap = vfxQuality === "standard"
        ? Math.max(realDur + 0.14, 1.18)
        : (realDur + 0.075);
      cursor += stepGap;
    });

    audio.activeSource = lastSrc;
    const totalDur = Math.max(2.6, (cursor - t0) + 0.45);
    const label = specs.length > 1 ? `MULTI SUMMON ×${specs.length}` : `SUMMON · ${first.name}`;
    audio.activeMeta = { cueId: null, label, startCtxTime: t0, duration: totalDur };

    if (driver3D && driver3D.startCompleteSummonAnim) {
      driver3D.startCompleteSummonAnim(specs.map((s) => s.id), Math.round(totalDur * 1000));
    }
    syncVFXOrigin();
    if (driver3D && driver3D.triggerVFXFinalFormSummon) {
      // Lock summon symbol reveal clock directly to Web Audio hardware clock -> ZERO cumulative drift!
      driver3D.triggerVFXFinalFormSummon({
        items: vfxItems,
        durationSec: totalDur,
        getElapsed: () => (ctx && ctx.state === "running" ? Math.max(0, ctx.currentTime - t0) : null)
      }, era);
    }
    vfx.triggerSummonAtmosphere(first.color, totalDur);

    lastSrc.onended = () => {
      if (audio.activeSource === lastSrc) {
        audio.stopActiveCue();
      }
    };
    return { startCtxTime: t0, duration: totalDur };
  }

  function insertCompletePanelCard() {
    const era = driverMode;
    const isNeo = era === "neo";
    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    audio.warmupCore();
    preloadKTouchVoices(era);
    if (driver3D) {
      if (beltForm !== "complete" && driver3D.setKTouchOperating) {
        driver3D.setKTouchOperating(true);
      }
      driver3D.insertKTouchCard(era);
      if (driver3D.triggerVFXKTouchInsert) driver3D.triggerVFXKTouchInsert();
    }
    audio.playClipUrl(CLASSIC_KTOUCH_INSERT_URL, 0, isNeo ? "K-Touch 21 面板卡插入启动音" : "K-Touch 面板卡插入启动音");
    setAnnouncement(
      isNeo ? "K-TOUCH 21 CARD IN" : "K-TOUCH CARD IN",
      isNeo
        ? "DX K-Touch 21 面板卡已插入 · 点按或滑动 11 枚纹章后按 F 键变身"
        : "神主面板卡已插入 · 点按或滑动 9 枚纹章后按 DECADE 变身"
    );
    return true;
  }

  function triggerCompleteTransform({ allReadyOverride = null } = {}) {
    if (isActivatingComplete) return;
    const era = driverMode;
    const isNeo = era === "neo";
    const ktState = driver3D && driver3D.getKTouchState ? driver3D.getKTouchState(era) : null;
    const reqCount = isNeo ? 11 : 9;
    const standbyReadyNow = Boolean(
      allReadyOverride === true ||
      (ktState && ktState.cardInserted && ktState.litCount >= reqCount && (ktState.standbyRingActive || ktouchStandbyRingActive))
    );
    if (!standbyReadyNow) {
      playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.72);
      const curCount = ktState ? ktState.litCount : 0;
      const keyLabel = isNeo ? "F 键" : "DECADE 纹章";
      if (curCount < reqCount) {
        setAnnouncement("NEED ALL CRESTS", `请先点亮全部 ${reqCount} 位骑士纹章（当前 ${curCount}/${reqCount}），待机音响起后再按 ${keyLabel} 变身`);
      } else {
        setAnnouncement("WAIT STANDBY", `请等待待机提示音响起后再点击 ${keyLabel} 变身！`);
      }
      return;
    }

    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    isActivatingComplete = true;
    audio.warmupCore();
    if (stageHoverPill) stageHoverPill.classList.add("hidden");

    if (driver3D && beltForm !== "complete" && driver3D.setKTouchOperating) {
      driver3D.setKTouchOperating(true);
    }

    setAnnouncement(
      "FINAL KAMEN RIDE",
      isNeo ? "DECADE COMPLETE 21! · 启动品红神主 21 合体切换" : "DECADE! · 启动神主合体切换"
    );
    playKTouchVoice(isNeo ? "activate" : "decade", { era });

    const riderNames = {
      kuuga: "KUUGA!", agito: "AGITO!", ryuki: "RYUKI!", faiz: "FAIZ!", blade: "BLADE!",
      hibiki: "HIBIKI!", kabuto: "KABUTO!", den_o: "DEN-O!", kiva: "KIVA!", decade: "FINAL KAMEN RIDE — DECADE!",
      w: "W (DOUBLE)!", ooo: "OOO!", fourze: "FOURZE!", wizard: "WIZARD!", gaim: "GAIM!",
      drive: "DRIVE!", ghost: "GHOST!", ex_aid: "EX-AID!", build: "BUILD!", zio: "ZI-O!", zero_two: "ZERO-TWO!"
    };

    if (driver3D && driver3D.startCompleteHardwareTransform) {
      driver3D.startCompleteHardwareTransform({
        skipSweep: true,
        onPhase: (phase, payload) => {
          if (driver3D && driver3D.triggerVFXCompletePhase) {
            driver3D.triggerVFXCompletePhase(phase, era);
          }
          if (phase === "sweep_tick" && payload && riderNames[payload.id]) {
            setAnnouncement(isNeo ? "K-TOUCH 21" : "K-TOUCH", riderNames[payload.id]);
          } else if (phase === "phase2_open_detach") {
            setAnnouncement("CORE DETACH", isNeo ? "拉开握把 · 卸下品红核心挂载至右腰" : "拉开握把 · 卸下白帝核心挂载至右腰");
          } else if (phase === "phase3_dock") {
            setAnnouncement("K-TOUCH DOCKING", isNeo ? "品红核心挂座落位 · K-Touch 21 推入中央卡槽" : "白帝核心挂座落位 · K-Touch 推入中央卡槽");
          } else if (phase === "phase3_lock") {
            triggerCameraSlam();
            syncVFXOrigin();
            vfx.triggerCompleteFusion(era);
            if (vfxQuality === "standard") flashScreen();
            setAnnouncement("COMPLETE LOCK", isNeo ? "左右握把推合锁紧 · 神主 21 形态完成！" : "左右握把推合锁紧 · 完全形态完成！");
          }
        },
        onComplete: () => {
          beltForm = "complete";
          activeFormState = { form: "complete", riderKey: "DECADE 帝骑", card: null };
          isActivatingComplete = false;
          setAnnouncement(
            isNeo ? "COMPLETE FORM 21" : "COMPLETE FORM",
            isNeo ? "DECADE COMPLETE 21 · 品红神主 21 完全形态" : "DECADE COMPLETE · 白帝神主完全形态"
          );
          if (driver3D) updateViewUI(driver3D.viewMode);
          updateHUD();
        }
      });
    } else {
      beltForm = "complete";
      activeFormState = { form: "complete", riderKey: "DECADE 帝骑", card: null };
      isActivatingComplete = false;
      updateHUD();
    }
  }

  function exitCompleteToBase({ toView = null, silent = false, instant = false } = {}) {
    if (beltForm === "base" && !driver3D) return;
    const isNeo = driverMode === "neo";
    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    holsterCardState = "empty";
    holsterInsertedCard = null;
    holsterTriggeredCard = null;
    activeFormState = { form: "none", riderKey: null, card: null };
    if (driver3D) {
      if (driver3D.clearStagedCard) driver3D.clearStagedCard();
      if (driver3D.clearHolsteredCard) driver3D.clearHolsteredCard();
    }
    if (!instant && beltForm === "complete" && driver3D && driver3D.startCompleteHardwareExit) {
      isActivatingComplete = true;
      audio.warmupCore();
      driver3D.startCompleteHardwareExit({
        onPhase: (phase) => {
          if (phase === "exit_open") {
            playBeltLatchOpenOnly();
            if (!silent) {
              setAnnouncement("UNLOCK", isNeo ? "拉开握把 · 卸下 K-Touch 21 归位品红核心" : "拉开握把 · 卸下 K-Touch 归位白帝核心");
            }
          } else if (phase === "exit_lock") {
            audio.playLatchClose();
            triggerCameraSlam();
          }
        },
        onComplete: () => {
          beltForm = "base";
          isActivatingComplete = false;
          if (driver3D && toView) driver3D.setViewMode(toView);
          else if (driver3D) updateViewUI(driver3D.viewMode);
          if (!silent) setAnnouncement("BASE FORM", isNeo ? "已退回品红基础形态" : "已退回白帝基础形态");
          updateHUD();
        }
      });
      return;
    }
    beltForm = "base";
    if (driver3D) {
      driver3D.setBeltForm("base");
      if (toView) driver3D.setViewMode(toView);
      else updateViewUI(driver3D.viewMode);
    }
    if (!silent) {
      setAnnouncement("BASE FORM", isNeo ? "已退回品红基础形态" : "已退回白帝基础形态");
    }
    updateHUD();
  }

  function openBelt() {
    if (beltForm === "complete") return;
    if (currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED) return;
    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    if (driver3D && driver3D.setKTouchOperating) driver3D.setKTouchOperating(false);
    audio.warmupCore();
    playBeltLatchOpenOnly();
    openBeltVisualOnly();
  }

  async function triggerHolsteredCoreCard() {
    if (beltForm !== "complete" || holsterCardState !== "inserted" || !holsterInsertedCard) return;
    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    const card = holsterInsertedCard;
    const prevCard = activeFormState.card || null;
    holsterTriggeredCard = card;
    holsterInsertedCard = null;
    holsterCardState = "triggered";
    const cardImg = getCardImage(card.thumb);
    const cinemaMeta = (vfxQuality === "cinema" && driver3D && driver3D.getVFXCinemaMeta)
      ? driver3D.getVFXCinemaMeta(card)
      : null;
    const slamCol = (cinemaMeta && cinemaMeta.accentColor) || card.coreColor || "#e6005c";
    const buildupMeta = cinemaMeta && cinemaMeta.isCustom
      ? { ...card, _cinemaCustom: true, _cinemaColor: cinemaMeta.accentColor }
      : card;

    if (driver3D && driver3D.triggerHolsteredCard) {
      driver3D.triggerHolsteredCard(card.coreColor || "#e6005c");
    }
    if (stageHoverPill) stageHoverPill.classList.add("hidden");
    triggerCameraSlam();
    syncVFXOrigin();
    vfx.triggerCloseSlam(slamCol, card.prefixType || "kamen", Boolean(cinemaMeta && cinemaMeta.isCustom));
    setAnnouncement(card.typeLabel, card.cardName);
    if (driver3D) updateViewUI(driver3D.viewMode);
    updateHUD();

    const handle = await audio.playManualTransform(card, driverMode, closeOffsetSec);
    if (handle) {
      syncVFXOrigin();
      if (driver3D && driver3D.triggerVFXBuildup) {
        driver3D.triggerVFXBuildup(card, handle.climaxDelay, "holster", prevCard);
      }
      vfx.triggerBuildup(cardImg, slamCol, handle.climaxDelay, buildupMeta);

      const targetTime = handle.startCtxTime + Math.max(0.15, handle.climaxDelay - 0.35);
      let fired = false;
      const tick = () => {
        if (!fired && audio.getCurrentTime() >= targetTime) {
          fired = true;
          fireClimaxCGI(card, "holster", prevCard);
          activeRafId = null;
          return;
        }
        if (!fired) activeRafId = requestAnimationFrame(tick);
      };
      activeRafId = requestAnimationFrame(tick);
    } else {
      const fallbackDelay = Math.max(0.65, Math.min(2.2, card.sfxClimax || 1.35));
      if (driver3D && driver3D.triggerVFXBuildup) {
        driver3D.triggerVFXBuildup(card, fallbackDelay, "holster", prevCard);
      }
      vfx.triggerBuildup(cardImg, slamCol, fallbackDelay, buildupMeta);
      flyEndTimer = setTimeout(() => {
        fireClimaxCGI(card, "holster", prevCard);
        flyEndTimer = null;
      }, Math.round(fallbackDelay * 1000));
    }
  }

  async function closeBeltAndTrigger() {
    hideBookerEmergedCard();
    closeDrawer();
    if (currentState === STATE.OPENED && !insertedCard) {
      if (driver3D && driver3D.clearStagedCard) driver3D.clearStagedCard();
      currentState = STATE.IDLE;
      transformedCard = null;
      triggerCameraOpen(false);
      audio.stopAll();
      audio.playLatchClose();
      setAnnouncement("LOCKED", driverMode === "neo" ? "NEO DECADE" : "DECADE");
      updateHUD();
      return;
    }
    if (currentState !== STATE.CARD_INSERTED || !insertedCard) return;

    cancelChoreography();
    const card = insertedCard;
    const prevCard = activeFormState.card || null;
    const cardImg = getCardImage(card.thumb);
    const cinemaMeta = (vfxQuality === "cinema" && driver3D && driver3D.getVFXCinemaMeta)
      ? driver3D.getVFXCinemaMeta(card)
      : null;
    const buildupCol = (cinemaMeta && cinemaMeta.accentColor) || card.coreColor || "#e6005c";
    const buildupMeta = cinemaMeta && cinemaMeta.isCustom
      ? { ...card, _cinemaCustom: true, _cinemaColor: cinemaMeta.accentColor }
      : card;
    closeBeltVisualOnly(card);

    const handle = await audio.playManualTransform(card, driverMode, closeOffsetSec);
    if (handle) {
      syncVFXOrigin();
      if (driver3D && driver3D.triggerVFXBuildup) {
        driver3D.triggerVFXBuildup(card, handle.climaxDelay, "base", prevCard);
      }
      vfx.triggerBuildup(cardImg, buildupCol, handle.climaxDelay, buildupMeta);

      const targetTime = handle.startCtxTime + Math.max(0.15, handle.climaxDelay - 0.35);
      let fired = false;
      const tick = () => {
        if (!fired && audio.getCurrentTime() >= targetTime) {
          fired = true;
          fireClimaxCGI(card, "base", prevCard);
          activeRafId = null;
          return;
        }
        if (!fired) activeRafId = requestAnimationFrame(tick);
      };
      activeRafId = requestAnimationFrame(tick);
    } else {
      const fallbackDelay = Math.max(0.65, Math.min(2.2, card.sfxClimax || 1.35));
      if (driver3D && driver3D.triggerVFXBuildup) {
        driver3D.triggerVFXBuildup(card, fallbackDelay, "base", prevCard);
      }
      vfx.triggerBuildup(cardImg, buildupCol, fallbackDelay, buildupMeta);
      flyEndTimer = setTimeout(() => {
        fireClimaxCGI(card, "base", prevCard);
        flyEndTimer = null;
      }, Math.round(fallbackDelay * 1000));
    }
  }

  function toggleBelt() {
    if (beltForm === "complete") {
      if (holsterCardState === "inserted" && holsterInsertedCard) {
        triggerHolsteredCoreCard();
        return;
      }
      const coreLabel = driverMode === "neo" ? "品红驱动器" : "白帝驱动器";
      setAnnouncement("RIGHT HOLSTER", `右腰${coreLabel}就绪 · 点击左腰 Ride Booker 卡盒选卡`);
      return;
    }
    if (currentState === STATE.IDLE || currentState === STATE.TRANSFORMED) {
      openBelt();
    } else {
      closeBeltAndTrigger();
    }
  }

  function resetDriver() {
    hideBookerEmergedCard();
    closeDrawer();
    cancelChoreography();
    beltForm = "base";
    currentState = STATE.IDLE;
    insertedCard = null;
    transformedCard = null;
    holsterCardState = "empty";
    holsterInsertedCard = null;
    holsterTriggeredCard = null;
    activeFormState = { form: "none", riderKey: null, card: null };
    audio.stopAll();
    if (driver3D) driver3D.resetKTouch();
    if (stageHoverPill) stageHoverPill.classList.add("hidden");
    setAnnouncement("READY", "NONE · 拉开握把后点击卡盒变身 DECADE");
    updateHUD();
    prewarmActiveBookerCards({ delayMs: 400 });
  }

  function setDriverMode(mode) {
    const next = mode === "neo" ? "neo" : "classic";
    hideBookerEmergedCard();
    closeDrawer();

    if (next === driverMode) {
      if (beltForm === "complete") {
        exitCompleteToBase({ toView: null });
      }
      return;
    }

    const wasComplete = beltForm === "complete";
    cancelChoreography();
    if (driver3D && driver3D.clearStagedCard) driver3D.clearStagedCard();
    activeFormState = { form: "none", riderKey: null, card: null };
    insertedCard = null;
    transformedCard = null;
    currentState = STATE.IDLE;
    if (wasComplete) {
      beltForm = "base";
      holsterCardState = "empty";
      holsterInsertedCard = null;
      holsterTriggeredCard = null;
      if (driver3D && driver3D.clearHolsteredCard) driver3D.clearHolsteredCard();
    }

    driverMode = next;
    if (btnClassic) btnClassic.classList.toggle("active", next === "classic");
    if (btnNeo) btnNeo.classList.toggle("active", next === "neo");
    if (viewKtouchLabel) {
      viewKtouchLabel.textContent = next === "neo" ? "神主终端 21" : "神主终端";
    }
    renderDriverVisuals(next);
    if (driver3D && driver3D.viewMode === "ktouch") {
      preloadKTouchVoices(next);
      if (driver3D.setKTouchOperating) driver3D.setKTouchOperating(true);
    }
    if (driver3D) updateViewUI(driver3D.viewMode);
    setAnnouncement("MODE SWITCH", next === "neo" ? "品红基础态（新十年卡池）· 状态已重置为 NONE" : "白帝基础态（旧十年卡池）· 状态已重置为 NONE");
    updateHUD();
    prewarmActiveBookerCards({ delayMs: 400 });
    requestAnimationFrame(syncVFXOrigin);
  }

  function updateViewUI(viewMode) {
    if (stageCamera) stageCamera.dataset.view = viewMode;
    viewBtns.forEach((b) => b.classList.toggle("active", b.dataset.view === viewMode));
    requestAnimationFrame(syncVFXOrigin);
  }

  function initDriver3D() {
    if (driver3D || !window.Decadriver3D || !driverStageEl) return;
    driver3D = new window.Decadriver3D(driverStageEl, {
      onWingGrabStart: () => {
        audio.warmupCore();
      },
      onToggleBelt: () => {
        toggleBelt();
      },
      onDragProgress: (next) => {
        currentDragProgress = next;
      },
      onDragEnd: (finalProgress) => {
        const isCurrentlyOpen = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED;
        if (!isCurrentlyOpen && finalProgress > 0.45) {
          openBelt();
        } else if (isCurrentlyOpen && finalProgress <= 0.45) {
          closeBeltAndTrigger();
        } else {
          setOpenProgress(isCurrentlyOpen ? 1 : 0);
        }
      },
      onViewModeChange: (vm) => {
        updateViewUI(vm);
      },
      onStagedCardFlip: (card, _target, meta = {}) => {
        triggerHaptic(16);
        playCardFlipSfx();
        if (meta && meta.auto) {
          setAnnouncement("AUTO INSERT", `${card.cardName} · 长按自动旋转插入卡槽！`);
        } else {
          setAnnouncement("CARD FLIPPED", `${card.cardName} · 请按住卡片手动向下拉入卡槽`);
        }
      },
      onStagedCardSlotted: (card, target) => {
        handleStagedCardSlotted(card, target);
      },
      onHoverPart: (info) => {
        if (!stageHoverPill) return;
        if (!info) {
          stageHoverPill.classList.add("hidden");
          return;
        }
        if (info.kind === "staged_card") {
          stageHoverPill.textContent = info.phase === "hover_flipped"
            ? "按住卡片手动向下拉入卡槽"
            : "点击卡片旋转 180°";
        } else if (info.kind === "assembly") {
          const isNeo = driverMode === "neo";
          const coreName = isNeo ? "右腰品红驱动器" : "右腰白帝驱动器";
          const isGripOpen = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED;
          const labels = {
            driver: isGripOpen
              ? "点击或向内拖拽握把 · 推合驱动器"
              : "点击或向外拖拽握把 · 拉开驱动器 90°",
            ktouch_empty: isNeo ? "点击插入 · DX K-Touch 21 面板卡" : "点击插入 · 白帝神主面板卡",
            holstered_core: holsterCardState === "inserted"
              ? `${coreName}（已插卡）· 点击触发必杀/技能！`
              : `${coreName} · 通过左腰卡盒选卡插入`,
            booker: (beltForm === "complete" || isGripOpen)
              ? (useCustomBooker ? "点击 Ride Booker 卡盒 · 打开自定义卡盒方案" : "点击 Ride Booker 卡盒 · 查看当前可用变身/技能卡")
              : "请先拉开驱动器握把后再点击 Ride Booker 选卡",
            right_hip_ktouch: isNeo
              ? "点击空白卡扣 · 召唤神主终端 21"
              : "点击空白卡扣 · 召唤神主终端"
          };
          stageHoverPill.textContent = labels[info.part] || "";
        } else if (info.kind === "ktouch_green_btn") {
          if (beltForm === "complete") {
            stageHoverPill.textContent = "右侧绿色键 · 点击清除当前召唤选择";
          } else {
            stageHoverPill.textContent = driverMode === "neo"
              ? "右侧绿色确认键 · 点击激活品红神主 21 变身"
              : "右侧绿色确认键 · 点击激活白帝神主变身";
          }
        } else if (info.kind === "ktouch_tile" && info.tile) {
          let tip;
          if (beltForm === "complete") {
            tip = info.tile.action === "final"
              ? "（点击触发已选骑士最终形态召唤！）"
              : info.tile.action === "cancel"
                ? "（取消当前召唤选择）"
                : info.tile.action === "activate"
                  ? "（帝骑最终攻击驾驭音效）"
                  : info.tile.noSummon
                    ? "（点击播放独立语音）"
                    : "（召唤模式 · 可多选骑士后按 F 依次召唤，重复自动舍弃）";
          } else {
            const ktSt = driver3D && driver3D.getKTouchState ? driver3D.getKTouchState(driverMode) : null;
            const readyNow = Boolean(ktSt && ktSt.standbyRingActive);
            tip = info.tile.action === "activate"
              ? (readyNow ? "（待机音就绪 · 点击激活完全形态变身！）" : "（需全部点亮并响起待机音后方可激活）")
              : info.tile.action === "cancel"
                ? "（清除已选纹章并停止待机音）"
                : info.tile.action === "final"
                  ? (driverMode === "neo"
                    ? (readyNow ? "（待机音就绪 · 点击激活品红神主 21 变身！）" : "（需全部点亮并响起待机音后方可激活）")
                    : "（最终必杀 F）")
                  : "（点按/滑动点亮背光）";
          }
          stageHoverPill.textContent = `${info.tile.num} · ${info.tile.name}${tip}`;
        }
        stageHoverPill.classList.toggle("hidden", !stageHoverPill.textContent);
      },
      onHolsteredCoreClick: () => {
        if (beltForm === "complete" && holsterCardState === "inserted" && holsterInsertedCard) {
          triggerHolsteredCoreCard();
          return;
        }
        if (beltForm === "complete") {
          const coreLabel = driverMode === "neo" ? "品红驱动器" : "白帝驱动器";
          setAnnouncement("RIGHT HOLSTER", `右腰${coreLabel}就绪 · 请点击左腰 Ride Booker 卡盒选卡`);
        }
      },
      onBookerClick: () => {
        audio.warmupCore();
        const isGripOpen = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED;
        if (beltForm === "base" && !isGripOpen) {
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.72);
          setAnnouncement("NEED OPEN", "请先拉开驱动器握把，才能从 Ride Booker 卡盒选卡！");
          return;
        }
        playRideBookerRevSfx();
        showBookerEmergedCard();
        setAnnouncement(
          "RIDE BOOKER",
          useCustomBooker ? "自定义卡盒卡片已弹出 · 点击进入自配方案" : "卡盒卡片已弹出 · 点击查看当前可用卡片"
        );
      },
      onRightHipSummonKTouch: () => {
        if (beltForm !== "base") return;
        const isGripOpen = currentState === STATE.OPENED || currentState === STATE.CARD_INSERTED || (driver3D && driver3D.openProgress >= 0.65);
        if (!isGripOpen) return;
        audio.warmupCore();
        triggerHaptic(28);
        hideBookerEmergedCard();
        if (drawerState.open) closeDrawer();
        preloadKTouchVoices(driverMode);
        if (driver3D) driver3D.setViewMode("ktouch");
      },
      onKTouchTileClick: (tile, res, meta = {}) => {
        if (!res) return;
        const era = res.era || driverMode;
        const isNeo = era === "neo";
        const ktLabel = isNeo ? "K-TOUCH 21" : "K-TOUCH";
        const summonMap = isNeo ? NEO_FINAL_SUMMON_MAP : CLASSIC_FINAL_SUMMON_MAP;

        const isFreshRiderTap = Boolean(
          !res.needsCard &&
          tile &&
          (res.action === "summon_select" || (res.action === "toggle" && !res.wasAlreadyLit))
        );
        if (!res.needsCard && res.action !== "summon_duplicate") {
          triggerHaptic(15);
        }
        if (isFreshRiderTap && driver3D && driver3D.triggerVFXKTouchTileTap) {
          driver3D.triggerVFXKTouchTileTap(tile.row, tile.col, tile.color || "#ff2855", tile.id, era);
        }

        if (res.needsCard) {
          insertCompletePanelCard();
          return;
        }
        if (res.action === "summon_duplicate") {
          const qNames = (res.queue || []).map((id) => (summonMap[id] ? summonMap[id].name.split(" ")[0] : id.toUpperCase())).join(" · ");
          setAnnouncement("已选过 · 重复舍弃", `已选 ${res.litCount} 位 (${qNames}) · 可继续加选或按 F 依次召唤`);
          return;
        }
        if (res.action === "summon_select") {
          stopKTouchStandbyRing();
          if (holsterCardState === "inserted") {
            holsterCardState = "empty";
            holsterInsertedCard = null;
            if (driver3D && driver3D.clearHolsteredCard) driver3D.clearHolsteredCard();
          }
          playKTouchVoice(tile.id, { withTouchPip: true, era });
          const q = res.queue && res.queue.length ? res.queue : [tile.id];
          if (q.length === 1) {
            const targetSpec = summonMap[tile.id];
            setAnnouncement("SUMMON READY", `已选 ${tile.name}! · 可继续点选多位，或按 F 召唤 ${targetSpec ? targetSpec.name : "最终形态"}`);
          } else {
            const qNames = q.map((id) => (summonMap[id] ? summonMap[id].name.split(" ")[0] : id.toUpperCase())).join(" → ");
            setAnnouncement(`MULTI SUMMON (${q.length})`, `已选 ${q.length} 位：${qNames} · 按 F 依次召唤最终形态！`);
          }
          return;
        }
        if (res.action === "complete_voice_only") {
          stopKTouchStandbyRing();
          playKTouchVoice(tile.id, { withTouchPip: true, era });
          setAnnouncement(ktLabel, `${tile.name}!（请点选 W ～ BUILD 纹章再按 F 键召唤最终形态）`);
          return;
        }
        if (res.action === "summon_execute") {
          const targets = (res.riderIds && res.riderIds.length) ? res.riderIds : [res.riderId];
          playFinalFormSummon(targets, era);
          return;
        }
        if (res.action === "summon_need_rider") {
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.70);
          setAnnouncement("SUMMON HINT", isNeo ? "请先点选 W ～ BUILD 任意骑士纹章，再按 F 键召唤最终形态" : "请先点选任意平成骑士纹章，再按 F 键召唤最终形态");
          return;
        }
        if (res.action === "complete_decade") {
          stopKTouchStandbyRing();
          stopKTouchTouchChime();
          audio.stopActiveCue();
          audio.playClipUrl(CLASSIC_DECADE_FAR_URL, 0, "FINAL ATTACK RIDE — DECADE");
          setAnnouncement("FINAL ATTACK RIDE", "DECADE!（仅音效）");
          return;
        }

        // Pre-transform K-Touch / K-Touch 21 Mode
        if (res.action === "need_standby_ready") {
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.70);
          const req = res.requiredCount || (isNeo ? 11 : 9);
          const keyLabel = isNeo ? "F 键" : "DECADE 纹章";
          if (!res.allLit) {
            setAnnouncement("NEED ALL CRESTS", `请先点亮全部 ${req} 位骑士纹章（当前 ${res.litCount}/${req}），待机音响起后再按 ${keyLabel} 变身`);
          } else {
            setAnnouncement("WAIT STANDBY", `请等待待机提示音响起后再点击 ${keyLabel} 变身！`);
          }
          return;
        }
        if (res.action === "activate" || res.activated) {
          stopKTouchStandbyRing();
          playClassicTouchChime(CLASSIC_KTOUCH_TOUCH_CHIME_URL, 0.72);
          triggerCompleteTransform({ allReadyOverride: true });
        } else if (res.action === "cancel") {
          stopKTouchStandbyRing();
          stopKTouchTouchChime();
          audio.stopActiveCue();
          if (summonHudTimers.length > 0) {
            summonHudTimers.forEach((tid) => clearTimeout(tid));
            summonHudTimers = [];
          }
          if (driver3D && driver3D.clearVFX3D) driver3D.clearVFX3D();
          vfx.clearEffects();
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.78);
          setAnnouncement(ktLabel, res.mode === "complete" ? "已清除当前召唤选择" : "已清除全部纹章背光");
        } else if (res.action === "final") {
          playKTouchVoice("final_f", { withTouchPip: true, era });
          setAnnouncement(ktLabel, "FINAL KAMEN RIDE! (F)");
        } else {
          playKTouchVoice(tile.id, { withTouchPip: true, era });
          const prefix = meta && meta.isSwipe ? "滑触 · " : "";
          const req = res.requiredCount || (isNeo ? 11 : 9);
          if (res.allReady || res.allNineReady) {
            setAnnouncement(
              `${ktLabel} ${req}/${req}`,
              isNeo
                ? `${prefix}${tile.name}! · 十一位骑士全亮，等待待机提示音响起后按 F 键变身！`
                : `${prefix}${tile.name}! · 九大骑士全亮，等待待机提示音响起后按 DECADE 变身！`
            );
            const vSpec = (isNeo ? NEO_KTOUCH_VOICES : CLASSIC_KTOUCH_VOICES)[tile.id];
            const ringDelayMs = Math.max(850, Math.round(((vSpec ? vSpec.dur : 0.85) + 0.42) * 1000));
            startKTouchStandbyRing({ delayMs: ringDelayMs, era });
          } else {
            setAnnouncement(ktLabel, `${prefix}${tile.name}! ● (${res.litCount}/${req})`);
          }
        }
      },
      onKTouchGreenBtnClick: (res) => {
        if (!res) return;
        if (res.needsCard) {
          insertCompletePanelCard();
          return;
        }
        if (res.action === "need_standby_ready") {
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.70);
          const isNeo = driverMode === "neo";
          const req = res.requiredCount || (isNeo ? 11 : 9);
          const keyLabel = isNeo ? "F 键" : "DECADE 纹章";
          setAnnouncement(
            res.allLit ? "WAIT STANDBY" : "NEED ALL CRESTS",
            res.allLit
              ? "请等待待机提示音响起后再激活变身！"
              : `请先点亮全部 ${req} 位骑士纹章（当前 ${res.litCount}/${req}），待机音响起后再按 ${keyLabel} 变身`
          );
          return;
        }
        if (res.action === "clear_complete") {
          stopKTouchStandbyRing();
          stopKTouchTouchChime();
          audio.stopActiveCue();
          if (summonHudTimers.length > 0) {
            summonHudTimers.forEach((tid) => clearTimeout(tid));
            summonHudTimers = [];
          }
          if (driver3D && driver3D.clearVFX3D) driver3D.clearVFX3D();
          vfx.clearEffects();
          playClassicTouchChime(CLASSIC_KTOUCH_CANCEL_URL, 0.76);
          setAnnouncement(driverMode === "neo" ? "K-TOUCH 21" : "K-TOUCH", "已清除当前召唤选择");
          return;
        }
        stopKTouchStandbyRing();
        playClassicTouchChime(CLASSIC_KTOUCH_TOUCH_CHIME_URL, 0.72);
        triggerCompleteTransform({ allReadyOverride: true });
      }
    });
    driver3D.setMode(driverMode);
    if (!hasSavedVfxQuality && driver3D.getRecommendedVFXQuality) {
      applyVFXQuality(driver3D.getRecommendedVFXQuality(), { persist: false });
    } else if (driver3D.setVFXQuality) {
      driver3D.setVFXQuality(vfxQuality);
    }
    applyFpsCap(targetFpsCap, { persist: false });
    updateViewUI(driver3D.viewMode);
    updateHUD();
  }

  // Event Bindings
  if (btnClassic) btnClassic.addEventListener("click", () => setDriverMode("classic"));
  if (btnNeo) btnNeo.addEventListener("click", () => setDriverMode("neo"));

  viewBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.view;
      if (target === "ktouch") {
        preloadKTouchVoices(driverMode);
      }
      if (driver3D) driver3D.setViewMode(target);
    });
  });

  if (btnAllCards) {
    btnAllCards.addEventListener("click", openAllCardsHub);
  }

  if (btnVfxQuality) {
    btnVfxQuality.addEventListener("click", () => {
      const idx = VFX_QUALITY_ORDER.indexOf(vfxQuality);
      const next = VFX_QUALITY_ORDER[(idx + 1) % VFX_QUALITY_ORDER.length];
      applyVFXQuality(next, { persist: true });
      setAnnouncement("VFX LEVEL", `特效档位：${VFX_QUALITY_SHORT[next]}`);
    });
  }
  applyVFXQuality(vfxQuality, { persist: false });

  if (btnSound) {
    btnSound.addEventListener("click", () => {
      audio.soundEnabled = !audio.soundEnabled;
      if (!audio.soundEnabled) {
        stopKTouchStandbyRing();
        stopKTouchTouchChime();
        audio.stopAll();
      }
      btnSound.classList.toggle("active", audio.soundEnabled);
      if (soundStateText) soundStateText.textContent = audio.soundEnabled ? "开" : "关";
    });
  }

  if (btnReset) btnReset.addEventListener("click", resetDriver);

  if (btnFpsCap) {
    btnFpsCap.addEventListener("click", () => {
      const next = targetFpsCap >= 60 ? 30 : 60;
      applyFpsCap(next, { persist: true });
      setAnnouncement("FPS LIMIT", `帧率切换：${next} FPS`);
    });
  }
  applyFpsCap(targetFpsCap, { persist: false });

  if (btnHideUi) {
    btnHideUi.addEventListener("click", () => {
      setUiHiddenMode(true);
    });
  }
  if (btnRestoreUi) {
    btnRestoreUi.addEventListener("click", () => {
      setUiHiddenMode(false);
    });
  }

  if (bookerEmergedCardBtn) {
    bookerEmergedCardBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openBookerSmartDrawer();
    });
  }

  if (pickerBackBtn) pickerBackBtn.addEventListener("click", goDrawerBack);
  if (pickerCloseBtn) pickerCloseBtn.addEventListener("click", closeDrawer);

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (drawerState.open) closeDrawer();
      else if (bookerEmergedVisible) hideBookerEmergedCard();
      else if (uiHiddenMode) setUiHiddenMode(false);
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      toggleBelt();
    } else if (e.key === "r" || e.key === "R") {
      resetDriver();
    } else if (e.key === "h" || e.key === "H") {
      setUiHiddenMode(!uiHiddenMode);
    }
  });

  if (window.Decadriver3D) {
    initDriver3D();
  } else {
    window.addEventListener("decadriver3d-ready", initDriver3D, { once: true });
  }

  // Prevent long-press browser/WebView context menu on mobile so long-press card auto-insert works smoothly
  window.addEventListener("contextmenu", (e) => {
    e.preventDefault();
  });

  // Pause 3D/2D render loops & suspend WebAudio when backgrounded or screen-locked; resume cleanly on return
  const syncBackgroundState = (hidden) => {
    if (driver3D && driver3D.setPaused) driver3D.setPaused(hidden);
    if (vfx && vfx.setPaused) vfx.setPaused(hidden);
    if (hidden) {
      if (audio.suspendForBackground) audio.suspendForBackground();
    } else {
      if (audio.resumeFromBackground) audio.resumeFromBackground();
    }
  };
  document.addEventListener("visibilitychange", () => {
    syncBackgroundState(Boolean(document.hidden));
  });
  window.addEventListener("pagehide", () => syncBackgroundState(true));
  window.addEventListener("pageshow", () => syncBackgroundState(false));
  // Ensure suspended Android AudioContext resumes immediately on next touch after unlock/return
  window.addEventListener("pointerdown", () => {
    if (audio.ctx && audio.ctx.state === "suspended") {
      audio.ctx.resume().catch(() => {});
    }
  }, true);

  // Boot
  renderDriverVisuals(driverMode);
  window.loadRealCardCatalog().then((cards) => {
    allCards = cards;
    updateHUD();
    prewarmActiveBookerCards({ delayMs: 800 });
  });
})();
