<?php
require __DIR__ . '/bootstrap.php';
$checks = 0;
function check($condition, $message) {
    global $checks;
    ++$checks;
    if (!$condition) { throw new RuntimeException('FAIL: ' . $message); }
}
function error_is($result, $code, $status) {
    check(is_wp_error($result) && $result->get_error_code() === $code && $result->get_error_data()['status'] === $status, $code . ' HTTP ' . $status);
}
function p($id = '123') { return array('userId' => $id, 'name' => 'Prueba', 'avatarUrl' => 'https://pic2-cdn.creality.com/avatar/example', 'profileUrl' => 'https://www.crealitycloud.com/es/user/' . $id); }
$now = 1700000000;
$store = new Memory_Store();
$service = new CC_Tools_Community($store, function () use (&$now) { return $now; });
$id = '12345678-1234-4234-8234-123456789abc';
$id2 = '12345678-1234-4234-8234-123456789abd';
$id3 = '12345678-1234-4234-8234-123456789abe';
$token = str_repeat('a1', 32);
$other = str_repeat('b2', 32);
$body = array('installationId' => $id, 'profile' => p());
$leave = array('installationId' => $id);
error_is($service->execute('join', $body, ''), 'community_unauthorized', 401);
check(!$store->installations, 'missing bearer cannot register');
$result = $service->execute('leave', $leave, $token);
check($result === array('ok' => true) && !$store->installations, 'leave unknown is successful without creating a row');
$result = $service->execute('join', $body, $token);
check($result['ok'] && count($result['profiles']) === 1 && !isset($result['credential']), 'join response contract');
check($store->installations[$id]['credential_hash'] === hash('sha256', $token), 'only credential hash stored');
check(strpos(json_encode($store->installations), $token) === false, 'no raw credential at rest');
$created = $store->installations[$id]['created'];
$result = $service->execute('join', $body, strtoupper($token));
check($result['ok'] && count($store->installations) === 1 && $store->installations[$id]['created'] === $created, 'lost join response safely retried');
foreach (array('join', 'sync', 'leave') as $action) { error_is($service->execute($action, $action === 'leave' ? $leave : $body, $other), 'community_unauthorized', 401); }
check($store->installations[$id]['credential_hash'] === hash('sha256', $token), 'mismatch never rotates hash');
$body2 = array('installationId' => $id2, 'profile' => p());
check(count($service->execute('join', $body2, $other)['profiles']) === 1, 'same user on two installations deduplicated');
check($service->execute('leave', $leave, $token)['ok'] && count($store->directory($now)) === 1, 'first leave keeps shared profile');
error_is($service->execute('sync', $body, $token), 'community_inactive', 403);
check($service->execute('leave', array('installationId' => $id2), $other)['ok'] && !$store->directory($now), 'last leave removes directory profile');
check($service->execute('leave', $leave, $token)['ok'], 'known leave idempotent');
check($service->execute('join', $body, $token)['ok'], 'explicit rejoin with same credential');
$renamed = $body;
$renamed['profile']['name'] = 'Actualizado';
$now += 50;
check($service->execute('sync', $renamed, $token)['profiles'][0]['name'] === 'Actualizado', 'sync updates same profile');
check($store->installations[$id]['expires'] === $now + CC_Tools_Community::TTL, 'sync renews TTL');
$switch = array('installationId' => $id, 'profile' => p('456'));
error_is($service->execute('sync', $switch, $token), 'community_profile_conflict', 409);
error_is($service->execute('join', $switch, $token), 'community_profile_conflict', 409);
$now += CC_Tools_Community::TTL;
check(!$store->directory($now), 'query expiry works before cron at exact TTL');
error_is($service->execute('join', $switch, $token), 'community_profile_conflict', 409);
$store->expire($now);
check($store->installations[$id]['state'] === 'expired', 'cron marks expired');
check($service->execute('sync', $body, $token)['ok'], 'expired sync reactivates');
check($service->moderate('123', 'deactivate')['ok'], 'admin manual deactivate');
error_is($service->execute('sync', $body, $token), 'community_inactive', 403);
check(!$store->directory($now), 'manual deactivate removes all installations');
check($service->execute('join', $body, $token)['ok'], 'explicit join can undo manual deactivate');
check($store->installations[$id2]['state'] === 'inactive', 'join does not silently reactivate other installation');
check($service->moderate('123', 'block')['ok'], 'admin blocks profile');
error_is($service->execute('sync', $body, $token), 'community_blocked', 403);
error_is($service->execute('join', array('installationId' => $id3, 'profile' => p()), $token), 'community_blocked', 403);
check(!isset($store->installations[$id3]), 'new installation cannot evade profile block');
error_is($service->moderate('123', 'activate'), 'community_blocked', 403);
check($service->execute('leave', $leave, $token)['ok'], 'leave permitted while blocked');
check($service->moderate('123', 'unblock')['ok'] && !$store->directory($now), 'unblock does not activate');
error_is($service->execute('sync', $body, $token), 'community_inactive', 403);
check($service->moderate('123', 'activate')['ok'] && count($store->directory($now)) === 1, 'admin activate restores memberships');
check($store->installations[$id2]['expires'] === $now + CC_Tools_Community::TTL, 'admin activate renews all linked installations');
check($service->execute('leave', $leave, $token)['ok'], 'leave before account switch');
check($service->execute('join', $switch, $token)['ok'] && $store->installations[$id]['user_id'] === '456', 'same UUID and credential switch after leave');
check($store->installations[$id]['credential_hash'] === hash('sha256', $token), 'switch preserves credential');
error_is($service->execute('sync', $body, $token), 'community_profile_conflict', 409);

