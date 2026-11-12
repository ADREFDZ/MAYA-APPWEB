/** Filas del asistente de IA tal como llegan de la base de datos. */
export type FieldDef = { key: string; label: string; required: boolean; hint?: string };

export type AiSettingsRow = {
  enabled: boolean;
  model: string;
  assistant_name: string;
  persona: string;
  goal: string;
  required_fields: FieldDef[];
  handoff_rules: string;
  forbidden: string;
  closing_instruction: string;
  max_turns: number;
  updated_at: string;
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
