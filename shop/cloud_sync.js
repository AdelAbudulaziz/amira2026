(function (global) {
    var listeners = {};
    var trackedKeys = {};
    var pauseUntil = 0;
    var pollTimer = null;

    var config = {
        supabaseUrl: global.SHOP_SUPABASE_URL || "",
        supabaseKey: global.SHOP_SUPABASE_ANON_KEY || "",
        table: global.SHOP_SYNC_TABLE || "shop_kv_store",
        tenantId: global.SHOP_TENANT_ID || "center_online_default",
        pollIntervalMs: 8000,
        debug: true
    };

    function logWarn(msg, err) {
        if (!config.debug || !global.console || !global.console.warn) return;
        if (err) global.console.warn("[ShopCloud] " + msg, err);
        else global.console.warn("[ShopCloud] " + msg);
    }

    function notify(key, value) {
        var list = listeners[key] || [];
        for (var i = 0; i < list.length; i++) {
            try {
                list[i](value, key);
            } catch (e) {
                logWarn("Listener error for " + key, e);
            }
        }
    }

    function isReady() {
        return Boolean(config.supabaseUrl && config.supabaseKey && global.fetch);
    }

    function getHeaders(extra) {
        var h = {
            "apikey": config.supabaseKey,
            "Authorization": "Bearer " + config.supabaseKey
        };
        if (extra) {
            for (var k in extra) {
                if (Object.prototype.hasOwnProperty.call(extra, k)) {
                    h[k] = extra[k];
                }
            }
        }
        return h;
    }

    function pushRemote(key, value) {
        if (!isReady()) {
            logWarn("Missing supabaseUrl or supabaseKey; push skipped for " + key);
            return;
        }
        var endpoint = config.supabaseUrl.replace(/\/+$/, "") +
            "/rest/v1/" + config.table + "?on_conflict=tenant_id,storage_key";

        global.fetch(endpoint, {
            method: "POST",
            headers: getHeaders({
                "Content-Type": "application/json",
                "Prefer": "resolution=merge-duplicates,return=minimal"
            }),
            body: JSON.stringify([{
                tenant_id: config.tenantId,
                storage_key: key,
                payload: value,
                updated_at: new Date().toISOString()
            }])
        })
        .then(function (res) {
            if (!res.ok) {
                logWarn("Push failed (" + res.status + ") for " + key);
            }
        })
        .catch(function (err) {
            logWarn("Push network error for " + key, err);
        });
    }

    function pullRemote(key) {
        if (!key) return;
        trackedKeys[key] = true;
        if (Date.now() < pauseUntil) return;
        if (!isReady()) return;

        var endpoint = config.supabaseUrl.replace(/\/+$/, "") +
            "/rest/v1/" + config.table +
            "?tenant_id=eq." + encodeURIComponent(config.tenantId) +
            "&storage_key=eq." + encodeURIComponent(key) +
            "&select=payload,updated_at";

        global.fetch(endpoint, {
            headers: getHeaders()
        })
        .then(function (res) {
            if (!res.ok) {
                logWarn("Pull failed (" + res.status + ") for " + key);
                return [];
            }
            return res.json();
        })
        .then(function (rows) {
            if (Date.now() < pauseUntil) return;
            if (!Array.isArray(rows) || !rows.length) return;
            var remoteVal = rows[0].payload;
            var serialized = JSON.stringify(remoteVal);
            var localRaw = null;
            try {
                localRaw = global.localStorage.getItem(key);
            } catch (e) {}

            if (localRaw !== serialized) {
                try {
                    global.localStorage.setItem(key, serialized);
                } catch (e) {}
                notify(key, remoteVal);
            }
        })
        .catch(function (err) {
            logWarn("Pull network error for " + key, err);
        });
    }

    function pullAllTracked() {
        var keys = Object.keys(trackedKeys);
        for (var i = 0; i < keys.length; i++) {
            pullRemote(keys[i]);
        }
    }

    function startPolling() {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(function () {
            if (global.document && global.document.hidden) return;
            pullAllTracked();
        }, config.pollIntervalMs || 8000);
    }

    global.addEventListener("storage", function (e) {
        if (!e || !e.key) return;
        var parsed = e.newValue;
        try { parsed = e.newValue ? JSON.parse(e.newValue) : null; } catch (err) {}
        notify(e.key, parsed);
    });

    if (global.document && global.document.addEventListener) {
        global.document.addEventListener("visibilitychange", function () {
            if (!global.document.hidden) {
                pullAllTracked();
            }
        });
    }

    global.addEventListener("focus", function () {
        pullAllTracked();
    });

    global.ShopCloud = {
        configure: function (opts) {
            opts = opts || {};
            for (var k in opts) {
                if (Object.prototype.hasOwnProperty.call(opts, k)) {
                    config[k] = opts[k];
                }
            }
            startPolling();
            pullAllTracked();
        },
        trackKeys: function (keys) {
            if (!Array.isArray(keys)) return;
            for (var i = 0; i < keys.length; i++) {
                if (keys[i]) trackedKeys[keys[i]] = true;
            }
            pullAllTracked();
        },
        pullAll: pullAllTracked,
        pausePull: function (ms) {
            pauseUntil = Date.now() + (parseInt(ms, 10) || 5000);
        },
        resumePull: function () {
            pauseUntil = 0;
            pullAllTracked();
        },
        push: function (key, value) {
            if (!key) return;
            trackedKeys[key] = true;
            try {
                global.localStorage.setItem(key, JSON.stringify(value));
            } catch (e) {}
            notify(key, value);
            pushRemote(key, value);
        },
        pull: pullRemote,
        onUpdate: function (key, cb) {
            if (!key || typeof cb !== "function") return;
            trackedKeys[key] = true;
            if (!listeners[key]) listeners[key] = [];
            listeners[key].push(cb);
            pullRemote(key);
        }
    };

    startPolling();
})(window);
