import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { installMocks, passwordSession, profile, SUPABASE_HOST } from "./support/mocks.mjs";
import {
  ANIMATION_PROBE,
  CONTAINMENT_PROBE,
  OVERFLOW_PROBE,
  SWITCH_PROBE,
  TARGET_PROBE,
} from "./support/probes.mjs";

/**
 * The checks that must never regress.
 *
 * Each one guards a defect the audit found and fixed; docs/QA_REPORT.md names
 * the issue id each test covers. Run with `npx playwright test`.
 */

const WIDTHS = [320, 360, 390, 768, 1440];
type Overflow = {
  documentScrollWidth: number;
  viewport: number;
  overflowBy: number;
  offenders: { selector: string; right: number; width: number }[];
};

async function measureOverflow(page: Page): Promise<Overflow> {
  return (await page.evaluate(OVERFLOW_PROBE)) as Overflow;
}

/**
 * One event dated today, because the calendar agenda opens on today and the
 * shared fixtures are dated relative to the mocks' fixed "now". The extra
 * columns beyond the ones the check-in screen reads are what the event-detail
 * sheet renders.
 */
/**
 * Today's rehearsal, **in progress right now**: the projector only offers a live
 * code while the event's saved end time is still ahead of it, so an event pinned
 * to a fixed 15:30–17:30 window stops being "in progress" for every run after
 * 17:30 and the review silently measures the ended state instead. The window is
 * therefore built around the clock at the moment the test runs.
 */
async function serveTodaysEvent(page: Page): Promise<void> {
  const now = Date.now();
  // Started a while ago so check-in is open, but never before local midnight:
  // just after 00:00 an "hour ago" start is dated yesterday, and the calendar
  // groups by local day, so the event would not appear under today (which the
  // calendar opens on).
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const start = new Date(Math.max(now - 30 * 60 * 1000, midnight.getTime() + 1000));
  const end = new Date(now + 3 * 60 * 60 * 1000);
  await page.route(/\/rest\/v1\/events(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*", "content-range": "0-0/1" },
      body: JSON.stringify([
        {
          id: "88888888-8888-4888-8888-888888888888",
          ensemble_id: "33333333-3333-4333-8333-333333333333",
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
        },
      ]),
    })
  );
}

/**
 * Answer `start_checkin_session` and keep the minted session in the
 * `checkin_sessions` reads, the way the real table does. Without the saved
 * row, the next live poll finds no session and correctly takes the new code
 * down again.
 */
async function serveCheckinSession(page: Page, code: string): Promise<{ starts: () => number }> {
  let starts = 0;
  let live: Record<string, unknown> | null = null;
  await page.route(`${SUPABASE_HOST}/rest/v1/checkin_sessions*`, (route) => {
    if (route.request().method() !== "GET") {
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: "null",
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: {
        "access-control-allow-origin": "*",
        "content-range": live ? "0-0/1" : "0-0/0",
      },
      body: JSON.stringify(live ? [live] : []),
    });
  });
  await page.route(`${SUPABASE_HOST}/rest/v1/rpc/start_checkin_session`, (route) => {
    starts += 1;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
    live = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      event_id: "88888888-8888-4888-8888-888888888888",
      token: "qa-session-token",
      entry_code: code,
      created_by: profile.id,
      created_at: now.toISOString(),
      expires_at: expiresAt,
    };
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        ok: true,
        token: "qa-session-token",
        entry_code: code,
        expires_at: expiresAt,
      }),
    });
  });
  return { starts: () => starts };
}

/* ------------------------------------------------------------------ tests -- */

