// The off-season, step by step:
//   done (awards) → startOffseason → draft → re-signing → free agency → preseason (training camp) → new season
// Every step works on the Season object in place, so the web app and CLI share it.

import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import { autoLineup, makePlayer, repairLineup, setPotential } from "./generate.js";
import {
  askingSalary, askingYears, capFor, developPlayer, hash01, playerValue, retireChance, scoutedPotential,
} from "./players.js";
import { makeStaffPool, STAFF_BUDGET, staffCost } from "./staff.js";
import {
  addNews, buildSchedule, leagueAverages, newId, payroll, playerStats, standings,
  type ArchivedGoalie, type ArchivedSkater, type DraftSlot, type Season, type SeasonArchive,
} from "./season.js";
import type { Player, Position, Staff, Team } from "./types.js";

/** NHL active roster limit. Players on injured reserve don't count against it. */
export const MAX_ACTIVE = 23;

/** Healthy players on the active roster (what counts against the 23-man limit). */
export const activeCount = (s: Season, t: Team) => t.players.filter((p) => !s.injuries[p.id]).length;
export const ROUNDS = 7;

const rngFor = (s: Season, salt: number) => new Rng((s.seed * 31 + s.year * 1009 + salt) >>> 0);
const allTeamPlayers = (t: Team) => [...t.players, ...(t.reserves ?? [])];

/** Season (end year) whose cap applies to new contracts right now. */
export const contractYear = (s: Season) => (["regular", "playoffs"].includes(s.phase) ? s.year : s.year + 1);

// ------------------------------------------------------------------ archive

export function archiveSeason(s: Season): SeasonArchive {
  const table = standings(s);
  const reg = playerStats(s, false), po = playerStats(s, true);
  const who = new Map<string, Player>();
  for (const t of s.teams) for (const p of allTeamPlayers(t)) who.set(p.id, p);
  const lastRound = s.playoffs[s.playoffs.length - 1]?.[0];
  const finalist = lastRound ? (lastRound.winner === lastRound.high ? lastRound.low : lastRound.high) : "";
  // how far each team went
  const result = new Map<string, string>();
  s.playoffs.forEach((round, i) => round.forEach((x) => {
    const loser = x.winner === x.high ? x.low : x.high;
    result.set(loser, ["Lost first round", "Lost second round", "Lost conference final", "Lost final"][i]!);
  }));
  if (s.champion) result.set(s.champion, "Champion");

  const skaters: ArchivedSkater[] = [...reg.skaters.values()].map((r) => {
    const p = who.get(r.playerId);
    const q = po.skaters.get(r.playerId);
    return {
      playerId: r.playerId, name: p?.name ?? "?", pos: p?.position ?? "C", teamId: r.teamId, age: p?.age ?? 0,
      gp: r.gp, g: r.g, a: r.a, pts: r.pts, pm: r.pm, pim: r.pim, sog: r.sog, ppg: r.ppg, shg: r.shg, gwg: r.gwg,
      hits: r.hits, blocks: r.blocks, toi: Math.round(r.toi),
      ...(q ? { po: { gp: q.gp, g: q.g, a: q.a, pts: q.pts } } : {}),
    };
  });
  const goalies: ArchivedGoalie[] = [...reg.goalies.values()].map((r) => {
    const p = who.get(r.playerId);
    const q = po.goalies.get(r.playerId);
    return {
      playerId: r.playerId, name: p?.name ?? "?", teamId: r.teamId, age: p?.age ?? 0,
      gp: r.gp, gs: r.gs, w: r.w, l: r.l, otl: r.otl, sa: r.sa, sv: r.sv, ga: r.ga, so: r.so, toi: Math.round(r.toi),
      ...(q ? { po: { gp: q.gp, w: q.w, sa: q.sa, sv: q.sv, ga: q.ga, so: q.so } } : {}),
    };
  });
  return {
    year: s.year, champion: s.champion ?? "", finalist,
    standings: table.map((r) => ({
      teamId: r.team.id, name: r.team.name, abbrev: r.team.abbrev, gp: r.gp, w: r.w, l: r.l, otl: r.otl, pts: r.pts,
      gf: r.gf, ga: r.ga, result: result.get(r.team.id) ?? "Missed playoffs",
    })),
    awards: s.awards ?? [],
    skaters, goalies,
  };
}

