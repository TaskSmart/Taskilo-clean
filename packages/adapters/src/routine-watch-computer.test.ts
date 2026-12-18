import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import { encodeLoginSecret } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { ComputerBusyError, provisionComputer } from "./computers/computer-lifecycle.js";
import type { RoutineWatchDeps, RoutineWatchTarget } from "./routines/routine-watch.js";
import { checkRoutineWatch, RoutineWatchRetry } from "./routines/routine-watch.js";
import { VaultKeyUnavailableError } from "./secrets/vault/vault-redaction.js";

vi.mock("./computers/computer-lifecycle.js", async (original) => ({
  ...(await original()),
  provisionComputer: vi.fn(),
}));
vi.mock("./computers/computer-idle.js", () => ({ scheduleComputerSleep: vi.fn() }));

function fixture(watch: unknown = { kind: "command", command: "check-status" }) {
  const token = "synthetic-command-token";
  const password = "synthetic-login-password";
  const rows = [
    { id: "command", name: "api-token", auth: { type: "command" }, ciphertext: token },
    {
      id: "login",
      name: "login",
      auth: { type: "login" },
      ciphertext: encodeLoginSecret({
        fields: [
          { label: "Username", value: "owner@example.test", hidden: false },
          { label: "Password", value: password, hidden: true },
        ],
      }),
    },
  ];
  const findMany = vi.fn(async () => rows);
  const execute = vi.fn(async function* () {
    yield { type: "stdout", data: `${token} ${password} ${Buffer.from(token).toString("base64")}` };
    yield { type: "exit", code: 0 };
  });
  const load = vi.fn(async (ciphertext: string) => ciphertext);
  const deps = {
    prisma: {
      bot: {
        findUnique: vi.fn(async () => ({
          id: "bot",
          computer: { id: "computer", scope: "team", kind: "fake" },
        })),
      },
      purchase: { findMany: async () => [] },
      vaultCredential: { findMany },
      spaceSettingOverride: { findUnique: vi.fn(async () => null) },
    } as unknown as PrismaClient,
    sandbox: { describe: () => ({ capabilities: { graphical: true } }), execute },
    jobs: {},
    secretStore: { load },
  } as unknown as RoutineWatchDeps;
  const routine: RoutineWatchTarget = {
    id: "routine",
    userId: "owner",
    spaceId: "space",
    botId: "bot",
    watch,
    watchState: null,
  };
  vi.mocked(provisionComputer)
    .mockReset()
    .mockResolvedValue({ id: "computer", botId: "bot", kind: "fake", providerRef: "fake" });
  return { deps, routine, execute, load, findMany, token, password };
}

describe("unattended computer watches", () => {
  it("uses the owner's effective vault, injects variables, and redacts raw and encoded output", async () => {
    const f = fixture();
    const baseline = await checkRoutineWatch(f.deps, f.routine);
    const changed = await checkRoutineWatch(f.deps, {
      ...f.routine,
      watchState: { ...baseline.state, fingerprint: "old" },
    });
    expect(changed.changed).toBe(true);
    expect(changed.state.detail).toContain("[redacted]");
    expect(JSON.stringify(changed.state)).not.toContain(f.token);
    expect(JSON.stringify(changed.state)).not.toContain(f.password);
    expect(JSON.stringify(changed.state)).not.toContain(Buffer.from(f.token).toString("base64"));
    expect(f.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "owner", spaceId: null } }),
    );
    expect(f.execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ env: { API_TOKEN: f.token }, cwd: "bots/bot" }),
      expect.objectContaining({ userId: "owner", botId: "bot" }),
    );
  });

  it("defers unreadable credentials before provisioning or executing", async () => {
    const f = fixture();
    f.load.mockRejectedValue(new SecretStoreUnavailableError());
    await expect(checkRoutineWatch(f.deps, f.routine)).rejects.toBeInstanceOf(
      VaultKeyUnavailableError,
    );
    expect(provisionComputer).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("redacts transport exceptions before persisting a failed check", async () => {
    const f = fixture();
    // biome-ignore lint/correctness/useYield: the provider fails before emitting an event.
    f.execute.mockImplementation(async function* () {
      throw new Error(f.password);
    });
    await expect(checkRoutineWatch(f.deps, f.routine)).rejects.toThrow("[redacted]");
  });

  it("refuses protected desktop commands before decrypting credentials", async () => {
    const f = fixture({ kind: "command", command: "pkill chrome" });
    f.deps.commandRefusal = () => "pkill chrome";
    await expect(checkRoutineWatch(f.deps, f.routine)).rejects.toThrow("desktop-protection guard");
    expect(f.load).not.toHaveBeenCalled();
    expect(provisionComputer).not.toHaveBeenCalled();
  });

  it("retries a busy computer without running the command", async () => {
    const f = fixture();
    vi.mocked(provisionComputer).mockRejectedValue(new ComputerBusyError());
    await expect(checkRoutineWatch(f.deps, f.routine)).rejects.toBeInstanceOf(RoutineWatchRetry);
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("uses the bot's folder for file watches and never loads command variables", async () => {
    const f = fixture({ kind: "files", paths: ["inbox"] });
    f.execute.mockImplementation(async function* () {
      yield { type: "stdout", data: "./inbox/report.txt\t12\t1\n" };
      yield { type: "exit", code: 0 };
    });
    const result = await checkRoutineWatch(f.deps, f.routine);
    expect(result.state.outcome).toBe("baseline");
    expect(f.load).not.toHaveBeenCalled();
    expect(f.execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ cwd: "bots/bot", argv: expect.arrayContaining(["./inbox"]) }),
      expect.anything(),
    );
    expect(JSON.stringify(f.execute.mock.calls)).not.toContain(f.token);
  });
});
