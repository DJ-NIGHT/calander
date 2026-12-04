<?php
// مكتبة صغيرة لإرسال إشارة Web Push (بدون بيانات) موقّعة بمفتاح VAPID — لا تحتاج Composer.
const DATA_DIR = __DIR__ . '/data';
const SUBS_DIR = DATA_DIR . '/subs';

function b64u(string $d): string { return rtrim(strtr(base64_encode($d), '+/', '-_'), '='); }

function ensure_dirs(): void {
    foreach ([DATA_DIR, SUBS_DIR] as $d) { if (!is_dir($d)) mkdir($d, 0700, true); }
    $ht = DATA_DIR . '/.htaccess';
    if (!is_file($ht)) file_put_contents($ht, "Require all denied\nDeny from all\n");
}

function load_keys(): array {
    $f = DATA_DIR . '/vapid.json';
    if (!is_file($f)) throw new RuntimeException('شغّل generate-keys.php أولًا');
    return json_decode(file_get_contents($f), true);
}

// توقيع ECDSA يعيده OpenSSL بصيغة DER؛ JWT يحتاج r||s (64 بايت)
function der_to_raw(string $der): string {
    $off = 3;                       // 30 LL 02
    $rl = ord($der[$off++]); $r = substr($der, $off, $rl); $off += $rl;
    $off++;                         // 02
    $sl = ord($der[$off++]); $s = substr($der, $off, $sl);
    $r = ltrim($r, "\x00"); $s = ltrim($s, "\x00");
    return str_pad($r, 32, "\x00", STR_PAD_LEFT) . str_pad($s, 32, "\x00", STR_PAD_LEFT);
}

function vapid_authorization(string $endpoint, array $keys, string $subject): string {
    $u = parse_url($endpoint);
    $aud = $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    $h = b64u(json_encode(['typ' => 'JWT', 'alg' => 'ES256']));
    $c = b64u(json_encode(['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => $subject]));
    $pk = openssl_pkey_get_private($keys['privatePem']);
    openssl_sign("$h.$c", $sig, $pk, OPENSSL_ALGO_SHA256);
    return 'vapid t=' . $h . '.' . $c . '.' . b64u(der_to_raw($sig)) . ', k=' . $keys['publicKey'];
}

// يرسل إشارة فارغة (TTL ساعة، أولوية عالية). يعيد رمز HTTP.
function send_tickle(string $endpoint, array $keys): int {
    $subject = $keys['subject'] ?? 'mailto:admin@example.com';
    $ch = curl_init($endpoint);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => '',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_HTTPHEADER => [
            'Authorization: ' . vapid_authorization($endpoint, $keys, $subject),
            'TTL: 3600',
            'Urgency: high',
            'Content-Length: 0',
        ],
    ]);
    curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code;
}
