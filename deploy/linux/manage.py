#!/usr/bin/env python3
"""Single-host Linux lifecycle tool. Standard library only; never deletes customer volumes."""
import argparse
import base64
import contextlib
import datetime as dt
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import uuid

ROOT = Path(__file__).resolve().parent
VERSION = (ROOT / "VERSION").read_text().strip()
VOLUMES = ("postgres-data", "kafka-data", "raw-data")
SERVICES = ("postgres", "kafka", "control", "ingestion", "history", "mapping", "web")
SECRET_NAMES = ("postgres-password", "wc_control-password", "wc_ingestion-password",
                "wc_history-password", "wc_mapping-password", "service-key", "admin-password", "source-db-password", "source-db-ca")
LABEL = "io.wisechronicle.installation"


def fail(message):
    raise ValueError(message)


def run(args, *, env=None, stdin=None, stdout=None, check=True):
    result = subprocess.run([str(x) for x in args], env=env, stdin=stdin,
                            stdout=stdout or subprocess.PIPE, stderr=subprocess.PIPE)
    if check and result.returncode:
        # Never print command arguments: future commands may reference sensitive paths.
        detail = result.stderr.decode(errors="replace")[-3000:]
        raise RuntimeError(f"{Path(str(args[0])).name} failed ({result.returncode}): {detail}")
    return result


def text(args, **kwargs):
    return run(args, **kwargs).stdout.decode().strip()


def write_private(path, data, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".new")
    with open(temporary, "w", encoding="utf-8", newline="\n") as handle:
        os.chmod(temporary, mode)
        handle.write(data)
    temporary.replace(path)


