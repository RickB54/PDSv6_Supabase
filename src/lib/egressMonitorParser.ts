export const DEFAULT_PAD_USAGE_URL =
  'https://supabase.com/dashboard/org/auujbhjfmezingdykich';

export const ALLOWED_USAGE_URL_PREFIX = 'https://supabase.com/dashboard/';
export const EGRESS_ADMIN_EMAIL = 'rberube54@gmail.com';

export const EGRESS_SNAPSHOT_STORAGE_KEY = 'pad_egress_snapshot';
export const EGRESS_SCREENSHOT_STORAGE_KEY = 'pad_egress_shot';
export const EGRESS_UPDATED_EVENT = 'pad-egress-updated';

export type EgressMetricKey =
  | 'egress'
  | 'database_size'
  | 'mau'
  | 'file_storage'
  | 'log_ingestion'
  | 'log_query';

export type EgressMetricUnit = 'GB' | 'MB' | 'count';
export type ThresholdLevel = 'green' | 'yellow' | 'orange' | 'red';

export interface ParsedMetric {
  key: EgressMetricKey;
  label: string;
  used: number;
  limit: number;
  unit: EgressMetricUnit;
  percent: number;
}

export interface EgressSnapshot {
  metrics: Record<EgressMetricKey, ParsedMetric>;
  importedAt: string;
  foundCount: number;
  missingLabels: string[];
}

export interface ParseUsageResult {
  metrics: Partial<Record<EgressMetricKey, ParsedMetric>>;
  foundKeys: EgressMetricKey[];
  missingKeys: EgressMetricKey[];
  missingLabels: string[];
  cycleStart?: string;
  cycleEnd?: string;
}

export interface CycleStats {
  daysLeft: number | null;
  daysElapsed: number | null;
  totalDays: number | null;
  projectedGb: number | null;
}

export interface MetricDefinition {
  key: EgressMetricKey;
  label: string;
  defaultLimit: number;
  defaultUnit: EgressMetricUnit;
  aliases: RegExp[];
}

export const METRIC_DEFINITIONS: MetricDefinition[] = [
  {
    key: 'egress',
    label: 'Egress',
    defaultLimit: 5,
    defaultUnit: 'GB',
    aliases: [
      /^(?:total\s+)?egress$/i,
      /\begress\b/i,
    ],
  },
  {
    key: 'database_size',
    label: 'Database size',
    defaultLimit: 500,
    defaultUnit: 'MB',
    aliases: [
      /^database\s+size$/i,
      /\bdatabase\s+size\b/i,
    ],
  },
  {
    key: 'mau',
    label: 'Monthly active users',
    defaultLimit: 50000,
    defaultUnit: 'count',
    aliases: [
      /^monthly\s+active\s+users$/i,
      /\bmonthly\s+active\s+users\b/i,
      /\bmau\b/i,
    ],
  },
  {
    key: 'file_storage',
    label: 'File storage',
    defaultLimit: 1,
    defaultUnit: 'GB',
    aliases: [
      /^file\s+storage(?:\s+size)?$/i,
      /\bfile\s+storage\b/i,
      /\bstorage\s+size\b/i,
    ],
  },
  {
    key: 'log_ingestion',
    label: 'Log Ingestion',
    defaultLimit: 1,
    defaultUnit: 'GB',
    aliases: [
      /^log\s+ingestion$/i,
      /\blog\s+ingestion\b/i,
    ],
  },
  {
    key: 'log_query',
    label: 'Log Query',
    defaultLimit: 100,
    defaultUnit: 'GB',
    aliases: [
      /^log\s+query$/i,
      /\blog\s+query\b/i,
    ],
  },
];

export const METRIC_ORDER: EgressMetricKey[] = [
  'egress',
  'database_size',
  'mau',
  'file_storage',
  'log_ingestion',
  'log_query',
];

export function createEmptyMetrics(): Record<EgressMetricKey, ParsedMetric> {
  const result = {} as Record<EgressMetricKey, ParsedMetric>;
  for (const def of METRIC_DEFINITIONS) {
    result[def.key] = {
      key: def.key,
      label: def.label,
      used: 0,
      limit: def.defaultLimit,
      unit: def.defaultUnit,
      percent: 0,
    };
  }
  return result;
}

export function validateUsageUrl(input: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) {
    return { valid: true, normalized: DEFAULT_PAD_USAGE_URL };
  }
  if (!trimmed.startsWith(ALLOWED_USAGE_URL_PREFIX)) {
    return {
      valid: false,
      normalized: trimmed,
      error: `Usage page link must start with ${ALLOWED_USAGE_URL_PREFIX}`,
    };
  }
  return { valid: true, normalized: trimmed };
}

export function resolveUsageUrl(savedUrl?: string | null): string {
  const trimmed = String(savedUrl ?? '').trim();
  if (trimmed.startsWith(ALLOWED_USAGE_URL_PREFIX)) {
    return trimmed;
  }
  return DEFAULT_PAD_USAGE_URL;
}

export function calculatePercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || used <= 0 || limit <= 0) {
    return 0;
  }
  return (used / limit) * 100;
}

