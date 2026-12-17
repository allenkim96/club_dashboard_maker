// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Command } from '../../src/core/commands';
import { GOLF_ROUND, type Template } from '../../src/core/templates';
import type { Story } from '../../src/core/types';
import { api, ApiError } from '../../src/web/api';
import { Editor } from '../../src/web/App';
import { EMPTY_MESSAGE } from '../../src/web/DropSlot';
import { StoryPane } from '../../src/web/StoryPane';
import { START_LABEL, TemplatePicker } from '../../src/web/TemplatePicker';
import type { RenderCtx } from '../../src/render/StoryView';

const SUMMARIES = [
  { id: 'golf-round', name: '골프 라운드', builtIn: true, outline: '글 → 조 편성(동그라미 얼굴) → 식사(3열 격자)' },
  { id: 'abcdefghij12', name: '봄 모임', builtIn: false, savedAt: '2026-12-01T00:00:00.000Z', outline: '글 → 사진' },
];
const PLAIN: Template = { id: 'abcdefghij12', name: '봄 모임', builtIn: false, blocks: [{ type: 'text', paragraphs: ['✍ 글'] }] };

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  vi.spyOn(api, 'templates').mockResolvedValue(SUMMARIES);
  vi.spyOn(api, 'template').mockImplementation(async (id) => (id === 'golf-round' ? GOLF_ROUND : PLAIN));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(members = ['Theo', 'Teddy', 'Park']) {
  const onStart = vi.fn();
  const onClose = vi.fn();
  const onError = vi.fn();
  render(<TemplatePicker members={members} onStart={onStart} onClose={onClose} onError={onError} />);
  return { onStart, onClose, onError };
}

const emptyStory: Story = { version: 3, rev: 1, title: 't', width: 1200, exports: [], blocks: [] };
const ctx: RenderCtx = { assets: new Map(), urlFor: () => '', logoUrl: null };

test('빈 이야기에만 틀로 시작하기 단추가 보인다', () => {
  const run = vi.fn(async (_c: Command) => {});
  const onStartTemplate = vi.fn();
  const view = render(<StoryPane story={emptyStory} ctx={ctx} selected={null} onSelect={vi.fn()} run={run} onStartTemplate={onStartTemplate} />);
  expect(screen.getByText(EMPTY_MESSAGE)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: START_LABEL }));
  expect(onStartTemplate).toHaveBeenCalledTimes(1);
  view.rerender(
    <StoryPane
      story={{ ...emptyStory, blocks: [{ id: 't1', type: 'text', paragraphs: ['글'] }] }}
      ctx={ctx} selected={null} onSelect={vi.fn()} run={run} onStartTemplate={onStartTemplate}
    />,
  );
  expect(screen.queryByRole('button', { name: START_LABEL })).toBeNull();
});

test('틀을 고르면 회원 단계, 아무도 고르지 않은 채로 시작', async () => {
  const { onStart } = open();
  expect(await screen.findByRole('heading', { name: '틀 고르기' })).toBeTruthy();
  expect(screen.getByText('기본 틀')).toBeTruthy();
  expect(screen.getByText(SUMMARIES[0]!.outline)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /골프 라운드/ }));
  expect(await screen.findByRole('heading', { name: '참석 회원' })).toBeTruthy();
  for (const name of ['Theo', 'Teddy', 'Park']) expect((screen.getByRole('checkbox', { name }) as HTMLInputElement).checked).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: '회원 없이 시작' }));
  expect(onStart).toHaveBeenCalledWith(GOLF_ROUND, []);
});

test('회원을 둘 고르고 "Kim, Lee"를 적으면 4명으로 applyTemplate(at 0)', async () => {
  const run = vi.fn(async (_c: Command) => {});
  const onStart = vi.fn((t: Template, members: string[]) => void run({ type: 'applyTemplate', at: 0, blocks: t.blocks, members }));
  render(<TemplatePicker members={['Theo', 'Teddy', 'Park']} onStart={onStart} onClose={vi.fn()} onError={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: /골프 라운드/ }));
  // 체크 순서와 상관없이 설정의 차례로 보낸다
  await userEvent.click(screen.getByRole('checkbox', { name: 'Teddy' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Theo' }));
  await userEvent.type(screen.getByRole('textbox', { name: '목록에 없는 이름(쉼표로 나눠 적기)' }), 'Kim, Lee, ,');
  await userEvent.click(screen.getByRole('button', { name: '4명으로 시작' }));
  expect(run).toHaveBeenCalledWith({ type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo', 'Teddy', 'Kim', 'Lee'] });
});

test('회원별 자리가 없는 틀은 회원 단계 없이 바로 넣는다', async () => {
  const { onStart, onClose } = open();
  await userEvent.click(await screen.findByRole('button', { name: /봄 모임/ }));
  await waitFor(() => expect(onStart).toHaveBeenCalledWith(PLAIN, []));
  expect(screen.queryByRole('heading', { name: '참석 회원' })).toBeNull();
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test('틀 목록을 읽지 못하면 알림을 보이고 창은 닫힌다', async () => {
  vi.spyOn(api, 'templates').mockRejectedValue(new ApiError(0, '서버에 연결할 수 없습니다. 도구가 실행 중인지 확인하세요.'));
  const { onError, onClose, onStart } = open();
  await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining('서버에 연결할 수 없습니다')));
  expect(onClose).toHaveBeenCalled();
  expect(onStart).not.toHaveBeenCalled();
});

test('Esc로 닫으면 아무것도 넣지 않는다', async () => {
  const { onStart, onClose } = open();
  await screen.findByRole('button', { name: /골프 라운드/ });
  const dialog = document.querySelector('dialog')!;
  fireEvent(dialog, new Event('cancel', { cancelable: true }));
  dialog.close();
  expect(onClose).toHaveBeenCalled();
  expect(onStart).not.toHaveBeenCalled();
});

test('Editor: 틀로 시작하면 applyTemplate(at 0)이 나가고 첫 빈 자리가 골라진다', async () => {
  vi.spyOn(api, 'assets').mockResolvedValue([]);
  vi.spyOn(api, 'story').mockResolvedValue(emptyStory);
  vi.spyOn(api, 'onEvents').mockImplementation(() => () => {});
  vi.spyOn(api, 'config').mockResolvedValue({ club: { members: ['Theo'] } });
  const filled: Story = {
    ...emptyStory, rev: 2,
    blocks: [
      { id: 'x1', type: 'text', paragraphs: ['✍ 골프장을 소개해 주세요'] },
      { id: 'x2', type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    ],
  };
  const command = vi.spyOn(api, 'command').mockResolvedValue(filled);
  render(<Editor activity="a" members={['Theo']} onBack={vi.fn()} onOpenSetup={vi.fn()} />);
  await userEvent.click(await screen.findByRole('button', { name: START_LABEL }));
  await userEvent.click(await screen.findByRole('button', { name: /골프 라운드/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Theo' }));
  await act(async () => {
    await userEvent.click(screen.getByRole('button', { name: '1명으로 시작' }));
  });
  expect(command).toHaveBeenCalledWith('a', { type: 'applyTemplate', at: 0, blocks: GOLF_ROUND.blocks, members: ['Theo'] });
  await waitFor(() => expect(document.querySelector('.mark-selected')).not.toBeNull());
});
