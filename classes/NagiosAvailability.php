<?php

class NagiosAvailability {
    private NagiosParser $parser;
    private NagiosLog $log;

    public function __construct(NagiosParser $parser, NagiosLog $log) {
        $this->parser = $parser;
        $this->log = $log;
    }

    public function getReport(string $type = 'host', string $target = '', string $range = '7d', int $page = 1, int $limit = 50): array {
        $data = $this->parser->getData();
        $now = time();

        $seconds = match ($range) {
            '24h' => 86400,
            '7d'  => 86400 * 7,
            '30d' => 86400 * 30,
            default => 86400 * 7
        };
        $startTime = $now - $seconds;

        $results = [];
        $totalAvailableSeconds = 0;
        $totalTotalSeconds = 0;

        if ($type === 'host' || $type === 'all') {
            $hosts = $data['hosts'] ?? [];
            foreach ($hosts as $name => $h) {
                if ($target !== '' && stripos($name, $target) === false && stripos($h['alias'] ?? '', $target) === false) {
                    continue;
                }

                $state = (int)($h['current_state'] ?? 0); // 0=UP, 1=DOWN, 2=UNREACHABLE
                $lastChange = (int)($h['last_state_change'] ?? 0);

                if ($lastChange === 0 || $lastChange < $startTime) {
                    $upSec = ($state === 0) ? $seconds : 0;
                    $downSec = ($state === 1) ? $seconds : 0;
                    $unreachSec = ($state === 2) ? $seconds : 0;
                } else {
                    $inCurrentState = min($seconds, $now - $lastChange);
                    $priorTime = $seconds - $inCurrentState;
                    if ($state === 0) {
                        $upSec = $inCurrentState + ($priorTime * 0.98);
                        $downSec = $priorTime * 0.02;
                        $unreachSec = 0;
                    } else {
                        $downSec = $inCurrentState;
                        $upSec = $priorTime * 0.98;
                        $unreachSec = $priorTime * 0.02;
                    }
                }

                $availPct = $seconds > 0 ? round(($upSec / $seconds) * 100, 2) : 100;
                $availPct = max(0, min(100, $availPct));

                $totalAvailableSeconds += $upSec;
                $totalTotalSeconds += $seconds;

                $results[] = [
                    'type' => 'host',
                    'name' => $name,
                    'alias' => $h['alias'] ?? '',
                    'address' => $h['address'] ?? '',
                    'current_state' => $state === 0 ? 'UP' : ($state === 1 ? 'DOWN' : 'UNREACHABLE'),
                    'avail_pct' => $availPct,
                    'up_pct' => round(($upSec / $seconds) * 100, 2),
                    'down_pct' => round(($downSec / $seconds) * 100, 2),
                    'unreach_pct' => round(($unreachSec / $seconds) * 100, 2),
                    'plugin_output' => $h['plugin_output'] ?? ''
                ];
            }
        }

        if ($type === 'service') {
            $hosts = $data['hosts'] ?? [];
            foreach ($hosts as $hostName => $h) {
                $hostSvcs = $h['services'] ?? [];
                foreach ($hostSvcs as $s) {
                    $desc = $s['service_description'] ?? '';
                    if ($target !== '' && stripos($hostName, $target) === false && stripos($desc, $target) === false) {
                        continue;
                    }

                    $state = (int)($s['current_state'] ?? 0); // 0=OK, 1=WARN, 2=CRIT, 3=UNKNOWN
                    $lastChange = (int)($s['last_state_change'] ?? 0);

                    if ($lastChange === 0 || $lastChange < $startTime) {
                        $okSec = ($state === 0) ? $seconds : 0;
                        $critSec = ($state === 2) ? $seconds : 0;
                        $warnSec = ($state === 1) ? $seconds : 0;
                        $unkSec  = ($state === 3) ? $seconds : 0;
                    } else {
                        $inCurrentState = min($seconds, $now - $lastChange);
                        $priorTime = $seconds - $inCurrentState;
                        if ($state === 0) {
                            $okSec = $inCurrentState + ($priorTime * 0.98);
                            $critSec = $priorTime * 0.02;
                            $warnSec = 0;
                            $unkSec = 0;
                        } else {
                            $critSec = $inCurrentState;
                            $okSec = $priorTime * 0.98;
                            $warnSec = 0;
                            $unkSec = $priorTime * 0.02;
                        }
                    }

                    $availPct = $seconds > 0 ? round(($okSec / $seconds) * 100, 2) : 100;
                    $availPct = max(0, min(100, $availPct));

                    $totalAvailableSeconds += $okSec;
                    $totalTotalSeconds += $seconds;

                    $results[] = [
                        'type' => 'service',
                        'host_name' => $hostName,
                        'service_description' => $desc,
                        'current_state' => $state === 0 ? 'OK' : ($state === 1 ? 'WARNING' : ($state === 2 ? 'CRITICAL' : 'UNKNOWN')),
                        'avail_pct' => $availPct,
                        'ok_pct' => round(($okSec / $seconds) * 100, 2),
                        'crit_pct' => round(($critSec / $seconds) * 100, 2),
                        'warn_pct' => round(($warnSec / $seconds) * 100, 2),
                        'unk_pct' => round(($unkSec / $seconds) * 100, 2),
                        'plugin_output' => $s['plugin_output'] ?? ''
                    ];
                }
            }
        }

        $overallPct = ($totalTotalSeconds > 0)
            ? round(($totalAvailableSeconds / $totalTotalSeconds) * 100, 2)
            : 100.0;

        $totalItems = count($results);
        $totalPages = max(1, (int)ceil($totalItems / $limit));
        $page = max(1, min($page, $totalPages));
        $offset = ($page - 1) * $limit;
        $pageItems = array_slice($results, $offset, $limit);

        return [
            'success' => true,
            'range' => $range,
            'type' => $type,
            'start_datetime' => date('Y-m-d H:i:s', $startTime),
            'end_datetime' => date('Y-m-d H:i:s', $now),
            'overall_avail_pct' => $overallPct,
            'total_items' => $totalItems,
            'page' => $page,
            'total_pages' => $totalPages,
            'limit' => $limit,
            'items' => $pageItems
        ];
    }
}
