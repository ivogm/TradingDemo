const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const script = readFileSync(join(__dirname, '../../main/resources/static/live-history.js'), 'utf8');
const start = '2026-04-02T12:00:00Z';
const baseline = {epoch:'a', version:0, bucketMinutes:1, points:[],
  start:'2026-04-02T11:01:00Z', end:'2026-04-02T12:01:00Z'};
function frame(version, fills) {
  const point = {start, highest:102, average:101, lowest:100, fills};
  return {epoch:'a', version, buckets:[{minutes:1, point}]};
}

test('a later cumulative point replaces the same minute and a quiet window expires it', () => {
  const ctx = vm.createContext({});
  vm.runInContext(script, ctx);
  const first = ctx.applyHistoryUpdate(baseline, '1h', frame(1, 2));
  const second = ctx.applyHistoryUpdate(first, '1h', frame(2, 4));
  assert.equal(second.points.length, 1);
  assert.equal(second.points[0].fills, 4);
  assert.equal(ctx.applyHistoryUpdate(second, '1h', frame(1, 2)), second);
  assert.equal(ctx.applyHistoryUpdate(second, '1h', {...frame(1, 1),epoch:'b'}), null);
  assert.equal(ctx.advanceHistoryWindow(second, '1h', Date.parse(start) + 3600000).points.length, 0);
});

test('updates racing the initial GET are applied, and a skipped version reloads the snapshot', async () => {
  const requests = [];
  const ctx = vm.createContext({AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: () => new Promise(resolve => requests.push(data => resolve({ok:true, json:async () => data})))});
  vm.runInContext(script, ctx);
  const events = new EventTarget();
  let visible;
  const stop = ctx.watchHistory('1h', events, data => { visible = data; }, () => {});
  const send = detail => events.dispatchEvent(Object.assign(new Event('update'), {detail}));
  try {
    send(frame(1, 2));
    requests[0](baseline);
    await new Promise(setImmediate);
    assert.equal(visible.version, 1);
    send(frame(2, 3));
    assert.equal(visible.points[0].fills, 3);
    assert.equal(requests.length, 1);
    send(frame(4, 6));
    assert.equal(requests.length, 2);
    send(frame(5, 7));
    requests[1]({...baseline, version:5, points:[frame(5, 7).buckets[0].point]});
    await new Promise(setImmediate);
    assert.equal(visible.version, 5);
    assert.equal(visible.points[0].fills, 7);
    assert.equal(requests.length, 2);
  } finally { stop(); }
});
