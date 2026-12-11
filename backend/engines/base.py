from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Optional

from backend.models import CandidateAdvice


@dataclass
class EngineDecision:
    action_mjai: dict[str, Any]
    candidates: list[CandidateAdvice] = field(default_factory=list)
    note: str = ""
    elapsed_ms: int = 0


class BaseSeatEngine(ABC):
    engine_id: str = "base"
    name: str = "Base"

    def __init__(self, player_id: int, game_mode: str = "4p-red-east"):
        self.player_id = player_id
        self.game_mode = game_mode

    @abstractmethod
    async def feed_events(
        self,
        events: list[dict[str, Any]],
        need_action: bool = False,
        obs: Any = None,
    ) -> Optional[EngineDecision]:
        """Feed incremental MJAI events visible to player_id.
        If need_action=True, return an EngineDecision (chosen MJAI action + ranked candidates).
        """
        raise NotImplementedError

    async def close(self) -> None:
        pass
