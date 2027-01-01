"""Tests for sport-aware match discovery."""

from __future__ import annotations

import json

import pytest

from llm.client import LLMError
from llm.intelligence_prompt_builder import (
    build_daily_intelligence_user_prompt,
    build_match_discovery_user_prompt,
)
from match_discovery import MatchDiscoveryClient, MatchDiscoveryValidationError


class _FakeLLMClient:
    def __init__(self, responses: dict[str, dict | Exception], *, grounded: bool = True) -> None:
        self._responses = responses
        self._grounded = grounded
        self.calls: list[dict] = []
        self.last_sources: list[dict[str, str]] = []

    def generate_structured(self, *, system_prompt: str, user_prompt: str, schema: dict) -> dict:
        payload = json.loads(user_prompt)
        sport = payload["sports"][0]
        self.calls.append({
            "sport": sport,
            "system_prompt": system_prompt,
            "user_prompt": user_prompt,
            "schema": schema,
        })
        response = self._responses[sport]
        if isinstance(response, Exception):
            raise response
        if self._grounded:
            grouped = response.get("sports") or response.get("grouped_by_sport") or {}
            payload = grouped.get(sport, {}) if isinstance(grouped, dict) else response
            if not payload and isinstance(response.get("matches"), list):
                payload = response
            matches = payload.get("matches", []) if isinstance(payload, dict) else []
            self.last_sources = [
                {"url": source["url"], "title": source.get("label", "source")}
                for match in matches
                for source in match.get("sources", []) if isinstance(match, dict) and isinstance(source, dict)
                if isinstance(source.get("url"), str)
            ]
        else:
            self.last_sources = []
        return response


def _discovery_response(sport: str) -> dict:
    return {
        "schema_version": "v1.0.0",
        "date_utc": "2030-06-01",
        "generated_at_utc": "2030-06-01T12:00:00Z",
        "provider": "fake",
        "model": "fake-model",
        "sports": {
            sport: {
                "matches": [
                    {
                        "home_team": "Arsenal",
                        "away_team": "Liverpool",
                        "event_date": "2030-06-01",
                        "league": "premier_league",
                        "competition": "Premier League",
                        "kickoff_utc": "2030-06-01T19:00:00Z",
                        "importance": "high",
                        "notes": "Title-race leverage",
                        "sources": [
                            {"label": "fixture list", "url": "https://example.com/fixture"}
                        ],
                        "data_quality": {
                            "confidence": "medium",
                            "missing_fields": ["confirmed_lineups"],
                        },
                    }
                ]
            }
        },
    }


def test_match_discovery_prompt_supports_multiple_sports_without_breaking_daily_prompt() -> None:
    raw = build_match_discovery_user_prompt(
        date_utc="2026-06-01",
        sports=["soccer", "basketball"],
        limit_per_sport=3,
    )
    parsed = json.loads(raw)

    assert parsed["sports"] == ["soccer", "basketball"]
    assert parsed["limit_per_sport"] == 3
    assert "grouped_by_sport" in parsed["required_json_shape"]

    daily_shape = json.loads(
        build_daily_intelligence_user_prompt(date_utc="2026-06-01", top_n=5)
    )["required_json_shape"]
    assert "top_matches" in daily_shape


def test_discover_matches_normalizes_grouped_llm_response() -> None:
    fake_llm = _FakeLLMClient({"soccer": _discovery_response("soccer")})
    client = MatchDiscoveryClient(client=fake_llm)

    result = client.discover_matches(
        date_utc="2030-06-01",
        sports=["soccer"],
        limit_per_sport=5,
    )

    match = result["results"]["soccer"]["matches"][0]
    assert match["home_team"] == "Arsenal"
    assert match["away_team"] == "Liverpool"
    assert match["event_date"] == "2030-06-01"
    assert match["source_provider"] == "fake"
    assert match["source_model"] == "fake-model"
    assert match["sources"][0]["label"] == "fixture list"
    assert match["data_quality"]["confidence"] == "medium"


