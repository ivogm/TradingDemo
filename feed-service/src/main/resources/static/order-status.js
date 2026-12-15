// Compare full snapshots on arrival, before frame batching can overwrite a newer revision.
function bookRevisionTracker() {
  let latest = null;
  const retired = new Set();
  return incoming => {
    if (retired.has(incoming.epoch)) return null;
    if (latest && latest.epoch === incoming.epoch) {
      if (incoming.revision < latest.revision) return null;
      if (incoming.revision === latest.revision) return latest;
    } else if (latest) {
      retired.add(latest.epoch);
    }
    latest = incoming;
    return latest;
  };
}

function orderRows(rows, action) {
  if (action.type === 'submit') {
    if (rows.some(row => row.key === action.attempt.key)) return rows;
    return [action.attempt, ...rows.slice(0, 19)];
  }
  if (action.type === 'reject') return rows.filter(row => row.key !== action.key);
  if (action.type === 'accept') return rows.map(row =>
    row.key === action.key ? {...row, receipt:action.receipt} : row);
  return rows;
}

function submissionStatus(row, book) {
  const receipt = row.receipt;
  if (!receipt || !book) return 'Pending…';
  const sameEpoch = row.epoch === book.epoch;
  if (sameEpoch && book.revision < receipt.sequence) return 'Pending…';
  if (Number(receipt.remaining) === 0) return 'Filled';
  const side = row.order.side === 'BUY' ? book.bids : book.asks;
  if (side.some(order => order.id === receipt.id)) return 'Open';
  // An absent resting order could have filled, been canceled, or belonged to an earlier book.
  return sameEpoch ? 'Closed' : 'Accepted';
}
