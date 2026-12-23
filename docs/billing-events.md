# Billing emails through GoHighLevel

Tap1k decides who gets a billing email and when. For each one it sends a small message (an event) to
GoHighLevel, and GoHighLevel sends the email. **One event, one email**, except `tap1k.invoice.cancelled`,
which gets none.

GoHighLevel never has to work out a date or an amount. Everything in `data` is text that is ready to print:
Philippine dates, amounts in pesos. The account can stay on New York time and US dollars.

## Turning it on

It is off, and nothing is stored, until `BILLING_EVENTS_URL` is set on the server.

| Name on the server | What it is |
| --- | --- |
| `BILLING_EVENTS_URL` | The address GoHighLevel gives for the Inbound Webhook trigger. Treat it like a password. |
| `CRON_SECRET` | A long random text. The daily check below needs it. |
| `FRONTEND_URL` | Already set. The links in the emails start with it. |

Set the address only after the workflow is published. Invoices made before that get no email.

### The daily check

The server sleeps when nobody uses it, so it can't be trusted to notice by itself that a plan is ending.
An outside timer has to call it. Any free cron service that can send a POST with a header will do:

- Address: `https://<the server>/api/v1/cron/billing`
- Method: POST
- Header: `x-cron-secret`, with the value of `CRON_SECRET`
- When: every hour from 8:05 to 20:05, Philippine time. Once a day works too, but slower retries.

The first call may time out while the server wakes up. That is fine: the same check also runs each time the
server starts, and every 15 minutes while it is awake. Each notice goes out once per period however often
the check runs, and never before 8 in the morning. A notice whose day has passed is skipped, not sent late.

## In GoHighLevel

This account is shared with our other product, and the same person can be a contact for both.

- Only use tags that start with `tap1k:` and contact fields that start with `Tap1k `.
- Never change the other product's fields, tags or workflows.
- Never overwrite a contact's first or last name. Use `contact.ownerName` from the event in the email.

**The workflow already exists**, as a draft named `Tap1k — Billing emails` in the folder Tap1k. All five emails were
tested end to end on December 22, 2026. Don't build a second one. Left to do: put the sender address in the
custom value `Tap1k From Email`, publish, then set `BILLING_EVENTS_URL`. The steps below are for building it again from nothing.

Steps:

1. **Automation, Workflows, Create Workflow, Start from scratch.** Name it `Tap1k billing emails`.
2. **Add trigger, Inbound Webhook.** Copy its address.
3. Send the samples to that address (see below), then pick one as the **mapping reference** in the trigger and
   save. Every event has the same fields, so one sample is enough. This only fills the field picker: with the
   fields typed in by hand, as `{{inboundWebhookRequest.data.payUrl}}`, the emails work without it.
4. **Add action, Create Contact** (it finds the contact again by email). Map only:
   - Email: `contact.email`
   - `Tap1k Place`: `contact.placeName`
   - `Tap1k Place ID`: `contact.tenantId`
   - Tag: `tap1k:owner`

   Leave the name out.
5. **Add action, If/Else.** One branch for each `type` that gets an email, compared with "is":
   `tap1k.invoice.created`, `tap1k.invoice.paid`, `tap1k.period.ending`, `tap1k.period.ended`,
   `tap1k.taps.stopping`. Everything else ends there.
6. In each branch **add action, Send Email.** Put in the fields with the picker, from the Inbound Webhook
   trigger. For a button, use `data.payUrl` as its link: it is never empty.
7. In the workflow's settings, **allow re-entry**, or each person gets only one email ever. The addresses
   are GoHighLevel custom values: `Tap1k From Email` (the sender), `Tap1k BCC Emails` and `Tap1k Team Emails` (the
   alerts). Use them in every email and alert step. The sender's domain must be verified in GoHighLevel. A sender
   name without an address is ignored: the alert then shows "reply" as its sender.
8. **Save and Publish.** Then set `BILLING_EVENTS_URL` on the server.

