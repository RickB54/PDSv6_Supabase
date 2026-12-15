import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PAD_USAGE_URL,
  EGRESS_ADMIN_EMAIL,
  EGRESS_SCREENSHOT_STORAGE_KEY,
  EGRESS_SNAPSHOT_STORAGE_KEY,
  EgressSnapshot,
  buildResetEgressPayload,
  canParseEgressText,
  createEmptyMetrics,
  deserializeCloudSnapshot,
  pickNewestSnapshot,
  serializeCloudSnapshot,
} from '@/lib/egressMonitorParser';
import {
  EGRESS_HISTORY_MAX_ENTRIES,
  EGRESS_HISTORY_STORAGE_KEY,
  clearEgressHistory,
  loadEgressHistory,
  recordEgressSaveToHistory,
} from '@/lib/egressMonitorHistory';

// Mock Supabase & auth modules so we test the REAL egressMonitor service & store
const mockGetSession = vi.fn();
const mockFrom = vi.fn();
const mockGetCurrentUser = vi.fn();

vi.mock('@/lib/supabase', () => ({
  default: {
    auth: {
      getSession: (...args: any[]) => mockGetSession(...args),
    },
    from: (...args: any[]) => mockFrom(...args),
  },
  isSupabaseConfigured: () => true,
}));

vi.mock('@/lib/auth', () => ({
  getCurrentUser: (...args: any[]) => mockGetCurrentUser(...args),
}));

import {
  EGRESS_SELECT_COLUMNS_LEGACY,
  EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT,
  fetchEgressMonitorRow,
  isSnapshotColumnMissing,
  resetSnapshotColumnMissingFlag,
} from '@/services/supabase/egressMonitor';
import {
  clearAllEgressMonitorData,
  getEgressMonitorState,
  resetEgressMonitorStore,
  saveEgressMonitorSettings,
} from '@/store/egressMonitorStore';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

function makeSampleSnapshot(importedAt: string, egressUsed = 0.003): EgressSnapshot {
  const metrics = createEmptyMetrics();
  metrics.egress = { ...metrics.egress, used: egressUsed, limit: 5, percent: (egressUsed / 5) * 100 };
  metrics.database_size = { ...metrics.database_size, used: 48, limit: 500, unit: 'MB', percent: 9.6 };
  metrics.mau = { ...metrics.mau, used: 12, limit: 50000, unit: 'count', percent: 0.024 };
  metrics.file_storage = { ...metrics.file_storage, used: 0.039, limit: 1, unit: 'GB', percent: 3.9 };
  metrics.log_ingestion = { ...metrics.log_ingestion, used: 0.007, limit: 1, unit: 'GB', percent: 0.7 };
  metrics.log_query = { ...metrics.log_query, used: 0, limit: 100, unit: 'GB', percent: 0 };
  return {
    metrics,
    importedAt,
    foundCount: 6,
    missingLabels: [],
  };
}

function setupBrowserGlobals(storage: MemoryStorage) {
  const fakeWindow = {
    location: { pathname: '/settings' },
    localStorage: storage,
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('localStorage', storage);
  if (typeof CustomEvent === 'undefined') {
    vi.stubGlobal(
      'CustomEvent',
      class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }
    );
  }
}

describe('Part A — canParseEgressText', () => {
  it('returns false for empty and whitespace-only strings', () => {
    expect(canParseEgressText('', false)).toBe(false);
    expect(canParseEgressText('   \n\t  ', false)).toBe(false);
  });

  it('returns true for normal text, markdown links, and very long text when not busy', () => {
    expect(canParseEgressText('Egress 0.01 / 5 GB', false)).toBe(true);
    expect(
      canParseEgressText('[Egress](https://example.com/usage#egress)\n[0.003 / 5 GB (<1%)](https://example.com/usage#egress)', false)
    ).toBe(true);
    expect(canParseEgressText('Egress 0.01 / 5 GB\n'.repeat(2500), false)).toBe(true);
  });

  it('returns false when busy is true even with valid text', () => {
    expect(canParseEgressText('Egress 0.01 / 5 GB', true)).toBe(false);
  });
});

