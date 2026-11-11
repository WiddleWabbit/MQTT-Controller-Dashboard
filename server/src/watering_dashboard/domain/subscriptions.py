"""Status subscriptions for a read-only watcher.

Command topics are not included. The broker filters are ``P/slot/#`` and
``P/controller`` for each registered prefix. The slot filter covers slot
lines and channel topics. Neither filter covers ``P/pump``, ``P/solenoids``,
or ``P/sensor/read``.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

_PREFIX = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")


def valid_prefix(prefix: str) -> bool:
    """Return whether a controller prefix is safe to subscribe and publish.

    Args:
        prefix: Candidate first topic segment.

    Returns:
        True when the prefix matches the registration pattern. Slashes,
        spaces, ``+``, and ``#`` are rejected.
    """
    return _PREFIX.fullmatch(prefix) is not None


def controller_name(raw: str) -> str | None:
    """Return a display name, or None when it cannot be stored.

    Args:
        raw: Typed name. Leading and trailing spaces are removed. A
            newline is rejected. The prefix is not changed by a rename.

    Returns:
        The name, from 1 to 64 characters, or None when it is blank,
        only spaces, longer than 64 characters, or contains a newline.
    """
    if "\n" in raw or "\r" in raw:
        return None
    text = raw.strip()
    if text == "" or len(text) > 64:
        return None
    return text


def matching_prefix(prefixes: Sequence[str], topic: str) -> str | None:
    """Find the registered prefix a topic belongs to.

    Args:
        prefixes: Controller topic prefixes.
        topic: Full MQTT topic.

    Returns:
        The longest matching prefix, or None.
    """
    matches = [prefix for prefix in prefixes if topic.startswith(prefix + "/")]
    if not matches:
        return None
    return max(matches, key=len)


def subscription_topics(prefixes: Sequence[str]) -> list[str]:
    """Build the MQTT filters a watcher subscribes to.

    Args:
        prefixes: Controller topic prefixes from config.

    Returns:
        ``"<prefix>/slot/#"`` then ``"<prefix>/controller"`` for each
        prefix, in that order. The list never contains the broker-wide
        filter ``#``.

    Raises:
        ValueError: A prefix is empty, contains a wildcard, or contains a slash.
    """
    topics: list[str] = []
    for prefix in prefixes:
        if _PREFIX.fullmatch(prefix) is None:
            raise ValueError(f"illegal controller prefix: {prefix!r}")
        slot_topic = f"{prefix}/slot/#"
        controller_topic = f"{prefix}/controller"
        if slot_topic == "#" or controller_topic == "#":
            raise ValueError("refusing broker-wide subscription")
        topics.append(slot_topic)
        topics.append(controller_topic)
    return topics
