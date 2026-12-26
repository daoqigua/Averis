#!/usr/bin/env python3
"""Command-line entry for the five local professional modeling engines."""
from __future__ import annotations

import argparse
import importlib
import sys
from pathlib import Path

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from engines.common import dumps, load_json, write_json
else:
    from .common import dumps, load_json, write_json


ENGINES = {
    "optimization": "engines.optimization_engine",
    "prediction": "engines.prediction_engine",
    "evaluation": "engines.evaluation_engine",
    "statistics": "engines.statistics_engine",
    "simulation": "engines.simulation_engine",
}


def run_engine(engine, spec):
    module_name = ENGINES.get(engine)
    if not module_name:
        return {
            "schemaVersion": "modeling-v3.professional-engine-result.1",
            "engine": engine,
            "status": "UNKNOWN",
            "solverResult": {},
            "validation": {"level": "V0"},
            "evidence": {"status": "MISSING"},
            "limitations": ["unknown_engine"],
            "errors": ["UNSUPPORTED_ENGINE"],
            "scientificConclusionStatus": "REVIEW_REQUIRED",
        }
    module = importlib.import_module(module_name)
    try:
        return module.run(spec)
    except Exception as exc:
        return {
            "schemaVersion": "modeling-v3.professional-engine-result.1",
            "engine": engine,
            "status": "UNKNOWN",
            "solverResult": {},
            "validation": {"level": "V0", "method": None, "independentImplementation": False},
            "evidence": {"status": "MISSING"},
            "limitations": ["engine_input_or_execution_failure"],
            "errors": [f"{type(exc).__name__}: {exc}"],
            "scientificConclusionStatus": "REVIEW_REQUIRED",
        }


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", required=True, choices=sorted(ENGINES))
    parser.add_argument("--input", required=True)
    parser.add_argument("--output")
    args = parser.parse_args(argv)
    payload = run_engine(args.engine, load_json(args.input))
    text = dumps(payload)
    if args.output:
        write_json(args.output, payload)
    print(text, end="")
    return 0 if payload.get("status") in ("PASS", "REVIEW_REQUIRED") else 1


if __name__ == "__main__":
    raise SystemExit(main())
