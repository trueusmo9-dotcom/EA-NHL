// Fictional league generator + automatic lineup builder.

import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import type { Lineup, Player, Position, SkaterRatings, Team } from "./types.js";

const FIRST = ["Connor","Jack","Liam","Noah","Lucas","Ethan","Mason","Logan","Owen","Carter","Nathan","Tyler","Ryan","Dylan","Cole","Brady","Evan","Mikko","Elias","Viktor","Anton","Oskar","Matvei","Nikita","Filip","Jonas","Lukas","Marco","Alex","Sam","Brandon","Jake","Kyle","Zach","Mitch","Adam","Gabriel","Mathieu","Felix","Hugo","Jesper","Rasmus","Kasper","Ilya","Artem","Dmitri","Jakub","Tomas","Patrik","Leon","Moritz","Nico","Samuel","Isaac","Wyatt","Hunter","Quinn","Shane","Travis","Derek"];
const LAST = ["Mitchell","Bouchard","Larsson","Novak","Petrov","Kowalski","Lindqvist","Tremblay","Gagnon","Roy","MacDonald","Campbell","Fraser","Sorensen","Virtanen","Korhonen","Hughes","Barrett","Duchene","Lemieux","Marchand","Stastny","Andersson","Karlsson","Holm","Volkov","Sokolov","Wilson","Thompson","Reid","Murray","Graham","Hall","Stewart","Hartley","Benn","Kane","Ryder","Pelletier","Dubois","Fortin","Lindgren","Nieminen","Kask","Hrabe","Ekholm","Bergstrom","Laine","Rantanen","Morozov","Zaitsev","Dvorak","Hronek","Svoboda","Kessler","Dahl","Strand","Moreau","Girard","Lavoie","Cote","Paquette","Boyd","Sutter","Doan","Keller","Larkin","Tkachuk","Ward","Brennan","Fitzgerald","O'Connell","Byrne","Callahan","Dorsey","Whitfield","Ashby"];

/** [city, nickname, abbrev, conference, division] */
export const LEAGUE_TEAMS: [string, string, string, string, string][] = [
  ["Halifax", "Highlanders", "HAL", "East", "Maritime"],
  ["Quebec City", "Voyageurs", "QUE", "East", "Maritime"],
  ["Hartford", "Whalers", "HFD", "East", "Maritime"],
  ["Providence", "Mariners", "PRV", "East", "Maritime"],
  ["Baltimore", "Clippers", "BAL", "East", "Maritime"],
  ["Moncton", "Tides", "MCT", "East", "Maritime"],
  ["St. John's", "Fog Devils", "SJF", "East", "Maritime"],
  ["Norfolk", "Admirals", "NOR", "East", "Maritime"],
  ["Hamilton", "Forge", "HAM", "East", "Lakes"],
  ["London", "Knights", "LDN", "East", "Lakes"],
  ["Cleveland", "Barons", "CLE", "East", "Lakes"],
  ["Cincinnati", "Cyclones", "CIN", "East", "Lakes"],
  ["Milwaukee", "Iron", "MIL", "East", "Lakes"],
  ["Indianapolis", "Racers", "IND", "East", "Lakes"],
  ["Rochester", "Americans", "ROC", "East", "Lakes"],
  ["Grand Rapids", "Griffins", "GRR", "East", "Lakes"],
  ["Saskatoon", "Blades", "SAS", "West", "Prairie"],
  ["Kansas City", "Scouts", "KCS", "West", "Prairie"],
  ["Oklahoma City", "Blazers", "OKC", "West", "Prairie"],
  ["Houston", "Aeros", "HOU", "West", "Prairie"],
  ["Omaha", "Lancers", "OMA", "West", "Prairie"],
  ["Regina", "Pats", "REG", "West", "Prairie"],
  ["Des Moines", "Buccaneers", "DSM", "West", "Prairie"],
  ["San Antonio", "Rampage", "SAT", "West", "Prairie"],
  ["Victoria", "Orcas", "VIC", "West", "Pacific"],
  ["Portland", "Pioneers", "POR", "West", "Pacific"],
  ["Salt Lake", "Grizzlies", "SLC", "West", "Pacific"],
  ["Sacramento", "Gold", "SAC", "West", "Pacific"],
  ["Spokane", "Chiefs", "SPO", "West", "Pacific"],
  ["Albuquerque", "Roadrunners", "ABQ", "West", "Pacific"],
  ["Kelowna", "Rockets", "KEL", "West", "Pacific"],
  ["Boise", "Steelheads", "BOI", "West", "Pacific"],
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
    faceoffs: clampR(pos === "C" ? level + 4 + rng.normal(0, 9) : isD ? 25 + rng.normal(0, 5) : level - 12 + rng.normal(0, 8)),
    physical: clampR(level + (isD ? 4 : -2) + v()),
    discipline: clampR(55 + rng.normal(0, 12)),
    endurance: clampR(level + rng.normal(0, 9)),
  };
}

