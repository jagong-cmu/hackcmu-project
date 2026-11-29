/**
 * Ticks the rematch view off the synced server clock while a countdown or a
 * lapse notice is on screen.
 */
import { useEffect, useState } from "react";
import type { RematchOffer, RoomState } from "@karaoke/shared";
import { serverNow } from "../rooms/timeSync.ts";
import { LateAcceptMs, RematchNoticeMs, rematchView, type RematchView } from "./rematchView.ts";

/** Re-render on a short beat while a rematch countdown or notice is live. */
export function useRematchView(
  room: RoomState | null,
  myPlayerId: string | null,
): RematchView | null {
  const [now, setNow] = useState(() => serverNow());
  const [lastOpponentName, setLastOpponentName] = useState<string | undefined>(undefined);
  const opponentName = room?.players.find((p) => p.id !== myPlayerId)?.displayName;
  useEffect(() => {
    if (opponentName) setLastOpponentName(opponentName);
  }, [opponentName]);

  // Remember whose offer was open, so its expiry can still read as an invite.
  const [lastOffer, setLastOffer] = useState<RematchOffer | null>(null);
  const offer = room?.rematch ?? null;
  const offerKey = offer ? `${offer.openedAtUnixMs}:${offer.requestedBy.join(",")}` : null;
  useEffect(() => {
    if (offer) setLastOffer(offer);
    // offerKey stands in for the offer's contents.
  }, [offerKey]);
  useEffect(() => {
    if (room?.status !== "results") setLastOffer(null);
  }, [room?.status]);

  const offerDeadline = offer?.deadlineUnixMs ?? null;
  const lapseAt = room?.rematchLapse?.atUnixMs ?? null;
  const lapseHold = room?.rematchLapse?.reason === "expired" ? LateAcceptMs : RematchNoticeMs;
  const live =
    room?.status === "results" &&
    ((offerDeadline != null && serverNow() < offerDeadline + 1000) ||
      (lapseAt != null && serverNow() - lapseAt < lapseHold + 500));

  useEffect(() => {
    setNow(serverNow());
    if (!live) return;
    const id = window.setInterval(() => setNow(serverNow()), 200);
    return () => window.clearInterval(id);
  }, [live, offerDeadline, lapseAt]);

  if (!room || !myPlayerId || room.status !== "results" || room.mode === "chaos") return null;
  return rematchView(room, myPlayerId, now, lastOpponentName, lastOffer);
}
