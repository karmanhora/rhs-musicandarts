import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { Session, User } from "@supabase/supabase-js";
import type { AuthAudience } from "../lib/constants";
import { getSignupAccountType, setSignupAccountType } from "../lib/rpc";
import { clearAppearanceCache } from "../lib/personalization";
import { SignOutOutro } from "../components/SignOutOutro";
import { useToast } from "../components/ui";
import { supabase } from "../lib/supabase";
import posthog, {
  clearOtherPostHogIdentity,
  rememberPostHogIdentity,
  resetPostHogIdentity,
} from "../lib/posthog";
import {
  clearNativeOAuth,
  isNativeApp,
  listenForNativeAuth,
  nativeAuthRedirect,
  openNativeOAuth,
  rememberNativeOAuth,
  takeNativeOAuth,
} from "../lib/nativeAuth";
import type { NativeOAuthPending } from "../lib/nativeAuth";

/**
 * The signed-in session, from Supabase Auth.
 *
 * This is the whole of the app's idea of "who is signed in": one subscription to
 * Supabase Auth, plus the five calls the screens need. Everything below it —
 * `profiles`, memberships, roles, RLS — resolves the caller server-side from the
 * token this hook holds the mirror of, so no screen ever decides who they are.
 *
 * The identity that matters is `userId`: it is `auth.uid()`, the value stored in
 * `profiles.auth_user_id` (supabase/migrations/021), which is how the database
 * maps an account to a person.
 */

export type AuthStatus = "loading" | "signed-out" | "signed-in";

