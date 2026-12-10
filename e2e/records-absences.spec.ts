import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { installMocks, memberships, PROFILE_ID } from "./support/mocks.mjs";
import { OVERFLOW_PROBE } from "./support/probes.mjs";

/**
 * The two staff screens added by the 2026-10 expansion: the change history and
 * the export on `/records`, and the absence workflow on `/absences`.
 *
 * Everything is served from `support/mocks.mjs`, so no request leaves the
 * machine. Three things are checked that a type check cannot see: that the
 * screens render the entries the server would send, that the CSV a person
 * actually downloads is escaped and formula-safe, and that the page never
 * scrolls sideways on a phone.
 */

const PROGRAM_ID = "33333333-3333-4333-8333-333333333333";
const HISTORY_EVENT = "88888888-8888-4888-8888-888888888888";

const days = (n: number) =>
  new Date(Date.now() + n * 86_400_000).toISOString();

/**
 * The events the screens read. The shared fixture predates `name` and
 * `attendance_requirement`, so each spec that needs the current `EventRow`
 * shape serves its own — the same approach `qa-guard.spec.ts` takes.
 */
const EVENTS = [
  {
    id: HISTORY_EVENT,
    ensemble_id: PROGRAM_ID,
    name: "Marching rehearsal — homecoming set",
    type: "rehearsal",
    event_type: "rehearsal",
    date: days(-2),
    end_date: days(-2),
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
  },
  {
    id: "99999999-9999-4999-8999-999999999999",
    ensemble_id: PROGRAM_ID,
    name: "Friday night football vs. Bellevue",
    type: "performance",
    event_type: "performance",
    date: days(4),
    end_date: days(4),
    all_day: false,
    location: "Mustang Stadium",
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
  },
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ensemble_id: PROGRAM_ID,
    name: "Optional section social",
    type: "other",
    event_type: "other",
    date: days(6),
    end_date: days(6),
    all_day: false,
    location: "Quad",
    description: "",
    checkin_mode: "toggle",
    attendance_requirement: "optional",
    event_source: "manual",
    archived: false,
    late_minutes: 10,
    reminder_enabled: false,
    reminder_minutes_before: 60,
    created_by: PROFILE_ID,
    created_at: "2026-09-01T00:00:00.000Z",
  },
];

async function serveEvents(page: Page): Promise<void> {
  await page.route(/\/rest\/v1\/events(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "content-range": "0-2/3" },
      body: JSON.stringify(EVENTS),
    })
  );
}

/**
 * A roster of four people. The shared `memberships` fixture holds only the
 * caller's own rows, which is right for the program switcher but leaves the
 * student pickers with nobody to pick. Only the roster-shaped select is
 * replaced; the membership select with the embedded program falls through, so
 * the shell still resolves the current program.
 */
const STUDENTS = [
  { id: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Marcus Ellery", section: "44444444-4444-4444-8444-444444444444", sectionName: "Brass" },
  { id: "bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Priya Raghunathan-Villanueva", section: "55555555-5555-4555-8555-555555555555", sectionName: "Woodwinds" },
  { id: "bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Devon Okafor", section: "77777777-7777-4777-8777-777777777777", sectionName: "Percussion and colorguard" },
];

async function serveRoster(page: Page): Promise<void> {
  const rows = STUDENTS.map((s) => ({
    user_id: s.id,
    section_id: s.section,
    roles: ["member"],
    active: true,
    joined_at: "2026-09-01T00:00:00.000Z",
    profile: {
      id: s.id,
      full_name: s.name,
      display_name: s.name,
      avatar_url: null,
      avatar_path: null,
      bio: null,
      deactivated: false,
      created_at: "2026-09-01T00:00:00.000Z",
    },
    section: { id: s.section, name: s.sectionName },
  }));

  await page.route(/\/rest\/v1\/memberships(\?.*)?$/, async (route) => {
    const url = new URL(route.request().url());
    const select = url.searchParams.get("select") ?? "";
    if (!select.includes("profile:profiles")) return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "content-range": `0-${rows.length - 1}/${rows.length}` },
      body: JSON.stringify(rows),
    });
  });
}

