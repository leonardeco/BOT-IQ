import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { getDb } from "@/db";
import { user, verification } from "@/db/schema";
import {
  DEFAULT_RECOVERY_SENDER,
  sendPasswordRecoveryOtpEmail,
} from "@/lib/mailer";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "")
    .trim()
    .toLowerCase();

  if (!email || !email.includes("@")) {
    return NextResponse.json(
      { error: "Ingresa un correo electrónico válido." },
      { status: 400 }
    );
  }

  const db = getDb();
  const users = await db.select().from(user);
  const foundUser = users.find((u) => u.email.trim().toLowerCase() === email);

  if (!foundUser) {
    return NextResponse.json(
      { error: "No encontramos una cuenta registrada con ese correo." },
      { status: 404 }
    );
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const codeHash = crypto
    .createHash("sha256")
    .update(`${email}:${otpCode}`)
    .digest("hex");

  const identifier = `pwd_reset:${email}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  // Replace any previous active OTP for this email
  await db
    .delete(verification)
    .where(eq(verification.identifier, identifier));

  await db.insert(verification).values({
    id: crypto.randomUUID(),
    identifier,
    value: codeHash,
    expiresAt,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const mailResult = await sendPasswordRecoveryOtpEmail({
    toEmail: foundUser.email,
    userName: foundUser.name,
    otpCode,
  });

  if (!mailResult.sent) {
    return NextResponse.json(
      {
        error:
          mailResult.error ||
          `No se pudo enviar el correo desde ${DEFAULT_RECOVERY_SENDER}.`,
        senderEmail: mailResult.senderEmail,
      },
      { status: 503 }
    );
  }

  return NextResponse.json({
    ok: true,
    senderEmail: mailResult.senderEmail,
    message: `Enviamos un código de 6 dígitos desde ${mailResult.senderEmail} a ${foundUser.email}.`,
  });
}
