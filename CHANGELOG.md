# Changelog

## 0.2.0 (2026-12-02)

Back up before updating. The database updates itself on first start and cannot be opened by 0.1 afterwards.

**New**
- The product is now called Own Your Email (it was Mailroom). Settings names, the data file and the repository address keep the old name, so nothing breaks.
- Text messages: text campaigns and automation steps through Twilio, separate consent per phone number, STOP and START handling, daytime-only marketing texts. See docs/TEXTING.md.
- Email editor: word-processor formatting (font, size, color per word), saved signatures, a From name and reply-to per email.
- Image upload for emails and the logo.
- Sign-up forms can ask people to confirm by email first (on by default for new forms), and take at most 300 sign-ups an hour each.
- `node server/cli.js backup` and `node server/cli.js reset-owner-password`.
- The review step lists everything that is missing at once, shows how long the send will take, and puts the chosen start time on the button.
- A finished practice run offers "Send this for real".

**Fixed**
- Picking a send time now selects "Start at". Before, the campaign could start right away.
- The welcome series starter could not be turned on in a brand with one list.
- Starter text in [brackets] can no longer go live.
- Escape or a click outside a dialog no longer throws away what was typed without asking.
- Rate limits could be dodged with a forged `X-Forwarded-For` header or a trailing slash. Sign-in is also limited per account now.
- Anyone could make the server read a 25 MB request. Public requests are capped at 256 KB.
- A mail server setting can no longer point at a private or local address.
- Stopping the app in the middle of a send marked a delivered email as failed. It now finishes that message first.
- The backup instructions named two files; copying only those could lose recent data. Back up the whole data folder, or use the backup command.
- The app refuses to start with a database but no `secret.key`, and refuses a database made by a newer version.
- Contrast of secondary text, the focus ring and form borders; keyboard focus after changing page; focus stays inside dialogs.

**Licence**
- From this version: Functional Source License 1.1 with MIT future licence. 0.1.0 stays MIT.

## 0.1.0 (2026-12-01)

First public version, under MIT.
