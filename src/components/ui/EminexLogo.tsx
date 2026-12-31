import React from 'react';

export const EMINEX_PRIMARY_LOGO_SRC = '/assets/aistudio/file_00000000b430821088c870b5a2e8fb1b_cde75ffa.png';
export const EMINEX_CHAT_LOGO_SRC = '/assets/aistudio/eminex-logo_42e48db5.png';

interface EminexLogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export const EminexLogo: React.FC<EminexLogoProps> = ({
  size = 32,
  showWordmark = true,
  className = '',
}) => {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap shrink-0 ${className}`}>
      <img
        src={EMINEX_PRIMARY_LOGO_SRC}
        alt="Eminex AI logo"
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-lg object-cover shadow-sm ring-1 ring-blue-500/30"
      />
      {showWordmark && (
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Eminex AI
        </span>
      )}
    </span>
  );
};
