const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({window:{devicePixelRatio:2}});
for (const name of ['candles.js', 'live-history.js']) {
  vm.runInContext(readFileSync(join(__dirname, '../../main/resources/static', name), 'utf8'), ctx);
}
const now = Date.parse('2026-03-05T10:00:00Z');
const minute = 60000;
const iso = ms => new Date(ms).toISOString();
const candle = {start:iso(now), open:102, highest:105, lowest:100, close:101, fills:3};
const baseline = {epoch:'demo', version:1, start:iso(now - 59*minute), end:iso(now + minute),
  bucketMinutes:1, points:[candle]};

function render(series) {
  const marks = [];
  const context = {setTransform(){}, clearRect(){}, fillRect(x,y,w,h){ marks.push({color:this.fillStyle,x,y,w,h}); }};
  const canvas = {clientWidth:600, clientHeight:180, getContext:()=>context};
  ctx.drawCandles(canvas, ctx.candleGeometry(series), series.points.length - 1);
  assert.equal(canvas.width, 1200);
  assert.equal(canvas.height, 360);
  return marks;
}

test('live candle changes direction, keeps its open and finalizes on a quiet rollover', () => {
  assert.equal(render(baseline).filter(m => m.color === '#ad413e').length, 2);
  const update = {epoch:'demo', version:2, buckets:[{minutes:1, point:{...candle, close:105, fills:4}}]};
  const live = ctx.applyHistoryUpdate(baseline, '1h', update);
  assert.equal(live.points.length, 1);
  assert.equal(live.points[0].open, 102);
  assert.ok(render(live).some(m => m.color === '#eef4fb'));
  const final = ctx.advanceHistoryWindow(live, '1h', now + minute);
  const marks = render(final);
  assert.ok(!marks.some(m => m.color === '#eef4fb'));
  assert.equal(marks.filter(m => m.color === '#087254').length, 2);
  assert.equal(final.points.length, 1);
});

test('unknown historical endpoint draws a neutral wick; a flat known candle has a visible body', () => {
  const marks = render({...baseline, points:[{...candle, open:null}]});
  assert.equal(marks.filter(m => m.color === '#71828d').length, 1);
  const flat = render({...baseline, points:[{...candle, open:100, highest:100, lowest:100, close:100}]});
  assert.ok(flat.every(m => [m.x,m.y,m.w,m.h].every(Number.isFinite)));
  assert.ok(flat.some(m => m.color === '#087254' && m.w > 1 && m.h >= 1));
});
