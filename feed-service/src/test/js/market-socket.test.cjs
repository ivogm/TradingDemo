const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const script = readFileSync(join(__dirname, '../../main/resources/static/market-socket.js'), 'utf8');

function terminal() {
  const document = new EventTarget();
  document.visibilityState = 'visible';
  const sockets = [], states = [], frames = [], jobs = new Map();
  let time = 0, id = 0, drops = 0;
  class Socket {
    static OPEN = 1;
    sent = [];
    constructor() { sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    close() { this.readyState = 3; this.onclose(); }
    send(value) { this.sent.push(value); }
    receive(data) { this.onmessage({data}); }
  }
  const context = vm.createContext({document, WebSocket:Socket, Math:Object.assign(Object.create(Math), {random:() => 0}),
    performance:{now:() => time},
    setTimeout(fn, delay) { jobs.set(++id, {at:time + delay, fn}); return id; },
    clearTimeout(id) { jobs.delete(id); }});
  vm.runInContext(script, context);
  const stop = context.watchMarketSocket('ws://test', {
    onStatus:s => states.push(s), onDrop:() => drops++, onFrame:f => frames.push(f), onOpen() {}
  });
  function advance(ms) {
    const end = time + ms;
    while (jobs.size) {
      const [id, job] = [...jobs].sort((a,b) => a[1].at - b[1].at)[0];
      if (job.at > end) break;
      jobs.delete(id);
      time = job.at;
      job.fn();
    }
    time = end;
  }
  function visibility(state) {
    document.visibilityState = state;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  return {sockets, states, frames, jobs, advance, stop, visibility, drops:() => drops};
}

test('failures back off to a cap; obsolete sockets and cleanup cannot publish', () => {
  const t = terminal();
  for (const delay of [800, 1600, 3200, 6400, 12800, 24000, 24000]) {
    const lost = t.sockets.at(-1);
    lost.close();
    assert.equal(t.states.at(-1).seconds, Math.ceil(delay / 1000));
    t.advance(delay - 1);
    assert.equal(t.sockets.at(-1), lost);
    t.advance(1);
    assert.notEqual(t.sockets.at(-1), lost);
    lost.receive('{"online":true}');
    lost.close();
  }
  assert.equal(t.frames.length, 0);
  assert.equal(t.drops(), 7);
  t.stop();
  assert.equal(t.jobs.size, 0);
});

test('probe measures RTT, ignores hidden time and recovers from silent connections', () => {
  const t = terminal();
  const socket = t.sockets[0];
  socket.open();
  t.advance(14);
  socket.receive('pong:1');
  assert.equal(t.states.at(-1).latency, 14);
  t.advance(10000);
  assert.equal(socket.sent.at(-1), 'ping:2');
  t.visibility('hidden');
  t.advance(60000);
  assert.equal(t.drops(), 0);
  t.visibility('visible');
  socket.receive('pong:2');
  t.advance(9);
  socket.receive('pong:3');
  assert.equal(t.states.at(-1).latency, 9);
  t.advance(20000);
  assert.equal(t.drops(), 1);
  t.advance(800);
  t.advance(12000);
  assert.equal(t.drops(), 2);
  assert.equal(t.states.at(-1).seconds, 2);
  t.stop();
});
