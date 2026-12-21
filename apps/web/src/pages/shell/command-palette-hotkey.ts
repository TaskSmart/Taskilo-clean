export function isCommandPaletteHotkey(event: KeyboardEvent) {
  if (event.repeat || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey)
    return false;
  if (!(event.metaKey || event.ctrlKey)) return false;
  return event.key.toLowerCase() === "k";
}
