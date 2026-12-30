// Real Rider Card Catalog & Ear-Verified Audio Cue Mapping

const RIDER_ACCENTS = {
  "01": "#d92638", // Kuuga
  "02": "#f59e0b", // Agito
  "03": "#ef4444", // Ryuki
  "04": "#be123c", // Faiz
  "05": "#38bdf8", // Blade
  "06": "#a855f7", // Hibiki
  "07": "#00d4ff", // Kabuto
  "08": "#ef4444", // Den-O
  "09": "#fbbf24", // Kiva
  "10": "#e6005c", // Decade
  "11": "#22c55e", // W
  "12": "#eab308", // OOO
  "13": "#38bdf8", // Fourze
  "14": "#f43f5e", // Wizard
  "15": "#fb923c", // Gaim
  "16": "#ef4444", // Drive
  "17": "#fdba74", // Ghost
  "18": "#a3e635", // Ex-Aid
  "19": "#3b82f6", // Build
  "20": "#e6005c", // Zi-O
  "21": "#bef264"  // Zero-One
};

const RIDER_QUOTES = {
  "01": "“请看着吧！我的变身！”",
  "02": "“超越人类极限的觉醒之光！”",
  "03": "“不战斗就无法生存！”",
  "04": "“Standing By... Complete!”",
  "05": "“Turn Up! 即使面对命运也要挥剑！”",
  "06": "“锻炼完毕！清澈之音！”",
  "07": "“行天之道，总司一切！”",
  "08": "“老子，参上！”",
  "09": "“Wake Up! 解放宿命之锁！”",
  "10": "“我只是个路过的假面骑士，给我记好了！”",
  "11": "“来吧，细数你的罪恶吧！”",
  "12": "“TaToBa! 有一点零钱和明天就能活下去！”",
  "13": "“宇宙来了！！”",
  "14": "“现在是 Show Time！”",
  "15": "“从现在开始就是我的舞台了！”",
  "16": "“陪我跑一圈吧！Start Your Engine!”",
  "17": "“燃烧生命吧！”",
  "18": "“没有我不能通关的游戏！”",
  "19": "“胜利的法则已经决定了！”",
  "20": "“感觉莫名其妙就能行得通！”",
  "21": "“能阻止你的人只有一个，那就是我！”"
};

