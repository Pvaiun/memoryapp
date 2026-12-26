import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeDueAlerts } from './push';
import { dateSpecial, dateTitle, FINALE, INDEX_SPECIALS, PLAIN_BODY, poolLinesUsed, QUIPS, quipFor, RUN_LENGTH } from './quips';
import {
  aliasItems,
  brainItemLine,
  briefBrainError,
  compactEventLines,
  isTodayRelevant,
  PROFILE_EVENT_TYPES,
  selectBrainSystem,
  shouldMorningRebuild,
  tierProminences,
} from './brain';
import type { Cadence, ItemView } from '../shared/types';
import { anthropicText, extractJson, ModelDeclinedError } from './ai';
import { trigramEmbed } from './embeddings';
import { semanticCut } from './items';
import { cosine } from './db';

const baseItem = {
  id: 'i1',
  type: 'DO',
  status: 'active',
  title: 'Do taxes',
  eventAt: null as string | null,
  deadline: null as string | null,
  deadlineHardness: null as string | null,
  effort: 'medium' as const,
  alertLeadMinutes: null as number | null,
  cadence: null,
  createdAt: '2026-07-01T00:00:00Z',
};

describe('Layer-1 punctual push (§11.4)', () => {
  it('HAPPEN pushes just-before with the default 45min lead', () => {
    const items = [{ ...baseItem, type: 'HAPPEN', eventAt: '2026-07-20T15:00:00Z' }];
    expect(computeDueAlerts(items, new Date('2026-07-20T14:20:00Z'))).toHaveLength(1);
    expect(computeDueAlerts(items, new Date('2026-07-20T13:00:00Z'))).toHaveLength(0);
    expect(computeDueAlerts(items, new Date('2026-07-20T15:01:00Z'))).toHaveLength(0);
  });

  it('a morning nudge to check the app fires once at 8am local, every day', () => {
    // Even with nothing on the map — the nudge is about opening the app.
    const nudge = computeDueAlerts([], new Date('2026-07-14T08:02:00Z'));
    expect(nudge).toHaveLength(1);
    expect(nudge[0].title).toBe('July 14');
    expect(nudge[0].body).toBe(INDEX_SPECIALS[0]);
    expect(nudge[0].occurrenceKey).toMatch(/^morning-quip:\d+$/);
    // Once the run has started, only the 8:00–8:10 window sends.
    const started = Math.floor(Date.parse('2026-07-01T00:00:00Z') / 86_400_000);
    expect(computeDueAlerts([], new Date('2026-07-20T07:58:00Z'), 0, started)).toHaveLength(0);
    expect(computeDueAlerts([], new Date('2026-07-20T08:11:00Z'), 0, started)).toHaveLength(0);
    // Follows the user's timezone: 8am at UTC-5 is 13:00Z.
    expect(computeDueAlerts([], new Date('2026-07-20T13:03:00Z'), -300, started)).toHaveLength(1);
    expect(computeDueAlerts([], new Date('2026-07-20T08:03:00Z'), -300, started)).toHaveLength(0);
  });

  it('the very first nudge goes out right away if 8am has already passed', () => {
    expect(computeDueAlerts([], new Date('2026-07-20T11:30:00Z'), 0, null)).toHaveLength(1);
    expect(computeDueAlerts([], new Date('2026-07-20T07:30:00Z'), 0, null)).toHaveLength(0); // before 8: wait
    expect(computeDueAlerts([], new Date('2026-07-20T23:00:00Z'), 0, null)).toHaveLength(0); // too late at night
  });

  it('the nudge counts days from the first send', () => {
    const day = (iso: string) => Math.floor(Date.parse(iso) / 86_400_000);
    const start = day('2026-12-17T00:00:00Z');
    const nudge = computeDueAlerts([], new Date('2026-12-23T08:02:00Z'), 0, start);
    expect(nudge[0].body).toBe(INDEX_SPECIALS[6]); // day 7: the one-week streak
  });

  it('an all-day deadline never takes the punctual path', () => {
    // The regression: a quick date-only task ran its 2h runway back from the
    // noon ANCHOR and pushed "Due soon — 12:00pm" at 10am, naming a time the
    // user never gave — then went silent for the rest of the day.
    const allDay = [
      {
        ...baseItem,
        deadline: '2026-07-20T12:00:00.000Z',
        deadlineHardness: 'hard',
        effort: 'quick' as const,
        datePrecision: 'day' as const,
      },
    ];
    expect(computeDueAlerts(allDay, new Date('2026-07-20T10:00:00Z'))).toHaveLength(0);
    expect(computeDueAlerts(allDay, new Date('2026-07-20T11:30:00Z'))).toHaveLength(0);
  });

  it('all-day items get one evening sweep instead, at a waking hour', () => {
    const allDay = [
      { ...baseItem, deadline: '2026-07-20T12:00:00.000Z', deadlineHardness: 'hard', datePrecision: 'day' as const },
    ];
    // Nothing through the day…
    expect(computeDueAlerts(allDay, new Date('2026-07-20T14:00:00Z'))).toHaveLength(0);
    // …one push at 9pm local…
    const sweep = computeDueAlerts(allDay, new Date('2026-07-20T21:02:00Z'));
    expect(sweep).toHaveLength(1);
    expect(sweep[0].body).toBe('Still open today');
    // …and nothing in the small hours before the 5am boundary it goes late at.
    expect(computeDueAlerts(allDay, new Date('2026-07-21T04:00:00Z'))).toHaveLength(0);
  });

  it('the sweep is one push for the day, not one per item', () => {
    const items = [
      { ...baseItem, id: 'a', title: 'Cat litters', deadline: '2026-07-20T12:00:00.000Z', deadlineHardness: 'hard', datePrecision: 'day' as const },
      { ...baseItem, id: 'b', title: 'Declog the sink', deadline: '2026-07-20T12:00:00.000Z', deadlineHardness: 'hard', datePrecision: 'day' as const },
    ];
    const sweep = computeDueAlerts(items, new Date('2026-07-20T21:02:00Z'));
    expect(sweep).toHaveLength(1);
    expect(sweep[0].title).toBe('2 still open today');
  });

  it('an item already done today is not swept', () => {
    const done = [
      {
        ...baseItem,
        deadline: '2026-07-20T12:00:00.000Z',
        deadlineHardness: 'hard',
        datePrecision: 'day' as const,
        lastCompletedAt: '2026-07-20T15:00:00.000Z',
      },
    ];
    expect(computeDueAlerts(done, new Date('2026-07-20T21:02:00Z'))).toHaveLength(0);
  });

  it('the sweep speaks about today only — older misses belong to the map', () => {
    const stale = [
      { ...baseItem, deadline: '2026-07-17T12:00:00.000Z', deadlineHardness: 'hard', datePrecision: 'day' as const },
    ];
    expect(computeDueAlerts(stale, new Date('2026-07-20T21:02:00Z'))).toHaveLength(0);
  });

  it('respects a per-event lead override ("remind me the night before")', () => {
    const items = [{ ...baseItem, type: 'HAPPEN', eventAt: '2026-07-20T15:00:00Z', alertLeadMinutes: 720 }];
    expect(computeDueAlerts(items, new Date('2026-07-20T04:00:00Z'))).toHaveLength(1);
  });

  it('hard-deadline DO uses effort-scaled runway', () => {
    const quick = [{ ...baseItem, deadline: '2026-07-20T18:00:00Z', deadlineHardness: 'hard', effort: 'quick' as const }];
    const large = [{ ...baseItem, deadline: '2026-07-25T18:00:00Z', deadlineHardness: 'hard', effort: 'large' as const }];
    // quick: 2h runway
    expect(computeDueAlerts(quick, new Date('2026-07-20T16:30:00Z'))).toHaveLength(1);
    expect(computeDueAlerts(quick, new Date('2026-07-20T15:00:00Z'))).toHaveLength(0);
    // large: 5-day runway — pings well ahead
    expect(computeDueAlerts(large, new Date('2026-07-21T18:00:00Z'))).toHaveLength(1);
  });

  it('soft deadlines never push', () => {
    const items = [{ ...baseItem, deadline: '2026-07-20T18:00:00Z', deadlineHardness: 'soft' }];
    expect(computeDueAlerts(items, new Date('2026-07-20T17:00:00Z'))).toHaveLength(0);
  });

  it('recurring HAPPEN pushes per occurrence with occurrence-scoped keys', () => {
    const items = [
      {
        ...baseItem,
        type: 'HAPPEN',
        eventAt: '2026-07-06T15:00:00Z',
        cadence: { freq: 'weekly' as const, interval: 1, byWeekday: [1] },
      },
    ];
    const a = computeDueAlerts(items, new Date('2026-07-20T14:30:00Z'));
    expect(a).toHaveLength(1);
    expect(a[0].occurrenceKey).toBe('2026-07-20T15:00:00.000Z');
    const b = computeDueAlerts(items, new Date('2026-07-27T14:30:00Z'));
    expect(b[0].occurrenceKey).toBe('2026-07-27T15:00:00.000Z');
  });

  it('completed/deleted items never push', () => {
    const items = [{ ...baseItem, status: 'completed', deadline: '2026-07-20T18:00:00Z', deadlineHardness: 'hard' }];
    expect(computeDueAlerts(items, new Date('2026-07-20T17:00:00Z'))).toHaveLength(0);
  });

  it('a snoozed item is silent everywhere — punctual, runway, and the evening sweep', () => {
    // A snooze that hides an item from the map but lets it keep pinging
    // wouldn't be a pause at all.
    const snoozed = { ...baseItem, deadline: '2026-07-20T18:00:00Z', deadlineHardness: 'hard', snoozedUntil: '2026-08-19T12:00:00Z' };
    expect(computeDueAlerts([snoozed], new Date('2026-07-20T17:00:00Z'))).toHaveLength(0);
    const allDay = { ...snoozed, deadline: '2026-07-20T12:00:00.000Z', datePrecision: 'day' as const };
    expect(computeDueAlerts([allDay], new Date('2026-07-20T21:02:00Z'))).toHaveLength(0);
    const event = { ...baseItem, type: 'HAPPEN', eventAt: '2026-07-20T15:00:00Z', snoozedUntil: '2026-08-19T12:00:00Z' };
    expect(computeDueAlerts([event], new Date('2026-07-20T14:20:00Z'))).toHaveLength(0);
  });

  it('…and speaks again once the wake day arrives, even before the sweep clears the field', () => {
    const woken = { ...baseItem, deadline: '2026-07-20T18:00:00Z', deadlineHardness: 'hard', snoozedUntil: '2026-07-20T10:00:00Z' };
    expect(computeDueAlerts([woken], new Date('2026-07-20T17:00:00Z'))).toHaveLength(1);
  });

  it('recurring DO pings at its atTime in the USER timezone, not UTC', () => {
    // "every Thursday at 8pm" at UTC-4 → occurrences at Fridays 00:00 UTC.
    const items = [
      {
        ...baseItem,
        cadence: { freq: 'weekly' as const, interval: 1, byWeekday: [4], atTime: '20:00' },
      },
    ];
    // Thu Jul 23 2026 20:02 local = Fri Jul 24 00:02 UTC — inside the 10min window.
    const a = computeDueAlerts(items, new Date('2026-07-24T00:02:00Z'), -240);
    expect(a).toHaveLength(1);
    expect(a[0].occurrenceKey).toBe('2026-07-24T00:00:00.000Z');
    // 20:02 UTC the same Thursday is only 16:02 local — nothing due yet.
    expect(computeDueAlerts(items, new Date('2026-07-23T20:02:00Z'), -240)).toHaveLength(0);
  });

  it('a recurring DO ticked off earlier today does not ping at its turn', () => {
    // The regression: a recurring DO never reaches status='completed', so the
    // status filter above let "take the meds, daily at 8pm" ping at 8pm even
    // though it was ticked at 6pm — the app nagging about a done thing.
    const daily = { ...baseItem, cadence: { freq: 'daily' as const, interval: 1, atTime: '20:00' } };
    // Thu 20:02 local (UTC-4) — the turn.
    const now = new Date('2026-07-24T00:02:00Z');
    expect(computeDueAlerts([daily], now, -240)).toHaveLength(1);
    // Ticked at 6pm local the same day.
    expect(computeDueAlerts([{ ...daily, lastCompletedAt: '2026-07-23T22:00:00Z' }], now, -240)).toHaveLength(0);
    // Ticked after the turn, inside the 10min window — still nothing more to say.
    expect(computeDueAlerts([{ ...daily, lastCompletedAt: '2026-07-24T00:01:00Z' }], now, -240)).toHaveLength(0);
  });

  it('…and re-arms for the next occurrence — the rhythm is not retired', () => {
    const daily = {
      ...baseItem,
      cadence: { freq: 'daily' as const, interval: 1, atTime: '20:00' },
      lastCompletedAt: '2026-07-23T22:00:00Z', // Thu 6pm local
    };
    // Friday's turn pings normally: yesterday's tick settles yesterday only.
    expect(computeDueAlerts([daily], new Date('2026-07-25T00:02:00Z'), -240)).toHaveLength(1);
  });

  it('a completion in the small hours settles the turn it belongs to, not the next one', () => {
    // Sleep-cycle day (5am boundary): ticking a 9:30pm chore at 12:30am is
    // still THAT day's tick, and must not silence the following evening.
    const daily = { ...baseItem, cadence: { freq: 'daily' as const, interval: 1, atTime: '21:30' } };
    const ticked = { ...daily, lastCompletedAt: '2026-07-24T04:30:00Z' }; // Fri 12:30am local = Thu's sleep day
    // Thursday's 9:30pm turn is settled by it (a tap after its occurrence).
    expect(computeDueAlerts([ticked], new Date('2026-07-24T01:32:00Z'), -240)).toHaveLength(0);
    // Friday's 9:30pm turn is a fresh one.
    expect(computeDueAlerts([ticked], new Date('2026-07-25T01:32:00Z'), -240)).toHaveLength(1);
  });

  it('a recurring runway does not ping about tomorrow the moment today is ticked', () => {
    // Completing a recurring DO rolls its deadline to the next slot, and a
    // 'large' runway reaches 5 days back — so without the release the tick
    // itself produced "Due in 1 days — needs runway".
    const rolled = {
      ...baseItem,
      cadence: { freq: 'daily' as const, interval: 1 },
      deadline: '2026-07-25T18:00:00Z', // rolled forward to tomorrow
      deadlineHardness: 'hard',
      effort: 'large' as const,
      lastCompletedAt: '2026-07-24T17:00:00Z', // today's tick
    };
    expect(computeDueAlerts([rolled], new Date('2026-07-24T17:05:00Z'))).toHaveLength(0);
    // Tomorrow, with today's occurrence live again, it speaks.
    expect(computeDueAlerts([rolled], new Date('2026-07-25T12:00:00Z'))).toHaveLength(1);
  });
});

