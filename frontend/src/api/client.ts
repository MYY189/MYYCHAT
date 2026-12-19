import type { Me } from './types';

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown> | null;
  retryAfter: number | null;
  constructor(status: number, message: string, data: Record<string, unknown> | null) {
    super(message);
    this.status = status;
    this.data = data;
    const ra = data && typeof data.retry_after === 'number' ? data.retry_after : null;
    this.retryAfter = ra;
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<{ access: string; user: Me } | null> | null = null;
const tokenListeners = new Set<(t: string | null) => void>();
let onSessionLost: (() => void) | null = null;

export const getAccessToken = () => accessToken;
export function setAccessToken(t: string | null) {
  accessToken = t;
  tokenListeners.forEach((l) => l(t));
}
export function onToken(l: (t: string | null) => void) {
  tokenListeners.add(l);
  return () => tokenListeners.delete(l);
}
export function setSessionLostHandler(fn: (() => void) | null) {
  onSessionLost = fn;
}

/** Refresh through the httpOnly cookie. Concurrent calls share one request. */
export function refreshSession(): Promise<{ access: string; user: Me } | null> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await fetch('/api/auth/refresh/', { method: 'POST', credentials: 'include' });
        if (!res.ok) {
          setAccessToken(null);
          return null;
        }
        const data = (await res.json()) as { access: string; user: Me };
        setAccessToken(data.access);
        return data;
      } catch {
        return null;
      } finally {
        setTimeout(() => {
          refreshInFlight = null;
        }, 0);
      }
    })();
  }
  return refreshInFlight;
}

/** Returns a valid access token, refreshing first when none is held. */
export async function ensureToken(): Promise<string | null> {
  if (accessToken) return accessToken;
  const r = await refreshSession();
  return r ? r.access : null;
}

async function parseError(res: Response): Promise<ApiError> {
  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  let msg = res.statusText || 'Request failed';
  if (data) {
    if (typeof data.detail === 'string') msg = data.detail;
    else {
      const first = Object.entries(data).find(([, v]) => Array.isArray(v) || typeof v === 'string');
      if (first) {
        const v = first[1];
        msg = `${first[0]}: ${Array.isArray(v) ? v.join(' ') : String(v)}`;
      }
    }
  }
  return new ApiError(res.status, msg, data);
}

export interface ReqOptions {
  auth?: boolean; // default true
  signal?: AbortSignal;
}

async function doFetch(method: string, path: string, body: unknown, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(path, { method, headers, body: payload, credentials: 'include' });
}

export async function rawRequest(method: string, path: string, body?: unknown, opts: ReqOptions = {}): Promise<Response> {
  const auth = opts.auth !== false;
  let res = await doFetch(method, path, body, auth ? await ensureToken() : null);
  if (res.status === 401 && auth) {
    setAccessToken(null);
    const r = await refreshSession();
    if (!r) {
      onSessionLost?.();
      throw await parseError(res);
    }
    res = await doFetch(method, path, body, r.access); // single retry
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function request<T>(method: string, path: string, body?: unknown, opts: ReqOptions = {}): Promise<T> {
  const res = await rawRequest(method, path, body, opts);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const get = <T>(p: string, o?: ReqOptions) => request<T>('GET', p, undefined, o);
export const post = <T>(p: string, b?: unknown, o?: ReqOptions) => request<T>('POST', p, b ?? {}, o);
export const put = <T>(p: string, b?: unknown, o?: ReqOptions) => request<T>('PUT', p, b, o);
export const patch = <T>(p: string, b?: unknown, o?: ReqOptions) => request<T>('PATCH', p, b, o);
export const del = <T = void>(p: string, b?: unknown, o?: ReqOptions) => request<T>('DELETE', p, b, o);

export function errMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return /failed to fetch|networkerror|load failed|network request failed/i.test(e.message) ? 'No connection. Check your internet and try again.' : e.message;
  return 'Something went wrong';
}
