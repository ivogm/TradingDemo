const h = React.createElement;
const { useEffect, useState } = React;
const priceText = n => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sizeText = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 8 });

function useMarket() {
  const [market, setMarket] = useState(null);
  useEffect(() => {
    let socket, timer, stopped = false;
    function connect() {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(protocol + '//' + location.host + '/ws/market');
      socket.onmessage = event => setMarket(JSON.parse(event.data));
      socket.onclose = () => {
        if (stopped) return;
        setMarket(null);
        timer = setTimeout(connect, 1000);
      };
    }
    connect();
    return () => { stopped = true; clearTimeout(timer); socket.close(); };
  }, []);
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
  const market = useMarket();
  const book = market?.book;
  const [side, setSide] = useState('BUY');
  const [price, setPrice] = useState('64000.00');
  const [size, setSize] = useState('0.10');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(id) {
    setBusy(true);
    setMessage('');
    try {
      const response = id
        ? await fetch('/api/orders/' + id, {method:'DELETE'})
        : await fetch('/api/orders', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({side, price, quantity:size})});
      if (!response.ok) {
        const errors = {400:'Check the price and quantity.', 404:'That order is already closed.',
          409:'The demo book is full.', 502:'Order service unavailable.', 504:'Request timed out. Check the book before retrying.'};
        throw new Error(errors[response.status] || 'Order request failed (' + response.status + ').');
      }
      if (id) setMessage('Order canceled.');
      else {
        const order = await response.json();
        setMessage(Number(order.remaining) === 0 ? 'Order filled.' : 'Order accepted · ' + sizeText(order.remaining) + ' BTC open.');
      }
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
          h(BookSide,{key:title,title,orders,cancel:submit,busy}))) : h('p',null,'Waiting for market data…')),
      h('article', null, h('h2',null,'Limit order'),
        h('form',{onSubmit:e => { e.preventDefault(); submit(); }},
          h('div',{className:'switch'}, ...['BUY','SELL'].map(s => h('button',{key:s,type:'button','aria-pressed':s === side,
            onClick:() => setSide(s)}, s === 'BUY' ? 'Buy' : 'Sell'))),
          h('label',null,'Limit price (USD)',h('input',{type:'number',step:'0.01',min:'0.01',max:'1000000000',required:true,value:price,onChange:e=>setPrice(e.target.value)})),
          h('label',null,'Quantity (BTC)',h('input',{type:'number',step:'0.00000001',min:'0.00000001',max:'1000000000',required:true,value:size,onChange:e=>setSize(e.target.value)})),
          h('button',{className:'submit',disabled:busy || !book},busy ? 'Submitting…' : (side === 'BUY' ? 'Buy BTC' : 'Sell BTC')),
          h('output',{'aria-live':'polite'},message)))));
}
ReactDOM.createRoot(document.getElementById('root')).render(h(App));
