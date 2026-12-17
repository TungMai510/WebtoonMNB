import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

test("Worker health endpoint reports D1 and R2 services", async () => {
  const response = await worker.fetch(
    new Request("https://webtoonmnb-api.example.workers.dev/api/health"),
    { ALLOWED_ORIGIN: "https://tungmai510.github.io" },
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    mediaStorage: "r2",
    database: "d1",
  });
});

test("Worker allows the configured GitHub Pages origin", async () => {
  const response = await worker.fetch(
    new Request("https://webtoonmnb-api.example.workers.dev/api/health", {
      headers: { Origin: "https://tungmai510.github.io" },
    }),
    { ALLOWED_ORIGIN: "https://tungmai510.github.io" },
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://tungmai510.github.io");
});

test("Worker rejects unconfigured cross-origin requests", async () => {
  const response = await worker.fetch(
    new Request("https://webtoonmnb-api.example.workers.dev/api/health", {
      headers: { Origin: "https://malicious.example" },
    }),
    { ALLOWED_ORIGIN: "https://tungmai510.github.io" },
  );
  assert.equal(response.status, 403);
});
