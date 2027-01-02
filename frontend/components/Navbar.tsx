"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import {
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { NebulaLogo } from "./NebulaLogo";
import { GoogleIcon } from "./GoogleIcon";
import { useTheme } from "./ThemeProvider";

const NAV_LINKS = [
  { href: "/", label: "Overview" },
  { href: "/uploading", label: "Uploading" },
  { href: "/features", label: "Feature & Summary" },
  { href: "/about", label: "About Us" },
];

function getInitials(name?: string | null, email?: string | null) {
  const source = (name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function Navbar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const { theme, setTheme } = useTheme();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [llmEngine, setLlmEngine] = useState<"ollama" | "gemini" | "offline">(
    "offline"
  );
  const settingsRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/templates", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          body: {
            ollama?: {
              running?: boolean;
              active_engine?: "ollama" | "gemini" | "offline";
            };
          } | null
        ) => {
          if (!active || !body?.ollama) return;
          if (body.ollama.active_engine) {
            setLlmEngine(body.ollama.active_engine);
          } else if (body.ollama.running) {
            setLlmEngine("ollama");
          }
        }
      )
      .catch(() => {
        // Default quietly to Offline on production/Vercel with no console errors
      });
    return () => {
      active = false;
    };
  }, []);

  const user = session?.user;
  const isAuthenticated = status === "authenticated" && Boolean(user);
  const avatarSrc =
    user?.image && user.image !== failedAvatarUrl ? user.image : null;
  const displayName = user?.name || "Google User";
  const displayEmail = user?.email || "";
  const identityLabel = displayEmail
    ? `${displayName} · ${displayEmail}`
    : displayName;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    }
    if (settingsOpen || profileOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [settingsOpen, profileOpen]);

  return (
    <header className="nebula-navbar sticky top-0 z-50 w-full">
      <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Left: Brand Logo */}
        <div className="flex shrink-0 items-center">
          <Link
            href="/"
            className="flex items-center gap-2 transition-opacity hover:opacity-90"
            onClick={() => setMobileOpen(false)}
            aria-label="NEXORA Home"
          >
            <NebulaLogo variant="navbar" />
          </Link>
        </div>

        {/* Center: Primary Navigation Links */}
        <nav
          aria-label="Primary navigation"
          className="focus-group-subtle hidden h-full items-center gap-7 md:flex lg:gap-9"
        >
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === "/"
                ? pathname === "/"
                : link.href === "/features"
                  ? pathname.startsWith("/features") ||
                    pathname.startsWith("/feature-summary")
                  : pathname.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className={`relative flex h-full items-center px-1 text-sm font-medium transition-colors ${
                  isActive
                    ? "font-semibold text-blue-600 dark:text-blue-400"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                {link.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-t-full bg-blue-600 dark:bg-blue-400"
                  />
                )}
              </Link>
            );
          })}
        </nav>

        {/* Right: Ollama Status Pill, Settings Light/Dark Toggle & Auth Controls */}
        <div className="focus-group-subtle flex shrink-0 items-center gap-2 sm:gap-2.5">
          {/* Compact Draft LLM Status Pill (Ollama / Gemini Fallback / Offline) */}
          <Link
            href="/templates"
            title={
              llmEngine === "ollama"
                ? "Local Ollama LLM is running — click to view templates"
                : llmEngine === "gemini"
                  ? "Ollama offline; Gemini API fallback is ready for drafting new templates"
                  : "Ollama offline (ACTIVE templates continue working) — click to view templates"
            }
            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors sm:inline-flex ${
              llmEngine === "ollama"
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                : llmEngine === "gemini"
                  ? "border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
                  : "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                llmEngine === "ollama"
                  ? "bg-emerald-500"
                  : llmEngine === "gemini"
                    ? "bg-blue-500"
                    : "bg-amber-500"
              }`}
            />
            {llmEngine === "ollama"
              ? "Ollama: Ready"
              : llmEngine === "gemini"
                ? "Gemini Fallback: Ready"
                : "Ollama: Offline"}
          </Link>

          {/* Settings Light / Dark Toggle Popover */}
          <div className="relative" ref={settingsRef}>
            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                setSettingsOpen((prev) => !prev);
              }}
              aria-expanded={settingsOpen}
              aria-haspopup="menu"
              aria-label="Settings and theme toggle"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Settings className="h-4 w-4" />
            </button>

            {settingsOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-60 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
              >
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase dark:text-slate-400">
                    Appearance
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 capitalize dark:bg-slate-800 dark:text-slate-300">
                    {theme} mode
                  </span>
                </div>

                <div className="focus-group-subtle grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={theme === "light"}
                    onClick={() => setTheme("light")}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                      theme === "light"
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5 text-amber-500" />
                    Light
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={theme === "dark"}
                    onClick={() => setTheme("dark")}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                      theme === "dark"
                        ? "bg-slate-900 text-white shadow-xs"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5 text-blue-400" />
                    Dark
                  </button>
                </div>

                <p className="mt-2.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  Architectural 24px grid adapts automatically across light and
                  dark surfaces.
                </p>
              </div>
            )}
          </div>

          {/* Authenticated User Avatar (with green online dot) + Sign Out OR Sign in with Google */}
          {status === "loading" ? (
            <div
              aria-hidden="true"
              className="h-9 w-28 animate-pulse rounded-lg border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
            />
          ) : isAuthenticated && user ? (
            <div className="flex items-center gap-2">
              <div className="group relative" ref={profileRef}>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    setProfileOpen((prev) => !prev);
                  }}
                  aria-expanded={profileOpen}
                  aria-label={`Signed in as ${identityLabel}`}
                  title={identityLabel}
                  className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-xs font-bold text-blue-700 shadow-xs transition-all hover:border-blue-400 hover:ring-2 hover:ring-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-400/50 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:ring-blue-500/20"
                >
                  {avatarSrc ? (
                    <Image
                      src={avatarSrc}
                      alt={displayName}
                      width={34}
                      height={34}
                      onError={() => setFailedAvatarUrl(user.image ?? null)}
                      className="h-full w-full rounded-full object-cover"
                    />
                  ) : (
                    <span>{getInitials(user.name, user.email)}</span>
                  )}
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 shadow-xs dark:border-slate-950"
                  />
                </button>

                <div
                  role="tooltip"
                  className={`absolute right-0 mt-2 w-max max-w-[260px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-left shadow-xl transition-all duration-150 dark:border-slate-700 dark:bg-slate-900 ${
                    profileOpen
                      ? "pointer-events-auto translate-y-0 opacity-100"
                      : "pointer-events-none -translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span className="text-[10px] font-semibold tracking-wider text-emerald-600 uppercase dark:text-emerald-400">
                      Signed in
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {displayName}
                    {displayEmail && (
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {" "}
                        &middot; {displayEmail}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/" })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-xs transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-200 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                title="Sign out"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium shadow-xs transition-all sm:px-3.5 sm:py-2 sm:text-[13px] ${
                pathname === "/login"
                  ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-500/50 dark:bg-blue-500/15 dark:text-blue-300"
                  : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:border-slate-600 dark:hover:bg-slate-800"
              }`}
            >
              <GoogleIcon className="h-4 w-4 shrink-0" />
              <span className="hidden lg:inline">Sign in with Google</span>
              <span className="lg:hidden">Sign in</span>
            </Link>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 md:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            {mobileOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-md md:hidden dark:border-slate-800 dark:bg-slate-900/95">
          {isAuthenticated && user && (
            <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/80">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-[11px] font-bold text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300">
                  {avatarSrc ? (
                    <Image
                      src={avatarSrc}
                      alt={displayName}
                      width={32}
                      height={32}
                      onError={() => setFailedAvatarUrl(user.image ?? null)}
                      className="h-full w-full rounded-full object-cover"
                    />
                  ) : (
                    <span>{getInitials(user.name, user.email)}</span>
                  )}
                  <span
                    aria-hidden="true"
                    className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-slate-50 bg-emerald-500 dark:border-slate-800"
                  />
                </div>
                <div className="min-w-0 leading-tight">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {displayName}
                  </p>
                  {displayEmail && (
                    <p className="truncate text-[10.5px] text-slate-500 dark:text-slate-400">
                      {displayEmail}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/" })}
                className="shrink-0 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-600 dark:border-red-500/30 dark:bg-slate-900 dark:text-red-400"
              >
                Sign out
              </button>
            </div>
          )}

          <nav className="focus-group-subtle flex flex-col gap-1">
            {NAV_LINKS.map((link) => {
              const isActive =
                link.href === "/"
                  ? pathname === "/"
                  : link.href === "/features"
                    ? pathname.startsWith("/features") ||
                      pathname.startsWith("/feature-summary")
                    : pathname.startsWith(link.href);

              return (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400"
                      : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </header>
  );
}
