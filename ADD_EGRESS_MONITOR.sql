-- Migration: Add admin-only Supabase Egress & Free Plan Usage Monitor table
-- Re-runnable, additive only. Run manually in the Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.egress_monitor (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_limit_gb numeric DEFAULT 5,
  used_gb numeric DEFAULT 0,
  cycle_start date,
  cycle_end date,
  usage_url text,
  est_used_mb numeric DEFAULT 0,
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.egress_monitor ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.egress_monitor FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.egress_monitor TO authenticated;

DROP POLICY IF EXISTS "egress_monitor_admin_select" ON public.egress_monitor;
CREATE POLICY "egress_monitor_admin_select"
  ON public.egress_monitor
  FOR SELECT
  TO authenticated
  USING (
    lower(coalesce(auth.jwt()->>'email', '')) = 'rberube54@gmail.com'
    AND auth.uid() = user_id
  );

DROP POLICY IF EXISTS "egress_monitor_admin_insert" ON public.egress_monitor;
CREATE POLICY "egress_monitor_admin_insert"
  ON public.egress_monitor
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(coalesce(auth.jwt()->>'email', '')) = 'rberube54@gmail.com'
    AND auth.uid() = user_id
  );

DROP POLICY IF EXISTS "egress_monitor_admin_update" ON public.egress_monitor;
CREATE POLICY "egress_monitor_admin_update"
  ON public.egress_monitor
  FOR UPDATE
  TO authenticated
  USING (
    lower(coalesce(auth.jwt()->>'email', '')) = 'rberube54@gmail.com'
    AND auth.uid() = user_id
  )
  WITH CHECK (
    lower(coalesce(auth.jwt()->>'email', '')) = 'rberube54@gmail.com'
    AND auth.uid() = user_id
  );

NOTIFY pgrst, 'reload schema';
