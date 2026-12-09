/**
 * Service-worker registration that actually delivers updates.
 *
 * The worker precaches the whole app, so a returning visitor is served the
 * copy saved on their last visit. When a deploy lands, the new worker installs
 * in the background and (skipWaiting + clientsClaim) takes over the open page,
 * but the page itself is still the old code until it reloads. A phone keeps a
 * home-screen app alive in memory for days, so "next load" can be a long way
 * off. This module closes the gap:
 *
 * - it checks for a new version on open, whenever the app comes back to the
 *   foreground, and hourly while it stays open;
 * - when a new version takes over, it reloads — but only while the home screen
 *   is showing. A drill in progress is never interrupted; the reload waits
 *   until the learner is back home.
 */

let updateReady = false;
let reloadSafe = false;

/** App calls this on every screen change: true only for the home screen. */
export function setReloadSafe(safe: boolean): void {
  reloadSafe = safe;
  if (safe && updateReady) window.location.reload();
}

export function registerServiceWorker(): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;

  // The first install claims an uncontrolled page; that is the same version,
  // so only a change of an existing controller means new code is waiting.
  let controlled = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true;
      return;
    }
    updateReady = true;
    if (reloadSafe) window.location.reload();
  });

  const base = import.meta.env.BASE_URL;
  navigator.serviceWorker
    .register(`${base}sw.js`, { scope: base })
    .then((registration) => {
      const check = () => {
        if (navigator.onLine) registration.update().catch(() => {});
      };
      check();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
      window.setInterval(check, 60 * 60 * 1000);
    })
    .catch(() => {
      // No worker (private mode, unsupported): the app still runs online.
    });
}
