"""Forward completed files or growing logs, or schedule an existing DB/Git source."""
import argparse
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import re
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(encode(state))
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Client:
    def __init__(self, args):
        url = urllib.parse.urlsplit(args.url)
        if (not url.hostname or url.username is not None or url.path.strip("/") or url.query or url.fragment or
                not (url.scheme == "https" or (url.scheme == "http" and url.hostname in ("127.0.0.1", "::1", "localhost")))):
            raise ValueError("Use a trusted HTTPS origin or loopback HTTP")
        self.args = args
        self.base = args.url.rstrip("/") + "/api/v1"
        self.project = "/projects/" + args.project
        self.source = self.project + "/sources/" + args.source
        self.csrf = ""
        self.opener = urllib.request.build_opener(
            NoRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
            urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=args.ca_file)))

    def login(self):
        password = (self.args.password_file.read_text(encoding="utf-8").rstrip("\r\n")
                    if self.args.password_file else os.environ.get("WC_COLLECT_PASSWORD"))
        if not password:
            raise ValueError("Set WC_COLLECT_PASSWORD or --password-file")
        self.csrf = self.request("/auth/csrf")["csrf"]
        self.request("/auth/login", encode(dict(username=self.args.username, password=password)))
        self.csrf = self.request("/auth/me")["csrf"]

    def request(self, route, data=None, content="application/json", key=None, retry=True):
        headers = {"X-CSRF-TOKEN": self.csrf, "Content-Type": content}
        if key:
            headers["Idempotency-Key"] = key
        req = urllib.request.Request(self.base + route, data, headers)
        try:
            with self.opener.open(req, timeout=60) as response:
                return json.loads(response.read() or b"{}")
        except urllib.error.HTTPError as error:
            if retry and error.code in (401, 403) and not route.startswith("/auth/"):
                self.login()
                return self.request(route, data, content, key, False)
            raise

    def wait(self, job):
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline:
            status = self.request(self.project + "/jobs/" + job)["status"]
            if status == "COMPLETED":
                return
            if status == "FAILED":
                raise RuntimeError(f"Job {job} failed. Check the collection history before retrying.")
            time.sleep(1)
        raise RuntimeError(f"Job {job} timed out. Restart to check its status.")


def fingerprint(stream, offset):
    start = max(0, offset - 128)
    stream.seek(start)
    return digest(stream.read(offset - start))


def event(line, name, generation, offset):
    text = line.decode("utf-8").rstrip("\r\n")
    try:
        row = json.loads(text)
    except json.JSONDecodeError:
        row = None
    if not isinstance(row, dict):
        row = {"message": text, "_unstructured": True}
    if "_wc_file" in row:
        raise ValueError(f"Reserved field _wc_file at offset {offset}")
    row["_wc_file"] = dict(name=name, generation=generation, offset=offset)
    return encode(row) + b"\n"


