// One pending value and one wake-up, even if a hidden tab receives a long burst.
function latestPaint(buffer, paint) {
  let timer = null, frame = null, lastPaint = -Infinity;

  function unschedule() {
    clearTimeout(timer);
    if (frame !== null) cancelAnimationFrame(frame);
    timer = frame = null;
  }

  function schedule() {
    if (document.hidden || buffer.current === null || timer !== null || frame !== null) return;
    const wait = lastPaint + 100 - performance.now();
    if (wait > 0) {
      timer = setTimeout(() => { timer = null; schedule(); }, Math.ceil(wait));
    } else {
      frame = requestAnimationFrame(() => {
        frame = null;
        if (document.hidden) return;
        lastPaint = performance.now();
        const value = buffer.current;
        buffer.current = null;
        paint(value);
      });
    }
  }
  function visibilityChanged() {
    if (document.hidden) unschedule();
    else schedule();
  }
  function clear() {
    unschedule();
    buffer.current = null;
  }
  document.addEventListener('visibilitychange', visibilityChanged);
  return {
    push(value) { buffer.current = value; schedule(); },
    clear,
    stop() { clear(); document.removeEventListener('visibilitychange', visibilityChanged); }
  };
}
