'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'chart-library.js'), 'utf8');
const useAction = source.slice(
  source.indexOf("  byId('chartUse').addEventListener('click'"),
  source.indexOf("  document.addEventListener('DOMContentLoaded'")
);

function fixture(nextWorkbench) {
  const events = [];
  let click;
  const input = {
    value: '原有草稿',
    dispatchEvent(event) { events.push(['input', event.type]); },
    focus() { events.push(['focus']); }
  };
  const workspace = {
    showTab(tab) { events.push(['tab', tab]); },
    captureDraft() { events.push(['capture']); }
  };
  const window = {
    AverisNextWorkbench: nextWorkbench,
    AverisWorkspace: workspace,
    AverisApp: {view(view) { events.push(['view', view]); }}
  };
  const context = {
    byId(id) {
      if (id === 'chartUse') return {addEventListener(type, handler) { click = handler; }};
      if (id === 'chatInput') return input;
      throw new Error('Unexpected chart element ' + id);
    },
    selected: {id:'bar', title:'柱状图', variants:['分组柱']},
    configs: new Map([['bar', {variant:0}]]),
    dialog: {close() { events.push(['close']); }},
    Event: class Event { constructor(type) { this.type = type; } },
    window
  };
  vm.runInNewContext(useAction, context, {filename:'chart-library.js chartUse'});
  return {click, events, input};
}

test('using a chart inserts its request into the current workbench composer', () => {
  const requests = [];
  let returnedFromLibrary = false;
  const h = fixture({
    insertPrompt(request) { requests.push(request); return true; },
    closeLibrary() { returnedFromLibrary = true; }
  });
  h.click();
  assert.equal(requests.length, 1);
  assert.match(requests[0], /柱状图 \/ 分组柱/);
  assert.match(requests[0], /真实数据/);
  assert.equal(h.input.value, '原有草稿');
  assert.deepEqual(h.events, [['close']]);
  assert.equal(returnedFromLibrary, false);
});

test('a declined composer insertion keeps the chart library open', () => {
  const h = fixture({insertPrompt() { return false; }});
  h.click();
  assert.deepEqual(h.events, []);
  assert.equal(h.input.value, '原有草稿');
});

test('using a chart in the existing workspace preserves the draft and captures the request', () => {
  const h = fixture();
  h.click();
  assert.match(h.input.value, /^原有草稿\n\n绘图任务/);
  assert.deepEqual(h.events, [
    ['input', 'input'], ['close'], ['focus'], ['view', 'workbench'], ['tab', 'conversation'], ['capture']
  ]);
});
