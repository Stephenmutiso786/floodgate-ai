FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt \
    && useradd --create-home --uid 10001 floodgate \
    && mkdir -p /app/var/models \
    && chown -R floodgate:floodgate /app

COPY --chown=floodgate:floodgate app ./app
COPY --chown=floodgate:floodgate alembic ./alembic
COPY --chown=floodgate:floodgate alembic.ini ./alembic.ini
USER floodgate

EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
