import { expect, onTestFinished, test, vi } from 'vitest';
import { pressRequestKey, requestKeyProps, type RequestKey } from './request-keys.ts';

function requestWith(keys: readonly RequestKey[], onPress: (key: RequestKey) => void): HTMLElement {
  const request = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => request.remove());
  for (const key of keys) {
    const button = request.appendChild(document.createElement('button'));
    Object.entries(requestKeyProps(key)).forEach(([name, value]) =>
      button.setAttribute(name, value),
    );
    button.addEventListener('click', () => onPress(key));
  }
  return request;
}

test('按键交给标了它的按钮；没标的、现在不能按的都不算', () => {
  const onPress = vi.fn<(key: RequestKey) => void>();
  const request = requestWith(['Enter', '2'], onPress);
  expect(pressRequestKey(request, 'Enter')).toBe(true);
  expect(pressRequestKey(request, '2')).toBe(true);
  expect(pressRequestKey(request, 'Escape')).toBe(false);
  expect(pressRequestKey(request, '"]')).toBe(false);
  request.querySelector('button')?.setAttribute('disabled', '');
  expect(pressRequestKey(request, 'Enter')).toBe(false);
  expect(onPress.mock.calls).toEqual([['Enter'], ['2']]);
});
