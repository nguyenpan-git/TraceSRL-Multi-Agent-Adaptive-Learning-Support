from langgraph.graph import StateGraph, END
from langgraph.checkpoint.memory import MemorySaver
from core.state import AgentState
from agents.tutor_agent import tutor_node
from agents.facilitator_agent import facilitator_node
from agents.evaluator_agent import evaluator_node

def router(state):
    """
    Deciding which Agent to call based on Node.js events.
    """
    if state["trigger_type"] == "proactive":
        return "facilitator"
    elif state["trigger_type"] == "evaluation":
        return "evaluator"
    return "tutor"

def build_graph(checkpointer):
    workflow = StateGraph(AgentState)

    workflow.add_node("tutor", tutor_node)
    workflow.add_node("facilitator", facilitator_node)
    workflow.add_node("evaluator", evaluator_node)

    workflow.set_conditional_entry_point(
        router,
        {
            "tutor": "tutor",
            "facilitator": "facilitator",
            "evaluator": "evaluator"
        }
    )

    workflow.add_edge("tutor", END)
    workflow.add_edge("facilitator", END)
    workflow.add_edge("evaluator", END)

    return workflow.compile(checkpointer=checkpointer)