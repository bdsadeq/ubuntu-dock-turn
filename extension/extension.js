// SPDX-License-Identifier: GPL-3.0-or-later
//
// Ubuntu Dock Turn — top-bar menu. Unofficial community extension.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';

import {ProfileManager, DockTurnError, shortAppName} from './lib/profiles.js';
import {createBackend, SHELL_SCHEMA, FAVORITES_KEY} from './lib/settingsBackend.js';

const TITLE = 'Dock Turn';
// Pause between the two favorite-apps writes of a switch so Ubuntu Dock
// redraws the intermediate state (see planFavoriteWrites in lib/profiles.js).
const SETTLE_MS = 120;

function appExistsInShell(id) {
    return Shell.AppSystem.get_default().lookup_app(id) !== null;
}

function appLabel(id) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    return app ? app.get_name() : shortAppName(id);
}

const ConfirmDialog = GObject.registerClass(
class DockTurnConfirmDialog extends ModalDialog.ModalDialog {
    _init({title, body, confirmLabel, destructive = false, onConfirm}) {
        super._init({styleClass: 'dock-turn-dialog'});
        this.contentLayout.add_child(new Dialog.MessageDialogContent({title, description: body}));
        this.addButton({
            label: 'Cancel',
            action: () => this.close(),
            key: Clutter.KEY_Escape,
        });
        this.addButton({
            label: confirmLabel,
            default: !destructive,
            action: () => {
                this.close();
                onConfirm();
            },
        });
    }
});

const DockTurnIndicator = GObject.registerClass(
class DockTurnIndicator extends PanelMenu.Button {
    _init(extension, manager) {
        super._init(0.0, TITLE, false);
        this._extension = extension;
        this._manager = manager;
        this._dialog = null;
        this._rebuildId = 0;

        this.add_child(new St.Label({
            text: TITLE,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'dock-turn-label',
        }));

        this.menu.connectObject('open-state-changed', (_m, open) => {
            if (open)
                this.rebuild();
        }, this);

        this.rebuild();
    }

    _notify(body, isError = false) {
        if (isError)
            Main.notifyError(TITLE, body);
        else
            Main.notify(TITLE, body);
    }

    async _run(fn) {
        try {
            return await fn();
        } catch (e) {
            if (e instanceof DockTurnError) {
                this._notify(e.message, true);
            } else {
                logError(e, 'Dock Turn');
                this._notify(`Unexpected error: ${e.message}`, true);
            }
            return undefined;
        } finally {
            this.queueRebuild();
        }
    }

    queueRebuild() {
        // Deferred so we never destroy a menu item while it is emitting
        // 'activate', and so bursts of settings changes rebuild only once.
        if (this._rebuildId || !this._manager)
            return;
        this._rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildId = 0;
            this.rebuild();
            return GLib.SOURCE_REMOVE;
        });
    }

    _confirm(opts) {
        this._closeDialog();
        this._dialog = new ConfirmDialog({
            ...opts,
            onConfirm: () => {
                this._dialog = null;
                opts.onConfirm();
            },
        });
        this._dialog.connectObject('closed', () => {
            this._dialog = null;
        }, this);
        this._dialog.open();
    }

    _closeDialog() {
        if (this._dialog) {
            const d = this._dialog;
            this._dialog = null;
            d.disconnectObject(this);
            d.close();
        }
    }

    // ----- actions -------------------------------------------------------

    _activateProfile(profile) {
        if (profile.apps.length === 0) {
            // Unsaved profile: never clear the Dock, offer to capture instead.
            this._offerCapture(profile.name);
            return;
        }
        this._run(() => this._manager.switchTo(profile.name));
    }

    _offerCapture(name) {
        let current;
        try {
            current = this._manager.currentFavorites();
        } catch (e) {
            this._notify(e.message, true);
            return;
        }
        if (current.length === 0) {
            this._notify(`“${name}” has no saved apps yet, and the Dock is empty. Pin some apps first.`, true);
            return;
        }
        this._confirm({
            title: `Save “${name}”?`,
            body: `“${name}” has no saved apps yet. Save the current ${current.length} pinned app(s) as “${name}”?\n\n${current.map(appLabel).join(', ')}`,
            confirmLabel: 'Save',
            onConfirm: () => this._save(name),
        });
    }

    _requestSave(name) {
        if (!this._manager.isSaved(name)) {
            this._save(name);
            return;
        }
        this._confirm({
            title: `Overwrite “${name}”?`,
            body: `“${name}” already has saved apps. Replace them with the current pinned apps?`,
            confirmLabel: 'Overwrite',
            destructive: true,
            onConfirm: () => this._save(name),
        });
    }

    _save(name) {
        this._run(() => {
            const saved = this._manager.saveCurrentToProfile(name);
            this._notify(`Saved ${saved.apps.length} pinned app(s) as “${saved.name}”.`);
        });
    }

    _restore() {
        this._run(async () => {
            const r = await this._manager.restoreOriginal();
            this._notify(r.changed ? 'Restored your original pinned apps.' : 'Your original pinned apps are already in the Dock.');
        });
    }

    // ----- menu ----------------------------------------------------------

    rebuild() {
        if (!this._manager)
            return;
        this.menu.removeAll();

        let profiles = [], active = null, hasBackup = false;
        try {
            profiles = this._manager.listProfiles();
            active = this._manager.activeProfileName();
            hasBackup = this._manager.hasOriginalBackup();
        } catch (e) {
            logError(e, 'Dock Turn');
        }

        const status = new PopupMenu.PopupMenuItem(`Current: ${active ?? 'Custom'}`, {reactive: false});
        status.label.add_style_class_name('dock-turn-status');
        this.menu.addMenuItem(status);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        if (profiles.length === 0) {
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem('No profiles — add one in Manage Profiles…', {reactive: false}));
        }

        for (const p of profiles) {
            const saved = p.apps.length > 0;
            const item = new PopupMenu.PopupMenuItem(saved ? p.name : `${p.name} (not saved)`);
            if (active !== null && p.name === active)
                item.setOrnament(PopupMenu.Ornament.CHECK);
            else
                item.setOrnament(PopupMenu.Ornament.NONE);
            item.connect('activate', () => this._activateProfile(p));
            this.menu.addMenuItem(item);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const saveMenu = new PopupMenu.PopupSubMenuMenuItem('Save Current Dock To');
        for (const p of profiles) {
            const it = new PopupMenu.PopupMenuItem(p.apps.length > 0 ? p.name : `${p.name} (not saved)`);
            it.connect('activate', () => this._requestSave(p.name));
            saveMenu.menu.addMenuItem(it);
        }
        saveMenu.setSensitive(profiles.length > 0);
        this.menu.addMenuItem(saveMenu);

        const restore = new PopupMenu.PopupMenuItem('Restore Original Dock');
        restore.setSensitive(hasBackup);
        restore.connect('activate', () => this._restore());
        this.menu.addMenuItem(restore);

        const manage = new PopupMenu.PopupMenuItem('Manage Profiles…');
        manage.connect('activate', () => this._extension.openPreferences());
        this.menu.addMenuItem(manage);
    }

    destroy() {
        if (this._rebuildId) {
            GLib.source_remove(this._rebuildId);
            this._rebuildId = 0;
        }
        this._closeDialog();
        this._manager = null;
        this._extension = null;
        super.destroy();
    }
});

