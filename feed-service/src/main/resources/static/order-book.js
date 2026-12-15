// The MVC snapshot is already in price/time order, best price first on each side.
function depthLevels(orders) {
  const levels = [];
  let total = 0;
  for (const order of orders) {
    const price = Number(order.price);
    let level = levels.at(-1);
    if (!level || level.price !== price) {
      level = {price, size:0, cumulative:0, orders:[]};
      levels.push(level);
    }
    const remaining = Number(order.remaining);
    total += remaining;
    level.size += remaining;
    level.cumulative = total;
    level.orders.push(order);
  }
  return {levels, total};
}

function OrderPicker({level, cancel, busy, onClose}) {
  const dialog = React.useRef(null);
  React.useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  const title = 'Cancel an order at $' + priceText(level.price);
  return h('dialog', {ref:dialog, className:'order-picker', 'aria-label':title, onClose},
    h('h3', null, title),
    h('ul', null, ...level.orders.map(order => h('li', {key:order.id},
      h('span', null, 'Order #' + order.sequence + ' · ' + sizeText(order.remaining) + ' BTC'),
      h('button', {type:'button', disabled:busy, onClick:() => cancel(order.id),
        'aria-label':'Cancel order ' + order.sequence}, 'Cancel')))),
    h('button', {type:'button', onClick:() => dialog.current.close()}, 'Close'));
}

function LevelRow({level, maximum, title, busy, cancel}) {
  const [picking, setPicking] = React.useState(false);
  const depth = 'Cumulative depth: ' + sizeText(level.cumulative) + ' BTC';
  return h('tr', {className:'depth-row', title:depth,
    style:{'--depth':(100 * level.cumulative / maximum) + '%'}},
    h('td', null, priceText(level.price), h('span', {className:'visually-hidden'}, ' · ' + depth)),
    h('td', null, sizeText(level.size)),
    h('td', null,
      h('button', {type:'button', className:'cancel', disabled:busy, 'aria-haspopup':'dialog',
        'aria-label':'Choose ' + title.toLowerCase() + ' to cancel at ' + priceText(level.price),
        onClick:() => setPicking(true)}, 'Cancel…'),
      picking && h(OrderPicker, {level, busy, cancel, onClose:() => setPicking(false)})));
}

function BookSide({title, side, maximum, cancel, busy}) {
  return h('section', {className:'book-side ' + (title === 'Bids' ? 'bids' : 'asks')},
    h('h3', {className:title === 'Bids' ? 'buy' : 'sell'}, title),
    h('table', {'aria-label':title},
      h('thead', null, h('tr', null, ...['Price · USD', 'Size · BTC', ''].map((v,i) => h('th',{key:i},v)))),
      h('tbody', null, ...side.levels.map(level => h(LevelRow, {key:level.price, level, title, maximum, cancel, busy})))),
    !side.levels.length && h('p', {className:'muted'}, 'No open orders'));
}

function RecentOrderRows({rows, book}) {
  if (!rows.length) return null;
  return h('section', {className:'recent-orders'},
    h('h3', null, 'Recent orders in this tab'),
    h('table', {'aria-label':'Recent orders in this tab'},
      h('thead', null, h('tr', null, ...['Side', 'Limit · USD', 'Sent · BTC', 'Status'].map(label =>
        h('th', {key:label, scope:'col'}, label)))),
      h('tbody', null, ...rows.map(row => {
        const status = submissionStatus(row, book);
        const buying = row.order.side === 'BUY';
        return h('tr', {key:row.key},
          h('td', {className:buying ? 'buy' : 'sell'}, buying ? 'Buy' : 'Sell'),
          h('td', null, priceText(row.order.price)),
          h('td', null, sizeText(row.order.quantity)),
          h('td', {'aria-live':'polite'}, h('span', {key:status,
            className:'order-status ' + (status === 'Pending…' ? 'pending' : 'confirmed')}, status)));
      }))));
}

const OrderBookView = React.memo(function OrderBookView({book, rows, stale, cancel, busy}) {
  const depth = React.useMemo(() => {
    if (!book) return null;
    const bids = depthLevels(book.bids);
    const asks = depthLevels(book.asks);
    return {bids, asks, maximum:Math.max(bids.total, asks.total)};
  }, [book]);
  return h('article', {className:stale ? 'stale-book' : ''},
    h('div', {className:'heading'}, h('h2', null, 'Order book'),
      h('small', null, stale && h('strong', {className:'stale-label'}, 'Stale data · '),
        book ? 'Revision ' + book.revision : 'Offline')),
    h(RecentOrderRows, {rows, book}),
    depth ? h('div', {className:'sides'},
      h(BookSide, {title:'Bids', side:depth.bids, maximum:depth.maximum, cancel, busy:busy || stale}),
      h(BookSide, {title:'Asks', side:depth.asks, maximum:depth.maximum, cancel, busy:busy || stale}))
      : h('p', null, 'Waiting for market data…'));
});
