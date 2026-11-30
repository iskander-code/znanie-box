"""Установка и запуск «Знания в коробке» в один клик (Windows, Linux, macOS, Raspberry Pi).

Запускается из «Установить_и_запустить.bat» или install_and_run.sh. Учителю не нужно знать
про Python, pip, порты и Ollama: лаунчер сам проверяет всё по шагам, ставит недостающее
(из папки wheels/ без интернета или из интернета при первом запуске), запускает сервер,
печатает крупный QR-код для телефонов и открывает браузер.

    python scripts/launcher.py [--lang kk|ru|en] [--port 8000] [--no-browser] [--yes] [--check]
"""
from __future__ import annotations

import argparse
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))

MODEL = "qwen2.5:3b"
OPTIONAL = [("pypdf", "pypdf", "PDF")]  # (модуль, пакет, зачем) — без них всё тоже работает

T = {
    "title": {"kk": "ҚОРАПТАҒЫ БІЛІМ — орнату және іске қосу", "ru": "ЗНАНИЕ В КОРОБКЕ — установка и запуск", "en": "KNOWLEDGE IN A BOX — install and start"},
    "lang": {"kk": "Тілді таңдаңыз", "ru": "Выберите язык", "en": "Choose a language"},
    "step": {"kk": "Қадам", "ru": "Шаг", "en": "Step"},
    "python": {"kk": "Python тексерілуде", "ru": "Проверяю Python", "en": "Checking Python"},
    "python_old": {"kk": "Python 3.10 немесе жаңасы керек. python.org сайтынан орнатыңыз.", "ru": "Нужен Python 3.10 или новее. Установите его с python.org.", "en": "Python 3.10 or newer is required. Install it from python.org."},
    "libs": {"kk": "Қосымша кітапханалар", "ru": "Дополнительные библиотеки", "en": "Optional libraries"},
    "lib_ok": {"kk": "бар", "ru": "есть", "en": "installed"},
    "lib_wheel": {"kk": "wheels/ қалтасынан орнатылуда (интернетсіз)", "ru": "ставлю из папки wheels/ (без интернета)", "en": "installing from wheels/ (offline)"},
    "lib_net": {"kk": "интернеттен орнатылуда", "ru": "скачиваю из интернета", "en": "downloading from the internet"},
    "lib_skip": {"kk": "жоқ — кіріктірілген оқырман қолданылады, бәрі жұмыс істейді", "ru": "нет — используется встроенный читатель, всё работает", "en": "missing — the built-in reader is used, everything works"},
    "ollama": {"kk": "Нейрожелі (Ollama) тексерілуде", "ru": "Проверяю нейросеть (Ollama)", "en": "Checking the neural network (Ollama)"},
    "ollama_none": {"kk": "Ollama жоқ — Үкі кітапхана бойынша кеңестермен жауап береді. Нейрожелі үшін: ollama.com", "ru": "Ollama не найдена — Сова будет отвечать подсказками по библиотеке. Для нейросети: ollama.com", "en": "Ollama not found — the Owl will answer with library hints. For the neural network: ollama.com"},
    "ollama_start": {"kk": "Ollama іске қосылуда…", "ru": "Запускаю Ollama…", "en": "Starting Ollama…"},
    "model_ok": {"kk": "модель дайын", "ru": "модель готова", "en": "model ready"},
    "model_ask": {"kk": "Жеңіл модель {m} (~2 ГБ) жүктелсін бе? Интернет керек. [и/Ж]", "ru": "Скачать лёгкую модель {m} (~2 ГБ)? Нужен интернет. [д/Н]", "en": "Download the light model {m} (~2 GB)? Internet required. [y/N]"},
    "model_pull": {"kk": "Модель жүктелуде — терезені жаппаңыз…", "ru": "Скачиваю модель — не закрывайте окно…", "en": "Downloading the model — keep this window open…"},
    "model_skip": {"kk": "Кейінірек. Қорап нейрожеліcіз бірден іске қосылады.", "ru": "Позже. Коробка запускается сразу, без нейросети.", "en": "Later. The Box starts right away without the neural network."},
    "net": {"kk": "Желі мекенжайы анықталуда", "ru": "Определяю адрес в сети", "en": "Detecting the network address"},
    "net_none": {"kk": "Желі табылмады. «Мобильді хот-спотты» қосып, қайта іске қосыңыз — әзірге тек осы компьютерде.", "ru": "Сеть не найдена. Включите «Мобильный хот-спот» и перезапустите — пока только на этом компьютере.", "en": "No network found. Turn on \"Mobile hotspot\" and restart — for now only on this computer."},
    "start": {"kk": "Сервер іске қосылуда", "ru": "Запускаю сервер", "en": "Starting the server"},
    "busy": {"kk": "{p} порты бос емес, {q} портын қолданамын", "ru": "Порт {p} занят, беру {q}", "en": "Port {p} is busy, using {q}"},
    "ready": {"kk": "ДАЙЫН! Оқушылар камераны QR-кодқа бағыттасын:", "ru": "ГОТОВО! Ученики наводят камеру на QR-код:", "en": "READY! Students point their camera at the QR code:"},
    "this_pc": {"kk": "Осы компьютерде", "ru": "На этом компьютере", "en": "On this computer"},
    "phones": {"kk": "Телефондар мен планшеттерде", "ru": "С телефонов и планшетов", "en": "From phones and tablets"},
    "pin": {"kk": "Мұғалімнің PIN-коды: 2026 (кабинетте ауыстырыңыз)", "ru": "PIN учителя: 2026 (смените в кабинете)", "en": "Teacher PIN: 2026 (change it in the teacher's room)"},
    "stop": {"kk": "Тоқтату үшін осы терезені жабыңыз немесе Ctrl+C басыңыз.", "ru": "Чтобы остановить — закройте это окно или нажмите Ctrl+C.", "en": "To stop, close this window or press Ctrl+C."},
    "firewall": {"kk": "Windows Python-ға желіге рұқсат сұраса — «Рұқсат ету» басыңыз.", "ru": "Если Windows спросит про доступ Python к сети — нажмите «Разрешить».", "en": "If Windows asks about Python network access, click \"Allow\"."},
}
LANG = "ru"


