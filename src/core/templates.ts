import { z } from 'zod';
import { LAYOUT_NAMES } from './layout';
import { hintFits, LAYOUT_KINDS, type BlankBlock, type Block, type LayoutKind, type Overlay, type SequenceBlock, type Story } from './types';

/**
 * 틀(설계 6.1): 이야기의 뼈대. 글과 빈 자리만 있다. 틀은 문서가 아니다: 펼치면(expandTemplate) 문서 블록이 된다.
 * perMember 연속 컷 자리는 틀에만 있고, 펼치면 회원마다 하나씩의 연속 컷 빈 자리가 된다.
 */
export type TemplateBlock =
  | { type: 'text'; paragraphs: string[] }
  | { type: 'blank'; want: 'photos'; layout: LayoutKind; hint: string; title?: Overlay }
  | { type: 'blank'; want: 'sequence'; hint: string; title?: Overlay; perMember?: boolean };
/** builtIn: 코드에 든 기본 틀(이름 바꾸기·지우기가 안 된다). savedAt: 사용자 틀을 저장한 시각(ISO). */
export type Template = { id: string; name: string; builtIn: boolean; savedAt?: string; blocks: TemplateBlock[] };

const OverlaySchema = z.object({ text: z.string(), color: z.string(), size: z.number() });
const HintSchema = z.string().refine(hintFits);

/** 틀 블록 목록의 모양(안내는 HINT_MAX자까지, 배치는 14종 가운데 하나). 틀 파일과 applyTemplate 명령이 같이 쓴다. */
export const TemplateBlocksSchema: z.ZodType<TemplateBlock[]> = z.array(z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), paragraphs: z.array(z.string()) }),
  z.discriminatedUnion('want', [
    z.object({ type: z.literal('blank'), want: z.literal('photos'), layout: z.enum(LAYOUT_KINDS), hint: HintSchema, title: OverlaySchema.optional() }),
    z.object({ type: z.literal('blank'), want: z.literal('sequence'), hint: HintSchema, title: OverlaySchema.optional(), perMember: z.boolean().optional() }),
  ]),
]));

/** perMember 자리의 제목 안에서 회원 이름으로 바뀌는 글자. */
export const MEMBER_TOKEN = '{이름}';
/** 틀로 저장할 때 비운 글의 문단. */
export const TEXT_HINT = '✍ 글을 써 주세요';
/** 틀로 저장할 때 비운 묶음·연속 컷 제목의 글. */
export const TITLE_HINT = '✍ 제목';
/** 연달은 연속 컷으로 만든 perMember 자리의 제목. */
export const MEMBER_TITLE = '{이름} : ✍ 한 줄 평';
/** 회원 없이 펼칠 때 MEMBER_TOKEN 자리에 들어가는 글. */
export const NO_MEMBER = '✍ 이름';

/** 기본 틀 "골프 라운드"(설계 6.2). 파일이 아니라 코드에 들어 있다. */
export const GOLF_ROUND: Template = {
  id: 'golf-round',
  name: '골프 라운드',
  builtIn: true,
  blocks: [
    { type: 'text', paragraphs: ['✍ 골프장을 소개해 주세요'] },
    { type: 'blank', want: 'photos', layout: 'circles', hint: '조 편성' },
    { type: 'blank', want: 'photos', layout: 'panorama', hint: '코스 경치' },
    { type: 'blank', want: 'photos', layout: 'justified', hint: '재미있는 장면' },
    { type: 'blank', want: 'sequence', perMember: true, hint: '회원별 스윙', title: { text: MEMBER_TITLE, color: 'auto', size: 34 } },
    { type: 'blank', want: 'photos', layout: 'grid3', hint: '식사' },
    { type: 'text', paragraphs: ['✍ 마무리 인사를 써 주세요'] },
  ],
};

/** 회원 이름 다듬기: 앞뒤 공백을 빼고, 빈 이름과 겹치는 이름을 버린다(처음 나온 차례). */
export function cleanMembers(members: string[]): string[] {
  return [...new Set(members.map((m) => m.trim()).filter((m) => m !== ''))];
}

/** 제목 사본(없으면 빈 객체). name이 있으면 MEMBER_TOKEN을 그 이름으로 바꾼다($ 같은 글자도 그대로 들어가게 split/join). */
const titleOf = (title: Overlay | undefined, name?: string): { title?: Overlay } =>
  title === undefined ? {} : { title: { ...title, text: name === undefined ? title.text : title.text.split(MEMBER_TOKEN).join(name) } };

/**
 * 틀 블록을 문서 블록으로 펼친다(설계 6.3). 블록마다 새 id. perMember 자리는 다듬은 회원마다 하나씩(그 차례로),
 * 제목의 MEMBER_TOKEN은 그 이름이 된다. 회원이 없으면 하나만, MEMBER_TOKEN은 NO_MEMBER가 된다.
 * perMember는 문서 블록에 남기지 않는다. 빈 문단만 있는 글은 넣지 않는다(빈 글 블록은 바른 문서가 아니다).
 */