test.describe("public pages", () => {
  for (const width of WIDTHS) {
    test(`landing page has no horizontal overflow at ${width}px`, async ({ page }) => {
      await installMocks(page);
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const result = await measureOverflow(page);
      expect(result.offenders, JSON.stringify(result.offenders, null, 2)).toEqual([]);
      expect(result.overflowBy).toBeLessThanOrEqual(0);
    });
  }

  for (const width of [320, 360, 390]) {
    test(`auth, legal and 404 pages have no horizontal overflow at ${width}px`, async ({ page }) => {
      await installMocks(page);
      await page.setViewportSize({ width, height: 780 });
      // `/no-such-page` is the 404 a signed-out visitor sees: the same screen
      // renders standalone here and inside the shell below.
      for (const path of [
        "/sign-in",
        "/sign-up",
        "/forgot-password",
        "/privacy",
        "/terms",
        "/license",
        "/no-such-page",
      ]) {
        await page.goto(path);
        await expect(page.locator("main, h1").first()).toBeVisible();
        const result = await measureOverflow(page);
        expect(result.offenders, `${path}: ${JSON.stringify(result.offenders, null, 2)}`).toEqual([]);
        expect(result.overflowBy, path).toBeLessThanOrEqual(0);
      }
    });
  }

  test("privacy policy is public and carries no placeholders", async ({ page }) => {
    await installMocks(page);
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Google Sign-In/ })).toBeVisible();
    await expect(page.locator('a[href="mailto:privacy@rhsattendance.org"]')).toBeVisible();
    const text = await page.locator("main").innerText();
    // A published policy must never ship with `[TO BE SET]`-style placeholders.
    expect(text).not.toMatch(/\[[^\]]+\]/);
  });

  test("licensing page is public and states the current ownership position", async ({ page }) => {
    await installMocks(page);
    await page.goto("/license");
    await expect(
      page.getByRole("heading", { level: 1, name: "Copyright & Licensing" })
    ).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).toContain("Karman Hora");
    expect(text).toContain("All Rights Reserved");
    expect(text).toContain("November 1, 2026");
    expect(text).not.toMatch(/\[[^\]]+\]/);
    await expect(page.locator('a[href="mailto:privacy@rhsattendance.org"]')).toBeVisible();

    // Tablet and desktop are the widths where the fact strip becomes a row.
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const result = await measureOverflow(page);
      expect(
        result.offenders,
        `/license at ${width}px: ${JSON.stringify(result.offenders, null, 2)}`
      ).toEqual([]);
      expect(result.overflowBy, `/license at ${width}px`).toBeLessThanOrEqual(0);
    }

    // The page must keep working in the theme a visitor saved on this device.
    await page.addInitScript(() => localStorage.setItem("rhs-band:dark", "true"));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Copyright & Licensing" })
    ).toBeVisible();
  });

  test("an unknown address opens the 404 with a way home", async ({ page }) => {
    await installMocks(page);
    await page.goto("/no-such-page");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/in the score/i);
    await expect(page.getByRole("link", { name: "Back to the home page" })).toHaveAttribute(
      "href",
      "/"
    );
  });

  test("the landing footer carries the notice and opens the licence page", async ({ page }) => {
    await installMocks(page);
    await page.goto("/");
    await expect(page.getByText("© 2026 Karman Hora. All Rights Reserved.")).toBeVisible();
    const link = page.getByRole("link", { name: "Copyright & Licensing" });
    await expect(link).toHaveAttribute("href", "/license");
    await link.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Copyright & Licensing" })
    ).toBeVisible();
  });

  test("the front door's controls keep off the edges of the viewport", async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    // The card's Skip is the only control on the first screen; the notice links
    // are the only ones below it. Both must keep a margin from the edge.
    for (const selector of [".iv-skip", ".welcome-notice a"]) {
      const box = await page.locator(selector).first().boundingBox();
      expect(box, `${selector} is not rendered`).not.toBeNull();
      expect(box!.y, `${selector} starts at y=${box!.y}`).toBeGreaterThanOrEqual(8);
      expect(
        box!.x + box!.width,
        `${selector} ends at x=${box!.x + box!.width}`
      ).toBeLessThanOrEqual(390 - 8);
    }
  });

  test("the copyright and legal links close the page below the laptop tutorial", async ({ page }) => {
    await installMocks(page);
    // 390 × 664 is the iPhone 13 Safari viewport. The title card fills the first
    // screen; the laptop tutorial sits below it and the legal notice closes the
    // page, so the notice is checked once the visitor scrolls to the bottom.
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto("/");
    await expect(page.locator(".iv")).toBeVisible();
    await expect(page.locator(".tl")).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.locator(".welcome-notice")).toBeVisible();

    const result = await page.evaluate(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const elements = Array.from(
        document.querySelectorAll<HTMLElement>(".welcome-notice p, .welcome-notice a")
      );
      const boxes = elements.map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          text: el.textContent?.trim() ?? "",
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          left: rect.left,
        };
      });
      const notice = document.querySelector(".welcome-notice")?.getBoundingClientRect();
      const tutorial = document.querySelector(".tl")?.getBoundingClientRect();
      return {
        vw,
        vh,
        boxes,
        noticeBeforeTutorial: notice && tutorial ? notice.top < tutorial.bottom : null,
        outside: boxes.filter(
          (box) =>
            box.top < 0 ||
            box.left < 0 ||
            box.bottom > vh + 0.5 ||
            box.right > vw + 0.5
        ),
      };
    });

    expect(result.boxes).toHaveLength(4);
    expect(result.boxes.map((box) => box.text)).toEqual(
      expect.arrayContaining([
        "© 2026 Karman Hora. All Rights Reserved.",
        "Privacy Policy",
        "Terms of Use",
        "Copyright & Licensing",
      ])
    );
    expect(result.noticeBeforeTutorial).toBe(false);
    expect(result.outside, JSON.stringify(result, null, 2)).toEqual([]);
  });

  test("every visible control meets the 44px tap target and 8px gap rule", async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const { small, crowded } = (await page.evaluate(TARGET_PROBE)) as {
      small: { selector: string; w: number; h: number }[];
      crowded: { a: string; b: string; gap: number }[];
    };
    expect(small, `undersized controls: ${JSON.stringify(small, null, 2)}`).toEqual([]);
    expect(crowded, `crowded controls: ${JSON.stringify(crowded, null, 2)}`).toEqual([]);
  });

  test("reduced motion keeps the phone settled and still, the video paused with controls, and the hint still", async ({
    page,
  }) => {
    await installMocks(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    // The tutorial marks itself reduced, shows the phone at this width and
    // drops its tall scroll section.
    const section = page.locator(".tl");
    await expect(section).toHaveClass(/is-reduced/);
    await expect(page.locator(".tl-phone-body")).toBeVisible();
    await expect(page.locator(".tl-laptop")).toHaveCount(0);
    const sectionHeight = await section.evaluate((el) => el.getBoundingClientRect().height);
    expect(sectionHeight).toBeLessThan(844 * 1.5);

    // The phone is already settled (no tilt, no scale, full opacity) and does
    // not move with scroll.
    const phone = page.locator(".tl-phone-body");
    expect(await phone.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    expect(await phone.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

    // The mobile video is paused at the start with native controls, and stays
    // paused. The desktop video is not in the DOM.
    const video = page.locator(".tl-video");
    await expect(video).toHaveCount(1);
    expect(await video.getAttribute("src")).toBe("/tutorial/student-check-in-mobile.mp4");
    expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).controls)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).currentTime)).toBe(0);

    // The scroll hint is visible but its chevron never bounces.
    const hint = page.locator(".scroll-hint");
    await expect(hint).toHaveClass(/is-visible/);
    const chevron = page.locator(".scroll-hint-chevron");
    const chevronBefore = await chevron.evaluate((el) => getComputedStyle(el).transform);
    const animation = await chevron.evaluate((el) => getComputedStyle(el).animationName);
    expect(animation).toBe("none");
    await page.waitForTimeout(900);
    expect(await chevron.evaluate((el) => getComputedStyle(el).transform)).toBe(chevronBefore);

    // Scrolling through the section changes neither the phone nor the video.
    await page.evaluate(() => {
      const el = document.querySelector(".tl");
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY);
    });
    await page.waitForTimeout(600);
    expect(await phone.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
    expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
  });

  test("reduced motion keeps the laptop open and still at desktop width", async ({ page }) => {
    await installMocks(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const section = page.locator(".tl");
    await expect(section).toHaveClass(/is-reduced/);
    await expect(page.locator(".tl-lid")).toBeVisible();
    await expect(page.locator(".tl-phone")).toHaveCount(0);

    // The lid is already open (-8deg) and does not move with scroll.
    const lid = page.locator(".tl-lid");
    const lidBefore = await lid.evaluate((el) => getComputedStyle(el).transform);
    const lidAngle = await page.evaluate((transform) => {
      const m = new DOMMatrix(transform);
      return (Math.acos(Math.min(1, Math.max(-1, m.m22))) * 180) / Math.PI;
    }, lidBefore);
    expect(lidAngle).toBeGreaterThan(7);
    expect(lidAngle).toBeLessThan(9);

    const video = page.locator(".tl-video");
    await expect(video).toHaveCount(1);
    const src = await video.getAttribute("src");
    expect(src).toBe("/tutorial/student-check-in-desktop.mp4");
    expect(src).not.toContain("mobile");
    expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).controls)).toBe(true);

    await page.evaluate(() => {
      const el = document.querySelector(".tl");
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY);
    });
    await page.waitForTimeout(600);
    expect(await lid.evaluate((el) => getComputedStyle(el).transform)).toBe(lidBefore);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
  });

  test("at desktop width only the laptop and desktop video load, play in view, pause away and resume", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    const requested: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/tutorial/")) requested.push(new URL(req.url()).pathname);
    });
    await page.goto("/");

    await expect(page.locator(".tl-laptop")).toBeVisible();
    await expect(page.locator(".tl-phone")).toHaveCount(0);
    const video = page.locator(".tl-video");
    await expect(video).toHaveCount(1);
    expect(await video.getAttribute("src")).toBe("/tutorial/student-check-in-desktop.mp4");
    expect(await video.getAttribute("preload")).toBe("none");

    // Scroll into the section so the lid opens and the video starts.
    const scrollToStage = () =>
      page.evaluate(() => {
        const el = document.querySelector(".tl");
        if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + innerHeight * 0.7);
      });
    const lid = page.locator(".tl-lid");
    const lidBefore = await lid.evaluate((el) => getComputedStyle(el).transform);
    await scrollToStage();
    await expect.poll(() => lid.evaluate((el) => getComputedStyle(el).transform)).not.toBe(lidBefore);
    await expect.poll(() => video.evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).loop)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).playsInline)).toBe(true);

    // The desktop file loaded; the mobile file never did.
    expect(requested.some((p) => p.endsWith("student-check-in-desktop.mp4"))).toBe(true);
    expect(requested.some((p) => p.endsWith("student-check-in-mobile.mp4"))).toBe(false);

    // Scrolling away pauses it; coming back resumes it.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
    await scrollToStage();
    await expect.poll(() => video.evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
  });

  test("below 1024px only the phone and mobile video load, tilt in, play in view, pause away and resume", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const requested: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/tutorial/")) requested.push(new URL(req.url()).pathname);
    });
    await page.goto("/");

    await expect(page.locator(".tl-phone-body")).toBeVisible();
    await expect(page.locator(".tl-laptop")).toHaveCount(0);
    const video = page.locator(".tl-video");
    await expect(video).toHaveCount(1);
    expect(await video.getAttribute("src")).toBe("/tutorial/student-check-in-mobile.mp4");
    expect(await video.getAttribute("preload")).toBe("none");

    const phone = page.locator(".tl-phone-body");
    const phoneBefore = await phone.evaluate((el) => getComputedStyle(el).transform);
    expect(phoneBefore).not.toBe("none");

    const scrollToStage = () =>
      page.evaluate(() => {
        const el = document.querySelector(".tl");
        if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + innerHeight * 0.7);
      });
    await scrollToStage();
    await expect.poll(() => phone.evaluate((el) => getComputedStyle(el).transform)).not.toBe(phoneBefore);
    await expect.poll(() => phone.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
    // The phone settles flat: no leftover tilt or rotation once open.
    await expect
      .poll(() =>
        phone.evaluate((el) => {
          const m = new DOMMatrix(getComputedStyle(el).transform);
          return (
            Math.abs(m.a - 1) +
            Math.abs(m.b) +
            Math.abs(m.c) +
            Math.abs(m.d - 1) +
            Math.abs(m.e) +
            Math.abs(m.f) +
            Math.abs(m.m41) +
            Math.abs(m.m42) +
            Math.abs(m.m43)
          );
        })
      )
      .toBeLessThan(0.01);
    await expect.poll(() => video.evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).muted)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).loop)).toBe(true);
    expect(await video.evaluate((v) => (v as HTMLVideoElement).playsInline)).toBe(true);

    // The screen matches the video's own 9:16 shape, so the whole video shows
    // and no controls or text at the side edges are cropped off.
    await expect
      .poll(() => video.evaluate((v) => (v as HTMLVideoElement).videoWidth))
      .toBeGreaterThan(0);
    const fit = await page.locator(".tl-phone-screen").evaluate((screen) => {
      const videoEl = screen.querySelector("video") as HTMLVideoElement;
      const r = screen.getBoundingClientRect();
      return { screen: r.width / r.height, video: videoEl.videoWidth / videoEl.videoHeight };
    });
    expect(Math.abs(fit.screen - fit.video)).toBeLessThan(0.01);

    expect(requested.some((p) => p.endsWith("student-check-in-mobile.mp4"))).toBe(true);
    expect(requested.some((p) => p.endsWith("student-check-in-desktop.mp4"))).toBe(false);

    // Scrolling away pauses it; coming back resumes it.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);
    await scrollToStage();
    await expect.poll(() => video.evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
  });

  test("resizing across 1024px swaps the device and video and keeps exactly one video playing", async ({
    page,
  }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const scrollToStage = () =>
      page.evaluate(() => {
        const el = document.querySelector(".tl");
        if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + innerHeight * 0.7);
      });

    // Desktop: laptop opens and the desktop video plays.
    await scrollToStage();
    await expect.poll(() => page.locator(".tl-video").evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
    await expect(page.locator(".tl-video")).toHaveCount(1);

    // Shrink below 1024px: the laptop goes, the phone arrives and plays its own video.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".tl-phone-body")).toBeVisible();
    await expect(page.locator(".tl-laptop")).toHaveCount(0);
    await expect(page.locator(".tl-video")).toHaveCount(1);
    expect(await page.locator(".tl-video").getAttribute("src")).toBe(
      "/tutorial/student-check-in-mobile.mp4"
    );
    await scrollToStage();
    await expect.poll(() => page.locator(".tl-video").evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);

    // Grow back: the phone goes, the laptop returns and plays its video again.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator(".tl-laptop")).toBeVisible();
    await expect(page.locator(".tl-phone")).toHaveCount(0);
    await expect(page.locator(".tl-video")).toHaveCount(1);
    expect(await page.locator(".tl-video").getAttribute("src")).toBe(
      "/tutorial/student-check-in-desktop.mp4"
    );
    await scrollToStage();
    await expect.poll(() => page.locator(".tl-video").evaluate((v) => !(v as HTMLVideoElement).paused)).toBe(true);
  });

  test("the intro plays once per session, and Skip, Replay and Enter work", async ({ page }) => {
    await installMocks(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const intro = page.locator(".iv");
    const hint = page.locator(".scroll-hint");

    // A fresh session starts on the playing video, not on the finished card.
    await expect(intro).toBeVisible();
    await expect(page.locator(".iv-video")).toHaveCount(1);
    expect(await page.evaluate(() => sessionStorage.getItem("rhs-intro-seen"))).toBeNull();
    await expect(hint).not.toHaveClass(/is-visible/);

    // Skip finishes the card and records it for the session.
    await page.locator(".iv-skip").click();
    await expect(intro).toHaveClass(/is-done/);
    expect(await page.evaluate(() => sessionStorage.getItem("rhs-intro-seen"))).toBe("1");
    await expect(page.locator(".iv-replay")).toBeVisible();
    await expect(page.locator(".iv-enter")).toBeVisible();

    // The scroll cue waits for Enter, then fades in.
    await expect(hint).not.toHaveClass(/is-visible/);
    await expect(hint).toHaveClass(/is-visible/);

    // Replay restarts the video and takes the card back to its playing state.
    await page.locator(".iv-replay").click();
    await expect(intro).not.toHaveClass(/is-done/);
    await expect(page.locator(".iv-skip")).toBeVisible();
    await expect(hint).not.toHaveClass(/is-visible/);
    await expect
      .poll(() => page.locator(".iv-video").evaluate((v) => !(v as HTMLVideoElement).paused))
      .toBe(true);

    // Skipping and reloading keeps the card static: no video, no second play.
    await page.locator(".iv-skip").click();
    await expect(intro).toHaveClass(/is-done/);
    await page.reload();
    await expect(intro).toHaveClass(/is-done/);
    await expect(page.locator(".iv-video")).toHaveCount(0);
    await expect(page.locator(".iv-replay")).toBeVisible();
    await expect(page.locator(".iv-enter")).toBeVisible();

    // Enter opens sign-in once its fade-in has finished.
    await expect(page.locator(".iv-enter")).toHaveCSS("opacity", "1");
    await page.locator(".iv-enter").click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.locator(".auth-web-main")).toBeVisible();
  });
});

