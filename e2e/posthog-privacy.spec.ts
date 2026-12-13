import { expect, test } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { installMocks } from "./support/mocks.mjs";

/**
 * A URL can carry a check-in code (`?token=`), an auth code (`?code=`), a
 * recovery token (a hash), or an email. None may reach PostHog: the SDK keeps
 * its identifier in page memory only, and `before_send` strips the query string
 * and hash from every URL field, including nested initial-session properties.
 *
 * The e2e suite normally skips PostHog through `navigator.webdriver`; this test
 * makes the page look like a real visitor, loads the public legal page with each
 * URL shape, and checks browser storage and every decoded request body.
 */
test("URL secrets never reach PostHog", async ({ page }) => {
  await installMocks(page, true);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => false });
  });

  const bodies: string[] = [];
  await page.route("https://us.i.posthog.com/**", async (route) => {
    if (route.request().method() === "POST") {
      const buffer = route.request().postDataBuffer();
      if (buffer) {
        try {
          bodies.push(gunzipSync(buffer).toString("utf8"));
        } catch {
          bodies.push(buffer.toString("utf8"));
        }
      }
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.route("https://us-assets.i.posthog.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" })
  );

  const cases = [
    { path: "/privacy?token=CHECKIN_SECRET_123", secret: "CHECKIN_SECRET_123" },
    { path: "/privacy?code=AUTH_CODE_456", secret: "AUTH_CODE_456" },
    // A query change forces a full navigation; the hash is in the first URL.
    { path: "/privacy?case=hash#checkin_note=HASH_SECRET_789", secret: "HASH_SECRET_789" },
    { path: "/privacy?email=student@example.org", secret: "student@example.org" },
  ];

  for (const { path, secret } of cases) {
    const before = bodies.length;
    await page.goto(path);

    // One pageview per load proves the SDK ran with this URL.
    await expect.poll(() => bodies.length, { timeout: 10_000 }).toBeGreaterThan(before);

    const stored = await page.evaluate(() =>
      JSON.stringify({ local: localStorage, session: sessionStorage, cookie: document.cookie })
    );
    expect(stored, `browser storage after ${path}`).not.toContain(secret);
    expect(stored, `browser storage after ${path}`).not.toContain("ph_");
    expect(bodies.join("\n"), `request bodies after ${path}`).not.toContain(secret);
  }

  // If a body was still compressed, the assertions above would see noise.
  expect(bodies.join("\n")).toContain("$pageview");
});
