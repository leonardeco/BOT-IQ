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
    <div className="min-h-screen flex flex-col bg-[#070b14] relative overflow-hidden">
      {/* Subtle radial glow */}
      <div className="pointer-events-none absolute top-[-180px] left-1/2 -translate-x-1/2 w-[760px] h-[420px] bg-emerald-500/10 blur-[120px] rounded-full" />

      <header className="border-b border-slate-800/80 bg-[#070b14]/80 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <Activity className="w-5 h-5 text-emerald-400" />
            </div>
            <span className="font-bold text-lg tracking-tight">
              BOT-IQ <span className="text-emerald-400">Pro</span>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/sign-in"
              className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white transition"
            >
              Iniciar Sesión
            </Link>
            <Link
              href="/sign-up"
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition"
            >
              Crear Cuenta
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto px-6 py-20 flex flex-col items-center text-center">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-medium mb-6">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          Modo Demo Practice Integrado + Motor IQ Option Python
        </div>

        <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight max-w-4xl leading-tight">
          Trading Automatizado en{" "}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400">
            IQ Option
          </span>{" "}
          con Gestión de Riesgo Inteligente
        </h1>

        <p className="mt-6 text-slate-400 text-lg max-w-2xl leading-relaxed">
          Opera Opciones <strong>Binarias, Digitales, Forex y Cripto</strong>{" "}
          (mercado normal y OTC) con estrategias <strong>Bollinger + RSI</strong>,{" "}
          <strong>EMAs</strong> y <strong>MHI</strong>, calculando cada entrada
          automáticamente acorde a tu saldo.
        </p>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <Link
            href="/sign-up"
            className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-base shadow-lg shadow-emerald-500/20 transition"
          >
            Crear Cuenta con Clave
            <ArrowRight className="w-4 h-4" />
          </Link>
          <Link
            href="/sign-in"
            className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold text-base transition"
          >
            <Lock className="w-4 h-4 text-slate-400" />
            Ingresar al Panel
          </Link>
        </div>

        <div className="mt-20 grid grid-cols-1 md:grid-cols-3 gap-6 w-full text-left">
          <div className="p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <TrendingUp className="w-8 h-8 text-emerald-400 mb-4" />
            <h3 className="font-bold text-lg mb-2">
              Binarias, Digitales, Forex & Cripto
            </h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Detección automática de pares abiertos y mercados OTC, filtro de
              payout mínimo y lectura de velas con Bandas de Bollinger + RSI,
              cruce de EMAs y patrón MHI.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <ShieldCheck className="w-8 h-8 text-cyan-400 mb-4" />
            <h3 className="font-bold text-lg mb-2">
              Riesgo Acorde a tu Monto
            </h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Ajusta automáticamente cada operación según un porcentaje exacto
              de tu balance actual, interés compuesto (Soros) o Martingala
              limitada, con Stop Win y Stop Loss diarios.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-[#0f1626] border border-slate-800">
            <Layers className="w-8 h-8 text-indigo-400 mb-4" />
            <h3 className="font-bold text-lg mb-2">
              Acceso Privado & Demo Instantáneo
            </h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Cuenta protegida con usuario y clave, credenciales de IQ Option
              cifradas con AES-256-GCM y simulador Demo en la nube listo desde
              el primer segundo.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
