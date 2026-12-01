import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createService } from '../lib/service.mjs';
import { createSession } from '../scripts/mcp-server.mjs';

const start = new Date('2026-11-09T09:00:00Z');

test('Calendar preparation through MCP creates an importable file with start alerts', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'vbaccounter-calendar-test-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const request = createSession(createService({ stateDir, now: () => start }));
  await request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
  const prepare = async reminders => (await request({
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'vb_prepare_calendar_reminders', arguments: { reminders } },
  })).result;

  const message = 'Сверить ИПН, взносы; проверить \\ документы\n' + 'Оплатить счёт. '.repeat(15);
  const first = { message: message.trim(), remindAt: '2026-11-25T10:00:00+03:00' };
  const second = { message: 'Закрыть зарплату', remindAt: '2026-12-09T10:00:00+03:00' };
  const { isError, structuredContent: plan } = await prepare([second, first, first]);
  assert.equal(isError, false);
  assert.equal(plan.status, 'ready-to-import');
  assert.equal(plan.reminderCount, 2);
  assert.deepEqual(plan.reminders, [
    { message: first.message, remindAt: '2026-11-25T07:00:00.000Z' },
    { message: second.message, remindAt: '2026-12-09T07:00:00.000Z' },
  ]);
  assert.equal(dirname(plan.path), join(stateDir, 'calendar'));
  const bytes = await readFile(plan.path);
  const unfolded = bytes.toString('utf8').replace(/\r\n[ \t]/g, '');
  assert.match(unfolded, /^BEGIN:VCALENDAR\r\n/);
  assert.match(unfolded, /DTSTART:20261125T070000Z\r\n/);
  assert.match(unfolded, /Сверить ИПН\\, взносы\\; проверить \\\\ документы\\nОплатить счёт/);
  assert.equal(unfolded.match(/^BEGIN:VEVENT\r$/gm)?.length, 2);
  assert.equal(unfolded.match(/^TRIGGER(?:;RELATED=START)?:PT0S\r$/gm)?.length, 2);
  assert.ok(bytes.toString('utf8').split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  if (process.platform !== 'win32') assert.equal((await stat(plan.path)).mode & 0o077, 0);
  assert.equal((await prepare([first, second])).structuredContent.path, plan.path);

  for (const remindAt of ['2026-11-25T10:00:00', '2026-11-31T10:00:00+03:00', '2026-11-08T10:00:00+03:00']) {
    assert.equal((await prepare([{ ...first, remindAt }])).isError, true);
  }
});
