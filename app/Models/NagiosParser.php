<?php

class NagiosParser {
    private string $statusFile;
    private string $objectsFile;
    private string $cacheFile;
    private int $cacheTtl;

    public function __construct(
        string $statusFile = '/var/spool/nagios/status.dat',
        string $objectsFile = '/var/spool/nagios/objects.cache',
        string $cacheFile = '/tmp/viewnagios_cache.json',
        int $cacheTtl = 2
    ) {
        $this->statusFile = $statusFile;
        $this->objectsFile = $objectsFile;
        $this->cacheFile = $cacheFile;
        $this->cacheTtl = $cacheTtl;
    }

    /**
     * Get aggregated data, with 2-second file cache
     */
    public function getData(): array {
        $statusMtime = file_exists($this->statusFile) ? filemtime($this->statusFile) : 0;
        $objectsMtime = file_exists($this->objectsFile) ? filemtime($this->objectsFile) : 0;

        if (file_exists($this->cacheFile)) {
            $cacheMtime = filemtime($this->cacheFile);
            if ((time() - $cacheMtime <= $this->cacheTtl) && $cacheMtime >= $statusMtime && $cacheMtime >= $objectsMtime) {
                $cached = @file_get_contents($this->cacheFile);
                if ($cached !== false) {
                    $decoded = json_decode($cached, true);
                    if (is_array($decoded) && isset($decoded['tactical']['problems']['check_off'])) {
                        return $decoded;
                    }
                }
            }
        }

        $objects = $this->parseObjectsCache();
        $status = $this->parseStatusDat();

        $data = $this->mergeData($objects, $status);
        @file_put_contents($this->cacheFile, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
        return $data;
    }

    private function parseStatusDat(): array {
        $result = [
            'info' => [],
            'programstatus' => [],
            'hoststatus' => [],
            'servicestatus' => [],
            'hostdowntime' => [],
            'servicedowntime' => [],
            'hostcomment' => [],
            'servicecomment' => []
        ];

        if (!file_exists($this->statusFile) || !is_readable($this->statusFile)) {
            return $result;
        }

        $handle = fopen($this->statusFile, 'r');
        if (!$handle) {
            return $result;
        }

        $curType = '';
        $curItem = [];

        while (($line = fgets($handle)) !== false) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#') {
                continue;
            }

            if (str_ends_with($line, '{')) {
                $curType = trim(substr($line, 0, -1));
                $curItem = [];
            } elseif ($line === '}') {
                if ($curType === 'hoststatus' && isset($curItem['host_name'])) {
                    $result['hoststatus'][$curItem['host_name']] = $curItem;
                } elseif ($curType === 'servicestatus' && isset($curItem['host_name'], $curItem['service_description'])) {
                    $result['servicestatus'][$curItem['host_name']][$curItem['service_description']] = $curItem;
                } elseif ($curType === 'programstatus') {
                    $result['programstatus'] = $curItem;
                } elseif ($curType === 'info') {
                    $result['info'] = $curItem;
                } elseif ($curType === 'hostdowntime') {
                    $result['hostdowntime'][] = $curItem;
                } elseif ($curType === 'servicedowntime') {
                    $result['servicedowntime'][] = $curItem;
                } elseif ($curType === 'hostcomment') {
                    $result['hostcomment'][] = $curItem;
                } elseif ($curType === 'servicecomment') {
                    $result['servicecomment'][] = $curItem;
                }
                $curType = '';
            } else {
                $pos = strpos($line, '=');
                if ($pos !== false) {
                    $key = trim(substr($line, 0, $pos));
                    $val = trim(substr($line, $pos + 1));
                    $curItem[$key] = $val;
                }
            }
        }

