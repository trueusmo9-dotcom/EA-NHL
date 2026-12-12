// Front-office screens: contracts & minors, free agents, trades, the draft, coaching staff.

import { useMemo, useState, type ReactNode } from "react";
import {
  acceptOffer, arbitrationEligible, capFor, capRoom, compLabel, contractCount, CONTRACT_LIMIT, contractYear, declineOffer,
  draftPlayer, draftScore, evaluateTrade, executeTrade, expiring, faAsk, hireStaff, isUFA, ltirRelief,
  MAX_ACTIVE, moveRoster, nextPayroll, offerContract, offerSheetComp, overall, payroll, releasePlayer, resignAsk, resignPlayer,
  resolveOfferSheet, ROLE_NAMES, scoutedPotential, activeCount, setQualified, spendingLimit, STAFF_BUDGET, staffCost,
  teamMode, tradeWindow, tryActivateLtir, userOfferSheet, waiverExempt,
  BONUS_LABEL, bonusChance, bonusEligibility, bonusText, CLAUSE_LABEL, CLAUSE_VALUE, clauseActive, clauseEligible, clauseStart, clauseText, yearsToUfa, maxBonuses,
  SCHEDULE_A_EACH, type Bonus, type BonusKind, type ClauseKind, type Terms,
  type Asset, type DraftPick, type NegotiationResult, type Player, type Staff as StaffT, type StaffRole, type Team,, gmAggression, gmStyle } from "../engine/index.js";
import type { Ctx } from "./App";
import { seasonLabel } from "./App";
import { PLink, Rating, SortTable, type Col } from "./views";

const money = (m: number) => `$${m.toFixed(2)}M`;
const inSeason = (ctx: Ctx) => ctx.season.phase === "regular" || ctx.season.phase === "playoffs";

function useUser(ctx: Ctx) {
  const team = ctx.teams.get(ctx.season.userTeamId)!;
  const scout = team.staff?.scout.rating ?? 50;
  const pot = (p: Player) => scoutedPotential(p, team.id, scout);
  return { team, pot };
}

function Msg({ text }: { text: string }) {
  return <p className={`msg ${text ? "" : "note"}`} role="status">{text}</p>;
}

