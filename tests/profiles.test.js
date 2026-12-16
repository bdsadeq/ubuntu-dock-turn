// Unit tests for extension/lib/profiles.js using an in-memory fake backend.
import {test, assert, run} from './harness.js';
import {
    ProfileManager, parseProfiles, serializeProfiles, defaultProfiles, sameList,
    planFavoriteWrites, longestCommonSubsequence,
} from '../extension/lib/profiles.js';

// Port of Ubuntu Dock 24.04's incremental Dash._redisplay() ordering logic
// (dash.js): it is what makes a one-shot multi-move write show the wrong order.
function ubuntuDockRedisplay(oldApps, newApps) {
    const box = [...oldApps];
    const added = [], removed = [];
    let ni = 0, oi = 0;
    while (ni < newApps.length || oi < oldApps.length) {
        const o = oi < oldApps.length ? oldApps[oi] : null;
        const n = ni < newApps.length ? newApps[ni] : null;
        if (o === n) {
            oi++;
            ni++;
            continue;
        }
        if (o && !newApps.includes(o)) {
            removed.push(oi);
            oi++;
            continue;
        }
        if (n && !oldApps.includes(n)) {
            added.push({app: n, pos: ni});
            ni++;
            continue;
        }
        const next = ni + 1 < newApps.length ? newApps[ni + 1] : null;
        const alreadyRemoved = removed.some(i => oldApps[i] === n);
        if ((next && next === o) || alreadyRemoved) {
            added.push({app: n, pos: ni + removed.length});
            ni++;
        } else {
            removed.push(oi);
            oi++;
        }
    }
    const items = box.map(app => ({app}));
    const removedItems = removed.map(i => items[i]);
    for (const a of added)
        items.splice(a.pos, 0, {app: a.app});
    return items.filter(it => !removedItems.includes(it)).map(it => it.app);
}

const INSTALLED = new Set([
    'code.desktop', 'org.gnome.Terminal.desktop', 'slack_slack.desktop',
    'godot.desktop', 'org.gnome.Nautilus.desktop', 'firefox_firefox.desktop',
    'org.gnome.Calculator.desktop', 'thunderbird.desktop',
]);
const ORIGINAL = ['firefox_firefox.desktop', 'thunderbird.desktop', 'org.gnome.Nautilus.desktop', 'org.gnome.Calculator.desktop'];
const WORK = ['code.desktop', 'org.gnome.Terminal.desktop', 'slack_slack.desktop'];
const PERSONAL = ['godot.desktop', 'org.gnome.Nautilus.desktop', 'firefox_firefox.desktop'];

function makeBackend(initialFavs = ORIGINAL) {
    // Persist like GSettings does: profiles round-trip through JSON.
    const b = {
        writes: [],
        failOnWrite: -1,
        favs: [...initialFavs],
        stored: {profiles: serializeProfiles(defaultProfiles()), backup: [], backupSaved: false},
        failSetFavorites: false,
        throwSetFavorites: false,
        failWriteState: false,
        silentlyIgnoreSet: false,
        setCalls: 0,
        writeCalls: 0,
        getFavorites() {
            return [...this.favs];
        },
        setFavorites(ids) {
            this.setCalls++;
            this.writes.push([...ids]);
            if (this.failOnWrite === this.setCalls)
                return false;
            if (this.throwSetFavorites)
                throw new Error('dconf unavailable');
            if (this.failSetFavorites)
                return false;
            if (!this.silentlyIgnoreSet)
                this.favs = [...ids];
            return true;
        },
        readState() {
            return {
                profiles: parseProfiles(this.stored.profiles),
                backup: [...this.stored.backup],
                backupSaved: this.stored.backupSaved,
            };
        },
        writeState(s) {
            this.writeCalls++;
            if (this.failWriteState)
                return false;
            this.stored = {profiles: serializeProfiles(s.profiles), backup: [...s.backup], backupSaved: s.backupSaved};
            return true;
        },
        appExists(id) {
            return INSTALLED.has(id);
        },
    };
    return b;
}

function setup(favs) {
    const b = makeBackend(favs);
    return {b, m: new ProfileManager(b)};
}

function captureWorkAndPersonal(b, m) {
    b.favs = [...WORK];
    m.saveCurrentToProfile('Work');
    b.favs = [...PERSONAL];
    m.saveCurrentToProfile('Personal');
    b.favs = [...ORIGINAL];
}

// ---------------------------------------------------------------- defaults
test('starter profiles are Work and Personal with no hardcoded apps', async () => {
    const {m} = setup();
    assert.deepEqual(m.listProfiles(), [{name: 'Work', apps: []}, {name: 'Personal', apps: []}]);
});

test('fresh install with unsaved profiles reports Custom', async () => {
    const {m} = setup();
    assert.equal(m.activeProfileName(), null);
});

