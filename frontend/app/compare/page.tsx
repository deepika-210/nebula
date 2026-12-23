import { Suspense } from "react";
import { CompareWorkspace } from "@/components/CompareWorkspace";

export default function ComparePage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="h-10 w-72 animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800" />
          <div className="mt-6 h-80 w-full animate-pulse rounded-2xl bg-slate-200/60 dark:bg-slate-800/70" />
        </div>
      }
    >
      <CompareWorkspace />
    </Suspense>
  );
}
