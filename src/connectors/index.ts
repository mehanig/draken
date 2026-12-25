import type { ConnectorSettings } from './types';
import { PERIODIC_CONNECTOR, activePeriodicCount } from './periodic-store';
import { GITHUB_CONNECTOR, githubSettings } from './github-store';

import { config } from '../config';
import { sitesAddress } from '../sites/store';

export const WEBSITE_CONNECTOR = 'website';
export const WORKFLOW_CONNECTOR = 'inboxWorkflow';
/** The thread of a run that was started outside the Inbox and has a question for a person. */
export const RUN_CONNECTOR = 'factoryRun';

/** An approved item of a plan: its workflow, inputs and allowed outside actions were decided on the plan's page. */
export const PLAN_CONNECTOR = 'plan';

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
  id: PLAN_CONNECTOR,
  name: 'Plan',
  description: 'An approved item of a plan becomes a message; its thread is where the item’s work is discussed.',
  settings: [],
}, {
  id: GITHUB_CONNECTOR,
  name: 'GitHub',
  description: 'Take labelled issues of your repositories as messages.',
  settings: [],
}, {
  id: WEBSITE_CONNECTOR,
  name: 'Website',
  description: 'An order from your website’s form becomes a message that waits for your approval.',
  settings: [],
}];

export const connectorName = (id: string) => CONNECTORS.find(connector => connector.id === id)?.name || id;
export const connectorSettings = (): ConnectorSettings[] => CONNECTORS.map(connector => connector.id === PERIODIC_CONNECTOR
  ? { ...connector, settings: [{ label: 'Repeating now', value: String(activePeriodicCount()) }] }
  : connector.id === WEBSITE_CONNECTOR ? { ...connector, settings: [{ label: 'Takes orders from', value: config.sitesPort && sitesAddress() && config.ordersOrigin || 'Off: turn on public sites in Settings → Sites and set DRAKEN_ORDERS_ORIGIN.' }] }
  : connector.id === GITHUB_CONNECTOR ? { ...connector, ...githubSettings() } : connector);
