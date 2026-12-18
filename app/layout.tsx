
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ID Hisab Manager",
  description: "Smart ID and daily hisab management system",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
