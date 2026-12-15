import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Database,
  ExternalLink,
  HelpCircle,
  Image as ImageIcon,
  Save,
  Trash2,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useDemoMode } from '@/contexts/DemoContext';
import {
  DEFAULT_PAD_USAGE_URL,
  EgressSnapshot,
  calculateCycleStats,
  calculatePercent,
  createEmptyMetrics,
  formatCycleRange,
  formatGbValue,
  formatLastUpdated,
  formatLimitValue,
  formatPercent,
  getThresholdLevel,
  getThresholdStyles,
  isUpdateStale,
  parseSupabaseFreePlanUsage,
  resolveUsageUrl,
  validateUsageUrl,
} from '@/lib/egressMonitorParser';
import { compressScreenshotImage } from '@/services/supabase/egressMonitor';
import { getDisplayMetrics, useEgressMonitor } from '@/store/egressMonitorStore';
import { EgressMetricGrid } from '@/components/admin/EgressMetricGrid';

export const SupabaseEgressSettingsPanel: React.FC = () => {
  const { isDemoMode } = useDemoMode();
  const { isAdmin, state, saveSettings, setScreenshot } = useEgressMonitor(isDemoMode);
  const location = useLocation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteStatus, setPasteStatus] = useState<{
    tone: 'info' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const [planLimitInput, setPlanLimitInput] = useState(String(state.planLimitGb));
  const [usedGbInput, setUsedGbInput] = useState(String(state.usedGb));
  const [cycleStartInput, setCycleStartInput] = useState(state.cycleStart);
  const [cycleEndInput, setCycleEndInput] = useState(state.cycleEnd);
  const [usageUrlInput, setUsageUrlInput] = useState(state.usageUrl || DEFAULT_PAD_USAGE_URL);

  const [urlError, setUrlError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [shotError, setShotError] = useState<string | null>(null);

  // Keep form fields synced when store loads or updates externally
  useEffect(() => {
    setPlanLimitInput(String(state.planLimitGb));
    setUsedGbInput(String(state.usedGb));
    setCycleStartInput(state.cycleStart || '');
    setCycleEndInput(state.cycleEnd || '');
    setUsageUrlInput(state.usageUrl || DEFAULT_PAD_USAGE_URL);
  }, [
    state.planLimitGb,
    state.usedGb,
    state.cycleStart,
    state.cycleEnd,
    state.usageUrl,
  ]);

  // Auto-expand and scroll when navigated from Analytics bar
  useEffect(() => {
    if (!isAdmin) return;
    const params = new URLSearchParams(location.search);
    const shouldOpen =
      params.get('section') === 'egress' ||
      location.hash === '#supabase-egress' ||
      Boolean((location.state as any)?.openEgressPanel);

    if (shouldOpen) {
      setIsOpen(true);
      const timer = setTimeout(() => {
        containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [isAdmin, location.search, location.hash, location.state]);

  // Non-admins, employees, customers, logged-out visitors, and Demo Mode: render NOTHING
  if (!isAdmin) {
    return null;
  }

  const effectiveUrl = resolveUsageUrl(usageUrlInput || state.usageUrl);
  const usedNum = Number.isFinite(state.usedGb) ? state.usedGb : 0;
  const limitNum = Number.isFinite(state.planLimitGb) && state.planLimitGb > 0 ? state.planLimitGb : 5;
  const percent = calculatePercent(usedNum, limitNum);
  const percentLabel = formatPercent(usedNum, limitNum);
  const threshold = getThresholdLevel(percent);
  const thresholdStyles = getThresholdStyles(threshold);
  const barWidth = usedNum > 0 ? Math.max(Math.min(percent, 100), 1.5) : 0;

  const cycleStats = calculateCycleStats(usedNum, state.cycleStart, state.cycleEnd);
  const cycleRange = formatCycleRange(state.cycleStart, state.cycleEnd);
  const projectedPct =
    cycleStats.projectedGb !== null ? calculatePercent(cycleStats.projectedGb, limitNum) : 0;
  const projectedStyles = getThresholdStyles(getThresholdLevel(projectedPct));
  const stale = isUpdateStale(state.updatedAt);

  const displayMetrics = getDisplayMetrics(state);

  const handleParseAndAutoFill = async () => {
    if (!pasteText.trim()) return;
    setSaveMessage(null);
    setUrlError(null);

    const parsed = parseSupabaseFreePlanUsage(pasteText);
    if (parsed.foundKeys.length === 0) {
      setPasteStatus({
        tone: 'error',
        message:
          'No recognizable Free plan usage metrics found. Copy the text from Supabase > Organization > Usage and try again.',
      });
      return;
    }

    const existingMetrics = getDisplayMetrics(state);
    const mergedMetrics = {
      ...createEmptyMetrics(),
      ...existingMetrics,
      ...parsed.metrics,
    };

    const nowIso = new Date().toISOString();
    const snapshot: EgressSnapshot = {
      metrics: mergedMetrics,
      importedAt: nowIso,
      foundCount: parsed.foundKeys.length,
      missingLabels: parsed.missingLabels,
    };

    const egressMetric = parsed.metrics.egress;
    const nextLimit = egressMetric && egressMetric.limit > 0 ? egressMetric.limit : limitNum;
    const nextUsed = egressMetric ? egressMetric.used : usedNum;

    // Keep existing billing cycle dates unless the paste explicitly includes a valid cycle range
    const hasValidParsedCycle = Boolean(parsed.cycleStart && parsed.cycleEnd);
    const nextCycleStart = hasValidParsedCycle ? parsed.cycleStart! : cycleStartInput || null;
    const nextCycleEnd = hasValidParsedCycle ? parsed.cycleEnd! : cycleEndInput || null;

    const urlCheck = validateUsageUrl(usageUrlInput);
    const linkToSave = urlCheck.valid ? urlCheck.normalized : DEFAULT_PAD_USAGE_URL;

    setPlanLimitInput(String(nextLimit));
    setUsedGbInput(String(nextUsed));
    if (hasValidParsedCycle) {
      setCycleStartInput(parsed.cycleStart!);
      setCycleEndInput(parsed.cycleEnd!);
    }

    const res = await saveSettings(
      {
        plan_limit_gb: nextLimit,
        used_gb: nextUsed,
        cycle_start: nextCycleStart,
        cycle_end: nextCycleEnd,
        usage_url: linkToSave,
        est_used_mb: state.estUsedMb,
      },
      snapshot
    );

    const timeLabel = formatLastUpdated(nowIso);
    const parsedRangeLabel = hasValidParsedCycle
      ? formatCycleRange(parsed.cycleStart, parsed.cycleEnd)
      : null;
    const missingSuffix =
      parsed.missingLabels.length > 0
        ? ` Missing: ${parsed.missingLabels.join(', ')}.`
        : '';
    const metricCountPhrase =
      parsed.missingLabels.length > 0
        ? `${parsed.foundKeys.length} of 6 plan metrics`
        : '6 plan metrics';

    if (res.error) {
      setPasteStatus({
        tone: 'error',
        message: `Parsed ${parsed.foundKeys.length} metric(s) locally, but cloud save failed: ${res.error}.${missingSuffix}`,
      });
    } else if (parsed.cycleDateError) {
      setPasteStatus({
        tone: 'warning',
        message: `Imported ${metricCountPhrase} and saved (${timeLabel}). ${parsed.cycleDateError}${missingSuffix}`,
      });
    } else if (parsedRangeLabel) {
      setPasteStatus({
        tone: parsed.missingLabels.length > 0 ? 'warning' : 'info',
        message: `Imported ${metricCountPhrase} and billing period ${parsedRangeLabel}, saved (${timeLabel}).${missingSuffix}`,
      });
    } else {
      setPasteStatus({
        tone: parsed.missingLabels.length > 0 ? 'warning' : 'info',
        message: `Imported ${metricCountPhrase} and saved (${timeLabel}). Billing period not found in pasted text — kept saved dates.${missingSuffix}`,
      });
    }
    setPasteText('');
  };

  const handleImageBlob = async (blob: Blob) => {
    setShotError(null);
    try {
      const compressed = await compressScreenshotImage(blob);
      const saved = setScreenshot(compressed);
      if (!saved.ok) {
        setShotError(saved.error || 'Unable to store screenshot locally.');
      }
    } catch {
      setShotError('Could not process the screenshot image.');
    }
  };

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleImageBlob(file);
          return;
        }
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      void handleImageBlob(file);
    }
  };

  const handleSaveManual = async () => {
    setSaveMessage(null);
    setUrlError(null);

    const urlCheck = validateUsageUrl(usageUrlInput);
    if (!urlCheck.valid) {
      setUrlError(urlCheck.error || 'Invalid Supabase dashboard URL.');
      return;
    }

    const parsedLimit = Number(planLimitInput);
    const parsedUsed = Number(usedGbInput);
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 5;
    const safeUsed = Number.isFinite(parsedUsed) && parsedUsed >= 0 ? parsedUsed : 0;

    const res = await saveSettings({
      plan_limit_gb: safeLimit,
      used_gb: safeUsed,
      cycle_start: cycleStartInput || null,
      cycle_end: cycleEndInput || null,
      usage_url: urlCheck.normalized,
      est_used_mb: state.estUsedMb,
    });

    if (res.error) {
      setSaveMessage({ tone: 'error', text: res.error });
    } else {
      setSaveMessage({
        tone: 'success',
        text: `Saved (${formatLastUpdated(res.row?.updated_at || new Date().toISOString())}).`,
      });
    }
  };

  return (
    <div id="supabase-egress" ref={containerRef} className="scroll-mt-24">
      <Card className="bg-gradient-to-br from-zinc-900 to-zinc-950 border-zinc-800 shadow-xl overflow-hidden">
        {/* Header Row */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          onClick={() => setIsOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setIsOpen((v) => !v);
            }
          }}
          className="flex items-center justify-between px-4 sm:px-5 py-3.5 cursor-pointer select-none hover:bg-zinc-900/60 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {isOpen ? (
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
            )}
            <Database className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="text-xs sm:text-sm font-bold uppercase tracking-wider text-sky-400 truncate">
              SUPABASE EGRESS (ADMIN)
            </span>
            {!isOpen && (
              <span className="hidden sm:inline-flex items-center gap-2 ml-2 text-xs text-zinc-400 font-normal">
                <span className="text-zinc-200 font-semibold tabular-nums">
                  {formatGbValue(usedNum, usedNum > 0)} / {formatLimitValue(limitNum, 'GB')} GB ({percentLabel})
                </span>
              </span>
            )}
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="About Supabase Egress Monitor"
                onClick={(e) => e.stopPropagation()}
                className="text-zinc-400 hover:text-zinc-200 p-1 rounded-md transition-colors"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent
              side="left"
              className="max-w-xs bg-zinc-950 border-zinc-800 text-zinc-200 text-xs leading-relaxed p-3"
            >
              Tracks your Supabase Free Plan egress and quota usage. Figures are copied manually from
              your Supabase Organization Usage page and are not live-polled. Pasted screenshots are
              compressed and stored only in this browser&apos;s local storage — they never leave your
              browser or consume Supabase disk/egress.
            </TooltipContent>
          </Tooltip>
        </div>

        {/* Collapsible Body */}
        {isOpen && (
          <CardContent className="pt-2 pb-5 px-4 sm:px-5 space-y-4 border-t border-zinc-800/70">
            {/* Summary Card */}
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Activity className={`w-5 h-5 ${thresholdStyles.text} shrink-0`} />
                  <span className="text-lg sm:text-xl font-bold text-white tabular-nums">
                    {formatGbValue(usedNum, usedNum > 0)} / {formatLimitValue(limitNum, 'GB')} GB ({percentLabel})
                  </span>
                </div>

                <a
                  href={effectiveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-colors"
                >
                  Open Supabase Egress
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {/* Full-width progress bar */}
              <div className="h-2 w-full rounded-full bg-zinc-900/90 overflow-hidden border border-zinc-800/80">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${thresholdStyles.bar}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>

              {/* Three stats row */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-zinc-400">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    Days left in cycle:{' '}
                    <span className="font-semibold text-zinc-100 tabular-nums">
                      {cycleStats.daysLeft !== null ? cycleStats.daysLeft : '—'}
                    </span>
                  </span>
                  <span className="text-zinc-500">•</span>
                  <span>
                    Cycle:{' '}
                    <span className="font-semibold text-zinc-200 tabular-nums">
                      {cycleRange || 'not set'}
                    </span>
                  </span>
                </div>

                <div>
                  Projected end-of-cycle:{' '}
                  <span className={`font-semibold tabular-nums ${cycleStats.projectedGb !== null ? projectedStyles.text : 'text-zinc-300'}`}>
                    {cycleStats.projectedGb !== null
                      ? `${formatGbValue(cycleStats.projectedGb, true)} GB`
                      : '—'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Last updated:{' '}
                    <span className="font-semibold text-zinc-100">
                      {formatLastUpdated(state.updatedAt)}
                    </span>
                  </span>
                  {stale && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                      <AlertTriangle className="w-3 h-3" />
                      Update your egress number
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Paste Card */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <ClipboardPaste className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Quick Paste from Supabase (Text or Screenshot)</span>
                </div>
                <a
                  href={effectiveUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
                >
                  Open Projects &amp; Usage Page
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <Textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                onPaste={handleTextareaPaste}
                rows={3}
                placeholder="Paste the copied 'Free plan usage' text here to auto-fill all 6 metrics — or press Ctrl+V with a screenshot image (stored locally only, 0 Supabase disk/egress)."
                className="bg-zinc-900/90 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 text-xs sm:text-sm focus-visible:ring-sky-500/40"
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={!pasteText.trim() || state.isSaving}
                  onClick={handleParseAndAutoFill}
                  className="bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 text-xs"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 mr-1.5" />
                  Parse &amp; Auto-Fill
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  className="bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-700 text-xs"
                >
                  <ImageIcon className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
                  Attach Screenshot (local only)
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>

              {pasteStatus && (
                <p
                  className={`text-xs font-medium ${
                    pasteStatus.tone === 'error'
                      ? 'text-red-400'
                      : pasteStatus.tone === 'warning'
                      ? 'text-amber-300'
                      : 'text-sky-400'
                  }`}
                >
                  {pasteStatus.message}
                </p>
              )}

              {shotError && <p className="text-xs font-medium text-red-400">{shotError}</p>}

              {state.screenshot && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                    <span>
                      Local screenshot • {formatLastUpdated(state.screenshot.savedAt)} •{' '}
                      <span className="text-zinc-200 font-semibold">{state.screenshot.sizeKb} KB</span>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setScreenshot(null)}
                      className="h-7 px-2 text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5 mr-1" />
                      Delete Screenshot
                    </Button>
                  </div>
                  <img
                    src={state.screenshot.dataUrl}
                    alt="Local Supabase usage screenshot"
                    className="max-h-56 w-auto rounded border border-zinc-800 object-contain"
                  />
                </div>
              )}

              {/* 6 Mini Metric Cards */}
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  LAST PASTED PLAN USAGE (
                  {state.snapshot?.importedAt ? formatLastUpdated(state.snapshot.importedAt) : 'Never'})
                </div>
                <EgressMetricGrid metrics={displayMetrics} />
              </div>
            </div>

            {/* Manual Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="egress-plan-limit" className="text-xs text-zinc-300">
                  Plan allotment (GB)
                </Label>
                <Input
                  id="egress-plan-limit"
                  type="number"
                  step="any"
                  min="0"
                  value={planLimitInput}
                  onChange={(e) => setPlanLimitInput(e.target.value)}
                  className="bg-zinc-950 border-zinc-800 text-zinc-100 h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="egress-current-used" className="text-xs text-zinc-300">
                  Current usage (GB)
                </Label>
                <Input
                  id="egress-current-used"
                  type="number"
                  step="any"
                  min="0"
                  value={usedGbInput}
                  onChange={(e) => setUsedGbInput(e.target.value)}
                  className="bg-zinc-950 border-zinc-800 text-zinc-100 h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="egress-cycle-start" className="text-xs text-zinc-300">
                  Billing cycle start
                </Label>
                <Input
                  id="egress-cycle-start"
                  type="date"
                  value={cycleStartInput}
                  onChange={(e) => setCycleStartInput(e.target.value)}
                  className="bg-zinc-950 border-zinc-800 text-zinc-100 h-9 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="egress-cycle-end" className="text-xs text-zinc-300">
                  Billing cycle end
                </Label>
                <Input
                  id="egress-cycle-end"
                  type="date"
                  value={cycleEndInput}
                  onChange={(e) => setCycleEndInput(e.target.value)}
                  className="bg-zinc-950 border-zinc-800 text-zinc-100 h-9 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="egress-usage-url" className="text-xs text-zinc-300">
                Usage page link (optional)
              </Label>
              <Input
                id="egress-usage-url"
                type="url"
                value={usageUrlInput}
                onChange={(e) => {
                  setUsageUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder={DEFAULT_PAD_USAGE_URL}
                className="bg-zinc-950 border-zinc-800 text-zinc-100 h-9 text-sm"
              />
              {urlError ? (
                <p className="text-xs text-red-400 font-medium">{urlError}</p>
              ) : (
                <p className="text-[11px] text-zinc-500">
                  If the default link doesn&apos;t land on Egress, open Supabase &gt; Organization &gt;
                  Usage, scroll to Egress, copy the address from your browser, and paste it here.
                </p>
              )}
            </div>

            {/* Optional Byte Estimator Toggle Card (Disabled / Unavailable to preserve network layer) */}
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-4 py-3 flex items-center justify-between gap-4 opacity-75">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs sm:text-sm font-semibold text-zinc-200">
                    Track approximate app-side response bytes (optional)
                  </span>
                  <span className="rounded bg-zinc-800 border border-zinc-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                    Unavailable
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500">
                  Estimated from this app only, not official.
                </p>
              </div>
              <Checkbox
                checked={false}
                disabled
                aria-label="Track approximate app-side response bytes (Unavailable)"
                className="border-zinc-700"
              />
            </div>

            {/* Save Button + Inline Feedback */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="button"
                disabled={state.isSaving}
                onClick={handleSaveManual}
                className="bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs sm:text-sm h-9 px-4"
              >
                <Save className="w-4 h-4 mr-2" />
                {state.isSaving ? 'Saving...' : 'Save Egress Settings'}
              </Button>

              {saveMessage && (
                <span
                  className={`text-xs font-medium ${
                    saveMessage.tone === 'error' ? 'text-red-400' : 'text-emerald-400'
                  }`}
                >
                  {saveMessage.text}
                </span>
              )}
            </div>
          </CardContent>
        )}
      </Card>
    </div>
  );
};
