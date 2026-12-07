<?php
declare(strict_types=1);

function tgEscape(string $text): string {
    return htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function tgLength(string $text): int {
    $plain = html_entity_decode(strip_tags($text), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return strlen(mb_convert_encoding($plain, 'UTF-16LE', 'UTF-8')) / 2;
}

function renderTelegram(array $digest, string $template): array {
    $kind = $digest['kind'];
    if (!in_array($kind, ['PROBLEM', 'RECOVERY', 'CUSTOM'], true)) throw new InvalidArgumentException('Unknown notification type');
    $group = $digest['hostgroup'];
    $hosts = $stateCounts = [];
    $alias = '';
    foreach ($digest['events'] as $event) {
        if ($event['hostgroup'] !== $group || $event['kind'] !== $kind) {
            throw new InvalidArgumentException('Only one hostgroup and notification type per digest');
        }
        if ($alias === '') $alias = trim($event['group_alias'] ?? '');
        $host = $event['host'];
        $hosts[$host][] = $event;
        $state = $event['state'];
        $stateCounts[$state] = ($stateCounts[$state] ?? 0) + 1;
    }
    if (!$hosts) throw new InvalidArgumentException('No events');
    $label = $kind === 'PROBLEM' ? '장애' : ($kind === 'RECOVERY' ? '복구' : '사용자 지정 알림');
    $summary = $label . ' ' . count($digest['events']) . '건 │ 영향 서버 ' . count($hosts) . '대';
    if ($kind === 'PROBLEM') {
        $severe = [];
        foreach (['DOWN', 'UNREACHABLE', 'CRITICAL'] as $state) {
            if (!empty($stateCounts[$state])) $severe[] = $state . ' ' . $stateCounts[$state];
        }
        $statusLines = [];
        if ($severe) $statusLines[] = '🔴 ' . implode(' · ', $severe);
        $other = [];
        if (!empty($stateCounts['WARNING'])) $other[] = '🟠 WARNING ' . $stateCounts['WARNING'];
        if (!empty($stateCounts['UNKNOWN'])) $other[] = '⚪ UNKNOWN ' . $stateCounts['UNKNOWN'];
        if ($other) $statusLines[] = implode(' · ', $other);
        if ($statusLines) $summary .= "\n\n" . implode("\n", $statusLines);
    }
    $fields = [
        '{{heading}}' => match ($kind) {
            'RECOVERY' => '[Nagios] ✅ Recovery',
            'CUSTOM' => '[Nagios] 🔔 Custom',
            default => '[Nagios] ❌ Problem',
        },
        '{{company}}' => $alias !== '' && $alias !== $group
            ? '<b>업체명</b> : ' . tgEscape(mb_substr($alias, 0, 160)) . "\n" : '',
        '{{group}}' => tgEscape(str_replace('@', "@\u{200B}", mb_substr($group, 0, 160))),
        '{{summary}}' => tgEscape($summary),
    ];
    $separator = "\n\n━━━━━━━━━━━━━━━━\n\n";
    $chunks = [];
    $lines = '';
    foreach ($hosts as $host => $records) {
        $hostHeader = '<b>서버명</b> : <b>' . tgEscape(mb_substr((string) $host, 0, 130)) . '</b>';
        foreach (array_reverse($records) as $record) {
            $address = trim($record['host_address'] ?? '');
            if ($address === '') continue;
            $hostHeader .= ' │ <b>IP</b> : <code>' . tgEscape(mb_substr($address, 0, 128)) . '</code>';
            break;
        }
        foreach ($records as $index => $event) {
            $status = $kind === 'PROBLEM' ? $event['state'] : $kind;
            $target = $event['service'] !== '' ? '서비스 · ' . mb_substr($event['service'], 0, 130) : '호스트 점검';
            $output = mb_strimwidth(trim(preg_replace('/\s+/u', ' ', $event['output']) ?? ''), 0, 190, '…', 'UTF-8');
            $icon = match ($status) {
                'CRITICAL', 'DOWN', 'UNREACHABLE' => '🔴',
                'WARNING' => '🟠',
                'RECOVERY' => '🟢',
                default => '⚪',
            };
            $heading = $kind === 'CUSTOM'
                ? '<b>' . tgEscape($target) . '</b>'
                : $icon . ' <b>' . tgEscape($status) . '</b> · ' . tgEscape($target);
            $messageLabel = $kind === 'CUSTOM' ? '<b>알림 메시지</b> ' : '';
            $entry = "\n\n" . $heading . "\n└ " . $messageLabel . tgEscape($output === '' ? '—' : $output);
            if (!empty($event['checked_at'])) {
                $time = (new DateTimeImmutable('@' . (int)$event['checked_at']))->setTimezone(new DateTimeZone('Asia/Seoul'));
                $timeLabel = $kind === 'CUSTOM' ? '요청 시각' : '점검 시각';
                $entry .= "\n└ " . $timeLabel . ' <code>' . $time->format('Y-m-d H:i:s') . ' KST</code>';
            }
            $start = $index === 0 ? ($lines === '' ? '' : $separator) . $hostHeader : '';
            $next = $lines . $start . $entry;
            if ($lines !== '' && tgLength(strtr($template, $fields + ['{{items}}' => $next])) > 3900) {
                $chunks[] = $lines;
                $next = $hostHeader . $entry;
            }
            $lines = $next;
        }
    }
    $chunks[] = $lines;
    $total = count($chunks);
    return array_map(static function (string $items, int $index) use ($template, $fields, $total): string {
        $withPage = $fields;
        if ($total > 1) $withPage['{{heading}}'] .= ' (' . ($index + 1) . '/' . $total . ')';
        $text = trim(strtr($template, $withPage + ['{{items}}' => $items]));
        if (tgLength($text) > 4096) throw new RuntimeException('Message exceeds Telegram limit');
        return $text;
    }, $chunks, array_keys($chunks));
}

