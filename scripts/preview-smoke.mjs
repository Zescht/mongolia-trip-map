import { chromium } from "playwright";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true
});
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.goto("http://127.0.0.1:4173", { waitUntil: "domcontentloaded", timeout: 30_000 });
await page.locator("#loading-screen.done").waitFor({ timeout: 30_000 });
await page.waitForTimeout(600);
const result = await page.evaluate(() => ({
  countryLabels: document.querySelectorAll(".country-label").length,
  vectorPaths: document.querySelectorAll("#map svg path").length,
  dates: document.querySelectorAll(".day-button").length,
  distance: document.getElementById("trip-distance")?.textContent,
  landingMode: document.getElementById("app").classList.contains("journey-landing"),
  startVisible: getComputedStyle(document.getElementById("start-travel")).visibility === "visible",
  mastheadHidden: getComputedStyle(document.querySelector(".masthead")).visibility === "hidden",
  visibleRoutePaths: [...document.querySelectorAll(".route-line")]
    .filter(path => Number(path.getAttribute("stroke-opacity")) > 0).length
}));
if (result.countryLabels < 5) throw new Error("Bundled country labels did not render in production");
if (result.vectorPaths < 14) throw new Error("Basemap and route SVG vectors did not render in production");
if (result.dates !== 7) throw new Error(`Expected 7 dates, received ${result.dates}`);
if (!result.landingMode || !result.startVisible || !result.mastheadHidden) throw new Error("Production did not open in the cinematic landing state");
if (result.visibleRoutePaths) throw new Error("A route is visible before travel starts in production");
if (errors.length) throw new Error(`Production browser errors:\n${errors.join("\n")}`);
await page.screenshot({ path: "artifacts/production-preview.png", fullPage: true });
await browser.close();
console.log(JSON.stringify(result, null, 2));
