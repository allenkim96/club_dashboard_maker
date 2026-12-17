// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import type { AssetInfo } from '../../src/core/library';
import type { AssetRef, Label, LayoutKind, PhotoItem, PhotosBlock, Story } from '../../src/core/types';
import { assetKey, type RenderCtx } from '../../src/render/StoryView';
import { barPosition, withMember } from '../../src/web/fields';
import { NOTE_FREE, NOTE_TEMPLATE, portraitNote } from '../../src/web/LayoutPanel';
import { AGAIN, Toolbar } from '../../src/web/Toolbar';
import { StoryPane, type Selection } from '../../src/web/StoryPane';
import { ctxOf, fakeLayout, photoAsset, renderPane } from '../helpers/weblayout';

const ref = (p: string): AssetRef => ({ root: 'activity', path: p });
const photo = (name: string, w: number, h: number): AssetInfo => ({
  ref: ref(name), aliases: [], kind: 'photo', name, bytes: 10, width: w, height: h, takenAt: null, topLuma: 0.5,
});
const assets = [photo('가로.jpg', 1600, 1200), photo('세로.jpg', 900, 1600)];
const ctx: RenderCtx = {
  assets: new Map(assets.map((a) => [assetKey(a.ref), a])),
  urlFor: (r) => `/img/${encodeURIComponent(r.path)}`,
  logoUrl: null,
};
const MEMBERS = ['Allen', 'Theo', 'Lucas'];

const label = (id: string, over: Partial<Label> = {}): Label => ({
  id, text: '예스~', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34, ...over,
});
const item = (id: string, path: string, labels: Label[] = []): PhotoItem => ({
  id, src: ref(path), focus: { x: 0.5, y: 0.5 }, labels,
});

function makeStory(opts: { layout?: LayoutKind; bundleTitle?: string; items?: PhotoItem[] } = {}): Story {
  return {
    version: 1, rev: 3, title: '활동', width: 1200, exports: [],
    blocks: [
      {
        id: 'p1', type: 'photos', layout: opts.layout ?? 'auto',
        items: opts.items ?? [item('i1', '가로.jpg', [label('L1')]), item('i2', '세로.jpg')],
        ...(opts.bundleTitle !== undefined ? { title: { text: opts.bundleTitle, color: 'auto', size: 34 } } : {}),
      },
      { id: 't1', type: 'text', paragraphs: ['베르힐 첫 홀'] },
      { id: 't2', type: 'text', paragraphs: ['둘째 글'] },
    ],
  };
}

function renderBar(story: Story, selected: Selection, extra: { onSelect?: (s: Selection) => void; members?: string[] } = {}) {
  const run = vi.fn(async (_cmd: Command) => {});
  const view = render(
    <Toolbar story={story} selected={selected} members={extra.members ?? MEMBERS} run={run} onSelect={extra.onSelect} assets={ctx.assets} urlFor={ctx.urlFor} />,
  );
  return { run, ...view };
}

/** 사진 묶음 띠의 배치 단추와, 열린 배치 고르기 판 */
const layoutButton = () => screen.getByRole('button', { name: '배치' });
const layoutPanel = () => screen.getByRole('group', { name: '배치 고르기' });
/** 판에서 배치 하나(작은 그림이든 이름 줄이든). 이름은 배치 이름으로 시작한다. */
const pickIn = (name: string) => within(layoutPanel()).getByRole('button', { name: new RegExp(`^${name.replace(/[+]/g, '\\+')}`) });

afterEach(cleanup);

