/** Every setting the server reads from the environment, with its default, in one place. ESLint refuses
 * `process.env.NAME` anywhere else in src, apart from the system variables PATH, LANG and SYSTEMROOT.
 * Each value is read from the environment when it is used, not once at startup: the tray starts servers with
 * different settings, and tests change settings between cases. Empty values count as unset unless noted. */
const read = (name: string): string | undefined => process.env[name] || undefined;
export const config = {
  get dataDir() { return read('DRAKEN_DATA_DIR'); },

  /** The addresses the server listens on: DRAKEN_HOST holds one address, or several separated by commas.
   * `host` is the first of them; status checks and Factory runs reach the server there.
   * `configuredHost`/`configuredPort` are unset when the default applies. */
  get hosts() {
    const listed = (read('DRAKEN_HOST') || '').split(',').map(host => host.trim()).filter(Boolean);
    return listed.length ? listed : ['127.0.0.1'];
  },
  get host() { return this.hosts[0]; },
  get configuredHost() { return read('DRAKEN_HOST') ? this.hosts[0] : undefined; },
  get port() { return Number(read('DRAKEN_PORT') || 40333); },
  get configuredPort() { return read('DRAKEN_PORT'); },
  /** 0 means no HTTPS listener. */
  get httpsPort() { return Number(read('DRAKEN_HTTPS_PORT') || 0); },
  get tlsCert() { return read('DRAKEN_TLS_CERT'); },
  get tlsKey() { return read('DRAKEN_TLS_KEY'); },
  get tlsCa() { return read('DRAKEN_TLS_CA'); },

  /** Exactly as set: an empty value is an explicit, invalid choice, not "unset". */
  get noAuth() { return process.env.DRAKEN_NO_AUTH; },
  get username() { return read('DRAKEN_USERNAME'); },
  get password() { return read('DRAKEN_PASSWORD'); },
  get jwtSecret() { return read('DRAKEN_JWT_SECRET'); },
  get tokenExpiry() { return read('DRAKEN_TOKEN_EXPIRY') || '7d'; },

  get piBin() { return read('DRAKEN_PI_BIN'); },
  /** Where other tools keep their own files; set by those tools' conventions, not by Draken. */
  get piAgentDir() { return read('PI_CODING_AGENT_DIR'); },
  get codexDataHome() { return read('CODEX_HOME'); },
  get claudeConfigDir() { return read('CLAUDE_CONFIG_DIR'); },
  get piSessionsDir() { return read('DRAKEN_PI_SESSIONS_DIR'); },
  get codexSessionsDir() { return read('DRAKEN_CODEX_SESSIONS_DIR'); },
  get claudeSessionsDir() { return read('DRAKEN_CLAUDE_SESSIONS_DIR'); },
  get piSummaryModel() { return read('DRAKEN_PI_SUMMARY_MODEL') || 'openai/gpt-6-luna'; },
  get piFinalModel() { return read('DRAKEN_PI_FINAL_MODEL') || 'openai/gpt-6-astra'; },
  get piMaxInvocations() { return Number(read('DRAKEN_PI_MAX_INVOCATIONS') || 120); },
  /** Exactly as set, including an empty value: the caller reports an unusable timeout. */
  get piTimeoutMs() { return process.env.DRAKEN_PI_TIMEOUT_MS; },

  get codexBin() { return read('DRAKEN_CODEX_BIN'); },
  get codexHome() { return read('DRAKEN_CODEX_HOME'); },

  /** Where Factory's repository was set before Settings → Repositories existed. Read once, by the database change
   * that copies it into the saved repositories; nothing else uses these variables. */
  get retiredWorkspace() {
    return { repository: read('DRAKEN_WORKSPACE_REPO') || '', remote: read('DRAKEN_WORKSPACE_REMOTE') || '',
      envFile: read('DRAKEN_WORKSPACE_ENV_FILE') || '', scriptEnvFile: read('DRAKEN_WORKSPACE_SCRIPT_ENV_FILE') || '' };
  },
  /** A GitHub token for the GitHub connector; without it the connector uses the GitHub CLI's sign-in on this machine. */
  get githubToken() { return read('DRAKEN_GITHUB_TOKEN') || ''; },
  /** Public websites (src/sites/): their own port on this machine (0 means off), their address with * for the
   * site's name, such as *-draken.example.com, and the folder that holds them, which is sites/ in the data directory unless set. */
  get sitesPort() { return Number(read('DRAKEN_SITES_PORT') || 0); },
  get sitesAddress() { return (read('DRAKEN_SITES_ADDRESS') || '').toLowerCase(); },
  get sitesDir() { return read('DRAKEN_SITES_DIR'); },
  /** The website whose order form may send orders, such as https://example.com. Unset: no orders are taken. */
  get ordersOrigin() { return read('DRAKEN_ORDERS_ORIGIN') || ''; },
  get dockerBin() { return read('DRAKEN_DOCKER_BIN'); },
  get dockerHost() { return read('DRAKEN_DOCKER_HOST'); },
  get factoryPiSdk() { return read('DRAKEN_FACTORY_PI_SDK'); },
};
