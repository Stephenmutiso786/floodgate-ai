from __future__ import annotations

import argparse

from sqlalchemy import select

from app.core import SessionLocal
from app.models import AuditLog, User, utcnow


def bootstrap_super_admin(email: str) -> None:
    with SessionLocal() as db:
        existing = db.scalar(select(User).where(User.role == "SUPER_ADMIN"))
        if existing:
            raise SystemExit("A SUPER_ADMIN already exists. Use the authenticated admin interface to manage roles.")
        user = db.scalar(select(User).where(User.email == email.strip().lower()))
        if not user:
            raise SystemExit("No account matches that email. Register the account first.")
        if not user.is_active or not user.is_verified:
            raise SystemExit("The account must be active and email verified before bootstrap.")
        user.role = "SUPER_ADMIN"
        db.add(AuditLog(actor_id=None, action="account.super_admin_bootstrap",
                        resource_type="user", resource_id=str(user.id),
                        detail={"method": "operator_cli", "target_email": user.email}, created_at=utcnow()))
        db.commit()
        print(f"Granted SUPER_ADMIN to verified account {user.email}.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Operator-only FLOOD GATE bootstrap actions.")
    subparsers = parser.add_subparsers(dest="command", required=True)
    bootstrap = subparsers.add_parser("bootstrap-super-admin", help="Grant the first super administrator role.")
    bootstrap.add_argument("--email", required=True, help="Email of an existing active, verified account.")
    args = parser.parse_args()
    if args.command == "bootstrap-super-admin":
        bootstrap_super_admin(args.email)


if __name__ == "__main__":
    main()
