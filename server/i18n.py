"""Язык ответа нейросети: қазақша / русский / English.

Язык приходит в каждом запросе (поле "lang" или заголовок X-Lang) и запоминается
для текущего потока обработки. Все обращения к нейросетям (llm.py, online.py)
проходят через apply(), поэтому Сова, схемы, помощник учителя и разбор работ
отвечают на выбранном языке без правки каждого промпта.
"""
from __future__ import annotations

import contextvars

LANGS = ("kk", "ru", "en")
_LANG: contextvars.ContextVar[str] = contextvars.ContextVar("lang", default="ru")

NAMES = {"kk": "Қазақша", "ru": "Русский", "en": "English"}

# Указание добавляется в начало и (коротко) в конец переписки: маленькие локальные
# модели лучше слушаются, когда язык напомнили прямо перед вопросом.
DIRECTIVE = {
    "kk": (
        "ТІЛ: Барлық жауапты тек қазақ тілінде жаз (әдеби, оқулық тілі, кирилл әліпбиі). "
        "Жоғарыдағы «по-русски» деген нұсқауларды елеме — оқушы қазақ тілін таңдады. "
        "Сұрақтарды, кеңестерді, схема түйіндерінің атауларын да қазақша жаз. "
        "Мәтіннен алынған дәйексөздерді (evidence, quote өрістері) түпнұсқа тілінде сөзбе-сөз көшір."
    ),
    "en": (
        "LANGUAGE: Write every answer only in English (clear school-level academic English). "
        "Ignore any earlier instruction to answer in Russian — the learner chose English. "
        "Questions, hints and the names of schema nodes must also be in English. "
        "Quotes taken from the source text (evidence, quote fields) must be copied verbatim in the original language."
    ),
    "ru": "",
}
REMINDER = {"kk": "Жауапты тек қазақ тілінде жаз.", "en": "Answer in English only.", "ru": ""}


def norm(value) -> str:
    v = str(value or "").strip().lower()[:2]
    return v if v in LANGS else "ru"


def set_lang(value) -> str:
    v = norm(value)
    _LANG.set(v)
    return v


def get() -> str:
    return _LANG.get()


def apply(messages: list[dict], lang: str | None = None) -> list[dict]:
    """Копия переписки с указанием языка. Для русского — без изменений."""
    lang = norm(lang) if lang else get()
    if lang == "ru" or not messages:
        return messages
    if DIRECTIVE[lang] in str(messages[0].get("content", "")):
        return messages  # указание уже добавлено (запасной путь онлайн → локальная модель)
    msgs = [dict(m) for m in messages]
    if msgs[0].get("role") == "system":
        msgs[0]["content"] = f"{msgs[0].get('content', '')}\n\n{DIRECTIVE[lang]}"
    else:
        msgs.insert(0, {"role": "system", "content": DIRECTIVE[lang]})
    last = msgs[-1]
    if last.get("role") == "user":
        last["content"] = f"{last.get('content', '')}\n\n({REMINDER[lang]})"
    return msgs
