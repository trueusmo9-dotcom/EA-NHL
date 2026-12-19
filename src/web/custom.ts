// The user's own database: player and team edits made on the main menu, plus default settings.
// Each edit is stored with the player's original state and a timestamp. New real-NHL leagues
// get the edited player as-is. Saves already in progress get the edit when they're next loaded,
// as a change from what they last received (ratings, potential and age move by the edit's
// difference, so development in that save is kept). Undoing an edit takes it back out of every
// save the same way. Contracts and teams only change in saves still in the first season.

import {
  afterEdit, DEFAULT_LEAGUE_SETTINGS, editContract, editMove, ensureRatingPot, locate, newRealSeason, ratingKeys, ratingsOf,
  secondaryPos, syncPotential, tendOf, TENDENCY_KEYS, whereCode, type ClauseKind, type Tendencies, type LeagueSettings, type Player, type Position, type Season,
} from "../engine/index.js";
import type { loadRealData } from "./realData";
import { getCustom, setCustom } from "./store";

export interface PlayerEdit {
  name: string; age: number; position: Position; pos2?: Position | ""; fame: number;
  ratings: Record<string, number>; pots: Record<string, number>; tend?: Tendencies;
  contract: { salary: number; years: number; elc: boolean; clause: ClauseKind | null } | null;
  dest: string;
}
export interface StoredEdit extends PlayerEdit { base: PlayerEdit; at: number }
export interface CustomDb { year?: number; players: Record<string, StoredEdit>; teams: Record<string, { name: string; abbrev: string }> }
/** What a save last received for a player (kept in the save). */
interface Applied { at: number; core: PlayerEdit; base: PlayerEdit }
const core = (e: PlayerEdit): PlayerEdit => ({ name: e.name, age: e.age, position: e.position, ...(e.pos2 !== undefined ? { pos2: e.pos2 } : {}), fame: e.fame, ratings: e.ratings, pots: e.pots, ...(e.tend ? { tend: e.tend } : {}), contract: e.contract, dest: e.dest });
const same = (a: PlayerEdit, b: PlayerEdit) => JSON.stringify(core(a)) === JSON.stringify(core(b));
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
    name: p.name, age: p.age, position: p.position, pos2: secondaryPos(p), fame: Math.round(p.fame ?? 0),
    ratings: { ...ratingsOf(p) }, pots: { ...ensureRatingPot(p) }, ...(p.skater ? { tend: { ...tendOf(p) } } : {}),
    contract: c ? { salary: c.salary, years: c.years, elc: !!c.elc, clause: c.clause?.kind ?? null } : null,
    dest: whereCode(locate(s, p.id)!.where),
  };
}

/** Every editable player's current state. */
export function snapshot(s: Season): Map<string, PlayerEdit> {
  return new Map(everyone(s).filter((p) => !isGenerated(p.id)).map((p) => [p.id, stateOf(s, p)]));
}

/** What changed between the untouched database and the edited one. */
export function diff(base: Map<string, PlayerEdit>, edited: Season, prev: CustomDb): CustomDb {
  const players: Record<string, StoredEdit> = {};
  for (const [id, now] of snapshot(edited)) {
    const was = base.get(id);
    if (!was || same(was, now)) continue;
    const old = prev.players[id];
    players[id] = { ...now, base: was, at: old && same(old, now) ? old.at : Date.now() };
  }
  return { year: edited.year, players, teams: {} };
}

/** Apply the user's edits to a freshly built league. */
export function applyDb(s: Season, db: CustomDb) {
  for (const [id, e] of Object.entries(db.players)) {
    const f = locate(s, id);
    if (!f) continue;
    const p = f.p, now = stateOf(s, p);
    p.name = e.name; p.age = e.age; p.fame = e.fame;
    if (!p.goalie && e.position !== "G") p.position = e.position;
    if (!p.goalie && e.pos2 !== undefined) p.pos2 = e.pos2;
    const r = ratingsOf(p);
    for (const k of ratingKeys(p)) if (e.ratings[k] !== undefined) r[k] = e.ratings[k]!;
    p.ratingPot = Object.fromEntries(ratingKeys(p).map((k) => [k, Math.max(r[k]!, e.pots[k] ?? r[k]!)]));
    if (e.tend && p.skater) p.tend = { ...e.tend };
    syncPotential(p);
    if (JSON.stringify(now.contract) !== JSON.stringify(e.contract))
      editContract(s, p, e.contract ? { ...e.contract, keepBonuses: true } : null);
    if (e.dest !== now.dest && e.dest !== "club" && e.dest !== "draft") editMove(s, id, e.dest);
  }
  for (const t of s.teams) {
    const x = db.teams[t.id];
    if (x) { t.name = x.name; t.abbrev = x.abbrev; }
  }
  // this league has every edit as of now
  s.dbApplied = Object.fromEntries(Object.entries(db.players).map(([id, e]) => [id, { at: e.at, core: core(e), base: e.base } satisfies Applied]));
  s.dbTeams = { ...db.teams };
  afterEdit(s);
}