describe('Part B — Recent Updates local history', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
  });

  it('appends an entry on successful save and increments totalUpdates', () => {
    const snap = makeSampleSnapshot('2026-12-15T15:00:00.000Z', 0.004);
    const res = recordEgressSaveToHistory({
      ok: true,
      source: 'Pasted text',
      usedGb: 0.004,
      planLimitGb: 5,
      cycleStart: '2026-12-04',
      cycleEnd: '2027-01-04',
      timestamp: '2026-12-15T15:00:00.000Z',
      snapshot: snap,
      storage,
    });

    expect(res.recorded).toBe(true);
    expect(res.history.entries).toHaveLength(1);
    expect(res.history.totalUpdates).toBe(1);
    expect(res.history.firstRecordedAt).toBe('2026-12-15T15:00:00.000Z');
    expect(res.history.entries[0].source).toBe('Pasted text');
    expect(res.history.entries[0].metrics).toHaveLength(6);
  });

  it('caps stored entries at 50 while totalUpdates keeps increasing past 50', () => {
    const firstTs = '2026-12-01T00:00:00.000Z';
    for (let i = 0; i < 55; i++) {
      const ts = new Date(Date.parse(firstTs) + i * 60_000).toISOString();
      recordEgressSaveToHistory({
        ok: true,
        source: 'Manual save',
        usedGb: i * 0.01,
        planLimitGb: 5,
        timestamp: ts,
        storage,
      });
    }

    const loaded = loadEgressHistory(storage);
    expect(loaded.entries).toHaveLength(EGRESS_HISTORY_MAX_ENTRIES);
    expect(loaded.totalUpdates).toBe(55);
    expect(loaded.firstRecordedAt).toBe(firstTs);
    // Newest entry is index 0 (i = 54)
    expect(loaded.entries[0].usedGb).toBeCloseTo(0.54, 4);
  });

  it('recovers gracefully from corrupt JSON in localStorage', () => {
    storage.setItem(EGRESS_HISTORY_STORAGE_KEY, '{corrupt json!!!');
    const loaded = loadEgressHistory(storage);
    expect(loaded.entries).toEqual([]);
    expect(loaded.totalUpdates).toBe(0);
    expect(loaded.firstRecordedAt).toBeNull();
  });

  it('clearEgressHistory resets list, total counter, and firstRecordedAt', () => {
    recordEgressSaveToHistory({
      ok: true,
      source: 'Manual save',
      usedGb: 0.25,
      planLimitGb: 5,
      timestamp: '2026-12-15T12:00:00.000Z',
      storage,
    });
    expect(loadEgressHistory(storage).totalUpdates).toBe(1);

    const cleared = clearEgressHistory(storage);
    expect(cleared.entries).toEqual([]);
    expect(cleared.totalUpdates).toBe(0);
    expect(cleared.firstRecordedAt).toBeNull();
    expect(loadEgressHistory(storage).totalUpdates).toBe(0);
  });

  it('recordEgressSaveToHistory records nothing when the save failed', () => {
    const res = recordEgressSaveToHistory({
      ok: false,
      source: 'Pasted text',
      usedGb: 0.05,
      planLimitGb: 5,
      timestamp: '2026-12-15T12:00:00.000Z',
      storage,
    });

    expect(res.recorded).toBe(false);
    expect(res.history.entries).toHaveLength(0);
    expect(res.history.totalUpdates).toBe(0);
    expect(storage.getItem(EGRESS_HISTORY_STORAGE_KEY)).toBeNull();
  });
});

