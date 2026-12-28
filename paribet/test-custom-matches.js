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

const pendt = applyCustom(SEED[1], at("2026-12-28T17:45:00+03:00"));
const pendtOk = pendt.period === "ft" && pendt.score === "5-3";
console.log(`${pendtOk ? "OK" : "FAIL"} | Pendt FT ${pendt.score}`);
if (!pendtOk) failed += 1;

const before = clockFor(genga.kickoff, at("2026-12-28T10:00:00+03:00"));
console.log(`${before.phase === "pre" ? "OK" : "FAIL"} | morning is upcoming`);
if (before.phase !== "pre") failed += 1;

if (failed) process.exit(1);
