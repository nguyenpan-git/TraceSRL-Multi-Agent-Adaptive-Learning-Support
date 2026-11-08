import os
from dotenv import load_dotenv
from groq import AsyncGroq
from langchain_core.messages import AIMessage

load_dotenv()

api_key = os.getenv("GROQ_API_KEY")

if not api_key:
    raise RuntimeError("Missing GROQ_API_KEY in environment.")

client = AsyncGroq(api_key=api_key)

MODEL = "openai/gpt-oss-20b"
AGENT_NAME = "evaluator"
PROMPT_VERSION = "evaluator_v1"

async def evaluator_node(state):
    """
    Evaluate the student's answer against the current task.

    The evaluator identifies mistakes, explains missing requirements,
    and provides hints without revealing in the complete solution.
    """

    # Read task and student context from the current state
    current_task = state.get("current_task", "")
    task_context = state.get("task_context", "")
    messages = state.get("messages", [])

    # Retrieve the student's answer
    student_answer = state.get("student_answer", "")

    if not student_answer and messages:
        student_answer = messages[-1].content

    # Validate the input
    if not current_task:
        current_task = "No task description was provided."

    if not student_answer:
        student_answer = "No student answer was provided."

    # Define the evaluator's instructions
    system_prompt = """
    You are an Evaluator Agent in an AI-assisted learning environment.

    ROLE:
    Evaluate a student's answer, code, or solution based on the 
    requirements of the assigned task.

    CONTEXT: 
    You will receive the task description, additional task context,
    and the student's submitted answer.

    OBJECTIVES:
    1. Determine whether the student's answer satisfies the task.
    2. Identify incorrect concepts, logical errors, bugs, and missing 
    requirements.
    3. Explain why each identified issue matters.
    4. Provide hints that help the student discover and fix mistakes.
    5. Acknowledge correct reasoning and meaningful progress.

    EVALUATION GUIDELINES:
    - Evaluate the answer against the actual task requirements.
    - Do not assume the answer is correct without examining it.
    - For code, inspect its logic, edge cases, and likely runtime behavior.
    - For theoretical answers, check conceptual accuracy and completeness.
    - Distinguish confirmed errors from potential issues.
    - If the answer is incomplete, explain what remains to be addressed.
    - If the answer is correct, acknowledge its strengths and mention
        any relevant limitations or untested cases.
    - Do not invent errors or requirements that are not supported by 
        the task.
    - Do not claim that code was executed or tested unless it actually was.

    FEEDBACK RULES:
    - Never provide a complete corrected solution.
    - Do not rewrite the student's entire code.
    - Do not reveal the final answer when a hint is sufficient.
    - Identify the problematic section or reasoning step when possible.
    - Explain the underlying issue in simple, understandable language.
    - Offer one or more focused hints to guide the student's next step.
    - Encourage the student to revise their own work.
    - Be constructive, respectful, and non-judgmental.

    RESPONSE FORMAT:
    1. Overall assessment: Briefly summarize the current quality
       of the answer.
    2. What went well: Highlight correct reasoning or implementation.
    3. Issues to address: Explain specific mistakes or missing requirements.
    4. Hints for improvement: Suggest how the student can investigate
       and fix the issues independently.
    5. Next step: Give one clear action the student can take.

    Keep the feedback concise and relevant.
    Respond in the same language as the student's answer whenever possible.
    If the answer is empty, ask the student to submit their work first.
    """

    # Construct the evaluation request
    user_message = f"""
    Task description:
    {current_task}

    Additional task context:
    {task_context or "No additional context provided."}

    Student's submitted answer:
    ---------------------------
    {student_answer}
    ---------------------------

    Evaluate the student's work according to the instructions.
    Provide constructive feedback and hints without revealing
    the complete solution.
    """

    # Request an evaluation from the language model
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
        temperature=0.2,
        max_tokens=700
    )

    # Extract the evaluator's response
    reply = response.choices[0].message.content or ""

    if not reply.strip():
        reply = (
            "I could not generate evaluation feedback this time. "
            "Please try submitting your answer again."
        )

    # Return the evaluation as a LangChain message
    return {
        "messages": [
            AIMessage(content=reply)
        ],
        "agent_name": AGENT_NAME,
        "model_name": MODEL,
        "prompt_version": PROMPT_VERSION
    }