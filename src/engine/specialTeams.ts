// Power-play and penalty-kill strategies.
//
// Each strategy changes how special-teams play goes (how many shots, how good they are, how many
// get blocked, rebounds, shorthanded chances), and each suits certain play styles. The effect is
// stronger when unit 1 has the players it needs and weaker (with a small penalty) when it has none.
// "Auto" lets the coach pick the strategy that fits the current units best (AI teams always do).

import type { Lineup, Player } from "./types.js";
import { styleOf, type Style } from "./styles.js";

export type PPStrategy = "auto" | "balanced" | "point" | "movement" | "crash";
export type PKStrategy = "auto" | "balanced" | "box" | "pressure";

export interface PPMods { att: number; quality: number; block: number; rebound: number; rebQuality: number }
export interface PKMods { oppAtt: number; oppQuality: number; block: number; sh: number }

export const PP_INFO: Record<Exclude<PPStrategy, "auto">, { label: string; fits: Style[]; desc: string; mods: PPMods }> = {
  balanced: { label: "Balanced", fits: [], desc: "No particular plan. Works with anyone, gains nothing special.", mods: { att: 1, quality: 1, block: 1, rebound: 1, rebQuality: 1 } },
  point: {
    label: "Shoot from the point (umbrella)", fits: ["Offensive D", "Sniper", "Power forward"],
    desc: "Get pucks to the net from distance: more shots and rebounds, but more of them get blocked and the average chance is worse. Needs shooters: snipers, power forwards, offensive defencemen.",
    mods: { att: 1.15, quality: 0.94, block: 1.25, rebound: 1.25, rebQuality: 1 },
  },
  movement: {
    label: "Puck movement (1-3-1)", fits: ["Playmaker", "Puck-moving D", "Sniper"],
    desc: "Move the puck until a seam opens: fewer shots, but better ones and fewer blocked. Needs passers: playmakers and puck-moving defencemen, plus a sniper to finish.",
    mods: { att: 0.92, quality: 1.04, block: 0.85, rebound: 0.9, rebQuality: 1 },
  },
  crash: {
    label: "Crash the net", fits: ["Power forward", "Grinder", "Sniper"],
    desc: "Bodies in front: screens, tips and rebounds. Rebounds come more often and are more dangerous. Needs net-front players: power forwards and grinders.",
    mods: { att: 1, quality: 0.97, block: 1, rebound: 1.4, rebQuality: 1.08 },
  },
};

export const PK_INFO: Record<Exclude<PKStrategy, "auto">, { label: string; fits: Style[]; desc: string; mods: PKMods }> = {
  balanced: { label: "Balanced", fits: [], desc: "Standard kill. Works with anyone.", mods: { oppAtt: 1, oppQuality: 1, block: 1, sh: 1 } },
  box: {
    label: "Passive box", fits: ["Shutdown D", "Grinder", "Two-way forward"],
    desc: "Collapse around the net: give up the outside shot, protect the slot and block shots. Fewer dangerous chances against, almost no shorthanded chances. Needs shot-blockers: shutdown defencemen and grinders.",
    mods: { oppAtt: 1.08, oppQuality: 0.94, block: 1.15, sh: 0.5 },
  },
  pressure: {
    label: "Aggressive pressure", fits: ["Two-way forward", "Two-way D", "Playmaker"],
    desc: "Attack the puck carrier: the power play gets fewer shots off and you get more shorthanded chances, but a broken press leaves better chances against. Needs mobile two-way players.",
    mods: { oppAtt: 0.86, oppQuality: 1.12, block: 0.9, sh: 1.3 },
  },
};

/** How many of a unit's players suit a strategy's styles. */
export function fitCount(players: Player[], fits: Style[]) {
  return players.filter((p) => fits.includes(styleOf(p))).length;
}

/** Strength of a strategy's effect from how many players fit it (0 fit = weak and a small penalty). */
const strength = (n: number, size: number) => Math.min(1.4, 0.35 + 0.8 * n / (size * 0.6));

function scale<T extends object>(m: T, k: number): T {
  return Object.fromEntries(Object.entries(m).map(([key, v]) => [key, 1 + ((v as number) - 1) * k])) as T;
}

export function fitLabel(n: number, size: number) {
  const r = n / size;
  return r >= 0.6 ? "Great fit" : r >= 0.4 ? "Good fit" : r >= 0.2 ? "Partial fit" : "Poor fit";
}

/** The coach's pick: the strategy whose styles the unit has most of (balanced if none fit). */
export function bestPP(unit: Player[]): Exclude<PPStrategy, "auto"> {
  let best: Exclude<PPStrategy, "auto"> = "balanced", bestN = 1;
  for (const k of ["point", "movement", "crash"] as const) { const n = fitCount(unit, PP_INFO[k].fits); if (n > bestN) { best = k; bestN = n; } }
  return best;
}
export function bestPK(unit: Player[]): Exclude<PKStrategy, "auto"> {
  let best: Exclude<PKStrategy, "auto"> = "balanced", bestN = 1;
  for (const k of ["box", "pressure"] as const) { const n = fitCount(unit, PK_INFO[k].fits); if (n > bestN) { best = k; bestN = n; } }
  return best;
}

/** The power-play and penalty-kill effects a team plays with tonight. */
export function specialTeamsMods(lu: Lineup, get: (id: string) => Player | undefined, pp: PPStrategy = "auto", pk: PKStrategy = "auto") {
  const unit = (ids: string[] | undefined) => (ids ?? []).map(get).filter((p): p is Player => !!p?.skater);
  const ppU = unit(lu.ppUnit), pkU = unit(lu.pkUnit);
  const ppK = pp === "auto" ? bestPP(ppU) : pp, pkK = pk === "auto" ? bestPK(pkU) : pk;
  const ppFit = fitCount(ppU, PP_INFO[ppK].fits), pkFit = fitCount(pkU, PK_INFO[pkK].fits);
  const ppMods: PPMods = ppK === "balanced" ? { ...PP_INFO.balanced.mods } : scale(PP_INFO[ppK].mods, strength(ppFit, 5));
  const pkMods: PKMods = pkK === "balanced" ? { ...PK_INFO.balanced.mods } : scale(PK_INFO[pkK].mods, strength(pkFit, 4));
  // nobody suited to the plan: it actively hurts a little
  if (ppK !== "balanced" && ppFit === 0) ppMods.quality *= 0.95;
  if (pkK !== "balanced" && pkFit === 0) pkMods.oppQuality *= 1.05;
  return { pp: ppMods, pk: pkMods, ppK, pkK, ppFit, pkFit };
}
