import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GeoAgent — Spatial Dining + Supermemory",
  description: "Mini geo-spatial restaurant agent with shared user preferences",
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
