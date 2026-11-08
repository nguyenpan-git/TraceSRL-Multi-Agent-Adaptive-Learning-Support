import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel
from langchain_core.messages import HumanMessage
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

from core.graph import build_graph

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise RuntimeError("Missing DATABASE_URL environment variable")

    async with AsyncPostgresSaver.from_conn_string(database_url) as saver:
        await saver.setup()
        app.state.ai_app = build_graph(saver)
        yield

app = FastAPI(lifespan=lifespan)

class ChatRequest(BaseModel):
    learnerID: str
    taskID: str
    sessionID: str
    message: str = ""
    paste_signal_active: bool = False
    trigger_type: str = "chat" # chat (user chat) or proactive (self-activating system)
    event_context: str = "" # idle (deadlock) or distracted 
    task_context: str = ""
    current_task: str = ""

@app.post("/api/ai-chat")
async def ai_chat_engine(payload: ChatRequest, http_request: Request):
    ids = [
        payload.learnerID,
        payload.taskID,
        payload.sessionID,
    ]

    if any(not value.strip() for value in ids):
        raise HTTPException(
            status_code=400,
            detail="learnerID, taskID and sessionID must not be empty"
        )
    
    thread_id = (
        f"{payload.learnerID.strip()}::"
        f"{payload.taskID.strip()}::"
        f"{payload.sessionID.strip()}"
    )
    config = {"configurable": {"thread_id": thread_id}}

    # Initialize the input state
    initial_state = {
        "student_id": payload.learnerID,
        "taskID": payload.taskID,
        "sessionID": payload.sessionID,
        "messages": (
            [HumanMessage(content=payload.message.strip())]
            if payload.message.strip()
            else []
        ),
        "paste_signal_active": payload.paste_signal_active,
        "trigger_type": payload.trigger_type,
        "event_context": payload.event_context,
        "task_context": payload.task_context,
        "current_task": payload.current_task,
        "student_answer": (
            payload.message.strip() 
            if payload.trigger_type == "evaluation" 
            else ""
        ),
        "agent_name": "",
        "model_name": "",
        "prompt_version": "",
    }

    try:
        # Run the LangGraph asynchronously
        final_state = await http_request.app.state.ai_app.ainvoke(
            initial_state,
            config=config,
        )

        # Retrieve the messages produced by the graph
        messages = final_state.get("messages", [])

        if not messages:
            raise RuntimeError("LangGraph returned no messages")

        # Extract the lastest messages
        ai_reply = messages[-1].content

        if not isinstance(ai_reply, str):
            ai_reply = str(ai_reply)

        # Determine the response type
        response_type = (
            "proactive"
            if payload.trigger_type == "proactive"
            else "paste_signal_support"
            if payload.paste_signal_active
            else "normal"
        )

        # Return the result to Node.js
        return {
            "reply": ai_reply,
            "status": "success",
            "type": response_type,
            "learnerID": payload.learnerID,
            "taskID": payload.taskID,
            "sessionID": payload.sessionID,
            "agentName": final_state.get("agent_name"),
            "modelName": final_state.get("model_name"),
            "promptVersion": final_state.get("prompt_version"),
            "triggerType": payload.trigger_type,
        }

    except Exception as exc:
        logger.exception("AI graph execution failed")

        raise HTTPException(
            status_code=502,
            detail="AI graph execution failed"
        ) from exc

if __name__ == "__main__":
    import asyncio
    import uvicorn

    async def serve():
        config = uvicorn.Config(
            app,
            host="127.0.0.1",
            port=8000,
        )
        server = uvicorn.Server(config)
        await server.serve()

    asyncio.run(
        serve(),
        loop_factory=asyncio.SelectorEventLoop,
    )