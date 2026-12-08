<?php

class NagiosLog {
    private string $logFile;

    public function __construct(string $logFile = '/var/log/nagios/nagios.log', private string $config = '/etc/nagios/nagios.cfg') {
        $this->logFile = $logFile;
    }

    /**
     * Get recent parsed log entries with filtering and pagination
     */
    public function getLogs(array $filter = [], int $limit = 100, int $page = 1): array {
        $warnings = [];
        $lines = isset($filter['start'], $filter['end'])
            ? $this->readRangeLines($filter['start'], $filter['end'], $warnings)
            : (is_readable($this->logFile) ? $this->readTailLines(3000) : []);
        $parsed = [];
        $total = 0;
        $offset = ($page - 1) * $limit;
        $keep = $offset + $limit;
        $newestFirst = static fn($a, $b) => $b['timestamp'] <=> $a['timestamp'];
        $cutoff = null;

        $typeFilter = $filter['type'] ?? 'all';
        $stateFilter = $filter['state'] ?? 'all';
        $search = mb_strtolower(trim($filter['search'] ?? ''));

        foreach ($lines as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] !== '[') continue;

            $pos = strpos($line, ']');
            if ($pos === false) continue;

            $ts = (int)substr($line, 1, $pos - 1);
            $rest = trim(substr($line, $pos + 1));

            $entry = [
                'timestamp' => $ts,
                'datetime' => date('Y-m-d H:i:s', $ts),
                'raw' => $line,
                'type' => 'INFO',
                'host' => '',
                'service' => '',
                'state' => '',
                'state_type' => '',
                'message' => $rest
            ];

            if (str_starts_with($rest, 'SERVICE ALERT:')) {
                $entry['type'] = 'SERVICE_ALERT';
                $parts = explode(';', substr($rest, 15));
                $entry['host'] = $parts[0] ?? '';
                $entry['service'] = $parts[1] ?? '';
                $entry['state'] = $parts[2] ?? '';
                $entry['state_type'] = $parts[3] ?? '';
                $entry['attempt'] = $parts[4] ?? '';
                $entry['message'] = $parts[5] ?? '';
            } elseif (str_starts_with($rest, 'HOST ALERT:')) {
                $entry['type'] = 'HOST_ALERT';
                $parts = explode(';', substr($rest, 12));
                $entry['host'] = $parts[0] ?? '';
                $entry['state'] = $parts[1] ?? '';
                $entry['state_type'] = $parts[2] ?? '';
                $entry['attempt'] = $parts[3] ?? '';
                $entry['message'] = $parts[4] ?? '';
            } elseif (str_starts_with($rest, 'SERVICE NOTIFICATION:') || str_starts_with($rest, 'HOST NOTIFICATION:')) {
                $entry['type'] = 'NOTIFICATION';
                $colon = strpos($rest, ':');
                $parts = explode(';', substr($rest, $colon + 1));
                $entry['contact'] = $parts[0] ?? '';
                $entry['host'] = $parts[1] ?? '';
                if (count($parts) >= 6) {
                    $entry['service'] = $parts[2] ?? '';
                    $entry['state'] = $parts[3] ?? '';
                    $entry['command'] = $parts[4] ?? '';
                    $entry['message'] = $parts[5] ?? '';
                } else {
                    $entry['state'] = $parts[2] ?? '';
                    $entry['command'] = $parts[3] ?? '';
                    $entry['message'] = $parts[4] ?? '';
                }
            } elseif (preg_match('/^EXTERNAL COMMAND:\s*((?:SCHEDULE_(?:HOST|SVC|HOST_SVC|HOSTGROUP_HOST|HOSTGROUP_SVC|AND_PROPAGATE_HOST|AND_PROPAGATE_TRIGGERED_HOST)_DOWNTIME|DEL_(?:HOST|SVC)_DOWNTIME));(.*)$/D', $rest, $command)) {
                $entry['type'] = 'DOWNTIME_ALERT';
                $deleted = str_starts_with($command[1], 'DEL_');
                $entry['state'] = $deleted ? '해제 요청' : '예약 요청';
                $args = explode(';', $command[2], 3);
                if (!$deleted) {
                    $entry['host'] = $args[0];
                    if ($command[1] === 'SCHEDULE_SVC_DOWNTIME') $entry['service'] = $args[1] ?? '';
                }
            } elseif (str_starts_with($rest, 'SERVICE DOWNTIME ALERT:') || str_starts_with($rest, 'HOST DOWNTIME ALERT:')) {
                $entry['type'] = 'DOWNTIME_ALERT';
                $service = str_starts_with($rest, 'SERVICE');
                $parts = explode(';', trim(substr($rest, strpos($rest, ':') + 1)), $service ? 4 : 3);
                $entry['host'] = $parts[0] ?? '';
                $entry['service'] = $service ? ($parts[1] ?? '') : '';
                $entry['state'] = $parts[$service ? 2 : 1] ?? '';
                $entry['message'] = $parts[$service ? 3 : 2] ?? '';
            } elseif (str_starts_with($rest, 'SERVICE FLAPPING ALERT:')) {
                $entry['type'] = 'FLAPPING';
                $parts = explode(';', substr($rest, 23));
                $entry['host'] = $parts[0] ?? '';
                $entry['service'] = $parts[1] ?? '';
                $entry['state'] = $parts[2] ?? 'FLAPPING';
                $entry['is_flapping'] = true;
                $entry['flapping_action'] = $parts[2] ?? '';
                $entry['flapping_detail'] = trim($parts[3] ?? '');
                $entry['message'] = $entry['flapping_detail'] ?: $rest;
            } elseif (str_starts_with($rest, 'HOST FLAPPING ALERT:')) {
                $entry['type'] = 'FLAPPING';
                $parts = explode(';', substr($rest, 20));
                $entry['host'] = $parts[0] ?? '';
                $entry['service'] = '';
                $entry['state'] = $parts[1] ?? 'FLAPPING';
                $entry['is_flapping'] = true;
                $entry['flapping_action'] = $parts[1] ?? '';
                $entry['flapping_detail'] = trim($parts[2] ?? '');
                $entry['message'] = $entry['flapping_detail'] ?: $rest;
            } elseif (str_starts_with($rest, 'Warning:')) {
                $entry['type'] = 'WARNING';
                $entry['state'] = 'WARNING';
            }