def test_discovery_applies_user_league_priority_after_verification() -> None:
    response = _discovery_response("soccer")
    response["sports"]["soccer"]["matches"].append({
        **response["sports"]["soccer"]["matches"][0],
        "home_team": "Roma", "away_team": "Lyon", "league": "europa_league",
        "competition": "UEFA Europa League", "kickoff_utc": "2030-06-01T21:00:00Z",
    })
    fake_llm = _FakeLLMClient({"soccer": response})
    result = MatchDiscoveryClient(client=fake_llm).discover_matches(
        date_utc="2030-06-01", sports=["soccer"], limit_per_sport=2,
        league_priorities={"soccer": {"premier_league": 10, "europa_league": 95}},
    )
    assert result["results"]["soccer"]["matches"][0]["league"] == "europa_league"


def test_discover_matches_keeps_successful_sports_when_one_provider_call_fails() -> None:
    fake_llm = _FakeLLMClient({
        "soccer": _discovery_response("soccer"),
        "basketball": LLMError("provider timeout"),
    })
    client = MatchDiscoveryClient(client=fake_llm)

    result = client.discover_matches(
        date_utc="2030-06-01",
        sports=["soccer", "basketball"],
        limit_per_sport=2,
    )

    assert result["results"]["soccer"]["matches"]
    assert result["results"]["soccer"]["error"] is None
    assert result["results"]["basketball"]["matches"] == []
    assert "provider timeout" in result["results"]["basketball"]["error"]


def test_discover_matches_validates_sports_and_limit() -> None:
    client = MatchDiscoveryClient(client=_FakeLLMClient({}))

    with pytest.raises(MatchDiscoveryValidationError, match="Unsupported sport"):
        client.discover_matches(date_utc="2026-06-01", sports=["cricket"], limit_per_sport=2)

    with pytest.raises(MatchDiscoveryValidationError, match="limit_per_sport"):
        client.discover_matches(date_utc="2026-06-01", sports=["soccer"], limit_per_sport=11)


def test_discover_matches_filters_out_wrong_date_matches() -> None:
    response = {
        "sports": {
            "soccer": {
                "matches": [
                    {
                        "home_team": "Arsenal",
                        "away_team": "Liverpool",
                        "event_date": "2030-06-01",
                        "league": "premier_league",
                        "kickoff_utc": "2030-06-01T19:00:00Z",
                        "importance": "high",
                        "sources": [{"label": "fixture", "url": "https://example.com/arsenal-liverpool"}],
                    },
                    {
                        "home_team": "Barca",
                        "away_team": "Madrid",
                        "event_date": "2030-06-02",
                        "league": "la_liga",
                        "kickoff_utc": "2030-06-02T20:00:00Z",
                        "importance": "high",
                        "sources": [{"label": "fixture", "url": "https://example.com/barca-madrid"}],
                    },
                    {
                        "home_team": "Bayern",
                        "away_team": "Dortmund",
                        "event_date": "2030-05-31",
                        "league": "bundesliga",
                        "kickoff_utc": "2030-05-31T18:00:00Z",
                        "importance": "high",
                        "sources": [{"label": "fixture", "url": "https://example.com/bayern-dortmund"}],
                    },
                ]
            }
        },
    }
    client = MatchDiscoveryClient(client=_FakeLLMClient({"soccer": response}))

    result = client.discover_matches(date_utc="2030-06-01", sports=["soccer"], limit_per_sport=5)

    matches = result["results"]["soccer"]["matches"]
    assert len(matches) == 1
    assert matches[0]["home_team"] == "Arsenal"


def test_discover_matches_preserves_informational_error_from_llm() -> None:
    """When the LLM returns matches with a per-sport informational note, it is preserved."""
    response = {
        "sports": {
            "soccer": {
                "matches": [
                    {
                        "home_team": "Norway",
                        "away_team": "Sweden",
                        "event_date": "2030-06-01",
                        "league": "premier_league",
                        "kickoff_utc": "2030-06-01T18:00:00Z",
                        "importance": "medium",
                        "sources": [{"label": "fixture", "url": "https://example.com/norway-sweden"}],
                    },
                ],
                "error": "Limited verifiable match information available for 2030-06-01.",
            }
        },
    }
    client = MatchDiscoveryClient(client=_FakeLLMClient({"soccer": response}))

    result = client.discover_matches(date_utc="2030-06-01", sports=["soccer"], limit_per_sport=5)

    soccer = result["results"]["soccer"]
    assert len(soccer["matches"]) == 1
    assert soccer["error"] == "Limited verifiable match information available for 2030-06-01."


