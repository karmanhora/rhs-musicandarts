import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { installMocks, memberships, PROFILE_ID } from "./support/mocks.mjs";
import { OVERFLOW_PROBE } from "./support/probes.mjs";

/**
 * Check-in grace window + "I was here" correction claims (migration
 * 20261226120000), driven through the screens a student and a director use.
 *
 * Everything is answered by the shared route mock plus overrides registered
 * after it (Playwright resolves routes last-registered-first). Times are
 * relative to the real clock so the 60-minute grace window, the live countdown
 * and the 48-hour correction window are actually open while the test runs.
 */

const PROGRAM_ID = "33333333-3333-4333-8333-333333333333";
const STUDENT_ID = "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const STUDENT_2_ID = "bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const pastEventId = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const graceEventId = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const openEventId = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";

const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

async function servePermissions(page: Page, codes: string[]): Promise<void> {
  await page.route(/\/rest\/v1\/rpc\/my_permissions$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, permissions: codes }),
    })
  );
}

async function serveJson(page: Page, pattern: RegExp, body: unknown): Promise<void> {
  await page.route(pattern, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": Array.isArray(body) ? `0-${body.length - 1}/${body.length}` : "0-0/1",
      },
      body: JSON.stringify(body),
    })
  );
}

async function serveStudentPersona(page: Page): Promise<void> {
  await serveJson(page, /\/rest\/v1\/rpc\/my_permissions$/, {
    ok: true,
    permissions: [
      "attendance.view_self",
      "events.view_program",
      "calendar.view_sources",
      "profile.view_self",
      "profile.edit_self",
    ],
  });
  await serveJson(page, /\/rest\/v1\/memberships\?/, memberships.map((m) => ({ ...m, roles: ["member"] })));
}

