import { createHash } from 'node:crypto';

/** 크롬의 확장 ID 규칙: 공개 키(SPKI DER, base64)의 sha256 앞 32자(16진수)를 0~f → a~p로 바꾼다. */
export function extensionIdFromKey(keyBase64: string): string {
  const hex = createHash('sha256').update(Buffer.from(keyBase64, 'base64')).digest('hex').slice(0, 32);
  return hex.replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
}

/**
 * 저장소의 확장(extension/manifest.json의 key)이 PC마다 갖는 같은 ID. 서버는 확장 폴더를 읽지 않으므로 적어 두고,
 * 시험(tests/server/extension.test.ts)이 key에서 나온 ID와 같은지 본다.
 */
export const EXTENSION_ID = 'loipkbkggamhiibofhohhfpmfepidcpd';
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
