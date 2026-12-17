// 끈 부분(CSS 화소, 화면 왼쪽 위 기준)을 찍은 그림의 실제 화소로 바꾼다. 브라우저 API를 쓰지 않는 순수 함수.

/** 이보다 좁거나 낮은(실제 화소) 끌기는 그만둔 것으로 본다. overlay.js에도 같은 값이 있다(그쪽은 모듈이 아니다). */
export const MIN_CROP = 8;

/** 0.1 × 3 같은 소수 오차로 한 화소가 늘거나 줄지 않게 한다. */
const EPS = 1e-6;
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/**
 * 끈 사각형(포인터의 clientX/Y, 곧 배치 화면 기준 CSS 화소)을 찍히는 화면 기준으로 옮긴다. 두 손가락으로 확대(pinch zoom)하면
 * captureVisibleTab이 찍는 것은 보이는 화면(visualViewport)이다: offsetLeft/Top만큼 밀려 있고 scale배로 커져 있다.
 * devicePixelRatio에는 이 확대가 들지 않는다. viewport가 없거나 값을 쓸 수 없으면 그대로 돌려준다.
 */
export function toVisual(rect, viewport) {
  if (!viewport) return rect;
  const { offsetLeft, offsetTop, scale } = viewport;
  if (!finite(offsetLeft) || !finite(offsetTop) || !finite(scale) || scale <= 0) return rect;
  return { x: (rect.x - offsetLeft) * scale, y: (rect.y - offsetTop) * scale, w: rect.w * scale, h: rect.h * scale };
}

/**
 * rect × dpr을 바깥쪽으로 맞춘다(왼쪽·위는 내림, 오른쪽·아래는 올림). 그림 안으로 자르고, 남은 폭이나 높이가
 * MIN_CROP보다 작으면 null. 거꾸로 끈 사각형(음수 폭·높이)도 받는다.
 */
export function cropRect(rect, dpr, image) {
  if (!rect || !finite(rect.x) || !finite(rect.y) || !finite(rect.w) || !finite(rect.h)) return null;
  if (!finite(dpr) || dpr <= 0 || !image || !finite(image.width) || !finite(image.height)) return null;
  const left = Math.min(rect.x, rect.x + rect.w);
  const top = Math.min(rect.y, rect.y + rect.h);
  const right = Math.max(rect.x, rect.x + rect.w);
  const bottom = Math.max(rect.y, rect.y + rect.h);
  const x0 = Math.max(0, Math.floor(left * dpr + EPS));
  const y0 = Math.max(0, Math.floor(top * dpr + EPS));
  const x1 = Math.min(Math.floor(image.width), Math.ceil(right * dpr - EPS));
  const y1 = Math.min(Math.floor(image.height), Math.ceil(bottom * dpr - EPS));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < MIN_CROP || h < MIN_CROP) return null;
  return { x: x0, y: y0, w, h };
}
