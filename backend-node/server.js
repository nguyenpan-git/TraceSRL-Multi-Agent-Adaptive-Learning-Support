// This backend will use Socket.io to establish a persistent connection, ready to capture student interaction data.

const { appendEvent, readEventsForSession } = require('./event-store');
const { appendWritingSnapshot } = require('./writing-snapshot-store');
const express = require('express'); // Framework Express.js to build the backend server
const http = require('http'); // Module HTTP to create an HTTP server that can work with Express and Socket.IO
const { Server } = require('socket.io'); // Server from Socket.IO to handle WebSocket connections and real-time communication with the frontend
const cors = require('cors'); // Middleware CORS to allow cross-origin requests from the frontend (React) to the backend (Node.js + Socket.IO)
const axios = require('axios'); // Library call API
const { error } = require('console');
const { emitWarning } = require('process');
require('dotenv').config(); // Load environment variables from .env file (if needed)   

const PYTHON_AI_URL = 'http://127.0.0.1:8000/api/ai-chat';
const AI_REQUEST_TIMEOUT_MS = 60000;

const app = express(); // Initialize Express application
app.use(cors()); // Allow cross-origin requests from the frontend (React) to the backend (Node.js)
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);  // Create an HTTP server that can work with Express and Socket.IO
// Initialize Socket.IO server with CORS settings to allow connections from the frontend
const io = new Server(server, {
    cors: {
        origin: 'http://localhost:3000',
        methods: ['GET', 'POST'],
    },
});

const studentSessions = new Map(); // Object to store session data for each student (userID) to track their behavior and actions

const ALLOWED_EVENT_TYPES = new Set([
    'SESSION_STARTED',
    'SESSION_ENDED',
    'TASK_STARTED',
    'IDLE_TIMEOUT',
    'COPY',
    'PASTE',
    'TEXT_SELECTION',
    'TAB_SWITCH_AWAY',
    'TAB_SWITCH_BACK',
    'AI_CHAT_SENT',
    'EVALUATION_REQUESTED',
    'AI_RESPONSE_RECEIVED',
    'ANSWER_EDITED',
    'SESSION_PAUSED',
    'SESSION_RESUMED',
]);

const ALLOWED_PAYLOAD_KEYS = new Set([
    'charCount',
    'target',
    'taskVersion',
    'reason',
    'durationMs',
    'responseType',
    'outcome',
    'agentName',
    'modelName',
    'promptVersion',
    'triggerType',
    'revisionNumber',
    'relatedAIResponseEventID',
]);

function sanitizePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {};
    }

    return Object.fromEntries(
        Object.entries(payload).filter(([key, value]) => {
            if (!ALLOWED_PAYLOAD_KEYS.has(key)) return false;

            return (
                typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean' ||
                value === null
            );
        })
    );
}

async function triggerProactiveAI(
        socket,
        learnerID,
        taskID,
        sessionID,
        eventContext,
        taskContent
    ) {
    try {
        socket.emit('ai_typing', true);

        const response = await axios.post(
            PYTHON_AI_URL,
            {
                learnerID,
                taskID,
                sessionID,
                message: '',
                paste_signal_active: false,
                trigger_type: 'proactive',
                event_context: eventContext,
                current_task: taskContent || 'Exercise not yet clear',
                task_context: taskContent || ''
            },
            { timeout: AI_REQUEST_TIMEOUT_MS }
        );

        socket.emit('chat_response', {
            text: response.data?.reply || 'The AI could not generate a response.',
            type: 'proactive',
            learnerID,
            taskID,
            sessionID,
            agentName: response.data?.agentName,
            modelName: response.data?.modelName,
            promptVersion: response.data?.promptVersion,
            triggerType: response.data?.triggerType
        });
    } catch (error) {
        console.error('[PROACTIVE ERROR]', error.response?.data || error.message);
        socket.emit('chat_response', {
            text: 'Unable to connect to the AI. Please try again.',
            type: 'error',
            learnerID,
            taskID,
            sessionID
        });
    } finally {
        socket.emit('ai_typing', false);
    }
}

function makeSessionKey(learnerID, taskID, sessionID) {
    return JSON.stringify([learnerID, taskID, sessionID]);
}

function getOrCreateStudentSession(learnerID, taskID, sessionID) {
    const sessionKey = makeSessionKey(learnerID, taskID, sessionID);

    if (!studentSessions.has(sessionKey)) {
        studentSessions.set(sessionKey, {
            learnerID,
            taskID,
            sessionID,
            lastCopyTime: 0,
            lastCopyText: '',
            tabSwitchCount: 0,
            hasRecentPasteSignal: false,
            currentTask: ''
        });
    }

    return studentSessions.get(sessionKey)
}

