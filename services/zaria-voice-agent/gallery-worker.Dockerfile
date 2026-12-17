# syntax=docker/dockerfile:1
# Dedicated Gallery-only context; never use the existing Zaria service context.
FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install --no-install-recommends -y libportaudio2 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --no-create-home --home-dir /app --shell /sbin/nologin --uid 10001 --user-group appuser
WORKDIR /app
COPY requirements-gallery-qa.txt ./
RUN python -m pip install --no-cache-dir -r requirements-gallery-qa.txt \
    && python -m pip check
COPY gallery_worker.py gallery_event_runner.py gallery_bridge_client.py shared_gallery_audio.py core.py dialogue.py source-manifest.json ./
USER 10001:10001
CMD ["python", "gallery_worker.py", "start"]
