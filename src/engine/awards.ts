// End-of-season awards, decided from regular-season (and playoff) stats.

import { playerStats, standings, type Award, type Season } from "./season.js";
import type { Player } from "./types.js";

export const AWARD_INFO: Record<string, string> = {
  "Hart Trophy": "Most valuable player",
  "Art Ross Trophy": "Most points",
  "Rocket Richard Trophy": "Most goals",
  "Vezina Trophy": "Best goalie",
  "Norris Trophy": "Best defenceman",
  "Calder Trophy": "Best rookie",
  "Selke Trophy": "Best defensive forward",
  "Lady Byng Trophy": "Sportsmanship and skill",
  "Conn Smythe Trophy": "Playoff MVP",
  "Jack Adams Award": "Coach of the year",
  "Presidents' Trophy": "Best regular-season record",
};

export function computeAwards(season: Season): Award[] {
  const { skaters, goalies } = playerStats(season, false);
  const po = playerStats(season, true);
  const table = standings(season);
  const pctOf = new Map(table.map((r) => [r.team.id, r.gp ? r.pts / (2 * r.gp) : 0.5]));
  const players = new Map<string, Player & { teamId: string }>();
  for (const t of season.teams) for (const p of [...t.players, ...(t.reserves ?? [])]) players.set(p.id, { ...p, teamId: t.id });
  const name = (id: string) => players.get(id)?.name ?? "?";
  const pos = (id: string) => players.get(id)?.position;
  const maxGp = Math.max(1, ...[...skaters.values()].map((s) => s.gp));
  const sk = [...skaters.values()].filter((s) => s.gp >= maxGp * 0.5);
  const gl = [...goalies.values()].filter((g) => g.gp >= maxGp * 0.4);
  const best = <T,>(arr: T[], score: (x: T) => number) => arr.reduce<T | undefined>((b, x) => (b === undefined || score(x) > score(b) ? x : b), undefined);
  const cf = (s: { cf: number; ca: number }) => (s.cf + s.ca ? (100 * s.cf) / (s.cf + s.ca) : 50);
  const gsax = (g: { xga: number; ga: number }) => g.xga - g.ga;
  const rookies = new Set<string>();
  const veterans = new Set(season.history.flatMap((h) => [...h.skaters, ...h.goalies].map((x) => x.playerId)));
  for (const id of players.keys()) if (!veterans.has(id) && (players.get(id)!.age <= 23)) rookies.add(id);

  const out: Award[] = [];
  const give = (award: string, playerId: string | undefined, teamId: string, value: string, label?: string) => {
    out.push({ award, playerId, teamId, name: label ?? (playerId ? name(playerId) : teamId), value });
    const p = playerId && season.teams.flatMap((t) => [...t.players, ...(t.reserves ?? [])]).find((x) => x.id === playerId);
    if (p) (p.awards ??= []).push(`${season.year} ${award}`);
  };

  // Hart: best combination of production and team success; elite goalies qualify
  const hartSk = best(sk, (s) => s.pts + 25 * ((pctOf.get(s.teamId) ?? 0.5) - 0.5));
  const hartG = best(gl, (g) => gsax(g) * 1.4 + g.w * 0.5);
  if (hartSk && hartG && gsax(hartG) * 1.4 + hartG.w * 0.5 > hartSk.pts + 25 * ((pctOf.get(hartSk.teamId) ?? 0.5) - 0.5) + 15)
    give("Hart Trophy", hartG.playerId, hartG.teamId, `${(hartG.sv / hartG.sa).toFixed(3).replace(/^0/, "")} SV%, ${hartG.w} W`);
  else if (hartSk) give("Hart Trophy", hartSk.playerId, hartSk.teamId, `${hartSk.pts} points`);

  const ross = best([...skaters.values()], (s) => s.pts + s.g / 1000);
  if (ross) give("Art Ross Trophy", ross.playerId, ross.teamId, `${ross.pts} points`);
  const rocket = best([...skaters.values()], (s) => s.g + s.pts / 1000);
  if (rocket) give("Rocket Richard Trophy", rocket.playerId, rocket.teamId, `${rocket.g} goals`);
  const vez = best(gl, (g) => gsax(g) + g.w * 0.15);
  if (vez) give("Vezina Trophy", vez.playerId, vez.teamId, `${(vez.sv / vez.sa).toFixed(3).replace(/^0/, "")} SV%, ${gsax(vez).toFixed(1)} GSAx`);
  const norris = best(sk.filter((s) => pos(s.playerId) === "D"), (s) => s.pts + (cf(s) - 50) * 1.5 + s.pm * 0.4 + s.toi / s.gp / 300);
  if (norris) give("Norris Trophy", norris.playerId, norris.teamId, `${norris.pts} points, ${cf(norris).toFixed(1)} CF%`);
  const calderSk = best(sk.filter((s) => rookies.has(s.playerId)), (s) => s.pts);
  const calderG = best(gl.filter((g) => rookies.has(g.playerId)), (g) => gsax(g));
  if (calderG && (!calderSk || gsax(calderG) * 1.6 > calderSk.pts)) give("Calder Trophy", calderG.playerId, calderG.teamId, `${(calderG.sv / calderG.sa).toFixed(3).replace(/^0/, "")} SV%`);
  else if (calderSk) give("Calder Trophy", calderSk.playerId, calderSk.teamId, `${calderSk.pts} points`);
  const selke = best(sk.filter((s) => pos(s.playerId) !== "D"), (s) => (cf(s) - 50) * 2 + s.takeaways * 0.25 + s.pm * 0.6 + (s.fow + s.fol > 300 ? (100 * s.fow / (s.fow + s.fol) - 50) * 0.5 : 0) + s.pts * 0.1);
  if (selke) give("Selke Trophy", selke.playerId, selke.teamId, `${cf(selke).toFixed(1)} CF%, ${signed(selke.pm)}`);
  const byng = best(sk.filter((s) => s.pts >= 40), (s) => s.pts - s.pim * 2.5);
  if (byng) give("Lady Byng Trophy", byng.playerId, byng.teamId, `${byng.pts} points, ${byng.pim} PIM`);

  if (season.champion) {
    const champSk = best([...po.skaters.values()].filter((s) => s.teamId === season.champion), (s) => s.pts + s.gwg * 1.5);
    const champG = best([...po.goalies.values()].filter((g) => g.teamId === season.champion), (g) => gsax(g) * 1.6 + g.w);
    if (champG && (!champSk || gsax(champG) * 1.6 + champG.w > champSk.pts + champSk.gwg * 1.5 + 4))
      give("Conn Smythe Trophy", champG.playerId, champG.teamId, `${(champG.sv / champG.sa).toFixed(3).replace(/^0/, "")} SV% in the playoffs`);
    else if (champSk) give("Conn Smythe Trophy", champSk.playerId, champSk.teamId, `${champSk.pts} playoff points`);
  }

  // Jack Adams: biggest improvement on last season (or best record in year one)
  const prev = season.history[season.history.length - 1];
  const coachPick = best(table, (r) => r.pts - (prev?.standings.find((x) => x.teamId === r.team.id)?.pts ?? 82));
  if (coachPick) {
    const prevPts = prev?.standings.find((x) => x.teamId === coachPick.team.id)?.pts;
    give("Jack Adams Award", undefined, coachPick.team.id, prevPts !== undefined ? `${coachPick.pts} pts (${signed(coachPick.pts - prevPts)})` : `${coachPick.pts} points`,
      `${coachPick.team.staff?.coach.name ?? "Head coach"} (${coachPick.team.abbrev})`);
  }
  const pres = table[0];
  if (pres) give("Presidents' Trophy", undefined, pres.team.id, `${pres.pts} points`, pres.team.name);
  return out;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
