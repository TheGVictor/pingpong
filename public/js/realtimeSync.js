import { api } from './api.js';

const BROADCAST_CHANNEL_NAME = 'pingpong-live';
const FAST_FALLBACK_POLL_MS = 2000;
const WS_HEARTBEAT_MS = 20000;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];

function toSupabaseWsUrl(httpUrl, publishableKey) {
  const parsed = new URL(httpUrl);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${parsed.host}/realtime/v1/websocket?apikey=${encodeURIComponent(publishableKey)}&vsn=1.0.0`;
}

/**
 * Coordinates instant cross-device state synchronization using:
 * 1. Supabase Realtime WebSocket broadcast (when configured)
 * 2. Local Node Server-Sent Events (when running locally)
 * 3. Same-device BroadcastChannel & storage events
 * 4. Adaptive lightweight ?rev= polling + visibility/focus wakeups
 */
export function createRealtimeSync({
  getRevision,
  getStorageMode,
  onRemoteState,
  onStatusChange,
}) {
  const clientId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const localRevisions = new Set();
  const localRevisionTimers = new Set();

  let currentConfigKey = '';
  let realtimeConfig = null;
  let activeTransport = 'poll';
  let transportConnected = false;

  let ws = null;
  let wsHeartbeatTimer = null;
  let wsReconnectTimer = null;
  let wsAttempt = 0;
  let wsMsgRef = 0;

  let eventSource = null;
  let pollTimer = null;
  let syncInFlight = false;
  let syncQueued = false;
  let destroyed = false;

  let bc = null;
  if (typeof BroadcastChannel === 'function') {
    try {
      bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    } catch {
      bc = null;
    }
  }

  function emitStatus(overrideStatus = null) {
    if (typeof onStatusChange !== 'function') return;

    const storageMode = getStorageMode?.();
    if (navigator.onLine === false) {
      onStatusChange({
        status: 'offline',
        transport: 'offline',
        label: 'Sem conexão',
        detail: 'Aguardando internet para sincronizar novamente.',
      });
      return;
    }

    if (storageMode === 'browser') {
      onStatusChange({
        status: 'local',
        transport: 'browser',
        label: 'Modo local',
        detail: 'Sincronizado apenas entre abas deste navegador.',
      });
      return;
    }

    if (overrideStatus === 'reconnecting') {
      onStatusChange({
        status: 'reconnecting',
        transport: 'poll',
        label: 'Reconectando…',
        detail: 'Sync automático ativo enquanto reconecta em tempo real.',
      });
      return;
    }

    if (activeTransport === 'supabase' && transportConnected) {
      onStatusChange({
        status: 'live',
        transport: 'websocket',
        label: 'Ao vivo • WebSocket',
        detail: 'Atualizações instantâneas via Supabase Realtime WebSocket.',
      });
      return;
    }

    if (activeTransport === 'sse' && transportConnected) {
      onStatusChange({
        status: 'live',
        transport: 'sse',
        label: 'Ao vivo • Instantâneo',
        detail: 'Atualizações instantâneas via canal contínuo do servidor.',
      });
      return;
    }

    onStatusChange({
      status: 'live',
      transport: 'poll',
      label: 'Ao vivo',
      detail: 'Sincronização automática contínua entre celulares.',
    });
  }

  function clearPollTimer() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function getCurrentPollInterval() {
    const storageMode = getStorageMode?.();
    if (storageMode === 'browser') return 0;

    if ((activeTransport === 'supabase' || activeTransport === 'sse') && transportConnected) {
      return Number(realtimeConfig?.pollMs) || 25000;
    }
    if (activeTransport === 'poll') {
      return Number(realtimeConfig?.pollMs) || 1500;
    }
    return FAST_FALLBACK_POLL_MS;
  }

  function scheduleNextPoll() {
    clearPollTimer();
    if (destroyed || document.hidden || navigator.onLine === false) return;

    const interval = getCurrentPollInterval();
    if (!interval || interval <= 0) return;

    pollTimer = setTimeout(() => {
      syncNow({ source: 'poll' });
    }, interval);
  }

  async function syncNow({ force = false, source = 'poll' } = {}) {
    if (destroyed) return;
    if (!force && document.hidden) return;
    if (navigator.onLine === false) {
      emitStatus();
      return;
    }

    if (syncInFlight) {
      syncQueued = true;
      return;
    }

    syncInFlight = true;
    try {
      const currentRev = getRevision?.() || '';
      const result = await api.syncState(currentRev);
      if (result?.realtime) {
        updateConfig(result.realtime);
      }
      if (result && !result.unchanged && result.revision !== currentRev) {
        const fromSelf = localRevisions.has(result.revision);
        if (fromSelf) {
          localRevisions.delete(result.revision);
        }
        await onRemoteState?.(result, { fromRemote: !fromSelf, source });
      }
    } catch {
      // Quietly retry on next cycle without interrupting user interactions.
    } finally {
      syncInFlight = false;
      if (syncQueued) {
        syncQueued = false;
        syncNow({ force: true, source: 'queued' });
      } else {
        scheduleNextPoll();
      }
    }
  }

  function cleanupWs() {
    if (wsHeartbeatTimer) {
      clearInterval(wsHeartbeatTimer);
      wsHeartbeatTimer = null;
    }
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
      ws = null;
    }
  }

  function cleanupSse() {
    if (eventSource) {
      try {
        eventSource.close();
      } catch {
        // Ignore close errors.
      }
      eventSource = null;
    }
  }

  function connectSupabaseWs(cfg) {
    cleanupWs();
    if (destroyed || typeof WebSocket !== 'function' || navigator.onLine === false) {
      transportConnected = false;
      emitStatus();
      scheduleNextPoll();
      return;
    }

    const topic = `realtime:${cfg.topic || 'pingpong-live'}`;
    let socketUrl;
    try {
      socketUrl = toSupabaseWsUrl(cfg.url, cfg.publishableKey);
    } catch {
      activeTransport = 'poll';
      transportConnected = false;
      emitStatus();
      scheduleNextPoll();
      return;
    }

    let socket;
    try {
      socket = new WebSocket(socketUrl);
    } catch {
      activeTransport = 'poll';
      transportConnected = false;
      emitStatus();
      scheduleNextPoll();
      return;
    }
    ws = socket;

    socket.addEventListener('open', () => {
      if (ws !== socket || destroyed) return;
      wsAttempt = 0;
      const joinRef = String(++wsMsgRef);
      socket.send(
        JSON.stringify({
          topic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { ack: false, self: false },
              presence: { enabled: false },
              private: false,
            },
          },
          ref: joinRef,
          join_ref: joinRef,
        }),
      );

      wsHeartbeatTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(
            JSON.stringify({
              topic: 'phoenix',
              event: 'heartbeat',
              payload: {},
              ref: String(++wsMsgRef),
            }),
          );
        }
      }, WS_HEARTBEAT_MS);
    });

    socket.addEventListener('message', (event) => {
      if (ws !== socket || destroyed) return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.event === 'phx_reply' && msg.topic === topic && msg.payload?.status === 'ok') {
        transportConnected = true;
        emitStatus();
        scheduleNextPoll();
        return;
      }

      if (msg.event === 'broadcast' && msg.topic === topic) {
        const inner = msg.payload?.payload || {};
        if (inner.senderId === clientId) return;
        const incomingRev = inner.revision;
        if (incomingRev && incomingRev === getRevision?.()) return;
        syncNow({ force: true, source: 'websocket' });
      }
    });

    const handleDisconnect = () => {
      if (ws !== socket || destroyed) return;
      cleanupWs();
      transportConnected = false;
      emitStatus('reconnecting');
      scheduleNextPoll();

      const delay = RECONNECT_DELAYS_MS[Math.min(wsAttempt, RECONNECT_DELAYS_MS.length - 1)];
      wsAttempt += 1;
      wsReconnectTimer = setTimeout(() => {
        if (!destroyed && activeTransport === 'supabase') {
          connectSupabaseWs(cfg);
        }
      }, delay);
    };

    socket.addEventListener('error', handleDisconnect);
    socket.addEventListener('close', handleDisconnect);
  }

  function connectSse(cfg) {
    cleanupSse();
    if (destroyed || typeof EventSource !== 'function' || !cfg.eventsUrl) {
      activeTransport = 'poll';
      transportConnected = false;
      emitStatus();
      scheduleNextPoll();
      return;
    }

    let es;
    try {
      es = new EventSource(cfg.eventsUrl);
    } catch {
      activeTransport = 'poll';
      transportConnected = false;
      emitStatus();
      scheduleNextPoll();
      return;
    }
    eventSource = es;

    const markConnected = () => {
      if (eventSource !== es || destroyed) return;
      transportConnected = true;
      emitStatus();
      scheduleNextPoll();
    };

    es.addEventListener('open', markConnected);
    es.addEventListener('connected', markConnected);
    es.addEventListener('state-changed', (event) => {
      if (eventSource !== es || destroyed) return;
      try {
        const parsed = JSON.parse(event.data || '{}');
        if (parsed.revision && parsed.revision === getRevision?.()) return;
      } catch {
        // Proceed with sync anyway.
      }
      syncNow({ force: true, source: 'sse' });
    });

    es.addEventListener('error', () => {
      if (eventSource !== es || destroyed) return;
      transportConnected = false;
      emitStatus('reconnecting');
      scheduleNextPoll();
    });
  }

  function updateConfig(nextConfig) {
    if (destroyed || !nextConfig) return;
    const nextKey = JSON.stringify({
      mode: nextConfig.mode || 'poll',
      url: nextConfig.url || '',
      key: nextConfig.publishableKey || '',
      topic: nextConfig.topic || '',
      eventsUrl: nextConfig.eventsUrl || '',
      pollMs: nextConfig.pollMs || 0,
    });
    if (nextKey === currentConfigKey) return;

    currentConfigKey = nextKey;
    realtimeConfig = nextConfig;
    cleanupWs();
    cleanupSse();
    transportConnected = false;

    if (nextConfig.mode === 'supabase' && nextConfig.url && nextConfig.publishableKey) {
      activeTransport = 'supabase';
      connectSupabaseWs(nextConfig);
    } else if (nextConfig.mode === 'sse' && nextConfig.eventsUrl) {
      activeTransport = 'sse';
      connectSse(nextConfig);
    } else {
      activeTransport = 'poll';
      emitStatus();
      scheduleNextPoll();
    }
  }

  function markLocalMutation(revision) {
    if (revision) {
      localRevisions.add(revision);
      const timerId = setTimeout(() => {
        localRevisionTimers.delete(timerId);
        localRevisions.delete(revision);
      }, 15000);
      localRevisionTimers.add(timerId);
    }

    if (bc) {
      try {
        bc.postMessage({ type: 'state-changed', revision, senderId: clientId });
      } catch {
        // Ignore broadcast errors.
      }
    }

    if (ws && ws.readyState === WebSocket.OPEN && realtimeConfig?.topic) {
      try {
        ws.send(
          JSON.stringify({
            topic: `realtime:${realtimeConfig.topic}`,
            event: 'broadcast',
            payload: {
              type: 'broadcast',
              event: 'state-changed',
              payload: { revision, senderId: clientId },
            },
            ref: String(++wsMsgRef),
          }),
        );
      } catch {
        // Backend REST broadcast already handles delivery.
      }
    }

    scheduleNextPoll();
  }

  const onVisibilityChange = () => {
    if (document.hidden) {
      clearPollTimer();
    } else {
      syncNow({ force: true, source: 'visibility' });
    }
  };

  const onWindowFocus = () => {
    syncNow({ force: true, source: 'focus' });
  };

  const onOnline = () => {
    emitStatus();
    if (activeTransport === 'supabase' && !transportConnected && realtimeConfig) {
      connectSupabaseWs(realtimeConfig);
    }
    syncNow({ force: true, source: 'online' });
  };

  const onOffline = () => {
    transportConnected = false;
    clearPollTimer();
    emitStatus();
  };

  const onStorage = (event) => {
    if (event.key === 'pingpong:championship:v1') {
      syncNow({ force: true, source: 'storage' });
    }
  };

  if (bc) {
    bc.addEventListener('message', (event) => {
      if (event.data?.senderId === clientId) return;
      if (event.data?.revision && event.data.revision === getRevision?.()) return;
      syncNow({ force: true, source: 'broadcast-channel' });
    });
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('pageshow', onWindowFocus);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener('storage', onStorage);

  function start(initialConfig) {
    if (initialConfig) {
      updateConfig(initialConfig);
    } else {
      emitStatus();
      scheduleNextPoll();
    }
  }

  function destroy() {
    destroyed = true;
    clearPollTimer();
    cleanupWs();
    cleanupSse();
    for (const timerId of localRevisionTimers) {
      clearTimeout(timerId);
    }
    localRevisionTimers.clear();
    if (bc) {
      try {
        bc.close();
      } catch {
        // Ignore close errors.
      }
    }
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('pageshow', onWindowFocus);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('storage', onStorage);
  }

  return {
    start,
    updateConfig,
    markLocalMutation,
    syncNow,
    destroy,
  };
}
