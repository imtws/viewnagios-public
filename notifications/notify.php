<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') exit(1);
date_default_timezone_set('Asia/Seoul');
require __DIR__ . '/render-telegram.php';

function escape(string $value): string {
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function nagiosValue(string $name): string {
    return trim((string) getenv('NAGIOS_' . $name));
}

function bucketLabel(int $start, int $seconds): string {
    return date('Y-m-d H:i:s', $start) . ' ~ ' . date('H:i:s', $start + $seconds) . ' KST';
}

function aggregateEvents(array $events): array {
    $lastIndex = [];
    $merged = [];
    foreach ($events as $event) {
        $key = serialize([$event['hostgroup'], $event['host'], $event['service'], $event['kind'] === 'CUSTOM' ? $event['output'] : null]);
        $index = $lastIndex[$key] ?? null;
        $event['repeat'] = 1;
        if ($index !== null && $merged[$index]['state'] === $event['state'] && $merged[$index]['kind'] === $event['kind']) {
            $event['repeat'] += $merged[$index]['repeat'];
            $merged[$index] = $event;
            continue;
        }
        $lastIndex[$key] = count($merged);
        $merged[] = $event;
    }
    return $merged;
}

function buildMessage(array $events, array $settings, int $bucket, string $kind): array {
    $group = $events[0]['hostgroup'];
    $hosts = [];
    foreach ($events as $event) {
        if ($event['hostgroup'] !== $group || $event['recipient'] !== $settings['recipient']) {
            throw new RuntimeException('A digest may contain only one hostgroup and recipient');
        }
        $hosts[$event['host']][] = $event;
    }

    // Keep the exact group key for batching; break the email pattern only in display text.
    $displayGroup = str_replace('@', "@\u{200B}", $group);
    $recovery = $kind === 'RECOVERY';
    $label = $recovery ? '복구' : ($kind === 'CUSTOM' ? '사용자 지정 알림' : '장애');
    $heading = $label . ' ' . count($events) . '건';
    $accent = $recovery ? '#059669' : ($kind === 'CUSTOM' ? '#3182f6' : '#dc2626');
    $window = bucketLabel($bucket, $settings['window_seconds']);
    $affectedHosts = [];
    $affectedServices = [];
    foreach ($events as $event) {
        if ($event['service'] === '') $affectedHosts[$event['host']] = true;
        else $affectedServices[serialize([$event['host'], $event['service']])] = true;
    }
    $summaryParts = [$heading];
    if ($affectedHosts) $summaryParts[] = '호스트 ' . count($affectedHosts) . '대';
    if ($affectedServices) $summaryParts[] = '서비스 ' . count($affectedServices) . '개';
    $summary = implode(' | ', $summaryParts);
    $representative = $events[0];
    $subjectPrefix = $settings['subject_prefix'] . " {$kind} | ";
    if ($kind === 'PROBLEM') {
        $priority = ['DOWN' => 0, 'UNREACHABLE' => 1, 'CRITICAL' => 2, 'WARNING' => 3, 'UNKNOWN' => 4];
        foreach ($events as $event) {
            if (($priority[$event['state']] ?? 5) < ($priority[$representative['state']] ?? 5)) {
                $representative = $event;
            }
        }
        $state = isset($priority[$representative['state']]) ? $representative['state'] : 'UNKNOWN';
        $subjectPrefix .= $state . ' · ';
    }
    $host = trim(preg_replace('/[\x00-\x1f\x7f]+/', ' ', $representative['host']));
    if ($kind === 'CUSTOM') $subjectPrefix .= $displayGroup . ' | ';
    $subject = $subjectPrefix . $host;
    if (count($events) > 1) $subject .= ' 외 ' . (count($events) - 1) . '건';
    $sampleNote = $settings['sample_note'] ?? '';
    $plain = [$subject, $summary, $window, $sampleNote, ''];
    $timeLabel = $recovery ? '복구 시각' : ($kind === 'CUSTOM' ? '요청 시각' : '확인 시각');
    $columns = ['호스트' => '23%', '점검 항목' => '22%', '상태' => '15%',
        ($kind === 'CUSTOM' ? '알림 메시지' : '점검 결과') => '27%', $timeLabel => '13%'];
    $groups = '<table width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border-collapse:collapse;font-size:13px;line-height:1.45"><thead><tr>';
    foreach ($columns as $column => $width) {
        $groups .= '<th scope="col" align="left" width="' . $width
            . '" style="padding:8px 6px;background:#f2f4f6;color:#4e5968;border-bottom:1px solid #e5e8eb">'
            . escape($column) . '</th>';
    }
    $groups .= '</tr></thead>';
    $hostIndex = 0;
    $cell = 'padding:8px 6px;vertical-align:top;overflow-wrap:anywhere;word-break:break-word;';
    foreach ($hosts as $host => $records) {
        $hostNumber = ++$hostIndex;
        $hostTitle = "{$hostNumber}. {$host}";
        $address = '';
        foreach (array_reverse($records) as $record) {
            $address = trim($record['host_address'] ?? '');
            if ($address !== '') break;
        }
        $plain[] = $hostTitle . ($address === '' ? '' : ' · IP ' . $address);
        $groups .= '<tbody>';
        $rowIndex = 0;
        foreach ($records as $event) {
            $number = $hostNumber . '.' . ++$rowIndex;
            $state = $kind === 'PROBLEM' ? $event['state'] : $kind;
            [$foreground, $background] = match ($state) {
                'RECOVERY' => ['#047857', '#ecfdf5'],
                'CUSTOM' => ['#1d4ed8', '#eff6ff'],
                'WARNING' => ['#92400e', '#fffbeb'],
                'UNKNOWN' => ['#6d28d9', '#f5f3ff'],
                default => ['#b91c1c', '#fef2f2'],
            };
            $target = $event['service'] === '' ? '호스트 점검' : $event['service'];
            $time = date('H:i:s', $event['event_at']);
            $detail = mb_strimwidth($event['output'], 0, 230, '…', 'UTF-8');
            if ($event['repeat'] > 1) $detail .= " (같은 상태 {$event['repeat']}회)";
            $plain[] = "  {$number} | {$target} | {$state} | {$detail} | {$time}";
            $rowStyle = $cell . ($rowIndex === count($records) ? 'border-bottom:1px solid #dce1e7;' : 'border-bottom:1px solid #eef0f3;');
            $groups .= '<tr>';
            if ($rowIndex === 1) {
                $groups .= '<th rowspan="' . count($records) . '" scope="rowgroup" align="left" style="' . $cell
                    . 'background:#f8fafc;color:#191f28;border-bottom:1px solid #dce1e7">'
                    . escape($hostTitle);
                if ($address !== '') {
                    $groups .= '<br><span style="color:#4e5968;font-size:11px;font-weight:normal">IP ' . escape($address) . '</span>';
                }
                $groups .= '</th>';
            }
            $groups .= '<td style="' . $rowStyle . '"><span style="color:#4e5968;font-size:11px">' . escape($number)
                . '</span> <strong>' . escape($target) . '</strong></td>'
                . '<td style="' . $rowStyle . '"><span style="color:' . $foreground . ';background:' . $background
                . ';font-size:11px;font-weight:bold;padding:2px 3px">' . escape($state) . '</span></td>'
                . '<td style="' . $rowStyle . 'color:#4e5968">' . nl2br(escape($detail === '' ? '—' : $detail), false) . '</td>'
                . '<td style="' . $rowStyle . 'color:#4e5968;white-space:nowrap;font-size:12px">' . escape($time) . '</td></tr>';
        }
        $groups .= '</tbody>';
        $plain[] = '';
    }
    $groups .= '</table>';

    $url = $settings['dashboard_url'];
    $link = '';
    if ($url !== '' && filter_var($url, FILTER_VALIDATE_URL) && in_array(parse_url($url, PHP_URL_SCHEME), ['https', 'http'], true)) {
        $link = '<a style="display:inline-block;padding:8px 14px;background:#3182f6;color:#fff;text-decoration:none;font-weight:bold" href="'
            . escape($url) . '">ViewNagios에서 보기</a>';
        $plain[] = $url;
    }
    $template = file_get_contents(__DIR__ . '/notification.html');
    if ($template === false) throw new RuntimeException('HTML template could not be read');
    $html = strtr($template, [
        '{{title}}' => escape($subject),
        '{{summary}}' => escape($summary),
        '{{hostgroup}}' => escape(str_contains($displayGroup, '@') ? str_replace('.', ".\u{200B}", $displayGroup) : $displayGroup),
        '{{sample_note}}' => $sampleNote === '' ? '' : '<p style="margin:8px 0 0;color:#4e5968;font-size:12px">' . escape($sampleNote) . '</p>',
        '{{accent}}' => $accent,
        '{{window}}' => escape($window),
        '{{groups}}' => $groups,
        '{{dashboard}}' => $link === '' ? '' : '<tr><td style="padding:16px 22px;border-top:1px solid #e5e8eb">' . $link . '</td></tr>',
    ]);

    $boundary = 'nagios-' . bin2hex(random_bytes(12));
    $headers = [
        'From: Nagios <' . $settings['sender'] . '>',
        'To: ' . $settings['recipient'],
        'Subject: ' . mb_encode_mimeheader($subject, 'UTF-8', 'B', "\r\n", 9),
        'Date: ' . date(DATE_RFC2822),
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="' . $boundary . '"',
    ];
    $mime = implode("\r\n", $headers) . "\r\n\r\n";
    foreach (['plain' => implode("\r\n", $plain), 'html' => $html] as $format => $body) {
        $mime .= "--{$boundary}\r\nContent-Type: text/{$format}; charset=UTF-8\r\n"
            . "Content-Transfer-Encoding: base64\r\n\r\n" . chunk_split(base64_encode($body));
    }
    return [$mime . "--{$boundary}--\r\n", $html];
}

function writeCapture(string $path, string $contents): void {
    $temporary = $path . '.tmp';
    if (file_put_contents($temporary, $contents) !== strlen($contents) || !rename($temporary, $path)) {
        throw new RuntimeException('Could not write preview');
    }
}

function submitSendmail(string $message, string $sender, string $recipient): void {
    if (!filter_var($recipient, FILTER_VALIDATE_EMAIL) || str_starts_with($recipient, '-') || str_starts_with($sender, '-')) {
        throw new RuntimeException('Invalid envelope recipient');
    }
    $process = proc_open(['/usr/bin/timeout', '25s', '/usr/sbin/sendmail', '-i', '-f', $sender, $recipient],
        [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => STDERR], $pipes);
    if (!is_resource($process)) throw new RuntimeException('Could not start Sendmail');
    $offset = 0;
    $length = strlen($message);
    while ($offset < $length) {
        $written = fwrite($pipes[0], substr($message, $offset, 16384));
        if ($written === false || $written === 0) break;
        $offset += $written;
    }
    fclose($pipes[0]);
    if (proc_close($process) !== 0 || $offset !== $length) {
        throw new RuntimeException('Sendmail submission failed; events retained');
    }
}

function submitTelegram(string $token, string $chat, string $message, ?string &$failure): bool {
    $form = http_build_query(['chat_id' => $chat, 'text' => $message, 'parse_mode' => 'HTML']);
    $context = stream_context_create(['http' => [
        'method' => 'POST',
        'header' => "Content-Type: application/x-www-form-urlencoded\r\n",
        'content' => $form,
        'ignore_errors' => true,
        'follow_location' => 0,
        'timeout' => 10,
    ]]);
    $response = @file_get_contents("https://api.telegram.org/bot{$token}/sendMessage", false, $context);
    $result = $response === false ? null : json_decode($response, true);
    if (($result['ok'] ?? false) === true) return true;
    $code = $result['error_code'] ?? null;
    $failure = is_int($code) && $code >= 400 && $code <= 599 ? "telegram_$code" : 'telegram_unavailable';
    return false;
}

function publishDeliveryStatus(PDO $db, string $dir, string $channel, ?string $recipientFilter, ?string $failure, bool $accepted): void {
    if (!is_dir($dir)) return;
    $path = "$dir/$channel.json";
    $previous = is_file($path) ? json_decode((string) file_get_contents($path), true) : [];
    $now = time();
    if ($failure === null && !$accepted && $now - ($previous['updated_at'] ?? 0) < 15) return;
    $query = $db->prepare('SELECT COUNT(*) AS pending, MIN(event_at) AS oldest_at FROM events WHERE channel = ?');
    $query->execute([$channel]);
    $queue = $query->fetch(PDO::FETCH_ASSOC);
    $status = [
        'updated_at' => $now,
        'pending' => (int) $queue['pending'],
        'oldest_at' => isset($queue['oldest_at']) ? (int) $queue['oldest_at'] : null,
        'last_success_at' => $accepted ? $now : ($previous['last_success_at'] ?? null),
        'last_failure_at' => $failure !== null ? $now : ($previous['last_failure_at'] ?? null),
        'failure' => $failure ?? ($accepted ? null : ($previous['failure'] ?? null)),
        'recipient_filter' => $recipientFilter !== null,
    ];
    $tmp = tempnam($dir, ".$channel-");
    if ($tmp === false) return;
    try {
        if (file_put_contents($tmp, json_encode($status, JSON_THROW_ON_ERROR)) !== false && chmod($tmp, 0644)) {
            rename($tmp, $path);
        }
    } finally {
        if (is_file($tmp)) unlink($tmp);
    }
}

umask(0077);
$settings = json_decode(file_get_contents(__DIR__ . '/settings.json'), true, 512, JSON_THROW_ON_ERROR);
$seconds = $settings['window_seconds'];
if (!is_int($seconds) || $seconds < 1 || !filter_var($settings['sender'], FILTER_VALIDATE_EMAIL)) {
    throw new RuntimeException('Invalid notification settings');
}
$stateDir = $settings['state_dir'];
$mode = $argv[1] ?? '';
$captureChannel = ['capture-email' => 'email', 'capture-telegram' => 'telegram'][$mode] ?? null;
if ($captureChannel !== null) $mode = 'capture';

if (!in_array($mode, ['enqueue', 'capture', 'send-email', 'send-telegram'], true)) {
    throw new RuntimeException('Use enqueue, capture, send-email, or send-telegram');
}
$db = new PDO('sqlite:' . $stateDir . '/queue.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('PRAGMA busy_timeout = 5000');
$db->exec('CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, channel TEXT NOT NULL, recipient TEXT NOT NULL, bucket INTEGER NOT NULL,
    hostgroup TEXT NOT NULL, host TEXT NOT NULL, service TEXT NOT NULL,
    state TEXT NOT NULL, kind TEXT NOT NULL, output TEXT NOT NULL, event_at INTEGER NOT NULL,
    host_address TEXT NOT NULL DEFAULT "",
    group_alias TEXT NOT NULL DEFAULT "", checked_at INTEGER
)');
$db->exec('CREATE INDEX IF NOT EXISTS events_bucket ON events(bucket, id)');
$eventColumns = [
    'host_address' => "TEXT NOT NULL DEFAULT ''",
    'group_alias' => "TEXT NOT NULL DEFAULT ''",
    'checked_at' => 'INTEGER',
];
$existingColumns = $db->query('PRAGMA table_info(events)')->fetchAll(PDO::FETCH_COLUMN, 1);
if (array_diff(array_keys($eventColumns), $existingColumns)) {
    $db->exec('BEGIN IMMEDIATE');
    try {
        $existingColumns = $db->query('PRAGMA table_info(events)')->fetchAll(PDO::FETCH_COLUMN, 1);
        foreach (array_diff_key($eventColumns, array_flip($existingColumns)) as $column => $definition) {
            $db->exec("ALTER TABLE events ADD COLUMN {$column} {$definition}");
        }
        $db->exec('COMMIT');
    } catch (Throwable $error) {
        $db->exec('ROLLBACK');
        throw $error;
    }
}

if ($mode === 'enqueue') {
    $channel = $argv[2] ?? '';
    $type = $argv[3] ?? '';
    if (!in_array($channel, ['email', 'telegram'], true) || !in_array($type, ['host', 'service'], true)) {
        throw new RuntimeException('Channel and target type are required');
    }
    $kind = nagiosValue('NOTIFICATIONTYPE');
    if (!in_array($kind, ['PROBLEM', 'RECOVERY', 'CUSTOM'], true)) exit(0);
    $recipient = $channel === 'email' ? nagiosValue('CONTACTEMAIL') : nagiosValue('CONTACTNAME');
    if ($channel === 'email' && !filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
        throw new RuntimeException('Invalid contact email');
    }
    $host = nagiosValue('HOSTNAME');
    $service = $type === 'service' ? nagiosValue('SERVICEDESC') : '';
    if ($recipient === '' || $host === '' || ($type === 'service' && $service === '')) {
        throw new RuntimeException('Missing Nagios notification macros');
    }
    $groups = array_values(array_unique(array_filter(array_map('trim', explode(',', nagiosValue('HOSTGROUPNAMES'))))));
    $primary = nagiosValue('HOSTGROUPNAME');
    if (!$groups && $primary !== '') $groups = [$primary];
    $mapped = $settings['customer_group_by_host'][$host] ?? '';
    $group = $mapped !== '' && in_array($mapped, $groups, true) ? $mapped : (count($groups) === 1 ? $groups[0] : '');
    if ($group === '') throw new RuntimeException('A unique customer hostgroup is required');
    $prefix = $type === 'host' ? 'HOST' : 'SERVICE';
    $output = implode("\n", array_filter([nagiosValue($prefix . 'OUTPUT'), nagiosValue('LONG' . $prefix . 'OUTPUT')], 'strlen'));
    if ($kind === 'CUSTOM') {
        $output = nagiosValue('NOTIFICATIONCOMMENT');
        $author = nagiosValue('NOTIFICATIONAUTHOR');
        if ($author !== '') $output .= ' — ' . $author;
    }
    $now = time();
    $alias = $group === $primary ? nagiosValue('HOSTGROUPALIAS') : '';
    $timestampMacro = $kind === 'CUSTOM' ? 'TIMET' : 'LAST' . $prefix . 'CHECK';
    $checkedAt = filter_var(nagiosValue($timestampMacro), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    $insert = $db->prepare('INSERT INTO events (channel, recipient, bucket, hostgroup, host, service, state, kind, output, event_at, host_address, group_alias, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $insert->execute([$channel, $recipient, intdiv($now, $seconds) * $seconds, $group, $host, $service, nagiosValue($prefix . 'STATE'), $kind, $output, $now, nagiosValue('HOSTADDRESS'), $alias, $checkedAt === false ? null : $checkedAt]);
    exit(0);
}

$channelFilter = ['send-email' => 'email', 'send-telegram' => 'telegram'][$mode] ?? $captureChannel;
$lock = fopen($stateDir . '/capture.lock', 'c');
if (!$lock) throw new RuntimeException('Could not open queue lock');
if (!flock($lock, ($channelFilter === null ? LOCK_EX : LOCK_SH) | LOCK_NB)) exit(0);
if ($channelFilter !== null) {
    $channelLock = fopen($stateDir . '/' . $channelFilter . '.lock', 'c');
    if (!$channelLock) throw new RuntimeException('Could not open channel lock');
    if (!flock($channelLock, LOCK_EX | LOCK_NB)) exit(0);
}
$deliveryChannel = ['send-email' => 'email', 'send-telegram' => 'telegram'][$mode] ?? null;
$deliveryStatusDir = $settings['delivery_status_dir'] ?? '/var/lib/viewnagios-notifications';
$accepted = false;
$failure = null;
$now = time();
$closedBucket = intdiv($now, $seconds) * $seconds;
$params = [$closedBucket];
$sql = 'SELECT * FROM events WHERE bucket < ?';
if ($channelFilter !== null) {
    $sql .= ' AND channel = ?';
    $params[] = $channelFilter;
}
if ($mode === 'send-email') {
    if (isset($argv[2])) {
        if (!filter_var($argv[2], FILTER_VALIDATE_EMAIL)) throw new RuntimeException('Invalid test recipient');
        $sql .= ' AND recipient = ?';
        $params[] = $argv[2];
    }
}
if ($mode === 'send-telegram') {
    $telegram = json_decode(file_get_contents(__DIR__ . '/telegram-settings.json'), true, 512, JSON_THROW_ON_ERROR);
    $chat = $telegram['chat_id'] ?? '';
    $token = trim((string)file_get_contents(__DIR__ . '/telegram-bot.token'));
    if (!is_string($chat) || !preg_match('/^-?[0-9]+$/D', $chat)
        || !preg_match('/^[0-9]+:[A-Za-z0-9_-]+$/D', $token)
        || !in_array('https', stream_get_wrappers(), true)) {
        publishDeliveryStatus($db, $deliveryStatusDir, 'telegram', null, 'telegram_config', false);
        throw new RuntimeException('Invalid Telegram configuration or HTTPS unavailable');
    }
}

$query = $db->prepare($sql . ' ORDER BY bucket, id');
$query->execute($params);
$batches = [];
foreach ($query as $event) {
    $batches[$event['bucket']][$event['channel']][$event['recipient']][$event['hostgroup']][$event['kind']][] = $event;
}
$query->closeCursor();
$delete = $db->prepare('DELETE FROM events WHERE bucket = ? AND channel = ? AND recipient = ? AND hostgroup = ? AND kind = ? AND id <= ?');
$template = in_array($mode, ['capture', 'send-telegram'], true) ? file_get_contents(__DIR__ . '/notification.telegram.html') : '';
if ($template === false) throw new RuntimeException('Could not read Telegram template');
$failures = 0;
foreach ($batches as $bucket => $channels) {
    foreach ($channels as $channel => $recipients) {
        foreach ($recipients as $recipient => $groups) {
            foreach ($groups as $group => $kinds) {
                foreach ($kinds as $kind => $events) {
                    $events = aggregateEvents($events);
                    $key = hash('sha256', serialize([(string)$recipient, (string)$group]));
                    $path = $stateDir . '/outbox/' . $bucket . '-' . $channel . '-' . $key . '-' . strtolower($kind);
                    if ($mode === 'capture') $path .= '-' . bin2hex(random_bytes(6));
                    if ($mode === 'send-email') {
                        [$message] = buildMessage($events, ['recipient' => (string)$recipient] + $settings, $bucket, $kind);
                        try {
                            submitSendmail($message, $settings['sender'], (string)$recipient);
                            $accepted = true;
                        } catch (RuntimeException $error) {
                            $failure = 'sendmail_failed';
                            fwrite(STDERR, $error->getMessage() . ' (bucket ' . $bucket . ', batch ' . $key . ')' . PHP_EOL);
                            $failures++;
                            continue;
                        }
                    } elseif ($channel === 'email') {
                        [$message, $html] = buildMessage($events, ['recipient' => (string)$recipient] + $settings, $bucket, $kind);
                        writeCapture($path . '.eml', $message);
                        writeCapture($path . '.html', $html);
                    } else {
                        $messages = renderTelegram(['kind' => $kind, 'hostgroup' => (string)$group, 'events' => $events,
                            'window' => bucketLabel($bucket, $seconds)], $template);
                        if ($mode === 'send-telegram') {
                            $maxId = max(array_column($events, 'id'));
                            foreach ($messages as $index => $message) {
                                $marker = $path . '-' . $maxId . '-' . $index . '.telegram-sent';
                                if (is_file($marker)) continue;
                                if (!submitTelegram($token, $chat, $message, $telegramFailure)) {
                                    $failure = $telegramFailure;
                                    fwrite(STDERR, "Telegram submission failed (bucket {$bucket}, batch {$key})\n");
                                    $failures++;
                                    continue 2;
                                }
                                $accepted = true;
                                writeCapture($marker, "accepted\n");
                            }
                        } else {
                            writeCapture($path . '.json', json_encode($messages, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
                        }
                    }
                    $delete->execute([$bucket, $channel, $recipient, $group, $kind, max(array_column($events, 'id'))]);
                    if ($mode === 'send-telegram') {
                        foreach (array_keys($messages) as $index) {
                            @unlink($path . '-' . $maxId . '-' . $index . '.telegram-sent');
                        }
                    }
                }
            }
        }
    }
}

if ($deliveryChannel !== null) {
    try {
        publishDeliveryStatus($db, $deliveryStatusDir, $deliveryChannel,
            $deliveryChannel === 'email' ? ($argv[2] ?? null) : null, $failure, $accepted);
    } catch (Throwable $error) {
        fwrite(STDERR, "Delivery status could not be recorded\n");
    }
}
exit($failures > 0 ? 1 : 0);
