import {
  CompactMetricItem,
  EgressSaveSource,
  EgressSnapshot,
  METRIC_ORDER,
  calculatePercent,
} from '@/lib/egressMonitorParser';

export const EGRESS_HISTORY_STORAGE_KEY = 'pad_egress_history';
export const EGRESS_HISTORY_MAX_ENTRIES = 50;

export interface EgressHistoryEntry {
  id: string;
  timestamp: string;
  source: EgressSaveSource;
  usedGb: number;
  planLimitGb: number;
  percent: number;
  cycleStart: string | null;
  cycleEnd: string | null;
  metrics?: CompactMetricItem[];
}

export interface EgressHistoryStore {
  entries: EgressHistoryEntry[];
  totalUpdates: number;
  firstRecordedAt: string | null;
}

export function createEmptyHistoryStore(): EgressHistoryStore {
  return {
    entries: [],
    totalUpdates: 0,
    firstRecordedAt: null,
  };
}

function getStorage(customStorage?: Storage | null): Storage | null {
  if (customStorage) return customStorage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadEgressHistory(customStorage?: Storage | null): EgressHistoryStore {
  const storage = getStorage(customStorage);
  if (!storage) return createEmptyHistoryStore();
  try {
    const raw = storage.getItem(EGRESS_HISTORY_STORAGE_KEY);
    if (!raw) return createEmptyHistoryStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) {
      return createEmptyHistoryStore();
    }
    const entries: EgressHistoryEntry[] = parsed.entries
      .filter(
        (e: any) =>
          e &&
          typeof e === 'object' &&
          typeof e.timestamp === 'string' &&
          (e.source === 'Pasted text' || e.source === 'Manual save')
      )
      .slice(0, EGRESS_HISTORY_MAX_ENTRIES);

    const totalUpdates =
      typeof parsed.totalUpdates === 'number' && Number.isFinite(parsed.totalUpdates) && parsed.totalUpdates >= entries.length
        ? Math.floor(parsed.totalUpdates)
        : entries.length;

    const firstRecordedAt =
      typeof parsed.firstRecordedAt === 'string' && parsed.firstRecordedAt
        ? parsed.firstRecordedAt
        : entries.length > 0
        ? entries[entries.length - 1].timestamp
        : null;

    return {
      entries,
      totalUpdates,
      firstRecordedAt,
    };
  } catch {
    // Corrupt JSON or storage error: start fresh silently
    return createEmptyHistoryStore();
  }
}

export function saveEgressHistory(
  history: EgressHistoryStore,
  customStorage?: Storage | null
): boolean {
  const storage = getStorage(customStorage);
  if (!storage) return false;
  try {
    storage.setItem(EGRESS_HISTORY_STORAGE_KEY, JSON.stringify(history));
    return true;
  } catch {
    // Handle QuotaExceededError gracefully without throwing or spamming console
    return false;
  }
}

export function clearEgressHistory(customStorage?: Storage | null): EgressHistoryStore {
  const empty = createEmptyHistoryStore();
  const storage = getStorage(customStorage);
  if (storage) {
    try {
      storage.removeItem(EGRESS_HISTORY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return empty;
}

export interface RecordEgressSaveParams {
  ok: boolean;
  source: EgressSaveSource;
  usedGb: number;
  planLimitGb: number;
  cycleStart?: string | null;
  cycleEnd?: string | null;
  timestamp?: string;
  snapshot?: EgressSnapshot | null;
  storage?: Storage | null;
}

/**
 * Records a successful egress save into local-only Recent Updates history.
 * Failed saves (ok === false) record nothing.
 */
export function recordEgressSaveToHistory(params: RecordEgressSaveParams): {
  recorded: boolean;
  history: EgressHistoryStore;
} {
  const current = loadEgressHistory(params.storage);
  if (!params.ok) {
    return { recorded: false, history: current };
  }

  const timestamp = params.timestamp || new Date().toISOString();
  const safeLimit = Number.isFinite(params.planLimitGb) && params.planLimitGb > 0 ? params.planLimitGb : 5;
  const safeUsed = Number.isFinite(params.usedGb) && params.usedGb >= 0 ? params.usedGb : 0;

  let compactMetrics: CompactMetricItem[] | undefined;
  if (params.source === 'Pasted text' && params.snapshot?.metrics) {
    compactMetrics = METRIC_ORDER.map((key) => {
      const m = params.snapshot!.metrics[key];
      return {
        key,
        used: m?.used ?? 0,
        limit: m?.limit ?? 0,
        unit: m?.unit ?? 'GB',
      };
    });
  }

  const entry: EgressHistoryEntry = {
    id: `${timestamp}-${current.totalUpdates + 1}`,
    timestamp,
    source: params.source,
    usedGb: safeUsed,
    planLimitGb: safeLimit,
    percent: calculatePercent(safeUsed, safeLimit),
    cycleStart: params.cycleStart || null,
    cycleEnd: params.cycleEnd || null,
    ...(compactMetrics ? { metrics: compactMetrics } : {}),
  };

  const nextHistory: EgressHistoryStore = {
    entries: [entry, ...current.entries].slice(0, EGRESS_HISTORY_MAX_ENTRIES),
    totalUpdates: current.totalUpdates + 1,
    firstRecordedAt: current.firstRecordedAt || timestamp,
  };

  saveEgressHistory(nextHistory, params.storage);
  return { recorded: true, history: nextHistory };
}
