import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  Activity,
  ShieldCheck,
  TrendingUp,
  Layers,
  Lock,
  ArrowRight,
} from "lucide-react";
import { auth } from "@/lib/auth";

export default async function HomePage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) {
    redirect("/dashboard");
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#070b14] relative overflow-hidden">
      {/* Subtle radial glow */}
      <div className="pointer-events-none absolute top-[-180px] left-1/2 -translate-x-1/2 w-[90vw] max-w-[760px] h-[360px] bg-emerald-500/10 blur-[120px] rounded-full" />

      <header className="border-b border-slate-800/80 bg-[#070b14]/85 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400" />
            </div>
            <span className="font-bold text-base sm:text-lg tracking-tight whitespace-nowrap">
              BOT-IQ <span className="text-emerald-400">Pro</span>
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Link
              href="/sign-in"
              className="px-3 py-2 text-xs sm:text-sm font-medium text-slate-300 hover:text-white transition whitespace-nowrap"
            >
              Ingresar
            </Link>
            <Link
              href="/sign-up"
              className="px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition whitespace-nowrap"
            >
              Crear Cuenta
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto px-4 sm:px-6 py-12 sm:py-20 flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[11px] sm:text-xs font-medium mb-6 max-w-full">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <span className="truncate">
            Modo Demo Integrado + Motor IQ Option Python
          </span>
        </div>

        <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight max-w-4xl leading-tight">
          Trading Automatizado en{" "}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400">
            IQ Option
          </span>{" "}
          con Gestión de Riesgo Inteligente
        </h1>

        <p className="mt-5 sm:mt-6 text-slate-400 text-sm sm:text-lg max-w-2xl leading-relaxed">
          Opera Opciones <strong>Binarias, Digitales, Forex y Cripto</strong>{" "}
          (mercado normal y OTC) con estrategias <strong>Bollinger + RSI</strong>,{" "}
          <strong>EMAs</strong> y <strong>MHI</strong>, calculando cada entrada
          acorde a tu saldo desde tu celular o computadora.
        </p>

        <div className="mt-8 sm:mt-10 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-4 w-full sm:w-auto">
          <Link
            href="/sign-up"
            className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm sm:text-base shadow-lg shadow-emerald-500/20 transition"
          >
            Crear Cuenta con Clave
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/sign-in"
            className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-sm sm:text-base transition"
          >
            <Lock className="w-4 h-4 text-slate-400" />
            Ingresar al Panel
          </Link>
        </div>

        <div className="mt-14 sm:mt-20 grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 w-full text-left">
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <TrendingUp className="w-7 h-7 sm:w-8 sm:h-8 text-emerald-400 mb-3.5" />
            <h3 className="font-bold text-base sm:text-lg mb-2">
              Binarias, Digitales, Forex & Cripto
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Detección automática de pares abiertos y mercados OTC, filtro de
              payout mínimo y lectura de velas con Bandas de Bollinger + RSI,
              cruce de EMAs y patrón MHI.
            </p>
          </div>

          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <ShieldCheck className="w-7 h-7 sm:w-8 sm:h-8 text-cyan-400 mb-3.5" />
            <h3 className="font-bold text-base sm:text-lg mb-2">
              Riesgo Acorde a tu Monto
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Ajusta automáticamente cada operación según un porcentaje exacto
              de tu balance actual, interés compuesto (Soros) o Martingala
              limitada, con Stop Win y Stop Loss diarios.
            </p>
          </div>

          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <Layers className="w-7 h-7 sm:w-8 sm:h-8 text-indigo-400 mb-3.5" />
            <h3 className="font-bold text-base sm:text-lg mb-2">
              Adaptado a Móvil & Escritorio
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Cuenta protegida con usuario y clave, credenciales cifradas con
              AES-256-GCM y estación adaptable a cualquier pantalla de celular,
              tablet o PC.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
