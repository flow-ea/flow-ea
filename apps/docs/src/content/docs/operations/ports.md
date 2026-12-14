---
title: "Ports and forwarding"
sidebar:
  order: 7
---

These are all the ports a server needs, for each way of running it. WebSockets for live editing use the same ports as everything else. Postgres, Redpanda and the API publish no ports in any of these stacks, so nothing should forward to them.

**Proxy on another machine** (`docker-compose.server.yml`):

| From | Port | Goes to | Notes |
|---|---|---|---|
| Internet | 80, 443 | Nginx Proxy Manager, on the proxy machine | Forward both on any router or firewall in front of it. 80 is for HTTPS redirects and Let's Encrypt |
| The proxy machine only | `PROXY_BIND`:`WEB_PROXY_PORT` (8080 by default) | Web container, port 80 | The proxy host's forward. If you change the port, change `--ctorigdstport` in the `DOCKER-USER` rule to match |
| Your own address only | 22 | SSH on the server | Needed for the tunnel |
| Your machine, through an SSH tunnel | `127.0.0.1:8180` on the server | Keycloak, port 8080 | Admin console |

**Proxy on the same machine, in the cloud** (`docker-compose.server.yml`, with `PROXY_BIND=127.0.0.1`):

| From | Port | Goes to | Notes |
|---|---|---|---|
| Internet | 80, 443 | Nginx, on the host | 80 is for HTTPS redirects and Let's Encrypt |
| Nginx, on the same machine | `127.0.0.1:8080` | Web container, port 80 | `WEB_PROXY_PORT`, which must match `proxy_pass` in the Nginx site |
| Your own address only | 22 | SSH on the server | Or the provider's session manager or a VPN |
| Your machine, through an SSH tunnel | `127.0.0.1:8180` on the server | Keycloak, port 8080 | Admin console |

**On Lightsail** (`docker-compose.lightsail.yml`):

| From | Port | Goes to | Notes |
|---|---|---|---|
| Internet | 80, 443 | `proxy` container, ports 80 and 443 | 80 is for HTTPS redirects and Let's Encrypt |
| `proxy` container | `web:80`, on the Compose network | Web container, port 80 | The proxy host's forward. Not published on the instance |
| Your own address only | 22 | SSH on the instance | Needed for the tunnels |
| Your machine, through an SSH tunnel | `127.0.0.1:81` on the instance | `proxy` container, port 81 | Nginx Proxy Manager's admin screen |
| Your machine, through an SSH tunnel | `127.0.0.1:8180` on the instance | Keycloak, port 8080 | Admin console |

Only the rows from the internet, your own address or the proxy machine need a firewall rule. Ports bound to `127.0.0.1` are reached through the tunnel, so never open them on the firewall.

To open both Lightsail tunnels at once, run `ssh -L 8181:localhost:81 -L 8180:localhost:8180 <server>`. The local port for the admin screen can be any free one, and 8181 avoids needing root for a port below 1024. Keycloak's local port must be 8180, as described under [Run it on a server](/docs/operations/server/).
