# MAJH Recorder (migration 236): Chromium + ffmpeg + a virtual screen and sound card. Works on Intel/AMD and Apple Silicon (arm64).
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ffmpeg xvfb pulseaudio pulseaudio-utils tini ca-certificates \
      fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk fonts-liberation \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 10001 rec \
 && mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix \
 && mkdir -p /home/rec/work && chown rec:rec /home/rec/work
WORKDIR /app
COPY worker.mjs ./
USER rec
ENV NODE_ENV=production CHROMIUM_PATH=/usr/bin/chromium
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "worker.mjs"]
