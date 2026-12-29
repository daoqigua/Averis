#!/usr/bin/env python3
"""Deterministic, zero-API validation for structured modeling results."""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path


TOL = 1e-6
ID_FIELDS = ("id", "caseId")


def close(a, b, tol=TOL):
    return math.isfinite(float(a)) and math.isfinite(float(b)) and abs(float(a) - float(b)) <= tol * max(1.0, abs(float(b)))


def case_id(case):
    """Resolve the canonical case identifier.

    `id` is authoritative. `caseId` is the accepted alias used by task-authored
    inputs. When both are present they must agree; a conflict is never silently
    resolved in favour of one of them.
    """
    if not isinstance(case, dict):
        return "", "case_not_object"
    raw_id = case.get("id")
    raw_alias = case.get("caseId")
    has_id = isinstance(raw_id, str) and bool(raw_id.strip())
    has_alias = isinstance(raw_alias, str) and bool(raw_alias.strip())
    if has_id and has_alias and raw_id.strip() != raw_alias.strip():
        return raw_id.strip(), "CASE_ID_CONFLICT"
    if has_id:
        return raw_id.strip(), None
    if has_alias:
        return raw_alias.strip(), None
    return "", "MISSING_CASE_ID"


def report(case, status, checks, errors):
    identifier, _ = case_id(case)
    return {
        "id": identifier,
        "caseId": identifier,
        "type": case.get("type", ""),
        "status": status,
        "checks": checks,
        "errors": errors,
    }


def validate_optimization(case):
    errors = []
    obj = case.get("objective", {})
    if not close(obj.get("computed"), obj.get("expected")):
        errors.append("objective_mismatch")
    for c in case.get("constraints", []):
        lhs, rhs, sense = float(c.get("lhs")), float(c.get("rhs")), c.get("sense")
        ok = {"<=": lhs <= rhs + TOL, ">=": lhs >= rhs - TOL, "=": close(lhs, rhs)}.get(sense, False)
        if not ok:
            errors.append("constraint_violation")
    for v in case.get("variables", []):
        value = float(v.get("value"))
        if value < float(v.get("lower")) - TOL or value > float(v.get("upper")) + TOL:
            errors.append("bound_violation")
        if v.get("integer") and abs(value - round(value)) > TOL:
            errors.append("integer_violation")
    return report(case, "PASS" if not errors else "FAIL", ["objective", "constraints", "bounds"], errors)


def validate_prediction(case):
    errors = []
    actual, predicted = case.get("actual", []), case.get("predicted", [])
    if not actual or len(actual) != len(predicted):
        errors.append("series_length")
    else:
        rmse = math.sqrt(sum((float(a) - float(p)) ** 2 for a, p in zip(actual, predicted)) / len(actual))
        mae = sum(abs(float(a) - float(p)) for a, p in zip(actual, predicted)) / len(actual)
        if not close(rmse, case.get("metrics", {}).get("rmse"), 1e-5): errors.append("rmse_mismatch")
        if not close(mae, case.get("metrics", {}).get("mae"), 1e-5): errors.append("mae_mismatch")
    split = case.get("split", {})
    if not split.get("timeOrdered") or int(split.get("trainEnd", -1)) > int(split.get("testStart", -1)):
        errors.append("time_leakage")
    return report(case, "PASS" if not errors else "FAIL", ["length", "rmse", "mae", "time_split"], errors)


def validate_evaluation(case):
    errors = []
    weights, scores = [float(x) for x in case.get("weights", [])], [float(x) for x in case.get("scores", [])]
    if not weights or len(weights) != len(scores) or any(x < 0 for x in weights): errors.append("weights_invalid")
    elif not close(sum(weights), 1.0): errors.append("weights_not_normalized")
    if not errors and not close(sum(w * s for w, s in zip(weights, scores)), case.get("expectedScore"), 1e-5): errors.append("score_mismatch")
    return report(case, "PASS" if not errors else "FAIL", ["weights", "score"], errors)


