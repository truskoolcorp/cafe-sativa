# Five Tables, One Kitchen: release checklist

## Free preview

The Kitchen and dated Kitchen × Bar pages link to the same preview. The cover and one short excerpt come from Andromeda's approved edition; the full PDF, manuscript and editable source are not website assets. The internal link uses `from` rather than campaign UTMs so it does not overwrite the marketing acquisition source. The preview has no signup, checkout, promised sale date or artificial availability.

The Saturday page is self-guided and free, and its suggested start remains 11 a.m. America/Chicago. Verify the advertised date, recipes, cover, preview navigation and calendar file in a signed-out browser before changing a campaign destination. Keep the existing social queue unchanged.

## Before accepting money

1. Test-cook the recipes, record corrections, freeze the corrected PDF, and record its digest privately. Set the approved price and product-specific refund terms. Verify the Café Sativa merchant and tax setup for the agreed sales markets. No sales switch before these decisions.
2. Use a single Café Sativa house SKU and the merchant's verified Stripe account, **not** an artist destination charge. This product is not a Gallery consignment. Derive price and edition server-side, pin the Checkout session to the signed-in buyer and tracked acquisition source, and keep it disabled by default.
3. Fulfill once after authenticated Stripe events verify payment, correct account/mode, SKU, currency and amount. Persist grant and payment evidence atomically; the success redirect is not proof of payment. Keep the release PDF in a private bucket. Every download request must recheck the buyer's current grant and serve only the approved edition. Upon a full refund, stop future downloads. Previously delivered PDF bytes cannot be recalled.
4. In a separate test environment with a synthetic PDF, verify an actual hosted test-mode payment, delayed webhook delivery, duplicate events, repeat downloads by the same buyer, cross-buyer denial, cancellation, refund and revoked access. Verify the real site preview remains available even when payments are off.
5. Turn on the approved offer only after these checks have passed. Measure unique tracked visits, paid orders, gross sales, actual discounts/refunds/fees and contribution. Keep channel attribution unknown if missing; don't treat lack of measurements as zero sales.

References: [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment); [Supabase private storage buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals).
