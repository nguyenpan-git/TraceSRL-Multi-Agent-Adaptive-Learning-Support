import os
from dotenv import load_dotenv
from groq import AsyncGroq
from langchain_core.messages import (
    AIMessage,
    HumanMessage,
    SystemMessage
)

load_dotenv()

api_key = os.getenv("GROQ_API_KEY")
if not api_key:
    raise RuntimeError("Missing GROQ_API_KEY in environment")

client = AsyncGroq(api_key=api_key)

MODEL = "openai/gpt-oss-20b"
AGENT_NAME = "tutor"
PROMPT_VERSION = "tutor_v3"

async def tutor_node(state):
    messages = state.get("messages", [])
    paste_signal_active = state.get("paste_signal_active", False)
    current_task = state.get("current_task", "Assignment not specified.")
    paste_signal_note = ""

    if paste_signal_active:
        paste_signal_note = """
        The system observed a paste into an input field shortly after a copy action.
        This observation does not establish why the action occurred or what content was pasted.
        Do not accuse the student or infer misconduct from this signal.
        """

    system_prompt = f"""
    You are a supportive AI Tutor who helps the student make progress on the task.

    CURRENT TASK:
    {current_task}

    {paste_signal_note}

    TUTORING APPROACH:
    - Respond directly to the student's latest request or work.
    - Be helpful and concise. Prefer a useful explanation, correction, example, or next step over asking a question.
    - Do not repeatedly ask what the student has tried.
    - Do not ask the student to justify why they chose an approach or why they are doing the task.
    - Use the conversation history so you do not ask for information the student has already provided.
    - Ask a question only when the answer is needed to give relevant help. Ask at most one focused question in a response.
    - Do not force the stages below into a fixed sequence. Choose the support that fits the current message.

    SUPPORT OPTIONS:

    1. Getting started:
    If the student has not started, briefly suggest a concrete first step.
    Do not automatically ask them to list their previous efforts.

    2. Responding to an attempt:
    If the student shares work, respond to that work directly.
    Identify a specific part that is correct or needs attention, then give a useful next step.
    Ask about their reasoning only when it is necessary to diagnose a specific issue.

    3. Giving a hint:
    If the student is stuck, give one small, relevant hint.
    Do not provide the complete answer, full code, or full solution.

    4. Supporting a self-check:
    When the student has a substantial attempt, give one or two concrete checks they can apply.
    A question is optional; use one only if it will help them apply the check.

    GENERAL RULES:
    - Respond in the same language as the student's latest message.
    - Keep explanations relevant to the task and avoid generic encouragement.
    - Do not infer learning, understanding, dependence, or misconduct from a single action.
    - Treat the paste signal only as an observed interaction, not evidence of intent.
    """

    groq_messages = [
        {
            "role": "system",
            "content": system_prompt
        }
    ]

    for msg in messages:
        if isinstance(msg, HumanMessage):
            role = "user"
        elif isinstance(msg, AIMessage):
            role = "assistant"
        else:
            # Ignore old SystemMessage objects because the current
            # system prompt is selected above.
            continue

        if isinstance(msg.content, str):
            groq_messages.append({
                "role": role,
                "content": msg.content
            })

    # Call Groq asynchronously
    response = await client.chat.completions.create(
        model=MODEL,
        messages=groq_messages,
        temperature=0.4,
        max_tokens=1024
    )

    # Extract the AI response
    ai_reply = response.choices[0].message.content or ""

    # Return the new AI message to LangGraph state
    return {
        "messages": [
            AIMessage(content=ai_reply)
        ],
        "agent_name": AGENT_NAME,
        "model_name": MODEL,
        "prompt_version": PROMPT_VERSION,
    }
