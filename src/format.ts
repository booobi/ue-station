// Small display helpers. No `vscode` import.

/** "just now", "12m ago", "3h ago", "2d ago", or a date for anything older than a week. */
export function formatAgo(timestamp: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - timestamp) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

/** "45s", "3m 07s", "1h 02m". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

/** `5.7` from an association or a full engine version, for "UE 5.7". */
export function shortEngineVersion(association: string, engineVersion?: string): string | undefined {
  if (/^\d+\.\d+$/.test(association.trim())) return association.trim();
  const m = engineVersion ? /^(\d+\.\d+)/.exec(engineVersion) : null;
  return m ? m[1] : undefined;
}
