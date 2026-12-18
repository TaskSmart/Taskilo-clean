# Desktop host bridge

This module runs in Electron's main process or a trusted host helper. It opens no listener, copies no
CLI credentials, and exposes no process-launching renderer IPC. All fixtures are offline.

## Composition

Create `LocalAgentHostBridge` only after pairing has authenticated the account, workspace and host.
Pass a trusted `resolveGrant(scope)` that checks bot/conversation ownership and resolves the folder
grant from host storage. Client commands never contain filesystem paths. Feed authenticated server
commands to `handle`; it validates the shared v1 schema, host/account/workspace binding, age, sequence,
and run replay history. Do not treat this validation as transport authentication.

Import the public host entry (`dist/local-agent/index.js` in the built application); the desktop
build bundles its shared runtime schemas and includes Zod's license. Do not import the individual
unbundled `dist/local-agent/*.js` files in a packaged application.

`LocalAgentCoordinator` is the Electron main-process composition root. It uses the native folder
picker, stores canonical device/inode identity in the encrypted per-account store, creates and pairs
an Ed25519 device identity, reports runtime presence, polls authenticated server commands, and
uploads buffered events. The preload exposes only pairing, status refresh, and folder selection; it
does not expose process launch, credentials, filesystem paths, or native session identifiers.

`onEvent` receives shared normalized events. `onSession` is restricted server/storage traffic; native
session IDs never belong in UI URLs or analytics. `eventsAfter` permits bounded redelivery, and
`acknowledge` releases events only after durable receipt. Run IDs remain remembered to prevent
re-execution. One run executes at a time. The bridge rejects new runs after 1024 run IDs; establish a
new authenticated bridge session rather than silently evicting replay history.

`onDiagnostic` is an optional local stderr view. It receives redacted lines and must not feed ordinary
logs, analytics, or automatic exports. Redaction is defense in depth, not a guarantee that arbitrary
provider-generated text is free of private information.

## Implemented checklist

- Effective PATH plus GUI user/system/toolchain locations; macOS Intel/Apple Silicon, Linux and
  Windows candidates; absolute pins never fall through. Symlinks resolve to real paths.
- Standard Windows npm `.cmd`/`.ps1` wrappers resolve to an absolute Node executable and known package
  entry point. The wrapper itself never executes; arbitrary wrappers are rejected.
- Bounded version/help/auth probes, nonsecret auth states, metadata-based successful-detection cache
  invalidation, and authentication recheck immediately before each run.
- Direct argv spawn with explicit cwd, prompt via stdin, narrow environment, bounded UTF-8 JSONL and
  stderr draining, startup/inactivity/total limits, cancellation and shutdown.
- POSIX process-group TERM/KILL escalation, including descendants after parent exit. Windows uses
  absolute System32 `taskkill.exe /T /F`; failures are reported instead of confirmed cancellation.
- Codex and Claude structured stdin/output adapters, assistant text/partial text, plans, tool/file
  normalization, usage, errors, explicit native-session capture/resume, and exactly one terminal event.
- Canonical folder selection/identity revalidation; shared command/event runtime schemas; bounded
  event replay; unknown provider JSON cannot become bridge commands.

## Permission boundary and deliberate release limitations

Codex runs through `app-server` with a workspace-write sandbox rooted at the selected folder,
network disabled, user/project configuration isolated, and hooks, plugins, apps, image generation,
and subagents disabled. Its command and file approval requests pause at Taskilo's approval boundary;
the bridge sends the native decision only after the matching Taskilo approval is allowed or denied.
Taskilo gives app-server a private, mode-0700 `CODEX_HOME` that stores Taskilo sessions and links only
the official CLI authentication file. The user's ordinary `config.toml`, rules, skills, and other
Codex state are not loaded into host-dispatched runs.

Claude runs in `--restricted` and `--permission-mode manual` with only the coding tools needed for
the first release. `--permission-prompts host` routes native prompts to a per-run, authenticated MCP
helper over a mode-0700 file channel. The helper is the only preallowed tool. User/project settings,
unlisted MCP servers, slash commands, and unrelated environment credentials are excluded. Neither
adapter retries with weaker flags, and allow/deny behavior is covered by deterministic integration
tests. Model-service traffic remains inherent to these authenticated CLIs; tool network access is
not enabled in the first-release Claude tool list and is disabled in the Codex sandbox.

Codex execution on Windows is explicitly denied pending sandbox verification. Windows discovery and
argv plans are tested without launching Windows processes here; Windows taskkill/crash behavior and
signed macOS/Windows/Linux packaging still require platform CI. Taskkill cannot guarantee orphan
cleanup after a parent has already exited; a Windows Job Object helper is needed before enabling
unrestricted tool trees there. The fixture integration suite runs on POSIX.

POSIX process groups do not contain a deliberately detached new session. Signed-package and
platform-specific confinement tests remain required before customer release.

Folder identity checks detect replacement between turns. They are not a filesystem sandbox and do
not promise to prevent a concurrent symlink/mount race, CLI-native session writes, or a malicious
user-installed executable. Pins/fingerprints are checked immediately before spawn; OS-level secure
execution and full folder-confinement tests remain release gates. CLI authentication opens no local
sign-in UI yet; users authenticate through the official CLI. Pairing, encrypted credential storage,
HTTP polling, server persistence, event hydration, and web/mobile host controls are integrated and
covered by deterministic tests. Signed-package and real-device acceptance remain release gates.

Current command surfaces were verified against installed Codex 0.147.0 / Claude Code 2.1.291 help and
the official [Codex reference](https://developers.openai.com/codex/cli/reference),
[Codex configuration schema](https://github.com/openai/codex/blob/main/codex-rs/core/config.schema.json)
and [Claude CLI reference](https://code.claude.com/docs/en/cli-reference). Required safety flags are
capability-gated, optional partial streaming is probed, and unsupported versions fail closed.
