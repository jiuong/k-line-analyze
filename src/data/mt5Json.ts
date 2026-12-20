import {
  MT5_FETCH_TIMEOUT_MS,
  Mt5ApiError,
  resolveMt5BaseUrl,
  type FetchBarsOptions,
} from "./fetchBars.js";

export type Mt5JsonOptions = FetchBarsOptions;

export type Mt5Envelope<T> = {
  data: T;
  meta: Record<string, unknown>;
};

function resolveTimeout(timeoutMs: number | undefined): number {
  const value = timeoutMs ?? MT5_FETCH_TIMEOUT_MS;
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError("mt5Json: timeoutMs must be a finite number > 0");
  }
  return value;
}

function errorFromBody(body: unknown, status: number): Mt5ApiError {
  const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const nested =
    root.detail && typeof root.detail === "object"
      ? (root.detail as Record<string, unknown>)
      : root;
  const err = nested.error && typeof nested.error === "object" ? (nested.error as Record<string, unknown>) : {};
  const code = typeof err.code === "string" ? err.code : "HTTP_ERROR";
  const message =
    typeof err.message === "string" ? err.message : `MT5 request failed (HTTP ${status})`;
  return new Mt5ApiError(code, message, status);
}

/** Shared JSON request against the MT5 microservice. */
export async function mt5Json<T>(
  path: string,
  options: Mt5JsonOptions & { method?: string; body?: unknown; query?: Record<string, string | number | undefined> } = {},
): Promise<Mt5Envelope<T>> {
  const baseUrl = resolveMt5BaseUrl(options.baseUrl);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new Error("global fetch is unavailable; use Node.js 18+");
  }
  const url = new URL(`${baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value === undefined) continue;
      url.searchParams.set(key, String(value));
    }
  }
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: options.method ?? "GET",
      headers: options.body === undefined ? undefined : { "content-type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(resolveTimeout(options.timeoutMs)),
    });
  } catch (err) {
    if (err instanceof Mt5ApiError) throw err;
    const reason = err instanceof Error ? err.message : String(err);
    throw new Mt5ApiError(
      "NETWORK",
      `cannot reach MT5 at ${baseUrl} (${reason}). Check MT5_BASE_URL and that the service is running.`,
      0,
    );
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Mt5ApiError("INVALID_RESPONSE", `MT5 response is not JSON (HTTP ${res.status})`, res.status);
  }
  if (!res.ok) throw errorFromBody(body, res.status);
  if (!body || typeof body !== "object" || !("data" in body)) {
    throw new Mt5ApiError("INVALID_RESPONSE", "MT5 response missing data", res.status);
  }
  const envelope = body as { data: T; meta?: Record<string, unknown> };
  return { data: envelope.data, meta: envelope.meta ?? {} };
}
