"""Checks a CycloneDX 1.6 file against the official schema.

    python validate.py <folder with the three schema files> <file to check>

The folder holds bom-1.6.schema.json, jsf-0.82.schema.json and
spdx.schema.json from the CycloneDX specification, tag 1.6.1.
Exits 1 and lists what is wrong when the file does not fit.
"""
import json
import pathlib
import sys

from jsonschema import Draft7Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT7

schemas, target = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
resources = []
for name in ("bom-1.6.schema.json", "jsf-0.82.schema.json", "spdx.schema.json"):
    doc = json.loads((schemas / name).read_text(encoding="utf-8"))
    res = Resource.from_contents(doc, default_specification=DRAFT7)
    resources.append((name, res))
    if "$id" in doc:
        resources.append((doc["$id"], res))
bom_schema = json.loads((schemas / "bom-1.6.schema.json").read_text(encoding="utf-8"))
validator = Draft7Validator(bom_schema, registry=Registry().with_resources(resources))
errors = sorted(validator.iter_errors(json.loads(target.read_text(encoding="utf-8"))), key=lambda e: list(e.path))
for e in errors[:20]:
    print("/".join(map(str, e.path)) or "(top)", ":", e.message[:300])
if errors:
    print(f"{target.name}: {len(errors)} problem(s) against the CycloneDX 1.6 schema")
    sys.exit(1)
print(f"{target.name}: valid against the CycloneDX 1.6 schema")
