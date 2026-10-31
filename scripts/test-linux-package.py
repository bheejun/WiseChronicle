#!/usr/bin/env python3
"""Lifecycle failure-path tests; do not touch Docker or existing project data."""
import argparse
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("wc_install", ROOT / "deploy/linux/manage.py")
wc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wc)


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="wc-package-test-")
        self.root = Path(self.temp.name)
        self.state = self.root / "state"
        self.state.mkdir()
        self.install = wc.Installation(self.state)

    def tearDown(self):
        self.temp.cleanup()

    def initialize(self):
        cert, key = self.root / "cert.pem", self.root / "key.pem"
        cert.write_text("test certificate")
        key.write_text("test key")
        args = argparse.Namespace(project="wc-test", host="wc.example.invalid", bind_ip="127.0.0.1", port=8443,
                                  admin="admin", cert=cert, key=key, dev_cert=False)
        with patch.object(wc, "check_certificate"):
            self.install.initialize(args)
        return args

    def backup_fixture(self, unsafe=False):
        folder = self.root / "backup"
        folder.mkdir()
        for name in (*wc.VOLUMES, "state"):
            with tarfile.open(folder / (name + ".tar.gz"), "w:gz") as archive:
                entry = "../escape" if unsafe else ("settings.json" if name == "state" else "sample")
                data = json.dumps(wc.defaults("original", "localhost", "127.0.0.1", 8443, "admin", self.state)).encode() if name == "state" else b"data"
                member = tarfile.TarInfo(entry)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
                if name == "state" and not unsafe:
                    for filename in ("tls/server.crt", "tls/server.key", *("secrets/" + n for n in wc.SECRET_NAMES)):
                        value = b"test-file-content"
                        extra = tarfile.TarInfo(filename)
                        extra.size = len(value)
                        archive.addfile(extra, io.BytesIO(value))
        manifest = {"format": 1, "architecture": "amd64", "packageVersion": wc.VERSION, "images": {"expected": "sha256:original"},
                    "files": {p.name: wc.sha256(p) for p in folder.glob("*.tar.gz")}}
        (folder / "manifest.json").write_text(json.dumps(manifest))
        return folder

    def test_initialize_reentry_preserves_credentials(self):
        args = self.initialize()
        password = (self.state / "secrets/admin-password").read_bytes()
        with self.assertRaisesRegex(ValueError, "never overwrites"):
            self.install.initialize(args)
        self.assertEqual(password, (self.state / "secrets/admin-password").read_bytes())

    def test_generated_credentials_are_unique_and_not_in_settings(self):
        self.initialize()
        values = [(self.state / "secrets" / n).read_text() for n in wc.SECRET_NAMES if not n.startswith("source-db-")]
        self.assertEqual(len(values), len(set(values)))
        self.assertTrue(all(len(v) >= 32 for v in values))
        settings = (self.state / "settings.json").read_text()
        self.assertFalse(any(value in settings for value in values))

    def test_invalid_tls_does_not_create_secrets(self):
        args = argparse.Namespace(project="wc-test", host="wc.example.invalid", bind_ip="127.0.0.1", port=8443,
                                  admin="admin", cert="bad.crt", key="bad.key", dev_cert=False)
        with patch.object(wc, "check_certificate", side_effect=ValueError("TLS mismatch")), self.assertRaisesRegex(ValueError, "TLS mismatch"):
            self.install.initialize(args)
        self.assertFalse((self.state / "secrets").exists())

    def test_dev_certificate_refuses_external_bind(self):
        args = argparse.Namespace(project="wc-test", host="localhost", bind_ip="0.0.0.0", port=8443, admin="admin", cert=None, key=None, dev_cert=True)
        with self.assertRaisesRegex(ValueError, "only allowed on loopback"):
            self.install.initialize(args)

    def test_settings_reject_unknown_and_embedded_credentials(self):
        config = wc.defaults("wc-test", "localhost", "127.0.0.1", 8443, "admin", self.state)
        wc.validate_config(config)
        for changes in ({"COMPOSE_FILE": "other.yaml"}, {"WC_SOURCE_DB_URL": "jdbc:postgresql://host/db?password=secret"},
                        {"WC_HTTPS_PORT": "0"}, {"WC_PROJECT_NAME": "../victim"}, {"WC_ADMIN_USER": "bad name"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                wc.validate_config({**config, **changes})

    def test_foreign_volume_stops_before_container_operations(self):
        self.initialize()
        result = subprocess.CompletedProcess([], 0, json.dumps([{"Labels": {wc.LABEL: "another-install"}}]).encode(), b"")
        with patch.object(wc, "run", return_value=result) as command, self.assertRaisesRegex(ValueError, "another installation"):
            self.install.assert_owned()
        self.assertEqual(command.call_count, 1)

    def test_environment_cannot_override_project_or_compose_files(self):
        self.initialize()
        with patch.dict(os.environ, {"COMPOSE_FILE": "untrusted.yaml", "COMPOSE_PROFILES": "debug", "WC_PROJECT_NAME": "victim"}):
            env = self.install.env()
        self.assertNotIn("COMPOSE_FILE", env)
        self.assertNotIn("COMPOSE_PROFILES", env)
        self.assertEqual(env["WC_PROJECT_NAME"], "wc-test")

    def test_complete_backup_verifies(self):
        backup = self.backup_fixture()
        self.assertEqual(wc.verify_backup(backup)["format"], 1)

    def test_modified_backup_is_rejected(self):
        backup = self.backup_fixture()
        (backup / "raw-data.tar.gz").write_bytes(b"damaged")
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            wc.verify_backup(backup)

    def test_archive_escape_is_rejected_even_with_matching_checksum(self):
        backup = self.backup_fixture(unsafe=True)
        with self.assertRaisesRegex(ValueError, "Unsafe archive"):
            wc.verify_backup(backup)
        self.assertFalse((self.root / "escape").exists())

    def test_restore_never_overwrites_existing_state(self):
        (self.state / "sentinel").write_text("keep me")
        with self.assertRaisesRegex(ValueError, "fresh state directory"), patch.object(wc, "run") as command:
            self.install.restore(self.root / "not-needed", "new-project")
        command.assert_not_called()
        self.assertEqual((self.state / "sentinel").read_text(), "keep me")

    def test_restore_refuses_existing_volume_before_extracting(self):
        backup = self.backup_fixture()
        with patch.object(wc, "run", return_value=subprocess.CompletedProcess([], 0, b"[]", b"")), self.assertRaisesRegex(ValueError, "already exists"):
            self.install.restore(backup, "new-project")
        self.assertFalse((self.state / "settings.json").exists())

    def test_restore_image_mismatch_keeps_destination_empty(self):
        backup = self.backup_fixture()
        with patch.object(wc, "run", return_value=subprocess.CompletedProcess([], 1, b"", b"")), \
             patch.object(wc, "text", return_value=""), patch.object(self.install, "images", return_value={"wrong": "sha256:other"}), \
             self.assertRaisesRegex(ValueError, "exact image IDs"):
            self.install.restore(backup, "new-project")
        self.assertFalse((self.state / "settings.json").exists())

    def test_backup_failure_resumes_previously_running_services(self):
        self.initialize()
        calls = []
        def compose(*args, **kwargs):
            calls.append(args)
            return subprocess.CompletedProcess([], 0, b"postgres\nkafka\ncontrol\n" if args[0] == "ps" else b"", b"")
        def command(args, **kwargs):
            if "run" in args:
                raise RuntimeError("simulated archive failure")
            return subprocess.CompletedProcess([], 0, b"[]", b"")
        with patch.object(self.install, "assert_owned"), patch.object(self.install, "images", return_value={}), \
             patch.object(self.install, "dc", side_effect=compose), patch.object(wc, "run", side_effect=command), patch.object(wc, "text", return_value=""), \
             self.assertRaisesRegex(RuntimeError, "simulated archive failure"):
            self.install.backup(self.root / "failed-backup")
        self.assertEqual(calls[1], ("stop", "--timeout", "90"))
        self.assertEqual(calls[-1], ("up", "-d", "--no-recreate", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "300", "postgres", "kafka", "control"))
        self.assertFalse((self.root / "failed-backup/manifest.json").exists())

    def test_diagnostics_only_include_allowlisted_status_fields(self):
        self.initialize()
        rows = json.dumps({"Service": "control", "State": "running", "Health": "healthy", "Command": "sensitive", "Labels": "customer"})
        with patch.object(self.install, "dc", return_value=subprocess.CompletedProcess([], 0, rows.encode(), b"")):
            self.install.diagnose(self.root / "diagnostics.json")
        data = (self.root / "diagnostics.json").read_text()
        self.assertNotIn("sensitive", data)
        self.assertNotIn("customer", data)
        self.assertIn("healthy", data)


if __name__ == "__main__":
    unittest.main()
