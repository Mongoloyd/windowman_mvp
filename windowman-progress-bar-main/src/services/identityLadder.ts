/**
 * Identity Ladder Service (V2)
 * Central service for lead capture, quote uploads, and analysis fetching.
 * Handles session_id management and abstracts backend (Supabase direct / Edge Functions).
 */

import { supabase } from "@/integrations/supabase/client";
import type { TablesInsert } from "@/integrations/supabase/types";

const SESSION_STORAGE_KEY = "wm_session_id";
const LEAD_ID_STORAGE_KEY = "wm_lead_id";

/** Generate a UUID v4 for session/lead IDs */
function uuid(): string {
  return crypto.randomUUID?.() ?? "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Get or create the anonymous session ID.
 * Stored in localStorage so it survives page reloads for the Anonymous → Authenticated handshake.
 */
export function getOrCreateSessionId(): string {
  if (typeof window === "undefined") return uuid();
  let sid = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!sid) {
    sid = uuid();
    localStorage.setItem(SESSION_STORAGE_KEY, sid);
  }
  return sid;
}

/** Lead payload from Truth Gate (Flow A) */
export type TruthGateLeadPayload = {
  windowCount: string;
  projectType: string;
  county: string;
  quoteRange: string;
  firstName: string;
  email: string;
  phone: string; // E.164
  phoneDisplay: string;
};

/** Lead payload from Market Baseline (Flow B) */
export type MarketBaselineLeadPayload = {
  firstName: string;
  email: string;
  phone: string; // E.164
  phoneDisplay: string;
  county: string;
  windowCount: string;
  windowType: string;
};

export type CreateLeadPayload = (TruthGateLeadPayload & { source?: string }) | (MarketBaselineLeadPayload & { source?: string });

export type CreateLeadResult = { leadId: string } | { error: string };

/**
 * Create a lead (Level 0). Inserts into `leads` with session_id.
 * Returns lead_id for subsequent quote uploads and analysis fetches.
 */
export async function createLead(payload: CreateLeadPayload): Promise<CreateLeadResult> {
  const sessionId = getOrCreateSessionId();
  const source = payload.source ?? "truth-gate";

  const projectType = "projectType" in payload ? (payload as TruthGateLeadPayload).projectType : ("windowType" in payload ? (payload as MarketBaselineLeadPayload).windowType : null);
  const quoteRange = "quoteRange" in payload ? (payload as TruthGateLeadPayload).quoteRange : null;

  const insert: TablesInsert<"leads"> = {
    session_id: sessionId,
    first_name: payload.firstName,
    email: payload.email,
    phone_e164: payload.phone,
    phone_display: payload.phoneDisplay,
    county: payload.county ?? null,
    project_type: projectType,
    window_count: payload.windowCount ?? null,
    quote_range: quoteRange,
    source,
  };

  try {
    const { data, error } = await supabase.from("leads").insert(insert).select("id").single();
    if (error) {
      console.warn("[identityLadder] createLead error:", error);
      const fallbackId = uuid();
      if (typeof window !== "undefined") localStorage.setItem(LEAD_ID_STORAGE_KEY, fallbackId);
      return { leadId: fallbackId };
    }
    if (data?.id) {
      if (typeof window !== "undefined") {
        localStorage.setItem(LEAD_ID_STORAGE_KEY, data.id);
      }
      return { leadId: data.id };
    }
    const fallbackId = uuid();
    if (typeof window !== "undefined") localStorage.setItem(LEAD_ID_STORAGE_KEY, fallbackId);
    return { leadId: fallbackId };
  } catch (err) {
    console.warn("[identityLadder] createLead exception:", err);
    const fallbackId = uuid();
    if (typeof window !== "undefined") localStorage.setItem(LEAD_ID_STORAGE_KEY, fallbackId);
    return { leadId: fallbackId };
  }
}

/** Get the current lead ID from storage (set after createLead) */
export function getStoredLeadId(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(LEAD_ID_STORAGE_KEY);
}

/** Set lead ID (e.g. after createLead or when hydrating from URL/session) */
export function setStoredLeadId(leadId: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem(LEAD_ID_STORAGE_KEY, leadId);
  }
}

export type AttachQuoteFileResult = { quoteFileId: string } | { error: string };

/**
 * Attach a quote file to a lead (Level 1 input).
 * Uploads to Supabase Storage and inserts a quote_files row.
 * The Edge Function `analyze_quote` will process the file and populate quote_analyses.
 */
export async function attachQuoteFile(leadId: string, file: File): Promise<AttachQuoteFileResult> {
  const sessionId = getOrCreateSessionId();
  const ext = file.name.split(".").pop() ?? "pdf";
  const storagePath = `quotes/${leadId}/${sessionId}-${Date.now()}.${ext}`;

  try {
    const { error: uploadError } = await supabase.storage.from("quote-files").upload(storagePath, file, {
      contentType: file.type || "application/pdf",
      upsert: false,
    });
    if (uploadError) {
      console.warn("[identityLadder] attachQuoteFile upload error:", uploadError);
      return { error: uploadError.message };
    }

    const insert: TablesInsert<"quote_files"> = {
      lead_id: leadId,
      storage_path: storagePath,
      original_filename: file.name,
      mime_type: file.type || null,
      status: "pending",
    };

    const { data, error } = await supabase.from("quote_files").insert(insert).select("id").single();
    if (error) {
      console.warn("[identityLadder] attachQuoteFile insert error:", error);
      return { error: error.message };
    }
    return { quoteFileId: data.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.warn("[identityLadder] attachQuoteFile exception:", err);
    return { error: msg };
  }
}

/** Analysis shape matching Index.tsx mockAuditResult / GradeReveal props */
export type QuoteAnalysis = {
  id: string;
  grade: string;
  dollar_delta: number;
  county: string | null;
  fair_price_low: number | null;
  fair_price_high: number | null;
  flags: Array<{
    id: number;
    severity: "red" | "amber" | "green";
    label: string;
    detail: string;
    tip: string | null;
  }>;
  first_name?: string; // from lead if joined
};

/**
 * Fetch the latest quote analysis for a lead (Level 1 output).
 * Used to hydrate GradeReveal / EvidenceLocker instead of mockAuditResult.
 */
export async function fetchLatestAnalysis(leadId: string): Promise<QuoteAnalysis | null> {
  try {
    const { data, error } = await supabase
      .from("quote_analyses")
      .select("*")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();

    if (error || !data) return null;
    return data as unknown as QuoteAnalysis;
  } catch {
    return null;
  }
}

/**
 * Link anonymous session data to the newly authenticated user (Level 2 handshake).
 * Call after signup: updates all leads with matching session_id to set auth_user_id = auth.uid().
 * Implemented as Edge Function in production; here we use a direct RPC or the function invoke.
 */
export async function linkAnonymousToAuth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("link-anonymous", {
      body: { session_id: getOrCreateSessionId() },
    });
    if (error) return { ok: false, error: error.message };
    if (data?.error) return { ok: false, error: data.error };
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { ok: false, error: msg };
  }
}

/** Emit a generic tracking event (for components that don't persist to DB) */
export function track(event: string, data?: Record<string, unknown>): void {
  console.log({ event, ...data, timestamp: new Date().toISOString() });
}
