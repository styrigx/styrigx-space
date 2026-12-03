import { ok } from '../lib/http.js';
export async function onRequest(context) {
  const cf = context.request.cf || {};
  return ok({
    city: cf.city || null,
    latitude: cf.latitude || null,
    longitude: cf.longitude || null,
    timezone: cf.timezone || null,
  });
}
