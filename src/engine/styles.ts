// Play styles and line chemistry.
//
// A player's style is worked out from his tendencies (and ratings), so it changes when his
// tendencies do: turn up a forward's shoot-first slider far enough and he becomes a sniper.
// Chemistry rates each forward line and defence pair by how well their styles fit together
// (a shooter with a passer, someone minding the defence, an offensive defenceman beside a
// shutdown partner); good chemistry raises the linemates' effective ratings in games, poor
// chemistry lowers them.

import type { Lineup, Player } from "./types.js";
import { tendOf } from "./tendencies.js";
import { hash01 } from "./players.js";
import type { Position } from "./types.js";

export type Style =
  | "Sniper" | "Playmaker" | "Power forward" | "Two-way forward" | "Grinder" | "Balanced forward"
  | "Offensive D" | "Puck-moving D" | "Shutdown D" | "Two-way D" | "Balanced D" | "Goalie";

export const STYLE_HELP: Record<Style, string> = {
  "Sniper": "Shoot-first scorer.",
  "Playmaker": "Pass-first setup man.",
  "Power forward": "Physical forward who drives to the net and shoots.",
  "Two-way forward": "Responsible at both ends.",
  "Grinder": "Checking-line forward: blocks shots, hits, defends.",
  "Balanced forward": "No strong lean.",
  "Offensive D": "Joins the attack and shoots.",
  "Puck-moving D": "Moves the puck up ice with passes.",
  "Shutdown D": "Defends first: blocks shots, protects the net.",
  "Two-way D": "Solid at both ends.",
  "Balanced D": "No strong lean.",
  "Goalie": "",
};

const SHOOTERS = new Set<Style>(["Sniper", "Power forward"]);
const OFFENSIVE = new Set<Style>(["Sniper", "Playmaker", "Power forward"]);
const DEFENSIVE_F = new Set<Style>(["Two-way forward", "Grinder"]);

/** A player's play style, from his tendencies and ratings. */
export function styleOf(p: Player): Style {
  const r = p.skater;
  if (!r) return "Goalie";
  const t = tendOf(p);
  if (p.position === "D") {
    const off = (t.shoot - 50) * 0.6 + (r.shooting - 50) * 0.4;
    const move = (t.pass - 50) + (r.passing - r.defense) * 0.4;
    const shut = (t.block - 50) * 0.5 + (t.defense - 50) * 0.5 + (r.defense - r.passing) * 0.4;
    const two = Math.min((t.defense - 50) + (r.defense - 50) * 0.3, (t.pass + t.shoot) / 2 - 50 + (r.passing - 50) * 0.3) + 6;
    const best = Math.max(off, move, shut, two);
    if (best < 8) return "Balanced D";
    return best === off ? "Offensive D" : best === move ? "Puck-moving D" : best === shut ? "Shutdown D" : "Two-way D";
  }
  const sniper = (t.shoot - 50) + 0.5 * (r.shooting - r.passing);
  const play = (t.pass - 50) + 0.5 * (r.passing - r.shooting);
  const power = 0.7 * (r.physical - 50) + 0.4 * (t.shoot - 50) - 4;
  const two = (t.defense - 50) + 0.4 * (r.defense - 50);
  const grind = 0.5 * (t.block - 50) + 0.5 * (r.physical - 50) - 0.4 * ((r.shooting + r.passing) / 2 - 50) - 2;
  const best = Math.max(sniper, play, power, two, grind);
  if (best < 8) return "Balanced forward";
  return best === sniper ? "Sniper" : best === play ? "Playmaker" : best === power ? "Power forward" : best === two ? "Two-way forward" : "Grinder";
}

export interface Chemistry {
  /** -8 (bad) .. +8 (great). */
  score: number;
  /** Rating points each member gains (or loses) while together. */
  bonus: number;
  notes: string[];
}

const chem = (score: number, notes: string[]): Chemistry => {
  const s = Math.max(-8, Math.min(8, score));
  return { score: s, bonus: Math.round(s * 0.4 * 10) / 10, notes };
};

export function chemistryLabel(score: number) {
  return score >= 5 ? "Great" : score >= 2 ? "Good" : score > -2 ? "Okay" : score > -5 ? "Poor" : "Bad";
}

