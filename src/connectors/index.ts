/** Every connector that can send messages to the Inbox. */
const CONNECTORS: Record<string, { name: string }> = {
  inboxManual: { name: 'Manual' },
};
export const connectorName = (id: string) => CONNECTORS[id]?.name || id;
