import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "INVOXA", template: "%s · INVOXA" },
  description: "Create invoices. Share a link. Get paid directly to your wallet.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className={GeistSans.variable}>
    <body>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {children}
      <Toaster position="bottom-right" closeButton />
    </body>
  </html>;
}
