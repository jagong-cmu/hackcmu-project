/**
 * LANE A — YOUR TURN / RYAN'S TURN (PRD §6.1).
 * Ranked names the singer (see turnCues.ts). Duet live follows the current
 * lyric part, not a swap beat.
 */
import type { RoomState } from "@karaoke/shared";
import type { DuetVoiceCue } from "./StageContext.tsx";
import { rankedCopy } from "./turnCues.ts";

export default function TurnBadge({
  room,
  myPlayerId,
  duetVoice,
}: {
  room: RoomState | null;
  myPlayerId: string | null;
  duetVoice?: DuetVoiceCue | null;
}) {
  if (!room) return null;
  if (room.mode === "chaos") {
    return <span className="badge them">LOUNGE</span>;
  }

  const singing = room.activeSingerId !== null && room.activeSingerId === myPlayerId;
  const seat = myPlayerId
    ? room.players[0]?.id === myPlayerId
      ? "a"
      : room.players[1]?.id === myPlayerId
        ? "b"
        : null
    : null;

  const duetLive = room.mode === "duet" && (room.status === "live" || room.status === "countdown");
  const duetMine =
    duetLive &&
    duetVoice != null &&
    duetVoice !== "rest" &&
    (duetVoice === "both" || duetVoice === seat);

  const label = (() => {
    if (room.mode === "duet") {
      switch (room.status) {
        case "lobby":
          return "LOBBY";
        case "countdown":
        case "live":
          if (!duetVoice && room.status === "countdown") return "GET READY";
          if (duetVoice === "both") return "TOGETHER";
          if (duetVoice === "rest" || !duetVoice) return "REST";
          if (duetVoice === seat) return "YOUR LINE";
          {
            const name = room.players.find((p) => p.id !== myPlayerId)?.displayName?.trim();
            return name ? `${name.toUpperCase()}'S LINE` : "THEIR LINE";
          }
        case "results":
          return "RESULTS";
        default:
          return "DUET";
      }
    }
    const ranked = rankedCopy(room, myPlayerId);
    if (ranked) return ranked.badge.toUpperCase();
    switch (room.status) {
      case "lobby":
        return "LOBBY";
      case "countdown":
        return singing ? "YOU'RE UP" : "THEY'RE UP";
      case "turnA":
      case "turnB":
        return singing ? "YOUR TURN" : "THEIR TURN";
      case "swap":
        return "SWAP";
      case "live":
        return "SING TOGETHER";
      case "results":
        return "RESULTS";
    }
  })();

  const active =
    (singing && (room.status === "turnA" || room.status === "turnB" || room.status === "countdown" || room.status === "swap")) ||
    (room.mode === "duet" && room.status === "live" && duetMine);
  const together = room.mode === "duet" && room.status === "live" && duetVoice === "both";
  return (
    <span className={together ? "badge together" : active ? "badge you" : "badge them"} title={label}>
      {label}
    </span>
  );
}
