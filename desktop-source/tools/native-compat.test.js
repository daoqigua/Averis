'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto');
const original=require('../vendor/kernel-src/native/wrapper');
const compiled=process.env.AVERIS_TEST_NATIVE||path.join(__dirname,'../dist/rust/averis-core.node');
const current=require('node:fs').existsSync(compiled)?require(path.resolve(compiled)):null;
if(process.env.AVERIS_TEST_NATIVE&&!current)throw Error('指定的重编模块不存在，请先构建原生模块');
const skip=!current&&'build with node tools/build-native.js';
test('native module round-trips database fields in both directions',{skip},()=>{
  const args=['test-host','fixture','win32_x64',8000000000];
  const machine=current.generateMachineCode(...args);
  assert.equal(machine,original.generateMachineCode(...args));
  const plaintext='临时样本 Text 100%';
  assert.equal(original.dbFieldDecrypt(current.dbFieldEncrypt(plaintext,machine),machine),plaintext);
  assert.equal(current.dbFieldDecrypt(original.dbFieldEncrypt(plaintext,machine),machine),plaintext);
});
test('rebuilt native module accepts generated test signatures and rejects altered data',{skip},()=>{
  const plaintext='测试消息';
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  const pem=publicKey.export({type:'spki',format:'pem'});
  const signature=crypto.sign(null,Buffer.from(plaintext),privateKey).toString('base64');
  assert.equal(current.ed25519Verify(plaintext,signature,pem),true);
  assert.equal(current.ed25519Verify(plaintext+'?',signature,pem),false);
});