// ------------------------------------------------------------- save / load
test('save current Dock to a profile and load it back', async () => {
    const {b, m} = setup(WORK);
    const r = m.saveCurrentToProfile('Work');
    assert.deepEqual(r, {name: 'Work', apps: WORK});
    // fresh manager over the same persisted data (simulates restart)
    const m2 = new ProfileManager(b);
    assert.deepEqual(m2.getProfile('Work').apps, WORK);
    assert.ok(m2.isSaved('Work'));
    assert.ok(!m2.isSaved('Personal'));
});

test('saving does not change the Dock or take a backup', async () => {
    const {b, m} = setup(WORK);
    m.saveCurrentToProfile('Work');
    assert.deepEqual(b.favs, WORK);
    assert.equal(b.setCalls, 0);
    assert.ok(!m.hasOriginalBackup());
});

test('saving preserves exact order', async () => {
    const order = ['slack_slack.desktop', 'code.desktop', 'org.gnome.Terminal.desktop'];
    const {m} = setup(order);
    m.saveCurrentToProfile('Work');
    assert.deepEqual(m.getProfile('Work').apps, order);
});

test('saving an empty Dock is refused', async () => {
    const {m} = setup([]);
    assert.throws(() => m.saveCurrentToProfile('Work'), 'empty-dock');
    assert.ok(!m.isSaved('Work'));
});

test('overwriting a saved profile replaces its apps', async () => {
    const {b, m} = setup(WORK);
    m.saveCurrentToProfile('Work');
    b.favs = [...PERSONAL];
    m.saveCurrentToProfile('Work');
    assert.deepEqual(m.getProfile('Work').apps, PERSONAL);
});

test('save to unknown profile fails', async () => {
    const {m} = setup();
    assert.throws(() => m.saveCurrentToProfile('Nope'), 'not-found');
});

// ------------------------------------------------------------------ switch
test('switch applies the profile apps in saved order', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    const r = await m.switchTo('Work');
    assert.deepEqual(r, {name: 'Work', changed: true});
    assert.deepEqual(b.favs, WORK);
    assert.equal(m.activeProfileName(), 'Work');
    await m.switchTo('Personal');
    assert.deepEqual(b.favs, PERSONAL);
    assert.equal(m.activeProfileName(), 'Personal');
    await m.switchTo('Work');
    assert.deepEqual(b.favs, WORK);
});

test('switch is case-insensitive on name', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    await m.switchTo('work');
    assert.deepEqual(b.favs, WORK);
});

test('switch to already-active profile does not write', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    b.favs = [...WORK];
    const r = await m.switchTo('Work');
    assert.equal(r.changed, false);
    assert.equal(b.setCalls, 0);
    assert.ok(!m.hasOriginalBackup(), 'no backup when Dock did not change');
});

test('manual pin change that matches no profile shows Custom', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    await m.switchTo('Work');
    b.favs = [...WORK, 'org.gnome.Calculator.desktop'];
    assert.equal(m.activeProfileName(), null);
    b.favs = [WORK[1], WORK[0], WORK[2]]; // reorder only
    assert.equal(m.activeProfileName(), null, 'order matters for a match');
    b.favs = [...WORK];
    assert.equal(m.activeProfileName(), 'Work');
});

// ------------------------------------------------------------------ backup
test('original backup is taken immediately before the first switch', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    assert.ok(!m.hasOriginalBackup());
    await m.switchTo('Work');
    assert.ok(m.hasOriginalBackup());
    assert.deepEqual(m.originalBackup(), ORIGINAL);
});

test('backup is taken only once (later switches and restarts keep it)', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    await m.switchTo('Work');
    await m.switchTo('Personal');
    b.favs = ['org.gnome.Calculator.desktop'];
    await m.switchTo('Work');
    const restarted = new ProfileManager(b);
    await restarted.switchTo('Personal');
    assert.deepEqual(restarted.originalBackup(), ORIGINAL);
});

test('profile CRUD never takes a backup or changes the Dock', async () => {
    const {b, m} = setup();
    m.addProfile('Gaming');
    m.renameProfile('Gaming', 'Play');
    m.deleteProfile('Play');
    m.listProfiles();
    m.activeProfileName();
    assert.equal(b.setCalls, 0);
    assert.deepEqual(b.favs, ORIGINAL);
    assert.ok(!m.hasOriginalBackup());
});

// ----------------------------------------------------------------- restore
test('restore puts back the exact original values and order', async () => {
    const weird = ['thunderbird.desktop', 'uninstalled-app.desktop', 'firefox_firefox.desktop', 'thunderbird.desktop'];
    const {b, m} = setup(weird);
    captureWorkAndPersonal(b, m);
    b.favs = [...weird];
    await m.switchTo('Work');
    await m.switchTo('Personal');
    const r = await m.restoreOriginal();
    assert.equal(r.changed, true);
    assert.deepEqual(b.favs, weird, 'restore keeps order, duplicates and uninstalled IDs');
    assert.ok(m.hasOriginalBackup(), 'restore stays available afterwards');
    assert.deepEqual(m.originalBackup(), weird);
});

