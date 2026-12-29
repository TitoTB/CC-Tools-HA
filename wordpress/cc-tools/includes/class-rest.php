<?php
defined('ABSPATH') || exit;

class CC_Tools_REST {
    private $community;
    private $store;
    public function __construct($community, $store) { $this->community = $community; $this->store = $store; }
    public function hooks() {
        add_action('rest_api_init', array($this, 'register'));
        add_filter('rest_post_dispatch', array($this, 'no_cache'), 10, 3);
    }
    public function register() {
        foreach (array('join', 'sync', 'leave') as $action) {
            register_rest_route('cc-tools/v1', '/' . $action, array(
                'methods' => 'POST',
                // Authentication is installation-scoped, not WordPress cookie authentication.
                'permission_callback' => '__return_true',
                'callback' => function ($request) use ($action) { return $this->dispatch($action, $request); },
            ));
        }
    }
    public function dispatch($action, $request) {
        if (strlen($request->get_body()) > 8192) { return CC_Tools_Community::error('too_large', 'Máximo 8192 bytes.', 413); }
        if (!$request->is_json_content_type()) { return CC_Tools_Community::error('content_type', 'Se requiere application/json.', 415); }
        try {
            $ip = isset($_SERVER['REMOTE_ADDR']) && filter_var($_SERVER['REMOTE_ADDR'], FILTER_VALIDATE_IP) ? $_SERVER['REMOTE_ADDR'] : 'unknown';
            if (!$this->store->rate($ip, $action, time())) { return CC_Tools_Community::error('rate_limit', 'Demasiadas solicitudes. Reintenta en un minuto.', 429); }
        } catch (Throwable $e) { return CC_Tools_Community::error('unavailable', 'La comunidad no está disponible temporalmente.', 503); }
        if (array_diff(array_keys($request->get_query_params()), array('rest_route'))) {
            return CC_Tools_Community::error('invalid_request', 'Esta ruta no acepta parámetros de consulta.');
        }
        $authorization = $request->get_header('authorization');
        if (!is_string($authorization) || !preg_match('/^Bearer ([a-f0-9]{64})$/iD', $authorization, $match)) {
            return CC_Tools_Community::error('unauthorized', 'Credencial Bearer requerida.', 401);
        }
        return $this->community->execute($action, $request->get_json_params(), $match[1]);
    }
    public function no_cache($response, $server, $request) {
        if (strpos($request->get_route(), '/cc-tools/v1/') === 0 && $response instanceof WP_HTTP_Response) {
            $response->header('Cache-Control', 'no-store, private');
            $response->header('Vary', 'Authorization');
            if ($response->get_status() === 429) { $response->header('Retry-After', '60'); }
        }
        return $response;
    }
}
