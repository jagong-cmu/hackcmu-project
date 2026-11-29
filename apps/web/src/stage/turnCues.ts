/**
 * LANE A — who sings now, in words and on the score panels.
 *
 * Every turn cue on the stage (badge, countdown veil, flash, guide pill, the
 * chip on each score panel) reads from here, so they always agree and always
 * name the singer. "Your turn to wait" told the waiting player nothing about
 * whose turn it was; these say "Ryan's turn" instead.
 *
 * Pure (no React, no DOM) so the unit tests can pin the copy.
 */
import type { RoomState } from "@karaoke/shared";
import type { DuetVoiceCue } from "./StageContext.tsx";

/** The chip on one score panel. `live` lights it (that seat is singing now). */
export type PanelTurn = { label: string; live: boolean };

/** Countdown veil headline: `accent` is coloured (red for you, muted for them). */
export type VeilCopy = { accent: string; rest: string; mine: boolean; sub: string };

export type TurnCopy = {
  badge: string;
  /** The pill that stays up for the whole turn. */
  guide: { title: string; body: string } | null;
  /** The big flash when a turn starts. */
  flash: { title: string; sub: string } | null;
  /** The full-screen countdown before a turn. */
  veil: VeilCopy | null;
  /** Under "GO". */
  go: string;
};

/** What the clip opens on: the server flips first lyric vs chorus per match. */
export function clipPart(room: RoomState): string {
  return room.clipAnchor === "firstLyric" ? "opening" : "chorus";
}

function otherName(room: RoomState, myPlayerId: string | null): string {
  const name = room.players.find((p) => p.id !== myPlayerId)?.displayName?.trim();
  return name || "Your opponent";
}

/** "Ryan's", "Your opponent's". */
function possessive(name: string): string {
  return `${name}'s`;
}

function isMine(room: RoomState, myPlayerId: string | null): boolean {
  return Boolean(myPlayerId && room.activeSingerId === myPlayerId);
}

/** Ranked turn copy. Null outside a ranked match in progress. */
export function rankedCopy(room: RoomState, myPlayerId: string | null): TurnCopy | null {
  if (room.mode !== "ranked") return null;
  const mine = isMine(room, myPlayerId);
  const them = otherName(room, myPlayerId);
  const part = clipPart(room);
  const sing = `Sing this ${part}. ${them} listens.`;
  switch (room.status) {
    case "countdown":
      return {
        badge: mine ? "You sing first" : `${them} sings first`,
        guide: mine
          ? { title: "You sing first", body: sing }
          : { title: `${them} sings first`, body: "Stay quiet. You sing next." },
        flash: null,
        veil: mine
          ? { accent: "You", rest: " sing first", mine, sub: `${them} sings next.` }
          : { accent: them, rest: " sings first", mine, sub: "Stay quiet. You sing next." },
        go: mine ? "Sing now" : "Listen",
      };
    case "turnA":
    case "turnB": {
      const after = room.status === "turnA" ? "You go next." : "You already sang.";
      return {
        badge: mine ? "Your turn" : `${possessive(them)} turn`,
        guide: mine
          ? { title: "Your turn", body: sing }
          : { title: `${possessive(them)} turn`, body: `Listen. Don't sing. ${after}` },
        flash: mine
          ? { title: "Your turn", sub: sing }
          : { title: `${possessive(them)} turn`, sub: `Listen. Don't sing. ${after}` },
        veil: null,
        go: mine ? "Sing now" : "Listen",
      };
    }
    case "swap":
      return {
        badge: mine ? "You're next" : `${them} is next`,
        guide: mine
          ? { title: "You're next", body: `Same ${part}. Get ready.` }
          : { title: `${them} is next`, body: "You already sang. Stay quiet." },
        flash: null,
        veil: mine
          ? { accent: "Your turn", rest: " to sing", mine, sub: `${them} is done.` }
          : { accent: possessive(them), rest: " turn", mine, sub: "Stay quiet. You already sang." },
        go: mine ? "Sing now" : "Listen",
      };
    default:
      return null;
  }
}

/** Training (and solo previews): just you. */
export const SoloVeil: VeilCopy = {
  accent: "Your turn",
  rest: " to sing",
  mine: true,
  sub: "The track starts after the countdown.",
};

/** Duet pre-match veil: both of you sing. */
export const DuetVeil: VeilCopy = {
  accent: "Sing",
  rest: " together",
  mine: true,
  sub: "Your lines light up. Rest when the other voice sings.",
};

/**
 * The chips on the two score panels. Ranked follows the turn; Duet follows
 * the lyric part that is on now. Null when there is no turn to show.
 */
export function panelTurns(
  room: RoomState | null,
  myPlayerId: string | null,
  duetVoice: DuetVoiceCue | null,
): { you: PanelTurn | null; them: PanelTurn | null } {
  const none = { you: null, them: null };
  if (!room) return none;

  if (room.mode === "ranked") {
    const mine = isMine(room, myPlayerId);
    const pick = (active: PanelTurn, other: PanelTurn) =>
      mine ? { you: active, them: other } : { you: other, them: active };
    switch (room.status) {
      case "countdown":
        return pick({ label: "Sings first", live: false }, { label: "Sings second", live: false });
      case "turnA":
        return pick({ label: "Singing", live: true }, { label: "Up next", live: false });
      case "swap":
        return pick({ label: "Up next", live: false }, { label: "Done", live: false });
      case "turnB":
        return pick({ label: "Singing", live: true }, { label: "Done", live: false });
      default:
        return none;
    }
  }

  if (room.mode === "duet" && (room.status === "countdown" || room.status === "live")) {
    const mySeat =
      myPlayerId && room.players[0]?.id === myPlayerId
        ? "a"
        : myPlayerId && room.players[1]?.id === myPlayerId
          ? "b"
          : null;
    if (!mySeat) return none;
    const themSeat = mySeat === "a" ? "b" : "a";
    if (!duetVoice) {
      const ready = { label: "Get ready", live: false };
      return { you: ready, them: ready };
    }
    const chip = (seat: "a" | "b"): PanelTurn =>
      duetVoice === "both"
        ? { label: "Together", live: true }
        : duetVoice === seat
          ? { label: "Singing", live: true }
          : { label: "Rest", live: false };
    return { you: chip(mySeat), them: chip(themSeat) };
  }

  return none;
}
