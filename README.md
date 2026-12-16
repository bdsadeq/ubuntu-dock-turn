# Ubuntu Dock Turn

> **Unofficial community extension.** Not made, endorsed or supported by Canonical, Ubuntu or the GNOME Project.

Ubuntu Dock Turn is a small GNOME Shell extension for **Ubuntu 24.04 LTS (GNOME Shell 46)**. It lets you save named sets of pinned apps, such as *Work* and *Personal*, and swap the existing Ubuntu Dock between them from a **Dock Turn** menu in the top bar.

- It keeps the Ubuntu Dock you already have and doesn't replace it.
- Switching changes **only which apps are pinned and their order**. Running apps, open windows and workspaces are left alone.
- It has no account, backend, telemetry, automatic workspace switching or extra animations.

## Preview

![Illustrative mockup of the Dock Turn menu on Ubuntu 24.04](docs/images/ubuntu-dock-turn-release-mockup.png)

*Illustrative mockup, not a live screenshot.*

## How it works

| In the top-bar **Dock Turn** menu | What happens |
| --- | --- |
| `Current: Work` / `Current: Custom` | Shows which saved profile exactly matches your pins (same apps, same order). If none matches, it shows **Custom**. |
| **Work ✓**, **Personal** | One click switches to that profile. There's no confirmation dialog. The matching profile has a check mark. |
| **Work (not saved)** | A profile with no saved apps. Clicking it asks whether to save your *current* pins into it. It never clears the Dock. |
| **Save Current Dock To ▸** | Saves the current pins into a profile. If the profile already has apps, you're asked before they're overwritten. |
| **Restore Original Dock** | Puts back the exact pins (values and order) you had right before Dock Turn first changed the Dock. |
| **Manage Profiles…** | Opens a preferences window to add, rename and delete profiles, and to save the current Dock into one. Deleting asks first. |

Safety rules:

- **Original backup.** Right before the *first* switch that changes your Dock, your exact current pins are saved as the original. Later switches, restarts and log-ins never overwrite that backup. After that, **Restore Original Dock** is always available.
- **Missing apps.** If a profile contains an app that isn't installed, nothing changes. A notification names the missing app(s).
- **No empty Docks.** Unsaved or empty profiles are never applied, and saving an empty Dock is refused.
- **Failed writes.** If the pins can't be written, you get an error and the check mark doesn't move. If a write fails halfway, the previous pins are put back.
- Opening the menu, enabling or disabling the extension, and adding, renaming or deleting profiles **never** change the Dock.
- If you pin or unpin apps the usual way (right-click → *Pin to Dock*), the menu updates on its own and shows **Custom** when nothing matches.

Data is stored with GSettings in the extension's own schema, `org.gnome.shell.extensions.dock-turn`. The pins themselves are GNOME's standard `org.gnome.shell favorite-apps` list of desktop-entry IDs.

## Example

These apps are only examples. Dock Turn works with any apps.

1. Pin **VS Code**, **Terminal** and **Slack** to the Dock (right-click each → *Pin to Dock*), unpinning anything else you don't want in this set.
2. Open **Dock Turn → Save Current Dock To → Work**. Or click **Work (not saved)** and confirm.
3. Pin **Godot**, **Files** and **Firefox** instead, then **Dock Turn → Save Current Dock To → Personal**.
4. From now on, pick **Work** or **Personal** in the Dock Turn menu to swap the Dock.
5. **Dock Turn → Restore Original Dock** brings back the pins you had before your first switch.

## Install (local, Ubuntu 24.04)

Requirements: Ubuntu 24.04 with GNOME Shell 46, plus `zip` and `glib-compile-schemas`. Both are present on a default Ubuntu desktop; if not, run `sudo apt install zip libglib2.0-bin`. No `sudo` is needed to install the extension itself.

```bash
git clone https://github.com/bdsadeq/ubuntu-dock-turn.git
cd ubuntu-dock-turn
./scripts/test.sh                  # optional: run the automated tests
./scripts/build.sh                 # -> dist/dock-turn@ubuntu-dock-turn.shell-extension.zip
./scripts/verify-package.sh        # optional: check the ZIP layout and schema

gnome-extensions install --force dist/dock-turn@ubuntu-dock-turn.shell-extension.zip
```

