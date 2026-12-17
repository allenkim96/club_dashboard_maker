// 확장의 서비스 워커: 단추나 단축키 → 그 탭에 끄는 막(overlay.js) → 끈 부분을 찍어 자르고 → 이 PC의 도구로 보내고 → 그 탭에 알린다.
// 계산은 lib/의 순수 함수가 하고, 여기서는 브라우저 API를 차례로 부르기만 한다.
import { cropRect, toVisual } from './lib/crop.js';
import { searchTerm } from './lib/term.js';
import { findTool, sendMeme, TOOL_OFF } from './lib/tool.js';

const TITLE = '짤 끌어서 도구로 보내기';
const CROP_MESSAGE = 'club-meme:crop';
const SENDING = '도구로 보내는 중…';
const SHOT_FAILED = '화면을 찍지 못했습니다. 다시 끌어 주세요.';
const NOT_SENT = '짤을 보내지 못했습니다. 다시 끌어 주세요.';

chrome.action.onClicked.addListener((tab) => void start(tab));
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'capture') void start(tab);
});
chrome.runtime.onMessage.addListener((msg, sender) => {
  // 이 확장이 그 탭의 맨 위 문서에 넣은 overlay.js가 보낸 것만 받는다.
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || msg?.type !== CROP_MESSAGE) return;
  void shoot(sender.tab, msg.rect, msg.dpr, msg.viewport);
});

/** 단추·단축키: 그 탭에 끄는 막을 띄운다. 넣을 수 없는 탭이면 단추에 '!'와 까닭을 남긴다. */
async function start(tab) {
  const target = tab?.id !== undefined ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (target?.id === undefined) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: target.id }, files: ['overlay.js'] });
  } catch (e) {
    await markRefused(target.id, refusalReason(target.url, e instanceof Error ? e.message : ''));
    return;
  }
  await clearRefusal(target.id);
}

/**
 * 확장이 끼어들 수 없는 화면의 까닭(알 수 있을 때). 브라우저 화면(chrome://)은 주소를 알려 주지 않으므로 넣기 실패의 글로도 가린다.
 * 2026-12-18 Chrome·Edge 159의 글: "Cannot access a chrome:// URL", "Cannot access chrome:// and edge:// URLs",
 * "The extensions gallery cannot be scripted."
 */
function refusalReason(url, error) {
  const u = String(url ?? '');
  if (/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)/i.test(u)) {
    return '확장 프로그램 스토어';
  }
  if (/^(chrome|edge|about|chrome-extension|extension|devtools|view-source|chrome-search|chrome-untrusted):/i.test(u)) return '브라우저 화면';
  if (/^file:/i.test(u)) return '내 PC의 파일';
  if (/\.pdf($|[?#])/i.test(u)) return 'PDF 보기';
  if (/(chrome|edge):\/\//i.test(error)) return '브라우저 화면';
  if (/gallery/i.test(error)) return '브라우저가 막아 둔 화면';
  return '';
}

async function markRefused(tabId, reason) {
  const why = reason ? `이 탭에서는 쓸 수 없습니다(${reason}).` : '이 탭에서는 쓸 수 없습니다.';
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: '!' }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#e5534b' }),
    chrome.action.setTitle({ tabId, title: `${why} 이미지 검색 탭에서 눌러 주세요.` }),
  ]).catch(() => undefined);
}

async function clearRefusal(tabId) {
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: '' }),
    chrome.action.setTitle({ tabId, title: TITLE }),
  ]).catch(() => undefined);
}

/** 찍기는 하나씩 한다. 알림은 찍는 동안 기다린다: 앞 짤의 결과 알림이 다음 짤의 화면에 찍히지 않게. */
let shooting = Promise.resolve();

/** overlay.js가 알린 끈 부분(CSS 화소 rect, 화면 배율 dpr, 두 손가락 확대의 보이는 화면 viewport)을 찍어 잘라 도구로 보낸다. */
async function shoot(tab, rect, dpr, viewport) {
  const shot = shooting.then(() => takeShot(tab, rect, dpr, viewport));
  shooting = shot.then(() => undefined, () => undefined);
  let png;
  try {
    png = await shot;
  } catch {
    await toast(tab.id, SHOT_FAILED, 'error');
    return;
  }
  if (!png) return; // 그 탭이 앞에 없거나, 그림 안에 남은 부분이 너무 작다: 끈 것이 없는 것과 같다
  await toast(tab.id, SENDING, 'busy');
  let answer;
  try {
    answer = await deliver(png, searchTerm(tab.url ?? '', tab.title ?? ''));
  } catch {
    answer = { placed: false, message: NOT_SENT }; // 저장소를 읽지 못하는 것처럼 뜻밖의 실패
  }
  await toast(tab.id, answer.message, answer.placed ? 'ok' : 'error');
}

