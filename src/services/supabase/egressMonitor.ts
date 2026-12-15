import supabase, { isSupabaseConfigured } from '@/lib/supabase';
import { getCurrentUser } from '@/lib/auth';
import {
  CloudEgressSnapshot,
  DEFAULT_PAD_USAGE_URL,
  EGRESS_ADMIN_EMAIL,
  EGRESS_SCREENSHOT_STORAGE_KEY,
  EGRESS_SNAPSHOT_STORAGE_KEY,
  EgressSnapshot,
  resolveUsageUrl,
} from '@/lib/egressMonitorParser';

export interface EgressMonitorRow {
  id?: string;
  user_id: string;
  plan_limit_gb: number;
  used_gb: number;
  cycle_start: string | null;
  cycle_end: string | null;
  usage_url: string | null;
  est_used_mb: number;
  updated_at: string | null;
  snapshot?: CloudEgressSnapshot | null;
}

export interface EgressScreenshot {
  dataUrl: string;
  savedAt: string;
  sizeKb: number;
}

export interface FetchEgressResult {
  row: EgressMonitorRow | null;
  tableMissing: boolean;
  snapshotColumnMissing?: boolean;
  error?: string;
}

export interface SaveEgressResult {
  row: EgressMonitorRow | null;
  tableMissing: boolean;
  snapshotColumnMissing?: boolean;
  error?: string;
}

export const EGRESS_SELECT_COLUMNS_LEGACY =
  'id, user_id, plan_limit_gb, used_gb, cycle_start, cycle_end, usage_url, est_used_mb, updated_at';

export const EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT =
  'id, user_id, plan_limit_gb, used_gb, cycle_start, cycle_end, usage_url, est_used_mb, updated_at, snapshot';

export const MISSING_TABLE_MESSAGE = 'Run ADD_EGRESS_MONITOR.sql in Supabase first';

// Remembers in-memory if the optional `snapshot` jsonb column doesn't exist yet
// so we make at most ONE fallback retry per session and never repeat 400s.
let snapshotColumnMissing = false;

export function isSnapshotColumnMissing(): boolean {
  return snapshotColumnMissing;
}

export function resetSnapshotColumnMissingFlag(): void {
  snapshotColumnMissing = false;
}

/**
 * Strict admin check:
 * - Never active in Demo Mode or /demo routes
 * - Never active when viewing as employee/customer
 * - Requires signed-in role === 'admin' AND exact email match (rberube54@gmail.com)
 */
export function isEgressMonitorAdmin(isDemoMode?: boolean): boolean {
  if (isDemoMode) return false;
  if (typeof window === 'undefined') return false;

  const path = window.location.pathname.toLowerCase().replace(/\/+/g, '/');
  if (path.startsWith('/demo')) return false;

  try {
    if (localStorage.getItem('demo_mode_active') === 'true') return false;
    if (localStorage.getItem('admin_demo_preview') === 'true') return false;
    const viewAs = localStorage.getItem('view_as_mode');
    if (viewAs === 'employee' || viewAs === 'customer') return false;
  } catch {
    return false;
  }

  const user = getCurrentUser();
  if (!user || !user.id) return false;
  if (user.role !== 'admin') return false;
  if (String(user.email || '').trim().toLowerCase() !== EGRESS_ADMIN_EMAIL) {
    return false;
  }

  return true;
}

export function isMissingColumnError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || error.details || '').toLowerCase();
  if (code === '42703' || code === 'PGRST204') return true;
  if (msg.includes('column') && msg.includes('does not exist')) return true;
  if (msg.includes('snapshot') && (msg.includes('schema cache') || msg.includes('could not find'))) {
    return true;
  }
  return false;
}