test.describe("signed-in screens", () => {
  // Each of these walks eleven routes, and every route waits for the shell to
  // resolve a session, a program and then a route chunk. That is minutes of
  // honest waiting, not a hang.
  test.setTimeout(300_000);

  // Every screen is rendered from fixtures (e2e/support/mocks.mjs) — no request
  // in this block reaches Supabase.
  const ROUTES = [
    "/",
    "/calendar",
    "/attendance",
    "/roster",
    "/checkin",
    "/me",
    "/analytics",
    "/roles",
    "/settings",
    "/join",
    "/new-program",
    "/teacher",
    // The 404 renders inside this shell, so it is measured like every other
    // screen at every width rather than trusted because it is "just" an error.
    "/no-such-page",
  ];

  test("the signed-in account sheet carries the notice and licence link", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForTimeout(2200);

    await page.getByRole("button", { name: /your account/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(/© 2026 Karman Hora\. All Rights Reserved\./)
    ).toBeVisible();

    const link = dialog.getByRole("link", { name: "Copyright & Licensing" });
    await expect(link).toHaveAttribute("href", "/license");
    await link.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Copyright & Licensing" })
    ).toBeVisible();
  });

  test("an unknown address still shows the 404 inside the app shell", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/no-such-page");
    await page.waitForTimeout(2200);
    // It says so rather than redirecting: the address the person typed stays.
    await expect(page).toHaveURL(/\/no-such-page$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/in the score/i);
    await expect(
      page.getByRole("navigation", { name: "Main navigation" }).last(),
      "the 404 lost the navigation that leaves it"
    ).toBeVisible();
  });

  test("calendar managers can open the Google Calendar import sheet", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/calendar");

    const importButton = page.getByRole("button", { name: "Import Google Calendar" });
    await expect(importButton).toBeVisible({ timeout: 20_000 });
    await importButton.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Google Calendar public iCal URL")).toBeVisible();
    await expect(dialog.getByText(/imported events can be edited/i)).toBeVisible();
  });

  for (const width of [320, 360, 390, 768, 1440]) {
    test(`no screen overflows horizontally at ${width}px`, async ({ page }) => {
      await installMocks(page, true);
      await page.setViewportSize({ width, height: 844 });
      for (const route of ROUTES) {
        await page.goto(route);
        // The shell resolves a session, a program and then a route chunk.
        await page.waitForTimeout(2200);
        const result = await measureOverflow(page);
        expect(result.offenders, `${route}: ${JSON.stringify(result.offenders, null, 2)}`).toEqual(
          []
        );
        expect(result.overflowBy, route).toBeLessThanOrEqual(0);
      }
    });
  }

  // The control floor is checked on three shapes of viewport, not one width:
  // a phone in landscape is 390px of *height* (the sheet, the masthead and the
  // bottom bar all change), and a tablet is where the two-column rows appear.
  // The rest of the device matrix (touch, DPR, 320px, 2560px) lives in
  // .tools/qa/measure.mjs --devices, which measures rather than asserts.
  const TARGET_VIEWPORTS = [
    { name: "phone portrait", width: 390, height: 844 },
    { name: "phone landscape", width: 844, height: 390 },
    { name: "tablet portrait", width: 768, height: 1024 },
  ];

  for (const viewport of TARGET_VIEWPORTS) {
    test(`every visible control meets the 44px tap target and 8px gap rule — ${viewport.name}`, async ({
      page,
    }) => {
      await installMocks(page, true);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      for (const route of ROUTES) {
        await page.goto(route);
        await page.waitForTimeout(2200);
        const { small, crowded } = (await page.evaluate(TARGET_PROBE)) as {
          small: { selector: string; w: number; h: number }[];
          crowded: { a: string; b: string; gap: number }[];
        };
        expect(small, `${route} undersized: ${JSON.stringify(small, null, 2)}`).toEqual([]);
        expect(crowded, `${route} crowded: ${JSON.stringify(crowded, null, 2)}`).toEqual([]);
      }
    });
  }

  /*
   * Teacher verification (migration 035). The fixture persona declared teacher
   * at sign-up and has redeemed nothing, so this is the pending state — the one
   * the brief requires be unmistakable.
   */
  test("the teacher screen says access is pending and can reveal its code field", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/teacher");
    await page.waitForTimeout(2200);

    await expect(page.getByText(/teacher access is pending/i)).toBeVisible();
    await expect(page.getByText(/keeps its ordinary permissions/i)).toBeVisible();
    await expect(
      page.getByText(/checked on the server/i).first(),
      "the screen does not say where the code is checked"
    ).toBeVisible();

    // A real, labelled field — not a placeholder standing in for one. `exact`
    // because the reveal button's own name ("Show the invitation code") would
    // otherwise match the same substring.
    const field = page.getByLabel("Invitation code", { exact: true });
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute("aria-describedby", "teacher-invitation-hint");
    await expect(field).toHaveAttribute("type", "password");

    // The show/hide toggle flips the *input type*, not just an icon.
    const toggle = page.getByRole("button", { name: /show the invitation code/i });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(field).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: /hide the invitation code/i })).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Nothing on this screen prints the code itself.
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toContain("i-love-music");
    expect(text).not.toContain("code_hash");
  });

  test("an already signed-in account can enter its code later from settings", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings");
    await page.waitForTimeout(2200);

    // The unverified state is stated here too, with the way back to the form.
    await expect(page.getByRole("heading", { name: /teacher access/i })).toBeVisible();
    const button = page.getByRole("button", { name: /enter my invitation code/i });
    await expect(button).toBeVisible();

    await button.click();
    await expect(page.getByLabel("Invitation code", { exact: true })).toBeVisible();
    await expect(page.getByText(/teacher access is pending/i)).toBeVisible();
    await expect(page).toHaveURL(/\/teacher$/);
  });

  test("reduced motion is honoured on a signed-in screen too", async ({ page }) => {
    await installMocks(page, true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await page.waitForTimeout(2200);
    const offenders = (await page.evaluate(ANIMATION_PROBE)) as unknown[];
    expect(offenders, JSON.stringify(offenders, null, 2)).toEqual([]);
  });

  test("a sheet closes on Escape and restores focus", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForTimeout(2200);
    const trigger = page.getByRole("button", { name: /notifications/i });
    // Establish the opener's focus explicitly: WebKit does not focus a
    // `<button>` on a mouse click (Safari leaves focus where it was), so a
    // pointer click alone would measure that engine default rather than the
    // sheet's restoration. A keyboard user always arrives here focused.
    await trigger.focus();
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // Focus containment returns the caret to the control that opened it.
    await expect(trigger).toBeFocused();
  });

  test("a sheet opened from the keyboard also restores focus", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForTimeout(2200);
    const trigger = page.getByRole("button", { name: /notifications/i });
    // The other half of the pair: here the opener keeps focus while the sheet
    // opens (Enter on a focused button), so the restore follows the focused
    // element rather than the last pointer press.
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("the keyboard reaches every bottom-tab destination", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForTimeout(2200);
    const nav = page.getByRole("navigation", { name: "Main navigation" }).last();
    const links = await nav.getByRole("link").all();
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const link of links) {
      await link.focus();
      await expect(link).toBeFocused();
    }
  });
});