io.on('connection', (socket) => {
    console.log(`A user connected (Socket ID: ${socket.id})`); // Log when a user connects to the backend via Socket.IO

    // TRACE EVENT HANDLER & DIAGNOSTIC 
    socket.on('trace_event', async (eventData, acknowledge) => {
        const {
            eventID,
            schemaVersion,
            learnerID,
            taskID,
            sessionID,
            eventType,
            occurredAt,
            source,
            payload,
        } = eventData || {};

        const requiredStrings = [
            eventID,
            learnerID,
            taskID,
            sessionID,
            eventType,
            occurredAt,
            source,
        ];

        if (
            requiredStrings.some(
                (value) => typeof value !== 'string' || value.trim() === ''
            )
        ) {
            acknowledge?.({ ok: false, error: 'Missing required event fields' });
            return;
        }

        if (!ALLOWED_EVENT_TYPES.has(eventType)) {
            acknowledge?.({ ok: false, error: 'Unsupported eventType' });
            return;
        }

        const occurredAtMs = Date.parse(occurredAt);

        if (!Number.isFinite(occurredAtMs)) {
            acknowledge?.({ ok: false, error: 'Invalid occurredAt timestamp' });
            return;
        }

        const safePayload = sanitizePayload(payload);

        const storedEvent = {
            eventID,
            schemaVersion: Number(schemaVersion) || 1,
            learnerID,
            taskID,
            sessionID,
            eventType,
            occurredAt: new Date(occurredAtMs).toISOString(),
            receivedAt: new Date().toISOString(),
            source,
            payload: safePayload,
        };

        try {
            await appendEvent(storedEvent);
            acknowledge?.({ ok: true, eventID });
        } catch (error) {
            console.error('[TRACE EVENT] Could not store event:', error.message);
            acknowledge?.({ ok: false, error: 'Could not store event' });
            return;
        }

        const timestamp = occurredAt;
        const action = eventType;
        const details = safePayload;

        console.log(`[TRACE EVENT] Stored ${eventType} for task ${taskID}`);

        const session = getOrCreateStudentSession(
            learnerID,
            taskID,
            sessionID
        );
        const parsedTimestamp = Date.parse(timestamp);
        const currentTime = Number.isFinite(parsedTimestamp) ? parsedTimestamp : Date.now();

        if (typeof details.currentTask === 'string' && details.currentTask.trim()) {
            session.currentTask = details.currentTask;
        }

        // BEHAVIOR DIAGNOSTIC ENGINE
        // Save the last copy time and text for the user
        if (action === 'COPY') {
            session.lastCopyTime = currentTime;
            session.lastCopyText = typeof details.text === 'string' ? details.text : '';
            socket.emit('diagnostic_alert', {
                level: 'INFO',
                type: 'COPY_DETECTED',
                message: 'A copy action was detected.',
                learnerID
            });
        }

        // Analyze behavior when user pastes text
        if (action === 'PASTE') {
            const timeSinceCopy = currentTime - session.lastCopyTime;

            // Detect a paste into an input shortly after a copy.
            // If user copy & paste text within 5 seconds (5000ms)
            const pasteTarget = typeof details.target === 'string'
                ? details.target.toUpperCase()
                : '';
            if (timeSinceCopy >= 0 && timeSinceCopy < 5000 && ['INPUT'].includes(pasteTarget)) {
                session.hasRecentPasteSignal = true; // Mark the session as offloading

                // Send diagnostic alert to Frontend
                socket.emit('diagnostic_alert', {
                    level: 'WARNING',
                    type: 'PASTE_IN_INPUT_AFTER_COPY',
                    message: 'A paste into an input field was detected within five seconds after a copy action. This observation does not establish why the action occurred.',
                });

                setTimeout(() => {
                    session.hasRecentPasteSignal = false;
                }, 30000);
            }
        }

        // LACK OF FOCUS
        if (action === 'TAB_SWITCH_AWAY') {
            session.tabSwitchCount += 1;
            socket.emit('diagnostic_alert', {
                level: 'INFO',
                type: 'TAB_SWITCH',
                message: `Tab switch detected (${session.tabSwitchCount}/3).`,
                learnerID
            });
            if (session.tabSwitchCount >= 3) {
                triggerProactiveAI(
                    socket,
                    learnerID,
                    taskID,
                    sessionID,
                    'distracted',
                    session.currentTask
                );
                session.tabSwitchCount = 0; // Reset count after alert
            }
        }

        if (action === "IDLE_TIMEOUT") {
            socket.emit('diagnostic_alert', {
                level: 'INFO', 
                type: 'STUCK',
                message: 'Detecting Idle students',
                learnerID
            });

            triggerProactiveAI(
                socket,
                learnerID,
                taskID,
                sessionID,
                'idle',
                session.currentTask
            );
        }
    }); 

    // RECEIVE EVALUATION (GRADING) REQUESTS VIA REACT (NEW FEATURE)
    socket.on('evaluate_answer', async (data) => {
        const {
            learnerID,
            taskID,
            sessionID,
            currentTask,
            answerContent
        } = data || {};

        if (
            !learnerID ||
            !taskID ||
            !sessionID ||
            typeof answerContent !== 'string' ||
            !answerContent.trim()
        ) {
            socket.emit('chat_response', { 
                text: 'Please submit a non-empty answer to evaluate.', 
                type: 'error',
                learnerID,
                taskID,
                sessionID
            });
            return;
        }

        console.log(
            `[EVALUATE] Learner ${learnerID}, task ${taskID}, session ${sessionID} requested evaluation.`
        );

        socket.emit('ai_typing', true);

        try {
            const pythonResponse = await axios.post(
                PYTHON_AI_URL,
                {
                    learnerID,
                    taskID,
                    sessionID,
                    message: answerContent.trim(),
                    paste_signal_active: false,
                    trigger_type: 'evaluation',
                    current_task: typeof currentTask === 'string' ? currentTask : '',
                    task_context: typeof currentTask === 'string' ? currentTask : ''
                },
                { timeout: AI_REQUEST_TIMEOUT_MS }
            );

            socket.emit('chat_response', {
                text: pythonResponse.data?.reply || 'The AI could not generate evaluation feedback.',
                type: 'evaluation',
                learnerID,
                taskID,
                sessionID,
                agentName: pythonResponse.data?.agentName,
                modelName: pythonResponse.data?.modelName,
                promptVersion: pythonResponse.data?.promptVersion,
                triggerType: pythonResponse.data?.triggerType
            });

        } catch (error) {
            console.error('[EVALUATE ERROR]', error.response?.data || error.message);
            socket.emit('chat_response', {
                text: 'Unable to evaluate the answer right now. Please try again.',
                type: 'error',
                learnerID,
                taskID,
                sessionID
            });
        } finally {
            socket.emit('ai_typing', false);
        }
    });

    // RECEIVE CHAT MESSAGE FROM REACT AND CALL PYTHON AI
    socket.on('chat_message', async (data) => {
        const {
            learnerID,
            taskID,
            sessionID,
            message,
            currentTask
        } = data || {};
        
        // Validate incoming message
        if (
            !learnerID || 
            !taskID ||
            !sessionID ||
            typeof message !== 'string' || 
            !message.trim()
        ) {
            socket.emit('chat_response', {
                text: 'Invalid message.',
                type: 'error'
            });
            return;
        }

        // Initialize student session if it does not exist
        const session = getOrCreateStudentSession(
            learnerID,
            taskID,
            sessionID
        );
        const hadRecentPasteSignal  = session.hasRecentPasteSignal;

        // Keep the task sent with this message as the session's latest task.
        if (typeof currentTask === 'string') session.currentTask = currentTask;

        // Notify this client that AI is processing
        socket.emit('ai_typing', true);

        try {
            console.log(
                `[CHAT] Learner ${learnerID}, task ${taskID}, session ${sessionID}, message length ${message.trim().length}`
            );

            // Call Python FastAPI
            const pythonResponse = await axios.post(
                PYTHON_AI_URL,
                {
                    learnerID,
                    taskID,
                    sessionID,
                    message: message.trim(),
                    paste_signal_active: hadRecentPasteSignal ,
                    trigger_type: 'chat',
                    current_task: session.currentTask || '',
                    task_context: session.currentTask || ''
                },
                { timeout: AI_REQUEST_TIMEOUT_MS }
            );

            const result = pythonResponse.data;

            console.log('[AI] Python response:', result);

            // Map Python response to the format expected by React
            const isSuccess = result?.status === 'success';

            // Python returns "reply", while React expects "text"
            socket.emit('chat_response', {
                text: result?.reply || (isSuccess 
                    ? 'The AI has not generated an answer.' 
                    : 'The AI service returned an error.'),
                type: isSuccess
                    ? (hadRecentPasteSignal  ? 'paste_signal_support' : 'normal')
                    : 'error',
                learnerID,
                taskID,
                sessionID,
                agentName: result?.agentName,
                modelName: result?.modelName,
                promptVersion: result?.promptVersion,
                triggerType: result?.triggerType
            });

            // Reset offloading status after receiving a response
            if (hadRecentPasteSignal ) {
                session.hasRecentPasteSignal = false;
            }

        } catch (error) {
            // Handle API or network errors
            console.error(
                '[CHAT ERROR]',
                error.response?.data || error.message
            );

            // Always return a response so the frontend can stop loading
            socket.emit('chat_response', {
                text: 'Unable to connect to the AI. Please try again.',
                type: 'error',
                learnerID,
                taskID,
                sessionID
            });
        } finally {
            // Always stop the typing indicator after processing
            socket.emit('ai_typing', false);
        }
    });

    // Tracing event when client close the tab or close the browser
    socket.on('disconnect', () => {
        console.log(`A user disconnected (Socket ID: ${socket.id})`);
    });
});

