# CC Tools for Home Assistant

CC Tools works with the [Creality Cloud integration](https://github.com/TitoTB/Creality-Cloud-HA) to bring Creality Cloud tasks, printing and activity tracking into Home Assistant.

- Run or schedule activities that can earn points: check-ins, design downloads, likes, collections, comments and boosts.
- Schedule prints from your G-code library or compatible printing profiles from your favorite designers.
- Track designs, completed activities, ratings, points and reward orders.
- Schedule point redemptions and receive Telegram notifications.
- Join the optional community directory to discover and support other designers.
- Expose information through the Home Assistant integration for dashboards, notifications and automations.

CC Tools uses the Creality Cloud API first, with browser access for initial sign-in, interactive verification and supported fallback operations. Logs show the execution channel, whether the action ran and whether its points were verified.

## Requirements

- Home Assistant OS or an installation with Supervisor.
- An `amd64` or `aarch64` system.
- A Creality Cloud account.

## Installation

1. In Home Assistant, open **Settings > Apps > App store**.
2. Open the three-dot menu in the upper-right corner and select **Repositories**.
3. Add this repository:

   ```text
   https://github.com/TitoTB/CC-Tools-HA
   ```

4. Close the repository dialog and search for **CC Tools**.
5. Select **Install**. The first build may take several minutes.
6. Review the time zone in the **Configuration** tab.
7. Start the app and select **Open Web UI**.
8. Complete the setup wizard and sign in to Creality Cloud using the remote browser.

**Open Web UI** uses Home Assistant Ingress, including when you access Home Assistant remotely. Enable **Show in sidebar** for convenient access. Direct access through port **8080** remains available, subject to your port mapping. The remote browser works through both access methods.

Update existing installations from the same app page. Configuration, session data and history are retained. For version-specific changes, see the [changelog](cc_tools/CHANGELOG.md) and [release notes](https://github.com/TitoTB/CC-Tools-HA/releases).

## Account and language

Enable **Settings > Session > Creality Cloud > Automatic sign-in** to allow session recovery using your remembered account. Open and close the remote browser once with that account. If the remembered account has expired or requires verification, use the browser to sign in again.

Under **Settings > Session > Language**, choose **Automatic**, **Español** or **English**. Automatic mode uses the browser's first language preference: Spanish for Spanish, Galician, Basque, Catalan and Valencian, including regional variants; English for all other languages. Manual selection overrides detection and persists after restarting.

The interface, dates, numbers and CC Tools messages are localized, including older logs when displayed or downloaded. Design titles, author names, filenames, comments and original technical data remain unchanged. Language selection does not change the time zone. Notifications use the saved preference; automatic mode uses the last language detected by the interface.

## Printing and Make schedules

In **My printers** and **Schedule prints**, select **Library** for your uploaded G-code files or **Favorites** for compatible printing profiles selected through the yellow heart catalog.

Profile printing uses FlowSlicer through the API. It supports **Ender-3 V3 (F001), a 0.4 mm nozzle and PLA**. Other printers retain printing from the G-code library.

The heart button in **Schedule prints** creates a **Make schedule**. It searches favorite designers first, then the public catalog, excluding your own designs and designs you have already rated or reserved. It alternates authors and print durations, checking after slicing that the selected plate takes **more than 15 and less than 90 minutes**.

Configure the time window, minimum interval and daily print limit. New Make schedules default to 10 prints per day. Once successful completion is confirmed, CC Tools publishes a five-star rating for that exact print job. Points are verified separately, and ratings appear in **Designs**.

Unconfirmed print submissions or ratings are not automatically repeated. If a design archive is rejected before submission, Make can try another candidate. Failures affecting shared slicing parameters or an unconfirmed submission stop the execution for diagnosis.

## Favorites, community and priority

Save designers under **Settings > Favorites**. With favorite-first search enabled, downloads, likes, collections and comments consider eligible designs from priority authors first, then other favorites, then the public catalog where the task allows it. Make follows the same group order. Collections and comments still require a previous download. Daily limits and the exclusion of your own designs apply throughout.

Boosts are shared only among favorite authors. The next turn goes to the author with the fewest recorded boosts; priority breaks ties between authors. Within an author's catalog, designs with fewer boosts are selected first. Manual boosts performed through CC Tools count toward this distribution, and counters persist after restarting. Boosts performed outside CC Tools count only if recorded.

### Join the community

The header heart opens **Join the community**. Enabling **Share my profile** registers your connected Creality account in the Aguacatec directory and enables favorite-first preferences in the five tools that use them. It does not enable the tasks themselves. Disabling one of those preferences and accepting the warning immediately leaves the community locally.

The **Community** card groups directory profiles without adding duplicate favorite cards. Its statistics include your own profile; activities exclude it. Directory updates are staggered daily, and new authors enter a background indexing queue. Other members receive membership changes when they synchronize. Membership expires after 30 days without renewal. Creality cookies, passwords and session tokens are never sent to WordPress.

The [CC Tools WordPress plugin](wordpress/cc-tools/README.md), available as a release attachment, provides directory administration, membership controls and blocking without creating WordPress users. Initial registration trusts the identity reported by the client; it does not independently prove profile ownership against modified clients.

### Automatic following

Authorize automatic following under **Settings > Session > Profile following** or through the second community toggle. It is disabled by default and requires confirmation of the connected account.

When enabled, CC Tools follows Aguacatec and, if you share your profile, current and new community members. It checks existing follow relationships first and excludes your own account. Authorization belongs to the connected account; switching accounts requires new authorization. Disabling the option stops future follow actions but does not unfollow anyone.

### Patreon priority

Priority is provided by the WordPress plugin for active **Aguacatec Hero** members or the special Aguacatec association. Only the calculated priority flag is shared with CC Tools; email addresses and membership details are not included. Older directory plugins without that flag remain compatible and do not assign priority.

The connected account's header avatar displays a rainbow border and Patreon badge when it has priority. Favorite profile avatars retain their normal appearance. Learn more about [Aguacatec Hero](https://www.patreon.com/cw/AguacaTEC).

## Made to Shine

The Made to Shine card schedules creator and design votes for the Creality Cloud Awards 2026 event. It selects candidates randomly each round, respects existing votes and automatically enters available draws, up to two per day. The counter shows completed draws out of two.

The task is disabled by default. Enable it and configure the voting groups and time window. The default window is 08:00–22:00 in the configured time zone. Event rounds and ticket expiration follow UTC+8. The card hides on January 8, 2027, in the configured time zone, and actions stop when Creality closes the event.

Execution and error notifications can be configured under **Settings > Notifications**. Prizes are retained in logs. Attempts are saved per account before submission to avoid repeating votes or draws with unconfirmed outcomes. Tickets and storage prizes are not reported as credited points.

## Support

For questions, bug reports and suggestions, visit the [Aguacatec community on Telegram](https://t.me/aguacatec_en/41) or open a [GitHub issue](https://github.com/TitoTB/CC-Tools-HA/issues).

## Disclaimer

**CC Tools is an unofficial application** and is not affiliated with Creality or Creality Cloud. It is a project developed by the [Aguacatec community](https://t.me/aguacatec_en/41) to improve the 3D printing experience and integrate it with home automation.

The project is not intended to violate or bypass Creality Cloud rules. **Use it at your own responsibility** and follow the platform's rules.

## License

This project is distributed under the [MIT license](LICENSE).
