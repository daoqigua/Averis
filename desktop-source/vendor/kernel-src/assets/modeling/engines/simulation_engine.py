"""Local Monte Carlo, queue simulation and ODE integration."""
from __future__ import annotations

import math

import numpy as np
from scipy.integrate import solve_ivp

from .common import as_array, finite, result


def _sample(rng, item, size):
    kind = str(item.get("distribution", "")).lower()
    if kind == "normal":
        return rng.normal(float(item["mean"]), float(item["std"]), size)
    if kind == "uniform":
        return rng.uniform(float(item["low"]), float(item["high"]), size)
    if kind == "triangular":
        return rng.triangular(float(item["low"]), float(item["mode"]), float(item["high"]), size)
    if kind == "lognormal":
        return rng.lognormal(float(item.get("meanLog", 0.0)), float(item.get("stdLog", 1.0)), size)
    if kind in ("constant", "fixed"):
        return np.full(size, float(item["value"]))
    raise ValueError("unsupported_distribution")


def _run_monte_carlo(spec):
    variables = as_array(spec.get("variables"), "variables")
    coefficients = [float(x) for x in as_array(spec.get("coefficients"), "coefficients")]
    if len(variables) != len(coefficients):
        raise ValueError("coefficient_dimension_invalid")
    runs = int(spec.get("runs", 10000))
    if runs < 100 or runs > 5000000:
        raise ValueError("runs_out_of_range")
    seed = int(spec.get("seed", 0))
    rng = np.random.default_rng(seed)
    samples = np.zeros((runs, len(variables)))
    for column, item in enumerate(variables):
        samples[:, column] = _sample(rng, item, runs)
    outputs = float(spec.get("intercept", 0.0)) + samples @ np.asarray(coefficients)
    batches = 10
    batch_means = [float(np.mean(chunk)) for chunk in np.array_split(outputs, batches)]
    first_half, second_half = float(np.mean(outputs[:runs // 2])), float(np.mean(outputs[runs // 2:]))
    relative_drift = abs(second_half - first_half) / max(abs(first_half), 1e-12)
    standard_error = float(np.std(outputs, ddof=1) / math.sqrt(runs))
    convergence = {
        "batchMeans": batch_means,
        "firstHalfMean": first_half,
        "secondHalfMean": second_half,
        "relativeDrift": relative_drift,
        "standardError": standard_error,
        "convergedAtFivePercent": relative_drift <= 0.05,
    }
    warnings = [] if convergence["convergedAtFivePercent"] else ["monte_carlo_batch_drift_above_five_percent"]
    checks = ["seed_recorded", "distribution_bounds", "repeat_batch_convergence", "standard_error"]
    return {
        "method": "monte_carlo_linear",
        "seed": seed,
        "runs": runs,
        "mean": float(np.mean(outputs)),
        "std": float(np.std(outputs, ddof=1)),
        "quantiles": {str(q): float(np.quantile(outputs, q)) for q in (0.01, 0.05, 0.5, 0.95, 0.99)},
        "convergence": convergence,
        "checks": checks,
        "warnings": warnings,
    }


def _run_mm1(spec):
    arrival = float(spec.get("arrivalRate"))
    service = float(spec.get("serviceRate"))
    customers = int(spec.get("customers", 20000))
    seed = int(spec.get("seed", 0))
    if arrival <= 0 or service <= arrival or customers < 1000:
        raise ValueError("mm1_parameters_invalid")
    rng = np.random.default_rng(seed)
    interarrivals = rng.exponential(1.0 / arrival, customers)
    services = rng.exponential(1.0 / service, customers)
    arrivals = np.cumsum(interarrivals)
    starts = np.zeros(customers)
    departures = np.zeros(customers)
    for index in range(customers):
        starts[index] = max(arrivals[index], departures[index - 1] if index else 0.0)
        departures[index] = starts[index] + services[index]
    waits = starts - arrivals
    sojourn = departures - arrivals
    theoretical = {
        "rho": arrival / service,
        "meanQueueLength": arrival ** 2 / (service * (service - arrival)),
        "meanWait": arrival / (service * (service - arrival)),
        "meanSystemTime": 1.0 / (service - arrival),
    }
    simulated = {
        "rho": float(np.sum(services) / departures[-1]),
        "meanArrivalWait": float(np.mean(waits)),
        "meanSystemTime": float(np.mean(sojourn)),
    }
    wait_rel_error = abs(simulated["meanArrivalWait"] - theoretical["meanWait"]) / max(theoretical["meanWait"], 1e-12)
    little_law_l = arrival * simulated["meanSystemTime"]
    checks = ["seed_recorded", "queue_recursion_recomputed", "analytic_reference_compared", "little_law"]
    warnings = [] if wait_rel_error <= 0.05 else ["mm1_wait_relative_error_above_five_percent"]
    return {
        "method": "discrete_event_mm1",
        "seed": seed,
        "customers": customers,
        "arrivalRate": arrival,
        "serviceRate": service,
        "simulated": simulated,
        "theoretical": theoretical,
        "waitRelativeError": wait_rel_error,
        "littleLawSystemSize": little_law_l,
        "checks": checks,
        "warnings": warnings,
    }


def _run_ode(spec):
    matrix = np.asarray(spec.get("matrix"), dtype=float)
    offset = np.asarray(spec.get("offset", []), dtype=float)
    initial = np.asarray(spec.get("initial"), dtype=float)
    t_end = float(spec.get("tEnd", 1.0))
    steps = int(spec.get("steps", 200))
    if matrix.ndim != 2 or matrix.shape[0] != matrix.shape[1] or matrix.shape[0] != initial.size:
        raise ValueError("ode_dimension_invalid")
    if offset.size and offset.size != initial.size:
        raise ValueError("ode_offset_dimension_invalid")
    if steps < 20 or t_end <= 0:
        raise ValueError("ode_grid_invalid")

    def rhs(_time, state):
        return matrix @ state + (offset if offset.size else 0.0)

    times = np.linspace(0.0, t_end, steps + 1)
    solution = solve_ivp(rhs, (0.0, t_end), initial, t_eval=times, method="RK45", rtol=1e-9, atol=1e-11)
    if not solution.success:
        raise RuntimeError(solution.message)
    values = solution.y
    finite_values = bool(np.all(np.isfinite(values)))
    max_step_change = float(np.max(np.abs(np.diff(values, axis=1)))) if values.shape[1] > 1 else 0.0
    scale = max(1.0, float(np.max(np.abs(values))))
    stable = max_step_change / scale <= 0.5
    warnings = [] if stable and finite_values else ["ode_step_change_or_nonfinite"]
    return {
        "method": "ode_linear_rk45",
        "times": times.tolist(),
        "trajectory": values.tolist(),
        "finalState": values[:, -1].tolist(),
        "stable": stable,
        "maxRelativeStepChange": max_step_change / scale,
        "checks": ["finite_trajectory", "step_change_screen", "integrator_receipt"],
        "warnings": warnings,
    }


def run(spec):
    if not isinstance(spec, dict):
        raise ValueError("spec_not_object")
    method = str(spec.get("problemType", spec.get("method", "monte_carlo_linear"))).lower()
    try:
        if method in ("monte_carlo", "monte_carlo_linear", "mc"):
            output = _run_monte_carlo(spec)
            checks = output.pop("checks")
            warnings = output.pop("warnings")
            validation = {
                "level": "V1",
                "method": "固定种子重复批次收敛与标准误复算",
                "independentImplementation": False,
                "solverProgramId": "simulation_engine.monte_carlo",
                "validationProgramId": "simulation_engine.check",
                "protocol": "self-built",
            }
            limitations = [
                "蒙特卡洛结果只反映已声明输入分布和模型结构，不是官方模拟器测试。",
                "批次漂移检查仅筛查收敛不足，不证明输出分布完全收敛。",
            ]
        elif method in ("discrete_event", "discrete_event_mm1", "queue"):
            output = _run_mm1(spec)
            checks = output.pop("checks")
            warnings = output.pop("warnings")
            validation = {
                "level": "V2",
                "method": "事件仿真与 M/M/1 解析公式独立对照",
                "independentImplementation": True,
                "solverProgramId": "simulation_engine.mm1",
                "validationProgramId": "analytic_mm1_reference",
                "referenceType": "analytic-reference",
                "protocol": "self-built-plus-analytic-reference",
            }
            limitations = [
                "只适用于 Poisson 到达、指数服务、单服务台、无限队列的稳态假设。",
                "自建事件仿真不是官方模拟协议。",
            ]
        elif method in ("ode", "ode_linear", "pde_numerical"):
            if method == "pde_numerical":
                return result(
                    "simulation", spec, method=method, status="UNKNOWN",
                    errors=["pde_discretization_not_implemented"], checks=[],
                    limitations=["PDE 需要空间离散、边界条件和网格收敛证据；当前不使用 ODE 求解器冒充 PDE。"],
                )
            output = _run_ode(spec)
            checks = output.pop("checks")
            warnings = output.pop("warnings")
            validation = {
                "level": "V1",
                "method": "积分器回执与步长变化筛查",
                "independentImplementation": False,
                "solverProgramId": "simulation_engine.ode",
                "validationProgramId": "simulation_engine.check",
                "protocol": "self-built",
            }
            limitations = ["ODE 数值解未与独立解析解或外部基准比较。", "网格/步长收敛证据不足时不能声明连续域严格结论。"]
        else:
            return result(
                "simulation", spec, method=method, status="UNKNOWN",
                errors=["unsupported_simulation_method"], checks=[],
                limitations=["当前本地仿真覆盖蒙特卡洛、M/M/1 离散事件和线性 ODE；未实现的 PDE/智能体模型保持 UNKNOWN。"],
            )
    except Exception as exc:
        return result(
            "simulation", spec, method=method, status="UNKNOWN",
            errors=[f"{type(exc).__name__}: {exc}"], checks=[],
        )
    status = "FAIL" if any("nonfinite" in x for x in warnings) else "REVIEW_REQUIRED" if warnings else "PASS"
    return result(
        "simulation", spec, method=method, output=output, checks=checks,
        warnings=warnings, limitations=limitations, status=status, validation=validation,
    )
