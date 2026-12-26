'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readModelPlan } = require('./model-plan');
const { inspectEngineUsage } = require('./engine-usage');
const {
  assessEvaluationDomains,
  assessSemanticsCoverage,
} = require('./evaluation-domain');
const { assessObjectiveSemantics } = require('./objective-semantics');
const { assessBenchmarkReconciliation } = require('./benchmark-reconciliation');
const { assessMetricContract } = require('./metric-definitions');
const { assessInterpretations } = require('./interpretation-audit');
const { resolveWorkbookTemplate, findDeliverablePath } = require('./workbook-contract');

const SCHEMA_VERSION = 'modeling-v3.general-capability.1';
const CAPABILITY_STATUSES = new Set(['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED', 'NOT_APPLICABLE']);
const REPAIRABLE_CAPABILITY_IDS = new Set([
  'problem_contract',
  'method_contract',
  'deliverable_contract',
  'semantic_contract',
  'solver_receipt',
  'engine_participation',
  'validation_integrity',
  'paper_traceability',
]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function nonEmpty(value) {
  return text(value).length > 0;
}

function relativePath(workDir, file) {
  return path.relative(workDir, file).replace(/\\/g, '/');
}

function resolveWorkspaceFile(workDir, value) {
  const rel = text(value).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!rel || path.isAbsolute(rel)) return null;
  const root = path.resolve(workDir);
  const file = path.resolve(root, rel);
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

function questionDirs(workDir) {
  const root = path.join(workDir, '求解');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^问题/.test(entry.name))
    .map(entry => path.join(root, entry.name))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function aggregateStatus(statuses, options = {}) {
  const list = (Array.isArray(statuses) ? statuses : [])
    .filter(status => CAPABILITY_STATUSES.has(status))
    .filter(status => status !== 'NOT_APPLICABLE' || options.includeNotApplicable === true);
  if (list.includes('FAIL')) return 'FAIL';
  if (list.includes('REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (!list.length) return 'NOT_APPLICABLE';
  if (list.includes('UNKNOWN')) return 'UNKNOWN';
  return list.every(status => status === 'PASS') ? 'PASS' : 'UNKNOWN';
}

function capability(id, label, status, reason, evidence = null) {
  return {
    id,
    label,
    status: CAPABILITY_STATUSES.has(status) ? status : 'UNKNOWN',
    reason: reason || null,
    evidence,
  };
}

function assessProblemContract(workDir) {
  const file = path.join(workDir, '题目', 'problem-spec.json');
  if (!fs.existsSync(file)) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'UNKNOWN',
      'PROBLEM_SPEC_MISSING',
      { path: '题目/problem-spec.json' },
    );
  }
  const spec = readJson(file);
  if (!spec || typeof spec !== 'object') {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'FAIL',
      'PROBLEM_SPEC_UNPARSEABLE',
      { path: '题目/problem-spec.json' },
    );
  }
  const questions = Array.isArray(spec.questions) ? spec.questions : [];
  const unresolved = Array.isArray(spec.unresolved) ? spec.unresolved : [];
  const questionCount = Number(spec.questionCount || spec.mainQuestionCount || questions.length);
  const missingIds = questions.filter(item => !nonEmpty(item?.id)).length;
  const sources = Array.isArray(spec.sources) ? spec.sources : [];
  const dataDir = path.join(workDir, '数据');
  const hasDataFiles = fs.existsSync(dataDir)
    && fs.readdirSync(dataDir, { withFileTypes: true })
      .some(entry => entry.isFile()
        && !/^(数据摘要|data-summary)\.txt$/i.test(entry.name)
        && !entry.name.startsWith('.'));
  if (questionCount < 1 || questions.length < 1) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'FAIL',
      'NO_MAIN_QUESTIONS',
      { questionCount, questionArrayLength: questions.length },
    );
  }
  if (missingIds) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'FAIL',
      'QUESTION_ID_MISSING',
      { missingIds },
    );
  }
  if (questionCount !== questions.length) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'REVIEW_REQUIRED',
      'QUESTION_COUNT_CONFLICT',
      { questionCount, questionArrayLength: questions.length },
    );
  }
  if (!sources.some(item => item?.kind === 'topic')
    || (hasDataFiles && !sources.some(item => item?.kind === 'data'))) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      'REVIEW_REQUIRED',
      'TOPIC_OR_DATA_SOURCE_MISSING',
      {
        sourceKinds: [...new Set(sources.map(item => item?.kind).filter(Boolean))],
        hasDataFiles,
      },
    );
  }
  if (spec.summaryStatus !== 'PASS' || unresolved.length) {
    return capability(
      'problem_contract',
      'Problem and input contract',
      spec.summaryStatus === 'FAIL' ? 'FAIL' : 'REVIEW_REQUIRED',
      'PROBLEM_EXTRACTION_NOT_CLOSED',
      { summaryStatus: spec.summaryStatus || 'UNKNOWN', unresolved },
    );
  }
  return capability(
    'problem_contract',
    'Problem and input contract',
    'PASS',
    'PROBLEM_CONTRACT_COMPLETE',
    {
      questionCount,
      questionIds: questions.map(item => item.id),
      sourceCount: sources.length,
      hasDataFiles,
      extractionCompleteness: spec.extractionCompleteness || 'UNKNOWN',
    },
  );
}

