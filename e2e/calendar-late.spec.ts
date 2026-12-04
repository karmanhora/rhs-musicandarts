import { expect, test } from "@playwright/test";
import type { Route } from "@playwright/test";
import { installMocks, PROFILE_ID, PROGRAM_ID, SUPABASE_HOST } from "./support/mocks.mjs";

function json(route: Route, body: unknown) {
  return route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "content-range",
      "content-range": Array.isArray(body) ? `0-${Math.max(body.length - 1, 0)}/${body.length}` : "0-0/1",
    },
    body: JSON.stringify(body),
  });
}

test.describe("event late setting", () => {
  test.setTimeout(240_000);

  test("a 6:45 event defaults late to 7:00 PM and saves the chosen time", async ({ page }) => {
    await installMocks(page, true);

    const start = new Date();
    start.setHours(18, 45, 0, 0);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const event = {
      id: "88888888-8888-4888-8888-888888888888",
      ensemble_id: PROGRAM_ID,
      name: "Homecoming call",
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
      late_minutes: 15,
      reminder_enabled: false,
      reminder_minutes_before: 60,
      created_by: PROFILE_ID,
      created_at: "2026-09-01T00:00:00.000Z",
    };

    let patch: Record<string, unknown> | null = null;
    await page.route(/\/rest\/v1\/events(\?.*)?$/, async (route) => {
      const method = route.request().method();
      if (method === "PATCH") {
        patch = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({ status: 204 });
        return;
      }
      if (method === "GET") {
        await json(route, [event]);
        return;
      }
      await route.fulfill({ status: 204 });
    });

    await page.goto("/calendar");

    await page.getByRole("button", { name: /Homecoming call/ }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();

    const late = page.getByLabel("Counts as late after");
    await expect(late).toHaveValue("19:00");
    await late.fill("19:30");

    await page.getByRole("button", { name: "Save changes" }).click();

    await expect.poll(() => patch?.late_minutes).toBe(45);
  });

  test("an end time before the start is refused without saving", async ({ page }) => {
    await installMocks(page, true);

    let posted = 0;
    await page.route(/\/rest\/v1\/events(\?.*)?$/, async (route) => {
      if (route.request().method() === "POST") {
        posted += 1;
        await route.fulfill({ status: 201, contentType: "application/json", body: "[]" });
        return;
      }
      await json(route, []);
    });

    await page.goto("/calendar");

    await page.getByRole("button", { name: "Add event", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Add event" });
    await sheet.getByLabel("Name").fill("Impossible call");
    await sheet.getByLabel("Date").fill("2026-12-10");
    await sheet.getByLabel("Starts").fill("19:00");
    await sheet.getByLabel("Ends").fill("18:00");
    await sheet.getByRole("button", { name: "Add event", exact: true }).click();

    await expect(sheet.getByText("The end time has to be after the start.")).toBeVisible();
    expect(posted).toBe(0);
  });
});
