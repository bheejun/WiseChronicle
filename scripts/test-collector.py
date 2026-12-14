"""Offline restart and integrity tests for the on-premise collector."""
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location("collector", Path(__file__).resolve().parents[1] / "deploy/linux/wc-collect.py")
wc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wc)


class Receiver:
    source = "/sources/test"

    def __init__(self):
        self.requests = []
        self.lost = self.timeout = False

    def request(self, route, body, content, key):
        self.requests.append((key, body))
        if self.lost:
            self.lost = False
            raise TimeoutError()
        return {"job_id": key}

    def wait(self, job):
        if self.timeout:
            self.timeout = False
            raise TimeoutError()


class TestCollection(unittest.TestCase):
    def setUp(self):
        root = TemporaryDirectory()
        self.addCleanup(root.cleanup)
        folder = Path(root.name)
        self.args = SimpleNamespace(state=folder/"state", path=folder/"app.log", project="project",
                                    username="operator", mode="tail", source="one", settle=0, url="https://localhost")
        self.client = Receiver()
        self.file = self.args.path

    def run_agent(self, kind="API"):
        wc.Collector(self.args, self.client, kind).run_once()

    def test_lost_response_then_growth(self):
        self.file.write_bytes(b'{"order_id":42}\nend')
        self.client.lost = True
        with self.assertRaises(TimeoutError):
            self.run_agent()
        self.assertEqual(json.loads(self.args.state.read_bytes())["files"], {})
        with self.file.open("ab") as f:
            f.write(b" of line\n")
        self.run_agent()
        self.run_agent()
        first, replay, new = self.client.requests
        self.assertEqual(first, replay)
        self.assertEqual(json.loads(first[1])["order_id"], 42)
        self.assertNotEqual(first[0], new[0])
        self.assertEqual(json.loads(new[1])["message"], "end of line")

    def test_accepted_job_resumes_without_resend(self):
        self.file.write_bytes(b"before\n")
        self.client.timeout = True
        with self.assertRaises(TimeoutError):
            self.run_agent()
        self.assertIn("job", json.loads(self.args.state.read_bytes())["pending"])
        self.run_agent()
        self.assertEqual(len(self.client.requests), 1)

    def test_changed_pending_file_stops(self):
        self.file.write_bytes(b"first\n")
        self.client.lost = True
        with self.assertRaises(TimeoutError):
            self.run_agent()
        self.file.write_bytes(b"other\n")
        with self.assertRaises(RuntimeError):
            self.run_agent()
        self.assertEqual(len(self.client.requests), 1)

    def test_truncation_and_replacement(self):
        self.file.write_bytes(b"before\n")
        self.run_agent()
        self.file.write_bytes(b"after truncate\n")
        self.run_agent()
        self.file.rename(self.file.with_suffix(".old"))
        self.file.write_bytes(b"rotated\n")
        self.run_agent()
        rows = [json.loads(body) for _, body in self.client.requests]
        self.assertEqual([r["message"] for r in rows], ["before", "after truncate", "rotated"])
        self.assertEqual(len({r["_wc_file"]["generation"] for r in rows}), 3)

    def test_limit_and_partial(self):
        self.file.write_bytes(b"entry\n" * 501 + b"unfinished")
        self.run_agent()
        self.run_agent()
        self.assertEqual([len(body.splitlines()) for _, body in self.client.requests], [500, 1])
        self.args.source = "two"
        with self.assertRaises(ValueError):
            self.run_agent()

    def test_folder_extensions_and_replay(self):
        folder = self.file.parent / "inbox"
        folder.mkdir()
        self.args.path, self.args.mode = folder, "folder"
        (folder / "one.log").write_text("skip")
        data = folder / "two.csv"
        data.write_bytes(b"name\nfirst\n")
        self.client.lost = True
        with self.assertRaises(TimeoutError):
            self.run_agent("CSV")
        self.run_agent("CSV")
        self.run_agent("CSV")
        data.write_bytes(b"name\nsecond\n")
        self.run_agent("CSV")
        first, replay, new = self.client.requests
        self.assertEqual(first, replay)
        self.assertNotEqual(first, new)

    def test_invalid_origin(self):
        for self.args.url in ("http://example.test", "https://user:pass@example.test", "https://example.test/path"):
            with self.assertRaises(ValueError):
                wc.Client(self.args)


if __name__ == "__main__":
    unittest.main()
