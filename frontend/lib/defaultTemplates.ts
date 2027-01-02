import type { DbRecord } from "./recordTypes";

export interface DynamicTemplateRule {
  source_label: string;
  type: "string" | "number" | "date";
}

export interface DynamicTemplate {
  template_id: string;
  status: "DRAFT" | "ACTIVE";
  headings: string[];
  labels: string[];
  field_rules: Record<string, DynamicTemplateRule>;
  layout_signature: string;
  created_from: string;
  created_by?: "ollama" | "gemini" | "seed" | string;
  reused_count: number;
  created_at: string;
  approved_at?: string;
}

export interface TemplatesApiResponse {
  templates: DynamicTemplate[];
  source: string;
  summary: {
    total: number;
    active: number;
    draft: number;
    totalReuses: number;
  };
  ollama: {
    running: boolean;
    active_engine?: "ollama" | "gemini" | "offline";
    gemini_configured?: boolean;
    gemini_model?: string;
    url: string;
    models: string[];
    message: string;
  };
}

/**
 * Bundled snapshot mirroring `templates/store.json` so Vercel serverless builds
 * still show real template metadata, field mappings, and approve.py commands
 * when the repo-root JSON file isn't co-located with the runtime function.
 */
export const DEFAULT_TEMPLATES_FALLBACK: DynamicTemplate[] = [
  {
    template_id: "tpl_university_fee_receipt_v1",
    status: "ACTIVE",
    headings: [
      "EVERGREEN INSTITUTE OF TECHNOLOGY",
      "Official Student Fee Receipt",
    ],
    labels: [
      "Receipt No",
      "Roll Number",
      "Student Name",
      "Issue Date",
      "Due Date",
      "Total Paid",
    ],
    field_rules: {
      receipt_no: { source_label: "Receipt No", type: "string" },
      roll_number: { source_label: "Roll Number", type: "string" },
      student_name: { source_label: "Student Name", type: "string" },
      issue_date: { source_label: "Issue Date", type: "date" },
      due_date: { source_label: "Due Date", type: "date" },
      total: { source_label: "Total Paid", type: "number" },
    },
    layout_signature: "seed_fee_receipt_v1",
    created_from: "01_clean_fee_receipt.pdf",
    created_by: "seed",
    reused_count: 4,
    created_at: "2027-01-02T07:15:00+00:00",
  },
  {
    template_id: "tpl_cloud_invoice_draft_v1",
    status: "DRAFT",
    headings: ["SKYLINE CLOUD SYSTEMS", "Tax Invoice"],
    labels: [
      "Invoice No",
      "Client",
      "Issue Date",
      "Due Date",
      "Subtotal",
      "Total Due",
    ],
    field_rules: {
      invoice_no: { source_label: "Invoice No", type: "string" },
      client: { source_label: "Client", type: "string" },
      issue_date: { source_label: "Issue Date", type: "date" },
      due_date: { source_label: "Due Date", type: "date" },
      subtotal: { source_label: "Subtotal", type: "number" },
      total: { source_label: "Total Due", type: "number" },
    },
    layout_signature: "seed_cloud_inv_v1",
    created_from: "02_clean_cloud_invoice.pdf",
    created_by: "seed",
    reused_count: 2,
    created_at: "2027-01-02T07:16:00+00:00",
  },
];

export interface RecordTemplateMeta {
  templateId: string | null;
  status: "ACTIVE" | "DRAFT" | null;
  reused: boolean;
}

export function getRecordTemplateMeta(record: DbRecord): RecordTemplateMeta {
  const meta = record.extractedJson ?? {};
  const rawId =
    typeof meta.template_id === "string"
      ? meta.template_id
      : typeof meta.templateId === "string"
        ? meta.templateId
        : null;
  const rawStatus =
    typeof meta.template_status === "string"
      ? meta.template_status
      : typeof meta.templateStatus === "string"
        ? meta.templateStatus
        : null;
  const upper = rawStatus ? rawStatus.toUpperCase() : null;
  const status: "ACTIVE" | "DRAFT" | null =
    upper === "ACTIVE" || upper === "DRAFT" ? upper : null;
  const reused = meta.template_reused === true || meta.templateReused === true;
  return {
    templateId: rawId,
    status,
    reused,
  };
}
