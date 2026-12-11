// Random fictional league generator — placeholder data until we have a real
// database/editor. Teams get a hidden quality level so the league has spread.

import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import type { Lineup, Player, Position, SkaterRatings, Team } from "./types.js";

const FIRST = ["Connor","Jack","Liam","Noah","Lucas","Ethan","Mason","Logan","Owen","Carter","Nathan","Tyler","Ryan","Dylan","Cole","Brady","Evan","Mikko","Elias","Viktor","Anton","Oskar","Matvei","Nikita","Filip","Jonas","Lukas","Marco","Alex","Sam","Brandon","Jake","Kyle","Zach","Mitch","Adam","Gabriel","Mathieu","Felix","Hugo"];
const LAST = ["Mitchell","Bouchard","Larsson","Novak","Petrov","Kowalski","Lindqvist","Tremblay","Gagnon","Roy","MacDonald","Campbell","Fraser","Sorensen","Virtanen","Korhonen","Hughes","Barrett","Duchene","Lemieux","Marchand","Stastny","Andersson","Karlsson","Holm","Volkov","Sokolov","Wilson","Thompson","Reid","Murray","Graham","Hall","Stewart","Hartley","Benn","Kane","Ryder","Pelletier","Dubois","Fortin","Lindgren","Nieminen","Kask","Hrabe"];
const CITIES: [string, string, string][] = [
  ["Halifax","Highlanders","HAL"],["Quebec City","Voyageurs","QUE"],["Hamilton","Forge","HAM"],["London","Knights","LDN"],
  ["Saskatoon","Blades","SAS"],["Victoria","Orcas","VIC"],["Portland","Pioneers","POR"],["Milwaukee","Admirals","MIL"],
  ["Kansas City","Scouts","KCS"],["Hartford","Whalers","HFD"],["Cleveland","Barons","CLE"],["Houston","Aeros","HOU"],
  ["Atlanta","Flames","ATL"],["Oklahoma City","Blazers","OKC"],["Salt Lake","Grizzlies","SLC"],["Cincinnati","Cyclones","CIN"],
];

const clampR = (x: number) => Math.round(Math.max(20, Math.min(99, x)));

function skater(rng: Rng, pos: Position, level: number): SkaterRatings {
  const v = () => rng.normal(0, 7);
  const isD = pos === "D";
  return {
    shooting: clampR(level + (isD ? -8 : 2) + v()),
    passing: clampR(level + v()),
    skating: clampR(level + v()),
    defense: clampR(level + (isD ? 8 : -4) + v()),
    physical: clampR(level + (isD ? 4 : -2) + v()),
    discipline: clampR(55 + rng.normal(0, 12)),
    endurance: clampR(level + rng.normal(0, 9)),
  };
}

let nextId = 1;
function makePlayer(rng: Rng, pos: Position, level: number): Player {
  const p: Player = {
    id: `p${nextId++}`,
    name: `${rng.pick(FIRST)} ${rng.pick(LAST)}`,
    position: pos,
    age: rng.int(19, 36),
  };
  if (pos === "G") {
    p.goalie = {
      goaltending: clampR(level + rng.normal(0, 6)),
      rebound: clampR(level + rng.normal(0, 8)),
      endurance: clampR(60 + rng.normal(0, 10)),
    };
  } else {
    p.skater = skater(rng, pos, level);
  }
  return p;
}

/** Builds a sensible default lineup: best players on top lines/pairs/units. */
export function autoLineup(players: Player[]): Lineup {
  const by = (pos: Position) => players.filter((p) => p.position === pos).sort((a, b) => overall(b) - overall(a));
  const C = by("C"), LW = by("LW"), RW = by("RW"), D = by("D"), G = by("G");
  const forwardLines: [string, string, string][] = [0, 1, 2, 3].map((i) => [LW[i]!.id, C[i]!.id, RW[i]!.id]);
  const defencePairs: [string, string][] = [0, 1, 2].map((i) => [D[i * 2]!.id, D[i * 2 + 1]!.id]);

  const dressedF = forwardLines.flat().map((id) => players.find((p) => p.id === id)!);
  const dressedD = defencePairs.flat().map((id) => players.find((p) => p.id === id)!);
  const offSort = (a: Player, b: Player) =>
    (b.skater!.shooting + b.skater!.passing) - (a.skater!.shooting + a.skater!.passing);
  const defSort = (a: Player, b: Player) =>
    (b.skater!.defense + b.skater!.skating) - (a.skater!.defense + a.skater!.skating);

  const ppUnit = [...[...dressedF].sort(offSort).slice(0, 4), [...dressedD].sort(offSort)[0]!].map((p) => p.id);
  const pkUnit = [...[...dressedF].sort(defSort).slice(0, 2), ...[...dressedD].sort(defSort).slice(0, 2)].map((p) => p.id);

  return { forwardLines, defencePairs, startingGoalie: G[0]!.id, backupGoalie: G[1]!.id, ppUnit, pkUnit };
}

export function generateTeam(rng: Rng, city: string, nick: string, abbrev: string, quality: number): Team {
  const players: Player[] = [];
  // depth-chart talent levels: top line > 4th line, etc.
  const fLevels = [62, 55, 48, 42, 38];
  const dLevels = [60, 58, 51, 48, 44, 42, 38];
  for (const pos of ["C", "LW", "RW"] as const) {
    for (const lvl of fLevels) players.push(makePlayer(rng, pos, lvl + quality + rng.normal(0, 4)));
  }
  for (const lvl of dLevels) players.push(makePlayer(rng, "D", lvl + quality + rng.normal(0, 4)));
  players.push(makePlayer(rng, "G", 55 + quality * 0.5 + rng.normal(0, 8)));
  players.push(makePlayer(rng, "G", 44 + rng.normal(0, 6)));

  return { id: abbrev.toLowerCase(), name: `${city} ${nick}`, abbrev, players, lineup: autoLineup(players) };
}

export function generateLeague(seed = 1, teamCount = 16): Team[] {
  const rng = new Rng(seed);
  return CITIES.slice(0, teamCount).map(([city, nick, ab]) =>
    generateTeam(rng, city, nick, ab, rng.normal(0, 3)));
}
