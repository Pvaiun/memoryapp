import { Hono } from 'hono';
import type { Env } from './env';
import { handleCapture, undoRecapture, type CaptureRequest } from './capture';
import {
  addFirstStep,
  brainSnapshot,
  defaultPromptText,
  getMap,
  morningRebuild,
  OVERRIDE_KEYS,
  PROMPT_SLOTS,
  rebuildMap,
  type PromptSlot,
} from './brain';
import { browse, calendar, completeItem, dismissItem, editItem, missItem, rejectItem, reopenItem, search, snoozeItem, uncompleteItem, unsnoozeItem, type ItemEdits } from './items';
import { morningNudgeStatus, runPushScan, saveSubscription, sendTestPush } from './push';
import { getItem, getState, getTzOffset, listItems, setState, toItemView } from './db';

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  console.error('API error', err);
  return c.json({ error: err instanceof Error ? err.message : 'unknown error' }, 500);
});

// Access gate: when SECRET_PASSWORD is set, every API call must present it.
// The client stores it once per device (unlock screen) and sends it as a header.
app.use('/api/*', async (c, next) => {
  const expected = c.env.SECRET_PASSWORD;
  if (expected && !constantTimeEqual(c.req.header('x-memory-auth') ?? '', expected)) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  await next();
});

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) diff |= (ab[i % Math.max(1, ab.length)] ?? 0) ^ (bb[i % Math.max(1, bb.length)] ?? 0);
  return diff === 0;
}

// ---------- Capture (§10) ----------

app.post('/api/capture', async (c) => {
  const body = await c.req.json<CaptureRequest>();
  if (!body.text?.trim()) return c.json({ error: 'empty capture' }, 400);
  if (typeof body.tzOffsetMinutes === 'number') {
    await setState(c.env.DB, 'tz_offset_minutes', String(body.tzOffsetMinutes));
  }
  return c.json(await handleCapture(c.env, body));
});

app.post('/api/items/:id/undo-recapture', async (c) => {
  const { appendedText } = await c.req.json<{ appendedText: string }>();
  const fresh = await undoRecapture(c.env, c.req.param('id'), appendedText);
  return c.json({ newItem: fresh });
});

// ---------- Map (§6, §9.1) ----------

app.get('/api/map', async (c) => {
  const day = c.req.query('day');
  if (!day) return c.json({ error: 'day required (YYYY-MM-DD, user-local)' }, 400);
  const payload = await getMap(c.env, day);
  // Proof of life for the scheduled morning rebuild: every open hits this
  // route, so it stands in for "the app is still in use". After a long
  // silence the 5am cron stops precomputing and waits for an open again.
  c.executionCtx.waitUntil(setState(c.env.DB, 'last_seen_at', new Date().toISOString()));
  return c.json(payload);
});

// First-open-of-day rebuild; the client's Now view waits on this (the rest of
// the app stays usable) and banners a failure.
// force=true is the user-initiated "Organize now" re-run (bulk-import days).
// noHistory=true is the workshop variant: the Brain composes without
// yesterday's groupings (librarian and profile still see full history).
// noProfile=true withholds the user profile from the Brain's calls (it is
// still recomputed) — the A/B lever for judging what the profile adds.
// promptVariant pins a specific Brain prompt/pipeline for this run (workshop
// buttons); omitted, the stored preference decides (the morning-prompt toggle).
app.post('/api/map/rebuild', async (c) => {
  const { day, tzOffsetMinutes, force, noHistory, noProfile, promptVariant } = await c.req.json<{
    day: string;
    tzOffsetMinutes?: number;
    force?: boolean;
    noHistory?: boolean;
    noProfile?: boolean;
    promptVariant?: 'full' | 'minimal' | 'staged';
  }>();
  if (!day) return c.json({ error: 'day required' }, 400);
  if (typeof tzOffsetMinutes === 'number') {
    await setState(c.env.DB, 'tz_offset_minutes', String(tzOffsetMinutes));
  }
  const variant =
    promptVariant === 'full' || promptVariant === 'minimal' || promptVariant === 'staged' ? promptVariant : undefined;
  return c.json(await rebuildMap(c.env, day, !!force, !!noHistory, variant, !!noProfile));
});

