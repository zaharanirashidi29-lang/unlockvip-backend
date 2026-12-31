const axios = require("axios");
const { buildMatch } = require("./catalog");
const { applyBookOdds } = require("./bookodds");

const TZ = "Africa/Dar_es_Salaam";
const AHEAD_DAYS = 6;
const ESPN_HOSTS = [
  "https://site.web.api.espn.com/apis/site/v2/sports",
  "https://site.api.espn.com/apis/site/v2/sports"
];

function safeDate(value) {
  const d = value instanceof Date ? value : new Date(value || Date.now());
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function eatParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false
  });
  const out = {};
  for (const p of fmt.formatToParts(safeDate(date))) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  return out;
}

function ymd(date) {
  const p = eatParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

function ymdCompact(date) {
  return ymd(date).replace(/-/g, "");
}

function daysFromToday(date = new Date()) {
  const days = [];
  const start = safeDate(date);
  const p = eatParts(start);
  const noon = new Date(`${p.year}-${p.month}-${p.day}T12:00:00+03:00`);
  for (let i = 0; i <= AHEAD_DAYS; i++) {
    const d = new Date(noon.getTime() + i * 86400000);
    days.push({ iso: ymd(d), compact: ymdCompact(d), offset: i });
  }
  return days;
}

function americanToDec(raw) {
  if (raw == null || raw === "") return 0;
  const n = Number(String(raw).replace(/^\+/, ""));
  if (!Number.isFinite(n) || n === 0) return 0;
  return n > 0 ? Number((1 + n / 100).toFixed(2)) : Number((1 + 100 / Math.abs(n)).toFixed(2));
}

function pickOdds(comp) {
  const row = (comp?.odds || [])[0] || {};
  const ml = row.moneyline || {};
  const total = row.total || {};
  return {
    home: americanToDec(ml.home?.close?.odds || ml.home?.open?.odds),
    away: americanToDec(ml.away?.close?.odds || ml.away?.open?.odds),
    draw: americanToDec(ml.draw?.close?.odds || ml.draw?.open?.odds || row.drawOdds?.moneyLine),
    over: americanToDec(total.over?.close?.odds || total.over?.open?.odds),
    under: americanToDec(total.under?.close?.odds || total.under?.open?.odds)
  };
}

function competitorName(c) {
  return (
    c?.team?.displayName ||
    c?.athlete?.displayName ||
    c?.athlete?.shortName ||
    c?.athlete?.fullName ||
    ""
  );
}

function leagueName(event, comp, sportLabel) {
  const note = String(comp?.altGameNote || "").split(",")[0].trim();
  if (note) return note;
  if (comp?.league?.name) return comp.league.name;
  if (event?.league?.name) return event.league.name;
  if (comp?.group?.name && !/^Group /i.test(comp.group.name)) return comp.group.name;
  return sportLabel;
}

function mapState(status) {
  const type = status?.type || {};
  const state = String(type.state || "").toLowerCase();
  if (type.completed || state === "post") return "post";
  if (state === "in") return "in";
  return "pre";
}

function periodFrom(status, sport) {
  const state = mapState(status);
  if (state === "post") return "ft";
  if (state === "in") {
    const clock = String(status?.displayClock || status?.type?.shortDetail || "");
    if (/ht|half/i.test(clock)) return "ht";
    if (/2nd|2h|q3|q4/i.test(clock)) return "2h";
    return "1h";
  }
  return "pre";
}

function kickoffLabel(iso) {
  if (!iso) return "";
  const p = eatParts(new Date(iso));
  const today = eatParts();
  const t = `${p.hour}:${p.minute}`;
  if (`${p.year}-${p.month}-${p.day}` === `${today.year}-${today.month}-${today.day}`) return `Today ${t}`;
  const tomorrow = eatParts(new Date(Date.now() + 86400000));
  if (`${p.year}-${p.month}-${p.day}` === `${tomorrow.year}-${tomorrow.month}-${tomorrow.day}`) {
    return `Tomorrow ${t}`;
  }
  return `${p.day} ${monthName(p.month)} ${t}`;
}

function monthName(mm) {
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(mm) - 1] || mm;
}

function scoreOf(home, away, sport, state) {
  if (state === "pre") return "";
  if (sport === "tennis") return `${home.score || 0}-${away.score || 0}`;
  return `${Number(home.score || 0)}-${Number(away.score || 0)}`;
}

