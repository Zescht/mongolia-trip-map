import { chromium } from "playwright";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true
});
const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
const media = [];
let note = null;
let protectedWrites = 0;
const editorKey = "browser-cloud-test-key";

await context.route("**/api/**", async intercepted => {
  const request = intercepted.request();
  const url = new URL(request.url());
  const json = (body, status = 200) => intercepted.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body)
  });
  if (url.pathname === "/api/config") {
    return json({ cloudStorage: true, editorProtected: true, uploadLimitMb: 95 });
  }
  if (url.pathname === "/api/note" && request.method() === "GET") return json({ note });
  if (url.pathname === "/api/note" && request.method() === "PUT") {
    if (request.headers().authorization !== `Bearer ${editorKey}`) return json({ error: "Unauthorized" }, 401);
    protectedWrites += 1;
    note = request.postDataJSON().note;
    return json({ note });
  }
  if (url.pathname === "/api/media" && request.method() === "GET" && url.searchParams.has("id")) {
    return intercepted.fulfill({ status: 200, contentType: "image/png", body: Buffer.from([137, 80, 78, 71]) });
  }
  if (url.pathname === "/api/media" && request.method() === "GET") return json({ items: media });
  if (url.pathname === "/api/media" && request.method() === "PUT") {
    if (request.headers().authorization !== `Bearer ${editorKey}`) return json({ error: "Unauthorized" }, 401);
    protectedWrites += 1;
    const route = url.searchParams.get("route");
    const item = {
      id: `media/${route}/cloud-test.png`,
      name: url.searchParams.get("name"),
      type: request.headers()["content-type"],
      size: request.postDataBuffer()?.byteLength || 0,
      createdAt: Date.now(),
      url: `/api/media?route=${encodeURIComponent(route)}&id=${encodeURIComponent(`media/${route}/cloud-test.png`)}`
    };
    media.push(item);
    return json({ item }, 201);
  }
  return json({ error: "Unhandled mock request" }, 404);
});

const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("dialog", dialog => dialog.accept(editorKey));
await page.goto("http://127.0.0.1:5173", { waitUntil: "domcontentloaded", timeout: 30_000 });
await page.waitForFunction(() => window.__tripJournal?.state?.backend?.cloudStorage === true, null, { timeout: 30_000 });
await page.evaluate(() => { window.__tripJournal.state.routes[0].layer.fire("click"); });
await page.locator("#detail-panel.open").waitFor();
if (!(await page.locator("#upload-note").textContent()).includes("Shared with everyone")) {
  throw new Error("The UI did not report shared cloud storage");
}

await page.locator("#edit-note-button").click();
await page.locator("#route-note-input").fill("Published from cloud mode");
await page.locator("#save-note").click();
await page.waitForFunction(() => document.getElementById("route-note").textContent === "Published from cloud mode");

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
await page.locator("#media-upload").setInputFiles({ name: "shared-road.png", mimeType: "image/png", buffer: png });
await page.locator('.media-item[title="shared-road.png"] img').waitFor();

if (note !== "Published from cloud mode") throw new Error("Cloud note adapter did not publish the note");
if (media.length !== 1) throw new Error("Cloud media adapter did not publish the image");
if (protectedWrites !== 2) throw new Error(`Expected two protected writes, received ${protectedWrites}`);
if (errors.length) throw new Error(`Cloud browser errors:\n${errors.join("\n")}`);

await browser.close();
console.log(JSON.stringify({ cloudDetected: true, editorPrompt: true, sharedNote: true, sharedMediaPreview: true }, null, 2));
