# Taskilo desktop, hosting and mobile continuity

Updated: 2026-10-25. This is an implementation audit and editable acceptance checklist, not a claim that every distribution has shipped.

## Three independent choices

Installing a desktop client does not determine where its server or database lives. Model credentials are another independent choice.

Current product names: **Taskilo server** and **Local**. “Cloud” is not an offering in the current setup. The server-connected web/mobile/desktop experience opens Sign up / Log in directly; the desktop-only setup screen is for local installation or manually connecting a self-hosted-compatible desktop client to an existing server. It is not the staging website's welcome page.

| Connection            | Runtime and data                                                              | Model access                                                                                       | Mobile continuity                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Taskilo server        | Taskilo-operated API, worker, database and agent computers                    | Deployment-supplied model; no customer key required. Optional BYOK may be enabled by the operator. | Same service, account and workspace. Each device signs in separately.                                                          |
| Local                 | Local API, worker, Postgres and persistent files managed by the desktop stack | User-configured API key, supported subscription sign-in, or reachable local model                  | Requires a self-hosted-compatible mobile build and secure access to this same backend; the host must remain running and awake. |
| Customer-owned server | The user's VPS, private cloud or home server holds the stack and data         | The owner supplies a deployment model or enables individual model connections                      | Both clients connect to that server and the same account/workspace.                                                            |

Taskilo account credentials authenticate the person. AI-provider keys pay for/access models. They are not interchangeable. An API key should never be requested as the user's Taskilo login password.

Provider keys remain in the selected backend's secret store; they are not copied into mobile bundles or shared through a pairing QR code. Local storage does not imply offline AI: hosted model APIs and external integrations receive the requests they process.

## Current implementation evidence

- [x] Desktop supports a local Docker stack and connecting to an existing server (`apps/desktop/src/setup-config.ts`, `local-stack.ts`). Its database and data directory persist locally when the local stack is selected.
- [x] Managed desktop metadata pins the app to its configured service and omits server-changing menu items (`distribution-profile.ts`, `main.ts`). Downloading a managed client does not install a local database.
- [x] A configured deployment model bypasses required model onboarding (`apps/api/src/router.ts`, `apps/web/src/pages/Onboarding.tsx`). Personal credentials can be disabled using the existing managed configuration; staging currently permits optional BYOK.
- [x] Self-hosted-compatible mobile clients accept a custom server and clear previous authentication/selection when changing endpoints (`apps/mobile/lib/api.ts`). Managed mobile builds intentionally reject endpoint changes.
- [x] Mobile reads the shared backend and resumes thread events using a cursor (`subscribeThread`); account/endpoint changes invalidate in-flight contexts. This is server-mediated continuity, not database replication between devices.
- [x] Desktop local CLI adapters exist for Codex and Claude. Pairing, folder grants, authentication and compatibility checks apply; this is not unrestricted access to every CLI or file.
- [x] Desktop setup distinguishes where data resides and provides collapsed mobile-connection guidance. This UI change requires a new desktop release to reach installed apps.
- [x] Desktop setup is named **Set up Taskilo Desktop**, with **Local** and **Taskilo**. Taskilo uses the built-in beta service (`https://staging.taskilo.ai`) and opens sign-in without address entry or a manual connection check. Managed releases retain their pinned build origin and direct login. A custom address is available only under **Use your own server → Custom server**. Browser-only previews explain that setup must run in the desktop app instead of showing an unexplained bridge error.
- [x] Setup presents **Taskilo** as the recommended default alongside a separate **Local** card. Server and mobile details live under **Advanced options**, model guidance appears only when relevant, and source previews load the shared theme and logo without requiring a build. Packaged builds retain local, bundled asset references. Installed apps still require a release update.
- [x] Website homepage entry points in all four supported locales now link directly to the configured service's `/sign-up` and `/sign-in`. **Use Taskilo online**, **Download apps**, and separate browser/desktop/mobile cards replace the ambiguous Open app/Get started modal path. The demo is explicitly labeled as a product preview, not an account. Mobile navigation also exposes sign-up/login. Local remains coming soon until its supported installer is released.
- [x] Homepage and download page share the same installer-availability checks, including the verified Mac release gate. Unavailable apps show preparation/invitation status, not broken download buttons. Device recommendations distinguish install files from TestFlight/Play links, including iPad desktop-mode detection. This is local implementation; publishing these website updates remains a separate release step.

## What “synchronize” means

The backend is authoritative for conversations, agents, workspace state and server-side model preferences. Desktop and mobile read the same records and event stream. A mobile user may continue a conversation started on desktop when both use that same authorized workspace.

Device sessions, OS permissions, local CLI authentication, folder grants and local executable installations stay device-specific. A phone does not execute the desktop CLI itself. It may request work on a paired, authorized desktop host while that host is online; the existing permission boundary still applies.

Two independent servers have different databases. Logging in with the same email on each does not merge them. A future migration/import feature must be explicit, authenticated and separately verified; silent copying to Taskilo's server would violate the local-data expectation.

## Secure local-to-mobile connection