def sha256(path):
    with open(path, "rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def valid_project(value):
    if not re.fullmatch(r"[a-z][a-z0-9-]{2,40}", value):
        fail("Project must be 3-41 lowercase letters, digits or hyphens, starting with a letter.")
    return value


def valid_host(value):
    try:
        ipaddress.ip_address(value)
        return value
    except ValueError:
        if len(value) > 253 or not all(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", x) for x in value.split(".")):
            fail("Supply a DNS hostname or IP address, without a scheme, path or port.")
        return value


def validate_config(config):
    required = set(defaults("wisechronicle", "localhost", "127.0.0.1", 8443, "admin", Path("/tmp/wc")))
    if set(config) != required or not all(isinstance(v, str) and "\n" not in v and "\r" not in v and "\0" not in v for v in config.values()):
        fail("settings.json contains missing, unknown or invalid settings.")
    valid_project(config["WC_PROJECT_NAME"])
    valid_host(config["WC_HOST"])
    if ipaddress.ip_address(config["WC_BIND_IP"]).version != 4:
        fail("The initial package supports an IPv4 listen address.")
    if not config["WC_HTTPS_PORT"].isdigit() or not 1 <= int(config["WC_HTTPS_PORT"]) <= 65535:
        fail("HTTPS port must be 1-65535.")
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,63}", config["WC_ADMIN_USER"]):
        fail("Invalid administrator username.")
    uuid.UUID(config["WC_INSTALLATION_ID"])
    if not re.fullmatch(r"[A-Za-z0-9_-]{22}", config["WC_KAFKA_CLUSTER_ID"]):
        fail("Invalid Kafka cluster ID.")
    if not set(config["WC_COLLECTOR_TYPES"].split(",")) <= {"LOG_FILE", "CSV", "GIT", "POSTGRESQL", "API"}:
        fail("Unsupported collector type.")
    if not config["WC_SOURCE_DB_URL"].startswith("jdbc:postgresql://") or re.search(r"(?i)(password=|user=|@)", config["WC_SOURCE_DB_URL"]):
        fail("Use a PostgreSQL JDBC URL without embedded credentials; put the password in its secret file.")
    for name in SERVICES:
        value = config["WC_IMAGE_" + name.upper()]
        if not re.fullmatch(r"[a-zA-Z0-9._/:@-]+", value) or value.endswith(":latest"):
            fail("Use explicit image versions or digests; latest is not allowed.")
    return config


def defaults(project, host, bind, port, admin, state):
    result = {"WC_PROJECT_NAME": valid_project(project), "WC_HOST": valid_host(host), "WC_BIND_IP": bind,
              "WC_HTTPS_PORT": str(port), "WC_ADMIN_USER": admin, "WC_INSTALLATION_ID": str(uuid.uuid4()),
              "WC_KAFKA_CLUSTER_ID": base64.urlsafe_b64encode(uuid.uuid4().bytes).decode().rstrip("="),
              "WC_COLLECTOR_TYPES": "LOG_FILE,CSV,API", "WC_SOURCE_DB_URL": "jdbc:postgresql://disabled.invalid:5432/disabled",
              "WC_SOURCE_DB_USER": "disabled", "WC_GIT_PATH": str(state / "git")}
    for name in SERVICES:
        result["WC_IMAGE_" + name.upper()] = f"wisechronicle/{name}:{VERSION}"
    result["WC_IMAGE_POSTGRES"] = "postgres:18.6-bookworm"
    result["WC_IMAGE_KAFKA"] = "apache/kafka:4.2.2"
    return result


def check_certificate(cert, key, host):
    run(["openssl", "x509", "-in", cert, "-noout", "-checkend", "0"])
    try:
        ipaddress.ip_address(host)
        option = "-checkip"
    except ValueError:
        option = "-checkhost"
    run(["openssl", "x509", "-in", cert, "-noout", option, host])
    public_cert = text(["openssl", "x509", "-in", cert, "-pubkey", "-noout"])
    public_key = text(["openssl", "pkey", "-in", key, "-pubout", "-passin", "pass:"])
    if public_cert != public_key:
        fail("TLS certificate and private key do not match.")


class Installation:
    def __init__(self, state):
        self.state = Path(state).resolve()
        self.config = None

    def load(self):
        self.config = validate_config(json.loads((self.state / "settings.json").read_text(encoding="utf-8")))
        return self.config

    def save(self):
        validate_config(self.config)
        write_private(self.state / "settings.json", json.dumps(self.config, indent=2) + "\n")

    def env(self):
        config = self.config or self.load()
        env = {k: v for k, v in os.environ.items() if not k.startswith(("WC_", "COMPOSE_"))}
        env.update(config)
        env["WC_STATE_DIR"] = str(self.state)
        env["WC_SOURCE_ROOT"] = str(ROOT / "source" if (ROOT / "source").exists() else ROOT.parent.parent)
        return env

    def dc(self, *args, build=False, **kwargs):
        files = ["-f", ROOT / "compose.yaml"]
        if build:
            files += ["-f", ROOT / "compose.build.yaml"]
        # An explicit empty env file prevents a caller's .env from changing the deployment.
        empty = self.state / "empty.env"
        if not empty.exists():
            write_private(empty, "")
        return run(["docker", "compose", "--project-directory", ROOT, "--env-file", empty,
                    "-p", (self.config or self.load())["WC_PROJECT_NAME"], *files, *args], env=self.env(), **kwargs)

    def initialize(self, args):
        if any(p.name != ".operation.lock" for p in self.state.iterdir()):
            fail("State directory must be empty. Initialization never overwrites existing credentials or data.")
        self.config = defaults(args.project, args.host, args.bind_ip, args.port, args.admin, self.state)
        validate_config(self.config)
        if args.dev_cert:
            if not ipaddress.ip_address(args.bind_ip).is_loopback or args.host not in ("localhost", "127.0.0.1"):
                fail("A development certificate is only allowed on loopback with localhost/127.0.0.1.")
        elif not args.cert or not args.key:
            fail("Supply --cert and --key for customer HTTPS, or --dev-cert for loopback testing.")
        else:
            check_certificate(args.cert, args.key, args.host)
        os.chmod(self.state, 0o700)
        for name in ("secrets", "tls", "git"):
            (self.state / name).mkdir(mode=0o700 if name == "secrets" else 0o755)
        for name in SECRET_NAMES:
            value = "" if name in ("source-db-password", "source-db-ca") else secrets.token_hex(24)
            # Compose bind-mounts these files to non-root containers. The host parent is 0700.
            write_private(self.state / "secrets" / name, value, 0o644)
        if args.dev_cert:
            run(["openssl", "req", "-x509", "-newkey", "rsa:3072", "-nodes", "-days", "30",
                 "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
                 "-keyout", self.state / "tls/server.key", "-out", self.state / "tls/server.crt"])
        else:
            shutil.copyfile(args.cert, self.state / "tls/server.crt")
            shutil.copyfile(args.key, self.state / "tls/server.key")
        os.chmod(self.state / "tls/server.key", 0o600)
        self.save()
        print(f"Initialized {args.project}. Initial administrator: {args.admin}.")
        print(f"Read the initial password locally: {self.state / 'secrets/admin-password'}")
        print("No containers have started. Run check, build (or load-images), then up.")

    def assert_owned(self):
        config = self.config or self.load()
        for suffix in VOLUMES:
            name = config["WC_PROJECT_NAME"] + "_" + suffix
            result = run(["docker", "volume", "inspect", name], check=False)
            if result.returncode:
                continue
            info = json.loads(result.stdout)[0]
            if (info.get("Labels") or {}).get(LABEL) != config["WC_INSTALLATION_ID"]:
                fail(f"Refusing to use volume {name}: it belongs to another installation.")
        containers = text(["docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + config["WC_PROJECT_NAME"]]).split()
        if containers:
            for info in json.loads(text(["docker", "inspect", *containers])):
                if (info["Config"].get("Labels") or {}).get(LABEL) != config["WC_INSTALLATION_ID"]:
                    fail("A container in this project belongs to another installation.")

    def preflight(self, allow_small=False):
        self.load()
        if platform.system() != "Linux" or platform.machine() not in ("x86_64", "amd64"):
            fail("This package targets Linux x86_64. Windows is for development only.")
        for executable in ("docker", "openssl"):
            if not shutil.which(executable):
                fail(f"Install {executable} first using the documented OS prerequisites.")
        engine = json.loads(text(["docker", "info", "--format", "{{json .}}"] ))
        if engine.get("OSType") != "linux":
            fail("Docker must run Linux containers.")
        if int(engine["ServerVersion"].split(".")[0]) < 28:
            fail("Docker Engine 28 or newer is required.")
        version = text(["docker", "compose", "version", "--short"]).lstrip("v")
        numbers = tuple(int(x) for x in re.findall(r"\d+", version)[:2])
        if numbers < (2, 30):
            fail("Docker Compose plugin 2.30 or newer is required.")
        cpus, memory = int(engine["NCPU"]), int(engine["MemTotal"])
        paths = {str(self.state), engine["DockerRootDir"]}
        disks = {p: round(shutil.disk_usage(p).free / 2**30, 1) for p in paths}
        capacity = {p: round(shutil.disk_usage(p).total / 2**30, 1) for p in paths}
        small = cpus < 4 or memory < 7.5 * 2**30 or min(capacity.values()) < 100 or min(disks.values()) < 20
        if small and not allow_small:
            fail(f"PoC floor: 4 CPUs, 8 GiB RAM, 100 GiB disk with 20 GiB free headroom. Found {cpus} CPUs, {memory / 2**30:.1f} GiB, total={capacity}, free={disks}. --allow-small-host is for test hosts only.")
        for name in SECRET_NAMES:
            path = self.state / "secrets" / name
            if not path.is_file() or (not name.startswith("source-db-") and path.stat().st_size < 32):
                fail(f"Missing or invalid secret file: {name}")
        if not Path(self.config["WC_GIT_PATH"]).is_dir():
            fail("Configured Git directory does not exist.")
        check_certificate(self.state / "tls/server.crt", self.state / "tls/server.key", self.config["WC_HOST"])
        self.dc("config", "--quiet")
        self.assert_owned()
        print(json.dumps({"cpus": cpus, "memoryGiB": round(memory / 2**30, 1), "totalGiB": capacity, "freeGiB": disks,
                          "docker": engine["ServerVersion"], "compose": version, "smallTestHost": small}, indent=2))

    def images(self):
        config = self.config or self.load()
        result = {}
        for name in SERVICES:
            reference = config["WC_IMAGE_" + name.upper()]
            info = json.loads(text(["docker", "image", "inspect", reference]))[0]
            if info["Os"] != "linux" or info["Architecture"] != "amd64":
                fail(f"Wrong platform for image {reference}")
            result[reference] = info["Id"]
        return result

    def up(self, allow_small=False):
        self.preflight(allow_small)
        self.images()
        self.dc("up", "-d", "--force-recreate", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "300")
        print(f"Ready: https://{self.config['WC_HOST']}:{self.config['WC_HTTPS_PORT']}/")

    def build(self):
        self.load()
        # Source-build is an explicit network action, separate from normal runtime startup.
        for service in ("POSTGRES", "KAFKA"):
            run(["docker", "pull", "--platform", "linux/amd64", self.config["WC_IMAGE_" + service]], stdout=sys.stdout.buffer)
        self.dc("build", "--pull", build=True, stdout=sys.stdout.buffer)
        self.images()
        print("Images built. Use export-images for offline transfer or up to start locally.")

    def export_images(self, destination):
        target = Path(destination).resolve()
        if target.exists() or target.with_suffix(target.suffix + ".json").exists():
            fail("Image archive destination already exists.")
        target.parent.mkdir(parents=True, exist_ok=True)
        images = self.images()
        run(["docker", "save", "--output", target, *images])
        write_private(target.with_suffix(target.suffix + ".json"), json.dumps({"packageVersion": VERSION, "sha256": sha256(target), "images": images}, indent=2))
        print(f"Exported {target} and its .json manifest. Transfer both files through the approved channel.")

    def load_images(self, archive):
        path = Path(archive).resolve()
        manifest = json.loads(path.with_suffix(path.suffix + ".json").read_text())
        if manifest["packageVersion"] != VERSION or manifest["sha256"] != sha256(path):
            fail("Image archive version or checksum mismatch.")
        run(["docker", "load", "--input", path], stdout=sys.stdout.buffer)
        if self.images() != manifest["images"]:
            fail("Loaded image IDs differ from the release manifest.")
        print("Image archive loaded and image IDs verified.")

    def backup(self, destination):
        self.load()
        self.assert_owned()
        images = self.images()
        target = Path(destination).resolve()
        if target.exists() or target == self.state or self.state in target.parents:
            fail("Use a new backup directory outside the installation state directory.")
        for suffix in VOLUMES:
            run(["docker", "volume", "inspect", self.config["WC_PROJECT_NAME"] + "_" + suffix])
        running = self.dc("ps", "--services", "--status", "running").stdout.decode().split()
        target.mkdir(parents=True, mode=0o700)
        self.dc("stop", "--timeout", "90")
        completed = False
        try:
            for suffix in VOLUMES:
                attached = text(["docker", "ps", "-q", "--filter", f"volume={self.config['WC_PROJECT_NAME']}_{suffix}"])
                if attached:
                    fail("A running container still uses an installation volume; backup requires all writers stopped.")
                file = target / (suffix + ".tar.gz")
                with open(file, "wb") as handle:
                    os.chmod(file, 0o600)
                    run(["docker", "run", "--rm", "--network", "none", "--user", "0", "--pull", "never",
                         "--mount", f"type=volume,src={self.config['WC_PROJECT_NAME']}_{suffix},dst=/backup,readonly",
                         "--entrypoint", "tar", self.config["WC_IMAGE_POSTGRES"], "-czpf", "-", "-C", "/backup", "."], stdout=handle)
            with tarfile.open(target / "state.tar.gz", "w:gz") as archive:
                for name in ("settings.json", "secrets", "tls"):
                    archive.add(self.state / name, arcname=name, recursive=True)
            os.chmod(target / "state.tar.gz", 0o600)
            files = {name: sha256(target / name) for name in [*(v + ".tar.gz" for v in VOLUMES), "state.tar.gz"]}
            manifest = {"format": 1, "packageVersion": VERSION, "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                        "architecture": "amd64", "images": images, "files": files}
            write_private(target / "manifest.json", json.dumps(manifest, indent=2))
            verify_backup(target)
            completed = True
        finally:
            if running:
                self.dc("up", "-d", "--no-recreate", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "300", *running)
        if completed:
            print(f"Cold backup verified: {target}. Contains customer data and secrets; store on encrypted, access-controlled backup storage.")

    def restore(self, source, project):
        if any(p.name != ".operation.lock" for p in self.state.iterdir()):
            fail("Restore only supports a fresh state directory; existing installations are never overwritten.")
        source = Path(source).resolve()
        manifest = verify_backup(source)
        if manifest["packageVersion"] != VERSION:
            fail("Restore requires the exact package version used for backup.")
        for suffix in VOLUMES:
            name = valid_project(project) + "_" + suffix
            if run(["docker", "volume", "inspect", name], check=False).returncode == 0:
                fail(f"Restore target volume already exists: {name}")
        if text(["docker", "ps", "-aq", "--filter", "label=com.docker.compose.project=" + project]):
            fail("Restore target project already has containers.")
        with tarfile.open(source / "state.tar.gz", "r:gz") as archive:
            self.config = validate_config(json.loads(archive.extractfile("settings.json").read()))
        if self.images() != manifest["images"]:
            fail("Restore requires the exact image IDs in the backup. Load the original image archive first; the destination is untouched.")
        with tarfile.open(source / "state.tar.gz", "r:gz") as archive:
            archive.extractall(self.state, filter="data")
        self.config["WC_PROJECT_NAME"] = project
        self.config["WC_INSTALLATION_ID"] = str(uuid.uuid4())
        # External sources must be deliberately reconnected after recovery, never resumed blindly.
        self.config["WC_GIT_PATH"] = str(self.state / "git")
        self.config["WC_COLLECTOR_TYPES"] = "LOG_FILE,CSV,API"
        self.config["WC_SOURCE_DB_URL"] = "jdbc:postgresql://disabled.invalid:5432/disabled"
        self.config["WC_SOURCE_DB_USER"] = "disabled"
        self.config["WC_BIND_IP"] = "127.0.0.1"
        (self.state / "git").mkdir(mode=0o755)
        os.chmod(self.state, 0o700)
        os.chmod(self.state / "secrets", 0o700)
        for name in SECRET_NAMES:
            os.chmod(self.state / "secrets" / name, 0o644)
        os.chmod(self.state / "tls/server.key", 0o600)
        self.save()
        for suffix in VOLUMES:
            name = project + "_" + suffix
            run(["docker", "volume", "create", "--label", f"{LABEL}={self.config['WC_INSTALLATION_ID']}",
                 "--label", f"com.docker.compose.project={project}", "--label", f"com.docker.compose.volume={suffix}", name])
            with open(source / (suffix + ".tar.gz"), "rb") as handle:
                run(["docker", "run", "--rm", "-i", "--network", "none", "--user", "0", "--pull", "never",
                     "--mount", f"type=volume,src={name},dst=/restore", "--entrypoint", "tar",
                     self.config["WC_IMAGE_POSTGRES"], "-xzpf", "-", "-C", "/restore"], stdin=handle)
        print("Restored into a new, stopped installation. Verify settings, TLS, bind address and source connections before up.")

    def source(self, args):
        self.load()
        types = set(self.config["WC_COLLECTOR_TYPES"].split(","))
        if args.kind == "postgres":
            self.config["WC_SOURCE_DB_URL"] = args.url
            self.config["WC_SOURCE_DB_USER"] = args.user
            validate_config(self.config)
            password = Path(args.password_file).read_text().strip()
            if not password or "\n" in password or "\0" in password:
                fail("Supply a non-empty, single-line database password file.")
            if args.ca_file:
                if "sslrootcert=" in args.url:
                    fail("With --ca-file, omit sslrootcert from the URL; its container path is configured automatically.")
                run(["openssl", "x509", "-in", args.ca_file, "-noout"])
                write_private(self.state / "secrets/source-db-ca", Path(args.ca_file).read_text(), 0o644)
                self.config["WC_SOURCE_DB_URL"] += ("&" if "?" in args.url else "?") + "sslrootcert=/run/secrets/source-db-ca"
            write_private(self.state / "secrets/source-db-password", password, 0o644)
            types.add("POSTGRESQL")
        else:
            path = Path(args.path).resolve()
            if not path.is_dir():
                fail("Git checkout must already exist and be readable by container UID 10001.")
            self.config["WC_GIT_PATH"] = str(path)
            types.add("GIT")
        self.config["WC_COLLECTOR_TYPES"] = ",".join(sorted(types))
        self.save()
        print("Source connection configured. Run up to recreate affected services. Grant the source account read-only access to approved tables/views only.")

    def diagnose(self, destination):
        self.load()
        target = Path(destination).resolve()
        if target.exists():
            fail("Diagnostics destination already exists.")
        raw = self.dc("ps", "--format", "json").stdout.decode().strip()
        rows = json.loads(raw) if raw.startswith("[") else [json.loads(line) for line in raw.splitlines()]
        result = {"packageVersion": VERSION, "platform": platform.system(), "architecture": platform.machine(),
                  "services": [{k: row.get(k) for k in ("Service", "State", "Health", "ExitCode")} for row in rows]}
        # Explicitly omit logs, Docker inspect/env, DB contents, configuration, certificates and credentials.
        write_private(target, json.dumps(result, indent=2))
        print(f"Saved local diagnostics: {target}. Review before sharing; nothing was uploaded.")


def verify_backup(source):
    source = Path(source).resolve()
    manifest = json.loads((source / "manifest.json").read_text())
    expected = {*(v + ".tar.gz" for v in VOLUMES), "state.tar.gz"}
    if manifest.get("format") != 1 or manifest.get("architecture") != "amd64" or set(manifest.get("files", {})) != expected:
        fail("Unsupported or incomplete backup manifest.")
    for name, checksum in manifest["files"].items():
        if sha256(source / name) != checksum:
            fail(f"Backup checksum mismatch: {name}")
        with tarfile.open(source / name, "r:gz") as archive:
            seen, files = set(), set()
            for member in archive:
                path = Path(member.name)
                if path.is_absolute() or ".." in path.parts or "\\" in member.name or not (member.isfile() or member.isdir()):
                    fail(f"Unsafe archive entry in {name}")
                normalized = path.as_posix()
                if normalized in seen:
                    fail(f"Duplicate archive entry in {name}")
                seen.add(normalized)
                if name == "state.tar.gz" and path.parts[0] not in ("settings.json", "secrets", "tls"):
                    fail("Unexpected state archive content.")
                if member.isfile():
                    files.add(normalized)
                    # Consume the stream to check gzip/truncation, without extracting customer content.
                    with archive.extractfile(member) as handle:
                        while handle.read(1024 * 1024):
                            pass
            if name == "state.tar.gz":
                required = {"settings.json", "tls/server.crt", "tls/server.key", *("secrets/" + s for s in SECRET_NAMES)}
                if not required <= files:
                    fail("Backup is missing required settings, TLS or secret files.")
                validate_config(json.loads(archive.extractfile("settings.json").read()))
    return manifest


@contextlib.contextmanager
def operation_lock(state):
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    with open(state / ".operation.lock", "a") as handle:
        if platform.system() == "Linux":
            import fcntl
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                fail("Another lifecycle operation is running for this installation.")
        yield


def parser():
    result = argparse.ArgumentParser(description=__doc__)
    result.add_argument("--state-dir", default="/opt/wisechronicle", help="Persistent configuration/secrets directory (not the release directory)")
    commands = result.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init")
    init.add_argument("--project", default="wisechronicle")
    init.add_argument("--host", required=True)
    init.add_argument("--bind-ip", default="127.0.0.1")
    init.add_argument("--port", type=int, default=8443)
    init.add_argument("--admin", default="admin")
    init.add_argument("--cert")
    init.add_argument("--key")
    init.add_argument("--dev-cert", action="store_true")
    for name in ("check", "up"):
        commands.add_parser(name).add_argument("--allow-small-host", action="store_true")
    for name in ("build", "status", "stop", "down"):
        commands.add_parser(name)
    for name in ("export-images", "load-images", "backup", "verify-backup", "diagnose"):
        commands.add_parser(name).add_argument("path")
    restore = commands.add_parser("restore")
    restore.add_argument("path")
    restore.add_argument("--project", required=True)
    source = commands.add_parser("source").add_subparsers(dest="kind", required=True)
    db = source.add_parser("postgres")
    db.add_argument("--url", required=True)
    db.add_argument("--user", required=True)
    db.add_argument("--password-file", required=True)
    db.add_argument("--ca-file", help="Optional PEM CA certificate for the source PostgreSQL server")
    source.add_parser("git").add_argument("--path", required=True)
    return result


def main():
    if sys.version_info < (3, 12):
        fail("Python 3.12 or newer is required.")
    args = parser().parse_args()
    installation = Installation(args.state_dir)
    with operation_lock(installation.state):
        if args.command == "init":
            installation.initialize(args)
        elif args.command == "check":
            installation.preflight(args.allow_small_host)
        elif args.command == "up":
            installation.up(args.allow_small_host)
        elif args.command == "build":
            installation.build()
        elif args.command in ("status", "stop", "down"):
            installation.load()
            installation.assert_owned()
            if args.command == "status":
                print(installation.dc("ps").stdout.decode())
            elif args.command == "stop":
                installation.dc("stop", "--timeout", "90")
            else:
                installation.dc("down", "--timeout", "90")  # No -v; customer volumes always remain.
            print("Data volumes are retained.")
        elif args.command == "verify-backup":
            verify_backup(args.path)
            print("Backup checksums and archive entries verified.")
        elif args.command == "restore":
            installation.restore(args.path, args.project)
        elif args.command == "source":
            installation.source(args)
        else:
            getattr(installation, args.command.replace("-", "_"))(args.path)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, RuntimeError, OSError, KeyError, tarfile.TarError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
