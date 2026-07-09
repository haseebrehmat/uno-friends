import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "UNO Friends Rooms",
  description: "Create a private UNO room, invite friends by room ID, and rematch with host controls.",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
  openGraph: {
    title: "UNO Friends Rooms",
    description: "Create a private UNO room, invite friends by room ID, and play UNO together.",
    images: ["/og.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "UNO Friends Rooms",
    description: "Create a private UNO room, invite friends by room ID, and play UNO together.",
    images: ["/og.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable}`}>
        {children}
      </body>
    </html>
  );
}