/** Replace `my_permissions` for one spec (registered last, so it wins). */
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

async function open(page: Page, path: string): Promise<void> {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // The lazy route chunk and the first `my_permissions()` answer both land after
  // the shell does, and a cold Vite dev server makes that slower than the 10s
  // default. Every screen here opens with a level-1 heading.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
}

/* ------------------------------------------------------------ change history */

test("a director reads the attendance change history", async ({ page }) => {
  await open(page, "/records");

  await expect(page.getByRole("heading", { name: "Records" })).toBeVisible();
  const history = page.getByRole("region", { name: "Attendance change history" });

  // The trigger's own vocabulary: a stored mark, its replacement, and who did it.
  await expect(
    history.locator("span.font-semibold").getByText("Marcus Ellery", { exact: true })
  ).toBeVisible();
  await expect(history.locator("span").getByText("Absent (recorded)")).toBeVisible();
  await expect(history.locator("span").getByText("Excused")).toBeVisible();
  await expect(history.getByText(/Staff correction/)).toBeVisible();
  await expect(history.getByText(/Doctor's note handed in after rehearsal/)).toBeVisible();

  // A cleared mark is "No record", not a stored "Absent" the schema never keeps.
  await expect(
    history
      .locator("span.font-semibold")
      .getByText("Priya Raghunathan-Villanueva", { exact: true })
  ).toBeVisible();
  await expect(
    history.locator("span.inline-flex").getByText("No record").first()
  ).toBeVisible();
  await expect(history.getByText(/Bulk action/)).toBeVisible();
});

test("history filter controls stay inside their card at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await open(page, "/records");

  const card = page
    .locator('section[aria-label="Attendance change history"] .cue-card')
    .first();
  const outside = await card.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll("input, select")).flatMap((control) => {
      const rect = control.getBoundingClientRect();
      if (rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1) return [];
      return [
        {
          control: control.getAttribute("aria-label") ?? control.tagName,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          cardLeft: Math.round(bounds.left),
          cardRight: Math.round(bounds.right),
        },
      ];
    });
  });

  expect(outside, JSON.stringify(outside)).toEqual([]);
});

test("history filters are sent to the server, not applied in the browser", async ({
  page,
}) => {
  await open(page, "/records");

  const calls: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/rpc\/list_attendance_history$/, async (route) => {
    calls.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fallback();
  });

  await page.getByRole("combobox", { name: "Filter history by student" }).selectOption({
    label: "Marcus Ellery",
  });
  await page.getByRole("button", { name: "Show history" }).click();

  await expect.poll(() => calls.length).toBeGreaterThan(0);
  expect(calls.at(-1)?.p_ensemble).toBe(PROGRAM_ID);
  expect(typeof calls.at(-1)?.p_student).toBe("string");
  expect(calls.at(-1)?.p_limit).toBe(200);
});

/* ------------------------------------------------------------------- exports */

test("the report renders, and the downloaded CSV is escaped and formula-safe", async ({
  page,
}) => {
  await open(page, "/records");
  await page.getByRole("tab", { name: "Export report" }).click();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Build report" }).click();
  const report = page.getByRole("region", { name: "Attendance export" });
  await expect(report.getByRole("cell", { name: /Vance, Ada "Addie"/ })).toBeVisible();
  await expect(report.getByRole("cell", { name: "Not recorded" })).toBeVisible();

  await page.getByRole("button", { name: "Download CSV" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).toBeTruthy();
  const csv = await readFile(path as string, "utf8");

  expect(download.suggestedFilename()).toMatch(/^attendance-.*\.csv$/);
  // RFC 4180: the comma and the quote inside a name force quoting and doubling.
  expect(csv).toContain('"Vance, Ada ""Addie"""');
  // Spreadsheet formula injection is neutralised with a leading apostrophe.
  expect(csv).toContain("'=HYPERLINK");
  expect(csv).toContain("Not recorded");
  // The audience fields the report must never carry.
  expect(csv.toLowerCase()).not.toContain("@example.");
  expect(csv.toLowerCase()).not.toContain("reason");
});

test("a section leader without the export capability gets no export tab", async ({
  page,
}) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);
  await servePermissions(page, ["attendance.view_section"]);
  await page.goto("/records", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("tab", { name: "Change history" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Export report" })).toHaveCount(0);
});

test("a student cannot open the records screen at all", async ({ page }) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);
  await servePermissions(page, ["attendance.view_self"]);
  await page.goto("/records", { waitUntil: "domcontentloaded" });

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Records" })).toHaveCount(0);
});

