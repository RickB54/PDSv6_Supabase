import { useEffect, useState } from 'react';
import {
  DEFAULT_PAD_USAGE_URL,
  EGRESS_UPDATED_EVENT,
  EgressSaveSource,
  EgressSnapshot,
  buildResetEgressPayload,
  createEmptyMetrics,
  deserializeCloudSnapshot,
  pickNewestSnapshot,
  resolveUsageUrl,
  serializeCloudSnapshot,
} from '@/lib/egressMonitorParser';
import {
  EgressHistoryStore,
  clearEgressHistory,
  createEmptyHistoryStore,
  loadEgressHistory,
  recordEgressSaveToHistory,
} from '@/lib/egressMonitorHistory';
import {
  EgressMonitorRow,
  EgressScreenshot,
  SaveEgressResult,
  UpsertEgressInput,
  deleteLocalScreenshot,
  deleteLocalSnapshot,
  fetchEgressMonitorRow,
  isEgressMonitorAdmin,
  isSnapshotColumnMissing,
  loadLocalScreenshot,
  loadLocalSnapshot,
  saveLocalScreenshot,
  saveLocalSnapshot,
  upsertEgressMonitorRow,
} from '@/services/supabase/egressMonitor';

export interface EgressMonitorState {
  planLimitGb: number;
  usedGb: number;
  cycleStart: string;
  cycleEnd: string;
  usageUrl: string;
  estUsedMb: number;
  updatedAt: string | null;
  cloudSnapshot: EgressSnapshot | null;
  localSnapshot: EgressSnapshot | null;
  snapshot: EgressSnapshot | null;
  screenshot: EgressScreenshot | null;
  history: EgressHistoryStore;
  tableMissing: boolean;
  loaded: boolean;
  isSaving: boolean;
}

const DEFAULT_STATE: EgressMonitorState = {
  planLimitGb: 5,
  usedGb: 0,
  cycleStart: '',
  cycleEnd: '',
  usageUrl: DEFAULT_PAD_USAGE_URL,
  estUsedMb: 0,
  updatedAt: null,
  cloudSnapshot: null,
  localSnapshot: null,
  snapshot: null,
  screenshot: null,
  history: createEmptyHistoryStore(),
  tableMissing: false,
  loaded: false,
  isSaving: false,
};

// Module-level singleton cache: guarantees at most ONE Supabase query per admin session.
let currentState: EgressMonitorState = { ...DEFAULT_STATE };
let hasFetchedSession = false;
let fetchInFlight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

function setState(patch: Partial<EgressMonitorState>) {
  currentState = { ...currentState, ...patch };
  notifyListeners();
}

function broadcastUpdate() {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(EGRESS_UPDATED_EVENT, {
        detail: {
          planLimitGb: currentState.planLimitGb,
          usedGb: currentState.usedGb,
          cycleStart: currentState.cycleStart,
          cycleEnd: currentState.cycleEnd,
          usageUrl: currentState.usageUrl,
          updatedAt: currentState.updatedAt,
          snapshot: currentState.snapshot,
          history: currentState.history,
        },
      })
    );
  } catch {
    // Ignore event dispatch errors
  }
}

function applyRowToState(row: EgressMonitorRow | null, tableMissing: boolean) {
  if (!row) {
    setState({
      tableMissing,
      loaded: true,
    });
    return;
  }

  let nextCloudSnapshot = currentState.cloudSnapshot;
  if ('snapshot' in row) {
    nextCloudSnapshot = row.snapshot ? deserializeCloudSnapshot(row.snapshot) : null;
  }

  const nextSnapshot = pickNewestSnapshot(nextCloudSnapshot, currentState.localSnapshot);

  setState({
    planLimitGb: Number.isFinite(row.plan_limit_gb) ? row.plan_limit_gb : 5,
    usedGb: Number.isFinite(row.used_gb) ? row.used_gb : 0,
    cycleStart: row.cycle_start || '',
    cycleEnd: row.cycle_end || '',
    usageUrl: resolveUsageUrl(row.usage_url),
    estUsedMb: Number.isFinite(row.est_used_mb) ? row.est_used_mb : 0,
    updatedAt: row.updated_at || null,
    cloudSnapshot: nextCloudSnapshot,
    snapshot: nextSnapshot,
    tableMissing: false,
    loaded: true,
  });
}

export function getEgressMonitorState(): EgressMonitorState {
  return currentState;
}

export function resetEgressMonitorStore() {
  hasFetchedSession = false;
  fetchInFlight = null;
  currentState = { ...DEFAULT_STATE, history: createEmptyHistoryStore() };
  notifyListeners();
}

if (typeof window !== 'undefined') {
  window.addEventListener('auth-changed', (e: Event) => {
    const detail = (e as CustomEvent)?.detail;
    if (!detail) {
      resetEgressMonitorStore();
    }
  });
}

