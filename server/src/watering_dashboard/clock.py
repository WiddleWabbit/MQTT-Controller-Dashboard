"""Clocks for adapters. The domain receives instants and does not read one."""

from __future__ import annotations

from datetime import datetime, timezone


class SystemClock:
    """Wall clock in UTC."""

    def now(self) -> datetime:
        """Return the current UTC time.

        Returns:
            An aware datetime.
        """
        return datetime.now(timezone.utc)
