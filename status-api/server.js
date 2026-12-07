import http from "node:http";
import { createClient } from "redis";
import { timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.PORT || 3000);
const ORIGIN = process.env.CORS_ORIGIN || "https://pvwc-incident-reporting.onrender.com";
const PIN = process.env.UNIT_STATUS_PIN || "";
const UNITS = ["Engine", "Tanker", "Brush Truck 1", "Brush Truck 2", "POV-1601", "POV-1604", "POV-1605", "POV-1606", "POV-1610", "POV-1611", "POV-1613", "POV-1615", "POV-1616", "POV-1619", "POV-1622", "POV-1623", "POV-1625", "POV-1627", "POV-1680", "POV-1681"];
const STATUSES = ["Available", "On a Call", "Unavailable", "Standby"];
const KEY = "pvwc:unit-status";
const attempts = new Map();
const redis = createClient({ url: process.env.REDIS_URL });
redis.on("ready", () => console.log("Key Value storage connected and ready"));
redis.on("error", err => console.error("Key Value connection error:", err));
redis.connect().catch(err => console.error("Initial Key Value connection failed:", err));

const defaultState = () => Object.fromEntries(UNITS.map(unit => [unit, { status: "Available", updatedAt: null }]));
const send = (res, code, data, origin) => {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin === ORIGIN ? ORIGIN : ORIGIN,
    "Vary": "Origin"
  });
  res.end(JSON.stringify(data));
};
const readBody = req => new Promise((resolve, reject) => {
  let raw = "";
  req.on("data", chunk => { raw += chunk; if (raw.length > 2048) reject(new Error("Request too large")); });
  req.on("end", () => { try { resolve(JSON.parse(raw || "{}")); } catch { reject(new Error("Invalid JSON")); } });
  req.on("error", reject);
});
const pinMatches = candidate => {
  if (!PIN || typeof candidate !== "string") return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(PIN);
  return a.length === b.length && timingSafeEqual(a, b);
};
const rateAllowed = ip => {
  const now = Date.now();
  const prior = (attempts.get(ip) || []).filter(t => now - t < 15 * 60 * 1000);
  if (prior.length >= 10) { attempts.set(ip, prior); return false; }
  prior.push(now); attempts.set(ip, prior); return true;
};
const app = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    });
    return res.end();
  }
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/health") return send(res, 200, { ok: true, storageReady: redis.isReady }, origin);
  if (url.pathname !== "/api/status") return send(res, 404, { error: "Not found" }, origin);
  if (origin && origin !== ORIGIN) return send(res, 403, { error: "Origin not allowed" }, origin);
  try {
    if (req.method === "GET") {
      if (!redis.isReady) return send(res, 503, { error: "Shared status storage is starting. Try again shortly." }, origin);
      const saved = await redis.get(KEY);
      let state = defaultState();
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit];
        } catch {}
      }
      return send(res, 200, { units: state }, origin);
    }
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" }, origin);
    if (!redis.isReady) return send(res, 503, { error: "Shared status storage is starting. Try again shortly." }, origin);
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "unknown";
    const body = await readBody(req);
    if (!pinMatches(body.pin)) {
      if (!rateAllowed(ip)) return send(res, 429, { error: "Too many incorrect attempts. Try again later." }, origin);
      return send(res, 401, { error: "Incorrect department passcode." }, origin);
    }
    if (body.action === "verify") return send(res, 200, { success: true }, origin);
    if (!UNITS.includes(body.unit) || !STATUSES.includes(body.status)) return send(res, 400, { error: "Invalid unit or status." }, origin);
    const saved = await redis.get(KEY);
    let state = defaultState();
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        for (const unit of UNITS) if (parsed[unit] && STATUSES.includes(parsed[unit].status)) state[unit] = parsed[unit];
      } catch {}
    }
    state[body.unit] = { status: body.status, updatedAt: new Date().toISOString() };
    await redis.set(KEY, JSON.stringify(state));
    return send(res, 200, { success: true, units: state }, origin);
  } catch (err) {
    console.error("Status API error:", err.message);
    return send(res, 500, { error: "Unable to load or update unit status." }, origin);
  }
});
app.listen(PORT, "0.0.0.0", () => console.log(`PVWC unit status API listening on ${PORT}`));