/** Creates a player. `idPrefix` keeps ids unique across leagues and call-ups. */
export function makePlayer(rng: Rng, pos: Position, level: number, id: string): Player {
  const p: Player = {
    id,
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

const PREF: Record<"C" | "LW" | "RW" | "D", Position[]> = {
  C: ["C", "LW", "RW"], LW: ["LW", "RW", "C"], RW: ["RW", "LW", "C"], D: ["D"],
};

/**
 * Builds a lineup from the healthy players: best players on the top lines/pairs/units.
 * Players out of position fill gaps when a team is short at a position.
 * Needs at least 18 healthy skaters and 2 healthy goalies.
 */
export function autoLineup(players: Player[], unavailable: ReadonlySet<string> = new Set()): Lineup {
  const healthy = players.filter((p) => !unavailable.has(p.id)).sort((a, b) => overall(b) - overall(a));
  const used = new Set<string>();
  const take = (positions: Position[]) => {
    const p = healthy.find((x) => !used.has(x.id) && positions.includes(x.position));
    if (p) used.add(p.id);
    return p?.id;
  };

  // fill slots in order of importance, strict positions first
  const fw: (string | undefined)[][] = [[], [], [], []];
  const dp: (string | undefined)[][] = [[], [], []];
  for (let i = 0; i < 4; i++) {
    fw[i]![1] = take(PREF.C); fw[i]![0] = take(PREF.LW); fw[i]![2] = take(PREF.RW);
    if (i < 3) { dp[i]![0] = take(PREF.D); dp[i]![1] = take(PREF.D); }
  }
  // any empty slot (team short at a position group) takes the best skater left
  const anySkater: Position[] = ["C", "LW", "RW", "D"];
  for (const row of [...fw, ...dp]) for (let j = 0; j < row.length; j++) if (!row[j]) row[j] = take(anySkater);

  const goalies = healthy.filter((p) => p.goalie);
  const flat = [...fw.flat(), ...dp.flat()];
  if (flat.some((x) => !x) || goalies.length < 2) throw new Error("Not enough healthy players to dress a lineup");

  const forwardLines = fw as [string, string, string][];
  const defencePairs = dp as [string, string][];
  const byId = new Map(players.map((p) => [p.id, p]));
  const dressedF = forwardLines.flat().map((id) => byId.get(id)!);
  const dressedD = defencePairs.flat().map((id) => byId.get(id)!);
  const off = (p: Player) => p.skater!.shooting + p.skater!.passing;
  const def = (p: Player) => p.skater!.defense + p.skater!.skating;
  const ppUnit = [...[...dressedF].sort((a, b) => off(b) - off(a)).slice(0, 4), [...dressedD].sort((a, b) => off(b) - off(a))[0]!].map((p) => p.id);
  const pkUnit = [...[...dressedF].sort((a, b) => def(b) - def(a)).slice(0, 2), ...[...dressedD].sort((a, b) => def(b) - def(a)).slice(0, 2)].map((p) => p.id);

  return { forwardLines, defencePairs, startingGoalie: goalies[0]!.id, backupGoalie: goalies[1]!.id, ppUnit, pkUnit };
}

export function generateTeam(
  rng: Rng, [city, nick, abbrev, conference, division]: [string, string, string, string, string], quality: number,
): Team {
  const players: Player[] = [];
  let n = 1;
  const id = () => `${abbrev.toLowerCase()}-${n++}`;
  const fLevels = [62, 55, 48, 42, 38];
  const dLevels = [60, 58, 51, 48, 44, 42, 38];
  for (const pos of ["C", "LW", "RW"] as const) {
    for (const lvl of fLevels) players.push(makePlayer(rng, pos, lvl + quality + rng.normal(0, 4), id()));
  }
  for (const lvl of dLevels) players.push(makePlayer(rng, "D", lvl + quality + rng.normal(0, 4), id()));
  players.push(makePlayer(rng, "G", 55 + quality * 0.5 + rng.normal(0, 8), id()));
  players.push(makePlayer(rng, "G", 44 + rng.normal(0, 6), id()));
  players.push(makePlayer(rng, "G", 38 + rng.normal(0, 5), id())); // 3rd goalie / reserve

  return {
    id: abbrev.toLowerCase(), name: `${city} ${nick}`, abbrev, conference, division,
    players, lineup: autoLineup(players),
  };
}

export function generateLeague(seed = 1): Team[] {
  const rng = new Rng(seed);
  return LEAGUE_TEAMS.map((info) => generateTeam(rng, info, rng.normal(0, 3)));
}
