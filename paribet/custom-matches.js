const { footballMarkets, pack } = require("./catalog");

const KICKOFF = "2026-12-28T16:00:00+03:00";

function eatLabel(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "16:00";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Dar_es_Salaam",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(at);
}

function eatDay(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Dar_es_Salaam",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(at);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function scriptFromGoals(times, finalHome, finalAway) {
  const htHome = times.filter((g) => g.side === "home" && g.min <= 45).length;
  const htAway = times.filter((g) => g.side === "away" && g.min <= 45).length;
  return {
    home: Number(finalHome) || 0,
    away: Number(finalAway) || 0,
    htHome,
    htAway,
    times
  };
}

function scoreAt(script, minute, finished) {
  const times = script?.times || [];
  let home = 0;
  let away = 0;
  for (const goal of times) {
    if (!finished && goal.min > minute) continue;
    if (goal.side === "home") home += 1;
    else away += 1;
  }
  if (finished) {
    home = Number(script?.home) || home;
    away = Number(script?.away) || away;
  }
  return {
    home,
    away,
    total: home + away,
    htHome: script?.htHome || 0,
    htAway: script?.htAway || 0,
    cornersHome: 0,
    cornersAway: 0,
    cardsHome: 0,
    cardsAway: 0,
    sets: []
  };
}

function clockFor(kickoff, now = new Date()) {
  const kick = Date.parse(kickoff || "");
  if (!Number.isFinite(kick)) {
    return { phase: "pre", period: "pre", live: false, minute: 0, clock: "16:00" };
  }
  const elapsed = (now.getTime() - kick) / 60000;
  if (elapsed < 0) {
    return { phase: "pre", period: "pre", live: false, minute: 0, clock: eatLabel(kickoff) };
  }
  if (elapsed < 45) {
    const minute = Math.min(45, Math.floor(elapsed) + 1);
    return { phase: "1h", period: "1h", live: true, minute, clock: minute + "'" };
  }
  if (elapsed < 60) {
    return { phase: "ht", period: "ht", live: true, minute: 45, clock: "HT" };
  }
  if (elapsed < 105) {
    const minute = Math.min(90, 46 + Math.floor(elapsed - 60));
    return { phase: "2h", period: "2h", live: true, minute, clock: minute + "'" };
  }
  return { phase: "ft", period: "ft", live: false, minute: 90, clock: "FT" };
}

function marketsFor(odds) {
  const markets = footballMarkets(0).map((group) => {
    if (group.id !== "1x2") return group;
    return {
      ...group,
      sels: group.sels.map((sel) => {
        const odd = Number(odds?.[sel.key]);
        return Number.isFinite(odd) && odd > 1 ? { ...sel, odd: Number(odd.toFixed(2)) } : sel;
      })
    };
  });
  return pack({}, markets);
}

function applyCustom(match, now = new Date()) {
  const row = { ...match, source: "custom" };
  const clock = clockFor(row.kickoff, now);
  const script = row.script || scriptFromGoals([], row.finalHome, row.finalAway);
  let result;
  if (row.scoreLocked) {
    const home = Number(row.scoreHome) || 0;
    const away = Number(row.scoreAway) || 0;
    result = {
      home,
      away,
      total: home + away,
      htHome: script.htHome || 0,
      htAway: script.htAway || 0,
      cornersHome: 0,
      cornersAway: 0,
      cardsHome: 0,
      cardsAway: 0,
      sets: []
    };
  } else if (clock.phase === "pre") {
    result = scoreAt({ ...script, times: [] }, 0, false);
  } else {
    result = scoreAt(script, clock.minute, clock.phase === "ft");
  }
  row.period = clock.period;
  row.live = clock.live;
  row.minute = clock.minute;
  row.clock = clock.clock;
  row.time = clock.phase === "pre" ? eatLabel(row.kickoff) : clock.clock;
  row.apiState = clock.phase === "pre" ? "pre" : clock.phase === "ft" ? "post" : "in";
  row.score = `${result.home}-${result.away}`;
  row.result = result;
  row.day = eatDay(row.kickoff);
  row.kickLabel = eatLabel(row.kickoff);
  if (clock.phase === "ft") row.completedAt = row.completedAt || new Date(Date.parse(row.kickoff) + 105 * 60000).toISOString();
  const priced = marketsFor(row.odds || {});
  row.markets = withFinalCorrectScore(priced.markets, row);
  row.odds = Object.assign({}, priced.odds);
  for (const group of row.markets) {
    for (const sel of group.sels || []) row.odds[sel.key] = sel.odd;
  }
  row.extra = priced.extra;
  return row;
}