function isMissingTableError(error: any): boolean {
  if (!error || isMissingColumnError(error)) return false;
  const code = String(error.code || '').toUpperCase();
  const status = Number(error.status || error.statusCode || 0);
  const msg = String(error.message || error.details || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    status === 404 ||
    msg.includes('relation') && msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function normalizeRow(raw: any): EgressMonitorRow {
  const row: EgressMonitorRow = {
    id: raw.id,
    user_id: raw.user_id,
    plan_limit_gb: Number(raw.plan_limit_gb ?? 5),
    used_gb: Number(raw.used_gb ?? 0),
    cycle_start: raw.cycle_start || null,
    cycle_end: raw.cycle_end || null,
    usage_url: raw.usage_url ? resolveUsageUrl(raw.usage_url) : DEFAULT_PAD_USAGE_URL,
    est_used_mb: Number(raw.est_used_mb ?? 0),
    updated_at: raw.updated_at || null,
  };
  if ('snapshot' in raw) {
    row.snapshot = raw.snapshot ?? null;
  }
  return row;
}

/**
 * Single-row read for the signed-in admin.
 * Explicit column list only (never select *).
 * If the optional `snapshot` column doesn't exist yet, retries ONCE with the legacy column list
 * and remembers that in memory for the rest of the session.
 */
export async function fetchEgressMonitorRow(isDemoMode?: boolean): Promise<FetchEgressResult> {
  if (!isEgressMonitorAdmin(isDemoMode) || !isSupabaseConfigured()) {
    return { row: null, tableMissing: false, snapshotColumnMissing };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const sessionUser = sessionData?.session?.user;
    if (
      !sessionUser?.id ||
      String(sessionUser.email || '').trim().toLowerCase() !== EGRESS_ADMIN_EMAIL
    ) {
      return { row: null, tableMissing: false, snapshotColumnMissing };
    }

    const selectCols = snapshotColumnMissing
      ? EGRESS_SELECT_COLUMNS_LEGACY
      : EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT;

    const firstAttempt = await supabase
      .from('egress_monitor')
      .select(selectCols)
      .eq('user_id', sessionUser.id)
      .maybeSingle();

    if (firstAttempt.error && !snapshotColumnMissing && isMissingColumnError(firstAttempt.error)) {
      snapshotColumnMissing = true;
      const fallback = await supabase
        .from('egress_monitor')
        .select(EGRESS_SELECT_COLUMNS_LEGACY)
        .eq('user_id', sessionUser.id)
        .maybeSingle();

      if (fallback.error) {
        const missingTable = isMissingTableError(fallback.error);
        return {
          row: null,
          tableMissing: missingTable,
          snapshotColumnMissing: true,
          error: missingTable ? MISSING_TABLE_MESSAGE : fallback.error.message,
        };
      }

      return {
        row: fallback.data ? normalizeRow(fallback.data) : null,
        tableMissing: false,
        snapshotColumnMissing: true,
      };
    }

    if (firstAttempt.error) {
      const missingTable = isMissingTableError(firstAttempt.error);
      return {
        row: null,
        tableMissing: missingTable,
        snapshotColumnMissing,
        error: missingTable ? MISSING_TABLE_MESSAGE : firstAttempt.error.message,
      };
    }

    return {
      row: firstAttempt.data ? normalizeRow(firstAttempt.data) : null,
      tableMissing: false,
      snapshotColumnMissing,
    };
  } catch (err: any) {
    return {
      row: null,
      tableMissing: isMissingTableError(err),
      snapshotColumnMissing,
      error: err?.message || 'Unable to load egress monitor',
    };
  }
}

export interface UpsertEgressInput {
  plan_limit_gb: number;
  used_gb: number;
  cycle_start: string | null;
  cycle_end: string | null;
  usage_url: string;
  est_used_mb?: number;
  /**
   * - undefined: omit `snapshot` column from upsert (manual save preserves existing cloud snapshot)
   * - null: explicitly clear `snapshot` to null (Clear All with Supabase reset checked)
   * - CloudEgressSnapshot: save compact 6-metric snapshot in the same upsert
   */
  snapshot?: CloudEgressSnapshot | null;
}

export async function upsertEgressMonitorRow(
  input: UpsertEgressInput,
  isDemoMode?: boolean
): Promise<SaveEgressResult> {
  if (!isEgressMonitorAdmin(isDemoMode) || !isSupabaseConfigured()) {
    return { row: null, tableMissing: false, snapshotColumnMissing, error: 'Admin session required' };
  }

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const sessionUser = sessionData?.session?.user;
    if (
      !sessionUser?.id ||
      String(sessionUser.email || '').trim().toLowerCase() !== EGRESS_ADMIN_EMAIL
    ) {
      return { row: null, tableMissing: false, snapshotColumnMissing, error: 'Admin session required' };
    }

    const nowIso = new Date().toISOString();
    const basePayload: Record<string, any> = {
      user_id: sessionUser.id,
      plan_limit_gb: Number.isFinite(input.plan_limit_gb) ? input.plan_limit_gb : 5,
      used_gb: Number.isFinite(input.used_gb) ? input.used_gb : 0,
      cycle_start: input.cycle_start || null,
      cycle_end: input.cycle_end || null,
      usage_url: resolveUsageUrl(input.usage_url),
      est_used_mb: Number.isFinite(input.est_used_mb ?? 0) ? (input.est_used_mb ?? 0) : 0,
      updated_at: nowIso,
    };

    const includeSnapshot = input.snapshot !== undefined && !snapshotColumnMissing;
    const payload = includeSnapshot
      ? { ...basePayload, snapshot: input.snapshot }
      : { ...basePayload };

    const selectCols = snapshotColumnMissing
      ? EGRESS_SELECT_COLUMNS_LEGACY
      : EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT;

    const firstAttempt = await supabase
      .from('egress_monitor')
      .upsert(payload, { onConflict: 'user_id' })
      .select(selectCols)
      .maybeSingle();

    if (firstAttempt.error && !snapshotColumnMissing && isMissingColumnError(firstAttempt.error)) {
      snapshotColumnMissing = true;
      const fallback = await supabase
        .from('egress_monitor')
        .upsert(basePayload, { onConflict: 'user_id' })
        .select(EGRESS_SELECT_COLUMNS_LEGACY)
        .maybeSingle();

      if (fallback.error) {
        const missingTable = isMissingTableError(fallback.error);
        return {
          row: null,
          tableMissing: missingTable,
          snapshotColumnMissing: true,
          error: missingTable
            ? MISSING_TABLE_MESSAGE
            : fallback.error.message || 'Failed to save egress settings',
        };
      }

      return {
        row: fallback.data ? normalizeRow(fallback.data) : normalizeRow(basePayload),
        tableMissing: false,
        snapshotColumnMissing: true,
      };
    }

    if (firstAttempt.error) {
      const missingTable = isMissingTableError(firstAttempt.error);
      return {
        row: null,
        tableMissing: missingTable,
        snapshotColumnMissing,
        error: missingTable
          ? MISSING_TABLE_MESSAGE
          : firstAttempt.error.message || 'Failed to save egress settings',
      };
    }

    return {
      row: firstAttempt.data ? normalizeRow(firstAttempt.data) : normalizeRow(payload),
      tableMissing: false,
      snapshotColumnMissing,
    };
  } catch (err: any) {
    const missingTable = isMissingTableError(err);
    return {
      row: null,
      tableMissing: missingTable,
      snapshotColumnMissing,
      error: missingTable ? MISSING_TABLE_MESSAGE : err?.message || 'Failed to save egress settings',
    };
  }
}

export function loadLocalSnapshot(isDemoMode?: boolean): EgressSnapshot | null {
  if (!isEgressMonitorAdmin(isDemoMode)) return null;
  try {
    const raw = localStorage.getItem(EGRESS_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.metrics) return null;
    return parsed as EgressSnapshot;
  } catch {
    return null;
  }
}

export function saveLocalSnapshot(snapshot: EgressSnapshot, isDemoMode?: boolean): void {
  if (!isEgressMonitorAdmin(isDemoMode)) return;
  try {
    localStorage.setItem(EGRESS_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors for small JSON snapshot
  }
}

export function deleteLocalSnapshot(isDemoMode?: boolean): void {
  if (!isEgressMonitorAdmin(isDemoMode)) return;
  try {
    localStorage.removeItem(EGRESS_SNAPSHOT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function loadLocalScreenshot(isDemoMode?: boolean): EgressScreenshot | null {
  if (!isEgressMonitorAdmin(isDemoMode)) return null;
  try {
    const raw = localStorage.getItem(EGRESS_SCREENSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.dataUrl !== 'string') return null;
    return parsed as EgressScreenshot;
  } catch {
    return null;
  }
}

export function saveLocalScreenshot(
  shot: EgressScreenshot,
  isDemoMode?: boolean
): { ok: boolean; error?: string } {
  if (!isEgressMonitorAdmin(isDemoMode)) {
    return { ok: false, error: 'Admin session required' };
  }
  try {
    localStorage.setItem(EGRESS_SCREENSHOT_STORAGE_KEY, JSON.stringify(shot));
    return { ok: true };
  } catch (err: any) {
    const isQuota =
      err?.name === 'QuotaExceededError' ||
      err?.code === 22 ||
      String(err?.message || '').toLowerCase().includes('quota');
    return {
      ok: false,
      error: isQuota
        ? 'Browser local storage is full. Delete an older screenshot or free up space and try again.'
        : 'Could not save screenshot to local storage.',
    };
  }
}

export function deleteLocalScreenshot(isDemoMode?: boolean): void {
  if (!isEgressMonitorAdmin(isDemoMode)) return;
  try {
    localStorage.removeItem(EGRESS_SCREENSHOT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Compresses an image file/blob in-browser to max width 1280px JPEG ~0.7.
 * Stored ONLY in browser localStorage — never uploaded to Supabase.
 */
export async function compressScreenshotImage(file: Blob): Promise<EgressScreenshot> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image'));
      el.src = objectUrl;
    });

    const maxWidth = 1280;
    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    const approxBytes = Math.round((dataUrl.length * 3) / 4);
    const sizeKb = Math.max(1, Math.round(approxBytes / 1024));

    return {
      dataUrl,
      savedAt: new Date().toISOString(),
      sizeKb,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
