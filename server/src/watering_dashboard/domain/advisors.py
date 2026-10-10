"""v1 weather and sun stubs.

``AlwaysAllow`` lets every occurrence start. ``NoSun`` reports no
elevation. Neither calls a network service or a sun equation. Latitude
and longitude are stored for a later caller.
"""

from __future__ import annotations

from datetime import datetime

from watering_dashboard.domain.schedule import Schedule


class AlwaysAllow:
    """Weather advisor that lets every occurrence start."""

    def allow(self, schedule: Schedule, at: datetime) -> bool:
        """Allow the occurrence.

        Args:
            schedule: The schedule that would become active.
            at: Timezone-aware UTC instant of the edge.

        Returns:
            True.
        """
        del schedule, at
        return True


class NoSun:
    """Sun position that does not compute an elevation."""

    def elevation(self, at: datetime) -> float | None:
        """Report that the solar elevation is unknown.

        Args:
            at: Timezone-aware UTC instant. It is not used.

        Returns:
            None. The yard keeps its fixed daytime light.
        """
        del at
        return None
