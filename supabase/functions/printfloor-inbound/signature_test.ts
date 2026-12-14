import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { signBody, verifySignature } from "../_shared/printfloor.ts";

const SECRET = "test-key";
const BODY = JSON.stringify({ type: "ping" });
const now = () => String(Math.floor(Date.now() / 1000));

Deno.test("a correctly signed request is accepted", async () => {
  const ts = now();
  assertEquals(await verifySignature(SECRET, ts, await signBody(SECRET, ts, BODY), BODY), true);
});

Deno.test("a changed body, wrong key or missing header is refused", async () => {
  const ts = now();
  const sig = await signBody(SECRET, ts, BODY);
  assertEquals(await verifySignature(SECRET, ts, sig, BODY + " "), false);
  assertEquals(await verifySignature("other-key", ts, sig, BODY), false);
  assertEquals(await verifySignature(SECRET, null, sig, BODY), false);
  assertEquals(await verifySignature(SECRET, ts, null, BODY), false);
});

Deno.test("an old request cannot be replayed", async () => {
  const ts = String(Math.floor(Date.now() / 1000) - 3600);
  assertEquals(await verifySignature(SECRET, ts, await signBody(SECRET, ts, BODY), BODY), false);
});

Deno.test("signature matches the documented HMAC-SHA256 example", async () => {
  assertEquals(
    await signBody("key", "1700000000", '{"type":"ping"}'),
    // printf '1700000000.{"type":"ping"}' | openssl dgst -sha256 -hmac key
    "46a119fdf6af5bf2655d44ee1d0061fa579e4862ff491b452e97495d9cd86783",
  );
});
