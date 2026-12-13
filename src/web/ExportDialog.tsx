import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LAYOUT_NAMES } from '../core/layout';
import type { BlankBlock, Story } from '../core/types';
import { assetKey, StoryView, type RenderCtx } from '../render/StoryView';
import { blankSentence, findBlanks, placeholderSentence, type Blank } from '../core/placeholders';
import { api, ApiError, type ExportPlan, type ExportResult } from './api';
import { Icon } from './Icon';
import { formatBytes, piecesOf, saveLabel, unsavedIn } from './pieces';

/** JPG 한 장의 최대 높이(서버의 JPG_MAX_HEIGHT와 같다). 넘으면 서버가 알아서 나눈다. */
const JPG_MAX_HEIGHT = 65535;
const DEFAULT_MAX_HEIGHT = '10000';
/** 서버가 준비한 내용을 잃었을 때(시간이 지났거나 서버를 다시 켰을 때) 보내는 문장의 앞부분. */
const TOKEN_GONE = '미리 준비한 내용이 없거나';

type Format = 'png' | 'jpg';
type Phase = 'preparing' | 'ready' | 'saving' | 'saved';

/** 세로 길이에는 천 단위 쉼표를 넣는다. 폭(1200)은 그대로 둔다. */
const formatPx = (n: number) => n.toLocaleString('en-US');
const PREVIEW_WIDTH = 300;
/** 미리 보기에서 조각 사이 틈(화면 px). */
const PREVIEW_GAP = 14;
/** 저장한 파일이 들어간 폴더 */
export const folderOf = (file: string) => file.replace(/[\\/][^\\/]*$/, '');

const sentence = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const isTokenGone = (e: unknown) => e instanceof ApiError && e.status === 400 && e.message.startsWith(TOKEN_GONE);
const kindOfFile = (f: string) => (/\.gif$/i.test(f) ? '움짤' : '이미지');
/** 이름을 늘어놓는 가장 많은 수. 더 있으면 "외 N개". */
const STALE_SHOWN = 5;
/** 채우지 않은 안내(와 빈 자리)를 늘어놓는 가장 많은 수. 더 있으면 "외 N곳". */
const PLACEHOLDERS_SHOWN = 5;
/** 안내가 빈 연속 컷 자리의 이름(편집 화면의 점선 칸과 같다). */
const SEQUENCE_NAME = '연속 컷';

/**
 * 저장할 때 빠지는 빈 자리의 줄(설계 6.7): `자리: 안내`. 안내가 비었으면 배치 이름(사진 자리) 또는 "연속 컷"을 쓴다(설계 6.6).
 * 자리(where)는 준비한 문서의 순서(findBlanks)라 지금 문서에서 같은 이름의 자리를 찾아 그 블록을 본다. 찾지 못하면 자리만 적는다.
 */
export function blankLines(blanks: Blank[], story: Story): string[] {
  const spots = story.blocks.filter((b): b is BlankBlock => b.type === 'blank');
  const byWhere = new Map(findBlanks(story).map((f, k) => [f.where, spots[k]]));
  return blanks.map((b) => {
    const spot = byWhere.get(b.where);
    const name = b.hint !== '' ? b.hint : spot === undefined ? '' : spot.want === 'photos' ? LAYOUT_NAMES[spot.layout] : SEQUENCE_NAME;
    return name === '' ? b.where : `${b.where}: ${name}`;
  });
}

/** 예전에 도구가 저장했고 아직 폴더에 남은 파일을 알리는 한 문장. 없으면 null. */
export function staleSentence(names: string[]): string | null {
  if (names.length === 0) return null;
  const shown = names.slice(0, STALE_SHOWN).join(', ');
  const more = names.length > STALE_SHOWN ? ` 외 ${names.length - STALE_SHOWN}개` : '';
  return `예전에 저장한 파일이 폴더에 남아 있습니다: ${shown}${more}. 올릴 때 섞이지 않게 하세요.`;
}

/** 저장되는 파일 하나의 줄: 번호(올릴 순서), 종류, 내용(크기나 경로). */
function FileRow(props: { no: number; kind: string; children: string }): React.JSX.Element {
  return (
    <li className="file-row">
      <span className="file-no num">{props.no}</span>
      <span className="file-kind">{props.kind}</span>
      <span className="file-path num">{props.children}</span>
    </li>
  );
}

