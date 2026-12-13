import React from 'react';
import { TILE_ZH } from '../api';
import { TileSvg } from './TileSvg';

export interface MeldLike {
  type: string;
  tiles: string[];
  called_tile?: string | null;
  from_who?: number | null;
  opened?: boolean;
}

interface MeldStripProps {
  melds: MeldLike[];
  ownerSeat?: number;
  tileSize?: 'xs' | 'meld' | 'sm' | 'river' | 'md';
  /** Optional player names (indexed 0..3) for rich hover tooltips */
  playerNames?: string[];
  className?: string;
}

const MELD_LABEL_ZH: Record<string, string> = {
  chi: '吃',
  pon: '碰',
  daiminkan: '大明杠',
  kakan: '加杠',
  ankan: '暗杠',
};

function removeOne(tiles: string[], target: string | null | undefined): { picked: string; rest: string[] } {
  if (!tiles.length) return { picked: 'back', rest: [] };
  if (target) {
    const idx = tiles.indexOf(target);
    if (idx >= 0) {
      return {
        picked: tiles[idx],
        rest: [...tiles.slice(0, idx), ...tiles.slice(idx + 1)],
      };
    }
    // Fallback match ignoring red-5 suffix if exact copy differs
    const base = target.replace(/r$/, '');
    const fuzzy = tiles.findIndex((t) => t.replace(/r$/, '') === base);
    if (fuzzy >= 0) {
      return {
        picked: tiles[fuzzy],
        rest: [...tiles.slice(0, fuzzy), ...tiles.slice(fuzzy + 1)],
      };
    }
  }
  return { picked: tiles[0], rest: tiles.slice(1) };
}

/**
 * Determine which column holds the rotated tile according to standard Tenhou / Riichi Mahjong rules:
 * - 上家 (left, rel === 3)   -> index 0
 * - 对家 (across, rel === 2) -> index 1
 * - 下家 (right, rel === 1)  -> last index (`cols - 1`)
 */
function sidewaysSlot(
  cols: 3 | 4,
  ownerSeat: number | undefined,
  fromWho: number | null | undefined,
): number {
  if (ownerSeat === undefined || fromWho === undefined || fromWho === null || fromWho === ownerSeat) {
    return 0;
  }
  const rel = (fromWho - ownerSeat + 4) % 4;
  if (rel === 3) return 0; // 上家 -> 左
  if (rel === 2) return 1; // 对家 -> 中
  if (rel === 1) return cols - 1; // 下家 -> 右
  return 0;
}

function buildTooltip(m: MeldLike, ownerSeat?: number, playerNames?: string[]): string {
  const kind = MELD_LABEL_ZH[m.type] || m.type;
  const tileName = TILE_ZH[m.called_tile || m.tiles[0] || ''] || m.called_tile || m.tiles[0] || '';
  if (m.type === 'ankan') return `${kind} · ${tileName}`;
  if (m.from_who !== undefined && m.from_who !== null && ownerSeat !== undefined && m.from_who !== ownerSeat) {
    const rel = (m.from_who - ownerSeat + 4) % 4;
    const relLabel = rel === 3 ? '上家' : rel === 2 ? '对家' : rel === 1 ? '下家' : '';
    const name = playerNames?.[m.from_who];
    const src = name ? `${relLabel} ${name}` : relLabel;
    if (src) {
      return m.type === 'kakan'
        ? `${kind} · ${tileName}（原碰自${src}）`
        : `${kind} · ${tileName}（鸣自${src}）`;
    }
  }
  return `${kind} · ${tileName}`;
}

