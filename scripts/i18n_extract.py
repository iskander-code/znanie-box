"""Находит русские строки интерфейса, которых ещё нет в словарях kk/en.

    python scripts/i18n_extract.py            — список непереведённых фраз
    python scripts/i18n_extract.py --check    — код выхода 1, если есть пропуски среди важных

Фразы — это текст между тегами и значения placeholder / title / aria-label без ${…}.
Перевод ищется по точному совпадению, поэтому в словаре хранится сама русская фраза.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
FILES = ["index.html", *[f"js/{n}" for n in (
    "app.js", "sandbox.js", "simulation-ui.js", "teacher.js", "a11y.js", "ideas.js",
    "doc-structure.js", "graph-view.js", "importer.js", "quickstart.js")]]
CYR = re.compile(r"[А-Яа-яЁё]")
TEXT = re.compile(r">([^<>`${}]{2,160})<")
ATTR = re.compile(r'(?:placeholder|title|aria-label)="([^"$`{}]{2,160})"')


def phrases(path: Path) -> list[str]:
    if not path.exists():
        return []
    s = path.read_text(encoding="utf-8")
    found = [m.strip() for m in TEXT.findall(s)] + [m.strip() for m in ATTR.findall(s)]
    code = ("' :", "e.strength", ".bat")
    return [p for p in found if CYR.search(p) and not p.startswith(("//", ")", "=")) and not any(c in p for c in code)]


def main() -> int:
    seen: dict[str, None] = {}
    for f in FILES:
        for p in phrases(WEB / f):
            seen.setdefault(p, None)
    missing = {}
    for lang in ("kk", "en"):
        d = json.loads((WEB / "data" / "locales" / f"{lang}.json").read_text(encoding="utf-8"))
        have = d.get("phrases", {})
        missing[lang] = [p for p in seen if p not in have]
    print(f"Фраз в интерфейсе: {len(seen)}; без перевода kk: {len(missing['kk'])}, en: {len(missing['en'])}")
    if "--list" in sys.argv:
        for p in missing["kk"]:
            print(p)
    return 1 if "--check" in sys.argv and (missing["kk"] or missing["en"]) else 0


if __name__ == "__main__":
    sys.exit(main())
