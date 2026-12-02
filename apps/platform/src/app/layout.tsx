import type { Metadata } from "next";
import { headers } from "next/headers";
import { Outfit } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

const outfit = Outfit({
  subsets: ["latin"],
  variable: "--font-outfit",
});

export const metadata: Metadata = {
  title: "Plataforma Solar Buy-Side",
  description: "SaaS de comparação de fornecedores e propostas solares",
  icons: {
    icon: [
      { url: "/icon.png", type: "image/png" },
      { url: "/favicon.png", type: "image/png" },
    ],
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Torna toda página dinâmica: cada resposta sai com os scripts do Next
  // marcados com o nonce da CSP daquele request (proxy.ts). Os scripts que
  // eles injetam (Analytics/SpeedInsights) passam pelo 'strict-dynamic'.
  await headers();
  return (
    <html
      lang="pt-BR"
      className={`${outfit.variable} font-sans h-full antialiased`}
      style={{ colorScheme: "light" }}
    >
      <body className="min-h-full bg-background text-foreground flex flex-col font-sans">
        {children}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