/** Chemistry of a forward line. */
export function lineChemistry(players: Player[]): Chemistry {
  const st = players.map(styleOf);
  const n = (s: Style) => st.filter((x) => x === s).length;
  const shooters = st.filter((x) => SHOOTERS.has(x)).length;
  const notes: string[] = [];
  let score = 0;
  if (shooters && n("Playmaker")) { score += 4; notes.push("a shooter and a playmaker"); }
  if (n("Power forward") && n("Playmaker")) score += 1;
  if (n("Sniper") >= 2) { score -= 3 * (n("Sniper") - 1); notes.push("too many shooters"); }
  if (n("Playmaker") >= 2) { score -= 3 * (n("Playmaker") - 1); notes.push("too many passers"); }
  if (n("Playmaker") && !shooters) { score -= 2; notes.push("nobody to finish"); }
  const defensive = st.filter((x) => DEFENSIVE_F.has(x)).length;
  if (defensive && st.some((x) => OFFENSIVE.has(x))) { score += 2; notes.push("someone minding the defence"); }
  if (defensive >= 2) { score += 2; notes.push("a solid checking unit"); }
  if (st.every((x) => OFFENSIVE.has(x)) && players.reduce((a, p) => a + tendOf(p).defense, 0) / players.length < 45) {
    score -= 2; notes.push("nobody playing defence");
  }
  return chem(score, notes);
}

/** Chemistry of a defence pair. */
export function pairChemistry(players: Player[]): Chemistry {
  const st = players.map(styleOf);
  const off = st.filter((x) => x === "Offensive D" || x === "Puck-moving D").length;
  const shut = st.filter((x) => x === "Shutdown D").length;
  const two = st.filter((x) => x === "Two-way D").length;
  const notes: string[] = [];
  let score = 0;
  if (off && shut) { score += 5; notes.push("an attacker with a stay-at-home partner"); }
  if (two && (off || shut)) { score += 2; notes.push("a two-way partner"); }
  if (two === 2) score += 1;
  if (off === 2) { score -= 4; notes.push("both chasing offence"); }
  if (shut === 2) { score -= 1; notes.push("hard to move the puck"); }
  return chem(score, notes);
}

/** Every skater's chemistry multiplier in his line or pair, for the game sim. */
export function lineupChemistry(lu: Lineup, get: (id: string) => Player | undefined) {
  const out = new Map<string, { mates: string[]; mult: number }>();
  const add = (ids: string[], c: Chemistry) => {
    for (const id of ids) out.set(id, { mates: ids.filter((x) => x !== id), mult: 1 + c.bonus / 50 });
  };
  for (const line of lu.forwardLines) {
    const ps = line.map(get).filter((p): p is Player => !!p);
    if (ps.length === 3) add(line, lineChemistry(ps));
  }
  for (const pair of lu.defencePairs) {
    const ps = pair.map(get).filter((p): p is Player => !!p);
    if (ps.length === 2) add(pair, pairChemistry(ps));
  }
  return out;
}

/** A player's secondary position ("" if none). Defaults: many forwards can play another
 *  forward spot (wingers the other wing, good faceoff wingers centre, centres the wing); a few
 *  defencemen can play wing and a very few forwards can drop back to defence. */
export function secondaryPos(p: Player): Position | "" {
  if (p.pos2 !== undefined) return p.pos2;
  if (p.goalie || !p.skater) return (p.pos2 = "");
  const h = hash01(`${p.id}:pos2`), h2 = hash01(`${p.id}:pos2b`);
  const fo = p.skater.faceoffs;
  let x: Position | "" = "";
  if (p.position === "C") x = h < 0.5 ? (h2 < 0.5 ? "LW" : "RW") : "";
  else if (p.position === "LW" || p.position === "RW") x = fo >= 48 && h < 0.3 ? "C" : h < 0.55 ? (p.position === "LW" ? "RW" : "LW") : h > 0.985 ? "D" : "";
  else if (p.position === "D") x = h < 0.04 ? (h2 < 0.5 ? "LW" : "RW") : "";
  return (p.pos2 = x);
}

/** Effective-rating multiplier for playing a slot ("LW" | "C" | "RW" | "D"): his own position
 *  costs nothing, his secondary position very little, anything else more. */
export function slotFit(p: Player, slot: string): number {
  if (p.position === slot || p.goalie) return 1;
  if (secondaryPos(p) === slot) return (p.position === "D") !== (slot === "D") ? 0.96 : 0.99;
  return positionFit(p.position, slot);
}

/** Effective-rating multiplier for playing out of position (slot: "LW" | "C" | "RW" | "D"). */
export function positionFit(natural: string, slot: string): number {
  if (natural === slot || natural === "G") return 1;
  const isD = (x: string) => x === "D";
  if (isD(natural) !== isD(slot)) return 0.9;              // forward on defence, or a defenceman up front
  if (natural === "C" || slot === "C") return natural === "C" ? 0.97 : 0.95;   // centre to wing is easier than wing to centre
  return 0.985;                                             // wrong wing
}
