import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import type { Story } from '../core/types';
import { StoryView, type RenderCtx } from './StoryView';

const css = fs.readFileSync(new URL('./story.css', import.meta.url), 'utf8');

/** 내보내기용 완성 문서. 스크립트와 바깥 요청 없이 이미지 주소만 쓴다. */
export function renderStoryHtml(story: Story, ctx: RenderCtx): string {
  const body = renderToStaticMarkup(createElement(StoryView, { story, ctx }));
  const bodyCss = `body { margin: 0; width: ${story.width}px; background: #FFFFFF; }`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>${bodyCss}\n${css}</style></head><body>${body}</body></html>`;
}
