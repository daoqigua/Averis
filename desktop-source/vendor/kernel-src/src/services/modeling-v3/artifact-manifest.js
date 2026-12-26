'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildArtifactCategories } = require('./provenance');

const EXCLUDED = new Set(['建模产物清单.json', '任务记忆.solve.md', '任务记忆.modify.md', '修改索引.md']);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function classify(rel) {
  const p = rel.toLowerCase();
  if (p.startsWith('题目/')) return 'input';
  if (p.startsWith('数据/')) return 'input';
  if (p.includes('/图片/') || p.includes('/figures/') || /\.(png|jpg|jpeg|svg|pdf)$/i.test(p) && p.includes('求解/')) return 'figure';
  if (p.startsWith('求解/') && /\.(py|r|m|jl|js)$/i.test(p)) return 'code';
  if (p.startsWith('求解/')) return 'result';
  if (p.startsWith('论文/')) return 'paper';
  if (p.endsWith('problem-spec.json') || p.endsWith('validation-report.json')) return 'metadata';
  return 'other';
}

function collectFiles(workDir) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const rel = path.relative(workDir, full).replace(/\\/g, '/');
        if (EXCLUDED.has(rel)) continue;
        const stat = fs.statSync(full);
        out.push({ relativePath: rel, kind: classify(rel), bytes: stat.size, sha256: sha256File(full) });
      }
    }
  };
  walk(workDir);
  return out.sort((a, b) => a.relativePath.localeCompare(b.relativePath, 'zh-CN'));
}

function buildQuestionGroups(workDir, files, plotUsage) {
  const groups = new Map();
  for (const file of files) {
    const parts = file.relativePath.split('/');
    if (parts.length < 3 || parts[0] !== '求解' || !/^问题/.test(parts[1])) continue;
    const question = parts[1];
    if (!groups.has(question)) groups.set(question, {
      question, files: [], codeFiles: [], dataFiles: [], resultFiles: [], figureFiles: [], validationFiles: [],
      dependencies: { linkedSourceQuestions: [], independent: true },
      plotUsage: { usesCommonPlotHelper: false, scriptCount: 0, figureCount: 0 },
    });
    const group = groups.get(question);
    group.files.push(file.relativePath);
    if (file.kind === 'code') group.codeFiles.push(file.relativePath);
    if (file.kind === 'input') group.dataFiles.push(file.relativePath);
    if (file.kind === 'result') group.resultFiles.push(file.relativePath);
    if (file.kind === 'figure') group.figureFiles.push(file.relativePath);
    if (/validation-report\.json$/i.test(file.relativePath)) group.validationFiles.push(file.relativePath);
  }
  const usage = plotUsage && Array.isArray(plotUsage.questions) ? plotUsage.questions : [];
  for (const group of groups.values()) {
    const found = usage.find(x => x && x.question === group.question);
    if (found) group.plotUsage = { ...group.plotUsage, ...found };
    const refs = [];
    for (const rel of group.codeFiles) {
      try {
        const text = fs.readFileSync(path.join(workDir, rel), 'utf8');
        for (const m of text.matchAll(/问题([一二三四五六七八九十])[^\n]{0,80}\.(?:npz|xlsx|json)/g)) refs.push('问题' + m[1]);
      } catch {}
    }
    group.dependencies = { linkedSourceQuestions: [...new Set(refs)], independent: refs.length === 0 };
  }
  return [...groups.values()].sort((a, b) => a.question.localeCompare(b.question, 'zh-CN'));
}

function buildArtifactManifest(workDir, options = {}) {
  const files = collectFiles(workDir);
  let resources = {status:'UNKNOWN',reason:'No task resource provenance'};
  try { resources = require('../resource-resolution').resolveTaskResources(workDir).record; }
  catch(e) { if (fs.existsSync(path.join(workDir,'.parse-resource-provenance.json'))) resources={status:'FAIL',reason:e.message}; }
  return {
    schemaVersion: 'modeling-v3.artifact-manifest.1',
    generatedAt: new Date().toISOString(),
    resources,
    status: options.status || 'completed',
    executionStatus: options.status || 'completed',
    qualityStatus: options.quality?.status || ([options.validation, options.paper].some(x => x?.status === 'FAIL') ? 'FAIL' : 'UNKNOWN'),
    quality: {
      mathematics: options.validation?.status || 'UNKNOWN',
      scientificValidation: options.validation?.scientificValidationStatus || options.validation?.status || 'UNKNOWN',
      execution: options.lifecycle?.executionStatus || options.status || 'UNKNOWN',
      completion: options.lifecycle?.completionStatus || 'UNKNOWN',
      paperConsistency: options.paper?.status || 'UNKNOWN',
      paperQuality: options.paperQuality?.status || 'UNKNOWN',
      modelOrganization: options.modelingCore?.status || options.modelPlan?.status || 'UNKNOWN',
      engineUsage: options.modelingCore?.engineUsage?.status || 'UNKNOWN',
      metricContract: options.modelingCore?.metricContract?.status || 'NOT_APPLICABLE',
      scientificConclusion: 'REVIEW_REQUIRED',
      scope: 'Only explicitly executed deterministic checks are verified; execution completion is not scientific approval',
    },
    modelingCore: options.modelingCore || { status: 'UNKNOWN', reason: '任务收尾未提供模型组织评估' },
    lifecycle: options.lifecycle || {
      phase: 'UNKNOWN',
      executionStatus: options.status || 'completed',
      qualityStatus: 'UNKNOWN',
      scientificValidationStatus: 'UNKNOWN',
    },
    provenance: options.provenance || null,
    provenanceEnvelope: options.provenanceEnvelope || null,
    task: {
      taskId: options.taskId || '',
      model: options.model || '',
      solveScheme: options.solveScheme || '',
      paperFormat: options.paperFormat || '',
    },
    usage: {
      usageSource: options.usageSource || 'unknown',
      requestTracking: options.requestTracking || null,
      inputTokens: Number(options.inputTokens || 0),
      outputTokens: Number(options.outputTokens || 0),
      cacheReadTokens: Number(options.cacheReadTokens || 0),
      cacheWriteTokens: Number(options.cacheWriteTokens || 0),
      retries: Number(options.retries || 0),
      estimatedCost: options.estimatedCost == null ? null : Number(options.estimatedCost),
    },
    dependencies: options.dependencies || {},
    validation: options.validation || { status: 'UNKNOWN', reason: '任务收尾未提供 validation summary' },
    paper: options.paper || { status: 'UNKNOWN', reason: '任务收尾未提供 paper consistency report' },
    plotUsage: options.plotUsage || { schemaVersion: 'modeling-v3.plot-usage.1', questions: [] },
    files,
    artifactCategories: buildArtifactCategories(files),
    questions: buildQuestionGroups(workDir, files, options.plotUsage),
  };
}

function writeArtifactManifest(workDir, manifest) {
  const out = path.join(workDir, '建模产物清单.json');
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return out;
}

module.exports = { buildArtifactManifest, writeArtifactManifest, collectFiles, classify };

