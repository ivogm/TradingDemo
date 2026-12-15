const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const ctx = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, '../../main/resources/static/order-status.js'), 'utf8'), ctx);
const {orderRows, submissionStatus, bookRevisionTracker} = ctx;
const attempt = {key:'request', epoch:'first', order:{side:'BUY', price:'100', quantity:'0.3'}};
const receipt = {id:'mine', sequence:9, remaining:0.1};
const book = (revision, bids = [], epoch = 'first') => ({epoch, revision, bids, asks:[]});
const submit = rows => orderRows(rows, {type:'submit', attempt});
const accept = rows => orderRows(rows, {type:'accept', key:attempt.key, receipt});

test('HTTP-first and snapshot-first require both confirmations; skipped revisions still reconcile', () => {
  const pending = submit([]);
  const confirmed = accept(pending);
  const later = book(11, [receipt]);
  assert.equal(submissionStatus(confirmed[0], book(8)), 'Pending…');
  assert.equal(submissionStatus(pending[0], later), 'Pending…');
  assert.equal(submissionStatus(confirmed[0], later), 'Open');
  assert.equal(submissionStatus(confirmed[0], book(12, [{...receipt, id:'other'}])), 'Closed');
  const filled = {...attempt, receipt:{...receipt, remaining:'0.00'}};
  assert.equal(submissionStatus(filled, book(8)), 'Pending…');
  assert.equal(submissionStatus(filled, book(9)), 'Filled');
});

test('only the highest revision enters the paint buffer; restarts can start from a lower revision', () => {
  const acceptSnapshot = bookRevisionTracker();
  const rev9 = book(9, [receipt]);
  let pending;
  for (const snapshot of [book(8), rev9, book(8)]) {
    const accepted = acceptSnapshot(snapshot);
    if (accepted) pending = accepted;
  }
  assert.equal(pending, rev9);
  assert.equal(acceptSnapshot(book(9)), rev9);
  const restarted = book(2, [], 'second');
  assert.equal(acceptSnapshot(restarted), restarted);
  assert.equal(acceptSnapshot(book(10)), null);
  assert.equal(submissionStatus(accept(submit([]))[0], restarted), 'Accepted');
});

test('retrying a lost response keeps one optimistic row; rejection removes only that attempt', () => {
  const first = submit([]);
  assert.equal(submit(first), first);
  const next = orderRows(first, {type:'submit', attempt:{...attempt, key:'other'}});
  const remaining = orderRows(next, {type:'reject', key:'other'});
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0], attempt);
});
