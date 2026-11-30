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

interface AdminOverviewResponse {
  summary: {
    totalUsers: number;
    activeBots: number;
    suspendedUsers: number;
    totalTrades: number;
    openTrades: number;
    totalVolumeUsd: number;
    globalWinRate: number;
    globalNetPnl: number;
  };
  users: AdminUserItem[];
  recentTrades: AdminTradeItem[];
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
      <div className="min-h-screen flex items-center justify-center bg-[#070b14] text-slate-300 gap-3">
        <RefreshCw className="w-5 h-5 animate-spin text-amber-400" />
        <span>Cargando Panel de Administrador...</span>
      </div>
    );
  }

  const filteredUsers = data.users.filter(
    (u) =>
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      u.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100 pb-16">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#070b14]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
              <Shield className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold tracking-tight">
                  Panel Administrador{" "}
                  <span className="text-amber-400">BOT-IQ</span>
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300">
                  {admin.isSuperAdmin ? "SUPER ADMIN" : "ADMIN"}
                </span>
              </div>
              <p className="text-xs text-slate-400 hidden sm:block">
                Administrador activo: {admin.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() =>
                runAdminAction(
                  { action: "stop_all_bots" },
                  "Parada global ejecutada: todos los bots están detenidos."
                )
              }
              disabled={busy || data.summary.activeBots === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 disabled:opacity-40 border border-red-500/40 text-red-300 text-xs font-bold transition"
            >
              <OctagonAlert className="w-4 h-4" />
              Parada Global ({data.summary.activeBots})
            </button>

            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              Mi Trading
            </Link>
          </div>
        </div>
      </header>

      {toast && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-4">
          <div
            className={`p-3.5 rounded-xl border flex items-center gap-2.5 text-sm ${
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

      <main className="max-w-7xl mx-auto px-4 sm:px-6 mt-6 space-y-6">
        {/* Global KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>USUARIOS REGISTRADOS</span>
              <Users className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono">
              {data.summary.totalUsers}
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Bots encendidos:{" "}
              <strong className="text-emerald-400">
                {data.summary.activeBots}
              </strong>{" "}
              | Suspendidos:{" "}
              <strong className="text-red-400">
                {data.summary.suspendedUsers}
              </strong>
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>OPERACIONES GLOBALES</span>
              <Activity className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono">
              {data.summary.totalTrades}
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Volumen operado:{" "}
              <strong className="text-slate-200">
                {data.summary.totalVolumeUsd.toLocaleString("en-US", {
                  minimumFractionDigits: 2,
                })}{" "}
                USD
              </strong>
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>WIN RATE PLATAFORMA</span>
              <Award className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-extrabold font-mono">
              {data.summary.globalWinRate.toFixed(1)}%
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Órdenes abiertas ahora:{" "}
              <strong className="text-amber-300">
                {data.summary.openTrades}
              </strong>
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-[#0f1626] border border-slate-800">
            <div className="flex items-center justify-between text-xs text-slate-400 mb-1">
              <span>PNL NETO ACUMULADO</span>
              <TrendingUp className="w-4 h-4 text-emerald-400" />
            </div>
            <div
              className={`text-2xl font-extrabold font-mono ${
                data.summary.globalNetPnl >= 0
                  ? "text-emerald-400"
                  : "text-red-400"
              }`}
            >
              {data.summary.globalNetPnl >= 0 ? "+" : ""}
              {data.summary.globalNetPnl.toFixed(2)} USD
            </div>
            <p className="text-xs text-slate-400 mt-2">
              Consolidado de cuentas activas
            </p>
          </div>
        </div>

        {/* Users Management Table */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="p-5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-base">
                Control de Cuentas, Permisos y Bots por Usuario
              </h2>
              <p className="text-xs text-slate-400">
                Administra saldos Demo, detén bots individuales, suspende accesos
                o asigna permisos.
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre o correo..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-xs focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#070b14] text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">Usuario</th>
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
                                  ? "Detener bot del usuario"
                                  : "Iniciar bot del usuario"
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
                              title="Recargar saldo Demo a 10,000 USD"
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "set_user_balance",
                                    targetUserId: u.id,
                                    amount: 10000,
                                  },
                                  `Saldo Demo restablecido a 10,000 USD para ${u.email}.`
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
                              title={
                                u.isSuspended
                                  ? "Reactivar cuenta"
                                  : "Suspender cuenta"
                              }
                              onClick={() =>
                                runAdminAction(
                                  {
                                    action: "toggle_suspend",
                                    targetUserId: u.id,
                                    isSuspended: !u.isSuspended,
                                  },
                                  u.isSuspended
                                    ? `Cuenta reactivada: ${u.email}`
                                    : `Cuenta suspendida: ${u.email}`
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
                                    `Usuario ${u.email} eliminado.`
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

        {/* Global Audit Log of Recent Operations */}
        <div className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="font-bold text-base">
              Auditoría Global de Operaciones (Todos los Usuarios)
            </h2>
            <span className="text-xs text-slate-400">
              Últimas {data.recentTrades.length} órdenes en plataforma
            </span>
          </div>

          <div className="overflow-x-auto">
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
                {data.recentTrades.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="py-8 text-center text-slate-500 font-sans"
                    >
                      Aún no se registran operaciones en la plataforma.
                    </td>
                  </tr>
                ) : (
                  data.recentTrades.map((t) => (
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
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
