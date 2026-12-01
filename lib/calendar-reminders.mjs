import { join } from 'node:path';
import { ensurePrivateDirectory, sha256, writeAtomic } from './storage.mjs';

function compareText(left, right) {
  return left < right ? -1 : Number(left > right);
}

function canonicalReminders(reminders) {
  const unique = new Map();
  for (const { message, remindAt } of reminders) {
    if (!Number.isSafeInteger(remindAt) || remindAt % 1000 !== 0) {
      throw new Error('Время события календаря должно быть указано с точностью до секунды.');
    }
    if (!message.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(message)) {
      throw new Error('Текст напоминания содержит символы, которые нельзя записать в календарь.');
    }
    const time = new Date(remindAt).toISOString();
    unique.set(JSON.stringify([time, message]), { message, remindAt: time });
  }
  return [...unique.values()].sort((left, right) =>
    compareText(left.remindAt, right.remindAt) || compareText(left.message, right.message));
}

function calendarTime(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function calendarText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

function fold(line) {
  const segments = [];
  let segment = '';
  let size = 0;
  for (const character of line) {
    const width = Buffer.byteLength(character);
    if (size + width > 75) {
      segments.push(segment);
      segment = ' ';
      size = 1;
    }
    segment += character;
    size += width;
  }
  segments.push(segment);
  return segments.join('\r\n');
}

function eventLines(stateDir, reminder, stamp) {
  const uid = sha256(JSON.stringify([stateDir, reminder.remindAt, reminder.message]));
  const start = new Date(reminder.remindAt);
  const end = new Date(start.getTime() + 5 * 60_000);
  const summary = calendarText(reminder.message);
  return [
    'BEGIN:VEVENT',
    `UID:${uid}@vbaccounter.local`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${calendarTime(start)}`,
    `DTEND:${calendarTime(end)}`,
    `SUMMARY:${summary}`,
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER;RELATED=START:PT0S',
    `DESCRIPTION:${summary}`,
    'END:VALARM',
    'END:VEVENT',
  ];
}

export async function prepareCalendarReminders({ stateDir, reminders, now }) {
  const events = canonicalReminders(reminders);
  const stamp = calendarTime(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//VB Accounter//Calendar Reminders//EN',
    'CALSCALE:GREGORIAN',
    ...events.flatMap(reminder => eventLines(stateDir, reminder, stamp)),
    'END:VCALENDAR',
  ];

  const directory = join(stateDir, 'calendar');
  const path = join(directory, `vb-reminders-${sha256(JSON.stringify(events))}.ics`);
  await ensurePrivateDirectory(stateDir, 'Каталог состояния не должен быть символической ссылкой.');
  await ensurePrivateDirectory(directory, 'Каталог файлов календаря не должен быть символической ссылкой.');
  await writeAtomic(path, `${lines.map(fold).join('\r\n')}\r\n`);
  return { path, reminders: events, reminderCount: events.length, status: 'ready-to-import' };
}
