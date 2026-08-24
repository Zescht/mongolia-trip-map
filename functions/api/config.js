import { json } from "../_utils.js";

export function onRequestGet({ env }) {
  return json({
    cloudStorage: Boolean(env.TRIP_MEDIA),
    editorProtected: Boolean(env.ADMIN_EDITOR_KEY),
    uploadLimitMb: 95
  });
}
