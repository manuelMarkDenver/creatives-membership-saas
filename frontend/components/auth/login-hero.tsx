"use client";

import { useEffect, useState } from "react";
import { APP_LOGO, APP_NAME } from "@/lib/branding";
import type { LoginPreset } from "@/lib/login-presets";

const SLIDE_MS = 4500;

/**
 * Login page left panel. One slide stays put (the gym demo); several slides rotate with a
 * crossfade, loading only the photos around the current one.
 */
export function LoginHero({ preset }: { preset: LoginPreset }) {
  const { slides } = preset;
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
    if (slides.length < 2) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % slides.length), SLIDE_MS);
    return () => clearInterval(timer);
  }, [slides]);

  const slide = slides[index] ?? slides[0];
  const near = (i: number) =>
    i === index || i === (index + 1) % slides.length || i === (index - 1 + slides.length) % slides.length;

  return (
    <div className="hidden 2xl:flex 2xl:w-1/2 relative overflow-hidden bg-gradient-to-br from-pink-700 via-purple-800 to-slate-900">
      {slides.map((s, i) => (
        <div
          key={s.highlight}
          aria-hidden
          className="absolute inset-0 transition-opacity duration-1000 ease-in-out"
          style={{ opacity: i === index ? 1 : 0 }}
        >
          {s.imageUrl ? (
            near(i) && (
              <div
                className="absolute inset-0 bg-cover bg-center"
                style={{ backgroundImage: `url('${s.imageUrl}')` }}
              />
            )
          ) : (
            <div className="absolute inset-0 flex items-center justify-end pr-[8%] select-none">
              <span className="text-[16rem] leading-none opacity-25 blur-[1px]">{s.emoji}</span>
            </div>
          )}
        </div>
      ))}
      <div className="absolute inset-0 bg-gradient-to-br from-pink-600/40 via-purple-600/30 to-slate-900/60" />
      {/* Stock photos vary in brightness: darken behind the text (the gym demo stays as it was). */}
      {slide.credit && (
        <div className="absolute inset-0 bg-gradient-to-r from-slate-950/75 via-slate-950/35 to-transparent" />
      )}

      <div className="relative z-10 flex flex-col justify-between p-8 xl:p-12 text-white w-full">
        <div className="flex items-center gap-3 mb-4">
          <img src={APP_LOGO} alt={`${APP_NAME} logo`} className="w-12 h-12 rounded-xl shadow-xl" />
          <h2 className="text-2xl font-bold text-white drop-shadow-lg">{APP_NAME}</h2>
        </div>

        <div className="space-y-6 max-w-lg">
          <div className="space-y-4">
            <h1 className="text-4xl xl:text-5xl font-bold leading-tight break-words text-white drop-shadow-lg">
              {preset.headline}
              <br />
              {/* No animation here: moving gradient-clipped text under the h1's drop-shadow leaves
                  ghost copies in Chromium browsers. The photo crossfade carries the change. */}
              <span className="bg-gradient-to-r from-pink-300 via-purple-300 to-orange-300 bg-clip-text text-transparent drop-shadow-lg">
                {slide.highlight}
              </span>
            </h1>
            <p
              className="text-lg xl:text-xl text-white font-medium break-words"
              style={{ textShadow: "2px 2px 8px rgba(0,0,0,0.8), 0 0 20px rgba(0,0,0,0.5)" }}
            >
              {preset.subline}
            </p>
          </div>

          <div className="flex flex-wrap gap-2 xl:gap-3">
            {preset.chips.map((chip) => (
              <div
                key={chip}
                className="px-3 xl:px-4 py-2 bg-white/20 backdrop-blur-md rounded-full border border-white/40 text-xs xl:text-sm font-semibold whitespace-nowrap text-white drop-shadow-md"
              >
                {chip}
              </div>
            ))}
          </div>

          {slides.length > 1 && (
            <div className="flex gap-1" aria-hidden>
              {slides.map((s, i) => (
                <span
                  key={s.highlight}
                  className={`h-1 rounded-full transition-all duration-500 ${i === index ? "w-6 bg-white" : "w-1.5 bg-white/40"}`}
                />
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4 xl:gap-8 max-w-lg">
          {preset.stats.map((stat) => (
            <div key={stat.label}>
              <div className="text-2xl xl:text-3xl font-bold bg-gradient-to-r from-pink-300 to-orange-300 bg-clip-text text-transparent drop-shadow-lg">
                {stat.value}
              </div>
              <div className="text-xs xl:text-sm text-white font-medium drop-shadow-md break-words">
                {stat.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {slide.credit && (
        <p className="absolute bottom-3 right-4 z-10 text-[11px] text-white/70 drop-shadow">
          Photo:{" "}
          <a
            className="underline hover:text-white"
            href={`https://unsplash.com/@${slide.credit.username}?utm_source=tap1k&utm_medium=referral`}
            target="_blank"
            rel="noreferrer"
          >
            {slide.credit.name}
          </a>{" "}
          on{" "}
          <a
            className="underline hover:text-white"
            href="https://unsplash.com/?utm_source=tap1k&utm_medium=referral"
            target="_blank"
            rel="noreferrer"
          >
            Unsplash
          </a>
        </p>
      )}
    </div>
  );
}
