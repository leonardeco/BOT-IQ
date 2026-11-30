"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Shield,
  Users,
  Activity,
  OctagonAlert,
  ArrowLeft,
  RefreshCw,
  Play,
  Square,
  Ban,
  CheckCircle2,
  Trash2,
  Crown,
  DollarSign,
  TrendingUp,
  Award,
  Search,
  Smartphone,
  Monitor,
  History,
  Mail,
  Eye,
  EyeOff,
  Send,
} from "lucide-react";

interface AdminUserItem {
  id: string;
  name: string;
  email: string;
  role: string;
  isSuperAdmin: boolean;
  isSuspended: boolean;
  createdAt: string;
  bot: {
    accountType: string;
    executionMode: string;
    isRunning: boolean;
    strategy: string;
    sizingMode: string;
    riskPercent: number;
    currentBalance: number;
    workerStatus: string;
    hasIqCredentials: boolean;
  } | null;
  stats: {
    tradeCount: number;
    wins: number;
    losses: number;
    netPnl: number;
  };
}

interface AdminTradeItem {
  id: string;
  userEmail: string;
  userName: string;
  accountType: string;
  marketType: string;
  asset: string;
  direction: string;
  strategy: string;
  stakeAmount: number;
  payoutPct: number;
  status: string;
  profit: number;
  openedAt: string;
}

interface AccessLogItem {
  id: string;
  userName: string;
  userEmail: string;
  eventType: string;
  ipAddress: string | null;
  deviceType: string;
  createdAt: string;
}

interface AdminOverviewResponse {
  summary: {
    totalUsers: number;
    activeBots: number;
    suspendedUsers: number;
    activeSessionsCount?: number;
    totalTrades: number;
    openTrades: number;
    totalVolumeUsd: number;
    globalWinRate: number;
    globalNetPnl: number;
  };
  users: AdminUserItem[];
  recentTrades: AdminTradeItem[];
  accessLogs?: AccessLogItem[];
  smtpConfig?: {
    senderEmail: string;
    hasAppPassword: boolean;
  };
}

