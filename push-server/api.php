<?php
// يستقبل اشتراك الجهاز وقائمة المواعيد القادمة (المعرّف ووقت الاستحقاق فقط — بلا أسماء).
require __DIR__ . '/lib.php';
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo '{"ok":false}'; exit; }
$raw = file_get_contents('php://input', false, null, 0, 65536);
$in = json_decode($raw, true);
$endpoint = $in['subscription']['endpoint'] ?? '';
if (!is_array($in) || !preg_match('#^https://[^\s]{10,1000}$#', $endpoint)) { http_response_code(400); echo '{"ok":false}'; exit; }
ensure_dirs();
$file = SUBS_DIR . '/' . sha1($endpoint) . '.json';
$old = is_file($file) ? json_decode(file_get_contents($file), true) : null;
$sentKeys = [];
foreach (($old['alarms'] ?? []) as $a) { if (!empty($a['sent'])) $sentKeys[$a['id'] . '|' . $a['targetMs']] = true; }
$alarms = [];
foreach (array_slice($in['alarms'] ?? [], 0, 300) as $a) {
    if (!isset($a['id'], $a['targetMs']) || !is_numeric($a['targetMs'])) continue;
    $id = substr(preg_replace('/[^-a-zA-Z0-9_]/', '', (string) $a['id']), 0, 100);
    $t = (int) $a['targetMs'];
    $alarms[] = ['id' => $id, 'targetMs' => $t, 'sent' => isset($sentKeys[$id . '|' . $t])];
}
if (!$alarms) { if (is_file($file)) unlink($file); echo '{"ok":true}'; exit; }
file_put_contents($file, json_encode(['endpoint' => $endpoint, 'alarms' => $alarms, 'updated' => time()]), LOCK_EX);
echo '{"ok":true}';
