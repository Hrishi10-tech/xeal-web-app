import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/caveat/700.css";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HydrationMark } from "@/components/app/hydration-mark";

export const metadata: Metadata = {
  title: { default: "Xeal: Xeal the deal", template: "%s · Xeal" },
  description: "Send, sign and seal documents. Xeal the deal.",
  applicationName: "Xeal",
  appleWebApp: { capable: true, title: "Xeal", statusBarStyle: "black" },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request makes every page dynamic, so each response carries the per-request CSP nonce.
  await headers();
  return (
    <html lang="en" className="dark h-full" suppressHydrationWarning>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <TooltipProvider>{children}</TooltipProvider>
        <Toaster theme="dark" position="top-center" />
        <HydrationMark />
      </body>
    </html>
  );
}