function toMatch(event, comp, sport, sportLabel) {
  const competitors = comp?.competitors || [];
  const home = competitors.find((c) => c.homeAway === "home") || competitors[0] || {};
  const away = competitors.find((c) => c.homeAway === "away") || competitors[1] || {};
  const homeName = competitorName(home);
  const awayName = competitorName(away);
  if (!homeName || !awayName) return null;
  const status = comp.status || event.status || {};
  const apiState = mapState(status);
  const kickoff = comp.startDate || event.date;
  const id = `e${comp.id || event.id}`;
  const realOdds = pickOdds(comp);
  const priced = Boolean(realOdds.home || realOdds.away || realOdds.draw || realOdds.over || realOdds.under);
  return buildMatch(
    {
      id,
      source: "espn",
      sport,
      league: leagueName(event, comp, sportLabel),
      home: homeName,
      away: awayName,
      kickoff,
      day: ymd(safeDate(kickoff)),
      time: apiState === "post" ? "FT" : apiState === "in" ? status.displayClock || "LIVE" : kickoffLabel(kickoff),
      displayClock: status.displayClock || status?.type?.shortDetail || "",
      apiState,
      period: periodFrom(status, sport),
      live: apiState === "in",
      score: scoreOf(home, away, sport, apiState),
      completedAt: apiState === "post" ? new Date().toISOString() : "",
      priced
    },
    realOdds
  );
}

function flattenTennis(event, sportLabel) {
  const rows = [];
  for (const group of event.groupings || []) {
    for (const comp of group.competitions || []) {
      const row = toMatch(event, comp, "tennis", group.grouping?.displayName || sportLabel);
      if (row) rows.push(row);
    }
  }
  return rows;
}

async function espnScoreboard(path, dates) {
  const params = { limit: 400 };
  if (dates) params.dates = dates;
  let lastStatus = 0;
  for (const host of ESPN_HOSTS) {
    const url = `${host}/${path}/scoreboard`;
    const res = await axios.get(url, {
      params,
      timeout: 20000,
      headers: { Accept: "application/json", "User-Agent": "Paribet/1.0" },
      validateStatus: () => true
    });
    lastStatus = res.status;
    if (res.status < 400 && res.data) return res.data.events || [];
  }
  if (lastStatus >= 400) console.log("espn scoreboard", path, dates || "live", lastStatus);
  return [];
}

const FEEDS = [
  { path: "soccer/all", sport: "football", label: "Football" },
  { path: "soccer/eng.1", sport: "football", label: "Premier League" },
  { path: "soccer/esp.1", sport: "football", label: "LaLiga" },
  { path: "soccer/ger.1", sport: "football", label: "Bundesliga" },
  { path: "soccer/ita.1", sport: "football", label: "Serie A" },
  { path: "soccer/fra.1", sport: "football", label: "Ligue 1" },
  { path: "soccer/ned.1", sport: "football", label: "Eredivisie" },
  { path: "soccer/por.1", sport: "football", label: "Primeira Liga" },
  { path: "soccer/usa.1", sport: "football", label: "MLS" },
  { path: "soccer/mex.1", sport: "football", label: "Liga MX" },
  { path: "soccer/bra.1", sport: "football", label: "Brasileirão" },
  { path: "soccer/arg.1", sport: "football", label: "Liga Profesional" },
  { path: "soccer/tur.1", sport: "football", label: "Süper Lig" },
  { path: "soccer/uefa.champions", sport: "football", label: "UCL" },
  { path: "soccer/uefa.europa", sport: "football", label: "UEL" },
  { path: "soccer/uefa.europa.conf", sport: "football", label: "UECL" },
  { path: "soccer/afc.champions", sport: "football", label: "AFC Champions" },
  { path: "soccer/caf.champions", sport: "football", label: "CAF Champions" },
  { path: "basketball/nba", sport: "basketball", label: "NBA" },
  { path: "basketball/wnba", sport: "basketball", label: "WNBA" },
  { path: "basketball/mens-college-basketball", sport: "basketball", label: "NCAA" },
  { path: "basketball/womens-college-basketball", sport: "basketball", label: "NCAAW" },
  { path: "hockey/nhl", sport: "hockey", label: "NHL" },
  { path: "tennis/atp", sport: "tennis", label: "ATP" },
  { path: "tennis/wta", sport: "tennis", label: "WTA" },
  { path: "football/nfl", sport: "football", label: "NFL" },
  { path: "baseball/mlb", sport: "baseball", label: "MLB" },
  { path: "mma/ufc", sport: "mma", label: "UFC" }
];