function withFinalCorrectScore(markets, match) {
  const home = Number(match.finalHome);
  const away = Number(match.finalAway);
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 9 || away > 9) {
    return markets;
  }
  const key = "cs" + home + away;
  const label = home + "-" + away;
  const odd = Number(match.correctScoreOdd);
  const fallback = home === 5 && away === 3 ? 12.3 : 11.4;
  const price = Number.isFinite(odd) && odd > 1 ? Number(odd.toFixed(2)) : fallback;
  return markets.map((group) => {
    if (group.id !== "cs") return group;
    const sels = (group.sels || []).filter((sel) => sel.key !== key);
    sels.push({ key, label, odd: price });
    return { ...group, sels };
  });
}

function normalizeCustom(input, existing) {
  const base = existing || {};
  const home = String(input.home ?? base.home ?? "").trim();
  const away = String(input.away ?? base.away ?? "").trim();
  const kickoff = String(input.kickoff ?? base.kickoff ?? KICKOFF).trim();
  const oddsIn = input.odds || {};
  const odds = {
    1: Number(oddsIn[1] ?? oddsIn.home ?? base.odds?.[1] ?? 1.88),
    x: Number(oddsIn.x ?? oddsIn.draw ?? base.odds?.x ?? 3.35),
    2: Number(oddsIn[2] ?? oddsIn.away ?? base.odds?.[2] ?? 4.1)
  };
  const finalHome = Number(input.finalHome ?? base.finalHome ?? 0);
  const finalAway = Number(input.finalAway ?? base.finalAway ?? 0);
  const times = Array.isArray(input.goalTimes) ? input.goalTimes : base.script?.times || [];
  const rec = {
    id: base.id || input.id,
    source: "custom",
    sport: String(input.sport ?? base.sport ?? "football").trim() || "football",
    league: String(input.league ?? base.league ?? "Custom").trim() || "Custom",
    home,
    away,
    kickoff,
    active: input.active == null ? base.active !== false : Boolean(input.active),
    odds,
    correctScoreOdd: Number(input.correctScoreOdd ?? base.correctScoreOdd ?? 11.4),
    finalHome,
    finalAway,
    script: scriptFromGoals(times, finalHome, finalAway),
    scoreLocked: input.scoreLocked == null ? Boolean(base.scoreLocked) : Boolean(input.scoreLocked),
    scoreHome: Number(input.scoreHome ?? base.scoreHome ?? 0),
    scoreAway: Number(input.scoreAway ?? base.scoreAway ?? 0),
    stats: { possession: [50, 50], shots: [0, 0], corners: [0, 0] }
  };
  return rec;
}

