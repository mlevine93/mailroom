# Install Own Your Email

Own Your Email is one Node program and one SQLite file. Pick where it runs:

| Where | Cost | Good for |
|---|---|---|
| [Railway, one click](#one-click-railway) | Hobby plan, about $5 a month (check [railway.com/pricing](https://railway.com/pricing)) | Most people. No server to look after |
| [Railway, by hand](#railway-by-hand) | Same | People who want their own fork to change the code |
| [Any server with Docker](#docker-on-your-own-server) | A small VPS is typically a few dollars a month | People who already run a server |
| [Your own computer](#try-it-on-your-own-computer) | Free | Trying it out. Cannot go live |

All of them need a sending service as well. Read [SENDING.md](SENDING.md) before you go live.

---

## One-click Railway

About 3 minutes. You need a [Railway](https://railway.com) account.

1. Click [![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/akZG9w?referralCode=7CpDFq) and then **Deploy**.
2. Railway builds Own Your Email with permanent storage at `/data`, a public address, and a random `SETUP_TOKEN`. Wait until the service shows **Online** (a couple of minutes).
3. Open the service → **Variables** → copy the value of `SETUP_TOKEN`.
4. Open the address shown under the service name. On **Set up Own Your Email**, enter your email, a password of at least 10 characters, and the `SETUP_TOKEN` value.

Done. Next: [add your first brand](#after-installing).

To change the code yourself later, use **Eject** in the service's Settings → Source, which copies the repository into your own GitHub.

---

## Railway by hand

About 10 minutes. You need a [GitHub](https://github.com) account and a [Railway](https://railway.com) account.

### 1. Copy the code to your GitHub

Fork this repository (the **Fork** button at the top of its GitHub page). Railway will build from your copy, and you can pull in updates later.

### 2. Create the project

1. In Railway, click **New** → **GitHub Repository** and pick your fork.
2. Railway creates a service and starts building. The first build fails with "No disk attached". That is expected: Own Your Email refuses to run without permanent storage, so nothing can be lost.

### 3. Add permanent storage

1. Right-click the service → **Attach volume**.
2. Mount path: `/data`. Press Enter.

Everything Own Your Email knows lives on this volume: people, emails, history, and the secret key that protects your stored passwords.

### 4. Give it a public address

1. Open the service → **Settings** → **Networking** → **Generate Domain**.
2. Port: `8080`. Click **Generate Domain**.

You get an address like `yourapp-production-1234.up.railway.app`. Unsubscribe links, tracking and sign-up forms point at it. You can add your own domain here later (for example `mail.yourbusiness.com`).

### 5. Set two variables

Open **Variables** → **New Variable** and add:

| Name | Value |
|---|---|
| `PORT` | `8080` |
| `SETUP_TOKEN` | A long random code you make up and keep private. It is asked for once, when you create the owner account. |

To make a random code in a terminal:

```
node -e "console.log(require('crypto').randomBytes(18).toString('base64url'))"
```

Railway may suggest `PUBLIC_URL` and `HOST` variables it found in the code. **Do not add them.** Own Your Email reads Railway's own address, and the suggested `PUBLIC_URL` (localhost) would break every link in your emails.

### 6. Deploy

Click **Deploy** at the top of the canvas. When it turns green, open your address. You should see **Set up Own Your Email**.

### 7. Create the owner account

Enter your email, a password of at least 10 characters, and the `SETUP_TOKEN` code. After this the code is never used again.

Next: [add your first brand](#after-installing).

---

## Docker on your own server

Needs Docker and a domain pointed at the server, with HTTPS in front (Caddy, nginx or your host's proxy).

```
git clone https://github.com/mlevine93/ownyouremail.git
cd ownyouremail
docker build -f docker/Dockerfile -t ownyouremail .
docker run -d --name ownyouremail --restart unless-stopped \
  -p 127.0.0.1:4455:4455 \
  -v ownyouremail-data:/data \
  -e PUBLIC_URL=https://mail.yourbusiness.com \
  -e SETUP_TOKEN="paste-your-random-code-here" \
  -e TRUST_PROXY=1 \
  ownyouremail
```

Point your HTTPS proxy at `127.0.0.1:4455`. With Caddy the whole config is:

```
mail.yourbusiness.com {
  reverse_proxy 127.0.0.1:4455
}
```

Without Docker: install Node 22.13 or newer, copy `.env.example` to `.env`, fill it in, and run `node server/index.js` under a process manager such as systemd. Keep `MAILROOM_DATA` on a disk that survives restarts.

---

## Try it on your own computer

Needs [Node](https://nodejs.org) 22.13 or newer.

```
git clone https://github.com/mlevine93/ownyouremail.git
cd ownyouremail
node server/index.js
```

Open http://localhost:4455. No setup code is needed on your own computer.

Automations and campaigns run in **test mode**: their emails are written to the Outbox instead of being sent. A brand cannot go live from `localhost`, because the links inside its emails would point at your computer. One exception: if you connect a sending service, the **Send a test** button does email the address you type in.

---

## After installing

1. **Add a brand** (one per business): name, From name and address, postal address (the law requires one in marketing email), colors.
2. **Connect sending**: [SENDING.md](SENDING.md).
3. **Bring your subscribers**: People → Import. Leave "Start automations" off for people already on your list.
4. **Build automations and emails**, and read them in the Outbox while the brand is in test mode.
5. **Connect your website**: Settings → Connect your website → New key, then the examples in the [README](../README.md#connect-your-website) and [API.md](API.md).
6. **Invite others**: Logins → Invite someone. Each person sees every brand or only the ones you choose.
7. **Go live**: Settings → Test mode or live → Go live.

Texting is optional: see [TEXTING.md](TEXTING.md).

Moving from another tool? See [Moving from another tool](../README.md#moving-from-another-tool).

## Backups

Everything is in the data folder (`/data` on Railway). **Back up the whole folder, never single files**: recent changes live in `mailroom.db-wal` until the app stops cleanly, so a copy of `mailroom.db` on its own can be missing data or even empty. The folder also holds `secret.key` (without it, saved sending keys can no longer be read and tracked links in emails already sent stop working) and `uploads/` (pictures used in your emails). If you set `APP_SECRET` instead, keep a copy of that value: it replaces `secret.key`. If you set `MAILROOM_DB`, back up that file's folder too.

The safest way, which works while the app is running:

```
node server/cli.js backup /path/to/keep/backups
```

It writes one complete, checked copy of the database plus `secret.key` and the uploads into a dated folder. Copy that folder off the machine.

- **Railway, Pro plan:** the service's **Backups** tab takes volume backups. Turn on a schedule.
- **Railway, Hobby plan:** the Backups tab can only show and restore backups; creating one or setting a schedule needs Pro. Instead, open the service's **Console** tab and run `node server/cli.js backup`. The copy is written to `/data/backups`, which is on the same disk as the live data, so it protects you from a bad update but not from losing the disk. Copy it off Railway as well. (This command has been run on a computer, not yet in Railway's Console.)
- **Your own server (Docker):** stop it for a few seconds, archive the volume, start it again. Own Your Email picks up where it left off.

  ```
  docker stop ownyouremail
  docker run --rm -v ownyouremail-data:/data -v "$PWD":/backup alpine tar czf "/backup/ownyouremail-$(date +%F).tgz" -C /data .
  docker start ownyouremail
  ```

  Then copy the `.tgz` file off the server. Without Docker, either run the backup command above, or stop the app, copy the whole data folder, and start it again.

## Restoring

1. Stop the app.
2. Empty the data folder and put every file from the backup into it (`mailroom.db`, `secret.key`, `uploads/`).
3. Start the app, sign in, and open the Outbox to check your history is there.

With Docker:

```
docker stop ownyouremail
docker run --rm -v ownyouremail-data:/data -v "$PWD":/backup alpine sh -c "rm -rf /data/* && tar xzf /backup/ownyouremail-DATE.tgz -C /data"
docker start ownyouremail
```

The app refuses to start if it finds a database without its `secret.key`, so a half-restored backup cannot quietly break your saved keys. Test a restore once before you need it.

## Locked out

- **A teammate forgot their password:** the owner opens Logins and makes them a new-password link.
- **The owner forgot theirs:** on the machine the app runs on (in Railway: the service's shell), run `node server/cli.js reset-owner-password`. It prints a link that works once, for one hour.

## Updating

Back up before every update, and read [CHANGELOG.md](../CHANGELOG.md) for anything a version asks you to do.

- **Railway, one click:** the service's Settings → Source → **Check for updates**.
- **Railway, by hand:** on GitHub, click **Sync fork** on your copy. Railway rebuilds on its own.
- **Docker:** `git pull`, `docker build -f docker/Dockerfile -t ownyouremail .`, then `docker stop ownyouremail && docker rm ownyouremail` and run the same `docker run` command as before. The data stays in the `ownyouremail-data` volume.

The database updates itself on start. Going back to an older version after that is not supported: the app refuses to open a database made by a newer one. Restore the backup you took instead.

When the app is told to stop, it finishes the message it is in the middle of sending first (up to 25 seconds).

## Settings reference

| Variable | What it does |
|---|---|
| `PUBLIC_URL` | The address inboxes reach. Not needed on Railway |
| `SETUP_TOKEN` | One-time code for creating the owner account. Required on a public server |
| `PORT` | Port to listen on. Default 4455 |
| `HOST` | Listen address. Default `127.0.0.1`, which is right behind a proxy on the same machine. `0.0.0.0` in a container; set for you on Railway |
| `MAILROOM_DB` | Optional path for the database file. Default: `mailroom.db` in the data folder |
| `TICK_MS` | How often the background worker runs, in milliseconds. Default 5000 |
| `ALLOW_LOCAL_LIVE` | `1` lets a brand go live on a localhost address. For development only |
| `ALLOW_PRIVATE_SMTP` | `1` allows a mail server on a private or local address. Off by default |
| `ALLOW_NEW_SECRET` | `1` starts with a new `secret.key` when the old one is lost. Saved sending keys must be entered again |
| `MAILROOM_DATA` | Data folder. Default `./data`; the volume on Railway |
| `APP_SECRET` | Optional. If unset, one is made and kept in the data folder |
| `TRUST_PROXY` | `1` behind a proxy that adds the visitor's address to `X-Forwarded-For` (the last entry is used). On by default on Railway |
