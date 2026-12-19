// Fictional league generator + automatic lineup builder.

import { lineChemistry, pairChemistry, secondaryPos } from "./styles.js";
import { resetRatingPot } from "./potentials.js";
import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import type { Lineup, Player, Position, SkaterRatings, Team } from "./types.js";
import { makeTeamStaff } from "./staff.js";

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
export function makePlayer(rng: Rng, pos: Position, level: number, id: string, age?: number): Player {
  const p: Player = {
    id,
    name: randomName(rng),
    position: pos,
    // NHL ages bunch up in the mid-20s (average about 27)
    age: age ?? Math.round(Math.max(19, Math.min(38, rng.normal(pos === "G" ? 28 : 27, 3.8)))),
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
  setPotential(p, rng);
  return p;
}

export const randomName = (rng: Rng) => `${rng.pick(FIRST)} ${rng.pick(LAST)}`;

/** Hidden ceiling: young players have room to grow, veterans are what they are. */
export function setPotential(p: Player, rng: Rng) {
  const ovr = overall(p);
  const room = p.age <= 19 ? rng.int(6, 16) : p.age <= 21 ? rng.int(3, 11) : p.age <= 23 ? rng.int(1, 7) : p.age <= 25 ? rng.int(0, 3) : 0;
  p.potential = Math.min(95, ovr + room);
  resetRatingPot(p);
}

const PREF: Record<"C" | "LW" | "RW" | "D", Position[]> = {
  C: ["C", "LW", "RW"], LW: ["LW", "RW", "C"], RW: ["RW", "LW", "C"], D: ["D"],
};

/**
 * Builds a lineup from the healthy players: best players on the top lines/pairs/units.
 * Players out of position fill gaps when a team is short at a position.
 * Needs at least 18 healthy skaters and 2 healthy goalies.
 */
// Lineups are rebuilt before every game for every auto-lines team (minor leagues too), so the
// result is cached by who's available and their overalls (unchanged on most days).
const lineupCache = new Map<string, Lineup>();

export function autoLineup(players: Player[], unavailable: ReadonlySet<string> = new Set()): Lineup {
  const key = players.filter((p) => !unavailable.has(p.id)).map((p) => `${p.id}:${overall(p)}:${p.position}${p.pos2 ?? ""}:${p.tend ? `${p.tend.shoot}.${p.tend.pass}.${p.tend.block}.${p.tend.defense}` : ""}`).join("|");
  const hit = lineupCache.get(key);
  if (hit) return JSON.parse(JSON.stringify(hit)) as Lineup;
  const lu = buildLineup(players, unavailable);
  if (lineupCache.size > 3000) lineupCache.clear();
  lineupCache.set(key, lu);
  return JSON.parse(JSON.stringify(lu)) as Lineup;
}

/** Rearrange the dressed players for chemistry, 75% ratings / 25% chemistry. Swaps keep
 *  everyone at his slot (centre for centre, wing for wing, D for D). */
function improveChemistry(fw: string[][], dp: string[][], byId: Map<string, Player>) {
  // ratings: the better players belong on the higher lines (steep priority); chemistry: weighted
  // by each unit's ice time, in rating points
  const FP = [1, 0.7, 0.45, 0.25], DP = [1, 0.65, 0.35];
  const FW = [0.31, 0.28, 0.23, 0.18], DW = [0.40, 0.33, 0.27], K = 1.5;
  const ps = (ids: string[]) => ids.map((id) => byId.get(id)!);
  const ovr = new Map([...fw.flat(), ...dp.flat()].map((id) => [id, overall(byId.get(id)!)]));
  const avgOvr = (ids: string[]) => ids.reduce((a, id) => a + ovr.get(id)!, 0) / ids.length;
  const fVal = (i: number) => 0.75 * FP[i]! * avgOvr(fw[i]!) + 0.25 * K * FW[i]! * lineChemistry(ps(fw[i]!)).bonus;
  const dVal = (i: number) => 0.75 * DP[i]! * avgOvr(dp[i]!) + 0.25 * K * DW[i]! * pairChemistry(ps(dp[i]!)).bonus;
  const tryUnits = (units: string[][], val: (i: number) => number, slots: number[][]) => {
    let improved = false;
    for (const group of slots) for (let a = 0; a < units.length; a++) for (let b = a + 1; b < units.length; b++) for (const ja of group) for (const jb of group) {
      const before = val(a) + val(b);
      [units[a]![ja], units[b]![jb]] = [units[b]![jb]!, units[a]![ja]!];
      if (val(a) + val(b) > before + 1e-9) improved = true;
      else [units[a]![ja], units[b]![jb]] = [units[b]![jb]!, units[a]![ja]!];
    }
    return improved;
  };
  for (let round = 0; round < 4; round++) {
    const f = tryUnits(fw, fVal, [[1], [0, 2]]);   // centres among centres, wings among wings (either side)
    const d = tryUnits(dp, dVal, [[0, 1]]);
    if (!f && !d) break;
  }
}

function buildLineup(players: Player[], unavailable: ReadonlySet<string>): Lineup {
  const healthy = players.filter((p) => !unavailable.has(p.id)).sort((a, b) => overall(b) - overall(a));
  const used = new Set<string>();
  const take = (positions: Position[]) => {
    const p = healthy.find((x) => !used.has(x.id) && positions.includes(x.position));
    if (p) used.add(p.id);
    return p?.id;
  };

  // pass 1: every slot gets the best player at its exact position, top lines first
  const fw: (string | undefined)[][] = [[], [], [], []];
  const dp: (string | undefined)[][] = [[], [], []];
  for (let i = 0; i < 4; i++) {
    fw[i]![1] = take(["C"]); fw[i]![0] = take(["LW"]); fw[i]![2] = take(["RW"]);
    if (i < 3) { dp[i]![0] = take(["D"]); dp[i]![1] = take(["D"]); }
  }
  // pass 1b: empty slots go first to players who list that spot as their secondary position
  const take2 = (slot: Position) => {
    const p = healthy.find((x) => !used.has(x.id) && secondaryPos(x) === slot);
    if (p) used.add(p.id);
    return p?.id;
  };
  for (let i = 0; i < 4; i++) { fw[i]![1] ??= take2("C"); fw[i]![0] ??= take2("LW"); fw[i]![2] ??= take2("RW"); }
  for (let i = 0; i < 3; i++) { dp[i]![0] ??= take2("D"); dp[i]![1] ??= take2("D"); }
  // pass 2: a team short at one forward position plays someone off his natural side
  for (let i = 0; i < 4; i++) {
    fw[i]![1] ??= take(PREF.C); fw[i]![0] ??= take(PREF.LW); fw[i]![2] ??= take(PREF.RW);
  }
  // any empty slot (team short at a position group) takes the best skater left
  const anySkater: Position[] = ["C", "LW", "RW", "D"];
  for (const row of [...fw, ...dp]) for (let j = 0; j < row.length; j++) if (!row[j]) row[j] = take(anySkater);

  const goalies = healthy.filter((p) => p.goalie);
  const flat = [...fw.flat(), ...dp.flat()];
  if (flat.some((x) => !x) || goalies.length < 2) throw new Error("Not enough healthy players to dress a lineup");

  const byId = new Map(players.map((p) => [p.id, p]));
  if ([...fw.flat(), ...dp.flat()].every((id) => byId.get(id!)?.skater)) improveChemistry(fw as string[][], dp as string[][], byId);
  const forwardLines = fw as [string, string, string][];
  const defencePairs = dp as [string, string][];
  const dressedF = forwardLines.flat().map((id) => byId.get(id)!);
  const dressedD = defencePairs.flat().map((id) => byId.get(id)!);
  const off = (p: Player) => p.skater!.shooting + p.skater!.passing;
  const def = (p: Player) => p.skater!.defense + p.skater!.skating;
  const fOff = [...dressedF].sort((a, b) => off(b) - off(a)), dOff = [...dressedD].sort((a, b) => off(b) - off(a));
  const fDef = [...dressedF].sort((a, b) => def(b) - def(a)), dDef = [...dressedD].sort((a, b) => def(b) - def(a));
  const ppUnit = [...fOff.slice(0, 4), dOff[0]!].map((p) => p.id);
  const ppUnit2 = [...fOff.slice(4, 8), dOff[1]!].map((p) => p.id);
  const pkUnit = [...fDef.slice(0, 2), ...dDef.slice(0, 2)].map((p) => p.id);
  const pkUnit2 = [...fDef.slice(2, 4), ...dDef.slice(2, 4)].map((p) => p.id);

  return {
    forwardLines, defencePairs, startingGoalie: goalies[0]!.id, backupGoalie: goalies[1]!.id,
    ppUnit, pkUnit, ppUnit2, pkUnit2,
  };
}

export const DEFAULT_SETTINGS = {
  autoLines: true, deployment: "standard", goalies: "rotate",
  style: "balanced", forecheck: "normal", physicality: "normal", matchLines: true, matchLine: 2,
} as const;

/**
 * Keeps a GM's lines but swaps out anyone injured (or no longer on the roster)
 * for the best healthy extra, preferring the same position group.
 */
export function repairLineup(lu: Lineup, players: Player[], unavailable: ReadonlySet<string>): Lineup {
  const byId = new Map(players.map((p) => [p.id, p]));
  const ok = (id: string) => byId.has(id) && !unavailable.has(id);
  const out: Lineup = JSON.parse(JSON.stringify(lu));
  const dressed = new Set([...out.forwardLines.flat(), ...out.defencePairs.flat()].filter(ok));
  const extras = players.filter((p) => p.skater && !dressed.has(p.id) && !unavailable.has(p.id))
    .sort((a, b) => overall(b) - overall(a));
  const replace = (id: string): string => {
    if (ok(id)) return id;
    const wasD = byId.get(id)?.position === "D";
    const i = Math.max(0, extras.findIndex((p) => (p.position === "D") === wasD));
    const sub = extras.splice(i, 1)[0];
    if (!sub) throw new Error("Not enough healthy players to dress a lineup");
    dressed.add(sub.id);
    return sub.id;
  };
  out.forwardLines = out.forwardLines.map((l) => l.map(replace) as [string, string, string]);
  out.defencePairs = out.defencePairs.map((l) => l.map(replace) as [string, string]);
  // special teams: drop anyone not dressed, refill from dressed players not already in the unit
  const all = [...out.forwardLines.flat(), ...out.defencePairs.flat()].map((id) => byId.get(id)!);
  const fix = (unit: string[] | undefined, n: number, score: (p: Player) => number) => {
    const keep = (unit ?? []).filter((id) => dressed.has(id) && ok(id));
    for (const p of [...all].sort((a, b) => score(b) - score(a))) if (keep.length < n && !keep.includes(p.id)) keep.push(p.id);
    return keep.slice(0, n);
  };
  const off = (p: Player) => p.skater!.shooting + p.skater!.passing;
  const def = (p: Player) => p.skater!.defense + p.skater!.skating;
  out.ppUnit = fix(out.ppUnit, 5, off); out.ppUnit2 = fix(out.ppUnit2, 5, off);
  out.pkUnit = fix(out.pkUnit, 4, def); out.pkUnit2 = fix(out.pkUnit2, 4, def);
  // goalies
  const gs = players.filter((p) => p.goalie && !unavailable.has(p.id)).sort((a, b) => overall(b) - overall(a));
  if (!ok(out.startingGoalie)) out.startingGoalie = gs.find((g) => g.id !== out.backupGoalie)!.id;
  if (!ok(out.backupGoalie) || out.backupGoalie === out.startingGoalie) out.backupGoalie = gs.find((g) => g.id !== out.startingGoalie)!.id;
  return out;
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
  // minor-league depth: a third goalie and a few young prospects
  const reserves: Player[] = [makePlayer(rng, "G", 38 + rng.normal(0, 5), id(), rng.int(20, 26))];
  for (const pos of ["C", "LW", "RW", "D", "D"] as const) reserves.push(makePlayer(rng, pos, 38 + rng.normal(0, 4), id(), rng.int(19, 22)));

  return {
    id: abbrev.toLowerCase(), name: `${city} ${nick}`, abbrev, conference, division,
    players, lineup: autoLineup(players), reserves,
    staff: makeTeamStaff(rng, abbrev.toLowerCase()),
  };
}

export function generateLeague(seed = 1): Team[] {
  const rng = new Rng(seed);
  return LEAGUE_TEAMS.map((info) => generateTeam(rng, info, rng.normal(0, 3)));
}
