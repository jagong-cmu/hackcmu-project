import { PitchDetector } from "pitchy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { singWindow, songById, type MelodyFile, type RoomState } from "@karaoke/shared";
import { useMatchMomentCapture } from "../results/useMatchMoment.ts";
import { LyricsOverlay } from "../lyrics/LyricsOverlay.tsx";
import { cueAt, duetSeat, singingNow, windowsForSeat } from "../lyrics/duetParts.ts";
import { parseLrc } from "../lyrics/parseLrc.ts";
import { inLeadIn, melodyFrom, singFromOf } from "../lyrics/leadIn.ts";
import { ResultsModal, ScoringWait } from "../results/ResultsModal.tsx";
import { HitCallout } from "../scoring/HitCallout.tsx";
import { gradeLive } from "../scoring/hitGrade.ts";
import { PitchMeter } from "../scoring/PitchMeter.tsx";
import type { ScoreBits } from "../scoring/ScoreBars.tsx";
import { resetStageHud, setStageHud } from "./stageHud.ts";
import { loadSongPack } from "../scoring/catalog.ts";
import { isMusicOnly, PITCH_FFT } from "../scoring/cancelPlayback.ts";
import { scoreContour, type PitchFrame } from "../scoring/scoreClip.ts";
import { PitchLock } from "../scoring/pitchLock.ts";
import { pitchAnalyser, rmsOf } from "../scoring/pitchGuide.ts";
import { postTurnScore, ScoreRefused } from "../scoring/postScore.ts";
import { getClientId, getDisplayName } from "../home/identity.ts";
import { sharedAudioContext, unlockSharedAudio } from "../media/audioContext.ts";
import { InstrumentalVolume } from "../media/levels.ts";
import { useStage } from "./StageContext.tsx";
import { useRoom, type ClockPlay } from "../rooms/RoomProvider.tsx";
import { playheadFromClock } from "./useSharedClock.ts";
import { useRematchView } from "./useRematchView.ts";
import { isScoringClip, shouldStartTake, takeKey } from "./takeKey.ts";
import { useVoiceProfile } from "../auth/AuthProvider.tsx";

/** pitch:live send gap: 20/s, the server's per-socket relay cap. */
const PitchLiveMinGapMs = 50;

/** Same song-time on both laptops. Never follow a local <audio> that hasn't sought yet. */
function displayPlayhead(
  clockPlay: ClockPlay | null,
  room: RoomState | null,
  audio: HTMLAudioElement | null | undefined,
): number {
  const fromClock = playheadFromClock(clockPlay);
  if (fromClock != null) return fromClock;
  if (room?.playAtUnixMs != null && room.songId) {
    // The server's window (anchor − lead-in) rides on room state.
    if (room.clipStartSec != null && room.clipDurationSec) {
      const t = playheadFromClock({
        songId: room.songId,
        startSec: room.clipStartSec,
        durationSec: room.clipDurationSec,
        playAtUnixMs: room.playAtUnixMs,
      });
      if (t != null) return t;
    }
    const song = songById(room.songId);
    if (song) {
      const together = room.mode === "duet" || room.mode === "chaos";
      const startSec = together ? song.duetClipStartSec : song.clipStartSec;
      const durationSec =
        room.mode === "duet"
          ? song.duetClipDurationSec
          : room.mode === "chaos"
            ? song.chaosDurationSec
            : song.clipDurationSec;
      const t = playheadFromClock({
        songId: room.songId,
        startSec,
        durationSec,
        playAtUnixMs: room.playAtUnixMs,
      });
      if (t != null) return t;
    }
  }
  return audio?.currentTime ?? 0;
}

/** The current match clip with its lead-in, from clock:play or else room state. */
function clipOf(
  clockPlay: ClockPlay | null,
  room: RoomState | null,
): { startSec: number; durationSec: number; leadInSec: number } | null {
  if (clockPlay) {
    return {
      startSec: clockPlay.startSec,
      durationSec: clockPlay.durationSec,
      leadInSec: clockPlay.leadInSec ?? room?.clipLeadInSec ?? 0,
    };
  }
  if (room?.clipStartSec != null && room.clipDurationSec) {
    return {
      startSec: room.clipStartSec,
      durationSec: room.clipDurationSec,
      leadInSec: room.clipLeadInSec ?? 0,
    };
  }
  return null;
}

