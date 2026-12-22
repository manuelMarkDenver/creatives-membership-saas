# Getting paid by places

Every invoice has a pay page at `/pay/<long random text>`. It needs no login, and its address never changes,
so it is safe in an email. It shows the place, what the invoice is for, the amount, a QR code of the page and
the "How to pay" text. Its Pay now button goes to, in this order:

1. The payment link a super admin pasted on the invoice.
2. A PayMongo checkout, made when someone presses the button.
3. Nothing: there is no button, only the "How to pay" text. This is what happens without PayMongo keys.

Nothing is ever charged automatically.

## By hand, today

- **How to pay:** System settings, How to pay. GCash or bank details, plain text.
- **Payment link:** open the place's Billing page as a super admin and paste it on the unpaid invoice.
- **Mark as paid:** same place. An invoice paid through a pasted link has to be marked by hand.

## Turning on PayMongo

**The account is shared with our other product.** Look, but don't change anything there that isn't Tap1k's.

In the PayMongo dashboard:

1. **Settings, Payment Methods:** check that GCash, Maya, QR Ph and cards are on. If one is off, leave it out
   with `PAYMONGO_PAYMENT_METHODS`, or PayMongo may refuse the checkout.
2. **Developers, API keys:** copy the secret key. **Never press Regenerate:** the old key stops at once, and
   the other product stops taking payments.
3. **Developers, Webhooks, Add endpoint:**
   - Address: `https://<the server>/api/v1/webhooks/payments/paymongo`
   - Event: only `checkout_session.payment.paid`
   - Save, and copy the secret key of this new webhook. It is not the same as the other product's.
   - Leave the other webhooks in the list alone.

On the server:

| Name | What it is |
| --- | --- |
| `PAYMONGO_SECRET_KEY` | From step 2. `sk_test_...` or `sk_live_...` |
| `PAYMONGO_WEBHOOK_SECRET` | From step 3, of Tap1k's own webhook |
| `PAYMONGO_PAYMENT_METHODS` | Optional. Default: `gcash,paymaya,qrph,card` |

Both keys must be there, or it stays by hand. The two must be from the same mode, test or live. Do it once
with the test key and a test webhook, pay a test invoice, see it turn to Paid, then switch to live.

If PayMongo can't reach the server for 3 payments in a row, retries included, it turns the webhook off and
emails the account's owner. Turn it back on in the dashboard and press retry on the missed ones.

## Payments to check

Money that came in but doesn't fit is never put on an invoice by itself: a wrong amount or currency, an
invoice that was cancelled or already paid. It shows on top of the Places page for super admins. Sort it out
(refund it in PayMongo, or mark the invoice as paid by hand), then press Done.

Payments of other products in the same account are ignored. Tap1k's checkouts carry `app: tap1k` in their
metadata, and never a `tenantId`, which the other product takes as its own.

## Another provider

`backend/src/modules/billing/payments/`: write one file that implements `PaymentProvider`
(`payment-provider.ts`), then add it to the list in `provider-registry.ts`, which also says which country uses
which provider. A place's country is `Tenant.country`, `PH` unless changed. Invoices are in pesos today, so
prices in another currency are a separate step.
