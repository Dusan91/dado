import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { isIP } from "node:net";

const {
  SUPABASE_URL,
  SUPABASE_PUBLIC_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  PAIRING_ORIGIN = "http://localhost:5173",
  PAIRING_HOST = "127.0.0.1",
  PAIRING_PORT = "8787",
  PAIRING_TLS_CERT,
  PAIRING_TLS_KEY,
} = process.env;

if (!SUPABASE_URL || !SUPABASE_PUBLIC_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Set SUPABASE_URL, SUPABASE_PUBLIC_KEY and SUPABASE_SERVICE_ROLE_KEY");
}

const supabase = new URL(SUPABASE_URL);
const loopback = ["127.0.0.1", "[::1]", "::1", "localhost"];
if (supabase.protocol !== "https:" && !(supabase.protocol === "http:" && loopback.includes(supabase.hostname))) {
  throw new Error("SUPABASE_URL must use HTTPS outside local development");
}
if (Boolean(PAIRING_TLS_CERT) !== Boolean(PAIRING_TLS_KEY) || (!PAIRING_TLS_CERT && !loopback.includes(PAIRING_HOST))) {
  throw new Error("Set PAIRING_TLS_CERT and PAIRING_TLS_KEY to serve pairing outside loopback");
}

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const statuses = {
  invalid_code: 400,
  invalid_input: 400,
  unauthenticated: 401,
  forbidden: 403,
  conflict: 409,
  throttled: 429,
};

function send(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

async function readPairingRequest(request) {
  if (request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return null;
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 2048) return null;
    chunks.push(chunk);
  }

  try {
    const { challengeId, code, deviceName, requestId } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (![challengeId, requestId].every((id) => typeof id === "string" && uuid.test(id))) return null;
    if (![code, deviceName].every((text) => typeof text === "string" && text.isWellFormed() && !text.includes("\0"))) {
      return null;
    }
    return { challengeId, code, deviceName, requestId };
  } catch {
    return null;
  }
}

async function handle(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Vary", "Origin");
  if (request.headers.origin === PAIRING_ORIGIN) {
    response.setHeader("Access-Control-Allow-Origin", PAIRING_ORIGIN);
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  if (request.url !== "/pair") return send(response, 404, { error: "not_found" });
  if (request.headers.origin && request.headers.origin !== PAIRING_ORIGIN) {
    return send(response, 403, { error: "forbidden" });
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }
  if (request.method !== "POST") return send(response, 405, { error: "method_not_allowed" });

  // Only the connection peer is trusted. Forwarded IP headers are ignored.
  const peer = request.socket.remoteAddress;
  const ipv4 = peer?.startsWith("::ffff:") ? peer.slice(7) : null;
  const ip = ipv4 && isIP(ipv4) === 4 ? ipv4 : peer?.split("%")[0];
  if (!ip || !isIP(ip)) return send(response, 503, { error: "temporary_failure" });

  const authorization = request.headers.authorization ?? "";
  const bearer = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization);
  if (!bearer) return send(response, 401, { error: "unauthenticated" });
  const args = await readPairingRequest(request);
  if (!args) {
    response.setHeader("Connection", "close");
    return send(response, 400, { error: "invalid_input" });
  }

  const auth = await fetch(new URL("/auth/v1/user", supabase), {
    headers: { apikey: SUPABASE_PUBLIC_KEY, Authorization: authorization },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (auth.status === 401 || auth.status === 403) return send(response, 401, { error: "unauthenticated" });
  if (!auth.ok) return send(response, 503, { error: "temporary_failure" });
  const user = await auth.json();
  if (user.is_anonymous !== true) return send(response, 403, { error: "forbidden" });

  // Read claims only after Auth has validated the exact bearer token.
  const { sub, session_id: sessionId } = JSON.parse(Buffer.from(bearer[1].split(".")[1], "base64url").toString("utf8"));
  if (sub !== user.id || typeof sessionId !== "string" || !uuid.test(sessionId)) {
    return send(response, 401, { error: "unauthenticated" });
  }

  const redemption = await fetch(new URL("/rest/v1/rpc/redeem_pairing_code", supabase), {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      p_user_id: user.id,
      p_session_id: sessionId,
      p_ip: ip,
      p_challenge_id: args.challengeId,
      p_code: args.code,
      p_device_name: args.deviceName,
      p_request_id: args.requestId,
    }),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!redemption.ok) return send(response, 503, { error: "temporary_failure" });
  const result = await redemption.json();
  if (result.error === "throttled") response.setHeader("Retry-After", result.retryAfterSeconds);
  return send(response, result.error ? (statuses[result.error] ?? 503) : 200, result);
}

const options = { headersTimeout: 5000, requestTimeout: 10_000 };
const listener = (request, response) => {
  handle(request, response).catch(() => {
    // Never log or echo credentials, pairing codes, or upstream response bodies.
    if (!response.headersSent) send(response, 503, { error: "temporary_failure" });
  });
};

const server = PAIRING_TLS_CERT
  ? createHttpsServer({ ...options, cert: readFileSync(PAIRING_TLS_CERT), key: readFileSync(PAIRING_TLS_KEY) }, listener)
  : createHttpServer(options, listener);
server.listen(Number(PAIRING_PORT), PAIRING_HOST);
