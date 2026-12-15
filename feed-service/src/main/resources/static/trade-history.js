const historyPeriods = [
  ['1h', 'Last hour'], ['6h', 'Last 6 hours'], ['24h', 'Last 24 hours'],
  ['1w', 'Last week'], ['1m', 'Last month']
];
const priceSeries = [
  ['highest', 'High', '#176e64'], ['average', 'Average', '#345eac'], ['lowest', 'Low', '#ac5730']
];

function PricePlot({series}) {
  const [selected, setSelected] = useState(null);
  const {points, bucketMinutes} = series;
  const start = Date.parse(series.start);
  const end = Date.parse(series.end);
  const interval = bucketMinutes * 60000;
  const times = points.map(p => Date.parse(p.start));
  const low = Math.min(...points.map(p => p.lowest));
  const high = Math.max(...points.map(p => p.highest));
  const y = value => high === low ? 90 : 166 - (value - low) / (high - low) * 152;
  const x = t => (t + interval / 2 - start) / (end - start) * 800;
  const index = selected === null ? points.length - 1 : Math.min(selected, points.length - 1);
  const point = points[index];
  const timeLabel = ms => new Date(ms).toLocaleString(undefined, {
    month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'
  });

  function inspect(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = (event.clientX - bounds.left) / bounds.width * 800;
    let nearest = 0;
    times.forEach((time, i) => {
      if (Math.abs(x(time) - position) < Math.abs(x(times[nearest]) - position)) nearest = i;
    });
    setSelected(nearest);
  }

  return h(React.Fragment, null,
    h('div', {className:'history-values'},
      ...priceSeries.map(([key,label,color]) => h('span',{key},
        h('i',{style:{background:color}}), label, ' ', h('b',null,point ? priceText(point[key]) : '—')))),
    h('div', {className:'price-plot'},
      h('div',{className:'price-scale'}, !point ? null : high === low ? h('span',null,priceText(low)) :
        [high, (high+low)/2, low].map((v,i) => h('span',{key:i},priceText(v)))),
      h('svg',{viewBox:'0 0 800 180',preserveAspectRatio:'none',tabIndex:0,role:'img',
        'aria-label':'Execution price history. Use left and right arrows to inspect intervals.',
        onPointerMove:point ? inspect : undefined,onKeyDown:e => {
          if (!point) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            setSelected(Math.max(0, Math.min(points.length-1,index + (e.key === 'ArrowLeft' ? -1 : 1))));
          }
        }},
        ...[14,90,166].map(v => h('line',{key:v,x1:0,x2:800,y1:v,y2:v,stroke:'#e2e8eb'})),
        point && h('line',{x1:x(times[index]),x2:x(times[index]),y1:0,y2:180,stroke:'#b7c5cc',strokeDasharray:'3 4'}),
        ...priceSeries.map(([key,label,color], n) => {
          const path = points.map((p,i) =>
            (i && times[i]-times[i-1] === interval ? 'L' : 'M') + x(times[i]) + ',' + y(p[key])).join(' ');
          return h('g',{key,stroke:color,fill:color},
            h('path',{d:path,fill:'none',strokeWidth:2,vectorEffect:'non-scaling-stroke'}),
            ...points.map((p,i) => h('circle',{key:p.start,cx:x(times[i]),cy:y(p[key]),
              r:(i === index ? 5 : 3.5) - n,stroke:'none'})));
        }))),
    h('div',{className:'time-scale'},h('span',null,timeLabel(start)),h('span',null,timeLabel(end))),
    h('p',{className:'muted'},point
      ? timeLabel(times[index]) + ' · ' + bucketMinutes + '-minute interval · ' + point.fills +
        (point.fills === 1 ? ' execution' : ' executions')
      : 'No executions in this period. Matched orders will appear here.'));
}

const TradeHistoryChart = React.memo(function TradeHistoryChart({historyEvents}) {
  const [period, setPeriod] = useState('1h');
  const [mode, setMode] = useState('Line');
  const [series, setSeries] = useState(null);
  const [error, setError] = useState(false);
  const pendingSeries = React.useRef(null);
  useEffect(() => {
    setSeries(null);
    setError(false);
    const frames = latestPaint(pendingSeries, setSeries);
    // Hidden tabs can be suspended for hours. Resume from one authoritative baseline
    // and let watchHistory apply versioned pushes received during that request.
    let stop;
    function syncVisibility() {
      if (document.visibilityState === 'visible') {
        stop ??= watchHistory(period, historyEvents, frames.push, setError);
      } else {
        stop?.();
        stop = null;
        frames.clear();
      }
    }
    document.addEventListener('visibilitychange', syncVisibility);
    syncVisibility();
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      stop?.();
      frames.stop();
    };
  }, [period, historyEvents]);

  return h('article',{className:'trade-history'},
    h('div',{className:'heading'},h('div',null,h('h2',null,'Execution price history'),
      h('small',null,'USD per BTC', series && ' · ' + series.bucketMinutes + '-minute intervals')),
      h('div', {className:'history-controls'},
        h('div', {className:'switch',role:'group','aria-label':'Chart type'}, ...['Line','Candles'].map(label =>
          h('button', {key:label,type:'button','aria-pressed':mode === label,onClick:() => setMode(label)}, label))),
        h('select',{'aria-label':'History period',value:period,
          onChange:e => setPeriod(e.target.value)},...historyPeriods.map(([value,label]) => h('option',{key:value,value},label))))),
    error && h('p',{role:'status'},'History unavailable. Reconnecting…'),
    series ? h(mode === 'Line' ? PricePlot : CandlePlot,{key:period,series}) :
      !error && h('p',{className:'muted'},'Loading trade history…'));
});
