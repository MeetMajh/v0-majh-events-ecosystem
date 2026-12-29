# MAJH Recorder

MAJH's own recorder. It runs in Docker on any computer that is switched on (a Mac, a mini PC, a cloud box) and works for majhevents.com:

- **Tournament broadcasts:** when an organiser presses *Go live* and a recorder is online, it opens the tournament's program page, sends it
  to every destination (YouTube, Twitch, ...), gives MAJH viewers the live video in the app, and keeps the replay in MAJH's storage.
- **Page recordings:** platform admins can record any public MAJH page into the media library (a good first test).

Nothing on MAJH waits for it. With no recorder online, *Go live* uses LiveKit as before. If a recorder stops in the middle of a broadcast,
the broadcast goes back to the queue and continues on the next recorder that comes online. The replay then covers the time from the
restart.

The recorder holds only MAJH's address and its own token. Storage, stream keys and database keys stay on majhevents.com, which signs
exactly the uploads one job needs.

## Start it

1. Install Docker Desktop and start it.
2. On majhevents.com, go to *Dashboard → Platform admin → MAJH Recorder*, type a name (for example "Founder's Mac") and press **Add a recorder**.
   Copy the three lines it shows. They appear only once.
3. In this folder, make a file named `.env` and paste the three lines into it (see `.env.example`).
4. Run:

   ```
   docker compose up -d --build
   ```

   The first build downloads Chromium and ffmpeg and takes a few minutes. Later starts take seconds.
5. The admin page shows the recorder **online** within a minute. Press **Record** under *Record a page* for a one-minute test; the video
   appears in your media library when it finishes.

Useful commands: `docker compose logs -f` (what it is doing), `docker compose down` (stop), `docker compose up -d --build` (update after
pulling new code). It starts again by itself when Docker starts.

## What it needs

Broadcasting 1080p at 30 frames per second takes about two CPU cores and an upload of at least 6 Mbps for each destination plus one for
MAJH's own live video. On a slower computer or connection, set `RECORDER_WIDTH=1280`, `RECORDER_HEIGHT=720` and `RECORDER_VIDEO_KBPS=3000`
in `.env`.

To stop a recorder from working for MAJH, press **Revoke** on the admin page. Its token stops working at once.