async function takeShot(tab, rect, dpr, viewport) {
  // 끈 탭이 그 창에서 보이는 탭일 때만 찍는다. 그새 다른 탭이 앞에 왔으면 그 화면을 찍지 않는다.
  const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (active?.id !== tab.id) return null;
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  // 찍힌 것은 보이는 화면이다: 두 손가락으로 확대해 두었으면 끈 사각형을 그 기준으로 옮긴다.
  return cropPng(dataUrl, rect && toVisual(rect, viewport), dpr);
}

/** 찍은 화면(PNG data URL)에서 cropRect만큼 잘라 PNG로. 남는 것이 너무 작으면 null. */
async function cropPng(dataUrl, rect, dpr) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  try {
    const box = cropRect(rect, dpr, { width: bitmap.width, height: bitmap.height });
    if (!box) return null;
    const canvas = new OffscreenCanvas(box.w, box.h);
    canvas.getContext('2d').drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}

/** 도구를 찾아(설정의 toolAddress, 아니면 기억한 lastTool, 아니면 4300~4320) 짤을 보낸다. */
async function deliver(png, name) {
  const { toolAddress = '', lastTool = null } = await chrome.storage.local.get(['toolAddress', 'lastTool']);
  const fetchImpl = fetch.bind(globalThis);
  const base = await findTool(fetchImpl, toolAddress || null, lastTool);
  if (!base) return { placed: false, message: TOOL_OFF };
  if (!toolAddress && base !== lastTool) await chrome.storage.local.set({ lastTool: base });
  const answer = await sendMeme(fetchImpl, base, png, name);
  // 찾은 뒤 보내기 전에 꺼졌으면, 다음에는 처음부터 다시 찾는다.
  if (!toolAddress && answer.message === TOOL_OFF) await chrome.storage.local.remove('lastTool');
  return answer;
}

/** 그 탭에 알림을 띄운다. 탭이 닫혔거나 다른 페이지로 갔으면 넘긴다. */
async function toast(tabId, message, kind) {
  await shooting;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: showToast, args: [message, kind] });
  } catch {
    // 띄울 수 없는 탭이다.
  }
}

/**
 * 탭 위쪽 가운데의 작은 알림. executeScript의 func로 그 탭에 들어가므로 이 함수 밖의 것을 쓰지 않는다.
 * kind: 'busy'(보내는 중, 결과가 오면 바뀐다) | 'ok' | 'error'. 결과는 4초(실패는 5초) 뒤 걷힌다.
 */
function showToast(message, kind) {
  const state = (globalThis.__clubMemeToast ??= {});
  clearTimeout(state.timer);
  if (!state.host || !state.host.isConnected) {
    const host = document.createElement('club-meme-toast');
    host.style.cssText = 'all: initial; position: fixed; top: 16px; left: 0; right: 0; z-index: 2147483647;'
      + ' display: flex; justify-content: center; pointer-events: none;';
    // 페이지의 CSS가 닿지 않고, 페이지의 스크립트가 알림 글(활동 폴더 이름이 든다)을 읽지 못하게 닫힌 그림자 안에 둔다.
    // 글은 확장의 격리된 세계에 있는 __clubMemeToast로만 닿는다(시험도 그쪽에서 읽는다).
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
<style>
  .toast {
    box-sizing: border-box; display: flex; align-items: flex-start; gap: 10px;
    max-width: min(480px, calc(100vw - 32px)); padding: 10px 15px 10px 13px; border-radius: 10px;
    background: #232d2a; border: 1px solid #3a4743; color: #eef2f0;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    font: 14px/1.45 'Pretendard Variable', Pretendard, SUIT, 'Malgun Gothic', sans-serif;
    word-break: keep-all; overflow-wrap: anywhere;
    animation: club-meme-in 200ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .mark { flex: none; width: 8px; height: 8px; margin-top: 6.5px; border-radius: 50%; }
  .toast[data-kind='ok'] .mark { background: #43b075; }
  .toast[data-kind='error'] .mark { background: #e5534b; }
  .toast[data-kind='busy'] .mark {
    width: 10px; height: 10px; margin-top: 5.5px; box-sizing: border-box;
    border: 2px solid #9aa8a3; border-top-color: transparent;
    animation: club-meme-spin 900ms linear infinite;
  }
  @keyframes club-meme-in { from { opacity: 0; transform: translateY(-6px); } }
  @keyframes club-meme-spin { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) {
    .toast, .toast[data-kind='busy'] .mark { animation: none; }
  }
</style>
<div class="toast"><span class="mark" aria-hidden="true"></span><span class="text"></span></div>`;
    state.host = host;
    state.box = root.querySelector('.toast');
    state.text = root.querySelector('.text');
    document.documentElement.appendChild(host);
  }
  state.box.dataset.kind = kind;
  state.box.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  state.text.textContent = message;
  const host = state.host;
  state.timer = setTimeout(() => host.remove(), kind === 'busy' ? 30_000 : kind === 'error' ? 5000 : 4000);
}

// 시험(tests/extension/browser.test.ts)이 서비스 워커 안에서 부른다. 서비스 워커의 전역은 웹 페이지의 세계에도,
// 확장이 페이지에 넣은 스크립트의 격리된 세계에도 없다.
globalThis.clubMeme = { start, shoot, cropPng, deliver };
