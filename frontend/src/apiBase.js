// Production is served by Nginx, which proxies /api to the private Railway API
// service. A public API URL baked into a build can become stale and bypass the
// cookie-compatible same-origin proxy, so only local Vite development may
// override the base URL.
const API_BASE = import.meta.env.DEV
  ? (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
  : '';

export default API_BASE;
