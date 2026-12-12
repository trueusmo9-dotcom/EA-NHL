// The off-season, step by step:
//   done (awards) → startOffseason → draft → re-signing → free agency → preseason (training camp) → new season
// Every step works on the Season object in place, so the web app and CLI share it.

import { clearForm } from "./form.js";
import { applyTuning } from "./tuning.js";
import { Rng } from "./rng.js";
import { overall } from "./ratings.js";
import { autoLineup, makePlayer, repairLineup, setPotential } from "./generate.js";
import {
  askingSalary, askingYears, capFor, developPlayer, hash01, playerValue, retireChance, scoutedPotential,
} from "./players.js";
import { makeStaffPool, STAFF_BUDGET, staffCost } from "./staff.js";
import { drawCap } from "./league.js";
import { archiveLeagues, developPool, leagueOffseason, poolDraftClass, returnUndrafted, startLeagueSeason } from "./leagues.js";
import { resetRatingPot, syncPotential } from "./potentials.js";
import {
  aiClause, aiVeteranBonuses, BONUS_CUSHION, bonusEligibility, checkBonuses, clauseActive, clauseEligible, clauseStart, concessions, yearsToUfa, makeElc,
  maxBonuses, pickList, settleBonuses, type Bonus, type ClauseKind,
} from "./clauses.js";
import { computeMarket, goalieValue, leagueCA60, updateFame, valueMetrics } from "./market.js";
import {
  arbitrationEligible, CONTRACT_LIMIT, contractCount, elcYears, isUFA, offerSheetComp, qualifyingOffer, waiverExempt,
} from "./rules.js";
import { tryActivateLtir } from "./season.js";
import {
  addNews, buildSchedule, TRADE_DEADLINE_DAY, leagueAverages, newId, payroll, playerStats, standings,
  type ArchivedGoalie, type ArchivedSkater, type DraftSlot, type OfferSheet, type Season, type SeasonArchive,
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

  const lg = leagueCA60([...reg.skaters.values()]);
  const skaters: ArchivedSkater[] = [...reg.skaters.values()].map((r) => {
    const p = who.get(r.playerId);
    const q = po.skaters.get(r.playerId);
    return {
      ...valueMetrics(r, lg),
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
      xga: Math.round(r.xga * 10) / 10, gsax: goalieValue(r),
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
  clearForm(s.teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]));
  if (s.phase !== "done") throw new Error("The season isn't over yet");
  const rng = rngFor(s, 1);
  const archive = archiveSeason(s);
  s.history.push(archive);
  archiveLeagues(s);
  updateFame(s);

  // performance bonuses: earned bonuses go on this season's cap; any excess is next season's overage
  s.bonusReport = settleBonuses(s, payroll);
  for (const r of s.bonusReport) {
    const t = s.teams.find((x) => x.id === r.teamId)!;
    for (const x of r.payouts) if (t.id === s.userTeamId || x.earned >= 1) addNews(s, `${x.name} (${t.abbrev}) earns $${x.earned.toFixed(2)}M in bonuses: ${x.items.map((i) => i.split(":")[0]).join(", ")}`, "signing", t.id);
    if (r.overage > 0 && (t.id === s.userTeamId || r.overage >= 1.5)) addNews(s, `${t.abbrev} carry a $${r.overage.toFixed(2)}M bonus overage onto next season's cap`, "signing", t.id);
  }
  for (const p of s.teams.flatMap((t) => allTeamPlayers(t)).concat(s.freeAgents)) p.lastIrDays = s.irDays?.[p.id] ?? 0;
  s.irDays = {};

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
  s.ltir = {};
  s.rfa = {};
  s.talks = {};
  s.offerSheets = [];
  for (const t of s.teams) {
    for (const p of allTeamPlayers(t)) {
      if (!p.contract) continue;
      p.contract.years -= 1;
      // a signed extension takes over (clauses and bonuses belonged to the old deal)
      if (p.contract.years <= 0 && p.contract.next) {
        const n = p.contract.next;
        p.contract = { salary: n.salary, years: n.years };
        const cl = aiClause(s, p, n.years, s.teams.map((x) => x.id).filter((id) => id !== t.id), 3);
        if (cl) p.contract.clause = cl;
        if (t.id === s.userTeamId || n.salary >= 8) addNews(s, `${p.name}'s extension with ${t.abbrev} kicks in: ${n.years} yr at $${n.salary.toFixed(2)}M`, "signing", t.id);
      }
    }
    // expiring young players are restricted free agents: their team can qualify them
    for (const p of allTeamPlayers(t)) {
      if (p.contract && p.contract.years <= 0 && !isUFA(s, p)) {
        s.rfa[p.id] = { teamId: t.id, qo: qualifyingOffer(p, capFor(s.year + 1).min), qualified: t.id === s.userTeamId ? overall(p) >= 45 : false };
      }
    }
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

  // next season's salary cap
  if (!s.caps[s.year + 1]) {
    const prev = s.caps[s.year] ?? { ceiling: capFor(s.year).ceiling, floor: capFor(s.year).floor, growth: 5 };
    s.caps[s.year + 1] = drawCap(prev, s.settings, rng);
  }
  const nc = s.caps[s.year + 1]!;
  addNews(s, `The salary cap for ${s.year}–${String(s.year + 1).slice(2)} is set at $${nc.ceiling.toFixed(1)}M (${nc.growth >= 0 ? "+" : ""}${nc.growth}%), floor $${nc.floor.toFixed(1)}M`);

  computeMarket(s);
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
    resetRatingPot(p);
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
  // real prospects from junior, college and Europe, topped up with generated ones
  const size = ROUNDS * s.teams.length + 60;
  const real = s.leagues ? poolDraftClass(s, size) : [];
  const prospects = [...real, ...generateDraftClass(s, rng).slice(0, Math.max(0, size - real.length))];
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
  returnUndrafted(s);
  s.draft!.prospects = [];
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

/** Offer one of your own pending free agents (or unsigned RFAs) a new deal. Up to 8 years. */
export function resignPlayer(s: Season, teamId: string, playerId: string, salary: number, years: number, terms: Terms = {}): NegotiationResult {
  const t = s.teams.find((x) => x.id === teamId)!;
  const p = allTeamPlayers(t).find((x) => x.id === playerId);
  if (!p) return { ok: false, message: "He's no longer with your team." };
  if (t.players.includes(p) && salary > capRoom(s, t)) return { ok: false, message: `Not enough cap space ($${capRoom(s, t).toFixed(2)}M available).` };
  if (t.players.includes(p) && !bonusCushionOk(s, t, salary, terms.bonuses ?? [])) return { ok: false, message: "Those bonuses don't fit: potential bonuses can only exceed your cap space by the 7.5% bonus cushion." };
  const r = respond(s, teamId, p, resignAsk(s, p), salary, years, 7, terms);
  if (!r.ok) return r;
  applyTerms(s, p, { salary, years }, terms);
  delete s.rfa?.[p.id];
  addNews(s, `${t.abbrev} re-sign ${p.name} (${years} yr, $${salary.toFixed(2)}M)`, "signing", t.id);
  return { ok: true, message: `${p.name} re-signed: ${years} yr at $${salary.toFixed(2)}M.` };
}

/** Toggle whether you'll extend a qualifying offer to one of your RFAs (keeps his rights). */
export function setQualified(s: Season, playerId: string, q: boolean) {
  const x = s.rfa?.[playerId];
  if (x) x.qualified = q;
}

/** Ends re-signing: AI teams keep who they value, everyone else becomes a free agent. */
/**
 * End of re-signing (July 1). AI teams re-sign who they value and qualify useful RFAs.
 * Your expiring UFAs and unqualified RFAs hit the market; qualified RFAs stay yours
 * (unsigned) and you can keep negotiating through free agency. AI teams may also sign
 * qualified RFAs (yours included) to offer sheets.
 */
export function finishResigning(s: Season, autoUser = false) {
  const rng = rngFor(s, 2);
  s.rfa ??= {};
  for (const t of s.teams) {
    const ai = t.id !== s.userTeamId || autoUser;
    for (const p of expiring(t).sort((a, b) => playerValue(b) - playerValue(a))) {
      const rfa = s.rfa[p.id];
      if (ai) {
        const ask = resignAsk(s, p);
        const useful = overall(p) >= 46 || playerValue(p) > 6;
        const keep = useful && p.age < 36 && ask.salary <= capFor(contractYear(s)).ceiling - nextPayroll(t) - 2 && rng.chance(0.85);
        if (keep && p.contract) { aiContract(s, t, p, ask.salary, ask.years, 1); delete s.rfa[p.id]; continue; }
        if (rfa && overall(p) >= 42) { rfa.qualified = true; continue; }
      } else if (rfa?.qualified) continue;
      delete s.rfa[p.id];
      releaseToFA(s, t, p, false);
    }
  }
  aiOfferSheets(s, rng, autoUser);
  s.phase = "freeagency";
}

/** Rarely, an AI team with cap room and its own picks signs another team's RFA to an offer sheet. */
function aiOfferSheets(s: Season, rng: Rng, autoUser: boolean) {
  const yr = contractYear(s);
  const { ceiling, max } = capFor(yr);
  for (const [id, r] of Object.entries(s.rfa ?? {})) {
    if (!r.qualified) continue;
    const owner = s.teams.find((t) => t.id === r.teamId)!;
    const p = allTeamPlayers(owner).find((x) => x.id === id);
    if (!p || playerValue(p) < 14 || !rng.chance(0.08)) continue;
    const salary = Math.min(max, Math.round(resignAsk(s, p).salary * 1.2 * 20) / 20);
    const comp = offerSheetComp(salary, ceiling);
    const bidder = s.teams.filter((t) => t.id !== owner.id && t.id !== s.userTeamId && capRoom(s, t) > salary + 1 && hasCompPicks(s, t, comp))
      .sort(() => rng.next() - 0.5)[0];
    if (!bidder) continue;
    const sheet = { playerId: id, fromTeamId: bidder.id, teamId: owner.id, salary, years: 5, comp };
    addNews(s, `${bidder.abbrev} sign ${owner.abbrev}'s RFA ${p.name} to an offer sheet: $${salary.toFixed(2)}M × 5 (compensation: ${compText(comp)})`, "signing", owner.id);
    if (owner.id === s.userTeamId && !autoUser) (s.offerSheets ??= []).push(sheet);
    else resolveOfferSheet(s, sheet, playerValue(p) >= 12 && capRoom(s, owner) >= salary && rng.chance(0.75));
  }
}

const compText = (c: { round: number; count: number }[]) => c.length ? c.map((x) => `${x.count > 1 ? `${x.count}× ` : ""}round ${x.round}`).join(", ") : "none";

/** The offering team must own enough of its own future picks to pay compensation. */
function hasCompPicks(s: Season, t: Team, comp: { round: number; count: number }[]) {
  return comp.every((c) => (t.picks ?? []).filter((x) => x.originalTeamId === t.id && x.round === c.round && x.year > s.year).length >= c.count);
}

/** Match (keep the player at the sheet's terms) or let him go for the compensation picks. */
export function resolveOfferSheet(s: Season, sheet: OfferSheet, match: boolean) {
  const owner = s.teams.find((t) => t.id === sheet.teamId)!, bidder = s.teams.find((t) => t.id === sheet.fromTeamId)!;
  const p = allTeamPlayers(owner).find((x) => x.id === sheet.playerId);
  s.offerSheets = (s.offerSheets ?? []).filter((x) => x.playerId !== sheet.playerId);
  delete s.rfa?.[sheet.playerId];
  if (!p) return;
  p.contract = { salary: sheet.salary, years: sheet.years };
  if (match) { addNews(s, `${owner.abbrev} match the offer sheet and keep ${p.name}`, "signing", owner.id); return; }
  owner.players = owner.players.filter((x) => x.id !== p.id);
  owner.reserves = (owner.reserves ?? []).filter((x) => x.id !== p.id);
  bidder.players.push(p);
  for (const c of sheet.comp) {
    for (let i = 0; i < c.count; i++) {
      const pick = (bidder.picks ?? []).filter((x) => x.originalTeamId === bidder.id && x.round === c.round && x.year > s.year).sort((a, b) => a.year - b.year)[0];
      if (!pick) continue;
      bidder.picks = bidder.picks!.filter((x) => x !== pick);
      (owner.picks ??= []).push(pick);
    }
  }
  addNews(s, `${owner.abbrev} decline to match: ${p.name} joins ${bidder.abbrev}; ${owner.abbrev} receive ${compText(sheet.comp)}`, "signing", owner.id);
}

/** You sign another team's qualified RFA to an offer sheet; his team matches or takes your picks. */
export function userOfferSheet(s: Season, playerId: string, salary: number, years: number): NegotiationResult {
  const r = s.rfa?.[playerId];
  const me = s.teams.find((t) => t.id === s.userTeamId)!;
  if (!r?.qualified || r.teamId === me.id) return { ok: false, message: "He isn't an offer-sheet-eligible RFA." };
  if (s.phase !== "freeagency") return { ok: false, message: "Offer sheets can only be signed during free agency." };
  const owner = s.teams.find((t) => t.id === r.teamId)!;
  const p = allTeamPlayers(owner).find((x) => x.id === playerId)!;
  const comp = offerSheetComp(salary, capFor(contractYear(s)).ceiling);
  if (!hasCompPicks(s, me, comp)) return { ok: false, message: `You don't own the picks this costs (${compText(comp)}).` };
  if (salary > capRoom(s, me)) return { ok: false, message: "Not enough cap space." };
  if (activeCount(s, me) >= MAX_ACTIVE) return { ok: false, message: "Your active roster is full." };
  const ask = resignAsk(s, p);
  const res = respond(s, me.id, p, { salary: ask.salary * 1.05, years: ask.years }, salary, years, 6);
  if (!res.ok) return res;
  const match = playerValue(p) >= 10 && capRoom(s, owner) >= salary && salary <= resignAsk(s, p).salary * 1.35;
  resolveOfferSheet(s, { playerId, fromTeamId: me.id, teamId: owner.id, salary, years, comp }, match);
  return { ok: !match, message: match ? `${owner.abbrev} matched your offer sheet; ${p.name} stays.` : `${owner.abbrev} declined to match. ${p.name} is yours; they get ${compText(comp)}.` };
}

/** Qualified RFAs still unsigned at the end of free agency take their qualifying offer, or win an arbitration award. */
function settleRfas(s: Season) {
  for (const sheet of [...(s.offerSheets ?? [])]) {
    const owner = s.teams.find((t) => t.id === sheet.teamId)!;
    resolveOfferSheet(s, sheet, capRoom(s, owner) >= sheet.salary);
  }
  for (const [id, r] of Object.entries(s.rfa ?? {})) {
    const t = s.teams.find((x) => x.id === r.teamId)!;
    const p = allTeamPlayers(t).find((x) => x.id === id);
    if (!p || (p.contract && p.contract.years > 0)) continue;
    if (!r.qualified) { releaseToFA(s, t, p, false); continue; }
    const ask = resignAsk(s, p).salary;
    if (arbitrationEligible(s, p) && ask > r.qo) {
      const award = Math.round(((ask + r.qo) / 2) * 20) / 20;
      p.contract = { salary: award, years: 1 };
      if (t.id === s.userTeamId || award >= 4) addNews(s, `Arbitration: ${p.name} (${t.abbrev}) awarded $${award.toFixed(2)}M for 1 year`, "signing", t.id);
    } else {
      p.contract = { salary: r.qo, years: 1 };
      if (t.id === s.userTeamId) addNews(s, `${p.name} accepts his qualifying offer from ${t.abbrev} ($${r.qo.toFixed(2)}M, 1 year)`, "signing", t.id);
    }
  }
  s.rfa = {};
}

function releaseToFA(s: Season, t: Team, p: Player, news = true) {
  t.players = t.players.filter((x) => x.id !== p.id);
  t.reserves = (t.reserves ?? []).filter((x) => x.id !== p.id);
  p.contract = undefined; p.lastTeamId = t.id;
  s.freeAgents.push(p);
  if (news && (overall(p) >= 60 || t.id === s.userTeamId)) addNews(s, `${t.abbrev} release ${p.name}`, "signing", t.id);
}

// ------------------------------------------------------------ free agency

/** How good a team looks to a free agent: -1 (lottery team) .. +1 (top contender), from last season. */
export function winAppeal(s: Season, teamId: string) {
  const last = s.history[s.history.length - 1];
  const row = last?.standings.find((x) => x.teamId === teamId);
  const pct = row ? row.pts / (2 * Math.max(1, row.gp)) : 0.5;
  return Math.max(-1, Math.min(1, (pct - 0.5) / 0.12));
}
/** How much a player cares about winning: little before 27, most from 32 on. */
export const winWeight = (p: Player) => Math.max(0, Math.min(1, (p.age - 26) / 6));

/** What a free agent wants from a given team. Everyone gives good teams a small discount;
 *  veterans give contenders a real one and charge rebuilding teams a premium. */
export function faAsk(s: Season, p: Player, teamId: string) {
  const w = winAppeal(s, teamId), k = 0.03 + 0.11 * winWeight(p);
  const base = askingSalary(p, contractYear(s), s.market);
  const { min, max } = capFor(contractYear(s));
  const salary = Math.min(max, Math.max(min, Math.round(base * 1.05 * (1 - k * w) * 20) / 20));
  return { salary, years: Math.min(6, askingYears(p)) };
}

/**
 * Spending limit right now: the cap plus any LTIR relief during the season; in the
 * off-season teams may run up to 10% over, but must be compliant by opening night.
 */
export function spendingLimit(s: Season, t: Team) {
  const inSeason = s.phase === "regular" || s.phase === "playoffs";
  const c = capFor(contractYear(s)).ceiling;
  return inSeason ? c + ltirRelief(s, t.id) : c * 1.1;
}

export function capRoom(s: Season, t: Team) {
  const inSeason = s.phase === "regular" || s.phase === "playoffs";
  return spendingLimit(s, t) - (inSeason ? payroll(t) : nextPayroll(t));
}

/** Total LTIR relief a team is using. */
export function ltirRelief(s: Season, teamId: string) {
  return Object.values(s.ltir ?? {}).filter((x) => x.teamId === teamId).reduce((a, x) => a + x.relief, 0);
}

/** Extra contract terms: a movement clause and performance bonuses. */
export interface Terms { clause?: ClauseKind | null; bonuses?: Bonus[] }

/** Eligibility checks for clauses and bonuses (CBA rules). */
export function checkTerms(s: Season, p: Player, years: number, terms: Terms): string | null {
  if (terms.clause && !clauseEligible(s, p, years)) return `${p.name} isn't eligible yet for a ${terms.clause === "MNTC" ? "modified no-trade" : terms.clause === "NMC" ? "no-movement" : "no-trade"} clause: clauses only apply in seasons when he's eligible for unrestricted free agency (27+ or 7 seasons). He's ${yearsToUfa(s, p)} season${yearsToUfa(s, p) > 1 ? "s" : ""} away, so the deal has to run longer than that.`;
  return checkBonuses(bonusEligibility(p, years), terms.bonuses ?? [], p);
}

/** Potential bonuses must fit in cap space plus the 7.5% performance-bonus cushion. */
function bonusCushionOk(s: Season, t: Team, salary: number, bonuses: Bonus[]) {
  if (!bonuses.length) return true;
  const { ceiling } = capFor(contractYear(s));
  const potential = allTeamPlayers(t).filter((p) => t.players.includes(p)).reduce((a, p) => a + maxBonuses(p.contract), 0) + bonuses.reduce((a, b) => a + b.amount, 0);
  return potential <= Math.max(0, capRoom(s, t) - salary) + BONUS_CUSHION * ceiling;
}

function applyTerms(s: Season, p: Player, c: { salary: number; years: number }, terms: Terms) {
  const k = terms.clause;
  const from = k ? clauseStart(s, p, c.years) : null;
  const later = from !== null && from > (s.phase === "regular" || s.phase === "playoffs" ? s.year : s.year + 1) ? { from } : {};
  p.contract = {
    salary: c.salary, years: c.years,
    ...(k ? { clause: k === "MNTC" ? { kind: k, list: pickList(p, s.teams.map((t) => t.id), s.year), ...later } : { kind: k, ...later } } : {}),
    ...(terms.bonuses?.length ? { bonuses: terms.bonuses.map((b) => ({ ...b })) } : {}),
  };
}

/** AI teams' version of a contract: clause by quality, games-played bonuses for 35+. */
function aiContract(s: Season, t: Team, p: Player, salary: number, years: number, salt: number) {
  const v = aiVeteranBonuses(s, p, salary);
  p.contract = { salary: v.salary, years, ...(v.bonuses ? { bonuses: v.bonuses } : {}) };
  const cl = aiClause(s, p, years, s.teams.map((x) => x.id).filter((id) => id !== t.id), salt);
  if (cl) p.contract.clause = cl;
}

export interface NegotiationResult { ok: boolean; message: string; counter?: { salary: number; years: number }; walked?: boolean }

/**
 * A player's answer to an offer. He has a preferred term; each year away from it raises
 * his price ~2.5%. Within 3% of his number he signs; otherwise he counters. Three
 * lowball offers (under 85% of his number) and he stops talking to you until next phase.
 */
export function respond(s: Season, teamId: string, p: Player, ask: { salary: number; years: number }, salary: number, years: number, maxYears: number, terms: Terms = {}): NegotiationResult {
  s.talks ??= {};
  const key = `${teamId}:${p.id}:${s.phase}`;
  const strikes = s.talks[key] ?? 0;
  if (strikes >= 3) return { ok: false, walked: true, message: `${p.name} has stopped negotiating with you for now.` };
  if (years < 1 || years > maxYears) return { ok: false, message: `Contracts here run 1 to ${maxYears} years.` };
  if (p.age >= 33 && years > 2 && ask.years <= 2) return { ok: false, message: `${p.name} is ${p.age}: teams won't go past 2 years, and neither will you.` };
  const { min, max } = capFor(contractYear(s));
  const termErr = checkTerms(s, p, years, terms);
  if (termErr) return { ok: false, message: termErr };
  const base = ask.salary * (1 + 0.025 * Math.abs(years - ask.years));
  const give = concessions(s, p, base, terms.bonuses ?? [], terms.clause ?? null, teamId, years);
  const need = Math.min(max, Math.max(min, Math.round((base - give) * 20) / 20));
  if (salary >= need * 0.97) return { ok: true, message: "" };
  if (salary < need * 0.85) s.talks[key] = strikes + 1;
  if ((s.talks[key] ?? 0) >= 3) return { ok: false, walked: true, message: `${p.name} is insulted and stops negotiating with you for now.` };
  return { ok: false, counter: { salary: need, years }, message: `${p.name} counters: $${need.toFixed(2)}M × ${years} year${years > 1 ? "s" : ""}.` };
}

/** Offer a free agent a contract. */
export function offerContract(s: Season, teamId: string, playerId: string, salary: number, years: number, terms: Terms = {}): NegotiationResult {
  const t = s.teams.find((x) => x.id === teamId)!;
  const p = s.freeAgents.find((x) => x.id === playerId);
  if (!p) return { ok: false, message: "He's no longer available." };
  if (activeCount(s, t) >= MAX_ACTIVE) return { ok: false, message: `Your active roster is full (${MAX_ACTIVE} healthy players). Send someone to the minors first.` };
  if (contractCount(t) >= CONTRACT_LIMIT) return { ok: false, message: `You're at the ${CONTRACT_LIMIT}-contract limit.` };
  if (salary > capRoom(s, t)) return { ok: false, message: `Not enough cap space ($${capRoom(s, t).toFixed(2)}M available${s.phase === "regular" || s.phase === "playoffs" ? "" : ", including the 10% off-season allowance"}).` };
  if (!bonusCushionOk(s, t, salary, terms.bonuses ?? [])) return { ok: false, message: "Those bonuses don't fit: potential bonuses can only exceed your cap space by the 7.5% bonus cushion." };
  const r = respond(s, teamId, p, faAsk(s, p, teamId), salary, years, 6, terms);
  if (r.ok) { sign(s, t, p, salary, years, terms); r.message = `${p.name} signs: ${years} yr at $${salary.toFixed(2)}M.`; }
  return r;
}

function sign(s: Season, t: Team, p: Player, salary: number, years: number, terms?: Terms) {
  s.freeAgents = s.freeAgents.filter((x) => x.id !== p.id);
  if (terms) applyTerms(s, p, { salary, years }, terms);
  else aiContract(s, t, p, salary, years, 2);
  salary = p.contract!.salary;
  if (p.signedYear === undefined) { p.signedAge = p.age; p.signedYear = contractYear(s); }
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
    // every team chases its top targets at each position; then each wanted player picks among
    // his suitors: veterans lean hard toward contenders, young players mostly go where they fit
    const offers = new Map<string, { t: Team; ask: { salary: number; years: number } }[]>();
    for (const t of teams) {
      if (t.players.length >= MAX_ACTIVE) continue;
      for (const g of ["G", "D", "F"]) {
        const have = t.players.filter((p) => group(p) === g).length;
        const worst = Math.min(...t.players.filter((p) => group(p) === g).map(overall), 99);
        const fa = s.freeAgents.filter((p) => group(p) === g && (have < NEED[g]! || overall(p) >= worst + 4))
          .map((p) => ({ p, ask: faAsk(s, p, t.id) }))
          .filter((x) => x.ask.salary <= capRoom(s, t) - (have < NEED[g]! ? 0 : 3))
          .sort((a, b) => (overall(b.p) - 38) / (b.ask.salary + 1.5) - (overall(a.p) - 38) / (a.ask.salary + 1.5));
        for (const x of fa.slice(0, 2)) {
          if (!offers.has(x.p.id)) offers.set(x.p.id, []);
          offers.get(x.p.id)!.push({ t, ask: x.ask });
        }
      }
    }
    const signedThisPass = new Map<string, Set<string>>();
    const wanted = s.freeAgents.filter((p) => offers.has(p.id)).sort((a, b) => overall(b) - overall(a));
    for (const p of wanted) {
      const suitors = offers.get(p.id)!.filter(({ t, ask }) => t.players.length < MAX_ACTIVE && ask.salary <= capRoom(s, t)
        && !signedThisPass.get(t.id)?.has(group(p)));
      if (!suitors.length) continue;
      const w = winWeight(p);
      const appeal = (x: { t: Team; ask: { salary: number } }) => 2.2 * w * winAppeal(s, x.t.id) + 0.4 * (1 - w) * winAppeal(s, x.t.id)
        + 0.15 * x.ask.salary + rng.normal(0, 0.5);
      const best = suitors.map((x) => ({ x, v: appeal(x) })).reduce((a, b) => (b.v > a.v ? b : a)).x;
      sign(s, best.t, p, best.ask.salary, best.ask.years);
      if (!signedThisPass.has(best.t.id)) signedThisPass.set(best.t.id, new Set());
      signedThisPass.get(best.t.id)!.add(group(p));
    }
  }
  for (const t of teams) {
    // promote prospects who are better than the worst player at their position
    for (const r of [...(t.reserves ?? [])].sort((a, b) => overall(b) - overall(a))) {
      const same = t.players.filter((p) => group(p) === group(r));
      const movable = same.filter((p) => clauseActive(s, p)?.kind !== "NMC");
      const worst = movable.reduce((w, p) => (overall(p) < overall(w) ? p : w), movable[0]!);
      if (r.age >= 20 && worst && overall(r) >= overall(worst) + 3) {
        r.contract ??= makeElc(s, r, contractYear(s));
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
    const spare = t.players.filter((p) => p.contract?.clause?.kind !== "NMC" && t.players.filter((x) => group(x) === group(p)).length > MIN[group(p)]!);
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
      if (farm) { t.reserves!.splice(t.reserves!.indexOf(farm), 1); farm.contract ??= makeElc(s, farm, contractYear(s)); t.players.push(farm); continue; }
      const p = makePlayer(rng, g === "G" ? "G" : g === "D" ? "D" : rng.pick(["C", "LW", "RW"] as Position[]), 40, newId(s, "x"), rng.int(23, 30));
      p.contract = { salary: capFor(contractYear(s)).min, years: 1 };
      t.players.push(p);
      if (t.id === s.userTeamId) addNews(s, `${t.abbrev} sign depth player ${p.name} to fill out the roster`, "signing", t.id);
    }
  }
}

export function finishFreeAgency(s: Season, autoUser = false) {
  settleRfas(s);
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
  applyTuning(s.settings);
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
  developPool(s, rng);
  leagueOffseason(s);
  recentre(s);
  computeMarket(s);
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
      if (p.ratingPot) for (const k of ["shooting", "passing", "skating", "defense", "physical", "faceoffs"]) if (p.ratingPot[k] !== undefined) p.ratingPot[k] = adj(p.ratingPot[k]!, dSk);
      if (p.potential) p.potential = adj(p.potential, dSk);
    } else if (p.goalie) {
      p.goalie.goaltending = adj(p.goalie.goaltending, dG); p.goalie.rebound = adj(p.goalie.rebound, dG);
      if (p.ratingPot) for (const k of ["goaltending", "rebound"]) if (p.ratingPot[k] !== undefined) p.ratingPot[k] = adj(p.ratingPot[k]!, dG);
      if (p.potential) p.potential = adj(p.potential, dG);
    }
    if (p.ratingPot) syncPotential(p);
    else if (p.potential !== undefined) p.potential = Math.max(p.potential, overall(p));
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
  const me = s.teams.find((t) => t.id === s.userTeamId)!;
  const over = nextPayroll(me) - capFor(s.year + 1).ceiling;
  if (over > 0.001) throw new Error(`You're $${over.toFixed(2)}M over next season's cap. The 10% off-season allowance ends on opening night: trade, send down or buy out players first.`);
  s.year++;
  s.schedule = buildSchedule(s.teams, rngFor(s, 5), `${s.year}-`);
  s.dayCount = Math.max(...s.schedule.map((g) => g.day)) + 1;
  s.games84 = true;
  s.tradeDeadlineDay = TRADE_DEADLINE_DAY;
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
  startLeagueSeason(s);
  computeMarket(s);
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
    const salary = p.contract?.salary ?? capFor(contractYear(s)).elc;
    if (salary > capRoom(s, t)) return "Not enough cap space to call him up.";
    if (!p.contract && contractCount(t) >= CONTRACT_LIMIT) return `Signing him would exceed the ${CONTRACT_LIMIT}-contract limit.`;
    p.contract ??= makeElc(s, p, contractYear(s));
    t.reserves.splice(t.reserves.indexOf(p), 1);
    t.players.push(p);
    addNews(s, `${t.abbrev} call up ${p.name}`, "signing", t.id);
  } else {
    const p = t.players.find((x) => x.id === playerId);
    if (!p) return "Not on the active roster.";
    if (clauseActive(s, p)?.kind === "NMC") return `${p.name} has a no-movement clause: he can't be sent to the minors or put on waivers without his consent, and he won't give it.`;
    const g = group(p);
    if (t.players.filter((x) => group(x) === g).length <= (g === "F" ? 12 : g === "D" ? 6 : 2)) return "You'd be left without enough players at that position.";
    t.players.splice(t.players.indexOf(p), 1);
    t.lineup = repairLineup(t.lineup, t.players, new Set(Object.keys(s.injuries)));
    const gpNow = Object.values(s.results).filter((g) => g.home.skaters[p.id] || g.away.skaters[p.id] || (g.home.goalies[p.id]?.toi ?? 0) > 0 || (g.away.goalies[p.id]?.toi ?? 0) > 0).length;
    if (!waiverExempt(s, p, gpNow)) {
      const claimer = waiverClaim(s, t, p);
      if (claimer) {
        claimer.players.push(p);
        addNews(s, `${claimer.abbrev} claim ${p.name} off waivers from ${t.abbrev}`, "signing", t.id);
        tryActivateLtir(s);
        return `${p.name} wasn't waiver-exempt and was claimed by ${claimer.name}.`;
      }
      t.reserves.push(p);
      addNews(s, `${p.name} clears waivers and is assigned to ${t.abbrev}'s minor-league team`, "signing", t.id);
      tryActivateLtir(s);
      return `${p.name} cleared waivers and was sent down.`;
    }
    t.reserves.push(p);
    addNews(s, `${t.abbrev} send ${p.name} to the minors`, "signing", t.id);
  }
  tryActivateLtir(s);
  return null;
}

/**
 * Waivers: teams pick in reverse order of the standings; a team claims if he'd be one of
 * its better players at the position and it has the cap room, roster spot and contract slot.
 */
export function waiverClaim(s: Season, from: Team, p: Player): Team | null {
  const table = standings(s);
  const order = [...table].reverse().map((r) => r.team).filter((t) => t.id !== from.id && t.id !== s.userTeamId);
  const rng = rngFor(s, 11 + s.currentDay);
  for (const t of order) {
    const same = t.players.filter((x) => group(x) === group(p)).map(overall).sort((a, b) => a - b);
    const better = overall(p) >= (same[Math.floor(same.length / 3)] ?? 0);
    if (better && capRoom(s, t) >= (p.contract?.salary ?? 0) && activeCount(s, t) < MAX_ACTIVE && contractCount(t) < CONTRACT_LIMIT && rng.chance(0.7)) return t;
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
    // CBA buyout: under 26 he's paid 1/3 of what's left, 26+ 2/3, spread over twice the term
    const share = p.age < 26 ? 1 / 6 : 1 / 3;
    (t.deadCap ??= []).push({ playerName: p.name, amount: Math.round(p.contract.salary * share * 100) / 100, years: p.contract.years * 2 });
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
