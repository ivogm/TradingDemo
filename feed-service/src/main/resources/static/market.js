const h = React.createElement;
const { useEffect, useState } = React;
const priceText = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sizeText = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });
const pendingOrderKey = 'exchange.pendingOrder';

function useMarket(historyEvents) {
  const [market, setMarket] = useState(null);
  const [connection, setConnection] = useState({phase:'connecting'});
  const pendingFrame = React.useRef(null);
  useEffect(() => {
    const acceptBook = bookRevisionTracker();
    let online = null;
    const frames = latestPaint(pendingFrame, message => {
      setMarket(previous => ({...message, book:message.book ?? previous?.book ?? null}));
    });
    function invalidate() {
      frames.clear();
      online = false;
      setMarket(previous => previous?.online ? {...previous, online:false} : previous);
    }
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const stop = watchMarketSocket(protocol + '//' + location.host + '/ws/market', {
      onOpen:() => historyEvents.dispatchEvent(new Event('connected')),
      onStatus:setConnection,
      onDrop:invalidate,
      onFrame(message) {
        if (message.type === 'tradeHistory') {
          historyEvents.dispatchEvent(new CustomEvent('update', {detail:message.update}));
        } else {
          if (message.online) {
            const book = acceptBook(message.book);
            if (!book) return;
            message = {...message, book};
          }
          if (!message.online && online !== false) invalidate();
          online = message.online;
          frames.push(message);
        }
      }
    });
    return () => { stop(); frames.stop(); };
  }, [historyEvents]);
  return {market, connection};
}

function ConnectionStatus({connection, online}) {
  const {phase, latency, seconds} = connection;
  let label = 'Connecting…';
  if (phase === 'retry') label = 'Reconnecting in ' + seconds + 's…';
  if (phase === 'reconnecting') label = 'Reconnecting…';
  if (phase === 'connected') {
    label = online ? 'Connected' : 'Connected · waiting for order feed';
    if (latency != null) label += ' · ' + latency + 'ms';
  }
  return h('span', {className:'status ' + (online ? 'live' : ''), title:'Round-trip time to feed-service over WebSocket'}, label);
}

const OrderForm = React.memo(function OrderForm({online, epoch, dispatch, busy, setBusy, message, setMessage}) {
  const [pending, setPending] = useState(() => JSON.parse(sessionStorage.getItem(pendingOrderKey)));
  const [side, setSide] = useState(pending?.order.side ?? 'BUY');
  const [price, setPrice] = useState(pending?.order.price ?? '64000.00');
  const [size, setSize] = useState(pending?.order.quantity ?? '0.10');

  function clearPending() {
    sessionStorage.removeItem(pendingOrderKey);
    setPending(null);
  }

  async function place() {
    if (busy || !online || !size) return;
    setBusy(true);
    setMessage('');
    try {
      const attempt = pending ?? {key: crypto.randomUUID(), epoch, order: {side, price, quantity: size}};
      if (!pending) {
        sessionStorage.setItem(pendingOrderKey, JSON.stringify(attempt));
        setPending(attempt);
      }
      dispatch({type:'submit', attempt});
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'Idempotency-Key': attempt.key},
        body: JSON.stringify(attempt.order),
        signal: AbortSignal.timeout(15000)
      });
      if (response.status === 400 || response.status === 409) {
        dispatch({type:'reject', key:attempt.key});
        clearPending();
        setMessage(response.status === 400 ? 'Check the price and quantity.' : 'Order rejected due to a conflict.');
        return;
      }
      if (!response.ok) throw new Error();
      const receipt = await response.json();
      dispatch({type:'accept', key:attempt.key, receipt});
      clearPending();
      setSize('');
    } catch {
      setMessage('Could not confirm the order. Retry to check its status.');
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
  const {market, connection} = useMarket(historyEvents);
  const book = market?.book ?? null;
  const online = connection.phase === 'connected' && !!market?.online && !!book;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [rows, dispatch] = React.useReducer(orderRows, null, () => {
    const attempt = JSON.parse(sessionStorage.getItem(pendingOrderKey));
    return attempt ? [attempt] : [];
  });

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
      h(ConnectionStatus, {connection, online})),
    h('section', {className:'market'}, h('div', null, h('p',{className:'label'},'Crypto market'), h('h1',null,'BTC / USD')),
      h('div', null, h('p',{className:'label'},'Simulated reference'), h('strong',{className:'quote'},market ? '$' + priceText(market.referencePrice) : '—')),
      h('div', null, h('p',{className:'label'},'Last execution'), h('strong',null,book?.lastTrade ? '$' + priceText(book.lastTrade.price) : '—'))),
    h('div', {className:'workspace'},
      h(OrderBookView, {book, rows, stale:!!book && !online, busy, cancel}),
      h(OrderForm, {online, epoch:book?.epoch, dispatch, busy, setBusy, message, setMessage})),
    h(TradeHistoryChart,{historyEvents}));
}
ReactDOM.createRoot(document.getElementById('root')).render(h(App));
