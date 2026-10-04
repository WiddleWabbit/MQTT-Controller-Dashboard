"""Operator password, setup token, and session cookie material.

Hashing is synchronous. The HTTP layer runs it in a worker thread so the
event loop stays free during argon2.
"""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, VerifyMismatchError

from watering_dashboard.persistence.repository import Repository

_SESSION_FOR = timedelta(days=30)
_LOOPBACK = frozenset({"127.0.0.1", "::1"})


class ArgonHasher:
    """argon2id at 64 MiB, time cost 3, parallelism 1."""

    def __init__(self) -> None:
        """Build the production hasher."""
        self.time_cost = 3
        self.memory_cost = 65536
        self.parallelism = 1
        self._hasher = PasswordHasher(
            time_cost=self.time_cost,
            memory_cost=self.memory_cost,
            parallelism=self.parallelism,
        )

    def hash(self, password: str) -> str:
        """Hash a password.

        Args:
            password: Operator password.

        Returns:
            An argon2id encoded hash.
        """
        return self._hasher.hash(password)

    def verify(self, stored: str, password: str) -> bool:
        """Check a password against a stored hash.

        Args:
            stored: Encoded hash.
            password: Presented password.

        Returns:
            True when the password matches. A bad hash is False.
        """
        try:
            return bool(self._hasher.verify(stored, password))
        except (VerifyMismatchError, VerificationError):
            return False


class LoginThrottle:
    """Two-second wait after five failures. There is no permanent lockout."""

    def __init__(self) -> None:
        """Start with no failures."""
        self._failures = 0

    def must_wait(self) -> bool:
        """Return whether the next attempt waits.

        Returns:
            True after five failures in this process.
        """
        return self._failures >= 5

    def fail(self) -> None:
        """Count one rejected password."""
        self._failures += 1

    def succeed(self) -> None:
        """Clear the failure count after a good password."""
        self._failures = 0


@dataclass(frozen=True)
class GateResult:
    """Outcome of a setup or login decision before the cookie is set.

    Args:
        status: HTTP status.
        error: Error code for a JSON body. None on success.
        session_token: Raw cookie value on success. None otherwise.
    """

    status: int
    error: str | None = None
    session_token: str | None = None


class Accounts:
    """Setup gate and sessions over a repository."""

    def __init__(self, repository: Repository) -> None:
        """Store the repository.

        Args:
            repository: Operator and session rows.
        """
        self._repository = repository
        self._setup_token: str | None = None
        self.throttle = LoginThrottle()

    def arm_setup(self) -> None:
        """Mint and print a setup token when no operator exists.

        A token that is already in memory is left as it is, so a later
        request does not print it again.
        """
        if self._repository.operator_hash() is not None:
            return
        if self._setup_token is not None:
            return
        self._setup_token = secrets.token_urlsafe(16)
        print(f"setup token: {self._setup_token}", flush=True)

    def forget_operator(self) -> None:
        """Delete the operator row, drop sessions, and print a new token."""
        self._repository.delete_operator()
        self._setup_token = None
        self.arm_setup()

    def begin_setup(
        self,
        password: str,
        supplied_token: str | None,
        client_host: str | None,
    ) -> GateResult | None:
        """Check the setup gate before hashing.

        Args:
            password: Chosen password. Minimum length 10.
            supplied_token: Token from the request body. Loopback may omit it.
            client_host: Request client address.

        Returns:
            A refusal, or None when the caller should hash and call
            ``finish_setup``. A refusal does not insert a row.
        """
        if self._repository.operator_hash() is not None:
            return GateResult(status=409, error="setup_exists")
        self.arm_setup()
        if client_host not in _LOOPBACK:
            if not supplied_token or supplied_token != self._setup_token:
                return GateResult(status=401, error="setup_token")
        if len(password) < 10:
            return GateResult(status=400, error="password_length")
        return None

    def finish_setup(self, password_hash: str, now: datetime) -> GateResult:
        """Insert the operator after the password has been hashed.

        Args:
            password_hash: Hash produced on a worker thread.
            now: Creation time.

        Returns:
            201 and a session token, or 409 if a row appeared since the check.
        """
        if self._repository.operator_hash() is not None:
            return GateResult(status=409, error="setup_exists")
        self._repository.insert_operator(password_hash, now)
        self._setup_token = None
        return GateResult(status=201, session_token=self._open_session(now))

    def password_hash(self) -> str | None:
        """Return the stored operator hash.

        Returns:
            The hash, or None when setup has not been completed.
        """
        return self._repository.operator_hash()

    def open_login(self, now: datetime) -> GateResult:
        """Open a session after the password has already matched.

        Args:
            now: Session start.

        Returns:
            204 and a session token, or 409 when the operator row is gone.
        """
        if self._repository.operator_hash() is None:
            return GateResult(status=409, error="setup_required")
        return GateResult(status=204, session_token=self._open_session(now))

    def authenticated(self, token: str | None, now: datetime) -> bool:
        """Return whether a cookie value is a live session.

        Args:
            token: Raw ``wd_session`` value. None when the cookie is absent.
            now: Comparison instant.

        Returns:
            True when the hash is stored and has not expired.
        """
        if token is None or token == "":
            return False
        expires = self._repository.session_expires_at(_digest(token))
        if expires is None:
            return False
        return expires > now

    def logout(self, token: str | None) -> None:
        """Delete the session for a cookie.

        Args:
            token: Raw cookie value. None does nothing.
        """
        if token:
            self._repository.delete_session(_digest(token))

    def _open_session(self, now: datetime) -> str:
        """Insert a session and return the raw cookie value.

        Args:
            now: Session start.

        Returns:
            32 bytes of randomness, url-safe. Only the hash is stored.
        """
        token = secrets.token_urlsafe(32)
        self._repository.insert_session(token_hash=_digest(token), created_at=now, expires_at=now + _SESSION_FOR)
        return token


def _digest(token: str) -> str:
    """Hash a cookie value for storage.

    Args:
        token: Raw cookie value.

    Returns:
        SHA-256 hex digest.
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
