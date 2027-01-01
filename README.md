# CC Tools for Home Assistant

Connect Creality Cloud to Home Assistant to manage your printing activities and keep track of your account. This walkthrough follows the [Aguacatec setup guide](https://aguacatec.es/integrar-creality-cloud-en-home-assistant-2/).

## Creality Cloud

[Creality Cloud](https://www.crealitycloud.com/) is Creality's design repository and part of its 3D printing ecosystem. It lets you print your own models or those shared by other designers, and earn points through uploads and other activities that can be redeemed for 3D printing products.

Related video: **Get a 3D printer for free** (in Spanish).

[![Companion video about Creality Cloud rewards and community participation](https://aguacatec.es/wp-content/uploads/2026/09/2x02-Consigue-una-impresora-3D-Gratis.jpg)](https://aguacatec.es/academia/2x02-consigue-una-impresora-3d-gratis/)

CC Tools and the [Creality Cloud integration](https://github.com/TitoTB/Creality-Cloud-HA) let you:

- Run or schedule activities that can earn points.
- Create printing schedules for your 3D printer farm.
- Support your favorite designers with comments, likes and boosts.
- Save downloaded designs to your Creality Cloud collection.
- Access the main Creality Cloud sections easily.
- Track the designs you interact with and the points you earn.
- Schedule point redemptions and track reward orders.
- Receive Telegram notifications about important events.
- Expose account and printer entities in Home Assistant for dashboards, notifications and automations.

## Install CC Tools

First, install **CC Tools**, the app that manages your Creality Cloud account and activities.

1. In Home Assistant, open **Settings > Apps > App store**. Open the three-dot menu, select **Repositories**, and add this URL:

   ```text
   https://github.com/TitoTB/CC-Tools-HA
   ```

2. Close the repository dialog, search for **CC Tools**, and select **Install**. The first installation may take several minutes.
3. When installation finishes, enable **Watchdog** and **Automatic updates**, then select **Start**.
4. Select **Open Web UI**. On your first visit, complete the setup wizard to connect your Creality Cloud account.
5. Explore the interface. Each tool has its own card; use the gear icon in the lower-right corner to configure or schedule it.

![CC Tools dashboard with task cards and their configuration buttons](https://aguacatec.es/wp-content/uploads/2026/10/image-1024x552.png)

> **CC Tools is an unofficial application** and is not affiliated with Creality or Creality Cloud. It is developed by the [Aguacatec community](https://t.me/aguacatec_en/41) to improve the 3D printing experience and integrate it with home automation.
>
> The project is not intended to violate or bypass Creality Cloud rules. **Use it at your own responsibility** and follow the platform's rules.

## Integration with Home Assistant

Once CC Tools is running and signed in, install the separate **Creality Cloud** integration to expose its data in Home Assistant.

1. Open **Settings > Marketplace** and search for **Creality Cloud**.
2. Open the result, select **Install**, and confirm the installation. Restart Home Assistant if prompted.
3. Continue with the integration setup when it opens. If it does not open automatically, go to **Settings > Devices & services > Add integration**, then search for **Creality Cloud**.
4. Confirm the CC Tools installation detected by the setup wizard. If automatic detection fails, enter the full CC Tools URL, including its IP address and port, for example `http://192.168.1.100:8080`. Use your configured port if it differs.
5. Open the new integration entry. You will find an account device with your points and other account information, plus separate devices for the printers exposed by CC Tools.

If the integration does not appear in the Marketplace, select **Add from link** in the upper-right corner and enter the following GitHub URL. Connect GitHub if prompted. Select **Add**, choosing **Integration** as the type if requested, then open the repository and install it:

```text
https://github.com/TitoTB/Creality-Cloud-HA
```

![Creality Cloud account sensors and printer controls in Home Assistant](https://aguacatec.es/wp-content/uploads/2026/10/ccinte.jpg)

The screenshots above are from the Spanish-language guide; interface labels follow your selected language.

## Support

For questions, bug reports and suggestions, visit the [Aguacatec community on Telegram](https://t.me/aguacatec_en/41) or open a [GitHub issue](https://github.com/TitoTB/CC-Tools-HA/issues).

## License

This project is distributed under the [MIT license](LICENSE).