export function formatPercent(used: number, limit: number): string {
  const pct = calculatePercent(used, limit);
  return `${pct.toFixed(1)}%`;
}

/**
 * Formats GB values so small values like 0.01 always show 2 decimals
 * and are never rounded down to 0.0.
 */
export function formatGbValue(val: number, forceTwoDecimals = false): string {
  if (!Number.isFinite(val) || val <= 0) {
    return forceTwoDecimals ? '0.00' : '0';
  }
  if (forceTwoDecimals || val < 10 || !Number.isInteger(val)) {
    return val.toFixed(2);
  }
  return val.toLocaleString('en-US');
}

export function formatLimitValue(val: number, unit: EgressMetricUnit): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (unit === 'count') {
    return Math.round(val).toLocaleString('en-US');
  }
  if (Number.isInteger(val)) {
    return val.toLocaleString('en-US');
  }
  return val.toFixed(2);
}

export function formatMetricUsedValue(val: number, unit: EgressMetricUnit): string {
  if (!Number.isFinite(val) || val <= 0) {
    return '0';
  }
  if (unit === 'count') {
    return Math.round(val).toLocaleString('en-US');
  }
  if (unit === 'MB') {
    if (Number.isInteger(val)) {
      return val.toLocaleString('en-US');
    }
    return val.toFixed(2);
  }
  // GB: always 2 decimals for small or fractional values so 0.01 never rounds to 0.0
  return formatGbValue(val, val < 10);
}

export function formatMetricPair(metric: ParsedMetric): string {
  const usedStr = formatMetricUsedValue(metric.used, metric.unit);
  const limitStr = formatLimitValue(metric.limit, metric.unit);
  if (metric.unit === 'count') {
    return `${usedStr} / ${limitStr}`;
  }
  return `${usedStr} / ${limitStr} ${metric.unit}`;
}

export function getThresholdLevel(percent: number): ThresholdLevel {
  if (!Number.isFinite(percent) || percent < 70) return 'green';
  if (percent < 85) return 'yellow';
  if (percent < 95) return 'orange';
  return 'red';
}

export function getThresholdStyles(level: ThresholdLevel): {
  bar: string;
  text: string;
  dot: string;
} {
  switch (level) {
    case 'red':
      return {
        bar: 'bg-red-500',
        text: 'text-red-400',
        dot: 'bg-red-500',
      };
    case 'orange':
      return {
        bar: 'bg-orange-500',
        text: 'text-orange-400',
        dot: 'bg-orange-500',
      };
    case 'yellow':
      return {
        bar: 'bg-yellow-400',
        text: 'text-yellow-400',
        dot: 'bg-yellow-400',
      };
    case 'green':
    default:
      return {
        bar: 'bg-emerald-500',
        text: 'text-emerald-400',
        dot: 'bg-emerald-500',
      };
  }
}

