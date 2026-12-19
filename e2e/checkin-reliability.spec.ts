import { expect, test } from "@playwright/test";
import type { Page, Route } from "@playwright/test";
import {
  installMocks,
  PROFILE_ID,
  PROGRAM_ID,
  SUPABASE_HOST,
} from "./support/mocks.mjs";

/**
 * Check-in reliability.
 *
 * The fixtures in `support/mocks.mjs` deliberately do not carry a live session,
 * so each test here serves the one thing it is about. Nothing reaches a real
 * project: every request is intercepted.
 */

const EVENT_ID = "88888888-8888-4888-8888-888888888888";
const TOKEN = "qa-checkin-token";
const SECTION_WW = "55555555-5555-4555-8555-555555555555";
const SECTION_BRASS = "44444444-4444-4444-8444-444444444444";

const CHECKED_IN = {
  ok: true,
  message: "Checked in",
  event_id: EVENT_ID,
  event_name: "Marching rehearsal — homecoming set",
  checked_in_at: "2026-12-09T15:31:00.000Z",
  is_late: false,
  minutes_late: 0,
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "content-range",
      "content-range": Array.isArray(body)
        ? `0-${Math.max(body.length - 1, 0)}/${body.length}`
        : "0-0/1",
    },
    body: JSON.stringify(body),
  });
}

/** An event that is taking check-ins right now, in the suite's own clock. */
function liveEvent() {
  const start = new Date(Date.now() - 30 * 60 * 1000);
  const end = new Date(Date.now() + 90 * 60 * 1000);
  return {
    id: EVENT_ID,
    ensemble_id: PROGRAM_ID,
    name: "Marching rehearsal — homecoming set",
    type: "rehearsal",
    event_type: "rehearsal",
    date: start.toISOString(),
    end_date: end.toISOString(),
    all_day: false,
    location: "RHS Band Room",
    description: "",
    google_calendar_uid: null,
    google_calendar_updated_at: null,
    google_calendar_synced_at: null,
    checkin_mode: "qr",
    attendance_requirement: "required",
    event_source: "manual",
    archived: false,
    late_minutes: 10,
    reminder_enabled: false,
    reminder_minutes_before: 60,
    created_by: null,
    created_at: "2026-09-01T00:00:00.000Z",
  };
}

async function serveEvents(page: Page) {
  await page.route(/\/rest\/v1\/events(\?.*)?$/, (route) => json(route, [liveEvent()]));
}

/** A plain member, so `/checkin` renders the student form rather than the projector. */
async function serveMember(page: Page) {
  await page.route(`${SUPABASE_HOST}/rest/v1/memberships*`, (route) =>
    json(route, [
      {
        id: "66666666-6666-4666-8666-666666666666",
        user_id: PROFILE_ID,
        ensemble_id: PROGRAM_ID,
        section_id: null,
        roles: ["member"],
        active: true,
        joined_at: "2026-09-01T00:00:00.000Z",
        email_upcoming_events: true,
        ensemble: {
          id: PROGRAM_ID,
          slug: "band",
          name: "RHS Mustang Band",
          short_name: "Band",
          theme_color: "#17402b",
          logo_url: null,
          active: true,
          created_at: "2026-08-01T00:00:00.000Z",
        },
        section: null,
      },
    ])
  );
}

/**
 * A roster the projector can count. The shared memberships fixture carries no
 * embedded `profile`, and `fetchRoster()` (rightly) drops a row without one, so
 * a test about counts has to serve real people.
 */
