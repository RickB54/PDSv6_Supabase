-- Migration: Add jsonb snapshot column to egress_monitor for cross-device 6-metric sync
-- Re-runnable, additive only. Run manually in the Supabase SQL Editor.

ALTER TABLE public.egress_monitor ADD COLUMN IF NOT EXISTS snapshot jsonb;

NOTIFY pgrst, 'reload schema';
