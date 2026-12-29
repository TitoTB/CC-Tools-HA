<?php
defined('ABSPATH') || exit;

class CC_Tools_Community {
    const TTL = 2592000;
    private $store;
    private $clock;

    public function __construct($store, $clock = null) {
        $this->store = $store;
        $this->clock = $clock ?: 'time';
    }

    public static function error($code, $message, $status = 400) {
        return new WP_Error('community_' . $code, $message, array('status' => $status));
    }

    public static function installation_id($id) {
        return is_string($id) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iD', $id);
    }

    public static function validate_profile($p) {
        if (!is_array($p) || array_diff(array_keys($p), array('userId', 'name', 'avatarUrl', 'profileUrl'))) {
            return self::error('invalid_profile', 'Perfil inválido.');
        }
        $id = $p['userId'] ?? null;
        if (is_int($id)) { $id = (string) $id; }
        if (!is_string($id) || !preg_match('/^[1-9][0-9]{0,19}$/D', $id)) {
            return self::error('invalid_profile', 'userId debe contener entre 1 y 20 dígitos, sin ceros iniciales.');
        }
        $name = $p['name'] ?? null;
        if (!is_string($name) || !preg_match('//u', $name) || strlen($name) > 480 || preg_match('/[\x00-\x1f\x7f]/', $name)) {
            return self::error('invalid_profile', 'Nombre inválido.');
        }
        $name = sanitize_text_field($name);
        if ($name === '' || preg_match_all('/./us', $name) > 120) { return self::error('invalid_profile', 'Nombre vacío o demasiado largo.'); }
        $avatar = $p['avatarUrl'] ?? '';
        if (!is_string($avatar) || strlen($avatar) > 2048 || ($avatar !== '' && !self::allowed_url($avatar, true))) {
            return self::error('invalid_profile', 'Avatar HTTPS de Creality requerido.');
        }
        $url = $p['profileUrl'] ?? null;
        if (!is_string($url) || strlen($url) > 255 || !self::allowed_url($url, false)) {
            return self::error('invalid_profile', 'URL de perfil inválida.');
        }
        $parts = wp_parse_url($url);
        if (isset($parts['query']) || isset($parts['fragment']) || !preg_match('~^/(?:[a-z]{2}(?:-[A-Z]{2})?/)?user/' . preg_quote($id, '~') . '/?$~D', $parts['path'] ?? '')) {
            return self::error('invalid_profile', 'La URL debe corresponder al userId.');
        }
        return array('userId' => $id, 'name' => $name, 'avatarUrl' => $avatar, 'profileUrl' => 'https://www.crealitycloud.com/es/user/' . $id);
    }

    private static function allowed_url($url, $avatar) {
        if (preg_match('/[\x00-\x20\x7f\\\\]/', $url) || !filter_var($url, FILTER_VALIDATE_URL)) { return false; }
        $p = wp_parse_url($url);
        if (!$p || ($p['scheme'] ?? '') !== 'https' || isset($p['user']) || isset($p['pass']) || isset($p['port'])) { return false; }
        $host = strtolower($p['host'] ?? '');
        if (!$avatar) { return in_array($host, array('crealitycloud.com', 'www.crealitycloud.com'), true); }
        return (bool) preg_match('/(^|\.)creality(?:cloud)?\.com$/D', $host);
    }

