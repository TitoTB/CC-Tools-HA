export const SESSION_PROFILE_RESPONSE_TIMEOUT_MS = 45000;

// Listen before navigation without starting the response deadline until the
// document and any challenge recovery have finished. Retain early responses.
export function captureSessionProfileResponse(page, { endpoint = '/api/cxy/v3/user/getInfo',
  timeout = SESSION_PROFILE_RESPONSE_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now } = {}) {
  let latest = null, resolveWait = null, timer = null, stopped = false;
  const startedAt = now();
  let observedAt = null, waitStartedAt = null;
  function finish(response) {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const resolve = resolveWait; resolveWait = null;
    resolve?.(response);
  }
  function onResponse(response) {
    let url;
    try { url = new URL(response.url()); } catch { return; }
    if (!['https://www.crealitycloud.com', 'https://api.crealitycloud.com'].includes(url.origin) || url.pathname !== endpoint) return;
    latest = response; observedAt = now(); finish(response);
  }
  function stop() {
    stopped = true;
    page.off('response', onResponse);
    page.off('close', stop);
    finish(null);
  }
  page.on('response', onResponse);
  page.on('close', stop);
  return {
    wait() {
      waitStartedAt = now();
      if (latest || stopped) return Promise.resolve(latest);
      return new Promise(resolve => { resolveWait = resolve; timer = setTimer(() => finish(null), timeout); });
    },
    stop,
    diagnostic() { return { endpoint, responseWaitMs: timeout, navigationElapsedMs: (waitStartedAt ?? now()) - startedAt,
      responseObserved: Boolean(latest), responseObservedAfterMs: observedAt === null ? null : observedAt - startedAt }; }
  };
}