export function AdminDashboard({
  admin,
}: {
  admin: { name: string; email: string; isSuperAdmin: boolean };
}) {
  const router = useRouter();
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [smtpSender, setSmtpSender] = useState("lanxatechnology@gmail.com");
  const [smtpAppPw, setSmtpAppPw] = useState("");
  const [showSmtpPw, setShowSmtpPw] = useState(false);
  const [toast, setToast] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const notify = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4500);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        router.push("/dashboard");
        return;
      }
      const json: AdminOverviewResponse = await res.json();
      setData(json);
      if (json.smtpConfig?.senderEmail) {
        setSmtpSender(json.smtpConfig.senderEmail);
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [router]);

  useEffect(() => {
    loadOverview();
    const timer = setInterval(loadOverview, 8000);
    return () => clearInterval(timer);
  }, [loadOverview]);

  async function runAdminAction(
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        notify("err", json.error || "No se pudo completar la acción.");
      } else {
        notify("ok", successMsg);
        await loadOverview();
      }
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-[#070b14] text-slate-300 gap-3 px-4">
        <RefreshCw className="w-5 h-5 animate-spin text-amber-400 shrink-0" />
        <span className="text-sm">Cargando Panel de Administrador...</span>
      </div>
    );
  }

  const filteredUsers = data.users.filter(
    (u) =>
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      u.name.toLowerCase().includes(search.toLowerCase())
  );

  const accessLogs = data.accessLogs || [];

  return (
    <div className="min-h-[100dvh] bg-[#070b14] text-slate-100 pb-16">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#070b14]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-bold text-sm sm:text-base tracking-tight truncate">
                  Admin <span className="text-amber-400">BOT-IQ</span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 shrink-0">
                  {admin.isSuperAdmin ? "SUPER ADMIN" : "ADMIN"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">{admin.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() =>
                runAdminAction(
                  { action: "stop_all_bots" },
                  "Parada global ejecutada: todos los bots detenidos."
                )
              }
              disabled={busy || data.summary.activeBots === 0}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 disabled:opacity-40 border border-red-500/40 text-red-300 text-xs font-bold transition"
            >
              <OctagonAlert className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Parada Global</span>
              <span>({data.summary.activeBots})</span>
            </button>

            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Mi Trading</span>
            </Link>
          </div>
        </div>
      </header>

      {toast && (
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 mt-3">
          <div
            className={`p-3 rounded-xl border flex items-center gap-2.5 text-xs sm:text-sm ${
              toast.type === "ok"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-red-500/10 border-red-500/30 text-red-300"
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-3.5 sm:px-6 mt-4 sm:mt-6 space-y-5 sm:space-y-6">
        {/* Global KPI Cards (2x2 on mobile, 4 on desktop) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span>USUARIOS</span>
              <Users className="w-4 h-4 text-amber-400 shrink-0" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold font-mono">
              {data.summary.totalUsers}
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2 truncate">
              Bots:{" "}
              <strong className="text-emerald-400">
                {data.summary.activeBots}
              </strong>{" "}
              · Sesiones:{" "}
              <strong className="text-cyan-300">
                {data.summary.activeSessionsCount ?? 0}
              </strong>
            </p>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span>OPERACIONES</span>
              <Activity className="w-4 h-4 text-cyan-400 shrink-0" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold font-mono">
              {data.summary.totalTrades}
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2 truncate">
              Vol:{" "}
              <strong className="text-slate-200">
                {data.summary.totalVolumeUsd.toFixed(0)} USD
              </strong>
            </p>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span>WIN RATE GLOBAL</span>
              <Award className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>
            <div className="text-lg sm:text-2xl font-extrabold font-mono">
              {data.summary.globalWinRate.toFixed(1)}%
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2 truncate">
              Abiertas:{" "}
              <strong className="text-amber-300">
                {data.summary.openTrades}
              </strong>
            </p>
          </div>

          <div className="p-3.5 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-[10px] sm:text-xs text-slate-400 mb-1">
              <span>PNL CONSOLIDADO</span>
              <TrendingUp className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>
            <div
              className={`text-lg sm:text-2xl font-extrabold font-mono truncate ${
                data.summary.globalNetPnl >= 0
                  ? "text-emerald-400"
                  : "text-red-400"
              }`}
            >
              {data.summary.globalNetPnl >= 0 ? "+" : ""}
              {data.summary.globalNetPnl.toFixed(2)}
            </div>
            <p className="text-[10px] sm:text-xs text-slate-400 mt-2">
              Total en USD
            </p>
          </div>
        </div>

        {/* SMTP Password Recovery Sender Configuration (lanxatechnology@gmail.com) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-[#0f1626] border border-slate-800 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-emerald-400 shrink-0" />
              <div>
                <h2 className="font-bold text-sm sm:text-base">
                  Correo Emisor de Recuperación de Contraseñas
                </h2>
                <p className="text-xs text-slate-400">
                  Envía los códigos de 6 dígitos cuando un usuario pulsa
                  &ldquo;¿Olvidaste tu clave?&rdquo;
                </p>
              </div>
            </div>
            <span
              className={`text-[11px] font-bold px-2.5 py-1 rounded-full border self-start sm:self-auto ${
                data.smtpConfig?.hasAppPassword
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  : "bg-amber-500/15 border-amber-500/40 text-amber-300"
              }`}
            >
              {data.smtpConfig?.hasAppPassword
                ? "✓ SMTP Configurado (AES-256)"
                : "Pendiente Contraseña de Aplicación Google"}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <label className="block text-[11px] text-slate-400 mb-1">
                Correo Emisor (Gmail SMTP)
              </label>
              <input
                type="email"
                value={smtpSender}
                onChange={(e) => setSmtpSender(e.target.value)}
                placeholder="lanxatechnology@gmail.com"
                className="w-full px-3 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs"
              />
            </div>

            <div className="md:col-span-5">
              <label className="block text-[11px] text-slate-400 mb-1">
                Contraseña de Aplicación de Google (16 letras)
              </label>
              <div className="relative">
                <input
                  type={showSmtpPw ? "text" : "password"}
                  value={smtpAppPw}
                  onChange={(e) => setSmtpAppPw(e.target.value)}
                  placeholder={
                    data.smtpConfig?.hasAppPassword
                      ? "•••••••••••••••• (guardada, escribe para reemplazar)"
                      : "xxxx xxxx xxxx xxxx"
                  }
                  className="w-full pl-3 pr-10 py-2.5 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs font-mono"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowSmtpPw((prev) => !prev)}
                  aria-label={showSmtpPw ? "Ocultar clave" : "Ver clave"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-200 transition"
                >
                  {showSmtpPw ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="md:col-span-3 flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await runAdminAction(
                    {
                      action: "save_smtp_settings",
                      senderEmail: smtpSender,
                      appPassword: smtpAppPw,
                    },
                    `Credenciales SMTP guardadas para ${smtpSender}.`
                  );
                  setSmtpAppPw("");
                }}
                className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition"
              >
                Guardar SMTP
              </button>
              <button
                type="button"
                disabled={busy || !data.smtpConfig?.hasAppPassword}
                title="Enviar código de prueba a tu correo de administrador"
                onClick={() =>
                  runAdminAction(
                    { action: "test_smtp_email" },
                    `Correo de prueba enviado a ${admin.email}.`
                  )
                }
                className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-cyan-300 text-xs font-semibold inline-flex items-center gap-1 transition"
              >
                <Send className="w-3.5 h-3.5" />
                Probar
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Nota de seguridad de Gmail: inicia sesión en{" "}
            <strong className="text-slate-300">lanxatechnology@gmail.com</strong>{" "}
            → Cuenta de Google → Seguridad →{" "}
            <strong className="text-slate-300">Contraseñas de aplicaciones</strong>,
            genera una clave de 16 letras y pégala arriba (se cifra con
            AES-256-GCM en Neon).
          </p>
        </div>

        {/* Users Management Section */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-sm sm:text-base">
                Cuentas Registradas y Control de Bots
              </h2>
              <p className="text-xs text-slate-400">
                Gestiona saldos Demo, detén bots o administra accesos.
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar usuario o correo..."
                className="w-full pl-9 pr-3 py-2.5 sm:py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-xs focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          {/* Mobile Cards for Users */}
          <div className="md:hidden divide-y divide-slate-800/80">
            {filteredUsers.map((u) => (
              <div key={u.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-slate-100 truncate">
                      {u.name}
                    </div>
                    <div className="text-xs font-mono text-slate-400 truncate">
                      {u.email}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase shrink-0 ${
                      u.isSuperAdmin
                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                        : u.role === "admin"
                          ? "bg-indigo-500/20 text-indigo-300"
                          : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {u.isSuperAdmin ? "SUPER ADMIN" : u.role}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs bg-[#070b14] p-2.5 rounded-xl border border-slate-800/80">
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      BALANCE
                    </span>
                    <span className="font-mono font-bold text-slate-200">
                      {u.bot
                        ? `${u.bot.currentBalance.toLocaleString("en-US")} USD`
                        : "Sin iniciar"}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      TRADES / PNL
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        u.stats.netPnl >= 0 ? "text-emerald-400" : "text-red-400"
                      }`}
                    >
                      {u.stats.tradeCount} ({u.stats.netPnl >= 0 ? "+" : ""}
                      {u.stats.netPnl.toFixed(1)})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Alta:{" "}
                    {new Date(u.createdAt).toLocaleDateString("es-CO", {
                      day: "2-digit",
                      month: "short",
                    })}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {u.bot && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAdminAction(
                              {
                                action: "toggle_user_bot",
                                targetUserId: u.id,
                                isRunning: !u.bot?.isRunning,
                              },
                              `Bot actualizado para ${u.email}.`
                            )
                          }
                          className="p-2 rounded-lg bg-slate-800 text-slate-200"
                        >
                          {u.bot.isRunning ? (
                            <Square className="w-4 h-4 text-red-400" />
                          ) : (
                            <Play className="w-4 h-4 text-emerald-400" />
                          )}
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAdminAction(
                              {
                                action: "set_user_balance",
                                targetUserId: u.id,
                                amount: 10000,
                              },
                              `Saldo Demo restablecido a 10,000 USD.`
                            )
                          }
                          className="p-2 rounded-lg bg-slate-800 text-cyan-300"
                        >
                          <DollarSign className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    {!u.isSuperAdmin && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAdminAction(
                              {
                                action: "toggle_admin_role",
                                targetUserId: u.id,
                              },
                              `Rol cambiado para ${u.email}.`
                            )
                          }
                          className="p-2 rounded-lg bg-slate-800 text-amber-300"
                        >
                          <Crown className="w-4 h-4" />
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAdminAction(
                              {
                                action: "toggle_suspend",
                                targetUserId: u.id,
                                isSuspended: !u.isSuspended,
                              },
                              `Estado de suspensión cambiado.`
                            )
                          }
                          className="p-2 rounded-lg bg-slate-800 text-orange-300"
                        >
                          <Ban className="w-4 h-4" />
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(`¿Eliminar cuenta ${u.email}?`)
                            ) {
                              runAdminAction(
                                { action: "delete_user", targetUserId: u.id },
                                `Cuenta eliminada.`
                              );
                            }
                          }}
                          className="p-2 rounded-lg bg-red-500/15 text-red-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table for Users */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#070b14] text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Usuario / Registro</th>
                  <th className="py-3 px-4">Rol / Estado</th>
                  <th className="py-3 px-4">Modo / Estrategia</th>
                  <th className="py-3 px-4">Balance</th>
                  <th className="py-3 px-4">Trades / PnL</th>
                  <th className="py-3 px-4">Bot</th>
                  <th className="py-3 px-4 text-right">Acciones Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-800/30 transition">
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-slate-100">
                        {u.name}
                      </div>
                      <div className="text-slate-400 font-mono text-[11px]">
                        {u.email}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 space-x-1.5">
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] uppercase ${
                          u.isSuperAdmin
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : u.role === "admin"
                              ? "bg-indigo-500/20 text-indigo-300"
                              : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {u.isSuperAdmin ? "SUPER ADMIN" : u.role}
                      </span>
                      {u.isSuspended && (
                        <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 font-bold text-[10px]">
                          SUSPENDIDO
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-slate-300">
                      {u.bot ? (
                        <>
                          <div className="font-semibold">
                            {u.bot.accountType} ·{" "}
                            {u.bot.executionMode === "CLOUD_DEMO"
                              ? "Nube"
                              : "IQ Python"}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {u.bot.strategy} ({u.bot.riskPercent}% saldo)
                          </div>
                        </>
                      ) : (
                        <span className="text-slate-500">Sin inicializar</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 font-mono font-bold text-slate-200">
                      {u.bot
                        ? `${u.bot.currentBalance.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                          })} USD`
                        : "--"}
                    </td>

                    <td className="py-3.5 px-4 font-mono">
                      <div>
                        {u.stats.tradeCount} ops ({u.stats.wins}W /{" "}
                        {u.stats.losses}L)
                      </div>
                      <div
                        className={
                          u.stats.netPnl >= 0
                            ? "text-emerald-400 font-bold"
                            : "text-red-400 font-bold"
                        }
                      >
                        {u.stats.netPnl >= 0 ? "+" : ""}
                        {u.stats.netPnl.toFixed(2)} USD
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      {u.bot?.isRunning ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 font-bold text-[11px]">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                          ACTIVO
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-400 text-[11px]">
                          DETENIDO
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        {u.bot && (
                          <>
                            <button
                              disabled={busy}
                              title={
                                u.bot.isRunning
                                  ? "Detener bot"
                                  : "Iniciar bot"
                              }
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "toggle_user_bot",
                                    targetUserId: u.id,
                                    isRunning: !u.bot?.isRunning,
                                  },
                                  `Estado del bot actualizado para ${u.email}.`
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                            >
                              {u.bot.isRunning ? (
                                <Square className="w-3.5 h-3.5 text-red-400" />
                              ) : (
                                <Play className="w-3.5 h-3.5 text-emerald-400" />
                              )}
                            </button>

                            <button
                              disabled={busy}
                              title="Recargar Demo a 10,000 USD"
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "set_user_balance",
                                    targetUserId: u.id,
                                    amount: 10000,
                                  },
                                  `Saldo Demo restablecido a 10,000 USD.`
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 transition"
                            >
                              <DollarSign className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}

                        {!u.isSuperAdmin && (
                          <>
                            <button
                              disabled={busy}
                              title="Alternar rol Administrador"
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "toggle_admin_role",
                                    targetUserId: u.id,
                                  },
                                  `Rol actualizado para ${u.email}.`
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 transition"
                            >
                              <Crown className="w-3.5 h-3.5" />
                            </button>

                            <button
                              disabled={busy}
                              title="Suspender / Reactivar"
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "toggle_suspend",
                                    targetUserId: u.id,
                                    isSuspended: !u.isSuspended,
                                  },
                                  `Estado de suspensión actualizado.`
                                )
                              }
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-orange-300 transition"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>

                            <button
                              disabled={busy}
                              title="Eliminar usuario"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `¿Eliminar permanentemente la cuenta ${u.email}?`
                                  )
                                ) {
                                  runAdminAction(
                                    {
                                      action: "delete_user",
                                      targetUserId: u.id,
                                    },
                                    `Usuario eliminado.`
                                  );
                                }
                              }}
                              className="p-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/30 text-red-400 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Access Audit Log (Bitácora Permanente de Ingresos a la Plataforma) */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-amber-400 shrink-0" />
              <h2 className="font-bold text-sm sm:text-base">
                Bitácora de Ingresos y Registros en Plataforma
              </h2>
            </div>
            <span className="text-[11px] sm:text-xs text-slate-400">
              {accessLogs.length} eventos
            </span>
          </div>

          {accessLogs.length === 0 ? (
            <div className="py-8 px-4 text-center text-slate-500 text-xs sm:text-sm">
              Los próximos inicios de sesión y registros quedarán grabados aquí
              con fecha, correo, IP y dispositivo.
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 max-h-80 overflow-y-auto">
              {accessLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[10px] shrink-0 ${
                        log.eventType === "SIGN_UP"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-cyan-500/20 text-cyan-300"
                      }`}
                    >
                      {log.eventType === "SIGN_UP" ? "NUEVO REGISTRO" : "INGRESO"}
                    </span>
                    <span className="font-semibold text-slate-200 truncate">
                      {log.userName}
                    </span>
                    <span className="font-mono text-slate-400 truncate">
                      ({log.userEmail})
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-slate-400 font-mono pl-1 sm:pl-0">
                    <span className="inline-flex items-center gap-1 text-slate-300 font-sans">
                      {log.deviceType === "Móvil" ? (
                        <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Monitor className="w-3.5 h-3.5 text-cyan-400" />
                      )}
                      {log.deviceType}
                    </span>
                    <span>{log.ipAddress || "IP"}</span>
                    <span>
                      {new Date(log.createdAt).toLocaleString("es-CO", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Global Audit Log of Recent Trades */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
            <h2 className="font-bold text-sm sm:text-base">
              Auditoría Global de Operaciones
            </h2>
            <span className="text-[11px] sm:text-xs text-slate-400">
              Últimas {data.recentTrades.length}
            </span>
          </div>

          {data.recentTrades.length === 0 ? (
            <div className="py-8 text-center text-slate-500 text-xs sm:text-sm">
              Aún no se registran operaciones en la plataforma.
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-800/80">
                {data.recentTrades.map((t) => (
                  <div key={t.id} className="p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold font-mono text-slate-100">
                        {t.asset} · {t.direction}
                      </span>
                      <span
                        className={`font-mono font-bold ${
                          t.status === "OPEN"
                            ? "text-amber-300"
                            : t.profit >= 0
                              ? "text-emerald-400"
                              : "text-red-400"
                        }`}
                      >
                        {t.status === "OPEN"
                          ? "EN CURSO"
                          : `${t.profit >= 0 ? "+" : ""}${t.profit.toFixed(2)} USD`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="truncate">{t.userEmail}</span>
                      <span className="font-mono">
                        {t.stakeAmount.toFixed(2)} USD
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#070b14] text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Hora</th>
                      <th className="py-3 px-4">Usuario</th>
                      <th className="py-3 px-4">Activo</th>
                      <th className="py-3 px-4">Mercado</th>
                      <th className="py-3 px-4">Dirección</th>
                      <th className="py-3 px-4">Estrategia</th>
                      <th className="py-3 px-4">Monto</th>
                      <th className="py-3 px-4">Estado</th>
                      <th className="py-3 px-4 text-right">PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80 font-mono">
                    {data.recentTrades.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4 text-slate-400">
                          {new Date(t.openedAt).toLocaleTimeString("es-CO")}
                        </td>
                        <td className="py-3 px-4 font-sans">
                          <div className="text-slate-200 font-medium">
                            {t.userName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {t.userEmail}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-200">
                          {t.asset}
                        </td>
                        <td className="py-3 px-4 uppercase text-slate-400">
                          {t.marketType}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded font-bold ${
                              t.direction === "CALL" || t.direction === "BUY"
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-red-500/15 text-red-400"
                            }`}
                          >
                            {t.direction}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-sans text-slate-300">
                          {t.strategy}
                        </td>
                        <td className="py-3 px-4">
                          {t.stakeAmount.toFixed(2)} USD
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              t.status === "WIN"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : t.status === "LOSS"
                                  ? "bg-red-500/20 text-red-300"
                                  : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
                            {t.status}
                          </span>
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-bold ${
                            t.profit > 0
                              ? "text-emerald-400"
                              : t.profit < 0
                                ? "text-red-400"
                                : "text-slate-400"
                          }`}
                        >
                          {t.status === "OPEN"
                            ? "En curso"
                            : `${t.profit >= 0 ? "+" : ""}${t.profit.toFixed(2)} USD`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
