"""
Build the other leagues (AHL, OHL, WHL, QMJHL, NCAA simulated game by game; USHL, KHL, SHL,
Liiga, National League, DEL and Czech Extraliga at season level) from downloaded data, on
the same rating scale as the NHL import.

Every league has a strength (the NHL-scale overall of its average regular, and the spread);
players are ranked within their league by production (points, goals and shots per game,
plus/minus, ice time where known; goalies by save % and workload, shrunk for small samples)
and mapped onto that league's distribution. Potential comes from age and production for
one's age. Players who already exist in the NHL import math
import (contracted minor-leaguers and
drafted prospects) are linked to their club instead of duplicated.

Inputs (RAW): minor/<league>.json (scripts/fetch_hockeytech.py), ncaa/*.html
(collegehockeynews.com), euro/liiga_<year>.json, euro/del_*.html, euro/khl_top.csv
(QuantHockey, CC BY-NC), landing/*.json (current clubs of NHL prospects),
plus data/real/league.json from build_real_league.py.
Output: data/real/leagues.json
"""
import csv, glob, html, json, math, os, re, sys, unicodedata
from collections import Counter, defaultdict
from datetime import date
from statistics import NormalDist

RAW = sys.argv[1] if len(sys.argv) > 1 else "data/raw"
NHL = sys.argv[2] if len(sys.argv) > 2 else "data/real/league.json"
OUT = sys.argv[3] if len(sys.argv) > 3 else "data/real/leagues.json"
AGE_DATE = date(2026, 9, 15)
ND = NormalDist()

# league id -> (name, short, level, skater mean OVR, spread, country)
LEAGUES = {
    # mean = 50 + 12*ln(NHL-equivalency factor), roughly; sd shrinks in weaker leagues
    "ahl":   ("American Hockey League", "AHL", "sim", 40, 6, "North America"),
    "ohl":   ("Ontario Hockey League", "OHL", "sim", 26, 6.5, "Canada"),
    "whl":   ("Western Hockey League", "WHL", "sim", 26, 6.5, "Canada"),
    "qmjhl": ("Quebec Maritimes Junior Hockey League", "QMJHL", "sim", 24, 6.5, "Canada"),
    "ncaa":  ("NCAA Division I", "NCAA", "sim", 30, 6.5, "USA"),
    "ushl":  ("United States Hockey League", "USHL", "lite", 21, 5.5, "USA"),
    "khl":   ("Kontinental Hockey League", "KHL", "lite", 46, 6.5, "Russia"),
    "shl":   ("Swedish Hockey League", "SHL", "lite", 43, 6, "Sweden"),
    "liiga": ("Liiga", "Liiga", "lite", 41, 6, "Finland"),
    "nl":    ("National League", "NL", "lite", 42, 6, "Switzerland"),
    "del":   ("Deutsche Eishockey Liga", "DEL", "lite", 37, 6, "Germany"),
    "czech": ("Czech Extraliga", "ELH", "lite", 38, 6, "Czechia"),
}
HT_CODE = {"ahl": "ahl", "ohl": "ohl", "whl": "whl", "qmjhl": "lhjmq", "ushl": "ushl"}

def fixenc(s):
    if s and ("Ã" in s or "Å" in s):
        try:
            return s.encode("latin-1").decode("utf-8")
        except Exception:
            try:
                return s.encode("cp1252").decode("utf-8")
            except Exception:
                return s
    return s

def fixname(n):
    n = html.unescape(fixenc(n or "")).strip()
    if ", " in n:   # "Last, First" (some league feeds)
        last, first = n.split(", ", 1)
        n = f"{first} {last}"
    return n

