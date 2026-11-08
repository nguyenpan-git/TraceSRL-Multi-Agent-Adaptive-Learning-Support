const fs = require('node:fs/promises');
const path = require('node:path');

const SNAPSHOT_FILE = path.join(
    __dirname,
    'data',
    'writing_snapshots.jsonl'
);

let writeQueue = Promise.resolve();

function appendWritingSnapshot(snapshot) {
    writeQueue = writeQueue
        .catch(() => {})
        .then(async () => {
            await fs.mkdir(path.dirname(SNAPSHOT_FILE), {
                recursive: true
            });

            await fs.appendFile(
                SNAPSHOT_FILE,
                `${JSON.stringify(snapshot)}\n`,
                'utf8'
            );
        });
    
    return writeQueue;
}

module.exports = { appendWritingSnapshot };