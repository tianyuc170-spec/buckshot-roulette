import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildInviteUrl,
  clearHostTurnServers,
  createPeerConfig,
  getHostSavedTurnServers,
  getInviteContextFromUrl,
  mergeWithPublicStun,
  parseIceServersInput,
  PUBLIC_STUN_SERVERS,
  resolveGuestIceServers,
  saveHostTurnServers,
} from './iceConfig';

const SAMPLE_TURN_SERVERS: RTCIceServer[] = [
  {
    urls: 'turn:relay.example.invalid:3478?transport=tcp',
    username: 'demo-user',
    credential: 'demo-password',
  },
];

describe('iceConfig unilateral TURN + public STUN', () => {
  const storageMap = new Map<string, string>();
  let mockSearch = '';

  beforeEach(() => {
    storageMap.clear();
    mockSearch = '';
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
      location: {
        get search() {
          return mockSearch;
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates pasted JSON and merges 4 public STUNs without Google STUN', () => {
    expect(parseIceServersInput('not json').ok).toBe(false);
    expect(parseIceServersInput('[{"urls":"stun:stun.qq.com:3478"}]').ok).toBe(
      false,
    );

    const parsed = parseIceServersInput(JSON.stringify(SAMPLE_TURN_SERVERS));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const merged = mergeWithPublicStun(parsed.servers);
    expect(merged.slice(0, 4)).toEqual(PUBLIC_STUN_SERVERS);
    expect(merged.some((s) => String(s.urls).includes('google.com'))).toBe(
      false,
    );
  });

  it('never forces relay unless TURN servers are actually present', () => {
    expect(createPeerConfig([], true)).toEqual({ iceServers: [] });
    expect(createPeerConfig(PUBLIC_STUN_SERVERS, true)).toEqual({
      iceServers: PUBLIC_STUN_SERVERS,
      iceCandidatePoolSize: 10,
    });

    const hostConfig = createPeerConfig(
      mergeWithPublicStun(SAMPLE_TURN_SERVERS),
      true,
    );
    expect(hostConfig.iceCandidatePoolSize).toBe(10);
    expect(hostConfig.iceTransportPolicy).toBe('relay');
  });

  it('generates clean invite URLs without any #relay fragment', () => {
    expect(buildInviteUrl('https://example.com', '/', '4829', false)).toBe(
      'https://example.com/?room=4829&lan=1',
    );
    expect(buildInviteUrl('https://example.com', '/', '4829', true)).toBe(
      'https://example.com/?room=4829',
    );
  });

  it('gives guests public STUN by default even without local TURN, and [] only for lan=1', () => {
    mockSearch = '?room=4829';
    const ctxCross = getInviteContextFromUrl();
    expect(ctxCross).toEqual({ initialRoomCode: '4829', forceLanFromUrl: false });
    expect(resolveGuestIceServers(ctxCross.forceLanFromUrl, null)).toEqual(
      PUBLIC_STUN_SERVERS,
    );

    // Direct homepage manual 4-digit room entry (empty search)
    mockSearch = '';
    const ctxManual = getInviteContextFromUrl();
    expect(resolveGuestIceServers(ctxManual.forceLanFromUrl, null)).toEqual(
      PUBLIC_STUN_SERVERS,
    );

    // Explicit ?lan=1 URL forces empty iceServers
    mockSearch = '?room=4829&lan=1';
    const ctxLan = getInviteContextFromUrl();
    expect(resolveGuestIceServers(ctxLan.forceLanFromUrl, SAMPLE_TURN_SERVERS)).toEqual(
      [],
    );

    saveHostTurnServers(SAMPLE_TURN_SERVERS);
    expect(getHostSavedTurnServers()).toEqual(SAMPLE_TURN_SERVERS);
    clearHostTurnServers();
    expect(getHostSavedTurnServers()).toBeNull();
  });
});