function assessMethodContract(workDir) {
  const plan = readModelPlan(workDir);
  if (plan.reason === 'MODEL_PLAN_MISSING') {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'UNKNOWN',
      'MODEL_PLAN_MISSING',
      { path: '求解/model-plan.json' },
    );
  }
  if (!Array.isArray(plan.models) || !plan.models.length) {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      plan.status === 'FAIL' ? 'FAIL' : 'UNKNOWN',
      plan.reason || 'MODEL_PLAN_EMPTY',
      { path: '求解/model-plan.json', errors: plan.errors || [] },
    );
  }
  const ids = plan.models.map(model => text(model?.id)).filter(Boolean);
  const duplicateIds = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  if (duplicateIds.length) {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'FAIL',
      'MODEL_ID_DUPLICATE',
      { duplicateIds, path: '求解/model-plan.json' },
    );
  }

  const specPath = path.join(workDir, '题目', 'problem-spec.json');
  const spec = fs.existsSync(specPath) ? readJson(specPath) : null;
  const questionIds = (Array.isArray(spec?.questions) ? spec.questions : [])
    .map(item => text(item?.id))
    .filter(Boolean);
  const modeledQuestions = new Set();
  for (const model of plan.models) {
    if (nonEmpty(model?.question)) modeledQuestions.add(text(model.question));
    for (const question of Array.isArray(model?.questions) ? model.questions : []) {
      if (nonEmpty(question)) modeledQuestions.add(text(question));
    }
  }
  const missingQuestions = questionIds.filter(question => !modeledQuestions.has(question));
  const evidence = {
    path: '求解/model-plan.json',
    modelCount: plan.models.length,
    modelIds: ids,
    modeledQuestions: [...modeledQuestions],
    missingQuestions,
    dispatch: (Array.isArray(plan.dispatch) ? plan.dispatch : []).map(item => ({
      modelId: item.modelId,
      question: item.question,
      status: item.status,
      dispatch: item.dispatch,
      reasons: Array.isArray(item.reviewReasons) ? item.reviewReasons : [],
    })),
    errors: plan.errors || [],
  };
  if (plan.status === 'FAIL') {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'FAIL',
      'MODEL_PLAN_INVALID',
      evidence,
    );
  }
  if (plan.status === 'UNKNOWN') {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'UNKNOWN',
      'MODEL_OR_ASSUMPTION_EVIDENCE_INCOMPLETE',
      evidence,
    );
  }
  if (plan.status === 'REVIEW_REQUIRED') {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'REVIEW_REQUIRED',
      'MODEL_OR_ASSUMPTION_REQUIRES_REVIEW',
      evidence,
    );
  }
  if (missingQuestions.length) {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'REVIEW_REQUIRED',
      'MAIN_QUESTION_NOT_MODELED',
      evidence,
    );
  }
  return capability(
    'method_contract',
    'Model, assumption and parameter contract',
    'PASS',
    'MODEL_ASSUMPTION_AND_PARAMETER_CONTRACT_CLOSED',
    evidence,
  );
}

