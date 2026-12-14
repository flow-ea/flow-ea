---
title: "In the cloud, with the proxy on the same machine"
sidebar:
  order: 5
---

The stack does not change, only what is in front of it.

**Firewall.** Use the provider's firewall (an AWS Security Group, for example), which sits outside the machine, so Docker's published ports cannot bypass it the way they bypass `ufw`. Allow inbound 443 and, for HTTPS redirects and Let's Encrypt, 80. Allow SSH only from your own address, or close it and use the provider's session manager or a VPN such as Tailscale. You still need a way in for the Keycloak admin tunnel. Allow nothing else: Postgres, Redpanda and the API publish no ports, and Keycloak's is bound to `127.0.0.1`.

**Proxy.** Answer `127.0.0.1` when the setup script asks for the proxy's address (it becomes `PROXY_BIND` in `.env`), so that the web container is reachable only through the proxy. The proxy must set `X-Forwarded-Proto`, which the web container passes on to Keycloak; without it, sign-in fails, because the realm requires HTTPS for external requests. A minimal Nginx site, with the certificate from Certbot, and rate limits on sign-in and the API:

```nginx
limit_req_zone $binary_remote_addr zone=auth:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=api:10m rate=50r/s;

map $http_upgrade $connection_upgrade {
  default upgrade;
  '' '';
}

server {
  listen 80;
  server_name flow-ea.example.com;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  http2 on;
  server_name flow-ea.example.com;
  ssl_certificate     /etc/letsencrypt/live/flow-ea.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/flow-ea.example.com/privkey.pem;

  client_max_body_size 500m;
  proxy_read_timeout 600s;
  proxy_send_timeout 600s;
  proxy_buffer_size 128k;
  proxy_buffers 4 256k;
  proxy_request_buffering off;

  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  # Live collaboration upgrades /api requests to WebSockets.
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $connection_upgrade;

  location /auth/ {
    limit_req zone=auth burst=20 nodelay;
    proxy_pass http://127.0.0.1:8080;
  }
  location /api/ {
    limit_req zone=api burst=100 nodelay;
    proxy_pass http://127.0.0.1:8080;
  }
  location / {
    proxy_pass http://127.0.0.1:8080;
  }
}
```

**Brute-force protection.** The server realm turns on Keycloak's brute-force detection: after 10 failed sign-ins within 12 hours, an account is locked for a minute, and each further failure lengthens the lockout, up to 15 minutes. The lock is temporary, so nobody is shut out for good. The realm is imported only when it is first created, so a server set up before this was added needs it turned on through the admin tunnel, under the `flow-ea` realm's Realm settings, Security defenses, Brute force detection, with the same values.

**A WAF** (AWS WAF, Cloudflare and the like) is optional: every route needs a sign-in, and the rate limits and brute-force detection above cover sign-in. If you add one, note:

- AWS WAF attaches to a load balancer or CloudFront, not to an instance. An Application Load Balancer can then take the place of Nginx, terminating TLS with an ACM certificate, and it supports WebSockets. Forward to the web container's port, with the Security Group allowing it only from the load balancer.
- The `AWSManagedRulesCommonRuleSet` rule `SizeRestrictions_BODY` blocks request bodies over 8 KB, which refuses imports (up to 500 MB) and large diagram edits. Its SQL injection and XSS rules can also match ordinary JSON, such as attribute values with `<` or quotes. Set those rules to count, or exclude `/api/` from them, and watch the counts before blocking.
- Cloudflare's free plan limits a request body to 100 MB, which limits the size of an import.
