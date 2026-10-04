"""The domain package stays free of adapters."""

from pathlib import Path


def test_domain_package_has_no_adapter_imports() -> None:
    """Domain sources do not name the web framework, sqlite, or the MQTT client."""
    root = Path(__file__).resolve().parents[1] / "src" / "watering_dashboard" / "domain"
    forbidden = ("fastapi", "sqlite3", "aiomqtt")
    for path in sorted(root.rglob("*.py")):
        text = path.read_text(encoding="utf-8")
        for token in forbidden:
            assert token not in text, f"{path.name} contains {token}"
        assert "datetime.now" not in text
