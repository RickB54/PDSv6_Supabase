import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
} from 'lucide-react';
import { useDemoMode } from '@/contexts/DemoContext';
import {
  calculateCycleStats,
  calculatePercent,
  formatCycleRange,
  formatGbValue,
  formatLastUpdated,
  formatLimitValue,
  formatPercent,
  getThresholdLevel,
  getThresholdStyles,
  isUpdateStale,
  resolveUsageUrl,
} from '@/lib/egressMonitorParser';
import { getDisplayMetrics, useEgressMonitor } from '@/store/egressMonitorStore';
import { EgressMetricGrid } from '@/components/admin/EgressMetricGrid';

export const SupabaseEgressAnalyticsBar: React.FC = () => {
  const { isDemoMode } = useDemoMode();
  const { isAdmin, state } = useEgressMonitor(isDemoMode);
  const navigate = useNavigate();
  const [isExpanded, setIsExpanded] = useState(false);

  // Non-admins, employees, customers, logged-out visitors, and Demo Mode: render NOTHING
  if (!isAdmin) {
    return null;
  }

  const usedNum = Number.isFinite(state.usedGb) ? state.usedGb : 0;
  const limitNum = Number.isFinite(state.planLimitGb) && state.planLimitGb > 0 ? state.planLimitGb : 5;
  const percent = calculatePercent(usedNum, limitNum);
  const percentLabel = formatPercent(usedNum, limitNum);
  const threshold = getThresholdLevel(percent);
  const thresholdStyles = getThresholdStyles(threshold);
  const barWidth = usedNum > 0 ? Math.max(Math.min(percent, 100), 2) : 0;

  const effectiveUrl = resolveUsageUrl(state.usageUrl);
  const cycleStats = calculateCycleStats(usedNum, state.cycleStart, state.cycleEnd);
  const cycleRange = formatCycleRange(state.cycleStart, state.cycleEnd);
  const projectedPct =
    cycleStats.projectedGb !== null ? calculatePercent(cycleStats.projectedGb, limitNum) : 0;
  const projectedStyles = getThresholdStyles(getThresholdLevel(projectedPct));
  const stale = isUpdateStale(state.updatedAt);
  const displayMetrics = getDisplayMetrics(state);

  const goToEgressSettings = (e: React.MouseEvent) => {
    e.stopPropagation();
    navigate('/settings?section=egress', { state: { openEgressPanel: true } });
  };

  return (
    <div
      data-html2canvas-ignore="true"
      className="print:hidden px-3 sm:px-6 pt-3 pb-1 bg-zinc-950"
    >
      <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/75 shadow-sm overflow-hidden">
        {/* Collapsed Slim Bar */}
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setIsExpanded((v) => !v);
            }
          }}
          className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 cursor-pointer select-none hover:bg-zinc-900 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <Database className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-200 tabular-nums whitespace-nowrap">
              Egress {formatGbValue(usedNum, usedNum > 0)} / {formatLimitValue(limitNum, 'GB')} GB ({percentLabel})
            </span>

            {/* Short color-coded mini progress bar */}
            <div className="w-20 sm:w-28 h-1.5 rounded-full bg-zinc-800 overflow-hidden shrink-0">
              <div
                className={`h-full rounded-full transition-all duration-300 ${thresholdStyles.bar}`}
                style={{ width: `${barWidth}%` }}
              />
            </div>

            {cycleRange ? (
              <span className="text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                Cycle: <span className="text-zinc-200 font-medium">{cycleRange}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={goToEgressSettings}
                className="text-[11px] text-sky-400 hover:text-sky-300 underline underline-offset-2 whitespace-nowrap transition-colors"
              >
                Cycle: not set
              </button>
            )}

            {stale && (
              <span className="hidden md:inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                <AlertTriangle className="w-2.5 h-2.5" />
                Stale
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={goToEgressSettings}
              className="rounded-md border border-zinc-700 bg-zinc-800/90 hover:bg-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-100 transition-colors"
            >
              Update
            </button>
            <a
              href={effectiveUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
            >
              Check usage
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {/* Smooth Expandable Details */}
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="overflow-hidden">
            <div className="px-3 sm:px-4 pb-3.5 pt-2.5 border-t border-zinc-800/80 space-y-3 bg-zinc-950/50">
              <EgressMetricGrid metrics={displayMetrics} />

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-zinc-400 pt-1">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Days left in cycle:{' '}
                    <span className="font-semibold text-zinc-100 tabular-nums">
                      {cycleStats.daysLeft !== null ? cycleStats.daysLeft : '—'}
                    </span>
                  </span>
                  <span>
                    Cycle:{' '}
                    {cycleRange ? (
                      <span className="font-semibold text-zinc-100 tabular-nums">
                        {cycleRange}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={goToEgressSettings}
                        className="font-semibold text-sky-400 hover:text-sky-300 underline underline-offset-2 transition-colors"
                      >
                        not set
                      </button>
                    )}
                  </span>
                  <span>
                    Projected end-of-cycle:{' '}
                    <span
                      className={`font-semibold tabular-nums ${
                        cycleStats.projectedGb !== null ? projectedStyles.text : 'text-zinc-300'
                      }`}
                    >
                      {cycleStats.projectedGb !== null
                        ? `${formatGbValue(cycleStats.projectedGb, true)} GB`
                        : '—'}
                    </span>
                  </span>
                  <span>
                    Last updated:{' '}
                    <span className="font-semibold text-zinc-100">
                      {formatLastUpdated(state.updatedAt)}
                    </span>
                  </span>
                </div>

                <button
                  type="button"
                  onClick={goToEgressSettings}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-sky-300 transition-colors self-start sm:self-auto"
                >
                  Open Supabase Egress in Settings
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