test('restore without a backup is refused and does not touch the Dock', async () => {
    const {b, m} = setup();
    await assert.rejects(() => m.restoreOriginal(), 'no-backup');
    assert.equal(b.setCalls, 0);
});

test('restore never applies an empty original list', async () => {
    const {b, m} = setup([]);
    b.favs = [...WORK];
    m.saveCurrentToProfile('Work');
    b.favs = [];
    await m.switchTo('Work');
    assert.deepEqual(m.originalBackup(), []);
    await assert.rejects(() => m.restoreOriginal(), 'empty-backup');
    assert.deepEqual(b.favs, WORK);
});

// ------------------------------------------------ missing / unsaved / errors
test('unsaved profile never clears the Dock', async () => {
    const {b, m} = setup();
    const e = await assert.rejects(() => m.switchTo('Work'), 'unsaved');
    assert.ok(/Save Current Dock/.test(e.message));
    assert.deepEqual(b.favs, ORIGINAL);
    assert.equal(b.setCalls, 0);
    assert.ok(!m.hasOriginalBackup());
});

test('unknown profile is refused', async () => {
    const {b, m} = setup();
    await assert.rejects(() => m.switchTo('Nope'), 'not-found');
    assert.equal(b.setCalls, 0);
});

test('missing app leaves the Dock untouched and names the app', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    INSTALLED.delete('slack_slack.desktop');
    try {
        const e = await assert.rejects(() => m.switchTo('Work'), 'missing-apps');
        assert.deepEqual(e.details.missing, ['slack_slack.desktop']);
        assert.ok(e.message.includes('slack_slack'), e.message);
        assert.deepEqual(b.favs, ORIGINAL);
        assert.equal(b.setCalls, 0);
        assert.ok(!m.hasOriginalBackup(), 'no backup on refused switch');
    } finally {
        INSTALLED.add('slack_slack.desktop');
    }
});

test('failed favorites write (returns false) is reported, not a success', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    b.failSetFavorites = true;
    await assert.rejects(() => m.switchTo('Work'), 'write-failed');
    assert.deepEqual(b.favs, ORIGINAL);
    assert.equal(m.activeProfileName(), null);
});

test('failed favorites write (throws) is reported', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    b.throwSetFavorites = true;
    await assert.rejects(() => m.switchTo('Work'), 'write-failed');
});

test('write that does not stick is detected', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    b.silentlyIgnoreSet = true;
    await assert.rejects(() => m.switchTo('Work'), 'write-failed');
});

test('backup write failure aborts the switch before touching the Dock', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    b.failWriteState = true;
    await assert.rejects(() => m.switchTo('Work'), 'write-failed');
    assert.equal(b.setCalls, 0);
    assert.deepEqual(b.favs, ORIGINAL);
});

test('failed restore write is reported', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    await m.switchTo('Work');
    b.failSetFavorites = true;
    await assert.rejects(() => m.restoreOriginal(), 'write-failed');
    assert.deepEqual(b.favs, WORK);
});

test('failed profile save is reported and nothing changes', async () => {
    const {b, m} = setup(WORK);
    b.failWriteState = true;
    assert.throws(() => m.saveCurrentToProfile('Work'), 'write-failed');
    b.failWriteState = false;
    assert.ok(!m.isSaved('Work'));
});

// -------------------------------------------------------------------- CRUD
test('add, rename and delete profiles', async () => {
    const {b, m} = setup(WORK);
    assert.equal(m.addProfile('  Game   Dev '), 'Game Dev');
    m.saveCurrentToProfile('Game Dev');
    m.renameProfile('Game Dev', 'Studio');
    assert.deepEqual(m.getProfile('Studio').apps, WORK, 'rename keeps apps');
    assert.equal(m.getProfile('Game Dev'), null);
    m.deleteProfile('Studio');
    assert.deepEqual(m.listProfiles().map(p => p.name), ['Work', 'Personal']);
    assert.deepEqual(b.favs, WORK);
});

test('names must be non-empty and unique (case-insensitive)', async () => {
    const {m} = setup();
    assert.throws(() => m.addProfile('   '), 'invalid-name');
    assert.throws(() => m.addProfile('work'), 'duplicate-name');
    assert.throws(() => m.renameProfile('Personal', 'WORK'), 'duplicate-name');
    assert.throws(() => m.addProfile('x'.repeat(65)), 'invalid-name');
    m.renameProfile('Work', 'WORK'); // changing case of itself is fine
    assert.ok(m.getProfile('WORK'));
});

