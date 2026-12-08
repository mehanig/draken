import path from 'path';
import os from 'os';
import { config } from './config';

export function getDataDir(): string {
  return path.resolve(config.dataDir || path.join(os.homedir(), '.draken'));
}
