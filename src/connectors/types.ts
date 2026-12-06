/** What a connector hands to the Inbox. The same connector and sourceRef never create a second message. */
export interface IncomingMessage {
  connector: string;
  /** The connector's own identity for the item (a form request id, later an issue URL, a chat turn, ...). */
  sourceRef: string;
  sender: string;
  title?: string;
  request: string;
}
