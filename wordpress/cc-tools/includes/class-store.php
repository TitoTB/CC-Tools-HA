<?php
defined('ABSPATH') || exit;

class CC_Tools_Store {
    private $db;
    private $profiles;
    private $installations;
    private $rates;

    public function __construct() {
        global $wpdb;
        $this->db = $wpdb;
        $this->profiles = $wpdb->prefix . 'cc_tools_profiles';
        $this->installations = $wpdb->prefix . 'cc_tools_installations';
        $this->rates = $wpdb->prefix . 'cc_tools_rates';
    }

    public static function install() {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $charset = $wpdb->get_charset_collate();
        $p = $wpdb->prefix;
        dbDelta("CREATE TABLE {$p}cc_tools_profiles (
            user_id varchar(20) NOT NULL,
            name varchar(120) NOT NULL,
            avatar_url varchar(2048) NOT NULL,
            profile_url varchar(255) NOT NULL,
            enabled tinyint NOT NULL DEFAULT 1,
            blocked tinyint NOT NULL DEFAULT 0,
            created bigint unsigned NOT NULL,
            last_seen bigint unsigned NOT NULL,
            patreon_wp_user_id bigint unsigned NOT NULL DEFAULT 0,
            patreon_special varchar(20) DEFAULT NULL,
            PRIMARY KEY  (user_id),
            UNIQUE KEY patreon_special (patreon_special)
        ) ENGINE=InnoDB $charset;");
        dbDelta("CREATE TABLE {$p}cc_tools_installations (
            installation_id varchar(36) NOT NULL,
            credential_hash char(64) NOT NULL,
            user_id varchar(20) NOT NULL,
            state varchar(12) NOT NULL,
            created bigint unsigned NOT NULL,
            last_seen bigint unsigned NOT NULL,
            expires bigint unsigned NOT NULL,
            PRIMARY KEY  (installation_id),
            KEY directory (user_id,state,expires),
            KEY expiry (state,expires)
        ) ENGINE=InnoDB $charset;");
        dbDelta("CREATE TABLE {$p}cc_tools_rates (
            bucket char(64) NOT NULL,
            hits int unsigned NOT NULL DEFAULT 0,
            expires bigint unsigned NOT NULL,
            PRIMARY KEY  (bucket),
            KEY expiry (expires)
        ) ENGINE=InnoDB $charset;");
        foreach (array('profiles', 'installations', 'rates') as $table) {
            $name = $p . 'cc_tools_' . $table;
            $info = $wpdb->get_row($wpdb->prepare('SHOW TABLE STATUS WHERE Name = %s', $name));
            if (!$info || strtoupper($info->Engine) !== 'INNODB') {
                throw new RuntimeException('CC Tools requires InnoDB tables.');
            }
        }
        update_option('cc_tools_schema_version', CC_TOOLS_SCHEMA_VERSION, false);
    }

    private function query($sql) {
        $result = $this->db->query($sql);
        if ($result === false) { throw new RuntimeException('Community storage unavailable.'); }
        return $result;
    }

    public function atomic($callback) {
        // Serialize membership changes, capacity checks and moderation across workers.
        $lock = 'cct_' . substr(hash('sha256', DB_NAME . $this->profiles), 0, 48);
        if ((string) $this->db->get_var($this->db->prepare('SELECT GET_LOCK(%s, 5)', $lock)) !== '1') {
            throw new RuntimeException('Community busy.');
        }
        try {
            $this->query('START TRANSACTION');
            $result = $callback();
            if (is_wp_error($result)) { $this->query('ROLLBACK'); }
            else { $this->query('COMMIT'); }
            return $result;
        } catch (Throwable $e) {
            $this->db->query('ROLLBACK');
            throw $e;
        } finally {
            $this->db->get_var($this->db->prepare('SELECT RELEASE_LOCK(%s)', $lock));
        }
    }

    public function installation($id) {
        $row = $this->db->get_row($this->db->prepare("SELECT * FROM {$this->installations} WHERE installation_id=%s", $id), ARRAY_A);
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return $row;
    }

    public function profile($id) {
        $row = $this->db->get_row($this->db->prepare("SELECT * FROM {$this->profiles} WHERE user_id=%s", $id), ARRAY_A);
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return $row;
    }

    public function save_profile($profile, $now) {
        $this->query($this->db->prepare("INSERT INTO {$this->profiles}
            (user_id,name,avatar_url,profile_url,enabled,blocked,created,last_seen) VALUES (%s,%s,%s,%s,1,0,%d,%d)
            ON DUPLICATE KEY UPDATE name=VALUES(name),avatar_url=VALUES(avatar_url),profile_url=VALUES(profile_url),last_seen=VALUES(last_seen)",
            $profile['userId'], $profile['name'], $profile['avatarUrl'], $profile['profileUrl'], $now, $now));
    }

