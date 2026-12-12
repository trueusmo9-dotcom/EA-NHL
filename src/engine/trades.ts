// Trades between the user's team and an AI team. The AI values players with its own
// scouts' view of potential, weighs contracts (cheap good players are worth more),
// values draft picks by round, year and how bad the original team is, and wants a
// small premium to say yes.

import { overall } from "./ratings.js";
import { askingSalary, capFor, playerValue, scoutedPotential } from "./players.js";
import { addNews, payroll, standings, type Season } from "./season.js";
import { activeCount, contractYear, MAX_ACTIVE, nextPayroll } from "./offseason.js";
import type { DraftPick, Player, Team } from "./types.js";

export type Asset = { kind: "player"; id: string } | { kind: "pick"; pick: DraftPick };

const ROUND_VALUE = [12, 5, 3, 2, 1.4, 1, 0.7];

const teamOf = (s: Season, id: string) => s.teams.find((t) => t.id === id)!;
const findPlayer = (t: Team, id: string) => [...t.players, ...(t.reserves ?? [])].find((p) => p.id === id);
const samePick = (a: DraftPick, b: DraftPick) => a.year === b.year && a.round === b.round && a.originalTeamId === b.originalTeamId;

export function tradeWindow(s: Season): string | null {
  if (s.phase === "playoffs") return "Trades are frozen during the playoffs.";
  if (s.phase === "regular" && s.currentDay > s.tradeDeadlineDay) return "The trade deadline has passed. Trading reopens after the playoffs.";
  return null;
}

/** Value of one asset to `teamId`. */
export function assetValue(s: Season, teamId: string, a: Asset, owner: Team): number {
  const team = teamOf(s, teamId);
  if (a.kind === "player") {
    const p = findPlayer(owner, a.id)!;
    const pot = scoutedPotential(p, teamId, team.staff?.scout.rating ?? 50);
    let v = playerValue(p, pot);
    // contract: paying less than market is worth something, overpaying costs
    if (p.contract) {
      const surplus = askingSalary(p, contractYear(s), s.market) - p.contract.salary;
      v += surplus * Math.min(3, Math.max(1, p.contract.years)) * 0.9;
    }
    return Math.max(0.5, v);
  }
  const { pick } = a;
  const table = standings(s);
  const rank = table.findIndex((r) => r.team.id === pick.originalTeamId); // 0 = best team
  const badness = s.phase === "regular" || s.phase === "playoffs" || pick.year > s.year ? 0.6 + 1.0 * (rank / (table.length - 1)) : 1;
  const yearsOut = Math.max(0, pick.year - s.year);
  const base = ROUND_VALUE[pick.round - 1] ?? 1;
  return base * (pick.round === 1 ? badness : 1) * 0.88 ** yearsOut;
}

export interface TradeEval {
  ok: boolean;
  /** Value the AI receives / gives up. */
  get: number; give: number;
  message: string;
}

