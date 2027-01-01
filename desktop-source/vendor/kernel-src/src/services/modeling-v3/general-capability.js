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
const { assessQuestionFirstPass, expectedQuestionEntries, modelQuestionLabels, modelQuestions, questionKey, solverExitCode, hasEvidenceContent } = require('./question-progress');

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
  'paper_figures',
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

function isSafeWorkspaceFile(workDir, file) {
  try {
    const root = path.resolve(workDir);
    const resolved = path.resolve(file);
    if (resolved === root || !resolved.startsWith(root + path.sep)) return false;
    const realRoot = fs.realpathSync(root);
    let current = resolved;
    while (current !== root) {
      if (fs.lstatSync(current).isSymbolicLink()) return false;
      current = path.dirname(current);
    }
    const realFile = fs.realpathSync(resolved);
    return realFile.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}

function unresolvedModelInputs(models) {
  const items = [];
  for (const model of Array.isArray(models) ? models : []) {
    const question = text(model?.question);
    const modelId = text(model?.id);
    for (const item of Array.isArray(model?.inputRequirements) ? model.inputRequirements : []) {
      if (!item || typeof item !== 'object') continue;
      const status = text(item.status).toUpperCase();
      if (item.blocking === false || ['AVAILABLE', 'RESOLVED', 'PASS'].includes(status)) continue;
      const explicitlyUnresolved = item.blocking === true
        || ['MISSING', 'UNKNOWN', 'UNRESOLVED', 'BLOCKED', 'REVIEW_REQUIRED'].includes(status);
      if (!explicitlyUnresolved) continue;
      items.push({
        question,
        modelId,
        id: text(item.id) || null,
        description: text(item.description || item.name) || 'Unresolved model input',
        source: text(item.source || item.neededSource) || null,
        sourceType: text(item.sourceType).toLowerCase() || 'unspecified',
        acquisitionStatus: text(item.acquisitionStatus).toUpperCase() || null,
        impact: text(item.impact) || null,
        searchAttempt: item.searchAttempt && typeof item.searchAttempt === 'object' ? item.searchAttempt : null,
        status: status || 'UNKNOWN',
      });
    }
  }
  const seen = new Set();
  return items.filter(item => {
    const key = JSON.stringify([item.question, item.modelId, item.sourceType, item.id, item.source, item.description]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isExistingWorkspaceInput(workDir, item) {
  const source = text(item?.source);
  if (!source || path.isAbsolute(source) || /^https?:\/\//i.test(source)) return false;
  if (!/^(?:题目|数据|求解)\//.test(source.replace(/\\/g, '/'))) return false;
  const root = path.resolve(workDir);
  const file = path.resolve(root, source);
  return file.startsWith(root + path.sep) && fs.existsSync(file) && isSafeWorkspaceFile(root, file);
}

function requiredUserInputs(workDir, requirements) {
  return (Array.isArray(requirements) ? requirements : []).filter(item => (
    ['required_attachment', 'user_specific'].includes(item.sourceType)
    && ['ATTACHMENT_MISSING', 'USER_INPUT_REQUIRED'].includes(item.acquisitionStatus)
    && nonEmpty(item.description)
    && nonEmpty(item.source)
    && nonEmpty(item.impact)
    && !isExistingWorkspaceInput(workDir, item)
  ));
}

function publicSearchIsRecorded(item) {
  const status = item.acquisitionStatus;
  if (status === 'NETWORK_DISABLED') return true;
  const attempt = item.searchAttempt;
  if (!attempt || typeof attempt !== 'object') return false;
  if (status === 'SEARCH_TOOL_UNAVAILABLE') return nonEmpty(attempt.unavailableReason);
  const hasQuery = (Array.isArray(attempt.queries) && attempt.queries.some(nonEmpty)) || nonEmpty(attempt.query);
  return ['PUBLIC_SOURCE_FOUND', 'PUBLIC_SOURCE_UNAVAILABLE'].includes(status)
    && hasQuery
    && nonEmpty(attempt.checkedAt)
    && Array.isArray(attempt.results);
}

function publicResearchInputs(requirements) {
  return (Array.isArray(requirements) ? requirements : []).filter(item => (
    item.sourceType === 'public_source'
    && !publicSearchIsRecorded(item)
  ));
}

function unavailablePublicInputs(requirements) {
  return (Array.isArray(requirements) ? requirements : []).filter(item => (
    item.sourceType === 'public_source'
    && ['PUBLIC_SOURCE_UNAVAILABLE', 'SEARCH_TOOL_UNAVAILABLE', 'NETWORK_DISABLED'].includes(item.acquisitionStatus)
    && publicSearchIsRecorded(item)
    && nonEmpty(item.description) && nonEmpty(item.source) && nonEmpty(item.impact)
  ));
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
  const modeledQuestions = new Set(plan.models.flatMap(modelQuestions));
  const inputModels = plan.models.flatMap(model => {
    const labels = modelQuestionLabels(model);
    return labels.length > 1 ? labels.map(question => ({ ...model, question })) : [model];
  });
  const missingQuestions = questionIds.filter(question => !modeledQuestions.has(questionKey(question)));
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
      reason: item.reason || null,
      reasons: [...new Set([
        ...(Array.isArray(item.reviewReasons) ? item.reviewReasons : []),
        ...(Array.isArray(item.structure?.reasons) ? item.structure.reasons : []),
      ])],
    })),
    inputRequirements: unresolvedModelInputs(inputModels),
    resolvedInputs: inputModels.flatMap(model => (Array.isArray(model?.inputRequirements) ? model.inputRequirements : [])
      .filter(item => item?.blocking !== true && ['AVAILABLE', 'RESOLVED', 'PASS'].includes(text(item?.status).toUpperCase()))
      .map(item => ({
        question: model.question, id: text(item.id), sourceType: text(item.sourceType).toLowerCase(),
        sourceReference: text(item.sourceReference),
        description: text(item.description || item.name || item.material), source: text(item.source || item.neededSource),
      }))),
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
  if (evidence.inputRequirements.length) {
    return capability(
      'method_contract',
      'Model, assumption and parameter contract',
      'UNKNOWN',
      'REQUIRED_MODEL_INPUTS_MISSING',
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
  if (!isSafeWorkspaceFile(workDir, file)) {
    return {
      status: 'FAIL',
      reason: label + '_PATH_UNSAFE_OR_LINKED',
      entry: { ...entry, resolvedPath: relativePath(workDir, file) },
    };
  }
  if (label === 'OUTPUT' && !hasEvidenceContent(file)) {
    return { status: 'REVIEW_REQUIRED', reason: 'OUTPUT_CONTENT_MISSING', entry };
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

function outputIsAssociatedWithQuestion(workDir, questionDir, manifest, output) {
  const relative = String(typeof output === 'string' ? output : output?.path || output?.file || output?.source || '')
    .replace(/\\/g, '/').replace(/^\.\//, '');
  const file = resolveWorkspaceFile(workDir, relative);
  if (!file) return false;
  const questionRoot = path.resolve(questionDir) + path.sep;
  if (path.resolve(file).startsWith(questionRoot)) return true;
  const declaredQuestion = text(output?.question || output?.questionId);
  return Boolean(declaredQuestion && [manifest?.question, path.basename(questionDir)].map(questionKey).includes(questionKey(declaredQuestion)));
}

function assessRunManifest(workDir, questionDir, questionId, taskId) {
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
  else if (taskId && text(manifest.taskId) !== taskId) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_TASK_ID_MISMATCH' });
  }
  if (!nonEmpty(manifest.question)) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_QUESTION_MISSING' });
  } else if (![question, questionId].map(questionKey).includes(questionKey(manifest.question))) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_QUESTION_MISMATCH' });
  }
  if (!nonEmpty(solver.id) || !nonEmpty(solver.kind) || !nonEmpty(solver.version)) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_SOLVER_IDENTITY_MISSING' });
  }
  const command = Array.isArray(solver.command) ? solver.command.join(' ') : text(solver.command || manifest.command);
  if (!command) problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_COMMAND_MISSING' });
  const exitCode = solverExitCode(manifest);
  if (exitCode === null) {
    problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_EXIT_CODE_MISSING' });
  } else if (exitCode !== 0) {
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
  for (const output of outputs) {
    if (!outputIsAssociatedWithQuestion(workDir, questionDir, manifest, output)) {
      problems.push({ status: 'REVIEW_REQUIRED', reason: 'RUN_MANIFEST_SHARED_OUTPUT_QUESTION_LINK_MISSING', entry: output });
    }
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
      exitCode,
    },
    inputCount: inputs.length,
    verifiedInputs: inputChecks.filter(item => item.status === 'PASS').map(item => item.entry.resolvedPath),
    outputCount: outputs.length,
    problems,
  };
}

function assessSolverReceipts(workDir, activeTaskId) {
  const taskId = text(activeTaskId) || text(readJson(path.join(workDir, '求解', 'task-provenance.json'))?.taskId);
  const planModels = readModelPlan(workDir).models;
  const firstPassByDirectory = new Map(assessQuestionFirstPass(workDir).questions
    .map(item => [item.questionDirectory, item]));
  const dirs = [...new Set([
    ...questionDirs(workDir),
    ...expectedQuestionEntries(workDir).map(item => resolveWorkspaceFile(workDir, '求解/' + item.questionDirectory)).filter(Boolean),
  ])];
  const questions = dirs.map(dir => {
    const questionDirectory = path.basename(dir);
    const firstPass = firstPassByDirectory.get(questionDirectory);
    const labels = [firstPass?.question, questionDirectory].map(questionKey);
    const models = planModels.filter(model => modelQuestions(model).some(id => labels.includes(id)));
    if (firstPass?.firstPassStatus === 'FIRST_PASS_ANALYTIC' && models.length
      && models.every(model => text(model.solutionMode).toLowerCase() === 'analytical')) {
      return {
        question: questionDirectory,
        status: 'NOT_APPLICABLE',
        reason: 'ANALYTIC_METHOD_NO_EXECUTABLE_SOLVER_REQUIRED',
        analytic: firstPass.analytic,
      };
    }
    return assessRunManifest(workDir, dir, firstPass?.question, taskId);
  });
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
    status,
    questions.every(item => ['PASS', 'NOT_APPLICABLE'].includes(item.status))
      ? 'ALL_APPLICABLE_SOLVER_RECEIPTS_COMPLETE'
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
    const input = reportPath ? readJson(path.join(path.dirname(reportPath), 'validation-input.json')) : null;
    const declaredIndependentValidation = input?.independentValidation && typeof input.independentValidation === 'object'
      ? input.independentValidation
      : null;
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
      reason = Number(report?.declaredCaseCount || 0) > 0
        ? 'STRUCTURAL_CHECKS_PASSED_SCIENTIFIC_CASES_MISSING'
        : 'MATHEMATICAL_CASES_MISSING';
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
        reason = declaredIndependentValidation?.status === 'REVIEW_REQUIRED'
          ? 'INDEPENDENT_VALIDATION_EVIDENCE_UNRESOLVED'
          : declaredIndependentValidation?.status === 'PASS'
            ? 'INDEPENDENT_VALIDATION_CLAIM_UNVERIFIED'
            : 'INDEPENDENT_VALIDATION_MISSING';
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
      caseExecutionStatus: report?.caseExecutionStatus || report?.executionStatus || 'UNKNOWN',
      passedCaseCount: Number(report?.summary?.pass || 0),
      failedCaseExecutionCount: Number(report?.summary?.fail || 0),
      declaredIndependentValidation: declaredIndependentValidation
        ? {
          status: text(declaredIndependentValidation.status) || 'UNKNOWN',
          method: text(declaredIndependentValidation.method) || null,
          missing: text(declaredIndependentValidation.missing) || null,
        }
        : null,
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

function assessPaperFigures(workDir, plotQuestions = []) {
  const counts = new Map(plotQuestions.map(item => [item.question, item.includedDistinctCount]));
  const questions = expectedQuestionEntries(workDir).map(({ questionDirectory: question }) => {
    const count = counts.get(question) || 0;
    return { question, count, missing: Math.max(0, 6 - count) };
  });
  const short = questions.some(item => item.missing);
  return capability('paper_figures', '论文图表数量与引用', short ? 'REVIEW_REQUIRED' : questions.length ? 'PASS' : 'NOT_APPLICABLE',
    short ? 'PAPER_FIGURES_INSUFFICIENT' : 'PAPER_FIGURE_COUNT_CHECKED', { questions, scope: '图表信息量及科学意义需人工复核' });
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

function documentedValidationLimitation(question) {
  const declared = question?.declaredIndependentValidation;
  return question?.status !== 'FAIL'
    && question?.caseExecutionStatus !== 'FAIL'
    && declared?.status === 'REVIEW_REQUIRED'
    && ['required_attachment', 'user_specific'].includes(text(declared.sourceType).toLowerCase())
    && ['ATTACHMENT_MISSING', 'USER_INPUT_REQUIRED'].includes(text(declared.acquisitionStatus).toUpperCase())
    && nonEmpty(declared.method)
    && nonEmpty(declared.missing)
    && nonEmpty(declared.source);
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

function completionEligibility(capabilities, workDir = '') {
  const method = capabilities.find(item => item.id === 'method_contract');
  const directoryById = new Map(workDir
    ? expectedQuestionEntries(workDir).map(item => [questionKey(item.question), item.questionDirectory])
    : []);
  const questionDirectory = question => directoryById.get(questionKey(question)) || text(question);
  const receipts = capabilities.find(item => item.id === 'solver_receipt')?.evidence?.questions || [];
  const history = workDir ? assessQuestionFirstPass(workDir).questions
    .filter(item => item.firstPassStatus === 'FIRST_PASS_UNKNOWN')
    .flatMap(item => item.missingInputs.map(input => ({ ...input, question: item.question, status: 'MISSING' }))) : [];
  const settled = new Set();
  for (const current of method?.evidence?.resolvedInputs || []) {
    const question = questionDirectory(current.question);
    const receipt = receipts.find(row => row.question === question);
    const file = resolveWorkspaceFile(workDir, current.source);
    if (!file || receipt?.status !== 'PASS'
      || !receipt.verifiedInputs?.some(name => path.relative(file, path.resolve(workDir, name)) === '')) continue;
    const sameType = history.filter(input => questionDirectory(input.question) === question
      && text(input.sourceType).toLowerCase() === current.sourceType);
    let matches = current.id ? sameType.filter(input => text(input.id) === current.id) : [];
    if (!matches.length) {
      // Legacy records lack ids. Do not settle a second source by description alone.
      matches = sameType.filter(input => !text(input.id)
        && text(input.description || input.name || input.material) === current.description);
      if (matches.length > 1 || current.sourceReference) {
        matches = matches.filter(input => text(input.source || input.neededSource || input.sourceReference)
          === (current.sourceReference || current.source));
      }
    }
    if (matches.length === 1) settled.add(matches[0]);
  }
  const firstPassInputs = history.filter(input => !settled.has(input));
  // The current plan can refine the description or source recorded on the first pass.
  const seenInputs = new Set();
  const inputRequirements = [
    ...(Array.isArray(method?.evidence?.inputRequirements) ? method.evidence.inputRequirements : []),
    ...firstPassInputs,
  ].map(item => ({
    ...item, question: questionDirectory(item.question),
    description: text(item.description || item.name || item.material),
    source: text(item.source || item.neededSource || item.sourceReference),
    impact: text(item.impact || item.blockingEffect),
    sourceType: text(item.sourceType).toLowerCase(),
    acquisitionStatus: text(item.acquisitionStatus).toUpperCase(),
  })).filter(item => {
    const identity = [item.question, item.sourceType];
    const label = JSON.stringify([...identity, item.source, item.description]);
    const key = text(item.id) ? JSON.stringify([...identity, text(item.id)]) : label;
    if (seenInputs.has(key)) return false;
    seenInputs.add(key);
    seenInputs.add(label);
    return true;
  });
  const userInputRequirements = requiredUserInputs(workDir, inputRequirements);
  const userInputQuestions = new Set(userInputRequirements.map(item => text(item.question)).filter(Boolean));
  const publicRequirements = publicResearchInputs(inputRequirements);
  const unavailablePublicRequirements = unavailablePublicInputs(inputRequirements);
  const unavailableQuestions = new Set(unavailablePublicRequirements.map(item => item.question));
  const methodDispatch = Array.isArray(method?.evidence?.dispatch) ? method.evidence.dispatch : [];
  const inputDependentValidationReasons = new Set([
    'MATHEMATICAL_CASES_MISSING',
    'STRUCTURAL_CHECKS_PASSED_SCIENTIFIC_CASES_MISSING',
    'VALIDATION_STATUS_UNKNOWN',
    'INDEPENDENT_VALIDATION_MISSING',
    'INDEPENDENT_VALIDATION_EVIDENCE_UNRESOLVED',
    'INDEPENDENT_VALIDATION_CLAIM_UNVERIFIED',
    'VALIDATION_REQUIRES_REVIEW',
  ]);
  const inputBlockedGaps = [];
  const repairableGaps = [];
  const humanReviewGaps = [];
  const addGap = (target, item, actionability, details = {}) => target.push({
    capabilityId: item.id, actionability, status: item.status, reason: item.reason, ...details,
  });
  const inputDetails = requirements => ({
    questions: [...new Set(requirements.map(input => input.question).filter(Boolean))],
    requirements,
  });
  for (const item of capabilities) {
    if (item.id === 'method_contract') {
      if (capabilityIsClosed(item) && !firstPassInputs.length) continue;
      if (userInputRequirements.length) {
        addGap(inputBlockedGaps, item, 'USER_INPUT_REQUIRED', inputDetails(userInputRequirements));
      }
      if (publicRequirements.length) {
        addGap(repairableGaps, item, 'PUBLIC_RESEARCH', {
          reason: 'PUBLIC_RESEARCH_REQUIRED', ...inputDetails(publicRequirements),
        });
      }
      if (unavailablePublicRequirements.length) {
        addGap(inputBlockedGaps, item, 'USER_INPUT_REQUIRED', {
          reason: 'PUBLIC_SOURCE_UNAVAILABLE', ...inputDetails(unavailablePublicRequirements),
        });
      }
      const classifiedInputs = new Set([...userInputRequirements, ...publicRequirements, ...unavailablePublicRequirements]);
      const hasLocalIssues = item.status === 'FAIL'
        || (item.evidence?.errors || []).length > 0
        || (item.evidence?.missingQuestions || []).length > 0
        || methodDispatch.some(entry => entry.status !== 'READY' || entry.reasons?.length)
        || inputRequirements.some(input => !classifiedInputs.has(input))
        || inputRequirements.length === 0;
      if (hasLocalIssues) addGap(repairableGaps, item, 'LOCAL_REWORK');
      continue;
    }
    if (capabilityIsClosed(item)) continue;
    const questions = Array.isArray(item.evidence?.questions) ? item.evidence.questions : [];
    if (['solver_receipt', 'validation_integrity'].includes(item.id) && questions.length) {
      const groups = { local: [], input: [], review: [] };
      for (const question of questions) {
        if (capabilityIsClosed(question)) continue;
        const name = questionDirectory(question.question);
        const missingInputDependent = question.status !== 'FAIL'
          && question.caseExecutionStatus !== 'FAIL'
          && (item.id === 'solver_receipt'
            ? question.reason === 'RUN_MANIFEST_MISSING'
            : inputDependentValidationReasons.has(question.reason));
        if (missingInputDependent && (userInputQuestions.has(name) || unavailableQuestions.has(name))) groups.input.push(name);
        else if (item.id === 'validation_integrity' && documentedValidationLimitation(question)) groups.review.push(name);
        else groups.local.push(name);
      }
      if (groups.input.length) addGap(inputBlockedGaps, item, 'USER_INPUT_REQUIRED', { questions: groups.input });
      if (groups.review.length) addGap(humanReviewGaps, item, 'HUMAN_REVIEW', { questions: groups.review });
      if (groups.local.length) addGap(repairableGaps, item, 'LOCAL_REWORK', { questions: groups.local });
      continue;
    }
    if (item.id === 'paper_figures') {
      const short = questions.filter(q => q.missing);
      addGap(repairableGaps, item, 'LOCAL_REWORK', {
        questions: short.map(q => q.question),
        detail: short.map(q => q.question + ' 已引用 ' + q.count + ' 张，缺 ' + q.missing + ' 张').join('、'),
      });
      continue;
    }
    if (REPAIRABLE_CAPABILITY_IDS.has(item.id)) addGap(repairableGaps, item, 'LOCAL_REWORK');
    else addGap(humanReviewGaps, item, 'HUMAN_REVIEW');
  }
  return {
    eligible: repairableGaps.length === 0
      && inputBlockedGaps.length === 0
      && !humanReviewGaps.some(item => item.status === 'FAIL'),
    completionStatus: repairableGaps.length === 0
      && inputBlockedGaps.length === 0
      && !humanReviewGaps.some(item => item.status === 'FAIL')
      ? humanReviewGaps.length ? 'PARTIAL' : 'COMPLETE'
      : 'INCOMPLETE',
    repairableGaps,
    humanReviewGaps,
    inputBlockedGaps,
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
    assessSolverReceipts(workDir, options.taskId),
    assessEngineParticipation(workDir),
    assessValidationIntegrity(workDir),
    assessPaperTraceability(workDir),
    assessPaperFigures(workDir, options.plotQuestions),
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
  const eligibility = completionEligibility(capabilities, workDir);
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
    inputBlockedGaps: eligibility.inputBlockedGaps,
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
  unresolvedModelInputs,
  requiredUserInputs,
};