export default class DockTurnExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._shellSettings = new Gio.Settings({schema_id: SHELL_SCHEMA});
        this._settleWaiters = new Map();
        const settle = () => new Promise(resolve => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
                this._settleWaiters?.delete(id);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            this._settleWaiters.set(id, resolve);
        });
        const manager = new ProfileManager(
            createBackend(this._settings, this._shellSettings, appExistsInShell, settle));

        this._indicator = new DockTurnIndicator(this, manager);
        Main.panel.addToStatusArea(this.uuid, this._indicator);

        // Keep the menu in sync with pins changed outside the extension
        // (e.g. right-click → Pin to Dock) and with edits made in prefs.
        const refresh = () => this._indicator?.queueRebuild();
        this._shellSettings.connectObject(`changed::${FAVORITES_KEY}`, refresh, this);
        this._settings.connectObject('changed', refresh, this);
        Shell.AppSystem.get_default().connectObject('installed-changed', refresh, this);
    }

    disable() {
        // Finish any in-flight switch right away rather than leaving the Dock
        // on the intermediate step.
        for (const [id, resolve] of this._settleWaiters ?? []) {
            GLib.source_remove(id);
            resolve();
        }
        this._settleWaiters = null;
        Shell.AppSystem.get_default().disconnectObject(this);
        this._shellSettings?.disconnectObject(this);
        this._settings?.disconnectObject(this);
        this._indicator?.destroy();
        this._indicator = null;
        this._shellSettings = null;
        this._settings = null;
    }
}
