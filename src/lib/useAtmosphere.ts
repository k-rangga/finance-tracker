import { useEffect, useState } from 'react';
import {
  ATMOSPHERE_PRESETS,
  resolveAtmosphere,
  type AtmospherePreset,
  type ResolvedAtmosphere,
} from './atmosphere';

type WeatherState = {
  weatherCode: number | null;
  tempC: number | null;
  isDay: boolean | null;
};

const WEATHER_TTL_MS = 15 * 60 * 1000;
let cachedWeather: { at: number; data: WeatherState } | null = null;
let inflightWeather: Promise<WeatherState | null> | null = null;

function fetchWeatherOnce(): Promise<WeatherState | null> {
  if (cachedWeather && Date.now() - cachedWeather.at < WEATHER_TTL_MS) {
    return Promise.resolve(cachedWeather.data);
  }
  if (inflightWeather) return inflightWeather;
  inflightWeather = fetch('/api/weather')
    .then(r => (r.ok ? r.json() : null))
    .then((d: { ok?: boolean; weatherCode?: number | null; tempC?: number | null; isDay?: boolean | null } | null) => {
      if (!d?.ok) return null;
      const data: WeatherState = {
        weatherCode: typeof d.weatherCode === 'number' ? d.weatherCode : null,
        tempC: typeof d.tempC === 'number' ? d.tempC : null,
        isDay: typeof d.isDay === 'boolean' ? d.isDay : null,
      };
      cachedWeather = { at: Date.now(), data };
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightWeather = null;
    });
  return inflightWeather;
}

/**
 * Shared live weather + time-of-day + season atmosphere hook.
 * Caches `/api/weather` for 15 minutes across components and refreshes the local clock every minute.
 */
export function useLiveAtmosphere(initialPreset: AtmospherePreset = 'auto'): {
  atmosphere: ResolvedAtmosphere;
  now: Date;
  preset: AtmospherePreset;
  cyclePreset: () => void;
} {
  const [preset, setPreset] = useState<AtmospherePreset>(initialPreset);
  const [weather, setWeather] = useState<WeatherState>(() => cachedWeather?.data ?? { weatherCode: null, tempC: null, isDay: null });
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    let cancelled = false;
    fetchWeatherOnce().then(data => {
      if (!cancelled && data) setWeather(data);
    });
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const cyclePreset = () => {
    setPreset(cur => ATMOSPHERE_PRESETS[(ATMOSPHERE_PRESETS.indexOf(cur) + 1) % ATMOSPHERE_PRESETS.length] ?? 'auto');
  };

  const atmosphere = resolveAtmosphere({
    date: now,
    weatherCode: weather.weatherCode,
    tempC: weather.tempC,
    isDay: weather.isDay,
    preset,
  });

  return { atmosphere, now, preset, cyclePreset };
}
