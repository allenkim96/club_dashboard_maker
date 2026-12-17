import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command } from '../core/commands';
import type { Story } from '../core/types';
import { api, explain, type IncomingMeme, type JumpTo } from './api';

const RETRY = '잠시 뒤 다시 해 보세요';

/** editor: 이 탭의 편집 화면 이름. meme: 확장이 이 화면에 보낸 짤. open: 변경 알림이 열리거나 다시 열린 때. */
export type StoryEvents = { editor: string; meme(m: IncomingMeme): void; open?(): void };

/**
 * 서버가 돌려준 문서가 유일한 상태다. 명령은 서버에 보내고 그 답으로 바꾼다.
 * 변경 알림(api.onEvents)으로 바깥 변경(다른 창, Claude)을 받아 다시 읽는다.
 * 실패하면 error에 한 문장을 두고 문서는 그대로 둔다.
 * events: 이 탭의 편집 화면 이름과 그 이름으로 온 알림(짤 설계 9장). 변경 알림은 탭마다 하나라서 여기서 함께 듣는다.
 */
export function useStory(activity: string, opts?: { before?(): Promise<void> | void; events?: StoryEvents }): {
  story: Story | null;
  /** 서버가 받았으면 true, 실패했으면(error에 문장) false */
  run(cmd: Command): Promise<boolean>;
  undo(): void;
  redo(): void;
  /** 작업 내역에서 고른 단계로 한 번에 간다. */
  jump(to: JumpTo): void;
  /** 다른 곳(버전 되돌리기, 작업 파일 불러오기)에서 서버가 돌려준 문서를 받아들인다. */
  adopt(next: Story): void;
  error: string | null;
  /** 보낸 명령이 답을 기다리는 중 */
  busy: boolean;
  /** 지금 받아 둔 문서. 다시 그리기를 기다리지 않으므로 run이 끝난 바로 뒤에 그 답을 읽는다. */
  latest(): Story | null;
  /** 마지막으로 실패한 일의 문장(error에 둔 것과 같다). run이 false를 돌려준 바로 뒤에 읽는다. */
  lastError(): string | null;
} {
  const [story, setStory] = useState<Story | null>(null);
  const [error, setError] = useState<string | null>(null);
  const current = useRef<Story | null>(null);
  const failed = useRef<string | null>(null);
  const alive = useRef(true);
  const [out, setOut] = useState(0);
  // 그릴 때마다 새 객체가 오므로 ref로 읽는다: undo·redo·jump의 정체가 바뀌지 않는다.
  const before = useRef(opts?.before);
  before.current = opts?.before;
  const events = useRef(opts?.events);
  events.current = opts?.events;

  // rev는 늘기만 하므로, 늦게 도착한 옛 답은 버린다.
  const accept = useCallback((next: Story) => {
    if (!alive.current) return;
    if (current.current && next.rev < current.current.rev) return;
    current.current = next;
    setStory(next);
    setError(null);
  }, []);

  const fail = useCallback((e: unknown) => {
    failed.current = explain(e, RETRY);
    if (alive.current) setError(failed.current);
  }, []);
  const latest = useCallback(() => current.current, []);
  const lastError = useCallback(() => failed.current, []);

  useEffect(() => {
    alive.current = true;
    current.current = null;
    setStory(null);
    setError(null);
    setOut(0);
    const load = () => api.story(activity).then(accept, (e: unknown) => {
      if (alive.current) setError(explain(e, current.current ? RETRY : '폴더가 옮겨졌다면 새 자리에서 다시 여세요'));
    });
    void load();
    const stop = api.onEvents(activity, events.current?.editor ?? null, {
      rev: (rev) => {
        if (rev !== current.current?.rev) void load();
      },
      meme: (m) => events.current?.meme(m),
      open: () => events.current?.open?.(),
    });
    return () => {
      alive.current = false;
      stop();
    };
  }, [activity, accept]);

  const run = useCallback(async (cmd: Command): Promise<boolean> => {
    setOut((n) => n + 1);
    try {
      accept(await api.command(activity, cmd));
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      if (alive.current) setOut((n) => n - 1);
    }
  }, [activity, accept, fail]);

  // 되돌리기·다시 하기·건너뛰기는 누른 차례대로 하나씩 서버에 간다(앞의 것이 끝난 뒤에 다음 것).
  const queue = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((send: () => Promise<void>) => {
    queue.current = queue.current.then(async () => {
      try {
        // 기다리는 값이 있으면 그것이 먼저 서버에 가야 한다. 그것이 실패했으면(오류 문장은 이미 떠 있다) 보내지 않는다.
        try {
          await before.current?.();
        } catch {
          return;
        }
        await send();
      } catch (e) {
        fail(e);
      }
    });
  }, [fail]);

  const step = useCallback((kind: 'undo' | 'redo') => {
    enqueue(async () => {
      const s = await api[kind](activity);
      if (s) accept(s); // 되돌릴 것이 없으면(204) 아무것도 바꾸지 않는다
    });
  }, [activity, accept, enqueue]);

  const undo = useCallback(() => step('undo'), [step]);
  const redo = useCallback(() => step('redo'), [step]);
  const jump = useCallback((to: JumpTo) => {
    enqueue(async () => {
      accept(await api.jump(activity, to));
    });
  }, [activity, accept, enqueue]);

  return { story, run, undo, redo, jump, adopt: accept, error, busy: out > 0, latest, lastError };
}
