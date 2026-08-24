import {
  editorAuthorized,
  editorRequired,
  json,
  mediaPrefix,
  publicMediaItem,
  routeId
} from "../_utils.js";

const MAX_UPLOAD_BYTES = 95 * 1024 * 1024;

function storageUnavailable() {
  return json({ error: "Shared media storage is not configured." }, 503);
}

function mediaType(request) {
  return (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
}

export async function onRequestGet({ request, env }) {
  if (!env.TRIP_MEDIA) return storageUnavailable();
  const url = new URL(request.url);
  const route = routeId(url.searchParams.get("route"));
  if (!route) return json({ error: "A valid route is required." }, 400);
  const prefix = mediaPrefix(route);
  const id = url.searchParams.get("id");

  if (id) {
    if (!id.startsWith(prefix)) return json({ error: "Invalid media identifier." }, 400);
    const object = await env.TRIP_MEDIA.get(id);
    if (!object) return json({ error: "Media was not found." }, 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "public, max-age=3600");
    headers.set("x-content-type-options", "nosniff");
    return new Response(object.body, { headers });
  }

  const listing = await env.TRIP_MEDIA.list({
    prefix,
    limit: 500,
    include: ["httpMetadata", "customMetadata"]
  });
  return json({
    items: listing.objects
      .map(object => publicMediaItem(route, object, url.origin))
      .sort((a, b) => a.createdAt - b.createdAt),
    truncated: listing.truncated
  });
}

export async function onRequestPut({ request, env }) {
  if (!env.TRIP_MEDIA) return storageUnavailable();
  if (!editorAuthorized(request, env)) return editorRequired();
  const url = new URL(request.url);
  const route = routeId(url.searchParams.get("route"));
  const originalName = String(url.searchParams.get("name") || "upload").slice(0, 180);
  const contentType = mediaType(request);
  const contentLength = Number(request.headers.get("content-length"));
  if (!route) return json({ error: "A valid route is required." }, 400);
  if (!contentType.startsWith("image/") && !contentType.startsWith("video/")) {
    return json({ error: "Only image and video uploads are accepted." }, 415);
  }
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES) {
    return json({ error: "The maximum upload size is 95 MB per file." }, 413);
  }
  if (!request.body) return json({ error: "The upload is empty." }, 400);

  const safeName = originalName.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "media";
  const createdAt = Date.now();
  const key = `${mediaPrefix(route)}${createdAt}-${crypto.randomUUID()}-${safeName}`;
  await env.TRIP_MEDIA.put(key, request.body, {
    httpMetadata: { contentType },
    customMetadata: { originalName, createdAt: String(createdAt) }
  });
  const object = await env.TRIP_MEDIA.head(key);
  return json({ item: publicMediaItem(route, object, url.origin) }, 201);
}

export async function onRequestDelete({ request, env }) {
  if (!env.TRIP_MEDIA) return storageUnavailable();
  if (!editorAuthorized(request, env)) return editorRequired();
  const url = new URL(request.url);
  const route = routeId(url.searchParams.get("route"));
  const id = url.searchParams.get("id") || "";
  if (!route || !id.startsWith(mediaPrefix(route))) return json({ error: "Invalid media identifier." }, 400);
  await env.TRIP_MEDIA.delete(id);
  return json({ deleted: true });
}
