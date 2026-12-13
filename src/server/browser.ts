import { spawn } from 'node:child_process';

/** 기본 브라우저로 주소를 연다. 열지 못해도 조용히 넘어간다. */
export function openBrowser(url: string): void {
  const [cmd, args]: [string, string[]] = process.platform === 'win32'
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  child.unref();
}
