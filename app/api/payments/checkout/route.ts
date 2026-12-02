import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import Stripe from "stripe";
import { findPayments, PAID } from "@/lib/stripe.ts";

const bad = (error: string, status = 400) => Response.json({ error }, { status });

export async function POST(req: Request) {
  const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key, STRIPE_SECRET_KEY: secret, APP_URL: app, SUPABASE_SERVICE_ROLE_KEY: service } = process.env;
  if (!url || !key || !secret || !app || !service) return bad("Card payments are not set up yet. Pay the worker in cash.", 503);
  const auth = req.headers.get("authorization");
  if (!auth) return bad("Sign in again", 401);
  const body = await req.json().catch(() => null);
  // Runs as the signed-in customer, so the database checks ownership and decides the amount
  const sb = createClient(url, key, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data, error } = await sb.rpc("card_checkout", { p_booking_id: String(body?.bookingId ?? "") });
  if (error) return bad(error.code === "P0001" ? error.message : "Payment could not be started");

  const stripe = new Stripe(secret);
  try {
    const payments = await findPayments(stripe, String(data.id));
    if (payments.length) {
      const match = payments.find((p) => p.amount === Number(data.amount));
      if (!match) return bad("A payment for a different amount was found. Don't pay again. Contact support.", 409);
      const admin = createClient(url, service, { auth: { persistSession: false } });
      const { data: result, error: failed } = await admin.rpc("record_card_payment", { p_booking_id: data.id, p_payment_id: match.paymentId, p_amount: match.amount, p_status: PAID });
      if (failed || result !== "paid") {
        console.error("payment found but not recorded", data.id, failed?.message ?? result);
        return bad("Your payment was received but could not be recorded. Don't pay again. Contact support.", 500);
      }
      return Response.json({ paid: true });
    }
  } catch (e) {
    // Never start a second payment if we can't tell whether the first one went through
    console.error("stripe lookup failed", data.id, (e as Error).message);
    return bad("We could not check your payment. Try again in a minute.", 502);
  }
  if (body?.checkOnly) return Response.json({ paid: false });

  const back = `${app.replace(/\/$/, "")}/customer/bookings/${data.id}`;
  const metadata = { app: "getitdone", booking_id: String(data.id) };
  const params: Stripe.Checkout.SessionCreateParams = {
    mode: "payment",
    line_items: [{ quantity: 1, price_data: { currency: "lkr", unit_amount: Number(data.amount) * 100, product_data: { name: `GetItDone job ${data.code}` } } }],
    client_reference_id: String(data.id),
    customer_email: data.email || undefined,
    metadata,
    payment_intent_data: { metadata },
    success_url: back,
    cancel_url: back,
  };
  try {
    // The same request returns the same checkout page, so a double tap can't open two payments
    const idempotencyKey = "checkout-" + createHash("sha256").update(JSON.stringify(params)).digest("hex");
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey });
    return Response.json({ url: session.url });
  } catch (e) {
    console.error("stripe checkout failed", data.id, (e as Error).message);
    return bad("Payment could not be started. Try again, or pay the worker in cash.", 502);
  }
}