// Add API to receive message from React & call Python
app.post('/api/chat', async (req, res) => {
    const {
        learnerID,
        taskID,
        sessionID,
        message
    } = req.body || {}

    if (!learnerID || !taskID || !sessionID) {
        return res.status(400).json({
            reply: 'learnerID, taskID and sessionID are required.'
        });
    }

    const session = getOrCreateStudentSession(
        learnerID,
        taskID,
        sessionID
    );

    try {
        // Call Python AI Brain
        const pythonResponse = await axios.post(
            PYTHON_AI_URL,
            {
                learnerID,
                taskID,
                sessionID,
                message: message,
                paste_signal_active: session.hasRecentPasteSignal
            },
            { timeout: AI_REQUEST_TIMEOUT_MS }
        );

        if (session.hasRecentPasteSignal) {
            session.hasRecentPasteSignal = false;
        }

        res.json(pythonResponse.data)
    } catch (error) {
        console.error("Error when call Python FastAPI:", error.message);
        res.status(500).json({ reply: "The AI ​​system is undergoing maintenance."})
    }
});

app.get('/api/events', async (req, res) => {
    const { learnerID, taskID, sessionID } = req.query;

    const requiredIDs = [learnerID, taskID, sessionID];

    if (
        requiredIDs.some(
            (value) => typeof value !== 'string' || value.trim() === ''
        ) 
    ) {
        return res.status(400).json({
            error: 'learnerID, taskID and sessionID are required.'
        });
    }

    try {
        const events = await readEventsForSession({
            learnerID: learnerID.trim(),
            taskID: taskID.trim(),
            sessionID: sessionID.trim()
        });

        return res.json({ events });
    } catch (error) {
        console.error('[EVENTS API] Could not read events:', error.message);

        return res.status(500).json({
            error: 'Could not read session events.'
        });
    }
});

