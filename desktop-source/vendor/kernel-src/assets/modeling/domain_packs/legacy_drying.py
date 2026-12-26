"""Experimental drying-material adapters, isolated from the generic modeling core."""
import json
import math


def moving_balance(c):
    import numpy as np
    if c.get('quantity') != 'eulerian_scalar_area':
        return 'REVIEW_REQUIRED', {}
    t = np.asarray(c['time'], float)
    r = np.asarray(c['radius'], float)
    cs = np.asarray(c['surface'], float)
    flux = np.asarray(c['inwardFlux'], float)
    mass = np.asarray(c['integral'], float)
    if len(t) < 2 or not all(a.shape == t.shape and np.isfinite(a).all() for a in (r, cs, flux, mass)) or not np.all(np.diff(t) > 0) or np.any(r <= 0):
        raise ValueError('invalid_balance_series')
    rd = np.asarray(c['radiusRate'], float)
    if rd.shape != t.shape or not np.isfinite(rd).all():
        raise ValueError('invalid_radius_rate')
    integrand = r * flux + r * rd * cs
    boundary = float(np.trapezoid(integrand, t))
    delta = float(mass[-1] - mass[0])
    residual = delta - boundary
    scale = max(abs(delta), float(np.trapezoid(abs(integrand), t)), 1e-30)
    error = abs(residual) / scale
    status = 'PASS' if abs(residual) <= c.get('absoluteTolerance', 0) + c.get('relativeTolerance', 1e-6) * scale else 'FAIL'
    return status, dict(residual=residual, relativeError=error, transportTerm='R*flux + R*Rdot*Cs')


def dry_basis_moving_balance(c):
    """Recompute dry-basis material-coordinate inventory and surface-flux closure."""
    import numpy as np
    t = np.asarray(c['time'], float)
    radius = np.asarray(c['radius'], float)
    xi = np.asarray(c['xi'], float)
    profiles = np.asarray(c['profiles'], float)
    surface_flux = np.asarray(c['surfaceFlux'], float)
    if t.ndim != 1 or xi.ndim != 1 or t.size < 2 or xi.size < 2 or profiles.ndim != 2:
        raise ValueError('invalid_dry_basis_shapes')
    if profiles.shape != (t.size, xi.size) or surface_flux.shape != t.shape:
        raise ValueError('invalid_dry_basis_shapes')
    if not all(np.isfinite(a).all() for a in (t, radius, xi, profiles, surface_flux)):
        raise ValueError('invalid_dry_basis_values')
    if np.any(np.diff(t) <= 0) or np.any(np.diff(xi) <= 0) or xi[0] != 0 or xi[-1] != 1:
        raise ValueError('invalid_dry_basis_coordinates')
    if np.any(radius <= 0):
        raise ValueError('invalid_dry_basis_radius')
    inventory = np.trapezoid(profiles * xi[None, :], xi, axis=1)
    flux_rate = surface_flux / radius
    transport = float(np.trapezoid(flux_rate, t))
    delta_inventory = float(inventory[-1] - inventory[0])
    residual = delta_inventory - transport
    scale = max(abs(delta_inventory), float(np.trapezoid(np.abs(flux_rate), t)), 1e-30)
    relative_error = abs(residual) / scale
    absolute_tolerance = float(c.get('absoluteTolerance', 0))
    relative_tolerance = float(c.get('relativeTolerance', 1e-6))
    if absolute_tolerance < 0 or relative_tolerance < 0:
        raise ValueError('invalid_dry_basis_tolerance')
    status = 'PASS' if abs(residual) <= absolute_tolerance + relative_tolerance * scale else 'FAIL'
    return status, dict(
        residual=residual,
        relativeError=relative_error,
        inventoryStart=float(inventory[0]),
        inventoryEnd=float(inventory[-1]),
        inventoryChange=delta_inventory,
        boundaryTransport=transport,
        coordinates=dict(concentration='C=m_w/m_d', spatial='xi=r/R'),
        closure='d(integral(C*xi*dxi))/dt = surfaceFlux/R',
    )


