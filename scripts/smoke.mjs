import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

await mkdir("artifacts", { recursive: true });
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true
});

const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
const page = await context.newPage();
const errors = [];
page.on("console", message => {
  const text = message.text();
  const expectedResourceFailure = text.startsWith("Failed to load resource:");
  if (message.type() === "error" && !expectedResourceFailure) errors.push(text);
});
page.on("pageerror", error => errors.push(error.message));

await page.goto("http://127.0.0.1:5173", { waitUntil: "domcontentloaded", timeout: 30_000 });
try {
  await page.waitForFunction(() => window.__tripJournal?.state?.routes?.length === 13, null, { timeout: 30_000 });
} catch (error) {
  throw new Error(`${error.message}\nBrowser errors:\n${errors.join("\n")}`);
}
await page.locator("#loading-screen.done").waitFor({ timeout: 30_000 });
await page.waitForTimeout(600);

const landing = await page.evaluate(() => ({
  landingMode: document.getElementById("app").classList.contains("journey-landing"),
  tiltedMode: document.getElementById("app").classList.contains("journey-tilted"),
  journeyStarted: window.__tripJournal.state.journeyStarted,
  visibleDays: window.__tripJournal.state.days.filter(day => day.layer.getLayers().some(layer => layer.options.opacity > 0)).length,
  visibleCallouts: window.__tripJournal.state.days.filter(day => day.callout?.options.opacity > 0).length,
  startVisible: getComputedStyle(document.getElementById("start-travel")).visibility === "visible",
  mastheadHidden: getComputedStyle(document.querySelector(".masthead")).visibility === "hidden",
  introHidden: getComputedStyle(document.querySelector(".intro-card")).visibility === "hidden",
  railHidden: getComputedStyle(document.querySelector(".day-rail")).visibility === "hidden"
}));
if (!landing.landingMode || landing.journeyStarted || landing.tiltedMode) throw new Error("The map did not initialise in its flat journey landing state");
if (landing.visibleDays || landing.visibleCallouts) throw new Error("A route or day tag is visible before travel starts");
if (!landing.startVisible || !landing.mastheadHidden || !landing.introHidden || !landing.railHidden) throw new Error("The cinematic landing UI is not isolated to the Start travel button");
await page.screenshot({ path: "artifacts/journey-landing.png", fullPage: true });

await page.locator("#start-travel").click();
await page.waitForFunction(() => window.__tripJournal.state.journeyVehicle
  && [...document.querySelectorAll(".route-line")].some(path => path.style.strokeDasharray), null, { timeout: 8_000 });
const vehicleStart = await page.locator(".journey-vehicle-icon").boundingBox();
await page.waitForTimeout(1_000);
const vehicleLater = await page.locator(".journey-vehicle-icon").boundingBox();
const drawingInProgress = await page.evaluate(() => ({
  journeyAnimating: window.__tripJournal.state.journeyAnimating,
  vehiclePresent: Boolean(window.__tripJournal.state.journeyVehicle),
  dashedPaths: [...document.querySelectorAll(".route-line")].filter(path => path.style.strokeDasharray).length,
  tiltedMode: document.getElementById("app").classList.contains("journey-tilted"),
  mapTransform: getComputedStyle(document.querySelector(".map-perspective-scene")).transform
}));
const vehicleTravel = vehicleStart && vehicleLater ? Math.hypot(vehicleLater.x - vehicleStart.x, vehicleLater.y - vehicleStart.y) : 0;
if (!drawingInProgress.journeyAnimating || !drawingInProgress.vehiclePresent || !drawingInProgress.dashedPaths
  || !drawingInProgress.tiltedMode || drawingInProgress.mapTransform === "none" || vehicleTravel < 1) {
  throw new Error("Day 1 and its placeholder vehicle did not progressively move across the map");
}
await page.waitForFunction(() => document.getElementById("app").dataset.journeyAnimation === "complete", null, { timeout: 28_000 });
await page.waitForTimeout(250);
const firstDayJourney = await page.evaluate(() => {
  const state = window.__tripJournal.state;
  const visibleDays = state.days.filter(day => day.layer.getLayers().some(layer => layer.options.opacity > 0));
  return {
    firstDay: state.days[0].dayKey,
    activeDay: state.activeDay,
    visibleDayKeys: visibleDays.map(day => day.dayKey),
    visibleCallouts: state.days.filter(day => day.callout?.options.opacity > 0).map(day => day.dayKey),
    startHidden: getComputedStyle(document.getElementById("start-travel")).visibility === "hidden",
    vehicleAtFinish: Boolean(state.journeyVehicle && document.querySelector(".journey-vehicle")),
    tiltedMode: document.getElementById("app").classList.contains("journey-tilted")
  };
});
if (firstDayJourney.visibleDayKeys.join(",") !== firstDayJourney.firstDay) throw new Error("The opening animation revealed more than Day 1");
if (firstDayJourney.visibleCallouts.join(",") !== firstDayJourney.firstDay) throw new Error("The opening animation revealed the wrong day tag");
if (firstDayJourney.activeDay !== firstDayJourney.firstDay || !firstDayJourney.startHidden
  || !firstDayJourney.vehicleAtFinish || !firstDayJourney.tiltedMode) throw new Error("The Day 1 animation did not finish in the expected state");
