<?php
// Local test doubles only. Never load this file from WordPress or a web server.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
define('ABSPATH', __DIR__ . '/');
define('ARRAY_A', 'ARRAY_A');
define('DB_NAME', 'cc_tools_tests');
define('CC_TOOLS_FILE', dirname(__DIR__) . '/cc-tools.php');
define('CC_TOOLS_VERSION', '0.1.4');
define('CC_TOOLS_SCHEMA_VERSION', '2');
class WP_Error {
    private $code;
    private $message;
    private $data;
    public function __construct($code, $message, $data = null) { $this->code = $code; $this->message = $message; $this->data = $data; }
    public function get_error_code() { return $this->code; }
    public function get_error_message() { return $this->message; }
    public function get_error_data() { return $this->data; }
}
function is_wp_error($v) { return $v instanceof WP_Error; }
function sanitize_text_field($v) { return trim(strip_tags($v)); }
function sanitize_email($value) { return filter_var(trim($value), FILTER_SANITIZE_EMAIL); }
function is_email($value) { return filter_var($value, FILTER_VALIDATE_EMAIL) !== false; }
function wp_parse_url($v) { return parse_url($v); }
function wp_json_encode($v) { return json_encode($v); }
function wp_salt($v) { return 'local-test-salt'; }
function current_user_can($v) { return $GLOBALS['can_manage'] ?? false; }
function wp_unslash($v) { return stripslashes($v); }
function wp_verify_nonce($nonce, $action) { return $nonce === 'test:' . $action; }
function wp_nonce_field($action, $name) { echo '<input type="hidden" name="' . esc_attr($name) . '" value="' . esc_attr('test:' . $action) . '">'; }
function esc_html($v) { return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8'); }
function esc_attr($v) { return esc_html($v); }
function esc_url($v) { return preg_match('~^https?://~', $v) ? esc_attr($v) : ''; }
function plugins_url($v, $file) { return 'https://local.invalid/plugins/cc-tools/' . $v; }
function admin_url($v) { return 'https://local.invalid/wp-admin/' . $v; }
function wp_enqueue_style($handle, ...$args) { $GLOBALS['styles'][] = $handle; }
function wp_enqueue_script($handle, ...$args) { $GLOBALS['scripts'][] = $handle; }
function wp_create_nonce($action) { return 'test:' . $action; }
function remove_accents($value) { return strtr($value, array('á'=>'a','é'=>'e','í'=>'i','ó'=>'o','ú'=>'u','ñ'=>'n','Á'=>'A','É'=>'E','Í'=>'I','Ó'=>'O','Ú'=>'U','Ñ'=>'N')); }
function get_option($key, $default = false) { return $GLOBALS['options'][$key] ?? $default; }
function get_user_by($field, $id) { return $GLOBALS['users'][(int) $id] ?? false; }
function get_user_meta($id, $key, $single = false) { return $GLOBALS['user_meta'][(int) $id][$key] ?? ''; }
function test_user_meta_matches($id, $condition) {
    if (isset($condition['key'])) {
        $exists = isset($GLOBALS['user_meta'][$id][$condition['key']]);
        $value = get_user_meta($id, $condition['key'], true);
        $compare = $condition['compare'] ?? '=';
        if ($compare === 'EXISTS') { return $exists; }
        if ($compare === '!=') { return $exists && $value != $condition['value']; }
        if ($compare === 'LIKE') { return stripos(is_scalar($value) ? (string) $value : serialize($value), $condition['value']) !== false; }
        return $exists && $value == $condition['value'];
    }
    $results = array();
    foreach ($condition as $key => $child) { if ($key !== 'relation') { $results[] = test_user_meta_matches($id, $child); } }
    return ($condition['relation'] ?? 'AND') === 'OR' ? in_array(true, $results, true) : !in_array(false, $results, true);
}
function get_users($args) {
    $GLOBALS['user_queries'][] = $args;
    $users = array_values(array_filter($GLOBALS['users'] ?? array(), function ($user) use ($args) {
        if (isset($args['meta_query']) && !test_user_meta_matches($user->ID, $args['meta_query'])) { return false; }
        if (!empty($args['search'])) {
            $needle = trim($args['search'], '*');
            foreach ($args['search_columns'] ?? array('user_login') as $column) {
                if (stripos((string) ($user->$column ?? ''), $needle) !== false) { return true; }
            }
            return false;
        }
        return true;
    }));
    usort($users, function ($a, $b) { return $a->ID <=> $b->ID; });
    return array_slice($users, $args['offset'] ?? 0, ($args['number'] ?? -1) === -1 ? null : $args['number']);
}
function cache_users($ids) {}
function update_meta_cache($kind, $ids) {}
function wp_date($format, $timestamp) { return gmdate($format, $timestamp); }
function add_action($name, $callable, ...$args) { $GLOBALS['hooks'][$name][] = $callable; }
function add_filter($name, $callable, ...$args) { $GLOBALS['hooks'][$name][] = $callable; }
function register_rest_route($namespace, $route, $args) { $GLOBALS['routes'][$namespace . $route] = $args; }
class WP_HTTP_Response {
    public $headers = array();
    private $status;
    public function __construct($status) { $this->status = $status; }
    public function header($name, $value) { $this->headers[$name] = $value; }
    public function get_status() { return $this->status; }
}
require_once dirname(__DIR__) . '/includes/class-store.php';
require_once dirname(__DIR__) . '/includes/class-community.php';
require_once dirname(__DIR__) . '/includes/class-rest.php';
require_once dirname(__DIR__) . '/includes/class-patreon.php';
require_once dirname(__DIR__) . '/admin/class-admin.php';

class Memory_Store {
    public $profiles = array();
    public $installations = array();
    public $rate_allowed = true;
    public $fail = false;
    public function atomic($fn) {
        $before = array($this->profiles, $this->installations);
        try { $result = $fn(); }
        catch (Throwable $e) { list($this->profiles, $this->installations) = $before; throw $e; }
        if (is_wp_error($result)) { list($this->profiles, $this->installations) = $before; }
        return $result;
    }
    public function installation($id) { if ($this->fail) { throw new RuntimeException('test'); } return $this->installations[$id] ?? null; }
    public function profile($id) { return $this->profiles[$id] ?? null; }
    public function save_profile($p, $now) {
        $old = $this->profiles[$p['userId']] ?? array('enabled' => 1, 'blocked' => 0, 'created' => $now);
        $this->profiles[$p['userId']] = array_merge($old, array('user_id' => $p['userId'], 'name' => $p['name'], 'avatar_url' => $p['avatarUrl'], 'profile_url' => $p['profileUrl'], 'last_seen' => $now));
    }
    public function save_installation($row) { $this->installations[$row['installation_id']] = $row; }
    public function moderate($id, $action, $now) {
        if ($action === 'enable' || $action === 'activate') { $this->profiles[$id]['enabled'] = 1; }
        if ($action === 'deactivate' || $action === 'block') { $this->profiles[$id]['enabled'] = 0; }
        if ($action === 'block') { $this->profiles[$id]['blocked'] = 1; }
        if ($action === 'unblock') { $this->profiles[$id]['blocked'] = 0; }
        foreach ($this->installations as &$i) {
            if ($i['user_id'] !== $id) { continue; }
            if ($action === 'block' || $action === 'deactivate') { $i['state'] = 'inactive'; $i['expires'] = $now; }
            if ($action === 'activate') { $i['state'] = 'active'; $i['last_seen'] = $now; $i['expires'] = $now + CC_Tools_Community::TTL; }
        }
    }
    public function directory($now) {
        $out = array();
        foreach ($this->profiles as $p) {
            if (!$p['enabled'] || $p['blocked']) { continue; }
            foreach ($this->installations as $i) {
                if ($i['user_id'] === $p['user_id'] && $i['state'] === 'active' && $i['expires'] > $now) {
                    $out[] = array('userId' => $p['user_id'], 'name' => $p['name'], 'avatarUrl' => $p['avatar_url'], 'profileUrl' => $p['profile_url']);
                    break;
                }
            }
        }
        return $out;
    }
    public function expire($now) {
        foreach ($this->installations as &$i) { if ($i['state'] === 'active' && $i['expires'] <= $now) { $i['state'] = 'expired'; } }
    }
    public function rate($ip, $route, $now) { return $this->rate_allowed; }
    public function admin_rows($page) {
        return array_map(function ($p) { return array_merge($p, array('active_installations' => 1, 'installations' => 2, 'expires' => 1800000000)); }, array_values($this->profiles));
    }
    public function admin_profile_links() { return array_values($this->profiles); }
    public function special_profile() {
        foreach ($this->profiles as $id => $p) { if (($p['patreon_special'] ?? '') === 'aguacatec') { return (string) $id; } }
        return '';
    }
    public function link_patreon($id, $wp_user_id, $special) {
        $this->profiles[$id]['patreon_wp_user_id'] = $wp_user_id;
        $this->profiles[$id]['patreon_special'] = $special;
    }
}
class Test_Request {
    private $body;
    private $auth;
    public $json = true;
    public $query = array();
    public function __construct($body, $auth) { $this->body = $body; $this->auth = $auth; }
    public function get_body() { return is_string($this->body) ? $this->body : json_encode($this->body); }
    public function get_json_params() { return is_string($this->body) ? json_decode($this->body, true) : $this->body; }
    public function is_json_content_type() { return $this->json; }
    public function get_header($key) { return $this->auth; }
    public function get_query_params() { return $this->query; }
    public function get_route() { return '/cc-tools/v1/sync'; }
}
