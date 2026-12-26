"""Local linear, integer, mixed-integer and convex quadratic optimization."""
from __future__ import annotations

import math

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, linprog, milp, minimize

from .common import finite, result


TOL = 1e-7


def _variables(spec):
    items = spec.get("variables")
    if not isinstance(items, list) or not items:
        raise ValueError("variables_must_be_nonempty_array")
    variables = []
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            item = {"id": f"x{index + 1}", "lower": 0, "upper": None}
        variables.append({
            "id": str(item.get("id") or f"x{index + 1}"),
            "lower": float(item.get("lower", 0)) if item.get("lower") is not None else None,
            "upper": float(item.get("upper")) if item.get("upper") is not None else None,
            "integer": item.get("integer") is True,
        })
    return variables


def _constraint_system(constraints, n):
    a_ub, b_ub, a_eq, b_eq = [], [], [], []
    normalized = []
    for index, item in enumerate(constraints or []):
        coefficients = [float(x) for x in item.get("coefficients", [])]
        if len(coefficients) != n or not all(finite(x) for x in coefficients):
            raise ValueError(f"constraint_{index}_dimension_invalid")
        sense = item.get("sense", "<=")
        rhs = float(item.get("rhs"))
        if sense == "<=":
            a_ub.append(coefficients); b_ub.append(rhs)
        elif sense == ">=":
            a_ub.append([-x for x in coefficients]); b_ub.append(-rhs)
        elif sense == "=":
            a_eq.append(coefficients); b_eq.append(rhs)
        else:
            raise ValueError(f"constraint_{index}_sense_invalid")
        normalized.append({
            "id": str(item.get("id") or f"c{index + 1}"),
            "coefficients": coefficients,
            "sense": sense,
            "rhs": rhs,
        })
    return normalized, (a_ub or None), (b_ub or None), (a_eq or None), (b_eq or None)


def _bound_pairs(variables):
    pairs = []
    for item in variables:
        lower, upper = item["lower"], item["upper"]
        if lower is not None and upper is not None and lower > upper:
            raise ValueError("variable_bounds_invalid")
        pairs.append((lower, upper))
    return pairs


def _milp_bounds(variables):
    pairs = _bound_pairs(variables)
    lower = np.asarray([-np.inf if lo is None else float(lo) for lo, _ in pairs], dtype=float)
    upper = np.asarray([np.inf if hi is None else float(hi) for _, hi in pairs], dtype=float)
    return Bounds(lower, upper)


def _solve_linear(c, variables, constraints, maximize=False, integer=False):
    normalized, a_ub, b_ub, a_eq, b_eq = _constraint_system(constraints, len(variables))
    objective = np.asarray(c, dtype=float)
    sign = -1.0 if maximize else 1.0
    if integer or any(v["integer"] for v in variables):
        constraints_list = []
        if a_ub is not None:
            constraints_list.append(LinearConstraint(np.asarray(a_ub), -np.inf, np.asarray(b_ub)))
        if a_eq is not None:
            constraints_list.append(LinearConstraint(np.asarray(a_eq), np.asarray(b_eq), np.asarray(b_eq)))
        response = milp(
            c=sign * objective,
            integrality=np.asarray([1 if v["integer"] else 0 for v in variables]),
            bounds=_milp_bounds(variables),
            constraints=constraints_list,
            options={"disp": False},
        )
        x = response.x
        solver = "scipy.optimize.milp"
        gap = getattr(response, "mip_gap", None)
        success = response.success
        message = response.message
        solver_status = int(getattr(response, "status", -1))
    else:
        response = linprog(
            sign * objective,
            A_ub=np.asarray(a_ub) if a_ub is not None else None,
            b_ub=np.asarray(b_ub) if b_ub is not None else None,
            A_eq=np.asarray(a_eq) if a_eq is not None else None,
            b_eq=np.asarray(b_eq) if b_eq is not None else None,
            bounds=_bound_pairs(variables),
            method="highs",
        )
        x = response.x
        solver = "scipy.optimize.linprog[highs]"
        gap = 0.0 if response.success else None
        success = response.success
        message = response.message
        solver_status = int(getattr(response, "status", -1))
    return {
        "success": bool(success),
        "x": [float(v) for v in x] if x is not None else None,
        "objective": float(np.dot(objective, x)) if x is not None else None,
        "solver": solver,
        "message": str(message),
        "solverStatus": solver_status,
        "optimalityGap": None if gap is None else float(gap),
        "constraints": normalized,
    }


