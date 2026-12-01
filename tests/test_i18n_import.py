"""Трёхъязычие, загрузка учебников с ИИ-сортировкой, USB, QR в консоли и лаунчер.
Запуск: python -m unittest discover tests"""
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "server"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import fixtures  # noqa: E402
import i18n  # noqa: E402
import importer  # noqa: E402
from rag import Library  # noqa: E402

WEB = ROOT / "web"
NO_AI = [mock.patch("llm.model", return_value=None), mock.patch("online.available", return_value=[])]


def no_ai(fn):
    """Сортировка без нейросети — тест не зависит от того, запущена ли Ollama на компьютере."""
    for p in NO_AI:
        fn = p(fn)
    return fn


def wait_jobs(imp, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        jobs = imp.public()
        if jobs and all(j["status"] in ("ready", "done", "error") for j in jobs):
            return jobs
        time.sleep(0.1)
    raise AssertionError(f"импорт не закончился: {imp.public()}")


class LanguageTest(unittest.TestCase):
    def tearDown(self):
        i18n.set_lang("ru")

    def test_directive_for_kazakh_and_english_only(self):
        msgs = [{"role": "system", "content": "Отвечай по-русски."}, {"role": "user", "content": "Что такое ток?"}]
        self.assertIs(i18n.apply(msgs, "ru"), msgs, "русский — без изменений")
        kk = i18n.apply(msgs, "kk")
        self.assertIn("қазақ тілінде", kk[0]["content"])
        self.assertIn("Жауапты тек қазақ тілінде жаз", kk[-1]["content"])
        self.assertEqual(msgs[0]["content"], "Отвечай по-русски.", "исходная переписка не меняется")
        self.assertIs(i18n.apply(kk, "kk"), kk, "повторно указание не добавляется")
        en = i18n.apply([{"role": "user", "content": "Hi"}], "en")
        self.assertEqual(en[0]["role"], "system")
        self.assertIn("English", en[0]["content"])
        self.assertEqual(i18n.norm("KK-kz"), "kk")
        self.assertEqual(i18n.norm("fr"), "ru")

    def test_language_reaches_every_model_request(self):
        import llm
        i18n.set_lang("kk")
        with mock.patch("llm.model", return_value="qwen2.5:3b"):
            payload = llm._payload([{"role": "system", "content": "x"}, {"role": "user", "content": "y"}], None, 0.3, 100, False)
        self.assertIn("қазақ тілінде", payload["messages"][0]["content"])

    def test_cache_key_depends_on_language(self):
        from cache import AnswerCache
        msgs = [{"role": "user", "content": "Что такое ток?"}]
        i18n.set_lang("ru")
        ru = AnswerCache.key("m", msgs, 100)
        i18n.set_lang("en")
        self.assertNotEqual(ru, AnswerCache.key("m", msgs, 100), "ответ на английском не берётся из русского кэша")


class LocalesTest(unittest.TestCase):
    def load(self, lang):
        return json.loads((WEB / "data" / "locales" / f"{lang}.json").read_text(encoding="utf-8"))

    def test_same_keys_in_three_languages(self):
        ru, kk, en = (self.load(x) for x in ("ru", "kk", "en"))
        self.assertGreater(len(ru["keys"]), 100)
        self.assertEqual(set(ru["keys"]), set(kk["keys"]))
        self.assertEqual(set(ru["keys"]), set(en["keys"]))
        self.assertEqual(set(kk["phrases"]), set(en["phrases"]))
        for k, v in kk["keys"].items():
            self.assertEqual(set(__import__("re").findall(r"\{\w+\}", v)), set(__import__("re").findall(r"\{\w+\}", ru["keys"][k])), k)

    def test_interface_phrases_are_translated(self):
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "i18n_extract.py")], capture_output=True, text=True, encoding="utf-8",
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        self.assertEqual(r.returncode, 0, r.stderr)
        missing = int(r.stdout.split("без перевода kk:")[1].split(",")[0])
        self.assertLessEqual(missing, 5, r.stdout)

    def test_every_lab_has_three_languages_and_terms(self):
        labs = json.loads((WEB / "data" / "phet.json").read_text(encoding="utf-8"))
        tr = json.loads((WEB / "data" / "phet-i18n.json").read_text(encoding="utf-8"))
        for lab in labs:
            t = tr[lab["id"]]
            for lang in ("kk", "en"):
                for f in ("title", "goal", "task", "question"):
                    self.assertTrue(t[lang][f].strip(), f"{lab['id']} {lang} {f}")
            self.assertTrue(t["ru"]["goal"] and t["ru"]["question"], lab["id"])
            self.assertGreaterEqual(len(t["terms"]), 3, lab["id"])
            self.assertTrue(all(len(x) == 3 for x in t["terms"]))


class ImportFormatsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_builtin_pdf_reader_without_pypdf(self):
        pdf = fixtures.make_pdf(self.tmp / "b.pdf")
        pages = list(importer._builtin_pdf_pages(pdf))
        self.assertEqual(len(pages), 3)
        self.assertIn("Сила тока", pages[0], "кириллица восстанавливается по ToUnicode")
        self.assertEqual(importer.pdf_page_count(pdf), 3)

    def test_docx_without_python_docx(self):
        paras = list(importer.iter_docx_paragraphs(fixtures.make_docx(self.tmp / "b.docx")))
        self.assertEqual(paras[1], ("Heading1", "§ 1. Сила тока"))

    def test_keyword_classifier(self):
        kw = importer.keywords(WEB)
        self.assertEqual(importer.classify_keywords(fixtures.book_text(), kw)[0], "physics")
        self.assertEqual(importer.classify_keywords("Абылай хан и Казахское ханство, восстание Кенесары, XVIII век", kw)[0], "history")
        self.assertEqual(importer.classify_keywords("Фотосинтез в клетке растения, ткани и органы организма", kw)[0], "biology")
        self.assertEqual(importer.detect_grade("Физика 8 класс"), 8)
        self.assertEqual(importer.detect_grade("Тарих 7-сынып"), None)  # «7-сынып» без пробела — не угадываем
        self.assertEqual(importer.detect_grade("Тарих 7 сынып"), 7)

    def test_multipart_is_streamed_to_disk(self):
        payload = b"--XYZ is not the boundary\r\n" + os.urandom(3000) + b"\r\n--XY"
        body = (b"--BOUNDARY\r\nContent-Disposition: form-data; name=\"f\"; filename=\"\xd0\xa4\xd0\xb8\xd0\xb7\xd0\xb8\xd0\xba\xd0\xb0.txt\"\r\n"
                b"Content-Type: text/plain\r\n\r\n" + payload + b"\r\n--BOUNDARY\r\nContent-Disposition: form-data; name=\"g\"; filename=\"b.md\"\r\n\r\n# x\r\n--BOUNDARY--\r\n")
        with mock.patch.object(importer, "CHUNK", 512):  # граница попадает на стык кусков
            files = importer.save_multipart(io.BytesIO(body), len(body), b"BOUNDARY", self.tmp / "up")
        self.assertEqual([n for n, _ in files], ["Физика.txt", "b.md"])
        self.assertEqual(files[0][1].read_bytes(), payload)
        self.assertEqual(files[1][1].read_bytes(), b"# x")

    def test_safe_name(self):
        self.assertEqual(importer.safe_name("..\\..\\Windows\\evil.pdf"), "evil.pdf")
        self.assertEqual(importer.safe_name("a<b>:c.txt"), "a_b__c.txt")


class ImporterPipelineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.added = []
        self.imp = importer.Importer(self.tmp / "data", WEB, on_commit=self.added.extend, log=lambda *_: None)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    @no_ai
    def test_three_formats_sorted_by_subject_and_grade(self, *_):
        for make, name in ((fixtures.make_txt, "Физика_8_класс.txt"), (fixtures.make_docx, "Физика_8_класс.docx"), (fixtures.make_pdf, "Физика_8_класс.pdf")):
            self.imp.add(name, make(self.tmp / f"src{Path(name).suffix}"))
        jobs = wait_jobs(self.imp)
        for j in jobs:
            r = j["result"]
            self.assertEqual(j["status"], "ready", j)
            self.assertEqual((r["subject"], r["grade"], r["by"]), ("physics", 8, "keywords"), j["name"])
            self.assertEqual([t["title"] for t in r["topics"]], [h for h, _ in fixtures.PHYS], j["name"])
            self.assertTrue(r["topics"][0]["summary"])
        self.assertEqual(jobs[2]["total"], 3, "прогресс считается по страницам PDF")

    @no_ai
    def test_commit_adds_topics_to_search(self, *_):
        job = self.imp.add("учебник.txt", fixtures.make_txt(self.tmp / "u.txt"))
        wait_jobs(self.imp)
        res = self.imp.commit(job["id"], "physics", 8, "Физика 8", keep=[0, 2])
        self.assertEqual(res["added"], 2)
        docs = self.imp.docs()
        self.assertEqual([d["title"] for d in docs], ["§ 1. Сила тока", "§ 3. Сопротивление и закон Ома"])
        self.assertEqual(docs[0]["subjectId"], "physics")
        self.assertEqual(self.added, docs)
        lib = Library(WEB / "data" / "library")
        lib.add_docs(docs)
        self.assertEqual(len(lib.docs), 702)
        self.assertIn(docs[0]["id"], [f["docId"] for f in lib.search("амперметр ампер заряд за одну секунду")])
        with self.assertRaises(ValueError):
            self.imp.commit(job["id"], "physics", 8, None, None)  # уже добавлено

    def test_rejects_unknown_format_and_html_lab_goes_to_labs(self):
        (self.tmp / "x.exe").write_bytes(b"MZ")
        bad = self.imp.add("virus.exe", self.tmp / "x.exe")
        self.assertEqual(bad["status"], "error")
        sims = self.tmp / "web"
        shutil.copytree(WEB / "data", sims / "data")
        imp = importer.Importer(self.tmp / "d2", sims, log=lambda *_: None)
        lab = self.tmp / "lab.html"
        lab.write_text("<html><canvas></canvas><script>1</script><script>2</script></html>", encoding="utf-8")
        imp.add("Мой опыт.html", lab)
        j = wait_jobs(imp)[0]
        self.assertEqual(j["result"]["kind"], "lab")
        self.assertTrue((sims / "sims").glob("*.html"))

    @no_ai
    def test_usb_scan_finds_update_folder_and_checks_paths(self, *_):
        usb = self.tmp / "usb"
        (usb / "ZnanieBox_Update" / "Физика").mkdir(parents=True)
        fixtures.make_txt(usb / "ZnanieBox_Update" / "Физика" / "Физика 8 класс.txt")
        (usb / "photo.jpg").write_bytes(b"x")
        outside = fixtures.make_txt(self.tmp / "secret.txt")
        with mock.patch.dict(os.environ, {"ZNANIE_USB_ROOT": str(usb)}):
            files = [f for f in importer.scan_usb() if Path(f["path"]).is_relative_to(usb)]  # настоящие флешки компьютера не мешают
            self.assertEqual([f["name"] for f in files], ["Физика 8 класс.txt"])
            self.assertTrue(files[0]["update"])
            self.assertIsNotNone(importer.usb_allowed(files[0]["path"]))
            self.assertIsNone(importer.usb_allowed(str(outside)), "файл не со съёмного диска импортировать нельзя")
            self.assertIsNone(importer.usb_allowed(str(usb / "photo.jpg")))
            job = self.imp.add_usb(Path(files[0]["path"]))
        self.assertEqual(job["source"], "usb")
        self.assertEqual(wait_jobs(self.imp)[0]["result"]["subject"], "physics")


class ImportHttpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import server
        from teacher import Teacher
        cls.server = server
        cls.tmp = Path(tempfile.mkdtemp())
        from cache import AnswerCache
        cls.saved = (server.TEACHER, server.IMPORTER, server.CACHE)
        server.TEACHER = Teacher(cls.tmp / "state.json")
        server.CACHE = AnswerCache(cls.tmp / "cache.sqlite")
        cls.added = []
        server.IMPORTER = importer.Importer(cls.tmp / "data", WEB, on_commit=cls.added.extend, log=lambda *_: None)
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.Handler, directory=str(server.WEB)))
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        req = urllib.request.Request(cls.base + "/api/teacher/login", data=b'{"pin": "2026"}', headers={"Content-Type": "application/json"})
        cls.token = json.loads(urllib.request.urlopen(req, timeout=10).read())["token"]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.server.TEACHER, cls.server.IMPORTER, cls.server.CACHE = cls.saved
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def call(self, path, data=None, headers=None, token=True):
        h = {**({"X-Teacher-Token": self.token} if token else {}), **(headers or {})}
        req = urllib.request.Request(self.base + path, data=data, headers=h, method="POST" if data is not None else "GET")
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())

    @no_ai
    def test_upload_progress_commit_and_library(self, *_):
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.call("/api/teacher/upload", b"x", {"X-Filename": "a.txt"}, token=False)
        self.assertEqual(e.exception.code, 403, "загрузка только по PIN учителя")
        raw = fixtures.book_text().encode("utf-8")
        res = self.call("/api/teacher/upload", raw, {"X-Filename": urllib.request.quote("Физика_8_класс.txt"), "Content-Type": "application/octet-stream"})
        jid = res["jobs"][0]["id"]
        # Живой прогресс (SSE): первое событие приходит сразу.
        with urllib.request.urlopen(f"{self.base}/api/teacher/import-status?token={self.token}", timeout=10) as r:
            self.assertIn("text/event-stream", r.headers["Content-Type"])
            line = r.readline().decode()
            self.assertTrue(line.startswith("data: "))
            self.assertIn(jid, line)
        jobs = wait_jobs(self.server.IMPORTER)
        self.assertEqual(jobs[0]["result"]["subject"], "physics")
        self.assertEqual(self.call(f"/api/teacher/import/{jid}/commit", json.dumps({"subject": "physics", "grade": 8}).encode(),
                                   {"Content-Type": "application/json"})["added"], 3)
        lib = self.call("/api/library/imported", token=False)
        self.assertEqual(len(lib), 3)
        self.assertEqual(lib[0]["grade"], "8")

    def test_usb_import_refuses_paths_outside_removable_drives(self):
        res = self.call("/api/teacher/usb-import", json.dumps({"paths": [str(ROOT / "README.md"), "C:\\Windows\\win.ini"]}).encode(),
                        {"Content-Type": "application/json"})
        self.assertEqual(res["jobs"], [])
        self.assertEqual(len(res["refused"]), 2)
        self.assertIn("files", self.call("/api/teacher/usb-scan"))

    def test_lang_field_switches_answer_language(self):
        seen = {}

        def fake_ask(messages, max_tokens=None):
            seen["m"] = i18n.apply(messages)  # так же, как llm._payload и online.stream
            return "Ohm's law: I = U / R. What happens if R doubles?"
        with mock.patch("llm.ask", side_effect=fake_ask), mock.patch("llm.available", return_value=True),                 mock.patch("llm.label", return_value="test"), mock.patch("llm.model", return_value="test"):
            res = self.call("/api/chat", json.dumps({"message": "Что такое закон Ома?", "mode": "answer", "level": 2, "lang": "en"}).encode(),
                            {"Content-Type": "application/json"}, token=False)
        self.assertIn("m", seen, res)
        self.assertIn("Answer in English only.", seen["m"][-1]["content"])
        self.assertIn("LANGUAGE:", seen["m"][0]["content"])


