const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

function load(file, globals) {
  const context = vm.createContext(globals);
  vm.runInContext(readFileSync(join(__dirname, '../../main/resources/static', file), 'utf8'), context);
  return context;
}

test('depth combines equal prices, uses remaining size and accumulates best first', () => {
  const {depthLevels} = load('order-book.js', {React:{memo:fn => fn}});
  const bid = depthLevels([
    {price:100, remaining:0.1}, {price:100, remaining:0.2}, {price:99, remaining:0.4}
  ]);
  const ask = depthLevels([{price:101, remaining:0.5}, {price:102, remaining:0.9}]);
  const format = levels => Array.from(levels, l => [l.price, l.size.toFixed(2), l.cumulative.toFixed(2)]);
  assert.deepEqual(format(bid.levels), [[100, '0.30', '0.30'], [99, '0.40', '0.70']]);
  assert.deepEqual(format(ask.levels), [[101, '0.50', '0.50'], [102, '0.90', '1.40']]);
  assert.equal(bid.levels[0].orders.length, 2);
  assert.equal(Math.round(100 * bid.total / Math.max(bid.total, ask.total)), 50);
  assert.equal(depthLevels([]).total, 0);
  assert.equal(depthLevels([{price:99, remaining:1e-8}]).total, 1e-8);
});

function simulatedTab() {
  const document = new EventTarget();
  let time = 0, id = 0;
  const jobs = new Map();
  function schedule(fn, delay) {
    jobs.set(++id, {fn, at:time + delay});
    return id;
  }
  const {latestPaint} = load('market-frames.js', {
    document, performance:{now:() => time}, setTimeout:schedule,
    clearTimeout:id => jobs.delete(id), cancelAnimationFrame:id => jobs.delete(id),
    requestAnimationFrame:fn => schedule(fn, 16 - time % 16)
  });
  const paints = [];
  const queue = latestPaint({current:null}, value => paints.push({time, value}));
  function advance(end) {
    while (jobs.size) {
      const [id, job] = [...jobs].sort((a,b) => a[1].at - b[1].at)[0];
      if (job.at > end) break;
      jobs.delete(id);
      time = job.at;
      job.fn();
    }
    time = end;
  }
  function hide(hidden) {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  return {queue, paints, advance, hide, jobs};
}

test('50 Hz input paints at most every 100 ms and delivers the trailing snapshot', () => {
  const {queue, paints, advance, jobs} = simulatedTab();
  for (let time = 0; time < 1000; time += 20) {
    advance(time);
    queue.push(time);
    assert.ok(jobs.size <= 1);
  }
  advance(1200);
  assert.ok(paints.length > 1 && paints.length <= 10);
  assert.ok(paints.slice(1).every((p, i) => p.time - paints[i].time >= 100));
  assert.equal(paints.at(-1).value, 980);
  assert.equal(jobs.size, 0);
});

test('hidden tabs retain the latest value and disconnect or disposal cancels queued paints', () => {
  const {queue, paints, advance, hide, jobs} = simulatedTab();
  queue.push('stale');
  queue.clear();
  advance(20);
  assert.equal(paints.length, 0);
  queue.push('before hiding');
  hide(true);
  queue.push('latest');
  advance(500);
  assert.equal(jobs.size, 0);
  hide(false);
  advance(520);
  assert.deepEqual(paints.map(p => p.value), ['latest']);
  queue.push('from old connection');
  queue.clear();
  queue.push('from new connection');
  advance(700);
  assert.equal(paints.at(-1).value, 'from new connection');
  queue.push('after unmount');
  queue.stop();
  advance(1000);
  assert.equal(paints.length, 2);
});
