'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { readModelPlan, writeModelPlanReport } = require('./model-plan');
const { deriveQualityStatus } = require('./task-lifecycle');
const { canonicalFamily } = require('./model-families');
const { auditValidationCases } = require('./validation-audit');
const { assessModelDimensions } = require('./model-dimensions');
const { assessResultConsistency } = require('./result-consistency');
const { assessInterpretations } = require('./interpretation-audit');
const { inspectEngineUsage } = require('./engine-usage');
const { assessSchemeSelection } = require('./scheme-selection');
const { assessMetricContract } = require('./metric-definitions');
const { assessEvaluationDomains, assessSemanticsCoverage } = require('./evaluation-domain');
const { assessObjectiveSemantics } = require('./objective-semantics');
const { assessBenchmarkReconciliation } = require('./benchmark-reconciliation');

const NON_FAMILY_CASE_TYPES = new Set([
  'file_exists',
  'decision_examples',
  'graph',
  'workbook_contract',
  'workbook_structure',
  'strict_threshold',
  'series_property',
  'source_comparison',
  'recomputed_artifact',
  'convergence_evidence',
  'moving_balance',
  'dry_basis_moving_balance',
  'radial_profile_consistency',
  'physical_closure',
]);

function caseIdOf(item) {
  if (!item || typeof item !== 'object') return '';
  for (const key of ['id', 'caseId']) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function caseIdConflict(item) {
  const id = typeof item?.id === 'string' ? item.id.trim() : '';
  const alias = typeof item?.caseId === 'string' ? item.caseId.trim() : '';
  return Boolean(id && alias && id !== alias);
}

function readValidationCases(workDir, question) {
  const inputPath = path.join(workDir, '求解', question, '结果', 'validation-input.json');
  if (!fs.existsSync(inputPath)) return null;
  const reportPath = path.join(workDir, '求解', question, '结果', 'validation-report.json');
  const provenancePath = path.join(workDir, '求解', 'task-provenance.json');
  let taskId = '';
  try {
    const provenance = JSON.parse(fs.readFileSync(provenancePath, 'utf8').replace(/^\uFEFF/, ''));
    taskId = String(provenance.taskId || '');
  } catch {}
  const metadata = {
    question,
    taskId,
    validationInput: inputPath,
    validationReport: reportPath,
    provenancePath: fs.existsSync(provenancePath) ? provenancePath : '',
  };
  try {
    const payload = JSON.parse(fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, ''));
    const cases = [];
    for (const value of [payload.cases, payload.artifactChecks]) {
      if (Array.isArray(value)) cases.push(...value.filter(Boolean));
    }
    let results = [];
    if (fs.existsSync(reportPath)) {
      try {
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8').replace(/^\uFEFF/, ''));
        results = Array.isArray(report.results) ? report.results.filter(Boolean) : [];
      } catch {}
    }
    const resultIds = results.map(item => caseIdOf(item));
    const missingResultIds = resultIds.filter(id => !id).length;
    const seen = new Set();
    const duplicateResultIds = [];
    for (const id of resultIds) {
      if (!id) continue;
      if (seen.has(id)) duplicateResultIds.push(id);
      seen.add(id);
    }
    const resultById = new Map();
    for (const item of results) {
      for (const key of [item?.id, item?.caseId]) {
        const normalized = typeof key === 'string' ? key.trim() : '';
        if (normalized && !resultById.has(normalized)) resultById.set(normalized, item);
      }
    }
    const merged = cases.map(item => {
      const key = caseIdOf(item);
      const conflict = caseIdConflict(item);
      const result = key ? resultById.get(key) : null;
      if (!result) {
        return {
          ...item,
          ...metadata,
          status: conflict ? 'FAIL' : 'UNKNOWN',
          checks: [],
          errors: [...(conflict ? ['CASE_ID_CONFLICT'] : []), 'NOT_EXECUTED'],
          executed: false,
        };
      }
      const checks = Array.isArray(result.checks) ? result.checks : [];
      return {
        ...item,
        ...metadata,
        type: item.type || result.type,
        status: conflict ? 'FAIL' : result.status,
        checks,
        errors: [...(Array.isArray(result.errors) ? result.errors : []), ...(conflict ? ['CASE_ID_CONFLICT'] : [])],
        executed: checks.length > 0,
      };
    });
    return {
      cases: merged,
      results,
      contract: {
        declaredCaseCount: cases.length,
        resultCount: results.length,
        missingResultIds,
        duplicateResultIds: [...new Set(duplicateResultIds)],
      },
    };
  } catch {
    return null;
  }
}

function emptyAccounting() {
  return {
    declaredCaseCount: 0,
    presentCaseCount: 0,
    executedCaseCount: 0,
    passedCaseCount: 0,
    failedCaseCount: 0,
    unknownCaseCount: 0,
    notExecutedCaseCount: 0,
    undeclaredCaseCount: 0,
  };
}

