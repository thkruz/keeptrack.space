import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { t7e } from '@app/locales/keys';
import { settingsManager } from '@app/settings/settings';

let hasShown401Warning_ = false;

export const resetApiKeyWarning = (): void => {
  hasShown401Warning_ = false;
};

const resolveUrl_ = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.href;
  }

  return input.url;
};

const fetchWithKey_ = (input: RequestInfo | URL, init: RequestInit | undefined, url: string): Promise<Response> => {
  const apiKey = settingsManager?.apiKey;

  if (apiKey && url.includes('api.keeptrack.space')) {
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
 * Shows a one-time warning toast if the API responds with 401.
 */
export const apiFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = resolveUrl_(input);
  const response = await fetchWithKey_(input, init, url);

  if (!hasShown401Warning_ && response.status === 401 && url.includes('api.keeptrack.space')) {
    hasShown401Warning_ = true;
    errorManagerInstance.warnToast(t7e('errorMsgs.apiKeyRequired'));
  }

  return response;
};
