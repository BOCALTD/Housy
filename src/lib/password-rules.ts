import { createHash } from "node:crypto";
import { COMMON_PASSWORD_ROOTS } from "./common-passwords";

/**
 * Is a new password too easy to guess? Length is checked by each form (10 characters or more); this refuses the passwords
 * attackers try first: common ones and their padded variants ("Password123!"), repeats and keyboard runs, and the person's
 * own name or email. The leaked-password check (passwordLeakCount) runs after this, on the server.
 */
export const WEAK_PASSWORD = "This password is too easy to guess. Choose another one: three or four unrelated words with a number works well.";
export const LEAKED_PASSWORD = "This password has appeared in a data leak elsewhere, so attackers already know it. Choose a different one.";
export const PERSONAL_PASSWORD = "Do not use your name or email address in your password. Choose another one.";

let roots: Set<string> | null = null;
const commonRoots = () => (roots ??= new Set(COMMON_PASSWORD_ROOTS.split(" ")));

const LEET: Record<string, string> = { "@": "a", "4": "a", "3": "e", "1": "i", "!": "i", "0": "o", "$": "s", "5": "s", "7": "t" };
const unleet = (s: string) => s.replace(/[@4310!$57]/g, (c) => LEET[c]);
const trim = (s: string) => s.replace(/^[^a-z]+|[^a-z]+$/g, "");
/** Lower-cased, digits and symbols trimmed from both ends, then look-alike symbols inside read as letters ("P@ssw0rd!2" → "password"). */
export const passwordRoot = (pw: string) => trim(unleet(trim(pw.toLowerCase())));

const RUNS = ["0123456789", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1qaz2wsx3edc", "qazwsxedc"];

/** Made of one short piece repeated ("abcabcabca", "1111111111"), or a straight run on the keyboard or alphabet. */
function patterned(pw: string): boolean {
  const s = pw.toLowerCase();
  for (let p = 1; p <= 4; p++) if (s.length > p && [...s].every((c, i) => c === s[i % p])) return true;
  return RUNS.some((r) => { const both = r + r; const rev = [...both].reverse().join(""); return both.includes(s) || rev.includes(s); });
}

export function passwordProblem(pw: string, who: { email?: string | null; name?: string | null } = {}): string | null {
  const s = pw.toLowerCase();
  if (/^\d+$/.test(pw) || patterned(pw)) return WEAK_PASSWORD;
  const root = passwordRoot(pw);
  if (commonRoots().has(s) || (root.length >= 4 && commonRoots().has(root))) return WEAK_PASSWORD;
  // A common or short word said twice ("passwordpassword", "dogsdogs").
  const half = root.length % 2 === 0 ? root.slice(0, root.length / 2) : "";
  if (half && half + half === root && (commonRoots().has(half) || half.length < 5)) return WEAK_PASSWORD;
  // The person's own details, padded only with digits or symbols ("Ada.Obi2024", "adaobi1234").
  const local = (who.email ?? "").toLowerCase().split("@")[0].replace(/[^a-z]/g, "");
  const names = (who.name ?? "").toLowerCase().split(/[^a-z]+/).filter((n) => n.length >= 3);
  const letters = root.replace(/[^a-z]/g, "");
  if (local.length >= 4 && (letters === local || root === local)) return PERSONAL_PASSWORD;
  if (names.length && letters && (letters === names.join("") || names.some((n) => letters === n || letters === n + n))) return PERSONAL_PASSWORD;
  return null;
}

/** The leaked-password service's k-anonymity lookup: only the first 5 characters of the SHA-1 leave the server. */
export function leakQuery(pw: string): { prefix: string; suffix: string } {
  const h = createHash("sha1").update(pw, "utf8").digest("hex").toUpperCase();
  return { prefix: h.slice(0, 5), suffix: h.slice(5) };
}

/** How many times the suffix appears in the service's answer ("SUFFIX:COUNT" lines; padding lines have a count of 0). */
export function leakCountIn(body: string, suffix: string): number {
  for (const line of body.split(/\r?\n/)) {
    const [s, n] = line.trim().split(":");
    if (s === suffix) return Number(n) || 0;
  }
  return 0;
}