export async function ensureEgressMonitorLoaded(isDemoMode?: boolean): Promise<void> {
  if (!isEgressMonitorAdmin(isDemoMode)) return;
  if (hasFetchedSession) return;
  if (fetchInFlight) return fetchInFlight;

  // Hydrate local-only snapshot, screenshot, and history immediately (zero Supabase egress)
  const localSnap = loadLocalSnapshot(isDemoMode);
  const localShot = loadLocalScreenshot(isDemoMode);
  const localHistory = loadEgressHistory();
  setState({
    localSnapshot: localSnap,
    snapshot: pickNewestSnapshot(currentState.cloudSnapshot, localSnap),
    screenshot: localShot,
    history: localHistory,
  });

  hasFetchedSession = true;
  fetchInFlight = (async () => {
    try {
      const result = await fetchEgressMonitorRow(isDemoMode);
      applyRowToState(result.row, result.tableMissing);
    } finally {
      fetchInFlight = null;
    }
  })();

  return fetchInFlight;
}

export interface SaveEgressOptions {
  source?: EgressSaveSource;
  updatedSnapshot?: EgressSnapshot | null;
}

export async function saveEgressMonitorSettings(
  input: UpsertEgressInput,
  isDemoMode?: boolean,
  updatedSnapshotOrOptions?: EgressSnapshot | null | SaveEgressOptions
): Promise<SaveEgressResult> {
  if (!isEgressMonitorAdmin(isDemoMode)) {
    return { row: null, tableMissing: false, error: 'Admin session required' };
  }

  let updatedSnapshot: EgressSnapshot | null = null;
  let source: EgressSaveSource = 'Manual save';

  if (updatedSnapshotOrOptions && 'metrics' in updatedSnapshotOrOptions) {
    updatedSnapshot = updatedSnapshotOrOptions;
    source = 'Pasted text';
  } else if (updatedSnapshotOrOptions) {
    const opts = updatedSnapshotOrOptions as SaveEgressOptions;
    updatedSnapshot = opts.updatedSnapshot ?? null;
    source = opts.source ?? (updatedSnapshot ? 'Pasted text' : 'Manual save');
  }

  if (updatedSnapshot) {
    saveLocalSnapshot(updatedSnapshot, isDemoMode);
    setState({
      localSnapshot: updatedSnapshot,
      snapshot: pickNewestSnapshot(currentState.cloudSnapshot, updatedSnapshot),
    });
  }

  // Only include `snapshot` in the upsert when a new paste occurred (manual save keeps existing cloud snapshot)
  const upsertPayload: UpsertEgressInput = {
    ...input,
    ...(updatedSnapshot && input.snapshot === undefined
      ? { snapshot: serializeCloudSnapshot(updatedSnapshot, source) }
      : {}),
  };

  let res: SaveEgressResult = { row: null, tableMissing: false, error: 'Failed to save egress settings' };
  setState({ isSaving: true });
  try {
    res = await upsertEgressMonitorRow(upsertPayload, isDemoMode);
  } catch (err: any) {
    res = {
      row: null,
      tableMissing: false,
      error: err?.message || 'Failed to save egress settings',
    };
  } finally {
    setState({ isSaving: false });
  }

  const saveSucceeded = Boolean(res.row && !res.error);

  // Record to local Recent Updates history via the exported gated helper (failed saves record nothing)
  const { recorded, history } = recordEgressSaveToHistory({
    ok: saveSucceeded,
    source,
    usedGb: res.row ? res.row.used_gb : input.used_gb,
    planLimitGb: res.row ? res.row.plan_limit_gb : input.plan_limit_gb,
    cycleStart: res.row ? res.row.cycle_start : input.cycle_start,
    cycleEnd: res.row ? res.row.cycle_end : input.cycle_end,
    timestamp: res.row?.updated_at || new Date().toISOString(),
    snapshot: updatedSnapshot,
  });

  if (saveSucceeded && res.row) {
    applyRowToState(res.row, false);
    if (recorded) {
      setState({ history });
    }
    broadcastUpdate();
  } else {
    setState({
      tableMissing: res.tableMissing || currentState.tableMissing,
    });
    if (updatedSnapshot) {
      broadcastUpdate();
    }
  }
  return res;
}

export function updateEgressMonitorScreenshot(
  shot: EgressScreenshot | null,
  isDemoMode?: boolean
): { ok: boolean; error?: string } {
  if (!isEgressMonitorAdmin(isDemoMode)) {
    return { ok: false, error: 'Admin session required' };
  }
  if (!shot) {
    deleteLocalScreenshot(isDemoMode);
    setState({ screenshot: null });
    return { ok: true };
  }
  const saved = saveLocalScreenshot(shot, isDemoMode);
  if (saved.ok) {
    setState({ screenshot: shot });
  }
  return saved;
}

