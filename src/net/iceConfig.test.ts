import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetInviteStateForTests,
  buildInviteUrl,
  clearBoundRelay,
  clearHostTurnServers,
  consumeInitialInviteUrl,
  createPeerConfig,
  decodeRelayIceServers,
  DOMESTIC_STUN_SERVERS,
  encodeRelayIceServers,
  getBoundRelayRoomId,
  getBoundRelayServersForRoom,
  getHostSavedTurnServers,
  mergeWithDomesticStun,
  parseIceServersInput,
  saveHostTurnServers,
} from './iceConfig';

const SAMPLE_TURN_SERVERS: RTCIceServer[] = [
  {
    urls: 'turn:relay.example.invalid:3478?transport=tcp',
    username: 'demo-user',
    credential: 'demo-password',
  },
];

describe('iceConfig security and isolation', () => {
  const storageMap = new Map<string, string>();
  let mockPathname = '/buckshot/';
  let mockSearch = '';
  let mockHash = '';
  const replaceStateMock = vi.fn(
    (_data: unknown, _unused: string, url?: string | URL | null) => {
      if (typeof url === 'string') {
        const [pathPart, hashPart = ''] = url.split('#');
        const [pathnamePart, searchPart = ''] = pathPart.split('?');
        mockPathname = pathnamePart;
        mockSearch = searchPart ? `?${searchPart}` : '';
        mockHash = hashPart ? `#${hashPart}` : '';
      }
    },
  );

  beforeEach(() => {
    storageMap.clear();
    mockPathname = '/buckshot/';
    mockSearch = '';
    mockHash = '';
    replaceStateMock.mockClear();
    _resetInviteStateForTests();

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
        get pathname() {
          return mockPathname;
        },
        get search() {
          return mockSearch;
        },
        get hash() {
          return mockHash;
        },
      },
      history: {
        replaceState: replaceStateMock,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates pasted JSON and merges domestic STUNs without Google STUN', () => {
    expect(parseIceServersInput('not json').ok).toBe(false);
    expect(parseIceServersInput('[{"urls":"stun:stun.qq.com:3478"}]').ok).toBe(
      false,
    );

    const parsed = parseIceServersInput(JSON.stringify(SAMPLE_TURN_SERVERS));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const merged = mergeWithDomesticStun(parsed.servers);
    expect(merged.slice(0, 3)).toEqual(DOMESTIC_STUN_SERVERS);
    expect(merged.some((s) => String(s.urls).includes('google.com'))).toBe(
      false,
    );
  });

  it('uses empty iceServers for LAN mode and ignores forceRelay without TURN', () => {
    expect(createPeerConfig([], false)).toEqual({ iceServers: [] });
    expect(createPeerConfig([], true)).toEqual({ iceServers: [] });

    const cross = createPeerConfig(
      mergeWithDomesticStun(SAMPLE_TURN_SERVERS),
      true,
    );
    expect(cross.iceCandidatePoolSize).toBe(10);
    expect(cross.iceTransportPolicy).toBe('relay');
  });

  it('encodes and decodes #relay payload and omits #relay in LAN invite URL', () => {
    const encoded = encodeRelayIceServers(SAMPLE_TURN_SERVERS);
    expect(decodeRelayIceServers(encoded)).toEqual(SAMPLE_TURN_SERVERS);

    expect(buildInviteUrl('https://example.com', '/', '1234', null)).toBe(
      'https://example.com/?room=1234&lan=1',
    );
    expect(
      buildInviteUrl('https://example.com', '/', '1234', SAMPLE_TURN_SERVERS),
    ).toBe(`https://example.com/?room=1234#relay=${encoded}`);
  });

  it('scrubs #relay from URL immediately, never writes storage, and isolates boundRoomId', () => {
    const encoded = encodeRelayIceServers(SAMPLE_TURN_SERVERS);
    mockSearch = '?room=4829';
    mockHash = `#relay=${encoded}`;

    const ctx = consumeInitialInviteUrl();
    expect(ctx).toEqual({ initialRoomCode: '4829', forceLanFromUrl: false });
    expect(replaceStateMock).toHaveBeenCalledWith(null, '', '/buckshot/?room=4829');
    expect(mockHash).toBe('');
    expect(storageMap.size).toBe(0);
    expect(getHostSavedTurnServers()).toBeNull();
    expect(getBoundRelayRoomId()).toBe('4829');

    // Valid for bound room 4829
    const forBound = getBoundRelayServersForRoom('4829');
    expect(forBound).not.toBeNull();
    expect(forBound?.length).toBe(4);

    // Accessing another room wipes bound relay config permanently
    expect(getBoundRelayServersForRoom('9999')).toBeNull();
    expect(getBoundRelayRoomId()).toBeNull();
    expect(getBoundRelayServersForRoom('4829')).toBeNull();
  });

  it('ignores #relay when lan=1 is present and clears cleanly on reset/leave', () => {
    const encoded = encodeRelayIceServers(SAMPLE_TURN_SERVERS);
    mockSearch = '?room=4829&lan=1';
    mockHash = `#relay=${encoded}`;

    const ctx = consumeInitialInviteUrl();
    expect(ctx).toEqual({ initialRoomCode: '4829', forceLanFromUrl: true });
    expect(getBoundRelayServersForRoom('4829', ctx.forceLanFromUrl)).toBeNull();
    expect(getBoundRelayRoomId()).toBeNull();

    // Host saving & clearing own localStorage works independently
    saveHostTurnServers(SAMPLE_TURN_SERVERS);
    expect(getHostSavedTurnServers()).toEqual(SAMPLE_TURN_SERVERS);
    clearHostTurnServers();
    expect(getHostSavedTurnServers()).toBeNull();
    clearBoundRelay();
  });
});
