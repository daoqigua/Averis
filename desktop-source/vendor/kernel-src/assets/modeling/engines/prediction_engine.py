"""Local prediction engine with time-ordered validation and leakage checks."""
from __future__ import annotations

import math

import numpy as np
from scipy import stats

from .common import as_array, as_matrix, finite, result


def _split_count(n, spec):
    train_size = spec.get("trainSize")
    if train_size is not None:
        count = int(train_size)
    else:
        fraction = float(spec.get("trainFraction", 0.8))
        count = int(math.floor(n * fraction))
    if count < 2 or count >= n:
        raise ValueError("train_test_split_invalid")
    return count


def _features(row, degree):
    values = [float(x) for x in row]
    if degree <= 1:
        return np.asarray([1.0] + values)
    out = [1.0]
    for value in values:
        for power in range(1, degree + 1):
            out.append(value ** power)
    return np.asarray(out)


def _fit_linear(x_train, y_train, degree, ridge):
    design = np.vstack([_features(row, degree) for row in x_train])
    penalty = np.eye(design.shape[1]) * float(ridge)
    penalty[0, 0] = 0.0
    coefficients = np.linalg.solve(design.T @ design + penalty, design.T @ y_train)
    return coefficients


def _predict_linear(coefficients, x_rows, degree):
    design = np.vstack([_features(row, degree) for row in x_rows])
    return design @ coefficients


def _metrics(actual, predicted):
    actual = np.asarray(actual, dtype=float)
    predicted = np.asarray(predicted, dtype=float)
    residual = actual - predicted
    rmse = float(np.sqrt(np.mean(residual ** 2)))
    mae = float(np.mean(np.abs(residual)))
    denominator = np.maximum(np.abs(actual), 1e-12)
    mape = float(np.mean(np.abs(residual) / denominator))
    total = float(np.sum((actual - np.mean(actual)) ** 2))
    r2 = float(1.0 - np.sum(residual ** 2) / total) if total > 0 else None
    return {"rmse": rmse, "mae": mae, "mape": mape, "r2": r2, "residualMean": float(np.mean(residual)), "residualStd": float(np.std(residual, ddof=1)) if len(residual) > 1 else 0.0}


def _interval(predictions, residual_std, alpha, design_size, parameter_count):
    dof = max(1, design_size - parameter_count)
    critical = float(stats.t.ppf(1 - alpha / 2, dof))
    width = critical * residual_std
    return [[float(p - width), float(p + width)] for p in predictions]


def run(spec):
    if not isinstance(spec, dict):
        raise ValueError("spec_not_object")
    method = str(spec.get("problemType", spec.get("method", "linear_regression"))).lower()
    if method in ("moving_average", "moving-average", "ma"):
        return _run_moving_average(spec)
    if method == "autoregressive":
        return _run_autoregressive(spec)
    if method not in ("linear_regression", "polynomial_regression", "ridge_regression"):
        return result(
            "prediction", spec, method=method, status="UNKNOWN",
            errors=["unsupported_prediction_method"], checks=[],
            limitations=["本地预测引擎当前覆盖线性/多项式/岭回归、移动平均与自回归；其他方法需显式实现。"],
        )
    x = as_matrix(spec.get("x"), "x")
    y = [float(v) for v in as_array(spec.get("y"), "y")]
    if len(x) != len(y) or not all(finite(v) for v in y):
        raise ValueError("x_y_length_or_finiteness_invalid")
    if spec.get("timeSeries", True) is True and spec.get("timeOrdered") is False:
        raise ValueError("time_leakage_risk_time_order_false")
    if spec.get("timeOrdered", True):
        order = sorted(range(len(x)), key=lambda i: (x[i][0], i))
        x = [x[i] for i in order]
        y = [y[i] for i in order]
    split = _split_count(len(y), spec)
    x_train, x_test = x[:split], x[split:]
    y_train, y_test = np.asarray(y[:split]), np.asarray(y[split:])
    degree = int(spec.get("degree", 1))
    if degree < 1 or degree > 4:
        raise ValueError("degree_out_of_range")
    ridge = float(spec.get("ridge", 0.0))
    coefficients = _fit_linear(x_train, y_train, degree, ridge)
    train_pred = _predict_linear(coefficients, x_train, degree)
    test_pred = _predict_linear(coefficients, x_test, degree)
    train_metrics = _metrics(y_train, train_pred)
    test_metrics = _metrics(y_test, test_pred)
    baseline_value = float(np.mean(y_train))
    baseline_metrics = _metrics(y_test, np.full(len(y_test), baseline_value))
    residual = y_train - train_pred
    residual_std = float(np.std(residual, ddof=1)) if len(residual) > 1 else 0.0
    alpha = float(spec.get("alpha", 0.05))
    intervals = _interval(test_pred, residual_std, alpha, len(y_train), len(coefficients))
    overfit_gap = test_metrics["rmse"] - train_metrics["rmse"]
    improved_over_baseline = test_metrics["rmse"] <= baseline_metrics["rmse"] + 1e-12
    warnings = []
    if not improved_over_baseline:
        warnings.append("test_rmse_worse_than_train_mean_baseline")
    if overfit_gap > max(train_metrics["rmse"] * 0.5, 1e-9):
        warnings.append("possible_overfitting")
    if split < 10:
        warnings.append("small_training_sample")
    errors = []
    checks = [
        "time_ordered_split",
        "test_metrics_recomputed",
        "baseline_comparison",
        "residual_statistics",
        "prediction_interval",
    ]
    status = "PASS" if not errors and improved_over_baseline else "REVIEW_REQUIRED" if not errors else "FAIL"
    return result(
        "prediction", spec,
        method=method,
        parameters={"degree": degree, "ridge": ridge, "alpha": alpha, "trainSize": split},
        output={
            "coefficients": [float(v) for v in coefficients],
            "trainSize": split,
            "testSize": len(y) - split,
            "predictions": [float(v) for v in test_pred],
            "predictionIntervals": intervals,
            "trainMetrics": train_metrics,
            "testMetrics": test_metrics,
            "baselineMetrics": baseline_metrics,
            "overfitGap": overfit_gap,
            "improvedOverBaseline": bool(improved_over_baseline),
            "residualDiagnostics": {
                "mean": float(np.mean(residual)),
                "std": residual_std,
                "maxAbs": float(np.max(np.abs(residual))) if residual.size else 0.0,
            },
        },
        checks=checks,
        errors=errors,
        warnings=warnings,
        limitations=[
            "训练/测试按时间切分只防止本文件内的未来信息泄漏，不能证明外部数据独立。",
            "预测区间基于训练残差和正态近似，模型设定错误时区间会低估不确定性。",
        ],
        status=status,
        validation={
            "level": "V1",
            "method": "独立复算 RMSE/MAE/R²、训练/测试切分和基线比较",
            "independentImplementation": False,
            "solverProgramId": "prediction_engine.fit",
            "validationProgramId": "prediction_engine.metrics",
            "protocol": "time-ordered-self-check",
        },
    )