def _solve_quadratic(spec, variables, constraints):
    c = np.asarray([float(x) for x in spec.get("objective", {}).get("coefficients", [])], dtype=float)
    if c.size != len(variables):
        raise ValueError("objective_dimension_invalid")
    q_raw = spec.get("objective", {}).get("quadratic", [])
    q = np.asarray(q_raw, dtype=float)
    if q.shape != (len(variables), len(variables)):
        raise ValueError("quadratic_matrix_dimension_invalid")
    q = 0.5 * (q + q.T)
    eigenvalues = np.linalg.eigvalsh(q)
    if np.min(eigenvalues) < -1e-10:
        raise ValueError("quadratic_objective_not_convex")
    sense = str(spec.get("objective", {}).get("sense", "minimize")).lower()
    sign = -1.0 if sense.startswith("max") else 1.0
    normalized, a_ub, b_ub, a_eq, b_eq = _constraint_system(constraints, len(variables))
    scipy_constraints = []
    if a_ub is not None:
        scipy_constraints.append(LinearConstraint(np.asarray(a_ub), -np.inf, np.asarray(b_ub)))
    if a_eq is not None:
        scipy_constraints.append(LinearConstraint(np.asarray(a_eq), np.asarray(b_eq), np.asarray(b_eq)))
    if any(item["integer"] for item in variables):
        raise ValueError("integer_quadratic_unsupported")
    bounds = _bound_pairs(variables)

    def objective(x):
        return float(sign * (0.5 * x @ q @ x + c @ x))

    def jacobian(x):
        return sign * (q @ x + c)

    response = minimize(
        objective,
        np.zeros(len(variables)),
        jac=jacobian,
        bounds=bounds,
        constraints=scipy_constraints,
        method="SLSQP",
        options={"ftol": 1e-10, "maxiter": 2000},
    )
    x = response.x
    return {
        "success": bool(response.success),
        "x": [float(v) for v in x],
        "objective": float(0.5 * x @ q @ x + c @ x),
        "solver": "scipy.optimize.minimize[SLSQP]",
        "message": str(response.message),
        "solverStatus": int(getattr(response, "status", -1)),
        "optimalityGap": None,
        "constraints": normalized,
        "curvatureEigenvalues": [float(x) for x in eigenvalues],
    }


def _check_solution(solved, variables, constraints):
    errors = []
    x = solved.get("x")
    if x is None:
        return ["solver_returned_no_solution"]
    for item, value in zip(variables, x):
        if item["lower"] is not None and value < item["lower"] - 1e-6:
            errors.append(f"lower_bound_violation:{item['id']}")
        if item["upper"] is not None and value > item["upper"] + 1e-6:
            errors.append(f"upper_bound_violation:{item['id']}")
        if item["integer"] and abs(value - round(value)) > 1e-6:
            errors.append(f"integer_violation:{item['id']}")
    for item in constraints:
        lhs = float(np.dot(np.asarray(item["coefficients"]), np.asarray(x)))
        rhs, sense = item["rhs"], item["sense"]
        if sense == "<=" and lhs > rhs + 1e-6:
            errors.append(f"constraint_violation:{item['id']}")
        elif sense == ">=" and lhs < rhs - 1e-6:
            errors.append(f"constraint_violation:{item['id']}")
        elif sense == "=" and abs(lhs - rhs) > 1e-6:
            errors.append(f"constraint_violation:{item['id']}")
    return errors


