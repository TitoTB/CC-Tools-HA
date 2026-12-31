<?php
defined('ABSPATH') || exit;

// Reuses synchronized Patreon data from Miembros/Patreon Connect. The community
// directory exports only the computed priority boolean, never membership data.
class CC_Tools_Patreon {
    private $store;
    private $summaries = array();
    private $search_has_more = false;
    public function __construct($store) { $this->store = $store; }
    private function error($code, $message, $status = 400) { return new WP_Error($code, $message, array('status' => $status)); }
    private function normalize($text) {
        $text = html_entity_decode((string) $text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $text = remove_accents(sanitize_text_field($text));
        $text = preg_replace('/\p{M}+/u', '', $text) ?? '';
        $text = trim(preg_replace('/[\p{Z}\s]+/u', ' ', $text) ?? '');
        return function_exists('mb_strtolower') ? mb_strtolower($text, 'UTF-8') : strtolower($text);
    }
    private function account($id) {
        $user = get_user_by('id', (int) $id);
        if (!$user || !preg_match('/^[1-9][0-9]*$/D', (string) get_user_meta($id, 'patreon_user_id', true))) { return null; }
        $data = get_user_meta($id, 'patreon_latest_patron_info', true);
        $data = is_array($data) ? $data : array();
        if ((string) ($data['data']['id'] ?? '') !== (string) get_user_meta($id, 'patreon_user_id', true)) { $data = array(); }
        $attributes = $data['data']['attributes'] ?? array();
        $attributes = is_array($attributes) ? $attributes : array();
        $wp_first = get_user_meta($id, 'first_name', true);
        $wp_last = get_user_meta($id, 'last_name', true);
        $legacy_first = get_user_meta($id, 'user_firstname', true);
        $legacy_last = get_user_meta($id, 'user_lastname', true);
        $full = sanitize_text_field($attributes['full_name'] ?? '');
        $split = trim(sanitize_text_field($attributes['first_name'] ?? '') . ' ' . sanitize_text_field($attributes['last_name'] ?? ''));
        $wp_name = trim($wp_first . ' ' . $wp_last);
        $legacy_name = trim($legacy_first . ' ' . $legacy_last);
        $fallback_name = trim(($wp_first !== '' ? $wp_first : $legacy_first) . ' ' . ($wp_last !== '' ? $wp_last : $legacy_last));
        $alias = sanitize_text_field($attributes['vanity'] ?? '');
        if ($alias === '') { $alias = sanitize_text_field(get_user_meta($id, 'patreon_user', true)); }
        $alias = ltrim($alias, '@');
        $name = $full !== '' ? $full : ($split !== '' ? $split : ($fallback_name !== '' ? $fallback_name : (string) $user->display_name));
        $email = is_string($attributes['email'] ?? null) ? sanitize_email($attributes['email']) : '';
        if (!is_email($email)) { $email = ''; }
        $names = array($full, $split, $wp_name, $legacy_name, $fallback_name, $alias,
            get_user_meta($id, 'nickname', true), $user->display_name, $user->user_login, $user->user_nicename ?? '');
        return array('user' => $user, 'name' => $name, 'email' => $email, 'data' => $data, 'alias' => $alias, 'names' => array_values(array_unique(array_filter($names))));
    }
    private function tiers() {
        if (class_exists('Miembros_Data') && is_callable(array('Miembros_Data', 'patreon_creator_tiers'))) {
            return Miembros_Data::patreon_creator_tiers();
        }
        $data = get_option('patreon-creator-tiers', array());
        $tiers = array();
        foreach ((array) ($data['included'] ?? array()) as $item) {
            if (!is_array($item) || !in_array($item['type'] ?? '', array('reward', 'tier'), true)) { continue; }
            $tiers[] = array('id' => (string) ($item['id'] ?? ''), 'title' => sanitize_text_field($item['attributes']['title'] ?? ''), 'amount_cents' => (int) ($item['attributes']['amount_cents'] ?? 0));
        }
        return $tiers;
    }
    private function subscription($data) {
        $inactive = array('label' => 'Inactivo', 'priority' => false);
        $campaign = (string) get_option('patreon-campaign-id', '');
        $creator = (string) get_option('patreon-creator-id', '');
        if ($campaign === '' && $creator === '') { return $inactive; }
        foreach ((array) ($data['included'] ?? array()) as $member) {
            if (!is_array($member) || !in_array($member['type'] ?? '', array('pledge', 'member'), true)) { continue; }
            $r = $member['relationships'] ?? array();
            $member_campaign = (string) ($r['campaign']['data']['id'] ?? '');
            $member_creator = (string) ($r['creator']['data']['id'] ?? '');
            if (($campaign !== '' && $member_campaign !== '' && $campaign !== $member_campaign)
                || ($creator !== '' && $member_creator !== '' && $creator !== $member_creator)) { continue; }
            if (!(($campaign !== '' && $campaign === $member_campaign) || ($creator !== '' && $creator === $member_creator))) { continue; }
            $a = $member['attributes'] ?? array();
            if ((isset($a['patron_status']) && $a['patron_status'] !== 'active_patron')
                || !empty($a['declined_since'])
                || (!empty($a['last_charge_status']) && $a['last_charge_status'] !== 'Paid')) { continue; }
            $ids = array();
            foreach ((array) ($r['currently_entitled_tiers']['data'] ?? array()) as $tier) { $ids[] = (string) ($tier['id'] ?? ''); }
            $selected = null; $hero = null;
            foreach ($this->tiers() as $tier) {
                if (!in_array((string) $tier['id'], $ids, true) || (int) $tier['amount_cents'] <= 0) { continue; }
                if ($selected === null || (int) $tier['amount_cents'] > (int) $selected['amount_cents']) { $selected = $tier; }
                if ($this->normalize($tier['title']) === 'aguacatec hero') { $hero = $tier; }
            }
            $amount = (int) ($a['currently_entitled_amount_cents'] ?? $a['amount_cents'] ?? ($selected['amount_cents'] ?? 0));
            if ($amount <= 0) { continue; }
            if ($hero !== null) { return array('label' => $hero['title'], 'priority' => true); }
            return array('label' => $selected ? $selected['title'] : 'Suscripción activa (tier no disponible)', 'priority' => false);
        }
        return $inactive;
    }
    public function summary($profile) {
        if (($profile['patreon_special'] ?? '') === 'aguacatec') {
            return array('label' => 'Aguacatec', 'priority' => true, 'member' => 'aguacatec', 'name' => 'Aguacatec', 'email' => '');
        }
        $id = (int) ($profile['patreon_wp_user_id'] ?? 0);
        if (!$id) { return array('label' => '', 'priority' => false, 'member' => '', 'name' => '', 'email' => ''); }
        if (!isset($this->summaries[$id])) {
            $account = $this->account($id);
            $result = $account ? $this->subscription($account['data']) : array('label' => 'Inactivo', 'priority' => false);
            $this->summaries[$id] = array_merge($result, array('member' => (string) $id, 'name' => $account ? $account['name'] : 'Usuario no disponible', 'email' => $account ? $account['email'] : ''));
        }
        return $this->summaries[$id];
    }
    public function stats() {
        $profiles = $this->store->admin_profile_links();
        $ids = array_values(array_unique(array_filter(array_map(function ($p) { return (int) ($p['patreon_wp_user_id'] ?? 0); }, $profiles))));
        if ($ids) { cache_users($ids); update_meta_cache('user', $ids); }
        $priority = 0;
        foreach ($profiles as $p) { if ($this->summary($p)['priority']) { $priority++; } }
        return array('users' => count($profiles), 'priority' => $priority);
    }
    public function search($query, $profile_id) {
        $q = ltrim($this->normalize($query), '@');
        $this->search_has_more = false;
        if (strlen($q) > 160) { return $this->error('invalid_query', 'El nombre es demasiado largo.'); }
        $results = array();
        if ($q === '' || strpos('aguacatec', $q) !== false) {
            $owner = $this->store->special_profile();
            $available = $owner === '' || $owner === $profile_id;
            $results[] = array('value' => 'aguacatec', 'name' => 'Aguacatec', 'detail' => $available ? 'Misma prioridad que Aguacatec Hero' : 'Ya está asignado a otro perfil', 'available' => $available);
        }
        if (preg_match_all('/./us', $q, $characters) < 2) { return $results; }
        $terms = explode(' ', $q);
        $matches = array();
        $offset = 0;
        // Do not prefilter raw/serialized names with SQL LIKE: that omits aliases,
        // split names and accent/spacing variants before normalization can run.
        do {
            $users = get_users(array('number' => 200, 'offset' => $offset, 'fields' => 'all', 'orderby' => 'ID', 'order' => 'ASC', 'count_total' => false,
                'meta_query' => array(array('key' => 'patreon_user_id', 'value' => '', 'compare' => '!='))));
            $offset += count($users);
            if ($users) { update_meta_cache('user', array_map(function ($u) { return (int) $u->ID; }, $users)); }
            foreach ($users as $user) {
                $id = (int) $user->ID;
                $account = $this->account($id);
                if (!$account) { continue; }
                $rank = 3;
                foreach ($account['names'] as $name) {
                    $normalized = $this->normalize($name);
                    $match = true;
                    foreach ($terms as $term) { if (strpos($normalized, $term) === false) { $match = false; break; } }
                    if ($match) { $rank = min($rank, $normalized === $q ? 0 : (strpos($normalized, $q) === 0 ? 1 : 2)); }
                }
                if ($rank === 3) { continue; }
                $status = $this->summary(array('patreon_wp_user_id' => $id));
                $detail = ($account['alias'] !== '' ? '@' . $account['alias'] . ' · ' : '') . $status['label'] . ' · ID Patreon ' . get_user_meta($id, 'patreon_user_id', true);
                $matches[$id] = array('value' => (string) $id, 'name' => $account['name'], 'email' => $account['email'], 'detail' => $detail, 'available' => true, '_rank' => $rank);
            }
        } while (count($users) === 200);
        usort($matches, function ($a, $b) { return ($a['_rank'] <=> $b['_rank']) ?: strnatcasecmp($a['name'], $b['name']); });
        $this->search_has_more = count($matches) > 20;
        $page = array_map(function ($item) { unset($item['_rank']); return $item; }, array_slice($matches, 0, 20));
        return array_merge($results, $page);
    }
    public function search_has_more() { return $this->search_has_more; }
    public function link($profile_id, $member) {
        if (!is_string($profile_id) || !preg_match('/^[1-9][0-9]{0,19}$/D', $profile_id)) { return $this->error('invalid_profile', 'Perfil no válido.'); }
        if ($member !== '' && $member !== 'aguacatec' && (!is_string($member) || !preg_match('/^[1-9][0-9]{0,9}$/D', $member))) { return $this->error('invalid_member', 'Miembro no válido.'); }
        if ($member !== '' && $member !== 'aguacatec' && !$this->account((int) $member)) { return $this->error('member_not_found', 'No se encontró un usuario vinculado a Patreon.'); }
        try {
            return $this->store->atomic(function () use ($profile_id, $member) {
                if (!$this->store->profile($profile_id)) { return $this->error('profile_not_found', 'No se encontró el perfil.', 404); }
                if ($member === 'aguacatec') {
                    $owner = $this->store->special_profile();
                    if ($owner !== '' && $owner !== $profile_id) { return $this->error('aguacatec_assigned', 'Aguacatec ya está vinculado a otro perfil. Desvincúlalo primero.', 409); }
                }
                $this->store->link_patreon($profile_id, $member === 'aguacatec' ? 0 : (int) $member, $member === 'aguacatec' ? 'aguacatec' : null);
                return array('ok' => true);
            });
        } catch (Throwable $e) { return $this->error('link_unavailable', 'No se pudo guardar la vinculación. Inténtalo de nuevo.', 503); }
    }
}
