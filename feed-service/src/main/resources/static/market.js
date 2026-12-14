const h = React.createElement;
const { useEffect, useState } = React;
const priceText = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sizeText = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const pendingOrderKey = 'exchange.pendingOrder';

function useMarket(historyEvents) {
  const [market, setMarket] = useState(null);
  useEffect(() => {
    let socket, timer, stopped = false;
    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(protocol + '//' + location.host + '/ws/market');
      socket.onopen = () => historyEvents.dispatchEvent(new Event('connected'));
      socket.onmessage = event => {
        const message = JSON.parse(event.data);
        if (message.type === 'tradeHistory') {
          historyEvents.dispatchEvent(new CustomEvent('update', {detail:message.update}));
        } else {
          setMarket(message);
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        setMarket(null);
        timer = setTimeout(connect, 1000);
      };
    }
    connect();
    return () => { stopped = true; clearTimeout(timer); socket.close(); };
  }, [historyEvents]);
  return market;
}

function BookSide({ title, orders, cancel, busy }) {
  return h('section', { className: 'book-side' },
    h('h3', { className: title === 'Bids' ? 'buy' : 'sell' }, title),
    h('table', null,
      h('thead', null, h('tr', null, ...['Price · USD', 'Size · BTC', ''].map((v,i) => h('th',{key:i},v)))),
      h('tbody', null, ...orders.map(order => h('tr', { key: order.id },
        h('td', null, priceText(order.price)), h('td', null, sizeText(order.remaining)),
        h('td', null, h('button', {className:'cancel', disabled:busy, onClick:() => cancel(order.id),
          'aria-label':'Cancel ' + title + ' order at ' + order.price}, 'Cancel')))))),
    !orders.length && h('p', {className:'muted'}, 'No open orders'));
}

function App() {
  const [historyEvents] = useState(() => new EventTarget());
  const market = useMarket(historyEvents);
  const book = market?.book;
  const [pending, setPending] = useState(() => JSON.parse(sessionStorage.getItem(pendingOrderKey)));
  const [side, setSide] = useState(pending?.order.side ?? 'BUY');
  const [price, setPrice] = useState(pending?.order.price ?? '64000.00');
  const [size, setSize] = useState(pending?.order.quantity ?? '0.10');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  function clearPending() {
    sessionStorage.removeItem(pendingOrderKey);
    setPending(null);
  }

  async function place() {
    if (busy || !size) return;
    setBusy(true);
    setMessage('');
    try {
      const attempt = pending ?? {key: crypto.randomUUID(), order: {side, price, quantity: size}};
      if (!pending) {
        sessionStorage.setItem(pendingOrderKey, JSON.stringify(attempt));
        setPending(attempt);
      }
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': attempt.key},
        body: JSON.stringify(attempt.order),
        signal: AbortSignal.timeout(15000)
      });
      if (response.status === 400 || response.status === 409) {
        clearPending();
        setMessage(response.status === 400 ? 'Check the price and quantity.' : 'Order rejected due to a conflict.');
        return;
      }
      if (!response.ok) throw new Error();
      const receipt = await response.json();
      clearPending();
      setSize('');
      setMessage(Number(receipt.remaining) === 0 ? 'Order filled.' : 'Order accepted.');
    } catch {
      setMessage('Could not confirm the order.');
    } finally { setBusy(false); }
  }

  async function cancel(id) {
    setBusy(true);
    try {
      const response = await fetch('/api/orders/' + id, {method:'DELETE'});
      if (!response.ok) throw new Error(response.status === 404 ? 'That order is already closed.' : 'Cancellation failed.');
      setMessage('Order canceled.');
    } catch (error) {
      setMessage(error.message);
    } finally { setBusy(false); }
  }

  return h(React.Fragment, null,
    h('header', null, h('strong', null, 'Paper exchange'),
      h('span', {className:'status ' + (book ? 'live' : '')}, book ? 'Live' : market ? 'Waiting for orders service' : 'Connecting')),
    h('section', {className:'market'}, h('div', null, h('p',{className:'label'},'Crypto market'), h('h1',null,'BTC / USD')),
      h('div', null, h('p',{className:'label'},'Simulated reference'), h('strong',{className:'quote'},market ? '$' + priceText(market.referencePrice) : '—')),
      h('div', null, h('p',{className:'label'},'Last execution'), h('strong',null,book?.lastTrade ? '$' + priceText(book.lastTrade.price) : '—'))),
    h('div', {className:'workspace'},
      h('article', null, h('div',{className:'heading'},h('h2',null,'Order book'),h('small',null,book ? 'Revision ' + book.revision : 'Offline')),
        book ? h('div',{className:'sides'}, ...[['Bids',book.bids],['Asks',book.asks]].map(([title,orders]) =>
          h(BookSide,{key:title,title,orders,cancel,busy}))) : h('p',null,'Waiting for market data…')),
      h('article', null, h('h2',null,'Limit order'),
        h('form',{onSubmit:e => { e.preventDefault(); place(); }},
          h('div',{className:'switch'}, ...['BUY','SELL'].map(s => h('button',{key:s,type:'button',disabled:busy || !!pending,'aria-pressed':s === side,
            onClick:() => setSide(s)}, s === 'BUY' ? 'Buy' : 'Sell'))),
          h('label',null,'Limit price (USD)',h('input',{type:'number',step:'0.01',min:'0.01',max:'1000000000',required:true,disabled:busy || !!pending,value:price,onChange:e=>setPrice(e.target.value)})),
          h('label',null,'Quantity (BTC)',h('input',{type:'number',step:'0.00000001',min:'0.00000001',max:'1000000000',required:true,disabled:busy || !!pending,value:size,onChange:e=>setSize(e.target.value)})),
          h('button',{className:'submit',disabled:busy || !book || !size},busy ? 'Submitting…' : pending ? 'Retry order' : (side === 'BUY' ? 'Buy BTC' : 'Sell BTC')),
          h('output',{'aria-live':'polite'},message)))),
    h(TradeHistoryChart,{historyEvents}));
}
ReactDOM.createRoot(document.getElementById('root')).render(h(App));
