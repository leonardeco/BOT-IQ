import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import {
  accessLog,
  botConfig,
  session as sessionTable,
  systemSettings,
  tradeLog,
  user,
} from "@/db/schema";
import {
  getAuthenticatedUserWithRole,
  isSuperAdminEmail,
} from "@/lib/admin";
import { encryptSecret } from "@/lib/crypto";
import {
  DEFAULT_RECOVERY_SENDER,
  sendPasswordRecoveryOtpEmail,
} from "@/lib/mailer";

export async function GET() {
  const adminUser = await getAuthenticatedUserWithRole();
  if (!adminUser || !adminUser.isAdmin) {
    return NextResponse.json(
      { error: "Acceso restringido exclusivamente al Administrador." },
      { status: 403 }
    );
  }

  const db = getDb();

  const [allUsers, allConfigs, allTrades, recentAccess, activeSessions, sysRows] =
    await Promise.all([
      db.select().from(user).orderBy(desc(user.createdAt)),
      db.select().from(botConfig),
      db.select().from(tradeLog).orderBy(desc(tradeLog.openedAt)).limit(200),
      db.select().from(accessLog).orderBy(desc(accessLog.createdAt)).limit(60),
      db.select().from(sessionTable).orderBy(desc(sessionTable.createdAt)).limit(100),
      db.select().from(systemSettings).where(eq(systemSettings.id, "global")).limit(1),
    ]);

  const sysCfg = sysRows[0];

  const configByUser = new Map(allConfigs.map((c) => [c.userId, c]));
  const userMap = new Map(allUsers.map((u) => [u.id, u]));

  const closedTrades = allTrades.filter(
    (t) => t.status === "WIN" || t.status === "LOSS" || t.status === "EQUAL"
  );
  const totalWins = closedTrades.filter((t) => t.status === "WIN").length;
  const totalLosses = closedTrades.filter((t) => t.status === "LOSS").length;
  const globalWinRate =
    totalWins + totalLosses > 0
      ? Math.round((totalWins / (totalWins + totalLosses)) * 1000) / 10
      : 0;
  const totalVolumeUsd =
    Math.round(allTrades.reduce((acc, t) => acc + t.stakeAmount, 0) * 100) / 100;
  const globalNetPnl =
    Math.round(closedTrades.reduce((acc, t) => acc + t.profit, 0) * 100) / 100;

  const usersSummary = allUsers.map((u) => {
    const cfg = configByUser.get(u.id);
    const uTrades = allTrades.filter((t) => t.userId === u.id);
    const uClosed = uTrades.filter(
      (t) => t.status === "WIN" || t.status === "LOSS" || t.status === "EQUAL"
    );
    const uPnl =
      Math.round(uClosed.reduce((acc, t) => acc + t.profit, 0) * 100) / 100;
    const superAdmin = isSuperAdminEmail(u.email);

    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: superAdmin ? "admin" : u.role,
      isSuperAdmin: superAdmin,
      isSuspended: u.isSuspended,
      createdAt: u.createdAt,
      bot: cfg
        ? {
            accountType: cfg.accountType,
            executionMode: cfg.executionMode,
            isRunning: cfg.isRunning,
            strategy: cfg.strategy,
            sizingMode: cfg.sizingMode,
            riskPercent: cfg.riskPercent,
            currentBalance: cfg.currentBalance,
            workerStatus: cfg.workerStatus,
            hasIqCredentials: Boolean(cfg.iqEmail && cfg.iqPasswordEncrypted),
          }
        : null,
      stats: {
        tradeCount: uTrades.length,
        wins: uClosed.filter((t) => t.status === "WIN").length,
        losses: uClosed.filter((t) => t.status === "LOSS").length,
        netPnl: uPnl,
      },
    };
  });

  const recentTrades = allTrades.slice(0, 40).map((t) => {
    const owner = userMap.get(t.userId);
    return {
      id: t.id,
      userEmail: owner?.email ?? "desconocido",
      userName: owner?.name ?? "Usuario",
      accountType: t.accountType,
      marketType: t.marketType,
      asset: t.asset,
      direction: t.direction,
      strategy: t.strategy,
      stakeAmount: t.stakeAmount,
      payoutPct: t.payoutPct,
      status: t.status,
      profit: t.profit,
      openedAt: t.openedAt,
    };
  });

  return NextResponse.json({
    summary: {
      totalUsers: allUsers.length,
      activeBots: allConfigs.filter((c) => c.isRunning).length,
      suspendedUsers: allUsers.filter((u) => u.isSuspended).length,
      activeSessionsCount: activeSessions.length,
      totalTrades: allTrades.length,
      openTrades: allTrades.filter((t) => t.status === "OPEN").length,
      totalVolumeUsd,
      globalWinRate,
      globalNetPnl,
    },
    users: usersSummary,
    recentTrades,
    accessLogs: recentAccess,
    smtpConfig: {
      senderEmail:
        sysCfg?.smtpSenderEmail ||
        process.env.SMTP_SENDER_EMAIL ||
        DEFAULT_RECOVERY_SENDER,
      hasAppPassword: Boolean(
        sysCfg?.smtpAppPasswordEncrypted || process.env.SMTP_APP_PASSWORD
      ),
    },
  });
}

