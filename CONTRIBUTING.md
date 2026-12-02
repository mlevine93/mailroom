# Contributing

Thanks for helping. Bug reports, fixes, docs and new sending-service adapters are all welcome.

## Ground rules

- **No dependencies.** Own Your Email runs on Node's standard library alone (including `node:sqlite`). That is what makes it easy to install, so a change that adds a package will not be merged.
- **No build step.** The interface is plain JavaScript modules served as-is.
- **Tests for behavior changes.** Anything that touches sending, consent, unsubscribes or logins needs a test in `test/`.
- **Never send twice.** When in doubt, Own Your Email marks an email failed rather than risk a duplicate. Keep it that way.

## Running it

```
node server/index.js     # http://localhost:4455
npm test                 # all tests
```

Node 22.13 or newer.

## Where things are

See the table in the [README](README.md#how-it-is-put-together). Database changes go in a new entry in `MIGRATIONS` in `server/db.js`. Never edit an old one.

## Adding a sending service

An adapter is one function: see `server/providers/resend.js` and its entry in `PROVIDERS` in `server/sender.js`. It receives the brand's saved settings and one message (`from`, `to`, `subject`, `html`, `text`, `headers`, `idempotencyKey`) and returns `{ id }`, or throws. Mark the error so Own Your Email knows what to do: `permanent: true` when retrying cannot help, `ambiguous: true` when the email may already have gone out (it is then never retried). Any other error is retried later.

## Pull requests

1. Fork, branch, make the change.
2. `npm test` passes.
3. Describe what changed and why, in plain words.

Security problems: see [SECURITY.md](SECURITY.md), not a public issue.
