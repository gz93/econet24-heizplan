import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const DEBUG_PORT = Number(process.env.CHROME_DEBUG_PORT || 9222);
const TARGET_URL = process.env.ECONET24_URL || "https://www.econet24.com/view/device/3GE9HAKZJACPZ28800080/main/";
const OUT_DIR = process.env.OUT_DIR || path.resolve("captures");
const HOST_FILTER = "www.econet24.com";

const startedAt = new Date().toISOString().replace(/[:.]/g, "-");
const rawPath = path.join(OUT_DIR, `econet24-requests-${startedAt}.jsonl`);
const summaryPath = path.join(OUT_DIR, `econet24-summary-${startedAt}.json`);

const sensitiveHeaders = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "x-xsrf-token",
  "csrf-token",
  "proxy-authorization"
]);

const interesting = [];
const responseMeta = new Map();

function requestJson(pathname, method = "GET", body = undefined) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port: DEBUG_PORT,
      path: pathname,
      method,
      headers: body ? { "content-type": "application/json" } : undefined
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`${method} ${pathname} returned ${res.statusCode}: ${data}`));
          return;
        }
        resolve(data ? JSON.parse(data) : undefined);
      });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function redactHeaders(headers = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      sensitiveHeaders.has(key.toLowerCase()) ? "[redacted]" : value
    ])
  );
}

function parseUrl(url) {
  const parsed = new URL(url);
  return {
    url,
    origin: parsed.origin,
    path: parsed.pathname,
    query: Object.fromEntries(parsed.searchParams.entries())
  };
}

function decodeScheduleValues(values) {
  if (!values) return undefined;
  const bytes = values.split(",").map((part) => Number(part));
  return {
    count: bytes.length,
    bytes,
    triples: Array.from({ length: Math.ceil(bytes.length / 3) }, (_, index) => {
      const offset = index * 3;
      return bytes.slice(offset, offset + 3);
    })
  };
}

async function appendJson(entry) {
  await fs.appendFile(rawPath, `${JSON.stringify(entry)}\n`, "utf8");
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => this.receive(event.data));
  }

  receive(data) {
    const message = JSON.parse(data);
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
      return;
    }
    if (message.method && this.handlers.has(message.method)) {
      for (const handler of this.handlers.get(message.method)) handler(message.params);
    }
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  let targets;
  try {
    targets = await requestJson("/json");
  } catch (error) {
    console.error(`Cannot connect to Chrome/Edge DevTools on port ${DEBUG_PORT}.`);
    console.error("Start the browser first, for example:");
    console.error(`msedge.exe --remote-debugging-port=${DEBUG_PORT} --user-data-dir="${path.resolve(".browser-profile")}"`);
    throw error;
  }

  let target = targets.find((item) => item.type === "page" && item.url?.includes("econet24.com"));
  if (!target) {
    target = await requestJson(`/json/new?${encodeURIComponent(TARGET_URL)}`, "PUT");
  }

  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.open();

  cdp.on("Network.requestWillBeSent", async (params) => {
    const { request, type, wallTime } = params;
    if (!request.url.includes(HOST_FILTER)) return;
    const parsed = parseUrl(request.url);
    const entry = {
      event: "request",
      time: new Date((wallTime || Date.now() / 1000) * 1000).toISOString(),
      type,
      method: request.method,
      ...parsed,
      headers: redactHeaders(request.headers),
      postData: request.postData
    };
    if (parsed.path.includes("/service/saveSchedules")) {
      entry.scheduleValues = decodeScheduleValues(parsed.query.values);
      interesting.push(entry);
      console.log(`saveSchedules ${parsed.query.scheduleDev || ""} day=${parsed.query.timeOfWeek || ""} values=${entry.scheduleValues?.count || 0} bytes`);
    } else if (/temperature|temp|schedule|mixer|ecomax|service/i.test(request.url)) {
      interesting.push(entry);
      console.log(`${request.method} ${parsed.path}`);
    }
    await appendJson(entry);
  });

  cdp.on("Network.responseReceived", async (params) => {
    const { response, requestId, type } = params;
    if (!response.url.includes(HOST_FILTER)) return;
    responseMeta.set(requestId, { url: response.url, type, mimeType: response.mimeType, status: response.status });
    const parsed = parseUrl(response.url);
    await appendJson({
      event: "response",
      type,
      status: response.status,
      mimeType: response.mimeType,
      ...parsed,
      headers: redactHeaders(response.headers)
    });
  });

  cdp.on("Network.loadingFinished", async ({ requestId }) => {
    const meta = responseMeta.get(requestId);
    if (!meta || !/json|text|javascript|html/i.test(meta.mimeType || "")) return;
    if (!/temperature|temp|schedule|mixer|ecomax|service|main/i.test(meta.url)) return;
    try {
      const body = await cdp.send("Network.getResponseBody", { requestId });
      await appendJson({
        event: "responseBody",
        url: meta.url,
        status: meta.status,
        mimeType: meta.mimeType,
        base64Encoded: body.base64Encoded,
        bodyPreview: body.base64Encoded ? "[base64 omitted]" : body.body.slice(0, 4000)
      });
    } catch {
      // Some responses are not available through CDP; that is fine for this capture.
    }
  });

  await cdp.send("Network.enable");
  await cdp.send("Page.enable");
  await cdp.send("Page.navigate", { url: TARGET_URL });

  console.log("");
  console.log("ecoNET24 inspector is running.");
  console.log("1. Log in if needed.");
  console.log("2. Open the schedule page and save one minimal change.");
  console.log("3. Refresh/open the main page so temperature requests are captured.");
  console.log("4. Press Ctrl+C here when done.");
  console.log("");
  console.log(`Raw capture: ${rawPath}`);
  console.log(`Summary:     ${summaryPath}`);

  async function writeSummaryAndExit() {
    await fs.writeFile(summaryPath, JSON.stringify({
      capturedAt: new Date().toISOString(),
      targetUrl: TARGET_URL,
      interesting
    }, null, 2), "utf8");
    console.log(`\nWrote ${summaryPath}`);
    process.exit(0);
  }

  process.on("SIGINT", writeSummaryAndExit);
  process.on("SIGTERM", writeSummaryAndExit);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
