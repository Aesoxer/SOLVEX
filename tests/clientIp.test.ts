import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { proxyHops } from '../src/server/config.ts';
import { clientIp } from '../src/server/http.ts';

const req = (xff: string | string[] | undefined, remote = '10.0.0.7'): IncomingMessage =>
  ({ headers: xff === undefined ? {} : { 'x-forwarded-for': xff }, socket: { remoteAddress: remote } }) as unknown as IncomingMessage;

test('clientIp: without a trusted proxy the header is ignored, so nobody can choose their own address', () => {
  assert.equal(clientIp(req('203.0.113.9'), 0), '10.0.0.7');
  assert.equal(clientIp(req(undefined), 0), '10.0.0.7');
});

test('clientIp: behind one proxy the client is the LAST address, a forged value on the left changes nothing', () => {
  assert.equal(clientIp(req('198.51.100.20'), 1), '198.51.100.20');
  assert.equal(clientIp(req('1.2.3.4, 198.51.100.20'), 1), '198.51.100.20'); // the client wrote "1.2.3.4", the proxy appended the truth
  assert.equal(clientIp(req('1.2.3.4, 5.6.7.8, 198.51.100.20'), 1), '198.51.100.20');
});

test('clientIp: behind two proxies the client is the second address from the right', () => {
  assert.equal(clientIp(req('9.9.9.9, 198.51.100.20, 172.16.0.3'), 2), '198.51.100.20'); // 9.9.9.9 was written by the client
  assert.equal(clientIp(req('198.51.100.20, 172.16.0.3'), 2), '198.51.100.20');
});

test('clientIp: IPv6, repeated header lines, junk and a too-short header fall back safely', () => {
  assert.equal(clientIp(req('2001:db8::1'), 1), '2001:db8::1');
  assert.equal(clientIp(req(['1.2.3.4', '198.51.100.20']), 1), '198.51.100.20');
  assert.equal(clientIp(req('<script>alert(1)</script>'), 1), '10.0.0.7');
  assert.equal(clientIp(req('198.51.100.20'), 2), '10.0.0.7'); // two proxies promised, only one address present: do not guess
  assert.equal(clientIp(req(''), 1), '10.0.0.7');
});

test('proxyHops: false by default, true means one proxy, numbers are capped, nonsense fails closed', () => {
  for (const v of [undefined, '', ' ', '0', 'false', 'no', 'off', 'FALSE']) assert.equal(proxyHops(v), 0, String(v));
  for (const v of ['true', 'TRUE', 'yes', 'on', '1']) assert.equal(proxyHops(v), 1, v);
  assert.equal(proxyHops('2'), 2);
  assert.equal(proxyHops('5'), 5);
  for (const v of ['6', '-1', '1.5', 'maybe', '99']) assert.equal(proxyHops(v), 0, v);
});