const clamp = (x: number) => Math.max(1, Math.min(99, Math.round(x)));

/** Bring a save up to date with the database (edits made, changed or undone since it last
 *  received them). Returns how many players changed. */
export function syncSave(s: Season, db: CustomDb): number {
  if (!s.real) return 0;
  const applied = (s.dbApplied ??= {}) as Record<string, Applied>;
  let n = 0;
  for (const id of new Set([...Object.keys(db.players), ...Object.keys(applied)])) {
    const e = db.players[id], last = applied[id];
    if (e && last && last.at === e.at) continue;
    if (e && !last) {
      // already has it (a league started with this edit before saves kept track)
      const f0 = locate(s, id);
      if (f0 && JSON.stringify(ratingsOf(f0.p)) === JSON.stringify(e.ratings) && f0.p.name === e.name) { applied[id] = { at: e.at, core: core(e), base: e.base }; continue; }
    }
    const from = last?.core ?? e!.base, to = e ? core(e) : last!.base;
    const f = locate(s, id);
    if (f) {
      const p = f.p, now = stateOf(s, p);
      if (now.name === from.name) p.name = to.name;
      if (!p.goalie && to.position !== "G" && now.position === from.position) p.position = to.position;
      if (!p.goalie && to.pos2 !== undefined && now.pos2 === from.pos2) p.pos2 = to.pos2;
      p.age += to.age - from.age;
      const r = ratingsOf(p), caps = ensureRatingPot(p);
      for (const k of ratingKeys(p)) {
        r[k] = clamp(r[k]! + (to.ratings[k] ?? 0) - (from.ratings[k] ?? 0));
        caps[k] = Math.max(r[k]!, clamp(caps[k]! + (to.pots[k] ?? 0) - (from.pots[k] ?? 0)));
      }
      p.ratingPot = caps;
      if (p.skater && (to.tend || from.tend)) {
        const t = tendOf(p);
        for (const k of TENDENCY_KEYS) t[k] = clamp(t[k] + (to.tend?.[k] ?? 50) - (from.tend?.[k] ?? 50));
      }
      syncPotential(p);
      if (s.year === (db.year ?? s.year)) {
        if (JSON.stringify(now.contract) === JSON.stringify(from.contract) && JSON.stringify(to.contract) !== JSON.stringify(from.contract))
          editContract(s, p, to.contract ? { ...to.contract, keepBonuses: true } : null);
        if (now.dest === from.dest && to.dest !== from.dest && to.dest !== "club" && to.dest !== "draft") editMove(s, id, to.dest);
      }
      n++;
    }
    if (e) applied[id] = { at: e.at, core: core(e), base: e.base }; else delete applied[id];
  }
  // team names: only ones the save hasn't renamed itself
  const was = (s.dbTeams ??= {}) as CustomDb["teams"];
  for (const t of s.teams) {
    const want = db.teams[t.id], had = was[t.id];
    if (JSON.stringify(want) === JSON.stringify(had)) continue;
    const orig = had ?? { name: t.name, abbrev: t.abbrev };
    if (t.name === orig.name && t.abbrev === orig.abbrev && want) { t.name = want.name; t.abbrev = want.abbrev; n++; }
    if (want) was[t.id] = want; else delete was[t.id];
  }
  if (n) afterEdit(s);
  return n;
}

/** A new real-NHL league with the user's database and default settings. */
export function buildReal(real: RealData, teamId: string, settings: LeagueSettings, db: CustomDb, seed?: number): Season {
  const s = newRealSeason(real.league, real.history, teamId, settings, seed, real.leagues);
  applyDb(s, db);
  return s;
}