function assessEvidenceConsistency(workDir, report) {
  const models = Array.isArray(report?.models) ? report.models : [];
  if (!models.length) return { status: 'UNKNOWN', errors: ['MODEL_PLAN_MISSING'], questions: [], caseAccounting: emptyAccounting() };
  const byQuestion = new Map();
  for (const item of report.dispatch || []) {
    const list = byQuestion.get(item.question) || [];
    list.push(item);
    byQuestion.set(item.question, list);
  }
  const problems = [];
  const questionReports = [];
  const totals = emptyAccounting();
  for (const [question, dispatched] of byQuestion.entries()) {
    if (!dispatched.some(x => x.status === 'READY')) {
      const status = deriveQualityStatus(dispatched.map(x => x.status));
      questionReports.push({ question, status, problems: [], caseAccounting: emptyAccounting() });
      continue;
    }
    const loaded = readValidationCases(workDir, question);
    if (!loaded) {
      problems.push({ question, status: 'UNKNOWN', reason: 'VALIDATION_INPUT_MISSING' });
      questionReports.push({ question, status: 'UNKNOWN', reason: 'VALIDATION_INPUT_MISSING', caseAccounting: emptyAccounting() });
      continue;
    }
    const cases = loaded.cases;
    const modelCases = cases.filter(c => c && typeof c.type === 'string' && (
      canonicalFamily(c.type) || !NON_FAMILY_CASE_TYPES.has(c.type)
    ));
    // Family matching only applies to cases that declare a model family.
    // The independence audit covers every executed mathematical case, including
    // non-family checks such as strict_threshold / source_comparison.
    const auditCases = cases.filter(c => c && typeof c.type === 'string'
      && !['file_exists', 'workbook_structure', 'workbook_contract'].includes(c.type));
    const validationAudit = auditValidationCases(auditCases);
    const acceptedFamilies = new Set(
      dispatched.filter(x => x.status === 'READY' && x.family).map(x => x.family),
    );
    const caseById = new Map(cases.map(c => [caseIdOf(c), c]).filter(([key]) => key));
    const questionProblems = [];
    for (const item of modelCases) {
      const family = canonicalFamily(item.type);
      if (!family) {
        questionProblems.push({ status: 'UNKNOWN', reason: 'UNSUPPORTED_VALIDATION_CASE_TYPE', caseId: caseIdOf(item), caseType: item.type });
      } else if (!acceptedFamilies.has(family)) {
        questionProblems.push({ status: 'FAIL', reason: 'MODEL_CASE_FAMILY_MISMATCH', caseId: caseIdOf(item), caseType: item.type });
      }
    }
    if (loaded.contract.missingResultIds) {
      questionProblems.push({
        status: 'FAIL',
        reason: 'VALIDATION_RESULT_ID_MISSING',
        count: loaded.contract.missingResultIds,
        hint: 'validator output does not carry case ids; rerun the fixed validate_results.py',
      });
    }
    if (loaded.contract.duplicateResultIds.length) {
      questionProblems.push({ status: 'FAIL', reason: 'DUPLICATE_VALIDATION_RESULT_ID', caseIds: loaded.contract.duplicateResultIds });
    }
    const declaredIds = [];
    for (const item of dispatched) {
      const declared = item.status === 'READY' ? (models.find(x => x.id === item.modelId)?.evidence?.caseIds || []) : [];
      for (const caseId of declared) {
        const normalized = String(caseId);
        if (!declaredIds.includes(normalized)) declaredIds.push(normalized);
      }
    }
    const accounting = emptyAccounting();
    accounting.declaredCaseCount = declaredIds.length;
    for (const caseId of declaredIds) {
      const found = caseById.get(caseId);
      if (!found) {
        accounting.notExecutedCaseCount += 1;
        questionProblems.push({ status: 'FAIL', reason: 'DECLARED_EVIDENCE_NOT_FOUND', caseId });
        continue;
      }
      accounting.presentCaseCount += 1;
      if (found.executed) accounting.executedCaseCount += 1;
      else {
        accounting.notExecutedCaseCount += 1;
        questionProblems.push({ status: 'UNKNOWN', reason: 'DECLARED_EVIDENCE_NOT_EXECUTED', caseId });
      }
      if (found.status === 'PASS') accounting.passedCaseCount += 1;
      else if (found.status === 'FAIL') accounting.failedCaseCount += 1;
      else accounting.unknownCaseCount += 1;
    }
    accounting.undeclaredCaseCount = cases.filter(item => {
      const key = caseIdOf(item);
      return key && !declaredIds.includes(key);
    }).length;
    for (const key of Object.keys(totals)) totals[key] += accounting[key];
    // Question closure uses the question-level verdict: one executed, genuinely
    // independent case is enough.  The strict case-level audit remains available
    // in validationAudit for reporting and paper traceability.
    if (validationAudit.questionStatus === 'REVIEW_REQUIRED') {
      questionProblems.push({ status: 'REVIEW_REQUIRED', reason: 'VALIDATION_INDEPENDENCE_NOT_ESTABLISHED', validationAudit });
    } else if (validationAudit.questionStatus === 'UNKNOWN') {
      questionProblems.push({ status: 'UNKNOWN', reason: 'VALIDATION_AUDIT_UNKNOWN', validationAudit });
    } else if (validationAudit.questionStatus === 'FAIL') {
      questionProblems.push({ status: 'FAIL', reason: 'VALIDATION_AUDIT_FAILED', validationAudit });
    }
    const status = questionProblems.some(x => x.status === 'FAIL')
      ? 'FAIL'
      : questionProblems.some(x => x.status === 'REVIEW_REQUIRED')
        ? 'REVIEW_REQUIRED'
        : questionProblems.some(x => x.status === 'UNKNOWN')
          ? 'UNKNOWN'
          : 'PASS';
    questionReports.push({ question, status, problems: questionProblems, validationAudit, caseAccounting: accounting });
    if (status !== 'PASS') problems.push(...questionProblems.map(x => ({ question, ...x })));
  }
  return {
    status: deriveQualityStatus(questionReports.map(x => x.status)),
    questions: questionReports,
    problems,
    caseAccounting: totals,
  };
}

