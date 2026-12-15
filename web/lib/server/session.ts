import { cookies } from "next/headers";
import { userFromToken } from "./users";
import type { UserRow } from "./db";

export const COOKIE = "vault_sid";

export async function setSessionCookie(token: string): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 24 * 3600,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
}

export async function sessionToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(COOKIE)?.value ?? null;
}

export async function currentUser(): Promise<UserRow | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    return await userFromToken(token);
  } catch {
    return null;
  }
}
