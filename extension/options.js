// 확장 설정: "도구 주소" 한 칸. 비우면 자동으로 찾고, 적으면 그 주소에만 보낸다(chrome.storage.local의 toolAddress).
import { parseToolAddress } from './lib/tool.js';

const INVALID = 'http://127.0.0.1:포트 또는 http://localhost:포트 모양으로 적어 주세요. 예: http://127.0.0.1:4300';

const form = document.getElementById('form');
const input = document.getElementById('address');
const status = document.getElementById('status');

const say = (text, tone) => {
  status.textContent = text;
  status.className = `status${tone ? ` ${tone}` : ''}`;
};

const { toolAddress = '' } = await chrome.storage.local.get('toolAddress');
input.value = toolAddress;

input.addEventListener('input', () => {
  input.removeAttribute('aria-invalid');
  say('', '');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = parseToolAddress(input.value);
  if (value === null) {
    input.setAttribute('aria-invalid', 'true');
    say(INVALID, 'error');
    input.focus();
    return;
  }
  if (value === '') await chrome.storage.local.remove('toolAddress');
  else await chrome.storage.local.set({ toolAddress: value });
  // 주소를 바꾸면 지난번에 찾은 주소는 잊고 다음 보내기에서 다시 찾는다.
  await chrome.storage.local.remove('lastTool');
  input.value = value;
  say(value === '' ? '저장했습니다. 이 PC에서 켜진 도구를 저절로 찾습니다.' : `저장했습니다. 이제 ${value}에만 보냅니다.`, 'saved');
});
