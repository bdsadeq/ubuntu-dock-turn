// Integration test: real Gio.Settings + extension schema, run against the
// in-memory GSettings backend (never touches the user's dconf database).
// Run via scripts/test.sh, which compiles the schemas into a temp dir.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assert, run} from './harness.js';
import {ProfileManager} from '../extension/lib/profiles.js';
import {createBackend, KEY_PROFILES, KEY_BACKUP, KEY_BACKUP_SAVED} from '../extension/lib/settingsBackend.js';

if (GLib.getenv('GSETTINGS_BACKEND') !== 'memory') {
    printerr('Refusing to run: GSETTINGS_BACKEND must be "memory" (use scripts/test.sh).');
    imports.system.exit(2);
}

const ORIGINAL = ['firefox_firefox.desktop', 'org.gnome.Nautilus.desktop', 'snap-store_snap-store.desktop'];
const WORK = ['code.desktop', 'org.gnome.Terminal.desktop', 'slack_slack.desktop'];

function fresh() {
    const ext = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.dock-turn'});
    const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
    for (const k of [KEY_PROFILES, KEY_BACKUP, KEY_BACKUP_SAVED])
        ext.reset(k);
    shell.set_strv('favorite-apps', ORIGINAL);
    const m = new ProfileManager(createBackend(ext, shell, () => true));
    return {ext, shell, m};
}

test('schema defaults give Work and Personal, unsaved, no backup', async () => {
    const {m, ext} = fresh();
    assert.deepEqual(m.listProfiles().map(p => [p.name, p.apps.length]), [['Work', 0], ['Personal', 0]]);
    assert.equal(ext.get_boolean(KEY_BACKUP_SAVED), false);
});

test('round trip through real GSettings: save, switch, backup, restore', async () => {
    const {m, ext, shell} = fresh();
    shell.set_strv('favorite-apps', WORK);
    m.saveCurrentToProfile('Work');
    shell.set_strv('favorite-apps', ORIGINAL);

    let changes = 0;
    const id = shell.connect('changed::favorite-apps', () => changes++);
    await m.switchTo('Work');
    shell.disconnect(id);

    assert.deepEqual(shell.get_strv('favorite-apps'), WORK);
    assert.equal(changes, 1, 'exactly one favorites write');
    assert.equal(ext.get_boolean(KEY_BACKUP_SAVED), true);
    assert.deepEqual(ext.get_strv(KEY_BACKUP), ORIGINAL);

    // A second Settings object (like a restarted shell) sees the same data.
    const ext2 = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.dock-turn'});
    const m2 = new ProfileManager(createBackend(ext2, shell, () => true));
    assert.deepEqual(m2.getProfile('Work').apps, WORK);
    assert.equal(m2.activeProfileName(), 'Work');

    await m2.restoreOriginal();
    assert.deepEqual(shell.get_strv('favorite-apps'), ORIGINAL);
});

test('profiles key stores readable JSON', async () => {
    const {m, ext, shell} = fresh();
    shell.set_strv('favorite-apps', WORK);
    m.saveCurrentToProfile('Work');
    const parsed = JSON.parse(ext.get_string(KEY_PROFILES));
    assert.deepEqual(parsed[0], {name: 'Work', apps: WORK});
});

test('real missing desktop entry is detected with Gio.DesktopAppInfo', async () => {
    const {ext, shell} = fresh();
    const m = new ProfileManager(createBackend(ext, shell)); // default appExists
    shell.set_strv('favorite-apps', ['dock-turn-definitely-not-installed.desktop']);
    m.saveCurrentToProfile('Work');
    shell.set_strv('favorite-apps', ORIGINAL);
    const e = await assert.rejects(() => m.switchTo('Work'), 'missing-apps');
    assert.ok(e.message.includes('dock-turn-definitely-not-installed'));
    assert.deepEqual(shell.get_strv('favorite-apps'), ORIGINAL);
    assert.equal(ext.get_boolean(KEY_BACKUP_SAVED), false);
});

const failed = await run('gsettings');
if (failed)
    imports.system.exit(1);
