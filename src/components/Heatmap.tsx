import { ALL_SQUARES, type Square } from '../lib/board';
import { getStat, medianLatency, type StatMap } from '../lib/stats';
import './Heatmap.css';

export type HeatmapProps = {
  stats: StatMap;
  /** Latency at or below which a square counts as fluent, in ms. */
  targetMs: number;
  orientation?: 'white' | 'black';
};

/**
 * Per-square median latency, because "82% correct" tells the learner nothing actionable
 * while "g6 and b7 take you three seconds" tells them exactly what to work on.
 */
export default function Heatmap({ stats, targetMs, orientation = 'white' }: HeatmapProps) {
  const squares: Square[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    for (let file = 0; file < 8; file++) squares.push(ALL_SQUARES[rank * 8 + file]);
  }
  const ordered = orientation === 'white' ? squares : squares.reverse();

  return (
    <div className="heatmap" role="img" aria-label="Response time by square">
      {ordered.map((sq) => {
        const stat = getStat(stats, sq);
        const median = medianLatency(stat);
        return (
          <div
            key={sq}
            className="heatmap__cell"
            style={{ background: tone(median, targetMs) }}
            title={median === null ? `${sq}: not yet practised` : `${sq}: ${median} ms`}
          >
            <span className="heatmap__label">{sq}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Unpractised squares read as neutral grey rather than as a failure — an
 * all-red board on day one is discouraging and, more importantly, untrue.
 */
function tone(median: number | null, targetMs: number): string {
  if (median === null) return 'var(--heat-empty, #d8dae0)';
  // 0 at the target or faster, 1 at three times the target.
  const over = Math.max(0, Math.min(1, (median - targetMs) / (targetMs * 2)));
  const hue = 130 - over * 130; // green -> red
  return `hsl(${hue} 62% 45%)`;
}
