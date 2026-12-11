import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import type { AssetInfo } from '../core/library';
import type { AssetRef } from '../core/types';
import { assetKey } from '../render/StoryView';
import { api } from './api';

/** 사진을 끌 때 dataTransfer에 싣는 형식. 값은 AssetRef[] JSON(목록 순서). */
export const DRAG_TYPE = 'application/x-club-assets';
const THUMB_SIZE = 320;
const COLUMNS = 3;

type Mods = { toggle: boolean; range: boolean };

export function AssetPane(props: {
  activity: string;
  assets: AssetInfo[];
  used: Set<string>;
  /** 고른 사진이 바뀔 때마다 목록 순서대로 알려 준다(마우스 없이 넣기에 쓴다). */
  onSelectionChange?(refs: AssetRef[]): void;
  /** 바뀔 때마다 고른 것을 비운다(고른 사진을 이야기에 넣은 뒤). */
  clearKey?: number;
}): React.JSX.Element {
  const { activity, assets, used, onSelectionChange, clearKey } = props;
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<number | null>(null);
  const tiles = useRef<(HTMLElement | null)[]>([]);

  // 다른 활동으로 바꾸거나 고른 사진을 넣으면 고른 것을 비운다.
  useEffect(() => {
    setSelected(new Set());
    anchor.current = null;
  }, [activity, clearKey]);

  const report = useRef(onSelectionChange);
  report.current = onSelectionChange;
  useEffect(() => {
    report.current?.(assets.filter((a) => a.kind === 'photo' && selected.has(assetKey(a.ref))).map((a) => a.ref));
  }, [selected, assets]);

  const photoCount = assets.filter((a) => a.kind === 'photo').length;
  const videoCount = assets.length - photoCount;

  function choose(index: number, mods: Mods) {
    const asset = assets[index];
    if (!asset || asset.kind !== 'photo') return;
    const key = assetKey(asset.ref);
    setSelected((prev) => {
      if (mods.range && anchor.current !== null) {
        const [from, to] = anchor.current < index ? [anchor.current, index] : [index, anchor.current];
        const next = mods.toggle ? new Set(prev) : new Set<string>();
        for (const a of assets.slice(from, to + 1)) if (a.kind === 'photo') next.add(assetKey(a.ref));
        return next;
      }
      if (mods.toggle) {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      return new Set([key]);
    });
    if (!mods.range) anchor.current = index;
  }

  function onClick(index: number, e: MouseEvent) {
    choose(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
  }

  function onKeyDown(index: number, e: KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      choose(index, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
      return;
    }
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[e.key];
    if (move === undefined) return;
    const target = tiles.current[index + move];
    if (target) {
      e.preventDefault();
      target.focus();
    }
  }

  function onDragStart(index: number, e: DragEvent) {
    const asset = assets[index]!;
    const carried = selected.has(assetKey(asset.ref))
      ? assets.filter((a) => a.kind === 'photo' && selected.has(assetKey(a.ref)))
      : [asset];
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(carried.map((a) => a.ref)));
    e.dataTransfer.effectAllowed = 'copy';
  }

  const selectedCount = selected.size;

  return (
    <section className="asset-pane" aria-labelledby="asset-pane-title">
      <header className="pane-head">
        <h2 id="asset-pane-title" className="pane-title">자료</h2>
        <p className="pane-note num">
          사진 {photoCount}장{videoCount > 0 ? `, 영상 ${videoCount}개` : ''}
        </p>
      </header>
      <p className="asset-hint" aria-live="polite">
        {selectedCount > 0
          ? `${selectedCount}장을 골랐습니다. 가운데로 끌어 놓으세요.`
          : 'Ctrl이나 Shift를 누른 채 눌러 여러 장을 고릅니다.'}
      </p>
      {assets.length === 0 ? (
        <p className="pane-empty">이 활동 폴더에 사진이나 영상이 없습니다.</p>
      ) : (
        <ul className="asset-grid">
          {assets.map((a, i) => {
            const key = assetKey(a.ref);
            if (a.kind === 'video') {
              return (
                <li key={key}>
                  <div
                    ref={(el) => { tiles.current[i] = el; }}
                    className="asset asset-video"
                    data-kind="video"
                    role="button"
                    tabIndex={0}
                    aria-disabled="true"
                    aria-label={`${a.name}, 영상, 다음 단계에서 지원`}
                    onKeyDown={(e) => onKeyDown(i, e)}
                  >
                    <span className="asset-video-face" aria-hidden="true">
                      <span className="asset-video-play" />
                    </span>
                    <span className="asset-name">{a.name}</span>
                    <span className="asset-note">다음 단계에서 지원</span>
                  </div>
                </li>
              );
            }
            const isSelected = selected.has(key);
            const isUsed = used.has(key);
            return (
              <li key={key}>
                <button
                  ref={(el) => { tiles.current[i] = el; }}
                  type="button"
                  className="asset asset-photo"
                  data-kind="photo"
                  aria-pressed={isSelected}
                  aria-label={`${a.name}${isUsed ? ', 사용됨' : ''}`}
                  draggable
                  onClick={(e) => onClick(i, e)}
                  onKeyDown={(e) => onKeyDown(i, e)}
                  onDragStart={(e) => onDragStart(i, e)}
                >
                  <img
                    src={api.imageUrl(activity, a.ref, THUMB_SIZE)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                  {isUsed && <span className="asset-used">사용됨</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
