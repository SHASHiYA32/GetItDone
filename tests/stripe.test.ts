import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { isPaymentFor, toRecord } from "../lib/stripe.ts";

const meta = { app: "getitdone", booking_id: "B1" };
const lookup = async () => meta;
const event = (type: string, object: object) => ({ type, data: { object } }) as unknown as Stripe.Event;
const session = { metadata: meta, payment_intent: "pi_1", payment_status: "paid", currency: "lkr", amount_total: 240800 };

test("only a paid LKR checkout from this app is recorded", async () => {
  assert.deepEqual(await toRecord(event("checkout.session.completed", session), lookup), { bookingId: "B1", paymentId: "pi_1", amount: 2408, status: 2 });
  for (const change of [{ payment_status: "unpaid" }, { currency: "usd" }, { metadata: {} }])
    assert.equal(await toRecord(event("checkout.session.completed", { ...session, ...change }), lookup), null);
});
test("full refunds and disputes reverse, partial refunds do not", async () => {
  assert.equal((await toRecord(event("charge.refunded", { refunded: true, payment_intent: "pi_1" }), lookup))!.status, -3);
  assert.equal(await toRecord(event("charge.refunded", { refunded: false, payment_intent: "pi_1" }), lookup), null);
  assert.equal((await toRecord(event("charge.dispute.funds_withdrawn", { payment_intent: "pi_1" }), lookup))!.status, -3);
  assert.equal((await toRecord(event("charge.dispute.funds_reinstated", { payment_intent: "pi_1" }), lookup))!.status, 3);
});
test("a forged webhook signature is rejected", () => {
  const stripe = new Stripe("sk_test_x"), payload = "{}", secret = "whsec_test";
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.ok(stripe.webhooks.constructEvent(payload, header, secret));
  assert.throws(() => stripe.webhooks.constructEvent('{"a":1}', header, secret));
});
test("an earlier payment counts only if it succeeded, matches and was not returned", () => {
  const p = { status: "succeeded", currency: "lkr", metadata: meta, latest_charge: { amount_refunded: 0, disputed: false } };
  const check = (change: object) => isPaymentFor({ ...p, ...change } as unknown as Stripe.PaymentIntent, "B1");
  assert.ok(check({}));
  for (const change of [{ status: "processing" }, { currency: "usd" }, { metadata: { ...meta, booking_id: "B2" } }, { latest_charge: { amount_refunded: 100, disputed: false } }, { latest_charge: { amount_refunded: 0, disputed: true } }])
    assert.ok(!check(change));
});
