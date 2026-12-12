// Front-office screens: contracts & minors, free agents, trades, the draft, coaching staff.

import { useMemo, useState, type ReactNode } from "react";
import {
  capFor, capRoom, contractYear, draftPlayer, draftScore, evaluateTrade, executeTrade, expiring, faAsk, hireStaff,
  MAX_ACTIVE, moveRoster, nextPayroll, offerContract, overall, payroll, releasePlayer, resignAsk, resignPlayer,
  ROLE_NAMES, scoutedPotential, activeCount, STAFF_BUDGET, staffCost, tradeWindow,
  type Asset, type DraftPick, type Player, type Staff as StaffT, type StaffRole, type Team,
} from "../engine/index.js";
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
  const pct = Math.min(100, (pay / ceiling) * 100);
  return (
    <div className="card capcard">
      <div className="kf">
        <div><b>{money(pay)}</b><span>Payroll {inSeason(ctx) ? "this season" : `for ${seasonLabel(contractYear(ctx.season))}`}</span></div>
        <div><b style={{ color: ceiling - pay < 0 ? "var(--red)" : undefined }}>{money(ceiling - pay)}</b><span>Cap space</span></div>
        <div><b>{money(ceiling)}</b><span>Ceiling (floor {money(floor)})</span></div>
        <div><b>{activeCount(ctx.season, team)}/{MAX_ACTIVE}</b><span>Active roster{team.players.length > activeCount(ctx.season, team) ? ` (+${team.players.length - activeCount(ctx.season, team)} on IR)` : ""}</span></div>
      </div>
      <div className="capline" aria-hidden="true"><span style={{ width: `${pct}%` }} /><i style={{ left: `${(floor / ceiling) * 100}%` }} /></div>
      {(team.deadCap ?? []).length > 0 && <p className="note" style={{ margin: "6px 0 0" }}>Dead cap: {team.deadCap!.map((d) => `${d.playerName} ${money(d.amount)} × ${d.years} yr`).join(" · ")}</p>}
    </div>
  );
}

// ----------------------------------------------------------------- contracts

