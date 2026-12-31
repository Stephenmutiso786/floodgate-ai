"""Store consented live-selfie evidence for human identity review.

Revision ID: 0012_identity_selfie_capture
Revises: 0011_agriculture_knowledge_sources
"""
from alembic import op
import sqlalchemy as sa


revision = "0012_identity_selfie_capture"
down_revision = "0011_agriculture_knowledge_sources"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("identity_verifications")}
    if "selfie_image_ciphertext" not in columns:
        op.add_column("identity_verifications", sa.Column("selfie_image_ciphertext", sa.Text(), nullable=True))
    if "selfie_image_mime_type" not in columns:
        op.add_column("identity_verifications", sa.Column("selfie_image_mime_type", sa.String(length=80), nullable=True))
    if "selfie_received_at" not in columns:
        op.add_column("identity_verifications", sa.Column("selfie_received_at", sa.DateTime(timezone=True), nullable=True))
    if "selfie_consent_at" not in columns:
        op.add_column("identity_verifications", sa.Column("selfie_consent_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    columns = {column["name"] for column in sa.inspect(op.get_bind()).get_columns("identity_verifications")}
    for name in ("selfie_consent_at", "selfie_received_at", "selfie_image_mime_type", "selfie_image_ciphertext"):
        if name in columns:
            op.drop_column("identity_verifications", name)
