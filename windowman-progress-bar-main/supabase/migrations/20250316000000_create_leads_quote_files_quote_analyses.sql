-- V2 Schema: Identity Ladder tables with RLS-ready structure
-- Project: wkrcyxcnzhwjtdpmfpaf

-- Enum for quote_file status
CREATE TYPE quote_file_status AS ENUM ('pending', 'processed', 'failed');

-- ============================================================================
-- leads: Level 0 (anonymous) + Level 2 (authenticated) handshake anchor
-- ============================================================================
CREATE TABLE public.leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  session_id TEXT NOT NULL,
  auth_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  first_name TEXT,
  email TEXT NOT NULL,
  phone_e164 TEXT NOT NULL,
  phone_display TEXT,
  county TEXT,
  project_type TEXT,
  window_count TEXT,
  quote_range TEXT,
  source TEXT,
  CONSTRAINT leads_session_id_not_empty CHECK (char_length(trim(session_id)) > 0)
);

CREATE INDEX idx_leads_session_id ON public.leads(session_id);
CREATE INDEX idx_leads_auth_user_id ON public.leads(auth_user_id);
CREATE INDEX idx_leads_created_at ON public.leads(created_at DESC);

-- ============================================================================
-- quote_files: uploaded quotes (Level 1 input)
-- ============================================================================
CREATE TABLE public.quote_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  original_filename TEXT,
  mime_type TEXT DEFAULT 'application/pdf',
  status quote_file_status NOT NULL DEFAULT 'pending'
);

CREATE INDEX idx_quote_files_lead_id ON public.quote_files(lead_id);
CREATE INDEX idx_quote_files_status ON public.quote_files(status);

-- ============================================================================
-- quote_analyses: Grade Reveal output (Level 1)
-- ============================================================================
CREATE TABLE public.quote_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  quote_file_id UUID REFERENCES public.quote_files(id) ON DELETE SET NULL,
  grade TEXT NOT NULL,
  dollar_delta INTEGER NOT NULL DEFAULT 0,
  county TEXT,
  fair_price_low INTEGER,
  fair_price_high INTEGER,
  flags JSONB DEFAULT '[]'::jsonb
);

CREATE INDEX idx_quote_analyses_lead_id ON public.quote_analyses(lead_id);
CREATE INDEX idx_quote_analyses_quote_file_id ON public.quote_analyses(quote_file_id);
CREATE INDEX idx_quote_analyses_created_at ON public.quote_analyses(created_at DESC);

-- ============================================================================
-- Row Level Security (RLS)
-- ============================================================================

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_analyses ENABLE ROW LEVEL SECURITY;

-- Helper: get current session_id from JWT (set by edge functions / anon)
-- For now we use a simple pattern; edge functions will set app_metadata.session_id

-- leads: authenticated users see their own; anon can insert (session_id in row)
CREATE POLICY "leads_select_own_auth"
  ON public.leads FOR SELECT
  USING (auth.uid() = auth_user_id);

CREATE POLICY "leads_insert_anon"
  ON public.leads FOR INSERT
  WITH CHECK (true);

CREATE POLICY "leads_update_auth_link"
  ON public.leads FOR UPDATE
  USING (auth.role() = 'service_role')
  WITH CHECK (true);

-- quote_files: anon can insert (Edge Function can enforce session_id; service_role inserts analyses)
CREATE POLICY "quote_files_select_all"
  ON public.quote_files FOR SELECT
  USING (true);

CREATE POLICY "quote_files_insert_anon"
  ON public.quote_files FOR INSERT
  WITH CHECK (true);

-- quote_analyses: SELECT for all (client shows grade); INSERT via service_role in Edge Function
CREATE POLICY "quote_analyses_select_all"
  ON public.quote_analyses FOR SELECT
  USING (true);

CREATE POLICY "quote_analyses_insert_service"
  ON public.quote_analyses FOR INSERT
  WITH CHECK (auth.role() = 'service_role' OR auth.role() = 'authenticated');

-- Grant usage
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.leads TO anon, authenticated;
GRANT SELECT, INSERT ON public.quote_files TO anon, authenticated;
GRANT SELECT, INSERT ON public.quote_analyses TO anon, authenticated, service_role;