// --------------------------------------------------------- start off-season

/**
 * Season over: archive it, retire players, run down contracts, set up the draft.
 * Returns the archive so the store can save it.
 */
export function startOffseason(s: Season): SeasonArchive {
  if (s.phase !== "done") throw new Error("The season isn't over yet");
  const rng = rngFor(s, 1);
  const archive = archiveSeason(s);
  s.history.push(archive);

  // retirements (players on teams, in the minors and unsigned)
  const retire = (p: Player, teamId?: string) => {
    p.retiredYear = s.year; p.lastTeamId = teamId ?? p.lastTeamId; p.contract = undefined;
    s.retired.push(p);
    if (overall(p) >= 65 || teamId === s.userTeamId) addNews(s, `${p.name} (${p.position}, ${p.age}) retires`, "retire", teamId);
  };
  for (const t of s.teams) {
    for (const list of [t.players, t.reserves ?? []]) {
      for (const p of [...list]) {
        if (p.contract && rng.chance(retireChance(p))) { list.splice(list.indexOf(p), 1); retire(p, t.id); }
      }
    }
    // emergency call-ups go back where they came from
    t.players = t.players.filter((p) => !p.callup);
  }
  s.freeAgents = s.freeAgents.filter((p) => {
    if (rng.chance(Math.min(1, retireChance(p) + 0.2))) { retire(p); return false; }
    return true;
  });

  // a year comes off every contract; dead money too
  for (const t of s.teams) {
    for (const p of allTeamPlayers(t)) if (p.contract) p.contract.years -= 1;
    t.deadCap = (t.deadCap ?? []).map((d) => ({ ...d, years: d.years - 1 })).filter((d) => d.years > 0);
    // unsigned draft picks lose their rights at 22
    t.reserves = (t.reserves ?? []).filter((p) => p.contract || p.age < 22);
  }

  // staff market: a few AI teams make changes
  s.staffPool = makeStaffPool(rng, s.year);
  for (const t of s.teams) {
    if (t.id === s.userTeamId || !t.staff) continue;
    const prev = archive.standings.findIndex((x) => x.teamId === t.id);
    if (prev >= 20 && rng.chance(0.5)) {
      const hire = s.staffPool.filter((x) => x.role === "coach").sort((a, b) => b.rating - a.rating)[rng.int(0, 3)];
      if (hire) {
        addNews(s, `${t.abbrev} fire head coach ${t.staff.coach.name} and hire ${hire.name}`, "staff", t.id);
        t.staff.coach = { ...hire, id: `${t.id}-coach-${s.year}` };
        s.staffPool = s.staffPool.filter((x) => x.id !== hire.id);
      }
    }
  }

  s.draft = setupDraft(s, rng);
  s.phase = "draft";
  return archive;
}

// -------------------------------------------------------------------- draft

function generateDraftClass(s: Season, rng: Rng): Player[] {
  const out: Player[] = [];
  const positions: Position[] = ["C", "C", "LW", "LW", "RW", "RW", "D", "D", "D", "G"];
  for (let i = 0; i < ROUNDS * s.teams.length + 40; i++) {
    const pos = rng.pick(positions);
    const age = rng.chance(0.8) ? 18 : 19;
    // most prospects never make it; a few are franchise players
    const pot = Math.round(30 + 48 * rng.next() ** 3.6 + rng.normal(0, 2));
    const room = (age === 18 ? rng.int(14, 26) : rng.int(11, 22)) * Math.min(1, pot / 65);
    const p = makePlayer(rng, pos, pot - room, newId(s, "d"), age);
    p.potential = Math.max(overall(p) + 3, Math.min(95, pot));
    out.push(p);
  }
  return out;
}

