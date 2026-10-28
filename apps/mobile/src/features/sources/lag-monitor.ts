/**
 * Measures JS thread stalls: a timer that should fire every `intervalMs` reports how late it
 * actually fired. Used by the S1 benchmark to check that scanning does not freeze the UI.
 */
export function startLagMonitor(intervalMs = 50) {
  let last = Date.now();
  let maxLagMs = 0;
  let stalls = 0; // timers that fired more than 100 ms late
  const timer = setInterval(() => {
    const t = Date.now();
    const lag = t - last - intervalMs;
    last = t;
    if (lag > maxLagMs) maxLagMs = lag;
    if (lag > 100) stalls++;
  }, intervalMs);
  return {
    stop() {
      clearInterval(timer);
      return { maxLagMs, stalls };
    },
  };
}
