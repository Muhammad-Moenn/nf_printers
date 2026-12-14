
import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
import "./locale-globals.css";
import "react-toastify/dist/ReactToastify.css";
import { ToastContainer } from "react-toastify";
import { ThemeProvider } from "@/components/theme-provider";

import { Poppins } from "next/font/google"
import { AuthProvider } from "@/components/auth-provider";
import { QueryAuthSync } from "@/components/query-auth-sync";
import { SupabaseAuthSync } from "@/components/supabase-auth-sync";
import { QueryProvider } from "@/lib/query/query-provider";
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-poppins",
})


export const metadata: Metadata = {
  title: "NF Printers - Professional Printing Services",
  description: "Professional printing services for business cards, flyers, brochures, and more. Order online and track your printing projects.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning={true}>
      <body className={poppins.variable}>
        <ClerkProvider>
          <SupabaseAuthSync />
          <AuthProvider>
            <ThemeProvider
              attribute="class"
              defaultTheme="light"
              enableSystem
              disableTransitionOnChange
            >
              <QueryProvider>
                {children}
                <QueryAuthSync />
                <ToastContainer
                  position="top-right"
                  autoClose={3000}
                  hideProgressBar={false}
                  newestOnTop
                  closeOnClick
                  pauseOnHover
                  theme="light"
                />
              </QueryProvider>
            </ThemeProvider>
          </AuthProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