function semanticsPluginState(workDir, options = {}) {
  if (options.semantics === true) return { enabled: true, source: 'option' };
  if (options.semantics === false) return { enabled: false, source: 'option' };
  try {
    const task = JSON.parse(
      fs.readFileSync(path.join(workDir, 'task.json'), 'utf8').replace(/^\uFEFF/, ''),
    );
    if (task.semanticsContractEnabled === true) return { enabled: true, source: 'task' };
  } catch {}
  return { enabled: false, source: 'default' };
}

function disabledSemanticsReport(area) {
  return {
    status: 'NOT_APPLICABLE',
    reason: 'SEMANTICS_PLUGIN_DISABLED',
    area,
    findings: [],
    problems: [],
    scope: 'Optional semantics plugin. Disabled by default; no declaration is required and no penalty is applied.',
  };
}

function assessModelingCore(workDir, options = {}) {
  const modelPlan = readModelPlan(workDir);
  writeModelPlanReport(workDir, modelPlan);
  const consistency = assessEvidenceConsistency(workDir, modelPlan);
  const dimensions = assessModelDimensions(workDir, modelPlan);
  const resultConsistency = assessResultConsistency(workDir);
  const interpretationAudit = assessInterpretations(workDir);
  const schemeSelection = assessSchemeSelection(workDir);
  const engineUsage = inspectEngineUsage(workDir, modelPlan);
  const metricContract = assessMetricContract(workDir);
  const semanticsPlugin = semanticsPluginState(workDir, options);
  const evaluationDomains = semanticsPlugin.enabled
    ? assessEvaluationDomains(workDir)
    : disabledSemanticsReport('evaluation-domain');
  const objectiveSemantics = semanticsPlugin.enabled
    ? assessObjectiveSemantics(workDir)
    : disabledSemanticsReport('objective-semantics');
  const benchmarkReconciliation = semanticsPlugin.enabled
    ? assessBenchmarkReconciliation(workDir)
    : disabledSemanticsReport('benchmark-reconciliation');
  const semanticsCoverage = semanticsPlugin.enabled
    ? assessSemanticsCoverage(workDir)
    : { status: 'NOT_APPLICABLE', reason: 'SEMANTICS_PLUGIN_DISABLED', enforced: false, contractVersion: 0, findings: [] };
  const readiness = modelPlan.dispatch.map(x => {
    if (String(x.dispatch || '').startsWith('DISPATCHED')) return x.status === 'READY' ? 'PASS' : x.status;
    return x.status;
  });
  const statusInputs = [modelPlan.status, consistency.status, ...readiness];
  if (dimensions.status !== 'NOT_APPLICABLE') statusInputs.push(dimensions.status);
  if (resultConsistency.status !== 'NOT_APPLICABLE') statusInputs.push(resultConsistency.status);
  if (interpretationAudit.status !== 'NOT_APPLICABLE') statusInputs.push(interpretationAudit.status);
  if (schemeSelection.status !== 'NOT_APPLICABLE') statusInputs.push(schemeSelection.status);
  if (metricContract.status !== 'NOT_APPLICABLE') statusInputs.push(metricContract.status);
  if (evaluationDomains.status !== 'NOT_APPLICABLE') statusInputs.push(evaluationDomains.status);
  if (objectiveSemantics.status !== 'NOT_APPLICABLE') statusInputs.push(objectiveSemantics.status);
  if (benchmarkReconciliation.status !== 'NOT_APPLICABLE') statusInputs.push(benchmarkReconciliation.status);
  if (semanticsCoverage.status === 'REQUIRED_MISSING') statusInputs.push('REVIEW_REQUIRED');
  return {
    schemaVersion: 'modeling-v3.modeling-core-assessment.1',
    status: deriveQualityStatus(statusInputs),
    modelPlan,
    evidenceConsistency: consistency,
    dimensions,
    resultConsistency,
    interpretationAudit,
    schemeSelection,
    engineUsage,
    metricContract,
    evaluationDomains,
    objectiveSemantics,
    benchmarkReconciliation,
    semanticsCoverage,
    semanticsPlugin,
    scope: 'Core organization and dispatch readiness; no claim of scientific validity.',
  };
}

module.exports = { assessModelingCore, caseIdOf };
