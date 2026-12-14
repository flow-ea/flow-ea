---
title: "Run it on a server"
sidebar:
  order: 2
---

`docker-compose.server.yml` runs published images with Keycloak in production mode at `/auth` and no seeded users. HTTPS comes from Nginx Proxy Manager on another machine. The server needs Docker with Compose, `openssl`, and at least 4 GB of memory, and the domain's DNS record points at the proxy.

The images must be published first, so the workflow must have run on `main`. Then, from a checkout:

```sh
tar czf flow-ea-server.tgz docker-compose.server.yml infra/postgres infra/backup \
  infra/keycloak/flow-ea-realm.server.json infra/keycloak/themes scripts/setup-server.sh scripts/backup.sh scripts/restore.sh
scp flow-ea-server.tgz <server>:
```

On the server:

```sh
mkdir flow-ea && tar xzf flow-ea-server.tgz -C flow-ea && cd flow-ea
scripts/setup-server.sh https://flow-ea.example.com
```

It asks for the address Nginx Proxy Manager reaches this server on, a GitHub username and a classic token with `read:packages`. It then writes `.env` with new passwords, starts the stack, and prints how to create the first user. Keep a copy of `.env` somewhere safe.

**Nginx Proxy Manager** needs one proxy host for the domain, with an SSL certificate and Force SSL on, and **Websockets Support** on, forwarding over `http` to `PROXY_BIND`, port `WEB_PROXY_PORT` (8080 unless you change it). Without Websockets Support, editing and share links still work, but nobody sees anyone else's changes or cursors until they reload. The web container sends `/auth` on to Keycloak itself. Add this to the proxy host's Advanced tab:

```nginx
client_max_body_size 500m;
proxy_read_timeout 600s;
proxy_send_timeout 600s;
proxy_buffer_size 128k;
proxy_buffers 4 256k;
```

**Limit that port to the proxy.** Traffic between the two machines is not encrypted, and anyone who reaches the port skips the proxy. Use a private network if there is one. Docker's published ports bypass `ufw`, so use your provider's firewall, or Docker's own chain, replacing the proxy's address:

```sh
sudo iptables -I DOCKER-USER -p tcp -m conntrack --ctorigdstport 8080 --ctdir ORIGINAL ! -s <proxy-address> -j DROP
```

That rule does not survive a reboot unless you save it, for example with `iptables-persistent`.

**Keycloak's admin console** is refused by the web container, along with the `master` realm: under `/auth` it passes on only the `flow-ea` realm and the static files its pages use, and answers 404 to everything else. Reach the console through a tunnel: `ssh -L 8180:localhost:8180 <server>`, then http://localhost:8180/auth/admin. This depends on the `master` realm's Frontend URL being `http://localhost:8180/auth`, which the setup script sets, because the console otherwise signs in through the public address, where it is blocked. So the tunnel must use local port 8180.

**Updates.** Watchtower checks at 03:00 in the `TZ` set in `.env`, and replaces the API and web containers when `main` has a newer image. It leaves everything else alone. Every push to `main` that passes the workflow's tests therefore goes live the next night, and those tests do not include the browser tests. The API applies migrations as it starts.

**If an update goes wrong.** Migrations only go forward, and Watchtower has no rollback. If a migration fails, the API does not start and its logs say why, with `docker compose logs api`. To go back, set `FLOW_EA_VERSION` in `.env` to an earlier tag such as `sha-<commit>`, run `docker compose up -d`, and restore a backup with `scripts/restore.sh` if the database has changed. Pulling by hand needs `export DOCKER_CONFIG="$PWD/.docker"` first, which is where the setup script logs in. Stop Watchtower first if `FLOW_EA_VERSION` stays on a moving tag.

**Backups** are taken in the first hour of each day, so one is at most about 3 hours old at the update, and work done since then is not in it. They stay on the server, unencrypted, so losing its disk loses them too. That is this installation's choice, and it does not meet N17's 24-hour recovery point for that failure.