function eventsToMatches(events, feed) {
  const rows = [];
  for (const event of events || []) {
    if (feed.sport === "tennis" && event.groupings) {
      try {
        rows.push(...flattenTennis(event, feed.label));
      } catch (err) {
        console.log("fixture skip tennis", err.message);
      }
      continue;
    }
    for (const comp of event.competitions || []) {
      try {
        const row = toMatch(event, comp, feed.sport, feed.label);
        if (row) rows.push(row);
      } catch (err) {
        console.log("fixture skip", feed.path, err.message);
      }
    }
  }
  return rows;
}

async function fetchFeed(feed, compact) {
  try {
    const events = await espnScoreboard(feed.path, compact);
    return eventsToMatches(events, feed);
  } catch (err) {
    console.log("fixture feed", feed.path, compact || "live", err.message);
    return [];
  }
}

async function fetchDay(compact) {
  const packs = await Promise.all(FEEDS.map((feed) => fetchFeed(feed, compact)));
  return packs.flat();
}

async function fetchLiveBoards() {
  const packs = await Promise.all(FEEDS.map((feed) => fetchFeed(feed, null)));
  return packs.flat();
}

function titleFor(matches) {
  const today = ymd();
  const days = [...new Set(matches.map((m) => m.day).filter(Boolean))].sort();
  if (!days.length) return "Today & upcoming";
  const first = days[0];
  const last = days[days.length - 1];
  if (first === last && first === today) return `Today ${Number(first.slice(8))} ${monthName(first.slice(5, 7))}`;
  return `${Number(first.slice(8))} ${monthName(first.slice(5, 7))} – ${Number(last.slice(8))} ${monthName(last.slice(5, 7))}`;
}

function withBookOdds(target, source) {
  if (!source?.priced || target?.priced) return target;
  return {
    ...target,
    priced: true,
    odds: source.odds,
    markets: source.markets,
    extra: source.extra
  };
}

function preferRow(prev, next) {
  if (!prev) return next;
  if (!next) return prev;
  const rank = (m) => (m.live || m.apiState === "in" ? 3 : m.apiState === "post" || m.period === "ft" ? 1 : 2);
  let chosen = next;
  if (rank(next) > rank(prev)) chosen = next;
  else if (rank(next) < rank(prev)) chosen = prev;
  else if ((next.score || "").length > (prev.score || "").length) chosen = next;
  else if ((next.displayClock || "").length > (prev.displayClock || "").length) chosen = next;
  else if (prev.priced && !next.priced) chosen = prev;
  const other = chosen === next ? prev : next;
  return withBookOdds(chosen, other);
}

async function loadFixtures() {
  const days = daysFromToday();
  const byId = new Map();

  const liveRows = await fetchLiveBoards();
  for (const row of liveRows) {
    if (row?.id) byId.set(row.id, preferRow(byId.get(row.id), row));
  }

  const dayPacks = await Promise.all(days.map((d) => fetchDay(d.compact)));
  for (const rows of dayPacks) {
    for (const row of rows) {
      if (row?.id) byId.set(row.id, preferRow(byId.get(row.id), row));
    }
  }

  const allowed = new Set(days.map((d) => d.iso));
  const today = ymd();
  const matches = [...byId.values()]
    .filter((m) => {
      if (m.live || m.apiState === "in") return true;
      if (!m.day) return true;
      return allowed.has(m.day) || m.day === today;
    })
    .sort((a, b) => {
      if (Boolean(b.live) - Boolean(a.live)) return Boolean(b.live) - Boolean(a.live);
      return String(a.kickoff || "").localeCompare(String(b.kickoff || ""));
    });

  let pricedMatches = matches;
  try {
    pricedMatches = await applyBookOdds(matches);
  } catch (err) {
    console.log("book odds", err.message);
  }

  return {
    matches: pricedMatches,
    title: titleFor(pricedMatches),
    days: days.map((d) => d.iso),
    fetchedAt: new Date().toISOString(),
    liveCount: pricedMatches.filter((m) => m.live || m.apiState === "in").length,
    upcomingCount: pricedMatches.filter((m) => m.apiState === "pre" || m.period === "pre").length
  };
}

module.exports = { loadFixtures, eatParts, ymd, kickoffLabel, titleFor, AHEAD_DAYS, FEEDS };
