# Own Your Email browser extension

Two jobs, from the toolbar button:

- **Add a person.** Opens on any page (Gmail, a Shopify customer, a Stripe receipt) and offers the email addresses it finds there. Pick one, add a first name and a list, and they are saved to your brand. Marketing consent stays off unless you tick that they asked.
- **Import this email.** On an email's "view in browser" page (Mailchimp, Klaviyo, any web version) or an app's email preview, saves the email as raw HTML in your saved emails, with scripts removed. Check names, links and the unsubscribe footer before sending it.

It reads a page only when you press the toolbar button on it, and only talks to your own Own Your Email server with your site API key.

## Try it

1. In Own Your Email, open the brand's Settings, find **Connect your website** and press **New key**.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and choose this `extension` folder.
3. The settings page opens from the extension's **Settings** link. Paste the key and press **Save and check**.

## Server routes it uses

- `GET /api/v1/lists`: the brand's name and lists; also checks the key.
- `POST /api/v1/identify`: adds or updates a person (see [docs/API.md](../docs/API.md)).
- `POST /api/v1/templates` `{ name, subject, html, source_url }`: saves an email.

## Before the Chrome Web Store

Still to do: toolbar icons (16, 32, 48, 128 px), store screenshots, a privacy policy page, and the store listing.
