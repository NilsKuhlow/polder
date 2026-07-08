#!/usr/bin/env python3
"""Polder content repair: forms-Strings reparieren + Dubletten über Pakete mergen.

Regeln:
- forms als String ("lag, heeft gelegen" oder "ligt, lag, heeft gelegen")
  wird zu {pret, perf} (letzte zwei Teile).
- Dubletten (normalisiertes nl): Karte mit dem NIEDRIGSTEN Tag bleibt
  (Ersteinführung), bei Gleichstand core vor arch, dann kleinste id.
  note der entfernten Karte wird übernommen, falls die bleibende keine hat.
Schreibt die content/*.json in place und loggt jede Änderung.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content"


def norm_nl(s):
    s = s.lower().strip()
    s = re.sub(r"[.,!?;:'\"()]", "", s)
    s = re.sub(r"\s+", " ", s)
    return s


def main():
    files = {}
    all_cards = []  # (file, card)
    for f in sorted(CONTENT.glob("*.json")):
        if f.name in ("plan.json", "immersion.json"):
            continue
        data = json.loads(f.read_text(encoding="utf-8"))
        files[f] = data
        for c in data.get("cards", []):
            all_cards.append((f, c))

    # 1) forms reparieren
    fixed_forms = 0
    for f, c in all_cards:
        forms = c.get("forms")
        if isinstance(forms, str):
            parts = [p.strip() for p in forms.split(",") if p.strip()]
            if len(parts) >= 2:
                c["forms"] = {"pret": parts[-2], "perf": parts[-1]}
                fixed_forms += 1
                print(f"forms repariert: {c['id']} {c['nl']} -> {c['forms']}")
            else:
                c["forms"] = None
                print(f"forms entfernt (unlesbar): {c['id']} {c['nl']}")
        elif isinstance(forms, dict) and not (forms.get("pret") and forms.get("perf")):
            c["forms"] = None
            print(f"forms entfernt (unvollständig): {c['id']} {c['nl']}")

    # 2) Dubletten mergen
    groups = {}
    for f, c in all_cards:
        groups.setdefault(norm_nl(c.get("nl", "")), []).append((f, c))

    removed = 0
    for key, group in sorted(groups.items()):
        if len(group) < 2 or not key:
            continue
        group.sort(key=lambda fc: (fc[1]["day"],
                                   0 if fc[1]["module"] == "core" else 1,
                                   fc[1]["id"]))
        keep_f, keep = group[0]
        for f, c in group[1:]:
            if c.get("note") and not keep.get("note"):
                keep["note"] = c["note"]
                print(f"note übernommen: {keep['id']} <- {c['id']}")
            files[f]["cards"].remove(c)
            removed += 1
            print(f"Dublette entfernt: {c['id']} '{c['nl']}' (Tag {c['day']}), bleibt: {keep['id']} (Tag {keep['day']})")

    for f, data in files.items():
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"\nOK: {fixed_forms} forms repariert, {removed} Dubletten entfernt.")


if __name__ == "__main__":
    main()
