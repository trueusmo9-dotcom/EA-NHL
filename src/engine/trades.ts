// Trades: user ↔ AI, AI ↔ AI, and AI offers to the user.
//
// Every GM values players through its own scouts' read on potential, prefers cheap
// contracts, and values picks by round, year and how bad the original team is. On top
// of that each team has a mode from the standings:
//   contender  — pays for proven players now, cares less about picks and prospects
//   rebuilding — wants youth and picks, discounts veterans
// That difference in needs is what makes AI teams trade with each other.
//
// AI-to-AI deals (aiTradeAttempt):
//   buyers   — contenders (and, rarely, middling teams) chasing a proven player, paying with
//              prospects and picks; how often depends on each GM's trade aggressiveness
//   sellers  — rebuilding teams (and middling teams with depth to spare). Rebuilders protect
//              their good young players and lean toward moving veterans; middling teams don't
//              move their core. Nobody sells a player out of a contender.
//   big deals — stars and big packages are risky, so most GMs walk away from them

import { clauseActive, consentsToTrade } from "./clauses.js";
import { overall } from "./ratings.js";
import { askingSalary, hash01, playerValue, scoutedPotential } from "./players.js";
import { addNews, dailyHooks, payroll, standings, type Season, type TradeOffer } from "./season.js";
import { activeCount, contractYear, MAX_ACTIVE, nextPayroll, spendingLimit } from "./offseason.js";
import { CONTRACT_LIMIT, contractCount } from "./rules.js";
import { Rng } from "./rng.js";
import type { DraftPick, Player, Team } from "./types.js";

export type Asset = { kind: "player"; id: string } | { kind: "pick"; pick: DraftPick };

const ROUND_VALUE = [12, 5, 3, 2, 1.4, 1, 0.7];

const teamOf = (s: Season, id: string) => s.teams.find((t) => t.id === id)!;
const findPlayer = (t: Team, id: string) => [...t.players, ...(t.reserves ?? [])].find((p) => p.id === id);
const samePick = (a: DraftPick, b: DraftPick) => a.year === b.year && a.round === b.round && a.originalTeamId === b.originalTeamId;
const inSeason = (s: Season) => s.phase === "regular" || s.phase === "playoffs";

export function tradeWindow(s: Season): string | null {
  if (s.phase === "playoffs") return "Trades are frozen during the playoffs.";
  if (s.phase === "regular" && s.currentDay > s.tradeDeadlineDay) return "The trade deadline has passed. Trading reopens after the playoffs.";
  return null;
}

export type TeamMode = "contender" | "rebuilding" | "neutral";

/** Top ~third of the standings (or last season's, in the off-season) buy; bottom third sell. */
export function teamMode(s: Season, teamId: string): TeamMode {
  const ids = inSeason(s) && s.currentDay > 20
    ? standings(s).map((r) => r.team.id)
    : (s.history[s.history.length - 1]?.standings.map((r) => r.teamId) ?? standings(s).map((r) => r.team.id));
  const i = ids.indexOf(teamId), n = ids.length;
  return i < n * 0.33 ? "contender" : i >= n * 0.67 ? "rebuilding" : "neutral";
}

/** Value of one asset to `teamId`. */
export function assetValue(s: Season, teamId: string, a: Asset, owner: Team): number {
  const team = teamOf(s, teamId);
  const mode = teamMode(s, teamId);
  if (a.kind === "player") {
    const p = findPlayer(owner, a.id)!;
    const pot = scoutedPotential(p, teamId, team.staff?.scout.rating ?? 50);
    let v = playerValue(p, pot);
    if (p.contract) {
      const surplus = askingSalary(p, contractYear(s), s.market) - p.contract.salary;
      v += surplus * Math.min(3, Math.max(1, p.contract.years)) * 0.9;
    }
    if (mode === "contender") v *= p.age >= 25 && overall(p) >= 55 ? 1.25 : p.age <= 22 ? 0.85 : 1;
    if (mode === "rebuilding") v *= p.age >= 29 ? 0.7 : p.age <= 23 ? 1.2 : 1;
    return Math.max(0.5, v);
  }
  const { pick } = a;
  const table = standings(s);
  const rank = table.findIndex((r) => r.team.id === pick.originalTeamId);
  const badness = inSeason(s) || pick.year > s.year ? 0.6 + 1.0 * (rank / (table.length - 1)) : 1;
  const yearsOut = Math.max(0, pick.year - s.year);
  const base = ROUND_VALUE[pick.round - 1] ?? 1;
  const modeK = mode === "contender" ? 0.75 : mode === "rebuilding" ? 1.3 : 1;
  return base * (pick.round === 1 ? badness : 1) * 0.88 ** yearsOut * modeK;
}

