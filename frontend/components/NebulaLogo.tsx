import Image from "next/image";

interface BrandLogoProps {
  className?: string;
  size?: number;
}

export function NebulaLogo({ className = "", size = 32 }: BrandLogoProps) {
  return (
    <Image
      src="/logo.png"
      alt="ScanAndSpeak logo"
      width={size}
      height={size}
      priority
      className={`rounded-lg object-contain ${className}`}
    />
  );
}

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
