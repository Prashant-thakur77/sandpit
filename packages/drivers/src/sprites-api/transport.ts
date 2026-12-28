// Transports for the Sprites HTTP API. A transport knows the base URL and how to authenticate;
// the driver only gives it a method, a path starting with /v1/, and an optional body.

export const SPRITES_API_VERSION = '2026-12-01';
export const SPRITES_API_VERSION_HEADER = 'Sprites-Api-Version';

// The provider segment of a Custom API connection in the connector gateway path:
// <gatewayBase>/<provider>/<connection id>/<path>. Not confirmed on a real Sprite (see gatewayTransport).
export const CUSTOM_API_PROVIDER = 'custom_api';

export interface TransportOptions {
  /** Raw bytes sent as application/octet-stream instead of a JSON body. */
  raw?: Uint8Array;
  /** Query string parameters. */
  query?: Record<string, string>;
}

export type Transport = (method: string, path: string, body?: unknown, opts?: TransportOptions) => Promise<Response>;

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function buildUrl(base: string, path: string, query?: Record<string, string>): string {
  const cleanBase = base.replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const qs = query && Object.keys(query).length > 0 ? `?${new URLSearchParams(query).toString()}` : '';
  return `${cleanBase}${cleanPath}${qs}`;
}

function buildInit(method: string, headers: Record<string, string>, body: unknown, opts?: TransportOptions): RequestInit {
  const init: RequestInit = { method, headers };
  if (opts?.raw !== undefined) {
    headers['Content-Type'] = 'application/octet-stream';
    init.body = opts.raw;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return init;
}

// Calls the API directly with a bearer token. For setup and bench runs from a laptop.
export function directTransport(options: { token: string; baseUrl?: string; fetch?: FetchLike }): Transport {
  const baseUrl = options.baseUrl ?? 'https://api.sprites.dev';
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  if (!options.token) throw new Error('directTransport needs a token');
  return (method, path, body, opts) => {
    const headers: Record<string, string> = {
      [SPRITES_API_VERSION_HEADER]: SPRITES_API_VERSION,
      Authorization: `Bearer ${options.token}`,
    };
    return doFetch(buildUrl(baseUrl, path, opts?.query), buildInit(method, headers, body, opts));
  };
}

// Calls the API through the connector gateway's Custom API connection. The gateway adds the
// credentials, so no Authorization header is sent.
// Reported closed by the platform: the gateway is said to refuse a Custom API connection that
// targets the Sprites API itself. Kept for the day that changes; nothing selects it by default.
// A Line on a Sprite uses capability grants (../grants/).
export function gatewayTransport(options: { gatewayBase: string; connectionId: string; fetch?: FetchLike }): Transport {
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  if (!options.gatewayBase) throw new Error('gatewayTransport needs a gatewayBase');
  if (!options.connectionId) throw new Error('gatewayTransport needs a connectionId');
  const base = `${options.gatewayBase.replace(/\/+$/, '')}/${CUSTOM_API_PROVIDER}/${encodeURIComponent(options.connectionId)}`;
  return (method, path, body, opts) => {
    const headers: Record<string, string> = { [SPRITES_API_VERSION_HEADER]: SPRITES_API_VERSION };
    return doFetch(buildUrl(base, path, opts?.query), buildInit(method, headers, body, opts));
  };
}
