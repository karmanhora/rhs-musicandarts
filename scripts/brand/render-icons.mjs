#!/usr/bin/env node
/**
 * Renders the PNG app icons from `public/logo.svg` using a real browser.
 *
 *   node scripts/brand/render-icons.mjs
 *
 * Why a real browser: `public/logo.svg` is the single source of truth for the
 * mark, so the PNGs you install to a home screen must be a render *of that
 * file* rather than a second drawing that slowly drifts out of sync. This uses
 * the Playwright test harness that is already a dev dependency to drive the
 * system Chrome/Edge, so there is no image-rasterizer dependency.
 *
 * The variants the manifest and iOS need:
 *   badge     the rounded badge on transparency (purpose "any")
 *   full      the green square, no rounding — iOS masks apple-touch-icon itself
 *   maskable  full bleed, glyph pulled inside the 80% safe circle (Android)
 *
 * The iOS app icon is also rendered here so it never drifts from the web mark.
 * It is opaque because App Store Connect rejects app icons with alpha.
 *
 * When the real artwork arrives, replace `public/logo.svg` and re-run this. If
 * the new mark is not a full-bleed square, adjust `svgFor()` below — nothing
 * else needs to change.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const svgPath = join(root, "public", "logo.svg");
const publicDir = join(root, "public");
const iosAppIconDir = join(root, "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset");

/** Rounding of the shipped badge, and the glyph scale inside the Android safe zone. */
const BADGE_RADIUS = 112;
const MASKABLE_SCALE = 0.72;

const TARGETS = [
  { file: "apple-touch-icon.png", size: 180, mode: "full", opaque: true },
  { file: "icon-192.png", size: 192, mode: "badge" },
  { file: "icon-512.png", size: 512, mode: "badge" },
  { file: "icon-maskable-192.png", size: 192, mode: "maskable" },
  { file: "icon-maskable-512.png", size: 512, mode: "maskable" },
  { file: "AppIcon-512@2x.png", size: 1024, mode: "full", dir: iosAppIconDir, opaque: true },
];

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

function findChrome() {
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      "No Chrome/Edge found. Set CHROME_PATH to a Chromium binary, or re-export the PNGs by hand.",
    );
  }
  return found;
}

/** The SVG for a target, with the two edits the variants need. Asserted, so a
 *  change to logo.svg that breaks the substitution fails loudly here. */
function svgFor(mode) {
  const svg = readFileSync(svgPath, "utf8");
  if (mode === "badge") return svg;

  const squared = svg.replace(`rx="${BADGE_RADIUS}"`, 'rx="0"');
  if (squared === svg) {
    throw new Error(`logo.svg no longer has rx="${BADGE_RADIUS}" on the badge — update BADGE_RADIUS.`);
  }
  if (mode === "full") return squared;

  const scaled = squared.replace(
    'id="mark" transform="translate(-4,-14)"',
    `id="mark" transform="translate(256 256) scale(${MASKABLE_SCALE}) translate(-256 -256) translate(-4,-14)"`,
  );
  if (scaled === squared) {
    throw new Error("logo.svg no longer has the expected #mark transform — update svgFor().");
  }
  return scaled;
}

function htmlFor(mode, opaque) {
  return `<!doctype html>
<meta charset="utf-8">
<title>icon</title>
<style>
  html, body { margin: 0; padding: 0; background: ${opaque ? "#173b28" : "transparent"}; }
  svg { display: block; width: 100vw; height: 100vh; }
</style>
${svgFor(mode)}
`;
}

async function render(browser, htmlPath, outPath, size, opaque) {
  // A `--window-size=180` command-line screenshot silently renders the page at
  // 500px and crops a gutter into the PNG — the black sliver on the left of the
  // installed icon. A real page at the target viewport captures every edge.
  const page = await browser.newPage({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  try {
    await page.goto(pathToFileURL(htmlPath).href);
    await page.screenshot({ path: outPath, omitBackground: !opaque });
  } finally {
    await page.close();
  }
  const bytes = statSync(outPath).size;
  if (bytes === 0) throw new Error(`${outPath} is empty — the render produced nothing.`);
  return bytes;
}

/** PNG stores the dimensions and colour type in IHDR (bytes 16–25). */
function pngInfo(file) {
  const buf = readFileSync(file);
  const sig = buf.subarray(0, 8).toString("hex");
  if (sig !== "89504e470d0a1a0a") throw new Error(`${file} is not a PNG.`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    // 2 = truecolour (RGB), 6 = truecolour with alpha (RGBA).
    colorType: buf.readUInt8(25),
  };
}

const requested = new Set(process.argv.slice(2));
const targets = requested.size
  ? TARGETS.filter((target) => requested.has(target.file))
  : TARGETS;
if (targets.length === 0) {
  throw new Error(`No icon target matched: ${[...requested].join(", ")}`);
}

const chrome = findChrome();
const workDir = mkdtempSync(join(tmpdir(), "rhs-icons-"));
const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ["--hide-scrollbars", "--no-first-run", "--no-default-browser-check"],
});

try {
  for (const target of targets) {
    const htmlPath = join(workDir, `${target.mode}-${target.size}.html`);
    const outPath = join(target.dir ?? publicDir, target.file);
    writeFileSync(htmlPath, htmlFor(target.mode, target.opaque));
    const bytes = await render(browser, htmlPath, outPath, target.size, target.opaque);
    const { width, height, colorType } = pngInfo(outPath);
    if (width !== target.size || height !== target.size) {
      throw new Error(`${target.file} came out ${width}x${height}, expected ${target.size}x${target.size}.`);
    }
    if (target.opaque && colorType !== 2) {
      throw new Error(`${target.file} has a PNG alpha channel; installed icons must be opaque RGB.`);
    }
    console.log(`  ${target.file.padEnd(24)} ${width}x${height}  ${target.mode.padEnd(8)} ${bytes} bytes`);
  }
  console.log(`\n${targets.length} icon${targets.length === 1 ? "" : "s"} rendered from public/logo.svg with ${chrome}`);
} finally {
  await browser.close();
  rmSync(workDir, { recursive: true, force: true });
}