describe('isTodayRelevant — the same-day safety net (§9.2 floor)', () => {
  // now = July 20 08:49 local (UTC-4 → 12:49Z)
  const now = new Date('2026-07-20T12:49:00Z');
  const tz = -240;
  const base = { status: 'active', deadline: null as string | null, eventAt: null as string | null, eventEnd: null as string | null };

  it('soft, optional, low-priority deadline later today still counts (the Pragmata case)', () => {
    expect(isTodayRelevant({ ...base, deadline: '2026-07-20T13:00:00.000Z' }, now, tz)).toBe(true);
  });
  it('overdue deadlines count; tomorrow does not', () => {
    expect(isTodayRelevant({ ...base, deadline: '2026-07-18T12:00:00Z' }, now, tz)).toBe(true);
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T12:00:00Z' }, now, tz)).toBe(false);
  });
  it('events happening today count, including multi-day spans crossing today', () => {
    expect(isTodayRelevant({ ...base, eventAt: '2026-07-20T16:00:00Z' }, now, tz)).toBe(true);
    expect(isTodayRelevant({ ...base, eventAt: '2026-07-18T12:00:00Z', eventEnd: '2026-07-25T12:00:00Z' }, now, tz)).toBe(true);
    expect(isTodayRelevant({ ...base, eventAt: '2026-07-18T12:00:00Z', eventEnd: '2026-07-19T12:00:00Z' }, now, tz)).toBe(false);
  });
  it('an all-day deadline anchored at the sleep-day edge still counts', () => {
    // The floor compares sleep DAYS, not instants. A day-precision deadline
    // is anchored at local noon, but nothing here may depend on where in the
    // day the anchor sits: an instant comparison against the day's end drops
    // anything landing on the boundary itself, and dropping a same-day item
    // is this app's cardinal failure.
    expect(isTodayRelevant({ ...base, deadline: '2026-07-20T16:00:00.000Z' }, now, tz)).toBe(true); // noon local
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T08:59:00.000Z' }, now, tz)).toBe(true); // 4:59am, same sleep day
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T09:00:00.000Z' }, now, tz)).toBe(false); // 5am, next
  });

  it('completed and undated items never count', () => {
    expect(isTodayRelevant({ ...base, status: 'completed', deadline: '2026-07-20T13:00:00Z' }, now, tz)).toBe(false);
    expect(isTodayRelevant(base, now, tz)).toBe(false);
  });
  it('respects the timezone: 23:30 local today vs already-tomorrow UTC', () => {
    // 03:30Z July 21 is 23:30 July 20 at UTC-4 — still today locally.
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T03:30:00Z' }, now, tz)).toBe(true);
  });
  it('the dishes-at-1am case: at 10pm, a 1am deadline is still today (sleep-cycle day)', () => {
    // Monday July 20 10pm local (Tue 02:00Z); "do the dishes at 1am" resolves
    // to Tuesday 01:00 local — before the 5am rollover, so today's floor.
    const eveningNow = new Date('2026-07-21T02:00:00Z');
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T05:00:00Z' }, eveningNow, tz)).toBe(true);
    // 6am local is past the rollover — tomorrow's business.
    expect(isTodayRelevant({ ...base, deadline: '2026-07-21T10:00:00Z' }, eveningNow, tz)).toBe(false);
  });

  // The cadence hole: recurring items have neither deadline nor eventAt, so
  // the floor must reach them through occurrence math (now = Monday Jul 20).
  const daily7pm: Cadence = { freq: 'daily', interval: 1, atTime: '19:00' };
  const weeklyMon: Cadence = { freq: 'weekly', interval: 1, byWeekday: [1], atTime: '21:30' };
  const weeklyTue: Cadence = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' };
  const created = '2026-07-06T15:00:00Z';

  it('a daily rhythm with a time occurs today — even before its time', () => {
    expect(isTodayRelevant({ ...base, cadence: daily7pm, createdAt: created }, now, tz)).toBe(true);
  });
  it('completed within the local today releases the floor; yesterday does not', () => {
    expect(
      isTodayRelevant({ ...base, cadence: daily7pm, createdAt: created, lastCompletedAt: '2026-07-20T11:00:00Z' }, now, tz),
    ).toBe(false);
    expect(
      isTodayRelevant({ ...base, cadence: daily7pm, createdAt: created, lastCompletedAt: '2026-07-19T23:00:00Z' }, now, tz),
    ).toBe(true);
  });
  it("weekly on today's weekday counts; another weekday does not", () => {
    expect(isTodayRelevant({ ...base, cadence: weeklyMon, createdAt: created }, now, tz)).toBe(true);
    expect(isTodayRelevant({ ...base, cadence: weeklyTue, createdAt: '2026-07-07T15:00:00Z' }, now, tz)).toBe(false);
  });
  it('a weekly rhythm captured TODAY does not count today off its weekday (the check-in bug)', () => {
    // "weekly on Sun at 11am" created this Monday: the anchor lands today but
    // today is not a Sunday — the floor must not invent an occurrence.
    const weeklySun: Cadence = { freq: 'weekly', interval: 1, byWeekday: [0], atTime: '11:00' };
    expect(isTodayRelevant({ ...base, cadence: weeklySun, createdAt: '2026-07-20T06:00:00Z' }, now, tz)).toBe(false);
  });
  it('the local day, not the UTC day, decides which occurrence is "today"', () => {
    // 03:30Z Tuesday is 23:30 Monday at UTC-4: a Monday 23:45 rhythm is still
    // ahead today; a Tuesday rhythm is still tomorrow.
    const lateNow = new Date('2026-07-21T03:30:00Z');
    const daily2345: Cadence = { freq: 'daily', interval: 1, atTime: '23:45' };
    expect(isTodayRelevant({ ...base, cadence: daily2345, createdAt: created }, lateNow, tz)).toBe(true);
    expect(isTodayRelevant({ ...base, cadence: weeklyTue, createdAt: '2026-07-07T15:00:00Z' }, lateNow, tz)).toBe(false);
  });
});

