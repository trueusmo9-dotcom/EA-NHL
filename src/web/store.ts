// Saves the league in the browser's IndexedDB, which can hold hundreds of MB.
//
// Layout:
//   "league"  one record: the Season minus its results and history
//   "games"   one record per finished game, keyed "<leagueId>:<gameId>" (game ids start with the season year)
//   "history" one record per archived season, keyed "<leagueId>:<year>"
// After each sim only new games are written. Box scores older than five seasons are
// deleted at the start of each off-season, except games that hold an all-time record.
// Storage can be missing (private windows, blocked storage): every call is guarded
// and the game keeps running in memory.

import { newSeason, recordGameIds, useCapTable, type LeagueSettings, type Season, type SeasonArchive, type StoredGame } from "../engine/index.js";

const DB_NAME = "eanhl";
const DB_VERSION = 2;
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

const leagueId = (s: Season) => `${s.seed}`;
const yearOf = (gameId: string) => Number(gameId.split("-")[0]);

export async function loadSeason(): Promise<Season | null> {
  try { await navigator.storage?.persist?.(); } catch { /* not supported */ }
  try {
    const d = await db();
    const tx = d.transaction(["league", "games", "history"], "readonly");
    const meta = await result(tx.objectStore("league").get("current")) as Season | undefined;
    if (!meta || meta.version !== 5) return null;
    useCapTable(meta.caps);
    // leagues saved before the 84-game calendar keep their 82-game season until it ends
    if (meta.games84 === undefined) meta.games84 = meta.schedule.length >= 32 * 84 / 2;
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
    const tx = d.transaction(["league", "games"], "readwrite");
    const { results, history: _h, ...rest } = s;
    tx.objectStore("league").put({ ...rest, results: {}, history: [] }, "current");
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

/** Replaces whatever league is saved with a brand-new one. */
export async function startLeague(s: Season): Promise<boolean> {
  try {
    const d = await db();
    const tx = d.transaction(["league", "games", "history"], "readwrite");
    tx.objectStore("games").clear();
    tx.objectStore("history").clear();
    tx.objectStore("league").delete("current");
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
