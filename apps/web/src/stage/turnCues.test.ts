/**
 * Turn cues name the singer and agree with each other.
 *
 * Run: npx tsx --test apps/web/src/stage/turnCues.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoomState } from "@karaoke/shared";
import { panelTurns, rankedCopy } from "./turnCues.ts";

const room = (over: Partial<RoomState>): RoomState => ({
  code: "4142",
  mode: "ranked",
  players: [
    { id: "dina", displayName: "Dina", elo: 1000 },
    { id: "ryan", displayName: "Ryan", elo: 1000 },
  ],
  songId: "creep",
  status: "turnA",
  activeSingerId: "dina",
  playAtUnixMs: 1_000_000,
  playheadSec: 0,
  ...over,
});

test("the waiting player is told whose turn it is, never a bare 'wait'", () => {
  for (const status of ["countdown", "turnA", "swap", "turnB"] as const) {
    const activeSingerId = status === "swap" || status === "turnB" ? "ryan" : "dina";
    const r = room({ status, activeSingerId });
    const waiter = activeSingerId === "dina" ? "ryan" : "dina";
    const singer = activeSingerId === "dina" ? "Dina" : "Ryan";
    const copy = rankedCopy(r, waiter)!;
    assert.match(copy.badge, new RegExp(singer), `${status} badge`);
    assert.match(copy.guide!.title, new RegExp(singer), `${status} guide`);
    if (copy.veil) assert.equal(copy.veil.accent.startsWith(singer), true, `${status} veil`);
    if (copy.flash) assert.match(copy.flash.title, new RegExp(singer), `${status} flash`);
    for (const text of [copy.badge, copy.guide!.title, copy.flash?.title ?? "", copy.veil?.rest ?? ""]) {
      assert.doesNotMatch(text, /\bwait\b/i, `${status}: "${text}"`);
    }
  }
});

test("the singer hears it is their turn", () => {
  const turnA = rankedCopy(room({ status: "turnA" }), "dina")!;
  assert.equal(turnA.badge, "Your turn");
  assert.equal(turnA.flash?.title, "Your turn");
  assert.match(turnA.guide!.body, /Ryan listens/);
  assert.equal(turnA.go, "Sing now");

  const countdown = rankedCopy(room({ status: "countdown" }), "dina")!;
  assert.deepEqual(
    [countdown.veil?.accent, countdown.veil?.rest, countdown.veil?.mine],
    ["You", " sing first", true],
  );
});

test("the first singer's opponent knows they go next; after turn B, that they already sang", () => {
  assert.match(rankedCopy(room({ status: "turnA" }), "ryan")!.guide!.body, /You go next/);
  assert.match(
    rankedCopy(room({ status: "turnB", activeSingerId: "ryan" }), "dina")!.guide!.body,
    /You already sang/,
  );
  assert.equal(rankedCopy(room({ status: "turnA" }), "ryan")!.go, "Listen");
});

test("no ranked copy outside a ranked turn", () => {
  assert.equal(rankedCopy(room({ status: "lobby" }), "dina"), null);
  assert.equal(rankedCopy(room({ status: "results" }), "dina"), null);
  assert.equal(rankedCopy(room({ mode: "duet", status: "live" }), "dina"), null);
});

test("ranked panel chips follow the turn from each side", () => {
  assert.deepEqual(panelTurns(room({ status: "turnA" }), "dina", null), {
    you: { label: "Singing", live: true },
    them: { label: "Up next", live: false },
  });
  assert.deepEqual(panelTurns(room({ status: "turnA" }), "ryan", null), {
    you: { label: "Up next", live: false },
    them: { label: "Singing", live: true },
  });
  assert.deepEqual(panelTurns(room({ status: "swap", activeSingerId: "ryan" }), "dina", null), {
    you: { label: "Done", live: false },
    them: { label: "Up next", live: false },
  });
  assert.deepEqual(panelTurns(room({ status: "turnB", activeSingerId: "ryan" }), "ryan", null), {
    you: { label: "Singing", live: true },
    them: { label: "Done", live: false },
  });
  assert.deepEqual(panelTurns(room({ status: "results" }), "dina", null), { you: null, them: null });
});

test("duet panel chips follow the lyric part", () => {
  const duet = room({ mode: "duet", status: "live", activeSingerId: null });
  assert.deepEqual(panelTurns(duet, "dina", "a"), {
    you: { label: "Singing", live: true },
    them: { label: "Rest", live: false },
  });
  assert.deepEqual(panelTurns(duet, "ryan", "a"), {
    you: { label: "Rest", live: false },
    them: { label: "Singing", live: true },
  });
  assert.deepEqual(panelTurns(duet, "ryan", "both"), {
    you: { label: "Together", live: true },
    them: { label: "Together", live: true },
  });
  assert.equal(panelTurns(duet, "dina", null).you?.label, "Get ready");
});

test("a missing opponent name still reads as a sentence", () => {
  const r = room({ players: [{ id: "dina", displayName: "Dina", elo: 1000 }], activeSingerId: "dina" });
  assert.equal(rankedCopy(r, "ryan")!.badge, "Dina's turn");
  assert.equal(rankedCopy(r, "dina")!.guide!.body, "Sing this chorus. Your opponent listens.");
});
