export type CropBox = { x: number; y: number; w: number; h: number };

/** 이보다 좁거나 낮은(실제 화소) 끌기는 그만둔 것으로 본다. */
export const MIN_CROP: number;

/** 두 손가락 확대(visualViewport의 offsetLeft/Top, scale)를 반영해 끈 사각형을 찍히는 화면 기준으로. 값을 쓸 수 없으면 그대로. */
export function toVisual(
  rect: CropBox,
  viewport: { offsetLeft: number; offsetTop: number; scale: number } | null | undefined,
): CropBox;

/** CSS 화소 사각형 × dpr을 바깥쪽으로 맞춰 그림 안으로 자른다. 너무 작으면 null. */
export function cropRect(rect: CropBox, dpr: number, image: { width: number; height: number }): CropBox | null;
