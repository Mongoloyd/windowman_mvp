/**
 * Edge Function API Contracts (V2)
 * Type definitions for Supabase Edge Functions.
 * Replace stub implementations with real invokes when functions are deployed.
 */

/**
 * POST /leads (or invoke 'create-lead')
 * Inserts a lead with session_id. Called by createLead() in identityLadder.ts.
 */
export type CreateLeadRequest = {
  session_id: string;
  first_name: string;
  email: string;
  phone_e164: string;
  phone_display: string;
  county?: string | null;
  project_type?: string | null;
  window_count?: string | null;
  quote_range?: string | null;
  source?: string;
};

export type CreateLeadResponse = { lead_id: string } | { error: string };

/**
 * POST /quotes (or invoke 'upload-quote')
 * Accepts file upload metadata + signed URL; inserts quote_files and triggers analysis.
 */
export type UploadQuoteRequest = {
  lead_id: string;
  storage_path: string;
  original_filename: string;
  mime_type?: string | null;
};

export type UploadQuoteResponse = { quote_file_id: string; analysis_pending: boolean } | { error: string };

/**
 * GET /leads/:id/analysis (or invoke 'get-lead-analysis')
 * Returns the latest quote_analyses row for a lead.
 */
export type GetLeadAnalysisResponse = {
  id: string;
  grade: string;
  dollar_delta: number;
  county: string | null;
  fair_price_low: number | null;
  fair_price_high: number | null;
  flags: unknown[];
} | null;

/**
 * POST /auth/link-anonymous (or invoke 'link-anonymous')
 * Called post-signup to link session_id rows to auth.uid().
 */
export type LinkAnonymousRequest = {
  session_id: string;
};

export type LinkAnonymousResponse = { linked_count: number } | { error: string };