def test_discovery_uses_provider_evidence_but_withholds_incomplete_fixture_candidates() -> None:
    response = {
        "sports": {
            "soccer": {
                "matches": [
                    {"home_team": "Arsenal", "away_team": "Liverpool", "event_date": "2030-06-01", "league": "premier_league", "kickoff_utc": "2030-06-01T18:00:00Z"},
                    {"home_team": "Barcelona", "away_team": "Real Madrid", "event_date": "2030-06-01", "league": "la_liga", "sources": [{"label": "fixture", "url": "https://example.com/el-clasico"}]},
                ]
            }
        }
    }
    client = MatchDiscoveryClient(client=_FakeLLMClient({"soccer": response}))

    sport_result = client.discover_matches(date_utc="2030-06-01", sports=["soccer"], limit_per_sport=5)["results"]["soccer"]

    assert [match["home_team"] for match in sport_result["matches"]] == ["Arsenal"]
    assert sport_result["matches"][0]["sources"][0]["grounded"] is True
    assert sport_result["data_quality"] == {
        "status": "verified",
        "verified_count": 1,
        "rejected_counts": {"missing_kickoff": 1},
    }


def test_discovery_withholds_model_authored_url_without_provider_grounding() -> None:
    response = {"sports": {"soccer": {"matches": [{"home_team": "Arsenal", "away_team": "Liverpool", "event_date": "2030-06-01", "league": "premier_league", "kickoff_utc": "2030-06-01T18:00:00Z", "sources": [{"label": "fixture", "url": "https://example.com/arsenal-liverpool"}]}]}}}
    client = MatchDiscoveryClient(client=_FakeLLMClient({"soccer": response}, grounded=False))

    sport_result = client.discover_matches(date_utc="2030-06-01", sports=["soccer"], limit_per_sport=5)["results"]["soccer"]

    assert sport_result["matches"] == []
    assert sport_result["data_quality"]["status"] == "unavailable"
    assert sport_result["data_quality"]["rejected_counts"] == {"missing_citation": 1}


def test_discovery_uses_provider_grounding_when_model_omits_the_citation() -> None:
    from match_discovery import _normalize_sport_result

    result = _normalize_sport_result(
        raw={
            "grounding_sources": [{"title": "Official schedule", "url": "https://example.com/schedule"}],
            "sports": {"nfl": {"matches": [{
                "home_team": "A", "away_team": "B", "event_date": "2030-06-01",
                "league": "nfl", "kickoff_utc": "2030-06-01T19:00:00Z",
            }]}},
        }, sport="nfl", date_utc="2030-06-01", limit_per_sport=3,
    )

    assert result["matches"][0]["sources"] == [{"label": "Official schedule", "url": "https://example.com/schedule", "grounded": True}]


def test_discovery_retains_unknown_competition_with_a_stable_key() -> None:
    from match_discovery import _normalize_match

    match = _normalize_match(
        item={"home_team": "Mexico", "away_team": "USA", "competition": "International Friendly"},
        sport="soccer", date_utc="2030-06-01", source_provider=None, source_model=None,
        fallback_sources=[], grounding_sources=[],
    )
    assert match["league"] == "international_friendly"


