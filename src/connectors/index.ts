import type { ConnectorSettings } from './types';

/** Every connector that can send messages to the Inbox, including its public settings. */
const CONNECTORS: ConnectorSettings[] = [{
  id: 'inboxManual',
  name: 'Manual',
  description: 'Send a message from the Inbox’s New message form.',
  settings: [],
}];

export const connectorName = (id: string) => CONNECTORS.find(connector => connector.id === id)?.name || id;
export const connectorSettings = (): ConnectorSettings[] => CONNECTORS;
