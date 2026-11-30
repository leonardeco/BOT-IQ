import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#070b14",
};

export const metadata: Metadata = {
  title: "BOT-IQ Pro | Trading Automatizado Binarias, Digitales & Cripto",
  description:
    "Plataforma de trading algorítmico para IQ Option con Bandas de Bollinger + RSI, EMAs, MHI y gestión de riesgo dinámica acorde al saldo.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className="dark">
      <body className="font-sans antialiased min-h-[100dvh] overflow-x-hidden bg-[#070b14] text-slate-100">
        {children}
      </body>
    </html>
  );
}
