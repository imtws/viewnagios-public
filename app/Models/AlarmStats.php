<?php

class AlarmStats {
    public function __construct(private string $config = '/etc/nagios/nagios.cfg') {}

    public static function range(string $period, string $from, string $to, int $now): array {
        $zone = new DateTimeZone('Asia/Seoul');
        $today = (new DateTimeImmutable('@' . $now))->setTimezone($zone)->setTime(0, 0);
        $days = ['today' => 1, '7d' => 7, '30d' => 30];
        if (isset($days[$period])) {
            return [$today->modify('-' . ($days[$period] - 1) . ' days')->getTimestamp(), $now];
        }
        if ($period !== 'custom') throw new InvalidArgumentException('올바른 기간을 선택하세요.');
        $start = DateTimeImmutable::createFromFormat('!Y-m-d', $from, $zone);
        $end = DateTimeImmutable::createFromFormat('!Y-m-d', $to, $zone);
        if (!$start || !$end || $start->format('Y-m-d') !== $from || $end->format('Y-m-d') !== $to
            || $start > $end || $end > $today || $start < $today->modify('-90 days') || $start->diff($end)->days >= 31) {
            throw new InvalidArgumentException('최근 90일 이내에서 최대 31일을 선택하세요.');
        }
        return [$start->getTimestamp(), min($now, $end->modify('+1 day')->getTimestamp() - 1)];
    }

