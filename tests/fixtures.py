"""Маленькие учебники для тестов импорта: TXT, DOCX и PDF собираются прямо в коде, без файлов в репозитории."""
from __future__ import annotations

import zipfile
import zlib
from pathlib import Path

PHYS = [
    ("§ 1. Сила тока", "Электрический ток — это упорядоченное движение заряженных частиц. Сила тока показывает, какой заряд проходит через проводник за одну секунду. Её измеряют амперметром, а единица силы тока — ампер. Чем больше напряжение на концах проводника, тем больше сила тока в нём."),
    ("§ 2. Напряжение", "Напряжение показывает, какую работу совершает электрическое поле, перемещая заряд. Напряжение измеряют вольтметром, единица — вольт. Вольтметр подключают параллельно участку цепи. Батарейка создаёт напряжение, и в замкнутой цепи появляется ток."),
    ("§ 3. Сопротивление и закон Ома", "Сопротивление проводника зависит от его длины, площади сечения и вещества. Закон Ома: сила тока на участке цепи прямо пропорциональна напряжению и обратно пропорциональна сопротивлению. Если сопротивление увеличить, сила тока уменьшится при том же напряжении."),
]


def book_text(title: str = "Физика 8 класс") -> str:
    return title + "\n\n" + "\n\n".join(f"{h}\n{t}\n{t}" for h, t in PHYS)


def make_txt(path: Path) -> Path:
    path.write_text(book_text(), encoding="utf-8")
    return path


def make_docx(path: Path) -> Path:
    w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    paras = ['<w:p><w:r><w:t>Физика 8 класс</w:t></w:r></w:p>']
    for h, t in PHYS:
        paras.append(f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>{h}</w:t></w:r></w:p>')
        paras.append(f"<w:p><w:r><w:t>{t} {t}</w:t></w:r></w:p>")
    doc = f'<?xml version="1.0" encoding="UTF-8"?><w:document {w}><w:body>{"".join(paras)}</w:body></w:document>'
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("word/document.xml", doc)
    return path


def make_pdf(path: Path) -> Path:
    """PDF с кириллицей: шрифт с ToUnicode, текст двухбайтными кодами, потоки сжаты FlateDecode."""
    chars = sorted(set(book_text()))
    code = {c: i + 1 for i, c in enumerate(chars)}
    cmap = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n"
    cmap += f"{len(chars)} beginbfchar\n" + "".join(f"<{code[c]:04X}> <{ord(c):04X}>\n" for c in chars) + "endbfchar\nendcmap end end"
    pages = []
    for h, t in PHYS:
        words, lines, cur = t.split(), [h], ""
        for w in words:
            if len(cur) + len(w) > 70:
                lines.append(cur.strip())
                cur = ""
            cur += w + " "
        lines.append(cur.strip())
        ops = "BT /F1 12 Tf 50 780 Td " + " ".join(f"<{''.join(f'{code[c]:04X}' for c in ln)}> Tj 0 -16 Td" for ln in lines) + " ET"
        pages.append(ops)
    objs = []

    def add(body: bytes) -> int:
        objs.append(body)
        return len(objs)

    def stream(data: str) -> bytes:
        raw = zlib.compress(data.encode("latin-1"))
        return b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(raw) + raw + b"\nendstream"

    cm = add(stream(cmap))
    font = add(b"<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /ToUnicode %d 0 R >>" % cm)
    page_ids = []
    pages_id = len(objs) + 2 * len(pages) + 1
    for ops in pages:
        c = add(stream(ops))
        page_ids.append(add(b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>" % (pages_id, font, c)))
    add(b"<< /Type /Pages /Kids [" + b" ".join(b"%d 0 R" % i for i in page_ids) + b"] /Count %d >>" % len(page_ids))
    cat = add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_id)
    out = bytearray(b"%PDF-1.4\n")
    offs = []
    for i, body in enumerate(objs, 1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, cat, xref)
    path.write_bytes(bytes(out))
    return path