class Collector:
    def __init__(self, args, client, kind):
        self.args, self.client, self.kind = args, client, kind
        if kind not in {"tail": ["API"], "folder": ["LOG_FILE", "CSV"], "poll": ["POSTGRESQL", "GIT"]}[args.mode]:
            raise ValueError("Source type does not match the collection mode")
        scope = [args.url.rstrip("/"), args.project, args.source, args.username, args.mode, kind, str(args.path)]
        self.state = {"scope": scope, "files": {}}
        if args.state.exists():
            self.state = json.loads(args.state.read_bytes())
            if self.state["scope"] != scope:
                raise ValueError("Use a separate state file for each source, path, and account")

    def finish(self):
        pending = self.state["pending"]
        self.client.wait(pending["job"])
        self.state["files"].update(pending["progress"])
        del self.state["pending"]
        save(self.args.state, self.state)
        print("Completed", pending["job"], flush=True)

    def send(self, route, body, progress, content="application/json", key=None):
        # Persist intent first. A lost HTTP response must replay exactly the same batch.
        pending = self.state.get("pending")
        if pending:
            if pending["sha"] != digest(body) or pending["progress"] != progress:
                raise RuntimeError("Pending input changed. Restore the original input before retrying.")
        else:
            pending = dict(key=key or uuid.uuid4().hex, sha=digest(body), progress=progress)
            self.state["pending"] = pending
            save(self.args.state, self.state)
        job = self.client.request(self.client.source + route, body, content, pending["key"])
        pending["job"] = job["job_id"]
        save(self.args.state, self.state)
        self.finish()

    def tail(self):
        path = self.args.path
        if path.is_symlink() or not path.is_file():
            raise ValueError("Expected a regular log file")
        with path.open("rb") as stream:
            stat = os.fstat(stream.fileno())
            identity = f"{stat.st_dev}-{stat.st_ino}"
            cursor = self.state["files"].get("tail", {})
            start = cursor.get("offset", 0)
            if (cursor.get("file") != identity or start > stat.st_size or
                    cursor.get("signature") != fingerprint(stream, start)):
                start, cursor = 0, {}
            queued = self.state.get("pending", {}).get("progress", {}).get("tail")
            generation = (queued or cursor).get("generation") or uuid.uuid4().hex
            if queued and (queued["file"] != identity or queued["offset"] > stat.st_size or start >= queued["offset"]):
                raise RuntimeError("Pending log rotated or truncated. Restore the original file.")
            while start < stat.st_size:
                stop = queued["offset"] if queued else stat.st_size
                stream.seek(start)
                body, end, count = bytearray(), start, 0
                while end < stop and count < 500:
                    line = stream.readline(min(131073, stop - end))
                    if len(line) > 131072:
                        raise ValueError(f"Line exceeds 128 KiB at offset {end}")
                    if not line.endswith(b"\n"):
                        break
                    if line.strip():
                        row = event(line, path.name, generation, end)
                        if len(body) + len(row) > 4_000_000:
                            break
                        body.extend(row)
                        count += 1
                    end += len(line)
                if queued and queued["offset"] != end:
                    raise RuntimeError("Cannot reproduce the pending log batch")
                if end == start:
                    break
                progress = dict(tail=dict(file=identity, generation=generation, offset=end,
                                          signature=fingerprint(stream, end)))
                if body:
                    self.send("/push", bytes(body), progress, "application/x-ndjson")
                elif queued:
                    raise RuntimeError("Pending log contents changed")
                else:
                    self.state["files"].update(progress)
                    save(self.args.state, self.state)
                queued, start = None, end

    def folder(self):
        suffixes = {".csv"} if self.kind == "CSV" else {".jsonl", ".ndjson", ".log", ".txt"}
        queued = self.state.get("pending", {}).get("progress", {})
        paths = sorted(self.args.path.iterdir(), key=lambda f: (f.name not in queued, f.name))
        if queued and not set(queued).issubset({p.name for p in paths}):
            raise RuntimeError("Pending file missing. Restore it before retrying.")
        for path in paths:
            if path.is_symlink() or not path.is_file() or path.suffix.lower() not in suffixes:
                if path.name in queued:
                    raise RuntimeError("Pending file unavailable")
                continue
            stat = path.stat()
            if not stat.st_size or time.time() - stat.st_mtime < self.args.settle:
                if path.name in queued:
                    return
                continue
            limit = 32 * 1024 * 1024
            with path.open("rb") as stream:
                data = stream.read(limit + 1)
            if len(data) > limit:
                raise ValueError("Split files larger than 32 MiB before collection")
            if stat.st_mtime_ns != path.stat().st_mtime_ns or len(data) != stat.st_size:
                return
            sha = digest(data)
            if self.state["files"].get(path.name) == sha and not queued:
                continue
            key = digest(encode([self.args.project, self.args.source, path.name, sha]))
            boundary = "wc-" + key
            prefix = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="input"\r\n'
                      'Content-Type: application/octet-stream\r\n\r\n').encode()
            self.send("/uploads", prefix + data + f"\r\n--{boundary}--\r\n".encode(),
                      {path.name: sha}, "multipart/form-data; boundary=" + boundary, key)
            queued = {}

    def run_once(self):
        if self.state.get("pending", {}).get("job"):
            self.finish()
            if self.args.mode == "poll":
                return
        if self.args.mode == "tail":
            self.tail()
        elif self.args.mode == "folder":
            self.folder()
        else:
            mode = "INCREMENTAL" if self.kind == "POSTGRESQL" else "SNAPSHOT"
            self.send("/collections", encode({"mode": mode}), {})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("url", "username", "project", "source"):
        parser.add_argument("--" + field, required=True)
    parser.add_argument("--password-file", type=Path)
    parser.add_argument("--ca-file")
    parser.add_argument("--mode", choices=["tail", "folder", "poll"], required=True)
    parser.add_argument("--path", type=Path)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--interval", type=int, default=5)
    parser.add_argument("--settle", type=int, default=5)
    args = parser.parse_args()
    if args.interval < 1 or args.settle < 0 or bool(args.path) != (args.mode != "poll"):
        parser.error("Use --path only for tail and folder. Check interval and settle time.")
    for value in (args.project, args.source):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value):
            parser.error("Invalid project or source ID")
    if args.path:
        args.path = args.path.absolute()
        if (args.state.resolve() == args.path.resolve() or
                (args.mode == "folder" and args.state.resolve().parent == args.path.resolve())):
            parser.error("Keep the state file outside the input")
    client = Client(args)
    client.login()
    try:
        collector = Collector(args, client, client.request(client.source)["type"])
        while True:
            collector.run_once()
            if args.once:
                break
            time.sleep(args.interval)
    finally:
        try:
            client.request("/auth/logout", b"{}", retry=False)
        except (OSError, ValueError):
            pass


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, RuntimeError, ValueError, KeyError) as error:
        sys.exit(f"Collection stopped. {error}")
