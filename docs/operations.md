# Running Flow

How to install, back up, restore and upgrade a Docker installation. `scripts/rehearse.sh` runs the backup, upgrade and restore below from start to finish on a separate stack, so a change to any of them can be tested without risk.

## Install

You need Docker with Compose, and at least 4 GB of memory.

```sh
cp .env.example .env     # then create its secrets, as below
mkdir -p backups         # so that the backup folder belongs to you and not to Docker
docker compose up -d --build
```

### Secrets in `.env`

`.env.example` holds development values such as `postgres-dev`. Replace them before the first `docker compose up`, because the database and Keycloak take their passwords only when they are first created. On a server, `scripts/setup-server.sh` does this for you, so skip this section.

| Secret | What it is | Read |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | The `postgres` superuser | When the database volume is created |
| `KEYCLOAK_DB_PASSWORD` | Keycloak's database role, `keycloak` | When the database volume is created, and by Keycloak at each start |
| `FLOW_EA_OWNER_PASSWORD` | `flow_ea_owner`, which runs migrations | When the database volume is created, and by `migrate` at each start |
| `FLOW_EA_APP_PASSWORD` | `flow_ea_app`, which the API serves requests as | When the database volume is created, and by the API at each start |
| `FLOW_EA_WORKER_PASSWORD` | `flow_ea_worker`, which publishes events and claims review runs | When the database volume is created, and by the API at each start |
| `KEYCLOAK_ADMIN_PASSWORD` | Keycloak's `admin` account in the master realm | When Keycloak first starts |
| `CONNECTOR_SECRET_KEY` | Encrypts LeanIX tokens, the AI key, sources' client secrets and sign-ins to sources | By the API at each start |
| `AGENT_CLIENT_SECRET` | The agent worker's secret for the `flow-ea-agent` Keycloak client | By `agent-worker` at each start, and by Keycloak on a server when the realm is imported |
| `KEYCLOAK_ADMIN_CLIENT_SECRET` | The API's secret for the `flow-ea-admin` Keycloak client, which makes and disables people's accounts | By the API at each start, and by Keycloak on a server when the realm is imported |

Generate each one with `openssl rand -hex 24`. Hex values need no quoting in `.env` and are safe inside the database URLs Compose builds from them. To replace them all at once:

```sh
cp .env.example .env
for name in POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD FLOW_EA_OWNER_PASSWORD FLOW_EA_APP_PASSWORD \
    FLOW_EA_WORKER_PASSWORD KEYCLOAK_ADMIN_PASSWORD CONNECTOR_SECRET_KEY; do
  sed -i.bak "s/^$name=.*/$name=$(openssl rand -hex 24)/" .env
done
rm .env.bak
chmod 600 .env
grep -E 'PASSWORD|SECRET' .env   # check that nothing ends in -dev, apart from AGENT_CLIENT_SECRET and KEYCLOAK_ADMIN_CLIENT_SECRET
```

(`sed -i.bak` works with both GNU and macOS `sed`.)

**`AGENT_CLIENT_SECRET` on the local stack.** The development realm, `infra/keycloak/flow-ea-realm.json`, sets the client's secret to `agent-dev` itself, so the loop above leaves it alone. To change it, start the stack, open the Keycloak admin console at http://localhost:8180, sign in as `admin` with `KEYCLOAK_ADMIN_PASSWORD`, then open the `flow-ea` realm, **Clients**, `flow-ea-agent`, **Credentials**, and regenerate the secret. Put it in `.env` and run `docker compose up -d agent-worker`. The server realm reads the secret from `.env` when it is imported, so a server needs no extra step.