function assessDeliverableContract(workDir) {
  const questions = questionDirs(workDir);
  if (!questions.length) {
    return capability(
      'deliverable_contract',
      'Deliverable schema contract',
      'UNKNOWN',
      'QUESTION_DIRECTORIES_MISSING',
      { questions: [] },
    );
  }
  const details = [];
  for (const questionDir of questions) {
    const question = path.basename(questionDir);
    const template = resolveWorkbookTemplate(workDir, question);
    if (!template.path) {
      details.push({ question, status: 'NOT_APPLICABLE', reason: 'NO_WORKBOOK_TEMPLATE' });
      continue;
    }
    const actual = findDeliverablePath(workDir, question);
    if (!actual) {
      details.push({
        question,
        status: 'FAIL',
        reason: 'DELIVERABLE_FILE_MISSING',
        template: relativePath(workDir, template.path),
        expected: ['数据/', '求解/' + question + '/结果/'],
      });
      continue;
    }
    if (path.resolve(actual) === path.resolve(template.path)) {
      details.push({
        question,
        status: 'REVIEW_REQUIRED',
        reason: 'TEMPLATE_OVERWRITTEN_WITHOUT_SNAPSHOT',
        deliverable: relativePath(workDir, actual),
        template: relativePath(workDir, template.path),
        templateSource: template.source,
      });
      continue;
    }
    const templateHash = template.sha256 || sha256File(template.path);
    if (sha256File(actual) === templateHash) {
      details.push({
        question,
        status: 'FAIL',
        reason: 'DELIVERABLE_UNCHANGED_TEMPLATE',
        deliverable: relativePath(workDir, actual),
        template: relativePath(workDir, template.path),
        templateSource: template.source,
      });
      continue;
    }
    const inputPath = path.join(questionDir, '结果', 'validation-input.json');
    const reportPath = path.join(questionDir, '结果', 'validation-report.json');
    const input = fs.existsSync(inputPath) ? readJson(inputPath) : null;
    const report = fs.existsSync(reportPath) ? readJson(reportPath) : null;
    const cases = Array.isArray(input?.cases) ? input.cases : [];
    const contractCase = cases.find(item => item?.type === 'workbook_contract');
    if (!contractCase) {
      details.push({
        question,
        status: 'REVIEW_REQUIRED',
        reason: 'WORKBOOK_CONTRACT_NOT_DECLARED',
        deliverable: relativePath(workDir, actual),
        template: relativePath(workDir, template.path),
      });
      continue;
    }
    const caseId = text(contractCase.id || contractCase.caseId);
    const result = (Array.isArray(report?.results) ? report.results : [])
      .find(item => text(item?.id || item?.caseId) === caseId);
    const status = result?.status === 'PASS'
      ? 'PASS'
      : result?.status === 'FAIL'
        ? 'FAIL'
        : result
          ? 'REVIEW_REQUIRED'
          : 'UNKNOWN';
    details.push({
      question,
      status,
      reason: status === 'PASS'
        ? 'DELIVERABLE_SCHEMA_PASS'
        : !result
          ? 'WORKBOOK_CONTRACT_NOT_EXECUTED'
          : result.status === 'FAIL'
            ? 'DELIVERABLE_SCHEMA_FAILED'
            : 'DELIVERABLE_SCHEMA_REVIEW_REQUIRED',
      caseId,
      deliverable: relativePath(workDir, actual),
      template: relativePath(workDir, template.path),
      templateSource: template.source,
      errors: Array.isArray(result?.errors) ? result.errors : [],
    });
  }
  const applicable = details.filter(item => item.status !== 'NOT_APPLICABLE');
  if (!applicable.length) {
    return capability(
      'deliverable_contract',
      'Deliverable schema contract',
      'NOT_APPLICABLE',
      'NO_DELIVERABLE_SCHEMA_DECLARED',
      { questions: details },
    );
  }
  const status = aggregateStatus(applicable.map(item => item.status));
  return capability(
    'deliverable_contract',
    'Deliverable schema contract',
    status,
    status === 'PASS' ? 'ALL_DELIVERABLES_MATCH_TEMPLATES' : 'DELIVERABLE_SCHEMA_NOT_CLOSED',
    { questions: details },
  );
}

function assessSemanticContract(workDir, enforced) {
  const task = readJson(path.join(workDir, 'task.json'));
  const semanticsEnabled = task?.semanticsContractEnabled === true;
  const disabled = {
    status: 'NOT_APPLICABLE',
    reason: 'SEMANTICS_PLUGIN_DISABLED',
    findings: [],
    problems: [],
  };
  const coverage = semanticsEnabled
    ? assessSemanticsCoverage(workDir)
    : { ...disabled, contractVersion: 0 };
  const metric = assessMetricContract(workDir);
  const interpretations = assessInterpretations(workDir);
  const evaluationDomains = semanticsEnabled ? assessEvaluationDomains(workDir) : disabled;
  const objectiveSemantics = semanticsEnabled ? assessObjectiveSemantics(workDir) : disabled;
  const benchmark = semanticsEnabled ? assessBenchmarkReconciliation(workDir, { write: false }) : disabled;
  const coverageStatus = coverage.status === 'NOT_APPLICABLE'
    ? 'NOT_APPLICABLE'
    : coverage.status === 'REQUIRED_MISSING'
    ? 'REVIEW_REQUIRED'
    : coverage.status === 'ADVISORY'
      ? (enforced ? 'REVIEW_REQUIRED' : 'PASS')
      : coverage.status === 'PASS' || coverage.status === 'NOT_APPLICABLE'
        ? 'PASS'
        : 'UNKNOWN';
  const statuses = [coverageStatus];
  if (metric.status !== 'NOT_APPLICABLE') statuses.push(metric.status);
  if (interpretations.status !== 'NOT_APPLICABLE') statuses.push(interpretations.status);
  if (evaluationDomains.status !== 'NOT_APPLICABLE') statuses.push(evaluationDomains.status);
  if (objectiveSemantics.status !== 'NOT_APPLICABLE') statuses.push(objectiveSemantics.status);
  if (benchmark.status !== 'NOT_APPLICABLE') statuses.push(benchmark.status);
  const status = aggregateStatus(statuses);
  const reason = status === 'NOT_APPLICABLE' && !semanticsEnabled
    ? 'SEMANTICS_PLUGIN_DISABLED'
    : status === 'PASS'
      ? 'SEMANTICS_CLOSED'
      : 'SEMANTICS_NOT_CLOSED';
  return capability(
    'semantic_contract',
    'Semantics, evaluation domain and objective contract',
    status,
    reason,
    {
      plugin: {
        enabled: semanticsEnabled,
        source: semanticsEnabled ? 'task' : 'default',
      },
      coverage: {
        status: coverage.status,
        contractVersion: coverage.contractVersion || 0,
        findings: coverage.findings || [],
      },
      metric: {
        status: metric.status,
        problems: metric.problems || [],
      },
      interpretations: {
        status: interpretations.status,
        problems: interpretations.problems || [],
      },
      evaluationDomains: {
        status: evaluationDomains.status,
        reason: evaluationDomains.reason || null,
        problems: evaluationDomains.problems || [],
      },
      objectiveSemantics: {
        status: objectiveSemantics.status,
        reason: objectiveSemantics.reason || null,
        problems: objectiveSemantics.problems || [],
      },
      benchmark: {
        status: benchmark.status,
        reason: benchmark.reason || null,
        problems: benchmark.problems || [],
      },
    },
  );
}