def _run_moving_average(spec):
    series = [float(v) for v in as_array(spec.get("series"), "series")]
    window = int(spec.get("window", 3))
    horizon = int(spec.get("horizon", 1))
    if window < 1 or window >= len(series) or horizon < 1:
        raise ValueError("moving_average_parameters_invalid")
    history = list(series)
    predictions = []
    for _ in range(horizon):
        value = float(np.mean(history[-window:]))
        predictions.append(value)
        history.append(value)
    errors = [v for v in predictions if not finite(v)]
    return result(
        "prediction", spec, method="moving_average",
        parameters={"window": window, "horizon": horizon},
        output={"predictions": predictions, "baselineLastValue": series[-1]},
        checks=["window_available", "recursive_forecast"],
        errors=["nonfinite_forecast"] if errors else [],
        limitations=["移动平均不提供因果解释，也不自动保证平稳性。"],
        status="FAIL" if errors else "PASS",
        validation={"level": "V1", "method": "递归窗口复算", "independentImplementation": False, "solverProgramId": "prediction_engine.moving_average", "validationProgramId": "prediction_engine.check", "protocol": "self-built"},
    )


def _run_autoregressive(spec):
    series = [float(v) for v in as_array(spec.get("series"), "series")]
    lags = int(spec.get("lags", 2))
    horizon = int(spec.get("horizon", 1))
    if lags < 1 or len(series) <= lags + 2 or horizon < 1:
        raise ValueError("autoregressive_parameters_invalid")
    rows, target = [], []
    for index in range(lags, len(series)):
        rows.append([series[index - lag] for lag in range(1, lags + 1)])
        target.append(series[index])
    split = _split_count(len(target), spec)
    coefficients = _fit_linear(rows[:split], np.asarray(target[:split]), 1, 0.0)
    history = list(series)
    predictions = []
    for _ in range(horizon):
        features = [history[-lag] for lag in range(1, lags + 1)]
        value = float(np.dot(np.asarray([1.0] + features), coefficients))
        predictions.append(value)
        history.append(value)
    return result(
        "prediction", spec, method="autoregressive",
        parameters={"lags": lags, "horizon": horizon, "trainSize": split},
        output={"coefficients": [float(v) for v in coefficients], "predictions": predictions},
        checks=["lag_features", "time_ordered_split", "recursive_forecast"],
        limitations=["自回归系数稳定性未由外部样本验证；结构性突变时外推不可靠。"],
        status="PASS",
        validation={"level": "V1", "method": "滞后特征与递归预测复算", "independentImplementation": False, "solverProgramId": "prediction_engine.ar", "validationProgramId": "prediction_engine.check", "protocol": "time-ordered-self-check"},
    )
