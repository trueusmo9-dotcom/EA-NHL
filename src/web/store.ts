// Saves the league in the browser's IndexedDB, which can hold hundreds of MB.
//
// Layout (one database, any number of saves, each with its own id):
//   "saves"   one summary per save (name, team, season, when last played), for the main menu
//   "league"  one record per save, keyed by save id: the Season minus its results and history
//   "games"   one record per finished game, keyed "<leagueId>:<gameId>" (game ids start with the season year)
//   "history" one record per archived season, keyed "<leagueId>:<year>"
//   "custom"  the user's own database: player edits and default settings for new leagues
// After each sim only new games are written. Box scores older than five seasons are
// deleted at the start of each off-season, except games that hold an all-time record.
// Storage can be missing (private windows, blocked storage): every call is guarded
// and the game keeps running in memory.

import { dayDate, newSeason, recordGameIds, useCapTable, type LeagueSettings, type Season, type SeasonArchive, type StoredGame } from "../engine/index.js";

const DB_NAME = "eanhl";
const DB_VERSION = 3;
export const KEEP_BOX_SCORE_SEASONS = 5;
const saved = new Set<string>(); // game ids already written for the current league

try { localStorage.removeItem("eanhl.season.v1"); localStorage.removeItem("eanhl.season.v2"); } catch { /* unavailable */ }

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("league")) d.createObjectStore("league");
      if (!d.objectStoreNames.contains("games")) d.createObjectStore("games", { keyPath: "key" }).createIndex("league", "league");
      if (!d.objectStoreNames.contains("history")) d.createObjectStore("history", { keyPath: "key" }).createIndex("league", "league");
      if (!d.objectStoreNames.contains("saves")) d.createObjectStore("saves", { keyPath: "id" });
      if (!d.objectStoreNames.contains("custom")) d.createObjectStore("custom");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => {
  tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
});
const result = <T,>(req: IDBRequest<T>) => new Promise<T>((res, rej) => {
  req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
});

const leagueId = (s: Season) => s.saveId ?? `${s.seed}`;

export interface SaveInfo {
  id: string; name: string; teamId: string; teamName: string; year: number; status: string;
  real: boolean; created: number; updated: number;
}
const names = new Map<string, { name: string; created: number }>();

function statusOf(s: Season) {
  if (s.phase === "regular") return `Regular season · ${dayDate(s, s.currentDay)}`;
  return ({ playoffs: "Playoffs", done: "Season over", draft: "Draft", resign: "Re-signing", freeagency: "Free agency", camp: "Training camp" } as Record<string, string>)[s.phase] ?? s.phase;
}
function infoOf(s: Season): SaveInfo {
  const id = leagueId(s);
  const n = names.get(id) ?? { name: s.teams.find((t) => t.id === s.userTeamId)?.name ?? "League", created: Date.now() };
  names.set(id, n);
  return { id, name: n.name, teamId: s.userTeamId, teamName: s.teams.find((t) => t.id === s.userTeamId)?.name ?? "", year: s.year,
    status: statusOf(s), real: !!s.real, created: n.created, updated: Date.now() };
}

