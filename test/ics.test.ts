// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseIcs } from '../main/features/ics.ts'

const cal = (...events: string[]) =>
  ['BEGIN:VCALENDAR', ...events.map((e) => `BEGIN:VEVENT\r\n${e}\r\nEND:VEVENT`), 'END:VCALENDAR'].join('\r\n')

const day = (iso: string) => Date.parse(iso)
const window = (fromIso: string, toIso: string) => [day(fromIso), day(toIso)] as const

test('a single event in the window is kept, one outside is not', () => {
  const text = cal('UID:a\r\nSUMMARY:Dentist\r\nDTSTART:20261216T090000Z\r\nDTEND:20261216T100000Z', 'UID:b\r\nSUMMARY:Old\r\nDTSTART:20200101T090000Z')
  const events = parseIcs(text, ...window('2026-12-15T00:00:00Z', '2026-12-18T00:00:00Z'))
  assert.deepEqual(
    events.map((e) => e.title),
    ['Dentist'],
  )
})

test('a weekly meeting started years ago shows on its day this week, at the same wall-clock time across DST', () => {
  // Every Monday and Wednesday at 9:00 New York time, since 2024.
  const text = cal('UID:w\r\nSUMMARY:Standup\r\nDTSTART;TZID=America/New_York:20240101T090000\r\nDTEND;TZID=America/New_York:20240101T091500\r\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE')
  const events = parseIcs(text, ...window('2026-12-14T00:00:00Z', '2026-12-18T00:00:00Z'))
  // December: New York is UTC-5.
  assert.deepEqual(
    events.map((e) => new Date(e.start).toISOString()),
    ['2026-12-14T14:00:00.000Z', '2026-12-16T14:00:00.000Z'],
  )
  assert.equal(events[0].end! - events[0].start, 15 * 60_000)
  // July: UTC-4, still 9:00 there.
  const summer = parseIcs(text, ...window('2026-07-06T00:00:00Z', '2026-07-07T00:00:00Z'))
  assert.equal(new Date(summer[0].start).toISOString(), '2026-07-06T13:00:00.000Z')
})

test('Outlook time zone names are understood', () => {
  const text = cal('UID:o\r\nSUMMARY:Review\r\nDTSTART;TZID=Egypt Standard Time:20261216T120000')
  const [event] = parseIcs(text, ...window('2026-12-16T00:00:00Z', '2026-12-17T00:00:00Z'))
  // Cairo is UTC+2 in December.
  assert.equal(new Date(event.start).toISOString(), '2026-12-16T10:00:00.000Z')
})

test('EXDATE, UNTIL and COUNT end or skip occurrences', () => {
  const text = cal(
    'UID:x\r\nSUMMARY:Skipped\r\nDTSTART:20261201T080000Z\r\nRRULE:FREQ=DAILY\r\nEXDATE:20261216T080000Z',
    'UID:u\r\nSUMMARY:Ended\r\nDTSTART:20261201T080000Z\r\nRRULE:FREQ=DAILY;UNTIL=20261210T000000Z',
    'UID:c\r\nSUMMARY:Counted\r\nDTSTART:20261214T080000Z\r\nRRULE:FREQ=DAILY;COUNT=2',
  )
  const events = parseIcs(text, ...window('2026-12-14T00:00:00Z', '2026-12-17T00:00:00Z'))
  assert.deepEqual(
    events.map((e) => `${e.title} ${new Date(e.start).toISOString().slice(0, 10)}`),
    ['Skipped 2026-12-14', 'Counted 2026-12-14', 'Skipped 2026-12-15', 'Counted 2026-12-15'],
  )
})

test('a moved occurrence replaces the one its series would make', () => {
  const text = cal(
    'UID:m\r\nSUMMARY:Sync\r\nDTSTART:20261201T100000Z\r\nRRULE:FREQ=WEEKLY',
    'UID:m\r\nSUMMARY:Sync (moved)\r\nRECURRENCE-ID:20261215T100000Z\r\nDTSTART:20261215T150000Z',
  )
  const events = parseIcs(text, ...window('2026-12-15T00:00:00Z', '2026-12-16T00:00:00Z'))
  assert.deepEqual(
    events.map((e) => e.title),
    ['Sync (moved)'],
  )
})

test('monthly on the last Friday', () => {
  const text = cal('UID:f\r\nSUMMARY:Payday\r\nDTSTART:20260130T120000Z\r\nRRULE:FREQ=MONTHLY;BYDAY=-1FR')
  const events = parseIcs(text, ...window('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'))
  assert.deepEqual(
    events.map((e) => new Date(e.start).toISOString().slice(0, 10)),
    ['2026-12-25'],
  )
})

test('a cancelled event is left out', () => {
  const text = cal('UID:z\r\nSUMMARY:Off\r\nSTATUS:CANCELLED\r\nDTSTART:20261216T090000Z')
  assert.equal(parseIcs(text, ...window('2026-12-15T00:00:00Z', '2026-12-18T00:00:00Z')).length, 0)
})
