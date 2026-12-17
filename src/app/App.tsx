import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ItemView, MapPayload } from '../shared/types';
import type { CaptureResponse } from '../shared/types';
import { isDoneForNow } from '../shared/cadence';
import { EARLY_MORNING_CUTOFF_MINUTES } from '../shared/dates';
import { api, AuthError, localDay } from './api';
import MapBanner from './components/MapBanner';
import PasswordGate from './components/PasswordGate';
import ReviewSheet from './components/ReviewSheet';
import SettingsSheet from './components/SettingsSheet';
import MapView, { capturedForToday } from './views/MapView';
import type { NowView } from './views/MapView';
import BrowseView from './views/BrowseView';
import CalendarView, { prefetchCalendar } from './views/CalendarView';
import SearchView from './views/SearchView';
import ItemSheet from './components/ItemSheet';

type Tab = 'map' | 'browse' | 'calendar' | 'search';

// Web Speech API (not yet in TS's DOM lib) — present on Android/desktop Chrome.
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: { length: number; [i: number]: { isFinal: boolean; 0: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null;
}

interface Toast {
  id: number;
  msg: string;
  action?: { label: string; fn: () => void };
}

let toastSeq = 1;

// The Brain runs once a day and the payload is a few KB, so the map is worth
// keeping on the device: the app paints the last one immediately and the
// /api/map fetch becomes a background revalidation instead of a gate on first
// paint. That's the "Loading…" flash gone on every open after the first.
const MAP_CACHE_KEY = 'memory.mapCache';

function readCachedMap(): MapPayload | null {
  try {
    const raw = localStorage.getItem(MAP_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as MapPayload;
    // Today's only: yesterday's bubbles are precisely the stale-then-swapped
    // thing §9.1 forbids.
    if (!cached?.day || !cached.bubbles || cached.day !== localDay()) return null;
    return { ...cached, buildError: cached.buildError ?? null };
  } catch {
    return null;
  }
}

function writeCachedMap(map: MapPayload): void {
  try {
    localStorage.setItem(MAP_CACHE_KEY, JSON.stringify(map));
  } catch {
    /* private mode or quota — the app just fetches before painting, as before */
  }
}

function clearCachedMap(): void {
  try {
    localStorage.removeItem(MAP_CACHE_KEY);
  } catch {
    /* nothing to do */
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('map');
  // Hydrated synchronously so the first paint is the map itself, not a
  // loading screen; loadMap revalidates against the server right behind it.
  const [map, setMap] = useState<MapPayload | null>(readCachedMap);
  // Now-view renderer: the experimental Descent instrument is the default;
  // the classic tile mosaic stays reachable from Settings.
  const [nowView, setNowViewState] = useState<NowView>(() => {
    try {
      return localStorage.getItem('memory.nowView') === 'tiles' ? 'tiles' : 'descent';
    } catch {
      return 'descent';
    }
  });
  const setNowView = useCallback((v: NowView) => {
    setNowViewState(v);
    try {
      localStorage.setItem('memory.nowView', v);
    } catch {
      /* private mode — the choice just won't persist */
    }
  }, []);
  // Descent fall speed (§8 settle-sink): how fast a resolved bubble drops to
  // the floor. 1.0 is the design default; higher is snappier, lower is a
  // slow, satisfying glide. Persisted per device like the Now view.
  const [fallSpeed, setFallSpeedState] = useState<number>(() => {
    try {
      const v = parseFloat(localStorage.getItem('memory.fallSpeed') ?? '');
      return Number.isFinite(v) && v > 0 ? v : 1;
    } catch {
      return 1;
    }
  });
  const setFallSpeed = useCallback((v: number) => {
    setFallSpeedState(v);
    try {
      localStorage.setItem('memory.fallSpeed', String(v));
    } catch {
      /* private mode — the choice just won't persist */
    }
  }, []);
  // The Brain is running for today's map right now (first-open rebuild or
  // "Organize now"). Nothing waits on it but the Now view.
  const [building, setBuilding] = useState(false);
  // Why today's map couldn't be loaded or built. Stays up — banner on every
  // tab — until a load succeeds; a toast that faded was how this went unseen.
  const [mapError, setMapError] = useState<string | null>(null);
  // The fallback-map banner, dismissed for the build it was about (builtAt).
  const [dismissedBuild, setDismissedBuild] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<ItemView | null>(null);
  const [review, setReview] = useState<CaptureResponse | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [captureText, setCaptureText] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [locked, setLocked] = useState(false);
  const [listening, setListening] = useState(false);
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  // Text that was in the box when dictation started; speech appends after it.
  const dictationBaseRef = useRef('');
  // Finals accumulated across utterances/restarts (Chrome auto-ends on
  // silence; we restart until the user explicitly taps stop).
  const dictationFinalsRef = useRef('');
  const stopRequestedRef = useRef(false);
  const fatalErrorRef = useRef(false);
  const speechSupported = getSpeechRecognition() !== null;

  const toast = useCallback((msg: string, action?: Toast['action'], ttl = 6000) => {
    const id = toastSeq++;
    setToasts((ts) => [...ts, { id, msg, action }]);
    setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), ttl);
  }, []);

  const loadInFlightRef = useRef<Promise<void> | null>(null);

  // Today's map (§9.1). The 5am cron has normally built it, so this is one
  // fetch. If it hasn't (cron missed, long silence, fresh install), build it
  // now — with nothing gating the app: the shell stays usable, the Now view
  // shows a placeholder, and the banner says the map is building. The map is
  // still never shown stale-then-swapped: yesterday's leaves before today's
  // build starts. A call while one is in flight (returning to the app
  // mid-build) joins it rather than starting a second Brain run.
  const loadMap = useCallback((): Promise<void> => {
    if (loadInFlightRef.current) return loadInFlightRef.current;
    const run = (async () => {
      try {
        const m = await api.getMap();
        if (m.stale) {
          setMap(null);
          setBuilding(true);
          setMap(await api.rebuildMap());
        } else {
          setMap(m);
        }
        setMapError(null);
      } catch (err) {
        if (err instanceof AuthError) {
          // A locked device must not keep painting the map it cached while it
          // was unlocked. One flash is possible (the cache is read before the
          // 401 lands); dropping it here means there is never a second.
          clearCachedMap();
          setMap(null);
          setLocked(true);
          return;
        }
        setMapError(err instanceof Error ? err.message : String(err));
      } finally {
        setBuilding(false);
        loadInFlightRef.current = null;
      }
    })();
    loadInFlightRef.current = run;
    return run;
  }, []);

  // Every map the app holds — fetched, rebuilt, or patched in place by a
  // completion — is what the next open should paint.
  useEffect(() => {
    if (map) writeCachedMap(map);
  }, [map]);

  useEffect(() => {
    loadMap();
    // Warm the calendar's cache behind the map, so opening that tab paints
    // instead of loading. Deliberately after the map's own request is in
    // flight: the map is the surface the app opens on, and this is eight
    // requests that must not compete with it for first paint.
    const warm = window.setTimeout(prefetchCalendar, 1500);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
    // Re-check on return to the app: across the 5am boundary this is where the
    // new day's map arrives without a reload.
    const onVisible = () => {
      if (document.visibilityState === 'visible') loadMap();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearTimeout(warm);
    };
  }, [loadMap]);

  useEffect(() => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushOn(false);
      return;
    }
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setPushOn(!!sub))
      .catch(() => setPushOn(false));
  }, []);

  const patchItemEverywhere = useCallback((item: ItemView) => {
    setMap((m) => (m && m.items[item.id] ? { ...m, items: { ...m.items, [item.id]: item } } : m));
    setRefreshKey((k) => k + 1);
  }, []);

  const removeItemEverywhere = useCallback((id: string) => {
    setMap((m) => {
      if (!m) return m;
      const items = { ...m.items };
      delete items[id];
      return {
        ...m,
        items,
        capturedToday: m.capturedToday.filter((x) => x !== id),
        bubbles: m.bubbles.map((b) => ({ ...b, itemIds: b.itemIds.filter((x) => x !== id) })),
      };
    });
    setRefreshKey((k) => k + 1);
  }, []);

  // Within-day changes are deterministic (§9.1): completing updates in place.
  // A recurring DO is "done" per-occurrence: doneToday checks it off until the
  // local-day rollover, and tapping again un-does today rather than
  // double-counting the completion.
  const toggleComplete = useCallback(
    async (item: ItemView) => {
      try {
        const wasDone = isDoneForNow(item);
        const res = wasDone ? await api.uncompleteItem(item.id) : await api.completeItem(item.id);
        patchItemEverywhere(res.item);
        if (!wasDone && res.item.cadence) {
          const n = res.item.streak;
          toast(
            res.item.cadence.atTime
              ? `Done for today${n > 1 ? ` — ${n} in a row` : ''}`
              : `Rhythm kept${n > 1 ? ` (${n} in a row)` : ''}`,
          );
        }
      } catch (err) {
        toast(`${err instanceof Error ? err.message : err}`);
      }
    },
    [patchItemEverywhere, toast],
  );

  // Optimistic capture (§10.1): typed it, it's filed. Nudges only when warranted.
  const capture = useCallback(async () => {
    const text = captureText.trim();
    if (!text || capturing) return;
    // Stop dictation so late speech results can't refill the cleared box.
    stopRequestedRef.current = true;
    recognitionRef.current?.stop();
    dictationBaseRef.current = '';
    dictationFinalsRef.current = '';
    setCapturing(true);
    setCaptureText('');
    try {
      const res = await api.capture(text);
      // New items land in Captured Today instantly (§9.1).
      setMap((m) => {
        if (!m) return m;
        const items = { ...m.items };
        for (const it of res.created) items[it.id] = it;
        for (const b of res.boosted) items[b.item.id] = b.item;
        return {
          ...m,
          items,
          capturedToday: [...res.created.map((i) => i.id), ...m.capturedToday],
        };
      });
      setRefreshKey((k) => k + 1);
      // Review is part of the flow (user decision): every capture ends at the
      // review sheet. Items are already created; dismissing accepts as-is.
      setReview(res);
    } catch (err) {
      setCaptureText(text); // never lose a capture
      toast(`Capture failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      setCapturing(false);
      captureRef.current?.focus();
    }
  }, [captureText, capturing, toast, loadMap]);

  // Dictation: transcribe into the capture box, editable before sending.
  // Listening continues through pauses — the recognizer is restarted whenever
  // it auto-ends on silence — and stops ONLY when the user taps the stop
  // button (or sends). Fatal mic errors break the restart loop.
  const startRecognizer = useCallback(() => {
    const Ctor = getSpeechRecognition();
    if (!Ctor) return false;
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    // Deliberately NOT continuous: Android Chrome reports continuous-mode
    // results cumulatively (each entry repeats the whole utterance so far),
    // which duplicated text when concatenated. One utterance per session +
    // our onend auto-restart keeps listening just as well, on every platform.
    rec.continuous = false;
    rec.interimResults = true;

    const render = (interim: string) => {
      const joined = [dictationBaseRef.current, dictationFinalsRef.current, interim.trim()]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ');
      setCaptureText(joined);
    };

    rec.onresult = (e) => {
      // Read ONLY the latest result: on Android earlier entries are cumulative
      // repeats, and in non-continuous mode the last entry is the utterance.
      const res = e.results[e.results.length - 1];
      if (!res) return;
      const chunk = res[0].transcript.trim();
      if (!chunk) return;
      if (res.isFinal) {
        // Fold each finished utterance into the accumulated text exactly once
        // (guard against the same final being delivered twice).
        if (!dictationFinalsRef.current.endsWith(chunk)) {
          dictationFinalsRef.current = `${dictationFinalsRef.current} ${chunk}`.replace(/\s+/g, ' ').trim();
        }
        render('');
      } else {
        render(chunk);
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        fatalErrorRef.current = true;
        toast('Microphone access was blocked — allow it in your browser settings.');
      } else if (e.error === 'audio-capture') {
        fatalErrorRef.current = true;
        toast('No microphone found on this device.');
      } else if (e.error !== 'aborted' && e.error !== 'no-speech') {
        // Transient (e.g. network): keep the session; the restart loop handles it.
        console.warn('dictation error', e.error);
      }
    };
    rec.onend = () => {
      // Drop any dangling interim text; finals are already folded in onresult.
      render('');
      if (!stopRequestedRef.current && !fatalErrorRef.current) {
        // Auto-ended on silence — keep listening until the user says done.
        try {
          startRecognizer();
          return;
        } catch {
          /* fall through to a real stop */
        }
      }
      setListening(false);
      recognitionRef.current = null;
      captureRef.current?.focus();
    };
    recognitionRef.current = rec;
    rec.start();
    return true;
  }, [toast]);

  const toggleMic = useCallback(() => {
    if (listening) {
      stopRequestedRef.current = true;
      recognitionRef.current?.stop();
      return;
    }
    stopRequestedRef.current = false;
    fatalErrorRef.current = false;
    dictationBaseRef.current = captureRef.current?.value.trim() ?? '';
    dictationFinalsRef.current = '';
    try {
      if (startRecognizer()) setListening(true);
    } catch {
      toast("Couldn't start the microphone.");
    }
  }, [listening, startRecognizer, toast]);

  // Undo a recapture-merge from the review sheet: reverts the boost and splits
  // the phrasing back out as its own item.
  const undoBoost = useCallback(
    async (itemId: string, appendedText: string) => {
      try {
        const { newItem } = await api.undoRecapture(itemId, appendedText);
        setReview((r) =>
          r
            ? {
                ...r,
                boosted: r.boosted.filter((b) => !(b.item.id === itemId && b.appendedText === appendedText)),
                created: newItem ? [...r.created, newItem] : r.created,
              }
            : r,
        );
        if (newItem) {
          setMap((m) =>
            m
              ? { ...m, items: { ...m.items, [newItem.id]: newItem }, capturedToday: [newItem.id, ...m.capturedToday] }
              : m,
          );
        }
        setRefreshKey((k) => k + 1);
        loadMap();
      } catch (err) {
        toast(`Undo failed: ${err instanceof Error ? err.message : err}`);
      }
    },
    [loadMap, toast],
  );

  // A bubble's break-it-down invitation, answered: the typed step is parsed
  // like any capture, the map returns with the new chip in place, and the
  // usual review sheet opens so inferred fields stay one tap from fixable.
  const addFirstStep = useCallback(
    async (bubbleId: string, title: string) => {
      try {
        const { map: rebuilt, capture } = await api.addFirstStep(bubbleId, title);
        setMap(rebuilt);
        setRefreshKey((k) => k + 1);
        setReview(capture);
      } catch (err) {
        toast(`Couldn't add the step: ${err instanceof Error ? err.message : err}`);
      }
    },
    [toast],
  );

  // User-initiated re-run for bulk-import days: fold Captured Today into real
  // bubbles now instead of waiting for tomorrow's first open. noHistory and
  // noProfile are the workshop variants — compose without yesterday's
  // groupings, or without the user profile (the profile-value A/B). The
  // prompt used is the stored morning-prompt preference (Settings toggle).
  // Today's map stays up while it rebuilds; the banner says so.
  const organizeNow = useCallback(
    async (opts: { noHistory?: boolean; noProfile?: boolean } = {}) => {
      setBuilding(true);
      try {
        setMap(await api.rebuildMap(true, !!opts.noHistory, undefined, !!opts.noProfile));
        setMapError(null);
      } catch (err) {
        toast(`Couldn't rebuild: ${err instanceof Error ? err.message : err}`);
      } finally {
        setBuilding(false);
      }
    },
    [toast],
  );

  // Brain workshop loop: copy the exact Brain input + current map as one small
  // JSON, ready to paste into a tuning conversation.
  const copyBrainSnapshot = useCallback(async () => {
    try {
      const snap = await api.brainSnapshot();
      const text = JSON.stringify(snap);
      try {
        await navigator.clipboard.writeText(text);
        toast('Brain snapshot copied — paste it anywhere.');
      } catch {
        // Clipboard blocked (permissions): fall back to a file download.
        const blob = new Blob([text], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `brain-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast('Clipboard blocked — downloaded as a file instead.');
      }
    } catch (err) {
      toast(`Snapshot failed: ${err instanceof Error ? err.message : err}`);
    }
  }, [toast]);

  const exportAll = useCallback(async () => {
    try {
      const data = await api.exportAll();
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `memory-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast(`Export failed: ${err instanceof Error ? err.message : err}`);
    }
  }, [toast]);

  const enablePush = useCallback(async () => {
    try {
      const { publicKey } = await api.pushPublicKey();
      if (!publicKey) {
        toast('Push keys not configured on the server yet.');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(publicKey),
      });
      await api.pushSubscribe(sub.toJSON());
      setPushOn(true);
      toast('Alerts on — only for things at their moment.');
    } catch (err) {
      toast(`Couldn't enable alerts: ${err instanceof Error ? err.message : err}`);
    }
  }, [toast]);

  const testPush = useCallback(async () => {
    try {
      const { devices, delivered } = await api.pushTest();
      if (!devices) toast('No devices have alerts on. Enable alerts first.');
      else if (!delivered) toast("Sent, but no device accepted it. Try turning alerts off and on.");
      else toast(`Test sent to ${delivered} device${delivered === 1 ? '' : 's'}. Nothing showed up? Check your phone's notification settings for this app.`, undefined, 10000);
    } catch (err) {
      toast(`Test failed: ${err instanceof Error ? err.message : err}`);
    }
  }, [toast]);

  // The review sheet reads items from the map so ticks made there show up —
  // but a capture made while today's map is still building (or failed to
  // load) has no map to land in, and must still get its review.
  const reviewItems = useMemo(() => {
    if (!review) return {};
    const own = [...review.created, ...review.boosted.map((b) => b.item)];
    return { ...Object.fromEntries(own.map((i) => [i.id, i])), ...(map?.items ?? {}) };
  }, [review, map]);

  if (locked) {
    return (
      <div className="app">
        <PasswordGate
          onUnlock={() => {
            setLocked(false);
            loadMap();
          }}
        />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>Memory</h1>
            <div className="day">
              {/* The sleep-cycle day (5am boundary): at 1am the header still
                  names the evening's date, matching the map it sits above. */}
              {new Date(Date.now() - EARLY_MORNING_CUTOFF_MINUTES * 60_000).toLocaleDateString([], {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </div>
          </div>
        </div>
        <div className="header-actions">
          <button className="icon-btn" title="Settings" onClick={() => setSettingsOpen(true)}>
            ⚙
          </button>
        </div>
      </header>

      <MapBanner
        building={building}
        hasMap={!!map}
        loadError={mapError}
        buildError={map?.buildError && map.builtAt !== dismissedBuild ? map.buildError : null}
        onRetryLoad={loadMap}
        onRebuild={() => organizeNow()}
        onDismissBuildError={() => setDismissedBuild(map?.builtAt ?? null)}
      />

      <main
        className={`view${tab === 'map' && nowView === 'descent' && map && (map.bubbles.length > 0 || capturedForToday(map).length > 0) ? ' view-descent' : ''}${tab === 'calendar' ? ' view-cal' : ''}`}
      >
        {/* Until today's map arrives, only this view waits — the banner above
            carries what's happening (building, or what went wrong). */}
        {tab === 'map' && !map && (
          <div className="map-pending">
            {mapError ? (
              <p>Today’s map will show here once it loads.</p>
            ) : (
              <>
                <div className="loading-bubbles" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                {building && <p>You can capture, browse and check the calendar while it builds.</p>}
              </>
            )}
          </div>
        )}
        {tab === 'map' && map && (
          <MapView
            map={map}
            nowView={nowView}
            fallSpeed={fallSpeed}
            onOpenItem={setOpenItem}
            onToggleComplete={toggleComplete}
            onAddFirstStep={addFirstStep}
          />
        )}
        {tab === 'browse' && (
          <BrowseView refreshKey={refreshKey} onOpenItem={setOpenItem} onToggleComplete={toggleComplete} />
        )}
        {tab === 'calendar' && (
          <CalendarView refreshKey={refreshKey} onOpenItem={setOpenItem} onToggleComplete={toggleComplete} />
        )}
        {tab === 'search' && <SearchView onOpenItem={setOpenItem} onToggleComplete={toggleComplete} />}
      </main>

      <div className="capture-bar">
        <textarea
          ref={captureRef}
          rows={1}
          placeholder={listening ? 'Listening…' : 'Capture anything…'}
          value={captureText}
          onChange={(e) => {
            setCaptureText(e.target.value);
            // Manual edits mid-dictation become the new base text.
            if (listening) {
              dictationBaseRef.current = e.target.value;
              dictationFinalsRef.current = '';
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              capture();
            }
          }}
        />
        {speechSupported && (
          <button
            className={`mic-btn${listening ? ' listening' : ''}`}
            onClick={toggleMic}
            aria-label={listening ? 'Done dictating' : 'Dictate'}
          >
            {listening ? '⏹' : '🎙'}
          </button>
        )}
        <button disabled={!captureText.trim() || capturing} onClick={capture} aria-label="Capture">
          {capturing ? '…' : '↑'}
        </button>
      </div>

      <nav className="tab-bar">
        {(
          [
            ['map', '🫧', 'Now'],
            ['browse', '🗂', 'Browse'],
            ['calendar', '📅', 'Calendar'],
            ['search', '🔍', 'Find'],
          ] as [Tab, string, string][]
        ).map(([t, glyph, label]) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            <span className="glyph">{glyph}</span>
            {label}
          </button>
        ))}
      </nav>

      {settingsOpen && (
        <SettingsSheet
          pushOn={pushOn}
          nowView={nowView}
          fallSpeed={fallSpeed}
          onSetFallSpeed={setFallSpeed}
          onSetNowView={setNowView}
          onEnablePush={enablePush}
          onTestPush={testPush}
          onRebuild={() => organizeNow()}
          onRebuildNoHistory={() => organizeNow({ noHistory: true })}
          onRebuildNoProfile={() => organizeNow({ noProfile: true })}
          onExport={exportAll}
          onCopyBrainSnapshot={copyBrainSnapshot}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {review && (
        <ReviewSheet
          response={review}
          items={reviewItems}
          onOpenItem={setOpenItem}
          onToggleComplete={toggleComplete}
          onUndoBoost={undoBoost}
          onClose={() => setReview(null)}
        />
      )}

      {openItem && (
        <ItemSheet
          item={openItem}
          onClose={() => setOpenItem(null)}
          onChanged={patchItemEverywhere}
          onDeleted={removeItemEverywhere}
        />
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span className="msg">{t.msg}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action!.fn();
                  setToasts((ts) => ts.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function urlB64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64.length + 3) % 4);
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