        fclose($handle);
        return $result;
    }

    private function parseObjectsCache(): array {
        $result = [
            'hosts' => [],
            'services' => [],
            'hostgroups' => [],
            'commands' => [],
            'contacts' => [],
            'contactgroups' => [],
            'timeperiods' => []
        ];

        if (!file_exists($this->objectsFile) || !is_readable($this->objectsFile)) {
            return $result;
        }

        $handle = fopen($this->objectsFile, 'r');
        if (!$handle) {
            return $result;
        }

        $curType = '';
        $curItem = [];

        while (($line = fgets($handle)) !== false) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#') {
                continue;
            }

            if (str_starts_with($line, 'define ') && str_ends_with($line, '{')) {
                $curType = trim(substr($line, 7, -1));
                $curItem = [];
            } elseif ($line === '}') {
                if ($curType === 'host' && isset($curItem['host_name'])) {
                    $result['hosts'][$curItem['host_name']] = $curItem;
                } elseif ($curType === 'service' && isset($curItem['host_name'], $curItem['service_description'])) {
                    $result['services'][$curItem['host_name']][$curItem['service_description']] = $curItem['notification_period'] ?? '';
                } elseif ($curType === 'hostgroup' && isset($curItem['hostgroup_name'])) {
                    $members = [];
                    if (!empty($curItem['members'])) {
                        $members = array_map('trim', explode(',', $curItem['members']));
                    }
                    $curItem['members_list'] = $members;
                    $result['hostgroups'][$curItem['hostgroup_name']] = $curItem;
                } elseif ($curType === 'command' && isset($curItem['command_name'])) {
                    $result['commands'][$curItem['command_name']] = $curItem;
                } elseif ($curType === 'contact' && isset($curItem['contact_name'])) {
                    $result['contacts'][$curItem['contact_name']] = $curItem;
                } elseif ($curType === 'contactgroup' && isset($curItem['contactgroup_name'])) {
                    $result['contactgroups'][$curItem['contactgroup_name']] = $curItem;
                } elseif ($curType === 'timeperiod' && isset($curItem['timeperiod_name'])) {
                    $result['timeperiods'][$curItem['timeperiod_name']] = $curItem;
                }
                $curType = '';
            } else {
                $pos = strpos($line, "\t");
                if ($pos === false) {
                    $pos = strpos($line, ' ');
                }
                if ($pos !== false) {
                    $key = trim(substr($line, 0, $pos));
                    $val = trim(substr($line, $pos));
                    $curItem[$key] = $val;
                }
            }
        }

        fclose($handle);
        return $result;
    }

    private function mergeData(array $objects, array $status): array {
        $now = time();
        $hostsMap = [];
        $tactical = [
            'hosts' => ['total' => 0, 'up' => 0, 'down' => 0, 'unreachable' => 0, 'pending' => 0, 'problems' => 0],
            'services' => ['total' => 0, 'ok' => 0, 'warning' => 0, 'critical' => 0, 'unknown' => 0, 'pending' => 0, 'problems' => 0],
            'problems' => [
                'total' => 0,
                'total_hosts' => 0,
                'total_services' => 0,
                'actionable_total' => 0,
                'actionable_hosts' => 0,
                'actionable_services' => 0,
                'muted_notif' => 0,
                'check_off' => 0,
                'in_downtime' => 0,
                'acknowledged' => 0
            ]
        ];

        // Build host to hostgroups map
        $hostToHgMap = [];
        if (!empty($objects['hostgroups'])) {
            foreach ($objects['hostgroups'] as $hgName => $hgObj) {
                foreach ($hgObj['members_list'] ?? [] as $mHost) {
                    $hostToHgMap[$mHost][] = $hgName;
                }
            }
        }

        // Build flapping suppression maps from comments and status
        $flappingSvcMap = [];
        if (!empty($status['servicecomment'])) {
            foreach ($status['servicecomment'] as $sc) {
                if ((int)($sc['entry_type'] ?? 0) === 3 || stripos($sc['comment_data'] ?? '', 'flapping') !== false) {
                    $flappingSvcMap[($sc['host_name'] ?? '') . '::' . ($sc['service_description'] ?? '')] = true;
                }
            }
        }
        $flappingHostMap = [];
        if (!empty($status['hostcomment'])) {
            foreach ($status['hostcomment'] as $hc) {
                if ((int)($hc['entry_type'] ?? 0) === 3 || stripos($hc['comment_data'] ?? '', 'flapping') !== false) {
                    $flappingHostMap[$hc['host_name'] ?? ''] = true;
                }
            }
        }

        $memos = ['host' => [], 'service' => []];
        foreach (['host', 'service'] as $kind) {
            foreach ($status[$kind . 'comment'] as $note) {
                if ((int)($note['entry_type'] ?? 1) !== 1 || empty($note['host_name'])) continue;
                $entry = [
                    'comment_id' => (int)($note['comment_id'] ?? 0),
                    'author' => $note['author'] ?? '',
                    'comment_data' => $note['comment_data'] ?? '',
                    'entry_time' => (int)($note['entry_time'] ?? 0),
                ];
                if ($kind === 'host') $memos['host'][$note['host_name']][] = $entry;
                else $memos['service'][$note['host_name']][$note['service_description'] ?? ''][] = $entry;
            }
        }

        // Process hosts
        foreach ($objects['hosts'] as $hostName => $hostObj) {
            $hStatus = $status['hoststatus'][$hostName] ?? [];
            $hIsFlapping = (!empty($hStatus['is_flapping']) && (int)$hStatus['is_flapping'] === 1) || isset($flappingHostMap[$hostName]);
            $stateNum = isset($hStatus['current_state']) ? (int)$hStatus['current_state'] : 3;
            $hasBeenChecked = isset($hStatus['has_been_checked']) ? (int)$hStatus['has_been_checked'] : 1;
            if ($hasBeenChecked === 0) {
                $stateText = 'PENDING';
                $tactical['hosts']['pending']++;
            } elseif ($stateNum === 0) {
                $stateText = 'UP';
                $tactical['hosts']['up']++;
            } elseif ($stateNum === 1) {
                $stateText = 'DOWN';
                $tactical['hosts']['down']++;
                $tactical['hosts']['problems']++;
            } elseif ($stateNum === 2) {
                $stateText = 'UNREACHABLE';
                $tactical['hosts']['unreachable']++;
                $tactical['hosts']['problems']++;
            } else {
                $stateText = 'PENDING';
                $tactical['hosts']['pending']++;
            }
            $tactical['hosts']['total']++;

            $hNotifEnabled = (int)($hStatus['notifications_enabled'] ?? 1);
            $hDowntime = (int)($hStatus['scheduled_downtime_depth'] ?? 0);
            $hAck = (int)($hStatus['problem_has_been_acknowledged'] ?? 0);

            $hCheckOff = (int)($hStatus['active_checks_enabled'] ?? 1) === 0;
            $hHard = (int)($hStatus['state_type'] ?? 0) === 1;
            $hActionable = false;
            if ($stateText === 'DOWN' || $stateText === 'UNREACHABLE') {
                if ($hCheckOff) $tactical['problems']['check_off']++;
                $tactical['problems']['total']++;
                $tactical['problems']['total_hosts']++;
                if ($hNotifEnabled === 0) {
                    $tactical['problems']['muted_notif']++;
                } elseif ($hDowntime > 0) {
                    $tactical['problems']['in_downtime']++;
                } elseif ($hAck > 0) {
                    $tactical['problems']['acknowledged']++;
                } elseif ($hIsFlapping) {
                    $tactical['problems']['muted_notif']++;
                } elseif (!$hCheckOff && $hHard) {
                    $hActionable = true;
                    $tactical['problems']['actionable_total']++;
                    $tactical['problems']['actionable_hosts']++;
                }
            }

            $lastCheck = isset($hStatus['last_check']) ? (int)$hStatus['last_check'] : 0;
            $lastStateChange = isset($hStatus['last_state_change']) ? (int)$hStatus['last_state_change'] : $lastCheck;
            $durationSec = $lastStateChange > 0 ? max(0, $now - $lastStateChange) : 0;

            // Host services
            $servicesList = [];
            $svcCounts = ['ok' => 0, 'warning' => 0, 'critical' => 0, 'unknown' => 0, 'pending' => 0, 'total' => 0];

            if (isset($status['servicestatus'][$hostName])) {
                foreach ($status['servicestatus'][$hostName] as $svcDesc => $sStatus) {
                    $sStateNum = (int)($sStatus['current_state'] ?? 0);
                    $sChecked = (int)($sStatus['has_been_checked'] ?? 1);
                    if ($sChecked === 0) {
                        $sStateText = 'PENDING';
                        $svcCounts['pending']++;
                        $tactical['services']['pending']++;
                    } elseif ($sStateNum === 0) {
                        $sStateText = 'OK';
                        $svcCounts['ok']++;
                        $tactical['services']['ok']++;
                    } elseif ($sStateNum === 1) {
                        $sStateText = 'WARNING';
                        $svcCounts['warning']++;
                        $svcCounts['problems'] = ($svcCounts['problems'] ?? 0) + 1;
                        $tactical['services']['warning']++;
                        $tactical['services']['problems']++;
                    } elseif ($sStateNum === 2) {
                        $sStateText = 'CRITICAL';
                        $svcCounts['critical']++;
                        $svcCounts['problems'] = ($svcCounts['problems'] ?? 0) + 1;
                        $tactical['services']['critical']++;
                        $tactical['services']['problems']++;
                    } elseif ($sStateNum === 3) {
                        $sStateText = 'UNKNOWN';
                        $svcCounts['unknown']++;
                        $svcCounts['problems'] = ($svcCounts['problems'] ?? 0) + 1;
                        $tactical['services']['unknown']++;
                        $tactical['services']['problems']++;
                    } else {
                        $sStateText = 'PENDING';
                        $svcCounts['pending']++;
                        $tactical['services']['pending']++;
                    }
                    $svcCounts['total']++;
                    $tactical['services']['total']++;

                    $sNotifEnabled = (int)($sStatus['notifications_enabled'] ?? 1);
                    $sDowntime = (int)($sStatus['scheduled_downtime_depth'] ?? 0);
                    $sAck = (int)($sStatus['problem_has_been_acknowledged'] ?? 0);
                    $sKey = $hostName . '::' . $svcDesc;
                    $sIsFlapping = (!empty($sStatus['is_flapping']) && (int)$sStatus['is_flapping'] === 1) || isset($flappingSvcMap[$sKey]) || $hIsFlapping;

                    $sCheckOff = (int)($sStatus['active_checks_enabled'] ?? 1) === 0;
                    $sHard = (int)($sStatus['state_type'] ?? 0) === 1;
                    $sActionable = false;
                    if ($sStateText !== 'OK' && $sStateText !== 'PENDING') {
                        if ($sCheckOff) $tactical['problems']['check_off']++;
                        $tactical['problems']['total']++;
                        $tactical['problems']['total_services']++;
                        if ($sNotifEnabled === 0 || $hNotifEnabled === 0) {
                            $tactical['problems']['muted_notif']++;
                        } elseif ($sDowntime > 0 || $hDowntime > 0) {
                            $tactical['problems']['in_downtime']++;
                        } elseif ($sAck > 0 || $hAck > 0) {
                            $tactical['problems']['acknowledged']++;
                        } elseif ($sIsFlapping) {
                            // Suppressed by Nagios flapping detection -> alarms do NOT sound
                            $tactical['problems']['muted_notif']++;
                        } elseif ($stateText === 'UP' && !$sCheckOff && $sHard) {
                            $sActionable = true;
                            $tactical['problems']['actionable_total']++;
                            $tactical['problems']['actionable_services']++;
                        }
                    }

                    $sLastCheck = (int)($sStatus['last_check'] ?? 0);
                    $sLastStateChange = (int)($sStatus['last_state_change'] ?? $sLastCheck);
                    $sDurationSec = $sLastStateChange > 0 ? max(0, $now - $sLastStateChange) : 0;

                    $servicesList[] = [
                        'host_name' => $hostName,
                        'service_description' => $svcDesc,
                        'memos' => $memos['service'][$hostName][$svcDesc] ?? [],
                        'notification_period' => $objects['services'][$hostName][$svcDesc] ?? '',
                        'state' => $sStateText,
                        'is_unhandled_problem' => $sActionable,
                        'state_num' => $sStateNum,
                        'current_state' => $sStateNum,
                        'last_state_change' => $sLastStateChange,
                        'plugin_output' => $sStatus['plugin_output'] ?? '',
                        'last_check' => $sLastCheck,
                        'last_check_str' => $sLastCheck > 0 ? date('Y-m-d H:i:s', $sLastCheck) : 'Never',
                        'duration_sec' => $sDurationSec,
                        'duration_str' => $this->formatDuration($sDurationSec),
                        'current_attempt' => (int)($sStatus['current_attempt'] ?? 1),
                        'max_attempts' => (int)($sStatus['max_attempts'] ?? 3),
                        'hostgroups' => $hostToHgMap[$hostName] ?? [],
                        'hostgroup_str' => !empty($hostToHgMap[$hostName]) ? implode(', ', $hostToHgMap[$hostName]) : '-',
                        'notifications_enabled' => (int)($sStatus['notifications_enabled'] ?? 1),
                        'active_checks_enabled' => (int)($sStatus['active_checks_enabled'] ?? 1),
                        'problem_has_been_acknowledged' => (int)($sStatus['problem_has_been_acknowledged'] ?? 0),
                        'scheduled_downtime_depth' => (int)($sStatus['scheduled_downtime_depth'] ?? 0),
                        'is_flapping' => $sIsFlapping ? 1 : 0
                    ];
                }
            }

            $hostsMap[$hostName] = [
                'host_name' => $hostName,
                'alias' => $hostObj['alias'] ?? $hostName,
                'memos' => $memos['host'][$hostName] ?? [],
                'notification_period' => $hostObj['notification_period'] ?? '',
                'address' => $hostObj['address'] ?? '',
                'state' => $stateText,
                'is_unhandled_problem' => $hActionable,
                'state_num' => $stateNum,
                'current_state' => $stateNum,
                'last_state_change' => $lastStateChange,
                'plugin_output' => $hStatus['plugin_output'] ?? '',
                'last_check' => $lastCheck,
                'last_check_str' => $lastCheck > 0 ? date('Y-m-d H:i:s', $lastCheck) : 'Never',
                'current_attempt' => isset($hStatus['current_attempt']) ? (int)$hStatus['current_attempt'] : null,
                'max_attempts' => isset($hStatus['max_attempts']) ? (int)$hStatus['max_attempts'] : null,
                'duration_sec' => $durationSec,
                'duration_str' => $this->formatDuration($durationSec),
                'hostgroups' => $hostToHgMap[$hostName] ?? [],
                'hostgroup_str' => !empty($hostToHgMap[$hostName]) ? implode(', ', $hostToHgMap[$hostName]) : '-',
                'notifications_enabled' => (int)($hStatus['notifications_enabled'] ?? 1),
                'active_checks_enabled' => (int)($hStatus['active_checks_enabled'] ?? 1),
                'problem_has_been_acknowledged' => (int)($hStatus['problem_has_been_acknowledged'] ?? 0),
                'scheduled_downtime_depth' => (int)($hStatus['scheduled_downtime_depth'] ?? 0),
                'is_flapping' => $hIsFlapping ? 1 : 0,
                'services_count' => $svcCounts,
                'services' => $servicesList
            ];
        }

        // Process hostgroups
        $hostgroupsList = [];
        foreach ($objects['hostgroups'] as $hgName => $hgObj) {
            $memberHosts = [];
            $hgCounts = [
                'hosts_total' => 0,
                'hosts_up' => 0,
                'hosts_down' => 0,
                'hosts_unreachable' => 0,
                'hosts_pending' => 0,
                'services_total' => 0,
                'services_ok' => 0,
                'services_warning' => 0,
                'services_critical' => 0,
                'services_unknown' => 0,
                'services_pending' => 0,
                'has_problem' => false,
                'notif_off' => 0,
                'downtime' => 0,
                'ack' => 0
            ];

            foreach ($hgObj['members_list'] as $mHost) {
                if (isset($hostsMap[$mHost])) {
                    $hInfo = $hostsMap[$mHost];
                    $memberHosts[] = $hInfo;
                    $hgCounts['hosts_total']++;

                    if ($hInfo['notifications_enabled'] === 0) $hgCounts['notif_off']++;
                    if ($hInfo['scheduled_downtime_depth'] > 0) $hgCounts['downtime']++;
                    if ($hInfo['problem_has_been_acknowledged'] > 0) $hgCounts['ack']++;

                    if ($hInfo['state'] === 'UP') $hgCounts['hosts_up']++;
                    elseif ($hInfo['state'] === 'DOWN') { $hgCounts['hosts_down']++; $hgCounts['has_problem'] = true; }
                    elseif ($hInfo['state'] === 'UNREACHABLE') { $hgCounts['hosts_unreachable']++; $hgCounts['has_problem'] = true; }
                    else $hgCounts['hosts_pending']++;

                    $sCounts = $hInfo['services_count'];
                    $hgCounts['services_total'] += $sCounts['total'];
                    $hgCounts['services_ok'] += $sCounts['ok'];
                    $hgCounts['services_warning'] += $sCounts['warning'];
                    $hgCounts['services_critical'] += $sCounts['critical'];
                    $hgCounts['services_unknown'] += $sCounts['unknown'];
                    $hgCounts['services_pending'] += $sCounts['pending'];

                    foreach ($hInfo['services'] as $svcItem) {
                        if ($svcItem['notifications_enabled'] === 0) $hgCounts['notif_off']++;
                        if ($svcItem['scheduled_downtime_depth'] > 0) $hgCounts['downtime']++;
                        if ($svcItem['problem_has_been_acknowledged'] > 0) $hgCounts['ack']++;
                    }

                    if ($sCounts['warning'] > 0 || $sCounts['critical'] > 0 || $sCounts['unknown'] > 0) {
                        $hgCounts['has_problem'] = true;
                    }
                }
            }

            $hostgroupsList[$hgName] = [
                'hostgroup_name' => $hgName,
                'alias' => $hgObj['alias'] ?? $hgName,
                'notes' => $hgObj['notes'] ?? '',
                'counts' => $hgCounts,
                'hosts' => $memberHosts
            ];
        }

                $hostDowntimes = $status['hostdowntime'];
        foreach ($hostDowntimes as &$dt) {
            $dt['hostgroups'] = $hostToHgMap[$dt['host_name']] ?? [];
            $dt['hostgroup_str'] = !empty($dt['hostgroups']) ? implode(', ', $dt['hostgroups']) : '-';
        }
        unset($dt);

        $serviceDowntimes = $status['servicedowntime'];
        foreach ($serviceDowntimes as &$dt) {
            $dt['hostgroups'] = $hostToHgMap[$dt['host_name']] ?? [];
            $dt['hostgroup_str'] = !empty($dt['hostgroups']) ? implode(', ', $dt['hostgroups']) : '-';
        }
        unset($dt);

        $hostComments = $status['hostcomment'];
        foreach ($hostComments as &$cm) {
            $cm['hostgroups'] = $hostToHgMap[$cm['host_name']] ?? [];
            $cm['hostgroup_str'] = !empty($cm['hostgroups']) ? implode(', ', $cm['hostgroups']) : '-';
        }
        unset($cm);

        $serviceComments = $status['servicecomment'];
        foreach ($serviceComments as &$cm) {
            $cm['hostgroups'] = $hostToHgMap[$cm['host_name']] ?? [];
            $cm['hostgroup_str'] = !empty($cm['hostgroups']) ? implode(', ', $cm['hostgroups']) : '-';
        }
        unset($cm);

        return [
            'tactical' => $tactical,
            'programstatus' => $status['programstatus'],
            'info' => $status['info'],
            'hosts' => $hostsMap,
            'hostgroups' => $hostgroupsList,
            'downtimes' => [
                'host' => $hostDowntimes,
                'service' => $serviceDowntimes
            ],
            'comments' => [
                'host' => $hostComments,
                'service' => $serviceComments
            ],
            'commands' => $objects['commands'],
            'contacts' => $objects['contacts'],
            'contactgroups' => $objects['contactgroups'],
            'timeperiods' => $objects['timeperiods'],
            'timestamp' => $now,
            'timestamp_str' => date('Y-m-d H:i:s', $now)
        ];
    }

    private function formatDuration(int $seconds): string {
        if ($seconds <= 0) return '0s';
        $d = floor($seconds / 86400);
        $h = floor(($seconds % 86400) / 3600);
        $m = floor(($seconds % 3600) / 60);
        $s = $seconds % 60;

        $parts = [];
        if ($d > 0) $parts[] = "{$d}d";
        if ($h > 0) $parts[] = "{$h}h";
        if ($m > 0 && $d == 0) $parts[] = "{$m}m";
        if ($s > 0 && $d == 0 && $h == 0) $parts[] = "{$s}s";

        return implode(' ', array_slice($parts, 0, 2)) ?: "{$s}s";
    }
}
