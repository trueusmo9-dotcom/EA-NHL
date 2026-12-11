// Simulate full seasons and compare league-wide output against NHL averages.
// This is the calibration harness: tweak tuning.ts, rerun, compare.
// Usage: npm run sim:season -- [seasons=1] [leagueSeed=42]

import { generateLeague, simulateGame, overall, Rng, type Team } from "../engine/index.js";

const seasons = Number(process.argv[2] ?? 1);
const leagueSeed = Number(process.argv[3] ?? 42);
const league = generateLeague(leagueSeed);
const rng = new Rng(7);

interface Rec { team: Team; gp: number; w: number; l: number; otl: number; gf: number; ga: number; sf: number; sa: number }
interface PStat { name: string; team: string; pos: string; ovr: number; gp: number; g: number; a: number; sog: number; pim: number; pm: number; ppg: number; toi: number }
interface GStat { name: string; team: string; ovr: number; gp: number; sa: number; sv: number; ga: number }

// league-wide totals
let games = 0, goals = 0, shots = 0, ppg = 0, ppo = 0, otGames = 0, soGames = 0, homeWins = 0;
let lastRecs: Map<string, Rec> = new Map();
let lastP = new Map<string, PStat>(), lastG = new Map<string, GStat>();

for (let s = 0; s < seasons; s++) {
  const recs = new Map(league.map((t) => [t.id, { team: t, gp: 0, w: 0, l: 0, otl: 0, gf: 0, ga: 0, sf: 0, sa: 0 } as Rec]));
  const pstats = new Map<string, PStat>(), gstats = new Map<string, GStat>();

  // 82-game schedule: every team plays every other ~5.5 times, home/away alternating
  const schedule: [Team, Team][] = [];
  for (let round = 0; round < 6; round++)
    for (let i = 0; i < league.length; i++)
      for (let j = i + 1; j < league.length; j++)
        schedule.push(round % 2 ? [league[i]!, league[j]!] : [league[j]!, league[i]!]);
  // shuffle, then keep a game only while both teams are under 82 games
  for (let i = schedule.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [schedule[i], schedule[j]] = [schedule[j]!, schedule[i]!];
  }
  const count = new Map(league.map((t) => [t.id, 0]));
  const kept = schedule.filter(([h, a]) => {
    if (count.get(h.id)! >= 82 || count.get(a.id)! >= 82) return false;
    count.set(h.id, count.get(h.id)! + 1); count.set(a.id, count.get(a.id)! + 1);
    return true;
  });
  schedule.length = 0; schedule.push(...kept);

  for (const [home, away] of schedule) {
    const r = simulateGame(home, away, { seed: Math.floor(rng.next() * 2 ** 32) });
    games++; goals += r.home.goals + r.away.goals; shots += r.home.shots + r.away.shots;
    ppg += r.home.ppGoals + r.away.ppGoals; ppo += r.home.ppOpportunities + r.away.ppOpportunities;
    if (r.decidedIn !== "REG") otGames++;
    if (r.decidedIn === "SO") soGames++;
    if (r.winner === home.id) homeWins++;

    for (const [t, box, oppBox] of [[home, r.home, r.away], [away, r.away, r.home]] as const) {
      const rec = recs.get(t.id)!;
      rec.gp++; rec.gf += box.goals; rec.ga += oppBox.goals; rec.sf += box.shots; rec.sa += oppBox.shots;
      if (r.winner === t.id) rec.w++; else if (r.decidedIn === "REG") rec.l++; else rec.otl++;

      for (const s of Object.values(box.skaters)) {
        const p = t.players.find((x) => x.id === s.playerId)!;
        const st = pstats.get(p.id) ?? { name: p.name, team: t.abbrev, pos: p.position, ovr: overall(p), gp: 0, g: 0, a: 0, sog: 0, pim: 0, pm: 0, ppg: 0, toi: 0 };
        st.gp++; st.g += s.goals; st.a += s.assists; st.sog += s.shots; st.pim += s.pim; st.pm += s.plusMinus; st.ppg += s.ppg; st.toi += s.toi;
        pstats.set(p.id, st);
      }
      for (const g of Object.values(box.goalies)) {
        if (g.toi === 0) continue;
        const p = t.players.find((x) => x.id === g.playerId)!;
        const st = gstats.get(p.id) ?? { name: p.name, team: t.abbrev, ovr: overall(p), gp: 0, sa: 0, sv: 0, ga: 0 };
        st.gp++; st.sa += g.shotsAgainst; st.sv += g.saves; st.ga += g.goalsAgainst;
        gstats.set(p.id, st);
      }
    }
  }
  lastRecs = recs; lastP = pstats; lastG = gstats;
}

