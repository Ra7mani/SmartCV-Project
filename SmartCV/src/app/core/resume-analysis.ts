/** Colonnes réelles de la table resume_analyses (ne pas y sélectionner autre chose). */
export const RESUME_ANALYSIS_COLUMNS =
  'id, resume_id, parser_version, sections, parsed, skills_technical, skills_soft, quality_score, quality_details, recommendations, created_at';

/** Contenu du JSON de la colonne "parsed" (ce ne sont PAS des colonnes). */
export interface ParsedResume {
  contact?: Record<string, unknown> | string;
  years_experience?: number;
  education_level?: number;
  sections_found?: string[];
  word_count?: number;
  metrics_found?: number;
  skills_listed?: string[];
}

export interface ResumeAnalysisRow {
  id?: string;
  resume_id: string;
  parser_version?: string | null;
  sections?: unknown;
  parsed?: ParsedResume | null;
  skills_technical?: unknown;
  skills_soft?: unknown;
  quality_score?: number | null;
  quality_details?: unknown;
  recommendations?: unknown;
  created_at: string;
}