function validateHashEntry(workDir, entry, label) {
  if (typeof entry === 'string') entry = { path: entry };
  if (!entry || typeof entry !== 'object') {
    return { status: 'REVIEW_REQUIRED', reason: label + '_ENTRY_INVALID', entry: entry || null };
  }
  const file = resolveWorkspaceFile(workDir, entry.path || entry.file || entry.source);
  const declared = text(entry.sha256 || entry.hash).toLowerCase();
  if (!file) {
    return { status: 'REVIEW_REQUIRED', reason: label + '_PATH_MISSING_OR_OUTSIDE', entry };
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return {
      status: 'FAIL',
      reason: label + '_FILE_MISSING',
      entry: { ...entry, resolvedPath: relativePath(workDir, file) },
    };
  }
  if (!/^[a-f0-9]{64}$/.test(declared)) {
    return {
      status: 'REVIEW_REQUIRED',
      reason: label + '_SHA256_MISSING',
      entry: { ...entry, resolvedPath: relativePath(workDir, file) },
    };
  }
  const observed = sha256File(file);
  if (observed !== declared) {
    return {
      status: 'FAIL',
      reason: label + '_HASH_MISMATCH',
      entry: { ...entry, resolvedPath: relativePath(workDir, file), observedSha256: observed },
    };
  }
  return {
    status: 'PASS',
    reason: null,
    entry: { ...entry, resolvedPath: relativePath(workDir, file), observedSha256: observed },
  };
}

function assessRunManifest(workDir, questionDir) {
  const question = path.basename(questionDir);
  const file = path.join(questionDir, '结果', 'run-manifest.json');
  if (!fs.existsSync(file)) {
    return {
      question,
      status: 'UNKNOWN',
      reason: 'RUN_MANIFEST_MISSING',
      path: relativePath(workDir, file),
    };
  }
  const manifest = readJson(file);
  if (!manifest || typeof manifest !== 'object') {
    return {
      question,
      status: 'FAIL',
      reason: 'RUN_MANIFEST_UNPARSEABLE',
      path: relativePath(workDir, file),
    };
  }
  const problems = [];
  const solver = manifest.solver && typeof manifest.solver === 'object' ? manifest.solver : {};
  const inputs = Array.isArray(manifest.inputs) ? manifest.inputs : [];
  const outputs = Array.isArray(manifest.outputs) ? manifest.outputs : [];
  if (!nonEmpty(manifest.taskId)) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_TASK_ID_MISSING' });
  if (!nonEmpty(manifest.question)) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_QUESTION_MISSING' });
  if (!nonEmpty(solver.id) || !nonEmpty(solver.kind) || !nonEmpty(solver.version)) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_SOLVER_IDENTITY_MISSING' });
  }
  const command = Array.isArray(solver.command) ? solver.command.join(' ') : text(solver.command || manifest.command);
  if (!command) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_COMMAND_MISSING' });
  if (!Number.isInteger(Number(solver.exitCode ?? manifest.exitCode))) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_EXIT_CODE_MISSING' });
  } else if (Number(solver.exitCode ?? manifest.exitCode) !== 0) {
    problems.push({ status: 'FAIL', reason: 'RUN_MANIFEST_EXIT_CODE_NONZERO' });
  }
  const parametersSha256 = text(manifest.parametersSha256 || manifest.parameterHash).toLowerCase();
  if (!parametersSha256) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_PARAMETER_HASH_MISSING' });
  } else if (!/^[a-f0-9]{64}$/.test(parametersSha256)) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_PARAMETER_HASH_INVALID' });
  }
  if (!inputs.length) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_INPUTS_MISSING' });
  if (!outputs.length) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_OUTPUTS_MISSING' });
  const inputChecks = inputs.map(item => validateHashEntry(workDir, item, 'INPUT'));
  const outputChecks = outputs.map(item => validateHashEntry(workDir, item, 'OUTPUT'));
  for (const item of [...inputChecks, ...outputChecks]) {
    if (item.status !== 'PASS') problems.push({ status: item.status, reason: item.reason, entry: item.entry });
  }
  const status = problems.length ? aggregateStatus(problems.map(item => item.status)) : 'PASS';
  return {
    question,
    status,
    reason: problems.length ? problems[0].reason : 'RUN_MANIFEST_COMPLETE',
    path: relativePath(workDir, file),
    solver: {
      id: solver.id || null,
      kind: solver.kind || null,
      version: solver.version || null,
      command: command || null,
      exitCode: Number.isFinite(Number(solver.exitCode ?? manifest.exitCode))
        ? Number(solver.exitCode ?? manifest.exitCode)
        : null,
    },
    inputCount: inputs.length,
    outputCount: outputs.length,
    problems,
  };
}

