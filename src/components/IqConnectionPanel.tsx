"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Circle,
  Cpu,
  KeyRound,
  Loader2,
  PlugZap,
  ShieldAlert,
  Smartphone,
  Wifi,
  WifiOff,
} from "lucide-react";

export interface ConnectionInfo {
  isIqMode: boolean;
  engineOnline: boolean;
  heartbeatAgeSec: number | null;
  liveData: boolean;
  liveAgeSec: number | null;
  liveBalance: number | null;
  liveMarket: string | null;
  balanceKnown: boolean;
  balanceSource: "iq" | "simulated" | "unknown";
  historyPairs: {
    pair: string;
    candles: number;
    timeframeSeconds: number;
    ageSec: number;
  }[];
}

interface PanelConfig {
  executionMode: string;
  accountType: string;
  isRunning: boolean;
  iqAuthMethod: string;
  iqEmail: string | null;
  hasIqPassword: boolean;
  hasIqSsid: boolean;
  workerStatus: string;
  workerMessage: string | null;
  currentBalance: number;
}

type Tone = "ok" | "wait" | "warn" | "off";

const TONE_CLASSES: Record<Tone, string> = {
  ok: "bg-emerald-500/15 border-emerald-500/40 text-emerald-300",
  wait: "bg-cyan-500/15 border-cyan-500/40 text-cyan-300",
  warn: "bg-red-500/15 border-red-500/40 text-red-300",
  off: "bg-slate-800 border-slate-700 text-slate-300",
};

function overallStatus(cfg: PanelConfig, conn: ConnectionInfo): { label: string; tone: Tone } {
  if (!conn.engineOnline) return { label: "Motor apagado", tone: "off" };
  if (cfg.workerStatus === "awaiting_2fa") return { label: "Esperando código 2FA", tone: "wait" };
  if (cfg.workerStatus === "error") return { label: "Error de conexión", tone: "warn" };
  if (cfg.workerStatus === "paused_risk") return { label: "Pausado por riesgo", tone: "warn" };
  if (!cfg.isRunning) return { label: "Motor listo · bot detenido", tone: "off" };
  if (cfg.workerStatus === "connected") return { label: "Conectado a IQ Option", tone: "ok" };
  return { label: "Conectando...", tone: "wait" };
}

function Step({
  done,
  active,
  title,
  hint,
}: {
  done: boolean;
  active: boolean;
  title: string;
  hint: React.ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5">
      {done ? (
        <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-400" />
      ) : active ? (
        <Loader2 className="w-4 h-4 mt-0.5 shrink-0 text-cyan-400 animate-spin" />
      ) : (
        <Circle className="w-4 h-4 mt-0.5 shrink-0 text-slate-600" />
      )}
      <div className="min-w-0">
        <p className={`text-xs font-semibold ${done ? "text-slate-200" : "text-slate-300"}`}>{title}</p>
        <div className="text-[11px] text-slate-400 leading-relaxed">{hint}</div>
      </div>
    </li>
  );
}

