-- Storage bucket for uploaded quote files (PDF, images)
-- Create manually in Supabase Dashboard if this migration fails: Storage -> New bucket -> "quote-files" (private)

INSERT INTO storage.buckets (id, name, public)
VALUES ('quote-files', 'quote-files', false)
ON CONFLICT (id) DO NOTHING;

-- Policy: allow anon/authenticated to upload to quote-files bucket
CREATE POLICY "quote_files_upload"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'quote-files' AND (auth.role() = 'anon' OR auth.role() = 'authenticated'));

CREATE POLICY "quote_files_select"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'quote-files');