function assessSolverReceipts(workDir) {
  const questions = questionDirs(workDir).map(dir => assessRunManifest(workDir, dir));
  if (!questions.length) {
    return capability(
      'solver_receipt',
      'Solver execution receipt',
      'UNKNOWN',
      'QUESTION_DIRECTORIES_MISSING',
      { questions: [] },
    );
  }
  const status = aggregateStatus(questions.map(item => item.status));
  return capability(
    'solver_receipt',
    'Solver execution receipt',
    status === 'NOT_APPLICABLE' ? 'UNKNOWN' : status,
    questions.every(item => item.status === 'PASS')
      ? 'ALL_SOLVER_RECEIPTS_COMPLETE'
      : 'SOLVER_RECEIPT_INCOMPLETE',
    { questions },
  );
}

function assessEngineParticipation(workDir) {
  const plan = readModelPlan(workDir);
  if (plan.reason === 'MODEL_PLAN_MISSING') {
    return capability(
      'engine_participation',
      'Professional engine participation',
      'UNKNOWN',
      'MODEL_PLAN_MISSING',
      { modelPlanStatus: plan.status },
    );
  }
  const usage = inspectEngineUsage(workDir, plan);
  if (Array.isArray(usage.inputErrors) && usage.inputErrors.length) {
    return capability(
      'engine_participation',
      'Professional engine participation',
      'REVIEW_REQUIRED',
      'ENGINE_INPUT_INVALID',
      {
        usageStatus: usage.status,
        inputErrors: usage.inputErrors,
        engineInputPresent: usage.engineInputPresent,
      },
    );
  }
  if (!usage.claimedEngineCount) {
    return capability(
      'engine_participation',
      'Professional engine participation',
      'PASS',
      'NO_ENGINE_CLAIMED',
      {
        usageStatus: usage.status,
        declaredEngineCount: 0,
        dispatchEligibleEngineCount: usage.dispatchEligibleEngineCount || 0,
        customSolverAllowed: true,
      },
    );
  }
  const status = usage.status === 'USED_BY_SOLVER'
    ? 'PASS'
    : usage.status === 'FAILED'
      ? 'FAIL'
      : ['DECLARED_NOT_INVOKED', 'INVOKED_NOT_USED'].includes(usage.status)
        ? 'REVIEW_REQUIRED'
        : 'UNKNOWN';
  return capability(
    'engine_participation',
    'Professional engine participation',
    status,
    status === 'PASS' ? 'ENGINE_OUTPUT_CONSUMED' : 'ENGINE_DECLARATION_NOT_CLOSED',
    {
      usageStatus: usage.status,
      declaredEngines: usage.declaredEngines,
      claimedEngines: usage.claimedEngines,
      dispatchEligibleEngines: usage.dispatchEligibleEngines,
      invokedEngines: usage.invokedEngines,
      usedEngines: usage.usedEngines,
      neverInvoked: usage.neverInvoked,
      notUsedBySolver: usage.notUsedBySolver,
      recordPath: usage.recordPath,
    },
  );
}

