// League > Editor: change any player (ratings, per-rating potential, age, position,
// contract, team, fame, injury) and any team's name. Changes skip roster and cap rules.

import { useMemo, useState } from "react";
import {
  afterEdit, CLAUSE_LABEL, editContract, editHeal, editMove, locate, overall, overallWith, ratingKeys, ratingsOf,
  RATING_LABEL, resetRatingPot, ensureRatingPot, whereCode, type ClauseKind, type Player, type Position,
} from "../engine/index.js";
import type { Ctx } from "./App";
import { draftEligible, secondaryPos, styleOf, tendOf, TENDENCY_HELP, TENDENCY_KEYS, TENDENCY_LABEL, type Season, type Tendencies } from "../engine/index.js";

/** The next draft: this season's if it hasn't happened yet. */
const draftYearOf = (s: Season) => (["regular", "playoffs", "done"].includes(s.phase) || (s.phase === "draft" && s.draft && s.draft.current === 0) ? s.year : s.year + 1);
import { PLink, Rating } from "./views";

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(x)));

interface Draft {
  name: string; age: number; position: Position; pos2: Position | ""; fame: number;
  ratings: Record<string, number>; pots: Record<string, number>; tend: Tendencies;
  hasContract: boolean; salary: number; years: number; elc: boolean; clause: ClauseKind | ""; keepBonuses: boolean;
  dest: string;
}

function toDraft(ctx: Ctx, id: string): Draft | null {
  const f = locate(ctx.season, id);
  if (!f) return null;
  const { p, where } = f;
  return {
    name: p.name, age: p.age, position: p.position, pos2: secondaryPos(p), fame: Math.round(p.fame ?? 0),
    ratings: { ...ratingsOf(p) }, pots: { ...ensureRatingPot(p) }, tend: { ...tendOf(p) },
    hasContract: !!p.contract, salary: p.contract?.salary ?? 1, years: p.contract?.years ?? 1, elc: !!p.contract?.elc,
    clause: p.contract?.clause?.kind ?? "", keepBonuses: true,
    dest: whereCode(where),
  };
}

export function Editor({ ctx, intro }: { ctx: Ctx; intro?: string }) {
  const [tab, setTab] = useState<"players" | "teams">("players");
  return (
    <>
      {!intro && <h2>League editor</h2>}
      <p className="note">{intro ?? "Commissioner tools. Edits ignore roster, contract and cap rules, take effect immediately and are saved with this league only. To change a player for every new league, use Player database on the main menu."}</p>
      <div className="bar">
        <span className="seg">
          <button className={tab === "players" ? "on" : ""} onClick={() => setTab("players")}>Players</button>
          <button className={tab === "teams" ? "on" : ""} onClick={() => setTab("teams")}>Teams</button>
        </span>
      </div>
      {tab === "players" ? <PlayerEditor ctx={ctx} /> : <TeamEditor ctx={ctx} />}
    </>
  );
}