describe('tierProminences — tier judgment from the Brain, numbers from code', () => {
  it('lone members sit at their band top; peers spread evenly to the band bottom', () => {
    const ps = tierProminences(['loud', 'mid', 'mid', 'quiet', 'dot']);
    [0.95, 0.68, 0.5, 0.4, 0.18].forEach((want, i) => expect(ps[i]).toBeCloseTo(want));
  });
  it('a tier boundary is always a real cliff (≥0.1 in p), unlike the ladder it replaces', () => {
    const tiers = ['loud', 'loud', 'loud', 'mid', 'mid', 'quiet', 'quiet', 'dot'] as const;
    const ps = tierProminences([...tiers]);
    for (let i = 1; i < ps.length; i++) {
      expect(ps[i]).toBeLessThan(ps[i - 1]); // loudest-first order preserved
      if (tiers[i] !== tiers[i - 1]) expect(ps[i - 1] - ps[i]).toBeGreaterThanOrEqual(0.1 - 1e-9);
    }
  });
  it('handles interleaved output order per tier', () => {
    const ps = tierProminences(['mid', 'loud', 'mid']);
    [0.68, 0.95, 0.5].forEach((want, i) => expect(ps[i]).toBeCloseTo(want));
  });
});

describe('shouldMorningRebuild — the 5am cron gate (§9.1 precompute)', () => {
  const nowMs = Date.parse('2026-07-22T09:02:00Z'); // 5:02am local, UTC-4
  const base = { day: '2026-07-22', mapDay: '2026-07-21', lastSeenAt: '2026-07-21T22:00:00Z', startedAt: null, nowMs };

  it('builds on the first tick past the rollover', () => {
    expect(shouldMorningRebuild(base)).toBe(true);
  });

  it('no-ops once today’s map exists — the other 287 ticks', () => {
    expect(shouldMorningRebuild({ ...base, mapDay: '2026-07-22' })).toBe(false);
  });

  it('stands down after a long silence (no Brain calls for an unused app)', () => {
    expect(shouldMorningRebuild({ ...base, lastSeenAt: '2026-06-01T12:00:00Z' })).toBe(false);
    // …and picks straight back up once the app is opened again.
    expect(shouldMorningRebuild({ ...base, lastSeenAt: '2026-07-21T22:00:00Z' })).toBe(true);
  });

  it('never seen (fresh deploy) is not treated as idle', () => {
    expect(shouldMorningRebuild({ ...base, lastSeenAt: null })).toBe(true);
  });

  it('a slow rebuild in flight blocks the next tick, but not forever', () => {
    expect(shouldMorningRebuild({ ...base, startedAt: '2026-07-22T09:00:00Z' })).toBe(false); // 2 min ago
    expect(shouldMorningRebuild({ ...base, startedAt: '2026-07-22T08:50:00Z' })).toBe(true); // 12 min — retry
  });
});