    public function report(int $start, int $end, int $top): array {
        $settings = ['log_file' => '/var/log/nagios/nagios.log', 'log_archive_path' => '/var/log/nagios/archives'];
        foreach (@file($this->config, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
            if (preg_match('/^\s*(log_file|log_archive_path|log_rotation_method|log_notifications)\s*=\s*(.+?)\s*$/', $line, $m)) {
                $settings[$m[1]] = $m[2];
            }
        }
        $warnings = [];
        if (($settings['log_notifications'] ?? '1') === '0') $warnings[] = '현재 Nagios의 알림 로그 기록이 꺼져 있습니다.';
        $files = [];
        $archive = @scandir($settings['log_archive_path']);
        if ($archive === false) {
            $warnings[] = '보관 로그를 읽을 수 없습니다. 이전 날짜 집계가 누락될 수 있습니다.';
        } else {
            foreach ($archive as $name) {
                if (!preg_match('/^nagios-(\d{2})-(\d{2})-(\d{4})-\d{2}\.log$/D', $name, $m)) continue;
                if (($settings['log_rotation_method'] ?? '') === 'd') {
                    // Daily archives are named for rotation time. Include both boundary days.
                    $rotation = DateTimeImmutable::createFromFormat('!Y-m-d', "$m[3]-$m[1]-$m[2]", new DateTimeZone(date_default_timezone_get()));
                    if ($rotation && ($rotation->getTimestamp() < $start - 86400 || $rotation->getTimestamp() > $end + 172800)) continue;
                }
                $files[] = $settings['log_archive_path'] . '/' . $name;
            }
        }
        $files[] = $settings['log_file'];
        $rows = [];
        $unreadable = 0;
        $read = 0;
        foreach (array_unique($files) as $file) {
            $stream = @fopen($file, 'rb');
            if (!$stream) { $unreadable++; continue; }
            $read++;
            try {
                while (($line = fgets($stream)) !== false) {
                    if (!preg_match('/^\[(\d+)\]\s+(HOST|SERVICE) NOTIFICATION:\s*(.*)$/D', rtrim($line, "\r\n"), $m)) continue;
                    $timestamp = (int)$m[1];
                    if ($timestamp < $start || $timestamp > $end) continue;
                    $serviceEvent = $m[2] === 'SERVICE';
                    $parts = explode(';', $m[3], $serviceEvent ? 6 : 5);
                    if (count($parts) !== ($serviceEvent ? 6 : 5)) continue;
                    $host = $parts[1];
                    $service = $serviceEvent ? $parts[2] : '';
                    $state = trim($parts[$serviceEvent ? 3 : 2]);
                    if (!in_array($state, $serviceEvent ? ['CRITICAL', 'WARNING', 'UNKNOWN', 'OK'] : ['DOWN', 'UNREACHABLE', 'UP'], true)) continue;
                    $rows[] = [$timestamp, $host, $service, $state];
                }
            } finally {
                fclose($stream);
            }
        }
        if ($unreadable) $warnings[] = "읽지 못한 Nagios 로그 파일 {$unreadable}개가 있습니다.";
        if (!$read) $warnings[] = '읽을 수 있는 로그가 없어 집계를 표시할 수 없습니다.';
        return self::summarize($rows, $start, $end, $top) + ['warnings' => $warnings, 'available' => $read > 0];
    }

    public static function summarize(array $rows, int $start, int $end, int $top): array {
        usort($rows, static fn($a, $b) => $a[0] <=> $b[0]);
        $zone = new DateTimeZone('Asia/Seoul');
        $daily = [];
        for ($date = (new DateTimeImmutable('@' . $start))->setTimezone($zone); $date->getTimestamp() <= $end; $date = $date->modify('+1 day')) {
            $daily[$date->format('Y-m-d')] = 0;
        }
        $hourly = array_fill(0, 24, 0);
        $targets = $hosts = $last = $open = [];
        $alarms = $recoveries = $incidents = 0;
        foreach ($rows as [$ts, $host, $service, $state]) {
            $key = $host . "\0" . $service;
            if (isset($last[$key]) && $last[$key][1] === $state && $ts - $last[$key][0] <= 5) continue;
            $last[$key] = [$ts, $state];
            if ($state === 'UP' || $state === 'OK') {
                $recoveries++;
                if (isset($open[$key])) {
                    $targets[$key]['duration'] += $ts - $open[$key];
                    unset($open[$key]);
                }
                continue;
            }
            $alarms++;
            $date = (new DateTimeImmutable('@' . $ts))->setTimezone($zone);
            $daily[$date->format('Y-m-d')]++;
            $hourly[(int)$date->format('G')]++;
            $targets[$key] ??= ['host' => $host, 'service' => $service, 'total' => 0,
                'incidents' => 0, 'duration' => 0, 'ongoing' => false, 'last_ts' => 0, 'kinds' => []];
            $targets[$key]['total']++;
            $targets[$key]['last_ts'] = $ts;
            $targets[$key]['kinds'][$state] = ($targets[$key]['kinds'][$state] ?? 0) + 1;
            if (!isset($open[$key])) {
                $open[$key] = $ts;
                $targets[$key]['incidents']++;
                $incidents++;
            }
        }
        foreach ($open as $key => $ts) {
            $targets[$key]['duration'] += $end - $ts;
            $targets[$key]['ongoing'] = true;
        }
        $services = [];
        foreach ($targets as $row) {
            $host = $row['host'];
            $hosts[$host] ??= ['host' => $host, 'total' => 0, 'incidents' => 0, 'duration' => 0,
                'last_ts' => 0, 'host_alarms' => 0, 'service_alarms' => 0, 'ongoing' => false];
            foreach (['total', 'incidents', 'duration'] as $field) $hosts[$host][$field] += $row[$field];
            $hosts[$host]['last_ts'] = max($hosts[$host]['last_ts'], $row['last_ts']);
            $hosts[$host]['ongoing'] = $hosts[$host]['ongoing'] || $row['ongoing'];
            $hosts[$host][$row['service'] === '' ? 'host_alarms' : 'service_alarms'] += $row['total'];
            if ($row['service'] !== '') $services[] = $row;
        }
        $rank = static function (array $items) use ($top): array {
            usort($items, static fn($a, $b) => [$b['total'], $b['last_ts']] <=> [$a['total'], $a['last_ts']]);
            return array_slice($items, 0, $top);
        };
        return ['range' => [$start, $end], 'alarms' => $alarms, 'incidents' => $incidents,
            'recoveries' => $recoveries, 'daily' => $daily, 'hourly' => $hourly,
            'top_hosts' => $rank($hosts), 'top_services' => $rank($services)];
    }
}
