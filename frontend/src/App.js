// IMPORT LIBRARIES
import React, { useEffect, useState, useRef } from 'react';
import io from 'socket.io-client'; // Download Socket.IO client library to connect to the backend server
import './App.css';

// Connect to the backend server via Socket.IO
const socket = io('http://localhost:3001'); // Backend server address (Node.js + Socket.IO)

function createID() {
  if (window.crypto?.randomUUID) { // Optional chaining ? - avoid errors if window.crypto not exist
    return window.crypto.randomUUID();
  }

  // Handle cases where randomUUID() is unavailable
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getOrCreateLearnerID() {
  const storageKey = 'ai_quiz_learner_id'; // Store key-value format

  try {
    const existingID = window.localStorage.getItem(storageKey);
    // Refresh page, close/open page -> ID maintain
    if (existingID) {
      return existingID;
    }

    const newID = createID();
    window.localStorage.setItem(storageKey, newID);
    return newID;
  } catch {
    return createID();
  }
}

function sendTraceEvent({ taskID, sessionID, eventType, payload = {} }) {
  const occurredAt = new Date().toISOString();
  const eventID = createID();

  socket.emit(
    'trace_event',
    {
      eventID,
      schemaVersion: 1,
      learnerID: LEARNER_ID,
      taskID,
      sessionID,
      eventType,
      occurredAt,
      source: 'frontend',
      payload,

      userID: LEARNER_ID,
      timestamp: occurredAt,
      action: eventType,
      details: payload,
    },
    (ack) => {
      if (!ack?.ok) {
        console.warn(
          '[TRACE EVENT] Server did not confirm event storage:',
          ack?.error || 'No acknowledgement'
        );
      }
    }
  );

  return eventID;
}

const LEARNER_ID = getOrCreateLearnerID();
const TASK_HISTORY_KEY = `ai_quiz_task_history_${LEARNER_ID}`;
const DEFAULT_TASK =
    'Write a function in Python to calculate the Fibonacci sequence.\n' +
    'Explain the underlying logic before writing the code.';

function readTaskHistory() {
  try {
    const saved = window.localStorage.getItem(TASK_HISTORY_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('[TASK HISTORY] Could not read history:', error);
    return [];
  }
}

function App() {
  const [chatInput, setChatInput] = useState('');
  const [isLoading, setIsLoading] = useState(false); // AI state
  const [alerts, setAlerts] = useState([]); // State to store diagnostic alerts from the backend
  const [sessionEvents, setSessionEvents] = useState([]);
  const [eventsError, setEventsError] = useState('');
  const [savedSessionOnLoad] = useState(() =>
    readTaskHistory().find((item) => item.status === 'active') || null
  );

  const [taskHistory, setTaskHistory] = useState(() => readTaskHistory());

  const [messages, setMessages] = useState(() =>
    Array.isArray(savedSessionOnLoad?.messages)
      ? savedSessionOnLoad.messages
      : []
  );

  const [currentTask, setCurrentTask] = useState(
    () => savedSessionOnLoad?.taskText || DEFAULT_TASK
  );

  const [studentAnswer, setStudentAnswer] = useState(
    () => savedSessionOnLoad?.studentAnswer || ''
  );

  const [taskContext, setTaskContext] = useState(() => ({
    taskID: savedSessionOnLoad?.taskID || createID(),
    sessionID: savedSessionOnLoad?.sessionID || createID(),
  }));

  const [historyRevision, setHistoryRevision] = useState(0);

  const chatInputRef = useRef(null);
  const chatBoxRef = useRef(null);
  const idleTimerRef = useRef(null);
  const taskRef = useRef(currentTask);
  // Reft help event hanlder always using latest ID before the next render turn 
  const taskContextRef = useRef(taskContext);
  const sessionStartLoggedRef = useRef('');
  const lastLoggedAnswerRef = useRef('');
  const lastTutorResponseEventIDRef = useRef('');
  const revisionNumberRef = useRef(0);

  const logAnswerEdit = () => {
    const answer = studentAnswer.trim();

    if (!answer || answer === lastLoggedAnswerRef.current) {
      return;
    }

    const nextRevisionNumber = revisionNumberRef.current + 1;

    sendTraceEvent({
      ...taskContextRef.current,
      eventType: 'ANSWER_EDITED',
      payload: {
        charCount: answer.length,
        revisionNumber: nextRevisionNumber,
        ...(lastTutorResponseEventIDRef.current
          ? {
              relatedAIResponseEventID:
                lastTutorResponseEventIDRef.current,
            }
          : {}),
      },
    });

    const snapshot = {
    snapshotID: createID(),
    learnerID: LEARNER_ID,
    ...taskContextRef.current,
    occurredAt: new Date().toISOString(),
    revisionNumber: nextRevisionNumber,
    answerText: studentAnswer,
    ...(lastTutorResponseEventIDRef.current
      ? {
          relatedAIResponseEventID:
            lastTutorResponseEventIDRef.current,
        }
      : {}),
  };

  fetch('http://localhost:3001/api/writing-snapshots', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(snapshot),
  })
    .then(async (response) => {
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(
          result.error || `Snapshot API returned HTTP ${response.status}`
        );
      }
    })
    .catch((error) => {
      console.error('[WRITING SNAPSHOT]', error);
    });

    revisionNumberRef.current = nextRevisionNumber;
    lastLoggedAnswerRef.current = answer;
    setHistoryRevision((value) => value + 1);
  };

  // Update ref
  useEffect(() => {
    taskRef.current = currentTask;
  }, [currentTask]);

  // Auto scroll
  useEffect(() => {
    if (chatBoxRef.current) {
      chatBoxRef.current.scrollTop = chatBoxRef.current.scrollHeight;
    }
  }, [messages, isLoading, chatBoxRef]);

  useEffect(() => {
    let isActive = true;

    const loadSessionEvents = async () => {
      const params = new URLSearchParams({
        learnerID: LEARNER_ID,
        taskID: taskContext.taskID,
        sessionID: taskContext.sessionID,
      });

      try {
        const response = await fetch(
          `http://localhost:3001/api/events?${params.toString()}`
        );

        if (!response.ok) {
          throw new Error(`Event API returned HTTP ${response.status}`);
        }

        const result = await response.json();

        if (isActive) {
          setSessionEvents(
            Array.isArray(result.events) ? result.events : []
          );
          setEventsError('');
        }
      } catch (error) {
        if (isActive) {
          setEventsError('Unable to load events for the current session.');
        }
        console.error('[SESSION EVENTS]', error);
      }
    };

    setSessionEvents([]);
    loadSessionEvents();

    const timerID = window.setInterval(loadSessionEvents, 2000);

    return () => {
      isActive = false;
      window.clearInterval(timerID);
    };
  }, [taskContext.taskID, taskContext.sessionID]);

  useEffect(() => {
    const now = new Date().toISOString();

    setTaskHistory((previousHistory) => {
      const existing = previousHistory.find(
        (item) =>
          item.taskID === taskContext.taskID &&
          item.sessionID === taskContext.sessionID
      );

      const currentRecord = {
        taskID: taskContext.taskID,
        sessionID: taskContext.sessionID,
        taskText: currentTask,
        studentAnswer,
        messages,
        lastLoggedAnswer:
          lastLoggedAnswerRef.current || studentAnswer.trim(),
        revisionNumber: revisionNumberRef.current,
        lastTutorResponseEventID:
          lastTutorResponseEventIDRef.current,
        status: 'active',
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };

      const otherRecords = previousHistory
        .filter(
          (item) =>
            !(
              item.taskID === taskContext.taskID &&
              item.sessionID === taskContext.sessionID
            )
        )
        .map((item) => ({ ...item, status: 'paused' }));

      return [currentRecord, ...otherRecords];
    });
  }, [
    taskContext.taskID,
    taskContext.sessionID,
    currentTask,
    studentAnswer,
    messages,
    historyRevision,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        TASK_HISTORY_KEY,
        JSON.stringify(taskHistory)
      );
    } catch (error) {
      console.error('[TASK HISTORY] Could not save history:', error);
    }
  }, [taskHistory]);

  // TRACKING CLASS 
  useEffect(() => {
    // Debug Socket.IO connection

    // Function normalizes and sends event data to the backend via Socket.IO
    const logEvent = (eventType, payload = {}) => {
      sendTraceEvent({
        ...taskContextRef.current,
        eventType,
        payload,
      });
    };

    if (!sessionStartLoggedRef.current) {
      sessionStartLoggedRef.current = true;

      if (savedSessionOnLoad) {
        logEvent('SESSION_RESUMED', {
          reason: 'restored_from_task_history',
        });
      } else {
        logEvent('SESSION_STARTED');
        logEvent('TASK_STARTED', {
          taskVersion: 1,
        });
      }
    }

    // IDLE tracker
    const resetIdleTimer = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        logEvent('IDLE_TIMEOUT');
      }, 300000);
    };

    const handleUserActivity = () => resetIdleTimer();
    window.addEventListener('mousemove', handleUserActivity);
    window.addEventListener('keydown', handleUserActivity);
    resetIdleTimer();

    // Copy event handler
    const handleCopy = (e) => {
      const selectedText = window.getSelection()?.toString() || '';
      const inputText = typeof e.target?.selectionStart === 'number'
        ? e.target.value.slice(e.target.selectionStart, e.target.selectionEnd)
        : '';
      logEvent('COPY', {
        charCount: (selectedText || inputText).length,
      });
    };

    // Paste event handler
    const handlePaste = (e) => {
      const pastedText = e.clipboardData?.getData('text') || '';
      logEvent('PASTE', {
        charCount: pastedText.length,
        target: e.target?.tagName?.toLowerCase() || 'unknown',
      });
    };

    // Text selection event handler
    const handleSelection = () => {
      const text = document.getSelection().toString();
      if (text.length > 5) {
        logEvent('TEXT_SELECTION', {
          charCount: text.length,
        });
      }
    };

    // Tab switch event handler
    const handleVisibilityChange = () => {
      if (document.hidden) logEvent('TAB_SWITCH_AWAY', {});
      else logEvent('TAB_SWITCH_BACK', {});
    };

    // Diagnostic alert listener
    const handleDiagnosticAlert = (alertData) => {
      setAlerts((prev) => [...prev, alertData].slice(-50));
    };

    // AI response listener
    const handleChatResponse = (data) => {
      console.log('[FRONTEND] AI response received:', data);

      if (data?.learnerID && data?.taskID && data?.sessionID) {
        const responseEventID = sendTraceEvent({
          taskID: data.taskID,
          sessionID: data.sessionID,
          eventType: 'AI_RESPONSE_RECEIVED',
          payload: {
            responseType: typeof data.type === 'string' ? data.type : 'unknown',
            outcome: data.type === 'error' ? 'error' : 'success',
            ...(typeof data.agentName === 'string' && data.agentName
              ? { agentName: data.agentName }
              : {}),
            ...(typeof data.modelName === 'string' && data.modelName
              ? { modelName: data.modelName }
              : {}),
            ...(typeof data.promptVersion === 'string' && data.promptVersion
              ? { promptVersion: data.promptVersion }
              : {}),
            ...(typeof data.triggerType === 'string' && data.triggerType
              ? { triggerType: data.triggerType }
              : {}),
          },
        });

        if (data.agentName === 'tutor' && data.type !== 'error') {
          lastTutorResponseEventIDRef.current = responseEventID;
          setHistoryRevision((value) => value + 1);
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          sender: 'ai',
          text: data.text || 'AI did not return any content..',
          type: data.type || 'normal'
        }
      ]);

      setIsLoading(false);
    };

    const handleAiTyping = (typing) => setIsLoading(Boolean(typing));

    // Add event listeners for copy, paste, text selection, and tab visibility change
    document.addEventListener('copy', handleCopy);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('mouseup', handleSelection);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Register Socket.IO listeners
    socket.on('diagnostic_alert', handleDiagnosticAlert);
    socket.on('chat_response', handleChatResponse);
    socket.on('ai_typing', handleAiTyping);

    // Cleanup: remove every listener registered above
    return () => {
      window.removeEventListener('mousemove', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('mouseup', handleSelection);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      socket.off('diagnostic_alert', handleDiagnosticAlert);
      socket.off('ai_typing', handleAiTyping);
      socket.off('chat_response', handleChatResponse);
    };
  }, [savedSessionOnLoad]);

  const handleContinueSession = (record) => {
    const current = taskContextRef.current;

    const selectingSameSession =
      current.taskID === record.taskID &&
      current.sessionID === record.sessionID;

    if (!selectingSameSession) {
      sendTraceEvent({
        ...current,
        eventType: 'SESSION_PAUSED',
        payload: { reason: 'switched_to_history_session' },
      });
    }

    const restoredContext = {
      taskID: record.taskID,
      sessionID: record.sessionID,
    };

    taskContextRef.current = restoredContext;
    taskRef.current = record.taskText;

    setTaskContext(restoredContext);
    setCurrentTask(record.taskText);
    setStudentAnswer(record.studentAnswer || '');
    setMessages(Array.isArray(record.messages) ? record.messages : []);
    setAlerts([]);

    lastLoggedAnswerRef.current =
      record.lastLoggedAnswer || (record.studentAnswer || '').trim();
    revisionNumberRef.current = record.revisionNumber || 0;
    lastTutorResponseEventIDRef.current =
      record.lastTutorResponseEventID || '';

    setTaskHistory((previousHistory) =>
      previousHistory.map((item) => ({
        ...item,
        status:
          item.taskID === record.taskID &&
          item.sessionID === record.sessionID
            ? 'active'
            : 'paused',
      }))
    );

    setHistoryRevision((value) => value + 1);

    sendTraceEvent({
      ...restoredContext,
      eventType: 'SESSION_RESUMED',
      payload: { reason: 'continued_from_task_history' },
    });
  };
  
  const handleStartTask = () => {
    if (!currentTask.trim()) {
      alert('Please enter the task content first!');
      return;
    }

    const previous = taskContextRef.current;

    sendTraceEvent({
      ...previous,
      eventType: 'SESSION_PAUSED',
      payload: { reason: 'new_task_started' },
    });

    const next = {
      taskID: createID(),
      sessionID: createID(),
    };

    // Update ref first so that next event use new ID
    taskContextRef.current = next;
    setTaskContext(next);

    setMessages([]);
    lastLoggedAnswerRef.current = '';
    setStudentAnswer('');
    setAlerts([]);
    lastTutorResponseEventIDRef.current = '';
    revisionNumberRef.current = 0;

    sendTraceEvent({
      ...next,
      eventType: 'SESSION_STARTED',
    });

    sendTraceEvent({
      ...next,
      eventType: 'TASK_STARTED',
      payload: { taskVersion: 1 },
    });
  };

  // FUNCTION SEND MESSAGE BY SOCKET
  const handleSendMessage = () => {
    if (!chatInput.trim() || isLoading) return;

    const userMessage = { sender: 'user', text: chatInput };

    sendTraceEvent({
      ...taskContextRef.current,
      eventType: 'AI_CHAT_SENT',
      payload: {
        charCount: userMessage.text.trim().length,
      },
    });

    setMessages((prev) => [...prev, userMessage]);
    setChatInput('');
    setIsLoading(true);

    socket.emit('chat_message', {
      userID: LEARNER_ID,
      learnerID: LEARNER_ID,
      taskID: taskContextRef.current.taskID,
      sessionID: taskContextRef.current.sessionID,
      message: userMessage.text,
      currentTask: taskRef.current,
    });
  };

  const handleEvaluateAnswer = () => {
    if (!studentAnswer.trim() || isLoading) return;

    logAnswerEdit();

    sendTraceEvent({
      ...taskContextRef.current,
      eventType: 'EVALUATION_REQUESTED',
      payload: {
        charCount: studentAnswer.trim().length,
      },
    });

    setMessages((prev) => [...prev, {
      sender: 'user',
      text: 'I’ve finished. Could AI please check my work?'
    }]);
    setIsLoading(true);

    socket.emit('evaluate_answer', {
      userID: LEARNER_ID,
      learnerID: LEARNER_ID,
      taskID: taskContextRef.current.taskID,
      sessionID: taskContextRef.current.sessionID,
      currentTask: taskRef.current,
      answerContent: studentAnswer,
    });
  };

  // UI RENDERING
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', fontFamily: 'Arial' }}>
      
      {/* CONTROL PANEL */}
      <details
        style={{
          backgroundColor: '#ffeaa7',
          borderBottom: '2px solid #fdcb6e',
        }}
      >
        <summary
          style={{
            padding: '12px 16px',
            cursor: 'pointer',
            fontWeight: 'bold',
            color: '#d63031',
          }}
        >
          Control Panel (Real-time Diagnostics)
          {' — '}
          {alerts.length} alerts, {sessionEvents.length} events
        </summary>

        <div
          style={{
            padding: '10px 16px',
            maxHeight: '260px',
            overflowY: 'auto',
          }}
        >
          <h4 style={{ margin: '0 0 8px 0', color: '#2d3436' }}>
            Diagnostic alerts
          </h4>

          {alerts.length === 0 ? (
            <p style={{ margin: 0, fontSize: '14px', color: '#2d3436' }}>
              No diagnostic alerts in this session yet.
            </p>
          ) : (
            alerts.map((alert, index) => (
              <div
                key={index}
                style={{
                  color: alert.level === 'WARNING' ? 'red' : 'blue',
                  fontSize: '14px',
                  marginBottom: '5px',
                }}
              >
                <strong>{alert.type}</strong>: {alert.message}
              </div>
            ))
          )}

          <hr
            style={{
              margin: '12px 0',
              border: '0',
              borderTop: '1px solid #d6b85a',
            }}
          />

          <h4 style={{ margin: '0 0 8px 0', color: '#2d3436' }}>
            Session behavior timeline
          </h4>

          {eventsError ? (
            <p style={{ margin: 0, color: '#b00020', fontSize: '14px' }}>
              {eventsError}
            </p>
          ) : sessionEvents.length === 0 ? (
            <p style={{ margin: 0, color: '#636e72', fontSize: '14px' }}>
              No events have been saved for this session.
            </p>
          ) : (
            <ol style={{ margin: 0, paddingLeft: '24px' }}>
              {sessionEvents.map((event) => (
                <li
                  key={event.eventID}
                  style={{
                    marginBottom: '6px',
                    color: '#2d3436',
                    fontSize: '14px',
                  }}
                >
                  <time dateTime={event.occurredAt}>
                    {new Date(event.occurredAt).toLocaleTimeString()}
                  </time>
                  {' — '}
                  <strong>{event.eventType}</strong>
                  {event.payload?.charCount != null
                    ? ` (${event.payload.charCount} character)`
                    : ''}
                  {event.payload?.target
                    ? ` — operational area: ${event.payload.target}`
                    : ''}
                  {event.payload?.responseType
                    ? ` — feedback type: ${event.payload.responseType}`
                    : ''}
                  {event.payload?.revisionNumber != null
                    ? ` — answer edit #${event.payload.revisionNumber}`
                    : ''}
                  {event.payload?.relatedAIResponseEventID
                    ? ' — linked to a prior Tutor response'
                    : ''}
                </li>
              ))}
            </ol>
          )}
        </div>
      </details>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* WORKSPACE */}
        <div style={{ flex: 1, padding: '20px', backgroundColor: '#f9f9f9', overflowY: 'auto' }}>
            <h2>Workspace</h2>
            <div style={{ padding: '15px', backgroundColor: 'white', border: '1px solid #ddd' }}>
                <strong>Current problem (You can edit it to test a different subject):</strong>
                <textarea 
                    value={currentTask}
                    onChange={(e) => setCurrentTask(e.target.value)}
                    style={{ width: '100%', height: '80px', marginTop: '10px', padding: '10px', fontSize: '16px', fontFamily: 'inherit' }}
                />
                <button
                    type="button"
                    onClick={handleStartTask}
                    style={{ marginTop: '10px', padding: '8px 12px' }}
                  >
                    Start this task
                  </button>
            </div>
            <br />

            <div
              style={{
                marginTop: '16px',
                padding: '12px',
                backgroundColor: 'white',
                border: '1px solid #ddd',
              }}
            >
              <h3 style={{ marginTop: 0 }}>Task history</h3>

              {taskHistory.length === 0 ? (
                <p>No saved sessions yet.</p>
              ) : (
                taskHistory.map((record) => {
                  const isCurrent =
                    record.taskID === taskContext.taskID &&
                    record.sessionID === taskContext.sessionID;

                  return (
                    <div
                      key={`${record.taskID}:${record.sessionID}`}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '12px',
                        padding: '8px 0',
                        borderTop: '1px solid #eee',
                      }}
                    >
                      <div>
                        <div>
                          <strong>
                            {(record.taskText || 'Untitled task').slice(0, 90)}
                            {(record.taskText || '').length > 90 ? '…' : ''}
                          </strong>
                        </div>
                        <small>
                          {record.status === 'active' ? 'Current session' : 'Paused'}
                          {' · '}
                          Updated {new Date(record.updatedAt).toLocaleString()}
                        </small>
                      </div>

                      <button
                        type="button"
                        disabled={isCurrent}
                        onClick={() => handleContinueSession(record)}
                      >
                        {isCurrent ? 'Current' : 'Continue'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
            
            {/* Update the 'value' and 'onChange' for this 'textarea' */}
            <textarea 
                value={studentAnswer}
                onChange={(e) => setStudentAnswer(e.target.value)}
                onBlur={logAnswerEdit}
                placeholder="Enter your answer here..." 
                style={{ width: '100%', height: '200px', padding: '10px', fontSize: '15px', fontFamily: 'monospace' }}
            />

            {/* ADD EVALUATE BUTTON */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
                <button 
                    onClick={handleEvaluateAnswer}
                    disabled={isLoading}
                    style={{ padding: '10px 20px', backgroundColor: '#0984e3', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer', fontWeight: 'bold', fontSize: '14px' }}
                >
                    ✅ Evaluate Answer
                </button>
            </div>
        </div>

        {/* AI CHAT */}
        <div style={{ width: '380px', borderLeft: '2px solid #ccc', display: 'flex', flexDirection: 'column', backgroundColor: 'white' }}>
            <div style={{ padding: '15px', backgroundColor: '#2c3e50', color: 'white' }}>
                <h3 style={{ margin: 0 }}>🤖 AI Tutor Agent</h3>
            </div>
            
            {/* Chat Box */}
            <div ref={chatBoxRef} style={{ flex: 1, padding: '15px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {messages.length === 0 && <p style={{ color: '#888', textAlign: 'center' }}>Let ask AI the question...</p>}
                
                {messages.map((msg, index) => (
                    <div key={index} style={{
                        alignSelf: msg.sender === 'user' ? 'flex-end' : 'flex-start',
                        backgroundColor: msg.sender === 'user' ? '#0984e3' : (msg.type === 'evaluation' ? '#55efc4' : (msg.type === 'paste_signal_support' ? '#ff7675' : '#dfe6e9')),
                        color: msg.sender === 'user' ? 'white' : (msg.type === 'evaluation' ? 'black' : (msg.type === 'paste_signal_support' ? 'white' : 'black')),
                        padding: '10px',
                        borderRadius: '10px',
                        maxWidth: '85%',
                        lineHeight: '1.4'
                    }}>
                        {msg.text}
                    </div>
                ))}
                
                {/* Loading */}
                {isLoading && (
                    <div style={{ alignSelf: 'flex-start', color: '#888', fontStyle: 'italic' }}>
                        AI is thinking...
                    </div>
                )}
            </div>

            {/* Input */}
            <div style={{ padding: '10px', borderTop: '1px solid #ccc', display: 'flex' }}>
                <input 
                    ref={chatInputRef}
                    type="text" 
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
                    placeholder="Ask a question..." 
                    style={{ flex: 1, padding: '10px', borderRadius: '5px', border: '1px solid #ccc' }}
                />
                <button 
                    onClick={handleSendMessage}
                    disabled={isLoading}
                    style={{ marginLeft: '10px', padding: '10px 15px', backgroundColor: '#2c3e50', color: 'white', border: 'none', borderRadius: '5px', cursor: 'pointer' }}
                >
                    Send
                </button>
            </div>
        </div>

      </div>
    </div>
  );
}

export default App;
