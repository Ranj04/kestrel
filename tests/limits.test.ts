import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { LedgerRecord } from "../lib/contracts.ts";
import { POST as prescribePost } from "../app/api/prescribe/route.ts";
import { POST as overridePost } from "../app/api/ledger/override/route.ts";
import { POST as acceptPost } from "../app/api/ledger/accept/route.ts";
import {
  appendMemory,
  EPHEMERAL_LEDGER_CAPACITY,
  readMemory,
  useEphemeral,
} from "../lib/ledger/state.ts";
import { resetRateLimit } from "../lib/ratelimit.ts";

const originalRateLimit = process.env.ATTEST_RATE_LIMIT_PER_MINUTE;

function request(path: string, body: unknown, ip = "192.0.2.1"): Request {
  return new Request(`http://test.local${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-real-ip": ip,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  useEphemeral([]);
  resetRateLimit();
  delete process.env.ATTEST_RATE_LIMIT_PER_MINUTE;
});

afterEach(() => {
  resetRateLimit();
  if (originalRateLimit === undefined) delete process.env.ATTEST_RATE_LIMIT_PER_MINUTE;
  else process.env.ATTEST_RATE_LIMIT_PER_MINUTE = originalRateLimit;
});

test("over-long drugRaw is rejected before anything is appended", async () => {
  const response = await prescribePost(request("/api/prescribe", {
    patientId: "pt_okafor",
    drugRaw: "x".repeat(201),
    orderedBy: "dr_chen",
  }));

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "drugRaw must be at most 200 characters" });
  assert.equal(readMemory().length, 0);
});

test("over-long override rationale is rejected by the length cap", async () => {
  const response = await overridePost(request("/api/ledger/override", {
    alertId: "alert-1",
    orderId: "order-1",
    actorId: "dr_chen",
    printedName: "Dr. Chen",
    signatureMeaning: "approval",
    rationale: "x".repeat(2001),
  }));

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "rationale must be at most 2000 characters" });
  assert.equal(readMemory().length, 0);
});

test("over-long accept id is rejected", async () => {
  const response = await acceptPost(request("/api/ledger/accept", {
    alertId: "a".repeat(101),
    orderId: "order-1",
    actorId: "dr_chen",
  }));

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "alertId must be at most 100 characters" });
  assert.equal(readMemory().length, 0);
});

test("rate limit isolates client IPs and returns Retry-After", async () => {
  process.env.ATTEST_RATE_LIMIT_PER_MINUTE = "2";
  const body = { alertId: "alert-1", orderId: "order-1", actorId: "dr_chen" };

  assert.equal((await acceptPost(request("/api/ledger/accept", body, "192.0.2.10"))).status, 200);
  assert.equal((await acceptPost(request("/api/ledger/accept", body, "192.0.2.10"))).status, 200);

  const limited = await acceptPost(request("/api/ledger/accept", body, "192.0.2.10"));
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: "rate limit exceeded" });
  assert.match(limited.headers.get("Retry-After") ?? "", /^[1-9]\d*$/);

  const otherIp = await acceptPost(request("/api/ledger/accept", body, "192.0.2.11"));
  assert.equal(otherIp.status, 200);
});

test("ephemeral ledger throws at capacity without dropping records", () => {
  const records = Array.from(
    { length: EPHEMERAL_LEDGER_CAPACITY },
    () => ({}) as LedgerRecord,
  );
  useEphemeral(records);

  assert.throws(
    () => appendMemory({} as LedgerRecord),
    /ledger capacity reached \(5000 records\)/,
  );
  assert.equal(readMemory().length, EPHEMERAL_LEDGER_CAPACITY);
});

test("export is rate limited before it appends or builds a package", async () => {
  process.env.ATTEST_RATE_LIMIT_PER_MINUTE = "1";
  const { POST: exportPost } = await import("../app/api/ledger/export/route.ts");
  const exportRequest = () =>
    new Request("http://test.local/api/ledger/export", {
      method: "POST",
      headers: { "x-real-ip": "192.0.2.20" },
    });

  assert.equal((await exportPost(exportRequest())).status, 200);
  const before = readMemory().length;
  const limited = await exportPost(exportRequest());
  assert.equal(limited.status, 429);
  assert.equal(readMemory().length, before);
});

test("prescribe refuses up front when the in-memory ledger cannot take a whole prescription", async () => {
  useEphemeral(Array.from({ length: EPHEMERAL_LEDGER_CAPACITY - 3 }, () => ({}) as LedgerRecord));
  const response = await prescribePost(request("/api/prescribe", {
    patientId: "pt_okafor",
    drugRaw: "Xeloda",
    orderedBy: "dr_chen",
  }));

  assert.equal(response.status, 503);
  assert.equal(readMemory().length, EPHEMERAL_LEDGER_CAPACITY - 3);
});

test("an oversized JSON body is rejected with 413 before parsing", async () => {
  const response = await prescribePost(request("/api/prescribe", {
    patientId: "pt_okafor",
    drugRaw: "Xeloda",
    orderedBy: "dr_chen",
    padding: "x".repeat(20_000),
  }));

  assert.equal(response.status, 413);
  assert.equal(readMemory().length, 0);
});

test("a JSON body that is not an object is a 400, not a crash", async () => {
  const response = await acceptPost(new Request("http://test.local/api/ledger/accept", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "192.0.2.30" },
    body: "null",
  }));

  assert.equal(response.status, 400);
});
