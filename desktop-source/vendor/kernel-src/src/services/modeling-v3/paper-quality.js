'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STRONG_TERMS = Object.freeze([
  '最优',
  '最佳',
  '完全可靠',
  '结论可靠',
  '显著优越',
  '严格证明',
  '必然',
  '全局最优',
  'optimal',
  'globally optimal',
  'best possible',
  'proven',
  'significantly superior',
  'fully reliable',
]);

const QUALIFIERS = Object.freeze([
  '在给定',
  '在本次',
  '在当前',
  '搜索范围',
  '候选库',
  '模型假设',
  '近似',
  '局部',
  '不构成',
  '尚未',
  '局限',
  'within',
  'given',
  'under the',
  'approximate',
  'local',
  'candidate',
  'not proven',
]);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function textOf(citation) {
  if (typeof citation === 'string') return citation.trim();
  if (!citation || typeof citation !== 'object') return '';
  return String(citation.title || citation.text || citation.name || citation.key || '').trim();
}

function citationKey(citation, index) {
  if (citation && typeof citation === 'object') {
    return String(citation.key || citation.id || citation.citationKey || citation.label || '').trim();
  }
  return 'ref-' + (index + 1);
}

function verifiedReference(citation) {
  if (!citation || typeof citation !== 'object') return false;
  if (citation.verified === true && (citation.doi || citation.isbn || citation.sourceSnapshot || citation.url)) {
    return true;
  }
  if (citation.verificationStatus === 'VERIFIED'
    && (citation.doi || citation.isbn || citation.sourceSnapshot || citation.url)) {
    return true;
  }
  if ((citation.doiVerified === true || citation.isbnVerified === true)
    && (citation.doi || citation.isbn)) {
    return true;
  }
  return false;
}

function auditReferences(payload) {
  const citations = Array.isArray(payload?.citations)
    ? payload.citations
    : (Array.isArray(payload?.references) ? payload.references : []);
  if (!citations.length) {
    return {
      status: 'NOT_APPLICABLE',
      reason: 'NO_REFERENCES_DECLARED',
      entries: [],
      findings: [],
      scope: 'No network lookup is performed; missing declarations are not treated as verified.',
    };
  }
  const entries = [];
  const findings = [];
  const keys = new Map();
  const titles = new Map();
  citations.forEach((citation, index) => {
    const key = citationKey(citation, index);
    const title = textOf(citation);
    const verified = verifiedReference(citation);
    if (keys.has(key)) {
      findings.push({ status: 'FAIL', reason: 'DUPLICATE_REFERENCE_KEY', key });
    } else {
      keys.set(key, citation);
    }
    const normalizedTitle = title.toLowerCase().replace(/\s+/g, ' ');
    if (normalizedTitle && titles.has(normalizedTitle)) {
      findings.push({ status: 'REVIEW_REQUIRED', reason: 'DUPLICATE_REFERENCE_TITLE', key, title });
    } else if (normalizedTitle) {
      titles.set(normalizedTitle, key);
    }
    if (!verified) {
      findings.push({ status: 'REVIEW_REQUIRED', reason: 'REFERENCE_NOT_INDEPENDENTLY_VERIFIED', key, title });
    }
    entries.push({
      key,
      title,
      authors: citation?.authors || citation?.author || null,
      year: citation?.year ?? null,
      doi: citation?.doi || null,
      isbn: citation?.isbn || null,
      publisher: citation?.publisher || null,
      url: citation?.url || null,
      verified,
      verificationBasis: verified
        ? (citation.doi || citation.isbn ? 'identifier' : 'publisher-or-source-snapshot')
        : 'UNVERIFIED_NO_NETWORK_LOOKUP',
    });
  });
  const inText = Array.isArray(payload?.inTextCitations)
    ? payload.inTextCitations.map(value => String(value).trim()).filter(Boolean)
    : null;
  if (inText) {
    for (const key of inText) {
      if (!keys.has(key)) {
        findings.push({ status: 'FAIL', reason: 'CITATION_KEY_NOT_IN_BIBLIOGRAPHY', key });
      }
    }
    for (const key of keys.keys()) {
      if (!inText.includes(key)) {
        findings.push({ status: 'REVIEW_REQUIRED', reason: 'BIBLIOGRAPHY_ENTRY_NOT_CITED', key });
      }
    }
  }
  const status = findings.some(item => item.status === 'FAIL')
    ? 'FAIL'
    : findings.length
      ? 'REVIEW_REQUIRED'
      : 'PASS';
  return {
    status,
    reason: status === 'PASS' ? null : 'REFERENCE_AUDIT_NOT_CLEAN',
    entries,
    findings,
    scope: 'Reference existence, identifier presence, duplicate detection and citation-to-bibliography correspondence. No network lookup is performed; absence of evidence is UNVERIFIED, never VERIFIED.',
  };
}

