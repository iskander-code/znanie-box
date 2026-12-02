"""Загрузка учебников и материалов с ИИ-сортировкой (только стандартная библиотека Python).

Конвейер: файл (с компьютера или USB-флешки) → постраничное чтение без загрузки
всего файла в память → разбиение на параграфы → определение предмета и класса
(онлайн-ИИ → нейросеть Коробки → словарь школьных терминов) → карточки для учителя
→ «Добавить в библиотеку школы» → поиск Совы (rag.py) сразу знает новые темы.

Форматы: PDF (pypdf, если установлен, иначе встроенный экстрактор через mmap),
DOCX (XML внутри zip, без python-docx), TXT, MD, JSON, HTML (опыт → web/sims/).
"""
from __future__ import annotations

import html as html_lib
import json
import mmap
import os
import queue
import re
import shutil
import string
import sys
import threading
import time
import uuid
import zipfile
import zlib
from pathlib import Path
from xml.etree import ElementTree as ET

MAX_FILE = 300 * 1024 * 1024  # 300 МБ
CHUNK = 1024 * 1024
EXTS = {".pdf", ".docx", ".txt", ".md", ".markdown", ".json", ".html", ".htm"}
SUBJECTS = ("history", "physics", "algebra", "geometry", "biology", "chemistry", "geography")
SUBJECT_RU = {"history": "История Казахстана", "physics": "Физика", "algebra": "Алгебра", "geometry": "Геометрия",
              "biology": "Биология", "chemistry": "Химия", "geography": "География"}
MAX_TOPICS = 400
MAX_TOPIC_CHARS = 20000
USB_FOLDER = "ZnanieBox_Update"


