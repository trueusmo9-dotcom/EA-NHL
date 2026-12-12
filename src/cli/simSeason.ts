// Simulate full seasons (regular season + playoffs) and compare league-wide
// output against NHL averages. This is the calibration harness: tweak
// tuning.ts, rerun, compare.
// Usage: npm run sim:season -- [seasons=1] [firstSeed=42]     (REAL=1 for the real NHL league)
import { readFileSync } from "node:fs";

import {
  newSeason, newRealSeason, simDay, seasonDone, standings, playerStats, overall, ROUND_NAMES, type Season,
} from "../engine/index.js";

const seasons = Number(process.argv[2] ?? 1);
const firstSeed = Number(process.argv[3] ?? 42);

let games = 0, goals = 0, shots = 0, ppg = 0, ppo = 0, otGames = 0, soGames = 0, homeWins = 0;
let injuries = 0, backupStarts = 0, teamSeasons = 0;
let fo = 0, hits = 0, blocks = 0, tk = 0, gv = 0, att = 0, xg = 0;
let last!: Season;

for (let s = 0; s < seasons; s++) {
  // REAL=1 uses the real NHL league from data/real/league.json
  const season = process.env.REAL
    ? newRealSeason(JSON.parse(readFileSync("data/real/league.json", "utf8")), { seasons: [], teams: {} }, undefined, undefined, firstSeed + s)
    : newSeason(firstSeed + s);
  const injured = new Set<string>();
  while (!seasonDone(season)) {
    simDay(season);
    for (const k of Object.keys(season.injuries)) injured.add(k + "@" + season.injuries[k]!.total);
  }
  injuries += injured.size;
  teamSeasons += season.teams.length;
  for (const g of Object.values(season.results)) {
    if (g.playoff) continue;
    games++; goals += g.home.goals + g.away.goals; shots += g.home.shots + g.away.shots;
    ppg += g.home.ppGoals + g.away.ppGoals; ppo += g.home.ppOpportunities + g.away.ppOpportunities;
    if (g.decidedIn !== "REG") otGames++;
    if (g.decidedIn === "SO") soGames++;
    if (g.winner === g.home.teamId) homeWins++;
    for (const b of [g.home, g.away]) { fo += b.fow; hits += b.hits; blocks += b.blocks; tk += b.takeaways; gv += b.giveaways; att += b.attempts; xg += b.xg; }
  }
  const gs = playerStats(season).goalies;
  for (const t of season.teams) {
    const starts = [...gs.values()].filter((g) => g.teamId === t.id).map((g) => g.gs).sort((a, b) => b - a);
    backupStarts += starts.slice(1).reduce((a, b) => a + b, 0);
  }
  last = season;
}

// ---------------- report ----------------
const pct = (x: number) => (100 * x).toFixed(1) + "%";
const row = (label: string, sim: string, nhl: string) => console.log(`  ${label.padEnd(28)} ${sim.padStart(8)}   ${nhl}`);

console.log(`\n=== CALIBRATION (${seasons} season(s), ${games} regular-season games) ===`);
console.log(`  ${"metric".padEnd(28)} ${"sim".padStart(8)}   NHL target`);
row("Goals / team / game", (goals / games / 2).toFixed(2), "3.0 – 3.2");
row("Shots / team / game", (shots / games / 2).toFixed(1), "28 – 31");
row("Shooting %", pct(goals / shots), "9.5 – 10.5%");
row("Save %", (1 - goals / shots).toFixed(3), ".897 – .905");
row("PP opps / team / game", (ppo / games / 2).toFixed(2), "2.8 – 3.2");
row("PP %", pct(ppg / ppo), "20 – 22%");
row("Games past regulation", pct(otGames / games), "21 – 24%");
row("  ...decided in shootout", pct(soGames / Math.max(1, otGames)), "30 – 40%");
row("Home win %", pct(homeWins / games), "53 – 55%");
row("Shot attempts (Corsi) / team", (att / games / 2).toFixed(1), "55 – 60");
row("Expected goals / team", (xg / games / 2).toFixed(2), "~ goals");
row("Faceoffs / game", (fo / games).toFixed(1), "55 – 60");
row("Hits / team / game", (hits / games / 2).toFixed(1), "20 – 24");
row("Blocked shots / team / game", (blocks / games / 2).toFixed(1), "13 – 16");
row("Takeaways / team / game", (tk / games / 2).toFixed(1), "5 – 7");
row("Giveaways / team / game", (gv / games / 2).toFixed(1), "7 – 9");
row("Backup goalie starts / team", (backupStarts / teamSeasons).toFixed(1), "18 – 28");
row("Injuries / team / season", (injuries / teamSeasons).toFixed(1), "8 – 15 (approx.)");

const table = standings(last);
console.log(`\n=== STANDINGS (last season, seed ${firstSeed + seasons - 1}) ===`);
for (const div of [...new Set(last.teams.map((t) => t.division))]) {
  console.log(`  ${div}`);
  table.filter((r) => r.team.division === div).forEach((r) =>
    console.log(`    ${r.team.name.padEnd(26)} ${r.gp} GP  ${String(r.w).padStart(2)}-${String(r.l).padStart(2)}-${String(r.otl).padStart(2)}  ${String(r.pts).padStart(3)} pts  ${String(r.gf).padStart(3)} GF ${String(r.ga).padStart(3)} GA`));
}

console.log(`\n=== PLAYOFFS ===`);
const name = (id: string) => last.teams.find((t) => t.id === id)!.abbrev;
last.playoffs.forEach((round, i) => {
  console.log(`  ${ROUND_NAMES[i]}: ` + round.map((s) => `${name(s.winner!)} def. ${name(s.winner === s.high ? s.low : s.high)} ${Math.max(s.highWins, s.lowWins)}-${Math.min(s.highWins, s.lowWins)}`).join(" | "));
});
console.log(`  CHAMPION: ${last.teams.find((t) => t.id === last.champion)!.name}`);

const players = new Map(last.teams.flatMap((t) => t.players.map((p) => [p.id, { p, t }] as const)));
const { skaters, goalies } = playerStats(last);
console.log(`\n=== TOP SCORERS ===`);
[...skaters.values()].sort((a, b) => b.pts - a.pts || b.g - a.g).slice(0, 10).forEach((s) => {
  const { p, t } = players.get(s.playerId)!;
  console.log(`  ${p.name.padEnd(22)} ${t.abbrev} ${p.position.padEnd(2)} OVR ${overall(p)}  ${s.gp} GP  ${s.g} G  ${s.a} A  ${s.pts} P  ${(s.toi / s.gp / 60).toFixed(1)} TOI`);
});
console.log(`\n=== TOP GOALIES (25+ starts) ===`);
[...goalies.values()].filter((g) => g.gs >= 25).sort((a, b) => b.sv / b.sa - a.sv / a.sa).slice(0, 8).forEach((g) => {
  const { p, t } = players.get(g.playerId)!;
  console.log(`  ${p.name.padEnd(22)} ${t.abbrev} OVR ${overall(p)}  ${g.gs} GS  ${g.w}-${g.l}-${g.otl}  ${(g.sv / g.sa).toFixed(3)}  ${(g.ga * 3600 / g.toi).toFixed(2)} GAA  ${g.so} SO`);
});
console.log();
