# Security policy

teiachat is meant for trusted networks: your LAN or your Tailscale tailnet.

## Model

- On a tailnet, identity comes from Tailscale (`tailscale whois` on the peer IP, decided by the server).
  Run with `--host tailnet` and use Tailscale ACLs to control who can join.
- On a plain LAN, anyone who can reach the port can join and choose a display name. Each browser gets a random
  token, stored only as a SHA-256 hash.
- The WebSocket origin check blocks other websites from connecting through a visitor's browser.
- Private channels and 1x1s are enforced by the server: only members receive, read, or post. They are not
  end-to-end encrypted: whoever can read the database file on the server machine can read them.
- Roles (the Anfitrião) are only set from the server machine (`teiachat anfitriao`, `--anfitriao`), never by a
  client.
- On the tailnet, teiachat serves HTTPS/`wss://` with the machine's Tailscale certificate when the tailnet has
  HTTPS certificates enabled (`--https auto`, the default), on top of WireGuard. On a LAN, traffic is plain
  `http://`/`ws://` and is not encrypted.
- Push notifications (Web Push) are sent from the server to the browser's push service (Apple, Google, Mozilla,
  Microsoft) with a VAPID key generated on first run and kept in the database. The payload is encrypted end to end
  to the subscribed browser (RFC 8291); the push service sees only the timing and size. With message preview off,
  the payload holds only the sender and the conversation name. Subscriptions are accepted only for those push
  services (https, default port), so a client can't make the server send requests to arbitrary hosts.
  Subscriptions that the push service reports as gone are deleted.

## Reporting a vulnerability

Please report privately rather than in a public issue.
Use GitHub's private vulnerability reporting: **Security → Report a vulnerability** on
https://github.com/mathvll/teiachat/security/advisories/new