function assessValidationIntegrity(workDir) {
  const summaryPath = path.join(workDir, '求解', 'validation-summary.json');
  if (!fs.existsSync(summaryPath)) {
    return capability(
      'validation_integrity',
      'Independent validation and evidence accounting',
      'UNKNOWN',
      'VALIDATION_SUMMARY_MISSING',
      { path: '求解/validation-summary.json' },
    );
  }
  const summary = readJson(summaryPath);
  const questions = Array.isArray(summary?.questions) ? summary.questions : [];
  if (!summary || !questions.length) {
    return capability(
      'validation_integrity',
      'Independent validation and evidence accounting',
      'FAIL',
      'VALIDATION_SUMMARY_INVALID',
      { path: '求解/validation-summary.json' },
    );
  }
  const details = [];
  for (const item of questions) {
    const question = text(item.question);
    const reportPath = resolveWorkspaceFile(workDir, item.reportPath)
      || (question ? path.join(workDir, '求解', question, '结果', 'validation-report.json') : null);
    const report = reportPath && fs.existsSync(reportPath) ? readJson(reportPath) : null;
    const audit = report?.validationAudit || null;
    // Reports can be rewritten by the solver or by post-run tooling that does not
    // know about validationAudit.  Fall back to the report's own per-case records
    // so a genuinely independent validation is not reported as missing.
    const cases = Array.isArray(audit?.cases)
      ? audit.cases
      : (Array.isArray(report?.results) ? report.results : []);
    const caseState = entry => entry?.caseStatus || entry?.status || 'UNKNOWN';
    const failed = cases.filter(entry => caseState(entry) === 'FAIL');
    const unknown = cases.filter(entry => caseState(entry) === 'UNKNOWN');
    const independentOf = entry => caseIndependence(entry, audit);
    // A V1 self-check stays REVIEW_REQUIRED at case level on purpose.  It must not
    // block the question once a genuinely independent case has passed.
    const review = cases.filter(entry => caseState(entry) === 'REVIEW_REQUIRED'
      && !independentOf(entry));
    const independent = cases.filter(entry => independentOf(entry));
    const independentPassed = independent.filter(entry => caseState(entry) === 'PASS');
    const auditedLevel = audit?.highestLevel || report?.highestLevel || item.validationLevel || 'UNKNOWN';
    // The question-level audit verdict is authoritative: one independently
    // executed and passed case closes the question, while a V1 self-check under
    // review never does.
    const auditedQuestionStatus = ['PASS', 'FAIL', 'REVIEW_REQUIRED', 'UNKNOWN']
      .includes(audit?.questionStatus) ? audit.questionStatus : null;
    const auditedIndependentPassed = Array.isArray(audit?.cases)
      ? audit.cases.filter(entry => entry?.independent === true && caseState(entry) === 'PASS')
      : [];
    let status;
    let reason;
    if (failed.length) {
      status = 'FAIL';
      reason = 'MATHEMATICAL_VALIDATION_FAILED';
    } else if (!cases.length) {
      status = 'UNKNOWN';
      reason = 'MATHEMATICAL_CASES_MISSING';
    } else if (auditedQuestionStatus === 'PASS'
      && (independentPassed.length || auditedIndependentPassed.length)) {
      status = 'PASS';
      reason = 'INDEPENDENT_VALIDATION_PRESENT';
    } else if (!independentPassed.length) {
      // No independent case executed and passed yet.
      if (unknown.length) {
        status = 'UNKNOWN';
        reason = 'VALIDATION_STATUS_UNKNOWN';
      } else {
        status = 'REVIEW_REQUIRED';
        reason = 'INDEPENDENT_VALIDATION_MISSING';
      }
    } else if (review.length) {
      status = 'REVIEW_REQUIRED';
      reason = 'VALIDATION_REQUIRES_REVIEW';
    } else if (unknown.length) {
      status = 'UNKNOWN';
      reason = 'VALIDATION_STATUS_UNKNOWN';
    } else {
      status = 'PASS';
      reason = 'INDEPENDENT_VALIDATION_PRESENT';
    }
    details.push({
      question,
      status,
      reason,
      mathCaseCount: cases.length,
      structuralCaseCount: Math.max(0, Number(report?.declaredCaseCount || 0) - cases.length),
      independentCaseCount: independent.length,
      independentPassedCaseCount: independentPassed.length,
      failedCaseCount: failed.length,
      reviewCaseCount: review.length,
      highestLevel: auditedLevel,
      reportPath: reportPath && fs.existsSync(reportPath) ? relativePath(workDir, reportPath) : null,
    });
  }
  const status = aggregateStatus(details.map(item => item.status));
  return capability(
    'validation_integrity',
    'Independent validation and evidence accounting',
    status === 'NOT_APPLICABLE' ? 'UNKNOWN' : status,
    details.every(item => item.status === 'PASS')
      ? 'ALL_QUESTIONS_HAVE_INDEPENDENT_VALIDATION'
      : 'VALIDATION_INTEGRITY_NOT_CLOSED',
    { questions: details },
  );
}

function numericBindingCount(input) {
  let count = 0;
  for (const key of ['values', 'bindings', 'parameterBindings', 'tableBindings']) {
    if (Array.isArray(input?.[key])) count += input[key].length;
  }
  return count;
}