function setupDraft(s: Season, rng: Rng) {
  const table = standings(s);
  const rank = new Map(table.map((r, i) => [r.team.id, i]));
  const elim = new Map<string, number>(); // playoff round reached
  s.playoffs.forEach((round, i) => round.forEach((x) => { elim.set(x.high, i + 1); elim.set(x.low, i + 1); }));
  if (s.champion) elim.set(s.champion, 5);
  // non-playoff teams worst-first, then playoff teams by round reached, then by record
  const order = [...s.teams].sort((a, b) =>
    (elim.get(a.id) ?? 0) - (elim.get(b.id) ?? 0) || rank.get(b.id)! - rank.get(a.id)!).map((t) => t.id);

  // NHL-style lottery: two draws among non-playoff teams, nobody jumps more than 10 spots
  const odds = [18.5, 13.5, 11.5, 9.5, 8.5, 7.5, 6.5, 6, 5, 3.5, 3, 2.5, 2, 1.5, 0.5, 0.5];
  const nonPlayoff = order.filter((id) => !elim.has(id));
  const round1 = [...order];
  const lottery: { teamId: string; from: number; to: number }[] = [];
  for (let draw = 0; draw < 2; draw++) {
    const pool = nonPlayoff.filter((id) => !lottery.some((l) => l.teamId === id));
    const w = pool.map((id) => odds[nonPlayoff.indexOf(id)] ?? 0.5);
    const winner = rng.weighted(pool, w);
    const from = round1.indexOf(winner);
    const to = Math.max(draw, from - 10); // a winner can move up at most 10 spots
    round1.splice(from, 1);
    round1.splice(to, 0, winner);
    lottery.push({ teamId: winner, from: from + 1, to: to + 1 });
  }

  const slots: DraftSlot[] = [];
  for (let r = 1; r <= ROUNDS; r++) {
    (r === 1 ? round1 : order).forEach((orig, i) => {
      const owner = s.teams.find((t) => t.picks?.some((p) => p.year === s.year && p.round === r && p.originalTeamId === orig))?.id ?? orig;
      slots.push({ pick: (r - 1) * order.length + i + 1, round: r, teamId: owner, originalTeamId: orig });
    });
  }
  const prospects = generateDraftClass(s, rng);
  const top = lottery.find((l) => l.to === 1) ?? lottery[0]!;
  addNews(s, `${s.teams.find((t) => t.id === top.teamId)!.name} win the draft lottery (moving from #${top.from} to #${top.to})`, "draft", top.teamId);
  return { year: s.year, order: slots, current: 0, prospects, lottery };
}

/** Draft value of a prospect from one team's point of view (its scouts' estimate). */
export function draftScore(s: Season, p: Player, teamId: string) {
  const team = s.teams.find((t) => t.id === teamId)!;
  const pot = scoutedPotential(p, teamId, team.staff?.scout.rating ?? 50);
  return pot * 0.8 + overall(p) * 0.2 - (p.position === "G" ? 3 : 0) + hash01(p.id + teamId + "d") * 2;
}

export function draftPlayer(s: Season, playerId: string) {
  const d = s.draft!;
  const slot = d.order[d.current]!;
  const i = d.prospects.findIndex((p) => p.id === playerId);
  if (i < 0) throw new Error("Prospect not available");
  const [p] = d.prospects.splice(i, 1);
  const team = s.teams.find((t) => t.id === slot.teamId)!;
  p!.draft = { year: d.year, round: slot.round, pick: slot.pick, teamId: team.id };
  (team.reserves ??= []).push(p!); // unsigned: no contract until he's signed and called up
  team.picks = (team.picks ?? []).filter((x) => !(x.year === d.year && x.round === slot.round && x.originalTeamId === slot.originalTeamId));
  slot.playerId = p!.id;
  d.current++;
  if (slot.pick === 1 || team.id === s.userTeamId) addNews(s, `${team.abbrev} select ${p!.name} (${p!.position}) with pick #${slot.pick}`, "draft", team.id);
}

/** AI teams pick until it's the user's turn (or the draft ends). Set `all` to auto-pick for the user too. */
export function simDraft(s: Season, all = false) {
  const d = s.draft!;
  while (d.current < d.order.length) {
    const slot = d.order[d.current]!;
    if (slot.teamId === s.userTeamId && !all) return;
    const best = d.prospects.reduce((b, p) => (draftScore(s, p, slot.teamId) > draftScore(s, b, slot.teamId) ? p : b), d.prospects[0]!);
    draftPlayer(s, best.id);
  }
}

