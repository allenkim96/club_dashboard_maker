/** 도구가 켜지는 포트 4300..4320. */
export const PORTS: number[];

export const TOOL_OFF: string;

/** 설정의 "도구 주소": 비우면 '', http://127.0.0.1:<포트>나 http://localhost:<포트>는 한 가지 모양으로, 그 밖은 null. */
export function parseToolAddress(input: string): string | null;

/** saved가 있으면 그것만, 아니면 remembered 다음 PORTS 차례로 /api/hello (각 800ms 제한). 찾은 주소(http://호스트:포트) 또는 null. */
export function findTool(fetchImpl: typeof fetch, saved: string | null, remembered: string | null): Promise<string | null>;

/** 짤 받기에 PNG를 보낸다. 413/415는 { placed: false, message: error }. */
export function sendMeme(fetchImpl: typeof fetch, base: string, png: Blob, name: string): Promise<{ placed: boolean; message: string }>;
