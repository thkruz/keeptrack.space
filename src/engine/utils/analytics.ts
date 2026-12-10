/**
 * Product analytics entry point. Plugins call {@link trackEvent}; the telemetry plugin (when loaded and
 * consented) installs the real sink with {@link setAnalyticsSink}. Until then events are dropped.
 */
export type AnalyticsSink = (event: string, params?: Record<string, unknown>) => void;

let sink: AnalyticsSink | null = null;

/** Install (or clear with `null`) the function that receives tracked events. */
export const setAnalyticsSink = (next: AnalyticsSink | null): void => {
  sink = next;
};

/** Record a product-analytics event. A no-op when telemetry is not initialized. */
export const trackEvent = (event: string, params?: Record<string, unknown>): void => {
  if (params === undefined) {
    sink?.(event);

    return;
  }

  sink?.(event, params);
};
