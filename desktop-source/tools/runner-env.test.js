'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../vendor/kernel-src/src/services/task/runner.js'),'utf8');
test('SDK Anthropic base does not duplicate v1 and uses the exact per-run model snapshot',()=>{
  const c={path,app:{getPath:()=>'/fixture'},toShortPath:x=>x,fs:{existsSync:()=>true},process:{env:{ANTHROPIC_API_KEY:'old',CLAUDE_CODE_SUBAGENT_MODEL:'old',PATH:'fixture'}},URL};
  vm.createContext(c);vm.runInContext(source.slice(source.indexOf('function buildAgentEnv('),source.indexOf('module.exports = { createRunner')),c);
  for(const base of ['http://127.0.0.1:9336/v1','http://127.0.0.1:9336/v1/','http://127.0.0.1:9336']) {
    const r=c.buildAgentEnv({baseURL:base,apiKey:'fixture-key',model:'fixture-model'},null,null,'fixture',false,'high');
    assert.equal(r.ANTHROPIC_BASE_URL,'http://127.0.0.1:9336');assert.equal(r.ANTHROPIC_API_KEY,'fixture-key');assert.equal(r.CLAUDE_CODE_SUBAGENT_MODEL,'fixture-model');assert.match(r.NO_PROXY,/127\.0\.0\.1/);
  }
});
test('read-only discussions restrict tools and skip unrelated Python initialization',()=>{
  assert.match(source,/if\(!isDiscussion\)await pythonEnv\.ensure/);
  assert.match(source,/isDiscussion \? \{tools:\['Read','Glob','Grep'\]\}/);
});
