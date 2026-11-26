/**
 * Current weather from Open-Meteo (free, no key). Only the city you type in Settings is sent.
 */
import { useEffect, useState } from 'react';

export interface Weather {
  city: string;
  temp: number;
  high: number;
  low: number;
  code: number;
  isDay: boolean;
}

const TTL = 15 * 60_000;
const cache = new Map<string, { at: number; data: Weather | null }>();

async function fetchWeather(city: string): Promise<Weather | null> {
  const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`).then((r) => r.json());
  const place = geo?.results?.[0];
  if (!place) return null;
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto';
  const f = await fetch(url).then((r) => r.json());
  return {
    city: place.name,
    temp: Math.round(f.current.temperature_2m),
    high: Math.round(f.daily.temperature_2m_max[0]),
    low: Math.round(f.daily.temperature_2m_min[0]),
    code: f.current.weather_code,
    isDay: f.current.is_day === 1,
  };
}

export function useWeather(city: string): { weather: Weather | null; loading: boolean } {
  const key = city.trim().toLowerCase();
  const [state, setState] = useState<{ weather: Weather | null; loading: boolean }>(() => ({
    weather: cache.get(key)?.data ?? null,
    loading: !!key && !cache.has(key),
  }));

  useEffect(() => {
    if (!key) {
      setState({ weather: null, loading: false });
      return;
    }
    let live = true;
    const load = () => {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) {
        setState({ weather: hit.data, loading: false });
        return;
      }
      fetchWeather(city)
        .catch(() => null)
        .then((data) => {
          cache.set(key, { at: Date.now(), data });
          if (live) setState({ weather: data, loading: false });
        });
    };
    load();
    const id = window.setInterval(load, TTL);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [key, city]);

  return state;
}

/** WMO weather code → short label and a broad kind for the icon/colour. */
export function describeWeather(code: number): { label: string; kind: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm' } {
  if (code === 0) return { label: 'Clear', kind: 'clear' };
  if (code <= 2) return { label: 'Partly cloudy', kind: 'cloud' };
  if (code === 3) return { label: 'Cloudy', kind: 'cloud' };
  if (code <= 48) return { label: 'Fog', kind: 'fog' };
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: 'Rain', kind: 'rain' };
  if (code <= 77 || code === 85 || code === 86) return { label: 'Snow', kind: 'snow' };
  return { label: 'Thunderstorm', kind: 'storm' };
}
