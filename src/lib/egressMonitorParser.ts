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
export type EgressSaveSource = 'Pasted text' | 'Manual save';

export interface CompactMetricItem {
  key: EgressMetricKey;
  used: number;
  limit: number;
  unit: EgressMetricUnit;
}

export interface CloudEgressSnapshot {
  savedAt: string;
  source: EgressSaveSource;
  metrics: CompactMetricItem[];
}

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
  cycleDateError?: string;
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
  /** Exact lowercase labels accepted (never substring-matched). */
  exactLabels: string[];
}

export const METRIC_DEFINITIONS: MetricDefinition[] = [
  {
    key: 'egress',
    label: 'Egress',
    defaultLimit: 5,
    defaultUnit: 'GB',
    exactLabels: ['egress'],
  },
  {
    key: 'database_size',
    label: 'Database size',
    defaultLimit: 500,
    defaultUnit: 'MB',
    exactLabels: ['database size'],
  },
  {
    key: 'mau',
    label: 'Monthly active users',
    defaultLimit: 50000,
    defaultUnit: 'count',
    exactLabels: ['monthly active users'],
  },
  {
    key: 'file_storage',
    label: 'File storage',
    defaultLimit: 1,
    defaultUnit: 'GB',
    exactLabels: ['storage size', 'file storage'],
  },
  {
    key: 'log_ingestion',
    label: 'Log Ingestion',
    defaultLimit: 1,
    defaultUnit: 'GB',
    exactLabels: ['log ingestion'],
  },
  {
    key: 'log_query',
    label: 'Log Query',
    defaultLimit: 100,
    defaultUnit: 'GB',
    exactLabels: ['log query'],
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
  if (pct > 0 && pct < 0.1) {
    return '<0.1%';
  }
  return `${pct.toFixed(1)}%`;
}

/**
 * Formats GB values:
 * - 0 -> '0' (or '0.00' when forceTwoDecimals)
 * - 0 < val < 0.01 -> 3 decimals (e.g. 0.003 -> '0.003'), never '0.00' or '0'
 * - val >= 0.01 -> 2 decimals for fractional or < 10 values (e.g. 0.01 -> '0.01')
 */
export function formatGbValue(val: number, forceTwoDecimals = false): string {
  if (!Number.isFinite(val) || val <= 0) {
    return forceTwoDecimals ? '0.00' : '0';
  }
  if (val < 0.01) {
    const fixed3 = val.toFixed(3);
    return Number(fixed3) === 0 ? '<0.001' : fixed3;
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
    if (val < 0.01) {
      const fixed3 = val.toFixed(3);
      return Number(fixed3) === 0 ? '<0.001' : fixed3;
    }
    return val.toFixed(2);
  }
  // GB: 3 decimals when 0 < val < 0.01; 2 decimals for >= 0.01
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

function parseIsoDateParts(
  dateStr?: string | null
): { year: number; month: number; day: number } | null {
  if (!dateStr) return null;
  const m = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function parseIsoDateLocal(dateStr?: string | null): Date | null {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return null;
  const d = new Date(parts.year, parts.month - 1, parts.day);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/**
 * Formats YYYY-MM-DD as MM/DD/YYYY using local date parts (zero timezone shift).
 */
export function formatCycleDate(dateStr?: string | null): string | null {
  const parts = parseIsoDateParts(dateStr);
  if (!parts) return null;
  const mm = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${mm}/${dd}/${parts.year}`;
}

export function formatCycleRange(
  cycleStart?: string | null,
  cycleEnd?: string | null
): string | null {
  const s = formatCycleDate(cycleStart);
  const e = formatCycleDate(cycleEnd);
  if (!s || !e) return null;
  return `${s} – ${e}`;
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
  // Replace [Label](https://...) with Label (trimmed inside)
  return line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}

function normalizeLabelText(raw: string): string {
  return raw
    .trim()
    .replace(/^[-*•]+\s*/, '')
    .replace(/\s*[:–—-]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseNumericToken(token: string): number {
  const cleaned = token.replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function roundClean(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function convertToUnit(
  value: number,
  fromUnit: string | undefined,
  targetUnit: EgressMetricUnit,
  gbToMbFactor = 1024
): number {
  if (!fromUnit || targetUnit === 'count') return value;
  const from = fromUnit.toUpperCase();
  if (from === targetUnit) return value;

  if (targetUnit === 'GB') {
    if (from === 'MB') return value / gbToMbFactor;
    if (from === 'KB') return value / (gbToMbFactor * 1024);
    if (from === 'B' || from === 'BYTES') return value / (gbToMbFactor * 1024 * 1024);
    if (from === 'TB') return value * gbToMbFactor;
  }

  if (targetUnit === 'MB') {
    if (from === 'GB') return value * gbToMbFactor;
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

  const effectiveUsedUnit =
    rawUsedUnit || rawLimitUnit || (def.defaultUnit === 'count' ? undefined : def.defaultUnit);
  const effectiveLimitUnit =
    rawLimitUnit || rawUsedUnit || (def.defaultUnit === 'count' ? undefined : def.defaultUnit);

  // Database size from Usage page is given in GB (e.g. 0.048 / 0.5 GB) -> convert to MB (48 / 500 MB) using decimal 1000
  if (
    def.key === 'database_size' &&
    effectiveLimitUnit === 'GB' &&
    rawLimit <= 1
  ) {
    const usedMb = roundClean(convertToUnit(rawUsed, effectiveUsedUnit, 'MB', 1000));
    const limitMb = roundClean(convertToUnit(rawLimit, effectiveLimitUnit, 'MB', 1000));
    return {
      key: def.key,
      label: def.label,
      used: usedMb,
      limit: limitMb,
      unit: 'MB',
      percent: calculatePercent(usedMb, limitMb),
    };
  }

  let finalUnit: EgressMetricUnit = def.defaultUnit;
  if (def.defaultUnit !== 'count') {
    if (rawLimitUnit === 'GB' || rawLimitUnit === 'MB') {
      finalUnit = rawLimitUnit;
    } else if (rawUsedUnit === 'GB' || rawUsedUnit === 'MB') {
      finalUnit = rawUsedUnit;
    }
  }

  const used = roundClean(convertToUnit(rawUsed, effectiveUsedUnit, finalUnit));
  const limit = roundClean(convertToUnit(rawLimit, effectiveLimitUnit, finalUnit));

  return {
    key: def.key,
    label: def.label,
    used,
    limit,
    unit: finalUnit,
    percent: calculatePercent(used, limit),
  };
}

function matchExactMetricDefinition(line: string): {
  def: MetricDefinition;
  remainder: string;
} | null {
  const pairMatch = line.match(PAIR_REGEX);
  const labelSegment = pairMatch && pairMatch.index !== undefined
    ? line.slice(0, pairMatch.index)
    : line;
  const remainder = pairMatch && pairMatch.index !== undefined
    ? line.slice(pairMatch.index)
    : '';

  const normalized = normalizeLabelText(labelSegment);
  if (!normalized) return null;

  for (const def of METRIC_DEFINITIONS) {
    if (def.exactLabels.includes(normalized)) {
      return { def, remainder };
    }
  }
  return null;
}

function isAnyKnownLabelLine(line: string): boolean {
  const pairMatch = line.match(PAIR_REGEX);
  if (pairMatch) return false;
  const normalized = normalizeLabelText(line);
  if (!normalized) return false;
  return METRIC_DEFINITIONS.some((def) => def.exactLabels.includes(normalized));
}

function toIsoDate(year: number, month: number, day: number): string | undefined {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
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

interface LooseDateParts {
  year?: number;
  month: number;
  day: number;
}

function parseLooseDateParts(raw: string): LooseDateParts | null {
  const s = raw.trim();

  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  }

  // MM/DD/YYYY
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    return { year: Number(slash[3]), month: Number(slash[1]), day: Number(slash[2]) };
  }

  // DD Mon YYYY or DD Month YYYY (with optional comma)
  const dayFirstWithYear = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})$/);
  if (dayFirstWithYear) {
    const m = MONTH_MAP[dayFirstWithYear[2].toLowerCase()];
    if (m) return { year: Number(dayFirstWithYear[3]), month: m, day: Number(dayFirstWithYear[1]) };
  }

  // DD Mon (no year)
  const dayFirstNoYear = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})$/);
  if (dayFirstNoYear) {
    const m = MONTH_MAP[dayFirstNoYear[2].toLowerCase()];
    if (m) return { month: m, day: Number(dayFirstNoYear[1]) };
  }

  // Mon DD, YYYY or Month DD, YYYY
  const monthFirstWithYear = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (monthFirstWithYear) {
    const m = MONTH_MAP[monthFirstWithYear[1].toLowerCase()];
    if (m) {
      return {
        year: Number(monthFirstWithYear[3]),
        month: m,
        day: Number(monthFirstWithYear[2]),
      };
    }
  }

  // Mon DD (no year)
  const monthFirstNoYear = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2})$/);
  if (monthFirstNoYear) {
    const m = MONTH_MAP[monthFirstNoYear[1].toLowerCase()];
    if (m) return { month: m, day: Number(monthFirstNoYear[2]) };
  }

  return null;
}

const SINGLE_DATE_PATTERN =
  '(?:\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}\\/\\d{1,2}\\/\\d{4}|\\d{1,2}\\s+[A-Za-z]{3,9}(?:,?\\s+\\d{4})?|[A-Za-z]{3,9}\\s+\\d{1,2}(?:,?\\s+\\d{4})?)';

const RANGE_LINE_REGEX = new RegExp(
  `^(?:(?:billing\\s+(?:cycle|period)|current\\s+billing\\s+cycle)\\s*[:\\-]?\\s*)?(${SINGLE_DATE_PATTERN})\\s*(?:-|–|—|\\bto\\b)\\s*(${SINGLE_DATE_PATTERN})$`,
  'i'
);

function extractBillingPeriodFromLines(lines: string[]): {
  cycleStart?: string;
  cycleEnd?: string;
  cycleDateError?: string;
} {
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const match = line.match(RANGE_LINE_REGEX);
    if (!match) continue;

    const startParts = parseLooseDateParts(match[1]);
    const endParts = parseLooseDateParts(match[2]);
    if (!startParts || !endParts) continue;

    // Require at least the end date to have a year
    if (!endParts.year) continue;
    const endYear = endParts.year;

    let startYear = startParts.year;
    if (!startYear) {
      // Cross-year inference when first date omits year (e.g. "Dec 4 - Jan 4, 2027")
      startYear =
        startParts.month > endParts.month ||
        (startParts.month === endParts.month && startParts.day > endParts.day)
          ? endYear - 1
          : endYear;
    }

    const cycleStart = toIsoDate(startYear, startParts.month, startParts.day);
    const cycleEnd = toIsoDate(endYear, endParts.month, endParts.day);
    if (!cycleStart || !cycleEnd) continue;

    const startDate = parseIsoDateLocal(cycleStart);
    const endDate = parseIsoDateLocal(cycleEnd);
    if (!startDate || !endDate) continue;

    if (endDate.getTime() < startDate.getTime()) {
      return {
        cycleDateError:
          'Billing period end date is before start date — kept saved dates.',
      };
    }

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
    const matched = matchExactMetricDefinition(line);
    if (!matched) continue;

    const { def, remainder } = matched;
    if (metrics[def.key]) continue;

    // 1. Same-line value (e.g. "Egress: 0 / 5 GB" or "[Egress](...) 0.42 / 5 GB")
    if (remainder) {
      const sameLineParsed = extractPairFromText(remainder, def);
      if (sameLineParsed) {
        metrics[def.key] = sameLineParsed;
        continue;
      }
    }

    // 2. Multi-line value on the next 1-2 lines (Usage page format: label line followed by value line)
    for (let offset = 1; offset <= 2 && i + offset < normalizedLines.length; offset++) {
      const nextLine = normalizedLines[i + offset];
      if (isAnyKnownLabelLine(nextLine)) break;

      const nextParsed = extractPairFromText(nextLine, def);
      if (nextParsed) {
        metrics[def.key] = nextParsed;
        break;
      }
    }
  }

  const foundKeys = METRIC_ORDER.filter((k) => Boolean(metrics[k]));
  const missingKeys = METRIC_ORDER.filter((k) => !metrics[k]);
  const missingLabels = missingKeys.map(
    (k) => METRIC_DEFINITIONS.find((d) => d.key === k)?.label ?? k
  );

  const { cycleStart, cycleEnd, cycleDateError } =
    extractBillingPeriodFromLines(normalizedLines);

  return {
    metrics,
    foundKeys,
    missingKeys,
    missingLabels,
    cycleStart,
    cycleEnd,
    cycleDateError,
  };
}

/**
 * Pure helper controlling whether "Parse & Auto-Fill" is enabled.
 */
export function canParseEgressText(text: string, busy: boolean): boolean {
  if (busy) return false;
  if (typeof text !== 'string') return false;
  return text.trim().length > 0;
}

const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp|heic|heif|avif|svg)$/i;

export function isLikelyImageFile(file: { type?: string; name?: string } | null | undefined): boolean {
  if (!file) return false;
  if (file.type && file.type.toLowerCase().startsWith('image/')) return true;
  if (!file.type && file.name && IMAGE_EXTENSIONS.test(file.name.trim())) return true;
  return false;
}

/**
 * Serializes an EgressSnapshot into the compact JSON shape stored in egress_monitor.snapshot.
 */
export function serializeCloudSnapshot(
  snapshot: EgressSnapshot,
  source: EgressSaveSource = 'Pasted text'
): CloudEgressSnapshot {
  return {
    savedAt: snapshot.importedAt,
    source,
    metrics: METRIC_ORDER.map((key) => {
      const m = snapshot.metrics[key];
      const def = METRIC_DEFINITIONS.find((d) => d.key === key)!;
      return {
        key,
        used: Number.isFinite(m?.used) ? m.used : 0,
        limit: Number.isFinite(m?.limit) ? m.limit : def.defaultLimit,
        unit: m?.unit || def.defaultUnit,
      };
    }),
  };
}

/**
 * Rehydrates an EgressSnapshot from the compact JSON stored in egress_monitor.snapshot.
 */
export function deserializeCloudSnapshot(raw: unknown): EgressSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  if (typeof obj.savedAt !== 'string' || !Array.isArray(obj.metrics)) return null;

  const base = createEmptyMetrics();
  let foundCount = 0;

  for (const item of obj.metrics) {
    if (!item || typeof item !== 'object') continue;
    const key = item.key as EgressMetricKey;
    const def = METRIC_DEFINITIONS.find((d) => d.key === key);
    if (!def) continue;

    const used = Number(item.used);
    const limit = Number(item.limit);
    const unit: EgressMetricUnit =
      item.unit === 'GB' || item.unit === 'MB' || item.unit === 'count'
        ? item.unit
        : def.defaultUnit;

    const safeUsed = Number.isFinite(used) && used >= 0 ? used : 0;
    const safeLimit = Number.isFinite(limit) && limit >= 0 ? limit : def.defaultLimit;

    base[key] = {
      key,
      label: def.label,
      used: safeUsed,
      limit: safeLimit,
      unit,
      percent: calculatePercent(safeUsed, safeLimit),
    };
    foundCount++;
  }

  if (foundCount === 0) return null;

  return {
    metrics: base,
    importedAt: obj.savedAt,
    foundCount,
    missingLabels: [],
  };
}

/**
 * Picks the newest snapshot between Supabase cloud snapshot and local browser snapshot by savedAt/importedAt.
 */
export function pickNewestSnapshot(
  cloudSnapshot: EgressSnapshot | null,
  localSnapshot: EgressSnapshot | null
): EgressSnapshot | null {
  if (!cloudSnapshot && !localSnapshot) return null;
  if (!cloudSnapshot) return localSnapshot;
  if (!localSnapshot) return cloudSnapshot;

  const cloudTs = Date.parse(cloudSnapshot.importedAt);
  const localTs = Date.parse(localSnapshot.importedAt);

  if (Number.isNaN(cloudTs) && Number.isNaN(localTs)) return localSnapshot;
  if (Number.isNaN(cloudTs)) return localSnapshot;
  if (Number.isNaN(localTs)) return cloudSnapshot;

  return cloudTs >= localTs ? cloudSnapshot : localSnapshot;
}

export interface ResetEgressPayload {
  plan_limit_gb: number;
  used_gb: number;
  est_used_mb: number;
  cycle_start: string | null;
  cycle_end: string | null;
  usage_url: string;
  snapshot?: null;
}

/**
 * Builds the single-upsert reset payload for Clear All (when Supabase reset is checked),
 * preserving plan_limit_gb, cycle_start, cycle_end, and usage_url.
 */
export function buildResetEgressPayload(params: {
  planLimitGb: number;
  cycleStart: string | null;
  cycleEnd: string | null;
  usageUrl: string | null;
  omitSnapshot?: boolean;
}): ResetEgressPayload {
  const payload: ResetEgressPayload = {
    plan_limit_gb:
      Number.isFinite(params.planLimitGb) && params.planLimitGb > 0 ? params.planLimitGb : 5,
    used_gb: 0,
    est_used_mb: 0,
    cycle_start: params.cycleStart || null,
    cycle_end: params.cycleEnd || null,
    usage_url: resolveUsageUrl(params.usageUrl),
  };
  if (!params.omitSnapshot) {
    payload.snapshot = null;
  }
  return payload;
}