const sum = (s: Season, teamId: string, list: Asset[], owner: Team) => list.reduce((x, a) => x + assetValue(s, teamId, a, owner), 0);

/** Roster, cap, goalie and contract-limit checks for both sides. Returns a reason, or null if legal. */
export function tradeConstraints(s: Season, aId: string, bId: string, aGives: Asset[], bGives: Asset[], youId?: string): string | null {
  const A = teamOf(s, aId), B = teamOf(s, bId);
  const players = (t: Team, list: Asset[]) => list.filter((x) => x.kind === "player").map((x) => findPlayer(t, (x as { id: string }).id)!).filter(Boolean);
  const outA = players(A, aGives), outB = players(B, bGives);
  const name = (t: Team) => (t.id === youId ? "You" : t.abbrev);
  const activeAfter = (t: Team, out: Player[], inn: Player[], from: Team) =>
    activeCount(s, t) - out.filter((p) => t.players.includes(p) && !s.injuries[p.id]).length + inn.filter((p) => from.players.includes(p) && !s.injuries[p.id]).length;
  for (const [t, out, inn, from] of [[A, outA, outB, B], [B, outB, outA, A]] as const) {
    if (activeAfter(t, out, inn, from) > MAX_ACTIVE) return `${name(t)} would be over ${MAX_ACTIVE} active players${t.id === youId ? ". Send someone to the minors first" : ""}.`;
    const contracts = contractCount(t) - out.filter((p) => p.contract).length + inn.filter((p) => p.contract).length;
    if (contracts > CONTRACT_LIMIT) return `${name(t)} would be over the ${CONTRACT_LIMIT}-contract limit.`;
  }
  const pay = (t: Team) => (inSeason(s) ? payroll(t) : nextPayroll(t));
  const sal = (ps: Player[], t: Team) => ps.filter((p) => t.players.includes(p)).reduce((x, p) => x + (p.contract?.salary ?? 0), 0);
  for (const [t, out, inn, from] of [[A, outA, outB, B], [B, outB, outA, A]] as const) {
    const after = pay(t) - sal(out, t) + sal(inn, from);
    const limit = spendingLimit(s, t);
    if (after > limit + 0.001 && after > pay(t)) return t.id === youId ? `You'd be $${(after - limit).toFixed(2)}M over the cap.` : `${t.abbrev} can't fit the salary: they'd be $${(after - limit).toFixed(2)}M over the cap.`;
  }
  const goalies = (t: Team, out: Player[], inn: Player[]) => t.players.filter((p) => p.goalie && !out.includes(p)).length + inn.filter((p) => p.goalie).length;
  for (const [t, out, inn] of [[A, outA, outB], [B, outB, outA]] as const) {
    if (goalies(t, out, inn) < 2 && !(t.reserves ?? []).some((p) => p.goalie && !out.includes(p))) return t.id === youId ? "You'd be left with fewer than two goalies." : `${t.abbrev} won't trade away a goalie without getting one back.`;
  }
  // movement clauses: the player has to agree to go
  const contender = (id: string) => teamMode(s, id) === "contender";
  for (const [from, to, out] of [[A, B, outA], [B, A, outB]] as const) {
    for (const p of out) {
      const c = clauseActive(s, p);
      if (c && !consentsToTrade(s, p, from.id, to.id, contender))
        return `${p.name} won't waive his ${c.kind === "MNTC" ? `modified no-trade clause (${to.abbrev} is on his list)` : c.kind === "NMC" ? "no-movement clause" : "no-trade clause"} to go to ${to.name}.`;
    }
  }
  return null;
}

export interface TradeEval { ok: boolean; get: number; give: number; message: string }

/** `give` = assets the user sends, `get` = assets the user receives from `partnerId`. */
export function evaluateTrade(s: Season, partnerId: string, give: Asset[], get: Asset[]): TradeEval {
  const user = teamOf(s, s.userTeamId), ai = teamOf(s, partnerId);
  const valIn = sum(s, partnerId, give, user), valOut = sum(s, partnerId, get, ai);
  const fail = (message: string): TradeEval => ({ ok: false, get: valIn, give: valOut, message });
  const window = tradeWindow(s);
  if (window) return fail(window);
  if (!give.length || !get.length) return fail("Add something on both sides.");
  const bad = tradeConstraints(s, user.id, ai.id, give, get, user.id);
  if (bad) return fail(bad);
  const need = valOut * 1.1 + 1;
  const mode = teamMode(s, partnerId);
  if (valIn >= need) return { ok: true, get: valIn, give: valOut, message: `${ai.abbrev} would accept this trade.` };
  const gap = need - valIn;
  const hint = mode === "contender" ? " They're contending and want help now." : mode === "rebuilding" ? " They're rebuilding: young players and picks appeal most." : "";
  return fail((gap < 3 ? "Close. They want a little more." : gap < 10 ? "They want more value back." : "Not even close for them.") + hint);
}

