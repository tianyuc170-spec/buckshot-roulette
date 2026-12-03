/**
 * 国内可用 STUN 服务器列表（跨网模式时与房主本地 TURN 合并）
 */
export const DOMESTIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const HOST_TURN_STORAGE_KEY = 'buckshot_host_turn_ice_servers';
const HOST_CROSS_NETWORK_KEY = 'buckshot_host_cross_network_enabled';

export interface BoundRelayConfig {
  boundRoomId: string;
  iceServers: RTCIceServer[];
}

export interface InviteContext {
  initialRoomCode: string;
  forceLanFromUrl: boolean;
}

export type ValidationResult =
  | { ok: true; servers: RTCIceServer[] }
  | { ok: false; error: string };

// 仅保存在内存中：严禁写入 localStorage 或 sessionStorage
let boundRelayConfig: BoundRelayConfig | null = null;
let initialUrlConsumed = false;
let cachedInviteContext: InviteContext = {
  initialRoomCode: '',
  forceLanFromUrl: false,
};

function isAllowedIceUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return (
    normalized.startsWith('stun:') ||
    normalized.startsWith('turn:') ||
    normalized.startsWith('turns:')
  );
}

function isTurnUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return normalized.startsWith('turn:') || normalized.startsWith('turns:');
}

export function hasTurnServers(servers: RTCIceServer[]): boolean {
  return servers.some((entry) => {
    const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    return urls.some((u) => isTurnUrl(u));
  });
}

export function validateIceServers(raw: unknown): ValidationResult {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: '配置必须是非空的 iceServers JSON 数组' };
  }

  const normalized: RTCIceServer[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `第 ${i + 1} 项必须是对象` };
    }

    const record = item as Record<string, unknown>;
    let urls: string | string[];
    if (typeof record.urls === 'string') {
      if (!isAllowedIceUrl(record.urls)) {
        return {
          ok: false,
          error: `第 ${i + 1} 项 urls 必须以 stun: / turn: / turns: 开头`,
        };
      }
      urls = record.urls.trim();
    } else if (Array.isArray(record.urls) && record.urls.length > 0) {
      const cleanedUrls: string[] = [];
      for (const u of record.urls) {
        if (typeof u !== 'string' || !isAllowedIceUrl(u)) {
          return {
            ok: false,
            error: `第 ${i + 1} 项 urls 数组存在无效地址`,
          };
        }
        cleanedUrls.push(u.trim());
      }
      urls = cleanedUrls;
    } else {
      return { ok: false, error: `第 ${i + 1} 项缺少有效的 urls 字段` };
    }

    if (record.username !== undefined && typeof record.username !== 'string') {
      return { ok: false, error: `第 ${i + 1} 项 username 必须是字符串` };
    }
    if (
      record.credential !== undefined &&
      typeof record.credential !== 'string'
    ) {
      return { ok: false, error: `第 ${i + 1} 项 credential 必须是字符串` };
    }

    const cleanEntry: RTCIceServer = { urls };
    if (record.username !== undefined) {
      cleanEntry.username = record.username;
    }
    if (record.credential !== undefined) {
      cleanEntry.credential = record.credential;
    }
    normalized.push(cleanEntry);
  }

  if (!hasTurnServers(normalized)) {
    return {
      ok: false,
      error: '请至少包含一条 turn: 或 turns: 中继地址',
    };
  }

  return { ok: true, servers: normalized };
}

export function parseIceServersInput(rawText: string): ValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '请粘贴 iceServers JSON 数组' };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    return validateIceServers(parsed);
  } catch {
    return {
      ok: false,
      error: 'JSON 格式有误，请粘贴标准 JSON 数组（例如 [{"urls":"turn:..."}]）',
    };
  }
}

