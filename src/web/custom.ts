// The user's own database: player and team edits made on the main menu, plus default settings.
// Edits are stored as the edited player's full state (keyed by his real id) and applied to
// every new real-NHL league; saves already in progress keep their own version of everyone.

import {
  afterEdit, DEFAULT_LEAGUE_SETTINGS, editContract, editMove, ensureRatingPot, locate, newRealSeason, ratingKeys, ratingsOf,
  syncPotential, whereCode, type ClauseKind, type LeagueSettings, type Player, type Position, type Season,
} from "../engine/index.js";
import type { loadRealData } from "./realData";
import { getCustom, setCustom } from "./store";

export interface PlayerEdit {
  name: string; age: number; position: Position; fame: number;
  ratings: Record<string, number>; pots: Record<string, number>;
  contract: { salary: number; years: number; elc: boolean; clause: ClauseKind | null } | null;
  dest: string;
}
export interface CustomDb { players: Record<string, PlayerEdit>; teams: Record<string, { name: string; abbrev: string }> }
type RealData = Awaited<ReturnType<typeof loadRealData>>;

const EMPTY: CustomDb = { players: {}, teams: {} };
export const loadDb = async () => ({ ...EMPTY, ...(await getCustom<CustomDb>("db")) });
export const saveDb = (db: CustomDb) => setCustom("db", db);
export const loadDefaults = async (): Promise<LeagueSettings> => ({ ...DEFAULT_LEAGUE_SETTINGS, ...(await getCustom<LeagueSettings>("settings")) });
export const saveDefaults = (st: LeagueSettings) => setCustom("settings", st);

/** Filler players the game generates (different in every league), which can't be edited here. */
export const isGenerated = (id: string) => /g\d{4}-\d+$/.test(id);

function everyone(s: Season): Player[] {
  return [
    ...s.teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]), ...s.freeAgents, ...s.retired, ...(s.pool ?? []),
  ];
}

function stateOf(s: Season, p: Player): PlayerEdit {
  const c = p.contract;
  return {
    name: p.name, age: p.age, position: p.position, fame: Math.round(p.fame ?? 0),
    ratings: { ...ratingsOf(p) }, pots: { ...ensureRatingPot(p) },
    contract: c ? { salary: c.salary, years: c.years, elc: !!c.elc, clause: c.clause?.kind ?? null } : null,
    dest: whereCode(locate(s, p.id)!.where),
  };
}

/** Every editable player's current state. */
export function snapshot(s: Season): Map<string, PlayerEdit> {
  return new Map(everyone(s).filter((p) => !isGenerated(p.id)).map((p) => [p.id, stateOf(s, p)]));
}

/** What changed between the untouched database and the edited one. */
export function diff(base: Map<string, PlayerEdit>, edited: Season): CustomDb {
  const players: Record<string, PlayerEdit> = {};
  for (const [id, now] of snapshot(edited)) {
    const was = base.get(id);
    if (!was || JSON.stringify(was) !== JSON.stringify(now)) players[id] = now;
  }
  return { players, teams: {} };
}

/** Apply the user's edits to a freshly built league. */
export function applyDb(s: Season, db: CustomDb) {
  for (const [id, e] of Object.entries(db.players)) {
    const f = locate(s, id);
    if (!f) continue;
    const p = f.p, now = stateOf(s, p);
    p.name = e.name; p.age = e.age; p.fame = e.fame;
    if (!p.goalie && e.position !== "G") p.position = e.position;
    const r = ratingsOf(p);
    for (const k of ratingKeys(p)) if (e.ratings[k] !== undefined) r[k] = e.ratings[k]!;
    p.ratingPot = Object.fromEntries(ratingKeys(p).map((k) => [k, Math.max(r[k]!, e.pots[k] ?? r[k]!)]));
    syncPotential(p);
    if (JSON.stringify(now.contract) !== JSON.stringify(e.contract))
      editContract(s, p, e.contract ? { ...e.contract, keepBonuses: true } : null);
    if (e.dest !== now.dest && e.dest !== "club" && e.dest !== "draft") editMove(s, id, e.dest);
  }
  for (const t of s.teams) {
    const x = db.teams[t.id];
    if (x) { t.name = x.name; t.abbrev = x.abbrev; }
  }
  afterEdit(s);
}

/** A new real-NHL league with the user's database and default settings. */
export function buildReal(real: RealData, teamId: string, settings: LeagueSettings, db: CustomDb, seed?: number): Season {
  const s = newRealSeason(real.league, real.history, teamId, settings, seed, real.leagues);
  applyDb(s, db);
  return s;
}
