FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    APP_ENV=production
WORKDIR /app

COPY requirements.txt ./requirements.txt
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir -r requirements.txt \
    && useradd --create-home --uid 10001 floodgate \
    && mkdir -p /app/var/models \
    && chown -R floodgate:floodgate /app

COPY --chown=floodgate:floodgate app ./app
COPY --chown=floodgate:floodgate alembic ./alembic
COPY --chown=floodgate:floodgate alembic.ini ./alembic.ini
USER floodgate

EXPOSE 8080
CMD ["sh", "-c", "python -c 'from app.core import settings; settings.validate_runtime()' && alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
