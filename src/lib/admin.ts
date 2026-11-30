import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { getDb } from "@/db";
import { user } from "@/db/schema";

export const SUPER_ADMIN_EMAIL = "leonardecojt@gmail.com";

export function isSuperAdminEmail(email?: string | null): boolean {
  return (email || "").trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export async function getAuthenticatedUserWithRole() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;

  const db = getDb();
  const rows = await db
    .select()
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1);

  const dbUser = rows[0];
  if (!dbUser) return null;

  const isSuper = isSuperAdminEmail(dbUser.email);
  if (isSuper && dbUser.role !== "admin") {
    await db
      .update(user)
      .set({ role: "admin", updatedAt: new Date() })
      .where(eq(user.id, dbUser.id));
    dbUser.role = "admin";
  }

  return {
    ...dbUser,
    isAdmin: isSuper || dbUser.role === "admin",
    isSuperAdmin: isSuper,
  };
}
