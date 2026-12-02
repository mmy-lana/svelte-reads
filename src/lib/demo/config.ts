/**
 * Demo-mode switch for frontend-only deployments.
 *
 * The whole demo surface is gated by a single environment value so no component
 * or route has to know about it:
 *
 *   VITE_DEMO_MODE=true
 *
 * When it is off (the default), every store is wired to its Firestore gateway
 * exactly as before. When it is on, the five store singletons are wired to the
 * in-memory gateways in `$lib/demo`, which are seeded from static fixtures and
 * persist reader changes to `localStorage` instead of Firestore.
 *
 * Resolution lives in a pure function so the parsing rules are testable without
 * a Vite runtime, and so a CLI script can reuse them.
 */

/** Shape of the Vite environment this module consumes. */
export interface DemoEnvSource {
  VITE_DEMO_MODE?: string;
}

/**
 * Values accepted as "on".
 *
 * Deliberately explicit: a deploy pipeline that sets `VITE_DEMO_MODE=false`
 * (or omits it) must never accidentally ship the demo fixtures.
 */
const ENABLED_VALUES = new Set(['true', '1', 'yes', 'on']);

export function resolveDemoMode(env: DemoEnvSource): boolean {
  const raw = typeof env.VITE_DEMO_MODE === 'string' ? env.VITE_DEMO_MODE.trim().toLowerCase() : '';
  return ENABLED_VALUES.has(raw);
}

/**
 * Live environment captured at module load.
 *
 * `import.meta.env` is statically replaced by Vite, so the flag is a build-time
 * constant in both the SSR bundle and the browser bundle. Outside Vite (Node CLI
 * scripts) it degrades to an empty environment, i.e. demo mode off.
 */
const runtimeEnv: DemoEnvSource = (import.meta.env as DemoEnvSource | undefined) ?? {};

/** True when the build should serve the in-memory demo catalog. */
export const demoModeEnabled: boolean = resolveDemoMode(runtimeEnv);
