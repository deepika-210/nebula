"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { ArrowRight, Loader2 } from "lucide-react";

export function StartUploadingButton({
  className = "",
  label = "Start Uploading",
}: {
  className?: string;
  label?: string;
}) {
  const router = useRouter();
  const { status } = useSession();
  const [redirecting, setRedirecting] = useState(false);

  const handleClick = async () => {
    if (status === "authenticated") {
      router.push("/uploading");
      return;
    }

    setRedirecting(true);
    try {
      await signIn("google", { callbackUrl: "/uploading" });
    } catch {
      router.push("/uploading");
    } finally {
      setRedirecting(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={redirecting}
      className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)] transition-colors hover:bg-blue-700 disabled:cursor-wait disabled:opacity-80 ${className}`}
    >
      {redirecting ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening Google Sign-In...
        </>
      ) : (
        <>
          {label}
          <ArrowRight className="h-4 w-4" />
        </>
      )}
    </button>
  );
}
