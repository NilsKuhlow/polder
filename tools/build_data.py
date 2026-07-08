#!/usr/bin/env python3
"""Polder content build: merge content/*.json into data_core.js, data_arch.js, lessons.js.

Usage: python tools/build_data.py  (from repo root or tools/)
Exit 1 on validation errors. Warnings do not fail the build.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"

CARD_TYPES = {"noun", "verb", "adj", "adv", "phrase", "num", "func"}
CARD_FIELDS = {"id", "day", "module", "type", "nl", "de", "article", "plural",
               "forms", "exNl", "exDe", "cat", "prod", "note"}

errors = []
warnings = []


def err(msg):
    errors.append(msg)


def warn(msg):
    warnings.append(msg)


def norm_nl(s):
    s = s.lower().strip()
    s = re.sub(r"[.,!?;:'\"()]", "", s)
    s = re.sub(r"\s+", " ", s)
    return s


def validate_card(c, pkg):
    cid = c.get("id", "?")
    where = f"{pkg}/{cid}"
    for req in ("id", "day", "module", "type", "nl", "de", "exNl", "exDe", "cat"):
        if not c.get(req):
            err(f"{where}: Pflichtfeld '{req}' fehlt oder leer")
    if not isinstance(c.get("prod"), bool):
        err(f"{where}: 'prod' muss true/false sein")
    if not re.match(r"^[ca]\d{4}$", str(c.get("id", ""))):
        err(f"{where}: id entspricht nicht ^[ca]\\d{{4}}$")
    if not (isinstance(c.get("day"), int) and 1 <= c["day"] <= 40):
        err(f"{where}: day muss int 1..40 sein")
    if c.get("module") not in ("core", "arch"):
        err(f"{where}: module muss core|arch sein")
    if c.get("type") not in CARD_TYPES:
        err(f"{where}: type '{c.get('type')}' unbekannt")
    if c.get("type") == "noun":
        if c.get("article") not in ("de", "het"):
            err(f"{where}: noun braucht article de|het (ist: {c.get('article')!r})")
    else:
        if c.get("article"):
            err(f"{where}: article nur bei noun erlaubt")
        if c.get("plural"):
            err(f"{where}: plural nur bei noun erlaubt")
    if c.get("forms"):
        if c.get("type") != "verb":
            err(f"{where}: forms nur bei verb erlaubt")
        elif not (isinstance(c["forms"], dict) and c["forms"].get("pret") and c["forms"].get("perf")):
            err(f"{where}: forms braucht {{pret, perf}}")
    extra = set(c.keys()) - CARD_FIELDS
    if extra:
        err(f"{where}: unbekannte Felder {sorted(extra)}")


def validate_lesson(l, pkg, seen_days):
    day = l.get("day", "?")
    where = f"{pkg}/Tag {day}"
    if not (isinstance(l.get("day"), int) and 1 <= l["day"] <= 40):
        err(f"{where}: day muss int 1..40 sein")
    elif l["day"] in seen_days:
        err(f"{where}: doppelte Lektion für Tag {l['day']}")
    else:
        seen_days.add(l["day"])
    for req in ("title", "body"):
        if not l.get(req):
            err(f"{where}: Pflichtfeld '{req}' fehlt")
    if not isinstance(l.get("minutes"), int):
        warn(f"{where}: minutes fehlt, setze 3")
        l["minutes"] = 3
    exs = l.get("examples")
    if not (isinstance(exs, list) and exs):
        err(f"{where}: examples (Liste mit nl/de) fehlt")
    else:
        for ex in exs:
            if not (isinstance(ex, dict) and ex.get("nl") and ex.get("de")):
                err(f"{where}: Beispiel ohne nl/de")


def js_array(name, items):
    lines = [f"window.{name} = ["]
    for it in items:
        lines.append("  " + json.dumps(it, ensure_ascii=False, separators=(", ", ": ")) + ",")
    lines.append("];")
    return "\n".join(lines) + "\n"


def clean_card(c):
    """Feste Feldreihenfolge, optionale Felder nur wenn belegt."""
    out = {"id": c["id"], "day": c["day"], "module": c["module"], "type": c["type"],
           "nl": c["nl"].strip(), "de": c["de"].strip()}
    if c.get("article"):
        out["article"] = c["article"]
    if c.get("plural"):
        out["plural"] = c["plural"].strip()
    if c.get("forms"):
        out["forms"] = {"pret": c["forms"]["pret"].strip(), "perf": c["forms"]["perf"].strip()}
    out["exNl"] = c["exNl"].strip()
    out["exDe"] = c["exDe"].strip()
    out["cat"] = c["cat"].strip()
    out["prod"] = c["prod"]
    if c.get("note"):
        out["note"] = c["note"].strip()
    return out


def main():
    plan = json.loads((CONTENT / "plan.json").read_text(encoding="utf-8"))
    targets = {d["day"]: d for d in plan["days"]}

    cards = []
    lessons = []
    immersion = []
    lesson_days = set()

    for f in sorted(CONTENT.glob("*.json")):
        if f.name == "plan.json":
            continue
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except json.JSONDecodeError as e:
            err(f"{f.name}: kein valides JSON ({e})")
            continue
        if "cards" in data:
            for c in data["cards"]:
                validate_card(c, f.name)
                cards.append(c)
        if "lessons" in data:
            for l in data["lessons"]:
                validate_lesson(l, f.name, lesson_days)
                lessons.append(l)
        if "immersion" in data:
            immersion = data["immersion"]

    # ID-Eindeutigkeit
    ids = {}
    for c in cards:
        if c.get("id") in ids:
            err(f"doppelte id {c['id']}")
        ids[c.get("id")] = True

    # Dubletten über normalisiertes nl-Feld
    by_nl = {}
    for c in cards:
        key = norm_nl(c.get("nl", ""))
        if not key:
            continue
        by_nl.setdefault(key, []).append(c.get("id"))
    for key, idlist in sorted(by_nl.items()):
        if len(idlist) > 1:
            err(f"Dublette nl='{key}': {idlist}")

    # Soll/Ist je Tag (Warnung bei Abweichung > 3)
    for day in range(1, 41):
        t = targets[day]
        core_n = sum(1 for c in cards if c.get("day") == day and c.get("module") == "core")
        arch_n = sum(1 for c in cards if c.get("day") == day and c.get("module") == "arch")
        if abs(core_n - t["coreTarget"]) > 3:
            warn(f"Tag {day}: core {core_n} (Soll {t['coreTarget']})")
        if abs(arch_n - t["archTarget"]) > 3:
            warn(f"Tag {day}: arch {arch_n} (Soll {t['archTarget']})")
    missing_lessons = [d for d in range(1, 41) if d not in lesson_days]
    if missing_lessons and lessons:
        warn(f"Lektionen fehlen für Tage: {missing_lessons}")

    if errors:
        print(f"BUILD ABGEBROCHEN: {len(errors)} Fehler")
        for e in errors[:80]:
            print("  FEHLER:", e)
        if len(errors) > 80:
            print(f"  ... und {len(errors) - 80} weitere")
        sys.exit(1)

    cards.sort(key=lambda c: (c["day"], c["id"]))
    lessons.sort(key=lambda l: l["day"])
    core = [clean_card(c) for c in cards if c["module"] == "core"]
    arch = [clean_card(c) for c in cards if c["module"] == "arch"]

    (ROOT / "data_core.js").write_text(js_array("CARDS_CORE", core), encoding="utf-8")
    (ROOT / "data_arch.js").write_text(js_array("CARDS_ARCH", arch), encoding="utf-8")
    lessons_js = js_array("LESSONS", lessons) + "\n" + js_array("IMMERSION", immersion)
    (ROOT / "lessons.js").write_text(lessons_js, encoding="utf-8")

    prod_n = sum(1 for c in core if c["prod"])
    print(f"OK: {len(core)} core ({prod_n} prod), {len(arch)} arch, "
          f"{len(lessons)} Lektionen, {len(immersion)} Immersions-Tipps")
    for w in warnings:
        print("  WARNUNG:", w)


if __name__ == "__main__":
    main()