export function StageLyrics() {
  const { audioRef, room, myPlayerId, reportDuetVoice, micStream } = useStage();
  const { clockPlay } = useRoom();
  const [lrc, setLrc] = useState("");
  const [lrcFailed, setLrcFailed] = useState(false);
  const [t, setT] = useState(0);
  const running =
    room?.status === "countdown" ||
    room?.status === "turnA" ||
    room?.status === "turnB" ||
    room?.status === "swap" ||
    room?.status === "live";
  const lines = useMemo(() => parseLrc(lrc), [lrc]);
  const duetOn = room?.mode === "duet" && running;
  const song = room?.songId ? songById(room.songId) : undefined;
  const clockPlayRef = useRef(clockPlay);
  const roomRef = useRef(room);
  clockPlayRef.current = clockPlay;
  roomRef.current = room;
  const singing =
    room?.status === "turnA" || room?.status === "turnB" || room?.status === "live";
  const recording =
    room?.status === "countdown" ||
    room?.status === "turnA" ||
    room?.status === "turnB" ||
    room?.status === "swap" ||
    room?.status === "live";
  const clip = clipOf(clockPlay, room ?? null);
  const windowSec =
    clip?.durationSec ??
    (room?.mode === "duet" ? song?.duetClipDurationSec : song?.clipDurationSec);
  // Ranked/Duet open on an instrumental lead-in before the anchor line.
  const singFromSec = room?.mode === "chaos" ? null : singFromOf(clip);
  useMatchMomentCapture({
    // matchId, not playAtUnixMs: the server re-arms playAt for turn B (which
    // restarted the video and lost turn A) and clears it on results (an empty
    // key skipped `settle`, so the video never finished: "Finishing video…").
    matchKey:
      room?.matchId != null && room.songId ? `${room.code}:${room.songId}:${room.matchId}` : "",
    singing: Boolean(singing && room?.mode !== "chaos"),
    recording: Boolean(recording && room?.mode !== "chaos"),
    windowMs: (windowSec ?? 20) * 1000,
    micStream,
    settle: room?.status === "results",
    reset: !room || room.status === "lobby" || room.mode === "chaos",
  });

  useEffect(() => {
    const id = room?.songId;
    if (!id) {
      setLrc("");
      setLrcFailed(false);
      return;
    }
    let cancelled = false;
    // A rematch picks a new song: never show the last song's lines meanwhile.
    setLrc("");
    setLrcFailed(false);
    void loadSongPack(id)
      .then((pack) => {
        if (!cancelled) setLrc(pack.lrc);
      })
      .catch(() => {
        if (!cancelled) setLrcFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [room?.songId]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = () => {
      setT(displayPlayhead(clockPlayRef.current, roomRef.current, audioRef.current));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [audioRef, running]);

  useEffect(() => {
    if (!duetOn) {
      reportDuetVoice(null);
      return;
    }
    // Nobody's line is live during the lead-in, even if it overlaps one.
    reportDuetVoice(inLeadIn(t, singFromSec) ? "rest" : cueAt(lines, t).voice);
  }, [duetOn, lines, t, singFromSec, reportDuetVoice]);

  if (!room?.songId) {
    return (
      <div className="lyrics">
        <p className="lyrics-now">{room?.mode === "chaos" ? "Next song starting…" : "·"}</p>
      </div>
    );
  }
  if (!lrc) {
    return (
      <div className="lyrics">
        <p className="lyrics-now">{lrcFailed ? "Lyrics unavailable" : "Loading lyrics…"}</p>
      </div>
    );
  }
  return (
    <LyricsOverlay
      lrc={lines}
      currentTime={t}
      singFromSec={running ? singFromSec : null}
      duet={
        duetOn && room
          ? {
              seat: duetSeat(room.players, myPlayerId),
              nameA: room.players[0]?.displayName ?? "A",
              nameB: room.players[1]?.displayName ?? "B",
            }
          : null
      }
    />
  );
}

export function StagePitch() {
  const { audioRef, micStream, room, myPlayerId, duetVoice } = useStage();
  const { clockPlay, livePitches, emitPitchLive, scores, matchOver } = useRoom();
  const [melody, setMelody] = useState<MelodyFile | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [liveHz, setLiveHz] = useState<number | null>(null);
  const [liveClarity, setLiveClarity] = useState(0);
  const [liveRms, setLiveRms] = useState(0);
  const [mineLive, setMineLive] = useState<ScoreBits | null>(null);
  const [myLock, setMyLock] = useState<number | null>(null);
  const [themLock, setThemLock] = useState<number | null>(null);
  const myLockRef = useRef(new PitchLock());
  const themLockRef = useRef(new PitchLock());
  /** The guide melody (lead-in silenced) the lock is judged against. */
  const guideRef = useRef<MelodyFile | null>(null);
  // Display-only: seeds the pitch line's octave for *your* voice. Not scoring.
  const voiceProfile = useVoiceProfile();
  const lrcRef = useRef("");
  const framesRef = useRef<PitchFrame[]>([]);
  const singingRef = useRef(false);
  const postedRef = useRef(false);
  /** The clip the current take belongs to, and its match (echoed in the score POST). */
  const takesRef = useRef<Set<string>>(new Set());
  const matchIdRef = useRef<number | null>(null);
  const postingRef = useRef(false);
  const scoringRef = useRef(false);
  const meterRef = useRef(false);
  const emitRef = useRef(emitPitchLive);
  const lastEmitRef = useRef(0);
  const lastScoreAtRef = useRef(0);
  const runningRef = useRef<ScoreBits | null>(null);
  const clipWindowRef = useRef<{
    startSec: number;
    durationSec: number;
    leadInSec: number;
  } | null>(null);
  const melodyRef = useRef(melody);
  const roomRef = useRef(room);
  const myPlayerIdRef = useRef(myPlayerId);
  const clockPlayRef = useRef(clockPlay);
  const seat = room ? duetSeat(room.players, myPlayerId) : null;
  const scoring = isScoringClip(room, myPlayerId);
  const mine =
    room?.mode === "duet" ? singingNow(duetVoice, seat).me : scoring;
  scoringRef.current = scoring;
  meterRef.current = mine;
  emitRef.current = emitPitchLive;
  melodyRef.current = melody;
  roomRef.current = room;
  myPlayerIdRef.current = myPlayerId;
  clockPlayRef.current = clockPlay;
  if (clockPlay) clipWindowRef.current = clipOf(clockPlay, room ?? null);

  const refreshRunning = (t: number) => {
    if (!singingRef.current || postedRef.current) return;
    if (t - lastScoreAtRef.current < 0.12) return;
    lastScoreAtRef.current = t;
    const mel = melodyRef.current;
    const clip = clipWindowRef.current;
    const r = roomRef.current;
    if (!mel || !clip || !r) return;
    // Score from the anchor line on. The lead-in is never sung or scored.
    const sing = singWindow(clip);
    if (t < sing.startSec) return;
    const elapsed = Math.max(0.25, t - sing.startSec);
    const soFar = { startSec: sing.startSec, durationSec: elapsed };
    const duetSeatNow = duetSeat(r.players, myPlayerIdRef.current);
    const windows =
      r.mode === "duet" && duetSeatNow
        ? windowsForSeat(parseLrc(lrcRef.current), duetSeatNow, soFar)
        : undefined;
    const dsp = scoreContour(framesRef.current, mel, soFar, windows);
    if (dsp.silence) return;
    const next = { pitch: dsp.pitch, tone: dsp.tone, overall: dsp.overall };
    runningRef.current = next;
    setMineLive(next);
  };

  const flushScore = () => {
    const r = roomRef.current;
    const mel = melodyRef.current;
    const clip = clipWindowRef.current;
    if (!r || !mel || !clip || postedRef.current || postingRef.current || !singingRef.current) return;
    singingRef.current = false;
    postingRef.current = true;
    const duetSeatNow = duetSeat(r.players, myPlayerIdRef.current);
    // Lead-in excluded: melody coverage only counts notes from the anchor on.
    const sing = singWindow(clip);
    const windows =
      r.mode === "duet" && duetSeatNow
        ? windowsForSeat(parseLrc(lrcRef.current), duetSeatNow, sing)
        : undefined;
    const dsp = scoreContour(framesRef.current, mel, sing, windows);
    if (!dsp.silence) {
      const next = { pitch: dsp.pitch, tone: dsp.tone, overall: dsp.overall };
      runningRef.current = next;
      setMineLive(next);
    }
    void postTurnScore(r.code, {
      clientId: getClientId(),
      displayName: getDisplayName() || "Singer",
      score: dsp,
      matchId: matchIdRef.current,
      mode: r.mode,
      songId: r.songId ?? undefined,
      lyrics: lrcRef.current.slice(0, 600),
    })
      .then(() => {
        postedRef.current = true;
      })
      .catch((err) => {
        postingRef.current = false;
        if (err instanceof ScoreRefused && err.final) {
          // Settled, over, or already recorded: never re-post this clip.
          postedRef.current = true;
          return;
        }
        // Network error or TURN_NOT_ENDED (clock skew): flush again shortly.
        // The pause keeps the per-frame past-clip check from hammering the route.
        if (err instanceof ScoreRefused) {
          window.setTimeout(() => {
            if (!postedRef.current) singingRef.current = true;
          }, 1000);
          return;
        }
        singingRef.current = true;
      });
  };
  const flushRef = useRef(flushScore);
  flushRef.current = flushScore;
  const refreshRef = useRef(refreshRunning);
  refreshRef.current = refreshRunning;

  useEffect(() => {
    const id = room?.songId;
    // A rematch picks a new song: never draw (or score against) the last
    // song's melody while the new pack loads.
    setMelody(null);
    lrcRef.current = "";
    if (!id) return;
    let cancelled = false;
    void loadSongPack(id)
      .then((pack) => {
        if (cancelled) return;
        setMelody(pack.melody);
        lrcRef.current = pack.lrc;
      })
      .catch(() => {
        if (cancelled) return;
        setMelody(null);
      });
    return () => {
      cancelled = true;
    };
  }, [room?.songId]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let raf = 0;
    const tick = () => {
      const shown = displayPlayhead(clockPlayRef.current, roomRef.current, audio);
      setPlayhead(shown);
      const clip = clipWindowRef.current;
      const heard = audio.currentTime;
      const pastClip = (t: number) =>
        Boolean(clip && t >= clip.startSec + clip.durationSec - 0.05);
      if (singingRef.current && !postedRef.current && (pastClip(heard) || pastClip(shown))) {
        flushRef.current();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [audioRef]);

  useEffect(() => {
    if (!micStream) return;
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = InstrumentalVolume;
    const raw = micStream.getAudioTracks()[0];
    if (!raw) return;
    // Clone so WebRTC encoding cannot starve the pitch analyser.
    const clone = raw.clone();
    const dspStream = new MediaStream([clone]);
    const ctx = sharedAudioContext();
    void unlockSharedAudio();
    const src = ctx.createMediaStreamSource(dspStream);
    const analyser = pitchAnalyser(ctx, src, PITCH_FFT);
    const buf = new Float32Array(PITCH_FFT);
    const silentRef = new Float32Array(PITCH_FFT);
    const detector = PitchDetector.forFloat32Array(PITCH_FFT);
    let raf = 0;
    const publish = (hz: number | null, clarity: number, rms: number) => {
      setLiveHz(hz);
      setLiveClarity(clarity);
      setLiveRms(rms);
      const now = performance.now();
      // Time-based, not per frame: the server relays at most 20/s per socket,
      // and a 40ms gate sent ~24/s on 120/144Hz displays (excess dropped).
      if (now - lastEmitRef.current < PitchLiveMinGapMs) return;
      lastEmitRef.current = now;
      const run = runningRef.current;
      emitRef.current({
        hz,
        clarity,
        rms,
        pitch: run?.pitch,
        tone: run?.tone,
        overall: run?.overall,
      });
    };
    const tick = () => {
      const t = audio.currentTime;
      analyser.getFloatTimeDomainData(buf);
      // LiveKit already runs AEC. A second speaker-cancel pass was eating
      // vocals and posting "We couldn't hear you."
      const musicOnly = isMusicOnly(buf, buf, silentRef);
      const rms = rmsOf(buf);
      const tracking = scoringRef.current || singingRef.current;
      if (!tracking) {
        raf = requestAnimationFrame(tick);
        return;
      }
      if (musicOnly) {
        if (singingRef.current) {
          framesRef.current.push({ timeSec: t, hz: null, clarity: 0 });
        }
        refreshRef.current(t);
        if (meterRef.current) {
          publish(null, 0, 0);
          setMyLock(myLockRef.current.push(guideRef.current, t, null, 0));
        }
      } else {
        const [yinHz, yinClarity] = detector.findPitch(buf, ctx.sampleRate);
        const hz = Number.isFinite(yinHz) && yinHz > 0 ? yinHz : null;
        const clarity = yinClarity;
        const forScore = clarity >= 0.4 && hz != null && hz >= 55 && hz <= 1200 && rms >= 0.008;
        if (singingRef.current) {
          framesRef.current.push({ timeSec: t, hz: forScore ? hz : null, clarity });
        }
        refreshRef.current(t);
        if (meterRef.current) {
          publish(hz, clarity, rms);
          // Same frame the score reads: gated by the score's own rules.
          setMyLock(myLockRef.current.push(guideRef.current, t, forScore ? hz : null, clarity));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      src.disconnect();
      clone.stop();
    };
  }, [micStream, audioRef]);

  useEffect(() => {
    if (!room || singingRef.current) return;
    // One take per clip: a room update that lands while this clip's score is
    // in flight (or paused after a refusal) must not restart it. The key is
    // matchId + seat + status, not playAt (differs per server instance).
    const take = takeKey(room, myPlayerId);
    if (!shouldStartTake(take, takesRef.current)) return;
    takesRef.current.add(take);
    matchIdRef.current = room.matchId ?? null;
    framesRef.current = [];
    postedRef.current = false;
    singingRef.current = true;
    postingRef.current = false;
    lastScoreAtRef.current = 0;
    runningRef.current = null;
    setMineLive(null);
    myLockRef.current.reset();
    setMyLock(null);
  }, [room, myPlayerId]);

  useEffect(() => {
    if (!room || !melody || !myPlayerId) return;
    if (isScoringClip(room, myPlayerId)) return;
    flushRef.current();
  }, [room, melody, myPlayerId]);

  useEffect(() => {
    return () => {
      flushRef.current();
    };
  }, []);

  const opponent = room?.players.find((p) => p.id !== myPlayerId);
  const singerId = room?.activeSingerId ?? null;
  const singerLive =
    singerId && singerId !== myPlayerId ? livePitches[singerId] : undefined;
  const remote = opponent ? livePitches[opponent.id] : undefined;
  const watchLive = singerLive ?? remote;
  const shownHz = mine ? liveHz : (watchLive?.hz ?? null);
  const shownClarity = mine ? liveClarity : (watchLive?.clarity ?? 0);
  const shownRms = mine ? liveRms : (watchLive?.rms ?? 0);
  const themLive = remote;
  const rankedHidden =
    room?.mode === "ranked" && room.status !== "results" && !matchOver;
  const youCard: ScoreBits | null =
    (myPlayerId ? scores[myPlayerId] : undefined) ?? mineLive;
  const themCard: ScoreBits | null = rankedHidden
    ? null
    : ((opponent ? scores[opponent.id] : undefined) ??
      (themLive && themLive.overall != null
        ? {
            pitch: themLive.pitch ?? 0,
            tone: themLive.tone ?? 0,
            overall: themLive.overall,
          }
        : null));
  const showHud =
    room?.mode === "ranked" || room?.mode === "duet"
      ? room.status === "turnA" ||
        room.status === "turnB" ||
        room.status === "swap" ||
        room.status === "live"
      : false;
  // Lead-in: hide the notes before the anchor line (a chorus start overlaps
  // the previous line's tail); the anchor's notes still scroll in ahead of it.
  const singFrom = room?.mode === "chaos" ? null : singFromOf(clipOf(clockPlay, room ?? null));
  const guideMelody = useMemo(
    () => (melody ? melodyFrom(melody, singFrom) : null),
    [melody, singFrom],
  );
  guideRef.current = guideMelody;

  // The other singer's lock, from their pitch:live stream at the shared playhead.
  useEffect(() => {
    if (!watchLive || mine) return;
    const t = displayPlayhead(clockPlayRef.current, roomRef.current, audioRef.current);
    const heard = watchLive.rms >= 0.008 ? watchLive.hz : null;
    setThemLock(themLockRef.current.push(guideMelody, t, heard, watchLive.clarity));
  }, [watchLive, mine, guideMelody, audioRef]);
  const calloutGrade = gradeLive(guideMelody, playhead, shownHz);

  // Display-only combo per side, counted by the lane while that side's voice is on it.
  const laneSide = mine ? "you" : "them";
  const [combo, setCombo] = useState({ you: 0, them: 0 });
  const onCombo = useCallback(
    (n: number) => setCombo((c) => (c[laneSide] === n ? c : { ...c, [laneSide]: n })),
    [laneSide],
  );
  useEffect(() => {
    setStageHud({ you: youCard, them: themCard, laneSide, combo, lock: { you: myLock, them: themLock } });
  });
  useEffect(() => {
    setCombo({ you: 0, them: 0 });
    myLockRef.current.reset();
    themLockRef.current.reset();
    setMyLock(null);
    setThemLock(null);
    return resetStageHud;
  }, [room?.matchId, room?.songId]);

  return (
    <div className="pitch-stage">
      <PitchMeter
        melody={guideMelody}
        playheadSec={playhead}
        liveHz={shownHz}
        liveClarity={shownClarity}
        liveRms={shownRms}
        voiceProfile={mine ? voiceProfile : null}
        onCombo={onCombo}
      />
      {showHud ? <HitCallout grade={calloutGrade} /> : null}
    </div>
  );
}

export function StageResults() {
  const navigate = useNavigate();
  const { room, myPlayerId } = useStage();
  const { matchOver, scores, roomLeave, rematchRequest, rematchCancel } = useRoom();
  const rematch = useRematchView(room, myPlayerId);
  // Keep the opponent's name for the results card/video after they leave.
  const lastOpponentRef = useRef<string | undefined>(undefined);
  const seatedOpponent = room?.players.find((p) => p.id !== myPlayerId)?.displayName;
  if (seatedOpponent) lastOpponentRef.current = seatedOpponent;
  if (!room || !myPlayerId) return null;
  // A result for an earlier match (a rematch has started since) is never this one's.
  const current =
    matchOver &&
    (matchOver.matchId == null || room.matchId == null || matchOver.matchId === room.matchId)
      ? matchOver
      : null;
  if (room.status === "results" && !current) return <ScoringWait />;
  if (!current || room.status !== "results") return null;

  const you = scores[myPlayerId] ?? current.scores[myPlayerId];
  const opponent = room.players.find((p) => p.id !== myPlayerId);
  const oppCard = opponent
    ? (scores[opponent.id] ?? current.scores[opponent.id] ?? null)
    : null;
  if (!you) return <ScoringWait />;

  const shared =
    room.mode === "duet" && oppCard
      ? Math.round((you.overall + oppCard.overall) / 2)
      : null;
  // Private (code) rooms are friendly: same match, no ELO either way.
  const friendly = room.mode === "ranked" && room.rated === false;
  // eloDelta is seat A's. The server names seat A (`seatAId`): room.players
  // can be reordered by a results-phase reconnect, so it is only a fallback.
  const seatAId = current.seatAId ?? room.players[0]?.id;
  const myDelta =
    room.mode === "ranked" && !friendly
      ? seatAId === myPlayerId
        ? current.eloDelta
        : -current.eloDelta
      : null;
  // Duet has no winner, even when the server names the partner who stayed.
  const rankedWinner =
    room.mode === "ranked" ? (current.winnerId ?? "draw") : null;
  const song = room.songId ? songById(room.songId) : undefined;

  return (
    <ResultsModal
      you={you}
      youName="You"
      opponent={oppCard}
      opponentName={opponent?.displayName ?? lastOpponentRef.current ?? "Them"}
      shareName={room.players.find((p) => p.id === myPlayerId)?.displayName}
      forfeit={Boolean(current.forfeit)}
      opponentLeft={!opponent && Boolean(lastOpponentRef.current)}
      revealOpponent
      winnerId={rankedWinner}
      youId={myPlayerId}
      opponentId={opponent?.id}
      eloDelta={myDelta}
      unrated={friendly}
      shared={shared}
      songTitle={song?.title}
      songArtist={song?.artist}
      onHome={() => {
        roomLeave();
        navigate("/");
      }}
      onPickSong={() => {
        roomLeave();
        navigate(`/play/${room.mode}`);
      }}
      rematch={rematch}
      onRematch={rematch?.kind === "unavailable" ? undefined : rematchRequest}
      onRematchCancel={rematchCancel}
    />
  );
}
