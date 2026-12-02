import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { toRecord } from "@/lib/stripe.ts";

// Stripe calls this server to server. Nothing is recorded unless the signature matches.
export async function POST(req: Request) {
  const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: service, STRIPE_SECRET_KEY: secret, STRIPE_WEBHOOK_SECRET: signing } = process.env;
  if (!url || !service || !secret || !signing) return new Response("not configured", { status: 503 });
  const stripe = new Stripe(secret);
  let event: Stripe.Event;
  try {
    // The signature covers the exact bytes, so read the body as text
    event = stripe.webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature") ?? "", signing);
  } catch {
    return new Response("invalid signature", { status: 400 });
  }
  try {
    const record = await toRecord(event, async (id) => (await stripe.paymentIntents.retrieve(id)).metadata);
    if (record) {
      const sb = createClient(url, service, { auth: { persistSession: false } });
      const { error } = await sb.rpc("record_card_payment", { p_booking_id: record.bookingId, p_payment_id: record.paymentId, p_amount: record.amount, p_status: record.status });
      if (error) throw new Error(error.message);
    }
  } catch (e) {
    // A 500 makes Stripe send the event again later
    console.error("payment record failed", event.id, (e as Error).message);
    return new Response("error", { status: 500 });
  }
  return new Response("ok");
}