/** Moves the assets and writes the news. */
function transfer(s: Season, aId: string, bId: string, aGives: Asset[], bGives: Asset[]) {
  const A = teamOf(s, aId), B = teamOf(s, bId);
  const move = (from: Team, to: Team, list: Asset[]) => {
    const names: string[] = [];
    for (const a of list) {
      if (a.kind === "player") {
        const p = findPlayer(from, a.id);
        if (!p) continue;
        const active = from.players.includes(p);
        from.players = from.players.filter((x) => x.id !== p.id);
        from.reserves = (from.reserves ?? []).filter((x) => x.id !== p.id);
        (active ? to.players : (to.reserves ??= [])).push(p);
        if (s.injuries[p.id]) s.injuries[p.id]!.teamId = to.id;
        if (s.ltir?.[p.id]) s.ltir[p.id]!.teamId = to.id;
        // a clause that hasn't started yet is dropped when he's traded (CBA)
        if (p.contract?.clause && !clauseActive(s, p)) delete p.contract.clause;
        names.push(`${p.name} (${p.position}, ${overall(p)})`);
      } else {
        from.picks = (from.picks ?? []).filter((x) => !samePick(x, a.pick));
        (to.picks ??= []).push(a.pick);
        names.push(`${a.pick.year} round-${a.pick.round} pick${a.pick.originalTeamId !== from.id ? ` (from ${teamOf(s, a.pick.originalTeamId).abbrev})` : ""}`);
      }
    }
    return names;
  };
  const sent = move(A, B, aGives), got = move(B, A, bGives);
  for (const t of [A, B]) {
    while (t.id !== s.userTeamId && activeCount(s, t) > MAX_ACTIVE) {
      const worst = t.players.filter((p) => !s.injuries[p.id]).reduce((w, p) => (overall(p) < overall(w) ? p : w));
      t.players.splice(t.players.indexOf(worst), 1);
      (t.reserves ??= []).push(worst);
    }
  }
  addNews(s, `Trade: ${A.abbrev} send ${sent.join(", ")} to ${B.abbrev} for ${got.join(", ")}`, "trade", [A.id, B.id].includes(s.userTeamId) ? s.userTeamId : A.id);
}

export function executeTrade(s: Season, partnerId: string, give: Asset[], get: Asset[]): TradeEval {
  const ev = evaluateTrade(s, partnerId, give, get);
  if (!ev.ok) return ev;
  transfer(s, s.userTeamId, partnerId, give, get);
  return ev;
}

// ---------------------------------------------------------------- AI trading

/** Tradeable sweeteners a team will part with: picks, prospects, young depth. */
function sweeteners(s: Season, t: Team): Asset[] {
  const top = new Set([...t.players].sort((a, b) => overall(b) - overall(a)).slice(0, 9).map((p) => p.id));
  const players = [...t.players, ...(t.reserves ?? [])]
    .filter((p) => !top.has(p.id) && p.age <= 25 && !s.injuries[p.id] && !(p.goalie && t.players.filter((x) => x.goalie).length <= 2))
    .map((p) => ({ kind: "player" as const, id: p.id }));
  const picks = (t.picks ?? []).filter((p) => p.round <= 4 && p.year > (inSeason(s) ? s.year - 1 : s.year)).map((pick) => ({ kind: "pick" as const, pick }));
  return [...players, ...picks];
}

/** Builds a package from `payer`'s sweeteners worth at least `target` to `valuer`. */
function buildPackage(s: Season, payer: Team, valuer: string, target: number, rng: Rng, maxPieces = 4): Asset[] | null {
  const pool = sweeteners(s, payer).map((a) => ({ a, v: assetValue(s, valuer, a, payer) })).sort((x, y) => y.v - x.v);
  const out: Asset[] = [];
  let total = 0;
  const firstIdx = pool.findIndex((x) => x.v <= target * 1.15);
  const order = firstIdx >= 0 ? [pool[firstIdx]!, ...pool.filter((_, i) => i !== firstIdx)] : pool;
  for (const x of order) {
    if (total >= target || out.length >= maxPieces) break;
    if (rng.chance(0.15)) continue; // GMs don't always reach for the obvious piece
    out.push(x.a); total += x.v;
  }
  return total >= target ? out : null;
}

