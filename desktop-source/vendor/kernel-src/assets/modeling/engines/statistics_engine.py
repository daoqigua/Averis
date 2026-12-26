"""Local descriptive statistics, hypothesis tests and correlation analysis."""
from __future__ import annotations

import math

import numpy as np
from scipy import stats

from .common import as_array, finite, result


def _numeric(values, name):
    if not isinstance(values, list) or not values:
        raise ValueError(f"{name}_must_be_nonempty_array")
    out = np.asarray([float(x) for x in values], dtype=float)
    if not np.all(np.isfinite(out)):
        raise ValueError(f"{name}_nonfinite")
    if out.size < 2:
        raise ValueError(f"{name}_too_small")
    return out


def _descriptive(values):
    return {
        "count": int(values.size),
        "mean": float(np.mean(values)),
        "std": float(np.std(values, ddof=1)),
        "median": float(np.median(values)),
        "min": float(np.min(values)),
        "max": float(np.max(values)),
        "q25": float(np.quantile(values, 0.25)),
        "q75": float(np.quantile(values, 0.75)),
        "skewness": float(stats.skew(values, bias=False)) if values.size > 2 else None,
        "kurtosis": float(stats.kurtosis(values, bias=False)) if values.size > 3 else None,
    }


def _mean_ci(values, confidence=0.95):
    n = values.size
    mean = float(np.mean(values))
    standard_error = float(np.std(values, ddof=1) / math.sqrt(n))
    critical = float(stats.t.ppf((1 + confidence) / 2, n - 1))
    return [mean - critical * standard_error, mean + critical * standard_error], standard_error


def _normality(values):
    if values.size < 3:
        return {"status": "UNKNOWN", "reason": "sample_too_small", "pValue": None}
    if values.size > 5000:
        return {"status": "UNKNOWN", "reason": "sample_too_large_for_shapiro", "pValue": None}
    statistic, p_value = stats.shapiro(values)
    return {
        "status": "PASS" if p_value >= 0.05 else "REVIEW_REQUIRED",
        "test": "Shapiro-Wilk",
        "statistic": float(statistic),
        "pValue": float(p_value),
        "reason": None if p_value >= 0.05 else "normality_not_supported_at_0.05",
    }


def _run_one_sample(spec):
    values = _numeric(spec.get("sample"), "sample")
    null_mean = float(spec.get("nullMean", 0.0))
    alpha = float(spec.get("alpha", 0.05))
    alternative = str(spec.get("alternative", "two-sided"))
    test = stats.ttest_1samp(values, null_mean, alternative=alternative)
    ci, standard_error = _mean_ci(values, 1 - alpha)
    effect = (float(np.mean(values)) - null_mean) / float(np.std(values, ddof=1))
    normality = _normality(values)
    warnings = []
    if values.size < 30:
        warnings.append("small_sample_normal_approximation")
    if normality["status"] == "REVIEW_REQUIRED":
        warnings.append("normality_not_supported")
    return {
        "method": "one_sample_t",
        "descriptive": _descriptive(values),
        "statistic": float(test.statistic),
        "pValue": float(test.pvalue),
        "degreesOfFreedom": int(values.size - 1),
        "confidenceInterval": ci,
        "standardError": standard_error,
        "effectSizeCohenD": effect,
        "nullMean": null_mean,
        "alpha": alpha,
        "alternative": alternative,
        "normality": normality,
        "significant": bool(test.pvalue < alpha),
        "warnings": warnings,
    }


