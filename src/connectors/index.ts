import type { ConnectorSettings } from './types';
import { PERIODIC_CONNECTOR, activePeriodicCount } from './periodic-store';
import { GITHUB_CONNECTOR, githubSettings } from './github-store';

export const WORKFLOW_CONNECTOR = 'inboxWorkflow';
/** The thread of a run that was started outside the Inbox and has a question for a person. */
export const RUN_CONNECTOR = 'factoryRun';

/** Every connector that can send messages to the Inbox, including its public settings. */
const CONNECTORS: ConnectorSettings[] = [{
  id: 'inboxManual',
  name: 'Manual',
  description: 'Send a message from the Inbox’s New message form.',
  settings: [],
}, {
  id: PERIODIC_CONNECTOR,
  name: 'Periodic',
  description: 'Repeat a message from the Inbox’s New message form at a set interval.',
  settings: [],
}, {
  id: WORKFLOW_CONNECTOR,
  name: 'Workflow',
  description: 'A running workflow’s start block sends a message for further work.',
  settings: [],
}, {
  id: RUN_CONNECTOR,
  name: 'Run',
  description: 'A run started outside the Inbox asks its questions here.',
  settings: [],
}, {
  id: GITHUB_CONNECTOR,
  name: 'GitHub',
  description: 'Take labelled issues of your repositories as messages.',
  settings: [],
}];

export const connectorName = (id: string) => CONNECTORS.find(connector => connector.id === id)?.name || id;
export const connectorSettings = (): ConnectorSettings[] => CONNECTORS.map(connector => connector.id === PERIODIC_CONNECTOR
  ? { ...connector, settings: [{ label: 'Repeating now', value: String(activePeriodicCount()) }] }
  : connector.id === GITHUB_CONNECTOR ? { ...connector, ...githubSettings() } : connector);
