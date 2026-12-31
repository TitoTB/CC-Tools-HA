<?php
defined('ABSPATH') || exit;

class CC_Tools_Admin {
    private $community;
    private $store;
    private $patreon;
    public function __construct($community, $store) { $this->community = $community; $this->store = $store; $this->patreon = new CC_Tools_Patreon($store); }
    public function hooks() {
        add_action('admin_menu', array($this, 'menu'));
        add_action('admin_post_cc_tools_moderate', array($this, 'handle'));
        add_action('admin_enqueue_scripts', array($this, 'assets'));
        add_action('wp_ajax_cc_tools_patreon_search', array($this, 'ajax_search'));
        add_action('wp_ajax_cc_tools_patreon_link', array($this, 'ajax_link'));
    }
    public function menu() {
        add_menu_page('CC Tools', 'CC Tools', 'manage_options', 'cc-tools', array($this, 'render'), plugins_url('assets/icon.png', CC_TOOLS_FILE), 58);
    }
    public function assets($hook) {
        wp_enqueue_style('cc-tools-menu', plugins_url('assets/menu.css', CC_TOOLS_FILE), array(), CC_TOOLS_VERSION);
        if ($hook === 'toplevel_page_cc-tools') {
            wp_enqueue_style('cc-tools-admin', plugins_url('assets/admin.css', CC_TOOLS_FILE), array(), CC_TOOLS_VERSION);
            wp_enqueue_script('cc-tools-admin', plugins_url('assets/admin.js', CC_TOOLS_FILE), array(), CC_TOOLS_VERSION, true);
        }
    }
    private function field($source, $key) {
        return isset($source[$key]) && is_string($source[$key]) ? wp_unslash($source[$key]) : '';
    }
    // Kept separate from redirect handling so nonce/capability enforcement is directly testable.
    public function process($post) {
        if (!current_user_can('manage_options')) { return new WP_Error('forbidden', 'Acceso denegado.', array('status' => 403)); }
        $action = $this->field($post, 'operation');
        $id = $this->field($post, 'user_id');
        $nonce = $this->field($post, 'cc_tools_nonce');
        if (!wp_verify_nonce($nonce, 'cc_tools_' . $action . '_' . $id)) {
            return new WP_Error('invalid_nonce', 'La solicitud ha caducado.', array('status' => 403));
        }
        return $this->community->moderate($id, $action);
    }
    public function handle() {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { wp_die('Método no permitido.', '', array('response' => 405)); }
        $result = $this->process($_POST);
        if (is_wp_error($result)) { wp_die(esc_html($result->get_error_message()), 'CC Tools', array('response' => (int) $result->get_error_data()['status'])); }
        wp_safe_redirect(admin_url('admin.php?page=cc-tools&updated=1'));
        exit;
    }
    private function patreon_permission($post) {
        if (!current_user_can('manage_options')) { return new WP_Error('forbidden', 'Acceso denegado.', array('status' => 403)); }
        if (!wp_verify_nonce($this->field($post, 'nonce'), 'cc_tools_patreon')) { return new WP_Error('invalid_nonce', 'La solicitud ha caducado. Recarga la página.', array('status' => 403)); }
        return true;
    }
    public function process_search($post) {
        $allowed = $this->patreon_permission($post);
        if (is_wp_error($allowed)) { return $allowed; }
        try {
            $results = $this->patreon->search(sanitize_text_field($this->field($post, 'query')), $this->field($post, 'profile_id'));
            return is_wp_error($results) ? $results : array('results' => $results, 'has_more' => $this->patreon->search_has_more());
        } catch (Throwable $e) { return new WP_Error('search_unavailable', 'No se pudo consultar la lista de miembros.', array('status' => 503)); }
    }
    public function process_link($post) {
        $allowed = $this->patreon_permission($post);
        if (is_wp_error($allowed)) { return $allowed; }
        return $this->patreon->link($this->field($post, 'profile_id'), $this->field($post, 'member'));
    }
    private function send_json($result) {
        nocache_headers();
        if (is_wp_error($result)) { wp_send_json_error(array('message' => $result->get_error_message()), (int) $result->get_error_data()['status']); }
        wp_send_json_success($result);
    }
    public function ajax_search() {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { wp_send_json_error(array('message' => 'Método no permitido.'), 405); }
        $this->send_json($this->process_search($_POST));
    }
    public function ajax_link() {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') { wp_send_json_error(array('message' => 'Método no permitido.'), 405); }
        $this->send_json($this->process_link($_POST));
    }
    private function date($timestamp) {
        return $timestamp ? wp_date('d/m/y', (int) $timestamp) : '—';
    }
    public function render() {
        if (!current_user_can('manage_options')) { wp_die('Acceso denegado.', '', array('response' => 403)); }
        $raw_page = $this->field($_GET, 'paged');
        $page = max(1, min(1000000, (int) $raw_page));
        try { $rows = $this->store->admin_rows($page); $stats = $this->patreon->stats(); }
        catch (Throwable $e) { echo '<div class="notice notice-error"><p>No se pudo cargar la comunidad.</p></div>'; return; }
        $next = count($rows) > 50;
        $rows = array_slice($rows, 0, 50);
        echo '<div class="wrap cc-tools"><h1><img class="cc-tools-logo" src="' . esc_url(plugins_url('assets/icon.png', CC_TOOLS_FILE)) . '" alt=""> CC Tools</h1>';
        echo '<div class="cc-tools-stats"><div class="cc-tools-stat"><span>Usuarios</span><strong>' . esc_html($stats['users']) . '</strong></div><div class="cc-tools-stat"><span>Usuarios con prioridad</span><strong>' . esc_html($stats['priority']) . '</strong></div></div>';
        echo '<table class="widefat striped cc-tools-table"><thead><tr><th>Nombre</th><th>Estado</th><th>Patreon</th><th>Prioridad</th><th>Actividad</th><th>Acciones</th></tr></thead><tbody>';
        foreach ($rows as $p) {
            $patreon = $this->patreon->summary($p);
            $status = (int) $p['blocked'] ? 'Bloqueado' : (!(int) $p['enabled'] ? 'Baja manual' : ((int) $p['active_installations'] ? 'Activo' : 'Sin instalaciones activas'));
            echo '<tr><td><div class="cc-tools-profile">';
            if ($p['avatar_url'] !== '') {
                echo '<img class="cc-tools-avatar" src="' . esc_url($p['avatar_url']) . '" alt="" loading="lazy" referrerpolicy="no-referrer">';
            } else {
                echo '<span class="cc-tools-avatar cc-tools-avatar-placeholder" aria-hidden="true"><span class="dashicons dashicons-admin-users"></span></span>';
            }
            echo '<div class="cc-tools-profile-details"><a class="cc-tools-profile-name" href="' . esc_url($p['profile_url']) . '" target="_blank" rel="noopener noreferrer">' . esc_html($p['name']) . '</a><span class="cc-tools-profile-id">ID ' . esc_html($p['user_id']) . '</span></div></div></td><td>' . esc_html($status) . '</td>';
            echo '<td title="' . esc_attr($patreon['name']) . '">' . esc_html($patreon['label']) . '</td><td class="cc-tools-priority' . ($patreon['priority'] ? ' is-priority' : '') . '">' . ($patreon['priority'] ? 'Sí' : 'No') . '</td>';
            echo '<td>' . esc_html($this->date($p['last_seen'])) . '</td><td class="cc-tools-actions"><div class="cc-tools-actions-list">';
            if ((int) $p['blocked']) {
                $actions = array('unblock' => array('Desbloquear', 'unlock'));
            } else {
                $actions = (int) $p['enabled']
                    ? array('deactivate' => array('Dar de baja', 'no-alt'))
                    : array('activate' => array('Dar de alta', 'yes'));
                $actions['block'] = array('Bloquear', 'lock');
            }
            foreach ($actions as $action => $details) {
                list($label, $icon) = $details;
                echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><input type="hidden" name="action" value="cc_tools_moderate"><input type="hidden" name="operation" value="' . esc_attr($action) . '"><input type="hidden" name="user_id" value="' . esc_attr($p['user_id']) . '">';
                wp_nonce_field('cc_tools_' . $action . '_' . $p['user_id'], 'cc_tools_nonce');
                echo '<button type="submit" class="cc-tools-action cc-tools-action-' . esc_attr($action) . '" title="' . esc_attr($label) . '" aria-label="' . esc_attr($label) . '"><span class="dashicons dashicons-' . esc_attr($icon) . '" aria-hidden="true"></span></button></form>';
            }
            echo '<button type="button" class="cc-tools-action cc-tools-action-patreon" data-patreon-open data-profile-id="' . esc_attr($p['user_id']) . '" data-profile-name="' . esc_attr($p['name']) . '" data-member="' . esc_attr($patreon['member']) . '" data-member-name="' . esc_attr($patreon['name']) . '" data-member-email="' . esc_attr($patreon['email']) . '" title="Vincular Patreon" aria-label="Vincular Patreon"><img src="' . esc_url(plugins_url('assets/patreon.svg', CC_TOOLS_FILE)) . '" alt="" aria-hidden="true"></button>';
            echo '</div></td></tr>';
        }
        if (!$rows) { echo '<tr><td colspan="6">No hay perfiles en esta página.</td></tr>'; }
        echo '</tbody></table><nav class="cc-tools-pagination" aria-label="Paginación">';
        if ($page > 1) { echo '<a class="button" href="' . esc_url(admin_url('admin.php?page=cc-tools&paged=' . ($page - 1))) . '">Anterior</a> '; }
        echo '<span>Página ' . esc_html($page) . '</span> ';
        if ($next) { echo '<a class="button" href="' . esc_url(admin_url('admin.php?page=cc-tools&paged=' . ($page + 1))) . '">Siguiente</a>'; }
        echo '</nav>';
        echo '<dialog class="cc-tools-patreon-dialog" id="cc-tools-patreon-dialog" aria-labelledby="cc-tools-patreon-title" data-ajax-url="' . esc_url(admin_url('admin-ajax.php')) . '" data-nonce="' . esc_attr(wp_create_nonce('cc_tools_patreon')) . '"><div class="cc-tools-dialog-heading"><h2 id="cc-tools-patreon-title">Vincular Patreon</h2><button type="button" data-patreon-close class="cc-tools-action" aria-label="Cerrar"><span class="dashicons dashicons-no-alt" aria-hidden="true"></span></button></div><p data-patreon-profile></p><label for="cc-tools-patreon-query">Nombre del miembro</label><input id="cc-tools-patreon-query" type="search" maxlength="80" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="cc-tools-patreon-results" aria-expanded="false" placeholder="Buscar miembro de Patreon…"><div id="cc-tools-patreon-results" role="listbox" aria-label="Miembros de Patreon"></div><p class="cc-tools-patreon-selected" data-patreon-selected></p><p data-patreon-message role="status" aria-live="polite"></p><div class="cc-tools-dialog-actions"><button type="button" class="button" data-patreon-unlink>Desvincular</button><button type="button" class="button button-primary" data-patreon-save>Guardar</button></div></dialog></div>';
    }
}
