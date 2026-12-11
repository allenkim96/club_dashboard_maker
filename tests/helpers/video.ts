import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ffmpegPath, runFfmpeg } from '../../src/core/ffmpeg';

/**
 * 테스트용 영상 하나. 프레임은 코드로 만들어 ffmpeg에 raw video로 흘려 넣는다.
 * width/height는 파일에 저장되는 크기다. rotate: 90이면 휴대폰 세로 영상처럼 회전 정보(display matrix)만 붙으므로
 * 320×180으로 만든 영상은 재생·디코딩하면 180 폭 × 320 높이가 된다. 표식(mark)은 저장된 프레임에 그려지므로 회전하지 않은 영상에서만 읽는다.
 */
export type FixtureVideo = {
  name: string; width: number; height: number; frames: number;
  fps?: number;                                                      // 기본 30
  codec?: 'hevc' | 'h264';                                           // 기본 'hevc'
  rotate?: 90;
  mark?: boolean;                                                    // 프레임 번호 표식을 그린다(기본 false)
  draw(i: number): { box?: { x: number; y: number; w: number; h: number }; shift?: { dx: number; dy: number } };
};

const MARK_BITS = 8;

/** 표식 칸 k의 가로 범위 [x0, x1). 칸의 한 변은 가로 폭의 1/16이다. */
function markCell(width: number, k: number): [number, number] {
  return [Math.round((k * width) / 16), Math.round(((k + 1) * width) / 16)];
}

function renderFrame(v: FixtureVideo, i: number): Buffer {
  const { width: w, height: h } = v;
  const { box, shift } = v.draw(i);
  const dx = shift?.dx ?? 0;
  const dy = shift?.dy ?? 0;
  const buf = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = (((y - dy) % h) + h) % h;
    for (let x = 0; x < w; x++) {
      const sx = (((x - dx) % w) + w) % w;
      // 체크무늬 위에 잔무늬를 얹어 전체를 옮기면 거의 모든 화소가 바뀌게 한다.
      const checker = ((sx >> 3) + (sy >> 3)) & 1 ? 190 : 70;
      const v8 = checker + (((sx * 7 + sy * 13) & 15) - 8);
      const o = (y * w + x) * 3;
      buf[o] = v8; buf[o + 1] = v8; buf[o + 2] = v8;
    }
  }
  if (box) {
    const x0 = Math.max(0, Math.round(box.x)); const x1 = Math.min(w, Math.round(box.x + box.w));
    const y0 = Math.max(0, Math.round(box.y)); const y1 = Math.min(h, Math.round(box.y + box.h));
    for (let y = y0; y < y1; y++) buf.fill(255, (y * w + x0) * 3, (y * w + x1) * 3);
  }
  if (v.mark) {
    const top = Math.round(h - w / 16);
    for (let k = 0; k < MARK_BITS; k++) {
      const [x0, x1] = markCell(w, k);
      const value = (i >> k) & 1 ? 255 : 0;
      for (let y = Math.max(0, top); y < h; y++) buf.fill(value, (y * w + x0) * 3, (y * w + x1) * 3);
    }
  }
  return buf;
}

/** 영상을 만들어 dir에 쓰고 절대 경로를 돌려준다. 같은 입력이면 같은 프레임이 나온다. */
export async function makeVideo(dir: string, v: FixtureVideo): Promise<string> {
  await fs.mkdir(dir, { recursive: true });
  const file = path.resolve(dir, v.name);
  const fps = v.fps ?? 30;
  const encoder = (v.codec ?? 'hevc') === 'hevc'
    ? ['-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '18', '-tag:v', 'hvc1', '-x265-params', 'log-level=error:frame-threads=1:pools=1']
    : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-threads', '1'];
  // 회전 정보는 인코딩이 끝난 파일에 스트림 복사로 붙인다(인코딩 단계에서 붙이면 ffmpeg이 프레임을 실제로 돌려 버린다).
  const encoded = v.rotate === 90 ? `${file}.눕힘.mp4` : file;
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-video_size', `${v.width}x${v.height}`, '-framerate', String(fps),
    '-i', 'pipe:0',
    ...encoder, '-pix_fmt', 'yuv420p', '-g', '15', encoded,
  ];

  const child = spawn(ffmpegPath(), args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.on('data', (c: Buffer) => { stderr += c.toString('utf8'); });
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`영상 만들기 실패: ${stderr.trim()}`))));
  });
  // 인코더가 먼저 죽으면 stdin 쓰기가 EPIPE로 실패한다. 진짜 원인은 done이 알려 준다.
  child.stdin.on('error', () => {});
  try {
    for (let i = 0; i < v.frames; i++) {
      if (!child.stdin.write(renderFrame(v, i))) {
        await once(child.stdin, 'drain');
      }
    }
    child.stdin.end();
    await done;
    if (encoded !== file) {
      // -display_rotation은 입력 옵션이다(반시계 방향 각도). 휴대폰 세로 영상처럼 "시계 방향 90도로 보여 주라"는 display matrix(-90)가 붙는다.
      await runFfmpeg(['-y', '-display_rotation', '-90', '-i', encoded, '-c', 'copy', file]);
      await fs.rm(encoded, { force: true });
    }
  } catch (e) {
    child.kill();
    throw e;
  }
  return file;
}

/** 표식에서 프레임 번호를 읽는다. 크기가 바뀌고 JPEG으로 압축된 그림도 읽는다. */
export async function frameIndexOf(image: Buffer): Promise<number> {
  const { data, info } = await sharp(image).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const cell = w / 16;
  const cy = Math.round(h - cell / 2);
  let index = 0;
  for (let k = 0; k < MARK_BITS; k++) {
    // 칸 한가운데 가까운 화소들의 평균으로 흰색/검은색을 가른다.
    const cx = (k + 0.5) * cell;
    const r = Math.max(1, Math.floor(cell / 4));
    let sum = 0; let n = 0;
    for (let y = Math.max(0, Math.round(cy - r)); y <= Math.min(h - 1, Math.round(cy + r)); y++) {
      for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) { sum += data[y * w + x]; n++; }
    }
    if (sum / n >= 128) index |= 1 << k;
  }
  return index;
}
