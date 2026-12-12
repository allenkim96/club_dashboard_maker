import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

/**
 * 이 테스트 프로세스가 띄운 ffmpeg(직접 자식) 가운데 명령줄에 marker가 든 것. 아무것도 건드리지 않고 보기만 한다.
 * 부모로 거른다: 같은 PC에서 다른 작업 폴더의 테스트가 같은 이름의 영상으로 돌리는 ffmpeg은 이 테스트의 것이 아니다.
 * (runFfmpeg과 makeVideo는 셸 없이 띄우므로 ffmpeg의 부모는 이 프로세스다.)
 */
export async function ffmpegProcessesUsing(marker: string): Promise<string[]> {
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe' AND ParentProcessId=${process.pid}" | ForEach-Object { $_.CommandLine }`], { encoding: 'utf8' });
  return stdout.split(/\r?\n/).filter((l) => l.includes(marker));
}
