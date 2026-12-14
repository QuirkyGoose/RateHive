/**
 * Twitch predictions bridge.
 * Connects to EventSub WebSocket and forwards prediction updates to the overlay engine.
 * The Client ID below is public (not a secret); the access token comes from the URL.
 */
(function () {
  'use strict';

  const TWITCH_HELIX = 'https://api.twitch.tv/helix';
  const EVENTSUB_WS = 'wss://eventsub.wss.twitch.tv/ws';

  // Public Twitch application Client ID (not a secret).
  // Keep in sync with DEFAULT_CLIENT_ID in js/dashboard.js.
  const DEFAULT_CLIENT_ID = 'im40nfup99isxrfastl436fnuhqu6x';

  function getClientId() {
    // Prefer a value supplied by the dashboard, then a global, then the default.
    const params = new URLSearchParams(window.location.search);
    return params.get('client_id') || window.RH_TWITCH_CLIENT_ID || DEFAULT_CLIENT_ID;
  }

  class TwitchPredictionsBridge {
    constructor(engine, config) {
      this.engine = engine;
      this.config = config;
      this.accessToken = config.accessToken || '';
      this.clientId = getClientId();
      this.broadcasterId = '';
      this.broadcasterLogin = '';
      this.socket = null;
      this.sessionId = '';
      this.reconnectUrl = '';
      this.keepaliveTimer = null;
      this.lastSeenByOutcome = new Map();
      // Last known top_predictors per outcome, so a progress event can tell
      // which name is new instead of crediting every delta to the leader.
      this.lastTopByOutcome = new Map();
      this.userColorCache = new Map();
      this.userProfileCache = new Map();
      this.activePredictionId = '';
      // Reconnect state. A dead or revoked token must not be retried forever.
      this.fatal = false;
      this.reconnectAttempts = 0;
      this.reconnectTimer = null;
      this.startAttempts = 0;
    }

    async start() {
      if (!this.accessToken) {
        this.notice('No Twitch access token found. Open the dashboard to connect and copy your OBS URL.');
        return;
      }
      if (!this.clientId) {
        this.notice('Missing Twitch client id. Add ?client_id=YOUR_ID to the dashboard URL, then reconnect.');
        return;
      }
      try {
        const me = await this.apiGet('/users');
        const user = me.data && me.data[0];
        if (!user) throw new Error('Could not read Twitch user.');
        this.broadcasterId = user.id;
        this.broadcasterLogin = user.login || '';
        this.notice('');
        this.startAttempts = 0;
        await this.cleanupOldSubscriptions();
        await this.connectSocket(EVENTSUB_WS);
        await this.loadActivePrediction();
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          // An expired or revoked token will never start working on its own.
          // Say what happened and stop, instead of retrying a dead credential.
          this.fatal = true;
          console.error('[RateHive] Twitch token rejected:', err);
          this.notice('Twitch token expired or was revoked. Reconnect from the dashboard and paste the fresh OBS URL.');
          return;
        }
        console.error('[RateHive] Twitch start failed:', err);
        // Transient failure (offline, Twitch hiccup): back off and retry a
        // few times before giving up with an explanation.
        this.startAttempts += 1;
        if (this.startAttempts <= 5) {
          const delay = Math.min(30000, 3000 * Math.pow(2, this.startAttempts - 1));
          this.notice(`Twitch connection failed \u2014 retrying in ${Math.round(delay / 1000)}s\u2026`);
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            if (!this.fatal) this.start().catch(() => {});
          }, delay);
        } else {
          this.fatal = true;
          this.notice('Twitch connection failed. Reconnect from the dashboard and confirm your token and client id.');
        }
      }
    }

    notice(text) {
      if (this.engine && typeof this.engine.showStatusNotice === 'function') {
        this.engine.showStatusNotice(text);
      }
    }

    async apiGet(path, params) {
      const url = new URL(TWITCH_HELIX + path);
      if (params) {
        Object.keys(params).forEach((k) => {
          if (params[k] !== undefined && params[k] !== null) url.searchParams.set(k, params[k]);
        });
      }
      const resp = await fetch(url.toString(), {
        headers: {
          'Client-ID': this.clientId,
          'Authorization': `Bearer ${this.accessToken}`
        }
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = (data && data.message) || `HTTP ${resp.status}`;
        throw Object.assign(new Error(msg), { status: resp.status });
      }
      return data;
    }

    async apiPost(path, body) {
      const resp = await fetch(TWITCH_HELIX + path, {
        method: 'POST',
        headers: {
          'Client-ID': this.clientId,
          'Authorization': `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const msg = (data && data.message) || `HTTP ${resp.status}`;
        throw Object.assign(new Error(msg), { status: resp.status });
      }
      return data;
    }

    async apiDelete(path, params) {
      const url = new URL(TWITCH_HELIX + path);
      if (params) {
        Object.keys(params).forEach((k) => url.searchParams.set(k, params[k]));
      }
      const resp = await fetch(url.toString(), {
        method: 'DELETE',
        headers: {
          'Client-ID': this.clientId,
          'Authorization': `Bearer ${this.accessToken}`
        }
      });
      if (!resp.ok && resp.status !== 404) {
        const data = await resp.json().catch(() => ({}));
        throw new Error((data && data.message) || `HTTP ${resp.status}`);
      }
    }

    // Housekeeping only: drop subscriptions whose WebSocket session is already
    // dead. Deleting live ones would take the subscriptions away from any
    // other overlay running with the same token (a second Browser Source, a
    // backup scene) - that overlay would stay connected and simply stop
    // receiving events. Twitch revokes a session's subscriptions when its
    // socket closes, so enabled subscriptions belong to someone still using
    // them and must be left alone.
    async cleanupOldSubscriptions() {
      try {
        const data = await this.apiGet('/eventsub/subscriptions');
        const subs = Array.isArray(data.data) ? data.data : [];
        for (const sub of subs) {
          const transport = sub && sub.transport && sub.transport.method;
          if (!sub || !sub.id || sub.status !== 'websocket_disconnected') continue;
          if (transport && transport !== 'websocket') continue;
          try { await this.apiDelete('/eventsub/subscriptions', { id: sub.id }); } catch (_) { /* ignore */ }
        }
      } catch (err) {
        console.warn('[RateHive] Could not clean old subscriptions:', err);
      }
    }

    connectSocket(url) {
      return new Promise((resolve) => {
        try {
          if (this.socket) {
            try { this.socket.close(); } catch (_) { /* ignore */ }
          }
          const ws = new WebSocket(url);
          this.socket = ws;

          ws.addEventListener('open', () => {
            // Wait for welcome.
          });

          ws.addEventListener('message', async (event) => {
            let msg;
            try { msg = JSON.parse(event.data); } catch (_) { return; }
            const type = msg?.metadata?.message_type;
            const payload = msg?.payload || {};

            if (type === 'session_welcome') {
              this.sessionId = payload.session?.id || '';
              this.reconnectUrl = payload.session?.reconnect_url || '';
              // A live session proves the credential still works.
              this.reconnectAttempts = 0;
              this.fatal = false;
              this.resetKeepalive(payload.session?.keepalive_timeout_seconds || 30);
              try {
                await this.subscribeAll();
              } catch (err) {
                console.error('[RateHive] Subscription failed:', err);
              }
              resolve();
              return;
            }

            if (type === 'session_keepalive') {
              this.resetKeepalive(payload.session?.keepalive_timeout_seconds || 30);
              return;
            }

            if (type === 'session_reconnect') {
              const next = payload.session?.reconnect_url;
              if (next) this.connectSocket(next);
              return;
            }

            if (type === 'notification') {
              this.resetKeepalive(30);
              const subType = payload.subscription?.type || '';
              const event = payload.event || {};
              this.handleEvent(subType, event);
            }
          });

          ws.addEventListener('close', () => {
            clearTimeout(this.keepaliveTimer);
            this.keepaliveTimer = null;
            if (this.fatal || !this.accessToken) return;
            // Reconnect with exponential backoff instead of hammering Twitch
            // every 3s forever. Give up with a visible notice after a handful
            // of failures, so a dead token or a Twitch outage does not leave
            // an overlay that looks connected but never updates.
            this.reconnectAttempts += 1;
            if (this.reconnectAttempts > 6) {
              this.fatal = true;
              this.notice('Lost connection to Twitch. Refresh the Browser Source, or reconnect from the dashboard.');
              return;
            }
            const delay = Math.min(30000, 3000 * Math.pow(2, this.reconnectAttempts - 1));
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
              if (this.fatal) return;
              if (!this.socket || this.socket.readyState === WebSocket.CLOSED) {
                this.connectSocket(this.reconnectUrl || EVENTSUB_WS).catch(() => {});
              }
            }, delay);
          });

          ws.addEventListener('error', () => {
            // close handler will handle reconnect.
          });
        } catch (err) {
          console.error('[RateHive] WebSocket error:', err);
          resolve();
        }
      });
    }

    resetKeepalive(seconds) {
      clearTimeout(this.keepaliveTimer);
      const ms = Math.max(10, (seconds || 30) + 10) * 1000;
      this.keepaliveTimer = setTimeout(() => {
        try { if (this.socket) this.socket.close(); } catch (_) { /* ignore */ }
      }, ms);
    }

    async subscribeAll() {
      const types = [
        'channel.prediction.begin',
        'channel.prediction.progress',
        'channel.prediction.lock',
        'channel.prediction.end'
      ];
      for (const type of types) {
        const body = {
          type,
          version: '1',
          condition: { broadcaster_user_id: this.broadcasterId },
          transport: { method: 'websocket', session_id: this.sessionId }
        };
        try {
          await this.apiPost('/eventsub/subscriptions', body);
        } catch (err) {
          if (err && (err.status === 401 || err.status === 403)) {
            // The token died between the /users check and subscribing.
            this.fatal = true;
            this.notice('Twitch token expired or was revoked. Reconnect from the dashboard and paste the fresh OBS URL.');
            return;
          }
          console.warn('[RateHive] Subscribe failed for', type, err);
        }
      }
    }

    async loadActivePrediction() {
      try {
        const data = await this.apiGet('/predictions', { broadcaster_id: this.broadcasterId, first: '1' });
        const pred = (data.data || []).find((p) => p.status === 'ACTIVE' || p.status === 'LOCKED');
        if (pred) {
          this.activePredictionId = pred.id;
          this.seedOutcomeTotals(pred);
          this.engine.startPrediction(this.normalizePrediction(pred), { silent: true });
          if (pred.status === 'LOCKED') this.engine.lockPrediction(this.normalizePrediction(pred));
        }
      } catch (err) {
        console.warn('[RateHive] Could not load active prediction:', err);
      }
    }

    normalizePrediction(event) {
      const outcomes = (event.outcomes || []).map((o) => ({
        id: o.id,
        title: o.title,
        color: o.color || '',
        channel_points: o.channel_points || 0,
        users: o.users || 0,
        top_predictors: (o.top_predictors || []).map((tp) => ({
          user_id: tp.user_id || tp.user?.id || '',
          user_name: tp.user_name || tp.user?.name || tp.user?.login || '',
          channel_points_used: tp.channel_points_used || tp.channel_points_won || 0,
          channel_points_won: tp.channel_points_won || 0
        }))
      }));
      return {
        id: event.id,
        title: event.title,
        status: event.status || 'ACTIVE',
        winning_outcome_id: event.winning_outcome_id || null,
        created_at: event.started_at || event.created_at || null,
        locks_at: event.locks_at || null,
        ended_at: event.ended_at || null,
        durationSeconds: this.computeDuration(event),
        outcomes
      };
    }

    computeDuration(event) {
      if (event.locks_at && event.started_at) {
        const ms = new Date(event.locks_at).getTime() - new Date(event.started_at).getTime();
        if (Number.isFinite(ms) && ms > 0) return Math.round(ms / 1000);
      }
      if (event.locks_at && event.created_at) {
        const ms = new Date(event.locks_at).getTime() - new Date(event.created_at).getTime();
        if (Number.isFinite(ms) && ms > 0) return Math.round(ms / 1000);
      }
      return undefined;
    }

    seedOutcomeTotals(pred) {
      this.lastSeenByOutcome.clear();
      this.lastTopByOutcome.clear();
      (pred.outcomes || []).forEach((o) => {
        this.lastSeenByOutcome.set(o.id, o.channel_points || 0);
        this.lastTopByOutcome.set(o.id, (o.top_predictors || []).map((tp) => ({
          user_id: tp.user_id || tp.user?.id || '',
          user_name: tp.user_name || tp.user?.name || ''
        })));
      });
    }

    async handleEvent(type, event) {
      if (type === 'channel.prediction.begin') {
        this.activePredictionId = event.id;
        this.seedOutcomeTotals(event);
        this.engine.startPrediction(this.normalizePrediction(event));
        // Hydrate top predictor colors/avatars after render.
        this.hydratePredictors(event.outcomes || []);
        return;
      }

      if (type === 'channel.prediction.progress') {
        const normalized = this.normalizePrediction(event);
        this.engine.updateProgress(normalized);
        await this.emitBetDeltas(event);
        this.hydratePredictors(event.outcomes || []);
        return;
      }

      if (type === 'channel.prediction.lock') {
        this.engine.lockPrediction(this.normalizePrediction(event));
        return;
      }

      if (type === 'channel.prediction.end') {
        this.engine.endPrediction(this.normalizePrediction(event));
        this.activePredictionId = '';
        this.lastSeenByOutcome.clear();
      }
    }

    async emitBetDeltas(event) {
      const outcomes = event.outcomes || [];
      for (const outcome of outcomes) {
        const prev = this.lastSeenByOutcome.has(outcome.id) ? this.lastSeenByOutcome.get(outcome.id) : 0;
        const current = outcome.channel_points || 0;
        const delta = current - prev;
        this.lastSeenByOutcome.set(outcome.id, current);

        // Progress events only carry per-outcome totals, not per-bet records.
        // The old code credited every delta to the current top predictor, so
        // someone else's big bet showed up under the leader's name. Diff the
        // top_predictors list instead: a name that was not there before is
        // the one who just moved the total. If nobody new appeared, the delta
        // is an addition by the current top predictor (the old behaviour).
        const tops = Array.isArray(outcome.top_predictors) ? outcome.top_predictors : [];
        const prevTops = this.lastTopByOutcome.get(outcome.id) || [];
        const keyOf = (tp) => tp.user_id || tp.user?.id || tp.user_name || tp.user?.name || '';
        const known = new Set(prevTops.map(keyOf));
        const fresh = tops.filter((tp) => keyOf(tp) && !known.has(keyOf(tp)));
        this.lastTopByOutcome.set(outcome.id, tops.map((tp) => ({
          user_id: tp.user_id || tp.user?.id || '',
          user_name: tp.user_name || tp.user?.name || tp.user?.login || ''
        })));

        if (delta <= 0) continue;

        const freshBettor = fresh.slice().sort((a, b) =>
          (Number(b.channel_points_used) || 0) - (Number(a.channel_points_used) || 0))[0];
        const top = freshBettor || tops[0];
        if (!top) continue;
        const userId = top.user_id || top.user?.id || '';
        const userName = top.user_name || top.user?.name || top.user?.login || 'Viewer';
        const details = await this.getUserDetails(userId, userName);
        this.engine.spawnBetPopup({
          userName: details.displayName || userName,
          userColor: details.color || '',
          avatarUrl: details.avatarUrl || '',
          amount: delta,
          isAddition: !freshBettor && prev > 0 && Number(top.channel_points_used) > delta,
          outcomeId: outcome.id,
          outcomeTitle: outcome.title || ''
        });
      }
    }

    async hydratePredictors(outcomes) {
      // Best-effort: resolve colors for top predictors so the engine can tint bars.
      for (const outcome of outcomes) {
        const top = (outcome.top_predictors || [])[0];
        if (!top) continue;
        const userId = top.user_id || top.user?.id || '';
        const userName = top.user_name || top.user?.name || '';
        if (!userId && !userName) continue;
        const details = await this.getUserDetails(userId, userName);
        // The engine reads top_predictor color from its own cache if present; we also
        // nudge by emitting a harmless update when color becomes known.
        if (details.color) {
          // Store for future lookups; engine uses outcome.resolvedColor in demo but
          // for live data we attach via a small hint map.
          if (!this.engine._userColors) this.engine._userColors = new Map();
          this.engine._userColors.set(userId || userName, details.color);
        }
        if (details.avatarUrl) {
          if (!this.engine._userAvatars) this.engine._userAvatars = new Map();
          this.engine._userAvatars.set(userId || userName, details.avatarUrl);
        }
      }
    }

    async getUserDetails(userId, userName) {
      const key = userId || userName || '';
      if (!key) return { displayName: userName || 'Viewer', color: '', avatarUrl: '' };
      if (this.userProfileCache.has(key)) return this.userProfileCache.get(key);

      const details = { displayName: userName || 'Viewer', color: '', avatarUrl: '' };
      try {
        if (userId) {
          const colorData = await this.apiGet('/chat/color', { user_id: userId });
          const c = colorData.data && colorData.data[0] && colorData.data[0].color;
          if (c) details.color = c;
        }
      } catch (_) { /* ignore */ }

      try {
        const query = userId ? { id: userId } : { login: userName };
        const userData = await this.apiGet('/users', query);
        const u = userData.data && userData.data[0];
        if (u) {
          details.displayName = u.display_name || details.displayName;
          details.avatarUrl = u.profile_image_url || '';
        }
      } catch (_) { /* ignore */ }

      this.userProfileCache.set(key, details);
      return details;
    }
  }

  window.TwitchPredictionsBridge = TwitchPredictionsBridge;
})();
