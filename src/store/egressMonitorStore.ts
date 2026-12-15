import { useEffect, useState } from 'react';
import {
  DEFAULT_PAD_USAGE_URL,
  EGRESS_UPDATED_EVENT,
  EgressSnapshot,
  createEmptyMetrics,
  resolveUsageUrl,
} from '@/lib/egressMonitorParser';
import {
  EgressMonitorRow,
  EgressScreenshot,
  SaveEgressResult,
  UpsertEgressInput,
  deleteLocalScreenshot,
  fetchEgressMonitorRow,
  isEgressMonitorAdmin,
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
  snapshot: EgressSnapshot | null;
  screenshot: EgressScreenshot | null;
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
  snapshot: null,
  screenshot: null,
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
  setState({
    planLimitGb: Number.isFinite(row.plan_limit_gb) ? row.plan_limit_gb : 5,
    usedGb: Number.isFinite(row.used_gb) ? row.used_gb : 0,
    cycleStart: row.cycle_start || '',
    cycleEnd: row.cycle_end || '',
    usageUrl: resolveUsageUrl(row.usage_url),
    estUsedMb: Number.isFinite(row.est_used_mb) ? row.est_used_mb : 0,
    updatedAt: row.updated_at || null,
    tableMissing: false,
    loaded: true,
  });
}

export function resetEgressMonitorStore() {
  hasFetchedSession = false;
  fetchInFlight = null;
  currentState = { ...DEFAULT_STATE };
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

  // Hydrate local-only snapshot & screenshot immediately (zero Supabase egress)
  const localSnap = loadLocalSnapshot(isDemoMode);
  const localShot = loadLocalScreenshot(isDemoMode);
  if (localSnap || localShot) {
    setState({
      snapshot: localSnap,
      screenshot: localShot,
    });
  }

  hasFetchedSession = true;
  fetchInFlight = (async () => {
    const result = await fetchEgressMonitorRow(isDemoMode);
    applyRowToState(result.row, result.tableMissing);
    fetchInFlight = null;
  })();

  return fetchInFlight;
}

export async function saveEgressMonitorSettings(
  input: UpsertEgressInput,
  isDemoMode?: boolean,
  updatedSnapshot?: EgressSnapshot | null
): Promise<SaveEgressResult> {
  if (!isEgressMonitorAdmin(isDemoMode)) {
    return { row: null, tableMissing: false, error: 'Admin session required' };
  }

  if (updatedSnapshot) {
    saveLocalSnapshot(updatedSnapshot, isDemoMode);
    setState({ snapshot: updatedSnapshot });
  }

  setState({ isSaving: true });
  const res = await upsertEgressMonitorRow(input, isDemoMode);
  if (res.row) {
    applyRowToState(res.row, false);
    setState({ isSaving: false });
    broadcastUpdate();
  } else {
    setState({
      isSaving: false,
      tableMissing: res.tableMissing || currentState.tableMissing,
    });
    // Still broadcast snapshot updates if any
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
    updatedSnapshot?: EgressSnapshot | null
  ) => Promise<SaveEgressResult>;
  setScreenshot: (shot: EgressScreenshot | null) => { ok: boolean; error?: string };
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
    saveSettings: (input, updatedSnapshot) =>
      saveEgressMonitorSettings(input, isDemoMode, updatedSnapshot),
    setScreenshot: (shot) => updateEgressMonitorScreenshot(shot, isDemoMode),
  };
}
