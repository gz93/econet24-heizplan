import http from "node:http";

const BASE_URL = "https://www.econet24.com";

function requestJson(port, pathname, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: pathname, method }, (res) => {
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
    req.end();
  });
}

class CdpConnection {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  close() {
    this.ws.close();
  }
}

export async function connectEconetBrowser({ debugPort, uid }) {
  let targets;
  try {
    targets = await requestJson(debugPort, "/json");
  } catch (error) {
    throw new Error(
      `Edge is not reachable on DevTools port ${debugPort}. Start the dedicated Edge window first. (${error.message})`
    );
  }

  let target = targets.find((item) => item.type === "page" && item.url?.startsWith(BASE_URL));
  if (!target) {
    const url = `${BASE_URL}/view/device/${encodeURIComponent(uid)}/main/`;
    target = await requestJson(debugPort, `/json/new?${encodeURIComponent(url)}`, "PUT");
  }

  const cdp = new CdpConnection(target.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");

  const deviceUrl = `${BASE_URL}/view/device/${encodeURIComponent(uid)}/main/`;
  const currentLocation = await cdp.send("Runtime.evaluate", {
    expression: "location.href",
    returnByValue: true
  });
  if (!currentLocation.result.value?.startsWith(BASE_URL)) {
    await cdp.send("Page.navigate", { url: deviceUrl });
  }

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const locationResult = await cdp.send("Runtime.evaluate", {
      expression: "JSON.stringify({ href: location.href, readyState: document.readyState })",
      returnByValue: true
    });
    const page = JSON.parse(locationResult.result.value);
    if (page.href.startsWith(BASE_URL) && page.readyState !== "loading") break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  async function browserFetch(pathname) {
    const expression = `
      (async () => {
        const response = await fetch(${JSON.stringify(pathname)}, {
          credentials: "include",
          headers: { "X-Requested-With": "XMLHttpRequest" }
        });
        const text = await response.text();
        return JSON.stringify({ status: response.status, url: response.url, text });
      })()
    `;
    const result = await cdp.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "Browser fetch failed");
    }
    const envelope = JSON.parse(result.result.value);
    if (envelope.url.includes("/login/")) {
      throw new Error("The ecoNET24 browser session is not logged in.");
    }
    if (envelope.status < 200 || envelope.status >= 300) {
      throw new Error(`ecoNET24 returned HTTP ${envelope.status}: ${envelope.text.slice(0, 300)}`);
    }
    try {
      return JSON.parse(envelope.text);
    } catch {
      throw new Error(`Expected JSON from ecoNET24, received: ${envelope.text.slice(0, 300)}`);
    }
  }

  return {
    getDeviceParams() {
      return browserFetch(`/service/getDeviceParams?uid=${encodeURIComponent(uid)}&_=${Date.now()}`);
    },
    getSchedule() {
      return browserFetch(`/service/getSchedule?uid=${encodeURIComponent(uid)}&_=${Date.now()}`);
    },
    saveSchedule({ scheduleType, dayIndex, values, scheduleDevice }) {
      const params = new URLSearchParams({
        uid,
        scheduleType,
        timeOfWeek: String(dayIndex),
        values,
        scheduleDev: scheduleDevice,
        _: String(Date.now())
      });
      return browserFetch(`/service/saveSchedules?${params}`);
    },
    close() {
      cdp.close();
    }
  };
}
