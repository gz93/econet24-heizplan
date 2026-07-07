import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { createEconetHttpClient } from "../tools/econet24-http.mjs";

test("logs in with CSRF and reuses the session cookie", async (context) => {
  let loginBody = "";
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/login/") {
      response.writeHead(200, { "set-cookie": "csrftoken=test-csrf; Path=/" });
      response.end('<input name="csrfmiddlewaretoken" value="test-csrf">');
      return;
    }
    if (request.method === "POST" && url.pathname === "/login/") {
      for await (const chunk of request) loginBody += chunk;
      response.writeHead(302, {
        location: "/",
        "set-cookie": "sessionid=test-session; Path=/; HttpOnly"
      });
      response.end();
      return;
    }
    if (url.pathname === "/service/getSchedule") {
      assert.match(request.headers.cookie || "", /sessionid=test-session/);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ schedules: {} }));
      return;
    }
    response.writeHead(404).end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => server.close());
  const address = server.address();
  const client = createEconetHttpClient({
    uid: "test-device",
    username: "alice@example.test",
    password: "secret-value",
    origin: `http://127.0.0.1:${address.port}`
  });

  assert.deepEqual(await client.getSchedule(), { schedules: {} });
  const submitted = new URLSearchParams(loginBody);
  assert.equal(submitted.get("csrfmiddlewaretoken"), "test-csrf");
  assert.equal(submitted.get("username"), "alice@example.test");
  assert.equal(submitted.get("password"), "secret-value");
});
