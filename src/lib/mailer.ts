import nodemailer from "nodemailer";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { systemSettings } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";

export const DEFAULT_RECOVERY_SENDER = "lanxatechnology@gmail.com";

export async function getSmtpCredentials(): Promise<{
  senderEmail: string;
  appPassword: string | null;
}> {
  const db = getDb();
  const rows = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.id, "global"))
    .limit(1);

  const row = rows[0];
  const senderEmail =
    row?.smtpSenderEmail ||
    process.env.SMTP_SENDER_EMAIL ||
    DEFAULT_RECOVERY_SENDER;

  let appPassword: string | null = null;
  if (row?.smtpAppPasswordEncrypted) {
    try {
      appPassword = decryptSecret(row.smtpAppPasswordEncrypted);
    } catch {
      appPassword = null;
    }
  }
  if (!appPassword && process.env.SMTP_APP_PASSWORD) {
    appPassword = process.env.SMTP_APP_PASSWORD.replace(/\s+/g, "");
  }

  return { senderEmail, appPassword };
}

export async function sendPasswordRecoveryOtpEmail({
  toEmail,
  userName,
  otpCode,
}: {
  toEmail: string;
  userName: string;
  otpCode: string;
}): Promise<{ sent: boolean; senderEmail: string; error?: string }> {
  const { senderEmail, appPassword } = await getSmtpCredentials();

  if (!appPassword) {
    return {
      sent: false,
      senderEmail,
      error: `Falta configurar la Contraseña de Aplicación de Google para ${senderEmail} en el Panel de Administrador (/admin) o en SMTP_APP_PASSWORD.`,
    };
  }

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: senderEmail,
      pass: appPassword.replace(/\s+/g, ""),
    },
  });

  const html = `
    <div style="background-color:#070b14;padding:32px 16px;font-family:Arial,sans-serif;color:#f1f5f9;">
      <div style="max-width:480px;margin:0 auto;background-color:#0f1626;border:1px solid #1e2d4a;border-radius:16px;padding:28px;">
        <h2 style="margin:0 0 8px 0;color:#10b981;font-size:20px;">BOT-IQ Pro — Recuperación de Clave</h2>
        <p style="color:#cbd5e1;font-size:14px;line-height:1.5;">
          Hola <strong>${userName}</strong>, recibimos una solicitud para restablecer la contraseña de tu cuenta en <strong>BOT-IQ Pro</strong>.
        </p>
        <p style="color:#94a3b8;font-size:13px;">Ingresa el siguiente código de verificación de 6 dígitos (válido por 15 minutos):</p>
        <div style="margin:22px 0;padding:18px;background-color:#070b14;border:1px solid #10b981;border-radius:12px;text-align:center;">
          <span style="font-size:30px;font-weight:bold;letter-spacing:8px;color:#10b981;font-family:monospace;">${otpCode}</span>
        </div>
        <p style="color:#64748b;font-size:12px;line-height:1.5;margin-bottom:0;">
          Enviado automáticamente por el soporte de seguridad de Lanxa Technology (${senderEmail}). Si no solicitaste este cambio, puedes ignorar este mensaje.
        </p>
      </div>
    </div>
  `;

  try {
    await transporter.sendMail({
      from: `"BOT-IQ Pro | Lanxa Technology" <${senderEmail}>`,
      to: toEmail,
      subject: `${otpCode} es tu código de recuperación — BOT-IQ Pro`,
      html,
    });
    return { sent: true, senderEmail };
  } catch (err) {
    return {
      sent: false,
      senderEmail,
      error:
        err instanceof Error
          ? err.message
          : "Error al autenticar con el servidor SMTP de Gmail.",
    };
  }
}