test('deleting the active profile does not change the Dock', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    await m.switchTo('Work');
    const calls = b.setCalls;
    m.deleteProfile('Work');
    assert.deepEqual(b.favs, WORK);
    assert.equal(b.setCalls, calls);
    assert.equal(m.activeProfileName(), null);
});

// ---------------------------------------------------------------- parsing
test('corrupt stored JSON falls back to starter profiles', async () => {
    assert.deepEqual(parseProfiles('not json'), defaultProfiles());
    assert.deepEqual(parseProfiles('{}'), defaultProfiles());
    assert.deepEqual(parseProfiles('[{"name":"A","apps":[1,2]},{"name":""},null,{"name":"a"}]'),
        [{name: 'A', apps: []}]);
    assert.deepEqual(parseProfiles('[]'), []);
});

test('sameList', async () => {
    assert.ok(sameList(['a', 'b'], ['a', 'b']));
    assert.ok(!sameList(['a', 'b'], ['b', 'a']));
    assert.ok(!sameList(['a'], null));
});

// --------------------------------------------- Ubuntu Dock redraw ordering
test('simulated Ubuntu Dock reproduces the one-shot reorder bug', async () => {
    // Exactly what was observed in a real GNOME Shell 46 session.
    const shown = ubuntuDockRedisplay(
        ['firefox', 'files', 'calc', 'term'], ['vscode', 'term', 'slack']);
    assert.deepEqual(shown, ['vscode', 'slack', 'term'], 'model should match the observed bug');
});

test('planned writes make Ubuntu Dock show the exact target order', async () => {
    const apps = ['a', 'b', 'c', 'd', 'e', 'f'];
    let seed = 7;
    const rnd = n => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed % n;
    };
    const pick = () => {
        const pool = [...apps], out = [];
        const len = 1 + rnd(apps.length);
        while (out.length < len)
            out.push(pool.splice(rnd(pool.length), 1)[0]);
        return out;
    };
    let naiveWrong = 0;
    for (let k = 0; k < 2000; k++) {
        const cur = pick(), tgt = pick();
        let shown = [...cur];
        const steps = planFavoriteWrites(cur, tgt);
        for (const step of steps) {
            assert.ok(step.length > 0, 'never writes an empty list');
            shown = ubuntuDockRedisplay(shown, step);
        }
        assert.deepEqual(shown, sameList(cur, tgt) ? cur : tgt, `${cur} -> ${tgt} via ${JSON.stringify(steps)}`);
        if (steps.length && !sameList(steps[steps.length - 1], tgt))
            throw new Error('last step must be the target');
        if (!sameList(ubuntuDockRedisplay(cur, tgt), tgt))
            naiveWrong++;
    }
    assert.ok(naiveWrong > 0, 'sanity: a single write is sometimes drawn wrong');
});

test('longestCommonSubsequence', async () => {
    assert.deepEqual(longestCommonSubsequence(['a', 'b', 'c', 'd'], ['b', 'd', 'a']), ['b', 'd']);
    assert.deepEqual(longestCommonSubsequence([], ['a']), []);
});

test('switch uses a two-step write when needed and waits for the Dock to settle', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    let settles = 0;
    b.settle = async () => {
        settles++;
    };
    b.favs = ['firefox_firefox.desktop', 'org.gnome.Nautilus.desktop', 'org.gnome.Terminal.desktop'];
    b.writes = [];
    await m.switchTo('Work');
    assert.deepEqual(b.writes, [['org.gnome.Terminal.desktop'], WORK]);
    assert.equal(settles, 1);
    assert.deepEqual(b.favs, WORK);
});

test('failure on the second write rolls back to the previous pins', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    const before = ['firefox_firefox.desktop', 'org.gnome.Nautilus.desktop', 'org.gnome.Terminal.desktop'];
    b.favs = [...before];
    b.setCalls = 0;
    b.failOnWrite = 2;
    await assert.rejects(() => m.switchTo('Work'), 'write-failed');
    assert.deepEqual(b.favs, before, 'previous pins restored');
    assert.ok(!m.busy);
});

test('a second switch while one is in progress is refused', async () => {
    const {b, m} = setup();
    captureWorkAndPersonal(b, m);
    let release;
    b.settle = () => new Promise(r => {
        release = r;
    });
    b.favs = ['firefox_firefox.desktop', 'org.gnome.Nautilus.desktop', 'org.gnome.Terminal.desktop'];
    const first = m.switchTo('Work');
    assert.ok(m.busy);
    await assert.rejects(() => m.switchTo('Personal'), 'busy');
    await assert.rejects(() => m.restoreOriginal(), 'busy');
    release();
    await first;
    assert.deepEqual(b.favs, WORK);
    assert.ok(!m.busy);
});

const failed = await run('profiles');
if (failed)
    imports.system.exit(1);