def tr(key: str, **kw) -> str:
    return T[key][LANG].format(**kw)


def out(s: str = ""):
    try:
        print(s, flush=True)
    except UnicodeEncodeError:  # старая консоль без UTF-8
        print(s.encode("ascii", "replace").decode(), flush=True)


def ask(prompt: str, timeout: float = 10, default: str = "") -> str:
    """Ответ с ограничением по времени: если учитель отошёл — берётся вариант по умолчанию."""
    out(prompt)
    if not sys.stdin or not sys.stdin.isatty():
        return default
    if os.name == "nt":
        import msvcrt
        end = time.time() + timeout
        buf = ""
        while time.time() < end:
            if msvcrt.kbhit():
                ch = msvcrt.getwch()
                if ch in "\r\n":
                    return buf.strip() or default
                buf += ch
            time.sleep(0.05)
        return default
    import select
    r, _, _ = select.select([sys.stdin], [], [], timeout)
    return sys.stdin.readline().strip() or default if r else default


def banner():
    line = "═" * 58
    out(f"\n╔{line}╗")
    out(f"║  {tr('title'):<56}║")
    out(f"╚{line}╝\n")


def step(n: int, total: int, key: str):
    out(f"[{tr('step')} {n}/{total}] {tr(key)}…")


def ensure_libs(yes: bool, dry: bool = False):
    for mod, pkg, why in OPTIONAL:
        try:
            __import__(mod)
            out(f"   ✓ {pkg} ({why}): {tr('lib_ok')}")
            continue
        except ImportError:
            pass
        if dry:  # --check: только смотрим, ничего не ставим
            out(f"   • {pkg}: {tr('lib_skip')}")
            continue
        wheels = ROOT / "wheels"
        cmd = None
        if wheels.is_dir() and any(wheels.glob(f"{pkg}-*.whl")):
            out(f"   … {pkg}: {tr('lib_wheel')}")
            cmd = [sys.executable, "-m", "pip", "install", "--user", "--no-index", "--find-links", str(wheels), pkg]
        elif online():
            out(f"   … {pkg}: {tr('lib_net')}")
            cmd = [sys.executable, "-m", "pip", "install", "--user", "--disable-pip-version-check", "-q", pkg]
        ok = False
        if cmd:
            try:
                ok = subprocess.run(cmd, timeout=180, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
            except (OSError, subprocess.TimeoutExpired):
                ok = False
        out(f"   {'✓' if ok else '•'} {pkg}: {tr('lib_ok') if ok else tr('lib_skip')}")


def online(host: str = "pypi.org") -> bool:
    try:
        socket.create_connection((host, 443), timeout=2).close()
        return True
    except OSError:
        return False


def ollama_tags() -> list[str] | None:
    try:
        with urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=1.5) as r:
            import json
            return [m["name"] for m in json.loads(r.read()).get("models", [])]
    except Exception:  # noqa: BLE001
        return None