describe('Part C — Snapshot serialization, newest-wins, missing-column fallback, manual save preservation', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    setupBrowserGlobals(storage);
    resetSnapshotColumnMissingFlag();
    resetEgressMonitorStore();
    mockGetCurrentUser.mockReset();
    mockGetSession.mockReset();
    mockFrom.mockReset();

    mockGetCurrentUser.mockReturnValue({
      id: 'admin-uid-1',
      email: EGRESS_ADMIN_EMAIL,
      role: 'admin',
      name: 'Rick',
    });
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: 'admin-uid-1', email: EGRESS_ADMIN_EMAIL } } },
    });
  });

  it('round-trips snapshot serialization and deserialization cleanly', () => {
    const original = makeSampleSnapshot('2026-12-15T16:00:00.000Z', 0.003);
    const serialized = serializeCloudSnapshot(original, 'Pasted text');
    expect(serialized.savedAt).toBe('2026-12-15T16:00:00.000Z');
    expect(serialized.source).toBe('Pasted text');
    expect(serialized.metrics).toHaveLength(6);

    const hydrated = deserializeCloudSnapshot(serialized);
    expect(hydrated).not.toBeNull();
    expect(hydrated!.importedAt).toBe('2026-12-15T16:00:00.000Z');
    expect(hydrated!.metrics.egress.used).toBeCloseTo(0.003, 6);
    expect(hydrated!.metrics.database_size.used).toBe(48);
    expect(hydrated!.metrics.database_size.unit).toBe('MB');
    expect(hydrated!.metrics.mau.used).toBe(12);
    expect(hydrated!.metrics.file_storage.used).toBeCloseTo(0.039, 6);
    expect(hydrated!.metrics.log_ingestion.used).toBeCloseTo(0.007, 6);
    expect(hydrated!.metrics.log_query.used).toBe(0);
  });

  it('picks the newest snapshot between Supabase cloud and local browser snapshots', () => {
    const older = makeSampleSnapshot('2026-12-14T10:00:00.000Z', 0.002);
    const newer = makeSampleSnapshot('2026-12-15T18:00:00.000Z', 0.009);

    expect(pickNewestSnapshot(newer, older)?.importedAt).toBe('2026-12-15T18:00:00.000Z');
    expect(pickNewestSnapshot(older, newer)?.importedAt).toBe('2026-12-15T18:00:00.000Z');
    expect(pickNewestSnapshot(newer, null)?.importedAt).toBe('2026-12-15T18:00:00.000Z');
    expect(pickNewestSnapshot(null, older)?.importedAt).toBe('2026-12-14T10:00:00.000Z');
    expect(pickNewestSnapshot(null, null)).toBeNull();
  });

  it('triggers exactly one fallback retry when snapshot column is missing, then never retries again', async () => {
    const selectedColumnsLog: string[] = [];

    mockFrom.mockImplementation(() => ({
      select: (cols: string) => {
        selectedColumnsLog.push(cols);
        return {
          eq: () => ({
            maybeSingle: async () => {
              if (cols.includes('snapshot')) {
                return {
                  data: null,
                  error: { code: '42703', message: 'column egress_monitor.snapshot does not exist' },
                };
              }
              return {
                data: {
                  user_id: 'admin-uid-1',
                  plan_limit_gb: 5,
                  used_gb: 0.01,
                  cycle_start: '2026-12-04',
                  cycle_end: '2027-01-04',
                  usage_url: DEFAULT_PAD_USAGE_URL,
                  est_used_mb: 0,
                  updated_at: '2026-12-15T12:00:00.000Z',
                },
                error: null,
              };
            },
          }),
        };
      },
    }));

    // First call: tries with snapshot, gets 42703, retries ONCE with legacy columns
    const res1 = await fetchEgressMonitorRow(false);
    expect(res1.row?.used_gb).toBe(0.01);
    expect(isSnapshotColumnMissing()).toBe(true);
    expect(selectedColumnsLog).toEqual([
      EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT,
      EGRESS_SELECT_COLUMNS_LEGACY,
    ]);

    // Second call in same session: directly uses legacy columns with ZERO retries
    const res2 = await fetchEgressMonitorRow(false);
    expect(res2.row?.used_gb).toBe(0.01);
    expect(selectedColumnsLog).toEqual([
      EGRESS_SELECT_COLUMNS_WITH_SNAPSHOT,
      EGRESS_SELECT_COLUMNS_LEGACY,
      EGRESS_SELECT_COLUMNS_LEGACY,
    ]);
  });

  it('manual save omits snapshot from upsert payload so existing Supabase snapshot is preserved', async () => {
    const capturedPayloads: any[] = [];

    mockFrom.mockImplementation(() => ({
      upsert: (payload: any) => {
        capturedPayloads.push(payload);
        return {
          select: () => ({
            maybeSingle: async () => ({
              data: {
                ...payload,
                snapshot: serializeCloudSnapshot(
                  makeSampleSnapshot('2026-12-15T10:00:00.000Z', 0.003),
                  'Pasted text'
                ),
              },
              error: null,
            }),
          }),
        };
      },
    }));

    const res = await saveEgressMonitorSettings(
      {
        plan_limit_gb: 5,
        used_gb: 0.02,
        cycle_start: '2026-12-04',
        cycle_end: '2027-01-04',
        usage_url: DEFAULT_PAD_USAGE_URL,
        est_used_mb: 0,
      },
      false,
      { source: 'Manual save' }
    );

    expect(res.error).toBeUndefined();
    expect(capturedPayloads).toHaveLength(1);
    expect('snapshot' in capturedPayloads[0]).toBe(false);
    // Cloud snapshot remains intact in store
    expect(getEgressMonitorState().snapshot?.importedAt).toBe('2026-12-15T10:00:00.000Z');
  });
});

