import posthog from "posthog-js";

const token = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
const host = import.meta.env.VITE_POSTHOG_HOST;

/** Where the PostHog identity's Supabase user id is remembered. */
const IDENTIFIED_KEY = "rhs:posthog:identified";

/** True once `posthog.init` has run, so `reset()` never warns on an unconfigured build. */
let ready = false;

/**
 * Strip a URL's query string and hash before it leaves the browser. A check-in
 * link carries its one-time code in `?token=…`; that code is a capability and
 * must never reach an analytics service.
 */
function withoutQuery(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}`;
  } catch {
    return value;
  }
}

/** Keys that hold a URL somewhere in an event, including nested session props. */
const URL_KEYS = new Set([
  "u",
  "r",
  "$current_url",
  "$referrer",
  "$session_entry_url",
  "$session_entry_current_url",
  "$session_entry_referrer",
  "$initial_current_url",
  "$initial_referrer",
]);

/**
 * Strip the query string and hash from every URL in an event, including nested
 * `$initial_person_info`, `$client_session_props` and `$set` objects. The SDK
 * adds the first URL of the session to those; a password-reset hash or an email
 * in a query string must not leave the browser.
 */
function sanitizeUrls(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) sanitizeUrls(item);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value as Record<string, unknown>;
  for (const [key, child] of Object.entries(record)) {
    if (typeof child === "string" && URL_KEYS.has(key)) {
      record[key] = withoutQuery(child);
    } else {
      sanitizeUrls(child);
    }
  }
}

function storedIdentity(): string | null {
  try {
    return localStorage.getItem(IDENTIFIED_KEY);
  } catch {
    return null;
  }
}

/** Remember which account the persisted PostHog identity belongs to. */
export function rememberPostHogIdentity(userId: string): void {
  try {
    localStorage.setItem(IDENTIFIED_KEY, userId);
  } catch {
    // Storage can be unavailable in a locked-down browser; analytics still works.
  }
}

/** Clear PostHog's identity and the local marker. */
export function resetPostHogIdentity(): void {
  if (ready) posthog.reset();
  try {
    localStorage.removeItem(IDENTIFIED_KEY);
  } catch {
    // Nothing to clear.
  }
}

/**
 * Drop a persisted identity that is not the current account: an expired
 * session, or a different student on a shared phone. Returns true if it reset.
 */
export function clearOtherPostHogIdentity(currentUserId: string | null): boolean {
  const stored = storedIdentity();
  if (!stored || stored === currentUserId) return false;
  resetPostHogIdentity();
  return true;
}

/**
 * Configure PostHog once, at the app entry (`main.tsx`). Every other module
 * imports the same client with `import posthog from "./lib/posthog"` — nothing
 * else constructs it.
 *
 * This app holds student records, so the defaults are deliberately narrow:
 * no session replay (it would record names and attendance), no autocapture
 * (clicked elements can contain a name), no person profiles, no browser storage,
 * and no URL query strings or fragments.
 *
 * A missing token never breaks the app: analytics is a silent no-op until
 * `VITE_POSTHOG_PROJECT_TOKEN` and `VITE_POSTHOG_HOST` are set.
 */
export function initPostHog(): void {
  if (!token || !host) return;
  // Playwright and other automated browsers must not send QA runs to the
  // production PostHog project.
  if (typeof navigator !== "undefined" && navigator.webdriver) return;

  posthog.init(token, {
    api_host: host,
    capture_pageview: "history_change",
    // Uncaught errors and unhandled rejections become $exception events.
    capture_exceptions: true,
    autocapture: false,
    disable_session_recording: true,
    disable_surveys: true,
    person_profiles: "never",
    // No analytics cookie or browser storage: the SDK keeps its random id in
    // memory for this page. The theme and sign-in session use their own storage.
    persistence: "memory",
    // Strip URL fragments at capture time, in addition to `before_send`.
    disable_capture_url_hashes: true,
    // Mask the check-in code in any URL the SDK builds, including the session's
    // first URL and initial person info. `token` is used by `/checkin?token=…`.
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["token"],
    before_send: (event) => {
      // Walk the whole event, not only `properties`: `$set` and `$set_once`
      // carry the session's first URL too.
      sanitizeUrls(event);
      return event;
    },
  });
  ready = true;
}

export default posthog;