            if (mb_stripos($rest, 'flapping') !== false) {
                $entry['is_flapping'] = true;
            }

            // Filtering
            if ($typeFilter !== 'all' && $entry['type'] !== $typeFilter) {
                continue;
            }

            if ($stateFilter !== 'all') {
                if (strcasecmp($entry['state'], $stateFilter) !== 0) {
                    continue;
                }
            }

            if ($search !== '') {
                $match = (
                    mb_stripos($entry['host'], $search) !== false ||
                    mb_stripos($entry['service'], $search) !== false ||
                    mb_stripos($entry['message'], $search) !== false ||
                    mb_stripos($entry['state'], $search) !== false ||
                    mb_stripos($entry['type'], $search) !== false
                );
                if (!$match) continue;
            }

            $total++;
            if ($cutoff !== null && $ts <= $cutoff) continue;
            $parsed[] = $entry;
            if (count($parsed) >= $keep + 1024) {
                usort($parsed, $newestFirst);
                $parsed = array_slice($parsed, 0, $keep);
                $cutoff = $parsed[$keep - 1]['timestamp'];
            }
        }

        // Newest first
        usort($parsed, $newestFirst);
        $items = array_slice($parsed, $offset, $limit);

        return [
            'total' => $total,
            'page' => $page,
            'limit' => $limit,
            'total_pages' => ceil($total / $limit) ?: 1,
            'items' => $items,
            'warnings' => $warnings
        ];
    }

    private function readRangeLines(int $start, int $end, array &$warnings): Generator {
        $settings = ['log_file' => $this->logFile, 'log_archive_path' => dirname($this->logFile) . '/archives'];
        foreach (@file($this->config, FILE_IGNORE_NEW_LINES) ?: [] as $line) {
            if (preg_match('/^\s*(log_file|log_archive_path|log_rotation_method)\s*=\s*(.+?)\s*$/', $line, $match)) {
                $settings[$match[1]] = $match[2];
            }
        }
        $archive = $settings['log_archive_path'];
        $names = @scandir($archive);
        if ($names === false) $warnings[] = '보관 로그를 읽을 수 없어 이전 기록이 일부 누락될 수 있습니다.';
        $files = [$settings['log_file']];
        foreach ($names ?: [] as $name) {
            if (!preg_match('/^nagios-(\d{2})-(\d{2})-(\d{4})-\d{2}\.log$/D', $name, $match)) continue;
            if (($settings['log_rotation_method'] ?? '') === 'd') {
                $rotation = strtotime("$match[3]-$match[1]-$match[2]");
                if ($rotation !== false && ($rotation < $start - 86400 || $rotation > $end + 172800)) continue;
            }
            $files[] = "$archive/$name";
        }
        $unreadable = 0;
        foreach (array_unique($files) as $file) {
            $stream = @fopen($file, 'rb');
            if (!$stream) { $unreadable++; continue; }
            try {
                while (($line = fgets($stream)) !== false) {
                    if (!preg_match('/^\[(\d+)\]/', $line, $match)) continue;
                    $timestamp = (int)$match[1];
                    if ($timestamp >= $start && $timestamp <= $end) yield $line;
                }
            } finally {
                fclose($stream);
            }
        }
        if ($unreadable) $warnings[] = "읽을 수 없는 로그 파일이 {$unreadable}개 있습니다.";
    }

    private function readTailLines(int $maxLines = 2000): array {
        $fp = fopen($this->logFile, 'r');
        if (!$fp) return [];

        $pos = -2;
        $lines = [];
        $currentLine = '';

        fseek($fp, 0, SEEK_END);
        $fileSize = ftell($fp);
        if ($fileSize === 0) {
            fclose($fp);
            return [];
        }

        // Read up to 2MB backwards
        $readSize = min($fileSize, 2 * 1024 * 1024);
        fseek($fp, -$readSize, SEEK_END);
        $chunk = fread($fp, $readSize);
        fclose($fp);

        $rawLines = explode("\n", $chunk);
        if (count($rawLines) > $maxLines) {
            $rawLines = array_slice($rawLines, -$maxLines);
        }

        return $rawLines;
    }
}