describe('Part D — Clear all local data & optional Supabase reset', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    setupBrowserGlobals(storage);
    resetSnapshotColumnMissingFlag();
    resetEgressMonitorStore();
    mockGetCurrentUser.mockReset();
    mockGetSession.mockReset();
    mockFrom.mockReset();

    mockGetCurrentUser.mockReturnValue({
      id: 'admin-uid-1',
      email: EGRESS_ADMIN_EMAIL,
      role: 'admin',
      name: 'Rick',
    });
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: 'admin-uid-1', email: EGRESS_ADMIN_EMAIL } } },
    });
  });

  it('clear-all with checkbox unchecked removes local snapshot, screenshot, history & counter and makes NO Supabase call', async () => {
    storage.setItem(
      EGRESS_SNAPSHOT_STORAGE_KEY,
      JSON.stringify(makeSampleSnapshot('2026-12-15T15:00:00.000Z'))
    );
    storage.setItem(
      EGRESS_SCREENSHOT_STORAGE_KEY,
      JSON.stringify({ dataUrl: 'data:image/jpeg;base64,abc', savedAt: '2026-12-15T15:00:00.000Z', sizeKb: 12 })
    );
    recordEgressSaveToHistory({
      ok: true,
      source: 'Manual save',
      usedGb: 0.05,
      planLimitGb: 5,
      timestamp: '2026-12-15T15:00:00.000Z',
      storage,
    });

    const res = await clearAllEgressMonitorData({ resetSupabase: false }, false);

    expect(res.ok).toBe(true);
    expect(res.supabaseReset).toBe(false);
    expect(mockFrom).not.toHaveBeenCalled();
    expect(storage.getItem(EGRESS_SNAPSHOT_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(EGRESS_SCREENSHOT_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(EGRESS_HISTORY_STORAGE_KEY)).toBeNull();
    expect(getEgressMonitorState().history.entries).toEqual([]);
    expect(getEgressMonitorState().history.totalUpdates).toBe(0);
    expect(getEgressMonitorState().screenshot).toBeNull();
    expect(getEgressMonitorState().localSnapshot).toBeNull();
  });

  it('buildResetEgressPayload keeps plan_limit_gb, cycle dates, and usage_url while zeroing usage & snapshot', () => {
    const customUrl = 'https://supabase.com/dashboard/org/auujbhjfmezingdykich/usage';
    const payload = buildResetEgressPayload({
      planLimitGb: 5,
      cycleStart: '2026-12-04',
      cycleEnd: '2027-01-04',
      usageUrl: customUrl,
      omitSnapshot: false,
    });

    expect(payload).toEqual({
      plan_limit_gb: 5,
      used_gb: 0,
      est_used_mb: 0,
      cycle_start: '2026-12-04',
      cycle_end: '2027-01-04',
      usage_url: customUrl,
      snapshot: null,
    });

    const payloadWithoutSnapshot = buildResetEgressPayload({
      planLimitGb: 5,
      cycleStart: '2026-12-04',
      cycleEnd: '2027-01-04',
      usageUrl: customUrl,
      omitSnapshot: true,
    });
    expect('snapshot' in payloadWithoutSnapshot).toBe(false);
  });

  it('clear-all with checkbox checked executes one reset upsert preserving plan limit, cycle dates, and link', async () => {
    const capturedPayloads: any[] = [];
    const customUrl = 'https://supabase.com/dashboard/org/auujbhjfmezingdykich/usage';

    mockFrom.mockImplementation(() => ({
      upsert: (payload: any) => {
        capturedPayloads.push(payload);
        return {
          select: () => ({
            maybeSingle: async () => ({
              data: { ...payload },
              error: null,
            }),
          }),
        };
      },
    }));

    // Seed store with existing plan limit, cycle dates, and link
    await saveEgressMonitorSettings(
      {
        plan_limit_gb: 10,
        used_gb: 1.25,
        cycle_start: '2026-12-04',
        cycle_end: '2027-01-04',
        usage_url: customUrl,
        est_used_mb: 42,
      },
      false,
      { source: 'Manual save' }
    );
    capturedPayloads.length = 0;

    const res = await clearAllEgressMonitorData({ resetSupabase: true }, false);

    expect(res.ok).toBe(true);
    expect(res.supabaseReset).toBe(true);
    expect(capturedPayloads).toHaveLength(1);
    expect(capturedPayloads[0]).toMatchObject({
      plan_limit_gb: 10,
      used_gb: 0,
      est_used_mb: 0,
      cycle_start: '2026-12-04',
      cycle_end: '2027-01-04',
      usage_url: customUrl,
      snapshot: null,
    });
    expect(getEgressMonitorState().usedGb).toBe(0);
    expect(getEgressMonitorState().snapshot).toBeNull();
    expect(getEgressMonitorState().history.totalUpdates).toBe(0);
  });
});
