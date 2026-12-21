const writes = new Set([
  "setSpaceOverride",
  "setRole",
  "setBackups",
  "connect",
  "probeOpenAiCompatible",
  "probeCatalog",
  "beginOAuth",
  "submitOAuthCode",
  "completeOAuth",
  "finishOAuth",
  "cancelOAuth",
  "setDefault",
  "saveModelSettings",
  "rename",
  "disconnect",
]);

export function isModelConnectionWrite(path: readonly string[]): boolean {
  return path[0] === "models" && writes.has(path[1] ?? "");
}
