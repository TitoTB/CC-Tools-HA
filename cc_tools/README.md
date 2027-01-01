# CC Tools

Automate Creality Cloud tasks from Home Assistant and manage them through a dedicated web interface.

- Schedule check-ins, downloads, likes, collections, comments and boosts.
- Print from your G-code library or compatible designer profiles through FlowSlicer.
- Create Make schedules that print and rate designs from other authors.
- Join the optional community directory and support your favorite designers.
- Track designs, points and reward orders, with configurable Telegram notifications.

CC Tools uses the API first, with the browser available for sign-in, interactive verification and supported fallback operations. Logs identify the execution channel, whether the action ran and whether its reward was verified.

## Getting started

Review the time zone in the app configuration, start CC Tools and select **Open Web UI**. Complete the setup wizard and sign in to Creality Cloud through the remote browser. See the **Documentation** tab for setup details.

**Open Web UI** uses Home Assistant Ingress, including through your usual remote Home Assistant access. Enable **Show in sidebar** for convenient access. Direct access through port **8080** remains available, including for the Home Assistant integration. The remote browser works through both access methods.

## Printing

**Library** and **Favorites** are available under **My printers** and **Schedule prints**. Select compatible favorite profiles using the yellow heart catalog. FlowSlicer profile printing supports **Ender-3 V3 (F001), a 0.4 mm nozzle and PLA**. Other printers can use their compatible G-code library files.

Make schedules choose other authors' designs that have not already been rated, with sliced durations of **more than 15 and less than 90 minutes**. They publish five-star ratings after successful completion is confirmed. Points are verified separately.

## Community and language

Use the header heart to opt into sharing your profile with the community. Automatic profile following requires separate authorization. Eligible priority authors are considered before other favorites, followed by public catalog candidates where the task allows it. Boosts are distributed only among favorites.

Choose **Automatic**, **Español** or **English** under **Settings > Session > Language**. Automatic mode selects Spanish for Spanish, Galician, Basque, Catalan and Valencian preferences, including regional variants, and English for other preferences.

## Made to Shine

Schedule creator and design votes for the Creality Cloud Awards 2026 event and automatically enter up to two draws per day. The task is disabled by default. Configure its time window and voting groups before enabling it.

Event rounds and ticket expiration follow UTC+8. The card hides on January 8, 2027, in the configured time zone, and actions stop when Creality closes the event. Logs retain results and prizes; tickets and storage prizes are not counted as points.

## Documentation and support

See the [repository README](https://github.com/TitoTB/CC-Tools-HA#readme) for installation, features and account settings. Version-specific changes belong in the [changelog](https://github.com/TitoTB/CC-Tools-HA/blob/main/cc_tools/CHANGELOG.md) and [release notes](https://github.com/TitoTB/CC-Tools-HA/releases).

For help, visit the [Aguacatec community on Telegram](https://t.me/aguacatec_en/41) or open a [GitHub issue](https://github.com/TitoTB/CC-Tools-HA/issues).