function nearbyQualifier(text, index, length) {
  const clause = text.slice(Math.max(0, index - 40), index).split(/[。！？；，,;！]/).pop().replace(/\s/g, '');
  if (/(?:不(?:能|可|足以)?|无法|未能|尚未)(?:证明|断言|称为|认为|说明|表明|将其解释为|推出)?(?:满足约束的|连续\/整数|全域|全局|真实|[一-龥]{1,6}或|真实[一-龥]{1,6}){0,2}$/.test(clause)) return true;
  const windowStart = Math.max(0, index - 48);
  const windowEnd = Math.min(text.length, index + length + 48);
  const window = text.slice(windowStart, windowEnd).toLowerCase();
  return QUALIFIERS.some(qualifier => window.includes(qualifier));
}

// "optimal control", "optimality conditions" and similar are domain terms, not
// claims that the produced solution is globally optimal.  Treating them as
// strong claims flagged a correct paper and blocked the paper gate.
const TERM_FALSE_POSITIVES = Object.freeze({
  'optimal': [
    /optimal[\s-]+control/i,
    /optimal[\s-]+control[\s-]+problem/i,
    /optimality\b/i,
    /sub[\s-]?optimal/i,
    /near[\s-]?optimal/i,
  ],
  '最优': [/最优控制/, /次优/, /近优/],
});

function isTermFalsePositive(text, index, term) {
  const patterns = TERM_FALSE_POSITIVES[term] || [];
  if (!patterns.length) return false;
  const windowStart = Math.max(0, index - 32);
  const window = text.slice(windowStart, index + term.length + 32);
  return patterns.some(pattern => pattern.test(window));
}

function auditClaims(paperText, evidence = {}) {
  const text = String(paperText || '');
  if (!text.trim()) {
    return { status: 'NOT_APPLICABLE', reason: 'PAPER_TEXT_EMPTY', claims: [], findings: [], scope: 'No claim scan performed.' };
  }
  const claims = [];
  for (const term of STRONG_TERMS) {
    let index = 0;
    while (index < text.length) {
      const found = text.indexOf(term, index);
      if (found < 0) break;
      index = found + term.length;
      if (isTermFalsePositive(text, found, term)) continue;
      const qualified = nearbyQualifier(text, found, term.length);
      claims.push({
        term,
        index: found,
        qualified,
        excerpt: text.slice(Math.max(0, found - 30), Math.min(text.length, found + term.length + 30)).replace(/\s+/g, ' '),
      });
    }
  }
  const weakEvidence = evidence.validationStatus !== 'PASS'
    || String(evidence.validationLevel || 'V0') === 'V0'
    || String(evidence.validationLevel || 'V0') === 'V1'
    || (evidence.qualityStatus && evidence.qualityStatus !== 'PASS');
  const claimCeiling = String(evidence.domainClaimCeiling || 'UNKNOWN');
  const domainLimited = ['CENTER_ONLY', 'BOUNDED'].includes(claimCeiling);
  const unqualified = claims.filter(item => !item.qualified);
  const findings = [];
  if (weakEvidence && unqualified.length) {
    findings.push({
      status: 'REVIEW_REQUIRED',
      reason: 'STRONG_CLAIM_WITH_WEAK_EVIDENCE',
      count: unqualified.length,
      terms: [...new Set(unqualified.map(item => item.term))],
    });
  }
  if (domainLimited && unqualified.length) {
    findings.push({
      status: 'REVIEW_REQUIRED',
      reason: 'STRONG_CLAIM_EXCEEDS_DOMAIN_FIDELITY',
      claimCeiling,
      count: unqualified.length,
      terms: [...new Set(unqualified.map(item => item.term))],
    });
  }
  return {
    status: findings.length ? 'REVIEW_REQUIRED' : 'PASS',
    reason: findings.length ? 'CLAIM_STRENGTH_EXCEEDS_EVIDENCE' : null,
    evidence: {
      validationStatus: evidence.validationStatus || 'UNKNOWN',
      validationLevel: evidence.validationLevel || 'UNKNOWN',
      qualityStatus: evidence.qualityStatus || 'UNKNOWN',
      weakEvidence,
      claimCeiling,
      domainLimited,
    },
    claims,
    findings,
    scope: 'Advisory language gate only; it never rewrites the paper and never upgrades evidence.',
  };
}