def norm(name):
    s = unicodedata.normalize("NFKD", fixenc(name or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", s)

def age_of(birth):
    if not birth or len(birth) < 10 or birth.startswith("0000"):
        return None
    y, m, d = map(int, birth[:10].split("-"))
    return AGE_DATE.year - y - ((AGE_DATE.month, AGE_DATE.day) < (m, d))

def h01(s):
    x = 2166136261
    for ch in s.encode():
        x = ((x ^ ch) * 16777619) & 0xFFFFFFFF
    return x / 4294967296

def i(x):
    try:
        return int(float(str(x).replace(",", "").strip() or 0))
    except ValueError:
        return 0

def fl(x):
    try:
        return float(str(x).replace("%", "").replace(",", ".").strip() or 0)
    except ValueError:
        return 0.0

clampR = lambda x: int(round(max(15, min(99, x))))

def overall_sk(r, pos):
    off = 0.3 * r["skating"] + 0.3 * r["passing"] + 0.25 * r["shooting"] + 0.15 * r["physical"]
    de = 0.45 * r["defense"] + 0.25 * r["skating"] + 0.2 * r["physical"] + 0.1 * r["passing"]
    return round(0.55 * de + 0.45 * off) if pos == "D" else round(0.7 * off + 0.3 * de)

def noise(key, sd):
    return (h01(key) + h01(key + "#") + h01(key + "!") - 1.5) * 2 * sd

# ------------------------------------------------------------- NHL import (to link)
nhl = json.load(open(NHL, encoding="utf-8"))
nhl_by_name = defaultdict(list)
for p in nhl["players"]:
    nhl_by_name[norm(p["name"])].append(p)
nhl_teams = {t["id"]: t for t in nhl["teams"]}

def nhl_match(name, birth=None, pos=None):
    cands = nhl_by_name.get(norm(name), [])
    if birth:
        exact = [c for c in cands if (c.get("birth") or "")[:10] == birth[:10]]
        if exact:
            return exact[0]
        if cands and all(c.get("birth") for c in cands):
            return None
    if len(cands) == 1 and (not pos or (pos == "G") == (cands[0]["pos"] == "G")):
        return cands[0]
    return None

# ----------------------------------------------------------------- collect players
leagues = {k: {"id": k, "name": v[0], "short": v[1], "level": v[2], "country": v[5], "teams": []} for k, v in LEAGUES.items()}
players = []   # dicts: id, name, pos, birth, age, league, team, weight, stats(cur), prev, link

def team_id(league, key):
    return f"{league}-{re.sub(r'[^a-z0-9]', '', key.lower())}"

def add_team(league, key, name, abbrev=None, division=None):
    tid = team_id(league, key)
    if not any(t["id"] == tid for t in leagues[league]["teams"]):
        name = fixenc(name).replace(", ", " ")   # "Québec, Remparts" -> "Québec Remparts"
        leagues[league]["teams"].append({"id": tid, "name": name, "abbrev": (abbrev or re.sub(r"[^A-Z]", "", name.upper())[:3] or name[:3].upper()), **({"division": division} if division else {})})
    return tid

POSMAP = {"C": "C", "LW": "LW", "RW": "RW", "L": "LW", "R": "RW", "D": "D", "LD": "D", "RD": "D", "G": "G", "F": "C"}

# ---- HockeyTech leagues
for lid, code in HT_CODE.items():
    fn = f"{RAW}/minor/{code}.json"
    if not os.path.exists(fn):
        continue
    d = json.load(open(fn, encoding="utf-8"))
    tcode = {}
    for t in d["teams"]:
        tid = add_team(lid, t["code"], t["name"], t["code"], t.get("division_long_name"))
        tcode[t["code"]] = tid
        tcode[t["id"]] = tid
    bio = {}
    for r in d["roster"]:
        bio[str(r["player_id"])] = r
    cur, prev = d["seasons"][0]["stats"], (d["seasons"][1]["stats"] if len(d["seasons"]) > 1 else {"skaters": [], "goalies": []})
    prevmap = {str(r["player_id"]): r for r in prev["skaters"] + prev["goalies"]}
    seen = set()
    for grp in ("goalies", "skaters"):   # goalies first: they also appear in skater stats
        for r in cur[grp]:
            pid = str(r.get("player_id") or "")
            if not pid or not (r.get("name") or bio.get(pid, {}).get("name")):
                continue   # totals rows
            r.setdefault("name", bio.get(pid, {}).get("name"))
            if pid in seen:
                continue
            seen.add(pid)
            b = bio.get(pid, {})
            pos = "G" if grp == "goalies" else POSMAP.get((b.get("position") or r.get("position") or "C").upper(), "C")
            if pos == "G" and grp == "skaters":
                continue   # a goalie's skater line (assists) without a goalie line
            team = tcode.get(r.get("team_code")) or tcode.get(b.get("team_id")) or None
            if not team:
                continue
            players.append({"id": f"{lid}-{pid}", "name": html.unescape(r["name"]), "pos": pos, "birth": b.get("birthdate"), "league": lid, "team": team,
                            "weight": i(b.get("weight")) or None, "cur": r, "prev": prevmap.get(pid), "goalie": pos == "G",
                            "nhl_rights": b.get("draft_status") or ""})
    # rostered players who haven't played yet
    for pid, b in bio.items():
        if pid in seen or not b.get("team_id"):
            continue
        team = tcode.get(b["team_id"])
        if not team:
            continue
        pos = POSMAP.get((b.get("position") or "C").upper(), "C")
        players.append({"id": f"{lid}-{pid}", "name": html.unescape(b["name"]), "pos": pos, "birth": b.get("birthdate"), "league": lid, "team": team,
                        "weight": i(b.get("weight")) or None, "cur": None, "prev": prevmap.get(pid), "goalie": pos == "G"})

# ---- NCAA (College Hockey News)
def parse_chn(fn, goalie):
    if not os.path.exists(fn):
        return []
    h = open(fn, encoding="utf-8", errors="ignore").read()
    out = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", h, re.S):
        link = re.search(r'href="/players/career/[^/]*/(\d+)"', row)
        if not link:
            continue
        cells = [html.unescape(re.sub(r"<[^>]+>", "", c)).replace("\xa0", " ").strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        out.append((link.group(1), cells))
    return out

for fn_cur, fn_prev, goalie in (("overall.php", "overall.php_season_20252026", False), ("overall-goalie.php", "overall-goalie.php_season_20252026", True)):
    cur = parse_chn(f"{RAW}/ncaa/{fn_cur}.html", goalie)
    prev = {k: c for k, c in parse_chn(f"{RAW}/ncaa/{fn_prev}.html", goalie)}
    for cid, c in cur:
        if goalie:
            # Rk, Name, Team, Yr, GP, Min, GA, GAA, Sv, Sv%, ... (layout varies: find by position)
            name, team, yr = c[1], c[2], c[3] if len(c) > 3 else ""
        else:
            name, team, pos, yr = c[1], c[2], c[3], c[4]
        tid = add_team("ncaa", team, team, None)
        rec = {"id": f"ncaa-{cid}", "name": name, "league": "ncaa", "team": tid, "goalie": goalie, "cells": c, "prevcells": prev.get(cid), "yr": (yr or "").strip()}
        rec["pos"] = "G" if goalie else ("D" if c[3] == "D" else ["C", "LW", "RW"][int(h01(cid) * 3)])
        players.append(rec)

# ---- Liiga
for y, tag in ((2027, "cur"), (2026, "prev")):
    fn = f"{RAW}/euro/liiga_{y}.json"
    if not os.path.exists(fn):
        continue
    for r in json.load(open(fn, encoding="utf-8")):
        pid = f"liiga-{r['playerId']}"
        ex = next((p for p in players if p["id"] == pid), None) if tag == "prev" else None
        if tag == "prev":
            if ex: ex["prev"] = r
            continue
        tid = add_team("liiga", r["teamShortName"], r["teamName"], r["teamShortName"])
        role = (r.get("role") or "").upper()
        pos = "G" if r.get("goalkeeper") else "D" if role in ("P", "D") else ["C", "LW", "RW"][int(h01(pid) * 3)]
        players.append({"id": pid, "name": f"{r['firstName']} {r['lastName']}", "pos": pos, "league": "liiga", "team": tid, "goalie": pos == "G",
                        "cur": r, "u20": r.get("isU20"), "nat": r.get("nationality")})

# ---- DEL (team stat pages)
for fn in sorted(glob.glob(f"{RAW}/euro/del_*.html")):
    slug = os.path.basename(fn)[4:-5]
    if slug == "home":
        continue
    h = open(fn, encoding="utf-8", errors="ignore").read()
    title = re.search(r"<title>(.*?)</title>", h, re.S)
    tname = slug.replace("-", " ").title()
    tid = add_team("del", slug, tname)
    for t in re.findall(r"<table.*?</table>", h, re.S):
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S)
        if not rows:
            continue
        head = [re.sub(r"\s+", " ", re.sub("<[^>]+>", "", c)).strip() for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", rows[0], re.S)]
        goalie = "SV%" in head
        for r in rows[1:]:
            c = [html.unescape(re.sub(r"\s+", " ", re.sub("<[^>]+>", "", x))).strip() for x in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", r, re.S)]
            if len(c) < len(head) or not c[2]:
                continue
            row = dict(zip(head, c))
            pid = f"del-{slug}-{norm(row['Name'])}"
            pos = "G" if goalie else ("D" if h01(pid) < 0.34 else ["C", "LW", "RW"][int(h01(pid + 'p') * 3)])
            players.append({"id": pid, "name": row["Name"], "pos": pos, "league": "del", "team": tid, "goalie": goalie, "cur": row, "nat": row.get("Nat")})

# ---- KHL top scorers (QuantHockey, CC BY-NC)
khl_alias = {"CSKA Moscow": "CSKA Moskva", "Dynamo Moscow": "Dynamo Moskva", "Spartak Moscow": "Spartak Moskva", "SKA Saint Petersburg": "SKA St. Petersburg"}
if os.path.exists(f"{RAW}/euro/khl_top.csv"):
    for r in csv.DictReader(open(f"{RAW}/euro/khl_top.csv", encoding="utf-8")):
        if r["Team"] == "TOT":
            continue
        team = khl_alias.get(r["Team"], r["Team"])
        tid = add_team("khl", team, team)
        pid = f"khl-{norm(r['Name'])}-{norm(team)}"
        pos = "D" if r["Pos"] == "D" else ["C", "LW", "RW"][int(h01(pid) * 3)]
        players.append({"id": pid, "name": r["Name"], "pos": pos, "league": "khl", "team": tid, "goalie": False, "cur": r, "age": i(r["Age"]), "nat": r["Nationality"]})

# ---------------------------------------------------- production -> quality index
def skater_line(p):
    """Games, goals, assists, points, pim, +/-, shots for the current (and previous) season."""
    lg = p["league"]
    def ht(r):
        return (i(r.get("games_played")), i(r.get("goals")), i(r.get("assists")), i(r.get("points")), i(r.get("penalty_minutes")), i(r.get("plus_minus")), i(r.get("shots"))) if r else (0,) * 7
    if lg in HT_CODE:
        return ht(p.get("cur")), ht(p.get("prev"))
    if lg == "ncaa":
        def chn(c):
            if not c: return (0,) * 7
            # Rk Name Team Pos Yr GP G A PTS PtPG PIM Shots Sh% GWG PPG SHG +/- FO% TOI/G ...
            return (i(c[5]), i(c[6]), i(c[7]), i(c[8]), i(c[10]), i(c[16]), i(c[11]))
        return chn(p.get("cells")), chn(p.get("prevcells"))
    r = p.get("cur") or {}
    if lg == "liiga":
        return (i(r.get("playedGames")), i(r.get("goals")), i(r.get("assists")), i(r.get("points")), i(r.get("penaltyMinutes")), i(r.get("plusMinus")), i(r.get("shots"))), (0,) * 7
    if lg == "del":
        return (i(r.get("Sp.")), i(r.get("T")), i(r.get("A")), i(r.get("P")), i(r.get("Str.")), i(r.get("+/-")), i(r.get("Sch."))), (0,) * 7
    if lg == "khl":
        return (i(r["GP"]), i(r["G"]), i(r["A"]), i(r["P"]), i(r["PIM"]), i(r["PlusMinus"]), i(r["SOG"])), (0,) * 7
    return (0,) * 7, (0,) * 7

def goalie_line(p):
    """Games, shots against, goals against, minutes."""
    lg, r = p["league"], p.get("cur") or {}
    if lg in HT_CODE:
        def g(r):
            if not r: return (0, 0, 0, 0)
            mins = r.get("minutes_played") or "0"
            m = fl(mins.split(":")[0]) if ":" in str(mins) else fl(mins)
            return (i(r.get("games_played")), i(r.get("shots")), i(r.get("goals_against")), m)
        return g(p.get("cur")), g(p.get("prev"))
    if lg == "ncaa":
        def g(c):
            if not c: return (0, 0, 0, 0)
            nums = [fl(x.replace(":", ".")) for x in c[3:]]
            # find GP, Min, GA, Saves... columns: Rk Name Team Yr GP Min GA GAA Sv Sv% ...
            gp, mins, ga, sv = i(c[4]), fl(c[5].split(":")[0]) if c[5] else 0, i(c[6]), i(c[8])
            return (gp, ga + sv, ga, mins)
        return g(p.get("cells")), g(p.get("prevcells"))
    if lg == "liiga":
        # Liiga summed stats don't carry saves for goalies in basicStats; use games only
        return (i(r.get("playedGames")), 0, 0, i(r.get("timeOnIce")) / 60), (0, 0, 0, 0)
    if lg == "del":
        mins = r.get("Min.", "0:0").split(":")[0]
        return (i(r.get("Sp.")), i(r.get("SV")) + i(r.get("GT")), i(r.get("GT")), fl(mins)), (0, 0, 0, 0)
    return (0, 0, 0, 0), (0, 0, 0, 0)

for p in players:
    p["birth"] = p.get("birth") if p.get("birth") and not str(p.get("birth")).startswith("0000") else None
    if p.get("age") is None:
        p["age"] = age_of(p.get("birth"))
    if p["age"] is None:
        if p["league"] == "ncaa":
            p["age"] = {"Fr": 19, "So": 20, "Jr": 21, "Sr": 22, "Gr": 23}.get(p.get("yr", "")[:2], 21)
        elif p.get("u20"):
            p["age"] = 19
        else:
            p["age"] = 22 + int(h01(p["id"] + "age") * 11)
    if p["goalie"]:
        a, b = goalie_line(p)
        gp, sa, ga, mins = a[0] + 0.7 * b[0], a[1] + 0.7 * b[1], a[2] + 0.7 * b[2], a[3] + 0.7 * b[3]
        p["m"] = {"gp": gp, "sa": sa, "ga": ga, "mins": mins}
        p["stat"] = {"gp": a[0], "sa": a[1], "ga": a[2], "mins": int(a[3])}
    else:
        a, b = skater_line(p)
        gp = a[0] + 0.7 * b[0]
        tot = [a[k] + 0.7 * b[k] for k in range(7)]
        g = max(gp, 1)
        p["m"] = {"gp": gp, "ppg": tot[3] / g, "gpg": tot[1] / g, "apg": tot[2] / g, "sog": tot[6] / g, "pm": tot[5] / g, "pim": tot[4] / g}
        p["stat"] = {"gp": a[0], "g": a[1], "a": a[2], "pts": a[3], "pim": a[4], "pm": a[5], "sog": a[6]}

def zfun(vals):
    vals = [v for v in vals if v is not None]
    m = sum(vals) / len(vals) if vals else 0
    sd = math.sqrt(sum((v - m) ** 2 for v in vals) / len(vals)) if vals else 1
    sd = sd or 1
    return lambda v: max(-3, min(3.5, (v - m) / sd))

ratings_out = []
for lid, (lname, short, level, mean, spread, _) in LEAGUES.items():
    lp = [p for p in players if p["league"] == lid]
    if not lp:
        continue
    sk = [p for p in lp if not p["goalie"]]
    gl = [p for p in lp if p["goalie"]]
    # skaters: points rate (defencemen scaled up), goals, shots, plus/minus; shrunk for small samples
    adj = lambda p: p["m"]["ppg"] * (1.5 if p["pos"] == "D" else 1)
    zp, zg, zs, zpm = zfun([adj(p) for p in sk if p["m"]["gp"] >= 5]), zfun([p["m"]["gpg"] for p in sk if p["m"]["gp"] >= 5]), \
        zfun([p["m"]["sog"] for p in sk if p["m"]["gp"] >= 5]), zfun([p["m"]["pm"] for p in sk if p["m"]["gp"] >= 5])
    for p in sk:
        r = p["m"]["gp"] / (p["m"]["gp"] + 12)
        q = 0.6 * zp(adj(p)) + 0.15 * zg(p["m"]["gpg"]) + 0.15 * zs(p["m"]["sog"]) + 0.1 * zpm(p["m"]["pm"])
        p["q"] = r * q + (1 - r) * -0.9
    for p in gl:
        m = p["m"]
        if m["sa"] > 0:
            lg_sv = sum(x["m"]["sa"] - x["m"]["ga"] for x in gl) / max(1, sum(x["m"]["sa"] for x in gl))
            sv = (m["sa"] - m["ga"] + lg_sv * 400) / (m["sa"] + 400)
            p["qv"] = sv
        else:
            p["qv"] = None
    zsv = zfun([p["qv"] for p in gl if p["qv"] is not None])
    zgp = zfun([p["m"]["gp"] for p in gl])
    for p in gl:
        q = (0.65 * zsv(p["qv"]) if p["qv"] is not None else 0) + 0.35 * zgp(p["m"]["gp"])
        r = p["m"]["gp"] / (p["m"]["gp"] + 10)
        p["q"] = r * q + (1 - r) * -0.9
    # map ranks onto the league's strength distribution (goalies a bit stronger on average, like the NHL)
    for grp, mshift in ((sk, 0), (gl, 1)):
        grp.sort(key=lambda p: -p["q"])
        n = len(grp)
        for k, p in enumerate(grp):
            pct = (k + 0.5) / n
            z = max(-2.2, min(2.8, ND.inv_cdf(1 - pct)))
            p["ovr"] = int(round(mean + mshift + spread * z))

# ---------------------------------------------------------- potential
# Young players are ranked against everyone their age in every league (their OVR is already on
# the NHL scale, so a 17-year-old in the KHL outranks one in the USHL), and potential follows a
# draft-like curve: the best of an age group projects ~80, the 32nd ~58 (first-round level),
# the 100th ~50 (an average NHL regular), and most never become NHL players.
MIN_GROW = {15: 10, 16: 9, 17: 8, 18: 6, 19: 5, 20: 4, 21: 3, 22: 2, 23: 1}
by_age = defaultdict(list)
for p in players:
    by_age[p["age"]].append(p)
for age, ps in by_age.items():
    ps.sort(key=lambda p: -(p["ovr"] + 0.5 * p["q"]))
    for k, p in enumerate(ps):
        floor = p["ovr"] + MIN_GROW.get(age, 0)
        if age <= 20:
            top = 82 - 2.5 * max(0, age - 18) - 4 * max(0, 17 - age)
            curve = top - 7 * math.log(k + 1) + 5 * (h01(p["id"] + "pot") - 0.5) * 2 * 0.6
            p["pot"] = min(95, int(round(max(floor, curve))))
        elif age <= 23:
            room = (4 - (age - 21)) * 2 * (0.6 + 0.8 * h01(p["id"] + "pot"))
            p["pot"] = min(95, int(round(max(floor, p["ovr"] + room))))
        else:
            p["pot"] = p["ovr"] + (1 if age <= 25 else 0)

# ---------------------------------------------------------- individual ratings
def rate(p):
    L, m = p["ovr"], p["m"]
    if p["goalie"]:
        rb = clampR(L + noise(p["id"] + "rb", 6))
        gt = clampR((L - 0.2 * rb) / 0.8)
        p["ratings"] = {"goaltending": gt, "rebound": rb, "endurance": clampR(55 + 8 * (min(m["gp"], 60) / 40 - 0.6) + noise(p["id"] + "en", 6))}
        return
    isD = p["pos"] == "D"
    gp = max(1, m["gp"])
    r = gp / (gp + 12)
    zs = {
        "shooting": (m["gpg"] * 3 - 0.6 + (m["sog"] / 3 - 0.8) * 0.5) * r + noise(p["id"] + "sh", 0.5),
        "passing": (m["apg"] * 3 - 0.9) * r + noise(p["id"] + "pa", 0.5),
        "skating": noise(p["id"] + "sk", 0.8) + max(-1, min(1, (24 - p["age"]) / 8)),
        "defense": (m["pm"] * 2) * r + noise(p["id"] + "de", 0.7),
        "physical": (m["pim"] - 0.6) * 0.8 * r + noise(p["id"] + "ph", 0.7) + ((p.get("weight") or 190) - 190) / 25,
    }
    zs = {k: max(-2.5, min(2.5, v)) for k, v in zs.items()}
    posoff = {"shooting": -8 if isD else 2, "passing": 0, "skating": 0, "defense": 8 if isD else -4, "physical": 4 if isD else -2}
    rt = {k: L + posoff[k] + 7 * v for k, v in zs.items()}
    for _ in range(4):
        d = L - overall_sk({k: clampR(v) for k, v in rt.items()}, p["pos"])
        if d == 0: break
        for k in rt: rt[k] += d
    rt = {k: clampR(v) for k, v in rt.items()}
    rt["faceoffs"] = clampR(L + 4 + noise(p["id"] + "fo", 9) if p["pos"] == "C" else 25 + noise(p["id"] + "fo", 5) if isD else L - 12 + noise(p["id"] + "fo", 8))
    rt["discipline"] = clampR(55 - (m["pim"] - 0.7) * 10 + noise(p["id"] + "di", 6))
    rt["endurance"] = clampR(L + noise(p["id"] + "en", 8))
    p["ratings"] = rt

for p in players:
    rate(p)

# ------------------------------------------------------- link to the NHL import
linked = {}
for p in players:
    n = nhl_match(fixname(p["name"]), p.get("birth"), p["pos"])
    if n and n["id"] not in linked:
        linked[n["id"]] = p
        p["link"] = n["id"]

# Draft rights the NHL import doesn't know about (its prospect lists are incomplete): match
# unlinked players to the last six drafts by name and birth year.
ABBR = {"ARI": "uta", "UTA": "uta"}
picks = {}
for f in sorted(glob.glob(os.path.join(RAW, "draft", "*.json"))):
    d = json.load(open(f))
    for k in d.get("picks", []):
        if "firstName" not in k: continue
        nm = norm(k["firstName"]["default"] + " " + k["lastName"]["default"])
        picks.setdefault(nm, []).append({"team": ABBR.get(k["teamAbbrev"], k["teamAbbrev"].lower()), "year": d["draftYear"],
                                         "round": k["round"], "pick": k["overallPick"], "g": k.get("positionCode") == "G"})
rights_n = 0
for p in players:
    if p.get("link"):
        continue
    for k in picks.get(norm(fixname(p["name"])), []):
        by = int(p["birth"][:4]) if p.get("birth") else k["year"] - 18
        if k["g"] == p["goalie"] and k["year"] - 20 <= by <= k["year"] - 17:
            p["rights"] = k; rights_n += 1
            break
print("draft rights matched:", rights_n)

# AHL affiliates: the NHL team most of a club's NHL-contracted players belong to
votes = defaultdict(Counter)
nhl_by_id = {p["id"]: p for p in nhl["players"]}
for p in players:
    if p["league"] == "ahl" and p.get("link"):
        t = nhl_by_id[p["link"]].get("team")
        if t: votes[p["team"]][t] += 1
assigned = {}
for tid, c in sorted(votes.items(), key=lambda kv: -max(kv[1].values())):
    for nt, _ in c.most_common():
        if nt not in assigned.values():
            assigned[tid] = nt
            break
for t in leagues["ahl"]["teams"]:
    if t["id"] in assigned:
        t["affiliate"] = assigned[t["id"]]
left = [nt for nt in nhl_teams if nt not in assigned.values()]
for t in leagues["ahl"]["teams"]:
    if "affiliate" not in t and left:
        t["affiliate"] = left.pop(0)

# NHL prospects playing in leagues we don't have rosters for (KHL depth, SHL, NL, Czech): place them at their club
league_of = {"KHL": "khl", "SHL": "shl", "NL": "nl", "Czechia": "czech", "Liiga": "liiga", "DEL": "del", "NCAA": "ncaa",
             "OHL": "ohl", "WHL": "whl", "QMJHL": "qmjhl", "USHL": "ushl", "AHL": "ahl"}
links_extra = []
for fn in glob.glob(f"{RAW}/landing/*.json"):
    try:
        d = json.load(open(fn, encoding="utf-8"))
    except Exception:
        continue
    nid = f"nhl{d.get('playerId') or os.path.basename(fn)[:-5]}"
    if nid not in nhl_by_id or nid in linked or nhl_by_id[nid]["slot"] not in ("prospect", "minors"):
        continue
    cur = [s for s in d.get("seasonTotals", []) if s.get("gameTypeId") == 2 and s["season"] == 20262027 and s.get("leagueAbbrev") in league_of]
    if not cur:
        continue
    s = cur[-1]
    lid = league_of[s["leagueAbbrev"]]
    tname = fixenc(s["teamName"]["default"])
    # use an existing team with the same normalized name if we have one
    tid = next((t["id"] for t in leagues[lid]["teams"] if norm(t["name"]) == norm(tname) or norm(t["name"]) in norm(tname) or norm(tname) in norm(t["name"])), None)
    if not tid:
        if LEAGUES[lid][2] == "sim":
            continue   # don't invent teams in simulated leagues
        tid = add_team(lid, tname, tname)
    links_extra.append({"link": nid, "league": lid, "team": tid,
                        "stat": {"gp": s.get("gamesPlayed", 0), "g": s.get("goals", 0), "a": s.get("assists", 0), "pts": s.get("points", 0), "pim": s.get("pim", 0)}})

# season-level leagues without full data: complete club lists (rosters are filled in-game)
CLUBS = {
    "shl": ["Brynäs IF", "Djurgårdens IF", "Frölunda HC", "Färjestad BK", "HV71", "Leksands IF", "Linköping HC", "Luleå HF",
            "Malmö Redhawks", "Rögle BK", "Skellefteå AIK", "Timrå IK", "Växjö Lakers HC", "Örebro HK"],
    "nl": ["HC Ajoie", "HC Ambrì-Piotta", "SC Bern", "EHC Biel-Bienne", "HC Davos", "HC Fribourg-Gottéron", "Genève-Servette HC",
           "EHC Kloten", "Lausanne HC", "HC Lugano", "SCL Tigers", "SC Rapperswil-Jona Lakers", "ZSC Lions", "EV Zug"],
    "czech": ["HC Sparta Praha", "HC Oceláři Třinec", "HC Dynamo Pardubice", "HC Kometa Brno", "Bílí Tygři Liberec", "HC Vítkovice Ridera",
              "HC Motor České Budějovice", "HC Energie Karlovy Vary", "Mountfield HK", "HC Škoda Plzeň", "HC Verva Litvínov",
              "Rytíři Kladno", "HC Olomouc"],
    "khl": ["Dinamo Minsk", "Neftekhimik Nizhnekamsk", "Barys Nur-Sultan", "Lada Togliatti", "Vityaz Podolsk",
            "Spartak Moskva", "Amur Khabarovsk", "Admiral Vladivostok", "Kunlun Red Star"],
}
for lid, names in CLUBS.items():
    have = {norm(t["name"]) for t in leagues[lid]["teams"]}
    for nme in names:
        if not any(norm(nme) == h or norm(nme) in h or h in norm(nme) for h in have):
            add_team(lid, nme, nme)

# -------------------------------------------------- consensus draft rankings (Tankathon)
# Scouts' consensus is blended into potential (60% consensus, 40% stats); ranked players the
# data above doesn't have (mostly Europeans in junior/second-tier leagues) are added at the
# nearest club the game has, with potential from their rank and a current level to match.
CONS_LEAGUE = {"OHL": "ohl", "WHL": "whl", "QMJHL": "qmjhl", "NCAA": "ncaa", "USHL": "ushl", "KHL": "khl", "MHL": "khl",
               "SHL": "shl", "HA": "shl", "U20 Nationell": "shl", "U18 Region": "shl", "NL": "nl", "SL": "nl", "DEL": "del",
               "Czechia": "czech", "Czechia U20": "czech", "Slovak": "czech", "U20 SM-sarja": "liiga"}
CONS_TEAM = {"USDP": "USA Hockey NTDP", "Chaika NN": "Torpedo Nizhny Novgorod", "MHK Spartak Moskva": "Spartak Moskva",
             "Krasnaya Armiya": "CSKA Moskva", "SKA-1946": "SKA St. Petersburg", "GCK Lions": "ZSC Lions",
             "MoDo Hockey": "Timrå IK", "Karlovy Vary": "HC Energie Karlovy Vary", "Liberec": "Bílí Tygři Liberec"}
PRO = {"KHL", "SHL", "HA", "NL", "DEL", "Czechia", "SL"}

def find_team(lid, tname):
    t = norm(CONS_TEAM.get(tname, tname))
    teams = leagues[lid]["teams"]
    hit = next((x for x in teams if norm(x["name"]) == t), None) or next((x for x in teams if t in norm(x["name"]) or norm(x["name"]) in t), None)
    return (hit or teams[int(h01(tname) * len(teams))])["id"]

by_norm = defaultdict(list)
for p in players:
    by_norm[norm(fixname(p["name"]))].append(p)
cons_matched = cons_added = cons_moved = 0
for row in csv.DictReader(l for l in open(os.path.join(os.path.dirname(__file__), "..", "data", "manual", "consensus.csv"), encoding="utf-8") if not l.startswith("#")):
    yr, rank = int(row["draft"]), int(row["rank"]) if row["rank"] else None
    cons = 84 - 7 * math.log(rank) if rank else 72          # #1 84, #10 68, #32 60, #100 52; unranked 2028/29 notables 72
    lid = CONS_LEAGUE[row["league"]]
    by = int(row["birth"][:4])
    cands = [c for c in by_norm.get(norm(row["name"]), []) if not c.get("birth") or abs(int(c["birth"][:4]) - by) <= 1]
    if cands:
        p = cands[0]
        if not p.get("birth"):   # college players often have no birthdate in the stats feed
            p["birth"] = f"{row['birth']}-15"
            p["age"] = age_of(p["birth"])
        p["pot"] = min(95, int(round(max(p["ovr"] + MIN_GROW.get(p["age"], 0), 0.6 * cons + 0.4 * p["pot"]))))
        p["consensus"] = rank or 0
        cons_matched += 1
        if row["league"] in ("OHL", "WHL", "QMJHL", "NCAA", "USHL", "KHL", "SHL", "NL", "DEL", "Czechia"):
            tid = find_team(lid, row["team"])
            if tid != p["team"] or lid != p["league"]:
                p["league"], p["team"] = lid, tid
                cons_moved += 1
        continue
    birth = f"{row['birth']}-15"
    pos = "G" if row["pos"] == "G" else "D" if row["pos"] in ("LD", "RD") else {"LW": "LW", "RW": "RW", "C": "C"}.get(row["pos"], ["C", "LW", "RW"][int(h01(row["name"]) * 3)])
    age = age_of(birth)
    p = {"id": f"cons-{norm(row['name'])}", "name": row["name"], "pos": pos, "goalie": pos == "G", "birth": birth, "age": age,
         "league": lid, "team": find_team(lid, row["team"]), "m": {k: 0 for k in ("gp", "gpg", "apg", "ppg", "sog", "pm", "pim")},
         "stat": {"gp": 0, "g": 0, "a": 0, "pts": 0}, "consensus": rank or 0}
    p["ovr"] = int(round(0.52 * cons + (3 if row["league"] in PRO else 0) - 3 * (yr - 2027) + noise(p["id"] + "ovr", 2)))
    p["pot"] = int(round(max(p["ovr"] + MIN_GROW.get(age, 0), cons + noise(p["id"] + "pot", 1.5))))
    rate(p)
    players.append(p)
    cons_added += 1
print(f"consensus: {cons_matched} matched, {cons_moved} moved to their current club, {cons_added} added")

# ------------------------------------------------------------------- output
out_players = []
for p in players:
    rec = {"id": p["id"], "name": fixname(p["name"]), "pos": p["pos"], "age": p["age"], "league": p["league"], "team": p["team"],
           "ratings": p["ratings"], "potential": max(p["pot"], 0), "stat": p["stat"]}
    if p.get("birth"): rec["birth"] = p["birth"][:10]
    if p.get("nat"): rec["nat"] = p["nat"]
    if p.get("rights"):
        k = p["rights"]
        rec["rights"] = {"teamId": k["team"], "year": k["year"], "round": k["round"], "pick": k["pick"]}
        # scouts' view blends where he was taken with how he's played since
        pick_pot = 44 + 38 * math.exp(-(k["pick"] - 1) / 30)
        rec["potential"] = int(round(max(p["ovr"] + MIN_GROW.get(p["age"], 0), 0.5 * pick_pot + 0.5 * p["pot"])))
    if p.get("link"):
        rec["link"] = p["link"]
        # keep NHL-derived ratings for players with an NHL sample; otherwise use this league's
        rec["keepNhl"] = "q" in nhl_by_id[p["link"]]
    out_players.append(rec)
for l in links_extra:
    out_players.append({"id": l["link"], "link": l["link"], "keepNhl": True, "league": l["league"], "team": l["team"], "stat": l["stat"]})

for lg in leagues.values():
    lg["teams"].sort(key=lambda t: t["name"])
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({"year": nhl["year"], "leagues": list(leagues.values()), "strength": {k: {"mean": v[3], "sd": v[4]} for k, v in LEAGUES.items()},
           "players": out_players}, open(OUT, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)

# report
c = Counter(p["league"] for p in out_players)
print("players by league:", dict(c))
print("linked to NHL players:", sum(1 for p in out_players if p.get("link")), "teams:", {k: len(v["teams"]) for k, v in leagues.items()})
print("AHL affiliates:", sum(1 for t in leagues["ahl"]["teams"] if "affiliate" in t), [(t["abbrev"], t.get("affiliate")) for t in leagues["ahl"]["teams"]][:8])
for lid in ("ohl", "whl", "qmjhl", "ncaa", "ahl"):
    top = sorted([p for p in players if p["league"] == lid and not p["goalie"]], key=lambda p: -p["pot"])[:4]
    print(lid, [(fixname(p["name"]), p["age"], p["ovr"], p["pot"], p["stat"]["pts"]) for p in top])