def ensure_ollama(yes: bool, dry: bool = False):
    exe = shutil.which("ollama")
    tags = ollama_tags()
    if tags is None and exe and not dry:
        out(f"   … {tr('ollama_start')}")
        flags = {"creationflags": 0x08000000} if os.name == "nt" else {"start_new_session": True}  # без окна
        try:
            subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **flags)
        except OSError:
            pass
        for _ in range(20):
            time.sleep(0.5)
            tags = ollama_tags()
            if tags is not None:
                break
    if tags is None:
        out(f"   • {tr('ollama_none')}")
        return
    import llm
    have = [m for m in llm.PREFERRED if m in tags]
    if have:
        out(f"   ✓ {have[0]}: {tr('model_ok')}")
        return
    if dry:
        out(f"   • {tr('model_skip')}")
        return
    ans = "y" if yes else ask("   ? " + tr("model_ask", m=MODEL), timeout=12, default="n")
    if ans.lower()[:1] in ("y", "д", "и", "ж"):
        out(f"   … {tr('model_pull')}")
        subprocess.run([exe or "ollama", "pull", MODEL])
    else:
        out(f"   • {tr('model_skip')}")


def free_port(port: int) -> int:
    for p in range(port, port + 20):
        with socket.socket() as s:
            try:
                s.bind(("0.0.0.0", p))
                return p
            except OSError:
                continue
    return port


def main() -> int:
    global LANG
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--lang", choices=["kk", "ru", "en"])
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--yes", action="store_true", help="на все вопросы отвечать «да»")
    ap.add_argument("--check", action="store_true", help="только проверки, без запуска сервера")
    args = ap.parse_args()
    if os.name == "nt":
        os.system("")  # включает цвета и UTF-8-символы в консоли Windows
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    if args.lang:
        LANG = args.lang
    else:
        out("\n  1) Қазақша    2) Русский    3) English")
        LANG = {"1": "kk", "2": "ru", "3": "en"}.get(ask("  → " + " / ".join(T["lang"].values()) + " [2]: ", timeout=6, default="2")[:1], "ru")
    banner()
    total = 5
    step(1, total, "python")
    if sys.version_info < (3, 10):
        out("   ✗ " + tr("python_old"))
        return 1
    out(f"   ✓ Python {sys.version.split()[0]}")
    step(2, total, "libs")
    ensure_libs(args.yes, dry=args.check)
    step(3, total, "ollama")
    ensure_ollama(args.yes, dry=args.check)
    step(4, total, "net")
    import server as srv
    from qr import qr_text
    addrs = [a for a in srv.lan_addresses() if not a.startswith("127.")]
    if not addrs:
        out("   • " + tr("net_none"))
    for a in addrs:
        out(f"   ✓ http://{a}:{args.port}/")
    if args.check:
        out("\n✓ OK")
        return 0
    step(5, total, "start")
    port = free_port(args.port)
    if port != args.port:
        out("   • " + tr("busy", p=args.port, q=port))
    url_local = f"http://localhost:{port}"
    url_lan = f"http://{addrs[0]}:{port}/" if addrs else None
    out("")
    if url_lan:
        out(tr("ready"))
        out(qr_text(url_lan))
        out(f"   {tr('phones')}: {url_lan}")
    out(f"   {tr('this_pc')}: {url_local}")
    out("   " + tr("pin"))
    out("   " + tr("firewall"))
    out("   " + tr("stop") + "\n")
    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(f"{url_local}/#/connect" if url_lan else url_local)).start()
    sys.argv = [sys.argv[0], "--box", "--port", str(port)]
    try:
        srv.main()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
