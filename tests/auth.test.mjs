import assert from "node:assert/strict";
import test from "node:test";
import { isBasicAuthAuthorized, loadBasicAuth } from "../server/auth.mjs";

function requestWithAuthorization(value) {
  return { headers: value ? { authorization: value } : {} };
}

function basic(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

test("loads app auth from environment values", async () => {
  const auth = await loadBasicAuth({
    APP_AUTH_USERNAME: "gerald",
    APP_AUTH_PASSWORD: "secret"
  });

  assert.deepEqual(auth, { username: "gerald", password: "secret" });
});

test("allows all requests when app auth is not configured", () => {
  assert.equal(isBasicAuthAuthorized(requestWithAuthorization(), null), true);
});

test("accepts matching basic auth credentials", () => {
  assert.equal(
    isBasicAuthAuthorized(requestWithAuthorization(basic("gerald", "secret")), {
      username: "gerald",
      password: "secret"
    }),
    true
  );
});

test("rejects missing or wrong basic auth credentials", () => {
  const auth = { username: "gerald", password: "secret" };

  assert.equal(isBasicAuthAuthorized(requestWithAuthorization(), auth), false);
  assert.equal(isBasicAuthAuthorized(requestWithAuthorization("Bearer token"), auth), false);
  assert.equal(isBasicAuthAuthorized(requestWithAuthorization(basic("gerald", "wrong")), auth), false);
});
