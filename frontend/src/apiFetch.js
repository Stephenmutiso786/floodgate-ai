const RETRYABLE_PROXY_STATUSES = new Set([502, 503, 504]);

export function apiConnectionMessage(input) {
  let target = `${window.location.origin}/api`;
  try { target = new URL(input, window.location.origin).href; } catch { /* show the safe same-origin endpoint */ }
  return `FLOOD GATE could not reach ${target}. The request was retried once; check the web /api proxy and backend service if it continues.`;
}

// Retry a safe read once when the Railway web-to-API proxy is restarting or
// resolving its private service target. Never replay uploads or mutations.
export async function fetchApi(input, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const canRetry = method === 'GET' && !options.body;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(input, options);
      if (!canRetry || attempt > 0 || !RETRYABLE_PROXY_STATUSES.has(response.status)) return response;
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      if (!canRetry || attempt > 0 || error?.name === 'AbortError') throw error;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 350));
  }
}