    public function save_installation($row) {
        $this->query($this->db->prepare("INSERT INTO {$this->installations}
            (installation_id,credential_hash,user_id,state,created,last_seen,expires) VALUES (%s,%s,%s,%s,%d,%d,%d)
            ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),state=VALUES(state),last_seen=VALUES(last_seen),expires=VALUES(expires)",
            $row['installation_id'], $row['credential_hash'], $row['user_id'], $row['state'], $row['created'], $row['last_seen'], $row['expires']));
    }

    public function moderate($id, $action, $now) {
        if ($action === 'block' || $action === 'deactivate') {
            $sql = $action === 'block' ? 'enabled=0,blocked=1' : 'enabled=0';
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET $sql WHERE user_id=%s", $id));
            $this->query($this->db->prepare("UPDATE {$this->installations} SET state='inactive',expires=%d WHERE user_id=%s", $now, $id));
        } elseif ($action === 'unblock') {
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET blocked=0 WHERE user_id=%s", $id));
        } elseif ($action === 'activate') {
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET enabled=1 WHERE user_id=%s AND blocked=0", $id));
            $this->query($this->db->prepare("UPDATE {$this->installations} SET state='active',last_seen=%d,expires=%d WHERE user_id=%s", $now, $now + CC_Tools_Community::TTL, $id));
        } elseif ($action === 'enable') {
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET enabled=1 WHERE user_id=%s AND blocked=0", $id));
        }
    }

    public function directory($now) {
        $rows = $this->db->get_results($this->db->prepare("SELECT p.user_id,p.name,p.avatar_url,p.profile_url,p.patreon_wp_user_id,p.patreon_special
            FROM {$this->profiles} p WHERE p.enabled=1 AND p.blocked=0 AND EXISTS
            (SELECT 1 FROM {$this->installations} i WHERE i.user_id=p.user_id AND i.state='active' AND i.expires>%d)
            ORDER BY p.user_id ASC LIMIT 5001", $now), ARRAY_A);
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        $patreon = new CC_Tools_Patreon($this);
        return array_map(function ($p) use ($patreon) {
            return array('userId' => $p['user_id'], 'name' => $p['name'], 'avatarUrl' => $p['avatar_url'],
                'profileUrl' => $p['profile_url'], 'priority' => $patreon->summary($p)['priority'] === true);
        }, $rows);
    }

    public function expire($now) {
        $this->query($this->db->prepare("UPDATE {$this->installations} SET state='expired' WHERE state='active' AND expires<=%d", $now));
        $this->query($this->db->prepare("DELETE FROM {$this->rates} WHERE expires<%d", $now));
    }

    public function rate($ip, $route, $now) {
        // REMOTE_ADDR only; no untrusted forwarded headers, raw IPs or credentials stored.
        $bucket = hash_hmac('sha256', $ip . '|' . $route . '|' . (int) floor($now / 60), wp_salt('nonce'));
        $this->query($this->db->prepare("INSERT INTO {$this->rates} (bucket,hits,expires) VALUES (%s,1,%d)
            ON DUPLICATE KEY UPDATE hits=hits+1", $bucket, $now + 120));
        $hits = $this->db->get_var($this->db->prepare("SELECT hits FROM {$this->rates} WHERE bucket=%s", $bucket));
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return (int) $hits <= ($route === 'join' ? 20 : 120);
    }

    public function admin_rows($page) {
        $now = time();
        $sql = $this->db->prepare("SELECT p.*,COALESCE(i.installations,0) AS installations,
            COALESCE(i.active_installations,0) AS active_installations,COALESCE(i.expires,0) AS expires
            FROM {$this->profiles} p LEFT JOIN
            (SELECT user_id,COUNT(*) AS installations,SUM(state='active' AND expires>%d) AS active_installations,MAX(expires) AS expires
            FROM {$this->installations} GROUP BY user_id) i ON i.user_id=p.user_id
            ORDER BY p.created DESC,p.user_id ASC LIMIT 51 OFFSET %d", $now, ($page - 1) * 50);
        $rows = $this->db->get_results($sql, ARRAY_A);
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return $rows;
    }

    public function admin_profile_links() {
        $rows = $this->db->get_results("SELECT user_id,patreon_wp_user_id,patreon_special FROM {$this->profiles}", ARRAY_A);
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return $rows;
    }

    public function special_profile() {
        $id = $this->db->get_var("SELECT user_id FROM {$this->profiles} WHERE patreon_special='aguacatec' LIMIT 1");
        if ($this->db->last_error) { throw new RuntimeException('Community storage unavailable.'); }
        return $id === null ? '' : (string) $id;
    }

    public function link_patreon($id, $wp_user_id, $special) {
        if ($special === 'aguacatec') {
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET patreon_wp_user_id=0,patreon_special='aguacatec' WHERE user_id=%s", $id));
        } else {
            $this->query($this->db->prepare("UPDATE {$this->profiles} SET patreon_wp_user_id=%d,patreon_special=NULL WHERE user_id=%s", $wp_user_id, $id));
        }
    }
}
