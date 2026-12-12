// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { GifFile } from '../../src/core/gifRules';
import type { AssetInfo } from '../../src/core/library';
import type { CutFile, VideoSheet } from '../../src/core/video';
import { api, ApiError } from '../../src/web/api';
import { FilmStrip } from '../../src/web/FilmStrip';
import { addMarker, frameAtX, initialRange, moveMarker, moveRange, removeMarker, spreadBadges, xOfFrame } from '../../src/web/filmstripRules';

const ACTIVITY = '20260524 베르힐 영종 CC';
const VIDEO: AssetInfo = {
  ref: { root: 'activity', path: '영상/스윙 1.mp4' }, aliases: [], kind: 'video', name: '스윙 1.mp4',
  bytes: 10, width: 0, height: 0, takenAt: 1, topLuma: null,
};
const SHEET: VideoSheet = {
  key: 'k1', frameCount: 300, fps: 30, duration: 10, width: 1080, height: 1920, previewWidth: 270, previewHeight: 480,
  motion: Array.from({ length: 300 }, (_, i) => (i > 50 && i < 190 ? 0.8 : 0.05)),
  candidates: [60, 90, 120, 150, 180],
};
const STRIP_WIDTH = 1000; // 띠 폭 1000px, 프레임 300개: 프레임 f의 칸은 f × 10/3 px에서 시작한다
const cut = (f: number): CutFile => ({ src: { root: 'activity', path: `등록/_도구/컷/스윙 1-abcdef-f${String(f).padStart(5, '0')}.jpg` }, t: Math.round((f / 30) * 1000) / 1000, width: 1080, height: 1920 });