function baseEvent(overrides: Record<string, unknown>) {
  return {
    ensemble_id: PROGRAM_ID,
    event_type: "rehearsal",
    type: "rehearsal",
    all_day: false,
    location: "RHS Band Room",
    description: "",
    checkin_mode: "qr",
    attendance_requirement: "required",
    event_source: "manual",
    archived: false,
    late_minutes: 10,
    reminder_enabled: false,
    reminder_minutes_before: 60,
    created_by: PROFILE_ID,
    created_at: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
}

const TREND_EVENT_NAMES: Record<string, string> = {
  [pastEventId]: "Absent rehearsal",
  [graceEventId]: "Rehearsal in its grace window",
  [openEventId]: "Open rehearsal",
};

/** Two past events (one claimable, one with a pending claim) and an open event. */
function trendRows() {
  return [
    {
      id: graceEventId,
      name: TREND_EVENT_NAMES[graceEventId],
      event_type: "rehearsal",
      date: at(-2 * 3_600_000),
      end_date: at(-1 * 3_600_000),
      all_day: false,
      attendance_requirement: "required",
      status: "present",
      attended: true,
      checked_in_at: at(-105 * 60_000),
      checkin_closes_at: at(-60 * 60_000),
      correction_window_closes_at: at(47 * 3_600_000),
    },
    {
      id: pastEventId,
      name: TREND_EVENT_NAMES[pastEventId],
      event_type: "rehearsal",
      date: at(-3 * 3_600_000),
      end_date: at(-2 * 3_600_000),
      all_day: false,
      attendance_requirement: "required",
      status: "absent",
      attended: false,
      checked_in_at: null,
      checkin_closes_at: at(-2 * 3_600_000),
      correction_window_closes_at: at(46 * 3_600_000),
    },
    {
      id: openEventId,
      name: TREND_EVENT_NAMES[openEventId],
      event_type: "rehearsal",
      date: at(-25 * 60_000),
      end_date: at(90 * 60_000),
      all_day: false,
      attendance_requirement: "required",
      status: "absent",
      attended: false,
      checked_in_at: null,
      checkin_closes_at: at(35 * 60_000),
      correction_window_closes_at: at(50 * 3_600_000),
    },
  ];
}

const pendingClaim = {
  id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
  program_id: PROGRAM_ID,
  event_id: pastEventId,
  event_name: TREND_EVENT_NAMES[pastEventId],
  event_date: at(-3 * 3_600_000),
  event_end_date: at(-2 * 3_600_000),
  student_id: STUDENT_ID,
  reason: "I was at rehearsal but my phone was in my bag.",
  claimed_arrival: "late",
  status: "pending",
  decision_note: "",
  reviewed_by: null,
  reviewed_at: null,
  reviewed_by_name: null,
  created_at: at(-30 * 60_000),
  updated_at: at(-30 * 60_000),
};

/* ------------------------------------------------------------------ student */

test("student sees a grace countdown, an I was here button, and sends a claim", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installMocks(page, true);
  await serveStudentPersona(page);
  await serveJson(page, /\/rest\/v1\/rpc\/my_attendance_pct$/, { ok: true, percentage: 50 });
  await serveJson(page, /\/rest\/v1\/rpc\/my_attendance_trend$/, trendRows());
  await serveJson(page, /\/rest\/v1\/rpc\/get_checkin_settings$/, {
    ok: true,
    grace_minutes: 60,
    late_minutes: 10,
    correction_window_hours: 48,
  });
  await serveJson(page, /\/rest\/v1\/rpc\/list_my_correction_requests$/, []);
  await serveJson(page, /\/rest\/v1\/events(\?.*)?$/, []);

  const submitted: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/rpc\/create_correction_request$/, async (route) => {
    submitted.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, message: "Request sent to the director." }),
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });

  const attendance = page.getByRole("region", { name: "Your attendance" });
  await expect(attendance.getByRole("button", { name: "I was here" })).toBeVisible({
    timeout: 45_000,
  });
  // The open event shows the live grace countdown instead of a dead check-in.
  await expect(attendance.getByText(/Check-in closes in \d+ min/)).toBeVisible();
  // The present event has no claim button.
  await expect(
    attendance.locator("li", { hasText: TREND_EVENT_NAMES[graceEventId] }).getByRole("button", {
      name: "I was here",
    })
  ).toHaveCount(0);
  // While check-in is open the row reads "Check-in open", not "Absent".
  const openRow = attendance.locator("li", { hasText: TREND_EVENT_NAMES[openEventId] });
  await expect(openRow.getByText("Check-in open", { exact: true })).toBeVisible();
  await expect(openRow.getByText("Absent", { exact: true })).toHaveCount(0);

  await attendance.getByRole("button", { name: "I was here" }).click();
  const sheet = page.getByRole("dialog", { name: "I was here" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Send to director" })).toBeDisabled();
  // The sheet footer keeps both actions inside a 390px viewport.
  for (const label of ["Cancel", "Send to director"]) {
    const box = await sheet.getByRole("button", { name: label }).boundingBox();
    expect(box, label).not.toBeNull();
    expect(box!.x, label).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, label).toBeLessThanOrEqual(391);
  }
  let sheetOverflow = (await page.evaluate(OVERFLOW_PROBE)) as {
    overflowBy: number;
    offenders: unknown[];
  };
  expect(sheetOverflow.overflowBy, JSON.stringify(sheetOverflow.offenders)).toBeLessThanOrEqual(1);

  await sheet.getByRole("tab", { name: "Late" }).click();
  await sheet.getByRole("textbox").fill("I was at rehearsal but my phone was in my bag.");
  await sheet.getByRole("button", { name: "Send to director" }).click();

  await expect.poll(() => submitted.length).toBe(1);
  expect(submitted[0].p_event_id).toBe(pastEventId);
  expect(submitted[0].p_claimed_arrival).toBe("late");
  expect(submitted[0].p_reason).toBe("I was at rehearsal but my phone was in my bag.");

  let overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
    overflowBy: number;
    offenders: unknown[];
  };
  expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);
});

