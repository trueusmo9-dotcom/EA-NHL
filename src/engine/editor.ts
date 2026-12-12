// League editor (commissioner tools): find any player, change him, move him, and keep
// the league consistent afterwards (lineups, injuries, RFA/LTIR records, market ranks).

import type { Player, Team } from "./types.js";
import type { Season } from "./season.js";
import { repairLineup } from "./generate.js";
import { computeMarket } from "./market.js";
import { syncPotential } from "./potentials.js";
import { pickList, type ClauseKind } from "./clauses.js";

export type Where =
  | { kind: "team"; team: Team; minors: boolean }
  | { kind: "fa" } | { kind: "draft" } | { kind: "retired" } | { kind: "club" };

/** The real player object (not a display copy) and where he is. */
export function locate(s: Season, id: string): { p: Player; where: Where } | null {
  for (const team of s.teams) {
    const a = team.players.find((x) => x.id === id);
    if (a) return { p: a, where: { kind: "team", team, minors: false } };
    const r = (team.reserves ?? []).find((x) => x.id === id);
    if (r) return { p: r, where: { kind: "team", team, minors: true } };
  }
  const f = s.freeAgents.find((x) => x.id === id);
  if (f) return { p: f, where: { kind: "fa" } };
  const d = s.draft?.prospects.find((x) => x.id === id);
  if (d) return { p: d, where: { kind: "draft" } };
  const r = s.retired.find((x) => x.id === id);
  if (r) return { p: r, where: { kind: "retired" } };
  const c = s.pool?.find((x) => x.id === id);
  if (c) return { p: c, where: { kind: "club" } };
  return null;
}

/** Destination codes: a team id, "<teamId>:minors", "fa" or "ret". */
export function whereCode(w: Where) {
  return w.kind === "team" ? `${w.team.id}${w.minors ? ":minors" : ""}` : w.kind === "retired" ? "ret" : w.kind;   // "fa" | "draft" | "club"
}

/** Move a player anywhere, ignoring roster and cap rules (it's the editor). */
export function editMove(s: Season, id: string, dest: string): string | null {
  const found = locate(s, id);
  if (!found) return "Player not found.";
  const { p, where } = found;
  if (whereCode(where) === dest) return null;
  if (where.kind === "draft") return "Draft prospects can't be moved until they're drafted.";
  if (dest === "club") return "Players can only be sent back to a club by the league itself.";
  // take him out
  if (where.kind === "team") {
    where.team.players = where.team.players.filter((x) => x.id !== id);
    where.team.reserves = (where.team.reserves ?? []).filter((x) => x.id !== id);
  } else if (where.kind === "fa") s.freeAgents = s.freeAgents.filter((x) => x.id !== id);
  else if (where.kind === "retired") { s.retired = s.retired.filter((x) => x.id !== id); p.retiredYear = undefined; }
  else if (where.kind === "club") { s.pool = (s.pool ?? []).filter((x) => x.id !== id); p.club = undefined; }
  delete s.rfa?.[id];
  delete s.ltir?.[id];
  s.offers = (s.offers ?? []).filter((o) => ![...o.give, ...o.get].some((a) => a.kind === "player" && a.id === id));
  s.offerSheets = (s.offerSheets ?? []).filter((x) => x.playerId !== id);
  // put him in
  if (dest === "fa") { p.contract = undefined; if (where.kind === "team") p.lastTeamId = where.team.id; s.freeAgents.push(p); delete s.injuries[id]; }
  else if (dest === "ret") { p.contract = undefined; p.retiredYear = s.year; if (where.kind === "team") p.lastTeamId = where.team.id; s.retired.push(p); delete s.injuries[id]; }
  else {
    const [tid, minors] = dest.split(":");
    const t = s.teams.find((x) => x.id === tid);
    if (!t) return "No such team.";
    p.callup = undefined;
    (minors ? (t.reserves ??= []) : t.players).push(p);
    if (s.injuries[id]) s.injuries[id]!.teamId = t.id;
  }
  afterEdit(s);
  return null;
}

/** Set (or clear) a contract directly. */
export function editContract(s: Season, p: Player, c: { salary: number; years: number; elc: boolean; clause: ClauseKind | null; keepBonuses: boolean } | null) {
  if (!c) { p.contract = undefined; return; }
  const old = p.contract;
  p.contract = { salary: Math.max(0, c.salary), years: Math.max(1, Math.round(c.years)), ...(c.elc ? { elc: true } : {}) };
  if (c.clause) p.contract.clause = old?.clause?.kind === c.clause ? old.clause : c.clause === "MNTC" ? { kind: c.clause, list: pickList(p, s.teams.map((t) => t.id), s.year) } : { kind: c.clause };
  if (c.keepBonuses && old?.bonuses) p.contract.bonuses = old.bonuses;
  if (p.signedYear === undefined) { p.signedAge = p.age; p.signedYear = s.year; }
}

/** Heal an injury (and end any LTIR stint). */
export function editHeal(s: Season, id: string) {
  delete s.injuries[id];
  delete s.ltir?.[id];
}

/** Tidy up after any edit: ratings in range, potentials consistent, lineups legal, ranks fresh. */
export function afterEdit(s: Season) {
  const injured = new Set(Object.keys(s.injuries));
  for (const t of s.teams) {
    for (const p of [...t.players, ...(t.reserves ?? [])]) syncPotential(p);
    t.lineup = repairLineup(t.lineup, t.players, injured);
  }
  for (const p of [...s.freeAgents, ...(s.pool ?? [])]) syncPotential(p);
  computeMarket(s);
}
