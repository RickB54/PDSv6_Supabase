import React from 'react';
import {
  EgressMetricKey,
  METRIC_ORDER,
  ParsedMetric,
  formatMetricPair,
  getThresholdLevel,
  getThresholdStyles,
} from '@/lib/egressMonitorParser';

interface EgressMetricGridProps {
  metrics: Record<EgressMetricKey, ParsedMetric>;
}

export const EgressMetricGrid: React.FC<EgressMetricGridProps> = ({ metrics }) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
      {METRIC_ORDER.map((key) => {
        const metric = metrics[key];
        const pct = Math.max(0, Math.min(100, metric.percent));
        const level = getThresholdLevel(metric.percent);
        const styles = getThresholdStyles(level);
        const barWidth = metric.used > 0 ? Math.max(pct, 2) : 0;

        return (
          <div
            key={key}
            className="rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2.5 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-300 font-medium truncate">{metric.label}</span>
              <span className="text-zinc-100 font-bold tabular-nums whitespace-nowrap">
                {formatMetricPair(metric)}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-zinc-800/90 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${styles.bar}`}
                style={{ width: `${barWidth}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
