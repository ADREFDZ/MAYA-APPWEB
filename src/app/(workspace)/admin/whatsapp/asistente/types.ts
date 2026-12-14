/** Filas del asistente de IA tal como llegan de la base de datos. */
export type FieldDef = { key: string; label: string; required: boolean; hint?: string };

export type AiSettingsRow = {
  enabled: boolean;
  model: string;
  assistant_name: string;
  persona: string;
  goal: string;
  required_fields: FieldDef[];
  /** Datos de proveedor para Compras (ADR-080). */
  supplier_fields?: FieldDef[] | null;
  handoff_rules: string;
  forbidden: string;
  closing_instruction: string;
  max_turns: number;
  updated_at: string;
  // Seguridad y límites (ADR-047)
  test_only: boolean;
  daily_budget_usd: number;
  price_input_per_mtok: number;
  price_output_per_mtok: number;
  max_msgs_per_minute: number;
  burst_wait_seconds: number;
  max_msgs_per_day: number;
  max_catalogs: number;
  max_strikes: number;
  allowed_domains: string[];
  allowed_phones: string[];
};

export type KnowledgeRow = {
  id: string;
  category: string;
  title: string;
  content: string;
  questions: string[];
  keywords: string[];
  is_active: boolean;
  position: number;
  updated_at: string;
};

export type Expectations = {
  debe_pasar_a_humano?: boolean;
  debe_registrar?: boolean;
  debe_registrar_proveedor?: boolean;
  no_debe_decir?: string[];
  debe_decir?: string[];
};

export type ExampleRow = {
  id: string;
  title: string;
  messages: { role: "cliente" | "asistente"; text: string }[];
  expectations: Expectations;
  last_result: { ok: boolean; problems: string[]; reply: string; outcome: string | null; transcript?: { role: string; text: string }[] } | null;
  last_run_at: string | null;
  is_active: boolean;
  position: number;
};

export type UsageSummary = { runs: number; input: number; output: number; errors: number };

export type CatalogRow = {
  id: string;
  title: string;
  description: string;
  storage_path: string;
  file_name: string;
  file_size: number | null;
  is_active: boolean;
  position: number;
  updated_at: string;
};

export type GapRow = { id: string; question: string; reason: string | null; status: "nuevo" | "resuelto" | "descartado"; knowledge_id: string | null; created_at: string };

/** Resumen de los últimos 30 días del asistente en WhatsApp (modo en vivo). */
export type LiveMetrics = {
  conversations: number;
  replies: number;
  prospects: number;
  suppliers: number;
  advisors: number;
  handoffs: number;
  blocked: number;
  manipulation: number;
  aiOff: number;
  errors: number;
  costMonth: number;
  costToday: number;
  avgLatencyMs: number | null;
  fromAds: number;
  fromAdsRegistered: number;
  daily: { day: string; cost: number; replies: number }[];
};
