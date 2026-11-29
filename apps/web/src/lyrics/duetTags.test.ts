/**
 * Duet needs parts. A song with no A:/B: tags (or with every chorus tagged AB)
 * is just two people singing the whole thing at once, so every song in the
 * catalog must give each singer real solo lines and must not always start
 * sections on the same voice.
 *
 * Run: npx tsx --test apps/web/src/lyrics/duetTags.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SONGS } from "@karaoke/shared";
import { parseLrc } from "./parseLrc.ts";
import { windowsForSeat } from "./duetParts.ts";

const SONGS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/songs");

/** At least this share of lines goes to one voice, not both. */
const MinSoloShare = 0.5;
/** Neither voice may carry more than this share of the solo lines. */
const MaxSeatShare = 0.6;

for (const song of SONGS) {
  test(`${song.id}: duet parts give each singer solo lines`, () => {
    const lines = parseLrc(readFileSync(path.join(SONGS_DIR, song.id, "lyrics.lrc"), "utf8"));
    assert.ok(lines.length > 0, "has lyrics");

    const a = lines.filter((l) => l.voice === "a").length;
    const b = lines.filter((l) => l.voice === "b").length;
    const solo = a + b;
    assert.ok(solo / lines.length >= MinSoloShare, `solo ${solo}/${lines.length} lines`);
    assert.ok(Math.max(a, b) / solo <= MaxSeatShare, `A ${a} vs B ${b}`);

    // B opens a section somewhere (a solo line right after a together line),
    // so the second singer is not always the one who answers.
    const bOpens = lines.some((l, i) => l.voice === "b" && lines[i - 1]?.voice === "both");
    assert.ok(bOpens, "B never opens a section");

    // Both seats get something to score over the duet clip.
    const clip = { startSec: song.duetClipStartSec, durationSec: song.duetClipDurationSec };
    for (const seat of ["a", "b"] as const) {
      const sung = windowsForSeat(lines, seat, clip).reduce((n, w) => n + (w.endSec - w.startSec), 0);
      assert.ok(sung > 20, `seat ${seat} sings ${sung.toFixed(1)}s`);
    }
  });
}
