export function splitCountdown(until, now = Date.now()) {
  const deadline = typeof until === 'string' ? Date.parse(until) : NaN;
  if (!Number.isFinite(deadline) || !Number.isFinite(now)) return null;
  const totalSeconds = Math.max(0, Math.floor((deadline - now) / 1000));
  return {
    days:Math.floor(totalSeconds / 86400),
    hours:Math.floor(totalSeconds / 3600) % 24,
    minutes:Math.floor(totalSeconds / 60) % 60,
    seconds:totalSeconds % 60,
    totalSeconds,
  };
}
