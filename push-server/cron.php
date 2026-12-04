<?php
// يُشغَّل كل دقيقة من الكرون:   * * * * *  php /المسار/push-server/cron.php
// أو عبر رابط:  https://موقعك/push-server/cron.php?key=مفتاح_الكرون
require __DIR__ . '/lib.php';
ensure_dirs();
$keys = load_keys();
if (PHP_SAPI !== 'cli' && !hash_equals($keys['cronKey'], (string) ($_GET['key'] ?? ''))) { http_response_code(403); exit('forbidden'); }

$nowMs = (int) (microtime(true) * 1000);
$windowMs = 6 * 3600 * 1000;      // لا نرسل لموعد فات عليه أكثر من 6 ساعات
$sent = 0;
foreach (glob(SUBS_DIR . '/*.json') ?: [] as $f) {
    $sub = json_decode(file_get_contents($f), true);
    if (!$sub || empty($sub['endpoint'])) { unlink($f); continue; }
    $dirty = false; $drop = false;
    foreach ($sub['alarms'] as &$a) {
        if ($a['sent'] || $a['targetMs'] > $nowMs) continue;
        if ($a['targetMs'] < $nowMs - $windowMs) { $a['sent'] = true; $dirty = true; continue; }
        $code = send_tickle($sub['endpoint'], $keys);
        if ($code >= 200 && $code < 300) { $a['sent'] = true; $dirty = true; $sent++; }
        elseif ($code === 404 || $code === 410) { $drop = true; break; }   // الاشتراك لم يعد صالحًا
    }
    unset($a);
    if ($drop) { unlink($f); continue; }
    // تنظيف المواعيد القديمة جدًا
    $sub['alarms'] = array_values(array_filter($sub['alarms'], fn($a) => $a['targetMs'] > $nowMs - 2 * 86400000));
    if (!$sub['alarms']) { unlink($f); continue; }
    if ($dirty) file_put_contents($f, json_encode($sub), LOCK_EX);
}
echo "sent=$sent\n";