# ---------------------------------------------------------------- multipart без модуля cgi
def save_multipart(rfile, length: int, boundary: bytes, dest_dir: Path) -> list[tuple[str, Path]]:
    """Потоково сохраняет файлы из multipart/form-data на диск (кусками по 1 МБ). Возвращает [(имя, путь)]."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    delim = b"\r\n--" + boundary
    remaining = length
    buf = b""

    def fill(n: int = CHUNK) -> bool:
        nonlocal buf, remaining
        if remaining <= 0:
            return False
        data = rfile.read(min(n, remaining))
        if not data:
            remaining = 0
            return False
        remaining -= len(data)
        buf += data
        return True

    # Первая граница идёт без \r\n впереди.
    while b"\r\n" not in buf and fill():
        pass
    first = b"--" + boundary
    if not buf.startswith(first):
        raise ValueError("Повреждённая форма загрузки")
    buf = buf[len(first):]
    saved: list[tuple[str, Path]] = []
    while True:
        while len(buf) < 4 and fill():
            pass
        if buf.startswith(b"--"):
            break  # конец формы
        if buf.startswith(b"\r\n"):
            buf = buf[2:]
        while b"\r\n\r\n" not in buf:
            if not fill():
                raise ValueError("Форма загрузки оборвалась")
        head, buf = buf.split(b"\r\n\r\n", 1)
        disp = head.decode("utf-8", "replace")
        m = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";\r\n]+)"?', disp, re.I)
        name = safe_name(m.group(1)) if m else ""
        target = dest_dir / f"{uuid.uuid4().hex}{Path(name).suffix.lower()}" if name else None
        out = target.open("wb") if target else None
        written = 0
        try:
            while True:
                i = buf.find(delim)
                if i >= 0:
                    if out:
                        out.write(buf[:i])
                    written += i
                    buf = buf[i + len(delim):]
                    break
                keep = len(delim)
                if len(buf) > keep:
                    part = buf[:-keep]
                    if out:
                        out.write(part)
                    written += len(part)
                    buf = buf[-keep:]
                if written > MAX_FILE:
                    raise ValueError("Файл больше 300 МБ")
                if not fill():
                    raise ValueError("Форма загрузки оборвалась")
        finally:
            if out:
                out.close()
        if target:
            saved.append((name, target))
    # дочитываем остаток, чтобы соединение осталось корректным
    while remaining > 0 and fill():
        buf = b""
    return saved


def save_raw(rfile, length: int, name: str, dest_dir: Path) -> Path:
    """Тело запроса — сам файл (заголовок X-Filename). Пишется кусками, память не растёт."""
    if length > MAX_FILE:
        raise ValueError("Файл больше 300 МБ")
    dest_dir.mkdir(parents=True, exist_ok=True)
    target = dest_dir / f"{uuid.uuid4().hex}{Path(name).suffix.lower()}"
    left = length
    with target.open("wb") as out:
        while left > 0:
            data = rfile.read(min(CHUNK, left))
            if not data:
                break
            out.write(data)
            left -= len(data)
    return target


def safe_name(name: str) -> str:
    name = Path(str(name).replace("\\", "/")).name
    name = re.sub(r"[\x00-\x1f<>:\"|?*]", "_", name).strip(" .")
    return name[:120] or "file"


# ---------------------------------------------------------------- чтение форматов
def _decode(raw: bytes) -> str:
    for enc in ("utf-8-sig", "cp1251", "utf-16"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", "replace")


def iter_text_pages(path: Path, size: int = 6000):
    """TXT / MD: читаем кусками по строкам, отдаём «страницы» примерно по 6000 символов."""
    raw = path.read_bytes() if path.stat().st_size < 50 * CHUNK else None
    if raw is None:  # большой текст — построчно
        with path.open("rb") as f:
            page = []
            n = 0
            for line in f:
                s = _decode(line)
                page.append(s)
                n += len(s)
                if n >= size:
                    yield "".join(page)
                    page, n = [], 0
            if page:
                yield "".join(page)
        return
    text = _decode(raw)
    for i in range(0, len(text), size):
        j = text.rfind("\n", i, i + size) if i + size < len(text) else len(text)
        yield text[i:j if j > i else i + size]


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def iter_docx_paragraphs(path: Path):
    """DOCX без python-docx: word/document.xml читается потоково (iterparse). Отдаёт (стиль, текст)."""
    with zipfile.ZipFile(path) as z, z.open("word/document.xml") as f:
        for _, el in ET.iterparse(f, events=("end",)):
            if el.tag != f"{W}p":
                continue
            style = el.find(f"{W}pPr/{W}pStyle")
            sname = (style.get(f"{W}val") if style is not None else "") or ""
            text = "".join(t.text or "" for t in el.iter(f"{W}t")).strip()
            el.clear()
            if text:
                yield sname, text


def pdf_page_count(path: Path) -> int:
    try:
        import pypdf  # noqa: F401
        return len(pypdf.PdfReader(str(path)).pages)
    except Exception:  # noqa: BLE001
        pass
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        return max(1, len(re.findall(rb"/Type\s*/Page[^s]", m)))


def iter_pdf_pages(path: Path):
    """Страницы PDF по одной. С pypdf — точно; без него — встроенный экстрактор."""
    try:
        import pypdf
    except ImportError:
        pypdf = None
    if pypdf:
        reader = pypdf.PdfReader(str(path))
        for page in reader.pages:
            try:
                yield page.extract_text() or ""
            except Exception:  # noqa: BLE001 — одна битая страница не ломает книгу
                yield ""
        return
    yield from _builtin_pdf_pages(path)


_TJ = re.compile(rb"\[((?:[^\]\\]|\\.)*)\]\s*TJ|(\((?:[^()\\]|\\.)*\)|<[0-9A-Fa-f\s]+>)\s*(?:Tj|'|\")|(T\*|Td|TD|Tm|ET)")


def _cmap(data: bytes, table: dict[int, str]):
    for a, b in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", re.sub(rb"beginbfrange.*?endbfrange", b"", data, flags=re.S)):
        try:
            table[int(a, 16)] = bytes.fromhex(b.decode()).decode("utf-16-be", "ignore")
        except ValueError:
            pass
    for block in re.findall(rb"beginbfrange(.*?)endbfrange", data, re.S):
        for a, b, c in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            lo, hi, start = int(a, 16), int(b, 16), int(c, 16)
            for k in range(lo, min(hi, lo + 2000) + 1):
                table[k] = chr(start + k - lo) if start + k - lo < 0x110000 else ""


def _pdf_string(tok: bytes, cmap: dict[int, str]) -> str:
    if tok.startswith(b"<"):
        hx = re.sub(rb"\s", b"", tok[1:-1])
        if cmap and len(hx) % 4 == 0:
            return "".join(cmap.get(int(hx[i:i + 4], 16), "") for i in range(0, len(hx), 4))
        try:
            return bytes.fromhex(hx.decode()).decode("cp1251", "ignore")
        except ValueError:
            return ""
    s = tok[1:-1]
    s = re.sub(rb"\\([nrtbf()\\])", lambda m: {b"n": b"\n", b"r": b"", b"t": b" ", b"b": b"", b"f": b""}.get(m.group(1), m.group(1)), s)
    s = re.sub(rb"\\([0-7]{1,3})", lambda m: bytes([int(m.group(1), 8) & 255]), s)
    if cmap and len(s) % 2 == 0 and any(c < 32 for c in s[::2]):
        return "".join(cmap.get(int.from_bytes(s[i:i + 2], "big"), "") for i in range(0, len(s), 2))
    try:
        return s.decode("utf-8")
    except UnicodeDecodeError:
        return s.decode("cp1251", "ignore")


def _builtin_pdf_pages(path: Path):
    """Запасной экстрактор: проходит по потокам через mmap (файл не читается в память целиком),
    распаковывает FlateDecode и собирает текст операторов Tj/TJ. «Страница» = поток содержимого."""
    with path.open("rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        cmap: dict[int, str] = {}
        streams = []
        pos = 0
        while True:
            i = m.find(b"stream", pos)
            if i < 0:
                break
            start = i + 6
            if m[start:start + 2] == b"\r\n":
                start += 2
            elif m[start:start + 1] in (b"\n", b"\r"):
                start += 1
            else:
                pos = start
                continue
            end = m.find(b"endstream", start)
            if end < 0:
                break
            head = m[max(0, i - 400):i]
            k = head.rfind(b" obj")
            head = head[k:] if k >= 0 else head  # словарь именно этого потока, а не соседнего объекта
            binary = b"/Image" in head or b"/FontFile" in head or b"/Length1" in head or b"/XRef" in head or b"/ObjStm" in head
            streams.append((start, end, b"FlateDecode" in head, binary))
            pos = end + 9
        decoded = []
        for start, end, flate, binary in streams:
            if binary:
                continue
            data = m[start:end]
            if flate:
                try:
                    data = zlib.decompressobj().decompress(data, 8 * CHUNK)
                except zlib.error:
                    continue
            if b"begincmap" in data:
                _cmap(data, cmap)
            elif b"Tj" in data or b"TJ" in data:
                decoded.append(data)
        for data in decoded:
            out = []
            for mt in _TJ.finditer(data):
                arr, single, op = mt.groups()
                if arr is not None:
                    for part in re.findall(rb"\((?:[^()\\]|\\.)*\)|<[0-9A-Fa-f\s]+>|(-?\d+\.?\d*)", arr):
                        out.append(_pdf_string(part, cmap) if isinstance(part, bytes) and part[:1] in (b"(", b"<") else "")
                elif single is not None:
                    out.append(_pdf_string(single, cmap))
                elif op:
                    out.append("\n" if op in (b"T*", b"ET", b"TD", b"Td") else " ")
            yield re.sub(r"[ \t]+", " ", "".join(out))


def html_is_sim(path: Path) -> bool:
    with path.open("rb") as f:
        head = f.read(200_000).decode("utf-8", "ignore").lower()
    return "<canvas" in head or "phet" in head or head.count("<script") >= 2


def strip_html(text: str) -> str:
    text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
    text = re.sub(r"(?i)<(br|/p|/h\d|/li|/div)>", "\n", text)
    return html_lib.unescape(re.sub(r"<[^>]+>", " ", text))


# ---------------------------------------------------------------- параграфы
HEADING = re.compile(
    r"^\s*(?:§\s*\d+[.\d]*|(?:Параграф|Тема|Глава|Раздел|Урок|Тарау|Бөлім|Сабақ|Тақырып|Chapter|Lesson|Unit)\s+[\dIVXLC]+[.\d]*"
    r"|\d{1,2}(?:\.\d{1,2}){0,2}\.?\s+[А-ЯЁӘҒҚҢӨҰҮҺІA-Z])[^\n]{0,120}$", re.M)


def is_heading(line: str) -> bool:
    s = line.strip()
    if not s or len(s) > 130:
        return False
    if HEADING.match(s) or s.startswith("#"):
        return True
    letters = [c for c in s if c.isalpha()]
    return 6 <= len(s) <= 80 and len(letters) >= 5 and all(c.isupper() for c in letters) and not s.endswith((".", ","))


class Splitter:
    """Собирает параграфы по ходу чтения страниц — без хранения всей книги в памяти."""

    def __init__(self, fallback_title: str):
        self.fallback = fallback_title
        self.topics: list[dict] = []
        self.cur = {"title": fallback_title, "parts": [], "chars": 0, "page": 1}
        self.headings: list[str] = []
        self.first_pages: list[str] = []

    def add_line(self, line: str, page: int):
        s = line.strip()
        if not s:
            return
        if is_heading(s):
            self._flush()
            title = s.lstrip("#").strip()
            self.headings.append(title)
            self.cur = {"title": title[:120], "parts": [], "chars": 0, "page": page}
            return
        if self.cur["chars"] < MAX_TOPIC_CHARS:
            self.cur["parts"].append(s)
            self.cur["chars"] += len(s) + 1

    def add_page(self, text: str, page: int):
        if len(self.first_pages) < 3 and text.strip():
            self.first_pages.append(text[:3000])
        for line in text.splitlines():
            self.add_line(line, page)

    def _flush(self):
        text = _join(self.cur["parts"])
        if len(text) >= 200 and len(self.topics) < MAX_TOPICS:
            self.topics.append({"title": self.cur["title"], "text": text, "page": self.cur["page"]})
        elif self.topics and text:  # короткий кусок приклеиваем к предыдущему параграфу
            self.topics[-1]["text"] = (self.topics[-1]["text"] + " " + text)[:MAX_TOPIC_CHARS]

    def finish(self) -> list[dict]:
        self._flush()
        if not self.topics:  # заголовков нет — режем на куски по ~4000 символов
            return []
        return self.topics


def _join(parts: list[str]) -> str:
    text = " ".join(parts)
    text = re.sub(r"(\w)-\s+(\w)", r"\1\2", text)  # переносы слов в PDF
    return re.sub(r"\s+", " ", text).strip()[:MAX_TOPIC_CHARS]


def chunk_text(text: str, title: str, size: int = 4000) -> list[dict]:
    text = re.sub(r"\s+", " ", text).strip()
    out = []
    for i in range(0, len(text), size):
        j = text.rfind(". ", i, i + size) + 1 if i + size < len(text) else len(text)
        if j <= i:
            j = min(i + size, len(text))
        piece = text[i:j].strip()
        if len(piece) >= 200:
            out.append({"title": f"{title} — часть {len(out) + 1}", "text": piece, "page": None})
        if len(out) >= MAX_TOPICS:
            break
    return out


# ---------------------------------------------------------------- классификация
_KW: dict[str, list[str]] | None = None


def keywords(web_dir: Path) -> dict[str, list[str]]:
    global _KW
    if _KW is None:
        data = json.loads((web_dir / "data" / "subject-keywords.json").read_text(encoding="utf-8"))
        _KW = {k: v for k, v in data.items() if k in SUBJECTS}
    return _KW


WORD = re.compile(r"[a-zа-яёәғқңөұүһі]+")


def classify_keywords(sample: str, kw: dict[str, list[str]]) -> tuple[str, float]:
    """Рубрикатор без нейросети: считаем слова, начинающиеся с терминов предмета (длинные термины весомее)."""
    words = WORD.findall(sample.lower())
    scores = {s: 0.0 for s in kw}
    for w in words:
        for subj, stems in kw.items():
            for st in stems:
                if w.startswith(st):
                    scores[subj] += 1 + min(len(st), 8) / 4
                    break
    best = max(scores, key=scores.get)
    total = sum(scores.values()) or 1
    return best, round(scores[best] / total, 2)


GRADE = re.compile(r"(\d{1,2})\s*(?:-?(?:й|ый|ой))?\s*(?:класс|кл\.|сынып|grade)|(?:класс|сынып|grade)\s*(\d{1,2})", re.I)


def detect_grade(*texts: str) -> int | None:
    for t in texts:
        for m in GRADE.finditer(t or ""):
            g = int(m.group(1) or m.group(2))
            if 5 <= g <= 11:
                return g
    return None


CLASSIFY_PROMPT = (
    "Ты помогаешь школьному библиотекарю в Казахстане. По названию файла, оглавлению и первым страницам учебника "
    "определи предмет и класс. Предмет — строго одно из: history (История Казахстана), physics, algebra, geometry, "
    "biology, chemistry, geography. Класс — число 5–11. Для каждого параграфа из списка дай краткое резюме (1 предложение) "
    "и 2–4 ключевых термина. Ответь ТОЛЬКО JSON: "
    '{"subject": "...", "grade": 7, "paragraphs": [{"i": 0, "summary": "...", "terms": ["..."]}]}'
)


def _json_from(text: str) -> dict:
    m = re.search(r"\{.*\}", text or "", re.S)
    return json.loads(m.group(0)) if m else {}


def classify(name: str, splitter_headings: list[str], first_pages: list[str], topics: list[dict], web_dir: Path, log=print) -> dict:
    """Онлайн-ИИ → нейросеть Коробки → словарь терминов. Нейросети уходят только заголовки и начало книги."""
    name = re.sub(r"[_.]+", " ", name)  # «Физика_8_класс.pdf» → «Физика 8 класс pdf»
    sample = " ".join([name, *splitter_headings[:80], *first_pages])
    kw_subject, kw_conf = classify_keywords(sample + " " + " ".join(t["text"][:400] for t in topics[:30]), keywords(web_dir))
    grade = detect_grade(name, *first_pages[:3])
    result = {"subject": kw_subject, "grade": grade, "confidence": kw_conf, "by": "keywords", "model": None, "paragraphs": {}}
    outline = "\n".join(f"{i}. {t['title']}: {t['text'][:220]}" for i, t in enumerate(topics[:40]))
    user = f"Файл: {name}\n\nОГЛАВЛЕНИЕ И ПАРАГРАФЫ:\n{outline}\n\nПЕРВЫЕ СТРАНИЦЫ:\n{' '.join(first_pages)[:2500]}"
    messages = [{"role": "system", "content": CLASSIFY_PROMPT}, {"role": "user", "content": user}]
    import llm
    import online

    attempts = []
    if online.available():
        pid = (llm.provider() if llm.provider() != "local" else online.available()[0]["id"])
        attempts.append(("online", online.label(pid), lambda: "".join(online.stream(pid, messages))))
    if llm.model(wait=2):
        attempts.append(("local", llm.model(), lambda: llm.chat(messages[:1] + [{"role": "user", "content": user[:3000]}], fmt="json", max_tokens=900)))
    for by, model, call in attempts:
        try:
            data = _json_from(call())
        except Exception as e:  # noqa: BLE001 — нет связи или модель не ответила: пробуем следующий уровень
            log(f"[импорт] {by}: {e}")
            continue
        subj = str(data.get("subject", "")).strip().lower()
        if subj not in SUBJECTS:
            continue
        g = normalize_grade(data.get("grade"))
        paras = {}
        for p in data.get("paragraphs") or []:
            try:
                paras[int(p.get("i"))] = {"summary": str(p.get("summary", ""))[:300], "terms": [str(x)[:40] for x in (p.get("terms") or [])][:5]}
            except (TypeError, ValueError, AttributeError):
                continue
        result.update(subject=subj, grade=g if g and 5 <= g <= 11 else grade, confidence=0.9 if by == "online" else 0.75,
                      by=by, model=model, paragraphs=paras)
        break
    return result


def local_terms(text: str, kw_stems: list[str], n: int = 4) -> list[str]:
    """Термины без нейросети: частые слова параграфа, похожие на термины предмета."""
    counts: dict[str, int] = {}
    for w in WORD.findall(text.lower()):
        if len(w) >= 6 and any(w.startswith(s) for s in kw_stems):
            counts[w] = counts.get(w, 0) + 1
    return [w for w, _ in sorted(counts.items(), key=lambda x: -x[1])[:n]]


def summary_of(text: str) -> str:
    m = re.match(r"(.{40,260}?[.!?])(\s|$)", text)
    return (m.group(1) if m else text[:200]).strip()


# ---------------------------------------------------------------- класс без дублей
GRADE_WORDS = re.compile(r"\s*(?:\d{1,2}\s*-?\s*(?:й|ый|ой)?\s*(?:класс[а-я]*|кл\.?|сынып[а-я]*)|(?:класс|сынып|grade)\s*\d{1,2})\.?", re.I)


def normalize_grade(value) -> int | None:
    """«8», 8, «8 класс», «8-сынып», «Grade 8», «8 класс 8 класс» → 8."""
    m = re.search(r"\d{1,2}", str(value or ""))
    g = int(m.group(0)) if m else None
    return g if g and 1 <= g <= 11 else None


def strip_grade(text: str) -> str:
    """«Физика 8 класс» → «Физика»: класс показывается отдельно, без «8 класс 8 класс»."""
    out = re.sub(r"\s{2,}", " ", GRADE_WORDS.sub(" ", str(text or ""))).strip(" ·,–-")
    return out or str(text or "").strip()


# ---------------------------------------------------------------- USB-флешки
def removable_roots() -> list[Path]:
    """Подключённые съёмные диски: Windows — тип DRIVE_REMOVABLE; Linux/macOS — точки монтирования."""
    roots: list[Path] = []
    if os.name == "nt":
        try:
            import ctypes
            mask = ctypes.windll.kernel32.GetLogicalDrives()
            for i, letter in enumerate(string.ascii_uppercase):
                if mask >> i & 1:
                    root = f"{letter}:\\"
                    if ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(root)) == 2:  # DRIVE_REMOVABLE
                        roots.append(Path(root))
        except Exception:  # noqa: BLE001
            pass
    else:
        user = os.environ.get("USER", "")
        for base in (f"/media/{user}", "/media", f"/run/media/{user}", "/mnt", "/Volumes"):
            p = Path(base)
            if p.is_dir():
                for child in p.iterdir():
                    if child.is_dir() and child.name not in ("Macintosh HD", user) and os.path.ismount(child):
                        roots.append(child)
    extra = os.environ.get("ZNANIE_USB_ROOT")  # для тестов и нестандартных дисков
    if extra and Path(extra).is_dir():
        roots.append(Path(extra))
    return list(dict.fromkeys(roots))


def scan_usb(limit: int = 300) -> list[dict]:
    """Ищем папку ZnanieBox_Update; если её нет — учебники в корне и на один уровень ниже."""
    found = []
    for root in removable_roots():
        upd = root / USB_FOLDER
        bases = [(upd, 6)] if upd.is_dir() else [(root, 2)]
        for base, depth in bases:
            for dirpath, dirnames, filenames in os.walk(base):
                level = len(Path(dirpath).relative_to(base).parts)
                if level >= depth:
                    dirnames[:] = []
                dirnames[:] = [d for d in dirnames if not d.startswith((".", "$", "System Volume"))]
                for fn in filenames:
                    p = Path(dirpath) / fn
                    if p.suffix.lower() in EXTS:
                        try:
                            size = p.stat().st_size
                        except OSError:
                            continue
                        found.append({"path": str(p), "name": fn, "size": size, "drive": str(root), "update": base == upd})
                        if len(found) >= limit:
                            return found
    return found


def usb_allowed(path: str) -> Path | None:
    """Импортировать можно только файл со съёмного диска — путь проверяется, а не берётся на веру."""
    try:
        p = Path(path).resolve(strict=True)
    except (OSError, RuntimeError):
        return None
    for root in removable_roots():
        try:
            p.relative_to(root.resolve())
        except ValueError:
            continue
        if p.is_file() and p.suffix.lower() in EXTS:
            return p
    return None


# ---------------------------------------------------------------- задания и хранилище
class Importer:
    """Очередь заданий: один рабочий поток, чтобы старый школьный компьютер не задыхался."""

    def __init__(self, data_dir: Path, web_dir: Path, on_commit=None, log=print):
        self.dir = Path(data_dir)
        self.uploads = self.dir / "uploads"
        self.store = self.dir / "imported.json"
        self.web = Path(web_dir)
        self.on_commit = on_commit
        self.log = log
        self.jobs: dict[str, dict] = {}
        self.lock = threading.Lock()
        self.q: queue.Queue = queue.Queue()
        self.version = 0
        self.changed = threading.Condition(self.lock)
        self.migrate()
        threading.Thread(target=self._worker, daemon=True).start()

    # --- библиотека загруженных тем
    def docs(self) -> list[dict]:
        try:
            return json.loads(self.store.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []

    def _save_docs(self, docs: list[dict]):
        self.dir.mkdir(parents=True, exist_ok=True)
        tmp = self.store.with_suffix(".tmp")
        tmp.write_text(json.dumps(docs, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.store)

    def migrate(self) -> int:
        """Чистит старые записи: класс — только число, из названия раздела убирается «8 класс» (было «8 класс 8 класс»)."""
        docs = self.docs()
        fixed = 0
        for d in docs:
            g = normalize_grade(d.get("grade"))
            sec = strip_grade(d.get("section", ""))
            new = {"grade": str(g) if g else d.get("grade", ""), "section": sec}
            if any(d.get(k) != v for k, v in new.items()):
                d.update(new)
                fixed += 1
        if fixed:
            self._save_docs(docs)
        return fixed

    def update_doc(self, doc_id: str, fn) -> dict | None:
        """Меняет одну тему функцией fn(doc) -> bool (например, дописывает перевод) и сохраняет."""
        with self.lock:
            docs = self.docs()
            doc = next((d for d in docs if d["id"] == doc_id), None)
            if doc is None:
                return None
        changed = fn(doc)  # перевод может идти долго — без блокировки
        if changed:
            with self.lock:
                docs = self.docs()
                for i, d in enumerate(docs):
                    if d["id"] == doc_id:
                        docs[i] = {**d, "i18n": doc.get("i18n", {}), "source_lang": doc.get("source_lang")}
                self._save_docs(docs)
        return doc

    def remove(self, item_id: str) -> list[str]:
        """Удаляет тему (u<задание>-<номер>) или весь загруженный материал (u<задание>). Возвращает удалённые id."""
        item_id = str(item_id)
        docs = self.docs()
        gone = [d["id"] for d in docs if d["id"] == item_id or d["id"].startswith(item_id + "-")]
        if gone:
            self._save_docs([d for d in docs if d["id"] not in gone])
        return gone

    # --- задания
    def _touch(self, job: dict, **kw):
        with self.changed:
            job.update(kw, updated=time.time())
            self.version += 1
            self.changed.notify_all()

    def add(self, name: str, path: Path, source: str = "upload") -> dict:
        ext = Path(name).suffix.lower()
        job = {"id": uuid.uuid4().hex[:10], "name": name, "source": source, "ext": ext, "size": path.stat().st_size,
               "status": "queued", "done": 0, "total": 0, "error": None, "result": None, "created": time.time(), "updated": time.time()}
        if ext not in EXTS:
            path.unlink(missing_ok=True)
            job.update(status="error", error=f"Формат {ext or '?'} не поддерживается")
        elif job["size"] > MAX_FILE:
            path.unlink(missing_ok=True)
            job.update(status="error", error="Файл больше 300 МБ")
        with self.changed:
            self.jobs[job["id"]] = job
            self.version += 1
            self.changed.notify_all()
        if job["status"] == "queued":
            self.q.put((job["id"], path))
        return job

    def add_usb(self, src: Path) -> dict:
        self.uploads.mkdir(parents=True, exist_ok=True)
        dest = self.uploads / f"{uuid.uuid4().hex}{src.suffix.lower()}"
        with src.open("rb") as a, dest.open("wb") as b:
            shutil.copyfileobj(a, b, CHUNK)
        return self.add(src.name, dest, source="usb")

    def public(self) -> list[dict]:
        with self.lock:
            return [dict(j) for j in sorted(self.jobs.values(), key=lambda j: j["created"])]

    def wait(self, version: int, timeout: float = 15) -> int:
        with self.changed:
            if self.version == version:
                self.changed.wait(timeout)
            return self.version

    def _worker(self):
        while True:
            jid, path = self.q.get()
            job = self.jobs.get(jid)
            if not job:
                continue
            try:
                self._process(job, path)
            except Exception as e:  # noqa: BLE001
                self.log(f"[импорт] {job['name']}: {e}")
                self._touch(job, status="error", error=str(e)[:200])
            finally:
                if job.get("ext") not in (".html", ".htm"):
                    try:
                        path.unlink(missing_ok=True)
                    except OSError:
                        pass

    def _process(self, job: dict, path: Path):
        name, ext = job["name"], job["ext"]
        title = re.sub(r"[_]+", " ", Path(name).stem).strip()
        if ext in (".html", ".htm") and html_is_sim(path):
            sims = self.web / "sims"
            sims.mkdir(exist_ok=True)
            slug = re.sub(r"[^a-z0-9-]+", "-", Path(name).stem.lower()).strip("-") or uuid.uuid4().hex[:8]
            target = sims / f"{slug}.html"
            shutil.move(str(path), target)
            self._touch(job, status="done", done=1, total=1, result={"kind": "lab", "src": f"sims/{target.name}", "title": title})
            return
        sp = Splitter(title)
        if ext == ".json":
            data = json.loads(_decode(path.read_bytes()))
            items = data if isinstance(data, list) else data.get("docs") or data.get("topics") or []
            topics = [{"title": str(d.get("title", title))[:120], "text": str(d.get("text", ""))[:MAX_TOPIC_CHARS], "page": None}
                      for d in items if isinstance(d, dict) and len(str(d.get("text", ""))) >= 50][:MAX_TOPICS]
            self._touch(job, status="reading", done=1, total=1)
            sp.first_pages = [t["text"][:1500] for t in topics[:2]]
            sp.headings = [t["title"] for t in topics]
        else:
            if ext == ".pdf":
                total = pdf_page_count(path)
                pages = iter_pdf_pages(path)
            elif ext == ".docx":
                total = 0
                pages = None
            else:
                total = max(1, path.stat().st_size // 6000)
                pages = (strip_html(p) if ext in (".html", ".htm") else p for p in iter_text_pages(path))
            self._touch(job, status="reading", total=total)
            full_parts: list[str] = []
            if ext == ".docx":
                n = 0
                for style, text in iter_docx_paragraphs(path):
                    n += 1
                    if style.lower().startswith(("heading", "заголовок", "title")) and len(text) < 130:
                        sp._flush()
                        sp.headings.append(text)
                        sp.cur = {"title": text[:120], "parts": [], "chars": 0, "page": None}
                    else:
                        if len(sp.first_pages) < 3 and n % 20 == 1:
                            sp.first_pages.append(text[:1000])
                        sp.add_line(text, 1)
                    if len(full_parts) < 200:
                        full_parts.append(text)
                    if n % 200 == 0:
                        self._touch(job, done=n, total=n)
            else:
                for i, text in enumerate(pages, 1):
                    sp.add_page(text, i)
                    if len(full_parts) < 40:
                        full_parts.append(text)
                    if i % 5 == 0 or i == total:
                        self._touch(job, done=i, total=max(total, i))
            topics = sp.finish()
            if not topics:
                # Заголовков не нашлось: перечитываем и режем на равные части (без хранения книги целиком).
                pieces = []
                if ext == ".pdf":
                    for text in iter_pdf_pages(path):
                        pieces.append(text)
                        if sum(len(p) for p in pieces) > MAX_TOPICS * 4000:
                            break
                else:
                    pieces = full_parts
                topics = chunk_text(" ".join(pieces), title)
        if not topics:
            raise ValueError("В файле не нашлось текста (возможно, это скан без текстового слоя)")
        self._touch(job, status="classifying")
        cls = classify(name, sp.headings, sp.first_pages, topics, self.web, self.log)
        stems = keywords(self.web).get(cls["subject"], [])
        for i, t in enumerate(topics):
            extra = cls["paragraphs"].get(i) or {}
            t["summary"] = extra.get("summary") or summary_of(t["text"])
            t["terms"] = extra.get("terms") or local_terms(t["text"], stems)
        result = {"kind": "book", "title": title, "subject": cls["subject"], "grade": cls["grade"], "confidence": cls["confidence"],
                  "by": cls["by"], "model": cls["model"], "pages": job.get("total") or None, "topics": topics}
        self._touch(job, status="ready", result=result)

    def discard(self, jid: str) -> bool:
        with self.changed:
            ok = self.jobs.pop(jid, None) is not None
            self.version += 1
            self.changed.notify_all()
        return ok

    def commit(self, jid: str, subject: str, grade, title: str | None, keep: list[int] | None) -> dict:
        job = self.jobs.get(jid)
        if not job or job["status"] not in ("ready", "done"):
            raise ValueError("Материал ещё не готов")
        res = job["result"]
        if res["kind"] == "lab":
            self.discard(jid)
            return {"added": 0, "lab": res["src"]}
        if subject not in SUBJECTS:
            raise ValueError("Неизвестный предмет")
        grade = normalize_grade(grade)
        grade = grade if grade and 5 <= grade <= 11 else 7
        docs = self.docs()
        used = {d["id"] for d in docs}
        added = []
        for i, t in enumerate(res["topics"]):
            if keep is not None and i not in keep:
                continue
            did = f"u{jid}-{i}"
            if did in used:
                continue
            added.append({"id": did, "grade": str(grade), "section": strip_grade(title or res["title"])[:80], "title": t["title"][:120],
                          "text": t["text"], "summary": t.get("summary", ""), "terms": t.get("terms", []),
                          "subjectId": subject, "subject": SUBJECT_RU[subject], "imported": True, "source": job["name"]})
        self._save_docs(docs + added)
        if self.on_commit and added:
            self.on_commit(added)
        self.discard(jid)
        return {"added": len(added)}


if __name__ == "__main__":  # быстрый ручной тест: python server/importer.py файл.pdf
    web = Path(__file__).resolve().parent.parent / "web"
    p = Path(sys.argv[1])
    sp = Splitter(p.stem)
    it = iter_pdf_pages(p) if p.suffix.lower() == ".pdf" else iter_text_pages(p)
    for n, page in enumerate(it, 1):
        sp.add_page(page, n)
    tops = sp.finish()
    print(len(tops), "параграфов;", classify_keywords(" ".join(t["text"][:500] for t in tops[:20]), keywords(web)))