foreach (array('https://creality.com.evil.invalid/a', 'https://evilcreality.com/a', 'http://creality.com/a', 'https://creality.com:443/a', 'https://user@creality.com/a', 'https://creality.com\\@evil.invalid/a', "https://creality.com/a\n") as $bad) {
    $profile = p(); $profile['avatarUrl'] = $bad;
    error_is(CC_Tools_Community::validate_profile($profile), 'community_invalid_profile', 400);
}
foreach (array('https://creality.com/a', 'https://sub.crealitycloud.com/a', '') as $good) { $profile = p(); $profile['avatarUrl'] = $good; check(!is_wp_error(CC_Tools_Community::validate_profile($profile)), 'allowed avatar host'); }
foreach (array('https://www.crealitycloud.com/es/user/999', 'https://evil.invalid/user/123', 'https://www.crealitycloud.com/es/user/123?x=1', 'https://www.crealitycloud.com/es/user/123#x') as $bad) {
    $profile = p(); $profile['profileUrl'] = $bad;
    error_is(CC_Tools_Community::validate_profile($profile), 'community_invalid_profile', 400);
}
foreach (array('0', '01', '-1', '1e10', '1.2', str_repeat('1', 21), array()) as $bad) { $profile = p(); $profile['userId'] = $bad; error_is(CC_Tools_Community::validate_profile($profile), 'community_invalid_profile', 400); }
foreach (array('', str_repeat('x', 121), "hi\x00", array()) as $bad) { $profile = p(); $profile['name'] = $bad; error_is(CC_Tools_Community::validate_profile($profile), 'community_invalid_profile', 400); }
$profile = p(); $profile['name'] = '<b>Nombre</b>'; check(CC_Tools_Community::validate_profile($profile)['name'] === 'Nombre', 'HTML sanitized');
$profile = p('99999999999999999999'); check(CC_Tools_Community::validate_profile($profile)['userId'] === '99999999999999999999', 'large ID remains string');
error_is($service->execute('join', array_merge($body, array('credential' => $token)), $token), 'community_invalid_request', 400);
error_is($service->execute('join', array('installationId' => 'invalid', 'profile' => p()), $token), 'community_invalid_request', 400);
error_is($service->execute('sync', array('installationId' => $id3, 'profile' => p()), $token), 'community_unauthorized', 401);
$store->fail = true;
error_is($service->execute('sync', $switch, $token), 'community_unavailable', 503);
$store->fail = false;

