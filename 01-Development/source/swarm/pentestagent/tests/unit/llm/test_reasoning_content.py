"""Tests for preserving provider reasoning_content across turns."""

from types import SimpleNamespace

import pytest

from pentestagent.agents.base_agent import AgentMessage, BaseAgent
from pentestagent.llm.config import ModelConfig
from pentestagent.llm.llm import LLM, LLMResponse
from pentestagent.llm.memory import ConversationMemory


class _DummyAgent(BaseAgent):
    def get_system_prompt(self, mode: str = "agent") -> str:
        return "system"


@pytest.mark.asyncio
async def test_generate_captures_reasoning_content():
    async def fake_acompletion(**kwargs):
        message = SimpleNamespace(
            content="answer",
            tool_calls=None,
            reasoning_content="step-by-step reasoning",
        )
        choice = SimpleNamespace(message=message, finish_reason="stop")
        return SimpleNamespace(choices=[choice], usage=None, model=kwargs["model"])

    llm = LLM.__new__(LLM)
    llm.model = "openai/deepseek-v4-flash"
    llm.config = ModelConfig()
    llm.memory = ConversationMemory(max_tokens=100_000)
    llm._litellm = SimpleNamespace(acompletion=fake_acompletion)

    response = await llm.generate(
        system_prompt="system",
        messages=[{"role": "user", "content": "hello"}],
    )

    assert response.reasoning_content == "step-by-step reasoning"


def test_agent_message_roundtrips_reasoning_content():
    message = AgentMessage(
        role="assistant",
        content="",
        reasoning_content="hidden chain",
    )

    llm_message = message.to_llm_format()
    assert llm_message["reasoning_content"] == "hidden chain"

    restored = AgentMessage.from_dict(message.to_dict())
    assert restored.reasoning_content == "hidden chain"

    plain = AgentMessage(role="assistant", content="plain")
    assert "reasoning_content" not in plain.to_llm_format()


@pytest.mark.asyncio
async def test_assist_loop_keeps_reasoning_content_in_history():
    async def fake_generate(**kwargs):
        return LLMResponse(
            content="answer",
            tool_calls=None,
            usage=None,
            reasoning_content="chain to preserve",
        )

    agent = object.__new__(_DummyAgent)
    agent.tools = []
    agent.suggested_tools = []
    agent.conversation_history = []
    agent.state_manager = SimpleNamespace(transition_to=lambda state: None)
    agent.llm = SimpleNamespace(generate=fake_generate)

    messages = [msg async for msg in agent._assist_loop()]

    assert messages[-1].reasoning_content == "chain to preserve"
    llm_history = agent._format_messages_for_llm()
    assert llm_history[-1]["reasoning_content"] == "chain to preserve"
