// Loads the real-NHL data files (made by scripts/build_real_league.py and build_history.py).
// They ship gzipped next to index.html; hosts that already unzip them are handled too.

import type { RealHistoryData, RealLeagueData } from "../engine/index.js";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load ${url} (${res.status})`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text()) as T;
  }
  return JSON.parse(new TextDecoder().decode(buf)) as T;
}

let cache: Promise<{ league: RealLeagueData; history: RealHistoryData }> | null = null;

/** The current NHL (teams, players, contracts) and every past season. */
export function loadRealData() {
  cache ??= Promise.all([
    getJson<RealLeagueData>("./data/league.json.gz"),
    getJson<RealHistoryData>("./data/history.json.gz"),
  ]).then(([league, history]) => ({ league, history }));
  cache.catch(() => { cache = null; });
  return cache;
}