test.describe("sign-out handoff", () => {
  async function openAccountSheet(page: Page) {
    await installMocks(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings");
    await page.getByRole("button", { name: /your account/i }).click({ timeout: 20_000 });
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    return sheet;
  }

  /**
   * The signed-in fixture seeds its auth session in every new document. A real
   * browser does not, so a reload after the timeout must drop that seed.
   */
  async function dropSeededSessionOnReload(page: Page) {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("qa-signout-reload")) {
        localStorage.removeItem("rhs-music-arts-auth");
      }
    });
    await page.evaluate(() => sessionStorage.setItem("qa-signout-reload", "1"));
  }

  /** Fail the sign-out request, then hang the restore it tries afterwards. */
  async function failSignOutAndHangRestore(page: Page) {
    await dropSeededSessionOnReload(page);
    await page.route("**/auth/v1/logout**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: 500,
          error_code: "unexpected_failure",
          msg: "Sign-out failed",
        }),
      })
    );
    await page.route("**/auth/v1/user**", () => {
      // Deliberately never answer. The restore timeout must end the cover.
    });
  }

  test("lands on the intro page and clears the veil", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    const veil = page.locator(".signout-breath");
    await expect(veil).toBeVisible();
    await expect(page).toHaveURL("/");
    await expect(page.locator(".welcome-landing")).toBeVisible();
    // The outro is about 6 s, then the 800 ms reveal. Five seconds is too short.
    await expect(veil).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator(".welcome-notice")).toBeVisible();
  });

  test("Skip ends the outro and lands on the intro page", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    const veil = page.locator(".signout-breath");
    await expect(veil).toBeVisible();
    const skip = veil.getByRole("button", { name: "Skip", exact: true });
    await expect(skip).toBeVisible();
    await skip.click();

    await expect(page).toHaveURL("/");
    await expect(page.locator(".welcome-landing")).toBeVisible();
    await expect(veil).toHaveCount(0, { timeout: 5_000 });
  });

  async function watchForAuthScreen(page: Page) {
    await page.evaluate(() => {
      const probe = window as unknown as { __sawAuthScreen?: boolean };
      probe.__sawAuthScreen = Boolean(document.querySelector(".auth-web-main"));
      const check = () => {
        if (document.querySelector(".auth-web-main")) probe.__sawAuthScreen = true;
      };
      new MutationObserver(check).observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    });
  }

  async function sawAuthScreen(page: Page): Promise<boolean> {
    return page.evaluate(
      () => Boolean((window as unknown as { __sawAuthScreen?: boolean }).__sawAuthScreen)
    );
  }

  test("a failed sign-out never shows the sign-in screen", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await watchForAuthScreen(page);
    await page.route("**/auth/v1/logout**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: 500,
          error_code: "unexpected_failure",
          msg: "Sign-out failed",
        }),
      })
    );

    let releaseUser: () => void = () => {};
    const userHeld = new Promise<void>((resolve) => {
      releaseUser = resolve;
    });
    await page.route("**/auth/v1/user**", async (route) => {
      await userHeld;
      await route.fallback();
    });

    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    // Hold the restore open long enough that a sign-in screen would be
    // visible if the app let one mount. The mutation observer records any
    // mount, even one hidden under the veil.
    const veil = page.locator(".signout-breath");
    await expect(veil).toHaveAttribute("data-phase", "restoring", { timeout: 10_000 });
    await expect(veil.getByText("We couldn't sign you out. Restoring your session…")).toBeVisible();
    await expect(veil.locator("video")).toHaveCount(0);
    expect(await sawAuthScreen(page)).toBe(false);

    releaseUser();
    await expect(
      page.getByText("We couldn't sign you out. You are still signed in.", { exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL("/settings");
    await expect(
      page.getByRole("heading", { name: "Account settings", exact: true })
    ).toBeVisible({ timeout: 10_000 });
    await expect(veil).toHaveCount(0, { timeout: 5_000 });
    expect(await sawAuthScreen(page)).toBe(false);
  });

  test("a hung session restore times out with the failure message", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await failSignOutAndHangRestore(page);

    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    const veil = page.locator(".signout-breath");
    await expect(veil).toHaveAttribute("data-phase", "restoring", { timeout: 10_000 });
    await expect(veil.getByText("We couldn't sign you out. Restoring your session…")).toBeVisible();
    await expect(
      page.getByText(
        "We couldn't sign you out. Your session could not be restored. Sign in again.",
        { exact: true }
      )
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".auth-web-main")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL("/settings");
    await expect(veil).toHaveCount(0, { timeout: 5_000 });
  });

  test("the sign-in form submits after a hung restore times out", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await failSignOutAndHangRestore(page);
    let passwordSignIns = 0;
    await page.route("**/auth/v1/token?grant_type=password", (route) => {
      passwordSignIns += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(passwordSession()),
      });
    });

    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    // The timeout reloads the page, so the sign-in form is the proof it ended.
    await expect(
      page.getByText(
        "We couldn't sign you out. Your session could not be restored. Sign in again.",
        { exact: true }
      )
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".auth-web-main")).toBeVisible({ timeout: 10_000 });

    await page.getByRole("textbox", { name: "Email", exact: true }).fill(profile.email);
    await page.getByLabel("Password", { exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    // A sign-in cannot leave the page while the old page's Supabase auth lock
    // is still held. This request arriving proves the reload released it.
    await expect.poll(() => passwordSignIns, { timeout: 10_000 }).toBe(1);
    await expect(
      page.getByRole("heading", { name: "Account settings", exact: true })
    ).toBeVisible({ timeout: 20_000 });
  });

  test("a failed session restore says so and returns to sign-in", async ({ page }) => {
    const sheet = await openAccountSheet(page);
    await watchForAuthScreen(page);
    await page.route("**/auth/v1/logout**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: 500,
          error_code: "unexpected_failure",
          msg: "Sign-out failed",
        }),
      })
    );

    let releaseUser: () => void = () => {};
    const userHeld = new Promise<void>((resolve) => {
      releaseUser = resolve;
    });
    await page.route("**/auth/v1/user**", async (route) => {
      await userHeld;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          code: 500,
          error_code: "unexpected_failure",
          msg: "Restore failed",
        }),
      });
    });

    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();

    const veil = page.locator(".signout-breath");
    await expect(veil).toHaveAttribute("data-phase", "restoring", { timeout: 10_000 });
    await expect(page.locator(".auth-web-main")).toHaveCount(0);
    expect(await sawAuthScreen(page)).toBe(false);

    releaseUser();
    await expect(
      page.getByText(
        "We couldn't sign you out. Your session could not be restored. Sign in again.",
        { exact: true }
      )
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(".auth-web-main")).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL("/settings");
    await expect(veil).toHaveCount(0, { timeout: 5_000 });
  });

  test("reduced motion skips the veil", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const sheet = await openAccountSheet(page);

    // A count after the landing can miss a veil that flashed. Watch every
    // insertion instead, so "skipped" means it never existed.
    await page.evaluate(() => {
      const probe = window as unknown as { __sawSignOutVeil?: boolean };
      probe.__sawSignOutVeil = false;
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (!(node instanceof Element)) continue;
            if (
              node.classList.contains("signout-breath") ||
              node.querySelector(".signout-breath")
            ) {
              probe.__sawSignOutVeil = true;
            }
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
    });

    await sheet.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL("/");
    await expect(page.locator(".welcome-landing")).toBeVisible();
    await expect(page.locator(".signout-breath")).toHaveCount(0);
    const sawVeil = await page.evaluate(
      () => (window as unknown as { __sawSignOutVeil?: boolean }).__sawSignOutVeil
    );
    expect(sawVeil).toBe(false);
  });
});

