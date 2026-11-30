"""QR-код без библиотек — тот же алгоритм, что web/js/qr.js (байтовый режим, уровень M, версии 1–10).

Нужен лаунчеру: крупный QR-код адреса Коробки печатается прямо в окне консоли.
"""
from __future__ import annotations

VERSIONS = [None,
            (26, 10, [(1, 16)]), (44, 16, [(1, 28)]), (70, 26, [(1, 44)]), (100, 18, [(2, 32)]), (134, 24, [(2, 43)]),
            (172, 16, [(4, 27)]), (196, 18, [(4, 31)]), (242, 22, [(2, 38), (2, 39)]), (292, 22, [(3, 36), (2, 37)]),
            (346, 26, [(4, 43), (1, 44)])]
ALIGN = [None, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]]

EXP = [0] * 512
LOG = [0] * 256
_x = 1
for _i in range(255):
    EXP[_i] = _x
    LOG[_x] = _i
    _x <<= 1
    if _x & 256:
        _x ^= 0x11D
for _i in range(255, 512):
    EXP[_i] = EXP[_i - 255]


def _mul(a: int, b: int) -> int:
    return EXP[LOG[a] + LOG[b]] if a and b else 0


def _rs_remainder(data: list[int], degree: int) -> list[int]:
    gen = [1]
    for i in range(degree):
        nxt = [0] * (len(gen) + 1)
        for j, c in enumerate(gen):
            nxt[j] ^= c
            nxt[j + 1] ^= _mul(c, EXP[i])
        gen = nxt
    rem = [0] * degree
    for b in data:
        f = b ^ rem.pop(0)
        rem.append(0)
        for i in range(degree):
            rem[i] ^= _mul(gen[i + 1], f)
    return rem


def _encode(data: bytes, version: int) -> list[int]:
    total, ec_len, groups = VERSIONS[version]
    data_len = sum(n * k for n, k in groups)
    bits: list[int] = []

    def put(v: int, n: int):
        bits.extend((v >> i) & 1 for i in range(n - 1, -1, -1))

    put(0b0100, 4)
    put(len(data), 8 if version < 10 else 16)
    for b in data:
        put(b, 8)
    put(0, min(4, data_len * 8 - len(bits)))
    while len(bits) % 8:
        bits.append(0)
    words = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = 0xEC
    while len(words) < data_len:
        words.append(pad)
        pad ^= 0xEC ^ 0x11
    blocks, pos = [], 0
    for n, k in groups:
        for _ in range(n):
            d = words[pos:pos + k]
            pos += k
            blocks.append((d, _rs_remainder(d, ec_len)))
    out = []
    for i in range(max(len(d) for d, _ in blocks)):
        out += [d[i] for d, _ in blocks if i < len(d)]
    for i in range(ec_len):
        out += [e[i] for _, e in blocks]
    assert len(out) == total
    return out


MASKS = [
    lambda x, y: (x + y) % 2 == 0, lambda x, y: y % 2 == 0, lambda x, y: x % 3 == 0, lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0, lambda x, y: (x * y) % 2 + (x * y) % 3 == 0,
    lambda x, y: ((x * y) % 2 + (x * y) % 3) % 2 == 0, lambda x, y: ((x + y) % 2 + (x * y) % 3) % 2 == 0,
]


