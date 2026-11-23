"""Serve the built dashboard page beside the API."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

_UNBUILT = "The page has not been built. From the repository, run deploy/update.\n"


def default_page_dist() -> Path:
    """Return the built page directory next to the server tree.

    Returns:
        ``web/dist`` at the repository root. The directory may be absent
        until ``deploy/update`` builds it.
    """
    return Path(__file__).resolve().parents[3] / "web" / "dist"


def resolve_page_file(dist: Path, full_path: str) -> Path | None:
    """Return a file inside the built page.

    Args:
        dist: Built page directory.
        full_path: URL path without the leading slash.

    Returns:
        The file, or None when the path is empty, not a file, or outside
        ``dist``.
    """
    if full_path == "" or full_path.endswith("/"):
        return None
    root = dist.resolve()
    candidate = (root / full_path).resolve()
    if candidate != root and root not in candidate.parents:
        return None
    if candidate.is_file():
        return candidate
    return None


def install_page(app: FastAPI, dist: Path) -> None:
    """Serve ``dist`` after the API routes are registered.

    Args:
        app: Application whose ``/api`` and ``/db`` routes already exist.
        dist: Built page directory. When ``index.html`` is missing, ``/``
            names ``deploy/update`` and the API stays available.
    """
    if getattr(app.state, "page_installed", False):
        return
    app.state.page_installed = True
    index = dist / "index.html"
    if not index.is_file():

        @app.get("/", include_in_schema=False)
        def unbuilt() -> PlainTextResponse:
            """Explain that the page build is missing.

            Returns:
                503 with the update command.
            """
            return PlainTextResponse(_UNBUILT, status_code=503)

        return

    assets = dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="page-assets")

    def page(full_path: str = "") -> Response:
        """Return a built file, or the index for a page path.

        Args:
            full_path: URL path without the leading slash.

        Returns:
            The file, ``index.html`` for a path with no suffix, or 404
            for a missing file and for ``/api`` and ``/db``.
        """
        if (
            full_path == "api"
            or full_path.startswith("api/")
            or full_path == "db"
            or full_path.startswith("db/")
        ):
            return PlainTextResponse("not found", status_code=404)
        found = resolve_page_file(dist, full_path)
        if found is not None:
            return FileResponse(found)
        if full_path and Path(full_path).suffix:
            return PlainTextResponse("not found", status_code=404)
        return FileResponse(index)

    app.add_api_route("/", page, methods=["GET"], include_in_schema=False)
    app.add_api_route("/{full_path:path}", page, methods=["GET"], include_in_schema=False)
