import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore';
import { getAccessTokenMemory } from '../services/api';

let sharedSocket = null;
const socketListeners = new Set();
const processedEventIds = new Map();
const MAX_TRACKED_EVENTS = 250;

function notifySocketSubscribers() {
  socketListeners.forEach((cb) => cb());
}

function subscribeSocket(cb) {
  socketListeners.add(cb);
  return () => socketListeners.delete(cb);
}

export function getSocket() {
  return sharedSocket;
}

export function useSocket() {
  return useSyncExternalStore(subscribeSocket, getSocket, getSocket);
}

export function resolveSocketUrl() {
  if (import.meta.env.VITE_SOCKET_URL) {
    return import.meta.env.VITE_SOCKET_URL;
  }
  const apiBase = import.meta.env.VITE_API_BASE_URL || '';
  if (/^https?:\/\//i.test(apiBase)) {
    try {
      return new URL(apiBase).origin;
    } catch {
      return window.location.origin;
    }
  }
  return window.location.origin;
}

/**
 * Deduplicates socket events across legacy + canonical aliases (e.g. `order:accepted` + `order:status`)
 * and reconnect replays using a bounded in-memory key cache.
 */
export function markSocketEventProcessed(payload, fallbackKey = '') {
  const key = payload?.eventId || fallbackKey;
  if (!key) return true;
  if (processedEventIds.has(key)) {
    return false;
  }
  processedEventIds.set(key, Date.now());
  if (processedEventIds.size > MAX_TRACKED_EVENTS) {
    const oldestKey = processedEventIds.keys().next().value;
    processedEventIds.delete(oldestKey);
  }
  return true;
}

export function clearProcessedSocketEvents() {
  processedEventIds.clear();
}

/**
 * Rejects out-of-order or stale socket updates when the UI already holds a newer `statusHistory` length.
 */
export function isFreshOrderEvent(currentOrder, payload) {
  if (!currentOrder || !payload) return true;
  if (
    typeof payload.statusVersion === 'number' &&
    Array.isArray(currentOrder.statusHistory) &&
    payload.statusVersion < currentOrder.statusHistory.length
  ) {
    return false;
  }
  return true;
}

export function useSocketConnection() {
  const { isAuthenticated, user } = useAuthStore();
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    if (!isAuthenticated || !user) {
      if (sharedSocket) {
        sharedSocket.disconnect();
        sharedSocket = null;
        setSocket(null);
        notifySocketSubscribers();
      }
      return;
    }

    const socketUrl = resolveSocketUrl();
    const s = io(socketUrl, {
      withCredentials: true,
      auth: (cb) => cb({ token: getAccessTokenMemory() }),
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    sharedSocket = s;
    setSocket(s);
    notifySocketSubscribers();

    return () => {
      s.disconnect?.();
      if (sharedSocket === s) {
        sharedSocket = null;
        notifySocketSubscribers();
      }
    };
  }, [isAuthenticated, user?._id]);

  return socket;
}
