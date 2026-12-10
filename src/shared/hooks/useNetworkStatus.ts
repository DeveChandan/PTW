import { useState, useEffect, useCallback } from 'react';
import { probeSapReachability, type SapReachabilityState } from '../../core/offline/offlineNetwork';
import { getDefaultSapClient } from '../../core/auth/sapClient';

export interface NetworkStatus {
  isOnline: boolean;
  isSapReachable: boolean;
  sapReachability: SapReachabilityState;
  wentOfflineAt: Date | null;
  justReconnected: boolean;
  lastCheckedAt: number | null;
  checkConnection: () => Promise<boolean>;
}

interface InternalNetworkState {
  isOnline: boolean;
  sapReachability: SapReachabilityState;
  wentOfflineAt: Date | null;
  justReconnected: boolean;
  lastCheckedAt: number | null;
}

const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
let currentState: InternalNetworkState = {
  isOnline: initialOnline,
  sapReachability: initialOnline ? 'ONLINE' : 'UNREACHABLE',
  wentOfflineAt: initialOnline ? null : new Date(),
  justReconnected: false,
  lastCheckedAt: null
};

const listeners = new Set<() => void>();
let inFlightProbe: Promise<boolean> | null = null;
let initializedGlobalListeners = false;
let initialMountProbeDone = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  listeners.forEach((fn) => fn());
}

function setState(patch: Partial<InternalNetworkState>): void {
  currentState = { ...currentState, ...patch };
  notify();
}

export async function checkNetworkReachability(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setState({
      isOnline: false,
      sapReachability: 'UNREACHABLE',
      wentOfflineAt: currentState.wentOfflineAt || new Date(),
      lastCheckedAt: Date.now()
    });
    return false;
  }
  if (!inFlightProbe) {
    inFlightProbe = probeSapReachability(getDefaultSapClient())
      .then((state) => {
        const reachable = state !== 'UNREACHABLE';
        const recoveredFromOffline = currentState.sapReachability === 'UNREACHABLE' && reachable;
        setState({
          sapReachability: state,
          isOnline: reachable,
          wentOfflineAt: reachable ? null : currentState.wentOfflineAt || new Date(),
          ...(recoveredFromOffline ? { justReconnected: true } : {}),
          lastCheckedAt: Date.now()
        });
        if (recoveredFromOffline) {
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            setState({ justReconnected: false });
          }, 4500);
        }
        return reachable;
      })
      .finally(() => {
        inFlightProbe = null;
      });
  }
  return inFlightProbe;
}

function ensureWindowListeners(): void {
  if (initializedGlobalListeners || typeof window === 'undefined') return;
  initializedGlobalListeners = true;

  window.addEventListener('online', () => {
    setState({
      isOnline: true,
      wentOfflineAt: null,
      justReconnected: true
    });
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => {
      setState({ justReconnected: false });
    }, 4500);
    void checkNetworkReachability();
  });

  window.addEventListener('offline', () => {
    setState({
      isOnline: false,
      sapReachability: 'UNREACHABLE',
      wentOfflineAt: new Date(),
      justReconnected: false
    });
  });
}

/**
 * Shared hook tracking browser online/offline state and real SAP Gateway reachability.
 */
export function useNetworkStatus(): NetworkStatus {
  const [, setTick] = useState(0);

  useEffect(() => {
    ensureWindowListeners();
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);

    if (typeof navigator !== 'undefined' && navigator.onLine && !initialMountProbeDone) {
      initialMountProbeDone = true;
      void checkNetworkReachability();
    }

    return () => {
      listeners.delete(listener);
    };
  }, []);

  const checkConnection = useCallback(() => checkNetworkReachability(), []);

  return {
    isOnline: currentState.isOnline,
    isSapReachable: currentState.sapReachability !== 'UNREACHABLE',
    sapReachability: currentState.sapReachability,
    wentOfflineAt: currentState.wentOfflineAt,
    justReconnected: currentState.justReconnected,
    lastCheckedAt: currentState.lastCheckedAt,
    checkConnection
  };
}