const SEED = [
  normalizeCustom({
    id: "custom-genga-zumbaya",
    home: "Genga SC",
    away: "Zumbaya",
    sport: "football",
    league: "Custom",
    kickoff: KICKOFF,
    finalHome: 4,
    finalAway: 3,
    odds: { 1: 2.05, x: 3.4, 2: 3.55 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 11, side: "home" },
      { min: 18, side: "away" },
      { min: 29, side: "home" },
      { min: 41, side: "away" },
      { min: 63, side: "home" },
      { min: 74, side: "away" },
      { min: 86, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-pendt-garanyi",
    home: "Pendt",
    away: "Garanyi",
    sport: "football",
    league: "Custom",
    kickoff: KICKOFF,
    finalHome: 5,
    finalAway: 3,
    odds: { 1: 1.95, x: 3.5, 2: 3.8 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 8, side: "home" },
      { min: 16, side: "away" },
      { min: 24, side: "home" },
      { min: 37, side: "home" },
      { min: 52, side: "away" },
      { min: 61, side: "home" },
      { min: 73, side: "away" },
      { min: 88, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-hundry-machine",
    home: "Hundry",
    away: "Machine",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-28T22:45:00+03:00",
    finalHome: 3,
    finalAway: 2,
    odds: { 1: 2.15, x: 3.25, 2: 3.4 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 12, side: "home" },
      { min: 24, side: "away" },
      { min: 40, side: "home" },
      { min: 58, side: "away" },
      { min: 79, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-kimosk-zandsy",
    home: "Kimosk",
    away: "Zandsy",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-28T22:45:00+03:00",
    finalHome: 2,
    finalAway: 1,
    odds: { 1: 2.25, x: 3.2, 2: 3.3 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 18, side: "home" },
      { min: 36, side: "away" },
      { min: 71, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-thendry-espo",
    home: "Thendry",
    away: "Espo",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-29T16:00:00+03:00",
    finalHome: 2,
    finalAway: 3,
    odds: { 1: 2.35, x: 3.3, 2: 2.95 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 14, side: "home" },
      { min: 22, side: "away" },
      { min: 39, side: "away" },
      { min: 61, side: "home" },
      { min: 80, side: "away" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-inspef-singo",
    home: "Inspef",
    away: "Singo",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-29T16:00:00+03:00",
    finalHome: 3,
    finalAway: 1,
    odds: { 1: 1.92, x: 3.45, 2: 4.05 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 9, side: "home" },
      { min: 27, side: "away" },
      { min: 44, side: "home" },
      { min: 68, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-slip-nope-vox-wageb",
    home: "Slip Nope",
    away: "Vox Wageb",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-29T22:45:00+03:00",
    finalHome: 2,
    finalAway: 1,
    odds: { 1: 2.1, x: 3.35, 2: 3.5 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 19, side: "home" },
      { min: 41, side: "away" },
      { min: 67, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-ocean-do-snedr-tr",
    home: "Ocean Do",
    away: "Snedr Tr",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-29T22:45:00+03:00",
    finalHome: 3,
    finalAway: 4,
    odds: { 1: 2.55, x: 3.4, 2: 2.7 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 11, side: "home" },
      { min: 18, side: "away" },
      { min: 33, side: "home" },
      { min: 40, side: "away" },
      { min: 55, side: "away" },
      { min: 72, side: "home" },
      { min: 84, side: "away" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-kmary-hermas",
    home: "Kmary",
    away: "Hermas",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-30T16:00:00+03:00",
    finalHome: 1,
    finalAway: 2,
    odds: { 1: 2.45, x: 3.25, 2: 2.85 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 17, side: "away" },
      { min: 38, side: "home" },
      { min: 74, side: "away" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-vangst-man-pop",
    home: "Vangst",
    away: "Man Pop",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-30T16:00:00+03:00",
    finalHome: 4,
    finalAway: 1,
    odds: { 1: 1.78, x: 3.55, 2: 4.4 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 8, side: "home" },
      { min: 26, side: "home" },
      { min: 41, side: "away" },
      { min: 63, side: "home" },
      { min: 81, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-alhmv-dermas",
    home: "Alhmv",
    away: "Dermas",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-30T22:45:00+03:00",
    finalHome: 3,
    finalAway: 2,
    odds: { 1: 2.05, x: 3.4, 2: 3.6 },
    correctScoreOdd: 11.4,
    goalTimes: [
      { min: 12, side: "home" },
      { min: 21, side: "away" },
      { min: 36, side: "home" },
      { min: 58, side: "away" },
      { min: 77, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-anast-sport-fs",
    home: "Anast",
    away: "Sport Fs",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-30T22:45:00+03:00",
    finalHome: 3,
    finalAway: 1,
    odds: { 1: 1.88, x: 3.5, 2: 4.15 },
    correctScoreOdd: 12.3,
    goalTimes: [
      { min: 9, side: "home" },
      { min: 28, side: "away" },
      { min: 52, side: "home" },
      { min: 80, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-alimg-des-kimberl",
    home: "Alimg Des",
    away: "Kimberl",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-31T22:45:00+03:00",
    finalHome: 2,
    finalAway: 1,
    odds: { 1: 2.05, x: 3.35, 2: 3.55 },
    correctScoreOdd: 10.4,
    goalTimes: [
      { min: 16, side: "home" },
      { min: 38, side: "away" },
      { min: 74, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-gup-gf-kanda-tg",
    home: "Gup Gf",
    away: "Kanda Tg",
    sport: "football",
    league: "Custom",
    kickoff: "2026-12-31T22:45:00+03:00",
    finalHome: 3,
    finalAway: 2,
    odds: { 1: 2.15, x: 3.3, 2: 3.4 },
    correctScoreOdd: 11.6,
    goalTimes: [
      { min: 12, side: "home" },
      { min: 27, side: "away" },
      { min: 41, side: "home" },
      { min: 64, side: "away" },
      { min: 83, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-mistak-hp-gemip-sc",
    home: "Mistak Hp",
    away: "Gemip Sc",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-01T16:00:00+03:00",
    finalHome: 1,
    finalAway: 1,
    odds: { 1: 2.2, x: 3.15, 2: 3.45 },
    correctScoreOdd: 10.7,
    goalTimes: [
      { min: 22, side: "home" },
      { min: 68, side: "away" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-parnd-vb-himaly",
    home: "Parnd Vb",
    away: "Himaly",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-01T16:00:00+03:00",
    finalHome: 2,
    finalAway: 4,
    odds: { 1: 2.55, x: 3.4, 2: 2.65 },
    correctScoreOdd: 11.5,
    goalTimes: [
      { min: 14, side: "away" },
      { min: 29, side: "home" },
      { min: 41, side: "away" },
      { min: 58, side: "away" },
      { min: 73, side: "home" },
      { min: 86, side: "away" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-kasng-fg-zambioc",
    home: "Kasng Fg",
    away: "Zambioc",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-01T22:45:00+03:00",
    finalHome: 4,
    finalAway: 1,
    odds: { 1: 1.82, x: 3.55, 2: 4.2 },
    correctScoreOdd: 10.4,
    goalTimes: [
      { min: 11, side: "home" },
      { min: 28, side: "away" },
      { min: 44, side: "home" },
      { min: 67, side: "home" },
      { min: 84, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-selecp-spb-vb-proepely",
    home: "Selecp Spb Vb",
    away: "Proepely",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-01T22:45:00+03:00",
    finalHome: 3,
    finalAway: 2,
    odds: { 1: 2.1, x: 3.35, 2: 3.5 },
    correctScoreOdd: 11.3,
    goalTimes: [
      { min: 13, side: "home" },
      { min: 26, side: "away" },
      { min: 39, side: "home" },
      { min: 62, side: "away" },
      { min: 81, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-shuknr-doubd-cp",
    home: "Shuknr",
    away: "Doubd Cp",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-02T16:00:00+03:00",
    finalHome: 3,
    finalAway: 1,
    odds: { 1: 1.9, x: 3.45, 2: 4.05 },
    correctScoreOdd: 10.7,
    goalTimes: [
      { min: 12, side: "home" },
      { min: 27, side: "away" },
      { min: 51, side: "home" },
      { min: 78, side: "home" }
    ],
    active: true
  }),
  normalizeCustom({
    id: "custom-nature-sc-vb-hally-way",
    home: "Nature Sc Vb",
    away: "Hally Way",
    sport: "football",
    league: "Custom",
    kickoff: "2027-01-02T16:00:00+03:00",
    finalHome: 2,
    finalAway: 4,
    odds: { 1: 2.55, x: 3.4, 2: 2.65 },
    correctScoreOdd: 11.9,
    goalTimes: [
      { min: 9, side: "away" },
      { min: 21, side: "home" },
      { min: 38, side: "away" },
      { min: 55, side: "away" },
      { min: 70, side: "home" },
      { min: 84, side: "away" }
    ],
    active: true
  })
];

module.exports = {
  KICKOFF,
  SEED,
  applyCustom,
  clockFor,
  normalizeCustom,
  scriptFromGoals
};
