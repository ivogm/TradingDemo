function candleGeometry(series) {
  const interval = series.bucketMinutes * 60000;
  const start = Date.parse(series.start);
  const end = Date.parse(series.end);
  const {points} = series;
  return {
    points, interval, start, end,
    centers:points.map(p => (Date.parse(p.start) + interval / 2 - start) / (end - start)),
    low:Math.min(...points.map(p => p.lowest)), high:Math.max(...points.map(p => p.highest))
  };
}

function drawCandles(canvas, plot, selected) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(width * ratio), h = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const {points, centers, interval, start, end, low, high} = plot;
  const y = price => high === low ? height / 2 : 12 + (high - price) / (high - low) * (height - 24);
  const slot = width * interval / (end - start);
  const body = Math.max(1, Math.min(20, slot * 0.72));
  ctx.fillStyle = '#e2e8eb';
  for (const pos of [12, height / 2, height - 12]) ctx.fillRect(0, pos, width, 1);
  for (const [i, p] of points.entries()) {
    const x = width * centers[i];
    if (Date.parse(p.start) === end - interval) {
      ctx.fillStyle = '#eef4fb';
      ctx.fillRect(x - slot / 2, 0, slot, height);
    }
    if (i === selected) {
      ctx.fillStyle = '#bdcbd3';
      ctx.fillRect(x, 0, 1, height);
    }
    const complete = p.open != null && p.close != null;
    ctx.fillStyle = !complete ? '#71828d' : p.close >= p.open ? '#087254' : '#ad413e';
    ctx.fillRect(x - 0.5, y(p.highest), 1, Math.max(1, y(p.lowest) - y(p.highest)));
    if (complete) {
      const top = y(Math.max(p.open, p.close));
      ctx.fillRect(x - body / 2, top, body, Math.max(1.5, Math.abs(y(p.open) - y(p.close))));
    }
  }
}

function useCandleCanvas(series) {
  const canvas = React.useRef(null);
  const plot = React.useMemo(() => candleGeometry(series), [series]);
  // Select by time so an expiring bucket cannot shift inspection to a different trade.
  const [selectedTime, select] = React.useState(null);
  const index = plot.points.findIndex(p => p.start === selectedTime);
  const selected = index < 0 ? plot.points.length - 1 : index;
  const latest = React.useRef(null);
  const schedule = React.useRef(null);
  React.useLayoutEffect(() => {
    latest.current = {plot, selected};
    schedule.current?.();
  }, [plot, selected]);
  React.useLayoutEffect(() => {
    const element = canvas.current;
    let frame = null;
    function redraw() {
      if (frame !== null || document.hidden) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!document.hidden) drawCandles(element, latest.current.plot, latest.current.selected);
      });
    }
    schedule.current = redraw;
    const observer = new ResizeObserver(redraw);
    observer.observe(element);
    document.addEventListener('visibilitychange', redraw);
    redraw();
    return () => {
      schedule.current = null;
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('visibilitychange', redraw);
    };
  }, []);

  function inspect(event) {
    if (!plot.points.length) return;
    const bounds = canvas.current.getBoundingClientRect();
    const position = (event.clientX - bounds.left) / bounds.width;
    const nearest = plot.centers.reduce((best, x, i) =>
      Math.abs(x - position) < Math.abs(plot.centers[best] - position) ? i : best, 0);
    select(plot.points[nearest].start);
  }
  function navigate(event) {
    if (event.key === 'Escape') { select(null); return; }
    if (!plot.points.length || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(plot.points.length - 1, selected + (event.key === 'ArrowLeft' ? -1 : 1)));
    select(plot.points[next].start);
  }
  return {canvas, plot, point:plot.points[selected], inspect, navigate};
}

function CandlePlot({series}) {
  const {canvas, plot, point, inspect, navigate} = useCandleCanvas(series);
  const readoutId = React.useId();
  const time = ms => new Date(ms).toLocaleString(undefined, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const forming = point && Date.parse(point.start) === plot.end - plot.interval;
  const ticks = plot.high === plot.low ? [plot.low] : [plot.high, (plot.low + plot.high) / 2, plot.low];
  return h(React.Fragment, null,
    h('div', {className:'history-values candle-values', id:readoutId},
      ...[['Open','open'],['High','highest'],['Low','lowest'],['Close','close']].map(([label,key]) =>
        h('span', {key}, label, ' ', h('b', null, point?.[key] == null ? '—' : priceText(point[key]))))),
    h('div', {className:'price-plot'},
      h('div',{className:'price-scale'}, point && ticks.map((v,i) => h('span',{key:i},priceText(v)))),
      h('canvas', {className:'candles', ref:canvas, tabIndex:0, role:'img',
        'aria-label':'Execution candlesticks. Use left and right arrows to inspect, or Escape to follow the latest.',
        'aria-describedby':readoutId + ' ' + readoutId + '-detail',
        onPointerMove:inspect, onPointerDown:inspect, onKeyDown:navigate})),
    h('div', {className:'time-scale'}, h('span',null,time(plot.start)), h('span',null,time(plot.end))),
    h('p', {className:'muted', id:readoutId + '-detail'},
      point ? [time(point.start), forming && 'Forming', point.fills + (point.fills === 1 ? ' execution' : ' executions'),
        (point.open == null || point.close == null) && 'Range only · Historical open or close unavailable']
        .filter(Boolean).join(' · ') : 'No executions in this period. Matched orders will appear here.'));
}
