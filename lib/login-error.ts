/** What to tell the owner about a sign-in response: null when it worked, else the server's reason. */
export async function loginError(res: Response): Promise<string | null> {
  if (res.ok) return null;
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `Couldn't sign in (error ${res.status})`;
}
