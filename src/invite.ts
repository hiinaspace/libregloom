// Seat codes for the shared campaign page (src/campaign): room.secret1.secret2[.password],
// one secret per guest seat. The play table has its own, with three guest seats (src/play/net.ts).
export function roomCode(online = false) {
  return Array.from({ length: online ? 4 : 3 }, () => crypto.randomUUID()).join('.');
}

export function invitation(hostCode: string, seat: 1 | 2, hostIdentity?: string) {
  const [room, ...tokens] = hostCode.split('.');
  const token = `${room}.${seat}.${tokens[seat - 1]}`;
  return tokens[2] && hostIdentity ? `${token}.${tokens[2]}.${hostIdentity}` : token;
}
