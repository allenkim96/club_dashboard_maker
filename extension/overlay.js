// 검색 탭에 띄우는 끄는 막. background.js가 chrome.scripting.executeScript({ files: ['overlay.js'] })로 넣는
// 보통 스크립트다(모듈이 아니어서 lib/를 가져오지 못한다). 그리기와 끈 사각형 알리기만 한다.
// 찍기·자르기·보내기는 background.js가 한다.
(() => {
  // 이미 떠 있으면 하나 더 띄우지 않는다. 떠 있는 막 자신을 적어 두어, 페이지가 막을 지워 버렸으면 다시 띄울 수 있다.
  const FLAG = '__clubMemeOverlay';
  if (globalThis[FLAG]?.isConnected) return;

  /** lib/crop.js의 MIN_CROP과 같은 값(실제 화소). 이보다 작게 끌면 아무것도 보내지 않고 그만둔다. */
  const MIN_CROP = 8;
  /** 화면 배율. 막이 떠 있는 동안 확대·축소할 수도 있어 쓸 때마다 읽는다. */
  const scale = () => window.devicePixelRatio || 1;
  /**
   * 두 손가락 확대(pinch zoom)의 보이는 화면. 끈 사각형은 배치 화면 기준(clientX/Y)이고 찍히는 것은 보이는 화면이라,
   * background.js가 lib/crop.js의 toVisual로 옮긴다. 여기서는 크기 표와 너무 작은 끌기를 가리는 데만 쓴다.
   */
  const viewport = () => {
    const vv = window.visualViewport;
    return vv ? { offsetLeft: vv.offsetLeft, offsetTop: vv.offsetTop, scale: vv.scale } : null;
  };
  const pinch = () => viewport()?.scale || 1;

  // 앞서 띄운 결과 알림이 남아 있으면 걷는다: 이번에 찍는 화면에 들어가지 않게.
  for (const old of document.querySelectorAll('club-meme-toast')) old.remove();

  const host = document.createElement('club-meme-overlay');
  globalThis[FLAG] = host;
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; display: block;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  .veil {
    position: fixed; inset: 0; cursor: crosshair;
    background: rgba(17, 23, 21, 0.46);
    font-family: 'Pretendard Variable', Pretendard, SUIT, 'Malgun Gothic', sans-serif;
    -webkit-user-select: none; user-select: none; touch-action: none;
  }
  .veil.dragging { background: transparent; }
  .hint {
    position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: 12px;
    padding: 9px 14px; border-radius: 10px;
    background: #232d2a; border: 1px solid #3a4743; color: #eef2f0;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    font-size: 14px; line-height: 1.4; white-space: nowrap; pointer-events: none;
  }
  .hint .quit { color: #9aa8a3; font-size: 13px; }
  kbd {
    font: inherit; font-size: 11.5px; color: #eef2f0;
    padding: 1px 6px; margin-right: 4px; border-radius: 5px;
    background: #2e3936; border: 1px solid #3a4743;
  }
  .veil.dragging .hint { display: none; }
  .box {
    position: fixed; display: none; box-sizing: border-box;
    border: 1.5px solid #3f83f8;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.55) inset, 0 0 0 200vmax rgba(17, 23, 21, 0.46);
  }
  .veil.dragging .box { display: block; }
  .size {
    position: absolute; right: -1.5px; top: calc(100% + 6px);
    padding: 2px 7px; border-radius: 5px;
    background: #232d2a; color: #eef2f0; font-size: 11.5px; line-height: 1.5;
    font-variant-numeric: tabular-nums; white-space: nowrap;
  }
  .box.low .size { top: auto; bottom: calc(100% + 6px); }
</style>
<div class="veil" part="veil">
  <div class="hint" role="status">보낼 부분을 끌어 주세요<span class="quit"><kbd>Esc</kbd>그만두기</span></div>
  <div class="box"><span class="size"></span></div>
</div>`;
  const veil = root.querySelector('.veil');
  const box = root.querySelector('.box');
  const size = root.querySelector('.size');

  let start = null;
  let rect = null;

  const draw = (x, y) => {
    rect = {
      x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y),
    };
    box.style.left = `${rect.x}px`;
    box.style.top = `${rect.y}px`;
    box.style.width = `${rect.w}px`;
    box.style.height = `${rect.h}px`;
    // 크기 표는 실제로 보낼 화소로 적는다. 화면 아래 끝에 닿으면 사각형 위로 올린다.
    const px = pinch() * scale();
    size.textContent = `${Math.round(rect.w * px)} × ${Math.round(rect.h * px)}`;
    box.classList.toggle('low', rect.y + rect.h > window.innerHeight - 32);
  };

  const onDown = (e) => {
    if (e.button !== 0) {
      close(); // 오른쪽 단추 등은 그만두기
      return;
    }
    e.preventDefault();
    start = { x: e.clientX, y: e.clientY };
    veil.setPointerCapture(e.pointerId);
    veil.classList.add('dragging');
    draw(e.clientX, e.clientY);
  };
  const onMove = (e) => {
    if (start) draw(e.clientX, e.clientY);
  };
  const onUp = (e) => {
    if (!start) return;
    draw(e.clientX, e.clientY);
    const picked = rect;
    const dpr = scale();
    const view = viewport();
    close();
    const px = (view?.scale || 1) * dpr;
    if (picked.w * px < MIN_CROP || picked.h * px < MIN_CROP) return; // 아주 작게 끌면 그만둔 것
    // 끄는 사이 앞의 결과 알림이 떴으면 그것도 걷고, 막이 화면에서 사라진 뒤에 찍도록 두 프레임을 기다렸다가 알린다.
    for (const old of document.querySelectorAll('club-meme-toast')) old.remove();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      chrome.runtime.sendMessage({ type: 'club-meme:crop', rect: picked, dpr, viewport: view }).catch(() => undefined);
    }));
  };
  const onKey = (e) => {
    if (!e.isTrusted || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  const onWheel = (e) => {
    if (start) e.preventDefault(); // 끄는 동안에는 화면이 밀리지 않게(끌기 전에는 스크롤해서 자리를 고를 수 있다)
  };
  const onHidden = () => {
    if (document.visibilityState === 'hidden') close();
  };

  function close() {
    start = null;
    host.remove();
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onHidden);
    if (globalThis[FLAG] === host) globalThis[FLAG] = null;
  }

  /** 사람이 한 입력만 받는다: 페이지의 스크립트가 만든 가짜 끌기로 다른 부분을 보내게 하지 못한다. */
  const real = (fn) => (e) => {
    if (e.isTrusted) fn(e);
  };
  veil.addEventListener('pointerdown', real(onDown));
  veil.addEventListener('pointermove', real(onMove));
  veil.addEventListener('pointerup', real(onUp));
  veil.addEventListener('pointercancel', real(() => close()));
  veil.addEventListener('contextmenu', (e) => e.preventDefault());
  veil.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onHidden);
  document.documentElement.appendChild(host);
})();
