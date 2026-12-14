const h = React.createElement;
const { useEffect, useState } = React;
const priceText = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sizeText = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const pendingOrderKey = 'exchange.pendingOrder';

function useMarket(historyEvents) {
  const [market, setMarket] = useState(null);
  const pendingFrame = React.useRef(null);
  useEffect(() => {
    let socket, timer, stopped = false;
    let book = null, online = null;
    const frames = latestPaint(pendingFrame, message => {
      if (message.book && message.book.revision !== book?.revision) book = message.book;
      setMarket({...message, book});
    });
    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(protocol + '//' + location.host + '/ws/market');
      socket.onopen = () => historyEvents.dispatchEvent(new Event('connected'));
      socket.onmessage = event => {
        if (stopped) return;
        const message = JSON.parse(event.data);
        if (message.type === 'tradeHistory') {
          historyEvents.dispatchEvent(new CustomEvent('update', {detail:message.update}));
        } else if (!message.online && online !== false) {
          frames.clear();
          book = null;
          online = false;
          setMarket(message);
        } else {
          online = message.online;
          frames.push(message);
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        frames.clear();
        book = null;
        online = null;
        setMarket(null);
        timer = setTimeout(connect, 1000);
      };
    }
    connect();
    return () => { stopped = true; clearTimeout(timer); frames.stop(); socket.close(); };
  }, [historyEvents]);
  return market;
}

const OrderForm = React.memo(function OrderForm({online, busy, setBusy, message, setMessage}) {
  const [pending, setPending] = useState(() => JSON.parse(sessionStorage.getItem(pendingOrderKey)));
  const [side, setSide] = useState(pending?.order.side ?? 'BUY');
  const [price, setPrice] = useState(pending?.order.price ?? '64000.00');
  const [size, setSize] = useState(pending?.order.quantity ?? '0.10');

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

  return h('article', null, h('h2',null,'Limit order'),
    h('form',{onSubmit:e => { e.preventDefault(); place(); }},
      h('div',{className:'switch'}, ...['BUY','SELL'].map(s => h('button',{key:s,type:'button',disabled:busy || !!pending,'aria-pressed':s === side,
        onClick:() => setSide(s)}, s === 'BUY' ? 'Buy' : 'Sell'))),
      h('label',null,'Limit price (USD)',h('input',{type:'number',step:'0.01',min:'0.01',max:'1000000000',required:true,disabled:busy || !!pending,value:price,onChange:e=>setPrice(e.target.value)})),
      h('label',null,'Quantity (BTC)',h('input',{type:'number',step:'0.00000001',min:'0.00000001',max:'1000000000',required:true,disabled:busy || !!pending,value:size,onChange:e=>setSize(e.target.value)})),
      h('button',{className:'submit',disabled:busy || !online || !size},busy ? 'Submitting…' : pending ? 'Retry order' : (side === 'BUY' ? 'Buy BTC' : 'Sell BTC')),
      h('output',{'aria-live':'polite'},message)));
});

function App() {
  const [historyEvents] = useState(() => new EventTarget());
  const market = useMarket(historyEvents);
  const book = market?.book ?? null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const cancel = React.useCallback(async id => {
    setBusy(true);
    try {
      const response = await fetch('/api/orders/' + id, {method:'DELETE'});
      if (!response.ok) throw new Error(response.status === 404 ? 'That order is already closed.' : 'Cancellation failed.');
      setMessage('Order canceled.');
    } catch (error) {
      setMessage(error.message);
    } finally { setBusy(false); }
  }, []);

  return h(React.Fragment, null,
    h('header', null, h('strong', null, 'Paper exchange'),
      h('span', {className:'status ' + (book ? 'live' : '')}, book ? 'Live' : market ? 'Waiting for orders service' : 'Connecting')),
    h('section', {className:'market'}, h('div', null, h('p',{className:'label'},'Crypto market'), h('h1',null,'BTC / USD')),
      h('div', null, h('p',{className:'label'},'Simulated reference'), h('strong',{className:'quote'},market ? '$' + priceText(market.referencePrice) : '—')),
      h('div', null, h('p',{className:'label'},'Last execution'), h('strong',null,book?.lastTrade ? '$' + priceText(book.lastTrade.price) : '—'))),
    h('div', {className:'workspace'},
      h(OrderBookView, {book, busy, cancel}),
      h(OrderForm, {online:!!book, busy, setBusy, message, setMessage})),
    h(TradeHistoryChart,{historyEvents}));
}
ReactDOM.createRoot(document.getElementById('root')).render(h(App));