def _run_two_sample(spec):
    first = _numeric(spec.get("sampleA"), "sampleA")
    second = _numeric(spec.get("sampleB"), "sampleB")
    alpha = float(spec.get("alpha", 0.05))
    equal_var = spec.get("equalVariance") is True
    test = stats.ttest_ind(first, second, equal_var=equal_var, alternative=str(spec.get("alternative", "two-sided")))
    diff = float(np.mean(first) - np.mean(second))
    sp = math.sqrt(((first.size - 1) * np.var(first, ddof=1) + (second.size - 1) * np.var(second, ddof=1)) / max(1, first.size + second.size - 2))
    effect = diff / sp if sp > 0 else None
    warnings = []
    if first.size < 30 or second.size < 30:
        warnings.append("small_sample_normal_approximation")
    return {
        "method": "two_sample_t",
        "descriptiveA": _descriptive(first),
        "descriptiveB": _descriptive(second),
        "meanDifference": diff,
        "statistic": float(test.statistic),
        "pValue": float(test.pvalue),
        "degreesOfFreedom": float(test.df),
        "effectSizeCohenD": effect,
        "alpha": alpha,
        "equalVariance": equal_var,
        "significant": bool(test.pvalue < alpha),
        "warnings": warnings,
    }


def _run_correlation(spec):
    x = _numeric(spec.get("x"), "x")
    y = _numeric(spec.get("y"), "y")
    if x.size != y.size:
        raise ValueError("x_y_length_mismatch")
    method = str(spec.get("correlationMethod", "pearson")).lower()
    if method == "spearman":
        value = stats.spearmanr(x, y)
        coefficient, p_value = value.statistic, value.pvalue
    elif method == "kendall":
        value = stats.kendalltau(x, y)
        coefficient, p_value = value.statistic, value.pvalue
    else:
        value = stats.pearsonr(x, y)
        coefficient, p_value = value.statistic, value.pvalue
    return {
        "method": method + "_correlation",
        "coefficient": float(coefficient),
        "pValue": float(p_value),
        "sampleSize": int(x.size),
        "significant": bool(p_value < float(spec.get("alpha", 0.05))),
        "warnings": ["correlation_does_not_imply_causation"],
    }


def run(spec):
    if not isinstance(spec, dict):
        raise ValueError("spec_not_object")
    method = str(spec.get("problemType", spec.get("method", "one_sample_t"))).lower()
    if method in ("descriptive", "description"):
        values = _numeric(spec.get("sample"), "sample")
        output = {"method": "descriptive", "descriptive": _descriptive(values)}
        checks = ["sample_checked", "descriptive_recomputed"]
    elif method in ("one_sample_t", "t_test", "one-sample-t"):
        output = _run_one_sample(spec)
        checks = ["sample_checked", "t_statistic", "confidence_interval", "effect_size", "normality_screen"]
    elif method in ("two_sample_t", "two-sample-t"):
        output = _run_two_sample(spec)
        checks = ["samples_checked", "t_statistic", "effect_size", "variance_assumption_recorded"]
    elif method in ("correlation", "pearson", "spearman", "kendall"):
        if "correlationMethod" not in spec:
            spec = {**spec, "correlationMethod": method}
        output = _run_correlation(spec)
        checks = ["paired_length", "correlation_coefficient", "p_value"]
    else:
        return result(
            "statistics", spec, method=method, status="UNKNOWN",
            errors=["unsupported_statistical_method"], checks=[],
            limitations=["本地统计引擎当前覆盖描述统计、单/双样本 t 检验和相关系数；其他推断需显式实现。"],
        )
    warnings = list(output.pop("warnings", []))
    if method in ("descriptive", "description") and output["descriptive"]["count"] < 30:
        warnings.append("small_sample")
    limitations = [
        "统计显著性不等于实际重要性；结论只适用于已声明的总体、抽样机制和模型假设。",
        "未校正多重比较；同时检验多个假设时需另行控制错误率。",
    ]
    status = "REVIEW_REQUIRED" if warnings else "PASS"
    return result(
        "statistics", spec,
        method=method,
        output=output,
        checks=checks,
        warnings=warnings,
        limitations=limitations,
        status=status,
        validation={
            "level": "V1",
            "method": "独立复算统计量、置信区间和假设筛查",
            "independentImplementation": False,
            "solverProgramId": "statistics_engine.run",
            "validationProgramId": "statistics_engine.check",
            "protocol": "self-built",
        },
    )
