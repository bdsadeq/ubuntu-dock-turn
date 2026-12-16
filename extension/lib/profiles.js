// SPDX-License-Identifier: GPL-3.0-or-later
//
// Ubuntu Dock Turn — profile logic.
//
// This module is deliberately free of any GNOME/GI imports so it can be
// unit-tested with plain gjs (or node) without a desktop session. All I/O goes
// through a small "backend" object injected by the caller:
//
//   backend.getFavorites()          -> string[]   current pinned app IDs, in order
//   backend.setFavorites(ids)       -> boolean    false (or throw) on failure
//   backend.readState()             -> {profiles, backup, backupSaved}
//   backend.writeState(state)       -> boolean    false (or throw) on failure
//   backend.appExists(id)           -> boolean    desktop entry is installed
//   backend.settle()                -> Promise    (optional) resolves once the
//                                                 Dock has redrawn after a write
//
// Profiles are stored as an ordered list of {name, apps}. An empty `apps`
// array means "not saved yet": such a profile can be captured, but it can
// never be applied, so selecting it never clears the Dock.

export const DEFAULT_PROFILE_NAMES = Object.freeze(['Work', 'Personal']);
export const MAX_NAME_LENGTH = 64;

export class DockTurnError extends Error {
    constructor(code, message, details = {}) {
        super(message);
        this.name = 'DockTurnError';
        this.code = code;
        this.details = details;
    }
}

export function sameList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
        return false;
    return a.every((v, i) => v === b[i]);
}

function isStringArray(v) {
    return Array.isArray(v) && v.every(x => typeof x === 'string');
}

export function normalizeName(name) {
    if (typeof name !== 'string')
        return '';
    return name.replace(/\s+/g, ' ').trim();
}

export function defaultProfiles() {
    return DEFAULT_PROFILE_NAMES.map(name => ({name, apps: []}));
}

/**
 * Parse the persisted JSON profile list, dropping anything malformed instead
 * of crashing the shell. Returns a fresh array.
 */
export function parseProfiles(json) {
    let raw;
    try {
        raw = JSON.parse(json);
    } catch {
        return defaultProfiles();
    }
    if (!Array.isArray(raw))
        return defaultProfiles();

    const seen = new Set();
    const out = [];
    for (const p of raw) {
        if (!p || typeof p !== 'object')
            continue;
        const name = normalizeName(p.name);
        if (!name || seen.has(name.toLowerCase()))
            continue;
        seen.add(name.toLowerCase());
        out.push({name, apps: isStringArray(p.apps) ? [...p.apps] : []});
    }
    return out;
}

export function serializeProfiles(profiles) {
    return JSON.stringify(profiles.map(p => ({name: p.name, apps: [...p.apps]})));
}

/** Longest common subsequence of two ID lists (order-preserving). */
export function longestCommonSubsequence(a, b) {
    const n = a.length, m = b.length;
    const dp = Array.from({length: n + 1}, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--)
            dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
    const out = [];
    for (let i = 0, j = 0; i < n && j < m;) {
        if (a[i] === b[j]) {
            out.push(a[i]);
            i++;
            j++;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            i++;
        } else {
            j++;
        }
    }
    return out;
}

/**
 * Plan the favorite-apps writes needed to go from `current` to `target`.
 *
 * Ubuntu Dock (dash-to-dock) redraws incrementally and assumes one item moves
 * at a time; a single write that both removes launchers and adds others after
 * them can be drawn in the wrong order until the next full redraw. To keep the
 * visible order exact we first write a pure removal (the apps the two lists
 * share, in an order both agree on), let the Dock redraw, then write the
 * target, which is then a pure addition. The intermediate step is only used
 * when it is non-empty and actually needed; the last step is always `target`.
 */
export function planFavoriteWrites(current, target) {
    if (sameList(current, target))
        return [];
    const common = longestCommonSubsequence(current, target);
    const pureRemoval = common.length === target.length;   // target ⊂ current, in order
    const pureAddition = common.length === current.length; // current ⊂ target, in order
    if (common.length === 0 || pureRemoval || pureAddition)
        return [[...target]];
    return [common, [...target]];
}