function assessPaperTraceability(workDir) {
  const pdf = path.join(workDir, '论文', '论文.pdf');
  const consistencyInputPath = path.join(workDir, '论文', 'paper-consistency-input.json');
  const consistencyReportPath = path.join(workDir, '论文', 'paper-consistency-report.json');
  const qualityPath = path.join(workDir, '论文', 'paper-quality-report.json');
  if (!fs.existsSync(pdf)) {
    return capability(
      'paper_traceability',
      'Paper-to-evidence traceability',
      'UNKNOWN',
      'PAPER_MISSING',
      { path: '论文/论文.pdf' },
    );
  }
  if (!fs.existsSync(consistencyInputPath) || !fs.existsSync(consistencyReportPath)) {
    return capability(
      'paper_traceability',
      'Paper-to-evidence traceability',
      'REVIEW_REQUIRED',
      'PAPER_TRACE_INPUT_OR_REPORT_MISSING',
      {
        input: fs.existsSync(consistencyInputPath),
        report: fs.existsSync(consistencyReportPath),
      },
    );
  }
  const input = readJson(consistencyInputPath);
  const report = readJson(consistencyReportPath);
  const paperQuality = fs.existsSync(qualityPath) ? readJson(qualityPath) : null;
  if (!input || !report) {
    return capability(
      'paper_traceability',
      'Paper-to-evidence traceability',
      'FAIL',
      'PAPER_TRACE_INPUT_OR_REPORT_UNPARSEABLE',
      null,
    );
  }
  const bindings = numericBindingCount(input);
  const executed = Number(report.executedCaseCount || 0);
  const verified = Number(report.verifiedCaseCount || 0);
  const qualityStatus = paperQuality?.status || 'UNKNOWN';
  let status = 'PASS';
  let reason = 'PAPER_NUMBERS_BOUND_AND_VERIFIED';
  if (report.status === 'FAIL' || qualityStatus === 'FAIL') {
    status = 'FAIL';
    reason = 'PAPER_TRACE_OR_QUALITY_FAILED';
  } else if (!bindings) {
    status = 'REVIEW_REQUIRED';
    reason = 'NO_MACHINE_READABLE_NUMERIC_BINDINGS';
  } else if (executed < 1 || verified < 1) {
    status = 'UNKNOWN';
    reason = 'PAPER_CHECKS_NOT_EXECUTED';
  } else if (report.status !== 'PASS' || !['PASS', 'NOT_APPLICABLE'].includes(qualityStatus)) {
    status = 'REVIEW_REQUIRED';
    reason = 'PAPER_TRACE_OR_QUALITY_REQUIRES_REVIEW';
  }
  return capability(
    'paper_traceability',
    'Paper-to-evidence traceability',
    status,
    reason,
    {
      numericBindingCount: bindings,
      executedCaseCount: executed,
      verifiedCaseCount: verified,
      consistencyStatus: report.status || 'UNKNOWN',
      paperQualityStatus: qualityStatus,
    },
  );
}

function assessUsageDisclosure(workDir) {
  const disclosurePath = path.join(workDir, '求解', 'ai-disclosure-record.json');
  const ledgerPath = path.join(workDir, '求解', 'model-usage-ledger.json');
  if (!fs.existsSync(disclosurePath) && !fs.existsSync(ledgerPath)) {
    return capability(
      'usage_disclosure',
      'AI usage and cost disclosure',
      'UNKNOWN',
      'AI_USAGE_EVIDENCE_MISSING',
      { disclosure: false, ledger: false },
    );
  }
  if (!fs.existsSync(disclosurePath) || !fs.existsSync(ledgerPath)) {
    return capability(
      'usage_disclosure',
      'AI usage and cost disclosure',
      'REVIEW_REQUIRED',
      'AI_DISCLOSURE_OR_LEDGER_MISSING',
      { disclosure: fs.existsSync(disclosurePath), ledger: fs.existsSync(ledgerPath) },
    );
  }
  const disclosure = readJson(disclosurePath);
  const ledger = readJson(ledgerPath);
  if (!disclosure || !ledger) {
    return capability(
      'usage_disclosure',
      'AI usage and cost disclosure',
      'FAIL',
      'AI_DISCLOSURE_OR_LEDGER_UNPARSEABLE',
      null,
    );
  }
  const humanReviewDeclared = disclosure.humanReview === true || disclosure.humanReview === false;
  const humanEditsDeclared = disclosure.humanEdits === true || disclosure.humanEdits === false
    || typeof disclosure.humanEdits === 'string';
  const tracking = disclosure.tracking && typeof disclosure.tracking === 'object'
    ? disclosure.tracking
    : {};
  const usage = ledger.summary && typeof ledger.summary === 'object' ? ledger.summary : ledger;
  const providerCompleteness = text(
    tracking.completeness
    || usage.completeness
    || usage.usageCompleteness,
  );
  const billedStatus = text(usage.billedCostStatus || usage.cost?.billedCostStatus);
  const aggregationScope = text(usage.aggregationScope);
  let status = 'PASS';
  let reason = 'AI_USAGE_DISCLOSED';
  if (!humanReviewDeclared || !humanEditsDeclared) {
    status = 'REVIEW_REQUIRED';
    reason = 'HUMAN_REVIEW_OR_EDIT_DECLARATION_MISSING';
  } else if (billedStatus === 'UNKNOWN' || !aggregationScope) {
    status = 'REVIEW_REQUIRED';
    reason = 'COST_OR_USAGE_SCOPE_UNKNOWN';
  } else if (['PARTIAL', 'ERROR', 'UNKNOWN'].includes(providerCompleteness)) {
    status = 'REVIEW_REQUIRED';
    reason = 'PROVIDER_USAGE_INCOMPLETE';
  }
  return capability(
    'usage_disclosure',
    'AI usage and cost disclosure',
    status,
    reason,
    {
      humanReview: disclosure.humanReview ?? null,
      humanEdits: disclosure.humanEdits ?? null,
      usageCompleteness: providerCompleteness || 'UNKNOWN',
      aggregationScope: aggregationScope || null,
      billedCostStatus: billedStatus || 'UNKNOWN',
    },
  );
}