/**
 * "긴 이미지로 저장"(움짤이 있으면 "파일 N개로 저장") 대화 상자. 열리면 바로 준비하고, 크기와 용량을 보여 준 뒤 고른 형식으로 저장한다.
 * 움짤이 있으면 서버가 알려 준 파일 조각을 올릴 순서대로 보여 주고, 화면의 조각 수와 다르면 까닭을 말한다.
 */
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
  const [stale, setStale] = useState<string[]>([]);
  // 저장될 모습: 빈 자리는 저장할 때 빠지므로(설계 6.3) 미리 보기에도 그리지 않는다.
  const shown = useMemo(() => (props.story.blocks.some((b) => b.type === 'blank')
    ? { ...props.story, blocks: props.story.blocks.filter((b) => b.type !== 'blank') }
    : props.story), [props.story]);
  const hasGif = shown.blocks.some((b) => b.type === 'gif');
  const onScreen = useMemo(() => piecesOf(shown.blocks, unsavedIn(props.ctx)), [shown, props.ctx]);
  // 준비가 끝나면 이름과 미리 보기는 서버가 실제로 쓸 파일을 따른다(읽지 못한 움짤은 빠진다).
  const title = plan === null || !hasGif ? saveLabel(shown.blocks, onScreen) : `파일 ${plan.parts.length}개로 저장`;
  const previewCtx = useMemo<RenderCtx>(() => {
    const gone = new Set(plan?.missingGifs ?? []);
    if (gone.size === 0) return props.ctx;
    const assets = new Map(props.ctx.assets);
    for (const b of shown.blocks) {
      if (b.type === 'gif' && gone.has(b.src.path.split('/').pop() ?? b.src.path)) assets.delete(assetKey(b.src));
    }
    return { ...props.ctx, assets };
  }, [plan, props.ctx, shown]);
  const previewZoom = PREVIEW_WIDTH / props.story.width;

  const prepare = useCallback(async (current: () => boolean = () => true): Promise<ExportPlan> => {
    const next = await api.exportPrepare(activity);
    if (alive.current && current()) setPlan(next);
    return next;
  }, [activity]);

  // 마지막으로 시작한 준비만 화면을 바꾼다. 효과가 다시 돌면(개발 빌드의 StrictMode, 다시 열기) 앞선 준비의 답은 버린다:
  // 늦게 온 답이 저장 중이거나 저장한 화면을 준비된 화면으로 되돌리거나, 다른 준비의 내용으로 바꾸지 않게.
  const prepareRun = useRef(0);
  const startPrepare = useCallback(() => {
    const run = ++prepareRun.current;
    const current = () => alive.current && prepareRun.current === run;
    setPhase('preparing');
    setError(null);
    prepare(current).then(
      () => current() && setPhase('ready'),
      (e: unknown) => {
        if (!current()) return;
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

  const placeholders = plan?.placeholders ?? [];
  const blanks = useMemo(() => blankLines(plan?.blanks ?? [], props.story), [plan, props.story]);
  const validHeight = /^\d+$/.test(maxHeight) && Number(maxHeight) > 0;
  const saving = phase === 'saving';

  async function save() {
    if (!plan || (split && !validHeight)) return;
    const opts = { format, maxHeight: split ? Number(maxHeight) : null };
    setPhase('saving');
    setError(null);
    try {
      let result: ExportResult;
      try {
        result = await api.exportCommit(activity, plan.token, opts);
      } catch (e) {
        if (!isTokenGone(e)) throw e;
        const fresh = await prepare(); // 한 번만 다시 준비한다
        result = await api.exportCommit(activity, fresh.token, opts);
      }
      if (!alive.current) return;
      setFiles(result.files);
      setStale(result.stale);
      setPhase('saved');
    } catch (e) {
      if (!alive.current) return;
      setError(sentence(e, '저장하지 못했습니다. 다시 저장해 보세요'));
      setPhase('ready');
    }
  }

  const close = () => dialog.current?.close();
  const staleNote = staleSentence(stale);
  // JPG 한계는 파일 하나의 높이다: 움짤로 나뉜 이미지 파일마다 본다.
  const jpgSplits = plan !== null && format === 'jpg' && !split && plan.parts.some((p) => p.kind === 'image' && p.height > JPG_MAX_HEIGHT);
  const showOptions = plan !== null && phase !== 'preparing' && phase !== 'saved';
  // 화면의 조각 수와 저장할(저장한) 파일 수가 다르면 까닭을 말한다.
  const fileCount = phase === 'saved' ? files.length : plan?.parts.length ?? 0;
  const countNote = (() => {
    if (!hasGif || plan === null || phase === 'preparing' || fileCount === onScreen.length) return null;
    const why: string[] = [];
    if (plan.missingGifs.length > 0) why.push('읽지 못한 움짤은 저장하지 않습니다.');
    if (fileCount > plan.parts.length) why.push('최대 세로 길이를 넘는 이미지를 나누었습니다.');
    const head = phase === 'saved'
      ? `화면의 조각은 ${onScreen.length}개이지만 파일 ${fileCount}개를 저장했습니다.`
      : `화면의 조각은 ${onScreen.length}개이지만 파일은 ${fileCount}개입니다.`;
    return [head, ...why].join(' ');
  })();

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
        <div
          className={`export-preview-paper${hasGif ? ' pieces' : ''}`}
          style={{ zoom: previewZoom, ...(hasGif ? { '--split-gap': `${PREVIEW_GAP / previewZoom}px` } as CSSProperties : {}) }}
          inert
        >
          <StoryView story={shown} ctx={previewCtx} />
        </div>
      </div>
      <div className="export-side">
      <h2 id="export-title" className="export-title">{title}</h2>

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
          {hasGif ? (
            <ol className="export-files export-parts" aria-label="저장할 파일">
              {plan.parts.map((part, i) => (
                <FileRow key={i} no={i + 1} kind={part.kind === 'gif' ? '움짤' : '이미지'}>
                  {part.kind === 'gif'
                    ? `${part.width} × ${formatPx(part.height)}, ${formatBytes(part.bytes)}`
                    : `${plan.width} × ${formatPx(part.height)}`}
                </FileRow>
              ))}
            </ol>
          ) : (
            <p className="export-size">
              <span className="num">{`${plan.width} × ${formatPx(plan.height)}`}</span>
              <span className="export-unit">픽셀</span>
            </p>
          )}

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
                {hasGif && validHeight && (
                  <p className="export-note">최대 세로 길이를 넘는 이미지는 여러 파일로 나뉘고, 번호는 올릴 순서대로 이어집니다.</p>
                )}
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
          {plan.missingGifs.length > 0 && (
            <div className="export-missing">
              <p className="export-missing-title">{`움짤 ${plan.missingGifs.length}개를 읽지 못했습니다`}</p>
              <p className="export-note">이 움짤은 저장하지 않습니다. 그대로 저장하거나, 닫고 구간을 다시 고르세요.</p>
              <ul className="export-files" aria-label="읽지 못한 움짤">
                {plan.missingGifs.map((name, i) => <li key={`${i}-${name}`}>{name}</li>)}
              </ul>
            </div>
          )}
          {blanks.length > 0 && (
            <div className="export-missing export-placeholders export-blanks">
              <p className="export-missing-title">{blankSentence(blanks.length)}</p>
              <ul className="export-files" aria-label="채우지 않은 자리">
                {blanks.slice(0, PLACEHOLDERS_SHOWN).map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}
              </ul>
              {blanks.length > PLACEHOLDERS_SHOWN && <p className="export-note">{`외 ${blanks.length - PLACEHOLDERS_SHOWN}곳`}</p>}
            </div>
          )}
          {placeholders.length > 0 && (
            <div className="export-missing export-placeholders">
              <p className="export-missing-title">{placeholderSentence(placeholders.length)}</p>
              <ul className="export-files" aria-label="채우지 않은 안내">
                {placeholders.slice(0, PLACEHOLDERS_SHOWN).map((p, i) => <li key={`${i}-${p.where}`}>{`${p.where}: ${p.text}`}</li>)}
              </ul>
              {placeholders.length > PLACEHOLDERS_SHOWN && <p className="export-note">{`외 ${placeholders.length - PLACEHOLDERS_SHOWN}곳`}</p>}
            </div>
          )}
          {countNote && <p className="export-notice">{countNote}</p>}
          {saving && <p className="export-progress" role="status">저장하는 중입니다</p>}
        </form>
      )}

      {phase === 'saved' && (
        <div className="export-done">
          <p className="export-done-title" role="status">저장했습니다</p>
          {hasGif && files.length > 1 ? (
            <>
              <p className="export-where">
                <span className="export-label">저장한 폴더</span>
                <span className="export-folder num">{folderOf(files[0]!)}</span>
              </p>
              <p className="export-order">이 순서대로 올리세요</p>
              <ol className="export-files export-saved" aria-label="저장한 파일">
                {files.map((f, i) => <FileRow key={f} no={i + 1} kind={kindOfFile(f)}>{f.slice(folderOf(f).length + 1)}</FileRow>)}
              </ol>
              {countNote && <p className="export-notice">{countNote}</p>}
            </>
          ) : (
            <ul className="export-files" aria-label="저장한 파일">
              {files.map((f) => <li key={f}>{f}</li>)}
            </ul>
          )}
          {staleNote && <p className="export-notice">{staleNote}</p>}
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
