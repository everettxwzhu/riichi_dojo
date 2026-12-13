import React from 'react';

interface TileSvgProps {
  pai: string; // '1m'..'9m', '5mr', '1p'..'9p', '5pr', '1s'..'9s', '5sr', 'E','S','W','N','P','F','C', or 'back'
  size?: 'xxs' | 'xs' | 'meld' | 'sm' | 'river' | 'md' | 'lg' | 'hand';
  rotated?: boolean;
  dimmed?: boolean;
  highlight?: 'none' | 'coach' | 'riichi' | 'last' | 'selected';
  className?: string;
}

const SIZE_MAP = {
  xxs: { w: 22, h: 30, r: 2.5, rim: 1.5 },
  xs: { w: 24, h: 33, r: 3, rim: 2 },
  meld: { w: 31, h: 42, r: 3.5, rim: 2.5 },
  sm: { w: 34, h: 46, r: 4, rim: 2.5 },
  river: { w: 38, h: 50, r: 4.5, rim: 3 },
  md: { w: 42, h: 56, r: 5, rim: 3 },
  lg: { w: 50, h: 68, r: 6, rim: 3.5 },
  hand: { w: 62, h: 86, r: 7, rim: 4.5 },
};

const PAI_TO_FILE: Record<string, string> = {
  '1m': 'Man1.svg', '2m': 'Man2.svg', '3m': 'Man3.svg', '4m': 'Man4.svg',
  '5m': 'Man5.svg', '5mr': 'Man5-Dora.svg', '6m': 'Man6.svg', '7m': 'Man7.svg', '8m': 'Man8.svg', '9m': 'Man9.svg',
  '1p': 'Pin1.svg', '2p': 'Pin2.svg', '3p': 'Pin3.svg', '4p': 'Pin4.svg',
  '5p': 'Pin5.svg', '5pr': 'Pin5-Dora.svg', '6p': 'Pin6.svg', '7p': 'Pin7.svg', '8p': 'Pin8.svg', '9p': 'Pin9.svg',
  '1s': 'Sou1.svg', '2s': 'Sou2.svg', '3s': 'Sou3.svg', '4s': 'Sou4.svg',
  '5s': 'Sou5.svg', '5sr': 'Sou5-Dora.svg', '6s': 'Sou6.svg', '7s': 'Sou7.svg', '8s': 'Sou8.svg', '9s': 'Sou9.svg',
  E: 'Ton.svg', S: 'Nan.svg', W: 'Shaa.svg', N: 'Pei.svg',
  P: 'Haku.svg', F: 'Hatsu.svg', C: 'Chun.svg',
};

export const TileSvg: React.FC<TileSvgProps> = React.memo(
  ({ pai, size = 'md', rotated = false, dimmed = false, highlight = 'none', className = '' }) => {
    const dim = SIZE_MAP[size];
    const isBack = pai === 'back' || pai === '?' || !PAI_TO_FILE[pai];
    const svgFile = !isBack ? `/tiles/${PAI_TO_FILE[pai]}` : null;

    const ringStyle =
      highlight === 'coach'
        ? '0 0 0 2.5px #10b981, 0 0 10px rgba(16,185,129,0.55)'
        : highlight === 'riichi'
          ? '0 0 0 2.5px #f59e0b'
          : highlight === 'last'
            ? '0 0 0 2px #fbbf24'
            : highlight === 'selected'
              ? '0 0 0 2.5px #38bdf8'
              : '';

    const baseShadow = isBack
      ? `inset 0 1px 0 rgba(255,245,215,0.45), 0 ${dim.rim}px 0 #8a560d, 0 ${dim.rim + 2}px 4px rgba(0,0,0,0.45)`
      : `inset 0 1px 0 rgba(255,255,255,0.95), inset 0 -1px 1px rgba(180,170,145,0.45), 0 ${dim.rim}px 0 #c98c27, 0 ${dim.rim + 2}px 5px rgba(0,0,0,0.42)`;

    const combinedShadow = ringStyle ? `${ringStyle}, ${baseShadow}` : baseShadow;

    const tileBody = (
      <div
        className={`relative select-none overflow-hidden shrink-0 ${dimmed ? 'brightness-[0.80] contrast-[0.95]' : ''} ${className}`}
        style={{
          width: dim.w,
          height: dim.h,
          borderRadius: dim.r,
          background: isBack
            ? 'linear-gradient(155deg, #e5a535 0%, #cf891f 60%, #b57315 100%)'
            : 'linear-gradient(180deg, #ffffff 0%, #fbf9f2 62%, #eee9dc 100%)',
          border: isBack ? '1px solid #8a560d' : '1px solid #d5cebe',
          boxShadow: combinedShadow,
        }}
      >
        {isBack ? (
          <div
            className="absolute inset-[13%] rounded-[2px] border border-amber-200/35 pointer-events-none"
          />
        ) : (
          svgFile && (
            <img
              src={svgFile}
              alt={pai}
              draggable={false}
              className="w-full h-full object-contain pointer-events-none"
              style={{ padding: size === 'xs' || size === 'xxs' ? 1 : 2 }}
            />
          )
        )}
      </div>
    );

    if (!rotated) return tileBody;

    return (
      <div
        className="inline-flex items-center justify-center shrink-0"
        style={{ width: dim.h, height: dim.w }}
      >
        <div style={{ transform: 'rotate(90deg)' }}>{tileBody}</div>
      </div>
    );
  },
);

TileSvg.displayName = 'TileSvg';
