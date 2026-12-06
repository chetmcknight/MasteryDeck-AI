type Usage = {
  trackedSince: string; serverTime: string; resetsAt: string;
  dailyRequests: number; minuteRequests: number; minuteInputTokens: number;
  pendingRequests: number; unreportedTokens: number;
  limits: { dailyRequests: number; minuteRequests: number; minuteInputTokens: number };
};

const compactNumber = (value: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
let pending: Promise<void> | null = null;
export function refreshUsage(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    const status = document.getElementById('usageStatus')!;
    try {
      const response = await fetch('/api/usage', { cache: 'no-store' });
      if (!response.ok) throw new Error('Usage unavailable');
      const data: Usage = await response.json();
      for (const [id, used, limit] of [
        ['daily', data.dailyRequests, data.limits.dailyRequests],
        ['minute', data.minuteRequests, data.limits.minuteRequests],
        ['token', data.minuteInputTokens, data.limits.minuteInputTokens]
      ] as const) {
        const meter = document.getElementById(`${id}Usage`) as HTMLProgressElement;
        meter.max = limit; meter.value = used;
        meter.setAttribute('aria-label', `${used.toLocaleString()} of ${limit.toLocaleString()} used`);
        meter.parentElement!.classList.toggle('near-limit', used / limit >= .8);
        document.getElementById(`${id}UsageValue`)!.textContent = `${id === 'token' ? compactNumber(used) : used.toLocaleString()} / ${id === 'token' ? compactNumber(limit) : limit.toLocaleString()}`;
        document.getElementById(`${id}UsageRemaining`)!.textContent = `${Math.max(0, limit - used).toLocaleString()} remaining${id === 'token' && data.pendingRequests ? ' · awaiting token count' : ''}`;
      }
      const started = new Date(data.trackedSince).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      const reset = new Date(data.resetsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
      status.textContent = `Tracking since ${started}. Daily requests reset at ${reset} Pacific. Updates every 15 seconds.${data.unreportedTokens ? ' Some input token counts were not reported; the token meter is a minimum.' : ''}`;
    } catch {
      status.textContent = 'Usage is temporarily unavailable. Showing the last known reading; no live allowance estimate is available.';
    }
  })().finally(() => { pending = null; });
  return pending;
}

export function startUsageMeter() {
  const menu = document.getElementById('usageMenu') as HTMLDetailsElement;
  document.addEventListener('click', event => { if (!menu.contains(event.target as Node)) menu.open = false; });
  menu.addEventListener('keydown', event => { if (event.key === 'Escape') { menu.open = false; menu.querySelector('summary')!.focus(); } });
  void refreshUsage();
  window.setInterval(() => { if (!document.hidden) void refreshUsage(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshUsage(); });
}
