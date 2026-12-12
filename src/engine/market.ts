// How valuable a player is, the way a league would judge him:
//   rating (how good he is now) + performance over the last two seasons + fame.
// Performance isn't just points. Each skater gets two value metrics:
//   Offensive value: goals, assists, shot quality created (ixG), and shot-attempt share
//   Defensive value: shot suppression vs league average, blocks, takeaways, giveaways, PK time
// Forwards weight offence 70/30, defencemen 45/55. Goalies are judged by goals saved
// above expected. The resulting market score sets salary asks and the player rankings.

import { overall } from "./ratings.js";
import type { ArchivedGoalie, ArchivedSkater, Season, SkaterSeason } from "./season.js";
import type { Player } from "./types.js";

export const WEIGHTS = { F: { off: 0.7, def: 0.3 }, D: { off: 0.45, def: 0.55 } };

type SkLine = Pick<SkaterSeason, "g" | "a" | "ixg" | "cf" | "ca" | "evToi" | "shToi" | "blocks" | "takeaways" | "giveaways" | "gp">;

/** League shot attempts against per 60 minutes of even-strength ice time. */
export function leagueCA60(lines: Pick<SkLine, "ca" | "evToi">[]): number {
  const ca = lines.reduce((s, l) => s + l.ca, 0), toi = lines.reduce((s, l) => s + l.evToi, 0);
  return toi > 0 ? (ca * 3600) / toi : 50;
}

/** Offensive and defensive value for one season (in rough goals added). */
export function valueMetrics(l: SkLine, lgCA60: number): { off: number; def: number } {
  const off = l.g + 0.7 * l.a + 0.3 * l.ixg + 0.015 * (l.cf - l.ca);
  const evH = l.evToi / 3600;
  const ca60 = evH > 0 ? l.ca / evH : lgCA60;
  const def = 0.06 * (lgCA60 - ca60) * evH + 0.08 * l.blocks + 0.15 * l.takeaways - 0.08 * l.giveaways + 0.4 * (l.shToi / 3600);
  return { off: Math.round(off * 10) / 10, def: Math.round(def * 10) / 10 };
}

/** Goalie value: goals saved above expected. */
export const goalieValue = (g: { xga?: number; ga: number }) => Math.round(((g.xga ?? g.ga) - g.ga) * 10) / 10;

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) || 1; };
const zOf = (xs: number[]) => { const m = mean(xs), s = sd(xs); return (x: number) => (x - m) / s; };

const clampZ = (z: number) => Math.max(-2.5, Math.min(3, z));
const group = (p: { position: string; goalie?: unknown }) => (p.goalie || p.position === "G" ? "G" : p.position === "D" ? "D" : "F");

/** Season performance score per player from an archive, normalised within F / D / G (z-scores). */
function seasonPerformance(skaters: ArchivedSkater[], goalies: ArchivedGoalie[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of ["F", "D"] as const) {
    const rows = skaters.filter((x) => (x.pos === "D") === (g === "D") && x.gp >= 10);
    // per-82 value so injuries don't erase a great season, regressed for small samples
    const per = (v: number, gp: number) => (v * 82) / Math.max(gp, 41);
    const offZ = zOf(rows.map((x) => per(x.off ?? 0, x.gp))), defZ = zOf(rows.map((x) => per(x.def ?? 0, x.gp)));
    // small samples are shrunk toward average: full weight at 50 games
    for (const x of rows) out.set(x.playerId, clampZ(WEIGHTS[g].off * offZ(per(x.off ?? 0, x.gp)) + WEIGHTS[g].def * defZ(per(x.def ?? 0, x.gp))) * Math.min(1, x.gp / 50));
  }
  const gl = goalies.filter((x) => x.gp >= 8);
  const perG = (x: ArchivedGoalie) => ((x.gsax ?? 0) * 60) / Math.max(x.gp, 30);
  const gz = zOf(gl.filter((x) => x.gp >= 25).map(perG));
  for (const x of gl) out.set(x.playerId, clampZ(gz(perG(x))) * Math.min(1, x.gp / 40));
  return out;
}

/** Starting fame for a new league: the best and most experienced players are known names. */
export function initialFame(players: Player[]) {
  for (const g of ["F", "D", "G"]) {
    const list = players.filter((p) => group(p) === g).sort((a, b) => overall(a) - overall(b));
    list.forEach((p, i) => { p.fame = Math.round(Math.min(100, (70 * i) / Math.max(1, list.length - 1) + Math.min(20, Math.max(0, (p.age - 21) * 2)))); });
  }
}