test("student sees pending review for an existing claim and no button", async ({ page }) => {
  await installMocks(page, true);
  await serveStudentPersona(page);
  await serveJson(page, /\/rest\/v1\/rpc\/my_attendance_pct$/, { ok: true, percentage: 50 });
  await serveJson(page, /\/rest\/v1\/rpc\/my_attendance_trend$/, trendRows());
  await serveJson(page, /\/rest\/v1\/rpc\/get_checkin_settings$/, { ok: true, grace_minutes: 60 });
  await serveJson(page, /\/rest\/v1\/rpc\/list_my_correction_requests$/, [pendingClaim]);
  await serveJson(page, /\/rest\/v1\/events(\?.*)?$/, []);

  await page.goto("/", { waitUntil: "domcontentloaded" });

  const attendance = page.getByRole("region", { name: "Your attendance" });
  await expect(attendance.getByText("Pending director review")).toBeVisible({
    timeout: 45_000,
  });
  await expect(
    attendance.locator("li", { hasText: TREND_EVENT_NAMES[pastEventId] }).getByRole("button", {
      name: "I was here",
    })
  ).toHaveCount(0);
});

test("student sees denied + one resubmit, then locked, then window closed", async ({ page }) => {
  await installMocks(page, true);
  await serveStudentPersona(page);
  await serveJson(page, /\/rest\/v1\/events(\?.*)?$/, []);
  await serveJson(page, /\/rest\/v1\/rpc\/my_attendance_pct$/, { ok: true, percentage: 67 });
  await serveJson(page, /\/rest\/v1\/rpc\/get_checkin_settings$/, { ok: true, grace_minutes: 60 });

  let rows = trendRows();
  let myClaims: Record<string, unknown>[] = [];
  const track = (route: import("@playwright/test").Route) => {
    const url = route.request().url();
    const data = url.includes("my_attendance_trend") ? rows : myClaims;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": data.length ? `0-${data.length - 1}/${data.length}` : "*/0",
      },
      body: JSON.stringify(data),
    });
  };
  await page.route(/\/rest\/v1\/rpc\/(my_attendance_trend|list_my_correction_requests)$/, track);

  const denied = (id: string, createdAt: string, note: string) => ({
    ...pendingClaim,
    id,
    status: "denied",
    decision_note: note,
    reviewed_by: PROFILE_ID,
    reviewed_at: createdAt,
    reviewed_by_name: "Alexandria K. Montgomery-Worthington",
    created_at: createdAt,
    updated_at: createdAt,
  });
  const firstDenial = denied("dddddddd-dddd-4ddd-8ddd-ddddddddddd8", at(-40 * 60_000), "No record of you at warm-ups.");
  const secondDenial = denied("dddddddd-dddd-4ddd-8ddd-ddddddddddd9", at(-20 * 60_000), "Still no record at call time.");

  // First denial: one resubmit is offered inside the 48-hour window.
  myClaims = [firstDenial];
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const attendance = page.getByRole("region", { name: "Your attendance" });
  const claimRow = attendance.locator("li", { hasText: TREND_EVENT_NAMES[pastEventId] });
  await expect(claimRow.getByText("Denied", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(claimRow.getByText(/No record of you at warm-ups/)).toBeVisible();
  await claimRow.getByRole("button", { name: "Ask again" }).click();
  const again = page.getByRole("dialog", { name: "Ask again" });
  await expect(again).toBeVisible();
  await expect(again.getByText(/one more request with a new note/)).toBeVisible();
  await page.keyboard.press("Escape");

  // Second denial: locked, even though the window is still open.
  myClaims = [secondDenial, firstDenial];
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    claimRow.getByText("Second request used — no more requests for this event.")
  ).toBeVisible({ timeout: 45_000 });
  await expect(claimRow.getByRole("button", { name: "Ask again" })).toHaveCount(0);

  // Window closed: no button, no resubmit, just the closed note.
  rows = trendRows().map((row) =>
    row.id === pastEventId ? { ...row, correction_window_closes_at: at(-60_000) } : row
  );
  myClaims = [];
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(claimRow.getByRole("button", { name: "I was here" })).toHaveCount(0);
  await expect(claimRow.getByText("Correction window closed")).toBeVisible({ timeout: 45_000 });
});

/* ----------------------------------------------------------------- director */