export function finishDraft(s: Season) {
  simDraft(s, true);
  for (const t of s.teams) for (let r = 1; r <= ROUNDS; r++) (t.picks ??= []).push({ year: s.year + 3, round: r, originalTeamId: t.id });
  s.phase = "resign";
}

// --------------------------------------------------------------- re-signing

/** Players whose contracts just expired (still on the team until free agency). */
export const expiring = (t: Team) => allTeamPlayers(t).filter((p) => p.contract && p.contract.years <= 0);

/** What a player wants to re-sign with his current team. */
export function resignAsk(s: Season, p: Player) {
  return { salary: askingSalary(p, contractYear(s), s.market), years: askingYears(p) };
}

/** Payroll for next season if these extra salaries were added. */
export function nextPayroll(t: Team) {
  return allTeamPlayers(t).filter((p) => p.contract && p.contract.years > 0 && t.players.includes(p))
    .reduce((sum, p) => sum + p.contract!.salary, 0) + (t.deadCap ?? []).reduce((sum, d) => sum + d.amount, 0);
}

export function resignPlayer(s: Season, teamId: string, playerId: string, years: number): string | null {
  const t = s.teams.find((x) => x.id === teamId)!;
  const p = allTeamPlayers(t).find((x) => x.id === playerId)!;
  const ask = resignAsk(s, p);
  const room = capFor(contractYear(s)).ceiling - nextPayroll(t);
  if (t.players.includes(p) && ask.salary > room) return `Not enough cap space: he wants $${ask.salary.toFixed(2)}M and you have $${room.toFixed(2)}M.`;
  p.contract = { salary: ask.salary, years: Math.max(1, Math.min(8, years)) };
  addNews(s, `${t.abbrev} re-sign ${p.name} (${p.contract.years} yr, $${ask.salary.toFixed(2)}M)`, "signing", t.id);
  return null;
}

/** Ends re-signing: AI teams keep who they value, everyone else becomes a free agent. */
export function finishResigning(s: Season, autoUser = false) {
  const rng = rngFor(s, 2);
  for (const t of s.teams) {
    for (const p of expiring(t).sort((a, b) => playerValue(b) - playerValue(a))) {
      if (t.id !== s.userTeamId || autoUser) {
        const ask = resignAsk(s, p);
        const useful = overall(p) >= 46 || playerValue(p) > 6;
        const keep = useful && p.age < 36 && ask.salary <= capFor(contractYear(s)).ceiling - nextPayroll(t) - 2 && rng.chance(0.85);
        if (keep && p.contract) { p.contract = { salary: ask.salary, years: ask.years }; continue; }
      }
      releaseToFA(s, t, p, false);
    }
  }
  s.phase = "freeagency";
}

function releaseToFA(s: Season, t: Team, p: Player, news = true) {
  t.players = t.players.filter((x) => x.id !== p.id);
  t.reserves = (t.reserves ?? []).filter((x) => x.id !== p.id);
  p.contract = undefined; p.lastTeamId = t.id;
  s.freeAgents.push(p);
  if (news && (overall(p) >= 60 || t.id === s.userTeamId)) addNews(s, `${t.abbrev} release ${p.name}`, "signing", t.id);
}

// ------------------------------------------------------------ free agency

/** What a free agent wants from a given team (better teams get a discount). */
export function faAsk(s: Season, p: Player, teamId: string) {
  const last = s.history[s.history.length - 1];
  const row = last?.standings.find((x) => x.teamId === teamId);
  const pct = row ? row.pts / (2 * Math.max(1, row.gp)) : 0.5;
  const base = askingSalary(p, contractYear(s), s.market);
  const { min, max } = capFor(contractYear(s));
  const salary = Math.min(max, Math.max(min, Math.round(base * (1.08 - 0.25 * (pct - 0.5)) * 20) / 20));
  return { salary, years: askingYears(p) };
}

