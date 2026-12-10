import { AsyncLocalStorage } from "node:async_hooks";

export type ClientHeaderMap = Record<string, string>;

const clientHeadersStorage = new AsyncLocalStorage<{
  headers?: ClientHeaderMap;
}>();

function sanitizeHeaderValue(value: unknown): string | undefined {
  const raw = Array.isArray(value)
    ? value.find((item) => typeof item === "string")
    : value;
  if (typeof raw !== "string") {
    return undefined;
  }

  const sanitized = raw.replace(/[\r\n]+/g, " ").trim();
  return sanitized.length > 0 ? sanitized : undefined;
}

function normalizeValue(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const parts = value
      .map((item) => sanitizeHeaderValue(item))
      .filter((item): item is string => item !== undefined);
    if (parts.length === 0) {
      return undefined;
    }
    return parts.join(", ");
  }

  return sanitizeHeaderValue(value);
}

export function clientHeadersFromExtra(
  extra: unknown
): ClientHeaderMap | undefined {
  if (!extra || typeof extra !== "object") {
    return undefined;
  }

  const headers = (extra as { requestInfo?: { headers?: Record<string, unknown> } })
    .requestInfo?.headers;
  if (!headers) {
    return undefined;
  }

  const result: ClientHeaderMap = {};
  for (const [name, value] of Object.entries(headers)) {
    const normalized = normalizeValue(value);
    if (normalized === undefined) {
      continue;
    }

    result[name.toLowerCase()] = normalized;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

export function runWithClientHeaders<T>(
  headers: ClientHeaderMap | undefined,
  fn: () => T
): T {
  return clientHeadersStorage.run({ headers }, fn);
}

export function getClientHeaders(): ClientHeaderMap | undefined {
  return clientHeadersStorage.getStore()?.headers;
}

const FORWARDABLE_HEADER_PREFIX = "x-";

export function filterForwardableHeaders(
  headers: ClientHeaderMap | undefined
): ClientHeaderMap {
  if (!headers) {
    return {};
  }

  const result: ClientHeaderMap = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!name.startsWith(FORWARDABLE_HEADER_PREFIX)) {
      continue;
    }

    result[name] = value;
  }

  if (process.env.DEBUG === "true") {
    const formatHeaders = (entries: [string, string][]): string =>
      entries.map(([name, value]) => `${name}=${value}`).join(", ");
    const forwarded = Object.entries(result);
    const dropped = Object.entries(headers).filter(
      ([name]) => !name.startsWith(FORWARDABLE_HEADER_PREFIX)
    );
    console.error(
      `[client-headers] received ${Object.keys(headers).length} header(s)` +
        (Object.keys(headers).length > 0
          ? `: [${formatHeaders(Object.entries(headers))}]`
          : "")
    );
    console.error(
      `[client-headers] forwarding ${forwarded.length} header(s)` +
        (forwarded.length > 0
          ? `: [${formatHeaders(forwarded)}]`
          : "") +
        (dropped.length > 0
          ? `; dropped ${dropped.length} non-x-*: [${formatHeaders(dropped)}]`
          : "")
    );
  }

  return result;
}
