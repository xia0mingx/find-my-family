import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Find My Family",
  description: "A shared live map for one family circle.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
