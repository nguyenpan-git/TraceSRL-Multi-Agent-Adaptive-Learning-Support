from typing import Annotated, TypedDict
from langchain_core.messages import AnyMessage
from langgraph.graph.message import add_messages

class AgentState(TypedDict):
    student_id: str
    taskID: str
    sessionID: str
    
    messages: Annotated[list[AnyMessage], add_messages]  # Append and merge chat history by message ID
    paste_signal_active: bool 
    trigger_type: str           # 'chat' or 'proactive'
    event_context: str          # 'idle' or 'distracted'
    task_context: str
    current_task: str
    student_answer: str
    next_agent: str

    agent_name: str
    model_name: str
    prompt_version: str