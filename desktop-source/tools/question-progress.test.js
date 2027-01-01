'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const kernel = path.resolve(__dirname, '..', 'vendor', 'kernel-src');
const { assessQuestionFirstPass, solverExitCode } = require(path.join(kernel, 'src/services/modeling-v3/question-progress.js'));

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function makeWorkspace(questionIds) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-question-progress-'));
  writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
    schemaVersion: 'modeling-v3.problem-spec.2',
    questions: questionIds.map(id => ({ id })),
  });
  return workDir;
}

function writeReceipt(workDir, question, exitCode, outputPath) {
  const resultDir = path.join(workDir, '求解', question, '结果');
  fs.mkdirSync(resultDir, { recursive: true });
  const relativeOutput = path.relative(workDir, outputPath).replace(/\\/g, '/');
  writeJson(path.join(resultDir, 'run-manifest.json'), {
    question,
    solver: { exitCode },
    outputs: [{ path: relativeOutput, question }],
  });
}

test('a failed first question does not prevent later receipts from completing the first-pass queue', () => {
  const workDir = makeWorkspace(['问题一', '问题二', '问题三']);
  try {
    const secondOutput = path.join(workDir, '求解', '问题二', '结果', 'solution.json');
    fs.mkdirSync(path.dirname(secondOutput), { recursive: true });
    fs.writeFileSync(secondOutput, '{"value":2}\n', 'utf8');
    writeReceipt(workDir, '问题一', 1, path.join(workDir, '求解', '问题一', '结果', 'failed.json'));
    writeReceipt(workDir, '问题二', 0, secondOutput);

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.nextQuestion, '问题三');
    assert.deepEqual(progress.questions.map(item => item.firstPassStatus), [
      'FIRST_PASS_FAIL',
      'FIRST_PASS_PASS',
      'PENDING',
    ]);
    assert.deepEqual(progress.pendingQuestions.map(item => item.question), ['问题三']);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a null solver exit code cannot be inferred as a successful first pass', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    const output = path.join(workDir, '求解', '问题一', '结果', 'solution.json');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, '{"value":1}\n', 'utf8');
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json'), {
      solver: {},
      exitCode: null,
      outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/') }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('custom problem IDs map to the actual numbered solve directories', () => {
  const workDir = makeWorkspace(['q1', 'q2']);
  try {
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questionMarkers: ['问题一', '问题二'],
      questionDirectories: ['问题一', '问题二'],
      questions: [
        { id: 'q1', index: 1 },
        { id: 'q2', index: 2 },
      ],
    });
    for (const [question, directory] of [['q1', '问题一'], ['q2', '问题二']]) {
      const output = path.join(workDir, '求解', directory, '结果', 'solution.json');
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, '{"value":1}\n', 'utf8');
      writeJson(path.join(workDir, '求解', directory, '结果', 'run-manifest.json'), {
        solver: { exitCode: 0 },
        outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/') }],
      });
    }

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, true);
    assert.deepEqual(progress.questions.map(item => item.question), ['q1', 'q2']);
    assert.deepEqual(progress.questions.map(item => item.questionDirectory), ['问题一', '问题二']);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('question markers keep the first-pass queue active before a model plan exists', () => {
  const workDir = makeWorkspace([]);
  try {
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [],
      questionMarkers: ['问题一', '问题二', '问题三'],
      questionDirectories: ['问题一', '问题二', '问题三'],
    });
    fs.mkdirSync(path.join(workDir, '求解', '问题一'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题二'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题三'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '说明'), { recursive: true });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.expectedQuestionCount, 3);
    assert.equal(progress.complete, false);
    assert.deepEqual(progress.questions.map(item => item.question), ['问题一', '问题二', '问题三']);
    assert.equal(progress.nextQuestion, '问题一');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('existing numbered problem folders are a fallback when markers and model plans are absent', () => {
  const workDir = makeWorkspace([]);
  try {
    fs.mkdirSync(path.join(workDir, '求解', '问题一'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题二'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '说明'), { recursive: true });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.expectedQuestionCount, 2);
    assert.deepEqual(progress.questions.map(item => item.questionDirectory), ['问题一', '问题二']);
    assert.equal(progress.complete, false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('an incomplete model plan does not hide remaining questions already recognized from the problem', () => {
  const workDir = makeWorkspace([]);
  try {
    writeJson(path.join(workDir, '题目', 'problem-spec.json'), {
      schemaVersion: 'modeling-v3.problem-spec.2',
      questions: [],
      questionMarkers: ['问题一', '问题二', '问题三'],
      questionDirectories: ['问题一', '问题二', '问题三'],
    });
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: 'q1' }, { question: 'q2' }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.expectedQuestionCount, 3);
    assert.deepEqual(progress.questions.map(item => item.question), ['q1', 'q2', '问题三']);
    assert.deepEqual(progress.questions.map(item => item.questionDirectory), ['问题一', '问题二', '问题三']);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a later-only model ID maps to its matching directory and retains earlier discovered questions', () => {
  const workDir = makeWorkspace([]);
  try {
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: 'q2' }],
    });
    fs.mkdirSync(path.join(workDir, '求解', '问题一'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题二'), { recursive: true });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.expectedQuestionCount, 2);
    assert.deepEqual(progress.questions.map(item => item.question), ['问题一', 'q2']);
    assert.deepEqual(progress.questions.map(item => item.questionDirectory), ['问题一', '问题二']);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a partial model plan expands to later existing numbered problem folders', () => {
  const workDir = makeWorkspace([]);
  try {
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: 'q1' }, { question: 'q2' }],
    });
    fs.mkdirSync(path.join(workDir, '求解', '问题一'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题二'), { recursive: true });
    fs.mkdirSync(path.join(workDir, '求解', '问题三'), { recursive: true });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.expectedQuestionCount, 3);
    assert.deepEqual(progress.questions.map(item => item.question), ['q1', 'q2', '问题三']);
    assert.deepEqual(progress.questions.map(item => item.questionDirectory), ['问题一', '问题二', '问题三']);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a pure analytical first pass needs a nonempty question-local derivation artifact', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: '问题一', solutionMode: 'analytical' }],
    });
    const artifactPath = path.join(workDir, '求解', '问题一', '结果', '解析推导.md');
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
    fs.writeFileSync(artifactPath, '# 推导\n从题设关系可得……\n', 'utf8');
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_ANALYTIC',
        reason: '闭式推导已记录，待独立核验',
        analytic: {
          method: '利用守恒关系进行闭式推导',
          artifactPath: '求解/问题一/结果/解析推导.md',
        },
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, true);
    assert.equal(progress.questions[0].firstPassStatus, 'FIRST_PASS_ANALYTIC');
    assert.equal(progress.questions[0].reason, 'ANALYTIC_DERIVATION_RECORDED');
    assert.equal(progress.questions[0].scientificValidationStatus, undefined);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('analytical records cannot point to shared or missing artifacts', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'model-plan.json'), {
      models: [{ question: '问题一', solutionMode: 'analytical' }],
    });
    const sharedArtifact = path.join(workDir, '论文', '共享推导.md');
    fs.mkdirSync(path.dirname(sharedArtifact), { recursive: true });
    fs.writeFileSync(sharedArtifact, '推导', 'utf8');
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_ANALYTIC',
        analytic: { method: '解析推导', artifactPath: '论文/共享推导.md' },
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
    assert.equal(progress.questions[0].reason, 'ANALYTIC_DERIVATION_RECEIPT_MISSING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('an analytical first-pass record needs the matching analytical model-plan declaration', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    const artifactPath = path.join(workDir, '求解', '问题一', '结果', '解析推导.md');
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true });
    fs.writeFileSync(artifactPath, '# 推导\n公式与条件\n适用范围\n', 'utf8');
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_ANALYTIC',
        analytic: { method: '解析推导', artifactPath: '求解/问题一/结果/解析推导.md' },
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
    assert.equal(progress.questions[0].reason, 'ANALYTIC_MODE_NOT_DECLARED');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a failure label without a nonzero execution receipt cannot close first-pass coverage', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_FAIL',
        reason: '脚本失败',
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
    assert.equal(progress.questions[0].reason, 'FIRST_PASS_FAILURE_RECEIPT_MISSING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('unknown first-pass status needs a material, source, and impact and remains distinct from scientific validation', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        reason: '关键边界条件缺失',
        missingInputs: [{ description: '缺少恒温阶段环境温度' }],
      }],
    });

    const incomplete = assessQuestionFirstPass(workDir);
    assert.equal(incomplete.complete, false);
    assert.equal(incomplete.questions[0].reason, 'UNKNOWN_REQUIRES_MISSING_INPUTS');

    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        reason: '关键边界条件缺失',
        missingInputs: [{
          description: '恒温阶段环境温度',
          source: '题面或实验记录',
          sourceType: 'required_attachment',
          acquisitionStatus: 'ATTACHMENT_MISSING',
          impact: '无法计算恒温阶段的水分传递量',
        }],
      }],
    });

    const complete = assessQuestionFirstPass(workDir);
    assert.equal(complete.complete, true);
    assert.equal(complete.questions[0].firstPassStatus, 'FIRST_PASS_UNKNOWN');
    assert.equal(complete.questions[0].scientificValidationStatus, undefined);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('unknown first-pass inputs need the source category and acquisition status used by the completion gate', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        reason: '输入缺失',
        missingInputs: [{
          description: '边界温度',
          source: '题面附件',
          impact: '不能计算边界通量',
        }],
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
    assert.equal(progress.questions[0].reason, 'UNKNOWN_REQUIRES_MISSING_INPUTS');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a missing public input cannot close first-pass coverage until an external search was attempted', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        reason: '公开气象输入未找到',
        missingInputs: [{
          description: '当地逐日温度',
          source: '官方气象数据公开站点',
          sourceType: 'public_source',
          acquisitionStatus: 'RESEARCH_REQUIRED',
          impact: '不能完成温度边界驱动',
        }],
      }],
    });
    const pending = assessQuestionFirstPass(workDir);
    assert.equal(pending.complete, false);
    assert.equal(pending.questions[0].reason, 'PUBLIC_RESEARCH_REQUIRED');

    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        reason: '已检索公开渠道但未找到可核验序列',
        missingInputs: [{
          description: '当地逐日温度',
          source: '官方气象数据公开站点',
          sourceType: 'public_source',
          acquisitionStatus: 'PUBLIC_SOURCE_UNAVAILABLE',
          impact: '不能完成温度边界驱动',
          searchAttempt: {
            query: '当地 官方 气象 逐日温度',
            checkedAt: '2026-12-27',
            results: [],
          },
        }],
      }],
    });
    const searched = assessQuestionFirstPass(workDir);
    assert.equal(searched.complete, true);
    assert.equal(searched.questions[0].firstPassStatus, 'FIRST_PASS_UNKNOWN');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a state file with an unsupported schema cannot close a question', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'some-other-schema',
      questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_UNKNOWN', missingInputs: ['boundary data'] }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('workspace-level deliverable outputs preserve first-pass progress and advance to the next question', () => {
  const workDir = makeWorkspace(['问题一', '问题二']);
  try {
    const output = path.join(workDir, '数据', 'result1.xlsx');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, 'fixture workbook', 'utf8');
    writeReceipt(workDir, '问题一', 0, output);

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.questions[0].firstPassStatus, 'FIRST_PASS_PASS');
    assert.equal(progress.nextQuestion, '问题二');
    assert.equal(progress.questions[0].scientificValidationStatus, undefined);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('an explicit first-pass receipt cannot reuse a shared workspace output without a question link', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    const output = path.join(workDir, '数据', 'result1.xlsx');
    writeJson(output, { value: 1 });
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json'), {
      question: '问题一',
      solver: { exitCode: 0 },
      outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/') }],
    });
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_PASS', reason: '执行完成' }],
    });

    const missingLink = assessQuestionFirstPass(workDir);
    assert.equal(missingLink.complete, false);
    assert.equal(missingLink.questions[0].reason, 'FIRST_PASS_SUCCESS_RECEIPT_MISSING');

    writeJson(path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json'), {
      question: '问题一',
      solver: { exitCode: 0 },
      outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/'), question: '问题一' }],
    });
    const linked = assessQuestionFirstPass(workDir);
    assert.equal(linked.complete, true);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('inferred or pending receipts cannot use an unlinked shared output to close the queue', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    const output = path.join(workDir, '数据', 'result1.xlsx');
    writeJson(output, { value: 1 });
    writeJson(path.join(workDir, '求解', '问题一', '结果', 'run-manifest.json'), {
      question: '问题一',
      solver: { exitCode: 0 },
      outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/') }],
    });

    assert.equal(assessQuestionFirstPass(workDir).complete, false);

    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question: '问题一', firstPassStatus: 'PENDING' }],
    });
    const pending = assessQuestionFirstPass(workDir);
    assert.equal(pending.complete, false);
    assert.equal(pending.questions[0].firstPassStatus, 'PENDING');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('custom question IDs discover existing Chinese-numbered directories without extraction markers', () => {
  const workDir = makeWorkspace(['q1', 'q2']);
  try {
    const output = path.join(workDir, '求解', '问题一', '结果', 'solution.json');
    writeJson(output, { value: 1 });
    writeReceipt(workDir, '问题一', 0, output);

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.questions[0].questionDirectory, '问题一');
    assert.equal(progress.questions[0].firstPassStatus, 'FIRST_PASS_PASS');
    assert.equal(progress.nextQuestion, 'q2');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a later existing directory is never used as the earlier question receipt', () => {
  const workDir = makeWorkspace(['q1', 'q2']);
  try {
    const output = path.join(workDir, '求解', '问题二', '结果', 'solution.json');
    writeJson(output, { value: 2 });
    writeReceipt(workDir, '问题二', 0, output);

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.nextQuestion, 'q1');
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
    assert.equal(progress.questions[1].firstPassStatus, 'FIRST_PASS_PASS');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('a stale pending state does not discard an existing successful execution receipt', () => {
  const workDir = makeWorkspace(['问题一', '问题二']);
  try {
    const output = path.join(workDir, '求解', '问题一', '结果', 'solution.json');
    writeJson(output, { value: 1 });
    writeReceipt(workDir, '问题一', 0, output);
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{ question: '问题一', firstPassStatus: 'PENDING' }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.questions[0].firstPassStatus, 'FIRST_PASS_PASS');
    assert.equal(progress.nextQuestion, '问题二');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('an output outside the workspace cannot close first-pass coverage', () => {
  const workDir = makeWorkspace(['问题一']);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-outside-output-'));
  try {
    const output = path.join(outside, 'result.json');
    writeJson(output, { value: 1 });
    writeReceipt(workDir, '问题一', 0, output);

    assert.equal(assessQuestionFirstPass(workDir).complete, false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('a junction cannot turn an external deliverable into a workspace output', () => {
  const workDir = makeWorkspace(['问题一']);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-junction-output-'));
  const linkPath = path.join(workDir, '数据');
  try {
    writeJson(path.join(outside, 'result.json'), { value: 1 });
    fs.symlinkSync(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    writeReceipt(workDir, '问题一', 0, path.join(linkPath, 'result.json'));

    assert.equal(assessQuestionFirstPass(workDir).complete, false);
  } finally {
    fs.rmSync(linkPath, { force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('an external failure receipt reached through a junction cannot count as a question attempt', () => {
  const workDir = makeWorkspace(['问题一']);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-junction-receipt-'));
  const linkPath = path.join(workDir, '求解', '问题一', '结果');
  try {
    writeJson(path.join(outside, 'run-manifest.json'), { solver: { exitCode: 1 }, outputs: [] });
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    fs.symlinkSync(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].firstPassStatus, 'PENDING');
  } finally {
    fs.rmSync(linkPath, { force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('a receipt explicitly assigned to another question cannot close first-pass coverage', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    const output = path.join(workDir, '求解', '问题一', '结果', 'solution.json');
    writeJson(output, { value: 1 });
    writeJson(path.join(path.dirname(output), 'run-manifest.json'), {
      question: '问题二',
      solver: { exitCode: 0 },
      outputs: [{ path: path.relative(workDir, output).replace(/\\/g, '/') }],
    });

    assert.equal(assessQuestionFirstPass(workDir).complete, false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('every missing first-pass input must have a description, source, and impact', () => {
  const workDir = makeWorkspace(['问题一']);
  try {
    writeJson(path.join(workDir, '求解', 'question-first-pass.json'), {
      schemaVersion: 'modeling-v3.question-first-pass.1',
      questions: [{
        question: '问题一',
        firstPassStatus: 'FIRST_PASS_UNKNOWN',
        missingInputs: [
          { description: 'Private measurement', source: 'Private instrument log', impact: 'Needed for calibration' },
          { description: 'Another unrecorded input' },
        ],
      }],
    });

    const progress = assessQuestionFirstPass(workDir);

    assert.equal(progress.complete, false);
    assert.equal(progress.questions[0].reason, 'UNKNOWN_REQUIRES_MISSING_INPUTS');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('solver exit code parsing rejects absent and nonnumeric values while accepting legacy numeric strings', () => {
  for (const value of [null, undefined, '', '  ', false, true, {}, [], Number.NaN, Number.POSITIVE_INFINITY, 0.1]) {
    assert.equal(solverExitCode({ solver: { exitCode: value } }), null);
  }
  assert.equal(solverExitCode({ solver: { exitCode: 0 } }), 0);
  assert.equal(solverExitCode({ solver: { exitCode: '1' } }), 1);
  assert.equal(solverExitCode({ exitCode: '0' }), 0);
});

test('a repair can replace the current receipt without rewriting first-pass history', t => {
  const dir = makeWorkspace(['问题一']);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const state = path.join(dir, '求解/question-first-pass.json');
  writeJson(state, { schemaVersion: 'modeling-v3.question-first-pass.1',
    questions: [{ question: '问题一', firstPassStatus: 'FIRST_PASS_FAIL', reason: 'exit 7' }] });
  const result = path.join(dir, '求解/问题一/结果/value.csv');
  writeReceipt(dir, '问题一', 7, result);
  assert.equal(assessQuestionFirstPass(dir).complete, true);
  const archived = path.join(path.dirname(result), 'first-pass-receipt.json');
  fs.copyFileSync(path.join(path.dirname(result), 'run-manifest.json'), archived);
  writeReceipt(dir, '问题一', 0, result);
  assert.equal(assessQuestionFirstPass(dir).complete, false, 'no current output');
  fs.writeFileSync(result, 'x\n1\n');
  const report = assessQuestionFirstPass(dir);
  assert.equal(report.complete, true);
  assert.equal(report.questions[0].firstPassStatus, 'FIRST_PASS_FAIL');
  assert.equal(report.questions[0].repaired, true);
  fs.unlinkSync(archived);
  assert.equal(assessQuestionFirstPass(dir).complete, true, 'older projects retain coverage from a verified success');
  assert.equal(JSON.parse(fs.readFileSync(state)).questions[0].firstPassStatus, 'FIRST_PASS_FAIL');
});

test('repeated custom model labels do not advance the fallback directory index', t => {
  const dir = makeWorkspace([]);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const label of ['问题一', '问题二']) fs.mkdirSync(path.join(dir, '求解', label), { recursive: true });
  writeJson(path.join(dir, '求解/model-plan.json'), { models: ['A', 'A', 'B'].map(question => ({ question })) });
  assert.deepEqual(assessQuestionFirstPass(dir).questions.map(q => [q.question, q.questionDirectory]), [
    ['A', '问题一'], ['B', '问题二'],
  ]);
});

test('a multi-question model supplies each first-pass entry once when the spec has no questions', t => {
  const dir = makeWorkspace([]);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeJson(path.join(dir, '求解/model-plan.json'), {
    models: [{ questions: ['Q1', 'Q2'] }, { question: '问题一', questions: ['第 4 问'] }],
  });
  const progress = assessQuestionFirstPass(dir);
  assert.deepEqual(progress.questions.map(q => [q.question, q.questionDirectory]), [
    ['Q1', '问题1'], ['Q2', '问题2'], ['第 4 问', '问题4'],
  ]);
});
