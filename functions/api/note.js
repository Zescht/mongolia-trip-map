import { editorAuthorized, editorRequired, json, routeId } from "../_utils.js";

function noteKey(route) {
  return `notes/${route}.json`;
}

function storageUnavailable() {
  return json({ error: "Shared note storage is not configured." }, 503);
}

export async function onRequestGet({ request, env }) {
  if (!env.TRIP_MEDIA) return storageUnavailable();
  const route = routeId(new URL(request.url).searchParams.get("route"));
  if (!route) return json({ error: "A valid route is required." }, 400);
  const object = await env.TRIP_MEDIA.get(noteKey(route));
  if (!object) return json({ note: null });
  try {
    const saved = await object.json();
    return json({ note: typeof saved.note === "string" ? saved.note : null, updatedAt: saved.updatedAt });
  } catch {
    return json({ note: null });
  }
}

export async function onRequestPut({ request, env }) {
  if (!env.TRIP_MEDIA) return storageUnavailable();
  if (!editorAuthorized(request, env)) return editorRequired();
  const route = routeId(new URL(request.url).searchParams.get("route"));
  if (!route) return json({ error: "A valid route is required." }, 400);
  let input;
  try {
    input = await request.json();
  } catch {
    return json({ error: "The note must be valid JSON." }, 400);
  }
  const note = String(input.note || "").trim();
  if (note.length > 20_000) return json({ error: "The note is too long." }, 413);
  const updatedAt = new Date().toISOString();
  await env.TRIP_MEDIA.put(noteKey(route), JSON.stringify({ note, updatedAt }), {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  return json({ note, updatedAt });
}
