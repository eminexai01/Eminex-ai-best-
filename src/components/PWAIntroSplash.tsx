import React, { useEffect, useRef, useState } from 'react';
import { EMINEX_PRIMARY_LOGO_SRC } from './ui/EminexLogo.tsx';

interface PWAIntroSplashProps {
  onComplete: () => void;
}

const INTRO_DURATION_MS = 5000;

export const PWAIntroSplash: React.FC<PWAIntroSplashProps> = ({ onComplete }) => {
  const [visible, setVisible] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    const timer = window.setTimeout(() => {
      onCompleteRef.current();
    }, INTRO_DURATION_MS);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div
      className="min-h-screen bg-[#070B14] text-white flex flex-col items-center justify-center px-6 py-10 relative overflow-hidden select-none"
      role="status"
      aria-live="polite"
      aria-label="Launching Eminex AI"
    >
      <div
        className={`flex flex-col items-center text-center transition-all duration-700 ease-out will-change-[transform,opacity] ${
          visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-3 scale-95'
        }`}
      >
        <div className="relative flex items-center justify-center">
          <img
            src={EMINEX_PRIMARY_LOGO_SRC}
            alt="Eminex AI Logo"
            className="h-24 w-24 sm:h-28 sm:w-28 rounded-2xl object-cover shadow-2xl border border-[#1E2D4A]"
          />
        </div>

        <h1 className="mt-7 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          EMINEX AI
        </h1>
        <p className="mt-2.5 text-sm sm:text-base font-medium text-[#60A5FA]">
          Your AI Business Partner.
        </p>

        <div
          className="mt-8 w-44 sm:w-52 h-1 rounded-full bg-[#111C33] overflow-hidden"
          aria-hidden="true"
        >
          <div className="h-full bg-[#2563EB] rounded-full origin-left will-change-transform animate-[eminexProgress_5s_linear_forwards]" />
        </div>
      </div>

      <style>{`
        @keyframes eminexProgress {
          from { transform: scaleX(0); }
          to { transform: scaleX(1); }
        }
      `}</style>
    </div>
  );
};

