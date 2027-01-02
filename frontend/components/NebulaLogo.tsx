import Image from "next/image";

interface BrandLogoProps {
  className?: string;
  variant?: "navbar" | "hero";
}

export function NebulaLogo({
  className = "",
  variant = "navbar",
}: BrandLogoProps) {
  if (variant === "hero") {
    return (
      <div
        className={`inline-flex items-center justify-center rounded-3xl border border-slate-200/90 bg-white px-6 py-4 shadow-[0_14px_38px_-10px_rgba(37,99,235,0.2)] dark:border-slate-700/80 dark:shadow-[0_14px_38px_-10px_rgba(59,130,246,0.3)] ${className}`}
      >
        <Image
          src="/nexora-logo.png"
          alt="NEXORA — Turn Any Input into Intelligence"
          width={1408}
          height={782}
          priority
          className="h-auto w-56 object-contain sm:w-72"
        />
      </div>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl bg-white px-2 py-1 shadow-xs ring-1 ring-slate-200/90 dark:ring-white/20 ${className}`}
    >
      <Image
        src="/nexora-logo.png"
        alt="NEXORA"
        width={1408}
        height={782}
        priority
        className="h-9 w-auto object-contain sm:h-10"
      />
    </span>
  );
}

export const NexoraLogo = NebulaLogo;
export const ScanAndSpeakLogo = NebulaLogo;

export function TeamNebulaPill({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-blue-600 uppercase dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400 ${className}`}
    >
      Team
    </span>
  );
}