await page.screenshot({ path: "artifacts/day-one-drawn.png", fullPage: true });

await page.evaluate(() => window.__tripJournal.showFullJournal());
await page.waitForTimeout(150);
await page.screenshot({ path: "artifacts/mvp-landing.png", fullPage: true });

const summary = await page.evaluate(() => ({
  routes: window.__tripJournal.state.routes.length,
  days: window.__tripJournal.state.days.length,
  points: window.__tripJournal.state.routes.reduce((total, route) => total + route.points.length, 0),
  distance: window.__tripJournal.state.routes.reduce((total, route) => total + route.stats.distance, 0),
  connectorCount: window.__tripJournal.state.routes.filter(route => route.isConnector).length,
  solidConnectors: window.__tripJournal.state.routes.filter(route => route.isConnector && route.displayLayers.every(layer => !layer.options.dashArray)).length,
  builtInPictures: window.__tripJournal.state.days.reduce((total, day) => total + day.builtInMedia.length, 0),
  minimumPicturesPerDay: Math.min(...window.__tripJournal.state.days.map(day => day.builtInMedia.length)),
  offlineBasemapLabels: document.querySelectorAll(".country-label").length,
  vectorPaths: document.querySelectorAll("#map svg path").length,
  dayCallouts: document.querySelectorAll(".day-callout").length,
  shared09Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "09.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "09.07|12.07" && layer.options.offset < 0).length,
  shared12Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "12.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "09.07|12.07" && layer.options.offset > 0).length,
  shared13Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "13.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "13.07|16.07" && layer.options.offset < 0).length,
  shared16Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "16.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "13.07|16.07" && layer.options.offset > 0).length,
  shared1216Day12Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "12.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "12.07|16.07" && layer.options.offset < 0).length,
  shared1216Day16Pieces: window.__tripJournal.state.days.find(day => day.dayKey === "16.07").layer.getLayers().filter(layer => layer.options.sharedPairKey === "12.07|16.07" && layer.options.offset > 0).length,
  touchingHalfStrokes: window.__tripJournal.state.days
    .flatMap(day => day.layer.getLayers().filter(layer => layer.options.sharedCorridor))
    .every(layer => Math.abs(layer.options.offset) * 2 < layer.options.weight)
}));

if (summary.builtInPictures !== 40) throw new Error(`Expected 40 supplied pictures, received ${summary.builtInPictures}`);
if (summary.minimumPicturesPerDay < 5) throw new Error("At least one day has fewer than five supplied pictures");
if (summary.solidConnectors !== summary.connectorCount) throw new Error("At least one connector is still styled as a dashed line");
if (summary.offlineBasemapLabels < 5) throw new Error("The bundled offline basemap labels did not render");
if (summary.vectorPaths < 14) throw new Error("The bundled map and routes did not render as SVG vectors");
if (summary.dayCallouts !== summary.days) throw new Error("Every trip day should have a placeholder callout");
if (!summary.shared09Pieces || !summary.shared12Pieces) throw new Error("The 09.07/12.07 shared corridor was not split into both day colours");
if (!summary.shared13Pieces || !summary.shared16Pieces) throw new Error("The 13.07/16.07 shared corridor was not split into both day colours");
if (!summary.shared1216Day12Pieces || !summary.shared1216Day16Pieces) throw new Error("The 12.07/16.07 shared corridor was not split into both day colours");
if (!summary.touchingHalfStrokes) throw new Error("The shared route colours do not meet at the centre of one stroke");

const zoomSmoothing = await page.evaluate(() => new Promise(resolve => {
  const map = window.__tripJournal.map;
  const pairs = [["09.07", "12.07"], ["13.07", "16.07"], ["12.07", "16.07"]];
  const sharedLayers = (dayKey, pairKey) => window.__tripJournal.state.days.find(day => day.dayKey === dayKey).layer
    .getLayers().filter(layer => layer.options.sharedPairKey === pairKey);
  const sourcePoints = pairs.reduce((total, [firstDay, secondDay]) =>
    total + sharedLayers(firstDay, `${firstDay}|${secondDay}`).reduce((dayTotal, layer) => dayTotal + layer.options.sharedSourcePoints.length, 0), 0
  );
  map.once("zoomend", () => {
    const results = pairs.map(([firstDay, secondDay]) => {
      const pairKey = `${firstDay}|${secondDay}`;
      const firstCounts = sharedLayers(firstDay, pairKey).map(layer => layer.getLatLngs().length);
      const secondCounts = sharedLayers(secondDay, pairKey).map(layer => layer.getLatLngs().length);
      return { renderedPoints: firstCounts.reduce((total, count) => total + count, 0), matching: firstCounts.join(",") === secondCounts.join(",") };
    });
    resolve({
      sourcePoints,
      renderedPoints: results.reduce((total, result) => total + result.renderedPoints, 0),
      matchingHalves: results.every(result => result.matching)
    });
  });
  map.setZoom(3);
}));
if (zoomSmoothing.renderedPoints >= zoomSmoothing.sourcePoints) throw new Error("The shared corridor was not simplified at distant zoom");
if (!zoomSmoothing.matchingHalves) throw new Error("The two shared-route halves use different distant-zoom geometry");

