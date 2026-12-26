"""Local multi-criteria evaluation: entropy/AHP weights, TOPSIS and sensitivity."""
from __future__ import annotations

import math

import numpy as np

from .common import as_matrix, finite, result


RI = {1: 0.0, 2: 0.0, 3: 0.58, 4: 0.90, 5: 1.12, 6: 1.24, 7: 1.32, 8: 1.41, 9: 1.45, 10: 1.49}


def _directions(spec, width):
    raw = spec.get("directions")
    if raw is None:
        return ["benefit"] * width
    if not isinstance(raw, list) or len(raw) != width:
        raise ValueError("directions_dimension_invalid")
    out = []
    for item in raw:
        value = str(item).lower()
        if value in ("benefit", "positive", "max", "收益", "正向"):
            out.append("benefit")
        elif value in ("cost", "negative", "min", "成本", "负向"):
            out.append("cost")
        else:
            raise ValueError("direction_invalid")
    return out


def _minmax(matrix, directions):
    values = np.asarray(matrix, dtype=float)
    normalized = np.zeros_like(values)
    for column, direction in enumerate(directions):
        low, high = float(np.min(values[:, column])), float(np.max(values[:, column]))
        if high - low <= 1e-12:
            normalized[:, column] = 1.0
        elif direction == "benefit":
            normalized[:, column] = (values[:, column] - low) / (high - low)
        else:
            normalized[:, column] = (high - values[:, column]) / (high - low)
    return normalized


def _entropy_weights(normalized):
    n, m = normalized.shape
    shifted = np.maximum(normalized, 1e-12)
    shares = shifted / shifted.sum(axis=0, keepdims=True)
    k = 1.0 / math.log(n) if n > 1 else 1.0
    entropy = -k * np.sum(shares * np.log(shares), axis=0)
    divergence = np.maximum(0.0, 1.0 - entropy)
    if divergence.sum() <= 1e-12:
        return np.full(m, 1.0 / m), [float(x) for x in entropy]
    return divergence / divergence.sum(), [float(x) for x in entropy]


def _ahp_weights(matrix):
    values = np.asarray(matrix, dtype=float)
    if values.ndim != 2 or values.shape[0] != values.shape[1] or values.shape[0] < 2:
        raise ValueError("ahp_matrix_invalid")
    if np.any(values <= 0):
        raise ValueError("ahp_positive_required")
    eigenvalues, eigenvectors = np.linalg.eig(values)
    index = int(np.argmax(eigenvalues.real))
    lambda_max = float(eigenvalues[index].real)
    vector = np.abs(eigenvectors[:, index].real)
    weights = vector / vector.sum()
    n = values.shape[0]
    consistency_index = (lambda_max - n) / (n - 1) if n > 1 else 0.0
    consistency_ratio = consistency_index / RI.get(n, 1.59) if RI.get(n, 1.59) > 0 else 0.0
    return weights, {"lambdaMax": lambda_max, "consistencyIndex": float(consistency_index), "consistencyRatio": float(consistency_ratio), "acceptable": consistency_ratio <= 0.1}


def _topsis(matrix, weights, directions):
    values = np.asarray(matrix, dtype=float)
    norms = np.sqrt(np.sum(values ** 2, axis=0))
    norms = np.where(norms <= 1e-12, 1.0, norms)
    normalized = values / norms
    weighted = normalized * np.asarray(weights)[None, :]
    ideal = np.zeros(weighted.shape[1])
    anti = np.zeros(weighted.shape[1])
    for column, direction in enumerate(directions):
        if direction == "benefit":
            ideal[column] = np.max(weighted[:, column]); anti[column] = np.min(weighted[:, column])
        else:
            ideal[column] = np.min(weighted[:, column]); anti[column] = np.max(weighted[:, column])
    distance_ideal = np.sqrt(np.sum((weighted - ideal) ** 2, axis=1))
    distance_anti = np.sqrt(np.sum((weighted - anti) ** 2, axis=1))
    denominator = distance_ideal + distance_anti
    closeness = np.divide(distance_anti, denominator, out=np.zeros_like(denominator), where=denominator > 1e-12)
    ranking = list(np.argsort(-closeness, kind="stable"))
    return closeness, ranking, distance_ideal, distance_anti


def _ranking_stability(matrix, weights, directions, labels):
    baseline, baseline_rank, _, _ = _topsis(matrix, weights, directions)
    trials = []
    m = len(weights)
    for index in range(m):
        for factor in (0.9, 1.1):
            changed = np.asarray(weights, dtype=float).copy()
            changed[index] *= factor
            changed = changed / changed.sum()
            scores, ranking, _, _ = _topsis(matrix, changed, directions)
            trials.append({
                "indicator": index,
                "factor": factor,
                "ranking": [labels[i] if labels else i for i in ranking],
                "topObject": labels[ranking[0]] if labels else int(ranking[0]),
                "maxAbsScoreDelta": float(np.max(np.abs(scores - baseline))),
            })
    top_set = {trial["topObject"] for trial in trials}
    return {
        "trials": trials,
        "baselineRanking": [labels[i] if labels else i for i in baseline_rank],
        "topObjectStable": len(top_set) <= 1,
        "distinctTopObjects": len(top_set),
    }


