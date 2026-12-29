<?php
defined('ABSPATH') || exit;

class CC_Tools_Admin {
    private $community;
    private $store;
    public function __construct($community, $store) { $this->community = $community; $this->store = $store; }
    public function hooks() {
        add_action('admin_menu', array($this, 'menu'));
        add_action('admin_post_cc_tools_moderate', array($this, 'handle'));
        add_action('admin_enqueue_scripts', array($this, 'assets'));
    }
    public function menu() {
        add_menu_page('CC Tools', 'CC Tools', 'manage_options', 'cc-tools', array($this, 'render'), plugins_url('assets/icon.png', CC_TOOLS_FILE), 58);
    }
    public function assets($hook) {
        wp_enqueue_style('cc-tools-menu', plugins_url('assets/menu.css', CC_TOOLS_FILE), array(), CC_TOOLS_VERSION);
        if ($hook === 'toplevel_page_cc-tools') {
            wp_enqueue_style('cc-tools-admin', plugins_url('assets/admin.css', CC_TOOLS_FILE), array(), CC_TOOLS_VERSION);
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
    private function date($timestamp) {
        return $timestamp ? gmdate('Y-m-d H:i:s', (int) $timestamp) . ' UTC' : '—';
    }
    public function render() {
        if (!current_user_can('manage_options')) { wp_die('Acceso denegado.', '', array('response' => 403)); }
        $raw_page = $this->field($_GET, 'paged');
        $page = max(1, min(1000000, (int) $raw_page));
        try { $rows = $this->store->admin_rows($page); }
        catch (Throwable $e) { echo '<div class="notice notice-error"><p>No se pudo cargar la comunidad.</p></div>'; return; }
        $next = count($rows) > 50;
        $rows = array_slice($rows, 0, 50);
        echo '<div class="wrap cc-tools"><h1><img class="cc-tools-logo" src="' . esc_url(plugins_url('assets/icon.png', CC_TOOLS_FILE)) . '" alt=""> CC Tools</h1>';
        echo '<p>Comunidad Creality Cloud. La identidad del primer registro es declarada por el cliente, sin verificación de propiedad en el servidor. No se crean usuarios WordPress.</p>';
        echo '<p>Las membresías caducan tras 30 días sin sincronizar. Desbloquear mantiene la baja hasta un alta explícita. Dar de alta restaura las instalaciones actualmente vinculadas durante 30 días.</p>';
        echo '<table class="widefat striped"><thead><tr><th>Avatar</th><th>Nombre</th><th>ID / perfil</th><th>Estado</th><th>Creado</th><th>Última actividad</th><th>Caducidad máxima</th><th>Instalaciones activas / vinculadas</th><th>Acciones</th></tr></thead><tbody>';
        foreach ($rows as $p) {
            $status = (int) $p['blocked'] ? 'Bloqueado' : (!(int) $p['enabled'] ? 'Baja manual' : ((int) $p['active_installations'] ? 'Activo' : 'Sin instalaciones activas'));
            echo '<tr><td>';
            if ($p['avatar_url'] !== '') { echo '<img class="cc-tools-avatar" src="' . esc_url($p['avatar_url']) . '" alt="" loading="lazy" referrerpolicy="no-referrer">'; }
            echo '</td><td>' . esc_html($p['name']) . '</td><td><a href="' . esc_url($p['profile_url']) . '" target="_blank" rel="noopener noreferrer">' . esc_html($p['user_id']) . '</a></td><td>' . esc_html($status) . '</td>';
            foreach (array('created', 'last_seen', 'expires') as $key) { echo '<td>' . esc_html($this->date($p[$key])) . '</td>'; }
            echo '<td>' . esc_html($p['active_installations']) . ' / ' . esc_html($p['installations']) . '</td><td class="cc-tools-actions">';
            $actions = (int) $p['blocked'] ? array('unblock' => 'Desbloquear') : array('activate' => 'Dar de alta', 'deactivate' => 'Dar de baja', 'block' => 'Bloquear');
            foreach ($actions as $action => $label) {
                echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><input type="hidden" name="action" value="cc_tools_moderate"><input type="hidden" name="operation" value="' . esc_attr($action) . '"><input type="hidden" name="user_id" value="' . esc_attr($p['user_id']) . '">';
                wp_nonce_field('cc_tools_' . $action . '_' . $p['user_id'], 'cc_tools_nonce');
                echo '<button type="submit" class="button button-small">' . esc_html($label) . '</button></form>';
            }
            echo '</td></tr>';
        }
        if (!$rows) { echo '<tr><td colspan="9">No hay perfiles en esta página.</td></tr>'; }
        echo '</tbody></table><nav class="cc-tools-pagination" aria-label="Paginación">';
        if ($page > 1) { echo '<a class="button" href="' . esc_url(admin_url('admin.php?page=cc-tools&paged=' . ($page - 1))) . '">Anterior</a> '; }
        echo '<span>Página ' . esc_html($page) . '</span> ';
        if ($next) { echo '<a class="button" href="' . esc_url(admin_url('admin.php?page=cc-tools&paged=' . ($page + 1))) . '">Siguiente</a>'; }
        echo '</nav></div>';
    }
}