/** `give` = assets the user sends, `get` = assets the user receives from `partnerId`. */
export function evaluateTrade(s: Season, partnerId: string, give: Asset[], get: Asset[]): TradeEval {
  const user = teamOf(s, s.userTeamId), ai = teamOf(s, partnerId);
  const window = tradeWindow(s);
  const valIn = give.reduce((sum, a) => sum + assetValue(s, partnerId, a, user), 0);
  const valOut = get.reduce((sum, a) => sum + assetValue(s, partnerId, a, ai), 0);
  const fail = (message: string): TradeEval => ({ ok: false, get: valIn, give: valOut, message });
  if (window) return fail(window);
  if (!give.length || !get.length) return fail("Add something on both sides.");

  // rosters and cap after the deal
  const players = (t: Team, list: Asset[]) => list.filter((a) => a.kind === "player").map((a) => findPlayer(t, (a as { id: string }).id)!);
  const outU = players(user, give), outA = players(ai, get);
  const activeAfter = (t: Team, out: Player[], inn: Player[]) => activeCount(s, t) - out.filter((p) => t.players.includes(p) && !s.injuries[p.id]).length + inn.filter((p) => !s.injuries[p.id]).length;
  if (activeAfter(user, outU, outA) > MAX_ACTIVE) return fail(`That would put you over ${MAX_ACTIVE} active players. Send someone to the minors first.`);
  const inSeason = s.phase === "regular" || s.phase === "playoffs";
  const pay = (t: Team) => (inSeason ? payroll(t) : nextPayroll(t));
  // only active-roster salaries count; minor-leaguers move to the other team's minors
  const sal = (ps: Player[], t: Team) => ps.filter((p) => t.players.includes(p)).reduce((x, p) => x + (p.contract?.salary ?? 0), 0);
  const ceiling = capFor(contractYear(s)).ceiling;
  const userAfter = pay(user) - sal(outU, user) + sal(outA, ai);
  const aiAfter = pay(ai) - sal(outA, ai) + sal(outU, user);
  if (userAfter > ceiling) return fail(`You'd be $${(userAfter - ceiling).toFixed(2)}M over the cap.`);
  if (aiAfter > ceiling) return fail(`${ai.abbrev} can't fit the salary: they'd be $${(aiAfter - ceiling).toFixed(2)}M over the cap.`);
  const goalies = (t: Team, out: Player[], inn: Player[]) => t.players.filter((p) => p.goalie && !out.includes(p)).length + inn.filter((p) => p.goalie).length;
  if (goalies(ai, outA, outU) < 2) return fail(`${ai.abbrev} won't trade away a goalie without getting one back.`);
  if (goalies(user, outU, outA) < 2 && !(user.reserves ?? []).some((p) => p.goalie)) return fail("You'd be left with fewer than two goalies.");

  const need = valOut * 1.1 + 1;
  if (valIn >= need) return { ok: true, get: valIn, give: valOut, message: `${ai.abbrev} would accept this trade.` };
  const gap = need - valIn;
  const msg = gap < 3 ? "Close. They want a little more." : gap < 10 ? "They want more value back." : "Not even close for them.";
  return { ok: false, get: valIn, give: valOut, message: msg };
}

export function executeTrade(s: Season, partnerId: string, give: Asset[], get: Asset[]): TradeEval {
  const ev = evaluateTrade(s, partnerId, give, get);
  if (!ev.ok) return ev;
  const user = teamOf(s, s.userTeamId), ai = teamOf(s, partnerId);
  const move = (from: Team, to: Team, list: Asset[]) => {
    const names: string[] = [];
    for (const a of list) {
      if (a.kind === "player") {
        const p = findPlayer(from, a.id)!;
        const active = from.players.includes(p);
        from.players = from.players.filter((x) => x.id !== p.id);
        from.reserves = (from.reserves ?? []).filter((x) => x.id !== p.id);
        (active ? to.players : (to.reserves ??= [])).push(p);
        names.push(`${p.name} (${p.position}, ${overall(p)})`);
      } else {
        from.picks = (from.picks ?? []).filter((x) => !samePick(x, a.pick));
        (to.picks ??= []).push(a.pick);
        names.push(`${a.pick.year} round-${a.pick.round} pick${a.pick.originalTeamId !== from.id ? ` (from ${teamOf(s, a.pick.originalTeamId).abbrev})` : ""}`);
      }
    }
    return names;
  };
  const sent = move(user, ai, give), got = move(ai, user, get);
  // keep the AI under the active roster limit
  while (ai.players.length > MAX_ACTIVE) {
    const worst = ai.players.reduce((w, p) => (playerValue(p) < playerValue(w) ? p : w));
    ai.players.splice(ai.players.indexOf(worst), 1);
    (ai.reserves ??= []).push(worst);
  }
  addNews(s, `Trade: ${user.abbrev} send ${sent.join(", ")} to ${ai.abbrev} for ${got.join(", ")}`, "trade", user.id);
  return ev;
}
