import type { ChatModelChoice } from "@rakazo/core";
import type { Href } from "expo-router";
import { mobileRequestOwner } from "../api-request-owner";

export type ModelPickerRequest = {
  title?: string;
  connectionNotice?: string;
  emptyMessage?: string;
  choices: ChatModelChoice[];
  /** Providers that need a connection first, listed after the models. */
  connectChoices?: ChatModelChoice[];
  selectedKey: string;
  providerLabel?: string;
  onSelect: (choice: ChatModelChoice) => void;
  /** A choice that continues elsewhere replaces the picker with that screen. */
  continueTo?: (choice: ChatModelChoice) => Href | undefined;
};

type Entry = {
  owner: string;
  expiresAt: number;
  request: ModelPickerRequest;
};

let nextId = 0;

const MAX_REQUESTS = 32;

const TTL_MS = 15 * 60000;

const requests = new Map<string, Entry>();

/** Picker callbacks stay in memory and expire with their account/server/Space context. */
export function openModelPicker(request: ModelPickerRequest): string {
  for (const [id, entry] of requests) {
    if (entry.owner !== mobileRequestOwner() || entry.expiresAt <= Date.now()) requests.delete(id);
  }
  while (requests.size >= MAX_REQUESTS) requests.delete(requests.keys().next().value!);
  const id = String(++nextId);
  requests.set(id, { owner: mobileRequestOwner(), expiresAt: Date.now() + TTL_MS, request });
  return id;
}

export function modelPickerRequest(id: string): ModelPickerRequest | undefined {
  const entry = requests.get(id);
  if (!entry) return undefined;
  if (entry.owner !== mobileRequestOwner() || entry.expiresAt <= Date.now()) {
    requests.delete(id);
    return undefined;
  }
  return entry.request;
}

export function closeModelPicker(id: string): void {
  requests.delete(id);
}

export function selectPickerModel(id: string, key: string): Href | boolean {
  const request = modelPickerRequest(id);
  const choice = [...(request?.choices ?? []), ...(request?.connectChoices ?? [])].find(
    (entry) => entry.key === key,
  );
  if (!request || !choice) return false;
  requests.delete(id);
  const next = request.continueTo?.(choice);
  if (next) return next;
  request.onSelect(choice);
  return true;
}
