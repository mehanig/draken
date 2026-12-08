import path from 'path';
import { parentPort, workerData } from 'worker_threads';
import { LocalEmbedder } from './model';
import { EMBEDDING_TEXT_LIMIT } from './embedding-contract';
import type { EmbedRequest } from './types';

if (!parentPort || !path.isAbsolute(workerData?.directory || '')) throw new Error('Invalid embedding lane');
const model = new LocalEmbedder(workerData.directory, workerData.threads);
let busy = false;
parentPort.on('message', async (message: EmbedRequest | null) => {
  if (busy || !message || !Number.isSafeInteger(message.id) || typeof message.text !== 'string' || message.text.length > EMBEDDING_TEXT_LIMIT || typeof message.query !== 'boolean') {
    parentPort!.postMessage({ id: message?.id, error: true }); return;
  }
  busy = true;
  try {
    const vector = await model.embed(message.text, message.query);
    parentPort!.postMessage({ id: message.id, vector: vector.buffer }, [vector.buffer as ArrayBuffer]);
  } catch { parentPort!.postMessage({ id: message.id, error: true }); }
  finally { busy = false; }
});