describe('filmstrip rules', () => {
  test('moveMarker stops one frame short of its neighbours and at the ends', () => {
    expect(moveMarker([10, 20, 30], 1, 5, 100)).toEqual([10, 11, 30]);
    expect(moveMarker([10, 20, 30], 1, 99, 100)).toEqual([10, 29, 30]);
    expect(moveMarker([10, 20, 30], 2, 500, 100)).toEqual([10, 20, 99]);
    expect(moveMarker([10, 20, 30], 0, -4, 100)).toEqual([0, 20, 30]);
  });

  test('addMarker fills the widest gap; six is the limit', () => {
    expect(addMarker([10, 20, 80, 90], 100)).toEqual({ markers: [10, 20, 50, 80, 90], added: 50 });
    expect(addMarker([1, 2, 3, 4, 5, 6], 100)).toBeNull();
    // 가장 넓은 빈 곳이 끝 쪽이면 거기에
    expect(addMarker([2, 4], 100)).toEqual({ markers: [2, 4, 52], added: 52 });
    // 빈 프레임이 없으면 더할 수 없다
    expect(addMarker([0, 1, 2], 3)).toBeNull();
  });

  test('removeMarker keeps at least one', () => {
    expect(removeMarker([10, 20, 30], 1)).toEqual([10, 30]);
    expect(removeMarker([10, 20], 0)).toEqual([20]);
    expect(removeMarker([10], 0)).toBeNull();
  });

  test('frameAtX maps the strip width onto frames', () => {
    expect(frameAtX(0, 1000, 300)).toBe(0);
    expect(frameAtX(3.33, 1000, 300)).toBe(0);
    expect(frameAtX(3.34, 1000, 300)).toBe(1);
    expect(frameAtX(500, 1000, 300)).toBe(150);
    expect(frameAtX(999.9, 1000, 300)).toBe(299);
    expect(frameAtX(-20, 1000, 300)).toBe(0);
    expect(frameAtX(1400, 1000, 300)).toBe(299);
  });

  test('moveRange keeps the range between half a second and ten seconds', () => {
    expect(moveRange({ from: 30, to: 90 }, 'from', 85, 600, 30)).toEqual({ from: 76, to: 90 });
    expect(moveRange({ from: 30, to: 90 }, 'to', 500, 600, 30)).toEqual({ from: 30, to: 329 });
    expect(moveRange({ from: 30, to: 90 }, 'both', 560, 600, 30)).toEqual({ from: 539, to: 599 });
    expect(moveRange({ from: 30, to: 90 }, 'from', -9, 600, 30)).toEqual({ from: 0, to: 90 });
    expect(moveRange({ from: 30, to: 90 }, 'to', 10, 600, 30)).toEqual({ from: 30, to: 44 });
    expect(moveRange({ from: 400, to: 590 }, 'to', 700, 600, 30)).toEqual({ from: 400, to: 599 });
    expect(moveRange({ from: 30, to: 90 }, 'both', -5, 600, 30)).toEqual({ from: 0, to: 60 });
  });

  test('spreadBadges keeps close badges apart, in order and inside the strip', () => {
    const width = 1392;
    const centers = [600, 606, 612, 618, 624].map((f) => xOfFrame(f + 0.5, width, 1200)); // 7px apart
    const out = spreadBadges(centers, width, 26);
    expect(out).toHaveLength(5);
    for (let k = 1; k < out.length; k++) expect(out[k]! - out[k - 1]!).toBeGreaterThanOrEqual(30 - 1e-9); // 26 + 4 gap
    for (const x of out) {
      expect(x).toBeGreaterThanOrEqual(13);
      expect(x).toBeLessThanOrEqual(width - 13);
    }
    // 무리의 가운데는 제자리에 남는다
    expect((out[0]! + out[4]!) / 2).toBeCloseTo((centers[0]! + centers[4]!) / 2, 6);
    // 끝에 몰린 것은 띠 안으로 밀린다
    const atStart = spreadBadges([0.5, 1.7, 2.9], width, 26);
    expect(atStart).toEqual([13, 43, 73]);
    const atEnd = spreadBadges([width - 2, width - 1], width, 26);
    expect(atEnd).toEqual([width - 43, width - 13]);
  });

  test('spreadBadges leaves badges that are far apart exactly over their frames', () => {
    const centers = [100, 300, 500, 700, 900].map((f) => xOfFrame(f + 0.5, 1392, 1200));
    expect(spreadBadges(centers, 1392, 26)).toEqual(centers);
    expect(spreadBadges([], 1392, 26)).toEqual([]);
  });

  test('initialRange wraps the candidates and respects the limits', () => {
    expect(initialRange([60, 90, 120, 150, 180], 300, 30)).toEqual({ from: 51, to: 189 });
    expect(initialRange([3, 200], 300, 30)).toEqual({ from: 0, to: 209 }); // 앞 끝에서 자른다
    expect(initialRange([100, 101], 300, 30)).toEqual({ from: 91, to: 110 }); // 20프레임: 그대로
    expect(initialRange([100], 300, 30)).toEqual({ from: 91, to: 109 });
    expect(initialRange([298], 300, 30)).toEqual({ from: 285, to: 299 }); // 뒤 끝에서 자르고 0.5초로 넓힌다
    // 10초(300프레임)를 넘으면 가운데를 남긴다
    const long = initialRange([100, 900], 1200, 30);
    expect(long.to - long.from + 1).toBe(300);
    expect(long).toEqual({ from: 351, to: 650 }); // 91…909의 가운데
    // 0.5초(15프레임)보다 짧으면 넓힌다
    const short = initialRange([5], 300, 1 * 30);
    expect(short.to - short.from + 1).toBeGreaterThanOrEqual(15);
    expect(initialRange([], 300, 30)).toEqual({ from: 140, to: 158 });
    // 영상이 0.5초보다 짧으면 영상 전체
    expect(initialRange([4], 10, 30)).toEqual({ from: 0, to: 9 });
  });
});

// jsdom에는 showModal이 없다: 브라우저처럼 open을 켜고 끄고, 닫을 때 close 이벤트를 보낸다.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  // 띠는 폭 1000px, 화면 왼쪽 끝에 놓였다고 한다.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const w = this.classList.contains('film-frames') ? STRIP_WIDTH : 0;
    return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: 72, width: w, height: 72, toJSON: () => ({}) } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const frameOf = (img: Element) => Number(new URL((img as HTMLImageElement).src).searchParams.get('i'));
const preview = () => screen.getByRole('img', { name: /^미리 보기/ });
const resultFrames = () => within(screen.getByRole('list', { name: '넣을 모습' })).getAllByRole('img').map(frameOf);
const marker = (name: string | RegExp) => screen.getByRole('slider', { name });
const markers = () => screen.getAllByRole('slider').map((s) => Number(s.getAttribute('aria-valuenow')));
const mainButton = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

type Props = Partial<React.ComponentProps<typeof FilmStrip>>;

async function open(props: Props = {}) {
  vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
  const handlers = { onSequence: vi.fn(), onGif: vi.fn(), onClose: vi.fn() };
  render(<FilmStrip activity={ACTIVITY} video={VIDEO} {...handlers} {...props} />);
  await screen.findAllByRole('slider');
  return handlers;
}