/** Each GM's appetite for trades, 0-100 (fixed per team and league). */
export function gmAggression(s: Season, teamId: string): number {
  return Math.round(15 + 75 * hash01(`${s.seed}:gm:${teamId}`));
}
export function gmStyle(v: number) {
  return v >= 70 ? "Aggressive" : v >= 50 ? "Active" : v >= 30 ? "Measured" : "Conservative";
}

/** One attempt at a deal between two AI teams: a buyer adds a proven player from a seller. */
export function aiTradeAttempt(s: Season, rng: Rng): boolean {
  const ai = s.teams.filter((t) => t.id !== s.userTeamId);
  const agg = (t: Team) => gmAggression(s, t.id) / 50;
  // buyers: mostly contenders; middling teams only now and then. Aggressive GMs call more.
  const buyerW = ai.map((t) => { const m = teamMode(s, t.id); return (m === "contender" ? 1 : m === "neutral" ? 0.2 : 0) * agg(t) ** 1.5; });
  if (!buyerW.some((w) => w > 0)) return false;
  const buyer = rng.weighted(ai, buyerW);
  const sellerW = ai.map((t) => { const m = teamMode(s, t.id); return t.id === buyer.id ? 0 : (m === "rebuilding" ? 1 : m === "neutral" ? 0.35 : 0) * agg(t); });
  if (!sellerW.some((w) => w > 0)) return false;
  const seller = rng.weighted(ai, sellerW);
  const sellerMode = teamMode(s, seller.id);
  const median = (t: Team, g: (p: Player) => boolean) => { const xs = t.players.filter(g).map(overall).sort((a, b) => a - b); return xs[Math.floor(xs.length / 2)] ?? 0; };
  const core = new Set([...seller.players].sort((a, b) => overall(b) - overall(a)).slice(0, 3).map((p) => p.id));
  const targets = seller.players.filter((p) => !s.injuries[p.id] && p.age >= 24 && p.contract && p.contract.years > 0
    && overall(p) >= median(buyer, (x) => (x.position === "D") === (p.position === "D") && !!x.goalie === !!p.goalie) + 2
    && !(p.goalie && seller.players.filter((x) => x.goalie).length <= 2)
    && !(sellerMode === "neutral" && core.has(p.id)));            // middling teams keep their core
  if (!targets.length) return false;
  // rebuilders keep their good young players (rarely move one) and lean toward veterans
  const targetW = targets.map((p) => sellerMode === "rebuilding"
    ? (p.age <= 25 ? 0.08 : p.age <= 27 ? 0.5 : p.age >= 30 ? 1.6 : 1)
    : (core.has(p.id) ? 0 : 1));
  if (!targetW.some((w) => w > 0)) return false;
  const target = rng.weighted(targets, targetW);
  // stars and big packages are risky: most GMs pass, the bold ones sometimes go for it
  const leagueRank = s.teams.flatMap((t) => t.players).filter((p) => !p.goalie === !target.goalie && overall(p) > overall(target)).length;
  const star = leagueRank < (target.goalie ? 6 : 40);
  if (star && !rng.chance(0.12 * agg(buyer) * agg(seller))) return false;
  const want: Asset[] = [{ kind: "player", id: target.id }];
  const sellerWants = assetValue(s, seller.id, want[0]!, seller) * 1.05;
  const pack = buildPackage(s, buyer, seller.id, sellerWants, rng);
  if (!pack) return false;
  if (pack.length >= 3 && !rng.chance(0.35 * agg(buyer))) return false;
  if (assetValue(s, buyer.id, want[0]!, seller) < sum(s, buyer.id, pack, buyer) * 0.95) return false;
  if (tradeConstraints(s, buyer.id, seller.id, pack, want)) return false;
  transfer(s, buyer.id, seller.id, pack, want);
  return true;
}

