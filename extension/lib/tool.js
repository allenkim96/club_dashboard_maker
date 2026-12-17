// 이 PC의 도구를 찾고 짤을 보낸다. fetch는 밖에서 받는다(시험은 가짜를 넣는다). 브라우저 API를 바로 쓰지 않는 순수 함수.

/** 도구가 켜지는 포트(src/server/discovery.ts의 LISTEN): 4300이 쓰이는 중이면 4320까지 다음 번호. */
export const PORTS = Array.from({ length: 21 }, (_, i) => 4300 + i);

export const TOOL_OFF = '도구가 꺼져 있습니다. 도구를 켠 뒤 다시 끌어 주세요.';
const TOO_BIG = '그림이 너무 큽니다(20 MB까지)';
const NO_REPLY = '도구가 답하지 않았습니다. 잠시 뒤 다시 끌어 주세요.';
const NOT_RECEIVED = '도구가 짤을 받지 못했습니다';

const APP_NAME = 'club-post-maker';
const HELLO_MS = 800;
/** 서버는 편집 화면이 넣었다고 답하기를 8초까지 기다린다. 그보다 넉넉히. */
const SEND_MS = 20_000;
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * 확장 설정의 "도구 주소". 비우면 ''(자동으로 찾음). http://127.0.0.1:<포트>나 http://localhost:<포트>만 받아
 * 한 가지 모양(끝의 / 없음, 작은 글자)으로 돌려준다. 그 밖은 null. 확장이 보낼 수 있는 곳(host_permissions)이 이 둘뿐이다.
 */
export function parseToolAddress(input) {
  const s = String(input ?? '').trim();
  if (s === '') return '';
  const m = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})\/?$/i.exec(s);
  if (!m) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return null;
  return `http://${m[1].toLowerCase()}:${port}`;
}

/** 제한 시간 안에 끝나지 않으면 끊는 fetch. timedOut()은 끊긴 까닭이 시간이었는지 알려 준다. */
function limited(fetchImpl, url, init, ms) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, ms);
  const run = async (read) => {
    try {
      return await read(await fetchImpl(url, { ...init, signal: ctl.signal }));
    } finally {
      clearTimeout(timer);
    }
  };
  return { run, timedOut: () => timedOut };
}

/** 그 주소가 이 도구라고 답하는가(/api/hello가 { app: 'club-post-maker', version: 숫자 }). */
async function isTool(fetchImpl, base) {
  try {
    const body = await limited(fetchImpl, `${base}/api/hello`, { credentials: 'omit', cache: 'no-store' }, HELLO_MS)
      .run((res) => (res.ok ? res.json() : null));
    return !!body && body.app === APP_NAME && typeof body.version === 'number';
  } catch {
    return false; // 닫혔거나, 느리거나, JSON이 아니면 없는 것이다.
  }
}

/**
 * saved(설정의 주소)가 있으면 그것만 묻는다. 없으면 remembered(지난번에 찾은 주소)를 먼저, 그다음 PORTS를 묻는다.
 * PORTS는 한꺼번에 묻고 차례가 앞선 것을 고른다: 닫힌 포트도 답을 기다리게 하는 PC에서 21 × 800 ms를 기다리지 않도록.
 */
export async function findTool(fetchImpl, saved, remembered) {
  if (saved !== null && saved !== undefined && String(saved).trim() !== '') {
    const own = parseToolAddress(saved);
    if (!own) return null;
    return (await isTool(fetchImpl, own)) ? own : null;
  }
  const last = remembered ? parseToolAddress(remembered) : null;
  if (last && (await isTool(fetchImpl, last))) return last;
  const bases = PORTS.map((p) => `http://127.0.0.1:${p}`).filter((b) => b !== last);
  const answers = await Promise.all(bases.map((b) => isTool(fetchImpl, b)));
  const i = answers.indexOf(true);
  return i === -1 ? null : bases[i];
}

/** 짤 받기(POST /api/memes/incoming)에 PNG를 보내고 { placed, message }를 받는다. 실패도 같은 모양의 한국어 문장으로. */
export async function sendMeme(fetchImpl, base, png, name) {
  if (png.size > MAX_BYTES) return { placed: false, message: TOO_BIG };
  const req = limited(fetchImpl, `${base}/api/memes/incoming`, {
    method: 'POST',
    headers: { 'content-type': 'image/png', 'x-meme-name': encodeURIComponent(name) },
    body: png,
    credentials: 'omit',
  }, SEND_MS);
  let answer;
  try {
    answer = await req.run(async (res) => ({ ok: res.ok, body: await res.json().catch(() => null) }));
  } catch {
    return { placed: false, message: req.timedOut() ? NO_REPLY : TOOL_OFF };
  }
  const { ok, body } = answer;
  if (ok && body && typeof body.placed === 'boolean' && typeof body.message === 'string') {
    return { placed: body.placed, message: body.message };
  }
  if (body && typeof body.error === 'string' && body.error.trim() !== '') return { placed: false, message: body.error };
  return { placed: false, message: NOT_RECEIVED };
}
