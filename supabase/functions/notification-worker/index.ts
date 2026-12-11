import { createECDH, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import webPush from "npm:web-push@3.6.7";

type Claim = { id: string; claim_id: string };
type Delivery = {
  endpoint: string;
  keys: { auth: string; p256dh: string };
  title: string;
  body: string;
  date?: string;
  expiresAt: string;
};

const invocationSecret = Deno.env.get("NOTIFICATION_WORKER_SECRET") ?? "";
const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const vapidDetails = {
  subject: Deno.env.get("VAPID_SUBJECT") ?? "",
  publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
  privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
};

function configured() {
  if (invocationSecret.length < 32 || !supabaseUrl || !serviceKey) return false;
  try {
    webPush.setVapidDetails(vapidDetails.subject, vapidDetails.publicKey, vapidDetails.privateKey);
    const key = createECDH("prime256v1");
    key.setPrivateKey(Buffer.from(vapidDetails.privateKey, "base64url"));
    return key.getPublicKey().toString("base64url") === vapidDetails.publicKey;
  } catch {
    return false;
  }
}

const ready = configured();

async function rpc<T>(name: string, payload: object): Promise<T> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: serviceKey!,
      Authorization: `Bearer ${serviceKey!}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("notification RPC failed");
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

function allowedEndpoint(endpoint: string): URL | null {
  try {
    const url = new URL(endpoint);
    // Restrict both provider and API path; never follow a provider redirect.
    const allowed =
      (url.hostname === "fcm.googleapis.com" && /^\/(?:fcm\/send|wp)\/[^/]+$/.test(url.pathname)) ||
      (url.hostname === "updates.push.services.mozilla.com" && /^\/wpush\/v[12]\/[^/]+$/.test(url.pathname)) ||
      (url.hostname === "web.push.apple.com" && /^\/[^/]+$/.test(url.pathname)) ||
      (/^[a-z0-9-]+\.notify\.windows\.com$/.test(url.hostname) &&
        (/^\/w\/[^/]+$/.test(url.pathname) || (url.pathname === "/w/" && url.searchParams.has("token"))));
    if (allowed && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash) {
      return url;
    }
  } catch {
    // Treat malformed destinations like any other disallowed destination.
  }
  return null;
}

function retryDelay(header: string | null) {
  if (!header) return 0;
  const seconds = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
  // Delays at or beyond this work's validity window prevent any retry.
  return Number.isNaN(seconds) ? 0 : Math.min(300, Math.max(0, Math.ceil(seconds)));
}

async function send(id: string, delivery: Delivery): Promise<{ result: string; delay?: number }> {
  const endpoint = allowedEndpoint(delivery.endpoint);
  if (!endpoint) return { result: "destination_not_allowed" };

  const ttl = Math.floor((Date.parse(delivery.expiresAt) - Date.now()) / 1000);
  if (ttl < 1) return { result: "expired" };
  let request;
  try {
    const url = delivery.date ? `/daily?date=${encodeURIComponent(delivery.date)}` : "/daily";
    request = webPush.generateRequestDetails(
      { endpoint: endpoint.href, keys: delivery.keys },
      JSON.stringify({ title: delivery.title, body: delivery.body, url }),
      { TTL: ttl, contentEncoding: "aes128gcm", topic: id.replaceAll("-", ""), vapidDetails },
    );
  } catch {
    return { result: "invalid_payload" };
  }
  try {
    // Fetch computes the wire Content-Length from the encrypted bytes.
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    const response = await fetch(endpoint, {
      method: "POST",
      body: new Uint8Array(request.body),
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    const delay = retryDelay(response.headers.get("retry-after"));
    // Provider response bodies may contain endpoint material.
    void response.body?.cancel().catch(() => {});
    if (response.ok) return { result: "accepted" };
    if (response.status === 404 || response.status === 410) return { result: "invalid_subscription" };
    if (response.status === 429 || response.status === 503) return { result: "retryable_rejection", delay };
    if (response.status >= 500) return { result: "delivery_uncertain" };
    return { result: "provider_rejected" };
  } catch {
    return { result: "delivery_uncertain" };
  }
}

async function processClaim(claim: Claim) {
  const keys = { p_id: claim.id, p_claim: claim.claim_id };
  const delivery = await rpc<Delivery | null>("prepare_notification_send", keys);
  if (!delivery) return;
  const outcome = await send(claim.id, delivery);
  await rpc("finish_notification_send", {
    ...keys,
    p_result: outcome.result,
    p_retry_seconds: outcome.delay ?? 0,
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const supplied = Buffer.from(request.headers.get("Authorization") ?? "");
  const expected = Buffer.from(`Bearer ${invocationSecret}`);
  if (invocationSecret.length < 32 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return new Response(null, { status: 401 });
  }
  if (!ready) return new Response(null, { status: 503 });

  const stopAt = Date.now() + 30000;
  let incomplete = false;
  try {
    await rpc("enqueue_due_notifications", {});
  } catch {
    incomplete = true;
    console.error("Notification worker could not enqueue due rules.");
  }

  try {
    for (let batch = 0; batch < 8 && Date.now() < stopAt; batch++) {
      const claims = await rpc<Claim[]>("claim_notification_work", { p_limit: 8 });
      if (!claims.length) break;
      const results = await Promise.allSettled(claims.map(processClaim));
      if (results.some((result) => result.status === "rejected")) {
        incomplete = true;
        console.error("Notification worker could not process all claims in a batch.");
      }
    }
  } catch {
    incomplete = true;
    console.error("Notification worker could not claim queued work.");
  }
  return new Response(null, { status: incomplete ? 503 : 204 });
});
