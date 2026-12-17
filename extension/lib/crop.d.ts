export type CropBox = { x: number; y: number; w: number; h: number };

/** 이보다 좁거나 낮은(실제 화소) 끌기는 그만둔 것으로 본다. */
export const MIN_CROP: number;

/** CSS 화소 사각형 × dpr을 바깥쪽으로 맞춰 그림 안으로 자른다. 너무 작으면 null. */
export function cropRect(rect: CropBox, dpr: number, image: { width: number; height: number }): CropBox | null;