def run(spec):
    if not isinstance(spec, dict):
        raise ValueError("spec_not_object")
    matrix = as_matrix(spec.get("matrix"), "matrix")
    directions = _directions(spec, len(matrix[0]))
    labels = [str(x) for x in spec.get("objectLabels", [])]
    if labels and len(labels) != len(matrix):
        raise ValueError("object_labels_dimension_invalid")
    weighting = str(spec.get("weightingMethod", "entropy")).lower()
    assumptions = spec.get("assumptions", [])
    parameters = spec.get("parameters", {})
    checks, warnings, errors = [], [], []
    details = {}
    normalized = _minmax(matrix, directions)
    if weighting == "entropy":
        weights, entropy = _entropy_weights(normalized)
        details["entropy"] = entropy
        weightSource = "data-derived-entropy"
    elif weighting == "equal":
        weights = np.full(len(directions), 1.0 / len(directions))
        weightSource = "equal"
    elif weighting == "ahp":
        weights, consistency = _ahp_weights(spec.get("ahpMatrix"))
        details["ahp"] = consistency
        weightSource = "modeler-ahp"
        if not consistency["acceptable"]:
            warnings.append("ahp_consistency_ratio_above_0.1")
    elif weighting in ("provided", "given", "custom"):
        raw = spec.get("weights")
        if not isinstance(raw, list) or len(raw) != len(directions):
            raise ValueError("weights_dimension_invalid")
        weights = np.asarray([float(x) for x in raw])
        if np.any(weights < 0) or not np.all(np.isfinite(weights)) or weights.sum() <= 0:
            raise ValueError("weights_invalid")
        weights = weights / weights.sum()
        weightSource = "provided"
    else:
        return result(
            "evaluation", spec, method=weighting, status="UNKNOWN",
            errors=["unsupported_weighting_method"], checks=[],
            limitations=["本地评价引擎覆盖熵权、AHP、等权和显式权重；未知赋权法不得猜测。"],
        )
    scores, ranking, distance_ideal, distance_anti = _topsis(matrix, weights, directions)
    stability = _ranking_stability(matrix, weights, directions, labels)
    if not stability["topObjectStable"]:
        warnings.append("ranking_not_stable_under_weight_perturbation")
    for column in range(len(directions)):
        column_values = np.asarray(matrix, dtype=float)[:, column]
        if np.std(column_values) <= 1e-12:
            warnings.append(f"constant_indicator:{column}")
        if np.max(np.abs(np.corrcoef(np.asarray(matrix, dtype=float), rowvar=False)[column, :])) > 0.98:
            pass
    try:
        correlation = np.corrcoef(np.asarray(matrix, dtype=float), rowvar=False)
        redundant = []
        for i in range(correlation.shape[0]):
            for j in range(i + 1, correlation.shape[1]):
                if finite(correlation[i, j]) and abs(correlation[i, j]) >= 0.98:
                    redundant.append([i, j, float(correlation[i, j])])
        if redundant:
            warnings.append("high_indicator_correlation")
        details["highCorrelationPairs"] = redundant
    except Exception:
        details["highCorrelationPairs"] = []
    checks.extend(["directions_checked", "weights_nonnegative_and_normalized", "topsis_recomputed", "weight_sensitivity", "ranking_stability"])
    status = "FAIL" if errors else "REVIEW_REQUIRED" if warnings else "PASS"
    limitations = [
        "评价结果只在声明指标、标准化方式和权重机制下成立。",
        "数据驱动熵权不是价值中立的客观真值；排序变化必须如实报告。",
    ]
    if weightSource == "modeler-ahp":
        limitations.append("AHP 判断矩阵来自建模者，需领域专家复核其语义。")
    return result(
        "evaluation", spec,
        method="topsis",
        parameters={"weightingMethod": weighting, "weights": [float(x) for x in weights], "weightSource": weightSource},
        output={
            "normalizedMatrix": normalized.tolist(),
            "weights": [float(x) for x in weights],
            "scores": [float(x) for x in scores],
            "ranking": [labels[i] if labels else int(i) for i in ranking],
            "rankingIndex": [int(i) for i in ranking],
            "distanceToIdeal": [float(x) for x in distance_ideal],
            "distanceToAntiIdeal": [float(x) for x in distance_anti],
            "sensitivity": stability,
            "details": details,
        },
        checks=checks,
        errors=errors,
        warnings=warnings,
        limitations=limitations,
        status=status,
        validation={
            "level": "V1",
            "method": "独立复算标准化、权重和 TOPSIS 距离",
            "independentImplementation": False,
            "solverProgramId": "evaluation_engine.run",
            "validationProgramId": "evaluation_engine.check",
            "protocol": "self-built",
        },
    )