def _sensitivity(base, spec, variables, constraints, maximize):
    coefficients = [float(x) for x in spec.get("objective", {}).get("coefficients", [])]
    if not coefficients:
        return []
    rows = []
    for index in range(len(coefficients)):
        for factor in (0.9, 1.1):
            changed = list(coefficients)
            changed[index] *= factor
            try:
                trial = _solve_linear(changed, variables, constraints, maximize, spec.get("problemType") in ("integer", "mixed_integer", "milp"))
            except Exception as exc:
                rows.append({"coefficientIndex": index, "factor": factor, "status": "UNKNOWN", "error": str(exc)})
                continue
            rows.append({
                "coefficientIndex": index,
                "factor": factor,
                "status": "PASS" if trial["success"] else "UNKNOWN",
                "objective": trial["objective"],
                "delta": None if trial["objective"] is None or base["objective"] is None else trial["objective"] - base["objective"],
            })
    return rows


def run(spec):
    if not isinstance(spec, dict):
        raise ValueError("spec_not_object")
    problem_type = str(spec.get("problemType", "linear")).lower()
    supported = {"linear", "lp", "integer", "milp", "mixed_integer", "quadratic", "qp"}
    if problem_type not in supported:
        return result(
            "optimization", spec, method=problem_type, status="UNKNOWN",
            errors=["unsupported_problem_type"], checks=[],
            limitations=["本地优化引擎当前覆盖 LP/MILP 与凸二次规划；其他结构不得强行映射。"],
        )
    variables = _variables(spec)
    constraints = spec.get("constraints", [])
    objective = spec.get("objective", {})
    coefficients = [float(x) for x in objective.get("coefficients", [])]
    if len(coefficients) != len(variables) or not all(finite(x) for x in coefficients):
        raise ValueError("objective_dimension_invalid")
    maximize = str(objective.get("sense", "minimize")).lower().startswith("max")
    if problem_type in ("quadratic", "qp"):
        solved = _solve_quadratic(spec, variables, constraints)
    else:
        solved = _solve_linear(
            coefficients, variables, constraints, maximize,
            problem_type in ("integer", "milp", "mixed_integer"),
        )
    errors = _check_solution(solved, variables, constraints)
    checks = ["objective_recomputed", "constraints_checked", "bounds_checked"]
    if any(v["integer"] for v in variables):
        checks.append("integrality_checked")
    sensitivity = _sensitivity(solved, spec, variables, constraints, maximize) if problem_type in ("linear", "lp", "integer", "mixed_integer", "milp") else []
    if solved["success"] and not errors:
        status = "PASS"
    elif solved.get("solverStatus") in (2, 3) and "infeasible" in str(solved.get("message", "")).lower():
        status = "FAIL"
        errors = list(dict.fromkeys([*errors, "problem_infeasible"]))
    else:
        status = "UNKNOWN"
    limitations = [
        "可行性与目标值只证明本地求解器返回解满足已声明模型。",
        "最优性依赖求解器回执；未提供可核对的原始对偶证书时，不构成外部独立证明。",
    ]
    if not sensitivity:
        limitations.append("未执行目标系数敏感性分析。")
    return result(
        "optimization", spec,
        method=problem_type,
        output={
            **solved,
            "sense": "maximize" if maximize else "minimize",
            "sensitivity": sensitivity,
            "violations": errors,
        },
        checks=checks,
        errors=errors,
        warnings=[] if sensitivity else ["sensitivity_not_available"],
        limitations=limitations,
        status=status,
        validation={
            "level": "V1",
            "method": "独立重算目标值、约束残差和变量边界",
            "independentImplementation": False,
            "solverProgramId": "optimization_engine.solve",
            "validationProgramId": "optimization_engine.check",
            "protocol": "self-built",
        },
    )