export function getHostSavedTurnServers(): RTCIceServer[] | null {
  try {
    const raw = window.localStorage.getItem(HOST_TURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const result = validateIceServers(parsed);
    return result.ok ? result.servers : null;
  } catch {
    return null;
  }
}

export function getHostSavedTurnJson(): string {
  const servers = getHostSavedTurnServers();
  return servers ? JSON.stringify(servers, null, 2) : '';
}

export function saveHostTurnServers(servers: RTCIceServer[]): void {
  try {
    window.localStorage.setItem(HOST_TURN_STORAGE_KEY, JSON.stringify(servers));
  } catch {
    // ignore storage errors
  }
}

export function clearHostTurnServers(): void {
  try {
    window.localStorage.removeItem(HOST_TURN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getHostCrossNetworkPreference(): boolean {
  try {
    return window.localStorage.getItem(HOST_CROSS_NETWORK_KEY) === '1';
  } catch {
    return false;
  }
}

export function setHostCrossNetworkPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(HOST_CROSS_NETWORK_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function mergeWithDomesticStun(turnServers: RTCIceServer[]): RTCIceServer[] {
  const domesticUrls = new Set(
    DOMESTIC_STUN_SERVERS.map((s) => String(s.urls).toLowerCase()),
  );
  const filteredExtra = turnServers.filter((entry) => {
    if (typeof entry.urls === 'string') {
      return !domesticUrls.has(entry.urls.toLowerCase());
    }
    return true;
  });
  return [...DOMESTIC_STUN_SERVERS, ...filteredExtra];
}

export function createPeerConfig(
  iceServers: RTCIceServer[],
  forceRelay = false,
): RTCConfiguration {
  if (iceServers.length === 0) {
    return { iceServers: [] };
  }
  const canForceRelay = forceRelay && hasTurnServers(iceServers);
  return {
    iceServers,
    iceCandidatePoolSize: 10,
    ...(canForceRelay ? { iceTransportPolicy: 'relay' as const } : {}),
  };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(encoded: string): Uint8Array {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (base64.length % 4)) % 4;
  const padded = `${base64}${'='.repeat(padLength)}`;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeRelayIceServers(servers: RTCIceServer[]): string {
  const json = JSON.stringify(servers);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

export function decodeRelayIceServers(encoded: string): RTCIceServer[] | null {
  try {
    const bytes = base64UrlToBytes(encoded.trim());
    const json = new TextDecoder().decode(bytes);
    const parsed: unknown = JSON.parse(json);
    const result = validateIceServers(parsed);
    return result.ok ? result.servers : null;
  } catch {
    return null;
  }
}

function extractRelayFromHash(hash: string): string | null {
  if (!hash || !hash.startsWith('#')) return null;
  const body = hash.slice(1);
  if (body.startsWith('relay=')) {
    const raw = body.slice('relay='.length).split('&')[0] ?? '';
    return raw ? decodeURIComponent(raw) : null;
  }
  const params = new URLSearchParams(body);
  return params.get('relay');
}

/**
 * 仅在页面首次加载时调用：从 URL 读取 ?room / ?lan / #relay，
 * 将有效中继强绑定到内存中的 boundRoomId，并立即擦除地址栏中的 #relay 片段。
 */
export function consumeInitialInviteUrl(): InviteContext {
  if (initialUrlConsumed) {
    return cachedInviteContext;
  }
  initialUrlConsumed = true;

  try {
    const search = new URLSearchParams(window.location.search);
    const roomCode = (search.get('room') ?? '').replace(/\D/g, '').slice(0, 4);
    const forceLanFromUrl = search.get('lan') === '1';
    cachedInviteContext = {
      initialRoomCode: roomCode,
      forceLanFromUrl,
    };

    const rawHash = window.location.hash;
    const relayEncoded = extractRelayFromHash(rawHash);

    if (!forceLanFromUrl && roomCode.length === 4 && relayEncoded) {
      const decoded = decodeRelayIceServers(relayEncoded);
      boundRelayConfig = decoded
        ? { boundRoomId: roomCode, iceServers: decoded }
        : null;
    } else {
      boundRelayConfig = null;
    }

    if (rawHash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }
  } catch {
    boundRelayConfig = null;
  }

  return cachedInviteContext;
}

export function clearBoundRelay(): void {
  boundRelayConfig = null;
}

export function getBoundRelayRoomId(): string | null {
  return boundRelayConfig?.boundRoomId ?? null;
}

export function getBoundRelayServersForRoom(
  roomCode: string,
  forceLanFromUrl = false,
): RTCIceServer[] | null {
  if (forceLanFromUrl || !boundRelayConfig) {
    return null;
  }
  if (boundRelayConfig.boundRoomId !== roomCode) {
    boundRelayConfig = null;
    return null;
  }
  return mergeWithDomesticStun(boundRelayConfig.iceServers);
}

export function buildInviteUrl(
  origin: string,
  pathname: string,
  roomCode: string,
  hostRelayServers: RTCIceServer[] | null,
): string {
  if (!hostRelayServers || hostRelayServers.length === 0) {
    return `${origin}${pathname}?room=${roomCode}&lan=1`;
  }
  const encoded = encodeRelayIceServers(hostRelayServers);
  return `${origin}${pathname}?room=${roomCode}#relay=${encoded}`;
}

/**
 * 仅用于单元测试重置模块单次读取标记
 */
export function _resetInviteStateForTests(): void {
  boundRelayConfig = null;
  initialUrlConsumed = false;
  cachedInviteContext = { initialRoomCode: '', forceLanFromUrl: false };
}
