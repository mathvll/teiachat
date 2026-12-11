# Security policy

teiachat is meant for trusted networks: your LAN or your Tailscale tailnet.

## Model

- On a tailnet, identity comes from Tailscale (`tailscale whois` on the peer IP, decided by the server).
  Run with `--host tailnet` and use Tailscale ACLs to control who can join.
- On a plain LAN, anyone who can reach the port can join and choose a display name. Each browser gets a random
  token, stored only as a SHA-256 hash.
- The WebSocket origin check blocks other websites from connecting through a visitor's browser.
- On the tailnet, teiachat serves HTTPS/`wss://` with the machine's Tailscale certificate when the tailnet has
  HTTPS certificates enabled (`--https auto`, the default), on top of WireGuard. On a LAN, traffic is plain
  `http://`/`ws://` and is not encrypted.

## Reporting a vulnerability

Please report privately rather than in a public issue.
Use GitHub's private vulnerability reporting: **Security → Report a vulnerability** on
https://github.com/mathvll/teiachat/security/advisories/new
