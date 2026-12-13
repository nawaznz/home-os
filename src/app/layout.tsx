import type { Metadata, Viewport } from "next";
import "@/theme/fonts.css";
import "@/theme/tokens.css";
import "@/theme/base.css";
import { ServiceWorker } from "@/components/ServiceWorker";

export const metadata: Metadata = {
  title: "Home",
  description: "Our household: groceries, tasks and the week ahead.",
  applicationName: "Home OS",
  appleWebApp: { capable: true, title: "Home", statusBarStyle: "default" },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0f10" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-NZ" data-build={process.env.APP_BUILD_ID}>
      <body>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