export function Contracts({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const { team, pot } = useUser(ctx);
  const [msg, setMsg] = useState("");
  const [yrs, setYrs] = useState<Record<string, number>>({});
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const act = async (fn: () => string | null, ok: string) => {
    const err = fn();
    setMsg(err ?? ok);
    if (!err) await ctx.commit();
  };
  const exp = season.phase === "resign" ? expiring(team) : [];
  const expIds = new Set(exp.map((p) => p.id));

  const cols = (minors: boolean): Col<Player>[] => [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <><PLink id={p.id} name={p.name} />{season.injuries[p.id] && <span className="tag bad">INJ</span>}{expIds.has(p.id) && <span className="tag bad">Expiring</span>}{p.contract?.elc && <span className="tag">ELC</span>}</> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
    { key: "sal", label: "Salary", get: (p) => p.contract?.salary ?? 0, show: (p) => (p.contract ? money(p.contract.salary) : <span className="note">Unsigned pick</span>) },
    { key: "yrs", label: "Years", get: (p) => p.contract?.years ?? 0, show: (p) => (p.contract ? (p.contract.years <= 0 ? "Expired" : p.contract.years) : "–") },
    {
      key: "act", label: "", get: () => 0, show: (p) => (
        <span className="acts">
          {minors
            ? <button onClick={() => act(() => moveRoster(season, p.id, true), `${p.name} called up.`)}>{p.contract ? "Call up" : "Sign & call up"}</button>
            : <button onClick={() => act(() => moveRoster(season, p.id, false), `${p.name} sent to the minors.`)}>Send down</button>}
          {p.contract && (confirmId === p.id
            ? <button className="danger" onClick={() => { setConfirmId(null); act(() => releasePlayer(season, p.id), `${p.name} released.`); }}>Confirm release</button>
            : <button onClick={() => { setConfirmId(p.id); setMsg(`Releasing ${p.name}${p.contract!.years > 0 && team.players.includes(p) ? ` leaves ${money(p.contract!.salary / 3)} of dead cap for ${p.contract!.years * 2} years` : ""}. Click Confirm release to go ahead.`); }}>Release</button>)}
        </span>
      ),
    },
  ];

  return (
    <>
      <h2>Contracts</h2>
      <CapBar ctx={ctx} team={team} />
      <Msg text={msg} />

      {season.phase === "resign" && (
        <section className="card" style={{ marginBottom: 20 }}>
          <h3>Re-sign your players</h3>
          <p className="note">Their contracts have expired. Re-sign them now or they become free agents when you continue. Asking prices are for next season.</p>
          {exp.length ? (
            <div className="scroll"><table>
              <thead><tr><th className="l">Player</th><th>Age</th><th>OVR</th><th>POT</th><th>Asks</th><th>Years</th><th></th></tr></thead>
              <tbody>{exp.map((p) => {
                const ask = resignAsk(season, p);
                const y = yrs[p.id] ?? ask.years;
                return (
                  <tr key={p.id}>
                    <td className="l"><PLink id={p.id} name={p.name} /> <span className="note">{p.position}</span></td>
                    <td>{p.age}</td><td><Rating v={overall(p)} /></td><td><Rating v={pot(p)} /></td><td>{money(ask.salary)}</td>
                    <td><select value={y} onChange={(e) => setYrs({ ...yrs, [p.id]: Number(e.target.value) })} aria-label={`Years for ${p.name}`}>
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select></td>
                    <td><button onClick={() => act(() => resignPlayer(season, team.id, p.id, y), `${p.name} re-signed for ${y} year${y > 1 ? "s" : ""}.`)}>Re-sign</button></td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          ) : <p className="note">Nobody left to re-sign.</p>}
        </section>
      )}

      <h3>Active roster</h3>
      <SortTable rows={team.players} cols={cols(false)} initial="sal" rowKey={(p) => p.id} />
      <h3 style={{ marginTop: 24 }}>Minors &amp; unsigned draft picks</h3>
      <p className="note">Minor-league salaries don't count against the cap. Calling up an unsigned pick signs him to a 3-year entry-level deal ($0.95M). Releasing a signed player costs a buyout: a third of his salary stays on your cap for twice the remaining years.</p>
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
  const [offer, setOffer] = useState<{ id: string; salary: number; years: number } | null>(null);
  const [msg, setMsg] = useState("");
  const open = ["freeagency", "preseason", "regular"].includes(season.phase);
  const list = season.freeAgents.filter((p) => pos === "all" || (pos === "F" ? p.position !== "D" && p.position !== "G" : p.position === pos));

  const submit = async () => {
    if (!offer) return;
    const p = season.freeAgents.find((x) => x.id === offer.id)!;
    const err = offerContract(season, team.id, offer.id, offer.salary, offer.years);
    setMsg(err ?? `${p.name} signed: ${offer.years} yr at ${money(offer.salary)}.`);
    if (!err) { setOffer(null); await ctx.commit(); }
  };

  const cols: Col<Player>[] = [
    { key: "name", label: "Player", l: true, get: (p) => p.name, show: (p) => <PLink id={p.id} name={p.name} /> },
    { key: "pos", label: "Pos", l: true, get: (p) => p.position },
    { key: "age", label: "Age", get: (p) => p.age },
    { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
    { key: "pot", label: "POT", get: pot, show: (p) => <Rating v={pot(p)} /> },
    { key: "last", label: "Last team", l: true, get: (p) => (p.lastTeamId ? ctx.teams.get(p.lastTeamId)?.abbrev ?? "" : "") },
    { key: "ask", label: "Asks", get: (p) => faAsk(season, p, team.id).salary, show: (p) => { const a = faAsk(season, p, team.id); return `${money(a.salary)} × ${a.years}`; } },
    { key: "act", label: "", get: () => 0, show: (p) => <button disabled={!open} onClick={() => { const a = faAsk(season, p, team.id); setOffer({ id: p.id, salary: a.salary, years: Math.min(7, a.years) }); setMsg(""); }}>Offer</button> },
  ];

  return (
    <>
      <h2>Free agents</h2>
      <CapBar ctx={ctx} team={team} />
      <p className="note">{open ? "Make an offer at or above what a player asks and he signs. Players ask good teams for a little less." : "Free agency opens after the draft and re-signing. You can still browse the pool."}</p>
      {offer && (() => {
        const p = season.freeAgents.find((x) => x.id === offer.id)!;
        return (
          <div className="card offer">
            <b>Offer to {p.name}</b>
            <label>Salary ($M/yr) <input type="number" step="0.05" min={capFor(contractYear(season)).min} value={offer.salary} onChange={(e) => setOffer({ ...offer, salary: Number(e.target.value) })} /></label>
            <label>Years <select value={offer.years} onChange={(e) => setOffer({ ...offer, years: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n}>{n}</option>)}</select></label>
            <button className="go" onClick={submit}>Send offer</button>
            <button onClick={() => setOffer(null)}>Cancel</button>
            <span className="note">Cap space: {money(capRoom(season, team))}</span>
          </div>
        );
      })()}
      <Msg text={msg} />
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
          <span className="tn">{p.name} <span className="note">{p.position} · {p.age}{minors ? " · minors" : ""}</span></span>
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
      <div className="bar">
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
            { key: "name", label: "Prospect", l: true, get: (p) => p.name },
            { key: "pos", label: "Pos", l: true, get: (p) => p.position },
            { key: "age", label: "Age", get: (p) => p.age },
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
