import { onRequestGet as getConfig } from "../functions/api/config.js";
import {
  onRequestDelete as deleteMedia,
  onRequestGet as getMedia,
  onRequestPut as putMedia
} from "../functions/api/media.js";
import { onRequestGet as getNote, onRequestPut as putNote } from "../functions/api/note.js";

class MemoryR2 {
  constructor() {
    this.objects = new Map();
  }

  async put(key, body, options = {}) {
    const bytes = body instanceof Uint8Array
      ? body
      : new Uint8Array(await new Response(body).arrayBuffer());
    this.objects.set(key, {
      key,
      bytes,
      size: bytes.byteLength,
      uploaded: new Date(),
      httpMetadata: options.httpMetadata || {},
      customMetadata: options.customMetadata || {}
    });
  }

  object(record, includeBody = true) {
    if (!record) return null;
    return {
      key: record.key,
      size: record.size,
      uploaded: record.uploaded,
      httpMetadata: record.httpMetadata,
      customMetadata: record.customMetadata,
      httpEtag: '"memory-etag"',
      body: includeBody ? record.bytes : undefined,
      writeHttpMetadata(headers) {
        if (record.httpMetadata.contentType) headers.set("content-type", record.httpMetadata.contentType);
      },
      async json() {
        return JSON.parse(new TextDecoder().decode(record.bytes));
      }
    };
  }

  async get(key) { return this.object(this.objects.get(key)); }
  async head(key) { return this.object(this.objects.get(key), false); }
  async delete(key) { this.objects.delete(key); }
  async list({ prefix = "" }) {
    return {
      objects: [...this.objects.values()].filter(item => item.key.startsWith(prefix)).map(item => this.object(item, false)),
      truncated: false
    };
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const env = { TRIP_MEDIA: new MemoryR2(), ADMIN_EDITOR_KEY: "correct-horse-battery-staple" };
const origin = "https://trip.example";
const route = "08.07";

const config = await getConfig({ env });
assert(config.status === 200 && (await config.json()).cloudStorage, "Cloud configuration was not detected");

const rejected = await putMedia({
  env,
  request: new Request(`${origin}/api/media?route=${route}&name=road.jpg`, {
    method: "PUT",
    headers: { "content-type": "image/jpeg" },
    body: new Uint8Array([1, 2, 3])
  })
});
assert(rejected.status === 401, "An unauthenticated media upload was accepted");

const auth = { authorization: `Bearer ${env.ADMIN_EDITOR_KEY}` };
const notePut = await putNote({
  env,
  request: new Request(`${origin}/api/note?route=${route}`, {
    method: "PUT",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ note: "A shared field note" })
  })
});
assert(notePut.status === 200, "An authenticated note could not be stored");
const noteResult = await (await getNote({ env, request: new Request(`${origin}/api/note?route=${route}`) })).json();
assert(noteResult.note === "A shared field note", "The stored note could not be read publicly");

const upload = await putMedia({
  env,
  request: new Request(`${origin}/api/media?route=${route}&name=road.jpg`, {
    method: "PUT",
    headers: { ...auth, "content-type": "image/jpeg" },
    body: new Uint8Array([10, 20, 30, 40])
  })
});
assert(upload.status === 201, `Authenticated upload failed with ${upload.status}`);
const uploaded = (await upload.json()).item;
const listing = await (await getMedia({ env, request: new Request(`${origin}/api/media?route=${route}`) })).json();
assert(listing.items.length === 1 && listing.items[0].name === "road.jpg", "Public media listing is incorrect");

const download = await getMedia({
  env,
  request: new Request(`${origin}/api/media?route=${route}&id=${encodeURIComponent(uploaded.id)}`)
});
assert(download.status === 200 && download.headers.get("content-type") === "image/jpeg", "Public media download failed");
assert((await download.arrayBuffer()).byteLength === 4, "Downloaded media content differs from upload");

const removed = await deleteMedia({
  env,
  request: new Request(`${origin}/api/media?route=${route}&id=${encodeURIComponent(uploaded.id)}`, {
    method: "DELETE",
    headers: auth
  })
});
assert(removed.status === 200, "Authenticated media deletion failed");
const afterDelete = await (await getMedia({ env, request: new Request(`${origin}/api/media?route=${route}`) })).json();
assert(afterDelete.items.length === 0, "Deleted media is still listed");

console.log(JSON.stringify({ protectedUploads: true, sharedNotes: true, publicGallery: true, mediaDeletion: true }, null, 2));
