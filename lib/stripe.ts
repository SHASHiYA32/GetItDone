// Server only. Turns verified Stripe events into the payment records the database understands.
import type Stripe from "stripe";

export const PAID = 2, REVERSED = -3, REINSTATED = 3;
export interface Record_ { bookingId: string; paymentId: string; amount: number; status: number }

const idOf = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id);

/** Returns null for events that don't change a booking. `metadataOf` looks up a payment's metadata. */
export async function toRecord(event: Stripe.Event, metadataOf: (paymentId: string) => Promise<Stripe.Metadata>): Promise<Record_ | null> {
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const s = event.data.object;
    const paymentId = idOf(s.payment_intent), bookingId = s.metadata?.booking_id;
    if (s.metadata?.app !== "getitdone" || !bookingId || !paymentId) return null;
    // A finished checkout is not always a paid one
    if (s.payment_status !== "paid" || s.currency !== "lkr" || s.amount_total === null) return null;
    return { bookingId, paymentId, amount: s.amount_total / 100, status: PAID };
  }
  let status: number, paymentId: string | undefined, amount = 0;
  if (event.type === "charge.refunded") {
    const c = event.data.object;
    if (!c.refunded) return null; // partial refunds are adjusted by hand
    status = REVERSED; paymentId = idOf(c.payment_intent);
  } else if (event.type === "charge.dispute.funds_withdrawn" || event.type === "charge.dispute.funds_reinstated") {
    status = event.type === "charge.dispute.funds_withdrawn" ? REVERSED : REINSTATED;
    paymentId = idOf(event.data.object.payment_intent);
  } else return null;
  if (!paymentId) return null;
  const meta = await metadataOf(paymentId);
  return meta.app === "getitdone" && meta.booking_id ? { bookingId: meta.booking_id, paymentId, amount, status } : null;
}

/** A succeeded, not returned, LKR payment this app created for the booking. */
export const isPaymentFor = (p: Stripe.PaymentIntent, bookingId: string) => {
  const charge = typeof p.latest_charge === "object" ? p.latest_charge : null;
  return p.status === "succeeded" && p.currency === "lkr" && p.metadata.app === "getitdone" && p.metadata.booking_id === bookingId
    && !!charge && charge.amount_refunded === 0 && !charge.disputed;
};

/** Looks in Stripe for money already paid, so a missed webhook can't leave a job unpaid. */
export async function findPayments(stripe: Stripe, bookingId: string) {
  const expand = ["data.latest_charge"];
  // The list is instant but only covers recent payments. Search reaches older ones, about a minute behind.
  let found = (await stripe.paymentIntents.list({ limit: 100, expand })).data.filter((p) => isPaymentFor(p, bookingId));
  // Some Stripe accounts don't offer search. The list above still works for them.
  if (!found.length) found = (await stripe.paymentIntents.search({ query: `metadata['booking_id']:'${bookingId}'`, expand }).catch(() => ({ data: [] as Stripe.PaymentIntent[] }))).data.filter((p) => isPaymentFor(p, bookingId));
  return found.map((p) => ({ paymentId: p.id, amount: p.amount_received / 100 }));
}