export interface AuthState {
  status: AuthStatus;
  /**
   * A web sign-out is still running or is restoring after a failure. The
   * sign-in screen must not mount while this is true.
   */
  signOutInProgress: boolean;
  session: Session | null;
  user: User | null;
  /** `auth.uid()` — the value `profiles.auth_user_id` holds. */
  userId: string | null;
  email: string | null;
  /** Self-declared at sign-up; determines whether this account may start programs. */
  accountType: AuthAudience | null;
  accountTypeLoading: boolean;
  accountTypeSetupError: string | null;
  /**
   * Whether Supabase Auth has confirmed this address
   * (`user.email_confirmed_at`). Shown on the account settings screen so a
   * person is never left guessing whether the confirmation link worked.
   */
  emailVerified: boolean;
  /**
   * Set when the page was opened from an email link Supabase had already
   * consumed (`otp_expired` / "Email link is invalid or has expired"). The
   * account is usually confirmed already; the notice says to sign in or use
   * the code from the same email.
   */
  authLinkError: string | null;
  /** Name the account was created with, if we ever asked for one. */
  displayName: string | null;
  /**
   * True when the page was opened from a password-recovery link. The app shows
   * "set a new password" and nothing else until that is done (or skipped).
   */
  recovering: boolean;
  clearRecovery: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signInWithGoogle: (
    redirectTo: string,
    nativeOptions?: { accountType?: AuthAudience; returnTo?: string }
  ) => Promise<{ error: string | null }>;
  signUp: (
    email: string,
    password: string,
    audience: AuthAudience,
    displayName?: string
  ) => Promise<{
    error: string | null;
    needsConfirmation: boolean;
    /**
     * The address already has an account. Supabase answers that case with no
     * error and no session (so a stranger cannot probe which addresses are
     * registered), which is why the form has to say something rather than
     * leaving the person waiting for an email that will never arrive.
     */
    existingAccount: boolean;
  }>;
  signOut: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<{ error: string | null }>;
  /** Re-send the sign-up confirmation; email confirmation is on for this project. */
  resendConfirmation: (email: string) => Promise<{ error: string | null }>;
  /**
   * Confirm with the `{{ .Token }}` code from the confirmation email. Its length
   * is the project's `mailer_otp_length` (8 on this project), so never hardcode
   * six.
   *
   * `spent` says the refusal was "already used or expired" rather than a wrong
   * code. The link and the code are the *same* one-time token: whichever a mail
   * scanner, a second tap or the person themselves uses first spends the other.
   * A spent token normally means the address is confirmed already, so the caller
   * can try the password instead of showing an error.
   */
  confirmEmail: (
    email: string,
    code: string
  ) => Promise<{ error: string | null; spent: boolean }>;
  updatePassword: (password: string) => Promise<{ error: string | null }>;
  /**
   * Start a change of the sign-in email. Supabase Auth owns the address, so
   * this only *asks*: the confirmation links it sends are what actually move it
   * (and with "secure email change" on, both the old and the new address must
   * be confirmed before anything changes). Nothing here is stored locally.
   */
  updateEmail: (email: string) => Promise<{ error: string | null }>;
  /** End every *other* session, keeping this device signed in. */
  signOutOthers: () => Promise<{ error: string | null }>;
  deleteAccount: () => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Supabase's messages are accurate and technical; these are the handful students
 * actually meet, said the way the rest of the app talks. Anything not listed —
 * including any network or server fault — is passed through untouched, because
 * hiding it is how a "wrong password" ends up masking a broken deployment.
 */
function readable(message: string): string {
  const text = message.trim();

  // The minimum length is a project setting, not a constant: quote whatever the
  // server says rather than a number this file would have to guess.
  const tooShort = text.match(/password should be at least (\d+)/i);
  if (tooShort) return `Your password needs to be at least ${tooShort[1]} characters.`;

  const known: [RegExp, string][] = [
    [/invalid login credentials/i, "That email and password don't match. Check them and try again."],
    [/email not confirmed/i, "Confirm your email first — we sent you a link when you signed up."],
    [
      /user already registered/i,
      "That email already has an account. Sign in instead, or reset the password.",
    ],
    [
      /new password should be different/i,
      "That is your current password — pick a new one.",
    ],
    [/unable to validate email address|invalid format/i, "That doesn't look like an email address."],
    [
      /email rate limit exceeded|over_email_send_rate_limit/i,
      "Too many emails just now — wait a minute and try again.",
    ],
    // Delivery failed, not validation: GoTrue's transport answered a generic
    // 500. The transport is Resend's SMTP relay, so this is Resend refusing us
    // for a reason of its own — a domain that has not finished verifying, a
    // revoked key, or a rate limit. "Error sending confirmation email" tells a
    // student nothing and reads like their mistake, so name the side it is on
    // and give the one route that needs no email.
    [
      /error sending [a-z ]*email/i,
      "We couldn't send that email — that's on our side, not your account. Try again in a minute, or use Continue with Google with this same address to get in now.",
    ],    [
      /token has expired|invalid.*(token|otp)|otp.*(expired|invalid)|one-time token not found/i,
      "That code has already been used, or it has expired. If your address is confirmed, sign in with your password instead.",
    ],
    [
      /only an email address or phone number should be provided on verify/i,
      "Enter the email address you signed up with, then the code.",
    ],
    [
      /security purposes|only request this after/i,
      "Just a moment — wait a few seconds before trying that again.",
    ],
    [
      /auth session missing|session_not_found/i,
      "Your sign-in link has expired. Ask for a new one.",
    ],
  ];
  for (const [pattern, friendly] of known) {
    if (pattern.test(text)) return friendly;
  }
  return text || "Something went wrong. Try again.";
}

/**
 * A confirmation or recovery link that has already been used lands with
 * `#error=access_denied&error_code=otp_expired` (or a query-string equivalent).
 * Supabase has already confirmed the account on the first request, so this is
 * not a failure to hide: capture the code before supabase-js clears the URL,
 * remove it, and return a sentence the sign-in screen can show. Only the
 * one-time-token codes are treated this way — an OAuth `access_denied` is a
 * different refusal and keeps its existing path.
 */
function takeExpiredLinkNotice(): string | null {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const read = (key: string) => hash.get(key) ?? url.searchParams.get(key);
  const errorCode = read("error_code");
  const description = read("error_description") ?? "";
  const expired =
    errorCode === "otp_expired" ||
    /email link is invalid or has expired|one-time token not found/i.test(description);
  if (!expired) return null;

  for (const key of ["error", "error_code", "error_description"]) {
    hash.delete(key);
    url.searchParams.delete(key);
  }
  url.hash = hash.toString();
  window.history.replaceState(window.history.state, "", url.toString());

  return "That email link has already been used or has expired. If your address is already confirmed — a used link means it is — sign in below. Otherwise send yourself a new link.";
}

const initialAuthLinkError = takeExpiredLinkNotice();

/** The `auth.uid()` PostHog currently knows, so identify runs once per sign-in, not per token refresh. */
let identifiedUserId: string | null = null;

type SignOutPhase = "covering" | "revealing" | "restoring";

/** The web sign-out veil: let it cover, then let the intro page arrive under it. */
const SIGN_OUT_HOLD_MS = 560;
const SIGN_OUT_REVEAL_MS = 800;
/** A restore that never answers must not leave the cover up forever. */
const SIGN_OUT_RESTORE_TIMEOUT_MS = 8000;
const SIGN_OUT_FAILED_TOAST = "We couldn't sign you out. You are still signed in.";
const RESTORE_FAILED_TOAST =
  "We couldn't sign you out. Your session could not be restored. Sign in again.";
const SIGN_OUT_ERROR_KEY = "rhs-signout-error";

type RestoreOutcome = "ok" | "failed" | "timeout";

function motionIsReduced(): boolean {
  if (typeof window === "undefined") return false;
  return (
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("reduce-motion")
  );
}

/**
 * Tie PostHog to the signed-in account by its opaque `auth.uid()` only — never
 * an email or a name, which are student PII. Covers a fresh login and a reload
 * with a stored session; a sign-out resets so the next person starts clean.
 */
function syncPostHogIdentity(next: Session | null): void {
  const user = next?.user;
  if (!user?.id) {
    if (identifiedUserId !== null) {
      resetPostHogIdentity();
      identifiedUserId = null;
    } else {
      // A previous student's identity can survive an expired session on a
      // shared phone; clear it before anyone else uses this browser.
      clearOtherPostHogIdentity(null);
    }
    return;
  }
  if (identifiedUserId === user.id) return;
  // Switching account, or a stored identity from a different session: drop it
  // before naming the new one, so two students are never merged into one person.
  if (identifiedUserId !== null) {
    resetPostHogIdentity();
  } else {
    clearOtherPostHogIdentity(user.id);
  }
  // No person properties: the account is linked only by the opaque id.
  posthog.identify(user.id);
  rememberPostHogIdentity(user.id);
  identifiedUserId = user.id;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [recovering, setRecovering] = useState(false);
  const [authLinkError, setAuthLinkError] = useState<string | null>(initialAuthLinkError);
  const [pendingNativeAuth, setPendingNativeAuth] = useState<NativeOAuthPending | null>(null);
  const [accountTypeSetupError, setAccountTypeSetupError] = useState<string | null>(null);
  const [accountType, setAccountType] = useState<AuthAudience | null>(null);
  const [accountTypeLoading, setAccountTypeLoading] = useState(true);
  const [oauthAccountType] = useState<AuthAudience | null>(() => {
    const value = new URL(window.location.href).searchParams.get("account_type");
    return value === "student" || value === "teacher" ? value : null;
  });
  const [signOutRequested, setSignOutRequested] = useState(false);
  const [signOutInProgress, setSignOutInProgress] = useState(false);
  const [signOutPhase, setSignOutPhase] = useState<SignOutPhase | null>(null);
  const [signOutOutroDone, setSignOutOutroDone] = useState(false);
  const signOutStartedAt = useRef(0);

  // A restore timeout reloads the page to abort the hung auth request. Pick up
  // the message that was left for the sign-in screen after that reload.
  useEffect(() => {
    const message = window.sessionStorage.getItem(SIGN_OUT_ERROR_KEY);
    if (!message) return;
    window.sessionStorage.removeItem(SIGN_OUT_ERROR_KEY);
    toast.error(message);
  }, [toast]);

  useEffect(() => {
    let active = true;

    // The stored session, if there is one — this is what makes a refresh keep
    // you signed in, and what makes the first paint after a reload correct
    // rather than a flash of the landing page.
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setStatus(data.session ? "signed-in" : "signed-out");
      // Only identify here; an anonymous page load clears a stale identity
      // but never resets a first-time visitor (there is no marker to clear).
      if (data.session) syncPostHogIdentity(data.session);
      else clearOtherPostHogIdentity(null);
    });

    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (!active) return;
      setSession(next);
      setStatus(next ? "signed-in" : "signed-out");
      syncPostHogIdentity(next);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      // A sign-out must drop the recovery screen too, or the next person on a
      // shared phone would land on a password form they cannot submit.
      if (event === "SIGNED_OUT") setRecovering(false);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // A deliberate web sign-out belongs on the intro page, not on whichever app
  // screen happened to be open. `replace` keeps a signed-in screen out of the
  // Back history. Session expiry is not covered: it has no safe destination to
  // invent and must not use this flag.
  useEffect(() => {
    if (!signOutRequested || status !== "signed-out") return;
    setSignOutRequested(false);
    if (!isNativeApp()) {
      navigate("/", { replace: true, viewTransition: false });
      // The intro page is mounted now. Until this point the signed-out tree
      // must stay on the neutral sign-out splash, never the sign-in screen.
      setSignOutInProgress(false);
    }
  }, [signOutRequested, status, navigate]);

  // The veil stays until the session is gone and the outro is over (ended,
  // failed, skipped, or never started inside its 2.5 s fallback). The old
  // minimum cover still applies so a quick failure never flashes the app.
  useEffect(() => {
    if (signOutPhase !== "covering" || status !== "signed-out" || !signOutOutroDone) {
      return undefined;
    }
    const elapsed = performance.now() - signOutStartedAt.current;
    const wait = Math.max(0, SIGN_OUT_HOLD_MS - elapsed);
    if (wait === 0) {
      setSignOutPhase("revealing");
      return undefined;
    }
    const id = window.setTimeout(() => setSignOutPhase("revealing"), wait);
    return () => window.clearTimeout(id);
  }, [signOutPhase, status, signOutOutroDone]);

  useEffect(() => {
    if (signOutPhase !== "revealing") return undefined;
    const id = window.setTimeout(() => setSignOutPhase(null), SIGN_OUT_REVEAL_MS);
    return () => window.clearTimeout(id);
  }, [signOutPhase]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let active = true;
    let stop: (() => void) | undefined;

    void listenForNativeAuth((outcome) => {
      if (!active) return;
      const pending = takeNativeOAuth();

      if (outcome.recovery) {
        setPendingNativeAuth(null);
        setRecovering(true);
        setAuthLinkError(null);
        return;
      }

      if (outcome.error) {
        setPendingNativeAuth(null);
        setAuthLinkError(readable(outcome.error));
        return;
      }

      setPendingNativeAuth(pending);
      setAuthLinkError(null);
    })
      .then((cleanup) => {
        if (active) stop = cleanup;
        else cleanup();
      })
      .catch((error: unknown) => {
        if (active) {
          setAuthLinkError(
            error instanceof Error ? error.message : "Could not handle the sign-in link."
          );
        }
      });

    return () => {
      active = false;
      stop?.();
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setAccountType(null);
      setAccountTypeSetupError(null);
      setAccountTypeLoading(false);
      return;
    }

    // A native callback owns this update: it has to apply the sign-up choice
    // before the app decides which onboarding screen to show.
    if (pendingNativeAuth) return;

    let active = true;
    setAccountTypeLoading(true);
    const request = oauthAccountType
      ? setSignupAccountType(oauthAccountType)
      : getSignupAccountType();

    void request.then(({ accountType: storedType, error }) => {
      if (!active) return;
      setAccountType(storedType);
      setAccountTypeSetupError(error);
      setAccountTypeLoading(false);
      if (!error && oauthAccountType) {
        const url = new URL(window.location.href);
        url.searchParams.delete("account_type");
        window.history.replaceState(window.history.state, "", url.toString());
      }
    });

    return () => {
      active = false;
    };
  }, [session?.user.id, oauthAccountType, pendingNativeAuth]);

