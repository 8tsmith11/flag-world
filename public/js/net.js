// Thin WebSocket wrapper: JSON in/out, dispatch by message type. Binary
// frames (world streaming, shared/worldStream.js) dispatch by their first
// byte to onBinary handlers, in order with the JSON messages.

export class Connection {
  constructor(url) {
    this.handlers = new Map();
    this.binaryHandlers = new Map();
    // While paused, messages wait here and are handled in order on resume.
    this.held = null;
    this.socket = new WebSocket(url);
    this.socket.binaryType = 'arraybuffer';
    this.socket.addEventListener('message', (e) => {
      const msg = typeof e.data === 'string' ? JSON.parse(e.data) : { binary: new Uint8Array(e.data) };
      if (this.held) this.held.push(msg);
      else this.dispatch(msg);
    });
  }

  dispatch(msg) {
    if (msg.binary) this.binaryHandlers.get(msg.binary[0])?.(msg.binary.subarray(1));
    else this.handlers.get(msg.type)?.(msg);
  }

  // Binary frames of one kind (FRAME in shared/worldStream.js): handler(payload).
  onBinary(kind, handler) {
    this.binaryHandlers.set(kind, handler);
  }

  // For work that must finish before any later message is handled.
  pause() {
    this.held ??= [];
  }

  resume() {
    const held = this.held ?? [];
    this.held = null;
    for (const msg of held) this.dispatch(msg);
  }

  on(type, handler) {
    this.handlers.set(type, handler);
  }

  onOpen(handler) {
    this.socket.addEventListener('open', handler);
  }

  onClose(handler) {
    this.socket.addEventListener('close', handler);
  }

  send(msg) {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(msg));
  }
}
