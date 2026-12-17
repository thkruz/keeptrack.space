import { t7e } from '@app/engine/locales/keys';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { settingsManager } from '@app/settings/settings';
import { resolveUrl } from './request-url';

let hasShown401Warning_ = false;

export const resetApiKeyWarning = (): void => {
  hasShown401Warning_ = false;
};

let apiKeyRevision_ = 0;

/** Counts changes of the configured key without exposing it, so callers can tell "the key changed" from "same key". */
export const getApiKeyRevision = (): number => apiKeyRevision_;

/** Host only: called when the signed-in session replaces the key. */
export const bumpApiKeyRevision = (): void => {
  apiKeyRevision_++;
};

/**
 * True only when the URL parses and its origin is exactly the configured KeepTrack API origin. Relative URLs,
 * userinfo tricks, lookalike hosts and the API name inside a path or query all fail the origin comparison.
 */
export const isKeepTrackApiUrl = (url: string): boolean => {
  try {
    const apiOrigin = new URL(settingsManager?.apiServer || 'https://api.keeptrack.space').origin;
    const parsed = new URL(url);

    return parsed.origin === apiOrigin && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
};

const fetchWithKey_ = (input: RequestInfo | URL, init: RequestInit | undefined, url: string): Promise<Response> => {
  const apiKey = settingsManager?.apiKey;

  if (apiKey && isKeepTrackApiUrl(url)) {
    const headers = new Headers(init?.headers);

    headers.set('x-api-key', apiKey);

    return fetch(input, { ...init, headers });
  }

  return fetch(input, init);
};

/**
 * Wrapper around fetch() that injects the API key header for
 * requests to api.keeptrack.space when an apiKey is configured.
 *
 * Shows a one-time warning toast if the API responds with 401, unless the caller reports a rejected key in its own
 * panel and passes `warnOnUnauthorized: false`.
 */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit, options?: { warnOnUnauthorized?: boolean }): Promise<Response> => {
  const url = resolveUrl(input);
  const response = await fetchWithKey_(input, init, url);

  if (options?.warnOnUnauthorized !== false && !hasShown401Warning_ && response.status === 401 && isKeepTrackApiUrl(url)) {
    hasShown401Warning_ = true;
    errorManagerInstance.warnToast(t7e('errorMsgs.apiKeyRequired'));
  }

  return response;
};
