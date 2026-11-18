"""One Open-Meteo forecast request.

The free forecast is cached by the caller. This module does not retry.
A failed call returns a short reason and no body.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
_USER_AGENT = "watering-dashboard/0.1 (household forecast cache)"
_REASON_LIMIT = 120
_REJECTED = "Open-Meteo rejected the request."


@dataclass(frozen=True)
class ForecastReply:
    """One forecast response.

    Args:
        body: Parsed JSON when the call returned a forecast. None when
            the call failed or Open-Meteo reported an error.
        reason: A short sentence for the page. None when ``body`` is a
            forecast document.
    """

    body: object | None
    reason: str | None


class OpenMeteoClient:
    """Fetch the household forecast variables.

    Args:
        opener: ``urlopen`` stand-in. It receives the request and the
            timeout in seconds.
        timeout: Seconds before the call is given up.
    """

    def __init__(
        self,
        opener: Callable[..., object] | None = None,
        timeout: float = 10,
    ) -> None:
        """Store the opener and the timeout.

        Args:
            opener: ``urlopen`` stand-in. None uses ``urlopen``.
            timeout: Seconds before the call is given up.
        """
        self._opener = urlopen if opener is None else opener
        self._timeout = timeout

    def fetch(self, latitude: float, longitude: float, timezone_name: str) -> ForecastReply:
        """Request one forecast.

        Args:
            latitude: Degrees sent to four decimal places.
            longitude: Degrees sent to four decimal places.
            timezone_name: IANA name. Daily dates follow this zone.

        Returns:
            The parsed JSON value, or a short reason when the call
            fails, the status is not success, or the body is not JSON.
        """
        query = urlencode(
            {
                "latitude": f"{latitude:.4f}",
                "longitude": f"{longitude:.4f}",
                "daily": "temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum",
                "hourly": "temperature_2m,precipitation,weather_code,cloud_cover",
                "timezone": timezone_name,
                "forecast_days": 7,
            }
        )
        request = Request(
            f"{_FORECAST_URL}?{query}",
            headers={"User-Agent": _USER_AGENT},
        )
        try:
            with self._opener(request, timeout=self._timeout) as response:  # type: ignore[union-attr]
                status = getattr(response, "status", None)
                if not isinstance(status, int):
                    status = getattr(response, "code", 200)
                raw = response.read()
        except HTTPError as exc:
            return ForecastReply(None, _http_reason(exc))
        except TimeoutError:
            return ForecastReply(None, "Timed out")
        except (URLError, OSError, ValueError) as exc:
            if _timed_out(exc):
                return ForecastReply(None, "Timed out")
            return ForecastReply(None, "Could not connect")
        if isinstance(status, int) and not 200 <= status < 300:
            return ForecastReply(None, _status_reason(raw, status))
        try:
            parsed = json.loads(raw)
        except (json.JSONDecodeError, TypeError, UnicodeDecodeError):
            return ForecastReply(None, "The reply was not JSON")
        if isinstance(parsed, dict) and parsed.get("error") is True:
            return ForecastReply(None, _open_meteo_reason(parsed))
        return ForecastReply(parsed, None)


def _http_reason(exc: HTTPError) -> str:
    """Name an HTTP error, preferring Open-Meteo's own sentence.

    Args:
        exc: The error raised by ``urlopen``.

    Returns:
        The error body's reason, or the status line.
    """
    try:
        raw = exc.read()
    except (OSError, ValueError):
        raw = b""
    code = exc.code if isinstance(exc.code, int) else 0
    return _status_reason(raw, code)


def _status_reason(raw: bytes, status: int) -> str:
    """Name a non-success status.

    Args:
        raw: Response body. An Open-Meteo error object supplies its reason.
        status: HTTP status code.

    Returns:
        The error sentence, or the status line.
    """
    named = _reason_from_body(raw)
    if named is not None:
        return named
    return f"Open-Meteo returned HTTP {status}"


def _reason_from_body(raw: bytes) -> str | None:
    """Read an Open-Meteo error sentence from a body.

    Args:
        raw: Response bytes.

    Returns:
        The sentence when the body is an error object. None otherwise.
    """
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, TypeError, UnicodeDecodeError):
        return None
    if isinstance(parsed, dict) and parsed.get("error") is True:
        return _open_meteo_reason(parsed)
    return None


def _open_meteo_reason(payload: dict[str, object]) -> str:
    """Shorten Open-Meteo's ``reason`` string.

    Args:
        payload: An error object.

    Returns:
        The reason, at most 120 characters, or a fixed sentence when
        the field is missing.
    """
    reason = payload.get("reason")
    if not isinstance(reason, str):
        return _REJECTED
    text = " ".join(reason.split())
    if text == "":
        return _REJECTED
    if len(text) <= _REASON_LIMIT:
        return text
    return text[: _REASON_LIMIT - 3].rstrip() + "..."


def _timed_out(exc: BaseException) -> bool:
    """Report whether a socket error is a timeout.

    Args:
        exc: The error from ``urlopen``.

    Returns:
        True when the message or the wrapped error is a timeout.
    """
    reason = getattr(exc, "reason", None)
    if isinstance(reason, TimeoutError):
        return True
    text = str(reason if reason is not None else exc).lower()
    return "timed out" in text or "timeout" in text
