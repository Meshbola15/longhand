# Longhand

Longhand puts your plans on one big clock, then turns that clock into a timer when you sit down to work. It's a free app for Mac and Android, and it works offline.

**[See it and download it](https://meshbola15.github.io/longhand/)**

| | Needs | Download |
| --- | --- | --- |
| Mac | An Apple chip and macOS 13 or newer | [Longhand.dmg](https://github.com/Meshbola15/longhand/releases/latest/download/Longhand.dmg) |
| Android | Android 8 or newer | [Longhand.apk](https://github.com/Meshbola15/longhand/releases/latest/download/Longhand.apk) |

**Opening it on a Mac the first time:** the app isn't checked by Apple, so your Mac will stop it once. Go to System Settings, Privacy & Security, and press Open Anyway.

The iPhone app isn't out yet. You can put it on your own iPhone from the source with Xcode.

## Your data

Everything stays on your device. An account is optional, and only keeps your devices in sync.

## Run it from the source

You need Node 24 or newer and [pnpm](https://pnpm.io). Android also needs Java 21 and the Android SDK, and iPhone needs Xcode.

```sh
git clone https://github.com/Meshbola15/longhand.git
cd longhand/server && pnpm install
cd ../client && pnpm install
npm run mac        # or: npm run android, npm run ios, npm run web
```

An app you build yourself has no sync until you connect it to a free Supabase project of your own. [server/README.md](server/README.md) says how.

## Where things are

- [client/](client/README.md): the app for every device, the website, and how to make a release.
- [server/](server/README.md): the small server inside the Mac app, and sync.

## Helping

Bug reports and pull requests are welcome. Please run `npm test` in `client/` and in `server/` before you send a change.

## Licence

Copyright (C) 2026 Meshbola15. Longhand is free software under the [GNU General Public License, version 3](LICENSE): you can use, change and share it, and if you share your version, it has to stay open under the same licence.

Files made by others keep their own licences: the Inter font (`client/src/fonts`, SIL Open Font License), and React and the page runtime in `client/src/_runtime`.
