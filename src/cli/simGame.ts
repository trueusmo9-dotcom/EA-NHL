// Simulate one game and print the box score.
// Usage: npm run sim:game -- [seed]

import { generateLeague, simulateGame, overall, type Team, type TeamBox } from "../engine/index.js";

const seed = Number(process.argv[2] ?? Math.floor(Math.random() * 1e9));
const league = generateLeague(42);
const [home, away] = [league[0]!, league[1]!];
const res = simulateGame(home, away, { seed });

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const per = (p: number) => (p <= 3 ? `P${p}` : p === 4 ? "OT" : "SO");

console.log(`\n${away.name} @ ${home.name}   (seed ${seed})\n`);
console.log("SCORING");
for (const e of res.events.filter((e) => e.type === "goal" || e.type === "penalty")) {
  console.log(`  ${per(e.period)} ${fmtTime(e.time).padStart(5)}  ${e.text}`);
}

const suffix = res.decidedIn === "REG" ? "" : ` (${res.decidedIn})`;
console.log(`\nFINAL${suffix}: ${away.abbrev} ${res.away.goals} - ${home.abbrev} ${res.home.goals}\n`);

function printBox(team: Team, box: TeamBox) {
  const name = (id: string) => team.players.find((p) => p.id === id)!;
  console.log(`${team.name}  — shots ${box.shots}, PP ${box.ppGoals}/${box.ppOpportunities}, PIM ${box.pim}`);
  console.log("  Player                  Pos OVR  G  A  P  +/- SOG PIM   TOI");
  for (const s of Object.values(box.skaters)) {
    const p = name(s.playerId);
    console.log(`  ${p.name.padEnd(22)} ${p.position.padEnd(3)} ${String(overall(p)).padStart(3)} ${String(s.goals).padStart(2)} ${String(s.assists).padStart(2)} ${String(s.goals + s.assists).padStart(2)} ${String(s.plusMinus).padStart(4)} ${String(s.shots).padStart(3)} ${String(s.pim).padStart(3)} ${fmtTime(s.toi).padStart(6)}`);
  }
  for (const g of Object.values(box.goalies).filter((g) => g.toi > 0)) {
    const p = name(g.playerId);
    const sv = g.shotsAgainst ? (g.saves / g.shotsAgainst).toFixed(3) : "-";
    console.log(`  G ${p.name.padEnd(20)} ${g.saves}/${g.shotsAgainst} saves (${sv}), TOI ${fmtTime(g.toi)}`);
  }
  console.log();
}
printBox(away, res.away);
printBox(home, res.home);
