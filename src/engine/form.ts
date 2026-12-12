// Hot and cold streaks.
//
// After each NHL game every player who played can start a streak: hot or cold, lasting a
// random 3 to ~17 games, at a random strength. Better players start cold streaks less often
// and hot ones a little more often, but still slump now and then. Having your line broken up
// (a linemate injured or traded, or the lines shuffled) can end a hot streak early and makes a
// cold one more likely. A streak changes his effective ratings by up to ±6% in games.

import { overall } from "./ratings.js";
import type { Rng } from "./rng.js";
import type { Lineup, Player, Team, TeamBox } from "./types.js";

export interface Form { kind: "hot" | "cold"; v: number; left: number; why?: string }

/** Effective-rating multiplier from a player's streak (1 = none). */
export const formMult = (p: Player) => (p.form ? 1 + 0.06 * p.form.v : 1);

function matesOf(lu: Lineup, id: string): string[] {
  for (const u of [...lu.forwardLines, ...lu.defencePairs]) if (u.includes(id)) return u.filter((x) => x !== id);
  return [];
}

export function updateForm(team: Team, lu: Lineup, box: TeamBox, injured: (id: string) => boolean, rng: Rng) {
  const roster = new Map(team.players.map((p) => [p.id, p]));
  const playedIds = [
    ...Object.values(box.skaters).filter((x) => x.toi > 0).map((x) => x.playerId),
    ...Object.values(box.goalies).filter((x) => x.toi > 0).map((x) => x.playerId),
  ];
  for (const id of playedIds) {
    const p = roster.get(id);
    if (!p) continue;
    const mates = matesOf(lu, id);
    const key = [...mates].sort().join(",");
    let why: string | undefined;
    if (!p.goalie && p.formMates !== undefined && p.formMates !== key) {
      const before = p.formMates ? p.formMates.split(",") : [];
      why = before.some((m) => injured(m)) ? "a linemate got hurt" : before.some((m) => !roster.has(m)) ? "a linemate was traded" : "his line was shuffled";
    }
    p.formMates = key;

    if (p.form) {
      p.form.left--;
      if (p.form.left <= 0 || (p.form.kind === "hot" && why && rng.chance(0.35))) delete p.form;
      continue;
    }
    // good players: hot streaks a bit more often, cold ones less (never never)
    const z = Math.max(-1, Math.min(1.5, (overall(p) - 50) / 10));
    const line = box.skaters[id];
    const big = line ? line.goals + line.assists >= 2 : (box.goalies[id] && box.goalies[id]!.shotsAgainst >= 25 && box.goalies[id]!.goalsAgainst <= 1);
    const hot = 0.03 * (1 + 0.35 * z) * (big ? 1.8 : 1);
    const cold = 0.03 * Math.max(0.35, 1 - 0.3 * z) + (why ? 0.09 * Math.max(0.4, 1 - 0.3 * z) : 0);
    const roll = rng.next();
    const kind = roll < hot ? "hot" : roll < hot + cold ? "cold" : null;
    if (!kind) continue;
    const strength = 0.4 + 0.6 * rng.next();
    p.form = { kind, v: kind === "hot" ? strength : -strength, left: 3 + Math.floor(rng.next() ** 1.6 * 15), ...(kind === "cold" && why ? { why } : {}) };
  }
}

/** Streaks don't carry over the summer. */
export function clearForm(players: Player[]) {
  for (const p of players) { delete p.form; delete p.formMates; }
}

export function formLabel(f: Form) {
  const a = Math.abs(f.v);
  return f.kind === "hot" ? (a >= 0.75 ? "On fire" : "Hot streak") : (a >= 0.75 ? "Ice cold" : "Cold streak");
}
