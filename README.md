# QuranBroadcast

Loops pre-recorded MP4s to YouTube's RTMP ingest. Renders nothing, encodes
nothing — the recordings come from QuranStream, and this only remuxes them.

That is the whole point: a 24/7 render-and-encode pipeline costs a core or more
forever, for content that never changes once recorded. Remuxing finished files
costs almost nothing.

## Node version

This machine's default `node` is v8, which cannot parse ESM. Use Node 20+:

    nvm use
    # or, if nvm is not loaded in this shell:
    export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"

Every npm script checks this and fails with a readable message otherwise.

## Loop continuity

`-stream_loop -1` + concat demuxer + `-c copy` was verified to keep output
timestamps monotonic across loop boundaries — no `genpts` or `setts` workaround
is needed.

Verified 2026-08-17 on FFmpeg 7.1.3: `npm run test:loop`.

This was the design's riskiest assumption, tested before anything else was
built. If it had failed, every loop cycle would have shown up at the ingest as
a timestamp discontinuity.

## Running

    npm install
    npm run build:all
    DATA_DIR=./data CONTROL_TOKEN=dev YOUTUBE_STREAM_KEY=... npm run server

Then open http://localhost:8080.

## Testing

    npm test

That covers the units. The whole operator flow — chunked upload, playlist,
start, recovery, stop — runs against a real server and a local RTMP sink
standing in for YouTube:

    npm run rtmp-sink &
    DATA_DIR=./data CONTROL_TOKEN=dev YOUTUBE_STREAM_KEY=test \
      RTMP_INGEST_URL=rtmp://127.0.0.1:1935/live PORT=8099 npm run server &
    npm run test:e2e

Verified 2026-08-17: 19/19, including recovering from FFmpeg being killed
mid-broadcast and leaving no orphaned process behind on stop.

## Not yet verified

The Docker image has never been built — Docker was unavailable on the machine
this was developed on. `docker build -t quranbroadcast .` is the first thing to
run on the VPS, before trusting the compose file.

## Layout

    server/         the API and the FFmpeg supervisor
      uploads.ts    chunked resumable upload store, ffprobe validation
      playlist.ts   ordered filenames in playlist.json
      concat.ts     generates FFmpeg's concat list
      broadcast.ts  owns the one FFmpeg process
    src/            the React dashboard
    scripts/        tests, and the local RTMP sink
    docs/specs/     the design this was built from
