import { useCallback, useEffect, useRef, useState } from 'react';
import type { Story } from '../core/types';
import { StoryView, type RenderCtx } from '../render/StoryView';
import { api, ApiError, type ExportPlan } from './api';
import { Icon } from './Icon';
import { withEndLogo } from './StoryPane';

/** JPG 한 장의 최대 높이(서버의 JPG_MAX_HEIGHT와 같다). 넘으면 서버가 알아서 나눈다. */
const JPG_MAX_HEIGHT = 65535;
const DEFAULT_MAX_HEIGHT = '10000';
const MB = 1024 * 1024;
/** 서버가 준비한 내용을 잃었을 때(시간이 지났거나 서버를 다시 켰을 때) 보내는 문장의 앞부분. */
const TOKEN_GONE = '미리 준비한 내용이 없거나';

type Format = 'png' | 'jpg';
type Phase = 'preparing' | 'ready' | 'saving' | 'saved';

/** 1 MB 이상은 소수 한 자리 MB, 그 아래는 KB 정수. */
export function formatBytes(bytes: number): string {
  return bytes >= MB ? `${(bytes / MB).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

/** 세로 길이에는 천 단위 쉼표를 넣는다. 폭(1200)은 그대로 둔다. */
const formatPx = (n: number) => n.toLocaleString('en-US');
const PREVIEW_WIDTH = 300;
/** 저장한 파일이 들어간 폴더 */
export const folderOf = (file: string) => file.replace(/[\\/][^\\/]*$/, '');

const sentence = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const isTokenGone = (e: unknown) => e instanceof ApiError && e.status === 400 && e.message.startsWith(TOKEN_GONE);

/** "긴 이미지로 저장" 대화 상자. 열리면 바로 준비하고, 크기와 용량을 보여 준 뒤 고른 형식으로 저장한다. */
export function ExportDialog(props: { activity: string; story: Story; ctx: RenderCtx; onClose(): void }): React.JSX.Element {
  const { activity, onClose } = props;
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  const [phase, setPhase] = useState<Phase>('preparing');
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>('png');
  const [split, setSplit] = useState(false);
  const [maxHeight, setMaxHeight] = useState(DEFAULT_MAX_HEIGHT);
  const [files, setFiles] = useState<string[]>([]);

  const prepare = useCallback(async (): Promise<ExportPlan> => {
    const next = await api.exportPrepare(activity);
    if (alive.current) setPlan(next);
    return next;
  }, [activity]);

  const startPrepare = useCallback(() => {
    setPhase('preparing');
    setError(null);
    prepare().then(
      () => alive.current && setPhase('ready'),
      (e: unknown) => {
        if (!alive.current) return;
        setError(sentence(e, '이미지를 만들지 못했습니다. 다시 시도해 보세요'));
        setPhase('ready');
      },
    );
  }, [prepare]);

  useEffect(() => {
    alive.current = true;
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    startPrepare();
    return () => {
      alive.current = false;
    };
  }, [startPrepare]);

  useEffect(() => {
    if (phase === 'saved') closeButton.current?.focus();
  }, [phase]);

  const validHeight = /^\d+$/.test(maxHeight) && Number(maxHeight) > 0;
  const saving = phase === 'saving';

  async function save() {
    if (!plan || (split && !validHeight)) return;
    const opts = { format, maxHeight: split ? Number(maxHeight) : null };
    setPhase('saving');
    setError(null);
    try {
      let result: { files: string[] };
      try {
        result = await api.exportCommit(activity, plan.token, opts);
      } catch (e) {
        if (!isTokenGone(e)) throw e;
        const fresh = await prepare(); // 한 번만 다시 준비한다
        result = await api.exportCommit(activity, fresh.token, opts);
      }
      if (!alive.current) return;
      setFiles(result.files);
      setPhase('saved');
    } catch (e) {
      if (!alive.current) return;
      setError(sentence(e, '저장하지 못했습니다. 다시 저장해 보세요'));
      setPhase('ready');
    }
  }

  const close = () => dialog.current?.close();
  const jpgSplits = plan !== null && format === 'jpg' && !split && plan.height > JPG_MAX_HEIGHT;
  const showOptions = plan !== null && phase !== 'preparing' && phase !== 'saved';

  return (
    <dialog
      ref={dialog}
      className="export-dialog"
      aria-labelledby="export-title"
      aria-busy={phase === 'preparing' || saving}
      onCancel={(e) => saving && e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && saving) e.preventDefault();
      }}
      onClose={onClose}
    >
      <div className="export-preview" aria-label="저장될 모습">
        <div className="export-preview-paper" style={{ zoom: PREVIEW_WIDTH / props.story.width }} inert>
          <StoryView story={withEndLogo(props.story, props.ctx)} ctx={props.ctx} />
        </div>
      </div>
      <div className="export-side">
      <h2 id="export-title" className="export-title">긴 이미지로 저장</h2>

      {phase === 'preparing' && <p className="export-progress" role="status">이미지를 만드는 중입니다</p>}

      {showOptions && (
        <form
          id="export-form"
          className="export-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="export-size">
            <span className="num">{`${plan.width} × ${formatPx(plan.height)}`}</span>
            <span className="export-unit">픽셀</span>
          </p>

          <fieldset className="export-group" disabled={saving}>
            <legend className="export-label">형식</legend>
            <div className="seg export-formats">
              {(['png', 'jpg'] as const).map((f) => (
                <button key={f} type="button" className="num" aria-pressed={format === f} onClick={() => setFormat(f)}>
                  {`${f.toUpperCase()} ${formatBytes(plan.bytes[f])}`}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="export-group">
            <label className="switch export-check">
              <input type="checkbox" checked={split} disabled={saving} onChange={(e) => setSplit(e.target.checked)} />
              <span className="switch-track" aria-hidden="true" />
              <span>여러 장으로 나누기</span>
            </label>
            {split && (
              <div className="export-split">
                <label className="export-max">
                  <span>최대 세로 길이</span>
                  <input
                    className="field num export-max-input"
                    type="text"
                    inputMode="numeric"
                    value={maxHeight}
                    disabled={saving}
                    aria-invalid={!validHeight}
                    aria-describedby="export-max-note"
                    onChange={(e) => setMaxHeight(e.target.value.trim())}
                  />
                  <span className="export-unit">픽셀</span>
                </label>
                <p id="export-max-note" className={validHeight ? 'export-note' : 'export-note is-invalid'}>
                  {validHeight ? '블록 경계에서 나누고, 파일 이름에 순번을 붙입니다.' : '최대 세로 길이는 1 이상의 정수로 적어 주세요'}
                </p>
              </div>
            )}
          </div>

          {jpgSplits && <p className="export-notice">JPG는 자동으로 여러 장으로 나뉩니다</p>}
          {plan.missing.length > 0 && (
            <div className="export-missing">
              <p className="export-missing-title">{`사진 ${plan.missing.length}장을 읽지 못했습니다`}</p>
              <p className="export-note">이 사진은 회색 칸으로 저장됩니다. 그대로 저장하거나, 닫고 사진 파일을 확인하세요.</p>
              <ul className="export-files" aria-label="읽지 못한 사진">
                {plan.missing.map((name, i) => <li key={`${i}-${name}`}>{name}</li>)}
              </ul>
            </div>
          )}
          {saving && <p className="export-progress" role="status">저장하는 중입니다</p>}
        </form>
      )}

      {phase === 'saved' && (
        <div className="export-done">
          <p className="export-done-title" role="status">저장했습니다</p>
          <ul className="export-files" aria-label="저장한 파일">
            {files.map((f) => <li key={f}>{f}</li>)}
          </ul>
          {files.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost export-copy"
              onClick={() => {
                void navigator.clipboard?.writeText(folderOf(files[0]!)).then(
                  () => alive.current && setCopied(true),
                  () => alive.current && setError('경로를 복사하지 못했습니다. 위의 경로를 직접 골라 복사하세요'),
                );
              }}
            >
              <Icon name={copied ? 'check' : 'copy'} size={16} />
              {copied ? '복사했습니다' : '경로 복사'}
            </button>
          )}
        </div>
      )}

      {error && <p className="error-line export-error" role="alert">{error}</p>}

      <div className="export-actions">
        {showOptions && (
          // form 바깥에 있지만 form의 저장 단추다: 입력 칸에서 Enter로도 저장한다
          <button type="submit" form="export-form" className="btn btn-go" disabled={saving || (split && !validHeight)}>
            저장
          </button>
        )}
        {plan === null && error !== null && phase !== 'preparing' && (
          <button type="button" className="btn btn-go" onClick={startPrepare}>다시 시도</button>
        )}
        <button ref={closeButton} type="button" className="btn btn-ghost" disabled={saving} onClick={close}>닫기</button>
      </div>
      </div>
    </dialog>
  );
}