export function capRoom(s: Season, t: Team) {
  const inSeason = s.phase === "regular" || s.phase === "playoffs";
  return capFor(contractYear(s)).ceiling - (inSeason ? payroll(t) : nextPayroll(t));
}

/** Offer a contract. Returns null when he signs, or the reason he didn't. */
export function offerContract(s: Season, teamId: string, playerId: string, salary: number, years: number): string | null {
  const t = s.teams.find((x) => x.id === teamId)!;
  const p = s.freeAgents.find((x) => x.id === playerId);
  if (!p) return "He's no longer available.";
  if (activeCount(s, t) >= MAX_ACTIVE) return `Your active roster is full (${MAX_ACTIVE} healthy players). Send someone to the minors first.`;
  if (salary > capRoom(s, t)) return `Not enough cap space ($${capRoom(s, t).toFixed(2)}M available).`;
  const ask = faAsk(s, p, teamId);
  if (salary < ask.salary) return `${p.name} wants at least $${ask.salary.toFixed(2)}M.`;
  if (years < 1 || years > 7) return "Free-agent contracts run 1 to 7 years.";
  if (p.age >= 33 && years > 2) return `${p.name} is ${p.age}; he'll only take 1–2 years.`;
  sign(s, t, p, salary, years);
  return null;
}

function sign(s: Season, t: Team, p: Player, salary: number, years: number) {
  s.freeAgents = s.freeAgents.filter((x) => x.id !== p.id);
  p.contract = { salary, years };
  t.players.push(p);
  if (overall(p) >= 58 || t.id === s.userTeamId) addNews(s, `${t.abbrev} sign ${p.name} (${p.position}, ${years} yr, $${salary.toFixed(2)}M)`, "signing", t.id);
}

const group = (p: Player) => (p.goalie ? "G" : p.position === "D" ? "D" : "F");
const NEED: Record<string, number> = { F: 13, D: 7, G: 2 };

/** AI teams fill holes from the free-agent pool and promote ready prospects. */
export function aiRosterMoves(s: Season, autoUser = false) {
  const rng = rngFor(s, 3);
  const teams = [...s.teams].filter((t) => autoUser || t.id !== s.userTeamId).sort(() => rng.next() - 0.5);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of teams) {
      for (const g of ["G", "D", "F"]) {
        const have = t.players.filter((p) => group(p) === g).length;
        const worst = Math.min(...t.players.filter((p) => group(p) === g).map(overall), 99);
        const fa = s.freeAgents.filter((p) => group(p) === g && (have < NEED[g]! || overall(p) >= worst + 4))
          .map((p) => ({ p, ask: faAsk(s, p, t.id) }))
          .filter((x) => x.ask.salary <= capRoom(s, t) - (have < NEED[g]! ? 0 : 3))
          .sort((a, b) => (overall(b.p) - 38) / (b.ask.salary + 1.5) - (overall(a.p) - 38) / (a.ask.salary + 1.5));
        const pick = fa[0];
        if (pick && t.players.length < MAX_ACTIVE) sign(s, t, pick.p, pick.ask.salary, pick.ask.years);
      }
    }
  }
  for (const t of teams) {
    // promote prospects who are better than the worst player at their position
    for (const r of [...(t.reserves ?? [])].sort((a, b) => overall(b) - overall(a))) {
      const same = t.players.filter((p) => group(p) === group(r));
      const worst = same.reduce((w, p) => (overall(p) < overall(w) ? p : w), same[0]!);
      if (r.age >= 20 && worst && overall(r) >= overall(worst) + 3) {
        r.contract ??= { salary: capFor(contractYear(s)).elc, years: 3, elc: true };
        t.reserves!.splice(t.reserves!.indexOf(r), 1);
        t.players.push(r);
        if (t.players.length > MAX_ACTIVE || same.length >= NEED[group(r)]! + 1) {
          t.players.splice(t.players.indexOf(worst), 1);
          t.reserves!.push(worst);
        }
      }
    }
    // fill any remaining holes with minimum-salary depth
    for (const g of ["G", "D", "F"]) {
      while (t.players.filter((p) => group(p) === g).length < (g === "F" ? 12 : g === "D" ? 6 : 2)) {
        const pos: Position = g === "G" ? "G" : g === "D" ? "D" : rng.pick(["C", "LW", "RW"]);
        const p = makePlayer(rng, pos, 40, newId(s, "x"), rng.int(23, 30));
        p.contract = { salary: capFor(contractYear(s)).min, years: 1 };
        t.players.push(p);
      }
    }
    trimActive(t);
    enforceCap(s, t);
  }
}