/** Human-friendly label for an app ID when no display name is available. */
export function shortAppName(id) {
    return id.replace(/\.desktop$/, '');
}

export class ProfileManager {
    constructor(backend) {
        for (const fn of ['getFavorites', 'setFavorites', 'readState', 'writeState', 'appExists']) {
            if (typeof backend?.[fn] !== 'function')
                throw new TypeError(`backend.${fn} must be a function`);
        }
        this._backend = backend;
        this._busy = false;
    }

    get busy() {
        return this._busy;
    }

    async _settle() {
        if (typeof this._backend.settle === 'function')
            await this._backend.settle();
    }

    // ----- reading -------------------------------------------------------

    _state() {
        const s = this._backend.readState() ?? {};
        return {
            profiles: Array.isArray(s.profiles) ? s.profiles.map(p => ({name: p.name, apps: [...p.apps]})) : [],
            backup: isStringArray(s.backup) ? [...s.backup] : [],
            backupSaved: !!s.backupSaved,
        };
    }

    _write(state) {
        let ok;
        try {
            ok = this._backend.writeState(state);
        } catch (e) {
            throw new DockTurnError('write-failed', `Could not save Dock Turn settings: ${e.message}`);
        }
        if (ok === false)
            throw new DockTurnError('write-failed', 'Could not save Dock Turn settings.');
    }

    _favorites() {
        const fav = this._backend.getFavorites();
        if (!isStringArray(fav))
            throw new DockTurnError('read-failed', 'Could not read the current pinned apps.');
        return [...fav];
    }

    listProfiles() {
        return this._state().profiles;
    }

    getProfile(name) {
        const key = normalizeName(name).toLowerCase();
        return this.listProfiles().find(p => p.name.toLowerCase() === key) ?? null;
    }

    isSaved(name) {
        const p = this.getProfile(name);
        return !!p && p.apps.length > 0;
    }

    currentFavorites() {
        return this._favorites();
    }

    /** Name of the first saved profile that exactly matches the Dock, or null ("Custom"). */
    activeProfileName() {
        const current = this._favorites();
        const match = this.listProfiles().find(p => p.apps.length > 0 && sameList(p.apps, current));
        return match ? match.name : null;
    }

    hasOriginalBackup() {
        return this._state().backupSaved;
    }

    originalBackup() {
        const s = this._state();
        return s.backupSaved ? s.backup : null;
    }

    // ----- profile CRUD (never touches the Dock) -------------------------

    _validateNewName(profiles, name, ignoreIndex = -1) {
        const n = normalizeName(name);
        if (!n)
            throw new DockTurnError('invalid-name', 'Profile name cannot be empty.');
        if (n.length > MAX_NAME_LENGTH)
            throw new DockTurnError('invalid-name', `Profile name is longer than ${MAX_NAME_LENGTH} characters.`);
        const clash = profiles.findIndex(p => p.name.toLowerCase() === n.toLowerCase());
        if (clash !== -1 && clash !== ignoreIndex)
            throw new DockTurnError('duplicate-name', `A profile named “${n}” already exists.`);
        return n;
    }

    _indexOf(profiles, name) {
        const key = normalizeName(name).toLowerCase();
        const i = profiles.findIndex(p => p.name.toLowerCase() === key);
        if (i === -1)
            throw new DockTurnError('not-found', `Profile “${normalizeName(name)}” does not exist.`);
        return i;
    }

    addProfile(name) {
        const s = this._state();
        const n = this._validateNewName(s.profiles, name);
        s.profiles.push({name: n, apps: []});
        this._write(s);
        return n;
    }

    renameProfile(oldName, newName) {
        const s = this._state();
        const i = this._indexOf(s.profiles, oldName);
        const n = this._validateNewName(s.profiles, newName, i);
        s.profiles[i].name = n;
        this._write(s);
        return n;
    }

    deleteProfile(name) {
        const s = this._state();
        const i = this._indexOf(s.profiles, name);
        s.profiles.splice(i, 1);
        this._write(s);
    }

