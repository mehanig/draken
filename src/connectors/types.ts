/** What a connector hands to the Inbox. The same connector and sourceRef never create a second message. */
export interface IncomingMessage {
  connector: string;
  /** The connector's own identity for the item (a form request id, later an issue URL, a chat turn, ...). */
  sourceRef: string;
  sender: string;
  title?: string;
  request: string;
  /** What the sender knows that the work may need. It is shown with the request and given to selection as discussion, never as the request. */
  context?: string;
  /** The folder of the repository the work is for, when the connector knows it. Only that repository's workflows are offered. */
  repository?: string;
  /** The text may come from someone other than the user: nothing is done, and no model is asked, until the user approves the message in its thread. */
  needsApproval?: boolean;
}

/** Public configuration summary. Never include credentials or message content. */
export interface ConnectorSettings {
  id: string;
  name: string;
  description: string;
  settings: { label: string; value: string }[];
  /** Set for a connector the user turns on and off in Settings. */
  enabled?: boolean;
}
