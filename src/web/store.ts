// Save/load the season in the browser. Storage can be missing or full,
// so every call is guarded and the game keeps working without it.
// Box scores are packed into arrays on save: a full season with playoffs is
// ~1,400 games, and plain JSON objects would overflow the ~5 MB storage limit.

import { newSeason, type Season, type StoredGame, type TeamBox } from "../engine/index.js";

const KEY = "eanhl.season.v2";
try { localStorage.removeItem("eanhl.season.v1"); } catch { /* storage unavailable */ }

type PackedBox = [string, number, number, number, number, number, (string | number)[][], (string | number)[][]];

function packBox(b: TeamBox): PackedBox {
  return [b.teamId, b.goals, b.shots, b.ppGoals, b.ppOpportunities, b.pim,
    Object.values(b.skaters).map((s) => [s.playerId, s.goals, s.assists, s.shots, s.pim, s.plusMinus, s.toi, s.ppg]),
    Object.values(b.goalies).map((g) => [g.playerId, g.shotsAgainst, g.saves, g.goalsAgainst, g.toi])];
}

function unpackBox(p: PackedBox): TeamBox {
  const [teamId, goals, shots, ppGoals, ppOpportunities, pim, sk, gl] = p;
  const n = (x: string | number | undefined) => Number(x);
  return {
    teamId, goals, shots, ppGoals, ppOpportunities, pim,
    skaters: Object.fromEntries(sk.map((s) => [s[0], {
      playerId: String(s[0]), goals: n(s[1]), assists: n(s[2]), shots: n(s[3]), pim: n(s[4]), plusMinus: n(s[5]), toi: n(s[6]), ppg: n(s[7]),
    }])),
    goalies: Object.fromEntries(gl.map((g) => [g[0], {
      playerId: String(g[0]), shotsAgainst: n(g[1]), saves: n(g[2]), goalsAgainst: n(g[3]), toi: n(g[4]),
    }])),
  };
}

function packGame(g: StoredGame) {
  return {
    ...g,
    home: packBox(g.home), away: packBox(g.away),
    // text is only needed for shootout attempts; the UI rebuilds the rest
    events: g.events.filter((e) => e.type !== "period_end").map((e) => (e.type === "shootout" ? e : { ...e, text: "" })),
  };
}

export function loadSeason(): Season | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s.version !== 2) return null;
    for (const id of Object.keys(s.results)) {
      const g = s.results[id];
      s.results[id] = { ...g, home: unpackBox(g.home), away: unpackBox(g.away) };
    }
    return s as Season;
  } catch {
    return null;
  }
}

export function saveSeason(s: Season): boolean {
  try {
    const packed = { ...s, results: Object.fromEntries(Object.entries(s.results).map(([k, g]) => [k, packGame(g)])) };
    localStorage.setItem(KEY, JSON.stringify(packed));
    return true;
  } catch {
    return false;
  }
}

export function freshSeason(userTeamId?: string, seed = Math.floor(Math.random() * 1e9)): Season {
  return newSeason(seed, userTeamId);
}
