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
check(strpos($html, 'cc_tools_nonce') !== false && strpos($html, 'assets/icon.png') !== false, 'admin preserves action nonces and logo');
preg_match_all('/<th>(.*?)<\/th>/', $html, $headers);
check($headers[1] === array('Nombre', 'Estado', 'Patreon', 'Prioridad', 'Actividad', 'Acciones'), 'admin shows the requested columns including Patreon and priority');
check(strpos($html, 'La identidad del primer registro') === false && strpos($html, 'Las membresías caducan') === false, 'admin removes introductory paragraphs');
check(strpos($html, 'cc-tools-profile-details') !== false && strpos($html, 'cc-tools-profile-id') !== false && strpos($html, 'target="_blank" rel="noopener noreferrer"') !== false, 'admin groups avatar, linked name and small ID');
check(strpos($html, 'aria-label="Dar de alta"') !== false && strpos($html, 'dashicons-yes') !== false && strpos($html, 'dashicons-lock') !== false, 'admin renders labelled moderation icons');
$ui_store = new Memory_Store();
$ui_store->profiles['901'] = array('user_id' => '901', 'name' => 'Bloqueado', 'avatar_url' => '', 'profile_url' => 'https://www.crealitycloud.com/es/user/901', 'enabled' => 0, 'blocked' => 1, 'created' => 1700000000, 'last_seen' => 1798675200);
$ui_admin = new CC_Tools_Admin($service, $ui_store);
ob_start(); $ui_admin->render(); $ui_html = ob_get_clean();
check(strpos($ui_html, '<td>' . gmdate('d/m/y', 1798675200) . '</td>') !== false && strpos($ui_html, ' UTC') === false, 'admin displays the activity date without a time');
check(strpos($ui_html, 'cc-tools-avatar-placeholder') !== false && strpos($ui_html, 'dashicons-unlock') !== false && strpos($ui_html, 'aria-label="Desbloquear"') !== false, 'missing avatar and blocked profile show placeholder and accessible unlock action');
foreach (array(
    array(1, 0, array('deactivate', 'block'), 'no-alt'),
    array(0, 0, array('activate', 'block'), 'yes'),
    array(0, 1, array('unblock'), 'unlock'),
    array(1, 1, array('unblock'), 'unlock')
) as $case) {
    $ui_store->profiles['901']['enabled'] = $case[0];
    $ui_store->profiles['901']['blocked'] = $case[1];
    ob_start(); $ui_admin->render(); $ui_html = ob_get_clean();
    preg_match_all('/name="operation" value="([a-z]+)"/', $ui_html, $operations);
    check($operations[1] === $case[2], 'admin only offers applicable actions for enabled=' . $case[0] . ', blocked=' . $case[1]);
    check(strpos($ui_html, 'dashicons-' . $case[3]) !== false, 'admin uses the requested icon for enabled=' . $case[0] . ', blocked=' . $case[1]);
}
$ui_store->profiles = array(); ob_start(); $ui_admin->render(); $ui_html = ob_get_clean();
check(strpos($ui_html, 'colspan="6"') !== false, 'empty admin table spans the six columns');

// Patreon association is administration-only and uses synchronized WP data.
$GLOBALS['options'] = array('patreon-campaign-id' => 'campaign', 'patreon-creator-id' => 'creator',
    'patreon-creator-tiers' => array('included' => array(
        array('type'=>'tier','id'=>'hero','attributes'=>array('title'=>'Aguacatec Hero','amount_cents'=>1500)),
        array('type'=>'tier','id'=>'lover','attributes'=>array('title'=>'Aguacatec Lover','amount_cents'=>500))
    )));