describe('Toolbar', () => {
  test('picking a member prefixes the title once', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(makeStory({ bundleTitle: '300야드 젠틀맨' }), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '회원' }));
    const chips = () => within(screen.getByRole('group', { name: '회원 이름 붙이기' }));
    expect(document.activeElement).toBe(chips().getAllByRole('button')[0]); // 회원은 딱지에 초점을 두고 연다
    await user.click(chips().getByRole('button', { name: 'Theo' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', title: { text: 'Theo : 300야드 젠틀맨', color: 'auto', size: 34 },
    });

    rerender(<Toolbar story={makeStory({ bundleTitle: 'Theo : 300야드 젠틀맨' })} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    expect((screen.getByRole('textbox', { name: '묶음 제목' }) as HTMLInputElement).value).toBe('Theo : 300야드 젠틀맨');
    await user.click(chips().getByRole('button', { name: 'Lucas' }));
    expect(run).toHaveBeenCalledTimes(2);
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', title: { text: 'Lucas : 300야드 젠틀맨', color: 'auto', size: 34 },
    });

    // 규칙 자체: 회원 이름이 아닌 앞말은 남긴다.
    expect(withMember('Theo : 굿샷', 'Allen', MEMBERS)).toBe('Allen : 굿샷');
    expect(withMember('Bob : 굿샷', 'Allen', MEMBERS)).toBe('Allen : Bob : 굿샷');
    expect(withMember('', 'Allen', MEMBERS)).toBe('Allen : ');
  });

  test('without members the panel says where to add them', async () => {
    const user = userEvent.setup();
    renderBar(makeStory(), { blockId: 'p1' }, { members: [] });
    await user.click(screen.getByRole('button', { name: '회원' }));
    expect(screen.getByText('설정에서 회원 이름을 넣으면 여기에서 골라 붙입니다.')).toBeTruthy();
  });

  /** 직접 놓은 묶음: 사진마다 box가 있다(문서 버전 2) */
  const freeStory = (layout: LayoutKind, boxes: Array<{ x: number; y: number; w: number; h: number }>): Story => {
    const story = { ...makeStory({ layout }), version: 2 as const };
    (story.blocks[0] as PhotosBlock).items.forEach((it, i) => { it.box = boxes[i]!; });
    return story;
  };
  const SIDE_BY_SIDE = [{ x: 0, y: 0, w: 600, h: 400 }, { x: 600, y: 0, w: 600, h: 400 }];
  const GAPPED = [{ x: 0, y: 0, w: 400, h: 300 }, { x: 600, y: 100, w: 400, h: 300 }];

  test('배치 opens the layout panel; picking another layout sends setLayout and closes it', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ layout: 'row' }), { blockId: 'p1' });
    expect(screen.getByRole('toolbar', { name: '사진 묶음 도구' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: '배치 고르기' })).toBeNull();
    expect(layoutButton().getAttribute('aria-expanded')).toBe('false');
    await user.click(layoutButton());
    expect(layoutButton().getAttribute('aria-expanded')).toBe('true');
    expect(layoutButton().getAttribute('aria-controls')).toBe(layoutPanel().id);
    // 템플릿 묶음: 지금 배치가 눌려 있고 초점이 거기 있다
    expect(pickIn('한 줄').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(pickIn('한 줄'));
    expect(within(layoutPanel()).getByText(NOTE_TEMPLATE)).toBeTruthy();
    // 지금과 같은 템플릿은 보내지 않고 판만 닫는다
    await user.click(pickIn('한 줄'));
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: '배치 고르기' })).toBeNull();
    await user.click(layoutButton());
    await user.click(pickIn('큰 사진+아래'));
    expect(run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'bigTop' });
    expect(screen.queryByRole('group', { name: '배치 고르기' })).toBeNull();
    expect(document.activeElement).toBe(layoutButton());
    expect(screen.queryByText(AGAIN)).toBeNull(); // 템플릿 묶음에는 알림이 없다
    cleanup();

    // 직접 놓은 묶음: 아무것도 눌려 있지 않고, 같은 템플릿도 보내고, 띠에 4초 동안 알린다.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const free = renderBar(freeStory('row', SIDE_BY_SIDE), { blockId: 'p1' });
      fireEvent.click(layoutButton());
      expect(within(layoutPanel()).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(0);
      expect(within(layoutPanel()).getByText(NOTE_FREE)).toBeTruthy();
      fireEvent.click(pickIn('한 줄'));
      expect(free.run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'row' });
      const note = screen.getByText(AGAIN);
      expect(note.getAttribute('role')).toBe('status');
      act(() => { vi.advanceTimersByTime(3900); });
      expect(screen.queryByText(AGAIN)).toBe(note);
      act(() => { vi.advanceTimersByTime(200); });
      expect(screen.queryByText(AGAIN)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('the panel draws the layouts that fit the bundle from its own photos and lists the rest by name', async () => {
    const user = userEvent.setup();
    renderBar(makeStory(), { blockId: 'p1' }); // 가로 1 + 세로 1
    await user.click(layoutButton());
    const panel = within(layoutPanel());
    expect(panel.getByText('사진 2장에 잘 맞는 배치')).toBeTruthy();
    const drawn = [...layoutPanel().querySelectorAll('.pick')].map((b) => b.querySelector('.pick-name')!.textContent);
    expect(drawn).toEqual(['자동', '한 줄', '쌓기', '큰 사진+아래', '큰 사진+옆', '속 사진', '파노라마 띠']);
    const named = [...layoutPanel().querySelectorAll('.pick-chip')].map((b) => b.querySelector('.pick-name')!.textContent);
    expect(named).toEqual(['격자', '절반', '가운데 큰 사진', '가지런한 줄', '벽돌 쌓기', '3열 격자', '동그라미 얼굴']);
    // 작은 그림은 그 묶음의 사진으로: 그림마다 사진 두 장
    const first = layoutPanel().querySelector('.pick')!;
    expect([...first.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['/img/%EA%B0%80%EB%A1%9C.jpg', '/img/%EC%84%B8%EB%A1%9C.jpg']);
    // 자동은 지금 무엇으로 풀리는지, 나머지는 맞는 장수
    expect(pickIn('자동').querySelector('.pick-sub')!.textContent).toBe('지금은 한 줄');
    expect(pickIn('격자').querySelector('.pick-sub')!.textContent).toBe('4~8장');
    expect(pickIn('절반').querySelector('.pick-sub')!.textContent).toBe('1장');
  });

  test('Esc closes the layout panel without a command and gives focus back to 배치', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ layout: 'grid' }), { blockId: 'p1' });
    await user.click(layoutButton());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: '배치 고르기' })).toBeNull();
    expect(document.activeElement).toBe(layoutButton());
    expect(run).not.toHaveBeenCalled();
  });

  test('파노라마 띠 says how many portrait photos keep only their middle band', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ items: [item('i1', '가로.jpg'), item('i2', '세로.jpg'), item('i3', '세로.jpg')] }), { blockId: 'p1' });
    await user.click(layoutButton());
    await user.click(pickIn('파노라마 띠'));
    expect(run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'panorama' });
    expect(screen.getByText(portraitNote(2))).toBeTruthy();
    cleanup();
    // 가로 사진만이면 알리지 않는다
    renderBar(makeStory({ items: [item('i1', '가로.jpg'), item('i2', '가로.jpg')] }), { blockId: 'p1' });
    await user.click(layoutButton());
    await user.click(pickIn('파노라마 띠'));
    expect(screen.queryByText(/가운데 띠만/)).toBeNull();
  });

  test('a 동그라미 얼굴 bundle has no 빈틈 정리', () => {
    renderBar(makeStory({ layout: 'circles' }), { blockId: 'p1' });
    expect(screen.queryByRole('button', { name: '빈틈 정리' })).toBeNull();
    expect(screen.getByRole('button', { name: '복제' })).toBeTruthy();
  });

  test('the state text', () => {
    const state = () => within(screen.getByRole('toolbar', { name: '사진 묶음 도구' })).getAllByRole('status').map((e) => e.textContent);
    // 가로 1 + 세로 2, auto
    renderBar(makeStory({ items: [item('i1', '가로.jpg'), item('i2', '세로.jpg'), item('i3', '세로.jpg')] }), { blockId: 'p1' });
    expect(state()).toEqual(['템플릿: 자동 (큰 사진+아래)']);
    cleanup();
    renderBar(makeStory({ layout: 'grid' }), { blockId: 'p1' });
    expect(state()).toEqual(['템플릿: 격자']);
    cleanup();
    const free = renderBar(freeStory('grid', SIDE_BY_SIDE), { blockId: 'p1' });
    expect(state()).toEqual(['직접 놓음']);
    const chip = screen.getByText('직접 놓음');
    expect(chip.getAttribute('title')).toBe('템플릿은 지금 자리만 잡아 줍니다. 사진을 옮기거나 크기를 바꾸면 직접 놓은 자리가 됩니다.');
    expect(chip.getAttribute('data-state')).toBe('free');
    free.unmount();
    // 가로 한 장, auto → 한 줄 ; 그 사진이 turn 90이면 세로로 서서 절반
    renderBar(makeStory({ items: [item('i1', '가로.jpg')] }), { blockId: 'p1' });
    expect(state()).toEqual(['템플릿: 자동 (한 줄)']);
    expect(screen.getByText('템플릿: 자동 (한 줄)').getAttribute('data-state')).toBe('template');
    cleanup();
    renderBar(makeStory({ items: [{ ...item('i1', '가로.jpg'), turn: 90 }] }), { blockId: 'p1' });
    expect(state()).toEqual(['템플릿: 자동 (절반)']);
  });

  test('the bundle button on the photo bar is named by the state and selects the bundle', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderBar(makeStory({ layout: 'grid' }), { blockId: 'p1', itemId: 'i2' }, { onSelect });
    expect(screen.getByRole('toolbar', { name: '사진 도구' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '배치' })).toBeNull();
    expect(screen.queryByRole('button', { name: '묶음' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '템플릿: 격자' }));
    expect(onSelect).toHaveBeenCalledWith({ blockId: 'p1' });
    cleanup();
    renderBar(freeStory('grid', SIDE_BY_SIDE), { blockId: 'p1', itemId: 'i2' }, { onSelect });
    expect(screen.getByRole('button', { name: '직접 놓음' })).toBeTruthy();
  });

  test('빈틈 정리 is off in a template bundle and when there is nothing to tidy; otherwise it sends tidyBlock', async () => {
    const user = userEvent.setup();
    const off = (story: Story) => {
      const view = renderBar(story, { blockId: 'p1' });
      return { ...view, button: screen.getByRole('button', { name: '빈틈 정리' }) };
    };
    for (const story of [makeStory({ layout: 'row' }), freeStory('row', SIDE_BY_SIDE)]) {
      const { button, run, unmount } = off(story);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.getAttribute('title')).toBe('정리할 빈틈이 없습니다');
      await user.click(button);
      expect(run).not.toHaveBeenCalled();
      unmount();
    }
    const { button, run } = off(freeStory('row', GAPPED));
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.getAttribute('title')).toBe('사진 사이의 빈 곳을 모두 없애고 위와 왼쪽으로 붙입니다. 일부러 띄운 곳도 닫힙니다.');
    await user.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'tidyBlock', blockId: 'p1' });
  });

  test('the "자리를 다시 잡았습니다" note clears its timer when the bar goes away', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const view = renderBar(freeStory('row', SIDE_BY_SIDE), { blockId: 'p1' });
      fireEvent.click(layoutButton());
      fireEvent.click(pickIn('쌓기'));
      expect(screen.getByText(AGAIN)).toBeTruthy();
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  // Task 8이 더한 시험을 새 단추 이름으로 다시 쓴 것(위 첫 시험의 직접 놓은 묶음 줄과 같은 약속이지만 따로 둔다).
  test('on a free bundle the template button it last used still sends setLayout', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(freeStory('row', SIDE_BY_SIDE), { blockId: 'p1' });
    await user.click(layoutButton());
    await user.click(pickIn('한 줄'));
    expect(run).toHaveBeenCalledWith({ type: 'setLayout', blockId: 'p1', layout: 'row' });
  });

  // 설계 9.6이 풀린 배치의 점(data-resolved)과 눌린 표시를 없앴다. 이 시험의 옛 약속(점 하나)은 상태 글자가 맡는다.
  test('auto layout shows what it resolved to in the state text, not as a marked button', async () => {
    const user = userEvent.setup();
    renderBar(makeStory(), { blockId: 'p1' });
    expect(screen.getByRole('status').textContent).toMatch(/^템플릿: 자동 \(.+\)$/);
    await user.click(layoutButton());
    // 판에서는 자동만 눌려 있다(풀린 배치는 자동의 아래 글로만 알린다)
    expect(within(layoutPanel()).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.querySelector('.pick-name')!.textContent)).toEqual(['자동']);
    expect(document.querySelector('[data-resolved]')).toBeNull();
    expect(screen.getByRole('status').textContent).toMatch(/^템플릿: 자동 \(.+\)$/);
  });

  test('"사진 위에 얹기" is offered only when previous block is photos', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(makeStory(), { blockId: 't1' });
    await user.click(screen.getByRole('button', { name: '사진 위에 얹기' }));
    expect(run).toHaveBeenCalledWith({ type: 'textToTitle', blockId: 't1' });

    // 바로 앞이 글이면 없다.
    rerender(<Toolbar story={makeStory()} selected={{ blockId: 't2' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '사진 위에 얹기' })).toBeNull();
    // 앞 묶음에 이미 제목이 있어도 없다.
    rerender(<Toolbar story={makeStory({ bundleTitle: '야경' })} selected={{ blockId: 't1' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '사진 위에 얹기' })).toBeNull();

    // 제목이 있는 묶음은 판에서 "글로 내리기"를 준다. 제목이 없으면 주지 않는다.
    rerender(<Toolbar story={makeStory({ bundleTitle: '야경' })} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '제목' }));
    await user.click(screen.getByRole('button', { name: '글로 내리기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'titleToText', blockId: 'p1' });
    cleanup();
    renderBar(makeStory(), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    expect(screen.queryByRole('button', { name: '글로 내리기' })).toBeNull();
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('clearing the title text runs setTitle null', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ bundleTitle: '야경' }), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    const field = screen.getByRole('textbox', { name: '묶음 제목' });
    expect(document.activeElement).toBe(field);
    await user.clear(field);
    expect(run).not.toHaveBeenCalled(); // 누를 때마다 보내지 않는다
    await user.tab();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({ type: 'setTitle', blockId: 'p1', title: null });
  });

  test('a photo title commits once on Enter with the itemId; colour and size keep the rest', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(makeStory(), { blockId: 'p1', itemId: 'i1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    const field = screen.getByRole('textbox', { name: '사진 제목' });
    await user.type(field, '300야드');
    expect(run).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    await user.tab(); // 이미 보낸 글은 다시 보내지 않는다
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      type: 'setTitle', blockId: 'p1', itemId: 'i1', title: { text: '300야드', color: 'auto', size: 34 },
    });

    const withTitle = makeStory();
    (withTitle.blocks[0] as { items: PhotoItem[] }).items[0]!.title = { text: '300야드', color: 'auto', size: 34 };
    rerender(<Toolbar story={withTitle} selected={{ blockId: 'p1', itemId: 'i1' }} members={MEMBERS} run={run} />);
    const photoTitle = screen.getByRole('group', { name: '사진 제목 설정' });
    await user.click(within(photoTitle).getByRole('button', { name: '주황' }));
    expect(run).toHaveBeenLastCalledWith({
      type: 'setTitle', blockId: 'p1', itemId: 'i1', title: { text: '300야드', color: '#F2792B', size: 34 },
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  test('size steps 작게 보통 크게 send 26, 34, 48; the number field clamps to 20..80 for titles', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ bundleTitle: '야경' }), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    const title = (size: number) => ({ type: 'setTitle', blockId: 'p1', title: { text: '야경', color: 'auto', size } });
    expect(screen.getByRole('button', { name: '보통' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: '크게' }));
    expect(run).toHaveBeenLastCalledWith(title(48));
    await user.click(screen.getByRole('button', { name: '작게' }));
    expect(run).toHaveBeenLastCalledWith(title(26));
    await user.click(screen.getByRole('button', { name: '보통' })); // 지금 값이면 보내지 않는다
    expect(run).toHaveBeenCalledTimes(2);

    const number = screen.getByRole('spinbutton', { name: '크기 숫자' }) as HTMLInputElement;
    expect([number.min, number.max]).toEqual(['20', '80']);
    await user.clear(number);
    await user.type(number, '200{Enter}');
    expect(run).toHaveBeenLastCalledWith(title(80));
    await user.clear(number);
    await user.type(number, '3');
    await user.tab();
    expect(run).toHaveBeenLastCalledWith(title(20));
    await user.clear(number); // 빈 칸은 보내지 않고 되돌린다
    await user.tab();
    expect(run).toHaveBeenCalledTimes(4);
  });

  test('"글자 추가" adds the default label at the centre, then selects it with its text ready to type over', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { run, rerender } = renderBar(makeStory(), { blockId: 'p1', itemId: 'i2' }, { onSelect });
    await user.click(screen.getByRole('button', { name: '글자 추가' }));
    expect(run).toHaveBeenCalledWith({
      type: 'addLabel', blockId: 'p1', itemId: 'i2',
      label: { text: '글자', x: 0.5, y: 0.5, rotate: -12, color: '#F2792B', size: 34 },
    });

    const after = makeStory();
    (after.blocks[0] as { items: PhotoItem[] }).items[1]!.labels.push(label('L9', { text: '글자' }));
    rerender(<Toolbar story={after} selected={{ blockId: 'p1', itemId: 'i2' }} members={MEMBERS} run={run} onSelect={onSelect} />);
    expect(onSelect).toHaveBeenCalledWith({ blockId: 'p1', itemId: 'i2', labelId: 'L9' });

    rerender(<Toolbar story={after} selected={{ blockId: 'p1', itemId: 'i2', labelId: 'L9' }} members={MEMBERS} run={run} onSelect={onSelect} />);
    const text = screen.getByRole('textbox', { name: '글자 내용' }) as HTMLInputElement;
    expect(document.activeElement).toBe(text);
    expect([text.selectionStart, text.selectionEnd]).toEqual([0, 2]);
  });

  test('label settings: text on Enter, colour and size steps, 지우기', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory(), { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    expect(screen.getByRole('toolbar', { name: '글자 도구' })).toBeTruthy();
    const ids = { blockId: 'p1', itemId: 'i1', labelId: 'L1' };
    const text = screen.getByRole('textbox', { name: '글자 내용' });
    await user.clear(text);
    await user.type(text, '요기 볼~{Enter}');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { text: '요기 볼~' } });

    const colours = within(screen.getByRole('group', { name: '글자 색' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(colours).toEqual(['주황', '흰색', '검정']);
    await user.click(screen.getByRole('button', { name: '흰색' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { color: '#FFFFFF' } });

    await user.click(within(screen.getByRole('group', { name: '글자 크기' })).getByRole('button', { name: '크게' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'updateLabel', ...ids, patch: { size: 48 } });

    await user.click(screen.getByRole('button', { name: '글자 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeLabel', ...ids });
    expect(run).toHaveBeenCalledTimes(4);
  });

  test('an emptied label text is not sent', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory(), { blockId: 'p1', itemId: 'i1', labelId: 'L1' });
    const text = screen.getByRole('textbox', { name: '글자 내용' }) as HTMLInputElement;
    await user.clear(text);
    await user.tab();
    expect(run).not.toHaveBeenCalled();
    expect(text.value).toBe('예스~');
  });

  test('지우기 removes the selected block or photo; nothing selected shows no bar', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(makeStory(), { blockId: 't1' });
    expect(screen.getByRole('toolbar', { name: '글 도구' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '글 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 't1' });
    rerender(<Toolbar story={makeStory()} selected={{ blockId: 'p1', itemId: 'i2' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '사진 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removePhoto', blockId: 'p1', itemId: 'i2' });
    rerender(<Toolbar story={makeStory()} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} />);
    await user.click(screen.getByRole('button', { name: '묶음 지우기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'removeBlock', blockId: 'p1' });
    rerender(<Toolbar story={makeStory()} selected={null} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  test('Escape closes the panel first', async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    try {
      const { run } = renderBar(makeStory({ bundleTitle: '야경' }), { blockId: 'p1' });
      await user.click(screen.getByRole('button', { name: '제목' }));
      await user.type(screen.getByRole('textbox', { name: '묶음 제목' }), ' 더');
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(run).not.toHaveBeenCalled(); // 쓰던 글은 버린다
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '제목' }));
      // 이 Esc는 바깥(고른 것 풀기)에 처리된 것으로 전해진다.
      expect(outer.mock.calls.filter(([e]) => (e as KeyboardEvent).key === 'Escape' && !(e as KeyboardEvent).defaultPrevented)).toHaveLength(0);
    } finally {
      document.removeEventListener('keydown', outer);
    }
  });

  test('picking another thing closes the panel', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(makeStory(), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    expect(screen.getByRole('dialog', { name: '묶음 제목' })).toBeTruthy();
    rerender(<Toolbar story={makeStory()} selected={{ blockId: 'p1', itemId: 'i1' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('picking a colour or size right after typing keeps the typed title', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(makeStory({ bundleTitle: '야경' }), { blockId: 'p1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    await user.type(screen.getByRole('textbox', { name: '묶음 제목' }), ' 라운드');
    // Enter 없이 바로 색을 누른다. 답이 아직 오지 않아 문서의 제목은 그대로 '야경'이다.
    await user.click(screen.getByRole('button', { name: '주황' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 'p1', title: { text: '야경 라운드', color: '#F2792B', size: 34 } });
    await user.click(screen.getByRole('button', { name: '크게' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 'p1', title: { text: '야경 라운드', color: 'auto', size: 48 } });
  });
});

describe('Toolbar for a sequence block', () => {
  const seqStory = (title?: string): Story => ({
    ...makeStory(),
    blocks: [
      ...makeStory().blocks,
      {
        id: 's1', type: 'sequence', video: ref('스윙.mp4'),
        cuts: [0, 1, 2, 3].map((i) => ({ id: `c${i}`, src: ref(`등록/_도구/컷/스윙-abc123-f0000${i}.jpg`), t: i / 30 })),
        ...(title !== undefined ? { title: { text: title, color: 'auto' as const, size: 34 } } : {}),
      },
    ],
  });

  test('offers 제목, 회원 and 연속 컷 지우기, and nothing meant for photo bundles', async () => {
    const user = userEvent.setup();
    const { run } = renderBar(seqStory(), { blockId: 's1' });
    const bar = within(screen.getByRole('toolbar', { name: '연속 컷 도구' }));
    expect(bar.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['제목', '회원', '연속 컷 지우기']);
    expect(screen.queryByRole('button', { name: '배치' })).toBeNull();
    expect(screen.queryByRole('button', { name: '글자 추가' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(템플릿: |직접 놓음)/ })).toBeNull();
    await user.click(bar.getByRole('button', { name: '연속 컷 지우기' }));
    expect(run).toHaveBeenCalledWith({ type: 'removeBlock', blockId: 's1' });
  });

  test('the title panel sets the block title with a member name, and 글로 내리기 lowers it', async () => {
    const user = userEvent.setup();
    const { run, rerender } = renderBar(seqStory(), { blockId: 's1' });
    await user.click(screen.getByRole('button', { name: '제목' }));
    expect(screen.queryByRole('button', { name: '글로 내리기' })).toBeNull(); // 제목이 아직 없다
    await user.type(screen.getByRole('textbox', { name: '묶음 제목' }), '1조 스윙{Enter}');
    expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 's1', title: { text: '1조 스윙', color: 'auto', size: 34 } });

    rerender(<Toolbar story={seqStory('1조 스윙')} selected={{ blockId: 's1' }} members={MEMBERS} run={run} />);
    await user.click(within(screen.getByRole('group', { name: '회원 이름 붙이기' })).getByRole('button', { name: 'Allen' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 's1', title: { text: 'Allen : 1조 스윙', color: 'auto', size: 34 } });
    await user.click(within(screen.getByRole('group', { name: '묶음 제목 색' })).getByRole('button', { name: '주황' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'setTitle', blockId: 's1', title: { text: 'Allen : 1조 스윙', color: '#F2792B', size: 34 } });
    await user.click(screen.getByRole('button', { name: '글로 내리기' }));
    expect(run).toHaveBeenLastCalledWith({ type: 'titleToText', blockId: 's1' });
  });

  const VIDEO: AssetInfo = { ...photo('스윙.mp4', 0, 0), kind: 'video', topLuma: null };

  test('컷 바꾸기 is off when the video is gone', async () => {
    const user = userEvent.setup();
    const onChangeCuts = vi.fn();
    const run = vi.fn();
    const { rerender } = render(<Toolbar story={seqStory()} selected={{ blockId: 's1' }} members={MEMBERS} run={run} assets={ctx.assets} onChangeCuts={onChangeCuts} />);
    const off = screen.getByRole('button', { name: '컷 바꾸기' });
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.getAttribute('title')).toBe('이 컷을 뽑은 영상을 찾을 수 없습니다.');
    expect(screen.getByText('이 컷을 뽑은 영상을 찾을 수 없습니다.').id).toBe(off.getAttribute('aria-describedby'));
    await user.click(off);
    expect(onChangeCuts).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();

    // 영상이 목록에 있으면 켜지고, 누르면 그 블록과 영상을 넘긴다
    const withVideo = new Map(ctx.assets).set(assetKey(VIDEO.ref), VIDEO);
    rerender(<Toolbar story={seqStory()} selected={{ blockId: 's1' }} members={MEMBERS} run={run} assets={withVideo} onChangeCuts={onChangeCuts} />);
    const on = screen.getByRole('button', { name: '컷 바꾸기' });
    expect(on.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText('이 컷을 뽑은 영상을 찾을 수 없습니다.')).toBeNull();
    await user.click(on);
    expect(onChangeCuts).toHaveBeenCalledWith(seqStory().blocks[3], VIDEO);

    // 같은 경로라도 영상이 아닌 자료(사진)면 끈다
    const notVideo = new Map(ctx.assets).set(assetKey(VIDEO.ref), { ...VIDEO, kind: 'photo' as const });
    rerender(<Toolbar story={seqStory()} selected={{ blockId: 's1' }} members={MEMBERS} run={run} assets={notVideo} onChangeCuts={onChangeCuts} />);
    expect(screen.getByRole('button', { name: '컷 바꾸기' }).getAttribute('aria-disabled')).toBe('true');
  });

  test('사진 위에 얹기 is offered for text right below a sequence block', async () => {
    const user = userEvent.setup();
    const below = (title?: string): Story => {
      const s = seqStory(title);
      return { ...s, blocks: [...s.blocks, { id: 't3', type: 'text', paragraphs: ['Allen : 드라이버 한 방'] }] };
    };
    const { run, rerender } = renderBar(below(), { blockId: 't3' });
    await user.click(screen.getByRole('button', { name: '사진 위에 얹기' }));
    expect(run).toHaveBeenCalledWith({ type: 'textToTitle', blockId: 't3' });
    // 연속 컷에 이미 제목이 있으면 없다
    rerender(<Toolbar story={below('1조 스윙')} selected={{ blockId: 't3' }} members={MEMBERS} run={run} />);
    expect(screen.queryByRole('button', { name: '사진 위에 얹기' })).toBeNull();
  });
});

describe('gif toolbar', () => {
  const VIDEO: AssetInfo = { ...photo('스윙.mp4', 0, 0), kind: 'video', topLuma: null };
  const gifStory: Story = {
    version: 1, rev: 3, title: '활동', width: 1200, exports: [],
    blocks: [
      { id: 't1', type: 'text', paragraphs: ['위 글'] },
      {
        id: 'g1', type: 'gif', video: ref('스윙.mp4'), from: 20, to: 49, speed: 1,
        src: ref('등록/_도구/움짤/스윙-abc123-f00020-00049-x1.gif'), width: 360, height: 640, bytes: 3_000_000,
      },
    ],
  };
  const NO_GIF_VIDEO = '이 움짤을 만든 영상을 찾을 수 없습니다.';
  const withVideo = new Map(ctx.assets).set(assetKey(VIDEO.ref), VIDEO);

  test('the gif toolbar offers 구간 바꾸기, speed and delete, and no title buttons', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const onChangeGif = vi.fn();
    const onGifSpeed = vi.fn();
    render(<Toolbar story={gifStory} selected={{ blockId: 'g1' }} members={MEMBERS} run={run} assets={withVideo} onChangeGif={onChangeGif} onGifSpeed={onGifSpeed} />);
    const bar = within(screen.getByRole('toolbar', { name: '움짤 도구' }));
    expect(bar.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['구간 바꾸기', '보통 속도', '느리게', '움짤 지우기']);
    expect(screen.queryByRole('button', { name: '제목' })).toBeNull();
    expect(screen.queryByRole('button', { name: '회원' })).toBeNull();
    expect(screen.queryByRole('button', { name: '글자 추가' })).toBeNull();
    expect(bar.getByRole('group', { name: '속도' })).toBeTruthy();
    expect(bar.getByRole('button', { name: '보통 속도' }).getAttribute('aria-pressed')).toBe('true');
    expect(bar.getByRole('button', { name: '느리게' }).getAttribute('aria-pressed')).toBe('false');

    await user.click(bar.getByRole('button', { name: '구간 바꾸기' }));
    expect(onChangeGif).toHaveBeenCalledWith(gifStory.blocks[1], VIDEO);
    await user.click(bar.getByRole('button', { name: '보통 속도' })); // 이미 그 속도
    expect(onGifSpeed).not.toHaveBeenCalled();
    await user.click(bar.getByRole('button', { name: '느리게' }));
    expect(onGifSpeed).toHaveBeenCalledWith(gifStory.blocks[1], 0.5);
    await user.click(bar.getByRole('button', { name: '움짤 지우기' }));
    expect(run).toHaveBeenCalledWith({ type: 'removeBlock', blockId: 'g1' });
  });

  test('the gif buttons are off when the video is gone', async () => {
    const user = userEvent.setup();
    const onChangeGif = vi.fn();
    const onGifSpeed = vi.fn();
    render(<Toolbar story={gifStory} selected={{ blockId: 'g1' }} members={MEMBERS} run={vi.fn()} assets={ctx.assets} onChangeGif={onChangeGif} onGifSpeed={onGifSpeed} />);
    for (const name of ['구간 바꾸기', '보통 속도', '느리게']) {
      const off = screen.getByRole('button', { name });
      expect(off.getAttribute('aria-disabled')).toBe('true');
      expect(off.getAttribute('title')).toBe(NO_GIF_VIDEO);
      expect(screen.getByText(NO_GIF_VIDEO).id).toBe(off.getAttribute('aria-describedby'));
      await user.click(off);
    }
    expect(onChangeGif).not.toHaveBeenCalled();
    expect(onGifSpeed).not.toHaveBeenCalled();
    // 지우기는 그대로 된다
    expect(screen.getByRole('button', { name: '움짤 지우기' }).getAttribute('aria-disabled')).toBeNull();
  });

  test('the remake state comes from the caller: while it runs the buttons are off, a failure shows its sentence', async () => {
    const user = userEvent.setup();
    const onGifSpeed = vi.fn();
    const onChangeGif = vi.fn();
    const bar = (extra: { remakingGifs?: ReadonlySet<string>; gifErrors?: ReadonlyMap<string, string> }) => (
      <Toolbar story={gifStory} selected={{ blockId: 'g1' }} members={MEMBERS} run={vi.fn()} assets={withVideo} onChangeGif={onChangeGif} onGifSpeed={onGifSpeed} {...extra} />
    );
    const { rerender } = render(bar({ remakingGifs: new Set(['g1']) }));
    expect(screen.getByRole('status').textContent).toBe('움짤을 만드는 중입니다');
    for (const name of ['구간 바꾸기', '보통 속도', '느리게']) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-disabled'), name).toBe('true');
      await user.click(screen.getByRole('button', { name }));
    }
    expect(onGifSpeed).not.toHaveBeenCalled();
    expect(onChangeGif).not.toHaveBeenCalled();
    // 다른 블록을 만드는 중이면 이 블록은 그대로 쓸 수 있다
    rerender(bar({ remakingGifs: new Set(['g9']), gifErrors: new Map([['g1', '움짤 구간이 영상 길이를 벗어났습니다.']]) }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('움짤 구간이 영상 길이를 벗어났습니다.');
    expect(screen.getByRole('button', { name: '느리게' }).getAttribute('aria-disabled')).toBeNull();
    await user.click(screen.getByRole('button', { name: '느리게' }));
    expect(onGifSpeed).toHaveBeenCalledWith(gifStory.blocks[1], 0.5);
  });
});

describe('barPosition', () => {
  const stage = { width: 900, scrollTop: 0, height: 700 };
  const bar = { width: 380, height: 44 };

  test('sits 8px above the selection, centred', () => {
    expect(barPosition({ left: 100, top: 200, width: 400, height: 300 }, bar, stage)).toEqual({ left: 110, top: 148, below: false });
  });

  test('bar flips below when there is no room above', () => {
    expect(barPosition({ left: 100, top: 10, width: 400, height: 300 }, bar, stage)).toMatchObject({ below: true, top: 318 });
    // 굴려서 고른 것의 위가 화면 밖으로 나갔을 때도
    expect(barPosition({ left: 100, top: 520, width: 400, height: 100 }, bar, { ...stage, scrollTop: 500 })).toMatchObject({ below: true, top: 628 });
  });

  test('a block taller than the screen keeps the bar inside the visible part', () => {
    const p = barPosition({ left: 100, top: 480, width: 400, height: 2000 }, bar, { ...stage, scrollTop: 500 });
    expect(p.below).toBe(false);
    expect(p.top).toBe(508);
  });

  test('bar stays inside the stage', () => {
    expect(barPosition({ left: -200, top: 200, width: 100, height: 100 }, bar, stage).left).toBe(8);
    expect(barPosition({ left: 850, top: 200, width: 100, height: 100 }, bar, stage).left).toBe(900 - 380 - 8);
  });

  test('on a stage scrolled sideways the bar stays inside the visible part', () => {
    const scrolled = { ...stage, scrollLeft: 400 };
    expect(barPosition({ left: 300, top: 200, width: 100, height: 100 }, bar, scrolled).left).toBe(408);
    expect(barPosition({ left: 1250, top: 200, width: 100, height: 100 }, bar, scrolled).left).toBe(400 + 900 - 380 - 8);
    expect(barPosition({ left: 700, top: 200, width: 400, height: 100 }, bar, scrolled).left).toBe(710);
  });
});

describe('photo bar: order buttons', () => {
  // 가로.jpg = 4/3(L), 세로.jpg = 900x1600(P)
  const row = () => makeStory({ layout: 'row', items: [item('a', '가로.jpg'), item('b', '가로.jpg'), item('c', '가로.jpg')] });
  const btn = (name: string) => screen.getByRole('button', { name });

  test('◀ ▶ send reorderPhoto to the neighbour in visible order, with aspects in a template bundle', () => {
    const story = row();
    story.blocks[0]!.id = 'p1';
    const { run } = renderBar(story, { blockId: 'p1', itemId: 'b' });
    const aspects = { a: 4 / 3, b: 4 / 3, c: 4 / 3 };
    fireEvent.click(btn('순서 뒤로'));
    expect(run).toHaveBeenLastCalledWith({ type: 'reorderPhoto', blockId: 'p1', itemId: 'b', to: 2, aspects });
    fireEvent.click(btn('순서 앞으로'));
    expect(run).toHaveBeenLastCalledWith({ type: 'reorderPhoto', blockId: 'p1', itemId: 'b', to: 0, aspects });
    expect(btn('순서 앞으로').getAttribute('title')).toBe('순서 앞으로');
  });

  test('a direct-placed bundle sends no aspects, and the visible order (not items order) decides', () => {
    const story = row();
    const free = story.blocks[0] as PhotosBlock;
    // items 순서는 a,b,c이지만 보이는 순서는 b,a,c
    free.items[0]!.box = { x: 600, y: 0, w: 400, h: 300 };
    free.items[1]!.box = { x: 0, y: 0, w: 400, h: 300 };
    free.items[2]!.box = { x: 0, y: 400, w: 400, h: 300 };
    const { run } = renderBar({ ...story, version: 2 }, { blockId: 'p1', itemId: 'a' });
    fireEvent.click(btn('순서 뒤로'));
    expect(run).toHaveBeenLastCalledWith({ type: 'reorderPhoto', blockId: 'p1', itemId: 'a', to: 2 });
    expect(run.mock.calls[0]![0]).not.toHaveProperty('aspects');
  });

  test('the buttons are off at the ends, with one photo, and where 큰 사진+아래 would look the same', () => {
    const off = (el: HTMLElement) => el.getAttribute('aria-disabled') === 'true';
    // 맨 앞과 맨 뒤
    const first = renderBar(row(), { blockId: 'p1', itemId: 'a' });
    expect(off(btn('순서 앞으로'))).toBe(true);
    expect(btn('순서 앞으로').getAttribute('title')).toBe('순서 앞으로');
    expect(off(btn('순서 뒤로'))).toBe(false);
    fireEvent.click(btn('순서 앞으로'));
    expect(first.run).not.toHaveBeenCalled();
    first.unmount();
    // 사진 하나
    const one = renderBar(makeStory({ layout: 'row', items: [item('a', '가로.jpg')] }), { blockId: 'p1', itemId: 'a' });
    expect(off(btn('순서 앞으로'))).toBe(true);
    expect(off(btn('순서 뒤로'))).toBe(true);
    one.unmount();
    // bigTop P1,L2,P3: 보이는 순서 L2,P1,P3
    const big = () => makeStory({ layout: 'bigTop', items: [item('P1', '세로.jpg'), item('L2', '가로.jpg'), item('P3', '세로.jpg')] });
    const top = renderBar(big(), { blockId: 'p1', itemId: 'L2' });
    expect(off(btn('순서 뒤로'))).toBe(true);
    expect(btn('순서 뒤로').getAttribute('title')).toBe('이 배치에서는 가로 사진이 늘 위에 놓입니다');
    expect(off(btn('순서 앞으로'))).toBe(true);
    expect(btn('순서 앞으로').getAttribute('title')).toBe('순서 앞으로'); // 보이는 순서의 첫째: 끝이다
    fireEvent.click(btn('순서 뒤로'));
    expect(top.run).not.toHaveBeenCalled();
    top.unmount();
    const last = renderBar(big(), { blockId: 'p1', itemId: 'P3' });
    expect(off(btn('순서 앞으로'))).toBe(false);
    fireEvent.click(btn('순서 앞으로'));
    expect(last.run).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'reorderPhoto', itemId: 'P3', to: 1 }));
    expect(off(btn('순서 뒤로'))).toBe(true);
    expect(btn('순서 뒤로').getAttribute('title')).toBe('순서 뒤로');
  });

  test('the buttons use the chevron icons, ◀ with chevron-left', () => {
    renderBar(row(), { blockId: 'p1', itemId: 'b' });
    expect(btn('순서 앞으로').querySelector('path')!.getAttribute('d')).toBe('M15 6l-6 6 6 6');
    expect(btn('순서 뒤로').querySelector('path')!.getAttribute('d')).toBe('M9 6l6 6-6 6');
  });
});

describe('복제 on the bundle bar', () => {
  let restore: () => void;
  beforeEach(() => { restore = fakeLayout(); });
  afterEach(() => restore());

  // 고르기는 StoryPane의 일이라 Toolbar만 그리는 renderBar로는 잴 수 없다: StoryPane째 그린다(설계 9.6)
  test('복제 on the bundle bar sends duplicateBlock and the copy becomes the selection', async () => {
    const pane = ctxOf([photoAsset('가로.jpg', 1600, 1200), photoAsset('세로.jpg', 900, 1600)]);
    const story = makeStory();
    const { run, onSelect, show } = renderPane(story, { blockId: 'p1' }, pane);
    fireEvent.click(await screen.findByRole('button', { name: /복제/, hidden: true }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run).toHaveBeenCalledWith({ type: 'duplicateBlock', blockId: 'p1' });
    expect(onSelect).not.toHaveBeenCalled(); // 답이 오기 전에는 고르지 않는다
    const copy = { ...structuredClone(story.blocks[0]!), id: 'p9' } as PhotosBlock;
    copy.items = copy.items.map((it) => ({ ...it, id: `${it.id}x`, labels: [] }));
    show({ ...story, rev: 4, blocks: [story.blocks[0]!, copy, ...story.blocks.slice(1)] });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith({ blockId: 'p9' });
  });
});

describe('글 상자 on the bars', () => {
  const note = { id: 'n1', text: '맛있다', box: { x: 824, y: 924, w: 352, h: 200 }, size: 30, color: '#FFFFFF', align: 'center' as const };
  const noted = (): Story => {
    const s = makeStory();
    return { ...s, blocks: [{ ...(s.blocks[0] as PhotosBlock), notes: [note] }, ...s.blocks.slice(1)] };
  };

  test('the bundle bar has 글 상자, which asks for a note in that bundle and sends nothing itself', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const onAddNote = vi.fn();
    render(<Toolbar story={makeStory()} selected={{ blockId: 'p1' }} members={MEMBERS} run={run} assets={ctx.assets} onAddNote={onAddNote} />);
    const bar = within(screen.getByRole('toolbar', { name: '사진 묶음 도구' }));
    await user.click(bar.getByRole('button', { name: '글 상자' }));
    expect(onAddNote).toHaveBeenCalledWith('p1');
    expect(run).not.toHaveBeenCalled();
  });

  test('a selected note has the 글 상자 도구 bar: 글 고치기, 글자 크기, 글자 색, 정렬, 글 상자 지우기', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const onEditNote = vi.fn();
    render(<Toolbar story={noted()} selected={{ blockId: 'p1', noteId: 'n1' }} members={MEMBERS} run={run} assets={ctx.assets} onEditNote={onEditNote} />);
    const bar = within(screen.getByRole('toolbar', { name: '글 상자 도구' }));
    const size = within(bar.getByRole('group', { name: '글자 크기' }));
    expect(size.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['작게', 'false'], ['보통', 'true'], ['크게', 'false']]);
    expect((bar.getByRole('spinbutton', { name: '글자 크기 숫자' }) as HTMLInputElement).value).toBe('30');
    const colours = within(bar.getByRole('group', { name: '글자 색' }));
    expect(colours.getAllByRole('button').map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')])).toEqual([['검정', 'false'], ['흰색', 'true'], ['주황', 'false']]);
    const align = within(bar.getByRole('group', { name: '정렬' }));
    expect(align.getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['왼쪽', 'false'], ['가운데', 'true']]);
    // 사진·묶음의 단추는 없다
    for (const name of ['배치', '제목', '글자 추가', '묶음 지우기', '글 상자']) expect(bar.queryByRole('button', { name }), name).toBeNull();

    await user.click(bar.getByRole('button', { name: '글 고치기' }));
    expect(onEditNote).toHaveBeenCalledWith('p1', 'n1');
    await user.click(size.getByRole('button', { name: '작게' }));
    await user.click(colours.getByRole('button', { name: '주황' }));
    await user.click(align.getByRole('button', { name: '왼쪽' }));
    await user.click(bar.getByRole('button', { name: '글 상자 지우기' }));
    const ids = { blockId: 'p1', noteId: 'n1' };
    expect(run.mock.calls).toEqual([
      [{ type: 'updateNote', ...ids, patch: { size: 24 } }],
      [{ type: 'updateNote', ...ids, patch: { color: '#F2792B' } }],
      [{ type: 'updateNote', ...ids, patch: { align: 'left' } }],
      [{ type: 'removeNote', ...ids }],
    ]);
  });

  test('the size number field clamps to 20..80', async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    render(<Toolbar story={noted()} selected={{ blockId: 'p1', noteId: 'n1' }} members={MEMBERS} run={run} assets={ctx.assets} />);
    const field = screen.getByRole('spinbutton', { name: '글자 크기 숫자' });
    await user.clear(field);
    await user.type(field, '90{Enter}');
    expect(run).toHaveBeenLastCalledWith({ type: 'updateNote', blockId: 'p1', noteId: 'n1', patch: { size: 80 } });
  });

  test('a note id that is not in the bundle shows no bar', () => {
    render(<Toolbar story={noted()} selected={{ blockId: 'p1', noteId: 'n9' }} members={MEMBERS} run={vi.fn()} />);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});