// Which Brain prompt/pipeline the morning rebuild uses — the workshop
// shootout's longitudinal arm. Stored server-side so first-open-of-day picks
// it up. 'staged' is the split-mandate pipeline (placement → curation →
// render); 'minimal'/'full' are the legacy single-call prompts.
app.post('/api/settings/brain-prompt', async (c) => {
  const { variant } = await c.req.json<{ variant: string }>();
  if (variant !== 'full' && variant !== 'minimal' && variant !== 'staged')
    return c.json({ error: 'variant must be "full", "minimal", or "staged"' }, 400);
  await setState(c.env.DB, 'brain_prompt_variant', variant);
  return c.json({ ok: true, variant });
});

// User-authored text appended verbatim to whichever Brain prompt runs — the
// self-serve workshop layer (tone experiments and the like). Empty clears it.
app.post('/api/settings/brain-addendum', async (c) => {
  const { text } = await c.req.json<{ text: string }>();
  if (typeof text !== 'string') return c.json({ error: 'text must be a string' }, 400);
  await setState(c.env.DB, 'brain_prompt_addendum', text.trim().slice(0, 4000));
  return c.json({ ok: true });
});

// Prompt overrides, one per prompt that can run (brain.ts PromptSlot):
// 'single' replaces the single-call prompt (Minimal/Full); 'curator' and
// 'writer' replace one stage of the staged pipeline each. While enabled AND
// non-empty, the saved text IS that prompt (an overridden curator or single
// prompt gets no addendum). The enabled flag and the text are stored
// separately so unchecking leaves the draft intact but completely inert.
// Fields are optional — only what's sent is updated; slot defaults to
// 'single', the one box this endpoint used to serve.
const isPromptSlot = (s: unknown): s is PromptSlot => PROMPT_SLOTS.includes(s as PromptSlot);
app.post('/api/settings/brain-override', async (c) => {
  const { slot = 'single', enabled, text } = await c.req.json<{ slot?: string; enabled?: boolean; text?: string }>();
  if (!isPromptSlot(slot)) return c.json({ error: 'slot must be "single", "curator", or "writer"' }, 400);
  if (enabled === undefined && text === undefined) return c.json({ error: 'enabled or text required' }, 400);
  if (enabled !== undefined) {
    if (typeof enabled !== 'boolean') return c.json({ error: 'enabled must be a boolean' }, 400);
    await setState(c.env.DB, OVERRIDE_KEYS[slot].enabled, enabled ? '1' : '');
  }
  if (text !== undefined) {
    if (typeof text !== 'string') return c.json({ error: 'text must be a string' }, 400);
    await setState(c.env.DB, OVERRIDE_KEYS[slot].text, text.trim().slice(0, 40000));
  }
  return c.json({ ok: true });
});

// The default prompt an override box stands in for (current variant +
// addendum where it applies), fetched fresh — what the editor prefills and
// what Reset restores.
app.get('/api/settings/brain-prompt-text', async (c) => {
  const db = c.env.DB;
  const slot = c.req.query('slot') ?? 'single';
  if (!isPromptSlot(slot)) return c.json({ error: 'slot must be "single", "curator", or "writer"' }, 400);
  const stored = await getState(db, 'brain_prompt_variant');
  const variant = stored === 'full' ? 'full' : stored === 'staged' ? 'staged' : 'minimal';
  const addendum = await getState(db, 'brain_prompt_addendum');
  return c.json({ variant, slot, text: defaultPromptText(slot, variant, addendum) });
});

// The user answers a bubble's break-it-down invitation (§9.2): their typed
// step is parsed like any capture and becomes a real item on the card.
// Returns the updated map plus a CaptureResponse for the review sheet.
app.post('/api/bubbles/:id/first-step', async (c) => {
  const { title } = await c.req.json<{ title: string }>();
  if (!title?.trim()) return c.json({ error: 'empty step' }, 400);
  const res = await addFirstStep(c.env, c.req.param('id'), title);
  if (!res) return c.json({ error: 'bubble not found' }, 404);
  return c.json(res);
});

