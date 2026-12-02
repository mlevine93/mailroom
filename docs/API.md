# API for your website

Three calls let your site tell Own Your Email about people and what they do. Create a key in **Settings → Connect your website → New key**. Each key works for one brand.

**Call these from your server only.** The key is a secret, and the endpoints do not answer browser (CORS) requests. For a sign-up box on a page, use a Sign-up form.

Every request is JSON with these headers:

```
Authorization: Bearer YOUR_KEY
Content-Type: application/json
```

## POST /api/v1/identify

Adds or updates a person.

| Field | Type | Notes |
|---|---|---|
| `email` | text, required | |
| `first_name`, `last_name` | text | A blank value does not erase a saved name |
| `props` | object | Your own details, such as `{ "plan": "gold" }`. Merged with what is saved. Values are text, numbers or true/false |
| `lists` | array | List names or ids. Joining a list can start an automation |
| `consent` | `true` | They asked for marketing email just now. Must be the JSON value `true`, not the text `"true"`. Without it the person is saved with no consent and gets no marketing email |
| `consent_source` | text | Where they agreed, for your records. Example: `"website footer form"` |
| `resubscribe` | `true` | Only when the person themself opted back in after unsubscribing |
| `phone` | text | Mobile number. A 10-digit number is read as the brand's home country |
| `sms_consent` | `true` | They gave written agreement to marketing texts at this number just now |
| `sms_consent_source` | text | Where they agreed to texts |

Answer: `{ "ok": true, "created": true, "id": 12, "status": "subscribed", "sms_status": "none" }`

A person who unsubscribed stays unsubscribed unless `resubscribe` is `true`. A person who texted STOP can only opt back in by texting START.

## POST /api/v1/track

Records something a person did, and starts any automation tied to that event.

| Field | Type | Notes |
|---|---|---|
| `email` | text, required | The person is created if new (without marketing consent) |
| `event` | text, required | Example: `"Package Shipped"`. Spelling must match the automation exactly |
| `props` | object | Details the email can use, such as `{{ event.item }}`. 16,000 characters at most |
| `value` | number | A money amount, if there is one |
| `time` | number or text | When it happened: milliseconds, or an ISO date. Default: now |
| `dedupe_key` | text | The same key twice is recorded once, so retries are safe. Use your own order or shipment id |
| `profile` | object | `first_name`, `last_name`, `props` to save on the person at the same time |

Answer: `{ "ok": true, "recorded": true }`. `recorded` is `false` when the `dedupe_key` was seen before.

## POST /api/v1/unsubscribe

`{ "email": "ann@example.com" }` records an email opt-out that reached you some other way (a reply, a phone call).

## POST /api/v1/forms/TOKEN

The address behind each Sign-up form. This one may be called from a browser. Send `{ "email": "…", "first_name": "…" }`. With "confirm by email first" switched on, the person is added only after pressing the button in the confirmation email.

## Limits and errors

| Call | Limit per sender address |
|---|---|
| identify, unsubscribe | 600 a minute |
| track | 1,200 a minute |
| forms | 12 a minute, and 300 sign-ups an hour per form |

| Status | Meaning |
|---|---|
| 400 | Something in the request is wrong. `error` says what |
| 401 | The key is missing or not valid |
| 415 | The body was not sent as JSON |
| 429 | Too many requests. Wait a minute |

Requests over 256 KB are refused.
