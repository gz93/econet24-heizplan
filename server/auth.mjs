import crypto from "node:crypto";
import fs from "node:fs/promises";

async function readSecret(value, file) {
  if (value) return value;
  if (!file) return "";
  return (await fs.readFile(file, "utf8")).trim();
}

export async function loadBasicAuth(env = process.env) {
  const username = await readSecret(env.APP_AUTH_USERNAME, env.APP_AUTH_USERNAME_FILE);
  const password = await readSecret(env.APP_AUTH_PASSWORD, env.APP_AUTH_PASSWORD_FILE);
  const required = env.APP_AUTH_REQUIRED === "true";

  if (required && (!username || !password)) {
    throw new Error("APP_AUTH_REQUIRED=true, aber APP_AUTH_USERNAME/APP_AUTH_PASSWORD fehlen");
  }

  return username && password ? { username, password } : null;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function isBasicAuthAuthorized(request, auth) {
  if (!auth) return true;

  const header = request.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Basic" || !token) return false;

  let decoded;
  try {
    decoded = Buffer.from(token, "base64").toString("utf8");
  } catch {
    return false;
  }

  const separator = decoded.indexOf(":");
  if (separator === -1) return false;

  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  return safeEqual(username, auth.username) && safeEqual(password, auth.password);
}

export function requireBasicAuth(response) {
  response.writeHead(401, {
    "www-authenticate": 'Basic realm="ecoNET24 Heizplan", charset="UTF-8"',
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify({ error: "Anmeldung erforderlich" }));
}
