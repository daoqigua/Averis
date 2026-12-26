"""Shared protocol helpers for local professional modeling engines."""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path


STATUSES = ("PASS", "FAIL", "UNKNOWN", "REVIEW_REQUIRED")


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def canonical(value):
    if isinstance(value, dict):
        return {str(k): canonical(value[k]) for k in sorted(value)}
    if isinstance(value, (list, tuple)):
        return [canonical(x) for x in value]
    return value


def stable_hash(value):
    text = json.dumps(canonical(value), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def finite(value):
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def as_array(value, name):
    if not isinstance(value, list) or not value:
        raise ValueError(f"{name}_must_be_nonempty_array")
    return value


def as_matrix(value, name):
    rows = as_array(value, name)
    if not all(isinstance(row, list) and row for row in rows):
        raise ValueError(f"{name}_must_be_nonempty_rows")
    width = len(rows[0])
    if any(len(row) != width for row in rows):
        raise ValueError(f"{name}_ragged")
    matrix = [[float(x) for x in row] for row in rows]
    if not all(finite(x) for row in matrix for x in row):
        raise ValueError(f"{name}_nonfinite")
    return matrix


def validation_meta(method, independent=False, reference=None, protocol="self-built", level=None):
    level = level or ("V2" if independent else "V1")
    return {
        "level": level,
        "method": method,
        "independentImplementation": bool(independent),
        "solverProgramId": "local-professional-engine",
        "validationProgramId": "local-engine-check",
        "referenceType": reference,
        "protocol": protocol,
    }


def result(
    engine,
    spec,
    *,
    method,
    parameters=None,
    output=None,
    checks=None,
    errors=None,
    warnings=None,
    limitations=None,
    validation=None,
    status=None,
    evidence=None,
):
    checks = [x for x in (checks or []) if x]
    errors = [str(x) for x in (errors or []) if x]
    warnings = [str(x) for x in (warnings or []) if x]
    derived_status = "FAIL" if errors else "PASS"
    status = status or derived_status
    if status not in STATUSES:
        status = "UNKNOWN"
    assumptions = spec.get("assumptions", []) if isinstance(spec, dict) else []
    parameters = parameters if parameters is not None else spec.get("parameters", {}) if isinstance(spec, dict) else {}
    provenance = {
        "specHash": stable_hash(spec),
        "parameterHash": stable_hash(parameters),
        "solverVersion": "parse-local-engines.1",
        "sourceTaskId": spec.get("taskId") if isinstance(spec, dict) else None,
        "generatedAt": utc_now(),
    }
    evidence = evidence or {
        "status": "AVAILABLE" if checks else "MISSING",
        "checks": checks,
        "files": [],
    }
    validation = validation or validation_meta("local deterministic checks", independent=False)
    if checks:
        validation.setdefault("checks", checks)
    else:
        validation = {"level": "V0", "method": None, "independentImplementation": False}
    return {
        "schemaVersion": "modeling-v3.professional-engine-result.1",
        "engine": engine,
        "modelPlan": {
            "family": engine,
            "method": method,
            "assumptions": assumptions,
            "parameters": parameters,
        },
        "assumptions": assumptions,
        "parameters": parameters,
        "solverResult": output or {},
        "validation": validation,
        "evidence": evidence,
        "limitations": limitations or [],
        "provenance": provenance,
        "status": status,
        "errors": errors,
        "warnings": warnings,
        "scientificConclusionStatus": "REVIEW_REQUIRED",
    }


def dumps(payload):
    return json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + "\n"


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json(path, payload):
    Path(path).write_text(dumps(payload), encoding="utf-8")
