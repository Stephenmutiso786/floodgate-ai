from celery import Celery

from app.core import settings

broker = settings.celery_broker_url or settings.redis_url or "redis://localhost:6379/0"
celery_app = Celery("flood_gate", broker=broker, backend=broker, include=["app.tasks"])
celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        "refresh-monitored-weather-every-15-minutes": {
            "task": "app.tasks.refresh_monitored_locations",
            "schedule": 900.0,
        },
        "refresh-all-county-weather-every-15-minutes": {
            "task": "app.tasks.refresh_county_weather",
            "schedule": 900.0,
        },
        "refresh-modelled-river-discharge-daily": {
            "task": "app.tasks.refresh_river_discharge",
            "schedule": 86400.0,
        },
        "refresh-agriculture-knowledge-sources-daily": {
            "task": "app.tasks.refresh_agriculture_knowledge_sources",
            "schedule": 86400.0,
        },
    },
)