Billing emails are not marketing, so don't put them behind a marketing opt-in.

GoHighLevel adds an unsubscribe link to every email, and an owner who uses it gets no more billing emails. A
second workflow, `Tap1k — Owner unsubscribed alert`, tells the team when that happens. Publish it together with
the billing emails.

### Which fields to use

| Field | Meaning | Filled in |
| --- | --- | --- |
| `payUrl` | The pay page of the invoice. The Billing page if there is no invoice. | Always |
| `billingUrl` | The Billing page (needs a login) | Always |
| `lastDayText` | Last paid day | Always |
| `invoiceNumber`, `amountText`, `whatForText` | The invoice | When there is one |
| `qrImageUrl` | Picture of a QR code that opens the pay page | When there is an invoice to pay |
| `howToPayText` | GCash and bank details, on one line | When there is something to pay, if a super admin wrote it |
| `paidOnText`, `paidWithText` | When and how it was paid | Only `tap1k.invoice.paid` |
| `renewByText` | Last day taps still work | The two `period` events and `tap1k.taps.stopping` |
| `stopsOnText` | First day taps are off | The same three |
| `daysLeftText` | "7 days", "1 day" | Only `tap1k.period.ending` |

A field that isn't filled in is empty text, never missing. **Show the QR picture only in the
`tap1k.invoice.created` email.** In the others `qrImageUrl` can be empty, and an empty picture looks broken.
`raw` has the plain numbers and dates. Emails don't need it.

### Samples

One of each, made by the same code as the real ones:

```
cd backend
npx ts-node src/scripts/send-sample-billing-events.ts "<the address from step 2>"
```

They go to `owner@example.com`, which can't receive mail. To see the emails, add
`--email=<your own address>`. For just one kind, add `--only=tap1k.invoice.created`. The buttons and the QR
picture in samples don't lead anywhere real.

## Good to know

- Who gets them: the first owner added to the place. An owner with no email gets nothing.
- Free and demo places send nothing.
- The emails load their logos from the website: `frontend/public/brand/tap1k-email.png` and `ascendex-email.jpg`.
  Don't move or rename them, or the logos break in emails already sent too.
- The team gets a hidden copy of every email, and an alert when a place pays and when taps stop the next day.
- GoHighLevel adds an unsubscribe link to these emails. An owner who uses it may stop getting them.
- While the workflow is a draft, its address still answers 200, but nothing runs and no email goes out. So the
  server would count those events as sent: publish first, then set `BILLING_EVENTS_URL`.
- If GoHighLevel doesn't answer, Tap1k tries again after 1, 5 and 15 minutes, then 1, 3, 6, 12 and 24 hours,
  and then gives up. The tries need the server to be awake. Billing itself never waits for any of this.
- A waiting "invoice" email is dropped if the invoice was paid or cancelled in the meantime.
- In rare cases the same event can arrive twice. Its `id` is the same both times, also in the header
  `X-Tap1k-Event-Id`.
- Events are in the table `BillingEvent`: PENDING, SENT, SKIPPED (no longer true) or DEAD (gave up). They are
  deleted after 90 days.
- The names of the fields and types are fixed, because workflows use them. Add new ones, never rename.

## Every event

### tap1k.invoice.created

- **When:** Someone asked for more blocks or a renewal, so there is an invoice to pay.
- **GoHighLevel does:** Send the invoice email. **The only email with the QR picture.**

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.invoice.created",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000/qr.png",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "GCash: Sample Name, Bank: Sample Bank, Sample Name",
    "paidOnText": "",
    "paidWithText": "",
    "lastDayText": "December 29, 2026",
    "renewByText": "",
    "stopsOnText": "",
    "daysLeftText": ""
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2026-12-29",
    "stopsOn": "2027-01-06",
    "daysLeft": 7,
    "onTrial": false
  }
}
```

### tap1k.invoice.paid

- **When:** The invoice was paid, online or marked by a super admin. `lastDayText` is the new last paid day.
- **GoHighLevel does:** Send the thank you email.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.invoice.paid",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "",
    "paidOnText": "December 23, 2026",
    "paidWithText": "GCash",
    "lastDayText": "January 29, 2027",
    "renewByText": "",
    "stopsOnText": "",
    "daysLeftText": ""
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2027-01-29",
    "stopsOn": "2027-02-06",
    "daysLeft": 38,
    "onTrial": false
  }
}
```

