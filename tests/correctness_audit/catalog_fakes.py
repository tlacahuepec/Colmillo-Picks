"""In-memory fakes for the external odds catalog used by the correctness-audit tests."""

from __future__ import annotations

from typing import Any

from services.catalog.providers import ProviderResult, ProviderStatus


class StaticOddsProvider:
    """Serves fixed player props, like a sportsbook feed that always answers."""

    provider_name = "static-odds"

    def __init__(self, player_props: list[dict[str, Any]]) -> None:
        self._player_props = player_props

    def fetch(self, request: Any) -> ProviderResult:
        return ProviderResult(
            provider=self.provider_name,
            status=ProviderStatus.AVAILABLE,
            retrieved_at="2026-06-15T18:00:00Z",
            facts={"player_props": list(self._player_props)},
        )


class EchoHitsOddsProvider(StaticOddsProvider):
    """Offers a 0.5 hits line for every player named in the request."""

    def fetch(self, request: Any) -> ProviderResult:
        names = [name.strip() for name in request.parameters.get("players", "").split(",") if name.strip()]
        self._player_props = [{"player_name": name, "market": "hits", "line": 0.5} for name in names]
        return super().fetch(request)
