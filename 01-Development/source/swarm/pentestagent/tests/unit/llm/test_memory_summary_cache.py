import asyncio

from pentestagent.llm.memory import ConversationMemory


def _make_memory():
    memory = ConversationMemory(
        max_tokens=100,
        reserve_ratio=1.0,
        recent_to_keep=2,
        summarize_threshold=0.0,
    )
    memory._count_tokens = lambda message: 10
    return memory


def test_get_messages_with_summary_summarizes_only_newly_aged_messages():
    memory = _make_memory()
    calls = []

    async def llm(prompt):
        calls.append(prompt)
        return f"summary-{len(calls)}"

    messages = [{"role": "user", "content": f"m{i}"} for i in range(4)]
    asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 1
    assert "m0" in calls[0] and "m1" in calls[0]

    messages.append({"role": "user", "content": "m2"})
    result = asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 2
    assert "m2" in calls[1]
    assert "m0" not in calls[1] and "m1" not in calls[1]
    assert "summary-1" in result[0]["content"]
    assert "summary-2" in result[0]["content"]


def test_get_messages_with_summary_reuses_cache_without_new_messages():
    memory = _make_memory()
    calls = []

    async def llm(prompt):
        calls.append(prompt)
        return "summary"

    messages = [{"role": "user", "content": f"m{i}"} for i in range(4)]
    asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 1

    asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 1


def test_get_messages_with_summary_resummarizes_when_history_shrinks():
    memory = _make_memory()
    calls = []

    async def llm(prompt):
        calls.append(prompt)
        return f"summary-{len(calls)}"

    messages = [{"role": "user", "content": f"m{i}"} for i in range(6)]
    asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 1

    messages = [{"role": "user", "content": f"n{i}"} for i in range(4)]
    asyncio.run(memory.get_messages_with_summary(messages, llm))
    assert len(calls) == 2
    assert "n0" in calls[1] and "m0" not in calls[1]
