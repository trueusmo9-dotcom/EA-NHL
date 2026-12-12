// Simulate many full seasons including every off-season step, and print how the
// league evolves: talent level, ages, payrolls, retirements, awards, records.
// Usage: npm run sim:career -- [seasons=5] [seed=42]

import {
  newSeason, simDay, offseasonTrading, startOffseason, simDraft, finishDraft, finishResigning, finishFreeAgency, startNewSeason,
  overall, payroll, capFor, GAME_RECORDS, type Season,
} from "../engine/index.js";

const seasons = Number(process.argv[2] ?? 5);
const s: Season = newSeason(Number(process.argv[3] ?? 42));

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
function snapshot(label: string) {
  const active = s.teams.flatMap((t) => t.players);
  const top = [...active].sort((a, b) => overall(b) - overall(a)).slice(0, 50);
  const pays = s.teams.filter((t) => t.id !== s.userTeamId || true).map(payroll);
  const sizes = s.teams.map((t) => t.players.length);
  const { ceiling, floor } = capFor(s.year);
  console.log(`${label.padEnd(22)} active ${active.length} (${Math.min(...sizes)}-${Math.max(...sizes)}/team) · avg OVR ${avg(active.map(overall)).toFixed(1)} · top-50 OVR ${avg(top.map(overall)).toFixed(1)} · avg age ${avg(active.map((p) => p.age)).toFixed(1)} · payroll $${Math.min(...pays).toFixed(1)}–${Math.max(...pays).toFixed(1)}M avg $${avg(pays).toFixed(1)}M (cap $${floor}–${ceiling}M) · FA ${s.freeAgents.length} · retired ${s.retired.length}`);
}

snapshot(`Start ${s.year}`);
for (let i = 0; i < seasons; i++) {
  while (s.phase !== "done") simDay(s);
  const champ = s.teams.find((t) => t.id === s.champion)!;
  const aw = (s.awards ?? []).map((a) => `${a.award.replace(" Trophy", "")}: ${a.name} (${a.value})`).join(" | ");
  console.log(`\n${s.year} champion: ${champ.name}\n  ${aw}`);
  startOffseason(s);
  offseasonTrading(s, 1, 2);
  simDraft(s, true);
  finishDraft(s);
  offseasonTrading(s, 2, 1);
  finishResigning(s, true);
  offseasonTrading(s, 3, 10);
  finishFreeAgency(s, true);
  const camp = s.camp ?? [];
  console.log(`  drift removed: skaters ${s.drift?.skater}, goalies ${s.drift?.goalie}`);
  console.log(`  camp: ${camp.filter((c) => c.delta > 0).length} improved, ${camp.filter((c) => c.delta < 0).length} declined; biggest +${camp[0]?.delta ?? 0}`);
  startNewSeason(s);
  snapshot(`After ${s.year - 1} offseason`);
}
console.log("\nALL-TIME SINGLE-GAME RECORDS (top 3)");
for (const r of GAME_RECORDS) {
  const list = s.gameRecords[r.key] ?? [];
  console.log(`  ${r.title.padEnd(32)} ${list.slice(0, 3).map((x) => `${x.value} ${x.label} ${x.year}`).join(" · ")}`);
}
console.log(`\nNews items: ${s.news.length}. Last 8:`);
for (const n of s.news.slice(-8)) console.log(`  [${n.year}] ${n.text}`);