/*
 * The class of defect the page-level probes cannot see.
 *
 * QA-11 and QA-12 were both "the panel is right and the thing inside it is
 * not": a switch knob painted on the label beside it, and a sheet footer button
 * painted 470px outside the sheet. Neither is page overflow — the body is
 * `overflow: hidden` while a sheet is open — and neither is a size or a spacing
 * problem. Everything below therefore measures the surface **open**, on every
 * engine the suite runs on.
 */
test.describe("open surfaces", () => {
  const VIEWPORTS = [
    { name: "phone portrait", width: 390, height: 844 },
    { name: "phone landscape", width: 844, height: 390 },
    { name: "tablet portrait", width: 768, height: 1024 },
    { name: "desktop", width: 1440, height: 900 },
  ];

  const SURFACES = [
    {
      name: "notifications",
      route: "/",
      open: (page: Page) => page.getByRole("button", { name: /notifications/i }).first().click(),
    },
    {
      name: "program switcher",
      route: "/",
      open: (page: Page) => page.locator('[aria-label^="Switch program"]').first().click(),
    },
    {
      name: "add event",
      route: "/calendar",
      open: (page: Page) => page.getByRole("button", { name: /add event/i }).first().click(),
    },
    {
      // The deletion sheet is taller than any other surface on a phone, and it
      // carries a scrollable list of consequences: the containment probe is what
      // keeps its footer inside the panel at every size.
      name: "account deletion",
      route: "/settings",
      open: async (page: Page) => {
        await page.getByRole("tab", { name: "Privacy" }).click();
        await page.getByRole("button", { name: /delete my account/i }).click();
      },
    },
  ];

  for (const surface of SURFACES) {
    for (const viewport of VIEWPORTS) {
      test(`${surface.name} keeps every child inside itself — ${viewport.name}`, async ({ page }) => {
        await installMocks(page, true);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(surface.route);
        await page.waitForTimeout(2200);
        await surface.open(page);

        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const result = (await page.evaluate(CONTAINMENT_PROBE)) as {
          found: boolean;
          panel?: { width: number };
          escapes: { selector: string; over: Record<string, number> }[];
        };
        expect(result.found, "the surface opened but no dialog was measured").toBe(true);
        expect(result.panel!.width, "the panel measured as zero-width").toBeGreaterThan(0);
        expect(
          result.escapes,
          JSON.stringify(result.escapes, null, 2)
        ).toEqual([]);

        // Escape still closes it, at every size and on every engine.
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      });
    }
  }
});