### tap1k.invoice.cancelled

- **When:** The invoice was cancelled.
- **GoHighLevel does:** **No email.** Sent for the record.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.invoice.cancelled",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "",
    "paidOnText": "",
    "paidWithText": "",
    "lastDayText": "December 29, 2026",
    "renewByText": "",
    "stopsOnText": "",
    "daysLeftText": ""
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2026-12-29",
    "stopsOn": "2027-01-06",
    "daysLeft": 7,
    "onTrial": false
  }
}
```

### tap1k.period.ending

- **When:** 7 days before the end, and again on the last day. `daysLeftText` says which: "7 days" or "1 day", today included. If the server was asleep on day 7, the first one comes later with the true number, such as "5 days".
- **GoHighLevel does:** Send the "ends soon" email. Print `daysLeftText`, don't compare it.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.period.ending",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000/qr.png",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "GCash: Sample Name, Bank: Sample Bank, Sample Name",
    "paidOnText": "",
    "paidWithText": "",
    "lastDayText": "December 29, 2026",
    "renewByText": "January 5, 2027",
    "stopsOnText": "January 6, 2027",
    "daysLeftText": "7 days"
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2026-12-29",
    "stopsOn": "2027-01-06",
    "daysLeft": 7,
    "onTrial": false
  }
}
```

### tap1k.period.ended

- **When:** The day after the last paid day. The 7 extra days start.
- **GoHighLevel does:** Send the "it ended, please renew" email.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.period.ended",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000/qr.png",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "GCash: Sample Name, Bank: Sample Bank, Sample Name",
    "paidOnText": "",
    "paidWithText": "",
    "lastDayText": "December 29, 2026",
    "renewByText": "January 5, 2027",
    "stopsOnText": "January 6, 2027",
    "daysLeftText": ""
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2026-12-29",
    "stopsOn": "2027-01-06",
    "daysLeft": 0,
    "onTrial": false
  }
}
```

### tap1k.taps.stopping

- **When:** The last of the 7 extra days. Taps are off from tomorrow (`stopsOnText`).
- **GoHighLevel does:** Send the "taps stop tomorrow" email.

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "type": "tap1k.taps.stopping",
  "version": 1,
  "occurredAt": "2026-12-23T01:00:00.000Z",
  "contact": {
    "email": "owner@example.com",
    "firstName": "Sam",
    "lastName": "Sample",
    "ownerName": "Sam Sample",
    "placeName": "Sample Gym",
    "tenantId": "00000000-0000-4000-8000-000000000002"
  },
  "data": {
    "invoiceNumber": "3",
    "amountText": "₱1,497",
    "whatForText": "One month, 3 blocks",
    "payUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000",
    "qrImageUrl": "https://app.example.com/pay/0000000000000000000000000000000000000000000000000000000000000000/qr.png",
    "billingUrl": "https://app.example.com/billing",
    "howToPayText": "GCash: Sample Name, Bank: Sample Bank, Sample Name",
    "paidOnText": "",
    "paidWithText": "",
    "lastDayText": "December 29, 2026",
    "renewByText": "January 5, 2027",
    "stopsOnText": "January 6, 2027",
    "daysLeftText": ""
  },
  "raw": {
    "invoiceId": "00000000-0000-4000-8000-000000000003",
    "amount": 1497,
    "currency": "PHP",
    "coversFrom": "2026-12-30",
    "coversTo": "2027-01-29",
    "lastDay": "2026-12-29",
    "stopsOn": "2027-01-06",
    "daysLeft": 0,
    "onTrial": false
  }
}
```
