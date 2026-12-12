/**
 * 화면을 눈으로 확인할 때 쓰는 버릴 사진 폴더 둘을 OS 임시 폴더에 만든다(실제 폴더는 건드리지 않는다).
 * 활동 폴더 두 개, 서로 다른 모양(가로·세로·EXIF로 돌린 사진)의 사진 14장, 시험용 영상 두 개(ffmpeg으로 만든다):
 * 회전 정보가 붙은 세로 영상(한 번 크게 움직인다)과 가로 영상(두 번 움직인다).
 * 사진마다 큰 번호를 그려 구별한다. 실행: npx tsx scripts/demo-club.ts → 활동 폴더 두 곳의 경로를 한 줄씩 출력한다.
 * 도구의 시작 화면에 이 경로를 붙여 넣어 연다(이 스크립트는 사용자의 최근 목록을 건드리지 않는다).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { makeClub } from '../tests/helpers/fixtures';
import { makeVideo } from '../tests/helpers/video';

type DemoPhoto = { n: number; w: number; h: number; color: string; at: string; rotated?: boolean };

const pad = (n: number) => String(n).padStart(2, '0');
const exifDate = (d: Date) =>
  `${d.getFullYear()}:${pad(d.getMonth() + 1)}:${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

async function writeNumbered(dir: string, p: DemoPhoto): Promise<void> {
  const size = Math.round(Math.min(p.w, p.h) * 0.55);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${p.w}" height="${p.h}">
    <text x="50%" y="50%" dy="0.35em" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700"
      font-size="${size}" fill="#ffffff" fill-opacity="0.92">${p.n}</text></svg>`;
  // 보이는 모습(세로 사진)으로 그린 뒤, EXIF 회전 사진은 픽셀을 눕혀 저장하고 orientation 6(시계 방향 90도)을 적는다.
  let upright = await sharp({ create: { width: p.w, height: p.h, channels: 3, background: p.color } })
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  if (p.rotated) upright = await sharp(upright).rotate(-90).png().toBuffer();
  let img = sharp(upright).withExif({ IFD2: { DateTimeOriginal: exifDate(new Date(p.at)) } });
  if (p.rotated) img = img.withMetadata({ orientation: 6 });
  await img.jpeg({ quality: 85 }).toFile(path.join(dir, `IMG_${String(p.n).padStart(4, '0')}.jpg`));
}

const FIRST: DemoPhoto[] = [
  // 아침: 클럽하우스
  { n: 1, w: 1600, h: 1200, color: '#3E7CB1', at: '2026-05-24T07:02:00' },
  { n: 2, w: 1600, h: 1200, color: '#81A4CD', at: '2026-05-24T07:04:00' },
  { n: 3, w: 1200, h: 1600, color: '#DBB957', at: '2026-05-24T07:05:30' },
  // 전반: 3번 홀
  { n: 4, w: 1600, h: 900, color: '#4F9D69', at: '2026-05-24T08:40:00' },
  { n: 5, w: 1200, h: 1600, color: '#2E6E4B', at: '2026-05-24T08:41:00', rotated: true },
  { n: 6, w: 1600, h: 1200, color: '#8FB339', at: '2026-05-24T08:43:00' },
  { n: 7, w: 1600, h: 1600, color: '#B5838D', at: '2026-05-24T08:44:00' },
  { n: 8, w: 900, h: 1600, color: '#6D597A', at: '2026-05-24T08:46:00' },
  // 식사
  { n: 9, w: 1600, h: 1200, color: '#E07A5F', at: '2026-05-24T12:10:00' },
  { n: 10, w: 1600, h: 1200, color: '#C44536', at: '2026-05-24T12:12:00' },
];

const SECOND: DemoPhoto[] = [
  { n: 11, w: 1600, h: 1067, color: '#457B9D', at: '2026-04-12T09:00:00' },
  { n: 12, w: 1067, h: 1600, color: '#1D3557', at: '2026-04-12T09:03:00' },
  { n: 13, w: 1600, h: 1067, color: '#A8DADC', at: '2026-04-12T11:30:00' },
  { n: 14, w: 1600, h: 1067, color: '#E63946', at: '2026-04-12T11:31:00' },
];

async function main(): Promise<void> {
  const { roots } = await makeClub();
  const first = roots.activityDir; // '20260524 베르힐 영종 CC'
  const second = path.join(roots.clubRoot, '20260412 스카이72 하늘코스');
  await fs.mkdir(second, { recursive: true });
  for (const p of FIRST) await writeNumbered(first, p);
  for (const p of SECOND) await writeNumbered(second, p);
  // 시험용 영상(시간은 파일 이름에서 읽는다). 체크무늬 위에서 흰 상자가 휘두르듯 지나간다.
  // 세로 영상: 960×540으로 저장하고 회전 정보(시계 방향 90도)를 붙인다 → 540×960으로 보인다. 6초, 70~100프레임에 한 번.
  const sweep = (i: number, at: number, len: number, w: number) => Math.min(Math.max(i - at, 0), len) * ((w - 160) / len);
  await makeVideo(first, {
    name: 'VID_20260524_084500.mp4', width: 960, height: 540, frames: 180, rotate: 90,
    draw: (i) => ({ box: { x: 40 + sweep(i, 70, 30, 960), y: 200, w: 120, h: 140 } }),
  });
  // 가로 영상: 960×540, 8초, 50~75프레임과 150~175프레임에 두 번.
  await makeVideo(first, {
    name: 'VID_20260524_084800.mp4', width: 960, height: 540, frames: 240,
    draw: (i) => ({ box: { x: 40 + (i < 120 ? sweep(i, 50, 25, 960) : 800 - sweep(i, 150, 25, 960)), y: 190, w: 120, h: 160 } }),
  });
  console.log(first);
  console.log(second);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
