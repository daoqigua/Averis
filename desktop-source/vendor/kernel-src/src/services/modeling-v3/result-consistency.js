'use strict';

const fs = require('node:fs');
const path = require('node:path');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function resolvePointer(root, locator) {
  if (!locator || typeof locator !== 'object') return { ok: false, reason: 'LOCATOR_MISSING' };
  const relative = String(locator.source || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!relative) return { ok: false, reason: 'SOURCE_MISSING' };
  const file = path.resolve(root, relative);
  if (!file.startsWith(path.resolve(root) + path.sep)) return { ok: false, reason: 'SOURCE_OUTSIDE_WORKSPACE' };
  if (!fs.existsSync(file)) return { ok: false, reason: 'SOURCE_NOT_FOUND' };
  if (!file.toLowerCase().endsWith('.json')) return { ok: false, reason: 'UNSUPPORTED_SOURCE_TYPE' };
  const payload = readJson(file);
  if (payload === null) return { ok: false, reason: 'SOURCE_UNPARSEABLE' };
  let value = payload;
  for (const key of String(locator.pointer || '').split('.')) {
    if (!key) continue;
    if (value && Array.isArray(value)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0 || index >= value.length) return { ok: false, reason: 'POINTER_NOT_FOUND' };
      value = value[index];
    } else if (value && typeof value === 'object' && key in value) {
      value = value[key];
    } else {
      return { ok: false, reason: 'POINTER_NOT_FOUND' };
    }
  }
  return { ok: true, value, file: relative };
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

const SCHEME_METADATA = Object.freeze([
  'objective',
  'constraints',
  'parameters',
  'assumptions',
  'evidence',
  'modelRef',
  'solver',
  'data',
  'unit',
  'direction',
]);

function schemeMetadata(spec) {
  const metadata = {};
  for (const key of SCHEME_METADATA) {
    if (spec?.[key] !== undefined) metadata[key] = spec[key];
  }
  return metadata;
}

