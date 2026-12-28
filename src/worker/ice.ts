// The installed Bridge gathers all candidates before answering. An unreachable
// UDP TURN allocation can outlive its seven-second deadline, discarding even
// working candidates. Clients can also nominate lossy UDP relays that
// open a data channel but stall on sustained telemetry. Keep STUN for
// direct paths and TLS on 443 for relay on both sides.
export function pairedIceServers(servers: RTCIceServer[]): RTCIceServer[] {
  return servers.flatMap((server) => {
    const urls = [server?.urls]
      .flat()
      .filter(
        (url) =>
          url === 'stun:stun.cloudflare.com:3478' ||
          url === 'turns:turn.cloudflare.com:443?transport=tcp',
      )
    return urls.length ? [{ ...server, urls }] : []
  })
}
