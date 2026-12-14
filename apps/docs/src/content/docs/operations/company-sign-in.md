---
title: "Company sign-in (SSO)"
sidebar:
  order: 4
---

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
