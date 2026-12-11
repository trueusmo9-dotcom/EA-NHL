// Saves the league in the browser's IndexedDB, which holds hundreds of MB
// (localStorage caps out around 5 MB, about one season of box scores).
//
// Layout:
//   "league" store: one record, the Season without its results (rosters, schedule, playoffs...)
//   "games"  store: one record per finished game, keyed "<leagueId>:<gameId>"
// Only games not yet written are saved after each sim, so saving stays fast
// no matter how many seasons pile up.
// Storage can be missing (private windows, blocked storage): every call is
// guarded and the game keeps running in memory.

import { newSeason, type Season, type StoredGame } from "../engine/index.js";

const DB_NAME = "eanhl";
const DB_VERSION = 1;
const saved = new Set<string>(); // game ids already in the DB for the current league

// old localStorage saves from earlier versions are not compatible: clear them
try { localStorage.removeItem("eanhl.season.v1"); localStorage.removeItem("eanhl.season.v2"); } catch { /* unavailable */ }

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("league")) d.createObjectStore("league");
      if (!d.objectStoreNames.contains("games")) {
        const g = d.createObjectStore("games", { keyPath: "key" });
        g.createIndex("league", "league");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error);
});
const result = <T,>(req: IDBRequest<T>) => new Promise<T>((res, rej) => {
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
});

const leagueId = (s: Season) => `${s.seed}`;

export async function loadSeason(): Promise<Season | null> {
  // ask the browser to keep this site's data even when the disk gets full
  try { await navigator.storage?.persist?.(); } catch { /* not supported */ }
  try {
    const d = await db();
    const tx = d.transaction(["league", "games"], "readonly");
    const meta = await result(tx.objectStore("league").get("current")) as Season | undefined;
    if (!meta || meta.version !== 3) return null;
    const rows = await result(tx.objectStore("games").index("league").getAll(leagueId(meta))) as { game: StoredGame }[];
    meta.results = {};
    saved.clear();
    for (const r of rows) { meta.results[r.game.id] = r.game; saved.add(r.game.id); }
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
    const { results, ...rest } = s;
    tx.objectStore("league").put({ ...rest, results: {} }, "current");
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

/** Replaces whatever league is saved with a brand-new one. */
export async function startLeague(s: Season): Promise<boolean> {
  try {
    const d = await db();
    const tx = d.transaction(["league", "games"], "readwrite");
    tx.objectStore("games").clear();
    tx.objectStore("league").delete("current");
    await done(tx);
    saved.clear();
  } catch {
    return false;
  }
  return saveSeason(s);
}

/** Approximate bytes used by this site's storage, when the browser can tell. */
export async function storageUsed(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    return est?.usage ?? null;
  } catch {
    return null;
  }
}

export function freshSeason(userTeamId?: string, seed = Math.floor(Math.random() * 1e9)): Season {
  return newSeason(seed, userTeamId);
}
