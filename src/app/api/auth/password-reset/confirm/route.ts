import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import crypto from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { getDb } from "@/db";
import { account, session as sessionTable, user, verification } from "@/db/schema";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const code = String(body.code || "").trim();
  const newPassword = String(body.newPassword || "");

  if (!email || !/^\d{6}$/.test(code)) {
    return NextResponse.json(
      { error: "Ingresa el correo y el código numérico de 6 dígitos." },
      { status: 400 }
    );
  }

  if (newPassword.length < 8) {
    return NextResponse.json(
      { error: "La nueva clave debe tener al menos 8 caracteres." },
      { status: 400 }
    );
  }

  const db = getDb();
  const identifier = `pwd_reset:${email}`;

  const verRows = await db
    .select()
    .from(verification)
    .where(eq(verification.identifier, identifier))
    .limit(1);

  const ver = verRows[0];
  if (!ver) {
    return NextResponse.json(
      { error: "No hay un código activo para este correo. Solicita uno nuevo." },
      { status: 400 }
    );
  }

  if (new Date(ver.expiresAt).getTime() < Date.now()) {
    await db
      .delete(verification)
      .where(eq(verification.id, ver.id));
    return NextResponse.json(
      { error: "El código ha expirado (15 min). Solicita un código nuevo." },
      { status: 400 }
    );
  }

  const expectedHash = crypto
    .createHash("sha256")
    .update(`${email}:${code}`)
    .digest("hex");

  const valid =
    expectedHash.length === ver.value.length &&
    crypto.timingSafeEqual(
      Buffer.from(expectedHash, "utf8"),
      Buffer.from(ver.value, "utf8")
    );

  if (!valid) {
    return NextResponse.json(
      { error: "El código de recuperación es incorrecto." },
      { status: 400 }
    );
  }

  const users = await db.select().from(user);
  const foundUser = users.find((u) => u.email.trim().toLowerCase() === email);
  if (!foundUser) {
    return NextResponse.json(
      { error: "Cuenta no encontrada." },
      { status: 404 }
    );
  }

  const passwordHash = await hashPassword(newPassword);

  const existingAccount = await db
    .select()
    .from(account)
    .where(
      and(
        eq(account.userId, foundUser.id),
        eq(account.providerId, "credential")
      )
    )
    .limit(1);

  if (existingAccount.length > 0) {
    await db
      .update(account)
      .set({
        password: passwordHash,
        updatedAt: new Date(),
      })
      .where(eq(account.id, existingAccount[0].id));
  } else {
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: foundUser.id,
      providerId: "credential",
      userId: foundUser.id,
      password: passwordHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  // Consume OTP & revoke prior sessions for security
  await db.delete(verification).where(eq(verification.id, ver.id));
  await db
    .delete(sessionTable)
    .where(eq(sessionTable.userId, foundUser.id));

  return NextResponse.json({
    ok: true,
    message: "Tu clave se restableció correctamente. Ya puedes iniciar sesión.",
  });
}
