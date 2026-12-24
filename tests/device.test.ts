import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deviceName } from '../src/shared/device.ts';

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${WEBKIT}`;
const BLINK = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0';

describe('device names', () => {
  it('names common phones and computers with their browser', () => {
    const cases: Array<[string, string, boolean]> = [
      [`${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`, 'iPhone · Safari', true],
      [`${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 'iPhone · Chrome', true],
      [`${IPHONE} EdgiOS/140.0 Mobile/15E148 Safari/604.1`, 'iPhone · Edge', true],
      [`${IPHONE} Mobile/15E148`, 'iPhone · приложение', true],
      [`Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) ${WEBKIT} Version/18.5 Mobile/15E148 Safari/604.1`, 'iPad · Safari', true],
      [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${WEBKIT} Version/18.5 Safari/605.1.15`, 'Mac · Safari', false],
      [`Mozilla/5.0 (Linux; Android 10; K) ${BLINK} Mobile Safari/537.36`, 'Android · Chrome', true],
      [`Mozilla/5.0 (Linux; Android 10; K) ${BLINK} Mobile Safari/537.36 YaBrowser/25.1`, 'Android · Яндекс Браузер', true],
      [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${BLINK} Safari/537.36 Edg/140.0.0.0`, 'Windows · Edge', false],
      [`Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:142.0) Gecko/20100101 Firefox/142.0`, 'Windows · Firefox', false],
      [`Mozilla/5.0 (X11; Linux x86_64) ${BLINK} Safari/537.36 OPR/122.0.0.0`, 'Linux · Opera', false],
    ];
    for (const [ua, name, mobile] of cases) assert.deepEqual(deviceName(ua), { name, mobile }, ua);
  });

  it('does not invent a device for a line it does not know', () => {
    assert.deepEqual(deviceName(''), { name: 'Неизвестное устройство', mobile: false });
    assert.deepEqual(deviceName('curl/8.5.0'), { name: 'Неизвестное устройство', mobile: false });
  });
});
