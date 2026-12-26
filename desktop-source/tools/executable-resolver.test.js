'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('packaged solver probe recognizes the SDK executable under nested @anthropic-ai package', t => {
  const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'averis-solver-probe-'));
  const executable = path.join(
    resources,
    'app.asar.unpacked',
    'node_modules',
    '@anthropic-ai',
    'claude-agent-sdk',
    'node_modules',
    '@anthropic-ai',
    'claude-agent-sdk-win32-x64',
    'claude.exe'
  );
  fs.mkdirSync(path.dirname(executable), { recursive: true });
  fs.writeFileSync(executable, 'fixture');

  const originalResources = process.env.PARSE_REAL_RESOURCES;
  process.env.PARSE_REAL_RESOURCES = resources;
  delete require.cache[require.resolve('../vendor/kernel-src/src/services/task/executable')];
  const resolver = require('../vendor/kernel-src/src/services/task/executable');

  t.after(() => {
    if (originalResources === undefined) delete process.env.PARSE_REAL_RESOURCES;
    else process.env.PARSE_REAL_RESOURCES = originalResources;
    delete require.cache[require.resolve('../vendor/kernel-src/src/services/task/executable')];
    fs.rmSync(resources, { recursive: true, force: true });
  });

  const probe = resolver.getSolverExecutableProbeResult();
  assert.equal(probe.resolvedExecutable, executable);
  assert.ok(
    probe.candidateStatuses.some(candidate => candidate.path === executable && candidate.status === 'ok'),
    'the preflight candidate list must include the executable returned by the actual runtime resolver'
  );
});
