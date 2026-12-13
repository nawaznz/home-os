import { hash, verify } from "@node-rs/argon2";

/** Argon2id with the library's defaults (19 MiB memory, 2 passes): OWASP's recommended minimum. */
export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(password: string): Promise<string> {
  return hash(password);
}

/** A real hash of a random password, checked when the username is unknown so both cases take the same time. */
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hash(`no-such-user-${Math.random()}`));

export async function verifyPassword(storedHash: string | null, password: string): Promise<boolean> {
  try {
    if (!storedHash) {
      await verify(await dummyHash(), password);
      return false;
    }
    return await verify(storedHash, password);
  } catch {
    return false;
  }
}

/** Says what is wrong with a new password, or null if it is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > 200) return "must be at most 200 characters";
  return null;
}
