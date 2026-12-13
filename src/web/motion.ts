/** 화면의 움직임에 쓰는 작은 도구들. 움직임 줄이기를 켠 사람에게는 아무것도 움직이지 않는다. */

export const EASE_OUT = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

export const reducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Rect = { left: number; top: number; width: number; height: number };

/**
 * 사진 한 장이 from(자료 칸의 사진, 다른 묶음으로 옮긴 사진의 옛 자리)에서 to(종이 위의 자리)로 날아간다. 화면 위에 잠깐 얹는 그림이며
 * 끝나면 사라진다. duration은 나는 길이(ms): 자료 칸에서 넣는 사진은 460, 다른 묶음으로 옮기는 사진은 280(--t-slow, 자유 배치 설계 9.10).
 * 날아가는 동안의 길이(duration + delay)를 돌려준다. 잴 수 없는 자리(크기 0)면 아무것도 하지 않고 0.
 */
export function flyPhoto(from: Rect, to: Rect, src: string, delay: number, duration = 460): number {
  if (reducedMotion() || from.width <= 0 || from.height <= 0 || to.width <= 0 || to.height <= 0) return 0;
  const ghost = document.createElement('img');
  if (typeof ghost.animate !== 'function') return 0;
  ghost.src = src;
  ghost.alt = '';
  ghost.className = 'fly-ghost';
  Object.assign(ghost.style, {
    position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`,
    objectFit: 'cover', transformOrigin: '0 0', pointerEvents: 'none', zIndex: '1000', opacity: '0',
  });
  document.body.appendChild(ghost);
  const dx = to.left - from.left;
  const dy = to.top - from.top;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  // 살짝 들렸다가(커지며 기울어) 제자리로 내려앉는다.
  const anim = ghost.animate(
    [
      { opacity: 1, transform: 'translate(0, 0) scale(1) rotate(0deg)', boxShadow: '0 2px 6px rgba(0,0,0,.2)', borderRadius: '5px' },
      { opacity: 1, transform: `translate(${dx * 0.55}px, ${dy * 0.55 - 18}px) scale(${1 + (sx - 1) * 0.6}, ${1 + (sy - 1) * 0.6}) rotate(-2.5deg)`, boxShadow: '0 18px 40px rgba(0,0,0,.32)', borderRadius: '3px', offset: 0.55 },
      { opacity: 1, transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy}) rotate(0deg)`, boxShadow: '0 1px 2px rgba(0,0,0,.1)', borderRadius: '0px' },
    ],
    { duration, delay, easing: EASE_OUT, fill: 'both' },
  );
  const done = () => ghost.remove();
  anim.onfinish = done;
  anim.oncancel = done;
  return duration + delay;
}

/** el이 (dx, dy)만큼 떨어진 옛 자리와 옛 크기(sx, sy 배)에서 지금 자리로 미끄러져 온다. */
export function slideFrom(el: HTMLElement, dx: number, dy: number, sx = 1, sy = 1, duration = 280): void {
  if (reducedMotion() || typeof el.animate !== 'function') return;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return;
  el.animate(
    [{ transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: '0 0', transform: 'none' }],
    { duration, easing: EASE_OUT },
  );
}
