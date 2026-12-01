"""Поиск по библиотеке: SQLite FTS5 (BM25) на основах слов.

Без внешних зависимостей. Основа слова — простое усечение, так же, как в
web/js/tutor-local.js, чтобы сайт и сервер находили одно и то же.
"""
from __future__ import annotations

import json
import threading
import math
import re
import sqlite3
from pathlib import Path

STOP = set(
    "и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от "
    "меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам "
    "ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего "
    "раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы "
    "нее сейчас были куда зачем всех никогда можно при наконец два об другой хоть после над больше тот через эти нас "
    "про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им "
    "более всегда конечно всю между почему расскажи объясни скажи такое это сколько какой какая какие каким каков такие такая тому будут равна равно равен бывает значит делать нужно хочу знать".split()
)
WORD = re.compile(r"[а-яa-z0-9]+")
SENT = re.compile(r"[^.!?]+[.!?]+(?:\s|$)")


def stem(word: str) -> str:
    w = word.lower().replace("ё", "е")
    if len(w) > 6:
        return w[:6]
    if len(w) > 4:
        return w[:-1]
    return w


def tokens(text: str) -> list[str]:
    words = WORD.findall(text.lower().replace("ё", "е"))
    return [stem(w) for w in words if len(w) > 2 and w not in STOP]


def split_sentences(text: str) -> list[str]:
    return [s.strip() for s in SENT.findall(text)] or [text]


def load_docs(library_dir: Path) -> list[dict]:
    """Все темы из web/data/library: index.json перечисляет предметы, у каждого свой файл."""
    library_dir = Path(library_dir)
    docs = []
    for subj in json.loads((library_dir / "index.json").read_text(encoding="utf-8")):
        for d in json.loads((library_dir / f"{subj['id']}.json").read_text(encoding="utf-8")):
            docs.append({**d, "subject": subj["name"], "subjectId": subj["id"]})
    return docs


class Library:
    def __init__(self, library_dir: Path, extra: list[dict] | None = None):
        self.docs = []
        self.by_id = {}
        self.df: dict[str, int] = {}
        self.n = 0
        self.lock = threading.Lock()
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.execute("CREATE VIRTUAL TABLE chunks USING fts5(stems, text UNINDEXED, doc UNINDEXED)")
        self.add_docs(load_docs(library_dir) + list(extra or []))

    def add_docs(self, docs: list[dict]):
        """Добавляет темы в поиск (так попадают учебники, загруженные учителем)."""
        rows = []
        for d in docs:
            if d["id"] in self.by_id:
                continue
            sents = split_sentences(d["text"])
            for i in range(0, len(sents), 2):
                text = " ".join(sents[i : i + 2])
                rows.append((" ".join(tokens(text + " " + d["title"])), text, d["id"]))
        with self.lock:
            self.db.executemany("INSERT INTO chunks VALUES (?, ?, ?)", rows)
            self.db.commit()
            for d in docs:
                if d["id"] not in self.by_id:
                    self.docs.append(d)
                    self.by_id[d["id"]] = d
            # Вес слова (IDF): редкие слова важнее. Слова, которого нет в библиотеке, — сильный знак, что тема не покрыта.
            for stems, _, _ in rows:
                for t in set(stems.split()):
                    self.df[t] = self.df.get(t, 0) + 1
            self.n += len(rows)
            n = self.n
            self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in self.df.items()}
            self.unknown_idf = 1.5 * math.log(1 + (n + 0.5) / 0.5)

    def remove_docs(self, ids) -> int:
        """Убирает темы из поиска (учитель удалил загруженный материал). Веса слов пересчитываются."""
        ids = [i for i in ids if i in self.by_id]
        if not ids:
            return 0
        with self.lock:
            q = ",".join("?" * len(ids))
            for (stems,) in self.db.execute(f"SELECT stems FROM chunks WHERE doc IN ({q})", ids).fetchall():
                for t in set(stems.split()):
                    self.df[t] -= 1
                    if self.df[t] <= 0:
                        del self.df[t]
                self.n -= 1
            self.db.execute(f"DELETE FROM chunks WHERE doc IN ({q})", ids)
            self.db.commit()
            gone = set(ids)
            self.docs = [d for d in self.docs if d["id"] not in gone]
            for i in ids:
                self.by_id.pop(i, None)
            n = max(self.n, 1)
            self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in self.df.items()}
            self.unknown_idf = 1.5 * math.log(1 + (n + 0.5) / 0.5)
        return len(ids)

    def search(self, query: str, k: int = 4) -> list[dict]:
        q = list(dict.fromkeys(tokens(query)))
        if not q:
            return []
        match = " OR ".join(f'"{t}"' for t in q)
        with self.lock:
            rows = self.db.execute(
                "SELECT stems, text, doc, bm25(chunks) AS s FROM chunks WHERE chunks MATCH ? ORDER BY s LIMIT ?",
                (match, k),
            ).fetchall()
        weight = {t: self.idf.get(t, self.unknown_idf) for t in q}
        total = sum(weight.values())
        out = []
        for stems, text, doc_id, s in rows:
            doc = self.by_id[doc_id]
            have = set(stems.split())
            out.append({
                "title": doc["title"],
                "docId": doc_id,
                "graph": doc.get("graph"),
                "text": text,
                # bm25() в SQLite отрицательный: чем меньше, тем лучше.
                "score": round(-s * 3, 3),
                # Доля «веса» слов вопроса, найденных во фрагменте.
                "matched": round(sum(weight[t] for t in q if t in have) / total, 3),
            })
        return out


def is_relevant(fragments: list[dict]) -> bool:
    return bool(fragments) and fragments[0]["matched"] >= 0.45
