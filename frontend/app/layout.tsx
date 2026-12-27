import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/AppShell";
import { AuthSessionProvider } from "@/components/AuthSessionProvider";
import {
  IroAssistant,
  IroAssistantProvider,
} from "@/components/IroAssistant";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "NEXORA — Turn Any Input into Intelligence",
  description:
    "Turn Any Input into Intelligence. Turn crumpled receipts, scanned documents, and noisy voice recordings into clear, structured, verified data.",
  icons: {
    icon: "/icon.png",
  },
};

const themeInitScript = `
(function () {
  try {
    var saved = localStorage.getItem('nebula-theme');
    if (saved === 'dark') {
      document.documentElement.classList.add('dark');
      document.documentElement.dataset.theme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      document.documentElement.dataset.theme = 'light';
    }
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="relative min-h-full font-sans antialiased">
        <video
          src="/bg-animation.mp4"
          autoPlay
          loop
          muted
          playsInline
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-20 h-full w-full object-cover opacity-35"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10 bg-white/40 dark:bg-slate-950/60"
        />
        <AuthSessionProvider>
          <IroAssistantProvider>
            <AppShell>{children}</AppShell>
            <IroAssistant />
          </IroAssistantProvider>
        </AuthSessionProvider>
      </body>
    </html>
  );
}
