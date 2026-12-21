import { createPrivateKey, sign } from "node:crypto";
import { deadlineSignal } from "@rakazo/core";
import * as z from "zod";

const api = "https://maps-api.apple.com/v1";
const credentialsSchema = z.object({
  teamId: z.string().length(10),
  keyId: z.string().length(10),
  privateKey: z.string().min(1),
});
const tokenSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSeconds: z.number().positive(),
});

export function createMapsClient(configuration: string, fetcher: typeof fetch) {
  const credentials = credentialsSchema.parse(JSON.parse(configuration));
  const key = createPrivateKey(credentials.privateKey);
  let cached: { token: string; expiry: number } | undefined;
  let refreshing: Promise<string> | undefined;

  async function get(
    path: string,
    bearer: string,
    params: Record<string, string>,
    signal: AbortSignal,
  ) {
    const url = `${api}/${path}?${new URLSearchParams(params)}`;
    const response = await fetcher(url, {
      headers: { Authorization: `Bearer ${bearer}` },
      redirect: "error",
      signal,
    });
    if (!response.ok) throw new Error("Maps request failed");
    return response.json();
  }

  async function refresh() {
    const iat = Math.floor(Date.now() / 1000);
    const header = { alg: "ES256", kid: credentials.keyId, typ: "JWT" };
    const claims = { iss: credentials.teamId, iat, exp: iat + 1800, scope: "server_api" };
    const payload = [header, claims]
      .map((data) => Buffer.from(JSON.stringify(data)).toString("base64url"))
      .join(".");
    const signature = sign("sha256", Buffer.from(payload), { key, dsaEncoding: "ieee-p1363" });
    const authorization = `${payload}.${signature.toString("base64url")}`;
    const data = tokenSchema.parse(await get("token", authorization, {}, deadlineSignal(5000)));
    cached = { token: data.accessToken, expiry: Date.now() + data.expiresInSeconds * 1000 };
    return cached.token;
  }

  return async (path: string, params: Record<string, string>, signal: AbortSignal) => {
    if (!cached || cached.expiry - Date.now() <= 30000) {
      refreshing ??= refresh().finally(() => {
        refreshing = undefined;
      });
      return get(path, await refreshing, params, signal);
    }
    return get(path, cached.token, params, signal);
  };
}
