import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAD_USAGE_URL,
  calculateCycleStats,
  calculatePercent,
  createEmptyMetrics,
  formatCycleDate,
  formatCycleRange,
  formatGbValue,
  formatMetricPair,
  formatPercent,
  getThresholdLevel,
  isUpdateStale,
  parseSupabaseFreePlanUsage,
  resolveUsageUrl,
  validateUsageUrl,
} from '../egressMonitorParser';

const USAGE_PAGE_FIXTURE = `Organization is on the Free Plan
04 Dec 2026 - 04 Jan 2027
Your grace period ended on 04 Oct, 2026. Fair Use Policy applies now.
[Database Size](https://example.com/usage#dbSize)
[0.048 / 0.5 GB (10%)](https://example.com/usage#dbSize)
[Storage Size](https://example.com/usage#storageSize)
[0.039 / 1 GB (4%)](https://example.com/usage#storageSize)
[Realtime Concurrent Peak Connections](https://example.com/usage#realtimePeakConnections)
[2 / 200 (1%)](https://example.com/usage#realtimePeakConnections)
[Log Ingestion](https://example.com/usage#logIngestion)
[0.007 / 1 GB (<1%)](https://example.com/usage#logIngestion)
[Egress](https://example.com/usage#egress)
[0.003 / 5 GB (<1%)](https://example.com/usage#egress)
[Edge Function Invocations](https://example.com/usage#funcInvocations)
[8 / 500,000 (<1%)](https://example.com/usage#funcInvocations)
[Cached Egress](https://example.com/usage#cachedEgress)
[0 / 5 GB ](https://example.com/usage#cachedEgress)
[Monthly Active Users](https://example.com/usage#mau)
[0 / 50,000 MAU ](https://example.com/usage#mau)
Monthly Active Third-Party Users
0 / 50,000 MAU 
[Log Query](https://example.com/usage#logQuery)
[0 / 100 GB ](https://example.com/usage#logQuery)
[Monthly Active SSO Users](https://example.com/usage#mauSso)
[Unavailable in plan ](https://example.com/usage#mauSso)
Egress`;