export async function POST(request: NextRequest) {
  const adminUser = await getAuthenticatedUserWithRole();
  if (!adminUser || !adminUser.isAdmin) {
    return NextResponse.json(
      { error: "Acceso restringido exclusivamente al Administrador." },
      { status: 403 }
    );
  }

  const body = await request.json();
  const db = getDb();
  const action = body.action as string;

  // Save SMTP Recovery Settings (lanxatechnology@gmail.com)
  if (action === "save_smtp_settings") {
    const senderEmail =
      String(body.senderEmail || DEFAULT_RECOVERY_SENDER).trim() ||
      DEFAULT_RECOVERY_SENDER;
    const rawAppPw = String(body.appPassword || "").replace(/\s+/g, "");

    const existing = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.id, "global"))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(systemSettings)
        .set({
          smtpSenderEmail: senderEmail,
          ...(rawAppPw
            ? { smtpAppPasswordEncrypted: encryptSecret(rawAppPw) }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(systemSettings.id, "global"));
    } else {
      await db.insert(systemSettings).values({
        id: "global",
        smtpSenderEmail: senderEmail,
        smtpAppPasswordEncrypted: rawAppPw ? encryptSecret(rawAppPw) : null,
        updatedAt: new Date(),
      });
    }

    return NextResponse.json({
      ok: true,
      message: `Configuración SMTP guardada para ${senderEmail}.`,
    });
  }

  // Test SMTP Recovery Email
  if (action === "test_smtp_email") {
    const testResult = await sendPasswordRecoveryOtpEmail({
      toEmail: adminUser.email,
      userName: adminUser.name,
      otpCode: "123456",
    });
    if (!testResult.sent) {
      return NextResponse.json(
        { error: testResult.error || "Fallo al enviar correo de prueba." },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      message: `Correo de prueba enviado desde ${testResult.senderEmail} hacia ${adminUser.email}.`,
    });
  }

  // Global Emergency Stop
  if (action === "stop_all_bots") {
    await db.update(botConfig).set({
      isRunning: false,
      workerStatus: "offline",
      workerMessage: "Detenido por Parada Global del Administrador.",
      updatedAt: new Date(),
    });
    return NextResponse.json({
      ok: true,
      message: "Todos los bots activos fueron detenidos.",
    });
  }

  const targetUserId = String(body.targetUserId || "");
  if (!targetUserId) {
    return NextResponse.json(
      { error: "targetUserId es requerido." },
      { status: 400 }
    );
  }

  const targetRows = await db
    .select()
    .from(user)
    .where(eq(user.id, targetUserId))
    .limit(1);
  const target = targetRows[0];
  if (!target) {
    return NextResponse.json(
      { error: "Usuario no encontrado." },
      { status: 404 }
    );
  }

  if (action === "toggle_user_bot") {
    const nextRun = Boolean(body.isRunning);
    await db
      .update(botConfig)
      .set({
        isRunning: nextRun,
        workerStatus: nextRun ? "connected" : "offline",
        workerMessage: nextRun
          ? "Bot iniciado desde el Panel de Administrador."
          : "Bot pausado por el Administrador.",
        updatedAt: new Date(),
      })
      .where(eq(botConfig.userId, targetUserId));
    return NextResponse.json({ ok: true });
  }

  if (action === "set_user_balance") {
    const amount = Math.max(10, Math.min(1000000, Number(body.amount || 10000)));
    await db
      .update(botConfig)
      .set({
        currentBalance: amount,
        startingDayBalance: amount,
        consecutiveLosses: 0,
        consecutiveWins: 0,
        workerMessage: `Saldo ajustado a ${amount.toLocaleString("en-US")} USD por el Administrador.`,
        updatedAt: new Date(),
      })
      .where(eq(botConfig.userId, targetUserId));
    return NextResponse.json({ ok: true });
  }

  // Protect Super Admin account from suspension, demotion, or deletion
  if (isSuperAdminEmail(target.email)) {
    return NextResponse.json(
      {
        error:
          "La cuenta Super Administrador principal (leonardecojt@gmail.com) está protegida.",
      },
      { status: 400 }
    );
  }

  if (action === "toggle_suspend") {
    const nextSusp = Boolean(body.isSuspended);
    await db
      .update(user)
      .set({ isSuspended: nextSusp, updatedAt: new Date() })
      .where(eq(user.id, targetUserId));

    if (nextSusp) {
      await db
        .update(botConfig)
        .set({
          isRunning: false,
          workerStatus: "offline",
          workerMessage: "Cuenta suspendida por el Administrador.",
          updatedAt: new Date(),
        })
        .where(eq(botConfig.userId, targetUserId));
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "toggle_admin_role") {
    const nextRole = target.role === "admin" ? "user" : "admin";
    await db
      .update(user)
      .set({ role: nextRole, updatedAt: new Date() })
      .where(eq(user.id, targetUserId));
    return NextResponse.json({ ok: true, role: nextRole });
  }

  if (action === "delete_user") {
    await db.delete(user).where(eq(user.id, targetUserId));
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Acción desconocida." }, { status: 400 });
}
