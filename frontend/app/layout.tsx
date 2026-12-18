import type { Metadata } from "next";
import { Familjen_Grotesk, Geist_Mono, Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import { ConfirmProvider } from "@/components/common/ConfirmProvider";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/context/AuthProvider";
import { SettingsProvider } from "@/context/SettingsProvider";

const familjen = Familjen_Grotesk({ variable: "--font-familjen", subsets: ["latin"] });
const hanken = Hanken_Grotesk({ variable: "--font-hanken", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "API Sentinel", template: "%s | API Sentinel" },
  description: "API Sentinel calls your endpoints on a schedule and alerts you when one stops answering properly.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    // next-themes sets data-mode before React starts, which React would otherwise report as a mismatch
    <html lang="en" suppressHydrationWarning className={`${familjen.variable} ${hanken.variable} ${geistMono.variable}`}>
      <body>
        <ThemeProvider>
          <AuthProvider>
            <SettingsProvider>
              <ConfirmProvider>{children}</ConfirmProvider>
            </SettingsProvider>
          </AuthProvider>
          <Toaster position="bottom-right" closeButton />
        </ThemeProvider>
      </body>
    </html>
  );
}