function taskContractVersion(workDir) {
  if (!workDir) return 0;
  const task = readJson(path.join(workDir, 'task.json'));
  return Math.max(0, Number(task?.generalCapabilityContractVersion) || 0);
}

function capabilityIsClosed(item) {
  return item && ['PASS', 'NOT_APPLICABLE'].includes(item.status);
}

// A validation report can be rewritten by solver-side or post-run tooling that
// does not know about validationAudit.  Such a report has no `independent` flag
// on its raw case records, so treating "missing flag" as "not independent"
// produces a false INDEPENDENT_VALIDATION_MISSING and an endless rework loop.
// The case stays strict when it explicitly declares independence; otherwise the
// question-level audit verdict is used as the authority.
function caseIndependence(entry, audit) {
  if (typeof entry?.independent === 'boolean') return entry.independent;
  const caseId = String(entry?.id || entry?.caseId || '').trim();
  const auditedCase = caseId && Array.isArray(audit?.cases)
    ? audit.cases.find(item => String(item?.id || item?.caseId || '').trim() === caseId)
    : null;
  if (typeof auditedCase?.independent === 'boolean') return auditedCase.independent;
  return false;
}

function completionEligibility(capabilities) {
  const repairableGaps = capabilities
    .filter(item => REPAIRABLE_CAPABILITY_IDS.has(item.id) && !capabilityIsClosed(item))
    .map(item => ({
      capabilityId: item.id,
      status: item.status,
      reason: item.reason,
    }));
  const humanReviewGaps = capabilities
    .filter(item => !REPAIRABLE_CAPABILITY_IDS.has(item.id) && !capabilityIsClosed(item))
    .map(item => ({
      capabilityId: item.id,
      status: item.status,
      reason: item.reason,
    }));
  return {
    eligible: repairableGaps.length === 0
      && !humanReviewGaps.some(item => item.status === 'FAIL'),
    completionStatus: repairableGaps.length === 0
      && !humanReviewGaps.some(item => item.status === 'FAIL')
      ? 'COMPLETE'
      : 'INCOMPLETE',
    repairableGaps,
    humanReviewGaps,
    repairableCapabilityIds: [...REPAIRABLE_CAPABILITY_IDS],
  };
}

function assessGeneralCapabilities(workDir, options = {}) {
  // Callers that own the task start boundary can pin the contract version so a
  // later workspace edit cannot downgrade an enforced run back to advisory.
  const contractVersion = Object.prototype.hasOwnProperty.call(options, 'contractVersion')
    ? Math.max(0, Number(options.contractVersion) || 0)
    : taskContractVersion(workDir);
  const enforced = options.enforce === true || contractVersion >= 1;
  const capabilities = [
    assessProblemContract(workDir),
    assessMethodContract(workDir),
    assessDeliverableContract(workDir),
    assessSemanticContract(workDir, enforced),
    assessSolverReceipts(workDir),
    assessEngineParticipation(workDir),
    assessValidationIntegrity(workDir),
    assessPaperTraceability(workDir),
    assessUsageDisclosure(workDir),
  ];
  const status = aggregateStatus(capabilities.map(item => item.status));
  const findings = capabilities
    .filter(item => !['PASS', 'NOT_APPLICABLE'].includes(item.status))
    .map(item => ({
      capabilityId: item.id,
      status: item.status,
      reason: item.reason,
    }));
  const eligibility = completionEligibility(capabilities);
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    contractVersion,
    enforced,
    status,
    gateStatus: enforced ? status : 'ADVISORY',
    capabilities,
    findings,
    completionEligible: eligibility.eligible,
    completionStatus: eligibility.completionStatus,
    repairableGaps: eligibility.repairableGaps,
    humanReviewGaps: eligibility.humanReviewGaps,
    scope: 'Cross-family capability gate. It validates evidence contracts, not the truth of a domain model or an official answer.',
  };
}

function writeGeneralCapabilityReport(workDir, report) {
  const out = path.join(workDir, '求解', 'general-capability-report.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = {
  SCHEMA_VERSION,
  REPAIRABLE_CAPABILITY_IDS,
  aggregateStatus,
  assessProblemContract,
  assessMethodContract,
  assessDeliverableContract,
  assessSemanticContract,
  assessSolverReceipts,
  assessEngineParticipation,
  assessValidationIntegrity,
  assessPaperTraceability,
  assessUsageDisclosure,
  assessGeneralCapabilities,
  writeGeneralCapabilityReport,
  taskContractVersion,
  completionEligibility,
};
