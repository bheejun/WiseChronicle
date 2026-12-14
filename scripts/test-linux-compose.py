#!/usr/bin/env python3
"""Validate the actual Compose model without a Docker daemon. Pass a standalone compose CLI if needed."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("wc_install", ROOT / "deploy/linux/manage.py")
wc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wc)
compose = [sys.argv[1]] if len(sys.argv) > 1 else ["docker", "compose"]
with tempfile.TemporaryDirectory(prefix="wc-compose-check-") as temporary:
    state = Path(temporary)
    (state / "empty.env").write_text("")
    config = wc.defaults("wc-model-check", "localhost", "127.0.0.1", 8443, "admin", state)
    env = os.environ.copy()
    env.update(config)
    env.update(WC_STATE_DIR=str(state), WC_SOURCE_ROOT=str(ROOT))
    common = compose + ["--project-directory", str(ROOT / "deploy/linux"), "--env-file", str(state / "empty.env"), "-f", str(ROOT / "deploy/linux/compose.yaml")]
    for build in (False, True):
        arguments = common + (["-f", str(ROOT / "deploy/linux/compose.build.yaml")] if build else [])
        model = json.loads(subprocess.check_output(arguments + ["config", "--format", "json"], env=env))
        services = model["services"]
        assert set(services) == set(wc.SERVICES)
        for name, service in services.items():
            assert service["labels"][wc.LABEL] == config["WC_INSTALLATION_ID"]
            assert service["restart"] == "unless-stopped"
            assert int(service["mem_limit"]) > 0
            assert "build" not in service or build
            if name != "web":
                assert not service.get("ports"), f"Unexpected public port: {name}"
            if name in ("control", "ingestion", "history", "mapping"):
                assert service["read_only"]
                assert service["tmpfs"] == ["/tmp:size=268435456,mode=1777"]
                assert "DB_PASSWORD" not in service["environment"]
                assert "configtree:/run/secrets/" == service["environment"]["SPRING_CONFIG_IMPORT"]
                assert any(secret["target"] == "spring.datasource.password" for secret in service["secrets"])
        assert services["web"]["ports"][0]["host_ip"] == "127.0.0.1"
        assert not services["web"].get("secrets")
        assert services["control"]["environment"]["WC_COOKIE_SECURE"] == "true"
        assert services["ingestion"]["environment"]["COLLECTOR_TYPES"] == "LOG_FILE,CSV,API"
        assert model["networks"]["backend"]["internal"] is True
        assert len(model["volumes"]) == 3
        assert len(model["secrets"]) == 9
        print("PASS Compose " + ("source-build" if build else "runtime") + ": parser, ports, secrets, TLS policy, persistence, resource limits")
