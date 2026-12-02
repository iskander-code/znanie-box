"""Переводы материалов и схем учителя на қазақша / русский / English.

Материал хранится в мультиязычной структуре: исходные поля + {"source_lang": "ru", "i18n": {"kk": {...}, "en": {...}}}.
Переводит онлайн-нейросеть (если задан ключ: Gemini, Claude, GPT) одним JSON-запросом, иначе нейросеть
Коробки (Ollama). Пока перевода нет, интерфейс показывает оригинал с бейджем языка и кнопкой «Перевести сейчас».
Работает в фоне, по одному заданию, чтобы не мешать ответам Совы.
"""
from __future__ import annotations

import json
import queue
import re
import threading

LANGS = ("kk", "ru", "en")
NAMES = {"kk": "Kazakh (қазақ тілі, Cyrillic, school textbook style)", "ru": "Russian", "en": "English"}
MAX_TEXT = 3000  # длинный параграф переводим началом: на слабом ноутбуке полный перевод занял бы минуты

PROMPT = ("You are a professional translator of school textbooks in Kazakhstan. Translate every string value of the JSON "
          "into {lang}. Keep the JSON keys, numbers, formulas and proper names unchanged. Natural academic style, no comments. "
          "Return ONLY the JSON object.")


def detect_lang(text: str) -> str:
    """Язык оригинала по буквам: казахские буквы → kk, кириллица → ru, иначе en."""
    t = str(text or "")
    if re.search(r"[әғқңөұүһі]", t, re.I):
        return "kk"
    if re.search(r"[а-яё]", t, re.I):
        return "ru"
    return "en"


def _json_from(text: str) -> dict:
    m = re.search(r"\{.*\}", text or "", re.S)
    return json.loads(m.group(0)) if m else {}


def translate_obj(obj: dict, lang: str) -> dict | None:
    """Перевод словаря строк. None — если ни онлайн-, ни локальная нейросеть недоступны."""
    import llm
    import online
    messages = [{"role": "system", "content": PROMPT.format(lang=NAMES[lang])},
                {"role": "user", "content": json.dumps(obj, ensure_ascii=False)}]
    tries = []
    if online.available():
        pid = llm.provider() if llm.provider() != "local" else online.available()[0]["id"]
        tries.append(lambda: "".join(online.stream(pid, messages)))
    if llm.model(wait=2):
        tries.append(lambda: llm.chat(messages, fmt="json", max_tokens=2500))
    for call in tries:
        try:
            data = _json_from(call())
        except Exception:  # noqa: BLE001 — нет связи: пробуем следующую нейросеть
            continue
        if isinstance(data, dict) and data:
            return {k: str(data.get(k, v)) if isinstance(v, str) else data.get(k, v) for k, v in obj.items()}
    return None


def doc_fields(doc: dict) -> dict:
    text = str(doc.get("text", ""))
    return {"title": doc.get("title", ""), "summary": doc.get("summary", ""), "section": doc.get("section", ""), "text": text[:MAX_TEXT]}


def graph_fields(g: dict) -> dict:
    out = {"title": g.get("title", "")}
    for n in g.get("nodes", []):
        out[f"node:{n['id']}"] = n.get("label", "")
    return out


def translate_doc(doc: dict, langs=None) -> bool:
    """Дописывает doc["i18n"][lang]. True — если появился хотя бы один перевод."""
    src = doc.get("source_lang") or detect_lang(doc.get("title", "") + " " + doc.get("text", "")[:300])
    doc["source_lang"] = src
    done = False
    for lang in langs or [x for x in LANGS if x != src]:
        if lang == src or (doc.get("i18n") or {}).get(lang):
            continue
        res = translate_obj(doc_fields(doc), lang)
        if res:
            res["partial"] = len(str(doc.get("text", ""))) > MAX_TEXT
            doc.setdefault("i18n", {})[lang] = res
            done = True
    return done


def translate_graph(g: dict, langs=None) -> bool:
    src = g.get("source_lang") or detect_lang(g.get("title", "") + " " + " ".join(n.get("label", "") for n in g.get("nodes", [])))
    g["source_lang"] = src
    done = False
    for lang in langs or [x for x in LANGS if x != src]:
        if lang == src or (g.get("i18n") or {}).get(lang):
            continue
        res = translate_obj(graph_fields(g), lang)
        if res:
            g.setdefault("i18n", {})[lang] = {"title": res.get("title", g.get("title", "")),
                                             "labels": {k[5:]: v for k, v in res.items() if k.startswith("node:")}}
            done = True
    return done


class Translator:
    """Фоновая очередь переводов: задание = функция, которая переводит и сохраняет."""

    def __init__(self):
        self.q: queue.Queue = queue.Queue()
        threading.Thread(target=self._worker, daemon=True).start()

    def submit(self, fn):
        self.q.put(fn)

    def _worker(self):
        while True:
            fn = self.q.get()
            try:
                fn()
            except Exception as e:  # noqa: BLE001
                print(f"[перевод] {e}")
