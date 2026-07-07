import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isBasicAuthAuthorized, loadBasicAuth, requireBasicAuth } from "./auth.mjs";
import { getDashboard, getTransaction, saveDay } from "./econet24-service.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "0.0.0.0";
const appAuth = await loadBasicAuth();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function json(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function bodyJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 100000) throw new Error("Request zu groß");
  }
  return body ? JSON.parse(body) : {};
}

async function serveFile(response, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const file = path.resolve(publicDir, `.${requested}`);
  if (!file.startsWith(publicDir)) return false;
  try {
    const contents = await fs.readFile(file);
    response.writeHead(200, { "content-type": contentTypes[path.extname(file)] || "application/octet-stream" });
    response.end(contents);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  try {
    if (request.method === "GET" && url.pathname === "/health") {
      json(response, 200, { status: "ok" });
      return;
    }
    if (!isBasicAuthAuthorized(request, appAuth)) {
      requireBasicAuth(response);
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/dashboard") {
      json(response, 200, await getDashboard());
      return;
    }
    const saveMatch = url.pathname.match(/^\/api\/schedules\/(mixer[12]TZ)\/days\/([0-6])$/);
    if (request.method === "PUT" && saveMatch) {
      const payload = await bodyJson(request);
      json(response, 202, { transaction: await saveDay(saveMatch[1], Number(saveMatch[2]), payload.intervals) });
      return;
    }
    const transactionMatch = url.pathname.match(/^\/api\/transactions\/([^/]+)$/);
    if (request.method === "GET" && transactionMatch) {
      const transaction = getTransaction(decodeURIComponent(transactionMatch[1]));
      json(response, transaction ? 200 : 404, transaction || { error: "Transaktion nicht gefunden" });
      return;
    }
    if (request.method === "GET" && await serveFile(response, url.pathname)) return;
    json(response, 404, { error: "Nicht gefunden" });
  } catch (error) {
    json(response, 400, { error: error.message });
  }
});

server.listen(port, host, () => {
  console.log(`ecoNET24 UI: http://localhost:${port}`);
});
