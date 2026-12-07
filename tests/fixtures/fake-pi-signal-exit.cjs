// The real pi SDK loads signal-exit 3 and registers an exit handler when the run imports it, after the run script registered its
// own SIGTERM listener. On SIGTERM, signal-exit kills the process if it finds no other listener left, so the run script must keep
// its listener registered while it cleans up. Registered right after the script's start, in that order.
setImmediate(() => require('signal-exit')(() => {}));