export function IqConnectionPanel({
  config,
  connection,
  onSubmit2fa,
  onOpenSettings,
  onQuickSet,
}: {
  config: PanelConfig;
  connection: ConnectionInfo;
  onSubmit2fa: (code: string) => Promise<boolean>;
  onOpenSettings: () => void;
  onQuickSet: (patch: {
    accountType?: "PRACTICE" | "REAL";
    iqAuthMethod?: "PASSWORD" | "SSID";
  }) => void;
}) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);

  if (!connection.isIqMode) {
    return (
      <div className="p-3.5 rounded-2xl bg-[#0f1626] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-slate-300">
          <PlugZap className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Estás en <strong>Simulador Demo en Nube</strong>: el gráfico y las señales usan precios simulados, no los de IQ Option.
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="shrink-0 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-cyan-300 transition"
        >
          Conectar IQ Option
        </button>
      </div>
    );
  }

  const status = overallStatus(config, connection);
  const hasPasswordCreds = Boolean(config.iqEmail) && config.hasIqPassword;
  const hasCredentials =
    config.iqAuthMethod === "SSID" ? config.hasIqSsid : hasPasswordCreds;
  // Eligió un método sin datos pero el otro sí está guardado.
  const methodMismatch =
    !hasCredentials &&
    ((config.iqAuthMethod === "SSID" && hasPasswordCreds) ||
      (config.iqAuthMethod !== "SSID" && config.hasIqSsid));
  const sessionReady = connection.engineOnline && config.isRunning && config.workerStatus === "connected";
  const balance = connection.liveBalance ?? config.currentBalance;
  const realAutoTrading = config.accountType === "REAL" && config.executionMode === "IQ_WORKER";

  async function handle2fa(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    try {
      if (await onSubmit2fa(code)) setCode("");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-2xl bg-[#0f1626] border border-slate-800 overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {connection.engineOnline ? (
            <Wifi className="w-4 h-4 text-emerald-400" />
          ) : (
            <WifiOff className="w-4 h-4 text-slate-500" />
          )}
          <h2 className="font-bold text-sm">Conexión IQ Option</h2>
          <span className="text-[11px] text-slate-500">
            {config.executionMode === "IQ_SIGNAL_ONLY" ? "Solo alertas (no opera)" : "Auto-trading"}
          </span>
        </div>
        <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${TONE_CLASSES[status.tone]}`}>
          {status.label}
        </span>
      </div>

      <div className="p-4 sm:p-5 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <ol className="space-y-3">
          <Step
            done={hasCredentials}
            active={false}
            title="1. Credenciales guardadas"
            hint={
              hasCredentials ? (
                config.iqAuthMethod === "SSID" ? "Token SSID cifrado." : `${config.iqEmail} · clave cifrada.`
              ) : methodMismatch ? (
                <button
                  type="button"
                  onClick={() =>
                    onQuickSet({ iqAuthMethod: config.iqAuthMethod === "SSID" ? "PASSWORD" : "SSID" })
                  }
                  className="text-cyan-300 hover:underline text-left"
                >
                  Tienes datos guardados para el otro método. Usar{" "}
                  {config.iqAuthMethod === "SSID" ? "Correo + Clave" : "Token SSID"} →
                </button>
              ) : (
                <button type="button" onClick={onOpenSettings} className="text-cyan-300 hover:underline">
                  Guarda tu correo y clave de IQ Option →
                </button>
              )
            }
          />
          <Step
            done={connection.engineOnline}
            active={false}
            title="2. Motor encendido en tu PC"
            hint={
              connection.engineOnline ? (
                `Último latido hace ${connection.heartbeatAgeSec ?? 0}s.`
              ) : (
                <>
                  Ejecuta <code className="px-1 py-0.5 rounded bg-slate-900 text-slate-200">iniciar_motor_iq.bat</code> en
                  la carpeta del proyecto y déjalo abierto. Vercel no puede abrir la conexión con IQ Option por sí solo.
                </>
              )
            }
          />
          <Step
            done={sessionReady}
            active={connection.engineOnline && config.isRunning && !sessionReady && config.workerStatus !== "error"}
            title="3. Sesión iniciada en IQ Option"
            hint={
              sessionReady
                ? connection.liveData
                  ? `Recibiendo velas reales (hace ${connection.liveAgeSec ?? 0}s).`
                  : "Conectado. Esperando el primer paquete de velas..."
                : config.isRunning
                  ? "El motor está iniciando sesión."
                  : "Pulsa «Iniciar Bot» para que el motor entre a tu cuenta."
            }
          />
        </ol>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 mb-1.5">Cuenta</p>
              <div className="grid grid-cols-2 gap-1">
                {(["PRACTICE", "REAL"] as const).map((acc) => (
                  <button
                    key={acc}
                    type="button"
                    disabled={config.isRunning}
                    title={config.isRunning ? "Detén el bot para cambiar de cuenta" : undefined}
                    onClick={() => config.accountType !== acc && onQuickSet({ accountType: acc })}
                    className={`py-1.5 rounded-lg border text-[11px] font-bold transition disabled:cursor-not-allowed ${
                      config.accountType === acc
                        ? acc === "PRACTICE"
                          ? "bg-amber-500/20 border-amber-500 text-amber-300"
                          : "bg-emerald-500/20 border-emerald-500 text-emerald-300"
                        : "bg-transparent border-slate-800 text-slate-500 hover:text-slate-300"
                    }`}
                  >
                    {acc === "PRACTICE" ? "DEMO" : "REAL"}
                  </button>
                ))}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#070b14] border border-slate-800">
              <p className="text-[10px] uppercase tracking-wider text-slate-500">
                Saldo {connection.liveData ? "IQ en vivo" : "IQ Option"}
              </p>
              <p className="text-sm font-bold text-slate-100">
                {connection.balanceKnown
                  ? `${balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
                  : "— (aún sin conectar)"}
              </p>
            </div>
          </div>

          {config.workerStatus === "awaiting_2fa" && connection.engineOnline && (
            <form onSubmit={handle2fa} className="p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/40 space-y-2">
              <p className="text-xs text-cyan-200 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5" />
                IQ Option envió un código a tu teléfono o app. Escríbelo aquí:
              </p>
              <div className="flex gap-2">
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  placeholder="Código"
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#070b14] border border-slate-700 text-base sm:text-sm tracking-widest"
                />
                <button
                  type="submit"
                  disabled={sending || code.length < 4}
                  className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition"
                >
                  {sending ? "Enviando..." : "Enviar"}
                </button>
              </div>
            </form>
          )}

          {realAutoTrading && (
            <p className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-[11px] text-red-200 flex gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Auto-trading con dinero REAL. Por seguridad el motor lo rechaza salvo que agregues{" "}
                <code className="px-1 rounded bg-slate-900">IQ_ALLOW_REAL=true</code> en el <code>.env.local</code> de tu PC.
                Prueba primero en PRACTICE.
              </span>
            </p>
          )}

          {config.workerMessage && (
            <p className="p-3 rounded-xl bg-[#070b14] border border-slate-800 text-[11px] text-slate-300 flex gap-2">
              {config.workerStatus === "error" ? (
                <KeyRound className="w-3.5 h-3.5 shrink-0 text-red-400 mt-0.5" />
              ) : (
                <Cpu className="w-3.5 h-3.5 shrink-0 text-cyan-400 mt-0.5" />
              )}
              <span className="break-words">{config.workerMessage}</span>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
