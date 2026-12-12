/** 사용자에게 그대로 보여 줄 짧은 한국어 문장과 HTTP 상태를 담은 거절. 서버는 status와 message를 그대로 답한다. */
export class RefusedError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 413 | 415 | 503, message: string) {
    super(message);
    this.name = 'RefusedError';
  }
}