describe('selectBrainSystem — the override gate', () => {
  it('unchecked: saved override text is completely inert', () => {
    const sel = selectBrainSystem('minimal', null, false, 'MY CUSTOM PROMPT');
    expect(sel.prompt).toBe('minimal');
    expect(sel.override).toBeNull();
    expect(sel.system).not.toContain('MY CUSTOM PROMPT');
  });
  it('checked but empty or whitespace text: normal flow, never a blank prompt', () => {
    for (const text of [null, '', '   \n  ']) {
      const sel = selectBrainSystem('full', 'extra line', true, text);
      expect(sel.prompt).toBe('full');
      expect(sel.override).toBeNull();
      expect(sel.system.endsWith('extra line')).toBe(true);
    }
  });
  it('checked with text: the override IS the whole prompt; variant and addendum ignored', () => {
    const sel = selectBrainSystem('minimal', 'addendum that must not appear', true, ' MY CUSTOM PROMPT ');
    expect(sel).toEqual({
      system: 'MY CUSTOM PROMPT',
      prompt: 'override',
      addendum: null,
      override: 'MY CUSTOM PROMPT',
    });
  });
  it('normal flow: addendum appends verbatim after a blank line; absent when empty', () => {
    const plain = selectBrainSystem('minimal', null, false, null);
    const withAdd = selectBrainSystem('minimal', 'Never comment on the user.', false, null);
    expect(withAdd.system).toBe(`${plain.system}\n\nNever comment on the user.`);
    expect(withAdd.addendum).toBe('Never comment on the user.');
    expect(selectBrainSystem('minimal', '   ', false, null).system).toBe(plain.system);
  });
  it('the two variants produce different prompts and label themselves truthfully', () => {
    const min = selectBrainSystem('minimal', null, false, null);
    const full = selectBrainSystem('full', null, false, null);
    expect(min.prompt).toBe('minimal');
    expect(full.prompt).toBe('full');
    expect(min.system).not.toBe(full.system);
    expect(full.system.length).toBeGreaterThan(min.system.length);
  });
});