    public function execute($action, $body, $credential) {
        if (!in_array($action, array('join', 'sync', 'leave'), true)) { return self::error('invalid_action', 'Acción inválida.'); }
        if (!is_array($body) || !self::installation_id($body['installationId'] ?? null) ||
            array_diff(array_keys($body), $action === 'leave' ? array('installationId') : array('installationId', 'profile'))) {
            return self::error('invalid_request', 'Solicitud inválida.');
        }
        if (!is_string($credential) || !preg_match('/^[a-f0-9]{64}$/iD', $credential)) {
            return self::error('unauthorized', 'Se requiere una credencial Bearer de 32 bytes en hexadecimal.', 401);
        }
        $profile = $action !== 'leave' ? self::validate_profile($body['profile'] ?? null) : null;
        if (is_wp_error($profile)) { return $profile; }
        $id = strtolower($body['installationId']);
        $hash = hash('sha256', strtolower($credential));
        $now = call_user_func($this->clock);
        try {
            return $this->store->atomic(function () use ($action, $profile, $id, $hash, $now) {
                $row = $this->store->installation($id);
                if ($row && !hash_equals($row['credential_hash'], $hash)) { return self::error('unauthorized', 'Credencial inválida.', 401); }
                if (!$row && $action === 'leave') { return array('ok' => true); }
                if (!$row && $action !== 'join') { return self::error('unauthorized', 'Instalación desconocida.', 401); }
                if ($action === 'leave') {
                    $row['state'] = 'inactive';
                    $row['expires'] = $now;
                    $this->store->save_installation($row);
                    return array('ok' => true);
                }
                $existing = $row ? $this->store->profile($row['user_id']) : null;
                if ($row && $row['user_id'] !== $profile['userId'] && ($action !== 'join' || $row['state'] !== 'inactive')) {
                    return self::error('profile_conflict', 'Confirma leave antes de cambiar de cuenta.', 409);
                }
                $target = $this->store->profile($profile['userId']);
                if ($target && (int) $target['blocked']) { return self::error('blocked', 'Este perfil está bloqueado.', 403); }
                if ($action === 'sync' && ($row['state'] === 'inactive' || !$existing || !(int) $existing['enabled'])) {
                    return self::error('inactive', 'La inscripción está de baja. Se requiere un alta explícita.', 403);
                }
                // Expired rows may renew; inactive rows require an explicit authenticated join.
                $this->store->save_profile($profile, $now);
                if ($action === 'join') { $this->store->moderate($profile['userId'], 'enable', $now); }
                $this->store->save_installation(array('installation_id' => $id, 'credential_hash' => $hash,
                    'user_id' => $profile['userId'], 'state' => 'active', 'created' => $row ? $row['created'] : $now,
                    'last_seen' => $now, 'expires' => $now + self::TTL));
                $profiles = $this->store->directory($now);
                if (count($profiles) > 5000 || strlen(wp_json_encode(array('ok' => true, 'profiles' => $profiles))) > 1900000) {
                    return self::error('capacity', 'El directorio supera su capacidad. No se ha aplicado el alta o renovación.', 409);
                }
                return array('ok' => true, 'profiles' => $profiles);
            });
        } catch (Throwable $e) {
            return self::error('unavailable', 'La comunidad no está disponible temporalmente.', 503);
        }
    }

    public function moderate($id, $action) {
        if (!is_string($id) || !preg_match('/^[1-9][0-9]{0,19}$/D', $id) || !in_array($action, array('activate', 'deactivate', 'block', 'unblock'), true)) {
            return self::error('invalid_action', 'Acción inválida.');
        }
        try {
            return $this->store->atomic(function () use ($id, $action) {
                $p = $this->store->profile($id);
                if (!$p) { return self::error('not_found', 'Perfil no encontrado.', 404); }
                if ($action === 'activate' && (int) $p['blocked']) { return self::error('blocked', 'Desbloquea el perfil antes de darlo de alta.', 403); }
                $now = call_user_func($this->clock);
                $this->store->moderate($id, $action, $now);
                if ($action === 'activate') {
                    $profiles = $this->store->directory($now);
                    if (count($profiles) > 5000 || strlen(wp_json_encode(array('ok' => true, 'profiles' => $profiles))) > 1900000) {
                        return self::error('capacity', 'El directorio supera su capacidad.', 409);
                    }
                }
                return array('ok' => true);
            });
        } catch (Throwable $e) { return self::error('unavailable', 'La comunidad no está disponible temporalmente.', 503); }
    }
}