class QrAndLauncherTest(unittest.TestCase):
    def test_python_qr_matches_javascript(self):
        from qr import qr_matrix, qr_text
        url = "http://192.168.137.1:8000/"
        node = shutil.which("node")
        if node:
            js = subprocess.run([node, "--input-type=module", "-e",
                                 f"import('{(WEB / 'js' / 'qr.js').as_uri()}').then(m=>console.log(m.qrMatrix('{url}').map(r=>r.map(c=>c?1:0).join('')).join('/')))"],
                                capture_output=True, text=True, timeout=30)
            self.assertEqual("/".join("".join("1" if c else "0" for c in r) for r in qr_matrix(url)), js.stdout.strip())
        art = qr_text(url).splitlines()
        self.assertEqual(len(art[0]), len(qr_matrix(url)) + 4, "квадратный код с полями")
        self.assertTrue(set("".join(art)) <= set("█▀▄ "))

    def test_launcher_check_mode_runs_without_installing(self):
        env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
        r = subprocess.run([sys.executable, str(ROOT / "scripts" / "launcher.py"), "--lang", "kk", "--check", "--no-browser"],
                           capture_output=True, text=True, encoding="utf-8", timeout=120, env=env, stdin=subprocess.DEVNULL)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("Python тексерілуде", r.stdout)
        self.assertIn("✓ OK", r.stdout)
        self.assertNotIn("орнатылуда", r.stdout, "в режиме проверки ничего не ставится")

    def test_one_click_launchers_exist(self):
        bat = (ROOT / "Установить_и_запустить.bat").read_bytes()
        self.assertIn(b"\r\n", bat, "bat-файл с переводами строк Windows")
        self.assertIn(b"scripts\\launcher.py", bat)
        self.assertIn("scripts/launcher.py", (ROOT / "install_and_run.sh").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()


class FixesTest(unittest.TestCase):
    """Исправления финала: класс без дублей, удаление, отзыв учителя ученику, переводы, модель для казахского."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_grade_is_normalized_and_old_duplicates_are_migrated(self):
        self.assertEqual([importer.normalize_grade(x) for x in ("8", 8, "8 класс", "8-сынып", "Grade 8", "8 класс 8 класс", "", None)],
                         [8, 8, 8, 8, 8, 8, None, None])
        self.assertEqual(importer.strip_grade("Физика 8 класс 8 класс"), "Физика")
        data = self.tmp / "data"
        data.mkdir()
        (data / "imported.json").write_text(json.dumps([{"id": "uX-0", "grade": "8 класс", "section": "Физика 8 класс", "title": "§1", "text": "т" * 300}], ensure_ascii=False), encoding="utf-8")
        imp = importer.Importer(data, WEB, log=lambda *_: None)
        d = imp.docs()[0]
        self.assertEqual((d["grade"], d["section"]), ("8", "Физика"), "миграция при запуске убрала «8 класс 8 класс»")

    def test_remove_material_and_search_index(self):
        imp = importer.Importer(self.tmp / "data", WEB, log=lambda *_: None)
        words = ["квазитрон", "мегафлюкс", "гиперзонд"]
        docs = [{"id": f"uJOB-{i}", "grade": "8", "section": "Физика", "title": f"§{i}", "text": f"Уникальный термин {w} встречается здесь. " * 5,
                 "subjectId": "physics", "subject": "Физика", "imported": True} for i, w in enumerate(words)]
        imp._save_docs(docs)
        lib = Library(WEB / "data" / "library", extra=docs)
        self.assertEqual(lib.search("мегафлюкс")[0]["docId"], "uJOB-1")
        gone = imp.remove("uJOB-1")
        lib.remove_docs(gone)
        self.assertEqual(gone, ["uJOB-1"])
        self.assertFalse(any(f["docId"] == "uJOB-1" for f in lib.search("мегафлюкс")), "удалённая тема не находится")
        gone = imp.remove("uJOB")  # весь материал
        lib.remove_docs(gone)
        self.assertEqual(sorted(gone), ["uJOB-0", "uJOB-2"])
        self.assertEqual(imp.docs(), [])
        self.assertEqual(len(lib.docs), 700)

    def test_translation_is_stored_per_language(self):
        import translate
        doc = {"id": "u1-0", "title": "Сила тока", "text": "Электрический ток — движение зарядов.", "summary": "Ток"}
        fake = lambda obj, lang: {k: f"[{lang}] {v}" for k, v in obj.items()}  # noqa: E731
        with mock.patch.object(translate, "translate_obj", side_effect=fake):
            self.assertTrue(translate.translate_doc(doc))
        self.assertEqual(doc["source_lang"], "ru")
        self.assertEqual(sorted(doc["i18n"]), ["en", "kk"])
        self.assertEqual(doc["i18n"]["kk"]["title"], "[kk] Сила тока")
        g = {"id": "g", "title": "Арал", "nodes": [{"id": "a", "label": "Уровень моря"}], "edges": []}
        with mock.patch.object(translate, "translate_obj", side_effect=fake):
            translate.translate_graph(g, ["en"])
        self.assertEqual(g["i18n"]["en"], {"title": "[en] Арал", "labels": {"a": "[en] Уровень моря"}})
        with mock.patch.object(translate, "translate_obj", return_value=None):
            self.assertFalse(translate.translate_doc({"title": "x", "text": "y"}, ["kk"]), "без нейросети — оригинал")
        self.assertEqual(translate.detect_lang("Қазақ хандығы"), "kk")
        self.assertEqual(translate.detect_lang("Ohm's law"), "en")

    def test_kazakh_prefers_multilingual_model_and_has_example(self):
        import llm
        llm._model_cache.clear()
        with mock.patch("llm._request", return_value={"models": [{"name": "qwen3:4b"}, {"name": "gemma3:4b"}]}), mock.patch.object(llm, "WANTED_MODEL", ""):
            self.assertEqual(llm.model(), "qwen3:4b")
            self.assertEqual(llm.model_for("kk"), "gemma3:4b", "для казахского — мультиязычная модель")
            self.assertEqual(llm.model_for("ru"), "qwen3:4b")
        llm._model_cache.clear()
        kk = i18n.apply([{"role": "system", "content": "Ты — Сова."}, {"role": "user", "content": "?"}], "kk")
        self.assertTrue(kk[0]["content"].startswith("[Жауап тілі: қазақ тілі]"), "язык — в начале промпта")
        self.assertIn("Мысал", kk[0]["content"], "и пример ответа Совы — в конце")


class StudentFeedbackHttpTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import server
        from teacher import Teacher
        from works import WorksStore
        cls.server = server
        cls.tmp = Path(tempfile.mkdtemp())
        cls.saved = (server.TEACHER, server.WORKS, server.IMPORTER, server.USER_GRAPHS)
        server.TEACHER = Teacher(cls.tmp / "state.json")
        server.WORKS = WorksStore(cls.tmp / "works.sqlite")
        server.IMPORTER = importer.Importer(cls.tmp / "data", WEB, log=lambda *_: None)
        server.USER_GRAPHS = cls.tmp / "graphs"
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(server.Handler, directory=str(server.WEB)))
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()
        cls.token = cls.post(cls, "/api/teacher/login", {"pin": "2026"})["token"]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.server.TEACHER, cls.server.WORKS, cls.server.IMPORTER, cls.server.USER_GRAPHS = cls.saved
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def post(self, path, body, token=None, method="POST"):
        h = {"Content-Type": "application/json", **({"X-Teacher-Token": token} if token else {})}
        req = urllib.request.Request(self.base + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())

    def test_student_sees_teacher_grade_and_comment(self):
        work = {"name": "Айгерім", "topic": "Арал", "map": {"nodes": [{"id": "a", "label": "Вода"}], "edges": []}, "notes": ""}
        mine = self.post("/api/student-works", work)
        other = self.post("/api/student-works", {**work, "name": "Другой"})
        self.assertTrue(mine["token"] and mine["token"] != other["token"])
        st = self.post("/api/student-works/status", {"tokens": [mine["token"]]})["works"]
        self.assertEqual((st[0]["reviewed"], st[0]["grade"], st[0]["comment"]), (False, "", ""), "ожидает проверки")
        self.post(f"/api/teacher/works/{mine['id']}/review", {"comment": "Хорошо, добавь причину", "grade": "5"}, self.token)
        st = self.post("/api/student-works/status", {"tokens": [mine["token"]]})["works"][0]
        self.assertEqual((st["reviewed"], st["grade"], st["comment"]), (True, "5", "Хорошо, добавь причину"))
        self.assertEqual(self.post("/api/student-works/status", {"tokens": ["чужой-ключ", str(other["id"])]})["works"], [],
                         "по номеру или чужому ключу отзыв не виден")

    def test_delete_endpoints_need_pin(self):
        g = {"id": "my-graph", "title": "Моя схема", "grade": "8 класс", "nodes": [{"id": "a", "label": "А"}, {"id": "b", "label": "Б"}],
             "edges": [{"from": "a", "to": "b", "sign": 1}]}
        with mock.patch.object(self.server.TRANSLATOR, "submit"):  # перевод в фоне в этом тесте не нужен
            self.post("/api/graphs", {"graph": g}, self.token)
        saved = json.loads((self.server.USER_GRAPHS / "my-graph.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["grade"], 8, "класс схемы сохраняется числом")
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.post("/api/teacher/graphs/my-graph", None, method="DELETE")
        self.assertEqual(e.exception.code, 403)
        self.assertTrue(self.post("/api/teacher/graphs/my-graph", None, self.token, method="DELETE")["ok"])
        self.assertFalse((self.server.USER_GRAPHS / "my-graph.json").exists())
        with self.assertRaises(urllib.error.HTTPError) as e:
            self.post("/api/teacher/graphs/aral", None, self.token, method="DELETE")
        self.assertEqual(e.exception.code, 404, "встроенную схему удалить нельзя")
        self.server.IMPORTER._save_docs([{"id": "uZ-0", "grade": "8", "section": "Физика", "title": "§1", "text": "т" * 300, "subjectId": "physics", "imported": True}])
        self.assertEqual(self.post("/api/teacher/library/uZ", None, self.token, method="DELETE")["removed"], ["uZ-0"])
        self.assertEqual(self.server.IMPORTER.docs(), [])