  /**
   * Finish the native OAuth handoff after the session is live. The selected
   * audience is applied before navigation, so a teacher never flashes through
   * the student onboarding screen, and a pending `/checkin?token=…` route is
   * restored even when iOS killed the app while Safari was open.
   */
  useEffect(() => {
    if (!session || !pendingNativeAuth) return;

    let active = true;
    const pending = pendingNativeAuth;

    const finish = async () => {
      setAccountTypeLoading(true);
      const result = pending.accountType
        ? await setSignupAccountType(pending.accountType)
        : await getSignupAccountType();
      if (!active) return;

      setAccountType(result.accountType);
      setAccountTypeSetupError(result.error);
      setAccountTypeLoading(false);
      setPendingNativeAuth(null);
      navigate(pending.returnTo, { replace: true });
    };

    void finish();
    return () => {
      active = false;
    };
  }, [session?.user.id, pendingNativeAuth, navigate]);

  const clearRecovery = useCallback(() => {
    setRecovering(false);
    // The token is spent once we have the new password; drop it from the URL so
    // a refresh (or a shared link) cannot replay it.
    const url = new URL(window.location.href);
    for (const key of ["code", "error", "error_description", "type"]) url.searchParams.delete(key);
    url.hash = "";
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    return { error: error ? readable(error.message) : null };
  }, []);

