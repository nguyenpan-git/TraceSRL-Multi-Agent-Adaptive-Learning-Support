const fs = require('node:fs/promises');
const path = require('node:path');

const EVENT_FILE = path.join(
    __dirname, // Abs path to directory current JS file
    'data',
    'interaction_events.jsonl'
);

let writeQueue = Promise.resolve();

function appendEvent(event) {
    // Arrange the recording in sequence so that the events are brought closer together
    // while ensuring they do not overlap
    writeQueue = writeQueue
        .catch(() => {})
        .then(async () => {
            await fs.mkdir(path.dirname(EVENT_FILE), { recursive: true });
            await fs.appendFile(
                EVENT_FILE,
                `${JSON.stringify(event)}\n`,
                'utf8'
            );
        });
    return writeQueue
}

async function readEventsForSession({ learnerID, taskID, sessionID }) {
    await writeQueue;

    let contents;

    try {
        contents = await fs.readFile(EVENT_FILE, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }

    return contents
        .split(/\r?\n/)
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line))
        .filter((event) =>
            event.learnerID === learnerID &&
            event.taskID === taskID &&
            event.sessionID === sessionID
        )
        .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt));
}

module.exports = {
    appendEvent,
    readEventsForSession
};