function assessResultConsistency(workDir) {
  const file = path.join(workDir, '求解', '结果一致性.json');
  if (!fs.existsSync(file)) {
    return {
      schemaVersion: 'modeling-v3.result-consistency.1',
      status: 'NOT_APPLICABLE',
      reason: 'RESULT_CONSISTENCY_INPUT_MISSING',
      questions: [],
      problems: [],
      scope: 'Required only when a question has more than one candidate result.',
    };
  }
  const payload = readJson(file);
  if (!payload || !Array.isArray(payload.questions) || !payload.questions.length) {
    return {
      schemaVersion: 'modeling-v3.result-consistency.1',
      status: 'UNKNOWN',
      reason: 'RESULT_CONSISTENCY_INPUT_INVALID',
      questions: [],
      problems: [{ status: 'UNKNOWN', reason: 'RESULT_CONSISTENCY_INPUT_INVALID' }],
    };
  }
  const questions = [];
  const problems = [];
  for (const item of payload.questions) {
    const question = String(item?.question || '');
    const tolerance = numeric(item?.absoluteTolerance) ?? 0.01;
    const deliveredLocator = resolvePointer(workDir, item?.delivered);
    const deliveredValue = deliveredLocator.ok ? numeric(deliveredLocator.value) : null;
    const entry = {
      question,
      status: 'PASS',
      reason: 'SINGLE_DELIVERED_RESULT',
      delivered: null,
      recommended: null,
      schemes: [],
      variants: [],
    };
    if (!question || !deliveredLocator.ok || deliveredValue === null) {
      entry.status = 'FAIL';
      entry.reason = 'DELIVERED_RESULT_UNRESOLVED';
      entry.detail = { locator: item?.delivered || null, error: deliveredLocator.reason || 'VALUE_NOT_NUMERIC' };
      questions.push(entry);
      problems.push({ question, status: 'FAIL', reason: entry.reason, detail: entry.detail });
      continue;
    }
    const deliveredId = text(item.delivered.id) || 'delivered';
    entry.delivered = {
      id: deliveredId,
      role: 'delivered',
      value: deliveredValue,
      label: item.delivered.label || '',
      source: deliveredLocator.file,
      pointer: item.delivered.pointer || '',
      ...schemeMetadata(item.delivered),
    };
    entry.schemes.push(entry.delivered);
    if (item.delivered.declaredValue !== undefined) {
      const declared = numeric(item.delivered.declaredValue);
      if (declared === null || Math.abs(declared - deliveredValue) > tolerance) {
        entry.status = 'FAIL';
        entry.reason = 'DELIVERED_VALUE_MISMATCH';
        entry.detail = { declared, observed: deliveredValue, tolerance };
      }
    }
    const explicitVariants = Array.isArray(item.variants) && item.variants.length
      ? item.variants
      : (item.recommended ? [{ ...item.recommended, id: item.recommended.id || 'recommended', role: item.recommended.role || 'recommended' }] : []);
    const seenIds = new Set([deliveredId]);
    for (const variant of explicitVariants) {
      const id = text(variant?.id);
      if (!id) {
        entry.status = 'FAIL';
        entry.reason = 'SCHEME_ID_MISSING';
        entry.detail = { ...(entry.detail || {}), variant: variant || null };
        continue;
      }
      if (seenIds.has(id)) {
        entry.status = 'FAIL';
        entry.reason = 'SCHEME_ID_DUPLICATE';
        entry.detail = { ...(entry.detail || {}), duplicateId: id };
        continue;
      }
      seenIds.add(id);
      const locator = resolvePointer(workDir, variant);
      const value = locator.ok ? numeric(locator.value) : null;
      if (value === null) {
        entry.status = 'FAIL';
        entry.reason = 'RECOMMENDED_RESULT_UNRESOLVED';
        entry.detail = { ...(entry.detail || {}), variant: { locator: variant, error: locator.reason || 'VALUE_NOT_NUMERIC' } };
        continue;
      }
      const difference = Math.abs(value - deliveredValue);
      const scheme = {
        id,
        role: text(variant.role) || 'candidate',
        value,
        label: variant.label || '',
        source: locator.file,
        pointer: variant.pointer || '',
        difference,
        ...schemeMetadata(variant),
      };
      entry.schemes.push(scheme);
      entry.variants.push(scheme);
      if (!entry.recommended && (scheme.role === 'recommended' || id === 'recommended')) entry.recommended = scheme;
      if (difference > tolerance) {
        const explanation = text(variant.differenceExplanation) || text(item.differenceExplanation);
        if (!explanation) {
          entry.status = 'FAIL';
          entry.reason = 'UNEXPLAINED_RESULT_VARIANT';
          entry.detail = { ...(entry.detail || {}), variantId: id, difference, tolerance };
        } else if (entry.status === 'PASS') {
          entry.reason = 'RESULT_VARIANTS_EXPLAINED';
        }
        const declaredDifference = variant.difference !== undefined
          ? numeric(variant.difference)
          : (explicitVariants.length === 1 ? numeric(item.difference) : null);
        if (declaredDifference !== null && Math.abs(declaredDifference - difference) > tolerance) {
          entry.status = 'FAIL';
          entry.reason = 'RESULT_VARIANT_DIFFERENCE_MISMATCH';
          entry.detail = { ...(entry.detail || {}), variantId: id, declaredDifference, observedDifference: difference, tolerance };
        }
      }
    }
    if (item.paperValue) {
      const paperLocator = resolvePointer(workDir, item.paperValue);
      const paperNumber = paperLocator.ok ? numeric(paperLocator.value) : null;
      if (paperNumber === null || Math.abs(paperNumber - deliveredValue) > tolerance) {
        entry.status = 'FAIL';
        entry.reason = 'PAPER_LEAD_RESULT_MISMATCH';
        entry.detail = { paper: paperNumber, delivered: deliveredValue, tolerance };
      }
    }
    questions.push(entry);
    if (entry.status !== 'PASS') {
      problems.push({ question, status: entry.status, reason: entry.reason, detail: entry.detail || null });
    }
  }
  return {
    schemaVersion: 'modeling-v3.result-consistency.1',
    status: problems.some(item => item.status === 'FAIL') ? 'FAIL' : problems.length ? 'UNKNOWN' : 'PASS',
    questions,
    problems,
    scope: 'Every delivered result must resolve to a numeric source; alternative candidates must be declared and explained.',
  };
}

module.exports = { assessResultConsistency, resolvePointer };