// Invoke the actual registered REST callbacks, not a duplicate protocol implementation.
$rest = new CC_Tools_REST($service, $store);
$rest->hooks(); $rest->register();
check(count($GLOBALS['routes']) === 3 && $GLOBALS['routes']['cc-tools/v1/sync']['methods'] === 'POST', 'three POST routes registered');
$callback = $GLOBALS['routes']['cc-tools/v1/sync']['callback'];
check($callback(new Test_Request($switch, 'Bearer ' . $token))['ok'], 'registered sync callback accepts bearer');
$bad = new Test_Request($switch, 'Bearer ' . $token); $bad->query = array('credential' => $token);
error_is($callback($bad), 'community_invalid_request', 400);
$rest_join = $GLOBALS['routes']['cc-tools/v1/join']['callback'];
$rest_leave = $GLOBALS['routes']['cc-tools/v1/leave']['callback'];
check($rest_leave(new Test_Request(array('installationId' => $id3), 'Bearer ' . $token))['ok'] && !isset($store->installations[$id3]), 'REST unknown leave is idempotent');
check($rest_join(new Test_Request(array('installationId' => $id3, 'profile' => p('789')), 'Bearer ' . $token))['ok'], 'REST join callback registers installation');
check($rest_leave(new Test_Request(array('installationId' => $id3), 'Bearer ' . $token))['ok'] && $store->installations[$id3]['state'] === 'inactive', 'REST leave callback deactivates installation');
foreach (array('', 'Bearer wrong', 'Basic ' . $token, 'Bearer ' . $token . ',extra') as $bad) { error_is($callback(new Test_Request($switch, $bad)), 'community_unauthorized', 401); }
$bad = new Test_Request($switch, 'Bearer ' . $token); $bad->json = false;
error_is($callback($bad), 'community_content_type', 415);
error_is($callback(new Test_Request(str_repeat('x', 8193), 'Bearer ' . $token)), 'community_too_large', 413);
error_is($callback(new Test_Request('{bad json', 'Bearer ' . $token)), 'community_invalid_request', 400);
$store->rate_allowed = false;
error_is($callback(new Test_Request($switch, 'Bearer ' . $token)), 'community_rate_limit', 429);
$store->rate_allowed = true;
$response = $rest->no_cache(new WP_HTTP_Response(429), null, new Test_Request($switch, 'Bearer ' . $token));
check($response->headers['Cache-Control'] === 'no-store, private' && $response->headers['Retry-After'] === '60', 'REST errors are private and rate limited');

// Admin capability and nonce checks execute before touching community state.
$admin = new CC_Tools_Admin($service, $store);
$admin->assets('dashboard');
check(in_array('cc-tools-menu', $GLOBALS['styles'], true) && !in_array('cc-tools-admin', $GLOBALS['styles'], true), 'menu icon dimensions loaded throughout admin');
$admin->assets('toplevel_page_cc-tools');
check(in_array('cc-tools-admin', $GLOBALS['styles'], true), 'table stylesheet loaded on plugin page');
$post = array('operation' => 'deactivate', 'user_id' => '456', 'cc_tools_nonce' => 'test:cc_tools_deactivate_456');
$GLOBALS['can_manage'] = false;
error_is($admin->process($post), 'forbidden', 403);
$GLOBALS['can_manage'] = true;
error_is($admin->process(array_merge($post, array('cc_tools_nonce' => 'invalid'))), 'invalid_nonce', 403);
check($admin->process($post)['ok'], 'valid administrator action applied');
error_is($service->execute('sync', $switch, $token), 'community_inactive', 403);
$store->profiles['456']['name'] = '<script>alert(1)</script>';
$_GET = array(); ob_start(); $admin->render(); $html = ob_get_clean();
check(strpos($html, '<script>') === false && strpos($html, '&lt;script&gt;') !== false, 'admin escapes stored names');
check(strpos($html, 'cc_tools_nonce') !== false && strpos($html, 'assets/icon.png') !== false && strpos($html, 'Instalaciones') !== false, 'admin renders actions, logo and membership counts');