/*
 * The one surface where a mis-click cannot be undone, so its safety is checked
 * rather than assumed: opening the sheet sends nothing, and the confirm control
 * stays inert until the word is typed.
 */
test.describe("account deletion sheet", () => {
  test.setTimeout(300_000);

  test("opening it deletes nothing, and the confirm waits for the word", async ({ page }) => {
    let deletes = 0;
    await installMocks(page, true);
    // The function the real button calls. It must never arrive while the sheet is
    // only being looked at.
    await page.route(`${SUPABASE_HOST}/functions/v1/delete-account`, (route) => {
      deletes += 1;
      return route.fulfill({ status: 500, body: "the sheet must not call this" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings");
    await page.waitForTimeout(2200);
    await page.getByRole("tab", { name: "Privacy" }).click();
    await page.getByRole("button", { name: /delete my account/i }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole("button", { name: "Delete my account" });
    await expect(confirm).toBeDisabled();
    expect(deletes, "opening the sheet sent a delete request").toBe(0);

    await dialog.getByLabel(/type DELETE to confirm/i).fill("DELETE");
    await expect(confirm).toBeEnabled();
    expect(deletes, "typing the word sent a delete request").toBe(0);
  });
});

test.describe("control internals", () => {
  test("the switch's knob is inside its own track in both states", async ({ page }) => {
    await installMocks(page, true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/calendar");
    await page.waitForTimeout(2200);

    const first = (await page.evaluate(SWITCH_PROBE)) as {
      found: boolean;
      checked: boolean;
      knobInsideTrack: boolean;
      overlappingLabels: unknown[];
      track: { width: number };
    };
    expect(first.found, "the calendar has no switch for staff").toBe(true);
    expect(first.checked).toBe(false);
    expect(first.knobInsideTrack, JSON.stringify(first)).toBe(true);
    expect(first.overlappingLabels, JSON.stringify(first)).toEqual([]);

    // The other state is the one that travels the full width of the track.
    await page.getByRole("switch").click();
    await page.waitForTimeout(400);
    const second = (await page.evaluate(SWITCH_PROBE)) as {
      checked: boolean;
      knobInsideTrack: boolean;
      overlappingLabels: unknown[];
    };
    expect(second.checked).toBe(true);
    expect(second.knobInsideTrack, JSON.stringify(second)).toBe(true);
    expect(second.overlappingLabels, JSON.stringify(second)).toEqual([]);
    await page.getByRole("switch").click();
  });
});

test.describe("reduced motion", () => {
  test("removes movement without removing a single control", async ({ page }) => {
    await installMocks(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    const offenders = (await page.evaluate(ANIMATION_PROBE)) as {
      selector: string;
      animation: string;
      duration: string;
    }[];
    expect(offenders, JSON.stringify(offenders, null, 2)).toEqual([]);
    // And the page is still fully usable: the card's way in, and the notices.
    await expect(page.getByRole("button", { name: /^enter$/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /privacy policy/i })).toBeVisible();
  });

  test("honours the in-app preference as well as the operating system", async ({ page }) => {
    await installMocks(page);
    await page.goto("/");
    // The landing page is static now, so the probe needs one known animation to
    // measure the class itself: the rule must stop it, not the page's lack of
    // motion. The OS preference is off, so nothing is reduced until the app says
    // so.
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent =
        "@keyframes reduce-motion-probe { to { opacity: 0.5 } }" +
        "#reduce-motion-probe { animation: reduce-motion-probe 1s infinite linear; }";
      document.head.append(style);
      const probe = document.createElement("div");
      probe.id = "reduce-motion-probe";
      document.body.append(probe);
    });
    const before = (await page.evaluate(ANIMATION_PROBE)) as unknown[];
    expect(before.length).toBeGreaterThan(0);
    await page.evaluate(() => {
      document.documentElement.classList.add("reduce-motion");
    });
    const after = (await page.evaluate(ANIMATION_PROBE)) as unknown[];
    expect(after, JSON.stringify(after, null, 2)).toEqual([]);
  });
});

test.describe("live check-in projector", () => {
  // A cold Vite dev server compiles the route chunks on first request; the
  // signed-in screens pay the same cost and allow for it.
  test.setTimeout(300_000);

  /**
   * The eight-character code is one unbreakable token in a card that is only
   * ~320px wide once the live columns appear, so a larger font size silently
   * spills it under the neighbouring column (the code used to be 3.75rem and
   * lost its last character). This renders the session panel — the shared
   * fixtures do not — and measures the real text box, not just the document.
   */
  test("the code stays inside its card at every width", async ({ page }) => {
    const code = "A5TSTYZ2";
    await installMocks(page, true);

    await serveTodaysEvent(page);
    await serveCheckinSession(page, code);

    await page.goto("/checkin");
    const start = page.getByRole("button", { name: "Start check-in" });
    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.click();
    await expect(page.getByText(code, { exact: true })).toBeVisible();

    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const fit = (await page.evaluate((value) => {
        const element = [...document.querySelectorAll("p")].find(
          (p) => p.textContent?.trim() === value
        );
        const card = element?.closest(".cue-card");
        if (!element || !card) return null;
        const style = getComputedStyle(card);
        const range = document.createRange();
        range.selectNodeContents(element);
        const text = range.getBoundingClientRect();
        const box = card.getBoundingClientRect();
        return {
          left: Math.round(box.left + parseFloat(style.paddingLeft) - text.left),
          right: Math.round(text.right - (box.right - parseFloat(style.paddingRight))),
          overflow: element.scrollWidth - element.clientWidth,
        };
      }, code)) as { left: number; right: number; overflow: number } | null;

      expect(fit, `no code rendered at ${width}px`).not.toBeNull();
      expect(fit!.left, `code spills left at ${width}px`).toBeLessThanOrEqual(0);
      expect(fit!.right, `code spills right at ${width}px`).toBeLessThanOrEqual(0);
      expect(fit!.overflow, `code line box overflows at ${width}px`).toBe(0);
    }
  });

  /**
   * The classroom display must present the *running* session, not start one of
   * its own, and it must be leavable with Escape even where the Fullscreen API
   * is refused. Starting it here would show a different code than the wall;
   * leaving it without closing the overlay would strand a staff member.
   */
  test("the full-screen display shows the live code and leaves on Escape", async ({ page }) => {
    const code = "A5TSTYZ2";
    await installMocks(page, true);

    await serveTodaysEvent(page);
    const session = await serveCheckinSession(page, code);

    await page.goto("/checkin");
    const start = page.getByRole("button", { name: "Start check-in" });
    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.click();
    await expect(page.getByText(code, { exact: true })).toBeVisible();

    const open = page.getByRole("button", { name: "Full-screen display" });
    const openBox = await open.boundingBox();
    expect(openBox, "the full-screen opener is missing").not.toBeNull();
    expect(openBox!.height).toBeGreaterThanOrEqual(44);
    await open.click();
    const display = page.getByRole("dialog", { name: "Check-in code, full screen" });
    await expect(display).toBeVisible();
    // One control, both states: the opener is still there, above the overlay,
    // and now reports itself pressed instead of a second button appearing.
    await expect(open).toHaveAttribute("aria-pressed", "true");
    await expect(display.getByText(code, { exact: true })).toBeVisible();
    await expect(display.getByText(/\d+ of \d+ checked in/)).toBeVisible();

    // It covers the projector, not just the card it was opened from: an
    // ancestor with a retained transform would trap a fixed child.
    const covers = await display.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return {
        top: Math.round(box.top),
        left: Math.round(box.left),
        width: Math.round(box.width),
        height: Math.round(box.height),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };
    });
    expect(covers.top).toBe(0);
    expect(covers.left).toBe(0);
    expect(covers.width).toBeGreaterThanOrEqual(covers.viewportWidth - 1);
    expect(covers.height).toBeGreaterThanOrEqual(covers.viewportHeight - 1);
    // Opening the display did not mint a second session.
    expect(session.starts()).toBe(1);

    await page.keyboard.press("Escape");
    await expect(display).toBeHidden();
    await expect(open).toHaveAttribute("aria-pressed", "false");
    // The projector view is still running the same code underneath.
    await expect(page.getByText(code, { exact: true })).toBeVisible();

    // The fallback: a browser that refuses fullscreen still gets the display,
    // and Escape still leaves it.
    await page.evaluate(() => {
      Element.prototype.requestFullscreen = () => Promise.reject(new Error("denied"));
    });
    await page.getByRole("button", { name: "Full-screen display" }).click();
    await expect(display).toBeVisible();
    await expect(display.getByText(code, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(display).toBeHidden();
  });
});

test.describe("event detail actions", () => {
  test.setTimeout(300_000);

  /**
   * `Button` is `shrink-0`, and `block` makes it `w-full`, so two of them in a
   * flex row cannot shrink: the second one is pushed out of the sheet and the
   * page scrolls sideways. They are stacked now. `CONTAINMENT_PROBE` cannot
   * catch this because it skips everything inside the sheet's scroll container,
   * so measure the two buttons directly.
   */
  for (const viewport of [
    { name: "phone", width: 390, height: 844 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    test(`Edit and Archive sit on top of each other — ${viewport.name}`, async ({ page }) => {
      await installMocks(page, true);
      await serveTodaysEvent(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/calendar");

      const row = page.getByRole("button", { name: /Marching rehearsal/i }).first();
      await expect(row).toBeVisible({ timeout: 60_000 });
      await row.click();

      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const edit = page.getByRole("button", { name: "Edit", exact: true });
      const archive = page.getByRole("button", { name: "Archive", exact: true });
      const [editBox, archiveBox, dialogBox] = await Promise.all([
        edit.boundingBox(),
        archive.boundingBox(),
        dialog.boundingBox(),
      ]);
      expect(editBox && archiveBox && dialogBox, "the staff actions are missing").toBeTruthy();

      // Archive starts below Edit, both share a left edge, and neither leaves
      // the sheet.
      expect(archiveBox!.y).toBeGreaterThan(editBox!.y + editBox!.height - 1);
      expect(Math.abs(archiveBox!.x - editBox!.x)).toBeLessThan(2);
      for (const box of [editBox!, archiveBox!]) {
        expect(box.x).toBeGreaterThanOrEqual(dialogBox!.x - 1);
        expect(box.x + box.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height + 1);
      }
    });
  }
});