async function serveRoster(page: Page) {
  const ensemble = {
    id: PROGRAM_ID,
    slug: "band",
    name: "RHS Mustang Band",
    short_name: "Band",
    theme_color: "#17402b",
    logo_url: null,
    active: true,
    created_at: "2026-08-01T00:00:00.000Z",
  };
  const people = ["Wendy Woodwind", "Marcus Ellery", "Priya Raghunathan", "Devon Okafor", "Hana Lindqvist"];
  await page.route(`${SUPABASE_HOST}/rest/v1/memberships*`, (route) =>
    json(route, [
      {
        id: "66666666-6666-4666-8666-666666666666",
        user_id: PROFILE_ID,
        ensemble_id: PROGRAM_ID,
        section_id: SECTION_WW,
        roles: ["member", "director"],
        active: true,
        joined_at: "2026-09-01T00:00:00.000Z",
        email_upcoming_events: true,
        ensemble,
        section: { id: SECTION_WW, name: "Woodwinds", sort_order: 2 },
      },
      ...people.map((name, index) => ({
        id: `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${index}`,
        user_id: `bbbbbbb${index}-bbbb-4bbb-8bbb-bbbbbbbbbbb1`,
        ensemble_id: PROGRAM_ID,
        section_id: index % 2 === 0 ? SECTION_WW : SECTION_BRASS,
        roles: ["member"],
        active: true,
        joined_at: "2026-09-01T00:00:00.000Z",
        email_upcoming_events: true,
        ensemble,
        section:
          index % 2 === 0
            ? { id: SECTION_WW, name: "Woodwinds", sort_order: 2 }
            : { id: SECTION_BRASS, name: "Brass", sort_order: 1 },
        profile: {
          id: `bbbbbbb${index}-bbbb-4bbb-8bbb-bbbbbbbbbbb1`,
          full_name: name,
          display_name: name,
          avatar_url: null,
          avatar_path: null,
          bio: null,
          deactivated: false,
          created_at: "2026-09-01T00:00:00.000Z",
        },
      })),
    ])
  );
}

const attendanceRow = (studentId: string, status = "present") => ({
  id: `cccccccc-cccc-4ccc-8ccc-${studentId.slice(-4)}cccccccc`,
  event_id: EVENT_ID,
  student_id: studentId,
  attended: status === "present" || status === "late",
  checked_in_at: "2026-12-09T15:31:00.000Z",
  status,
  excuse_reason: "",
  is_late: false,
  marked_by: null,
});

test.describe("check-in scanner", () => {
  test.setTimeout(300_000);

  test("a refused camera says so and leaves the typed code working", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: () =>
            Promise.reject(new DOMException("Permission denied", "NotAllowedError")),
          enumerateDevices: () => Promise.resolve([]),
        },
      });
    });

    await installMocks(page, true);
    await serveMember(page);

    await page.goto("/checkin");
    await page.getByRole("tab", { name: "Scan QR" }).click({ timeout: 240_000 });

    // The actionable message, then the scanner's own calm state.
    await expect(page.getByText(/Camera access is blocked/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Camera unavailable. Enter the code instead.")).toBeVisible();

    // The fallback is untouched: the code pane is one tap away and usable.
    await page.getByRole("tab", { name: "Enter code" }).click();
    await expect(page.getByLabel("Check-in code")).toBeVisible();
    await expect(page.getByRole("button", { name: "Check in", exact: true })).toBeDisabled();
  });

  test("a camera that recovers clears its own error", async ({ page }) => {
    // The first request is refused, every later one gets a real video track
    // drawn on a canvas, so "Try camera again" can actually succeed.
    await page.addInitScript(() => {
      let calls = 0;
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => {
            calls += 1;
            if (calls === 1) throw new DOMException("Permission denied", "NotAllowedError");
            const canvas = document.createElement("canvas");
            canvas.width = 320;
            canvas.height = 320;
            const context = canvas.getContext("2d");
            const paint = () => {
              if (!context) return;
              context.fillStyle = "#ffffff";
              context.fillRect(0, 0, 320, 320);
              requestAnimationFrame(paint);
            };
            paint();
            return canvas.captureStream(10);
          },
          enumerateDevices: () => Promise.resolve([]),
        },
      });
    });

    await installMocks(page, true);
    await serveMember(page);

    await page.goto("/checkin");
    await page.getByRole("tab", { name: "Scan QR" }).click({ timeout: 240_000 });
    await expect(page.getByText(/Camera access is blocked/)).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "Try camera again" }).click();

    // The camera is live, so the refusal it replaced must not stay on screen.
    await expect(page.getByText(/Camera access is blocked/)).toHaveCount(0, { timeout: 60_000 });
    await expect(page.locator('[data-camera-state="ready"]')).toBeVisible();
  });

  test("two taps while a check-in is in flight send exactly one request", async ({ page }) => {
    await installMocks(page, true);
    await serveMember(page);

    let calls = 0;
    let release!: () => void;
    const answered = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`${SUPABASE_HOST}/rest/v1/rpc/record_attendance_by_code`, async (route) => {
      calls += 1;
      await answered;
      await json(route, CHECKED_IN);
    });
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, (route) => json(route, []));

    await page.goto("/checkin");
    await page.getByRole("tab", { name: "Enter code" }).click({ timeout: 240_000 });
    const input = page.getByLabel("Check-in code");
    await input.fill("ABCD2345");

    const submit = page.getByRole("button", { name: "Check in", exact: true });
    await submit.click();

    // The first submission is in flight: the button is in its loading state and
    // the RPC has been sent once.
    await expect(page.getByRole("button", { name: "Loading Check in" })).toBeDisabled();
    await expect.poll(() => calls, { timeout: 20_000 }).toBe(1);

    // A second submission from the same form while the first is unanswered.
    // `requestSubmit()` is used because the loading button is disabled, so a
    // click or Enter cannot reach the handler — only a direct submit proves the
    // in-flight guard. It is called on the input because the button's
    // accessible name changes to "Loading Check in" while busy.
    await input.evaluate((el) => (el as HTMLInputElement).form?.requestSubmit());

    release();

    await expect(page.getByText("You're checked in!")).toBeVisible({ timeout: 60_000 });
    expect(calls).toBe(1);
  });

  test("a dropped connection is retryable and never reported as a check-in", async ({ page }) => {
    await installMocks(page, true);
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, (route) => json(route, []));

    let calls = 0;
    await page.route(`${SUPABASE_HOST}/rest/v1/rpc/record_attendance`, async (route) => {
      calls += 1;
      if (calls === 1) {
        await route.abort("failed");
        return;
      }
      await json(route, CHECKED_IN);
    });

    await page.goto(`/checkin?token=${TOKEN}`);

    await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 240_000 });
    await expect(page.getByText("You're checked in!")).toHaveCount(0);
    await expect(page.locator(".cue-success-mark")).toHaveCount(0);

    await page.getByRole("button", { name: "Try again" }).click();

    await expect(page.getByText("You're checked in!")).toBeVisible({ timeout: 60_000 });
    expect(calls).toBe(2);
  });
});

