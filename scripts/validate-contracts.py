"""Validate examples and, after smoke.mjs, records emitted by the running services."""
import json
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker

root = Path(__file__).resolve().parents[1]
schema = json.loads((root / "contracts/temporal-record.schema.json").read_text(encoding="utf-8-sig"))
Draft202012Validator.check_schema(schema)
validator = Draft202012Validator(schema, format_checker=FormatChecker())
count = 0
for relative in ["examples/temporal-records.json", ".local/smoke-records.json", ".local/mapping-records.json", ".local/annotation-records.json", ".local/studio-records.json"]:
    path = root / relative
    if not path.exists():
        continue
    document = json.loads(path.read_text(encoding="utf-8-sig"))
    records = document if isinstance(document, list) else document["records"]
    for record in records:
        validator.validate(record)
        count += 1
print(f"PASS {count} temporal records conform to the common contract")
