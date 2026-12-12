// All-time single-game record lists (top 10 per category). The box score of every
// game on a list is kept forever, even after old box scores are compressed away.

import type { StoredGame } from "./season.js";

export interface GameRecord {
  value: number;
  gameId: string;
  year: number;
  day: number;
  playoff?: boolean;
  /** Player or team the record belongs to (name snapshot at the time). */
  label: string;
  playerId?: string;
  teamId: string;
  oppId: string;
}

export const GAME_RECORDS: { key: string; title: string; unit: string }[] = [
  { key: "goals", title: "Most goals by a player", unit: "goals" },
  { key: "assists", title: "Most assists by a player", unit: "assists" },
  { key: "points", title: "Most points by a player", unit: "points" },
  { key: "shots", title: "Most shots on goal by a player", unit: "shots" },
  { key: "hits", title: "Most hits by a player", unit: "hits" },
  { key: "saves", title: "Most saves by a goalie", unit: "saves" },
  { key: "teamGoals", title: "Most goals by a team", unit: "goals" },
  { key: "totalGoals", title: "Most goals by both teams", unit: "goals" },
  { key: "teamShots", title: "Most shots by a team", unit: "shots" },
  { key: "margin", title: "Largest margin of victory", unit: "goals" },
  { key: "periods", title: "Longest game", unit: "periods" },
];

const SIZE = 10;

interface Ctx {
  year: number;
  gameRecords: Record<string, GameRecord[]>;
  teams: { id: string; abbrev: string; players: { id: string; name: string }[]; reserves?: { id: string; name: string }[] }[];
}

/** Adds this game's performances to the record lists. Returns news lines for new all-time #1s. */
export function updateGameRecords(season: Ctx, g: StoredGame): string[] {
  const news: string[] = [];
  const name = (teamId: string, id: string) => {
    const t = season.teams.find((x) => x.id === teamId)!;
    return [...t.players, ...(t.reserves ?? [])].find((p) => p.id === id)?.name ?? id;
  };
  const abbrev = (id: string) => season.teams.find((t) => t.id === id)?.abbrev ?? id;
  const add = (key: string, value: number, rec: Omit<GameRecord, "value" | "gameId" | "year" | "day" | "playoff">) => {
    if (value <= 0) return;
    const list = (season.gameRecords[key] ??= []);
    if (list.length >= SIZE && value <= list[list.length - 1]!.value) return;
    const prevTop = list[0]?.value ?? 0;
    const entry: GameRecord = { value, gameId: g.id, year: season.year, day: g.day, playoff: g.playoff, ...rec };
    let i = list.findIndex((r) => value > r.value);
    if (i < 0) i = list.length;
    list.splice(i, 0, entry);
    if (list.length > SIZE) list.length = SIZE;
    if (i === 0 && list.length >= SIZE && value > prevTop) {
      const t = GAME_RECORDS.find((r) => r.key === key)!;
      news.push(`New league record: ${rec.label} — ${value} ${t.unit} in one game (${t.title.toLowerCase()})`);
    }
  };

  for (const [b, o] of [[g.home, g.away], [g.away, g.home]] as const) {
    for (const s of Object.values(b.skaters)) {
      const base = { label: `${name(b.teamId, s.playerId)} (${abbrev(b.teamId)})`, playerId: s.playerId, teamId: b.teamId, oppId: o.teamId };
      add("goals", s.goals, base);
      add("assists", s.assists, base);
      add("points", s.goals + s.assists, base);
      add("shots", s.shots, base);
      add("hits", s.hits ?? 0, base);
    }
    for (const x of Object.values(b.goalies)) {
      if (x.toi > 0) add("saves", x.saves, { label: `${name(b.teamId, x.playerId)} (${abbrev(b.teamId)})`, playerId: x.playerId, teamId: b.teamId, oppId: o.teamId });
    }
    add("teamGoals", b.goals, { label: abbrev(b.teamId), teamId: b.teamId, oppId: o.teamId });
    add("teamShots", b.shots, { label: abbrev(b.teamId), teamId: b.teamId, oppId: o.teamId });
  }
  const w = g.winner === g.home.teamId ? g.home : g.away, l = w === g.home ? g.away : g.home;
  add("totalGoals", g.home.goals + g.away.goals, { label: `${abbrev(g.away.teamId)} @ ${abbrev(g.home.teamId)}`, teamId: g.home.teamId, oppId: g.away.teamId });
  add("margin", w.goals - l.goals, { label: `${abbrev(w.teamId)} over ${abbrev(l.teamId)}`, teamId: w.teamId, oppId: l.teamId });
  const periods = Math.max(3, ...g.events.map((e) => (e.type === "shootout" ? 4 : e.period)));
  if (periods > 3) add("periods", periods, { label: `${abbrev(g.away.teamId)} @ ${abbrev(g.home.teamId)}`, teamId: g.home.teamId, oppId: g.away.teamId });
  return news;
}

/** Game ids whose box scores must never be deleted. */
export function recordGameIds(gameRecords: Record<string, GameRecord[]>): Set<string> {
  return new Set(Object.values(gameRecords).flat().map((r) => r.gameId));
}