/* -------------------------------------------------------------- absences */

test("a reviewer sees the queue and is told what approving does", async ({ page }) => {
  await open(page, "/absences");

  await expect(page.getByRole("heading", { name: "Absences" })).toBeVisible();
  const queue = page.getByRole("region", { name: "Review queue" });
  await expect(queue.getByText("Devon Okafor")).toBeVisible();
  await expect(queue.getByText("Orthodontist appointment.")).toBeVisible();
  await expect(queue.locator("span").getByText("Pending")).toBeVisible();

  await queue.getByRole("button", { name: "Approve" }).click();
  const decision = page.getByRole("dialog", { name: /Devon Okafor's request/ });
  await expect(decision).toBeVisible();
  await expect(decision.getByLabel("Response (optional)")).toBeVisible();
  // Approval does write the roll (migration 20261024225639), so the sheet must
  // say so — the contradiction this test used to pin is the bug.
  await expect(
    decision.getByText(/Approving marks this student excused for that event/)
  ).toBeVisible();
});

test("a student sees only their own requests, and cannot review", async ({ page }) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);
  await servePermissions(page, ["absence.request_self"]);
  await page.goto("/absences", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("region", { name: "Ask to miss an event" })).toBeVisible({
    timeout: 45_000,
  });
  await expect(page.getByText(/decided by/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Review queue" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Deny" })).toHaveCount(0);
});

test("a member without either capability cannot open the screen at all", async ({
  page,
}) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);
  await servePermissions(page, ["attendance.view_self"]);
  await page.goto("/absences", { waitUntil: "domcontentloaded" });

  // The route gate sends them home rather than rendering an empty form.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Absences" })).toHaveCount(0);
});

/* ---------------------------------------------------------- notifications */

