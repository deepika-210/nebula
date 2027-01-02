import type { Metadata } from "next";
import { TemplatesWorkspace } from "@/components/TemplatesWorkspace";

export const metadata: Metadata = {
  title: "Dynamic Templates | NEXORA",
  description:
    "Inspect standalone Week 3 Task 4 dynamic templates, draft deduplication, and local Ollama LLM status.",
};

export default function TemplatesPage() {
  return <TemplatesWorkspace />;
}
