/**
 * Optional API token support for deployments that expose the server beyond
 * localhost (AEROVERIFY_API_TOKEN on the server).
 *
 * Open the console once as  http://host:3001/?token=<TOKEN>  – the token is kept in
 * sessionStorage, removed from the address bar, and attached as a Bearer header to
 * same-origin /api/aeroverify requests only (never to third-party URLs).
 */

const STORAGE_KEY = 'aeroverify.apiToken';
const API_PREFIX = '/api/aeroverify';

function readToken(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function captureTokenFromUrl(): void {
  try {
    const url = new URL(window.location.href);
    const token = url.searchParams.get('token');
    if (!token) return;
    window.sessionStorage.setItem(STORAGE_KEY, token);
    url.searchParams.delete('token');
    window.history.replaceState(null, '', url.toString());
  } catch {
    /* storage unavailable (private mode) – token simply not persisted */
  }
}

export function isSameOriginApiUrl(input: string, origin: string): boolean {
  try {
    const url = new URL(input, origin);
    return url.origin === origin && url.pathname.startsWith(API_PREFIX);
  } catch {
    return false;
  }
}

export function installApiTokenFetch(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  captureTokenFromUrl();
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const token = readToken();
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!token || !isSameOriginApiUrl(rawUrl, window.location.origin)) {
      return originalFetch(input, init);
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    return originalFetch(input, { ...init, headers });
  };
}