def validate_statistics(case):
    errors = []
    if not close(case.get("statistic"), case.get("expectedStatistic")): errors.append("statistic_mismatch")
    p = float(case.get("pValue", -1))
    ci = case.get("confidenceInterval", [])
    if not 0 <= p <= 1: errors.append("p_value_range")
    if len(ci) != 2 or float(ci[0]) > float(ci[1]): errors.append("confidence_interval")
    if int(case.get("sampleSize", 0)) <= 0: errors.append("sample_size")
    return report(case, "PASS" if not errors else "FAIL", ["statistic", "p_value", "confidence_interval", "sample_size"], errors)


def validate_simulation(case):
    errors = []
    bounds = case.get("bounds", [])
    final = float(case.get("final"))
    if len(bounds) != 2 or not (float(bounds[0]) - TOL <= final <= float(bounds[1]) + TOL): errors.append("boundary_violation")
    if not case.get("stable"): errors.append("unstable")
    if case.get("seed") is None: errors.append("seed_missing")
    if not close(final, case.get("expectedFinal")): errors.append("final_mismatch")
    return report(case, "PASS" if not errors else "FAIL", ["bounds", "seed", "stability", "final"], errors)


def validate_graph(case):
    graph = {}
    for a, b, w in case.get("edges", []):
        graph.setdefault(a, []).append((b, float(w)))
        graph.setdefault(b, []).append((a, float(w)))
    source, target = case.get("source"), case.get("target")
    if source not in graph or target not in graph:
        return report(case, "FAIL", ["path"], ["node_missing"])
    dist = {source: 0.0}
    todo = [(0.0, source)]
    while todo:
        todo.sort(reverse=True)
        d, node = todo.pop()
        if d > dist.get(node, math.inf) + TOL: continue
        for nxt, w in graph[node]:
            nd = d + w
            if nd < dist.get(nxt, math.inf): dist[nxt] = nd; todo.append((nd, nxt))
    errors = [] if close(dist.get(target, math.inf), case.get("expectedDistance")) else ["shortest_path_mismatch"]
    return report(case, "PASS" if not errors else "FAIL", ["shortest_path"], errors)


VALIDATORS = {"optimization": validate_optimization, "prediction": validate_prediction, "evaluation": validate_evaluation, "statistics": validate_statistics, "simulation": validate_simulation, "graph": validate_graph}


