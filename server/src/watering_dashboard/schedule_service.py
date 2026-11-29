"""Apply one schedule instant to desired bits.

The composition root decides when to call this. The domain does not read
a clock, and this module does not open SQLite or MQTT.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from watering_dashboard.domain.advisors import AlwaysAllow
from watering_dashboard.domain.bindings import (
    Binding,
    pump_kind_conflicts,
    solenoid_kind_conflicts,
)
from watering_dashboard.domain.desired import ChannelId, DesiredState, ManualHold
from watering_dashboard.domain.live import LiveState
from watering_dashboard.domain.repeater import (
    Discovery,
    Outbound,
    pump_heartbeats_due,
    solenoid_masks_due,
)
from watering_dashboard.domain.schedule import (
    ChannelReport,
    ObjectBinding,
    Schedule,
    ScheduleRuntime,
    Site,
    TickResult,
    WeatherAdvisor,
    apply_resolution,
    bound_channels,
    channels_for,
    idle_runtime,
    resolve_desired,
    return_to_schedule,
    schedule_tick,
)


@dataclass(frozen=True)
class Advance:
    """What one pass changed.

    Args:
        result: New runtime and holds.
        changed: Desired rows that were written.
        cleared_sensors: Sensor inputs whose override reached the time
            limit. The caller deletes those rows and commands them on.
    """

    result: TickResult
    changed: tuple[ChannelId, ...]
    cleared_sensors: tuple[tuple[str, int, int], ...] = ()


def reports_from(
    live: LiveState,
    discovery: Discovery,
    at: datetime,
) -> dict[ChannelId, ChannelReport]:
    """Build the payloads a tick may treat as confirmation.

    Args:
        live: Reported cache.
        discovery: Which channels have a live in-session delivery.
        at: Instant used for the stale predicate.

    Returns:
        Solenoid and pump reports. A restored row and the first retained
        delivery are marked ``session_replay``.
    """
    found: dict[ChannelId, ChannelReport] = {}
    for row in live.snapshot(at, False)["reported"]:
        if row["kind"] not in ("solenoid", "pump"):
            continue
        number = None if row["kind"] == "pump" else row["channel"]
        channel = ChannelId(row["prefix"], row["slot"], row["kind"], number)
        received = datetime.fromtimestamp(int(row["received_at"]) / 1000, tz=timezone.utc)
        live_delivery = discovery.channel_is_live(row["prefix"], row["slot"], row["kind"], number)
        found[channel] = ChannelReport(
            payload=str(row["payload"]),
            received_at=received,
            session_replay=not live_delivery,
            stale=bool(row["stale"]),
        )
    return found


def index_bindings(
    items: Sequence[Binding],
    discovery: Discovery,
) -> dict[str, ObjectBinding]:
    """Resolve binding rows to channels.

    Args:
        items: Stored bindings.
        discovery: Online module kinds. A mismatch is a kind conflict.

    Returns:
        Object id to channel. Controller and sensor rows are omitted.
    """
    solenoid_conflicts = solenoid_kind_conflicts(items, discovery)
    pump_conflicts = pump_kind_conflicts(items, discovery)
    found: dict[str, ObjectBinding] = {}
    for item in items:
        if item.kind == "solenoid" and item.slot is not None and item.channel is not None:
            channel = ChannelId(item.prefix, item.slot, "solenoid", item.channel)
            conflict = (item.prefix, item.slot, item.channel) in solenoid_conflicts
            found[item.object_id] = ObjectBinding(channel, conflict)
        elif item.kind == "pump" and item.slot is not None:
            channel = ChannelId(item.prefix, item.slot, "pump")
            conflict = (item.prefix, item.slot) in pump_conflicts
            found[item.object_id] = ObjectBinding(channel, conflict)
    return found


def due_outbounds(
    discovery: Discovery,
    desired: DesiredState,
    items: Sequence[Binding],
    at: datetime,
) -> list[Outbound]:
    """List the masks and pump heartbeats the current bits would publish.

    Args:
        discovery: Poll memory.
        desired: Desired bits.
        items: Bindings, used for kind conflicts.
        at: Instant passed to the mask check.

    Returns:
        Legal publishes. A slot whose mask cannot be formed is absent.
    """
    return [
        *solenoid_masks_due(
            discovery,
            desired.solenoid_bits(),
            solenoid_kind_conflicts(items, discovery),
            at,
        ),
        *pump_heartbeats_due(
            discovery,
            desired.pump_bits(),
            desired.suppress_auto_on(),
            pump_kind_conflicts(items, discovery),
        ),
    ]


def advance_plan(
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    desired: DesiredState,
    live: LiveState,
    discovery: Discovery,
    items: Sequence[Binding],
    site: Site,
    at: datetime,
    *,
    synthesize: bool = False,
    advisor: WeatherAdvisor | None = None,
) -> Advance:
    """Tick every schedule and write the resolved bits.

    Args:
        schedules: Stored schedules.
        runtime: Phase before this pass.
        desired: Desired bits. Updated in place.
        live: Reported cache.
        discovery: Live-delivery marks and module kinds.
        items: Binding rows.
        site: Timezone for civil windows, and the override limit.
        at: Timezone-aware UTC instant.
        synthesize: True before a session's first publish. A missed stop
            does not clear holds or the post-reset latch. An override
            that has already reached its limit still drops.
        advisor: Consulted once when a schedule would enter its window.
            Defaults to ``AlwaysAllow``.

    Returns:
        The new runtime, the channels whose rows changed, and the sensor
        inputs whose override expired.
    """
    zone = ZoneInfo(site.timezone)
    reports = reports_from(live, discovery, at)
    bindings = index_bindings(items, discovery)
    holds, expired = _drop_expired_holds(
        desired,
        desired.manual_holds(),
        at,
        site.override_seconds,
    )
    cleared_sensors = desired.clear_expired_sensors(at, site.override_seconds)
    suppress = _suppress(desired)
    result = schedule_tick(
        schedules,
        runtime,
        holds,
        suppress,
        reports,
        bindings,
        zone,
        AlwaysAllow() if advisor is None else advisor,
        at,
        synthesize=synthesize,
        latitude=site.latitude,
        longitude=site.longitude,
    )
    channels = channels_for(schedules, result.runtime, result.holds, result.suppress_auto_on)
    for channel in expired:
        if channel not in channels:
            channels.append(channel)
    resolved = resolve_desired(
        channels,
        schedules,
        result.holds,
        reports,
        result.suppress_auto_on,
        at,
        result.runtime,
        zone,
    )
    changed = apply_resolution(desired, resolved, result.holds, result.suppress_auto_on, at)
    return Advance(result, tuple(changed), cleared_sensors)


def release_one(
    channel: ChannelId,
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    desired: DesiredState,
    live: LiveState,
    discovery: Discovery,
    items: Sequence[Binding],
    site: Site,
    at: datetime,
) -> tuple[Mapping[str, ScheduleRuntime], tuple[ChannelId, ...]]:
    """Clear one manual hold and apply the current schedule result.

    Args:
        channel: The zone solenoid or pump the operator released.
        schedules: Stored schedules.
        runtime: Current phase. Channels are refreshed from the bindings.
        desired: Desired bits. Updated in place.
        live: Reported cache.
        discovery: Module kinds.
        items: Binding rows.
        site: Timezone. The phase is already known.
        at: Timezone-aware UTC instant.

    Returns:
        Runtime with channels refreshed, and the rows that changed.
        Other holds stay.
    """
    zone = ZoneInfo(site.timezone)
    reports = reports_from(live, discovery, at)
    bindings = index_bindings(items, discovery)
    refreshed = _refresh(schedules, runtime, bindings)
    suppress = _suppress(desired)
    previous = desired.manual_holds()
    holds = return_to_schedule(channel, previous)
    channels = channels_for(schedules, refreshed, previous, suppress)
    if channel not in channels:
        channels.append(channel)
    resolved = resolve_desired(
        channels,
        schedules,
        holds,
        reports,
        suppress,
        at,
        refreshed,
        zone,
    )
    changed = apply_resolution(desired, resolved, holds, suppress, at)
    return refreshed, tuple(changed)


def _drop_expired_holds(
    desired: DesiredState,
    holds: Mapping[ChannelId, ManualHold],
    at: datetime,
    seconds: int | None,
) -> tuple[dict[ChannelId, ManualHold], tuple[ChannelId, ...]]:
    """Drop holds whose command time has reached the limit.

    Args:
        desired: Stored bits. Read for the command time.
        holds: Manual holds still in force.
        at: Timezone-aware UTC instant.
        seconds: How long a hold lasts. None keeps every hold.

    Returns:
        The holds that remain, and the channels that were dropped. A
        dropped channel is resolved again without a hold.
    """
    if seconds is None:
        return dict(holds), ()
    limit = timedelta(seconds=seconds)
    kept: dict[ChannelId, ManualHold] = {}
    expired: list[ChannelId] = []
    for channel, hold in holds.items():
        started = desired.hold_started(channel)
        if started is not None and at - started >= limit:
            expired.append(channel)
            continue
        kept[channel] = hold
    return kept, tuple(expired)


def _refresh(
    schedules: Sequence[Schedule],
    runtime: Mapping[str, ScheduleRuntime],
    bindings: Mapping[str, ObjectBinding],
) -> dict[str, ScheduleRuntime]:
    """Copy runtime with channels taken from the current bindings.

    Args:
        schedules: Stored schedules.
        runtime: Phase before the refresh.
        bindings: Object id to channel.

    Returns:
        A new mapping. Phases are unchanged.
    """
    refreshed: dict[str, ScheduleRuntime] = {}
    for schedule in schedules:
        zones, pump = bound_channels(schedule, bindings)
        row = runtime.get(schedule.id, idle_runtime())
        refreshed[schedule.id] = replace(row, zone_channels=zones, pump_channel=pump)
    return refreshed


def _suppress(desired: DesiredState) -> set[ChannelId]:
    """Return post-reset latches as pump channels.

    Args:
        desired: Desired bits.

    Returns:
        Pump channels whose automatic on is suppressed.
    """
    return {ChannelId(prefix, slot, "pump") for prefix, slot in desired.suppress_auto_on()}
