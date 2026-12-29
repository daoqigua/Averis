'use strict';

const LEVELS = Object.freeze(['V0', 'V1', 'V2', 'V3', 'V4']);
const CASE_STATUSES = Object.freeze(['PASS', 'FAIL', 'UNKNOWN', 'REVIEW_REQUIRED']);
const INDEPENDENT_INPUT_ORIGINS = new Set([
  'independent-source',
  'independent-fixture',
  'independent-dataset',
  'external-source',
  'external-dataset',
  'authoritative-dataset',
  'field-data',
  'official-dataset',
  // The competition/assignment dataset is supplied before any solver runs, so
  // an independent re-implementation that reads the same raw file is not
  // "derived from the solver".  Without this every real problem statement
  // dataset is downgraded to V1 and the task can never close.
  'provided-dataset',
  'provided-data',
  'problem-dataset',
  'provided_dataset',
  'provided_data',
  'problem_dataset',
]);
const SOLVER_INPUT_ORIGINS = new Set([
  'solver-result',
  'solver-output',
  'derived-from-solver',
  'shared-solver-result',
  'solution-parameters',
]);

function levelRank(level) {
  const index = LEVELS.indexOf(String(level || '').toUpperCase());
  return index < 0 ? -1 : index;
}

function evidenceOf(item) {
  const value = item?.validation && typeof item.validation === 'object'
    ? item.validation
    : (item?.provenance && typeof item.provenance === 'object' ? item.provenance : {});
  return value;
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function inputProvenanceOf(metadata) {
  const input = metadata.inputProvenance && typeof metadata.inputProvenance === 'object'
    ? metadata.inputProvenance
    : {};
  return {
    source: String(input.source || metadata.validationInputSource || ''),
    producedBy: String(input.producedBy || input.producerProgramId || metadata.inputProducedBy || ''),
    sha256: String(input.sha256 || metadata.validationInputSha256 || metadata.inputSha256 || ''),
    origin: String(input.origin || metadata.inputOrigin || '').toLowerCase(),
  };
}

function independentInputStatus(metadata) {
  const input = inputProvenanceOf(metadata);
  if (metadata.usesSolverResultAsInput === true || SOLVER_INPUT_ORIGINS.has(input.origin)) {
    return {
      independent: false,
      reason: 'VALIDATION_INPUT_DERIVED_FROM_SOLVER_RESULT',
      input,
    };
  }
  if (metadata.reusesSolverParameters === true) {
    return {
      independent: false,
      reason: 'VALIDATION_REUSES_SOLVER_PARAMETERS',
      input,
    };
  }
  if (!input.origin) {
    return {
      independent: false,
      reason: 'VALIDATION_INPUT_ORIGIN_MISSING',
      input,
    };
  }
  if (!INDEPENDENT_INPUT_ORIGINS.has(input.origin)) {
    return {
      independent: false,
      reason: 'VALIDATION_INPUT_ORIGIN_NOT_INDEPENDENT',
      input,
    };
  }
  if (!nonEmpty(input.source)) {
    return {
      independent: false,
      reason: 'VALIDATION_INPUT_SOURCE_MISSING',
      input,
    };
  }
  if (!nonEmpty(input.sha256) && !nonEmpty(input.producedBy)) {
    return {
      independent: false,
      reason: 'VALIDATION_INPUT_PROVENANCE_INCOMPLETE',
      input,
    };
  }
  return { independent: true, reason: null, input };
}

function externalStatus(metadata) {
  const externalReference = metadata.external === true
    || metadata.referenceType === 'external'
    || metadata.referenceType === 'authoritative-dataset';
  if (!externalReference) return { external: false, verified: false, reason: null };
  const referenceId = String(
    metadata.referenceId
      || metadata.doi
      || metadata.isbn
      || metadata.url
      || metadata.externalReferenceId
      || '',
  ).trim();
  const dataIdentity = String(
    metadata.externalDataSha256
      || metadata.referenceSha256
      || metadata.datasetId
      || metadata.referenceSnapshot
      || metadata.externalData?.sha256
      || metadata.externalData?.datasetId
      || '',
  ).trim();
  if (!referenceId || !dataIdentity) {
    return {
      external: true,
      verified: false,
      reason: 'EXTERNAL_REFERENCE_UNVERIFIED',
    };
  }
  return { external: true, verified: true, reason: null, referenceId, dataIdentity };
}

function officialStatus(metadata) {
  const officialProtocol = metadata.protocol === 'official' || metadata.official === true;
  if (!officialProtocol) return { official: false, verified: false, reason: null };
  const officialCaseCode = nonEmpty(metadata.officialCaseCode);
  const officialLog = nonEmpty(metadata.officialLog);
  const officialIdentity = nonEmpty(metadata.officialSource)
    || nonEmpty(metadata.officialResultHash)
    || nonEmpty(metadata.officialResult);
  if (!officialCaseCode || !officialLog || !officialIdentity) {
    return {
      official: true,
      verified: false,
      reason: 'OFFICIAL_PROTOCOL_CLAIM_WITHOUT_CASE_CODE_LOG_OR_SOURCE',
    };
  }
  return { official: true, verified: true, reason: null };
}

function classifyValidation(item) {
  const metadata = evidenceOf(item);
  const declaredLevel = String(metadata.level || '').toUpperCase() || null;
  const hasChecks = Array.isArray(item?.checks) && item.checks.length > 0;
  const independentImplementation = metadata.independentImplementation === true;
  const validationProgramId = metadata.validationProgramId || null;
  const solverProgramId = metadata.solverProgramId || null;
  const programsDeclared = nonEmpty(validationProgramId) && nonEmpty(solverProgramId);
  const distinctPrograms = programsDeclared && validationProgramId !== solverProgramId;
  const distinctProgramHashes = !(
    nonEmpty(metadata.validationProgramHash)
    && nonEmpty(metadata.solverProgramHash)
    && metadata.validationProgramHash === metadata.solverProgramHash
  );
  const distinctAlgorithms = !(
    nonEmpty(metadata.algorithmId)
    && nonEmpty(metadata.solverAlgorithmId)
    && metadata.algorithmId === metadata.solverAlgorithmId
  );
  const inputAudit = independentInputStatus(metadata);
  const external = externalStatus(metadata);
  const official = officialStatus(metadata);

  let observedLevel = 'V0';
  let reason = 'NO_EXECUTED_CHECK';
  if (hasChecks) {
    observedLevel = 'V1';
    reason = 'INTERNAL_CONSISTENCY_CHECK';
  }

  let independenceReason = null;
  if (independentImplementation && hasChecks) {
    if (!programsDeclared) {
      independenceReason = 'SOLVER_OR_VALIDATION_PROGRAM_ID_MISSING';
    } else if (!distinctPrograms) {
      independenceReason = 'SAME_PROGRAM_DECLARED_AS_INDEPENDENT';
    } else if (!distinctProgramHashes) {
      independenceReason = 'SAME_PROGRAM_HASH_DECLARED_AS_INDEPENDENT';
    } else if (!distinctAlgorithms) {
      independenceReason = 'VALIDATION_ALGORITHM_NOT_INDEPENDENT';
    } else if (!inputAudit.independent) {
      independenceReason = inputAudit.reason;
    }
  } else if (independentImplementation && !hasChecks) {
    independenceReason = 'INDEPENDENT_CLAIM_WITHOUT_EXECUTED_CHECK';
  }

  const independentlySupported = independentImplementation
    && hasChecks
    && !independenceReason;
  if (independentlySupported) {
    observedLevel = 'V2';
    reason = 'INDEPENDENT_IMPLEMENTATION';
  }
  if (hasChecks && external.verified && levelRank(observedLevel) < levelRank('V3')) {
    observedLevel = 'V3';
    reason = 'EXTERNAL_REFERENCE';
  } else if (external.external && !external.verified && !independenceReason) {
    reason = external.reason;
  }
  if (hasChecks && official.verified) {
    observedLevel = 'V4';
    reason = 'OFFICIAL_PROTOCOL_EVIDENCE';
  } else if (official.official && !official.verified && !independenceReason) {
    reason = official.reason;
  }
  if (independenceReason) reason = independenceReason;

  const downgraded = Boolean(declaredLevel && levelRank(declaredLevel) > levelRank(observedLevel));
  return {
    declaredLevel,
    observedLevel,
    downgraded,
    reason,
    independenceReason,
    independent: observedLevel === 'V2' || observedLevel === 'V3' || observedLevel === 'V4',
    independentImplementation,
    independentInput: inputAudit.independent,
    inputOrigin: inputAudit.input.origin || null,
    inputProvenance: inputAudit.input,
    external: external.external,
    externalVerified: external.verified,
    official: official.verified,
    officialClaim: official.official,
    metadataPresent: Object.keys(metadata).length > 0,
    hasChecks,
  };
}

function normalizedCaseStatus(item) {
  if (CASE_STATUSES.includes(item?.status)) return item.status;
  if (CASE_STATUSES.includes(item?.caseStatus)) return item.caseStatus;
  return 'UNKNOWN';
}

function auditCase(item) {
  const classification = classifyValidation(item);
  const status = normalizedCaseStatus(item);
  const reasons = [];
  let auditStatus = 'PASS';
  if (status === 'FAIL') {
    auditStatus = 'FAIL';
    reasons.push('VALIDATION_CASE_FAILED');
  } else if (status !== 'PASS') {
    auditStatus = status;
    reasons.push('VALIDATION_CASE_NOT_PASS');
  }
  const reportedStatus = item?.reportedStatus || item?.validation?.declaredStatus || null;
  if (reportedStatus && CASE_STATUSES.includes(reportedStatus) && reportedStatus !== status) {
    if (auditStatus === 'PASS') auditStatus = 'REVIEW_REQUIRED';
    reasons.push('VALIDATION_STATUS_CONFLICT');
  }
  if (classification.downgraded) {
    if (auditStatus === 'PASS') auditStatus = 'REVIEW_REQUIRED';
    reasons.push('DECLARED_VALIDATION_LEVEL_UNSUPPORTED');
  }
  if (classification.independenceReason) {
    if (auditStatus === 'PASS') auditStatus = 'REVIEW_REQUIRED';
    reasons.push(classification.independenceReason);
  }
  if (classification.reason && [
    'EXTERNAL_REFERENCE_UNVERIFIED',
    'OFFICIAL_PROTOCOL_CLAIM_WITHOUT_CASE_CODE_LOG_OR_SOURCE',
  ].includes(classification.reason)) {
    reasons.push(classification.reason);
  }
  if (levelRank(classification.observedLevel) < levelRank('V2') && auditStatus === 'PASS') {
    auditStatus = 'REVIEW_REQUIRED';
    reasons.push('INDEPENDENT_VALIDATION_NOT_ESTABLISHED');
  }
  if (!classification.hasChecks && auditStatus === 'PASS') {
    auditStatus = 'UNKNOWN';
    reasons.push('NO_EXECUTED_CHECK');
  }
  return {
    id: item?.id || item?.caseId || '',
    question: item?.question || '',
    taskId: item?.taskId || '',
    type: item?.type || '',
    caseStatus: status,
    status: auditStatus,
    auditStatus,
    validationInput: item?.validationInput || '',
    validationReport: item?.validationReport || '',
    provenancePath: item?.provenancePath || '',
    ...classification,
    reasons: [...new Set(reasons)],
  };
}

function aggregateStatus(audited) {
  if (audited.some(x => x.status === 'FAIL')) return 'FAIL';
  if (audited.some(x => x.status === 'REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  if (audited.some(x => x.status === 'UNKNOWN')) return 'UNKNOWN';
  if (audited.length && audited.every(x => x.status === 'PASS')) return 'PASS';
  return 'UNKNOWN';
}

// Case-level status is deliberately strict: a V1 self-check stays
// REVIEW_REQUIRED so it is never presented as independent evidence.  At
// question level the contract is different: one genuinely independent case that
// executed and passed is enough to close the question, while a self-check that
// is still under review must not keep the whole task in an endless rework loop.
function auditQuestionStatus(audited) {
  const list = Array.isArray(audited) ? audited.filter(Boolean) : [];
  if (!list.length) return { status: 'UNKNOWN', reason: 'VALIDATION_CASES_MISSING' };
  if (list.some(x => x.status === 'FAIL')) {
    return { status: 'FAIL', reason: 'VALIDATION_CASE_FAILED' };
  }
  const independentlyPassed = list.filter(x => x.independent === true && x.status === 'PASS');
  if (independentlyPassed.length) return { status: 'PASS', reason: 'INDEPENDENT_VALIDATION_PRESENT' };
  if (list.some(x => x.status === 'REVIEW_REQUIRED')) {
    return { status: 'REVIEW_REQUIRED', reason: 'INDEPENDENT_VALIDATION_MISSING' };
  }
  if (list.some(x => x.status === 'UNKNOWN')) {
    return { status: 'UNKNOWN', reason: 'VALIDATION_STATUS_UNKNOWN' };
  }
  return { status: 'REVIEW_REQUIRED', reason: 'INDEPENDENT_VALIDATION_MISSING' };
}

function auditValidationCases(cases, options = {}) {
  const list = Array.isArray(cases) ? cases.filter(Boolean) : [];
  if (!list.length) {
    return {
      schemaVersion: 'modeling-v3.validation-audit.2',
      authority: 'validation-audit',
      status: 'UNKNOWN',
      validationStatus: 'UNKNOWN',
      independentValidationStatus: 'UNKNOWN',
      cases: [],
      highestLevel: 'V0',
      independentCaseCount: 0,
      officialCaseCount: 0,
      errors: ['VALIDATION_CASES_MISSING'],
      minimumRequestedLevel: options.minimumLevel || 'V2',
      scope: 'Validation independence and evidence-level audit.',
      scientificConclusionStatus: 'REVIEW_REQUIRED',
    };
  }
  const audited = list.map(auditCase);
  const errors = [];
  if (audited.some(x => x.status === 'FAIL')) errors.push('VALIDATION_FAILURE');
  if (audited.some(x => x.status === 'REVIEW_REQUIRED')) errors.push('INDEPENDENCE_OR_LEVEL_REVIEW_REQUIRED');
  if (audited.some(x => x.status === 'UNKNOWN')) errors.push('VALIDATION_EVIDENCE_UNKNOWN');
  const highestLevel = audited
    .map(x => x.observedLevel)
    .sort((a, b) => levelRank(b) - levelRank(a))[0] || 'V0';
  const status = aggregateStatus(audited);
  const questionStatus = auditQuestionStatus(audited);
  return {
    schemaVersion: 'modeling-v3.validation-audit.2',
    authority: 'validation-audit',
    status,
    questionStatus: questionStatus.status,
    questionStatusReason: questionStatus.reason,
    validationStatus: status,
    independentValidationStatus: status,
    cases: audited,
    highestLevel,
    independentCaseCount: audited.filter(x => x.independent && x.status === 'PASS').length,
    officialCaseCount: audited.filter(x => x.official && x.status === 'PASS').length,
    minimumRequestedLevel: options.minimumLevel || 'V2',
    errors: [...new Set(errors)],
    scope: 'PASS only means the declared validation level is supported by recorded evidence.',
    scientificConclusionStatus: 'REVIEW_REQUIRED',
  };
}

module.exports = {
  LEVELS,
  CASE_STATUSES,
  levelRank,
  classifyValidation,
  auditCase,
  auditValidationCases,
};
