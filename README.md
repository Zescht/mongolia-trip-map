# Across Mongolia — interactive trip journal

An account-free local MVP that turns the supplied GPX recordings into a clickable, day-colored map journal. The detailed design uses OpenStreetMap tiles when available. Country boundaries and regional labels are also bundled from Natural Earth through `world-atlas` as an automatic fallback, so blocked external tile requests never leave the map blank.

## Run it locally

Requirements: Node.js 20.19+ or 22.12+.

```powershell
npm.cmd install
npm.cmd run dev
```

Open the local address printed by Vite (normally `http://localhost:5173`). Create a production build with:

```powershell
npm.cmd run build
```

The deployable site is written to `dist/`.

## How trip data is organized

- Every `.gpx` file inside `gpx/` is discovered automatically during development and production builds.
- A leading `DD.MM` groups a file into a travel day.
- Files named `DD.MM - 1`, `DD.MM - 2`, and so on are combined into one selectable day. Clicking any of their lines opens the full daily summary.
- A filename containing `connector` is included as a solid part of its date. Connector files can omit timestamps; their distance, elevation, points, and geometry still contribute to the daily totals.
- Default story text lives in `src/content.js`. A note edited in the interface is saved for that particular recording in the current browser.
- Supported images and videos placed in `Picture/` are bundled into the site and distributed evenly across travel days using a stable seeded shuffle. These built-in files are visible to every visitor and cannot be deleted from the browser editor.

## Current upload behavior

The upload control accepts images and videos and persists previews in IndexedDB while the site runs without a cloud account. This lets the complete editor flow be tested without exposing credentials or creating a third-party account. Browser-local notes and media are not visible to friends on another device.

The shared-storage implementation is already included in `functions/api/`. When an R2 binding is present, the app detects it automatically and switches to public gallery data and shared per-leg notes. Uploads, edits, and deletions require a private `ADMIN_EDITOR_KEY`; public visitors can only read. The key is entered at editing time, kept for the browser session, and never included in the built application.

The production design is Cloudflare Pages for the application and Cloudflare R2 Standard for media. Pages supports the generated static application; R2's current free allowance is 10 GB-month of Standard storage, one million monthly write operations, ten million monthly read operations, and free egress. That comfortably covers the estimated 500 MB collection at ordinary friends-and-family traffic. Pages assets have a 25 MiB per-file limit, which is why videos should live in R2 rather than inside the application build.

Completing shared uploads requires explicit permission to create/configure a Cloudflare account. At that stage the included R2 binding and editor secret can be configured without changing the UI. No R2 credential is embedded in the browser. The current upload endpoint limits a single file to 95 MB, under the free Workers request limit; larger source videos should be compressed before upload.

### Deployment checklist (after account authorization)

1. Create the `mongolia-trip-media` R2 Standard bucket.
2. Configure the `TRIP_MEDIA` binding already declared in `wrangler.toml`.
3. Set a long random `ADMIN_EDITOR_KEY` secret.
4. Build with `npm.cmd run build` and deploy the Pages project.
5. Run one authenticated upload and confirm it appears in a fresh public browser session.

Official references:

- https://developers.cloudflare.com/pages/platform/limits/
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/r2/objects/upload-objects/
- https://developers.cloudflare.com/r2/buckets/cors/

## Verification

With the development server running, `npm.cmd test` checks both storage modes. The Functions test exercises protected uploads, public gallery reads, shared notes, and deletion against an in-memory R2 implementation. The first browser test runs the real local interface in headless Chrome and checks GPX loading, date/connector grouping, a clickable route, note editing, image upload preview, and the complete paginated point-data view. A second browser test mocks the configured API and verifies cloud detection, editor-key protection, shared notes, and a shared media preview. Screenshots are written to `artifacts/`.

Security headers for the Pages deployment live in `public/_headers`. The official Wrangler CLI was deliberately not retained as a dependency because the versions available during development had active npm security advisories. The application dependency audit is clean; deployment can use a subsequently patched Wrangler release or Cloudflare's dashboard/Git integration.
