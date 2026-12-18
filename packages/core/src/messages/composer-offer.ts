/** Offers are delivered only to the mounted composer; they never submit or queue a message. */
export function createComposerOffers() {
  const listeners = new Map<string, Set<(text: string) => void>>();
  return {
    offer(key: string, text: string): boolean {
      if (!text.trim() || text.length > 64_000) return false;
      const current = listeners.get(key);
      if (!current?.size) return false;
      for (const listener of current) listener(text);
      return true;
    },
    subscribe(key: string, listener: (text: string) => void): () => void {
      const current = listeners.get(key) ?? new Set();
      current.add(listener);
      listeners.set(key, current);
      return () => {
        current.delete(listener);
        if (!current.size) listeners.delete(key);
      };
    },
  };
}
export function appendComposerOffer(draft: string, text: string): string {
  return draft ? `${draft.trimEnd()}\n\n${text}` : text;
}
