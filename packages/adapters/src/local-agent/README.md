# Local-agent shared foundation

The v1 protocol lives in `@rakazo/contracts/local-agent`. This package exposes the
provider-independent helpers through `@rakazo/adapters/local-agent`; neither entry
point imports Electron, Node process APIs, or provider SDKs.

## Protocol decisions

- Protocol version `1` is independent of app versions and transport. Both an
  authenticated outbound WebSocket and an authenticated loopback channel can use
  these envelopes. Transport selection and device authentication remain host/API
  responsibilities.
- First-release runtime IDs are `codex` and `claude`. The registry requires explicit
  definitions, rejects duplicates and unknown IDs, and contains no implicit CLI
  invocation defaults. Adding another runtime requires a protocol contract change.
- A run binds account, workspace, bot, conversation, device, runtime, and folder
  grant. The server resolves grants and supplies restricted native-session IDs.
  Switching any session scope component requires a fresh native session.
- `deviceId` denotes the paired host identity. Run-event envelope identity, time,
  and sequence must exactly match the nested normalized event. Run event sequences
  start at 1 and are durable and contiguous. Command sequences are a separate
  monotonic cursor. Control frames use `runId: null` and a connection cursor.
- Native-session metadata can accompany a host event without consuming an extra
  event sequence. Publish only the explicit client-envelope projection: native
  session metadata is rejected by the public schema.
- Heartbeats are expected every 15 seconds; presence becomes offline after 45
  seconds. Revocation never becomes online through heartbeat freshness. Active
  runs must receive cancellation on revocation; process-tree termination belongs
  to the host implementation.
- Unknown keys, versions, runtimes, messages and event types fail closed. Frames
  are limited to 256 KiB of UTF-8, with bounded strings and collections. Validation
  failures never include the rejected input in their error messages.
- Normalized events contain no raw provider objects, stderr, credentials or
  environment values. Ordinary error payloads contain only a classified code.
  File paths are grant-relative. The event normalizer requires a host-supplied
  content redactor; schema validation alone does not remove secrets from prose.
- Startup commands require workspace-write sandboxing, approval for network
  access, and required approvals. Invocation plans require prompt delivery over
  stdin and an explicit list of non-secret environment variable names. Host code
  must still resolve canonical grants, filter actual environment values, spawn
  without a shell, and enforce CLI permissions.
- Lifecycle transitions are explicit. Duplicate events and terminal redelivery
  are idempotent. Sequence gaps require event redelivery. The reducer never
  restarts a CLI turn, deletes partial output, or changes a settled result.
- Cancellation remains a request until host confirmation. Approval denial requests
  cancellation rather than declaring a process stopped. Expired, unrelated, or
  cancellation-racing approval resolutions are rejected.
- Persist the returned snapshot and accepted event atomically. Keep command
  cursors separate from output-event cursors. Authenticate and authorize before
  calling the command guard; it checks scope, revocation, freshness and replay,
  and does not replace those external checks.

## Delivered checklist scope

Complete shared requirements from the implementation specification:

- Runtime adapter contract: shared runtime contract without Electron/Node APIs;
  runtime validation; independent protocol version; rejection of unknown runtime
  IDs, events and versions; normalized public events without provider JSON.
- Phase 1: runtime definition contract and registry (provider definitions are
  supplied by the host integration).
- Phase 2: validated bridge contracts and idempotent terminal transitions.
- Normalized run lifecycle: explicit validated transitions and failure taxonomy;
  replay never starts a possibly mutating turn automatically.
- Event normalization: validated types for all 15 specified events plus
  `run.interrupted`, and the provider-independent redaction/projection boundary.
- Unit tests: runtime-definition validation and duplicate IDs; lifecycle
  validation/idempotency; protocol compatibility and unknown-message rejection.

Phase 0's v1 protocol decisions are recorded and implemented here. Architecture
and security review approval, the complete threat model, and Phase 0's overall
exit gate remain outside this shared implementation. Provider-specific event
parsers, executable discovery/probes, process-tree termination, durable database
persistence, authentication/transport, and app integration are not delivered by
this package.
