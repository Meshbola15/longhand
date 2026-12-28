# Longhand

One app for iPhone, iPad, Android and Mac. The phones and tablets use Capacitor. Capacitor has no Mac target, so the Mac app is a small Electron window around the same page.

| Command | What it does |
| --- | --- |
| `npm run mac` | Opens the Mac app from source |
| `npm run mac:build` | Makes `dist/mac-arm64/Longhand.app` |
| `npm run release:mac` | Makes `downloads/Longhand.dmg`, the file people download |
| `npm run release:android` | Makes `downloads/Longhand.apk`, the file people download. No emulator needed |
| `npm run ios` | Builds and runs on an iPhone simulator or device |
| `npm run ios:open` | Opens the project in Xcode |
| `npm run android` | Builds and runs on an Android emulator or device |
| `npm run android:open` | Opens the project in Android Studio |
| `npm run release:web` | Puts the website on GitHub Pages |
| `npm run web` | Opens the website on your own computer, at http://localhost:4173 |
| `npm test` | Drives the real page and checks how it behaves |

Android needs Java 21. The npm commands set it for you; Android Studio uses its own.

## Where things are

- `src/index.html`: the whole app (template, styles, logic). Edit this.
- `src/shell.css`: notch, home bar and window controls.
- `src/native.js`: notifications, saved-data backup, back button, status bar, and the page's side of the server.
- `web/index.html`: the landing page. Its buttons download the apps from the newest GitHub release; the addresses are in `GET`. The sample inside it is the real app opened at `app/?demo`, and it never reads or saves anything. Keep its paths relative, because GitHub Pages serves it from `/longhand/`. There is no browser version.
- `web/`: built into `website/`. `publish.mjs` puts that on the `gh-pages` branch, which GitHub Pages serves.
- `electron/`: the Mac window, menu bar timer and notifications. `electron/server.cjs` starts and stops the server.
- `ios/`, `android/`: the native projects.
- `www/`: built output. Don't edit it.

Reminders show a banner in the app, and wait while a session runs. Alarms ring inside the app until you answer them. On phones the system also sounds them when the app is closed; the sample on the website never rings.

The live timer: a Live Activity on iPhone (`SessionActivity` in `ios/App/Shared/Activity.swift`) and an ongoing notification on Android (`Live.java`). Both are drawn from the same snapshot as the widgets. The phone also sets the alerts for the end of a session, round or step from it, so the buttons on the Lock Screen work while the app is closed. A Live Activity can only start while the app is open.

Widgets: `src/widgets.html` and `electron/widgets.cjs` on the Mac, `ios/App/LonghandWidgets` on iPhone, and the `LonghandWidgets` classes in `android/`. The page sends them what to show.

The Mac app has a server inside it (`../server`), which keeps a second copy of the data in a database file and can sync it. Run `pnpm install` in `../server` once before `npm run mac`. Phones can't run a server, so `www/phone.js` (from `../server/src/phone.js`) does the same work inside the page.

An account is optional and only keeps devices in sync. The app offers one the first time it opens, with a Skip button, and later in Settings, Account. People can use Google, where the browser opens and then comes back to the app at `longhand://auth`, or an email and password, where they type in a code from an email. Without signing in, everything stays on the device.

## Releasing

1. Raise `version` in `package.json`, and `versionCode` and `versionName` in `android/app/build.gradle`.
2. Run `npm run release:mac` and `npm run release:android`.
3. Run `gh release create v1.0.1 downloads/Longhand.dmg downloads/Longhand.apk` with the new version. The website always links to the newest release, so keep the two file names as they are.
4. If the website or the app's look changed, run `npm run release:web`.

Good to know:

- Android: the download is signed with the key in `~/.longhand-signing`. Back that folder up. Without it, nobody can update the app they installed.
- Mac: the download is not checked by Apple, which needs a paid developer account, so people have to press Open Anyway once. It also carries the name on your Xcode certificate, which is your Apple ID email.
- iPhone: Apple allows no plain downloads. It needs the App Store or TestFlight, and both need the paid account. On your own iPhone, plug it in and press Run in Xcode; with a free account the app stops after 7 days until you run it again.
