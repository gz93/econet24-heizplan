const ORIGIN = "https://www.econet24.com";

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  absorb(headers) {
    const values = typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [headers.get("set-cookie")].filter(Boolean);
    for (const header of values) {
      const firstPart = header.split(";", 1)[0];
      const separator = firstPart.indexOf("=");
      if (separator > 0) this.cookies.set(firstPart.slice(0, separator), firstPart.slice(separator + 1));
    }
  }

  header() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  get(name) {
    return this.cookies.get(name);
  }

  clear() {
    this.cookies.clear();
  }
}

function csrfFromHtml(html) {
  const match = html.match(/name=["']csrfmiddlewaretoken["'][^>]*value=["']([^"']+)["']/i)
    || html.match(/value=["']([^"']+)["'][^>]*name=["']csrfmiddlewaretoken["']/i);
  return match?.[1] || null;
}

export function createEconetHttpClient({ uid, username, password, origin = ORIGIN }) {
  const jar = new CookieJar();
  let loggedIn = false;
  let loginPromise = null;

  async function request(pathname, options = {}) {
    const headers = new Headers(options.headers || {});
    const cookie = jar.header();
    if (cookie) headers.set("cookie", cookie);
    const response = await fetch(new URL(pathname, origin), {
      method: options.method || "GET",
      headers,
      body: options.body,
      redirect: options.redirect || "manual",
      signal: AbortSignal.timeout(options.timeoutMs || 20000)
    });
    jar.absorb(response.headers);
    return response;
  }

  async function login() {
    jar.clear();
    loggedIn = false;
    const next = `/view/device/${encodeURIComponent(uid)}/main/`;
    const loginPath = `/login/?next=${encodeURIComponent(next)}`;
    const loginPage = await request(loginPath);
    const html = await loginPage.text();
    const csrf = csrfFromHtml(html) || jar.get("csrftoken");
    if (!csrf) throw new Error("ecoNET24 login page did not provide a CSRF token");

    const form = new URLSearchParams({ csrfmiddlewaretoken: csrf, username, password });
    const response = await request(loginPath, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "referer": `${origin}${loginPath}`,
        "origin": origin
      },
      body: form.toString()
    });
    const location = response.headers.get("location") || "";
    if (![301, 302, 303].includes(response.status) || location.includes("/login/")) {
      const responseText = await response.text();
      throw new Error(`ecoNET24 login failed (HTTP ${response.status}): ${responseText.slice(0, 160)}`);
    }
    loggedIn = true;
  }

  async function ensureLogin() {
    if (loggedIn) return;
    if (!loginPromise) loginPromise = login().finally(() => { loginPromise = null; });
    await loginPromise;
  }

  async function jsonRequest(pathname, retry = true) {
    await ensureLogin();
    const response = await request(pathname, {
      headers: { "x-requested-with": "XMLHttpRequest", "accept": "application/json" }
    });
    if ([301, 302, 303, 401, 403].includes(response.status)) {
      if (!retry) throw new Error("ecoNET24 session expired and relogin failed");
      loggedIn = false;
      await ensureLogin();
      return jsonRequest(pathname, false);
    }
    const text = await response.text();
    if (!response.ok) throw new Error(`ecoNET24 returned HTTP ${response.status}: ${text.slice(0, 300)}`);
    try {
      return JSON.parse(text);
    } catch {
      if (text.includes("/login/") && retry) {
        loggedIn = false;
        return jsonRequest(pathname, false);
      }
      throw new Error(`Expected JSON from ecoNET24, received: ${text.slice(0, 300)}`);
    }
  }

  return {
    getDeviceParams() {
      return jsonRequest(`/service/getDeviceParams?uid=${encodeURIComponent(uid)}&_=${Date.now()}`);
    },
    getSchedule() {
      return jsonRequest(`/service/getSchedule?uid=${encodeURIComponent(uid)}&_=${Date.now()}`);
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
      return jsonRequest(`/service/saveSchedules?${params}`);
    },
    close() {}
  };
}