// Brain workshop snapshot: the exact input the Brain sees + the current map
// output, as one small JSON — for tuning the clustering without full exports.
app.get('/api/debug/brain', async (c) => {
  const day = c.req.query('day') ?? (await getState(c.env.DB, 'map_day'));
  if (!day) return c.json({ error: 'no map built yet' }, 400);
  return c.json(await brainSnapshot(c.env, day));
});

// Full backup: everything, as one JSON document. Behind the access gate.
app.get('/api/export', async (c) => {
  const db = c.env.DB;
  const [items, captures, themes, itemThemes, events, bubbles, bubbleItems, profiles, themeNotes] = await Promise.all([
    db.prepare('SELECT id,type,title,raw_texts,status,deadline,deadline_hardness,cadence,optionality,effort,ping_natured,event_at,event_end,alert_lead_minutes,snoozed_until,priority_base,priority_boost,boost_updated_at,user_priority,flavour_override,created_at,updated_at,last_touched_at,last_completed_at,completion_count,streak,last_surfaced_at,surfaced_count,parse_confidence,capture_id,affect_tags FROM items').all(),
    db.prepare('SELECT * FROM captures').all(),
    db.prepare('SELECT * FROM themes').all(),
    db.prepare('SELECT * FROM item_themes').all(),
    db.prepare('SELECT * FROM events').all(),
    db.prepare('SELECT * FROM bubbles').all(),
    db.prepare('SELECT * FROM bubble_items').all(),
    db.prepare('SELECT * FROM profiles').all(),
    db.prepare('SELECT * FROM theme_notes').all(),
  ]);
  return c.json({
    exportedAt: new Date().toISOString(),
    format: 'memory-v1',
    items: items.results,
    captures: captures.results,
    themes: themes.results,
    itemThemes: itemThemes.results,
    events: events.results,
    bubbles: bubbles.results,
    bubbleItems: bubbleItems.results,
    profiles: profiles.results,
    themeNotes: themeNotes.results,
  });
});

// ---------- Items ----------

app.get('/api/items', async (c) => {
  const now = new Date();
  const tz = await getTzOffset(c.env.DB);
  const items = await listItems(c.env.DB, { statuses: ['active', 'completed', 'dismissed', 'passed', 'missed'] });
  return c.json({ items: items.map((i) => toItemView(i, now, tz)) });
});

app.get('/api/items/:id', async (c) => {
  const item = await getItem(c.env.DB, c.req.param('id'));
  if (!item) return c.json({ error: 'not found' }, 404);
  return c.json({ item: toItemView(item, new Date(), await getTzOffset(c.env.DB)) });
});

