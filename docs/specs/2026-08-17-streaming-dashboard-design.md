# Streaming dashboard — design

**Date:** 2026-08-17
**Status:** approved for planning
**Scope:** a new, separate project. Does not modify QuranStream.

## Why

QuranStream currently renders and encodes every frame in real time, 24/7, to
push a livestream to YouTube. On the VPS this runs at ~7.5fps against a 30fps
target, which YouTube reports as a "médiocre" feed. The content is not live —
it is a fixed catalogue of chapters that never changes once recorded — so
paying a real-time render+encode cost forever buys nothing.

Splitting the two concerns:

- **QuranStream** becomes a recorder. It renders chapters to MP4 files, with
  word highlighting already burned in. This already works today.
- **This project** becomes a broadcaster. It takes finished MP4s and loops them
  to YouTube's RTMP ingest, with no rendering and no re-encoding.

Streaming pre-recorded files with `-c copy` is a remux, not an encode. The CPU
cost is close to zero, which is the entire point of the split.

## Non-goals

- Rendering, drawing, or encoding video. This project never does any of these.
- Serving HLS/WebRTC/RTSP to viewers. YouTube is the only destination.
- Multi-tenant use. One operator, one broadcast.
- Editing or trimming uploaded files.
- Automatic upload from the recorder. Uploads are manual (see "Rejected
  alternatives").

## Architecture

A single Node process, no framework, no database — matching QuranStream's own
stack (plain `node:http` + React/Vite, JSON files on disk for state).

```
┌────────────────┐    manual upload     ┌──────────────────────────────┐
│  QuranStream   │  ───────────────▶    │  Streaming dashboard (VPS)   │
│  (desktop      │   chunked HTTP       │                              │
│   recorder)    │                      │  ┌────────────────────────┐  │
└────────────────┘                      │  │ uploads/  *.mp4        │  │
                                        │  ├────────────────────────┤  │
                                        │  │ playlist.json          │  │
                                        │  └────────────────────────┘  │
                                        │             │                │
                                        │             ▼                │
                                        │   concat list → 1× ffmpeg    │
                                        └─────────────┬────────────────┘
                                                      │ RTMP
                                                      ▼
                                                  YouTube
```

### Components

**Upload store** (`uploads.ts`)
Owns the uploads directory. Accepts chunked writes, validates finished files,
lists and deletes them. Knows nothing about playlists or streaming.

**Playlist** (`playlist.ts`)
An ordered list of filenames in `playlist.json`. Add, remove, reorder. Knows
nothing about FFmpeg. A file may appear more than once.

**Broadcaster** (`broadcast.ts`)
Owns exactly one FFmpeg child process. `start()` generates a concat list from
the playlist and spawns FFmpeg; `stop()` kills it; `status()` reports whether
it is alive and what it is playing. Restarts on unexpected exit.

**HTTP routes** (`routes/`)
Thin. Validate input, call the module, return JSON. Same shape as
QuranStream's existing routes.

**Dashboard UI** (`src/`)
React + Vite. Upload with progress, playlist reordering, start/stop, status.

## Data flow

### Upload

Large files (multi-GB) over a single POST is the most likely failure in the
whole system — a proxy timeout or dropped connection at 90% loses everything,
with no way to resume. So uploads are chunked and resumable:

1. `POST /api/uploads` with `{filename, size}` → returns an upload id.
2. `PUT /api/uploads/:id?offset=N` with a chunk of bytes, appended at N.
   Repeated until complete. Client may query current offset and resume.
3. On the final chunk, the server validates with `ffprobe` and promotes
   `<name>.part` → `<name>.mp4`.

Writing to `.part` and renaming on completion mirrors what `record.ts` already
does, and means a crashed or abandoned upload can never be mistaken for a
usable file.

**Validation on completion.** `ffprobe` reads codec, resolution, framerate and
pixel format. The first successfully uploaded file establishes the expected
parameters, stored in `uploads.json` beside the files — they describe the
uploads, not the playlist, and the playlist module stays ignorant of codecs.
Every later upload must match, or it is rejected and the `.part` file deleted.

This guard exists because `-c copy` concatenation requires uniform inputs. A
mismatched file does not fail loudly — it produces timestamp discontinuities
that YouTube reports as an unstable feed, which is the exact symptom this
project was built to escape. Since every file comes from one recorder with
fixed presets, matching is the normal case and rejection means something is
genuinely wrong.

**Disk guard.** Reject an upload that would leave less than 5 GB free. The VPS
has a finite disk and a full one corrupts the running broadcast. Same instinct
as QuranStream's `checkCapacity`, different resource.

### Streaming

`start` writes `concat.txt` listing playlist files in order, then spawns:

```
ffmpeg -re -stream_loop -1 -f concat -safe 0 -i concat.txt \
       -c copy -f flv <rtmp-url>
```

- `-re` paces output at real time; without it FFmpeg pushes as fast as it can
  and YouTube rejects the feed.
- `-stream_loop -1` repeats the whole playlist forever.
- `-c copy` remuxes without re-encoding. This is where the CPU saving comes
  from.

The concat list is generated at `start` only. Changing the playlist while live
has no effect until the next start — matching how QuranStream's stream config
already behaves, and for the same reason: regenerating mid-broadcast would drop
the RTMP session.

**Known risk to verify first.** `-stream_loop -1` with the concat demuxer and
`-c copy` must keep output timestamps advancing monotonically across the loop
boundary. If they reset to zero each cycle, YouTube sees a discontinuity every
time the playlist repeats — the same class of unstable-feed symptom this
project exists to escape, just on a longer period. This is the highest-risk
assumption in the design and the first thing implementation should prove, using
the local RTMP sink and a two-short-file playlist so a full cycle takes seconds
rather than hours. If timestamps do reset, the fallbacks are, in order of
preference: `-fflags +genpts`, an explicit `setts` filter, or re-encoding only
the video timestamps while still copying the streams.

### Supervision

One watchdog: is the FFmpeg process alive? If it exits unexpectedly while the
operator has asked for a stream, restart it, with backoff, and count the
restart in the status.

This is deliberately simpler than QuranStream's supervisor, which needs three
watchdogs (browser stall, A/V drift, encoder stall) because it has a live
renderer that can desync from audio. Here there is no renderer and audio is
inside the file, so there is nothing to desync. Frame counters, A/V sync
tracking and filler frames are all unnecessary.

## Error handling

| Failure | Behaviour |
|---|---|
| Upload interrupted | `.part` survives; client resumes from current offset. |
| Upload fails validation | Rejected with the mismatch named; `.part` deleted. |
| Disk nearly full | Upload refused before it starts, with free space reported. |
| Start with empty playlist | 400, no process spawned. |
| Start with a missing file | 400 naming the file; playlist references a deleted upload. |
| FFmpeg exits unexpectedly | Restart with backoff; surfaced as a restart count. |
| FFmpeg cannot reach YouTube | Stderr captured and shown; restart with backoff. |
| Delete a file that is in the playlist | Refused while streaming; warned otherwise. |

## Security

- Every mutating route requires a token, compared with `timingSafeEqual`, the
  same guard QuranStream uses on its control routes.
- The stream key is read from server-side env only. It is never accepted in a
  request and never returned in one — the UI is told whether a key exists,
  never what it is.
- Uploaded filenames are sanitised and resolved inside the uploads directory,
  with a containment check, matching `resolveRecording` in QuranStream.
- Only `.mp4` is accepted.

## Testing

Each piece gets the smallest check that fails if the logic breaks:

- **Chunked upload**: write a file in three chunks out of one request each,
  assert the result is byte-identical to the source, and that resuming from a
  partial offset produces the same result.
- **Validation**: a file whose parameters differ from the established set is
  rejected; a matching one is accepted.
- **Playlist**: reorder and remove produce the expected order; a duplicate
  entry survives a round trip.
- **Concat list**: generated file lists playlist entries in order, with paths
  escaped correctly.
- **Disk guard**: an upload larger than free-space-minus-reserve is refused.

Streaming itself is verified by hand against YouTube — an automated test of a
24/7 RTMP push is not worth its cost. A local RTMP sink (QuranStream already
has `scripts/rtmp-sink.mjs`) covers the spawn-and-connect path.

## Deployment

Docker, on the VPS, beside the existing stack. A named volume for uploads, so
replacing the container never discards recordings. `restart: unless-stopped`
covers process death at the container level; the internal watchdog covers
FFmpeg death inside a healthy container.

FFmpeg must be present in the image. No browser, no Skia, no rendering
dependencies — the image is small.

## Rejected alternatives

**MediaMTX.** It is a media server for ingesting and republishing streams to
many protocols and clients. This project pushes one feed to one destination, so
MediaMTX would serve only as a process supervisor for an FFmpeg command still
written by hand — a whole media server to get restarts that `restart:
unless-stopped` plus a few lines already provide. Worth revisiting only if
serving HLS or WebRTC previews from the same feed becomes a requirement.

**Re-encoding on upload to guarantee uniformity.** Every file comes from one
recorder with fixed presets, so they are uniform by construction. `ffprobe`
validation catches the exception at a fraction of the cost, and re-encoding
would reintroduce exactly the CPU expense this split removes.

**Automatic push from the recorder.** Manual upload keeps the two projects
share-nothing: no API contract, no auth between them, no coupling. The recorder
does not need to know this project exists. Adding a push later is easy
precisely because the upload endpoint already exists.

**Streaming directly from QuranStream without a separate project.** Possible,
but it leaves a recorder and a broadcaster tangled in one codebase, which is
the situation being escaped. Separation is the point.

## Sequencing

This project is built and proven working **before** streaming is removed from
QuranStream. Gutting the existing pipeline first would leave no way to
broadcast if this takes longer than expected.

Removing streaming from QuranStream is a separate piece of work with its own
spec, written once this is live.
