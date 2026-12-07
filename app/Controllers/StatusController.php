<?php

class StatusController extends BaseController {
    public function tactical(): void {
        $data = $this->parser->getData();
        $hgList = $data['hostgroups'] ?? [];
        $hgTotal = count($hgList);
        $hgProblem = 0;
        foreach ($hgList as $hg) {
            if (!empty($hg['counts']['has_problem'])) {
                $hgProblem++;
            }
        }
        $hgNormal = max(0, $hgTotal - $hgProblem);

        $tactical = $data['tactical'];
        $tactical['hostgroups'] = [
            'total' => $hgTotal,
            'normal' => $hgNormal,
            'problems' => $hgProblem
        ];

        $this->json([
            'success' => true,
            'tactical' => $tactical,
            'programstatus' => $data['programstatus'],
            'info' => $data['info'],
            'timestamp' => $data['timestamp'],
            'timestamp_str' => $data['timestamp_str']
        ]);
    }

    public function notificationSchedule(): void {
        $data = $this->parser->getData();
        $weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        $periods = [];
        foreach ($data['timeperiods'] as $name => $definition) {
            $rules = array_diff_key($definition, array_flip(['timeperiod_name', 'alias']));
            $alwaysOpen = count($rules) === count($weekdays);
            foreach ($weekdays as $day) {
                $alwaysOpen = $alwaysOpen && ($rules[$day] ?? '') === '00:00-24:00';
            }
            if (!$alwaysOpen) {
                $periods[$name] = ['name' => (string)$name, 'alias' => $definition['alias'] ?? '', 'rules' => $rules, 'groups' => [], 'hosts' => [], 'services' => []];
            }
        }
        foreach ($data['hosts'] as $host) {
            $name = $host['host_name'];
            $period = $host['notification_period'] ?? '';
            if (isset($periods[$period])) {
                $periods[$period]['hosts'][] = $name;
                foreach ($host['hostgroups'] as $group) $periods[$period]['groups'][$group] = true;
            }
            foreach ($host['services'] as $service) {
                $period = $service['notification_period'] ?? '';
                if (!isset($periods[$period])) continue;
                $periods[$period]['services'][] = $name . ' / ' . $service['service_description'];
                foreach ($host['hostgroups'] as $group) $periods[$period]['groups'][$group] = true;
            }
        }
        $periods = array_values(array_filter($periods, static fn($p) => $p['hosts'] || $p['services']));
        foreach ($periods as &$period) $period['groups'] = array_keys($period['groups']);
        unset($period);

        $downtimes = [];
        foreach ($data['downtimes'] as $type => $records) {
            foreach ($records as $record) {
                $downtimes[] = [
                    'type' => $type,
                    'host' => $record['host_name'] ?? '',
                    'service' => $record['service_description'] ?? '',
                    'start' => (int)($record['start_time'] ?? 0),
                    'end' => (int)($record['end_time'] ?? 0),
                    'comment' => $record['comment'] ?? '',
                ];
            }
        }
        usort($downtimes, static fn($a, $b) => $a['start'] <=> $b['start']);
        $this->json(['success' => true, 'downtimes' => $downtimes, 'periods' => $periods]);
    }

