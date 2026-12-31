import asyncio
import itertools
import io
import re

import fastapi.dependencies.utils
import fastapi.concurrency
import fastapi.routing
import pytest
from PIL import Image
import starlette.concurrency
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

async def native_threadpool(func, *args, **kwargs):
    return await asyncio.to_thread(func, *args, **kwargs)


# Use asyncio's native executor in this restricted runtime; AnyIO's worker
# bridge cannot start tasks here. Install before FastAPI builds route handlers.
fastapi.routing.run_in_threadpool = native_threadpool
fastapi.dependencies.utils.run_in_threadpool = native_threadpool
fastapi.concurrency.run_in_threadpool = native_threadpool
starlette.concurrency.run_in_threadpool = native_threadpool

from app.core import Base, get_db
from app import models  # noqa: F401
from app.main import app
from app.limiter import _windows

_test_phone_numbers = itertools.count(1)


def test_png_bytes(color="forestgreen"):
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), color).save(buffer, format="PNG")
    return buffer.getvalue()


@pytest.fixture
def api_app():
    _windows.clear()
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)

    async def override_get_db():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    app.state.test_session_factory = factory
    # The test transport does not run lifespan; rebuilding the middleware stack
    # keeps test requests on FastAPI's route stack without network middleware.
    app.user_middleware.clear()
    app.middleware_stack = None
    yield app
    app.dependency_overrides.clear()
    del app.state.test_session_factory
    Base.metadata.drop_all(engine)
    engine.dispose()


async def register(client, email="resident@example.org", name="Resident Person"):
    base_username = re.sub(r"[^a-z0-9_]", "_", email.split("@", 1)[0].lower()).strip("_")
    username = (base_username if len(base_username) >= 3 else f"user_{base_username}")[:24]
    response = await client.post("/api/v1/auth/register", json={
        "email": email,
        "full_name": name,
        "username": username,
        "password": "A-long-test-password-392!",
    })
    assert response.status_code == 201, response.text
    data = response.json()
    png = test_png_bytes()
    number = next(_test_phone_numbers)
    profile = await client.post(
        "/api/v1/auth/profile/complete",
        headers={"Authorization": f"Bearer {data['access_token']}"},
        data={"phone_number": f"+2547000{number:06d}", "national_id_number": f"TEST{number:08d}", "selfie_consent": "true"},
        files={"id_front": ("front.png", png, "image/png"), "id_back": ("back.png", png, "image/png"),
               "selfie_image": ("selfie.png", png, "image/png")},
    )
    assert profile.status_code == 200, profile.text
    data["user"] = profile.json()
    return data