function PlayerEditor({ ctx }: { ctx: Ctx }) {
  const { season, teams, players } = ctx;
  const [q, setQ] = useState("");
  const [lg, setLg] = useState("all");
  const [tm, setTm] = useState("all");
  const lgTeams = lg === "nhl" ? season.teams.map((t) => ({ id: t.id, name: t.name })) : season.leagues?.[lg]?.teams.map((t) => ({ id: t.id, name: t.name })) ?? [];
  const [sel, setSel] = useState<string | null>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [msg, setMsg] = useState("");
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const dy = draftYearOf(season);
    const nhl = new Set(season.teams.map((t) => t.id));
    const inGroup = (p: Player & { teamId: string }) => {
      if (lg === "all") return true;
      // an NHL team: everyone in the organization (roster, minor-leaguers, unsigned draft picks)
      if (lg === "nhl") return tm === "all" ? nhl.has(p.teamId) : p.teamId === tm;
      if (lg === "fa" || lg === "ret" || lg === "draft") return p.teamId === lg;
      if (lg.startsWith("elig")) {
        const k = Number(lg.slice(4));
        return !!p.club && !season.teams.some((t) => t.id === p.teamId) && draftEligible(p, dy + k) && (k === 0 || !draftEligible(p, dy + k - 1));
      }
      return p.club?.league === lg && (tm === "all" || p.club.team === tm);
    };
    const byPot = lg.startsWith("elig");
    return [...players.values()]
      .filter((p) => inGroup(p) && (!needle || p.name.toLowerCase().includes(needle)))
      .sort((a, b) => byPot ? (b.potential ?? 0) - (a.potential ?? 0) : overall(b) - overall(a)).slice(0, byPot ? 150 : 60);
  }, [players, q, lg, tm, ctx.version]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (id: string) => { setSel(id); setD(toDraft(ctx, id)); setMsg(""); };
  const found = sel ? locate(season, sel) : null;
  const p = found?.p;

  // live overall and potential from the edited numbers
  const preview = d && p ? (() => {
    const fake = { ...p, position: d.position } as Player;
    return { ovr: overallWith(fake, d.ratings), pot: overallWith(fake, Object.fromEntries(Object.keys(d.pots).map((k) => [k, Math.max(d.pots[k]!, d.ratings[k]!)]))) };
  })() : null;

  const save = async () => {
    if (!d || !p) return;
    p.name = d.name.trim() || p.name;
    p.age = clamp(d.age, 16, 50);
    if (!p.goalie && d.position !== "G") { p.position = d.position; p.pos2 = d.pos2 === d.position ? "" : d.pos2; }
    p.fame = clamp(d.fame, 0, 100);
    const r = ratingsOf(p);
    for (const k of ratingKeys(p)) r[k] = clamp(d.ratings[k]!, 1, 99);
    p.ratingPot = Object.fromEntries(ratingKeys(p).map((k) => [k, Math.max(r[k]!, clamp(d.pots[k]!, 1, 99))]));
    if (!p.goalie) p.tend = Object.fromEntries(TENDENCY_KEYS.map((k) => [k, clamp(d.tend[k], 1, 99)])) as unknown as Tendencies;
    editContract(season, p, d.hasContract ? { salary: d.salary, years: d.years, elc: d.elc, clause: d.clause || null, keepBonuses: d.keepBonuses } : null);
    const err = editMove(season, p.id, d.dest);
    if (err) { setMsg(err); return; }
    afterEdit(season);
    await ctx.commit();
    setD(toDraft(ctx, p.id));
    setMsg(`Saved ${p.name}.`);
  };

  const set = (x: Partial<Draft>) => d && setD({ ...d, ...x });
  const destOpts = [
    ...season.teams.flatMap((t) => [[t.id, t.name], [`${t.id}:minors`, `${t.name} (minors)`]]),
    ["fa", "Free agent"], ["ret", "Retired"],
  ];

  return (
    <div className="editor">
      <div className="card elist">
        <input type="search" placeholder="Search players" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search players" />
        <select value={lg} onChange={(e) => { setLg(e.target.value); setTm("all"); }} aria-label="League">
          <option value="all">Everyone</option>
          <option value="nhl">NHL</option>
          {season.leagues && Object.values(season.leagues).map((l) => <option key={l.id} value={l.id}>{l.name} ({l.short})</option>)}
          <option value="fa">NHL free agents</option>
          {season.draft && <option value="draft">Draft class (this draft)</option>}
          {season.leagues && [0, 1, 2].map((k) => <option key={k} value={`elig${k}`}>{draftYearOf(season) + k} draft prospects, by potential</option>)}
          <option value="ret">Retired</option>
        </select>
        {lgTeams.length > 0 && <select value={tm} onChange={(e) => setTm(e.target.value)} aria-label="Team">
          <option value="all">All teams</option>
          {[...lgTeams].sort((a, b) => a.name.localeCompare(b.name)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>}
        <ul>{list.map((x) => (
          <li key={x.id}><button className={sel === x.id ? "on" : ""} onClick={() => pick(x.id)}>
            <span>{x.name}</span><span className="note">{x.position} · {x.age} · {teams.get(x.teamId)?.abbrev ?? (x.teamId === "club" ? season.leagues?.[x.club?.league ?? ""]?.short : ({ fa: "FA", draft: "Draft", ret: "Ret" } as Record<string, string>)[x.teamId])}</span><Rating v={overall(x)} />
          </button></li>
        ))}</ul>
      </div>

      {d && p ? (
        <div className="card eform">
          <div className="bar" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0, marginRight: "auto" }}><PLink id={p.id} name={p.name} /></h3>
            <span>{!p.goalie && <>Style <b>{styleOf({ ...p, position: d.position, skater: { ...p.skater!, ...d.ratings }, tend: d.tend } as Player)}</b> · </>}OVR <b>{preview!.ovr}</b> · POT <b>{preview!.pot}</b></span>
          </div>
          <div className="egrid">
            <label>Name <input value={d.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <label>Age <input type="number" min={16} max={50} value={d.age} onChange={(e) => set({ age: Number(e.target.value) })} /></label>
            <label>Position <select value={d.position} disabled={!!p.goalie} onChange={(e) => set({ position: e.target.value as Position })}>
              {(p.goalie ? ["G"] : ["C", "LW", "RW", "D"]).map((x) => <option key={x}>{x}</option>)}
            </select></label>
            {!p.goalie && <label title="Playing his secondary position costs only a little (1%, or 4% between forward and defence) instead of the full out-of-position penalty">Secondary <select value={d.pos2} onChange={(e) => set({ pos2: e.target.value as Position | "" })}>
              <option value="">None</option>
              {(["C", "LW", "RW", "D"] as Position[]).filter((x) => x !== d.position).map((x) => <option key={x}>{x}</option>)}
            </select></label>}
            <label>Fame <input type="number" min={0} max={100} value={d.fame} onChange={(e) => set({ fame: Number(e.target.value) })} /></label>
            <label className="wide">Plays for <select value={d.dest} disabled={d.dest === "draft"} onChange={(e) => set({ dest: e.target.value })}>
              {d.dest === "draft" && <option value="draft">Draft class</option>}
              {p.club && toDraft(ctx, p.id)?.dest === "club" && <option value="club">{(() => { const l = season.leagues?.[p.club.league]; return `${l?.teams.find((t) => t.id === p.club!.team)?.name ?? "Club"} (${l?.short ?? ""}), no NHL team`; })()}</option>}
              {destOpts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
          </div>

          <h4>Ratings and potential</h4>
          <table className="etable">
            <thead><tr><th className="l">Rating</th><th>Now</th><th>Potential</th></tr></thead>
            <tbody>{ratingKeys(p).map((k) => (
              <tr key={k}>
                <td className="l">{RATING_LABEL[k]}</td>
                <td><input type="number" min={1} max={99} value={d.ratings[k]} aria-label={`${RATING_LABEL[k]} now`} onChange={(e) => set({ ratings: { ...d.ratings, [k]: Number(e.target.value) } })} /></td>
                <td><input type="number" min={1} max={99} value={d.pots[k]} aria-label={`${RATING_LABEL[k]} potential`} onChange={(e) => set({ pots: { ...d.pots, [k]: Number(e.target.value) } })} /></td>
              </tr>
            ))}</tbody>
          </table>
          <div className="bar">
            <label className="note">Spread an overall potential across the ratings:
              <input type="number" min={20} max={99} style={{ width: 64, marginLeft: 6 }} id="potall" key={p.id} defaultValue={preview!.pot} />
            </label>
            <button onClick={() => {
              const v = Number((document.getElementById("potall") as HTMLInputElement).value);
              const clone = { ...p, id: p.id, position: d.position, potential: v, ratingPot: undefined, skater: p.skater ? { ...p.skater, ...d.ratings } : undefined, goalie: p.goalie ? { ...p.goalie, ...d.ratings } : undefined } as Player;
              set({ pots: { ...resetRatingPot(clone) } });
            }}>Apply</button>
            <span className="note">A potential below the current rating is treated as "no more growth".</span>
          </div>

          {!p.goalie && <>
            <h4>Tendencies</h4>
            <p className="note">How he chooses to play, separate from his ratings. 50 is typical.</p>
            <div className="tendgrid">{TENDENCY_KEYS.map((k) => (
              <label key={k} className="slider" title={TENDENCY_HELP[k]}>
                <span><b>{TENDENCY_LABEL[k]}</b> <span>{d.tend[k]}</span></span>
                <input type="range" min={1} max={99} value={d.tend[k]} aria-label={TENDENCY_LABEL[k]} onChange={(e) => set({ tend: { ...d.tend, [k]: Number(e.target.value) } })} />
                <span className="note">{TENDENCY_HELP[k]}</span>
              </label>
            ))}</div>
          </>}

          <h4>Contract</h4>
          <div className="egrid">
            <label className="chk"><input type="checkbox" checked={d.hasContract} onChange={(e) => set({ hasContract: e.target.checked })} /> Under contract</label>
            {d.hasContract && <>
              <label>Cap hit ($M) <input type="number" step="0.05" min={0} value={d.salary} onChange={(e) => set({ salary: Number(e.target.value) })} /></label>
              <label>Years left <input type="number" min={1} max={8} value={d.years} onChange={(e) => set({ years: Number(e.target.value) })} /></label>
              <label className="chk"><input type="checkbox" checked={d.elc} onChange={(e) => set({ elc: e.target.checked })} /> Entry-level</label>
              <label>Clause <select value={d.clause} onChange={(e) => set({ clause: e.target.value as ClauseKind | "" })}>
                <option value="">None</option>
                {(["MNTC", "NTC", "NMC"] as ClauseKind[]).map((k) => <option key={k} value={k}>{CLAUSE_LABEL[k]}</option>)}
              </select></label>
              {(p.contract?.bonuses?.length ?? 0) > 0 && <label className="chk"><input type="checkbox" checked={d.keepBonuses} onChange={(e) => set({ keepBonuses: e.target.checked })} /> Keep his bonuses</label>}
            </>}
          </div>

          {season.injuries[p.id] && (
            <p>Injured: {season.injuries[p.id]!.kind}, {season.injuries[p.id]!.daysLeft} days left.{" "}
              <button onClick={async () => { editHeal(season, p.id); await ctx.commit(); setMsg(`${p.name} is healthy.`); }}>Heal now</button></p>
          )}

          <div className="bar" style={{ marginTop: 12 }}>
            <button className="go" disabled={ctx.busy} onClick={save}>Save changes</button>
            <button onClick={() => pick(p.id)}>Revert</button>
            <span className="msg" role="status">{msg}</span>
          </div>
        </div>
      ) : <div className="card eform"><p className="note">Pick a player on the left to edit him.</p></div>}
    </div>
  );
}

function TeamEditor({ ctx }: { ctx: Ctx }) {
  const { season } = ctx;
  const [names, setNames] = useState(() => Object.fromEntries(season.teams.map((t) => [t.id, { name: t.name, abbrev: t.abbrev }])));
  const [msg, setMsg] = useState("");
  const save = async () => {
    const abbrevs = Object.values(names).map((x) => x.abbrev.trim().toUpperCase());
    if (new Set(abbrevs).size !== abbrevs.length) { setMsg("Each team needs a different abbreviation."); return; }
    for (const t of season.teams) {
      const x = names[t.id]!;
      t.name = x.name.trim() || t.name;
      t.abbrev = (x.abbrev.trim().toUpperCase() || t.abbrev).slice(0, 4);
    }
    await ctx.commit();
    setMsg("Teams saved.");
  };
  return (
    <div className="card">
      <table className="etable">
        <thead><tr><th className="l">Division</th><th className="l">Name</th><th className="l">Abbrev.</th></tr></thead>
        <tbody>{season.teams.map((t) => (
          <tr key={t.id}>
            <td className="l note">{t.division}</td>
            <td className="l"><input value={names[t.id]!.name} style={{ width: 260 }} onChange={(e) => setNames({ ...names, [t.id]: { ...names[t.id]!, name: e.target.value } })} aria-label={`${t.name} name`} /></td>
            <td className="l"><input value={names[t.id]!.abbrev} style={{ width: 70 }} maxLength={4} onChange={(e) => setNames({ ...names, [t.id]: { ...names[t.id]!, abbrev: e.target.value } })} aria-label={`${t.name} abbreviation`} /></td>
          </tr>
        ))}</tbody>
      </table>
      <div className="bar" style={{ marginTop: 12 }}><button className="go" onClick={save}>Save teams</button><span className="msg" role="status">{msg}</span></div>
    </div>
  );
}
