"""Subscribe a client to status topics. This module does not publish."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from watering_dashboard.domain.subscriptions import subscription_topics


class SubscribeClient(Protocol):
    """The subscribe call the watcher needs from an MQTT client."""

    async def subscribe(self, topic: str, qos: int = 0) -> None:
        """Subscribe to one filter.

        Args:
            topic: MQTT filter.
            qos: Subscription QoS.
        """


async def subscribe_status(client: SubscribeClient, prefixes: Sequence[str]) -> list[str]:
    """Subscribe to each registered controller's status topics.

    Args:
        client: MQTT client. Only ``subscribe`` is called.
        prefixes: Controller topic prefixes.

    Returns:
        The filters that were subscribed. Each prefix contributes
        ``<prefix>/slot/#`` and ``<prefix>/controller``.
    """
    topics = subscription_topics(prefixes)
    for topic in topics:
        await client.subscribe(topic, qos=0)
    return topics
