<?php
/**
 * Plugin Name: CC Tools
 * Plugin URI: https://aguacatec.es/
 * Description: Directorio de la comunidad CC Tools, independiente de las cuentas WordPress.
 * Version: 0.1.4
 * Author: Aguacatec
 * Author URI: https://aguacatec.es/
 * Update URI: https://aguacatec.es/plugins/cc-tools/
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Text Domain: cc-tools
 * License: MIT
 */
defined('ABSPATH') || exit;
define('CC_TOOLS_VERSION', '0.1.4');
define('CC_TOOLS_SCHEMA_VERSION', '2');
define('CC_TOOLS_FILE', __FILE__);
require_once __DIR__ . '/includes/class-store.php';
require_once __DIR__ . '/includes/class-community.php';
require_once __DIR__ . '/includes/class-rest.php';
require_once __DIR__ . '/includes/class-patreon.php';
require_once __DIR__ . '/admin/class-admin.php';

function cc_tools_activate() {
    CC_Tools_Store::install();
    if (!wp_next_scheduled('cc_tools_expire')) {
        wp_schedule_event(time() + HOUR_IN_SECONDS, 'daily', 'cc_tools_expire');
    }
}
register_activation_hook(__FILE__, 'cc_tools_activate');
register_deactivation_hook(__FILE__, function () { wp_clear_scheduled_hook('cc_tools_expire'); });
add_action('plugins_loaded', function () {
    if (get_option('cc_tools_schema_version') !== CC_TOOLS_SCHEMA_VERSION) {
        cc_tools_activate();
    }
    $store = new CC_Tools_Store();
    $community = new CC_Tools_Community($store);
    (new CC_Tools_REST($community, $store))->hooks();
    (new CC_Tools_Admin($community, $store))->hooks();
    add_action('cc_tools_expire', function () use ($store) {
        try { $store->atomic(function () use ($store) { $store->expire(time()); }); }
        catch (RuntimeException $e) { /* Retry at the next daily run; queries always check expiry. */ }
    });
});
