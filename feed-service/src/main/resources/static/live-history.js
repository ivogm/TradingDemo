// Match the API's UTC buckets, including the open bucket and calendar-month clamping.
function advanceHistoryWindow(series, period, now) {
  const width = series.bucketMinutes * 60000;
  const end = (Math.floor(now / width) + 1) * width;
  if (end <= Date.parse(series.end)) return series;
  const start = new Date(end);
  if (period === '1m') {
    const day = start.getUTCDate();
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 1);
    const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    start.setUTCDate(Math.min(day, lastDay));
  } else {
    const hours = {'1h':1, '6h':6, '24h':24, '1w':168};
    start.setTime(end - hours[period] * 3600000);
  }
  return {...series, start:start.toISOString(), end:new Date(end).toISOString(),
    points:series.points.filter(point => Date.parse(point.start) >= start.getTime())};
}

function applyHistoryUpdate(series, period, update) {
  if (series.epoch !== update.epoch) return null;
  if (update.version <= series.version) return series;
  if (update.version !== series.version + 1) return null;
  const {point} = update.buckets.find(bucket => bucket.minutes === series.bucketMinutes);
  const time = Date.parse(point.start);
  const window = advanceHistoryWindow(series, period, time);
  const points = window.points.slice();
  if (time >= Date.parse(window.start)) {
    const index = points.findIndex(existing => Date.parse(existing.start) >= time);
    if (index < 0) points.push(point);
    else if (Date.parse(points[index].start) === time) points[index] = point;
    else points.splice(index, 0, point);
  }
  return {...window, version:update.version, points};
}

function watchHistory(period, events, show, reportError) {
  const controller = new AbortController();
  let series, loading = false, retryTimer;
  let buffered = [];
  async function load() {
    if (loading || controller.signal.aborted) return;
    clearTimeout(retryTimer);
    loading = true;
    buffered = [];
    try {
      const response = await fetch('/api/trade-history?period=' + period, {signal:controller.signal});
      if (!response.ok) throw new Error();
      let snapshot = await response.json();
      if (controller.signal.aborted) return;
      // Frames may arrive while HTTP is in flight. Drop already-included versions.
      for (const update of buffered) {
        snapshot = applyHistoryUpdate(snapshot, period, update);
        if (!snapshot) break;
      }
      if (!snapshot) {
        retryTimer = setTimeout(load, 0);
        return;
      }
      series = snapshot;
      show(series);
      reportError(false);
    } catch {
      if (!controller.signal.aborted) {
        reportError(true);
        retryTimer = setTimeout(load, 2000);
      }
    } finally {
      loading = false;
    }
  }
  function receive({detail}) {
    if (loading) {
      // After a burst the version check will recover any gap via a fresh snapshot.
      if (buffered.length === 128) buffered = [];
      buffered.push(detail);
      return;
    }
    const next = series && applyHistoryUpdate(series, period, detail);
    if (!next) load();
    else if (next !== series) {
      series = next;
      show(series);
    }
  }
  events.addEventListener('update', receive);
  events.addEventListener('connected', load);
  load();
  // Only move the visible time window during a quiet market. No network request.
  const clock = setInterval(() => {
    if (!series) return;
    const next = advanceHistoryWindow(series, period, Date.now());
    if (next !== series) { series = next; show(series); }
  }, 1000);
  return () => {
    controller.abort();
    clearInterval(clock);
    clearTimeout(retryTimer);
    events.removeEventListener('update', receive);
    events.removeEventListener('connected', load);
  };
}