function parseIsoDateLocal(dateStr?: string | null): Date | null {
  if (!dateStr) return null;
  const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = new Date(year, month, day);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function calculateCycleStats(
  usedGb: number,
  cycleStart?: string | null,
  cycleEnd?: string | null,
  now: Date = new Date()
): CycleStats {
  const start = parseIsoDateLocal(cycleStart);
  const end = parseIsoDateLocal(cycleEnd);
  if (!start || !end || end.getTime() < start.getTime()) {
    return {
      daysLeft: null,
      daysElapsed: null,
      totalDays: null,
      projectedGb: null,
    };
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1);
  const rawDaysLeft = Math.round((end.getTime() - today.getTime()) / MS_PER_DAY);
  const daysLeft = Math.max(0, rawDaysLeft);

  const rawElapsed = Math.round((today.getTime() - start.getTime()) / MS_PER_DAY) + 1;
  const daysElapsed = Math.min(totalDays, Math.max(1, rawElapsed));

  const safeUsed = Number.isFinite(usedGb) && usedGb > 0 ? usedGb : 0;
  const projectedGb = safeUsed > 0 ? (safeUsed / daysElapsed) * totalDays : 0;

  return {
    daysLeft,
    daysElapsed,
    totalDays,
    projectedGb,
  };
}

export function isUpdateStale(updatedAt?: string | null, now: Date = new Date()): boolean {
  if (!updatedAt) return false;
  const ts = new Date(updatedAt).getTime();
  if (Number.isNaN(ts)) return false;
  return now.getTime() - ts > 7 * MS_PER_DAY;
}

export function formatLastUpdated(updatedAt?: string | null): string {
  if (!updatedAt) return 'Never';
  const d = new Date(updatedAt);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString('en-US', {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

function stripMarkdownLinks(line: string): string {
  // Replace [Label](https://...) with Label
  return line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}

function parseNumericToken(token: string): number {
  const cleaned = token.replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function convertToUnit(
  value: number,
  fromUnit: string | undefined,
  targetUnit: EgressMetricUnit
): number {
  if (!fromUnit || targetUnit === 'count') return value;
  const from = fromUnit.toUpperCase();
  if (from === targetUnit) return value;

  if (targetUnit === 'GB') {
    if (from === 'MB') return value / 1024;
    if (from === 'KB') return value / (1024 * 1024);
    if (from === 'B' || from === 'BYTES') return value / (1024 * 1024 * 1024);
    if (from === 'TB') return value * 1024;
  }

  if (targetUnit === 'MB') {
    if (from === 'GB') return value * 1024;
    if (from === 'KB') return value / 1024;
    if (from === 'B' || from === 'BYTES') return value / (1024 * 1024);
  }

  return value;
}

const PAIR_REGEX =
  /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(TB|GB|MB|KB|B)?\s*(?:\/|of)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(TB|GB|MB|KB|B)?/i;

function extractPairFromText(
  text: string,
  def: MetricDefinition
): ParsedMetric | null {
  const match = text.match(PAIR_REGEX);
  if (!match) return null;

  const rawUsed = parseNumericToken(match[1]);
  const rawUsedUnit = match[2]?.toUpperCase();
  const rawLimit = parseNumericToken(match[3]);
  const rawLimitUnit = match[4]?.toUpperCase();

  if (Number.isNaN(rawUsed) || Number.isNaN(rawLimit)) return null;

  let finalUnit: EgressMetricUnit = def.defaultUnit;
  if (def.defaultUnit !== 'count') {
    if (rawLimitUnit === 'GB' || rawLimitUnit === 'MB') {
      finalUnit = rawLimitUnit;
    } else if (rawUsedUnit === 'GB' || rawUsedUnit === 'MB') {
      finalUnit = rawUsedUnit;
    }
  }

  const effectiveUsedUnit = rawUsedUnit || rawLimitUnit || (finalUnit === 'count' ? undefined : finalUnit);
  const effectiveLimitUnit = rawLimitUnit || rawUsedUnit || (finalUnit === 'count' ? undefined : finalUnit);

  const used = convertToUnit(rawUsed, effectiveUsedUnit, finalUnit);
  const limit = convertToUnit(rawLimit, effectiveLimitUnit, finalUnit);

  return {
    key: def.key,
    label: def.label,
    used,
    limit,
    unit: finalUnit,
    percent: calculatePercent(used, limit),
  };
}

function toIsoDate(year: number, month: number, day: number): string | undefined {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

function parseSingleLooseDate(raw: string): string | undefined {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) return toIsoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));

  const named = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (named) {
    const m = MONTH_MAP[named[1].toLowerCase()];
    if (m) return toIsoDate(Number(named[3]), m, Number(named[2]));
  }

  return undefined;
}

function extractCycleDates(text: string): { cycleStart?: string; cycleEnd?: string } {
  const dateToken =
    '(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}\\/\\d{1,2}\\/\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4})';
  const rangeRegex = new RegExp(
    `(${dateToken})\\s*(?:-|–|—|to)\\s*(${dateToken})`,
    'i'
  );
  const match = text.match(rangeRegex);
  if (!match) return {};
  const cycleStart = parseSingleLooseDate(match[1]);
  const cycleEnd = parseSingleLooseDate(match[2]);
  if (cycleStart && cycleEnd) {
    return { cycleStart, cycleEnd };
  }
  return {};
}

export function parseSupabaseFreePlanUsage(rawText: string): ParseUsageResult {
  const normalizedLines = String(rawText ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => stripMarkdownLinks(line).replace(/\*\*|__/g, '').trim())
    .filter((line) => line.length > 0);

  const metrics: Partial<Record<EgressMetricKey, ParsedMetric>> = {};

  for (let i = 0; i < normalizedLines.length; i++) {
    const line = normalizedLines[i];
    for (const def of METRIC_DEFINITIONS) {
      if (metrics[def.key]) continue;

      const matchesAlias = def.aliases.some((re) => re.test(line));
      if (!matchesAlias) continue;

      // 1. Try the same line (after stripping the label itself if possible)
      const sameLineParsed = extractPairFromText(line, def);
      if (sameLineParsed) {
        metrics[def.key] = sameLineParsed;
        break;
      }

      // 2. Look ahead up to 2 lines (handles multi-line Supabase cards)
      for (let offset = 1; offset <= 2 && i + offset < normalizedLines.length; offset++) {
        const nextLine = normalizedLines[i + offset];
        // Stop lookahead if the next line is clearly another metric label
        const hitsOtherMetric = METRIC_DEFINITIONS.some(
          (other) => other.key !== def.key && other.aliases.some((re) => re.test(nextLine))
        );
        if (hitsOtherMetric) break;

        const nextParsed = extractPairFromText(nextLine, def);
        if (nextParsed) {
          metrics[def.key] = nextParsed;
          break;
        }
      }
      if (metrics[def.key]) break;
    }
  }

  const foundKeys = METRIC_ORDER.filter((k) => Boolean(metrics[k]));
  const missingKeys = METRIC_ORDER.filter((k) => !metrics[k]);
  const missingLabels = missingKeys.map(
    (k) => METRIC_DEFINITIONS.find((d) => d.key === k)?.label ?? k
  );

  const { cycleStart, cycleEnd } = extractCycleDates(normalizedLines.join('\n'));

  return {
    metrics,
    foundKeys,
    missingKeys,
    missingLabels,
    cycleStart,
    cycleEnd,
  };
}
