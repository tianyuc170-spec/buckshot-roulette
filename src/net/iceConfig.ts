/**
 * WebRTC ICE 服务器配置（国内 STUN + Metered 跨网 TURN TCP/443 中继）
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  {
    urls: 'turn:global.relay.metered.ca:80',
    username: '3158e14b3546a9fab33ea3da',
    credential: 'MT809iqRCdRi7cJK',
  },
  {
    urls: 'turn:global.relay.metered.ca:80?transport=tcp',
    username: '3158e14b3546a9fab33ea3da',
    credential: 'MT809iqRCdRi7cJK',
  },
  {
    urls: 'turn:global.relay.metered.ca:443',
    username: '3158e14b3546a9fab33ea3da',
    credential: 'MT809iqRCdRi7cJK',
  },
  {
    urls: 'turns:global.relay.metered.ca:443?transport=tcp',
    username: '3158e14b3546a9fab33ea3da',
    credential: 'MT809iqRCdRi7cJK',
  },
];

export function createPeerConfig(forceRelay = false): RTCConfiguration {
  return {
    iceServers: ICE_SERVERS,
    iceCandidatePoolSize: 10,
    ...(forceRelay ? { iceTransportPolicy: 'relay' as const } : {}),
  };
}