def validate_cases(payload):
    from modeling_checks import dispatch, aggregate, artifact_cases
    if not isinstance(payload, dict):
        return aggregate([], ["payload_not_object"])
    cases = payload.get("cases", [])
    if not isinstance(cases, list):
        return aggregate([], ["cases_not_array"])
    cases = cases + artifact_cases(payload)
    results = []
    identifiers = []
    missing_ids = 0
    conflicts = 0
    alias_only = 0
    for case in cases:
        identifier, id_error = case_id(case)
        identifiers.append(identifier)
        if id_error == "MISSING_CASE_ID":
            missing_ids += 1
        elif id_error == "CASE_ID_CONFLICT":
            conflicts += 1
        elif isinstance(case, dict) and not (isinstance(case.get("id"), str) and case.get("id").strip()):
            alias_only += 1
        try:
            if not isinstance(case, dict): raise ValueError("case_not_object")
            nested = [key for key in ('source_comparison', 'strict_threshold', 'series_property')
                      if isinstance(case.get(key), dict)]
            if nested:
                fields = case[nested[0]]
                if len(nested) != 1 or case.get('type') not in (None, nested[0]) or set(fields) & (set(case) | {'id', 'caseId', 'type', 'validation'}):
                    raise ValueError('AMBIGUOUS_CASE_FORMAT')
                case = {**case, **fields, 'type': nested[0]}
            if not isinstance(case.get('type'), str) or not case['type'].strip():
                raise ValueError('MISSING_CASE_TYPE')
            fn = VALIDATORS.get(case.get("type"))
            result = fn(case) if fn else dispatch(case, payload)
        except Exception as exc:
            result = report(case if isinstance(case, dict) else {}, "UNKNOWN", [], [type(exc).__name__ + ": " + str(exc)])
        if not isinstance(result.get('type'), str):
            result['type'] = ''
        result["id"] = identifier
        result["caseId"] = identifier
        if id_error == "CASE_ID_CONFLICT":
            result["status"] = "FAIL"
            result["errors"] = list(dict.fromkeys(list(result.get("errors") or []) + ["CASE_ID_CONFLICT"]))
        elif id_error == "MISSING_CASE_ID" and result.get("status") != "FAIL":
            result["status"] = "UNKNOWN"
            result["errors"] = list(dict.fromkeys(list(result.get("errors") or []) + ["MISSING_CASE_ID"]))
        results.append(result)
    seen = {}
    for identifier in identifiers:
        if identifier:
            seen[identifier] = seen.get(identifier, 0) + 1
    duplicates = {key for key, count in seen.items() if count > 1}
    if duplicates:
        for result in results:
            if result.get("id") in duplicates:
                result["status"] = "FAIL"
                result["errors"] = list(dict.fromkeys(list(result.get("errors") or []) + ["DUPLICATE_CASE_ID"]))
    out = aggregate(results, ["no_cases"] if not results else [])
    structural_types = {'file_exists', 'workbook_structure', 'workbook_contract'}
    math_results = [r for r in results if r.get('type') and r['type'] not in structural_types
                    and 'unsupported_type' not in r.get('errors', [])]
    out['structuralCaseCount'] = sum(r.get('type') in structural_types for r in results)
    out['executedMathematicalCaseCount'] = sum(bool(r.get('checks')) for r in math_results)
    out['mathematicalCaseCount']=len(math_results)
    out['verifiedCaseCount']=sum(r['status']=='PASS' for r in math_results)
    if not math_results and out['status']=='PASS': out['status']='UNKNOWN';out['errors'].append('no_mathematical_cases')
    out['caseContract'] = {
        'idFields': list(ID_FIELDS),
        'canonicalField': 'id',
        'aliasField': 'caseId',
        'compatibility': 'id wins when both are present and equal; conflicting values fail; caseId alone is accepted',
        'missingIdCount': missing_ids,
        'conflictCount': conflicts,
        'duplicateIdCount': len(duplicates),
        'aliasOnlyCount': alias_only,
    }
    if duplicates: out['errors'].append('DUPLICATE_CASE_ID')
    if conflicts: out['errors'].append('CASE_ID_CONFLICT')
    if missing_ids: out['errors'].append('MISSING_CASE_ID')
    out['errors'] = list(dict.fromkeys(out['errors']))
    diagnostics = payload.get('_evidenceDiagnostics') or []
    if diagnostics:
        out['evidenceAudit'] = {'skipped': diagnostics, 'scope': 'evidence files without a complete numeric certificate are not turned into math cases'}
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output")
    args = parser.parse_args()
    try:
        payload = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
        payload.setdefault("workspace", str(Path(args.input).resolve().parents[3]))
        evidence = Path(args.input).parent / 'computation-evidence.json'
        if evidence.is_file():
            def normalize_relative(value):
                normalized = Path(str(value).replace("\\", "/")).as_posix()
                while normalized.startswith("./"):
                    normalized = normalized[2:]
                return normalized
            rel = normalize_relative(evidence.resolve().relative_to(Path(payload['workspace']).resolve()))
            existing = payload.get('evidenceFiles', [])
            if not isinstance(existing, list):
                existing = []
            payload['evidenceFiles'] = list(dict.fromkeys(normalize_relative(item) for item in existing + [rel]))
        from modeling_checks import artifact_cases
        if isinstance(payload, dict) and isinstance(payload.get('cases', []), list):
            generated = dict(workspace=payload['workspace'], domainPack=payload.get('domainPack'),
                             cases=payload.get('cases', []) + artifact_cases(payload),
                             _evidenceDiagnostics=payload.get('_evidenceDiagnostics', []))
            Path(args.input).with_name('validation-generated-input.json').write_text(json.dumps(generated, ensure_ascii=False, indent=2), encoding='utf8')
            report_data = validate_cases(generated)
        else:
            report_data = validate_cases(payload)
    except Exception as exc:
        from modeling_checks import aggregate
        report_data = aggregate([], [type(exc).__name__ + ": " + str(exc)])
    text = json.dumps(report_data, ensure_ascii=False, indent=2) + "\n"
    if args.output: Path(args.output).write_text(text, encoding="utf-8")
    print(text, end="")
    return 0 if report_data["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())

