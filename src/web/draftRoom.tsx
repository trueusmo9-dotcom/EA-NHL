// The draft room: a full-width big board (your scouts' rank, the other 31 teams' average rank,
// last season's stats, ratings), a scouting report for the selected prospect, and clear actions:
// draft him, let your scouts pick, or sim to your next pick.

import { useMemo, useState } from "react";
import {
  draftPlayer, draftScore, overall, ratingKeys, ratingsOf, RATING_LABEL, scoutedPotential, scoutedRatingPot, simDraft,
  styleOf, tendOf, TENDENCY_KEYS, TENDENCY_LABEL, type Player,
} from "../engine/index.js";
import type { Ctx } from "./App";
import { PLink, Rating, SortTable } from "./views";

type Row = Player & { mine: number; cons: number; pot: number };

export function DraftRoom({ ctx }: { ctx: Ctx }) {
  const { season, teams, players } = ctx;
  const d = season.draft!;
  const team = teams.get(season.userTeamId)!;
  const scout = team.staff?.scout.rating ?? 50;
  const [sel, setSel] = useState<string | null>(null);
  const [grp, setGrp] = useState<"all" | "F" | "D" | "G">("all");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");

  const slot = d.order[d.current];
  const onClock = !!slot && slot.teamId === team.id;
  const mine = d.order.filter((x) => x.teamId === team.id);
  const nextMine = mine.find((x) => !x.playerId);
  const picksUntil = nextMine ? nextMine.pick - 1 - d.current : -1;

  // your scouts' board and the league's: every other team's scouting rank, averaged
  const rows = useMemo<Row[]>(() => {
    const ps = d.prospects;
    const rankBy = (teamId: string) => {
      const order = [...ps].sort((a, b) => draftScore(season, b, teamId) - draftScore(season, a, teamId));
      return new Map(order.map((p, i) => [p.id, i + 1]));
    };
    const mineR = rankBy(team.id);
    const others = season.teams.filter((t) => t.id !== team.id).map((t) => rankBy(t.id));
    return ps.map((p) => ({
      ...p, mine: mineR.get(p.id)!, pot: scoutedPotential(p, team.id, scout),
      cons: Math.round(others.reduce((a, m) => a + m.get(p.id)!, 0) / others.length * 10) / 10,
    })).sort((a, b) => a.mine - b.mine);
  }, [d.current, ctx.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const grpOf = (p: Player) => (p.position === "G" ? "G" : p.position === "D" ? "D" : "F");
  const shown = rows.filter((p) => (grp === "all" || grpOf(p) === grp) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())));
  const picked = rows.find((p) => p.id === sel) ?? shown[0];
  const lastSeason = (p: Player) => [...(p.clubCareer ?? [])].sort((a, b) => b.year - a.year)[0];
  const clubOf = (p: Player) => {
    const c = p.club ?? (lastSeason(p) ? { league: lastSeason(p)!.league, team: lastSeason(p)!.team } : undefined);
    const lg = c ? season.leagues?.[c.league] : undefined;
    return lg ? { name: lg.teams.find((t) => t.id === c!.team)?.name ?? "", short: lg.short } : null;
  };
  const club = (p: Player) => { const c = clubOf(p); return c ? `${c.name} (${c.short})` : "–"; };

  const draft = async (p: Player) => {
    draftPlayer(season, p.id);
    setMsg(`You drafted ${p.name} at #${slot!.pick}.`);
    setSel(null);
    await ctx.commit();
  };
  const scoutsPick = async () => {
    const best = rows[0];
    if (best) await draft(best);
  };
  const simToMine = async () => {
    simDraft(season);
    setMsg(d.current < d.order.length && d.order[d.current]!.teamId === team.id ? "You're on the clock." : "");
    await ctx.commit();
  };

  return (
    <>
      <h2>{d.year} draft</h2>
      {d.lottery.length > 0 && <p className="note">Lottery: {d.lottery.map((l) => `${teams.get(l.teamId)!.abbrev} jumped from #${l.from} to #${l.to}`).join(" · ")}</p>}

      <div className={`card clock ${onClock ? "yours" : ""}`}>
        {!slot ? <b>The draft is complete. Use "Continue to re-signing" at the top when you're ready.</b> : onClock ? <>
          <b>You're on the clock</b> <span>Round {slot.round}, pick {slot.pick}{slot.originalTeamId !== slot.teamId ? ` (from ${teams.get(slot.originalTeamId)!.abbrev})` : ""}</span>
          <p className="howto">Click a prospect on the board to read his scouting report, then press the Draft button. Or let your scouts take the top player on your board.</p>
          <div className="bar">
            {picked && <button className="go big" disabled={ctx.busy} onClick={() => draft(picked)}>Draft {picked.name}</button>}
            <button disabled={ctx.busy} onClick={scoutsPick}>Let my scouts pick ({rows[0]?.name})</button>
          </div>
        </> : <>
          <b>On the clock: {teams.get(slot.teamId)!.name}</b> <span>Round {slot.round}, pick {slot.pick}</span>
          <p className="howto">{nextMine ? `Your next pick is #${nextMine.pick} (round ${nextMine.round}), ${picksUntil} pick${picksUntil === 1 ? "" : "s"} away.` : "You have no picks left in this draft."}</p>
          {nextMine && <div className="bar"><button className="go big" disabled={ctx.busy} onClick={simToMine}>Sim to my pick (#{nextMine.pick})</button></div>}
        </>}
      </div>
      {msg && <p className="msg" role="status">{msg}</p>}

      <div className="draftgrid">
        <section className="card">
          <div className="bar">
            <h3 style={{ margin: 0, marginRight: "auto" }}>Big board</h3>
            <span className="seg">{(["all", "F", "D", "G"] as const).map((g) => <button key={g} className={grp === g ? "on" : ""} onClick={() => setGrp(g)}>{g === "all" ? "All" : g === "F" ? "Forwards" : g === "D" ? "Defence" : "Goalies"}</button>)}</span>
            <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search prospects" style={{ width: 150 }} />
          </div>
          <p className="note"><b>Yours</b> is your scouts' rank (head scout {scout}); <b>Lg avg</b> is where the other 31 teams' scouts rank him on average. POT is your scouts' estimate. Hover a league for his team; click a row for the full report.</p>
          <div className="scroll">
            <SortTable rows={shown.slice(0, 150)} rowKey={(p) => p.id} onRow={(p) => setSel(p.id)} rowClass={(p) => (p.id === picked?.id ? "sel" : "")} cols={[
              { key: "mine", label: "Yours", get: (p) => p.mine, asc: true },
              { key: "cons", label: "Lg avg", get: (p) => p.cons, asc: true, show: (p) => <span className="note">{p.cons.toFixed(1)}</span> },
              { key: "name", label: "Prospect", l: true, get: (p) => p.name, show: (p) => <b>{p.name}</b> },
              { key: "pos", label: "Pos", l: true, get: (p) => p.position },
              { key: "age", label: "Age", get: (p) => p.age },
              { key: "lg", label: "League", l: true, get: (p) => clubOf(p)?.short ?? "", show: (p) => <span className="note" title={club(p)}>{clubOf(p)?.short ?? "–"}</span> },
              { key: "pts", label: "Last season", get: (p) => (p.goalie ? lastSeason(p)?.sv ?? 0 : lastSeason(p)?.pts ?? 0), show: (p) => { const l = lastSeason(p); return <span className="nowrap">{!l ? "–" : p.goalie ? `${l.sv ? l.sv.toFixed(3) : "–"} · ${l.gp} GP` : `${l.pts} P · ${l.gp} GP`}</span>; } },
              { key: "ovr", label: "OVR", get: overall, show: (p) => <Rating v={overall(p)} /> },
              { key: "pot", label: "POT", get: (p) => p.pot, show: (p) => <Rating v={p.pot} /> },
              { key: "act", label: "", get: () => 0, show: (p) => onClock ? <button className="go" disabled={ctx.busy} onClick={(e) => { e.stopPropagation(); void draft(p); }}>Draft</button> : null },
            ]} />
          </div>
        </section>

        <aside>
          {picked && <Report ctx={ctx} p={picked} club={club(picked)} last={lastSeason(picked)} scout={scout} onClock={onClock} onDraft={() => draft(picked)} />}
          <div className="card" style={{ marginTop: 16 }}>
            <h3>Your picks</h3>
            {mine.map((x) => (
              <p key={x.pick} style={{ margin: "4px 0" }}>
                <b>#{x.pick}</b> <span className="note">R{x.round}</span> {x.playerId ? <PLink id={x.playerId} name={players.get(x.playerId)?.name ?? ""} /> : <span className="note">{x === slot ? "on the clock" : "to come"}</span>}
              </p>
            ))}
            {!mine.length && <p className="note">You traded away all your picks this year.</p>}
          </div>
          <div className="card" style={{ marginTop: 16 }}>
            <h3>Latest picks</h3>
            {d.order.slice(Math.max(0, d.current - 10), d.current).reverse().map((x) => (
              <p key={x.pick} style={{ margin: "4px 0" }}><b>#{x.pick}</b> {teams.get(x.teamId)!.abbrev}: {x.playerId && <PLink id={x.playerId} name={players.get(x.playerId)?.name ?? ""} />} <span className="note">{players.get(x.playerId!)?.position}</span></p>
            ))}
            {d.current === 0 && <p className="note">No picks yet.</p>}
          </div>
        </aside>
      </div>
    </>
  );
}

function Report({ ctx, p, club, last, scout, onClock, onDraft }: {
  ctx: Ctx; p: Row; club: string; last?: { year: number; gp: number; g: number; a: number; pts: number; pim: number; sv?: number; gaa?: number };
  scout: number; onClock: boolean; onDraft: () => void;
}) {
  const caps = scoutedRatingPot(p, ctx.season.userTeamId, scout);
  const r = ratingsOf(p);
  const gap = p.cons - p.mine;
  const view = gap >= 8 ? "Your scouts like him a lot more than the rest of the league does." : gap <= -8 ? "The rest of the league rates him higher than your scouts do."
    : "Your scouts and the league see him about the same.";
  const hue = (x: number) => `hsl(${Math.max(0, Math.min(130, ((x - 35) / 45) * 130))} 60% 45%)`;
  const career = [...(p.clubCareer ?? [])].sort((a, b) => b.year - a.year);
  return (
    <div className="card report">
      <span className="note">Scouting report</span>
      <h3 style={{ margin: "2px 0" }}><PLink id={p.id} name={p.name} /></h3>
      <p className="note" style={{ margin: 0 }}>{p.position}{p.skater ? ` · ${styleOf(p)}` : ""} · Age {p.age}{p.birth ? ` (born ${p.birth})` : ""} · {club}</p>
      <div className="rankbox">
        <div><small>Your board</small><b>#{p.mine}</b></div>
        <div><small>League avg</small><b>#{p.cons.toFixed(1)}</b></div>
        <div><small>OVR</small><Rating v={overall(p)} /></div>
        <div><small>POT</small><Rating v={p.pot} /></div>
      </div>
      <p style={{ margin: "6px 0", fontSize: 14 }}>{view}</p>
      {last ? <p style={{ margin: "6px 0", fontSize: 14 }}>
        <b>Last season:</b> {p.goalie ? `${last.gp} GP${last.sv ? `, ${last.sv.toFixed(3)} SV%` : ""}${last.gaa ? `, ${last.gaa.toFixed(2)} GAA` : ""}` : `${last.gp} GP, ${last.g} G, ${last.a} A, ${last.pts} P${last.gp ? ` (${(last.pts / last.gp).toFixed(2)} per game)` : ""}`}
      </p> : <p className="note">No stats on record.</p>}
      {career.length > 1 && <p className="note" style={{ margin: "0 0 6px" }}>Earlier: {career.slice(1, 4).map((c) => `${c.year}: ${c.gp} GP, ${p.goalie ? (c.sv ? c.sv.toFixed(3) : "–") : `${c.pts} P`}`).join(" · ")}</p>}
      <h4 style={{ margin: "8px 0 4px" }}>Ratings (now ▸ your scouts' ceiling)</h4>
      {ratingKeys(p).map((k) => (
        <div key={k} className="rbar">
          <span>{RATING_LABEL[k]}</span>
          <span className="track"><span className="potbar" style={{ width: `${caps[k]}%`, background: hue(caps[k]!) }} /><span style={{ width: `${r[k]}%`, background: hue(r[k]!) }} /></span>
          <b>{r[k]}<small className="potnum"> ▸ {caps[k]}</small></b>
        </div>
      ))}
      {p.skater && <>
        <h4 style={{ margin: "8px 0 4px" }}>Tendencies</h4>
        <p className="note" style={{ margin: 0 }}>{TENDENCY_KEYS.map((k) => `${TENDENCY_LABEL[k]} ${tendOf(p)[k]}`).join(" · ")}</p>
      </>}
      {onClock && <button className="go big" style={{ marginTop: 10, width: "100%" }} disabled={ctx.busy} onClick={onDraft}>Draft {p.name}</button>}
    </div>
  );
}