class TestMatchesRequestedDateFilter:
    """Tests for _matches_requested_date timezone and edge-case handling."""

    def test_filter_rejects_match_when_kickoff_utc_is_previous_local_day(self):
        from match_discovery import _matches_requested_date

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-05T23:00:00Z"}
        assert _matches_requested_date(match, "2026-06-06", timezone="America/Chicago") is False

    def test_filter_accepts_match_when_kickoff_utc_converts_to_requested_local_day(self):
        from match_discovery import _matches_requested_date

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T03:00:00Z"}
        assert _matches_requested_date(match, "2026-06-06", timezone="America/Chicago") is True

    def test_filter_rejects_match_with_no_date_fields(self):
        from match_discovery import _matches_requested_date

        match = {"home_team": "Arsenal", "away_team": "Chelsea"}
        assert _matches_requested_date(match, "2026-06-06") is False

    def test_filter_still_works_without_timezone(self):
        from match_discovery import _matches_requested_date

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-06T19:00:00Z"}
        assert _matches_requested_date(match, "2026-06-06") is True

    def test_filter_without_timezone_rejects_wrong_utc_date(self):
        from match_discovery import _matches_requested_date

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T03:00:00Z"}
        assert _matches_requested_date(match, "2026-06-06") is False

    def test_event_date_takes_priority_over_kickoff_utc(self):
        from match_discovery import _matches_requested_date

        match = {
            "home_team": "Arsenal",
            "away_team": "Chelsea",
            "event_date": "2026-06-06",
            "kickoff_utc": "2026-06-07T03:00:00Z",
        }
        assert _matches_requested_date(match, "2026-06-06", timezone="America/Chicago") is True

    def test_event_date_mismatch_rejects(self):
        from match_discovery import _matches_requested_date

        match = {
            "home_team": "Arsenal",
            "away_team": "Chelsea",
            "event_date": "2026-06-05",
            "kickoff_utc": "2026-06-06T01:00:00Z",
        }
        assert _matches_requested_date(match, "2026-06-06") is False


class TestPastMatchFiltering:
    """Tests for _is_match_upcoming — filters out matches that already started."""

    def test_past_match_filtered_out(self):
        from datetime import datetime, timezone
        from match_discovery import _is_match_upcoming

        now = datetime(2026, 6, 7, 20, 0, 0, tzinfo=timezone.utc)
        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T18:00:00Z"}
        assert _is_match_upcoming(match, now=now) is False

    def test_future_match_kept(self):
        from datetime import datetime, timezone
        from match_discovery import _is_match_upcoming

        now = datetime(2026, 6, 7, 16, 0, 0, tzinfo=timezone.utc)
        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T18:00:00Z"}
        assert _is_match_upcoming(match, now=now) is True

    def test_match_within_buffer_kept(self):
        from datetime import datetime, timezone
        from match_discovery import _is_match_upcoming

        now = datetime(2026, 6, 7, 18, 5, 0, tzinfo=timezone.utc)
        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T18:00:00Z"}
        assert _is_match_upcoming(match, now=now, buffer_minutes=15) is True

    def test_match_past_buffer_filtered(self):
        from datetime import datetime, timezone
        from match_discovery import _is_match_upcoming

        now = datetime(2026, 6, 7, 18, 20, 0, tzinfo=timezone.utc)
        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "2026-06-07T18:00:00Z"}
        assert _is_match_upcoming(match, now=now, buffer_minutes=15) is False

    def test_match_without_kickoff_utc_kept(self):
        from match_discovery import _is_match_upcoming

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "event_date": "2026-06-07"}
        assert _is_match_upcoming(match) is True

    def test_invalid_kickoff_utc_kept(self):
        from match_discovery import _is_match_upcoming

        match = {"home_team": "Arsenal", "away_team": "Chelsea", "kickoff_utc": "not-a-date"}
        assert _is_match_upcoming(match) is True


class TestBasketballDiscoveryCriteria:
    """Basketball discovery should only include NBA, WNBA, and international cups."""

    def test_basketball_criteria_includes_nba_and_wnba(self) -> None:
        raw = build_match_discovery_user_prompt(
            date_utc="2026-06-08",
            sports=["basketball"],
            limit_per_sport=3,
        )
        parsed = json.loads(raw)
        criteria = parsed["selection_criteria_by_sport"]["basketball"]
        criteria_text = " ".join(criteria).lower()
        assert "nba" in criteria_text
        assert "wnba" in criteria_text

    def test_basketball_criteria_includes_international_cups(self) -> None:
        raw = build_match_discovery_user_prompt(
            date_utc="2026-06-08",
            sports=["basketball"],
            limit_per_sport=3,
        )
        parsed = json.loads(raw)
        criteria = parsed["selection_criteria_by_sport"]["basketball"]
        criteria_text = " ".join(criteria).lower()
        assert "olympic" in criteria_text or "fiba" in criteria_text

    def test_basketball_criteria_excludes_minor_leagues(self) -> None:
        raw = build_match_discovery_user_prompt(
            date_utc="2026-06-08",
            sports=["basketball"],
            limit_per_sport=3,
        )
        parsed = json.loads(raw)
        criteria = parsed["selection_criteria_by_sport"]["basketball"]
        first_criterion = criteria[0].lower()
        assert "euroleague" not in first_criterion
        assert "ncaab" not in first_criterion

    def test_basketball_criteria_has_exclusion_rule(self) -> None:
        raw = build_match_discovery_user_prompt(
            date_utc="2026-06-08",
            sports=["basketball"],
            limit_per_sport=3,
        )
        parsed = json.loads(raw)
        criteria = parsed["selection_criteria_by_sport"]["basketball"]
        criteria_text = " ".join(criteria).lower()
        assert "exclude" in criteria_text or "do not include" in criteria_text