function classifyCard(raw) {
  const rider = raw.rider || "";
  const card = raw.card || "";
  const upper = card.toUpperCase();

  let category = "heisei1";
  let eraNum = "10";
  let coreColor = "#00e89d";
  let quote = "“假面驾驭！穿越次元的骑士之力！”";

  if (rider.startsWith("昭和")) {
    category = "showa";
    coreColor = "#ef4444";
    quote = "“昭和骑士的传奇力量！”";
  } else if (rider.startsWith("令和")) {
    category = "reiwa";
    eraNum = "21";
    coreColor = RIDER_ACCENTS["21"] || "#bef264";
    quote = RIDER_QUOTES["21"] || quote;
  } else {
    const match = rider.match(/平成\s*(\d+)/);
    if (match) {
      eraNum = match[1];
      const num = parseInt(eraNum, 10);
      if (num === 10) category = "decade";
      else if (num >= 1 && num <= 9) category = "heisei1";
      else category = "heisei2";
      coreColor = RIDER_ACCENTS[eraNum] || "#00e89d";
      quote = RIDER_QUOTES[eraNum] || quote;
    }
  }

  // Map to ear-verified AUDIO_CUES id
  let cueIndex = 2; // Default Decade Movie Henshin
  if (category === "decade") {
    if (card.includes("神主牌")) cueIndex = 38;
    else if (upper.includes("COMPLETE")) cueIndex = 38;
    else if (upper.includes("BLAST")) cueIndex = 4;
    else if (upper.includes("SLASH") || upper.includes("REKKA")) cueIndex = 5;
    else if (upper.includes("INVISIBLE")) cueIndex = 6;
    else if (upper.includes("ILLUSION")) cueIndex = 7;
    else if (upper.includes("ALL RIDER")) cueIndex = 3;
    else cueIndex = 2;
  } else if (category === "heisei1") {
    const num = parseInt(eraNum, 10);
    if (num >= 1 && num <= 9) {
      const isBase = upper === "KUUGA" || upper === "AGITO" || upper === "RYUKI" ||
        upper === "FAIZ" || upper === "BLADE" || upper === "HIBIKI" ||
        upper === "KABUTO" || upper === "DEN-O" || upper === "KIVA";
      if (isBase) {
        cueIndex = 8 + num; // 9..17 (Kuuga..Kiva)
      } else {
        cueIndex = num === 9 ? 26 : 17 + num; // 18..26
      }
    }
  } else if (category === "heisei2") {
    const num = parseInt(eraNum, 10);
    cueIndex = 16 + num; // 11..20 -> 27..36 (W..Zi-O)
  } else {
    cueIndex = 3;
  }

  let typeLabel = "KAMEN RIDE";
  let prefixType = "kamen";
  const isFkafName = upper === "DECADE RIDER ALL RIDER";
  const isFfrName = upper === "KUUGA GOURAM" || upper === "AGITO TORNADOR" ||
    upper === "RYUKI DRAGREDER" || upper === "FAIZ BLASTER" ||
    upper === "BLADE BLADE" || upper === "HIBIKI ONGEKIKO" ||
    upper === "ZECTER KABUTO" || upper === "DEN-O DENLINER" ||
    upper === "DEN-O MOMOTAROS" || upper === "KIVA ARROW" ||
    upper === "DECADE DECADRIVER" || upper === "DECADE ALL RIDER" ||
    upper === "KAMEN RIDER W";
  const isFarName = upper.startsWith("RIDER ") || upper.startsWith("DECADE RIDER ");
  const isFormName = upper.includes("DRAGON FORM") || upper.includes("PEGASUS FORM") ||
    upper.includes("TITAN FORM") || upper.includes("STORM FORM") ||
    upper.includes("FLAME FORM") || upper.includes("AXEL FORM") ||
    upper === "DEN-O ROD" || upper === "DEN-O AX" || upper === "DEN-O GUN" ||
    upper === "DEN-O WING" || upper === "KIVA GARULU" || upper === "KIVA BASSHAA" ||
    upper === "KIVA DOGGA";
  const isAttackName = upper.includes("GIGANT") || upper.includes("STRIKE VENT") ||
    upper.includes("ADVENT") || upper.includes("VAJIN") || upper.includes("BASSHAR") ||
    upper === "BLADE METAL" || upper === "BLADE MACH" || upper === "ONGEKIBOU REKKA" ||
    upper === "ONIBI" || upper === "CLOCK UP" || upper.includes("SANJOU") ||
    upper.includes("TSURARETE") || upper.includes("NAKERUDE") || upper.includes("UTCHARI") ||
    upper.includes("TSUPPARI") || upper.includes("KIITENAI") ||
    upper === "DECADE SLASH" || upper === "DECADE BLAST" ||
    upper === "DECADE ILLUSION" || upper === "DECADE INVISIBLE" ||
    upper === "DECADE REKKA DAIZANTOU" || upper === "DECADE AMAZON";

  if (isFkafName) {
    typeLabel = "FINAL KAMEN ATTACK FORM RIDE";
    prefixType = "fkaf";
  } else if (isFfrName) {
    typeLabel = "FINAL FORM RIDE";
    prefixType = "ffr";
  } else if (isFarName) {
    typeLabel = "FINAL ATTACK RIDE";
    prefixType = "far";
  } else if (isFormName) {
    typeLabel = "FORM RIDE";
    prefixType = "form";
  } else if (isAttackName) {
    typeLabel = "ATTACK RIDE";
    prefixType = "attack";
  } else if (upper.includes("COMPLETE") || card.includes("神主牌") || upper.includes("ULTIMATE") ||
             upper.includes("SURVIVE") || upper.includes("MUTEKI") || upper.includes("GENIUS") ||
             upper.includes("KIWAMI") || upper.includes("INFINITY") || upper.includes("PUTOTYRA") ||
             upper.includes("COSMIC") || upper.includes("MUGEN") || upper === "DRIVE TYPE" ||
             upper === "W X" || upper.includes("GRAND ZI-O") || upper.includes("ZERO-TWO")) {
    typeLabel = "FINAL / COMPLETE";
  }

  const shortRider = rider
    .replace(/^平成\s*\d+\s*-\s*/, "")
    .replace(/^昭和\s*\d+\s*-\s*/, "")
    .replace(/^令和\s*\d+\s*-\s*/, "");

  return {
    id: `card-${raw.index}`,
    index: raw.index,
    riderRaw: rider,
    shortRider,
    category,
    eraNum,
    cardName: card,
    typeLabel,
    prefixType,
    quote,
    coreColor,
    cueIndex,
    sfx: raw.sfx || null,
    sfxDur: raw.sfxDur || 0,
    sfxCloseAt: (raw.sfxCloseAt !== undefined && raw.sfxCloseAt !== null) ? raw.sfxCloseAt : 0,
    sfxClimax: raw.sfxClimax || 0,
    thumb: raw.thumb,
    backThumb: raw.backThumb || "",
    full: raw.full
  };
}

async function loadRealCardCatalog() {
  const res = await fetch("assets/cards-data.json?v=20261226c37");
  const list = await res.json();
  return list.map(classifyCard);
}

window.loadRealCardCatalog = loadRealCardCatalog;