def radial_profile_consistency(c, payload):
    """Compare workbook radial headers and values with solver physical coordinates."""
    import numpy as np
    from openpyxl import load_workbook
    from modeling_checks import source_path

    p = source_path(payload['workspace'], c['source'])
    coordinates = np.asarray(c['sourceCoordinates'], float)
    values = np.asarray(c['sourceValues'], float)
    tolerance = float(c.get('absoluteTolerance', 1e-12))
    if coordinates.ndim != 1 or values.ndim != 1 or coordinates.size < 1 or coordinates.shape != values.shape:
        raise ValueError('invalid_radial_source')
    if not np.isfinite(coordinates).all() or not np.isfinite(values).all() or tolerance < 0:
        raise ValueError('invalid_radial_source')
    wb = load_workbook(p, read_only=True, data_only=True)
    try:
        ws = wb[c['sheet']]
        header_row = int(c.get('headerRow', 1))
        row = c.get('row', 2)
        row = int(ws.max_row if row == 'last' else row)
        header = list(next(ws.iter_rows(min_row=header_row, max_row=header_row, values_only=True), ()))
        actual_row = list(next(ws.iter_rows(min_row=row, max_row=row, values_only=True), ()))
        while header and header[-1] is None:
            header.pop()
        while actual_row and actual_row[-1] is None:
            actual_row.pop()
        actual_coordinates = np.asarray(header[1:], float)
        actual_values = np.asarray(actual_row[1:], float)
        coordinates_match = actual_coordinates.shape == coordinates.shape and bool(np.allclose(actual_coordinates, coordinates, rtol=0, atol=tolerance))
        values_match = actual_values.shape == values.shape and bool(np.allclose(actual_values, values, rtol=0, atol=tolerance))
        status = 'PASS' if coordinates_match and values_match else 'FAIL'
        details = dict(
            sheet=c['sheet'], row=row, coordinateUnit=c.get('coordinateUnit'),
            expectedCoordinates=coordinates.tolist(), actualCoordinates=actual_coordinates.tolist(),
            expectedValues=values.tolist(), actualValues=actual_values.tolist(),
            coordinatesMatch=coordinates_match, valuesMatch=values_match,
        )
        errors = [] if status == 'PASS' else ['radial_profile_mismatch']
        return dict(id=c.get('id', ''), type=c.get('type'), status=status,
                    checks=['radial_physical_coordinates', 'radial_values_consistent'],
                    errors=errors, details=details)
    finally:
        wb.close()


def physical_closure(c, payload):
    from modeling_checks import source_path

    p = source_path(payload['workspace'], c['source'])
    if not p.is_file():
        return dict(id=c.get('id', ''), type=c.get('type'), status='REVIEW_REQUIRED', checks=[],
                    errors=['physical_closure_evidence_missing'], details={'source': c['source']})
    d = json.loads(p.read_text(encoding='utf-8-sig'))
    required = ('dryBasisDefinition', 'densityInterpretation', 'residual', 'absoluteTolerance')
    status = 'PASS' if all(k in d for k in required) and bool(d.get('densityInterpretation')) else 'REVIEW_REQUIRED'
    checks = ['density_interpretation', 'dry_basis_definition', 'residual'] if status == 'PASS' else []
    details = {k: d.get(k) for k in required}
    return dict(id=c.get('id', ''), type=c.get('type'), status=status, checks=checks, errors=[], details=details)


def dispatch(c, payload):
    kind = c.get('type')
    if kind == 'moving_balance':
        status, details = moving_balance(c)
        return dict(id=c.get('id', ''), type=kind, status=status, checks=['reynolds_transport'] if status != 'REVIEW_REQUIRED' else [], errors=[], details=details)
    if kind == 'dry_basis_moving_balance':
        status, details = dry_basis_moving_balance(c)
        return dict(id=c.get('id', ''), type=kind, status=status, checks=['dry_basis_inventory', 'surface_flux_closure'], errors=[], details=details)
    if kind == 'radial_profile_consistency':
        return radial_profile_consistency(c, payload)
    if kind == 'physical_closure':
        return physical_closure(c, payload)
    raise ValueError('unsupported_domain_case_type')
