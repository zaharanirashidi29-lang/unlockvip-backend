const { applyCustom, SEED, clockFor } = require("./custom-matches");

function at(iso) {
  return new Date(iso);
}

const genga = SEED[0];
const cases = [
  ["2026-12-28T15:59:00+03:00", "pre", "16:00", "0-0", false],
  ["2026-12-28T16:00:00+03:00", "1h", "1'", null, true],
  ["2026-12-28T16:44:00+03:00", "1h", "45'", null, true],
  ["2026-12-28T16:45:00+03:00", "ht", "HT", null, true],
  ["2026-12-28T16:59:00+03:00", "ht", "HT", null, true],
  ["2026-12-28T17:00:00+03:00", "2h", "46'", null, true],
  ["2026-12-28T17:44:00+03:00", "2h", "90'", null, true],
  ["2026-12-28T17:45:00+03:00", "ft", "FT", "4-3", false]
];

let failed = 0;
for (const [iso, period, clock, score, live] of cases) {
  const row = applyCustom(genga, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}

const gengaMarket = applyCustom(genga, at("2026-12-28T10:00:00+03:00"));
const gengaCs = (gengaMarket.markets.find((g) => g.id === "cs") || {}).sels || [];
const gengaHas = gengaCs.some((s) => s.key === "cs43" && s.label === "4-3" && s.odd === 11.4);
console.log(`${gengaHas ? "OK" : "FAIL"} | Genga correct score 4-3`);
if (!gengaHas) failed += 1;

const pendt = applyCustom(SEED[1], at("2026-12-28T17:45:00+03:00"));
const pendtCs = (pendt.markets.find((g) => g.id === "cs") || {}).sels || [];
const pendtHas = pendtCs.some((s) => s.key === "cs53" && s.label === "5-3" && s.odd === 12.3);
console.log(`${pendtHas ? "OK" : "FAIL"} | Pendt correct score 5-3`);
if (!pendtHas) failed += 1;
const pendtOk = pendt.period === "ft" && pendt.score === "5-3";
console.log(`${pendtOk ? "OK" : "FAIL"} | Pendt FT ${pendt.score}`);
if (!pendtOk) failed += 1;

const before = clockFor(genga.kickoff, at("2026-12-28T10:00:00+03:00"));
console.log(`${before.phase === "pre" ? "OK" : "FAIL"} | morning is upcoming`);
if (before.phase !== "pre") failed += 1;

const hundry = SEED.find((m) => m.id === "custom-hundry-machine");
const kimosk = SEED.find((m) => m.id === "custom-kimosk-zandsy");
const night = [
  ["2026-12-28T22:44:00+03:00", "pre", "22:45", "0-0", false],
  ["2026-12-28T22:45:00+03:00", "1h", "1'", null, true],
  ["2026-12-28T23:29:00+03:00", "1h", "45'", null, true],
  ["2026-12-28T23:30:00+03:00", "ht", "HT", null, true],
  ["2026-12-28T23:44:00+03:00", "ht", "HT", null, true],
  ["2026-12-28T23:45:00+03:00", "2h", "46'", null, true],
  ["2026-12-29T00:29:00+03:00", "2h", "90'", null, true],
  ["2026-12-29T00:30:00+03:00", "ft", "FT", "3-2", false]
];
for (const [iso, period, clock, score, live] of night) {
  const row = applyCustom(hundry, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | midnight ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const kimoskFt = applyCustom(kimosk, at("2026-12-29T00:30:00+03:00"));
const kimoskOk = kimoskFt.period === "ft" && kimoskFt.score === "2-1";
const kimoskCs = (kimoskFt.markets.find((g) => g.id === "cs") || {}).sels || [];
const kimoskHas = kimoskCs.some((s) => s.key === "cs21" && s.label === "2-1");
console.log(`${kimoskOk && kimoskHas ? "OK" : "FAIL"} | Kimosk FT ${kimoskFt.score} cs21=${kimoskHas}`);
if (!kimoskOk || !kimoskHas) failed += 1;
const hundryCs = (applyCustom(hundry, at("2026-12-28T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const hundryHas = hundryCs.some((s) => s.key === "cs32" && s.label === "3-2" && s.odd === 11.4);
console.log(`${hundryHas ? "OK" : "FAIL"} | Hundry correct score 3-2 at 11.4`);
if (!hundryHas) failed += 1;
const kimoskPrice = kimoskCs.some((s) => s.key === "cs21" && s.odd === 12.3);
console.log(`${kimoskPrice ? "OK" : "FAIL"} | Kimosk correct score 2-1 at 12.3`);
if (!kimoskPrice) failed += 1;
const oddsOk = Number(applyCustom(hundry, at("2026-12-28T18:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(kimosk, at("2026-12-28T18:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(kimosk, at("2026-12-28T18:00:00+03:00")).odds["2"]) > 1;
console.log(`${oddsOk ? "OK" : "FAIL"} | 1/X/2 odds present`);
if (!oddsOk) failed += 1;

const thendry = SEED.find((m) => m.id === "custom-thendry-espo");
const inspef = SEED.find((m) => m.id === "custom-inspef-singo");
const today = [
  ["2026-12-29T15:59:00+03:00", "pre", "16:00", "0-0", false],
  ["2026-12-29T16:00:00+03:00", "1h", "1'", null, true],
  ["2026-12-29T16:44:00+03:00", "1h", "45'", null, true],
  ["2026-12-29T16:45:00+03:00", "ht", "HT", null, true],
  ["2026-12-29T16:59:00+03:00", "ht", "HT", null, true],
  ["2026-12-29T17:00:00+03:00", "2h", "46'", null, true],
  ["2026-12-29T17:44:00+03:00", "2h", "90'", null, true],
  ["2026-12-29T17:45:00+03:00", "ft", "FT", "2-3", false]
];
for (const [iso, period, clock, score, live] of today) {
  const row = applyCustom(thendry, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | today ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const inspefFt = applyCustom(inspef, at("2026-12-29T17:45:00+03:00"));
const inspefOk = inspefFt.period === "ft" && inspefFt.score === "3-1";
console.log(`${inspefOk ? "OK" : "FAIL"} | Inspef FT ${inspefFt.score}`);
if (!inspefOk) failed += 1;
const thendryCs = (applyCustom(thendry, at("2026-12-29T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const inspefCs = (applyCustom(inspef, at("2026-12-29T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const thendryHas = thendryCs.some((s) => s.key === "cs23" && s.label === "2-3" && s.odd === 11.4);
const inspefHas = inspefCs.some((s) => s.key === "cs31" && s.label === "3-1" && s.odd === 12.3);
console.log(`${thendryHas ? "OK" : "FAIL"} | Thendry correct score 2-3 at 11.4`);
console.log(`${inspefHas ? "OK" : "FAIL"} | Inspef correct score 3-1 at 12.3`);
if (!thendryHas) failed += 1;
if (!inspefHas) failed += 1;
const todayOdds = Number(applyCustom(thendry, at("2026-12-29T10:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(inspef, at("2026-12-29T10:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(inspef, at("2026-12-29T10:00:00+03:00")).odds["2"]) > 1;
console.log(`${todayOdds ? "OK" : "FAIL"} | today 1/X/2 odds present`);
if (!todayOdds) failed += 1;

const slipNope = SEED.find((m) => m.id === "custom-slip-nope-vox-wageb");
const oceanDo = SEED.find((m) => m.id === "custom-ocean-do-snedr-tr");
const late = [
  ["2026-12-29T22:44:00+03:00", "pre", "22:45", "0-0", false],
  ["2026-12-29T22:45:00+03:00", "1h", "1'", null, true],
  ["2026-12-29T23:29:00+03:00", "1h", "45'", null, true],
  ["2026-12-29T23:30:00+03:00", "ht", "HT", null, true],
  ["2026-12-29T23:44:00+03:00", "ht", "HT", null, true],
  ["2026-12-29T23:45:00+03:00", "2h", "46'", null, true],
  ["2026-12-30T00:29:00+03:00", "2h", "90'", null, true],
  ["2026-12-30T00:30:00+03:00", "ft", "FT", "2-1", false]
];
for (const [iso, period, clock, score, live] of late) {
  const row = applyCustom(slipNope, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | late ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const oceanFt = applyCustom(oceanDo, at("2026-12-30T00:30:00+03:00"));
const oceanOk = oceanFt.period === "ft" && oceanFt.score === "3-4";
console.log(`${oceanOk ? "OK" : "FAIL"} | Ocean Do FT ${oceanFt.score}`);
if (!oceanOk) failed += 1;
const slipCs = (applyCustom(slipNope, at("2026-12-29T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const oceanCs = (applyCustom(oceanDo, at("2026-12-29T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const slipHas = slipCs.some((s) => s.key === "cs21" && s.label === "2-1" && s.odd === 11.4);
const oceanHas = oceanCs.some((s) => s.key === "cs34" && s.label === "3-4" && s.odd === 12.3);
console.log(`${slipHas ? "OK" : "FAIL"} | Slip Nope correct score 2-1 at 11.4`);
console.log(`${oceanHas ? "OK" : "FAIL"} | Ocean Do correct score 3-4 at 12.3`);
if (!slipHas) failed += 1;
if (!oceanHas) failed += 1;
const lateOdds = Number(applyCustom(slipNope, at("2026-12-29T18:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(oceanDo, at("2026-12-29T18:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(oceanDo, at("2026-12-29T18:00:00+03:00")).odds["2"]) > 1;
console.log(`${lateOdds ? "OK" : "FAIL"} | late 1/X/2 odds present`);
if (!lateOdds) failed += 1;

const kmary = SEED.find((m) => m.id === "custom-kmary-hermas");
const vangst = SEED.find((m) => m.id === "custom-vangst-man-pop");
const afternoon = [
  ["2026-12-30T15:59:00+03:00", "pre", "16:00", "0-0", false],
  ["2026-12-30T16:00:00+03:00", "1h", "1'", null, true],
  ["2026-12-30T16:44:00+03:00", "1h", "45'", null, true],
  ["2026-12-30T16:45:00+03:00", "ht", "HT", null, true],
  ["2026-12-30T16:59:00+03:00", "ht", "HT", null, true],
  ["2026-12-30T17:00:00+03:00", "2h", "46'", null, true],
  ["2026-12-30T17:44:00+03:00", "2h", "90'", null, true],
  ["2026-12-30T17:45:00+03:00", "ft", "FT", "1-2", false]
];
for (const [iso, period, clock, score, live] of afternoon) {
  const row = applyCustom(kmary, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | afternoon ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const vangstFt = applyCustom(vangst, at("2026-12-30T17:45:00+03:00"));
const vangstOk = vangstFt.period === "ft" && vangstFt.score === "4-1";
console.log(`${vangstOk ? "OK" : "FAIL"} | Vangst FT ${vangstFt.score}`);
if (!vangstOk) failed += 1;
const kmaryCs = (applyCustom(kmary, at("2026-12-30T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const vangstCs = (applyCustom(vangst, at("2026-12-30T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const kmaryHas = kmaryCs.some((s) => s.key === "cs12" && s.label === "1-2" && s.odd === 11.4);
const vangstHas = vangstCs.some((s) => s.key === "cs41" && s.label === "4-1" && s.odd === 12.3);
console.log(`${kmaryHas ? "OK" : "FAIL"} | Kmary correct score 1-2 at 11.4`);
console.log(`${vangstHas ? "OK" : "FAIL"} | Vangst correct score 4-1 at 12.3`);
if (!kmaryHas) failed += 1;
if (!vangstHas) failed += 1;
const afternoonOdds = Number(applyCustom(kmary, at("2026-12-30T10:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(vangst, at("2026-12-30T10:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(vangst, at("2026-12-30T10:00:00+03:00")).odds["2"]) > 1;
console.log(`${afternoonOdds ? "OK" : "FAIL"} | afternoon 1/X/2 odds present`);
if (!afternoonOdds) failed += 1;

const alhmv = SEED.find((m) => m.id === "custom-alhmv-dermas");
const anast = SEED.find((m) => m.id === "custom-anast-sport-fs");
const tonight = [
  ["2026-12-30T22:44:00+03:00", "pre", "22:45", "0-0", false],
  ["2026-12-30T22:45:00+03:00", "1h", "1'", null, true],
  ["2026-12-30T23:29:00+03:00", "1h", "45'", null, true],
  ["2026-12-30T23:30:00+03:00", "ht", "HT", null, true],
  ["2026-12-30T23:44:00+03:00", "ht", "HT", null, true],
  ["2026-12-30T23:45:00+03:00", "2h", "46'", null, true],
  ["2026-12-31T00:29:00+03:00", "2h", "90'", null, true],
  ["2026-12-31T00:30:00+03:00", "ft", "FT", "3-2", false]
];
for (const [iso, period, clock, score, live] of tonight) {
  const row = applyCustom(alhmv, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | tonight ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const anastFt = applyCustom(anast, at("2026-12-31T00:30:00+03:00"));
const anastOk = anastFt.period === "ft" && anastFt.score === "3-1";
console.log(`${anastOk ? "OK" : "FAIL"} | Anast FT ${anastFt.score}`);
if (!anastOk) failed += 1;
const alhmvCs = (applyCustom(alhmv, at("2026-12-30T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const anastCs = (applyCustom(anast, at("2026-12-30T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const alhmvHas = alhmvCs.some((s) => s.key === "cs32" && s.label === "3-2" && s.odd === 11.4);
const anastHas = anastCs.some((s) => s.key === "cs31" && s.label === "3-1" && s.odd === 12.3);
console.log(`${alhmvHas ? "OK" : "FAIL"} | Alhmv correct score 3-2 at 11.4`);
console.log(`${anastHas ? "OK" : "FAIL"} | Anast correct score 3-1 at 12.3`);
if (!alhmvHas) failed += 1;
if (!anastHas) failed += 1;
const tonightOdds = Number(applyCustom(alhmv, at("2026-12-30T18:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(anast, at("2026-12-30T18:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(anast, at("2026-12-30T18:00:00+03:00")).odds["2"]) > 1;
console.log(`${tonightOdds ? "OK" : "FAIL"} | tonight 1/X/2 odds present`);
if (!tonightOdds) failed += 1;

const alimg = SEED.find((m) => m.id === "custom-alimg-des-kimberl");
const gup = SEED.find((m) => m.id === "custom-gup-gf-kanda-tg");
const nye = [
  ["2026-12-31T22:44:00+03:00", "pre", "22:45", "0-0", false],
  ["2026-12-31T22:45:00+03:00", "1h", "1'", null, true],
  ["2026-12-31T23:29:00+03:00", "1h", "45'", null, true],
  ["2026-12-31T23:30:00+03:00", "ht", "HT", null, true],
  ["2026-12-31T23:44:00+03:00", "ht", "HT", null, true],
  ["2026-12-31T23:45:00+03:00", "2h", "46'", null, true],
  ["2027-01-01T00:29:00+03:00", "2h", "90'", null, true],
  ["2027-01-01T00:30:00+03:00", "ft", "FT", "2-1", false]
];
for (const [iso, period, clock, score, live] of nye) {
  const row = applyCustom(alimg, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | nye ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const gupFt = applyCustom(gup, at("2027-01-01T00:30:00+03:00"));
const gupOk = gupFt.period === "ft" && gupFt.score === "3-2";
console.log(`${gupOk ? "OK" : "FAIL"} | Gup Gf FT ${gupFt.score}`);
if (!gupOk) failed += 1;
const alimgCs = (applyCustom(alimg, at("2026-12-31T15:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const gupCs = (applyCustom(gup, at("2026-12-31T15:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const alimgHas = alimgCs.some((s) => s.key === "cs21" && s.label === "2-1" && s.odd === 10.4);
const gupHas = gupCs.some((s) => s.key === "cs32" && s.label === "3-2" && s.odd === 11.6);
console.log(`${alimgHas ? "OK" : "FAIL"} | Alimg Des correct score 2-1 at 10.4`);
console.log(`${gupHas ? "OK" : "FAIL"} | Gup Gf correct score 3-2 at 11.6`);
if (!alimgHas) failed += 1;
if (!gupHas) failed += 1;
const nyeOdds = Number(applyCustom(alimg, at("2026-12-31T15:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(gup, at("2026-12-31T15:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(gup, at("2026-12-31T15:00:00+03:00")).odds["2"]) > 1;
console.log(`${nyeOdds ? "OK" : "FAIL"} | nye 1/X/2 odds present`);
if (!nyeOdds) failed += 1;
const nyeUpcoming = applyCustom(alimg, at("2026-12-31T15:00:00+03:00"));
const upcomingOk = nyeUpcoming.period === "pre" && nyeUpcoming.score === "0-0" && nyeUpcoming.live === false;
console.log(`${upcomingOk ? "OK" : "FAIL"} | Alimg Des upcoming before kickoff`);
if (!upcomingOk) failed += 1;

const mistak = SEED.find((m) => m.id === "custom-mistak-hp-gemip-sc");
const parnd = SEED.find((m) => m.id === "custom-parnd-vb-himaly");
const jan1 = [
  ["2027-01-01T15:59:00+03:00", "pre", "16:00", "0-0", false],
  ["2027-01-01T16:00:00+03:00", "1h", "1'", null, true],
  ["2027-01-01T16:44:00+03:00", "1h", "45'", null, true],
  ["2027-01-01T16:45:00+03:00", "ht", "HT", null, true],
  ["2027-01-01T16:59:00+03:00", "ht", "HT", null, true],
  ["2027-01-01T17:00:00+03:00", "2h", "46'", null, true],
  ["2027-01-01T17:44:00+03:00", "2h", "90'", null, true],
  ["2027-01-01T17:45:00+03:00", "ft", "FT", "1-1", false]
];
for (const [iso, period, clock, score, live] of jan1) {
  const row = applyCustom(mistak, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | jan1 ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const parndFt = applyCustom(parnd, at("2027-01-01T17:45:00+03:00"));
const parndOk = parndFt.period === "ft" && parndFt.score === "2-4";
console.log(`${parndOk ? "OK" : "FAIL"} | Parnd Vb FT ${parndFt.score}`);
if (!parndOk) failed += 1;
const mistakCs = (applyCustom(mistak, at("2027-01-01T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const parndCs = (applyCustom(parnd, at("2027-01-01T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const mistakHas = mistakCs.some((s) => s.key === "cs11" && s.label === "1-1" && s.odd === 10.7);
const parndHas = parndCs.some((s) => s.key === "cs24" && s.label === "2-4" && s.odd === 11.5);
console.log(`${mistakHas ? "OK" : "FAIL"} | Mistak Hp correct score 1-1 at 10.7`);
console.log(`${parndHas ? "OK" : "FAIL"} | Parnd Vb correct score 2-4 at 11.5`);
if (!mistakHas) failed += 1;
if (!parndHas) failed += 1;
const janOdds = Number(applyCustom(mistak, at("2027-01-01T10:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(mistak, at("2027-01-01T10:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(parnd, at("2027-01-01T10:00:00+03:00")).odds["2"]) > 1;
console.log(`${janOdds ? "OK" : "FAIL"} | jan1 1/X/2 odds present`);
if (!janOdds) failed += 1;

const kasng = SEED.find((m) => m.id === "custom-kasng-fg-zambioc");
const selecp = SEED.find((m) => m.id === "custom-selecp-spb-vb-proepely");
const nightJan = [
  ["2027-01-01T22:44:00+03:00", "pre", "22:45", "0-0", false],
  ["2027-01-01T22:45:00+03:00", "1h", "1'", null, true],
  ["2027-01-01T23:29:00+03:00", "1h", "45'", null, true],
  ["2027-01-01T23:30:00+03:00", "ht", "HT", null, true],
  ["2027-01-01T23:44:00+03:00", "ht", "HT", null, true],
  ["2027-01-01T23:45:00+03:00", "2h", "46'", null, true],
  ["2027-01-02T00:29:00+03:00", "2h", "90'", null, true],
  ["2027-01-02T00:30:00+03:00", "ft", "FT", "4-1", false]
];
for (const [iso, period, clock, score, live] of nightJan) {
  const row = applyCustom(kasng, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | night ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const selecpFt = applyCustom(selecp, at("2027-01-02T00:30:00+03:00"));
const selecpOk = selecpFt.period === "ft" && selecpFt.score === "3-2";
console.log(`${selecpOk ? "OK" : "FAIL"} | Selecp Spb Vb FT ${selecpFt.score}`);
if (!selecpOk) failed += 1;
const kasngCs = (applyCustom(kasng, at("2027-01-01T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const selecpCs = (applyCustom(selecp, at("2027-01-01T18:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const kasngHas = kasngCs.some((s) => s.key === "cs41" && s.label === "4-1" && s.odd === 10.4);
const selecpHas = selecpCs.some((s) => s.key === "cs32" && s.label === "3-2" && s.odd === 11.3);
console.log(`${kasngHas ? "OK" : "FAIL"} | Kasng Fg correct score 4-1 at 10.4`);
console.log(`${selecpHas ? "OK" : "FAIL"} | Selecp Spb Vb correct score 3-2 at 11.3`);
if (!kasngHas) failed += 1;
if (!selecpHas) failed += 1;
const nightOdds = Number(applyCustom(kasng, at("2027-01-01T18:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(kasng, at("2027-01-01T18:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(selecp, at("2027-01-01T18:00:00+03:00")).odds["2"]) > 1;
console.log(`${nightOdds ? "OK" : "FAIL"} | night 1/X/2 odds present`);
if (!nightOdds) failed += 1;

const shuknr = SEED.find((m) => m.id === "custom-shuknr-doubd-cp");
const nature = SEED.find((m) => m.id === "custom-nature-sc-vb-hally-way");
const jan2 = [
  ["2027-01-02T15:59:00+03:00", "pre", "16:00", "0-0", false],
  ["2027-01-02T16:00:00+03:00", "1h", "1'", null, true],
  ["2027-01-02T16:44:00+03:00", "1h", "45'", null, true],
  ["2027-01-02T16:45:00+03:00", "ht", "HT", null, true],
  ["2027-01-02T16:59:00+03:00", "ht", "HT", null, true],
  ["2027-01-02T17:00:00+03:00", "2h", "46'", null, true],
  ["2027-01-02T17:44:00+03:00", "2h", "90'", null, true],
  ["2027-01-02T17:45:00+03:00", "ft", "FT", "3-1", false]
];
for (const [iso, period, clock, score, live] of jan2) {
  const row = applyCustom(shuknr, at(iso));
  const ok = row.period === period && row.clock === clock && row.live === live && (score == null || row.score === score);
  console.log(`${ok ? "OK" : "FAIL"} | jan2 ${iso} | ${row.period} ${row.clock} ${row.score} live=${row.live}`);
  if (!ok) failed += 1;
}
const natureFt = applyCustom(nature, at("2027-01-02T17:45:00+03:00"));
const natureOk = natureFt.period === "ft" && natureFt.score === "2-4";
console.log(`${natureOk ? "OK" : "FAIL"} | Nature Sc Vb FT ${natureFt.score}`);
if (!natureOk) failed += 1;
const shuknrCs = (applyCustom(shuknr, at("2027-01-02T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const natureCs = (applyCustom(nature, at("2027-01-02T10:00:00+03:00")).markets.find((g) => g.id === "cs") || {}).sels || [];
const shuknrHas = shuknrCs.some((s) => s.key === "cs31" && s.label === "3-1" && s.odd === 10.7);
const natureHas = natureCs.some((s) => s.key === "cs24" && s.label === "2-4" && s.odd === 11.9);
console.log(`${shuknrHas ? "OK" : "FAIL"} | Shuknr correct score 3-1 at 10.7`);
console.log(`${natureHas ? "OK" : "FAIL"} | Nature Sc Vb correct score 2-4 at 11.9`);
if (!shuknrHas) failed += 1;
if (!natureHas) failed += 1;
const jan2Odds = Number(applyCustom(shuknr, at("2027-01-02T10:00:00+03:00")).odds["1"]) > 1
  && Number(applyCustom(shuknr, at("2027-01-02T10:00:00+03:00")).odds.x) > 1
  && Number(applyCustom(nature, at("2027-01-02T10:00:00+03:00")).odds["2"]) > 1;
console.log(`${jan2Odds ? "OK" : "FAIL"} | jan2 1/X/2 odds present`);
if (!jan2Odds) failed += 1;
const jan2Upcoming = applyCustom(shuknr, at("2027-01-02T10:00:00+03:00"));
const jan2UpcomingOk = jan2Upcoming.period === "pre" && jan2Upcoming.score === "0-0" && jan2Upcoming.live === false;
console.log(`${jan2UpcomingOk ? "OK" : "FAIL"} | Shuknr upcoming before kickoff`);
if (!jan2UpcomingOk) failed += 1;

if (failed) process.exit(1);