describe('brainItemLine — compact Brain input (absence = default)', () => {
  const now = new Date('2026-07-20T12:00:00Z');
  const baseView = {
    id: 'x',
    type: 'DO',
    title: 'Call grandma',
    rawTexts: [{ ts: '', text: '' }],
    status: 'active',
    deadline: null,
    deadlineHardness: null,
    datePrecision: 'time',
    cadence: null,
    optionality: 'must',
    effort: 'medium',
    pingNatured: false,
    eventAt: null,
    eventEnd: null,
    alertLeadMinutes: null,
    priorityBase: 0.5,
    priorityBoost: 0,
    boostUpdatedAt: null,
    userPriority: null,
    flavourOverride: null,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '',
    lastTouchedAt: '',
    lastCompletedAt: null,
    completionCount: 0,
    streak: 0,
    lastSurfacedAt: null,
    surfacedCount: 0,
    parseConfidence: 1,
    themes: [],
    flavour: 'Task',
    effectivePriority: 0.5,
    neglected: false,
  } as unknown as ItemView;

  it('a bare item writes only type, title, age, prio, and new — no null boilerplate', () => {
    // Age counts sleep-cycle days: created Jul 1 00:00Z is before the 5am
    // cutoff, so it belongs to Jun 30 — 20 sleep days before Jul 20.
    const line = brainItemLine(baseView, now);
    expect(line).toBe('DO "Call grandma" age=20d prio=0.5 new');
  });

  it('items captured today omit age', () => {
    const line = brainItemLine({ ...baseView, createdAt: '2026-07-20T09:00:00Z' } as ItemView, now);
    expect(line).not.toContain('age=');
  });

  it('a recurring event with a rolled anchor reads forward, never overdue', () => {
    // happens= reads eventAt raw, so the daily anchor roll (rollRecurringEvents)
    // is what keeps a bi-weekly appointment from emitting "happens=Nd-overdue"
    // off its own spent first occurrence. With the anchor pointing at the next
    // slot, the token looks ahead.
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        title: 'Physio',
        eventAt: '2026-07-30T14:00:00.000Z',
        cadence: { freq: 'weekly', interval: 2, byWeekday: [4] },
        flavour: 'Event',
      } as ItemView,
      now,
    );
    expect(line).toContain('happens=+10d');
    expect(line).not.toContain('overdue');
  });

  it('a multi-day event spanning today reads as underway, never overdue', () => {
    // The cottage-trip case: eventAt two days back, eventEnd today. Rendered
    // through deadline vocabulary this was happens=2d-overdue..today, and the
    // Brain phrased an ongoing trip as a missed window ("now or it's gone").
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        title: 'Cottage trip',
        eventAt: '2026-07-18T14:00:00.000Z',
        eventEnd: '2026-07-20T20:00:00.000Z',
        flavour: 'Event',
      } as ItemView,
      now,
    );
    expect(line).toContain('happens=started-2d-ago..ends-today');
    expect(line).not.toContain('overdue');
  });

  it('an underway event ending later still counts remaining days forward', () => {
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        title: 'Conference',
        eventAt: '2026-07-19T14:00:00.000Z',
        eventEnd: '2026-07-22T20:00:00.000Z',
        flavour: 'Event',
      } as ItemView,
      now,
    );
    expect(line).toContain('happens=started-1d-ago..ends+2d');
  });

  it('a passed point event reads Nd-ago — it happened, it is not overdue', () => {
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        title: 'Dentist',
        eventAt: '2026-07-17T14:00:00.000Z',
        flavour: 'Event',
      } as ItemView,
      now,
    );
    expect(line).toContain('happens=3d-ago');
    expect(line).not.toContain('overdue');
  });

  it('a future range keeps the plain relative-day grammar', () => {
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        title: 'Kayla going to Pei',
        eventAt: '2026-07-31T12:00:00.000Z',
        eventEnd: '2026-08-03T12:00:00.000Z',
        datePrecision: 'day',
        flavour: 'Event',
      } as ItemView,
      now,
    );
    expect(line).toContain('happens=+11d..+14d');
  });

  it('the Pragmata case carries its deviations compactly', () => {
    const line = brainItemLine(
      {
        ...baseView,
        title: 'Wake up at 9:00 a.m. and play Pragmata',
        deadline: '2026-07-20T13:00:00.000Z',
        deadlineHardness: 'soft',
        optionality: 'nice',
        effort: 'quick',
        effectivePriority: 0.25,
        themes: [{ id: 't', name: 'Gaming' }],
      } as unknown as ItemView,
      now,
    );
    expect(line).toContain('due=today(1pm, soft)');
    expect(line).toContain('[Gaming]');
    expect(line).toContain('optional');
    expect(line).toContain('quick');
    expect(line).toContain('prio=0.25');
  });

  it('a recurring rhythm occurring today carries happens=today, same token as dated items', () => {
    // now is Monday Jul 20; UTC-4. The Brain never had a today marker for
    // recurring items and kept failing the "daily + it's Tuesday" inference.
    const daily = { freq: 'daily', interval: 1, atTime: '19:00' } as Cadence;
    const line = brainItemLine({ ...baseView, cadence: daily } as ItemView, now, -240);
    expect(line).toContain('happens=today(7pm)');
    expect(line).toContain('every="daily at 7pm"');
  });
  it('no happens=today off the rhythm day or once completed today', () => {
    const weeklySun = { freq: 'weekly', interval: 1, byWeekday: [0], atTime: '11:00' } as Cadence;
    expect(brainItemLine({ ...baseView, cadence: weeklySun } as ItemView, now, -240)).not.toContain('happens=');
    const daily = { freq: 'daily', interval: 1, atTime: '19:00' } as Cadence;
    expect(
      brainItemLine({ ...baseView, cadence: daily, lastCompletedAt: '2026-07-20T11:00:00Z' } as ItemView, now, -240),
    ).not.toContain('happens=');
  });

  it('a kept rhythm off its day carries next=+Nd, not a weekday name to date-math', () => {
    // The recycling case: "weekly on Tue at 9:30pm" read on Saturday. Done
    // Tuesday, so nothing is asked until Tuesday — the line used to say only
    // "Tue", and the Brain bundled it into tonight's chores as overdue.
    const weeklyTue = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence;
    const saturday = new Date('2026-07-25T16:00:00Z'); // noon local, UTC-4
    const line = brainItemLine(
      {
        ...baseView,
        cadence: weeklyTue,
        createdAt: '2026-07-20T04:00:00Z',
        lastCompletedAt: '2026-07-22T01:30:00Z', // Tue 9:30pm local
      } as ItemView,
      saturday,
      -240,
    );
    expect(line).toContain('next=+3d');
    expect(line).not.toContain('overdue');
  });

  it('a turn ticked earlier in its own day is met, not left unmet by the clock', () => {
    // last_completed_at is the moment of the TAP, so a 9:30pm chore done at
    // 8pm on its own Tuesday lands before its nominal turn. Comparing instants
    // called that unmet and kept saying so for days — the recycling card that
    // claimed four days overdue on a rhythm the user had kept.
    const weeklyTue = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence;
    const line = brainItemLine(
      {
        ...baseView,
        cadence: weeklyTue,
        createdAt: '2026-07-20T04:00:00Z',
        lastCompletedAt: '2026-07-22T00:00:00Z', // Tue 8pm local, 90 min before the turn
      } as ItemView,
      new Date('2026-07-25T16:00:00Z'),
      -240,
    );
    expect(line).toContain('next=+3d');
  });

  it('a nightly rhythm run before midnight still asks tonight, never reads as missed', () => {
    // "daily at 12am" fires at 00:00 on the next calendar date but inside
    // tonight's sleep day. A daily rhythm always has a turn in the current
    // sleep day, so last night's run leaves today's turn asked and nothing
    // behind it unmet.
    const dailyMidnight = { freq: 'daily', interval: 1, atTime: '00:00' } as Cadence;
    const line = brainItemLine(
      {
        ...baseView,
        cadence: dailyMidnight,
        createdAt: '2026-07-18T12:00:00Z',
        lastCompletedAt: '2026-07-25T02:00:00Z', // 10pm local Friday
      } as ItemView,
      new Date('2026-07-25T16:00:00Z'), // noon local Saturday
      -240,
    );
    expect(line).toContain('happens=today(12am)');
    expect(line).not.toContain('overdue');
  });

  it('a turn that went by inside the grace reads unmet=, never overdue', () => {
    // Same rhythm, same Saturday, never completed: Tuesday's turn passed. The
    // rhythm is time-gated — nothing is asked until Tuesday — so the line says
    // when it comes round and states the unmet turn as context. It must still
    // be separable from the kept case above (which carries next=+3d alone), or
    // the Brain goes back to date-mathing the weekday name.
    const weeklyTue = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence;
    const line = brainItemLine(
      { ...baseView, cadence: weeklyTue, createdAt: '2026-07-20T04:00:00Z' } as ItemView,
      new Date('2026-07-25T16:00:00Z'),
      -240,
    );
    expect(line).toContain('next=+3d');
    expect(line).toContain('unmet=4d');
    expect(line).not.toContain('overdue');
    expect(line).not.toContain('missed=');
  });

  it('past the grace, the same unmet turn reads next=Nd-overdue', () => {
    // The nudge is not removed, only gated: captured three and a half weeks
    // back and never once kept, this rhythm is past its 1.5×-period neglect
    // threshold, and the token that names the missed turn comes back.
    const weeklyTue = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence;
    const line = brainItemLine(
      { ...baseView, cadence: weeklyTue, createdAt: '2026-07-01T04:00:00Z' } as ItemView,
      new Date('2026-07-25T16:00:00Z'),
      -240,
    );
    expect(line).toContain('next=4d-overdue');
    expect(line).not.toContain('unmet=');
  });

  it('a turn predating the item was never asked, so it reads as upcoming', () => {
    // Created Wednesday, "weekly on Tue": the Tuesday before capture is not a
    // missed turn.
    const weeklyTue = { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence;
    const line = brainItemLine(
      { ...baseView, cadence: weeklyTue, createdAt: '2026-07-23T04:00:00Z' } as ItemView,
      new Date('2026-07-23T16:00:00Z'),
      -240,
    );
    expect(line).toContain('next=+5d');
  });

  it('next= counts sleep-cycle days, so a midnight rhythm belongs to the evening before', () => {
    // The dishwasher: "daily at 12am". At 2am local Saturday the sleep day is
    // still Friday, and the 12:30am completion is Friday's turn — so the turn
    // being counted forward to is Saturday night's, one sleep day out, not
    // "later today" on the calendar.
    const dailyMidnight = { freq: 'daily', interval: 1, atTime: '00:00' } as Cadence;
    const smallHours = new Date('2026-07-25T06:00:00Z'); // 2am local Sat, UTC-4
    const line = brainItemLine(
      {
        ...baseView,
        cadence: dailyMidnight,
        createdAt: '2026-07-18T12:00:00Z',
        lastCompletedAt: '2026-07-25T04:30:00Z', // 12:30am local Sat = Friday's sleep day
      } as ItemView,
      smallHours,
      -240,
    );
    expect(line).toContain('next=+1d');
  });

  it('today’s turn done releases the rhythm to tomorrow', () => {
    const daily = { freq: 'daily', interval: 1, atTime: '19:00' } as Cadence;
    const line = brainItemLine(
      { ...baseView, cadence: daily, lastCompletedAt: '2026-07-20T11:00:00Z' } as ItemView,
      now,
      -240,
    );
    expect(line).toContain('next=+1d');
  });

  it('due=+Nd counts sleep-cycle days, matching the UI countdown badges', () => {
    // 9am local July 23 (UTC-4); hard deadline 10pm local July 27. That is
    // 4.5×24h away — the old rolling round said +5d while the Descent notch
    // said 4 days. Sleep-day counting: 4, everywhere.
    const line = brainItemLine(
      { ...baseView, deadline: '2026-07-28T02:00:00Z', deadlineHardness: 'hard' } as ItemView,
      new Date('2026-07-23T13:00:00Z'),
      -240,
    );
    expect(line).toContain('due=+4d(10pm, hard)');
  });
  it('a 1am deadline is due=today through the evening before it', () => {
    // 10pm local July 23; due 1am local July 24 — same sleep day.
    const line = brainItemLine(
      { ...baseView, deadline: '2026-07-24T05:00:00Z', deadlineHardness: 'hard' } as ItemView,
      new Date('2026-07-24T02:00:00Z'),
      -240,
    );
    expect(line).toContain('due=today(1am, hard)');
  });

  it('event ranges and recaptures render', () => {
    const line = brainItemLine(
      {
        ...baseView,
        type: 'HAPPEN',
        eventAt: '2026-07-20T16:00:00Z',
        eventEnd: '2026-07-25T16:00:00Z',
        rawTexts: [{ ts: '', text: 'a' }, { ts: '', text: 'b' }],
        lastSurfacedAt: '2026-07-20T05:00:00Z',
      } as unknown as ItemView,
      now,
    );
    expect(line).toContain('happens=today(4pm)..+5d');
    expect(line).toContain('recaptured=1');
    expect(line).toContain('seen=today');
  });

  it('shown= carries the surfacing count beside seen=, silent below two', () => {
    const line = (surfacedCount: number, lastSurfacedAt: string | null = '2026-07-20T05:00:00Z') =>
      brainItemLine({ ...baseView, lastSurfacedAt, surfacedCount } as ItemView, now);
    // Twelve mornings on the map and still active: the case seen= alone can't
    // express, and the whole reason the count exists.
    expect(line(12)).toContain('shown=12x');
    expect(line(2)).toContain('shown=2x');
    // Once-shown is the unremarkable default and stays out of the line.
    expect(line(1)).not.toContain('shown=');
    // Never surfaced says 'new'; a count would be noise on top of it.
    expect(line(0, null)).toContain('new');
    expect(line(0, null)).not.toContain('shown=');
  });

  it('a rhythm carries its turns, never capture age or map airtime', () => {
    // The 2026-10-14 snapshot's dishwasher: 83 days old and on 109 maps read
    // as "asked 109 times, so the pile matters more". For a daily chore both
    // are just the rhythm working; its turn is the whole story.
    const line = brainItemLine(
      {
        ...baseView,
        title: 'Start the dishwasher',
        effort: 'quick',
        cadence: { freq: 'daily', interval: 1, atTime: '00:00' } as Cadence,
        createdAt: '2026-07-23T12:00:00Z',
        lastCompletedAt: '2026-10-14T04:10:00Z', // 12:10am local — last night's turn
        lastSurfacedAt: '2026-10-13T09:00:00Z',
        surfacedCount: 109,
      } as ItemView,
      new Date('2026-10-14T09:00:27Z'),
      -240,
    );
    expect(line).toBe('DO "Start the dishwasher" happens=today(12am) every="daily at 12am" prio=0.5 quick');
  });

  it('past the grace, a rhythm counts its missed turns, not days past a phantom due date', () => {
    // The same snapshot's recycling: last ticked on Sep 29's turn, so Oct 6
    // and Oct 13 went by. It used to read slipping=7d, which the Brain wrote
    // up as "the recycling has slipped a week".
    const line = brainItemLine(
      {
        ...baseView,
        title: 'Take out recycling',
        effort: 'quick',
        cadence: { freq: 'weekly', interval: 1, byWeekday: [2], atTime: '21:30' } as Cadence,
        createdAt: '2026-07-20T12:00:00Z',
        lastCompletedAt: '2026-09-30T01:30:00Z',
        lastSurfacedAt: '2026-10-13T09:00:00Z',
        surfacedCount: 30,
        neglected: true,
      } as ItemView,
      new Date('2026-10-14T09:00:27Z'),
      -240,
    );
    expect(line).toBe('DO "Take out recycling" next=1d-overdue every="weekly on Tue at 9:30pm" missed=2 prio=0.5 quick');
  });

  it('affect history renders as felt= with counts spanning recaptures', () => {
    const line = brainItemLine(
      {
        ...baseView,
        affects: [
          { tag: 'forgotten', ts: '2026-07-10T00:00:00Z' },
          { tag: 'for-someone', ts: '2026-07-10T00:00:00Z' },
          { tag: 'forgotten', ts: '2026-07-19T00:00:00Z' },
        ],
      } as unknown as ItemView,
      now,
    );
    expect(line).toContain('felt=forgotten(x2),for-someone');
    expect(brainItemLine(baseView, now)).not.toContain('felt=');
  });

  it('recapture recency renders from the boost anchor; absent anchor stays bare', () => {
    const recaptured = {
      ...baseView,
      rawTexts: [{ ts: '', text: 'a' }, { ts: '', text: 'b' }],
    } as unknown as ItemView;
    expect(brainItemLine({ ...recaptured, boostUpdatedAt: '2026-07-19T05:00:00Z' } as ItemView, now)).toContain(
      'recaptured=1(1d-ago)',
    );
    expect(brainItemLine({ ...recaptured, boostUpdatedAt: '2026-07-20T09:00:00Z' } as ItemView, now)).toContain(
      'recaptured=1(today)',
    );
    expect(brainItemLine(recaptured, now)).toMatch(/recaptured=1$/);
  });

  it('aliasItems maps short ids back to real ids', () => {
    const { lines, idByAlias } = aliasItems([baseView, { ...baseView, id: 'y' } as ItemView], now);
    expect(lines[0].startsWith('i1 ')).toBe(true);
    expect(lines[1].startsWith('i2 ')).toBe(true);
    expect(idByAlias.get('i2')).toBe('y');
  });
});

