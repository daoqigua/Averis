'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const fs=require('node:fs');
const scratch=process.env.AVERIS_TEST_SCRATCH||path.join(root,'.yanagent','tests');
fs.mkdirSync(scratch,{recursive:true});
const files=[
  'tools/project-compile.test.js','tools/file-write-atomic.test.js','tools/workbench.test.js','tools/workspace-async.test.js','tools/responses-adapter.test.js','tools/proxy-responses.test.js','tools/survey-prompt.test.js','tools/connections-ui.test.js','tools/runner-env.test.js','tools/mock-model-server.test.js','tools/ui-next-v5.test.js','tools/workbench-ui-v51.test.js','tools/workbench-pdf-fixes.test.js','tools/editor-preservation.test.js','tools/workbench-welcome.test.js','tools/workbench-welcome-style.test.js','tools/workbench-project-type-illustrations.test.js','tools/brand-visual-v2.test.js','tools/inspector-ui.test.js','tools/chart-library-ui.test.js','tools/file-preview-limits.test.js','tools/appearance.test.js','tools/material-appearance.test.js','tools/window-material.test.js','tools/api-probe-stream.test.js','tools/settings-models.test.js','tools/rules-readiness.test.js','tools/desktop-v5.test.js','tools/task-lifecycle-v51.test.js','tools/preflight-v51.test.js','tools/executable-resolver.test.js','tools/task-effort.test.js','tools/multi-question-flow.test.js','tools/model-plan-structure.test.js',
  'tools/word-export.test.js',
  'dist/task-preread.test.js','dist/revision-ui.test.js',
  ...['task-flow','task-cancellation','task-safety-integration','task-resume','task-language','user-experience','task-terminal','task-build-composition','ux-onboarding','release-manifest','editor-preservation','task-attachments','task-chat','task-operation-lock','task-revisions','problem-spec-safety','task-word','file-download','window-state','apmcm-template'].map(n=>'dist/'+n+'.test.js')
];
const r=spawnSync(process.execPath,['--test',...files],{cwd:root,stdio:'inherit',env:{...process.env,TEMP:scratch,TMP:scratch,AVERIS_TEST_SCRATCH:scratch}});
process.exitCode=r.status|| (r.error?1:0);