function CapBar({ ctx, team }: { ctx: Ctx; team: Team }) {
  const { ceiling, floor } = capFor(contractYear(ctx.season));
  const pay = inSeason(ctx) ? payroll(team) : nextPayroll(team);
  const limit = spendingLimit(ctx.season, team);
  const relief = inSeason(ctx) ? ltirRelief(ctx.season, team.id) : 0;
  const pct = Math.min(100, (pay / Math.max(ceiling, limit)) * 100);
  const contracts = contractCount(team);
  return (
    <div className="card capcard">
      <div className="kf">
        <div><b>{money(pay)}</b><span>Payroll {inSeason(ctx) ? "this season" : `for ${seasonLabel(contractYear(ctx.season))}`}</span></div>
        <div><b style={{ color: limit - pay < 0 ? "var(--red)" : undefined }}>{money(limit - pay)}</b><span>{relief > 0 ? `Cap space incl. ${money(relief)} LTIR relief` : inSeason(ctx) ? "Cap space" : "Space (10% summer overage allowed)"}</span></div>
        <div><b>{money(ceiling)}</b><span>Ceiling (floor {money(floor)})</span></div>
        <div><b style={{ color: contracts > CONTRACT_LIMIT ? "var(--red)" : undefined }}>{contracts}/{CONTRACT_LIMIT}</b><span>Contracts</span></div>
        <div><b>{activeCount(ctx.season, team)}/{MAX_ACTIVE}</b><span>Active roster{team.players.length > activeCount(ctx.season, team) ? ` (+${team.players.length - activeCount(ctx.season, team)} on IR)` : ""}</span></div>
      </div>
      <div className="capline" aria-hidden="true"><span style={{ width: `${pct}%` }} /><i style={{ left: `${(floor / ceiling) * 100}%` }} /></div>
      {!inSeason(ctx) && pay > ceiling && <p className="note" style={{ margin: "6px 0 0", color: "var(--red)" }}>You're {money(pay - ceiling)} over next season's cap. That's allowed in the summer, but you must be under it by opening night.</p>}
      {(team.deadCap ?? []).length > 0 && <p className="note" style={{ margin: "6px 0 0" }}>Dead cap: {team.deadCap!.map((d) => `${d.playerName} ${money(d.amount)} × ${d.years} yr`).join(" · ")}</p>}
    </div>
  );
}

// ----------------------------------------------------------- contract terms

const SK_BONUS: BonusKind[] = ["goals", "assists", "points", "gp", "pm", "blocks", "award", "cup"];
const G_BONUS: BonusKind[] = ["wins", "svpct", "shutouts", "gp", "award", "cup"];
const DEFAULT_TARGET: Record<BonusKind, number> = { goals: 20, assists: 30, points: 50, gp: 50, pm: 10, blocks: 80, wins: 25, svpct: 910, shutouts: 3, award: 1, cup: 1 };

/** Clause and bonus controls for an offer, with what each is worth to the player. */
export function TermsEditor({ ctx, p, years, terms, set }: { ctx: Ctx; p: Player; years: number; terms: Terms; set: (t: Terms) => void }) {
  const { season } = ctx;
  const canClause = clauseEligible(season, p, years);
  const from = clauseStart(season, p, years);
  const later = from !== null && from > (season.phase === "regular" || season.phase === "playoffs" ? season.year : season.year + 1);
  const elig = bonusEligibility(p, years);
  const bonuses = terms.bonuses ?? [];
  const kinds = p.goalie ? G_BONUS : SK_BONUS;
  const setB = (i: number, b: Partial<Bonus>) => set({ ...terms, bonuses: bonuses.map((x, j) => (j === i ? { ...x, ...b } : x)) });
  const ev = bonuses.reduce((a, b) => a + b.amount * bonusChance(season, p, b, season.userTeamId), 0);
  return (
    <div className="terms">
      <label>Clause <select value={terms.clause ?? ""} disabled={!canClause} onChange={(e) => set({ ...terms, clause: (e.target.value || null) as ClauseKind | null })}
        title={canClause ? "" : "Only players eligible for unrestricted free agency (27+ or 7 seasons) can have a movement clause."}>
        <option value="">None</option>
        {(["MNTC", "NTC", "NMC"] as ClauseKind[]).map((k) => <option key={k} value={k}>{CLAUSE_LABEL[k]} (−{(CLAUSE_VALUE[k] * 100).toFixed(1)}% salary)</option>)}
      </select></label>
      {!canClause && <span className="note">No clause on a {years}-year deal: he's {yearsToUfa(season, p)} season{yearsToUfa(season, p) > 1 ? "s" : ""} from UFA eligibility. Make the deal longer and a clause can start then.</span>}
      {canClause && later && terms.clause && <span className="note">The clause starts in {from! - 1}-{String(from).slice(2)}, his first UFA-eligible season, so he values it less. If he's traded before then, it's dropped.</span>}
      {elig ? (
        <div className="bonuses">
          {bonuses.map((b, i) => (
            <span key={i} className="brow">
              <select value={b.kind} onChange={(e) => { const k = e.target.value as BonusKind; setB(i, { kind: k, target: DEFAULT_TARGET[k] }); }} aria-label="Bonus type">
                {kinds.map((k) => <option key={k} value={k}>{BONUS_LABEL[k]}</option>)}
              </select>
              {b.kind !== "award" && b.kind !== "cup" && <input type="number" value={b.target} style={{ width: 70 }} aria-label="Target" onChange={(e) => setB(i, { target: Number(e.target.value) })} />}
              <input type="number" step="0.05" min={0.05} value={b.amount} style={{ width: 70 }} aria-label="Bonus $M" onChange={(e) => setB(i, { amount: Number(e.target.value) })} />
              <span className="note">{Math.round(100 * bonusChance(season, p, b, season.userTeamId))}% likely</span>
              <button onClick={() => set({ ...terms, bonuses: bonuses.filter((_, j) => j !== i) })} aria-label="Remove bonus">✕</button>
            </span>
          ))}
          {bonuses.length < 4 && <button onClick={() => set({ ...terms, bonuses: [...bonuses, { kind: p.goalie ? "wins" : "gp", target: DEFAULT_TARGET[p.goalie ? "wins" : "gp"], amount: elig === "elc" ? SCHEDULE_A_EACH : 0.5 }] })}>+ Bonus</button>}
          <span className="note">{elig === "35+" ? "35+ contract" : "Injury-eligible (100+ days on IR last season, 1-year deal)"}: bonuses don't count on the cap unless earned.{bonuses.length ? ` Expected payout $${ev.toFixed(2)}M; he knocks about $${(ev * 0.85).toFixed(2)}M off his ask for them.` : ""}</span>
        </div>
      ) : <span className="note">No bonuses: only entry-level deals, players 35+ and one-year deals after 100+ days on IR can have them.</span>}
    </div>
  );
}

const ContractTags = ({ p }: { p: Player }) => (
  <>{p.contract?.clause && <span className="tag" title={CLAUSE_LABEL[p.contract.clause.kind]}>{clauseText(p.contract.clause)}</span>}
    {(p.contract?.bonuses?.length ?? 0) > 0 && <span className="tag" title={p.contract!.bonuses!.map(bonusText).join("\n")}>+${maxBonuses(p.contract).toFixed(2)}M bonuses</span>}
    {p.contract?.next && <span className="tag" title="Extension already signed: starts when this deal ends">Ext. ${p.contract.next.salary.toFixed(2)}M × {p.contract.next.years}</span>}</>
);

// ----------------------------------------------------------------- contracts

export function Contracts({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const { team, pot } = useUser(ctx);
  const [msg, setMsg] = useState("");
  const [terms, setTerms] = useState<Record<string, { salary: number; years: number; extra?: Terms }>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [talk, setTalk] = useState<Record<string, NegotiationResult>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const act = async (fn: () => string | null, ok: string) => {
    const err = fn();
    setMsg(err ?? ok);
    if (!err) await ctx.commit();
  };
  const exp = ["resign", "freeagency"].includes(season.phase) ? expiring(team) : [];
  const negotiate = async (p: Player, salary: number, years: number, extra: Terms = {}) => {
    const r = resignPlayer(season, team.id, p.id, salary, years, extra);
    setTalk({ ...talk, [p.id]: r });
    setMsg(r.message);
    if (r.counter) setTerms({ ...terms, [p.id]: { ...r.counter, extra } });
    if (r.ok) await ctx.commit();
  };
  const sheets = (season.offerSheets ?? []).filter((x) => x.teamId === team.id);
  const myLtir = Object.entries(season.ltir ?? {}).filter(([, x]) => x.teamId === team.id);
  const findP = (id: string) => [...team.players, ...(team.reserves ?? [])].find((p) => p.id === id);
  const expIds = new Set(exp.map((p) => p.id));

  const cols = (minors: boolean): Col<Player>[] => [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <><PLink id={p.id} name={p.name} />{season.injuries[p.id] && <span className="tag bad">INJ</span>}{expIds.has(p.id) && <span className="tag bad">Expiring</span>}{p.contract?.elc && <span className="tag">ELC</span>}<ContractTags p={p} /></> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
    { key: "sal", label: "Salary", get: (p) => p.contract?.salary ?? 0, show: (p) => (p.contract ? money(p.contract.salary) : <span className="note">Unsigned pick</span>) },
    { key: "yrs", label: "Years", get: (p) => p.contract?.years ?? 0, show: (p) => (p.contract ? (p.contract.years <= 0 ? "Expired" : p.contract.years) : "–") },
    ...(minors ? [] : [{ key: "wv", label: "Waivers", l: true, get: (p: Player) => (waiverExempt(season, p, ctx.stats.skaters.get(p.id)?.gp ?? ctx.stats.goalies.get(p.id)?.gp ?? 0) ? 0 : 1), show: (p: Player) => (waiverExempt(season, p, ctx.stats.skaters.get(p.id)?.gp ?? ctx.stats.goalies.get(p.id)?.gp ?? 0) ? <span className="note">Exempt</span> : "Required") }]),
    {
      key: "act", label: "", get: () => 0, show: (p) => (
        <span className="acts">
          {minors
            ? <button onClick={() => act(() => moveRoster(season, p.id, true), `${p.name} called up.`)}>{p.contract ? "Call up" : "Sign & call up"}</button>
            : <button onClick={() => act(() => moveRoster(season, p.id, false), `${p.name} sent to the minors.`)}>Send down</button>}
          {p.contract && (confirmId === p.id
            ? <button className="danger" onClick={() => { setConfirmId(null); act(() => releasePlayer(season, p.id), `${p.name} released.`); }}>Confirm release</button>
            : <button onClick={() => { setConfirmId(p.id); setMsg(`Releasing ${p.name}${p.contract!.years > 0 && team.players.includes(p) ? ` leaves ${money(p.contract!.salary * (p.age < 26 ? 1 / 3 : 2 / 3) / 2)} of dead cap a year for ${p.contract!.years * 2} years` : ""}. Click Confirm release to go ahead.`); }}>Release</button>)}
        </span>
      ),
    },
  ];

  return (
    <>
      <h2>Contracts</h2>
      <CapBar ctx={ctx} team={team} />
      <Msg text={msg} />

      {sheets.map((sh) => {
        const p = findP(sh.playerId);
        const bidder = ctx.teams.get(sh.fromTeamId)!;
        if (!p) return null;
        return (
          <div key={sh.playerId} className="card alert">
            <b>Offer sheet: {bidder.name} signed {p.name} ({overall(p)} OVR) to {money(sh.salary)} × {sh.years}.</b>
            <p className="note">Match to keep him at those terms, or let him go and receive {compLabel(sh.comp)}. Cap space if you match: {money(capRoom(season, team) - sh.salary)}.</p>
            <span className="acts">
              <button className="go" disabled={capRoom(season, team) < sh.salary} onClick={() => act(() => { resolveOfferSheet(season, sh, true); return null; }, `You matched. ${p.name} stays.`)}>Match</button>
              <button onClick={() => act(() => { resolveOfferSheet(season, sh, false); return null; }, `${p.name} leaves for ${bidder.abbrev}; you get ${compLabel(sh.comp)}.`)}>Take the picks</button>
            </span>
          </div>
        );
      })}

      {exp.length > 0 && (
        <section className="card" style={{ marginBottom: 20 }}>
          <h3>{season.phase === "resign" ? "Re-sign your players" : "Unsigned restricted free agents"}</h3>
          <p className="note">
            {season.phase === "resign"
              ? "UFAs (27+, or 7 pro seasons) walk if you don't re-sign them. For RFAs, tick Qualify to keep their rights with a qualifying offer; unsigned qualified RFAs can get offer sheets from other teams, and at the end of free agency take the QO or, if eligible, an arbitration award."
              : "These RFAs are still yours. Sign them before the season or they take the qualifying offer (or an arbitration award)."}
            {" "}Make an offer: within about 3% of what he wants he signs, otherwise he counters. Lowball him three times and he stops talking.
          </p>
          <div className="scroll"><table>
            <thead><tr><th className="l">Player</th><th>Age</th><th>OVR</th><th>Status</th><th>Wants</th><th>Your offer ($M)</th><th>Years</th><th></th><th className="l">Response</th></tr></thead>
            <tbody>{exp.map((p) => {
              const ask = resignAsk(season, p);
              const t = terms[p.id] ?? { salary: ask.salary, years: Math.min(7, ask.years) };
              const rfa = season.rfa?.[p.id];
              const r = talk[p.id];
              return [
                <tr key={p.id}>
                  <td className="l"><PLink id={p.id} name={p.name} /> <span className="note">{p.position}</span></td>
                  <td>{p.age}</td><td><Rating v={overall(p)} /></td>
                  <td>{rfa
                    ? <label className="note" title={`Qualifying offer: ${money(rfa.qo)} for 1 year`}>
                        RFA{arbitrationEligible(season, p) ? " · arb" : ""}{" "}
                        {season.phase === "resign" ? <><input type="checkbox" checked={rfa.qualified} onChange={async (e) => { setQualified(season, p.id, e.target.checked); await ctx.commit(); }} /> Qualify ({money(rfa.qo)})</> : `QO ${money(rfa.qo)}`}
                      </label>
                    : <span className="tag">{isUFA(season, p) ? "UFA" : "RFA"}</span>}</td>
                  <td>{money(ask.salary)} × {ask.years}</td>
                  <td><input type="number" step="0.05" min={capFor(contractYear(season)).min} style={{ width: 80 }} value={t.salary} aria-label={`Salary offer for ${p.name}`}
                    onChange={(e) => setTerms({ ...terms, [p.id]: { ...t, salary: Number(e.target.value) } })} /></td>
                  <td><select value={t.years} onChange={(e) => setTerms({ ...terms, [p.id]: { ...t, years: Number(e.target.value) } })} aria-label={`Years for ${p.name}`}>
                    {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select></td>
                  <td><span className="acts">
                    <button disabled={r?.walked} onClick={() => negotiate(p, t.salary, t.years, t.extra)}>Offer</button>
                    {r?.counter && !r.ok && <button className="go" onClick={() => negotiate(p, r.counter!.salary, r.counter!.years, t.extra)}>Accept counter</button>}
                    <button onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>{t.extra?.clause || t.extra?.bonuses?.length ? "Terms ✓" : "Terms"}</button>
                  </span></td>
                  <td className="l note" style={{ maxWidth: 260 }}>{r ? r.message : ""}</td>
                </tr>,
                open === p.id && <tr key={`${p.id}-t`}><td colSpan={9} className="l"><TermsEditor ctx={ctx} p={p} years={t.years} terms={t.extra ?? {}} set={(x) => setTerms({ ...terms, [p.id]: { ...t, extra: x } })} /></td></tr>
              ];
            })}</tbody>
          </table></div>
        </section>
      )}

      {myLtir.length > 0 && (
        <section className="card" style={{ marginBottom: 20 }}>
          <h3>Long-term injured reserve</h3>
          <p className="note">Players out 10+ games and 24+ days. Relief lets you spend past the cap by his cap hit (capped at the league-average salary unless he's out for the season) minus the space you had when he went on. To activate a healed player you must be cap-compliant without his relief.</p>
          <table><thead><tr><th className="l">Player</th><th>Cap hit</th><th>Relief</th><th className="l">Status</th><th></th></tr></thead>
            <tbody>{myLtir.map(([id, x]) => {
              const p = findP(id);
              const inj = season.injuries[id];
              return (
                <tr key={id}>
                  <td className="l">{p ? <PLink id={id} name={p.name} /> : id}</td>
                  <td>{p?.contract ? money(p.contract.salary) : "–"}</td><td>{money(x.relief)}</td>
                  <td className="l">{inj ? `Out ~${inj.daysLeft} days${x.full ? " (season)" : ""}` : <span style={{ color: "var(--red)" }}>Healthy: clear {money(Math.max(0, payroll(team) - (spendingLimit(season, team) - x.relief)))} to activate</span>}</td>
                  <td>{!inj && <button onClick={() => act(() => { tryActivateLtir(season); return season.ltir[id] ? "Still not cap-compliant." : null; }, `${p?.name} activated.`)}>Activate</button>}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </section>
      )}

      {(() => {
        const rep = season.bonusReport?.find((r) => r.teamId === team.id);
        const potential = team.players.reduce((a, p) => a + maxBonuses(p.contract), 0);
        if (!rep?.payouts.length && potential === 0) return null;
        return (
          <section className="card" style={{ marginBottom: 20 }}>
            <h3>Performance bonuses</h3>
            <p className="note">Bonuses aren't in a cap hit. Earned bonuses are added to the season's cap at the end of the year, and whatever takes you over the ceiling becomes a bonus overage on next season's cap. During the season potential bonuses may exceed your cap space by up to a 7.5% cushion.</p>
            <p>Potential bonuses on your roster: <b>{money(potential)}</b> (cushion {money(0.075 * capFor(contractYear(season)).ceiling)})</p>
            {rep && rep.payouts.length > 0 && <>
              <p>Last season you paid <b>{money(rep.earned)}</b> in bonuses{rep.overage > 0 ? <>, and <b style={{ color: "var(--red)" }}>{money(rep.overage)}</b> carried over as an overage charge.</> : ", all of it under the cap."}</p>
              <ul className="note">{rep.payouts.map((x) => <li key={x.playerId}>{x.name}: {money(x.earned)} ({x.items.join("; ")})</li>)}</ul>
            </>}
          </section>
        );
      })()}

      <h3>Active roster</h3>
      <SortTable rows={team.players} cols={cols(false)} initial="sal" rowKey={(p) => p.id} />
      <h3 style={{ marginTop: 24 }}>Minors &amp; unsigned draft picks</h3>
      <p className="note">Minor-league salaries don't count against the cap. Calling up an unsigned pick signs him to an entry-level deal (3 years if 18–21, 2 if 22–23, else 1). Sending down a player who isn't waiver-exempt puts him on waivers, and another team may claim him. Releasing a signed player costs a buyout: a third of what's left (two thirds if he's 26+) spread over twice the remaining years.</p>
      {(team.reserves ?? []).length ? <SortTable rows={team.reserves ?? []} cols={cols(true)} initial="pot" rowKey={(p) => p.id} /> : <p className="note">Nobody in the minors.</p>}
      <h3 style={{ marginTop: 24 }}>Draft picks</h3>
      <Picks ctx={ctx} team={team} />
    </>
  );
}

function Picks({ ctx, team }: { ctx: Ctx; team: Team }) {
  const ab = (id: string) => ctx.teams.get(id)!.abbrev;
  const picks = [...(team.picks ?? [])].sort((a, b) => a.year - b.year || a.round - b.round);
  const years = [...new Set(picks.map((p) => p.year))];
  return (
    <div className="picks">
      {years.map((y) => (
        <div key={y}><b>{y} draft</b>
          <span>{picks.filter((p) => p.year === y).map((p) => `R${p.round}${p.originalTeamId !== team.id ? ` (${ab(p.originalTeamId)})` : ""}`).join(" · ") || "None"}</span>
        </div>
      ))}
    </div>
  );
}

// --------------------------------------------------------------- free agents

export function FreeAgents({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const { team, pot } = useUser(ctx);
  const [pos, setPos] = useState("all");
  const [offer, setOffer] = useState<{ id: string; salary: number; years: number; sheet?: boolean; extra?: Terms } | null>(null);
  const [reply, setReply] = useState<NegotiationResult | null>(null);
  const [msg, setMsg] = useState("");
  const open = ["freeagency", "preseason", "regular"].includes(season.phase);
  const list = season.freeAgents.filter((p) => pos === "all" || (pos === "F" ? p.position !== "D" && p.position !== "G" : p.position === pos));

  const submit = async (o = offer) => {
    if (!o) return;
    const r = o.sheet ? userOfferSheet(season, o.id, o.salary, o.years) : offerContract(season, team.id, o.id, o.salary, o.years, o.extra ?? {});
    setReply(r);
    setMsg(r.message);
    if (r.counter) setOffer({ ...o, ...r.counter });
    // A matched offer sheet is final too (it's not ok for you, but it's done).
    if (r.ok || (o.sheet && !r.counter && !r.walked && /match/.test(r.message))) { setOffer(null); setReply(null); await ctx.commit(); }
  };
  const rfas = Object.entries(season.rfa ?? {}).filter(([, r]) => r.qualified && r.teamId !== team.id)
    .map(([id, r]) => ({ r, p: ctx.players.get(id) })).filter((x): x is { r: typeof x.r; p: NonNullable<typeof x.p> } => !!x.p && !(x.p.contract && x.p.contract.years > 0));
  const { ceiling } = capFor(contractYear(season));

  const cols: Col<Player>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
    { key: "last", label: "Last team", l: true, get: (p) => (p.lastTeamId ? ctx.teams.get(p.lastTeamId)?.abbrev ?? "" : "") },
    { key: "ask", label: "Asks", get: (p) => faAsk(season, p, team.id).salary, show: (p) => { const a = faAsk(season, p, team.id); return `${money(a.salary)} × ${a.years}`; } },
    { key: "act", label: "", get: () => 0, show: (p) => <button disabled={!open} onClick={() => { const a = faAsk(season, p, team.id); setOffer({ id: p.id, salary: a.salary, years: Math.min(6, a.years) }); setReply(null); setMsg(""); }}>Offer</button> },
  ];

  return (
    <>
      <h2>Free agents</h2>
      <CapBar ctx={ctx} team={team} />
      <p className="note">{open ? "Offer close to what a player asks and he signs; otherwise he counters. A movement clause (27+ or 7 seasons) or bonuses (35+) lower his price. Free-agent deals max out at 6 years, re-signings at 7. Lowball him three times and he walks away. Players ask good teams for a little less." : "Free agency opens after the draft and re-signing. You can still browse the pool."}</p>
      {offer && (() => {
        const p = offer.sheet ? ctx.players.get(offer.id) : season.freeAgents.find((x) => x.id === offer.id);
        if (!p || (offer.sheet && !season.rfa?.[offer.id])) return null; // signed elsewhere since the form was opened
        return (
          <div className="card offer">
            <b>{offer.sheet ? `Offer sheet to ${p.name} (${ctx.teams.get(season.rfa![offer.id]!.teamId)!.abbrev} RFA)` : `Offer to ${p.name}`}</b>
            <label>Salary ($M/yr) <input type="number" step="0.05" min={capFor(contractYear(season)).min} value={offer.salary} onChange={(e) => setOffer({ ...offer, salary: Number(e.target.value) })} /></label>
            <label>Years <select value={offer.years} onChange={(e) => setOffer({ ...offer, years: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select></label>
            <button className="go" disabled={reply?.walked} onClick={() => submit()}>Send offer</button>
            <button onClick={() => { setOffer(null); setReply(null); }}>Cancel</button>
            <span className="note">Cap space: {money(capRoom(season, team))}{offer.sheet ? ` · compensation if they don't match: ${compLabel(offerSheetComp(offer.salary, ceiling))}` : ""}</span>
            {!offer.sheet && <TermsEditor ctx={ctx} p={p} years={offer.years} terms={offer.extra ?? {}} set={(x) => setOffer({ ...offer, extra: x })} />}
            {reply?.counter && !reply.ok && <p className="note" style={{ width: "100%", margin: "6px 0 0" }}>He countered at {money(reply.counter.salary)} × {reply.counter.years}; the form now holds his counter. Send it to accept.</p>}
          </div>
        );
      })()}
      <Msg text={msg} />
      {rfas.length > 0 && (
        <section className="card" style={{ marginBottom: 16 }}>
          <h3>Restricted free agents (offer sheets)</h3>
          <p className="note">Other teams' qualified RFAs. Sign one to an offer sheet: his team can match, or let him go and take draft picks from you based on the salary. You must own those picks.</p>
          <div className="scroll"><table>
            <thead><tr><th className="l">Player</th><th className="l">Team</th><th>Age</th><th>OVR</th><th>QO</th><th>Asks</th><th></th></tr></thead>
            <tbody>{rfas.sort((a, b) => overall(b.p) - overall(a.p)).slice(0, 40).map(({ r, p }) => {
              const a = resignAsk(season, p);
              return (
                <tr key={p.id}>
                  <td className="l"><PLink id={p.id} name={p.name} /> <span className="note">{p.position}</span></td>
                  <td className="l">{ctx.teams.get(r.teamId)!.abbrev}</td><td>{p.age}</td><td><Rating v={overall(p)} /></td>
                  <td>{money(r.qo)}</td><td>{money(a.salary * 1.05)}</td>
                  <td><button disabled={season.phase !== "freeagency"} onClick={() => { setOffer({ id: p.id, salary: Math.round(a.salary * 1.05 * 20) / 20, years: Math.min(7, a.years), sheet: true }); setReply(null); setMsg(""); }}>Offer sheet</button></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>
      )}
      <div className="bar">
        <select value={pos} onChange={(e) => setPos(e.target.value)} aria-label="Position">
          {[["all", "All positions"], ["F", "Forwards"], ["C", "Centres"], ["LW", "Left wings"], ["RW", "Right wings"], ["D", "Defence"], ["G", "Goalies"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="note">{list.length} players</span>
      </div>
      <SortTable rows={list} cols={cols} initial="ovr" rowKey={(p) => p.id} limit={150} />
    </>
  );
}

// -------------------------------------------------------------------- trades

const MODE_TEXT = { contender: "contending: they value proven players now", rebuilding: "rebuilding: they value youth and picks", neutral: "neither buying nor selling" } as const;

/** Trade offers AI GMs have sent you. */
export function Offers({ ctx, compact }: { ctx: Ctx; compact?: boolean }) {
  const { season, teams, players } = ctx;
  const [msg, setMsg] = useState("");
  const offers = season.offers ?? [];
  if (!offers.length) return compact ? null : <p className="note">No trade offers right now. AI teams call when they're buying or selling, more often near the deadline.</p>;
  const desc = (a: Asset) => {
    if (a.kind === "pick") return `${a.pick.year} round ${a.pick.round} pick${a.pick.originalTeamId ? ` (${teams.get(a.pick.originalTeamId)!.abbrev})` : ""}`;
    const p = players.get(a.id);
    return p ? `${p.name} (${p.position}, ${p.age}, ${overall(p)} OVR${p.contract ? `, ${money(p.contract.salary)}×${p.contract.years}` : ""})` : "?";
  };
  const link = (a: Asset) => (a.kind === "player" && players.get(a.id) ? <PLink id={a.id} name={desc(a)} /> : desc(a));
  return (
    <section style={{ marginBottom: 16 }}>
      {!compact && <h3>Offers for you</h3>}
      {offers.map((o) => (
        <div key={o.id} className="card alert">
          <b>{teams.get(o.teamId)!.name}</b> <span className="note">{o.note}{o.expires >= 0 ? ` Expires after day ${o.expires + 1}.` : ""}</span>
          <div className="offercols">
            <div><span className="note">You get</span><ul>{o.give.map((a, i) => <li key={i}>{link(a)}</li>)}</ul></div>
            <div><span className="note">You give</span><ul>{o.get.map((a, i) => <li key={i}>{link(a)}</li>)}</ul></div>
          </div>
          <span className="acts">
            <button className="go" disabled={ctx.busy} onClick={async () => { const err = acceptOffer(season, o.id); setMsg(err ?? "Trade done."); await ctx.commit(); }}>Accept</button>
            <button onClick={async () => { declineOffer(season, o.id); setMsg("Declined."); await ctx.commit(); }}>Decline</button>
          </span>
        </div>
      ))}
      {msg && <p className="msg" role="status">{msg}</p>}
    </section>
  );
}

export function Trades({ ctx }: { ctx: Ctx }) {
  const { season, teams } = ctx;
  const { team, pot } = useUser(ctx);
  const others = season.teams.filter((t) => t.id !== team.id);
  const [pid, setPid] = useState(others[0]!.id);
  const [give, setGive] = useState<Asset[]>([]);
  const [get, setGet] = useState<Asset[]>([]);
  const [msg, setMsg] = useState("");
  const partner = teams.get(pid)!;
  const key = (a: Asset) => (a.kind === "player" ? a.id : `${a.pick.year}-${a.pick.round}-${a.pick.originalTeamId}`);
  const toggle = (list: Asset[], set: (x: Asset[]) => void, a: Asset) => set(list.some((x) => key(x) === key(a)) ? list.filter((x) => key(x) !== key(a)) : [...list, a]);
  const ev = useMemo(() => evaluateTrade(season, pid, give, get), [season, pid, give, get, ctx.version]); // eslint-disable-line react-hooks/exhaustive-deps
  const closed = tradeWindow(season);

  const side = (t: Team, list: Asset[], set: (x: Asset[]) => void, mine: boolean) => {
    const row = (p: Player, minors: boolean) => {
      const a: Asset = { kind: "player", id: p.id };
      const on = list.some((x) => key(x) === key(a));
      return (
        <label key={p.id} className={`trow ${on ? "on" : ""}`}>
          <input type="checkbox" checked={on} onChange={() => toggle(list, set, a)} />
          <span className="tn">{p.name} <span className="note">{p.position} · {p.age}{minors ? " · minors" : ""}</span>{(() => { const c = clauseActive(season, p); return c && <span className="tag" title={`${CLAUSE_LABEL[c.kind]}: he must agree to the trade`}>{c.kind === "MNTC" && !(c.list ?? []).includes(mine ? pid : season.userTeamId) ? "M-NTC (ok)" : clauseText(c)}</span>; })()}</span>
          <Rating v={overall(p)} />
          <span className="note" title="Potential (your scouts)">P{pot(p)}</span>
          <span className="note">{p.contract ? `${money(p.contract.salary)}×${p.contract.years}` : "unsigned"}</span>
        </label>
      );
    };
    const pickRow = (pk: DraftPick) => {
      const a: Asset = { kind: "pick", pick: pk };
      const on = list.some((x) => key(x) === key(a));
      return (
        <label key={key(a)} className={`trow ${on ? "on" : ""}`}>
          <input type="checkbox" checked={on} onChange={() => toggle(list, set, a)} />
          <span className="tn">{pk.year} round {pk.round} pick{pk.originalTeamId !== t.id ? ` (${teams.get(pk.originalTeamId)!.abbrev})` : ""}</span>
        </label>
      );
    };
    return (
      <div className="card tside">
        <h3>{mine ? `You give (${t.abbrev})` : `You get (${t.abbrev})`}</h3>
        <div className="tlist">
          {[...t.players].sort((a, b) => overall(b) - overall(a)).map((p) => row(p, false))}
          {[...(t.reserves ?? [])].sort((a, b) => overall(b) - overall(a)).map((p) => row(p, true))}
          {[...(t.picks ?? [])].sort((a, b) => a.year - b.year || a.round - b.round).map(pickRow)}
        </div>
      </div>
    );
  };

  const ratio = ev.give > 0 ? Math.min(1.5, ev.get / (ev.give * 1.1 + 1)) : 0;
  return (
    <>
      <h2>Trades</h2>
      {closed && <div className="banner">{closed}</div>}
      <Offers ctx={ctx} />
      <div className="bar">
        <span className="note">{partner.abbrev} are {MODE_TEXT[teamMode(season, pid)]} · GM trade style: {gmStyle(gmAggression(season, pid))} ({gmAggression(season, pid)})</span>
        <label>Trade with <select value={pid} onChange={(e) => { setPid(e.target.value); setGet([]); setMsg(""); }}>
          {others.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        <button className="go" disabled={!ev.ok} onClick={async () => {
          const r = executeTrade(season, pid, give, get);
          setMsg(r.ok ? "Trade completed." : r.message);
          if (r.ok) { setGive([]); setGet([]); await ctx.commit(); }
        }}>Propose trade</button>
      </div>
      <div className="meter" aria-label="Their interest">
        <span style={{ width: `${(ratio / 1.5) * 100}%`, background: ev.ok ? "var(--win)" : ratio > 0.8 ? "#d89b00" : "var(--red)" }} />
        <i style={{ left: `${100 / 1.5}%` }} />
      </div>
      <Msg text={msg || (give.length || get.length ? ev.message : "Pick players, prospects or picks on both sides. The bar shows how close their GM is to saying yes.")} />
      <div className="lgrid">
        {side(team, give, setGive, true)}
        {side(partner, get, setGet, false)}
      </div>
      {season.phase === "regular" && <p className="note">Trade deadline: {`day ${season.tradeDeadlineDay + 1}`}. AI GMs value young players by their own scouts' read on potential, and like cheap contracts.</p>}
    </>
  );
}

// --------------------------------------------------------------------- draft

export function Draft({ ctx }: { ctx: Ctx }) {
  const { season, teams, players } = ctx;
  const { team, pot } = useUser(ctx);
  const [msg, setMsg] = useState("");
  const d = season.draft;

  if (!d || season.phase !== "draft") {
    // most recent draft from players' draft records
    const lastYear = Math.max(0, ...[...players.values()].map((p) => p.draft?.year ?? 0));
    const drafted = [...players.values()].filter((p) => p.draft?.year === lastYear).sort((a, b) => a.draft!.pick - b.draft!.pick);
    return (
      <>
        <h2>Draft</h2>
        <p className="note">The draft happens after the playoffs: an NHL-style lottery for non-playoff teams, then 7 rounds. Your head scout's rating decides how accurate your potential estimates are.</p>
        <h3>Your picks</h3>
        <Picks ctx={ctx} team={team} />
        {drafted.length > 0 && <>
          <h3 style={{ marginTop: 24 }}>{lastYear} draft results</h3>
          <SortTable rows={drafted} rowKey={(p) => p.id} cols={[
            { key: "pick", label: "#", l: true, get: (p) => p.draft!.pick, asc: true },
            { key: "rd", label: "Rd", get: (p) => p.draft!.round },
            { key: "team", label: "Team", l: true, get: (p) => teams.get(p.draft!.teamId)?.abbrev ?? "" },
            { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
            { key: "pos", label: "Pos", l: true, get: (p) => p.position },
            { key: "age", label: "Age", get: (p) => p.age },
            { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
            { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
            { key: "now", label: "Now with", l: true, get: (p) => (p.teamId === "ret" ? "Retired" : p.teamId === "fa" ? "Free agent" : teams.get(p.teamId)?.abbrev ?? "") },
          ]} rowClass={(p) => (p.draft!.teamId === team.id ? "you" : "")} />
        </>}
      </>
    );
  }

  const slot = d.order[d.current];
  const onClock = slot?.teamId === team.id;
  const ranked = [...d.prospects].sort((a, b) => draftScore(season, b, team.id) - draftScore(season, a, team.id));
  const mine = d.order.filter((x) => x.teamId === team.id);
  const recent = d.order.slice(Math.max(0, d.current - 12), d.current).reverse();
  const P = (id: string) => players.get(id);

  return (
    <>
      <h2>{d.year} draft</h2>
      <p className="note">Lottery: {d.lottery.map((l) => `${teams.get(l.teamId)!.abbrev} jumped from #${l.from} to #${l.to}`).join(" · ")}</p>
      <div className={`card clock ${onClock ? "yours" : ""}`}>
        {slot ? <><b>{onClock ? "You're on the clock" : `On the clock: ${teams.get(slot.teamId)!.name}`}</b> <span>Round {slot.round}, pick {slot.pick}{slot.originalTeamId !== slot.teamId ? ` (from ${teams.get(slot.originalTeamId)!.abbrev})` : ""}</span></>
          : <b>The draft is complete. Continue to re-signing when you're ready.</b>}
      </div>
      <Msg text={msg} />
      <div className="lgrid">
        <section className="card">
          <h3>Best available (your scouts' ranking)</h3>
          <p className="note">Head scout rating {team.staff?.scout.rating ?? 50}: POT is his estimate and can be off, especially for weaker scouts. OVR is today's ability.</p>
          <SortTable rows={ranked.slice(0, 80)} rowKey={(p) => p.id} cols={[
            { key: "rank", label: "#", l: true, get: (p) => ranked.indexOf(p) + 1, asc: true },
            { key: "name", label: "Prospect", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
            { key: "pos", label: "Pos", l: true, get: (p) => p.position },
            { key: "age", label: "Age", get: (p) => p.age },
            { key: "club", label: "Plays for", l: true, get: (p) => p.club?.team ?? "", show: (p) => { const lg = p.club ? season.leagues?.[p.club.league] : undefined; const t = lg?.teams.find((x) => x.id === p.club!.team); return t ? <span className="note">{t.name} ({lg!.short})</span> : <span className="note">–</span>; } },
            { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
            { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
            { key: "act", label: "", get: () => 0, show: (p) => <button disabled={!onClock || ctx.busy} onClick={async () => { draftPlayer(season, p.id); setMsg(`You drafted ${p.name}.`); await ctx.commit(); }}>Draft</button> },
          ]} />
        </section>
        <section>
          <div className="card" style={{ marginBottom: 20 }}>
            <h3>Your picks</h3>
            {mine.map((x) => (
              <p key={x.pick} style={{ margin: "4px 0" }}>
                <b>#{x.pick}</b> <span className="note">R{x.round}</span> {x.playerId ? <PLink id={x.playerId} name={P(x.playerId)?.name ?? ""} /> : <span className="note">{x.pick - 1 < d.current ? "" : "to come"}</span>}
              </p>
            ))}
            {!mine.length && <p className="note">You traded away all your picks this year.</p>}
          </div>
          <div className="card">
            <h3>Latest picks</h3>
            {recent.map((x) => (
              <p key={x.pick} style={{ margin: "4px 0" }}><b>#{x.pick}</b> {teams.get(x.teamId)!.abbrev}: {x.playerId && <PLink id={x.playerId} name={P(x.playerId)?.name ?? ""} />} <span className="note">{P(x.playerId!)?.position}</span></p>
            ))}
            {!recent.length && <p className="note">No picks yet.</p>}
          </div>
        </section>
      </div>
    </>
  );
}

// --------------------------------------------------------------------- staff

const EFFECTS: Record<StaffRole, string> = {
  coach: "Better coaches generate more shots for and allow fewer against.",
  dev: "Speeds up young skaters' growth and slows veterans' decline each summer.",
  goalie: "Helps your goalies stop more shots and develop faster.",
  scout: "Makes potential estimates for prospects and other teams' players more accurate.",
};

export function Staff({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const { team } = useUser(ctx);
  const [msg, setMsg] = useState("");
  const staff = team.staff!;
  const open = !inSeason(ctx);
  const card = (s: StaffT, extra?: ReactNode) => (
    <div className="card" key={s.id}>
      <span className="note">{ROLE_NAMES[s.role]}</span>
      <h3 style={{ margin: "2px 0 8px" }}>{s.name}</h3>
      <div className="rbar"><span>Rating</span><span className="track"><span style={{ width: `${s.rating}%`, background: `hsl(${Math.max(0, Math.min(130, ((s.rating - 35) / 45) * 130))} 60% 45%)` }} /></span><b>{s.rating}</b></div>
      <p className="note" style={{ margin: "6px 0" }}>Age {s.age} · {money(s.salary)}/yr</p>
      <p style={{ margin: 0, fontSize: 14 }}>{EFFECTS[s.role]}</p>
      {extra}
    </div>
  );
  return (
    <>
      <h2>Coaching staff</h2>
      <p className="note">Staff spending: {money(staffCost(staff))} of a {money(STAFF_BUDGET)} budget (separate from the salary cap). {open ? "You can hire replacements now." : "Hiring opens after the playoffs."}</p>
      <Msg text={msg} />
      <div className="grid">{(["coach", "dev", "goalie", "scout"] as StaffRole[]).map((r) => card(staff[r]))}</div>
      <h3 style={{ marginTop: 24 }}>Available to hire</h3>
      <div className="grid">
        {(["coach", "dev", "goalie", "scout"] as StaffRole[]).map((r) => (
          <div className="card" key={r}>
            <h3>{ROLE_NAMES[r]}</h3>
            <table><tbody>{season.staffPool.filter((s) => s.role === r).sort((a, b) => b.rating - a.rating).map((s) => (
              <tr key={s.id}>
                <td className="l">{s.name} <span className="note">{s.age}</span></td><td><Rating v={s.rating} /></td><td>{money(s.salary)}</td>
                <td><button disabled={!open} onClick={async () => { const e = hireStaff(season, s.id); setMsg(e ?? `${s.name} hired.`); if (!e) await ctx.commit(); }}>Hire</button></td>
              </tr>
            ))}</tbody></table>
          </div>
        ))}
      </div>
    </>
  );
}