const AWARD_FAME: Record<string, number> = {
  "Hart Trophy": 20, "Art Ross Trophy": 12, "Rocket Richard Trophy": 12, "Vezina Trophy": 12, "Norris Trophy": 12,
  "Conn Smythe Trophy": 14, "Calder Trophy": 10, "Selke Trophy": 6, "Lady Byng Trophy": 4,
};

/** After a season: fame drifts toward how well he played, plus trophies and a title. */
export function updateFame(s: Season) {
  const last = s.history[s.history.length - 1];
  if (!last) return;
  const perf = seasonPerformance(last.skaters, last.goalies);
  const ranked = [...perf.entries()].sort((a, b) => a[1] - b[1]);
  const pct = new Map(ranked.map(([id], i) => [id, i / Math.max(1, ranked.length - 1)]));
  const champs = new Set([...last.skaters, ...last.goalies].filter((x) => x.teamId === last.champion).map((x) => x.playerId));
  for (const p of allPlayers(s)) {
    const base = p.fame ?? 30;
    const played = pct.get(p.id);
    let f = played === undefined ? base * 0.92 : base * 0.72 + 30 * played;
    for (const a of last.awards) if (a.playerId === p.id) f += AWARD_FAME[a.award] ?? 0;
    if (champs.has(p.id)) f += 4;
    p.fame = Math.round(Math.max(0, Math.min(100, f)));
  }
}

const allPlayers = (s: Season) => [...s.teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]), ...s.freeAgents];

/**
 * Market score = 50% rating + 30% performance (last season 60%, the one before 40%) + 20% fame,
 * each as a z-score within F / D / G, then re-normalised so salaries follow a standard curve.
 * Players without NHL seasons are judged on rating and fame only.
 */
export function computeMarket(s: Season) {
  const players = allPlayers(s);
  const [h1, h2] = [s.history[s.history.length - 1], s.history[s.history.length - 2]];
  const p1 = h1 ? seasonPerformance(h1.skaters, h1.goalies) : new Map<string, number>();
  const p2 = h2 ? seasonPerformance(h2.skaters, h2.goalies) : new Map<string, number>();
  const line1 = new Map([...(h1?.skaters ?? [])].map((x) => [x.playerId, x]));
  const active = new Set(s.teams.flatMap((t) => t.players.map((p) => p.id)));
  const raw = new Map<string, { score: number; perf: number; perfZ: number; ratingZ: number; fameZ: number; off: number; def: number }>();
  for (const g of ["F", "D", "G"]) {
    const grp = players.filter((p) => group(p) === g);
    const ref = grp.filter((p) => active.has(p.id));
    const rz = zOf(ref.map(overall));
    for (const p of grp) {
      const a = p1.get(p.id), b = p2.get(p.id);
      const perfZ = a !== undefined && b !== undefined ? 0.6 * a + 0.4 * b : a ?? b;
      const ratingZ = rz(overall(p));
      const fameZ = ((p.fame ?? 30) - 50) / 20;
      const score = perfZ === undefined ? 0.7 * ratingZ + 0.3 * fameZ : 0.5 * ratingZ + 0.3 * perfZ + 0.2 * fameZ;
      const l = line1.get(p.id);
      raw.set(p.id, { score, perf: Math.round((perfZ ?? 0) * 100) / 100, perfZ: perfZ ?? 0, ratingZ, fameZ, off: l?.off ?? 0, def: l?.def ?? 0 });
    }
  }
  // re-normalise against active players so the salary curve sees a standard z
  const act = players.filter((p) => active.has(p.id)).map((p) => raw.get(p.id)!.score);
  const nz = zOf(act);
  const order = players.filter((p) => active.has(p.id)).sort((a, b) => raw.get(b.id)!.score - raw.get(a.id)!.score);
  const rank = new Map(order.map((p, i) => [p.id, i + 1]));
  for (const p of players) {
    const r = raw.get(p.id)!;
    p.market = { score: Math.round(nz(r.score) * 100) / 100, rank: rank.get(p.id) ?? 0, perf: r.perf, perfZ: r.perfZ, ratingZ: Math.round(r.ratingZ * 100) / 100, fameZ: Math.round(r.fameZ * 100) / 100, off: r.off, def: r.def };
  }
}
