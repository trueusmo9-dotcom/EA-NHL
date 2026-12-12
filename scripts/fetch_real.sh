#!/usr/bin/env bash
# Downloads everything the real-NHL import needs into data/raw (not committed).
# Needs network access to moneypuck.com, api.nhle.com, api-web.nhle.com and highdanger.com.
set -euo pipefail
RAW="${1:-data/raw}"
mkdir -p "$RAW"/{roster,prospects,landing,history}
cd "$RAW"
get() { curl -sfL --max-time 90 -o "$1" "$2"; }

# MoneyPuck season stats (season = start year) and the player list
for y in 2024 2025 2026; do
  for k in skaters goalies; do get "mp_${k}_$y.csv" "https://moneypuck.com/moneypuck/playerData/seasonSummary/$y/regular/$k.csv"; done
done
get bios.csv https://moneypuck.com/moneypuck/playerData/playerBios/allPlayersLookup.csv

# NHL teams, rosters, prospects and the team list (for historical abbreviations)
get standings.json https://api-web.nhle.com/v1/standings/now
python3 -c "import json;print('\n'.join(t['teamAbbrev']['default'] for t in json.load(open('standings.json'))['standings']))" > teams.txt
for t in $(cat teams.txt); do
  get "roster/$t.json" "https://api-web.nhle.com/v1/roster/$t/current"
  get "prospects/$t.json" "https://api-web.nhle.com/v1/prospects/$t"
done
get team_list.json https://api.nhle.com/stats/rest/en/team

# contracts
get contracts.html https://highdanger.com/nhl-contracts

# player pages (draft details) for prospects, young players and minor-leaguers
python3 - <<'PY'
import glob, json, re
ids = set()
for f in glob.glob("prospects/*.json"):
    for g in json.load(open(f)).values(): ids |= {x["id"] for x in g}
roster = set()
for f in glob.glob("roster/*.json"):
    for g in json.load(open(f)).values():
        for x in g:
            roster.add(x["id"])
            ids.add(x["id"])   # draft details for everyone on a roster
ids |= {int(m) for m in re.findall(r"href='/player_(\d+)'", open("contracts.html").read())} - roster
open("need_landing.txt", "w").write("\n".join(map(str, sorted(ids))))
PY
for id in $(cat need_landing.txt); do [ -s "landing/$id.json" ] || get "landing/$id.json" "https://api-web.nhle.com/v1/player/$id/landing" || true; sleep 0.1; done

# every NHL season's totals (regular season + playoffs)
python3 "$(dirname "$0")/fetch_history.py" history 2>/dev/null || python3 ../../scripts/fetch_history.py history
for f in history/team_*_2.json; do
  sid=$(basename "$f" | cut -d_ -f2)
  [ -s "history/team_${sid}_3.json" ] || { curl -sf --max-time 60 "https://api.nhle.com/stats/rest/en/team/summary?limit=100&cayenneExp=seasonId=${sid}%20and%20gameTypeId=3" \
    | python3 -c "import json,sys;print(json.dumps(json.load(sys.stdin)['data']))" > "history/team_${sid}_3.json"; sleep 0.15; }
done
# other leagues: AHL / OHL / WHL / QMJHL / USHL (HockeyTech), NCAA (College Hockey News), Liiga, DEL
python3 "$(dirname "$0")/fetch_hockeytech.py" minor 2>/dev/null || python3 ../../scripts/fetch_hockeytech.py minor
mkdir -p ncaa euro
for u in "overall.php" "overall-goalie.php" "overall.php?season=20252026" "overall-goalie.php?season=20252026"; do
  get "ncaa/$(echo "$u" | tr '?=' '__').html" "https://www.collegehockeynews.com/stats/$u"; sleep 1
done
for y in 2027 2026; do get "euro/liiga_$y.json" "https://liiga.fi/api/v2/players/stats/summed/$y/$y/runkosarja/true?dataType=basicStats"; done
curl -sfL -A "Mozilla/5.0" --max-time 60 -o euro/del_home.html https://www.penny-del.org
for t in $(grep -o 'href="/teams/[^/"]*/statistiken"' euro/del_home.html | sed 's|href="/teams/||;s|/statistiken"||' | sort -u); do
  curl -sfL -A "Mozilla/5.0" --max-time 60 -o "euro/del_$t.html" "https://www.penny-del.org/teams/$t/statistiken"; sleep 0.5
done
mkdir -p draft; for y in 2021 2022 2023 2024 2025 2026; do get "draft/$y.json" "https://api-web.nhle.com/v1/draft/picks/$y/all"; done
cp "$(dirname "$0")/../data/manual/khl_top.csv" euro/ 2>/dev/null || true
# KHL: euro/khl_top.csv holds QuantHockey's top-50 table (CC BY-NC), copied by hand (the site blocks automated downloads)
echo "Downloaded to $RAW"
