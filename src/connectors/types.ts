/** What a connector hands to the Inbox. The same connector and sourceRef never create a second message. */
export interface IncomingMessage {
  connector: string;
  /** The connector's own identity for the item (a form request id, later an issue URL, a chat turn, ...). */
  sourceRef: string;
  sender: string;
  title?: string;
  request: string;
}

/** Public configuration summary. Never include credentials or message content. */
export interface ConnectorSettings {
  id: string;
  name: string;
  description: string;
  settings: { label: string; value: string }[];
  configurationNote: string;
}
