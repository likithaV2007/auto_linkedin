import type { WebviewToExtensionMessage } from '@dev2linkedin/shared-types';

interface VsCodeApi {
  postMessage(message: WebviewToExtensionMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

let cachedApi: VsCodeApi | undefined;

export function getVsCodeApi(): VsCodeApi {
  if (!cachedApi) {
    if (typeof acquireVsCodeApi === 'function') {
      cachedApi = acquireVsCodeApi();
    } else {
      cachedApi = {
        postMessage: () => undefined,
        getState: () => undefined,
        setState: () => undefined,
      };
    }
  }
  return cachedApi;
}
