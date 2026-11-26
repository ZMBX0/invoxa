import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "INVOXA", template: "%s · INVOXA" },
  description: "Create invoices. Share a link. Get paid directly to your wallet.",
  applicationName: "INVOXA",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "INVOXA", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/icons/favicon-32.png", type: "image/png", sizes: "32x32" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = { themeColor: "#0040FF" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={GeistSans.variable}>
    <body>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {children}
      <Toaster position="bottom-right" closeButton />
    </body>
  </html>;
}
