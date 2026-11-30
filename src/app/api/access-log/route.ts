import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import crypto from "node:crypto";
import { auth } from "@/lib/auth";
import { getDb } from "@/db";
import { accessLog } from "@/db/schema";

function detectDevice(ua: string): string {
  if (/android|iphone|ipad|ipod|mobile|iemobile|opera mini/i.test(ua)) {
    return "Móvil";
  }
  return "Escritorio";
}

export async function POST(request: NextRequest) {
  const reqHeaders = await headers();
  const session = await auth.api.getSession({ headers: reqHeaders });
  if (!session) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const eventType =
    body.eventType === "SIGN_UP" ? "SIGN_UP" : "SIGN_IN";

  const forwarded = reqHeaders.get("x-forwarded-for") || "";
  const ip =
    forwarded.split(",")[0]?.trim() ||
    reqHeaders.get("x-real-ip") ||
    "IP oculta";
  const ua = reqHeaders.get("user-agent") || "Navegador desconocido";

  const db = getDb();
  await db.insert(accessLog).values({
    id: crypto.randomUUID(),
    userId: session.user.id,
    userName: session.user.name,
    userEmail: session.user.email,
    eventType,
    ipAddress: ip,
    userAgent: ua.slice(0, 220),
    deviceType: detectDevice(ua),
    createdAt: new Date(),
  });

  return NextResponse.json({ ok: true });
}