function patreon_fixture($id, $tier = 'hero', $status = 'active_patron', $campaign = 'campaign') {
    return array('data'=>array('id'=>(string) $id,'attributes'=>array('full_name'=>'María Patreon','email'=>'miembro'.$id.'@example.test')),
        'included'=>array(array('type'=>'member', 'attributes'=>array('patron_status'=>$status,'currently_entitled_amount_cents'=>1500,'last_charge_status'=>'Paid'),
        'relationships'=>array('campaign'=>array('data'=>array('id'=>$campaign)), 'currently_entitled_tiers'=>array('data'=>array(array('id'=>$tier)))))));
}
$GLOBALS['users'] = array(51=>(object) array('ID'=>51,'display_name'=>'Maria WP','user_login'=>'maria'));
$GLOBALS['user_meta'][51] = array('patreon_user_id'=>'5151','patreon_latest_patron_info'=>patreon_fixture('5151'));
$links_store = new Memory_Store();
$links_store->save_profile(p('901'), $now); $links_store->save_profile(p('902'), $now);
$links = new CC_Tools_Patreon($links_store);
check($links->summary($links_store->profiles['901'])['label'] === '' && !$links->summary($links_store->profiles['901'])['priority'], 'unlinked profile has empty Patreon and no priority');
check($links->link('901','51')['ok'], 'administrator can link an existing Patreon member');
$summary = (new CC_Tools_Patreon($links_store))->summary($links_store->profiles['901']);
check($summary['label'] === 'Aguacatec Hero' && $summary['priority'], 'active Hero receives the tier label and priority');
check((new CC_Tools_Patreon($links_store))->stats() === array('users'=>2,'priority'=>1), 'counters cover all profiles and computed priority');
foreach (array(
    patreon_fixture('5151','lover'),
    patreon_fixture('5151','hero','former_patron'),
    patreon_fixture('5151','hero','declined_patron'),
    patreon_fixture('5151','hero','active_patron','other-campaign'),
    patreon_fixture('other-user')
) as $index => $snapshot) {
    $GLOBALS['user_meta'][51]['patreon_latest_patron_info'] = $snapshot;
    $summary = (new CC_Tools_Patreon($links_store))->summary($links_store->profiles['901']);
    check(!$summary['priority'], 'non-Hero, inactive or unrelated identity cannot receive priority: ' . $index);
    check($summary['label'] === ($index === 0 ? 'Aguacatec Lover' : 'Inactivo'), 'correct inactive or lower-tier label: ' . $index);
}
$snapshot = patreon_fixture('5151'); $snapshot['included'][0]['attributes']['last_charge_status'] = 'Declined';
$GLOBALS['user_meta'][51]['patreon_latest_patron_info'] = $snapshot;
check(!(new CC_Tools_Patreon($links_store))->summary($links_store->profiles['901'])['priority'], 'rejected payment cannot receive priority');
$GLOBALS['user_meta'][51]['patreon_latest_patron_info'] = patreon_fixture('5151');
$matches = (new CC_Tools_Patreon($links_store))->search('María', '901');
check(count($matches) === 1 && $matches[0]['name'] === 'María Patreon' && $matches[0]['value'] === '51', 'search suggests names from synchronized Patreon identity');
check(strpos(wp_json_encode($matches), 'access_token') === false, 'search does not expose credentials');
check($matches[0]['email'] === 'miembro5151@example.test', 'authorized search includes the synchronized Patreon email');
$GLOBALS['users'][52] = (object) array('ID'=>52,'display_name'=>'Maria sin Patreon','user_login'=>'maria2');
check(count((new CC_Tools_Patreon($links_store))->search('Maria', '901')) === 1, 'search excludes WP users without a linked Patreon');
error_is($links->link('901','52'), 'member_not_found', 400);
error_is($links->link('999','51'), 'profile_not_found', 404);
check($links->link('902','aguacatec')['ok'], 'Aguacatec special option can be assigned');
error_is($links->link('901','aguacatec'), 'aguacatec_assigned', 409);
check($links_store->profiles['901']['patreon_wp_user_id'] === 51, 'duplicate special assignment preserves the previous association');
$special = (new CC_Tools_Patreon($links_store))->summary($links_store->profiles['902']);
check($special['priority'] && $special['label'] === 'Aguacatec', 'special Aguacatec profile has Hero-equivalent priority');
$special_results = $links->search('Agua', '901');
check($special_results[0]['available'] === false, 'special suggestion is unavailable when another profile owns it');
check($links->link('902','')['ok'] && $links->link('901','aguacatec')['ok'], 'unlink releases the unique special option for another profile');
check($links->link('901','')['ok'] && (new CC_Tools_Patreon($links_store))->summary($links_store->profiles['901'])['label'] === '', 'unlink restores the empty column');
$link_admin = new CC_Tools_Admin($service, $links_store);
$link_post = array('nonce'=>'test:cc_tools_patreon','profile_id'=>'901','member'=>'51');
$GLOBALS['can_manage'] = false;
error_is($link_admin->process_link($link_post), 'forbidden', 403);
error_is($link_admin->process_search($link_post), 'forbidden', 403);
$GLOBALS['can_manage'] = true;
error_is($link_admin->process_link(array_merge($link_post,array('nonce'=>'bad'))), 'invalid_nonce', 403);
check($link_admin->process_link($link_post)['ok'], 'valid administrator and nonce can save an association');
check(count($link_admin->process_search(array_merge($link_post,array('query'=>'Maria')))['results']) === 1, 'authorized AJAX search returns matching member suggestions');
ob_start(); $link_admin->render(); $link_html = ob_get_clean();
check(strpos($link_html,'Usuarios con prioridad') !== false && strpos($link_html,'>Aguacatec Hero</td>') !== false && strpos($link_html,'data-patreon-open') !== false, 'admin renders both counters, tier and black Patreon control');
check(strpos($link_html,'<strong>2</strong>') !== false && strpos($link_html,'<strong>1</strong>') !== false, 'counters show global user and priority totals');
check($links->link('901','')['ok'], 'association can be removed after saving');
check($links_store->directory($now) === array(), 'linking does not enroll or reactivate community installations');

