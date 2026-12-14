---
title: "On AWS Lightsail, with Nginx Proxy Manager"
sidebar:
  order: 6
---

`docker-compose.lightsail.yml` is the server stack with Nginx Proxy Manager as one of its services, for a single instance. The web container publishes no port, and the proxy reaches it by name on the Compose network, so nothing can skip the proxy. Keycloak is capped at 1 GB, because Java otherwise sizes its heap from the whole instance. Use an x86 instance, as the images are amd64 only, with at least 4 GB of memory.

**The instance.** Attach a static IP and point the domain's DNS at it. In the instance's firewall, allow 80 and 443, and 22 only from your own address. Leave 81 closed: it is the proxy's admin screen, which is bound to `127.0.0.1`.

**Install.** The setup script expects the file to be called `docker-compose.server.yml`, so rename it when packing:

```sh
tar czf flow-ea-server.tgz --transform 's/docker-compose.lightsail.yml/docker-compose.server.yml/' \
  docker-compose.lightsail.yml infra/postgres infra/backup \
  infra/keycloak/flow-ea-realm.server.json infra/keycloak/themes scripts/setup-server.sh scripts/backup.sh scripts/restore.sh
scp flow-ea-server.tgz <server>:
```

Then unpack it and run `scripts/setup-server.sh` as above. When it asks for the address Nginx Proxy Manager reaches this server on, press Enter, as this file does not use it.

**The proxy.** Open a tunnel with `ssh -L 8181:localhost:81 <server>`, go to http://localhost:8181, set the admin account, and add one proxy host:

| Setting | Value |
|---|---|
| Domain Names | The domain in `FLOW_EA_URL` |
| Scheme, Forward Hostname, Forward Port | `http`, `web`, `80` |
| Websockets Support | On |
| SSL | Request a new Let's Encrypt certificate, with Force SSL on |

DNS must already point at the instance, and port 80 be open, for the certificate to be issued. Add this to the proxy host's Advanced tab:

```nginx
client_max_body_size 500m;
proxy_read_timeout 600s;
proxy_send_timeout 600s;
proxy_buffer_size 128k;
proxy_buffers 4 256k;
proxy_request_buffering off;
```

**Rate limits.** This setup has none, unlike the Nginx site above, because Nginx Proxy Manager's proxy host screen does not offer them. Keycloak's brute-force detection still protects sign-in.

**Backups.** The nightly backup holds the database only. The proxy's settings and certificates are in the `proxy-data` and `proxy-letsencrypt` volumes, and none of it leaves the disk. Turn on Lightsail's automatic snapshots, which cover those volumes and the backups, and survive the loss of the instance.
