"""Initial platform foundation.

Revision ID: 0001_platform_foundation
Revises:
"""
from alembic import op

from app.core import Base
from app import models  # noqa: F401 - register metadata

revision = "0001_platform_foundation"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind)
    if bind.dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
        op.execute("ALTER TABLE monitored_locations ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326)")
        op.execute("UPDATE monitored_locations SET geom = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326) WHERE geom IS NULL")
        op.execute("CREATE INDEX IF NOT EXISTS ix_monitored_locations_geom ON monitored_locations USING GIST (geom)")
        op.execute("""
            CREATE OR REPLACE FUNCTION flood_gate_sync_location_geom() RETURNS trigger AS $$
            BEGIN
              NEW.geom := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326);
              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql
        """)
        op.execute("DROP TRIGGER IF EXISTS trg_monitored_location_geom ON monitored_locations")
        op.execute("""
            CREATE TRIGGER trg_monitored_location_geom
            BEFORE INSERT OR UPDATE OF latitude, longitude ON monitored_locations
            FOR EACH ROW EXECUTE FUNCTION flood_gate_sync_location_geom()
        """)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute("DROP TRIGGER IF EXISTS trg_monitored_location_geom ON monitored_locations")
        op.execute("DROP FUNCTION IF EXISTS flood_gate_sync_location_geom()")
    Base.metadata.drop_all(bind=bind)