const rosterRows = [
  ["Marcus Ellery", "44444444-4444-4444-8444-444444444444", "Brass"],
  ["Priya Raghunathan-Villanueva", "55555555-5555-4555-8555-555555555555", "Woodwinds"],
  ["Devon Okafor", "77777777-7777-4777-8777-777777777777", "Percussion"],
].map(([name, sectionId, sectionName], i) => ({
  user_id: `bbbbbbb${i + 1}-bbbb-4bbb-8bbb-bbbbbbbbbbb${i + 1}`,
  section_id: sectionId,
  roles: ["member"],
  active: true,
  joined_at: "2026-09-01T00:00:00.000Z",
  profile: {
    id: `bbbbbbb${i + 1}-bbbb-4bbb-8bbb-bbbbbbbbbbb${i + 1}`,
    full_name: name,
    display_name: name,
    avatar_url: null,
    avatar_path: null,
    bio: null,
    deactivated: false,
    created_at: "2026-09-01T00:00:00.000Z",
  },
  section: { id: sectionId, name: sectionName },
}));

const queueClaim = {
  ...pendingClaim,
  student_id: STUDENT_ID,
  student_name: "Marcus Ellery",
  section_id: "44444444-4444-4444-8444-444444444444",
  section: "Brass",
  claimed_arrival: "on_time",
  current_attendance: "absent",
  event_ended_at: at(-2 * 3_600_000),
};

async function prepareDirector(page: Page, claimRows: unknown[]) {
  await installMocks(page, true);
  await serveJson(page, /\/rest\/v1\/rpc\/my_permissions$/, {
    ok: true,
    permissions: [
      "attendance.view_program",
      "attendance.view_section",
      "attendance.mark_present",
      "attendance.mark_section",
      "attendance.manage_events",
      "attendance.manage_checkin_sessions",
      "program.manage_settings",
      "absence.review",
      "absence.request_self",
      "correction.review",
      "events.view_program",
      "calendar.view_sources",
      "roster.view_program",
      "profile.edit_self",
      "profile.view_self",
    ],
  });
  await serveJson(page, /\/rest\/v1\/rpc\/get_checkin_settings$/, {
    ok: true,
    grace_minutes: 60,
    late_minutes: 10,
    correction_window_hours: 48,
  });
  await serveJson(page, /\/rest\/v1\/rpc\/list_correction_requests$/, claimRows);
  await serveJson(page, /\/rest\/v1\/rpc\/list_absence_requests$/, []);
  await serveJson(page, /\/rest\/v1\/rpc\/list_my_absence_requests$/, []);
  await serveJson(page, /\/rest\/v1\/rpc\/list_my_correction_requests$/, []);
}

test("director reviews a check-in claim from the claims tab", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const decisions: Record<string, unknown>[] = [];
  let pending = [queueClaim];

  await prepareDirector(page, pending);
  // Registered last, so these beat the shared fixtures above.
  await page.route(/\/rest\/v1\/rpc\/list_correction_requests$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": pending.length ? "0-0/1" : "*/0",
      },
      body: JSON.stringify(pending),
    })
  );
  await page.route(/\/rest\/v1\/rpc\/decide_correction_request$/, (route) => {
    decisions.push(route.request().postDataJSON() as Record<string, unknown>);
    pending = [];
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, message: "Approved — marked present.", request_id: queueClaim.id }),
    });
  });

  await page.goto("/absences?tab=claims", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("tab", { name: "Check-in claims" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  const queue = page.getByRole("region", { name: "Review queue" });
  const row = queue.locator("div.px-4.py-3", { hasText: "Marcus Ellery" });
  await expect(row).toBeVisible({ timeout: 45_000 });
  await expect(row.getByText("Brass", { exact: true })).toBeVisible();
  await expect(row.getByText(TREND_EVENT_NAMES[pastEventId])).toBeVisible();
  await expect(row.getByText("I was at rehearsal but my phone was in my bag.")).toBeVisible();
  await expect(row.getByText("Claimed on time")).toBeVisible();
  await expect(row.getByText(/\d+ h ago/)).toBeVisible();

  await row.getByRole("button", { name: "Approve" }).click();
  const sheet = page.getByRole("dialog", { name: /Marcus Ellery's check-in claim/ });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/Marks Marcus Ellery Present/)).toBeVisible();
  await sheet.getByRole("button", { name: "Save decision" }).click();

  await expect.poll(() => decisions.length).toBe(1);
  expect(decisions[0]).toMatchObject({
    p_request_id: queueClaim.id,
    p_decision: "approved",
  });

  let overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
    overflowBy: number;
    offenders: unknown[];
  };
  expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);

  // Phone: the claims tab and its filters stay inside the viewport too.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(queue.getByRole("heading", { name: "Review queue" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Check-in claims" })).toBeVisible();
  overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
    overflowBy: number;
    offenders: unknown[];
  };
  expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);
});

