# Security

Own Your Email holds people's email addresses and the keys to your sending accounts, so security reports are welcome and taken seriously.

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private reporting instead: on this repository, go to **Security** → **Report a vulnerability**.

Include what you found, how to reproduce it, and what someone could do with it. You should get a reply within a week. Once a fix is out, you will be credited in the release notes unless you prefer not to be.

## Supported versions

Only the latest release gets security fixes. Update by syncing your fork (see [docs/INSTALL.md](docs/INSTALL.md#updating)).

## What Own Your Email does to protect you

- Passwords are stored as scrypt hashes. Sending keys and passwords are encrypted at rest with a key kept beside the database.
- Sessions are HttpOnly, SameSite=Strict cookies with a CSRF token on every change.
- On a public server the owner account can only be created with the `SETUP_TOKEN` code.
- Invite and new-password links are stored hashed, work once and expire.
- Click-tracking redirects are signed, so Own Your Email cannot be used as an open redirect.
- Site keys can only write to their own brand.

## Your part

- Keep `SETUP_TOKEN`, `secret.key` and your sending keys private.
- Run it behind HTTPS (Railway does this for you).
- Back up the data folder and keep the backups private: they contain your subscribers.