describe('parseSupabaseFreePlanUsage — Usage page format', () => {
  it('parses the full Usage-page markdown fixture accurately and ignores non-tracked rows', () => {
    const res = parseSupabaseFreePlanUsage(USAGE_PAGE_FIXTURE);
    expect(res.foundKeys).toHaveLength(6);
    expect(res.missingKeys).toHaveLength(0);
    expect(res.cycleDateError).toBeUndefined();

    expect(res.cycleStart).toBe('2026-12-04');
    expect(res.cycleEnd).toBe('2027-01-04');

    // Egress (must NOT be overwritten by Cached Egress or trailing lone "Egress")
    expect(res.metrics.egress?.used).toBeCloseTo(0.003, 6);
    expect(res.metrics.egress?.limit).toBe(5);
    expect(res.metrics.egress?.unit).toBe('GB');
    expect(formatMetricPair(res.metrics.egress!)).toBe('0.003 / 5 GB');

    // Database Size: 0.048 / 0.5 GB -> 48 / 500 MB
    expect(res.metrics.database_size?.used).toBe(48);
    expect(res.metrics.database_size?.limit).toBe(500);
    expect(res.metrics.database_size?.unit).toBe('MB');
    expect(formatMetricPair(res.metrics.database_size!)).toBe('48 / 500 MB');

    // Monthly Active Users (MAU suffix ignored, Third-Party & SSO ignored)
    expect(res.metrics.mau?.used).toBe(0);
    expect(res.metrics.mau?.limit).toBe(50000);
    expect(res.metrics.mau?.unit).toBe('count');
    expect(formatMetricPair(res.metrics.mau!)).toBe('0 / 50,000');

    // File storage (from "Storage Size")
    expect(res.metrics.file_storage?.used).toBeCloseTo(0.039, 6);
    expect(res.metrics.file_storage?.limit).toBe(1);
    expect(res.metrics.file_storage?.unit).toBe('GB');

    // Log Ingestion
    expect(res.metrics.log_ingestion?.used).toBeCloseTo(0.007, 6);
    expect(res.metrics.log_ingestion?.limit).toBe(1);
    expect(res.metrics.log_ingestion?.unit).toBe('GB');
    expect(formatMetricPair(res.metrics.log_ingestion!)).toBe('0.007 / 1 GB');

    // Log Query
    expect(res.metrics.log_query?.used).toBe(0);
    expect(res.metrics.log_query?.limit).toBe(100);
    expect(res.metrics.log_query?.unit).toBe('GB');
  });

  it('never matches Cached Egress when Egress is absent', () => {
    const sample = `
[Cached Egress](https://example.com/usage#cachedEgress)
[2.5 / 5 GB (50%)](https://example.com/usage#cachedEgress)
[Monthly Active Third-Party Users](https://example.com/usage#tp)
[15 / 50,000 MAU](https://example.com/usage#tp)
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.metrics.egress).toBeUndefined();
    expect(res.metrics.mau).toBeUndefined();
    expect(res.foundKeys).toHaveLength(0);
  });
});

describe('parseSupabaseFreePlanUsage — legacy Free plan usage format (regression)', () => {
  it('parses all 6 metrics from plain text multi-line Free plan usage', () => {
    const sample = `
Free plan usage
Egress
0.01 / 5 GB
Database size
44 / 500 MB
Monthly active users
1,250 / 50,000
File storage
0.00 / 1 GB
Log Ingestion
0.25 / 1 GB
Log Query
12.5 / 100 GB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.foundKeys).toHaveLength(6);
    expect(res.missingKeys).toHaveLength(0);
    expect(res.metrics.egress?.used).toBeCloseTo(0.01, 5);
    expect(res.metrics.egress?.limit).toBe(5);
    expect(res.metrics.egress?.unit).toBe('GB');

    expect(res.metrics.database_size?.used).toBe(44);
    expect(res.metrics.database_size?.limit).toBe(500);
    expect(res.metrics.database_size?.unit).toBe('MB');

    expect(res.metrics.mau?.used).toBe(1250);
    expect(res.metrics.mau?.limit).toBe(50000);
    expect(res.metrics.mau?.unit).toBe('count');

    expect(res.metrics.file_storage?.used).toBe(0);
    expect(res.metrics.file_storage?.limit).toBe(1);

    expect(res.metrics.log_ingestion?.used).toBeCloseTo(0.25, 5);
    expect(res.metrics.log_query?.used).toBeCloseTo(12.5, 5);
  });

  it('parses markdown-link formatted single-line entries', () => {
    const sample = `
- [Egress](https://supabase.com/dashboard/org/test/usage) 0.42 / 5 GB
- [Database size](https://supabase.com/dashboard/org/test/usage) 128 / 500 MB
- [Monthly active users](https://supabase.com/dashboard/org/test/usage) 2,345 / 50,000
- [File storage](https://supabase.com/dashboard/org/test/usage) 0.15 / 1 GB
- [Log Ingestion](https://supabase.com/dashboard/org/test/usage) 0.05 / 1 GB
- [Log Query](https://supabase.com/dashboard/org/test/usage) 0 / 100 GB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.foundKeys).toHaveLength(6);
    expect(res.metrics.egress?.used).toBeCloseTo(0.42, 5);
    expect(res.metrics.database_size?.used).toBe(128);
    expect(res.metrics.mau?.used).toBe(2345);
    expect(res.metrics.file_storage?.used).toBeCloseTo(0.15, 5);
    expect(res.metrics.log_ingestion?.used).toBeCloseTo(0.05, 5);
    expect(res.metrics.log_query?.used).toBe(0);
  });

  it('imports partial metrics and lists missing labels', () => {
    const sample = `
Egress: 0 / 5 GB
Database size: 12 / 500 MB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.foundKeys).toEqual(['egress', 'database_size']);
    expect(res.missingLabels).toEqual([
      'Monthly active users',
      'File storage',
      'Log Ingestion',
      'Log Query',
    ]);
    expect(res.metrics.egress?.used).toBe(0);
    expect(res.metrics.egress?.limit).toBe(5);
  });

  it('handles mixed MB and GB units accurately', () => {
    const sample = `
Egress
512 MB / 5 GB
Database size
0.25 GB / 500 MB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.metrics.egress?.unit).toBe('GB');
    expect(res.metrics.egress?.used).toBeCloseTo(0.5, 4);
    expect(res.metrics.database_size?.unit).toBe('MB');
    expect(res.metrics.database_size?.used).toBeCloseTo(256, 2);
  });
});

describe('billing period date-range extraction', () => {
  it('supports all specified billing period date-range formats and cross-year ranges', () => {
    const cases: Array<[string, string, string]> = [
      ['04 Dec 2026 - 04 Jan 2027', '2026-12-04', '2027-01-04'],
      ['Dec 1, 2026 - Dec 31, 2026', '2026-12-01', '2026-12-31'],
      ['Dec 1 - Dec 31, 2026', '2026-12-01', '2026-12-31'],
      ['Dec 4 – Jan 4, 2027', '2026-12-04', '2027-01-04'],
      ['December 1, 2026 to January 1, 2027', '2026-12-01', '2027-01-01'],
      ['12/01/2026 - 12/31/2026', '2026-12-01', '2026-12-31'],
      ['2026-12-01 to 2026-12-31', '2026-12-01', '2026-12-31'],
      ['Billing cycle: Dec 1, 2026 — Dec 31, 2026', '2026-12-01', '2026-12-31'],
    ];

    for (const [line, expectedStart, expectedEnd] of cases) {
      const res = parseSupabaseFreePlanUsage(`${line}\nEgress 0.01 / 5 GB`);
      expect(res.cycleStart).toBe(expectedStart);
      expect(res.cycleEnd).toBe(expectedEnd);
      expect(res.cycleDateError).toBeUndefined();
    }
  });

  it('returns no dates when no range is in text (ignores single dates like grace period)', () => {
    const sample = `
Your grace period ended on 04 Oct, 2026. Fair Use Policy applies now.
Egress 0.01 / 5 GB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.cycleStart).toBeUndefined();
    expect(res.cycleEnd).toBeUndefined();
    expect(res.cycleDateError).toBeUndefined();
  });

  it('rejects end-before-start billing ranges and reports an error', () => {
    const sample = `
04 Jan 2027 - 04 Dec 2026
Egress 0.01 / 5 GB
`;
    const res = parseSupabaseFreePlanUsage(sample);
    expect(res.cycleStart).toBeUndefined();
    expect(res.cycleEnd).toBeUndefined();
    expect(res.cycleDateError).toMatch(/before start date/i);
  });
});

