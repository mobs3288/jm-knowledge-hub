/* Minimal Supabase Realtime (Phoenix) client for event live positions.
   Falls back to the page's polling loop when unavailable/local. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.RunnerRealtime = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";

  function readAuth() {
    try { return JSON.parse(root.localStorage.getItem("jmhub.auth") || "null"); } catch (e) { return null; }
  }

  function realtimeEndpoint(env) {
    try {
      const url = new URL(env.supabaseUrl);
      const proto = url.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${url.host}/realtime/v1/websocket?apikey=${encodeURIComponent(env.supabaseKey)}&vsn=1.0.0`;
    } catch (e) {
      return "";
    }
  }

  class RunnerRealtime {
    constructor(options = {}) {
      this.table = options.table || "runner_event_locations";
      this.filter = options.filter || "";
      this.onChange = typeof options.onChange === "function" ? options.onChange : () => {};
      this.onStatus = typeof options.onStatus === "function" ? options.onStatus : () => {};
      this.env = root.__JM_ENV__ || {};
      this.topic = `realtime:public:${this.table}`;
      this.socket = null;
      this.joined = false;
      this.refSeq = 0;
      this.heartbeat = null;
      this.retry = null;
      this.attempts = 0;
      this.destroyed = false;
      this.enabled = this.env.env === "production" &&
        !!this.env.supabaseUrl && !!this.env.supabaseKey &&
        typeof root.WebSocket === "function";
    }

    connect() {
      this.destroyed = false;
      if (!this.enabled) {
        this.onStatus("auto", "Polling 5 detik");
        return false;
      }
      this.onStatus("connecting", "Menyambungkan live…");
      this._connect();
      return true;
    }

    _ref() {
      this.refSeq += 1;
      return String(this.refSeq);
    }

    _send(message) {
      try {
        if (this.socket && this.socket.readyState === 1) {
          this.socket.send(JSON.stringify(message));
        }
      } catch (e) { /* noop */ }
    }

    _connect() {
      if (this.destroyed) return;
      const endpoint = realtimeEndpoint(this.env);
      if (!endpoint) {
        this.onStatus("auto", "Polling 5 detik");
        return;
      }
      try {
        this.socket = new WebSocket(endpoint);
      } catch (e) {
        this.onStatus("auto", "Polling 5 detik");
        this._scheduleReconnect();
        return;
      }
      this.socket.addEventListener("open", () => {
        if (this.destroyed || !this.socket) return;
        const auth = readAuth() || {};
        this._send({
          topic: this.topic,
          event: "phx_join",
          payload: {
            config: {
              broadcast: { ack: false, self: false },
              presence: { key: "" },
              postgres_changes: [{
                event: "*",
                schema: "public",
                table: this.table,
                ...(this.filter ? { filter: this.filter } : {}),
              }],
            },
            access_token: auth.access_token || "",
          },
          ref: this._ref(),
        });
        clearInterval(this.heartbeat);
        this.heartbeat = setInterval(() => {
          this._send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: this._ref() });
        }, 25000);
      });
      this.socket.addEventListener("message", (event) => {
        if (this.destroyed) return;
        let message;
        try { message = JSON.parse(event.data); } catch (e) { return; }
        if (message.event === "phx_reply" && message.topic === this.topic) {
          if (message.payload && message.payload.status === "ok") {
            this.joined = true;
            this.attempts = 0;
            this.onStatus("live", "Live");
          } else {
            this.joined = false;
            this.onStatus("auto", "Polling 5 detik");
            this._scheduleReconnect();
          }
          return;
        }
        if (message.event === "postgres_changes") {
          this.onChange(message.payload || {});
        }
      });
      this.socket.addEventListener("close", () => {
        clearInterval(this.heartbeat);
        this.heartbeat = null;
        this.joined = false;
        if (this.destroyed) return;
        this.onStatus("auto", "Polling 5 detik");
        this._scheduleReconnect();
      });
      this.socket.addEventListener("error", () => {
        this.onStatus("auto", "Polling 5 detik");
      });
    }

    _scheduleReconnect() {
      if (this.destroyed || this.retry) return;
      this.attempts += 1;
      const delay = Math.min(30000, 2000 * this.attempts);
      this.retry = setTimeout(() => {
        this.retry = null;
        this._connect();
      }, delay);
    }

    disconnect() {
      this.destroyed = true;
      clearInterval(this.heartbeat);
      clearTimeout(this.retry);
      this.heartbeat = null;
      this.retry = null;
      this.joined = false;
      if (this.socket) {
        try { this.socket.close(); } catch (e) { /* noop */ }
      }
      this.socket = null;
    }
  }

  return {
    RunnerRealtime,
    createRealtime(options) {
      return new RunnerRealtime(options);
    },
  };
});
