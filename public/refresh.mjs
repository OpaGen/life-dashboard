// Poll local settings independently of third-party caches and paused browser timers.
export function refreshReason(previous, now) {
  if (new Date(previous).toDateString() !== new Date(now).toDateString()) return 'day';
  return now < previous || now-previous > 15000 ? 'wake' : null;
}

export function weatherAt(data,seconds) {
  const hour=data.hours.filter(h=>h.time<=seconds).at(-1);
  if (!hour || seconds-hour.time>=3600 || hour.code==null) return data.current;
  return {time:hour.time,temperature_2m:hour.temp,weather_code:hour.code,
    apparent_temperature:hour.apparent,wind_speed_10m:hour.wind};
}
