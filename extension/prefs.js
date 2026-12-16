// SPDX-License-Identifier: GPL-3.0-or-later
//
// Ubuntu Dock Turn — "Manage Profiles" window. Unofficial community extension.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {ProfileManager, DockTurnError, shortAppName} from './lib/profiles.js';
import {createBackend, SHELL_SCHEMA, FAVORITES_KEY} from './lib/settingsBackend.js';

function appLabel(id) {
    try {
        const info = Gio.DesktopAppInfo.new(id);
        if (info)
            return info.get_name();
    } catch {}
    return `${shortAppName(id)} (not installed)`;
}

export default class DockTurnPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const shellSettings = new Gio.Settings({schema_id: SHELL_SCHEMA});
        const manager = new ProfileManager(createBackend(settings, shellSettings));

        window.set_default_size(560, 640);
        window.set_title('Dock Turn');

        const page = new Adw.PreferencesPage({
            title: 'Profiles',
            icon_name: 'view-list-symbolic',
        });
        window.add(page);

        const about = new Adw.PreferencesGroup({
            description: 'Unofficial community extension. Profiles change only which apps are pinned to the Ubuntu Dock and their order — not running apps, windows or workspaces. Switch profiles from the “Dock Turn” menu in the top bar.',
        });
        page.add(about);

        const profilesGroup = new Adw.PreferencesGroup({title: 'Profiles'});
        page.add(profilesGroup);

        const addGroup = new Adw.PreferencesGroup();
        const addRow = new Adw.EntryRow({title: 'New profile name', show_apply_button: true});
        addGroup.add(addRow);
        page.add(addGroup);

        const currentGroup = new Adw.PreferencesGroup({title: 'Current Dock'});
        const currentRow = new Adw.ActionRow({subtitle_lines: 3});
        currentGroup.add(currentRow);
        const backupRow = new Adw.ActionRow({title: 'Original Dock', subtitle_lines: 3});
        currentGroup.add(backupRow);
        page.add(currentGroup);

        const showError = e => {
            const msg = e instanceof DockTurnError ? e.message : `Unexpected error: ${e.message}`;
            if (!(e instanceof DockTurnError))
                logError(e, 'Dock Turn prefs');
            window.add_toast(new Adw.Toast({title: msg, timeout: 5}));
        };
        const toast = title => window.add_toast(new Adw.Toast({title, timeout: 3}));
        const attempt = fn => {
            try {
                fn();
            } catch (e) {
                showError(e);
            }
        };

        const confirm = ({heading, body, action, destructive = true, onConfirm, extraChild = null}) => {
            const dlg = new Adw.MessageDialog({
                transient_for: window,
                modal: true,
                heading,
                body,
            });
            if (extraChild)
                dlg.set_extra_child(extraChild);
            dlg.add_response('cancel', 'Cancel');
            dlg.add_response('ok', action);
            dlg.set_response_appearance('ok', destructive ? Adw.ResponseAppearance.DESTRUCTIVE : Adw.ResponseAppearance.SUGGESTED);
            dlg.set_default_response(destructive ? 'cancel' : 'ok');
            dlg.set_close_response('cancel');
            dlg.connect('response', (_d, response) => {
                if (response === 'ok')
                    onConfirm();
            });
            dlg.present();
            return dlg;
        };

        let rows = [];

        const saveCurrent = name => {
            const doSave = () => attempt(() => {
                const saved = manager.saveCurrentToProfile(name);
                toast(`Saved ${saved.apps.length} pinned app(s) as “${saved.name}”`);
            });
            if (manager.isSaved(name)) {
                confirm({
                    heading: `Overwrite “${name}”?`,
                    body: `“${name}” already has saved apps. Replace them with the current pinned apps?`,
                    action: 'Overwrite',
                    onConfirm: doSave,
                });
            } else {
                doSave();
            }
        };

        const rename = name => {
            const entry = new Gtk.Entry({text: name, activates_default: true});
            const dlg = confirm({
                heading: 'Rename Profile',
                body: `New name for “${name}”:`,
                action: 'Rename',
                destructive: false,
                extraChild: entry,
                onConfirm: () => attempt(() => {
                    const n = manager.renameProfile(name, entry.get_text());
                    toast(`Renamed to “${n}”`);
                }),
            });
            entry.grab_focus();
            return dlg;
        };

        const remove = name => {
            confirm({
                heading: `Delete “${name}”?`,
                body: 'The saved list of apps for this profile will be deleted. Your Dock will not change.',
                action: 'Delete',
                onConfirm: () => attempt(() => {
                    manager.deleteProfile(name);
                    toast(`Deleted “${name}”`);
                }),
            });
        };

        const iconButton = (icon, tooltip, cb) => {
            const b = new Gtk.Button({
                icon_name: icon,
                tooltip_text: tooltip,
                valign: Gtk.Align.CENTER,
                css_classes: ['flat'],
            });
            b.connect('clicked', cb);
            return b;
        };

        const refresh = () => {
            for (const r of rows)
                profilesGroup.remove(r);
            rows = [];

            let profiles = [], active = null, current = [], backup = null;
            try {
                profiles = manager.listProfiles();
                active = manager.activeProfileName();
                current = manager.currentFavorites();
                backup = manager.originalBackup();
            } catch (e) {
                showError(e);
            }

            for (const p of profiles) {
                const saved = p.apps.length > 0;
                const row = new Adw.ActionRow({
                    title: p.name,
                    subtitle: saved ? p.apps.map(appLabel).join(', ') : 'Not saved yet — pin apps in the Dock, then press Save Current Dock',
                    subtitle_lines: 2,
                });
                if (p.name === active)
                    row.add_prefix(new Gtk.Image({icon_name: 'object-select-symbolic', tooltip_text: 'Matches the current Dock'}));
                const save = new Gtk.Button({
                    label: saved ? 'Save Current Dock…' : 'Save Current Dock',
                    valign: Gtk.Align.CENTER,
                });
                save.connect('clicked', () => saveCurrent(p.name));
                row.add_suffix(save);
                row.add_suffix(iconButton('document-edit-symbolic', 'Rename', () => rename(p.name)));
                row.add_suffix(iconButton('user-trash-symbolic', 'Delete', () => remove(p.name)));
                profilesGroup.add(row);
                rows.push(row);
            }
            if (profiles.length === 0) {
                const empty = new Adw.ActionRow({title: 'No profiles', subtitle: 'Add one below.'});
                profilesGroup.add(empty);
                rows.push(empty);
            }

            currentRow.title = `Pinned now: ${active ?? 'Custom'}`;
            currentRow.subtitle = current.length ? current.map(appLabel).join(', ') : 'No pinned apps';
            backupRow.subtitle = backup
                ? `Saved before the first switch: ${backup.map(appLabel).join(', ') || '(empty)'}. Use “Restore Original Dock” in the top-bar menu to put it back.`
                : 'Not captured yet. It is saved automatically right before the first profile switch.';
        };

        addRow.connect('apply', () => attempt(() => {
            const n = manager.addProfile(addRow.get_text());
            addRow.set_text('');
            toast(`Added “${n}”`);
        }));

        const settingsId = settings.connect('changed', refresh);
        const shellId = shellSettings.connect(`changed::${FAVORITES_KEY}`, refresh);
        window.connect('close-request', () => {
            settings.disconnect(settingsId);
            shellSettings.disconnect(shellId);
            return false;
        });

        refresh();
    }
}