export function clearEgressMonitorHistory(isDemoMode?: boolean): void {
  if (!isEgressMonitorAdmin(isDemoMode)) return;
  const empty = clearEgressHistory();
  setState({ history: empty });
  broadcastUpdate();
}

export interface ClearAllResult {
  ok: boolean;
  supabaseReset: boolean;
  error?: string;
}

export async function clearAllEgressMonitorData(
  options: { resetSupabase: boolean },
  isDemoMode?: boolean
): Promise<ClearAllResult> {
  if (!isEgressMonitorAdmin(isDemoMode)) {
    return { ok: false, supabaseReset: false, error: 'Admin session required' };
  }

  // Always clear browser-local snapshot, screenshot, and history
  deleteLocalSnapshot(isDemoMode);
  deleteLocalScreenshot(isDemoMode);
  const emptyHistory = clearEgressHistory();

  if (!options.resetSupabase) {
    setState({
      localSnapshot: null,
      screenshot: null,
      history: emptyHistory,
      snapshot: currentState.cloudSnapshot,
    });
    broadcastUpdate();
    return { ok: true, supabaseReset: false };
  }

  const resetPayload = buildResetEgressPayload({
    planLimitGb: currentState.planLimitGb,
    cycleStart: currentState.cycleStart || null,
    cycleEnd: currentState.cycleEnd || null,
    usageUrl: currentState.usageUrl || DEFAULT_PAD_USAGE_URL,
    omitSnapshot: isSnapshotColumnMissing(),
  });

  let res: SaveEgressResult = { row: null, tableMissing: false, error: 'Failed to reset Supabase data' };
  setState({ isSaving: true });
  try {
    res = await upsertEgressMonitorRow(resetPayload, isDemoMode);
  } catch (err: any) {
    res = {
      row: null,
      tableMissing: false,
      error: err?.message || 'Failed to reset Supabase data',
    };
  } finally {
    setState({ isSaving: false });
  }

  if (res.row && !res.error) {
    setState({
      usedGb: 0,
      estUsedMb: 0,
      updatedAt: res.row.updated_at || new Date().toISOString(),
      cloudSnapshot: null,
      localSnapshot: null,
      snapshot: null,
      screenshot: null,
      history: emptyHistory,
      tableMissing: false,
    });
    broadcastUpdate();
    return { ok: true, supabaseReset: true };
  }

  // Local data was still cleared even if cloud reset failed
  setState({
    localSnapshot: null,
    screenshot: null,
    history: emptyHistory,
    snapshot: currentState.cloudSnapshot,
    tableMissing: res.tableMissing || currentState.tableMissing,
  });
  broadcastUpdate();
  return {
    ok: false,
    supabaseReset: false,
    error: res.error || 'Failed to reset saved numbers in Supabase',
  };
}

export function getDisplayMetrics(state: EgressMonitorState) {
  const base = createEmptyMetrics();
  if (state.snapshot?.metrics) {
    return {
      ...base,
      ...state.snapshot.metrics,
    };
  }
  return base;
}

export function useEgressMonitor(isDemoMode?: boolean): {
  isAdmin: boolean;
  state: EgressMonitorState;
  saveSettings: (
    input: UpsertEgressInput,
    updatedSnapshotOrOptions?: EgressSnapshot | null | SaveEgressOptions
  ) => Promise<SaveEgressResult>;
  setScreenshot: (shot: EgressScreenshot | null) => { ok: boolean; error?: string };
  clearHistory: () => void;
  clearAllData: (options: { resetSupabase: boolean }) => Promise<ClearAllResult>;
} {
  const isAdmin = isEgressMonitorAdmin(isDemoMode);
  const [state, setLocalState] = useState<EgressMonitorState>(() => currentState);

  useEffect(() => {
    if (!isAdmin) return;

    const handleStoreChange = () => setLocalState({ ...currentState });
    listeners.add(handleStoreChange);

    const handleWindowEvent = () => setLocalState({ ...currentState });
    window.addEventListener(EGRESS_UPDATED_EVENT, handleWindowEvent);

    // Sync immediately and trigger single session load
    setLocalState({ ...currentState });
    void ensureEgressMonitorLoaded(isDemoMode);

    return () => {
      listeners.delete(handleStoreChange);
      window.removeEventListener(EGRESS_UPDATED_EVENT, handleWindowEvent);
    };
  }, [isAdmin, isDemoMode]);

  return {
    isAdmin,
    state,
    saveSettings: (input, updatedSnapshotOrOptions) =>
      saveEgressMonitorSettings(input, isDemoMode, updatedSnapshotOrOptions),
    setScreenshot: (shot) => updateEgressMonitorScreenshot(shot, isDemoMode),
    clearHistory: () => clearEgressMonitorHistory(isDemoMode),
    clearAllData: (options) => clearAllEgressMonitorData(options, isDemoMode),
  };
}
