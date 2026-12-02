import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { installMocks, memberships } from "./support/mocks.mjs";

/**
 * A secretary may place people in the program's existing sections, but not
 * remove them or add/rename sections. This covers the visible half of that
 * split: the roster's section list appears for a secretary and the tap calls
 * `set_member_section` with the chosen section.
 */

const STUDENTS = [
  { id: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Marcus Ellery", section: "44444444-4444-4444-8444-444444444444", sectionName: "Brass" },
  { id: "bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Priya Raghunathan-Villanueva", section: "55555555-5555-4555-8555-555555555555", sectionName: "Woodwinds" },
  { id: "bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbb1", name: "Devon Okafor", section: "77777777-7777-4777-8777-777777777777", sectionName: "Percussion and colorguard" },
];

const SECTION_WOODWINDS = "55555555-5555-4555-8555-555555555555";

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
      headers: {
        "access-control-allow-origin": "*",
        "content-range": `0-${rows.length - 1}/${rows.length}`,
      },
      body: JSON.stringify(rows),
    });
  });
}

async function serveSecretaryPermissions(page: Page): Promise<void> {
  await page.route(/\/rest\/v1\/rpc\/my_permissions$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        ok: true,
        permissions: [
          "profile.view_self",
          "profile.edit_self",
          "events.view_program",
          "roster.view_program",
          "roster.assign_sections",
          "attendance.view_self",
          "attendance.view_program",
          "attendance.mark_present",
          "attendance.edit_records",
          "attendance.view_staff_notes",
          "attendance.manage_checkin_sessions",
          "attendance.manage_events",
          "calendar.view_sources",
          "absence.request_self",
        ],
      }),
    })
  );
}

test("a secretary can move a member into a section", async ({ page }) => {
  const originalRoles = memberships[0].roles;
  memberships[0].roles = ["student", "secretary"];
  try {
    await installMocks(page, true);
    await serveRoster(page);
    await serveSecretaryPermissions(page);

    let assigned: { member: string; section: string | null } | null = null;
    await page.route(/\/rest\/v1\/rpc\/set_member_section$/, async (route) => {
      const body = route.request().postDataJSON() as {
        p_member_id: string;
        p_section_id: string | null;
      };
      assigned = { member: body.p_member_id, section: body.p_section_id };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ ok: true, message: "Section updated." }),
      });
    });

    await page.goto("/roster", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Roster" })).toBeVisible({
      timeout: 45_000,
    });

    // No director-only removal action, but the section list is available.
    await page.getByRole("button", { name: /Marcus Ellery/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Remove from the program")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Woodwinds" }).click();

    await expect.poll(() => assigned).toEqual({
      member: STUDENTS[0].id,
      section: SECTION_WOODWINDS,
    });
    await expect(page.getByText("Section updated.")).toBeVisible();
    await expect(dialog).toBeHidden();
  } finally {
    memberships[0].roles = originalRoles;
  }
});