/** An AI team proposes a deal for one of your players. */
export function makeOfferToUser(s: Season, rng: Rng): TradeOffer | null {
  const me = teamOf(s, s.userTeamId);
  const them = rng.pick(s.teams.filter((t) => t.id !== me.id));
  const mode = teamMode(s, them.id);
  const cands = [...me.players, ...(me.reserves ?? [])].filter((p) => !s.injuries[p.id] && (p.contract || p.draft)
    && (mode === "rebuilding" ? p.age <= 24 : overall(p) >= 52)
    && !(p.goalie && me.players.filter((x) => x.goalie).length <= 2 && me.players.includes(p)));
  if (!cands.length) return null;
  const target = rng.pick(cands.sort((a, b) => playerValue(b) - playerValue(a)).slice(0, 10));
  const want: Asset[] = [{ kind: "player", id: target.id }];
  const yourView = assetValue(s, me.id, want[0]!, me);
  const pack = buildPackage(s, them, me.id, yourView * (0.95 + rng.next() * 0.2), rng, 3);
  if (!pack) return null;
  if (assetValue(s, them.id, want[0]!, me) < sum(s, them.id, pack, them) * 0.98) return null;
  if (tradeConstraints(s, them.id, me.id, pack, want, me.id)) return null;
  const why = mode === "contender" ? `${them.abbrev} are pushing for a playoff run and want ${target.name}.`
    : mode === "rebuilding" ? `${them.abbrev} are rebuilding and like ${target.name}'s upside.` : `${them.abbrev} have been asking about ${target.name}.`;
  return { id: `o${s.year}-${s.currentDay}-${rng.int(0, 1e6)}`, teamId: them.id, give: pack, get: want, expires: inSeason(s) ? s.currentDay + 10 : -1, note: why };
}

export function acceptOffer(s: Season, id: string): string | null {
  const o = (s.offers ?? []).find((x) => x.id === id);
  if (!o) return "That offer is gone.";
  const window = tradeWindow(s);
  if (window) return window;
  const me = teamOf(s, s.userTeamId), them = teamOf(s, o.teamId);
  const has = (t: Team, a: Asset) => (a.kind === "player" ? !!findPlayer(t, a.id) : (t.picks ?? []).some((p) => samePick(p, a.pick)));
  if (!o.get.every((a) => has(me, a)) || !o.give.every((a) => has(them, a))) { declineOffer(s, id); return "Things have changed since this offer was made; it's off the table."; }
  const bad = tradeConstraints(s, s.userTeamId, o.teamId, o.get, o.give, s.userTeamId);
  if (bad) return bad;
  transfer(s, s.userTeamId, o.teamId, o.get, o.give);
  s.offers = (s.offers ?? []).filter((x) => x.id !== id);
  return null;
}

export function declineOffer(s: Season, id: string) {
  s.offers = (s.offers ?? []).filter((x) => x.id !== id);
}

/** Daily: AI teams trade with each other (busier before the deadline) and sometimes call you. */
function dailyTrading(s: Season, rng: Rng) {
  s.offers = (s.offers ?? []).filter((o) => o.expires < 0 || o.expires >= s.currentDay);
  if (s.phase !== "regular" || s.currentDay > s.tradeDeadlineDay || s.currentDay < 10) return;
  // about one AI-to-AI trade a week in season (the slider scales it)
  const rate = s.settings?.aiTradeRate ?? 1;
  const deadlineRush = s.tradeDeadlineDay - s.currentDay <= 14 ? 1 : 0;
  if (rng.chance(Math.min(0.95, rate / 6))) for (let i = 0; i < 25 && !aiTradeAttempt(s, rng); i++);
  const offerRate = (s.settings?.aiOfferRate ?? 1) * (0.35 + (deadlineRush ? 0.25 : 0));
  if ((s.offers ?? []).length < 3 && rng.chance(Math.min(0.9, offerRate))) {
    const o = makeOfferToUser(s, rng);
    if (o) { (s.offers ??= []).push(o); addNews(s, `Trade offer from ${teamOf(s, o.teamId).name}: ${o.note}`, "trade", s.userTeamId); }
  }
}
dailyHooks.push(dailyTrading);

/**
 * Off-season trading (about two AI-to-AI deals a week): call after each off-season step with
 * the number of weeks it covers (draft ~2, re-signing ~1, free agency to camp ~10).
 */
export function offseasonTrading(s: Season, salt: number, weeks = 2) {
  const rng = new Rng((s.seed * 97 + s.year * 13 + salt) >>> 0);
  s.offers = [];
  const rate = s.settings?.aiTradeRate ?? 1;
  const target = Math.round(2 * weeks * rate * (0.8 + rng.next() * 0.4));
  for (let done = 0, tries = 0; done < target && tries < target * 25; tries++) if (aiTradeAttempt(s, rng)) done++;
  if (rng.chance(Math.min(0.95, 0.6 * (s.settings?.aiOfferRate ?? 1)))) {
    const o = makeOfferToUser(s, rng);
    if (o) { (s.offers ??= []).push(o); addNews(s, `Trade offer from ${teamOf(s, o.teamId).name}: ${o.note}`, "trade", s.userTeamId); }
  }
}