class TestMatchDiscoveryClientConfig:
    """Tests for MatchDiscoveryClient.from_env configuration."""

    def test_gemini_client_uses_sufficient_max_output_tokens(self, monkeypatch):
        monkeypatch.setenv("GEMINI_API_KEY", "fake-key")
        captured = {}

        import llm.gemini_client as gemini_mod
        original_init = gemini_mod.GeminiLLMClient.__init__

        def _capture_init(self, **kwargs):
            captured.update(kwargs)
            original_init(self, **kwargs)

        monkeypatch.setattr(gemini_mod.GeminiLLMClient, "__init__", _capture_init)

        from match_discovery import MatchDiscoveryClient
        MatchDiscoveryClient.from_env(provider="gemini")

        assert captured.get("max_output_tokens", 0) >= 4000


class TestMatchDiscoveryLeagueNormalization:
    @pytest.mark.parametrize(
        "input_league,expected_league",
        [
            ("spanish_la_liga", "la_liga"),
            ("Spanish La Liga", "la_liga"),
            ("english_premier_league", "premier_league"),
            ("french_ligue_1", "ligue_1"),
            ("italian_serie_a", "serie_a"),
            ("german_bundesliga", "bundesliga"),
            ("anothergerman_bundesliga", "bundesliga"),
            ("uefa_champions_league", "champions_league"),
            ("major_league_soccer", "mls"),
        ],
    )
    def test_normalize_match_normalizes_league_keys(self, input_league: str, expected_league: str) -> None:
        from match_discovery import _normalize_match
        item = {
            "home_team": "Team A",
            "away_team": "Team B",
            "event_date": "2030-06-01",
            "league": input_league,
            "competition": "Some Competition",
        }
        normalized = _normalize_match(
            item=item,
            sport="soccer",
            date_utc="2030-06-01",
            source_provider="fake",
            source_model="fake-model",
            fallback_sources=[],
        )
        assert normalized["league"] == expected_league

    def test_normalize_match_infers_league_from_competition(self) -> None:
        from match_discovery import _normalize_match
        item = {
            "home_team": "Real Madrid",
            "away_team": "Barcelona",
            "event_date": "2030-06-01",
            "league": None,
            "competition": "Spanish La Liga",
        }
        normalized = _normalize_match(
            item=item,
            sport="soccer",
            date_utc="2030-06-01",
            source_provider="fake",
            source_model="fake-model",
            fallback_sources=[],
        )
        assert normalized["league"] == "la_liga"

    def test_discover_matches_supports_limit_up_to_10(self) -> None:
        ten_matches = [
            {
                "home_team": f"Home {i}",
                "away_team": f"Away {i}",
                "event_date": "2030-06-01",
                "league": "spanish_la_liga",
                "competition": "La Liga",
                "kickoff_utc": "2030-06-01T15:00:00Z",
                "sources": [{"label": "fixture", "url": f"https://example.com/{i}"}],
            }
            for i in range(10)
        ]
        fake_llm = _FakeLLMClient({"soccer": {"matches": ten_matches}})
        client = MatchDiscoveryClient(client=fake_llm)
        result = client.discover_matches(
            date_utc="2030-06-01",
            sports=["soccer"],
            limit_per_sport=10,
        )
        soccer_matches = result["results"]["soccer"]["matches"]
        assert len(soccer_matches) == 10
        assert all(m["league"] == "la_liga" for m in soccer_matches)