/** Every save, newest first. Moves a league from the single-save version into the list. */
export async function listSaves(): Promise<SaveInfo[]> {
  try { await navigator.storage?.persist?.(); } catch { /* not supported */ }
  try {
    const d = await db();
    const old = await result(d.transaction("league").objectStore("league").get("current")) as Season | undefined;
    if (old && old.version === 5) {
      const tx = d.transaction(["league", "saves"], "readwrite");
      const info = infoOf(old);
      tx.objectStore("league").put(old, info.id);
      tx.objectStore("league").delete("current");
      tx.objectStore("saves").put(info);
      await done(tx);
    }
    const all = await result(d.transaction("saves").objectStore("saves").getAll()) as SaveInfo[];
    for (const x of all) names.set(x.id, { name: x.name, created: x.created });
    return all.sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

export async function renameSave(id: string, name: string) {
  const d = await db();
  const tx = d.transaction("saves", "readwrite");
  const info = await result(tx.objectStore("saves").get(id)) as SaveInfo | undefined;
  if (info) { info.name = name; tx.objectStore("saves").put(info); names.set(id, { name, created: info.created }); }
  await done(tx);
}

/** Deletes a save with all its box scores and history. */
export async function deleteSave(id: string) {
  const d = await db();
  const tx = d.transaction(["league", "games", "history", "saves"], "readwrite");
  tx.objectStore("league").delete(id);
  tx.objectStore("saves").delete(id);
  for (const name of ["games", "history"] as const) {
    const st = tx.objectStore(name);
    const keys = await result(st.index("league").getAllKeys(id));
    for (const k of keys) st.delete(k);
  }
  await done(tx);
  names.delete(id);
}

/** The user's own database (player edits, default settings). */
export async function getCustom<T>(key: string): Promise<T | undefined> {
  try { return await result((await db()).transaction("custom").objectStore("custom").get(key)) as T | undefined; } catch { return undefined; }
}
export async function setCustom(key: string, value: unknown): Promise<boolean> {
  try {
    const tx = (await db()).transaction("custom", "readwrite");
    if (value === undefined) tx.objectStore("custom").delete(key); else tx.objectStore("custom").put(value, key);
    await done(tx);
    return true;
  } catch { return false; }
}
const yearOf = (gameId: string) => Number(gameId.split("-")[0]);

export async function loadSave(id: string): Promise<Season | null> {
  try {
    const d = await db();
    const tx = d.transaction(["league", "games", "history"], "readonly");
    const meta = await result(tx.objectStore("league").get(id)) as Season | undefined;
    if (!meta || meta.version !== 5) return null;
    useCapTable(meta.caps);
    // leagues saved before the 84-game calendar keep their 82-game season until it ends
    if (meta.games84 === undefined) meta.games84 = meta.schedule.length >= 32 * 84 / 2;
    if (!meta.saveId && `${meta.seed}` !== id) meta.saveId = id;
    const lid = leagueId(meta);
    const keys = await result(tx.objectStore("games").index("league").getAllKeys(lid)) as string[];
    const prefix = `${lid}:${meta.year}-`;
    const mine = keys.filter((k) => k.startsWith(prefix));
    const store = tx.objectStore("games");
    const rows = await Promise.all(mine.map((k) => result(store.get(k)) as Promise<{ game: StoredGame }>));
    const hist = await result(tx.objectStore("history").index("league").getAll(lid)) as { archive: SeasonArchive }[];
    meta.results = {};
    saved.clear();
    for (const k of keys) saved.add(k.slice(lid.length + 1));
    for (const r of rows) meta.results[r.game.id] = r.game;
    meta.history = hist.map((h) => h.archive).sort((a, b) => a.year - b.year);
    return meta;
  } catch {
    return null;
  }
}

/** Writes the league record and any games not saved yet. */
export async function saveSeason(s: Season): Promise<boolean> {
  try {
    const d = await db();
    const tx = d.transaction(["league", "games", "saves"], "readwrite");
    const { results, history: _h, ...rest } = s;
    tx.objectStore("league").put({ ...rest, results: {}, history: [] }, leagueId(s));
    tx.objectStore("saves").put(infoOf(s));
    const games = tx.objectStore("games");
    const fresh = Object.values(results).filter((g) => !saved.has(g.id));
    for (const g of fresh) games.put({ key: `${leagueId(s)}:${g.id}`, league: leagueId(s), game: g });
    await done(tx);
    for (const g of fresh) saved.add(g.id);
    return true;
  } catch {
    return false;
  }
}

/** Saves an archived season (called once, when the off-season starts). */
export async function saveArchive(s: Season, a: SeasonArchive): Promise<boolean> {
  try {
    const d = await db();
    const tx = d.transaction("history", "readwrite");
    tx.objectStore("history").put({ key: `${leagueId(s)}:${a.year}`, league: leagueId(s), archive: a });
    await done(tx);
    return true;
  } catch {
    return false;
  }
}

/** Deletes box scores more than five seasons old, keeping every record-setting game. */
export async function compressOldGames(s: Season): Promise<number> {
  try {
    const keep = recordGameIds(s.gameRecords);
    const cutoff = s.year - KEEP_BOX_SCORE_SEASONS;
    const d = await db();
    const tx = d.transaction("games", "readwrite");
    const store = tx.objectStore("games");
    const lid = leagueId(s);
    const keys = await result(store.index("league").getAllKeys(lid)) as string[];
    let n = 0;
    for (const k of keys) {
      const id = k.slice(lid.length + 1);
      if (yearOf(id) <= cutoff && !keep.has(id)) { store.delete(k); saved.delete(id); n++; }
    }
    await done(tx);
    return n;
  } catch {
    return 0;
  }
}

/** Loads one game's box score (for past seasons, which aren't kept in memory). */
export async function loadGame(s: Season, id: string): Promise<StoredGame | null> {
  if (s.results[id]) return s.results[id]!;
  try {
    const d = await db();
    const row = await result(d.transaction("games").objectStore("games").get(`${leagueId(s)}:${id}`)) as { game: StoredGame } | undefined;
    return row?.game ?? null;
  } catch {
    return null;
  }
}

/** Saves a brand-new league in its own slot (other saves are untouched). */
export async function createSave(s: Season, name: string): Promise<boolean> {
  s.saveId ??= `s${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  names.set(s.saveId, { name: name.trim() || "League", created: Date.now() });
  try {
    const d = await db();
    const tx = d.transaction(["history"], "readwrite");
    // imported history (real NHL seasons) is saved with the new league
    const hist = tx.objectStore("history");
    for (const a of s.history) hist.put({ key: `${leagueId(s)}:${a.year}`, league: leagueId(s), archive: a });
    await done(tx);
    saved.clear();
  } catch {
    return false;
  }
  return saveSeason(s);
}

export async function storageUsed(): Promise<number | null> {
  try { return (await navigator.storage?.estimate?.())?.usage ?? null; } catch { return null; }
}

export function freshSeason(userTeamId?: string, seed = Math.floor(Math.random() * 1e9), settings?: LeagueSettings): Season {
  return newSeason(seed, userTeamId, undefined, settings);
}