test("the bell opens the notification sheet and marks everything read", async ({ page }) => {
  await open(page, "/");

  await page.getByRole("button", { name: /Notifications — 1 unread/ }).click();
  await expect(page.getByText("Homecoming rehearsal moved")).toBeVisible();

  await expect(page.locator('[aria-label="Unread"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Mark all as read" }).click();
  // The row is no longer unread: the dot is gone even though the badge count
  // only refreshes on the shell's next poll.
  await expect(page.locator('[aria-label="Unread"]')).toHaveCount(0);
});

/* -------------------------------------------------------------- responsive */

for (const width of [360, 390, 1440]) {
  test(`records and absences do not scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });

    await open(page, "/records");
    let overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
      overflowBy: number;
      offenders: unknown[];
    };
    expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);

    await page.getByRole("tab", { name: "Export report" }).click();
    await page.getByRole("button", { name: "Build report" }).click();
    await expect(
      page.getByRole("region", { name: "Attendance export" }).getByRole("cell", {
        name: /Vance, Ada "Addie"/,
      })
    ).toBeVisible();
    overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
      overflowBy: number;
      offenders: unknown[];
    };
    expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);

    await page.goto("/absences", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Absences" })).toBeVisible({
      timeout: 45_000,
    });
    overflow = (await page.evaluate(OVERFLOW_PROBE)) as {
      overflowBy: number;
      offenders: unknown[];
    };
    expect(overflow.overflowBy, JSON.stringify(overflow.offenders)).toBeLessThanOrEqual(1);
  });
}

/* -------------------------------------------------------- the live roll order */

/**
 * The roll is worked top-down, so the students who have not been marked sit at
 * the top and the ones who are already recorded sit below them, in the roster's
 * own section-then-name order inside each group. Nothing is removed by marking,
 * and a manual mark moves that student without a page reload.
 */
test("the roll puts students with no mark first, and re-sorts after a mark", async ({ page }) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);

  const marks: Record<string, unknown>[] = [
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      event_id: HISTORY_EVENT,
      student_id: STUDENTS[0].id,
      attended: true,
      checked_in_at: null,
      status: "late",
      excuse_reason: "",
      is_late: true,
      marked_by: PROFILE_ID,
    },
  ];
  await page.route(/\/rest\/v1\/attendance_records(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": `0-${Math.max(marks.length - 1, 0)}/${marks.length}`,
      },
      body: JSON.stringify(marks),
    })
  );
  // A manual mark writes through the RPC the screen actually calls, so the
  // re-read that follows it sees the new row.
  await page.route(/\/rest\/v1\/rpc\/override_attendance_with_reason$/, async (route) => {
    const body = route.request().postDataJSON() as { p_student_id: string; p_status: string };
    marks.push({
      id: `cccccccc-cccc-4ccc-8ccc-00000000000${marks.length}`,
      event_id: HISTORY_EVENT,
      student_id: body.p_student_id,
      attended: body.p_status === "present" || body.p_status === "late",
      checked_in_at: null,
      status: body.p_status,
      excuse_reason: "",
      is_late: body.p_status === "late",
      marked_by: PROFILE_ID,
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto("/attendance", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });

  const rows = page.locator("table tbody tr");
  await expect(rows).toHaveCount(3);
  // Marcus is already marked late, so the two without a mark come first and he
  // is last. Inside each group the roll keeps its own order — section name
  // alphabetically (Brass, Percussion and colorguard, Woodwinds), then the
  // student's name — which is what makes this stable rather than reshuffling on
  // every poll.
  await expect(rows.nth(0)).toContainText("Devon Okafor");
  await expect(rows.nth(1)).toContainText("Priya Raghunathan-Villanueva");
  await expect(rows.nth(2)).toContainText("Marcus Ellery");

  // Marking the top student present moves them below the ones still missing.
  await rows.nth(0).getByRole("button", { name: "Present", exact: true }).click();
  await expect(rows.nth(0)).toContainText("Priya Raghunathan-Villanueva");
  await expect(rows.nth(1)).toContainText("Marcus Ellery");
  await expect(rows.nth(2)).toContainText("Devon Okafor");
  // Nobody is dropped by being marked.
  await expect(rows).toHaveCount(3);
});

/**
 * "Not required" is one student at one event. The roll names it, leaves that
 * student out of the "of N" denominator the meter uses, and offers one tap to
 * take it back — the Absent clear, which is how this schema removes a mark.
 */
test("a student can be marked not required for one event, then required again", async ({ page }) => {
  await installMocks(page, true);
  await serveEvents(page);
  await serveRoster(page);

  const marks: Record<string, unknown>[] = [
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      event_id: HISTORY_EVENT,
      student_id: STUDENTS[1].id,
      attended: false,
      checked_in_at: null,
      status: "not_required",
      excuse_reason: "",
      is_late: false,
      marked_by: PROFILE_ID,
    },
  ];
  await page.route(/\/rest\/v1\/attendance_records(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": `0-${Math.max(marks.length - 1, 0)}/${marks.length}`,
      },
      body: JSON.stringify(marks),
    })
  );
  // "Required" is the Absent choice: the server deletes the row.
  await page.route(/\/rest\/v1\/rpc\/override_attendance_with_reason$/, async (route) => {
    const body = route.request().postDataJSON() as { p_student_id: string; p_status: string };
    if (body.p_status === "absent") {
      const at = marks.findIndex((m) => m.student_id === body.p_student_id);
      if (at >= 0) marks.splice(at, 1);
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto("/attendance", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });

  const row = page
    .locator("table tbody tr")
    .filter({ hasText: "Priya Raghunathan-Villanueva" });
  await expect(row).toContainText("Not required");
  // The meter's denominator is the two students who were expected, and the
  // stage says why.
  const marked = page.locator("p.type-figure").first();
  await expect(marked).toContainText("of 2");
  await expect(
    page.getByText("1 not required — left out of this event's percentage")
  ).toBeVisible();

  await row
    .getByRole("button", { name: "Mark Priya Raghunathan-Villanueva required again" })
    .click();
  await expect(row).not.toContainText("Not required");
  await expect(row.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  await expect(marked).toContainText("of 3");
});

/**
 * A secretary is program-wide, not section-scoped: the roll offers every
 * student regardless of section, and "Absent" takes a mark back by deleting
 * the record. Both halves are checked here because a section-scoping mistake
 * would only show up on the unmark path after a mark had already succeeded.
 */
test("a secretary can mark any student and take the mark back", async ({ page }) => {
  const originalRoles = memberships[0].roles;
  memberships[0].roles = ["student", "secretary"];
  try {
    await installMocks(page, true);
    await serveEvents(page);
    await serveRoster(page);
    await servePermissions(page, [
      "profile.view_self",
      "profile.edit_self",
      "events.view_program",
      "roster.view_program",
      "attendance.view_self",
      "attendance.view_program",
      "attendance.mark_present",
      "attendance.edit_records",
      "attendance.view_staff_notes",
      "attendance.manage_checkin_sessions",
      "attendance.manage_events",
      "calendar.view_sources",
      "absence.request_self",
    ]);

    const marks: Record<string, unknown>[] = [];
    await page.route(/\/rest\/v1\/attendance_records(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "access-control-allow-origin": "*",
          "content-range": `0-${Math.max(marks.length - 1, 0)}/${marks.length}`,
        },
        body: JSON.stringify(marks),
      })
    );
    await page.route(/\/rest\/v1\/rpc\/override_attendance_with_reason$/, async (route) => {
      const body = route.request().postDataJSON() as {
        p_student_id: string;
        p_status: string;
      };
      const at = marks.findIndex((m) => m.student_id === body.p_student_id);
      if (body.p_status === "absent") {
        if (at >= 0) marks.splice(at, 1);
      } else {
        const row = {
          id: `cccccccc-cccc-4ccc-8ccc-00000000000${marks.length}`,
          event_id: HISTORY_EVENT,
          student_id: body.p_student_id,
          attended: body.p_status === "present" || body.p_status === "late",
          checked_in_at: null,
          status: body.p_status,
          excuse_reason: "",
          is_late: body.p_status === "late",
          marked_by: PROFILE_ID,
        };
        if (at >= 0) marks[at] = row;
        else marks.push(row);
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.goto("/attendance", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });

    const rows = page.locator("table tbody tr");
    await expect(rows).toHaveCount(3);
    // Devon is in Percussion; the fixture secretary's own section is Woodwinds.
    const devon = rows.filter({ hasText: "Devon Okafor" });
    await devon.getByRole("button", { name: "Present", exact: true }).click();
    await expect(
      devon.getByRole("button", { name: /Change Devon Okafor's mark — currently Present/ })
    ).toBeVisible();

    // Unmark: choosing Absent deletes the record and the quick action returns.
    await devon
      .getByRole("button", { name: /Change Devon Okafor's mark — currently Present/ })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Absent" }).click();
    await dialog.getByRole("button", { name: "Save mark" }).click();
    await expect(dialog).toBeHidden();
    await expect(devon.getByRole("button", { name: "Present", exact: true })).toBeVisible();
    await expect(devon.getByRole("button", { name: /currently/ })).toHaveCount(0);
  } finally {
    memberships[0].roles = originalRoles;
  }
});

/**
 * The same pair for a section leader, whose authority is one section rather
 * than the whole program. The roll must list only their section, and both the
 * one-tap mark and the Absent clear must land for somebody in it.
 */
test("a section leader can mark and unmark anyone in their own section", async ({ page }) => {
  const originalRoles = memberships[0].roles;
  memberships[0].roles = ["student", "section_leader"];
  try {
    await installMocks(page, true);
    await serveEvents(page);
    await serveRoster(page);
    await servePermissions(page, [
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
    ]);

    const marks: Record<string, unknown>[] = [];
    await page.route(/\/rest\/v1\/attendance_records(\?.*)?$/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "access-control-allow-origin": "*",
          "content-range": `0-${Math.max(marks.length - 1, 0)}/${marks.length}`,
        },
        body: JSON.stringify(marks),
      })
    );
    await page.route(/\/rest\/v1\/rpc\/override_attendance_with_reason$/, async (route) => {
      const body = route.request().postDataJSON() as {
        p_student_id: string;
        p_status: string;
      };
      const at = marks.findIndex((m) => m.student_id === body.p_student_id);
      if (body.p_status === "absent") {
        if (at >= 0) marks.splice(at, 1);
      } else {
        const row = {
          id: `cccccccc-cccc-4ccc-8ccc-00000000000${marks.length}`,
          event_id: HISTORY_EVENT,
          student_id: body.p_student_id,
          attended: body.p_status === "present" || body.p_status === "late",
          checked_in_at: null,
          status: body.p_status,
          excuse_reason: "",
          is_late: body.p_status === "late",
          marked_by: PROFILE_ID,
        };
        if (at >= 0) marks[at] = row;
        else marks.push(row);
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.goto("/attendance", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText(/You can mark the Woodwinds section only/)).toBeVisible();

    // The fixture leader is in Woodwinds, so Priya is the only visible student.
    const rows = page.locator("table tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Priya Raghunathan-Villanueva");
    await expect(page.locator("table tbody")).not.toContainText("Devon Okafor");
    await expect(page.locator("table tbody")).not.toContainText("Marcus Ellery");

    const priya = rows.filter({ hasText: "Priya Raghunathan-Villanueva" });
    await priya.getByRole("button", { name: "Present", exact: true }).click();
    await expect(
      priya.getByRole("button", {
        name: /Change Priya Raghunathan-Villanueva's mark — currently Present/,
      })
    ).toBeVisible();

    // Unmark is a direct action beside the saved status, not the editor's
    // Absent option plus Save.
    await priya
      .getByRole("button", { name: "Unmark Priya Raghunathan-Villanueva" })
      .click();
    await expect(priya.getByRole("button", { name: "Present", exact: true })).toBeVisible();
    await expect(priya.getByRole("button", { name: /currently/ })).toHaveCount(0);
  } finally {
    memberships[0].roles = originalRoles;
  }
});

/**
 * A section leader with no section has no students they may act on. Both staff
 * screens must say so before they show an empty roll or roster, rather than
 * leaving the leader to infer it from an empty list.
 */
test("a section leader without a section is warned on the roll and roster", async ({ page }) => {
  const band = memberships[0];
  const originalRoles = band.roles;
  const originalSectionId = band.section_id;
  const originalSection = band.section;
  band.roles = ["student", "section_leader"];
  band.section_id = null;
  band.section = null;
  try {
    await installMocks(page, true);
    await serveEvents(page);
    await serveRoster(page);
    await servePermissions(page, [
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
    ]);

    await page.goto("/attendance", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByText("No section assigned.", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/You can't mark anyone until a director adds you to your section/)
    ).toBeVisible();

    await page.goto("/roster", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Roster" })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByText("No section assigned.", { exact: true })).toBeVisible();
    await expect(
      page.getByText(/You can't see or mark anyone until a director adds you to your section/)
    ).toBeVisible();
  } finally {
    band.roles = originalRoles;
    band.section_id = originalSectionId;
    band.section = originalSection;
  }
});
