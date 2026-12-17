/**
 * 붙여넣기로 짤 넣기(짤 설계 7장, 8장): 클립보드의 그림 파일을 꺼내고, PNG가 아니면 PNG로 바꾼다.
 * 서버는 PNG만 받는다. 같은 그림인지는 서버가 받은 PNG로 잰다.
 */

/** 브라우저가 그림을 읽지 못했을 때(서버가 415로 거절할 때와 같은 문장). */
export const IMAGE_UNREADABLE = '그림으로 읽을 수 없습니다';
/** 짤 한 장의 가장 큰 크기(서버의 MEME_MAX_BYTES와 같다). */
export const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
/** 그림이 IMAGE_MAX_BYTES를 넘을 때(서버가 413으로 거절할 때와 같은 문장). 올리기 전에 여기서 막는다: 서버는 본문을 읽기 전에 끊으므로 브라우저가 그 답을 못 받을 수 있다. */
export const IMAGE_TOO_BIG = '그림이 너무 큽니다(20 MB까지)';

const isImage = (type: string) => type.startsWith('image/');

/** 붙여넣은 것에서 그림 파일 하나. 그림이 없으면(글만 있으면) null. */
export function clipboardImage(data: DataTransfer | null): File | null {
  if (!data) return null;
  const file = Array.from(data.files ?? []).find((f) => isImage(f.type));
  if (file) return file;
  // 파일 목록이 비어 있고 항목으로만 오는 그림(브라우저의 "이미지 복사" 등)
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file' || !isImage(item.type)) continue;
    const got = item.getAsFile();
    if (got) return got;
  }
  return null;
}

/** 이미 PNG면 그대로, 아니면(JPEG·WebP 등) 그려서 PNG로 바꾼다. 읽지 못하면 IMAGE_UNREADABLE로 거절한다. */
export async function toPng(image: Blob): Promise<Blob> {
  if (image.type === 'image/png') return image;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(image);
  } catch {
    throw new Error(IMAGE_UNREADABLE);
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error(IMAGE_UNREADABLE);
    g.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error(IMAGE_UNREADABLE);
    return png;
  } finally {
    bitmap.close();
  }
}
