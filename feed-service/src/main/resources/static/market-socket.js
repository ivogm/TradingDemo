// Each attempt owns its socket. Late events from an abandoned connection are ignored.
function watchMarketSocket(url, {onOpen, onFrame, onDrop, onStatus}) {
  let socket, retryTimer, probeTimer, deadlineTimer;
  let failures = 0, sequence = 0, sentAt = null, openedAt = null;

  function cancelProbe() {
    clearTimeout(probeTimer);
    sentAt = null;
  }
  function retry() {
    const base = Math.min(30000, 1000 * 2 ** Math.min(failures++, 5));
    const deadline = performance.now() + base * (0.8 + 0.2 * Math.random());
    function countdown() {
      const remaining = deadline - performance.now();
      if (remaining <= 0) { connect(); return; }
      onStatus({phase:'retry', seconds:Math.ceil(remaining / 1000)});
      retryTimer = setTimeout(countdown, Math.min(1000, Math.ceil(remaining)));
    }
    countdown();
  }
  function drop() {
    const lost = socket;
    socket = null;
    cancelProbe();
    clearTimeout(deadlineTimer);
    openedAt = null;
    lost.close();
    onDrop();
    retry();
  }
  function probe() {
    cancelProbe();
    if (document.visibilityState !== 'visible' || socket?.readyState !== WebSocket.OPEN) return;
    sentAt = performance.now();
    socket.send('ping:' + ++sequence);
    // Detect a silent connection even if the browser has not delivered a close event.
    probeTimer = setTimeout(drop, 10000);
  }
  function connect() {
    onStatus({phase:failures ? 'reconnecting' : 'connecting'});
    const current = new WebSocket(url);
    socket = current;
    deadlineTimer = setTimeout(drop, 12000);
    current.onopen = () => {
      if (current !== socket) return;
      clearTimeout(deadlineTimer);
      openedAt = performance.now();
      onStatus({phase:'connected'});
      onOpen();
      probe();
    };
    current.onmessage = ({data}) => {
      if (current !== socket) return;
      if (data.startsWith('pong:')) {
        if (sentAt !== null && data === 'pong:' + sequence) {
          const latency = Math.round(performance.now() - sentAt);
          if (performance.now() - openedAt >= 10000) failures = 0;
          cancelProbe();
          onStatus({phase:'connected', latency});
          probeTimer = setTimeout(probe, 10000);
        }
        return;
      }
      onFrame(JSON.parse(data));
    };
    current.onclose = () => { if (current === socket) drop(); };
  }
  document.addEventListener('visibilitychange', probe);
  connect();
  return () => {
    document.removeEventListener('visibilitychange', probe);
    clearTimeout(retryTimer);
    clearTimeout(deadlineTimer);
    cancelProbe();
    const current = socket;
    socket = null;
    current?.close();
  };
}