// Force capacity results without allocating thousands of nested test rows.
class Capacity_Store extends Memory_Store {
    public $mode = 'count';
    public function directory($now) {
        if ($this->mode === 'count') { return array_fill(0, 5001, p()); }
        return array_fill(0, 1000, array_merge(p(), array('avatarUrl' => 'https://creality.com/' . str_repeat('a', 2000))));
    }
}
$capacity = new Capacity_Store();
$limited = new CC_Tools_Community($capacity);
error_is($limited->execute('join', $body, $token), 'community_capacity', 409);
check(!$capacity->installations && !$capacity->profiles, 'count overflow rolls back first join');
$capacity->mode = 'bytes';
error_is($limited->execute('join', $body, $token), 'community_capacity', 409);
check(!$capacity->installations && !$capacity->profiles, 'byte overflow rolls back first join');
$capacity->save_profile(p(), $now);
$capacity->profiles['123']['enabled'] = 0;
error_is($limited->moderate('123', 'activate'), 'community_capacity', 409);
check(!$capacity->profiles['123']['enabled'], 'admin capacity error rolls back');

// Exercise the real SQL store's transaction and maintenance paths with a recording wpdb.
class Recording_DB {
    public $prefix = 'wp_test_';
    public $last_error = '';
    public $queries = array();
    public $lock = '1';
    public $fail_next = false;
    public $hits = '1';
    public function prepare($sql, ...$args) {
        foreach ($args as $arg) { $sql = preg_replace_callback('/%[sd]/', function ($m) use ($arg) { return $m[0] === '%d' ? (string) (int) $arg : "'" . str_replace("'", "''", $arg) . "'"; }, $sql, 1); }
        return $sql;
    }
    public function query($sql) { $this->queries[] = $sql; if ($this->fail_next) { $this->fail_next = false; return false; } return 1; }
    public function get_var($sql) { $this->queries[] = $sql; return strpos($sql, 'GET_LOCK') !== false ? $this->lock : $this->hits; }
    public function get_results($sql, $format) { $this->queries[] = $sql; return array(); }
}
$GLOBALS['wpdb'] = new Recording_DB();
$db = $GLOBALS['wpdb']; $sqlstore = new CC_Tools_Store();
check($sqlstore->atomic(function () { return array('ok' => true); })['ok'], 'SQL transaction success');
check(in_array('START TRANSACTION', $db->queries, true) && in_array('COMMIT', $db->queries, true), 'SQL commits under lock');
$sqlstore->atomic(function () { return new WP_Error('test', 'test'); });
check(in_array('ROLLBACK', $db->queries, true), 'SQL rolls back WP_Error');
$db->queries = array();
try { $sqlstore->atomic(function () { throw new RuntimeException('test'); }); } catch (RuntimeException $e) {}
check(in_array('ROLLBACK', $db->queries, true) && strpos(end($db->queries), 'RELEASE_LOCK') !== false, 'exceptions roll back and release lock');
$db->lock = '0';
try { $sqlstore->atomic(function () { throw new LogicException('should not execute'); }); check(false, 'lock must fail'); } catch (RuntimeException $e) { check(true, 'lock fails closed'); }
$db->lock = '1'; $db->queries = array();
$sqlstore->expire($now); $sqlstore->directory($now);
$queries = implode("\n", $db->queries);
check(strpos($queries, "state='expired'") !== false && strpos($queries, 'expires<=') !== false && strpos($queries, 'DELETE FROM wp_test_cc_tools_rates') !== false, 'cron expires memberships and removes rate buckets');
check(strpos($queries, 'i.expires>') !== false && strpos($queries, 'EXISTS') !== false && strpos($queries, 'LIMIT 5001') !== false, 'real directory query filters expiry, deduplicates and detects overflow');
$db->queries = array(); $sqlstore->rate('192.0.2.1', 'join', $now);
check(strpos(implode("\n", $db->queries), '192.0.2.1') === false, 'rate SQL contains no raw IP');
check(strpos(implode("\n", $db->queries), 'hits=hits+1') !== false, 'persistent rate counter increments atomically');
$db->hits = '20'; check($sqlstore->rate('192.0.2.1', 'join', $now), 'join allows twentieth request');
$db->hits = '21'; check(!$sqlstore->rate('192.0.2.1', 'join', $now), 'join refuses twenty-first request');
$db->hits = '120'; check($sqlstore->rate('192.0.2.1', 'sync', $now), 'sync allows 120th request');
$db->hits = '121'; check(!$sqlstore->rate('192.0.2.1', 'leave', $now), 'leave refuses 121st request');
echo "PASS: $checks checks\n";
