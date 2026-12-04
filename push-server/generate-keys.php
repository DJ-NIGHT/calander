<?php
// شغّله مرة واحدة فقط:  php generate-keys.php  mailto:you@example.com
// (أو افتحه من المتصفح مرة واحدة ثم احذفه من الخادم)
require __DIR__ . '/lib.php';
ensure_dirs();
if (is_file(DATA_DIR . '/vapid.json')) { exit("المفاتيح موجودة مسبقًا. احذف data/vapid.json لإنشاء مفاتيح جديدة (وسيلزم إعادة الاشتراك).\n"); }

$subject = $argv[1] ?? ($_GET['subject'] ?? 'mailto:admin@example.com');
$k = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
openssl_pkey_export($k, $pem);
$d = openssl_pkey_get_details($k);
$pub = "\x04" . str_pad($d['ec']['x'], 32, "\x00", STR_PAD_LEFT) . str_pad($d['ec']['y'], 32, "\x00", STR_PAD_LEFT);
$keys = ['publicKey' => b64u($pub), 'privatePem' => $pem, 'subject' => $subject, 'cronKey' => bin2hex(random_bytes(16))];
file_put_contents(DATA_DIR . '/vapid.json', json_encode($keys));
chmod(DATA_DIR . '/vapid.json', 0600);
// ملف يقرؤه التطبيق ليعرف أن الخادم مفعّل
file_put_contents(dirname(__DIR__) . '/push-config.json', json_encode(['publicKey' => $keys['publicKey'], 'api' => './push-server/api.php']));
echo "تم.\nمفتاح الكرون (للاستدعاء عبر الرابط): {$keys['cronKey']}\n";
