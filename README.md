# TraceSRL Multi-Agent Adaptive Learning Support

An AI-assisted learning system with an interactive workspace, an AI tutor, answer evaluation, and learning activity tracking. It uses three agents: **Tutor** answers questions, **Evaluator** provides feedback on submitted answers, and **Facilitator** offers proactive support based on activity context.

## Features

- Enter a learning task and answer in the workspace; save and resume previous sessions.
- Chat with the AI Tutor and request feedback on an answer.
- Record events such as session start and end, messages, answer edits, copy and paste actions, and tab switches.
- View diagnostic alerts and an activity timeline in the Control Panel.
- Store interaction events and writing snapshots as JSON Lines files under `backend-node/data/`.

## Architecture

```text
React frontend (localhost:3000)
        │ Socket.IO / HTTP
        ▼
Node.js backend (localhost:3001)
        │ HTTP POST /api/ai-chat
        ▼
FastAPI + LangGraph (localhost:8000)
        ├── Tutor agent
        ├── Evaluator agent
        └── Facilitator agent
```

FastAPI uses PostgreSQL to store LangGraph checkpoints. The agents call models through Groq. The Node.js backend stores interaction events and writing snapshots as JSON Lines files.

## Requirements

- Node.js and npm
- Python 3.10 or later
- PostgreSQL accessible to the Python backend
- A Groq API key

## Installation

### 1. Set up the Python backend

From the repository root, open PowerShell and run:

```powershell
cd backend-python
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Create `backend-python/.env` with your credentials:

```env
GROQ_API_KEY=your_groq_api_key
DATABASE_URL=postgresql://username:password@localhost:5432/database_name
```

Replace the example values with your own. Do not commit `.env` to GitHub.

### 2. Set up the Node.js backend

In a separate PowerShell window, from the repository root:

```powershell
cd backend-node
npm install
```

### 3. Set up the frontend

In a third PowerShell window, from the repository root:

```powershell
cd frontend
npm install
```

## Run the application

Run each component in its own PowerShell window. Start the Python backend first so it is ready to receive AI requests.

```powershell
# Window 1 — from the repository root
cd backend-python
.venv\Scripts\Activate.ps1
python main.py
```

```powershell
# Window 2 — from the repository root
cd backend-node
npm run dev
```

```powershell
# Window 3 — from the repository root
cd frontend
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser. The Node.js backend runs at `http://localhost:3001`, and the FastAPI backend runs at `http://localhost:8000`.

## Project structure

```text
.
├── backend-node/       # Express, Socket.IO, event logging, and writing snapshots
├── backend-python/     # FastAPI, LangGraph, and AI agents
│   ├── agents/         # Tutor, Evaluator, and Facilitator
│   └── core/           # Agent state and graph orchestration
└── frontend/           # React user interface
```

## Notes

- Install dependencies separately in `backend-node` and `frontend`. Do not commit `node_modules`, `.venv`, or `__pycache__` directories.
- `backend-node/data/` is created when the application records events or writing snapshots. Back it up if you need to preserve local data.
- The current configuration uses fixed `localhost` addresses and ports in the source code. Update the configuration if running the components on different machines or environments.
