/**
 * What the results screen should show for the rematch handshake, derived from
 * the server-authoritative `room.rematch` / `room.rematchLapse` and the
 * synced server clock. Pure (no React, no DOM) so the server test suite can import it.
 */
import { RematchWindowMs, type RematchOffer, type RoomState } from "@karaoke/shared";

/** How long a "rematch lapsed" notice stays on screen. */
export const RematchNoticeMs = 4000;

/**
 * After the opponent's offer expires, my Rematch tap still accepts it for this
 * long (the server starts the match at once). Mirrors LateAcceptMs in
 * server/src/rematch.ts; the rematch test suite checks that they agree.
 */
export const LateAcceptMs = 3 * RematchWindowMs;

export type RematchView =
  /**
   * Nobody has an open offer. The Rematch button proposes, or, when
   * `lateInvite` is set, accepts the opponent's offer that just timed out.
   */
  | { kind: "idle"; notice: string | null; lateInvite?: boolean }
  /** I asked; waiting for the opponent. Button cancels. */
  | { kind: "waiting"; opponentName: string; secondsLeft: number }
  /** Opponent asked; I can accept or decline. */
  | { kind: "invited"; opponentName: string; secondsLeft: number }
  /** No opponent seated any more. */
  | { kind: "unavailable"; notice: string };

export function rematchView(
  room: RoomState,
  myPlayerId: string,
  now: number,
  lastOpponentName = "Your opponent",
  /** The last open offer this client saw, so an expiry can say whose it was. */
  lastOffer: RematchOffer | null = null,
): RematchView {
  const opponent = room.players.find((p) => p.id !== myPlayerId);
  const opponentName = opponent?.displayName ?? lastOpponentName;
  if (!opponent) return { kind: "unavailable", notice: `${opponentName} left the room.` };

  const offer = room.rematch;
  if (offer && now < offer.deadlineUnixMs) {
    const secondsLeft = Math.max(1, Math.ceil((offer.deadlineUnixMs - now) / 1000));
    if (offer.requestedBy.includes(myPlayerId)) {
      return { kind: "waiting", opponentName, secondsLeft };
    }
    return { kind: "invited", opponentName, secondsLeft };
  }

  const lapse = room.rematchLapse;
  // Their offer timed out a moment ago: my tap still accepts it.
  if (
    lapse?.reason === "expired" &&
    lastOffer &&
    lastOffer.openedAtUnixMs < lapse.atUnixMs &&
    lastOffer.requestedBy.includes(opponent.id) &&
    !lastOffer.requestedBy.includes(myPlayerId) &&
    now - lapse.atUnixMs <= LateAcceptMs
  ) {
    return { kind: "idle", notice: `${opponentName} wants a rematch.`, lateInvite: true };
  }
  let notice: string | null = null;
  if (lapse && now - lapse.atUnixMs < RematchNoticeMs) {
    const mine = lapse.byPlayerId === myPlayerId;
    switch (lapse.reason) {
      case "expired":
        notice = "Rematch offer expired.";
        break;
      case "declined":
        notice = mine ? "You declined the rematch." : `${opponentName} declined the rematch.`;
        break;
      case "cancelled":
        notice = mine ? "Rematch cancelled." : `${opponentName} cancelled the rematch.`;
        break;
      case "left":
        notice = `${opponentName} left the room.`;
        break;
    }
  } else if (offer) {
    // Deadline passed on our clock; the server's lapse broadcast is on its way.
    notice = "Rematch offer expired.";
  }
  return { kind: "idle", notice };
}