export function expandTemplate(blocks: TemplateBlock[], members: string[], newId: () => string): Block[] {
  const names = cleanMembers(members);
  return blocks.flatMap((b): Block[] => {
    if (b.type === 'text') {
      const paragraphs = b.paragraphs.filter((p) => p.trim() !== '');
      return paragraphs.length === 0 ? [] : [{ id: newId(), type: 'text', paragraphs }];
    }
    if (b.want === 'photos') return [{ id: newId(), type: 'blank', want: 'photos', layout: b.layout, hint: b.hint, ...titleOf(b.title) }];
    if (!b.perMember) return [{ id: newId(), type: 'blank', want: 'sequence', hint: b.hint, ...titleOf(b.title) }];
    return (names.length > 0 ? names : [NO_MEMBER]).map((name) => ({ id: newId(), type: 'blank', want: 'sequence', hint: b.hint, ...titleOf(b.title, name) }));
  });
}

type SequenceLike = SequenceBlock | Extract<BlankBlock, { want: 'sequence' }>;
const isSequenceLike = (b: Block): b is SequenceLike => b.type === 'sequence' || (b.type === 'blank' && b.want === 'sequence');

/**
 * 이야기를 틀 블록으로 바꾼다(설계 6.6의 표). 글: 남기기면 그대로, 비우기면 [TEXT_HINT].
 * 사진 묶음: 빈 사진 자리(그 묶음의 배치, 안내는 빈 글, 제목은 남기기면 그대로·비우기면 글만 TITLE_HINT).
 * 연속 컷(빈 연속 컷 자리 포함)이 2개 이상 연달아: perMember 자리 하나(제목 MEMBER_TITLE, 색·크기는 첫 블록 제목의 것, 없으면 기본).
 * 연속 컷 하나: 빈 연속 컷 자리(제목은 사진 묶음과 같은 규칙). 빈 사진 자리: 그대로. 움짤과 로고: 넣지 않는다(연달음도 끊는다).
 * 빈 자리에서 온 안내는 남긴다(연달은 컷은 그 안의 처음 안내).
 */
export function templateFromStory(story: Story, opts: { keepText: boolean }): TemplateBlock[] {
  const titled = (title: Overlay | undefined) => (title === undefined ? {} : { title: opts.keepText ? { ...title } : { ...title, text: TITLE_HINT } });
  const hintOf = (b: SequenceLike) => (b.type === 'blank' ? b.hint : '');
  const out: TemplateBlock[] = [];
  const blocks = story.blocks;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (isSequenceLike(b)) {
      let end = i + 1;
      while (end < blocks.length && isSequenceLike(blocks[end]!)) end++;
      const run = blocks.slice(i, end) as SequenceLike[];
      if (run.length >= 2) {
        const style = b.title ?? { color: 'auto', size: 34 };
        const hint = run.map(hintOf).find((h) => h !== '') ?? '';
        out.push({ type: 'blank', want: 'sequence', perMember: true, hint, title: { text: MEMBER_TITLE, color: style.color, size: style.size } });
      } else {
        out.push({ type: 'blank', want: 'sequence', hint: hintOf(b), ...titled(b.title) });
      }
      i = end - 1;
      continue;
    }
    switch (b.type) {
      case 'text':
        out.push({ type: 'text', paragraphs: opts.keepText ? [...b.paragraphs] : [TEXT_HINT] });
        break;
      case 'photos':
        out.push({ type: 'blank', want: 'photos', layout: b.layout, hint: '', ...titled(b.title) });
        break;
      case 'blank': // 빈 사진 자리(연속 컷 자리는 위에서)
        out.push({ type: 'blank', want: 'photos', layout: b.layout, hint: b.hint, ...titleOf(b.title) });
        break;
      case 'gif':
      case 'logo':
        break;
    }
  }
  return out;
}

/** 틀의 뼈대 한 줄(틀 목록·MCP): 글은 "글", 사진 자리는 "안내(배치 이름)", 연속 컷 자리는 "안내(회원마다|연속 컷)". */
export function templateOutline(blocks: TemplateBlock[]): string {
  return blocks.map((b) => {
    if (b.type === 'text') return '글';
    if (b.want === 'photos') return b.hint ? `${b.hint}(${LAYOUT_NAMES[b.layout]})` : LAYOUT_NAMES[b.layout];
    if (b.hint) return `${b.hint}(${b.perMember ? '회원마다' : '연속 컷'})`;
    return b.perMember ? '연속 컷(회원마다)' : '연속 컷';
  }).join(' → ');
}