test.describe("live check-in projector", () => {
  test.setTimeout(300_000);

  /**
   * The poll is single-flight: while one read is unanswered, the timer must not
   * start another. A code replaced by another staff member is adopted on the
   * next read instead of being shown dead until it expires.
   */
  test("one read at a time, and a replaced code is adopted", async ({ page }) => {
    await installMocks(page, true);
    await serveEvents(page);
    await serveRoster(page);

    // Another staff member replaces the code when this flips.
    let session = { token: "qa-token-first", entry_code: "FIRST234" };
    await page.route(`${SUPABASE_HOST}/rest/v1/checkin_sessions*`, (route) =>
      json(route, [
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          event_id: EVENT_ID,
          created_by: PROFILE_ID,
          token: session.token,
          entry_code: session.entry_code,
          expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        },
      ])
    );

    /*
     * Every read is made to take longer than the five-second interval. That is
     * the condition the old code failed: a second tick used to start a second
     * request, and whichever answered last replaced the figures on screen. The
     * invariant is "never two at once", measured after the screen has settled —
     * not a count of ticks, which depends on timing.
     */
    let armed = false;
    let active = 0;
    let maxActive = 0;
    let calls = 0;
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, async (route) => {
      const rows = ["0", "1", "2", "3"].map((n) =>
        attendanceRow(`bbbbbbb${n}-bbbb-4bbb-8bbb-bbbbbbbbbbb1`)
      );
      if (!armed) return json(route, rows);
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 6000));
      active -= 1;
      await json(route, rows);
    });

    await page.goto("/checkin");
    await expect(page.getByText("FIRST234", { exact: true })).toBeVisible({ timeout: 240_000 });
    await expect(page.getByRole("progressbar", { name: "4 of 5 checked in" })).toBeVisible();

    // Let the shell finish choosing the staff screen before measuring: that
    // first swap mounts the projector and starts its first read.
    await page.waitForTimeout(6000);
    armed = true;
    calls = 0;
    maxActive = 0;

    // Two intervals pass; each read takes six seconds, so a poller without the
    // guard would overlap them and record maxActive = 2.
    await page.waitForTimeout(13_000);
    expect(calls, "the projector did not poll at all").toBeGreaterThanOrEqual(2);
    expect(maxActive, "two attendance reads overlapped").toBe(1);

    // Another staff member starts a code. The next read must pick it up.
    session = { token: "qa-token-second", entry_code: "SECOND23" };
    await expect(page.getByText("SECOND23", { exact: true })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("progressbar", { name: "4 of 5 checked in" })).toBeVisible();
  });

  test("an expired code is replaced everywhere, never left scannable", async ({ page }) => {
    await installMocks(page, true);
    await serveEvents(page);
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, (route) => json(route, []));

    // Start with no session, then serve the one the Start RPC minted: the
    // screen clears a code the server no longer has, so the fixture must hold
    // the started code for it to stay on screen.
    let started: { ok: boolean; token: string; entry_code: string; expires_at: string } | null = null;
    await page.route(`${SUPABASE_HOST}/rest/v1/checkin_sessions*`, (route) =>
      json(
        route,
        started
          ? [
              {
                id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                event_id: EVENT_ID,
                created_by: PROFILE_ID,
                token: started.token,
                entry_code: started.entry_code,
                expires_at: started.expires_at,
              },
            ]
          : []
      )
    );

    await page.route(`${SUPABASE_HOST}/rest/v1/rpc/start_checkin_session`, (route) => {
      started = {
        ok: true,
        token: "qa-session-token",
        entry_code: "SHORTLIV",
        // Long enough to open the display even on a loaded machine, short
        // enough to expire while the test watches it.
        expires_at: new Date(Date.now() + 10_000).toISOString(),
      };
      return json(route, started);
    });

    await page.goto("/checkin");
    await page.getByRole("button", { name: "Start check-in" }).click({ timeout: 240_000 });
    await expect(page.locator('[data-qr="live"]')).toBeVisible();

    const open = page.getByRole("button", { name: "Full-screen display" });
    await open.click();
    const display = page.getByRole("dialog", { name: "Check-in code, full screen" });
    await expect(display).toBeVisible();
    await expect(display.locator('[data-qr="live"]')).toBeVisible();

    // The session is five minutes in production; this one expires in ten
    // seconds, and both views must stop showing a code the server would refuse.
    await expect(display.locator('[data-qr="expired"]')).toBeVisible({ timeout: 90_000 });
    await expect(display.locator('[data-qr="live"]')).toHaveCount(0);

    await page.keyboard.press("Escape");
    await expect(display).toBeHidden();
    await expect(page.locator('[data-qr="expired"]')).toBeVisible();
    await expect(page.locator('[data-qr="live"]')).toHaveCount(0);
    await expect(page.getByText("Code expired — get a fresh one.")).toBeVisible();
  });

  test("a code the server no longer has is taken off the wall", async ({ page }) => {
    await installMocks(page, true);
    await serveEvents(page);
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, (route) => json(route, []));

    // The server holds a session, then stops holding one (it was replaced and
    // the new screen could not be read, or the event's mode changed).
    let live = true;
    await page.route(`${SUPABASE_HOST}/rest/v1/checkin_sessions*`, (route) =>
      json(
        route,
        live
          ? [
              {
                id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                event_id: EVENT_ID,
                created_by: PROFILE_ID,
                token: "qa-token-removed",
                entry_code: "REMOVED2",
                expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
              },
            ]
          : []
      )
    );

    await page.goto("/checkin");
    await expect(page.getByText("REMOVED2", { exact: true })).toBeVisible({ timeout: 240_000 });
    await expect(page.locator('[data-qr="live"]')).toBeVisible();

    // The next read answers null: the dead QR must go, not stay until expiry.
    live = false;
    await expect(page.getByText("Ready when you are")).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('[data-qr="live"]')).toHaveCount(0);
    await expect(page.getByText("REMOVED2", { exact: true })).toHaveCount(0);
  });
});