export const MeldStrip: React.FC<MeldStripProps> = ({
  melds,
  ownerSeat,
  tileSize = 'sm',
  playerNames,
  className = '',
}) => {
  if (!melds.length) return null;

  return (
    <div className={`flex items-end gap-2 ${className}`}>
      {melds.map((m, idx) => {
        const type = (m.type || '').toLowerCase();
        const tiles = m.tiles || [];
        const tip = buildTooltip(m, ownerSeat, playerNames);

        // 1. Ankan (暗杠): [back, visible, visible, back] — ensure any red-5 is placed in visible center!
        if (type === 'ankan') {
          const reds = tiles.filter((t) => t.endsWith('r'));
          const normals = tiles.filter((t) => !t.endsWith('r'));
          const ordered = [...reds, ...normals];
          const mid1 = ordered[0] || tiles[0] || 'back';
          const mid2 = ordered[1] || tiles[1] || mid1;
          return (
            <div key={idx} className="flex items-end gap-[1px] shrink-0" title={tip}>
              <TileSvg pai="back" size={tileSize} />
              <TileSvg pai={mid1} size={tileSize} />
              <TileSvg pai={mid2} size={tileSize} />
              <TileSvg pai="back" size={tileSize} />
            </div>
          );
        }

        // 2. Kakan (加杠): 3 columns with the 4th added tile stacked horizontally right on top of the sideways pon tile!
        if (type === 'kakan') {
          const { picked: calledTile, rest } = removeOne(tiles, m.called_tile);
          const addedTile = rest[0] || calledTile;
          const uprights = rest.slice(1);
          const sideIdx = sidewaysSlot(3, ownerSeat, m.from_who);
          let uCursor = 0;

          return (
            <div key={idx} className="flex items-end gap-[1px] shrink-0" title={tip}>
              {[0, 1, 2].map((col) => {
                if (col === sideIdx) {
                  return (
                    <div key={col} className="flex flex-col items-center gap-[1px] shrink-0">
                      <TileSvg pai={addedTile} size={tileSize} rotated />
                      <TileSvg pai={calledTile} size={tileSize} rotated />
                    </div>
                  );
                }
                const pai = uprights[uCursor++] || calledTile;
                return <TileSvg key={col} pai={pai} size={tileSize} />;
              })}
            </div>
          );
        }

        // 3. Daiminkan (大明杠): 4 flat columns, called tile sideways on 上家(0) / 对家(1) / 下家(3)
        if (type === 'daiminkan') {
          const { picked: calledTile, rest: uprights } = removeOne(tiles, m.called_tile);
          const sideIdx = sidewaysSlot(4, ownerSeat, m.from_who);
          let uCursor = 0;

          return (
            <div key={idx} className="flex items-end gap-[1px] shrink-0" title={tip}>
              {[0, 1, 2, 3].map((col) => {
                if (col === sideIdx) {
                  return <TileSvg key={col} pai={calledTile} size={tileSize} rotated />;
                }
                const pai = uprights[uCursor++] || calledTile;
                return <TileSvg key={col} pai={pai} size={tileSize} />;
              })}
            </div>
          );
        }

        // 4. Chi (吃): ALWAYS called from 上家 -> exact called tile sideways on left (col 0), remaining 2 upright
        if (type === 'chi') {
          const { picked: calledTile, rest: uprights } = removeOne(tiles, m.called_tile);
          return (
            <div key={idx} className="flex items-end gap-[1px] shrink-0" title={tip}>
              <TileSvg pai={calledTile} size={tileSize} rotated />
              {uprights.map((pai, uIdx) => (
                <TileSvg key={uIdx} pai={pai} size={tileSize} />
              ))}
            </div>
          );
        }

        // 5. Pon (碰) & fallback open meld: 3 columns, called tile sideways on 上家(0) / 对家(1) / 下家(2)
        const { picked: calledTile, rest: uprights } = removeOne(tiles, m.called_tile);
        const sideIdx = sidewaysSlot(3, ownerSeat, m.from_who);
        let uCursor = 0;

        return (
          <div key={idx} className="flex items-end gap-[1px] shrink-0" title={tip}>
            {[0, 1, 2].map((col) => {
              if (col === sideIdx) {
                return <TileSvg key={col} pai={calledTile} size={tileSize} rotated />;
              }
              const pai = uprights[uCursor++] || calledTile;
              return <TileSvg key={col} pai={pai} size={tileSize} />;
            })}
          </div>
        );
      })}
    </div>
  );
};
