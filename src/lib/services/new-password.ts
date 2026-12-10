import { hashPassword } from "../auth-hash";
import { LEAKED_PASSWORD, leakCountIn, leakQuery, passwordProblem } from "../password-rules";

/**
 * Every new password goes through here: refused if it is easy to guess, then (on a live server) if it has appeared in a
 * known data leak, then hashed. The leak check asks Have I Been Pwned's free Pwned Passwords range service; only the first
 * 5 characters of the password's SHA-1 are sent, never the password. If the service is slow or unreachable the password
 * is accepted (sign-up never stops because of it). Turn it off with PASSWORD_LEAK_CHECK=off.
 */
export async function hashNewPassword(pw: string, who: { email?: string | null; name?: string | null } = {}): Promise<string> {
  const problem = passwordProblem(pw, who);
  if (problem) throw new Error(problem);
  if ((await passwordLeakCount(pw)) > 0) throw new Error(LEAKED_PASSWORD);
  return hashPassword(pw);
}

const leakCheckOn = () => {
  const v = (process.env.PASSWORD_LEAK_CHECK ?? "").toLowerCase();
  if (v === "off" || v === "false" || v === "0") return false;
  return v === "on" || process.env.NODE_ENV === "production";
};

/** Times the password appears in known leaks; 0 when unknown, switched off, or the service did not answer in time. */
export async function passwordLeakCount(pw: string, timeoutMs = 2500): Promise<number> {
  if (!leakCheckOn()) return 0;
  const { prefix, suffix } = leakQuery(pw);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true", "User-Agent": "Housy password check" },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return 0;
    return leakCountIn(await res.text(), suffix);
  } catch {
    return 0;
  }
}
