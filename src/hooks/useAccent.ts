import { useEffect, useState } from 'react';

const FALLBACK = 'rgb(160, 196, 255)';

/** A readable accent colour pulled from album art (saturation-weighted average, lifted to ~70% lightness). */
export function useAccent(artUrl: string | null): string {
  const [accent, setAccent] = useState(FALLBACK);

  useEffect(() => {
    if (!artUrl) {
      setAccent(FALLBACK);
      return;
    }
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live) return;
      const c = document.createElement('canvas');
      c.width = c.height = 24;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 24, 24);
      const d = ctx.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
        const weight = s * (1 - Math.abs(l - 0.5) * 1.6) + 0.02;
        r += d[i] * weight;
        g += d[i + 1] * weight;
        b += d[i + 2] * weight;
        w += weight;
      }
      const [h, s] = rgbToHsl(r / w, g / w, b / w);
      const [R, G, B] = hslToRgb(h, Math.min(1, s * 1.15 + 0.1), 0.7);
      setAccent(`rgb(${R}, ${G}, ${B})`);
    };
    img.src = artUrl;
    return () => {
      live = false;
    };
  }, [artUrl]);

  return accent;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
