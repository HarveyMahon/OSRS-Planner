"""Build data/diaries.json from the cached Wiki diary pages (scripts/cache/diaries/, fetched by the
"Fetch diary sources" workflow). For each region and tier, from the page's overview tabs: the skill levels
({{DiarySkillStats}}), the quests (the "Quest requirements" table) and other requirements as notes.

    python3 scripts/build_diaries.py
"""
import json, re
from pathlib import Path

print("Build diaries started...", flush=True)
HERE = Path(__file__).parent
ROOT = HERE.parent
CACHE = HERE / "cache" / "diaries"
REGIONS = [("ardougne", "Ardougne"), ("desert", "Desert"), ("falador", "Falador"), ("fremennik", "Fremennik"),
           ("kandarin", "Kandarin"), ("karamja", "Karamja"), ("kourend", "Kourend & Kebos"), ("lumbridge", "Lumbridge & Draynor"),
           ("morytania", "Morytania"), ("varrock", "Varrock"), ("western", "Western Provinces"), ("wilderness", "Wilderness")]
TIERS = ["easy", "medium", "hard", "elite"]
SKILLS = {"Attack", "Hitpoints", "Mining", "Strength", "Agility", "Smithing", "Defence", "Herblore", "Fishing", "Ranged", "Thieving",
          "Cooking", "Prayer", "Crafting", "Firemaking", "Magic", "Fletching", "Woodcutting", "Runecraft", "Slayer", "Farming",
          "Construction", "Hunter", "Sailing"}
quests = json.loads((ROOT / "data/quests.json").read_text(encoding="utf-8"))["quests"]
by_name = {q["name"].lower(): k for k, q in quests.items()}
slug = lambda s: "".join(c if c.isalnum() else "_" for c in s).strip("_").lower()
clean = lambda s: re.sub(r"\s+", " ", re.sub(r"<ref[^>]*>.*?</ref>|<ref[^/]*/>|\{\{[^{}]*\}\}|'''?", "",
                         re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", s), flags=re.S)).strip()

out, missing = {}, set()
for rid, label in REGIONS:
    text = (CACHE / f"wiki_{slug(label + ' Diary')}.txt").read_text(encoding="utf-8")
    overview = text[:text.find("\n==Easy==")]
    tiers = {}
    # the overview's tabber: "Easy=", "|-|Medium=" ... each with {{DiarySkillStats}} and the requirement tables
    parts = re.split(r"(?m)^\|?-?\|?\s*(Easy|Medium|Hard|Elite)\s*=\s*$", overview)
    for i in range(1, len(parts) - 1, 2):
        tier, body = parts[i].lower(), parts[i + 1]
        reqs, notes = [], []
        stats = re.search(r"\{\{DiarySkillStats(.*?)\n\}\}", body, re.S)
        for k, v in re.findall(r"\|\s*([A-Za-z]+)\s*=\s*(\d+)", stats.group(1) if stats else ""):
            if k in SKILLS:
                reqs.append({"skill": k, "level": int(v), "boostable": True})
            elif k == "Combat":
                reqs.append({"combatLevel": int(v)})
        qt = re.search(r"!Quest requirements(.*?)\n\|\}", body, re.S)
        for name in re.findall(r'data-rowid="([^"]+)"', qt.group(1) if qt else ""):
            qid = by_name.get(name.lower()) or by_name.get((name + " (miniquest)").lower()) \
                or by_name.get(name.lower().replace("recipe for disaster/", "recipe for disaster/freeing "))
            if qid: reqs.append({"quest": qid})
            else: missing.add(name)
        at = re.search(r"!Additional requirements(.*?)\n\|\}", body, re.S)
        for line in (at.group(1) if at else "").split("\n|-"):
            line = clean(line.lstrip("|- \n"))
            if line: notes.append(line)
        tiers[tier] = {"requires": {"all": reqs} if reqs else None, **({"notes": notes} if notes else {})}
    if set(tiers) != set(TIERS):
        print(f"  {label}: tiers found {sorted(tiers)}")
    out[rid] = {"name": label, "tiers": tiers}

doc = {"meta": {"description": "Achievement diaries: each tier's skill levels (boostable), quests and other requirements "
                                "(notes), from the Wiki's diary pages. Built by scripts/build_diaries.py."},
       "diaries": out}
(ROOT / "data/diaries.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
n = sum(len(r["tiers"]) for r in out.values())
print(f"Done. {len(out)} regions, {n} tiers.")
if missing: print("Quests not found:", sorted(missing))
