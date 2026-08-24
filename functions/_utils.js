export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}

export function routeId(value) {
  const decoded = String(value || "").trim();
  if (!decoded || decoded.length > 120 || !/^[\p{L}\p{N} ._-]+$/u.test(decoded)) return null;
  return decoded;
}

export function editorAuthorized(request, env) {
  const expected = String(env.ADMIN_EDITOR_KEY || "");
  const header = request.headers.get("authorization") || "";
  const actual = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!expected || actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}

export function editorRequired() {
  return json({ error: "A valid editor key is required." }, 401, {
    "www-authenticate": 'Bearer realm="Mongolia trip editor"'
  });
}

export function mediaPrefix(route) {
  return `media/${route}/`;
}

export function publicMediaItem(route, object, origin) {
  return {
    id: object.key,
    name: object.customMetadata?.originalName || object.key.split("/").pop(),
    type: object.httpMetadata?.contentType || "application/octet-stream",
    size: object.size,
    createdAt: Number(object.customMetadata?.createdAt || object.uploaded?.getTime?.() || Date.now()),
    url: `${origin}/api/media?route=${encodeURIComponent(route)}&id=${encodeURIComponent(object.key)}`
  };
}