// ---------------- report ----------------
const pct = (x: number) => (100 * x).toFixed(1) + "%";
const row = (label: string, sim: string, nhl: string) => console.log(`  ${label.padEnd(26)} ${sim.padStart(8)}   ${nhl}`);

console.log(`\n=== CALIBRATION (${seasons} season(s), ${games} games) ===`);
console.log(`  ${"metric".padEnd(26)} ${"sim".padStart(8)}   NHL target`);
row("Goals / team / game", (goals / games / 2).toFixed(2), "3.0 – 3.2");
row("Shots / team / game", (shots / games / 2).toFixed(1), "28 – 31");
row("Shooting %", pct(goals / shots), "9.5 – 10.5%");
row("Save %", (1 - goals / shots).toFixed(3), ".897 – .905");
row("PP opps / team / game", (ppo / games / 2).toFixed(2), "2.8 – 3.2");
row("PP %", pct(ppg / ppo), "20 – 22%");
row("Games past regulation", pct(otGames / games), "21 – 24%");
row("  ...decided in shootout", pct(soGames / Math.max(1, otGames)), "30 – 40%");
row("Home win %", pct(homeWins / games), "53 – 55%");

console.log(`\n=== STANDINGS (last season) ===`);
console.log("  Team                       GP  W  L OTL  PTS   GF  GA  SF/G  SA/G");
[...lastRecs.values()]
  .sort((a, b) => (2 * b.w + b.otl) - (2 * a.w + a.otl))
  .forEach((r) => console.log(`  ${r.team.name.padEnd(25)} ${String(r.gp).padStart(3)} ${String(r.w).padStart(2)} ${String(r.l).padStart(2)} ${String(r.otl).padStart(3)} ${String(2 * r.w + r.otl).padStart(4)} ${String(r.gf).padStart(4)} ${String(r.ga).padStart(3)} ${(r.sf / r.gp).toFixed(1).padStart(5)} ${(r.sa / r.gp).toFixed(1).padStart(5)}`));

console.log(`\n=== TOP SCORERS (last season) ===`);
console.log("  Player                 Team Pos OVR  GP   G   A   P   +/-  PPG  SOG   SH%  TOI/G");
[...lastP.values()].sort((a, b) => (b.g + b.a) - (a.g + a.a) || b.g - a.g).slice(0, 15).forEach((p) =>
  console.log(`  ${p.name.padEnd(22)} ${p.team.padEnd(4)} ${p.pos.padEnd(3)} ${String(p.ovr).padStart(3)} ${String(p.gp).padStart(3)} ${String(p.g).padStart(3)} ${String(p.a).padStart(3)} ${String(p.g + p.a).padStart(3)} ${String(p.pm).padStart(5)} ${String(p.ppg).padStart(4)} ${String(p.sog).padStart(4)} ${pct(p.g / Math.max(1, p.sog)).padStart(6)} ${(p.toi / p.gp / 60).toFixed(1).padStart(6)}`));

console.log(`\n=== GOALIES (last season, 20+ GP) ===`);
console.log("  Goalie                 Team OVR  GP   SV%    GAA");
[...lastG.values()].filter((g) => g.gp >= 20).sort((a, b) => b.sv / b.sa - a.sv / a.sa).forEach((g) =>
  console.log(`  ${g.name.padEnd(22)} ${g.team.padEnd(4)} ${String(g.ovr).padStart(3)} ${String(g.gp).padStart(3)}  ${(g.sv / g.sa).toFixed(3)}  ${(g.ga / g.gp).toFixed(2)}`));
console.log();