test("director bulk-marks selected students and adjusts the grace window", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const event = baseEvent({
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
    name: "Today's rehearsal",
    date: today.toISOString(),
    end_date: new Date(today.getTime() + 2 * 3_600_000).toISOString(),
  });

  await prepareDirector(page, []);
  // Clean, explicit fixtures for the roll, registered after the shared mock.
  await serveJson(page, /\/rest\/v1\/events(\?.*)?$/, [event]);
  await page.route(/\/rest\/v1\/memberships(\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const select = url.searchParams.get("select") ?? "";
    if (!select.includes("profile:profiles")) return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "content-range": "0-2/3" },
      body: JSON.stringify(rosterRows),
    });
  });
  await serveJson(page, /\/rest\/v1\/rpc\/get_checkin_settings$/, {
    ok: true,
    grace_minutes: 60,
    late_minutes: 10,
    correction_window_hours: 48,
  });
  await serveJson(page, /\/rest\/v1\/attendance_records(\?.*)?$/, []);
  await serveJson(page, /\/rest\/v1\/attendance_staff_notes(\?.*)?$/, []);

  const bulkCalls: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/rpc\/mark_attendance_bulk$/, (route) => {
    bulkCalls.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, updated: 2, failed: 0, message: "Attendance updated." }),
    });
  });

  const graceCalls: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/rpc\/set_checkin_grace_minutes$/, (route) => {
    graceCalls.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true, grace_minutes: 45 }),
    });
  });

  await page.goto("/attendance", { waitUntil: "domcontentloaded" });

  await expect(page.getByText("Check-in window: 60 min")).toBeVisible({
    timeout: 45_000,
  });

  // --- multi-select bulk action ---
  await page.getByRole("checkbox", { name: "Select Marcus Ellery" }).check();
  await page.getByRole("checkbox", { name: "Select Priya Raghunathan-Villanueva" }).check();
  await expect(page.getByText("2 selected")).toBeVisible();
  const bulkBar = page.getByRole("group", { name: "Bulk actions" });

  // Phone: the wider first column must not push the Mark column off-screen.
  await page.setViewportSize({ width: 390, height: 844 });
  let phoneOverflow = (await page.evaluate(OVERFLOW_PROBE)) as {
    overflowBy: number;
    offenders: unknown[];
  };
  expect(phoneOverflow.overflowBy, JSON.stringify(phoneOverflow.offenders)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1366, height: 900 });

  await bulkBar.getByRole("button", { name: "Present", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: /Mark 2 students present/ });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Mark present" }).click();

  await expect.poll(() => bulkCalls.length).toBe(1);
  expect(bulkCalls[0].p_status).toBe("present");
  expect((bulkCalls[0].p_student_ids as string[]).length).toBe(2);

  // --- grace window setting ---
  await page.getByRole("button", { name: "Adjust" }).click();
  const graceSheet = page.getByRole("dialog", { name: "Check-in grace window" });
  await expect(graceSheet).toBeVisible();
  await graceSheet.getByLabel("Check-in grace window in minutes").fill("45");
  await graceSheet.getByRole("button", { name: "Save window" }).click();

  await expect.poll(() => graceCalls.length).toBe(1);
  expect(graceCalls[0]).toMatchObject({ p_ensemble: PROGRAM_ID, p_minutes: 45 });
  await expect(page.getByText("Check-in window: 45 min")).toBeVisible();

  // The stage shortcut now feeds the same multi-select bulk flow: it selects
  // everyone unmarked, and cancelling leaves them selected for Late/Excused.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Mark 3 present" }).click();
  const confirmAll = page.getByRole("dialog", { name: /Mark 3 students present/ });
  await expect(confirmAll).toBeVisible();
  await confirmAll.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("3 selected")).toBeVisible();
  await expect(bulkBar.getByRole("button", { name: "Late", exact: true })).toBeVisible();
});
