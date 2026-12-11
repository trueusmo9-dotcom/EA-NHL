// Save/load the season in the browser. Storage can be missing or full,
// so every call is guarded and the game keeps working without it.

import { newSeason, type Season } from "../engine/index.js";

const KEY = "eanhl.season.v1";

export function loadSeason(): Season | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Season;
    return s.version === 1 ? s : null;
  } catch {
    return null;
  }
}

export function saveSeason(s: Season): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

export function freshSeason(userTeamId?: string, seed = Math.floor(Math.random() * 1e9)): Season {
  return newSeason(seed, userTeamId);
}
