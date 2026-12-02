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

You get an address like `mailroom-production-1234.up.railway.app`. Unsubscribe links, tracking and sign-up forms point at it. You can add your own domain here later (for example `mail.yourbusiness.com`).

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
git clone https://github.com/mlevine93/mailroom.git
cd mailroom
docker build -f docker/Dockerfile -t mailroom .
docker run -d --name mailroom --restart unless-stopped \
  -p 127.0.0.1:4455:4455 \
  -v mailroom-data:/data \
  -e PUBLIC_URL=https://mail.yourbusiness.com \
  -e SETUP_TOKEN="paste-your-random-code-here" \
  -e TRUST_PROXY=1 \
  mailroom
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
git clone https://github.com/mlevine93/mailroom.git
cd mailroom
node server/index.js
```

Open http://localhost:4455. No setup code is needed on your own computer.

Automations and campaigns run in **test mode**: their emails are written to the Outbox instead of being sent. A brand cannot go live from `localhost`, because the links inside its emails would point at your computer. One exception: if you connect a sending service, the **Send a test** button does email the address you type in.

---

## After installing

1. **Add a brand** (one per business): name, From name and address, postal address (the law requires one in marketing email), colors.
2. **Connect sending**: [SENDING.md](SENDING.md).
3. **Bring your subscribers**: People → Import CSV. Leave "Start automations" off for people already on your list.
4. **Build automations and emails**, and read them in the Outbox while the brand is in test mode.
5. **Connect your website**: Settings → Site keys, then the examples in the [README](../README.md#connect-your-website).
6. **Invite others**: Logins → Invite someone. Each person sees every brand or only the ones you choose.
7. **Go live**: Sending settings → switch the brand to live.

Moving from another tool? See [Moving from another tool](../README.md#moving-from-another-tool).

## Backups

Everything is in the data folder (`/data` on Railway): `mailroom.db` and `secret.key`. Keep both. Without `secret.key`, saved sending keys can no longer be read and tracked links in emails already sent stop working. If you set `APP_SECRET` instead, keep a copy of that value: it replaces `secret.key`. If you set `MAILROOM_DB`, back up that file too.

- **Railway:** the service's **Backups** tab takes volume backups. Turn on a schedule.
- **Your own server (Docker):** stop it for a few seconds, archive the volume, start it again. Own Your Email picks up where it left off.

  ```
  docker stop mailroom
  docker run --rm -v mailroom-data:/data -v "$PWD":/backup alpine tar czf "/backup/mailroom-$(date +%F).tgz" -C /data .
  docker start mailroom
  ```

  Then copy the `.tgz` file off the server. Without Docker, do the same with your data folder: stop Own Your Email, copy the whole folder, start it.

## Updating

- **Railway, one click:** the service's Settings → Source → **Check for updates**.
- **Railway, by hand:** on GitHub, click **Sync fork** on your copy. Railway rebuilds on its own.

The database updates itself on start.
- **Docker:** `git pull`, `docker build -f docker/Dockerfile -t mailroom .`, then stop, remove and re-run the container with the same volume.

Back up before every update.

## Settings reference

| Variable | What it does |
|---|---|
| `PUBLIC_URL` | The address inboxes reach. Not needed on Railway |
| `SETUP_TOKEN` | One-time code for creating the owner account. Required on a public server |
| `PORT` | Port to listen on. Default 4455 |
| `HOST` | Listen address. `0.0.0.0` in a container or server; set for you on Railway |
| `MAILROOM_DATA` | Data folder. Default `./data`; the volume on Railway |
| `APP_SECRET` | Optional. If unset, one is made and kept in the data folder |
| `TRUST_PROXY` | `1` behind a proxy that sets `X-Forwarded-For`. On by default on Railway |
