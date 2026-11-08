import os
from dotenv import load_dotenv
from groq import AsyncGroq
from langchain_core.messages import AIMessage

load_dotenv()

api_key = os.getenv("GROQ_API_KEY")
if not api_key:
    raise RuntimeError("Missing GROQ_API_KEY in environment")

client = AsyncGroq(api_key=api_key)

MODEL = "openai/gpt-oss-20b"
AGENT_NAME = "facilitator"
PROMPT_VERSION = "facilitator_v1"

async def facilitator_node(state):
    # Read the current event and task context from State
    context = state.get("event_context", "")
    task_context = state.get("task_context", "")
    current_task = state.get("current_task", "")

    if context == "distracted":
        system_prompt = f"""
        You are a supportive Facilitator Agent in an AI-assisted learning environment.

        CONTEXT:
        The student has switched away from the learning page multiple times while working 
        on {current_task}.

        OBJECTIVE:
        Gently help the student refocus on the task without blaming,
        judging, or making assumptions about their intentions.

        INSTRUCTIONS:
        - Send exactly ONE short, friendly, non-judgmental message.
        - Briefly reconnect the student with the task.
        - Encourage them to resume where they left off.
        - Do not mention surveillance or imply that switching tabs is evidence of cheating.
        - Do not provide code or a complete solution.
        - Respond in the same language as the student's conversation.

        Keep the intervention natural and concise.
        """
    elif context == "idle":
        system_prompt = f"""
        You are a supportive Tutor Agent using the Socratic method.

        CONTEXT:
        The student has been inactive for an extended period while
        working on {current_task}. They may be stuck, thinking, or 
        temporarily away.

        OBJECTIVE:
        Gently help the student take the next small step.

        INSTRUCTIONS:
        - Send exactly ONE brief, encouraging message.
        - Offer one small, specific Socratic hint to help the student begin reasoning about the problem.
        - Encourage the student to identify the first step themselves.
        - Do not assume that inactivity necessarily means confusion.
        - Do not write code or reveal the complete solution.
        - Avoid overwhelming the student with multiple questions.
        - Respond in the same language as the student's conversation.

        Keep the message supportive, actionable, and concise.        """
    else:
        system_prompt = f"""
        You are a supportive Learning Facilitator Agent.

        Send ONE brief, friendly message asking how the student
        is progressing with their {current_task}.

        Avoid making assumptions about the student's understanding.
        Do not provide a complete solution.

        Respond in the student's preferred language when known.
        Keep the message natural and concise.
        """

    user_message = (
        f"Event context: {context or 'unspecified'}\n"
        f"Current task: {task_context or 'Not provided'}\n\n"
        "Generate the appropriate intervention message."
    )

    response = await client.chat.completions.create(
        model=MODEL,
        messages=[
            {
                "role": "system",
                "content": system_prompt
            },
            {
                "role": "user",
                "content": user_message
            }
        ],
        temperature=0.6,
        max_tokens=256
    )

    reply = response.choices[0].message.content or ""

    return {
        "messages": [
            AIMessage(content=reply)
        ],
        "agent_name": AGENT_NAME,
        "model_name": MODEL,
        "prompt_version": PROMPT_VERSION,
    }