    public function problems(): void {
        $data = $this->parser->getData();
        $handledFilter = $this->request->get('handled', 'unhandled'); // unhandled, all, notif_off, downtime, ack, handled
        $typeFilter = $this->request->get('type', 'all'); // all, host, service
        $search = mb_strtolower(trim($this->request->get('search', '')));
        $filterHg = mb_strtolower(trim($this->request->get('hostgroup', '')));
        $filterHost = mb_strtolower(trim($this->request->get('host', '')));
        $filterSvc = mb_strtolower(trim($this->request->get('service', '')));

        $hostProblems = [];
        $serviceProblems = [];

        foreach ($data['hosts'] as $hName => $h) {
            $hNameLower = mb_strtolower($h['host_name'] ?? '');
            $hAliasLower = mb_strtolower($h['alias'] ?? '');
            $hIpLower = mb_strtolower($h['address'] ?? '');
            $hHgLower = mb_strtolower($h['hostgroup_str'] ?? '');
            $hOutLower = mb_strtolower($h['plugin_output'] ?? '');

            $isHostUp = ($h['state'] === 'UP');
            $isHostMuted = (isset($h['notifications_enabled']) && (int)$h['notifications_enabled'] === 0);
            $isHostDt = (!empty($h['scheduled_downtime_depth']) && (int)$h['scheduled_downtime_depth'] > 0);
            $isHostAck = (!empty($h['problem_has_been_acknowledged']) && (int)$h['problem_has_been_acknowledged'] > 0);
            $isHostCheckOff = (isset($h['active_checks_enabled']) && (int)$h['active_checks_enabled'] === 0);

            // Check if host itself has a problem
            if (!$isHostUp && $h['state'] !== 'PENDING') {
                $isHostFlapping = (!empty($h['is_flapping']));
                $isHandled = ($isHostMuted || $isHostDt || $isHostAck || $isHostFlapping);
                $includeHost = true;

                if ($handledFilter === 'unhandled' && $isHandled) $includeHost = false;
                if ($handledFilter === 'handled' && !$isHandled) $includeHost = false;
                if ($handledFilter === 'notif_off' && !$isHostMuted && !$isHostFlapping) $includeHost = false;
                if ($handledFilter === 'downtime' && !$isHostDt) $includeHost = false;
                if ($handledFilter === 'ack' && !$isHostAck) $includeHost = false;
                if ($handledFilter === 'check_off' && !$isHostCheckOff) $includeHost = false;

                if ($includeHost) {
                    if ($search !== '') {
                        $matched = (strpos($hNameLower, $search) !== false) ||
                                   (strpos($hAliasLower, $search) !== false) ||
                                   (strpos($hIpLower, $search) !== false) ||
                                   (strpos($hHgLower, $search) !== false) ||
                                   (strpos($hOutLower, $search) !== false);
                        if (!$matched) $includeHost = false;
                    }
                    if ($filterHg !== '' && strpos($hHgLower, $filterHg) === false) $includeHost = false;
                    if ($filterHost !== '' && strpos($hNameLower, $filterHost) === false && strpos($hAliasLower, $filterHost) === false) $includeHost = false;
                }

                if ($includeHost) {
                    $hostProblems[] = $h;
                }
            }

            // Check services of this host
            foreach ($h['services'] as $s) {
                if ($s['state'] !== 'OK' && $s['state'] !== 'PENDING') {
                    $isSvcMuted = (isset($s['notifications_enabled']) && (int)$s['notifications_enabled'] === 0);
                    $isSvcDt = (!empty($s['scheduled_downtime_depth']) && (int)$s['scheduled_downtime_depth'] > 0);
                    $isSvcAck = (!empty($s['problem_has_been_acknowledged']) && (int)$s['problem_has_been_acknowledged'] > 0);
                    $isSvcCheckOff = (isset($s['active_checks_enabled']) && (int)$s['active_checks_enabled'] === 0);
                    $isSvcFlapping = (!empty($s['is_flapping']) || !empty($h['is_flapping']));

                    // Combined handled status (service alert suppressed if service or host is muted/downtime/ack/flapping)
                    $isMuted = ($isSvcMuted || $isHostMuted || $isSvcFlapping);
                    $isDt = ($isSvcDt || $isHostDt);
                    $isAck = ($isSvcAck || $isHostAck);
                    $isHandled = ($isMuted || $isDt || $isAck);
                    $isCheckOff = ($isSvcCheckOff || $isHostCheckOff);

                    // In Nagios Core (tac.cgi), an unhandled service problem requires:
                    // 1) Host must be UP (if host is down, alerts are suppressed by host down)
                    // 2) Neither host nor service is muted, in downtime, acknowledged, or flapping
                    if ($handledFilter === 'unhandled') {
                        if (!$isHostUp || $isHandled) continue;
                    } elseif ($handledFilter === 'handled') {
                        if (!$isHandled) continue;
                    } elseif ($handledFilter === 'notif_off') {
                        if (!$isMuted) continue;
                    } elseif ($handledFilter === 'downtime') {
                        if (!$isDt) continue;
                    } elseif ($handledFilter === 'ack') {
                        if (!$isAck) continue;
                    } elseif ($handledFilter === 'check_off') {
                        if (!$isCheckOff) continue;
                    }

                    $sDescLower = mb_strtolower($s['service_description'] ?? '');
                    $sOutLower = mb_strtolower($s['plugin_output'] ?? '');
                    $sHgLower = mb_strtolower($s['hostgroup_str'] ?? $hHgLower);

                    // Search & advanced filters for service
                    if ($search !== '') {
                        $matched = (strpos($hNameLower, $search) !== false) ||
                                   (strpos($sDescLower, $search) !== false) ||
                                   (strpos($sOutLower, $search) !== false) ||
                                   (strpos($sHgLower, $search) !== false);
                        if (!$matched) continue;
                    }
                    if ($filterHg !== '' && strpos($sHgLower, $filterHg) === false) continue;
                    if ($filterHost !== '' && strpos($hNameLower, $filterHost) === false && strpos($hAliasLower, $filterHost) === false) continue;
                    if ($filterSvc !== '' && strpos($sDescLower, $filterSvc) === false) continue;

                    $serviceProblems[] = $s;
                }
            }
        }

        // Sort by hostgroup first, then host_name
        usort($hostProblems, function($a, $b) {
            $hgA = $a['hostgroup_str'] ?? '';
            $hgB = $b['hostgroup_str'] ?? '';
            if ($hgA === '-' && $hgB !== '-') return 1;
            if ($hgA !== '-' && $hgB === '-') return -1;
            $cmp = strnatcasecmp($hgA, $hgB);
            if ($cmp !== 0) return $cmp;
            return strnatcasecmp($a['host_name'] ?? '', $b['host_name'] ?? '');
        });

        // Sort by hostgroup first, then host_name, then service_description
        usort($serviceProblems, function($a, $b) {
            $hgA = $a['hostgroup_str'] ?? '';
            $hgB = $b['hostgroup_str'] ?? '';
            if ($hgA === '-' && $hgB !== '-') return 1;
            if ($hgA !== '-' && $hgB === '-') return -1;
            $cmp = strnatcasecmp($hgA, $hgB);
            if ($cmp !== 0) return $cmp;
            $hCmp = strnatcasecmp($a['host_name'] ?? '', $b['host_name'] ?? '');
            if ($hCmp !== 0) return $hCmp;
            return strnatcasecmp($a['service_description'] ?? '', $b['service_description'] ?? '');
        });

        $this->json([
            'success' => true,
            'host_problems_count' => count($hostProblems),
            'service_problems_count' => count($serviceProblems),
            'total_problems' => count($hostProblems) + count($serviceProblems),
            'tactical' => $data['tactical'],
            'hosts' => ($typeFilter === 'service') ? [] : $hostProblems,
            'services' => ($typeFilter === 'host') ? [] : $serviceProblems,
            'timestamp_str' => $data['timestamp_str']
        ]);
    }

    public function downtimes(): void {
        $data = $this->parser->getData();
        $this->json([
            'success' => true,
            'downtimes' => $data['downtimes'],
            'comments' => $data['comments'],
            'timestamp_str' => $data['timestamp_str']
        ]);
    }
}
