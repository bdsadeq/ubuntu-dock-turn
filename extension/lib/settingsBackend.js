// SPDX-License-Identifier: GPL-3.0-or-later
//
// GSettings-backed storage for ProfileManager. Uses only Gio, so it works in
// both the shell process and the preferences process.

import Gio from 'gi://Gio';

import {parseProfiles, serializeProfiles} from './profiles.js';

export const SHELL_SCHEMA = 'org.gnome.shell';
export const FAVORITES_KEY = 'favorite-apps';

export const KEY_PROFILES = 'profiles';
export const KEY_BACKUP = 'original-favorites';
export const KEY_BACKUP_SAVED = 'original-saved';

export function defaultAppExists(id) {
    try {
        return Gio.DesktopAppInfo.new(id) !== null;
    } catch {
        return false;
    }
}

/**
 * @param {Gio.Settings} extSettings  this extension's settings
 * @param {Gio.Settings} shellSettings  org.gnome.shell settings
 * @param {(id: string) => boolean} [appExists]
 * @param {() => Promise<void>} [settle]  wait for the Dock to redraw between
 *   the two writes of a switch (see planFavoriteWrites)
 */
export function createBackend(extSettings, shellSettings, appExists = defaultAppExists, settle = undefined) {
    return {
        getFavorites() {
            return shellSettings.get_strv(FAVORITES_KEY);
        },
        setFavorites(ids) {
            if (!shellSettings.is_writable(FAVORITES_KEY))
                return false;
            return shellSettings.set_strv(FAVORITES_KEY, ids);
        },
        readState() {
            return {
                profiles: parseProfiles(extSettings.get_string(KEY_PROFILES)),
                backup: extSettings.get_strv(KEY_BACKUP),
                backupSaved: extSettings.get_boolean(KEY_BACKUP_SAVED),
            };
        },
        writeState(state) {
            // Write all keys in one delayed-apply transaction so the backup
            // and its "saved" flag can never get out of step.
            for (const k of [KEY_PROFILES, KEY_BACKUP, KEY_BACKUP_SAVED]) {
                if (!extSettings.is_writable(k))
                    return false;
            }
            extSettings.delay();
            try {
                const ok = extSettings.set_string(KEY_PROFILES, serializeProfiles(state.profiles)) &&
                    extSettings.set_strv(KEY_BACKUP, state.backup) &&
                    extSettings.set_boolean(KEY_BACKUP_SAVED, state.backupSaved);
                if (!ok) {
                    extSettings.revert();
                    return false;
                }
                extSettings.apply();
                return true;
            } catch (e) {
                extSettings.revert();
                throw e;
            }
        },
        appExists,
        settle,
    };
}