// Reproduce real provider aliases and separate/legacy name fields. The WP
// double now applies candidate filters instead of returning every user.
foreach (array(61,62,63,64,65) as $id) {
    $GLOBALS['users'][$id] = (object) array('ID'=>$id,'display_name'=>'patreon_'.$id,'user_login'=>'patreon_'.$id);
    $GLOBALS['user_meta'][$id] = array('patreon_user_id'=>(string) ($id*100));
}
$GLOBALS['user_meta'][61]['patreon_user'] = 'j2g2';
$GLOBALS['user_meta'][61]['user_firstname'] = 'Juan';
$GLOBALS['user_meta'][61]['user_lastname'] = 'García';
$GLOBALS['user_meta'][62]['user_firstname'] = 'Álvaro';
$GLOBALS['user_meta'][62]['user_lastname'] = 'Muñoz';
$snapshot = patreon_fixture('6300');
$snapshot['data']['attributes'] = array('first_name'=>'Frida','last_name'=>'Márquez','vanity'=>'fridam');
$GLOBALS['user_meta'][63]['patreon_latest_patron_info'] = $snapshot;
$GLOBALS['user_meta'][64]['first_name'] = 'Ana';
$GLOBALS['user_meta'][64]['last_name'] = 'López';
$GLOBALS['user_meta'][65]['nickname'] = 'OtroAlias';
foreach (array('j2g2'=>'61','@J2G2'=>'61','alvaro munoz'=>'62','Muñoz Álvaro'=>'62','&Aacute;lvaro Muñoz'=>'62','frida marq'=>'63','fridam'=>'63','Ana López'=>'64',"  Ana\u{00a0}  Lo\u{0301}pez  "=>'64','OtroAlias'=>'65') as $query => $expected) {
    $results = (new CC_Tools_Patreon($links_store))->search($query, '901');
    check(in_array($expected, array_column($results,'value'), true), 'search finds provider and name aliases: ' . $query);
}
$alias_results = (new CC_Tools_Patreon($links_store))->search('j2g2','901');
check($alias_results[0]['name'] === 'Juan García' && strpos($alias_results[0]['detail'], '@j2g2') !== false, 'alias suggestion identifies the member by full name and Patreon alias');
$saved_users = $GLOBALS['users']; $saved_meta = $GLOBALS['user_meta'];
for ($id = 1000; $id < 1235; $id++) {
    $GLOBALS['users'][$id] = (object) array('ID'=>$id,'display_name'=>'Coincidente '.$id,'user_login'=>'test'.$id);
    $GLOBALS['user_meta'][$id] = array('patreon_user_id'=>(string) ($id*100));
}
$GLOBALS['user_meta'][1234]['patreon_user'] = 'zzcoincidente';
$large_search = new CC_Tools_Patreon($links_store);
$many = $large_search->search('coincidente', '901');
check(count($many) === 20 && $large_search->search_has_more(), 'large searches signal that more than 20 members matched');
$exact = $large_search->search('Coincidente 1234', '901');
check($exact[0]['value'] === '1234' && !$large_search->search_has_more(), 'exact match on the second member batch is returned first');
check($large_search->search('zzcoincidente','901')[0]['value'] === '1234', 'alias-only member is discoverable beyond the first batch');
$GLOBALS['users'] = $saved_users; $GLOBALS['user_meta'] = $saved_meta;
foreach (array(66,67) as $id) {
    $GLOBALS['users'][$id] = (object) array('ID'=>$id,'display_name'=>'Nombre duplicado','user_login'=>'duplicado'.$id,'user_email'=>'wordpress'.$id.'@example.test');
    $snapshot = patreon_fixture((string) ($id*100));
    $snapshot['data']['attributes']['full_name'] = 'Nombre duplicado';
    $GLOBALS['user_meta'][$id] = array('patreon_user_id'=>(string) ($id*100),'patreon_latest_patron_info'=>$snapshot);
}
$duplicates = (new CC_Tools_Patreon($links_store))->search('Nombre duplicado','901');
check(count($duplicates) === 2 && count(array_unique(array_column($duplicates,'email'))) === 2, 'same-named suggestions show distinct Patreon emails');
check($duplicates[0]['email'] === 'miembro6600@example.test', 'Patreon email is not replaced by a different WordPress account email');
unset($GLOBALS['user_meta'][66]['patreon_latest_patron_info']['data']['attributes']['email']);
$missing = (new CC_Tools_Patreon($links_store))->summary(array('patreon_wp_user_id'=>66));
check($missing['email'] === '', 'missing Patreon email does not fall back to the WordPress email');
$GLOBALS['user_meta'][67]['patreon_latest_patron_info']['data']['id'] = 'other-account';
check((new CC_Tools_Patreon($links_store))->summary(array('patreon_wp_user_id'=>67))['email'] === '', 'unrelated identity cannot disclose its email in a suggestion');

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
    public $result_rows = array();
    public function prepare($sql, ...$args) {
        foreach ($args as $arg) { $sql = preg_replace_callback('/%[sd]/', function ($m) use ($arg) { return $m[0] === '%d' ? (string) (int) $arg : "'" . str_replace("'", "''", $arg) . "'"; }, $sql, 1); }
        return $sql;
    }
    public function query($sql) { $this->queries[] = $sql; if ($this->fail_next) { $this->fail_next = false; return false; } return 1; }
    public function get_var($sql) { $this->queries[] = $sql; return strpos($sql, 'GET_LOCK') !== false ? $this->lock : $this->hits; }
    public function get_results($sql, $format) { $this->queries[] = $sql; return $this->result_rows; }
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
$GLOBALS['users'][51] = (object) array('ID'=>51,'display_name'=>'Test Hero','user_login'=>'test_hero');
$GLOBALS['user_meta'][51] = array('patreon_user_id'=>'5151','patreon_latest_patron_info'=>patreon_fixture('5151'));
$base = array('name'=>'Test profile','avatar_url'=>'','profile_url'=>'https://www.crealitycloud.com/es/user/901');
$db->result_rows = array(
    array_merge($base, array('user_id'=>'901','patreon_wp_user_id'=>51)),
    array_merge($base, array('user_id'=>'902','patreon_special'=>'aguacatec')),
    array_merge($base, array('user_id'=>'903'))
);
$directory = $sqlstore->directory($now);
check(array_column($directory, 'priority') === array(true, true, false), 'real directory exports computed Hero/special priority as booleans');
check(array_keys($directory[0]) === array('userId','name','avatarUrl','profileUrl','priority'), 'directory exports no Patreon identity, subscription or email');
$GLOBALS['user_meta'][51]['patreon_latest_patron_info'] = patreon_fixture('5151','hero','former_patron');
check($sqlstore->directory($now)[0]['priority'] === false, 'next directory response removes inactive membership priority');
$db->result_rows = array();
$db->queries = array(); $sqlstore->rate('192.0.2.1', 'join', $now);
check(strpos(implode("\n", $db->queries), '192.0.2.1') === false, 'rate SQL contains no raw IP');
check(strpos(implode("\n", $db->queries), 'hits=hits+1') !== false, 'persistent rate counter increments atomically');
$db->hits = '20'; check($sqlstore->rate('192.0.2.1', 'join', $now), 'join allows twentieth request');
$db->hits = '21'; check(!$sqlstore->rate('192.0.2.1', 'join', $now), 'join refuses twenty-first request');
$db->hits = '120'; check($sqlstore->rate('192.0.2.1', 'sync', $now), 'sync allows 120th request');
$db->hits = '121'; check(!$sqlstore->rate('192.0.2.1', 'leave', $now), 'leave refuses 121st request');
echo "PASS: $checks checks\n";