1. Keep the local stack private by default. The current desktop stack binds its web endpoint to loopback.
2. For remote access, configure an authenticated HTTPS reverse proxy or an appropriately secured private-network route to the existing web origin. Do not expose Postgres, Docker, supervisor or the raw API port. Do not automatically open ports or publish a tunnel during onboarding.
3. Configure the public origins and authentication redirects consistently. Never send login credentials over unprotected public HTTP. LAN HTTP support in development is not a production security recommendation.
4. Enter that reachable origin in a self-hosted-compatible mobile client, sign in, and select the same workspace. `localhost` on a phone is the phone, not the desktop.
5. Test host sleep, network loss, reconnect and account changes before describing the connection as seamless. The desktop-managed containers may remain running after the UI closes, but sleep or shutdown still makes that host unavailable.

Managed mobile builds cannot currently be reused as arbitrary private-server clients. Either distribute the self-hosted-compatible variant explicitly or implement and review a safe multi-connection experience. Do not silently unlock pinned builds or reuse authentication tokens between servers.

## Hermes comparison

[Hermes Desktop documentation](https://hermes-agent.nousresearch.com/docs/user-guide/desktop) distinguishes an app-managed local backend, cloud and remote gateways. It provides named connections and keeps state associated with the selected gateway. The useful design pattern for Taskilo is explicit connection identity, not automatic merging of unrelated servers. This comparison does not assert that Hermes offers Taskilo-style native mobile synchronization.

## Remaining acceptance checklist

- [ ] Provide a concise, shared connection/status surface identifying the active server and local versus managed execution, without exposing secrets.
- [ ] Design named saved connections and deliberate server switching if one client must support multiple backends; preserve current managed-build isolation until reviewed.
- [x] Provide optional QR or link pairing with one-use codes valid for five minutes and revocable phone sessions. Managed mobile builds stay pinned to the configured server. See [phone access](./self-host-clients.md#desktop-this-computer-servers).
- [x] Verify desktop-to-Android conversation continuity on a physical phone with a synthetic account over USB.
- [x] Verify QR pairing and two-way message delivery on a physical iPhone with a synthetic account over trusted Wi-Fi.
- [x] Verify automatic foreground delivery on a physical iPhone without reopening the app over trusted Wi-Fi.
- [ ] Verify recovery after a confirmed stream interruption on iPhone. Test iPad continuity and repeat on the supported hosted connection with signed distribution builds.
- [ ] Verify local-server access over the supported secure route, including host sleep/offline recovery and token expiry. No public port/tunnel has been provisioned by this audit.
- [ ] Verify no cross-user, cross-workspace, cross-server or staging-to-production session/message leakage on real devices.
- [ ] Verify pending sends/reconnects do not duplicate or lose messages; document supported offline behavior rather than promising offline-first replication.
- [ ] Verify remote mobile dispatch to a paired desktop CLI, folder approval, cancellation and unavailable-host behavior on real devices.
- [ ] Publish clearly labeled managed and self-hosted-compatible clients; test signed macOS Intel/Apple Silicon builds and supported mobile binaries.
- [ ] Complete the supported local installer, upgrade, backup and customer-cloud deployment release gates before removing “coming soon”.

## Verification of this update

- The local desktop app and a separate Android QA build exchanged messages in both directions without a manual refresh. The phone scanned a one-use QR generated from the demo server and displayed separately on the Mac. USB forwarding kept the demo off the public network. This exercise did not verify the hosted desktop QR dialog or Wi-Fi access.
- The iOS simulator exchanged messages with the same demo and handled missing camera support with the pairing-link fallback. A simulator session appears as an iPhone in the linked phones list.
- A physical iPhone scanned a fresh one-use code with a temporary development build. The phone showed the existing Android conversation and a new desktop message. Its reply appeared on the desktop without a refresh. The temporary LAN relay had to preserve the mobile request's Origin header. Managed builds still require their configured secure server.
- After one initially missing desktop message, a timed repeat delivered two consecutive messages automatically with the conversation open. Both triggered read acknowledgements within two seconds of the first corresponding stream data. A third message was visible immediately on return from the Home Screen. The same stream stayed open throughout, so this did not test a forced reconnect. The run exposed repeated attempts to subscribe to disabled calls. A separate regression test covers the mobile client's handling of terminal errors inside a successful HTTP stream.
- The local API rejected a second exchange of the same code and removed an individually revoked test session. Mobile Connect displayed individual disconnect controls for both remaining devices.

- Entry-point wording follow-up: website diagnostics and build passed; desktop build passed; 52 targeted desktop configuration/startup tests passed. The website dialog was visually reviewed, including its configured staging sign-up/sign-in destinations. These checks do not constitute an authentication test or deployment.
- Desktop TypeScript and static-asset build passed.
- Nine focused desktop/mobile unit suites passed: 283 tests. The local-port test initially failed under sandbox restrictions; the unchanged suites passed when loopback binding was permitted.
- Browser-only setup preview confirmed the connection descriptions and expandable mobile guidance. This does not verify Electron's native bridge or an installed binary.
- The desktop setup E2E spec now covers the collapsed/expanded guidance. It was not run on the maintainer Mac, in accordance with the repository's Electron E2E instructions.
- These are local source/documentation changes, not a staging, production or native-store release. Real-device acceptance above remains open.

See [self-hosting](./self-host.md), [distribution profiles](./distribution-and-plans.md), and the [desktop host bridge](../apps/desktop/src/local-agent/README.md).