def _build(cw: list[int], version: int, mask: int) -> list[list[bool]]:
    n = version * 4 + 17
    m = [[False] * n for _ in range(n)]
    fn = [[False] * n for _ in range(n)]

    def put(x, y, dark):
        m[y][x] = dark
        fn[y][x] = True

    for cx, cy in ((3, 3), (n - 4, 3), (3, n - 4)):
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                x, y = cx + dx, cy + dy
                if 0 <= x < n and 0 <= y < n:
                    d = max(abs(dx), abs(dy))
                    put(x, y, d not in (2, 4))
    for i in range(8, n - 8):
        put(6, i, i % 2 == 0)
        put(i, 6, i % 2 == 0)
    al = ALIGN[version]
    for ay in al:
        for ax in al:
            if (ax, ay) in ((6, 6), (6, n - 7), (n - 7, 6)):
                continue
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    put(ax + dx, ay + dy, max(abs(dx), abs(dy)) != 1)
    fdata = mask
    rem = fdata
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    fbits = ((fdata << 10) | rem) ^ 0x5412

    def fb(i):
        return (fbits >> i) & 1 == 1

    for i in range(6):
        put(8, i, fb(i))
    put(8, 7, fb(6))
    put(8, 8, fb(7))
    put(7, 8, fb(8))
    for i in range(9, 15):
        put(14 - i, 8, fb(i))
    for i in range(8):
        put(n - 1 - i, 8, fb(i))
    for i in range(8, 15):
        put(8, n - 15 + i, fb(i))
    put(8, n - 8, True)
    if version >= 7:
        r = version
        for _ in range(12):
            r = (r << 1) ^ ((r >> 11) * 0x1F25)
        vbits = (version << 12) | r
        for i in range(18):
            bit = (vbits >> i) & 1 == 1
            a, b = n - 11 + i % 3, i // 3
            put(a, b, bit)
            put(b, a, bit)
    i, total = 0, len(cw) * 8
    right = n - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(n):
            for j in range(2):
                x = right - j
                y = n - 1 - vert if ((right + 1) & 2) == 0 else vert
                if fn[y][x]:
                    continue
                dark = False
                if i < total:
                    dark = (cw[i >> 3] >> (7 - (i & 7))) & 1 == 1
                    i += 1
                m[y][x] = dark != MASKS[mask](x, y)
        right -= 2
    return m


def _penalty(m: list[list[bool]]) -> int:
    n = len(m)
    p = 0
    for get in (lambda a, b: m[a][b], lambda a, b: m[b][a]):
        for a in range(n):
            run = 1
            for b in range(1, n + 1):
                if b < n and get(a, b) == get(a, b - 1):
                    run += 1
                else:
                    if run >= 5:
                        p += run - 2
                    run = 1
            for b in range(n - 10):
                s = "".join("1" if get(a, b + k) else "0" for k in range(11))
                if s in ("10111010000", "00001011101"):
                    p += 40
    dark = 0
    for y in range(n):
        for x in range(n):
            if m[y][x]:
                dark += 1
            if x < n - 1 and y < n - 1 and m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                p += 3
    return p + abs(dark * 20 - n * n * 10) // (n * n) * 10


def qr_matrix(text: str, mask: int | None = None) -> list[list[bool]]:
    data = text.encode("utf-8")
    version = next((v for v in range(1, 11) if sum(n * k for n, k in VERSIONS[v][2]) >= len(data) + (3 if v == 10 else 2)), 0)
    if not version:
        raise ValueError("Адрес слишком длинный для QR-кода")
    cw = _encode(data, version)
    if mask is not None:
        return _build(cw, version, mask)
    return min((_build(cw, version, k) for k in range(8)), key=_penalty)


def qr_text(text: str, margin: int = 2) -> str:
    """QR-код символами «▀▄█»: две строки модулей в одной строке консоли — код квадратный и крупный.
    Светлые модули печатаются заполненными (консоль обычно тёмная), поэтому камера видит тёмный код на светлом."""
    m = qr_matrix(text)
    n = len(m)
    size = n + margin * 2

    def dark(x, y):
        x -= margin
        y -= margin
        return 0 <= x < n and 0 <= y < n and m[y][x]

    lines = []
    for y in range(0, size, 2):
        row = []
        for x in range(size):
            top, bottom = not dark(x, y), not dark(x, y + 1)
            row.append("█" if top and bottom else "▀" if top else "▄" if bottom else " ")
        lines.append("".join(row))
    return "\n".join(lines)