  const signInWithGoogle = useCallback(
    async (
      redirectTo: string,
      nativeOptions?: { accountType?: AuthAudience; returnTo?: string }
    ) => {
      if (isNativeApp()) {
        rememberNativeOAuth({
          accountType: nativeOptions?.accountType,
          returnTo: nativeOptions?.returnTo ?? "/",
        });
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: nativeAuthRedirect(), skipBrowserRedirect: true },
        });
        if (error) {
          clearNativeOAuth();
          return { error: readable(error.message) };
        }
        if (!data.url) {
          clearNativeOAuth();
          return { error: "Google sign-in did not return a URL." };
        }
        const openError = await openNativeOAuth(data.url);
        if (openError) clearNativeOAuth();
        return { error: openError ? readable(openError) : null };
      }

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      return { error: error ? readable(error.message) : null };
    },
    []
  );

  const signUp = useCallback(
    async (email: string, password: string, audience: AuthAudience, displayName?: string) => {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        // Supabase Auth is the record of "who is this account"; `profiles` is
        // the record of "who is this person", and it is created on the join
        // screen. The account type is a self-declared signup choice.
        options: {
          data: {
            account_type: audience,
            ...(displayName?.trim() ? { full_name: displayName.trim() } : {}),
          },
          emailRedirectTo: isNativeApp() ? nativeAuthRedirect() : `${window.location.origin}/`,
        },
      });
      if (error) {
        return {
          error: readable(error.message),
          needsConfirmation: false,
          // "User already registered" is the disclosure Supabase makes for a
          // *confirmed* address; the form turns it into a sign-in offer.
          existingAccount: /already registered/i.test(error.message),
        };
      }

      // With email confirmation on (this project's setting) `signUp` returns no
      // session, so the person has to confirm before they can sign in. For an
      // address that already exists — and is still unconfirmed — it returns a
      // user with an empty `identities` list and sends nothing at all; that is
      // the anti-enumeration answer, and treating it as "check your email"
      // would leave somebody waiting for a mail that was never sent.
      const existingAccount =
        !data.session && Array.isArray(data.user?.identities) && data.user.identities.length === 0;

      return {
        error: null,
        needsConfirmation: !data.session && !existingAccount,
        existingAccount,
      };
    },
    []
  );

  const signOut = useCallback(async () => {
    const savedSession = session;
    const web = !isNativeApp();
    const animated = web && !motionIsReduced();
    if (web) {
      // Keep the signed-out tree on a neutral splash until a real sign-out
      // finishes or a failed one restores the session. This is what stops the
      // sign-in screen from mounting for even one frame.
      setSignOutInProgress(true);
      if (animated) {
        signOutStartedAt.current = performance.now();
        setSignOutOutroDone(false);
        setSignOutPhase("covering");
      }
    }

    // supabase-js removes the local session even when the server refuses a
    // global sign-out (500, 502, a dropped connection). Keep the tokens from
    // before the attempt so a failed request does not become a sign-out.
    const restoreSavedSession = async (): Promise<RestoreOutcome> => {
      if (!savedSession) return "failed";
      let timer: number | undefined;
      try {
        // The auth request cannot be cancelled directly. The timeout reloads
        // the page, which aborts the request and releases the auth client so
        // the sign-in form is usable again.
        const result = await Promise.race([
          supabase.auth.setSession({
            access_token: savedSession.access_token,
            refresh_token: savedSession.refresh_token,
          }),
          new Promise<"timeout">((resolve) => {
            timer = window.setTimeout(
              () => resolve("timeout"),
              SIGN_OUT_RESTORE_TIMEOUT_MS
            );
          }),
        ]);
        if (result === "timeout") return "timeout";
        return result.error ? "failed" : "ok";
      } catch {
        return "failed";
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
      }
    };

    // One recovery path for a returned error and an unexpected throw. The
    // opaque cover stays until the session is back, so the sign-in screen is
    // never visible while the restore is in flight.
    const recover = async () => {
      setSignOutRequested(false);
      setSignOutOutroDone(false);
      if (animated) setSignOutPhase("restoring");

      const outcome = await restoreSavedSession();
      if (outcome !== "ok") clearAppearanceCache();

      if (outcome === "timeout") {
        // Reloading aborts the hung request and releases the auth client's
        // lock; the message survives so the sign-in screen can explain it.
        window.sessionStorage.setItem(SIGN_OUT_ERROR_KEY, RESTORE_FAILED_TOAST);
        window.location.reload();
        return;
      }

      setSignOutInProgress(false);
      if (animated) setSignOutPhase("revealing");
      toast.error(outcome === "ok" ? SIGN_OUT_FAILED_TOAST : RESTORE_FAILED_TOAST);
    };

    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await recover();
        return;
      }

      // Only a real sign-out may ask the provider to open the intro. The old
      // flag was set before the request, so a failed request could race the
      // navigation and send the person to `/` after a 500.
      if (web) setSignOutRequested(true);
      // On a shared school device the next person must never see the previous
      // one's theme or background — not even for the frame before this screen
      // unmounts. The saved choices live on the server and come back on the
      // next sign-in; only this device's copy is forgotten.
      clearAppearanceCache();
    } catch {
      await recover();
    }
  }, [session, toast]);

  const handleSignOutOutroFinished = useCallback(() => {
    setSignOutOutroDone(true);
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: isNativeApp()
        ? nativeAuthRedirect()
        : `${window.location.origin}/reset-password`,
    });
    return { error: error ? readable(error.message) : null };
  }, []);

  const resendConfirmation = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
      options: {
        emailRedirectTo: isNativeApp() ? nativeAuthRedirect() : `${window.location.origin}/`,
      },
    });
    return { error: error ? readable(error.message) : null };
  }, []);

  const confirmEmail = useCallback(async (email: string, code: string) => {
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.replace(/\s+/g, ""),
      type: "signup",
    });
    if (!error) return { error: null, spent: false };
    return {
      error: readable(error.message),
      spent: /expired|invalid|not found/i.test(error.message) || /otp_expired/.test(error.message),
    };
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    return { error: error ? readable(error.message) : null };
  }, []);

  const updateEmail = useCallback(async (email: string) => {
    const { error } = await supabase.auth.updateUser(
      { email: email.trim() },
      { emailRedirectTo: isNativeApp() ? nativeAuthRedirect() : `${window.location.origin}/settings` }
    );
    return { error: error ? readable(error.message) : null };
  }, []);

  /**
   * `scope: "others"` revokes every refresh token except this device's — the
   * right answer after a shared laptop or a password change. Unlike a global
   * sign-out it leaves the person where they are.
   */
  const signOutOthers = useCallback(async () => {
    const { error } = await supabase.auth.signOut({ scope: "others" });
    return { error: error ? readable(error.message) : null };
  }, []);

  const deleteAccount = useCallback(async () => {
    const { data, error } = await supabase.functions.invoke<{ ok: boolean; error?: string }>(
      "delete-account"
    );
    if (error) {
      if (error.context instanceof Response) {
        const body = await error.context.clone().text();
        if (body) {
          try {
            const payload: unknown = JSON.parse(body);
            if (
              typeof payload === "object" &&
              payload !== null &&
              "error" in payload &&
              typeof payload.error === "string"
            ) {
              return { error: payload.error };
            }
          } catch (parseError) {
            if (!(parseError instanceof SyntaxError)) throw parseError;
          }
        }
      }
      return { error: readable(error.message) };
    }
    if (!data?.ok) return { error: data?.error ?? "Account deletion did not complete." };

    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    clearAppearanceCache();
    return {
      error: signOutError
        ? `Your account was deleted, but this device could not sign out: ${readable(signOutError.message)}`
        : null,
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      status,
      signOutInProgress,
      session,
      user: session?.user ?? null,
      userId: session?.user?.id ?? null,
      email: session?.user?.email ?? null,
      accountType,
      accountTypeLoading,
      accountTypeSetupError,
      emailVerified: Boolean(session?.user?.email_confirmed_at),
      authLinkError,
      displayName:
        (session?.user?.user_metadata?.full_name as string | undefined)?.trim() || null,
      recovering,
      clearRecovery,
      signIn,
      signInWithGoogle,
      signUp,
      signOut,
      sendPasswordReset,
      resendConfirmation,
      confirmEmail,
      updatePassword,
      updateEmail,
      signOutOthers,
      deleteAccount,
    }),
    [
      status,
      signOutInProgress,
      session,
      accountType,
      accountTypeLoading,
      recovering,
      accountTypeSetupError,
      clearRecovery,
      signIn,
      signInWithGoogle,
      signUp,
      signOut,
      sendPasswordReset,
      resendConfirmation,
      confirmEmail,
      updatePassword,
      updateEmail,
      signOutOthers,
      deleteAccount,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {signOutPhase ? (
        <div
          className="signout-breath"
          data-phase={signOutPhase}
          role="status"
          aria-label={signOutPhase === "restoring" ? "Restoring your session" : "Signing out"}
        >
          {signOutPhase === "restoring" ? (
            <div className="signout-recovery">
              <p>We couldn't sign you out. Restoring your session…</p>
            </div>
          ) : (
            <SignOutOutro phase={signOutPhase} onFinished={handleSignOutOutroFinished} />
          )}
        </div>
      ) : null}
    </AuthContext.Provider>
  );
}

/** The signed-in session. Only valid inside `<AuthProvider>`. */
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