test.describe("section leader roll", () => {
  test.setTimeout(300_000);

  /**
   * The roll draws the same boundary the database enforces: a section leader
   * sees and marks their own section, even if the roster read were to hand them
   * everybody. The server still refuses the other section; this stops the
   * screen from inviting a mark that cannot be saved.
   */
  test("shows only the section a leader leads", async ({ page }) => {
    await installMocks(page, true);
    await page.route(`${SUPABASE_HOST}/rest/v1/memberships*`, (route) =>
      json(route, [
        {
          id: "66666666-6666-4666-8666-666666666666",
          user_id: PROFILE_ID,
          ensemble_id: PROGRAM_ID,
          section_id: SECTION_WW,
          roles: ["student", "section_leader"],
          active: true,
          joined_at: "2026-09-01T00:00:00.000Z",
          email_upcoming_events: true,
          ensemble: {
            id: PROGRAM_ID,
            slug: "band",
            name: "RHS Mustang Band",
            short_name: "Band",
            theme_color: "#17402b",
            logo_url: null,
            active: true,
            created_at: "2026-08-01T00:00:00.000Z",
          },
          section: { id: SECTION_WW, name: "Woodwinds", sort_order: 2 },
        },
        {
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
          user_id: "bbbbbbb0-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
          ensemble_id: PROGRAM_ID,
          section_id: SECTION_WW,
          roles: ["member"],
          active: true,
          joined_at: "2026-09-01T00:00:00.000Z",
          email_upcoming_events: true,
          ensemble: {
            id: PROGRAM_ID,
            slug: "band",
            name: "RHS Mustang Band",
            short_name: "Band",
            theme_color: "#17402b",
            logo_url: null,
            active: true,
            created_at: "2026-08-01T00:00:00.000Z",
          },
          section: { id: SECTION_WW, name: "Woodwinds", sort_order: 2 },
          profile: {
            id: "bbbbbbb0-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
            full_name: "Wendy Woodwind",
            display_name: "Wendy Woodwind",
            avatar_url: null,
            avatar_path: null,
            bio: null,
            deactivated: false,
            created_at: "2026-09-01T00:00:00.000Z",
          },
        },
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          user_id: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
          ensemble_id: PROGRAM_ID,
          section_id: SECTION_BRASS,
          roles: ["member"],
          active: true,
          joined_at: "2026-09-01T00:00:00.000Z",
          email_upcoming_events: true,
          ensemble: {
            id: PROGRAM_ID,
            slug: "band",
            name: "RHS Mustang Band",
            short_name: "Band",
            theme_color: "#17402b",
            logo_url: null,
            active: true,
            created_at: "2026-08-01T00:00:00.000Z",
          },
          section: { id: SECTION_BRASS, name: "Brass", sort_order: 1 },
          profile: {
            id: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
            full_name: "Bella Brass",
            display_name: "Bella Brass",
            avatar_url: null,
            avatar_path: null,
            bio: null,
            deactivated: false,
            created_at: "2026-09-01T00:00:00.000Z",
          },
        },
      ])
    );
    // The caller's row needs a profile of its own to be listed; the shared
    // fixture does not attach one to an overridden membership.
    await page.route(`${SUPABASE_HOST}/rest/v1/rpc/my_permissions`, (route) =>
      json(route, {
        ok: true,
        permissions: [
          "profile.view_self",
          "profile.edit_self",
          "events.view_program",
          "roster.view_program",
          "attendance.view_self",
          "attendance.view_section",
          "attendance.mark_section",
          "attendance.edit_records",
          "attendance.view_staff_notes",
          "attendance.manage_checkin_sessions",
          "absence.request_self",
        ],
      })
    );
    await page.route(`${SUPABASE_HOST}/rest/v1/attendance_records*`, (route) => json(route, []));

    await page.goto("/attendance");

    await expect(
      page.getByText("You can mark the Woodwinds section only. Every other section is read-only for you.")
    ).toBeVisible({ timeout: 240_000 });
    await expect(page.getByText("Wendy Woodwind")).toBeVisible();
    await expect(page.getByText("Bella Brass")).toHaveCount(0);
  });
});