    /**
     * Save the current pinned apps into a profile. Callers must confirm with
     * the user first when `isSaved(name)` is true (overwrite).
     */
    saveCurrentToProfile(name) {
        const current = this._favorites();
        if (current.length === 0)
            throw new DockTurnError('empty-dock', 'The Dock has no pinned apps, so there is nothing to save.');
        const s = this._state();
        const i = this._indexOf(s.profiles, name);
        s.profiles[i].apps = current;
        this._write(s);
        return {name: s.profiles[i].name, apps: [...current]};
    }

    // ----- Dock changes --------------------------------------------------

    _writeFavorites(apps) {
        let ok;
        try {
            ok = this._backend.setFavorites([...apps]);
        } catch (e) {
            throw new DockTurnError('write-failed', `Could not change the pinned apps: ${e.message}`);
        }
        if (ok === false)
            throw new DockTurnError('write-failed', 'Could not change the pinned apps (the setting is not writable).');

        let after;
        try {
            after = this._favorites();
        } catch {
            after = null;
        }
        if (!sameList(after, apps))
            throw new DockTurnError('write-failed', 'The pinned apps did not update as expected.');
    }

    async _applyFavorites(previous, apps) {
        const steps = planFavoriteWrites(previous, apps);
        let wrote = false;
        try {
            for (let i = 0; i < steps.length; i++) {
                if (steps[i].length === 0)
                    throw new DockTurnError('write-failed', 'Refusing to write an empty list of pinned apps.');
                wrote = true;
                this._writeFavorites(steps[i]);
                if (i < steps.length - 1)
                    await this._settle();
            }
        } catch (e) {
            // Never leave the Dock half-switched: put the previous pins back.
            if (wrote) {
                try {
                    this._backend.setFavorites([...previous]);
                } catch {}
            }
            throw e;
        }
    }

    async _exclusive(fn) {
        if (this._busy)
            throw new DockTurnError('busy', 'Dock Turn is still applying the previous change.');
        this._busy = true;
        try {
            return await fn();
        } finally {
            this._busy = false;
        }
    }

    /**
     * Apply a saved profile to the Dock.
     * Resolves to {name, changed}. Rejects with DockTurnError and leaves the Dock
     * untouched when the profile is unknown, unsaved, or references a
     * missing app.
     */
    switchTo(name) {
        return this._exclusive(() => this._switchTo(name));
    }

    async _switchTo(name) {
        const s = this._state();
        const i = this._indexOf(s.profiles, name);
        const profile = s.profiles[i];

        if (profile.apps.length === 0) {
            throw new DockTurnError('unsaved', `“${profile.name}” has no saved apps yet. Use “Save Current Dock” to capture it first.`,
                {name: profile.name});
        }

        const missing = profile.apps.filter(id => !this._backend.appExists(id));
        if (missing.length > 0) {
            const list = missing.map(shortAppName).join(', ');
            throw new DockTurnError('missing-apps',
                `Can’t switch to “${profile.name}”: ${missing.length === 1 ? 'this app is' : 'these apps are'} not installed: ${list}. The Dock was not changed.`,
                {name: profile.name, missing});
        }

        const current = this._favorites();
        if (sameList(current, profile.apps))
            return {name: profile.name, changed: false};

        // First change ever made by Dock Turn: remember the user's original pins.
        if (!s.backupSaved) {
            s.backup = current;
            s.backupSaved = true;
            this._write(s);
        }

        await this._applyFavorites(current, profile.apps);
        return {name: profile.name, changed: true};
    }

    /** Put back the exact pins captured before the first switch. */
    restoreOriginal() {
        return this._exclusive(() => this._restoreOriginal());
    }

    async _restoreOriginal() {
        const s = this._state();
        if (!s.backupSaved)
            throw new DockTurnError('no-backup', 'There is no original Dock to restore yet; Dock Turn has not changed your pins.');
        if (s.backup.length === 0)
            throw new DockTurnError('empty-backup', 'The original Dock had no pinned apps; refusing to clear the Dock.');

        const current = this._favorites();
        if (sameList(current, s.backup))
            return {changed: false};
        await this._applyFavorites(current, s.backup);
        return {changed: true};
    }
}