GNOME Shell on Wayland (the Ubuntu default) only discovers new extensions at log-in, so **log out and log back in** next. Then:

```bash
gnome-extensions enable dock-turn@ubuntu-dock-turn
```

The **Dock Turn** label appears in the top bar. You can also enable it with the *Extensions* app.

## Disable

```bash
gnome-extensions disable dock-turn@ubuntu-dock-turn
```

Disabling removes the menu and leaves your current pins exactly as they are.

## Restore your original Dock

Use **Dock Turn → Restore Original Dock** while the extension is enabled.

If you have already uninstalled it, the backup is still stored in GSettings. You can print it:

```bash
gsettings --schemadir ~/.local/share/gnome-shell/extensions/dock-turn@ubuntu-dock-turn/schemas \
  get org.gnome.shell.extensions.dock-turn original-favorites
```

The schema is only available while the extension's files are installed, so run this before uninstalling. Alternatively, use `dconf read /org/gnome/shell/extensions/dock-turn/original-favorites` at any time. Set that value back with `gsettings set org.gnome.shell favorite-apps "<printed list>"`.

## Uninstall

```bash
# 1. (Optional) Restore Original Dock from the menu first.
gnome-extensions disable dock-turn@ubuntu-dock-turn
gnome-extensions uninstall dock-turn@ubuntu-dock-turn
# 2. (Optional) Delete saved profiles and the backup:
dconf reset -f /org/gnome/shell/extensions/dock-turn/
```

Uninstalling doesn't change your pinned apps.

## Manual smoke test (Ubuntu 24.04 desktop)

1. Start with your normal pins and write them down (`gsettings get org.gnome.shell favorite-apps`).
2. Install, log out and in, then enable. Confirm the menu shows `Current: Custom`, **Work (not saved)** and **Personal (not saved)**, and that **Restore Original Dock** is greyed out. Your Dock should be unchanged.
3. Click **Work (not saved)**. A *Save “Work”?* dialog should appear. Press **Cancel** and check that the Dock is unchanged.
4. Pin VS Code, Terminal and Slack (or any three apps). Click **Work (not saved)**, then **Save**.
5. Pin Godot, Files and Firefox (or any others). Use **Save Current Dock To → Personal**.
6. Open some app, for example a terminal window, and leave it open.
7. Pick **Work**. The Dock should show exactly the Work apps in order, the menu should show `Current: Work` with a check mark, and the open app should still be running.
8. Pick **Personal**, then **Work** again. Each switch takes one click, with no dialog.
9. Pin or unpin an app by hand. The menu should switch to `Current: Custom` with no check mark.
10. **Save Current Dock To → Work** should ask before overwriting. Press **Cancel**.
11. Log out and log back in. The profiles should still be there, and the check mark should match your pins.
12. **Restore Original Dock** should bring back exactly the pins from step 1, in the same order.
13. Optionally, uninstall an app used in a profile, or edit a profile to include a fake ID. Switching should then show an error naming the app and leave the Dock unchanged.

## Development

```
extension/
  metadata.json
  extension.js            # top-bar menu (GNOME Shell 46, ES modules)
  prefs.js                # Manage Profiles window (libadwaita)
  lib/profiles.js         # all profile logic, with no GNOME imports, so it is unit-testable
  lib/settingsBackend.js  # GSettings adapter (Gio.Settings, never the gsettings CLI)
  schemas/org.gnome.shell.extensions.dock-turn.gschema.xml
tests/                    # run with ./scripts/test.sh (needs only gjs, no desktop)
scripts/build.sh          # reproducible ZIP in dist/
scripts/verify-package.sh # layout + schema + `gnome-extensions install` into a temp HOME
```

`scripts/test.sh` runs:

- unit tests for `lib/profiles.js` against a fake backend; and
- an integration test of the real `Gio.Settings` adapter against GSettings' in-memory backend, which never touches your settings.

A note on Ubuntu Dock ordering: Ubuntu Dock redraws incrementally and assumes only one launcher moves at a time. If a single write both removes launchers and adds others after them, the Dock can show the wrong order until its next full redraw. To avoid this, Dock Turn makes such switches in two writes. First it removes the apps that aren't in the target, then, after a short pause, it writes the exact target list. `planFavoriteWrites()` handles this, and the tests check it against a port of Ubuntu Dock's redraw algorithm.

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
