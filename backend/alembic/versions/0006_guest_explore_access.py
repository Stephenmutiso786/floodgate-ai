"""Add anonymous public Explore mode policy."""
from alembic import op

from app.core import Base
from app import models  # noqa: F401

revision = "0006_guest_explore_access"
down_revision = "0005_agriculture_learning_feedback"
branch_labels = None
depends_on = None


def upgrade() -> None:
    Base.metadata.create_all(bind=op.get_bind(), checkfirst=True)


def downgrade() -> None:
    table = Base.metadata.tables.get("guest_access_policy")
    if table is not None:
        table.drop(bind=op.get_bind(), checkfirst=True)
