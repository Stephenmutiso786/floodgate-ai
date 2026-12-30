"""Store automatically refreshed county forecast readings.

Revision ID: 0010_county_weather_snapshots
Revises: 0009_widen_integration_health_status
"""
from alembic import op
import sqlalchemy as sa


revision = "0010_county_weather_snapshots"
down_revision = "0009_widen_integration_health_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    # Earlier revisions call Base.metadata.create_all(), which sees models added
    # after those revisions and may create this table before this migration runs.
    if "county_weather_snapshots" not in inspector.get_table_names():
        op.create_table(
            "county_weather_snapshots",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("county", sa.String(length=100), nullable=False),
            sa.Column("latitude", sa.Float(), nullable=False),
            sa.Column("longitude", sa.Float(), nullable=False),
            sa.Column("provider", sa.String(length=80), nullable=False),
            sa.Column("valid_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("retrieved_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("payload", sa.JSON(), nullable=False),
            sa.Column("attribution", sa.String(length=500), nullable=False),
            sa.UniqueConstraint("county", name="uq_county_weather_snapshots_county"),
        )
        inspector = sa.inspect(bind)

    existing_indexes = {index["name"] for index in inspector.get_indexes("county_weather_snapshots")}
    for name, column in (
        ("ix_county_weather_snapshots_county", "county"),
        ("ix_county_weather_snapshots_provider", "provider"),
        ("ix_county_weather_snapshots_retrieved_at", "retrieved_at"),
    ):
        if name not in existing_indexes:
            op.create_index(name, "county_weather_snapshots", [column])


def downgrade() -> None:
    op.drop_index("ix_county_weather_snapshots_retrieved_at", table_name="county_weather_snapshots")
    op.drop_index("ix_county_weather_snapshots_provider", table_name="county_weather_snapshots")
    op.drop_index("ix_county_weather_snapshots_county", table_name="county_weather_snapshots")
    op.drop_table("county_weather_snapshots")