describe('compactEventLines — churn compression for the profile builder', () => {
  const ev = (ts: string, actor: string, type: string, item_id: string | null, payload: object = {}) => ({
    ts,
    actor,
    type,
    item_id,
    payload: JSON.stringify(payload),
  });
  const titles = new Map([
    ['a', 'Play Pragmata (DO)'],
    ['b', 'Make my will (DO)'],
  ]);

  it('a created→rejected cycle vanishes entirely — no draft_discarded trace', () => {
    // The old design left one draft_discarded line and told the model to
    // ignore it — a trace plus an instruction, the pattern that fails.
    const lines = compactEventLines(
      [
        ev('2026-07-20T03:10:00Z', 'ai', 'created', 'a', { title: 'Play Pragmata' }),
        ev('2026-07-20T03:20:00Z', 'user', 'rejected', 'a', { title: 'Play Pragmata' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('collapses same-item edit bursts with a count, keeps kept items visible', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T09:00:00Z', 'ai', 'created', 'b', { title: 'Make my will' }),
        ev('2026-07-20T09:02:00Z', 'user', 'edited', 'b', { after: { deadline: 'x' } }),
        ev('2026-07-20T09:05:00Z', 'user', 'edited', 'b', { after: { priority: 1 } }),
        ev('2026-07-20T09:09:00Z', 'user', 'edited', 'b', { after: { title: 'y' } }),
      ],
      titles,
    );
    expect(lines).toHaveLength(2); // created + one collapsed edit line
    expect(lines[1]).toContain('(x3)');
  });

  it('collapses identical rapid re-captures silently — a stutter leaves no counter', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T03:00:00Z', 'user', 'captured', null, { text: 'make my will' }),
        ev('2026-07-20T03:01:00Z', 'user', 'captured', null, { text: 'Make my will ' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('(x');
  });

  it('re-expression across days keeps every captured line — repetition reaches the profile as words', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-17T03:00:00Z', 'user', 'captured', null, { text: 'anchovy medallions' }),
        ev('2026-07-20T14:00:00Z', 'user', 'captured', null, { text: 'anchovy medallions' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(2);
  });

  it('recapture merge events never emit — per-item salience is the Brain channel, not the profile', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T14:00:00Z', 'user', 'captured', null, { captureId: 'c1', text: 'anchovy medallions' }),
        ev('2026-07-20T14:00:05Z', 'ai', 'recaptured', 'a', { appendedText: 'anchovy medallions', captureId: 'c1' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('captured');
  });

  it('the profile builder sees in-world events only — no app-admin mechanics', () => {
    // 'snoozed'/'unsnoozed' are deliberate "not now"/"back now" decisions, in
    // on the same footing as dismissed/reopened.
    for (const t of ['captured', 'recaptured', 'completed', 'dismissed', 'missed', 'push_sent', 'snoozed', 'unsnoozed']) {
      expect(PROFILE_EVENT_TYPES).toContain(t);
    }
    // The librarian's restructures and the user's filing/editing gestures must
    // never reach the profile — describing them as habits fed capture a
    // self-reinforcing "consolidate everything" signal. 'passed' is the clock,
    // not behaviour, so it stays out too — and so is 'snooze_expired'.
    for (const t of ['edited', 're_themed', 'theme_merged', 'theme_renamed', 'map_rebuilt', 'passed', 'snooze_expired']) {
      expect(PROFILE_EVENT_TYPES).not.toContain(t);
    }
  });

  it('deletion cancels the creation at any distance — a deleted item leaves no entry record', () => {
    // Deletion is hygiene: the item's entry into the system is bookkeeping
    // about a thing that no longer exists. The "let it go" signal is
    // 'dismissed'; the user's words at capture survive separately.
    const lines = compactEventLines(
      [
        ev('2026-07-18T09:00:00Z', 'ai', 'created', 'b', { title: 'Make my will' }),
        ev('2026-07-20T09:00:00Z', 'user', 'rejected', 'b', { title: 'Make my will' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('a completion that preceded a later delete stands — the doing was real', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-18T09:00:00Z', 'user', 'completed', 'b', {}),
        ev('2026-07-20T09:00:00Z', 'user', 'rejected', 'b', { title: 'Make my will' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('completed');
  });

  it('a capture whose only outcome was deleted goes with it — the utterance was unvalidated', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T03:09:00Z', 'user', 'captured', null, { captureId: 'c1', text: 'play pragmata' }),
        ev('2026-07-20T03:10:00Z', 'ai', 'created', 'a', { title: 'Play Pragmata', captureId: 'c1' }),
        ev('2026-07-21T03:20:00Z', 'user', 'rejected', 'a', { title: 'Play Pragmata' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('a capture with any surviving item keeps its line — one real outcome validates the utterance', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T03:09:00Z', 'user', 'captured', null, { captureId: 'c1', text: 'will and pragmata' }),
        ev('2026-07-20T03:10:00Z', 'ai', 'created', 'a', { title: 'Play Pragmata', captureId: 'c1' }),
        ev('2026-07-20T03:10:30Z', 'ai', 'created', 'b', { title: 'Make my will', captureId: 'c1' }),
        ev('2026-07-21T03:20:00Z', 'user', 'rejected', 'a', { title: 'Play Pragmata' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('captured');
    expect(lines[1]).toContain('Make my will');
  });

  it("a deleted item's whole trail vanishes — recaptures and pushes go with it", () => {
    const lines = compactEventLines(
      [
        ev('2026-07-18T09:00:00Z', 'system', 'push_sent', 'a', {}),
        ev('2026-07-19T03:00:00Z', 'ai', 'recaptured', 'a', { appendedText: 'again', captureId: 'c2' }),
        ev('2026-07-20T03:00:00Z', 'user', 'rejected', 'a', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('dismissed and missed pass through as plain lines', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-19T09:00:00Z', 'user', 'dismissed', 'b', { title: 'Make my will' }),
        ev('2026-07-20T10:00:00Z', 'user', 'missed', 'a', { title: 'Play Pragmata' }),
      ],
      titles,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('dismissed');
    expect(lines[0]).toContain('Make my will');
    expect(lines[1]).toContain('missed');
  });

  it('a completion and its revert net to nothing — at any distance', () => {
    // Both halves must vanish together: the revert alone would show a
    // walk-back with no visible claim; the completion alone, a false done.
    const lines = compactEventLines(
      [
        ev('2026-07-18T22:00:00Z', 'user', 'completed', 'a', {}),
        ev('2026-07-20T09:00:00Z', 'user', 'completion_reverted', 'a', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('a toggle storm settles to the final state only (the checkbox-fumbles case)', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T22:00:00Z', 'user', 'completed', 'a', {}),
        ev('2026-07-20T22:01:00Z', 'user', 'completion_reverted', 'a', {}),
        ev('2026-07-20T22:02:00Z', 'user', 'completed', 'a', {}),
        ev('2026-07-20T22:03:00Z', 'user', 'completion_reverted', 'a', {}),
        ev('2026-07-20T22:04:00Z', 'user', 'completed', 'a', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('completed');
    expect(lines[0]).not.toContain('(x'); // no fumble-count trace — that IS the churn narrative
  });

  it("pairing is per-item: another item's events between the halves are untouched", () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T22:00:00Z', 'user', 'completed', 'a', {}),
        ev('2026-07-20T22:01:00Z', 'user', 'completed', 'b', {}),
        ev('2026-07-20T22:02:00Z', 'user', 'completion_reverted', 'a', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Make my will');
  });

  it('a revert whose completion predates the log window is suppressed alone', () => {
    const lines = compactEventLines([ev('2026-07-20T09:00:00Z', 'user', 'completion_reverted', 'a', {})], titles);
    expect(lines).toHaveLength(0);
  });

  it('a same-sleep-day dismiss→reopen is a mis-tap — the pair vanishes', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T21:00:00Z', 'user', 'dismissed', 'b', {}),
        ev('2026-07-20T21:05:00Z', 'user', 'reopened', 'b', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('a reopen on a later sleep-day is a genuinely new decision — both lines stand', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-18T21:00:00Z', 'user', 'dismissed', 'b', {}),
        ev('2026-07-21T10:00:00Z', 'user', 'reopened', 'b', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('dismissed');
    expect(lines[1]).toContain('reopened');
  });

  it('a same-sleep-day snooze→unsnooze is a mis-tap — the pair vanishes', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-20T21:00:00Z', 'user', 'snoozed', 'b', { after: { snoozedUntil: '2026-08-19T12:00:00Z' } }),
        ev('2026-07-20T21:03:00Z', 'user', 'unsnoozed', 'b', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });

  it('an early wake on a later day is a real decision — snooze and unsnooze both stand', () => {
    const lines = compactEventLines(
      [
        ev('2026-07-18T21:00:00Z', 'user', 'snoozed', 'b', { after: { snoozedUntil: '2026-08-19T12:00:00Z' } }),
        ev('2026-07-21T10:00:00Z', 'user', 'unsnoozed', 'b', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('snoozed');
    expect(lines[1]).toContain('unsnoozed');
  });

  it("the 5am boundary defines the mis-tap day: a 1am reopen pairs with the evening's dismissal", () => {
    // Crosses midnight but not the sleep-day boundary — same day, mis-tap.
    const lines = compactEventLines(
      [
        ev('2026-07-20T23:30:00Z', 'user', 'dismissed', 'b', {}),
        ev('2026-07-21T01:00:00Z', 'user', 'reopened', 'b', {}),
      ],
      titles,
    );
    expect(lines).toHaveLength(0);
  });
});

describe('briefBrainError — what the fallback-map banner says', () => {
  it('turns an API failure into its gist and status, dropping the JSON body', () => {
    const body = '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
    expect(briefBrainError(new Error(`Anthropic API 529: ${body}`))).toBe('the AI service was down or overloaded (HTTP 529)');
    expect(briefBrainError(new Error('Anthropic API 401: {}'))).toBe('the AI service rejected the API key (HTTP 401)');
    expect(briefBrainError(new Error('Anthropic API 429: {}'))).toBe('the AI service was rate-limiting requests (HTTP 429)');
    expect(briefBrainError(new Error('Anthropic API 400: {}'))).toBe('the AI service refused the request (HTTP 400)');
  });
  it('keeps other failures to one bounded line', () => {
    expect(briefBrainError(new Error('Could not extract JSON\nfrom model output'))).toBe('Could not extract JSON');
    expect(briefBrainError(new Error('x'.repeat(400))).length).toBe(158);
    expect(briefBrainError('timeout')).toBe('timeout');
  });
  it('says the model declined, naming the filter when the API gave one', () => {
    expect(briefBrainError(new ModelDeclinedError('general_harms'))).toBe(
      'the AI model declined the request (safety filter: general harms)',
    );
    expect(briefBrainError(new ModelDeclinedError(null))).toBe('the AI model declined the request');
  });
});

describe('anthropicText — reading the reply', () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = { ANTHROPIC_API_KEY: 'k' } as Parameters<typeof anthropicText>[0];
  const reply = (body: unknown) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('skips thinking blocks and joins the text', async () => {
    reply({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"ok":1}' }] });
    expect(await anthropicText(env, 'claude-opus-5-5', 's', 'u')).toBe('{"ok":1}');
  });
  it('a decline throws ModelDeclinedError, and no fallback model is requested', async () => {
    const fetchMock = reply({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' }, content: [] });
    const err = await anthropicText(env, 'claude-sonnet-5-5', 's', 'u').catch((e) => e);
    expect(err).toBeInstanceOf(ModelDeclinedError);
    expect(err.category).toBe('cyber');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty('fallbacks');
    expect(init.headers).not.toHaveProperty('anthropic-beta');
  });
  it('a reply cut off at max_tokens is an error, not a partial answer', async () => {
    reply({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"bubbles":[' }] });
    await expect(anthropicText(env, 'claude-opus-5-5', 's', 'u')).rejects.toThrow(/truncated/);
  });
});

describe('extractJson robustness', () => {
  it('parses bare JSON', () => {
    expect(extractJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });
  it('parses fenced JSON', () => {
    expect(extractJson<{ a: number }>('Here you go:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it('parses JSON embedded in prose with nested braces and strings', () => {
    const text = 'Sure! {"items":[{"title":"say \\"hi\\" {ok}","n":2}],"confidence":"high"} hope that helps';
    expect(extractJson<{ items: unknown[] }>(text).items).toHaveLength(1);
  });
});

describe('fallback trigram embeddings', () => {
  it('scores paraphrases above unrelated text', () => {
    const a = trigramEmbed('Sarah is allergic to nuts');
    const b = trigramEmbed('remember Sarah has a nut allergy');
    const c = trigramEmbed('water the plants every monday');
    expect(cosine(a, b)).toBeGreaterThan(cosine(a, c));
    expect(cosine(a, b)).toBeGreaterThan(0.3);
  });
});

describe('search semantic cutoff (§6)', () => {
  const BGE_DIMS = 768;

  it('rejects the bge unrelated-text band instead of returning the whole corpus', () => {
    // bge gives ~0.6-0.75 cosine to unrelated English; none of these should pass.
    const sims = [0.62, 0.66, 0.7, 0.64, 0.68];
    const cut = semanticCut(sims, BGE_DIMS);
    expect(sims.filter((s) => s >= cut)).toHaveLength(0);
  });

  it('keeps a real bge match and its near-ties, drops the unrelated crowd', () => {
    const sims = [0.86, 0.82, 0.7, 0.66, 0.62];
    const cut = semanticCut(sims, BGE_DIMS);
    expect(sims.filter((s) => s >= cut)).toEqual([0.86, 0.82]);
  });

  it('when everything genuinely matches, everything survives', () => {
    const sims = [0.88, 0.85, 0.84, 0.83];
    const cut = semanticCut(sims, BGE_DIMS);
    expect(sims.filter((s) => s >= cut)).toHaveLength(4);
  });

  it('with the trigram fallback, a paraphrase clears the cut and unrelated items do not', () => {
    const q = trigramEmbed("Sarah's food thing");
    const corpus = [
      trigramEmbed('remember Sarah has a nut allergy'),
      trigramEmbed('water the plants every monday'),
      trigramEmbed('dentist appointment in august'),
    ];
    const sims = corpus.map((e) => cosine(q, e));
    const cut = semanticCut(sims, q.length);
    expect(sims[0]).toBeGreaterThanOrEqual(cut);
    expect(sims[1]).toBeLessThan(cut);
    expect(sims[2]).toBeLessThan(cut);
  });

  it('a gibberish query matches nothing under either backend', () => {
    expect(semanticCut([0.05, 0.1, 0.02], trigramEmbed('xqzzt vprw').length)).toBeGreaterThan(0.1);
    expect(semanticCut([0.4, 0.5], BGE_DIMS)).toBeGreaterThan(0.5);
  });
});

describe('Morning quips', () => {
  const day = (iso: string) => Math.floor(Date.parse(iso + 'T00:00:00Z') / 86_400_000);

  it('every line is unique, across the pool, the specials and the finale', () => {
    const specials = [];
    for (let d = day('2027-01-01'); d < day('2029-01-01'); d++) {
      const s = dateSpecial(d);
      if (s) specials.push(s);
    }
    const all = [...QUIPS, ...new Set(specials), ...Object.values(INDEX_SPECIALS), FINALE];
    expect(new Set(all).size).toBe(all.length);
  });

  it('the pool never runs out inside a run, whatever day it starts', () => {
    let worst = 0;
    for (let d = day('2026-01-01'); d < day('2036-01-01'); d++) worst = Math.max(worst, poolLinesUsed(d));
    expect(worst).toBeLessThanOrEqual(QUIPS.length);
  });

  it('a run shows 365 different lines, then the finale, then the plain reminder', () => {
    const start = day('2026-12-17');
    const bodies = Array.from({ length: RUN_LENGTH }, (_, i) => quipFor(start + i, start).body);
    expect(new Set(bodies).size).toBe(RUN_LENGTH);
    expect(quipFor(start + RUN_LENGTH, start).body).toBe(FINALE);
    expect(quipFor(start + RUN_LENGTH + 1, start).body).toBe(PLAIN_BODY);
    expect(quipFor(start + RUN_LENGTH + 1, start).title).toBe('December 18');
  });

  it("the user's own examples aren't the first ones out", () => {
    const start = day('2026-12-17');
    const first = Array.from({ length: 20 }, (_, i) => quipFor(start + i, start).body);
    expect(first).not.toContain('Yo, my dude, check your app.');
    expect(first).not.toContain("New day just dropped. It's in the app");
  });

  it('the title is the date', () => {
    expect(dateTitle(day('2026-12-17'))).toBe('December 17');
  });

  it('birthdays and holidays land on their dates', () => {
    const start = day('2026-12-17');
    const on = (iso: string) => quipFor(day(iso), start).body;
    expect(on('2027-01-13')).toMatch(/partner's birthday/i);
    expect(on('2027-01-06')).toMatch(/brother's birthday/i);
    expect(on('2027-10-01')).toMatch(/happy birthday 🎂 35/i);
    expect(on('2026-12-25')).toMatch(/merry christmas/i);
    expect(on('2027-07-01')).toMatch(/moving day/i);
    expect(on('2027-06-24')).toMatch(/fête nationale/i);
    expect(on('2027-10-11')).toMatch(/thanksgiving/i); // 2nd Monday
    expect(on('2027-03-28')).toMatch(/happy easter/i);
    expect(on('2027-03-26')).toMatch(/good friday/i);
    expect(on('2027-05-24')).toMatch(/patriotes/i); // Victoria Day's date
    expect(on('2027-02-15')).toMatch(/family day/i); // the one Quebec doesn't get
    expect(on('2027-07-19')).toMatch(/construction holiday/i);
    expect(on('2027-07-20')).toMatch(/^58 years ago/);
  });
});
