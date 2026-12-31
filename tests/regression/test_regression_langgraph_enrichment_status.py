"""Regression tests for DEF-08: LangGraph enrichment masking failures as success.

With ``COLMILLO_USE_LANGGRAPH=true`` invalid model output skipped the fallback
and was stamped "LLM enrichment applied.", and every graph fallback reached the
pipeline as ``llm_status="success"`` with ``llm_fallback_used=False``. The
non-graph paths raise instead, which the pipeline records as a failed stage.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from llm.langgraph_enrichment import run_enrichment_graph
from llm.provider_adapter import build_enrich_with_llm
from pipeline_service import run_pipeline_with_payload

FALLBACK_NOTE = "LLM enrichment failed; using deterministic results."
VALID_EXPLANATIONS = {
    "explanations": [
        {
            "player_id": "ars-8",
            "market_type": "passes",
            "recommended_side": "over",
            "confidence_band": "medium",
            "rationale": "Controls build-up against a deep block.",
            "risk_flags": [],
        }
    ]
}


def _scored_payload() -> dict[str, Any]:
    return {
        "scores": [{"player_id": "ars-8", "player": "Arsenal CM", "market": "passes", "line": 61.5}],
        "trace": {"notes": [], "llm_fallback_used": False},
    }


def _match_inputs() -> dict[str, Any]:
    return {"match": {}, "teams": [], "players": []}


class _InvalidOutputClient:
    last_grounding_metadata = None

    def generate_structured(self, *, system_prompt: str, user_prompt: str, schema: dict) -> dict:
        return {"invalid": "data"}


class _FakeOpenAIResponses:
    """Fake of the external OpenAI SDK ``responses`` resource."""

    def __init__(self, outcome: dict[str, Any] | Exception) -> None:
        self._outcome = outcome

    def parse(self, **_: Any) -> SimpleNamespace:
        if isinstance(self._outcome, Exception):
            raise self._outcome
        return SimpleNamespace(output_parsed=self._outcome, usage=None)


def _langgraph_enricher(outcome: dict[str, Any] | Exception):
    environment = {"OPENAI_API_KEY": "test-placeholder", "COLMILLO_USE_LANGGRAPH": "true"}
    return build_enrich_with_llm(
        use_llm=True,
        llm_provider="openai",
        llm_model="test-model",
        getenv=environment.get,
        openai_client_factory=lambda api_key: SimpleNamespace(responses=_FakeOpenAIResponses(outcome)),
    )


def _run_pipeline(enrich_with_llm) -> dict[str, Any]:
    deps = {
        "parse_match_query": lambda _: SimpleNamespace(
            home_team="Arsenal", away_team="Liverpool", match_date="2026-05-03"
        ),
        "build_match_input_request": lambda **_: {},
        "collect_inputs": lambda _: _match_inputs(),
        "score_props": lambda **_: _scored_payload(),
        "enrich_with_llm": enrich_with_llm,
        "render_report": lambda **_: "report",
    }
    request = {
        "match_query": "arsenal - liverpool 2026-05-03",
        "top_n": 1,
        "use_llm": True,
        "llm_provider": "openai",
        "llm_model": "test-model",
    }
    return run_pipeline_with_payload(request, deps)


def test_run_enrichment_graph_invalid_output_uses_deterministic_fallback():
    # Act
    result = run_enrichment_graph(
        scored_payload=_scored_payload(),
        match_inputs=_match_inputs(),
        top_n=1,
        client=_InvalidOutputClient(),
    )

    # Assert
    assert result["trace"]["notes"] == [FALLBACK_NOTE]
    assert result["trace"]["llm_fallback_used"] is True
    assert "llm_rationale" not in result["scores"][0]


@pytest.mark.parametrize(
    "provider_outcome",
    [{"invalid": "data"}, RuntimeError("provider unavailable")],
    ids=["invalid-output", "provider-error"],
)
def test_pipeline_langgraph_enrichment_failure_is_reported_as_failed(provider_outcome):
    # Arrange
    enrich_with_llm = _langgraph_enricher(provider_outcome)

    # Act
    payload = _run_pipeline(enrich_with_llm)

    # Assert
    trace = payload["trace"]
    assert trace["llm_status"] == "failed"
    assert trace["llm_fallback_used"] is True
    assert trace["notes"].count(FALLBACK_NOTE) == 1
    assert "LLM enrichment applied." not in trace["notes"]
    enrichment_step = next(step for step in payload["steps"] if step["name"] == "llm_enrichment")
    assert enrichment_step["status"] == "failed"


def test_pipeline_langgraph_enrichment_success_is_reported_as_success():
    # Arrange
    enrich_with_llm = _langgraph_enricher(VALID_EXPLANATIONS)

    # Act
    payload = _run_pipeline(enrich_with_llm)

    # Assert
    trace = payload["trace"]
    assert trace["llm_status"] == "success"
    assert trace["llm_fallback_used"] is False
    assert payload["scores"][0]["llm_rationale"] == "Controls build-up against a deep block."