function assessPaperQuality(workDir, context = {}) {
  const inputPath = path.join(workDir, '论文', 'paper-consistency-input.json');
  const reportPath = path.join(workDir, '论文', 'paper-consistency-report.json');
  const input = fs.existsSync(inputPath) ? readJson(inputPath) : null;
  const paperReport = fs.existsSync(reportPath) ? readJson(reportPath) : null;
  // Without the paper body the claim scan silently returned NOT_APPLICABLE, so
  // "paper quality" looked green while nothing had been checked.  Fall back to
  // the extracted body the consistency step already produced.
  let paperText = paperReport?.paperText || input?.paperText || paperReport?.text || '';
  // The consistency validator extracts the compiled PDF body; reuse it instead
  // of re-running extraction and instead of scanning an empty string.
  if (!String(paperText || '').trim()) {
    const texMain = path.join(workDir, '论文', '论文.tex');
    try {
      if (fs.existsSync(texMain)) {
        const tex = fs.readFileSync(texMain, 'utf8');
        const stripped = tex
          .replace(/%.*$/gm, '')
          .replace(/\\(?:begin|end)\{[^}]*\}/g, ' ')
          .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?(?:\{[^{}]*\})?/g, ' ')
          .replace(/[{}$&#_^~]/g, ' ');
        if (stripped.trim().length > 200) paperText = stripped;
      }
    } catch { /* keep the original empty body */ }
  }
  const hasBody = Boolean(String(paperText).trim());
  const domainAudit = context.domainAudit || null;
  const objectiveAudit = context.objectiveAudit || null;
  const benchmarkAudit = context.benchmarkAudit || null;
  const references = auditReferences(input || {});
  const claims = auditClaims(paperText, {
    ...context,
    domainClaimCeiling: domainAudit?.claimCeiling || 'UNKNOWN',
  });
  // An absent body stays NOT_APPLICABLE (there is nothing to scan), but a paper
  // that was compiled without an extractable body must not look like a pass.
  const pdfPath = path.join(workDir, '论文', '论文.pdf');
  let pdfBytes = 0;
  try { pdfBytes = fs.statSync(pdfPath).size; } catch { pdfBytes = 0; }
  const claimAudit = (!hasBody && pdfBytes > 5000)
    ? { ...claims, status: 'REVIEW_REQUIRED', reason: 'PAPER_BODY_NOT_EXTRACTED' }
    : claims;
  const statuses = [references.status, claimAudit.status].filter(status => status !== 'NOT_APPLICABLE');
  const status = statuses.includes('FAIL')
    ? 'FAIL'
    : statuses.includes('REVIEW_REQUIRED')
      ? 'REVIEW_REQUIRED'
      : statuses.length
        ? 'PASS'
        : 'NOT_APPLICABLE';
  const report = {
    schemaVersion: 'modeling-v3.paper-quality.1',
    generatedAt: new Date().toISOString(),
    status,
    referenceAudit: references,
    claimAudit,
    semantics: {
      domain: domainAudit
        ? { status: domainAudit.status, claimCeiling: domainAudit.claimCeiling, problems: domainAudit.problems || [] }
        : null,
      objective: objectiveAudit
        ? { status: objectiveAudit.status, problems: objectiveAudit.problems || [] }
        : null,
      benchmark: benchmarkAudit
        ? { status: benchmarkAudit.status, problems: benchmarkAudit.problems || [] }
        : null,
    },
    paperConsistencyStatus: paperReport?.status || 'UNKNOWN',
    findings: [
      ...references.findings.map(item => ({ ...item, scope: 'reference' })),
      ...claimAudit.findings.map(item => ({ ...item, scope: 'claim' })),
    ],
    scope: 'Generic paper governance: reference identity and claim strength only. Deterministic text checks do not prove scientific correctness.',
  };
  const out = path.join(workDir, '论文', 'paper-quality-report.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  return { ...report, reportPath: out };
}

module.exports = {
  STRONG_TERMS,
  QUALIFIERS,
  auditReferences,
  auditClaims,
  assessPaperQuality,
};