describe('formatting, thresholds, cycle projection, and URL validation', () => {
  it('shows 3 decimals for non-zero GB values under 0.01 and <0.1% for tiny percentages', () => {
    expect(formatGbValue(0.003, true)).toBe('0.003');
    expect(formatGbValue(0.003, false)).toBe('0.003');
    expect(formatGbValue(0.007, true)).toBe('0.007');
    expect(formatGbValue(0.0001, true)).toBe('<0.001');
    expect(formatPercent(0.003, 5)).toBe('<0.1%');

    // Values >= 0.01 keep 2 decimals
    expect(formatGbValue(0.01, true)).toBe('0.01');
    expect(formatGbValue(0.01, false)).toBe('0.01');
    expect(formatGbValue(0, false)).toBe('0');
    expect(formatPercent(0.01, 5)).toBe('0.2%');
    expect(formatPercent(0, 5)).toBe('0.0%');
    expect(calculatePercent(0.01, 5)).toBeCloseTo(0.2, 5);

    const empty = createEmptyMetrics();
    expect(formatMetricPair(empty.egress)).toBe('0 / 5 GB');
    expect(formatMetricPair(empty.mau)).toBe('0 / 50,000');
    expect(
      formatMetricPair({
        key: 'egress',
        label: 'Egress',
        used: 0.003,
        limit: 5,
        unit: 'GB',
        percent: 0.06,
      })
    ).toBe('0.003 / 5 GB');
  });

  it('formats YYYY-MM-DD cycle dates without timezone shifting', () => {
    expect(formatCycleDate('2026-12-04')).toBe('12/04/2026');
    expect(formatCycleDate('2027-01-04')).toBe('01/04/2027');
    expect(formatCycleRange('2026-12-04', '2027-01-04')).toBe('12/04/2026 – 01/04/2027');
    expect(formatCycleRange('', '')).toBeNull();
  });

  it('maps threshold levels accurately across boundaries', () => {
    expect(getThresholdLevel(0)).toBe('green');
    expect(getThresholdLevel(69.9)).toBe('green');
    expect(getThresholdLevel(70)).toBe('yellow');
    expect(getThresholdLevel(84.9)).toBe('yellow');
    expect(getThresholdLevel(85)).toBe('orange');
    expect(getThresholdLevel(94.9)).toBe('orange');
    expect(getThresholdLevel(95)).toBe('red');
    expect(getThresholdLevel(110)).toBe('red');
  });

  it('calculates days left and end-of-cycle projection', () => {
    const now = new Date(2026, 11, 15); // Dec 15, 2026
    const stats = calculateCycleStats(1.5, '2026-12-01', '2026-12-31', now);
    expect(stats.daysLeft).toBe(16);
    expect(stats.daysElapsed).toBe(15);
    expect(stats.totalDays).toBe(31);
    expect(stats.projectedGb).toBeCloseTo((1.5 / 15) * 31, 4);
  });

  it('detects stale updates older than 7 days', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(isUpdateStale(null, now)).toBe(false);
    expect(isUpdateStale('2026-12-10T12:00:00Z', now)).toBe(false);
    expect(isUpdateStale('2026-12-07T11:59:59Z', now)).toBe(true);
  });

  it('validates Supabase dashboard usage URLs and defaults to PAD org link', () => {
    expect(resolveUsageUrl(null)).toBe(DEFAULT_PAD_USAGE_URL);
    expect(resolveUsageUrl('https://evil.example.com')).toBe(DEFAULT_PAD_USAGE_URL);
    expect(validateUsageUrl('').valid).toBe(true);
    expect(validateUsageUrl('').normalized).toBe(DEFAULT_PAD_USAGE_URL);
    expect(validateUsageUrl('https://supabase.com/dashboard/org/auujbhjfmezingdykich').valid).toBe(true);
    expect(validateUsageUrl('https://example.com/usage').valid).toBe(false);
  });
});
