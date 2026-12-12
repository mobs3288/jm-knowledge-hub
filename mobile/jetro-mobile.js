// Classic script loaded before Runner. Native owns the journal, web owns uploads.
(() => {
    const w = window;
    const cap = w.Capacitor;
    const plugin = cap?.Plugins?.Jetro;
    if (!plugin || !cap.isNativePlatform())
        return;
    const platform = cap.getPlatform();
    const share = async (data) => {
        try {
            await plugin.execute({ ...data, op: 'share' });
            return true;
        }
        catch {
            return false;
        }
    };
    w.JetroNativeShare = { shareFile: share, shareUrl: share };
    if (location.pathname !== '/runner.html')
        return;
    // Ask native for the boot path before Runner binds UI or touches the current session.
    w.jetroLaunch = async (boot) => {
        let busy = true;
        try {
            busy = Object.keys(localStorage).some(key => key.startsWith('jetro.runner.session.') && localStorage.getItem(key));
        }
        catch { /* unavailable storage must postpone the trial */ }
        try {
            const result = await plugin.execute({ op: 'launch', busy });
            if (result.switching)
                return;
        }
        catch { /* bundled shell remains usable without the update service */ }
        const runner = w.JetroRunner;
        if (!runner || !w.RunnerAPI || w.RunnerAPI.envError() ||
            !w.JetroRunnerTracking?.validateNativeBridge(w.JetroNativeTracking)?.valid ||
            !document.getElementById('rnLoginForm')) {
            boot();
            return;
        }
        const startup = boot();
        // Authentication may take longer than the watchdog when offline.
        await Promise.race([Promise.resolve(startup), new Promise(resolve => setTimeout(resolve, 4000))]);
        await plugin.execute({ op: 'healthy', busy }).catch(() => { });
    };
    const meta = {
        bridgeVersion: 1, nativeTracking: true, platform, appVersion: '1.0.1',
        capabilities: { backgroundGps: false, screenOff: false, offlinePersistence: true,
            nativeSessionRecovery: true, pauseResume: true, foregroundService: platform === 'android' }
    };
    function owner() {
        try {
            return JSON.parse(localStorage.getItem('jmhub.auth') || '{}')?.uid || '';
        }
        catch {
            return '';
        }
    }
    function unauthorized() {
        throw Object.assign(new Error('Masuk kembali dengan akun pemilik sesi.'), { code: 'NOT_AUTHORIZED' });
    }
    async function call(op, args = {}) {
        const userId = owner();
        if (!userId || (args.userId && args.userId !== userId))
            unauthorized();
        const result = await plugin.execute({ ...args, op, userId });
        if (userId !== owner())
            unauthorized();
        return result;
    }
    function finalized(row) {
        const { session: s, points } = row;
        const activity = w.JetroRunnerTracking.buildActivityPayload({
            ...s, points, provider: 'native', providerVersion: platform + '-' + meta.appVersion,
            visibility: s.visibility === 'public' ? 'public' : 'private'
        });
        // The canonical summary assumes a continuous route. Exclude every pause boundary.
        if (s.breaks?.length) {
            const core = w.JetroRunnerCore;
            const breaks = new Set(s.breaks);
            let distance = 0, gain = 0, splitGain = 0, prevTime = 0, mark = 1000;
            const splits = [];
            for (let i = 1; i < points.length; i++) {
                if (breaks.has(i))
                    continue;
                const a = points[i - 1], b = points[i], d = core.haversineM(a, b);
                while (d > 0 && distance + d >= mark) {
                    const t = a.t + (b.t - a.t) * (mark - distance) / d;
                    const seconds = Math.round((t - prevTime) / 1000);
                    splits.push({ km: mark / 1000, duration_s: seconds, pace_s_per_km: seconds, elevation_m: core.round(splitGain, 1) });
                    prevTime = t;
                    mark += 1000;
                    splitGain = 0;
                }
                distance += d;
                if (a.altitudeM != null && b.altitudeM != null) {
                    const delta = b.altitudeM - a.altitudeM;
                    if (delta > 1)
                        gain += delta;
                    if (delta > 0.5)
                        splitGain += delta;
                }
            }
            const remaining = distance - mark + 1000, ms = (points.at(-1)?.t || 0) - prevTime;
            const best = splits.map(x => x.duration_s).filter(Boolean);
            if (remaining >= 50 && ms > 0)
                splits.push({ km: core.round(distance / 1000, 2), duration_s: Math.round(ms / 1000),
                    pace_s_per_km: Math.round(ms / remaining), elevation_m: core.round(splitGain, 1), partial: true });
            Object.assign(activity, { splits, distance_m: core.round(distance, 1), elevation_gain_m: core.round(gain, 1),
                avg_pace_s_per_km: distance >= 50 ? core.paceFromMs(s.activeMs, distance) : null,
                best_pace_s_per_km: best.length ? Math.min(...best) : null });
        }
        return { clientId: s.clientId, activity, points, syncOwner: 'web', attempts: 0 };
    }
    const session = (op) => (sessionId) => call(op, { sessionId });
    w.JetroNativeTracking = {
        ...meta,
        async getStatus() { return { ...meta, ...(owner() ? await call('status') : { activeSession: null }) }; },
        async startSession(options) {
            if (!options.userId || options.userId !== owner())
                unauthorized();
            try {
                return await call('start', options);
            }
            catch (e) {
                if (e.code === 'SESSION_EXISTS')
                    e.activeSession = (await call('status')).activeSession;
                throw e;
            }
        },
        pauseSession: session('pause'), resumeSession: session('resume'), cancelSession: session('cancel'),
        getSession: session('get'),
        getPoints: (sessionId, afterSeq = -1, limit = 500) => call('points', { sessionId, afterSeq, limit }),
        async finishSession(sessionId) {
            const form = document.querySelector('#rnFinishForm');
            const edits = form ? Object.fromEntries(new FormData(form)) : {};
            return finalized(await call('finish', { title: edits.title, caption: edits.caption, visibility: edits.visibility, sessionId }));
        },
        async getPendingActivities() {
            const { rows } = await call('pending');
            return { activities: rows.map(finalized) };
        },
        acknowledgeActivitySync: (clientId, cloudId, syncedAt) => call('ack', { clientId, cloudId, syncedAt })
    };
    plugin.addListener('tracking', ({ userId, ...detail }) => {
        if (!userId || userId !== owner())
            return;
        if (detail.type === 'point' && detail.totals) {
            const { distanceM, activeMs } = detail.totals;
            detail.totals = { distanceM, activeMs,
                avgPaceSperKm: distanceM >= 50 ? w.JetroRunnerCore.paceFromMs(activeMs, distanceM) : null,
                currentPaceSperKm: null };
        }
        window.dispatchEvent(new CustomEvent('jetro:native-tracking', { detail }));
        if (detail.notificationFinish)
            location.reload();
    });
})();
