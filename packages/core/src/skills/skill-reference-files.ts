/** Match the frozen upstream plugin companion limits; references are data, never executables. */
export const SKILL_REFERENCE_LIMITS = {
  files: 40,
  fileBytes: 100_000,
  totalBytes: 400_000,
  pathChars: 512,
} as const;

const TEXT_FILE = /\.(md|mdx|txt|json|ya?ml|csv)$/i;
const RESERVED_SEGMENT = /^(?:__proto__|constructor|prototype)$/i;

export function isSkillReferencePath(path: string, source?: "user"): boolean {
  const parts = path.split("/");
  const key = path.normalize("NFC").toLowerCase();
  return !(
    !path ||
    path.length > SKILL_REFERENCE_LIMITS.pathChars ||
    path !== path.trim() ||
    /[\\:]/.test(path) ||
    Array.from(path).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    ) ||
    parts.some((part) => !part || part === "." || part === ".." || RESERVED_SEGMENT.test(part)) ||
    key === "skill.md" ||
    // Personal notes can have an extensionless name. Imported plugin files require a text suffix.
    (!TEXT_FILE.test(path) &&
      !(source === "user" && /^[\p{L}\p{N}_ -]+$/u.test(parts.at(-1) ?? "")))
  );
}

/** Strict at every persistence/read boundary so an unsupported recipe never silently loses files. */
export function parseSkillReferenceFiles(
  value: unknown,
  source?: "user",
): Record<string, string> | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value))
    throw new Error("Skill files must be a map of relative paths to text.");
  const entries = Object.entries(value);
  if (entries.length > SKILL_REFERENCE_LIMITS.files)
    throw new Error("Skill has too many reference files.");
  const seen = new Set<string>();
  const encoder = new TextEncoder();
  let total = 0;
  for (const [path, text] of entries) {
    const key = path.normalize("NFC").toLowerCase();
    if (!isSkillReferencePath(path, source) || seen.has(key))
      throw new Error("Skill contains an unsupported reference file path.");
    if (typeof text !== "string" || text.includes("\0"))
      throw new Error("Skill reference files must contain text.");
    // Bound the allocation before encoding potentially large untrusted input.
    if (text.length > SKILL_REFERENCE_LIMITS.fileBytes)
      throw new Error("Skill reference file is too large.");
    const bytes = encoder.encode(text).byteLength;
    total += bytes;
    if (bytes > SKILL_REFERENCE_LIMITS.fileBytes || total > SKILL_REFERENCE_LIMITS.totalBytes)
      throw new Error("Skill reference files are too large.");
    seen.add(key);
  }
  return Object.fromEntries(entries) as Record<string, string>;
}