const wholeDayHover = await page.evaluate(() => {
  const day = window.__tripJournal.state.days.find(item => item.dayKey === "09.07");
  const hoveredLeg = day.layer.getLayers()[0];
  hoveredLeg.fire("mouseover", {}, true);
  const boldPieces = day.layer.getLayers().filter(layer => layer.options.weight > (layer.options.sharedCorridor ? 4 : 4.5)).length;
  const totalPieces = day.layer.getLayers().length;
  hoveredLeg.fire("mouseout", {}, true);
  return { boldPieces, totalPieces };
});
if (wholeDayHover.boldPieces !== wholeDayHover.totalPieces) throw new Error("Hovering one leg did not emphasize the entire day route");

await page.locator("#explore-button").click();
await page.evaluate(() => { window.__tripJournal.state.routes.find(route => route.dayKey === "12.07").displayLayers[0].fire("click", {}, true); });
await page.locator("#detail-panel.open").waitFor();
const dailySelection = await page.evaluate(() => ({
  sourceFiles: window.__tripJournal.state.selectedRoute.routes.length,
  connectorFiles: window.__tripJournal.state.selectedRoute.connectorCount,
  panelDistance: document.querySelector("#metric-grid .metric b")?.textContent,
  expectedDistance: `${window.__tripJournal.state.selectedRoute.stats.distance.toLocaleString("en-GB", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`
}));
if (dailySelection.sourceFiles !== 3 || dailySelection.connectorFiles !== 1) throw new Error("A split day was not selected as one combined day");
if (dailySelection.panelDistance !== dailySelection.expectedDistance) throw new Error("The panel does not show the combined daily distance");
await page.locator("#edit-note-button").click();
await page.locator("#route-note-input").fill("Smoke-test field note");
await page.locator("#save-note").click();
if ((await page.locator("#route-note").textContent()) !== "Smoke-test field note") throw new Error("Field note did not save");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
await page.locator("#media-upload").setInputFiles({ name: "test-road.png", mimeType: "image/png", buffer: png });
await page.locator('.media-item img[alt="test-road.png"]').waitFor();

await page.locator("#see-more-button").click();
await page.locator("#data-modal:not([hidden])").waitFor();
const tableRows = await page.locator("#data-table-body tr").count();
if (tableRows !== 100) throw new Error(`Expected 100 point rows, received ${tableRows}`);
const downloadCount = await page.locator("#download-gpx-list a").count();
if (downloadCount !== 3) throw new Error(`Expected 3 GPX downloads for the selected day, received ${downloadCount}`);
await page.locator("#modal-close").click();
await page.screenshot({ path: "artifacts/mvp-desktop.png", fullPage: true });

await page.setViewportSize({ width: 390, height: 844 });
await page.locator("#panel-close").click();
await page.waitForFunction(() => !document.getElementById("detail-panel").classList.contains("open"));
const closeReset = await page.evaluate(() => ({
  activeDay: window.__tripJournal.state.activeDay,
  fullJourneyActive: document.querySelector('[data-day="all"]').classList.contains("active"),
  restoredRoutes: window.__tripJournal.state.days.filter(day => day.layer.getLayers().every(layer => layer.options.opacity === .92)).length,
  restoredCallouts: window.__tripJournal.state.days.filter(day => day.callout.options.opacity === 1).length
}));
if (closeReset.activeDay !== "all" || !closeReset.fullJourneyActive) throw new Error("Closing the panel did not restore the full-journey selection");
if (closeReset.restoredRoutes !== summary.days) throw new Error("Closing the panel left routes faded");
if (closeReset.restoredCallouts !== summary.days) throw new Error("Closing the panel left day callouts faded");
await page.locator(".brand").click();
await page.waitForFunction(() => !document.getElementById("detail-panel").classList.contains("open"));
await page.waitForTimeout(2600);
await page.screenshot({ path: "artifacts/mvp-mobile.png", fullPage: true });

await browser.close();
if (errors.length) throw new Error(`Browser errors:\n${errors.join("\n")}`);
console.log(JSON.stringify({ landing, drawingInProgress, vehicleTravel, firstDayJourney, ...summary, ...zoomSmoothing, ...wholeDayHover, ...dailySelection, ...closeReset, tableRows, downloadCount, screenshots: 5 }, null, 2));
