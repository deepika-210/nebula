"use client";

import { useState } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import {
  BarChart3,
  Check,
  Folder,
  Loader2,
  Lock,
  Zap,
} from "lucide-react";
import { NebulaLogo } from "@/components/NebulaLogo";
import { GoogleIcon } from "@/components/GoogleIcon";

const BENEFITS = [
  {
    icon: Folder,
    iconColor: "text-amber-500 dark:text-amber-400",
    text: "Upload any receipt images, audio files, or documents",
  },
  {
    icon: Zap,
    iconColor: "text-amber-500 dark:text-amber-400",
    text: "Real-time dual-track AI extraction & verification",
  },
  {
    icon: BarChart3,
    iconColor: "text-emerald-600 dark:text-emerald-400",
    text: "Save, compare, and review your historical summaries",
  },
];

export default function LoginPage() {
  const [isRedirecting, setIsRedirecting] = useState(false);

  const handleGoogleSignIn = async () => {
    setIsRedirecting(true);
    try {
      await signIn("google", { callbackUrl: "/uploading" });
    } catch {
      setIsRedirecting(false);
    }
  };

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-12 sm:px-6 sm:py-16">
      <div className="nebula-auth-card w-full max-w-[460px] rounded-2xl border border-slate-200/90 px-7 py-9 sm:px-10 sm:py-10 dark:border-slate-700/80">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <div className="flex items-center gap-2.5">
            <NebulaLogo size={38} />
            <span className="text-[23px] font-bold tracking-tight text-slate-900 dark:text-white">
              Scan<span className="text-blue-600 dark:text-blue-400">And</span>Speak
            </span>
          </div>
          <p className="mt-1.5 text-[10.5px] font-semibold tracking-[0.12em] text-slate-500 uppercase dark:text-slate-400">
            Powered by Dual-Track AI &bull; NEBULA Problem Statement
          </p>
        </div>

        {/* Heading & Copy */}
        <div className="mt-7 text-center">
          <h1 className="text-[26px] font-bold tracking-tight text-slate-900 dark:text-white">
            Sign In with Google
          </h1>
          <p className="mx-auto mt-2.5 max-w-[340px] text-[13.5px] leading-relaxed text-slate-600 dark:text-slate-300">
            Log in with your Gmail ID to access the uploading workspace,
            dual-track AI extraction, and saved history.
          </p>
        </div>

        {/* Google OAuth Button */}
        <div className="mt-7">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isRedirecting}
            className="group flex w-full items-center justify-center gap-3 rounded-xl border border-slate-300/90 bg-white px-5 py-3.5 shadow-xs transition-all hover:border-blue-400 hover:bg-slate-50/80 hover:shadow-md active:scale-[0.99] disabled:cursor-wait disabled:opacity-80 dark:border-slate-600 dark:bg-slate-800 dark:hover:border-blue-400/70 dark:hover:bg-slate-700/80"
          >
            {isRedirecting ? (
              <Loader2 className="h-5 w-5 animate-spin text-blue-600 dark:text-blue-400" />
            ) : (
              <GoogleIcon className="h-5 w-5 shrink-0" />
            )}
            <div className="flex flex-col items-start text-left leading-tight">
              <span className="text-[14.5px] font-semibold text-slate-900 dark:text-white">
                {isRedirecting
                  ? "Opening Google Sign-In..."
                  : "Continue with Google"}
              </span>
              <span className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
                Sign in with Gmail ID
              </span>
            </div>
          </button>
        </div>

        {/* Benefits Checklist */}
        <ul className="mt-7 space-y-3">
          {BENEFITS.map((item) => {
            const Icon = item.icon;
            return (
              <li
                key={item.text}
                className="flex items-start gap-2.5 text-[13px] text-slate-700 dark:text-slate-300"
              >
                <Check
                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                  strokeWidth={2.5}
                />
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${item.iconColor}`} />
                <span>{item.text}</span>
              </li>
            );
          })}
        </ul>

        {/* Security Note */}
        <div className="mt-7 border-t border-slate-200/80 pt-5 text-center dark:border-slate-800">
          <p className="inline-flex items-center justify-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Lock className="h-3 w-3 shrink-0 text-amber-500/90" />
            <span>
              Secure Authentication via Google OAuth 2.0 &bull; Local
              Privacy-First Data Processing
            </span>
          </p>

          <div className="mt-4">
            <Link
              href="/"
              className="text-xs font-medium text-slate-600 transition-colors hover:text-blue-600 hover:underline dark:text-slate-400 dark:hover:text-blue-400"
            >
              Cancel and return to home page
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