app.post('/api/writing-snapshots', async (req, res) => {
    const {
        snapshotID,
        learnerID,
        taskID,
        sessionID,
        occurredAt,
        revisionNumber,
        answerText,
        relatedAIResponseEventID
    } = req.body || {};

    const requiredStrings = [
        snapshotID,
        learnerID,
        taskID,
        sessionID,
        occurredAt,
        answerText
    ];

    if (
        requiredStrings.some(
            (value) => typeof value !== 'string' || value.trim() === ''
        )
    ) {
        return res.status(400).json({
            error: 'Required snapshot fields are missing.'
        });
    }

    if (answerText.length > 100000) {
        return res.status(413).json({
            error: 'Answer snapshot is too large.'
        });
    }

    if (!Number.isInteger(revisionNumber) || revisionNumber < 1) {
        return res.status(400).json({
            error: 'revisionNumber must be a positive integer.'
        });
    }

    const occurredAtMs = Date.parse(occurredAt);

    if (!Number.isFinite(occurredAtMs)) {
        return res.status(400).json({
            error: 'Invalid occurredAt timestamp.'
        });
    }

    const snapshot = {
        snapshotID,
        schemaVersion: 1,
        learnerID: learnerID.trim(),
        taskID: taskID.trim(),
        sessionID: sessionID.trim(),
        occurredAt: new Date(occurredAtMs).toISOString(),
        receivedAt: new Date().toISOString(),
        revisionNumber,
        charCount: answerText.length,
        answerText,
        ...(typeof relatedAIResponseEventID === 'string' &&
        relatedAIResponseEventID
            ? { relatedAIResponseEventID }
            : {})
    };

    try {
        await appendWritingSnapshot(snapshot);

        return res.status(201).json({
            ok: true,
            snapshotID
        });
    } catch (error) {
        console.error('[WRITING SNAPSHOT] Could not save:', error.message);

        return res.status(500).json({
            error: 'Could not save writing snapshot.'
        });
    }
});

const PORT = 3001;
server.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