const MIN: Record<string, number> = { F: 12, D: 6, G: 2 };

/** Sends the least valuable extras to the minors until the active roster is legal. */
export function trimActive(t: Team) {
  while (t.players.length > MAX_ACTIVE) {
    const spare = t.players.filter((p) => t.players.filter((x) => group(x) === group(p)).length > MIN[group(p)]!);
    if (!spare.length) break;
    const worst = spare.reduce((w, p) => (overall(p) < overall(w) ? p : w));
    t.players.splice(t.players.indexOf(worst), 1);
    (t.reserves ??= []).push(worst);
  }
}

/** Guarantees 12 forwards, 6 defence and 2 goalies: call up from the minors, else sign depth. */
export function ensureDressable(s: Season, t: Team) {
  const rng = rngFor(s, 9 + t.id.length);
  for (const g of ["G", "D", "F"] as const) {
    while (t.players.filter((p) => group(p) === g).length < MIN[g]!) {
      const farm = (t.reserves ?? []).filter((p) => group(p) === g).sort((a, b) => overall(b) - overall(a))[0];
      if (farm) { t.reserves!.splice(t.reserves!.indexOf(farm), 1); farm.contract ??= { salary: capFor(contractYear(s)).elc, years: 3, elc: true }; t.players.push(farm); continue; }
      const p = makePlayer(rng, g === "G" ? "G" : g === "D" ? "D" : rng.pick(["C", "LW", "RW"] as Position[]), 40, newId(s, "x"), rng.int(23, 30));
      p.contract = { salary: capFor(contractYear(s)).min, years: 1 };
      t.players.push(p);
      if (t.id === s.userTeamId) addNews(s, `${t.abbrev} sign depth player ${p.name} to fill out the roster`, "signing", t.id);
    }
  }
}

export function finishFreeAgency(s: Season, autoUser = false) {
  aiRosterMoves(s, autoUser);
  for (const t of s.teams) ensureDressable(s, t);
  // the free-agent pool keeps the best 150
  const now = [...s.freeAgents].sort((a, b) => overall(b) - overall(a)).slice(0, 120);
  const upside = s.freeAgents.filter((p) => !now.includes(p)).sort((a, b) => playerValue(b) - playerValue(a)).slice(0, 30);
  const kept = new Set([...now, ...upside]);
  for (const p of s.freeAgents) if (!kept.has(p)) { p.retiredYear = s.year; s.retired.push(p); }
  s.freeAgents = [...now, ...upside];
  trainingCamp(s);
  s.phase = "preseason";
}

// ------------------------------------------------------------ training camp

export interface CampChange { playerId: string; name: string; teamId: string; delta: number; ovr: number }

