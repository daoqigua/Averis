'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');

const ENGINES = Object.freeze({
  optimization: {
    id: 'optimization',
    label: '优化模型引擎',
    problemTypes: ['linear', 'integer', 'mixed_integer', 'quadratic'],
    entry: path.resolve(__dirname, '../../../assets/modeling/engines/engine_cli.py'),
  },
  prediction: {
    id: 'prediction',
    label: '预测模型引擎',
    problemTypes: ['linear_regression', 'polynomial_regression', 'ridge_regression', 'moving_average', 'autoregressive'],
    entry: path.resolve(__dirname, '../../../assets/modeling/engines/engine_cli.py'),
  },
  evaluation: {
    id: 'evaluation',
    label: '评价与决策模型引擎',
    problemTypes: ['entropy', 'ahp', 'equal', 'provided', 'topsis'],
    entry: path.resolve(__dirname, '../../../assets/modeling/engines/engine_cli.py'),
  },
  statistics: {
    id: 'statistics',
    label: '统计模型引擎',
    problemTypes: ['descriptive', 'one_sample_t', 'two_sample_t', 'correlation'],
    entry: path.resolve(__dirname, '../../../assets/modeling/engines/engine_cli.py'),
  },
  simulation: {
    id: 'simulation',
    label: '仿真模型引擎',
    problemTypes: ['monte_carlo_linear', 'discrete_event_mm1', 'ode_linear'],
    entry: path.resolve(__dirname, '../../../assets/modeling/engines/engine_cli.py'),
  },
});

function listProfessionalEngines() {
  return Object.values(ENGINES).map(item => ({
    id: item.id,
    label: item.label,
    problemTypes: item.problemTypes.slice(),
    aiCalls: 0,
    networkCalls: 0,
  }));
}

function createProfessionalSolverRegistry(registryFactory) {
  const adapters = Object.values(ENGINES).map(item => ({
    id: 'local-' + item.id,
    family: item.id,
    kind: 'local-python',
    entry: item.entry,
    problemTypes: item.problemTypes.slice(),
    async solve(spec, options = {}) {
      if (!options.inputPath) throw new Error('PROFESSIONAL_ENGINE_INPUT_PATH_REQUIRED');
      return runProfessionalEngine(item.id, spec, options);
    },
  }));
  return typeof registryFactory === 'function' ? registryFactory(adapters) : adapters;
}

function validateEngineSpec(engineId, spec) {
  const engine = ENGINES[engineId];
  if (!engine) return { status: 'UNKNOWN', errors: ['UNSUPPORTED_ENGINE'] };
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { status: 'UNKNOWN', errors: ['SPEC_NOT_OBJECT'] };
  const errors = [];
  if (spec.problemType && !engine.problemTypes.includes(String(spec.problemType).toLowerCase())) {
    errors.push('UNSUPPORTED_PROBLEM_TYPE');
  }
  if (!Array.isArray(spec.assumptions) || !spec.assumptions.length) errors.push('ASSUMPTIONS_MISSING');
  if (!spec.parameters || typeof spec.parameters !== 'object') errors.push('PARAMETERS_MISSING');
  return { status: errors.length ? 'UNKNOWN' : 'PASS', errors };
}

function validateEngineResult(payload, expectedEngine) {
  const errors = [];
  if (!payload || payload.schemaVersion !== 'modeling-v3.professional-engine-result.1') errors.push('RESULT_SCHEMA_INVALID');
  if (payload?.engine !== expectedEngine) errors.push('ENGINE_MISMATCH');
  for (const key of ['modelPlan', 'assumptions', 'parameters', 'solverResult', 'validation', 'evidence', 'limitations', 'provenance']) {
    if (!(key in (payload || {}))) errors.push(`RESULT_FIELD_MISSING:${key}`);
  }
  if (!['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED'].includes(payload?.status)) errors.push('RESULT_STATUS_INVALID');
  if (payload?.scientificConclusionStatus !== 'REVIEW_REQUIRED') errors.push('SCIENTIFIC_CONCLUSION_OVERCLAIM');
  if (payload?.validation?.level === 'V4' && (!payload?.validation?.officialCaseCode || !payload?.validation?.officialLog)) {
    errors.push('OFFICIAL_LEVEL_WITHOUT_OFFICIAL_EVIDENCE');
  }
  return { status: errors.length ? 'FAIL' : 'PASS', errors };
}

function runProfessionalEngine(engineId, spec, options = {}) {
  const engine = ENGINES[engineId];
  if (!engine) return Promise.reject(new Error('UNSUPPORTED_ENGINE: ' + engineId));
  const specCheck = validateEngineSpec(engineId, spec);
  if (specCheck.status !== 'PASS') {
    return Promise.resolve({
      status: 'UNKNOWN',
      engine: engineId,
      errors: specCheck.errors,
      validation: { level: 'V0' },
      scientificConclusionStatus: 'REVIEW_REQUIRED',
    });
  }
  const python = options.pythonExe || process.env.PARSE_PYTHON || 'python';
  const args = [engine.entry, '--engine', engineId, '--input', options.inputPath];
  if (!options.inputPath) {
    return Promise.reject(new Error('INPUT_PATH_REQUIRED'));
  }
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const proc = spawn(python, args, {
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONNOUSERSITE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { proc.kill(); } catch {}
      reject(new Error('PROFESSIONAL_ENGINE_TIMEOUT'));
    }, options.timeoutMs || 180000);
    proc.stdout.on('data', chunk => { stdout += chunk; });
    proc.stderr.on('data', chunk => { stderr += chunk; });
    proc.on('error', error => { clearTimeout(timer); reject(error); });
    proc.on('close', code => {
      clearTimeout(timer);
      try {
        const payload = JSON.parse(stdout.trim());
        const audit = validateEngineResult(payload, engineId);
        payload.process = { code, durationMs: Date.now() - startedAt, stderr: stderr.slice(0, 1000) };
        payload.protocolAudit = audit;
        if (audit.status !== 'PASS') payload.status = 'UNKNOWN';
        resolve(payload);
      } catch (error) {
        reject(new Error(`PROFESSIONAL_ENGINE_OUTPUT_UNPARSEABLE: code=${code} ${error.message} stderr=${stderr.slice(0, 500)}`));
      }
    });
  });
}

module.exports = {
  ENGINES,
  listProfessionalEngines,
  createProfessionalSolverRegistry,
  validateEngineSpec,
  validateEngineResult,
  runProfessionalEngine,
};