describe('FilmStrip', () => {
  test('opens with the candidates marked and the first one chosen', async () => {
    let finish: (s: VideoSheet) => void = () => {};
    const sheet = vi.spyOn(api, 'videoSheet').mockReturnValue(new Promise((r) => { finish = r; }));
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    expect(sheet).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref);
    expect(screen.getByText('영상을 펼치는 중입니다')).toBeTruthy();
    expect(screen.queryAllByRole('slider')).toHaveLength(0);

    await act(async () => finish(SHEET));
    expect(screen.queryByText('영상을 펼치는 중입니다')).toBeNull();
    expect(screen.getAllByRole('slider').map((s) => s.getAttribute('aria-label'))).toEqual([
      '컷 1, 2.0초', '컷 2, 3.0초', '컷 3, 4.0초', '컷 4, 5.0초', '컷 5, 6.0초',
    ]);
    expect(markers()).toEqual([60, 90, 120, 150, 180]);
    expect(marker('컷 1, 2.0초').getAttribute('aria-current')).toBe('true');
    expect(marker('컷 2, 3.0초').getAttribute('aria-current')).toBeNull();
    // 큰 미리 보기는 고른 컷, 넣을 모습은 다섯 컷. 프레임 주소는 시트의 key를 싣는다.
    expect(frameOf(preview())).toBe(60);
    expect(new URL((preview() as HTMLImageElement).src).searchParams.get('k')).toBe('k1');
    expect(resultFrames()).toEqual([60, 90, 120, 150, 180]);
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(false);
  });

  test('a sheet left over from a remount (StrictMode) does not put moved markers back', async () => {
    // 개발 빌드의 StrictMode는 열 때 효과를 두 번 돌린다: 시트 요청이 둘 나간다. 늦게 온 첫 답이 옮긴 표시를 되돌리면 안 된다.
    const finishes: ((s: VideoSheet) => void)[] = [];
    vi.spyOn(api, 'videoSheet').mockImplementation(() => new Promise((r) => { finishes.push(r); }));
    render(<StrictMode><FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} /></StrictMode>);
    expect(finishes).toHaveLength(2);
    await act(async () => finishes[1]!(SHEET));
    act(() => marker('컷 2, 3.0초').focus());
    fireEvent.keyDown(marker('컷 2, 3.0초'), { key: 'ArrowRight' });
    expect(markers()).toEqual([60, 91, 120, 150, 180]);
    await act(async () => finishes[0]!(SHEET));
    expect(markers()).toEqual([60, 91, 120, 150, 180]);
    expect(marker(/^컷 2,/).getAttribute('aria-current')).toBe('true');
  });

  test('arrow keys move the chosen marker by one frame, shift by ten', async () => {
    const user = userEvent.setup();
    await open();
    act(() => marker('컷 2, 3.0초').focus());
    expect(marker('컷 2, 3.0초').getAttribute('aria-current')).toBe('true'); // 초점을 받은 표시가 고른 표시다
    await user.keyboard('{ArrowRight}');
    expect(markers()).toEqual([60, 91, 120, 150, 180]);
    expect(frameOf(preview())).toBe(91);
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(markers()).toEqual([60, 81, 120, 150, 180]);
    expect(marker('컷 2, 2.7초')).toBe(document.activeElement);
    // 이웃 표시(60) 바로 다음에서 멈춘다
    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}');
    expect(markers()).toEqual([60, 61, 120, 150, 180]);
    expect(resultFrames()).toEqual([60, 61, 120, 150, 180]);
  });

  test('dragging a marker updates the preview and the result row', async () => {
    await open();
    const third = marker('컷 3, 4.0초');
    // 프레임 120의 칸 가운데(401.7px)를 잡아 50px 오른쪽으로 끈다: 15프레임
    fireEvent.pointerDown(third, { pointerId: 1, button: 0, clientX: 401.7 });
    expect(third.getAttribute('aria-current')).toBe('true');
    fireEvent.pointerMove(third, { pointerId: 1, clientX: 451.7 });
    expect(markers()).toEqual([60, 90, 135, 150, 180]);
    expect(frameOf(preview())).toBe(135);
    expect(resultFrames()).toEqual([60, 90, 135, 150, 180]);
    // 이웃(150)을 넘지 못한다
    fireEvent.pointerMove(third, { pointerId: 1, clientX: 900 });
    expect(markers()).toEqual([60, 90, 149, 150, 180]);
    fireEvent.pointerUp(third, { pointerId: 1, clientX: 900 });
    fireEvent.pointerMove(third, { pointerId: 1, clientX: 100 });
    expect(markers()).toEqual([60, 90, 149, 150, 180]); // 놓은 뒤에는 따라오지 않는다
  });

  test('hovering the strip previews that frame and leaving restores the chosen cut', async () => {
    await open();
    const strip = document.querySelector('.film-frames') as HTMLElement;
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 500 });
    expect(frameOf(preview())).toBe(150);
    fireEvent.pointerLeave(strip, { pointerId: 1 });
    expect(frameOf(preview())).toBe(60);
  });

  test('after hovering or dragging, the arrow keys show the moved cut in the preview', async () => {
    const user = userEvent.setup();
    await open();
    const strip = document.querySelector('.film-frames') as HTMLElement;
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 500 });
    expect(frameOf(preview())).toBe(150);
    act(() => marker('컷 2, 3.0초').focus());
    await user.keyboard('{ArrowRight}');
    expect(frameOf(preview())).toBe(91);
    // 끌기를 끝낸 뒤 손이 띠 위에 남아 있어도 미리 보기는 컷이다
    const third = marker('컷 3, 4.0초');
    fireEvent.pointerDown(third, { pointerId: 3, button: 0, clientX: 401.7 });
    fireEvent.pointerMove(third, { pointerId: 3, clientX: 900 });
    fireEvent.pointerUp(third, { pointerId: 3, clientX: 900 });
    expect(markers()).toEqual([60, 91, 149, 150, 180]);
    expect(frameOf(preview())).toBe(149);
    act(() => marker('컷 3, 5.0초').focus());
    await user.keyboard('{ArrowLeft}');
    expect(frameOf(preview())).toBe(148);
  });

  test('close cuts on a long clip keep every badge apart, and each can be chosen and dragged', async () => {
    const long: VideoSheet = { ...SHEET, frameCount: 1200, duration: 40, motion: new Array<number>(1200).fill(0), candidates: [600, 606, 612, 618, 624] };
    vi.spyOn(api, 'videoSheet').mockResolvedValue(long);
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    const badges = await screen.findAllByRole('slider');
    const lefts = badges.map((b) => parseFloat(b.style.left));
    for (let k = 1; k < lefts.length; k++) expect(lefts[k]! - lefts[k - 1]!).toBeGreaterThanOrEqual(26);
    for (const x of lefts) expect(x >= 13 && x <= STRIP_WIDTH - 13).toBe(true);
    // 띠 위의 표시는 그 프레임 한 칸의 가운데에 그대로 있다(폭은 한 프레임, CSS가 보이도록 최소 폭을 준다)
    const cuts = [...document.querySelectorAll<HTMLElement>('.film-cut')];
    expect(cuts.map((c) => parseFloat(c.style.left))).toEqual([600, 606, 612, 618, 624].map((f) => Number((((f + 0.5) / 1200) * 100).toFixed(4))));
    expect(cuts[0]!.style.getPropertyValue('--cell')).toBe(`${(100 / 1200).toFixed(4)}%`);
    expect(cuts[0]!.classList.contains('is-chosen')).toBe(true);
    // 네 번째를 누르면 고르고, 끌면 옮긴다(1000px에 1200프레임: 50px = 60프레임)
    const fourth = marker('컷 4, 20.6초');
    fireEvent.pointerDown(fourth, { pointerId: 4, button: 0, clientX: lefts[3]! });
    expect(fourth.getAttribute('aria-current')).toBe('true');
    expect(cuts[3]!.classList.contains('is-chosen')).toBe(true);
    fireEvent.pointerMove(fourth, { pointerId: 4, clientX: lefts[3]! - 50 });
    fireEvent.pointerUp(fourth, { pointerId: 4, clientX: lefts[3]! - 50 });
    expect(markers()).toEqual([600, 606, 612, 613, 624]); // 이웃 바로 뒤에서 멈춘다
    const last = marker('컷 5, 20.8초');
    fireEvent.pointerDown(last, { pointerId: 5, button: 0, clientX: 600 });
    fireEvent.pointerMove(last, { pointerId: 5, clientX: 650 });
    fireEvent.pointerUp(last, { pointerId: 5, clientX: 650 });
    expect(markers()).toEqual([600, 606, 612, 613, 684]);
  });

  test('with three cuts the main button is off and the rule is shown', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.queryByText('연속 컷은 4~6컷입니다.')).toBeNull();
    await user.click(mainButton('이 컷 빼기'));
    await user.click(mainButton('이 컷 빼기'));
    expect(markers()).toEqual([120, 150, 180]);
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(true);
    expect(screen.getByText('연속 컷은 4~6컷입니다.')).toBeTruthy();
    await user.click(mainButton('컷 더하기'));
    expect(markers()).toEqual([60, 120, 150, 180]); // 가장 넓은 빈 곳(0~119)의 가운데
    expect(marker('컷 1, 2.0초').getAttribute('aria-current')).toBe('true'); // 더한 표시를 고른다
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(false);
    expect(screen.queryByText('연속 컷은 4~6컷입니다.')).toBeNull();
    await user.click(mainButton('컷 더하기'));
    await user.click(mainButton('컷 더하기'));
    expect(markers()).toHaveLength(6);
    expect(mainButton('컷 더하기').disabled).toBe(true);
  });

  test('연속 컷으로 넣기 extracts the marked frames and reports them', async () => {
    const user = userEvent.setup();
    let finish: (c: CutFile[]) => void = () => {};
    const extract = vi.spyOn(api, 'extractCuts').mockReturnValue(new Promise((r) => { finish = r; }));
    const { onSequence } = await open();
    act(() => marker('컷 5, 6.0초').focus());
    await user.keyboard('{ArrowRight}');
    await user.click(mainButton('연속 컷으로 넣기'));
    expect(extract).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, [60, 90, 120, 150, 181]);
    expect(screen.getByText('컷을 뽑는 중입니다')).toBeTruthy();
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(true);
    const cuts = [60, 90, 120, 150, 181].map(cut);
    await act(async () => finish(cuts));
    expect(onSequence).toHaveBeenCalledWith(cuts);
  });

  test('a failed extraction shows the sentence and keeps the screen', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'extractCuts').mockRejectedValue(new ApiError(400, '같은 프레임을 두 번 고를 수 없습니다. 다른 프레임을 고르세요.'));
    const { onSequence, onClose } = await open();
    await user.click(mainButton('연속 컷으로 넣기'));
    expect((await screen.findByRole('alert')).textContent).toBe('같은 프레임을 두 번 고를 수 없습니다. 다른 프레임을 고르세요.');
    expect(onSequence).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(markers()).toEqual([60, 90, 120, 150, 180]);
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(false);
  });

  test('switching to 움짤 shows the range with its length and estimated size', async () => {
    const user = userEvent.setup();
    await open();
    expect(mainButton('연속 컷').getAttribute('aria-pressed')).toBe('true');
    await user.click(mainButton('움짤'));
    expect(mainButton('움짤').getAttribute('aria-pressed')).toBe('true');
    // 첫 후보 60 − 9 … 마지막 후보 180 + 9
    expect(screen.getAllByRole('slider').map((s) => s.getAttribute('aria-label'))).toEqual(['시작, 1.7초', '끝, 6.3초', '구간 옮기기']);
    expect(screen.getByText('4.6초')).toBeTruthy(); // 139프레임
    // 360×640, 보통 속도는 한 장 걸러 70장 → 약 4.9MB
    expect(screen.getByText('약 4.9MB')).toBeTruthy();
    expect(mainButton('보통 속도').getAttribute('aria-pressed')).toBe('true');
    await user.click(mainButton('느리게'));
    expect(screen.getByText('약 9.8MB')).toBeTruthy(); // 139장
    expect(mainButton('움짤로 넣기').disabled).toBe(false);
    expect(screen.queryByRole('list', { name: '넣을 모습' })).toBeNull();
  });

  test('the loop preview shows the frames the gif will hold at fifteen a second', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    try {
      vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
      render(<FilmStrip activity={ACTIVITY} video={VIDEO} mode="gif" initialRange={{ from: 100, to: 115, speed: 1 }} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const seen = [frameOf(preview())];
      for (let k = 0; k < 9; k++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(67); });
        seen.push(frameOf(preview()));
      }
      expect(seen).toEqual([100, 102, 104, 106, 108, 110, 112, 114, 100, 102]);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '느리게' })); });
      const slow = [frameOf(preview())];
      for (let k = 0; k < 3; k++) {
        await act(async () => { await vi.advanceTimersByTimeAsync(67); });
        slow.push(frameOf(preview()));
      }
      expect(slow).toEqual([100, 101, 102, 103]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('with reduced motion the loop stands still until 재생 is pressed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
    try {
      vi.spyOn(api, 'videoSheet').mockResolvedValue(SHEET);
      render(<FilmStrip activity={ACTIVITY} video={VIDEO} mode="gif" initialRange={{ from: 100, to: 130, speed: 1 }} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(frameOf(preview())).toBe(100);
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '재생' })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(67); });
      expect(frameOf(preview())).toBe(102);
      expect(screen.getByRole('button', { name: '멈춤' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
      // @ts-expect-error jsdom에는 원래 없다
      delete window.matchMedia;
    }
  });

  test('arrow keys on a handle move it by one frame and stop at the limits', async () => {
    const user = userEvent.setup();
    await open({ mode: 'gif' });
    const start = () => marker(/^시작/);
    const end = () => marker(/^끝/);
    act(() => start().focus());
    await user.keyboard('{ArrowRight}');
    expect(start().getAttribute('aria-valuenow')).toBe('52');
    expect(start().getAttribute('aria-label')).toBe('시작, 1.7초');
    expect(frameOf(preview())).toBe(52);
    await user.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}');
    expect(start().getAttribute('aria-valuenow')).toBe('0'); // 영상 처음에서 멈춘다
    // 시작을 끝 쪽으로: 0.5초(15프레임) 길이에서 멈춘다
    for (let k = 0; k < 20; k++) await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(start().getAttribute('aria-valuenow')).toBe('175');
    expect(screen.getByText('0.5초')).toBeTruthy();
    // 끝을 뒤로: 영상 끝(299)에서 멈춘다
    act(() => end().focus());
    for (let k = 0; k < 15; k++) await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(end().getAttribute('aria-valuenow')).toBe('299');
    // 시작을 앞으로: 10초(300프레임) 길이에서 멈춘다
    act(() => start().focus());
    for (let k = 0; k < 20; k++) await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(start().getAttribute('aria-valuenow')).toBe('0');
    expect(screen.getByText('10.0초')).toBeTruthy();
    // 구간 통째로: 길이를 지키며 옮긴다
    act(() => marker('구간 옮기기').focus());
    await user.keyboard('{ArrowRight}');
    expect([start(), end()].map((h) => h.getAttribute('aria-valuenow'))).toEqual(['0', '299']);
  }, 20_000); // 키를 60번 가까이 누른다(jsdom에서 한 번에 약 80ms): 혼자 돌려도 4.5초라 기본 5초에 너무 가깝다

  test('dragging the middle of the range moves it whole', async () => {
    await open({ mode: 'gif' });
    const body = marker('구간 옮기기');
    fireEvent.pointerDown(body, { pointerId: 2, button: 0, clientX: 400 });
    fireEvent.pointerMove(body, { pointerId: 2, clientX: 500 }); // 30프레임
    fireEvent.pointerUp(body, { pointerId: 2, clientX: 500 });
    expect(marker(/^시작/).getAttribute('aria-valuenow')).toBe('81');
    expect(marker(/^끝/).getAttribute('aria-valuenow')).toBe('219');
  });

  test('움짤로 넣기 makes the gif for the chosen range and speed and reports it', async () => {
    const user = userEvent.setup();
    let finish: (g: GifFile) => void = () => {};
    const make = vi.spyOn(api, 'makeGif').mockReturnValue(new Promise((r) => { finish = r; }));
    const { onGif } = await open({ mode: 'gif' });
    await user.click(mainButton('느리게'));
    await user.click(mainButton('움짤로 넣기'));
    expect(make).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, { from: 51, to: 189, speed: 0.5 });
    expect(screen.getByText('움짤을 만드는 중입니다')).toBeTruthy();
    const gif: GifFile = { src: { root: 'activity', path: '등록/_도구/움짤/스윙 1-abcdef-f00051-00189-x05.gif' }, from: 51, to: 189, speed: 0.5, width: 360, height: 640, bytes: 9_000_000 };
    await act(async () => finish(gif));
    expect(onGif).toHaveBeenCalledWith(gif);
  });

  test('lockMode hides the 연속 컷 / 움짤 switch', async () => {
    await open({ lockMode: true, mode: 'gif', initialRange: { from: 30, to: 89, speed: 0.5 }, submitLabel: '구간 바꾸기' });
    expect(screen.queryByRole('button', { name: '연속 컷' })).toBeNull();
    expect(screen.queryByRole('button', { name: '움짤' })).toBeNull();
    expect(marker(/^시작/).getAttribute('aria-label')).toBe('시작, 1.0초');
    expect(marker(/^끝/).getAttribute('aria-label')).toBe('끝, 3.0초');
    expect(mainButton('느리게').getAttribute('aria-pressed')).toBe('true');
    expect(mainButton('구간 바꾸기')).toBeTruthy();
    cleanup();
    await open({ lockMode: true, initialFrames: [10, 20, 30, 40] });
    expect(screen.queryByRole('button', { name: '움짤' })).toBeNull();
    expect(markers()).toEqual([10, 20, 30, 40]);
  });

  test('a stored range past the end of a shorter replacement video falls back to the proposed range', async () => {
    const short: VideoSheet = { ...SHEET, frameCount: 120, duration: 4, motion: new Array<number>(120).fill(0), candidates: [30, 45, 60, 75, 90] };
    vi.spyOn(api, 'videoSheet').mockResolvedValue(short);
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} mode="gif" lockMode initialRange={{ from: 150, to: 250, speed: 0.5 }} submitLabel="구간 바꾸기" onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    const proposed = initialRange(short.candidates, 120, 30);
    expect(Number(marker(/^시작/).getAttribute('aria-valuenow'))).toBe(proposed.from);
    expect(Number(marker(/^끝/).getAttribute('aria-valuenow'))).toBe(proposed.to);
    expect(proposed.to).toBeLessThan(120);
    expect(mainButton('느리게').getAttribute('aria-pressed')).toBe('true'); // 속도는 그대로
    expect(mainButton('구간 바꾸기').disabled).toBe(false);
  });

  test('stored cuts past the end of a shorter replacement video fall back to the proposed cuts', async () => {
    const short: VideoSheet = { ...SHEET, frameCount: 120, duration: 4, motion: new Array<number>(120).fill(0), candidates: [30, 45, 60, 75, 90] };
    vi.spyOn(api, 'videoSheet').mockResolvedValue(short);
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} lockMode initialFrames={[10, 20, 200, 250]} submitLabel="컷 바꾸기" onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    expect(markers()).toEqual([30, 45, 60, 75, 90]);
    expect(mainButton('컷 바꾸기').disabled).toBe(false);
  });

  const GIF_TOO_SHORT = '이 영상은 0.5초보다 짧아 움짤을 만들 수 없습니다. 0.5초보다 긴 영상을 고르세요.';
  const CUTS_TOO_SHORT = '이 영상은 너무 짧아 연속 컷 4컷을 고를 수 없습니다. 더 긴 영상을 고르세요.';
  const tiny = (frameCount: number): VideoSheet => ({
    ...SHEET, frameCount, duration: frameCount / 30, motion: new Array<number>(frameCount).fill(0), candidates: [],
  });

  test('a clip shorter than half a second offers 움짤 switched off, with the reason', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'videoSheet').mockResolvedValue(tiny(14));
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    const gifMode = mainButton('움짤');
    expect(gifMode.disabled).toBe(true);
    const note = screen.getByText(GIF_TOO_SHORT);
    expect(gifMode.getAttribute('aria-describedby')).toBe(note.id);
    await user.click(gifMode);
    expect(mainButton('연속 컷').getAttribute('aria-pressed')).toBe('true');
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(false); // 연속 컷은 된다
    cleanup();
    vi.spyOn(api, 'videoSheet').mockResolvedValue(tiny(15)); // 꼭 0.5초면 된다
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    expect(mainButton('움짤').disabled).toBe(false);
    expect(screen.queryByText(GIF_TOO_SHORT)).toBeNull();
  });

  test('a clip of fewer than four frames offers neither 연속 컷 nor 움짤, and says why', async () => {
    vi.spyOn(api, 'videoSheet').mockResolvedValue(tiny(3));
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    expect(mainButton('연속 컷').disabled).toBe(true);
    expect(mainButton('움짤').disabled).toBe(true);
    expect(mainButton('연속 컷').getAttribute('aria-describedby')).toBe(screen.getByText(CUTS_TOO_SHORT).id);
    expect(mainButton('연속 컷으로 넣기').disabled).toBe(true);
    expect(screen.queryByText('연속 컷은 4~6컷입니다.')).toBeNull(); // 따를 수 없는 규칙 대신 까닭을 말한다
  });

  test('구간 바꾸기 on a clip too short for a gif keeps the button off and says why', async () => {
    const onGif = vi.fn();
    const make = vi.spyOn(api, 'makeGif');
    vi.spyOn(api, 'videoSheet').mockResolvedValue(tiny(10));
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} mode="gif" lockMode initialRange={{ from: 20, to: 49, speed: 1 }} submitLabel="구간 바꾸기" onSequence={vi.fn()} onGif={onGif} onClose={vi.fn()} />);
    await screen.findAllByRole('slider');
    expect(screen.getByText(GIF_TOO_SHORT)).toBeTruthy();
    expect(mainButton('구간 바꾸기').disabled).toBe(true);
    fireEvent.click(mainButton('구간 바꾸기'));
    expect(make).not.toHaveBeenCalled();
    expect(onGif).not.toHaveBeenCalled();
  });

  test('이 컷만 사진으로 넣기 appears only with its handler and extracts the chosen frame', async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.queryByRole('button', { name: '이 컷만 사진으로 넣기' })).toBeNull();
    cleanup();
    const extract = vi.spyOn(api, 'extractCuts').mockResolvedValue([cut(90)]);
    const onSinglePhoto = vi.fn();
    await open({ onSinglePhoto });
    act(() => marker('컷 2, 3.0초').focus());
    await user.click(mainButton('이 컷만 사진으로 넣기'));
    expect(extract).toHaveBeenCalledWith(ACTIVITY, VIDEO.ref, [90]);
    await waitFor(() => expect(onSinglePhoto).toHaveBeenCalledWith(cut(90)));
  });

  test('a failed sheet shows the server sentence and only 닫기', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'videoSheet').mockRejectedValue(new ApiError(500, '영상을 읽을 수 없습니다. 파일이 깨졌거나 영상이 아닙니다.'));
    const onClose = vi.fn();
    render(<FilmStrip activity={ACTIVITY} video={VIDEO} onSequence={vi.fn()} onGif={vi.fn()} onClose={onClose} />);
    expect((await screen.findByRole('alert')).textContent).toBe('영상을 읽을 수 없습니다. 파일이 깨졌거나 영상이 아닙니다.');
    expect(screen.queryByText('영상을 펼치는 중입니다')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['닫기']);
    await user.click(mainButton('닫기'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('if the browser closes the screen while cuts are being made, it opens again and the cuts still arrive', async () => {
    const user = userEvent.setup();
    let finish: (c: CutFile[]) => void = () => {};
    vi.spyOn(api, 'extractCuts').mockReturnValue(new Promise((r) => { finish = r; }));
    const { onSequence, onClose } = await open();
    const dialog = document.querySelector('dialog')!;
    await user.click(mainButton('연속 컷으로 넣기'));
    expect(document.activeElement).toBe(dialog); // 꺼진 단추 대신 화면이 초점을 받는다
    act(() => dialog.close()); // 크롬이 cancel 없이 닫는 경우
    expect(dialog.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    const cuts = [60, 90, 120, 150, 180].map(cut);
    await act(async () => finish(cuts));
    expect(onSequence).toHaveBeenCalledWith(cuts);
  });

  test('Esc closes, but not while cuts or a gif are being made', async () => {
    const user = userEvent.setup();
    let finish: (c: CutFile[]) => void = () => {};
    vi.spyOn(api, 'extractCuts').mockReturnValue(new Promise((r) => { finish = r; }));
    let finishGif: (g: GifFile) => void = () => {};
    vi.spyOn(api, 'makeGif').mockReturnValue(new Promise((r) => { finishGif = r; }));
    const { onClose } = await open();
    const dialog = document.querySelector('dialog')!;
    expect(dialog.open).toBe(true);

    await user.click(mainButton('연속 컷으로 넣기'));
    const blocked = new Event('cancel', { cancelable: true });
    fireEvent(dialog, blocked);
    expect(blocked.defaultPrevented).toBe(true);
    const key = fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(key).toBe(false); // 막혔다
    expect(mainButton('닫기').disabled).toBe(true);
    await act(async () => finish([]));

    await user.click(mainButton('움짤'));
    await user.click(mainButton('움짤로 넣기'));
    const blockedGif = new Event('cancel', { cancelable: true });
    fireEvent(dialog, blockedGif);
    expect(blockedGif.defaultPrevented).toBe(true);
    await act(async () => finishGif({ src: { root: 'activity', path: '등록/_도구/움짤/a.gif' }, from: 51, to: 189, speed: 1, width: 360, height: 640, bytes: 10 }));

    const allowed = new Event('cancel', { cancelable: true });
    fireEvent(dialog, allowed);
    expect(allowed.defaultPrevented).toBe(false);
    act(() => dialog.close()); // 브라우저는 막지 않은 cancel 뒤에 닫는다
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
