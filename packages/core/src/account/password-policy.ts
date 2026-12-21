/** Length limits for new passwords, with no composition rules (NIST SP 800-63B). */
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

/** iOS AutoFill rules, so a generated password satisfies the server. */
export const PASSWORD_RULES = `minlength: ${MIN_PASSWORD_LENGTH}; maxlength: ${MAX_PASSWORD_LENGTH};`;

const predictableRuns = [
  "01234567890123456789",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertyuiopasdfghjklzxcvbnm",
  "qazwsxedcrfvtgbyhnujmikolp",
];

function isPredictableRun(value: string): boolean {
  if (value.length < 5) return false;
  const reversed = Array.from(value).reverse().join("");
  return predictableRuns.some((run) => run.includes(value) || run.includes(reversed));
}

/** Local guidance only. Registration policy and breached-password checks stay on the server. */
export function passwordStrength(password: string, email: string): "weak" | "medium" | "strong" {
  const normalized = password.normalize("NFKC").trim().toLowerCase();
  const characters = Array.from(normalized);
  const distinct = new Set(characters).size;
  const username = email.trim().split("@")[0]?.toLowerCase() ?? "";
  const letters = normalized.replace(/[^\p{L}]/gu, "");
  if (
    characters.length < MIN_PASSWORD_LENGTH ||
    distinct < 5 ||
    /^(password|letmein|welcome|admin|taskilo|iloveyou)$/.test(letters) ||
    (username.length >= 4 && normalized.includes(username)) ||
    isPredictableRun(letters || normalized.replace(/[^0-9]/g, "")) ||
    (normalized + normalized).indexOf(normalized, 1) < normalized.length
  ) {
    return "weak";
  }
  return characters.length >= 14 && distinct >= 9 ? "strong" : "medium";
}