app.patch('/api/items/:id', async (c) => {
  const edits = await c.req.json<ItemEdits>();
  const item = await editItem(c.env, c.req.param('id'), edits);
  if (!item) return c.json({ error: 'not found' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/complete', async (c) => {
  // Optional body { terminal: true } retires a recurring DO for good
  // ("goal achieved") instead of checking off today's occurrence.
  const body = await c.req.json<{ terminal?: boolean }>().catch(() => ({ terminal: false }));
  const item = await completeItem(c.env, c.req.param('id'), { terminal: !!body.terminal });
  if (!item) return c.json({ error: 'not found or not completable (events pass or are missed)' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/uncomplete', async (c) => {
  const item = await uncompleteItem(c.env, c.req.param('id'));
  if (!item) return c.json({ error: 'not found' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/dismiss', async (c) => {
  const item = await dismissItem(c.env, c.req.param('id'));
  if (!item) return c.json({ error: 'not found' }, 404);
  return c.json({ item });
});

// Snooze: hide from the map and silence pushes until `until`'s sleep day
// arrives; the item stays active and visible (badged) in Browse/Search.
app.post('/api/items/:id/snooze', async (c) => {
  const { until } = await c.req.json<{ until?: string }>().catch(() => ({ until: undefined }));
  if (!until) return c.json({ error: 'until required (ISO)' }, 400);
  const item = await snoozeItem(c.env, c.req.param('id'), until);
  if (!item) return c.json({ error: 'not found, not active, or wake day not in the future' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/unsnooze', async (c) => {
  const item = await unsnoozeItem(c.env, c.req.param('id'));
  if (!item) return c.json({ error: 'not found or not snoozed' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/miss', async (c) => {
  const item = await missItem(c.env, c.req.param('id'));
  if (!item) return c.json({ error: 'not found or not a one-shot event' }, 404);
  return c.json({ item });
});

app.post('/api/items/:id/reopen', async (c) => {
  const item = await reopenItem(c.env, c.req.param('id'));
  if (!item) return c.json({ error: 'not found or not closed' }, 404);
  return c.json({ item });
});

app.delete('/api/items/:id', async (c) => {
  const ok = await rejectItem(c.env, c.req.param('id'));
  return ok ? c.json({ ok: true }) : c.json({ error: 'not found' }, 404);
});

// ---------- Browse, calendar, search (§6) ----------

app.get('/api/browse', async (c) => c.json(await browse(c.env)));

app.get('/api/calendar', async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!from || !to) return c.json({ error: 'from/to required (ISO)' }, 400);
  return c.json(await calendar(c.env, from, to));
});

app.get('/api/search', async (c) => {
  const q = c.req.query('q') ?? '';
  return c.json(await search(c.env, q));
});

// ---------- Push (§11) ----------

app.get('/api/push/public-key', (c) => c.json({ publicKey: c.env.VAPID_PUBLIC_KEY ?? null }));

app.post('/api/push/subscribe', async (c) => {
  const body = await c.req.json<{ subscription: { endpoint: string; keys: { p256dh: string; auth: string } }; tzOffsetMinutes?: number }>();
  if (!body.subscription?.endpoint) return c.json({ error: 'invalid subscription' }, 400);
  await saveSubscription(c.env, body.subscription);
  if (typeof body.tzOffsetMinutes === 'number') {
    await setState(c.env.DB, 'tz_offset_minutes', String(body.tzOffsetMinutes));
  }
  return c.json({ ok: true });
});

app.post('/api/push/test', async (c) => c.json(await sendTestPush(c.env)));

// ---------- Diagnostics ----------

app.get('/api/status', async (c) => {
  const db = c.env.DB;
  const [items, active, themes, events, subs] = await Promise.all([
    db.prepare("SELECT COUNT(*) as n FROM items WHERE status != 'deleted'").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) as n FROM items WHERE status = 'active'").first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) as n FROM themes WHERE deleted_at IS NULL').first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) as n FROM events').first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) as n FROM push_subscriptions').first<{ n: number }>(),
  ]);
  const storedVariant = await getState(db, 'brain_prompt_variant');
  return c.json({
    ok: true,
    items: items?.n ?? 0,
    activeItems: active?.n ?? 0,
    themes: themes?.n ?? 0,
    events: events?.n ?? 0,
    llm: !!c.env.ANTHROPIC_API_KEY,
    workersAi: !!c.env.AI,
    push: !!(c.env.VAPID_PUBLIC_KEY && c.env.VAPID_PRIVATE_KEY),
    pushSubscriptions: subs?.n ?? 0,
    morningNudge: await morningNudgeStatus(db),
    captureModel: c.env.CAPTURE_MODEL,
    brainModel: c.env.BRAIN_MODEL,
    mapDay: await getState(db, 'map_day'),
    mapBuiltAt: await getState(db, 'map_built_at'),
    brainPrompt: storedVariant === 'full' ? 'full' : storedVariant === 'staged' ? 'staged' : 'minimal',
    brainAddendum: (await getState(db, 'brain_prompt_addendum')) ?? '',
    brainOverrides: Object.fromEntries(
      await Promise.all(
        PROMPT_SLOTS.map(async (slot) => [
          slot,
          {
            enabled: (await getState(db, OVERRIDE_KEYS[slot].enabled)) === '1',
            text: (await getState(db, OVERRIDE_KEYS[slot].text)) ?? '',
          },
        ]),
      ),
    ),
  });
});

export default {
  fetch: app.fetch,
  // Two jobs on the same 5-minute tick:
  //   • Layer-1 punctual push scan (§11.4) — deterministic, every tick.
  //   • The morning rebuild (§9.1) — builds the new day's map at the 5am
  //     user-local rollover so the user never waits for the Brain. No-ops on
  //     every other tick; failures must not take the push scan down with them.
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runPushScan(env));
    ctx.waitUntil(
      morningRebuild(env).catch((err) => {
        console.error('scheduled morning rebuild failed', err);
      }),
    );
  },
};