/** Summer development for everyone, then everybody is a year older. */
function trainingCamp(s: Season) {
  const rng = rngFor(s, 4);
  const changes: CampChange[] = [];
  for (const t of s.teams) {
    for (const p of allTeamPlayers(t)) {
      const d = developPlayer(p, rng, t.staff?.dev.rating ?? 50, t.staff?.goalie.rating ?? 50);
      p.age++;
      changes.push({ playerId: p.id, name: p.name, teamId: t.id, delta: d, ovr: overall(p) });
    }
  }
  for (const p of s.freeAgents) { developPlayer(p, rng); p.age++; }
  for (const p of s.draft?.prospects ?? []) p.age++;
  recentre(s);
  for (const c of changes) {
    const p = s.teams.find((t) => t.id === c.teamId)!;
    const q = allTeamPlayers(p).find((x) => x.id === c.playerId);
    if (q) c.ovr = overall(q);
  }
  s.camp = changes.filter((c) => c.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const big = s.camp.filter((c) => c.delta >= 6 && c.ovr >= 55).slice(0, 5);
  for (const c of big) addNews(s, `${c.name} had a big summer: +${c.delta} overall (now ${c.ovr})`, undefined, c.teamId);
}

/**
 * Keeps "50 = average NHL regular" true over decades: after development, shift every
 * rating so the league's average active skater and goalie match the founding season.
 * Individual players still rise and fall; only the league-wide drift is removed.
 */
function recentre(s: Season) {
  const now = leagueAverages(s.teams);
  const everyone = [...s.teams.flatMap(allTeamPlayers), ...s.freeAgents, ...(s.draft?.prospects ?? [])];
  const dSk = now.skater - s.ratingTargets.skater, dG = now.goalie - s.ratingTargets.goalie;
  s.drift = { skater: Math.round(dSk * 10) / 10, goalie: Math.round(dG * 10) / 10 };
  const adj = (x: number, d: number) => Math.round(Math.max(20, Math.min(99, x - d)));
  for (const p of everyone) {
    if (p.skater) {
      const r = p.skater;
      r.shooting = adj(r.shooting, dSk); r.passing = adj(r.passing, dSk); r.skating = adj(r.skating, dSk);
      r.defense = adj(r.defense, dSk); r.physical = adj(r.physical, dSk); r.faceoffs = adj(r.faceoffs, dSk);
      if (p.potential) p.potential = adj(p.potential, dSk);
    } else if (p.goalie) {
      p.goalie.goaltending = adj(p.goalie.goaltending, dG); p.goalie.rebound = adj(p.goalie.rebound, dG);
      if (p.potential) p.potential = adj(p.potential, dG);
    }
    if (p.potential !== undefined) p.potential = Math.max(p.potential, overall(p));
  }
}

/** AI payroll discipline: shed salary above the ceiling, spend up to the floor. */
function enforceCap(s: Season, t: Team) {
  const { ceiling, floor } = capFor(contractYear(s));
  const pay = () => nextPayroll(t);
  while (pay() > ceiling) {
    const dump = [...t.players].filter((p) => (p.contract?.salary ?? 0) > 1)
      .sort((a, b) => playerValue(a) / a.contract!.salary - playerValue(b) / b.contract!.salary)[0];
    if (!dump) break;
    releaseToFA(s, t, dump, false);
  }
  while (pay() < floor && t.players.length < MAX_ACTIVE) {
    const fa = s.freeAgents.map((p) => ({ p, ask: faAsk(s, p, t.id) })).filter((x) => x.ask.salary <= ceiling - pay())
      .sort((a, b) => overall(b.p) - overall(a.p))[0];
    if (!fa) break;
    sign(s, t, fa.p, fa.ask.salary, fa.ask.years);
  }
  // Still short with a thin market? As in the NHL, the shortfall is paid to the players as a
  // lump sum after the season; cap hits don't change.
}

// --------------------------------------------------------------- new season

export function startNewSeason(s: Season) {
  if (s.phase !== "preseason") throw new Error("Finish the off-season first");
  s.year++;
  s.schedule = buildSchedule(s.teams, rngFor(s, 5), `${s.year}-`);
  s.dayCount = Math.max(...s.schedule.map((g) => g.day)) + 1;
  s.currentDay = 0;
  s.results = {};
  s.injuries = {};
  s.goalieLastDay = {};
  s.playoffs = [];
  s.champion = undefined;
  s.awards = undefined;
  s.draft = undefined;
  s.camp = undefined;
  s.phase = "regular";
  for (const t of s.teams) {
    ensureDressable(s, t);
    if (t.id !== s.userTeamId) enforceCap(s, t);
    ensureDressable(s, t);
    const before = new Set(t.players.map((p) => p.id));
    trimActive(t);
    if (t.id === s.userTeamId) {
      for (const p of t.reserves ?? []) if (before.has(p.id)) addNews(s, `${t.abbrev} send ${p.name} to the minors to get down to ${MAX_ACTIVE} players`, "signing", t.id);
    }
    const auto = t.settings?.autoLines ?? true;
    t.lineup = auto ? autoLineup(t.players) : repairLineup(t.lineup, t.players, new Set());
    t.tonight = undefined;
  }
}

// ---------------------------------------------------------------- user moves

/** Move a player between the active roster and the minors. */
export function moveRoster(s: Season, playerId: string, toActive: boolean): string | null {
  const t = s.teams.find((x) => x.id === s.userTeamId)!;
  t.reserves ??= [];
  if (toActive) {
    const p = t.reserves.find((x) => x.id === playerId);
    if (!p) return "Not in the minors.";
    if (activeCount(s, t) >= MAX_ACTIVE) return `Active roster is full (${MAX_ACTIVE} healthy players).`;
    const salary = p.contract?.salary ?? 0.95;
    if (salary > capFor(contractYear(s)).ceiling - (s.phase === "regular" || s.phase === "playoffs" ? payroll(t) : nextPayroll(t))) return "Not enough cap space to call him up.";
    p.contract ??= { salary: capFor(contractYear(s)).elc, years: 3, elc: true };
    t.reserves.splice(t.reserves.indexOf(p), 1);
    t.players.push(p);
    addNews(s, `${t.abbrev} call up ${p.name}`, "signing", t.id);
  } else {
    const p = t.players.find((x) => x.id === playerId);
    if (!p) return "Not on the active roster.";
    const g = group(p);
    if (t.players.filter((x) => group(x) === g).length <= (g === "F" ? 12 : g === "D" ? 6 : 2)) return "You'd be left without enough players at that position.";
    t.players.splice(t.players.indexOf(p), 1);
    t.reserves.push(p);
    // keep custom lines valid
    t.lineup = repairLineup(t.lineup, t.players, new Set(Object.keys(s.injuries)));
    addNews(s, `${t.abbrev} send ${p.name} to the minors`, "signing", t.id);
  }
  return null;
}

/** Buy out a contract: two-thirds is saved, one-third stays on the cap for twice the remaining years. */
export function releasePlayer(s: Season, playerId: string): string | null {
  const t = s.teams.find((x) => x.id === s.userTeamId)!;
  const p = allTeamPlayers(t).find((x) => x.id === playerId);
  if (!p) return "Not on your team.";
  if (t.players.includes(p)) {
    const g = group(p);
    if (t.players.filter((x) => group(x) === g).length <= (g === "F" ? 12 : g === "D" ? 6 : 2)) return "You'd be left without enough players at that position.";
  }
  if (p.contract && p.contract.years > 0 && t.players.includes(p)) {
    (t.deadCap ??= []).push({ playerName: p.name, amount: Math.round((p.contract.salary / 3) * 100) / 100, years: p.contract.years * 2 });
  }
  releaseToFA(s, t, p);
  t.lineup = repairLineup(t.lineup, t.players, new Set(Object.keys(s.injuries)));
  return null;
}

/** Hire a staff member from the pool (off-season only), replacing whoever has that job. */
export function hireStaff(s: Season, staffId: string): string | null {
  const t = s.teams.find((x) => x.id === s.userTeamId)!;
  const c = s.staffPool.find((x) => x.id === staffId);
  if (!c || !t.staff) return "Not available.";
  if (s.phase === "regular" || s.phase === "playoffs") return "Staff changes happen in the off-season.";
  const cost = staffCost(t.staff) - t.staff[c.role].salary + c.salary;
  if (cost > STAFF_BUDGET) return `That would put staff spending at $${cost.toFixed(2)}M, over the $${STAFF_BUDGET}M budget.`;
  const old: Staff = t.staff[c.role];
  t.staff[c.role] = { ...c };
  s.staffPool = s.staffPool.filter((x) => x.id !== staffId).concat({ ...old, id: `${old.id}-x${s.year}` });
  addNews(s, `${t.abbrev} hire ${c.name} as ${c.role === "coach" ? "head coach" : c.role === "dev" ? "development coach" : c.role === "goalie" ? "goalie coach" : "head scout"}`, "staff", t.id);
  return null;
}

export { setPotential };
