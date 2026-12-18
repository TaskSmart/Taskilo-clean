import { isNetworkFailure } from "@rakazo/core";
import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  CryptoDigestAlgorithm,
  digestStringAsync,
} from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import type * as z from "zod";
import { currentApiBase, selectedSpaceId } from "../api/api";
import { currentSessionGeneration, loadVerifiedScope } from "../api/session";
import { verifiedScope } from "../api/verified-scope";

const keyOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** Who a sealed Coach record on this phone belongs to: the server, account and Space. */
export async function coachOwnerKey(
  {
    apiBase,
    userId,
    spaceId,
  }: {
    apiBase: string;
    userId: string;
    spaceId: string;
  },
  botId?: string,
) {
  return digestStringAsync(
    CryptoDigestAlgorithm.SHA256,
    JSON.stringify(
      botId === undefined ? [apiBase, userId, spaceId] : [apiBase, userId, spaceId, botId],
    ),
  );
}

/**
 * The verified account and Space, or the last verified one while offline if nothing has changed
 * since, so work recorded without a connection still belongs to its owner.
 */
export async function coachDeviceScope() {
  const sessionGeneration = currentSessionGeneration();
  try {
    return await verifiedScope();
  } catch (error) {
    if (!isNetworkFailure(error)) throw error;
    const cached = await loadVerifiedScope();
    if (
      !cached ||
      cached.apiBase !== currentApiBase() ||
      cached.selectionId !== selectedSpaceId() ||
      sessionGeneration !== currentSessionGeneration()
    )
      throw error;
    return { ...cached, sessionGeneration };
  }
}

/**
 * One value kept on this phone, sealed with a key that only this device's keychain holds. A write
 * lands whole or not at all: it goes to a second file that then replaces the first.
 */
export function coachSealedFile<Schema extends z.ZodType>(
  name: string,
  keyName: string,
  schema: Schema,
) {
  const file = () => new File(Paths.document, `${name}.sealed`);
  const pendingFile = () => new File(Paths.document, `${name}.next.sealed`);
  return {
    async read(): Promise<z.infer<Schema> | null> {
      const current = file();
      const source = current.exists ? current : pendingFile();
      if (!source.exists) return null;
      const encoded = await SecureStore.getItemAsync(keyName, keyOptions);
      if (!encoded) return null;
      const key = await AESEncryptionKey.import(encoded, "base64");
      const sealed = AESSealedData.fromCombined(await source.bytes());
      const clear = await aesDecryptAsync(sealed, key);
      return schema.parse(JSON.parse(new TextDecoder().decode(clear)));
    },
    async write(value: z.infer<Schema>) {
      const encoded = await SecureStore.getItemAsync(keyName, keyOptions);
      const key = encoded
        ? await AESEncryptionKey.import(encoded, "base64")
        : await AESEncryptionKey.generate();
      if (!encoded)
        await SecureStore.setItemAsync(keyName, await key.encoded("base64"), keyOptions);
      const pending = pendingFile();
      const sealed = await aesEncryptAsync(new TextEncoder().encode(JSON.stringify(value)), key);
      await pending.write(await sealed.combined());
      await pending.move(file(), { overwrite: true });
    },
    async erase() {
      await SecureStore.deleteItemAsync(keyName, keyOptions);
      for (const path of [file(), pendingFile()]) {
        if (path.exists) await path.delete();
      }
    },
  };
}