Keep a copy of `.env` somewhere safe and apart from the backups. A backup does not include `CONNECTOR_SECRET_KEY` (see [Back up](#back-up)), and a restore onto a new volume needs the same database passwords.

**Changing a secret later.** Editing `.env` alone is not enough for the values read only at creation. The containers would then sign in with a password the database does not have.

- A database password: change the role's password first, then `.env`, then restart what uses it. For example, for the API's role:

  ```sh
  docker compose exec -T postgres psql -U postgres -d flow_ea -c "ALTER ROLE flow_ea_app PASSWORD '<new>'"
  # set FLOW_EA_APP_PASSWORD=<new> in .env
  docker compose up -d
  ```

  The roles are `postgres`, `keycloak`, `flow_ea_owner`, `flow_ea_app` and `flow_ea_worker`.
- `KEYCLOAK_ADMIN_PASSWORD`: change it in the admin console (master realm, **Users**, `admin`, **Credentials**), and in `.env` so that the commands in this document still work.
- `CONNECTOR_SECRET_KEY`: changing it makes everything it encrypted unreadable. Administrators enter the tokens, AI key and client secrets again in **Settings**, and everyone connects to sources again.
- `AGENT_CLIENT_SECRET`: regenerate it in Keycloak as above, on a server through the admin tunnel, then update `.env` and run `docker compose up -d agent-worker`.

### How saved credentials are encrypted

The API encrypts every credential it keeps for another system before writing it to the database, and decrypts it only when it is about to use it. That covers the LeanIX token, the AI key, sources' client secrets, people's and the organisation's sign-ins to sources (access and refresh tokens), and the PKCE verifier held while someone is signing in. The code is `apps/api/src/connectors/secrets.ts`.

- **Algorithm:** AES-256-GCM, which both encrypts a value and detects any change to it. Each value gets a new random 12-byte IV.
- **Key:** the SHA-256 hash of `CONNECTOR_SECRET_KEY`. Hashing it gives a 256-bit key whatever its length, but it is not a slow key-derivation function, so the value must itself be random: use `openssl rand -hex 24` as above, never a word or phrase.
- **Bound to the organisation:** the organisation's id is authenticated with each value, so a value copied into another organisation's row does not decrypt.
- **Stored as** `v1:<iv>:<tag>:<ciphertext>`, each part in base64, in columns ending `_encrypted`.
- **Who holds the key:** only the API. The agent worker does not have `CONNECTOR_SECRET_KEY`. It asks the API for the credentials a run needs.
- **What it protects against:** someone who has a backup or the database, but not `.env`, cannot read the credentials. Someone who has both can.
- **No rotation:** the `v1` prefix is written but not yet read, and there is no way to re-encrypt with a new key. Changing the key makes every saved value unreadable, as the list above says, and the API answers each use with a request to enter it again.

Share links are not encrypted, because nothing needs to read them back: they are stored as hashes. People's passwords are Keycloak's, not Flow's.

The web app is at http://localhost:8080. All ports are bound to localhost. To serve other people, put a reverse proxy with TLS in front of it, and replace the development realm as described in the README first.

Versions come from `FLOW_EA_VERSION` in `.env`, which sets the image tags (`ghcr.io/flow-ea/flow-ea-api:<version>` and `ghcr.io/flow-ea/flow-ea-web:<version>`). `curl localhost:3000/api/health` reports the version running.

### Published images

`docker compose up -d --build` builds from source. To run published images, log in and pull instead. They are private, so this needs a GitHub token with `read:packages`:

```sh
echo "$TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
docker compose pull migrate api web
docker compose up -d --no-build
```

| Tag | Published by |
| --- | --- |
| `1.2.3`, `latest` | Pushing the tag `v1.2.3` |
| `main`, `sha-<commit>` | Each push to `main` |

The workflow is `.github/workflows/images.yml`. Tests must pass before anything is published, and a pull request builds without publishing. A release needs `FLOW_EA_VERSION` in `docker-compose.yml` and `.env.example` to match its tag, or Compose will ask for a different version from the one you published.

The web container reads `KEYCLOAK_URL` when it starts, and Compose sets it from `KEYCLOAK_PORT`. A value that is not an http or https URL stops the container starting. The API's `OIDC_ISSUER` must name the same address.

### Languages

The interface can be shown in each language the deployment offers, and each person chooses theirs from the top bar. `FLOW_EA_LANGUAGES` lists them, separated by commas, and defaults to `en,fr,pl`. English is always offered, since text missing from another language falls back to it. The web container reads the setting when it starts, and each language needs a translation file at `/usr/share/nginx/html/locales/<tag>.json`. A listed language with no file stops the container starting, and names the file it looked for.

The image holds English, French and Polish. To correct one or add a language without a rebuild, mount a file over the image's own or beside it, and list the language:

```yaml
  web:
    environment:
      FLOW_EA_LANGUAGES: en,fr,pl,de
    volumes:
      - ./locales/de.json:/usr/share/nginx/html/locales/de.json:ro
```

A translation file maps each English text to its translation, as `apps/web/public/locales/fr.json` does, and a counted text has one entry for each plural form the language has, such as `_one`, `_few`, `_many` and `_other` for Polish. Browsers check for a newer file on each visit. The text a file lacks shows in English. A file mounted this way is not checked for missing text, so start from the English file of the same release, and see `npm run translations -w @flow-ea/web` in the repository. Sign-in pages are not translated: an identity provider such as Entra ID shows its own, and Keycloak's stays in English.

### Ready-made metamodels

Administrators see a list of ready-made metamodels under **Settings** > **Metamodel** > **Import and export**, and import one without downloading it (1.26). The API reads them from the open source [flow-ea/flow-models](https://github.com/flow-ea/flow-models) repository on GitHub, at `https://raw.githubusercontent.com/flow-ea/flow-models/main/`. It reads the repository's `index.json`, keeps it for five minutes, and reads a model's file when someone previews it. Only files the index names are read, nothing is sent but the requests themselves, and nothing is imported until an Administrator confirms.

`FLOW_EA_MODELS_URL` changes where they come from:

- A server that cannot reach GitHub, or should not, can serve a copy of the repository's files from anywhere the API can reach over http or https, and set `FLOW_EA_MODELS_URL` to the address of the copy's top folder, the one holding `index.json`. Copying the repository's files to any web server is enough. A copy of your own can hold models of your own, listed in its `index.json` (see the repository's README).
- `FLOW_EA_MODELS_URL=off`, or empty, turns the list off, and Administrators import files as before.

When the library cannot be read, Administrators are told why on the page, and can still import a file. A model written in a newer file format than this version of Flow reads is left out of the list.

## Run it on a server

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

### Users and Administrators

Keycloak decides who can sign in. Flow decides what they can do, with the roles held in each organisation. The realm has no self-registration: Administrators add people from Flow, which makes their Keycloak accounts through the `flow-ea-admin` client (15.11).

**The first Administrator.** Only one organisation can be created, and only while none exists (15.18). On a new server, create the first Administrator's account by hand, once, through the admin tunnel: in the `flow-ea` realm, with an email address, first and last names, and a temporary password. They sign in and create the organisation, which makes them its Administrator. Everyone after them is added from Flow. A local stack sets `FLOW_EA_OPEN_ORG_CREATION=true`, so that browser tests can create organisations of their own. Never set it on a server.

**To add someone:** an Administrator opens the **Members** tab in **Settings**, enters their email address, first and last names and one or more roles (Administrator, Architect, Viewer, Billing and Governance), and chooses **Add member**. Flow shows a one-time password once. Give it to them yourself, in a way only they will see. They sign in with their email address and it, and Keycloak makes them choose their own password straight away. Someone who has signed in before is added with no password. **New one-time password** replaces a lost or unused one. To change what an existing member may do, tick or untick the roles beside their name. Nobody holds Governance until an Administrator ticks it, Administrators included.

**To remove someone:** **Remove** beside their name. They lose access at once, their Keycloak account is disabled and its sessions end. What they made stays. Adding them again enables the account, with their own password.

**The `flow-ea-admin` client** is a Keycloak service account holding only `view-users` and `manage-users` in the `flow-ea` realm. The API signs in as it with `KEYCLOAK_ADMIN_CLIENT_SECRET`, at the Keycloak address and realm in `OIDC_JWKS_URL` unless `KEYCLOAK_INTERNAL_URL` or `KEYCLOAK_REALM` say otherwise. Without the secret, the API starts and logs a warning, Administrators can add only people who have already signed in, and removing someone leaves their account enabled.

**Adding the client to an existing Keycloak:** Keycloak reads a realm's file only when it creates the realm, so a stack or server set up before this has no `flow-ea-admin` client, and adding someone new fails with "could not sign in to Keycloak". Add it through the admin tunnel as for the agent's client (on the local stack, http://localhost:8180, and leave out `/auth` below). On a server, first add `KEYCLOAK_ADMIN_CLIENT_SECRET=$(openssl rand -hex 24)` to `.env`:

```sh
KEYCLOAK_ADMIN_CLIENT_SECRET=$(grep '^KEYCLOAK_ADMIN_CLIENT_SECRET=' .env | cut -d= -f2-)
KC_USER=admin            # or your own administrator in the master realm
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e SECRET="$KEYCLOAK_ADMIN_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  $K create clients --config /tmp/kc.cfg -r flow-ea -s clientId=flow-ea-admin -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s directAccessGrantsEnabled=false -s secret="$SECRET" &&
  $K add-roles --config /tmp/kc.cfg -r flow-ea --uusername service-account-flow-ea-admin --cclientid realm-management \
    --rolename view-users --rolename manage-users'
docker compose up -d api
```

On the local stack, whose realm file sets the secret to `admin-client-dev`, use that value rather than one from `.env`.

**Limits:**

- An organisation must keep at least one Administrator, so the last one cannot be given another role, and no Administrator can remove themselves.
- A one-time password does not expire. If you think someone else saw it, give a new one or remove the person.
- There is no system-wide Administrator. Being one in an organisation gives no access to any other.
- Keycloak's `admin` account, with `KEYCLOAK_ADMIN_PASSWORD`, only signs in to the Keycloak admin console. It is not a Flow user and has no role in any organisation.

### Company sign-in (SSO)

Flow's sign-in page can offer the company's own sign-in, over OpenID Connect, beside the password (15.15, 15.16). Staff sign in with their company accounts and can join by doing so, people outside the company are still added under **Members**, and an Administrator can require the company's email domains to use it. SAML 2.0 is not supported yet (15.1).

Keycloak does the signing in, so connecting a provider is done there, by whoever runs the server, through the admin tunnel. Then the API is told its alias, and an Administrator chooses the rest in **Settings**, **Members**, **Company sign-in**.

**1. In the company's provider.** For Entra ID, someone with rights in the company's tenant:

1. Registers an app under **App registrations**, with the redirect URI (type Web) `https://<your Flow address>/auth/realms/flow-ea/broker/entra/endpoint`, where `entra` is the alias you will give the provider in Keycloak.
2. Adds a client secret under **Certificates & secrets**, and notes it with the app's client id and the tenant id.
3. Under **Token configuration**, adds the optional claim `email` to the ID token. People are matched to their Flow membership by email address, so the address Entra sends must be the one they were added with. Check this for a few people before going further.
4. Under **Enterprise applications**, the same app, **Properties**, sets **Assignment required** to Yes, and under **Users and groups** assigns the groups who may use Flow. Nobody else can sign in through it.

Okta and Google Workspace work the same way: an OpenID Connect app with that redirect URI, its client id and secret, and the people or groups assigned to it.

**2. In Keycloak**, in the `flow-ea` realm:

1. **Authentication**: check that the flow `first broker login, linking by email` exists. A server set up before stage 3 of joining does not have it: create it (**Create flow**, basic flow), then **Add step** twice, *Create User If Unique* and then *Automatically set existing user*, and set both to **Alternative**. It creates someone signing in for the first time, or links them to the account with their email address, so members added before keep their role. Linking by email is safe only because the company's provider verifies addresses: never use this flow for a provider where people choose their own address.
2. **Clients**, `flow-ea-web`, **Client scopes**, `flow-ea-web-dedicated`: check for the mapper `identity-provider`. If it is missing, **Add mapper**, **By configuration**, *User Session Note*, with the note and the token claim both `identity_provider`, added to the access token only. Flow tells a company sign-in from a password one by it.
3. **Identity providers**, *OpenID Connect v1.0*: alias `entra` (or your own), display name the company's name, which the sign-in page shows on its button; discovery endpoint `https://login.microsoftonline.com/<tenant id>/v2.0/.well-known/openid-configuration`; the client id and secret; client authentication *Client secret sent as post*. Then, under the provider's advanced settings, turn **Trust Email** on, set **First login flow override** to `first broker login, linking by email`, and **Sync mode** to *Import*.

**3. Tell the API.** In `.env`, set `FLOW_EA_SSO_ALIAS` to the alias and `FLOW_EA_SSO_NAME` to the company's name, then `docker compose up -d api`. Without the alias, Flow treats every sign-in as a password one, and **Company sign-in** in Settings says that nothing is connected.

**4. In Flow**, an Administrator opens **Settings**, **Members**, **Company sign-in**, and chooses:

- What people signing in through the company join as, if they are not members yet: nobody (Administrators add them), Viewer or Architect. The company's provider decides who may sign in, so anyone it lets in joins, including someone who tried before joining was turned on. Someone removed under **Members** stays out, because removing disables their Keycloak account, which their company sign-in goes through too. Without the `flow-ea-admin` client that cannot happen, and a removed person joins again at their next company sign-in unless they are removed in the provider.
- The company's email domains, such as `example.com`. People with those addresses must sign in through the company: a password sign-in is refused, except an Administrator's, kept as a way in when the provider fails. Saving lists the members this affects first. Personal domains such as `gmail.com` are refused. People added at these domains are given no password.

**Before requiring a domain**, have the people it affects sign in through the company once, and check under **Members** that their **Signs in with** shows the company. Someone whose company address differs from the one in Flow would otherwise join as a new person, and lose their role. Keep at least one Administrator able to sign in with a password.

**Leavers.** Remove them in the company's provider, which stops their next sign-in, and under **Members**, which ends their access at once. Someone added with a one-time password before their domain was named, who then signs in through the company, is asked by Keycloak to choose a password once.

**Development and test stacks** connect a second realm, `company`, as the provider named Company, with the person `sam` (password `sam-dev`). The development realm and `FLOW_EA_SSO_ALIAS=company` are set already. Keycloak reads realm files only when it creates a realm, so an existing local stack has neither realm's additions.

### In the cloud, with the proxy on the same machine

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

### On AWS Lightsail, with Nginx Proxy Manager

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

### Ports and forwarding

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

To open both Lightsail tunnels at once, run `ssh -L 8181:localhost:81 -L 8180:localhost:8180 <server>`. The local port for the admin screen can be any free one, and 8181 avoids needing root for a port below 1024. Keycloak's local port must be 8180, as described under [Run it on a server](#run-it-on-a-server).

## Reviews against sources

Reviews (14.5 to 14.25) compare objects with what other systems say about them, through MCP servers an Administrator registers in **Settings**, under **Reviews**, with the AI connection they use (15.9). They run in their own container, `agent-worker`: the API's image started with `node apps/api/dist/agentWorker.js`. It is a client of the API, signed in to Keycloak as the `flow-ea-agent` service account, and holds no database credentials.

- **The local stack** runs `agent-worker` with the rest. Its secret is `AGENT_CLIENT_SECRET`, `agent-dev` by default, matching the development realm.
- **A server** runs it only when asked: add `AGENT_CLIENT_SECRET` and `COMPOSE_PROFILES=reviews` to `.env`, then `docker compose up -d agent-worker`. `scripts/setup-server.sh` writes `AGENT_CLIENT_SECRET` on a new server, and the realm file gives Keycloak the client with that secret. Watchtower updates the worker with the API.
- **Development:** `npm run dev` does not start it. Run `npm run dev:agent -w @flow-ea/api` beside it, which reads `apps/api/agent.dev.env`.
- **Network:** the worker needs to reach the API, Keycloak, the AI endpoint and every source. The API also reaches each source's sign-in server, to connect people, renew their sign-ins and sign in as the organisation, and a source when an Administrator tests it. Both refuse private and internal addresses, and sign-in addresses that are not https, unless an Administrator allows a private address for the source.
- **Signing in to sources (14.26):** sources sign in with OAuth, never a saved token. Each person connects their own account under **Settings**, **Connections**, or the organisation signs in with a client registered for it. The source sends people back to `PUBLIC_URL` followed by `/connections/callback`, so the API needs `PUBLIC_URL`, the address people use for Flow. The server stack sets it from `FLOW_EA_URL`, the local stack uses `http://localhost:8080`, and `npm run dev` uses `http://localhost:5173`. Flow registers itself with a source where the source allows it. Where it does not, as with GitHub, register an OAuth app there with that return address, and enter its client id and secret on the source. With an https `PUBLIC_URL`, Flow also publishes a client metadata document at `/api/oauth/client.json` for sources that accept one.
- **Secrets:** `CONNECTOR_SECRET_KEY` also encrypts the AI key, sources' client secrets and everyone's sign-ins to sources. If it is lost, enter the AI key and client secrets again in **Settings**, and everyone connects again.

**Adding the client to an existing Keycloak:** Keycloak reads a realm's file only when it creates the realm, so a stack or server set up before reviews has no `flow-ea-agent` client, and the worker logs that it cannot sign in. Add it through the admin tunnel (on the local stack, http://localhost:8180, and leave out `/auth` below), with the secret from `.env`. It signs in to the master realm as `admin`, or as another administrator of that realm if you set `KC_USER`. The password is typed rather than written into the command, and passed in as a variable, because a `$` in a password written inside `sh -c '…'` is read by the container's shell as a variable, and the sign-in then fails with `Invalid user credentials`:

```sh
AGENT_CLIENT_SECRET=$(grep '^AGENT_CLIENT_SECRET=' .env | cut -d= -f2-)
KC_USER=admin            # or your own administrator in the master realm
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e AGENT_CLIENT_SECRET="$AGENT_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  $K create clients --config /tmp/kc.cfg -r flow-ea -s clientId=flow-ea-agent -s publicClient=false -s serviceAccountsEnabled=true \
    -s standardFlowEnabled=false -s directAccessGrantsEnabled=false -s secret="$AGENT_CLIENT_SECRET" \
    -s "protocolMappers=[{\"name\":\"api-audience\",\"protocol\":\"openid-connect\",\"protocolMapper\":\"oidc-audience-mapper\",\"config\":{\"included.custom.audience\":\"flow-ea-api\",\"access.token.claim\":\"true\",\"id.token.claim\":\"false\"}}]"'
```

Then `docker compose up -d agent-worker`, and `docker compose logs agent-worker` should say only that it started.

**Cost:** each organisation sets the prices per million tokens of its model with the AI connection, and an optional monthly limit. A review stops at its budget for each object, and runs stop when the month's limit is reached. What each run cost is on the **Findings** page.

## Back up

**Automatic:** the `backup` service takes a backup when it starts if there is none for today, and then once a day. Each one is a dump of the whole database, which includes Keycloak's users.

| Setting in `.env` | Default | Meaning |
| --- | --- | --- |
| `BACKUP_DIR` | `./backups` | Where the files go |
| `BACKUP_KEEP_DAYS` | `14` | Older files are deleted |

The files are on the host, so they survive `docker compose down -v`. They do not survive the loss of that disk, so copy them somewhere else as well. To meet the 24 hour recovery point in N17, that copy should run daily. Backups hold all of your data and are not encrypted, so store them accordingly.

**On demand:**

```sh
scripts/backup.sh
```

Check that backups are arriving with `ls -lh backups` and `docker compose logs backup`. A backup you take yourself counts as that day's, so the service does not take another until the next day.

**The connector key:** `CONNECTOR_SECRET_KEY` in `.env` encrypts the credentials Flow keeps for other systems (see [How saved credentials are encrypted](#how-saved-credentials-are-encrypted)), and a backup does not include it. Keep it somewhere safe and apart from the backups, so that a stolen backup does not reveal them. If it is lost or changed, nothing else is affected: an Administrator enters the LeanIX token, AI key and client secrets again in **Settings**, and everyone connects to sources again.

## Restore

Restoring replaces **all** data in the stack with the backup, including users. Everything since that backup is lost.

```sh
scripts/restore.sh backups/flow-ea-20261101-020000.dump
```

It reports what the stack holds now, asks you to type the project name, and takes a safety backup before it changes anything (`backups/before-restore-*.dump`). A backup from an older version can be restored onto a newer one, because migrations run when the stack starts. A backup from a newer version cannot be restored onto an older one.

**The project name.** The script works on the Compose project named `flow-ea` unless you give another as its second argument. A server set up with `scripts/setup-server.sh` takes its project name from its folder, so pass that name there: `scripts/restore.sh backups/flow-ea-20261101-020000.dump "$(basename "$PWD")"`. With the wrong name the script finds no running database and reports that the file "is not a readable backup". That message is then wrong: the file is fine, and nothing was changed. `docker compose ls` lists the projects running.

### Onto a new server

A backup restores onto another machine. It holds the whole database, Keycloak's users and realm settings included. It does not hold `.env`, and the restored data expects the `.env` of the server it came from. A new server set up from scratch gets new secrets from `setup-server.sh`, and after the restore these no longer match:

| What | In the backup | Effect of a new `.env` |
| --- | --- | --- |
| `AGENT_CLIENT_SECRET`, `KEYCLOAK_ADMIN_CLIENT_SECRET` | The old secrets, in Keycloak's clients | Reviews and governance tasks stop, because the agent worker cannot sign in. Adding a member fails with "could not sign in to Keycloak" |
| `KEYCLOAK_ADMIN_PASSWORD` | The old admin password | The new password does not open Keycloak's admin console. Keycloak reads it only when it first creates the admin account |
| `CONNECTOR_SECRET_KEY` | Credentials encrypted with the old key | The LeanIX token, AI key and client secrets must be entered again, and everyone connects to sources again |
| `FLOW_EA_URL` | The old address, in the realm's redirect addresses | If the address changed, nobody can sign in |

The database passwords are not affected: they belong to roles that the new server creates from its own `.env`, and a backup does not include roles.

So move the `.env` along with the backup:

1. On the old server, take a fresh backup with `scripts/backup.sh <project>`, and stop the stack with `docker compose stop` so that nothing changes after it.
2. Copy the old server's `.env` and the backup file to the new server. Put `.env` in the folder holding `docker-compose.server.yml` before running anything there.
3. Run `scripts/setup-server.sh`. It keeps an `.env` it finds, so the stack starts with the old secrets. Leave out the steps for creating the first user, which the restore brings back.
4. Restore: `scripts/restore.sh <backup file> "$(basename "$PWD")"`. Copy it into `backups/` first, or give its full path.
5. If the address changed, change `FLOW_EA_URL` in `.env` before step 3, and after the restore correct the `flow-ea` client's redirect addresses, web origins and post-logout redirect addresses in the `flow-ea` realm, through the admin tunnel.
6. Sign in, add and remove a test member, and start a review, to check that the secrets match.

**If the old `.env` is lost,** restore anyway, then set Keycloak's two client secrets to the new `.env`'s values. Signing in to Keycloak needs the old server's admin password. Without it, first make a second admin with the new `KEYCLOAK_ADMIN_PASSWORD`, while Keycloak is stopped:

```sh
docker compose stop keycloak
docker compose run --rm --no-deps keycloak bootstrap-admin user --username restore-admin --password:env KC_BOOTSTRAP_ADMIN_PASSWORD
docker compose up -d keycloak
```

Then, with `KC_USER` set to `restore-admin` (or `admin`, with the old password):

```sh
set -a; . ./.env; set +a
KC_USER=restore-admin
printf 'Password for %s: ' "$KC_USER"; stty -echo; read -r KC_PASSWORD; stty echo; echo
docker compose exec -T -e AGENT="$AGENT_CLIENT_SECRET" -e ADMIN="$KEYCLOAK_ADMIN_CLIENT_SECRET" -e KC_USER="$KC_USER" -e KC_PASSWORD="$KC_PASSWORD" keycloak sh -c '
  K=/opt/keycloak/bin/kcadm.sh
  $K config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user "$KC_USER" --password "$KC_PASSWORD" &&
  id() { $K get clients --config /tmp/kc.cfg -r flow-ea -q clientId="$1" --fields id --format csv --noquotes; } &&
  $K update clients/$(id flow-ea-agent) --config /tmp/kc.cfg -r flow-ea -s secret="$AGENT" &&
  $K update clients/$(id flow-ea-admin) --config /tmp/kc.cfg -r flow-ea -s secret="$ADMIN"'
docker compose up -d api agent-worker
```

Afterwards, in the admin console, give `admin` a password you know and delete `restore-admin`. Then enter the connector credentials again in **Settings**.

## Upgrade

1. Read the release notes for the version.
2. Take a backup with `scripts/backup.sh`.
3. Set `FLOW_EA_VERSION` in `.env` to the new version.
4. Run `docker compose up -d --build`, or use the published images as above.

Migrations run on their own before the API starts. If one fails, the API does not start, and the migration's transaction leaves that step unapplied.

**Live editing on an existing server:** from the version with live editing and share links (phase 5a), turn on **Websockets Support** on the Nginx Proxy Manager proxy host, as under [Run it on a server](#run-it-on-a-server). Nothing else changes, and share links are allowed until an Administrator turns them off in **Settings**.

**Connecting to LeanIX on an existing server:** `scripts/setup-server.sh` only sets `CONNECTOR_SECRET_KEY` on a new server. On an existing one, add a line such as `CONNECTOR_SECRET_KEY=` followed by the output of `openssl rand -hex 24` to `.env`, and run `docker compose up -d api`. Until then the server runs normally, but **Settings** cannot save a token. The server must also be able to reach your LeanIX host over https.

**Hardening on an existing server:** the import limit is now 500 MB, and the web container sends on only the `flow-ea` realm under `/auth`, both of which arrive with the new images. `scripts/setup-server.sh` only sets up what follows on a new server, so on an existing one:

- Copy over the new `docker-compose.server.yml` or `docker-compose.lightsail.yml`, which limits the API to 2 GB of memory, and run `docker compose up -d api`.
- Lower `client_max_body_size` to `500m` on the Nginx Proxy Manager proxy host. If it stays higher, nothing breaks, because the web container still refuses a larger body.
- Turn on the lockout for the `master` realm, through the admin tunnel, under its Realm settings, Security defenses, Brute force detection, with the values given under [Brute-force protection](#in-the-cloud-with-the-proxy-on-the-same-machine) for the `flow-ea` realm.

**The Flow sign-in page on an existing installation:** the theme arrives as files rather than in an image, and Keycloak reads a realm's file only when creating the realm. On a server, unpack `infra/keycloak/themes` and the new `docker-compose.server.yml` or `docker-compose.lightsail.yml` next to the old ones. Then, on a server or the local stack, restart Keycloak with the theme and select it. The URL below is for a server; on the local stack, leave out `/auth`:

```sh
docker compose up -d keycloak
docker compose exec -T keycloak sh -c '
  /opt/keycloak/bin/kcadm.sh config credentials --config /tmp/kc.cfg --server http://localhost:8080/auth --realm master --user admin --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" &&
  /opt/keycloak/bin/kcadm.sh update realms/flow-ea --config /tmp/kc.cfg -s loginTheme=flow-ea -s displayName=Flow'
```

Keycloak caches themes in production mode, so a later change to the theme's files also needs `docker compose restart keycloak`. Watchtower does not apply them.

**Subject diagrams:** from the version that draws a diagram's subject as a boundary (3.31 to 3.35), an object is the subject of one diagram at most. Where several diagrams shared a subject, the migration keeps it on the object's default drill-down diagram, otherwise on the one edited most recently, and takes it off the others, which keep their content. What an initiative's other diagrams drew is added to the initiative directly, so its scope stays the same. To list the diagrams that lost their subject:

```sh
docker compose exec -T postgres psql -U postgres -d flow_ea -c "SELECT d.name, c.before_state->>'subjectObjectId' AS was_subject FROM app.change_log c JOIN app.diagrams d ON d.id = c.entity_id WHERE c.route = 'migration' AND c.entity_kind = 'diagram'"
```

**Governance tasks on an existing installation** (14.27 to 14.33): they use the agent worker, AI connection, switch and monthly limit described in [Reviews against sources](#reviews-against-sources), so an installation that runs reviews needs nothing more than giving someone the Governance role. Upgrading turns each member's role into the one role they hold (`033_several_roles.sql`), and a version from before it cannot use the database afterwards, so going back means restoring the backup.

**Reviews against sources on an existing installation:** see [Reviews against sources](#reviews-against-sources). Nothing runs until an Administrator connects AI and turns reviews on, so an upgrade without the worker changes nothing. Migration `024_source_sign_in.sql` drops sources' saved tokens: after it, an Administrator chooses how each source is signed in to, and each person connects, as described there.

**To go back:** set the old version in `.env` and restore the backup you took in step 2. Migrations only go forward, so an older version cannot run on a database that a newer one has changed.

## Starting again

```sh
scripts/backup.sh          # always first
docker compose down -v     # deletes all data in the stack, including users
docker compose up -d
```

`down -v` cannot be undone except from a backup. Tests do not need it, because `scripts/test-stack.sh` runs them on a separate stack with its own data.

## What is safe

| Command | Effect on your data |
| --- | --- |
| `docker compose up -d --build`, `stop`, `start`, `restart`, `down` | None |
| `scripts/backup.sh` | None |
| `scripts/test-stack.sh`, `scripts/rehearse.sh`, `npm run test:scale`, `npm test` | None. Each uses its own stack or temporary database, and cleans up only that |
| `scripts/restore.sh` | Replaces everything, after a safety backup and a confirmation |
| `docker compose down -v` | **Deletes everything** |

## Resetting an organisation

An Administrator can empty an organisation from **Settings** (story 15.5). It cannot be undone from the application, so run `scripts/backup.sh` first if anything might be wanted again. A reset does not remove earlier backups, events already published to RedPanda, or accounts in Keycloak, so deal with those separately if the data must be gone from everywhere.
