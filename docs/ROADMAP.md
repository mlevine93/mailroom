# Roadmap and capability register

Built in phases so each one can be checked before the next starts. Status words: **Done** (built and tested as described), **Next**, **Later**, **Out of scope**.

## Phase 1: working product, local (done 2026-11-30)

| Capability | Status | Evidence |
|---|---|---|
| Multiple brands, fully separate data | Done | `test/engine.test.js` "brands stay separate", "a key only ever writes to its own brand" |
| Owner sign-in, sessions, CSRF guard, rate limits | Done | http test: 401 without session, 403 on bad token, second setup refused |
| Profiles, custom details, event history | Done | engine tests; profile screen checked in browser |
| Lists, segments (rule engine) | Done | "segments and rules" test |
| CSV import with consent handling; CSV export | Done | "import keeps unsubscribes…" test |
| Automations: list-join and event triggers, email / wait / split, filters, re-entry, exit event | Done | "welcome series" and "event flow" tests; builder checked in browser |
| Campaigns with approve step, scheduling, cancel | Done | "campaign" test; approve dialog and test run checked in browser |
| Block editor, HTML mode, merge tags, live preview | Done | render tests; editor checked in browser |
| Unsubscribe page, one-click header, suppression on bounce/complaint | Done | http test; consent test |
| Open and click tracking with signed redirect | Done | http test (tampered redirect refused) |
| Test mode and go-live guard | Done | "a brand in test mode never calls the sending service"; guard checked through the API |
| Sending: Resend, SMTP | Built | SMTP client tested against a local socket. Resend adapter reached the real service and handled a refusal. Neither has delivered a real email yet |
| Hosted sign-up forms | Done | http test |
| Resend bounce/complaint webhook | Built, untested against real webhooks | signature check follows the Svix scheme; needs a live endpoint to confirm |
| SPF / DKIM / DMARC checker | Built, not yet run against a real domain | |
| Safety rules from the 2026-11-30 code review (no blind retries, held mail on pause, test runs stay test runs, form cannot undo an unsubscribe, setup code on public servers) | Done | `test/safety.test.js` |

## Phase 2: first real brand

- Put it online (host, `PUBLIC_URL`, persistent disk, backups, uptime check). Online on Railway since 2026-12-01; backups schedule and uptime check still to set.
- Sending domain set up and verified with the chosen service.
- Rebuild the first brand's automations from its current tool, in test mode, and compare output email by email.
- Point the site's event calls at Mailroom, go live, switch the old tool off.
- Confirm real delivery, a real unsubscribe, a real bounce.

## Phase 3: parity items people expect

| Capability | Status | Note |
|---|---|---|
| Double opt-in for forms | Next | |
| Date-based triggers (birthday, renewal) without the site sending an event | Next | today the site sends the event on the day |
| "Wait until" a time of day or weekday | Next | |
| Revenue attributed to emails | Next | events already carry a value |
| A/B subject tests | Later | |
| Amazon SES, Postmark, Mailgun adapters | Later | adapter interface is one function |
| Importer that reads another tool's API directly | Later | CSV works today |
| Drag-and-drop block reordering, image upload | Later | images are linked by URL today |
| More than one sign-in, roles | Done 2026-12-01 | owner + members, per-brand access, invite and new-password links (`test/safety.test.js`) |
| Message retention / pruning | Later | every sent email's HTML is kept |
| SMS, push, on-site popups, product feeds | Out of scope | email only |

## Phase 4: open source release

| Item | Status |
|---|---|
| Install guide (Railway, Docker, local) | Done 2026-12-01: `docs/INSTALL.md` |
| Sending guide with free options and DNS steps | Done 2026-12-01: `docs/SENDING.md` |
| Security policy, contributing guide, bug template | Done 2026-12-01 |
| CI running the tests on Windows, macOS and Linux, plus a Docker build | Done 2026-12-01: `.github/workflows/test.yml` |
| Dockerfile | Done 2026-12-01. Built and started in CI, not yet run on a real server |
| One-click "Deploy on Railway" template | Done 2026-12-01. Test deploy came up with storage, address and a generated setup code |
| Screenshots in the README | Done 2026-12-01, from a demo with made-up sample businesses |
| Name check | Next |
| Brevo HTTPS adapter (a free option that works on Railway Hobby) | Later |

## Known limits

- One process and one SQLite file: no horizontal scaling. Segment evaluation walks every profile of the brand.
- If the process dies in the middle of a send, or an SMTP connection drops after the message was handed over, that one email is marked failed rather than retried, so nobody gets a duplicate. There is no resend button yet.
- A sign-up form cannot re-subscribe someone who unsubscribed (it cannot prove who is typing). They can use the link on the unsubscribe page, or the owner can mark them subscribed.
- Running an automation in test mode uses up each test person's one trip through it. Test with test addresses, not your real list.
- Open tracking over-counts (mail privacy features) and under-counts (blocked images).
