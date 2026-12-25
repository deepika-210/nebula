"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "./ThemeProvider";
import { UploadedFilesProvider } from "./UploadedFilesProvider";
import { Navbar } from "./Navbar";
import { Footer } from "./Footer";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <UploadedFilesProvider>
        <div className="nebula-grid-bg flex min-h-screen flex-col">
          <Navbar />
          <main className="flex flex-1 flex-col">{children}</main>
          <Footer />
        </div>
      </UploadedFilesProvider>
    </ThemeProvider>
  );
}
