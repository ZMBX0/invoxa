import { authCookie, cookieHash } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { endpoint, json } from "@/lib/http";

export const POST = endpoint(async () => {
  const token = await cookieHash("session");
  const challenge = await cookieHash("challenge");
  if (token || challenge) {
    await db().begin(async (sql) => {
      if (token) await sql`delete from invoxa.sessions where id_hash = ${token}`;
      if (challenge) await sql`delete from invoxa.auth_nonces where id_hash = ${challenge}`;
    });
  }
  const response = json({ ok: true });
  response.cookies.set({ ...authCookie("session"), value: "", maxAge: 0 });
  response.cookies.set({ ...authCookie("challenge"), value: "", maxAge: 0 });
  return response;
});
