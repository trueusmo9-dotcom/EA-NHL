// Writes the fictional league's rating distribution (overall quantiles and per-rating mean/spread
// on active rosters) to data/raw. The real-NHL import maps real players onto it, which keeps
// the game engine's calibration (goals, save %, ...) intact.
import { writeFileSync } from "node:fs";
import { newSeason, overall } from "../src/engine/index.js";
const raw = process.argv[2] ?? "data/raw";
const groups: Record<string, number[]> = { F: [], D: [], G: [], RF: [], RD: [], RG: [] };
const per: Record<string, Record<string, number[]>> = { F: {}, D: {}, G: {} };
for (let seed = 1; seed <= 8; seed++) {
  const s = newSeason(seed);
  for (const t of s.teams) {
    for (const p of t.players) {
      const g = p.goalie ? "G" : p.position === "D" ? "D" : "F";
      groups[g]!.push(overall(p));
      for (const [k, v] of Object.entries((p.goalie ?? p.skater) as unknown as Record<string, number>)) (per[g]![k] ??= []).push(v);
    }
    for (const p of t.reserves ?? []) groups[p.goalie ? "RG" : p.position === "D" ? "RD" : "RF"]!.push(overall(p));
  }
}
const quantiles = Object.fromEntries(Object.entries(groups).map(([k, v]) => {
  v.sort((a, b) => b - a);
  return [k, Array.from({ length: 101 }, (_, i) => v[Math.round((i / 100) * (v.length - 1))]!)];
}));
const spreads = Object.fromEntries(Object.entries(per).map(([g, ks]) => [g, Object.fromEntries(Object.entries(ks).map(([k, v]) => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return [k, [Math.round(m * 10) / 10, Math.round(Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) * 10) / 10]];
}))]));
writeFileSync(`${raw}/fict_dist.json`, JSON.stringify({ quantiles }));
writeFileSync(`${raw}/fict_ratings.json`, JSON.stringify(spreads));
console.log("wrote", raw);
